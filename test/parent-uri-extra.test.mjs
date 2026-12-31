import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { URL } from "node:url";

import { loadModule } from "./reconcile-helpers.mjs";

const extra = loadModule("src/modules/parentUriExtra.ts");
const plain = (value) => JSON.parse(JSON.stringify(value));
const read = (text) => plain(extra.extractParentURIsFromText(text));

test("parent links in Extra are read once each, in order", () => {
  for (const text of [
    undefined,
    null,
    "",
    " \n ",
    "parent-uri:",
    "x parent-uri: a",
    "parent-uri: a b",
    // An empty link must not take the next line as its value.
    "parent-uri:\nhttp://zotero.org/users/1/items/A",
    "parent-uri: \r\nB",
  ]) {
    assert.deepEqual(read(text), [], JSON.stringify(text));
  }
  assert.deepEqual(read("parent-uri: a"), ["a"]);
  assert.deepEqual(read("\n\n  parent-uri: a\n"), ["a"]);
  assert.deepEqual(read("Genre: Urteil\r\n PARENT-URI : a \r\nDOI: 1"), ["a"]);
  assert.deepEqual(read("parent-uri:\u00a0a\t"), ["a"]);
  assert.deepEqual(read("parent-uri: b\nparent-uri: a\nparent-uri: b"), [
    "b",
    "a",
  ]);
  // Calls must not depend on each other.
  assert.deepEqual(read("parent-uri: a"), ["a"]);
  assert.deepEqual(read("parent-uri: a"), ["a"]);
});

test("repeated parent lines stay visible where they matter", () => {
  assert.deepEqual(
    plain(extra.listParentURILines("parent-uri: a\nDOI: 1\nparent-uri: a")),
    ["a", "a"],
  );
  assert.deepEqual(plain(extra.listParentURILines(null)), []);
});

test("the parent link of an entry is read from its Extra field", () => {
  const item = {
    getField: (field) => (field === "extra" ? "parent-uri: a" : ""),
  };
  assert.deepEqual(plain(extra.getParentURIsFromItem(item)), ["a"]);
  assert.deepEqual(
    plain(extra.getParentURIsFromItem({ getField: () => "" })),
    [],
  );
});

test("a parent link is appended without touching other lines", () => {
  assert.equal(extra.appendParentURIToExtra("", "a"), "parent-uri: a");
  assert.equal(extra.appendParentURIToExtra(" \n", "a"), "parent-uri: a");
  assert.equal(
    extra.appendParentURIToExtra("  Genre: Urteil\n\n", "a"),
    "  Genre: Urteil\nparent-uri: a",
  );
  assert.equal(
    extra.appendParentURIToExtra("parent-uri: a", "b"),
    "parent-uri: a\nparent-uri: b",
  );
});

test("setting the parent link replaces all earlier ones, also invalid ones", () => {
  assert.equal(extra.setParentURIInExtra("", "n"), "parent-uri: n");
  assert.equal(
    extra.setParentURIInExtra("parent-uri: a\nparent-uri: b", "n"),
    "parent-uri: n",
  );
  assert.equal(
    extra.setParentURIInExtra(
      "Genre: Urteil\nparent-uri: a\n\nparent-uri:\nDOI: 1\n parent-uri: a b\n",
      "n",
    ),
    "Genre: Urteil\n\nDOI: 1\nparent-uri: n",
  );
  assert.equal(
    extra.setParentURIInExtra("Genre: Urteil\n\nDOI: 1", "n"),
    "Genre: Urteil\n\nDOI: 1\nparent-uri: n",
  );
});

test("taking the parent link away removes its lines and nothing else", () => {
  assert.equal(extra.removeParentURIFromExtra(""), "");
  assert.equal(extra.removeParentURIFromExtra(undefined), "");
  assert.equal(extra.removeParentURIFromExtra("parent-uri: a"), "");
  assert.equal(
    extra.removeParentURIFromExtra("parent-uri: a\nparent-uri: b\n"),
    "",
  );
  // No gap is left where a line was.
  assert.equal(
    extra.removeParentURIFromExtra("Genre: Urteil\nparent-uri: a\nDOI: 1"),
    "Genre: Urteil\nDOI: 1",
  );
  assert.equal(
    extra.setParentURIInExtra("Genre: Urteil\nparent-uri: a\nDOI: 1", "n"),
    "Genre: Urteil\nDOI: 1\nparent-uri: n",
  );
  // Empty lines of the user stay; invalid parent lines go as well.
  assert.equal(
    extra.removeParentURIFromExtra(
      "Genre: Urteil\n\n PARENT-URI : a\nparent-uri:\nDOI: 1\nparent-uri: a b\n\n",
    ),
    "Genre: Urteil\n\nDOI: 1",
  );
  assert.equal(
    extra.removeParentURIFromExtra("Genre: Urteil\r\nparent-uri: a\r\nDOI: 1"),
    "Genre: Urteil\r\nDOI: 1",
  );
  // A line that only mentions the words is no parent line.
  assert.equal(
    extra.removeParentURIFromExtra("Notiz: parent-uri: a"),
    "Notiz: parent-uri: a",
  );
  assert.deepEqual(
    read(extra.removeParentURIFromExtra("x\nparent-uri: a\ny\nparent-uri: b")),
    [],
  );
});

test("a line of Extra is recognised as parent link even when it is invalid", () => {
  assert.equal(extra.isParentURILine("parent-uri: a"), true);
  assert.equal(extra.isParentURILine("  Parent-URI :"), true);
  assert.equal(extra.isParentURILine("DOI: parent-uri: a"), false);
});

test("no module keeps its own copy of the parent link pattern", () => {
  const root = new URL("../src/", import.meta.url);
  const offenders = [];
  for (const entry of readdirSync(root, { recursive: true })) {
    const name = String(entry).replaceAll("\\", "/");
    if (!name.endsWith(".ts") || name === "modules/parentUriExtra.ts") {
      continue;
    }
    const source = readFileSync(new URL(name, root), "utf8");
    if (/parent-uri(\\s|\[)/.test(source) || /`parent-uri: \$/.test(source)) {
      offenders.push(name);
    }
  }
  assert.deepEqual(offenders, []);
});
