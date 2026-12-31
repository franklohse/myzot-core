import {
  countParentLines,
  getLinkedParent,
  isLinkableChild,
} from "./parentLinkActions";
import { selectParentItem } from "./parentUriChildSync";
import {
  INFO_BOX_SELECTOR,
  releaseCreatorsAnchors,
  repairAllCreatorsAnchors,
  scheduleMissingRowCheck,
} from "./infoRowAnchor";
import { getString } from "../utils/locale";
import { getElementLibraryView } from "../utils/libraryViews";

// Shows the main work ("Hauptwerk") of a contribution as a read-only row in
// the item pane's Info section, below title and creators. A click on the
// value selects the main work in the item list.
//
// The row is visible for contributions with exactly one "parent-uri:" line.
// If that line points to nothing usable (missing, in the trash, wrong type),
// the row shows a short hint instead of a title.
//
// Zotero calls onItemChange (and with it setEnabled) only when another item
// is shown, not when the shown item changes. The row therefore sets its own
// visibility after each render, as signalled by onGetData.

const ROW_ID = "parent-info";
const LABEL_KEY = "parent-info-row-label";
const LINK_ATTRIBUTE = "data-myzot-parent-link";
const MAX_SHOWN_LINKS = 500;

type ParentRowState = {
  visible: boolean;
  parent: Zotero.Item | null;
  text: string;
};

let registeredRowID: string | null = null;
let notifierID: string | null = null;
const trackedWindows = new Set<Window>();
const pendingSyncByWindow = new Set<Window>();
const insertedFTLLinkByWindow = new WeakMap<Window, Element>();
const listenersByWindow = new Map<
  Window,
  { click: (event: any) => void; keydown: (event: any) => void }
>();
// Contribution ID -> ID of the main work shown for it (null: hint shown).
const shownLinks = new Map<number, number | null>();

function getItemPaneManager() {
  const manager = (Zotero as any).ItemPaneManager;
  return manager &&
    typeof manager.registerInfoRow === "function" &&
    typeof manager.unregisterInfoRow === "function"
    ? manager
    : null;
}

function getFTLFileName() {
  return `${addon.data.config.addonRef}-addon.ftl`;
}

function readText(item: Zotero.Item, field: string) {
  try {
    return String(item.getField(field) || "").trim();
  } catch {
    return "";
  }
}

/** What the row shows for an item. */
export function getParentRowState(item: any): ParentRowState {
  const hidden = { visible: false, parent: null, text: "" };
  try {
    if (
      !item ||
      typeof item.getField !== "function" ||
      !isLinkableChild(item) ||
      countParentLines(item) !== 1
    ) {
      return hidden;
    }
    const parent = getLinkedParent(item);
    if (!parent) {
      return {
        visible: true,
        parent: null,
        text: getString("parent-info-row-missing"),
      };
    }
    const title =
      readText(parent, "shortTitle") ||
      readText(parent, "title") ||
      String((parent as any).getDisplayTitle?.() || "").trim();
    return { visible: true, parent, text: title };
  } catch (error) {
    Zotero.logError(error as Error);
    return hidden;
  }
}

function rememberShownLink(item: any, state: ParentRowState) {
  if (!state.visible || !item?.id) {
    return;
  }
  if (shownLinks.size >= MAX_SHOWN_LINKS && !shownLinks.has(item.id)) {
    shownLinks.clear();
  }
  shownLinks.set(item.id, state.parent?.id ?? null);
}

// --- Rows in the document ---------------------------------------------------

function hasItem(node: any) {
  const item = node?.item;
  return !!item && typeof item.getField === "function";
}

function findInfoBox(row: any) {
  const box = row?.closest?.(INFO_BOX_SELECTOR);
  if (box) {
    return box;
  }
  let node = row?.parentNode || row?.host || null;
  while (node) {
    if (hasItem(node)) {
      return node;
    }
    node = node.parentNode || node.host || null;
  }
  return null;
}

function getOwnRows(doc: any) {
  if (!registeredRowID || typeof doc?.querySelectorAll !== "function") {
    return [] as any[];
  }
  return Array.from(
    doc.querySelectorAll(".meta-row[data-custom-row-id]") as ArrayLike<any>,
  ).filter((row: any) => row?.dataset?.customRowId === registeredRowID);
}

function findOwnRow(target: any) {
  let node = target;
  while (node) {
    if (
      registeredRowID &&
      node.dataset?.customRowId === registeredRowID &&
      node.classList?.contains?.("meta-row")
    ) {
      return node;
    }
    node = node.parentNode || null;
  }
  return null;
}

