import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModule } from "./module-loader.mjs";

function makeItem(id, title) {
  return {
    id,
    itemTypeID: 1,
    getField: (name) => (name === "title" ? title : ""),
    getDisplayTitle: () => title,
    getCreators: () => [],
  };
}

function setup({ selected, paneItem, childScroll = false }) {
  const itemA = makeItem(1, "A");
  const itemB = makeItem(2, "B");
  const itemC = makeItem(3, "C");
  const items = { A: itemA, B: itemB, C: itemC };
  const env = { restored: [], invalidated: 0, ensured: 0, sorted: 0 };

  const originalSort = async function () {
    env.sorted++;
  };
  const originalInvalidate = function () {
    env.invalidated++;
  };
  const originalEnsure = function () {
    env.ensured++;
  };
  const tree = { invalidate: originalInvalidate };
  const itemsView = {
    // B before A: the grouping sorts these by title and so reorders them.
    _rows: [{ ref: itemB }, { ref: itemA }],
    tree,
    selection: { selectEventsSuppressed: false },
    sort: originalSort,
    ensureRowsAreVisible: originalEnsure,
    getSelectedObjects: () => selected.map((key) => items[key]),
    refreshRowMap() {},
    _restoreSelection(objects) {
      env.restored.push(objects.map((item) => item.id));
    },
  };
  const win = {
    ZoteroPane: { itemsView },
    document: {
      querySelector: (selector) =>
        selector === "#zotero-editpane-info-box"
          ? { item: paneItem ? items[paneItem] : undefined }
          : null,
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
  };
  const grouping = loadModule(
    "src/modules/itemListGrouping.ts",
    {
      Zotero: {
        Prefs: { get: () => true },
        ItemTypes: { getName: () => "book" },
        Items: {
          getSortTitle: (title) => title,
          getByLibraryAndKey: () => false,
        },
        getMainWindows: () => [win],
        logError: (error) => {
          throw error;
        },
      },
      addon: { data: { alive: true } },
    },
    {
      "../../package.json": { config: { prefsPrefix: "test" } },
      "./parentUriRules": {
        isSupportedChildItem: () => childScroll,
        getParentTypeIDForChildItem: () => null,
      },
      "./parentUriExtra": { extractParentURIsFromText: () => [] },
      "./caseTitleAutoFill": { refreshItemTreeRowCacheForView() {} },
    },
  );
  // Since Zotero 11 the hooks register each library view after the install;
  // the tests do both in one step (Zotero 10: the window's single pane).
  const installItemListGroupingPatch = () => {
    const result = grouping.installItemListGroupingPatch();
    grouping.registerItemListGroupingForWindow(win);
    return result;
  };
  return {
    env,
    grouping: { ...grouping, installItemListGroupingPatch },
    itemsView,
    tree,
    win,
    originalSort,
    originalInvalidate,
    originalEnsure,
  };
}

// --- V5: multiple selection ----------------------------------------------

test("reorder keeps a multiple selection instead of the info pane item", () => {
  const { env, grouping, tree, itemsView } = setup({
    selected: ["A", "B"],
    paneItem: "A",
  });
  grouping.installItemListGroupingPatch();
  tree.invalidate();

  assert.deepEqual(
    itemsView._rows.map((row) => row.ref.id),
    [1, 2],
    "rows were reordered",
  );
  // Both items are still selected, so nothing has to be restored; above all
  // the selection must not be narrowed down to the info pane item.
  assert.deepEqual(env.restored, []);
  assert.equal(env.invalidated, 1);
});

test("single selection still follows the info pane item", () => {
  // The list reports a stale item by index; the info pane item wins.
  const { env, grouping, tree } = setup({ selected: ["C"], paneItem: "A" });
  grouping.installItemListGroupingPatch();
  tree.invalidate();
  assert.deepEqual(
    env.restored.map((ids) => Array.from(ids)),
    [[1]],
  );
});

test("without an info pane item the list selection is used", () => {
  const { env, grouping, tree } = setup({ selected: ["C"], paneItem: null });
  grouping.installItemListGroupingPatch();
  tree.invalidate();
  // C is still selected after the reorder: nothing to restore.
  assert.deepEqual(env.restored, []);
});

// --- V6-C3: clean removal --------------------------------------------------

test("uninstall restores the originals when ours are still installed", () => {
  const s = setup({ selected: ["A"], paneItem: "A" });
  s.grouping.installItemListGroupingPatch();
  assert.notEqual(s.itemsView.sort, s.originalSort);
  assert.notEqual(s.tree.invalidate, s.originalInvalidate);
  assert.notEqual(s.itemsView.ensureRowsAreVisible, s.originalEnsure);

  s.grouping.uninstallItemListGroupingPatch();
  assert.equal(s.itemsView.sort, s.originalSort);
  assert.equal(s.tree.invalidate, s.originalInvalidate);
  assert.equal(s.itemsView.ensureRowsAreVisible, s.originalEnsure);
});

test("uninstall leaves a foreign wrapper in place and ours passes through", async () => {
  const s = setup({ selected: ["A"], paneItem: "A", childScroll: true });
  s.grouping.installItemListGroupingPatch();

  // Another add-on wraps our functions afterwards.
  const foreign = { sort: 0, invalidate: 0, ensure: 0 };
  const oursSort = s.itemsView.sort;
  const oursInvalidate = s.tree.invalidate;
  const oursEnsure = s.itemsView.ensureRowsAreVisible;
  const foreignSort = async (...args) => {
    foreign.sort++;
    return oursSort(...args);
  };
  const foreignInvalidate = (...args) => {
    foreign.invalidate++;
    return oursInvalidate(...args);
  };
  const foreignEnsure = (...args) => {
    foreign.ensure++;
    return oursEnsure(...args);
  };
  s.itemsView.sort = foreignSort;
  s.tree.invalidate = foreignInvalidate;
  s.itemsView.ensureRowsAreVisible = foreignEnsure;

  // While active, the child scroll guard swallows ensureRowsAreVisible.
  s.itemsView.ensureRowsAreVisible();
  assert.equal(s.env.ensured, 0);

  s.grouping.uninstallItemListGroupingPatch();
  assert.equal(s.itemsView.sort, foreignSort);
  assert.equal(s.tree.invalidate, foreignInvalidate);
  assert.equal(s.itemsView.ensureRowsAreVisible, foreignEnsure);

  // Ours, still inside the foreign chain, only passes through now.
  await s.itemsView.sort();
  s.tree.invalidate();
  s.itemsView.ensureRowsAreVisible();
  assert.equal(s.env.sorted, 1);
  assert.equal(s.env.invalidated, 1);
  assert.equal(s.env.ensured, 1);
  assert.deepEqual(
    s.itemsView._rows.map((row) => row.ref.id),
    [2, 1],
    "no grouping after uninstall",
  );
  assert.deepEqual(foreign, { sort: 1, invalidate: 1, ensure: 2 });
});
