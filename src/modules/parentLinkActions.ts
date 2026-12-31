/**
 * Changing the link between a contribution and its parent work by hand:
 * assigning another parent or taking the link away. This is the only way
 * besides the assistant in which MyZot rewrites the `parent-uri:` line in
 * Extra; parentUriChildSync.ts puts a line changed in Zotero's Extra field
 * back, so that the link cannot get lost by accident.
 */
import {
  linkRelatedBothWays,
  removeRelatedLink,
  unlinkRelatedBothWays,
} from "./parentRelatedLink";
import {
  listParentURILines,
  removeParentURIFromExtra,
  setParentURIInExtra,
} from "./parentUriExtra";
import {
  getRelationRuleForChildItem,
  isSupportedChildItem,
} from "./parentUriRules";
import { applyChildChanges } from "./reconcile/reconcileApply";
import { reloadSavedState } from "./reconcile/reconcilePlan";

export type ParentLinkFailure =
  | "notChild"
  | "noParent"
  | "wrongLibrary"
  | "wrongType"
  | "parentTrashed"
  | "sameItem"
  | "notEditable"
  | "saveFailed";

export type ParentLinkResult =
  { ok: true } | { ok: false; reason: ParentLinkFailure };

/**
 * Prefix of the reasons in `notifierData.parentUriChildSyncReason` of the
 * saves made here. parentUriChildSync.ts takes such a save as wanted.
 */
export const LINK_ACTION_REASON_PREFIX = "link-action:";
export const UNLINK_REASON = "link-action:unlink";
export const RELINK_REASON = "link-action:relink";

const OK: ParentLinkResult = { ok: true };
const failure = (reason: ParentLinkFailure): ParentLinkResult => ({
  ok: false,
  reason,
});

function getExtra(item: Zotero.Item) {
  try {
    return String(item.getField("extra") || "");
  } catch (error) {
    Zotero.logError(error as Error);
    return "";
  }
}

/** Whether the profile knows a parent work for entries of this type. */
export function isLinkableChild(item: Zotero.Item): boolean {
  try {
    return !!item && isSupportedChildItem(item);
  } catch (error) {
    Zotero.logError(error as Error);
    return false;
  }
}

/** Number of `parent-uri:` lines with a value; a repeated line counts. */
export function countParentLines(child: Zotero.Item): number {
  return child ? listParentURILines(getExtra(child)).length : 0;
}

export function hasParentLine(child: Zotero.Item): boolean {
  return countParentLines(child) > 0;
}

/** Address of an entry without its key: the address of its library. */
function getLibraryPrefix(item: Zotero.Item) {
  const uri = String(Zotero.URI.getItemURI(item) || "");
  const end = uri.lastIndexOf("/items/");
  return end > 0 ? uri.slice(0, end) : "";
}

/**
 * The entry a `parent-uri:` line points to, if it is in the library of the
 * contribution; also if it is in the trash or has the wrong type. Works
 * without waiting, so that menus can use it while they open.
 */
function resolveParentURI(child: Zotero.Item, uri: string): Zotero.Item | null {
  try {
    let key = "";
    const lookup = (Zotero.URI as any).getURIItemLibraryKey;
    if (typeof lookup === "function") {
      // Also knows the address the personal library had before it was
      // connected to an account.
      const found = lookup.call(Zotero.URI, uri);
      if (!found || found.libraryID !== child.libraryID) {
        return null;
      }
      key = String(found.key || "");
    } else {
      const match = /^(.+)\/items\/([A-Za-z0-9]+)$/.exec(uri);
      if (!match || match[1] !== getLibraryPrefix(child)) {
        return null;
      }
      key = match[2];
    }
    if (!key) {
      return null;
    }
    const item = Zotero.Items.getByLibraryAndKey(child.libraryID, key) as
      Zotero.Item | false | undefined;
    return item || null;
  } catch (error) {
    Zotero.logError(error as Error);
    return null;
  }
}

/** All entries the lines of a contribution point to, each once. */
function getFormerParents(child: Zotero.Item) {
  const parents: Zotero.Item[] = [];
  for (const uri of listParentURILines(getExtra(child))) {
    const parent = resolveParentURI(child, uri);
    if (parent && parent !== child && !parents.includes(parent)) {
      parents.push(parent);
    }
  }
  return parents;
}

function fitsRule(child: Zotero.Item, parent: Zotero.Item) {
  const rule = getRelationRuleForChildItem(child);
  return (
    !!rule &&
    Zotero.ItemTypes.getName(parent.itemTypeID) === rule.parentTypeName
  );
}

