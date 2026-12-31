import { config } from "../../package.json";
import {
  getParentTypeIDForChildItem,
  isSupportedChildItem,
} from "./parentUriRules";
import { extractParentURIsFromText } from "./parentUriExtra";
import { refreshItemTreeRowCacheForView } from "./caseTitleAutoFill";
import {
  forEachLibraryView,
  getLibraryViews,
  getViewElement,
  getViewWindow,
  isViewLive,
  type LibraryView,
} from "../utils/libraryViews";

const PREF_KEY_GROUP_CHILDREN_IN_ITEM_LIST = `${config.prefsPrefix}.parentUri.groupChildrenInItemList`;
const PREF_KEY_CATEGORY_SORT_IN_ITEM_LIST = `${config.prefsPrefix}.parentUri.categorySortInItemList`;
const PATCH_INSTALL_RETRY_MS = 250;
const PATCH_INSTALL_MAX_ATTEMPTS = 240;
const BOOK_ITEM_TYPES = new Set(["book"]);
const JOURNAL_ARTICLE_ITEM_TYPES = new Set(["journalArticle"]);
const COURT_DECISION_ITEM_TYPES = new Set(["case", "hearing"]);

type PatchedViewState = {
  view: LibraryView;
  itemsView: any;
  originalSort: (...args: any[]) => Promise<any>;
  /** The tree our invalidate wrapper sits on; null while there is none. */
  tree: any;
  originalTreeInvalidate: ((...args: any[]) => void) | null;
  originalEnsureRowsAreVisible: (...args: any[]) => void;
  /** false after uninstall: wrappers left in a foreign chain only pass through. */
  active: boolean;
  patchedSort: ((...args: any[]) => Promise<any>) | null;
  patchedTreeInvalidate: ((...args: any[]) => void) | null;
  patchedEnsureRowsAreVisible: ((...args: any[]) => void) | null;
  restoreTreeProperty: (() => void) | null;
};

type RowSortMeta = {
  anchorID: number | null;
  categoryRank: number;
  court: string;
  decisionDate: string;
  groupKey: string;
  isCourtDecision: boolean;
  groupTitle: string;
  rowTitle: string;
  role: number;
  baselineIndex: number;
};

let groupingInstalled = false;

// Keyed by library view: Zotero 11 has one per library tab and window,
// Zotero 10 one per window (see utils/libraryViews.ts).
const patchedStateByView = new Map<LibraryView, PatchedViewState>();
// Views whose installation threw: no automatic retry, a new registration may.
const failedInstallViews = new WeakSet<LibraryView>();
// The timer is kept with the window that owns it.
const patchRetryTimerByView = new Map<
  LibraryView,
  { win: Window; id: number }
>();
const patchRetryAttemptsByView = new Map<LibraryView, number>();
const groupingBeforeRenderByTree = new WeakSet<object>();

function isGroupingEnabled() {
  try {
    return (
      Zotero.Prefs.get(PREF_KEY_GROUP_CHILDREN_IN_ITEM_LIST, true) !== false
    );
  } catch (_error) {
    return true;
  }
}

function isCategorySortingEnabled() {
  try {
    return (
      Zotero.Prefs.get(PREF_KEY_CATEGORY_SORT_IN_ITEM_LIST, true) !== false
    );
  } catch (_error) {
    return true;
  }
}

function isZoteroItemLike(value: any): value is Zotero.Item {
  return (
    !!value &&
    typeof value === "object" &&
    typeof value.id === "number" &&
    typeof value.itemTypeID === "number" &&
    typeof value.getField === "function"
  );
}

function getItemFromRow(row: any): Zotero.Item | null {
  const ref = row?.ref;
  return isZoteroItemLike(ref) ? ref : null;
}

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function getItemTypeName(item: Zotero.Item) {
  try {
    return normalizeText(Zotero.ItemTypes.getName(item.itemTypeID));
  } catch (_error) {
    return "";
  }
}

