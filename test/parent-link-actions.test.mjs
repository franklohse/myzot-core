// Changing the link between a contribution and its parent work by hand
// (src/modules/parentLinkActions.ts) and the two-sided related link
// (src/modules/parentRelatedLink.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { URL } from "node:url";

import { loadModule, loadReconcileModules } from "./reconcile-helpers.mjs";

function setup(options = {}) {
  const modules = loadReconcileModules(options);
  const { Zotero, lib } = modules;
  const apply = loadModule(
    "src/modules/reconcile/reconcileApply.ts",
    { Zotero },
    modules.imports,
  );
  const actions = loadModule(
    "src/modules/parentLinkActions.ts",
    { Zotero },
    {
      "./parentUriRules": modules.rules,
      "./reconcile/reconcileApply": apply,
      "./reconcile/reconcilePlan": modules.plan,
    },
  );
  const related = loadModule("src/modules/parentRelatedLink.ts", { Zotero });
  const book = (fields, extra = {}) =>
    lib.addItem({ type: "book", fields, ...extra });
  const section = (fields, extra = {}) =>
    lib.addItem({ type: "bookSection", fields, ...extra });
  return { ...modules, actions, related, book, section };
}

const plain = (value) => JSON.parse(JSON.stringify(value));
const reasons = (item) =>
  item.saveOptions.map(
    (options) => options?.notifierData?.parentUriChildSyncReason,
  );
const marked = (item) =>
  item.saveOptions.every(
    (options) => options?.notifierData?.parentUriChildSync === true,
  );
const totalSaves = (lib) =>
  Array.from(lib.items.values()).reduce((sum, item) => sum + item.saveCalls, 0);
const creatorNames = (item) =>
  plain(item.getCreatorsJSON()).map(
    (creator) => `${creator.creatorType}:${creator.lastName}`,
  );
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

test("the parent work is found only through a single line that points to a fitting entry", () => {
  const t = setup();
  const parent = t.book({ title: "Band" });
  const second = t.book({ title: "Zweiter Band" });
  const trashed = t.book({ title: "Im Papierkorb" }, { deleted: true });
  const article = t.lib.addItem({
    type: "journalArticle",
    fields: { title: "Aufsatz" },
  });
  const group = t.lib.addLibrary({ name: "Gruppe" });
  const foreign = group.addItem({ type: "book", fields: { title: "Fremd" } });
  const { actions } = t;

  const linked = t.section({ title: "Beitrag" }, { extra: { parent } });
  assert.equal(actions.getLinkedParent(linked), parent);
  assert.equal(actions.hasParentLine(linked), true);
  assert.equal(actions.countParentLines(linked), 1);
  assert.equal(actions.isLinkableChild(linked), true);

  const withNotes = t.section(
    { title: "Beitrag" },
    { extra: ["DOI: 10.1/x", { parent }, "Notiz"] },
  );
  assert.equal(actions.getLinkedParent(withNotes), parent);

  const none = t.section({ title: "Ohne" }, { extra: "DOI: 10.1/x" });
  assert.equal(actions.getLinkedParent(none), null);
  assert.equal(actions.hasParentLine(none), false);
  assert.equal(actions.countParentLines(none), 0);

  const several = t.section({ title: "Zwei" }, { extra: [parent, second] });
  assert.equal(actions.getLinkedParent(several), null);
  assert.equal(actions.hasParentLine(several), true);
  assert.equal(actions.countParentLines(several), 2);

  const repeated = t.section({ title: "Doppelt" }, { extra: [parent, parent] });
  assert.equal(actions.getLinkedParent(repeated), null, "to be tidied up");
  assert.equal(actions.countParentLines(repeated), 2);

  for (const [label, extra] of [
    ["in the trash", { parent: trashed }],
    ["wrong type", { parent: article }],
    ["other library", { parent: foreign }],
    [
      "unknown entry",
      `parent-uri: ${t.lib.uriOf(parent).slice(0, -8)}ZZZZZZZZ`,
    ],
    ["no address", "parent-uri: irgendwas"],
  ]) {
    const child = t.section({ title: label }, { extra });
    assert.equal(actions.getLinkedParent(child), null, label);
    assert.equal(actions.hasParentLine(child), true, label);
  }

  const self = t.section({ title: "Selbst" });
  self.setField("extra", `parent-uri: ${t.lib.uriOf(self)}`);
  assert.equal(actions.getLinkedParent(self), null);

  // Entries the profile knows no parent work for.
  parent.setField("extra", `parent-uri: ${t.lib.uriOf(second)}`);
  assert.equal(actions.isLinkableChild(parent), false);
  assert.equal(actions.getLinkedParent(parent), null);
  assert.equal(actions.isLinkableChild(null), false);
  assert.equal(actions.getLinkedParent(null), null);
  assert.equal(totalSaves(t.lib), 0, "looking never writes");
});

