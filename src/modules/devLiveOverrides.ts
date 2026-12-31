import {
  getActiveProfileId,
  getDevLiveProfileId,
  refreshDevLiveProfile,
  reloadActiveProfile,
} from "../config/profileStore";
import { getPref } from "../utils/prefs";
import { refreshProfileEffects } from "./profileEffects";

const DEV_LIVE_PROFILE_PATH_PREF_KEY = "devLiveProfilePath";
const DEV_LIVE_CSL_PATH_PREF_KEY = "devLiveCslPath";
const DEV_OVERRIDE_POLL_INTERVAL_MS = 1500;

let devOverridePollTimer: ReturnType<typeof setInterval> | null = null;
let devOverridePollInFlight = false;
let pollGeneration = 0;

let lastProfilePath = "";
let lastProfileMtimeMs: number | null = null;

let lastCslPath = "";
let lastCslMtimeMs: number | null = null;

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function isDevelopmentMode() {
  return __env__ === "development";
}

function getDevPathPref(prefKey: "devLiveProfilePath" | "devLiveCslPath") {
  if (!isDevelopmentMode()) {
    return "";
  }

  try {
    return normalizeText(getPref(prefKey));
  } catch (_error) {
    return "";
  }
}

function getFileMtimeMs(filePath: string): number | null {
  if (!filePath) {
    return null;
  }

  try {
    const file = (Zotero.File as any).pathToFile?.(filePath);
    if (!file || typeof file.exists !== "function" || !file.exists()) {
      return null;
    }

    const mtime = Number(file.lastModifiedTime);
    return Number.isFinite(mtime) ? mtime : null;
  } catch (_error) {
    return null;
  }
}

async function reloadProfileFromDevPath(filePath: string) {
  const generation = pollGeneration;
  if (!(await refreshDevLiveProfile()) || generation !== pollGeneration) {
    return;
  }
  if (getActiveProfileId() !== getDevLiveProfileId()) {
    return;
  }
  const profileReloaded = await reloadActiveProfile();
  if (generation !== pollGeneration) return;
  if (!profileReloaded) {
    Zotero.logError(
      new Error(
        `[LabelProfile] Dev-Live-Profil konnte nicht neu geladen werden (${filePath})`,
      ),
    );
    return;
  }

  refreshProfileEffects();
  Zotero.debug(`[LabelProfile] Dev-Live-Profil neu geladen: ${filePath}`);
}

async function reinstallStyleFromDevPath(filePath: string) {
  try {
    await Zotero.Styles.install({ file: filePath }, filePath, true);
    Zotero.debug(`[LabelProfile] Dev-Live-CSL neu installiert: ${filePath}`);
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

async function pollDevOverrides() {
  if (!isDevelopmentMode() || devOverridePollInFlight) {
    return;
  }

  devOverridePollInFlight = true;
  const generation = pollGeneration;

  try {
    const profilePath = getDevPathPref(DEV_LIVE_PROFILE_PATH_PREF_KEY);
    const cslPath = getDevPathPref(DEV_LIVE_CSL_PATH_PREF_KEY);

    if (!profilePath) {
      lastProfilePath = "";
      lastProfileMtimeMs = null;
    } else {
      const profilePathChanged = profilePath !== lastProfilePath;
      const mtimeMs = getFileMtimeMs(profilePath);

      if (mtimeMs !== null) {
        const profileChanged =
          profilePathChanged ||
          lastProfileMtimeMs === null ||
          mtimeMs !== lastProfileMtimeMs;

        if (profileChanged) {
          lastProfilePath = profilePath;
          lastProfileMtimeMs = mtimeMs;
          await reloadProfileFromDevPath(profilePath);
        }
      }
    }

    if (generation !== pollGeneration) return;
    if (!cslPath) {
      lastCslPath = "";
      lastCslMtimeMs = null;
    } else {
      const cslPathChanged = cslPath !== lastCslPath;
      const mtimeMs = getFileMtimeMs(cslPath);

      if (mtimeMs !== null) {
        const cslChanged =
          cslPathChanged ||
          lastCslMtimeMs === null ||
          mtimeMs !== lastCslMtimeMs;

        if (cslChanged) {
          lastCslPath = cslPath;
          lastCslMtimeMs = mtimeMs;
          await reinstallStyleFromDevPath(cslPath);
        }
      }
    }
  } finally {
    if (generation === pollGeneration) devOverridePollInFlight = false;
  }
}

export async function startDevLiveOverrides() {
  if (!isDevelopmentMode() || devOverridePollTimer) {
    return;
  }

  const generation = pollGeneration;
  await pollDevOverrides();
  if (generation !== pollGeneration || devOverridePollTimer) return;
  devOverridePollTimer = setInterval(() => {
    void pollDevOverrides();
  }, DEV_OVERRIDE_POLL_INTERVAL_MS);
}

export function stopDevLiveOverrides() {
  pollGeneration++;
  if (devOverridePollTimer) {
    clearInterval(devOverridePollTimer);
  }

  devOverridePollTimer = null;
  devOverridePollInFlight = false;

  lastProfilePath = "";
  lastProfileMtimeMs = null;
  lastCslPath = "";
  lastCslMtimeMs = null;
}