function isBookChildCandidate(item: Zotero.Item) {
  if (!isSupportedChildItem(item)) {
    return false;
  }

  const parentTypeID = getParentTypeIDForChildItem(item);
  if (parentTypeID === null) {
    return false;
  }

  try {
    const parentTypeName = normalizeText(
      Zotero.ItemTypes.getName(parentTypeID),
    );
    return BOOK_ITEM_TYPES.has(parentTypeName);
  } catch (_error) {
    return false;
  }
}

function getCategoryRank(item: Zotero.Item | null) {
  if (!item) {
    return 99;
  }

  const itemTypeName = getItemTypeName(item);
  if (BOOK_ITEM_TYPES.has(itemTypeName)) {
    return 0;
  }
  if (isBookChildCandidate(item)) {
    return 1;
  }
  if (JOURNAL_ARTICLE_ITEM_TYPES.has(itemTypeName)) {
    return 2;
  }
  if (COURT_DECISION_ITEM_TYPES.has(itemTypeName)) {
    return 3;
  }
  return 4;
}

function getItemSortTitle(item: Zotero.Item | null) {
  if (!item) {
    return "";
  }

  try {
    const displayTitle =
      normalizeText((item as any).getDisplayTitle?.()) ||
      normalizeText(String(item.getField("title") || ""));
    return Zotero.Items.getSortTitle(displayTitle);
  } catch (_error) {
    return "";
  }
}

export function getItemSortTieBreakKey(item: Zotero.Item | null) {
  if (!item) {
    return "";
  }

  const title = getItemSortTitle(item);
  const creators =
    typeof item.getCreators === "function" ? item.getCreators() : [];
  const creatorSummary = Array.isArray(creators)
    ? creators
        .map((creator: any) =>
          normalizeText(
            creator?.lastName || creator?.name || creator?.firstName || "",
          ),
        )
        .filter(Boolean)
        .join("/")
    : "";
  const itemID = typeof item.id === "number" ? String(item.id) : "";

  return [title, creatorSummary, itemID].join("|");
}

function getDecisionDateSortValue(item: Zotero.Item) {
  try {
    const rawDate = normalizeText(
      String(item.getField("dateDecided", true) || ""),
    );
    const dateMatch = rawDate.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/);
    if (!dateMatch) {
      return "";
    }

    return `${dateMatch[1]}-${dateMatch[2] || "00"}-${dateMatch[3] || "00"}`;
  } catch (_error) {
    return "";
  }
}

function isChildRow(row: any) {
  if (typeof row?.level === "number") {
    return row.level > 0;
  }

  const rowItem = getItemFromRow(row);
  return !!rowItem && typeof (rowItem as any).parentItemID === "number";
}

function compareText(a: string, b: string) {
  return a.localeCompare(b, undefined, { sensitivity: "base" });
}

