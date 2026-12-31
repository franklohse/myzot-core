// Protection of the "parent-uri:" line in Extra (parentUriChildSync.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers";

import {
  createFakeLibrary,
  createRuleModule,
  loadModule,
} from "./reconcile-helpers.mjs";

const tick = () => new Promise((resolve) => setImmediate(resolve));

async function settle() {
  for (let i = 0; i < 30; i++) {
    await tick();
  }
}

function setup({ withUndo = true } = {}) {
  const lib = createFakeLibrary();
  const { Zotero } = lib;
  const rules = createRuleModule(Zotero);
  const alerts = [];
  let observer;
  Zotero.Notifier = {
    registerObserver(value) {
      observer = value;
      return "observer";
    },
    unregisterObserver() {},
  };
  Zotero.getMainWindow = () => ({});
  Zotero.Sync = { Runner: { syncInProgress: false } };
  const originalUndo = async function () {
    // Zotero delivers the notifications while undo() is still running.
    await tick();
    for (const [event, ids, extraData] of this.pending) {
      observer.notify(event, "item", ids, extraData);
    }
    this.pending = [];
    await tick();
    return true;
  };
  if (withUndo) {
    Zotero.UndoHistory = {
      pending: [],
      undo: originalUndo,
      redo: originalUndo,
    };
  }
  const sync = loadModule(
    "src/modules/parentUriChildSync.ts",
    {
      Zotero,
      Services: {
        prompt: { alert: (_win, _title, text) => alerts.push(text) },
      },
      addon: { data: { alive: true } },
    },
    {
      "./parentUriRules": rules,
      "../config/profileStore": { getActiveProfileRevision: () => 0 },
    },
  );
  sync.registerParentUriChildSync();

  const parent = lib.addItem({
    type: "book",
    fields: { title: "Festschrift", shortTitle: "FS", date: "2022" },
  });
  const other = lib.addItem({
    type: "book",
    fields: { title: "Handbuch", date: "2022" },
  });
  const child = lib.addItem({
    type: "bookSection",
    fields: { title: "Beitrag", bookTitle: "Festschrift", date: "2022" },
    extra: ["Seiten: 1-10", { parent }],
  });
  const parentLine = `parent-uri: ${lib.uriOf(parent)}`;
  const otherLine = `parent-uri: ${lib.uriOf(other)}`;

  const raw = async (event, ids, extraData) => {
    observer.notify(event, "item", ids, extraData);
    await settle();
  };
  // A user edit of Extra as Zotero reports it: `changed.extra` is the old value.
  const editExtra = async (item, nextExtra, extra = {}) => {
    const before = item.getField("extra");
    item.setField("extra", nextExtra);
    await raw("modify", [item.id], {
      [item.id]: { changed: { extra: before }, ...extra.perItem },
      ...extra.top,
    });
  };
  // The first event in a library builds the index.
  const warmUp = async () => {
    await raw("modify", [child.id], { [child.id]: { changed: { title: "" } } });
  };
  const saveCount = () => child.saveCalls;
  return {
    lib,
    Zotero,
    sync,
    alerts,
    raw,
    editExtra,
    warmUp,
    saveCount,
    parent,
    other,
    child,
    parentLine,
    otherLine,
    originalUndo,
  };
}

test("a removed parent line is put back and other edits of Extra stay", async () => {
  const t = setup();
  await t.warmUp();
  await t.editExtra(t.child, "Seiten: 1-12");
  assert.equal(t.child.getField("extra"), `Seiten: 1-12\n${t.parentLine}`);
  const options = t.child.saveOptions.at(-1);
  assert.equal(options.notifierData.parentUriChildSync, true);
  assert.equal(options.notifierData.parentUriChildSyncReason, "link-restore");
  assert.equal(t.alerts.length, 1);
  assert.match(t.alerts[0], /Festschrift/);
  t.sync.unregisterParentUriChildSync();
});

test("a changed or doubled parent line is put back", async () => {
  const t = setup();
  await t.warmUp();
  await t.editExtra(t.child, `Seiten: 1-10\n${t.otherLine}`);
  assert.equal(t.child.getField("extra"), `Seiten: 1-10\n${t.parentLine}`);

  await t.editExtra(t.child, `Seiten: 1-10\n${t.parentLine}\n${t.otherLine}`);
  assert.equal(t.child.getField("extra"), `Seiten: 1-10\n${t.parentLine}`);
  // Second hint within the cooldown is not shown.
  assert.equal(t.alerts.length, 1);
  t.sync.unregisterParentUriChildSync();
});

test("adding a line where none was is allowed", async () => {
  const t = setup();
  const loose = t.lib.addItem({
    type: "bookSection",
    fields: { title: "Lose", bookTitle: "Handbuch", date: "2022" },
    extra: "Seiten: 3",
  });
  await t.warmUp();
  await t.editExtra(loose, `Seiten: 3\n${t.parentLine}`);
  assert.equal(loose.getField("extra"), `Seiten: 3\n${t.parentLine}`);
  assert.equal(
    loose.saveOptions.some(
      (o) => o.notifierData?.parentUriChildSyncReason === "link-restore",
    ),
    false,
  );
  t.sync.unregisterParentUriChildSync();
});

