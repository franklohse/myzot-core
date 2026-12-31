// Read-only analysis of a library for the "Beiträge abgleichen" assistant.
//
// Nothing in this module writes to the database. It collects all
// contributions (children) of the selected library, tries to find the work
// (parent) each one belongs to and describes the open cases in a plan that the
// window shows and reconcileApply.ts executes.

import {
  buildDerivedChildTitle,
  FieldMirrorMapping,
  getRelationRuleForChildItem,
  ParentChildRelationRule,
} from "../parentUriRules";
import { buildChildCreators } from "../nativeBookSectionCommandPatch";
import { extractParentURIsFromText } from "../parentUriExtra";
import { isRelatedBothWays } from "../parentRelatedLink";
import {
  ChildCase,
  ChildCaseGroup,
  ChildProblem,
  DraftCreator,
  EDITORS_FIELD,
  FieldChange,
  ItemSummary,
  NewParentDraft,
  ParentCandidate,
  ParentCandidateMatch,
  ParentFieldInput,
  ParentFillCase,
  ReconcilePlan,
  RELATED_FIELD,
} from "./reconcileTypes";

/** Fields copied into a new parent if the contributions have them. */
const SHARED_DRAFT_FIELDS = [
  "publisher",
  "place",
  "ISBN",
  "series",
  "seriesNumber",
  "volume",
  "numberOfVolumes",
  "language",
];

const SIMILAR_PREFIX_MIN_LENGTH = 12;
const SIMILAR_JACCARD_MIN = 0.8;