function getValueElement(row: any) {
  return row?.querySelector?.(".custom-row-value") || null;
}

function setPointer(element: any, linked: boolean) {
  if (element?.style) {
    element.style.cursor = linked ? "pointer" : "";
  }
}

function setTooltip(valueElem: any, text: string) {
  if (!valueElem) {
    return;
  }
  if ("tooltipText" in valueElem) {
    valueElem.tooltipText = text;
  }
  if (text) {
    valueElem.setAttribute?.("title", text);
  } else {
    valueElem.removeAttribute?.("title");
  }
}

/** Visibility, pointer and tooltip of one row, from its current item. */
export function syncParentRow(row: any) {
  const state = getParentRowState(findInfoBox(row)?.item);
  if (row.hidden !== !state.visible) {
    row.hidden = !state.visible;
  }
  const valueElem = getValueElement(row);
  if (!valueElem) {
    return;
  }
  const linked = !!state.parent;
  if (linked) {
    valueElem.setAttribute?.(LINK_ATTRIBUTE, "true");
  } else {
    valueElem.removeAttribute?.(LINK_ATTRIBUTE);
  }
  // The hint in the row stays short; the tooltip explains the conditions.
  setTooltip(
    valueElem,
    linked
      ? getString("parent-info-row-tooltip")
      : state.visible
        ? getString("parent-info-row-missing-tooltip")
        : "",
  );
  setPointer(valueElem, linked);
  setPointer(valueElem.querySelector?.("input, textarea"), linked);
}

function clearRow(row: any) {
  const valueElem = getValueElement(row);
  if (!valueElem) {
    return;
  }
  valueElem.removeAttribute?.(LINK_ATTRIBUTE);
  setTooltip(valueElem, "");
  setPointer(valueElem, false);
  setPointer(valueElem.querySelector?.("input, textarea"), false);
}

