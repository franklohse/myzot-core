import { LabelConfig } from "../labels/labelTypes";
import { getPref, setPref } from "../utils/prefs";
import { getString } from "../utils/locale";
import {
  DEFAULT_PROFILE_ID,
  loadDevLiveProfile,
  loadProfileById,
  LoadedProfileSuccess,
  normalizeProfileId,
} from "./profileLoader";
import {
  adaptProfileToLabelConfig,
  createEmptyLabelConfig,
} from "./profileAdapter";
import { LabelProfile, ProfileValidationIssue } from "./profileTypes";
import {
  buildCompleteProfileForExport,
  createExportIdentity,
  formatProfileJSONForExport,
  readZoteroItemTypeCatalog,
  ZOTERO_CATALOG_ERROR_NAME,
} from "./profileExport";
import {
  parseAndValidateProfileJSON,
  validateProfileObject,
} from "./profileValidator";

const CUSTOM_PROFILES_PREF_KEY = "customProfilesJSON";
const BUILTIN_PROFILES: Array<{ profileId: string; profileName: string }> = [
  { profileId: DEFAULT_PROFILE_ID, profileName: "Zotero Standard" },
];
const BUILTIN_PROFILE_IDS = new Set(
  BUILTIN_PROFILES.map((profile) => profile.profileId),
);

function isBuiltinProfileId(profileId: string) {
  return BUILTIN_PROFILE_IDS.has(profileId);
}

type StoredCustomProfiles = Record<string, LabelProfile>;

type RuntimeProfileLoadResult =
  | {
      ok: true;
      profileId: string;
      profile: LabelProfile;
      labelConfig: LabelConfig;
      warnings: string[];
      source: "builtin" | "custom" | "development";
    }
  | {
      ok: false;
      profileId: string;
      errors: string[];
      warnings: string[];
    };

export interface ProfileActivationResult {
  ok: boolean;
  requestedProfileId: string;
  activeProfileId: string;
  errors: string[];
  warnings: string[];
}

export interface ProfileImportResult {
  ok: boolean;
  profileId: string;
  /** Anzeigename des importierten Profils (leer, wenn nicht lesbar). */
  profileName: string;
  /** Ein gespeichertes Profil mit derselben Kennung wurde ersetzt. */
  replacedStoredProfile: boolean;
  /** Der Anwender wollte ein gespeichertes Profil nicht ersetzen. */
  cancelled?: boolean;
  errors: string[];
  warnings: string[];
}

/** Fragt, ob ein gespeichertes Profil durch die Datei ersetzt werden soll. */
export type ConfirmProfileReplace = (stored: {
  profileId: string;
  profileName: string;
}) => boolean | Promise<boolean>;

export interface ProfileExportResult {
  ok: boolean;
  profileId: string;
  jsonText: string;
  fileName: string;
  errors: string[];
}

export interface AvailableProfileEntry {
  profileId: string;
  profileName: string;
  source: "builtin" | "custom" | "development";
}

let profileStoreInitialized = false;
let activeProfileId = DEFAULT_PROFILE_ID;
let activeProfileRevision = 0;
let devLiveProfile: LoadedProfileSuccess | null = null;
let activeLabelConfig: LabelConfig = createEmptyLabelConfig();
let activeProfileDefinition: LabelProfile = {
  profileVersion: 1,
  profileId: DEFAULT_PROFILE_ID,
  profileName: "Zotero Standard",
  itemTypes: {},
};

