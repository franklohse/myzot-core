// Complete profile export: every Zotero item type and field, empty values
// meaning "not set", the zoteroLayout switch, and round trips that must not
// change what MyZot shows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { URL } from "node:url";
import { loadModule } from "./module-loader.mjs";

// Results from the VM context are copied so deepEqual compares plain values.
const plain = (value) =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value));
function plainResults(module) {
  return Object.fromEntries(
    Object.entries(module).map(([name, value]) => [
      name,
      typeof value === "function"
        ? (...args) => {
            const result = value(...args);
            return typeof result?.then === "function"
              ? result.then(plain)
              : plain(result);
          }
        : value,
    ]),
  );
}

const validatorModule = loadModule("src/config/profileValidator.ts");
const adapterModule = loadModule("src/config/profileAdapter.ts");
const validator = plainResults(validatorModule);
const adapter = plainResults(adapterModule);

// A small Zotero schema in Zotero's own order, with the types MyZot skips.
const SCHEMA = [
  [
    1,
    "book",
    [
      "title",
      "abstractNote",
      "series",
      "place",
      "publisher",
      "date",
      "ISBN",
      "DOI",
      "citationKey",
      "url",
      "extra",
    ],
  ],
  [2, "bookSection", ["title", "bookTitle", "pages", "place", "date", "extra"]],
  [3, "attachment", ["title", "url"]],
  [4, "case", ["caseName", "court", "dateDecided", "docketNumber", "extra"]],
  [
    5,
    "journalArticle",
    ["title", "publicationTitle", "pages", "date", "DOI", "extra"],
  ],
  [6, "note", []],
  [7, "annotation", []],
  [8, "webpage", ["title", "websiteTitle", "url", "accessDate", "extra"]],
];

const FIELD_IDS = new Map();
const FIELD_NAMES = new Map();
for (const [, , fields] of SCHEMA) {
  for (const name of fields) {
    if (!FIELD_IDS.has(name)) {
      const id = 100 + FIELD_IDS.size;
      FIELD_IDS.set(name, id);
      FIELD_NAMES.set(id, name);
    }
  }
}

function createZoteroMock() {
  return {
    ItemTypes: {
      getTypes: () => SCHEMA.map(([id, name]) => ({ id, name })),
    },
    ItemFields: {
      getItemTypeFields: (typeID) =>
        (SCHEMA.find(([id]) => id === typeID)?.[2] || []).map((name) =>
          FIELD_IDS.get(name),
        ),
      getName: (fieldID) => FIELD_NAMES.get(fieldID),
      getID: (name) => FIELD_IDS.get(name) || false,
      isValidForType: (fieldID, typeID) =>
        (SCHEMA.find(([id]) => id === typeID)?.[2] || []).includes(
          FIELD_NAMES.get(fieldID),
        ),
    },
  };
}

function loadExportModule() {
  return loadModule(
    "src/config/profileExport.ts",
    { Zotero: createZoteroMock() },
    { "./profileAdapter": adapterModule },
  );
}

function loadExport() {
  return plainResults(loadExportModule());
}

function typeFields(name) {
  return SCHEMA.find(([, typeName]) => typeName === name)[2];
}

// The real item box helper of labelOverlay.ts, without a DOM.
let overlayConfig = {};
let overlayCompact = true;
const overlay = loadModule(
  "src/labels/labelOverlay.ts",
  { Zotero: createZoteroMock() },
  {
    "./labelResolver": {
      getFieldName: (field) =>
        typeof field === "string" ? field : FIELD_NAMES.get(field) || "",
      getItemTypeName: (typeID) =>
        SCHEMA.find(([id]) => id === typeID)?.[1] || "",
    },
    "../config/profileStore": { getActiveLabelConfig: () => overlayConfig },
    "../modules/parentUriExtra": {},
    "../modules/parentUriRules": {},
    "../utils/prefs": {
      getPref: (key) =>
        key === "compactFieldLayout" ? overlayCompact : undefined,
    },
  },
);

