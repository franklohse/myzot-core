import {
  applyMirroredParentFields,
  getConfiguredRelations,
  getRelationRuleForChildItem,
  isSupportedChildItem,
  MirrorOptions,
} from "./parentUriRules";
import {
  extractParentURIsFromText,
  getParentURIsFromItem,
  listParentURILines,
  setParentURIInExtra,
} from "./parentUriExtra";
import { getActiveProfileRevision } from "../config/profileStore";
import { getString } from "../utils/locale";
import {
  getActiveLibraryView,
  getViewWindow,
  isViewLive,
  supportsLibraryViews,
  type LibraryView,
} from "../utils/libraryViews";

type ChildWarning = {
  childID: number;
  changedFields: string[];
  title: string;
  parentID: number;
  parentTitle: string;
};

const WARNING_COOLDOWN_MS = 5000;
// Saves of the reconcile assistant: the link index is updated, but the child is
// not compared with its parent again. Keep in sync with reconcileApply.ts.
const RECONCILE_LINK_REASON_PREFIX = "reconcile-link";

/**
 * Saves of the MyZot link commands (parentLinkActions.ts) pass
 * `notifierData.parentUriChildSyncReason` with this prefix:
 * - "link-action:unlink": only the link index is updated, nothing is enforced.
 * - "link-action:relink": treated like the assistant's "reconcile-link".
 * - "link-action:related": ignored completely (contribution or main work).
 * Any other "link-action:" reason is treated like "unlink".
 */
export const LINK_ACTION_REASON_PREFIX = "link-action:";
export const LINK_ACTION_REASONS = {
  unlink: `${LINK_ACTION_REASON_PREFIX}unlink`,
  relink: `${LINK_ACTION_REASON_PREFIX}relink`,
  related: `${LINK_ACTION_REASON_PREFIX}related`,
} as const;
export type LinkAction = keyof typeof LINK_ACTION_REASONS;

/** notifierData for a save of the MyZot link commands. */
export function buildLinkActionNotifierData(action: LinkAction) {
  return {
    parentUriChildSync: true,
    parentUriChildSyncReason: LINK_ACTION_REASONS[action],
  };
}

// Own save that puts a removed or changed parent line back.
const LINK_RESTORE_REASON = "link-restore";
// How long a "removeDuplicatesMaster" announcement covers the following save.
const MERGE_MASTER_WINDOW_MS = 60000;

type RestoredLink = {
  childID: number;
  parentTitle: string;
};

// Facts that are only true while Zotero is delivering the notification, so
// they are taken in notify() before the work is queued.
type EventContext = {
  mayProtectLink: boolean;
  mergedMasterIDs: Set<number>;
};

let notifierID: string | null = null;
let workerQueue: Promise<void> = Promise.resolve();
let syncGeneration = 0;
type IsSyncCurrent = () => boolean;

const internalSyncChildIDs = new Set<number>();
const lastWarningByChildID = new Map<number, number>();
const lastRestoreHintByChildID = new Map<number, number>();
const recentMergeMasters = new Map<number, number>();

// Zotero's own undo/redo (Zotero.UndoHistory) saves without any marker, so
// MyZot counts the replays that are running.
let undoReplayDepth = 0;
let undoWatch: {
  history: any;
  undo: (...args: any[]) => any;
  redo: (...args: any[]) => any;
  wrappedUndo: (...args: any[]) => any;
  wrappedRedo: (...args: any[]) => any;
} | null = null;
let linkProtectionAvailable = false;

function wrapUndoReplay(original: (...args: any[]) => any) {
  return function (this: any, ...args: any[]) {
    undoReplayDepth++;
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        undoReplayDepth = Math.max(0, undoReplayDepth - 1);
      }
    };
    let result: any;
    try {
      result = original.apply(this, args);
    } catch (e) {
      finish();
      throw e;
    }
    Promise.resolve(result).then(finish, finish);
    return result;
  };
}

/** Returns whether the link line may be protected at all. */
function installUndoWatch() {
  const history = (Zotero as any).UndoHistory;
  if (!history) {
    // No undo in this Zotero version, so there is nothing to tell apart.
    return true;
  }
  if (
    typeof history.undo !== "function" ||
    typeof history.redo !== "function"
  ) {
    return false;
  }
  const undo = history.undo;
  const redo = history.redo;
  const wrappedUndo = wrapUndoReplay(undo);
  const wrappedRedo = wrapUndoReplay(redo);
  try {
    history.undo = wrappedUndo;
    history.redo = wrappedRedo;
  } catch (e) {
    Zotero.logError(e as Error);
    return false;
  }
  if (history.undo !== wrappedUndo || history.redo !== wrappedRedo) {
    return false;
  }
  undoWatch = { history, undo, redo, wrappedUndo, wrappedRedo };
  return true;
}

