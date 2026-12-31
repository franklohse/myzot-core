import {
  getLibraryViews,
  getViewElement,
  getViewWindow,
  isViewLive,
  type LibraryView,
} from "../utils/libraryViews";

let restoreFieldDetection: (() => void) | null = null;
let installed = false;
let fieldAutocompleteFactory: any = null;
let searchGeneration = 0;
type ViewAutoCompleteState = {
  /** Window of the view; owns the retry timer and the MutationObserver. */
  win: Window;
  observer: MutationObserver | null;
  retryTimer: number | null;
  attempts: number;
  infoBox: Element | null;
  fields: Map<Element, { previous: string | null; applied: string }>;
};
// Keyed by library view: Zotero 11 has one per library tab and window, each
// with its own item pane; Zotero 10 one per window (utils/libraryViews.ts).
const viewStates = new Map<LibraryView, ViewAutoCompleteState>();
const fieldAutocompleteClassID = Components.ID(
  "{5d9b3e11-8a4f-4c72-b6d0-2e91f7a43c58}",
);
const fieldAutocompleteContractID =
  "@mozilla.org/autocomplete/search;1?name=zot-rules-fields";

function getFieldName(field: string | number): string {
  if (typeof field === "number") {
    try {
      return Zotero.ItemFields.getName(field) || "";
    } catch (_e) {
      return "";
    }
  }
  return String(field || "");
}

function installFieldAutocompleteSearch() {
  const registrar = (Components as any).manager.QueryInterface(
    (Components as any).interfaces.nsIComponentRegistrar,
  );
  if (registrar.isCIDRegistered(fieldAutocompleteClassID)) return;

  const search = {
    async startSearch(
      searchString: string,
      paramsJSON: string,
      _previous: any,
      listener: any,
    ) {
      const generation = ++searchGeneration;
      const params = JSON.parse(paramsJSON || "{}");
      const result = (Components as any).classes[
        "@mozilla.org/autocomplete/simple-result;1"
      ].createInstance(
        (Components as any).interfaces.nsIAutoCompleteSimpleResult,
      );
      result.setSearchString(searchString);
      const fieldIDs =
        params.fieldName === "reporter"
          ? [
              Zotero.ItemFields.getID("reporter"),
              Zotero.ItemFields.getID("journalAbbreviation"),
            ]
          : [Zotero.ItemFields.getID("court")];
      const placeholders = fieldIDs.map(() => "?").join(",");
      const rows =
        (await Zotero.DB.queryAsync(
          "SELECT DISTINCT itemDataValues.value AS value " +
            "FROM itemData JOIN itemDataValues USING (valueID) " +
            "JOIN items USING (itemID) " +
            `WHERE itemData.fieldID IN (${placeholders}) AND items.libraryID=? ` +
            "AND items.itemID NOT IN (SELECT itemID FROM deletedItems) " +
            "AND itemDataValues.value LIKE ? " +
            "ESCAPE '\\' ORDER BY itemDataValues.value LIMIT 50",
          [
            ...fieldIDs,
            params.libraryID,
            `${Zotero.DB.escapeSQLExpression(searchString || "")}%`,
          ],
        )) || [];
      if (generation !== searchGeneration) return;
      for (const row of rows) {
        result.appendMatch(row.value, null, null, null, null, row.value);
      }
      result.setSearchResult(
        result.matchCount
          ? (Components as any).interfaces.nsIAutoCompleteResult.RESULT_SUCCESS
          : (Components as any).interfaces.nsIAutoCompleteResult.RESULT_NOMATCH,
      );
      listener.onSearchResult(search, result);
    },
    stopSearch() {
      searchGeneration++;
    },
    createInstance(iid: any) {
      return this.QueryInterface(iid);
    },
    QueryInterface: ChromeUtils.generateQI([
      "nsIFactory",
      "nsIAutoCompleteSearch",
    ]),
  };
  fieldAutocompleteFactory = search;
  registrar.registerFactory(
    fieldAutocompleteClassID,
    "MyZot field autocomplete",
    fieldAutocompleteContractID,
    search,
  );
}

export function installFieldAutoCompletePatch() {
  if (installed) {
    return;
  }

  installFieldAutocompleteSearch();
  const itemFields = Zotero.ItemFields as any;
  if (itemFields && typeof itemFields.isAutocompleteField === "function") {
    const original = itemFields.isAutocompleteField;
    let active = true;
    const override = function (field: string | number) {
      const name = getFieldName(field);
      if (active && (name === "reporter" || name === "court")) {
        return true;
      }
      return original.call(itemFields, field);
    };
    itemFields.isAutocompleteField = override;
    restoreFieldDetection = () => {
      active = false;
      if (itemFields.isAutocompleteField === override) {
        itemFields.isAutocompleteField = original;
      }
    };
  }
  installed = true;
}

export function uninstallFieldAutoCompletePatch() {
  if (!installed) {
    return;
  }

  for (const view of Array.from(viewStates.keys())) {
    unregisterAutoCompleteForView(view);
  }
  searchGeneration++;

  restoreFieldDetection?.();
  restoreFieldDetection = null;
  if (fieldAutocompleteFactory) {
    const registrar = (Components as any).manager.QueryInterface(
      (Components as any).interfaces.nsIComponentRegistrar,
    );
    if (registrar.isCIDRegistered(fieldAutocompleteClassID)) {
      registrar.unregisterFactory(
        fieldAutocompleteClassID,
        fieldAutocompleteFactory,
      );
    }
    fieldAutocompleteFactory = null;
  }

  installed = false;
}

