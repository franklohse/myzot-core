import {
  getFieldName,
  getItemTypeName,
  resolveCreatorTypeLabel,
  resolveFieldLabel,
  resolveItemTypeLabel,
} from "./labelResolver";
import {
  getBaseFieldLabelForPreview,
  getBaseItemTypeLabelForPreview,
  getCreatorRowsPreviewNote,
} from "./labelOverlay";
import { FieldLabelPreviewRow } from "./labelTypes";
import {
  getCslCreatorLabel,
  getCslExtraRows,
  getCslFieldLabel,
} from "./cslFieldLabels";
import { getString } from "../utils/locale";
import {
  getActiveLibraryView,
  getViewSelectedItems,
  type LibraryView,
} from "../utils/libraryViews";

export function getLabelPreviewTitle() {
  return getString("preview-title");
}
const MAX_DIALOG_ROWS = 120;
const MAX_TEXT_ROWS = 50;

type LabelPreviewData = {
  title: string;
  itemTypeKey: string;
  itemTypeCurrentLabel: string;
  itemTypeOverrideLabel: string;
  fieldRows: FieldLabelPreviewRow[];
  creatorRows: FieldLabelPreviewRow[];
  /** Where the creator rows stand, if not in Zotero's usual place. */
  creatorRowsNote: string;
  extraRows: ReturnType<typeof getCslExtraRows>;
  cslError: boolean;
  extraError: boolean;
};

function getFieldNamesForItem(item: Zotero.Item) {
  const fieldNames = new Set<string>();
  const itemTypeFieldIDs = ((Zotero.ItemFields as any).getItemTypeFields?.(
    item.itemTypeID,
  ) || []) as number[];
  for (const fieldID of itemTypeFieldIDs) {
    const fieldName = getFieldName(fieldID);
    if (fieldName) fieldNames.add(fieldName);
  }
  for (const fieldName of item.getUsedFields(true) || []) {
    const normalized = getFieldName(fieldName);
    if (normalized) fieldNames.add(normalized);
  }
  return Array.from(fieldNames).sort((a, b) => a.localeCompare(b));
}

function buildFieldRows(item: Zotero.Item, itemTypeKey: string) {
  return getFieldNamesForItem(item).map((fieldKey) => {
    const zoteroLabel = getBaseFieldLabelForPreview(fieldKey);
    const resolution = resolveFieldLabel({
      field: fieldKey,
      itemType: itemTypeKey,
      fallbackLabel: zoteroLabel,
    });
    return {
      fieldKey,
      zoteroLabel,
      effectiveLabel: resolution.effectiveLabel,
      source: resolution.source,
      overrideLabel: resolution.overrideLabel,
      cslLabel: "?",
    };
  });
}

function buildCreatorRows(item: Zotero.Item, itemTypeKey: string) {
  return Zotero.CreatorTypes.getTypesForItemType(item.itemTypeID).map(
    (role) => {
      const zoteroLabel = Zotero.CreatorTypes.getLocalizedString(role.id);
      const resolution = resolveCreatorTypeLabel({
        itemTypeKey,
        creatorTypeKey: role.name,
        fallbackLabel: zoteroLabel,
      });
      return {
        fieldKey: role.name,
        zoteroLabel,
        effectiveLabel: resolution.effectiveLabel,
        source: resolution.source,
        overrideLabel: resolution.overrideLabel,
        cslLabel: "?",
      };
    },
  );
}

function getCreatorRowsNoteSafe(itemTypeKey: string) {
  try {
    return String(getCreatorRowsPreviewNote(itemTypeKey) || "");
  } catch (_error) {
    return "";
  }
}

