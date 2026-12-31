import {
  ConfiguredRelation,
  applyMirroredParentFields,
  getConfiguredRelations,
  getRelationRuleByTypes,
  getRelationCreateChildMenuLabel,
  isRelationConfigured,
} from "./parentUriRules";
import {
  askParentAuthorsAsEditors,
  buildChildCreators,
  createBookSectionFromParent,
} from "./nativeBookSectionCommandPatch";
import {
  appendParentURIToExtra,
  extractParentURIsFromText,
} from "./parentUriExtra";
import { focusAuthorFieldAfterItemSelection } from "../utils/focusCreatorField";
import { getActiveLabelConfig } from "../config/profileStore";
import { addParentRelatedLink, linkRelatedBothWays } from "./parentRelatedLink";
import {
  registerParentLinkMenu,
  unregisterParentLinkMenu,
} from "./parentLinkMenu";
import { getString } from "../utils/locale";
import {
  getContextLibraryView,
  getElementWindow,
  getViewSelectedItems,
  isViewLive,
  type LibraryView,
} from "../utils/libraryViews";

type MenuRelation = ConfiguredRelation;

let registeredMenuIDs: string[] = [];
const registeredMenuPaneIDByMenuID = new Map<string, string>();

function getZoteroMenuManager() {
  return (Zotero as any)?.MenuManager as
    | {
        registerMenu: (options: any) => string | false;
        unregisterMenu: (paneID: string) => boolean;
      }
    | undefined;
}

function getFallbackChildCreationMenuID() {
  return `${getMenuBaseID()}-encyclopediaArticle-from-book`;
}

function getMenuBaseID() {
  const addonRef = String(
    (globalThis as any)?.addon?.data?.config?.addonRef || "parenturibibpatch",
  );
  return `${addonRef}-create-child`;
}

// Zotero 11: a command acts in the window and library tab it came from.
// Both are fixed before the first await; Zotero 10 has one view per window.
type CommandTarget = { win: any; view: LibraryView | null };

function getCommandTarget(context?: any): CommandTarget {
  const win: any =
    getElementWindow(context?.menuElem) ?? Zotero.getMainWindow();
  return { win, view: getContextLibraryView(win, context) };
}

function promptString(
  win: any,
  title: string,
  text: string,
  defaultValue = "",
) {
  const input = { value: defaultValue };
  const checkbox = { value: false };
  const ok = Services.prompt.prompt(win, title, text, input, "", checkbox);
  if (!ok) {
    return null;
  }
  return input.value.trim();
}

function getFieldDisplayLabel(fieldName: string) {
  const normalizedFieldName = normalizeText(fieldName);
  if (!normalizedFieldName) {
    return fieldName;
  }

  try {
    const fieldID = Zotero.ItemFields.getID(normalizedFieldName);
    if (typeof fieldID === "number") {
      const localized = normalizeText(
        Zotero.ItemFields.getLocalizedString(fieldID),
      );
      if (localized) {
        return localized;
      }
    }
  } catch (_error) {
    // Ignore and fallback to field key.
  }

  return normalizedFieldName;
}

async function ensureParentLockedFieldsHaveValues(
  win: any,
  parentItem: Zotero.Item,
  relation: MenuRelation,
) {
  const rule = getRelationRuleByTypes(
    relation.childTypeName,
    relation.parentTypeName,
  );
  if (!rule) {
    return true;
  }

  const parentDisplayTitle =
    normalizeText(parentItem.getField("title")) ||
    normalizeText((parentItem as any).getDisplayTitle?.()) ||
    typeLabel(relation.parentTypeName);
  // Only touch the parent once every prompt is answered; a later cancel must not
  // leave unsaved values behind.
  const promptedValues = new Map<string, string>();

  for (const mapping of rule.mirroredFields) {
    if (mapping.required === false) {
      continue;
    }
    const parentField = normalizeText(mapping.parentField);
    if (!parentField || promptedValues.has(parentField)) {
      continue;
    }

    const currentParentValue = normalizeText(parentItem.getField(parentField));
    if (currentParentValue) {
      continue;
    }

    const fieldLabel = getFieldDisplayLabel(parentField);
    const promptedValue = promptString(
      win,
      getString("child-missing-field"),
      getString("child-enter-field", {
        args: { field: fieldLabel, title: parentDisplayTitle },
      }),
    );

    if (!promptedValue) {
      Services.prompt.alert(win, "MyZot", getString("child-cancel-empty"));
      return false;
    }

    promptedValues.set(parentField, promptedValue);
  }

  if (promptedValues.size) {
    for (const [parentField, value] of promptedValues) {
      parentItem.setField(parentField, value);
    }
    await parentItem.saveTx();
  }

  return true;
}

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function getSelectedSingleItem(selectedItems: Zotero.Item[] | undefined) {
  if (!selectedItems || selectedItems.length !== 1) {
    return null;
  }
  return selectedItems[0];
}

