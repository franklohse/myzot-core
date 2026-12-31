import { adaptProfileToLabelConfig } from "./profileAdapter";
import {
  ItemTypeProfile,
  LabelProfile,
  ProfileFieldEntry,
} from "./profileTypes";

/** One Zotero item type with its fields, both in Zotero's order. */
export interface ZoteroItemTypeCatalogEntry {
  name: string;
  fields: string[];
}

/**
 * Item types MyZot does not show in the item pane's Info section. They are
 * left out of the export unless the profile already lists them.
 */
const EXCLUDED_ITEM_TYPES = new Set(["attachment", "note", "annotation"]);

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(target: object, key: string) {
  return Object.prototype.hasOwnProperty.call(target, key);
}

/** Sets an own property, also for names such as "__proto__". */
function setOwn(target: Record<string, unknown>, key: string, value: unknown) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Name of the error thrown when Zotero does not list its item types. */
export const ZOTERO_CATALOG_ERROR_NAME = "ZoteroCatalogUnavailableError";

function catalogError(detail: string, cause?: unknown) {
  const error = new Error(
    cause instanceof Error ? `${detail}: ${cause.message}` : detail,
  );
  error.name = ZOTERO_CATALOG_ERROR_NAME;
  return error;
}

/**
 * Reads all item types and their fields from the running Zotero. Throws if
 * Zotero does not provide them, so no seemingly complete file is written.
 */
export function readZoteroItemTypeCatalog(): ZoteroItemTypeCatalogEntry[] {
  const itemTypes = Zotero.ItemTypes as any;
  const itemFields = Zotero.ItemFields as any;
  if (
    typeof itemTypes?.getTypes !== "function" ||
    typeof itemFields?.getItemTypeFields !== "function" ||
    typeof itemFields?.getName !== "function"
  ) {
    throw catalogError("Zotero item type interface is missing");
  }
  let types: unknown;
  try {
    types = itemTypes.getTypes();
  } catch (error) {
    throw catalogError("Zotero.ItemTypes.getTypes failed", error);
  }
  if (!Array.isArray(types) || !types.length) {
    throw catalogError("Zotero.ItemTypes.getTypes returned no item types");
  }
  const catalog: ZoteroItemTypeCatalogEntry[] = [];
  const seenTypes = new Set<string>();
  for (const type of types as Array<{ id: number; name: string }>) {
    const name = normalizeText(type?.name);
    if (!name || EXCLUDED_ITEM_TYPES.has(name) || seenTypes.has(name)) {
      continue;
    }
    seenTypes.add(name);
    let fieldNames: string[];
    try {
      const fieldIDs: unknown = itemFields.getItemTypeFields(type.id);
      // Every item type for sources has fields; an empty list means Zotero
      // did not answer, and the file would look complete without them.
      if (!Array.isArray(fieldIDs) || !fieldIDs.length) {
        throw new Error(`no field list for ${name}`);
      }
      fieldNames = fieldIDs.map((fieldID) => {
        // getName returns false for an unknown field ID.
        const fieldName = normalizeText(itemFields.getName(fieldID));
        if (!fieldName) {
          throw new Error(`no name for field ${String(fieldID)}`);
        }
        return fieldName;
      });
    } catch (error) {
      throw catalogError(`Zotero fields for ${name} unavailable`, error);
    }
    const fields: string[] = [];
    const seenFields = new Set<string>();
    for (const fieldName of fieldNames) {
      if (seenFields.has(fieldName.toLocaleLowerCase())) {
        continue;
      }
      seenFields.add(fieldName.toLocaleLowerCase());
      fields.push(fieldName);
    }
    catalog.push({ name, fields });
  }
  if (!catalog.length) {
    throw catalogError("Zotero listed no item types for sources");
  }
  return catalog;
}

function completeFieldEntry(entry: unknown): unknown {
  if (!isPlainObject(entry) || !normalizeText(entry.key)) {
    // Kept unchanged; the validator already reports such entries.
    return entry;
  }
  const result: Record<string, unknown> = { key: entry.key };
  result.label = typeof entry.label === "string" ? entry.label : "";
  result.helpText = typeof entry.helpText === "string" ? entry.helpText : "";
  for (const [key, value] of Object.entries(entry)) {
    if (!hasOwn(result, key)) {
      setOwn(result, key, value);
    }
  }
  return result;
}

