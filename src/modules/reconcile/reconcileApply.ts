import { getRelationRuleForChildItem } from "../parentUriRules";
import {
  getParentURIsFromItem,
  listParentURILines,
  setParentURIInExtra,
} from "../parentUriExtra";
import {
  addParentRelatedLink,
  addRelatedLink,
  getRelatedKeys,
  removeRelatedLink,
} from "../parentRelatedLink";
import {
  computeChildFieldChanges,
  discardBrokenUnsavedState,
  getExpectedEditors,
  reloadSavedState,
} from "./reconcilePlan";
import {
  ChildDecision,
  EDITORS_FIELD,
  NewParentDraft,
  ReconcileDecisions,
  ReconcileChange,
  ReconcileFailure,
  ReconcilePlan,
  ReconcileResult,
  RELATED_FIELD,
  UndoInfo,
  UndoResult,
} from "./reconcileTypes";

const JOURNAL_FILE = "myzot-letzter-abgleich.json";
const JOURNAL_VERSION = 1;
// parentUriChildSync.ts updates its link index for this reason without comparing
// the contribution with its parent again.
const LINK_REASON = "reconcile-link";
// Saves of parents are skipped by parentUriChildSync.ts; the assistant passes
// new values on to the contributions itself, so that they can be undone.
const PARENT_REASON = "reconcile-parent";

type SnapshotCreator = {
  creatorType: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  fieldMode?: number;
};

type Snapshot = {
  fields: Record<string, string>;
  creators?: SnapshotCreator[];
  deleted?: boolean;
  /** Keys of the entries listed as related (Zotero's own link). */
  related?: string[];
};

type Tracked = {
  fields: string[];
  creators?: boolean;
  deleted?: boolean;
  related?: boolean;
};

type JournalEntry = {
  key: string;
  title: string;
  created?: boolean;
  before: Snapshot;
  after: Snapshot;
};

