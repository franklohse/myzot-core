// Zotero 11: several main windows and several library tabs per window.
// Checks without Zotero that the item list grouping, the autocomplete of the
// court/reporter fields, selecting a main work and focusing the author field
// work per library view, survive an unloaded view and leave Zotero 10 alone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers";
import { URL } from "node:url";
import { loadModule } from "./module-loader.mjs";

function makeWindow() {
  const timers = [];
  const win = {
    closed: false,
    timers,
    setTimeout(callback) {
      timers.push(callback);
      return timers.length;
    },
    clearTimeout(id) {
      timers[id - 1] = null;
    },
    document: {
      activeElement: null,
      getElementById: () => null,
      querySelector: () => null,
    },
    MutationObserver: class {
      constructor(callback) {
        this.callback = callback;
      }
      observe() {}
      disconnect() {
        this.disconnected = true;
      }
    },
  };
  win.document.defaultView = win;
  return win;
}

/** A Zotero 11 <library-view> as far as MyZot uses it. */
function makeView(win, { itemsView = null, elements = {} } = {}) {
  return {
    itemsView,
    collectionsView: null,
    itemPane: null,
    loaded: true,
    isConnected: true,
    ownerDocument: win.document,
    getElement: (id) => elements[id] ?? null,
  };
}

function makeItem(id, title) {
  return {
    id,
    itemTypeID: 1,
    getField: (name) => (name === "title" ? title : ""),
    getDisplayTitle: () => title,
    getCreators: () => [],
  };
}

function makeItemsView(env, name, items, selected) {
  const tree = {
    invalidate() {
      env.invalidated[name] = (env.invalidated[name] || 0) + 1;
    },
  };
  const itemsView = {
    // B before A: the grouping sorts these by title and so reorders them.
    _rows: [{ ref: items.B }, { ref: items.A }],
    tree,
    selection: { selectEventsSuppressed: false },
    async sort() {
      env.sorted[name] = (env.sorted[name] || 0) + 1;
    },
    ensureRowsAreVisible() {},
    getSelectedObjects: () => selected.map((key) => items[key]),
    refreshRowMap() {},
    _restoreSelection(objects) {
      env.restored.push([name, Array.from(objects, (item) => item.id)]);
    },
  };
  return itemsView;
}

function loadGrouping(windows, { logError = null, addon = null } = {}) {
  return loadModule(
    "src/modules/itemListGrouping.ts",
    {
      Zotero: {
        Prefs: { get: () => true },
        ItemTypes: { getName: () => "book" },
        Items: {
          getSortTitle: (title) => title,
          getByLibraryAndKey: () => false,
        },
        getMainWindows: () => windows,
        getMainWindow: () => windows[0],
        logError:
          logError ||
          ((error) => {
            throw error;
          }),
      },
      addon: addon || { data: { alive: true } },
    },
    {
      "../../package.json": { config: { prefsPrefix: "test" } },
      "./parentUriRules": {
        isSupportedChildItem: () => false,
        getParentTypeIDForChildItem: () => null,
      },
      "./parentUriExtra": { extractParentURIsFromText: () => [] },
      "./caseTitleAutoFill": { refreshItemTreeRowCacheForView() {} },
    },
  );
}

function setupTwoTabs() {
  const items = {
    A: makeItem(1, "A"),
    B: makeItem(2, "B"),
    C: makeItem(3, "C"),
  };
  const env = { invalidated: {}, sorted: {}, restored: [] };
  const win = makeWindow();
  const first = makeView(win, {
    itemsView: makeItemsView(env, "first", items, ["C"]),
    elements: { "zotero-editpane-info-box": { item: items.A } },
  });
  const second = makeView(win, {
    itemsView: makeItemsView(env, "second", items, ["C"]),
    elements: { "zotero-editpane-info-box": { item: items.B } },
  });
  win.ZoteroPane = { libraryViews: [first, second], libraryView: second };
  return { env, win, first, second, grouping: loadGrouping([win]) };
}

test("grouping works in each library tab with that tab's info box", () => {
  const { env, first, second, grouping } = setupTwoTabs();
  grouping.installItemListGroupingPatch();
  assert.equal(grouping.registerItemListGroupingForView(first), true);
  assert.equal(grouping.registerItemListGroupingForView(second), true);

  first.itemsView.tree.invalidate();
  second.itemsView.tree.invalidate();

  for (const view of [first, second]) {
    assert.deepEqual(
      view.itemsView._rows.map((row) => row.ref.id),
      [1, 2],
    );
  }
  // Each tab restores the item of its own item pane, not the first tab's.
  assert.deepEqual(env.restored, [
    ["first", [1]],
    ["second", [2]],
  ]);
  assert.deepEqual(env.invalidated, { first: 1, second: 1 });
});

