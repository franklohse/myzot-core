// Zotero 11: menus and the library check act on the window and library tab
// they were opened from. Mocks follow chrome/content/zotero/zoteroPane.js and
// standalone.js of tag 11.0 (menubar context: items, tabType, tabID).
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers";
import { loadModule } from "./module-loader.mjs";

function makeWindow(name, tabIDs) {
  const win = { name, closed: false, document: {} };
  const views = tabIDs.map((tabID, index) => ({
    tabID,
    documentGlobal: win,
    loaded: true,
    isConnected: true,
    getElement: () => null,
    collectionsView: { getSelectedLibraryIDs: () => [index + 1] },
    itemsView: { getSelectedItems: () => [] },
  }));
  win.ZoteroPane = {
    libraryViews: views,
    libraryView: views[0] ?? null,
    getSelectedItems() {
      throw Error("ZoteroPane must not be used");
    },
  };
  return { win, views };
}

function loadToolsMenu(Zotero, calls) {
  const record = (id) => (win, view) =>
    calls.push([id, win?.name ?? null, view?.tabID ?? null]);
  return loadModule(
    "src/modules/toolsMenu.ts",
    {
      Zotero,
      addon: { data: { config: { addonRef: "myzot", addonID: "id" } } },
    },
    {
      "./compactLayoutMenu": {
        getCompactLayoutMenuLabel: () => "Kompakt",
        toggleCompactLayoutFromMenu: record("compact"),
      },
      "./labelMenu": { showLabelPreview: record("preview") },
      "./reconcile/reconcileWindow": {
        openReconcileWindow: record("reconcile"),
      },
      "./review/reviewWindow": { reviewTools: [] },
      "../labels/labelPreview": { getLabelPreviewTitle: () => "Vorschau" },
      "../utils/locale": { getString: (key) => key },
    },
  );
}

test("11: tools menu targets the window and tab of the menubar", () => {
  const first = makeWindow("first", ["a"]);
  const second = makeWindow("second", ["b", "c"]);
  const readerOnly = makeWindow("reader", []);
  let registration;
  const Zotero = {
    // The latest window is not the one the menu was opened in.
    getMainWindow: () => first.win,
    getMainWindows: () => [first.win, second.win, readerOnly.win],
    MenuManager: {
      registerMenu(options) {
        registration = options;
        return options.menuID;
      },
      unregisterMenu: () => true,
    },
    logError: (error) => {
      throw error;
    },
  };
  const calls = [];
  loadToolsMenu(Zotero, calls).registerToolsMenu();
  const items = registration.menus[0].menus;
  const context = (win, tabID) => {
    const state = {};
    return {
      state,
      menuElem: { documentGlobal: win, setAttribute() {} },
      tabType: tabID ? "library" : "reader",
      tabID,
      items: [],
      setVisible: (value) => (state.visible = value),
      setEnabled: (value) => (state.enabled = value),
    };
  };

  const reconcile = items[0];
  const inSecond = context(second.win, "c");
  reconcile.onShowing(null, inSecond);
  assert.equal(inSecond.state.enabled, true);
  reconcile.onCommand(null, inSecond);
  assert.deepEqual(calls.pop(), ["reconcile", "second", "c"]);

  // Window with only a reader tab (4.21): the whole submenu is hidden and
  // no command runs, nothing throws.
  const inReader = { ...context(readerOnly.win, "r1"), tabType: "reader" };
  registration.menus[0].onShowing(null, inReader);
  assert.equal(inReader.state.visible, false);
  items[1].onCommand(null, inReader);
  reconcile.onCommand(null, inReader);
  assert.deepEqual(calls, []);
});

test("11: library check yields on its own window, not a closed main window", async () => {
  const timers = [];
  const own = { closed: false, setTimeout: (fn) => timers.push("own") && fn() };
  const Zotero = {
    getMainWindow: () => {
      throw Error("main window must not be used");
    },
    Items: {
      getAll: async () => [1],
      getAsync: async () => [],
    },
  };
  const { scanLibrary } = loadModule(
    "src/modules/review/scanLibrary.ts",
    { Zotero },
    {
      "../caseGenreExtra": { getGenreFromExtra: () => "" },
      "../parentUriExtra": { extractParentURIsFromText: () => [] },
      "./reviewEntries": { reviewEntries: () => [] },
    },
  );
  await scanLibrary(1, {}, () => false, own);
  assert.deepEqual(timers, ["own"]);

  // Without any usable window the check still finishes.
  const none = { ...Zotero, getMainWindow: () => null };
  const scan = loadModule(
    "src/modules/review/scanLibrary.ts",
    { Zotero: none },
    {
      "../caseGenreExtra": { getGenreFromExtra: () => "" },
      "../parentUriExtra": { extractParentURIsFromText: () => [] },
      "./reviewEntries": { reviewEntries: () => [] },
    },
  );
  await scan.scanLibrary(1, {}, () => false, { closed: true });
});