type Journal = {
  version: number;
  libraryID: number;
  timestamp: string;
  entries: JournalEntry[];
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

/** Short technical message for the result list; the full error is logged. */
function describeError(error: unknown) {
  if (error === undefined || error === null) {
    return "";
  }
  const message = text((error as any)?.message) || text(String(error));
  return message.length > 200 ? `${message.slice(0, 200)}…` : message;
}

function getTitle(item: Zotero.Item) {
  return String(item.getField("title") || "");
}

function getCreatorTypeName(creator: any) {
  const direct = text(creator?.creatorType);
  if (direct && !/^\d+$/.test(direct)) {
    return direct;
  }
  const id = Number(creator?.creatorTypeID ?? creator?.creatorType);
  if (!Number.isFinite(id)) {
    return "";
  }
  try {
    return text(Zotero.CreatorTypes.getName(id));
  } catch (_error) {
    return "";
  }
}

function normalizeCreators(item: Zotero.Item): SnapshotCreator[] {
  return ((item.getCreators() || []) as any[]).map((creator) => {
    const creatorType = getCreatorTypeName(creator);
    if (creator?.fieldMode === 1) {
      // Zotero keeps a single-field name in lastName; `name` exists only in
      // the JSON format.
      const name = String(creator.name || creator.lastName || "");
      return { creatorType, name, fieldMode: 1 };
    }
    return {
      creatorType,
      firstName: String(creator?.firstName || ""),
      lastName: String(creator?.lastName || ""),
    };
  });
}

function takeSnapshot(item: Zotero.Item, tracked: Tracked): Snapshot {
  const snapshot: Snapshot = { fields: {} };
  for (const field of tracked.fields) {
    snapshot.fields[field] = String(item.getField(field) || "");
  }
  if (tracked.creators) {
    snapshot.creators = normalizeCreators(item);
  }
  if (tracked.deleted) {
    snapshot.deleted = !!item.deleted;
  }
  if (tracked.related) {
    snapshot.related = getRelatedKeys(item);
  }
  return snapshot;
}

function getItemByKey(libraryID: number, key: string) {
  try {
    const found = Zotero.Items.getByLibraryAndKey(libraryID, key) as
      Zotero.Item | false | undefined;
    return found || null;
  } catch (error) {
    Zotero.logError(error as Error);
    return null;
  }
}

/**
 * Brings the related entries of `item` to `keys`; does not save. Entries that
 * no longer exist are left out.
 */
function setRelatedKeys(item: Zotero.Item, keys: string[]) {
  const current = getRelatedKeys(item);
  for (const key of current) {
    const other = keys.includes(key) ? null : getItemByKey(item.libraryID, key);
    if (other) {
      // Zotero takes the link off before the promise resolves.
      void removeRelatedLink(item, other);
    }
  }
  for (const key of keys) {
    const other = current.includes(key)
      ? null
      : getItemByKey(item.libraryID, key);
    if (other) {
      addParentRelatedLink(item, other);
    }
  }
}

function hasName(creator: SnapshotCreator) {
  return creator.fieldMode === 1
    ? !!text(creator.name)
    : !!(text(creator.lastName) || text(creator.firstName));
}

/** Never writes a person without a name: that would wipe the entry. */
function setCreatorsSafely(item: Zotero.Item, creators: SnapshotCreator[]) {
  if (!creators.every(hasName)) {
    throw new Error("MyZot: creator without a name, entry left unchanged");
  }
  item.setCreators(creators as any);
}

function restoreSnapshot(item: Zotero.Item, snapshot: Snapshot) {
  if (snapshot.creators && !snapshot.creators.every(hasName)) {
    throw new Error("MyZot: creator without a name, entry left unchanged");
  }
  for (const [field, value] of Object.entries(snapshot.fields)) {
    item.setField(field, value);
  }
  if (snapshot.creators) {
    item.setCreators(snapshot.creators as any);
  }
  if (typeof snapshot.deleted === "boolean") {
    item.deleted = snapshot.deleted;
  }
  if (snapshot.related) {
    setRelatedKeys(item, snapshot.related);
  }
}

function sameCreators(a?: SnapshotCreator[], b?: SnapshotCreator[]) {
  return JSON.stringify(a || []) === JSON.stringify(b || []);
}

function sameSnapshot(a: Snapshot, b: Snapshot) {
  return (
    JSON.stringify(a.fields) === JSON.stringify(b.fields) &&
    sameCreators(a.creators, b.creators) &&
    a.deleted === b.deleted &&
    JSON.stringify(a.related) === JSON.stringify(b.related)
  );
}

function recordChange(
  entries: JournalEntry[],
  item: Zotero.Item,
  before: Snapshot,
  after: Snapshot,
) {
  const key = String((item as any).key || "");
  const existing = entries.find((entry) => entry.key === key);
  if (!existing) {
    entries.push({ key, title: getTitle(item), before, after });
    return;
  }
  // The first state seen is the one to return to.
  existing.before = {
    fields: { ...before.fields, ...existing.before.fields },
    creators: existing.before.creators ?? before.creators,
    deleted: existing.before.deleted ?? before.deleted,
    related: existing.before.related ?? before.related,
  };
  existing.after = {
    fields: { ...existing.after.fields, ...after.fields },
    creators: after.creators ?? existing.after.creators,
    deleted: after.deleted ?? existing.after.deleted,
    related: after.related ?? existing.after.related,
  };
}

/**
 * `keepDateModified`: for saves that change nothing but related links.
 * Zotero's own "Related" pane leaves the date of the last change alone too.
 */
async function saveItem(
  item: Zotero.Item,
  reason: string,
  keepDateModified = false,
) {
  await item.saveTx({
    notifierData: {
      parentUriChildSync: true,
      parentUriChildSyncReason: reason,
    },
    skipSelect: true,
    ...(keepDateModified ? { skipDateModifiedUpdate: true } : {}),
  } as any);
}

/** Whether two states of an entry differ in nothing but related links. */
function differsInRelatedOnly(a: Snapshot, b: Snapshot) {
  return (
    JSON.stringify(a.fields) === JSON.stringify(b.fields) &&
    sameCreators(a.creators, b.creators) &&
    a.deleted === b.deleted &&
    JSON.stringify(a.related) !== JSON.stringify(b.related)
  );
}

/**
 * Changes an item, saves it and notes the change for undo. Returns false if
 * `mutate` changed nothing. A failed change or save leaves the item as it was.
 */
async function saveTracked(
  entries: JournalEntry[],
  item: Zotero.Item,
  tracked: Tracked,
  reason: string,
  mutate: () => void,
) {
  const before = takeSnapshot(item, tracked);
  let after: Snapshot;
  try {
    mutate();
    after = takeSnapshot(item, tracked);
    if (sameSnapshot(before, after)) {
      return false;
    }
    await saveItem(item, reason, differsInRelatedOnly(before, after));
  } catch (error) {
    // Prefer the saved entry; the snapshot is the fallback.
    if (!(await reloadSavedState(item))) {
      try {
        restoreSnapshot(item, before);
      } catch (restoreError) {
        Zotero.logError(restoreError as Error);
      }
    }
    throw error;
  }
  recordChange(entries, item, before, after);
  return true;
}

function isSnapshot(value: any): value is Snapshot {
  const fields = value?.fields;
  return (
    !!fields &&
    typeof fields === "object" &&
    !Array.isArray(fields) &&
    Object.values(fields).every((entry) => typeof entry === "string") &&
    (value.creators === undefined ||
      (Array.isArray(value.creators) &&
        value.creators.every(
          (creator: any) => typeof creator?.creatorType === "string",
        ))) &&
    (value.deleted === undefined || typeof value.deleted === "boolean") &&
    (value.related === undefined ||
      (Array.isArray(value.related) &&
        value.related.every((key: any) => typeof key === "string")))
  );
}

function isJournalEntry(value: any): value is JournalEntry {
  return (
    !!value &&
    typeof value.key === "string" &&
    !!value.key &&
    typeof value.title === "string" &&
    isSnapshot(value.before) &&
    isSnapshot(value.after)
  );
}

function getJournalFile() {
  const file = Zotero.File.pathToFile(Zotero.DataDirectory.dir);
  file.append(JOURNAL_FILE);
  return file;
}

async function readJournal(): Promise<Journal | null> {
  const file = getJournalFile();
  if (!file.exists()) {
    return null;
  }
  try {
    const journal = JSON.parse(
      String(await Zotero.File.getContentsAsync(file.path, "utf-8")),
    ) as Journal;
    if (
      journal?.version !== JOURNAL_VERSION ||
      typeof journal.libraryID !== "number" ||
      typeof journal.timestamp !== "string" ||
      !Array.isArray(journal.entries)
    ) {
      return null;
    }
    // A damaged file must not break the window; what is readable stays usable.
    const entries = journal.entries.filter(isJournalEntry);
    if (entries.length !== journal.entries.length) {
      Zotero.logError(
        new Error(
          `MyZot: ${journal.entries.length - entries.length} unreadable entries in ${JOURNAL_FILE} were ignored.`,
        ),
      );
    }
    return { ...journal, entries };
  } catch (error) {
    Zotero.logError(error as Error);
    return null;
  }
}

async function writeJournal(
  libraryID: number,
  entries: JournalEntry[],
  timestamp = new Date().toISOString(),
) {
  const journal: Journal = {
    version: JOURNAL_VERSION,
    libraryID,
    timestamp,
    entries,
  };
  await Zotero.File.putContentsAsync(
    getJournalFile().path,
    JSON.stringify(journal),
  );
}

function removeJournal() {
  const file = getJournalFile();
  if (file.exists()) {
    file.remove(false);
  }
}

async function getItem(libraryID: number, itemID: number | undefined) {
  if (typeof itemID !== "number") {
    return null;
  }
  const item = (await Zotero.Items.getAsync(itemID)) as Zotero.Item | undefined;
  if (!item || item.libraryID !== libraryID) {
    return null;
  }
  await discardBrokenUnsavedState(item);
  return item;
}

function fitsAsParent(parentItem: Zotero.Item, childItem: Zotero.Item) {
  const rule = getRelationRuleForChildItem(childItem);
  if (!rule) {
    return false;
  }
  return (
    Zotero.ItemTypes.getName(parentItem.itemTypeID) === rule.parentTypeName
  );
}

async function createParentFromDraft(
  entries: JournalEntry[],
  libraryID: number,
  draft: NewParentDraft,
  editedValues: Record<string, string> | undefined,
) {
  const values = new Map<string, string>();
  for (const input of draft.fields) {
    values.set(input.field, text(editedValues?.[input.field] ?? input.value));
  }
  if (!values.get("title")) {
    return null;
  }

  const typeID = Zotero.ItemTypes.getID(draft.itemTypeName);
  if (typeof typeID !== "number") {
    return null;
  }
  const parent = new Zotero.Item(draft.itemTypeName as any);
  parent.libraryID = libraryID;
  parent.setCollections(draft.collectionIDs);
  for (const [field, value] of values) {
    if (value && Zotero.ItemFields.isValidForType(field as any, typeID)) {
      parent.setField(field, value);
    }
  }
  if (draft.creators.length) {
    parent.setCreators(draft.creators as any);
  }
  await saveItem(parent, PARENT_REASON);
  entries.push({
    key: String((parent as any).key || ""),
    title: getTitle(parent),
    created: true,
    before: { fields: {} },
    after: { fields: {} },
  });
  return parent;
}

/** Applies the previewed changes of a contribution; returns the fields written. */
export function applyChildChanges(
  parentItem: Zotero.Item,
  childItem: Zotero.Item,
  isWanted: (field: string) => boolean,
) {
  const changes = computeChildFieldChanges(parentItem, childItem).filter(
    (change) => isWanted(change.field),
  );
  for (const change of changes) {
    if (change.field === RELATED_FIELD) {
      addParentRelatedLink(childItem, parentItem);
      continue;
    }
    if (change.field !== EDITORS_FIELD) {
      childItem.setField(change.field, change.after);
      continue;
    }
    const editors = getExpectedEditors(parentItem, childItem);
    if (!editors) {
      continue;
    }
    const others = normalizeCreators(childItem).filter(
      (creator) => creator.creatorType !== "editor",
    );
    setCreatorsSafely(childItem, [...others, ...editors]);
  }
  return changes.map((change) => change.field);
}

function getTrackedForChild(fields: string[]): Tracked {
  return {
    fields: [
      "extra",
      ...fields.filter(
        (field) => field !== EDITORS_FIELD && field !== RELATED_FIELD,
      ),
    ],
    creators: fields.includes(EDITORS_FIELD),
    related: fields.includes(RELATED_FIELD),
  };
}

function previewChildFields(
  parentItem: Zotero.Item,
  childItem: Zotero.Item,
  isWanted: (field: string) => boolean,
) {
  return computeChildFieldChanges(parentItem, childItem)
    .map((change) => change.field)
    .filter(isWanted);
}

async function applyDecisions(
  plan: ReconcilePlan,
  decisions: ReconcileDecisions,
): Promise<ReconcileResult> {
  const result: ReconcileResult = {
    linked: 0,
    updated: 0,
    createdParents: 0,
    completedParents: 0,
    restoredParents: 0,
    changes: [],
    failed: [],
    undoAvailable: false,
  };
  const libraryID = plan.libraryID;
  const fail = (
    itemID: number,
    title: string,
    reason: ReconcileFailure["reason"],
    error?: unknown,
  ) => {
    const failure: ReconcileFailure = { itemID, title, reason };
    const detail = describeError(error);
    if (detail) {
      failure.detail = detail;
    }
    result.failed.push(failure);
  };
  const reportedIDs = new Set<number>();
  const changed = (item: Zotero.Item, kind: ReconcileChange["kind"]) => {
    reportedIDs.add(item.id || 0);
    result.changes.push({ itemID: item.id || 0, title: getTitle(item), kind });
  };

  // Related links on the side of the parents. They are collected and written
  // once per parent at the end, so that a work with many contributions is
  // saved once and not once per contribution.
  type ParentLinks = {
    parent: Zotero.Item;
    add: Zotero.Item[];
    remove: Zotero.Item[];
  };
  const parentLinks = new Map<string, ParentLinks>();
  const queueParentLink = (
    parent: Zotero.Item,
    child: Zotero.Item,
    kind: "add" | "remove",
  ) => {
    const key = String((parent as any).key || "");
    if (!key || !(child as any).key || parent.libraryID !== child.libraryID) {
      return;
    }
    const queued = parentLinks.get(key) || { parent, add: [], remove: [] };
    queued[kind].push(child);
    parentLinks.set(key, queued);
  };
  const flushParentLinks = async () => {
    for (const { parent, add, remove } of parentLinks.values()) {
      try {
        const saved = await saveTracked(
          entries,
          parent,
          { fields: [], related: true },
          PARENT_REASON,
          () => {
            for (const child of remove) {
              // Zotero takes the link off before the promise resolves.
              void removeRelatedLink(parent, child);
            }
            for (const child of add) {
              addRelatedLink(parent, child);
            }
          },
        );
        if (!saved) {
          continue;
        }
        // A contribution that was complete except for the link in its parent.
        for (const child of add) {
          if (!reportedIDs.has(child.id || 0)) {
            result.updated++;
            changed(child, "updated");
          }
        }
      } catch (error) {
        Zotero.logError(error as Error);
        fail(parent.id || 0, getTitle(parent), "saveFailed", error);
      }
    }
    parentLinks.clear();
  };

  const library = Zotero.Libraries.get(libraryID);
  if (library && library.editable === false) {
    fail(0, plan.libraryName, "readOnly");
    return result;
  }

  const entries: JournalEntry[] = [];
  const titleOfChild = new Map(
    plan.childCases.map((entry) => [entry.childID, entry.child.title]),
  );
  const decidedChildIDs = new Set(
    decisions.children.map((entry) => entry.childID),
  );

  try {
    // 1. New parents, once per draft that a chosen contribution needs.
    const createdParents = new Map<string, Zotero.Item | null>();
    const createErrors = new Map<string, unknown>();
    for (const decision of decisions.children) {
      const draftID = decision.action === "create" ? decision.draftID : "";
      if (!draftID || createdParents.has(draftID)) {
        continue;
      }
      const draft = plan.drafts.find((entry) => entry.draftID === draftID);
      let parent: Zotero.Item | null = null;
      if (draft) {
        try {
          parent = await createParentFromDraft(
            entries,
            libraryID,
            draft,
            decisions.drafts.find((entry) => entry.draftID === draftID)?.values,
          );
          if (parent) {
            result.createdParents++;
            changed(parent, "createdParent");
          }
        } catch (error) {
          Zotero.logError(error as Error);
          createErrors.set(draftID, error);
        }
      }
      createdParents.set(draftID, parent);
    }

    // 2. Missing values of existing parents. Existing values are never replaced.
    const filledFieldsByParentID = new Map<number, Set<string>>();
    for (const fill of decisions.parentFills) {
      const parent = await getItem(libraryID, fill.parentID);
      if (!parent || parent.deleted) {
        fail(fill.parentID, "", "parentMissing");
        continue;
      }
      const wanted = Object.entries(fill.values)
        .map(([field, value]) => [field, text(value)] as const)
        .filter(
          ([field, value]) => value && !text(parent.getField(field) as string),
        );
      if (!wanted.length) {
        continue;
      }
      try {
        const saved = await saveTracked(
          entries,
          parent,
          { fields: wanted.map(([field]) => field) },
          PARENT_REASON,
          () => {
            for (const [field, value] of wanted) {
              parent.setField(field, value);
            }
          },
        );
        if (saved) {
          result.completedParents++;
          changed(parent, "completedParent");
          filledFieldsByParentID.set(
            fill.parentID,
            new Set(wanted.map(([field]) => field)),
          );
        }
      } catch (error) {
        Zotero.logError(error as Error);
        fail(fill.parentID, getTitle(parent), "saveFailed", error);
      }
    }

    // 3. The chosen contributions.
    for (const decision of decisions.children) {
      await applyChildDecision(decision);
    }
    await flushParentLinks();

    // 4. Pass newly filled parent values on to the other linked contributions.
    for (const [parentID, parentFields] of filledFieldsByParentID) {
      const parent = await getItem(libraryID, parentID);
      const parentURI = parent ? Zotero.URI.getItemURI(parent) : "";
      const childIDs =
        plan.parentFills.find((entry) => entry.parentID === parentID)
          ?.childIDs || [];
      for (const childID of childIDs) {
        if (decidedChildIDs.has(childID) || !parent || !parentURI) {
          continue;
        }
        const child = await getItem(libraryID, childID);
        const rule = child ? getRelationRuleForChildItem(child) : null;
        if (!child || child.deleted || !rule) {
          continue;
        }
        const uris = listParentURILines(String(child.getField("extra") || ""));
        if (uris.length !== 1 || uris[0] !== parentURI) {
          continue;
        }
        const childFields = new Set(
          rule.mirroredFields
            .filter((mapping) => parentFields.has(mapping.parentField))
            .map((mapping) => mapping.childField),
        );
        if (
          rule.deriveChildTitleFromParentShortTitle &&
          parentFields.has("shortTitle")
        ) {
          childFields.add("title");
        }
        const isWanted = (field: string) => childFields.has(field);
        try {
          const saved = await saveTracked(
            entries,
            child,
            getTrackedForChild(previewChildFields(parent, child, isWanted)),
            LINK_REASON,
            () => applyChildChanges(parent, child, isWanted),
          );
          if (saved) {
            result.updated++;
            changed(child, "updated");
          }
        } catch (error) {
          Zotero.logError(error as Error);
          fail(childID, getTitle(child), "saveFailed", error);
        }
      }
    }

    async function applyChildDecision(decision: ChildDecision) {
      const childTitle = titleOfChild.get(decision.childID) || "";
      const child = await getItem(libraryID, decision.childID);
      if (!child || child.deleted) {
        fail(decision.childID, childTitle, "itemMissing");
        return;
      }

      let parent: Zotero.Item | null;
      if (decision.action === "create") {
        parent = createdParents.get(decision.draftID || "") || null;
      } else if (decision.action === "link") {
        parent = await getItem(libraryID, decision.parentID);
      } else {
        parent = await restoreTrashedParent(child);
      }
      if (!parent && decision.action === "create") {
        fail(
          decision.childID,
          getTitle(child),
          "parentNotCreated",
          createErrors.get(decision.draftID || ""),
        );
        return;
      }
      if (!parent || parent.deleted || !fitsAsParent(parent, child)) {
        fail(decision.childID, getTitle(child), "parentMissing");
        return;
      }
      const parentURI = Zotero.URI.getItemURI(parent);
      if (!parentURI) {
        fail(decision.childID, getTitle(child), "parentMissing");
        return;
      }

      const skipped = new Set(decision.skipFields || []);
      const isWanted = (field: string) => !skipped.has(field);
      const extraBefore = String(child.getField("extra") || "");
      // A repeated line counts: it is tidied up like a wrong link.
      const urisBefore = listParentURILines(extraBefore);
      const linkChanges =
        urisBefore.length !== 1 || urisBefore[0] !== parentURI;
      const target = parent;
      // Parents the contribution pointed to before; their related link goes
      // when the link moves to another parent.
      const formerParents: Zotero.Item[] = [];
      if (linkChanges) {
        for (const uri of urisBefore) {
          if (uri === parentURI) {
            continue;
          }
          try {
            const former = (await Zotero.URI.getURIItem(uri)) as
              Zotero.Item | false | undefined;
            if (former && former.libraryID === libraryID) {
              formerParents.push(former);
            }
          } catch (error) {
            Zotero.logError(error as Error);
          }
        }
      }
      const tracked = getTrackedForChild(
        previewChildFields(target, child, isWanted),
      );
      try {
        const saved = await saveTracked(
          entries,
          child,
          { ...tracked, related: tracked.related || formerParents.length > 0 },
          LINK_REASON,
          () => {
            if (linkChanges) {
              child.setField(
                "extra",
                setParentURIInExtra(extraBefore, parentURI),
              );
              for (const former of formerParents) {
                // Zotero takes the link off before the promise resolves.
                void removeRelatedLink(child, former);
              }
            }
            // Also lists the parent as related, unless that was deselected.
            applyChildChanges(target, child, isWanted);
          },
        );
        if (saved && linkChanges) {
          result.linked++;
          changed(child, "linked");
        } else if (saved) {
          result.updated++;
          changed(child, "updated");
        }
        // The same link on the side of the parents, also if the contribution
        // itself needed no change.
        if (linkChanges) {
          for (const former of formerParents) {
            queueParentLink(former, child, "remove");
          }
        }
        if (isWanted(RELATED_FIELD)) {
          queueParentLink(target, child, "add");
        }
      } catch (error) {
        Zotero.logError(error as Error);
        fail(decision.childID, getTitle(child), "saveFailed", error);
      }
    }

    async function restoreTrashedParent(child: Zotero.Item) {
      for (const uri of getParentURIsFromItem(child)) {
        let parent: Zotero.Item | null = null;
        try {
          parent = ((await Zotero.URI.getURIItem(uri)) as Zotero.Item) || null;
        } catch (error) {
          Zotero.logError(error as Error);
        }
        if (!parent || parent.libraryID !== libraryID) {
          continue;
        }
        if (!parent.deleted) {
          return parent;
        }
        const trashed = parent;
        try {
          await saveTracked(
            entries,
            trashed,
            { fields: [], deleted: true },
            PARENT_REASON,
            () => {
              trashed.deleted = false;
            },
          );
          result.restoredParents++;
          changed(trashed, "restoredParent");
          return trashed;
        } catch (error) {
          Zotero.logError(error as Error);
          return null;
        }
      }
      return null;
    }
  } finally {
    // Also after an unexpected error: what has been saved must stay undoable.
    try {
      // Links of contributions that were saved before the error.
      await flushParentLinks();
    } catch (error) {
      Zotero.logError(error as Error);
    }
    if (entries.length) {
      try {
        await writeJournal(libraryID, entries);
        result.undoAvailable = true;
      } catch (error) {
        Zotero.logError(error as Error);
      }
    }
  }

  return result;
}

/**
 * What the last run changed, if it can still be undone. With `libraryID` only
 * if the run was in that library.
 */
export async function getUndoInfo(
  libraryID?: number,
): Promise<UndoInfo | null> {
  const journal = await readJournal();
  if (!journal || !journal.entries.length) {
    return null;
  }
  if (typeof libraryID === "number" && journal.libraryID !== libraryID) {
    return null;
  }
  return {
    libraryID: journal.libraryID,
    timestamp: journal.timestamp,
    changedItems: journal.entries.length,
    titles: journal.entries.map((entry) => entry.title),
  };
}

/**
 * The related entries `item` has after the links of the run are taken back,
 * or null if nothing changes. Links set or removed since then stay.
 */
function getRelatedAfterUndo(entry: JournalEntry, item: Zotero.Item) {
  if (!entry.before.related || !entry.after.related) {
    return null;
  }
  const before = entry.before.related;
  const after = entry.after.related;
  const now = getRelatedKeys(item);
  const next = now
    .filter((key) => before.includes(key) || !after.includes(key))
    .concat(before.filter((key) => !after.includes(key) && !now.includes(key)))
    .sort();
  return JSON.stringify(next) !== JSON.stringify(now) ? next : null;
}

async function undoLast(): Promise<UndoResult> {
  const result: UndoResult = {
    restoredItems: 0,
    trashedParents: 0,
    skipped: [],
    failed: [],
    readOnly: false,
    undoAvailable: false,
  };
  const journal = await readJournal();
  if (!journal) {
    return result;
  }
  const library = Zotero.Libraries.get(journal.libraryID);
  if (library && library.editable === false) {
    result.readOnly = true;
    result.undoAvailable = journal.entries.length > 0;
    return result;
  }
  // Entries Zotero could not save stay in the log for another try.
  const failedEntries = new Set<JournalEntry>();

  // Contributions were saved after their new parents, so they come first here.
  for (const entry of [...journal.entries].reverse()) {
    const item = (await Zotero.Items.getByLibraryAndKeyAsync(
      journal.libraryID,
      entry.key,
    )) as Zotero.Item | false | undefined;
    if (!item) {
      result.skipped.push({ itemID: 0, title: entry.title });
      continue;
    }
    const itemID = item.id || 0;

    try {
      await discardBrokenUnsavedState(item);
      if (entry.created) {
        if (!item.deleted) {
          // The work goes to the trash without links to its contributions.
          const related = getRelatedAfterUndo(entry, item);
          if (related) {
            setRelatedKeys(item, related);
          }
          item.deleted = true;
          await saveItem(item, PARENT_REASON);
          result.trashedParents++;
        }
        continue;
      }

      // Only values that are still the ones written by the run are taken back.
      const current = takeSnapshot(item, {
        fields: Object.keys(entry.after.fields),
        creators: !!entry.after.creators,
        deleted: typeof entry.after.deleted === "boolean",
      });
      const restore: Snapshot = { fields: {} };
      let editedSince = false;
      for (const [field, value] of Object.entries(entry.after.fields)) {
        if (current.fields[field] === value) {
          restore.fields[field] = entry.before.fields[field] ?? "";
        } else {
          editedSince = true;
        }
      }
      if (entry.after.creators) {
        if (sameCreators(current.creators, entry.after.creators)) {
          restore.creators = entry.before.creators || [];
        } else {
          editedSince = true;
        }
      }
      if (typeof entry.after.deleted === "boolean") {
        if (current.deleted === entry.after.deleted) {
          restore.deleted = !!entry.before.deleted;
        } else {
          editedSince = true;
        }
      }
      if (editedSince) {
        result.skipped.push({ itemID, title: entry.title });
      }
      // Only the links the run set or removed; others stay as they are.
      const related = getRelatedAfterUndo(entry, item);
      if (related) {
        restore.related = related;
      }

      const tracked: Tracked = {
        fields: Object.keys(restore.fields),
        creators: !!restore.creators,
        deleted: typeof restore.deleted === "boolean",
        related: !!restore.related,
      };
      const before = takeSnapshot(item, tracked);
      restoreSnapshot(item, restore);
      if (sameSnapshot(before, takeSnapshot(item, tracked))) {
        continue;
      }
      try {
        // A parent gets its related links back like any other of its values.
        const isContribution = !!getRelationRuleForChildItem(item);
        await saveItem(
          item,
          "extra" in restore.fields || (restore.related && isContribution)
            ? LINK_REASON
            : PARENT_REASON,
          differsInRelatedOnly(before, takeSnapshot(item, tracked)),
        );
        result.restoredItems++;
      } catch (error) {
        if (!(await reloadSavedState(item))) {
          restoreSnapshot(item, before);
        }
        throw error;
      }
    } catch (error) {
      Zotero.logError(error as Error);
      failedEntries.add(entry);
      // The next try looks at the whole entry again.
      result.skipped = result.skipped.filter(
        (skipped) => skipped.itemID !== itemID,
      );
      const failure: UndoResult["failed"][number] = {
        itemID,
        title: entry.title,
      };
      const detail = describeError(error);
      if (detail) {
        failure.detail = detail;
      }
      result.failed.push(failure);
    }
  }

  if (!failedEntries.size) {
    removeJournal();
    return result;
  }
  result.undoAvailable = true;
  try {
    await writeJournal(
      journal.libraryID,
      journal.entries.filter((entry) => failedEntries.has(entry)),
      journal.timestamp,
    );
  } catch (error) {
    // The old log stays; a later try skips what has been undone already.
    Zotero.logError(error as Error);
  }
  return result;
}

// A run and an undo never write at the same time, whoever starts them.
let lastTask: Promise<unknown> = Promise.resolve();

function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const next = lastTask.then(task, task);
  lastTask = next.catch(() => undefined);
  return next;
}

export function applyReconcileDecisions(
  plan: ReconcilePlan,
  decisions: ReconcileDecisions,
): Promise<ReconcileResult> {
  return inTurn(() => applyDecisions(plan, decisions));
}

export function undoLastReconcile(): Promise<UndoResult> {
  return inTurn(undoLast);
}
