// Zotero 11: keep the native <library-view> as the identity, not its tab ID.
// An unloaded tab can later acquire a different view with the same ID.
// Zotero 10: a stable adapter exposes the window's single pane in the same way.
export interface LibraryView {
  readonly itemsView: any;
  readonly collectionsView: any;
  readonly itemPane: any;
  readonly loaded: boolean;
  readonly tabID?: string;
  readonly isConnected?: boolean;
  readonly ownerDocument?: Document;
  getElement(id: string): Element | null;
}

const singleViews = new WeakMap<Window, LibraryView>();
const owners = new WeakMap<LibraryView, Window>();

export function getMainWindows(): Window[] {
  return Array.from(Zotero.getMainWindows?.() ?? []).filter(
    (win) => win && !win.closed,
  ) as unknown as Window[];
}

function mainWindow() {
  return Zotero.getMainWindow?.() as unknown as Window | undefined;
}

export function supportsLibraryViews(win: Window | undefined = mainWindow()) {
  const pane = (win as any)?.ZoteroPane;
  return !!pane && ("libraryViews" in pane || "libraryView" in pane);
}

export function getElementWindow(node: any): Window | null {
  return (
    node?.documentGlobal ??
    node?.ownerGlobal ??
    node?.ownerDocument?.defaultView ??
    null
  );
}

export function getViewWindow(view: LibraryView): Window {
  const win = owners.get(view) ?? getElementWindow(view);
  if (!win) throw new Error("Library view has no window");
  return win;
}

function remember(win: Window, view: LibraryView) {
  owners.set(view, win);
  return view;
}

function singleView(win: Window): LibraryView {
  const existing = singleViews.get(win);
  if (existing) return existing;
  const view: LibraryView = {
    // Zotero 10's MenuManager identifies its only library tab by this ID.
    tabID: "zotero-pane",
    get itemsView() {
      return (win as any).ZoteroPane?.itemsView;
    },
    get collectionsView() {
      return (win as any).ZoteroPane?.collectionsView;
    },
    get itemPane() {
      return (win as any).ZoteroPane?.itemPane;
    },
    get loaded() {
      return !win.closed;
    },
    get ownerDocument() {
      return win.document;
    },
    getElement(id) {
      return (
        win.document?.getElementById?.(id) ??
        win.document?.querySelector?.("#" + id) ??
        null
      );
    },
  };
  singleViews.set(win, view);
  return remember(win, view);
}

export function isViewLive(
  view: LibraryView | null | undefined,
): view is LibraryView {
  if (!view || view.loaded === false || view.isConnected === false)
    return false;
  const win = owners.get(view) ?? getElementWindow(view);
  return !!win && !win.closed;
}

export function getLibraryViews(win: Window): LibraryView[] {
  if (!win || win.closed) return [];
  if (!supportsLibraryViews(win)) return [singleView(win)];
  const pane = (win as any).ZoteroPane;
  const views: LibraryView[] =
    pane.libraryViews ?? (pane.libraryView ? [pane.libraryView] : []);
  return Array.from(views, (view) => remember(win, view)).filter(isViewLive);
}

export function getActiveLibraryView(
  win: Window | undefined = mainWindow(),
): LibraryView | null {
  if (!win || win.closed) return null;
  if (!supportsLibraryViews(win)) return singleView(win);
  const view = (win as any).ZoteroPane.libraryView;
  return view && isViewLive(remember(win, view)) ? view : null;
}

export function forEachLibraryView(
  callback: (view: LibraryView, win: Window) => void,
) {
  for (const win of getMainWindows()) {
    for (const view of getLibraryViews(win)) callback(view, win);
  }
}

export function getViewElement(view: LibraryView, id: string): Element | null {
  return view.getElement(id);
}

/** A row can belong to a different view than the currently active one. */
export function getElementLibraryView(
  node: Element,
  owner?: Window,
): LibraryView | null {
  const win = getElementWindow(node) ?? owner;
  if (!win || win.closed) return null;
  if (!supportsLibraryViews(win)) return singleView(win);
  const view = node.closest?.("library-view") as unknown as LibraryView | null;
  return view && getLibraryViews(win).includes(view) ? view : null;
}

