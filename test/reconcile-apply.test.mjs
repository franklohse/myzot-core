import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { loadModule, loadReconcileModules } from "./reconcile-helpers.mjs";

function setup(options = {}) {
  const modules = loadReconcileModules(options);
  const { Zotero, lib } = modules;
  const files = new Map();
  Zotero.DataDirectory = { dir: "data" };
  Zotero.File = {
    pathToFile(dir) {
      let path = dir;
      return {
        append(name) {
          path += `/${name}`;
        },
        get path() {
          return path;
        },
        exists: () => files.has(path),
        remove: () => files.delete(path),
      };
    },
    getContentsAsync: async (path) => files.get(path),
    putContentsAsync: async (path, data) => {
      if (options.journalFails) {
        throw new Error("disk full");
      }
      files.set(path, data);
    },
  };
  const apply = loadModule(
    "src/modules/reconcile/reconcileApply.ts",
    { Zotero },
    modules.imports,
  );
  const book = (fields, extra = {}) =>
    lib.addItem({ type: "book", fields, ...extra });
  const section = (fields, extra = {}) =>
    lib.addItem({ type: "bookSection", fields, ...extra });
  const plan = () => modules.plan.buildReconcilePlan(lib.libraryID);
  const run = async (decisions) =>
    apply.applyReconcileDecisions(await plan(), {
      children: [],
      drafts: [],
      parentFills: [],
      ...decisions,
    });
  return { ...modules, apply, files, book, section, plan, run };
}

const editor = (lastName) => ({
  creatorType: "editor",
  firstName: "A.",
  lastName,
});
const author = (lastName) => ({
  creatorType: "author",
  firstName: "B.",
  lastName,
});
const plain = (value) => JSON.parse(JSON.stringify(value));
const creatorNames = (item) =>
  plain(item.getCreatorsJSON()).map(
    (creator) => `${creator.creatorType}:${creator.lastName}`,
  );
const reasons = (item) =>
  item.saveOptions.map(
    (options) => options?.notifierData?.parentUriChildSyncReason,
  );
const totalSaves = (lib) =>
  Array.from(lib.items.values()).reduce((sum, item) => sum + item.saveCalls, 0);

test("linking writes the parent link and the parent's values, undo takes both back", async () => {
  const t = setup();
  const parent = t.book(
    { title: "Festschrift Muster", date: "2021", place: "München" },
    { creators: [editor("Schoch")] },
  );
  const child = t.section(
    { title: "Mein Beitrag", bookTitle: "Festschrift Muster", date: "2019" },
    { creators: [author("Mustermann")], extra: "DOI: 10.1/x\nNotiz: bleibt" },
  );
  const before = totalSaves(t.lib);
  const parentSaves = parent.saveCalls;

  const plan = await t.plan();
  const entry = plan.childCases.find((c) => c.childID === child.id);
  assert.equal(entry.group, "auto");
  assert.equal(entry.recommendedParentID, parent.id);

  const result = await t.apply.applyReconcileDecisions(plan, {
    children: [{ childID: child.id, action: "link", parentID: parent.id }],
    drafts: [],
    parentFills: [],
  });
  assert.deepEqual(
    [result.linked, result.updated, result.failed.length, result.undoAvailable],
    [1, 0, 0, true],
  );
  assert.equal(
    child.getField("extra"),
    `DOI: 10.1/x\nNotiz: bleibt\nparent-uri: ${t.lib.uriOf(parent)}`,
  );
  assert.equal(child.getField("date"), "2021");
  assert.equal(child.getField("place"), "München");
  assert.equal(child.getField("title"), "Mein Beitrag");
  assert.deepEqual(creatorNames(child), ["author:Mustermann", "editor:Schoch"]);
  // The contribution, and the parent for the related link on its side.
  assert.equal(totalSaves(t.lib), before + 2);
  assert.deepEqual(reasons(child).slice(-1), ["reconcile-link"]);
  assert.equal(parent.saveCalls, parentSaves + 1);
  assert.deepEqual(reasons(parent).slice(-1), ["reconcile-parent"]);
  assert.equal(
    parent.saveOptions.at(-1).skipDateModifiedUpdate,
    true,
    "a related link does not count as a change of the parent's data",
  );
  assert.equal(child.saveOptions.at(-1).skipDateModifiedUpdate, undefined);
  assert.deepEqual(child.relatedItems, [parent.key]);
  assert.deepEqual(parent.relatedItems, [child.key]);

  // A second check finds nothing left to do for this contribution.
  assert.equal(
    (await t.plan()).childCases.some((c) => c.childID === child.id),
    false,
  );

  const info = await t.apply.getUndoInfo();
  assert.equal(info.libraryID, t.lib.libraryID);
  // The contribution and its parent.
  assert.equal(info.changedItems, 2);

  const undo = await t.apply.undoLastReconcile();
  assert.deepEqual(
    [undo.restoredItems, undo.trashedParents, undo.skipped.length],
    [2, 0, 0],
  );
  assert.deepEqual(child.relatedItems, []);
  assert.deepEqual(parent.relatedItems, []);
  assert.equal(child.getField("extra"), "DOI: 10.1/x\nNotiz: bleibt");
  assert.equal(child.getField("date"), "2019");
  assert.equal(child.getField("place"), "");
  assert.deepEqual(creatorNames(child), ["author:Mustermann"]);
  assert.equal(await t.apply.getUndoInfo(), null);
});

