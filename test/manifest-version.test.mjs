// The plugin supports Zotero 11 only. Zotero compares versions like
// Firefox (nsIVersionComparator): parts separated by ".", each part read as
// number, string, number, string; a missing part counts as 0; a part with a
// string ("0-beta") sorts before the same part without one ("0").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { URL } from "node:url";
import { loadModule } from "./module-loader.mjs";

function parsePart(part) {
  if (part === "*") return [Infinity, "", 0, ""];
  const match = /^(-?\d*)([^-\d]*)(-?\d*)(.*)$/.exec(part ?? "");
  const number = (text) => (text ? parseInt(text, 10) : 0);
  return [number(match[1]), match[2], number(match[3]), match[4]];
}

function compareStrings(a, b) {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a < b ? -1 : 1;
}

function compareVersions(a, b) {
  const left = a.split(".");
  const right = b.split(".");
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const x = parsePart(left[i]);
    const y = parsePart(right[i]);
    const result =
      Math.sign(x[0] - y[0]) ||
      compareStrings(x[1], y[1]) ||
      Math.sign(x[2] - y[2]) ||
      compareStrings(x[3], y[3]);
    if (result) return result;
  }
  return 0;
}

const { strict_min_version: min, strict_max_version: max } = JSON.parse(
  readFileSync(new URL("../addon/manifest.json", import.meta.url), "utf8"),
).applications.zotero;

const accepted = (version) =>
  compareVersions(version, min) >= 0 && compareVersions(version, max) <= 0;

test("the manifest accepts Zotero 11.0 and later 11.x releases only", () => {
  assert.equal(min, "11.0");
  assert.equal(max, "11.*");
  for (const version of ["11.0", "11.0.1", "11.1.2", "11.999.1"]) {
    assert.equal(accepted(version), true, version);
  }
  for (const version of [
    "9.999",
    "10.0",
    "10.0.11",
    "10.0-beta.3+abc",
    "10.1.2",
    "10.999",
    "10.1000.1",
    "11.0-beta.1",
    "12.0",
  ]) {
    assert.equal(accepted(version), false, version);
  }
});

const read = (name) =>
  readFileSync(new URL("../" + name, import.meta.url), "utf8");
const pkg = JSON.parse(read("package.json"));
const config = loadModule(
  "zotero-plugin.config.ts",
  { process: { env: { NODE_ENV: "production" } } },
  {
    "zotero-plugin-scaffold": { defineConfig: (value) => value },
    "./package.json": { __esModule: true, default: pkg },
  },
).default;

test("package, lock file, XPI name and update channel agree on the release", () => {
  const lock = JSON.parse(read("package-lock.json"));
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.ok(compareVersions(pkg.version, "0.9.0") >= 0);
  assert.equal(pkg.version, lock.version);
  assert.equal(pkg.version, lock.packages[""].version);
  assert.equal(config.xpiName, `myzot-${pkg.version}`);
  assert.ok(config.xpiDownloadLink.endsWith("/v{{version}}/{{xpiName}}.xpi"));
  assert.ok(config.updateURL.endsWith("/release/update.json"));
});

test("XPI assets include the original AGPL and complete toolkit notices", () => {
  // LICENSE is a direct asset, not a second copy maintained under addon/.
  assert.ok(config.build.assets.includes("LICENSE"));
  assert.ok(config.build.assets.includes("addon/**/*.*"));
  const license = read("LICENSE");
  assert.match(license, /GNU AFFERO GENERAL PUBLIC LICENSE/);
  assert.match(license, /END OF TERMS AND CONDITIONS/);
  const notices = read("addon/THIRD-PARTY-NOTICES.txt");
  const version = pkg.dependencies["zotero-plugin-toolkit"];
  const toolkit = JSON.parse(
    read("node_modules/zotero-plugin-toolkit/package.json"),
  );
  assert.equal(toolkit.version, version);
  assert.ok(notices.includes(`zotero-plugin-toolkit ${version}\n`));
  const mit = read("node_modules/zotero-plugin-toolkit/LICENSE");
  assert.ok(notices.includes("Copyright © 2022 <copyright windingwind>"));
  assert.ok(
    notices.includes(mit),
    "the entire installed MIT license must be preserved",
  );
  assert.ok(notices.includes("zotero-plugin-template (AGPL-3.0)"));
  const trademark =
    "Zotero is a registered trademark of the Corporation for Digital Scholarship. MyZot is an independent project and is not affiliated with or endorsed by the Corporation for Digital Scholarship.";
  assert.ok(notices.includes(trademark));
  assert.ok(read("README.md").includes(trademark));
});
