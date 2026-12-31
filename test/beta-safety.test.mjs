import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { test } from "node:test";
import { setImmediate } from "node:timers";
import { fileURLToPath, URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { checkContributionCreation } from "./contribution-checks.mjs";

function readMessages(locale, file = "addon") {
  return new Map(
    readFileSync(
      new URL(`../addon/locale/${locale}/${file}.ftl`, import.meta.url),
      "utf8",
    )
      .split("\n")
      .map((line) => line.match(/^([a-z][\w-]*) = (.*)$/))
      .filter(Boolean)
      .map(([, key, value]) => [key, value]),
  );
}

const germanMessages = readMessages("de-DE");
const englishMessages = readMessages("en-US");

function getTestMessage(messages, key, options = {}) {
  const message = messages.get(key);
  if (!message) throw new Error(`Missing message: ${key}`);
  return message.replace(/\{\s*\$(\w+)\s*\}/g, (_, name) =>
    String(options.args?.[name] ?? `{ $${name} }`),
  );
}

function testGetString(key, options = {}) {
  return getTestMessage(germanMessages, key, options);
}

function loadModule(path, globals = {}, imports = {}) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const javascript = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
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
      if (name === "./missingParentWarning" && !(name in imports)) {
        return loadModule("src/modules/missingParentWarning.ts");
      }
      if (name === "./profileImportFeedback" && !(name in imports)) {
        return loadModule("src/modules/profileImportFeedback.ts");
      }
      if (name === "./caseGenreExtra" && !(name in imports)) {
        return loadModule("src/modules/caseGenreExtra.ts");
      }
      if (name === "./caseDecisionType" && !(name in imports)) {
        return { refreshCaseDecisionTypeRow: () => {} };
      }
      if (name === "./parentRelatedLink" && !(name in imports)) {
        return loadModule("src/modules/parentRelatedLink.ts", globals);
      }
      if (name === "./parentLinkMenu" && !(name in imports)) {
        return {
          registerParentLinkMenu() {},
          unregisterParentLinkMenu() {},
        };
      }
      if (
        path.endsWith("/childCreationMenu.ts") &&
        name === "../config/profileStore"
      ) {
        return { getActiveLabelConfig: () => globals.labels ?? {} };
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

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("plugin-manager description has translations and an English fallback", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../addon/manifest.json", import.meta.url), "utf8"),
  );
  assert.equal(manifest.default_locale, "en_US");
  const key = /^__MSG_(\w+)__$/.exec(manifest.description)?.[1];
  assert.ok(key, "Description must reference a WebExtension message");
  for (const locale of [manifest.default_locale, "de"]) {
    const messages = JSON.parse(
      readFileSync(
        new URL(`../addon/_locales/${locale}/messages.json`, import.meta.url),
        "utf8",
      ),
    );
    assert.ok(
      messages[key]?.message?.trim(),
      `Missing description for ${locale}`,
    );
  }
});

test("German and English UI messages have matching keys and parameters", () => {
  assert.deepEqual(
    [...germanMessages.keys()].sort(),
    [...englishMessages.keys()].sort(),
  );
  for (const [key, german] of germanMessages) {
    const english = englishMessages.get(key);
    assert.ok(english, `English message missing: ${key}`);
    const variables = (text) =>
      [...text.matchAll(/\{\s*\$(\w+)\s*\}/g)]
        .map((match) => match[1])
        .sort()
        .join(",");
    assert.equal(variables(german), variables(english), key);
  }
  assert.deepEqual(
    [...readMessages("de-DE", "preferences").keys()].sort(),
    [...readMessages("en-US", "preferences").keys()].sort(),
  );
  assert.equal(
    existsSync(new URL("../addon/locale/zh-CN/addon.ftl", import.meta.url)),
    false,
  );
});

test("bootstrap passes Zotero's Localization into the plugin sandbox", async () => {
  const source = readFileSync(
    new URL("../addon/bootstrap.js", import.meta.url),
    "utf8",
  )
    .replaceAll("__addonRef__", "zotrules")
    .replaceAll("__addonInstance__", "ZotRules");
  let scriptContext;
  const Localization = class {};
  const context = {
    Localization,
    Components: {
      classes: {
        "@mozilla.org/addons/addon-manager-startup;1": {
          getService: () => ({ registerChrome: () => ({}) }),
        },
      },
      interfaces: {},
    },
    Services: {
      io: { newURI: (uri) => uri },
      scriptloader: { loadSubScript: (_url, ctx) => (scriptContext = ctx) },
    },
    Zotero: { ZotRules: { hooks: { onStartup: async () => {} } } },
  };
  runInNewContext(source, context);
  await context.startup({ rootURI: "test-root/" });
  assert.equal(scriptContext.Localization, Localization);
});

test("Fluent helper initializes the resource and resolves dynamic messages", () => {
  let resourceNames;
  const addon = { data: {} };
  class Localization {
    constructor(resources, sync) {
      resourceNames = Array.from(resources);
      assert.equal(sync, true);
    }
    formatMessagesSync(requests) {
      return requests.map(({ id, args }) => ({
        value: getTestMessage(englishMessages, id.replace(/^zotrules-/, ""), {
          args,
        }),
        attributes: null,
      }));
    }
  }
  const locale = loadModule(
    "src/utils/locale.ts",
    { addon, Localization },
    { "../../package.json": { config: { addonRef: "zotrules" } } },
  );
  assert.throws(
    () => locale.getString("menu-reconcile"),
    /not been initialized/,
  );
  locale.initLocale();
  assert.deepEqual(resourceNames, ["zotrules-addon.ftl"]);
  assert.equal(locale.getString("menu-reconcile"), "Reconcile contributions");
  assert.equal(
    locale.getString("child-create", { args: { type: "Book" } }),
    "Create Book",
  );
  addon.data.locale.current.formatMessagesSync = () => [null];
  assert.throws(
    () => locale.getString("menu-reconcile"),
    /Missing localization message/,
  );
});

test("English profile validation does not fall back to German", () => {
  const translate = (key, options) =>
    getTestMessage(englishMessages, key, options);
  const validator = loadModule(
    "src/config/profileValidator.ts",
    {},
    {
      "../utils/locale": { getString: translate },
    },
  );
  assert.equal(
    validator.validateProfileObject(null).errors[0].message,
    "The profile file has an unexpected structure.",
  );
});