function buildSelectedItemLabelPreviewData(
  win: Window,
  view: LibraryView | null = getActiveLibraryView(win),
): LabelPreviewData | null {
  // Only callers without a menu context resolve the active tab here.
  const item = getViewSelectedItems(view)[0];
  if (!item) return null;

  const itemTypeKey = getItemTypeName(item.itemTypeID);
  const itemTypeCurrentLabel = getBaseItemTypeLabelForPreview(item.itemTypeID);
  const itemTypeResolution = resolveItemTypeLabel(
    itemTypeKey,
    itemTypeCurrentLabel,
  );
  const data: LabelPreviewData = {
    title: String(item.getField("title") || `Item ${item.id ?? "?"}`),
    itemTypeKey,
    itemTypeCurrentLabel,
    itemTypeOverrideLabel: itemTypeResolution.overrideLabel || "",
    fieldRows: buildFieldRows(item, itemTypeKey),
    creatorRows: buildCreatorRows(item, itemTypeKey),
    creatorRowsNote: getCreatorRowsNoteSafe(itemTypeKey),
    extraRows: [],
    cslError: false,
    extraError: false,
  };
  try {
    for (const row of data.fieldRows) {
      row.cslLabel = getCslFieldLabel(itemTypeKey, row.fieldKey);
    }
    for (const row of data.creatorRows) {
      row.cslLabel = getCslCreatorLabel(itemTypeKey, row.fieldKey);
    }
  } catch (error) {
    Zotero.logError(error as Error);
    data.cslError = true;
    for (const row of [...data.fieldRows, ...data.creatorRows]) {
      row.cslLabel = "?";
    }
  }
  try {
    data.extraRows = getCslExtraRows(String(item.getField("extra") || ""));
  } catch (error) {
    Zotero.logError(error as Error);
    data.extraError = true;
  }
  return data;
}

function buildFieldTableLines(rows: FieldLabelPreviewRow[]) {
  const lines = [
    [
      getString("preview-internal"),
      getString("preview-native"),
      getString("preview-profile"),
      "CSL",
    ].join(" | "),
    "--------------+---------------+--------------+----",
  ];
  for (const row of rows.slice(0, MAX_TEXT_ROWS)) {
    lines.push(
      `${row.fieldKey} | ${row.zoteroLabel} | ${row.overrideLabel || ""} | ${row.cslLabel}`,
    );
  }
  if (rows.length > MAX_TEXT_ROWS) {
    lines.push(
      getString("preview-more-entries", {
        args: { count: rows.length - MAX_TEXT_ROWS },
      }),
    );
  }
  return lines;
}

function buildPreviewText(data: LabelPreviewData | null) {
  if (!data) return getString("preview-no-selection");

  const itemType = getString("preview-item-type");
  const lines = [
    getLabelPreviewTitle(),
    "",
    `${getString("preview-title-label")}: ${data.title}`,
    `${itemType} ${getString("preview-internal")}: ${data.itemTypeKey || getString("preview-unknown")}`,
    `${itemType} ${getString("preview-native")}: ${data.itemTypeCurrentLabel || getString("preview-empty")}`,
    `${itemType} ${getString("preview-profile")}: ${data.itemTypeOverrideLabel || ""}`,
    "",
    getString(data.cslError ? "preview-csl-unavailable" : "preview-csl-help"),
    "",
    getString("preview-fields"),
    ...buildFieldTableLines(data.fieldRows),
    "",
    getString("preview-creators"),
    ...(data.creatorRowsNote ? [data.creatorRowsNote] : []),
    ...(data.creatorRows.length
      ? buildFieldTableLines(data.creatorRows)
      : [getString("preview-no-creators")]),
    "",
    getString("preview-extra"),
    getString("preview-extra-help"),
  ];
  if (data.extraError) {
    lines.push(getString("preview-extra-error"));
  } else if (!data.extraRows.length) {
    lines.push(getString("preview-extra-empty"));
  } else {
    for (const row of data.extraRows.slice(0, MAX_TEXT_ROWS)) {
      lines.push(`${row.text} | ${row.cslLabel}`);
    }
    if (data.extraRows.length > MAX_TEXT_ROWS) {
      lines.push(
        getString("preview-more-entries", {
          args: { count: data.extraRows.length - MAX_TEXT_ROWS },
        }),
      );
    }
  }
  return lines.join("\n");
}