test("without a decision nothing is saved and nothing can be undone", async () => {
  const t = setup();
  t.book({ title: "Festschrift Muster", date: "2021" });
  t.section({ title: "Beitrag", bookTitle: "Festschrift Muster" });
  const before = totalSaves(t.lib);

  const result = await t.run({});
  assert.deepEqual(plain(result), {
    linked: 0,
    updated: 0,
    createdParents: 0,
    completedParents: 0,
    restoredParents: 0,
    changes: [],
    failed: [],
    undoAvailable: false,
  });
  assert.equal(totalSaves(t.lib), before);
  assert.equal(t.files.size, 0);
});

test("an empty parent value never empties the contribution", async () => {
  const t = setup();
  const parent = t.book({ title: "Sammelband", date: "" });
  const child = t.section({
    title: "Beitrag",
    bookTitle: "Sammelband",
    date: "2020",
    place: "Berlin",
    edition: "2",
  });
  const result = await t.run({
    children: [{ childID: child.id, action: "link", parentID: parent.id }],
  });
  assert.equal(result.linked, 1);
  assert.equal(child.getField("date"), "2020");
  assert.equal(child.getField("place"), "Berlin");
  assert.equal(child.getField("edition"), "2");
});

test("deselected fields of a contribution stay untouched", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022", place: "Bonn" });
  const child = t.section(
    {
      title: "Beitrag",
      bookTitle: "Band",
      date: "2018",
      place: "Köln",
    },
    { extra: { parent } },
  );
  const plan = await t.plan();
  const entry = plan.childCases.find((c) => c.childID === child.id);
  assert.equal(entry.problem, "differs");
  assert.deepEqual(
    plain(entry.changesByParentID[parent.id])
      .map((change) => change.field)
      .sort(),
    ["date", "place", "relation:parent"],
  );

  const result = await t.apply.applyReconcileDecisions(plan, {
    children: [
      {
        childID: child.id,
        action: "link",
        parentID: parent.id,
        skipFields: ["date"],
      },
    ],
    drafts: [],
    parentFills: [],
  });
  assert.deepEqual([result.linked, result.updated], [0, 1]);
  assert.equal(child.getField("date"), "2018");
  assert.equal(child.getField("place"), "Bonn");
});

test("a missing parent is created once from the edited draft and can be undone", async () => {
  const t = setup();
  const first = t.section(
    { title: "Erster", bookTitle: "Handbuch X", date: "2020", place: "Bonn" },
    { creators: [author("Eins"), editor("Hrsg")], collections: [5] },
  );
  const second = t.section(
    { title: "Zweiter", bookTitle: "Handbuch X" },
    { creators: [author("Zwei")], collections: [6] },
  );
  const plan = await t.plan();
  assert.equal(plan.drafts.length, 1);
  const draft = plan.drafts[0];
  assert.deepEqual(plain(draft.childIDs).sort(), [first.id, second.id].sort());
  const itemsBefore = t.lib.items.size;

  const result = await t.apply.applyReconcileDecisions(plan, {
    children: [first, second].map((item) => ({
      childID: item.id,
      action: "create",
      draftID: draft.draftID,
    })),
    drafts: [
      { draftID: draft.draftID, values: { title: " Handbuch X, Band 1 " } },
    ],
    parentFills: [],
  });
  assert.deepEqual(
    [result.createdParents, result.linked, result.failed.length],
    [1, 2, 0],
  );
  assert.equal(t.lib.items.size, itemsBefore + 1);
  const parent = Array.from(t.lib.items.values()).find(
    (item) => item.itemType === "book",
  );
  assert.equal(parent.getField("title"), "Handbuch X, Band 1");
  assert.equal(parent.getField("date"), "2020");
  assert.equal(parent.getField("place"), "Bonn");
  assert.deepEqual(creatorNames(parent), ["editor:Hrsg"]);
  assert.deepEqual(plain(parent.getCollections()).sort(), [5, 6]);
  // Created, then saved once more for the links to both contributions.
  assert.deepEqual(reasons(parent), ["reconcile-parent", "reconcile-parent"]);
  assert.deepEqual(parent.relatedItems.sort(), [first.key, second.key].sort());
  for (const child of [first, second]) {
    assert.equal(child.getField("extra"), `parent-uri: ${t.lib.uriOf(parent)}`);
    assert.equal(child.getField("bookTitle"), "Handbuch X, Band 1");
    assert.equal(child.getField("date"), "2020");
  }
  assert.deepEqual(creatorNames(second), ["author:Zwei", "editor:Hrsg"]);

  const undo = await t.apply.undoLastReconcile();
  assert.deepEqual(
    [undo.restoredItems, undo.trashedParents, undo.skipped.length],
    [2, 1, 0],
  );
  assert.equal(parent.deleted, true);
  assert.deepEqual(parent.relatedItems, [], "no link left in the trash");
  assert.deepEqual(first.relatedItems, []);
  assert.equal(first.getField("extra"), "");
  assert.equal(second.getField("extra"), "");
  assert.equal(second.getField("bookTitle"), "Handbuch X");
  assert.equal(second.getField("date"), "");
  assert.deepEqual(creatorNames(second), ["author:Zwei"]);
});