test("unloading one tab removes only its patch", () => {
  const { first, second, grouping } = setupTwoTabs();
  const firstSort = first.itemsView.sort;
  const secondSort = second.itemsView.sort;
  grouping.installItemListGroupingPatch();
  grouping.registerItemListGroupingForView(first);
  grouping.registerItemListGroupingForView(second);

  first.loaded = false;
  first.isConnected = false;
  grouping.unregisterItemListGroupingForView(first);
  assert.equal(first.itemsView.sort, firstSort);
  assert.notEqual(second.itemsView.sort, secondSort);

  // A rebuilt tab is a new view and gets its own patch.
  const rebuilt = { ...first, loaded: true, isConnected: true };
  rebuilt.itemsView = { ...first.itemsView, tree: { invalidate() {} } };
  const rebuiltSort = rebuilt.itemsView.sort;
  assert.equal(grouping.registerItemListGroupingForView(rebuilt), true);
  assert.notEqual(rebuilt.itemsView.sort, rebuiltSort);

  grouping.uninstallItemListGroupingPatch();
  assert.equal(second.itemsView.sort, secondSort);
  assert.equal(rebuilt.itemsView.sort, rebuiltSort);
});

test("a replaced items tree gets the wrapper, the old one its original back", () => {
  const { first, grouping } = setupTwoTabs();
  const oldTree = first.itemsView.tree;
  const oldInvalidate = oldTree.invalidate;
  grouping.installItemListGroupingPatch();
  grouping.registerItemListGroupingForView(first);
  assert.notEqual(oldTree.invalidate, oldInvalidate);

  let calls = 0;
  const newInvalidate = () => {
    calls++;
  };
  const newTree = { invalidate: newInvalidate };
  first.itemsView.tree = newTree;
  assert.equal(oldTree.invalidate, oldInvalidate);
  assert.notEqual(newTree.invalidate, newInvalidate);

  newTree.invalidate();
  assert.equal(calls, 1);
  assert.deepEqual(
    first.itemsView._rows.map((row) => row.ref.id),
    [1, 2],
  );

  grouping.uninstallItemListGroupingPatch();
  assert.equal(newTree.invalidate, newInvalidate);
  // The property is a plain value again.
  const descriptor = Object.getOwnPropertyDescriptor(first.itemsView, "tree");
  assert.equal(descriptor.value, newTree);
  assert.equal(descriptor.writable, true);
});

test("a tab without a tree yet is retried and patched later", () => {
  const { win, first, grouping } = setupTwoTabs();
  const tree = first.itemsView.tree;
  first.itemsView.tree = null;
  grouping.installItemListGroupingPatch();
  assert.equal(grouping.registerItemListGroupingForView(first), false);
  assert.equal(win.timers.filter(Boolean).length, 1);

  first.itemsView.tree = tree;
  const originalInvalidate = tree.invalidate;
  win.timers.shift()();
  assert.notEqual(tree.invalidate, originalInvalidate);
});

test("windows without a library view and unloaded views cause no errors", () => {
  const empty = makeWindow();
  empty.ZoteroPane = { libraryViews: [], libraryView: null };
  const { win, first, grouping } = setupTwoTabs();
  const all = loadGrouping([empty, win]);
  all.installItemListGroupingPatch();
  all.registerItemListGroupingForWindow(empty);
  all.refreshItemListGroupingAllWindows();
  all.unregisterItemListGroupingForWindow(empty);

  first.loaded = false;
  grouping.installItemListGroupingPatch();
  const timersBefore = win.timers.filter(Boolean).length;
  assert.equal(grouping.registerItemListGroupingForView(first), false);
  assert.equal(
    win.timers.filter(Boolean).length - timersBefore,
    0,
    "no retry for a dead view",
  );
});

// --- autocomplete ----------------------------------------------------------

