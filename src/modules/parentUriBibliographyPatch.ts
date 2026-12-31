import {
  getBibliographyBehaviorForChildItem,
  getConfiguredRelations,
} from "./parentUriRules";
import { extractParentURIsFromText } from "./parentUriExtra";
import {
  getActiveLabelConfig,
  getActiveProfileRevision,
} from "../config/profileStore";
import { getString } from "../utils/locale";
import {
  buildMissingParentMessage,
  type CitedContribution,
  decideMissingParentWarning,
  findContributionsWithoutParent,
} from "./missingParentWarning";

let patchInstalled = false;
// On the Zotero session of a document: what the last update collected, and
// which affected contributions MyZot reported last.
const CITED_CONTRIBUTIONS_KEY = "_myzotCitedContributions";
const MISSING_PARENT_WARNING_KEY = "_myzotMissingParentWarningKey";
let uninstallPatch: (() => void) | null = null;
const PATCH_FLAG = "__parentURIBibliographyPatchInstalled";
const BIBLIOGRAPHY_PATCH_FLAG = "__parentURIDynamicMergePatchInstalled";
const WARNING_COOLDOWN_MS = 5000;
const lastWarningAtByParentID = new Map<string, number>();

function getSessionPrototype() {
  return Zotero?.Integration?.Session?.prototype as any;
}

function areStringSetsEqual(a: Set<string>, b: Set<string>) {
  if (a.size !== b.size) {
    return false;
  }
  for (const value of a) {
    if (!b.has(value)) {
      return false;
    }
  }
  return true;
}

function getCitedItemIDSet(session: any) {
  return new Set<string>(Object.keys(session?.citationsByItemID || {}));
}

function getCitedItemUsageCountByID(session: any) {
  const counts = new Map<string, number>();
  for (const index in session?.citationsByIndex || {}) {
    const citation = session.citationsByIndex[index];
    if (!citation?.citationItems) {
      continue;
    }

    for (const citationItem of citation.citationItems) {
      const idRaw = citationItem?.id;
      const id = String(idRaw || "").trim();
      if (!id) {
        continue;
      }

      counts.set(id, (counts.get(id) || 0) + 1);
    }
  }

  return counts;
}

function mapFromRecord(record: any) {
  const map = new Map<string, number>();
  if (!record || typeof record !== "object") {
    return map;
  }

  for (const [key, value] of Object.entries(record)) {
    const numericValue =
      typeof value === "number" ? value : parseInt(`${value}`, 10);
    if (!Number.isInteger(numericValue) || numericValue <= 0) {
      continue;
    }
    map.set(String(key), numericValue);
  }

  return map;
}

function recordFromMap(map: Map<string, number>) {
  const record: Record<string, number> = {};
  for (const [key, value] of map.entries()) {
    if (!Number.isInteger(value) || value <= 0) {
      continue;
    }
    record[key] = value;
  }
  return record;
}

function getCitationItemNumericID(citationItem: any) {
  const citationItemID = citationItem?.id;
  return typeof citationItemID === "number"
    ? citationItemID
    : /^\d+$/.test(`${citationItemID}`)
      ? parseInt(`${citationItemID}`, 10)
      : null;
}

function getCitationItemZoteroItem(citationItem: any) {
  const numericID = getCitationItemNumericID(citationItem);
  if (!numericID) {
    return null;
  }

  return Zotero.Items.get(numericID) as Zotero.Item | null;
}

