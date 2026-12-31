import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { loadModule } from "./module-loader.mjs";

function setup() {
  const calls = [];
  const selectItem = (...args) => calls.push(args);
  const legacy = {
    document: { getElementById: (id) => id },
    ZoteroPane: {
      selectItem,
      itemsView: { getSelectedItems: () => [1] },
      collectionsView: { getSelectedLibraryID: () => 3 },
    },
  };
  const win = { document: {} };
  function make(tabID, id) {
    return {
      tabID,
      documentGlobal: win,
      loaded: true,
      isConnected: true,
      getElement: (key) => tabID + key,
      collectionsView: { getSelectedLibraryIDs: () => [id] },
      itemsView: { getSelectedItems: () => [id] },
    };
  }
  const a = make("a", 5),
    b = make("b", 6);
  win.ZoteroPane = {
    selectItem,
    libraryViews: [a, b],
    libraryView: a,
    getSelectedItems() {
      throw Error("reader selection");
    },
    getSelectedLibraryID() {
      throw Error("wrong pane");
    },
  };
  const Zotero = {
    getMainWindow: () => win,
    getMainWindows: () => [legacy, win],
  };
  const api = loadModule("src/utils/libraryViews.ts", { Zotero });
  return { api, Zotero, legacy, win, a, b, calls, make };
}

test("10: stable adapter, updated tree and native selection options", async () => {
  const { api, legacy, calls } = setup();
  const [view] = api.getLibraryViews(legacy);
  assert.equal(api.supportsLibraryViews(legacy), false);
  assert.equal(api.getActiveLibraryView(legacy), view);
  assert.equal(api.getViewRoot(view), legacy.document);
  assert.equal(api.getViewElement(view, "id"), "id");
  assert.equal(api.getViewLibraryID(view), 3);
  legacy.ZoteroPane.itemsView = { getSelectedItems: () => [4] };
  assert.equal(api.getViewSelectedItems(view)[0], 4);
  assert.equal(await api.selectItemInView(legacy, view, 7), true);
  assert.equal(await api.selectItemInView(legacy, view, 8, true), true);
  assert.deepEqual(
    calls.map(([id, options]) => [id, { ...options }]),
    [
      [7, { inLibraryRoot: false }],
      [8, { inLibraryRoot: true }],
    ],
  );
  legacy.closed = true;
  assert.equal(api.isViewLive(view), false);
});

test("Tools follows the selected tab, not an available background library in 10 or 11", () => {
  const { api, legacy, win, a } = setup();
  legacy.Zotero_Tabs = { selectedType: "reader" };
  win.Zotero_Tabs = { selectedIsLibrary: false };
  assert.equal(api.getActiveLibraryView(win), a);
  for (const owner of [legacy, win]) {
    assert.equal(api.isLibraryTabSelected(owner), false);
    assert.equal(api.isLibraryTabSelected(owner, { tabType: "library" }), true);
  }
  legacy.Zotero_Tabs.selectedType = "library";
  win.Zotero_Tabs.selectedIsLibrary = true;
  for (const owner of [legacy, win]) {
    assert.equal(api.isLibraryTabSelected(owner), true);
    for (const tabType of ["reader", "reader-unloaded", "note"]) {
      assert.equal(api.isLibraryTabSelected(owner, { tabType }), false);
    }
  }
  legacy.Zotero_Tabs.selectedType = "note";
  assert.equal(api.isLibraryTabSelected(legacy), false);
});

test("context lookup outside Tools can still resolve the last library but not an unloaded library", () => {
  const { api, legacy, win, a, b } = setup();
  const libraryIDs = new Set(["a", "b", "unloaded"]);
  win.Zotero_Tabs = { isLibraryTab: (id) => libraryIDs.has(id) };
  assert.equal(
    api.getContextLibraryView(legacy, { tabID: "zotero-pane" }),
    api.getActiveLibraryView(legacy),
  );
  for (const tabID of ["reader", "note", "closed"]) {
    assert.equal(
      api.getContextLibraryView(legacy, { tabID }),
      api.getActiveLibraryView(legacy),
    );
    assert.equal(api.getContextLibraryView(win, { tabID }), a);
  }
  assert.equal(api.getContextLibraryView(win), a);
  assert.equal(api.getContextLibraryView(win, {}), a);
  assert.equal(api.getContextLibraryView(win, { tabID: "unloaded" }), null);
  assert.equal(api.getContextLibraryView(win, { tabID: "b" }), b);
  b.loaded = false;
  assert.equal(api.getContextLibraryView(win, { tabID: "b" }), null);
  libraryIDs.delete("b");
  assert.equal(api.getContextLibraryView(win, { tabID: "b" }), a);
  win.ZoteroPane.libraryView = null;
  win.ZoteroPane.libraryViews = [];
  assert.equal(api.getContextLibraryView(win, { tabID: "reader" }), null);
});