test("public guard allows only listed files and reads local patterns", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "myzot-public-guard-"));
  const script = fileURLToPath(
    new URL("../scripts/assert-public-files.mjs", import.meta.url),
  );
  const git = (...args) => execFileSync("git", args, { cwd, stdio: "pipe" });
  const guard = () =>
    spawnSync(process.execPath, [script], { cwd, encoding: "utf8" });
  const track = (...files) => {
    for (const file of files) {
      mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      writeFileSync(path.join(cwd, file), "content\n");
    }
    git("add", "--force", "--", ...files);
  };
  try {
    git("init", "--quiet");
    track(
      ".env.example",
      "addon/default.profile.json",
      "docs/README.md",
      "docs/bedienungsanleitung.md",
      "docs/eigenes-profil.md",
      "docs/juristisch-zitieren.md",
      "docs/profile-format-reference.md",
      "src/index.ts",
    );
    assert.equal(guard().status, 0);

    const forbidden = [
      ".env.production",
      "addon/x.profile.json",
      "styles/x.csl",
      "other style.CSL",
      "docs/notes.md",
      "docs/sub/plan.md",
    ];
    track(...forbidden);
    const result = guard();
    assert.equal(result.status, 1);
    for (const file of forbidden) {
      assert.ok(result.stderr.includes(file), file);
    }
    assert.ok(!result.stderr.includes(" - addon/default.profile.json "));
    assert.ok(!result.stderr.includes(" - docs/bedienungsanleitung.md "));

    git("rm", "--cached", "--quiet", "--", ...forbidden);
    // New files that are not ignored count too, so remove them.
    for (const file of forbidden) rmSync(path.join(cwd, file));
    assert.equal(guard().status, 0);
    writeFileSync(path.join(cwd, "untracked.profile.json"), "{}");
    assert.equal(guard().status, 1);
    writeFileSync(path.join(cwd, ".gitignore"), "untracked.profile.json\n");
    git("add", ".gitignore");
    assert.equal(guard().status, 0);

    // Further patterns only from the local, unversioned file.
    track("notes/internal-draft.txt", "assets/a/b/secret.bin");
    assert.equal(guard().status, 0);
    writeFileSync(
      path.join(cwd, ".git/info/private-guard-patterns"),
      "# local\n*internal*\nassets/**/secret.*\n",
    );
    const local = guard();
    assert.equal(local.status, 1);
    assert.ok(local.stderr.includes("notes/internal-draft.txt"));
    assert.ok(local.stderr.includes("assets/a/b/secret.bin"));
    assert.ok(!local.stderr.includes("src/index.ts"));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("profile validation rejects a non-object root and invalid opt-in", () => {
  const validator = loadModule("src/config/profileValidator.ts");
  for (const json of ["[]", "null", '"profile"']) {
    const result = validator.parseAndValidateProfileJSON(json);
    assert.equal(result.ok, false);
    assert.equal(result.validation.errors[0].code, "root-not-object");
  }
  assert.equal(
    validator.parseAndValidateProfileJSON('{"caseTitleAutoFill":"true"}').ok,
    false,
  );
  assert.equal(
    validator.parseAndValidateProfileJSON('{"caseTitleAutoFill":true}').ok,
    true,
  );
});

function createProfileStore(getPref, setPref, errors) {
  return loadModule(
    "src/config/profileStore.ts",
    { Zotero: { logError: (error) => errors.push(error) } },
    {
      "../utils/prefs": { getPref, setPref },
      "./profileLoader": {
        DEFAULT_PROFILE_ID: "default",
        normalizeProfileId: (value) =>
          typeof value === "string" ? value.trim() : null,
      },
      "./profileAdapter": {
        createEmptyLabelConfig: () => ({
          itemTypeLabels: {},
          fieldLabelsGlobal: {},
          fieldLabelsByItemType: {},
        }),
      },
      "./profileExport": {},
      "./profileValidator": {
        parseAndValidateProfileJSON: () => ({
          ok: true,
          profile: { profileId: "jura" },
          validation: { errors: [], warnings: [] },
        }),
      },
    },
  );
}

test("profile import reports a failed save instead of activating an old profile", async () => {
  const errors = [];
  const store = createProfileStore(
    () => "{}",
    () => {
      throw new Error("storage unavailable");
    },
    errors,
  );
  const result = await store.importProfileFromJSONText("{}");
  assert.equal(result.ok, false);
  assert.equal(result.profileId, "jura");
  assert.equal(result.errors.length, 1);
  assert.equal(store.getActiveProfileId(), "default");
  assert.equal(errors.length, 1);
});

test("profile import does not overwrite damaged stored profiles", async () => {
  for (const raw of [
    "{broken",
    " ",
    "[]",
    '{"other":null}',
    '{"other":{}," other ": {}}',
  ]) {
    const errors = [];
    let writes = 0;
    const store = createProfileStore(
      () => raw,
      () => writes++,
      errors,
    );
    const result = await store.importProfileFromJSONText("{}");
    assert.equal(result.ok, false);
    assert.equal(writes, 0);
    assert.equal(errors.length, 1);
  }
});

function createLiveProfileStore({ liveText, activeProfile = "jura" }) {
  const preferences = {
    devLiveProfilePath: "test.profile.json",
    activeProfile,
    customProfilesJSON: JSON.stringify({
      jura: { profileId: "jura", profileName: "Jura", itemTypes: {} },
    }),
  };
  const errors = [];
  const prefs = {
    getPref: (key) => preferences[key],
    setPref: (key, value) => (preferences[key] = value),
  };
  const validator = loadModule("src/config/profileValidator.ts");
  const adapter = loadModule("src/config/profileAdapter.ts");
  const zotero = {
    File: {
      getContentsAsync: async () => liveText.value,
      getContentsFromURLAsync: async (url) => {
        if (!url.endsWith("default.profile.json")) {
          throw new Error(`Unexpected profile URL: ${url}`);
        }
        return JSON.stringify({
          profileId: "default",
          profileName: "Zotero Standard",
          itemTypes: {},
        });
      },
    },
    debug() {},
    logError: (error) => errors.push(error),
  };
  const loader = loadModule(
    "src/config/profileLoader.ts",
    { Zotero: zotero, __env__: "development", rootURI: "test-root/" },
    {
      "../utils/prefs": prefs,
      "./profileAdapter": adapter,
      "./profileValidator": validator,
    },
  );
  const store = loadModule(
    "src/config/profileStore.ts",
    { Zotero: zotero },
    {
      "../utils/prefs": prefs,
      "./profileLoader": loader,
      "./profileAdapter": adapter,
      "./profileValidator": validator,
      "./profileExport": loadModule(
        "src/config/profileExport.ts",
        {},
        { "./profileAdapter": adapter },
      ),
    },
  );
  return { store, preferences, errors };
}

function createBundledProfileLoader(file) {
  return loadModule(
    "src/config/profileLoader.ts",
    {
      Zotero: { File: file },
      __env__: "production",
      rootURI: "jar:file:///extensions/myzot@franklohse.xpi!/",
    },
    {
      "../utils/prefs": { getPref: () => "" },
      "./profileAdapter": loadModule("src/config/profileAdapter.ts"),
      "./profileValidator": loadModule("src/config/profileValidator.ts"),
    },
  );
}

const bundledDefaultProfile = JSON.stringify({
  profileId: "default",
  itemTypes: {},
});

test("the bundled default profile loads from an installed XPI", async () => {
  const urls = [];
  const loader = createBundledProfileLoader({
    getResourceAsync: async (url) => {
      urls.push(url);
      return bundledDefaultProfile;
    },
    getContentsFromURLAsync: async () => {
      throw new Error("HTTP request rejected the jar URL");
    },
  });
  const result = await loader.loadProfileById("default");
  assert.equal(result.ok, true);
  assert.equal(result.profileId, "default");
  assert.deepEqual(urls, [
    "jar:file:///extensions/myzot@franklohse.xpi!/default.profile.json",
  ]);
});

test("the bundled default profile still loads without getResourceAsync", async () => {
  const loader = createBundledProfileLoader({
    getContentsFromURLAsync: async () => bundledDefaultProfile,
  });
  assert.equal((await loader.loadProfileById("default")).ok, true);
});

test("profile validation warns about damaged characters", () => {
  const { parseAndValidateProfileJSON } = loadModule(
    "src/config/profileValidator.ts",
  );
  const check = (label) =>
    parseAndValidateProfileJSON(
      JSON.stringify({ profileId: "jura", labels: [label, label] }),
    );

  const damaged = check("Zitierschl\uFFFDssel");
  assert.equal(damaged.ok, true);
  assert.equal(damaged.validation.warnings.length, 1);
  assert.equal(damaged.validation.warnings[0].code, "damaged-characters");
  assert.match(
    damaged.validation.warnings[0].message,
    /Beschädigte Zeichen .*: 2/,
  );
  assert.equal(check("Zitierschlüssel").validation.warnings.length, 0);
});

test("live profile remains selectable alongside imported and neutral profiles", async () => {
  const liveText = {
    value: JSON.stringify({
      profileId: "test",
      profileName: "Test",
      caseTitleAutoFill: true,
      itemTypes: {},
    }),
  };
  const { store, preferences, errors } = createLiveProfileStore({ liveText });
  await store.initializeLabelProfileStore();
  assert.equal(store.getActiveProfileId(), "jura");
  assert.equal(
    store
      .listAvailableProfiles()
      .map((profile) => `${profile.profileId}:${profile.profileName}`)
      .join(","),
    "default:Zotero Standard,jura:Jura,test:Test (Live)",
  );

  assert.equal((await store.setActiveProfileWithResult("default")).ok, true);
  assert.equal(store.getActiveProfileDefinition().caseTitleAutoFill, undefined);
  assert.equal((await store.setActiveProfileWithResult("test")).ok, true);
  assert.equal(store.getActiveProfileDefinition().caseTitleAutoFill, true);
  liveText.value = JSON.stringify({
    profileId: "test",
    profileName: "Test",
    caseTitleAutoFill: false,
    itemTypes: {},
  });
  assert.equal(await store.refreshDevLiveProfile(), true);
  assert.equal(await store.reloadActiveProfile(), true);
  assert.equal(store.getActiveProfileDefinition().caseTitleAutoFill, false);

  const imported = await store.importProfileFromJSONText(
    JSON.stringify({
      profileId: "test",
      profileName: "Test-Kopie",
      caseTitleAutoFill: true,
      itemTypes: {},
    }),
  );
  assert.equal(imported.ok, true);
  assert.equal(store.getActiveProfileDefinition().caseTitleAutoFill, true);
  assert.equal(await store.reloadActiveProfile(), true);
  assert.equal(store.getActiveProfileDefinition().caseTitleAutoFill, true);
  assert.equal(
    store
      .listAvailableProfiles()
      .find((profile) => profile.profileId === "test").profileName,
    "Test-Kopie",
  );
  assert.equal(preferences.activeProfile, "test");
  assert.equal(errors.length, 0);
});

test("a live profile cannot replace the neutral default profile", async () => {
  const liveText = {
    value: JSON.stringify({
      profileId: "default",
      caseTitleAutoFill: true,
      itemTypes: {},
    }),
  };
  const { store, errors } = createLiveProfileStore({
    liveText,
    activeProfile: "default",
  });
  await store.initializeLabelProfileStore();
  assert.equal(store.getActiveProfileId(), "default");
  assert.equal(store.getActiveProfileDefinition().caseTitleAutoFill, undefined);
  assert.equal(errors.length, 1);
});

test("live file changes only reload the active live profile", async () => {
  let activeProfile = "jura";
  let modified = 1;
  let poll;
  let refreshes = 0;
  let reloads = 0;
  let effects = 0;
  const overrides = loadModule(
    "src/modules/devLiveOverrides.ts",
    {
      __env__: "development",
      Zotero: {
        File: {
          pathToFile: () => ({
            exists: () => true,
            lastModifiedTime: modified,
          }),
        },
        debug() {},
        logError(error) {
          throw error;
        },
      },
      setInterval(callback) {
        poll = callback;
        return 1;
      },
      clearInterval() {},
    },
    {
      "../config/profileStore": {
        getActiveProfileId: () => activeProfile,
        getDevLiveProfileId: () => "test",
        refreshDevLiveProfile: async () => {
          refreshes++;
          return true;
        },
        reloadActiveProfile: async () => {
          reloads++;
          return true;
        },
      },
      "../utils/prefs": {
        getPref: (key) =>
          key === "devLiveProfilePath" ? "test.profile.json" : "",
      },
      "./profileEffects": { refreshProfileEffects: () => effects++ },
      "./reconcile/reconcileHint": {
        offerReconcileAfterProfileChange: async () => {},
      },
    },
  );
  await overrides.startDevLiveOverrides();
  assert.equal(refreshes, 1);
  assert.equal(reloads, 0);

  activeProfile = "test";
  modified++;
  poll();
  await tick();
  assert.equal(refreshes, 2);
  assert.equal(reloads, 1);
  assert.equal(effects, 1);
  overrides.stopDevLiveOverrides();
});

test("parent-child defaults only apply to explicitly configured relations", () => {
  let profile = { itemTypes: {} };
  const ids = { book: 1, bookSection: 2, encyclopediaArticle: 3 };
  const rules = loadModule(
    "src/modules/parentUriRules.ts",
    { Zotero: { ItemTypes: { getID: (name) => ids[name] } } },
    {
      "../config/profileStore": {
        getActiveProfileDefinition: () => profile,
        getActiveLabelConfig: () => ({}),
      },
    },
  );
  assert.equal(rules.getRelationRuleByTypes("bookSection", "book"), null);

  profile = {
    parentUri: {
      relations: [{ childType: "bookSection", parentType: "book" }],
    },
  };
  const rule = rules.getRelationRuleByTypes("bookSection", "book");
  assert.equal(rule.childTypeName, "bookSection");
  assert.ok(
    rule.mirroredFields.some((field) => field.childField === "bookTitle"),
  );
  assert.equal(
    rules.getRelationRuleByTypes("encyclopediaArticle", "book"),
    null,
  );
});

test("case title generation requires opt-in and stops after deactivation", async () => {
  let profile = {};
  let observer;
  let nextTimer = 0;
  const timers = new Map();
  const win = {
    setTimeout(callback) {
      timers.set(++nextTimer, callback);
      return nextTimer;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  };
  const values = {
    title: "Original",
    court: "BGH",
    dateDecided: "2009-03-26",
    extra: "Genre: Urteil",
  };
  let saves = 0;
  const item = {
    id: 1,
    itemTypeID: 1,
    getField: (key) => values[key] || "",
    setField: (key, value) => (values[key] = value),
    saveTx: async () => saves++,
  };
  const zotero = {
    ItemTypes: { getID: () => 1 },
    Items: { getAsync: async () => item },
    Date: { multipartToSQL: () => "2009-03-26" },
    Notifier: {
      registerObserver(value) {
        observer = value;
        return "observer";
      },
      unregisterObserver() {},
    },
    getMainWindow: () => win,
    debug() {},
    logError(error) {
      throw error;
    },
  };
  const module = loadModule(
    "src/modules/caseTitleAutoFill.ts",
    { Zotero: zotero, addon: { data: { alive: true } } },
    { "../config/profileStore": { getActiveProfileDefinition: () => profile } },
  );
  module.registerCaseTitleAutoFill();
  observer.notify("modify", "item", [1], {});
  assert.equal(timers.size, 0);
  assert.equal(values.title, "Original");

  profile = { caseTitleAutoFill: true };
  observer.notify("modify", "item", [1], {});
  const first = [...timers.entries()][0];
  timers.delete(first[0]);
  first[1]();
  await tick();
  assert.equal(values.title, "BGH Urteil v. 26.3.2009");
  assert.equal(saves, 1);

  observer.notify("modify", "item", [1], {});
  const pending = [...timers.entries()][0];
  timers.delete(pending[0]);
  profile = {};
  values.title = "Manuell";
  pending[1]();
  await tick();
  assert.equal(values.title, "Manuell");
  assert.equal(saves, 1);

  profile = { caseTitleAutoFill: true };
  let finishLoad;
  zotero.Items.getAsync = () =>
    new Promise((resolve) => (finishLoad = resolve));
  observer.notify("modify", "item", [1], {});
  const second = [...timers.entries()][0];
  timers.delete(second[0]);
  second[1]();
  await tick();
  module.unregisterCaseTitleAutoFill();
  values.title = "Manuell";
  finishLoad(item);
  await tick();
  assert.equal(values.title, "Manuell");
  assert.equal(saves, 1);
});

test("case display patch respects profile and preserves later wrappers", () => {
  let profile = {};
  function Item() {}
  const original = function () {
    return "Native title";
  };
  Item.prototype.getDisplayTitle = original;
  const zotero = { Item, ItemTypes: { getID: () => 1 } };
  const module = loadModule(
    "src/modules/caseTitleAutoFill.ts",
    { Zotero: zotero },
    { "../config/profileStore": { getActiveProfileDefinition: () => profile } },
  );
  const item = new Item();
  item.itemTypeID = 1;
  item.getField = (field) => (field === "title" ? "Case title" : "");

  module.installCaseDisplayTitlePatch();
  assert.equal(item.getDisplayTitle(), "Native title");
  profile = { caseTitleAutoFill: true };
  assert.equal(item.getDisplayTitle(), "Case title");
  module.uninstallCaseDisplayTitlePatch();
  assert.equal(Item.prototype.getDisplayTitle, original);

  module.installCaseDisplayTitlePatch();
  const ownWrapper = Item.prototype.getDisplayTitle;
  const foreignWrapper = function (...args) {
    return ownWrapper.apply(this, args);
  };
  Item.prototype.getDisplayTitle = foreignWrapper;
  module.uninstallCaseDisplayTitlePatch();
  assert.equal(Item.prototype.getDisplayTitle, foreignWrapper);
  assert.equal(item.getDisplayTitle(), "Native title");
});

test("bibliography patches restore originals without removing another wrapper", async () => {
  let relations = [{ childTypeName: "bookSection", parentTypeName: "book" }];
  let profileRevision = 0;
  function Session() {}
  function Bibliography() {
    this.uncitedItemIDs = new Set(["manual"]);
  }
  const originalUpdate = async (...args) => args.join(",");
  const originalEdit = async () => "original editor";
  const originalBibliography = function () {
    return [...this.uncitedItemIDs].sort().join(",");
  };
  Session.prototype._updateDocument = originalUpdate;
  Session.prototype.editBibliography = originalEdit;
  Bibliography.prototype.getCiteprocBibliography = originalBibliography;
  const zotero = {
    Integration: {
      Session,
      Bibliography,
      currentSession: {
        _dynamicParentUncitedItemIDs: new Set(["parent"]),
        _dynamicParentUncitedProfileRevision: 0,
      },
    },
    debug() {},
    logError(error) {
      throw error;
    },
  };
  const patch = loadModule(
    "src/modules/parentUriBibliographyPatch.ts",
    { Zotero: zotero },
    {
      "./parentUriRules": {
        getConfiguredRelations: () => relations,
        getBibliographyBehaviorForChildItem: () => null,
      },
      "../config/profileStore": {
        getActiveLabelConfig: () => ({}),
        getActiveProfileRevision: () => profileRevision,
      },
    },
  );
  assert.equal(patch.installParentUriBibliographyPatch(), true);
  const bibliography = new Bibliography();
  assert.equal(bibliography.getCiteprocBibliography(), "manual,parent");
  assert.equal([...bibliography.uncitedItemIDs].join(","), "manual");
  profileRevision++;
  assert.equal(bibliography.getCiteprocBibliography(), "manual");
  relations = [];
  assert.equal(bibliography.getCiteprocBibliography(), "manual");
  patch.uninstallParentUriBibliographyPatch();
  assert.equal(Session.prototype._updateDocument, originalUpdate);
  assert.equal(Session.prototype.editBibliography, originalEdit);
  assert.equal(
    Bibliography.prototype.getCiteprocBibliography,
    originalBibliography,
  );

  relations = [{}];
  assert.equal(patch.installParentUriBibliographyPatch(), true);
  const ownWrapper = Session.prototype._updateDocument;
  const foreignWrapper = function (...args) {
    return ownWrapper.apply(this, args);
  };
  Session.prototype._updateDocument = foreignWrapper;
  patch.uninstallParentUriBibliographyPatch();
  assert.equal(Session.prototype._updateDocument, foreignWrapper);
  assert.equal(await foreignWrapper.call({}, "a", "b", "c"), "a,b,c");
  assert.equal(patch.installParentUriBibliographyPatch(), true);
  patch.uninstallParentUriBibliographyPatch();
  assert.equal(Session.prototype._updateDocument, foreignWrapper);
});

test("an in-flight bibliography update stops applying the patch when disabled", async () => {
  let finishResolution;
  let updateArguments;
  let profileRevision = 0;
  function Session() {}
  function Bibliography() {}
  Session.prototype._updateDocument = async (...args) => {
    updateArguments = args;
  };
  Session.prototype.editBibliography = async () => {};
  Bibliography.prototype.getCiteprocBibliography = () => {};
  const child = {
    getField: () => "parent-uri: https://example.test/items/ABC",
  };
  const zotero = {
    Integration: { Session, Bibliography },
    Items: { get: () => child },
    debug() {},
    logError(error) {
      throw error;
    },
  };
  const patch = loadModule(
    "src/modules/parentUriBibliographyPatch.ts",
    { Zotero: zotero },
    {
      "./parentUriRules": {
        getConfiguredRelations: () => [{}],
        getBibliographyBehaviorForChildItem: () => "add-parent-uncited",
      },
      "../config/profileStore": {
        getActiveLabelConfig: () => ({}),
        getActiveProfileRevision: () => profileRevision,
      },
    },
  );
  const session = new Session();
  session.bibliography = { uncitedItemIDs: new Set() };
  session.citationsByIndex = { 0: { citationItems: [{ id: 1 }] } };
  session.citationsByItemID = {};
  session.uriMap = {
    getZoteroItemForURIs: () =>
      new Promise((resolve) => (finishResolution = resolve)),
  };
  patch.installParentUriBibliographyPatch();
  const update = session._updateDocument(false, false, false);
  await tick();
  patch.uninstallParentUriBibliographyPatch();
  finishResolution([{ id: 2 }]);
  await update;
  assert.deepEqual(updateArguments, [false, false, false]);
  assert.equal(session._dynamicParentUncitedItemIDs.size, 0);
  assert.equal(session.bibliographyHasChanged, undefined);

  patch.installParentUriBibliographyPatch();
  updateArguments = undefined;
  const updatedAfterProfileChange = session._updateDocument(
    false,
    false,
    false,
  );
  await tick();
  profileRevision++;
  finishResolution([{ id: 2 }]);
  await updatedAfterProfileChange;
  assert.deepEqual(updateArguments, [false, false, false]);
  assert.equal(session._dynamicParentUncitedItemIDs.size, 0);
  patch.uninstallParentUriBibliographyPatch();
});

test("a profile switch during bibliography editor preparation uses the original editor", async () => {
  let profileRevision = 0;
  let finishUpdate;
  function Session() {}
  function Bibliography() {}
  Session.prototype._updateDocument = async () => {};
  Session.prototype.editBibliography = async () => "original editor";
  Bibliography.prototype.getCiteprocBibliography = () => {};
  const patch = loadModule(
    "src/modules/parentUriBibliographyPatch.ts",
    {
      Zotero: {
        Integration: { Session, Bibliography },
        debug() {},
        logError(error) {
          throw error;
        },
      },
    },
    {
      "./parentUriRules": { getConfiguredRelations: () => [{}] },
      "../config/profileStore": {
        getActiveLabelConfig: () => ({}),
        getActiveProfileRevision: () => profileRevision,
      },
    },
  );
  const session = new Session();
  session.citationsByIndex = { 0: {} };
  session._updateCitations = () =>
    new Promise((resolve) => (finishUpdate = resolve));
  patch.installParentUriBibliographyPatch();
  const edit = session.editBibliography({});
  profileRevision++;
  finishUpdate();
  assert.equal(await edit, "original editor");
  patch.uninstallParentUriBibliographyPatch();
});

test("switching to an unconfigured item type restores Zotero's field layout", () => {
  let config = {
    fieldLayoutByItemType: { case: { order: ["court"] } },
    fieldLabelsByItemType: { case: { court: "Gericht" } },
    fieldLabelsGlobal: {},
  };
  const attributes = (initial = {}) => {
    const values = { ...initial };
    return {
      getAttribute: (name) => values[name] || null,
      setAttribute: (name, value) => (values[name] = value),
      hasAttribute: (name) => name in values,
      removeAttribute: (name) => delete values[name],
    };
  };
  const creatorRow = { style: { display: "none" } };
  const creatorLabel = { ...attributes(), textContent: "Autor" };
  const creatorWrapper = {
    ...attributes({ fieldname: "creator-0-typeID", typeid: "1" }),
    closest: () => creatorRow,
    querySelector: () => creatorLabel,
  };
  const item = {
    itemTypeID: 1,
    getField: (key) => (key === "court" ? "Gericht" : ""),
    getUsedFields: () => ["court"],
    getCreators: () => [],
  };
  const infoBox = {
    item,
    _fieldOrder: ["title"],
    _hiddenFields: ["date"],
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
  const root = {};
  const doc = {
    documentElement: root,
    activeElement: {},
    querySelector: (selector) => {
      if (selector === "#zotero-editpane-info-box") return infoBox;
      if (selector === "#item-pane") return root;
      return null;
    },
    querySelectorAll: (selector) =>
      selector === "#zotero-editpane-info-box .meta-label[fieldname]"
        ? [creatorWrapper]
        : [],
    addEventListener() {},
    removeEventListener() {},
  };
  const win = {
    document: doc,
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
  const overlay = loadModule(
    "src/labels/labelOverlay.ts",
    {
      Zotero: {
        ItemFields: {
          getItemTypeFields: () => ["court", "title"],
          getID: (key) => ({ court: 1, title: 2 })[key] || false,
          isValidForType: () => true,
        },
        CreatorTypes: { getName: () => "author" },
      },
    },
    {
      "./labelResolver": {
        getItemTypeName: () => "case",
        getFieldName: (key) => key,
        resolveCreatorTypeLabel: ({ fallbackLabel }) => ({
          effectiveLabel: fallbackLabel,
        }),
      },
      "../config/profileStore": { getActiveLabelConfig: () => config },
      "../modules/parentUriRules": {},
      "../utils/prefs": { getPref: () => true },
    },
  );

  overlay.registerLabelOverlayForWindow(win);
  callbacks.shift()();
  assert.deepEqual(Array.from(infoBox._fieldOrder), ["court"]);
  assert.deepEqual(Array.from(infoBox._hiddenFields), ["title"]);
  // Creator rows of decisions stay visible; a row hidden by an older version is shown again.
  assert.equal(creatorRow.style.display, "");

  config = { fieldLabelsByItemType: {}, fieldLabelsGlobal: {} };
  overlay.scheduleLabelOverlayRefresh(win);
  callbacks.shift()();
  assert.deepEqual(Array.from(infoBox._fieldOrder), []);
  assert.deepEqual(Array.from(infoBox._hiddenFields), []);
  assert.equal(creatorRow.style.display, "");

  infoBox._fieldOrder = ["court"];
  infoBox._hiddenFields = ["title"];
  infoBox._renderInternal();
  assert.deepEqual(Array.from(infoBox._fieldOrder), []);
  assert.deepEqual(Array.from(infoBox._hiddenFields), []);
  infoBox._fieldOrder = ["court"];
  infoBox._hiddenFields = ["title"];
  overlay.unregisterLabelOverlayForWindow(win);
  assert.deepEqual(Array.from(infoBox._fieldOrder), []);
  assert.deepEqual(Array.from(infoBox._hiddenFields), []);
});

test("disabling the label overlay restores layout and refreshes the item box", () => {
  const nativeItemTypeLabel = () => "Buchteil";
  const nativeFieldLabel = () => "Titel";
  let refreshed = 0;
  const infoBox = {
    item: { itemTypeID: 1 },
    _fieldOrder: ["court"],
    _hiddenFields: ["title"],
    _renderInternal() {},
    _forceRenderAll() {
      refreshed++;
      assert.deepEqual(Array.from(this._fieldOrder), []);
      assert.deepEqual(Array.from(this._hiddenFields), []);
      assert.equal(zotero.ItemTypes.getLocalizedString(), "Buchteil");
      assert.equal(zotero.ItemFields.getLocalizedString(), "Titel");
    },
  };
  const root = {};
  const win = {
    document: {
      querySelector: (selector) =>
        selector === "#zotero-editpane-info-box" ? infoBox : root,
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
    ItemFields: { getLocalizedString: nativeFieldLabel },
    Notifier: {
      registerObserver: () => "observer",
      unregisterObserver() {},
    },
  };
  const overlay = loadModule(
    "src/labels/labelOverlay.ts",
    { Zotero: zotero },
    {
      "./labelResolver": {},
      "../config/profileStore": {},
      "../modules/parentUriRules": {},
      "../utils/prefs": {},
    },
  );
  overlay.installLabelOverlay();
  infoBox._fieldOrder = ["court"];
  infoBox._hiddenFields = ["title"];
  overlay.uninstallLabelOverlay();
  assert.equal(refreshed, 1);
});

test("native profile menu displays profiles and activates the selected profile", async () => {
  let activeProfile = "jura";
  let activationSucceeds = true;
  let activationThrows = false;
  const activations = [];
  const alerts = [];
  const loggedErrors = [];
  let refreshes = 0;
  let menuRebuilds = 0;
  const profiles = [
    { profileId: "default", profileName: "Zotero Standard" },
    { profileId: "jura", profileName: "Jura" },
    { profileId: "live", profileName: "Test (Live)" },
  ];
  const events = new Map();
  const entries = [];
  const popup = {
    set textContent(_value) {
      menuRebuilds++;
      entries.length = 0;
    },
    querySelectorAll: () =>
      entries.map((entry) => ({
        getAttribute: (name) => entry[name],
      })),
  };
  const menu = {
    disabled: true,
    value: "",
    querySelector: () => popup,
    appendItem: (label, value) => entries.push({ label, value }),
    addEventListener: (type, handler) => events.set(type, handler),
  };
  const checkbox = { dataset: {}, addEventListener() {} };
  const button = { addEventListener() {} };
  const elements = {
    "compact-layout": checkbox,
    "parent-grouping": checkbox,
    "parent-category-sorting": checkbox,
    "profile-list": menu,
    "profile-import": button,
    "profile-export": button,
  };
  const win = {
    document: {
      querySelector: (selector) =>
        elements[selector.replace("#zotero-prefpane-test-", "")],
    },
  };
  const preferences = loadModule(
    "src/modules/preferenceScript.ts",
    {
      Services: { prompt: { alert: (...args) => alerts.push(args) } },
      Zotero: { logError: (error) => loggedErrors.push(error) },
    },
    {
      "../../package.json": { config: { addonRef: "test" } },
      "../labels/labelOverlay": {},
      "../config/profileStore": {
        getActiveProfileId: () => activeProfile,
        listAvailableProfiles: () => profiles,
        setActiveProfileWithResult: async (id) => {
          activations.push(id);
          if (activationThrows) {
            throw new Error("disk full");
          }
          if (!activationSucceeds) {
            return { ok: false, errors: ["failed"] };
          }
          activeProfile = id;
          return { ok: true, warnings: [] };
        },
      },
      "./itemListGrouping": {},
      "./profileEffects": { refreshProfileEffects: () => refreshes++ },
      "./reconcile/reconcileHint": {
        offerReconcileAfterProfileChange: async () => {},
      },
    },
  );
  await preferences.registerPrefsScripts(win);
  assert.deepEqual(entries, [
    { label: "Zotero Standard", value: "default" },
    { label: "Jura", value: "jura" },
    { label: "Test (Live)", value: "live" },
  ]);
  assert.equal(menu.value, "jura");
  assert.equal(menu.disabled, false);
  assert.equal(menuRebuilds, 1);

  menu.value = "live";
  events.get("command")();
  await tick();
  assert.equal(activeProfile, "live");
  assert.equal(menu.value, "live");
  assert.deepEqual(activations, ["live"]);
  assert.equal(refreshes, 1);
  assert.equal(menuRebuilds, 1);

  activationSucceeds = false;
  menu.value = "default";
  events.get("command")();
  await tick();
  assert.equal(menu.value, "live");
  assert.equal(alerts.length, 1);
  assert.match(alerts[0][2], /Test \(Live\).*bleibt aktiv/);
  assert.equal(refreshes, 1);
  assert.equal(menuRebuilds, 1);

  activationSucceeds = true;
  activationThrows = true;
  menu.value = "default";
  events.get("command")();
  await tick();
  assert.equal(activeProfile, "live");
  assert.equal(menu.value, "live");
  assert.equal(alerts.length, 2);
  assert.match(alerts[1][2], /disk full/);
  assert.match(alerts[1][2], /Test \(Live\).*bleibt aktiv/);
  assert.equal(loggedErrors.length, 1);
  assert.equal(refreshes, 1);
  activationThrows = false;

  profiles.push({ profileId: "other", profileName: "Other" });
  await preferences.registerPrefsScripts(win);
  assert.deepEqual(entries[3], { label: "Other", value: "other" });
  assert.equal(menu.value, "live");
  assert.equal(menuRebuilds, 2);

  activeProfile = "missing";
  await preferences.registerPrefsScripts(win);
  assert.deepEqual(entries[4], { label: "missing", value: "missing" });
  assert.equal(menu.value, "missing");
  assert.equal(menuRebuilds, 3);
});

test("autocomplete removes observers and restores the previous field setting", () => {
  let factory;
  const registrar = {
    isCIDRegistered: () => !!factory,
    registerFactory(_id, _name, _contract, value) {
      factory = value;
    },
    unregisterFactory() {
      factory = null;
    },
  };
  const components = {
    ID: (id) => id,
    manager: { QueryInterface: () => registrar },
    interfaces: {},
  };
  const originalDetection = () => false;
  const zotero = {
    ItemFields: { isAutocompleteField: originalDetection },
    logError(error) {
      throw error;
    },
  };
  const attributes = new Map([
    ["fieldname", "court"],
    ["autocomplete", '{"search":"native"}'],
  ]);
  let renders = 0;
  const field = {
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
    set autocomplete(value) {
      attributes.set("autocomplete", JSON.stringify(value));
    },
    render() {
      renders++;
    },
  };
  let observer;
  const infoBox = {
    item: { libraryID: 1 },
    contains: (element) => element === field,
    querySelectorAll: () => [field],
  };
  const win = {
    document: { querySelector: () => infoBox },
    MutationObserver: class {
      constructor(callback) {
        this.callback = callback;
        observer = this;
      }
      observe() {}
      disconnect() {
        this.disconnected = true;
      }
    },
  };
  const autocomplete = loadModule("src/modules/fieldAutoCompletePatch.ts", {
    Zotero: zotero,
    Components: components,
    ChromeUtils: { generateQI: () => () => {} },
  });
  autocomplete.installFieldAutoCompletePatch();
  autocomplete.registerAutoCompleteForWindow(win);
  assert.equal(
    JSON.parse(attributes.get("autocomplete")).search,
    "zot-rules-fields",
  );
  observer.callback();
  assert.equal(renders, 1);

  let retry;
  let cancelled = false;
  let queries = 0;
  const waitingWindow = {
    document: {
      querySelector() {
        queries++;
        return null;
      },
    },
    setTimeout(callback) {
      retry = callback;
      return 1;
    },
    clearTimeout() {
      cancelled = true;
    },
  };
  autocomplete.registerAutoCompleteForWindow(waitingWindow);
  autocomplete.unregisterAutoCompleteForWindow(waitingWindow);
  retry();
  assert.equal(cancelled, true);
  assert.equal(queries, 1);

  autocomplete.uninstallFieldAutoCompletePatch();
  assert.equal(observer.disconnected, true);
  assert.equal(attributes.get("autocomplete"), '{"search":"native"}');
  assert.equal(zotero.ItemFields.isAutocompleteField, originalDetection);
  assert.equal(factory, null);
});

test("filling a parent field while creating a child updates existing children", async () => {
  const errors = [];
  let observer;
  let menuCommand;
  const relation = {
    childTypeName: "encyclopediaArticle",
    parentTypeName: "book",
  };
  const mapping = { parentField: "shortTitle", childField: "shortTitle" };
  const items = new Map();
  const parentURI = "http://zotero.org/users/1/items/PARENT";

  class Item {
    constructor(itemType, id) {
      this.itemType = itemType;
      this.id = id;
      this.libraryID = 1;
      this.fields = {};
    }
    getField(name) {
      return this.fields[name] || "";
    }
    setField(name, value) {
      this.fields[name] = value;
    }
    getCollections() {
      return [];
    }
    setCollections() {}
    setCreators() {}
    setType() {}
    async saveTx(options = {}) {
      if (!this.id) this.id = 3;
      items.set(this.id, this);
      observer.notify("modify", "item", [this.id], {
        [this.id]: options.notifierData,
      });
    }
  }

  const parent = new Item("book", 1);
  parent.setField("title", "Parent");
  const existingChild = new Item("encyclopediaArticle", 2);
  existingChild.setField("extra", `parent-uri: ${parentURI}`);
  items.set(parent.id, parent);
  items.set(existingChild.id, existingChild);
  const rules = {
    getConfiguredRelations: () => [relation],
    getRelationRuleByTypes: () => ({ mirroredFields: [mapping] }),
    getRelationRuleForChildItem: () => ({ mirroredFields: [mapping] }),
    isRelationConfigured: () => true,
    isSupportedChildItem: (item) => item.itemType === "encyclopediaArticle",
    applyMirroredParentFields(parentItem, childItem) {
      const value = parentItem.getField("shortTitle");
      if (childItem.getField("shortTitle") === value) return [];
      childItem.setField("shortTitle", value);
      return ["shortTitle"];
    },
  };
  const zotero = {
    Item,
    ItemFields: { getID: () => 1, getLocalizedString: () => "Kurztitel" },
    ItemTypes: { getID: () => 1 },
    Libraries: { getAll: () => [{ libraryID: 1, libraryType: "user" }] },
    Items: {
      getAll: async () => [...items.values()],
      getAsync: async (id) => items.get(id),
    },
    URI: {
      getItemURI: () => parentURI,
      getURIItem: async (uri) => (uri === parentURI ? parent : null),
    },
    Notifier: {
      registerObserver(value) {
        observer = value;
        return "observer";
      },
      unregisterObserver() {},
    },
    MenuManager: {
      registerMenu(options) {
        menuCommand = options.menus[0].onCommand;
        return options.menuID;
      },
      unregisterMenu() {},
    },
    getMainWindow: () => ({ ZoteroPane: { getSelectedItems: () => [parent] } }),
    debug() {},
    logError: (error) => errors.push(error),
  };
  const addon = { data: { alive: true, config: { addonID: "test" } } };
  const sync = loadModule(
    "src/modules/parentUriChildSync.ts",
    { Zotero: zotero, addon },
    {
      "./parentUriRules": rules,
      "../config/profileStore": { getActiveProfileRevision: () => 0 },
    },
  );
  const menu = loadModule(
    "src/modules/childCreationMenu.ts",
    {
      Zotero: zotero,
      addon,
      ztoolkit: { getGlobal: () => ({ getSelectedItems: () => [parent] }) },
      Services: {
        prompt: {
          prompt(_win, _title, _text, input) {
            input.value = "Parent short title";
            return true;
          },
        },
      },
    },
    {
      "./parentUriRules": rules,
      "./nativeBookSectionCommandPatch": { buildChildCreators: () => [] },
      "../utils/focusCreatorField": {},
    },
  );
  sync.registerParentUriChildSync();
  await tick();
  menu.registerChildCreationMenu();
  menuCommand();
  await tick();
  await tick();
  assert.equal(parent.getField("shortTitle"), "Parent short title");
  assert.equal(items.get(3)?.getField("shortTitle"), "Parent short title");
  assert.equal(existingChild.getField("shortTitle"), "Parent short title");
  assert.equal(errors.length, 0);
  sync.unregisterParentUriChildSync();
});

test("registering parent-child sync does not scan or change existing items", async () => {
  let scans = 0;
  const zotero = {
    Libraries: {
      getAll() {
        scans++;
        return [];
      },
    },
    Notifier: {
      registerObserver: () => "observer",
      unregisterObserver() {},
    },
    debug() {},
    logError(error) {
      throw error;
    },
  };
  const sync = loadModule(
    "src/modules/parentUriChildSync.ts",
    { Zotero: zotero, addon: { data: { alive: true } } },
    {
      "./parentUriRules": { getConfiguredRelations: () => [{}] },
      "../config/profileStore": { getActiveProfileRevision: () => 0 },
    },
  );
  sync.registerParentUriChildSync();
  await tick();
  sync.unregisterParentUriChildSync();
  assert.equal(scans, 0);
});

test("disabling parent-child sync cancels a pending event scan", async () => {
  let finishScan;
  let observer;
  let inspections = 0;
  const errors = [];
  const item = { id: 1, libraryID: 1 };
  const zotero = {
    Items: {
      getAll: () => new Promise((resolve) => (finishScan = resolve)),
      getAsync: async () => item,
    },
    Notifier: {
      registerObserver(value) {
        observer = value;
        return "observer";
      },
      unregisterObserver() {},
    },
    debug() {},
    logError: (error) => errors.push(error),
  };
  const sync = loadModule(
    "src/modules/parentUriChildSync.ts",
    { Zotero: zotero, addon: { data: { alive: true } } },
    {
      "./parentUriRules": {
        getConfiguredRelations: () => [{}],
        isSupportedChildItem() {
          inspections++;
          return true;
        },
      },
      "../config/profileStore": { getActiveProfileRevision: () => 0 },
    },
  );
  sync.registerParentUriChildSync();
  observer.notify("modify", "item", [1], {});
  await tick();
  sync.unregisterParentUriChildSync();
  finishScan([{}]);
  await tick();
  assert.equal(inspections, 0);
  assert.equal(errors.length, 0);
});

test("changing profiles invalidates a pending scan and rebuilds the index", async () => {
  let finishFirstScan;
  let observer;
  let scans = 0;
  let inspections = 0;
  let profileRevision = 0;
  const errors = [];
  const item = { id: 1, libraryID: 1 };
  const zotero = {
    Items: {
      getAll() {
        scans++;
        if (scans === 1) {
          return new Promise((resolve) => (finishFirstScan = resolve));
        }
        return Promise.resolve([]);
      },
      getAsync: async () => item,
    },
    URI: { getItemURI: () => "" },
    Notifier: {
      registerObserver(value) {
        observer = value;
        return "observer";
      },
      unregisterObserver() {},
    },
    debug() {},
    logError: (error) => errors.push(error),
  };
  const sync = loadModule(
    "src/modules/parentUriChildSync.ts",
    { Zotero: zotero, addon: { data: { alive: true } } },
    {
      "./parentUriRules": {
        getConfiguredRelations: () => [{}],
        isSupportedChildItem() {
          inspections++;
          return false;
        },
      },
      "../config/profileStore": {
        getActiveProfileRevision: () => profileRevision,
      },
    },
  );
  sync.registerParentUriChildSync();
  observer.notify("modify", "item", [1], {});
  await tick();
  profileRevision++;
  finishFirstScan([{}]);
  await tick();
  assert.equal(inspections, 0);
  sync.refreshParentUriChildSync();
  await tick();
  observer.notify("modify", "item", [1], {});
  await tick();
  assert.equal(scans, 2);
  assert.equal(errors.length, 0);
  sync.unregisterParentUriChildSync();
});

test("only edited locked child fields cause a warning, other drift is fixed silently", async () => {
  for (const [name, extraData, warned] of [
    ["own title", { 2: { changed: { title: "Old" } } }, []],
    [
      "empty locked field",
      { 2: { changed: { place: null } } },
      ["child-locked"],
    ],
    ["no change information", {}, ["child-locked"]],
  ]) {
    let observer;
    const alerts = [];
    const saves = [];
    const child = {
      id: 2,
      libraryID: 1,
      isChild: true,
      getField: (field) =>
        field === "extra" ? "parent-uri: test://parent" : "",
      saveTx: async (options) => saves.push(options),
    };
    const parent = { id: 1, libraryID: 1, getField: () => "Parent" };
    const zotero = {
      Items: { getAll: async () => [], getAsync: async () => child },
      URI: { getURIItem: async () => parent, getItemURI: () => "" },
      Notifier: {
        registerObserver(value) {
          observer = value;
          return "observer";
        },
        unregisterObserver() {},
      },
      getMainWindow: () => ({}),
      getActiveZoteroPane: () => null,
      debug() {},
      logError() {},
    };
    const sync = loadModule(
      "src/modules/parentUriChildSync.ts",
      {
        Zotero: zotero,
        Services: {
          prompt: { alert: (_win, _title, text) => alerts.push(text) },
        },
        addon: { data: { alive: true } },
      },
      {
        "../utils/locale": { getString: (key) => key },
        "./parentUriRules": {
          getConfiguredRelations: () => [{}],
          isSupportedChildItem: () => true,
          getRelationRuleForChildItem: () => ({
            mirroredFields: [{ parentField: "place", childField: "place" }],
          }),
          applyMirroredParentFields: () => ["place"],
        },
        "../config/profileStore": { getActiveProfileRevision: () => 0 },
      },
    );
    sync.registerParentUriChildSync();
    observer.notify("modify", "item", [2], extraData);
    for (let i = 0; i < 5; i++) {
      await tick();
    }
    sync.unregisterParentUriChildSync();
    assert.equal(saves.length, 1, name);
    assert.deepEqual(
      alerts.map((text) => text.split("\n")[0]),
      warned,
      name,
    );
  }
});

test("the neutral profile does not scan libraries for parent-child sync", async () => {
  let scans = 0;
  const zotero = {
    Libraries: {
      getAll() {
        scans++;
        return [];
      },
    },
    Notifier: {
      registerObserver: () => "observer",
      unregisterObserver() {},
    },
    debug() {},
    logError(error) {
      throw error;
    },
  };
  const sync = loadModule(
    "src/modules/parentUriChildSync.ts",
    { Zotero: zotero, addon: { data: { alive: true } } },
    {
      "./parentUriRules": { getConfiguredRelations: () => [] },
      "../config/profileStore": { getActiveProfileRevision: () => 0 },
    },
  );
  sync.registerParentUriChildSync();
  await tick();
  sync.unregisterParentUriChildSync();
  assert.equal(scans, 0);
});

test("preferences use the new name without changing plugin identity", async () => {
  const { config } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  let preferences;
  const zotero = {
    PreferencePanes: {
      async register(options) {
        preferences = options;
        return options.id;
      },
    },
  };
  const globals = {
    Zotero: zotero,
    addon: { data: { config } },
    rootURI: "test-root/",
  };
  const prefs = loadModule("src/modules/preferencesPane.ts", globals, {
    "./preferenceScript": {},
  });
  await prefs.registerPreferencesPane();

  assert.equal(preferences.label, config.addonName);
  assert.equal(preferences.id, "zotrules-preferences-pane");
  assert.equal(preferences.pluginID, "myzot@franklohse");
  assert.ok(preferences.image.endsWith("/content/icons/myzot-symbol.svg"));
  const icon = readFileSync(
    new URL("../addon/content/icons/myzot-symbol.svg", import.meta.url),
    "utf8",
  );
  assert.match(icon, /context-fill/);
});

function createToolsMenu(zotero, calls, state, translate = testGetString) {
  const compact = loadModule(
    "src/modules/compactLayoutMenu.ts",
    { Zotero: zotero },
    {
      "../utils/prefs": { getPref: () => state.enabled },
      "../utils/locale": { getString: translate },
      "./compactLayoutShortcut": {
        toggleCompactFieldLayout() {
          calls.push("compact");
          state.enabled = !state.enabled;
        },
      },
    },
  );
  return loadModule(
    "src/modules/toolsMenu.ts",
    {
      Zotero: zotero,
      addon: {
        data: {
          config: { addonRef: "zotrules", addonID: "myzot@franklohse" },
        },
      },
    },
    {
      "./compactLayoutMenu": compact,
      "./review/reviewWindow": { reviewTools: [] },
      "./labelMenu": { showLabelPreview: () => calls.push("preview") },
      "../labels/labelPreview": {
        getLabelPreviewTitle: () => translate("preview-title"),
      },
      "../utils/locale": { getString: translate },
      "./reconcile/reconcileWindow": {
        openReconcileWindow: () => calls.push("reconcile"),
      },
    },
  );
}

test("tools menu uses English labels and formats the current compact state", () => {
  let registration;
  const tools = createToolsMenu(
    {
      MenuManager: {
        registerMenu(options) {
          registration = options;
          return options.menuID;
        },
        unregisterMenu: () => true,
      },
    },
    [],
    { enabled: false },
    (key, options) => getTestMessage(englishMessages, key, options),
  );
  tools.registerToolsMenu();
  const menus = registration.menus[0].menus;
  const label = (item) => {
    let value;
    item.onShowing(null, {
      tabType: "library",
      tabID: "zotero-pane",
      menuElem: {
        setAttribute(name, text) {
          if (name === "label") value = text;
        },
      },
      setVisible() {},
    });
    return value;
  };
  assert.equal(label(menus[0]), "Reconcile contributions");
  assert.equal(label(menus[1]), "Toggle compact view (OFF) [Ctrl+Alt+L]");
  assert.equal(
    label(menus[2]),
    "Selected item details and how citation styles use them",
  );
  tools.unregisterToolsMenu();
});

test("tools submenu registers once, dispatches actions and updates compact status", () => {
  const calls = [];
  const state = { enabled: true };
  const registrations = [];
  const unregistered = [];
  const zotero = {
    MenuManager: {
      registerMenu(options) {
        registrations.push(options);
        return options.menuID;
      },
      unregisterMenu(id) {
        unregistered.push(id);
        return true;
      },
    },
  };
  const tools = createToolsMenu(zotero, calls, state);
  tools.registerToolsMenu();
  tools.registerToolsMenu();
  assert.equal(registrations.length, 1);
  const registration = registrations[0];
  assert.equal(registration.target, "main/menubar/tools");
  assert.equal(registration.pluginID, "myzot@franklohse");
  assert.equal(registration.menus.length, 1);
  const submenu = registration.menus[0];
  assert.equal(submenu.menuType, "submenu");
  const legacy = {
    ZoteroPane: {},
    Zotero_Tabs: { selectedID: "zotero-pane", selectedType: "library" },
  };
  const show = (menu) => {
    const attributes = {};
    let visible = false;
    menu.onShowing(null, {
      tabType: "library",
      tabID: "zotero-pane",
      menuElem: {
        ownerGlobal: legacy,
        setAttribute: (name, value) => (attributes[name] = value),
      },
      setVisible: (value) => (visible = value),
    });
    assert.equal(visible, true);
    return attributes;
  };
  assert.equal(show(submenu).label, "MyZot");
  assert.equal(submenu.menus.length, 3);
  assert.equal(show(submenu.menus[0]).label, "Beiträge abgleichen");
  assert.match(show(submenu.menus[1]).label, /\(AN\).*Strg\+Alt\+L/);
  assert.equal(show(submenu.menus[1]).id, "zotrules-compact-layout-toggle");
  assert.equal(
    show(submenu.menus[2]).label,
    "Angaben zum ausgewählten Eintrag und ihre Verwendung beim Zitieren",
  );
  const menuElem = { ownerGlobal: legacy };
  for (const item of submenu.menus) {
    item.onCommand(null, {
      menuElem,
      tabType: "library",
      tabID: "zotero-pane",
    });
  }
  assert.deepEqual(calls, ["reconcile", "compact", "preview"]);
  const win = {
    Zotero_Tabs: { isLibraryTab: (id) => ["lib", "unloaded"].includes(id) },
  };
  const view = { tabID: "lib", documentGlobal: win, loaded: true };
  win.ZoteroPane = { libraryView: view, libraryViews: [view] };
  const checkSubmenu = (owner, tabType, tabID, expected) => {
    Object.assign(owner.Zotero_Tabs, {
      selectedType: tabType,
      selectedID: tabID,
    });
    let visible;
    const context = {
      tabType,
      tabID,
      menuElem: { documentGlobal: owner, setAttribute() {} },
      setVisible: (value) => (visible = value),
    };
    submenu.onShowing(null, context);
    assert.equal(visible, expected, tabID);
    if (!expected) {
      const before = calls.length;
      for (const entry of submenu.menus) entry.onCommand(null, context);
      assert.equal(calls.length, before);
    }
  };
  for (const [owner, id] of [
    [legacy, "zotero-pane"],
    [win, "lib"],
  ]) {
    checkSubmenu(owner, "library", id, true);
    // A loaded library is still available behind these selected tabs.
    checkSubmenu(owner, "reader", "reader-tab", false);
    checkSubmenu(owner, "note", "note-tab", false);
    checkSubmenu(owner, "library", id, true);
  }
  const checkLibraryCommands = (tabID, expected) => {
    calls.length = 0;
    for (const entry of [submenu.menus[0], submenu.menus[2]]) {
      let enabled;
      const context = {
        tabID,
        tabType: "library",
        menuElem: { documentGlobal: win, setAttribute() {} },
        setVisible() {},
        setEnabled: (value) => (enabled = value),
      };
      entry.onShowing(null, context);
      assert.equal(enabled, expected);
      entry.onCommand(null, context);
    }
    assert.deepEqual(calls, expected ? ["reconcile", "preview"] : []);
  };
  checkLibraryCommands("lib", true);
  checkLibraryCommands("unloaded", false);
  win.ZoteroPane = { libraryView: null, libraryViews: [] };
  checkSubmenu(win, "reader", "reader-only", false);
  assert.match(show(submenu.menus[1]).label, /\(AUS\)/);
  tools.unregisterToolsMenu();
  tools.unregisterToolsMenu();
  assert.deepEqual(unregistered, [registration.menuID]);
});

test("tools submenu falls back to window menus and cleans up all windows", () => {
  const calls = [];
  const state = { enabled: true };
  function makeWindow() {
    class Element {
      constructor(tag) {
        this.tag = tag;
        this.attributes = {};
        this.children = [];
        this.listeners = {};
      }
      setAttribute(name, value) {
        this.attributes[name] = value;
      }
      appendChild(child) {
        this.children.push(child);
        child.parent = this;
      }
      addEventListener(name, listener) {
        (this.listeners[name] ??= []).push(listener);
      }
      removeEventListener(name, listener) {
        this.listeners[name] = (this.listeners[name] ?? []).filter(
          (cb) => cb !== listener,
        );
      }
      dispatch(name) {
        for (const listener of this.listeners[name] ?? []) {
          listener({ target: this });
        }
      }
      remove() {
        this.parent.children = this.parent.children.filter(
          (child) => child !== this,
        );
      }
    }
    const popup = new Element("tools");
    return {
      popup,
      ZoteroPane: {},
      Zotero_Tabs: { selectedType: "library", selectedID: "zotero-pane" },
      document: {
        getElementById: (id) => (id === "menu_ToolsPopup" ? popup : null),
        createXULElement: (tag) => new Element(tag),
      },
    };
  }
  const first = makeWindow();
  const second = makeWindow();
  const tools = createToolsMenu(
    { getMainWindows: () => [first] },
    calls,
    state,
  );
  tools.registerToolsMenu();
  tools.registerToolsMenuForWindow(first);
  tools.registerToolsMenuForWindow(second);
  assert.equal(first.popup.children.length, 1);
  assert.equal(second.popup.children.length, 1);
  const submenu = first.popup.children[0];
  assert.equal(submenu.attributes.label, "MyZot");
  for (const selectedType of ["reader", "note", "library"]) {
    first.Zotero_Tabs.selectedType = selectedType;
    first.popup.dispatch("popupshowing");
    assert.equal(submenu.hidden, selectedType !== "library");
  }
  const popup = submenu.children[0];
  assert.equal(popup.children.length, 3);
  assert.match(popup.children[1].attributes.label, /\(AN\)/);
  for (const item of popup.children) item.dispatch("command");
  assert.deepEqual(calls, ["reconcile", "compact", "preview"]);
  popup.dispatch("popupshowing");
  assert.match(popup.children[1].attributes.label, /\(AUS\)/);
  tools.unregisterToolsMenuForWindow(first);
  assert.equal(first.popup.children.length, 0);
  assert.equal(first.popup.listeners.popupshowing?.length ?? 0, 0);
  tools.unregisterToolsMenu();
  assert.equal(second.popup.children.length, 0);
});

test("a missing tools popup is reported without blocking other windows", () => {
  const errors = [];
  const broken = { document: { getElementById: () => null } };
  const second = { document: { getElementById: () => null } };
  const tools = createToolsMenu(
    {
      getMainWindows: () => [broken, second],
      logError: (error) => errors.push(error),
    },
    [],
    { enabled: true },
  );
  tools.registerToolsMenu();
  assert.equal(errors.length, 2);
  assert.match(errors[0].message, /Werkzeugmenü wurde nicht gefunden/);
  tools.unregisterToolsMenu();
});

test("failed native menu registration is reported without adding a fallback", () => {
  const tools = createToolsMenu(
    { MenuManager: { registerMenu: () => false } },
    [],
    { enabled: true },
  );
  assert.throws(
    () => tools.registerToolsMenu(),
    /konnte nicht registriert werden/,
  );
});

test("CSL labels use Zotero's converter for each item type and field", () => {
  const calls = [];
  const zotero = {
    Schema: {
      CSL_TEXT_MAPPINGS: {
        genre: ["type"],
        archive_location: ["archiveLocation"],
      },
      CSL_DATE_MAPPINGS: {},
      CSL_NAME_MAPPINGS: {},
    },
    CiteProc: {
      CSL: {
        NAME_VARIABLES: [],
        DATE_VARIABLES: [],
        NUMERIC_VARIABLES: ["division"],
        MULTI_FIELDS: [],
      },
    },
    Utilities: {
      Item: {
        itemToCSLJSON(item) {
          calls.push(item);
          const result = { id: undefined, type: item.itemType };
          if (item.title) result.title = item.title;
          if (item.date) result.issued = { "date-parts": [[2001, 2, 3]] };
          if (item.bookTitle && item.itemType === "bookSection") {
            result["container-title"] = item.bookTitle;
          }
          if (item.filingDate) {
            result.issued = { "date-parts": [[2001, 2, 3]] };
            result.submitted = { "date-parts": [[2001, 2, 3]] };
          }
          if (item.creators?.[0]?.creatorType === "author") {
            result.author = item.creators;
          }
          if (item.creators?.[0]?.creatorType === "editor") {
            result.editor = item.creators;
          }
          return result;
        },
        extraToCSL(text) {
          return text.replace(/^([A-Za-z -]+):/, (match, key) => {
            const known = {
              genre: "genre",
              doi: "DOI",
              type: "type",
            };
            const result = known[key.toLowerCase()];
            return result ? `${result}:` : match;
          });
        },
      },
    },
  };
  const csl = loadModule("src/labels/cslFieldLabels.ts", { Zotero: zotero });
  assert.equal(csl.getCslFieldLabel("book", "title"), "title");
  assert.equal(csl.getCslFieldLabel("book", "date"), "issued");
  assert.equal(
    csl.getCslFieldLabel("bookSection", "bookTitle"),
    "container-title",
  );
  assert.equal(csl.getCslFieldLabel("book", "bookTitle"), "–");
  assert.equal(csl.getCslFieldLabel("case", "filingDate"), "issued; submitted");
  assert.equal(csl.getCslCreatorLabel("book", "author"), "author");
  assert.equal(csl.getCslCreatorLabel("book", "editor"), "editor");
  const extra = csl.getCslExtraRows(
    "Genre: Beschluss\ngenre: Urteil\nDOI: 10/example\narchive_location: A\nArchive_location: B\ndivision: 1\nDivision: 2\nparent-uri: zotero://item\nOther: value\nNot a variable",
  );
  assert.deepEqual(
    Array.from(extra, (row) => row.cslLabel),
    [
      "genre",
      "genre",
      "DOI",
      "archive_location",
      "– (nicht als CSL erkannt)",
      "division",
      "– (nicht als CSL erkannt)",
      "– (MyZot-Verknüpfung)",
      "– (nicht als CSL erkannt)",
      "– (nicht als CSL erkannt)",
    ],
  );
  assert.equal(csl.getCslExtraRows("{:genre: Beschluss}")[0].cslLabel, "genre");
  assert.equal(
    csl.getCslExtraRows("Type: legal_case")[0].cslLabel,
    "type (CSL-Eintragstyp)",
  );
  assert.equal(csl.getCslExtraRows("\n  \n").length, 0);
  assert.deepEqual(Object.keys(calls[0]), ["itemType", "bookTitle"]);
  zotero.Utilities.Item.itemToCSLJSON = () => Promise.resolve({});
  assert.throws(
    () => csl.getCslFieldLabel("book", "unknownField"),
    /CSL-Zuordnung/,
  );
});

test("creator labels use type-specific overrides before global labels", () => {
  const resolver = loadModule(
    "src/labels/labelResolver.ts",
    {},
    {
      "../config/profileStore": {
        getActiveLabelConfig: () => ({
          creatorTypeLabels: { author: "Global" },
          creatorTypeLabelsByItemType: { book: { author: "Buchautor" } },
        }),
      },
    },
  );
  const resolve = (itemTypeKey, creatorTypeKey) =>
    resolver.resolveCreatorTypeLabel({
      itemTypeKey,
      creatorTypeKey,
      fallbackLabel: "Zotero",
    });
  assert.equal(resolve("book", "author").overrideLabel, "Buchautor");
  assert.equal(resolve("case", "author").overrideLabel, "Global");
  assert.equal(resolve("book", "editor").effectiveLabel, "Zotero");
  assert.equal(resolve("book", "editor").overrideLabel, undefined);
});

test("label preview shows four consistent columns and reports CSL errors", () => {
  let cell;
  let dialogTitle;
  const errors = [];
  let cslError = false;
  let extraError = false;
  const win = {
    ZoteroPane: {
      getSelectedItems: () => [
        {
          itemTypeID: 1,
          getUsedFields: () => [],
          getField: (field) =>
            field === "title"
              ? "Example"
              : "Genre: Beschluss\nparent-uri: test",
        },
      ],
    },
  };
  const preview = loadModule(
    "src/labels/labelPreview.ts",
    {
      Zotero: {
        ItemFields: { getItemTypeFields: () => [1] },
        CreatorTypes: {
          getTypesForItemType: () => [{ id: 1, name: "author" }],
          getLocalizedString: () => "Autor",
        },
        logError: (error) => errors.push(error),
      },
      ztoolkit: {
        Dialog: class {
          addCell(_row, _column, content) {
            cell = content;
            return this;
          }
          addButton() {
            return this;
          }
          open(title) {
            dialogTitle = title;
          }
        },
      },
    },
    {
      "./labelResolver": {
        getFieldName: () => "title",
        getItemTypeName: () => "book",
        resolveFieldLabel: () => ({
          effectiveLabel: "Überschrift",
          overrideLabel: "Überschrift",
          source: "override:globalField",
        }),
        resolveItemTypeLabel: () => ({ source: "fallback" }),
        resolveCreatorTypeLabel: () => ({
          effectiveLabel: "Verfasser",
          overrideLabel: "Verfasser",
          source: "override:globalCreator",
        }),
      },
      "./labelOverlay": {
        getBaseFieldLabelForPreview: () => "Titel",
        getBaseItemTypeLabelForPreview: () => "Buch",
      },
      "./cslFieldLabels": {
        getCslFieldLabel: () => {
          if (cslError) throw new Error("CSL unavailable");
          return "title";
        },
        getCslCreatorLabel: () => "author",
        getCslExtraRows: (extra) => {
          if (extraError) throw new Error("Extra unavailable");
          return extra.split("\n").map((text) => ({
            text,
            cslLabel: text.startsWith("Genre")
              ? "genre"
              : "– (MyZot-Verknüpfung)",
          }));
        },
      },
    },
  );
  assert.equal(
    preview.buildSelectedItemLabelPreviewText({
      ZoteroPane: { getSelectedItems: () => [] },
    }),
    "Wählen Sie zuerst einen Eintrag aus.",
  );
  const owner = {};
  const wrongView = {
    documentGlobal: owner,
    loaded: true,
    itemsView: {
      getSelectedItems() {
        throw Error("wrong library tab");
      },
    },
  };
  const menuView = {
    documentGlobal: owner,
    loaded: true,
    itemsView: win.ZoteroPane,
  };
  owner.ZoteroPane = {
    libraryViews: [wrongView, menuView],
    libraryView: wrongView,
    getSelectedItems() {
      throw Error("reader item");
    },
  };
  const labelMenu = loadModule(
    "src/modules/labelMenu.ts",
    { Zotero: { logError: assert.fail } },
    { "../labels/labelPreview.js": preview },
  );
  labelMenu.showLabelPreview(owner, menuView);
  assert.ok(dialogTitle);
  menuView.loaded = false;
  assert.equal(
    preview.buildSelectedItemLabelPreviewText(owner, menuView),
    "Wählen Sie zuerst einen Eintrag aus.",
  );
  preview.showSelectedItemLabelPreview(win);
  assert.equal(
    dialogTitle,
    "MyZot: Angaben zum ausgewählten Eintrag und ihre Verwendung beim Zitieren",
  );
  assert.equal(cell.styles.overflowY, "auto");
  assert.ok(
    cell.children.some((child) =>
      child.properties?.textContent?.includes(
        "„–“ bedeutet keine direkte Zuordnung.",
      ),
    ),
  );
  const table = cell.children.find((child) => child.tag === "table");
  assert.deepEqual(
    Array.from(
      table.children[0].children[0].children,
      (entry) => entry.properties.textContent,
    ),
    ["Interne Bezeichnung in Zotero", "Zotero-Standard", "MyZot-Profil", "CSL"],
  );
  assert.deepEqual(
    Array.from(
      table.children[1].children[0].children,
      (entry) => entry.properties.textContent,
    ),
    ["title", "Titel", "Überschrift", "title"],
  );
  assert.match(
    preview.buildSelectedItemLabelPreviewText(win),
    /title \| Titel \| Überschrift \| title/,
  );
  const tables = cell.children.filter((child) => child.tag === "table");
  assert.equal(tables.length, 3);
  assert.deepEqual(
    Array.from(
      tables[1].children[1].children[0].children,
      (entry) => entry.properties.textContent,
    ),
    ["author", "Autor", "Verfasser", "author"],
  );
  assert.deepEqual(
    Array.from(tables[2].children[1].children, (row) =>
      Array.from(row.children, (entry) => entry.properties.textContent),
    ),
    [
      ["Genre: Beschluss", "genre"],
      ["parent-uri: test", "– (MyZot-Verknüpfung)"],
    ],
  );
  assert.match(
    preview.buildSelectedItemLabelPreviewText(win),
    /Genre: Beschluss \| genre/,
  );
  cslError = true;
  preview.showSelectedItemLabelPreview(win);
  assert.equal(errors.length, 1);
  assert.ok(
    cell.children.some(
      (child) =>
        child.properties?.textContent === "CSL-Zuordnung nicht verfügbar.",
    ),
  );
  const errorTable = cell.children.find((child) => child.tag === "table");
  assert.equal(
    errorTable.children[1].children[0].children[3].properties.textContent,
    "?",
  );
  const roleTable = cell.children.filter((child) => child.tag === "table")[1];
  assert.equal(
    roleTable.children[1].children[0].children[3].properties.textContent,
    "?",
  );
  cslError = false;
  extraError = true;
  preview.showSelectedItemLabelPreview(win);
  assert.equal(errors.length, 2);
  assert.ok(
    cell.children.some(
      (child) =>
        child.properties?.textContent ===
        "Extra-Angaben konnten nicht geprüft werden.",
    ),
  );
  assert.equal(
    cell.children.find((child) => child.tag === "table").children[1].children[0]
      .children[3].properties.textContent,
    "title",
  );
});

test("profile refresh adds and removes menus when configured relations change", () => {
  const calls = [];
  let relations = [];
  const registered = new Map();
  const zotero = {
    MenuManager: {
      registerMenu(options) {
        registered.set(options.menuID, options);
        return options.menuID;
      },
      unregisterMenu(id) {
        registered.delete(id);
        return true;
      },
    },
    logError(error) {
      throw error;
    },
  };
  const menus = loadModule(
    "src/modules/childCreationMenu.ts",
    { Zotero: zotero, addon: { data: { config: { addonID: "test" } } } },
    {
      "./parentUriRules": { getConfiguredRelations: () => relations },
      "./nativeBookSectionCommandPatch": {},
      "../utils/focusCreatorField": {},
    },
  );
  const effects = loadModule(
    "src/modules/profileEffects.ts",
    {},
    {
      "../labels/labelOverlay": {
        refreshLabelOverlayAllWindows: () => calls.push("labels"),
      },
      "./childCreationMenu": {
        registerChildCreationMenu: menus.registerChildCreationMenu,
      },
      "./itemListGrouping": {
        refreshItemListGroupingAllWindows: () => calls.push("grouping"),
      },
      "./parentUriChildSync": {
        refreshParentUriChildSync: () => calls.push("sync"),
      },
      "./parentInfoRow": { refreshParentInfoRow: () => {} },
    },
  );
  effects.refreshProfileEffects();
  assert.equal(registered.size, 0);

  relations = [{ childTypeName: "bookSection", parentTypeName: "book" }];
  effects.refreshProfileEffects();
  assert.equal(registered.size, 1);
  assert.equal([...registered.values()][0].target, "main/library/item");

  relations = [];
  effects.refreshProfileEffects();
  assert.equal(registered.size, 0);
  assert.deepEqual(calls, [
    "sync",
    "labels",
    "grouping",
    "sync",
    "labels",
    "grouping",
    "sync",
    "labels",
    "grouping",
  ]);
});

const PARENT_URI = "http://zotero.org/users/1/items/PARENT";
const RELATION_TYPE_IDS = {
  book: 1,
  encyclopediaArticle: 2,
  bookSection: 3,
  journalArticle: 4,
  dictionaryEntry: 5,
};
const COMMENTARY_RELATION = {
  childType: "encyclopediaArticle",
  parentType: "book",
};
const SECTION_RELATION = { childType: "bookSection", parentType: "book" };

// Uses the real relation rules, so that menu, creation and field mirroring are
// checked together. Only Zotero itself is replaced.
function setupChildCreation({
  relations = [COMMENTARY_RELATION],
  fields = { title: "Handbook", shortTitle: "HB" },
  creators = [],
  collections = [11, 12],
  libraryID = 7,
  promptValues = [],
} = {}) {
  const state = {
    alerts: [],
    errors: [],
    prompts: [],
    created: [],
    saves: [],
    selectedIDs: [],
    focusedIDs: [],
    menus: new Map(),
    profile: { parentUri: { relations } },
  };

  class Item {
    constructor(itemType) {
      this.itemType = itemType;
      this.itemTypeID = RELATION_TYPE_IDS[itemType];
      this.fields = {};
      this.creators = [];
      this.collections = [];
      state.created.push(this);
    }
    getField(name) {
      return this.fields[name] || "";
    }
    setField(name, value) {
      this.fields[name] = value;
    }
    getCreators() {
      return this.creators;
    }
    setCreators(value) {
      this.creators = JSON.parse(JSON.stringify(value));
    }
    getCollections() {
      return this.collections;
    }
    setCollections(value) {
      this.collections = [...value];
    }
    setType(id) {
      this.itemTypeID = id;
    }
    async saveTx(options = {}) {
      this.id ??= 100 + state.saves.length;
      state.saves.push({ item: this, options });
    }
  }

  const parent = new Item("book");
  Object.assign(parent, { id: 1, libraryID, creators, collections });
  Object.assign(parent.fields, fields);
  state.created.length = 0;
  state.selected = [parent];

  const pane = {
    getSelectedItems: () => state.selected,
    itemsView: { selectItem: async (id) => state.selectedIDs.push(id) },
    async duplicateAndConvertSelectedItem() {
      return "native result";
    },
  };
  const win = {
    ZoteroPane_Local: pane,
    ZoteroPane: pane,
    document: { querySelector: () => null },
  };
  const globals = {
    Zotero: {
      Item,
      ItemTypes: {
        getID: (name) => RELATION_TYPE_IDS[name] ?? false,
        getLocalizedString: (id) => `Type ${id}`,
      },
      ItemFields: { getID: () => false },
      CreatorTypes: {
        getName: (id) => ({ 8: "author", 10: "editor", 11: "translator" })[id],
      },
      URI: {
        getItemURI: () => PARENT_URI,
        getURIItem: async (uri) => (uri === PARENT_URI ? parent : false),
      },
      MenuManager: {
        registerMenu(options) {
          state.menus.set(options.menuID, options);
          return options.menuID;
        },
        unregisterMenu: (id) => state.menus.delete(id),
      },
      getMainWindow: () => win,
      getMainWindows: () => [win],
      debug() {},
      logError: (error) => state.errors.push(error),
    },
    Services: {
      prompt: {
        alert: (_win, _title, message) => state.alerts.push(message),
        prompt(_win, _title, text, input) {
          state.prompts.push(text);
          const value = promptValues.shift();
          if (value === undefined) return false;
          input.value = value;
          return true;
        },
      },
    },
    addon: { data: { config: { addonID: "test", addonRef: "myzot" } } },
    ztoolkit: { getGlobal: () => pane },
  };
  const rules = loadModule("src/modules/parentUriRules.ts", globals, {
    "../config/profileStore": {
      getActiveProfileDefinition: () => state.profile,
      getActiveLabelConfig: () => ({}),
    },
  });
  const focus = {
    focusAuthorFieldAfterItemSelection: (id) => state.focusedIDs.push(id),
  };
  const native = loadModule(
    "src/modules/nativeBookSectionCommandPatch.ts",
    globals,
    { "./parentUriRules": rules, "../utils/focusCreatorField": focus },
  );
  const menu = loadModule("src/modules/childCreationMenu.ts", globals, {
    "./parentUriRules": rules,
    "./nativeBookSectionCommandPatch": native,
    "../utils/focusCreatorField": focus,
  });
  menu.registerChildCreationMenu();

  function visibleMenuIDs() {
    return [...state.menus.values()]
      .filter(({ menus: [entry] }) => {
        let visible;
        entry.onShowing(null, {
          menuElem: { setAttribute() {} },
          items: state.selected,
          setVisible: (value) => (visible = value),
        });
        return visible;
      })
      .map(({ menuID }) => menuID);
  }
  async function create(childType) {
    const id = [...state.menus.keys()].find((key) =>
      key.includes(`-${childType}-from-`),
    );
    state.menus.get(id).menus[0].onCommand();
    await tick();
    await tick();
    return state.created[0];
  }
  return {
    state,
    parent,
    pane,
    Item,
    globals,
    rules,
    native,
    visibleMenuIDs,
    create,
  };
}

test("relation menus follow the profile order and only show for a matching parent", () => {
  const { state, parent, Item, visibleMenuIDs } = setupChildCreation({
    relations: [
      SECTION_RELATION,
      COMMENTARY_RELATION,
      { childType: "book", parentType: "journalArticle" },
      SECTION_RELATION,
      { childType: "unknownType", parentType: "book" },
    ],
  });
  assert.deepEqual(
    [...state.menus.keys()],
    [
      "myzot-create-child-00-bookSection-from-book",
      "myzot-create-child-01-encyclopediaArticle-from-book",
      "myzot-create-child-02-book-from-journalArticle",
    ],
  );

  assert.deepEqual(visibleMenuIDs(), [
    "myzot-create-child-00-bookSection-from-book",
    "myzot-create-child-01-encyclopediaArticle-from-book",
  ]);
  state.selected = [new Item("journalArticle")];
  assert.deepEqual(visibleMenuIDs(), [
    "myzot-create-child-02-book-from-journalArticle",
  ]);
  for (const selected of [
    [],
    [parent, parent],
    [new Item("encyclopediaArticle")],
  ]) {
    state.selected = selected;
    assert.deepEqual(visibleMenuIDs(), []);
  }

  state.selected = [parent];
  state.profile = {};
  assert.deepEqual(visibleMenuIDs(), []);
});

test("a created child takes over library, collections, link and default locked fields", async () => {
  const { state, parent, create } = setupChildCreation({
    creators: [{ creatorType: "author", firstName: "A", lastName: "Author" }],
  });
  const child = await create("encyclopediaArticle");
  assert.equal(state.created.length, 1);
  assert.equal(child.itemTypeID, RELATION_TYPE_IDS.encyclopediaArticle);
  assert.equal(child.libraryID, 7);
  assert.deepEqual(child.collections, [11, 12]);
  assert.notEqual(child.collections, parent.collections);
  assert.deepEqual(child.fields, {
    extra: `parent-uri: ${PARENT_URI}`,
    encyclopediaTitle: "Handbook",
    shortTitle: "HB",
  });
  assert.deepEqual(child.creators, []);
  assert.equal(state.saves.length, 1);
  assert.equal(state.saves[0].item, child);
  assert.equal(state.saves[0].options.skipSelect, true);
  assert.equal(state.saves[0].options.notifierData.parentUriChildSync, true);
  assert.deepEqual(state.selectedIDs, [child.id]);
  assert.deepEqual(state.focusedIDs, [child.id]);
  assert.deepEqual(state.errors, []);
});

test("profile locked fields replace the defaults when creating a child", async () => {
  const { state, create } = setupChildCreation({
    relations: [
      {
        ...COMMENTARY_RELATION,
        lockedFields: [{ parentField: "publisher", childField: "publisher" }],
        deriveChildTitleFromParentShortTitle: false,
      },
    ],
    fields: { title: "Handbook", publisher: "Press" },
    collections: [],
  });
  const child = await create("encyclopediaArticle");
  assert.deepEqual(child.fields, {
    extra: `parent-uri: ${PARENT_URI}`,
    publisher: "Press",
  });
  assert.deepEqual(child.collections, []);
  assert.deepEqual(state.prompts, []);
});

test("book sections take over authors and editors as editors", async () => {
  const { state, create } = setupChildCreation({
    relations: [SECTION_RELATION],
    fields: {
      title: "Festschrift",
      shortTitle: "FS",
      date: "2020",
      edition: "2",
    },
    creators: [
      { creatorType: "author", firstName: " Ann ", lastName: " Author " },
      { creatorTypeID: 10, firstName: "Ed", lastName: "Editor" },
      { creatorTypeID: 11, firstName: "Tom", lastName: "Translator" },
      { creatorType: "bookAuthor", firstName: "", lastName: "Bookauthor" },
      { creatorType: "editor", fieldMode: 1, name: "Institute" },
      { creatorType: "editor", firstName: "No", lastName: " " },
    ],
  });
  const child = await create("bookSection");
  assert.deepEqual(child.creators, [
    { creatorType: "editor", firstName: "Ann", lastName: "Author" },
    { creatorType: "editor", firstName: "Ed", lastName: "Editor" },
    { creatorType: "editor", firstName: "", lastName: "Bookauthor" },
    { creatorType: "editor", fieldMode: 1, name: "Institute" },
  ]);
  assert.deepEqual(child.fields, {
    bookTitle: "Festschrift",
    shortTitle: "FS",
    date: "2020",
    edition: "2",
    extra: `parent-uri: ${PARENT_URI}`,
  });
  assert.deepEqual(child.collections, [11, 12]);
  assert.equal(child.libraryID, 7);
  assert.equal(state.saves.length, 1);
});

test("book sections stay without creators when the profile disables seeding", async () => {
  const { create } = setupChildCreation({
    relations: [
      {
        ...SECTION_RELATION,
        creatorSeedMode: "none",
        lockedFields: [{ parentField: "title", childField: "bookTitle" }],
      },
    ],
    creators: [{ creatorType: "author", firstName: "A", lastName: "Author" }],
  });
  const child = await create("bookSection");
  assert.deepEqual(child.creators, []);
  assert.equal(child.getField("bookTitle"), "Handbook");
});

test("other child types take over editors when the profile enables seeding", async () => {
  const { create } = setupChildCreation({
    relations: [
      {
        childType: "dictionaryEntry",
        parentType: "book",
        creatorSeedMode: "authors-editors-to-editors",
        lockedFields: [
          { parentField: "title", childField: "dictionaryTitle" },
          { parentField: "place", childField: "place" },
        ],
      },
    ],
    fields: { title: "Festschrift", place: "Berlin" },
    creators: [{ creatorType: "editor", firstName: "Ed", lastName: "Editor" }],
  });
  const child = await create("dictionaryEntry");
  assert.deepEqual(child.creators, [
    { creatorType: "editor", firstName: "Ed", lastName: "Editor" },
  ]);
  assert.equal(child.getField("dictionaryTitle"), "Festschrift");
  assert.equal(child.getField("place"), "Berlin");
});

test("book sections take over the place when the profile locks it", async () => {
  const { create } = setupChildCreation({
    relations: [
      {
        ...SECTION_RELATION,
        lockedFields: [
          { parentField: "title", childField: "bookTitle" },
          { parentField: "place", childField: "place" },
        ],
      },
    ],
    fields: { title: "Handbook", place: "Berlin" },
  });
  const child = await create("bookSection");
  assert.equal(child.getField("place"), "Berlin");
});

test("optional locked fields are taken over but never prompted for", async () => {
  for (const [childType, titleField] of [
    ["bookSection", "bookTitle"],
    ["dictionaryEntry", "dictionaryTitle"],
  ]) {
    const relations = [
      {
        childType,
        parentType: "book",
        lockedFields: [
          { parentField: "title", childField: titleField },
          { parentField: "edition", childField: "edition", required: false },
        ],
      },
    ];
    const empty = setupChildCreation({
      relations,
      fields: { title: "Handbook" },
    });
    const child = await empty.create(childType);
    assert.equal(empty.state.prompts.length, 0);
    assert.equal(child.getField(titleField), "Handbook");
    assert.equal(child.getField("edition"), "");

    const filled = setupChildCreation({
      relations,
      fields: { title: "Handbook", edition: "2" },
    });
    assert.equal((await filled.create(childType)).getField("edition"), "2");
  }
});

test("creating a child fills empty locked parent fields first", async () => {
  const { state, parent, create } = setupChildCreation({
    fields: { title: "Handbook" },
    promptValues: [" HB "],
  });
  const child = await create("encyclopediaArticle");
  assert.equal(state.prompts.length, 1);
  assert.equal(parent.getField("shortTitle"), "HB");
  assert.equal(child.getField("shortTitle"), "HB");
  assert.deepEqual(
    state.saves.map(({ item }) => item),
    [parent, child],
  );
});

for (const [name, promptValues] of [
  ["cancelled", []],
  ["blank", ["   "]],
]) {
  test(`a ${name} prompt for a locked field creates and saves nothing`, async () => {
    const { state, parent, create } = setupChildCreation({
      fields: { title: "Handbook" },
      promptValues,
    });
    assert.equal(await create("encyclopediaArticle"), undefined);
    assert.equal(parent.getField("shortTitle"), "");
    assert.deepEqual(state.saves, []);
    assert.deepEqual(state.alerts, [germanMessages.get("child-cancel-empty")]);
  });
}

test("cancelling a later prompt leaves the parent completely unchanged", async () => {
  const { state, parent, create } = setupChildCreation({
    relations: [SECTION_RELATION],
    promptValues: ["2020"],
  });
  assert.equal(await create("bookSection"), undefined);
  assert.equal(state.prompts.length, 2);
  assert.deepEqual(parent.fields, { title: "Handbook", shortTitle: "HB" });
  assert.deepEqual(state.saves, []);
  assert.deepEqual(state.alerts, [germanMessages.get("child-cancel-empty")]);
});

test("several prompted parent fields are saved together and asked only once each", async () => {
  const { state, parent, create } = setupChildCreation({
    relations: [
      {
        ...SECTION_RELATION,
        lockedFields: [
          { parentField: "date", childField: "date" },
          { parentField: "edition", childField: "edition" },
          { parentField: "date", childField: "shortTitle" },
        ],
      },
    ],
    promptValues: ["2020", "2"],
  });
  const child = await create("bookSection");
  assert.equal(state.prompts.length, 2);
  assert.equal(parent.getField("date"), "2020");
  assert.equal(parent.getField("edition"), "2");
  assert.equal(child.getField("shortTitle"), "2020");
  assert.deepEqual(
    state.saves.map(({ item }) => item),
    [parent, child],
  );
});

test("child creation stops when profile or selection changed after opening the menu", async () => {
  for (const relation of [COMMENTARY_RELATION, SECTION_RELATION]) {
    const setup = setupChildCreation({ relations: [relation] });
    setup.state.selected = [new setup.Item("journalArticle")];
    setup.state.created.length = 0;
    assert.equal(await setup.create(relation.childType), undefined);
    setup.state.selected = [setup.parent];
    setup.state.profile = {};
    assert.equal(await setup.create(relation.childType), undefined);
    assert.equal(setup.state.alerts.length, 2);
    assert.deepEqual(setup.state.saves, []);
    assert.deepEqual(setup.state.errors, []);
  }
});

checkContributionCreation(
  setupChildCreation,
  COMMENTARY_RELATION,
  SECTION_RELATION,
  RELATION_TYPE_IDS,
  PARENT_URI,
);

test("Zotero's native book section command is only replaced for a configured relation", async () => {
  const { state, pane, native } = setupChildCreation({
    relations: [SECTION_RELATION],
    fields: { title: "Festschrift" },
  });
  assert.equal(native.installNativeBookSectionCommandPatch(), true);
  assert.equal(native.installNativeBookSectionCommandPatch(), false);
  const child = await pane.duplicateAndConvertSelectedItem();
  assert.equal(child, state.created[0]);
  assert.equal(child.getField("extra"), `parent-uri: ${PARENT_URI}`);

  state.profile = {};
  assert.equal(await pane.duplicateAndConvertSelectedItem(), "native result");
  state.profile = { parentUri: { relations: [SECTION_RELATION] } };
  native.uninstallNativeBookSectionCommandPatch();
  assert.equal(await pane.duplicateAndConvertSelectedItem(), "native result");
  assert.equal(state.created.length, 1);
});

function setupNewItemTypeMenu(profile, recent) {
  const names = [
    "book",
    "journalArticle",
    "case",
    "statute",
    "thesis",
    "bookSection",
    "encyclopediaArticle",
  ];
  const entry = (name) => ({ id: names.indexOf(name) + 1, name });
  const itemTypes = {
    getID: (name) => (names.includes(name) ? entry(name).id : false),
    getPrimaryTypes: () => recent.map(entry),
    // Mirrors Zotero: the secondary list depends on the current primary list.
    getSecondaryTypes() {
      const primary = new Set(this.getPrimaryTypes().map(({ name }) => name));
      return names.filter((name) => !primary.has(name)).map(entry);
    },
  };
  const state = { profile };
  const errors = [];
  const module = loadModule(
    "src/modules/newItemTypeMenu.ts",
    {
      Zotero: { ItemTypes: itemTypes, logError: (error) => errors.push(error) },
    },
    {
      "../config/profileStore": {
        getActiveProfileDefinition: () => state.profile,
      },
      "./parentUriRules": {
        getConfiguredRelations: () => {
          if (state.fail) throw new Error("broken profile");
          return (state.profile.children || []).map((childTypeName) => ({
            childTypeName,
            parentTypeName: "book",
          }));
        },
      },
    },
  );
  const list = (getter) =>
    Array.from(itemTypes[getter](), ({ id, name }) => {
      assert.equal(id, entry(name).id);
      return name;
    });
  return {
    itemTypes,
    module,
    state,
    errors,
    primary: () => list("getPrimaryTypes"),
    secondary: () => list("getSecondaryTypes"),
  };
}

test("new-item menus keep pinned types on top and leave out child types", () => {
  const menu = setupNewItemTypeMenu(
    {
      newItemMenuTypes: ["book", " case ", "book", "unknown", 7, "bookSection"],
      children: ["bookSection", "encyclopediaArticle"],
    },
    ["encyclopediaArticle", "thesis", "case", "statute"],
  );
  menu.module.installNewItemTypeMenuPatch();
  assert.deepEqual(menu.primary(), ["book", "case", "thesis", "statute"]);
  assert.deepEqual(menu.secondary(), ["journalArticle"]);

  menu.state.profile = {
    newItemMenuTypes: ["book", "case", "statute"],
  };
  assert.deepEqual(menu.primary(), [
    "book",
    "case",
    "statute",
    "encyclopediaArticle",
  ]);
  assert.ok(menu.secondary().includes("bookSection"));
  assert.deepEqual(menu.errors, []);
});

test("new-item menus stay unchanged for the neutral profile and after errors", () => {
  const recent = ["bookSection", "thesis", "case"];
  const menu = setupNewItemTypeMenu({}, recent);
  const secondary = menu.secondary();
  const { getPrimaryTypes, getSecondaryTypes } = menu.itemTypes;
  menu.module.installNewItemTypeMenuPatch();
  menu.module.installNewItemTypeMenuPatch();
  assert.deepEqual(menu.primary(), recent);
  assert.deepEqual(menu.secondary(), secondary);

  menu.state.fail = true;
  assert.deepEqual(menu.primary(), recent);
  assert.deepEqual(menu.secondary(), secondary);
  assert.ok(menu.errors.length);

  menu.module.uninstallNewItemTypeMenuPatch();
  assert.equal(menu.itemTypes.getPrimaryTypes, getPrimaryTypes);
  assert.equal(menu.itemTypes.getSecondaryTypes, getSecondaryTypes);
});

test("a malformed new-item menu list only produces a profile warning", () => {
  const { validateProfileObject } = loadModule(
    "src/config/profileValidator.ts",
  );
  const result = validateProfileObject({ newItemMenuTypes: "book" });
  assert.equal(result.isValid, true);
  assert.equal(result.warnings[0].code, "new-item-menu-types-not-array");
});

test("profile import tells whether a stored profile was replaced", async () => {
  const { store, preferences, errors } = createLiveProfileStore({
    liveText: { value: "" },
  });
  const added = await store.importProfileFromJSONText(
    JSON.stringify({ profileId: "neu", profileName: " Neu ", itemTypes: {} }),
  );
  assert.equal(added.ok, true);
  assert.equal(added.profileName, "Neu");
  assert.equal(added.replacedStoredProfile, false);
  assert.equal(preferences.activeProfile, "neu");

  const updated = await store.importProfileFromJSONText(
    JSON.stringify({ profileId: "jura", profileName: "Jura", itemTypes: {} }),
  );
  assert.equal(updated.ok, true);
  assert.equal(updated.profileName, "Jura");
  assert.equal(updated.replacedStoredProfile, true);

  const again = await store.importProfileFromJSONText(
    JSON.stringify({ profileId: "neu", itemTypes: {} }),
  );
  assert.equal(again.replacedStoredProfile, true);
  assert.equal(again.profileName, "neu");

  const broken = await store.importProfileFromJSONText("{broken");
  assert.equal(broken.ok, false);
  assert.equal(broken.replacedStoredProfile, false);
  assert.equal(errors.length, 0);
});

test("profile import success texts exist in German and English", () => {
  for (const messages of [germanMessages, englishMessages]) {
    for (const key of ["profile-imported-active", "profile-imported-updated"]) {
      const text = getTestMessage(messages, key, { args: { name: "Jura" } });
      assert.match(text, /Jura/);
      assert.doesNotMatch(text, /\bID\b|Kennung|profileId/);
    }
  }
  assert.equal(
    getTestMessage(germanMessages, "profile-imported-active", {
      args: { name: "Jura" },
    }),
    "Das Profil „Jura“ ist jetzt aktiv.",
  );
  assert.equal(
    getTestMessage(germanMessages, "profile-imported-updated", {
      args: { name: "Jura" },
    }),
    "Das Profil „Jura“ wurde aktualisiert und ist aktiv.",
  );
});
