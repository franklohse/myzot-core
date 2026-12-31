import { getPref } from "../utils/prefs";
import { getString } from "../utils/locale";
import { toggleCompactFieldLayout } from "./compactLayoutShortcut";

export function getCompactLayoutMenuLabel() {
  let enabled: boolean;
  try {
    enabled = getPref("compactFieldLayout") !== false;
  } catch (error) {
    Zotero.logError(error as Error);
    enabled = true;
  }
  const status = getString(enabled ? "status-on" : "status-off");
  return getString("menu-compact", { args: { status } });
}

export function toggleCompactLayoutFromMenu(win?: Window | null) {
  try {
    toggleCompactFieldLayout();
  } catch (e) {
    Zotero.logError(e as Error);
    Services.prompt.alert(
      (win && !win.closed ? win : Zotero.getMainWindow()) as any,
      "MyZot",
      getString("compact-error", {
        args: { error: e instanceof Error ? e.message : String(e) },
      }),
    );
  }
}