/** Whether `candidate` can be the parent work of `child`. */
export function checkParentCandidate(
  child: Zotero.Item,
  candidate: Zotero.Item | null | undefined,
): ParentLinkResult {
  if (!child?.id || !isLinkableChild(child)) {
    return failure("notChild");
  }
  if (!candidate?.id || !(candidate as any).key) {
    return failure("noParent");
  }
  if (candidate === child || candidate.id === child.id) {
    return failure("sameItem");
  }
  if (candidate.libraryID !== child.libraryID) {
    return failure("wrongLibrary");
  }
  if (candidate.deleted) {
    return failure("parentTrashed");
  }
  if (!fitsRule(child, candidate)) {
    return failure("wrongType");
  }
  return OK;
}

/**
 * The parent work of a contribution, or null: if there is no line or more
 * than one, or if the line points to nothing that can be a parent work.
 */
export function getLinkedParent(child: Zotero.Item): Zotero.Item | null {
  if (!child || !isLinkableChild(child)) {
    return null;
  }
  const uris = listParentURILines(getExtra(child));
  if (uris.length !== 1) {
    return null;
  }
  const parent = resolveParentURI(child, uris[0]);
  return parent && checkParentCandidate(child, parent).ok ? parent : null;
}

function isEditable(item: Zotero.Item) {
  try {
    if (typeof (item as any).isEditable === "function") {
      return !!(item as any).isEditable();
    }
    const library = Zotero.Libraries.get(item.libraryID) as any;
    return !library || library.editable !== false;
  } catch (error) {
    Zotero.logError(error as Error);
    return false;
  }
}

async function saveChild(child: Zotero.Item, reason: string) {
  await child.saveTx({
    skipSelect: true,
    notifierData: {
      parentUriChildSync: true,
      parentUriChildSyncReason: reason,
    },
  } as any);
}

/**
 * Changes the contribution and saves it. After a failed save the entry in
 * memory is read again, so that it does not differ from the saved one.
 */
async function changeChild(
  child: Zotero.Item,
  reason: string,
  mutate: () => void | Promise<void>,
): Promise<ParentLinkResult> {
  try {
    await mutate();
    await saveChild(child, reason);
    return OK;
  } catch (error) {
    Zotero.logError(error as Error);
    await reloadSavedState(child);
    return failure("saveFailed");
  }
}

/**
 * Takes the link to the parent work away: all `parent-uri:` lines and the
 * related link on both sides. The values of the contribution stay as they are.
 */
export async function unlinkChildFromParent(
  child: Zotero.Item,
): Promise<ParentLinkResult> {
  if (!child?.id || !isLinkableChild(child)) {
    return failure("notChild");
  }
  if (!hasParentLine(child)) {
    return failure("noParent");
  }
  if (!isEditable(child)) {
    return failure("notEditable");
  }
  const formerParents = getFormerParents(child);
  const result = await changeChild(child, UNLINK_REASON, async () => {
    child.setField("extra", removeParentURIFromExtra(getExtra(child)));
    for (const former of formerParents) {
      await removeRelatedLink(child, former);
    }
  });
  if (!result.ok) {
    return result;
  }
  for (const former of formerParents) {
    // The side of the contribution is saved; this takes the other side away.
    await unlinkRelatedBothWays(child, former);
  }
  return OK;
}

/**
 * Makes `parent` the parent work of `child`: one `parent-uri:` line instead
 * of what was there before, the values and editors the contribution takes
 * from its parent, and the related link on both sides. Former parents lose
 * their related link.
 */
export async function linkChildToParent(
  child: Zotero.Item,
  parent: Zotero.Item,
): Promise<ParentLinkResult> {
  const check = checkParentCandidate(child, parent);
  if (!check.ok) {
    return check;
  }
  if (!isEditable(child)) {
    return failure("notEditable");
  }
  const parentURI = String(Zotero.URI.getItemURI(parent) || "");
  if (!parentURI) {
    return failure("noParent");
  }
  const formerParents = getFormerParents(child).filter(
    (former) => former !== parent,
  );
  const result = await changeChild(child, RELINK_REASON, async () => {
    child.setField("extra", setParentURIInExtra(getExtra(child), parentURI));
    for (const former of formerParents) {
      await removeRelatedLink(child, former);
    }
    // The same values the assistant would write, and the related link in
    // the contribution.
    applyChildChanges(parent, child, () => true);
  });
  if (!result.ok) {
    return result;
  }
  for (const former of formerParents) {
    await unlinkRelatedBothWays(child, former);
  }
  await linkRelatedBothWays(child, parent);
  return OK;
}
