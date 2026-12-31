import {
  getFieldName,
  getItemTypeName,
  resolveCreatorTypeLabel,
  resolveFieldHelpText,
  resolveFieldLabel,
  resolveItemTypeHelpText,
  resolveItemTypeLabel,
} from "./labelResolver";
import { getActiveLabelConfig } from "../config/profileStore";
import { getParentURIsFromItem } from "../modules/parentUriExtra";
import {
  getParentTypeIDForChildItem,
  getRelationRuleForChildItem,
} from "../modules/parentUriRules";
import { getString } from "../utils/locale";
import { getPref } from "../utils/prefs";
import {
  forEachLibraryView,
  getActiveLibraryView,
  getLibraryViews,
  getViewElement,
  getViewRoot,
  getViewSelectedItems,
  getViewWindow,
  isViewLive,
  LibraryView,
} from "../utils/libraryViews";

let renderItemType = "";
const delayedRefresh = new WeakMap<LibraryView, number[]>();

let overlayInstalled = false;
let overlayNotifierID: string | null = null;

let originalItemTypeLocalizedString:
  ((itemType: string | number) => string) | null = null;
let originalFieldLocalizedString: ((field: string | number) => string) | null =
  null;
let restoreItemTypeLocalizedString: (() => void) | null = null;
let restoreFieldLocalizedString: (() => void) | null = null;

const observerByView = new WeakMap<LibraryView, MutationObserver>();
const refreshTimerByView = new WeakMap<LibraryView, number>();
const popupShowingHandlerByView = new WeakMap<
  LibraryView,
  (event: Event) => void
>();
const itemTypeCommandHandlerByView = new WeakMap<
  LibraryView,
  (event: Event) => void
>();
const originalItemBoxStateByView = new WeakMap<
  LibraryView,
  {
    restore: () => void;
  }
>();
// Native hideEditor/_forceRenderAll can drop focus to the chrome window root
// (e.g. mid-Tab-navigation) before our _renderInternal patch even runs, so we
// track the last focused field continuously rather than only at render time.
const lastFocusedFieldKeyByView = new WeakMap<LibraryView, string>();
const focusInHandlerByView = new WeakMap<LibraryView, (event: Event) => void>();
const DEFAULT_CREATOR_TYPE_TOOLTIP_TEXT = "Klicken, um die Rolle zu wechseln";
const BBT_CITATION_KEY_ROW_ID = "better-bibtex-citation-key";
const MYZOT_LOCKED_ATTR = "data-myzot-locked";
const MYZOT_LOCK_ICON_ATTR = "data-myzot-lock-icon";
const SVG_NS = "http://www.w3.org/2000/svg";

type LockedFieldKind = "inherited" | "derived";

function isCompactFieldLayoutEnabled() {
  try {
    return getPref("compactFieldLayout") !== false;
  } catch (_e) {
    return true;
  }
}

function getBaseItemTypeLabel(itemType: string | number) {
  const resolver =
    originalItemTypeLocalizedString || Zotero.ItemTypes.getLocalizedString;
  try {
    return String(resolver.call(Zotero.ItemTypes, itemType) || "").trim();
  } catch (_e) {
    return "";
  }
}

function normalizeItemTypeLookupInput(itemType: string | number) {
  if (typeof itemType === "number") {
    return itemType;
  }

  const raw = String(itemType || "").trim();
  if (!raw) {
    return "";
  }

  if (/^\d+$/.test(raw)) {
    const numericID = Number(raw);
    if (Number.isFinite(numericID)) {
      return numericID;
    }
  }

  return raw;
}

function getBaseFieldLabel(field: string | number) {
  const resolver =
    originalFieldLocalizedString || Zotero.ItemFields.getLocalizedString;
  try {
    return String(resolver.call(Zotero.ItemFields, field) || "").trim();
  } catch (_e) {
    return "";
  }
}

function setTooltipAttributes(node: Element, tooltipText: string) {
  const text = String(tooltipText || "").trim();
  if (!text) {
    if (node.hasAttribute("tooltiptext")) {
      node.removeAttribute("tooltiptext");
    }
    if (node.hasAttribute("title")) {
      node.removeAttribute("title");
    }
    return;
  }

  if (node.getAttribute("tooltiptext") !== text) {
    node.setAttribute("tooltiptext", text);
  }
  if (node.getAttribute("title") !== text) {
    node.setAttribute("title", text);
  }
}

function buildNewItemTypeMenuEntries() {
  const primaryRaw = ((Zotero.ItemTypes as any).getPrimaryTypes?.() ||
    []) as Array<{
    id: number;
    name: string;
  }>;
  const secondaryRaw = ((Zotero.ItemTypes as any).getSecondaryTypes?.() ||
    []) as Array<{
    id: number;
    name: string;
  }>;

  const toEntry = (itemType: { id: number; name: string }) => {
    const fallbackLabel = getBaseItemTypeLabel(itemType.id);
    return {
      id: itemType.id,
      name: String(itemType.name || "").trim(),
      localized: resolveItemTypeLabel(itemType.id, fallbackLabel)
        .effectiveLabel,
    };
  };

  const primary = primaryRaw.map(toEntry);
  const secondary = secondaryRaw.map(toEntry);
  const all = [...primary, ...secondary];

  const collation = Zotero.getLocaleCollation() as any;
  const compareLocalized = (a: string, b: string) => {
    if (typeof collation?.compareString === "function") {
      return collation.compareString(1, a, b);
    }
    if (typeof collation?.compare === "function") {
      return collation.compare(a, b);
    }
    return a.localeCompare(b);
  };

  primary.sort((a, b) => compareLocalized(a.localized, b.localized));
  all.sort((a, b) => compareLocalized(a.localized, b.localized));

  return primary.concat(all);
}

function applyNewItemTypeMenuLabelsAndHelpForView(view: LibraryView) {
  const addButton = getViewElement(view, "zotero-tb-add") as Element | null;
  const addMenu = addButton?.firstElementChild as Element | null;
  if (!addMenu) {
    return;
  }

  const menuItems = Array.from(addMenu.children).filter(
    (node) => (node as Element).tagName?.toLowerCase?.() === "menuitem",
  ) as Element[];
  if (!menuItems.length) {
    return;
  }

  const entries = buildNewItemTypeMenuEntries();
  const count = Math.min(menuItems.length, entries.length);
  for (let i = 0; i < count; i++) {
    const menuItem = menuItems[i];
    const entry = entries[i];
    const itemTypeKey = getItemTypeName(entry.id);

    if (menuItem.getAttribute("label") !== entry.localized) {
      menuItem.setAttribute("label", entry.localized);
    }

    const helpText = resolveItemTypeHelpText(itemTypeKey);
    setTooltipAttributes(menuItem, helpText);
  }
}

function applyItemTypeDropdownLabelsAndHelpForView(
  view: LibraryView,
  selectedItemType: string | number,
) {
  const itemTypeMenu = getViewRoot(view)?.querySelector?.(
    "#zotero-editpane-info-box #item-type-menu",
  ) as any;
  if (!itemTypeMenu) {
    return;
  }

  const itemTypeMenuItems = itemTypeMenu.querySelectorAll("menuitem[value]");
  for (const itemNode of Array.from(itemTypeMenuItems)) {
    const menuItem = itemNode as Element;
    const valueRaw = String(menuItem.getAttribute("value") || "").trim();
    if (!valueRaw) {
      continue;
    }

    const itemTypeArg = normalizeItemTypeLookupInput(valueRaw);
    const fallbackLabel = getBaseItemTypeLabel(itemTypeArg);
    const resolvedLabel = resolveItemTypeLabel(
      itemTypeArg,
      fallbackLabel,
    ).effectiveLabel;
    if (resolvedLabel && menuItem.getAttribute("label") !== resolvedLabel) {
      menuItem.setAttribute("label", resolvedLabel);
    }

    const helpText = resolveItemTypeHelpText(itemTypeArg);
    setTooltipAttributes(menuItem, helpText);
  }

  const selectedItem = itemTypeMenu.selectedItem as Element | null;
  const selectedLabel = String(
    selectedItem?.getAttribute("label") || "",
  ).trim();
  if (selectedLabel) {
    if (typeof itemTypeMenu.label === "string") {
      try {
        if (itemTypeMenu.label !== selectedLabel) {
          itemTypeMenu.label = selectedLabel;
        }
      } catch (_error) {
        // Some Zotero builds expose label as getter-only. Ignore and use attribute fallback.
      }
    }
    if (itemTypeMenu.getAttribute("label") !== selectedLabel) {
      itemTypeMenu.setAttribute("label", selectedLabel);
    }
  }

  const selectedHelpText = resolveItemTypeHelpText(selectedItemType);
  setTooltipAttributes(itemTypeMenu as Element, selectedHelpText);
}

