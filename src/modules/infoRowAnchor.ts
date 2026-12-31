// Insertion anchor of "afterCreators" info rows, shared by all MyZot rows.
//
// Zotero's info box inserts "afterCreators" rows before
// `_firstRowBeforeCreators` and then points that anchor at the inserted row.
// When the row is unregistered, Zotero removes the element but keeps the
// anchor, which is then a detached node. If the add-on is updated without a
// restart, the new version registers the row again before the pane re-renders:
// insertBefore() with the detached anchor throws, and because Zotero already
// stored the update ID, the row never appears in that window until restart.
// Each row keeps the anchor valid around its own (un)registration. Every step
// only touches the anchor if it is detached or points at the row in question,
// so several rows at the same position do not get in each other's way.

/** Zotero 7 names the item pane's info section "info-box"; "item-box" is
 * the older name. */
export const INFO_BOX_SELECTOR = "info-box, item-box";

const CREATOR_ROW_SELECTOR = ".creator-type-value, #more-creators-label";
const ANCHOR_CHECK_DELAY_MS = 1000;

function getMainWindowsSafe(extraWindows: Iterable<Window>): Window[] {
  const windows = new Set<Window>(extraWindows);
  try {
    const main = (Zotero as any).getMainWindows?.();
    for (const win of Array.from((main || []) as ArrayLike<Window>)) {
      if (win) {
        windows.add(win);
      }
    }
  } catch (error) {
    Zotero.logError(error as Error);
  }
  return Array.from(windows);
}

function getInfoBoxes(win: any): any[] {
  try {
    const doc = win?.document;
    if (typeof doc?.querySelectorAll !== "function") {
      return [];
    }
    return Array.from(
      doc.querySelectorAll(INFO_BOX_SELECTOR) as ArrayLike<any>,
    );
  } catch (error) {
    Zotero.logError(error as Error);
    return [];
  }
}

function getInfoTable(box: any) {
  return box?._infoTable || box?.querySelector?.("#info-table") || null;
}

/** The first row after title/type and the creator rows, as Zotero sets it. */
function findCreatorsAnchor(box: any, table: any) {
  let field = null;
  try {
    field = box.getTitleField?.() || null;
  } catch {
    // getTitleField() needs an item; fall back to the item type row.
  }
  field = field || table.querySelector?.(".meta-label-itemType") || null;
  let row = field?.closest?.(".meta-row") || null;
  if (!row || row.parentNode !== table) {
    return null;
  }
  row = row.nextSibling;
  while (row && row.querySelector?.(CREATOR_ROW_SELECTOR)) {
    row = row.nextSibling;
  }
  return row || null;
}

/** Replaces a detached anchor; returns true if one was replaced. */
function repairCreatorsAnchor(box: any) {
  try {
    const anchor = box?._firstRowBeforeCreators;
    const table = getInfoTable(box);
    if (!anchor || !table || anchor.parentNode === table) {
      return false;
    }
    box._firstRowBeforeCreators = findCreatorsAnchor(box, table);
    return true;
  } catch (error) {
    Zotero.logError(error as Error);
    return false;
  }
}

/** Call before registerInfoRow(). */
export function repairAllCreatorsAnchors(extraWindows: Iterable<Window>) {
  for (const win of getMainWindowsSafe(extraWindows)) {
    for (const box of getInfoBoxes(win)) {
      repairCreatorsAnchor(box);
    }
  }
}

/** Call before unregisterInfoRow(): moves the anchor off this row. */
export function releaseCreatorsAnchors(
  rowID: string,
  extraWindows: Iterable<Window>,
) {
  for (const win of getMainWindowsSafe(extraWindows)) {
    for (const box of getInfoBoxes(win)) {
      try {
        const anchor = box._firstRowBeforeCreators;
        if (anchor?.dataset?.customRowId === rowID) {
          box._firstRowBeforeCreators = anchor.nextSibling || null;
        }
      } catch (error) {
        Zotero.logError(error as Error);
      }
    }
  }
}

function hasOwnRow(table: any, rowID: string) {
  return Array.from(
    (table.querySelectorAll?.(".meta-row[data-custom-row-id]") ||
      []) as ArrayLike<any>,
  ).some((row: any) => row?.dataset?.customRowId === rowID);
}

/**
 * Safety net, once per registration: if a rendered info box still lacks the
 * row (e.g. an insert failed before our repair), fix the anchor and ask
 * Zotero for one more update of this row.
 */
export function scheduleMissingRowCheck(
  rowID: string,
  isStillRegistered: () => boolean,
  extraWindows: Iterable<Window>,
) {
  const win = getMainWindowsSafe(extraWindows).find(
    (entry: any) => typeof entry?.setTimeout === "function",
  ) as any;
  if (!win) {
    return;
  }
  win.setTimeout(() => {
    if (!isStillRegistered()) {
      return;
    }
    let missing = false;
    for (const candidate of getMainWindowsSafe(extraWindows)) {
      for (const box of getInfoBoxes(candidate)) {
        try {
          const table = getInfoTable(box);
          if (box.item && table && !hasOwnRow(table, rowID)) {
            repairCreatorsAnchor(box);
            missing = true;
          }
        } catch (error) {
          Zotero.logError(error as Error);
        }
      }
    }
    if (missing) {
      try {
        (Zotero as any).ItemPaneManager?.refreshInfoRow?.(rowID);
      } catch (error) {
        Zotero.logError(error as Error);
      }
    }
  }, ANCHOR_CHECK_DELAY_MS);
}