test("11: creating a child does nothing if the selection changed after opening the menu", async () => {
  const bookA = { id: 1, itemType: "book" };
  const bookB = { id: 2, itemType: "book" };
  const { win, views } = makeWindow("main", ["lib"]);
  const [view] = views;
  let selected = [bookA];
  view.itemsView.getSelectedItems = () => selected;
  const menus = [];
  const created = [];
  const alerts = [];
  const relation = { childTypeName: "bookSection", parentTypeName: "book" };
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const menu = loadModule(
    "src/modules/childCreationMenu.ts",
    {
      Zotero: {
        getMainWindow: () => win,
        getMainWindows: () => [win],
        ItemTypes: { getID: () => 2, getLocalizedString: (name) => name },
        MenuManager: {
          registerMenu: (options) => menus.push(options) && options.menuID,
          unregisterMenu: () => true,
        },
        debug() {},
        logError: (error) => {
          throw error;
        },
      },
      Services: { prompt: { alert: (_w, _t, text) => alerts.push(text) } },
      addon: { data: { config: { addonID: "id", addonRef: "myzot" } } },
    },
    {
      "./parentUriRules": {
        getConfiguredRelations: () => [relation],
        getRelationRuleByTypes: () => null,
        getRelationCreateChildMenuLabel: () => "Beitrag",
        isRelationConfigured: () => true,
        applyMirroredParentFields() {},
      },
      "./nativeBookSectionCommandPatch": {
        askParentAuthorsAsEditors: async () => false,
        buildChildCreators: () => [],
        createBookSectionFromParent: async (parent, target) =>
          created.push([parent.id, target.tabID]),
      },
      "./parentUriExtra": {
        appendParentURIToExtra: (extra) => extra,
        extractParentURIsFromText: () => [],
      },
      "../utils/focusCreatorField": {
        focusAuthorFieldAfterItemSelection() {},
      },
      "../config/profileStore": { getActiveLabelConfig: () => ({}) },
      "./parentRelatedLink": {
        addParentRelatedLink() {},
        linkRelatedBothWays: async () => {},
      },
      "./parentLinkMenu": {
        registerParentLinkMenu() {},
        unregisterParentLinkMenu() {},
      },
      "../utils/locale": { getString: (key) => key },
    },
  );
  menu.registerChildCreationMenu();
  const [entry] = menus[0].menus;
  const context = () => ({
    menuElem: { documentGlobal: win, setAttribute() {} },
    tabType: "library",
    tabID: "lib",
    items: [bookA],
    setVisible() {},
  });

  // Opened for A, user selected B (same type) before clicking.
  const opened = context();
  selected = [bookB];
  entry.onCommand(null, opened);
  await tick();
  assert.deepEqual([created, alerts], [[], []]);

  // Unchanged selection: the child is created for A in that tab.
  selected = [bookA];
  entry.onCommand(null, context());
  await tick();
  assert.deepEqual(created, [[1, "lib"]]);
});

