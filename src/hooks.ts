import {
  installParentUriBibliographyPatch,
  uninstallParentUriBibliographyPatch,
} from "./modules/parentUriBibliographyPatch";
import {
  registerParentUriChildSync,
  unregisterParentUriChildSync,
} from "./modules/parentUriChildSync";
import {
  registerToolsMenu,
  registerToolsMenuForWindow,
  unregisterToolsMenu,
  unregisterToolsMenuForWindow,
} from "./modules/toolsMenu";
import {
  registerChildCreationMenu,
  unregisterChildCreationMenu,
} from "./modules/childCreationMenu";
import {
  installNativeBookSectionCommandPatch,
  installNativeBookSectionCommandPatchForWindow,
  uninstallNativeBookSectionCommandPatch,
  uninstallNativeBookSectionCommandPatchForWindow,
} from "./modules/nativeBookSectionCommandPatch";
import {
  installNewItemTypeMenuPatch,
  uninstallNewItemTypeMenuPatch,
} from "./modules/newItemTypeMenu";
import {
  installLabelOverlay,
  registerLabelOverlayForView,
  uninstallLabelOverlay,
  unregisterLabelOverlayForView,
} from "./labels/labelOverlay";
import {
  installItemListGroupingPatch,
  registerItemListGroupingForView,
  uninstallItemListGroupingPatch,
  unregisterItemListGroupingForView,
} from "./modules/itemListGrouping";
import {
  handlePreferencesEvent,
  registerPreferencesPane,
  unregisterPreferencesPane,
} from "./modules/preferencesPane";
import { initializeLabelProfileStore } from "./config/profileStore.js";
import {
  startDevLiveOverrides,
  stopDevLiveOverrides,
} from "./modules/devLiveOverrides";
import {
  registerCompactLayoutShortcut,
  registerCompactLayoutShortcutForWindow,
  unregisterCompactLayoutShortcut,
  unregisterCompactLayoutShortcutForWindow,
} from "./modules/compactLayoutShortcut";
import {
  installCaseDisplayTitlePatch,
  refreshItemTreeRowCacheForView,
  registerCaseTitleAutoFill,
  uninstallCaseDisplayTitlePatch,
  unregisterCaseTitleAutoFill,
} from "./modules/caseTitleAutoFill";
import {
  registerCaseCreatorWarning,
  unregisterCaseCreatorWarning,
} from "./modules/caseCreatorWarning";
import {
  refreshCaseDecisionTypeRow,
  registerCaseDecisionTypeForWindow,
  unregisterCaseDecisionType,
  unregisterCaseDecisionTypeForWindow,
} from "./modules/caseDecisionType";
import {
  installFieldAutoCompletePatch,
  registerAutoCompleteForView,
  uninstallFieldAutoCompletePatch,
  unregisterAutoCompleteForView,
} from "./modules/fieldAutoCompletePatch";
import {
  registerParentInfoRow,
  registerParentInfoRowForWindow,
  unregisterParentInfoRow,
  unregisterParentInfoRowForWindow,
} from "./modules/parentInfoRow";
import { initLocale } from "./utils/locale";
import {
  forEachLibraryView,
  getLibraryViews,
  getMainWindows,
  isViewLive,
  LibraryView,
  supportsLibraryViews,
} from "./utils/libraryViews";

const windows = new Map<Window, Set<LibraryView>>();
const closedWindows = new WeakSet<Window>();
let startup: Promise<void> | undefined;
let stopping = false;

function onStartup() {
  startup ??= initialize();
  return startup;
}