function uninstallUndoWatch() {
  if (undoWatch) {
    const { history, undo, redo, wrappedUndo, wrappedRedo } = undoWatch;
    // Only put back what is still ours; a later wrapper stays intact.
    if (history.undo === wrappedUndo) {
      history.undo = undo;
    }
    if (history.redo === wrappedRedo) {
      history.redo = redo;
    }
  }
  undoWatch = null;
  undoReplayDepth = 0;
}

// Saves of Zotero's sync run in queues with `skipAutoSync`
// (syncLocal.js, processing of downloaded objects).
function isZoteroSyncEvent(extraData: any) {
  if (extraData?.skipAutoSync === true) {
    return true;
  }
  return (Zotero as any).Sync?.Runner?.syncInProgress === true;
}

function noteMergeMasters(ids: number[]) {
  const now = Date.now();
  for (const [id, time] of recentMergeMasters.entries()) {
    if (now - time > MERGE_MASTER_WINDOW_MS) {
      recentMergeMasters.delete(id);
    }
  }
  for (const id of ids) {
    recentMergeMasters.set(id, now);
  }
}

function takeMergedMasters(ids: number[]) {
  const now = Date.now();
  const merged = new Set<number>();
  for (const id of ids) {
    const time = recentMergeMasters.get(id);
    if (time === undefined) {
      continue;
    }
    recentMergeMasters.delete(id);
    if (now - time <= MERGE_MASTER_WINDOW_MS) {
      merged.add(id);
    }
  }
  return merged;
}

function captureEventContext(
  event: string,
  ids: number[],
  extraData: any,
): EventContext {
  return {
    mayProtectLink:
      event === "modify" &&
      linkProtectionAvailable &&
      undoReplayDepth === 0 &&
      !isZoteroSyncEvent(extraData),
    mergedMasterIDs: event === "modify" ? takeMergedMasters(ids) : new Set(),
  };
}

// Fast runtime index: parent-uri -> child IDs and child ID -> parent-uri list.
const parentURIToChildIDs = new Map<string, Set<number>>();
const childIDToParentURIs = new Map<number, Set<string>>();
const childLibraryByID = new Map<number, number>();
const indexedLibraries = new Set<number>();

function getLibraryID(item: Zotero.Item): number | null {
  return typeof item.libraryID === "number" ? item.libraryID : null;
}

function isChildItem(item: Zotero.Item) {
  return isSupportedChildItem(item);
}

function enqueueWorker(task: (isCurrent: IsSyncCurrent) => Promise<void>) {
  const generation = syncGeneration;
  const profileRevision = getActiveProfileRevision();
  const isCurrent = () =>
    notifierID !== null &&
    syncGeneration === generation &&
    getActiveProfileRevision() === profileRevision &&
    addon?.data.alive;
  workerQueue = workerQueue
    .then(async () => {
      if (isCurrent()) {
        await task(isCurrent);
      }
    })
    .catch((e) => Zotero.logError(e));
}

function removeChildFromIndex(childID: number) {
  const previousParentURIs = childIDToParentURIs.get(childID);
  if (previousParentURIs) {
    for (const parentURI of previousParentURIs.values()) {
      const childIDs = parentURIToChildIDs.get(parentURI);
      if (!childIDs) {
        continue;
      }
      childIDs.delete(childID);
      if (!childIDs.size) {
        parentURIToChildIDs.delete(parentURI);
      }
    }
  }

  childIDToParentURIs.delete(childID);
  childLibraryByID.delete(childID);
}

