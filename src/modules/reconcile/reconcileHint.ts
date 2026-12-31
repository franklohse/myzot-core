import { getActiveProfileId } from "../../config/profileStore";
import { getString } from "../../utils/locale";
import { getPref, setPref } from "../../utils/prefs";
import { getConfiguredRelations } from "../parentUriRules";
import { countUnlinkedChildren } from "./reconcilePlan";
import { openReconcileWindow } from "./reconcileWindow";

/**
 * After a profile with relations became active, points out once per profile that
 * existing contributions are not assigned to a parent yet. Never changes data.
 */
export async function offerReconcileAfterProfileChange(win: Window) {
  try {
    if (!getConfiguredRelations().length) {
      return;
    }
    const profileId = getActiveProfileId();
    if (getPref("reconcileHintProfile") === profileId) {
      return;
    }
    // The assistant opens for the library that was counted, not for whatever
    // library tab happens to be active (Zotero 11: several windows and tabs).
    const libraryID = Zotero.Libraries.userLibraryID;
    const count = await countUnlinkedChildren(libraryID);
    if (!count) {
      return;
    }
    setPref("reconcileHintProfile", profileId);

    const prompt = Services.prompt as any;
    const flags =
      prompt.BUTTON_POS_0 * prompt.BUTTON_TITLE_IS_STRING +
      prompt.BUTTON_POS_1 * prompt.BUTTON_TITLE_IS_STRING;
    const choice = prompt.confirmEx(
      win,
      "MyZot",
      getString("reconcile-hint", { args: { count } }),
      flags,
      getString("reconcile-hint-open"),
      getString("reconcile-hint-later"),
      "",
      null,
      { value: false },
    );
    if (choice === 0) {
      openReconcileWindow(null, null, libraryID);
    }
  } catch (error) {
    Zotero.logError(error as Error);
  }
}
