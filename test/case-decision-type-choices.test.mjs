import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers";
import { loadModule } from "./module-loader.mjs";

const CASE_TYPE_ID = 7;
const ROW_ID = "myzot@test-case-decision-type";
const URI = "parent-uri: http://zotero.org/users/1/items/ABCD1234";
const JURA = [
  { value: "Urt.", label: "Urteil" },
  { value: "Beschl.", label: "Beschluss" },
];

// --- Minimal DOM ---------------------------------------------------------

class El {
  constructor(tagName, doc) {
    this.tagName = tagName;
    this.ownerDocument = doc;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.style = {};
    this.hidden = false;
    this.className = "";
    this.id = "";
    this.listeners = {};
    this.textContent = "";
  }
  get classes() {
    return this.className.split(/\s+/).filter(Boolean);
  }
  appendChild(child) {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    this.children = this.children.filter((entry) => entry !== child);
    child.parentNode = null;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return name in this.attributes ? this.attributes[name] : null;
  }
  addEventListener(type, listener) {
    (this.listeners[type] ||= []).push(listener);
  }
  dispatch(type) {
    for (const listener of this.listeners[type] || []) listener({ type });
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  closest(selector) {
    const names = selector.split(",").map((name) => name.trim());
    let node = this;
    const matches = (el) =>
      names.some((name) =>
        name.startsWith(".")
          ? el.classes.includes(name.slice(1))
          : el.tagName === name,
      );
    while (node && !matches(node)) node = node.parentNode;
    return node || null;
  }
  descendants() {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
  querySelector(selector) {
    if (selector === ".meta-data") {
      return (
        this.descendants().find((el) => el.classes.includes("meta-data")) ||
        null
      );
    }
    if (selector === ".meta-data > .value") {
      return (
        this.descendants().find(
          (el) =>
            el.classes.includes("value") &&
            el.parentNode?.classes.includes("meta-data"),
        ) || null
      );
    }
    if (selector === "#info-table") {
      return this.descendants().find((el) => el.id === "info-table") || null;
    }
    if (selector === ".meta-label-itemType") {
      return (
        this.descendants().find((el) =>
          el.classes.includes("meta-label-itemType"),
        ) || null
      );
    }
    if (selector === ".creator-type-value, #more-creators-label") {
      return (
        this.descendants().find(
          (el) =>
            el.classes.includes("creator-type-value") ||
            el.id === "more-creators-label",
        ) || null
      );
    }
    throw new Error(`Unsupported selector: ${selector}`);
  }
  querySelectorAll(selector) {
    if (selector === ".meta-row[data-custom-row-id]") {
      return this.descendants().filter(
        (el) => el.classes.includes("meta-row") && el.dataset.customRowId,
      );
    }
    if (selector === "info-box, item-box") {
      return this.descendants().filter((el) =>
        ["info-box", "item-box"].includes(el.tagName),
      );
    }
    throw new Error(`Unsupported selector: ${selector}`);
  }
  get nextSibling() {
    const siblings = this.parentNode?.children || [];
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  get text() {
    return [this.textContent, ...this.children.map((child) => child.text)].join(
      "",
    );
  }
}

function makeDocument() {
  const doc = { activeElement: null };
  doc.body = new El("body", doc);
  doc.activeElement = doc.body;
  doc.createElementNS = (ns, tag) => {
    assert.equal(ns, "http://www.w3.org/1999/xhtml");
    return new El(tag, doc);
  };
  doc.createTextNode = (text) => {
    const node = new El("#text", doc);
    node.textContent = text;
    return node;
  };
  doc.querySelector = () => null;
  doc.querySelectorAll = (selector) => doc.body.querySelectorAll(selector);
  return doc;
}

function makeRow(doc, { withValue = true, hostTag = "info-box" } = {}) {
  const itemBox = new El(hostTag, doc);
  const row = new El("div", doc);
  row.className = "meta-row";
  row.dataset.customRowId = ROW_ID;
  const labelElem = new El("div", doc);
  labelElem.className = "meta-label";
  const dataElem = new El("div", doc);
  dataElem.className = "meta-data";
  const valueElem = new El("editable-text", doc);
  valueElem.className = "value custom-row-value";
  valueElem.setAttribute(
    "aria-labelledby",
    `itembox-custom-row-${ROW_ID}-label`,
  );
  if (withValue) dataElem.appendChild(valueElem);
  row.appendChild(labelElem);
  row.appendChild(dataElem);
  itemBox.appendChild(row);
  doc.body.appendChild(itemBox);
  return { itemBox, row, dataElem, valueElem };
}

function makeItem(extra, itemTypeID = CASE_TYPE_ID) {
  return {
    itemTypeID,
    fields: { extra },
    saves: 0,
    getField(name) {
      return this.fields[name] ?? "";
    },
    setField(name, value) {
      this.fields[name] = value;
    },
    async saveTx() {
      this.saves++;
    },
  };
}

// --- Environment -----------------------------------------------------------

function setup(profile = { caseTitleAutoFill: true, caseDecisionTypes: JURA }) {
  const env = {
    profile,
    registered: [],
    unregistered: [],
    refreshed: [],
    timers: [],
  };
  const extra = loadModule("src/modules/caseGenreExtra.ts");
  const profileStore = { getActiveProfileDefinition: () => env.profile };
  const Zotero = {
    ItemTypes: { getID: (name) => (name === "case" ? CASE_TYPE_ID : 1) },
    getMainWindows: () => [env.win],
    logError: (error) => {
      throw error;
    },
    debug: () => {},
    ItemPaneManager: {
      registerInfoRow(options) {
        env.registered.push(options);
        return ROW_ID;
      },
      unregisterInfoRow(rowID) {
        env.unregistered.push(rowID);
        return true;
      },
      refreshInfoRow(rowID) {
        env.refreshed.push(rowID);
      },
    },
  };
  const globals = {
    Zotero,
    addon: {
      data: {
        alive: true,
        config: { addonID: "myzot@test", addonRef: "zotrules" },
      },
    },
  };
  const titles = loadModule("src/modules/caseTitleAutoFill.ts", globals, {
    "../config/profileStore": profileStore,
    "./caseGenreExtra": extra,
  });
  env.module = loadModule("src/modules/caseDecisionType.ts", globals, {
    "../config/profileStore": profileStore,
    "./caseGenreExtra": extra,
    "./caseTitleAutoFill": titles,
    "./infoRowAnchor": loadModule("src/modules/infoRowAnchor.ts", globals),
  });
  env.doc = makeDocument();
  env.win = {
    document: env.doc,
    setTimeout(callback) {
      env.timers.push(callback);
      return env.timers.length;
    },
  };
  env.flush = () => {
    while (env.timers.length) env.timers.shift()();
  };
  // Zotero renders the pane: onGetData for the row, then our deferred sync.
  env.render = (item) => {
    env.registered.at(-1)?.onGetData({ item });
    env.flush();
  };
  env.module.registerCaseDecisionTypeForWindow(env.win);
  env.module.refreshCaseDecisionTypeRow();
  env.flush();
  return env;
}

function choices(dataElem) {
  return dataElem.children.filter((el) =>
    el.classes.includes("myzot-decision-type-choices"),
  );
}

function radios(dataElem) {
  return (
    choices(dataElem)[0]
      ?.descendants()
      .filter((el) => el.tagName === "input") || []
  );
}

// Browser behaviour for a click: the button is checked before the click
// event, the others of the group are cleared, change follows a real change.
function click(input, group) {
  const wasChecked = input.checked;
  for (const other of group) other.checked = false;
  input.checked = true;
  input.dispatch("click");
  if (!wasChecked && input.checked) input.dispatch("change");
}

function arrowTo(input, group) {
  for (const other of group) other.checked = false;
  input.checked = true;
  input.dispatch("change");
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

// --- Tests -------------------------------------------------------------------

test("buttons replace the text field and follow Extra", () => {
  const env = setup();
  const { itemBox, row, dataElem, valueElem } = makeRow(env.doc);
  itemBox.item = makeItem(`${URI}\nGenre: Urt.`);
  itemBox.editable = true;
  env.render(itemBox.item);

  const group = radios(dataElem);
  assert.equal(group.length, 2);
  assert.deepEqual(
    group.map((input) => input.value),
    ["Urt.", "Beschl."],
  );
  assert.deepEqual(
    group.map((input) => input.type),
    ["radio", "radio"],
  );
  assert.equal(group[0].name, group[1].name, "one group");
  assert.deepEqual(
    group.map((input) => input.checked),
    [true, false],
  );
  assert.deepEqual(
    group.map((input) => input.disabled),
    [false, false],
  );
  assert.match(choices(dataElem)[0].text, /Urteil.*Beschluss/);
  assert.equal(choices(dataElem)[0].getAttribute("role"), "radiogroup");
  assert.equal(valueElem.hidden, true, "text field hidden");
  assert.equal(valueElem.parentNode, dataElem, "text field kept");

  // Buttons lost from the cell (e.g. cell rebuilt) are put back once.
  choices(dataElem)[0].remove();
  env.render(itemBox.item);
  assert.equal(choices(dataElem).length, 1);
  assert.equal(radios(dataElem)[0].checked, true);

  // Repeated renders do not add a second set.
  env.render(itemBox.item);
  env.module.syncChoicesForRow(row);
  assert.equal(choices(dataElem).length, 1);
});

test("clicking saves, clicking the selected button clears", async () => {
  const env = setup();
  const { itemBox, dataElem } = makeRow(env.doc);
  const item = makeItem(`${URI}\nGenre: Urt.`);
  itemBox.item = item;
  itemBox.editable = true;
  env.render(item);
  let group = radios(dataElem);

  click(group[1], group);
  await tick();
  assert.equal(item.fields.extra, `${URI}\nGenre: Beschl.`);
  assert.equal(item.saves, 1);
  env.render(item);
  group = radios(dataElem);
  assert.deepEqual(
    group.map((input) => input.checked),
    [false, true],
  );

  click(group[1], group);
  await tick();
  assert.equal(item.fields.extra, URI, "genre line removed, parent-uri kept");
  assert.equal(group[1].checked, false);
  env.render(item);
  assert.deepEqual(
    group.map((input) => input.checked),
    [false, false],
  );

  // Arrow keys: change without click.
  arrowTo(group[0], group);
  await tick();
  assert.equal(item.fields.extra, `${URI}\nGenre: Urt.`);
  assert.equal(item.saves, 3);
});

test("a value without button stays as text and Extra is untouched", async () => {
  const env = setup();
  const { itemBox, dataElem, valueElem } = makeRow(env.doc);
  const item = makeItem("Genre: Gerichtsbescheid");
  itemBox.item = item;
  itemBox.editable = true;
  env.render(item);
  const group = radios(dataElem);
  assert.deepEqual(
    group.map((input) => input.checked),
    [false, false],
  );
  assert.equal(valueElem.hidden, false);
  await tick();
  assert.equal(item.fields.extra, "Genre: Gerichtsbescheid");
  assert.equal(item.saves, 0);

  // A matching value written differently selects its button.
  item.fields.extra = "genre: urteil";
  env.render(item);
  assert.deepEqual(
    group.map((input) => input.checked),
    [true, false],
  );
  assert.equal(valueElem.hidden, true);
});

test("read-only pane disables the buttons and never saves", async () => {
  const env = setup();
  const { itemBox, dataElem } = makeRow(env.doc);
  const item = makeItem("");
  itemBox.item = item;
  itemBox.editable = false;
  env.render(item);
  const group = radios(dataElem);
  assert.deepEqual(
    group.map((input) => input.disabled),
    [true, true],
  );
  click(group[0], group);
  await tick();
  assert.equal(item.saves, 0);
  assert.equal(item.fields.extra, "");
});

test("focus returns to the button after the pane re-renders", async () => {
  const env = setup();
  const { itemBox, dataElem } = makeRow(env.doc);
  const item = makeItem("");
  itemBox.item = item;
  itemBox.editable = true;
  env.render(item);
  const group = radios(dataElem);
  group[1].focus();
  click(group[1], group);
  await tick();
  // Zotero detaches the row while rendering; focus falls back to the body.
  env.doc.activeElement = env.doc.body;
  env.render(item);
  assert.equal(env.doc.activeElement, group[1]);

  // Focus elsewhere is never taken away.
  const other = new El("input", env.doc);
  other.focus();
  env.render(item);
  assert.equal(env.doc.activeElement, other);
});

test("without profile values or row structure the text field stays", () => {
  const env = setup({ caseTitleAutoFill: true });
  const { itemBox, dataElem, valueElem } = makeRow(env.doc);
  itemBox.item = makeItem("Genre: Urt.");
  itemBox.editable = true;
  env.render(itemBox.item);
  assert.equal(choices(dataElem).length, 0);
  assert.equal(valueElem.hidden, false);

  const broken = makeRow(env.doc, { withValue: false });
  broken.itemBox.item = makeItem("");
  env.profile = { caseTitleAutoFill: true, caseDecisionTypes: ["Urt."] };
  env.render(itemBox.item);
  assert.equal(choices(broken.dataElem).length, 0);

  // Values added by a profile change: buttons appear.
  env.module.refreshCaseDecisionTypeRow();
  env.flush();
  assert.equal(radios(dataElem).length, 1);
  assert.equal(valueElem.hidden, true);
});

test("profile change, window close and shutdown remove the buttons", () => {
  const env = setup();
  const { itemBox, dataElem, valueElem } = makeRow(env.doc);
  itemBox.item = makeItem("");
  itemBox.editable = true;
  env.render(itemBox.item);
  assert.equal(choices(dataElem).length, 1);

  // Values removed: back to the text field.
  env.profile = { caseTitleAutoFill: true };
  env.module.refreshCaseDecisionTypeRow();
  env.flush();
  assert.equal(choices(dataElem).length, 0);
  assert.equal(valueElem.hidden, false);

  // New labels rebuild the buttons.
  env.profile = { caseTitleAutoFill: true, caseDecisionTypes: JURA };
  env.module.refreshCaseDecisionTypeRow();
  env.flush();
  env.profile = {
    caseTitleAutoFill: true,
    caseDecisionTypes: ["Urt.", "Beschl.", "Gerichtsbescheid"],
  };
  env.module.refreshCaseDecisionTypeRow();
  env.flush();
  assert.equal(choices(dataElem).length, 1);
  assert.equal(radios(dataElem).length, 3);

  // Profile without case titles: row unregistered, buttons gone first.
  env.profile = {};
  env.module.refreshCaseDecisionTypeRow();
  assert.equal(choices(dataElem).length, 0);
  assert.equal(valueElem.hidden, false);
  assert.deepEqual(env.unregistered, [ROW_ID]);

  // Window close.
  env.profile = { caseTitleAutoFill: true, caseDecisionTypes: JURA };
  env.module.refreshCaseDecisionTypeRow();
  env.flush();
  assert.equal(choices(dataElem).length, 1);
  env.module.unregisterCaseDecisionTypeForWindow(env.win);
  assert.equal(choices(dataElem).length, 0);
  assert.equal(valueElem.hidden, false);
  env.render(itemBox.item);
  assert.equal(choices(dataElem).length, 0, "closed window is not synced");

  // Shutdown.
  env.module.registerCaseDecisionTypeForWindow(env.win);
  env.flush();
  assert.equal(choices(dataElem).length, 1);
  env.module.unregisterCaseDecisionType();
  assert.equal(choices(dataElem).length, 0);
  assert.equal(valueElem.hidden, false);
});

test("labels are recognised in the text field as well", () => {
  const env = setup();
  const n = env.module.normalizeDecisionType;
  assert.equal(n("Urteil", JURA), "Urt.");
  assert.equal(n("beschluss", JURA), "Beschl.");
  assert.equal(n("Beschl", JURA), "Beschl.");
  assert.equal(n("Bes", JURA), "Beschl.");
  assert.equal(n("Urteile", JURA), "Urt.");
  assert.equal(n("Gerichtsbescheid", JURA), "Gerichtsbescheid");
  // A full label wins even where it begins another label.
  const nested = [
    { value: "Urt.", label: "Urteil" },
    { value: "Erg.-Urt.", label: "Urteilsergänzung" },
  ];
  assert.equal(n("urteil", nested), "Urt.");
  assert.deepEqual(
    JSON.parse(JSON.stringify(env.module.getConfiguredDecisionTypes())),
    JURA,
  );
});

test("profile entries may be text or value with label", () => {
  const env = setup({
    caseTitleAutoFill: true,
    caseDecisionTypes: [
      " Urt. ",
      { value: "Beschl.", label: " Beschluss " },
      { value: "Urt.", label: "doppelt" },
      { value: "" },
      { value: "GB", label: 3 },
      { value: "Vorl." },
      7,
    ],
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(env.module.getConfiguredDecisionTypes())),
    [
      { value: "Urt.", label: "Urt." },
      { value: "Beschl.", label: "Beschluss" },
      { value: "Vorl.", label: "Vorl." },
    ],
  );

  const validator = loadModule("src/config/profileValidator.ts");
  const result = validator.parseAndValidateProfileJSON(
    JSON.stringify({
      caseDecisionTypes: [
        "Urt.",
        { value: "Beschl.", label: "Beschluss" },
        { value: "Vorl." },
        { value: "" },
        { value: "GB", label: "" },
        7,
      ],
    }),
  );
  const paths = result.validation.warnings
    .filter((w) => w.code === "case-decision-type-invalid-entry")
    .map((w) => w.path);
  assert.deepEqual(Array.from(paths), [
    "#/caseDecisionTypes/3/value",
    "#/caseDecisionTypes/4/label",
    "#/caseDecisionTypes/5",
  ]);
});

test("buttons find the item in Zotero's info-box, with fallbacks", () => {
  const env = setup();
  const item = makeItem(`${URI}\nGenre: Beschl.`);

  // Zotero 7: the row sits in <info-box>; an inner element with its own
  // item must not win over it.
  const current = makeRow(env.doc);
  current.itemBox.item = item;
  current.itemBox.editable = true;
  const inner = new El("div", env.doc);
  inner.item = makeItem(`${URI}\nGenre: Urt.`);
  current.itemBox.removeChild(current.row);
  inner.appendChild(current.row);
  current.itemBox.appendChild(inner);

  // Older name and an unknown host element that carries the item.
  const older = makeRow(env.doc, { hostTag: "item-box" });
  older.itemBox.item = item;
  older.itemBox.editable = true;
  const unknown = makeRow(env.doc, { hostTag: "other-box" });
  unknown.itemBox.item = item;
  unknown.itemBox.editable = true;

  // No ancestor with an item: text field instead of empty disabled buttons.
  const orphan = makeRow(env.doc, { hostTag: "div" });

  env.render(item);
  for (const { dataElem, valueElem } of [current, older, unknown]) {
    assert.deepEqual(
      radios(dataElem).map((input) => [input.checked, input.disabled]),
      [
        [false, false],
        [true, false],
      ],
    );
    assert.equal(valueElem.hidden, true);
  }
  assert.equal(choices(orphan.dataElem).length, 0);
  assert.equal(orphan.valueElem.hidden, false);
});

// --- Insertion anchor of "afterCreators" rows --------------------------------

// Identity check without printing the (circular) fake nodes.
function sameNode(actual, expected) {
  assert.ok(actual === expected, `anchor: got ${actual?.className ?? actual}`);
}

function metaRow(doc, { cls, rowID } = {}) {
  const row = new El("div", doc);
  row.className = "meta-row";
  if (rowID) row.dataset.customRowId = rowID;
  if (cls) {
    const child = new El("div", doc);
    if (cls === "#more-creators-label") child.id = "more-creators-label";
    else child.className = cls;
    row.appendChild(child);
  }
  return row;
}

// An info box as Zotero renders it: type, title, creators, more rows.
function makeInfoBox(doc, { withTitle = true, withType = true } = {}) {
  const box = new El("info-box", doc);
  const table = new El("div", doc);
  table.id = "info-table";
  box._infoTable = table;
  box.appendChild(table);
  const rows = {};
  if (withType) rows.type = metaRow(doc, { cls: "meta-label-itemType" });
  if (withTitle) {
    rows.title = metaRow(doc, { cls: "title-value" });
    box.getTitleField = () => rows.title.children[0];
  } else {
    box.getTitleField = () => null;
  }
  rows.creator1 = metaRow(doc, { cls: "creator-type-value" });
  rows.creator2 = metaRow(doc, { cls: "creator-type-value" });
  rows.more = metaRow(doc, { cls: "#more-creators-label" });
  rows.date = metaRow(doc, { cls: "date-value" });
  for (const row of Object.values(rows)) table.appendChild(row);
  doc.body.appendChild(box);
  return { box, table, rows };
}

test("a detached creators anchor is repaired before the row is registered", () => {
  const env = setup({ caseTitleAutoFill: false });
  assert.equal(env.registered.length, 0);

  // Left behind when the previous version removed its row.
  const stale = makeInfoBox(env.doc);
  stale.box._firstRowBeforeCreators = new El("div", env.doc);
  const noTitle = makeInfoBox(env.doc, { withTitle: false });
  noTitle.box._firstRowBeforeCreators = new El("div", env.doc);
  const bare = makeInfoBox(env.doc, { withTitle: false, withType: false });
  bare.box._firstRowBeforeCreators = new El("div", env.doc);
  const healthy = makeInfoBox(env.doc);
  healthy.box._firstRowBeforeCreators = healthy.rows.more;
  const unset = makeInfoBox(env.doc);
  unset.box._firstRowBeforeCreators = null;

  env.profile = { caseTitleAutoFill: true, caseDecisionTypes: JURA };
  env.module.refreshCaseDecisionTypeRow();
  assert.equal(env.registered.length, 1);
  sameNode(stale.box._firstRowBeforeCreators, stale.rows.date);
  sameNode(noTitle.box._firstRowBeforeCreators, noTitle.rows.date);
  sameNode(bare.box._firstRowBeforeCreators, null);
  sameNode(healthy.box._firstRowBeforeCreators, healthy.rows.more);
  sameNode(unset.box._firstRowBeforeCreators, null);
});

test("unregistering moves the creators anchor off our row", () => {
  const env = setup();
  const { box, table, rows } = makeInfoBox(env.doc);
  const own = metaRow(env.doc, { rowID: ROW_ID });
  table.children.splice(table.children.indexOf(rows.date), 0, own);
  own.parentNode = table;
  box._firstRowBeforeCreators = own;
  const other = makeInfoBox(env.doc);
  other.box._firstRowBeforeCreators = other.rows.date;

  env.profile = { caseTitleAutoFill: false };
  env.module.refreshCaseDecisionTypeRow();
  assert.deepEqual(env.unregistered, [ROW_ID]);
  sameNode(box._firstRowBeforeCreators, rows.date);
  sameNode(other.box._firstRowBeforeCreators, other.rows.date);

  // Our row at the very end: the anchor becomes null (Zotero appends).
  const env2 = setup();
  const last = makeInfoBox(env2.doc);
  const ownLast = metaRow(env2.doc, { rowID: ROW_ID });
  last.table.appendChild(ownLast);
  last.box._firstRowBeforeCreators = ownLast;
  env2.module.unregisterCaseDecisionType();
  sameNode(last.box._firstRowBeforeCreators, null);
});

test("a rendered box without the row triggers one refresh only", () => {
  const env = setup({ caseTitleAutoFill: false });
  const missing = makeInfoBox(env.doc);
  missing.box.item = makeItem(URI);
  missing.box._firstRowBeforeCreators = new El("div", env.doc);
  const present = makeInfoBox(env.doc);
  present.box.item = makeItem(URI);
  present.table.appendChild(metaRow(env.doc, { rowID: ROW_ID }));
  // Not rendered yet: no item, nothing to check.
  makeInfoBox(env.doc);

  env.profile = { caseTitleAutoFill: true, caseDecisionTypes: JURA };
  env.module.refreshCaseDecisionTypeRow();
  // The insert failed anyway (e.g. anchor broken again by someone else).
  missing.box._firstRowBeforeCreators = new El("div", env.doc);
  env.flush();
  assert.deepEqual(env.refreshed, [ROW_ID]);
  sameNode(missing.box._firstRowBeforeCreators, missing.rows.date);

  // Still missing: no second attempt, no loop.
  env.flush();
  env.render(missing.box.item);
  assert.deepEqual(env.refreshed, [ROW_ID]);

  // Nothing missing: no refresh at all.
  const ok = setup({ caseTitleAutoFill: false });
  const box = makeInfoBox(ok.doc);
  box.box.item = makeItem(URI);
  box.table.appendChild(metaRow(ok.doc, { rowID: ROW_ID }));
  makeInfoBox(ok.doc); // not rendered yet
  ok.profile = { caseTitleAutoFill: true, caseDecisionTypes: JURA };
  ok.module.refreshCaseDecisionTypeRow();
  ok.flush();
  assert.deepEqual(ok.refreshed, []);
});

// --- Layout -------------------------------------------------------------------

// Zotero 10 zotero.css: density variables on the root element.
const DENSITY = {
  compact: {
    "--editable-text-tight-padding-block": 1,
    "--editable-text-tight-padding-inline": 3,
    labelMarginTop: 2,
  },
  comfortable: {
    "--editable-text-tight-padding-block": 2,
    "--editable-text-tight-padding-inline": 4,
    labelMarginTop: 3,
  },
};
const LINE_HEIGHT = 13 * 1.3333333333;

// Resolves "calc(var(--x, 1px) + 1px)" or "0" to pixels for one density.
function px(value, density) {
  const resolved = String(value)
    .replace(/var\((--[\w-]+)(?:,\s*([\d.]+)px)?\)/g, (_, name, fallback) =>
      String(DENSITY[density][name] ?? fallback),
    )
    .replace(/px/g, "")
    .replace(/^calc\((.*)\)$/, "$1");
  assert.match(resolved, /^[\d.\s+]+$/, `unsupported value ${value}`);
  return resolved.split("+").reduce((sum, part) => sum + Number(part), 0);
}

test("buttons take exactly the box of a one-line value in both densities", () => {
  const env = setup();
  const { itemBox, dataElem } = makeRow(env.doc);
  itemBox.item = makeItem(`${URI}\nGenre: Urt.`);
  itemBox.editable = true;
  env.render(itemBox.item);
  const container = choices(dataElem)[0];
  const labels = container.children;
  const group = radios(dataElem);

  for (const density of Object.keys(DENSITY)) {
    const vars = DENSITY[density];
    // editable-text[tight]: 1px border + tight padding on each side.
    const fieldTop = 1 + vars["--editable-text-tight-padding-block"];
    const fieldLeft = 1 + vars["--editable-text-tight-padding-inline"];
    const top = px(container.style.paddingBlock, density);
    assert.equal(top, fieldTop, `${density}: text top like a value`);
    assert.equal(top, vars.labelMarginTop, `${density}: label baseline`);
    assert.equal(
      px(container.style.paddingInline, density),
      fieldLeft,
      `${density}: left edge like a value`,
    );
    assert.equal(
      LINE_HEIGHT + 2 * top,
      LINE_HEIGHT + 2 * fieldTop,
      `${density}: same row height`,
    );
  }

  // The line box stays the text's: no margins, centred, at most 1em.
  assert.equal(container.style.lineHeight, "inherit");
  assert.equal(container.style.margin, "0");
  assert.equal(container.style.rowGap, "0");
  for (const label of labels) {
    assert.equal(label.style.display, "inline-flex");
    assert.equal(label.style.alignItems, "center");
    assert.equal(label.style.margin, "0");
    assert.equal(label.style.padding, "0");
    assert.equal(label.style.whiteSpace, "nowrap");
    assert.ok(!/^\s/.test(label.text), "no leading space before the text");
  }
  for (const input of group) {
    assert.equal(input.style.margin, "0", "Gecko's radio margin removed");
    // forms.css sets `font: -moz-field` on inputs; 1em must be Zotero's size.
    assert.equal(input.style.fontSize, "inherit");
    assert.equal(input.style.width, "1em");
    assert.equal(input.style.height, "1em");
    assert.equal(input.style.flex, "none");
  }
  // No fixed colours.
  const styles = [container, ...labels, ...group].map((el) =>
    JSON.stringify(el.style),
  );
  assert.ok(styles.every((style) => !/#[0-9a-f]{3}|rgb|color/i.test(style)));
});
