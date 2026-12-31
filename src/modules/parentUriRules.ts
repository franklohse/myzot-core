import {
  getActiveLabelConfig,
  getActiveProfileDefinition,
} from "../config/profileStore";
import { getString } from "../utils/locale";
import {
  ProfileParentUriCreatorSeedMode,
  ProfileParentUriLockedFieldEntry,
  ProfileParentUriRelationEntry,
  ZoteroItemTypeName,
} from "../config/profileTypes";

export type FieldMirrorMapping = {
  parentField: string;
  childField: string;
  required?: boolean;
};

export type ParentBibliographyBehavior =
  "add-parent-uncited" | "no-parent-injection";

export type CreatorSeedMode = ProfileParentUriCreatorSeedMode;

export type ParentChildRelationRule = {
  id: string;
  childTypeName: ZoteroItemTypeName;
  parentTypeName: ZoteroItemTypeName;
  mirroredFields: FieldMirrorMapping[];
  bibliographyBehavior: ParentBibliographyBehavior;
  autoMatchParentTitleField?: string;
  deriveChildTitleFromParentShortTitle?: boolean;
  creatorSeedMode?: CreatorSeedMode;
  /** Ask whether the main work's authors become the contribution's editors. */
  askParentAuthorsAsEditors: boolean;
};

export type ConfiguredRelation = {
  childTypeName: ZoteroItemTypeName;
  parentTypeName: ZoteroItemTypeName;
};

export const PARENT_CHILD_RELATION_RULES: ParentChildRelationRule[] = [
  {
    id: "encyclopedia-article-to-book",
    childTypeName: "encyclopediaArticle",
    parentTypeName: "book",
    mirroredFields: [
      { parentField: "title", childField: "encyclopediaTitle" },
      { parentField: "shortTitle", childField: "shortTitle" },
    ],
    bibliographyBehavior: "add-parent-uncited",
    autoMatchParentTitleField: "encyclopediaTitle",
    deriveChildTitleFromParentShortTitle: true,
    creatorSeedMode: "none",
    askParentAuthorsAsEditors: false,
  },
  {
    id: "book-section-to-book",
    childTypeName: "bookSection",
    parentTypeName: "book",
    mirroredFields: [
      { parentField: "title", childField: "bookTitle" },
      { parentField: "shortTitle", childField: "shortTitle" },
      { parentField: "date", childField: "date" },
      { parentField: "edition", childField: "edition" },
    ],
    bibliographyBehavior: "no-parent-injection",
    autoMatchParentTitleField: "bookTitle",
    deriveChildTitleFromParentShortTitle: false,
    creatorSeedMode: "authors-editors-to-editors",
    askParentAuthorsAsEditors: false,
  },
];

const itemTypeIdByName = new Map<string, number | null>();

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function isZoteroItemTypeName(value: string): value is ZoteroItemTypeName {
  return !!value && typeof Zotero.ItemTypes.getID(value) === "number";
}

function cloneMirroredFields(mirroredFields: FieldMirrorMapping[]) {
  return mirroredFields.map((entry) => ({
    parentField: entry.parentField,
    childField: entry.childField,
    required: entry.required,
  }));
}

function cloneRelationRule(
  rule: ParentChildRelationRule,
): ParentChildRelationRule {
  return {
    id: rule.id,
    childTypeName: rule.childTypeName,
    parentTypeName: rule.parentTypeName,
    mirroredFields: cloneMirroredFields(rule.mirroredFields),
    bibliographyBehavior: rule.bibliographyBehavior,
    autoMatchParentTitleField: rule.autoMatchParentTitleField,
    deriveChildTitleFromParentShortTitle:
      rule.deriveChildTitleFromParentShortTitle,
    creatorSeedMode: rule.creatorSeedMode,
    askParentAuthorsAsEditors: rule.askParentAuthorsAsEditors,
  };
}

function mapLockedFieldsToMirroredFields(
  lockedFields: ProfileParentUriLockedFieldEntry[],
) {
  const mirroredFields: FieldMirrorMapping[] = [];

  for (const entry of lockedFields) {
    const parentField = normalizeText(entry?.parentField);
    const childField = normalizeText(entry?.childField);
    if (!parentField || !childField) {
      continue;
    }

    mirroredFields.push({
      parentField,
      childField,
      required: entry.required !== false,
    });
  }

  return mirroredFields;
}