function setChildLinksInIndex(item: Zotero.Item) {
  if (!item.id || !isChildItem(item)) {
    return;
  }

  const childID = item.id;
  const parentURIs = getParentURIsFromItem(item);

  removeChildFromIndex(childID);

  if (!parentURIs.length) {
    return;
  }

  if (parentURIs.length > 1) {
    Zotero.logError(
      new Error(
        `[MyZot: Parent URI] Child ${childID} has multiple parent-uri entries; skipping index until cleaned up`,
      ),
    );
    return;
  }

  const uriSet = new Set(parentURIs);
  childIDToParentURIs.set(childID, uriSet);

  const libraryID = getLibraryID(item);
  if (libraryID !== null) {
    childLibraryByID.set(childID, libraryID);
  }

  for (const parentURI of uriSet.values()) {
    const childIDs = parentURIToChildIDs.get(parentURI) || new Set<number>();
    childIDs.add(childID);
    parentURIToChildIDs.set(parentURI, childIDs);
  }
}

function clearLibraryFromIndex(libraryID: number) {
  const childIDs = Array.from(childLibraryByID.entries())
    .filter(([, id]) => id === libraryID)
    .map(([childID]) => childID);
  for (const childID of childIDs) {
    removeChildFromIndex(childID);
  }
}

async function ensureLibraryIndexed(
  libraryID: number,
  isCurrent: IsSyncCurrent,
) {
  if (indexedLibraries.has(libraryID)) {
    return;
  }

  clearLibraryFromIndex(libraryID);

  const items = await Zotero.Items.getAll(libraryID, true);
  if (!isCurrent()) {
    return;
  }
  for (const item of items) {
    if (!isChildItem(item)) {
      continue;
    }
    setChildLinksInIndex(item);
  }

  indexedLibraries.add(libraryID);
  Zotero.debug(
    `[MyZot: Parent URI] Indexed child items for library ${libraryID} (${items.length} items scanned)`,
  );
}

function markInternalSyncStart(childID: number) {
  internalSyncChildIDs.add(childID);
}

function markInternalSyncEnd(childID: number) {
  internalSyncChildIDs.delete(childID);
}

function isInternalSyncEvent(id: number, extraData: any) {
  if (isReconcileLinkEvent(id, extraData)) {
    // The assistant's saves update the link index but must not trigger lock enforcement.
    return false;
  }

  if (internalSyncChildIDs.has(id)) {
    return true;
  }

  const perItemData = getNotifierDataForItem(id, extraData);
  return !!perItemData?.parentUriChildSync;
}

function getNotifierDataForItem(id: number, extraData: any) {
  const perItemData = extraData?.[id] ?? extraData;
  return perItemData;
}

// Zotero reports the edited fields of a "modify" event in `changed`. Without that
// information every corrected field counts as edited.
function wasFieldEdited(id: number, field: string, extraData: any) {
  const changed = getNotifierDataForItem(id, extraData)?.changed;
  return !changed || typeof changed !== "object" || field in changed;
}

// For emptying a field the edit must be certain; missing information means no.
function wasFieldKnownEdited(id: number, field: string, extraData: any) {
  const changed = getNotifierDataForItem(id, extraData)?.changed;
  return !!changed && typeof changed === "object" && field in changed;
}

function getSaveReason(id: number, extraData: any) {
  const perItemData = getNotifierDataForItem(id, extraData);
  return String(perItemData?.parentUriChildSyncReason || "");
}

function isReconcileLinkEvent(id: number, extraData: any) {
  const reason = getSaveReason(id, extraData);
  return (
    reason.startsWith(RECONCILE_LINK_REASON_PREFIX) ||
    reason === LINK_ACTION_REASONS.relink
  );
}

/** "related", "index-only" or null for saves that are not link commands. */
function getLinkActionKind(id: number, extraData: any) {
  const reason = getSaveReason(id, extraData);
  if (!reason.startsWith(LINK_ACTION_REASON_PREFIX)) {
    return null;
  }
  if (reason === LINK_ACTION_REASONS.related) {
    return "related" as const;
  }
  if (reason === LINK_ACTION_REASONS.relink) {
    return null;
  }
  return "index-only" as const;
}

async function getItemByID(id: number) {
  return (await Zotero.Items.getAsync(id)) as Zotero.Item | undefined;
}

function getChildDisplayTitle(item: Zotero.Item) {
  return String(item.getField("title") || `Item ${item.id ?? "?"}`);
}

function getParentDisplayTitle(item: Zotero.Item) {
  return String(item.getField("title") || `Item ${item.id ?? "?"}`);
}

/**
 * The library view to select in and the ZoteroPane of its window.
 * A view passed in explicitly is used only while it is still live; then
 * there is no switch to another view (false). Without one: the active view
 * of the most recent main window (Zotero 10: its single pane).
 */