function syncWindow(win: Window) {
  for (const row of getOwnRows((win as any).document)) {
    try {
      syncParentRow(row);
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
}

function scheduleSync() {
  for (const win of trackedWindows) {
    if (pendingSyncByWindow.has(win)) {
      continue;
    }
    pendingSyncByWindow.add(win);
    // After the render that called onGetData has finished.
    (win as any).setTimeout(() => {
      pendingSyncByWindow.delete(win);
      if (registeredRowID && trackedWindows.has(win)) {
        syncWindow(win);
      }
    }, 0);
  }
}

/** Selects the main work of the row's contribution; true if there is one. */
export function openParentFromRow(row: any, owner?: Window) {
  const state = getParentRowState(findInfoBox(row)?.item);
  const parentID = state.parent?.id;
  if (!parentID) {
    return false;
  }
  const view = getElementLibraryView(row, owner);
  if (!view) return false;
  selectParentItem(parentID, view)
    .then((selected) => {
      if (selected === false)
        Zotero.logError(
          new Error(
            "Could not select the main work in the originating library view",
          ),
        );
    })
    .catch((error: unknown) => {
      Zotero.logError(error as Error);
    });
  return true;
}

function addListeners(win: Window) {
  const doc = (win as any).document;
  if (listenersByWindow.has(win) || !doc?.addEventListener) {
    return;
  }
  const handle = (event: any) => {
    const row = findOwnRow(event?.target);
    if (row && openParentFromRow(row, win)) {
      event.preventDefault?.();
      event.stopPropagation?.();
    }
  };
  const listeners = {
    click: (event: any) => {
      if (event?.button === 0 || event?.button === undefined) {
        handle(event);
      }
    },
    keydown: (event: any) => {
      if (event?.key === "Enter" || event?.key === " ") {
        handle(event);
      }
    },
  };
  doc.addEventListener("click", listeners.click, true);
  doc.addEventListener("keydown", listeners.keydown, true);
  listenersByWindow.set(win, listeners);
}

function removeListeners(win: Window) {
  const listeners = listenersByWindow.get(win);
  listenersByWindow.delete(win);
  const doc = (win as any).document;
  if (!listeners || !doc?.removeEventListener) {
    return;
  }
  doc.removeEventListener("click", listeners.click, true);
  doc.removeEventListener("keydown", listeners.keydown, true);
}

// --- Updates when the main work changes ----------------------------------

function refreshRow() {
  if (!registeredRowID) {
    return;
  }
  try {
    getItemPaneManager()?.refreshInfoRow?.(registeredRowID);
  } catch (error) {
    Zotero.logError(error as Error);
  }
  scheduleSync();
}

/** Whether an item event can change what a shown row says. */
export function affectsShownRows(event: string, ids: unknown[]) {
  if (!shownLinks.size) {
    return false;
  }
  if (event === "delete" || event === "trash") {
    return true;
  }
  if (event !== "modify" && event !== "add") {
    return false;
  }
  const changed = new Set(
    ids
      .map((id) => (typeof id === "number" ? id : parseInt(`${id}`, 10)))
      .filter((id) => Number.isInteger(id)),
  );
  for (const [childID, parentID] of shownLinks.entries()) {
    // A hint is shown: any change could bring the main work back.
    if (parentID === null || changed.has(parentID) || changed.has(childID)) {
      return true;
    }
  }
  return false;
}

function registerObserver() {
  if (notifierID || typeof Zotero.Notifier?.registerObserver !== "function") {
    return;
  }
  notifierID = Zotero.Notifier.registerObserver(
    {
      notify: (event: string, type: string, ids: unknown[]) => {
        if (!addon?.data.alive || type !== "item" || !registeredRowID) {
          return;
        }
        if (affectsShownRows(event, ids || [])) {
          refreshRow();
        }
      },
    },
    ["item"],
    "myzot-parent-info-row",
  );
}

function unregisterObserver() {
  if (notifierID) {
    try {
      Zotero.Notifier.unregisterObserver(notifierID);
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
  notifierID = null;
}

// --- Registration -----------------------------------------------------------

function registerRow() {
  const manager = getItemPaneManager();
  if (!manager || registeredRowID) {
    return;
  }
  repairAllCreatorsAnchors(trackedWindows);
  const result = manager.registerInfoRow({
    rowID: ROW_ID,
    pluginID: addon.data.config.addonID,
    label: { l10nID: `${addon.data.config.addonRef}-${LABEL_KEY}` },
    position: "afterCreators",
    editable: false,
    onGetData: ({ item }: { item: Zotero.Item }) => {
      scheduleSync();
      const state = getParentRowState(item);
      rememberShownLink(item, state);
      return state.text;
    },
    onItemChange: ({
      item,
      setEnabled,
    }: {
      item: Zotero.Item;
      setEnabled: (enabled: boolean) => void;
    }) => {
      setEnabled(getParentRowState(item).visible);
      scheduleSync();
    },
  });
  registeredRowID = typeof result === "string" && result ? result : null;
  if (registeredRowID) {
    const rowID = registeredRowID;
    scheduleMissingRowCheck(
      rowID,
      () => registeredRowID === rowID,
      trackedWindows,
    );
    registerObserver();
    for (const win of trackedWindows) {
      addListeners(win);
    }
  }
}

function unregisterRow() {
  unregisterObserver();
  if (!registeredRowID) {
    return;
  }
  for (const win of trackedWindows) {
    for (const row of getOwnRows((win as any).document)) {
      clearRow(row);
    }
    removeListeners(win);
  }
  const rowID = registeredRowID;
  registeredRowID = null;
  shownLinks.clear();
  releaseCreatorsAnchors(rowID, trackedWindows);
  try {
    getItemPaneManager()?.unregisterInfoRow(rowID);
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

export function registerParentInfoRow() {
  registerRow();
}

/** Label translation, click handling and row sync in a main window. */
export function registerParentInfoRowForWindow(win: Window) {
  trackedWindows.add(win);
  if (!registeredRowID) {
    return;
  }
  addListeners(win);
  scheduleSync();
  if (insertedFTLLinkByWindow.has(win)) {
    return;
  }
  const doc = win.document;
  const fileName = getFTLFileName();
  const selector = `link[rel="localization"][href="${fileName}"]`;
  if (doc.querySelector(selector)) {
    return;
  }
  (win as any).MozXULElement?.insertFTLIfNeeded?.(fileName);
  const link = doc.querySelector(selector);
  if (link) {
    insertedFTLLinkByWindow.set(win, link);
  }
}

export function unregisterParentInfoRowForWindow(win: Window) {
  for (const row of getOwnRows((win as any).document)) {
    clearRow(row);
  }
  removeListeners(win);
  trackedWindows.delete(win);
  pendingSyncByWindow.delete(win);
  insertedFTLLinkByWindow.get(win)?.remove();
  insertedFTLLinkByWindow.delete(win);
}

/** After a profile change: the supported types may differ. */
export function refreshParentInfoRow() {
  if (!registeredRowID) {
    registerRow();
    return;
  }
  shownLinks.clear();
  refreshRow();
}

export function unregisterParentInfoRow() {
  unregisterRow();
  for (const win of Array.from(trackedWindows)) {
    unregisterParentInfoRowForWindow(win);
  }
}