function getNumericItemIDFromCitationKey(id: string) {
  if (!/^\d+$/.test(id)) {
    return null;
  }
  const parsed = parseInt(id, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getItemTypeNameByID(itemTypeID: number) {
  try {
    return String(Zotero.ItemTypes.getName(itemTypeID) || "").trim();
  } catch (_error) {
    return "";
  }
}

function getZoteroItemTypeLabelByID(itemTypeID: number) {
  try {
    return String(Zotero.ItemTypes.getLocalizedString(itemTypeID) || "").trim();
  } catch (_error) {
    return "";
  }
}

function getEffectiveItemTypeLabelByID(itemTypeID: number) {
  const itemTypeName = getItemTypeNameByID(itemTypeID);
  if (!itemTypeName) {
    return getZoteroItemTypeLabelByID(itemTypeID);
  }

  const profileLabel = String(
    getActiveLabelConfig().itemTypeLabels?.[itemTypeName] || "",
  ).trim();
  if (profileLabel) {
    return profileLabel;
  }

  return getZoteroItemTypeLabelByID(itemTypeID) || itemTypeName;
}

function formatTypeLabelList(typeLabels: string[]) {
  if (!typeLabels.length) {
    return getString("parent-this-type");
  }

  if (typeLabels.length === 1) {
    return `„${typeLabels[0]}“`;
  }

  if (typeLabels.length === 2) {
    return getString("parent-and", {
      args: { first: `„${typeLabels[0]}“`, last: `„${typeLabels[1]}“` },
    });
  }

  const head = typeLabels
    .slice(0, -1)
    .map((label) => `„${label}“`)
    .join(", ");
  const tail = `„${typeLabels[typeLabels.length - 1]}“`;
  return getString("parent-and", { args: { first: head, last: tail } });
}

async function getLinkedAddParentChildTypeLabels(parentItem: Zotero.Item) {
  const parentURI = Zotero.URI.getItemURI(parentItem);
  if (!parentURI) {
    return [] as string[];
  }

  const libraryID =
    typeof parentItem.libraryID === "number" ? parentItem.libraryID : null;
  if (libraryID === null) {
    return [] as string[];
  }

  const labels = new Set<string>();
  const items = await Zotero.Items.getAll(libraryID, true);
  for (const item of items) {
    if (!item || item.deleted || !item.id) {
      continue;
    }
    if (parentItem.id && item.id === parentItem.id) {
      continue;
    }

    const behavior = getBibliographyBehaviorForChildItem(item);
    if (behavior !== "add-parent-uncited") {
      continue;
    }

    const childParentURIs = extractParentURIsFromText(
      String(item.getField("extra") || ""),
    );
    if (!childParentURIs.includes(parentURI)) {
      continue;
    }

    const childTypeLabel = getEffectiveItemTypeLabelByID(item.itemTypeID);
    if (childTypeLabel) {
      labels.add(childTypeLabel);
    }
  }

  return Array.from(labels.values());
}

async function maybeWarnOnDirectParentCitation(
  previousUsageCountByID: Map<string, number>,
  currentUsageCountByID: Map<string, number>,
) {
  const newlyCitedItemIDs = Array.from(currentUsageCountByID.entries())
    .filter(
      ([id, currentCount]) =>
        currentCount > (previousUsageCountByID.get(id) || 0),
    )
    .map(([id]) => id);
  if (!newlyCitedItemIDs.length) {
    return;
  }

  const warnings: Array<{
    parentID: string;
    parentTitle: string;
    parentTypeLabel: string;
    childTypeLabels: string[];
  }> = [];

  for (const citedItemID of newlyCitedItemIDs) {
    const numericID = getNumericItemIDFromCitationKey(citedItemID);
    if (!numericID) {
      continue;
    }

    const item = Zotero.Items.get(numericID) as Zotero.Item | undefined;
    if (!item || item.deleted || !item.id) {
      continue;
    }

    const childTypeLabels = await getLinkedAddParentChildTypeLabels(item);
    if (!childTypeLabels.length) {
      continue;
    }

    warnings.push({
      parentID: `${item.id}`,
      parentTitle: String(item.getField("title") || `Item ${item.id}`),
      parentTypeLabel: getEffectiveItemTypeLabelByID(item.itemTypeID),
      childTypeLabels,
    });
  }

  if (warnings.length) {
    showAlreadyCitedParentWarning(warnings);
  }
}

function getParentURIsFromCitationItem(citationItem: any): string[] {
  const uris = new Set<string>();

  for (const uri of extractParentURIsFromText(citationItem?.itemData?.note)) {
    uris.add(uri);
  }

  // Fallback for normal citation-edit/update flows where embedded itemData.note is not present.
  const item = getCitationItemZoteroItem(citationItem);
  if (item) {
    for (const uri of extractParentURIsFromText(
      String(item.getField("extra") || ""),
    )) {
      uris.add(uri);
    }
  }

  const result = Array.from(uris.values());
  if (result.length) {
    Zotero.debug(
      `[MyZot: Parent URI] Found ${result.length} parent-uri value(s) in citation item ${citationItem?.id ?? "unknown"}: ${result.join(", ")}`,
    );
  }
  return result;
}

function showAlreadyCitedParentWarning(
  warnings: Array<{
    parentID: string;
    parentTitle: string;
    parentTypeLabel: string;
    childTypeLabels: string[];
  }>,
) {
  if (!warnings.length) {
    return;
  }

  const now = Date.now();
  const warningByParentID = new Map<string, (typeof warnings)[number]>();
  for (const warning of warnings) {
    warningByParentID.set(warning.parentID, warning);
  }
  const filteredWarnings = Array.from(warningByParentID.values()).filter(
    (warning) => {
      const lastWarningAt = lastWarningAtByParentID.get(warning.parentID) || 0;
      if (now - lastWarningAt < WARNING_COOLDOWN_MS) {
        return false;
      }
      lastWarningAtByParentID.set(warning.parentID, now);
      return true;
    },
  );

  if (!filteredWarnings.length) {
    return;
  }

  const maxLines = 5;
  const firstWarning = filteredWarnings[0];
  const childTypeText = formatTypeLabelList(firstWarning.childTypeLabels);
  const parentTypeText = firstWarning.parentTypeLabel
    ? `„${firstWarning.parentTypeLabel}“`
    : getString("parent-this-type");

  const lines = filteredWarnings
    .slice(0, maxLines)
    .map((entry) => entry.parentTitle);
  const moreCount = filteredWarnings.length - maxLines;
  if (moreCount > 0) {
    lines.push(getString("parent-more", { args: { count: moreCount } }));
  }

  const additionalEntries =
    filteredWarnings.length > 1
      ? ` ${getString("parent-additional", { args: { items: lines.slice(1).join("; ") } })}`
      : "";
  const text =
    getString("parent-cited-warning", {
      args: { parent: parentTypeText, child: childTypeText },
    }) + additionalEntries;

  try {
    const win = Zotero.getMainWindow() as any;
    if (!win || typeof win.setTimeout !== "function") {
      return;
    }

    // Avoid breaking integration updates: show user hint asynchronously outside update execution path.
    win.setTimeout(() => {
      try {
        Services.prompt.alert(win, getString("notice-title"), text);
      } catch (error) {
        Zotero.logError(error as Error);
      }
    }, 0);
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

function getContributionTitle(item: Zotero.Item) {
  try {
    return (
      String(item.getField("title") || "").trim() ||
      String((item as any).getDisplayTitle?.() || "").trim() ||
      `${item.id}`
    );
  } catch (_error) {
    return `${item.id}`;
  }
}

/**
 * Shows the message once the Word command has finished (document written,
 * progress bar closed, Word activated again), so that it never blocks or
 * breaks the update. Not awaited by the update: Zotero resolves
 * currentCommandPromise only after the update has returned.
 */
async function showMissingParentWarningAfterCommand(
  text: string,
  isCurrent: () => boolean,
) {
  try {
    for (let attempt = 0; attempt < 10; attempt++) {
      const pending = (Zotero.Integration as any)?.currentCommandPromise;
      if (pending && typeof pending.then === "function") {
        await pending;
      }
      // A new Word command may have started in the meantime.
      if (!(Zotero.Integration as any)?.currentDoc) {
        break;
      }
      await Zotero.Promise.delay(500);
    }
    if (!isCurrent()) {
      return;
    }
    const win = Zotero.getMainWindow() as any;
    if (!win) {
      return;
    }
    try {
      // Word is in front after the update; bring Zotero forward so that the
      // message is not hidden behind the document.
      (Zotero.Utilities as any).Internal?.activate?.(win);
    } catch (error) {
      Zotero.logError(error as Error);
    }
    Services.prompt.alert(win, getString("notice-title"), text);
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

function maybeWarnOnMissingParents(session: any, isCurrent: () => boolean) {
  const collected = session?.[CITED_CONTRIBUTIONS_KEY];
  if (!collected || !Array.isArray(collected.citedContributions)) {
    return;
  }
  const affected = findContributionsWithoutParent(
    collected.citedContributions,
    collected.resolvedURIs instanceof Set ? collected.resolvedURIs : new Set(),
  );
  const decision = decideMissingParentWarning(
    session[MISSING_PARENT_WARNING_KEY],
    affected,
  );
  session[MISSING_PARENT_WARNING_KEY] = decision.key;
  if (!decision.report) {
    return;
  }
  Zotero.debug(
    `[MyZot: Parent URI] No main work for ${affected.length} cited contribution(s): ${decision.key}`,
  );
  const text = buildMissingParentMessage(affected);
  void showMissingParentWarningAfterCommand(text, isCurrent);
}

async function addParentItemsToUncited(
  this: any,
  bibliography = this.bibliography,
) {
  this[CITED_CONTRIBUTIONS_KEY] = null;
  if (!bibliography || !this?.uriMap || !this?.citationsByIndex) {
    this._dynamicParentUncitedItemIDs = new Set();
    return;
  }

  const parentURIs = new Set<string>();
  const citedContributions: CitedContribution[] = [];
  const resolvedURIs = new Set<string>();
  for (const index in this.citationsByIndex) {
    const citation = this.citationsByIndex[index];
    if (!citation?.citationItems) {
      continue;
    }
    for (const citationItem of citation.citationItems) {
      const childItem = getCitationItemZoteroItem(citationItem);
      const behavior = childItem
        ? getBibliographyBehaviorForChildItem(childItem)
        : null;
      if (behavior === "no-parent-injection") {
        continue;
      }

      const childParentURIs = getParentURIsFromCitationItem(citationItem);
      for (const uri of childParentURIs) {
        parentURIs.add(uri);
      }
      if (childItem?.id && behavior === "add-parent-uncited") {
        citedContributions.push({
          id: `${childItem.id}`,
          title: getContributionTitle(childItem),
          addsParent: true,
          parentURIs: childParentURIs,
        });
      }
    }
  }
  // Read after the update; resolvedURIs fills while the main works are found.
  this[CITED_CONTRIBUTIONS_KEY] = { citedContributions, resolvedURIs };

  if (!parentURIs.size) {
    this._dynamicParentUncitedItemIDs = new Set();
    Zotero.debug("[MyZot: Parent URI] No parent-uri values found in citations");
    return;
  }

  const dynamicParentIDs = new Set<string>();
  for (const parentURI of parentURIs) {
    let parentItem: any;
    try {
      [parentItem] = await this.uriMap.getZoteroItemForURIs([parentURI]);
    } catch (e) {
      Zotero.logError(e as Error);
      Zotero.debug(
        `[MyZot: Parent URI] Error while resolving parent-uri ${parentURI}`,
      );
      continue;
    }

    if (!parentItem) {
      Zotero.debug(`[MyZot: Parent URI] parent-uri not resolved: ${parentURI}`);
      continue;
    }
    resolvedURIs.add(parentURI);

    const id = parentItem.cslItemID ? parentItem.cslItemID : parentItem.id;
    const idString = `${id}`;
    if (this.citationsByItemID?.[id]) {
      Zotero.debug(
        `[MyZot: Parent URI] Parent item already cited, skipping uncited add: ${idString}`,
      );
      continue;
    }

    dynamicParentIDs.add(idString);

    if (bibliography.uncitedItemIDs.has(idString)) {
      Zotero.debug(
        `[MyZot: Parent URI] Parent item already present in manual uncited list: ${idString}`,
      );
    } else {
      Zotero.debug(
        `[MyZot: Parent URI] Parent item added to dynamic uncited runtime list: ${idString} (from ${parentURI})`,
      );
    }
  }

  this._dynamicParentUncitedItemIDs = dynamicParentIDs;

  if (dynamicParentIDs.size) {
    Zotero.debug(
      `[MyZot: Parent URI] Prepared ${dynamicParentIDs.size} dynamic parent uncited item(s) for runtime bibliography rendering`,
    );
  } else {
    Zotero.debug(
      "[MyZot: Parent URI] No dynamic parent uncited items prepared",
    );
  }
}

export function installParentUriBibliographyPatch() {
  if (patchInstalled) {
    return false;
  }

  const sessionPrototype = getSessionPrototype();
  if (!sessionPrototype) {
    Zotero.debug("[MyZot: Parent URI] Session prototype not available yet");
    return false;
  }
  if (sessionPrototype[PATCH_FLAG]) {
    Zotero.logError(
      new Error("[MyZot: Parent URI] Session is already patched"),
    );
    return false;
  }

  const originalUpdateDocument = sessionPrototype._updateDocument;
  const originalEditBibliography = sessionPrototype.editBibliography;
  if (
    typeof originalUpdateDocument !== "function" ||
    typeof originalEditBibliography !== "function"
  ) {
    Zotero.logError(
      new Error("[MyZot: Parent URI] Integration methods missing"),
    );
    return false;
  }

  const bibliographyPrototype = Zotero?.Integration?.Bibliography
    ?.prototype as any;
  const originalGetCiteprocBibliography =
    bibliographyPrototype?.getCiteprocBibliography;
  if (
    !bibliographyPrototype ||
    bibliographyPrototype[BIBLIOGRAPHY_PATCH_FLAG] ||
    typeof originalGetCiteprocBibliography !== "function"
  ) {
    Zotero.logError(new Error("[MyZot: Parent URI] Bibliography unavailable"));
    return false;
  }

  let active = true;
  const patchedGetCiteprocBibliography = function (this: any, citeproc: any) {
    if (!active || !getConfiguredRelations().length) {
      return originalGetCiteprocBibliography.call(this, citeproc);
    }
    const session = Zotero.Integration.currentSession as any;
    if (
      session?._dynamicParentUncitedProfileRevision !==
      getActiveProfileRevision()
    ) {
      return originalGetCiteprocBibliography.call(this, citeproc);
    }
    const dynamicIDs = session?._dynamicParentUncitedItemIDs as
      Set<string> | undefined;

    if (!dynamicIDs || !dynamicIDs.size) {
      return originalGetCiteprocBibliography.call(this, citeproc);
    }

    const originalUncited = new Set(this.uncitedItemIDs as Set<string>);
    try {
      for (const id of dynamicIDs.values()) {
        this.uncitedItemIDs.add(`${id}`);
      }
      return originalGetCiteprocBibliography.call(this, citeproc);
    } finally {
      this.uncitedItemIDs.clear();
      for (const id of originalUncited.values()) {
        this.uncitedItemIDs.add(id);
      }
    }
  };

  const patchedUpdateDocument = async function (
    this: any,
    forceCitations: any,
    forceBibliography: any,
    ignoreCitationChanges: any,
  ) {
    if (!active || !getConfiguredRelations().length) {
      return originalUpdateDocument.call(
        this,
        forceCitations,
        forceBibliography,
        ignoreCitationChanges,
      );
    }
    const profileRevision = getActiveProfileRevision();
    const isCurrent = () =>
      active && getActiveProfileRevision() === profileRevision;
    const previousCitedItemIDs = new Set<string>(
      (this._lastCitedItemIDs as Set<string> | undefined)?.values?.() || [],
    );
    const previousUsageCountByID = mapFromRecord(
      this._lastCitedItemUsageCountByID,
    );
    const previousDynamicIDs = new Set<string>(
      (
        this._dynamicParentUncitedItemIDs as Set<string> | undefined
      )?.values?.() || [],
    );

    this[CITED_CONTRIBUTIONS_KEY] = null;
    // Without citations no main work is added. Zotero 11 then removes the
    // bibliography itself (integration.js, _updateDocument): only
    // citationsByIndex counts, uncited entries do not keep it, and the
    // removal wins over forceBibliography. Nothing here works against that.
    if (this.bibliography && Object.keys(this.citationsByIndex || {}).length) {
      try {
        await addParentItemsToUncited.call(this);
      } catch (error) {
        Zotero.logError(error as Error);
        this._dynamicParentUncitedItemIDs = new Set();
      }
    } else {
      this._dynamicParentUncitedItemIDs = new Set();
    }

    if (!isCurrent()) {
      this._dynamicParentUncitedItemIDs = new Set();
      return originalUpdateDocument.call(
        this,
        forceCitations,
        forceBibliography,
        ignoreCitationChanges,
      );
    }
    this._dynamicParentUncitedProfileRevision = profileRevision;

    const currentDynamicIDs = new Set<string>(
      (
        this._dynamicParentUncitedItemIDs as Set<string> | undefined
      )?.values?.() || [],
    );
    const currentCitedItemIDs = getCitedItemIDSet(this);

    // If cited item membership changed (e.g., a citation field/footnote was removed),
    // force bibliography regeneration on the next Zotero-triggered update.
    if (
      this.bibliography &&
      !areStringSetsEqual(previousCitedItemIDs, currentCitedItemIDs)
    ) {
      Zotero.debug(
        `[MyZot: Parent URI] Cited item set changed (${previousCitedItemIDs.size} -> ${currentCitedItemIDs.size}), forcing bibliography refresh`,
      );
      this.bibliographyHasChanged = true;
      forceBibliography = true;
    }

    // Keep bibliography in sync on every citation update while dynamic-parent handling is active.
    if (
      this.bibliography &&
      (previousDynamicIDs.size || currentDynamicIDs.size)
    ) {
      this.bibliographyHasChanged = true;
      forceBibliography = true;
    }

    if (!areStringSetsEqual(previousDynamicIDs, currentDynamicIDs)) {
      Zotero.debug(
        `[MyZot: Parent URI] Dynamic parent uncited set changed (${previousDynamicIDs.size} -> ${currentDynamicIDs.size}), forcing bibliography refresh`,
      );
      this.bibliographyHasChanged = true;
      forceBibliography = true;
    }

    const result = await originalUpdateDocument.call(
      this,
      forceCitations,
      forceBibliography,
      ignoreCitationChanges,
    );

    if (!isCurrent()) {
      return result;
    }

    const postUpdateCitedItemIDs = getCitedItemIDSet(this);
    const postUpdateUsageCountByID = getCitedItemUsageCountByID(this);

    try {
      await maybeWarnOnDirectParentCitation(
        previousUsageCountByID,
        postUpdateUsageCountByID,
      );
    } catch (error) {
      Zotero.logError(error as Error);
    }

    try {
      maybeWarnOnMissingParents(this, isCurrent);
    } catch (error) {
      Zotero.logError(error as Error);
    }

    this._lastCitedItemIDs = postUpdateCitedItemIDs;
    this._lastCitedItemUsageCountByID = recordFromMap(postUpdateUsageCountByID);

    return result;
  };

  const patchedEditBibliography = async function (
    this: any,
    bibliography: any,
  ) {
    if (!active || !getConfiguredRelations().length) {
      return originalEditBibliography.call(this, bibliography);
    }
    const profileRevision = getActiveProfileRevision();
    const isCurrent = () =>
      active && getActiveProfileRevision() === profileRevision;
    if (!Object.keys(this.citationsByIndex).length) {
      throw new Error(
        "Integration.Session.editBibliography: called without loaded citations",
      );
    }
    await this._updateCitations();
    if (!isCurrent()) {
      return originalEditBibliography.call(this, bibliography);
    }
    await bibliography.loadItemData();
    if (!isCurrent()) {
      return originalEditBibliography.call(this, bibliography);
    }
    try {
      await addParentItemsToUncited.call(this, bibliography);
    } catch (error) {
      Zotero.logError(error as Error);
      this._dynamicParentUncitedItemIDs = new Set();
    }
    if (!isCurrent()) {
      this._dynamicParentUncitedItemIDs = new Set();
      return originalEditBibliography.call(this, bibliography);
    }
    this._dynamicParentUncitedProfileRevision = profileRevision;
    await bibliography.getCiteprocBibliography(this.style);
    if (!isCurrent()) {
      return originalEditBibliography.call(this, bibliography);
    }

    const bibliographyEditor = new Zotero.Integration.BibliographyEditInterface(
      bibliography,
      this.citationsByItemID,
      this.style,
    );

    await Zotero.Integration.displayDialog(
      "chrome://zotero/content/integration/editBibliographyDialog.xhtml",
      "resizable",
      bibliographyEditor,
      "bibliography",
    );
    if (bibliographyEditor.cancelled) {
      throw new (Zotero as any).Exception.UserCancelled("bibliography editing");
    }

    this.bibliographyDataHasChanged = this.bibliographyHasChanged = true;
    this.bibliography = bibliographyEditor.bibliography;
  };

  bibliographyPrototype.getCiteprocBibliography =
    patchedGetCiteprocBibliography;
  bibliographyPrototype[BIBLIOGRAPHY_PATCH_FLAG] = true;
  sessionPrototype._updateDocument = patchedUpdateDocument;
  sessionPrototype.editBibliography = patchedEditBibliography;
  sessionPrototype[PATCH_FLAG] = true;
  patchInstalled = true;
  uninstallPatch = () => {
    active = false;
    if (sessionPrototype._updateDocument === patchedUpdateDocument) {
      sessionPrototype._updateDocument = originalUpdateDocument;
    }
    if (sessionPrototype.editBibliography === patchedEditBibliography) {
      sessionPrototype.editBibliography = originalEditBibliography;
    }
    if (
      bibliographyPrototype.getCiteprocBibliography ===
      patchedGetCiteprocBibliography
    ) {
      bibliographyPrototype.getCiteprocBibliography =
        originalGetCiteprocBibliography;
    }
    delete sessionPrototype[PATCH_FLAG];
    delete bibliographyPrototype[BIBLIOGRAPHY_PATCH_FLAG];
  };
  Zotero.debug("[MyZot: Parent URI] Installed integration patch");
  return true;
}

export function uninstallParentUriBibliographyPatch() {
  uninstallPatch?.();
  uninstallPatch = null;
  patchInstalled = false;
}