test("10 and 11: tools menu with reader, library and unloaded tabs", () => {
  // Zotero 10: one pane per window, no libraryViews.
  const legacy = {
    name: "ten",
    closed: false,
    document: { getElementById: () => null },
    ZoteroPane: {
      itemsView: { getSelectedItems: () => [] },
      collectionsView: { getSelectedLibraryID: () => 1 },
    },
  };
  // Zotero 11: library tab "lib", reader tab "r1"; "lib2" was unloaded.
  const eleven = makeWindow("eleven", ["lib"]);
  eleven.win.Zotero_Tabs = {
    isLibraryTab: (id) => id === "lib" || id === "lib2",
  };
  const readerOnly = makeWindow("reader", []);
  readerOnly.win.Zotero_Tabs = { isLibraryTab: () => false };
  let registration;
  const Zotero = {
    getMainWindow: () => eleven.win,
    getMainWindows: () => [legacy, eleven.win, readerOnly.win],
    MenuManager: {
      registerMenu(options) {
        registration = options;
        return options.menuID;
      },
      unregisterMenu: () => true,
    },
    logError: (error) => {
      throw error;
    },
  };
  const calls = [];
  loadToolsMenu(Zotero, calls).registerToolsMenu();
  const submenu = registration.menus[0];
  const reconcile = submenu.menus[0];
  // [submenu visible, reconcile enabled, command run]
  const run = (win, tabID, tabType) => {
    const state = {};
    const context = {
      menuElem: { documentGlobal: win, setAttribute() {} },
      tabType,
      tabID,
      items: [],
      setVisible: (value) => (state.visible = value),
      setEnabled: (value) => (state.enabled = value),
    };
    submenu.onShowing(null, context);
    const visible = state.visible;
    reconcile.onShowing(null, context);
    const before = calls.length;
    reconcile.onCommand(null, context);
    return [visible, state.enabled, calls.length > before ? calls.pop() : null];
  };

  // 4.21: reader (or other non-library) tab selected → submenu hidden and
  // commands do nothing, in 10 and 11, also beside a library tab.
  assert.deepEqual(run(legacy, "reader-1", "reader"), [false, true, null]);
  assert.deepEqual(run(eleven.win, "r1", "reader"), [false, true, null]);
  assert.deepEqual(run(eleven.win, "n1", "note"), [false, true, null]);
  assert.deepEqual(run(readerOnly.win, "r1", "reader"), [false, false, null]);
  // Library tab selected → visible and active.
  assert.deepEqual(run(legacy, "zotero-pane", "library"), [
    true,
    true,
    ["reconcile", "ten", "zotero-pane"],
  ]);
  assert.deepEqual(run(eleven.win, "lib", "library"), [
    true,
    true,
    ["reconcile", "eleven", "lib"],
  ]);
  // Selected library tab not loaded yet → visible, library items disabled.
  assert.deepEqual(run(eleven.win, "lib2", "library-unloaded"), [
    true,
    false,
    null,
  ]);
});

test("10 and 11: library tab detection without menu context", () => {
  const { isLibraryTabSelected } = loadModule("src/utils/libraryViews.ts", {
    Zotero: {},
  });
  const tabs = (Zotero_Tabs) => ({ closed: false, Zotero_Tabs });
  assert.equal(isLibraryTabSelected(tabs({ selectedIsLibrary: false })), false);
  assert.equal(isLibraryTabSelected(tabs({ selectedIsLibrary: true })), true);
  assert.equal(isLibraryTabSelected(tabs({ selectedType: "reader" })), false);
  assert.equal(isLibraryTabSelected(tabs({ selectedType: "library" })), true);
  assert.equal(
    isLibraryTabSelected(tabs({ selectedType: "library-unloaded" })),
    true,
  );
  // Nothing reliable → visible as before.
  assert.equal(isLibraryTabSelected(tabs(undefined)), true);
  assert.equal(isLibraryTabSelected(null), true);
  const broken = {
    get Zotero_Tabs() {
      throw Error("gone");
    },
  };
  assert.equal(isLibraryTabSelected(broken), true);
  // The menu context wins over the window state.
  assert.equal(
    isLibraryTabSelected(tabs({ selectedIsLibrary: true }), {
      tabType: "reader",
    }),
    false,
  );
});

test("fallback without MenuManager hides the submenu for a reader tab", () => {
  const listeners = new Map();
  const element = () => ({
    hidden: false,
    children: [],
    setAttribute() {},
    appendChild(child) {
      this.children.push(child);
    },
    addEventListener(type, fn) {
      listeners.set(this, [...(listeners.get(this) ?? []), [type, fn]]);
    },
    removeEventListener(type, fn) {
      listeners.set(
        this,
        (listeners.get(this) ?? []).filter(([, f]) => f !== fn),
      );
    },
    remove() {},
  });
  const toolsPopup = element();
  const win = {
    closed: false,
    Zotero_Tabs: { selectedType: "reader" },
    document: {
      getElementById: (id) => (id === "menu_ToolsPopup" ? toolsPopup : null),
      createXULElement: element,
    },
    ZoteroPane: {},
  };
  const Zotero = {
    getMainWindow: () => win,
    getMainWindows: () => [win],
    logError: (error) => {
      throw error;
    },
  };
  const tools = loadToolsMenu(Zotero, []);
  tools.registerToolsMenu();
  const [menu] = toolsPopup.children;
  const show = () =>
    (listeners.get(toolsPopup) ?? []).forEach(([type, fn]) => {
      if (type === "popupshowing") fn({ target: toolsPopup });
    });
  show();
  assert.equal(menu.hidden, true);
  win.Zotero_Tabs.selectedType = "library";
  show();
  assert.equal(menu.hidden, false);
  tools.unregisterToolsMenu();
  assert.deepEqual(listeners.get(toolsPopup), []);
});
