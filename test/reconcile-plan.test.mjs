import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultRelations,
  loadReconcileModules,
} from "./reconcile-helpers.mjs";

const EDITORS = "creators:editor";

function setup(options = {}) {
  const env = loadReconcileModules(options);
  const { lib } = env;
  const book = (fields, extra = {}) =>
    lib.addItem({ type: "book", fields, ...extra });
  const section = (fields, extra = {}) =>
    lib.addItem({ type: "bookSection", fields, ...extra });
  // The plan is plain data; copying it out of the VM realm keeps deepEqual
  // independent of the realm's Array/Object prototypes.
  const build = async () =>
    plain(await env.plan.buildReconcilePlan(lib.libraryID));
  return { ...env, book, section, build };
}

function caseOf(plan, item) {
  return plan.childCases.find((entry) => entry.childID === item.id);
}

function field(inputs, name) {
  return inputs.find((input) => input.field === name);
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test("(a) imported book sections without parents are grouped into drafts", async () => {
  const { section, build } = setup();
  const editor = (lastName, firstName = "X") => ({
    creatorType: "editor",
    firstName,
    lastName,
  });
  const author = (lastName) => ({ creatorType: "author", lastName });
  // Three contributions of the same Festschrift, the short titles are those
  // of the articles.
  const fs1 = section(
    {
      title: "Die Haftung des Erben",
      bookTitle: "Festschrift für Hans Meier",
      shortTitle: "Haftung des Erben",
      date: "2020",
      place: "Berlin",
      publisher: "Duncker & Humblot",
    },
    {
      creators: [author("Schulz"), editor("Weber", "Anna")],
      collections: [3],
    },
  );
  const fs2 = section(
    {
      title: "Vertrag und Vertrauen",
      bookTitle: "Festschrift für Hans Meier",
      shortTitle: "Vertrag",
      date: "2020",
      place: "Berlin",
      edition: "1. Aufl.",
    },
    {
      creators: [
        author("Krause"),
        editor("Weber", "Anna"),
        editor("Lang", "Bernd"),
      ],
      collections: [5],
    },
  );
  const fs3 = section(
    {
      title: "Erbrecht heute",
      bookTitle: "festschrift für Hans Meier ",
      date: "2021",
      edition: "1",
    },
    { collections: [3] },
  );
  // Two contributions that agree on a short title.
  const hb1 = section(
    {
      title: "Grundrechte",
      bookTitle: "Handbuch des Staatsrechts",
      shortTitle: "HStR",
    },
    {},
  );
  const hb2 = section(
    {
      title: "Staatsziele",
      bookTitle: "Handbuch des Staatsrechts",
      shortTitle: "HStR",
    },
    {},
  );
  const singles = [
    "Alpha Sammelband",
    "Beta Sammelband",
    "Gamma Sammelband",
  ].map((bookTitle, index) =>
    section({ title: `Aufsatz ${index}`, bookTitle, shortTitle: `A${index}` }),
  );

  const plan = await build();
  assert.equal(plan.checkedChildren, 8);
  assert.equal(plan.childCases.length, 8);
  assert.ok(plan.childCases.every((entry) => entry.group === "create"));
  assert.ok(plan.childCases.every((entry) => entry.problem === "unlinked"));
  assert.equal(plan.drafts.length, 5);

  const fsDraftID = caseOf(plan, fs1).draftID;
  assert.ok(fsDraftID);
  assert.equal(caseOf(plan, fs2).draftID, fsDraftID);
  assert.equal(caseOf(plan, fs3).draftID, fsDraftID);
  const fsDraft = plan.drafts.find((draft) => draft.draftID === fsDraftID);
  assert.equal(fsDraft.itemTypeName, "book");
  assert.deepEqual(
    [...fsDraft.childIDs].sort(),
    [fs1.id, fs2.id, fs3.id].sort(),
  );
  assert.deepEqual(plain(fsDraft.collectionIDs), [3, 5]);
  assert.equal(fsDraft.fields[0].field, "title");
  assert.equal(fsDraft.fields[0].value, "Festschrift für Hans Meier");
  assert.equal(fsDraft.fields[0].required, true);
  // 2020 against 2021: no guess, only suggestions.
  assert.equal(field(fsDraft.fields, "date").value, "");
  assert.deepEqual(plain(field(fsDraft.fields, "date").suggestions), [
    { value: "2020", count: 2 },
    { value: "2021", count: 1 },
  ]);
  assert.equal(field(fsDraft.fields, "place").value, "Berlin");
  assert.equal(field(fsDraft.fields, "edition").required, false);
  assert.equal(field(fsDraft.fields, "publisher").value, "Duncker & Humblot");
  // Short titles of the articles are not proposed for the work.
  const fsShort = field(fsDraft.fields, "shortTitle");
  assert.equal(fsShort.value, "");
  assert.equal(fsShort.suggestions.length, 2);
  // No field twice, fields not present in any contribution are left out.
  const names = fsDraft.fields.map((input) => input.field);
  assert.equal(new Set(names).size, names.length);
  assert.equal(field(fsDraft.fields, "ISBN"), undefined);
  // Editors of the contribution with the most editors.
  assert.deepEqual(plain(fsDraft.creators), [
    { creatorType: "editor", firstName: "Anna", lastName: "Weber" },
    { creatorType: "editor", firstName: "Bernd", lastName: "Lang" },
  ]);

  const hbDraft = plan.drafts.find(
    (draft) => draft.draftID === caseOf(plan, hb1).draftID,
  );
  assert.equal(caseOf(plan, hb2).draftID, hbDraft.draftID);
  assert.equal(field(hbDraft.fields, "shortTitle").value, "HStR");

  const singleDrafts = new Set(
    singles.map((item) => caseOf(plan, item).draftID),
  );
  assert.equal(singleDrafts.size, 3);

  // Stable order by parent title, then contribution title.
  assert.deepEqual(
    plan.childCases.map((entry) =>
      entry.parentTitleInChild.toLowerCase().trim(),
    ),
    [
      "alpha sammelband",
      "beta sammelband",
      "festschrift für hans meier",
      "festschrift für hans meier",
      "festschrift für hans meier",
      "gamma sammelband",
      "handbuch des staatsrechts",
      "handbuch des staatsrechts",
    ],
  );
});

test("(a2) different editions of a missing parent get separate drafts", async () => {
  const { section, build } = setup();
  const a = section({
    title: "A",
    bookTitle: "Kommentar zum BGB",
    edition: "8",
  });
  const b = section({
    title: "B",
    bookTitle: "Kommentar zum BGB",
    edition: "9. Auflage",
  });
  const c = section({ title: "C", bookTitle: "Kommentar zum BGB" });
  const plan = await build();
  const ids = [a, b, c].map((item) => caseOf(plan, item).draftID);
  assert.equal(new Set(ids).size, 3);
  assert.equal(plan.drafts.length, 3);

  // With only one edition group, a contribution without edition joins it.
  const second = setup();
  const d = second.section({
    title: "D",
    bookTitle: "Kommentar zum HGB",
    edition: "3",
  });
  const e = second.section({ title: "E", bookTitle: "Kommentar zum HGB" });
  const plan2 = await second.build();
  assert.equal(plan2.drafts.length, 1);
  assert.equal(caseOf(plan2, d).draftID, caseOf(plan2, e).draftID);
});

test("(b) similar title is decide, exact title is auto", async () => {
  const { book, section, build } = setup();
  const work = book({
    title: "Handbuch des Verfassungsrechts: Darstellung in Einzelbeiträgen",
    date: "2021",
  });
  const similar = section({
    title: "Föderalismus",
    bookTitle: "Handbuch des Verfassungsrechts",
  });
  const exact = section({
    title: "Demokratie",
    bookTitle: "handbuch des verfassungsrechts: darstellung in einzelbeiträgen",
  });
  const plan = await build();

  const similarCase = caseOf(plan, similar);
  assert.equal(similarCase.group, "decide");
  assert.equal(similarCase.recommendedParentID, null);
  assert.equal(similarCase.candidates.length, 1);
  assert.equal(similarCase.candidates[0].itemID, work.id);
  assert.equal(similarCase.candidates[0].match, "similarTitle");
  assert.ok(similarCase.draftID, "decide keeps the option to create the work");

  const exactCase = caseOf(plan, exact);
  assert.equal(exactCase.group, "auto");
  assert.equal(exactCase.problem, "unlinked");
  assert.equal(exactCase.recommendedParentID, work.id);
  assert.equal(exactCase.draftID, null);
  assert.deepEqual(
    plain(exactCase.changesByParentID[work.id].find((c) => c.field === "date")),
    { field: "date", before: "", after: "2021" },
  );
});

test("similar titles are conservative", async () => {
  const { plan } = loadReconcileModules();
  const n = plan.normalizeTitleForComparison;
  const similar = (a, b) => plan.isSimilarTitle(n(a), n(b));
  assert.equal(n("„Recht“ und  Moral – heute!"), "recht und moral heute");
  assert.ok(
    similar("Festschrift für Hans Meier.", "Festschrift für Hans Meier"),
  );
  assert.ok(
    similar(
      "Festschrift für Hans Meier",
      "Festschrift für Hans Meier zum 70. Geburtstag",
    ),
  );
  assert.ok(
    !similar(
      "Handbuch des Staatsrechts Band 3",
      "Handbuch des Staatsrechts Band 4",
    ),
  );
  assert.ok(!similar("Kommentar zum BGB", "Kommentar zum HGB"));
  assert.ok(
    !similar("Strafrecht", "Strafrecht AT"),
    "short prefixes do not count",
  );
  assert.ok(!similar("", "Strafrecht"));
});

test("(c) two editions of the same commentary are decide", async () => {
  const { book, section, build } = setup();
  const eighth = book({
    title: "Münchener Kommentar zum BGB",
    edition: "8",
    date: "2019",
  });
  const ninth = book({
    title: "Münchener Kommentar zum BGB",
    edition: "9",
    date: "2022",
  });
  const child = section({
    title: "§ 433",
    bookTitle: "Münchener Kommentar zum BGB",
    edition: "9",
  });
  const plan = await build();
  const entry = caseOf(plan, child);
  assert.equal(entry.group, "decide");
  assert.equal(entry.recommendedParentID, null);
  assert.deepEqual(
    entry.candidates.map((c) => [c.itemID, c.match]),
    [
      [ninth.id, "exactTitle"],
      [eighth.id, "exactTitle"],
    ],
  );
  assert.ok(entry.changesByParentID[eighth.id]);
  assert.ok(entry.changesByParentID[ninth.id]);

  // A single exact match whose edition contradicts the contribution is decide.
  const other = setup();
  other.book({ title: "Staudinger BGB", edition: "13" });
  const wrongEdition = other.section({
    title: "§ 1",
    bookTitle: "Staudinger BGB",
    edition: "14",
  });
  const plan2 = await other.build();
  assert.equal(caseOf(plan2, wrongEdition).group, "decide");
});

test("(d) an empty parent field never empties a contribution and becomes a fill", async () => {
  const { book, section, build, plan: planModule } = setup();
  const work = book({ title: "Sammelband", place: "Berlin" });
  const child = section(
    { title: "Beitrag", bookTitle: "Sammelband", date: "2020", place: "" },
    { extra: { parent: work }, mutual: [work] },
  );
  const changes = planModule.computeChildFieldChanges(work, child);
  assert.deepEqual(plain(changes), [
    { field: "place", before: "", after: "Berlin" },
  ]);
  assert.ok(!changes.some((change) => change.after === ""));

  const plan = await build();
  const entry = caseOf(plan, child);
  assert.equal(entry.problem, "differs");
  assert.equal(entry.group, "auto");
  assert.equal(entry.recommendedParentID, work.id);
  assert.equal(entry.currentParent.itemID, work.id);

  const fill = plan.parentFills.find((f) => f.parentID === work.id);
  assert.ok(fill);
  assert.deepEqual(fill.childIDs, [child.id]);
  assert.deepEqual(plain(field(fill.fields, "date")), {
    field: "date",
    required: true,
    value: "2020",
    suggestions: [{ value: "2020", count: 1 }],
  });
  // Required but nowhere present: still offered, without value.
  assert.equal(field(fill.fields, "shortTitle").value, "");
  assert.equal(field(fill.fields, "shortTitle").required, true);
  // Optional and nowhere present: not offered.
  assert.equal(field(fill.fields, "edition"), undefined);
  assert.equal(field(fill.fields, "place"), undefined);
});

test("(e) matches only by short title or only by relation are decide", async () => {
  const { book, section, build } = setup();
  const byShort = book({
    title: "Handbuch des Staatsrechts der Bundesrepublik",
    shortTitle: "HStR",
  });
  const byRelation = book({ title: "Ganz anderer Titel" });
  const shortChild = section({
    title: "Grundrechte",
    bookTitle: "Staatsrechtshandbuch",
    shortTitle: "hstr",
  });
  const relatedChild = section(
    { title: "Kapitel", bookTitle: "Unbekanntes Werk" },
    { related: [byRelation] },
  );
  const plan = await build();
  const shortCase = caseOf(plan, shortChild);
  assert.equal(shortCase.group, "decide");
  assert.deepEqual(
    shortCase.candidates.map((c) => [c.itemID, c.match]),
    [[byShort.id, "shortTitle"]],
  );
  const relatedCase = caseOf(plan, relatedChild);
  assert.equal(relatedCase.group, "decide");
  assert.deepEqual(
    relatedCase.candidates.map((c) => [c.itemID, c.match]),
    [[byRelation.id, "related"]],
  );
  assert.ok(relatedCase.draftID);
});

test("(f) multiple, broken, trashed and wrong-type links", async () => {
  const { lib, book, section, build } = setup();
  const a = book({ title: "Werk A" });
  const b = book({ title: "Werk B" });
  const multiple = section(
    { title: "M", bookTitle: "Werk A" },
    { extra: [{ parent: a }, { parent: b }] },
  );

  book({ title: "Werk C" });
  const broken = section(
    { title: "K", bookTitle: "Werk C" },
    { extra: "parent-uri: http://zotero.org/users/local/fake1/items/NOPE" },
  );

  const trashed = book({ title: "Werk D" }, { deleted: true });
  const trashedChild = section(
    { title: "T", bookTitle: "Werk D" },
    { extra: { parent: trashed } },
  );

  const article = lib.addItem({
    type: "journalArticle",
    fields: { title: "Werk E" },
  });
  const wrongType = section(
    { title: "W", bookTitle: "Werk E" },
    { extra: { parent: article } },
  );

  const plan = await build();

  const m = caseOf(plan, multiple);
  assert.equal(m.problem, "multipleLinks");
  assert.equal(m.group, "decide");
  assert.equal(m.currentParent, null);
  assert.deepEqual(
    m.candidates.map((c) => [c.itemID, c.match]).sort(),
    [
      [a.id, "existingLink"],
      [b.id, "existingLink"],
    ].sort(),
  );

  const k = caseOf(plan, broken);
  assert.equal(k.problem, "brokenLink");
  assert.equal(k.group, "decide", "never auto, even with an exact title");
  assert.equal(k.candidates[0].match, "exactTitle");
  assert.equal(k.recommendedParentID, null);

  const t = caseOf(plan, trashedChild);
  assert.equal(t.problem, "trashedParent");
  assert.equal(t.group, "decide");
  assert.equal(t.currentParent.itemID, trashed.id);
  assert.equal(t.currentParent.deleted, true);
  assert.ok(t.changesByParentID[trashed.id]);

  const w = caseOf(plan, wrongType);
  assert.equal(w.problem, "wrongParentType");
  assert.equal(w.group, "decide");
  assert.equal(w.currentParent.itemID, article.id);
  assert.equal(w.currentParent.itemTypeName, "journalArticle");
  assert.deepEqual(plain(w.changesByParentID[article.id]), []);
});

test("(g) missing editors are auto, different editors are decide", async () => {
  const { book, section, build } = setup();
  const work = book(
    { title: "Sammelband" },
    {
      creators: [
        { creatorType: "editor", firstName: "Hans", lastName: "Meier" },
      ],
    },
  );
  const without = section(
    { title: "Ohne", bookTitle: "Sammelband" },
    { extra: { parent: work }, mutual: [work] },
  );
  const differing = section(
    { title: "Anders", bookTitle: "Sammelband" },
    {
      extra: { parent: work },
      mutual: [work],
      creators: [{ creatorType: "editor", firstName: "Eva", lastName: "Roth" }],
    },
  );
  const same = section(
    { title: "Gleich", bookTitle: "Sammelband" },
    {
      extra: { parent: work },
      mutual: [work],
      creators: [
        { creatorType: "author", lastName: "Autor" },
        { creatorType: "editor", firstName: "Hans", lastName: "Meier" },
      ],
    },
  );
  const plan = await build();

  const w = caseOf(plan, without);
  assert.equal(w.group, "auto");
  assert.deepEqual(plain(w.changesByParentID[work.id]), [
    { field: EDITORS, before: "", after: "Meier, Hans" },
  ]);
  const d = caseOf(plan, differing);
  assert.equal(d.problem, "differs");
  assert.equal(d.group, "decide");
  assert.equal(d.recommendedParentID, null);
  assert.equal(d.candidates[0].itemID, work.id);
  assert.deepEqual(plain(d.changesByParentID[work.id]), [
    { field: EDITORS, before: "Roth, Eva", after: "Meier, Hans" },
  ]);
  assert.equal(caseOf(plan, same), undefined);
});

test("getExpectedEditors follows the creator rule", async () => {
  const { lib, book, plan } = setup();
  const work = book(
    {},
    {
      creators: [
        { creatorType: "author", firstName: "A", lastName: "Autor" },
        { creatorType: "editor", name: "Institut" },
        { creatorType: "translator", lastName: "Ignoriert" },
      ],
    },
  );
  const child = lib.addItem({ type: "bookSection" });
  assert.deepEqual(plain(plan.getExpectedEditors(work, child)), [
    { creatorType: "editor", firstName: "A", lastName: "Autor" },
    { creatorType: "editor", name: "Institut", fieldMode: 1 },
  ]);
  const article = lib.addItem({ type: "encyclopediaArticle" });
  assert.equal(plan.getExpectedEditors(work, article), null);
});

test("(h) a read-only library is marked as not editable", async () => {
  const { lib, section, build } = setup({
    library: { name: "Lehrstuhl", editable: false },
  });
  section({ title: "X", bookTitle: "Y" });
  const plan = await build();
  assert.equal(plan.editable, false);
  assert.equal(plan.libraryName, "Lehrstuhl");
  assert.equal(plan.libraryID, lib.libraryID);
  assert.equal(plan.childCases.length, 1);

  lib.setEditable(true);
  assert.equal((await build()).editable, true);
});

test("(i) a linked and consistent contribution is no case; the check never writes", async () => {
  const { lib, book, section, build } = setup();
  const work = book({
    title: "Sammelband",
    shortTitle: "SB",
    date: "2020",
    place: "Bonn",
  });
  section(
    {
      title: "Beitrag",
      bookTitle: "Sammelband",
      shortTitle: "SB",
      date: "2020",
      place: "Bonn",
    },
    { extra: ["Notiz", { parent: work }], mutual: [work] },
  );
  lib.addItem({ type: "journalArticle", fields: { title: "Kein Beitrag" } });
  const plan = await build();
  assert.equal(plan.checkedChildren, 1);
  assert.deepEqual(plain(plan.childCases), []);
  assert.deepEqual(plain(plan.parentFills), []);
  assert.deepEqual(plain(plan.drafts), []);
  for (const item of lib.items.values()) {
    assert.equal(item.saveCalls, 0);
  }
});

test("(k) required parent fields without any proposal open no fill case", async () => {
  const { book, section, build } = setup();
  // Parent lacks shortTitle, date and place (all required), the contribution
  // has none of them either: nothing to propose, no case.
  const bare = book({ title: "Ohne Angaben" });
  section(
    { title: "Beitrag 1", bookTitle: "Ohne Angaben" },
    { extra: { parent: bare } },
  );
  // Parent lacks the same fields, the contributions have different short
  // titles: value stays "" (short title rule), but suggestions exist.
  const withShort = book({ title: "Mit Kurztiteln" });
  section(
    { title: "Beitrag 2", bookTitle: "Mit Kurztiteln", shortTitle: "Eins" },
    { extra: { parent: withShort } },
  );
  const plan = await build();
  assert.equal(
    plan.parentFills.find((f) => f.parentID === bare.id),
    undefined,
  );
  const fill = plan.parentFills.find((f) => f.parentID === withShort.id);
  assert.ok(fill);
  assert.equal(field(fill.fields, "shortTitle").value, "");
  assert.deepEqual(field(fill.fields, "shortTitle").suggestions, [
    { value: "Eins", count: 1 },
  ]);
  // The other empty required fields are still listed in an existing case.
  assert.equal(field(fill.fields, "date").value, "");
  assert.equal(field(fill.fields, "place").required, true);
});

test("(m) values are only prefilled when the contributions agree", async () => {
  const { book, section, build } = setup();
  // Existing parent, two contributions disagree on the place.
  const work = book({ title: "Sammelband" });
  for (const place of ["München", "Berlin"]) {
    section(
      { title: `Beitrag ${place}`, bookTitle: "Sammelband", place },
      { extra: { parent: work } },
    );
  }
  // Missing parent: title spelled differently, place disagrees, date agrees.
  section({
    title: "A",
    bookTitle: "Festschrift für Eva Roth",
    place: "München",
    date: "2019",
  });
  section({
    title: "B",
    bookTitle: "Festschrift für Eva Roth",
    place: "Berlin",
    date: "2019",
  });
  section({
    title: "C",
    bookTitle: "festschrift für eva roth.",
    date: "2019",
  });
  const plan = await build();

  const fill = plan.parentFills.find((f) => f.parentID === work.id);
  assert.deepEqual(field(fill.fields, "place"), {
    field: "place",
    required: true,
    value: "",
    suggestions: [
      { value: "München", count: 1 },
      { value: "Berlin", count: 1 },
    ],
  });

  assert.equal(plan.drafts.length, 1);
  const draft = plan.drafts[0];
  assert.equal(draft.childIDs.length, 3);
  assert.equal(field(draft.fields, "title").value, "Festschrift für Eva Roth");
  assert.equal(field(draft.fields, "title").suggestions.length, 2);
  assert.equal(field(draft.fields, "place").value, "");
  assert.equal(field(draft.fields, "place").suggestions.length, 2);
  assert.equal(field(draft.fields, "date").value, "2019");
});

test("(l) links into another library count as broken", async () => {
  const { lib, book, section, build } = setup();
  const group = lib.addLibrary({ name: "Lehrstuhl" });
  const foreign = group.addItem({
    type: "book",
    fields: { title: "Sammelband" },
  });
  const local = book({ title: "Sammelband" });
  const single = section(
    { title: "Kopie", bookTitle: "Sammelband" },
    { extra: { parent: foreign } },
  );
  const multiple = section(
    { title: "Doppelt", bookTitle: "Sammelband" },
    { extra: [{ parent: foreign }, { parent: local }] },
  );
  const plan = await build();

  const s = caseOf(plan, single);
  assert.equal(s.problem, "brokenLink");
  assert.equal(s.group, "decide");
  assert.equal(s.currentParent, null);
  assert.equal(s.recommendedParentID, null);
  assert.deepEqual(
    s.candidates.map((c) => [c.itemID, c.match]),
    [[local.id, "exactTitle"]],
  );
  assert.equal(
    plan.parentFills.some((f) => f.parentID === foreign.id),
    false,
  );

  const m = caseOf(plan, multiple);
  assert.equal(m.problem, "multipleLinks");
  assert.deepEqual(
    m.candidates.map((c) => [c.itemID, c.match]),
    [[local.id, "existingLink"]],
  );
});

test("(j) the parent type comes from the rule, not from 'book'", async () => {
  const relations = defaultRelations();
  relations[0].parentType = "document";
  const { lib, book, section, build } = setup({ relations });
  book({ title: "Gutachtensammlung" });
  const document = lib.addItem({
    type: "document",
    fields: { title: "Gutachtensammlung" },
  });
  const child = section({
    title: "Gutachten 1",
    bookTitle: "Gutachtensammlung",
  });
  const missing = section({
    title: "Gutachten 2",
    bookTitle: "Unbekannt",
    place: "Köln",
  });
  const plan = await build();
  const entry = caseOf(plan, child);
  assert.equal(entry.group, "auto");
  assert.equal(entry.recommendedParentID, document.id);
  assert.deepEqual(
    entry.candidates.map((c) => c.itemID),
    [document.id],
  );
  const draft = plan.drafts.find(
    (d) => d.draftID === caseOf(plan, missing).draftID,
  );
  assert.equal(draft.itemTypeName, "document");
  // edition is not a field of "document" and is left out.
  assert.equal(field(draft.fields, "edition"), undefined);
  assert.equal(field(draft.fields, "place").value, "Köln");
});

test("derived titles and the unlinked counter", async () => {
  const { lib, book, plan } = setup();
  const work = book({ title: "Staatslexikon", shortTitle: "StL" });
  const article = lib.addItem({
    type: "encyclopediaArticle",
    fields: { title: "Demokratie", encyclopediaTitle: "Staatslexikon" },
    creators: [{ creatorType: "author", lastName: "Böckenförde" }],
    extra: { parent: work },
  });
  // The missing related link comes last and names the parent.
  assert.deepEqual(plain(plan.computeChildFieldChanges(work, article)), [
    { field: "shortTitle", before: "", after: "StL" },
    { field: "title", before: "Demokratie", after: "Böckenförde in StL" },
    { field: "relation:parent", before: "", after: "Staatslexikon" },
  ]);

  lib.addItem({ type: "bookSection", fields: { title: "Ohne" } });
  lib.addItem({
    type: "bookSection",
    fields: { title: "Papierkorb" },
    deleted: true,
  });
  lib.addItem({ type: "encyclopediaArticle", fields: { title: "Ohne 2" } });
  assert.equal(await plan.countUnlinkedChildren(lib.libraryID), 2);

  const summary = plan.summarizeItem(work);
  assert.deepEqual(plain(summary), {
    itemID: work.id,
    title: "Staatslexikon",
    creators: "",
    year: "",
    edition: "",
    itemTypeName: "book",
    deleted: false,
  });

  // Short creator list: authors only; editors only if nobody else is listed.
  const editor = (lastName) => ({ creatorType: "editor", lastName });
  const contribution = lib.addItem({
    type: "bookSection",
    fields: { title: "Beitrag" },
    creators: [{ creatorType: "author", lastName: "Ruffert" }, editor("Axer")],
  });
  assert.equal(plan.summarizeItem(contribution).creators, "Ruffert");
  const edited = book(
    { title: "Sammelband" },
    { creators: [editor("Depenheuer"), editor("Axer")] },
  );
  assert.equal(plan.summarizeItem(edited).creators, "Depenheuer/Axer");
});

// Real Zotero (and the fake library) returns single-field creators as
// { firstName: "", lastName, fieldMode: 1 } without `name`.
test("single-field creators without name are read from lastName", async () => {
  const { book, section, build, plan } = setup();
  // Input format of the fake library; stored as lastName like in Zotero.
  const single = (creatorType, name) => ({ creatorType, name, fieldMode: 1 });
  const work = book(
    { title: "Sammelband" },
    { creators: [single("editor", "Deutscher Juristentag")] },
  );
  const entry = section(
    { title: "Beitrag", bookTitle: "Sammelband", date: "2002" },
    {
      creators: [
        single("author", "Wacke"),
        single("editor", "Deutscher Juristentag"),
      ],
      extra: { parent: work },
    },
  );
  assert.ok(!("name" in entry.getCreators()[0]));
  assert.equal(plan.summarizeItem(entry).creators, "Wacke");
  assert.equal(plan.summarizeItem(work).creators, "Deutscher Juristentag");

  const unlinked = section(
    { title: "Ohne", bookTitle: "Neues Werk" },
    { creators: [single("author", "Wacke")] },
  );
  const result = await build();
  const unlinkedCase = result.childCases.find((c) => c.childID === unlinked.id);
  assert.equal(unlinkedCase.child.creators, "Wacke");
});

test("editors keep single-field creators without name", async () => {
  const { book, section, build, plan } = setup();
  const single = (creatorType, name) => ({ creatorType, name, fieldMode: 1 });
  // Draft editors come from the contribution's editors.
  const child = section(
    { title: "Ohne", bookTitle: "Neues Werk" },
    {
      creators: [
        single("author", "Wacke"),
        single("editor", "Deutscher Juristentag"),
      ],
    },
  );
  const result = await build();
  const draft = result.drafts.find((d) => d.childIDs.includes(child.id));
  assert.deepEqual(draft.creators, [
    { creatorType: "editor", name: "Deutscher Juristentag", fieldMode: 1 },
  ]);

  // Expected editors ("Bisher/Neu") come from buildChildCreators(parent).
  const work = book(
    { title: "Sammelband" },
    { creators: [single("editor", "Deutscher Juristentag")] },
  );
  const linked = section(
    { title: "Beitrag", bookTitle: "Sammelband" },
    { extra: { parent: work } },
  );
  assert.deepEqual(plain(plan.getExpectedEditors(work, linked)), [
    { creatorType: "editor", name: "Deutscher Juristentag", fieldMode: 1 },
  ]);
});
