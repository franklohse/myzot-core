import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModule, testGetString } from "./reconcile-helpers.mjs";

const commands = ["show", "assign", "change", "unlink"];

function setup({ legacy = false } = {}) {
  const child = {
    id: 1,
    itemType: "chapter",
    libraryID: 7,
    getField: (name) => (name === "extra" ? state.extra : "Kapitel"),
  };
  const book = { id: 2, libraryID: 7, getField: () => "Altes Buch" };
  const next = { id: 3, libraryID: 7, getField: () => "Neues Buch" };
  const state = {
    extra: "parent-uri: old",
    selected: [child],
    editable: true,
    target: book,
    selection: [3],
    answer: 0,
    alerts: [],
    questions: [],
    changes: [],
    dialogs: [],
    shown: [],
    errors: [],
    result: { ok: true },
    check: { ok: true },
  };
  const entries = [];
  const pane = {
    getSelectedItems: () => state.selected,
    selectItem: async (id) => state.shown.push(id),
  };
  const win = {
    ZoteroPane: pane,
    openDialog(url, name, features, io) {
      state.dialogs.push({ url, features, io });
      state.duringDialog?.();
      io.dataOut = state.selection;
      io.deferred.resolve();
    },
  };
  const actions = {
    isLinkableChild: (item) => item.itemType === "chapter",
    hasParentLine: () => !!state.extra,
    countParentLines: () => (state.extra ? state.extra.split("\n").length : 0),
    getLinkedParent: () => state.target,
    checkParentCandidate: () => state.check,
    linkChildToParent: async (c, p) => {
      state.changes.push([c, p]);
      return state.result;
    },
    unlinkChildFromParent: async (c) => {
      state.changes.push([c]);
      return state.result;
    },
  };
  const globals = {
    addon: { data: { config: { addonID: "test", addonRef: "myzot" } } },
    Zotero: {
      MenuManager: legacy
        ? null
        : {
            registerMenu({ target, menus }) {
              assert.equal(target, "main/library/item");
              entries.push(...menus);
              return "native";
            },
            unregisterMenu(id) {
              assert.equal(id, "native");
              entries.length = 0;
            },
          },
      getMainWindow: () => win,
      Libraries: { get: () => ({ editable: state.editable }) },
      Items: {
        getAsync: async (ids) =>
          Array.isArray(ids)
            ? ids.map((id) => (id === 3 ? next : book))
            : ids === 3
              ? next
              : book,
      },
      Promise: {
        defer() {
          let resolve;
          const promise = new Promise((r) => (resolve = r));
          return { resolve, promise };
        },
      },
      logError: (e) => state.errors.push(e),
    },
    Services: {
      prompt: {
        alert: (_win, _title, text) => state.alerts.push(text),
        BUTTON_POS_0: 1,
        BUTTON_POS_1: 256,
        BUTTON_TITLE_IS_STRING: 127,
        BUTTON_POS_1_DEFAULT: 16777216,
        confirmEx(...args) {
          state.questions.push(args);
          return state.answer;
        },
      },
    },
    ztoolkit: {
      getGlobal: () => pane,
      Menu: {
        register(target, entry) {
          assert.equal(target, "item");
          entries.push(entry);
        },
        unregister(id) {
          entries.splice(
            entries.findIndex((e) => e.id === id),
            1,
          );
        },
      },
    },
  };
  const menu = loadModule("src/modules/parentLinkMenu.ts", globals, {
    "./parentLinkActions": actions,
    "./parentUriRules": {
      getRelationRuleForChildItem: () => ({ parentTypeName: "book" }),
    },
  });
  function install() {
    menu.registerParentLinkMenu(() => "Sammelband");
  }
  install();
  function context() {
    return {
      items: state.selected,
      menuElem: { ownerGlobal: win, setAttribute() {} },
      setVisible() {},
    };
  }
  function visible() {
    const labels = [];
    for (const entry of entries) {
      if (legacy) {
        if (!entry.isHidden()) labels.push(entry.label);
        continue;
      }
      let shown = false,
        label;
      const ctx = context();
      ctx.menuElem.setAttribute = (key, value) => {
        if (key === "label") label = value;
      };
      ctx.setVisible = (v) => (shown = v);
      entry.onShowing({}, ctx);
      if (shown) labels.push(label);
    }
    return commands.filter((c) =>
      labels.includes(testGetString("parent-menu-" + c)),
    );
  }
  async function run(command) {
    const entry = entries[commands.indexOf(command)];
    await (legacy ? entry.commandListener() : entry.onCommand({}, context()));
  }
  return {
    state,
    child,
    book,
    next,
    entries,
    visible,
    run,
    install,
    menu,
    win,
  };
}