test("a draft without title creates nothing and leaves the contributions alone", async () => {
  const t = setup();
  const child = t.section({ title: "Beitrag", bookTitle: "Handbuch Y" });
  const plan = await t.plan();
  const before = totalSaves(t.lib);
  const itemsBefore = t.lib.items.size;

  const result = await t.apply.applyReconcileDecisions(plan, {
    children: [
      { childID: child.id, action: "create", draftID: plan.drafts[0].draftID },
    ],
    drafts: [{ draftID: plan.drafts[0].draftID, values: { title: "  " } }],
    parentFills: [],
  });
  assert.equal(result.createdParents, 0);
  assert.deepEqual(
    plain(result.failed).map((failure) => [failure.itemID, failure.reason]),
    [[child.id, "parentNotCreated"]],
  );
  assert.equal(t.lib.items.size, itemsBefore);
  assert.equal(totalSaves(t.lib), before);
  assert.equal(child.getField("extra"), "");
  assert.equal(result.undoAvailable, false);
});

test("a parent Zotero cannot create is reported with its reason for every contribution", async () => {
  const t = setup();
  const first = t.section({ title: "Erster", bookTitle: "Handbuch Z" });
  const second = t.section({ title: "Zweiter", bookTitle: "Handbuch Z" });
  const plan = await t.plan();
  const draftID = plan.drafts[0].draftID;
  const before = totalSaves(t.lib);
  const itemsBefore = t.lib.items.size;
  // Only items created during the run are built from this class.
  t.Zotero.Item.prototype.saveTx = async () => {
    throw new Error("no space left");
  };

  const result = await t.apply.applyReconcileDecisions(plan, {
    children: [first, second].map((item) => ({
      childID: item.id,
      action: "create",
      draftID,
    })),
    drafts: [],
    parentFills: [],
  });
  assert.deepEqual(
    plain(result.failed).map((failure) => [
      failure.itemID,
      failure.reason,
      failure.detail,
    ]),
    [
      [first.id, "parentNotCreated", "no space left"],
      [second.id, "parentNotCreated", "no space left"],
    ],
  );
  assert.equal(result.createdParents, 0);
  assert.equal(t.lib.items.size, itemsBefore);
  assert.equal(totalSaves(t.lib), before);
  assert.equal(first.getField("extra"), "");
  assert.equal(result.undoAvailable, false);
});

test("completing a parent never replaces its values and reaches its contributions", async () => {
  const t = setup();
  const parent = t.book({ title: "Kommentar", date: "2023" });
  const withPlace = t.section(
    {
      title: "A",
      bookTitle: "Kommentar",
      date: "2023",
      place: "München",
    },
    { extra: { parent } },
  );
  const withoutPlace = t.section(
    {
      title: "B",
      bookTitle: "Kommentar",
      date: "2023",
    },
    { extra: { parent } },
  );
  const otherPlace = t.section(
    {
      title: "C",
      bookTitle: "Kommentar",
      date: "2023",
      place: "Berlin",
    },
    { extra: { parent } },
  );
  const plan = await t.plan();
  const fill = plan.parentFills.find((entry) => entry.parentID === parent.id);
  assert.ok(fill.fields.some((field) => field.field === "place"));

  const result = await t.apply.applyReconcileDecisions(plan, {
    children: [],
    drafts: [],
    parentFills: [
      {
        parentID: parent.id,
        values: {
          place: "München",
          date: "1999",
          title: "Anders",
          edition: "",
        },
      },
    ],
  });
  assert.deepEqual(
    [result.completedParents, result.updated, result.failed.length],
    [1, 2, 0],
  );
  assert.equal(parent.getField("place"), "München");
  assert.equal(parent.getField("date"), "2023");
  assert.equal(parent.getField("title"), "Kommentar");
  assert.equal(parent.getField("edition"), "");
  assert.equal(withPlace.getField("place"), "München");
  assert.equal(withoutPlace.getField("place"), "München");
  assert.equal(otherPlace.getField("place"), "München");
  assert.deepEqual(reasons(parent).slice(-1), ["reconcile-parent"]);

  const undo = await t.apply.undoLastReconcile();
  assert.deepEqual([undo.restoredItems, undo.skipped.length], [3, 0]);
  assert.equal(parent.getField("place"), "");
  assert.equal(withoutPlace.getField("place"), "");
  assert.equal(otherPlace.getField("place"), "Berlin");
  assert.equal(withPlace.getField("place"), "München");
});

test("a parent in the trash is restored only on request", async () => {
  const t = setup();
  const parent = t.book({ title: "Altband", date: "2001" }, { deleted: true });
  const child = t.section(
    {
      title: "Beitrag",
      bookTitle: "Altband",
      date: "2001",
    },
    { extra: { parent } },
  );
  const plan = await t.plan();
  const entry = plan.childCases.find((c) => c.childID === child.id);
  assert.equal(entry.problem, "trashedParent");
  assert.notEqual(entry.group, "auto");

  const result = await t.apply.applyReconcileDecisions(plan, {
    children: [{ childID: child.id, action: "restoreParent" }],
    drafts: [],
    parentFills: [],
  });
  assert.equal(result.restoredParents, 1);
  assert.equal(result.failed.length, 0);
  assert.equal(parent.deleted, false);
  // The contribution now also lists the restored parent as related.
  assert.deepEqual(child.relatedItems, [parent.key]);

  const undo = await t.apply.undoLastReconcile();
  assert.equal(undo.restoredItems, 2);
  assert.equal(parent.deleted, true);
  assert.deepEqual(child.relatedItems, []);
});

