// Shared test helpers for the "Beiträge abgleichen" assistant.
//
// - loadModule(): transpiles a TypeScript module and runs it in a VM context
//   (same pattern as test/beta-safety.test.mjs).
// - createFakeLibrary(): a small in-memory Zotero with items, URIs, item types,
//   fields and creator types.
// - createRuleModule(): the real src/modules/parentUriRules.ts, driven by a
//   fake profile, so tests do not depend on the installed profile.
// - loadReconcileModules(): reconcileTypes + reconcilePlan wired to the fakes.

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { URL } from "node:url";
import ts from "typescript";

function readMessages(locale, file = "addon") {
  return new Map(
    readFileSync(
      new URL(`../addon/locale/${locale}/${file}.ftl`, import.meta.url),
      "utf8",
    )
      .split("\n")
      .map((line) => line.replace(/\r$/, "").match(/^([a-z][\w-]*) = (.*)$/))
      .filter(Boolean)
      .map(([, key, value]) => [key, value]),
  );
}

let germanMessages = null;

export function testGetString(key, options = {}) {
  germanMessages ||= readMessages("de-DE");
  const message = germanMessages.get(key);
  if (!message) throw new Error(`Missing message: ${key}`);
  return message.replace(/\{\s*\$(\w+)\s*\}/g, (_, name) =>
    String(options.args?.[name] ?? `{ $${name} }`),
  );
}

const LOCALE_IMPORTS = new Set([
  "../utils/locale",
  "../../utils/locale",
  "./utils/locale",
]);

/**
 * Loads a TypeScript module of the project.
 * @param {string} path project-relative path, e.g. "src/modules/reconcile/reconcilePlan.ts"
 * @param {object} globals globals of the VM context (Zotero, Services, ...)
 * @param {object} imports module specifier -> exports object
 */
export function loadModule(path, globals = {}, imports = {}) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const javascript = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  runInNewContext(javascript, {
    exports,
    require(name) {
      if (LOCALE_IMPORTS.has(name) && !(name in imports)) {
        return { getString: testGetString };
      }
      if (name.endsWith("/parentUriExtra") && !(name in imports)) {
        return loadModule("src/modules/parentUriExtra.ts");
      }
      if (name.endsWith("/libraryViews") && !(name in imports)) {
        return loadModule("src/utils/libraryViews.ts", globals);
      }
      if (name.endsWith("/parentRelatedLink") && !(name in imports)) {
        return loadModule("src/modules/parentRelatedLink.ts", globals);
      }
      if (!(name in imports)) {
        throw new Error(`Unexpected import in ${path}: ${name}`);
      }
      return imports[name];
    },
    ...globals,
  });
  return exports;
}

// ---------------------------------------------------------------------------
// Fake Zotero
// ---------------------------------------------------------------------------

const ITEM_TYPES = [
  "note",
  "attachment",
  "book",
  "bookSection",
  "encyclopediaArticle",
  "dictionaryEntry",
  "journalArticle",
  "case",
  "statute",
  "document",
  "report",
  "thesis",
];

const BOOKISH = [
  "shortTitle",
  "date",
  "edition",
  "place",
  "publisher",
  "ISBN",
  "series",
  "seriesNumber",
  "volume",
  "numberOfVolumes",
  "language",
];

const COMMON = ["title", "extra", "abstractNote", "url", "accessDate"];

const FIELDS_BY_TYPE = {
  note: [],
  attachment: ["title", "url"],
  book: [...COMMON, ...BOOKISH, "numPages"],
  bookSection: [...COMMON, ...BOOKISH, "bookTitle", "pages"],
  encyclopediaArticle: [...COMMON, ...BOOKISH, "encyclopediaTitle", "pages"],
  dictionaryEntry: [...COMMON, ...BOOKISH, "dictionaryTitle", "pages"],
  journalArticle: [
    ...COMMON,
    "shortTitle",
    "date",
    "publicationTitle",
    "volume",
    "issue",
    "pages",
    "language",
  ],
  case: [...COMMON, "shortTitle", "date", "court", "docketNumber"],
  statute: [...COMMON, "shortTitle", "date", "code"],
  document: [...COMMON, "shortTitle", "date", "publisher", "place"],
  report: [...COMMON, "shortTitle", "date", "place", "institution"],
  thesis: [...COMMON, "shortTitle", "date", "place", "university"],
};