function cloneLabelConfig(source: LabelConfig): LabelConfig {
  const fieldHelpByItemType = source.fieldHelpByItemType
    ? Object.fromEntries(
        Object.entries(source.fieldHelpByItemType).map(([itemType, fields]) => [
          itemType,
          { ...fields },
        ]),
      )
    : undefined;

  const itemTypeHelpByItemType = source.itemTypeHelpByItemType
    ? { ...source.itemTypeHelpByItemType }
    : undefined;

  const fieldLayoutByItemType = source.fieldLayoutByItemType
    ? Object.fromEntries(
        Object.entries(source.fieldLayoutByItemType).map(
          ([itemType, layout]) => [
            itemType,
            {
              order: Array.isArray(layout.order) ? [...layout.order] : [],
              hide: Array.isArray(layout.hide) ? [...layout.hide] : undefined,
            },
          ],
        ),
      )
    : undefined;

  const cloned: LabelConfig = {
    itemTypeLabels: { ...source.itemTypeLabels },
    itemTypeHelpByItemType,
    fieldLabelsGlobal: { ...source.fieldLabelsGlobal },
    fieldLabelsByItemType: Object.fromEntries(
      Object.entries(source.fieldLabelsByItemType).map(([itemType, fields]) => [
        itemType,
        { ...fields },
      ]),
    ),
    fieldHelpByItemType,
    fieldLayoutByItemType,
    creatorRoleTypeTooltip:
      normalizeText(source.creatorRoleTypeTooltip) || undefined,
    creatorTypeLabels: source.creatorTypeLabels
      ? { ...source.creatorTypeLabels }
      : undefined,
    creatorTypeLabelsByItemType: source.creatorTypeLabelsByItemType
      ? Object.fromEntries(
          Object.entries(source.creatorTypeLabelsByItemType).map(
            ([itemType, creatorMap]) => [itemType, { ...creatorMap }],
          ),
        )
      : undefined,
    creatorLayoutByItemType: source.creatorLayoutByItemType
      ? Object.fromEntries(
          Object.entries(source.creatorLayoutByItemType).map(
            ([itemType, layout]) => [itemType, { ...layout }],
          ),
        )
      : undefined,
  };

  if (
    !cloned.fieldHelpByItemType ||
    !Object.keys(cloned.fieldHelpByItemType).length
  ) {
    delete cloned.fieldHelpByItemType;
  }

  if (
    !cloned.itemTypeHelpByItemType ||
    !Object.keys(cloned.itemTypeHelpByItemType).length
  ) {
    delete cloned.itemTypeHelpByItemType;
  }

  if (
    !cloned.fieldLayoutByItemType ||
    !Object.keys(cloned.fieldLayoutByItemType).length
  ) {
    delete cloned.fieldLayoutByItemType;
  }

  if (!cloned.creatorRoleTypeTooltip) {
    delete cloned.creatorRoleTypeTooltip;
  }

  if (
    !cloned.creatorTypeLabels ||
    !Object.keys(cloned.creatorTypeLabels).length
  ) {
    delete cloned.creatorTypeLabels;
  }

  if (
    !cloned.creatorTypeLabelsByItemType ||
    !Object.keys(cloned.creatorTypeLabelsByItemType).length
  ) {
    delete cloned.creatorTypeLabelsByItemType;
  }

  if (
    !cloned.creatorLayoutByItemType ||
    !Object.keys(cloned.creatorLayoutByItemType).length
  ) {
    delete cloned.creatorLayoutByItemType;
  }

  return cloned;
}

function cloneProfile(profile: LabelProfile | null | undefined): LabelProfile {
  if (!profile || typeof profile !== "object") {
    return {};
  }

  try {
    return JSON.parse(JSON.stringify(profile)) as LabelProfile;
  } catch (_error) {
    return {};
  }
}

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function toIssueMessages(
  issues: Array<Pick<ProfileValidationIssue, "path" | "message">>,
) {
  return issues.map((issue) => {
    if (issue.path) {
      return `${issue.path}: ${issue.message}`;
    }
    return issue.message;
  });
}

function logMessages(
  prefix: string,
  messages: string[],
  level: "debug" | "error",
) {
  for (const message of messages) {
    const text = `[LabelProfile] ${prefix}: ${message}`;
    if (level === "error") {
      Zotero.logError(new Error(text));
    } else {
      Zotero.debug(text);
    }
  }
}

export async function refreshDevLiveProfile() {
  const result = await loadDevLiveProfile();
  if (!result) {
    devLiveProfile = null;
    return true;
  }
  if (!result.ok) {
    logMessages("Dev-Live-Profil laden fehlgeschlagen", result.errors, "error");
    logMessages(
      "Dev-Live-Profil laden fehlgeschlagen",
      result.warnings,
      "debug",
    );
    return false;
  }
  devLiveProfile = result;
  return true;
}

export function getDevLiveProfileId() {
  return devLiveProfile?.profileId || null;
}