test("first edit after a start: the old value Zotero reports is the known link", async () => {
  const t = setup();
  // No warm-up: the library is not indexed yet.
  await t.editExtra(t.child, "Seiten: 1-11");
  assert.equal(t.child.getField("extra"), `Seiten: 1-11\n${t.parentLine}`);
  assert.equal(t.alerts.length, 1);

  // Same after the index was reset (profile change).
  t.sync.refreshParentUriChildSync();
  await t.editExtra(t.child, `Seiten: 1-12\n${t.otherLine}`);
  assert.equal(t.child.getField("extra"), `Seiten: 1-12\n${t.parentLine}`);
  t.sync.unregisterParentUriChildSync();
});

test("first edit after a start: only an old value with exactly one usable line counts", async () => {
  const t = setup();
  // Two lines before the save: not certain, nothing is put back.
  t.child.setField("extra", `Seiten: 1-10\n${t.parentLine}\n${t.otherLine}`);
  await t.editExtra(t.child, "Seiten: 1-10");
  assert.equal(t.child.getField("extra"), "Seiten: 1-10");

  t.sync.refreshParentUriChildSync();
  t.child.setField("extra", `Seiten: 1-10\n${t.parentLine}`);
  t.parent.deleted = true;
  await t.editExtra(t.child, "Seiten: 1-11");
  assert.equal(t.child.getField("extra"), "Seiten: 1-11");

  // Sync downloads stay untouched as well.
  t.sync.refreshParentUriChildSync();
  t.parent.deleted = false;
  t.child.setField("extra", `Seiten: 1-10\n${t.parentLine}`);
  t.Zotero.Sync.Runner.syncInProgress = true;
  await t.editExtra(t.child, "Seiten: 1-12");
  assert.equal(t.child.getField("extra"), "Seiten: 1-12");
  assert.equal(t.alerts.length, 0);
  t.sync.unregisterParentUriChildSync();
});

test("nothing is put back if the old value does not match the index", async () => {
  const t = setup();
  await t.warmUp();
  // A change MyZot did not see: the index still knows the first main work.
  t.child.setField("extra", `Seiten: 1-10\n${t.otherLine}`);
  await t.editExtra(t.child, "Seiten: 1-10");
  assert.equal(t.child.getField("extra"), "Seiten: 1-10");
  assert.equal(t.alerts.length, 0);
  t.sync.unregisterParentUriChildSync();
});

test("sync, merge, trash and missing change information do not trigger", async () => {
  const t = setup();
  await t.warmUp();
  const start = t.saveCount();

  await t.editExtra(t.child, "Seiten: A", { top: { skipAutoSync: true } });
  assert.equal(t.child.getField("extra"), "Seiten: A");
  t.child.setField("extra", `Seiten: 1-10\n${t.parentLine}`);
  await t.warmUp();

  await t.editExtra(t.child, "Seiten: B", {
    perItem: { skipRenameFile: true },
  });
  assert.equal(t.child.getField("extra"), "Seiten: B");
  t.child.setField("extra", `Seiten: 1-10\n${t.parentLine}`);
  await t.warmUp();

  t.Zotero.Sync.Runner.syncInProgress = true;
  await t.editExtra(t.child, "Seiten: C");
  t.Zotero.Sync.Runner.syncInProgress = false;
  assert.equal(t.child.getField("extra"), "Seiten: C");
  t.child.setField("extra", `Seiten: 1-10\n${t.parentLine}`);
  await t.warmUp();

  await t.raw("removeDuplicatesMaster", [t.child.id], null);
  await t.editExtra(t.child, "Seiten: D");
  assert.equal(t.child.getField("extra"), "Seiten: D");
  t.child.setField("extra", `Seiten: 1-10\n${t.parentLine}`);
  await t.warmUp();

  await t.editExtra(t.child, "Seiten: E", { perItem: { changed: {} } });
  assert.equal(t.child.getField("extra"), "Seiten: E");
  t.child.setField("extra", `Seiten: 1-10\n${t.parentLine}`);
  await t.warmUp();

  const before = t.child.getField("extra");
  t.child.setField("extra", "Seiten: F");
  await t.raw("modify", [t.child.id], {
    [t.child.id]: { changed: { extra: before, deleted: false } },
  });
  assert.equal(t.child.getField("extra"), "Seiten: F");

  assert.equal(
    t.child.saveOptions
      .slice(start)
      .some((o) => o.notifierData?.parentUriChildSyncReason === "link-restore"),
    false,
  );
  assert.equal(t.alerts.length, 0);
  t.sync.unregisterParentUriChildSync();
});

