// The link from a contribution to its main work is a line
// "parent-uri: <URI>" in Zotero's Extra field. Everything that reads or
// writes that line lives here.

// Spaces and tabs within a line, but no line breaks: an empty "parent-uri:"
// must not pick up the next line as its value.
const PARENT_URI_VALUE_RE =
  /^[^\S\r\n]*parent-uri[^\S\r\n]*:[^\S\r\n]*(\S+)[^\S\r\n]*$/gim;
const PARENT_URI_LINE_START_RE = /^\s*parent-uri\s*:/i;

/** Whether a single line of Extra is a parent link, valid or not. */
export function isParentURILine(line: string) {
  return PARENT_URI_LINE_START_RE.test(line);
}

/** The URI of every parent line in order; a repeated line is listed again. */
export function listParentURILines(text: string | undefined | null) {
  if (typeof text !== "string" || !text.trim()) {
    return [] as string[];
  }
  // matchAll works on a copy of the expression, so calls cannot disturb
  // each other through lastIndex.
  return Array.from(text.matchAll(PARENT_URI_VALUE_RE), (match) => match[1]);
}

/** Each linked parent URI once, in order of appearance. */
export function extractParentURIsFromText(text: string | undefined | null) {
  return Array.from(new Set(listParentURILines(text)));
}

export function getParentURIsFromItem(item: Zotero.Item) {
  return extractParentURIsFromText(String(item.getField("extra") || ""));
}

/** Appends a parent line without checking whether the URI is already there. */
export function appendParentURIToExtra(
  existingExtra: string,
  parentURI: string,
) {
  const trimmed = existingExtra.replace(/\s+$/, "");
  if (!trimmed) {
    return `parent-uri: ${parentURI}`;
  }
  return `${trimmed}\nparent-uri: ${parentURI}`;
}

/**
 * Takes all parent lines out, also invalid ones. The other lines stay as
 * they are, empty lines included; only the end is trimmed.
 */
export function removeParentURIFromExtra(extra: string) {
  return String(extra || "")
    .split("\n")
    .filter((line) => !isParentURILine(line))
    .join("\n")
    .replace(/\s+$/, "");
}

/** Replaces all parent lines, also invalid ones, by a single new one. */
export function setParentURIInExtra(extra: string, parentURI: string) {
  return appendParentURIToExtra(removeParentURIFromExtra(extra), parentURI);
}