function readCustomProfilesMap(strict = false): StoredCustomProfiles {
  const result: StoredCustomProfiles = Object.create(null);
  try {
    const raw = getPref(CUSTOM_PROFILES_PREF_KEY);
    if (raw === undefined || raw === null || raw === "") {
      return result;
    }
    if (typeof raw !== "string") {
      throw new Error(getString("profile-stored-format"));
    }
    if (!raw.trim()) {
      throw new Error(getString("profile-stored-empty"));
    }

    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(getString("profile-stored-object"));
    }

    for (const [rawProfileId, profile] of Object.entries(parsed)) {
      const profileId = normalizeProfileId(rawProfileId);
      if (
        !profileId ||
        !profile ||
        typeof profile !== "object" ||
        Array.isArray(profile)
      ) {
        if (strict) {
          throw new Error(
            getString("profile-stored-invalid", { args: { id: rawProfileId } }),
          );
        }
        continue;
      }
      if (isBuiltinProfileId(profileId)) {
        // Builtin IDs are reserved and cannot be overridden by custom profiles.
        if (strict) {
          throw new Error(
            getString("profile-stored-reserved", { args: { id: profileId } }),
          );
        }
        continue;
      }
      if (strict && Object.hasOwn(result, profileId)) {
        throw new Error(
          getString("profile-stored-duplicate", { args: { id: profileId } }),
        );
      }
      result[profileId] = cloneProfile(profile as LabelProfile);
    }

    return result;
  } catch (error) {
    if (strict) {
      throw error;
    }
    Zotero.logError(error as Error);
    return Object.create(null) as StoredCustomProfiles;
  }
}

function writeCustomProfilesMap(customProfiles: StoredCustomProfiles) {
  setPref(CUSTOM_PROFILES_PREF_KEY, JSON.stringify(customProfiles));
}

function createActivationResult(
  ok: boolean,
  requestedProfileId: string,
  errors: string[] = [],
  warnings: string[] = [],
): ProfileActivationResult {
  return {
    ok,
    requestedProfileId,
    activeProfileId,
    errors,
    warnings,
  };
}