test("a read-only library is not touched", async () => {
  const t = setup({ library: { editable: false } });
  const parent = t.book({ title: "Band", date: "2022" });
  const child = t.section({ title: "Beitrag", bookTitle: "Band" });
  const before = totalSaves(t.lib);
  const result = await t.run({
    children: [{ childID: child.id, action: "link", parentID: parent.id }],
  });
  assert.deepEqual(
    plain(result.failed).map((failure) => failure.reason),
    ["readOnly"],
  );
  assert.equal(result.linked, 0);
  assert.equal(totalSaves(t.lib), before);
  assert.equal(child.getField("extra"), "");
});

test("a failed save leaves that contribution unchanged and the others are still saved", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  const broken = t.section({ title: "Kaputt", bookTitle: "Band", date: "1" });
  const fine = t.section({ title: "Heil", bookTitle: "Band" });
  broken.saveTx = async () => {
    throw new Error("save failed");
  };
  const result = await t.run({
    children: [broken, fine].map((item) => ({
      childID: item.id,
      action: "link",
      parentID: parent.id,
    })),
  });
  assert.equal(result.linked, 1);
  assert.deepEqual(
    plain(result.failed).map((failure) => [failure.itemID, failure.reason]),
    [[broken.id, "saveFailed"]],
  );
  assert.equal(broken.getField("extra"), "");
  assert.equal(broken.getField("date"), "1");
  assert.equal(fine.getField("date"), "2022");
  assert.deepEqual(parent.relatedItems, [fine.key], "only what was saved");
  assert.equal((await t.apply.getUndoInfo()).changedItems, 2);
});

test("items that fit no rule, are gone or belong elsewhere are refused", async () => {
  const t = setup();
  const article = t.lib.addItem({
    type: "journalArticle",
    fields: { title: "Band" },
  });
  const parent = t.book({ title: "Band" });
  const child = t.section({ title: "Beitrag", bookTitle: "Band" });
  const trashedChild = t.section(
    { title: "Weg", bookTitle: "Band" },
    { deleted: true },
  );
  const otherLibrary = t.lib.addLibrary({ name: "Gruppe" });
  const foreign = otherLibrary.addItem({
    type: "book",
    fields: { title: "Band" },
  });
  const before = totalSaves(t.lib);

  const result = await t.run({
    children: [
      { childID: child.id, action: "link", parentID: article.id },
      { childID: child.id, action: "link", parentID: foreign.id },
      { childID: child.id, action: "link", parentID: 99999 },
      { childID: child.id, action: "link" },
      { childID: trashedChild.id, action: "link", parentID: parent.id },
      { childID: 88888, action: "link", parentID: parent.id },
    ],
  });
  assert.deepEqual(
    plain(result.failed).map((failure) => failure.reason),
    [
      "parentMissing",
      "parentMissing",
      "parentMissing",
      "parentMissing",
      "itemMissing",
      "itemMissing",
    ],
  );
  assert.equal(totalSaves(t.lib), before);
  assert.equal(child.getField("extra"), "");
});

test("undo keeps what was edited after the run", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022", place: "Bonn" });
  const child = t.section({
    title: "Beitrag",
    bookTitle: "Band",
    date: "2018",
  });
  await t.run({
    children: [{ childID: child.id, action: "link", parentID: parent.id }],
  });
  assert.equal(child.getField("date"), "2022");

  child.setField("date", "2024");
  const undo = await t.apply.undoLastReconcile();
  assert.deepEqual(
    plain(undo.skipped).map((entry) => entry.itemID),
    [child.id],
  );
  assert.equal(undo.restoredItems, 2);
  assert.equal(child.getField("date"), "2024");
  assert.equal(child.getField("place"), "");
  assert.equal(child.getField("extra"), "");
  assert.equal(await t.apply.getUndoInfo(), null);
});

test("an existing other link is replaced, further lines in Extra survive", async () => {
  const t = setup();
  const right = t.book({ title: "Band", date: "2022" });
  const child = t.section({
    title: "Beitrag",
    bookTitle: "Band",
    date: "2022",
    extra:
      "Zeile 1\nparent-uri: http://zotero.org/users/1/items/GONE\n\nZeile 2",
  });
  const plan = await t.plan();
  assert.equal(
    plan.childCases.find((c) => c.childID === child.id).problem,
    "brokenLink",
  );
  const result = await t.apply.applyReconcileDecisions(plan, {
    children: [{ childID: child.id, action: "link", parentID: right.id }],
    drafts: [],
    parentFills: [],
  });
  assert.equal(result.linked, 1);
  assert.equal(
    child.getField("extra"),
    `Zeile 1\n\nZeile 2\nparent-uri: ${t.lib.uriOf(right)}`,
  );
});

test("a failing undo log is reported but does not lose the saved changes", async () => {
  const t = setup({ journalFails: true });
  const parent = t.book({ title: "Band", date: "2022" });
  const child = t.section({ title: "Beitrag", bookTitle: "Band" });
  const result = await t.run({
    children: [{ childID: child.id, action: "link", parentID: parent.id }],
  });
  assert.equal(result.linked, 1);
  assert.equal(result.undoAvailable, false);
  assert.equal(t.lib.errors.length, 1);
});