test("main work commands depend on a single contribution and its actual links", async () => {
  for (const legacy of [false, true]) {
    const { state, child, book, entries, visible, run, install, menu } = setup({
      legacy,
    });
    assert.deepEqual(visible(), ["show", "change", "unlink"]);
    await run("show");
    assert.deepEqual(state.shown, [book.id]);
    state.target = null;
    assert.deepEqual(visible(), ["change", "unlink"]);
    state.extra += "\nparent-uri: two";
    assert.deepEqual(visible(), ["change", "unlink"]);
    state.extra = "";
    assert.deepEqual(visible(), ["assign"]);
    for (const selection of [[], [child, book], [book]]) {
      state.selected = selection;
      assert.deepEqual(visible(), []);
    }
    state.selected = [child];
    state.editable = false;
    assert.deepEqual(visible(), []);
    await run("assign");
    assert.equal(state.dialogs.length, 0);
    state.editable = true;
    child.deleted = true;
    assert.deepEqual(visible(), []);
    install();
    assert.equal(entries.length, 4);
    menu.unregisterParentLinkMenu();
    assert.equal(entries.length, 0);
    assert.deepEqual(state.errors, []);
  }
});

test("read-only libraries allow navigation but never writes", async () => {
  for (const legacy of [false, true]) {
    const { state, book, run, visible } = setup({ legacy });
    state.editable = false;
    assert.deepEqual(visible(), ["show"]);
    for (const command of commands) await run(command);
    assert.deepEqual(state.shown, [book.id]);
    assert.deepEqual(state.changes, []);
    assert.deepEqual(state.questions, []);
    assert.deepEqual(state.dialogs, []);
  }
});

test("assigning uses Zotero's single-item dialog scoped to the contribution's library", async () => {
  const { state, child, next, run } = setup();
  state.extra = "";
  state.target = null;
  await run("assign");
  assert.deepEqual(state.changes, [[child, next]]);
  assert.equal(state.questions.length, 1);
  assert.match(state.questions[0][2], /Neues Buch.*ersetzt/);
  assert.doesNotMatch(state.questions[0][2], /mehrere Hauptwerke/i);
  assert.equal(state.questions[0][4], "Zuordnen");
  const { url, io } = state.dialogs[0];
  assert.equal(url, "chrome://zotero/content/selectItemsDialog.xhtml");
  assert.equal(io.singleSelection, true);
  assert.equal(io.multiSelect, false);
  assert.equal(io.onlyRegularItems, true);
  assert.deepEqual([...io.filterLibraryIDs], [child.libraryID]);
});

test("cancelling first assignment preserves the contribution", async () => {
  for (const answer of [1, -1]) {
    const { state, run } = setup();
    state.extra = "";
    state.target = null;
    state.answer = answer;
    await run("assign");
    assert.deepEqual(state.changes, []);
    assert.deepEqual(state.alerts, []);
    assert.equal(state.questions[0][5], "Abbrechen");
  }
});

