import { config } from "../../../package.json";
import { getActiveProfileDefinition } from "../../config/profileStore";
import type {
  CompletionChecklist,
  LabelProfile,
  LibraryCheck,
} from "../../config/profileTypes";
import { getString as t } from "../../utils/locale";
import type { Finding } from "./reviewEntries";
import { scanLibrary } from "./scanLibrary";
import {
  getActiveLibraryView,
  getViewLibraryID,
  isViewLive,
  selectItemInView,
  type LibraryView,
} from "../../utils/libraryViews";

const openLists = new Map<string, Window>();

// Zotero 11: several main windows and library tabs. A check window keeps the
// window and view it was opened from; result rows select there.
type Origin = { win: Window | null; view: LibraryView | null };

function getOrigin(win?: Window | null, view?: LibraryView | null): Origin {
  const owner =
    win && !win.closed
      ? win
      : ((Zotero.getMainWindow() as unknown as Window | null) ?? null);
  return {
    win: owner,
    view: isViewLive(view) ? view : owner ? getActiveLibraryView(owner) : null,
  };
}

function label(tool?: CompletionChecklist | LibraryCheck) {
  return (
    (Zotero.locale?.startsWith("en") && tool?.menuLabelEn) ||
    tool?.menuLabel ||
    ""
  );
}

export const reviewTools = [
  {
    id: "library-check",
    label: () => label(getActiveProfileDefinition().libraryCheck),
    command: (win?: Window | null, view?: LibraryView | null) =>
      openReview(false, win, view),
    needsView: true,
  },
  {
    id: "completion-checklist",
    label: () => label(getActiveProfileDefinition().completionChecklist),
    command: (win?: Window | null) => openReview(true, win),
  },
];

function element<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = parent.ownerDocument!.createElementNS(
    "http://www.w3.org/1999/xhtml",
    tag,
  ) as HTMLElementTagNameMap[K];
  if (text) node.textContent = text;
  parent.appendChild(node);
  return node;
}

function report(error: unknown, message: string) {
  Zotero.logError(error as Error);
  Services.prompt.alert(Zotero.getMainWindow() as any, "MyZot", message);
}

function checklist(
  body: HTMLElement,
  footer: HTMLElement,
  list: CompletionChecklist,
  id: string,
) {
  element(body, "p", list.intro);
  const pref = config.prefsPrefix + ".checklist." + encodeURIComponent(id);
  const saved = Zotero.Prefs.get(pref, true);
  const boxes: HTMLInputElement[] = [];
  const save = () => {
    try {
      Zotero.Prefs.set(
        pref,
        JSON.stringify(boxes.map((box) => box.checked)),
        true,
      );
    } catch (error) {
      report(error, t("review-save-error"));
    }
  };
  let checked: unknown = [];
  try {
    if (typeof saved === "string" && saved) checked = JSON.parse(saved);
  } catch {
    // Invalid local state must not prevent opening the checklist.
  }
  list.steps.forEach((step, i) => {
    const row = element(body, "label");
    const box = element(row, "input");
    box.type = "checkbox";
    box.checked = Array.isArray(checked) && checked[i] === true;
    boxes.push(box);
    box.addEventListener("change", save);
    const content = element(row, "span");
    element(content, "strong", step.title);
    element(content, "span", step.text);
  });
  element(footer, "button", t("review-reset")).addEventListener("click", () => {
    for (const box of boxes) box.checked = false;
    save();
  });
}

function describe(finding: Finding, profile: LabelProfile) {
  const fields = profile.itemTypes?.[finding.entry.type]?.fields;
  const name = (key: string) =>
    fields?.find((field) => field.key === key)?.label?.trim() ||
    (key === "genre"
      ? t("case-decision-type-label")
      : Zotero.ItemFields.getLocalizedString(key));
  switch (finding.kind) {
    case "missing":
      return t("review-enter", {
        args: {
          fields: finding.choices
            .map((group) => group.map(name).join(" " + t("review-and") + " "))
            .join(" " + t("review-or") + " "),
        },
      });
    case "duplicate":
      return t("review-compare", {
        args: { fields: finding.fields.map(name).join(", ") },
      });
    case "short-title":
      return t("review-distinguish", {
        args: { title: finding.entry.fields.shortTitle },
      });
    case "names":
      return t("review-name", { args: { name: finding.name } });
    case "parent":
      return t("review-link");
    case "pages":
      return t("review-range", { args: { field: name("pages") } });
  }
}

async function select(origin: Origin, id: number) {
  try {
    // Prefer the original view; if its tab was closed or unloaded, use the
    // window's current view, and if the window is gone, the latest window.
    const { win, view } = getOrigin(origin.win, origin.view);
    if (!win || !(await selectItemInView(win, view, id, true)))
      throw new Error("Selection failed");
    win.focus();
  } catch (error) {
    report(error, t("review-select-error"));
  }
}

