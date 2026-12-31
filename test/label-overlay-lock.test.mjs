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
      if (name === "../utils/locale" && !(name in imports)) {
        return { getString: testGetString };
      }
      if (name.endsWith("/parentUriExtra") && !(name in imports)) {
        return loadModule("src/modules/parentUriExtra.ts");
      }
      if (!(name in imports)) {
        throw new Error(`Unexpected import: ${name}`);
      }
      return imports[name];
    },
    ...globals,
  });
  return exports;
}

function createFakeElement(tag, initialAttrs = {}, namespaceURI = null) {
  const attrs = new Map(Object.entries(initialAttrs));
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    namespaceURI,
    textContent: "",
    style: {},
    parentNode: null,
    children,
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    remove() {
      if (!el.parentNode) return;
      const idx = el.parentNode.children.indexOf(el);
      if (idx >= 0) el.parentNode.children.splice(idx, 1);
      el.parentNode = null;
    },
    querySelector(selector) {
      return el.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const results = [];
      const attrMatch = /^\[([a-z0-9-]+)="([^"]+)"\]$/i.exec(selector);
      const tagAttrMatch =
        /^([a-z0-9-]+)(?:\.([a-z0-9-]+))?(?:\[([a-z0-9-]+)(?:="([^"]+)")?\])?$/i.exec(
          selector,
        );
      for (const child of children) {
        let matched = false;
        if (attrMatch) {
          matched = child.getAttribute(attrMatch[1]) === attrMatch[2];
        } else if (tagAttrMatch) {
          const [, wantedTag, wantedClass, wantedAttr, wantedVal] =
            tagAttrMatch;
          const tagOk = child.tagName === wantedTag.toUpperCase();
          const classOk =
            !wantedClass ||
            String(child.getAttribute("class") || "")
              .split(/\s+/)
              .includes(wantedClass);
          const attrOk =
            !wantedAttr ||
            (wantedVal !== undefined
              ? child.getAttribute(wantedAttr) === wantedVal
              : child.hasAttribute(wantedAttr));
          matched = tagOk && classOk && attrOk;
        }
        if (matched) results.push(child);
        results.push(...child.querySelectorAll(selector));
      }
      return results;
    },
  };
  return el;
}

function createFieldRow(fieldKey, { nativeReadOnly = false } = {}) {
  const wrapper = createFakeElement("div", {
    class: "meta-label",
    fieldname: fieldKey,
  });
  const labelNode = createFakeElement("label", { class: "key" });
  labelNode.textContent = fieldKey;
  wrapper.appendChild(labelNode);

  const valueCell = createFakeElement("div", { class: "meta-value" });
  const editor = createFakeElement("editable-text", { fieldname: fieldKey });
  editor.tooltipText = "";
  Object.defineProperty(editor, "readOnly", {
    get() {
      return editor.hasAttribute("readonly");
    },
    set(val) {
      if (val) {
        editor.setAttribute("readonly", "");
      } else {
        editor.removeAttribute("readonly");
      }
    },
    enumerable: true,
    configurable: true,
  });
  if (nativeReadOnly) {
    editor.setAttribute("readonly", "");
  }
  valueCell.appendChild(editor);
  wrapper.nextElementSibling = valueCell;

  return { wrapper, labelNode, valueCell, editor };
}

