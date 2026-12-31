import { getActiveLabelConfig } from "../config/profileStore";
import { resolveCreatorTypeLabel } from "../labels/labelResolver";
import { getString } from "../utils/locale";
import {
  findCreatorsWithoutFirstName,
  isCreatorNameCheckEnabled,
} from "./caseCreatorCheck";
import {
  getActiveLibraryView,
  getMainWindows,
  getViewWindow,
  isViewLive,
  type LibraryView,
} from "../utils/libraryViews";

// Hint while editing: a creator row holds only a name without a first name
// (usually a court entered as a person). Never blocks saving, at most once
// per item and session, only for the item shown in the item pane.

const CHECK_DELAY_MS = 2000;
const MAX_RETRIES_WHILE_EDITING = 10;

let notifierID: string | null = null;
// Each timer is kept with the window it runs in: timer IDs are per window.
const timerByItemID = new Map<number, { win: any; id: number }>();

// Entries of closed windows are dropped: on the window's unload, and as a
// fallback whenever a new timer is scheduled. The unload handler is kept per
// window so that unregistering the module removes it; otherwise it would hold
// this (old) plugin code until the window closes.
const unloadHandlerByWindow = new Map<any, () => void>();

function dropTimersOfWindow(win: any) {
  for (const [itemID, timer] of Array.from(timerByItemID.entries())) {
    if (timer.win === win) timerByItemID.delete(itemID);
  }
}

function dropTimersOfClosedWindows() {
  for (const [itemID, timer] of Array.from(timerByItemID.entries())) {
    let closed = true;
    try {
      closed = !!timer.win?.closed;
    } catch (_error) {
      // A dead window object counts as closed.
    }
    if (closed) timerByItemID.delete(itemID);
  }
}

function watchWindowClose(win: any) {
  if (!win || unloadHandlerByWindow.has(win)) return;
  if (typeof win.addEventListener !== "function") return;
  const handler = () => {
    unloadHandlerByWindow.delete(win);
    dropTimersOfWindow(win);
  };
  try {
    win.addEventListener("unload", handler, { once: true });
    unloadHandlerByWindow.set(win, handler);
  } catch (_error) {
    // Without the listener the fallback in schedule still cleans up.
  }
}

function unwatchAllWindows() {
  for (const [win, handler] of Array.from(unloadHandlerByWindow.entries())) {
    unloadHandlerByWindow.delete(win);
    try {
      win.removeEventListener?.("unload", handler, { once: true });
    } catch (_error) {
      // The window is gone, and with it the listener.
    }
  }
}
const warnedItemIDs = new Set<number>();

function normalizeIDs(ids: Array<number | string>) {
  return ids
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0);
}

function getWindow(): any {
  try {
    return Zotero.getMainWindow() as any;
  } catch (_error) {
    return null;
  }
}

function isOnlySelectedInView(view: LibraryView, itemID: number) {
  try {
    // The items list of this view, not ZoteroPane.getSelectedItems(): in
    // Zotero 11 that may return the item of an open reader tab.
    const selected = view.itemsView?.getSelectedObjects?.();
    return (
      Array.isArray(selected) &&
      selected.length === 1 &&
      Number(selected[0]?.id) === itemID
    );
  } catch (_error) {
    return false;
  }
}

/**
 * The window whose item pane shows the item: the active library view of a
 * main window has exactly this item selected. The most recent window comes
 * first. Windows without a library view are skipped.
 */
function findWindowShowingItem(itemID: number): any {
  const recent = getWindow();
  const windows = getMainWindows();
  const ordered = recent
    ? [recent, ...windows.filter((win) => win !== recent)]
    : windows;
  for (const win of ordered) {
    const view = getActiveLibraryView(win as Window);
    if (!isViewLive(view) || !isOnlySelectedInView(view, itemID)) {
      continue;
    }
    try {
      return getViewWindow(view);
    } catch (_error) {
      return win;
    }
  }
  return null;
}

