// The decision type of a court decision (e.g. "Urt.", "Beschl.") lives in a
// line "Genre: <value>" in Zotero's Extra field, where citation styles pick
// it up as CSL "genre". Everything that reads or writes that line lives here.

// Spaces and tabs within a line, but no line breaks: an empty "Genre:" must
// not pick up the next line as its value.
const GENRE_LINE_RE = /^[^\S\r\n]*genre[^\S\r\n]*:(.*)$/i;
const NEW_GENRE_KEY = "Genre";

function splitLines(extra: string) {
  return extra.split("\n");
}

function lineValue(line: string) {
  const match = GENRE_LINE_RE.exec(line);
  return match ? match[1].trim() : null;
}

/** The first non-empty genre value in Extra, or "". */
export function getGenreFromExtra(extra: string | undefined | null) {
  if (typeof extra !== "string" || !extra) {
    return "";
  }
  for (const line of splitLines(extra)) {
    const value = lineValue(line);
    if (value) {
      return value;
    }
  }
  return "";
}

/**
 * Sets the genre line in Extra and leaves every other line as it is.
 * The first genre line is replaced in place (keeping its key spelling),
 * further genre lines are dropped; without one, the line is appended.
 * An empty value removes all genre lines.
 */
export function setGenreInExtra(
  extra: string | undefined | null,
  value: string,
) {
  const text = typeof extra === "string" ? extra : "";
  const nextValue = String(value ?? "").trim();
  const lines = text ? splitLines(text) : [];
  const result: string[] = [];
  let replaced = false;

  for (const line of lines) {
    if (lineValue(line) === null) {
      result.push(line);
      continue;
    }
    if (nextValue && !replaced) {
      const key = /^[^\S\r\n]*(genre)/i.exec(line)?.[1] || NEW_GENRE_KEY;
      const lineEnd = line.endsWith("\r") ? "\r" : "";
      result.push(`${key}: ${nextValue}${lineEnd}`);
      replaced = true;
    }
  }

  if (nextValue && !replaced) {
    if (!text) {
      return `${NEW_GENRE_KEY}: ${nextValue}`;
    }
    const base = text.endsWith("\n") ? text : `${text}\n`;
    return `${base}${NEW_GENRE_KEY}: ${nextValue}`;
  }

  return result.join("\n");
}