function resolveParentIDFromURI(
  parentURI: string,
  childLibraryID: number | null,
  parentIDCacheByURI: Map<string, number | null>,
) {
  if (parentIDCacheByURI.has(parentURI)) {
    return parentIDCacheByURI.get(parentURI) ?? null;
  }

  const keyMatch = parentURI.match(/\/items\/([A-Z0-9]{8})\/?$/i);
  if (keyMatch && typeof childLibraryID === "number") {
    try {
      const fallbackParent = Zotero.Items.getByLibraryAndKey(
        childLibraryID,
        keyMatch[1].toUpperCase(),
      ) as Zotero.Item | false;
      const parentID =
        fallbackParent && typeof fallbackParent.id === "number"
          ? fallbackParent.id
          : null;
      parentIDCacheByURI.set(parentURI, parentID);
      return parentID;
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }

  parentIDCacheByURI.set(parentURI, null);
  return null;
}

/** The item shown in the info box of this view, not the first one in the window. */
function getActiveEditedItem(view: LibraryView) {
  try {
    const infoBox = getViewElement(view, "zotero-editpane-info-box") as any;
    return infoBox?.item as Zotero.Item | undefined;
  } catch (_error) {
    return undefined;
  }
}

function applyParentChildGrouping(
  itemsView: any,
  view: LibraryView,
  invalidateTree = true,
) {
  const groupingEnabled = isGroupingEnabled();
  const categorySortingEnabled = isCategorySortingEnabled();

  if (!groupingEnabled && !categorySortingEnabled) {
    return;
  }

  const rows = Array.isArray(itemsView?._rows) ? itemsView._rows : null;
  if (!rows || rows.length < 2) {
    return;
  }

  const baselineIndexByRow = new Map<any, number>();
  const baselineIndexByItemID = new Map<number, number>();

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    baselineIndexByRow.set(row, index);

    const rowItem = getItemFromRow(row);
    if (rowItem) {
      baselineIndexByItemID.set(rowItem.id, index);
    }
  }

  if (!baselineIndexByItemID.size) {
    return;
  }

  const visibleItemIDs = new Set<number>(baselineIndexByItemID.keys());
  const parentIDByChildID = new Map<number, number>();
  const parentIDCacheByURI = new Map<string, number | null>();
  const visibleItemByID = new Map<number, Zotero.Item>();

  for (const row of rows) {
    const rowItem = getItemFromRow(row);
    if (!rowItem) {
      continue;
    }
    visibleItemByID.set(rowItem.id, rowItem);
  }

  if (groupingEnabled) {
    for (const row of rows) {
      const rowItem = getItemFromRow(row);
      if (!rowItem || !isSupportedChildItem(rowItem)) {
        continue;
      }

      const childLibraryID =
        typeof rowItem.libraryID === "number" ? rowItem.libraryID : null;

      const parentURIs = extractParentURIsFromText(
        String(rowItem.getField("extra") || ""),
      );
      if (parentURIs.length !== 1) {
        continue;
      }

      const parentID = resolveParentIDFromURI(
        parentURIs[0],
        childLibraryID,
        parentIDCacheByURI,
      );
      if (
        !parentID ||
        !visibleItemIDs.has(parentID) ||
        parentID === rowItem.id
      ) {
        continue;
      }

      parentIDByChildID.set(rowItem.id, parentID);
    }

    if (!parentIDByChildID.size && !categorySortingEnabled) {
      return;
    }
  }

  // itemsView.getSelectedObjects() reads the selection by row INDEX; once a prior
  // reorder has moved row objects around without updating that index, it silently
  // returns the wrong item. The info pane's current item is index-independent and
  // always reflects what the user is actually editing.
  // That only holds for a single item: with several items selected the info pane
  // shows just one of them, and taking it would collapse the selection onto that
  // item. Then the list's own selection is the only complete source.
  const listSelectedObjects =
    typeof itemsView.getSelectedObjects === "function"
      ? itemsView.getSelectedObjects()
      : null;
  const activeEditedItem = getActiveEditedItem(view);
  const selectedObjects =
    Array.isArray(listSelectedObjects) && listSelectedObjects.length > 1
      ? listSelectedObjects
      : activeEditedItem
        ? [activeEditedItem]
        : listSelectedObjects;

  const sortMetaByRow = new Map<any, RowSortMeta>();
  // Memoize per item id: groupTitle/rowTitle both call the (for "case" items,
  // patched and non-trivial) getDisplayTitle() - anchorItem === rowItem for
  // every non-child row, so without this every item's title was computed twice
  // per invalidate, for every row, every time any item in the list changed.
  const sortTitleByItemID = new Map<number, string>();
  function getCachedItemSortTitle(item: Zotero.Item | null) {
    if (!item) {
      return "";
    }
    const cached = sortTitleByItemID.get(item.id);
    if (cached !== undefined) {
      return cached;
    }
    const title = getItemSortTitle(item);
    sortTitleByItemID.set(item.id, title);
    return title;
  }

  for (const row of rows) {
    const baselineIndex = baselineIndexByRow.get(row) ?? 0;
    const rowItem = getItemFromRow(row);
    if (!rowItem) {
      sortMetaByRow.set(row, {
        anchorID: null,
        categoryRank: 99,
        court: "",
        decisionDate: "",
        groupKey: "",
        isCourtDecision: false,
        groupTitle: "",
        rowTitle: "",
        role: 0,
        baselineIndex,
      });
      continue;
    }

    const parentID = parentIDByChildID.get(rowItem.id);
    const anchorID =
      typeof parentID === "number" && visibleItemByID.has(parentID)
        ? parentID
        : rowItem.id;
    const anchorItem = visibleItemByID.get(anchorID) || rowItem;
    const isCourtDecision = COURT_DECISION_ITEM_TYPES.has(
      getItemTypeName(anchorItem),
    );

    sortMetaByRow.set(row, {
      anchorID,
      categoryRank: getCategoryRank(anchorItem),
      court: isCourtDecision
        ? normalizeText(String(anchorItem.getField("court") || ""))
        : "",
      decisionDate: isCourtDecision ? getDecisionDateSortValue(anchorItem) : "",
      groupKey: getItemSortTieBreakKey(anchorItem),
      isCourtDecision,
      groupTitle: getCachedItemSortTitle(anchorItem),
      rowTitle: getCachedItemSortTitle(rowItem),
      role: rowItem.id === anchorID ? 0 : 1,
      baselineIndex,
    });
  }

  const originalRowOrder = rows.slice();

  // _rows is a flattened tree. Moving individual child rows (PDFs, notes and
  // metadata) detaches them from their parent and leaves stale rows on screen.
  const rowBlocks: any[][] = [];
  for (const row of rows) {
    if (!isChildRow(row)) {
      rowBlocks.push([row]);
    } else if (rowBlocks.length) {
      rowBlocks[rowBlocks.length - 1].push(row);
    } else {
      rowBlocks.push([row]);
    }
  }

  rowBlocks.sort((a, b) => {
    const aMeta = sortMetaByRow.get(a[0]);
    const bMeta = sortMetaByRow.get(b[0]);
    if (!aMeta || !bMeta) {
      return 0;
    }

    if (categorySortingEnabled && aMeta.categoryRank !== bMeta.categoryRank) {
      return aMeta.categoryRank - bMeta.categoryRank;
    }

    if (aMeta.isCourtDecision && bMeta.isCourtDecision) {
      const courtCmp = compareText(aMeta.court, bMeta.court);
      if (courtCmp !== 0) {
        return courtCmp;
      }

      if (aMeta.decisionDate !== bMeta.decisionDate) {
        return bMeta.decisionDate.localeCompare(aMeta.decisionDate);
      }
    }

    const groupTitleCmp = compareText(aMeta.groupTitle, bMeta.groupTitle);
    if (groupTitleCmp !== 0) {
      return groupTitleCmp;
    }

    const groupKeyCmp = compareText(aMeta.groupKey, bMeta.groupKey);
    if (groupKeyCmp !== 0) {
      return groupKeyCmp;
    }

    if (aMeta.anchorID !== bMeta.anchorID) {
      return aMeta.baselineIndex - bMeta.baselineIndex;
    }

    if (aMeta.role !== bMeta.role) {
      return aMeta.role - bMeta.role;
    }

    const rowTitleCmp = compareText(aMeta.rowTitle, bMeta.rowTitle);
    if (rowTitleCmp !== 0) {
      return rowTitleCmp;
    }

    return aMeta.baselineIndex - bMeta.baselineIndex;
  });

  const sortedRows = rowBlocks.flat();
  for (let index = 0; index < rows.length; index++) {
    rows[index] = sortedRows[index];
  }

  const rowOrderChanged = rows.some(
    (row: any, index: number) => row !== originalRowOrder[index],
  );
  if (!rowOrderChanged) {
    return;
  }

  // In Zotero 10, _rows/_rowMap on itemsView are read-only proxies to the real
  // data on itemsView.rowProvider; only rowProvider.refreshRowMap() actually
  // rebuilds the id->index map used by _restoreSelection.
  const rowMapOwner =
    itemsView.rowProvider &&
    typeof itemsView.rowProvider.refreshRowMap === "function"
      ? itemsView.rowProvider
      : itemsView;
  if (typeof rowMapOwner.refreshRowMap === "function") {
    try {
      rowMapOwner.refreshRowMap();
    } catch (error) {
      Zotero.logError(error as Error);
    }
  } else if (typeof itemsView._refreshRowMap === "function") {
    try {
      itemsView._refreshRowMap();
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }

  // _restoreSelection() unconditionally toggles selectEventsSuppressed off at the end,
  // and that toggle alone fires a full native reselect (itemSelected/item-box refresh)
  // even when the selection didn't actually change. Only call it when the reorder
  // actually broke the current selection.
  const currentSelectedObjects =
    typeof itemsView.getSelectedObjects === "function"
      ? itemsView.getSelectedObjects()
      : null;
  const selectionStillMatches =
    !!selectedObjects &&
    !!currentSelectedObjects &&
    selectedObjects.length === currentSelectedObjects.length &&
    selectedObjects.every((item: any) =>
      currentSelectedObjects.some((current: any) => current?.id === item?.id),
    );

  if (
    selectedObjects &&
    !selectionStillMatches &&
    typeof itemsView._restoreSelection === "function"
  ) {
    // async in Zotero 10 and 11: a rejection must not go unhandled.
    try {
      const restored = itemsView._restoreSelection(
        selectedObjects,
        true,
        false,
      );
      if (restored && typeof restored.catch === "function") {
        restored.catch((error: unknown) => Zotero.logError(error as Error));
      }
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }

  if (
    invalidateTree &&
    itemsView.tree &&
    !itemsView.selection?.selectEventsSuppressed
  ) {
    itemsView.tree.invalidate?.();
  }
}

/** Calls fn now; a throw or a rejection both end up in the returned promise. */
function callSafely(fn: () => unknown): Promise<unknown> {
  try {
    return Promise.resolve(fn());
  } catch (error) {
    return Promise.reject(error);
  }
}

function getItemsViewForView(view: LibraryView | null | undefined) {
  if (!isViewLive(view)) {
    return null;
  }
  const itemsView = view.itemsView;
  if (!itemsView || typeof itemsView.sort !== "function") {
    return null;
  }
  return itemsView;
}

function shouldPreserveChildScroll(itemsView: any) {
  const selectedItems = itemsView.getSelectedObjects?.() || [];
  return selectedItems.length === 1 && isSupportedChildItem(selectedItems[0]);
}

function getWindowOfView(view: LibraryView): Window | null {
  try {
    return getViewWindow(view);
  } catch (_error) {
    return null;
  }
}

function clearInstallRetryTimer(view: LibraryView) {
  const timer = patchRetryTimerByView.get(view);
  if (timer) {
    try {
      timer.win.clearTimeout(timer.id);
    } catch (_error) {
      // The window is gone, and with it the timer.
    }
  }
  patchRetryTimerByView.delete(view);
}

function scheduleInstallRetryForView(view: LibraryView) {
  clearInstallRetryTimer(view);
  if (failedInstallViews.has(view)) {
    patchRetryAttemptsByView.delete(view);
    return;
  }

  const attempts = (patchRetryAttemptsByView.get(view) || 0) + 1;
  patchRetryAttemptsByView.set(view, attempts);
  if (attempts > PATCH_INSTALL_MAX_ATTEMPTS) {
    patchRetryAttemptsByView.delete(view);
    return;
  }

  const win = getWindowOfView(view);
  if (!win || typeof win.setTimeout !== "function") {
    return;
  }

  const id = win.setTimeout(() => {
    patchRetryTimerByView.delete(view);
    if (!groupingInstalled || !addon?.data?.alive || !isViewLive(view)) {
      patchRetryAttemptsByView.delete(view);
      return;
    }

    const installed = installPatchForView(view);
    if (!installed) {
      scheduleInstallRetryForView(view);
    }
  }, PATCH_INSTALL_RETRY_MS);

  patchRetryTimerByView.set(view, { win, id });
}

/** Puts the original tree.invalidate back if our wrapper is still the one installed. */
function restoreTree(state: PatchedViewState) {
  const tree = state.tree;
  const patched = state.patchedTreeInvalidate;
  const original = state.originalTreeInvalidate;
  state.tree = null;
  state.patchedTreeInvalidate = null;
  state.originalTreeInvalidate = null;
  if (!tree || !patched) {
    return;
  }
  try {
    if (tree.invalidate === patched) {
      tree.invalidate = original;
    }
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

/**
 * Wraps tree.invalidate of the tree the items list uses right now. The tree
 * is a React ref and can be replaced while the view lives (Zotero 11), so
 * this runs again before each use and moves the wrapper to the new tree.
 */
function ensureTreePatched(state: PatchedViewState) {
  const tree = state.itemsView?.tree;
  if (tree === state.tree) {
    return !!tree;
  }
  restoreTree(state);
  if (!tree || typeof tree.invalidate !== "function") {
    return false;
  }

  const originalTreeInvalidate = tree.invalidate;
  const patchedTreeInvalidate = (...args: any[]) => {
    if (
      state.active &&
      state.tree === tree &&
      !groupingBeforeRenderByTree.has(tree)
    ) {
      groupingBeforeRenderByTree.add(tree);
      try {
        applyParentChildGrouping(state.itemsView, state.view, false);
      } catch (error) {
        Zotero.logError(error as Error);
      } finally {
        groupingBeforeRenderByTree.delete(tree);
      }
    }
    return originalTreeInvalidate.apply(tree, args);
  };
  // Remember first, so a later restore also covers a half-done assignment.
  state.tree = tree;
  state.originalTreeInvalidate = originalTreeInvalidate;
  state.patchedTreeInvalidate = patchedTreeInvalidate;
  try {
    tree.invalidate = patchedTreeInvalidate;
    if (tree.invalidate !== patchedTreeInvalidate) {
      throw new Error("MyZot: tree.invalidate could not be wrapped.");
    }
  } catch (error) {
    restoreTree(state);
    throw error;
  }
  return true;
}

/** ensureTreePatched for later calls (sort, tree setter): never throws. */
function ensureTreePatchedSafely(state: PatchedViewState) {
  try {
    return ensureTreePatched(state);
  } catch (error) {
    Zotero.logError(error as Error);
    return false;
  }
}

/**
 * The items list assigns its tree through a React ref (itemsView.tree = ref).
 * An accessor on that one property moves the wrapper as soon as the tree is
 * replaced; it is put back as a plain value on uninstall.
 */
function watchTreeProperty(state: PatchedViewState) {
  const itemsView = state.itemsView;
  let descriptor: PropertyDescriptor | undefined;
  try {
    descriptor = Object.getOwnPropertyDescriptor(itemsView, "tree");
  } catch (_error) {
    return;
  }
  if (
    !descriptor ||
    !("value" in descriptor) ||
    !descriptor.writable ||
    !descriptor.configurable
  ) {
    return;
  }
  const enumerable = !!descriptor.enumerable;
  let currentTree = descriptor.value;
  const get = () => currentTree;
  const set = (value: any) => {
    currentTree = value;
    if (!state.active) {
      return;
    }
    ensureTreePatchedSafely(state);
  };
  try {
    Object.defineProperty(itemsView, "tree", {
      configurable: true,
      enumerable,
      get,
      set,
    });
  } catch (_error) {
    return;
  }
  state.restoreTreeProperty = () => {
    try {
      const now = Object.getOwnPropertyDescriptor(itemsView, "tree");
      // Only our own accessor (getter and setter) is turned back.
      if (now && now.get === get && now.set === set) {
        Object.defineProperty(itemsView, "tree", {
          configurable: true,
          enumerable,
          writable: true,
          value: currentTree,
        });
      }
    } catch (error) {
      Zotero.logError(error as Error);
    }
  };
}

function installPatchForView(view: LibraryView) {
  const existing = patchedStateByView.get(view);
  if (existing) {
    if (existing.itemsView === view.itemsView) {
      return ensureTreePatchedSafely(existing);
    }
    // The view got a new items list: unwrap the old one, wrap the new one.
    uninstallPatchForView(view);
  }

  const itemsView = getItemsViewForView(view);
  if (!itemsView) {
    return false;
  }

  const originalSort = itemsView.sort;
  const originalEnsureRowsAreVisible = itemsView.ensureRowsAreVisible;
  if (
    typeof originalSort !== "function" ||
    !itemsView.tree ||
    typeof itemsView.tree.invalidate !== "function" ||
    typeof originalEnsureRowsAreVisible !== "function"
  ) {
    return false;
  }

  // Restoring follows fieldAutoCompletePatch.ts: keep the raw originals, put
  // them back only while our wrapper is still the one installed, and otherwise
  // (another add-on wrapped ours) leave the chain alone and just pass through.
  const state: PatchedViewState = {
    view,
    itemsView,
    originalSort,
    tree: null,
    originalTreeInvalidate: null,
    originalEnsureRowsAreVisible,
    active: true,
    patchedSort: null,
    patchedTreeInvalidate: null,
    patchedEnsureRowsAreVisible: null,
    restoreTreeProperty: null,
  };

  const patchedSort = async (...args: any[]) => {
    if (state.active) {
      // A failure here must never cost the user the native sorting.
      ensureTreePatchedSafely(state);
    }
    return originalSort.apply(itemsView, args);
  };

  const patchedEnsureRowsAreVisible = (...args: any[]) => {
    if (state.active && shouldPreserveChildScroll(itemsView)) {
      return;
    }
    return originalEnsureRowsAreVisible.apply(itemsView, args);
  };

  // State and wrappers are known before the first change, so the uninstall
  // below can take back whatever part of the installation already happened.
  state.patchedSort = patchedSort;
  state.patchedEnsureRowsAreVisible = patchedEnsureRowsAreVisible;
  patchedStateByView.set(view, state);
  try {
    itemsView.sort = patchedSort;
    itemsView.ensureRowsAreVisible = patchedEnsureRowsAreVisible;
    watchTreeProperty(state);
    ensureTreePatched(state);
  } catch (error) {
    Zotero.logError(error as Error);
    uninstallPatchForView(view);
    // Retrying would fail the same way; a new registration may try again.
    failedInstallViews.add(view);
    return false;
  }

  // Apply grouping immediately for already rendered lists so users see the
  // effect right after startup without manual re-sorting.
  const win = getWindowOfView(view);
  win?.setTimeout(() => {
    if (!groupingInstalled || !addon?.data?.alive) {
      return;
    }

    // The view of this patch, not the one active by now.
    const patched = patchedStateByView.get(view);
    if (
      patched !== state ||
      !isViewLive(view) ||
      typeof patched.itemsView?.sort !== "function"
    ) {
      return;
    }

    void callSafely(() => patched.itemsView.sort())
      .catch((error) => {
        Zotero.logError(error as Error);
      })
      .then(() => {
        // Only now is grouping definitely active; refreshing any earlier (e.g.
        // right at plugin startup, before this retry-installed patch was ready)
        // would re-render rows with native sort order for a moment first.
        if (patchedStateByView.get(view) === state && isViewLive(view)) {
          refreshItemTreeRowCacheForView(view);
        }
      });
  }, 0);

  clearInstallRetryTimer(view);
  patchRetryAttemptsByView.delete(view);
  return true;
}

function uninstallPatchForView(view: LibraryView) {
  clearInstallRetryTimer(view);
  patchRetryAttemptsByView.delete(view);

  const state = patchedStateByView.get(view);
  if (!state) {
    return;
  }

  // From now on our wrappers only pass through, also where they stay in place.
  state.active = false;
  // Each step on its own: one failing step must not keep the others back.
  const step = (action: () => void) => {
    try {
      action();
    } catch (error) {
      Zotero.logError(error as Error);
    }
  };
  step(() => {
    if (state.itemsView && state.itemsView.sort === state.patchedSort) {
      state.itemsView.sort = state.originalSort;
    }
  });
  step(() => {
    const restoreTreeProperty = state.restoreTreeProperty;
    state.restoreTreeProperty = null;
    restoreTreeProperty?.();
  });
  step(() => restoreTree(state));
  step(() => {
    if (
      state.itemsView &&
      state.itemsView.ensureRowsAreVisible === state.patchedEnsureRowsAreVisible
    ) {
      state.itemsView.ensureRowsAreVisible = state.originalEnsureRowsAreVisible;
    }
  });

  patchedStateByView.delete(view);
}

/** Drops views that were closed or unloaded without an unload hook. */
function pruneDeadViews() {
  for (const view of Array.from(patchedStateByView.keys())) {
    if (!isViewLive(view)) {
      uninstallPatchForView(view);
    }
  }
  for (const view of Array.from(patchRetryTimerByView.keys())) {
    if (!isViewLive(view)) {
      clearInstallRetryTimer(view);
      patchRetryAttemptsByView.delete(view);
    }
  }
}

/** Per library view (Zotero 11: each tab; Zotero 10: the window's single pane). */
export function registerItemListGroupingForView(view: LibraryView) {
  if (!groupingInstalled || !isViewLive(view)) {
    return false;
  }
  failedInstallViews.delete(view);
  pruneDeadViews();
  const installed = installPatchForView(view);
  if (!installed) {
    scheduleInstallRetryForView(view);
  }
  return installed;
}

export function unregisterItemListGroupingForView(view: LibraryView) {
  uninstallPatchForView(view);
}

/** All library views of a window (Zotero 10: its single pane). */
export function registerItemListGroupingForWindow(win: Window) {
  let installed = false;
  for (const view of getLibraryViews(win)) {
    installed = registerItemListGroupingForView(view) || installed;
  }
  return installed;
}

/** Removes the patch from every view that belongs to the window. */
export function unregisterItemListGroupingForWindow(win: Window) {
  const views = new Set<LibraryView>([
    ...patchedStateByView.keys(),
    ...patchRetryTimerByView.keys(),
  ]);
  for (const view of views) {
    if (getWindowOfView(view) === win) {
      uninstallPatchForView(view);
    }
  }
}

/** Only switches the feature on; the hooks register each library view. */
export function installItemListGroupingPatch() {
  if (groupingInstalled) {
    return false;
  }

  groupingInstalled = true;
  return true;
}

export function refreshItemListGroupingAllWindows() {
  // Switched off (plugin shutdown): install nothing, sort nothing.
  if (!groupingInstalled || addon?.data?.alive === false) {
    return;
  }
  pruneDeadViews();
  forEachLibraryView((view) => {
    if (!patchedStateByView.has(view) && !failedInstallViews.has(view)) {
      installPatchForView(view);
    }

    const itemsView = getItemsViewForView(view);
    if (!itemsView) {
      return;
    }

    void callSafely(() => itemsView.sort()).catch((error) => {
      Zotero.logError(error as Error);
    });
  });
}

export function uninstallItemListGroupingPatch() {
  if (!groupingInstalled) {
    return;
  }

  const views = new Set<LibraryView>([
    ...patchedStateByView.keys(),
    ...patchRetryTimerByView.keys(),
  ]);
  for (const view of views) {
    uninstallPatchForView(view);
  }

  groupingInstalled = false;
}
