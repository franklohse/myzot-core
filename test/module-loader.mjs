// Loads a TypeScript source module into a fresh VM context for unit tests.
// Same approach as loadModule() in beta-safety.test.mjs, shared by the
// newer test files so they do not each carry a copy.
import { readFileSync } from "node:fs";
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
      .map((line) => line.match(/^([a-z][\w-]*) = (.*)$/))
      .filter(Boolean)
      .map(([, key, value]) => [key, value.replace(/\r$/, "")]),
  );
}

const germanMessages = readMessages("de-DE");

export function testGetString(key, options = {}) {
  const message = germanMessages.get(key);
  if (!message) throw new Error(`Missing message: ${key}`);
  return message.replace(/\{\s*\$(\w+)\s*\}/g, (_, name) =>
    String(options.args?.[name] ?? `{ $${name} }`),
  );
}

export function loadModule(path, globals = {}, imports = {}) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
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
      if (name in imports) return imports[name];
      if (name === "../utils/locale") return { getString: testGetString };
      throw new Error(`Unexpected import: ${name}`);
    },
    ...globals,
  });
  return exports;
}