function getSelectedItemFromView(view: LibraryView) {
  const selectedItems = getViewSelectedItems(view);

  if (!selectedItems?.length) {
    return null;
  }
  return selectedItems[0] || null;
}

function normalizeFieldList(value: unknown) {
  if (!Array.isArray(value)) {
    return [] as string[];
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of value) {
    const fieldKey = String(entry || "").trim();
    if (!fieldKey || seen.has(fieldKey)) {
      continue;
    }
    seen.add(fieldKey);
    result.push(fieldKey);
  }
  return result;
}

function areStringArraysEqual(a: string[], b: string[]) {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function moveFieldToIndex(
  fieldOrder: string[],
  fieldKey: string,
  index: number,
) {
  const normalizedOrder = normalizeFieldList(fieldOrder);
  const currentIndex = normalizedOrder.indexOf(fieldKey);
  if (currentIndex === -1) {
    return normalizedOrder;
  }

  const boundedCurrentTargetIndex = Math.max(
    0,
    Math.min(index, normalizedOrder.length - 1),
  );
  if (currentIndex === boundedCurrentTargetIndex) {
    return normalizedOrder;
  }

  normalizedOrder.splice(currentIndex, 1);
  const boundedInsertIndex = Math.max(
    0,
    Math.min(boundedCurrentTargetIndex, normalizedOrder.length),
  );
  normalizedOrder.splice(boundedInsertIndex, 0, fieldKey);
  return normalizedOrder;
}

function alignCitationKeyToProfileOrder(
  fieldOrder: string[],
  profileOrderRaw: unknown,
  skipAlign = false,
) {
  if (skipAlign) {
    return normalizeFieldList(fieldOrder);
  }

  const normalizedProfileOrder = normalizeFieldList(profileOrderRaw);
  const citationKeyProfileIndex = normalizedProfileOrder.indexOf("citationKey");
  if (citationKeyProfileIndex < 0) {
    return normalizeFieldList(fieldOrder);
  }

  return moveFieldToIndex(fieldOrder, "citationKey", citationKeyProfileIndex);
}

function getItemInfoBox(view: LibraryView) {
  return getViewRoot(view)?.querySelector?.("#zotero-editpane-info-box") as any;
}

function getRowLabelElement(row: Element) {
  return (row.querySelector(".meta-label label.key") ||
    row.querySelector(".meta-label label") ||
    null) as HTMLLabelElement | null;
}

function getFieldRowForKey(infoBox: any, fieldKey: string) {
  if (!infoBox || !fieldKey) {
    return null;
  }

  const labelNodes = infoBox.querySelectorAll?.(".meta-label[fieldname]") as
    NodeListOf<Element> | undefined;
  if (!labelNodes?.length) {
    return null;
  }

  for (const labelNodeRaw of Array.from(labelNodes)) {
    const labelNode = labelNodeRaw as Element;
    const currentFieldKey = String(
      labelNode.getAttribute("fieldname") || "",
    ).trim();
    if (currentFieldKey !== fieldKey) {
      continue;
    }
    const row = labelNode.closest(".meta-row") as HTMLElement | null;
    if (row) {
      return row;
    }
  }

  return null;
}

function isBBTCitationKeyCustomRowID(rowID: string) {
  const normalizedRowID = String(rowID || "").trim();
  if (!normalizedRowID) {
    return false;
  }

  return (
    normalizedRowID === BBT_CITATION_KEY_ROW_ID ||
    normalizedRowID.endsWith(`-${BBT_CITATION_KEY_ROW_ID}`)
  );
}

function getBBTCitationKeyRow(infoBox: any) {
  if (!infoBox) {
    return null;
  }

  const customRows = infoBox.querySelectorAll?.(
    ".meta-row[data-custom-row-id]",
  ) as NodeListOf<HTMLElement> | undefined;
  if (!customRows?.length) {
    return null;
  }

  for (const row of Array.from(customRows) as HTMLElement[]) {
    if (isBBTCitationKeyCustomRowID(row.dataset.customRowId || "")) {
      return row;
    }
  }

  return null;
}

function getCitationKeyRows(infoBox: any) {
  const bbtRow = getBBTCitationKeyRow(infoBox);
  if (bbtRow) {
    return [bbtRow] as HTMLElement[];
  }

  const nativeRow = getFieldRowForKey(infoBox, "citationKey");
  return nativeRow ? ([nativeRow] as HTMLElement[]) : ([] as HTMLElement[]);
}

function relabelCitationKeyRows(rows: HTMLElement[], itemTypeKey: string) {
  if (!rows.length) {
    return;
  }

  for (const row of rows) {
    const labelElement = getRowLabelElement(row);
    if (!labelElement) {
      continue;
    }

    const fallbackLabel =
      String(labelElement.textContent || "").trim() ||
      getBaseFieldLabel("citationKey");
    const resolvedLabel = resolveFieldLabel({
      field: "citationKey",
      itemType: itemTypeKey,
      fallbackLabel,
    }).effectiveLabel;
    if (!resolvedLabel) {
      continue;
    }

    if (labelElement.textContent !== resolvedLabel) {
      labelElement.textContent = resolvedLabel;
    }
  }
}

function enforceCitationKeyRowPosition(view: LibraryView, itemTypeKey: string) {
  const infoBox = getItemInfoBox(view);
  if (!infoBox) {
    return;
  }

  const layout = getActiveLabelConfig().fieldLayoutByItemType?.[itemTypeKey];
  const profileOrder = normalizeFieldList(layout?.order || []);
  const expectedCitationKeyIndex = profileOrder.indexOf("citationKey");
  if (expectedCitationKeyIndex < 0) {
    return;
  }

  const citationKeyRows = getCitationKeyRows(infoBox);
  if (!citationKeyRows.length) {
    return;
  }

  // Only relabel here. Native row order is already driven by `_fieldOrder` (see
  // alignCitationKeyToProfileOrder), and the BBT-managed row's position is left to BBT.
  // A manual DOM `insertBefore` reorder used to run here too, but it directly correlated
  // with keyboard focus loss while editing an adjacent field (e.g. "date") - confirmed via
  // Zotero Debug Output - so it has been removed rather than guarded.
  relabelCitationKeyRows(citationKeyRows, itemTypeKey);
}

function installFocusTrackerForView(view: LibraryView) {
  if (focusInHandlerByView.has(view)) {
    return;
  }

  const handler = (event: Event) => {
    const target = event.target as Element | null;
    const fieldKey =
      target?.getAttribute?.("fieldname") ||
      target?.closest?.("[fieldname]")?.getAttribute?.("fieldname");
    if (fieldKey) {
      lastFocusedFieldKeyByView.set(view, fieldKey);
    }
  };

  getViewRoot(view).addEventListener("focusin", handler, true);
  focusInHandlerByView.set(view, handler);
}

function uninstallFocusTrackerForView(view: LibraryView) {
  const handler = focusInHandlerByView.get(view);
  if (!handler) {
    return;
  }

  getViewRoot(view).removeEventListener("focusin", handler, true);
  focusInHandlerByView.delete(view);
  lastFocusedFieldKeyByView.delete(view);
}

function focusFieldEditor(infoBox: any, fieldKey: string) {
  const row = getFieldRowForKey(infoBox, fieldKey);
  const focusTarget = row?.querySelector?.(
    `editable-text[fieldname="${fieldKey}"]`,
  ) as (Element & { focus?: () => void }) | null;
  if (!focusTarget?.focus) {
    return false;
  }
  try {
    focusTarget.focus();
    return true;
  } catch (error) {
    Zotero.logError(error as Error);
    return false;
  }
}

// Fallback for native _restoreFieldFocus failing when a full row rebuild destroys the
// DOM node the browser was about to move focus to (e.g. mid-Tab-navigation), leaving
// focus stranded on the chrome window root instead of the next/edited field. Re-focus
// whatever field last held focus - the tracker already reflects native Tab's own
// target field, since `focusin` fires on it briefly before the rebuild tears it down.
function restoreFieldFocusIfLostToWindowRoot(view: LibraryView, infoBox: any) {
  const win = getViewWindow(view);
  if (getActiveLibraryView(win) !== view) return;
  const doc = win.document;
  const focusedNow = doc?.activeElement;
  const lostFocusToRoot = !!focusedNow && focusedNow === doc?.documentElement;
  if (!lostFocusToRoot) {
    return;
  }

  const fieldKey = lastFocusedFieldKeyByView.get(view);
  if (!fieldKey) {
    return;
  }

  focusFieldEditor(infoBox, fieldKey);
}

/**
 * Fields after which the creator rows may stand, last candidate first: the
 * fields of the rendered order that the compact view shows.
 */
export function getCreatorRowsAnchorCandidates(
  renderedOrder: readonly string[],
  compactFieldKeys: readonly string[],
  compactHiddenFieldKeys: readonly string[],
): string[] {
  const compact = new Set(compactFieldKeys);
  const hidden = new Set(compactHiddenFieldKeys);
  const candidates: string[] = [];
  for (const key of renderedOrder) {
    if (compact.has(key) && !hidden.has(key) && !candidates.includes(key)) {
      candidates.push(key);
    }
  }
  return candidates.reverse();
}

function findRenderedFieldRow(box: any, fieldKey: string): Element | null {
  const table = box?._infoTable;
  if (!table || typeof table.querySelector !== "function") return null;
  const label = table.querySelector(
    `.meta-label[fieldname="${fieldKey}"]`,
  ) as Element | null;
  const row = (label?.closest?.(".meta-row") as Element | null) || null;
  return row && row.parentNode === table ? row : null;
}

/**
 * Lets Zotero place the creator rows after the last rendered field of
 * candidateKeys instead of after the title. Zotero only reads the title
 * field to find that place, so this answers that one question differently
 * during a single render. Rows registered "after the creators" (e.g. the
 * decision type) stay after the title as before. Returns the undo step, or
 * null if the item box does not look as expected (Zotero's order remains).
 */
export function placeCreatorRowsAfterField(
  box: any,
  candidateKeys: readonly string[],
): (() => void) | null {
  try {
    const nativeGetTitleField = box?.getTitleField;
    const nativeRestoreCustomRows = box?.restoreCustomRowElements;
    if (
      typeof nativeGetTitleField !== "function" ||
      typeof nativeRestoreCustomRows !== "function" ||
      !candidateKeys.length
    ) {
      return null;
    }
    const ownTitle = Object.prototype.hasOwnProperty.call(box, "getTitleField");
    const ownRestore = Object.prototype.hasOwnProperty.call(
      box,
      "restoreCustomRowElements",
    );
    const previousTitle = box.getTitleField;
    const previousRestore = box.restoreCustomRowElements;
    let titleRow: Element | null = null;

    box.getTitleField = function (this: any, ...args: any[]) {
      const titleField = nativeGetTitleField.apply(this, args);
      try {
        const nativeRow =
          (titleField?.closest?.(".meta-row") as Element | null) || null;
        for (const key of candidateKeys) {
          const row = findRenderedFieldRow(this, key);
          if (!row) continue;
          if (row === nativeRow || !nativeRow) return titleField;
          const label = row.querySelector(".meta-label");
          if (!label) return titleField;
          titleRow = nativeRow;
          return label;
        }
      } catch (error) {
        titleRow = null;
        Zotero.logError?.(error as Error);
      }
      return titleField;
    };

    box.restoreCustomRowElements = function (this: any, ...args: any[]) {
      const table = this?._infoTable;
      if (!titleRow || !table || titleRow.parentNode !== table) {
        return nativeRestoreCustomRows.apply(this, args);
      }
      const afterCreators = this._firstRowBeforeCreators;
      this._firstRowBeforeCreators = titleRow.nextSibling;
      try {
        return nativeRestoreCustomRows.apply(this, args);
      } finally {
        this._firstRowBeforeCreators = afterCreators;
      }
    };

    return () => {
      if (ownTitle) box.getTitleField = previousTitle;
      else delete box.getTitleField;
      if (ownRestore) box.restoreCustomRowElements = previousRestore;
      else delete box.restoreCustomRowElements;
    };
  } catch (error) {
    Zotero.logError?.(error as Error);
    return null;
  }
}

/**
 * Field order, hidden fields and creator-row anchors for one item, as the
 * item box render guard applies them. Returns null when the profile does not
 * arrange this item type. Kept free of DOM access so tests can use it.
 */
export function computeItemBoxFieldLayout(
  item: Zotero.Item,
  itemTypeKey: string,
  hasBBTCitationKeyRow: boolean,
): {
  fieldOrder: string[];
  hiddenFields: string[];
  creatorAnchorFieldKeys: string[];
} | null {
  const labelConfig = getActiveLabelConfig();
  const layout = labelConfig.fieldLayoutByItemType?.[itemTypeKey];
  const itemTypeID = Number(item?.itemTypeID);
  if (!layout || !Number.isFinite(itemTypeID)) {
    return null;
  }

  const compactLayoutEnabled = isCompactFieldLayoutEnabled();
  const profileLabeledFieldKeys = getProfileLabeledFieldKeysForItemType(
    itemTypeKey,
    itemTypeID,
  );
  const nonEmptyFieldKeys = getNonEmptyFieldKeys(item);
  const compactVisibleFieldKeys = normalizeFieldList([
    ...profileLabeledFieldKeys,
    ...nonEmptyFieldKeys,
  ]);
  const compactHiddenFields = compactLayoutEnabled
    ? buildCompactHiddenFields(item, layout.hide || [], compactVisibleFieldKeys)
    : [];
  const hiddenFields = removeAlwaysVisibleFieldsFromHidden(
    compactHiddenFields,
    compactVisibleFieldKeys,
  );

  const preferredOrderRaw = compactLayoutEnabled
    ? normalizeFieldList(layout.order || [])
    : buildExpandedFieldOrder(item, layout.order || []);
  const preferredOrder = appendMissingFieldsToOrder(
    preferredOrderRaw,
    compactVisibleFieldKeys,
  );
  const nextFieldOrder = sanitizeFieldListForItemType(
    preferredOrder,
    itemTypeID,
    { allowUnknown: true },
  );
  // Use the profile order after the same clean-up as the field order, so a
  // listed field of another item type does not shift the citation key.
  const fieldOrder = alignCitationKeyToProfileOrder(
    nextFieldOrder,
    sanitizeFieldListForItemType(
      normalizeFieldList(layout.order || []),
      itemTypeID,
      { allowUnknown: true },
    ),
    hasBBTCitationKeyRow,
  );

  let creatorAnchorFieldKeys: string[] = [];
  if (
    labelConfig.creatorLayoutByItemType?.[itemTypeKey]?.position ===
    "afterFields"
  ) {
    creatorAnchorFieldKeys = getCreatorRowsAnchorCandidates(
      fieldOrder,
      normalizeFieldList([...(layout.order || []), ...compactVisibleFieldKeys]),
      removeAlwaysVisibleFieldsFromHidden(
        buildCompactHiddenFields(
          item,
          layout.hide || [],
          compactVisibleFieldKeys,
        ),
        compactVisibleFieldKeys,
      ),
    );
  }
  return { fieldOrder, hiddenFields, creatorAnchorFieldKeys };
}

function installItemBoxRenderGuardForView(view: LibraryView) {
  if (originalItemBoxStateByView.has(view)) {
    return;
  }

  const infoBox = getItemInfoBox(view);
  const originalRenderInternal = infoBox?._renderInternal;
  if (typeof originalRenderInternal !== "function") {
    return;
  }

  let active = true;
  const wrappedRenderInternal = function (this: any, ...args: any[]) {
    if (!active) {
      return originalRenderInternal.apply(this, args);
    }

    const currentItem = (this as any)?.item as Zotero.Item | undefined;
    const currentItemTypeID = Number(currentItem?.itemTypeID);
    let creatorAnchorFieldKeys: string[] = [];
    if (Number.isFinite(currentItemTypeID)) {
      const itemTypeKey = getItemTypeName(currentItemTypeID);
      const computed = currentItem
        ? computeItemBoxFieldLayout(
            currentItem,
            itemTypeKey,
            !!getBBTCitationKeyRow(infoBox),
          )
        : null;
      if (computed) {
        const alignedFieldOrder = computed.fieldOrder;
        const nextHiddenFields = computed.hiddenFields;

        // Only touch these when they actually change: reassigning on every native render
        // (even to an identical list) can make the item pane rebuild rows and drop focus.
        const currentFieldOrderBeforeUpdate = normalizeFieldList(
          (this as any)?._fieldOrder || [],
        );
        if (
          !areStringArraysEqual(
            currentFieldOrderBeforeUpdate,
            alignedFieldOrder,
          )
        ) {
          (this as any)._fieldOrder = alignedFieldOrder;
        }

        const currentHiddenFieldsBeforeUpdate = normalizeFieldList(
          (this as any)?._hiddenFields || [],
        );
        if (
          !areStringArraysEqual(
            currentHiddenFieldsBeforeUpdate,
            nextHiddenFields,
          )
        ) {
          (this as any)._hiddenFields = nextHiddenFields;
        }

        creatorAnchorFieldKeys = computed.creatorAnchorFieldKeys;
      } else {
        const currentFieldOrder = normalizeFieldList(
          (this as any)?._fieldOrder || [],
        );
        if (currentFieldOrder.length) {
          (this as any)._fieldOrder = [];
        }

        const currentHiddenFields = normalizeFieldList(
          (this as any)?._hiddenFields || [],
        );
        if (currentHiddenFields.length) {
          (this as any)._hiddenFields = [];
        }
      }
    }

    const restoreCreatorPlacement = creatorAnchorFieldKeys.length
      ? placeCreatorRowsAfterField(this, creatorAnchorFieldKeys)
      : null;
    let renderResult: unknown;
    const previousType = renderItemType;
    renderItemType = currentItem ? getItemTypeName(currentItem.itemTypeID) : "";
    try {
      renderResult = originalRenderInternal.apply(this, args);
    } finally {
      renderItemType = previousType;
      restoreCreatorPlacement?.();
    }
    restoreFieldFocusIfLostToWindowRoot(view, this);
    // Native _renderInternal always (re)creates rows from scratch, using native default
    // labels/tooltips and unconditionally visible creator rows - our relabeling/hiding
    // normally runs later via an async Notifier-triggered pass, which lets the native
    // defaults flash on screen for a frame first. Apply it synchronously, right here,
    // in the same tick as the rebuild, so there's nothing to flash.
    if (currentItem) {
      const itemTypeKeyForSync = getItemTypeName(currentItem.itemTypeID);
      if (itemTypeKeyForSync) {
        relabelItemPaneLabelsForView(view, currentItem, itemTypeKeyForSync);
      }
    }
    return renderResult;
  };
  infoBox._renderInternal = wrappedRenderInternal;
  originalItemBoxStateByView.set(view, {
    restore: () => {
      active = false;
      if (infoBox._renderInternal === wrappedRenderInternal) {
        infoBox._renderInternal = originalRenderInternal;
      }
      // An older MyZot version may have left its layout on the item box at startup.
      infoBox._fieldOrder = [];
      infoBox._hiddenFields = [];
    },
  });
}

function uninstallItemBoxRenderGuardForView(view: LibraryView) {
  const state = originalItemBoxStateByView.get(view);
  if (!state) {
    return;
  }

  state.restore();
  originalItemBoxStateByView.delete(view);
}

function isSpecialFieldKey(fieldKey: string) {
  return (
    fieldKey === "itemType" ||
    fieldKey === "dateAdded" ||
    fieldKey === "dateModified" ||
    fieldKey === "feed" ||
    fieldKey.startsWith("creator-")
  );
}

function isFieldKeyValidForItemType(
  fieldKey: string,
  itemTypeID: number,
  allowUnknown = true,
) {
  if (!fieldKey) {
    return false;
  }

  if (isSpecialFieldKey(fieldKey)) {
    return true;
  }

  let fieldID: number | false = false;
  try {
    fieldID = Zotero.ItemFields.getID(fieldKey) as number | false;
  } catch (_e) {
    // getID threw; fieldID remains false
  }

  // Keep unknown keys when explicitly allowed (for profile-driven virtual fields).
  if (!fieldID) {
    return allowUnknown;
  }

  try {
    return !!Zotero.ItemFields.isValidForType(fieldID, itemTypeID);
  } catch (_e) {
    return false;
  }
}

function sanitizeFieldListForItemType(
  fieldKeys: string[],
  itemTypeID: number,
  options?: { allowUnknown?: boolean },
) {
  const allowUnknown = options?.allowUnknown !== false;
  return fieldKeys.filter((fieldKey) =>
    isFieldKeyValidForItemType(fieldKey, itemTypeID, allowUnknown),
  );
}

function getProfileLabeledFieldKeysForItemType(
  itemTypeKey: string,
  itemTypeID: number,
) {
  const labelConfig = getActiveLabelConfig();
  const itemTypeFieldLabels = Object.keys(
    labelConfig.fieldLabelsByItemType[itemTypeKey] || {},
  );
  const globalFieldLabels = Object.keys(labelConfig.fieldLabelsGlobal || {});
  const mergedFieldLabels = normalizeFieldList([
    ...itemTypeFieldLabels,
    ...globalFieldLabels,
  ]);

  return sanitizeFieldListForItemType(mergedFieldLabels, itemTypeID, {
    allowUnknown: true,
  });
}

function appendMissingFieldsToOrder(
  fieldOrderRaw: unknown,
  missingFieldsRaw: unknown,
) {
  const fieldOrder = normalizeFieldList(fieldOrderRaw);
  const missingFields = normalizeFieldList(missingFieldsRaw);
  if (!missingFields.length) {
    return fieldOrder;
  }

  const seen = new Set(fieldOrder);
  for (const fieldKey of missingFields) {
    if (!fieldKey || seen.has(fieldKey)) {
      continue;
    }
    seen.add(fieldKey);
    fieldOrder.push(fieldKey);
  }

  return fieldOrder;
}

function removeAlwaysVisibleFieldsFromHidden(
  hiddenFieldsRaw: unknown,
  alwaysVisibleFieldsRaw: unknown,
) {
  const hiddenFields = normalizeFieldList(hiddenFieldsRaw);
  const alwaysVisibleFields = new Set(
    normalizeFieldList(alwaysVisibleFieldsRaw),
  );
  if (!alwaysVisibleFields.size) {
    return hiddenFields;
  }

  return hiddenFields.filter((fieldKey) => !alwaysVisibleFields.has(fieldKey));
}

function getItemTypeFieldKeys(itemTypeID: number) {
  const fieldIDs = ((Zotero.ItemFields as any).getItemTypeFields?.(
    itemTypeID,
  ) || []) as Array<string | number>;
  const result: string[] = [];
  const seen = new Set<string>();

  for (const fieldID of fieldIDs) {
    const fieldKey = getFieldName(fieldID);
    if (!fieldKey || seen.has(fieldKey)) {
      continue;
    }

    seen.add(fieldKey);
    result.push(fieldKey);
  }

  return result;
}

function getNonEmptyFieldKeys(item: Zotero.Item) {
  const result: string[] = [];
  for (const fieldKey of getItemTypeFieldKeys(item.itemTypeID)) {
    try {
      if (String(item.getField(fieldKey) ?? "").trim()) {
        result.push(fieldKey);
      }
    } catch (_e) {
      // Some Zotero fields are not readable on every item type.
    }
  }
  return result;
}

function buildCompactHiddenFields(
  item: Zotero.Item,
  configuredHideRaw: unknown,
  labeledFieldKeysRaw: unknown,
) {
  const configuredHide = normalizeFieldList(configuredHideRaw);
  if (configuredHide.length) {
    return sanitizeFieldListForItemType(configuredHide, item.itemTypeID, {
      allowUnknown: true,
    });
  }

  const labeledFieldKeys = sanitizeFieldListForItemType(
    normalizeFieldList(labeledFieldKeysRaw),
    item.itemTypeID,
    { allowUnknown: true },
  );
  const visibleKeys = new Set(labeledFieldKeys);

  const derivedHide = getItemTypeFieldKeys(item.itemTypeID).filter(
    (fieldKey) => !visibleKeys.has(fieldKey),
  );

  return sanitizeFieldListForItemType(derivedHide, item.itemTypeID, {
    allowUnknown: false,
  });
}

function getCurrentInfoBoxItem(view: LibraryView) {
  const infoBox = getItemInfoBox(view);
  const infoBoxItem = infoBox?.item as Zotero.Item | undefined;
  if (infoBoxItem && typeof infoBoxItem.itemTypeID === "number") {
    return infoBoxItem;
  }

  return getSelectedItemFromView(view);
}

function getCreatorTypeKeyFromWrapper(wrapper: Element) {
  const typeIDRaw = String(wrapper.getAttribute("typeid") || "").trim();
  if (!typeIDRaw) {
    return "";
  }

  const typeID = Number(typeIDRaw);
  if (!Number.isFinite(typeID)) {
    return "";
  }

  try {
    return String((Zotero.CreatorTypes as any).getName(typeID) || "").trim();
  } catch (_e) {
    return "";
  }
}

function getCreatorTypeKeyFromTypeID(typeIDRaw: string | number) {
  const typeID = Number(typeIDRaw);
  if (!Number.isFinite(typeID)) {
    return "";
  }

  try {
    return String((Zotero.CreatorTypes as any).getName(typeID) || "").trim();
  } catch (_e) {
    return "";
  }
}

function getBaseCreatorTypeLabel(typeIDRaw: string | number) {
  const typeID = Number(typeIDRaw);
  if (!Number.isFinite(typeID)) {
    return "";
  }

  try {
    return String(
      (Zotero.CreatorTypes as any).getLocalizedString(typeID) || "",
    ).trim();
  } catch (_e) {
    return "";
  }
}

function setCreatorRowHidden(wrapper: Element, hidden: boolean) {
  const row = wrapper.closest(".meta-row") as HTMLElement | null;
  if (!row) {
    return;
  }
  if (hidden && row.style.display !== "none") {
    row.style.display = "none";
  } else if (!hidden && row.style.display === "none") {
    row.style.display = "";
  }
}

function buildExpandedFieldOrder(item: Zotero.Item, preferredOrder: string[]) {
  const result = normalizeFieldList(preferredOrder);
  const seen = new Set(result);

  const itemTypeFieldIDs = ((Zotero.ItemFields as any).getItemTypeFields?.(
    item.itemTypeID,
  ) || []) as Array<string | number>;
  for (const fieldID of itemTypeFieldIDs) {
    const fieldKey = getFieldName(fieldID);
    if (!fieldKey || seen.has(fieldKey)) {
      continue;
    }
    seen.add(fieldKey);
    result.push(fieldKey);
  }

  const usedFieldNames = (item.getUsedFields?.(true) || []) as Array<
    string | number
  >;
  for (const fieldName of usedFieldNames) {
    const fieldKey = getFieldName(fieldName);
    if (!fieldKey || seen.has(fieldKey)) {
      continue;
    }
    seen.add(fieldKey);
    result.push(fieldKey);
  }

  return result;
}

function applyFieldLayoutToInfoBox(
  view: LibraryView,
  item: Zotero.Item,
  itemTypeKey: string,
) {
  const infoBox = getItemInfoBox(view);
  if (!infoBox) {
    return;
  }

  const labelConfig = getActiveLabelConfig();
  const layout = labelConfig.fieldLayoutByItemType?.[itemTypeKey];
  const compactLayoutEnabled = isCompactFieldLayoutEnabled();
  const profileLabeledFieldKeys = getProfileLabeledFieldKeysForItemType(
    itemTypeKey,
    item.itemTypeID,
  );
  const nonEmptyFieldKeys = getNonEmptyFieldKeys(item);
  const compactVisibleFieldKeys = normalizeFieldList([
    ...profileLabeledFieldKeys,
    ...nonEmptyFieldKeys,
  ]);
  const compactHiddenFields =
    compactLayoutEnabled && layout
      ? buildCompactHiddenFields(
          item,
          layout.hide || [],
          compactVisibleFieldKeys,
        )
      : [];
  const nextHiddenFields = removeAlwaysVisibleFieldsFromHidden(
    compactHiddenFields,
    compactVisibleFieldKeys,
  );
  const nextFieldOrderRaw = compactLayoutEnabled
    ? normalizeFieldList(layout?.order || [])
    : layout
      ? buildExpandedFieldOrder(item, layout.order || [])
      : [];
  const nextFieldOrder = layout
    ? appendMissingFieldsToOrder(nextFieldOrderRaw, compactVisibleFieldKeys)
    : [];

  const sanitizedHiddenFields = sanitizeFieldListForItemType(
    nextHiddenFields,
    item.itemTypeID,
  );
  const sanitizedFieldOrder = sanitizeFieldListForItemType(
    nextFieldOrder,
    item.itemTypeID,
  );
  const alignedFieldOrder = alignCitationKeyToProfileOrder(
    sanitizedFieldOrder,
    sanitizeFieldListForItemType(
      normalizeFieldList(layout?.order || []),
      item.itemTypeID,
    ),
    !!getBBTCitationKeyRow(infoBox),
  );

  const currentHiddenFields = normalizeFieldList(
    (infoBox as any)._hiddenFields || [],
  );
  const currentFieldOrder = normalizeFieldList(
    (infoBox as any)._fieldOrder || [],
  );

  const hiddenChanged = !areStringArraysEqual(
    currentHiddenFields,
    sanitizedHiddenFields,
  );
  const orderChanged = !areStringArraysEqual(
    currentFieldOrder,
    alignedFieldOrder,
  );

  if (!hiddenChanged && !orderChanged) {
    return;
  }

  infoBox.hiddenFields = sanitizedHiddenFields;
  infoBox.fieldOrder = alignedFieldOrder;
  if (typeof infoBox._forceRenderAll === "function") {
    infoBox._forceRenderAll();
  }
}

function relabelItemPaneForView(view: LibraryView) {
  if (!getViewRoot(view)) {
    return;
  }

  const item = getCurrentInfoBoxItem(view);
  if (!item) {
    return;
  }

  const itemTypeKey = getItemTypeName(item.itemTypeID);
  if (!itemTypeKey) {
    return;
  }

  applyFieldLayoutToInfoBox(view, item, itemTypeKey);
  relabelItemPaneLabelsForView(view, item, itemTypeKey);
}

function resolveLinkedParentForChild(
  item: Zotero.Item,
  expectedParentTypeID: number,
): Zotero.Item | null {
  if (typeof item?.getField !== "function") {
    return null;
  }

  const parentURIs = getParentURIsFromItem(item);
  if (parentURIs.length !== 1) {
    return null;
  }

  const keyMatch = parentURIs[0].match(/\/items\/([A-Z0-9]{8})\/?$/i);
  if (!keyMatch || typeof item.libraryID !== "number") {
    return null;
  }

  try {
    const parent = Zotero.Items?.getByLibraryAndKey?.(
      item.libraryID,
      keyMatch[1].toUpperCase(),
    ) as Zotero.Item | false | null | undefined;
    if (
      !parent ||
      parent.deleted ||
      parent.id === item.id ||
      parent.libraryID !== item.libraryID ||
      parent.itemTypeID !== expectedParentTypeID
    ) {
      return null;
    }
    return parent;
  } catch (error) {
    Zotero.logError(error as Error);
    return null;
  }
}

function getLockedFieldKindsForItem(
  item: Zotero.Item,
): Map<string, LockedFieldKind> {
  const locked = new Map<string, LockedFieldKind>();
  if (
    typeof getRelationRuleForChildItem !== "function" ||
    typeof getParentTypeIDForChildItem !== "function"
  ) {
    return locked;
  }

  const rule = getRelationRuleForChildItem(item);
  if (!rule) {
    return locked;
  }

  const expectedParentTypeID = getParentTypeIDForChildItem(item);
  if (expectedParentTypeID === null) {
    return locked;
  }

  const parent = resolveLinkedParentForChild(item, expectedParentTypeID);
  if (!parent) {
    return locked;
  }

  for (const mapping of rule.mirroredFields) {
    if (mapping.childField) {
      locked.set(mapping.childField, "inherited");
    }
  }

  if (rule.deriveChildTitleFromParentShortTitle) {
    locked.set("title", "derived");
  }

  return locked;
}

function combineHelpText(base: string, extra: string) {
  const trimmedBase = String(base || "").trim();
  const trimmedExtra = String(extra || "").trim();
  if (!trimmedBase) {
    return trimmedExtra;
  }
  if (!trimmedExtra || trimmedBase.includes(trimmedExtra)) {
    return trimmedBase;
  }
  return `${trimmedBase}\n${trimmedExtra}`;
}

function getLockedFieldIconMarginTop(doc: Document, wrapper: Element) {
  const density =
    wrapper.closest?.("[zoteroUIDensity]")?.getAttribute?.("zoteroUIDensity") ||
    doc?.documentElement?.getAttribute?.("zoteroUIDensity") ||
    "";
  // Zotero sets `.meta-label > label { margin-top: 2px }` (3px in comfortable density)
  // with `:root { line-height: 1.3333333333 }`. Centering the 12px icon on line 1 gives
  // `labelMarginTop + (1.3333em - 12px) / 2 = 0.667em - 4px` (or `- 3px` for comfortable).
  return density === "comfortable"
    ? "calc(0.667em - 3px)"
    : "calc(0.667em - 4px)";
}

function createLockedFieldIcon(doc: Document): Element | null {
  if (typeof doc?.createElementNS !== "function") {
    return null;
  }

  try {
    const svg = doc.createElementNS(SVG_NS, "svg") as Element | null;
    const titleEl = doc.createElementNS(SVG_NS, "title") as Element | null;
    const shackle = doc.createElementNS(SVG_NS, "path") as Element | null;
    const body = doc.createElementNS(SVG_NS, "rect") as Element | null;
    if (!svg || !titleEl || !shackle || !body) {
      return null;
    }

    svg.setAttribute(MYZOT_LOCK_ICON_ATTR, "true");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "12");
    svg.setAttribute("height", "12");
    svg.setAttribute("role", "img");
    svg.setAttribute("focusable", "false");

    const style = (svg as unknown as { style?: CSSStyleDeclaration }).style;
    if (style) {
      style.display = "block";
      style.flex = "0 0 auto";
      style.alignSelf = "flex-start";
      style.width = "12px";
      style.height = "12px";
      style.marginInlineStart = "4px";
      style.opacity = "0.65";
    }

    shackle.setAttribute("d", "M5 7V5a3 3 0 0 1 6 0v2");
    shackle.setAttribute("fill", "none");
    shackle.setAttribute("stroke", "currentColor");
    shackle.setAttribute("stroke-width", "1.5");
    shackle.setAttribute("stroke-linecap", "round");
    shackle.setAttribute("stroke-linejoin", "round");

    body.setAttribute("x", "3.5");
    body.setAttribute("y", "7");
    body.setAttribute("width", "9");
    body.setAttribute("height", "6.5");
    body.setAttribute("rx", "1.5");
    body.setAttribute("fill", "none");
    body.setAttribute("stroke", "currentColor");
    body.setAttribute("stroke-width", "1.5");

    svg.appendChild?.(titleEl);
    svg.appendChild?.(shackle);
    svg.appendChild?.(body);
    return svg;
  } catch (_error) {
    return null;
  }
}