test("changing a main work confirms the chosen title, unlinking explains retained values", async () => {
  for (const command of ["change", "unlink"]) {
    for (const answer of [1, -1, 0]) {
      const { state, child, next, run } = setup();
      state.answer = answer;
      await run(command);
      assert.equal(state.questions.length, 1);
      assert.match(
        state.questions[0][2],
        command === "change" ? /Neues Buch/ : /bearbeiten.*Zugehörig/,
      );
      assert.equal(state.questions[0][5], "Abbrechen");
      assert.doesNotMatch(state.questions[0][2], /mehrere Hauptwerke/i);
      assert.deepEqual(
        state.changes,
        answer === 0 ? [command === "change" ? [child, next] : [child]] : [],
      );
    }
  }
});

test("multiple assignments get an explicit warning before replacing or removing all of them", async () => {
  for (const command of ["change", "unlink"]) {
    const { state, run } = setup();
    state.extra += "\nparent-uri: another";
    state.target = null;
    state.answer = 1;
    await run(command);
    assert.match(state.questions[0][2], /mehrere Hauptwerke/i);
    assert.match(state.questions[0][2], /alle bisherigen Zuordnungen/);
    assert.deepEqual(state.changes, []);
  }
});

test("cancelled selection, multiple results and a stale dialog never change a contribution", async () => {
  for (const selection of [null, [], [2, 3], [2]]) {
    const { state, run } = setup();
    state.selection = selection;
    if (!selection) state.duringDialog = () => (state.selected = []);
    await run("change");
    assert.deepEqual(state.changes, []);
    assert.equal(state.questions.length, 0);
    assert.deepEqual(state.alerts, []);
  }
  for (const change of [
    ({ state }) => (state.selected = []),
    ({ state }) => (state.editable = false),
    ({ state }) => (state.extra = "parent-uri: other"),
    ({ child }) => (child.dateModified = "2026-12-27 23:52:00"),
  ]) {
    const obj = setup();
    obj.state.duringDialog = () => change(obj);
    await obj.run("change");
    assert.deepEqual(obj.state.changes, []);
    assert.equal(obj.state.questions.length, 0);
    assert.equal(obj.state.alerts.length, 1);
    assert.match(obj.state.alerts[0], /nichts geändert|nicht bearbeiten/);
  }
  for (const close of [
    ({ menu }) => menu.unregisterParentLinkMenu(),
    ({ win }) => (win.closed = true),
  ]) {
    const obj = setup();
    obj.state.duringDialog = () => close(obj);
    await obj.run("change");
    assert.deepEqual(obj.state.changes, []);
    assert.deepEqual(obj.state.alerts, []);
  }
});

test("noParent does not suggest a command that may not be available", async () => {
  for (const command of ["assign", "change", "unlink"]) {
    const { state, run } = setup();
    if (command === "assign") {
      state.target = null;
      state.extra = "";
    }
    state.result = { ok: false, reason: "noParent" };
    await run(command);
    assert.equal(state.alerts.length, 1);
    assert.doesNotMatch(state.alerts[0], /Anderes Hauptwerk zuordnen/);
    assert.match(state.alerts[0], /Zuordnung/);
  }
});

test("candidate and save failures are explained without exposing internal names", async () => {
  for (const reason of [
    "wrongType",
    "wrongLibrary",
    "sameItem",
    "parentTrashed",
    "noParent",
    "notChild",
    "notEditable",
    "saveFailed",
  ]) {
    const { state, run } = setup();
    const save = reason === "saveFailed";
    state[save ? "result" : "check"] = { ok: false, reason };
    await run("change");
    assert.equal(state.alerts.length, 1);
    assert.ok(!state.alerts[0].includes(reason));
    if (reason === "wrongType") assert.match(state.alerts[0], /Sammelband/);
    assert.equal(state.changes.length, save ? 1 : 0);
    assert.equal(state.questions.length, save ? 1 : 0);
    assert.deepEqual(state.errors, []);
  }
});
