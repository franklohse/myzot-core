import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate, setTimeout } from "node:timers";
import { loadModule, testGetString } from "./module-loader.mjs";

const review = loadModule(
  "src/modules/review/reviewEntries.ts",
  {},
  {
    "../caseCreatorCheck": loadModule("src/modules/caseCreatorCheck.ts"),
  },
);
const { validateProfileObject } = loadModule("src/config/profileValidator.ts");
const list = {
  menuLabel: "Abschluss",
  menuLabelEn: "Finish",
  title: "Liste",
  intro: "Schritte",
  steps: [{ title: "Kopie", text: "Speichern Sie eine Kopie." }],
};
const profile = {
  completionChecklist: list,
  libraryCheck: {
    menuLabel: "Prüfen",
    uniqueShortTitles: true,
    checkParents: true,
    types: {
      book: { required: ["date"], duplicateBy: ["date", "place"] },
      bookSection: { pageRange: true },
      webpage: { anyOf: [["DOI"], ["url", "accessDate"]] },
      report: { checkNames: true },
    },
  },
  parentUri: { relations: [{ childType: "bookSection", parentType: "book" }] },
};
const entry = (id, type, fields = {}) => ({
  id,
  type,
  fields,
  title: "Title " + id,
});
const run = (...entries) => [...review.reviewEntries(entries, profile)].flat();
const book = entry(1, "book", { date: "2010", place: "A", shortTitle: "ABC" });

test("review tools are opt-in and malformed rules block import", () => {
  assert.equal(validateProfileObject({}).isValid, true);
  assert.equal(validateProfileObject(profile).isValid, true);
  for (const step of [null, {}, { title: "A", text: " " }]) {
    assert.equal(
      validateProfileObject({ completionChecklist: { ...list, steps: [step] } })
        .isValid,
      false,
    );
  }
  for (const rule of [
    {},
    { required: [] },
    { duplicateBy: [false] },
    { pageRange: 1 },
    { anyOf: [[]] },
    { required: [""] },
  ]) {
    assert.equal(
      validateProfileObject({
        libraryCheck: { menuLabel: "Check", types: { book: rule } },
      }).isValid,
      false,
    );
  }
  assert.equal(
    validateProfileObject({ libraryCheck: { menuLabel: "Check" } }).isValid,
    false,
  );
  assert.equal([...review.reviewEntries([book], {})].length, 0);
});

test("only missing values are suggested, and one complete alternative suffices", () => {
  const findings = run(
    entry(2, "webpage", { url: "example", accessDate: " " }),
    entry(3, "book"),
  );
  assert.deepEqual(JSON.parse(JSON.stringify(findings.map((f) => f.choices))), [
    [["DOI"], ["accessDate"]],
    [["date"]],
  ]);
  assert.equal(
    run(
      entry(1, "webpage", { DOI: "x" }),
      entry(2, "webpage", { url: "x", accessDate: "2020" }),
    ).length,
    0,
  );
});

test("both sides of complete duplicates and short-title collisions are marked", () => {
  const other = entry(2, "book", {
    date: "2010",
    place: " a ",
    shortTitle: "abc",
  });
  assert.deepEqual(
    run(book, other).map((f) => f.kind),
    ["duplicate", "short-title", "duplicate", "short-title"],
  );
  assert.equal(
    run(book, {
      ...other,
      title: book.title,
      fields: { date: "2010", shortTitle: "ABC" },
    }).length,
    0,
  );
});

test("contributions may share their parent's short title but need one matching parent", () => {
  const child = {
    ...entry(2, "bookSection", { pages: "12–15", shortTitle: "ABC" }),
    parentIDs: [1],
  };
  assert.equal(run(child, book).length, 0);
  for (const parentIDs of [[], [1, 3], [99], [3], [2]]) {
    assert.deepEqual(
      run({ ...child, parentIDs }, book, entry(3, "report")).map((f) => f.kind),
      ["parent"],
    );
  }
  assert.deepEqual(
    run({ ...child, fields: { pages: "12" } }, book).map((f) => f.kind),
    ["pages"],
  );
});

test("single names use the shared creator check only on enabled types", () => {
  const creators = [
    { creatorType: "author", lastName: "Single" },
    { firstName: "A", lastName: "B" },
  ];
  assert.deepEqual(
    run({ ...entry(2, "report"), creators }, { ...book, creators }).map(
      (f) => f.name,
    ),
    ["Single"],
  );
});