/**
 * What the Info section shows for one item: Zotero's itemBox renders only
 * the fields of the manual order and skips hidden ones. Creator rows go
 * after the first rendered anchor candidate, otherwise after the title.
 */
function renderedRows(labelConfig, itemType, nonEmpty, compact, bbt = false) {
  const [typeID, , fields] = SCHEMA.find(([, name]) => name === itemType);
  overlayConfig = labelConfig;
  overlayCompact = compact;
  const item = {
    itemTypeID: typeID,
    getField: (key) => (nonEmpty.includes(key) ? "filled" : ""),
    getUsedFields: () => nonEmpty.map((key) => FIELD_IDS.get(key)),
  };
  const layout = plain(
    overlay.computeItemBoxFieldLayout(item, itemType, bbt) ?? null,
  );
  if (!layout) {
    return { rows: fields, creatorsAfter: "title" };
  }
  const rows = layout.fieldOrder.filter(
    (key) => fields.includes(key) && !layout.hiddenFields.includes(key),
  );
  const anchor = layout.creatorAnchorFieldKeys.find((key) =>
    rows.includes(key),
  );
  return { rows, creatorsAfter: anchor || "title" };
}

function assertSameDisplay(before, after) {
  for (const [, itemType, fields] of SCHEMA) {
    if (["attachment", "note", "annotation"].includes(itemType)) continue;
    const fillings = [
      [],
      [fields[fields.length - 1]],
      fields.slice(0, 2),
      fields.filter((key) => ["DOI", "citationKey", "url"].includes(key)),
    ];
    for (const nonEmpty of fillings) {
      for (const compact of [true, false]) {
        for (const bbt of [false, true]) {
          assert.deepEqual(
            renderedRows(after, itemType, nonEmpty, compact, bbt),
            renderedRows(before, itemType, nonEmpty, compact, bbt),
            `${itemType}, compact=${compact}, bbt=${bbt}, filled=${nonEmpty.join(",")}`,
          );
        }
      }
    }
  }
  const comparable = (config) => {
    const copy = JSON.parse(JSON.stringify(config));
    delete copy.fieldLayoutByItemType;
    return copy;
  };
  assert.deepEqual(comparable(after), comparable(before));
  assert.deepEqual(
    Object.keys(after.fieldLayoutByItemType || {}).sort(),
    Object.keys(before.fieldLayoutByItemType || {}).sort(),
  );
}

function roundTrip(profile) {
  const exporter = loadExport();
  const complete = exporter.buildCompleteProfileForExport(
    profile,
    exporter.readZoteroItemTypeCatalog(),
  );
  const text = exporter.formatProfileJSONForExport(complete);
  const parsed = validator.parseAndValidateProfileJSON(text);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.validation.errors));
  return { complete, text, parsed };
}

