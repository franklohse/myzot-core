import { isParentURILine } from "../modules/parentUriExtra";
import { getString } from "../utils/locale";

function getCslVariables(item: object) {
  const cslItem: unknown = Zotero.Utilities.Item.itemToCSLJSON(item);
  if (
    !cslItem ||
    typeof cslItem !== "object" ||
    Array.isArray(cslItem) ||
    ("then" in cslItem && typeof cslItem.then === "function")
  ) {
    throw new Error("Die CSL-Zuordnung konnte nicht ermittelt werden.");
  }
  const variables = Object.keys(cslItem).filter(
    (variable) => variable !== "id" && variable !== "type",
  );
  return variables.join("; ") || "–";
}

export function getCslFieldLabel(itemType: string, field: string) {
  const textMapping =
    Zotero.Schema.CSL_TEXT_MAPPINGS[
      field as keyof typeof Zotero.Schema.CSL_TEXT_MAPPINGS
    ];
  if (textMapping) {
    return Array.isArray(textMapping)
      ? textMapping.join("; ")
      : String(textMapping);
  }
  const dateMapping =
    Zotero.Schema.CSL_DATE_MAPPINGS[
      field as keyof typeof Zotero.Schema.CSL_DATE_MAPPINGS
    ];
  if (dateMapping) {
    return Array.isArray(dateMapping)
      ? dateMapping.join("; ")
      : String(dateMapping);
  }
  if (field === "title" && itemType) return "title";
  if (field === "date" && itemType) return "issued";
  if (itemType === "bookSection" && field === "bookTitle")
    return "container-title";
  if (itemType === "case" && field === "caseName") return "title";
  if (itemType === "case" && field === "dateDecided") return "issued";
  if (itemType === "case" && field === "filingDate") return "issued; submitted";
  if (field === "notAField") return "–";
  return getCslVariables({ itemType, [field]: "2001-02-03" });
}

export function getCslCreatorLabel(itemType: string, creatorType: string) {
  const nameMapping = Zotero.Schema.CSL_NAME_MAPPINGS[creatorType];
  if (nameMapping)
    return Array.isArray(nameMapping)
      ? nameMapping.join("; ")
      : String(nameMapping);
  if (creatorType === "author" || creatorType === "editor") return creatorType;
  return getCslVariables({
    itemType,
    creators: [{ creatorType, firstName: "Example", lastName: "Example" }],
  });
}

export function getCslExtraRows(extra: string) {
  if (!extra.trim()) {
    return [];
  }
  const { CSL } = (
    Zotero as typeof Zotero & {
      CiteProc: {
        CSL: {
          NAME_VARIABLES: string[];
          DATE_VARIABLES: string[];
          NUMERIC_VARIABLES: string[];
          MULTI_FIELDS: string[];
        };
      };
    }
  ).CiteProc;
  const knownVariables = new Set<string>([
    ...Object.keys(Zotero.Schema.CSL_TEXT_MAPPINGS),
    ...Object.keys(Zotero.Schema.CSL_DATE_MAPPINGS),
    ...Object.values<string>(Zotero.Schema.CSL_NAME_MAPPINGS),
    ...CSL.NAME_VARIABLES,
    ...CSL.DATE_VARIABLES,
    ...CSL.NUMERIC_VARIABLES,
    ...CSL.MULTI_FIELDS,
    "type",
  ]);
  return extra
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      if (isParentURILine(line)) {
        return { text: line, cslLabel: getString("csl-link") };
      }
      const match =
        line.match(/^([A-Za-z _-]+):\s*(\S.*)$/) ||
        line.match(/^\{:([a-z_-]+|[A-Z]+):\s*(\S.*?)\}$/);
      if (!match) {
        return { text: line, cslLabel: getString("csl-unrecognized") };
      }

      const originalKey = match[1];
      const convertedLine: unknown = Zotero.Utilities.Item.extraToCSL(line);
      if (typeof convertedLine !== "string") {
        throw new Error("Die Extra-Angaben konnten nicht geprüft werden.");
      }
      const normalizedLine =
        convertedLine.match(/^([a-z_-]+|[A-Z]+):\s*([^}]+)$/) ||
        convertedLine.match(/^\{:([a-z_-]+|[A-Z]+):\s*([^}]+)\}$/);
      if (!normalizedLine) {
        return { text: line, cslLabel: getString("csl-unrecognized") };
      }
      const convertKey = (key: string) => {
        const converted: unknown = Zotero.Utilities.Item.extraToCSL(
          `${key}: example`,
        );
        if (typeof converted !== "string") {
          throw new Error("Die Extra-Angaben konnten nicht geprüft werden.");
        }
        return converted.match(/^([A-Za-z_-]+):/)?.[1] || "";
      };
      const normalized = normalizedLine[1];
      const probe = originalKey.replace(/[A-Za-z]/, (letter) =>
        letter === letter.toLowerCase()
          ? letter.toUpperCase()
          : letter.toLowerCase(),
      );
      const normalizedProbe = convertKey(probe);
      const recognized =
        knownVariables.has(normalized) ||
        normalized !== originalKey ||
        (normalizedProbe !== "" && normalizedProbe !== probe);

      return {
        text: line,
        cslLabel: recognized
          ? normalized === "type"
            ? getString("csl-item-type")
            : normalized
          : getString("csl-unrecognized"),
      };
    });
}
