import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { URL } from "node:url";
import { loadModule } from "./reconcile-helpers.mjs";

const reconcileTypes = loadModule("src/modules/reconcile/reconcileTypes.ts");
const stateMod = loadModule(
  "src/modules/reconcile/reconcileState.ts",
  {},
  { "./reconcileTypes": reconcileTypes },
);

const plain = (value) => JSON.parse(JSON.stringify(value));

function makeItem(id, title, overrides = {}) {
  return {
    itemID: id,
    title,
    creators: "Müller",
    year: "2024",
    edition: "",
    itemTypeName: "bookSection",
    deleted: false,
    ...overrides,
  };
}

function makeSamplePlan(overrides = {}) {
  const parent1 = makeItem(100, "Handbuch Verwaltungsrecht", {
    itemTypeName: "book",
    edition: "3",
  });
  const trashedParent = makeItem(101, "Alter Sammelband", {
    itemTypeName: "book",
    deleted: true,
  });

  return {
    libraryID: 1,
    libraryName: "Meine Bibliothek",
    editable: true,
    checkedChildren: 4,
    childCases: [
      {
        childID: 1,
        child: makeItem(1, "Beitrag Auto"),
        parentTitleInChild: "Handbuch Verwaltungsrecht",
        problem: "unlinked",
        group: "auto",
        currentParent: null,
        candidates: [{ ...parent1, match: "exactTitle" }],
        recommendedParentID: 100,
        draftID: null,
        changesByParentID: {
          100: [
            { field: "edition", before: "", after: "3" },
            {
              field: reconcileTypes.EDITORS_FIELD,
              before: "",
              after: "Schmidt",
            },
          ],
        },
      },
      {
        childID: 2,
        child: makeItem(2, "Beitrag Decide"),
        parentTitleInChild: "Handbuch VerwR",
        problem: "unlinked",
        group: "decide",
        currentParent: null,
        candidates: [{ ...parent1, match: "similarTitle" }],
        recommendedParentID: null,
        draftID: "draft-1",
        changesByParentID: {
          100: [
            {
              field: "bookTitle",
              before: "Handbuch VerwR",
              after: "Handbuch Verwaltungsrecht",
            },
          ],
        },
      },
      {
        childID: 3,
        child: makeItem(3, "Beitrag Create"),
        parentTitleInChild: "Neues Werk",
        problem: "unlinked",
        group: "create",
        currentParent: null,
        candidates: [],
        recommendedParentID: null,
        draftID: "draft-1",
        changesByParentID: {},
      },
      {
        childID: 4,
        child: makeItem(4, "Beitrag Papierkorb"),
        parentTitleInChild: "Alter Sammelband",
        problem: "trashedParent",
        group: "decide",
        currentParent: trashedParent,
        candidates: [],
        recommendedParentID: null,
        draftID: null,
        changesByParentID: {},
      },
    ],
    drafts: [
      {
        draftID: "draft-1",
        itemTypeName: "book",
        creators: [
          { creatorType: "editor", firstName: "Anna", lastName: "Weber" },
        ],
        fields: [
          {
            field: "title",
            required: true,
            value: "Neues Werk",
            suggestions: [{ value: "Neues Werk", count: 1 }],
          },
          {
            field: "date",
            required: false,
            value: "2024",
            suggestions: [{ value: "2024", count: 1 }],
          },
        ],
        childIDs: [3],
        collectionIDs: [],
      },
    ],
    parentFills: [
      {
        parentID: 100,
        parent: parent1,
        fields: [
          {
            field: "place",
            required: false,
            value: "Berlin",
            suggestions: [{ value: "Berlin", count: 2 }],
          },
          {
            field: "publisher",
            required: false,
            value: "",
            suggestions: [],
          },
        ],
        childIDs: [1, 2],
      },
    ],
    ...overrides,
  };
}