const MATCH_RANK: Record<ParentCandidateMatch, number> = {
  existingLink: 0,
  exactTitle: 1,
  similarTitle: 2,
  shortTitle: 3,
  related: 4,
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function getFieldSafe(item: Zotero.Item, field: string) {
  try {
    const value = item.getField(field as any);
    return value == null ? "" : String(value);
  } catch (_error) {
    return "";
  }
}

function getItemTypeName(item: Zotero.Item) {
  try {
    return String(Zotero.ItemTypes.getName(item.itemTypeID) || "");
  } catch (_error) {
    return "";
  }
}

function getItemTypeID(typeName: string) {
  const id = Zotero.ItemTypes.getID(typeName);
  return typeof id === "number" ? id : null;
}

function isFieldValidForType(field: string, itemTypeID: number) {
  try {
    const fieldID = Zotero.ItemFields.getID(field);
    return (
      typeof fieldID === "number" &&
      !!Zotero.ItemFields.isValidForType(fieldID, itemTypeID)
    );
  } catch (_error) {
    return false;
  }
}

function extractParentURIs(item: Zotero.Item) {
  return extractParentURIsFromText(getFieldSafe(item, "extra"));
}

function exactKey(value: string) {
  return value.trim().toLocaleLowerCase();
}

/** Lower case, unified quotes, no punctuation, single spaces. */
export function normalizeTitleForComparison(value: string) {
  return String(value || "")
    .normalize("NFC")
    .toLocaleLowerCase()
    .replace(
      /[\u201e\u201c\u201d\u201a\u2018\u2019\u00ab\u00bb\u2039\u203a"'`´]/g,
      "",
    )
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(normalized: string) {
  return normalized ? normalized.split(" ") : [];
}

function numberTokens(tokens: string[]) {
  return tokens
    .filter((token) => /^\d+$/.test(token))
    .sort()
    .join(",");
}

/**
 * Conservative similarity of two normalized titles: equal, one is a prefix of
 * the other at a word boundary (at least 12 characters, covers a missing
 * subtitle), or word overlap (Jaccard) of at least 0.8. Titles with different
 * numbers (volume, edition) are never similar.
 */
export function isSimilarTitle(normalizedA: string, normalizedB: string) {
  if (!normalizedA || !normalizedB) {
    return false;
  }
  if (normalizedA === normalizedB) {
    return true;
  }
  const tokensA = tokenize(normalizedA);
  const tokensB = tokenize(normalizedB);

  const [shorter, longer] =
    normalizedA.length <= normalizedB.length
      ? [normalizedA, normalizedB]
      : [normalizedB, normalizedA];
  if (
    shorter.length >= SIMILAR_PREFIX_MIN_LENGTH &&
    longer.startsWith(`${shorter} `)
  ) {
    return true;
  }

  if (numberTokens(tokensA) !== numberTokens(tokensB)) {
    return false;
  }
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) {
      intersection++;
    }
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 && intersection / union >= SIMILAR_JACCARD_MIN;
}

function normalizeEdition(value: string) {
  const text = String(value || "").trim();
  if (!text) {
    return "";
  }
  const number = /\d+/.exec(text);
  return number ? String(Number(number[0])) : normalizeTitleForComparison(text);
}

function compareText(a: string, b: string) {
  return a.localeCompare(b, undefined, { sensitivity: "base" });
}

function countValues(values: string[]) {
  const counts = new Map<string, number>();
  const order: string[] = [];
  for (const raw of values) {
    const value = String(raw || "").trim();
    if (!value) {
      continue;
    }
    if (!counts.has(value)) {
      order.push(value);
    }
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  // Stable: most frequent first, ties in order of first appearance.
  return order
    .map((value, index) => ({ value, count: counts.get(value) || 0, index }))
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .map(({ value, count }) => ({ value, count }));
}

function buildFieldInput(
  field: string,
  required: boolean,
  values: string[],
  options: { mostFrequent?: boolean } = {},
): ParentFieldInput {
  const suggestions = countValues(values);
  // Only prefill when the contributions agree: the window takes the value
  // over as it is and MyZot must not guess between differing values. The
  // title of a draft is the exception (the group is built on that title).
  let value =
    options.mostFrequent || suggestions.length === 1
      ? suggestions[0]?.value || ""
      : "";
  // A short title of an imported book section is usually the short title of
  // the article. Only propose it if two contributions agree.
  if (field === "shortTitle" && (suggestions[0]?.count || 0) < 2) {
    value = "";
  }
  return { field, required, value, suggestions };
}

// ---------------------------------------------------------------------------
// Creators
// ---------------------------------------------------------------------------

function getCreatorTypeName(creator: any) {
  const direct =
    typeof creator?.creatorType === "string" ? creator.creatorType : "";
  if (direct && !/^\d+$/.test(direct)) {
    return direct;
  }
  const id = Number(creator?.creatorTypeID ?? creator?.creatorType);
  if (!Number.isFinite(id)) {
    return "";
  }
  try {
    return String(Zotero.CreatorTypes.getName(id) || "");
  } catch (_error) {
    return "";
  }
}

function toDraftCreator(
  creator: any,
  creatorType: string,
): DraftCreator | null {
  if (creator?.fieldMode === 1) {
    const name = String(creator?.name || creator?.lastName || "").trim();
    return name ? { creatorType, name, fieldMode: 1 } : null;
  }
  const lastName = String(creator?.lastName ?? "").trim();
  if (!lastName) {
    return null;
  }
  return {
    creatorType,
    firstName: String(creator?.firstName ?? "").trim(),
    lastName,
  };
}

function getCreatorsOfType(item: Zotero.Item, typeName: string, as: string) {
  const creators = ((item.getCreators?.() || []) as any[])
    .filter((creator) => getCreatorTypeName(creator) === typeName)
    .map((creator) => toDraftCreator(creator, as))
    .filter((creator): creator is DraftCreator => !!creator);
  return creators;
}

function formatCreator(creator: DraftCreator) {
  if (creator.fieldMode === 1) {
    return String(creator.name || creator.lastName || "").trim();
  }
  const lastName = String(creator.lastName || "").trim();
  const firstName = String(creator.firstName || "").trim();
  return firstName ? `${lastName}, ${firstName}` : lastName;
}

export function formatCreatorList(creators: DraftCreator[]) {
  return creators.map(formatCreator).filter(Boolean).join("; ");
}

/**
 * Editors a contribution should have according to its parent, or null if the
 * rule does not pass editors on.
 */
export function getExpectedEditors(
  parentItem: Zotero.Item,
  childItem: Zotero.Item,
): DraftCreator[] | null {
  const rule = getRelationRuleForChildItem(childItem);
  if (!rule || rule.creatorSeedMode !== "authors-editors-to-editors") {
    return null;
  }
  return (buildChildCreators(parentItem, rule.creatorSeedMode) || [])
    .map((creator: any) => toDraftCreator(creator, "editor"))
    .filter(
      (creator: DraftCreator | null): creator is DraftCreator => !!creator,
    );
}

// ---------------------------------------------------------------------------
// Public item helpers
// ---------------------------------------------------------------------------

export function summarizeItem(item: Zotero.Item): ItemSummary {
  const allCreators = (item.getCreators?.() || []) as any[];
  // Contributions carry the parent's editors as well; the short list names
  // the authors and falls back to the editors only if nobody else is listed.
  const nonEditors = allCreators.filter(
    (creator) => getCreatorTypeName(creator) !== "editor",
  );
  const creators = (nonEditors.length > 0 ? nonEditors : allCreators)
    .map((creator) =>
      String(
        creator?.fieldMode === 1
          ? creator?.name || creator?.lastName || ""
          : (creator?.lastName ?? ""),
      ).trim(),
    )
    .filter(Boolean)
    .join("/");
  const year = /\b(\d{4})\b/.exec(getFieldSafe(item, "date"))?.[1] || "";
  return {
    itemID: item.id,
    title: getFieldSafe(item, "title"),
    creators,
    year,
    edition: getFieldSafe(item, "edition"),
    itemTypeName: getItemTypeName(item),
    deleted: !!item.deleted,
  };
}

function isParentTypeForRule(
  parentItem: Zotero.Item,
  rule: ParentChildRelationRule,
) {
  const parentTypeID = getItemTypeID(rule.parentTypeName);
  return parentTypeID !== null && parentItem.itemTypeID === parentTypeID;
}

/**
 * Changes a contribution needs to match the given parent. Never proposes to
 * empty a field: an empty parent value leaves the contribution untouched.
 * Returns [] if the parent does not have the type of the rule.
 */
export function computeChildFieldChanges(
  parentItem: Zotero.Item,
  childItem: Zotero.Item,
): FieldChange[] {
  const rule = getRelationRuleForChildItem(childItem);
  if (!rule || !isParentTypeForRule(parentItem, rule)) {
    return [];
  }

  const changes: FieldChange[] = [];
  const seen = new Set<string>();
  for (const mapping of rule.mirroredFields) {
    if (seen.has(mapping.childField)) {
      continue;
    }
    seen.add(mapping.childField);
    if (!isFieldValidForType(mapping.childField, childItem.itemTypeID)) {
      continue;
    }
    const parentValue = getFieldSafe(parentItem, mapping.parentField);
    if (!parentValue.trim()) {
      continue;
    }
    const childValue = getFieldSafe(childItem, mapping.childField);
    if (childValue !== parentValue) {
      changes.push({
        field: mapping.childField,
        before: childValue,
        after: parentValue,
      });
    }
  }

  if (rule.deriveChildTitleFromParentShortTitle && !seen.has("title")) {
    const expected = buildDerivedChildTitle(
      childItem,
      getFieldSafe(parentItem, "shortTitle"),
    );
    const current = getFieldSafe(childItem, "title");
    if (expected !== null && expected.trim() && expected !== current) {
      changes.push({ field: "title", before: current, after: expected });
    }
  }

  const expectedEditors = getExpectedEditors(parentItem, childItem);
  if (expectedEditors && expectedEditors.length) {
    const before = formatCreatorList(
      getCreatorsOfType(childItem, "editor", "editor"),
    );
    const after = formatCreatorList(expectedEditors);
    if (after && before !== after) {
      changes.push({ field: EDITORS_FIELD, before, after });
    }
  }

  // Zotero's own link that makes parent and contribution clickable in each
  // other. It is proposed as long as one of the two directions is missing.
  if (
    parentItem.key &&
    childItem.key &&
    parentItem.libraryID === childItem.libraryID &&
    !isRelatedBothWays(childItem, parentItem)
  ) {
    changes.push({
      field: RELATED_FIELD,
      before: "",
      after:
        getFieldSafe(parentItem, "title").trim() ||
        getFieldSafe(parentItem, "shortTitle").trim() ||
        parentItem.key,
    });
  }

  return changes;
}

// ---------------------------------------------------------------------------
// Library index
// ---------------------------------------------------------------------------

type IndexedParent = {
  item: Zotero.Item;
  normalizedTitle: string;
  tokens: string[];
};

type TypeIndex = {
  byExactTitle: Map<string, Zotero.Item[]>;
  byShortTitle: Map<string, Zotero.Item[]>;
  byToken: Map<string, IndexedParent[]>;
};

type LibraryIndex = {
  byType: Map<number, TypeIndex>;
};

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) {
    list.push(value);
  } else {
    map.set(key, [value]);
  }
}

function buildLibraryIndex(items: Zotero.Item[], parentTypeIDs: Set<number>) {
  const index: LibraryIndex = { byType: new Map() };
  for (const typeID of parentTypeIDs) {
    index.byType.set(typeID, {
      byExactTitle: new Map(),
      byShortTitle: new Map(),
      byToken: new Map(),
    });
  }
  for (const item of items) {
    if (item.deleted || !item.id) {
      continue;
    }
    const typeIndex = index.byType.get(item.itemTypeID);
    if (!typeIndex) {
      continue;
    }
    const title = getFieldSafe(item, "title");
    const key = exactKey(title);
    if (key) {
      pushTo(typeIndex.byExactTitle, key, item);
    }
    const shortKey = exactKey(getFieldSafe(item, "shortTitle"));
    if (shortKey) {
      pushTo(typeIndex.byShortTitle, shortKey, item);
    }
    const normalizedTitle = normalizeTitleForComparison(title);
    const tokens = tokenize(normalizedTitle);
    const entry: IndexedParent = { item, normalizedTitle, tokens };
    for (const token of new Set(tokens)) {
      pushTo(typeIndex.byToken, token, entry);
    }
  }
  return index;
}

/** Parents that could be similar: they share the first or a long word. */
function getSimilarTitleCandidates(typeIndex: TypeIndex, normalized: string) {
  const tokens = tokenize(normalized);
  if (!tokens.length) {
    return [] as IndexedParent[];
  }
  const probe = new Set<string>([tokens[0]]);
  for (const token of [...new Set(tokens)]
    .sort((a, b) => b.length - a.length)
    .slice(0, 3)) {
    probe.add(token);
  }
  const result = new Map<number, IndexedParent>();
  for (const token of probe) {
    for (const entry of typeIndex.byToken.get(token) || []) {
      result.set(entry.item.id, entry);
    }
  }
  return Array.from(result.values()).filter((entry) =>
    isSimilarTitle(normalized, entry.normalizedTitle),
  );
}

// ---------------------------------------------------------------------------
// Plan building
// ---------------------------------------------------------------------------

type ChildContext = {
  item: Zotero.Item;
  rule: ParentChildRelationRule;
  parentTypeID: number | null;
  parentTitle: string;
};

type DraftMember = ChildContext;

function getParentTitleFieldName(rule: ParentChildRelationRule) {
  if (rule.autoMatchParentTitleField) {
    return rule.autoMatchParentTitleField;
  }
  return (
    rule.mirroredFields.find((mapping) => mapping.parentField === "title")
      ?.childField || null
  );
}

function getParentTitleInChild(
  item: Zotero.Item,
  rule: ParentChildRelationRule,
) {
  const field = getParentTitleFieldName(rule);
  return field ? getFieldSafe(item, field).trim() : "";
}

function addCandidate(
  map: Map<number, ParentCandidate>,
  item: Zotero.Item,
  match: ParentCandidateMatch,
  childID: number,
) {
  if (!item?.id || item.id === childID) {
    return;
  }
  const existing = map.get(item.id);
  if (existing && MATCH_RANK[existing.match] <= MATCH_RANK[match]) {
    return;
  }
  map.set(item.id, { ...summarizeItem(item), match });
}

function sortCandidates(candidates: ParentCandidate[], childEdition: string) {
  const edition = normalizeEdition(childEdition);
  return candidates.sort(
    (a, b) =>
      MATCH_RANK[a.match] - MATCH_RANK[b.match] ||
      Number(!!edition && normalizeEdition(b.edition) === edition) -
        Number(!!edition && normalizeEdition(a.edition) === edition) ||
      compareText(a.title, b.title) ||
      b.year.localeCompare(a.year) ||
      a.itemID - b.itemID,
  );
}

function findCandidates(
  context: ChildContext,
  index: LibraryIndex,
): ParentCandidate[] {
  const { item, parentTypeID, parentTitle } = context;
  const found = new Map<number, ParentCandidate>();
  if (parentTypeID === null) {
    return [];
  }
  const typeIndex = index.byType.get(parentTypeID);
  if (!typeIndex) {
    return [];
  }

  if (parentTitle) {
    for (const parent of typeIndex.byExactTitle.get(exactKey(parentTitle)) ||
      []) {
      addCandidate(found, parent, "exactTitle", item.id);
    }
    const normalized = normalizeTitleForComparison(parentTitle);
    for (const entry of getSimilarTitleCandidates(typeIndex, normalized)) {
      addCandidate(found, entry.item, "similarTitle", item.id);
    }
  }

  const shortKey = exactKey(getFieldSafe(item, "shortTitle"));
  if (shortKey) {
    for (const parent of typeIndex.byShortTitle.get(shortKey) || []) {
      addCandidate(found, parent, "shortTitle", item.id);
    }
  }

  const relatedKeys = Array.isArray((item as any).relatedItems)
    ? ((item as any).relatedItems as string[])
    : [];
  for (const key of relatedKeys) {
    const related = Zotero.Items.getByLibraryAndKey(item.libraryID, key) as
      Zotero.Item | false | undefined;
    if (
      related &&
      !related.deleted &&
      related.itemTypeID === parentTypeID &&
      related.id
    ) {
      addCandidate(found, related, "related", item.id);
    }
  }

  return sortCandidates(
    Array.from(found.values()),
    getFieldSafe(item, "edition"),
  );
}

function draftGroupKey(context: ChildContext) {
  return `${context.rule.parentTypeName}|${normalizeTitleForComparison(
    context.parentTitle,
  )}`;
}

/**
 * Groups contributions without a parent by parent type, normalized title and
 * normalized edition. Without edition a contribution joins the only edition
 * group of its title; with several edition groups it forms its own group.
 */
function groupDraftMembers(members: DraftMember[]) {
  const byTitle = new Map<string, DraftMember[]>();
  for (const member of members) {
    pushTo(byTitle, draftGroupKey(member), member);
  }

  const groups: Array<{ key: string; members: DraftMember[] }> = [];
  for (const [titleKey, titleMembers] of byTitle) {
    const byEdition = new Map<string, DraftMember[]>();
    for (const member of titleMembers) {
      pushTo(
        byEdition,
        normalizeEdition(getFieldSafe(member.item, "edition")),
        member,
      );
    }
    const withEdition = Array.from(byEdition.keys()).filter(Boolean);
    if (withEdition.length <= 1) {
      groups.push({
        key: `${titleKey}|${withEdition[0] || ""}`,
        members: titleMembers,
      });
      continue;
    }
    for (const [editionKey, editionMembers] of byEdition) {
      groups.push({
        key: `${titleKey}|${editionKey}`,
        members: editionMembers,
      });
    }
  }
  return groups;
}

function collectMirroredMappings(contexts: ChildContext[]) {
  const mappings: FieldMirrorMapping[] = [];
  const seen = new Map<string, FieldMirrorMapping>();
  for (const context of contexts) {
    for (const mapping of context.rule.mirroredFields) {
      const existing = seen.get(mapping.parentField);
      if (existing) {
        existing.required = !!existing.required || !!mapping.required;
        continue;
      }
      const copy = { ...mapping, required: !!mapping.required };
      seen.set(mapping.parentField, copy);
      mappings.push(copy);
    }
  }
  return { mappings, byParentField: seen };
}

function valuesForParentField(
  contexts: ChildContext[],
  parentField: string,
): string[] {
  const values: string[] = [];
  for (const context of contexts) {
    for (const mapping of context.rule.mirroredFields) {
      if (mapping.parentField !== parentField) {
        continue;
      }
      const value = getFieldSafe(context.item, mapping.childField).trim();
      if (value) {
        values.push(value);
      }
      break;
    }
  }
  return values;
}

function buildDraft(draftID: string, members: DraftMember[]): NewParentDraft {
  const parentTypeName = members[0].rule.parentTypeName;
  const parentTypeID = getItemTypeID(parentTypeName);
  const fields: ParentFieldInput[] = [];
  const usedFields = new Set<string>();
  const { mappings } = collectMirroredMappings(members);

  const titleInput = buildFieldInput(
    "title",
    true,
    members.map((member) => member.parentTitle),
    { mostFrequent: true },
  );
  fields.push(titleInput);
  usedFields.add("title");

  for (const mapping of mappings) {
    if (usedFields.has(mapping.parentField)) {
      continue;
    }
    if (
      parentTypeID !== null &&
      !isFieldValidForType(mapping.parentField, parentTypeID)
    ) {
      continue;
    }
    usedFields.add(mapping.parentField);
    fields.push(
      buildFieldInput(
        mapping.parentField,
        !!mapping.required,
        valuesForParentField(members, mapping.parentField),
      ),
    );
  }

  for (const field of SHARED_DRAFT_FIELDS) {
    if (usedFields.has(field)) {
      continue;
    }
    if (parentTypeID === null || !isFieldValidForType(field, parentTypeID)) {
      continue;
    }
    const values = members
      .filter((member) => isFieldValidForType(field, member.item.itemTypeID))
      .map((member) => getFieldSafe(member.item, field));
    if (!values.some((value) => value.trim())) {
      continue;
    }
    usedFields.add(field);
    fields.push(buildFieldInput(field, false, values));
  }

  const pickMost = (typeName: string, as: string) => {
    let best: DraftCreator[] = [];
    for (const member of members) {
      const creators = getCreatorsOfType(member.item, typeName, as);
      if (creators.length > best.length) {
        best = creators;
      }
    }
    return best;
  };
  const creators = [
    ...pickMost("editor", "editor"),
    ...pickMost("bookAuthor", "author"),
  ];

  const collectionIDs = new Set<number>();
  for (const member of members) {
    for (const id of member.item.getCollections?.() || []) {
      collectionIDs.add(id);
    }
  }

  return {
    draftID,
    itemTypeName: parentTypeName,
    creators,
    fields,
    childIDs: members.map((member) => member.item.id),
    collectionIDs: Array.from(collectionIDs).sort((a, b) => a - b),
  };
}

function buildParentFill(
  parent: Zotero.Item,
  contexts: ChildContext[],
): ParentFillCase | null {
  const { mappings } = collectMirroredMappings(contexts);
  const fields: ParentFieldInput[] = [];
  for (const mapping of mappings) {
    if (!isFieldValidForType(mapping.parentField, parent.itemTypeID)) {
      continue;
    }
    if (getFieldSafe(parent, mapping.parentField).trim()) {
      continue;
    }
    const values = valuesForParentField(contexts, mapping.parentField);
    if (!values.length && !mapping.required) {
      continue;
    }
    fields.push(
      buildFieldInput(mapping.parentField, !!mapping.required, values),
    );
  }
  // Only offer a fill if the contributions actually propose something;
  // required fields without any proposal alone never keep a case open.
  if (!fields.some((input) => input.suggestions.length > 0)) {
    return null;
  }
  return {
    parentID: parent.id,
    parent: summarizeItem(parent),
    fields,
    childIDs: contexts.map((context) => context.item.id),
  };
}

function isOtherEditorsChange(changes: FieldChange[]) {
  return changes.some(
    (change) => change.field === EDITORS_FIELD && !!change.before.trim(),
  );
}

/** Auto link only if no field of the contribution contradicts the parent. */
function hasConflictingEdition(parent: Zotero.Item, child: Zotero.Item) {
  const childEdition = normalizeEdition(getFieldSafe(child, "edition"));
  const parentEdition = normalizeEdition(getFieldSafe(parent, "edition"));
  return !!childEdition && !!parentEdition && childEdition !== parentEdition;
}

function createContext(item: Zotero.Item): ChildContext | null {
  const rule = getRelationRuleForChildItem(item);
  if (!rule) {
    return null;
  }
  return {
    item,
    rule,
    parentTypeID: getItemTypeID(rule.parentTypeName),
    parentTitle: getParentTitleInChild(item, rule),
  };
}

/**
 * Reads the saved entry again and drops unsaved changes in memory, as Zotero
 * itself does after a failed save. Returns false if that is not possible.
 */
export async function reloadSavedState(item: Zotero.Item) {
  if (typeof (item as any)?.reload !== "function") {
    return false;
  }
  try {
    await (item as any).reload(null, true);
    return true;
  } catch (error) {
    Zotero.logError(error as Error);
    return false;
  }
}

/**
 * An entry can carry an unsaved person without any name in memory, left
 * behind by a failed change. Zotero refuses to save such an entry, so the
 * saved entry is read again before it is checked or changed.
 */
export async function discardBrokenUnsavedState(item: Zotero.Item) {
  let creators: any[];
  try {
    creators = (item.getCreators?.() || []) as any[];
  } catch {
    // Persons not loaded: nothing unsaved can be wrong with them.
    return false;
  }
  const broken = creators.some(
    (creator) =>
      !String(creator?.lastName ?? "").trim() &&
      !String(creator?.firstName ?? "").trim() &&
      !String(creator?.name ?? "").trim(),
  );
  return broken ? reloadSavedState(item) : false;
}

async function getLibraryItems(libraryID: number) {
  const items = ((await Zotero.Items.getAll(libraryID, true)) ||
    []) as Zotero.Item[];
  for (const item of items) {
    if (item) {
      await discardBrokenUnsavedState(item);
    }
  }
  return items.filter((item) => item && !item.deleted && item.id);
}

/** Number of contributions without any parent link. Cheap, no matching. */
export async function countUnlinkedChildren(libraryID: number) {
  let count = 0;
  for (const item of await getLibraryItems(libraryID)) {
    if (!getRelationRuleForChildItem(item)) {
      continue;
    }
    if (!extractParentURIs(item).length) {
      count++;
    }
  }
  return count;
}

export async function buildReconcilePlan(
  libraryID: number,
): Promise<ReconcilePlan> {
  const library = (Zotero.Libraries as any).get(libraryID) || null;
  const items = await getLibraryItems(libraryID);

  const contexts: ChildContext[] = [];
  for (const item of items) {
    const context = createContext(item);
    if (context) {
      contexts.push(context);
    }
  }

  const parentTypeIDs = new Set<number>();
  for (const context of contexts) {
    if (context.parentTypeID !== null) {
      parentTypeIDs.add(context.parentTypeID);
    }
  }
  const index = buildLibraryIndex(items, parentTypeIDs);

  const uriCache = new Map<string, Zotero.Item | null>();
  const resolveURI = async (uri: string) => {
    if (uriCache.has(uri)) {
      return uriCache.get(uri) || null;
    }
    let resolved: Zotero.Item | null = null;
    try {
      resolved = ((await Zotero.URI.getURIItem(uri)) as Zotero.Item) || null;
    } catch (error) {
      Zotero.logError(error as Error);
    }
    uriCache.set(uri, resolved);
    return resolved;
  };

  type PendingCase = {
    context: ChildContext;
    childCase: ChildCase;
    wantsDraft: boolean;
  };
  const pending: PendingCase[] = [];
  /** parentID -> contributions linked to it (or recommended for it) */
  const childrenByParent = new Map<
    number,
    { parent: Zotero.Item; contexts: ChildContext[] }
  >();
  const addLinkedChild = (parent: Zotero.Item, context: ChildContext) => {
    const entry = childrenByParent.get(parent.id);
    if (entry) {
      entry.contexts.push(context);
    } else {
      childrenByParent.set(parent.id, { parent, contexts: [context] });
    }
  };

  for (const context of contexts) {
    const { item } = context;
    const uris = extractParentURIs(item);

    const makeCase = (
      problem: ChildProblem,
      group: ChildCaseGroup,
      currentParent: Zotero.Item | null,
      candidates: ParentCandidate[],
    ): ChildCase => {
      const changesByParentID: Record<number, FieldChange[]> = {};
      const previewParents: Zotero.Item[] = [];
      if (currentParent) {
        previewParents.push(currentParent);
      }
      for (const candidate of candidates) {
        const parent = Zotero.Items.get(candidate.itemID) as
          Zotero.Item | false;
        if (parent) {
          previewParents.push(parent);
        }
      }
      for (const parent of previewParents) {
        if (!(parent.id in changesByParentID)) {
          changesByParentID[parent.id] = computeChildFieldChanges(parent, item);
        }
      }
      return {
        childID: item.id,
        child: summarizeItem(item),
        parentTitleInChild: context.parentTitle,
        problem,
        group,
        currentParent: currentParent ? summarizeItem(currentParent) : null,
        candidates,
        recommendedParentID: null,
        draftID: null,
        changesByParentID,
      };
    };

    // Search for a parent like for an unlinked contribution.
    const searchCase = (
      problem: ChildProblem,
      currentParent: Zotero.Item | null,
      allowAuto: boolean,
      extraCandidates: ParentCandidate[] = [],
    ) => {
      const found = findCandidates(context, index);
      const known = new Set(extraCandidates.map((c) => c.itemID));
      const candidates = [
        ...extraCandidates,
        ...found.filter(
          (c) => !known.has(c.itemID) && c.itemID !== currentParent?.id,
        ),
      ];
      const exact = candidates.filter((c) => c.match === "exactTitle");
      let group: ChildCaseGroup;
      let recommended: Zotero.Item | null = null;
      if (allowAuto && exact.length === 1) {
        const parent = Zotero.Items.get(exact[0].itemID) as Zotero.Item | false;
        if (parent && !hasConflictingEdition(parent, item)) {
          recommended = parent;
        }
      }
      if (recommended) {
        group = "auto";
      } else if (
        candidates.length ||
        !context.parentTitle ||
        (problem !== "unlinked" && problem !== "brokenLink")
      ) {
        group = "decide";
      } else {
        group = "create";
      }
      const childCase = makeCase(problem, group, currentParent, candidates);
      if (recommended) {
        childCase.recommendedParentID = recommended.id;
        addLinkedChild(recommended, context);
      }
      pending.push({
        context,
        childCase,
        wantsDraft: !recommended && !!context.parentTitle,
      });
    };

    if (!uris.length) {
      searchCase("unlinked", null, true);
      continue;
    }

    if (uris.length > 1) {
      const linked: ParentCandidate[] = [];
      for (const uri of uris) {
        const target = await resolveURI(uri);
        if (
          target &&
          target.libraryID === libraryID &&
          !target.deleted &&
          target.id !== item.id &&
          isParentTypeForRule(target, context.rule) &&
          !linked.some((c) => c.itemID === target.id)
        ) {
          linked.push({ ...summarizeItem(target), match: "existingLink" });
        }
      }
      if (linked.length) {
        pending.push({
          context,
          childCase: makeCase("multipleLinks", "decide", null, linked),
          wantsDraft: false,
        });
      } else {
        searchCase("multipleLinks", null, false);
      }
      continue;
    }

    const target = await resolveURI(uris[0]);
    // A link into another library (e.g. a contribution copied into a group)
    // cannot be kept: links are only made within one library.
    if (!target || target.libraryID !== libraryID) {
      searchCase("brokenLink", null, false);
      continue;
    }
    if (target.deleted) {
      searchCase("trashedParent", target, false);
      continue;
    }
    if (!isParentTypeForRule(target, context.rule)) {
      searchCase("wrongParentType", target, false);
      continue;
    }

    addLinkedChild(target, context);
    const changes = computeChildFieldChanges(target, item);
    if (!changes.length) {
      continue;
    }
    const group: ChildCaseGroup = isOtherEditorsChange(changes)
      ? "decide"
      : "auto";
    const childCase = makeCase("differs", group, target, [
      { ...summarizeItem(target), match: "existingLink" },
    ]);
    if (group === "auto") {
      childCase.recommendedParentID = target.id;
    }
    pending.push({ context, childCase, wantsDraft: false });
  }

  // Drafts for contributions whose parent may be missing.
  const draftMembers = pending
    .filter((entry) => entry.wantsDraft)
    .map((entry) => entry.context);
  const drafts: NewParentDraft[] = [];
  const draftIDByChildID = new Map<number, string>();
  for (const group of groupDraftMembers(draftMembers)) {
    const draftID = `draft:${group.key}`;
    drafts.push(buildDraft(draftID, group.members));
    for (const member of group.members) {
      draftIDByChildID.set(member.item.id, draftID);
    }
  }
  for (const entry of pending) {
    entry.childCase.draftID =
      draftIDByChildID.get(entry.childCase.childID) || null;
  }

  const parentFills: ParentFillCase[] = [];
  for (const {
    parent,
    contexts: linkedContexts,
  } of childrenByParent.values()) {
    const fill = buildParentFill(parent, linkedContexts);
    if (fill) {
      parentFills.push(fill);
    }
  }

  const childCases = pending
    .map((entry) => entry.childCase)
    .sort(
      (a, b) =>
        compareText(a.parentTitleInChild, b.parentTitleInChild) ||
        compareText(a.child.title, b.child.title) ||
        a.childID - b.childID,
    );
  drafts.sort(
    (a, b) =>
      compareText(a.fields[0]?.value || "", b.fields[0]?.value || "") ||
      a.draftID.localeCompare(b.draftID),
  );
  parentFills.sort(
    (a, b) =>
      compareText(a.parent.title, b.parent.title) || a.parentID - b.parentID,
  );

  return {
    libraryID,
    libraryName: String(library?.name || ""),
    editable: !!library && library.editable !== false,
    checkedChildren: contexts.length,
    childCases,
    parentFills,
    drafts,
  };
}