test("Zotero's own lookup of an address is used where it exists", () => {
  const t = setup();
  const parent = t.book({ title: "Band" });
  const child = t.section({ title: "Beitrag" });
  // The address a personal library had before it was connected to an account.
  child.setField(
    "extra",
    `parent-uri: http://zotero.org/users/local/abc/items/${parent.key}`,
  );
  assert.equal(t.actions.getLinkedParent(child), null, "without the lookup");

  const asked = [];
  let answer = { libraryID: child.libraryID, key: parent.key };
  t.Zotero.URI.getURIItemLibraryKey = (uri) => {
    asked.push(uri);
    return answer;
  };
  assert.equal(t.actions.getLinkedParent(child), parent);
  assert.deepEqual(asked, [
    `http://zotero.org/users/local/abc/items/${parent.key}`,
  ]);
  answer = { libraryID: child.libraryID + 1, key: parent.key };
  assert.equal(t.actions.getLinkedParent(child), null, "other library");
  answer = false;
  assert.equal(t.actions.getLinkedParent(child), null, "not an address");
  t.Zotero.URI.getURIItemLibraryKey = () => {
    throw new Error("boom");
  };
  assert.equal(t.actions.getLinkedParent(child), null, "never throws");
});

test("only a fitting entry of the same library can become the parent work", () => {
  const t = setup();
  const parent = t.book({ title: "Band" });
  const child = t.section({ title: "Beitrag" });
  const article = t.lib.addItem({
    type: "journalArticle",
    fields: { title: "Aufsatz" },
  });
  const group = t.lib.addLibrary({ name: "Gruppe" });
  const foreign = group.addItem({ type: "book", fields: { title: "Fremd" } });
  const trashed = t.book({ title: "Im Papierkorb" }, { deleted: true });
  const check = (...args) => plain(t.actions.checkParentCandidate(...args));

  assert.deepEqual(check(child, parent), { ok: true });
  assert.deepEqual(check(parent, child), { ok: false, reason: "notChild" });
  assert.deepEqual(check(null, parent), { ok: false, reason: "notChild" });
  assert.deepEqual(check(child, null), { ok: false, reason: "noParent" });
  assert.deepEqual(check(child, false), { ok: false, reason: "noParent" });
  assert.deepEqual(check(child, child), { ok: false, reason: "sameItem" });
  assert.deepEqual(check(child, foreign), {
    ok: false,
    reason: "wrongLibrary",
  });
  assert.deepEqual(check(child, trashed), {
    ok: false,
    reason: "parentTrashed",
  });
  assert.deepEqual(check(child, article), { ok: false, reason: "wrongType" });
  assert.deepEqual(check(child, t.section({ title: "Auch ein Beitrag" })), {
    ok: false,
    reason: "wrongType",
  });
});

