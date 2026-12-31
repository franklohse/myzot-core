import { getActiveProfileDefinition } from "../config/profileStore";
import { getGenreFromExtra, setGenreInExtra } from "./caseGenreExtra";
import {
  getCaseItemTypeID,
  isCaseTitleAutoFillEnabled,
} from "./caseTitleAutoFill";
import {
  INFO_BOX_SELECTOR,
  releaseCreatorsAnchors,
  repairAllCreatorsAnchors,
  scheduleMissingRowCheck,
} from "./infoRowAnchor";

// Shows the decision type of a court decision ("Entscheidungsart") as its own
// row in the item pane's Info section, so users no longer type "Genre: Urt."
// into Extra by hand. The value is still stored as that Extra line; the case
// title automation picks up the change through the regular modify event.
//
// Uses Zotero.ItemPaneManager.registerInfoRow (Zotero 7+). Without that API
// nothing is registered and everything stays as before.
//
// With decision types in the profile, the row's text field is hidden and
// radio buttons, one per profile value, are placed next to it in the row's
// value cell. Zotero keeps the row element across renders (it only detaches
// and re-attaches it), so the buttons survive; after each render - signalled
// by onGetData - they are synced, deferred until the render has finished.

const ROW_ID = "case-decision-type";
const LABEL_KEY = "case-decision-type-label";
const HTML_NS = "http://www.w3.org/1999/xhtml";
const CHOICES_CLASS = "myzot-decision-type-choices";
// Saving re-renders the pane (and the title automation saves again ~700 ms
// later); Zotero detaches the row meanwhile, so the button loses focus.
const REFOCUS_WINDOW_MS = 2500;

export type DecisionTypeOption = { value: string; label: string };

type ChoiceState = {
  container: any;
  inputs: any[];
  valueElem: any;
  signature: string;
  current: string;
  refocusUntil: number;
};

let registeredRowID: string | null = null;
let groupCounter = 0;
const insertedFTLLinkByWindow = new WeakMap<Window, Element>();
const trackedWindows = new Set<Window>();
const pendingSyncByWindow = new Set<Window>();
const choiceStateByRow = new WeakMap<object, ChoiceState>();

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

/** The row is offered when the active profile builds case titles. */
export function isCaseDecisionTypeRowWanted() {
  return isCaseTitleAutoFillEnabled();
}

function toOption(entry: unknown): DecisionTypeOption | null {
  if (typeof entry === "string") {
    const value = entry.trim();
    return value ? { value, label: value } : null;
  }
  if (entry && typeof entry === "object" && !Array.isArray(entry)) {
    const raw = entry as { value?: unknown; label?: unknown };
    const value = typeof raw.value === "string" ? raw.value.trim() : "";
    if (!value) {
      return null;
    }
    if (raw.label === undefined) {
      return { value, label: value };
    }
    // An unusable label skips the entry, as the profile check reports.
    const label = typeof raw.label === "string" ? raw.label.trim() : "";
    return label ? { value, label } : null;
  }
  return null;
}

/**
 * Decision types from the profile: text ("Urt.") or { value, label };
 * trimmed, without invalid or repeated values.
 */
export function getConfiguredDecisionTypes() {
  const raw = getActiveProfileDefinition().caseDecisionTypes;
  if (!Array.isArray(raw)) {
    return [] as DecisionTypeOption[];
  }
  const options: DecisionTypeOption[] = [];
  for (const entry of raw) {
    const option = toOption(entry);
    if (option && !options.some((known) => known.value === option.value)) {
      options.push(option);
    }
  }
  return options;
}

function comparable(value: string) {
  return value.trim().replace(/\.+$/, "").toLocaleLowerCase();
}

function uniqueValues(options: DecisionTypeOption[]) {
  return Array.from(new Set(options.map((option) => option.value)));
}

/**
 * Maps typed input onto an allowed value: same value or label ignoring case
 * and a trailing dot ("urt" -> "Urt.", "urteil" -> "Urt."), a unique
 * beginning of a value or label ("b" -> "Beschl."), or a word that starts
 * with exactly one value ("Urteile" -> "Urt."). Anything else is kept as
 * typed (trimmed), so other values still work.
 */
