import {
  getCompactLayoutMenuLabel,
  toggleCompactLayoutFromMenu,
} from "./compactLayoutMenu";
import { showLabelPreview } from "./labelMenu";
import { openReconcileWindow } from "./reconcile/reconcileWindow";
import { reviewTools } from "./review/reviewWindow";
import { getLabelPreviewTitle } from "../labels/labelPreview";
import { getString } from "../utils/locale";
import {
  getContextLibraryView,
  getElementWindow,
  isLibraryTabSelected,
  type LibraryView,
} from "../utils/libraryViews";

let registeredMenuID: string | null = null;
let useWindowMenus = false;
const windowMenus = new Map<Window, Element>();
const windowListeners = new Map<Window, () => void>();

type ToolCommand = (win?: Window | null, view?: LibraryView | null) => void;
type ToolItem = {
  id: string;
  label: () => string;
  command: ToolCommand;
  // Needs a library view (selection or library). Zotero 11 windows can have
  // none, e.g. with only reader tabs left.
  needsView?: boolean;
};

const menuItems: ToolItem[] = [
  {
    id: "reconcile",
    label: () => getString("menu-reconcile"),
    command: openReconcileWindow,
    needsView: true,
  },
  {
    id: "compact-layout-toggle",
    label: getCompactLayoutMenuLabel,
    command: toggleCompactLayoutFromMenu,
  },
  {
    id: "label-preview",
    label: getLabelPreviewTitle,
    command: showLabelPreview,
    needsView: true,
  },
  ...reviewTools,
];

// The menubar belongs to one main window; its context names the selected tab.
function getMenuTarget(menuElem: unknown, context?: any) {
  const win =
    getElementWindow(menuElem) ??
    (Zotero.getMainWindow?.() as unknown as Window | undefined) ??
    null;
  return { win, view: win ? getContextLibraryView(win, context) : null };
}

export function registerToolsMenu() {
  if (registeredMenuID || useWindowMenus) {
    return;
  }

  if (Zotero.MenuManager?.registerMenu) {
    const menuID = Zotero.MenuManager.registerMenu({
      menuID: `${addon.data.config.addonRef}-tools`,
      pluginID: addon.data.config.addonID,
      target: "main/menubar/tools",
      menus: [
        {
          menuType: "submenu",
          onShowing: (_event, context) => {
            context.menuElem.setAttribute("label", "MyZot");
            // Only for a library tab (also one not loaded yet); hidden for
            // reader, note and other tabs.
            const { win } = getMenuTarget(context.menuElem, context);
            context.setVisible(isLibraryTabSelected(win, context));
          },
          menus: menuItems.map((item) => ({
            menuType: "menuitem",
            onShowing: (
              _event: Event,
              context: _ZoteroTypes.MenuManager.MenubarMenuContext,
            ) => {
              context.menuElem.setAttribute(
                "id",
                `${addon.data.config.addonRef}-${item.id}`,
              );
              const label = item.label();
              context.menuElem.setAttribute("label", label);
              context.setVisible(Boolean(label));
              if (item.needsView) {
                const { view } = getMenuTarget(context.menuElem, context);
                (context as any).setEnabled?.(Boolean(view));
              }
            },
            onCommand: (_event: Event, context?: any) => {
              const { win, view } = getMenuTarget(context?.menuElem, context);
              if (!isLibraryTabSelected(win, context)) return;
              // The tab named by the menubar was closed or unloaded meanwhile.
              if (item.needsView && !view) return;
              item.command(win, view);
            },
          })),
        },
      ],
    });
    if (!menuID) {
      throw new Error("MyZot-Werkzeugmenü konnte nicht registriert werden.");
    }
    registeredMenuID = menuID;
    return;
  }

  useWindowMenus = true;
  for (const win of Zotero.getMainWindows()) {
    try {
      registerToolsMenuForWindow(win as unknown as Window);
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
}

export function registerToolsMenuForWindow(win: Window) {
  if (!useWindowMenus || windowMenus.has(win)) {
    return;
  }

  const document = win.document;
  const toolsPopup = document.getElementById("menu_ToolsPopup");
  if (!toolsPopup) {
    throw new Error("Das Zotero-Werkzeugmenü wurde nicht gefunden.");
  }

  const menu = document.createXULElement("menu");
  menu.setAttribute("id", `${addon.data.config.addonRef}-tools`);
  menu.setAttribute("label", "MyZot");
  const popup = document.createXULElement("menupopup");
  for (const item of menuItems) {
    const menuItem = document.createXULElement("menuitem");
    menuItem.setAttribute("id", `${addon.data.config.addonRef}-${item.id}`);
    const refresh = () => {
      const label = item.label();
      menuItem.setAttribute("label", label);
      // Properties, not setAttribute(..., false): Zotero 11 treats any
      // hidden/disabled attribute value as true.
      (menuItem as HTMLElement).hidden = !label;
    };
    refresh();
    menuItem.addEventListener("command", () => {
      if (!isLibraryTabSelected(win)) return;
      item.command(win, getContextLibraryView(win));
    });
    popup.addEventListener("popupshowing", (event: Event) => {
      if (event.target === popup) {
        refresh();
      }
    });
    popup.appendChild(menuItem);
  }
  menu.appendChild(popup);
  toolsPopup.appendChild(menu);
  // Same rule as the MenuManager path: only for a library tab. Property,
  // not attribute (see refresh above).
  const onToolsShowing = (event: Event) => {
    if (event.target === toolsPopup) {
      (menu as HTMLElement).hidden = !isLibraryTabSelected(win);
    }
  };
  toolsPopup.addEventListener("popupshowing", onToolsShowing);
  windowListeners.set(win, () =>
    toolsPopup.removeEventListener("popupshowing", onToolsShowing),
  );
  windowMenus.set(win, menu);
}

export function unregisterToolsMenuForWindow(win: Window) {
  windowListeners.get(win)?.();
  windowListeners.delete(win);
  windowMenus.get(win)?.remove();
  windowMenus.delete(win);
}

export function unregisterToolsMenu() {
  if (registeredMenuID) {
    if (!Zotero.MenuManager.unregisterMenu(registeredMenuID)) {
      Zotero.logError(
        new Error("MyZot-Werkzeugmenü konnte nicht abgemeldet werden."),
      );
    }
    registeredMenuID = null;
  }
  for (const win of windowMenus.keys()) {
    unregisterToolsMenuForWindow(win);
  }
  useWindowMenus = false;
}
