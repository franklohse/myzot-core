import fs from "node:fs";
import path from "node:path";

const toolkitPath = path.resolve(
  process.cwd(),
  "node_modules",
  "zotero-plugin-toolkit",
  "dist",
  "index.js",
);

if (!fs.existsSync(toolkitPath)) {
  process.exit(0);
}

const source = fs.readFileSync(toolkitPath, "utf8");
const targetPattern =
  /if \(typeof ChromeUtils\.import === "undefined"\) return ChromeUtils\.importESModule\(path, \{ global: "contextual" \}\);/;
const replacementLine =
  'if (typeof ChromeUtils.importESModule === "function") return ChromeUtils.importESModule(path, { global: "contextual" });';

if (!targetPattern.test(source)) {
  process.exit(0);
}

const patched = source.replace(targetPattern, replacementLine);
fs.writeFileSync(toolkitPath, patched, "utf8");
