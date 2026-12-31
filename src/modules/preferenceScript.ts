import { config } from "../../package.json";
import { refreshLabelOverlayAllWindows } from "../labels/labelOverlay";
import {
  exportActiveProfileJSON,
  getActiveProfileId,
  importProfileFromJSONText,
  listAvailableProfiles,
  setActiveProfileWithResult,
} from "../config/profileStore";
import { refreshItemListGroupingAllWindows } from "./itemListGrouping";
import { refreshProfileEffects } from "./profileEffects";
import { offerReconcileAfterProfileChange } from "./reconcile/reconcileHint";
import {
  getProfileImportSuccessMessage,
  type ProfileImportFeedbackInput,
} from "./profileImportFeedback";
import { getString } from "../utils/locale";

const PREFS_INIT_ATTEMPT_BY_WINDOW = new WeakMap<Window, number>();
const PREFS_INIT_MAX_ATTEMPTS = 10;

function schedulePrefsInitRetry(win: Window) {
  const attempt = (PREFS_INIT_ATTEMPT_BY_WINDOW.get(win) || 0) + 1;
  if (attempt > PREFS_INIT_MAX_ATTEMPTS) {
    return;
  }

  PREFS_INIT_ATTEMPT_BY_WINDOW.set(win, attempt);
  win.setTimeout(() => {
    void registerPrefsScripts(win);
  }, 50);
}

function getElement<T extends Element>(win: Window, suffix: string) {
  return win.document?.querySelector(
    `#zotero-prefpane-${config.addonRef}-${suffix}`,
  ) as T | null;
}

function renderProfileList(win: Window, selectedProfileId?: string) {
  const profileSelect = getElement<XUL.MenuList>(win, "profile-list");
  if (!profileSelect) {
    return;
  }

  const activeProfileId = selectedProfileId || getActiveProfileId();
  const profiles = listAvailableProfiles().map((profile) => ({
    id: profile.profileId,
    label: String(profile.profileName || "").trim() || profile.profileId,
  }));
  if (!profiles.some((profile) => profile.id === activeProfileId)) {
    profiles.push({ id: activeProfileId, label: activeProfileId });
  }

  const popup = profileSelect.querySelector<XUL.MenuPopup>("menupopup");
  if (!popup) {
    throw new Error("Profile menu popup is missing.");
  }

  const items = popup.querySelectorAll<XUL.MenuItem>("menuitem");
  const needsRebuild =
    items.length !== profiles.length ||
    profiles.some(
      (profile, index) =>
        items[index]?.getAttribute("value") !== profile.id ||
        items[index]?.getAttribute("label") !== profile.label,
    );
  if (needsRebuild) {
    popup.textContent = "";
    for (const profile of profiles) {
      profileSelect.appendItem(profile.label, profile.id);
    }
  }

  if (needsRebuild || profileSelect.value !== activeProfileId) {
    profileSelect.value = activeProfileId;
  }
}

function alertError(win: Window, title: string, lines: string[]) {
  Services.prompt.alert(
    win as any,
    "MyZot",
    [title, "", ...lines.filter(Boolean)].join("\n"),
  );
}

/** Bestätigung nach einem Import ohne Warnungen, im selben Dialog wie die übrigen Import-Meldungen. */
function showImportSuccess(win: Window, result: ProfileImportFeedbackInput) {
  const message = getProfileImportSuccessMessage(result);
  if (!message) {
    return;
  }
  Services.prompt.alert(
    win as any,
    "MyZot",
    getString(message.key, { args: message.args }),
  );
}