test("a single-field author keeps its name when the editors are added", async () => {
  const t = setup();
  const parent = t.book(
    { title: "Festschrift Muster", date: "2002" },
    {
      creators: [editor("Wank"), { creatorType: "editor", name: "Institut" }],
    },
  );
  const child = t.section(
    { title: "Mein Beitrag", date: "2002" },
    {
      creators: [{ creatorType: "author", name: "Wacke" }],
      extra: { parent },
    },
  );
  // As in Zotero: no `name` property, the single name sits in lastName.
  assert.deepEqual(plain(child.getCreators()[0]), {
    creatorTypeID: child.getCreators()[0].creatorTypeID,
    fieldMode: 1,
    firstName: "",
    lastName: "Wacke",
  });

  const result = await t.run({
    children: [{ childID: child.id, action: "link", parentID: parent.id }],
  });
  assert.deepEqual(plain(result.failed), []);
  assert.deepEqual(plain(result.changes), [
    { itemID: child.id, title: "Mein Beitrag", kind: "updated" },
  ]);
  assert.deepEqual(
    plain(child.getCreatorsJSON()).map((creator) => creator.name ?? ""),
    ["Wacke", "", "Institut"],
  );
  assert.deepEqual(plain((await t.apply.getUndoInfo()).titles), [
    "Mein Beitrag",
    "Festschrift Muster",
  ]);

  await t.apply.undoLastReconcile();
  assert.deepEqual(plain(child.getCreatorsJSON()), [
    { creatorType: "author", name: "Wacke" },
  ]);
});

test("a refused save is reported with its reason and restores the entry in memory", async () => {
  const t = setup();
  const parent = t.book(
    { title: "Festschrift Muster", date: "2002" },
    { creators: [editor("Wank")] },
  );
  const child = t.section(
    { title: "Mein Beitrag", date: "2002" },
    { creators: [{ creatorType: "author", name: "Wacke" }], extra: { parent } },
  );
  const original = child.saveTx;
  child.saveTx = async () => {
    throw new Error("database is locked");
  };

  const result = await t.run({
    children: [{ childID: child.id, action: "link", parentID: parent.id }],
  });
  child.saveTx = original;
  assert.deepEqual(plain(result.failed), [
    {
      itemID: child.id,
      title: "Mein Beitrag",
      reason: "saveFailed",
      detail: "database is locked",
    },
  ]);
  assert.deepEqual(plain(result.changes), []);
  assert.deepEqual(plain(child.getCreatorsJSON()), [
    { creatorType: "author", name: "Wacke" },
  ]);
  assert.equal(await t.apply.getUndoInfo(), null);
});

test("an entry left with a nameless person in memory is read again and then saved", async () => {
  const t = setup();
  const parent = t.book(
    { title: "Festschrift Muster", date: "2002" },
    { creators: [editor("Wank")] },
  );
  const child = t.section(
    { title: "Mein Beitrag", date: "2002" },
    { creators: [{ creatorType: "author", name: "Wacke" }], extra: { parent } },
  );
  // What an earlier failed change left behind: the name is gone in memory
  // only, the saved entry still has it.
  const saved = plain(child.getCreatorsJSON());
  let reloads = 0;
  child.reload = async (dataTypes, reloadUnchanged) => {
    assert.deepEqual([dataTypes, reloadUnchanged], [null, true]);
    reloads++;
    child.setCreators(saved);
  };
  child._creators[0].lastName = "";

  const plan = await t.plan();
  assert.equal(reloads, 1);
  assert.equal(
    plan.childCases.find((entry) => entry.childID === child.id).child.creators,
    "Wacke",
  );

  const result = await t.apply.applyReconcileDecisions(plan, {
    children: [{ childID: child.id, action: "link", parentID: parent.id }],
    drafts: [],
    parentFills: [],
  });
  assert.deepEqual(plain(result.failed), []);
  assert.deepEqual(
    plain(child.getCreatorsJSON()).map(
      (creator) => creator.name ?? creator.lastName,
    ),
    ["Wacke", "Wank"],
  );
});

test("after a refused save the saved entry is read again", async () => {
  const t = setup();
  const parent = t.book(
    { title: "Festschrift Muster", date: "2002", place: "Berlin" },
    { creators: [editor("Wank")] },
  );
  const child = t.section(
    { title: "Mein Beitrag", date: "2001" },
    { creators: [author("Mustermann")], extra: { parent } },
  );
  let reloads = 0;
  child.reload = async () => {
    reloads++;
    child.setField("date", "2001");
    child.setField("place", "");
    child.setCreators([author("Mustermann")]);
  };
  const original = child.saveTx;
  child.saveTx = async () => {
    throw new Error("database is locked");
  };

  const result = await t.run({
    children: [{ childID: child.id, action: "link", parentID: parent.id }],
  });
  child.saveTx = original;
  assert.equal(result.failed.length, 1);
  assert.equal(reloads, 1);
  assert.deepEqual(
    [child.getField("date"), child.getField("place")],
    ["2001", ""],
  );
  assert.deepEqual(creatorNames(child), ["author:Mustermann"]);
});

test("undo is offered only in the library of the last run", async () => {
  const t = setup();
  const other = t.lib.addLibrary({ name: "Gruppe" });
  const parent = t.book({ title: "Band", date: "2022" });
  const child = t.section({ title: "Beitrag", bookTitle: "Band" });
  await t.run({
    children: [{ childID: child.id, action: "link", parentID: parent.id }],
  });
  assert.equal(await t.apply.getUndoInfo(other.libraryID), null);
  assert.equal((await t.apply.getUndoInfo(t.lib.libraryID)).changedItems, 2);
  assert.equal((await t.apply.getUndoInfo()).changedItems, 2);
});