function resolveSelectionTarget(view: LibraryView | null | undefined) {
  let target: LibraryView | null;
  if (view !== undefined && view !== null) {
    if (!isViewLive(view)) {
      return null;
    }
    target = view;
  } else {
    target = getActiveLibraryView();
  }
  if (!target) {
    return null;
  }
  let win: any;
  try {
    win = getViewWindow(target);
  } catch (_error) {
    return null;
  }
  const pane = win?.ZoteroPane;
  return pane ? { view: target, win, pane } : null;
}

/**
 * Selects a main work in the item list of the given library view (default:
 * the active view of the most recent main window). false if nothing could
 * be selected.
 */
export async function selectParentItem(
  parentID: number,
  view?: LibraryView | null,
): Promise<boolean> {
  return selectParentItems([parentID], view);
}

async function selectParentItems(
  parentIDs: number[],
  view?: LibraryView | null,
): Promise<boolean> {
  const uniqueParentIDs = Array.from(
    new Set(parentIDs.filter((id) => Number.isInteger(id) && id > 0)),
  );
  if (!uniqueParentIDs.length) {
    return false;
  }

  // Captured before any await: the view must not change on the way.
  const target = resolveSelectionTarget(view);
  const pane = target?.pane;
  if (!target || (!pane?.selectItems && !pane?.selectItem)) {
    return false;
  }

  try {
    if (supportsLibraryViews(target.win)) {
      // Zotero 11: options object; libraryView keeps the selection in this
      // view as long as it is connected.
      if (pane.selectItems) {
        return (
          (await pane.selectItems(uniqueParentIDs, {
            libraryView: target.view,
          })) !== false
        );
      }
      return (
        (await pane.selectItem(uniqueParentIDs[0], {
          libraryView: target.view,
        })) !== false
      );
    }
    // Zotero 10.0.11: selectItems(itemIDs, options = {}) knows inLibraryRoot,
    // noTabSwitch and noWindowRestore, but no libraryView (an old boolean
    // second argument is still read as inLibraryRoot). It returns true even
    // if the item was not found, so success stays as before: no error.
    // Zotero 11.0: selectItems(itemIDs, { libraryView, ... }) uses the view
    // only while view.isConnected, otherwise it opens or switches to another
    // tab - hence only live views are passed (resolveSelectionTarget).
    if (pane.selectItems) {
      await pane.selectItems(uniqueParentIDs);
    } else {
      await pane.selectItem(uniqueParentIDs[0]);
    }
    return true;
  } catch (e) {
    Zotero.logError(e as Error);
    return false;
  }
}

async function applyMirroredParentFieldsToChild(
  parentItem: Zotero.Item,
  childItem: Zotero.Item,
  reason: string,
  isCurrent: IsSyncCurrent,
  options: MirrorOptions,
) {
  if (!isCurrent()) {
    return [];
  }
  const changedFields = applyMirroredParentFields(
    parentItem,
    childItem,
    options,
  );

  if (!changedFields.length || !childItem.id) {
    return changedFields;
  }

  markInternalSyncStart(childItem.id);
  try {
    // skipSelect: same reasoning as caseTitleAutoFill's saveTx - this fires while the
    // user is still editing the parent, and letting Zotero re-select/re-view the child
    // here is what caused the native resort + pane refresh that stole keyboard focus.
    await childItem.saveTx({
      notifierData: {
        parentUriChildSync: true,
        parentUriChildSyncReason: reason,
      },
      skipSelect: true,
    } as any);
  } finally {
    markInternalSyncEnd(childItem.id);
  }

  return changedFields;
}