function createDefaultRuleMapByChildType() {
  const byChildType = new Map<ZoteroItemTypeName, ParentChildRelationRule>();
  for (const rule of PARENT_CHILD_RELATION_RULES) {
    byChildType.set(rule.childTypeName, cloneRelationRule(rule));
  }
  return byChildType;
}

function parseRelationFromProfile(
  relation: ProfileParentUriRelationEntry,
  defaultRule: ParentChildRelationRule | undefined,
): ParentChildRelationRule | null {
  const childTypeName = normalizeText(relation.childType);
  const parentTypeName = normalizeText(relation.parentType);
  if (
    !isZoteroItemTypeName(childTypeName) ||
    !isZoteroItemTypeName(parentTypeName)
  ) {
    return null;
  }

  const bibliographyBehaviorRaw = relation.bibliographyBehavior;
  const bibliographyBehavior: ParentBibliographyBehavior =
    bibliographyBehaviorRaw === "add-parent-uncited" ||
    bibliographyBehaviorRaw === "no-parent-injection"
      ? bibliographyBehaviorRaw
      : defaultRule?.bibliographyBehavior || "no-parent-injection";

  const lockedFields = Array.isArray(relation.lockedFields)
    ? mapLockedFieldsToMirroredFields(relation.lockedFields)
    : [];
  let mirroredFields = lockedFields.length
    ? lockedFields
    : cloneMirroredFields(defaultRule?.mirroredFields || []);

  if (childTypeName === "bookSection") {
    mirroredFields = mirroredFields.filter(
      (mapping) =>
        mapping.childField === "bookTitle" ||
        mapping.childField === "shortTitle" ||
        mapping.childField === "date" ||
        mapping.childField === "edition" ||
        mapping.childField === "place",
    );
  }

  const autoMatchParentTitleField =
    normalizeText(relation.autoMatchParentTitleField) ||
    defaultRule?.autoMatchParentTitleField;

  const deriveChildTitleFromParentShortTitle =
    typeof relation.deriveChildTitleFromParentShortTitle === "boolean"
      ? relation.deriveChildTitleFromParentShortTitle
      : !!defaultRule?.deriveChildTitleFromParentShortTitle;

  const creatorSeedModeRaw = relation.creatorSeedMode;
  const creatorSeedMode: CreatorSeedMode =
    creatorSeedModeRaw === "authors-editors-to-editors" ||
    creatorSeedModeRaw === "none"
      ? creatorSeedModeRaw
      : defaultRule?.creatorSeedMode || "authors-editors-to-editors";

  // Not inherited from the built-in defaults: only a profile can switch it on.
  const askParentAuthorsAsEditors = relation.askParentAuthorsAsEditors === true;

  return {
    id: `profile-${childTypeName}-to-${parentTypeName}`,
    childTypeName,
    parentTypeName,
    mirroredFields,
    bibliographyBehavior,
    autoMatchParentTitleField,
    deriveChildTitleFromParentShortTitle,
    creatorSeedMode,
    askParentAuthorsAsEditors,
  };
}

function getProfileRelationRuleMapByChildType() {
  try {
    const profile = getActiveProfileDefinition();
    const relations = profile?.parentUri?.relations;
    if (!Array.isArray(relations)) {
      return null;
    }

    const defaultRulesByChildType = createDefaultRuleMapByChildType();
    const profileRulesByChildType = new Map<
      ZoteroItemTypeName,
      ParentChildRelationRule
    >();

    for (const relation of relations) {
      if (
        !relation ||
        typeof relation !== "object" ||
        Array.isArray(relation)
      ) {
        continue;
      }

      const relationChildType = normalizeText(relation.childType);
      const defaultRule = isZoteroItemTypeName(relationChildType)
        ? defaultRulesByChildType.get(relationChildType)
        : undefined;

      const parsedRule = parseRelationFromProfile(relation, defaultRule);
      if (!parsedRule) {
        continue;
      }

      profileRulesByChildType.set(parsedRule.childTypeName, parsedRule);
    }

    return profileRulesByChildType.size ? profileRulesByChildType : null;
  } catch (_error) {
    return null;
  }
}

function getEffectiveRelationRules() {
  const profileRulesByChildType = getProfileRelationRuleMapByChildType();
  return profileRulesByChildType
    ? Array.from(profileRulesByChildType.values())
    : [];
}