function applyRuntimeProfile(
  result: Extract<RuntimeProfileLoadResult, { ok: true }>,
) {
  activeProfileRevision++;
  activeProfileId = result.profileId;
  activeLabelConfig = cloneLabelConfig(result.labelConfig);
  activeProfileDefinition = cloneProfile(result.profile);

  if (!normalizeProfileId(activeProfileDefinition.profileId)) {
    activeProfileDefinition.profileId = result.profileId;
  }
  if (!normalizeText(activeProfileDefinition.profileName)) {
    activeProfileDefinition.profileName = result.profileId;
  }
  if (!activeProfileDefinition.profileVersion) {
    activeProfileDefinition.profileVersion = 1;
  }

  logMessages(`Profil '${result.profileId}' geladen`, result.warnings, "debug");

  try {
    setPref("activeProfile", result.profileId);
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

function applyDefaultEmptyFallback() {
  activeProfileRevision++;
  activeProfileId = DEFAULT_PROFILE_ID;
  activeLabelConfig = createEmptyLabelConfig();
  activeProfileDefinition = {
    profileVersion: 1,
    profileId: DEFAULT_PROFILE_ID,
    profileName: "Zotero Standard",
    itemTypes: {},
  };

  try {
    setPref("activeProfile", DEFAULT_PROFILE_ID);
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

function getPreferredProfileId() {
  try {
    const fromPref = getPref("activeProfile");
    return normalizeProfileId(fromPref) || DEFAULT_PROFILE_ID;
  } catch (_error) {
    return DEFAULT_PROFILE_ID;
  }
}

async function loadRuntimeProfileById(
  profileIdRaw: unknown,
  customProfiles: StoredCustomProfiles,
): Promise<RuntimeProfileLoadResult> {
  const profileId = normalizeProfileId(profileIdRaw);
  if (!profileId) {
    return {
      ok: false,
      profileId: DEFAULT_PROFILE_ID,
      errors: [
        getString("profile-invalid-id", { args: { id: String(profileIdRaw) } }),
      ],
      warnings: [],
    };
  }

  if (isBuiltinProfileId(profileId)) {
    const loadedBuiltinProfile = await loadProfileById(profileId);
    if (!loadedBuiltinProfile.ok) {
      return {
        ok: false,
        profileId,
        errors: loadedBuiltinProfile.errors,
        warnings: loadedBuiltinProfile.warnings,
      };
    }

    return {
      ok: true,
      profileId,
      profile: cloneProfile(loadedBuiltinProfile.profile),
      labelConfig: loadedBuiltinProfile.labelConfig,
      warnings: loadedBuiltinProfile.warnings,
      source: "builtin",
    };
  }

  const customProfile = customProfiles[profileId];
  if (customProfile) {
    const validation = validateProfileObject(customProfile);
    if (!validation.isValid) {
      return {
        ok: false,
        profileId,
        errors: toIssueMessages(validation.errors),
        warnings: toIssueMessages(validation.warnings),
      };
    }

    return {
      ok: true,
      profileId,
      profile: cloneProfile(customProfile),
      labelConfig: adaptProfileToLabelConfig(customProfile),
      warnings: toIssueMessages(validation.warnings),
      source: "custom",
    };
  }

  if (devLiveProfile?.profileId === profileId) {
    return {
      ok: true,
      profileId,
      profile: cloneProfile(devLiveProfile.profile),
      labelConfig: cloneLabelConfig(devLiveProfile.labelConfig),
      warnings: devLiveProfile.warnings,
      source: "development",
    };
  }

  const loadedBuiltinProfile = await loadProfileById(profileId);
  if (!loadedBuiltinProfile.ok) {
    return {
      ok: false,
      profileId,
      errors: loadedBuiltinProfile.errors,
      warnings: loadedBuiltinProfile.warnings,
    };
  }

  return {
    ok: true,
    profileId,
    profile: cloneProfile(loadedBuiltinProfile.profile),
    labelConfig: loadedBuiltinProfile.labelConfig,
    warnings: loadedBuiltinProfile.warnings,
    source: "builtin",
  };
}

function createImportedProfileId(
  profile: LabelProfile,
  preferredProfileIdRaw?: unknown,
) {
  const fromPreferred = normalizeProfileId(preferredProfileIdRaw);
  if (fromPreferred) {
    return isBuiltinProfileId(fromPreferred)
      ? `${fromPreferred}-custom`
      : fromPreferred;
  }

  const fromProfile = normalizeProfileId(profile.profileId);
  if (fromProfile) {
    return isBuiltinProfileId(fromProfile)
      ? `${fromProfile}-custom`
      : fromProfile;
  }

  const fromName = normalizeText(profile.profileName)
    .toLocaleLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const fromNameNormalized = normalizeProfileId(fromName);
  if (fromNameNormalized) {
    return isBuiltinProfileId(fromNameNormalized)
      ? `${fromNameNormalized}-custom`
      : fromNameNormalized;
  }

  return `import-${Date.now().toString(36)}`;
}

export async function initializeLabelProfileStore() {
  if (profileStoreInitialized) {
    return;
  }

  await refreshDevLiveProfile();
  const customProfiles = readCustomProfilesMap();
  const preferredProfileId = getPreferredProfileId();
  const preferredResult = await loadRuntimeProfileById(
    preferredProfileId,
    customProfiles,
  );

  if (preferredResult.ok) {
    applyRuntimeProfile(preferredResult);
    profileStoreInitialized = true;
    return;
  }

  logMessages(
    `Profil laden fehlgeschlagen (${preferredResult.profileId})`,
    preferredResult.errors,
    "error",
  );
  logMessages(
    `Profil laden fehlgeschlagen (${preferredResult.profileId})`,
    preferredResult.warnings,
    "debug",
  );

  if (preferredProfileId !== DEFAULT_PROFILE_ID) {
    const defaultResult = await loadRuntimeProfileById(
      DEFAULT_PROFILE_ID,
      customProfiles,
    );
    if (defaultResult.ok) {
      applyRuntimeProfile(defaultResult);
      profileStoreInitialized = true;
      return;
    }

    logMessages(
      `Default-Profil laden fehlgeschlagen (${defaultResult.profileId})`,
      defaultResult.errors,
      "error",
    );
    logMessages(
      `Default-Profil laden fehlgeschlagen (${defaultResult.profileId})`,
      defaultResult.warnings,
      "debug",
    );
  }

  applyDefaultEmptyFallback();
  profileStoreInitialized = true;
}

export function getActiveLabelConfig() {
  return activeLabelConfig;
}

export function getActiveProfileId() {
  return activeProfileId;
}

export function getActiveProfileRevision() {
  return activeProfileRevision;
}

export function getActiveProfileDefinition() {
  return cloneProfile(activeProfileDefinition);
}

export function listAvailableProfiles(): AvailableProfileEntry[] {
  const entriesById = new Map<string, AvailableProfileEntry>();

  for (const builtin of BUILTIN_PROFILES) {
    const runtimeName =
      activeProfileId === builtin.profileId &&
      normalizeProfileId(activeProfileDefinition.profileId) ===
        builtin.profileId
        ? normalizeText(activeProfileDefinition.profileName)
        : "";

    entriesById.set(builtin.profileId, {
      profileId: builtin.profileId,
      profileName: runtimeName || builtin.profileName,
      source: "builtin",
    });
  }

  if (devLiveProfile) {
    entriesById.set(devLiveProfile.profileId, {
      profileId: devLiveProfile.profileId,
      profileName:
        (normalizeText(devLiveProfile.profile.profileName) ||
          devLiveProfile.profileId) + " (Live)",
      source: "development",
    });
  }

  const customProfiles = readCustomProfilesMap();
  for (const [profileId, profile] of Object.entries(customProfiles)) {
    const normalizedProfileId = normalizeProfileId(profileId);
    if (!normalizedProfileId) {
      continue;
    }
    if (isBuiltinProfileId(normalizedProfileId)) {
      continue;
    }

    entriesById.set(normalizedProfileId, {
      profileId: normalizedProfileId,
      profileName: normalizeText(profile.profileName) || normalizedProfileId,
      source: "custom",
    });
  }

  if (!entriesById.has(activeProfileId)) {
    entriesById.set(activeProfileId, {
      profileId: activeProfileId,
      profileName:
        normalizeText(activeProfileDefinition.profileName) || activeProfileId,
      source: isBuiltinProfileId(activeProfileId) ? "builtin" : "custom",
    });
  }

  const entries = Array.from(entriesById.values());
  entries.sort((a, b) => {
    if (a.profileId === DEFAULT_PROFILE_ID) {
      return -1;
    }
    if (b.profileId === DEFAULT_PROFILE_ID) {
      return 1;
    }

    return a.profileName.localeCompare(b.profileName, undefined, {
      sensitivity: "base",
    });
  });

  return entries;
}

export async function setActiveProfileWithResult(
  profileIdRaw: unknown,
): Promise<ProfileActivationResult> {
  const customProfiles = readCustomProfilesMap();
  const result = await loadRuntimeProfileById(profileIdRaw, customProfiles);

  if (!result.ok) {
    logMessages(
      `Profil aktivieren fehlgeschlagen (${result.profileId})`,
      result.errors,
      "error",
    );
    logMessages(
      `Profil aktivieren fehlgeschlagen (${result.profileId})`,
      result.warnings,
      "debug",
    );
    return createActivationResult(
      false,
      String(profileIdRaw || ""),
      result.errors,
      result.warnings,
    );
  }

  applyRuntimeProfile(result);
  profileStoreInitialized = true;
  return createActivationResult(true, result.profileId, [], result.warnings);
}

export async function reloadActiveProfile() {
  const result = await setActiveProfileWithResult(activeProfileId);
  return result.ok;
}

export async function importProfileFromJSONText(
  jsonText: string,
  preferredProfileIdRaw?: unknown,
  confirmReplace?: ConfirmProfileReplace,
): Promise<ProfileImportResult> {
  const parseResult = parseAndValidateProfileJSON(jsonText);
  const warnings = toIssueMessages(parseResult.validation.warnings);

  if (!parseResult.ok) {
    return {
      ok: false,
      profileId: "",
      profileName: "",
      replacedStoredProfile: false,
      errors: toIssueMessages(parseResult.validation.errors),
      warnings,
    };
  }

  const profile = cloneProfile(parseResult.profile);
  const profileId = createImportedProfileId(profile, preferredProfileIdRaw);

  profile.profileId = profileId;
  if (!profile.profileVersion) {
    profile.profileVersion = 1;
  }
  if (!normalizeText(profile.profileName)) {
    profile.profileName = profileId;
  }

  const profileName = normalizeText(profile.profileName);
  let replacedStoredProfile: boolean;

  if (confirmReplace) {
    let stored: LabelProfile | undefined;
    try {
      stored = readCustomProfilesMap(true)[profileId];
    } catch (_error) {
      // A damaged store is reported by the save below.
      stored = undefined;
    }
    if (
      stored &&
      !(await confirmReplace({
        profileId,
        profileName: normalizeText(stored.profileName) || profileId,
      }))
    ) {
      return {
        ok: false,
        profileId,
        profileName,
        replacedStoredProfile: false,
        cancelled: true,
        errors: [],
        warnings: [],
      };
    }
  }

  try {
    const customProfiles = readCustomProfilesMap(true);
    replacedStoredProfile = Object.prototype.hasOwnProperty.call(
      customProfiles,
      profileId,
    );
    customProfiles[profileId] = profile;
    writeCustomProfilesMap(customProfiles);
  } catch (error) {
    Zotero.logError(error as Error);
    return {
      ok: false,
      profileId,
      profileName,
      replacedStoredProfile: false,
      errors: [
        error instanceof Error
          ? getString("profile-save-error", { args: { error: error.message } })
          : getString("profile-save-error-generic"),
      ],
      warnings,
    };
  }

  const activationResult = await setActiveProfileWithResult(profileId);

  return {
    ok: activationResult.ok,
    profileId: activationResult.activeProfileId,
    profileName,
    replacedStoredProfile,
    errors: activationResult.errors,
    warnings: [...warnings, ...activationResult.warnings],
  };
}

export function exportActiveProfileJSON(): ProfileExportResult {
  const normalizedActiveProfileId = activeProfileId;

  let exportProfile = cloneProfile(activeProfileDefinition);
  if (isBuiltinProfileId(normalizedActiveProfileId)) {
    // The built-in identifier is reserved. A copy gets its own identifier
    // and name, which never match a saved profile, so a later import adds a
    // selectable profile instead of replacing one.
    const customProfiles = readCustomProfilesMap();
    const takenIds = [
      ...BUILTIN_PROFILE_IDS,
      ...Object.keys(customProfiles),
      ...(devLiveProfile ? [devLiveProfile.profileId] : []),
    ];
    const takenNames = [
      ...BUILTIN_PROFILES.map((profile) => profile.profileName),
      ...Object.values(customProfiles).map((profile) =>
        normalizeText(profile?.profileName),
      ),
    ];
    const identity = createExportIdentity(
      getString("profile-export-default-name"),
      takenIds,
      takenNames,
    );
    exportProfile.profileId = identity.profileId;
    exportProfile.profileName = identity.profileName;
  }
  if (!normalizeProfileId(exportProfile.profileId)) {
    exportProfile.profileId = normalizedActiveProfileId;
  }
  if (!normalizeText(exportProfile.profileName)) {
    exportProfile.profileName =
      exportProfile.profileId || normalizedActiveProfileId;
  }
  if (!exportProfile.profileVersion) {
    exportProfile.profileVersion = 1;
  }

  const fileName = `${exportProfile.profileId || normalizedActiveProfileId}.profile.json`;

  try {
    // All item types and fields, so the file can serve as a template.
    exportProfile = buildCompleteProfileForExport(
      exportProfile,
      readZoteroItemTypeCatalog(),
    );
    const jsonText = formatProfileJSONForExport(exportProfile);
    return {
      ok: true,
      profileId: exportProfile.profileId || normalizedActiveProfileId,
      jsonText,
      fileName,
      errors: [],
    };
  } catch (error) {
    return {
      ok: false,
      profileId: normalizedActiveProfileId,
      jsonText: "",
      fileName,
      errors: [
        (error as Error)?.name === ZOTERO_CATALOG_ERROR_NAME
          ? getString("profile-export-catalog-error")
          : error instanceof Error
            ? getString("profile-export-detail", {
                args: { error: error.message },
              })
            : getString("profile-export-error"),
      ],
    };
  }
}
