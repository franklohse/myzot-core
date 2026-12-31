import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModule } from "./module-loader.mjs";

function loadRules(getProfile) {
  const ids = { book: 1, bookSection: 2, encyclopediaArticle: 3 };
  return loadModule(
    "src/modules/parentUriRules.ts",
    { Zotero: { ItemTypes: { getID: (name) => ids[name] } } },
    {
      "../config/profileStore": {
        getActiveProfileDefinition: () => getProfile(),
        getActiveLabelConfig: () => ({}),
      },
    },
  );
}

test("relation rule carries askParentAuthorsAsEditors, false by default", () => {
  let profile = {
    parentUri: {
      relations: [
        { childType: "bookSection", parentType: "book" },
        {
          childType: "encyclopediaArticle",
          parentType: "book",
          askParentAuthorsAsEditors: true,
        },
      ],
    },
  };
  const rules = loadRules(() => profile);

  assert.equal(
    rules.getRelationRuleByTypes("bookSection", "book")
      .askParentAuthorsAsEditors,
    false,
  );
  assert.equal(
    rules.getRelationRuleByTypes("encyclopediaArticle", "book")
      .askParentAuthorsAsEditors,
    true,
  );

  // Only the boolean true switches it on; a stray string does not.
  profile = {
    parentUri: {
      relations: [
        {
          childType: "bookSection",
          parentType: "book",
          askParentAuthorsAsEditors: "true",
        },
      ],
    },
  };
  assert.equal(
    rules.getRelationRuleByTypes("bookSection", "book")
      .askParentAuthorsAsEditors,
    false,
  );
});

test("relation rule for a child item carries askParentAuthorsAsEditors", () => {
  const profile = {
    parentUri: {
      relations: [
        {
          childType: "bookSection",
          parentType: "book",
          askParentAuthorsAsEditors: true,
        },
      ],
    },
  };
  const rules = loadRules(() => profile);
  const child = {
    itemTypeID: 2,
    itemType: "bookSection",
    isRegularItem: () => true,
  };
  const rule = rules.getRelationRuleForChildItem(child);
  assert.ok(rule, "rule for the child item");
  assert.equal(rule.askParentAuthorsAsEditors, true);
});

test("validator accepts a boolean askParentAuthorsAsEditors and warns otherwise", () => {
  const validator = loadModule("src/config/profileValidator.ts");
  const build = (value) =>
    JSON.stringify({
      parentUri: {
        relations: [
          {
            childType: "bookSection",
            parentType: "book",
            askParentAuthorsAsEditors: value,
          },
        ],
      },
    });

  for (const value of [true, false]) {
    const result = validator.parseAndValidateProfileJSON(build(value));
    assert.equal(result.ok, true);
    assert.equal(
      result.validation.warnings.some((w) =>
        w.code.includes("ask-parent-authors"),
      ),
      false,
    );
  }

  const result = validator.parseAndValidateProfileJSON(build("ja"));
  const warning = result.validation.warnings.find(
    (w) =>
      w.code ===
      "parent-uri-relation-ask-parent-authors-as-editors-not-boolean",
  );
  assert.ok(warning, "warning for a non-boolean value");
  assert.equal(
    warning.path,
    "#/parentUri/relations/0/askParentAuthorsAsEditors",
  );
  assert.match(warning.message, /askParentAuthorsAsEditors/);
  assert.match(warning.message, /true, false/);
});