async function syncChildrenForParent(
  parentItem: Zotero.Item,
  extraData: any,
  isCurrent: IsSyncCurrent,
) {
  if (!parentItem.id) {
    return;
  }
  const parentID = parentItem.id;
  // Only a value the user just removed from the parent is removed from the
  // contributions as well. Otherwise older contributions would lose values that
  // the parent never had.
  const mirrorOptions: MirrorOptions = {
    mayClear: (_childField, parentField) =>
      wasFieldKnownEdited(parentID, parentField, extraData),
  };

  const libraryID = getLibraryID(parentItem);
  if (libraryID !== null) {
    await ensureLibraryIndexed(libraryID, isCurrent);
  }
  if (!isCurrent()) {
    return;
  }

  const parentURI = Zotero.URI.getItemURI(parentItem);
  const childIDs = new Set<number>();

  if (parentURI) {
    for (const childID of parentURIToChildIDs.get(parentURI)?.values() || []) {
      childIDs.add(childID);
    }
  }

  // Fallback for legacy/normalized URI variants where string equality does not match.
  if (!childIDs.size && childIDToParentURIs.size) {
    const uriToParentID = new Map<string, number | null>();
    for (const [childID, uris] of childIDToParentURIs.entries()) {
      if (!isCurrent()) {
        return;
      }
      for (const uri of uris) {
        if (!uriToParentID.has(uri)) {
          try {
            const resolved = await Zotero.URI.getURIItem(uri);
            uriToParentID.set(uri, resolved?.id ?? null);
          } catch (e) {
            Zotero.logError(e as Error);
            uriToParentID.set(uri, null);
          }
        }

        if (uriToParentID.get(uri) === parentItem.id) {
          childIDs.add(childID);
          break;
        }
      }
    }

    if (childIDs.size) {
      Zotero.debug(
        `[MyZot: Parent URI] Fallback URI resolution matched ${childIDs.size} child item(s) for parent ${parentItem.id}`,
      );
    }
  }

  if (!childIDs.size) {
    return;
  }

  let changedChildren = 0;
  for (const childID of childIDs.values()) {
    if (!isCurrent()) {
      return;
    }
    const childItem = await getItemByID(childID);
    if (!isCurrent()) {
      return;
    }
    if (!childItem || childItem.deleted || !isChildItem(childItem)) {
      removeChildFromIndex(childID);
      continue;
    }

    const changedFields = await applyMirroredParentFieldsToChild(
      parentItem,
      childItem,
      "parent-modify",
      isCurrent,
      mirrorOptions,
    );
    if (changedFields.length) {
      changedChildren++;
    }
  }

  if (changedChildren) {
    Zotero.debug(
      `[MyZot: Parent URI] Synced ${changedChildren} child item(s) after parent ${parentItem.id} update`,
    );
  }
}

function shouldShowChildWarning(childID: number) {
  const now = Date.now();
  const lastWarning = lastWarningByChildID.get(childID) || 0;
  if (now - lastWarning < WARNING_COOLDOWN_MS) {
    return false;
  }
  lastWarningByChildID.set(childID, now);
  return true;
}

async function showChildWarnings(warnings: ChildWarning[]) {
  if (!warnings.length) {
    return;
  }

  const win = Zotero.getMainWindow() as any;
  if (!win) {
    return;
  }
  // The view the user works in, captured before the modal alert: while it is
  // open the user cannot switch, but the tab may be closed or unloaded.
  let originView: LibraryView | null;
  try {
    originView = getActiveLibraryView(win);
  } catch (_error) {
    originView = null;
  }

  const maxLines = 5;
  const parentIDs = Array.from(
    new Set(warnings.map((warning) => warning.parentID)),
  );
  const targetParentID = parentIDs[0] || null;
  const targetParent = warnings.find(
    (warning) => warning.parentID === targetParentID,
  );
  const lines = warnings
    .slice(0, maxLines)
    .map(
      (warning) =>
        `- ${warning.title}: ${warning.changedFields.join(", ")} → ${warning.parentTitle}`,
    );
  const moreCount = warnings.length - maxLines;
  if (moreCount > 0) {
    lines.push(getString("child-more", { args: { count: moreCount } }));
  }

  const selectionHint = targetParent
    ? getString("child-select-after", {
        args: { title: targetParent.parentTitle },
      })
    : getString("child-select-after-generic");

  Services.prompt.alert(
    win,
    "MyZot",
    [
      getString("child-locked"),
      getString("child-edit-parent"),
      getString("child-reset"),
      "",
      ...lines,
      "",
      selectionHint,
    ].join("\n"),
  );

  if (targetParentID !== null) {
    // Still live: select there. Otherwise the default (active view now).
    await selectParentItem(
      targetParentID,
      originView && isViewLive(originView) ? originView : null,
    );
  }
}

/**
 * Puts the parent line back if a save that did not come from MyZot removed,
 * changed or doubled it. Only acts when everything is certain: the index knew
 * exactly one main work, Zotero reports an edit of Extra whose old value had
 * exactly that line, and the main work exists in the same library outside the
 * trash. Adding a line where none was is not touched.
 *
 * `knownParentURIs` is null if the library was not indexed before this
 * event (first edit after a start or profile change). Then the old value that
 * Zotero reports (`changed.extra`, the value before this save) is the known
 * link.
 */
