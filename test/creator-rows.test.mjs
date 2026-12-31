import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function readMessages(locale) {
  return new Map(
    readFileSync(
      new URL(`../addon/locale/${locale}/addon.ftl`, import.meta.url),
      "utf8",
    )
      .split("\n")
      .map((line) => line.replace(/\r$/, "").match(/^([a-z][\w-]*) = (.*)$/))
      .filter(Boolean)
      .map(([, key, value]) => [key, value]),
  );
}

const germanMessages = readMessages("de-DE");
const englishMessages = readMessages("en-US");

function testGetString(key, options = {}) {
  const message = germanMessages.get(key);
  if (!message) throw new Error(`Missing message: ${key}`);
  return message.replace(/\{\s*\$(\w+)\s*\}/g, (_, name) =>
    String(options.args?.[name] ?? `{ $${name} }`),
  );
}

function loadModule(modulePath, globals = {}, imports = {}) {
  const source = readFileSync(
    new URL(`../${modulePath}`, import.meta.url),
    "utf8",
  );
  const javascript = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  runInNewContext(javascript, {
    exports,
    require(name) {
      if (name.endsWith("/libraryViews") && !(name in imports)) {
        return loadModule("src/utils/libraryViews.ts", globals);
      }
      if (name in imports) return imports[name];
      if (name === "../utils/locale") return { getString: testGetString };
      throw new Error(`Unexpected import: ${name}`);
    },
    ...globals,
  });
  return exports;
}

const plain = (value) => JSON.parse(JSON.stringify(value));

// --- pure name check --------------------------------------------------------

test("names without first name are found, persons with first name are not", () => {
  const check = loadModule("src/modules/caseCreatorCheck.ts");
  const typeNames = { 1: "author", 2: "counsel", 3: "contributor" };
  const hits = check.findCreatorsWithoutFirstName(
    [
      { creatorTypeID: 1, firstName: "Erika", lastName: "Musterfrau" },
      { creatorTypeID: 1, name: "BGH", fieldMode: 1 },
      { creatorTypeID: 2, firstName: "", lastName: "Müller" },
      { creatorTypeID: 3, firstName: " ", lastName: "  " },
      { creatorType: "contributor", lastName: "OLG Köln" },
      null,
    ],
    (id) => typeNames[id],
  );
  assert.deepEqual(plain(hits), [
    { index: 1, creatorTypeKey: "author", name: "BGH" },
    { index: 2, creatorTypeKey: "counsel", name: "Müller" },
    { index: 4, creatorTypeKey: "contributor", name: "OLG Köln" },
  ]);
  assert.deepEqual(
    plain(check.findCreatorsWithoutFirstName(null, () => "")),
    [],
  );
  const throwing = check.findCreatorsWithoutFirstName(
    [{ creatorTypeID: 9, lastName: "X" }],
    () => {
      throw new Error("unknown");
    },
  );
  assert.deepEqual(plain(throwing), [
    { index: 0, creatorTypeKey: "", name: "X" },
  ]);
});

test("the name check runs only where the profile asks for it", () => {
  const check = loadModule("src/modules/caseCreatorCheck.ts");
  const config = {
    creatorLayoutByItemType: {
      case: { position: "afterFields", warnNameWithoutFirstName: true },
      book: { position: "afterFields", warnNameWithoutFirstName: false },
    },
  };
  assert.equal(check.isCreatorNameCheckEnabled("case", config), true);
  assert.equal(check.isCreatorNameCheckEnabled("book", config), false);
  assert.equal(check.isCreatorNameCheckEnabled("statute", config), false);
  assert.equal(check.isCreatorNameCheckEnabled("case", {}), false);
  assert.equal(check.isCreatorNameCheckEnabled("case", null), false);
  assert.equal(check.isCreatorNameCheckEnabled("toString", config), false);
});

// --- profile format ---------------------------------------------------------