export function buildSelectedItemLabelPreviewText(
  win: Window,
  view?: LibraryView | null,
) {
  return buildPreviewText(buildSelectedItemLabelPreviewData(win, view));
}

function buildTable(headings: string[], rows: string[][]) {
  const headerStyle = {
    textAlign: "left",
    padding: "6px 8px",
    borderBottom: "1px solid #9995",
    fontWeight: "600",
    fontSize: "12px",
    whiteSpace: "nowrap",
  };
  const cellStyle = {
    padding: "4px 8px",
    verticalAlign: "top",
    fontSize: "12px",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  };
  return {
    tag: "table",
    namespace: "html",
    styles: { width: "100%", borderCollapse: "collapse", tableLayout: "auto" },
    children: [
      {
        tag: "thead",
        namespace: "html",
        children: [
          {
            tag: "tr",
            namespace: "html",
            children: headings.map((textContent) => ({
              tag: "th",
              namespace: "html",
              properties: { textContent },
              styles: headerStyle,
            })),
          },
        ],
      },
      {
        tag: "tbody",
        namespace: "html",
        children: rows.map((cells, index) => ({
          tag: "tr",
          namespace: "html",
          styles: { backgroundColor: index % 2 ? "#8881" : "transparent" },
          children: cells.map((textContent) => ({
            tag: "td",
            namespace: "html",
            properties: { textContent },
            styles: cellStyle,
          })),
        })),
      },
    ],
  };
}

function sectionTitle(textContent: string) {
  return {
    tag: "div",
    namespace: "html",
    properties: { textContent },
    styles: { marginTop: "12px", marginBottom: "4px", fontWeight: "600" },
  };
}

function sectionNote(textContent: string) {
  return {
    tag: "div",
    namespace: "html",
    properties: { textContent },
    styles: { marginBottom: "8px", whiteSpace: "normal" },
  };
}

function fieldTable(rows: FieldLabelPreviewRow[]) {
  return buildTable(
    [
      getString("preview-internal"),
      getString("preview-native"),
      getString("preview-profile"),
      "CSL",
    ],
    rows
      .slice(0, MAX_DIALOG_ROWS)
      .map((row) => [
        row.fieldKey,
        row.zoteroLabel,
        row.overrideLabel || "",
        row.cslLabel,
      ]),
  );
}