async function restoreParentLinkIfChanged(
  item: Zotero.Item,
  knownParentURIs: string[] | null,
  extraData: any,
  isCurrent: IsSyncCurrent,
): Promise<RestoredLink | null> {
  const childID = item.id;
  if (
    !childID ||
    item.deleted ||
    (knownParentURIs !== null && knownParentURIs.length !== 1)
  ) {
    return null;
  }
  const perItemData = getNotifierDataForItem(childID, extraData);
  // Downloaded by Zotero's sync (syncLocal.js passes skipRenameFile).
  if (perItemData?.skipRenameFile === true) {
    return null;
  }
  const changed = perItemData?.changed;
  if (
    !changed ||
    typeof changed !== "object" ||
    !("extra" in changed) ||
    "deleted" in changed
  ) {
    return null;
  }
  const previousURIs = extractParentURIsFromText(
    typeof changed.extra === "string" ? changed.extra : "",
  );
  const [knownURI] = knownParentURIs ?? previousURIs;
  if (previousURIs.length !== 1 || previousURIs[0] !== knownURI) {
    return null;
  }

  const extra = String(item.getField("extra") || "");
  const currentLines = listParentURILines(extra);
  if (currentLines.length === 1 && currentLines[0] === knownURI) {
    return null;
  }

  let parentItem: Zotero.Item | null;
  try {
    parentItem =
      ((await Zotero.URI.getURIItem(knownURI)) as Zotero.Item) || null;
  } catch (e) {
    Zotero.logError(e as Error);
    return null;
  }
  if (!isCurrent()) {
    return null;
  }
  if (
    !parentItem ||
    parentItem.deleted ||
    parentItem.id === childID ||
    getLibraryID(parentItem) === null ||
    getLibraryID(parentItem) !== getLibraryID(item)
  ) {
    return null;
  }
  // The user may have edited Extra again in the meantime.
  if (String(item.getField("extra") || "") !== extra) {
    return null;
  }

  const restoredExtra = setParentURIInExtra(extra, knownURI);
  const restoredLines = listParentURILines(restoredExtra);
  if (
    restoredExtra === extra ||
    restoredLines.length !== 1 ||
    restoredLines[0] !== knownURI
  ) {
    return null;
  }

  item.setField("extra", restoredExtra);
  markInternalSyncStart(childID);
  try {
    await item.saveTx({
      notifierData: {
        parentUriChildSync: true,
        parentUriChildSyncReason: LINK_RESTORE_REASON,
      },
      skipSelect: true,
    } as any);
  } catch (e) {
    Zotero.logError(e as Error);
    try {
      item.setField("extra", extra);
    } catch (resetError) {
      Zotero.logError(resetError as Error);
    }
    return null;
  } finally {
    markInternalSyncEnd(childID);
  }

  Zotero.debug(
    `[MyZot: Parent URI] Restored the parent line of child ${childID}`,
  );
  return { childID, parentTitle: getParentDisplayTitle(parentItem) };
}

function shouldShowRestoreHint(childID: number) {
  const now = Date.now();
  const lastHint = lastRestoreHintByChildID.get(childID) || 0;
  if (now - lastHint < WARNING_COOLDOWN_MS) {
    return false;
  }
  lastRestoreHintByChildID.set(childID, now);
  return true;
}

function showLinkRestoredHints(restored: RestoredLink[]) {
  const shown = restored.filter((entry) =>
    shouldShowRestoreHint(entry.childID),
  );
  if (!shown.length) {
    return;
  }
  const win = Zotero.getMainWindow() as any;
  if (!win) {
    return;
  }
  const lines = [
    getString("child-link-restored", {
      args: { title: shown[0].parentTitle },
    }),
  ];
  if (shown.length > 1) {
    lines.push(getString("child-more", { args: { count: shown.length - 1 } }));
  }
  Services.prompt.alert(win, "MyZot", lines.join("\n"));
}