test("validator accepts creatorRows and warns about invalid values", () => {
  const validator = loadModule("src/config/profileValidator.ts");
  const base = (creatorRows) => ({
    profileId: "p",
    profileName: "P",
    itemTypes: { case: { creatorRows, fields: [{ key: "court" }] } },
  });
  const ok = validator.validateProfileObject(
    base({ position: "afterFields", warnNameWithoutFirstName: true }),
  );
  assert.equal(ok.isValid, true);
  assert.deepEqual(
    plain(ok.warnings).filter((w) =>
      w.code.startsWith("item-type-creator-rows"),
    ),
    [],
  );

  const bad = validator.validateProfileObject(
    base({ position: "bottom", warnNameWithoutFirstName: "ja" }),
  );
  assert.equal(bad.isValid, true);
  const codes = bad.warnings.map((w) => w.code);
  assert.equal(
    codes.filter((c) => c === "item-type-creator-rows-invalid-value").length,
    2,
  );
  assert.ok(
    bad.warnings.some((w) =>
      w.message.includes(
        "„bottom“ ist für „itemTypes.case.creatorRows.position“",
      ),
    ),
  );

  const notObject = validator.validateProfileObject({
    profileId: "p",
    profileName: "P",
    itemTypes: { case: { creatorRows: ["afterFields"] } },
  });
  assert.ok(
    notObject.warnings.some(
      (w) => w.code === "item-type-creator-rows-not-object",
    ),
  );
});

test("adapter takes over valid creatorRows only; Zotero's arrangement needs no entry", () => {
  const adapter = loadModule("src/config/profileAdapter.ts");
  const config = adapter.adaptProfileToLabelConfig({
    profileId: "p",
    profileName: "P",
    itemTypes: {
      case: {
        creatorRows: {
          position: "afterFields",
          warnNameWithoutFirstName: true,
        },
        fields: [{ key: "court", label: "Gericht" }],
      },
      statute: {
        creatorRows: { position: "bottom", warnNameWithoutFirstName: "ja" },
      },
      book: { creatorRows: { position: "afterTitle" } },
      report: { creatorRows: { warnNameWithoutFirstName: true } },
    },
  });
  assert.deepEqual(plain(config.creatorLayoutByItemType), {
    case: { position: "afterFields", warnNameWithoutFirstName: true },
    report: { position: "afterTitle", warnNameWithoutFirstName: true },
  });
  const empty = adapter.adaptProfileToLabelConfig({
    profileId: "d",
    profileName: "D",
    itemTypes: {},
  });
  assert.equal(empty.creatorLayoutByItemType, undefined);
});

test("relation menuExample is validated and shown in brackets", () => {
  const validator = loadModule("src/config/profileValidator.ts");
  const result = validator.validateProfileObject({
    profileId: "p",
    profileName: "P",
    parentUri: {
      relations: [
        {
          childType: "encyclopediaArticle",
          parentType: "book",
          menuExample: "Kommentierung",
        },
        { childType: "bookSection", parentType: "book", menuExample: " " },
      ],
    },
  });
  const codes = result.warnings.map((w) => w.code);
  assert.equal(
    codes.filter((c) => c === "parent-uri-relation-menu-example-invalid")
      .length,
    1,
  );

  let profile = {
    parentUri: {
      relations: [
        {
          childType: "encyclopediaArticle",
          parentType: "book",
          menuExample: "Kommentierung",
        },
        {
          childType: "bookSection",
          parentType: "book",
          menuExample: "Sammelbandbeitrag",
        },
        { childType: "dictionaryEntry", parentType: "book" },
      ],
    },
  };
  const labels = {
    encyclopediaArticle: "Beitrag ohne Literaturverzeichniseintrag",
    bookSection: "Beitrag mit Literaturverzeichniseintrag",
  };
  const rules = loadModule(
    "src/modules/parentUriRules.ts",
    {
      Zotero: {
        ItemTypes: {
          getID: () => 7,
          getLocalizedString: () => "Wörterbucheintrag",
        },
      },
    },
    {
      "../config/profileStore": {
        getActiveProfileDefinition: () => profile,
        getActiveLabelConfig: () => ({ itemTypeLabels: labels }),
      },
    },
  );
  assert.equal(
    rules.getRelationCreateChildMenuLabel("encyclopediaArticle", "book", "x"),
    "Beitrag ohne Literaturverzeichniseintrag erstellen (Kommentierung)",
  );
  assert.equal(
    rules.getRelationCreateChildMenuLabel("bookSection", "book", "x"),
    "Beitrag mit Literaturverzeichniseintrag erstellen (Sammelbandbeitrag)",
  );
  assert.equal(
    rules.getRelationCreateChildMenuLabel("dictionaryEntry", "book", "x"),
    "Wörterbucheintrag erstellen",
  );
  assert.equal(
    englishMessages.get("child-create-example"),
    "Create { $type } ({ $example })",
  );
});

