import { getActiveProfileDefinition } from "../config/profileStore";
import { getConfiguredRelations } from "./parentUriRules";

type ItemTypeEntry = { id: number; name: string };
type ItemTypeGetter = () => ItemTypeEntry[];

let originalGetPrimaryTypes: ItemTypeGetter | null = null;
let originalGetSecondaryTypes: ItemTypeGetter | null = null;
let patchedGetPrimaryTypes: ItemTypeGetter | null = null;
let patchedGetSecondaryTypes: ItemTypeGetter | null = null;

function getChildTypeNames() {
  return new Set<string>(
    getConfiguredRelations().map((relation) => relation.childTypeName),
  );
}

function getPinnedTypes(childTypeNames: Set<string>) {
  const configured = getActiveProfileDefinition().newItemMenuTypes;
  const pinned = new Map<string, ItemTypeEntry>();
  if (!Array.isArray(configured)) {
    return pinned;
  }

  for (const value of configured as unknown[]) {
    const name = typeof value === "string" ? value.trim() : "";
    if (!name || childTypeNames.has(name)) {
      continue;
    }
    const id = Zotero.ItemTypes.getID(name);
    if (typeof id === "number") {
      pinned.set(name, { id, name });
    }
  }
  return pinned;
}

// Zotero builds both "new item" menus from these two getters each time they open and
// uses them nowhere else. Changing the lists here keeps labels and commands in sync.
export function installNewItemTypeMenuPatch() {
  if (originalGetPrimaryTypes) {
    return;
  }

  const itemTypes = Zotero.ItemTypes as any;
  const basePrimary = itemTypes.getPrimaryTypes;
  const baseSecondary = itemTypes.getSecondaryTypes;
  if (
    typeof basePrimary !== "function" ||
    typeof baseSecondary !== "function"
  ) {
    return;
  }

  originalGetPrimaryTypes = basePrimary;
  originalGetSecondaryTypes = baseSecondary;

  patchedGetPrimaryTypes = () => {
    const recent = basePrimary.call(itemTypes) as ItemTypeEntry[];
    try {
      const childTypeNames = getChildTypeNames();
      const pinned = getPinnedTypes(childTypeNames);
      const others = recent.filter(
        (type) => !childTypeNames.has(type.name) && !pinned.has(type.name),
      );
      const limit = Math.max(recent.length, pinned.size);
      return [...pinned.values(), ...others].slice(0, limit);
    } catch (error) {
      Zotero.logError(error as Error);
      return recent;
    }
  };

  // Zotero's own getter already leaves out whatever getPrimaryTypes() returns.
  patchedGetSecondaryTypes = () => {
    const secondary = baseSecondary.call(itemTypes) as ItemTypeEntry[];
    try {
      const childTypeNames = getChildTypeNames();
      return secondary.filter((type) => !childTypeNames.has(type.name));
    } catch (error) {
      Zotero.logError(error as Error);
      return secondary;
    }
  };

  itemTypes.getPrimaryTypes = patchedGetPrimaryTypes;
  itemTypes.getSecondaryTypes = patchedGetSecondaryTypes;
}

export function uninstallNewItemTypeMenuPatch() {
  if (!originalGetPrimaryTypes) {
    return;
  }

  const itemTypes = Zotero.ItemTypes as any;
  if (itemTypes.getPrimaryTypes === patchedGetPrimaryTypes) {
    itemTypes.getPrimaryTypes = originalGetPrimaryTypes;
  }
  if (itemTypes.getSecondaryTypes === patchedGetSecondaryTypes) {
    itemTypes.getSecondaryTypes = originalGetSecondaryTypes;
  }

  originalGetPrimaryTypes = null;
  originalGetSecondaryTypes = null;
  patchedGetPrimaryTypes = null;
  patchedGetSecondaryTypes = null;
}
