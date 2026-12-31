import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout } from "node:timers";
import { loadModule } from "./module-loader.mjs";

const CASE_TYPE_ID = 7;

function loadExtra() {
  return loadModule("src/modules/caseGenreExtra.ts");
}

function makeEnv(initialProfile = { caseTitleAutoFill: true }) {
  const env = { profile: initialProfile, registered: [], unregistered: [] };
  const extra = loadExtra();
  const profileStore = { getActiveProfileDefinition: () => env.profile };
  const Zotero = {
    ItemTypes: { getID: (name) => (name === "case" ? CASE_TYPE_ID : 1) },
    logError: (error) => {
      throw error;
    },
    debug: () => {},
    ItemPaneManager: {
      registerInfoRow(options) {
        env.registered.push(options);
        return `${options.pluginID}-${options.rowID}`;
      },
      unregisterInfoRow(rowID) {
        env.unregistered.push(rowID);
        return true;
      },
    },
  };
  env.Zotero = Zotero;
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
  env.titles = titles;
  env.module = loadModule("src/modules/caseDecisionType.ts", globals, {
    "../config/profileStore": profileStore,
    "./caseGenreExtra": extra,
    "./caseTitleAutoFill": titles,
    "./infoRowAnchor": loadModule("src/modules/infoRowAnchor.ts", globals),
  });
  return env;
}