const RICH_PROFILE = {
  profileVersion: 1,
  profileId: "rich",
  profileName: "Rich",
  caseTitleAutoFill: true,
  caseDecisionTypes: [{ value: "Urt.", label: "Urteil" }, "Beschl."],
  newItemMenuTypes: ["book", "case"],
  creators: {
    roleTypeTooltip: "Click",
    types: [{ key: "author", keyGerman: "Autor", label: "Writer" }],
  },
  parentUri: {
    bibliographyBehaviorByChildType: { bookSection: "no-parent-injection" },
    relations: [
      {
        childType: "bookSection",
        parentType: "book",
        creatorSeedMode: "authors-editors-to-editors",
        askParentAuthorsAsEditors: true,
        menuExample: "Chapter",
        lockedFields: [{ parentField: "title", childField: "bookTitle" }],
      },
    ],
  },
  completionChecklist: {
    menuLabel: "Finish",
    title: "Final",
    intro: "Check",
    steps: [{ title: "Copy", text: "Keep it." }],
  },
  libraryCheck: {
    menuLabel: "Check",
    uniqueShortTitles: true,
    types: { book: { required: ["title"] } },
  },
  itemTypes: {
    // Labels plus an order: the profile arranges this type.
    book: {
      itemTypeLabel: "Monograph",
      itemTypeHelpText: "A whole book.",
      itemTypeGermanLabel: "Buch",
      fields: [
        { key: "date", label: "Year" },
        { key: "title", label: "", helpText: "As on the title page." },
        { key: "publisher" },
      ],
    },
    // Only empty entries: today they still arrange the type.
    case: {
      creatorRows: { position: "afterFields", warnNameWithoutFirstName: true },
      creatorTypesAvailable: [{ key: "author", label: "" }],
      fields: [
        { key: "court", label: "" },
        { key: "dateDecided", label: "" },
      ],
    },
    // An empty list arranges nothing.
    journalArticle: { fields: [] },
    // Role labels without a field list.
    bookSection: {
      creatorTypesAvailable: [{ key: "editor", label: "Volume editor" }],
    },
    // Unknown to this Zotero; kept as it is.
    futureType: { itemTypeLabel: "Future", fields: [{ key: "x" }] },
  },
};

test("validator: zoteroLayout must be true or false; empty values pass", () => {
  const ok = validator.validateProfileObject({
    itemTypes: {
      book: {
        itemTypeLabel: "",
        itemTypeHelpText: "",
        zoteroLayout: true,
        fields: [{ key: "title", label: "", helpText: "" }],
      },
      case: { zoteroLayout: false },
    },
  });
  assert.equal(ok.isValid, true);
  assert.deepEqual(ok.warnings, []);

  const bad = validator.validateProfileObject({
    itemTypes: { book: { zoteroLayout: "yes", fields: [{ key: "title" }] } },
  });
  assert.equal(bad.isValid, true);
  assert.deepEqual(
    bad.warnings.map((issue) => [issue.code, issue.path]),
    [["item-type-zotero-layout-not-boolean", "#/itemTypes/book/zoteroLayout"]],
  );
});

test("validator: warns when zoteroLayout true leaves afterFields without effect", () => {
  const result = validator.validateProfileObject({
    itemTypes: {
      case: {
        zoteroLayout: true,
        creatorRows: { position: "afterFields" },
        fields: [{ key: "court" }],
      },
      book: { zoteroLayout: false, creatorRows: { position: "afterFields" } },
    },
  });
  assert.equal(result.isValid, true);
  assert.deepEqual(
    result.warnings.map((issue) => [issue.code, issue.path]),
    [
      [
        "item-type-zotero-layout-creator-rows-ignored",
        "#/itemTypes/case/creatorRows/position",
      ],
    ],
  );
  assert.match(result.warnings[0].message, /„case“/);
});

test("adapter: empty values set nothing, zoteroLayout keeps Zotero's arrangement", () => {
  const config = adapter.adaptProfileToLabelConfig({
    itemTypes: {
      book: {
        itemTypeLabel: "",
        itemTypeHelpText: " ",
        zoteroLayout: true,
        fields: [
          { key: "title", label: "", helpText: "" },
          { key: "date", label: "Year", helpText: "Four digits." },
        ],
      },
      case: {
        zoteroLayout: "yes",
        fields: [{ key: "court", label: "", helpText: "" }],
      },
    },
  });
  assert.deepEqual(config.itemTypeLabels, {});
  assert.equal(config.itemTypeHelpByItemType, undefined);
  assert.deepEqual(config.fieldLabelsByItemType, { book: { date: "Year" } });
  assert.deepEqual(config.fieldHelpByItemType, {
    book: { date: "Four digits." },
  });
  // true: no order and no compact hiding; anything else counts as false.
  assert.deepEqual(config.fieldLayoutByItemType, {
    case: { order: ["court"] },
  });
});