function syncLockedFieldIcon(
  doc: Document,
  wrapper: Element,
  lockKind: LockedFieldKind | null,
  lockHelpText: string,
) {
  const existing = wrapper.querySelector?.(
    `[${MYZOT_LOCK_ICON_ATTR}="true"]`,
  ) as Element | null;

  if (!lockKind) {
    existing?.remove?.();
    return;
  }

  let icon = existing;
  if (!icon) {
    icon = createLockedFieldIcon(doc);
    if (!icon) {
      return;
    }
    wrapper.appendChild?.(icon);
  }

  const iconStyle = (icon as unknown as { style?: CSSStyleDeclaration }).style;
  const expectedMarginTop = getLockedFieldIconMarginTop(doc, wrapper);
  if (iconStyle && iconStyle.marginTop !== expectedMarginTop) {
    iconStyle.marginTop = expectedMarginTop;
  }

  if (lockHelpText) {
    const titleEl = icon.querySelector?.("title") as Element | null;
    if (titleEl && titleEl.textContent !== lockHelpText) {
      titleEl.textContent = lockHelpText;
    }
    if (icon.getAttribute?.("title") !== lockHelpText) {
      icon.setAttribute?.("title", lockHelpText);
    }
    if (icon.getAttribute?.("aria-label") !== lockHelpText) {
      icon.setAttribute?.("aria-label", lockHelpText);
    }
    if (icon.getAttribute?.("dynamic-tooltiptext") !== lockHelpText) {
      icon.setAttribute?.("dynamic-tooltiptext", lockHelpText);
    }
    if (icon.getAttribute?.("tooltip") !== "dynamic-tooltip") {
      icon.setAttribute?.("tooltip", "dynamic-tooltip");
    }
  }
}