function formatMessages(messages: string[], maxLines = 8) {
  if (messages.length <= maxLines) {
    return messages;
  }

  const truncated = messages.slice(0, maxLines);
  truncated.push(
    getString("profile-more-messages", {
      args: { count: messages.length - maxLines },
    }),
  );
  return truncated;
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

/**
 * Shows why a profile could not be activated, puts the menu back on the
 * profile that is actually active and names that profile in the message.
 */
function reportActivationFailure(
  win: Window,
  requestedProfileId: string,
  lines: string[],
) {
  let activeProfileId = "";
  try {
    activeProfileId = getActiveProfileId();
    renderProfileList(win, activeProfileId);
  } catch (error) {
    Zotero.logError(error as Error);
  }
  alertError(
    win,
    getString("profile-activation-error", {
      args: { id: requestedProfileId },
    }),
    [
      ...lines,
      activeProfileId
        ? getString("profile-activation-kept", {
            args: { id: getProfileDisplayName(activeProfileId) },
          })
        : "",
    ],
  );
}

function getProfileDisplayName(profileId: string) {
  try {
    const profile = listAvailableProfiles().find(
      (entry) => entry.profileId === profileId,
    );
    return String(profile?.profileName || "").trim() || profileId;
  } catch (error) {
    Zotero.logError(error as Error);
    return profileId;
  }
}

async function applyProfileById(win: Window, requestedProfileIdRaw: unknown) {
  const requestedProfileId = String(requestedProfileIdRaw || "").trim();
  if (!requestedProfileId) {
    return;
  }

  let result: Awaited<ReturnType<typeof setActiveProfileWithResult>>;
  try {
    result = await setActiveProfileWithResult(requestedProfileId);
  } catch (error) {
    // An unexpected failure must not leave the menu showing a profile that
    // is not active, and the user has to learn that nothing changed.
    Zotero.logError(error as Error);
    // No instanceof check: errors may come from another window's realm.
    const message = String((error as { message?: unknown })?.message ?? "");
    reportActivationFailure(win, requestedProfileId, [
      message.trim() || getString("unknown-error"),
    ]);
    return;
  }

  if (!result.ok) {
    reportActivationFailure(
      win,
      requestedProfileId,
      formatMessages(result.errors),
    );
    return;
  }

  // The profile is active from here on. Later failures only affect the
  // follow-up work, so they are logged instead of reported as a failed switch.
  try {
    renderProfileList(win, getActiveProfileId());

    if (result.warnings.length) {
      alertError(
        win,
        getString("profile-activated-warnings"),
        formatMessages(result.warnings),
      );
    }

    refreshProfileEffects();
    await offerReconcileAfterProfileChange(win);
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

function confirmProfileReplace(win: Window, profileName: string) {
  const prompt = Services.prompt as any;
  const flags =
    prompt.BUTTON_POS_0 * prompt.BUTTON_TITLE_IS_STRING +
    prompt.BUTTON_POS_1 * prompt.BUTTON_TITLE_IS_STRING +
    prompt.BUTTON_POS_1_DEFAULT;
  return (
    prompt.confirmEx(
      win,
      "MyZot",
      getString("profile-replace-question", { args: { name: profileName } }),
      flags,
      getString("profile-replace-ok"),
      getString("profile-replace-cancel"),
      "",
      null,
      { value: false },
    ) === 0
  );
}

async function importProfileFromFile(win: Window) {
  const filePath = await new ztoolkit.FilePicker(
    getString("profile-import"),
    "open",
    [
      [getString("profile-file"), "*.json"],
      [getString("profile-all-files"), "*.*"],
    ],
    "profile.json",
  ).open();

  if (!filePath || typeof filePath !== "string") {
    return;
  }

  try {
    const fileContent = await Zotero.File.getContentsAsync(filePath, "utf-8");
    const jsonText = decodeUnknownTextContent(fileContent);

    const result = await importProfileFromJSONText(
      jsonText,
      undefined,
      ({ profileName }) => confirmProfileReplace(win, profileName),
    );
    if (result.cancelled) {
      return;
    }
    if (!result.ok) {
      alertError(
        win,
        getString("profile-import-error"),
        formatMessages(result.errors),
      );
      return;
    }

    const activeProfileId = getActiveProfileId();
    renderProfileList(win, activeProfileId);
    refreshProfileEffects();

    if (result.warnings.length) {
      alertError(
        win,
        getString("profile-imported-warnings"),
        formatMessages(result.warnings),
      );
    }
    showImportSuccess(win, result);
    await offerReconcileAfterProfileChange(win);
  } catch (error) {
    alertError(win, getString("profile-import-error"), [
      error instanceof Error ? error.message : getString("unknown-error"),
    ]);
  }
}

async function exportActiveProfileToFile(win: Window) {
  const exportResult = exportActiveProfileJSON();
  if (!exportResult.ok) {
    alertError(
      win,
      getString("profile-export-error"),
      formatMessages(exportResult.errors),
    );
    return;
  }

  const filePath = await new ztoolkit.FilePicker(
    getString("profile-export"),
    "save",
    [
      [getString("profile-file"), "*.json"],
      [getString("profile-all-files"), "*.*"],
    ],
    exportResult.fileName,
  ).open();

  if (!filePath || typeof filePath !== "string") {
    return;
  }

  try {
    await Zotero.File.putContentsAsync(
      filePath,
      exportResult.jsonText,
      "utf-8",
    );
  } catch (error) {
    alertError(win, getString("profile-export-error"), [
      error instanceof Error ? error.message : getString("unknown-error"),
    ]);
  }
}

export async function registerPrefsScripts(win: Window) {
  const checkbox = getElement<XUL.Checkbox>(win, "compact-layout");
  const parentGroupingCheckbox = getElement<XUL.Checkbox>(
    win,
    "parent-grouping",
  );
  const parentCategorySortingCheckbox = getElement<XUL.Checkbox>(
    win,
    "parent-category-sorting",
  );
  const profileSelect = getElement<XUL.MenuList>(win, "profile-list");
  const profileImportButton = getElement<HTMLButtonElement>(
    win,
    "profile-import",
  );
  const profileExportButton = getElement<HTMLButtonElement>(
    win,
    "profile-export",
  );

  if (
    !checkbox ||
    !parentGroupingCheckbox ||
    !parentCategorySortingCheckbox ||
    !profileSelect ||
    !profileImportButton ||
    !profileExportButton
  ) {
    schedulePrefsInitRetry(win);
    return;
  }

  if (checkbox.dataset.lexzotBound === "true") {
    renderProfileList(win, getActiveProfileId());
    profileSelect.disabled = false;
    return;
  }

  const activeProfileId = getActiveProfileId();
  renderProfileList(win, activeProfileId);
  profileSelect.disabled = false;
  PREFS_INIT_ATTEMPT_BY_WINDOW.delete(win);

  checkbox.addEventListener("command", () => {
    refreshLabelOverlayAllWindows();
  });

  parentGroupingCheckbox.addEventListener("command", () => {
    refreshItemListGroupingAllWindows();
  });

  parentCategorySortingCheckbox.addEventListener("command", () => {
    refreshItemListGroupingAllWindows();
  });

  profileSelect.addEventListener("command", () => {
    const selectedProfileId = profileSelect.value.trim();
    if (!selectedProfileId) {
      return;
    }

    if (selectedProfileId === getActiveProfileId()) {
      return;
    }

    void applyProfileById(win, selectedProfileId);
  });

  profileImportButton.addEventListener("click", () => {
    void importProfileFromFile(win);
  });

  profileExportButton.addEventListener("click", () => {
    void exportActiveProfileToFile(win);
  });

  checkbox.dataset.lexzotBound = "true";
}