const CREATOR_TYPES = [
  "author",
  "editor",
  "bookAuthor",
  "contributor",
  "seriesEditor",
  "translator",
];

const ALL_FIELDS = Array.from(new Set(Object.values(FIELDS_BY_TYPE).flat()));

function makeKey(n) {
  return `K${String(n).padStart(7, "0")}`;
}

function normalizeCreatorInput(creator, creatorTypeIDByName) {
  const typeName =
    creator.creatorType ??
    CREATOR_TYPES[(creator.creatorTypeID ?? 1) - 1] ??
    "author";
  const creatorTypeID =
    typeof creator.creatorTypeID === "number"
      ? creator.creatorTypeID
      : creatorTypeIDByName.get(typeName);
  if (!creatorTypeID) throw new Error(`Unknown creator type: ${typeName}`);
  if (creator.fieldMode === 1 || (creator.name && !creator.lastName)) {
    return {
      creatorTypeID,
      fieldMode: 1,
      firstName: "",
      lastName: String(creator.name ?? ""),
    };
  }
  return {
    creatorTypeID,
    fieldMode: 0,
    firstName: String(creator.firstName ?? ""),
    lastName: String(creator.lastName ?? ""),
  };
}

function exportCreator(stored) {
  // As in Zotero: getCreators() returns creatorTypeID, and fieldMode 1 keeps
  // the single name in lastName. There is no `name` here; exposing one hid a
  // bug that emptied single-field names.
  return { ...stored };
}

/**
 * Creates a fake Zotero environment with one library.
 * Further libraries: `lib.addLibrary({ name, editable })`.
 *
 * Returned handle:
 *   libraryID, name, Zotero (global object), zotero (alias),
 *   addItem(spec) -> fake item, getItem(id), items (Map id -> item),
 *   uriOf(item), errors (logError calls), debugLog, addLibrary(opts),
 *   setEditable(bool)
 */
