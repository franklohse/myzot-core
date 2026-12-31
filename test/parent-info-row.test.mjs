// The "Hauptwerk" row (parentInfoRow.ts) and the shared anchor guard
// (infoRowAnchor.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModule, testGetString } from "./module-loader.mjs";

const ROW_ID = "myzot@test-parent-info";
const OTHER_ROW_ID = "myzot@test-case-decision-type";

// --- Minimal DOM ---------------------------------------------------------

class El {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.style = {};
    this.hidden = false;
    this.className = "";
    this.id = "";
    this.classList = {
      contains: (name) => this.className.split(/\s+/).includes(name),
    };
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return name in this.attributes ? this.attributes[name] : null;
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  closest(selector) {
    const names = selector.split(",").map((name) => name.trim());
    let node = this;
    const matches = (el) =>
      names.some((name) =>
        name.startsWith(".")
          ? el.classList.contains(name.slice(1))
          : el.tagName === name,
      );
    while (node && !matches(node)) node = node.parentNode;
    return node || null;
  }
  descendants() {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
  querySelector(selector) {
    const all = this.descendants();
    if (selector === ".custom-row-value") {
      return (
        all.find((el) => el.classList.contains("custom-row-value")) || null
      );
    }
    if (selector === "input, textarea") {
      return all.find((el) => el.tagName === "input") || null;
    }
    if (selector === "#info-table") {
      return all.find((el) => el.id === "info-table") || null;
    }
    if (selector === ".meta-label-itemType") {
      return (
        all.find((el) => el.classList.contains("meta-label-itemType")) || null
      );
    }
    if (selector === ".creator-type-value, #more-creators-label") {
      return (
        all.find((el) => el.classList.contains("creator-type-value")) || null
      );
    }
    throw new Error(`Unsupported selector: ${selector}`);
  }
  querySelectorAll(selector) {
    const all = this.descendants();
    if (selector === ".meta-row[data-custom-row-id]") {
      return all.filter(
        (el) => el.classList.contains("meta-row") && el.dataset.customRowId,
      );
    }
    if (selector === "info-box, item-box") {
      return all.filter((el) => ["info-box", "item-box"].includes(el.tagName));
    }
    throw new Error(`Unsupported selector: ${selector}`);
  }
  get nextSibling() {
    const siblings = this.parentNode?.children || [];
    return siblings[siblings.indexOf(this) + 1] || null;
  }
}

function makeDocument() {
  const doc = { listeners: {} };
  doc.body = new El("body");
  doc.querySelector = () => null;
  doc.querySelectorAll = (selector) => doc.body.querySelectorAll(selector);
  doc.addEventListener = (type, listener) => {
    (doc.listeners[type] ||= []).push(listener);
  };
  doc.removeEventListener = (type, listener) => {
    doc.listeners[type] = (doc.listeners[type] || []).filter(
      (entry) => entry !== listener,
    );
  };
  doc.dispatch = (type, target, extra = {}) => {
    const event = {
      type,
      target,
      button: 0,
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
      stopPropagation() {},
      ...extra,
    };
    for (const listener of doc.listeners[type] || []) listener(event);
    return event;
  };
  return doc;
}

function metaRow(className = "") {
  const row = new El("div");
  row.className = "meta-row";
  if (className) {
    const label = new El("div");
    label.className = className;
    row.appendChild(label);
  }
  return row;
}

function customRow(rowID) {
  const row = metaRow();
  row.dataset.customRowId = rowID;
  const data = new El("div");
  data.className = "meta-data";
  const value = new El("editable-text");
  value.className = "value custom-row-value";
  value.appendChild(new El("input"));
  data.appendChild(value);
  row.appendChild(data);
  return { row, value, input: value.children[0] };
}

/** Info box: item type row, one creator row, our row, a native row. */
function makeInfoBox(doc, item) {
  const box = new El("info-box");
  box.item = item;
  const table = new El("div");
  table.id = "info-table";
  box._infoTable = table;
  const typeRow = metaRow("meta-label-itemType");
  const creatorRow = metaRow("creator-type-value");
  const own = customRow(ROW_ID);
  const native = metaRow();
  for (const row of [typeRow, creatorRow, own.row, native]) {
    table.appendChild(row);
  }
  box.appendChild(table);
  doc.body.appendChild(box);
  box._firstRowBeforeCreators = own.row;
  return { box, table, native, ...own };
}

// --- Environment -----------------------------------------------------------

function makeItem(id, fields = {}, link = {}) {
  return {
    id,
    fields,
    child: link.child ?? false,
    lines: link.lines ?? 0,
    parent: link.parent ?? null,
    getField(name) {
      return this.fields[name] ?? "";
    },
  };
}

function setup() {
  const env = {
    registered: [],
    unregistered: [],
    refreshed: [],
    selected: [],
    timers: [],
    observers: new Map(),
  };
  const doc = makeDocument();
  const win = {
    document: doc,
    setTimeout(callback) {
      env.timers.push(callback);
      return env.timers.length;
    },
  };
  const Zotero = {
    getMainWindows: () => [win],
    logError(error) {
      throw error;
    },
    debug() {},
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
    Notifier: {
      registerObserver(observer, types, name) {
        env.observers.set(name, observer);
        return name;
      },
      unregisterObserver(id) {
        env.observers.delete(id);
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
  const anchor = loadModule("src/modules/infoRowAnchor.ts", globals);
  env.module = loadModule("src/modules/parentInfoRow.ts", globals, {
    "./parentLinkActions": {
      isLinkableChild: (item) => !!item.child,
      countParentLines: (item) => item.lines,
      getLinkedParent: (item) => (item.lines === 1 ? item.parent : null),
    },
    "./parentUriChildSync": {
      selectParentItem: async (id) => {
        env.selected.push(id);
        return true;
      },
    },
    "./infoRowAnchor": anchor,
  });
  env.anchor = anchor;
  env.doc = doc;
  env.win = win;
  env.flush = () => {
    while (env.timers.length) env.timers.shift()();
  };
  env.options = () => env.registered.at(-1);
  // Zotero renders the pane: onGetData for the row, then our deferred sync.
  env.render = (item) => {
    const text = env.options().onGetData({ item });
    env.flush();
    return text;
  };
  env.notify = (event, ids) =>
    env.observers.get("myzot-parent-info-row")?.notify(event, "item", ids, {});
  return env;
}

function start(env, item) {
  const parts = makeInfoBox(env.doc, item);
  env.module.registerParentInfoRow();
  env.module.registerParentInfoRowForWindow(env.win);
  env.flush();
  return parts;
}

const book = (fields) =>
  makeItem(10, { title: "Festschrift für A", ...fields });

// --- Tests -------------------------------------------------------------------

test("the row shows the short title, else the title, and only for linked contributions", () => {
  const env = setup();
  const { getParentRowState } = env.module;
  const parent = book({ shortTitle: "FS A" });
  const child = makeItem(1, {}, { child: true, lines: 1, parent });
  assert.equal(getParentRowState(child).text, "FS A");
  assert.equal(getParentRowState(child).visible, true);

  parent.fields.shortTitle = "";
  assert.equal(getParentRowState(child).text, "Festschrift für A");

  for (const hidden of [
    makeItem(2, {}, { child: false, lines: 1, parent }),
    makeItem(3, {}, { child: true, lines: 0 }),
    makeItem(4, {}, { child: true, lines: 2, parent }),
  ]) {
    assert.equal(getParentRowState(hidden).visible, false);
    assert.equal(getParentRowState(hidden).text, "");
  }

  const lost = makeItem(5, {}, { child: true, lines: 1, parent: null });
  assert.equal(getParentRowState(lost).visible, true);
  assert.equal(
    getParentRowState(lost).text,
    testGetString("parent-info-row-missing"),
  );
});

test("registration: read-only row after the creators", () => {
  const env = setup();
  const child = makeItem(1, {}, { child: true, lines: 1, parent: book() });
  start(env, child);
  const options = env.options();
  assert.equal(options.position, "afterCreators");
  assert.equal(options.editable, false);
  assert.equal(options.label.l10nID, "zotrules-parent-info-row-label");
  assert.equal(typeof options.onSetData, "undefined");
});

test("a click on the value selects the main work; without one nothing happens", () => {
  const env = setup();
  const parent = book();
  const child = makeItem(1, {}, { child: true, lines: 1, parent });
  const { value, input, row, native } = start(env, child);
  assert.equal(env.render(child), "Festschrift für A");
  assert.equal(row.hidden, false);
  assert.equal(
    value.getAttribute("title"),
    testGetString("parent-info-row-tooltip"),
  );
  assert.equal(value.style.cursor, "pointer");
  assert.equal(input.style.cursor, "pointer");

  const event = env.doc.dispatch("click", input);
  assert.deepEqual(env.selected, [10]);
  assert.equal(event.prevented, true);

  env.doc.dispatch("keydown", value, { key: "Enter" });
  assert.deepEqual(env.selected, [10, 10]);

  // Right click and other rows do nothing.
  env.doc.dispatch("click", input, { button: 2 });
  env.doc.dispatch("click", env.doc.body);
  env.doc.dispatch("click", native);
  assert.deepEqual(env.selected, [10, 10]);

  // Without a main work the tooltip explains where it must be.
  child.parent = null;
  env.render(child);
  assert.equal(
    value.getAttribute("title"),
    testGetString("parent-info-row-missing-tooltip"),
  );
  assert.equal(value.style.cursor, "");
  env.doc.dispatch("click", input);
  assert.deepEqual(env.selected, [10, 10]);
});

test("visibility follows the shown item without an item change", () => {
  const env = setup();
  const parent = book();
  const child = makeItem(1, {}, { child: true, lines: 1, parent });
  const { row } = start(env, child);
  env.render(child);
  assert.equal(row.hidden, false);

  child.lines = 0;
  env.render(child);
  assert.equal(row.hidden, true);

  child.lines = 1;
  env.render(child);
  assert.equal(row.hidden, false);

  let enabled = null;
  env.options().onItemChange({
    item: makeItem(7, {}, { child: false }),
    setEnabled: (value) => (enabled = value),
  });
  assert.equal(enabled, false);
});

test("a change of the main work refreshes the row", () => {
  const env = setup();
  const parent = book();
  const child = makeItem(1, {}, { child: true, lines: 1, parent });
  start(env, child);
  env.render(child);
  env.refreshed.length = 0;

  env.notify("modify", [99]);
  assert.deepEqual(env.refreshed, []);
  env.notify("modify", [10]);
  assert.deepEqual(env.refreshed, [ROW_ID]);
  env.notify("trash", [10]);
  assert.deepEqual(env.refreshed, [ROW_ID, ROW_ID]);

  // While the hint is shown, any change may bring the main work back.
  child.parent = null;
  env.render(child);
  env.refreshed.length = 0;
  env.notify("modify", [99]);
  assert.deepEqual(env.refreshed, [ROW_ID]);
});

test("switching off and on again without restart", () => {
  const env = setup();
  const parent = book();
  const child = makeItem(1, {}, { child: true, lines: 1, parent });
  const parts = start(env, child);
  env.render(child);

  env.module.unregisterParentInfoRow();
  assert.deepEqual(env.unregistered, [ROW_ID]);
  assert.equal(env.observers.size, 0);
  // The anchor no longer points at the row Zotero is about to remove.
  assert.ok(parts.box._firstRowBeforeCreators === parts.native);
  assert.equal(parts.value.getAttribute("title"), null);
  assert.equal(env.doc.listeners.click.length, 0);
  assert.equal(env.doc.listeners.keydown.length, 0);
  env.doc.dispatch("click", parts.input);
  assert.deepEqual(env.selected, []);

  env.module.registerParentInfoRow();
  env.module.registerParentInfoRowForWindow(env.win);
  assert.equal(env.registered.length, 2);
  assert.equal(env.observers.size, 1);
  env.render(child);
  env.doc.dispatch("click", parts.input);
  assert.deepEqual(env.selected, [10]);

  env.refreshed.length = 0;
  env.module.refreshParentInfoRow();
  assert.ok(env.refreshed.includes(ROW_ID));
  env.module.unregisterParentInfoRow();
});

test("two rows at the same place: each one only moves the anchor off itself", () => {
  const env = setup();
  const item = makeItem(1, {}, { child: true, lines: 1, parent: book() });
  const parts = makeInfoBox(env.doc, item);
  const other = customRow(OTHER_ROW_ID);
  // Zotero inserted the other row last, so the anchor points at it.
  parts.table.children.splice(2, 0, other.row);
  other.row.parentNode = parts.table;
  parts.box._firstRowBeforeCreators = other.row;

  env.anchor.releaseCreatorsAnchors(ROW_ID, [env.win]);
  assert.ok(parts.box._firstRowBeforeCreators === other.row);

  env.anchor.releaseCreatorsAnchors(OTHER_ROW_ID, [env.win]);
  assert.ok(parts.box._firstRowBeforeCreators === parts.row);

  // An attached anchor is left alone.
  env.anchor.repairAllCreatorsAnchors([env.win]);
  assert.ok(parts.box._firstRowBeforeCreators === parts.row);

  // Zotero removed our row; the stale anchor is replaced before registering.
  parts.table.children = parts.table.children.filter(
    (row) => row !== parts.row && row !== other.row,
  );
  parts.row.parentNode = null;
  env.anchor.repairAllCreatorsAnchors([env.win]);
  assert.ok(parts.box._firstRowBeforeCreators === parts.native);
});