test("initial defaults per group: auto enabled, decide skipped, draft disabled, non-empty parentFill included", () => {
  const plan = makeSamplePlan();
  const state = stateMod.createInitialState(plan);

  assert.equal(state.autoSelected[1], true);
  assert.deepEqual(plain(state.decideChoices[2]), { kind: "skip" });
  assert.deepEqual(plain(state.decideChoices[4]), { kind: "skip" });
  assert.equal(state.draftEnabled["draft-1"], false);
  assert.equal(state.draftChildSelected["draft-1"][3], true);

  const decisions = stateMod.buildDecisions(plan, state);
  assert.deepEqual(plain(decisions.children), [
    { childID: 1, action: "link", parentID: 100 },
  ]);
  assert.deepEqual(plain(decisions.drafts), []);
  assert.deepEqual(plain(decisions.parentFills), [
    { parentID: 100, values: { place: "Berlin" } },
  ]);
  assert.equal(stateMod.countSelectedChanges(plan, state), 2);
});

test("unchecked change rows land in skipFields for auto and decide", () => {
  const plan = makeSamplePlan();
  const state = stateMod.createInitialState(plan);

  stateMod.setFieldSkipped(state, 1, "edition", true);
  stateMod.setDecideChoice(state, 2, { kind: "link", parentID: 100 });
  stateMod.setFieldSkipped(state, 2, "bookTitle", true);

  const decisions = stateMod.buildDecisions(plan, state);
  assert.deepEqual(plain(decisions.children), [
    { childID: 1, action: "link", parentID: 100, skipFields: ["edition"] },
    { childID: 2, action: "link", parentID: 100, skipFields: ["bookTitle"] },
  ]);

  stateMod.setFieldSkipped(state, 1, "edition", false);
  const afterReenable = stateMod.buildDecisions(plan, state);
  assert.equal(afterReenable.children[0].skipFields, undefined);
});

test("draft without title is not applied even when enabled", () => {
  const plan = makeSamplePlan();
  const state = stateMod.createInitialState(plan);

  stateMod.setDraftEnabled(state, "draft-1", true);
  stateMod.setDraftFieldValue(state, "draft-1", "title", "   ");

  assert.equal(stateMod.isDraftTitleValid(state, "draft-1"), false);
  const withoutTitle = stateMod.buildDecisions(plan, state);
  assert.deepEqual(plain(withoutTitle.drafts), []);
  assert.equal(
    withoutTitle.children.some((c) => c.childID === 3),
    false,
  );

  stateMod.setDraftFieldValue(
    state,
    "draft-1",
    "title",
    "  Neuer Sammelband  ",
  );
  assert.equal(stateMod.isDraftTitleValid(state, "draft-1"), true);
  const withTitle = stateMod.buildDecisions(plan, state);
  assert.deepEqual(plain(withTitle.drafts), [
    { draftID: "draft-1", values: { title: "Neuer Sammelband", date: "2024" } },
  ]);
  assert.equal(
    withTitle.children.some(
      (c) =>
        c.childID === 3 && c.action === "create" && c.draftID === "draft-1",
    ),
    true,
  );
});

test("decide choosing create activates the shared draft and emits create decision", () => {
  const plan = makeSamplePlan();
  const state = stateMod.createInitialState(plan);

  assert.equal(state.draftEnabled["draft-1"], false);
  stateMod.setDecideChoice(state, 2, { kind: "create", draftID: "draft-1" });
  assert.equal(state.draftEnabled["draft-1"], true);

  const decisions = stateMod.buildDecisions(plan, state);
  assert.equal(decisions.drafts.length, 1);
  assert.equal(decisions.drafts[0].draftID, "draft-1");
  assert.equal(
    decisions.children.some(
      (c) =>
        c.childID === 2 && c.action === "create" && c.draftID === "draft-1",
    ),
    true,
  );
  assert.equal(
    decisions.children.some(
      (c) =>
        c.childID === 3 && c.action === "create" && c.draftID === "draft-1",
    ),
    true,
  );
});

test("decide choosing restoreParent emits restoreParent decision", () => {
  const plan = makeSamplePlan();
  const state = stateMod.createInitialState(plan);

  stateMod.setDecideChoice(state, 4, { kind: "restoreParent" });
  const decisions = stateMod.buildDecisions(plan, state);
  assert.equal(
    decisions.children.some(
      (c) =>
        c.childID === 4 && c.action === "restoreParent" && c.parentID === 101,
    ),
    true,
  );
});

