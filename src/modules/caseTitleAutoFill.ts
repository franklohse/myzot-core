import { getActiveProfileDefinition } from "../config/profileStore";
import { getGenreFromExtra } from "./caseGenreExtra";
import {
  getLibraryViews,
  isViewLive,
  type LibraryView,
} from "../utils/libraryViews";

// Auto-generates the "case" (Gerichtsentscheidung) title field from court, genre (via Extra),
// decision date and short title, and keeps Zotero's own "(court)" title-column suffix from
// duplicating it.

const CASE_ITEM_TYPE_NAME = "case";
const CASE_TITLE_AUTO_FILL_FLAG = "caseTitleAutoFill";
// Debounce so tabbing through several fields (court/date/shortTitle) only triggers one
// recompute+save instead of one per field, which would re-render the pane and steal focus.
const AUTO_FILL_DEBOUNCE_MS = 700;

let notifierID: string | null = null;
let workerQueue: Promise<void> = Promise.resolve();
let caseItemTypeID: number | null = null;
// Each timer is kept with the window it runs in: timer IDs are per window,
// and with several main windows (Zotero 11) the most recent one can change.
const debounceTimerByItemID = new Map<number, { win: any; id: number }>();

// Entries of closed windows are dropped: on the window's unload, and as a
// fallback whenever a new timer is scheduled. The unload handler is kept per
// window so that unregistering the module removes it; otherwise it would hold
// this (old) plugin code until the window closes.
const unloadHandlerByWindow = new Map<any, () => void>();

function dropTimersOfWindow(win: any) {
  for (const [itemID, timer] of Array.from(debounceTimerByItemID.entries())) {
    if (timer.win === win) debounceTimerByItemID.delete(itemID);
  }
}

