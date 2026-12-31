#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const DEFAULT_SCHEMA_URL =
  "https://raw.githubusercontent.com/zotero/zotero-schema/master/schema.json";

function parseArgs(argv) {
  const out = {
    profile: null,
    fix: false,
    locale: "de",
    schemaUrl: DEFAULT_SCHEMA_URL,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--fix") {
      out.fix = true;
      continue;
    }
    if (arg === "--profile") {
      out.profile = argv[i + 1] ?? null;
      i++;
      continue;
    }
    if (arg === "--locale") {
      out.locale = argv[i + 1] ?? "de";
      i++;
      continue;
    }
    if (arg === "--schema-url") {
      out.schemaUrl = argv[i + 1] ?? DEFAULT_SCHEMA_URL;
      i++;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      printHelpAndExit(0);
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  if (!out.profile) {
    throw new Error("Missing required argument: --profile <path>");
  }

  return out;
}

function printHelpAndExit(exitCode) {
  const lines = [
    "Usage:",
    "  node scripts/profile-fields-check.mjs --profile <file> [--fix] [--locale de] [--schema-url <url>]",
    "",
    "Examples:",
    "  node scripts/profile-fields-check.mjs --profile addon/default.profile.json",
    "  npm run profile:fields:check -- --profile path/to/other.profile.json",
  ];
  console.log(lines.join("\n"));
  process.exit(exitCode);
}

function keyOfField(fieldEntry) {
  if (typeof fieldEntry === "string") {
    return fieldEntry;
  }
  if (fieldEntry && typeof fieldEntry === "object") {
    if (typeof fieldEntry.key === "string") {
      return fieldEntry.key;
    }
    if (typeof fieldEntry.field === "string") {
      return fieldEntry.field;
    }
  }
  return null;
}

function collapseOneLineObjects(jsonText) {
  // Collapse objects with key + keyGerman + label
  let out = jsonText.replace(
    /\{\s*\r?\n\s*"key":\s*"([^"\\]*(?:\\.[^"\\]*)*)",\s*\r?\n\s*"keyGerman":\s*"([^"\\]*(?:\\.[^"\\]*)*)",\s*\r?\n\s*"label":\s*"([^"\\]*(?:\\.[^"\\]*)*)"\s*\r?\n\s*\}/g,
    '{ "key": "$1", "keyGerman": "$2", "label": "$3" }',
  );

  // Collapse objects with key + keyGerman
  out = out.replace(
    /\{\s*\r?\n\s*"key":\s*"([^"\\]*(?:\\.[^"\\]*)*)",\s*\r?\n\s*"keyGerman":\s*"([^"\\]*(?:\\.[^"\\]*)*)"\s*\r?\n\s*\}/g,
    '{ "key": "$1", "keyGerman": "$2" }',
  );

  return out;
}

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
}

function getLocaleFieldLabel(schema, locale, key) {
  const localeFields = schema?.locales?.[locale]?.fields ?? {};
  const englishFields = schema?.locales?.["en-US"]?.fields ?? {};
  return localeFields[key] ?? englishFields[key] ?? key;
}

function buildSchemaItemFieldMap(schema) {
  const map = new Map();
  for (const itemType of schema.itemTypes ?? []) {
    const fields = (itemType.fields ?? []).map((f) => f.field);
    map.set(itemType.itemType, fields);
  }
  return map;
}

async function fetchSchema(schemaUrl) {
  const response = await fetch(schemaUrl);
  if (!response.ok) {
    throw new Error(
      `Schema fetch failed: HTTP ${response.status} (${schemaUrl})`,
    );
  }
  return response.json();
}

function analyzeAndOptionallyFix(profile, schema, options) {
  const schemaMap = buildSchemaItemFieldMap(schema);
  const issues = [];
  let addedCount = 0;
  let changedItemTypes = 0;

  for (const [itemTypeKey, itemTypeCfg] of Object.entries(
    profile.itemTypes ?? {},
  )) {
    const expected = schemaMap.get(itemTypeKey);
    if (!expected) {
      issues.push({
        itemType: itemTypeKey,
        missing: [],
        extra: [],
        note: "itemType missing in schema",
      });
      continue;
    }

    if (!Array.isArray(itemTypeCfg.fields)) {
      itemTypeCfg.fields = [];
    }

    const existingEntries = itemTypeCfg.fields;
    const existingKeys = existingEntries.map(keyOfField).filter(Boolean);
    const missing = expected.filter(
      (fieldKey) => !existingKeys.includes(fieldKey),
    );
    const extra = existingKeys.filter(
      (fieldKey) => !expected.includes(fieldKey),
    );

    if (missing.length || extra.length) {
      issues.push({ itemType: itemTypeKey, missing, extra, note: null });
    }

    if (!options.fix) {
      continue;
    }

    const byKey = new Map();
    const unknownEntries = [];

    for (const entry of existingEntries) {
      const key = keyOfField(entry);
      if (!key) {
        unknownEntries.push(entry);
        continue;
      }
      if (!byKey.has(key)) {
        byKey.set(key, []);
      }
      byKey.get(key).push(entry);
    }

    for (const fieldKey of missing) {
      const keyGerman = getLocaleFieldLabel(schema, options.locale, fieldKey);
      if (!byKey.has(fieldKey)) {
        byKey.set(fieldKey, []);
      }
      byKey.get(fieldKey).push({ key: fieldKey, keyGerman, label: "" });
      addedCount++;
    }

    const reordered = [];
    for (const fieldKey of expected) {
      const bucket = byKey.get(fieldKey);
      if (bucket && bucket.length) {
        reordered.push(bucket.shift());
      }
    }

    // Keep all leftover entries so we never lose user data.
    for (const bucket of byKey.values()) {
      for (const entry of bucket) {
        reordered.push(entry);
      }
    }
    for (const entry of unknownEntries) {
      reordered.push(entry);
    }

    const before = existingEntries.map((f) => JSON.stringify(f)).join("|");
    const after = reordered.map((f) => JSON.stringify(f)).join("|");
    if (before !== after) {
      changedItemTypes++;
    }

    itemTypeCfg.fields = reordered;
  }

  return {
    issues,
    addedCount,
    changedItemTypes,
  };
}

function printSummary(summary) {
  const issueCount = summary.issues.filter(
    (i) => i.missing.length || i.extra.length || i.note,
  ).length;
  console.log(`issues=${issueCount}`);
  for (const issue of summary.issues) {
    if (issue.note) {
      console.log(`[${issue.itemType}] ${issue.note}`);
      continue;
    }
    if (!issue.missing.length && !issue.extra.length) {
      continue;
    }
    console.log(
      `[${issue.itemType}] missing=${issue.missing.length} extra=${issue.extra.length}`,
    );
    if (issue.missing.length) {
      console.log(`  missing: ${issue.missing.join(", ")}`);
    }
    if (issue.extra.length) {
      console.log(`  extra: ${issue.extra.join(", ")}`);
    }
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const profilePath = path.resolve(options.profile);

  const profile = readJson(profilePath);
  const schema = await fetchSchema(options.schemaUrl);

  const summary = analyzeAndOptionallyFix(profile, schema, options);
  printSummary(summary);

  if (options.fix) {
    let output = JSON.stringify(profile, null, 2);
    output = collapseOneLineObjects(output);
    fs.writeFileSync(profilePath, `${output}\n`, "utf8");
    console.log(
      `fixed=true changed_itemtypes=${summary.changedItemTypes} added_fields=${summary.addedCount}`,
    );
  }

  const hasProblems = summary.issues.some(
    (i) => i.note || i.missing.length > 0 || i.extra.length > 0,
  );
  if (hasProblems && !options.fix) {
    process.exitCode = 2;
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