export function normalizeDecisionType(
  input: string,
  allowed: Array<string | DecisionTypeOption>,
) {
  const value = String(input ?? "").trim();
  const options = allowed
    .map((entry) => toOption(entry))
    .filter((option): option is DecisionTypeOption => !!option);
  if (!value || !options.length) {
    return value;
  }
  const key = comparable(value);
  if (!key) {
    return value;
  }
  const exact = options.find(
    (option) =>
      comparable(option.value) === key || comparable(option.label) === key,
  );
  if (exact) {
    return exact.value;
  }
  const byPrefix = uniqueValues(
    options.filter(
      (option) =>
        comparable(option.value).startsWith(key) ||
        comparable(option.label).startsWith(key),
    ),
  );
  if (byPrefix.length === 1) {
    return byPrefix[0];
  }
  if (byPrefix.length > 1) {
    return value;
  }
  // The full word for an abbreviation: "Urteil" -> "Urt.", "Beschluss" -> "Beschl.".
  const byAbbreviation = uniqueValues(
    options.filter((option) => {
      const abbreviation = comparable(option.value);
      return !!abbreviation && key.startsWith(abbreviation);
    }),
  );
  return byAbbreviation.length === 1 ? byAbbreviation[0] : value;
}

function isCaseItem(item: any) {
  const caseTypeID = getCaseItemTypeID();
  return !!item && caseTypeID !== null && item.itemTypeID === caseTypeID;
}

/** Writes the decision type into Extra; saves only when Extra really changes. */
export async function saveDecisionType(item: Zotero.Item, input: string) {
  if (!isCaseItem(item) || !isCaseDecisionTypeRowWanted()) {
    return false;
  }
  const value = normalizeDecisionType(input, getConfiguredDecisionTypes());
  const currentExtra = String(item.getField("extra") || "");
  const nextExtra = setGenreInExtra(currentExtra, value);
  if (nextExtra === currentExtra) {
    return false;
  }
  item.setField("extra", nextExtra);
  await item.saveTx();
  return true;
}

// --- Radio buttons in the row's value cell --------------------------------

function getOwnRows(doc: any) {
  if (!registeredRowID || typeof doc?.querySelectorAll !== "function") {
    return [] as any[];
  }
  return Array.from(
    doc.querySelectorAll(".meta-row[data-custom-row-id]") as ArrayLike<any>,
  ).filter((row: any) => row?.dataset?.customRowId === registeredRowID);
}

function hasItem(node: any) {
  const item = node?.item;
  return !!item && typeof item.getField === "function";
}

function findInfoBox(row: any) {
  const box = row?.closest?.(INFO_BOX_SELECTOR);
  if (box) {
    return box;
  }
  // Fallback for an unknown element name: the nearest ancestor that carries
  // an item, also across a shadow root.
  let node = row?.parentNode || row?.host || null;
  while (node) {
    if (hasItem(node)) {
      return node;
    }
    node = node.parentNode || node.host || null;
  }
  return null;
}

function getRowContext(row: any) {
  const infoBox = findInfoBox(row);
  const item = infoBox?.item;
  return {
    item: isCaseItem(item) ? (item as Zotero.Item) : null,
    editable: !!infoBox?.editable,
  };
}

function removeChoices(row: any) {
  const state = choiceStateByRow.get(row);
  if (!state) {
    return;
  }
  choiceStateByRow.delete(row);
  state.container.remove?.();
  if (state.valueElem) {
    state.valueElem.hidden = false;
  }
}

function saveFromChoice(row: any, state: ChoiceState, value: string) {
  const { item, editable } = getRowContext(row);
  if (!item || !editable) {
    return;
  }
  state.current = value;
  state.refocusUntil = Date.now() + REFOCUS_WINDOW_MS;
  saveDecisionType(item, value).catch((error) => {
    Zotero.logError(error as Error);
  });
}