export function showSelectedItemLabelPreview(
  win?: any,
  view?: LibraryView | null,
) {
  const mainWin = win || (Zotero.getMainWindow() as any);
  const data = buildSelectedItemLabelPreviewData(mainWin, view);
  const previewText = buildPreviewText(data);
  if (!data) {
    Services.prompt.alert(mainWin, "MyZot", previewText);
    return;
  }

  const rows = [...data.fieldRows, ...data.creatorRows];
  const contentWidth =
    Math.max(
      getString("preview-internal").length,
      ...rows.map((row) => row.fieldKey.length),
    ) +
    Math.max(
      getString("preview-native").length,
      ...rows.map((row) => row.zoteroLabel.length),
    ) +
    Math.max(
      getString("preview-profile").length,
      ...rows.map((row) => (row.overrideLabel || "").length),
    ) +
    Math.max("CSL".length, ...rows.map((row) => row.cslLabel.length)) +
    20;
  const widthCh = Math.min(120, Math.max(72, contentWidth));
  const availWidth = Number(mainWin?.screen?.availWidth || 1366);
  const availHeight = Number(mainWin?.screen?.availHeight || 900);
  const widthPx = Math.min(
    Math.max(620, availWidth - 240),
    Math.max(620, Math.round(widthCh * 6.3 + 70)),
  );
  const heightPx = Math.min(
    Math.max(520, availHeight - 120),
    Math.max(
      520,
      320 +
        Math.min(MAX_DIALOG_ROWS, data.fieldRows.length) * 24 +
        Math.min(MAX_DIALOG_ROWS, data.creatorRows.length) * 24 +
        Math.min(MAX_DIALOG_ROWS, data.extraRows.length) * 24,
    ),
  );

  try {
    const children: any[] = [
      {
        tag: "div",
        namespace: "html",
        styles: {
          marginBottom: "4px",
          fontWeight: "600",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        },
        properties: { textContent: data.title },
      },
      {
        tag: "div",
        namespace: "html",
        styles: { marginBottom: "10px", whiteSpace: "pre-line" },
        properties: {
          textContent:
            `${getString("preview-item-type")} ${getString("preview-internal")}: ${data.itemTypeKey || getString("preview-unknown")}\n` +
            `${getString("preview-item-type")} ${getString("preview-native")}: ${data.itemTypeCurrentLabel || getString("preview-empty")}\n` +
            `${getString("preview-item-type")} ${getString("preview-profile")}: ${data.itemTypeOverrideLabel || ""}`,
        },
      },
      sectionNote(
        getString(
          data.cslError ? "preview-csl-unavailable" : "preview-csl-help",
        ),
      ),
      sectionTitle(getString("preview-fields")),
      fieldTable(data.fieldRows),
    ];
    if (data.fieldRows.length > MAX_DIALOG_ROWS) {
      children.push(
        sectionNote(
          getString("preview-more-fields", {
            args: { count: data.fieldRows.length - MAX_DIALOG_ROWS },
          }),
        ),
      );
    }
    children.push(sectionTitle(getString("preview-creators")));
    if (data.creatorRowsNote) {
      children.push(sectionNote(data.creatorRowsNote));
    }
    if (data.creatorRows.length) {
      children.push(fieldTable(data.creatorRows));
      if (data.creatorRows.length > MAX_DIALOG_ROWS) {
        children.push(
          sectionNote(
            getString("preview-more-roles", {
              args: { count: data.creatorRows.length - MAX_DIALOG_ROWS },
            }),
          ),
        );
      }
    } else {
      children.push(sectionNote(getString("preview-no-creators")));
    }
    children.push(
      sectionTitle(getString("preview-extra")),
      sectionNote(getString("preview-extra-help")),
    );
    if (data.extraError) {
      children.push(sectionNote(getString("preview-extra-error")));
    } else if (!data.extraRows.length) {
      children.push(sectionNote(getString("preview-extra-empty")));
    } else {
      children.push(
        buildTable(
          [getString("preview-extra-entry"), "CSL"],
          data.extraRows
            .slice(0, MAX_DIALOG_ROWS)
            .map((row) => [row.text, row.cslLabel]),
        ),
      );
      if (data.extraRows.length > MAX_DIALOG_ROWS) {
        children.push(
          sectionNote(
            getString("preview-more-entries", {
              args: { count: data.extraRows.length - MAX_DIALOG_ROWS },
            }),
          ),
        );
      }
    }

    new ztoolkit.Dialog(1, 1)
      .addCell(
        0,
        0,
        {
          tag: "div",
          namespace: "html",
          styles: {
            fontFamily:
              "'Segoe UI', 'Noto Sans', 'Helvetica Neue', Arial, sans-serif",
            fontSize: "12px",
            lineHeight: "1.4",
            width: `${widthCh}ch`,
            maxWidth: "96vw",
            maxHeight: "calc(100vh - 100px)",
            overflowY: "auto",
            color: "var(--text-color)",
            userSelect: "text",
          },
          children,
        },
        false,
      )
      .addButton(getString("preview-close"), "close")
      .open(`MyZot: ${getLabelPreviewTitle()}`, {
        centerscreen: true,
        resizable: true,
        fitContent: false,
        width: widthPx,
        height: heightPx,
      });
  } catch (e) {
    Zotero.logError(e as Error);
    Services.prompt.alert(mainWin, "MyZot", previewText);
  }
}