function makeItem(fields, itemTypeID = CASE_TYPE_ID) {
  const item = {
    itemTypeID,
    fields: { ...fields },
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
  return item;
}

// --- V1a: title without placeholder -------------------------------------

function loadTitles() {
  return loadModule(
    "src/modules/caseTitleAutoFill.ts",
    {
      Zotero: {
        ItemTypes: { getID: () => CASE_TYPE_ID },
        Date: {
          multipartToSQL: (value) => String(value).split(" ")[0],
        },
      },
    },
    {
      "../config/profileStore": {
        getActiveProfileDefinition: () => ({ caseTitleAutoFill: true }),
      },
      "./caseGenreExtra": loadExtra(),
    },
  );
}

test("case title leaves out a missing decision type instead of a placeholder", () => {
  const titles = loadTitles();
  const item = makeItem({
    court: "BVerwG",
    dateDecided: "2017-03-21 21.3.2017",
    shortTitle: "Kurztitel",
    extra: "",
  });
  assert.equal(
    titles.buildCaseTitle(item),
    "BVerwG v. 21.3.2017 \u2013 Kurztitel",
  );

  item.fields.extra = "Genre: Urt.";
  assert.equal(
    titles.buildCaseTitle(item),
    "BVerwG Urt. v. 21.3.2017 \u2013 Kurztitel",
  );

  // An empty genre line must not take the next line as decision type.
  item.fields.extra = "Genre:\nparent-uri: http://zotero.org/users/1/items/A";
  assert.equal(
    titles.buildCaseTitle(item),
    "BVerwG v. 21.3.2017 \u2013 Kurztitel",
  );
});

test("a stored title with the old placeholder is rebuilt cleanly", () => {
  const titles = loadTitles();
  const item = makeItem({
    court: "BGH",
    dateDecided: "2009-03-26 26.3.2009",
    title: "BGH [Genre] v. 26.3.2009",
    extra: "",
  });
  const next = titles.buildCaseTitle(item);
  assert.equal(next, "BGH v. 26.3.2009");
  assert.notEqual(next, item.fields.title);
});

// --- V1b (2): shared Extra helper ----------------------------------------

test("genre helper reads the first non-empty genre line", () => {
  const { getGenreFromExtra } = loadExtra();
  assert.equal(getGenreFromExtra(""), "");
  assert.equal(getGenreFromExtra(null), "");
  assert.equal(getGenreFromExtra("genre: Beschl."), "Beschl.");
  assert.equal(getGenreFromExtra("note\n  Genre :  Urt.  \nx"), "Urt.");
  assert.equal(getGenreFromExtra("Genre:\nparent-uri: u"), "");
  assert.equal(getGenreFromExtra("Genres: no"), "");
});

test("genre helper changes only the genre line", () => {
  const { setGenreInExtra } = loadExtra();
  const uri = "parent-uri: http://zotero.org/users/1/items/ABCD1234";

  assert.equal(setGenreInExtra("", "Urt."), "Genre: Urt.");
  assert.equal(setGenreInExtra(uri, "Urt."), `${uri}\nGenre: Urt.`);
  assert.equal(setGenreInExtra(`${uri}\n`, "Urt."), `${uri}\nGenre: Urt.`);
  // Replaced in place, key spelling kept, other lines untouched.
  assert.equal(
    setGenreInExtra(`a\ngenre: Urt.\n${uri}\n\nb`, "Beschl."),
    `a\ngenre: Beschl.\n${uri}\n\nb`,
  );
  // Repeated genre lines collapse to one.
  assert.equal(
    setGenreInExtra("Genre: Urt.\nx\nGenre: Beschl.", "Urt."),
    "Genre: Urt.\nx",
  );
  // Empty value removes the line, the rest stays.
  assert.equal(setGenreInExtra(`Genre: Urt.\n${uri}`, ""), uri);
  assert.equal(setGenreInExtra(`${uri}\nGenre: Urt.`, "  "), uri);
  assert.equal(setGenreInExtra("Genre: Urt.", ""), "");
  // Nothing to do: identical text.
  assert.equal(setGenreInExtra(uri, ""), uri);
  assert.equal(
    setGenreInExtra(`Genre: Urt.\n${uri}`, "Urt."),
    `Genre: Urt.\n${uri}`,
  );
});

// --- V1b (4): input normalisation ----------------------------------------

test("typed decision types snap to the profile values", () => {
  const { module } = makeEnv();
  const allowed = ["Urt.", "Beschl."];
  assert.equal(module.normalizeDecisionType("urt", allowed), "Urt.");
  assert.equal(module.normalizeDecisionType(" URT. ", allowed), "Urt.");
  assert.equal(module.normalizeDecisionType("b", allowed), "Beschl.");
  assert.equal(module.normalizeDecisionType("Vorlage", allowed), "Vorlage");
  assert.equal(module.normalizeDecisionType("", allowed), "");
  assert.equal(module.normalizeDecisionType("u", []), "u");
  // Full words for abbreviations.
  assert.equal(module.normalizeDecisionType("Urteil", allowed), "Urt.");
  assert.equal(module.normalizeDecisionType("Beschluss", allowed), "Beschl.");
  assert.equal(module.normalizeDecisionType("beschl", allowed), "Beschl.");
  assert.equal(
    module.normalizeDecisionType("Beschluss", ["Beschl.", "Besch."]),
    "Beschluss",
  );
  // Ambiguous beginning stays as typed.
  assert.equal(module.normalizeDecisionType("b", ["Beschl.", "Bescheid"]), "b");
});

// --- V1b (1), (3), (6): registration -------------------------------------

test("row is registered only when the profile builds case titles", () => {
  const env = makeEnv({});
  env.module.refreshCaseDecisionTypeRow();
  assert.equal(env.registered.length, 0);

  env.profile = { caseTitleAutoFill: true };
  env.module.refreshCaseDecisionTypeRow();
  assert.equal(env.registered.length, 1);
  const options = env.registered[0];
  assert.equal(options.rowID, "case-decision-type");
  assert.equal(options.pluginID, "myzot@test");
  assert.deepEqual(JSON.parse(JSON.stringify(options.label)), {
    l10nID: "zotrules-case-decision-type-label",
  });
  assert.equal(options.position, "afterCreators");

  // Repeated refresh does not register twice.
  env.module.refreshCaseDecisionTypeRow();
  assert.equal(env.registered.length, 1);

  // Profile change switches it off cleanly.
  env.profile = { caseTitleAutoFill: false };
  env.module.refreshCaseDecisionTypeRow();
  assert.deepEqual(env.unregistered, ["myzot@test-case-decision-type"]);

  env.profile = { caseTitleAutoFill: true };
  env.module.refreshCaseDecisionTypeRow();
  env.module.unregisterCaseDecisionType();
  assert.equal(env.unregistered.length, 2);
  env.module.unregisterCaseDecisionType();
  assert.equal(env.unregistered.length, 2);
});

test("without the item pane API nothing is registered", () => {
  const env = makeEnv();
  delete env.Zotero.ItemPaneManager;
  env.module.refreshCaseDecisionTypeRow();
  env.module.unregisterCaseDecisionType();
  assert.equal(env.registered.length, 0);
});

test("row is shown for court decisions only", () => {
  const env = makeEnv();
  env.module.refreshCaseDecisionTypeRow();
  const { onItemChange, onGetData } = env.registered[0];
  const states = [];
  onItemChange({ item: makeItem({}), setEnabled: (v) => states.push(v) });
  onItemChange({ item: makeItem({}, 2), setEnabled: (v) => states.push(v) });
  assert.deepEqual(states, [true, false]);

  assert.equal(onGetData({ item: makeItem({ extra: "Genre: Urt." }) }), "Urt.");
  assert.equal(onGetData({ item: makeItem({ extra: "Genre: Urt." }, 2) }), "");
});

// --- V1b (2), (5): writing ------------------------------------------------

test("editing the row writes Extra and keeps parent-uri", async () => {
  const env = makeEnv({
    caseTitleAutoFill: true,
    caseDecisionTypes: ["Urt.", "Beschl."],
  });
  const uri = "parent-uri: http://zotero.org/users/1/items/ABCD1234";
  const item = makeItem({ extra: uri });

  assert.equal(await env.module.saveDecisionType(item, "b"), true);
  assert.equal(item.fields.extra, `${uri}\nGenre: Beschl.`);
  assert.equal(item.saves, 1);

  // Unchanged value (blur without edit) does not save again.
  assert.equal(await env.module.saveDecisionType(item, "Beschl."), false);
  assert.equal(item.saves, 1);

  assert.equal(await env.module.saveDecisionType(item, ""), true);
  assert.equal(item.fields.extra, uri);

  // Not a court decision, or profile without case titles: untouched.
  const other = makeItem({ extra: "" }, 2);
  assert.equal(await env.module.saveDecisionType(other, "Urt."), false);
  env.profile = {};
  assert.equal(await env.module.saveDecisionType(item, "Urt."), false);
  assert.equal(item.fields.extra, uri);
});

test("the row's save is a normal modify that the title automation picks up", async () => {
  const env = makeEnv();
  env.module.refreshCaseDecisionTypeRow();
  const item = makeItem({ extra: "" });
  let saveOptions = "none";
  item.saveTx = async (options) => {
    saveOptions = options;
  };
  env.registered[0].onSetData({ item, editable: true, value: "Urt." });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(item.fields.extra, "Genre: Urt.");
  // No notifier flag: caseTitleAutoFill only skips its own saves.
  assert.equal(saveOptions, undefined);

  // Read-only pane: no write.
  const locked = makeItem({ extra: "" });
  env.registered[0].onSetData({ item: locked, editable: false, value: "Urt." });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(locked.fields.extra, "");
});

// --- Profile format ------------------------------------------------------

test("validator checks caseDecisionTypes", () => {
  const validator = loadModule("src/config/profileValidator.ts");
  const parse = (value) =>
    validator.parseAndValidateProfileJSON(
      JSON.stringify({ caseDecisionTypes: value }),
    );

  const ok = parse(["Urt.", "Beschl."]);
  assert.equal(ok.ok, true);
  assert.equal(
    ok.validation.warnings.some((w) => w.code.startsWith("case-decision")),
    false,
  );

  const notArray = parse("Urt.");
  assert.ok(
    notArray.validation.warnings.find(
      (w) => w.code === "case-decision-types-not-array",
    ),
  );

  const badEntry = parse(["Urt.", "", 3]);
  assert.match(
    badEntry.validation.warnings.find(
      (w) => w.code === "case-decision-type-invalid-entry",
    ).message,
    /nicht leerer Text/,
  );
  const codes = badEntry.validation.warnings
    .filter((w) => w.code === "case-decision-type-invalid-entry")
    .map((w) => w.path);
  assert.deepEqual(Array.from(codes), [
    "#/caseDecisionTypes/1",
    "#/caseDecisionTypes/2",
  ]);
});

test("profile values are trimmed and de-duplicated", () => {
  const env = makeEnv({
    caseTitleAutoFill: true,
    caseDecisionTypes: [" Urt. ", "", 3, "Urt.", "Beschl."],
  });
  assert.deepEqual(
    Array.from(
      env.module.getConfiguredDecisionTypes(),
      (option) => option.value,
    ),
    ["Urt.", "Beschl."],
  );
});
