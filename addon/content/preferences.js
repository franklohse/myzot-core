/* global Zotero, document */
// Script of the MyZot preference pane, registered as `scripts` in
// src/modules/preferencesPane.ts.
//
// Why two ways to start the pane exist: preferences.xhtml still carries the
// inline onload handler (proven in Zotero 10; in Zotero 11 it works only as
// long as Zotero keeps the chrome CSP for inline handlers switched off). This
// script is the CSP-safe way. Both call hooks.onPrefsEvent("load"); the
// initialisation in preferencesPane.ts runs only once per preferences window,
// so it does not matter whether one or both of them fire.
//
// Zotero 10.0.11 and 11.0 (chrome/content/zotero/preferences/preferences.js,
// _loadPane / _initImportedNodesPostInsert) load this script into a sandbox
// whose prototype is the preferences window, so window, document and Zotero
// are reachable as globals. The script runs before the pane markup is
// inserted. Afterwards Zotero dispatches a non-bubbling "load" event on each
// root element of the pane. That event does NOT reach the window (for "load"
// the parent of the document in the event path is null), but a capturing
// listener on the document sees it.
(function () {
  const ROOT_ID = "zotero-prefpane-__addonRef__-root";

  function onPaneLoad(event) {
    const target = event && event.target;
    if (!target || target.id !== ROOT_ID) {
      return;
    }
    document.removeEventListener("load", onPaneLoad, true);
    try {
      const hooks = Zotero.__addonInstance__ && Zotero.__addonInstance__.hooks;
      if (!hooks || typeof hooks.onPrefsEvent !== "function") {
        return;
      }
      const win = document.defaultView;
      const promise = Promise.resolve(
        hooks.onPrefsEvent("load", { window: win }),
      ).catch((error) => {
        Zotero.logError(error);
      });
      // Zotero waits for these promises before showing the pane.
      if (typeof event.waitUntil === "function") {
        event.waitUntil(promise);
      }
    } catch (error) {
      Zotero.logError(error);
    }
  }

  document.addEventListener("load", onPaneLoad, true);
})();