function makeField(name) {
  const attributes = new Map([["fieldname", name]]);
  return {
    attributes,
    getAttribute: (key) => attributes.get(key) ?? null,
    hasAttribute: (key) => attributes.has(key),
    setAttribute: (key, value) => attributes.set(key, value),
    removeAttribute: (key) => attributes.delete(key),
    set autocomplete(value) {
      attributes.set("autocomplete", JSON.stringify(value));
    },
  };
}

function makeInfoBox(field, libraryID) {
  return {
    item: { libraryID },
    contains: (element) => element === field,
    querySelectorAll: () => [field],
  };
}

function loadAutocomplete(windows) {
  const registrar = {
    isCIDRegistered: () => false,
    registerFactory() {},
    unregisterFactory() {},
  };
  return loadModule("src/modules/fieldAutoCompletePatch.ts", {
    Zotero: {
      ItemFields: { isAutocompleteField: () => false },
      getMainWindows: () => windows,
      logError(error) {
        throw error;
      },
    },
    Components: {
      ID: (id) => id,
      manager: { QueryInterface: () => registrar },
      interfaces: {},
    },
    ChromeUtils: { generateQI: () => () => {} },
  });
}

test("autocomplete binds the info box of every library tab", () => {
  const win = makeWindow();
  const court1 = makeField("court");
  const court2 = makeField("court");
  const first = makeView(win, {
    elements: { "zotero-editpane-info-box": makeInfoBox(court1, 1) },
  });
  const second = makeView(win, {
    elements: { "zotero-editpane-info-box": makeInfoBox(court2, 2) },
  });
  win.ZoteroPane = { libraryViews: [first, second], libraryView: first };
  const autocomplete = loadAutocomplete([win]);
  autocomplete.installFieldAutoCompletePatch();
  autocomplete.registerAutoCompleteForView(first);
  autocomplete.registerAutoCompleteForView(second);

  const params = (field) =>
    JSON.parse(JSON.parse(field.getAttribute("autocomplete")).searchParam);
  assert.equal(params(court1).libraryID, 1);
  assert.equal(params(court2).libraryID, 2);

  autocomplete.unregisterAutoCompleteForView(first);
  assert.equal(court1.getAttribute("autocomplete"), null);
  assert.notEqual(court2.getAttribute("autocomplete"), null);

  autocomplete.uninstallFieldAutoCompletePatch();
  assert.equal(court2.getAttribute("autocomplete"), null);
});

test("readonly as a boolean attribute keeps the field untouched", () => {
  const win = makeWindow();
  const court = makeField("court");
  court.setAttribute("readonly", "");
  const view = makeView(win, {
    elements: { "zotero-editpane-info-box": makeInfoBox(court, 1) },
  });
  win.ZoteroPane = { libraryViews: [view], libraryView: view };
  const autocomplete = loadAutocomplete([win]);
  autocomplete.installFieldAutoCompletePatch();
  autocomplete.registerAutoCompleteForView(view);
  assert.equal(court.getAttribute("autocomplete"), null);
  autocomplete.uninstallFieldAutoCompletePatch();
});

test("a view without an info box stops waiting after a limited time", () => {
  const win = makeWindow();
  const view = makeView(win);
  win.ZoteroPane = { libraryViews: [view], libraryView: view };
  const autocomplete = loadAutocomplete([win]);
  autocomplete.installFieldAutoCompletePatch();
  autocomplete.registerAutoCompleteForView(view);
  let runs = 0;
  while (win.timers.length && runs < 1000) {
    const callback = win.timers.shift();
    if (callback) {
      runs++;
      callback();
    }
  }
  assert.ok(runs > 0 && runs <= 20, `retries: ${runs}`);
  autocomplete.uninstallFieldAutoCompletePatch();
});

// --- selecting a main work ---------------------------------------------------

function loadChildSync(windows) {
  return loadModule(
    "src/modules/parentUriChildSync.ts",
    {
      Zotero: {
        getMainWindows: () => windows,
        getMainWindow: () => windows[0],
        logError(error) {
          throw error;
        },
      },
    },
    {
      "./parentUriRules": {},
      "./parentUriExtra": {},
      "../config/profileStore": { getActiveProfileRevision: () => 1 },
    },
  );
}