async function results(
  win: Window,
  body: HTMLElement,
  profile: LabelProfile,
  libraryID: number,
  origin: Origin,
) {
  const status = element(body, "p", t("review-loading"));
  status.setAttribute("role", "status");
  try {
    if (!libraryID) throw new Error("No library selected");
    const result = await scanLibrary(libraryID, profile, () => win.closed, win);
    if (!result || win.closed) return;
    status.textContent = result.count
      ? t("review-summary", { args: { count: result.count } })
      : t("review-success");
    for (const [kind, findings] of result.groups) {
      element(
        body,
        "h2",
        t(`review-${kind}` as const) + " (" + findings.length + ")",
      );
      const rows = element(body, "div");
      const more = element(body, "button", t("review-more"));
      let i = 0;
      const next = () => {
        try {
          const end = Math.min(i + 50, findings.length);
          for (; i < end; i++) {
            const finding = findings[i];
            const entry = finding.entry;
            const row = element(rows, "button");
            element(
              row,
              "strong",
              entry.title ||
                entry.fields.shortTitle ||
                t("reconcile-item-untitled"),
            );
            element(row, "span", describe(finding, profile));
            row.addEventListener("click", () => void select(origin, entry.id));
          }
          more.hidden = i >= findings.length;
        } catch (error) {
          more.hidden = true;
          report(error, t("review-check-error"));
        }
      };
      more.addEventListener("click", next);
      next();
    }
  } catch (error) {
    Zotero.logError(error as Error);
    if (!win.closed) status.textContent = t("review-check-error");
  }
}

const styles = `
  :root { color-scheme: light dark; }
  #myzot-review {
    display: flex; flex-direction: column; color: CanvasText; background: Canvas;
    font: 14px/1.5 system-ui, sans-serif; overflow-wrap: anywhere;
  }
  #myzot-review h1 { font-size: 18px; margin: 16px 20px 0; }
  #myzot-review h2 { font-size: 15px; margin: 20px 0 6px; }
  #myzot-review main { overflow-y: auto; padding: 0 20px 16px; flex: 1; }
  #myzot-review footer { display: flex; justify-content: end; gap: 10px; padding: 12px 20px; }
  #myzot-review button { font: inherit; cursor: pointer; padding: 5px 12px; }
  #myzot-review label, #myzot-review main div button {
    display: flex; gap: 10px; align-items: flex-start; padding: 10px 6px;
    cursor: pointer; background: transparent; border: 0;
    border-bottom: 1px solid GrayText; width: 100%; box-sizing: border-box;
    color: inherit; text-align: start;
  }
  #myzot-review main div button { flex-direction: column; gap: 0; }
  #myzot-review main div button:hover, #myzot-review label:hover {
    background: color-mix(in srgb, CanvasText 8%, Canvas);
  }
  #myzot-review strong { display: block; }
  #myzot-review input { flex-shrink: 0; }
`;

function openReview(
  isList: boolean,
  sourceWin?: Window | null,
  sourceView?: LibraryView | null,
) {
  try {
    const origin = getOrigin(sourceWin, sourceView);
    const profile = getActiveProfileDefinition();
    const list = isList ? profile.completionChecklist : undefined;
    const tool = isList ? list : profile.libraryCheck;
    if (!tool) return;
    const id = profile.profileId || "default";
    const previous = list && openLists.get(id);
    if (previous && !previous.closed) {
      previous.focus();
      return;
    }
    // Exactly one library of the origin view; none (several collections of
    // different libraries, or no view) ends in the check's error message.
    const libraryID = list ? 0 : (getViewLibraryID(origin.view) ?? 0);
    const title = list ? list.title : label(tool).replace(/\s*…$/, "");
    const dialog = new ztoolkit.Dialog(1, 1);
    dialog
      .addCell(
        0,
        0,
        {
          tag: "div",
          namespace: "html",
          id: "myzot-review",
          styles: { width: "100%", height: "100%" },
        },
        true,
      )
      .setDialogData({
        loadCallback: () => {
          try {
            const win = dialog.window;
            const root = win.document.getElementById(
              "myzot-review",
            ) as HTMLElement;
            element(root, "style", styles);
            element(root, "h1", title);
            const body = element(root, "main");
            const footer = element(root, "footer");
            if (list) checklist(body, footer, list, id);
            else void results(win, body, profile, libraryID, origin);
            element(
              footer,
              "button",
              t("reconcile-btn-close"),
            ).addEventListener("click", () => win.close());
          } catch (error) {
            dialog.window.close();
            report(error, t("review-error"));
          }
        },
        unloadCallback: () => {
          if (openLists.get(id) === dialog.window) openLists.delete(id);
        },
      })
      .open("MyZot: " + title, {
        centerscreen: true,
        resizable: true,
        fitContent: false,
        noDialogMode: true,
        width: 670,
        height: 610,
      });
    if (list) openLists.set(id, dialog.window);
  } catch (error) {
    report(error, t("review-error"));
  }
}