test("undo in a library that became read-only changes nothing and stays possible", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  const child = t.section({ title: "Beitrag", bookTitle: "Band" });
  await t.run({
    children: [{ childID: child.id, action: "link", parentID: parent.id }],
  });
  const saves = totalSaves(t.lib);

  t.lib.setEditable(false);
  const refused = await t.apply.undoLastReconcile();
  assert.deepEqual(
    [refused.readOnly, refused.undoAvailable, refused.restoredItems],
    [true, true, 0],
  );
  assert.equal(totalSaves(t.lib), saves);
  assert.equal(child.getField("date"), "2022");
  assert.equal((await t.apply.getUndoInfo()).changedItems, 2);

  t.lib.setEditable(true);
  const undo = await t.apply.undoLastReconcile();
  assert.deepEqual(
    [undo.readOnly, undo.undoAvailable, undo.restoredItems],
    [false, false, 2],
  );
  assert.equal(child.getField("date"), "");
  assert.equal(await t.apply.getUndoInfo(), null);
});

test("what undo could not save stays in the log and is taken back on the next try", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  const stuck = t.section({ title: "Klemmt", bookTitle: "Band" });
  const fine = t.section({ title: "Heil", bookTitle: "Band" });
  await t.run({
    children: [stuck, fine].map((item) => ({
      childID: item.id,
      action: "link",
      parentID: parent.id,
    })),
  });
  const timestamp = (await t.apply.getUndoInfo()).timestamp;
  const saveTx = stuck.saveTx;
  stuck.saveTx = async () => {
    throw new Error("database is locked");
  };

  const first = await t.apply.undoLastReconcile();
  assert.deepEqual(
    [first.restoredItems, first.skipped.length, first.undoAvailable],
    [2, 0, true],
  );
  assert.deepEqual(plain(first.failed), [
    { itemID: stuck.id, title: "Klemmt", detail: "database is locked" },
  ]);
  assert.equal(fine.getField("extra"), "");
  assert.equal(stuck.getField("date"), "2022", "the entry is as saved");
  const left = await t.apply.getUndoInfo();
  assert.deepEqual(
    [left.changedItems, plain(left.titles), left.timestamp],
    [1, ["Klemmt"], timestamp],
  );

  stuck.saveTx = saveTx;
  const second = await t.apply.undoLastReconcile();
  assert.deepEqual(
    [second.restoredItems, second.failed.length, second.undoAvailable],
    [1, 0, false],
  );
  assert.equal(stuck.getField("extra"), "");
  assert.equal(stuck.getField("date"), "");
  assert.equal(await t.apply.getUndoInfo(), null);
});

test("a damaged undo log does not break anything; readable entries stay usable", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  const child = t.section({ title: "Beitrag", bookTitle: "Band" });
  await t.run({
    children: [{ childID: child.id, action: "link", parentID: parent.id }],
  });
  const path = "data/myzot-letzter-abgleich.json";
  const journal = JSON.parse(t.files.get(path));
  journal.entries.push(
    null,
    { key: 5, title: "x", before: { fields: {} }, after: { fields: {} } },
    { key: "ABCD1234", title: "ohne Stand" },
    { key: "ABCD1235", title: "x", before: { fields: [] }, after: {} },
  );
  t.files.set(path, JSON.stringify(journal));

  const info = await t.apply.getUndoInfo();
  assert.deepEqual(
    [info.changedItems, plain(info.titles)],
    [2, ["Beitrag", "Band"]],
  );
  const undo = await t.apply.undoLastReconcile();
  assert.deepEqual(
    [undo.restoredItems, undo.skipped.length, undo.failed.length],
    [2, 0, 0],
  );
  assert.equal(child.getField("extra"), "");

  for (const broken of [
    "{",
    "null",
    '{"version":1,"libraryID":1,"entries":[]}',
  ]) {
    t.files.set(path, broken);
    assert.equal(await t.apply.getUndoInfo(), null);
    const result = await t.apply.undoLastReconcile();
    assert.deepEqual([result.restoredItems, result.undoAvailable], [0, false]);
  }
});

test("two runs started at the same time save one after the other", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  const children = [1, 2].map((n) =>
    t.section({ title: `Beitrag ${n}`, bookTitle: "Band" }),
  );
  let active = 0;
  let overlaps = 0;
  const order = [];
  for (const child of children) {
    const saveTx = child.saveTx.bind(child);
    child.saveTx = async (options) => {
      active++;
      overlaps += active > 1 ? 1 : 0;
      order.push(`start ${child.id}`);
      await delay(20);
      const id = await saveTx(options);
      order.push(`end ${child.id}`);
      active--;
      return id;
    };
  }
  const plan = await t.plan();
  const decide = (child) => ({
    children: [{ childID: child.id, action: "link", parentID: parent.id }],
    drafts: [],
    parentFills: [],
  });
  const results = await Promise.all(
    children.map((child) =>
      t.apply.applyReconcileDecisions(plan, decide(child)),
    ),
  );
  assert.deepEqual(
    results.map((result) => result.linked),
    [1, 1],
  );
  assert.equal(overlaps, 0);
  assert.deepEqual(order, [
    `start ${children[0].id}`,
    `end ${children[0].id}`,
    `start ${children[1].id}`,
    `end ${children[1].id}`,
  ]);
});

