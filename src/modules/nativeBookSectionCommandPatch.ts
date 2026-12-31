import {
  applyMirroredParentFields,
  getRelationRuleByTypes,
  isRelationConfigured,
} from "./parentUriRules";
import {
  appendParentURIToExtra,
  extractParentURIsFromText,
} from "./parentUriExtra";
import { focusAuthorFieldAfterItemSelection } from "../utils/focusCreatorField";
import { addParentRelatedLink, linkRelatedBothWays } from "./parentRelatedLink";
import { getString } from "../utils/locale";
import {
  getActiveLibraryView,
  getMainWindows,
  getViewSelectedItems,
  isViewLive,
  type LibraryView,
} from "../utils/libraryViews";

const PATCH_FLAG = "__parentURIBookSectionCommandPatchInstalled";
const MENU_SELECTOR = ".zotero-menuitem-duplicate-and-convert";

// Zotero 11 can open several main windows. Each has its own ZoteroPane and
// its own #zotero-itemmenu (one per window, shared by its library tabs), so
// the patch is installed and removed per window.
const patchedWindows = new Map<Window, () => void>();

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function getMainWindow() {
  return Zotero.getMainWindow() as any;
}

function getSelectedSingleItemFromView(view: LibraryView | null) {
  const selectedItems = getViewSelectedItems(view);
  if (selectedItems.length !== 1) {
    return null;
  }
  return selectedItems[0];
}

function shouldEnableBookSectionCreateIntegration() {
  return isRelationConfigured("bookSection", "book");
}

function getCreatorTypeName(creator: any) {
  const directType = creator?.creatorType;
  const directTypeName = normalizeText(directType);
  if (directTypeName && !/^\d+$/.test(directTypeName)) {
    return directTypeName;
  }

  const creatorTypeID = Number(creator?.creatorTypeID ?? directType);
  if (!Number.isFinite(creatorTypeID)) {
    return "";
  }

  try {
    return normalizeText(Zotero.CreatorTypes.getName(creatorTypeID));
  } catch (_error) {
    return "";
  }
}

// A refusal is local to this session, not to one contribution type or window.
const askedParents = new Set<number>();

export async function askParentAuthorsAsEditors(
  parent: Zotero.Item,
  ownerWindow?: Window | null,
) {
  if (!parent.id || askedParents.has(parent.id)) return;

  try {
    const library = Zotero.Libraries.get(parent.libraryID);
    if (!library || !library.editable) return;
    const before = parent.getCreators();
    const roles = before.map(getCreatorTypeName);
    if (!roles.includes("author") || roles.includes("editor")) return;

    const prompt = Services.prompt as any;
    const win: any =
      ownerWindow && !ownerWindow.closed ? ownerWindow : getMainWindow();
    const title =
      normalizeText(parent.getField("title")) ||
      getString("reconcile-item-untitled");
    const flags =
      prompt.BUTTON_POS_0 * prompt.BUTTON_TITLE_IS_STRING +
      prompt.BUTTON_POS_1 * prompt.BUTTON_TITLE_IS_STRING +
      prompt.BUTTON_POS_1_DEFAULT;
    askedParents.add(parent.id);
    const choice = prompt.confirmEx(
      win,
      "MyZot",
      getString("child-editor-question", { args: { title } }),
      flags,
      getString("child-editor-accept"),
      getString("child-editor-decline"),
      "",
      null,
      { value: false },
    );
    if (choice !== 0) return;

    try {
      const editorID = Zotero.CreatorTypes.getID("editor");
      if (!editorID) throw new Error("Missing Zotero editor role");
      // getCreators() uses lastName even for one-field names. Only change
      // the numeric role; never rebuild a person's name from display text.
      const after = before.map((person, index) =>
        roles[index] === "author"
          ? {
              ...person,
              creatorTypeID: editorID as typeof person.creatorTypeID,
            }
          : person,
      );
      parent.setCreators(after, { strict: true });
      if ((await parent.saveTx()) === false) {
        throw new Error("Zotero refused to save the changed roles");
      }
    } catch (error) {
      Zotero.logError(error as Error);
      try {
        parent.setCreators(before);
      } finally {
        prompt.alert(win, "MyZot", getString("child-editor-error"));
      }
    }
  } catch (error) {
    // A missing prompt service or an unavailable library must not block creation.
    Zotero.logError(error as Error);
  }
}

