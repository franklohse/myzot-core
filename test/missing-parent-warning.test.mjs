// Warning when cited contributions have no main work in the bibliography
// (missingParentWarning.ts and its use in parentUriBibliographyPatch.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModule, testGetString } from "./module-loader.mjs";

const warning = loadModule("src/modules/missingParentWarning.ts");
const {
  findContributionsWithoutParent,
  decideMissingParentWarning,
  buildMissingParentMessage,
  getWarningKey,
} = warning;

const contribution = (id, parentURIs, addsParent = true) => ({
  id: `${id}`,
  title: `Beitrag ${id}`,
  addsParent,
  parentURIs,
});

test("affected: no line, or no named main work found; only where the profile adds it", () => {
  const affected = findContributionsWithoutParent(
    [
      contribution(3, []),
      contribution(1, ["uri:missing"]),
      contribution(2, ["uri:found"]),
      contribution(4, ["uri:missing", "uri:found"]),
      contribution(5, [], false),
      contribution(3, []),
    ],
    new Set(["uri:found"]),
  );
  assert.deepEqual([...affected.map((entry) => entry.id)], ["1", "3"]);
  assert.equal(affected[0].title, "Beitrag 1");
  assert.equal(findContributionsWithoutParent([], new Set()).length, 0);
});

test("reported once per set of affected contributions", () => {
  const a = [{ id: "1", title: "A" }];
  const ab = [
    { id: "2", title: "B" },
    { id: "1", title: "A" },
  ];
  let decision = decideMissingParentWarning(undefined, a);
  assert.equal(decision.report, true);
  decision = decideMissingParentWarning(decision.key, a);
  assert.equal(decision.report, false);
  decision = decideMissingParentWarning(decision.key, ab);
  assert.equal(decision.report, true);
  assert.equal(decision.key, "1,2");
  // Order does not matter.
  assert.equal(getWarningKey([...ab].reverse()), "1,2");
  assert.equal(decideMissingParentWarning("1,2", ab).report, false);
  // Nothing affected: no message, the last report is kept.
  assert.deepEqual(
    { ...decideMissingParentWarning("1,2", []) },
    {
      report: false,
      key: "1,2",
    },
  );
  assert.equal(decideMissingParentWarning(undefined, []).report, false);
});

test("message: singular, plural and at most five titles", () => {
  assert.equal(
    buildMissingParentMessage([{ id: "1", title: "§ 823" }]),
    testGetString("parent-missing-bib-one", { args: { titles: "„§ 823“" } }),
  );
  const seven = Array.from({ length: 7 }, (_, i) => ({
    id: `${i}`,
    title: `T${i}`,
  }));
  const text = buildMissingParentMessage(seven);
  assert.equal(
    text,
    testGetString("parent-missing-bib-other", {
      args: {
        count: 7,
        titles: "„T0“, „T1“, „T2“, „T3“, „T4“ und 2 weitere",
      },
    }),
  );
  assert.ok(!text.includes("T5"));
  assert.ok(!/parent-uri/i.test(text));
  assert.match(text, /^Zu 7 zitierten Beiträgen/);
});

// --- Through the bibliography patch --------------------------------------

function setup({ alertThrows = false } = {}) {
  function Session() {}
  function Bibliography() {}
  Session.prototype._updateDocument = async () => "updated";
  Session.prototype.editBibliography = async () => {};
  Bibliography.prototype.getCiteprocBibliography = () => {};
  const alerts = [];
  const logged = [];
  const items = new Map();
  const zotero = {
    Integration: {
      Session,
      Bibliography,
      currentCommandPromise: Promise.resolve(),
      currentDoc: false,
    },
    Items: { get: (id) => items.get(id) || null },
    // For the other warning (main work cited directly): no linked items.
    URI: { getItemURI: () => "" },
    Promise: { delay: () => Promise.resolve() },
    Utilities: { Internal: { activate() {} } },
    getMainWindow: () => ({}),
    debug() {},
    logError(error) {
      if (!alertThrows) throw error;
      logged.push(error);
    },
  };
  const patch = loadModule(
    "src/modules/parentUriBibliographyPatch.ts",
    {
      Zotero: zotero,
      Services: {
        prompt: {
          alert: (_win, _title, text) => {
            if (alertThrows) throw new Error("no window");
            alerts.push(text);
          },
        },
      },
    },
    {
      "./parentUriRules": {
        getConfiguredRelations: () => [{}],
        getBibliographyBehaviorForChildItem: () => "add-parent-uncited",
      },
      "./parentUriExtra": loadModule("src/modules/parentUriExtra.ts"),
      "./missingParentWarning": warning,
      "../config/profileStore": {
        getActiveLabelConfig: () => ({}),
        getActiveProfileRevision: () => 0,
      },
    },
  );
  const addChild = (id, extra) =>
    items.set(id, {
      id,
      deleted: false,
      getField: (field) =>
        field === "extra" ? extra : field === "title" ? `Beitrag ${id}` : "",
    });
  const session = new Session();
  session.bibliography = { uncitedItemIDs: new Set() };
  session.citationsByItemID = {};
  session.uriMap = {
    getZoteroItemForURIs: async ([uri]) =>
      uri.endsWith("/FOUND") ? [{ id: 99 }] : [false],
  };
  const cite = (...ids) => {
    session.citationsByIndex = Object.fromEntries(
      ids.map((id, index) => [index, { citationItems: [{ id }] }]),
    );
  };
  const update = async () => {
    await session._updateDocument(false, false, false);
    // The message waits for the end of the Word command.
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  patch.installParentUriBibliographyPatch();
  return { patch, alerts, logged, addChild, cite, update, session };
}

test("the update warns once, and again only when the affected set changes", async () => {
  const env = setup();
  env.addChild(1, "");
  env.addChild(2, "parent-uri: http://zotero.org/users/1/items/GONE");
  env.addChild(3, "parent-uri: http://zotero.org/users/1/items/FOUND");

  env.cite(1, 3);
  await env.update();
  assert.equal(env.alerts.length, 1);
  assert.match(env.alerts[0], /„Beitrag 1“/);
  assert.ok(!env.alerts[0].includes("Beitrag 3"));

  await env.update();
  env.cite(3, 1);
  await env.update();
  assert.equal(env.alerts.length, 1);

  env.cite(1, 2, 3);
  await env.update();
  assert.equal(env.alerts.length, 2);
  assert.match(env.alerts[1], /^Zu 2 zitierten Beiträgen/);

  // All main works found: no message.
  env.cite(3);
  await env.update();
  assert.equal(env.alerts.length, 2);
  env.patch.uninstallParentUriBibliographyPatch();
});

test("a failing message never breaks the update", async () => {
  const env = setup({ alertThrows: true });
  env.addChild(1, "");
  env.cite(1);
  assert.equal(
    await env.session._updateDocument(false, false, false),
    "updated",
  );
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.equal(env.alerts.length, 0);
  assert.equal(env.logged.length, 1);
  env.patch.uninstallParentUriBibliographyPatch();
});