test("empty or whitespace parentFill values are not emitted", () => {
  const plan = makeSamplePlan();
  const state = stateMod.createInitialState(plan);

  stateMod.setParentFillValue(state, 100, "place", "   ");
  stateMod.setParentFillValue(state, 100, "publisher", "");

  const decisions = stateMod.buildDecisions(plan, state);
  assert.deepEqual(plain(decisions.parentFills), []);

  stateMod.setParentFillValue(state, 100, "publisher", " C.H. Beck ");
  const updated = stateMod.buildDecisions(plan, state);
  assert.deepEqual(plain(updated.parentFills), [
    { parentID: 100, values: { publisher: "C.H. Beck" } },
  ]);
});

test("read-only library produces no decisions and zero selected changes", () => {
  const plan = makeSamplePlan({ editable: false });
  const state = stateMod.createInitialState(plan);

  stateMod.setDraftEnabled(state, "draft-1", true);
  stateMod.setDecideChoice(state, 2, { kind: "link", parentID: 100 });

  assert.equal(stateMod.countSelectedChanges(plan, state), 0);
  assert.deepEqual(plain(stateMod.buildDecisions(plan, state)), {
    children: [],
    drafts: [],
    parentFills: [],
  });
});

test("section bulk toggles affect all items beyond pagination threshold", () => {
  const autoCases = Array.from({ length: 65 }, (_, index) => ({
    childID: 1000 + index,
    child: makeItem(1000 + index, `Beitrag ${index}`),
    parentTitleInChild: "Großes Werk",
    problem: "unlinked",
    group: "auto",
    currentParent: null,
    candidates: [],
    recommendedParentID: 500,
    draftID: null,
    changesByParentID: {},
  }));
  const plan = makeSamplePlan({
    childCases: autoCases,
    drafts: [],
    parentFills: [],
  });
  const state = stateMod.createInitialState(plan);

  assert.equal(stateMod.countSelectedChanges(plan, state), 65);
  stateMod.setAllAutoSelected(plan, state, false);
  assert.equal(stateMod.countSelectedChanges(plan, state), 0);
  stateMod.setAllAutoSelected(plan, state, true);
  assert.equal(stateMod.countSelectedChanges(plan, state), 65);
});

