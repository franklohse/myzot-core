import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers";

import {
  createFakeLibrary,
  createRuleModule,
  loadModule,
} from "./reconcile-helpers.mjs";

const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup() {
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
  Zotero.getActiveZoteroPane = () => null;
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
  const notify = async (item, changed) => {
    observer.notify(
      "modify",
      "item",
      [item.id],
      changed ? { [item.id]: { changed } } : {},
    );
    for (let i = 0; i < 20; i++) {
      await tick();
    }
  };
  const parent = lib.addItem({
    type: "book",
    fields: { title: "Festschrift", date: "2022" },
  });
  const child = lib.addItem({
    type: "bookSection",
    fields: {
      title: "Beitrag",
      bookTitle: "Festschrift",
      date: "2022",
      place: "Berlin",
    },
    extra: { parent },
  });
  return { lib, rules, sync, alerts, notify, parent, child };
}

test("mirroring never empties a contribution on its own", () => {
  const lib = createFakeLibrary();
  const rules = createRuleModule(lib.Zotero);
  const parent = lib.addItem({
    type: "book",
    fields: { title: "Festschrift", date: "2022" },
  });
  const child = lib.addItem({
    type: "bookSection",
    fields: { title: "Beitrag", date: "2019", place: "Berlin", edition: "2" },
    extra: { parent },
  });

  const changed = Array.from(rules.applyMirroredParentFields(parent, child));
  assert.deepEqual(changed.sort(), ["bookTitle", "date"]);
  assert.equal(child.getField("bookTitle"), "Festschrift");
  assert.equal(child.getField("date"), "2022");
  assert.equal(child.getField("place"), "Berlin");
  assert.equal(child.getField("edition"), "2");

  const asked = [];
  const cleared = Array.from(
    rules.applyMirroredParentFields(parent, child, {
      mayClear: (childField, parentField) => {
        asked.push(`${childField}<${parentField}`);
        return childField === "place";
      },
    }),
  );
  assert.deepEqual(cleared, ["place"]);
  assert.deepEqual(asked.sort(), ["edition<edition", "place<place"]);
  assert.equal(child.getField("place"), "");
  assert.equal(child.getField("edition"), "2");
});

test("editing another field of the parent does not empty its contributions", async () => {
  const t = setup();
  t.parent.setField("title", "Festschrift, neu");
  await t.notify(t.parent, { title: "Festschrift" });
  assert.equal(t.child.getField("bookTitle"), "Festschrift, neu");
  assert.equal(t.child.getField("place"), "Berlin");

  // Without change information nothing is emptied either.
  await t.notify(t.parent, null);
  assert.equal(t.child.getField("place"), "Berlin");
  t.sync.unregisterParentUriChildSync();
});

test("a value removed from the parent is removed from its contributions", async () => {
  const t = setup();
  t.parent.setField("place", "Bonn");
  await t.notify(t.parent, { place: "" });
  assert.equal(t.child.getField("place"), "Bonn");

  t.parent.setField("place", "");
  await t.notify(t.parent, { place: "Bonn" });
  assert.equal(t.child.getField("place"), "");
  assert.equal(t.child.getField("date"), "2022");
  t.sync.unregisterParentUriChildSync();
});

test("editing a contribution only reverts the field that was edited", async () => {
  const t = setup();
  t.child.setField("title", "Beitrag, neu");
  await t.notify(t.child, { title: "Beitrag" });
  assert.equal(t.child.getField("place"), "Berlin");
  assert.deepEqual(t.alerts, []);

  // The user fills a field that the parent leaves empty: it is taken back.
  t.child.setField("place", "Hamburg");
  await t.notify(t.child, { place: "Berlin" });
  assert.equal(t.child.getField("place"), "");
  assert.equal(t.alerts.length, 1);
  t.sync.unregisterParentUriChildSync();
});