function unlockOwnFieldReadOnly(valueNode: any) {
  if (!valueNode) {
    return;
  }
  if (valueNode.getAttribute?.(MYZOT_LOCKED_ATTR) !== "true") {
    return;
  }
  valueNode.removeAttribute?.(MYZOT_LOCKED_ATTR);
  valueNode.removeAttribute?.("readonly");
  try {
    valueNode.readOnly = false;
  } catch (_error) {
    // Ignore if readOnly is getter-only in a mock or custom element.
  }
}

function syncLockedFieldReadOnly(
  valueNode: any,
  lockKind: LockedFieldKind | null,
) {
  if (!valueNode) {
    return;
  }

  if (!lockKind) {
    unlockOwnFieldReadOnly(valueNode);
    return;
  }

  const ownedByMyZot = valueNode.getAttribute?.(MYZOT_LOCKED_ATTR) === "true";
  const alreadyReadOnly =
    valueNode.readOnly === true || !!valueNode.hasAttribute?.("readonly");

  // Never claim ownership of a read-only state that Zotero itself set
  // (e.g. read-only group library), so teardown will never lift it.
  if (!ownedByMyZot && alreadyReadOnly) {
    return;
  }

  if (!ownedByMyZot) {
    valueNode.setAttribute?.(MYZOT_LOCKED_ATTR, "true");
  }
  if (!valueNode.hasAttribute?.("readonly")) {
    valueNode.setAttribute?.("readonly", "");
  }
  if (valueNode.readOnly !== true) {
    try {
      valueNode.readOnly = true;
    } catch (_error) {
      // Ignore if readOnly is getter-only in a mock or custom element.
    }
  }
}

