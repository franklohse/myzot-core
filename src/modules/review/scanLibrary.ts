import type { LabelProfile } from "../../config/profileTypes";
import { getGenreFromExtra } from "../caseGenreExtra";
import { extractParentURIsFromText } from "../parentUriExtra";
import { Entry, Finding, reviewEntries } from "./reviewEntries";

const BATCH = 100;

async function readEntry(
  item: Zotero.Item,
  profile: LabelProfile,
): Promise<Entry> {
  const type = Zotero.ItemTypes.getName(item.itemTypeID);
  const rule = profile.libraryCheck?.types?.[type];
  const fields: Record<string, string> = Object.create(null);
  const keys = new Set([
    "shortTitle",
    ...(rule?.required ?? []),
    ...(rule?.duplicateBy ?? []),
    ...(rule?.anyOf?.flat() ?? []),
  ]);
  if (rule?.pageRange) keys.add("pages");
  for (const key of keys) {
    fields[key] =
      key === "genre"
        ? getGenreFromExtra(item.getField("extra"))
        : String(item.getField(key) || "").trim();
  }
  const entry: Entry = {
    id: item.id,
    type,
    title: String(item.getField("title", false, true) || "").trim(),
    fields,
  };
  if (rule?.checkNames) entry.creators = item.getCreators();
  if (
    profile.libraryCheck?.checkParents &&
    Array.isArray(profile.parentUri?.relations) &&
    profile.parentUri.relations.some((r) => r?.childType === type)
  ) {
    const links = extractParentURIsFromText(item.getField("extra"));
    if (links.length === 1) {
      try {
        const parent = await Zotero.URI.getURIItem(links[0]);
        if (parent) entry.parentIDs = [parent.id];
      } catch {
        // An unreadable link cannot identify a main work.
      }
    }
  }
  return entry;
}

export async function scanLibrary(
  libraryID: number,
  profile: LabelProfile,
  cancelled: () => boolean,
  // The check window yields on its own timer; a main window may close
  // meanwhile (Zotero 11 can have several, or none with a library).
  timerWindow?: Window | null,
) {
  const ids = await Zotero.Items.getAll(libraryID, true, false, true);
  const entries: Entry[] = [];
  const groups = new Map<Finding["kind"], Finding[]>();
  const pause = () =>
    new Promise<void>((resolve) => {
      const timer =
        timerWindow && !timerWindow.closed
          ? timerWindow
          : (Zotero.getMainWindow() as any);
      if (timer?.setTimeout) timer.setTimeout(resolve, 0);
      else resolve();
    });
  for (let start = 0; start < ids.length; start += BATCH) {
    if (cancelled()) return;
    const items = await Zotero.Items.getAsync(ids.slice(start, start + BATCH));
    for (const item of items) {
      if (
        item &&
        !item.deleted &&
        item.libraryID === libraryID &&
        item.isRegularItem()
      ) {
        entries.push(await readEntry(item, profile));
      }
    }
    await pause();
  }
  let count = 0;
  let processed = 0;
  for (const findings of reviewEntries(entries, profile)) {
    for (const finding of findings) {
      const group = groups.get(finding.kind) ?? [];
      group.push(finding);
      groups.set(finding.kind, group);
      count++;
    }
    if (++processed % BATCH === 0) {
      if (cancelled()) return;
      await pause();
    }
  }
  return { count, groups };
}
