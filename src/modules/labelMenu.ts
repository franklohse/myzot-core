import { showSelectedItemLabelPreview } from "../labels/labelPreview.js";
import { getString } from "../utils/locale";
import type { LibraryView } from "../utils/libraryViews";

// `win` is the main window whose menu was used (Zotero 11: one of several).
export function showLabelPreview(
  win?: Window | null,
  view?: LibraryView | null,
) {
  const owner: any = win && !win.closed ? win : (Zotero.getMainWindow() as any);
  try {
    showSelectedItemLabelPreview(owner, view);
  } catch (e) {
    Zotero.logError(e as Error);
    Services.prompt.alert(
      owner,
      "MyZot",
      getString("preview-error", {
        args: { error: e instanceof Error ? e.message : String(e) },
      }),
    );
  }
}