test("adapter: creatorTypesAvailable applies without a field list", () => {
  const config = adapter.adaptProfileToLabelConfig({
    itemTypes: {
      bookSection: {
        creatorTypesAvailable: [
          { key: "editor", label: "Volume editor" },
          { key: "author", label: "" },
        ],
      },
    },
  });
  assert.deepEqual(config.creatorTypeLabelsByItemType, {
    bookSection: { editor: "Volume editor" },
  });
  assert.equal(config.fieldLayoutByItemType, undefined);
});

test("export lists every Zotero item type and field in Zotero's order", () => {
  const exporter = loadExport();
  const catalog = exporter.readZoteroItemTypeCatalog();
  assert.deepEqual(
    JSON.parse(JSON.stringify(catalog)),
    SCHEMA.filter(
      ([, name]) => !["attachment", "note", "annotation"].includes(name),
    ).map(([, name, fields]) => ({ name, fields })),
  );

  const complete = exporter.buildCompleteProfileForExport(
    { profileVersion: 1, profileId: "x", profileName: "X", itemTypes: {} },
    catalog,
  );
  assert.deepEqual(Object.keys(complete.itemTypes), [
    "book",
    "bookSection",
    "case",
    "journalArticle",
    "webpage",
  ]);
  const book = complete.itemTypes.book;
  assert.deepEqual(Object.keys(book), [
    "itemTypeLabel",
    "itemTypeHelpText",
    "zoteroLayout",
    "fields",
  ]);
  assert.equal(book.itemTypeLabel, "");
  assert.equal(book.itemTypeHelpText, "");
  assert.equal(book.zoteroLayout, true);
  assert.deepEqual(
    JSON.parse(JSON.stringify(book.fields)),
    typeFields("book").map((key) => ({ key, label: "", helpText: "" })),
  );
});

test("export keeps the profile's entries first and puts zoteroLayout before fields", () => {
  const { complete } = roundTrip(RICH_PROFILE);
  const book = complete.itemTypes.book;
  assert.deepEqual(Object.keys(book), [
    "itemTypeLabel",
    "itemTypeHelpText",
    "itemTypeGermanLabel",
    "zoteroLayout",
    "fields",
  ]);
  assert.equal(book.zoteroLayout, false);
  assert.deepEqual(
    book.fields.map((entry) => entry.key),
    [
      "date",
      "title",
      "publisher",
      "abstractNote",
      "series",
      "place",
      "ISBN",
      "DOI",
      "citationKey",
      "url",
      "extra",
    ],
  );
  assert.deepEqual(JSON.parse(JSON.stringify(book.fields[0])), {
    key: "date",
    label: "Year",
    helpText: "",
  });
  assert.equal(complete.itemTypes.case.zoteroLayout, false);
  assert.equal(complete.itemTypes.journalArticle.zoteroLayout, true);
  assert.equal(complete.itemTypes.bookSection.zoteroLayout, true);
  assert.equal(complete.itemTypes.webpage.zoteroLayout, true);
  assert.deepEqual(
    JSON.parse(JSON.stringify(complete.itemTypes.futureType)),
    RICH_PROFILE.itemTypes.futureType,
  );
});

test("round trip of Zotero Standard changes nothing", () => {
  const builtIn = JSON.parse(
    readFileSync(
      new URL("../addon/default.profile.json", import.meta.url),
      "utf8",
    ),
  );
  const before = adapter.adaptProfileToLabelConfig(builtIn);
  const { parsed } = roundTrip(builtIn);
  assert.deepEqual(parsed.validation.warnings, []);
  const after = adapter.adaptProfileToLabelConfig(parsed.profile);
  assert.deepEqual(
    JSON.parse(JSON.stringify(after)),
    JSON.parse(JSON.stringify(before)),
  );
  assert.equal(after.fieldLayoutByItemType, undefined);
});