/** Scope selectors and bubbling events to one view, never a sibling tab. */
export function getViewRoot(view: LibraryView): Document | Element {
  const win = getViewWindow(view);
  return singleViews.get(win) === view
    ? win.document
    : (view as unknown as Element);
}

export function getViewSelectedItems(
  view: LibraryView | null | undefined,
): Zotero.Item[] {
  if (!isViewLive(view)) return [];
  const win = getViewWindow(view);
  const tree = view.itemsView;
  if (tree?.getSelectedItems) return Array.from(tree.getSelectedItems() ?? []);
  if (supportsLibraryViews(win)) return [];
  return Array.from((win as any).ZoteroPane?.getSelectedItems?.() ?? []);
}

export function getViewLibraryID(
  view: LibraryView | null | undefined,
): number | null {
  if (!isViewLive(view)) return null;
  try {
    const tree = view.collectionsView;
    let id;
    if (tree?.getSelectedLibraryIDs) {
      const ids = tree.getSelectedLibraryIDs();
      if (ids.length !== 1) return null;
      id = ids[0];
    } else if (tree?.getSelectedLibraryID) {
      id = tree.getSelectedLibraryID();
    } else {
      const win = getViewWindow(view);
      if (!supportsLibraryViews(win))
        id = (win as any).ZoteroPane?.getSelectedLibraryID?.();
    }
    return typeof id === "number" && id > 0 ? id : null;
  } catch {
    return null;
  }
}

export function getContextLibraryView(
  win: Window | null | undefined,
  context?: any,
): LibraryView | null {
  if (!win || win.closed) return null;
  const tabID = context?.tabID;
  if (tabID == null) return getActiveLibraryView(win);
  const match = getLibraryViews(win).find((view) => view.tabID === tabID);
  if (match) return match;
  // An unloaded library tab must never redirect to a different library.
  // The menubar also supplies reader and note IDs. For these (and closed
  // tabs), use this window's most recently active library, if one exists.
  const isLibrary = supportsLibraryViews(win)
    ? (win as any).Zotero_Tabs?.isLibraryTab?.(tabID)
    : tabID === "zotero-pane";
  return isLibrary ? null : getActiveLibraryView(win);
}

export async function selectItemInView(
  win: Window,
  view: LibraryView | null,
  itemID: number,
  inLibraryRoot = false,
): Promise<boolean> {
  const pane = (win as any)?.ZoteroPane;
  if (!pane?.selectItem || win.closed) return false;
  if (view && (!isViewLive(view) || getViewWindow(view) !== win)) return false;
  if (!supportsLibraryViews(win))
    return (await pane.selectItem(itemID, { inLibraryRoot })) !== false;
  if (!view) return false;
  return (
    (await pane.selectItem(itemID, { inLibraryRoot, libraryView: view })) !==
    false
  );
}

function isLibraryTabType(type: unknown): boolean | null {
  // Zotero 11 tabs.js parseTabType: "library-unloaded" is a library tab
  // whose view is created when first shown. Zotero 10 only has "library".
  return typeof type === "string" ? type.split("-")[0] === "library" : null;
}

/**
 * Whether the selected tab of `win` is a library tab (also an unloaded one).
 * Uses the menubar context first (standalone.js onUpdateCustomMenus, 10.0.11
 * and 11.0: tabType = Zotero_Tabs.getTabInfo().type), then
 * Zotero_Tabs.selectedIsLibrary (11) or Zotero_Tabs.selectedType (10).
 * true if nothing can be determined, as before.
 */
export function isLibraryTabSelected(
  win: Window | null | undefined,
  context?: { tabType?: unknown } | null,
): boolean {
  try {
    const fromContext = isLibraryTabType(context?.tabType);
    if (fromContext !== null) return fromContext;
    const tabs = (win as any)?.Zotero_Tabs;
    if (!tabs) return true;
    if (typeof tabs.selectedIsLibrary === "boolean")
      return tabs.selectedIsLibrary;
    return isLibraryTabType(tabs.selectedType) ?? true;
  } catch (_error) {
    return true;
  }
}