function getSelectedItemTypeName(selectedItem: Zotero.Item | null) {
  if (!selectedItem) {
    return "";
  }

  const directType = normalizeText((selectedItem as any).itemType);
  if (directType) {
    return directType;
  }

  try {
    return normalizeText(Zotero.ItemTypes.getName(selectedItem.itemTypeID));
  } catch (_error) {
    return "";
  }
}

function typeLabel(name: string) {
  const label = normalizeText(getActiveLabelConfig().itemTypeLabels?.[name]);
  if (label) return label;
  try {
    const id = Zotero.ItemTypes.getID(name);
    if (typeof id === "number") {
      const localized = normalizeText(Zotero.ItemTypes.getLocalizedString(id));
      if (localized) return localized;
    }
  } catch (_error) {
    // A profile can refer to a type unavailable in this Zotero version.
  }
  return getString("child-unknown-type");
}

function getMenuLabelForRelation(
  childTypeName: string,
  parentTypeName: string,
) {
  return getRelationCreateChildMenuLabel(
    childTypeName,
    parentTypeName,
    getString("child-create", { args: { type: typeLabel(childTypeName) } }),
  );
}

// Zotero's MenuManager sorts custom entries alphabetically by menuID (not registration
// order), so a zero-padded order index keeps the visual order in sync with the profile's
// relation order instead of the incidental alphabet of childTypeName.
function getMenuIDForRelation(relation: MenuRelation, orderIndex: number) {
  const orderPrefix = String(orderIndex).padStart(2, "0");
  return `${getMenuBaseID()}-${orderPrefix}-${relation.childTypeName}-from-${relation.parentTypeName}`;
}

function getMenuRelations() {
  return getConfiguredRelations();
}

function isRelationMenuHidden(
  relation: MenuRelation,
  selectedItems: Zotero.Item[] | undefined,
) {
  const selectedTypeName = getSelectedItemTypeName(
    getSelectedSingleItem(selectedItems),
  );
  if (!selectedTypeName) {
    return true;
  }

  if (selectedTypeName !== relation.parentTypeName) {
    return true;
  }

  return !isRelationConfigured(relation.childTypeName, relation.parentTypeName);
}

async function createChildFromSelection(relation: MenuRelation, context?: any) {
  const { win, view } = getCommandTarget(context);
  if (!view) {
    return;
  }
  if (!isRelationConfigured(relation.childTypeName, relation.parentTypeName)) {
    Services.prompt.alert(
      win,
      "MyZot",
      getString("child-unconfigured", {
        args: {
          child: typeLabel(relation.childTypeName),
          parent: typeLabel(relation.parentTypeName),
        },
      }),
    );
    return;
  }

  const selectedItem = getSelectedSingleItem(getViewSelectedItems(view));
  // The menu was opened for context.items; if the selection changed before
  // the click (other item, even of the same type), do nothing.
  if (
    context?.items &&
    (context.items.length !== 1 || context.items[0]?.id !== selectedItem?.id)
  ) {
    return;
  }
  const selectedTypeName = getSelectedItemTypeName(selectedItem);
  if (!selectedItem || selectedTypeName !== relation.parentTypeName) {
    Services.prompt.alert(
      win,
      "MyZot",
      getString("child-select-parent", {
        args: { type: typeLabel(relation.parentTypeName) },
      }),
    );
    return;
  }

  const childTypeID = Zotero.ItemTypes.getID(relation.childTypeName);
  if (typeof childTypeID !== "number") {
    Services.prompt.alert(
      win,
      "MyZot",
      getString("child-type-missing", {
        args: { type: typeLabel(relation.childTypeName) },
      }),
    );
    return;
  }

  if (
    !(await ensureParentLockedFieldsHaveValues(win, selectedItem, relation))
  ) {
    return;
  }
  if (relation.childTypeName === "bookSection") {
    await createBookSectionFromParent(selectedItem, view, win);
    return;
  }

  const child = new Zotero.Item(relation.childTypeName);
  child.libraryID = selectedItem.libraryID;
  child.setCollections(selectedItem.getCollections());

  // Explicitly set type by ID to ensure compatibility across Zotero versions.
  child.setType(childTypeID);
  const relationRule = getRelationRuleByTypes(
    relation.childTypeName,
    relation.parentTypeName,
  );
  if (relationRule?.askParentAuthorsAsEditors) {
    await askParentAuthorsAsEditors(selectedItem, win);
  }
  child.setCreators(
    buildChildCreators(selectedItem, relationRule?.creatorSeedMode),
  );

  const parentURI = normalizeText(Zotero.URI.getItemURI(selectedItem));
  if (parentURI) {
    const previousExtra = String(child.getField("extra") || "");
    const existingParentURIs = extractParentURIsFromText(previousExtra);
    if (!existingParentURIs.includes(parentURI)) {
      child.setField("extra", appendParentURIToExtra(previousExtra, parentURI));
    }
  }

  applyMirroredParentFields(selectedItem, child);
  addParentRelatedLink(child, selectedItem);

  await child.saveTx({
    notifierData: {
      parentUriChildSync: true,
      parentUriChildSyncReason: `relation-menu-create-${relation.childTypeName}`,
    },
    skipSelect: true,
  } as any);
  await linkRelatedBothWays(child, selectedItem);

  // Select in the view the command came from, even if the user switched
  // tabs meanwhile; an unloaded view is left alone.
  const itemsView = isViewLive(view) ? view.itemsView : null;
  if (child.id && typeof itemsView?.selectItem === "function") {
    await itemsView.selectItem(child.id, false);
    focusAuthorFieldAfterItemSelection(child.id, view);
  }
}