function getConfiguredProfileRelations(): ProfileParentUriRelationEntry[] {
  try {
    const profile = getActiveProfileDefinition();
    const relations = profile?.parentUri?.relations;
    if (!Array.isArray(relations)) {
      return [];
    }

    return relations.filter(
      (relation) =>
        !!relation && typeof relation === "object" && !Array.isArray(relation),
    );
  } catch (_error) {
    return [];
  }
}

export function getConfiguredRelations(): ConfiguredRelation[] {
  const seen = new Set<string>();
  const result: ConfiguredRelation[] = [];

  for (const relation of getConfiguredProfileRelations()) {
    const childTypeName = normalizeText(relation.childType);
    const parentTypeName = normalizeText(relation.parentType);
    if (
      !isZoteroItemTypeName(childTypeName) ||
      !isZoteroItemTypeName(parentTypeName)
    ) {
      continue;
    }

    const key = `${childTypeName}=>${parentTypeName}`;
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push({ childTypeName, parentTypeName });
  }

  return result;
}

export function isRelationConfigured(
  childTypeNameRaw: string,
  parentTypeNameRaw?: string,
) {
  const childTypeName = normalizeText(childTypeNameRaw);
  const parentTypeName = normalizeText(parentTypeNameRaw);
  if (!childTypeName) {
    return false;
  }

  for (const relation of getConfiguredProfileRelations()) {
    if (normalizeText(relation.childType) !== childTypeName) {
      continue;
    }
    if (
      parentTypeName &&
      normalizeText(relation.parentType) !== parentTypeName
    ) {
      continue;
    }
    return true;
  }

  return false;
}

export function getRelationCreateChildMenuLabel(
  childTypeNameRaw: string,
  parentTypeNameRaw: string,
  fallbackLabel: string,
) {
  const childTypeName = normalizeText(childTypeNameRaw);
  const parentTypeName = normalizeText(parentTypeNameRaw);
  if (!childTypeName || !parentTypeName) {
    return fallbackLabel;
  }

  for (const relation of getConfiguredProfileRelations()) {
    if (normalizeText(relation.childType) !== childTypeName) {
      continue;
    }
    if (normalizeText(relation.parentType) !== parentTypeName) {
      continue;
    }

    const example = normalizeText(relation.menuExample);
    const createLabel = (type: string) =>
      example
        ? getString("child-create-example", { args: { type, example } })
        : getString("child-create", { args: { type } });

    const profileTypeLabel = normalizeText(
      getActiveLabelConfig().itemTypeLabels?.[childTypeName],
    );
    if (profileTypeLabel) {
      return createLabel(profileTypeLabel);
    }

    const childTypeID = getItemTypeIDByName(childTypeName);
    if (typeof childTypeID === "number") {
      try {
        const localizedTypeLabel = normalizeText(
          Zotero.ItemTypes.getLocalizedString(childTypeID),
        );
        if (localizedTypeLabel) {
          return createLabel(localizedTypeLabel);
        }
      } catch (_error) {
        // Ignore and fallback.
      }
    }

    return fallbackLabel;
  }

  return fallbackLabel;
}

function getProfileBibliographyBehaviorByChildType() {
  try {
    const profile = getActiveProfileDefinition();
    const rawMap = profile?.parentUri?.bibliographyBehaviorByChildType;
    if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) {
      return null;
    }

    return rawMap;
  } catch (_error) {
    return null;
  }
}

function getProfileBibliographyBehaviorOverride(
  childTypeName: string,
): ParentBibliographyBehavior | null {
  const behaviorByChildType = getProfileBibliographyBehaviorByChildType();
  if (!behaviorByChildType) {
    return null;
  }

  const rawBehavior = behaviorByChildType[childTypeName];
  if (
    rawBehavior === "add-parent-uncited" ||
    rawBehavior === "no-parent-injection"
  ) {
    return rawBehavior;
  }

  return null;
}

function getItemTypeIDByName(itemTypeName: string): number | null {
  if (itemTypeIdByName.has(itemTypeName)) {
    return itemTypeIdByName.get(itemTypeName) ?? null;
  }

  const resolved = Zotero.ItemTypes.getID(itemTypeName);
  const normalized = typeof resolved === "number" ? resolved : null;
  itemTypeIdByName.set(itemTypeName, normalized);
  return normalized;
}

export function getRelationRuleForChildItem(
  childItem: Zotero.Item,
): ParentChildRelationRule | null {
  for (const rule of getEffectiveRelationRules()) {
    const childTypeID = getItemTypeIDByName(rule.childTypeName);
    if (childTypeID === null) {
      continue;
    }

    if (childItem.itemTypeID === childTypeID) {
      return rule;
    }
  }

  return null;
}

