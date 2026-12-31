// Pure checks for creator rows (no Zotero access). Shared by the warning while
// editing and by the library check.

export interface CreatorNameInput {
  creatorTypeID?: number;
  creatorType?: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  fieldMode?: number;
}

export interface CreatorWithoutFirstName {
  index: number;
  creatorTypeKey: string;
  name: string;
}

export interface CreatorRowsCheckConfig {
  creatorLayoutByItemType?: Record<
    string,
    { warnNameWithoutFirstName?: boolean } | undefined
  >;
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Returns every creator that has a name but no first name: a single-field
 * name or a last name alone. In a court decision this is usually a court
 * entered as a person by mistake.
 */
export function findCreatorsWithoutFirstName(
  creators:
    ReadonlyArray<CreatorNameInput | null | undefined> | null | undefined,
  getCreatorTypeName: (id: number) => string,
): CreatorWithoutFirstName[] {
  const hits: CreatorWithoutFirstName[] = [];
  if (!creators || typeof (creators as unknown[]).length !== "number") {
    return hits;
  }
  for (let index = 0; index < creators.length; index++) {
    const creator = creators[index];
    if (!creator || typeof creator !== "object") continue;
    const name = text(creator.lastName) || text(creator.name);
    if (!name || text(creator.firstName)) continue;
    let creatorTypeKey = text(creator.creatorType);
    if (!creatorTypeKey && typeof creator.creatorTypeID === "number") {
      try {
        creatorTypeKey = text(getCreatorTypeName(creator.creatorTypeID));
      } catch (_error) {
        creatorTypeKey = "";
      }
    }
    hits.push({ index, creatorTypeKey, name });
  }
  return hits;
}

/** true only if the profile asks for the check for this item type. */
export function isCreatorNameCheckEnabled(
  itemTypeKey: string,
  config: CreatorRowsCheckConfig | null | undefined,
): boolean {
  const key = text(itemTypeKey);
  if (!key) return false;
  const layout = config?.creatorLayoutByItemType;
  if (!layout || typeof layout !== "object") return false;
  if (!Object.prototype.hasOwnProperty.call(layout, key)) return false;
  return layout[key]?.warnNameWithoutFirstName === true;
}