const INFO_BOX_RETRY_MS = 500;
// The info box of a library view exists once the view is loaded; a few
// seconds of waiting are enough. A window or view without one must not keep
// polling forever.
const INFO_BOX_MAX_ATTEMPTS = 20;

function getWindowOfView(view: LibraryView): Window | null {
  try {
    return getViewWindow(view);
  } catch (_error) {
    return null;
  }
}

/** Drops views that were closed or unloaded without an unload hook. */
function pruneDeadViews() {
  for (const view of Array.from(viewStates.keys())) {
    if (!isViewLive(view)) {
      unregisterAutoCompleteForView(view);
    }
  }
}

/** Per library view (Zotero 11: each library tab; Zotero 10: the window's pane). */
export function registerAutoCompleteForView(view: LibraryView) {
  try {
    if (!installed || !isViewLive(view)) {
      return;
    }
    const win = getWindowOfView(view);
    if (!win?.document) {
      return;
    }

    let state = viewStates.get(view);
    if (!state) {
      pruneDeadViews();
      state = {
        win,
        observer: null,
        retryTimer: null,
        attempts: 0,
        infoBox: null,
        fields: new Map(),
      };
      viewStates.set(view, state);
    }

    // The info box of this view; in Zotero 11 the first one in the document
    // belongs to the first library tab only.
    const infoBox = getViewElement(view, "zotero-editpane-info-box") as any;
    if (!infoBox) {
      if (state.retryTimer === null && state.attempts < INFO_BOX_MAX_ATTEMPTS) {
        state.attempts++;
        const waitingState = state;
        state.retryTimer = win.setTimeout(() => {
          if (viewStates.get(view) !== waitingState) {
            return;
          }
          waitingState.retryTimer = null;
          registerAutoCompleteForView(view);
        }, INFO_BOX_RETRY_MS);
      }
      return;
    }

    if (state.retryTimer !== null) {
      win.clearTimeout(state.retryTimer);
      state.retryTimer = null;
    }
    if (state.observer && state.infoBox === infoBox) {
      return;
    }
    // A new info box in the same view: watch that one instead.
    state.observer?.disconnect();
    state.observer = null;
    state.infoBox = infoBox;

    const viewState = state;
    const setFieldAutocomplete = (owner: any, elem: any) => {
      const fieldName = elem?.getAttribute?.("fieldname");
      if (
        (fieldName !== "reporter" && fieldName !== "court") ||
        // readonly is a boolean attribute: presence counts, not its value.
        (typeof elem?.hasAttribute === "function"
          ? elem.hasAttribute("readonly")
          : elem?.getAttribute?.("readonly"))
      ) {
        return;
      }

      const autocomplete = {
        completeSelectedIndex: true,
        ignoreBlurWhileSearching: false,
        search: "zot-rules-fields",
        searchParam: JSON.stringify({
          fieldName,
          libraryID: owner.item?.libraryID,
        }),
        popup: "PopupAutoComplete",
      };
      const applied = JSON.stringify(autocomplete);
      const current = elem.getAttribute("autocomplete");
      const existing = viewState.fields.get(elem);
      if (!existing || current !== existing.applied) {
        viewState.fields.set(elem, { previous: current, applied });
      } else {
        existing.applied = applied;
      }
      if (current === applied) {
        return;
      }
      elem.autocomplete = autocomplete;
      if (typeof elem.render === "function") {
        elem.render();
      }
    };

    const applyToFields = () => {
      if (viewStates.get(view) !== viewState) {
        return;
      }
      for (const elem of viewState.fields.keys()) {
        if (!infoBox.contains(elem)) {
          viewState.fields.delete(elem);
        }
      }
      for (const elem of infoBox.querySelectorAll("editable-text[fieldname]")) {
        setFieldAutocomplete(infoBox, elem);
      }
    };
    applyToFields();

    const observer = new (win as any).MutationObserver(applyToFields);
    observer.observe(infoBox, { childList: true, subtree: true });
    viewState.observer = observer;
  } catch (err) {
    Zotero.logError(err as Error);
  }
}

export function unregisterAutoCompleteForView(view: LibraryView) {
  const state = viewStates.get(view);
  if (!state) {
    return;
  }

  viewStates.delete(view);
  state.observer?.disconnect();
  if (state.retryTimer !== null) {
    try {
      state.win.clearTimeout(state.retryTimer);
    } catch (_error) {
      // The window is gone, and with it the timer.
    }
  }
  for (const [elem, { previous, applied }] of state.fields) {
    try {
      if (elem.getAttribute("autocomplete") !== applied) {
        continue;
      }
      if (previous === null) {
        elem.removeAttribute("autocomplete");
      } else {
        elem.setAttribute("autocomplete", previous);
      }
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
}

/** Every library view of the window (Zotero 10: its single pane). */
export function registerAutoCompleteForWindow(win: Window) {
  for (const view of getLibraryViews(win)) {
    registerAutoCompleteForView(view);
  }
}

/** Removes the autocomplete from every view that belongs to the window. */
export function unregisterAutoCompleteForWindow(win: Window) {
  for (const [view, state] of Array.from(viewStates)) {
    if (state.win === win) {
      unregisterAutoCompleteForView(view);
    }
  }
}
