import { getString } from "../utils/locale";

// Decides whether MyZot warns that cited contributions have no main work in
// the bibliography. Pure functions without Zotero, so that unit tests can
// check them. parentUriBibliographyPatch.ts collects the data and shows the
// message after the update of the document.

/** A contribution cited in the document, as seen while the update runs. */
export type CitedContribution = {
  id: string;
  title: string;
  /** The profile adds the main work of this type to the bibliography. */
  addsParent: boolean;
  /** Main work addresses written in the contribution, each once. */
  parentURIs: string[];
};

export type AffectedContribution = { id: string; title: string };

export const MAX_LISTED_TITLES = 5;

/**
 * Contributions whose main work the bibliography lacks: the profile adds the
 * main work, but the contribution names none, or none of the named main works
 * could be found (missing, in the trash). Sorted by id, each once.
 */
export function findContributionsWithoutParent(
  contributions: readonly CitedContribution[],
  resolvedURIs: ReadonlySet<string>,
): AffectedContribution[] {
  const affected = new Map<string, AffectedContribution>();
  for (const entry of contributions) {
    const id = String(entry?.id ?? "").trim();
    if (!id || !entry.addsParent || affected.has(id)) {
      continue;
    }
    const uris = Array.isArray(entry.parentURIs) ? entry.parentURIs : [];
    if (uris.some((uri) => resolvedURIs.has(uri))) {
      continue;
    }
    affected.set(id, { id, title: String(entry.title || "").trim() || id });
  }
  return Array.from(affected.values()).sort((a, b) =>
    a.id.localeCompare(b.id, "en", { numeric: true }),
  );
}

/** Identifies a set of affected contributions, independent of order. */
export function getWarningKey(affected: readonly AffectedContribution[]) {
  return Array.from(new Set(affected.map((entry) => entry.id)))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .join(",");
}

/**
 * Whether to warn: only if contributions are affected and the set differs
 * from the one reported last (undefined: nothing reported yet).
 */
export function decideMissingParentWarning(
  lastReportedKey: string | undefined,
  affected: readonly AffectedContribution[],
): { report: boolean; key: string | undefined } {
  if (!affected.length) {
    return { report: false, key: lastReportedKey };
  }
  const key = getWarningKey(affected);
  return key === lastReportedKey
    ? { report: false, key: lastReportedKey }
    : { report: true, key };
}

/** The message for the affected contributions, at most five titles. */
export function buildMissingParentMessage(
  affected: readonly AffectedContribution[],
) {
  const titles = affected
    .slice(0, MAX_LISTED_TITLES)
    .map((entry) =>
      getString("parent-missing-bib-title", { args: { title: entry.title } }),
    )
    .join(", ");
  const more = affected.length - MAX_LISTED_TITLES;
  const titleText =
    more > 0
      ? `${titles} ${getString("parent-missing-bib-more", { args: { more } })}`
      : titles;
  return affected.length === 1
    ? getString("parent-missing-bib-one", { args: { titles: titleText } })
    : getString("parent-missing-bib-other", {
        args: { count: affected.length, titles: titleText },
      });
}