test("round trip of a rich profile keeps every setting and the display", () => {
  const before = adapter.adaptProfileToLabelConfig(RICH_PROFILE);
  const { parsed, complete } = roundTrip(RICH_PROFILE);
  assert.deepEqual(parsed.validation.warnings, []);
  const after = adapter.adaptProfileToLabelConfig(parsed.profile);
  assertSameDisplay(before, after);

  for (const key of Object.keys(RICH_PROFILE)) {
    if (key === "itemTypes") continue;
    assert.deepEqual(parsed.profile[key], RICH_PROFILE[key], key);
  }
  assert.deepEqual(Object.keys(parsed.profile), Object.keys(RICH_PROFILE));

  // A second export of the imported file is identical.
  const again = roundTrip(parsed.profile);
  assert.deepEqual(again.parsed.profile, JSON.parse(JSON.stringify(complete)));
});

test("export file puts field rows on one line and reads back unchanged", () => {
  const { text, complete } = roundTrip(RICH_PROFILE);
  assert.match(
    text,
    /^ {8}\{ "key": "date", "label": "Year", "helpText": "" \},?$/m,
  );
  assert.match(text, /^ {6}"zoteroLayout": false,$/m);
  assert.ok(text.endsWith("}\n"));
  assert.deepEqual(JSON.parse(text), JSON.parse(JSON.stringify(complete)));
});

test("copies of the built-in profile get an identifier no saved profile uses", () => {
  const exporter = loadExport();
  const plain = (value) => JSON.parse(JSON.stringify(value));
  assert.deepEqual(
    plain(exporter.createExportIdentity("Mein Profil", ["default"])),
    {
      profileId: "mein-profil",
      profileName: "Mein Profil",
    },
  );
  assert.deepEqual(
    plain(
      exporter.createExportIdentity("Mein Profil", [
        "default",
        "mein-profil",
        "Mein-Profil-2",
      ]),
    ),
    { profileId: "mein-profil-3", profileName: "Mein Profil 3" },
  );
  assert.deepEqual(
    plain(
      exporter.createExportIdentity("My Profile", ["default"], ["my profile"]),
    ),
    { profileId: "my-profile-2", profileName: "My Profile 2" },
  );
});

function loadStore(prefs, zotero = createZoteroMock()) {
  const profileLoaderSource = {
    DEFAULT_PROFILE_ID: "default",
    normalizeProfileId(value) {
      const text = typeof value === "string" ? value.trim() : "";
      return /^[A-Za-z0-9_-]+$/.test(text) ? text : null;
    },
    async loadDevLiveProfile() {
      return { ok: false, profileId: "", errors: [], warnings: [] };
    },
    async loadProfileById(profileId) {
      const profile = JSON.parse(
        readFileSync(
          new URL("../addon/default.profile.json", import.meta.url),
          "utf8",
        ),
      );
      return {
        ok: true,
        profileId,
        sourceURL: "",
        profile,
        labelConfig: adapterModule.adaptProfileToLabelConfig(profile),
        warnings: [],
      };
    },
  };
  return plainResults(
    loadModule(
      "src/config/profileStore.ts",
      {
        Zotero: { ...zotero, logError() {}, debug() {} },
      },
      {
        "../utils/prefs": {
          getPref: (key) => prefs.get(key),
          setPref: (key, value) => prefs.set(key, value),
        },
        "./profileLoader": profileLoaderSource,
        "./profileAdapter": adapterModule,
        "./profileValidator": validatorModule,
        "./profileExport": loadModule(
          "src/config/profileExport.ts",
          { Zotero: zotero },
          { "./profileAdapter": adapterModule },
        ),
      },
    ),
  );
}

