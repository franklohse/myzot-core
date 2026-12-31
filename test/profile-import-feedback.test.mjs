import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function loadFeedback() {
  const source = readFileSync(
    new URL("../src/modules/profileImportFeedback.ts", import.meta.url),
    "utf8",
  );
  const javascript = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  runInNewContext(javascript, { exports });
  return exports;
}

const feedback = loadFeedback();
// Ergebnisse stammen aus einem eigenen vm-Kontext; für deepEqual umkopieren.
const getProfileImportSuccessMessage = (input) =>
  JSON.parse(JSON.stringify(feedback.getProfileImportSuccessMessage(input)));

const base = {
  ok: true,
  profileId: "jura",
  profileName: "Jura",
  replacedStoredProfile: false,
  warnings: [],
};

test("new profile: is now active", () => {
  assert.deepEqual(getProfileImportSuccessMessage(base), {
    key: "profile-imported-active",
    args: { name: "Jura" },
  });
});

test("replaced profile: was updated and is active", () => {
  assert.deepEqual(
    getProfileImportSuccessMessage({ ...base, replacedStoredProfile: true }),
    { key: "profile-imported-updated", args: { name: "Jura" } },
  );
});

test("no success message on warnings or failure", () => {
  assert.equal(
    getProfileImportSuccessMessage({ ...base, warnings: ["x"] }),
    null,
  );
  assert.equal(getProfileImportSuccessMessage({ ...base, ok: false }), null);
  assert.equal(
    getProfileImportSuccessMessage({
      ...base,
      ok: false,
      replacedStoredProfile: true,
    }),
    null,
  );
});

test("falls back to the stored name, never to an empty text", () => {
  assert.deepEqual(
    getProfileImportSuccessMessage({ ...base, profileName: "  " }).args,
    { name: "jura" },
  );
  assert.equal(
    getProfileImportSuccessMessage({ ...base, profileName: "", profileId: "" }),
    null,
  );
});
