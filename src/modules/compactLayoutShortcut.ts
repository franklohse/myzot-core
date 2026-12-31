import { refreshLabelOverlayAllWindows } from "../labels/labelOverlay";
import { getPref, setPref } from "../utils/prefs";

const handlerByWindow = new WeakMap<Window, (event: KeyboardEvent) => void>();

function normalizeKey(rawKey: string) {
  return String(rawKey || "")
    .trim()
    .toLocaleLowerCase();
}

function isEditableTarget(target: EventTarget | null) {
  const node = target as Element | null;
  if (!node || typeof (node as Element).closest !== "function") {
    return false;
  }

  return !!node.closest(
    "input, textarea, [contenteditable='true'], editable-text, search-textbox, [role='textbox']",
  );
}

function isToggleShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.repeat) {
    return false;
  }

  // Ctrl+Alt+L toggles compact field layout.
  return (
    event.ctrlKey &&
    event.altKey &&
    !event.shiftKey &&
    !event.metaKey &&
    normalizeKey(event.key) === "l"
  );
}

export function toggleCompactFieldLayout() {
  let enabled: boolean;
  try {
    enabled = getPref("compactFieldLayout") !== false;
  } catch (_error) {
    enabled = true;
  }

  setPref("compactFieldLayout", !enabled);
  refreshLabelOverlayAllWindows();
}

export function registerCompactLayoutShortcutForWindow(win: Window) {
  if (handlerByWindow.has(win)) {
    return;
  }

  const handler = (event: KeyboardEvent) => {
    if (!isToggleShortcut(event)) {
      return;
    }

    if (isEditableTarget(event.target)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    toggleCompactFieldLayout();
  };

  win.document.addEventListener("keydown", handler, true);
  handlerByWindow.set(win, handler);
}

export function unregisterCompactLayoutShortcutForWindow(win: Window) {
  const handler = handlerByWindow.get(win);
  if (!handler) {
    return;
  }

  win.document.removeEventListener("keydown", handler, true);
  handlerByWindow.delete(win);
}

export function registerCompactLayoutShortcut() {
  for (const win of Zotero.getMainWindows()) {
    registerCompactLayoutShortcutForWindow(win as unknown as Window);
  }
}

export function unregisterCompactLayoutShortcut() {
  for (const win of Zotero.getMainWindows()) {
    unregisterCompactLayoutShortcutForWindow(win as unknown as Window);
  }
}