async function showMultiParentUriWarnings(
  warnings: Array<{ childID: number; title: string }>,
) {
  if (!warnings.length) {
    return;
  }

  const win = Zotero.getMainWindow() as any;
  if (!win) {
    return;
  }

  const maxLines = 5;
  const lines = warnings
    .slice(0, maxLines)
    .map((warning) => `- ${warning.title} (ID: ${warning.childID})`);
  const moreCount = warnings.length - maxLines;
  if (moreCount > 0) {
    lines.push(getString("child-more", { args: { count: moreCount } }));
  }

  Services.prompt.alert(
    win,
    "MyZot",
    [
      getString("child-multiple"),
      getString("child-remove-extra"),
      "",
      ...lines,
    ].join("\n"),
  );
}

async function enforceChildLocks(
  childIDs: number[],
  showWarnings: boolean,
  extraData: any,
  isCurrent: IsSyncCurrent,
) {
  const warnings: ChildWarning[] = [];
  const multiParentWarnings: Array<{ childID: number; title: string }> = [];

  for (const childID of childIDs) {
    if (!isCurrent()) {
      return;
    }
    const childItem = await getItemByID(childID);
    if (!isCurrent()) {
      return;
    }
    if (!childItem || childItem.deleted || !isChildItem(childItem)) {
      removeChildFromIndex(childID);
      continue;
    }

    setChildLinksInIndex(childItem);

    const parentURIs = getParentURIsFromItem(childItem);
    if (!parentURIs.length) {
      continue;
    }

    if (parentURIs.length > 1) {
      if (showWarnings && shouldShowChildWarning(childID)) {
        multiParentWarnings.push({
          childID,
          title: getChildDisplayTitle(childItem),
        });
      }
      continue;
    }

    let parentItem: Zotero.Item | null = null;
    for (const parentURI of parentURIs) {
      const resolved = await Zotero.URI.getURIItem(parentURI);
      if (!isCurrent()) {
        return;
      }
      if (resolved) {
        parentItem = resolved as Zotero.Item;
        break;
      }
    }

    if (!parentItem) {
      continue;
    }

    const changedFields = await applyMirroredParentFieldsToChild(
      parentItem,
      childItem,
      "child-lock-enforcement",
      isCurrent,
      // The user's own entry in an inherited field is taken back even if the
      // parent has no value; everything else stays as it is.
      {
        mayClear: (childField) =>
          wasFieldKnownEdited(childID, childField, extraData),
      },
    );
    const relationRule = getRelationRuleForChildItem(childItem);
    const lockedChildFields = new Set(
      relationRule?.mirroredFields.map((mapping) => mapping.childField) || [],
    );
    // A child can also differ from its parent because the profile now locks more
    // fields. That is corrected silently; only the user's own edits get a warning.
    const changedLockedFields = changedFields.filter(
      (field) =>
        lockedChildFields.has(field) &&
        wasFieldEdited(childID, field, extraData),
    );

    if (
      showWarnings &&
      changedLockedFields.length &&
      shouldShowChildWarning(childID)
    ) {
      const parentID = parentItem.id;
      if (!parentID) {
        continue;
      }

      warnings.push({
        childID,
        changedFields: changedLockedFields,
        title: getChildDisplayTitle(childItem),
        parentID,
        parentTitle: getParentDisplayTitle(parentItem),
      });
    }
  }

  if (showWarnings && isCurrent()) {
    await showMultiParentUriWarnings(multiParentWarnings);
    await showChildWarnings(warnings);
  }
}