async function initialize() {
  await Promise.all([
    Zotero.initializationPromise,
    Zotero.unlockPromise,
    Zotero.uiReadyPromise,
  ]);

  if (stopping) return;
  initLocale();

  try {
    await registerPreferencesPane();
    // Shutdown may have run before Zotero returned the pane ID.
    if (stopping) {
      unregisterPreferencesPane();
      return;
    }
  } catch (error) {
    Zotero.logError(error as Error);
  }

  try {
    if (stopping) return;
    await initializeLabelProfileStore();
  } catch (error) {
    Zotero.logError(error as Error);
  }

  try {
    if (stopping) return;
    installParentUriBibliographyPatch();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  try {
    registerParentUriChildSync();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  try {
    registerToolsMenu();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  try {
    installNativeBookSectionCommandPatch();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  try {
    registerChildCreationMenu();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  try {
    installNewItemTypeMenuPatch();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  try {
    installLabelOverlay(false);
  } catch (error) {
    Zotero.logError(error as Error);
  }
  try {
    installItemListGroupingPatch();
  } catch (error) {
    Zotero.logError(error as Error);
  }

  try {
    installCaseDisplayTitlePatch();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  try {
    registerCaseTitleAutoFill();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  try {
    registerCaseCreatorWarning();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  try {
    refreshCaseDecisionTypeRow();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  try {
    registerParentInfoRow();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  try {
    installFieldAutoCompletePatch();
  } catch (error) {
    Zotero.logError(error as Error);
  }

  try {
    await startDevLiveOverrides();
  } catch (error) {
    Zotero.logError(error as Error);
  }

  try {
    if (stopping) return;
    registerCompactLayoutShortcut();
  } catch (error) {
    Zotero.logError(error as Error);
  }

  // Enabling the plugin at runtime does not replay the earlier load hooks.
  for (const win of getMainWindows()) {
    attachWindow(win);
    for (const view of getLibraryViews(win)) attachView(win, view);
  }

  // Mark initialized as true to confirm plugin loading status
  // outside of the plugin (e.g. scaffold testing process)
  addon.data.initialized = true;
}

function safe(action: () => void) {
  try {
    action();
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

function attachWindow(win: Window) {
  if (stopping || win.closed || closedWindows.has(win) || windows.has(win))
    return;
  windows.set(win, new Set());
  safe(() => registerToolsMenuForWindow(win));
  safe(() => installNativeBookSectionCommandPatchForWindow(win));
  safe(() => registerCompactLayoutShortcutForWindow(win));
  safe(() => registerCaseDecisionTypeForWindow(win));
  safe(() => registerParentInfoRowForWindow(win));
  if (!supportsLibraryViews(win)) {
    for (const view of getLibraryViews(win)) attachView(win, view);
  }
}

function attachView(win: Window, view: LibraryView) {
  const views = windows.get(win);
  if (!views || views.has(view) || !isViewLive(view)) return;
  views.add(view);
  safe(() => registerLabelOverlayForView(view));
  safe(() => registerItemListGroupingForView(view));
  safe(() => registerAutoCompleteForView(view));
}

// Zotero does not await hook promises. Wait for the shared initialization,
// then do synchronous setup, checking for intervening unloads.
async function onMainWindowLoad(win: Window) {
  await startup;
  attachWindow(win);
}

async function onLibraryViewLoad(win: Window, view: LibraryView) {
  await startup;
  if (stopping || win.closed || !getLibraryViews(win).includes(view)) return;
  attachWindow(win);
  attachView(win, view);
}

function onLibraryViewUnload(win: Window, view: LibraryView) {
  if (!windows.get(win)?.delete(view)) return;
  safe(() => unregisterAutoCompleteForView(view));
  safe(() => unregisterItemListGroupingForView(view));
  safe(() => unregisterLabelOverlayForView(view));
}

function onMainWindowUnload(win: Window) {
  closedWindows.add(win);
  const views = windows.get(win);
  if (!views) return;
  for (const view of Array.from(views)) onLibraryViewUnload(win, view);
  windows.delete(win);
  safe(() => unregisterToolsMenuForWindow(win));
  safe(() => uninstallNativeBookSectionCommandPatchForWindow(win));
  safe(() => unregisterCompactLayoutShortcutForWindow(win));
  safe(() => unregisterCaseDecisionTypeForWindow(win));
  safe(() => unregisterParentInfoRowForWindow(win));
}

function onShutdown(): void {
  if (stopping) return;
  stopping = true;
  for (const win of Array.from(windows.keys())) onMainWindowUnload(win);
  stopDevLiveOverrides();
  unregisterToolsMenu();
  unregisterParentUriChildSync();
  uninstallParentUriBibliographyPatch();
  uninstallNativeBookSectionCommandPatch();
  unregisterChildCreationMenu();
  uninstallItemListGroupingPatch();
  uninstallLabelOverlay();
  uninstallNewItemTypeMenuPatch();
  unregisterCompactLayoutShortcut();
  unregisterCaseDecisionType();
  unregisterParentInfoRow();
  unregisterCaseTitleAutoFill();
  unregisterCaseCreatorWarning();
  uninstallCaseDisplayTitlePatch();
  uninstallFieldAutoCompletePatch();
  unregisterPreferencesPane();
  ztoolkit.unregisterAll();
  forEachLibraryView(refreshItemTreeRowCacheForView);
  // Remove addon object
  addon.data.alive = false;
  // @ts-expect-error - Plugin instance is not typed
  delete Zotero[addon.data.config.addonInstance];
}

/**
 * Dispatches preference pane events (called from preferences.xhtml).
 * @param type event type
 * @param data event data
 */
async function onPrefsEvent(type: string, data: { [key: string]: any }) {
  await handlePreferencesEvent(type, data);
}

// Hooks only dispatch; real work belongs in the modules.

export default {
  onStartup,
  onShutdown,
  onMainWindowLoad,
  onMainWindowUnload,
  onLibraryViewLoad,
  onLibraryViewUnload,
  onPrefsEvent,
};