const linkTo = (child, parent, more = {}) => ({
  children: [
    { childID: child.id, action: "link", parentID: parent.id, ...more },
  ],
});

test("linking lists parent and contribution as related in each other, undo takes both back", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  const other = t.book({ title: "Ein anderes Buch" });
  const child = t.section(
    { title: "Beitrag", bookTitle: "Band", date: "2022" },
    { related: [other] },
  );
  const parentSaves = parent.saveCalls;

  const result = await t.run(linkTo(child, parent));
  assert.equal(result.linked, 1);
  assert.deepEqual(child.relatedItems.sort(), [other.key, parent.key].sort());
  assert.deepEqual(parent.relatedItems, [child.key]);
  assert.equal(parent.saveCalls, parentSaves + 1);
  assert.deepEqual(other.relatedItems, [], "other links stay one-sided");

  const undo = await t.apply.undoLastReconcile();
  assert.equal(undo.restoredItems, 2);
  assert.deepEqual(child.relatedItems, [other.key]);
  assert.deepEqual(parent.relatedItems, []);
  assert.equal(child.getField("extra"), "");
});

test("tidying up several links also takes the related link to the dropped parent away, undo brings it back", async () => {
  const t = setup();
  const kept = t.book({ title: "Band", date: "2022" });
  const dropped = t.book({ title: "Band", date: "2022" });
  const child = t.section(
    { title: "Beitrag", bookTitle: "Band", date: "2022" },
    { extra: [kept, dropped], mutual: [kept, dropped] },
  );

  const result = await t.run(linkTo(child, kept));
  assert.equal(result.linked, 1);
  assert.deepEqual(child.relatedItems, [kept.key]);
  assert.deepEqual(kept.relatedItems, [child.key]);
  assert.deepEqual(dropped.relatedItems, [], "gone on both sides");

  await t.apply.undoLastReconcile();
  assert.deepEqual(child.relatedItems.sort(), [kept.key, dropped.key].sort());
  assert.deepEqual(kept.relatedItems, [child.key]);
  assert.deepEqual(dropped.relatedItems, [child.key]);
});

test("undo leaves related links alone that were set or removed by hand after the run", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  const later = t.book({ title: "Später verknüpft" });
  const first = t.section({ title: "Erster", bookTitle: "Band", date: "2022" });
  const second = t.section({
    title: "Zweiter",
    bookTitle: "Band",
    date: "2022",
  });

  const result = await t.run({
    children: [
      { childID: first.id, action: "link", parentID: parent.id },
      { childID: second.id, action: "link", parentID: parent.id },
    ],
  });
  assert.equal(result.linked, 2);
  first.addRelatedItem(later);
  second.removeRelatedItem(parent);

  const undo = await t.apply.undoLastReconcile();
  assert.equal(undo.failed.length, 0);
  assert.deepEqual(first.relatedItems, [later.key]);
  assert.deepEqual(second.relatedItems, []);
  assert.equal(first.getField("extra"), "");
  assert.equal(second.getField("extra"), "");
});

test("the related link is proposed like a field: it can be deselected on its own or kept on its own", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  const updated = t.section(
    { title: "Erster", bookTitle: "Band", date: "2018" },
    { extra: { parent } },
  );
  const linkOnly = t.section(
    { title: "Zweiter", bookTitle: "Band", date: "2018" },
    { extra: { parent } },
  );
  const dateOnly = t.section(
    { title: "Dritter", bookTitle: "Band", date: "2018" },
    { extra: { parent } },
  );
  const untouched = t.section(
    { title: "Vierter", bookTitle: "Band", date: "2018" },
    { extra: { parent } },
  );
  const saves = untouched.saveCalls;
  const link = (item, skipFields) => ({
    childID: item.id,
    action: "link",
    parentID: parent.id,
    ...(skipFields ? { skipFields } : {}),
  });

  const result = await t.run({
    children: [
      link(updated),
      link(linkOnly, ["date"]),
      link(dateOnly, ["relation:parent"]),
      link(untouched, ["date", "relation:parent"]),
    ],
  });
  assert.deepEqual([result.linked, result.updated], [0, 3]);
  assert.equal(result.failed.length, 0);
  assert.deepEqual(updated.relatedItems, [parent.key]);
  assert.equal(updated.getField("date"), "2022");
  assert.deepEqual(linkOnly.relatedItems, [parent.key]);
  assert.equal(linkOnly.getField("date"), "2018");
  assert.deepEqual(dateOnly.relatedItems, []);
  assert.equal(dateOnly.getField("date"), "2022");
  assert.deepEqual(untouched.relatedItems, []);
  assert.equal(untouched.saveCalls, saves);

  await t.apply.undoLastReconcile();
  assert.deepEqual(updated.relatedItems, []);
  assert.equal(updated.getField("date"), "2018");
  assert.deepEqual(linkOnly.relatedItems, []);
  assert.equal(dateOnly.getField("date"), "2018");
});

