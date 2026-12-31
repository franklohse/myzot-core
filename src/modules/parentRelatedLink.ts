/**
 * Zotero's own "related" link between a contribution and its parent work. It
 * makes each of the two clickable in the other and is a second trace of the
 * link if the `parent-uri:` line in Extra gets lost. The line in Extra stays
 * the link MyZot works with.
 *
 * Zotero stores the link per entry. Its own "Related" pane sets it on both
 * entries, and the Zotero server adds the other direction when it syncs, so
 * MyZot sets both sides as well.
 */

/**
 * Reason in `notifierData.parentUriChildSyncReason` of saves that change
 * nothing but related links. parentUriChildSync.ts ignores them completely.
 */
export const RELATED_LINK_REASON = "link-action:related";

/** Keys of the entries listed as related in `item`, sorted. */
export function getRelatedKeys(item: Zotero.Item): string[] {
  try {
    const keys = (item as any).relatedItems;
    return Array.isArray(keys) ? keys.map(String).sort() : [];
  } catch (error) {
    Zotero.logError(error as Error);
    return [];
  }
}

/**
 * Lists `other` as related in `item`. Does not save. Returns true if the
 * link was added; a failure is logged and never stops the caller.
 */
export function addRelatedLink(item: Zotero.Item, other: Zotero.Item): boolean {
  try {
    if (
      !item ||
      !other ||
      item === other ||
      !(other as any).key ||
      item.libraryID !== other.libraryID ||
      typeof (item as any).addRelatedItem !== "function"
    ) {
      return false;
    }
    return !!(item as any).addRelatedItem(other);
  } catch (error) {
    Zotero.logError(error as Error);
    return false;
  }
}

/** Lists `parent` as related in `child`. Does not save. */
export function addParentRelatedLink(
  child: Zotero.Item,
  parent: Zotero.Item,
): boolean {
  return addRelatedLink(child, parent);
}

/**
 * Takes `other` off the related entries of `item`. Does not save. Returns
 * true if a link was removed.
 */
export async function removeRelatedLink(
  item: Zotero.Item,
  other: Zotero.Item,
): Promise<boolean> {
  try {
    if (
      !item ||
      !other ||
      typeof (item as any).removeRelatedItem !== "function"
    ) {
      return false;
    }
    // Zotero declares removeRelatedItem as async.
    return !!(await (item as any).removeRelatedItem(other));
  } catch (error) {
    Zotero.logError(error as Error);
    return false;
  }
}

/** Whether each of the two lists the other as related. */
export function isRelatedBothWays(a: Zotero.Item, b: Zotero.Item): boolean {
  const keyA = String((a as any)?.key || "");
  const keyB = String((b as any)?.key || "");
  return (
    !!keyA &&
    !!keyB &&
    getRelatedKeys(a).includes(keyB) &&
    getRelatedKeys(b).includes(keyA)
  );
}

/**
 * Saves an entry in which only related links changed, the way Zotero's own
 * "Related" pane does: the date of the last change stays as it is.
 */
export async function saveRelatedLinkChange(item: Zotero.Item) {
  await item.saveTx({
    skipDateModifiedUpdate: true,
    skipSelect: true,
    notifierData: {
      parentUriChildSync: true,
      parentUriChildSyncReason: RELATED_LINK_REASON,
    },
  } as any);
}

export type RelatedLinkChange = { child: boolean; parent: boolean };

async function changeAndSave(
  item: Zotero.Item,
  change: () => boolean | Promise<boolean>,
  revert: () => unknown,
): Promise<boolean> {
  let changed = false;
  try {
    changed = !!(await change());
    if (!changed) {
      return false;
    }
    await saveRelatedLinkChange(item);
    return true;
  } catch (error) {
    Zotero.logError(error as Error);
    if (changed) {
      // The entry in memory must not differ from the saved one.
      try {
        await revert();
      } catch (revertError) {
        Zotero.logError(revertError as Error);
      }
    }
    return false;
  }
}

/**
 * Lists contribution and parent as related in each other and saves the
 * entries that changed. Both must have been saved before. Returns which of
 * the two were changed; a failure is logged and never stops the caller.
 */
export async function linkRelatedBothWays(
  child: Zotero.Item,
  parent: Zotero.Item,
): Promise<RelatedLinkChange> {
  const result: RelatedLinkChange = { child: false, parent: false };
  if (!child?.id || !parent?.id || child === parent) {
    return result;
  }
  result.child = await changeAndSave(
    child,
    () => addRelatedLink(child, parent),
    () => removeRelatedLink(child, parent),
  );
  result.parent = await changeAndSave(
    parent,
    () => addRelatedLink(parent, child),
    () => removeRelatedLink(parent, child),
  );
  return result;
}

/**
 * Takes the related link between contribution and parent away on both sides
 * and saves the entries that changed. Returns which of the two were changed.
 */
export async function unlinkRelatedBothWays(
  child: Zotero.Item,
  parent: Zotero.Item,
): Promise<RelatedLinkChange> {
  const result: RelatedLinkChange = { child: false, parent: false };
  if (!child?.id || !parent?.id || child === parent) {
    return result;
  }
  result.child = await changeAndSave(
    child,
    () => removeRelatedLink(child, parent),
    () => addRelatedLink(child, parent),
  );
  result.parent = await changeAndSave(
    parent,
    () => removeRelatedLink(parent, child),
    () => addRelatedLink(parent, child),
  );
  return result;
}