function createOverlayHarness({
  item,
  itemTypeKey,
  rows,
  rule,
  expectedParentTypeID = 1,
  parentsByKey = new Map(),
  helpByField = {},
  allowSvg = true,
}) {
  let currentItem = item;
  let currentItemTypeKey = itemTypeKey;
  let currentRule = rule;
  let currentExpectedParentTypeID = expectedParentTypeID;

  const infoBox = {
    get item() {
      return currentItem;
    },
    _fieldOrder: [],
    _hiddenFields: [],
    querySelectorAll: () => [],
    _renderInternal() {},
    _forceRenderAll() {
      this._renderInternal();
    },
    set fieldOrder(value) {
      this._fieldOrder = value;
    },
    set hiddenFields(value) {
      this._hiddenFields = value;
    },
  };

  const callbacks = [];
  const root = createFakeElement("div", { id: "item-pane" });
  const doc = {
    documentElement: root,
    activeElement: {},
    createElementNS: allowSvg
      ? (ns, tag) => createFakeElement(tag, {}, ns)
      : undefined,
    createElement: (tag) => createFakeElement(tag),
    querySelector: (selector) => {
      if (selector === "#zotero-editpane-info-box") return infoBox;
      if (selector === "#item-pane") return root;
      return null;
    },
    querySelectorAll: (selector) => {
      if (selector === "#zotero-editpane-info-box .meta-label[fieldname]") {
        return rows.map((row) => row.wrapper);
      }
      if (
        selector === '#zotero-editpane-info-box [data-myzot-lock-icon="true"]'
      ) {
        return rows.flatMap((row) =>
          row.wrapper.querySelectorAll('[data-myzot-lock-icon="true"]'),
        );
      }
      if (
        selector ===
        '#zotero-editpane-info-box editable-text[data-myzot-locked="true"]'
      ) {
        return rows
          .map((row) => row.editor)
          .filter((ed) => ed.getAttribute("data-myzot-locked") === "true");
      }
      return [];
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const win = {
    document: doc,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setTimeout(cb) {
      callbacks.push(cb);
      return callbacks.length;
    },
    clearTimeout() {},
  };

  const zotero = {
    getMainWindows: () => [win],
    logError() {},
    Items: {
      getByLibraryAndKey(libraryID, key) {
        const found = parentsByKey.get(`${libraryID}:${key}`);
        return found || false;
      },
    },
    ItemFields: {
      getLocalizedString: (field) => String(field),
      getItemTypeFields: () =>
        rows.map((r) => r.wrapper.getAttribute("fieldname")),
      getID: () => false,
      isValidForType: () => true,
    },
    ItemTypes: {
      getLocalizedString: (type) => String(type),
    },
    CreatorTypes: { getName: () => "author" },
    Notifier: {
      registerObserver: () => "obs-1",
      unregisterObserver() {},
    },
  };

  const overlay = loadModule(
    "src/labels/labelOverlay.ts",
    { Zotero: zotero },
    {
      "./labelResolver": {
        getItemTypeName: () => currentItemTypeKey,
        getFieldName: (key) => String(key),
        resolveFieldLabel: ({ fallbackLabel }) => ({
          effectiveLabel: fallbackLabel,
        }),
        resolveFieldHelpText: ({ field }) => helpByField[field] || "",
        resolveCreatorTypeLabel: ({ fallbackLabel }) => ({
          effectiveLabel: fallbackLabel,
        }),
        resolveItemTypeLabel: (_type, fallback) => ({
          effectiveLabel: fallback,
        }),
        resolveItemTypeHelpText: () => "",
      },
      "../config/profileStore": {
        getActiveLabelConfig: () => ({
          fieldLabelsByItemType: {},
          fieldLabelsGlobal: {},
        }),
      },
      "../modules/parentUriRules": {
        getRelationRuleForChildItem: () => currentRule,
        getParentTypeIDForChildItem: () => currentExpectedParentTypeID,
      },
      "../utils/prefs": { getPref: () => true },
    },
  );

  return {
    overlay,
    win,
    infoBox,
    zotero,
    flushTimers() {
      while (callbacks.length) {
        callbacks.shift()();
      }
    },
    setItem(nextItem, nextTypeKey = currentItemTypeKey) {
      currentItem = nextItem;
      currentItemTypeKey = nextTypeKey;
    },
    setRule(nextRule, nextParentTypeID = currentExpectedParentTypeID) {
      currentRule = nextRule;
      currentExpectedParentTypeID = nextParentTypeID;
    },
  };
}

test("linked contribution locks mirrored fields (including empty optional ones) and derived title", () => {
  const parent = { id: 100, libraryID: 1, itemTypeID: 1, deleted: false };
  const child = {
    id: 200,
    libraryID: 1,
    itemTypeID: 2,
    getField(field) {
      if (field === "extra") {
        return "parent-uri: http://zotero.org/users/local/1/items/ABCD1234";
      }
      return "";
    },
  };

  const titleRow = createFieldRow("title");
  const encRow = createFieldRow("encyclopediaTitle");
  const editionRow = createFieldRow("edition");
  const pagesRow = createFieldRow("pages");

  const harness = createOverlayHarness({
    item: child,
    itemTypeKey: "encyclopediaArticle",
    rows: [titleRow, encRow, editionRow, pagesRow],
    rule: {
      childTypeName: "encyclopediaArticle",
      parentTypeName: "book",
      deriveChildTitleFromParentShortTitle: true,
      mirroredFields: [
        { parentField: "title", childField: "encyclopediaTitle" },
        { parentField: "edition", childField: "edition", required: false },
      ],
    },
    expectedParentTypeID: 1,
    parentsByKey: new Map([["1:ABCD1234", parent]]),
    helpByField: {
      encyclopediaTitle: "Profilhinweis zum Hauptwerk.",
    },
  });

  harness.overlay.registerLabelOverlayForWindow(harness.win);
  harness.flushTimers();

  // Mirrored field (with existing profile help text)
  assert.equal(encRow.editor.readOnly, true);
  assert.equal(encRow.editor.getAttribute("data-myzot-locked"), "true");
  const encIcon = encRow.wrapper.querySelector('[data-myzot-lock-icon="true"]');
  assert.ok(encIcon);
  assert.equal(encIcon.tagName, "SVG");
  assert.equal(encIcon.namespaceURI, "http://www.w3.org/2000/svg");
  assert.equal(encIcon.textContent, "");
  assert.equal(encIcon.getAttribute("role"), "img");
  assert.equal(
    encIcon.getAttribute("title"),
    testGetString("field-locked-help"),
  );
  assert.equal(
    encIcon.getAttribute("aria-label"),
    testGetString("field-locked-help"),
  );
  assert.equal(encIcon.style.flex, "0 0 auto");
  assert.equal(encIcon.style.alignSelf, "flex-start");
  assert.equal(encIcon.style.marginTop, "calc(0.667em - 4px)");
  assert.equal(encIcon.style.width, "12px");
  assert.equal(encIcon.style.height, "12px");
  assert.equal(encIcon.style.border, undefined);
  assert.equal(encIcon.style.background, undefined);
  assert.equal(encIcon.children.length, 3);
  assert.equal(encIcon.children[0].tagName, "TITLE");
  assert.equal(encIcon.children[0].namespaceURI, "http://www.w3.org/2000/svg");
  assert.equal(
    encIcon.children[0].textContent,
    testGetString("field-locked-help"),
  );
  assert.equal(encIcon.children[1].getAttribute("stroke"), "currentColor");
  assert.equal(encIcon.children[2].getAttribute("stroke"), "currentColor");
  assert.equal(
    encRow.wrapper.children[encRow.wrapper.children.length - 1],
    encIcon,
  );
  assert.equal(
    encRow.labelNode.getAttribute("title"),
    `Profilhinweis zum Hauptwerk.\n${testGetString("field-locked-help")}`,
  );

  // Optional empty mirrored field (without profile help text)
  assert.equal(editionRow.editor.readOnly, true);
  assert.equal(editionRow.editor.getAttribute("data-myzot-locked"), "true");
  assert.equal(
    editionRow.labelNode.getAttribute("title"),
    testGetString("field-locked-help"),
  );

  // Derived title field uses the same lock SVG, differing only in tooltip/aria-label
  assert.equal(titleRow.editor.readOnly, true);
  assert.equal(titleRow.editor.getAttribute("data-myzot-locked"), "true");
  const titleIcon = titleRow.wrapper.querySelector(
    '[data-myzot-lock-icon="true"]',
  );
  assert.ok(titleIcon);
  assert.equal(titleIcon.tagName, "SVG");
  assert.equal(titleIcon.children.length, 3);
  assert.equal(titleIcon.children[0].tagName, "TITLE");
  assert.equal(
    titleIcon.children[0].namespaceURI,
    "http://www.w3.org/2000/svg",
  );
  assert.equal(
    titleIcon.children[0].textContent,
    testGetString("field-derived-help"),
  );
  assert.equal(
    titleIcon.children[1].getAttribute("d"),
    encIcon.children[1].getAttribute("d"),
  );
  assert.equal(
    titleIcon.getAttribute("title"),
    testGetString("field-derived-help"),
  );
  assert.equal(
    titleIcon.getAttribute("aria-label"),
    testGetString("field-derived-help"),
  );
  assert.equal(
    titleRow.labelNode.getAttribute("title"),
    testGetString("field-derived-help"),
  );

  // Updating lock kind on the same icon updates its SVG <title> and aria-label in place
  harness.setRule(
    {
      childTypeName: "encyclopediaArticle",
      parentTypeName: "book",
      deriveChildTitleFromParentShortTitle: false,
      mirroredFields: [
        { parentField: "title", childField: "title" },
        { parentField: "title", childField: "encyclopediaTitle" },
      ],
    },
    1,
  );
  harness.overlay.scheduleLabelOverlayRefresh(harness.win);
  harness.flushTimers();
  assert.equal(
    titleRow.wrapper.querySelector('[data-myzot-lock-icon="true"]'),
    titleIcon,
  );
  assert.equal(
    titleIcon.children[0].textContent,
    testGetString("field-locked-help"),
  );
  assert.equal(
    titleIcon.getAttribute("aria-label"),
    testGetString("field-locked-help"),
  );

  // Comfortable UI density adjusts marginTop to match Zotero's 3px label offset
  harness.win.document.documentElement.setAttribute(
    "zoteroUIDensity",
    "comfortable",
  );
  harness.overlay.scheduleLabelOverlayRefresh(harness.win);
  harness.flushTimers();
  assert.equal(encIcon.style.marginTop, "calc(0.667em - 3px)");

  // Unrelated field stays editable
  assert.equal(pagesRow.editor.readOnly, false);
  assert.equal(pagesRow.editor.getAttribute("data-myzot-locked"), null);
  assert.equal(
    pagesRow.wrapper.querySelector('[data-myzot-lock-icon="true"]'),
    null,
  );
});

test("falls back cleanly without a lock icon when SVG creation is unavailable", () => {
  const parent = { id: 100, libraryID: 1, itemTypeID: 1, deleted: false };
  const child = {
    id: 205,
    libraryID: 1,
    itemTypeID: 3,
    getField: (field) =>
      field === "extra"
        ? "parent-uri: http://zotero.org/users/local/1/items/ABCD1234"
        : "",
  };
  const bookTitleRow = createFieldRow("bookTitle");

  const harness = createOverlayHarness({
    item: child,
    itemTypeKey: "bookSection",
    rows: [bookTitleRow],
    rule: {
      childTypeName: "bookSection",
      parentTypeName: "book",
      deriveChildTitleFromParentShortTitle: false,
      mirroredFields: [{ parentField: "title", childField: "bookTitle" }],
    },
    expectedParentTypeID: 1,
    parentsByKey: new Map([["1:ABCD1234", parent]]),
    allowSvg: false,
  });

  harness.overlay.registerLabelOverlayForWindow(harness.win);
  harness.flushTimers();

  assert.equal(bookTitleRow.editor.readOnly, true);
  assert.equal(bookTitleRow.editor.getAttribute("data-myzot-locked"), "true");
  assert.equal(
    bookTitleRow.wrapper.querySelector('[data-myzot-lock-icon="true"]'),
    null,
  );
  assert.equal(
    bookTitleRow.labelNode.getAttribute("title"),
    testGetString("field-locked-help"),
  );
});

test("unlinked, multi-linked, or missing-parent contributions remain editable", () => {
  const parent = { id: 100, libraryID: 1, itemTypeID: 1, deleted: false };
  const deletedParent = { id: 101, libraryID: 1, itemTypeID: 1, deleted: true };
  const wrongTypeParent = {
    id: 102,
    libraryID: 1,
    itemTypeID: 99,
    deleted: false,
  };
  const bookTitleRow = createFieldRow("bookTitle");
  const titleRow = createFieldRow("title");

  const makeChild = (extra) => ({
    id: 201,
    libraryID: 1,
    itemTypeID: 3,
    getField: (field) => (field === "extra" ? extra : ""),
  });

  const harness = createOverlayHarness({
    item: makeChild(""),
    itemTypeKey: "bookSection",
    rows: [titleRow, bookTitleRow],
    rule: {
      childTypeName: "bookSection",
      parentTypeName: "book",
      deriveChildTitleFromParentShortTitle: false,
      mirroredFields: [{ parentField: "title", childField: "bookTitle" }],
    },
    expectedParentTypeID: 1,
    parentsByKey: new Map([
      ["1:ABCD1234", parent],
      ["1:DELE1234", deletedParent],
      ["1:TYPE1234", wrongTypeParent],
    ]),
  });

  harness.overlay.registerLabelOverlayForWindow(harness.win);
  harness.flushTimers();
  assert.equal(bookTitleRow.editor.readOnly, false);

  // Multiple distinct parent-uri lines -> editable so user can repair
  harness.setItem(
    makeChild(
      "parent-uri: http://zotero.org/users/local/1/items/ABCD1234\n" +
        "parent-uri: http://zotero.org/users/local/1/items/EEEE5678",
    ),
  );
  harness.overlay.scheduleLabelOverlayRefresh(harness.win);
  harness.flushTimers();
  assert.equal(bookTitleRow.editor.readOnly, false);

  // Deleted parent -> editable
  harness.setItem(
    makeChild("parent-uri: http://zotero.org/users/local/1/items/DELE1234"),
  );
  harness.overlay.scheduleLabelOverlayRefresh(harness.win);
  harness.flushTimers();
  assert.equal(bookTitleRow.editor.readOnly, false);

  // Wrong parent type -> editable
  harness.setItem(
    makeChild("parent-uri: http://zotero.org/users/local/1/items/TYPE1234"),
  );
  harness.overlay.scheduleLabelOverlayRefresh(harness.win);
  harness.flushTimers();
  assert.equal(bookTitleRow.editor.readOnly, false);

  // Valid single parent -> bookTitle locked, but title stays editable (derive=false)
  harness.setItem(
    makeChild("parent-uri: http://zotero.org/users/local/1/items/ABCD1234"),
  );
  harness.overlay.scheduleLabelOverlayRefresh(harness.win);
  harness.flushTimers();
  assert.equal(bookTitleRow.editor.readOnly, true);
  assert.equal(titleRow.editor.readOnly, false);
});

test("native Zotero read-only state is never lifted on switch or disable, while own locks are cleared", () => {
  const parent = { id: 100, libraryID: 1, itemTypeID: 1, deleted: false };
  const linkedChild = {
    id: 202,
    libraryID: 1,
    itemTypeID: 3,
    getField: (field) =>
      field === "extra"
        ? "parent-uri: http://zotero.org/users/local/1/items/ABCD1234"
        : "",
  };
  const unlinkedBook = {
    id: 300,
    libraryID: 1,
    itemTypeID: 1,
    getField: () => "",
  };

  const nativeLockedRow = createFieldRow("bookTitle", { nativeReadOnly: true });
  const myzotLockedRow = createFieldRow("shortTitle", {
    nativeReadOnly: false,
  });

  const harness = createOverlayHarness({
    item: linkedChild,
    itemTypeKey: "bookSection",
    rows: [nativeLockedRow, myzotLockedRow],
    rule: {
      childTypeName: "bookSection",
      parentTypeName: "book",
      deriveChildTitleFromParentShortTitle: false,
      mirroredFields: [
        { parentField: "title", childField: "bookTitle" },
        { parentField: "shortTitle", childField: "shortTitle" },
      ],
    },
    expectedParentTypeID: 1,
    parentsByKey: new Map([["1:ABCD1234", parent]]),
  });

  harness.overlay.registerLabelOverlayForWindow(harness.win);
  harness.flushTimers();

  // Zotero's own readonly is never claimed by MyZot
  assert.equal(nativeLockedRow.editor.readOnly, true);
  assert.equal(nativeLockedRow.editor.getAttribute("data-myzot-locked"), null);
  // MyZot's own lock is marked
  assert.equal(myzotLockedRow.editor.readOnly, true);
  assert.equal(myzotLockedRow.editor.getAttribute("data-myzot-locked"), "true");

  // Switching to an unlinked item clears only MyZot's lock and badges
  harness.setItem(unlinkedBook, "book");
  harness.setRule(null, null);
  harness.overlay.scheduleLabelOverlayRefresh(harness.win);
  harness.flushTimers();

  assert.equal(nativeLockedRow.editor.readOnly, true);
  assert.equal(myzotLockedRow.editor.readOnly, false);
  assert.equal(myzotLockedRow.editor.getAttribute("data-myzot-locked"), null);
  assert.equal(
    myzotLockedRow.wrapper.querySelector('[data-myzot-lock-icon="true"]'),
    null,
  );

  // Re-lock and verify unregisterLabelOverlayForWindow cleans up immediately
  harness.setItem(linkedChild, "bookSection");
  harness.setRule(
    {
      childTypeName: "bookSection",
      parentTypeName: "book",
      deriveChildTitleFromParentShortTitle: false,
      mirroredFields: [
        { parentField: "title", childField: "bookTitle" },
        { parentField: "shortTitle", childField: "shortTitle" },
      ],
    },
    1,
  );
  harness.overlay.scheduleLabelOverlayRefresh(harness.win);
  harness.flushTimers();
  assert.equal(myzotLockedRow.editor.readOnly, true);

  harness.overlay.unregisterLabelOverlayForWindow(harness.win);
  assert.equal(nativeLockedRow.editor.readOnly, true);
  assert.equal(myzotLockedRow.editor.readOnly, false);
  assert.equal(myzotLockedRow.editor.getAttribute("data-myzot-locked"), null);
  assert.equal(
    myzotLockedRow.wrapper.querySelector('[data-myzot-lock-icon="true"]'),
    null,
  );
});

test("localized string and _renderInternal patches restore raw originals and preserve later wrappers", () => {
  const nativeItemTypeLabel = function (type) {
    return `native-type:${type}`;
  };
  const nativeFieldLabel = function (field) {
    return `native-field:${field}`;
  };
  let nativeRenderCalls = 0;
  const nativeRenderInternal = function () {
    nativeRenderCalls++;
    return "rendered";
  };

  const infoBox = {
    item: { itemTypeID: 1, getField: () => "" },
    _fieldOrder: [],
    _hiddenFields: [],
    querySelectorAll: () => [],
    _renderInternal: nativeRenderInternal,
    _forceRenderAll() {},
    set fieldOrder(v) {
      this._fieldOrder = v;
    },
    set hiddenFields(v) {
      this._hiddenFields = v;
    },
  };
  const root = createFakeElement("div");
  const win = {
    document: {
      documentElement: root,
      activeElement: {},
      querySelector: (selector) =>
        selector === "#zotero-editpane-info-box" ? infoBox : root,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setTimeout: () => 1,
    clearTimeout() {},
  };
  const zotero = {
    getMainWindows: () => [win],
    ItemTypes: { getLocalizedString: nativeItemTypeLabel },
    ItemFields: {
      getLocalizedString: nativeFieldLabel,
      getItemTypeFields: () => ["title"],
      getID: () => 1,
      isValidForType: () => true,
    },
    Notifier: {
      registerObserver: () => "obs",
      unregisterObserver() {},
    },
  };

  const overlay = loadModule(
    "src/labels/labelOverlay.ts",
    { Zotero: zotero },
    {
      "./labelResolver": {
        getItemTypeName: () => "book",
        getFieldName: (f) => String(f),
        resolveItemTypeLabel: () => ({ effectiveLabel: "myzot-type" }),
        resolveFieldLabel: () => ({ effectiveLabel: "myzot-field" }),
        resolveFieldHelpText: () => "",
      },
      "../config/profileStore": {
        getActiveLabelConfig: () => ({
          fieldLayoutByItemType: { book: { order: ["title"], hide: [] } },
        }),
      },
      "../modules/parentUriRules": {},
      "../utils/prefs": { getPref: () => true },
    },
  );

  // Case 1: No later wrapper -> exact raw originals are restored (not bound copies)
  overlay.installLabelOverlay();
  assert.equal(zotero.ItemTypes.getLocalizedString("book"), "myzot-type");
  assert.equal(zotero.ItemFields.getLocalizedString("title"), "myzot-field");
  overlay.uninstallLabelOverlay();
  assert.equal(zotero.ItemTypes.getLocalizedString, nativeItemTypeLabel);
  assert.equal(zotero.ItemFields.getLocalizedString, nativeFieldLabel);
  assert.equal(infoBox._renderInternal, nativeRenderInternal);

  // Case 2: Later wrapper installed -> preserved on uninstall, MyZot passes through
  overlay.installLabelOverlay();
  const prevItemType = zotero.ItemTypes.getLocalizedString;
  const prevField = zotero.ItemFields.getLocalizedString;
  const prevRender = infoBox._renderInternal;

  const foreignItemType = (type) => `[other]${prevItemType(type)}`;
  const foreignField = (field) => `[other]${prevField(field)}`;
  const foreignRender = function (...args) {
    return `[other]${prevRender.apply(this, args)}`;
  };
  zotero.ItemTypes.getLocalizedString = foreignItemType;
  zotero.ItemFields.getLocalizedString = foreignField;
  infoBox._renderInternal = foreignRender;

  overlay.uninstallLabelOverlay();

  // Foreign wrappers stay installed
  assert.equal(zotero.ItemTypes.getLocalizedString, foreignItemType);
  assert.equal(zotero.ItemFields.getLocalizedString, foreignField);
  assert.equal(infoBox._renderInternal, foreignRender);

  // Calls pass through to native without MyZot overrides or layout mutation
  assert.equal(
    zotero.ItemTypes.getLocalizedString("book"),
    "[other]native-type:book",
  );
  assert.equal(
    zotero.ItemFields.getLocalizedString("title"),
    "[other]native-field:title",
  );
  infoBox._fieldOrder = [];
  const renderOut = infoBox._renderInternal();
  assert.equal(renderOut, "[other]rendered");
  assert.equal(nativeRenderCalls, 1);
  assert.deepEqual(Array.from(infoBox._fieldOrder), []);
});
