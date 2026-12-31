import {
  getActiveLibraryView,
  getViewElement,
  getViewWindow,
  isViewLive,
  type LibraryView,
} from "./libraryViews";

function focusAuthorInput(view: LibraryView, win: any, itemID: number) {
  // The info box of this view; in Zotero 11 the first one in the document
  // belongs to the first library tab only.
  const infoBox = getViewElement(view, "zotero-editpane-info-box") as any;
  if (!infoBox || infoBox.item?.id !== itemID) {
    Zotero.debug(
      `[Creator Focus Trace] item=${itemID} infoBox=${!!infoBox} infoBoxItem=${infoBox?.item?.id ?? "none"}`,
    );
    return false;
  }

  if (
    (infoBox.item.getCreators?.() || []).length === 0 &&
    typeof infoBox.focusField === "function"
  ) {
    infoBox.focusField("creator-0-lastName");
    return true;
  }

  let authorTypeID: number | undefined;
  try {
    const resolvedTypeID = Zotero.CreatorTypes.getID("author");
    authorTypeID =
      typeof resolvedTypeID === "number" ? resolvedTypeID : undefined;
  } catch (_error) {
    // Fall back to the first creator row when the author type is unavailable.
  }

  const authorSelector =
    typeof authorTypeID === "number"
      ? `.meta-label[fieldname^="creator-"][fieldname$="-typeID"][typeid="${authorTypeID}"]`
      : "";
  let creatorRow = authorSelector
    ? infoBox.querySelector(authorSelector)?.closest(".meta-row")
    : null;
  if (!creatorRow && typeof infoBox.addCreatorRow === "function") {
    infoBox.addCreatorRow(null, authorTypeID, true);
    creatorRow = authorSelector
      ? infoBox.querySelector(authorSelector)?.closest(".meta-row")
      : null;
  }
  if (!creatorRow) {
    creatorRow = infoBox
      .querySelector('[fieldname^="creator-"][fieldname$="-lastName"]')
      ?.closest(".meta-row");
  }
  const input = creatorRow?.querySelector(
    "editable-text.creator-last-name",
  ) as HTMLElement | null;
  if (!input || typeof input.focus !== "function") {
    Zotero.debug(
      `[Creator Focus Trace] item=${itemID} authorTypeID=${authorTypeID ?? "none"} authorRow=${!!creatorRow} input=${!!input}`,
    );
    return false;
  }

  input.focus();
  Zotero.debug(
    `[Creator Focus Trace] item=${itemID} authorTypeID=${authorTypeID ?? "none"} focused=${win.document.activeElement === input || input.contains(win.document.activeElement)}`,
  );
  return true;
}

function isPluginStopped() {
  try {
    return typeof addon !== "undefined" && addon?.data?.alive === false;
  } catch (_error) {
    return false;
  }
}

/**
 * false only if the window certainly shows no library tab right now (e.g. a
 * reader tab). Zotero 11.0 (tabs.js): Zotero_Tabs.selectedIsLibrary.
 * Zotero 10.0.11 (tabs.js) has no such property; its library tab is the one
 * of type "library" (selectedType). Anything unclear: as before, go on.
 */
function isLibraryTabSelected(win: any) {
  try {
    const tabs = win?.Zotero_Tabs;
    if (!tabs) return true;
    const isLibrary = tabs.selectedIsLibrary;
    if (typeof isLibrary === "boolean") return isLibrary;
    const type = tabs.selectedType;
    if (typeof type === "string") return type === "library";
  } catch (_error) {
    // No reliable answer.
  }
  return true;
}

function isFocusAlreadyOnCreatorField(win: any) {
  const active = win?.document?.activeElement as Element | null;
  const fieldName =
    active?.getAttribute?.("fieldname") ||
    active?.closest?.("[fieldname]")?.getAttribute?.("fieldname");
  return typeof fieldName === "string" && fieldName.startsWith("creator-");
}

/**
 * Focuses the author field of the new item in the item pane of the given
 * library view (default: the active view of the most recent main window).
 * View and window are fixed at the call: retries never move to another
 * window or tab, and stop once the view was closed or unloaded.
 */
export function focusAuthorFieldAfterItemSelection(
  itemID: number,
  view?: LibraryView | null,
) {
  let target: LibraryView | null;
  if (view !== undefined && view !== null) {
    target = isViewLive(view) ? view : null;
  } else {
    target = getActiveLibraryView();
  }
  if (!target) {
    return;
  }
  let win: any;
  try {
    win = getViewWindow(target);
  } catch (_error) {
    return;
  }
  if (!win || typeof win.setTimeout !== "function") {
    return;
  }
  const targetView = target;
  for (const delay of [0, 100, 300, 700, 1200]) {
    win.setTimeout(() => {
      // Only while the plugin runs, the view lives and is still the one the
      // user sees: no addCreatorRow() in a background tab (Zotero 11).
      if (isPluginStopped() || !isViewLive(targetView)) {
        return;
      }
      let activeView: LibraryView | null;
      try {
        activeView = getActiveLibraryView(win);
      } catch (_error) {
        return;
      }
      if (activeView !== targetView || !isLibraryTabSelected(win)) {
        return;
      }
      // The user may already be typing (e.g. tabbed from lastName into firstName)
      // by the time a later retry fires; don't steal focus back in that case.
      if (isFocusAlreadyOnCreatorField(win)) {
        return;
      }
      focusAuthorInput(targetView, win, itemID);
    }, delay);
  }
}