test("assigning a parent work writes one line, the values of the parent and the link on both sides", async () => {
  const t = setup();
  const parent = t.book(
    { title: "Festschrift Muster", date: "2021", place: "München" },
    { creators: [editor("Schoch")] },
  );
  const other = t.book({ title: "Ein anderes Buch" });
  const child = t.section(
    { title: "Mein Beitrag", bookTitle: "Festschrift", date: "2019" },
    {
      creators: [author("Mustermann")],
      extra: "DOI: 10.1/x\nNotiz: bleibt",
      related: [other],
    },
  );
  const modified = parent.dateModified;

  const result = await t.actions.linkChildToParent(child, parent);
  assert.deepEqual(plain(result), { ok: true });
  assert.equal(
    child.getField("extra"),
    `DOI: 10.1/x\nNotiz: bleibt\nparent-uri: ${t.lib.uriOf(parent)}`,
  );
  assert.equal(child.getField("bookTitle"), "Festschrift Muster");
  assert.equal(child.getField("date"), "2021");
  assert.equal(child.getField("place"), "München");
  assert.equal(child.getField("title"), "Mein Beitrag");
  assert.deepEqual(creatorNames(child), ["author:Mustermann", "editor:Schoch"]);
  assert.deepEqual(child.relatedItems.sort(), [other.key, parent.key].sort());
  assert.deepEqual(parent.relatedItems, [child.key]);
  assert.deepEqual(other.relatedItems, []);

  // One save of the contribution, one of the parent for its half of the link.
  assert.deepEqual(reasons(child), ["link-action:relink"]);
  assert.deepEqual(reasons(parent), ["link-action:related"]);
  assert.ok(marked(child) && marked(parent));
  assert.equal(child.saveOptions[0].skipDateModifiedUpdate, undefined);
  assert.equal(parent.saveOptions[0].skipDateModifiedUpdate, true);
  assert.equal(parent.dateModified, modified);
  assert.equal(other.saveCalls, 0);
  assert.equal(t.actions.getLinkedParent(child), parent);

  // The assistant finds nothing left to do.
  const plan = await t.plan.buildReconcilePlan(t.lib.libraryID);
  assert.deepEqual(plain(plan.childCases), []);
});

test("another parent work replaces every former line and takes the former links away on both sides", async () => {
  const t = setup();
  const former = t.book({ title: "Alter Band", date: "2001", place: "Bonn" });
  const stray = t.book({ title: "Irrläufer" });
  const next = t.book({ title: "Neuer Band", date: "2022", place: "Berlin" });
  const friend = t.book({ title: "Von Hand verknüpft" });
  const child = t.section(
    { title: "Beitrag", bookTitle: "Alter Band", date: "2001", place: "Bonn" },
    {
      extra: ["Notiz", former, stray, "parent-uri: kaputt"],
      mutual: [former, stray, friend],
    },
  );
  const sibling = t.section(
    { title: "Geschwister" },
    { extra: { parent: former }, mutual: [former] },
  );
  assert.equal(t.actions.getLinkedParent(child), null);
  assert.equal(t.actions.countParentLines(child), 3);

  const result = await t.actions.linkChildToParent(child, next);
  assert.deepEqual(plain(result), { ok: true });
  assert.equal(
    child.getField("extra"),
    `Notiz\nparent-uri: ${t.lib.uriOf(next)}`,
  );
  assert.equal(t.actions.getLinkedParent(child), next);
  assert.equal(child.getField("bookTitle"), "Neuer Band");
  assert.equal(child.getField("date"), "2022");
  assert.equal(child.getField("place"), "Berlin");
  assert.deepEqual(child.relatedItems.sort(), [friend.key, next.key].sort());
  assert.deepEqual(next.relatedItems, [child.key]);
  assert.deepEqual(former.relatedItems, [sibling.key], "the sibling stays");
  assert.deepEqual(stray.relatedItems, []);
  assert.deepEqual(friend.relatedItems, [child.key], "not a parent line");

  assert.deepEqual(reasons(child), ["link-action:relink"]);
  for (const item of [former, stray, next]) {
    assert.deepEqual(reasons(item), ["link-action:related"], item.key);
    assert.equal(item.saveOptions[0].skipDateModifiedUpdate, true);
  }
  assert.equal(friend.saveCalls, 0);
  assert.equal(sibling.saveCalls, 0);
});

