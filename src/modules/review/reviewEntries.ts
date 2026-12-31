import type { LabelProfile } from "../../config/profileTypes";
import { findCreatorsWithoutFirstName } from "../caseCreatorCheck";

export interface Entry {
  id: number;
  type: string;
  title: string;
  fields: Record<string, string>;
  parentIDs?: number[];
  creators?: Parameters<typeof findCreatorsWithoutFirstName>[0];
}

export type Finding = { entry: Entry } & (
  | { kind: "missing"; choices: string[][] }
  | { kind: "duplicate"; fields: string[] }
  | { kind: "names"; name: string }
  | { kind: "pages" | "parent" | "short-title" }
);

function normalized(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

// Yield one entry at a time, including during indexing. The caller decides
// how often to give control back to the UI. No Zotero objects are needed.
export function* reviewEntries(
  entries: Entry[],
  profile: LabelProfile,
): Generator<Finding[]> {
  const check = profile.libraryCheck;
  if (!check) return;
  const relations = Array.isArray(profile.parentUri?.relations)
    ? profile.parentUri.relations.filter((r) => r?.childType && r.parentType)
    : [];
  const types = new Map<number, string>();
  const firstTitles = new Map<string, string>();
  const shared = new Set<string>();
  const duplicates = new Map<string, number>();
  const keys = new Map<number, string>();

  for (const entry of entries) {
    const { id, type, fields, title } = entry;
    types.set(id, type);
    const by = check.types?.[type]?.duplicateBy;
    if (by?.length) {
      const values = by.map((field) => normalized(fields[field] || ""));
      if (values.every(Boolean)) {
        const key = JSON.stringify([type, ...values]);
        keys.set(id, key);
        duplicates.set(key, (duplicates.get(key) ?? 0) + 1);
      }
    }
    // Contributions can intentionally inherit their main work's short title.
    const short = normalized(fields.shortTitle || "");
    if (
      check.uniqueShortTitles &&
      short &&
      title.trim() &&
      !relations.some((r) => r.childType === type)
    ) {
      const first = firstTitles.get(short);
      if (first && first !== normalized(title)) shared.add(short);
      firstTitles.set(short, normalized(title));
    }
    yield [];
  }

  for (const entry of entries) {
    const findings: Finding[] = [];
    const { type, fields, id } = entry;
    const rule = check.types?.[type];
    const missing = (key: string) => !fields[key]?.trim();
    const required = rule?.required?.filter(missing);
    if (required?.length) {
      findings.push({ entry, kind: "missing", choices: [required] });
    }
    if (rule?.anyOf) {
      const choices = rule.anyOf.map((group) => group.filter(missing));
      if (choices.every((group) => group.length > 0)) {
        findings.push({ entry, kind: "missing", choices });
      }
    }
    if (rule?.pageRange && !/\d\s*[-–—]\s*[a-z]*\d/i.test(fields.pages || "")) {
      findings.push({ entry, kind: "pages" });
    }
    const key = keys.get(id);
    if (rule?.duplicateBy && key && (duplicates.get(key) ?? 0) > 1) {
      findings.push({ entry, kind: "duplicate", fields: rule.duplicateBy });
    }
    if (rule?.checkNames) {
      for (const { name } of findCreatorsWithoutFirstName(
        entry.creators ?? [],
        () => "",
      )) {
        findings.push({ entry, kind: "names", name });
      }
    }
    const parents = relations.filter((r) => r.childType === type);
    if (parents.length) {
      const links = entry.parentIDs ?? [];
      const target = types.get(links[0]);
      if (
        check.checkParents &&
        (links.length !== 1 ||
          links[0] === id ||
          !target ||
          !parents.some((r) => r.parentType === target))
      ) {
        findings.push({ entry, kind: "parent" });
      }
    } else if (
      entry.title.trim() &&
      shared.has(normalized(fields.shortTitle || ""))
    ) {
      findings.push({ entry, kind: "short-title" });
    }
    yield findings;
  }
}
