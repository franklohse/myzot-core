// Public guard: checks the files tracked by git, and new files that are not
// ignored, against an allowlist.
//
// - Profiles (*.profile.json) only as addon/default.profile.json.
// - Citation styles (*.csl) nowhere.
// - Under docs/ only the files listed in ALLOWED_DOCS.
// - No local environment files (.env, .env.*), except .env.example.
// - Optionally further patterns from a local, unversioned file
//   (.git/info/private-guard-patterns), one glob per line, "#" for comments.
//   A pattern without "/" matches the file name in any folder; "**" matches
//   any number of folders; a trailing "/" matches everything below a folder.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const ALLOWED_PROFILES = new Set(["addon/default.profile.json"]);
const ALLOWED_DOCS = new Set([
  "docs/README.md",
  "docs/bedienungsanleitung.md",
  "docs/eigenes-profil.md",
  "docs/juristisch-zitieren.md",
  "docs/profile-format-reference.md",
]);
const LOCAL_PATTERNS_FILE = "info/private-guard-patterns";

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" });
}

function getTrackedFiles() {
  // Tracked files and new files git would offer to add (not ignored).
  return git("ls-files", "-z", "--cached", "--others", "--exclude-standard")
    .split("\0")
    .filter(Boolean)
    .map((file) => file.replace(/\\/g, "/"));
}

function escapeRegExp(text) {
  return text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

/** Turns a glob line into a regular expression for paths with "/". */
function globToRegExp(pattern) {
  let glob = pattern.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (glob.endsWith("/")) {
    glob += "**";
  }
  if (!glob.includes("/")) {
    glob = `**/${glob}`;
  }
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    if (char === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        source += "(?:.*/)?";
        i += 2;
      } else {
        source += ".*";
        i += 1;
      }
    } else if (char === "*") {
      source += "[^/]*";
    } else if (char === "?") {
      source += "[^/]";
    } else {
      source += escapeRegExp(char);
    }
  }
  return new RegExp(`^${source}$`, "i");
}

function readLocalPatterns() {
  let file;
  try {
    file = git("rev-parse", "--git-path", LOCAL_PATTERNS_FILE).trim();
  } catch {
    return [];
  }
  if (!file || !existsSync(file)) {
    return [];
  }
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => ({ line, rx: globToRegExp(line) }));
}

/** Why a tracked file must not be public, or "" if it may. */
function getViolation(file, localPatterns = []) {
  const lower = file.toLowerCase();
  const base = path.posix.basename(lower);
  if (/^\.env(?:\..*)?$/.test(base) && base !== ".env.example") {
    return "lokale Umgebungsdatei";
  }
  if (lower.endsWith(".profile.json") && !ALLOWED_PROFILES.has(file)) {
    return "Profil; erlaubt ist nur addon/default.profile.json";
  }
  if (lower.endsWith(".csl")) {
    return "Zitierstil";
  }
  if (lower.startsWith("docs/") && !ALLOWED_DOCS.has(file)) {
    return "nicht freigegebene Datei unter docs/";
  }
  const local = localPatterns.find(({ rx }) => rx.test(file));
  return local ? "lokales Muster" : "";
}

const localPatterns = readLocalPatterns();
const violations = getTrackedFiles()
  .map((file) => ({ file, reason: getViolation(file, localPatterns) }))
  .filter(({ reason }) => reason);

if (violations.length > 0) {
  console.error("❌ Nicht freigegebene Dateien im Public-Repo gefunden:");
  for (const { file, reason } of violations) {
    console.error(` - ${file} (${reason})`);
  }
  process.exit(1);
}

console.log(
  `✅ Public-Guard: nur freigegebene Dateien im Tracking${
    localPatterns.length ? ` (lokale Muster: ${localPatterns.length})` : ""
  }.`,
);