test("assigning the parent work a contribution already has repairs what is missing and nothing else", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  const complete = t.section(
    { title: "Fertig", bookTitle: "Band", date: "2022" },
    { extra: { parent }, mutual: [parent] },
  );
  const half = t.section(
    { title: "Halb", bookTitle: "Band", date: "2022" },
    { extra: [parent, parent], related: [parent] },
  );

  assert.deepEqual(plain(await t.actions.linkChildToParent(half, parent)), {
    ok: true,
  });
  assert.equal(half.getField("extra"), `parent-uri: ${t.lib.uriOf(parent)}`);
  assert.deepEqual(half.relatedItems, [parent.key]);
  assert.deepEqual(
    parent.relatedItems.sort(),
    [complete.key, half.key].sort(),
    "the parent keeps its other contributions",
  );
  assert.equal(complete.saveCalls, 0);
});

test("taking the link away removes every line and the link on both sides; the values stay", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022", place: "Bonn" });
  const trashed = t.book({ title: "Im Papierkorb" });
  const friend = t.book({ title: "Von Hand verknüpft" });
  const child = t.section(
    { title: "Beitrag", bookTitle: "Band", date: "2022", place: "Bonn" },
    {
      creators: [author("Mustermann"), editor("Schoch")],
      extra: ["DOI: 10.1/x", parent, "Notiz", trashed, "parent-uri: kaputt"],
      mutual: [parent, trashed, friend],
    },
  );
  trashed.deleted = true;
  const sibling = t.section(
    { title: "Geschwister" },
    { extra: { parent }, mutual: [parent] },
  );

  const result = await t.actions.unlinkChildFromParent(child);
  assert.deepEqual(plain(result), { ok: true });
  assert.equal(child.getField("extra"), "DOI: 10.1/x\nNotiz");
  assert.equal(t.actions.hasParentLine(child), false);
  assert.equal(child.getField("bookTitle"), "Band");
  assert.equal(child.getField("date"), "2022");
  assert.equal(child.getField("place"), "Bonn");
  assert.deepEqual(creatorNames(child), ["author:Mustermann", "editor:Schoch"]);
  assert.deepEqual(child.relatedItems, [friend.key]);
  assert.deepEqual(parent.relatedItems, [sibling.key]);
  assert.deepEqual(trashed.relatedItems, []);
  assert.deepEqual(friend.relatedItems, [child.key]);

  assert.deepEqual(reasons(child), ["link-action:unlink"]);
  assert.deepEqual(reasons(parent), ["link-action:related"]);
  assert.deepEqual(reasons(trashed), ["link-action:related"]);
  assert.ok(marked(child) && marked(parent) && marked(trashed));
  assert.equal(friend.saveCalls, 0);
  assert.equal(sibling.saveCalls, 0);

  // A second try has nothing to take away.
  assert.deepEqual(plain(await t.actions.unlinkChildFromParent(child)), {
    ok: false,
    reason: "noParent",
  });
  assert.deepEqual(reasons(child), ["link-action:unlink"]);
});

test("a line that points nowhere can still be taken away", async () => {
  const t = setup();
  const child = t.section(
    { title: "Beitrag" },
    { extra: "parent-uri: http://zotero.org/users/1/items/GIBTSNIC\nNotiz" },
  );
  assert.deepEqual(plain(await t.actions.unlinkChildFromParent(child)), {
    ok: true,
  });
  assert.equal(child.getField("extra"), "Notiz");
  assert.equal(totalSaves(t.lib), 1);
});