function dropTimersOfClosedWindows() {
  for (const [itemID, timer] of Array.from(debounceTimerByItemID.entries())) {
    let closed = true;
    try {
      closed = !!timer.win?.closed;
    } catch (_error) {
      // A dead window object counts as closed.
    }
    if (closed) debounceTimerByItemID.delete(itemID);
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

function clearDebounceTimer(itemID: number) {
  const timer = debounceTimerByItemID.get(itemID);
  debounceTimerByItemID.delete(itemID);
  if (!timer) {
    return;
  }
  try {
    timer.win.clearTimeout(timer.id);
  } catch (_error) {
    // The window is gone, and with it the timer.
  }
}

export function isCaseTitleAutoFillEnabled() {
  return getActiveProfileDefinition().caseTitleAutoFill === true;
}

export function getCaseItemTypeID() {
  if (caseItemTypeID !== null) {
    return caseItemTypeID;
  }

  try {
    const id = Zotero.ItemTypes.getID(CASE_ITEM_TYPE_NAME);
    caseItemTypeID = typeof id === "number" ? id : null;
  } catch (_error) {
    caseItemTypeID = null;
  }

  return caseItemTypeID;
}

function parseGenreFromExtra(item: Zotero.Item) {
  return getGenreFromExtra(String(item.getField("extra") || ""));
}

function formatDateDecidedForTitle(item: Zotero.Item) {
  // The stored value is a Zotero "multipart" date ("YYYY-MM-DD <original user text>");
  // multipartToSQL() gives the clean "YYYY-MM-DD" part regardless of how the user typed it.
  const rawMultipart = String(item.getField("dateDecided", true) || "");
  const formattedFallback = String(item.getField("dateDecided") || "").trim();

  try {
    const sqlDate = String(
      (Zotero as any).Date.multipartToSQL(rawMultipart) || "",
    );
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(sqlDate);
    if (match) {
      const year = parseInt(match[1], 10);
      const month = parseInt(match[2], 10);
      const day = parseInt(match[3], 10);
      if (year > 0 && month > 0 && day > 0) {
        // Footnote style, e.g. "26.3.2009" (no leading zeros).
        return `${day}.${month}.${year}`;
      }
    }
  } catch (_error) {
    // Fall back below.
  }

  return formattedFallback;
}

export function buildCaseTitle(item: Zotero.Item) {
  const court = String(item.getField("court") || "").trim();
  const shortTitle = String(item.getField("shortTitle") || "").trim();
  const formattedDate = formatDateDecidedForTitle(item);

  if (!court && !shortTitle && !formattedDate) {
    // Nothing to derive a title from yet; leave the field untouched.
    return null;
  }

  // Without a decision type the title simply leaves it out; an older title that still
  // carries the former "[Genre]" placeholder differs from this and is rebuilt on the next edit.
  const genre = parseGenreFromExtra(item);
  const courtAndGenre = [court, genre].filter(Boolean).join(" ");
  const datePart = formattedDate ? `v. ${formattedDate}` : "";
  const mainPart = [courtAndGenre, datePart].filter(Boolean).join(" ");

  return shortTitle
    ? [mainPart, shortTitle].filter(Boolean).join(" \u2013 ")
    : mainPart;
}

function normalizeIDs(ids: number[] | string[]) {
  return ids
    .map((id) => (typeof id === "number" ? id : parseInt(`${id}`, 10)))
    .filter((id) => Number.isInteger(id) && id > 0);
}

function isOwnAutoFillEvent(id: number, extraData: any) {
  const perItemData = extraData?.[id] ?? extraData;
  return !!perItemData?.[CASE_TITLE_AUTO_FILL_FLAG];
}

function enqueueWorker(task: () => Promise<void>) {
  workerQueue = workerQueue.then(task).catch((error) => {
    Zotero.logError(error as Error);
  });
  return workerQueue;
}

async function applyAutoTitleForID(id: number) {
  if (!notifierID || !addon?.data.alive || !isCaseTitleAutoFillEnabled()) {
    return;
  }

  const caseTypeID = getCaseItemTypeID();
  if (caseTypeID === null) {
    return;
  }

  const item = (await Zotero.Items.getAsync(id)) as Zotero.Item | undefined;
  if (
    !notifierID ||
    !addon?.data.alive ||
    !isCaseTitleAutoFillEnabled() ||
    !item ||
    item.deleted ||
    item.itemTypeID !== caseTypeID
  ) {
    return;
  }

  const nextTitle = buildCaseTitle(item);
  if (nextTitle === null) {
    return;
  }

  const currentTitle = String(item.getField("title") || "").trim();
  if (currentTitle === nextTitle) {
    return;
  }

  item.setField("title", nextTitle);
  // skipSelect: this is a silent background save reacting to the user editing an
  // unrelated field; letting Zotero re-select/re-view the item here is what caused
  // the native list resort + pane refresh that stole keyboard focus mid-edit.
  await item.saveTx({
    notifierData: { [CASE_TITLE_AUTO_FILL_FLAG]: true },
    skipSelect: true,
  } as any);
}

function scheduleAutoTitleForID(id: number) {
  clearDebounceTimer(id);
  const win = Zotero.getMainWindow() as any;
  if (!win || typeof win.setTimeout !== "function") {
    enqueueWorker(() => applyAutoTitleForID(id));
    return;
  }

  dropTimersOfClosedWindows();
  watchWindowClose(win);
  const timer = { win, id: 0 };
  timer.id = win.setTimeout(() => {
    if (debounceTimerByItemID.get(id) === timer) {
      debounceTimerByItemID.delete(id);
    }
    enqueueWorker(() => applyAutoTitleForID(id));
  }, AUTO_FILL_DEBOUNCE_MS);

  debounceTimerByItemID.set(id, timer);
}

export function registerCaseTitleAutoFill() {
  if (notifierID) {
    return false;
  }

  const observer = {
    notify: (
      event: string,
      type: string,
      ids: number[] | string[],
      extraData: { [key: string]: any },
    ) => {
      if (
        !addon?.data.alive ||
        type !== "item" ||
        !isCaseTitleAutoFillEnabled()
      ) {
        return;
      }
      if (event !== "add" && event !== "modify") {
        return;
      }

      for (const id of normalizeIDs(ids)) {
        if (isOwnAutoFillEvent(id, extraData)) {
          continue;
        }
        scheduleAutoTitleForID(id);
      }
    },
  };

  notifierID = Zotero.Notifier.registerObserver(
    observer,
    ["item"],
    "case-title-auto-fill",
  );

  Zotero.debug("[Case Title Auto Fill] Observer registered");
  return true;
}

export function unregisterCaseTitleAutoFill() {
  if (notifierID) {
    Zotero.Notifier.unregisterObserver(notifierID);
  }
  notifierID = null;
  workerQueue = Promise.resolve();

  for (const itemID of Array.from(debounceTimerByItemID.keys())) {
    clearDebounceTimer(itemID);
  }
  unwatchAllWindows();
}

let restoreCaseDisplayTitle: (() => void) | null = null;

export function installCaseDisplayTitlePatch() {
  if (restoreCaseDisplayTitle) {
    return false;
  }

  const original = (Zotero.Item.prototype as any).getDisplayTitle;
  if (typeof original !== "function") {
    return false;
  }

  let active = true;
  const patched = function (this: Zotero.Item, ...args: any[]) {
    const displayTitle = String(original.apply(this, args) || "");

    if (
      !active ||
      this.itemTypeID !== getCaseItemTypeID() ||
      !isCaseTitleAutoFillEnabled()
    ) {
      return displayTitle;
    }

    // Native's cached _displayTitle can be stale (only recomputed on certain reloads, not on
    // every field edit) - matching/stripping its suffix via string comparison is unreliable.
    // Rebuild the suffix ourselves from the current field values instead.
    const baseTitle = String(this.getField("title", false, true) || "").trim();
    if (!baseTitle) {
      // Civil-law cases have no "title" (native falls back to a synthetic bracketed
      // title from court/date/creator) - leave that native behavior untouched.
      return displayTitle;
    }

    // Native appends " (reporter)" whenever "reporter" (Entscheidungssammlung) is set - show
    // the full citation "reporter volume, firstPage" there instead of the bare field value.
    const reporter = String(this.getField("reporter") || "").trim();
    if (reporter) {
      const reporterVolume = String(
        this.getField("reporterVolume") || "",
      ).trim();
      const firstPage = String(this.getField("firstPage") || "").trim();
      let citation = reporter;
      if (reporterVolume) {
        citation += ` ${reporterVolume}`;
      }
      if (firstPage) {
        citation += `, ${firstPage}`;
      }

      const result = `${baseTitle} (${citation})`;
      return result;
    }

    // Our own title already contains the court; suppress Zotero's native "(court)" suffix.
    return baseTitle;
  };
  (Zotero.Item.prototype as any).getDisplayTitle = patched;
  restoreCaseDisplayTitle = () => {
    active = false;
    if ((Zotero.Item.prototype as any).getDisplayTitle === patched) {
      (Zotero.Item.prototype as any).getDisplayTitle = original;
    }
  };

  return true;
}

export function uninstallCaseDisplayTitlePatch() {
  restoreCaseDisplayTitle?.();
  restoreCaseDisplayTitle = null;
}

// Zotero 10's item tree permanently caches each row's rendered title (ItemTree._rowCache),
// only clearing it on a real 'modify'/'refresh' Notifier event for that item. The tree's
// very first render/sort of the initially-open collection happens before plugin startup
// installs installCaseDisplayTitlePatch() above, so any case item visible at that moment
// gets the bare native "(reporter)" suffix cached forever, even though later calls to
// getDisplayTitle() already return the full citation. Called from itemListGrouping.ts
// right after its own (possibly retry-delayed) per-window patch install + re-sort, so the
// row cache is only cleared once grouping/category sort is definitely already active too.
// Works on the given library view (Zotero 11: one per library tab), never on
// whichever view happens to be active by then.
export function refreshItemTreeRowCacheForView(view: LibraryView) {
  if (!isViewLive(view)) {
    return;
  }
  const itemsView = view.itemsView;
  if (
    !itemsView ||
    typeof itemsView.refreshAndMaintainSelection !== "function"
  ) {
    return;
  }

  try {
    Promise.resolve(itemsView.refreshAndMaintainSelection()).catch((error) => {
      Zotero.logError(error as Error);
    });
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

/** Every library view of the window (Zotero 10: its single pane). */
export function refreshItemTreeRowCacheForWindow(win: Window) {
  for (const view of getLibraryViews(win)) {
    refreshItemTreeRowCacheForView(view);
  }
}