test("decide-only drafts are hidden until chosen, ignored by Select all, and deactivated when deselected", () => {
  const plan = makeSamplePlan({
    childCases: [
      {
        childID: 10,
        child: makeItem(10, "Beitrag Decide A"),
        parentTitleInChild: "Kandidat-Werk",
        problem: "unlinked",
        group: "decide",
        currentParent: null,
        candidates: [
          {
            ...makeItem(200, "Kandidat-Werk", { itemTypeName: "book" }),
            match: "similarTitle",
          },
        ],
        recommendedParentID: null,
        draftID: "draft-decide-only",
        changesByParentID: {},
      },
      {
        childID: 11,
        child: makeItem(11, "Beitrag Decide B"),
        parentTitleInChild: "Kandidat-Werk",
        problem: "unlinked",
        group: "decide",
        currentParent: null,
        candidates: [],
        recommendedParentID: null,
        draftID: "draft-decide-only",
        changesByParentID: {},
      },
      {
        childID: 12,
        child: makeItem(12, "Beitrag Create"),
        parentTitleInChild: "Fehlendes Werk",
        problem: "unlinked",
        group: "create",
        currentParent: null,
        candidates: [],
        recommendedParentID: null,
        draftID: "draft-create",
        changesByParentID: {},
      },
    ],
    drafts: [
      {
        draftID: "draft-decide-only",
        itemTypeName: "book",
        creators: [],
        fields: [
          {
            field: "title",
            required: true,
            value: "Kandidat-Werk",
            suggestions: [],
          },
        ],
        childIDs: [10, 11],
        collectionIDs: [],
      },
      {
        draftID: "draft-create",
        itemTypeName: "book",
        creators: [],
        fields: [
          {
            field: "title",
            required: true,
            value: "Fehlendes Werk",
            suggestions: [],
          },
        ],
        childIDs: [12],
        collectionIDs: [],
      },
    ],
    parentFills: [],
  });
  const state = stateMod.createInitialState(plan);

  assert.deepEqual(
    stateMod.getVisibleDrafts(plan, state).map((d) => d.draftID),
    ["draft-create"],
  );

  // "Alle auswählen" activates only drafts with create children.
  stateMod.setAllDraftsEnabled(plan, state, true);
  assert.equal(state.draftEnabled["draft-create"], true);
  assert.equal(state.draftEnabled["draft-decide-only"], false);

  // Choosing "create" on Decide A makes draft-decide-only visible and active.
  stateMod.setDecideChoice(state, 10, {
    kind: "create",
    draftID: "draft-decide-only",
  });
  assert.equal(state.draftEnabled["draft-decide-only"], true);
  assert.deepEqual(
    stateMod.getVisibleDrafts(plan, state).map((d) => d.draftID),
    ["draft-decide-only", "draft-create"],
  );

  // Choosing "create" on Decide B too; switching A back to skip keeps draft active because B still chooses it.
  stateMod.setDecideChoice(state, 11, {
    kind: "create",
    draftID: "draft-decide-only",
  });
  stateMod.setDecideChoice(state, 10, { kind: "skip" });
  assert.equal(state.draftEnabled["draft-decide-only"], true);

  // Switching B away deactivates and hides the orphaned decide-only draft.
  stateMod.setDecideChoice(state, 11, { kind: "skip" });
  assert.equal(state.draftEnabled["draft-decide-only"], false);
  assert.deepEqual(
    stateMod.getVisibleDrafts(plan, state).map((d) => d.draftID),
    ["draft-create"],
  );

  // Even if manually enabled with no referencing child, buildDecisions and countSelectedChanges omit it.
  stateMod.setDraftEnabled(state, "draft-decide-only", true);
  stateMod.setDraftChildSelected(state, "draft-create", 12, false);
  const decisions = stateMod.buildDecisions(plan, state);
  assert.deepEqual(plain(decisions.drafts), []);
  assert.deepEqual(plain(decisions.children), []);
  assert.equal(stateMod.countSelectedChanges(plan, state), 0);
});

test("buildUndoConfirmMessage includes timestamp, count, and up to 10 titles with overflow note", () => {
  const translate = (key, args = {}) => {
    switch (key) {
      case "reconcile-undo-confirm":
        return `Undo ${args.date} (${args.count})`;
      case "reconcile-undo-confirm-titles":
        return "Affected:";
      case "reconcile-item-untitled":
        return "(untitled)";
      case "reconcile-list-more":
        return `and ${args.count} more`;
      default:
        return key;
    }
  };

  const emptyMsg = stateMod.buildUndoConfirmMessage(
    {
      libraryID: 1,
      timestamp: "2026-12-26T18:40:00Z",
      changedItems: 2,
      titles: [],
    },
    "26.12.26, 18:40",
    translate,
  );
  assert.equal(emptyMsg, "Undo 26.12.26, 18:40 (2)");

  const titles = Array.from({ length: 12 }, (_, idx) =>
    idx === 1 ? "   " : `Beitrag ${idx + 1}`,
  );
  const fullMsg = stateMod.buildUndoConfirmMessage(
    {
      libraryID: 1,
      timestamp: "2026-12-26T18:40:00Z",
      changedItems: 12,
      titles,
    },
    "26.12.26, 18:40",
    translate,
  );
  const lines = fullMsg.split("\n");
  assert.equal(lines[0], "Undo 26.12.26, 18:40 (12)");
  assert.equal(lines[2], "Affected:");
  assert.equal(lines[3], "• Beitrag 1");
  assert.equal(lines[4], "• (untitled)");
  assert.equal(lines[12], "• Beitrag 10");
  assert.equal(lines[13], "• and 2 more");
  assert.equal(lines.length, 14);
});