export function buildChildCreators(
  item: Zotero.Item,
  seedMode: "authors-editors-to-editors" | "none" | undefined,
) {
  if (seedMode !== "authors-editors-to-editors") {
    return [] as any[];
  }

  const creators = (item.getCreators() || []) as any[];
  const normalizedCreators: any[] = [];

  for (const creator of creators) {
    const sourceTypeName = getCreatorTypeName(creator);
    if (
      sourceTypeName !== "author" &&
      sourceTypeName !== "editor" &&
      sourceTypeName !== "bookAuthor"
    ) {
      continue;
    }

    const fieldMode = creator?.fieldMode === 1 ? 1 : 0;
    if (fieldMode === 1) {
      // Zotero keeps a single-field name in lastName; `name` exists only in
      // the JSON format.
      const name =
        normalizeText(creator?.name) || normalizeText(creator?.lastName);
      if (name) {
        normalizedCreators.push({ creatorType: "editor", fieldMode, name });
      }
      continue;
    }

    const lastName = normalizeText(creator?.lastName);
    if (!lastName) {
      continue;
    }
    normalizedCreators.push({
      creatorType: "editor",
      firstName: normalizeText(creator?.firstName),
      lastName,
    });
  }

  return normalizedCreators;
}

function ensureParentURIOnCreatedBookSection(
  createdChildItem: Zotero.Item,
  sourceBookItem: Zotero.Item,
) {
  const parentURI = normalizeText(Zotero.URI.getItemURI(sourceBookItem));
  if (!parentURI) {
    return false;
  }

  const previousExtra = String(createdChildItem.getField("extra") || "");
  const existingParentURIs = extractParentURIsFromText(previousExtra);

  if (existingParentURIs.includes(parentURI)) {
    return false;
  }

  if (existingParentURIs.length > 0) {
    Zotero.debug(
      `[MyZot: Parent URI] Created bookSection ${createdChildItem.id ?? "?"} already contains a different parent-uri; skipping auto-append`,
    );
    return false;
  }

  const nextExtra = appendParentURIToExtra(previousExtra, parentURI);
  createdChildItem.setField("extra", nextExtra);
  return true;
}

// `view` is the library view (Zotero 11) or window adapter (Zotero 10) the
// command came from; it is held across every await below.
export async function createBookSectionFromParent(
  parentItem: Zotero.Item,
  view: LibraryView | null,
  ownerWindow?: Window | null,
) {
  const childTypeID = Zotero.ItemTypes.getID("bookSection");
  if (typeof childTypeID !== "number") {
    throw new Error("[MyZot: Parent URI] Item type not found: bookSection");
  }

  const child = new Zotero.Item("bookSection");
  child.libraryID = parentItem.libraryID;
  child.setCollections(parentItem.getCollections());
  child.setType(childTypeID);
  const relationRule = getRelationRuleByTypes("bookSection", "book");
  if (relationRule?.askParentAuthorsAsEditors) {
    await askParentAuthorsAsEditors(parentItem, ownerWindow);
  }
  child.setCreators(
    buildChildCreators(parentItem, relationRule?.creatorSeedMode),
  );
  applyMirroredParentFields(parentItem, child);
  ensureParentURIOnCreatedBookSection(child, parentItem);
  addParentRelatedLink(child, parentItem);

  await child.saveTx({
    notifierData: {
      parentUriChildSync: true,
      parentUriChildSyncReason: "native-book-section-create",
    },
    skipSelect: true,
  } as any);
  await linkRelatedBothWays(child, parentItem);

  const itemsView = isViewLive(view) ? view.itemsView : null;
  if (
    typeof child.id === "number" &&
    typeof itemsView?.selectItem === "function"
  ) {
    await itemsView.selectItem(child.id, false);
    focusAuthorFieldAfterItemSelection(child.id, view);
  }

  return child;
}