// --- placement in the item pane ------------------------------------------------

class FakeNode {
  constructor(className = "", attrs = {}) {
    this.className = className;
    this.attrs = { ...attrs };
    this.children = [];
    this.parentNode = null;
  }
  get nextSibling() {
    const siblings = this.parentNode?.children;
    if (!siblings) return null;
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  getAttribute(name) {
    return name in this.attrs ? this.attrs[name] : null;
  }
  append(...nodes) {
    for (const node of nodes) this.insertBefore(node, null);
  }
  insertBefore(node, ref) {
    if (node.parentNode) {
      const old = node.parentNode.children;
      old.splice(old.indexOf(node), 1);
    }
    node.parentNode = this;
    const index = ref ? this.children.indexOf(ref) : -1;
    if (ref && index < 0) throw new Error("detached reference");
    if (index < 0) this.children.push(node);
    else this.children.splice(index, 0, node);
    return node;
  }
  matches(selector) {
    const m = /^\.([\w-]+)(?:\[fieldname="([^"]+)"\])?$/.exec(selector);
    if (!m) return false;
    return (
      this.className.split(" ").includes(m[1]) &&
      (m[2] === undefined || this.attrs.fieldname === m[2])
    );
  }
  querySelector(selector) {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const inner = child.querySelector(selector);
      if (inner) return inner;
    }
    return null;
  }
  closest(selector) {
    let node = this;
    while (node) {
      if (node.matches?.(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }
}

function fieldRow(key) {
  const row = new FakeNode("meta-row", { key });
  row.append(new FakeNode("meta-label", { fieldname: key }));
  return row;
}

function createBox(fieldKeys) {
  const table = new FakeNode("info-table");
  const box = { _infoTable: table, _firstRowBeforeCreators: null };
  // Mimics Zotero's prototype methods (render reads getTitleField once).
  const proto = {
    getTitleField() {
      return this._infoTable.querySelector('.meta-label[fieldname="caseName"]');
    },
    restoreCustomRowElements() {
      const custom = new FakeNode("meta-row", { key: "decisionType" });
      if (this._firstRowBeforeCreators) {
        this._infoTable.insertBefore(custom, this._firstRowBeforeCreators);
        this._firstRowBeforeCreators = custom;
      } else {
        this._infoTable.append(custom);
      }
    },
    render() {
      this._infoTable.children.slice().forEach((c) => (c.parentNode = null));
      this._infoTable.children = [];
      for (const key of fieldKeys) this._infoTable.append(fieldRow(key));
      const field = this.getTitleField();
      this._firstRowBeforeCreators = field.closest(".meta-row").nextSibling;
      for (const name of ["creator-0", "creator-1"]) {
        const row = new FakeNode("meta-row", { key: name });
        if (this._firstRowBeforeCreators) {
          this._infoTable.insertBefore(row, this._firstRowBeforeCreators);
        } else {
          this._infoTable.append(row);
        }
      }
      this.restoreCustomRowElements();
    },
  };
  Object.setPrototypeOf(box, proto);
  return box;
}

const order = (box) => box._infoTable.children.map((row) => row.attrs.key);

function loadOverlay(config = {}) {
  return loadModule(
    "src/labels/labelOverlay.ts",
    { Zotero: { logError() {} } },
    {
      "./labelResolver": {},
      "../config/profileStore": { getActiveLabelConfig: () => config },
      "../modules/parentUriExtra": {},
      "../modules/parentUriRules": {},
      "../utils/prefs": { getPref: () => true },
    },
  );
}

test("anchor candidates are the compact fields in rendered order, last first", () => {
  const overlay = loadOverlay();
  assert.deepEqual(
    plain(
      overlay.getCreatorRowsAnchorCandidates(
        ["caseName", "court", "dateDecided", "shortTitle", "extra", "url"],
        ["caseName", "court", "dateDecided", "shortTitle", "url"],
        ["url"],
      ),
    ),
    ["shortTitle", "dateDecided", "court", "caseName"],
  );
});

test("creator rows move after the last compact field; the decision type stays after the title", () => {
  const overlay = loadOverlay();
  const box = createBox([
    "caseName",
    "court",
    "dateDecided",
    "shortTitle",
    "extra",
  ]);
  const undo = overlay.placeCreatorRowsAfterField(box, ["shortTitle", "court"]);
  assert.equal(typeof undo, "function");
  box.render();
  undo();
  assert.deepEqual(order(box), [
    "caseName",
    "decisionType",
    "court",
    "dateDecided",
    "shortTitle",
    "creator-0",
    "creator-1",
    "extra",
  ]);
  // New creator rows (Zotero inserts them before this anchor) follow the others.
  assert.equal(box._firstRowBeforeCreators.attrs.key, "extra");
  assert.equal(
    Object.prototype.hasOwnProperty.call(box, "getTitleField"),
    false,
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(box, "restoreCustomRowElements"),
    false,
  );

  // Without the override (next render), Zotero's order: rows registered
  // "after the creators" follow them.
  box.render();
  assert.deepEqual(order(box), [
    "caseName",
    "creator-0",
    "creator-1",
    "decisionType",
    "court",
    "dateDecided",
    "shortTitle",
    "extra",
  ]);
});

test("creator rows keep Zotero's place if the target field is missing or is the title", () => {
  const overlay = loadOverlay();
  const zoteroOrder = [
    "caseName",
    "creator-0",
    "creator-1",
    "decisionType",
    "court",
    "extra",
  ];
  let box = createBox(["caseName", "court", "extra"]);
  let undo = overlay.placeCreatorRowsAfterField(box, ["shortTitle"]);
  box.render();
  undo();
  assert.deepEqual(order(box), zoteroOrder);

  box = createBox(["caseName", "court", "extra"]);
  undo = overlay.placeCreatorRowsAfterField(box, ["caseName"]);
  box.render();
  undo();
  assert.deepEqual(order(box), zoteroOrder);

  // An item box without the expected methods is left alone.
  assert.equal(overlay.placeCreatorRowsAfterField({}, ["court"]), null);
  assert.equal(
    overlay.placeCreatorRowsAfterField(createBox(["caseName"]), []),
    null,
  );
});

test("the last field may close the list; new creator rows are then appended", () => {
  const overlay = loadOverlay();
  const box = createBox(["caseName", "court", "shortTitle"]);
  const undo = overlay.placeCreatorRowsAfterField(box, ["shortTitle"]);
  box.render();
  undo();
  assert.deepEqual(order(box), [
    "caseName",
    "decisionType",
    "court",
    "shortTitle",
    "creator-0",
    "creator-1",
  ]);
  assert.equal(box._firstRowBeforeCreators, null);
});

test("the field overview names the place of the creator rows", () => {
  const config = {
    fieldLayoutByItemType: { case: { order: ["court"] } },
    creatorLayoutByItemType: {
      case: { position: "afterFields", warnNameWithoutFirstName: true },
      book: { position: "afterFields", warnNameWithoutFirstName: false },
    },
  };
  const overlay = loadOverlay(config);
  assert.equal(
    overlay.getCreatorRowsPreviewNote("case"),
    "Die Personenzeilen stehen bei diesem Eintragstyp nach den Feldern der Kompaktansicht.",
  );
  // Without a field layout MyZot leaves the item pane alone.
  assert.equal(overlay.getCreatorRowsPreviewNote("book"), "");
  assert.equal(overlay.getCreatorRowsPreviewNote("statute"), "");
});

// --- warning while editing ----------------------------------------------------

function createWarningHarness({ enabled = true } = {}) {
  const timers = [];
  const alerts = [];
  let observer = null;
  const state = {
    creators: [{ creatorTypeID: 1, name: "BGH", fieldMode: 1 }],
    selectedID: 5,
    activeElement: null,
    deleted: false,
  };
  const win = {
    ZoteroPane: {
      itemsView: {
        getSelectedObjects: () => [{ id: state.selectedID }],
        getSelectedItems: () => [{ id: state.selectedID }],
      },
    },
    document: {
      get activeElement() {
        return state.activeElement;
      },
    },
    setTimeout(cb) {
      timers.push(cb);
      return timers.length;
    },
    clearTimeout(id) {
      timers[id - 1] = null;
    },
  };
  const zotero = {
    getMainWindow: () => win,
    logError(error) {
      throw error;
    },
    Items: {
      get: (id) => ({
        id,
        itemTypeID: 3,
        deleted: state.deleted,
        isRegularItem: () => true,
        getCreators: () => state.creators,
      }),
    },
    ItemTypes: { getName: () => "case" },
    CreatorTypes: {
      getName: () => "author",
      getLocalizedString: () => "Autor",
    },
    Notifier: {
      registerObserver(obs) {
        observer = obs;
        return "obs";
      },
      unregisterObserver() {
        observer = null;
      },
    },
  };
  const check = loadModule("src/modules/caseCreatorCheck.ts");
  const warning = loadModule(
    "src/modules/caseCreatorWarning.ts",
    {
      Zotero: zotero,
      addon: { data: { alive: true } },
      Services: {
        prompt: { alert: (_win, title, text) => alerts.push([title, text]) },
      },
    },
    {
      "../config/profileStore": {
        getActiveLabelConfig: () => ({
          creatorLayoutByItemType: {
            case: {
              position: "afterFields",
              warnNameWithoutFirstName: enabled,
            },
          },
        }),
      },
      "../labels/labelResolver": {
        resolveCreatorTypeLabel: () => ({ effectiveLabel: "Berichterstatter" }),
      },
      "./caseCreatorCheck": check,
    },
  );
  const runTimers = () => {
    while (timers.some(Boolean)) {
      const index = timers.findIndex(Boolean);
      const cb = timers[index];
      timers[index] = null;
      cb();
    }
  };
  return {
    warning,
    state,
    alerts,
    runTimers,
    notify: (event, ids) => observer?.notify(event, "item", ids, {}),
  };
}

test("a decision with a single name warns once per item and session", () => {
  const h = createWarningHarness();
  h.warning.registerCaseCreatorWarning();
  h.notify("modify", [5]);
  h.notify("modify", [5]);
  h.runTimers();
  assert.deepEqual(h.alerts, [
    [
      "MyZot",
      "Bei dieser Entscheidung steht unter „Berichterstatter“ nur ein Name ohne Vornamen. Ist das ein Gericht? Dann tragen Sie es bitte in das Feld „Gericht“ ein und löschen Sie die Zeile.",
    ],
  ]);
  h.notify("modify", [5]);
  h.runTimers();
  assert.equal(h.alerts.length, 1);
  h.warning.unregisterCaseCreatorWarning();
});

test("no warning while the name is still being typed, for other items or when switched off", () => {
  let h = createWarningHarness();
  h.warning.registerCaseCreatorWarning();
  const editor = {
    getAttribute: (name) =>
      name === "fieldname" ? "creator-0-firstName" : null,
    parentNode: null,
  };
  h.state.activeElement = editor;
  h.notify("modify", [5]);
  h.runTimers();
  assert.equal(h.alerts.length, 0);
  h.state.creators = [
    { creatorTypeID: 1, firstName: "Erika", lastName: "Musterfrau" },
  ];
  h.state.activeElement = null;
  h.notify("modify", [5]);
  h.runTimers();
  assert.equal(h.alerts.length, 0);

  h.state.creators = [{ creatorTypeID: 1, name: "BGH" }];
  h.state.selectedID = 6;
  h.notify("add", [5]);
  h.runTimers();
  assert.equal(h.alerts.length, 0);
  h.warning.unregisterCaseCreatorWarning();

  h = createWarningHarness({ enabled: false });
  h.warning.registerCaseCreatorWarning();
  h.notify("modify", [5]);
  h.runTimers();
  assert.equal(h.alerts.length, 0);
  h.warning.unregisterCaseCreatorWarning();
});

test("the item pane render uses the profile placement only for that render", () => {
  const config = {
    fieldLayoutByItemType: {
      case: { order: ["caseName", "court", "shortTitle", "url"] },
    },
    fieldLabelsByItemType: {
      case: { caseName: "Titel", court: "Gericht", shortTitle: "Kurztitel" },
    },
    fieldLabelsGlobal: {},
    creatorLayoutByItemType: {
      case: { position: "afterFields", warnNameWithoutFirstName: true },
    },
  };
  const seen = [];
  const item = {
    itemTypeID: 1,
    getField: () => "",
    getUsedFields: () => [],
    getCreators: () => [],
  };
  const proto = {
    getTitleField() {
      return "native-title";
    },
    restoreCustomRowElements() {},
  };
  const infoBox = Object.setPrototypeOf(
    {
      item,
      _fieldOrder: [],
      _hiddenFields: [],
      querySelectorAll: () => [],
      querySelector: () => null,
      _renderInternal() {
        seen.push({
          own: Object.prototype.hasOwnProperty.call(this, "getTitleField"),
          order: [...this._fieldOrder],
        });
      },
    },
    proto,
  );
  const callbacks = [];
  const root = {};
  const win = {
    document: {
      documentElement: root,
      activeElement: {},
      querySelector: (selector) => {
        if (selector === "#zotero-editpane-info-box") return infoBox;
        if (selector === "#item-pane") return root;
        return null;
      },
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setTimeout(callback) {
      callbacks.push(callback);
      return callbacks.length;
    },
    clearTimeout() {},
  };
  const fieldIDs = { caseName: 1, court: 2, shortTitle: 3, url: 4 };
  const overlay = loadModule(
    "src/labels/labelOverlay.ts",
    {
      Zotero: {
        logError() {},
        ItemFields: {
          getItemTypeFields: () => [1, 2, 3, 4],
          getID: (key) => fieldIDs[key] || false,
          getName: (id) =>
            Object.keys(fieldIDs).find((key) => fieldIDs[key] === id),
          isValidForType: () => true,
        },
        CreatorTypes: { getName: () => "author" },
      },
    },
    {
      "./labelResolver": {
        getItemTypeName: () => "case",
        getFieldName: (key) =>
          typeof key === "number"
            ? Object.keys(fieldIDs).find((name) => fieldIDs[name] === key)
            : key,
        resolveCreatorTypeLabel: ({ fallbackLabel }) => ({
          effectiveLabel: fallbackLabel,
        }),
      },
      "../config/profileStore": { getActiveLabelConfig: () => config },
      "../modules/parentUriExtra": {},
      "../modules/parentUriRules": {},
      "../utils/prefs": { getPref: () => true },
    },
  );
  overlay.registerLabelOverlayForWindow(win);
  infoBox._renderInternal();
  assert.equal(seen.at(-1).own, true);
  assert.equal(
    Object.prototype.hasOwnProperty.call(infoBox, "getTitleField"),
    false,
  );
  assert.equal(infoBox.getTitleField(), "native-title");

  config.creatorLayoutByItemType = {};
  infoBox._renderInternal();
  assert.equal(seen.at(-1).own, false);
  overlay.unregisterLabelOverlayForWindow(win);
});