function clearLockedFieldIndicatorsForView(view: LibraryView) {
  const doc = getViewRoot(view);
  if (!doc || typeof doc.querySelectorAll !== "function") {
    return;
  }

  const icons = doc.querySelectorAll(
    `#zotero-editpane-info-box [${MYZOT_LOCK_ICON_ATTR}="true"]`,
  );
  for (const icon of Array.from(icons || [])) {
    (icon as Element).remove?.();
  }

  const lockedEditors = doc.querySelectorAll(
    `#zotero-editpane-info-box editable-text[${MYZOT_LOCKED_ATTR}="true"]`,
  );
  for (const editor of Array.from(lockedEditors || [])) {
    unlockOwnFieldReadOnly(editor);
  }
}

function relabelItemPaneLabelsForView(
  view: LibraryView,
  item: Zotero.Item,
  itemTypeKey: string,
) {
  enforceCitationKeyRowPosition(view, itemTypeKey);
  const activeConfig = getActiveLabelConfig();
  const lockedFieldKinds = getLockedFieldKindsForItem(item);

  const labelNodes = getViewRoot(view).querySelectorAll(
    "#zotero-editpane-info-box .meta-label[fieldname]",
  );

  for (const wrapper of Array.from(labelNodes)) {
    const fieldKey = String(
      (wrapper as Element).getAttribute("fieldname") || "",
    ).trim();
    if (!fieldKey || fieldKey === "itemType") {
      continue;
    }

    const labelNode = (wrapper as Element).querySelector(
      "label.key",
    ) as HTMLLabelElement | null;
    if (!labelNode) {
      continue;
    }

    if (fieldKey.startsWith("creator-")) {
      const creatorTypeKey = getCreatorTypeKeyFromWrapper(wrapper as Element);

      // Creator rows are never hidden; an older MyZot version may have hidden
      // them, so make them visible again.
      setCreatorRowHidden(wrapper as Element, false);

      const creatorEffectiveLabel = resolveCreatorTypeLabel({
        itemTypeKey,
        creatorTypeKey,
        fallbackLabel: String(labelNode.textContent || ""),
      }).effectiveLabel;
      if (
        creatorEffectiveLabel &&
        labelNode.textContent !== creatorEffectiveLabel
      ) {
        labelNode.textContent = creatorEffectiveLabel;
      }

      const creatorHelpText = fieldKey.endsWith("-typeID")
        ? String(activeConfig.creatorRoleTypeTooltip || "").trim() ||
          DEFAULT_CREATOR_TYPE_TOOLTIP_TEXT
        : "";

      if (creatorHelpText) {
        if (labelNode.getAttribute("title") !== creatorHelpText) {
          labelNode.setAttribute("title", creatorHelpText);
        }
        if (labelNode.getAttribute("dynamic-tooltiptext") !== creatorHelpText) {
          labelNode.setAttribute("dynamic-tooltiptext", creatorHelpText);
        }
        if (labelNode.getAttribute("tooltip") !== "dynamic-tooltip") {
          labelNode.setAttribute("tooltip", "dynamic-tooltip");
        }

        if ((wrapper as Element).getAttribute("title") !== creatorHelpText) {
          (wrapper as Element).setAttribute("title", creatorHelpText);
        }
        if (
          (wrapper as Element).getAttribute("dynamic-tooltiptext") !==
          creatorHelpText
        ) {
          (wrapper as Element).setAttribute(
            "dynamic-tooltiptext",
            creatorHelpText,
          );
        }
        if (
          (wrapper as Element).getAttribute("tooltip") !== "dynamic-tooltip"
        ) {
          (wrapper as Element).setAttribute("tooltip", "dynamic-tooltip");
        }
      } else {
        if (labelNode.hasAttribute("title")) {
          labelNode.removeAttribute("title");
        }
        if (labelNode.hasAttribute("dynamic-tooltiptext")) {
          labelNode.removeAttribute("dynamic-tooltiptext");
        }
        if (labelNode.getAttribute("tooltip") === "dynamic-tooltip") {
          labelNode.removeAttribute("tooltip");
        }

        if ((wrapper as Element).hasAttribute("title")) {
          (wrapper as Element).removeAttribute("title");
        }
        if ((wrapper as Element).hasAttribute("dynamic-tooltiptext")) {
          (wrapper as Element).removeAttribute("dynamic-tooltiptext");
        }
        if (
          (wrapper as Element).getAttribute("tooltip") === "dynamic-tooltip"
        ) {
          (wrapper as Element).removeAttribute("tooltip");
        }
      }

      continue;
    }

    const fallbackLabel = getBaseFieldLabel(fieldKey);
    const resolved = resolveFieldLabel({
      itemType: itemTypeKey,
      field: fieldKey,
      fallbackLabel,
    });

    if (
      resolved.effectiveLabel &&
      labelNode.textContent !== resolved.effectiveLabel
    ) {
      labelNode.textContent = resolved.effectiveLabel;
    }

    const lockKind = lockedFieldKinds.get(fieldKey) || null;
    const profileHelpText = resolveFieldHelpText({
      itemType: itemTypeKey,
      field: fieldKey,
    });
    const lockHelpText =
      lockKind === "derived"
        ? getString("field-derived-help")
        : lockKind === "inherited"
          ? getString("field-locked-help")
          : "";
    const helpText = combineHelpText(profileHelpText, lockHelpText);
    const valueNode = ((wrapper as Element).nextElementSibling?.querySelector(
      "editable-text[fieldname]",
    ) || null) as any;

    syncLockedFieldIcon(
      getViewWindow(view).document,
      wrapper as Element,
      lockKind,
      lockHelpText,
    );
    syncLockedFieldReadOnly(valueNode, lockKind);

    if (helpText) {
      if (labelNode.getAttribute("title") !== helpText) {
        labelNode.setAttribute("title", helpText);
      }
      if (labelNode.getAttribute("dynamic-tooltiptext") !== helpText) {
        labelNode.setAttribute("dynamic-tooltiptext", helpText);
      }
      if (labelNode.getAttribute("tooltip") !== "dynamic-tooltip") {
        labelNode.setAttribute("tooltip", "dynamic-tooltip");
      }

      if ((wrapper as Element).getAttribute("title") !== helpText) {
        (wrapper as Element).setAttribute("title", helpText);
      }
      if (
        (wrapper as Element).getAttribute("dynamic-tooltiptext") !== helpText
      ) {
        (wrapper as Element).setAttribute("dynamic-tooltiptext", helpText);
      }
      if ((wrapper as Element).getAttribute("tooltip") !== "dynamic-tooltip") {
        (wrapper as Element).setAttribute("tooltip", "dynamic-tooltip");
      }

      if (valueNode) {
        if (valueNode.getAttribute("dynamic-tooltiptext") !== helpText) {
          valueNode.setAttribute("dynamic-tooltiptext", helpText);
        }
        if (valueNode.getAttribute("tooltip") !== "dynamic-tooltip") {
          valueNode.setAttribute("tooltip", "dynamic-tooltip");
        }
        if (valueNode.tooltipText !== helpText) {
          valueNode.tooltipText = helpText;
        }
      }
    } else {
      if (labelNode.hasAttribute("title")) {
        labelNode.removeAttribute("title");
      }
      if (labelNode.hasAttribute("dynamic-tooltiptext")) {
        labelNode.removeAttribute("dynamic-tooltiptext");
      }
      if (labelNode.getAttribute("tooltip") === "dynamic-tooltip") {
        labelNode.removeAttribute("tooltip");
      }

      if ((wrapper as Element).hasAttribute("title")) {
        (wrapper as Element).removeAttribute("title");
      }
      if ((wrapper as Element).hasAttribute("dynamic-tooltiptext")) {
        (wrapper as Element).removeAttribute("dynamic-tooltiptext");
      }
      if ((wrapper as Element).getAttribute("tooltip") === "dynamic-tooltip") {
        (wrapper as Element).removeAttribute("tooltip");
      }

      if (valueNode) {
        if (valueNode.hasAttribute("dynamic-tooltiptext")) {
          valueNode.removeAttribute("dynamic-tooltiptext");
        }
        if (valueNode.getAttribute("tooltip") === "dynamic-tooltip") {
          valueNode.removeAttribute("tooltip");
        }
        if (valueNode.tooltipText) {
          valueNode.tooltipText = "";
        }
      }
    }
  }

  const creatorMenuItems = getViewRoot(view).querySelectorAll(
    "#creator-type-menu menuitem[typeid]",
  );
  for (const itemNode of Array.from(creatorMenuItems)) {
    const menuItem = itemNode as Element;
    const typeIDRaw = String(menuItem.getAttribute("typeid") || "").trim();
    if (!typeIDRaw) {
      continue;
    }

    const creatorTypeKey = getCreatorTypeKeyFromTypeID(typeIDRaw);
    const fallbackLabel = getBaseCreatorTypeLabel(typeIDRaw);
    const effectiveLabel = resolveCreatorTypeLabel({
      itemTypeKey,
      creatorTypeKey,
      fallbackLabel,
    }).effectiveLabel;
    if (!effectiveLabel) {
      continue;
    }

    if (menuItem.getAttribute("label") !== effectiveLabel) {
      menuItem.setAttribute("label", effectiveLabel);
    }
  }

  applyItemTypeDropdownLabelsAndHelpForView(view, item.itemTypeID);
  applyNewItemTypeMenuLabelsAndHelpForView(view);

  const itemTypeValue = getViewRoot(view).querySelector(
    "#zotero-editpane-info-box #itembox-field-value-itemType",
  ) as any;
  if (itemTypeValue) {
    const fallbackItemTypeLabel = getBaseItemTypeLabel(item.itemTypeID);
    const resolvedItemType = resolveItemTypeLabel(
      itemTypeKey,
      fallbackItemTypeLabel,
    );
    const itemTypeHelpText = resolveItemTypeHelpText(itemTypeKey);

    if (typeof itemTypeValue.value === "string") {
      itemTypeValue.value = resolvedItemType.effectiveLabel;
    }

    if (typeof itemTypeValue.tooltipText === "string") {
      itemTypeValue.tooltipText = itemTypeHelpText || "";
    }
    if (itemTypeHelpText) {
      if (
        itemTypeValue.getAttribute("dynamic-tooltiptext") !== itemTypeHelpText
      ) {
        itemTypeValue.setAttribute("dynamic-tooltiptext", itemTypeHelpText);
      }
      if (itemTypeValue.getAttribute("tooltip") !== "dynamic-tooltip") {
        itemTypeValue.setAttribute("tooltip", "dynamic-tooltip");
      }
    } else {
      if (itemTypeValue.hasAttribute("dynamic-tooltiptext")) {
        itemTypeValue.removeAttribute("dynamic-tooltiptext");
      }
      if (itemTypeValue.getAttribute("tooltip") === "dynamic-tooltip") {
        itemTypeValue.removeAttribute("tooltip");
      }
    }
  }
}

