import { LabelConfig } from "../labels/labelTypes";
import { ItemTypeProfile, LabelProfile } from "./profileTypes";

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeItemTypeKey(value: unknown) {
  return normalizeText(value);
}

function adaptCreatorRows(
  creatorRows: unknown,
  target: LabelConfig,
  itemTypeKey: string,
) {
  if (
    !creatorRows ||
    typeof creatorRows !== "object" ||
    Array.isArray(creatorRows)
  ) {
    return;
  }
  const raw = creatorRows as Record<string, unknown>;
  const position =
    raw.position === "afterFields" ? "afterFields" : "afterTitle";
  const warnNameWithoutFirstName = raw.warnNameWithoutFirstName === true;
  // Zotero's arrangement without a check needs no entry.
  if (position === "afterTitle" && !warnNameWithoutFirstName) return;
  target.creatorLayoutByItemType = target.creatorLayoutByItemType || {};
  target.creatorLayoutByItemType[itemTypeKey] = {
    position,
    warnNameWithoutFirstName,
  };
}

function adaptItemType(
  itemTypeProfile: ItemTypeProfile,
  target: LabelConfig,
  itemTypeKey: string,
) {
  const itemTypeLabel = normalizeText(itemTypeProfile.itemTypeLabel);
  if (itemTypeLabel) {
    target.itemTypeLabels[itemTypeKey] = itemTypeLabel;
  }

  const itemTypeHelpText = normalizeText(itemTypeProfile.itemTypeHelpText);
  if (itemTypeHelpText) {
    target.itemTypeHelpByItemType = target.itemTypeHelpByItemType || {};
    target.itemTypeHelpByItemType[itemTypeKey] = itemTypeHelpText;
  }

  adaptCreatorRows(itemTypeProfile.creatorRows, target, itemTypeKey);

  // Role labels apply with or without a field list.
  const creatorLabelsByType: Record<string, string> = {};
  if (Array.isArray(itemTypeProfile.creatorTypesAvailable)) {
    for (const creatorType of itemTypeProfile.creatorTypesAvailable) {
      const creatorTypeKey = normalizeText(creatorType?.key);
      const creatorTypeLabel = normalizeText(creatorType?.label);
      if (!creatorTypeKey || !creatorTypeLabel) {
        continue;
      }
      creatorLabelsByType[creatorTypeKey] = creatorTypeLabel;
    }
  }
  if (Object.keys(creatorLabelsByType).length) {
    target.creatorTypeLabelsByItemType =
      target.creatorTypeLabelsByItemType || {};
    target.creatorTypeLabelsByItemType[itemTypeKey] = creatorLabelsByType;
  }

  if (!Array.isArray(itemTypeProfile.fields)) {
    return;
  }

  const order: string[] = [];
  const labelsByField: Record<string, string> = {};
  const helpByField: Record<string, string> = {};
  const seenFieldKeys = new Set<string>();

  // Every entry with a key counts for the order, even with an empty label:
  // existing profiles list fields only to arrange them. With zoteroLayout
  // the list supplies labels and tooltips only, so the item type keeps
  // Zotero's arrangement exactly as if it were not in the profile.
  const usesZoteroLayout = itemTypeProfile.zoteroLayout === true;

  for (const field of itemTypeProfile.fields) {
    const fieldKey = normalizeText(field?.key);
    if (!fieldKey) {
      continue;
    }

    const normalizedFieldKey = fieldKey.toLocaleLowerCase();
    if (seenFieldKeys.has(normalizedFieldKey)) {
      continue;
    }

    seenFieldKeys.add(normalizedFieldKey);
    order.push(fieldKey);

    const fieldLabel = normalizeText(field?.label);
    if (fieldLabel) {
      labelsByField[fieldKey] = fieldLabel;
    }

    const helpText = normalizeText(field?.helpText);
    if (helpText) {
      helpByField[fieldKey] = helpText;
    }
  }

  if (Object.keys(labelsByField).length) {
    target.fieldLabelsByItemType[itemTypeKey] = labelsByField;
  }

  if (Object.keys(helpByField).length) {
    target.fieldHelpByItemType = target.fieldHelpByItemType || {};
    target.fieldHelpByItemType[itemTypeKey] = helpByField;
  }

  if (order.length && !usesZoteroLayout) {
    target.fieldLayoutByItemType = target.fieldLayoutByItemType || {};
    target.fieldLayoutByItemType[itemTypeKey] = { order };
  }
}

export function createEmptyLabelConfig(): LabelConfig {
  return {
    itemTypeLabels: {},
    fieldLabelsGlobal: {},
    fieldLabelsByItemType: {},
  };
}

export function adaptProfileToLabelConfig(
  profile: LabelProfile | null | undefined,
) {
  const result = createEmptyLabelConfig();

  const creatorTooltip = normalizeText(profile?.creators?.roleTypeTooltip);
  if (creatorTooltip) {
    result.creatorRoleTypeTooltip = creatorTooltip;
  }

  const creatorTypeLabels: Record<string, string> = {};
  const creatorTypes = Array.isArray(profile?.creators?.types)
    ? profile?.creators?.types
    : [];
  for (const creatorType of creatorTypes) {
    const key = normalizeText(creatorType?.key);
    const label = normalizeText(creatorType?.label);
    if (!key || !label) {
      continue;
    }
    creatorTypeLabels[key] = label;
  }
  if (Object.keys(creatorTypeLabels).length) {
    result.creatorTypeLabels = creatorTypeLabels;
  }

  if (!profile?.itemTypes || typeof profile.itemTypes !== "object") {
    return result;
  }

  for (const [itemTypeKeyRaw, itemTypeProfile] of Object.entries(
    profile.itemTypes,
  )) {
    const itemTypeKey = normalizeItemTypeKey(itemTypeKeyRaw);
    if (
      !itemTypeKey ||
      !itemTypeProfile ||
      typeof itemTypeProfile !== "object"
    ) {
      continue;
    }

    adaptItemType(itemTypeProfile, result, itemTypeKey);
  }

  if (
    !result.fieldLayoutByItemType ||
    !Object.keys(result.fieldLayoutByItemType).length
  ) {
    delete result.fieldLayoutByItemType;
  }

  if (
    !result.itemTypeHelpByItemType ||
    !Object.keys(result.itemTypeHelpByItemType).length
  ) {
    delete result.itemTypeHelpByItemType;
  }

  if (
    !result.fieldHelpByItemType ||
    !Object.keys(result.fieldHelpByItemType).length
  ) {
    delete result.fieldHelpByItemType;
  }

  if (
    !result.creatorTypeLabelsByItemType ||
    !Object.keys(result.creatorTypeLabelsByItemType).length
  ) {
    delete result.creatorTypeLabelsByItemType;
  }

  return result;
}