test("library adapter requests IDs, yields in batches and skips non-regular and deleted entries", async () => {
  const ids = Array.from({ length: 201 }, (_, i) => i + 1);
  const batches = [];
  const Zotero = {
    getMainWindow: () => ({ setTimeout }),
    Items: {
      getAll: async (...args) => {
        assert.deepEqual(args, [7, true, false, true]);
        return ids;
      },
      getAsync: async (part) => {
        batches.push(part.length);
        return part.map((id) => ({
          id,
          libraryID: 7,
          deleted: id === 2,
          isRegularItem: () => id !== 3,
          itemTypeID: 1,
          getField: (key) => (key === "date" && id > 3 ? "2000" : ""),
        }));
      },
    },
    ItemTypes: { getName: () => "book" },
  };
  const { scanLibrary } = loadModule(
    "src/modules/review/scanLibrary.ts",
    { Zotero },
    {
      "./reviewEntries": review,
      "../caseGenreExtra": loadModule("src/modules/caseGenreExtra.ts"),
      "../parentUriExtra": loadModule("src/modules/parentUriExtra.ts"),
    },
  );
  const result = await scanLibrary(7, profile, () => false);
  assert.deepEqual(batches, [100, 100, 1]);
  assert.equal(result.count, 1);
  assert.equal(result.groups.get("missing")[0].entry.id, 1);
  assert.equal(await scanLibrary(7, profile, () => true), undefined);
});

function mockTools() {
  let active = {};
  const prefs = new Map();
  const nodes = [];
  const selected = [];
  const doc = {
    createElementNS(_, tag) {
      const node = {
        tag,
        ownerDocument: doc,
        appendChild() {},
        setAttribute() {},
        addEventListener(event, fn) {
          this[event] = fn;
        },
      };
      nodes.push(node);
      return node;
    },
    getElementById: () => ({ ownerDocument: doc, appendChild() {} }),
  };
  class Dialog {
    window = {
      document: doc,
      close: () => {
        this.window.closed = true;
        this.data.unloadCallback();
      },
    };
    addCell() {
      return this;
    }
    setDialogData(data) {
      this.data = data;
      return this;
    }
    open() {
      nodes.length = 0;
      this.data.loadCallback();
    }
  }
  const Zotero = {
    locale: "de-DE",
    Prefs: {
      get: (key) => prefs.get(key),
      set: (key, val) => prefs.set(key, val),
    },
    getMainWindow: () => ({
      ZoteroPane: {
        getSelectedLibraryID: () => 7,
        selectItem: (id) => selected.push(id),
      },
      focus() {},
    }),
    logError(error) {
      throw error;
    },
  };
  const { reviewTools } = loadModule(
    "src/modules/review/reviewWindow.ts",
    { Zotero, ztoolkit: { Dialog } },
    {
      "../../../package.json": { config: { prefsPrefix: "test" } },
      "../../config/profileStore": { getActiveProfileDefinition: () => active },
      "../../utils/locale": { getString: testGetString },
      "./scanLibrary": {
        scanLibrary: async () => ({
          count: 1,
          groups: new Map([["missing", run(entry(4, "book"))]]),
        }),
      },
    },
  );
  return {
    Zotero,
    nodes,
    reviewTools,
    selected,
    activate: (p) => (active = p),
  };
}

test("tool labels follow the current profile; checklist persists and clears", () => {
  const {
    Zotero,
    nodes,
    reviewTools: [check, finish],
    activate,
  } = mockTools();
  assert.equal(check.label(), "");
  assert.equal(finish.label(), "");
  activate(profile);
  assert.equal(finish.label(), "Abschluss");
  Zotero.locale = "en-US";
  assert.equal(finish.label(), "Finish");
  const box = () => nodes.find((n) => n.tag === "input");
  const close = () => nodes.at(-1).click();
  finish.command();
  box().checked = true;
  box().change();
  close();
  finish.command();
  assert.equal(box().checked, true);
  nodes.find((n) => n.textContent === "Alle Häkchen entfernen").click();
  close();
  finish.command();
  assert.equal(box().checked, false);
});

test("result rows display profile labels and select the matching entry", async () => {
  const {
    nodes,
    reviewTools: [check],
    activate,
    selected,
  } = mockTools();
  activate({
    ...profile,
    itemTypes: { book: { fields: [{ key: "date", label: "Ausgabejahr" }] } },
  });
  check.command();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(nodes.some((n) => n.textContent === "Ergänzen Sie: Ausgabejahr."));
  nodes.find((n) => n.tag === "button" && !n.textContent).click();
  assert.deepEqual(selected, [4]);
});