test("what cannot be changed is refused before anything is written", async () => {
  const t = setup();
  const parent = t.book({ title: "Band", date: "2022" });
  const child = t.section({ title: "Beitrag", date: "2019" });
  const linked = t.section(
    { title: "Verknüpft" },
    { extra: { parent }, mutual: [parent] },
  );
  const article = t.lib.addItem({
    type: "journalArticle",
    fields: { title: "Aufsatz" },
  });
  const trashed = t.book({ title: "Im Papierkorb" }, { deleted: true });
  const group = t.lib.addLibrary({ name: "Gruppe" });
  const foreign = group.addItem({ type: "book", fields: { title: "Fremd" } });
  const link = async (...args) =>
    plain(await t.actions.linkChildToParent(...args));
  const unlink = async (...args) =>
    plain(await t.actions.unlinkChildFromParent(...args));

  assert.deepEqual(await link(child, article), {
    ok: false,
    reason: "wrongType",
  });
  assert.deepEqual(await link(child, trashed), {
    ok: false,
    reason: "parentTrashed",
  });
  assert.deepEqual(await link(child, foreign), {
    ok: false,
    reason: "wrongLibrary",
  });
  assert.deepEqual(await link(child, child), { ok: false, reason: "sameItem" });
  assert.deepEqual(await link(child, null), { ok: false, reason: "noParent" });
  assert.deepEqual(await link(article, parent), {
    ok: false,
    reason: "notChild",
  });
  assert.deepEqual(await unlink(article), { ok: false, reason: "notChild" });
  assert.deepEqual(await unlink(child), { ok: false, reason: "noParent" });

  t.lib.setEditable(false);
  assert.deepEqual(await link(child, parent), {
    ok: false,
    reason: "notEditable",
  });
  assert.deepEqual(await unlink(linked), {
    ok: false,
    reason: "notEditable",
  });

  assert.equal(totalSaves(t.lib), 0);
  assert.equal(child.getField("extra"), "");
  assert.equal(child.getField("date"), "2019");
  assert.deepEqual(child.relatedItems, []);
  assert.equal(linked.getField("extra"), `parent-uri: ${t.lib.uriOf(parent)}`);
  assert.deepEqual(linked.relatedItems, [parent.key]);
  assert.deepEqual(parent.relatedItems, [linked.key]);
});

test("Zotero's own answer decides whether an entry may be changed", async () => {
  const t = setup();
  const parent = t.book({ title: "Band" });
  const child = t.section({ title: "Beitrag" });
  child.isEditable = () => false;
  assert.deepEqual(plain(await t.actions.linkChildToParent(child, parent)), {
    ok: false,
    reason: "notEditable",
  });
  child.isEditable = () => true;
  assert.deepEqual(plain(await t.actions.linkChildToParent(child, parent)), {
    ok: true,
  });
});

test("a failed save is reported, the saved entry is read again and the parents stay untouched", async () => {
  const t = setup();
  const former = t.book({ title: "Alter Band", date: "2001" });
  const next = t.book({ title: "Neuer Band", date: "2022" });
  const child = t.section(
    { title: "Beitrag", bookTitle: "Alter Band", date: "2001" },
    { extra: { parent: former }, mutual: [former] },
  );
  let reloads = 0;
  child.reload = async () => {
    reloads++;
  };
  child.saveTx = async () => {
    throw new Error("database is locked");
  };

  assert.deepEqual(plain(await t.actions.linkChildToParent(child, next)), {
    ok: false,
    reason: "saveFailed",
  });
  assert.equal(reloads, 1);
  assert.deepEqual(plain(await t.actions.unlinkChildFromParent(child)), {
    ok: false,
    reason: "saveFailed",
  });
  assert.equal(reloads, 2);
  assert.equal(former.saveCalls + next.saveCalls, 0);
  assert.deepEqual(former.relatedItems, [child.key]);
  assert.deepEqual(next.relatedItems, []);
  assert.equal(t.Zotero.getMainWindow, undefined, "no window is needed");
});