test("exporting Zotero Standard and importing it adds a selectable own profile", async () => {
  const prefs = new Map([
    [
      "customProfilesJSON",
      JSON.stringify({
        "mein-profil": { profileId: "mein-profil", profileName: "Mein Profil" },
      }),
    ],
  ]);
  const store = loadStore(prefs);
  const before = JSON.parse(JSON.stringify(store.getActiveLabelConfig()));

  const exported = store.exportActiveProfileJSON();
  assert.equal(exported.ok, true, exported.errors.join("\n"));
  assert.equal(exported.fileName, "mein-profil-2.profile.json");
  const file = JSON.parse(exported.jsonText);
  assert.equal(file.profileId, "mein-profil-2");
  assert.equal(file.profileName, "Mein Profil 2");
  assert.equal(Object.keys(file.itemTypes).length, 5);

  const imported = await store.importProfileFromJSONText(exported.jsonText);
  assert.equal(imported.ok, true, imported.errors.join("\n"));
  assert.equal(imported.replacedStoredProfile, false);
  assert.equal(store.getActiveProfileId(), "mein-profil-2");
  assert.deepEqual(
    JSON.parse(JSON.stringify(store.getActiveLabelConfig())),
    before,
  );
  const stored = JSON.parse(prefs.get("customProfilesJSON"));
  assert.deepEqual(Object.keys(stored).sort(), [
    "mein-profil",
    "mein-profil-2",
  ]);

  // Exporting the own profile keeps its identifier for updates.
  const second = store.exportActiveProfileJSON();
  assert.equal(JSON.parse(second.jsonText).profileId, "mein-profil-2");
});

test("a listed field of another item type does not move the citation key", () => {
  for (const creatorRows of [undefined, { position: "afterFields" }]) {
    const profile = {
      profileVersion: 1,
      profileId: "foreign",
      profileName: "Foreign",
      itemTypes: {
        book: {
          ...(creatorRows ? { creatorRows } : {}),
          fields: [{ key: "court" }, { key: "title" }],
        },
      },
    };
    const before = adapter.adaptProfileToLabelConfig(profile);
    const { parsed } = roundTrip(profile);
    const after = adapter.adaptProfileToLabelConfig(parsed.profile);
    const filled = ["title", "DOI", "citationKey", "url"];
    const expected = {
      rows: ["title", "DOI", "citationKey", "url"],
      creatorsAfter: creatorRows ? "url" : "title",
    };
    assert.deepEqual(renderedRows(before, "book", filled, true), expected);
    assert.deepEqual(renderedRows(after, "book", filled, true), expected);
    assertSameDisplay(before, after);
  }
});

test("a listed citation key keeps its place after another type's field", () => {
  const config = adapter.adaptProfileToLabelConfig({
    itemTypes: {
      book: {
        fields: [
          { key: "court" },
          { key: "title" },
          { key: "citationKey" },
          { key: "DOI" },
        ],
      },
    },
  });
  assert.deepEqual(
    renderedRows(config, "book", ["title", "DOI", "citationKey", "url"], true)
      .rows,
    ["title", "citationKey", "DOI", "url"],
  );
});

test("export keeps keys such as constructor, toString and __proto__", () => {
  const exporter = loadExport();
  const profile = JSON.parse(`{
    "profileVersion": 1,
    "profileId": "odd",
    "profileName": "Odd",
    "__proto__": { "note": "kept" },
    "itemTypes": {
      "book": {
        "constructor": "type level",
        "toString": "also kept",
        "fields": [{ "key": "title", "label": "", "constructor": "field level" }]
      }
    }
  }`);
  const complete = exporter.buildCompleteProfileForExport(
    profile,
    exporter.readZoteroItemTypeCatalog(),
  );
  const file = JSON.parse(exporter.formatProfileJSONForExport(complete));
  assert.ok(Object.prototype.hasOwnProperty.call(file, "__proto__"));
  assert.deepEqual(Object.getOwnPropertyDescriptor(file, "__proto__").value, {
    note: "kept",
  });
  assert.equal(file.itemTypes.book.constructor, "type level");
  assert.equal(file.itemTypes.book.toString, "also kept");
  assert.deepEqual(file.itemTypes.book.fields[0], {
    key: "title",
    label: "",
    helpText: "",
    constructor: "field level",
  });
});