test("describeUndoResult distinguishes read-only, undone, none, and failed outcomes", () => {
  const base = {
    restoredItems: 0,
    trashedParents: 0,
    skipped: [],
    failed: [],
    readOnly: false,
    undoAvailable: false,
  };
  const check = (result, expected) => {
    const view = stateMod.describeUndoResult(result);
    assert.deepEqual(
      { summary: view.summary, hasFailed: view.hasFailed },
      expected,
    );
  };

  check(
    { ...base, readOnly: true, undoAvailable: true },
    { summary: "readOnly", hasFailed: false },
  );

  check({ ...base, restoredItems: 2 }, { summary: "undone", hasFailed: false });

  check(
    {
      ...base,
      trashedParents: 1,
      failed: [{ itemID: 9, title: "Beitrag", detail: "DB locked" }],
      undoAvailable: true,
    },
    { summary: "undone", hasFailed: true },
  );

  check(
    {
      ...base,
      skipped: [{ itemID: 3, title: "Geändert" }],
    },
    { summary: "none", hasFailed: false },
  );

  check(
    {
      ...base,
      skipped: [{ itemID: 3, title: "Geändert" }],
      failed: [{ itemID: 9, title: "Fehler" }],
      undoAvailable: true,
    },
    { summary: "none", hasFailed: true },
  );

  check(
    {
      ...base,
      failed: [{ itemID: 9, title: "Fehler", detail: "Disk full" }],
      undoAvailable: true,
    },
    { summary: null, hasFailed: true },
  );

  check(base, { summary: "none", hasFailed: false });
});

test("reconcileWindow stylesheet uses a self-contained light/dark palette without Zotero variables or system colors", () => {
  const source = readFileSync(
    new URL("../src/modules/reconcile/reconcileWindow.ts", import.meta.url),
    "utf8",
  );
  const match = source.match(/const RECONCILE_STYLES = `([\s\S]*?)`;/);
  assert.ok(match, "expected RECONCILE_STYLES template literal");
  const css = match[1];

  assert.match(css, /color-scheme:\s*light dark/);
  assert.match(css, /@media\s*\(prefers-color-scheme:\s*dark\)/);
  assert.match(css, /accent-color:\s*var\(--mz-/);

  const forbiddenVars = /--(?:fill|material|accent|text-color)[a-z0-9-]*/i;
  assert.equal(
    forbiddenVars.test(css),
    false,
    `Forbidden Zotero CSS variable found: ${css.match(forbiddenVars)?.[0]}`,
  );

  const forbiddenSystemColors =
    /\b(?:Canvas|CanvasText|ButtonFace|ButtonText|Field|FieldText|Highlight|HighlightText|LinkText|GrayText|Window|WindowText)\b/;
  assert.equal(
    forbiddenSystemColors.test(css),
    false,
    `Forbidden CSS system color found: ${css.match(forbiddenSystemColors)?.[0]}`,
  );

  for (const opacityMatch of css.matchAll(/opacity:\s*([0-9.]+)/g)) {
    const val = Number(opacityMatch[1]);
    assert.ok(
      val >= 0.6,
      `Opacity ${val} is below 0.6 and risks unreadable disabled controls`,
    );
  }
});

test("all reconcile-* localization keys used in reconcileWindow.ts exist in de-DE and en-US", () => {
  const source = readFileSync(
    new URL("../src/modules/reconcile/reconcileWindow.ts", import.meta.url),
    "utf8",
  );
  const usedKeys = new Set();
  for (const match of source.matchAll(/["'](reconcile-[a-z0-9-]+)["']/g)) {
    usedKeys.add(match[1]);
  }
  assert.ok(
    usedKeys.size > 20,
    "expected reconcile keys in reconcileWindow.ts",
  );

  for (const locale of ["de-DE", "en-US"]) {
    const ftl = readFileSync(
      new URL(`../addon/locale/${locale}/addon.ftl`, import.meta.url),
      "utf8",
    );
    const definedKeys = new Set(
      ftl
        .split("\n")
        .map((line) => line.replace(/\r$/, "").match(/^([a-z][\w-]*) =/))
        .filter(Boolean)
        .map(([, key]) => key),
    );
    const missing = Array.from(usedKeys).filter((key) => !definedKeys.has(key));
    assert.deepEqual(
      missing,
      [],
      `Missing localization keys in ${locale}/addon.ftl: ${missing.join(", ")}`,
    );
  }
});
