import { getActiveLabelConfig } from "../config/profileStore";
import { LabelResolution } from "./labelTypes";

function normalizeKey(value: unknown) {
  return String(value || "").trim();
}

export function getItemTypeName(itemType: string | number) {
  if (typeof itemType === "string") {
    return normalizeKey(itemType);
  }

  try {
    return normalizeKey(Zotero.ItemTypes.getName(itemType));
  } catch (_e) {
    return "";
  }
}

export function getFieldName(field: string | number) {
  if (typeof field === "string") {
    return normalizeKey(field);
  }

  try {
    return normalizeKey(Zotero.ItemFields.getName(field));
  } catch (_e) {
    return "";
  }
}

export function resolveItemTypeLabel(
  itemType: string | number,
  fallbackLabel: string,
): LabelResolution {
  const itemTypeKey = getItemTypeName(itemType);
  const labelConfig = getActiveLabelConfig();
  const overrideLabel = labelConfig.itemTypeLabels[itemTypeKey];

  if (overrideLabel) {
    return {
      source: "override:itemType",
      effectiveLabel: overrideLabel,
      overrideLabel,
    };
  }

  return {
    source: "fallback",
    effectiveLabel: normalizeKey(fallbackLabel) || itemTypeKey || "Eintrag",
  };
}

export function resolveItemTypeHelpText(itemType: string | number) {
  const itemTypeKey = getItemTypeName(itemType);
  if (!itemTypeKey) {
    return "";
  }

  const labelConfig = getActiveLabelConfig();
  return normalizeKey(labelConfig.itemTypeHelpByItemType?.[itemTypeKey]);
}

export function resolveFieldLabel(options: {
  field: string | number;
  itemType?: string | number;
  fallbackLabel: string;
}): LabelResolution {
  const labelConfig = getActiveLabelConfig();
  const fieldKey = getFieldName(options.field);
  const itemTypeKey = options.itemType ? getItemTypeName(options.itemType) : "";

  if (itemTypeKey) {
    const itemTypeMap = labelConfig.fieldLabelsByItemType[itemTypeKey];
    const itemTypeOverride = itemTypeMap?.[fieldKey];
    if (itemTypeOverride) {
      return {
        source: "override:itemTypeField",
        effectiveLabel: itemTypeOverride,
        overrideLabel: itemTypeOverride,
      };
    }
  }

  const globalOverride = labelConfig.fieldLabelsGlobal[fieldKey];
  if (globalOverride) {
    return {
      source: "override:globalField",
      effectiveLabel: globalOverride,
      overrideLabel: globalOverride,
    };
  }

  return {
    source: "fallback",
    effectiveLabel: normalizeKey(options.fallbackLabel) || fieldKey || "Feld",
  };
}

export function resolveFieldHelpText(options: {
  field: string | number;
  itemType?: string | number;
}) {
  const labelConfig = getActiveLabelConfig();
  const fieldKey = getFieldName(options.field);
  const itemTypeKey = options.itemType ? getItemTypeName(options.itemType) : "";

  if (!itemTypeKey || !fieldKey) {
    return "";
  }

  return normalizeKey(
    labelConfig.fieldHelpByItemType?.[itemTypeKey]?.[fieldKey],
  );
}

export function resolveCreatorTypeLabel(options: {
  itemTypeKey: string;
  creatorTypeKey: string;
  fallbackLabel: string;
}): LabelResolution {
  const config = getActiveLabelConfig();
  const perItemType = normalizeKey(
    config.creatorTypeLabelsByItemType?.[options.itemTypeKey]?.[
      options.creatorTypeKey
    ],
  );
  if (perItemType) {
    return {
      source: "override:itemTypeCreator",
      effectiveLabel: perItemType,
      overrideLabel: perItemType,
    };
  }
  const global = normalizeKey(
    config.creatorTypeLabels?.[options.creatorTypeKey],
  );
  if (global) {
    return {
      source: "override:globalCreator",
      effectiveLabel: global,
      overrideLabel: global,
    };
  }
  return {
    source: "fallback",
    effectiveLabel: normalizeKey(options.fallbackLabel),
  };
}