function clearRefreshTimer(view: LibraryView) {
  const previousTimer = refreshTimerByView.get(view);
  if (previousTimer !== undefined) {
    getViewWindow(view).clearTimeout(previousTimer);
    refreshTimerByView.delete(view);
  }
}

function scheduleViewRefresh(view: LibraryView) {
  if (!observerByView.has(view) || !isViewLive(view)) return;
  clearRefreshTimer(view);

  const timerID = getViewWindow(view).setTimeout(() => {
    refreshTimerByView.delete(view);
    if (!observerByView.has(view) || !isViewLive(view)) return;
    installItemBoxRenderGuardForView(view);

    // Our own DOM edits (row reorder, hidden fields, creator visibility) would otherwise
    // retrigger the MutationObserver below and cause repeated back-to-back re-renders.
    const observer = observerByView.get(view);
    observer?.disconnect();
    try {
      relabelItemPaneForView(view);
    } finally {
      if (
        observer &&
        observerByView.get(view) === observer &&
        isViewLive(view)
      ) {
        const doc = getViewRoot(view);
        const itemPaneRoot =
          getViewElement(view, "zotero-item-pane") ||
          doc?.querySelector?.("item-pane") ||
          doc;
        if (itemPaneRoot) {
          observer.observe(itemPaneRoot, { childList: true, subtree: true });
        }
      }
    }
  }, 0);

  refreshTimerByView.set(view, timerID);
}