test("a consistent contribution that only lacks the related link gets it on both sides; undo takes back just that", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  const other = t.book({ title: "Anderes Werk" });
  const missing = t.section(
    { title: "Erster", bookTitle: "Band", date: "2022" },
    { extra: { parent }, related: [other] },
  );
  const complete = t.section(
    { title: "Zweiter", bookTitle: "Band", date: "2022" },
    { extra: { parent }, mutual: [parent] },
  );
  const extraBefore = missing.getField("extra");
  const plan = await t.plan();
  const cases = plain(plan.childCases);
  assert.deepEqual(
    cases.map((c) => c.childID),
    [missing.id],
  );
  assert.deepEqual(
    [cases[0].problem, cases[0].group, cases[0].recommendedParentID],
    ["differs", "auto", parent.id],
  );
  assert.deepEqual(cases[0].changesByParentID[parent.id], [
    { field: "relation:parent", before: "", after: "Band" },
  ]);

  const saves = complete.saveCalls;
  const result = await t.apply.applyReconcileDecisions(plan, {
    children: [{ childID: missing.id, action: "link", parentID: parent.id }],
    drafts: [],
    parentFills: [],
  });
  assert.deepEqual([result.linked, result.updated], [0, 1]);
  assert.equal(result.failed.length, 0);
  assert.deepEqual(missing.relatedItems, [other.key, parent.key]);
  assert.equal(missing.getField("extra"), extraBefore);
  assert.deepEqual(
    parent.relatedItems.sort(),
    [complete.key, missing.key].sort(),
  );
  assert.equal(complete.saveCalls, saves);
  // Nothing left to do on a second check.
  assert.deepEqual(plain((await t.plan()).childCases), []);

  const undo = await t.apply.undoLastReconcile();
  assert.equal(undo.failed.length, 0);
  assert.deepEqual(missing.relatedItems, [other.key]);
  assert.deepEqual(parent.relatedItems, [complete.key]);
  assert.equal(missing.getField("extra"), extraBefore);
});

test("contributions that lack only the link in their parent: the parent is saved once for all of them", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  // As versions before the two-sided link left them.
  const children = ["Erster", "Zweiter", "Dritter"].map((title) =>
    t.section(
      { title, bookTitle: "Band", date: "2022" },
      { extra: { parent }, related: [parent] },
    ),
  );
  const plan = await t.plan();
  assert.deepEqual(
    plain(plan.childCases)
      .sort((a, b) => a.childID - b.childID)
      .map((c) => [c.childID, c.group, c.changesByParentID[parent.id]]),
    children.map((child) => [
      child.id,
      "auto",
      [{ field: "relation:parent", before: "", after: "Band" }],
    ]),
  );
  const parentSaves = parent.saveCalls;
  const childSaves = children.map((child) => child.saveCalls);
  const modified = parent.dateModified;

  const result = await t.apply.applyReconcileDecisions(plan, {
    children: children.map((child) => ({
      childID: child.id,
      action: "link",
      parentID: parent.id,
    })),
    drafts: [],
    parentFills: [],
  });
  assert.deepEqual(
    [result.linked, result.updated, result.failed.length],
    [0, 3, 0],
  );
  assert.deepEqual(
    plain(result.changes).map((change) => [change.itemID, change.kind]),
    children.map((child) => [child.id, "updated"]),
  );
  assert.equal(parent.saveCalls, parentSaves + 1, "once, not per contribution");
  assert.equal(parent.saveOptions.at(-1).skipDateModifiedUpdate, true);
  assert.equal(parent.dateModified, modified);
  assert.deepEqual(
    children.map((child) => child.saveCalls),
    childSaves,
    "the contributions were complete",
  );
  assert.deepEqual(
    parent.relatedItems.sort(),
    children.map((child) => child.key).sort(),
  );
  assert.deepEqual(plain((await t.plan()).childCases), []);

  const info = await t.apply.getUndoInfo();
  assert.deepEqual([info.changedItems, plain(info.titles)], [1, ["Band"]]);
  const undo = await t.apply.undoLastReconcile();
  assert.deepEqual([undo.restoredItems, undo.failed.length], [1, 0]);
  assert.deepEqual(parent.relatedItems, []);
  for (const child of children) {
    assert.deepEqual(child.relatedItems, [parent.key], "as before the run");
  }
});

test("a parent that cannot be saved for the link is reported; the contribution stays linked", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  const child = t.section({ title: "Beitrag", bookTitle: "Band" });
  parent.saveTx = async () => {
    throw new Error("database is locked");
  };

  const result = await t.run(linkTo(child, parent));
  assert.equal(result.linked, 1);
  assert.deepEqual(
    plain(result.failed).map((failure) => [failure.itemID, failure.reason]),
    [[parent.id, "saveFailed"]],
  );
  assert.equal(child.getField("extra"), `parent-uri: ${t.lib.uriOf(parent)}`);
  assert.deepEqual(child.relatedItems, [parent.key]);
  assert.deepEqual(parent.relatedItems, [], "nothing unsaved stays in memory");
  // The next check offers the missing half again.
  assert.deepEqual(
    plain((await t.plan()).childCases).map((c) => c.childID),
    [child.id],
  );
});

test("an undo log written before related links existed is still taken back", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  const child = t.section({
    title: "Beitrag",
    bookTitle: "Band",
    date: "2022",
  });
  await t.run(linkTo(child, parent));

  const [path] = [...t.files.keys()];
  const journal = JSON.parse(t.files.get(path));
  for (const entry of journal.entries) {
    delete entry.before.related;
    delete entry.after.related;
  }
  t.files.set(path, JSON.stringify(journal));

  const undo = await t.apply.undoLastReconcile();
  assert.equal(undo.restoredItems, 1);
  assert.equal(child.getField("extra"), "");
  assert.deepEqual(child.relatedItems, [parent.key], "not part of that log");
});
