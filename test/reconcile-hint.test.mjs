import assert from "node:assert/strict";
import test from "node:test";

import { loadModule } from "./reconcile-helpers.mjs";

function setup({ relations = [{}], unlinked = 3, choice = 0, pref = "" } = {}) {
  const state = {
    pref,
    prompts: [],
    opened: 0,
    openArgs: [],
    counted: 0,
    errors: [],
  };
  const hint = loadModule(
    "src/modules/reconcile/reconcileHint.ts",
    {
      Zotero: {
        Libraries: { userLibraryID: 1 },
        logError: (error) => state.errors.push(error),
      },
      Services: {
        prompt: {
          BUTTON_POS_0: 1,
          BUTTON_POS_1: 256,
          BUTTON_TITLE_IS_STRING: 127,
          confirmEx(_win, title, text, _flags, first, second) {
            state.prompts.push({ title, text, first, second });
            return choice;
          },
        },
      },
    },
    {
      "../../config/profileStore": { getActiveProfileId: () => "jura" },
      "../../utils/prefs": {
        getPref: () => state.pref,
        setPref: (_key, value) => {
          state.pref = value;
        },
      },
      "../parentUriRules": { getConfiguredRelations: () => relations },
      "./reconcilePlan": {
        countUnlinkedChildren: async (libraryID) => {
          state.counted++;
          assert.equal(libraryID, 1);
          if (unlinked instanceof Error) {
            throw unlinked;
          }
          return unlinked;
        },
      },
      "./reconcileWindow": {
        openReconcileWindow: (...args) => {
          state.opened++;
          state.openArgs = args;
        },
      },
    },
  );
  return { state, offer: () => hint.offerReconcileAfterProfileChange({}) };
}

test("the hint appears once per profile and opens the assistant on request", async () => {
  const t = setup();
  await t.offer();
  assert.equal(t.state.prompts.length, 1);
  assert.match(
    t.state.prompts[0].text,
    /keinem Hauptwerk zugeordnet sind: 3\./,
  );
  assert.equal(t.state.prompts[0].first, "Jetzt ansehen");
  assert.equal(t.state.prompts[0].second, "Später");
  assert.equal(t.state.opened, 1);
  // Opens for the counted library (My Library), not the active tab.
  assert.deepEqual(t.state.openArgs, [null, null, 1]);
  assert.equal(t.state.pref, "jura");

  await t.offer();
  assert.equal(t.state.prompts.length, 1);
  assert.equal(t.state.counted, 1);
});

test("declining the hint changes nothing", async () => {
  const t = setup({ choice: 1 });
  await t.offer();
  assert.equal(t.state.prompts.length, 1);
  assert.equal(t.state.opened, 0);
});

test("no hint without relations, without unassigned contributions or after an error", async () => {
  const neutral = setup({ relations: [] });
  await neutral.offer();
  assert.deepEqual(
    [neutral.state.counted, neutral.state.prompts.length],
    [0, 0],
  );

  const tidy = setup({ unlinked: 0 });
  await tidy.offer();
  assert.deepEqual([tidy.state.prompts.length, tidy.state.pref], [0, ""]);

  const broken = setup({ unlinked: new Error("database") });
  await broken.offer();
  assert.deepEqual(
    [broken.state.prompts.length, broken.state.errors.length],
    [0, 1],
  );
});