export function refreshLabelOverlayAllWindows() {
  forEachLibraryView(scheduleViewRefresh);
}

function registerOverlayNotifier() {
  if (overlayNotifierID) {
    return;
  }

  const observer = {
    notify: async (
      _event: string,
      _type: string,
      _ids: number[] | string[],
      _extraData: { [key: string]: any },
    ) => {
      forEachLibraryView((view) => {
        // A modify event for an item other than the one currently shown would still
        // refresh (and reposition rows in) the visible pane for no reason - e.g. syncing a
        // linked child item via parent-uri while editing the parent shouldn't touch it.
        if (_type === "item") {
          const displayedItem = getCurrentInfoBoxItem(view);
          const displayedItemID = displayedItem?.id;
          const isRelevant =
            typeof displayedItemID === "number" &&
            _ids.some((id) => Number(id) === displayedItemID);
          if (!isRelevant) {
            return;
          }
        }

        scheduleViewRefresh(view);
      });
    },
  };

  overlayNotifierID = Zotero.Notifier.registerObserver(
    observer,
    ["item", "tab"],
    "lexzot-label-overlay",
  );
}

function unregisterOverlayNotifier() {
  if (!overlayNotifierID) {
    return;
  }

  Zotero.Notifier.unregisterObserver(overlayNotifierID);
  overlayNotifierID = null;
}