test("11: scoped elements, selection and navigation survive tab changes but not unload", async () => {
  const { api, win, a, b, calls } = setup();
  const seen = [];
  api.forEachLibraryView((v) => seen.push(v));
  assert.equal(seen.length, 3);
  assert.equal(
    api.getElementWindow({ documentGlobal: win, ownerGlobal: {} }),
    win,
  );
  assert.equal(api.getElementWindow({ ownerGlobal: win }), win);
  assert.equal(
    api.getElementWindow({ ownerDocument: { defaultView: win } }),
    win,
  );
  assert.equal(api.getActiveLibraryView(), a);
  assert.equal(api.getContextLibraryView(win, { tabID: "b" }), b);
  assert.equal(api.getViewElement(b, "button"), "bbutton");
  assert.equal(api.getViewRoot(b), b);
  assert.equal(api.getViewSelectedItems(b)[0], 6);
  assert.equal(api.getViewLibraryID(b), 6);
  b.collectionsView.getSelectedLibraryIDs = () => [5, 6];
  assert.equal(api.getViewLibraryID(b), null);
  win.ZoteroPane.libraryView = b;
  assert.equal(await api.selectItemInView(win, a, 42, true), true);
  assert.equal(calls[0][1].libraryView, a);
  assert.equal(calls[0][1].inLibraryRoot, true);
  a.isConnected = false;
  assert.equal(await api.selectItemInView(win, a, 42), false);
  assert.equal(calls.length, 1);
  b.loaded = false;
  assert.equal(api.getLibraryViews(win).length, 0);
  assert.equal(api.getActiveLibraryView(win), null);
});

test("hooks wait for startup, attach once per view and release remaining tabs on shutdown", async () => {
  const { api, win, a, b, Zotero, make } = setup();
  let release;
  Zotero.uiReadyPromise = new Promise((resolve) => {
    release = resolve;
  });
  const actions = [];
  const stubs = new Proxy(
    {},
    { get: (_, key) => (arg) => actions.push([key, arg]) },
  );
  const imports = new Proxy(
    { "./utils/libraryViews": api },
    {
      has: () => true,
      get: (modules, key) => modules[key] ?? stubs,
    },
  );
  const addon = { data: { config: { addonInstance: "test" } } };
  const hooks = loadModule(
    "src/hooks.ts",
    { Zotero, addon, ztoolkit: stubs },
    imports,
  ).default;
  const startup = hooks.onStartup();
  assert.equal(hooks.onStartup(), startup);
  const windowLoad = hooks.onMainWindowLoad(win);
  const load = hooks.onLibraryViewLoad(win, b);
  const stale = make("stale", 44);
  const pending = hooks.onLibraryViewLoad(win, stale);
  stale.loaded = false;
  hooks.onLibraryViewUnload(win, stale);
  assert.equal(actions.length, 0);
  release();
  await Promise.all([startup, windowLoad, load, pending]);
  const matching = (name) =>
    actions.filter(([key]) => key === name).map(([, arg]) => arg);
  const registered = matching("registerLabelOverlayForView");
  assert.equal(registered.length, 3);
  assert.equal(registered[1], a);
  assert.equal(registered[2], b);
  const replacement = make("b", 8);
  hooks.onLibraryViewUnload(win, b);
  hooks.onLibraryViewUnload(win, b);
  win.ZoteroPane.libraryViews = [a, replacement];
  await hooks.onLibraryViewLoad(win, b);
  await hooks.onLibraryViewLoad(win, replacement);
  assert.equal(matching("registerLabelOverlayForView")[3], replacement);
  await hooks.onShutdown();
  assert.equal(matching("unregisterLabelOverlayForView").length, 4);
  assert.equal(matching("unregisterToolsMenuForWindow").length, 2);
});

test("a preference pane registered after shutdown is immediately removed", async () => {
  const { api, Zotero } = setup();
  const removed = [];
  let finish, signal;
  const started = new Promise((resolve) => {
    signal = resolve;
  });
  Zotero.PreferencePanes = {
    register: () =>
      new Promise((resolve) => {
        finish = resolve;
        signal();
      }),
    unregister: (id) => removed.push(id),
  };
  const addon = {
    data: {
      config: { addonInstance: "test", addonRef: "myzot", addonID: "test" },
    },
  };
  const stubs = new Proxy({}, { get: () => () => {} });
  const globals = { Zotero, addon, rootURI: "example/", ztoolkit: stubs };
  const preferences = loadModule("src/modules/preferencesPane.ts", globals, {
    "./preferenceScript": {},
  });
  const imports = new Proxy(
    {
      "./utils/libraryViews": api,
      "./modules/preferencesPane": preferences,
    },
    {
      has: () => true,
      get: (modules, key) => modules[key] ?? stubs,
    },
  );
  const hooks = loadModule("src/hooks.ts", globals, imports).default;
  const startup = hooks.onStartup();
  await started;
  hooks.onShutdown();
  assert.deepEqual(removed, []);
  finish("late-pane");
  await startup;
  assert.deepEqual(removed, ["late-pane"]);
  assert.notEqual(addon.data.initialized, true);
});

