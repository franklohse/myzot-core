export type LabelSource =
  | "override:itemType"
  | "override:itemTypeField"
  | "override:globalField"
  | "override:itemTypeCreator"
  | "override:globalCreator"
  | "fallback";

export type ItemTypeLabelMap = Record<string, string>;
export type ItemTypeHelpMap = Record<string, string>;
export type FieldLabelMap = Record<string, string>;
export type ItemTypeFieldLabelMap = Record<string, FieldLabelMap>;
export type ItemTypeFieldHelpMap = Record<string, FieldLabelMap>;
export type CreatorTypeLabelMap = Record<string, string>;
export type ItemTypeCreatorTypeLabelMap = Record<string, CreatorTypeLabelMap>;

export interface ItemTypeFieldLayoutConfig {
  order: string[];
  hide?: string[];
}

export type ItemTypeFieldLayoutMap = Record<string, ItemTypeFieldLayoutConfig>;

export type CreatorRowsPosition = "afterTitle" | "afterFields";

export interface ItemTypeCreatorLayoutConfig {
  position: CreatorRowsPosition;
  warnNameWithoutFirstName: boolean;
}

export type ItemTypeCreatorLayoutMap = Record<
  string,
  ItemTypeCreatorLayoutConfig
>;

export interface LabelConfig {
  itemTypeLabels: ItemTypeLabelMap;
  itemTypeHelpByItemType?: ItemTypeHelpMap;
  fieldLabelsGlobal: FieldLabelMap;
  fieldLabelsByItemType: ItemTypeFieldLabelMap;
  fieldHelpByItemType?: ItemTypeFieldHelpMap;
  fieldLayoutByItemType?: ItemTypeFieldLayoutMap;
  creatorLayoutByItemType?: ItemTypeCreatorLayoutMap;
  creatorRoleTypeTooltip?: string;
  creatorTypeLabels?: CreatorTypeLabelMap;
  creatorTypeLabelsByItemType?: ItemTypeCreatorTypeLabelMap;
}

export interface LabelResolution {
  source: LabelSource;
  effectiveLabel: string;
  overrideLabel?: string;
}

export interface FieldLabelPreviewRow {
  fieldKey: string;
  zoteroLabel: string;
  effectiveLabel: string;
  source: LabelSource;
  overrideLabel?: string;
  cslLabel: string;
}