function completeItemType(
  source: Record<string, unknown>,
  catalogFields: readonly string[],
  hasProfileLayout: boolean,
): ItemTypeProfile {
  const result: Record<string, unknown> = {
    itemTypeLabel:
      typeof source.itemTypeLabel === "string" ? source.itemTypeLabel : "",
    itemTypeHelpText:
      typeof source.itemTypeHelpText === "string"
        ? source.itemTypeHelpText
        : "",
  };
  for (const [key, value] of Object.entries(source)) {
    if (key === "zoteroLayout" || key === "fields" || hasOwn(result, key)) {
      continue;
    }
    setOwn(result, key, value);
  }

  // true wherever the field list does not arrange the fields today, so the
  // added rows change nothing after a new import.
  result.zoteroLayout = !hasProfileLayout;

  const fields: unknown[] = Array.isArray(source.fields)
    ? source.fields.map(completeFieldEntry)
    : [];
  const listed = new Set(
    fields
      .map((entry) =>
        isPlainObject(entry)
          ? normalizeText(entry.key).toLocaleLowerCase()
          : "",
      )
      .filter(Boolean),
  );
  // Missing fields go to the end in Zotero's order. MyZot already places
  // unlisted fields there, so the order stays the same.
  for (const fieldKey of catalogFields) {
    const normalized = fieldKey.toLocaleLowerCase();
    if (listed.has(normalized)) {
      continue;
    }
    listed.add(normalized);
    const entry: ProfileFieldEntry = { key: fieldKey, label: "", helpText: "" };
    fields.push(entry);
  }
  result.fields = fields;
  return result as ItemTypeProfile;
}

/**
 * Returns the profile with every Zotero item type and field. Values the
 * profile does not set are written as empty text, which means "not set".
 */
export function buildCompleteProfileForExport(
  profile: LabelProfile,
  catalog: readonly ZoteroItemTypeCatalogEntry[],
): LabelProfile {
  const source: LabelProfile = JSON.parse(JSON.stringify(profile || {}));
  const labelConfig = adaptProfileToLabelConfig(source);
  const layouts = labelConfig.fieldLayoutByItemType || {};
  const sourceTypes = isPlainObject(source.itemTypes)
    ? (source.itemTypes as Record<string, unknown>)
    : null;

  const itemTypes: Record<string, unknown> = {};
  // Names such as " book" also count for "book". Such types are kept as
  // they are, because added rows could change how both entries combine.
  const looselyNamed = new Set(
    Object.keys(sourceTypes || {})
      .filter((name) => name !== name.trim())
      .map((name) => name.trim()),
  );

  for (const entry of catalog) {
    if (looselyNamed.has(entry.name)) {
      continue;
    }
    const existing =
      sourceTypes && hasOwn(sourceTypes, entry.name)
        ? sourceTypes[entry.name]
        : undefined;
    if (existing !== undefined && !isPlainObject(existing)) {
      // Ignored by MyZot today; kept so nothing is lost.
      setOwn(itemTypes, entry.name, existing);
      continue;
    }
    setOwn(
      itemTypes,
      entry.name,
      completeItemType(
        (existing as Record<string, unknown>) || {},
        entry.fields,
        hasOwn(layouts, entry.name),
      ),
    );
  }

  // Types unknown to this Zotero version, or left out above, stay as they are.
  if (sourceTypes) {
    for (const [name, value] of Object.entries(sourceTypes)) {
      if (!hasOwn(itemTypes, name)) {
        setOwn(itemTypes, name, value);
      }
    }
  }

  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    setOwn(result, key, key === "itemTypes" ? itemTypes : value);
  }
  if (!hasOwn(result, "itemTypes")) {
    setOwn(result, "itemTypes", itemTypes);
  }
  return result as LabelProfile;
}

/**
 * Picks an identifier and a name for a copy of a built-in profile that do
 * not replace a saved profile on import, e.g. "mein-profil-2".
 */
export function createExportIdentity(
  baseName: string,
  takenProfileIds: Iterable<string>,
  takenProfileNames: Iterable<string> = [],
) {
  const name = normalizeText(baseName) || "My Profile";
  const baseId =
    name
      .toLocaleLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "my-profile";
  const taken = new Set(
    Array.from(takenProfileIds, (id) => String(id).toLocaleLowerCase()),
  );
  const takenNames = new Set(
    Array.from(takenProfileNames, (value) =>
      normalizeText(value).toLocaleLowerCase(),
    ),
  );
  let profileId = baseId;
  let profileName = name;
  for (
    let suffix = 2;
    taken.has(profileId.toLocaleLowerCase()) ||
    takenNames.has(profileName.toLocaleLowerCase());
    suffix++
  ) {
    profileId = `${baseId}-${suffix}`;
    profileName = `${name} ${suffix}`;
  }
  return { profileId, profileName };
}

export function formatProfileJSONForExport(profile: LabelProfile) {
  const prettyJSON = JSON.stringify(profile, null, 2);

  // Keep the file readable: a row such as a field or role entry goes on one
  // line when it only holds simple values.
  const compactRows = prettyJSON.replace(
    /\{\n(\s+)("key": [^\n]*[^\n{[]\n(?:\1"[^"\n]+": [^\n]*[^\n{[]\n)*)\s*\}/g,
    (_match, _indent: string, body: string) =>
      `{ ${body
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join(" ")} }`,
  );

  return `${compactRows}\n`;
}