// --- Layout of the buttons ------------------------------------------------
//
// The buttons must take exactly the box of a normal one-line value, or every
// following row starts a few (fractional) pixels off. Zotero 10 (zotero.css,
// info-box) renders custom row values as `editable-text[tight]`:
//   border 1px transparent + padding
//   `--editable-text-tight-padding-block` (compact 1px, comfortable 2px) and
//   `--editable-text-tight-padding-inline` (compact 3px, comfortable 4px),
//   line-height inherited (13px * 1.3333 on :root).
// The row label gets `margin-top` 2px / 3px to match (border + padding), so
// the same padding-block + 1px puts our text on the label's baseline, and
// padding-inline + 1px lines it up with the values of the other rows.
// Gecko's own radio style (toolkit forms.css: margin-block 3px 0,
// margin-inline 5px 3px, baseline-aligned) made the line box taller; the
// buttons therefore drop the margin, take 1em and are centred in a flex label
// whose height is the text's line-height. forms.css also sets
// `input { font: -moz-field }`, so the font size is inherited explicitly for
// 1em to follow Zotero's font size setting.
const CHOICES_STYLE: Record<string, string> = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  columnGap: "1em",
  rowGap: "0",
  margin: "0",
  lineHeight: "inherit",
  paddingBlock: "calc(var(--editable-text-tight-padding-block, 1px) + 1px)",
  paddingInline: "calc(var(--editable-text-tight-padding-inline, 3px) + 1px)",
};
const CHOICE_LABEL_STYLE: Record<string, string> = {
  display: "inline-flex",
  alignItems: "center",
  columnGap: "0.3em",
  margin: "0",
  padding: "0",
  whiteSpace: "nowrap",
};
const CHOICE_INPUT_STYLE: Record<string, string> = {
  margin: "0",
  fontSize: "inherit",
  width: "1em",
  height: "1em",
  flex: "none",
};

function applyStyle(element: any, style: Record<string, string>) {
  for (const [name, value] of Object.entries(style)) {
    element.style[name] = value;
  }
}

function buildChoices(
  row: any,
  dataElem: any,
  valueElem: any,
  options: DecisionTypeOption[],
  signature: string,
) {
  const doc = row.ownerDocument;
  const create = (tag: string) => doc.createElementNS(HTML_NS, tag);
  const container = create("span");
  container.className = CHOICES_CLASS;
  container.setAttribute("role", "radiogroup");
  const labelledBy = valueElem.getAttribute?.("aria-labelledby");
  if (labelledBy) {
    container.setAttribute("aria-labelledby", labelledBy);
  }
  applyStyle(container, CHOICES_STYLE);

  const state: ChoiceState = {
    container,
    inputs: [],
    valueElem,
    signature,
    current: "",
    refocusUntil: 0,
  };
  const groupName = `myzot-decision-type-${++groupCounter}`;

  for (const option of options) {
    const label = create("label");
    applyStyle(label, CHOICE_LABEL_STYLE);
    const input = create("input");
    applyStyle(input, CHOICE_INPUT_STYLE);
    input.setAttribute("type", "radio");
    input.type = "radio";
    input.name = groupName;
    input.value = option.value;
    // Mouse click or Space. The browser has already checked the button when
    // this runs; a click on the button that was selected before clears it.
    input.addEventListener("click", () => {
      if (option.value === state.current) {
        input.checked = false;
        saveFromChoice(row, state, "");
      } else {
        saveFromChoice(row, state, option.value);
      }
    });
    // Arrow keys move the selection without a click on every platform.
    input.addEventListener("change", () => {
      if (input.checked && option.value !== state.current) {
        saveFromChoice(row, state, option.value);
      }
    });
    label.appendChild(input);
    label.appendChild(doc.createTextNode(option.label));
    container.appendChild(label);
    state.inputs.push(input);
  }

  dataElem.appendChild(container);
  choiceStateByRow.set(row, state);
  return state;
}

function isFocusLost(doc: any) {
  const active = doc?.activeElement;
  return !active || active === doc.body || active === doc.documentElement;
}

