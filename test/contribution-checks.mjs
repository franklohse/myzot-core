import assert from "node:assert/strict";
import { test } from "node:test";

// Share the real menu, rules, Zotero doubles and locale loader in beta-safety.
export function checkContributionCreation(
  setupChildCreation,
  COMMENTARY_RELATION,
  SECTION_RELATION,
  RELATION_TYPE_IDS,
  PARENT_URI,
) {
  const fullBook = {
    title: "Handbook",
    shortTitle: "HB",
    date: "2026",
    edition: "2",
  };

  test("both creation paths link the contribution first and then the main work", async () => {
    for (const relation of [COMMENTARY_RELATION, SECTION_RELATION]) {
      for (const supported of [true, false]) {
        const { Item, state, parent, create } = setupChildCreation({
          relations: [relation],
          fields: fullBook,
        });
        const calls = [];
        Item.prototype.addRelatedItem = function (item) {
          if (!supported) throw new Error("Unavailable");
          this.relatedItems ??= [];
          if (this.relatedItems.includes(item.key)) return false;
          calls.push([this, item, state.saves.length]);
          this.relatedItems.push(item.key);
          return true;
        };
        parent.key = "MAINWORK";
        Item.prototype.key = "NEWCHILD";
        const child = await create(relation.childType);
        assert.deepEqual(
          calls,
          supported
            ? [
                [child, parent, 0],
                [parent, child, 1],
              ]
            : [],
        );
        assert.deepEqual(
          state.saves.map(({ item }) => item),
          supported ? [child, parent] : [child],
        );
        if (supported)
          assert.equal(state.saves[1].options.skipDateModifiedUpdate, true);
        assert.equal(child.getField("extra"), `parent-uri: ${PARENT_URI}`);
      }
    }
  });

  test("creation messages use current profile labels and localized Zotero types", async () => {
    for (const relation of [COMMENTARY_RELATION, SECTION_RELATION]) {
      const { globals, state, create, parent } = setupChildCreation({
        relations: [relation],
      });
      globals.labels = { itemTypeLabels: { book: "Handbuch" } };
      state.selected = [];
      await create(relation.childType);
      assert.match(state.alerts.pop(), /Handbuch/);
      state.selected = [parent];
      state.profile = {};
      await create(relation.childType);
      const message = state.alerts.pop();
      assert.match(message, /Handbuch/);
      assert.ok(
        message.includes(`Type ${RELATION_TYPE_IDS[relation.childType]}`),
      );
      state.profile = { parentUri: { relations: [relation] } };
      globals.labels.itemTypeLabels[relation.childType] = "Kapitel";
      globals.Zotero.ItemTypes.getID = () => false;
      await create(relation.childType);
      assert.match(state.alerts.pop(), /Kapitel/);
    }
  });

  test("native conversion restores identity and passes through a later extension", async () => {
    const { pane, native, state } = setupChildCreation({
      relations: [SECTION_RELATION],
    });
    const original = pane.duplicateAndConvertSelectedItem;
    native.installNativeBookSectionCommandPatch();
    native.uninstallNativeBookSectionCommandPatch();
    assert.equal(pane.duplicateAndConvertSelectedItem, original);
    native.installNativeBookSectionCommandPatch();
    const previous = pane.duplicateAndConvertSelectedItem;
    const other = () => previous.call(pane);
    pane.duplicateAndConvertSelectedItem = other;
    native.uninstallNativeBookSectionCommandPatch();
    assert.equal(pane.duplicateAndConvertSelectedItem, other);
    assert.equal(await other(), "native result");
    assert.equal(state.created.length, 0);
  });

  function withAuthors(relation, answer = 0) {
    const setup = setupChildCreation({
      relations: [{ ...relation, askParentAuthorsAsEditors: true }],
      fields: fullBook,
      creators: [
        {
          creatorTypeID: 8,
          lastName: "Institute",
          firstName: "",
          fieldMode: 1,
        },
        { creatorTypeID: 11, firstName: "M", lastName: "K", fieldMode: 0 },
        { creatorTypeID: 8, firstName: "A", lastName: "B", fieldMode: 0 },
      ],
    });
    const { globals } = setup;
    globals.Zotero.Libraries = { get: () => ({ editable: true }) };
    globals.Zotero.CreatorTypes.getID = (name) =>
      name === "editor" ? 10 : false;
    const questions = [];
    Object.assign(globals.Services.prompt, {
      BUTTON_POS_0: 1,
      BUTTON_POS_1: 256,
      BUTTON_TITLE_IS_STRING: 127,
      BUTTON_POS_1_DEFAULT: 16777216,
      confirmEx(...args) {
        questions.push(args);
        return answer;
      },
    });
    return { ...setup, questions };
  }

  test("both paths ask only on opt-in, preserving single-field names, order and other roles", async () => {
    for (const relation of [COMMENTARY_RELATION, SECTION_RELATION]) {
      const { parent, create, questions, state } = withAuthors(relation);
      const [first, other, last] = parent.creators;
      const child = await create(relation.childType);
      assert.equal(questions.length, 1);
      assert.match(questions[0][2], /Handbook/);
      assert.equal(questions[0][4], "Als Herausgeber eintragen");
      assert.equal(questions[0][5], "Unverändert lassen");
      assert.deepEqual(parent.creators, [
        { ...first, creatorTypeID: 10 },
        other,
        { ...last, creatorTypeID: 10 },
      ]);
      assert.deepEqual(
        state.saves.map(({ item }) => item),
        [parent, child],
      );
      assert.equal(
        child.creators.length,
        relation === SECTION_RELATION ? 2 : 0,
      );
    }
  });

  test("declining or escaping is remembered across entry types until shutdown", async () => {
    for (const answer of [1, -1]) {
      const { state, parent, create, questions, native } = withAuthors(
        COMMENTARY_RELATION,
        answer,
      );
      const original = parent.creators;
      await create("encyclopediaArticle");
      state.profile.parentUri.relations.push({
        ...SECTION_RELATION,
        askParentAuthorsAsEditors: true,
      });
      await native.createBookSectionFromParent(parent, {});
      assert.equal(questions.length, 1);
      assert.equal(parent.creators, original);
      assert.equal(state.saves.length, 2);
      assert.ok(state.saves.every(({ item }) => item !== parent));
      native.uninstallNativeBookSectionCommandPatch();
      await create("encyclopediaArticle");
      assert.equal(questions.length, 2);
      parent.id = 2;
      await create("encyclopediaArticle");
      assert.equal(questions.length, 3);
    }
  });

  test("no role prompt without permission, an author, or an explicit opt-in", async () => {
    for (const change of [
      ({ globals }) =>
        (globals.Zotero.Libraries.get = () => ({ editable: false })),
      ({ globals }) => (globals.Zotero.Libraries.get = () => false),
      ({ parent }) =>
        parent.creators.push({ creatorTypeID: 10, lastName: "K" }),
      ({ parent }) => (parent.creators = [parent.creators[1]]),
      ({ state }) =>
        delete state.profile.parentUri.relations[0].askParentAuthorsAsEditors,
      ({ state }) =>
        (state.profile.parentUri.relations[0].askParentAuthorsAsEditors = false),
    ]) {
      const setup = withAuthors(SECTION_RELATION);
      change(setup);
      await setup.create("bookSection");
      assert.equal(setup.questions.length, 0);
      assert.equal(setup.state.saves.length, 1);
      assert.notEqual(setup.state.saves[0].item, setup.parent);
    }
  });

  test("saving roles can fail without leaking unsaved changes or losing a contribution", async () => {
    for (const throws of [true, false]) {
      const { parent, create, state, questions } =
        withAuthors(SECTION_RELATION);
      const original = JSON.parse(JSON.stringify(parent.creators));
      parent.saveTx = async () => {
        if (throws) throw new Error("Save refused");
        return false;
      };
      const child = await create("bookSection");
      assert.deepEqual(parent.creators, original);
      assert.match(state.alerts[0], /nicht speichern/);
      assert.equal(state.saves[0].item, child);
      await create("bookSection");
      assert.equal(questions.length, 1);
    }
  });
}
