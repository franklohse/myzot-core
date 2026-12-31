import { registerPrefsScripts } from "./preferenceScript";

let preferencesPaneRegistered = false;
let preferencesPaneID: string | null = null;
let registerPreferencesPanePromise: Promise<void> | null = null;

const PANE_INITIALIZED_ATTRIBUTE = "data-myzot-initialized";
// Keyed by the pane root element (fallback: its document), see below.
const paneSetupByRoot = new WeakMap<object, Promise<void>>();

function getPaneRootID() {
  return `zotero-prefpane-${addon.data.config.addonRef}-root`;
}

function getPreferencesPaneID() {
  return `${addon.data.config.addonRef}-preferences-pane`;
}

export async function registerPreferencesPane() {
  if (registerPreferencesPanePromise) {
    await registerPreferencesPanePromise;
    return;
  }

  if (preferencesPaneRegistered) {
    return;
  }

  registerPreferencesPanePromise = (async () => {
    try {
      preferencesPaneID = await Zotero.PreferencePanes.register({
        id: getPreferencesPaneID(),
        pluginID: addon.data.config.addonID,
        src: rootURI + "content/preferences.xhtml",
        // CSP-safe second way next to the inline onload in preferences.xhtml
        // (see handlePreferencesEvent). Zotero loads pane scripts itself, in
        // Zotero 11 with allowUnsafeURL, so they also work from the XPI.
        scripts: [rootURI + "content/preferences.js"],
        label: "MyZot",
        image: `chrome://${addon.data.config.addonRef}/content/icons/myzot-symbol.svg`,
      });

      preferencesPaneRegistered = true;
    } catch (error) {
      preferencesPaneRegistered = false;
      preferencesPaneID = null;
      throw error;
    } finally {
      registerPreferencesPanePromise = null;
    }
  })();

  await registerPreferencesPanePromise;
}

export function unregisterPreferencesPane() {
  if (!preferencesPaneID) {
    preferencesPaneRegistered = false;
    return;
  }

  try {
    Zotero.PreferencePanes.unregister(preferencesPaneID);
  } catch (error) {
    Zotero.logError(error as Error);
  }

  preferencesPaneID = null;
  preferencesPaneRegistered = false;
}

export async function handlePreferencesEvent(
  type: string,
  data: { [key: string]: any },
) {
  if (type !== "load") {
    return;
  }

  const win = data?.window as Window | undefined;
  if (!win) {
    return;
  }

  // Two ways deliver "load" for the same pane on purpose: the inline onload
  // in preferences.xhtml (Zotero 10, Zotero 11 while the chrome CSP stays
  // off for inline handlers) and the pane script content/preferences.js
  // (CSP-safe). The pane is set up only once per pane root element, not per
  // window: Zotero 10 (xpcom/preferencePanes.js) reloads an open preferences
  // window with location.reload() when other plugins (un)register panes - the
  // same window object then gets a new document and a new root element, which
  // must be set up again.
  const root = win.document?.getElementById?.(getPaneRootID()) ?? null;
  if (root?.hasAttribute(PANE_INITIALIZED_ATTRIBUTE)) {
    return;
  }
  const key: object = root ?? win.document ?? win;
  const running = paneSetupByRoot.get(key);
  if (running) {
    await running;
    return;
  }

  root?.setAttribute(PANE_INITIALIZED_ATTRIBUTE, "true");
  const setup = (async () => {
    try {
      await registerPrefsScripts(win);
    } catch (error) {
      // Allow a later "load" to try again.
      paneSetupByRoot.delete(key);
      root?.removeAttribute(PANE_INITIALIZED_ATTRIBUTE);
      throw error;
    }
  })();
  paneSetupByRoot.set(key, setup);
  await setup;
}