/** Brings one row's buttons in line with profile and item; idempotent. */
export function syncChoicesForRow(row: any) {
  const options = isCaseDecisionTypeRowWanted()
    ? getConfiguredDecisionTypes()
    : [];
  const dataElem = row?.querySelector?.(".meta-data");
  const valueElem = row?.querySelector?.(".meta-data > .value");
  if (!options.length || !dataElem || !valueElem || !row.ownerDocument) {
    // Fallback: the plain text field with input recognition.
    removeChoices(row);
    return;
  }

  const { item, editable } = getRowContext(row);
  if (!item) {
    // Without a known item the buttons could show nothing useful; keep the
    // text field, which Zotero fills via onGetData.
    removeChoices(row);
    return;
  }

  const signature = JSON.stringify(options);
  let state = choiceStateByRow.get(row);
  if (
    !state ||
    state.signature !== signature ||
    state.container.parentNode !== dataElem
  ) {
    removeChoices(row);
    state = buildChoices(row, dataElem, valueElem, options, signature);
  }

  const genre = getGenreFromExtra(String(item.getField("extra") || ""));
  const matched = genre ? normalizeDecisionType(genre, options) : "";
  const current = options.some((option) => option.value === matched)
    ? matched
    : "";
  state.current = current;
  for (const input of state.inputs) {
    input.checked = input.value === current;
    input.disabled = !editable;
  }
  // A value that fits no button stays visible (and editable) as text.
  valueElem.hidden = !(genre && !current);

  if (state.refocusUntil > Date.now() && isFocusLost(row.ownerDocument)) {
    const target =
      state.inputs.find((input) => input.checked) || state.inputs[0];
    target?.focus?.();
  }
}

function syncWindow(win: Window) {
  for (const row of getOwnRows(win.document)) {
    try {
      syncChoicesForRow(row);
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
}

function removeChoicesInWindow(win: Window) {
  for (const row of getOwnRows(win.document)) {
    removeChoices(row);
  }
}

/** Defers a sync per window until Zotero's current render has finished. */
function scheduleSync() {
  for (const win of trackedWindows) {
    if (pendingSyncByWindow.has(win) || typeof win.setTimeout !== "function") {
      continue;
    }
    pendingSyncByWindow.add(win);
    win.setTimeout(() => {
      pendingSyncByWindow.delete(win);
      if (registeredRowID && trackedWindows.has(win)) {
        syncWindow(win);
      }
    }, 0);
  }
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
    editable: true,
    onGetData: ({ item }: { item: Zotero.Item }) => {
      scheduleSync();
      return isCaseItem(item)
        ? getGenreFromExtra(String(item.getField("extra") || ""))
        : "";
    },
    onSetData: ({
      item,
      editable,
      value,
    }: {
      item: Zotero.Item;
      editable: boolean;
      value: string;
    }) => {
      if (!editable || !registeredRowID) {
        return;
      }
      // Called from the field's blur handler: save in the background and
      // leave rendering to Zotero's own modify notification.
      saveDecisionType(item, value).catch((error) => {
        Zotero.logError(error as Error);
      });
    },
    onItemChange: ({
      item,
      setEnabled,
    }: {
      item: Zotero.Item;
      setEnabled: (enabled: boolean) => void;
    }) => {
      setEnabled(isCaseItem(item) && isCaseDecisionTypeRowWanted());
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
  }
}

function unregisterRow() {
  if (!registeredRowID) {
    return;
  }
  // Remove the buttons while the rows can still be found by their ID.
  for (const win of trackedWindows) {
    removeChoicesInWindow(win);
  }
  const rowID = registeredRowID;
  registeredRowID = null;
  releaseCreatorsAnchors(rowID, trackedWindows);
  try {
    getItemPaneManager()?.unregisterInfoRow(rowID);
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

/** Makes the row label translatable in a main window. */
export function registerCaseDecisionTypeForWindow(win: Window) {
  trackedWindows.add(win);
  if (!registeredRowID) {
    return;
  }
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

export function unregisterCaseDecisionTypeForWindow(win: Window) {
  removeChoicesInWindow(win);
  trackedWindows.delete(win);
  pendingSyncByWindow.delete(win);
  insertedFTLLinkByWindow.get(win)?.remove();
  insertedFTLLinkByWindow.delete(win);
}

/** Registers or removes the row to match the active profile. */
export function refreshCaseDecisionTypeRow() {
  if (isCaseDecisionTypeRowWanted()) {
    registerRow();
    // Also re-syncs the buttons: profile values may have changed while the
    // row stayed registered.
    for (const win of trackedWindows) {
      registerCaseDecisionTypeForWindow(win);
    }
  } else {
    unregisterRow();
  }
}

export function unregisterCaseDecisionType() {
  unregisterRow();
  for (const win of Array.from(trackedWindows)) {
    unregisterCaseDecisionTypeForWindow(win);
  }
}