async function handleUpsertEvent(
  ids: number[],
  event: string,
  extraData: any,
  isCurrent: IsSyncCurrent,
  context: EventContext,
) {
  if (!getConfiguredRelations().length) {
    return;
  }
  const parentIDs = new Set<number>();
  const childIDsToReconcile = new Set<number>();
  const restoredLinks: RestoredLink[] = [];

  for (const id of ids) {
    if (!isCurrent()) {
      return;
    }
    const linkAction = getLinkActionKind(id, extraData);
    if (linkAction === "related") {
      continue;
    }
    if (linkAction !== "index-only" && isInternalSyncEvent(id, extraData)) {
      continue;
    }

    const item = await getItemByID(id);
    if (!isCurrent()) {
      return;
    }
    if (!item) {
      removeChildFromIndex(id);
      continue;
    }

    const libraryID = getLibraryID(item);
    // Only a link seen before this save counts, so it is read before the
    // index is built. If the library was not indexed yet (first edit after a
    // start), the old value reported by Zotero takes its place (null).
    const knownParentURIs =
      libraryID !== null && !indexedLibraries.has(libraryID)
        ? null
        : Array.from(childIDToParentURIs.get(id)?.values() || []);
    if (libraryID !== null) {
      await ensureLibraryIndexed(libraryID, isCurrent);
      if (!isCurrent()) {
        return;
      }
    }

    if (isChildItem(item)) {
      if (linkAction === "index-only") {
        setChildLinksInIndex(item);
        continue;
      }

      if (
        context.mayProtectLink &&
        !context.mergedMasterIDs.has(id) &&
        !isReconcileLinkEvent(id, extraData)
      ) {
        const restored = await restoreParentLinkIfChanged(
          item,
          knownParentURIs,
          extraData,
          isCurrent,
        );
        if (!isCurrent()) {
          return;
        }
        if (restored) {
          restoredLinks.push(restored);
        }
      }

      setChildLinksInIndex(item);

      // The assistant already wrote exactly what the user chose in its window.
      if (event === "modify" && isReconcileLinkEvent(id, extraData)) {
        continue;
      }

      childIDsToReconcile.add(id);
      continue;
    }

    if (linkAction === "index-only") {
      continue;
    }
    parentIDs.add(id);
  }

  for (const parentID of parentIDs.values()) {
    if (!isCurrent()) {
      return;
    }
    const parentItem = await getItemByID(parentID);
    if (!isCurrent()) {
      return;
    }
    if (!parentItem) {
      continue;
    }
    await syncChildrenForParent(parentItem, extraData, isCurrent);
  }

  if (childIDsToReconcile.size) {
    await enforceChildLocks(
      Array.from(childIDsToReconcile.values()),
      event === "modify",
      extraData,
      isCurrent,
    );
  }

  if (restoredLinks.length && isCurrent()) {
    showLinkRestoredHints(restoredLinks);
  }
}

function normalizeIDs(ids: number[] | string[]) {
  return ids
    .map((id) => (typeof id === "number" ? id : parseInt(`${id}`, 10)))
    .filter((id) => Number.isInteger(id) && id > 0);
}

function resetRuntimeState() {
  internalSyncChildIDs.clear();
  lastWarningByChildID.clear();
  lastRestoreHintByChildID.clear();
  recentMergeMasters.clear();
  parentURIToChildIDs.clear();
  childIDToParentURIs.clear();
  childLibraryByID.clear();
  indexedLibraries.clear();
}

export function registerParentUriChildSync() {
  if (notifierID) {
    return false;
  }

  const observer = {
    notify: async (
      event: string,
      type: string,
      ids: number[] | string[],
      extraData: { [key: string]: any },
    ) => {
      if (!addon?.data.alive || type !== "item") {
        return;
      }

      const normalizedIDs = normalizeIDs(ids);
      if (!normalizedIDs.length) {
        return;
      }

      // mergeItems.mjs announces the master item this way before saving it.
      if (event === "removeDuplicatesMaster") {
        noteMergeMasters(normalizedIDs);
        return;
      }

      const context = captureEventContext(event, normalizedIDs, extraData);
      enqueueWorker(async (isCurrent) => {
        if (event === "delete") {
          for (const id of normalizedIDs) {
            removeChildFromIndex(id);
          }
          return;
        }

        if (event === "add" || event === "modify") {
          await handleUpsertEvent(
            normalizedIDs,
            event,
            extraData,
            isCurrent,
            context,
          );
        }
      });
    },
  };

  linkProtectionAvailable = installUndoWatch();
  if (!linkProtectionAvailable) {
    Zotero.debug(
      "[MyZot: Parent URI] Zotero's undo cannot be told apart; the parent line is not protected",
    );
  }

  notifierID = Zotero.Notifier.registerObserver(
    observer,
    ["item"],
    "parent-uri-child-sync",
  );

  Zotero.debug("[MyZot: Parent URI] Parent/child sync observer registered");
  return true;
}

export function unregisterParentUriChildSync() {
  if (notifierID) {
    Zotero.Notifier.unregisterObserver(notifierID);
  }
  notifierID = null;
  syncGeneration++;
  uninstallUndoWatch();
  linkProtectionAvailable = false;
  resetRuntimeState();
}

export function refreshParentUriChildSync() {
  if (!notifierID) {
    return;
  }
  syncGeneration++;
  enqueueWorker(async () => {
    parentURIToChildIDs.clear();
    childIDToParentURIs.clear();
    childLibraryByID.clear();
    indexedLibraries.clear();
  });
}