/** true while the cursor is still in a creator row of the item pane. */
function isEditingCreator(win: any) {
  try {
    let node = win?.document?.activeElement || null;
    for (let depth = 0; node && depth < 8; depth++) {
      const fieldName = String(node.getAttribute?.("fieldname") || "");
      if (fieldName.startsWith("creator-")) return true;
      node = node.parentNode;
    }
  } catch (_error) {
    // Unknown structure: treat as not editing.
  }
  return false;
}

function getRoleLabel(itemTypeKey: string, creatorTypeKey: string) {
  let fallbackLabel = creatorTypeKey;
  try {
    fallbackLabel =
      String(
        (Zotero.CreatorTypes as any).getLocalizedString(creatorTypeKey) || "",
      ).trim() || creatorTypeKey;
  } catch (_error) {
    // Keep the internal name.
  }
  try {
    return (
      resolveCreatorTypeLabel({ itemTypeKey, creatorTypeKey, fallbackLabel })
        .effectiveLabel || fallbackLabel
    );
  } catch (_error) {
    return fallbackLabel;
  }
}

function checkItem(itemID: number, attempt: number) {
  if (!addon?.data.alive || !notifierID || warnedItemIDs.has(itemID)) return;
  const item = Zotero.Items.get(itemID) as Zotero.Item | false;
  if (!item || (item as any).deleted || !item.isRegularItem()) return;
  const itemTypeKey = String(Zotero.ItemTypes.getName(item.itemTypeID) || "");
  if (!isCreatorNameCheckEnabled(itemTypeKey, getActiveLabelConfig())) return;

  const hits = findCreatorsWithoutFirstName(item.getCreators() as any, (id) =>
    String(Zotero.CreatorTypes.getName(id) || ""),
  );
  if (!hits.length) return;

  const win = findWindowShowingItem(itemID);
  if (!win) return;
  if (isEditingCreator(win)) {
    if (attempt < MAX_RETRIES_WHILE_EDITING) schedule(itemID, attempt + 1);
    return;
  }

  warnedItemIDs.add(itemID);
  const role = getRoleLabel(itemTypeKey, hits[0].creatorTypeKey);
  Services.prompt.alert(
    win,
    "MyZot",
    getString("creator-name-without-first-name", { args: { role } }),
  );
}

function clearTimer(itemID: number) {
  const timer = timerByItemID.get(itemID);
  timerByItemID.delete(itemID);
  if (!timer) return;
  try {
    timer.win.clearTimeout(timer.id);
  } catch (_error) {
    // The window is gone, and with it the timer.
  }
}

function schedule(itemID: number, attempt = 0) {
  clearTimer(itemID);
  const win = getWindow();
  if (!win || typeof win.setTimeout !== "function") return;
  dropTimersOfClosedWindows();
  watchWindowClose(win);
  const timer = { win, id: 0 };
  timer.id = win.setTimeout(() => {
    if (timerByItemID.get(itemID) === timer) timerByItemID.delete(itemID);
    try {
      checkItem(itemID, attempt);
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }, CHECK_DELAY_MS);
  timerByItemID.set(itemID, timer);
}

export function registerCaseCreatorWarning() {
  if (notifierID) return false;
  const observer = {
    notify: (event: string, type: string, ids: number[] | string[]) => {
      if (!addon?.data.alive || type !== "item") return;
      if (event !== "add" && event !== "modify") return;
      for (const id of normalizeIDs(ids)) {
        if (!warnedItemIDs.has(id)) schedule(id);
      }
    },
  };
  notifierID = Zotero.Notifier.registerObserver(
    observer,
    ["item"],
    "myzot-case-creator-warning",
  );
  return true;
}

export function unregisterCaseCreatorWarning() {
  if (notifierID) Zotero.Notifier.unregisterObserver(notifierID);
  notifierID = null;
  for (const itemID of Array.from(timerByItemID.keys())) clearTimer(itemID);
  unwatchAllWindows();
  warnedItemIDs.clear();
}