export function getRelationRuleByTypes(
  childTypeNameRaw: string,
  parentTypeNameRaw?: string,
): ParentChildRelationRule | null {
  const childTypeName = normalizeText(childTypeNameRaw);
  const parentTypeName = normalizeText(parentTypeNameRaw);
  if (!childTypeName) {
    return null;
  }

  for (const rule of getEffectiveRelationRules()) {
    if (rule.childTypeName !== childTypeName) {
      continue;
    }
    if (parentTypeName && rule.parentTypeName !== parentTypeName) {
      continue;
    }
    return cloneRelationRule(rule);
  }

  return null;
}

export function isSupportedChildItem(item: Zotero.Item) {
  return getRelationRuleForChildItem(item) !== null;
}

export function getParentTypeIDForChildItem(
  childItem: Zotero.Item,
): number | null {
  const rule = getRelationRuleForChildItem(childItem);
  if (!rule) {
    return null;
  }

  return getItemTypeIDByName(rule.parentTypeName);
}

export function getBibliographyBehaviorForChildItem(
  childItem: Zotero.Item,
): ParentBibliographyBehavior | null {
  const rule = getRelationRuleForChildItem(childItem);
  if (!rule) {
    return null;
  }

  return (
    getProfileBibliographyBehaviorOverride(rule.childTypeName) ||
    rule.bibliographyBehavior
  );
}

function isParentCompatibleForChild(
  parentItem: Zotero.Item,
  childItem: Zotero.Item,
) {
  const expectedParentTypeID = getParentTypeIDForChildItem(childItem);
  if (expectedParentTypeID === null) {
    return false;
  }
  return parentItem.itemTypeID === expectedParentTypeID;
}

export function getChildCreatorsLabel(item: Zotero.Item) {
  const creators = (item.getCreators() || []) as Array<{ lastName?: string }>;
  const lastNames = creators
    .map((creator) => String(creator?.lastName || "").trim())
    .filter(Boolean);
  return lastNames.join("/");
}

export function buildDerivedChildTitle(
  item: Zotero.Item,
  parentShortTitle: string,
) {
  const shortTitle = String(parentShortTitle || "").trim();
  if (!shortTitle) {
    return null;
  }

  const creatorsLabel = getChildCreatorsLabel(item);
  if (creatorsLabel) {
    return `${creatorsLabel} in ${shortTitle}`;
  }

  const existingTitle = String(item.getField("title") || "").trim();
  const marker = " in ";
  const markerIndex = existingTitle.lastIndexOf(marker);
  if (markerIndex > 0) {
    return `${existingTitle.slice(0, markerIndex)}${marker}${shortTitle}`;
  }

  return null;
}

export type MirrorOptions = {
  /**
   * Tells whether an empty parent value may empty the given child field. By
   * default a contribution keeps its own value while the parent has none.
   */
  mayClear?: (childField: string, parentField: string) => boolean;
};

export function applyMirroredParentFields(
  parentItem: Zotero.Item,
  childItem: Zotero.Item,
  options: MirrorOptions = {},
) {
  const rule = getRelationRuleForChildItem(childItem);
  if (!rule) {
    return [] as string[];
  }

  if (!isParentCompatibleForChild(parentItem, childItem)) {
    return [] as string[];
  }

  const changedFields: string[] = [];

  for (const mapping of rule.mirroredFields) {
    const parentValue = String(parentItem.getField(mapping.parentField) || "");
    const childValue = String(childItem.getField(mapping.childField) || "");
    if (childValue === parentValue) {
      continue;
    }
    if (
      !parentValue &&
      !options.mayClear?.(mapping.childField, mapping.parentField)
    ) {
      continue;
    }
    childItem.setField(mapping.childField, parentValue);
    changedFields.push(mapping.childField);
  }

  if (rule.deriveChildTitleFromParentShortTitle) {
    const expectedDerivedTitle = buildDerivedChildTitle(
      childItem,
      String(parentItem.getField("shortTitle") || ""),
    );
    if (expectedDerivedTitle !== null) {
      const currentTitle = String(childItem.getField("title") || "");
      if (currentTitle !== expectedDerivedTitle) {
        childItem.setField("title", expectedDerivedTitle);
        changedFields.push("title");
      }
    }
  }

  return changedFields;
}