test("the related link is set and removed on both sides; only changed entries are saved", async () => {
  const t = setup();
  const { related } = t;
  const parent = t.book({ title: "Band" });
  const child = t.section({ title: "Beitrag" });
  const half = t.section({ title: "Halb" }, { related: [parent] });
  const modified = [parent.dateModified, child.dateModified];

  assert.equal(related.isRelatedBothWays(child, parent), false);
  assert.deepEqual(plain(await related.linkRelatedBothWays(child, parent)), {
    child: true,
    parent: true,
  });
  assert.equal(related.isRelatedBothWays(child, parent), true);
  assert.deepEqual(reasons(child), ["link-action:related"]);
  assert.deepEqual(reasons(parent), ["link-action:related"]);
  assert.ok(marked(child) && marked(parent));
  assert.equal(child.saveOptions[0].skipDateModifiedUpdate, true);
  assert.equal(child.saveOptions[0].skipSelect, true);
  assert.deepEqual([parent.dateModified, child.dateModified], modified);

  // Nothing to do, nothing saved.
  assert.deepEqual(plain(await related.linkRelatedBothWays(child, parent)), {
    child: false,
    parent: false,
  });
  assert.equal(child.saveCalls + parent.saveCalls, 2);

  // Only the missing half.
  assert.equal(related.isRelatedBothWays(half, parent), false);
  assert.deepEqual(plain(await related.linkRelatedBothWays(half, parent)), {
    child: false,
    parent: true,
  });
  assert.equal(half.saveCalls, 0);
  assert.deepEqual(parent.relatedItems.sort(), [child.key, half.key].sort());

  assert.deepEqual(plain(await related.unlinkRelatedBothWays(child, parent)), {
    child: true,
    parent: true,
  });
  assert.deepEqual(child.relatedItems, []);
  assert.deepEqual(parent.relatedItems, [half.key]);
  assert.deepEqual(plain(await related.unlinkRelatedBothWays(child, parent)), {
    child: false,
    parent: false,
  });
});

test("the related link never stops its caller and leaves nothing unsaved in memory", async () => {
  const t = setup();
  const { related } = t;
  const parent = t.book({ title: "Band" });
  const child = t.section({ title: "Beitrag" });
  const group = t.lib.addLibrary({ name: "Gruppe" });
  const foreign = group.addItem({ type: "book", fields: { title: "Fremd" } });
  const none = { child: false, parent: false };
  const link = async (...args) =>
    plain(await related.linkRelatedBothWays(...args));

  assert.deepEqual(await link(child, foreign), none);
  assert.deepEqual(await link(child, child), none);
  assert.deepEqual(await link(child, null), none);
  assert.deepEqual(await link(null, parent), none);
  // An entry that has never been saved has no address yet.
  assert.deepEqual(await link(child, { libraryID: child.libraryID }), none);
  assert.equal(totalSaves(t.lib), 0);

  // Zotero throws for an entry of another library.
  const throwing = t.section({ title: "Wirft" });
  throwing.addRelatedItem = () => {
    throw new Error("Cannot relate item to an item in a different library");
  };
  assert.deepEqual(await link(throwing, parent), {
    child: false,
    parent: true,
  });
  await related.unlinkRelatedBothWays(throwing, parent);

  // The parent cannot be saved: its half is taken back in memory.
  const saveTx = parent.saveTx;
  parent.saveTx = async () => {
    throw new Error("database is locked");
  };
  assert.deepEqual(await link(child, parent), { child: true, parent: false });
  assert.deepEqual(child.relatedItems, [parent.key]);
  assert.deepEqual(parent.relatedItems, []);
  parent.saveTx = saveTx;
  assert.deepEqual(await link(child, parent), { child: false, parent: true });

  // Zotero's removeRelatedItem answers with a promise.
  child.removeRelatedItem = async function (item) {
    const before = this._related.length;
    this._related = this._related.filter((key) => key !== item.key);
    return this._related.length !== before;
  };
  assert.equal(await related.removeRelatedLink(child, foreign), false);
  assert.equal(await related.removeRelatedLink(child, parent), true);
  assert.deepEqual(child.relatedItems, []);
});

test("the reasons of these saves are the ones the protection of the line knows", () => {
  const t = setup();
  assert.equal(t.actions.LINK_ACTION_REASON_PREFIX, "link-action:");
  assert.equal(t.actions.UNLINK_REASON, "link-action:unlink");
  assert.equal(t.actions.RELINK_REASON, "link-action:relink");
  assert.equal(t.related.RELATED_LINK_REASON, "link-action:related");
  const sync = readFileSync(
    new URL("../src/modules/parentUriChildSync.ts", import.meta.url),
    "utf8",
  );
  assert.match(sync, /LINK_ACTION_REASON_PREFIX = "link-action:"/);
  for (const action of ["unlink", "relink", "related"]) {
    assert.ok(
      sync.includes(`${action}: \`\${LINK_ACTION_REASON_PREFIX}${action}\``),
      action,
    );
  }
});