function patchItemTypeLocalizedStrings() {
  if (restoreItemTypeLocalizedString) {
    return;
  }

  const itemTypes = Zotero.ItemTypes as any;
  const original = itemTypes.getLocalizedString;
  if (typeof original !== "function") {
    return;
  }

  let active = true;
  originalItemTypeLocalizedString = original;
  const override = function (this: unknown, itemType: string | number) {
    if (!active) {
      return original.call(this, itemType);
    }
    const fallbackLabel = getBaseItemTypeLabel(itemType);
    return resolveItemTypeLabel(itemType, fallbackLabel).effectiveLabel;
  };
  itemTypes.getLocalizedString = override;
  restoreItemTypeLocalizedString = () => {
    active = false;
    if (itemTypes.getLocalizedString === override) {
      itemTypes.getLocalizedString = original;
    }
    originalItemTypeLocalizedString = null;
  };
}

function patchFieldLocalizedStrings() {
  if (restoreFieldLocalizedString) {
    return;
  }

  const itemFields = Zotero.ItemFields as any;
  const original = itemFields.getLocalizedString;
  if (typeof original !== "function") {
    return;
  }

  let active = true;
  originalFieldLocalizedString = original;
  const override = function (this: unknown, field: string | number) {
    if (!active) {
      return original.call(this, field);
    }
    const fallbackLabel = getBaseFieldLabel(field);
    // Outside a box render there is no reliable owning view.
    return resolveFieldLabel({
      field,
      itemType: renderItemType || undefined,
      fallbackLabel,
    }).effectiveLabel;
  };
  itemFields.getLocalizedString = override;
  restoreFieldLocalizedString = () => {
    active = false;
    if (itemFields.getLocalizedString === override) {
      itemFields.getLocalizedString = original;
    }
    originalFieldLocalizedString = null;
  };
}

function restorePatchedLocalizedStrings() {
  restoreItemTypeLocalizedString?.();
  restoreItemTypeLocalizedString = null;

  restoreFieldLocalizedString?.();
  restoreFieldLocalizedString = null;
}

export function registerLabelOverlayForView(view: LibraryView) {
  if (!isViewLive(view)) return;
  installItemBoxRenderGuardForView(view);
  installFocusTrackerForView(view);

  if (observerByView.has(view)) {
    scheduleViewRefresh(view);
    return;
  }

  const doc = getViewRoot(view);
  const itemPaneRoot =
    getViewElement(view, "zotero-item-pane") ||
    doc.querySelector("item-pane") ||
    doc;

  if (!itemPaneRoot) {
    return;
  }

  const observer = new (getViewWindow(view).MutationObserver)(
    (mutations: MutationRecord[]) => {
      if (!isViewLive(view) || !observerByView.has(view)) return;
      // BBT (and other ItemPaneManager consumers) add/update their own custom row outside
      // of our patched _renderInternal, using their own short default label - if we only
      // relabeled via the debounced setTimeout(0) pass below, the browser paints BBT's
      // label first and ours a frame later, visible as a flash/layout shift. MutationObserver
      // callbacks run as a microtask (before paint), so relabeling here - synchronously,
      // not via another macrotask - catches it in the same frame as the row being added.
      const item = getCurrentInfoBoxItem(view);
      if (item) {
        const itemTypeKey = getItemTypeName(item.itemTypeID);
        if (itemTypeKey) {
          relabelItemPaneLabelsForView(view, item, itemTypeKey);
        }
      }
      scheduleViewRefresh(view);
    },
  );

  observer.observe(itemPaneRoot, {
    childList: true,
    subtree: true,
  });

  observerByView.set(view, observer);

  const popupShowingHandler = (event: Event) => {
    const popup = event.target as Element | null;
    if (!popup) {
      return;
    }

    const parentID = String(
      (popup.parentElement as Element | null)?.id || "",
    ).trim();
    if (!parentID) {
      return;
    }

    if (popup.parentElement === getViewElement(view, "zotero-tb-add")) {
      applyNewItemTypeMenuLabelsAndHelpForView(view);
      return;
    }

    if (parentID === "item-type-menu") {
      const selectedItem = getSelectedItemFromView(view);
      if (!selectedItem) {
        return;
      }
      applyItemTypeDropdownLabelsAndHelpForView(view, selectedItem.itemTypeID);
    }
  };
  doc.addEventListener("popupshowing", popupShowingHandler);
  popupShowingHandlerByView.set(view, popupShowingHandler);

  const itemTypeCommandHandler = (event: Event) => {
    const target = event.target as Element | null;
    const targetID = String((target as any)?.id || "").trim();
    if (targetID !== "item-type-menu") {
      return;
    }

    // Item type switches can finish after the command event; refresh twice to
    // ensure we apply layout against the final item type state.
    scheduleViewRefresh(view);
    const win = getViewWindow(view);
    for (const id of delayedRefresh.get(view) ?? []) win.clearTimeout(id);
    delayedRefresh.set(
      view,
      [120, 300].map((delay) =>
        win.setTimeout(() => scheduleViewRefresh(view), delay),
      ),
    );
  };
  doc.addEventListener("command", itemTypeCommandHandler);
  itemTypeCommandHandlerByView.set(view, itemTypeCommandHandler);

  scheduleViewRefresh(view);
}

export function unregisterLabelOverlayForView(view: LibraryView) {
  for (const id of delayedRefresh.get(view) ?? [])
    getViewWindow(view).clearTimeout(id);
  delayedRefresh.delete(view);
  const observer = observerByView.get(view);
  if (observer) {
    observer.disconnect();
    observerByView.delete(view);
  }

  clearRefreshTimer(view);

  const popupShowingHandler = popupShowingHandlerByView.get(view);
  if (popupShowingHandler) {
    getViewRoot(view).removeEventListener("popupshowing", popupShowingHandler);
    popupShowingHandlerByView.delete(view);
  }

  const itemTypeCommandHandler = itemTypeCommandHandlerByView.get(view);
  if (itemTypeCommandHandler) {
    getViewRoot(view).removeEventListener("command", itemTypeCommandHandler);
    itemTypeCommandHandlerByView.delete(view);
  }

  clearLockedFieldIndicatorsForView(view);
  uninstallItemBoxRenderGuardForView(view);
  uninstallFocusTrackerForView(view);
}

export function registerLabelOverlayForWindow(win: Window) {
  getLibraryViews(win).forEach(registerLabelOverlayForView);
}

export function unregisterLabelOverlayForWindow(win: Window) {
  getLibraryViews(win).forEach(unregisterLabelOverlayForView);
}

export function scheduleLabelOverlayRefresh(win: Window) {
  getLibraryViews(win).forEach(scheduleViewRefresh);
}

export function installLabelOverlay(attachExisting = true) {
  if (overlayInstalled) {
    return false;
  }

  patchItemTypeLocalizedStrings();
  patchFieldLocalizedStrings();
  registerOverlayNotifier();
  overlayInstalled = true;

  if (attachExisting) forEachLibraryView(registerLabelOverlayForView);

  return true;
}

export function uninstallLabelOverlay() {
  if (!overlayInstalled) {
    return false;
  }

  forEachLibraryView(unregisterLabelOverlayForView);

  unregisterOverlayNotifier();
  restorePatchedLocalizedStrings();
  overlayInstalled = false;

  forEachLibraryView((view) => {
    const infoBox = getItemInfoBox(view);
    if (infoBox?.item && typeof infoBox._forceRenderAll === "function") {
      void Promise.resolve(infoBox._forceRenderAll()).catch((error) => {
        Zotero.logError(error as Error);
      });
    }
  });
  return true;
}

/** Note for the field overview if the creator rows stand after the fields. */
export function getCreatorRowsPreviewNote(itemTypeKey: string) {
  const config = getActiveLabelConfig();
  if (
    !config.fieldLayoutByItemType?.[itemTypeKey] ||
    config.creatorLayoutByItemType?.[itemTypeKey]?.position !== "afterFields"
  ) {
    return "";
  }
  return getString("creator-rows-after-fields");
}

export function getBaseFieldLabelForPreview(field: string | number) {
  return getBaseFieldLabel(getFieldName(field) || field);
}

export function getBaseItemTypeLabelForPreview(itemType: string | number) {
  return getBaseItemTypeLabel(getItemTypeName(itemType) || itemType);
}
