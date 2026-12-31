import { LabelConfig } from "../labels/labelTypes";
import { getPref } from "../utils/prefs";
import { getString } from "../utils/locale";
import { adaptProfileToLabelConfig } from "./profileAdapter";
import { LabelProfile } from "./profileTypes";
import { parseAndValidateProfileJSON } from "./profileValidator";

export const DEFAULT_PROFILE_ID = "default";
const PROFILE_ID_RE = /^[A-Za-z0-9_-]+$/;
const DEV_LIVE_PROFILE_PATH_PREF_KEY = "devLiveProfilePath";

export interface LoadedProfileSuccess {
  ok: true;
  profileId: string;
  sourceURL: string;
  profile: LabelProfile;
  labelConfig: LabelConfig;
  warnings: string[];
}

export interface LoadedProfileFailure {
  ok: false;
  profileId: string;
  sourceURL: string;
  errors: string[];
  warnings: string[];
}

export type LoadedProfileResult = LoadedProfileSuccess | LoadedProfileFailure;

export function normalizeProfileId(value: unknown): string | null {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized || !PROFILE_ID_RE.test(normalized)) {
    return null;
  }
  return normalized;
}

function buildProfileURL(profileId: string) {
  if (profileId === DEFAULT_PROFILE_ID) {
    return `${rootURI}default.profile.json`;
  }
  return `${rootURI}profiles/${profileId}.profile.json`;
}

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function decodeUnknownTextContent(value: unknown) {
  if (typeof value === "string") {
    return value;
  }

  if (value instanceof Uint8Array) {
    return new TextDecoder().decode(value);
  }

  if (value && typeof value === "object" && "byteLength" in value) {
    try {
      return new TextDecoder().decode(new Uint8Array(value as ArrayBuffer));
    } catch (_error) {
      return "";
    }
  }

  return "";
}

function getDevLiveProfilePath() {
  if (__env__ !== "development") {
    return "";
  }

  try {
    return normalizeText(getPref(DEV_LIVE_PROFILE_PATH_PREF_KEY));
  } catch (_error) {
    return "";
  }
}

function formatIssues(
  issues: Array<{ path: string; message: string }>,
  fallbackPrefix: string,
) {
  return issues.map((issue) => {
    const prefix = issue.path ? `${issue.path}: ` : fallbackPrefix;
    return `${prefix}${issue.message}`;
  });
}

function parseProfileJSON(
  jsonText: string,
):
  | Pick<LoadedProfileSuccess, "profile" | "labelConfig" | "warnings">
  | Pick<LoadedProfileFailure, "errors" | "warnings"> {
  const parseResult = parseAndValidateProfileJSON(String(jsonText || ""));

  const warnings = formatIssues(
    parseResult.validation.warnings,
    `${getString("profile-warning-prefix")} `,
  );
  if (!parseResult.ok) {
    return {
      errors: formatIssues(
        parseResult.validation.errors,
        `${getString("profile-error-prefix")} `,
      ),
      warnings,
    };
  }

  const profile = parseResult.profile || {};
  const labelConfig = adaptProfileToLabelConfig(profile);

  return {
    profile,
    labelConfig,
    warnings,
  };
}

export async function loadDevLiveProfile(): Promise<LoadedProfileResult | null> {
  const devLiveProfilePath = getDevLiveProfilePath();
  if (!devLiveProfilePath) {
    return null;
  }
  try {
    const jsonFromFile = await Zotero.File.getContentsAsync(
      devLiveProfilePath,
      "utf-8",
    );
    const parsed = parseProfileJSON(decodeUnknownTextContent(jsonFromFile));
    if ("errors" in parsed) {
      return {
        ok: false,
        profileId: "",
        sourceURL: devLiveProfilePath,
        errors: parsed.errors,
        warnings: parsed.warnings,
      };
    }
    const profileId = normalizeProfileId(parsed.profile.profileId);
    if (!profileId || profileId === DEFAULT_PROFILE_ID) {
      return {
        ok: false,
        profileId: profileId || "",
        sourceURL: devLiveProfilePath,
        errors: [getString("profile-dev-id")],
        warnings: parsed.warnings,
      };
    }
    return {
      ok: true,
      profileId,
      sourceURL: devLiveProfilePath,
      profile: parsed.profile,
      labelConfig: parsed.labelConfig,
      warnings: parsed.warnings,
    };
  } catch (error) {
    return {
      ok: false,
      profileId: "",
      sourceURL: devLiveProfilePath,
      errors: [
        error instanceof Error
          ? getString("profile-dev-load-error", {
              args: { error: error.message },
            })
          : getString("profile-dev-load-generic"),
      ],
      warnings: [],
    };
  }
}

async function readBundledText(url: string): Promise<unknown> {
  const file = Zotero.File as typeof Zotero.File & {
    getResourceAsync?: (url: string) => Promise<string>;
  };
  // An installed XPI has "@" in its jar: URL, which HTTP requests reject.
  if (typeof file.getResourceAsync === "function") {
    return file.getResourceAsync(url);
  }
  return file.getContentsFromURLAsync(url);
}

export async function loadProfileById(
  profileIdRaw: unknown,
): Promise<LoadedProfileResult> {
  const normalizedProfileId = normalizeProfileId(profileIdRaw);
  const profileId = normalizedProfileId || DEFAULT_PROFILE_ID;

  if (!normalizedProfileId) {
    return {
      ok: false,
      profileId,
      sourceURL: "",
      errors: [
        getString("profile-invalid-id", { args: { id: String(profileIdRaw) } }),
      ],
      warnings: [],
    };
  }

  const sourceURL = buildProfileURL(profileId);

  try {
    const jsonText = await readBundledText(sourceURL);
    const parsed = parseProfileJSON(String(jsonText || ""));
    if ("errors" in parsed) {
      return {
        ok: false,
        profileId,
        sourceURL,
        errors: parsed.errors,
        warnings: parsed.warnings,
      };
    }

    return {
      ok: true,
      profileId,
      sourceURL,
      profile: parsed.profile,
      labelConfig: parsed.labelConfig,
      warnings: parsed.warnings,
    };
  } catch (error) {
    return {
      ok: false,
      profileId,
      sourceURL,
      errors: [
        error instanceof Error
          ? getString("profile-load-error", { args: { error: error.message } })
          : getString("profile-load-error-generic"),
      ],
      warnings: [],
    };
  }
}