function updateDuplicateAndConvertMenuVisibility(
  popup: XUL.MenuPopup,
  view: LibraryView | null,
) {
  const menuItem = popup.querySelector(MENU_SELECTOR) as XUL.MenuItem | null;
  if (!menuItem) {
    return;
  }

  const selectedItem = getSelectedSingleItemFromView(view);
  if (!selectedItem) {
    return;
  }

  // `hidden` as a property: Zotero 11 treats any hidden attribute value,
  // "false" included, as hidden.
  if (selectedItem.itemType === "book") {
    // The book -> bookSection creation now has its own custom menu entry
    // (childCreationMenu.ts), so the native item is always suppressed here.
    menuItem.hidden = shouldEnableBookSectionCreateIntegration();
    return;
  }

  if (selectedItem.itemType === "bookSection") {
    menuItem.hidden = false;
  }
}

function installItemMenuVisibilityHandler(win: Window) {
  const popup = win.document?.querySelector(
    "#zotero-itemmenu",
  ) as XUL.MenuPopup | null;
  if (!popup) {
    return () => {};
  }

  const listener = (event: Event) => {
    if (event.target !== popup) {
      return;
    }
    // The item menu always opens for the window's active library view.
    const view = getActiveLibraryView(win);
    updateDuplicateAndConvertMenuVisibility(popup, view);
    Promise.resolve().then(() => {
      updateDuplicateAndConvertMenuVisibility(popup, view);
    });
  };

  popup.addEventListener("popupshowing", listener);
  return () => popup.removeEventListener("popupshowing", listener);
}

export function installNativeBookSectionCommandPatchForWindow(win: Window) {
  if (!win || win.closed || patchedWindows.has(win)) {
    return false;
  }
  const pane = (win as any).ZoteroPane_Local ?? (win as any).ZoteroPane;
  if (!pane || pane[PATCH_FLAG]) {
    return false;
  }

  const original = pane.duplicateAndConvertSelectedItem;
  if (typeof original !== "function") {
    return false;
  }

  let active = true;
  const override = async function (this: any, ...args: any[]) {
    if (!active) return original.apply(this, args);
    // Hold the view before any await (Zotero 11: library tabs can switch).
    const view = getActiveLibraryView(win);
    const sourceItem = getSelectedSingleItemFromView(view);
    const shouldHandleBookToBookSection =
      !!sourceItem &&
      sourceItem.itemType === "book" &&
      shouldEnableBookSectionCreateIntegration();

    if (shouldHandleBookToBookSection && sourceItem) {
      try {
        return await createBookSectionFromParent(sourceItem, view, win);
      } catch (error) {
        Zotero.logError(error as Error);
        return null;
      }
    }

    return original.apply(this, args);
  };

  pane.duplicateAndConvertSelectedItem = override;
  pane[PATCH_FLAG] = true;
  const removeMenuHandler = installItemMenuVisibilityHandler(win);
  patchedWindows.set(win, () => {
    active = false;
    removeMenuHandler();
    if (pane.duplicateAndConvertSelectedItem === override) {
      pane.duplicateAndConvertSelectedItem = original;
    }
    delete pane[PATCH_FLAG];
  });
  Zotero.debug(
    "[MyZot: Parent URI] Native duplicate-and-convert command patched",
  );
  return true;
}

export function uninstallNativeBookSectionCommandPatchForWindow(win: Window) {
  const restore = patchedWindows.get(win);
  if (!restore) {
    return;
  }
  patchedWindows.delete(win);
  try {
    restore();
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

export function installNativeBookSectionCommandPatch() {
  let installed = false;
  for (const win of getMainWindows()) {
    try {
      installed =
        installNativeBookSectionCommandPatchForWindow(win) || installed;
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
  return installed;
}

export function uninstallNativeBookSectionCommandPatch() {
  askedParents.clear();
  for (const win of [...patchedWindows.keys()]) {
    uninstallNativeBookSectionCommandPatchForWindow(win);
  }
}