test("overlay observers, listeners, timers and render guards belong to one tab", () => {
  const { api, win, a, b, Zotero } = setup();
  const timers = new Map();
  let serial = 0;
  win.setTimeout = (cb) => {
    timers.set(++serial, cb);
    return serial;
  };
  win.clearTimeout = (id) => timers.delete(id);
  const observed = new Set();
  win.MutationObserver = class {
    observe(root) {
      this.root = root;
      observed.add(root);
    }
    disconnect() {
      observed.delete(this.root);
    }
  };
  const render = () => {};
  for (const v of [a, b]) {
    v.box = { _renderInternal: render };
    v.handlers = new Map();
    v.addEventListener = (k, f) => v.handlers.set(k, f);
    v.removeEventListener = (k) => v.handlers.delete(k);
    v.querySelector = (id) =>
      id === "#zotero-editpane-info-box" ? v.box : null;
    v.querySelectorAll = () => [];
  }
  const overlay = loadModule(
    "src/labels/labelOverlay.ts",
    { Zotero },
    {
      "../utils/libraryViews": api,
      "./labelResolver": {},
      "../config/profileStore": {},
      "../modules/parentUriExtra": {},
      "../modules/parentUriRules": {},
      "../utils/prefs": {},
    },
  );
  overlay.registerLabelOverlayForWindow(win);
  assert.equal(observed.size, 2);
  a.handlers.get("command")({ target: { id: "item-type-menu" } });
  assert.equal(timers.size, 4);
  a.loaded = false;
  overlay.unregisterLabelOverlayForView(a);
  assert.equal(a.handlers.size, 0);
  assert.equal(a.box._renderInternal, render);
  assert.notEqual(b.box._renderInternal, render);
  assert.equal(timers.size, 1);
  assert.ok(observed.has("bzotero-item-pane"));
  overlay.unregisterLabelOverlayForView(b);
  assert.equal(timers.size, 0);
  assert.equal(observed.size, 0);
});

test("parent row selects in its own tab, reports refusal and skips unloaded rows", async () => {
  const { api, win, b, Zotero } = setup();
  const errors = [],
    calls = [];
  Zotero.logError = (e) => errors.push(e);
  const row = {
    documentGlobal: win,
    closest: (selector) =>
      selector === "library-view" ? b : { item: { getField() {} } },
  };
  const module = loadModule(
    "src/modules/parentInfoRow.ts",
    { Zotero },
    {
      "../utils/libraryViews": api,
      "./infoRowAnchor": { INFO_BOX_SELECTOR: "info-box" },
      "./parentLinkActions": {
        countParentLines: () => 1,
        getLinkedParent: () => ({ id: 42, getField: () => "Title" }),
        isLinkableChild: () => true,
      },
      "./parentUriChildSync": {
        selectParentItem: async (...args) => {
          calls.push(args);
          return false;
        },
      },
    },
  );
  assert.equal(module.openParentFromRow(row), true);
  await Promise.resolve();
  assert.equal(calls[0][1], b);
  assert.equal(errors.length, 1);
  b.loaded = false;
  assert.equal(module.openParentFromRow(row), false);
  assert.equal(calls.length, 1);
});

test("stopping dev overrides during startup does not restart the poll timer", async () => {
  let timers = 0;
  const overrides = loadModule(
    "src/modules/devLiveOverrides.ts",
    {
      __env__: "development",
      setInterval: () => ++timers,
    },
    {
      "../config/profileStore": {},
      "../utils/prefs": { getPref: () => "" },
      "./profileEffects": {},
    },
  );
  const pending = overrides.startDevLiveOverrides();
  overrides.stopDevLiveOverrides();
  await pending;
  assert.equal(timers, 0);
});

test("bootstrap loads scripts with explicit permission or legacy fallback and passes both hook arguments", async () => {
  const js = readFileSync(
    new URL("../addon/bootstrap.js", import.meta.url),
    "utf8",
  );
  for (const modern of [true, false]) {
    let target;
    const scriptloader = modern
      ? {
          loadSubScriptWithOptions(url, options) {
            assert.equal(options.allowUnsafeURL, true);
            target = options.target;
          },
        }
      : {
          loadSubScript(url, ctx) {
            target = ctx;
          },
        };
    const calls = [];
    const hooks = {
      onStartup() {},
      onLibraryViewLoad: (...args) => calls.push(args),
      onLibraryViewUnload: (...args) => calls.push(args),
    };
    const ctx = {
      Components: {
        classes: {
          "@mozilla.org/addons/addon-manager-startup;1": {
            getService: () => ({ registerChrome() {} }),
          },
        },
        interfaces: {},
      },
      Services: { io: { newURI: (s) => s }, scriptloader },
      Zotero: { __addonInstance__: { hooks } },
    };
    runInNewContext(js, ctx);
    await ctx.startup({ rootURI: "example/" });
    assert.equal(target._globalThis, target);
    const info = { window: {}, libraryView: {} };
    await ctx.onLibraryViewLoad(info);
    await ctx.onLibraryViewUnload(info);
    assert.equal(calls.length, 2);
    for (const args of calls) {
      assert.equal(args[0], info.window);
      assert.equal(args[1], info.libraryView);
    }
  }
});