export function createFakeLibrary(options = {}) {
  const state = {
    nextItemID: 1,
    nextLibraryID: 1,
    libraries: new Map(),
    items: new Map(),
    errors: [],
    debugLog: [],
  };

  const itemTypeIDByName = new Map(ITEM_TYPES.map((n, i) => [n, i + 1]));
  const itemTypeNameByID = new Map(ITEM_TYPES.map((n, i) => [i + 1, n]));
  const fieldIDByName = new Map(ALL_FIELDS.map((n, i) => [n, i + 1]));
  const fieldNameByID = new Map(ALL_FIELDS.map((n, i) => [i + 1, n]));
  const creatorTypeIDByName = new Map(CREATOR_TYPES.map((n, i) => [n, i + 1]));

  function fieldName(fieldOrID) {
    return typeof fieldOrID === "number"
      ? fieldNameByID.get(fieldOrID)
      : String(fieldOrID);
  }

  function isValidForType(fieldOrID, itemTypeID) {
    const name = fieldName(fieldOrID);
    const typeName = itemTypeNameByID.get(itemTypeID);
    return !!typeName && (FIELDS_BY_TYPE[typeName] || []).includes(name);
  }

  function requireLibrary(libraryID) {
    const library = state.libraries.get(libraryID);
    if (!library) throw new Error(`Unknown library ${libraryID}`);
    return library;
  }

  class FakeItem {
    constructor(typeName, libraryID) {
      const itemTypeID =
        typeof typeName === "number"
          ? typeName
          : itemTypeIDByName.get(typeName);
      if (!itemTypeID) throw new Error(`Unknown item type: ${typeName}`);
      this.id = null;
      this.key = null;
      this.libraryID = libraryID ?? state.defaultLibraryID;
      this.itemTypeID = itemTypeID;
      this.deleted = false;
      this.version = 0;
      this.dateModified = "";
      this.saveCalls = 0;
      this.saveOptions = [];
      this._fields = {};
      this._creators = [];
      this._collections = [];
      this._related = [];
    }

    get itemType() {
      return itemTypeNameByID.get(this.itemTypeID);
    }

    get relatedItems() {
      return [...this._related];
    }

    get libraryKey() {
      return `${this.libraryID}/${this.key}`;
    }

    isRegularItem() {
      return this.itemType !== "note" && this.itemType !== "attachment";
    }

    isNote() {
      return this.itemType === "note";
    }

    isAttachment() {
      return this.itemType === "attachment";
    }

    getField(field) {
      const name = fieldName(field);
      if (!isValidForType(name, this.itemTypeID)) return "";
      return this._fields[name] ?? "";
    }

    setField(field, value) {
      const name = fieldName(field);
      if (!isValidForType(name, this.itemTypeID)) {
        throw new Error(`Field '${name}' is not valid for ${this.itemType}`);
      }
      const next = value == null ? "" : String(value);
      if ((this._fields[name] ?? "") === next) return false;
      if (next === "") delete this._fields[name];
      else this._fields[name] = next;
      return true;
    }

    setType(itemTypeID) {
      this.itemTypeID = itemTypeID;
    }

    getCreators() {
      return this._creators.map(exportCreator);
    }

    getCreatorsJSON() {
      return this._creators.map((c) => {
        const creatorType = CREATOR_TYPES[c.creatorTypeID - 1];
        return c.fieldMode === 1
          ? { creatorType, name: c.lastName }
          : { creatorType, firstName: c.firstName, lastName: c.lastName };
      });
    }

    setCreators(creators) {
      this._creators = (creators || []).map((c) =>
        normalizeCreatorInput(c, creatorTypeIDByName),
      );
    }

    getCollections() {
      return [...this._collections];
    }

    setCollections(ids) {
      this._collections = Array.from(new Set(ids || []));
    }

    addToCollection(id) {
      if (!this._collections.includes(id)) this._collections.push(id);
    }

    inCollection(id) {
      return this._collections.includes(id);
    }

    addRelatedItem(item) {
      if (!item?.key || item.key === this.key) return false;
      if (item.libraryID !== this.libraryID) return false;
      if (this._related.includes(item.key)) return false;
      this._related.push(item.key);
      return true;
    }

    removeRelatedItem(item) {
      const before = this._related.length;
      this._related = this._related.filter((key) => key !== item?.key);
      return this._related.length !== before;
    }

    getDisplayTitle() {
      return this.getField("title");
    }

    async saveTx(saveOptions = {}) {
      const library = requireLibrary(this.libraryID);
      if (!library.editable) {
        throw new Error(
          `Cannot edit item in read-only library ${library.name}`,
        );
      }
      // Zotero refuses to save a person without any name.
      if (this._creators.some((c) => !c.lastName && !c.firstName)) {
        throw new Error("Creator names cannot be empty");
      }
      this.saveCalls++;
      this.saveOptions.push(saveOptions);
      this.version++;
      // As in Zotero: the entry is saved and synced, its date stays.
      if (!saveOptions.skipDateModifiedUpdate) {
        this.dateModified = new Date(
          Date.UTC(2026, 0, 1, 0, 0, this.version),
        ).toISOString();
      }
      if (!this.id) {
        this.id = state.nextItemID++;
        this.key = makeKey(this.id);
        state.items.set(this.id, this);
      }
      return this.id;
    }

    async eraseTx() {
      state.items.delete(this.id);
      return true;
    }
  }

  function createLibraryHandle({ name, editable = true, libraryType }) {
    const libraryID = state.nextLibraryID++;
    const library = {
      libraryID,
      id: libraryID,
      name:
        name ?? (libraryID === 1 ? "Meine Bibliothek" : `Gruppe ${libraryID}`),
      editable: editable !== false,
      filesEditable: editable !== false,
      libraryType: libraryType ?? (libraryID === 1 ? "user" : "group"),
    };
    state.libraries.set(libraryID, library);
    if (!state.defaultLibraryID) state.defaultLibraryID = libraryID;

    return {
      libraryID,
      get name() {
        return library.name;
      },
      library,
      Zotero,
      zotero: Zotero,
      items: state.items,
      errors: state.errors,
      debugLog: state.debugLog,
      setEditable(value) {
        library.editable = !!value;
        library.filesEditable = !!value;
      },
      /**
       * spec: { type, fields, creators, collections, extra, deleted, related }
       * creators: [{ creatorType, firstName, lastName } | { creatorType, name }]
       * related: fake items or keys (only stored on this item, like Zotero's
       * addRelatedItem)
       * mutual: fake items that list this item as related too, as MyZot
       * links a contribution and its parent
       * extra: string; or { parent: item } as shortcut for "parent-uri: <uri>",
       * or an array of items/strings for several lines.
       */
      addItem(spec = {}) {
        const item = new FakeItem(spec.type ?? "book", libraryID);
        item.id = state.nextItemID++;
        item.key = makeKey(item.id);
        for (const [field, value] of Object.entries(spec.fields || {})) {
          item.setField(field, value);
        }
        if (spec.extra !== undefined) {
          item.setField("extra", buildExtra(spec.extra));
        }
        item.setCreators(spec.creators || []);
        item.setCollections(spec.collections || []);
        for (const rel of spec.related || []) {
          const key = typeof rel === "string" ? rel : rel.key;
          if (key && !item._related.includes(key)) item._related.push(key);
        }
        for (const other of spec.mutual || []) {
          if (!item._related.includes(other.key)) item._related.push(other.key);
          if (!other._related.includes(item.key)) other._related.push(item.key);
        }
        item.deleted = !!spec.deleted;
        state.items.set(item.id, item);
        return item;
      },
      getItem(id) {
        return state.items.get(id) || null;
      },
      uriOf(item) {
        return Zotero.URI.getItemURI(item);
      },
      addLibrary(opts = {}) {
        return createLibraryHandle(opts);
      },
    };
  }

  function buildExtra(extra) {
    if (typeof extra === "string") return extra;
    const lines = Array.isArray(extra) ? extra : [extra];
    return lines
      .map((line) => {
        if (typeof line === "string") return line;
        if (line?.parent)
          return `parent-uri: ${Zotero.URI.getItemURI(line.parent)}`;
        if (line?.uri) return `parent-uri: ${line.uri}`;
        if (line?.key) return `parent-uri: ${Zotero.URI.getItemURI(line)}`;
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }

  function uriPrefix(libraryID) {
    const library = state.libraries.get(libraryID);
    return library?.libraryType === "group"
      ? `http://zotero.org/groups/${libraryID}`
      : `http://zotero.org/users/local/fake${libraryID}`;
  }

  function findByLibraryAndKey(libraryID, key) {
    for (const item of state.items.values()) {
      if (item.libraryID === libraryID && item.key === key) return item;
    }
    return false;
  }

  const Zotero = {
    Item: class extends FakeItem {
      constructor(typeName) {
        super(typeName ?? "book");
      }
    },
    Items: {
      async getAll(
        libraryID,
        onlyTopLevel = false,
        includeDeleted = false,
        asIDs = false,
      ) {
        void onlyTopLevel;
        const list = [...state.items.values()].filter(
          (item) =>
            item.libraryID === libraryID && (includeDeleted || !item.deleted),
        );
        return asIDs ? list.map((item) => item.id) : list;
      },
      get(ids) {
        if (Array.isArray(ids))
          return ids.map((id) => state.items.get(id)).filter(Boolean);
        return state.items.get(ids) || false;
      },
      async getAsync(ids) {
        return Zotero.Items.get(ids);
      },
      getByLibraryAndKey(libraryID, key) {
        return findByLibraryAndKey(libraryID, key);
      },
      async getByLibraryAndKeyAsync(libraryID, key) {
        return findByLibraryAndKey(libraryID, key);
      },
      async trashTx(ids) {
        for (const id of Array.isArray(ids) ? ids : [ids]) {
          const item = state.items.get(id);
          if (item) {
            item.deleted = true;
            item.version++;
          }
        }
      },
    },
    URI: {
      getItemURI(item) {
        if (!item?.key) return "";
        return `${uriPrefix(item.libraryID)}/items/${item.key}`;
      },
      async getURIItem(uri) {
        const match =
          /^http:\/\/zotero\.org\/(?:users\/local\/fake(\d+)|groups\/(\d+))\/items\/(\w+)$/.exec(
            String(uri || ""),
          );
        if (!match) return false;
        const libraryID = Number(match[1] ?? match[2]);
        return findByLibraryAndKey(libraryID, match[3]);
      },
    },
    ItemTypes: {
      getID(name) {
        if (typeof name === "number")
          return itemTypeNameByID.has(name) ? name : false;
        return itemTypeIDByName.get(name) ?? false;
      },
      getName(id) {
        return itemTypeNameByID.get(id) ?? "";
      },
      getLocalizedString(idOrName) {
        return typeof idOrName === "number"
          ? itemTypeNameByID.get(idOrName)
          : idOrName;
      },
    },
    ItemFields: {
      getID(name) {
        return typeof name === "number"
          ? name
          : (fieldIDByName.get(name) ?? false);
      },
      getName(id) {
        return fieldNameByID.get(id) ?? false;
      },
      isValidForType(fieldOrID, itemTypeID) {
        return isValidForType(fieldOrID, itemTypeID);
      },
      getLocalizedString(field) {
        return fieldName(field);
      },
    },
    CreatorTypes: {
      getID(name) {
        return creatorTypeIDByName.get(name) ?? false;
      },
      getName(id) {
        return CREATOR_TYPES[id - 1] ?? "";
      },
    },
    Libraries: {
      get userLibraryID() {
        return state.defaultLibraryID;
      },
      get(libraryID) {
        return state.libraries.get(libraryID) || false;
      },
      getAll() {
        return [...state.libraries.values()];
      },
    },
    Promise: {
      delay: async () => {},
    },
    logError(error) {
      state.errors.push(error);
    },
    debug(message) {
      state.debugLog.push(message);
    },
  };

  return createLibraryHandle(options);
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/** Profile relations matching the default MyZot rules. */
export function defaultRelations() {
  return [
    {
      childType: "bookSection",
      parentType: "book",
      lockedFields: [
        { parentField: "title", childField: "bookTitle" },
        { parentField: "shortTitle", childField: "shortTitle" },
        { parentField: "date", childField: "date" },
        { parentField: "edition", childField: "edition", required: false },
        { parentField: "place", childField: "place" },
      ],
      autoMatchParentTitleField: "bookTitle",
      deriveChildTitleFromParentShortTitle: false,
      creatorSeedMode: "authors-editors-to-editors",
      bibliographyBehavior: "no-parent-injection",
    },
    {
      childType: "encyclopediaArticle",
      parentType: "book",
      lockedFields: [
        { parentField: "title", childField: "encyclopediaTitle" },
        { parentField: "shortTitle", childField: "shortTitle" },
      ],
      autoMatchParentTitleField: "encyclopediaTitle",
      deriveChildTitleFromParentShortTitle: true,
      creatorSeedMode: "none",
      bibliographyBehavior: "add-parent-uncited",
    },
  ];
}

/**
 * Loads the real parentUriRules.ts with a fake profile.
 * Returns the module exports plus `setRelations(relations)`.
 */
export function createRuleModule(zotero, relations = defaultRelations()) {
  const profile = { parentUri: { relations } };
  const rules = loadModule(
    "src/modules/parentUriRules.ts",
    { Zotero: zotero },
    {
      "../config/profileStore": {
        getActiveProfileDefinition: () => profile,
        getActiveLabelConfig: () => ({ itemTypeLabels: {} }),
      },
      "../config/profileTypes": {},
    },
  );
  return Object.assign(Object.create(null), rules, {
    setRelations(next) {
      profile.parentUri.relations = next;
    },
  });
}

/** Loads buildChildCreators & co. from nativeBookSectionCommandPatch.ts. */
export function createCreatorModule(zotero, rules) {
  return loadModule(
    "src/modules/nativeBookSectionCommandPatch.ts",
    { Zotero: zotero },
    {
      "./parentUriRules": rules,
      "../utils/focusCreatorField": {
        focusAuthorFieldAfterItemSelection: () => {},
      },
    },
  );
}

/**
 * Loads reconcileTypes and reconcilePlan wired to the given fake library.
 * Returns { lib, Zotero, rules, creators, types, plan, imports }.
 * `imports` can be passed on to loadModule() for further reconcile modules,
 * e.g. loadModule("src/modules/reconcile/reconcileApply.ts", { Zotero }, imports).
 */
export function loadReconcileModules(options = {}) {
  const lib = options.lib ?? createFakeLibrary(options.library ?? {});
  const Zotero = lib.Zotero;
  const rules = createRuleModule(
    Zotero,
    options.relations ?? defaultRelations(),
  );
  const creators = createCreatorModule(Zotero, rules);
  const types = loadModule("src/modules/reconcile/reconcileTypes.ts", {
    Zotero,
  });
  const imports = {
    "../parentUriRules": rules,
    "../nativeBookSectionCommandPatch": creators,
    "./reconcileTypes": types,
  };
  const plan = loadModule(
    "src/modules/reconcile/reconcilePlan.ts",
    { Zotero, ...(options.globals || {}) },
    imports,
  );
  imports["./reconcilePlan"] = plan;
  return { lib, Zotero, rules, creators, types, plan, imports };
}
