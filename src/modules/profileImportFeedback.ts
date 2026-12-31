/**
 * Entscheidet, welche Erfolgsmeldung nach einem Profil-Import erscheint.
 * Reine Funktion ohne Zotero-Zugriff, damit sie ohne Zotero testbar ist.
 *
 * - Fehlgeschlagener Import oder Import mit Warnungen: keine Erfolgsmeldung
 *   (dafür gibt es die vorhandenen Meldungen für Fehler und Warnungen).
 * - Ein gespeichertes Profil derselben Kennung wurde ersetzt:
 *   „profile-imported-updated“.
 * - Sonst: „profile-imported-active“.
 */
export interface ProfileImportFeedbackInput {
  ok: boolean;
  profileId: string;
  profileName: string;
  replacedStoredProfile: boolean;
  warnings: string[];
}

export interface ProfileImportSuccessMessage {
  key: "profile-imported-active" | "profile-imported-updated";
  args: { name: string };
}

export function getProfileImportSuccessMessage(
  result: ProfileImportFeedbackInput,
): ProfileImportSuccessMessage | null {
  if (!result.ok || result.warnings.length > 0) {
    return null;
  }
  const name = result.profileName.trim() || result.profileId.trim();
  if (!name) {
    return null;
  }
  return {
    key: result.replacedStoredProfile
      ? "profile-imported-updated"
      : "profile-imported-active",
    args: { name },
  };
}