test("Zotero 11: the main work is selected in the given library tab", async () => {
  const win = makeWindow();
  const first = makeView(win);
  const second = makeView(win);
  const calls = [];
  win.ZoteroPane = {
    libraryViews: [first, second],
    libraryView: first,
    async selectItems(ids, options) {
      calls.push([ids, options]);
      return true;
    },
  };
  const sync = loadChildSync([win]);
  assert.equal(await sync.selectParentItem(5, second), true);
  assert.deepEqual(Array.from(calls[0][0]), [5]);
  assert.equal(calls[0][1].libraryView, second);

  // Without a view: the active view of the most recent window.
  assert.equal(await sync.selectParentItem(6), true);
  assert.equal(calls[1][1].libraryView, first);

  // A tab that was closed or unloaded is not swapped for another one.
  second.isConnected = false;
  assert.equal(await sync.selectParentItem(7, second), false);
  assert.equal(calls.length, 2);
});

test("Zotero 10: selectItems gets no options object", async () => {
  const win = makeWindow();
  const calls = [];
  win.ZoteroPane = {
    itemsView: {},
    async selectItems(...args) {
      calls.push(args);
    },
  };
  const sync = loadChildSync([win]);
  assert.equal(await sync.selectParentItem(5), true);
  assert.equal(JSON.stringify(calls), "[[[5]]]");
});

test("a window without a library view selects nothing", async () => {
  const win = makeWindow();
  win.ZoteroPane = {
    libraryViews: [],
    libraryView: null,
    async selectItems() {
      throw new Error("must not be called");
    },
  };
  const sync = loadChildSync([win]);
  assert.equal(await sync.selectParentItem(5), false);
});

// --- focus on the author field ----------------------------------------------

test("the author field is focused only in the active view it was created in", () => {
  const win = makeWindow();
  let focused = null;
  const makeBox = (name, itemID) => ({
    item: { id: itemID, getCreators: () => [] },
    focusField(field) {
      focused = [name, field];
    },
    addCreatorRow() {
      throw new Error("no addCreatorRow in a background tab");
    },
  });
  const first = makeView(win, {
    elements: { "zotero-editpane-info-box": makeBox("first", 9) },
  });
  const second = makeView(win, {
    elements: { "zotero-editpane-info-box": makeBox("second", 9) },
  });
  win.ZoteroPane = { libraryViews: [first, second], libraryView: first };
  const addon = { data: { alive: true } };
  const focus = loadModule("src/utils/focusCreatorField.ts", {
    Zotero: {
      getMainWindows: () => [win],
      getMainWindow: () => win,
      debug() {},
      CreatorTypes: { getID: () => 1 },
    },
    addon,
  });
  const runTimers = () => {
    for (const callback of win.timers.splice(0)) callback?.();
  };

  // Created in the second tab, but the user switched to the first one.
  focus.focusAuthorFieldAfterItemSelection(9, second);
  runTimers();
  assert.equal(focused, null, "background tab is left alone");

  // The second tab is the active one: it gets the focus.
  win.ZoteroPane.libraryView = second;
  focus.focusAuthorFieldAfterItemSelection(9, second);
  win.timers.shift()();
  assert.deepEqual(focused, ["second", "creator-0-lastName"]);
  win.timers.splice(0);

  // Plugin stopped meanwhile: nothing happens.
  focused = null;
  focus.focusAuthorFieldAfterItemSelection(9, second);
  addon.data.alive = false;
  runTimers();
  assert.equal(focused, null);
  addon.data.alive = true;

  // Retries stop once the view is gone.
  focus.focusAuthorFieldAfterItemSelection(9, second);
  second.loaded = false;
  runTimers();
  assert.equal(focused, null);
});
// --- preference pane -----------------------------------------------------------