function getChildTypeMenuIconURI(childTypeName: string) {
  const normalizedTypeName = normalizeText(childTypeName);
  if (!normalizedTypeName) {
    return "";
  }

  const iconName = normalizedTypeName
    .replace(/(?<=^|[^A-Z])([A-Z])/g, "-$1")
    .toLowerCase();
  return `chrome://zotero/skin/item-type/16/light/${iconName}.svg`;
}

export function registerChildCreationMenu() {
  unregisterChildCreationMenu();
  registerParentLinkMenu(typeLabel);

  const relations = getMenuRelations();
  registeredMenuIDs = relations.map((relation, index) =>
    getMenuIDForRelation(relation, index),
  );

  for (let index = 0; index < relations.length; index++) {
    const relation = relations[index];
    const menuID = getMenuIDForRelation(relation, index);
    const iconURI = getChildTypeMenuIconURI(relation.childTypeName);

    try {
      const menuManager = getZoteroMenuManager();
      const command = (_ev?: Event, context?: any) => {
        createChildFromSelection(relation, context).catch((e) =>
          Zotero.logError(e),
        );
      };

      if (menuManager?.registerMenu) {
        const paneID = menuManager.registerMenu({
          menuID,
          pluginID: addon.data.config.addonID,
          target: "main/library/item",
          menus: [
            {
              menuType: "menuitem",
              icon: iconURI || undefined,
              onShowing: (_ev: Event, context: any) => {
                const menuElem = context?.menuElem as XUL.MenuItem | undefined;
                if (!menuElem) {
                  return;
                }
                menuElem.setAttribute("id", menuID);
                menuElem.setAttribute(
                  "label",
                  getMenuLabelForRelation(
                    relation.childTypeName,
                    relation.parentTypeName,
                  ),
                );
                // Zotero passes the items of the clicked view.
                context.setVisible(
                  !isRelationMenuHidden(relation, context.items),
                );
              },
              onCommand: command,
            },
          ],
        });

        if (typeof paneID !== "string") {
          throw new Error(`Menu registration failed for ${menuID}`);
        }

        registeredMenuPaneIDByMenuID.set(menuID, paneID);
      } else {
        const menuItemOptions: any = {
          tag: "menuitem",
          id: menuID,
          label: getMenuLabelForRelation(
            relation.childTypeName,
            relation.parentTypeName,
          ),
          onShowing: (elem: XUL.MenuItem) => {
            elem.setAttribute(
              "label",
              getMenuLabelForRelation(
                relation.childTypeName,
                relation.parentTypeName,
              ),
            );
          },
          isHidden: () =>
            isRelationMenuHidden(
              relation,
              getViewSelectedItems(getCommandTarget().view),
            ),
          commandListener: () => command(),
        };

        if (iconURI) {
          menuItemOptions.icon = iconURI;
        }

        (ztoolkit as any).Menu.register("item", menuItemOptions);
        registeredMenuPaneIDByMenuID.set(menuID, menuID);
      }
    } catch (error) {
      Zotero.logError(error as Error);
      registeredMenuIDs = registeredMenuIDs.filter((id) => id !== menuID);
    }
  }
}

export function unregisterChildCreationMenu() {
  unregisterParentLinkMenu();
  const menuManager = getZoteroMenuManager();
  if (!registeredMenuIDs.length && menuManager?.unregisterMenu) {
    registeredMenuPaneIDByMenuID.clear();
    return;
  }

  const menuIDs = registeredMenuIDs.length
    ? registeredMenuIDs
    : [getFallbackChildCreationMenuID()];

  for (const menuID of menuIDs) {
    const paneID = registeredMenuPaneIDByMenuID.get(menuID) || menuID;
    if (menuManager?.unregisterMenu) {
      menuManager.unregisterMenu(paneID);
      continue;
    }
    (ztoolkit as any).Menu.unregister(menuID);
  }

  registeredMenuIDs = [];
  registeredMenuPaneIDByMenuID.clear();
}
