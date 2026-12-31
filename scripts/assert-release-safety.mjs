import { readFileSync } from "node:fs";

const PREFS_FILE = "addon/prefs.js";

function fail(message) {
  console.error(`❌ Release-Guard: ${message}`);
  process.exit(1);
}

function readPrefsFile() {
  try {
    return readFileSync(PREFS_FILE, "utf8");
  } catch (error) {
    fail(
      error instanceof Error
        ? `Konnte ${PREFS_FILE} nicht lesen: ${error.message}`
        : `Konnte ${PREFS_FILE} nicht lesen.`,
    );
  }
}

function assertEmptyStringPref(source, prefKey) {
  const pattern = new RegExp(`pref\\("${prefKey}"\\s*,\\s*"([^"]*)"\\s*\\);`);
  const match = source.match(pattern);

  if (!match) {
    fail(`Pflicht-Pref fehlt oder hat ungueltiges Format: ${prefKey}`);
  }

  const value = String(match[1] || "").trim();
  if (value) {
    fail(
      `Pref ${prefKey} muss im Release-Default leer sein, ist aber '${value}'.`,
    );
  }
}

const prefsSource = readPrefsFile();

assertEmptyStringPref(prefsSource, "devLiveProfilePath");
assertEmptyStringPref(prefsSource, "devLiveCslPath");

console.log("✅ Release-Guard: Dev-Live-Override-Defaults sind leer.");