test("the preference pane keeps the inline onload and also loads its script", async () => {
  const markup = readFileSync(
    new URL("../addon/content/preferences.xhtml", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(markup, /<script/i, "no inline script");
  const root = markup.match(/<groupbox[^>]*>/);
  assert.ok(root, "root groupbox present");
  assert.match(root[0], /id="zotero-prefpane-__addonRef__-root"/);
  assert.match(
    root[0],
    /onload="Zotero\.__addonInstance__\.hooks\.onPrefsEvent\('load', \{ window \}\)"/,
    "inline onload kept as fallback",
  );
  const inlineHandlers = markup.match(/\son[a-z]+\s*=/gi) || [];
  assert.equal(inlineHandlers.length, 1, "only the one onload");

  let options;
  const { config } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const prefs = loadModule(
    "src/modules/preferencesPane.ts",
    {
      Zotero: {
        PreferencePanes: {
          async register(value) {
            options = value;
            return value.id;
          },
        },
      },
      addon: { data: { config } },
      rootURI: "test-root/",
    },
    { "./preferenceScript": {} },
  );
  await prefs.registerPreferencesPane();
  assert.deepEqual(Array.from(options.scripts), [
    "test-root/content/preferences.js",
  ]);
});

function runPaneScript() {
  const script = readFileSync(
    new URL("../addon/content/preferences.js", import.meta.url),
    "utf8",
  )
    .replaceAll("__addonRef__", "zotrules")
    .replaceAll("__addonInstance__", "MyZotTest");
  const makeTarget = () => {
    const listeners = [];
    return {
      listeners,
      addEventListener: (type, fn, capture) =>
        listeners.push([type, fn, capture]),
      removeEventListener: (type, fn, capture) => {
        const index = listeners.findIndex(
          ([t, f, c]) => t === type && f === fn && c === capture,
        );
        if (index >= 0) listeners.splice(index, 1);
      },
    };
  };
  const window = makeTarget();
  const document = makeTarget();
  document.defaultView = window;
  window.document = document;
  const calls = [];
  const Zotero = {
    MyZotTest: {
      hooks: {
        onPrefsEvent: (type, data) => {
          calls.push([type, data.window]);
        },
      },
    },
    logError(error) {
      throw error;
    },
  };
  // Zotero runs the script in a sandbox whose prototype is the window.
  new Function("window", "document", "Zotero", script)(
    window,
    document,
    Zotero,
  );
  return { window, document, calls };
}

test("the pane script listens on the document, not on the window", () => {
  const { window, document } = runPaneScript();
  assert.equal(window.listeners.length, 0, "nothing on the window");
  assert.equal(document.listeners.length, 1);
  assert.equal(document.listeners[0][0], "load");
  assert.equal(document.listeners[0][2], true, "capture phase");
});

test("the pane script reacts only to the pane root, once", async () => {
  const { window, document, calls } = runPaneScript();
  const handler = document.listeners[0][1];
  handler({ target: { id: "something-else" } });
  assert.equal(calls.length, 0);
  const waited = [];
  handler({
    target: { id: "zotero-prefpane-zotrules-root" },
    waitUntil: (promise) => waited.push(promise),
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "load");
  assert.equal(calls[0][1], window);
  assert.equal(waited.length, 1, "Zotero waits for the setup");
  await waited[0];
  assert.equal(document.listeners.length, 0, "listener removed");
});

function makePrefsWindow(rootID) {
  const attributes = new Map();
  const root = {
    hasAttribute: (name) => attributes.has(name),
    setAttribute: (name, value) => attributes.set(name, String(value)),
    removeAttribute: (name) => attributes.delete(name),
  };
  return {
    root,
    document: { getElementById: (id) => (id === rootID ? root : null) },
  };
}

test("two load events set the pane up once; a new window again", async () => {
  const { config } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const setups = [];
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const prefs = loadModule(
    "src/modules/preferencesPane.ts",
    { Zotero: {}, addon: { data: { config } }, rootURI: "test-root/" },
    {
      "./preferenceScript": {
        registerPrefsScripts: async (win) => {
          setups.push(win);
          await gate;
        },
      },
    },
  );
  const rootID = `zotero-prefpane-${config.addonRef}-root`;
  const first = makePrefsWindow(rootID);

  // Inline onload and pane script both fire, the second while the first
  // setup is still running, and once more afterwards.
  const a = prefs.handlePreferencesEvent("load", { window: first });
  const b = prefs.handlePreferencesEvent("load", { window: first });
  release();
  await Promise.all([a, b]);
  await prefs.handlePreferencesEvent("load", { window: first });
  assert.equal(setups.length, 1, "set up once");
  assert.equal(first.root.hasAttribute("data-myzot-initialized"), true);

  const second = makePrefsWindow(rootID);
  await prefs.handlePreferencesEvent("load", { window: second });
  await prefs.handlePreferencesEvent("load", { window: second });
  assert.equal(setups.length, 2, "new preferences window set up again");
  assert.equal(setups[1], second);
});

test("a failed setup may be tried again by the next load", async () => {
  const { config } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  let attempts = 0;
  const prefs = loadModule(
    "src/modules/preferencesPane.ts",
    { Zotero: {}, addon: { data: { config } }, rootURI: "test-root/" },
    {
      "./preferenceScript": {
        registerPrefsScripts: async () => {
          attempts += 1;
          if (attempts === 1) throw new Error("boom");
        },
      },
    },
  );
  const win = makePrefsWindow(`zotero-prefpane-${config.addonRef}-root`);
  await assert.rejects(prefs.handlePreferencesEvent("load", { window: win }));
  await prefs.handlePreferencesEvent("load", { window: win });
  await prefs.handlePreferencesEvent("load", { window: win });
  assert.equal(attempts, 2);
});

// --- robustness (follow-up review) -------------------------------------------

test("a tree whose invalidate cannot be wrapped leaves nothing behind", () => {
  const { first } = setupTwoTabs();
  const errors = [];
  const reloaded = loadGrouping([first.ownerDocument.defaultView], {
    logError: (error) => errors.push(error),
  });
  const itemsView = first.itemsView;
  const sort = itemsView.sort;
  const ensure = itemsView.ensureRowsAreVisible;
  const tree = itemsView.tree;
  const invalidate = tree.invalidate;
  Object.defineProperty(tree, "invalidate", {
    value: invalidate,
    writable: false,
    configurable: true,
  });
  const win = first.ownerDocument.defaultView;
  reloaded.installItemListGroupingPatch();
  const timersBefore = win.timers.filter(Boolean).length;
  assert.equal(reloaded.registerItemListGroupingForView(first), false);
  assert.ok(errors.length >= 1, "failure was logged");
  assert.equal(itemsView.sort, sort, "sort restored");
  assert.equal(itemsView.ensureRowsAreVisible, ensure, "ensure restored");
  assert.equal(tree.invalidate, invalidate);
  const descriptor = Object.getOwnPropertyDescriptor(itemsView, "tree");
  assert.equal("value" in descriptor, true, "no accessor left");
  assert.equal(descriptor.value, tree);
  assert.equal(
    win.timers.filter(Boolean).length - timersBefore,
    0,
    "no endless retry of a failing installation",
  );
  // A refresh does not try again either.
  reloaded.refreshItemListGroupingAllWindows();
  assert.equal(itemsView.sort, sort);
});

test("React ref: old tree, null, new tree, then switched off", () => {
  const { first, grouping } = setupTwoTabs();
  const itemsView = first.itemsView;
  const oldTree = itemsView.tree;
  const oldInvalidate = oldTree.invalidate;
  const sort = itemsView.sort;
  grouping.installItemListGroupingPatch();
  assert.equal(grouping.registerItemListGroupingForView(first), true);
  assert.notEqual(oldTree.invalidate, oldInvalidate);

  itemsView.tree = null;
  assert.equal(oldTree.invalidate, oldInvalidate, "old tree unwrapped");
  assert.equal(itemsView.tree, null);
  // Sorting without a tree still reaches the native sort.
  void itemsView.sort();

  const newInvalidate = () => {};
  const newTree = { invalidate: newInvalidate };
  itemsView.tree = newTree;
  assert.notEqual(newTree.invalidate, newInvalidate, "new tree wrapped");

  grouping.unregisterItemListGroupingForView(first);
  assert.equal(newTree.invalidate, newInvalidate);
  assert.equal(oldTree.invalidate, oldInvalidate);
  assert.equal(itemsView.sort, sort);
  const descriptor = Object.getOwnPropertyDescriptor(itemsView, "tree");
  assert.equal(descriptor.value, newTree);
  assert.equal(descriptor.writable, true);
});

test("a failing tree check during sort still runs the native sort", async () => {
  const { env, first } = setupTwoTabs();
  const errors = [];
  const grouping = loadGrouping([first.ownerDocument.defaultView], {
    logError: (error) => errors.push(error),
  });
  grouping.installItemListGroupingPatch();
  grouping.registerItemListGroupingForView(first);
  const sortsBefore = env.sorted.first || 0;
  const badTree = {};
  Object.defineProperty(badTree, "invalidate", {
    get: () => () => {},
    set: () => {
      throw new Error("locked");
    },
    configurable: true,
  });
  first.itemsView.tree = badTree;
  await first.itemsView.sort();
  assert.equal(env.sorted.first, sortsBefore + 1, "native sort ran");
  assert.ok(errors.length >= 1, "failure was logged");
  grouping.uninstallItemListGroupingPatch();
});

test("refresh after switching off installs and sorts nothing", () => {
  const { env, first, second, grouping } = setupTwoTabs();
  const sort = first.itemsView.sort;
  grouping.refreshItemListGroupingAllWindows();
  assert.equal(first.itemsView.sort, sort);
  assert.equal(env.sorted.first, undefined);
  assert.equal(grouping.registerItemListGroupingForView(second), false);

  grouping.installItemListGroupingPatch();
  grouping.registerItemListGroupingForView(first);
  grouping.uninstallItemListGroupingPatch();
  grouping.refreshItemListGroupingAllWindows();
  assert.equal(first.itemsView.sort, sort, "no new installation");
});

test("profile effects are not applied again after the plugin stopped", () => {
  const calls = [];
  const addon = { data: { alive: true } };
  const effects = loadModule(
    "src/modules/profileEffects.ts",
    { addon },
    {
      "../labels/labelOverlay": {
        refreshLabelOverlayAllWindows: () => calls.push("labels"),
      },
      "./caseDecisionType": { refreshCaseDecisionTypeRow: () => {} },
      "./childCreationMenu": {
        registerChildCreationMenu: () => calls.push("menu"),
      },
      "./itemListGrouping": {
        refreshItemListGroupingAllWindows: () => calls.push("grouping"),
      },
      "./parentInfoRow": { refreshParentInfoRow: () => {} },
      "./parentUriChildSync": {
        refreshParentUriChildSync: () => calls.push("sync"),
      },
    },
  );
  effects.refreshProfileEffects();
  assert.deepEqual(calls, ["sync", "menu", "labels", "grouping"]);
  addon.data.alive = false;
  effects.refreshProfileEffects();
  assert.equal(calls.length, 4, "nothing registered after shutdown");
});

test("same window, new pane root (Zotero 10 reload) is set up again", async () => {
  const { config } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const setups = [];
  const prefs = loadModule(
    "src/modules/preferencesPane.ts",
    { Zotero: {}, addon: { data: { config } }, rootURI: "test-root/" },
    {
      "./preferenceScript": {
        registerPrefsScripts: async (win) => {
          setups.push(win);
        },
      },
    },
  );
  const rootID = `zotero-prefpane-${config.addonRef}-root`;
  const win = makePrefsWindow(rootID);
  await prefs.handlePreferencesEvent("load", { window: win });
  await prefs.handlePreferencesEvent("load", { window: win });
  assert.equal(setups.length, 1);
  // location.reload(): same window object, new document and root.
  win.document = makePrefsWindow(rootID).document;
  await prefs.handlePreferencesEvent("load", { window: win });
  await prefs.handlePreferencesEvent("load", { window: win });
  assert.equal(setups.length, 2, "new root set up again");
});

async function runChildWarning({ duringAlert } = {}) {
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const win = makeWindow();
  const first = makeView(win);
  const second = makeView(win);
  const selections = [];
  win.ZoteroPane = {
    libraryViews: [first, second],
    libraryView: second,
    async selectItems(ids, options) {
      selections.push(options?.libraryView ?? null);
      return true;
    },
  };
  let observer;
  const child = {
    id: 2,
    libraryID: 1,
    isChild: true,
    getField: (field) => (field === "extra" ? "parent-uri: test://parent" : ""),
    saveTx: async () => {},
  };
  const parent = { id: 1, libraryID: 1, getField: () => "Parent" };
  const sync = loadModule(
    "src/modules/parentUriChildSync.ts",
    {
      Zotero: {
        Items: { getAll: async () => [], getAsync: async () => child },
        URI: { getURIItem: async () => parent, getItemURI: () => "" },
        Notifier: {
          registerObserver(value) {
            observer = value;
            return "observer";
          },
          unregisterObserver() {},
        },
        getMainWindows: () => [win],
        getMainWindow: () => win,
        debug() {},
        logError() {},
      },
      Services: {
        prompt: {
          alert: () => duringAlert?.({ win, first, second }),
        },
      },
      addon: { data: { alive: true } },
    },
    {
      "../utils/locale": { getString: (key) => key },
      "./parentUriRules": {
        getConfiguredRelations: () => [{}],
        isSupportedChildItem: () => true,
        getRelationRuleForChildItem: () => ({
          mirroredFields: [{ parentField: "place", childField: "place" }],
        }),
        applyMirroredParentFields: () => ["place"],
      },
      "./parentUriExtra": loadModule("src/modules/parentUriExtra.ts"),
      "../config/profileStore": { getActiveProfileRevision: () => 0 },
    },
  );
  sync.registerParentUriChildSync();
  observer.notify("modify", "item", [2], {});
  for (let i = 0; i < 8; i++) await tick();
  sync.unregisterParentUriChildSync();
  return { selections, first, second };
}

test("after the lock warning the main work is selected in the view of before", async () => {
  // Active view at the time of the warning: second.
  let result = await runChildWarning();
  assert.equal(result.selections.length, 1);
  assert.equal(result.selections[0], result.second);

  // The active view changes while the alert is open: still the old one.
  result = await runChildWarning({
    duringAlert: ({ win, first }) => {
      win.ZoteroPane.libraryView = first;
    },
  });
  assert.equal(result.selections[0], result.second);

  // The old view was closed meanwhile: the view active now.
  result = await runChildWarning({
    duringAlert: ({ win, first, second }) => {
      second.loaded = false;
      win.ZoteroPane.libraryView = first;
    },
  });
  assert.equal(result.selections[0], result.first);
});

test("timers of a closed window are dropped, unload handlers removed on unregister", () => {
  const src = (file) =>
    readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  for (const file of [
    "src/modules/caseCreatorWarning.ts",
    "src/modules/caseTitleAutoFill.ts",
  ]) {
    const text = src(file);
    assert.match(text, /addEventListener\("unload"/, file);
    assert.match(text, /dropTimersOfClosedWindows\(\);/, file);
    // The handler is kept and removed when the module is unregistered.
    assert.match(text, /removeEventListener\?\.\("unload", handler/, file);
    assert.match(text, /\n {2}unwatchAllWindows\(\);\n/, file);
  }
});

test("the author field is not focused while a non-library tab is shown", () => {
  for (const [label, tabs, expected] of [
    ["Zotero 11 reader tab", { selectedIsLibrary: false }, false],
    ["Zotero 11 library tab", { selectedIsLibrary: true }, true],
    ["Zotero 10 reader tab", { selectedType: "reader" }, false],
    ["Zotero 10 library tab", { selectedType: "library" }, true],
    ["no tab information", {}, true],
  ]) {
    const win = makeWindow();
    win.Zotero_Tabs = tabs;
    let focused = false;
    const view = makeView(win, {
      elements: {
        "zotero-editpane-info-box": {
          item: { id: 9, getCreators: () => [] },
          focusField() {
            focused = true;
          },
        },
      },
    });
    win.ZoteroPane = { libraryViews: [view], libraryView: view };
    const focus = loadModule("src/utils/focusCreatorField.ts", {
      Zotero: {
        getMainWindows: () => [win],
        getMainWindow: () => win,
        debug() {},
        CreatorTypes: { getID: () => 1 },
      },
      addon: { data: { alive: true } },
    });
    focus.focusAuthorFieldAfterItemSelection(9, view);
    for (const callback of win.timers.splice(0)) callback?.();
    assert.equal(focused, expected, label);
  }
});

test("the case warning removes its unload handler when unregistered", () => {
  const win = makeWindow();
  const listeners = [];
  win.addEventListener = (type, fn, options) =>
    listeners.push([type, fn, options]);
  win.removeEventListener = (type, fn) => {
    const index = listeners.findIndex(([t, f]) => t === type && f === fn);
    if (index >= 0) listeners.splice(index, 1);
  };
  let observer = null;
  const warning = loadModule(
    "src/modules/caseCreatorWarning.ts",
    {
      Zotero: {
        getMainWindow: () => win,
        getMainWindows: () => [win],
        logError(error) {
          throw error;
        },
        Notifier: {
          registerObserver(value) {
            observer = value;
            return "obs";
          },
          unregisterObserver() {
            observer = null;
          },
        },
      },
      addon: { data: { alive: true } },
    },
    {
      "../config/profileStore": { getActiveLabelConfig: () => ({}) },
      "../labels/labelResolver": { resolveCreatorTypeLabel: () => ({}) },
      "./caseCreatorCheck": {
        findCreatorsWithoutFirstName: () => [],
        isCreatorNameCheckEnabled: () => false,
      },
    },
  );
  warning.registerCaseCreatorWarning();
  observer.notify("modify", "item", [1, 2], {});
  assert.equal(listeners.length, 1, "one unload handler per window");
  assert.equal(listeners[0][0], "unload");
  warning.unregisterCaseCreatorWarning();
  assert.equal(listeners.length, 0, "handler removed on unregister");
});