test("Zotero's own undo does not trigger, and the wrapper is removed again", async () => {
  const t = setup();
  await t.warmUp();
  const before = t.child.getField("extra");
  t.child.setField("extra", "Seiten: 1-10");
  t.Zotero.UndoHistory.pending.push([
    "modify",
    [t.child.id],
    { [t.child.id]: { changed: { extra: before } } },
  ]);
  await t.Zotero.UndoHistory.undo();
  await settle();
  assert.equal(t.child.getField("extra"), "Seiten: 1-10");
  assert.equal(t.alerts.length, 0);

  // Outside of undo the same edit is protected.
  t.child.setField("extra", before);
  await t.warmUp();
  await t.editExtra(t.child, "Seiten: 1-10");
  assert.equal(t.child.getField("extra"), `Seiten: 1-10\n${t.parentLine}`);

  assert.notEqual(t.Zotero.UndoHistory.undo, t.originalUndo);
  t.sync.unregisterParentUriChildSync();
  assert.ok(t.Zotero.UndoHistory.undo === t.originalUndo);
  assert.ok(t.Zotero.UndoHistory.redo === t.originalUndo);
});

test("a main work in the trash, elsewhere or missing is not put back", async () => {
  const t = setup();
  await t.warmUp();
  t.parent.deleted = true;
  await t.editExtra(t.child, "Seiten: 1");
  assert.equal(t.child.getField("extra"), "Seiten: 1");

  const t2 = setup();
  await t2.warmUp();
  t2.lib.items.delete(t2.parent.id);
  await t2.editExtra(t2.child, "Seiten: 2");
  assert.equal(t2.child.getField("extra"), "Seiten: 2");
  t.sync.unregisterParentUriChildSync();
  t2.sync.unregisterParentUriChildSync();
});

test("link commands: unlink only updates the index, relink is taken over", async () => {
  const t = setup();
  await t.warmUp();
  const { sync } = t;
  assert.equal(sync.LINK_ACTION_REASON_PREFIX, "link-action:");
  assert.deepEqual(
    { ...sync.buildLinkActionNotifierData("unlink") },
    {
      parentUriChildSync: true,
      parentUriChildSyncReason: "link-action:unlink",
    },
  );

  // relink: the new main work becomes the protected one.
  let before = t.child.getField("extra");
  t.child.setField("extra", `Seiten: 1-10\n${t.otherLine}`);
  await t.raw("modify", [t.child.id], {
    [t.child.id]: {
      changed: { extra: before },
      ...sync.buildLinkActionNotifierData("relink"),
    },
  });
  assert.equal(t.child.getField("extra"), `Seiten: 1-10\n${t.otherLine}`);
  await t.editExtra(t.child, "Seiten: 1-10");
  assert.equal(t.child.getField("extra"), `Seiten: 1-10\n${t.otherLine}`);

  // unlink: line gone, no lock enforcement, and nothing is put back later.
  before = t.child.getField("extra");
  t.child.setField("extra", "Seiten: 1-10");
  t.child.setField("bookTitle", "Falsch");
  const saves = t.saveCount();
  await t.raw("modify", [t.child.id], {
    [t.child.id]: {
      changed: { extra: before },
      ...sync.buildLinkActionNotifierData("unlink"),
    },
  });
  assert.equal(t.saveCount(), saves);
  assert.equal(t.child.getField("bookTitle"), "Falsch");
  await t.editExtra(t.child, "Seiten: 1-11");
  assert.equal(t.child.getField("extra"), "Seiten: 1-11");
  t.sync.unregisterParentUriChildSync();
});

test("link command 'related' is ignored, also on the main work", async () => {
  const t = setup();
  await t.warmUp();
  t.parent.setField("title", "Festschrift, neu");
  await t.raw("modify", [t.parent.id], {
    [t.parent.id]: {
      changed: { title: "Festschrift" },
      ...t.sync.buildLinkActionNotifierData("related"),
    },
  });
  assert.equal(t.child.getField("bookTitle"), "Festschrift");

  // The reason alone is enough, also without parentUriChildSync.
  await t.raw("modify", [t.parent.id], {
    [t.parent.id]: {
      changed: { title: "Festschrift" },
      parentUriChildSyncReason: "link-action:related",
    },
  });
  assert.equal(t.child.getField("bookTitle"), "Festschrift");

  // Without the marker the contribution follows its main work.
  await t.raw("modify", [t.parent.id], {
    [t.parent.id]: { changed: { title: "Festschrift" } },
  });
  assert.equal(t.child.getField("bookTitle"), "Festschrift, neu");
  t.sync.unregisterParentUriChildSync();
});

test("the own restore save does not start another round", async () => {
  const t = setup();
  await t.warmUp();
  await t.editExtra(t.child, "Seiten: 1-12");
  const saves = t.saveCount();
  const { notifierData } = t.child.saveOptions.at(-1);
  await t.raw("modify", [t.child.id], {
    [t.child.id]: { changed: { extra: "Seiten: 1-12" }, ...notifierData },
  });
  assert.equal(t.saveCount(), saves);
  assert.equal(t.alerts.length, 1);
  t.sync.unregisterParentUriChildSync();
});