test("export stops with a clear message when Zotero does not list item types", () => {
  const healthy = createZoteroMock();
  const broken = [
    { ItemTypes: {}, ItemFields: healthy.ItemFields },
    {
      ItemTypes: {
        getTypes() {
          throw new Error("boom");
        },
      },
      ItemFields: healthy.ItemFields,
    },
    { ItemTypes: { getTypes: () => [] }, ItemFields: healthy.ItemFields },
    {
      ItemTypes: healthy.ItemTypes,
      ItemFields: {
        ...healthy.ItemFields,
        getItemTypeFields() {
          throw new Error("boom");
        },
      },
    },
    {
      ItemTypes: healthy.ItemTypes,
      ItemFields: { ...healthy.ItemFields, getName: undefined },
    },
    // Zotero's getName answers false for an unknown field ID.
    {
      ItemTypes: healthy.ItemTypes,
      ItemFields: { ...healthy.ItemFields, getName: () => false },
    },
    {
      ItemTypes: healthy.ItemTypes,
      ItemFields: { ...healthy.ItemFields, getItemTypeFields: () => [] },
    },
  ];
  for (const zotero of broken) {
    const exporter = loadModule(
      "src/config/profileExport.ts",
      { Zotero: zotero },
      { "./profileAdapter": adapterModule },
    );
    assert.throws(
      () => exporter.readZoteroItemTypeCatalog(),
      (error) => error.name === exporter.ZOTERO_CATALOG_ERROR_NAME,
    );

    const store = loadStore(new Map(), zotero);
    const result = store.exportActiveProfileJSON();
    assert.equal(result.ok, false);
    assert.equal(result.jsonText, "");
    assert.deepEqual(result.errors, [
      "Zotero hat die Liste der Eintragstypen und Felder nicht geliefert. Es wurde keine Datei geschrieben.",
    ]);
  }
});

test("importing over a saved profile asks first; cancelling changes nothing", async () => {
  const saved = {
    profileVersion: 1,
    profileId: "mein-profil",
    profileName: "Mein Profil",
    itemTypes: { book: { itemTypeLabel: "Old" } },
  };
  const prefs = new Map([
    ["customProfilesJSON", JSON.stringify({ "mein-profil": saved })],
  ]);
  const store = loadStore(prefs);
  const storedBefore = prefs.get("customProfilesJSON");
  const activeBefore = store.getActiveProfileId();
  const file = JSON.stringify({
    ...saved,
    profileName: "Neu",
    itemTypes: { book: { itemTypeLabel: "New" } },
  });

  const asked = [];
  const cancelled = await store.importProfileFromJSONText(
    file,
    undefined,
    (stored) => {
      asked.push(plain(stored));
      return false;
    },
  );
  assert.deepEqual(asked, [
    { profileId: "mein-profil", profileName: "Mein Profil" },
  ]);
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.cancelled, true);
  assert.deepEqual(cancelled.errors, []);
  assert.equal(prefs.get("customProfilesJSON"), storedBefore);
  assert.equal(store.getActiveProfileId(), activeBefore);

  const replaced = await store.importProfileFromJSONText(
    file,
    undefined,
    async () => true,
  );
  assert.equal(replaced.ok, true, replaced.errors.join("\n"));
  assert.equal(replaced.replacedStoredProfile, true);
  assert.equal(
    JSON.parse(prefs.get("customProfilesJSON"))["mein-profil"].profileName,
    "Neu",
  );

  // A new identifier is added without a question.
  let calls = 0;
  const added = await store.importProfileFromJSONText(
    JSON.stringify({ ...saved, profileId: "anderes" }),
    undefined,
    () => {
      calls++;
      return false;
    },
  );
  assert.equal(added.ok, true);
  assert.equal(calls, 0);
});
