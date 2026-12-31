import { FluentMessageId } from "../../../typings/i10n";
import { getString } from "../../utils/locale";
import {
  applyReconcileDecisions,
  getUndoInfo,
  undoLastReconcile,
} from "./reconcileApply";
import { buildReconcilePlan } from "./reconcilePlan";
import {
  buildDecisions,
  buildUndoConfirmMessage,
  countSelectedChanges,
  createInitialState,
  describeUndoResult,
  getVisibleDrafts,
  isDraftTitleValid,
  isFieldSkipped,
  ReconcileState,
  resetAllDecideChoices,
  setAllAutoSelected,
  setAllDraftsEnabled,
  setAllParentFills,
  setAutoSelected,
  setDecideChoice,
  setDraftChildSelected,
  setDraftEnabled,
  setDraftFieldValue,
  setFieldSkipped,
  setParentFillValue,
} from "./reconcileState";
import {
  ChildCase,
  ChildProblem,
  DraftCreator,
  EDITORS_FIELD,
  FieldChange,
  ItemSummary,
  NewParentDraft,
  ParentCandidateMatch,
  ParentFieldInput,
  ParentFillCase,
  ReconcileChange,
  ReconcileFailure,
  ReconcilePlan,
  ReconcileResult,
  RELATED_FIELD,
  UndoInfo,
  UndoResult,
} from "./reconcileTypes";
import {
  getActiveLibraryView,
  getViewLibraryID,
  isViewLive,
  selectItemInView,
  type LibraryView,
} from "../../utils/libraryViews";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const PAGE_SIZE = 50;
const MAX_RESULT_TITLES_PER_KIND = 8;
const ROOT_ID = "myzot-reconcile-root";

const RESULT_CHANGE_KINDS: Array<{
  kind: ReconcileChange["kind"];
  key: string;
}> = [
  { kind: "linked", key: "reconcile-result-linked" },
  { kind: "updated", key: "reconcile-result-updated" },
  { kind: "createdParent", key: "reconcile-result-created" },
  { kind: "completedParent", key: "reconcile-result-completed" },
  { kind: "restoredParent", key: "reconcile-result-restored" },
];

type WindowPhase = "loading" | "applying" | "undoing" | "ready" | "error";

type VisibleLimits = {
  auto: number;
  decide: number;
  create: number;
  fills: number;
};

let activeWindow: Window | null = null;

function t(key: string, args?: Record<string, unknown>): string {
  return args
    ? getString(key as FluentMessageId, { args })
    : getString(key as FluentMessageId);
}

// Zotero 11: several main windows and library tabs. The assistant keeps the
// window and library view it was opened from (only one assistant is open at
// a time); item links select there.
type Origin = { win: Window | null; view: LibraryView | null };
let activeOrigin: Origin = { win: null, view: null };

function resolveOrigin(win?: Window | null, view?: LibraryView | null): Origin {
  const owner =
    win && !win.closed
      ? win
      : ((Zotero.getMainWindow?.() as unknown as Window | null) ?? null);
  return {
    win: owner,
    view: isViewLive(view) ? view : owner ? getActiveLibraryView(owner) : null,
  };
}

function selectItemInZotero(itemID: number): void {
  // If the original tab was closed or unloaded, fall back to the window's
  // current view, and if the window is gone, to the latest main window.
  const { win, view } = resolveOrigin(activeOrigin.win, activeOrigin.view);
  if (!win) return;
  selectItemInView(win, view, itemID)
    .then(() => (win as any).focus?.())
    .catch((error) => Zotero.logError(error as Error));
}

function confirmUndoDialog(
  win: Window,
  title: string,
  message: string,
): boolean {
  const promptSvc = Services.prompt as any;
  if (typeof promptSvc?.confirmEx === "function") {
    const flags =
      promptSvc.BUTTON_POS_0 * promptSvc.BUTTON_TITLE_IS_STRING +
      promptSvc.BUTTON_POS_1 * promptSvc.BUTTON_TITLE_IS_STRING +
      promptSvc.BUTTON_POS_1_DEFAULT;
    const button = promptSvc.confirmEx(
      win,
      title,
      message,
      flags,
      t("reconcile-undo-confirm-ok"),
      t("reconcile-undo-confirm-cancel"),
      null,
      null,
      {},
    );
    return button === 0;
  }
  return Boolean(promptSvc?.confirm?.(win, title, message));
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  try {
    return date.toLocaleString(undefined, {
      dateStyle: "short",
      timeStyle: "short",
    });
  } catch {
    return date.toLocaleString();
  }
}

function getFieldLabel(field: string): string {
  if (field === EDITORS_FIELD) {
    return t("reconcile-field-editors");
  }
  if (field === RELATED_FIELD) {
    return t("reconcile-field-related");
  }
  try {
    const localized = Zotero.ItemFields.getLocalizedString(field);
    if (localized) {
      return localized;
    }
  } catch {
    // Fallback to raw field name.
  }
  return field;
}

function formatItemTitle(item: Pick<ItemSummary, "title">): string {
  const title = item.title.trim();
  return title || t("reconcile-item-untitled");
}

function formatEdition(edition: string): string {
  const trimmed = edition.trim();
  if (!trimmed) {
    return "";
  }
  if (/(?:aufl|ed\.|edition)/i.test(trimmed)) {
    return trimmed;
  }
  return t("reconcile-edition-label", { edition: trimmed });
}

function formatItemMeta(item: ItemSummary, includeEdition = false): string {
  const parts: string[] = [];
  if (item.creators.trim()) {
    parts.push(item.creators.trim());
  }
  if (item.year.trim()) {
    parts.push(item.year.trim());
  }
  if (includeEdition) {
    const editionText = formatEdition(item.edition);
    if (editionText) {
      parts.push(editionText);
    }
  }
  return parts.join(" · ");
}

function formatCreatorsList(creators: DraftCreator[]): string {
  return creators
    .map((creator) => {
      if (creator.name) {
        return creator.name.trim();
      }
      const last = (creator.lastName || "").trim();
      const first = (creator.firstName || "").trim();
      if (last && first) {
        return `${last}, ${first}`;
      }
      return last || first;
    })
    .filter(Boolean)
    .join("; ");
}

function getProblemText(problem: ChildProblem): string {
  switch (problem) {
    case "unlinked":
      return t("reconcile-problem-unlinked");
    case "brokenLink":
      return t("reconcile-problem-broken-link");
    case "trashedParent":
      return t("reconcile-problem-trashed-parent");
    case "multipleLinks":
      return t("reconcile-problem-multiple-links");
    case "wrongParentType":
      return t("reconcile-problem-wrong-parent-type");
    case "differs":
      return t("reconcile-problem-differs");
  }
}

function getMatchReasonText(match: ParentCandidateMatch): string {
  switch (match) {
    case "exactTitle":
      return t("reconcile-match-exact-title");
    case "similarTitle":
      return t("reconcile-match-similar-title");
    case "shortTitle":
      return t("reconcile-match-short-title");
    case "related":
      return t("reconcile-match-related");
    case "existingLink":
      return t("reconcile-match-existing-link");
  }
}

function getFailureReasonText(reason: ReconcileFailure["reason"]): string {
  switch (reason) {
    case "saveFailed":
      return t("reconcile-failure-save-failed");
    case "itemMissing":
      return t("reconcile-failure-item-missing");
    case "parentMissing":
      return t("reconcile-failure-parent-missing");
    case "parentNotCreated":
      return t("reconcile-failure-parent-not-created");
    case "readOnly":
      return t("reconcile-failure-read-only");
  }
}

function resolveParentSummaryForCase(
  childCase: ChildCase,
  parentID: number | null,
): ItemSummary | null {
  if (parentID === null) {
    return childCase.currentParent;
  }
  const fromCandidates = childCase.candidates.find(
    (candidate) => candidate.itemID === parentID,
  );
  if (fromCandidates) {
    return fromCandidates;
  }
  if (childCase.currentParent?.itemID === parentID) {
    return childCase.currentParent;
  }
  return null;
}

function hasAnyFindings(plan: ReconcilePlan): boolean {
  return plan.childCases.length > 0 || plan.parentFills.length > 0;
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  textContent?: string,
): HTMLElementTagNameMap[K] {
  const el = doc.createElementNS(HTML_NS, tag) as HTMLElementTagNameMap[K];
  if (className) {
    el.className = className;
  }
  if (textContent !== undefined) {
    el.textContent = textContent;
  }
  return el;
}

function findElementByKey(root: HTMLElement, key: string): HTMLElement | null {
  const elements = root.querySelectorAll("[data-mz-key]");
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i] as HTMLElement;
    if (el.getAttribute("data-mz-key") === key) {
      return el;
    }
  }
  return null;
}

const RECONCILE_STYLES = `
  :root {
    color-scheme: light dark;
    --mz-bg: #ffffff;
    --mz-panel: #f4f6f8;
    --mz-card-bg: #ffffff;
    --mz-fg: #1b1f24;
    --mz-fg-muted: #525965;
    --mz-border: #c9d1d9;
    --mz-border-subtle: #dfe5ec;
    --mz-btn-bg: #eef1f5;
    --mz-btn-fg: #1b1f24;
    --mz-btn-border: #b6c0cc;
    --mz-btn-hover: #dfe5ec;
    --mz-btn-disabled-bg: #f4f6f8;
    --mz-btn-disabled-fg: #59616e;
    --mz-primary-bg: #1558b0;
    --mz-primary-fg: #ffffff;
    --mz-primary-hover: #10468f;
    --mz-primary-disabled-bg: #dbe5f2;
    --mz-primary-disabled-fg: #3b5375;
    --mz-field-bg: #ffffff;
    --mz-field-fg: #1b1f24;
    --mz-field-disabled-bg: #f0f2f5;
    --mz-field-disabled-fg: #525965;
    --mz-chip-bg: #eef1f5;
    --mz-chip-fg: #1b1f24;
    --mz-chip-hover: #dfe5ec;
    --mz-badge-bg: #eef1f5;
    --mz-badge-fg: #3d4450;
    --mz-link: #1251a3;
    --mz-focus: #1558b0;
    --mz-accent: #1558b0;
    --mz-success-bg: #edf7f0;
    --mz-success-border: #8bc49d;
    --mz-success-fg: #164e2b;
    --mz-danger-bg: #fdf2f2;
    --mz-danger-border: #d98888;
    --mz-danger: #9b1c1c;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --mz-bg: #1c1e22;
      --mz-panel: #25282e;
      --mz-card-bg: #22252a;
      --mz-fg: #eef1f5;
      --mz-fg-muted: #b0b8c4;
      --mz-border: #434954;
      --mz-border-subtle: #333842;
      --mz-btn-bg: #313640;
      --mz-btn-fg: #eef1f5;
      --mz-btn-border: #555d6b;
      --mz-btn-hover: #3d4350;
      --mz-btn-disabled-bg: #272b32;
      --mz-btn-disabled-fg: #939ba8;
      --mz-primary-bg: #2665ba;
      --mz-primary-fg: #ffffff;
      --mz-primary-hover: #1f5aa8;
      --mz-primary-disabled-bg: #29384d;
      --mz-primary-disabled-fg: #9bb4d4;
      --mz-field-bg: #16181c;
      --mz-field-fg: #eef1f5;
      --mz-field-disabled-bg: #22252a;
      --mz-field-disabled-fg: #9aa2b0;
      --mz-chip-bg: #313640;
      --mz-chip-fg: #eef1f5;
      --mz-chip-hover: #3d4350;
      --mz-badge-bg: #313640;
      --mz-badge-fg: #d4dbe5;
      --mz-link: #7cb3ff;
      --mz-focus: #7cb3ff;
      --mz-accent: #5b9cf5;
      --mz-success-bg: #1a2d22;
      --mz-success-border: #386b4c;
      --mz-success-fg: #9be0b3;
      --mz-danger-bg: #331d20;
      --mz-danger-border: #8c4149;
      --mz-danger: #ff9999;
    }
  }
  html,
  body {
    background: var(--mz-bg);
    color: var(--mz-fg);
  }
  #${ROOT_ID} {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
    font-size: 13px;
    line-height: 1.45;
    color: var(--mz-fg);
    background: var(--mz-bg);
    user-select: text;
  }
  #${ROOT_ID} * {
    box-sizing: border-box;
  }
  #${ROOT_ID} input[type="checkbox"],
  #${ROOT_ID} input[type="radio"] {
    accent-color: var(--mz-accent);
  }
  .mz-header {
    padding: 12px 18px 10px;
    border-bottom: 1px solid var(--mz-border);
    background: var(--mz-panel);
    color: var(--mz-fg);
    flex: 0 0 auto;
  }
  .mz-header-title {
    font-size: 15px;
    font-weight: 600;
    margin: 0;
  }
  .mz-header-note {
    margin: 4px 0 0;
    color: var(--mz-fg-muted);
    font-size: 12.5px;
  }
  .mz-body {
    flex: 1 1 auto;
    overflow-y: auto;
    padding: 14px 18px 20px;
    background: var(--mz-bg);
    color: var(--mz-fg);
  }
  .mz-footer {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    padding: 8px 14px;
    border-top: 1px solid var(--mz-border);
    background: var(--mz-panel);
    color: var(--mz-fg);
  }
  .mz-footer-count {
    font-weight: 600;
    font-size: 12.5px;
    white-space: nowrap;
  }
  .mz-footer-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    margin-left: auto;
  }
  .mz-btn {
    padding: 5px 10px;
    border-radius: 5px;
    border: 1px solid var(--mz-btn-border);
    background: var(--mz-btn-bg);
    color: var(--mz-btn-fg);
    font: inherit;
    font-size: 12.5px;
    cursor: pointer;
    white-space: nowrap;
  }
  .mz-btn:hover:not(:disabled) {
    background: var(--mz-btn-hover);
  }
  .mz-btn:focus-visible,
  .mz-chip:focus-visible,
  .mz-link:focus-visible,
  .mz-input:focus-visible {
    outline: 2px solid var(--mz-focus);
    outline-offset: 1px;
  }
  .mz-btn:disabled {
    background: var(--mz-btn-disabled-bg);
    color: var(--mz-btn-disabled-fg);
    border-color: var(--mz-border-subtle);
    cursor: default;
  }
  .mz-btn-primary {
    background: var(--mz-primary-bg);
    border-color: var(--mz-primary-bg);
    color: var(--mz-primary-fg);
    font-weight: 600;
  }
  .mz-btn-primary:hover:not(:disabled) {
    background: var(--mz-primary-hover);
    border-color: var(--mz-primary-hover);
  }
  .mz-btn-primary:disabled {
    background: var(--mz-primary-disabled-bg);
    border-color: var(--mz-primary-disabled-bg);
    color: var(--mz-primary-disabled-fg);
  }
  .mz-btn-small {
    padding: 3px 8px;
    font-size: 12px;
  }
  .mz-link {
    border: none;
    background: transparent;
    color: var(--mz-link);
    padding: 0;
    font: inherit;
    font-size: 12px;
    text-decoration: underline;
    cursor: pointer;
    white-space: nowrap;
  }
  .mz-banner {
    padding: 10px 14px;
    border-radius: 6px;
    border: 1px solid var(--mz-border);
    background: var(--mz-panel);
    color: var(--mz-fg);
    margin-bottom: 12px;
  }
  .mz-banner-success {
    background: var(--mz-success-bg);
    border-color: var(--mz-success-border);
    color: var(--mz-fg);
  }
  .mz-banner-success .mz-banner-title {
    color: var(--mz-success-fg);
  }
  .mz-banner-danger {
    background: var(--mz-danger-bg);
    border-color: var(--mz-danger-border);
    color: var(--mz-fg);
  }
  .mz-banner-danger .mz-banner-title {
    color: var(--mz-danger);
  }
  .mz-banner-title {
    font-weight: 600;
    margin: 0 0 6px;
  }
  .mz-banner ul {
    margin: 4px 0 6px 18px;
    padding: 0;
  }
  .mz-banner p {
    margin: 6px 0 0;
  }
  .mz-result-kind-heading {
    font-weight: 600;
    font-size: 12.5px;
    margin: 8px 0 3px;
  }
  .mz-result-list {
    list-style: disc;
    margin: 2px 0 6px 18px;
    padding: 0;
  }
  .mz-result-item-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
  }
  .mz-result-undo-hint {
    margin-top: 8px;
    font-size: 12.5px;
    color: var(--mz-fg-muted);
  }
  .mz-failure-detail {
    font-size: 11.5px;
    color: var(--mz-fg-muted);
    margin-top: 2px;
    overflow-wrap: anywhere;
  }
  .mz-failure-note {
    margin-top: 8px;
    font-size: 12.5px;
  }
  .mz-open-divider {
    margin: 18px 0 12px;
    padding-top: 12px;
    border-top: 2px solid var(--mz-border);
  }
  .mz-open-divider-title {
    font-size: 15px;
    font-weight: 600;
    margin: 0 0 3px;
  }
  .mz-open-divider-desc {
    margin: 0;
    font-size: 12.5px;
    color: var(--mz-fg-muted);
  }
  .mz-state-box {
    padding: 28px 16px;
    text-align: center;
  }
  .mz-state-title {
    font-size: 16px;
    font-weight: 600;
    margin: 0 0 8px;
  }
  .mz-section {
    margin-bottom: 20px;
  }
  .mz-section-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 6px;
  }
  .mz-section-title {
    font-size: 14.5px;
    font-weight: 600;
    margin: 0;
  }
  .mz-section-actions {
    display: flex;
    gap: 6px;
  }
  .mz-section-desc {
    margin: 0 0 10px;
    color: var(--mz-fg-muted);
    font-size: 12.5px;
  }
  .mz-card {
    border: 1px solid var(--mz-border);
    border-radius: 6px;
    padding: 10px 12px;
    margin-bottom: 10px;
    background: var(--mz-card-bg);
    color: var(--mz-fg);
  }
  .mz-card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }
  .mz-check-label {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    cursor: pointer;
  }
  .mz-check-label input {
    margin: 3px 0 0;
    flex: 0 0 auto;
  }
  .mz-item-title {
    font-weight: 600;
  }
  .mz-item-meta {
    color: var(--mz-fg-muted);
    font-size: 12px;
    margin-left: 6px;
  }
  .mz-action-line {
    margin: 6px 0 6px 24px;
    font-size: 12.5px;
  }
  .mz-action-line-ro {
    margin: 6px 0 6px;
    font-size: 12.5px;
  }
  .mz-problem-line {
    margin: 4px 0 8px;
    font-size: 12.5px;
    color: var(--mz-fg-muted);
  }
  .mz-table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    margin-top: 6px;
    font-size: 12.5px;
  }
  .mz-table th,
  .mz-table td {
    text-align: left;
    padding: 4px 8px;
    border-top: 1px solid var(--mz-border-subtle);
    vertical-align: top;
    overflow-wrap: anywhere;
  }
  .mz-table-check th:first-child,
  .mz-table-check td:first-child {
    padding-left: 0;
    padding-right: 4px;
  }
  .mz-table-check td:first-child input {
    margin: 2px 0 0;
  }
  .mz-table th {
    font-weight: 600;
    border-top: none;
    border-bottom: 1px solid var(--mz-border);
  }
  .mz-radio-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 4px;
  }
  .mz-radio-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }
  .mz-option-text {
    display: flex;
    flex-direction: column;
  }
  .mz-option-meta {
    font-size: 12px;
    color: var(--mz-fg-muted);
    margin-top: 1px;
  }
  .mz-field-grid {
    display: grid;
    grid-template-columns: minmax(120px, 180px) 1fr;
    gap: 6px 10px;
    align-items: start;
    margin-top: 8px;
  }
  .mz-field-label {
    font-size: 12.5px;
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    padding-top: 4px;
  }
  .mz-required-badge {
    font-size: 11px;
    padding: 1px 5px;
    border-radius: 3px;
    border: 1px solid var(--mz-border);
    background: var(--mz-badge-bg);
    color: var(--mz-badge-fg);
  }
  .mz-input {
    width: 100%;
    padding: 4px 7px;
    border-radius: 4px;
    border: 1px solid var(--mz-btn-border);
    background: var(--mz-field-bg);
    color: var(--mz-field-fg);
    font: inherit;
    font-size: 12.5px;
  }
  .mz-input:disabled {
    background: var(--mz-field-disabled-bg);
    color: var(--mz-field-disabled-fg);
    border-color: var(--mz-border-subtle);
  }
  .mz-suggestions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 4px;
  }
  .mz-chip {
    padding: 2px 7px;
    border-radius: 10px;
    border: 1px solid var(--mz-btn-border);
    background: var(--mz-chip-bg);
    color: var(--mz-chip-fg);
    font: inherit;
    font-size: 11.5px;
    cursor: pointer;
  }
  .mz-chip:hover:not(:disabled) {
    background: var(--mz-chip-hover);
  }
  .mz-chip:disabled {
    background: var(--mz-btn-disabled-bg);
    color: var(--mz-btn-disabled-fg);
    border-color: var(--mz-border-subtle);
    cursor: default;
  }
  .mz-warning-inline {
    margin-top: 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--mz-danger);
  }
  .mz-sublist {
    margin-top: 10px;
    padding-top: 8px;
    border-top: 1px solid var(--mz-border-subtle);
  }
  .mz-sublist-title {
    font-size: 12.5px;
    font-weight: 600;
    margin: 0 0 6px;
  }
  .mz-sublist-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 4px;
  }
  .mz-muted {
    color: var(--mz-fg-muted);
  }
  .mz-show-more {
    margin-top: 6px;
  }
`;

function injectStyles(doc: Document): void {
  if (doc.getElementById("myzot-reconcile-styles")) {
    return;
  }
  const style = createEl(doc, "style");
  style.id = "myzot-reconcile-styles";
  style.textContent = RECONCILE_STYLES;
  (doc.head || doc.documentElement)?.appendChild(style);
}

class ReconcileWindowController {
  private win: Window;
  private doc: Document;
  private root: HTMLElement;
  private libraryID: number;

  private phase: WindowPhase = "loading";
  private lastRenderedPhase: WindowPhase = "loading";
  private errorMessage = "";
  private plan: ReconcilePlan | null = null;
  private state: ReconcileState | null = null;
  private undoInfo: UndoInfo | null = null;
  private lastApplyResult: ReconcileResult | null = null;
  private lastUndoResult: UndoResult | null = null;
  private visibleLimits: VisibleLimits = {
    auto: PAGE_SIZE,
    decide: PAGE_SIZE,
    create: PAGE_SIZE,
    fills: PAGE_SIZE,
  };

  private footerCountEl: HTMLElement | null = null;
  private applyBtnEl: HTMLButtonElement | null = null;
  private draftWarningByID = new Map<string, HTMLElement>();

  constructor(win: Window, root: HTMLElement, libraryID: number) {
    this.win = win;
    this.doc = win.document;
    this.root = root;
    this.libraryID = libraryID;
    this.win.addEventListener("close", (event) => {
      if (this.isBusy()) {
        event.preventDefault();
      }
    });
    injectStyles(this.doc);
    this.render();
    void this.loadPlan();
  }

  private isBusy(): boolean {
    return (
      this.phase === "loading" ||
      this.phase === "applying" ||
      this.phase === "undoing"
    );
  }

  private resetVisibleLimits(): void {
    this.visibleLimits = {
      auto: PAGE_SIZE,
      decide: PAGE_SIZE,
      create: PAGE_SIZE,
      fills: PAGE_SIZE,
    };
  }

  private async loadPlan(keepResultBanners = false): Promise<void> {
    this.phase = "loading";
    this.errorMessage = "";
    if (!keepResultBanners) {
      this.lastApplyResult = null;
      this.lastUndoResult = null;
    }
    this.render();

    try {
      const [plan, undoInfo] = await Promise.all([
        buildReconcilePlan(this.libraryID),
        getUndoInfo(this.libraryID).catch((err) => {
          Zotero.logError(err as Error);
          return null;
        }),
      ]);
      if (this.win.closed) {
        return;
      }
      this.plan = plan;
      this.state = createInitialState(plan);
      this.undoInfo = undoInfo;
      this.resetVisibleLimits();
      this.phase = "ready";
      this.render();
    } catch (error) {
      Zotero.logError(error as Error);
      if (this.win.closed) {
        return;
      }
      this.errorMessage = formatError(error);
      this.phase = "error";
      this.render();
    }
  }

  private async handleApply(): Promise<void> {
    if (!this.plan || !this.state || !this.plan.editable || this.isBusy()) {
      return;
    }
    const decisions = buildDecisions(this.plan, this.state);
    const total =
      decisions.children.length +
      decisions.drafts.length +
      decisions.parentFills.length;
    if (total === 0) {
      return;
    }

    this.phase = "applying";
    this.lastApplyResult = null;
    this.lastUndoResult = null;
    this.render();

    try {
      const result = await applyReconcileDecisions(this.plan, decisions);
      if (this.win.closed) {
        return;
      }
      this.lastApplyResult = result;
      await this.loadPlan(true);
    } catch (error) {
      Zotero.logError(error as Error);
      if (this.win.closed) {
        return;
      }
      this.errorMessage = formatError(error);
      this.phase = "error";
      this.render();
    }
  }

  private async handleUndo(): Promise<void> {
    if (!this.undoInfo || this.isBusy()) {
      return;
    }
    const dateLabel = formatTimestamp(this.undoInfo.timestamp);
    const message = buildUndoConfirmMessage(this.undoInfo, dateLabel, t);
    const confirmed = confirmUndoDialog(
      this.win,
      t("reconcile-window-title"),
      message,
    );
    if (!confirmed) {
      return;
    }

    this.phase = "undoing";
    this.lastApplyResult = null;
    this.lastUndoResult = null;
    this.render();

    try {
      const result = await undoLastReconcile();
      if (this.win.closed) {
        return;
      }
      this.lastUndoResult = result;
      await this.loadPlan(true);
    } catch (error) {
      Zotero.logError(error as Error);
      if (this.win.closed) {
        return;
      }
      this.errorMessage = formatError(error);
      this.phase = "error";
      this.render();
    }
  }

  private updateFooterSummary(): void {
    if (!this.footerCountEl || !this.applyBtnEl) {
      return;
    }
    const count =
      this.plan && this.state ? countSelectedChanges(this.plan, this.state) : 0;
    this.footerCountEl.textContent = t("reconcile-footer-count", { count });
    this.applyBtnEl.disabled =
      this.isBusy() || !this.plan?.editable || count === 0;
  }

  private updateDraftTitleWarning(draftID: string): void {
    const warningEl = this.draftWarningByID.get(draftID);
    if (!warningEl || !this.state) {
      return;
    }
    const showWarning =
      !!this.state.draftEnabled[draftID] &&
      !isDraftTitleValid(this.state, draftID);
    warningEl.style.display = showWarning ? "block" : "none";
  }

  private createShowInZoteroLink(itemID: number): HTMLButtonElement {
    const link = createEl(
      this.doc,
      "button",
      "mz-link",
      t("reconcile-show-in-zotero"),
    );
    link.type = "button";
    link.addEventListener("click", () => selectItemInZotero(itemID));
    return link;
  }

  private createFieldInputWithSuggestions(options: {
    field: ParentFieldInput;
    currentValue: string;
    disabled: boolean;
    focusKey: string;
    onValueChange: (value: string) => void;
  }): HTMLElement {
    const { field, currentValue, disabled, focusKey, onValueChange } = options;
    const wrap = createEl(this.doc, "div");
    const input = createEl(this.doc, "input", "mz-input");
    input.type = "text";
    input.disabled = disabled;
    input.value = currentValue;
    input.setAttribute("data-mz-key", focusKey);

    const suggestionsBar = createEl(this.doc, "div", "mz-suggestions");

    const refreshSuggestions = () => {
      suggestionsBar.textContent = "";
      const activeTrimmed = input.value.trim();
      const visibleSuggestions = field.suggestions.filter((suggestion) => {
        const val = suggestion.value.trim();
        return val.length > 0 && val !== activeTrimmed;
      });
      if (visibleSuggestions.length === 0) {
        suggestionsBar.style.display = "none";
        return;
      }
      suggestionsBar.style.display = "flex";
      for (const suggestion of visibleSuggestions) {
        const label =
          suggestion.count > 1
            ? `${suggestion.value} (${suggestion.count}×)`
            : suggestion.value;
        const chip = createEl(this.doc, "button", "mz-chip", label);
        chip.type = "button";
        chip.disabled = disabled;
        chip.addEventListener("click", () => {
          input.value = suggestion.value;
          onValueChange(suggestion.value);
          refreshSuggestions();
          input.focus();
        });
        suggestionsBar.appendChild(chip);
      }
    };

    input.addEventListener("input", () => {
      onValueChange(input.value);
      refreshSuggestions();
    });

    refreshSuggestions();
    wrap.appendChild(input);
    wrap.appendChild(suggestionsBar);
    return wrap;
  }

  private renderResultBanners(container: HTMLElement): void {
    if (this.lastApplyResult) {
      const res = this.lastApplyResult;
      const changes = res.changes || [];

      if (changes.length > 0) {
        const savedBanner = createEl(
          this.doc,
          "div",
          "mz-banner mz-banner-success",
        );
        savedBanner.appendChild(
          createEl(
            this.doc,
            "div",
            "mz-banner-title",
            t("reconcile-result-saved-heading", { count: changes.length }),
          ),
        );

        for (const { kind, key } of RESULT_CHANGE_KINDS) {
          const entries = changes.filter((entry) => entry.kind === kind);
          if (entries.length === 0) {
            continue;
          }
          savedBanner.appendChild(
            createEl(
              this.doc,
              "div",
              "mz-result-kind-heading",
              t(key, { count: entries.length }),
            ),
          );
          const list = createEl(this.doc, "ul", "mz-result-list");
          const visible = entries.slice(0, MAX_RESULT_TITLES_PER_KIND);
          for (const entry of visible) {
            const li = createEl(this.doc, "li");
            const row = createEl(this.doc, "div", "mz-result-item-row");
            row.appendChild(
              createEl(
                this.doc,
                "span",
                undefined,
                entry.title.trim() || t("reconcile-item-untitled"),
              ),
            );
            row.appendChild(this.createShowInZoteroLink(entry.itemID));
            li.appendChild(row);
            list.appendChild(li);
          }
          const remaining = entries.length - visible.length;
          if (remaining > 0) {
            list.appendChild(
              createEl(
                this.doc,
                "li",
                "mz-muted",
                t("reconcile-list-more", { count: remaining }),
              ),
            );
          }
          savedBanner.appendChild(list);
        }

        if (res.undoAvailable) {
          savedBanner.appendChild(
            createEl(
              this.doc,
              "p",
              "mz-result-undo-hint",
              t("reconcile-result-undo-hint"),
            ),
          );
        }

        container.appendChild(savedBanner);
      } else {
        const emptyBanner = createEl(this.doc, "div", "mz-banner");
        emptyBanner.appendChild(
          createEl(this.doc, "p", undefined, t("reconcile-result-none")),
        );
        container.appendChild(emptyBanner);
      }

      if (res.failed.length > 0) {
        const failBanner = createEl(
          this.doc,
          "div",
          "mz-banner mz-banner-danger",
        );
        failBanner.appendChild(
          createEl(
            this.doc,
            "div",
            "mz-banner-title",
            t("reconcile-result-failed-heading", { count: res.failed.length }),
          ),
        );

        const failList = createEl(this.doc, "ul");
        for (const fail of res.failed) {
          const li = createEl(this.doc, "li");
          const title = fail.title.trim() || t("reconcile-item-untitled");
          li.appendChild(
            createEl(
              this.doc,
              "div",
              undefined,
              `${title}: ${getFailureReasonText(fail.reason)}`,
            ),
          );
          if (fail.detail && fail.detail.trim()) {
            li.appendChild(
              createEl(
                this.doc,
                "div",
                "mz-failure-detail",
                t("reconcile-failure-detail", { detail: fail.detail.trim() }),
              ),
            );
          }
          failList.appendChild(li);
        }
        failBanner.appendChild(failList);

        failBanner.appendChild(
          createEl(
            this.doc,
            "p",
            "mz-failure-note",
            t("reconcile-result-failed-note"),
          ),
        );

        container.appendChild(failBanner);
      }
    }

    if (this.lastUndoResult) {
      const res = this.lastUndoResult;
      const view = describeUndoResult(res);

      if (view.summary === "readOnly") {
        const readOnlyBanner = createEl(
          this.doc,
          "div",
          "mz-banner mz-banner-danger",
        );
        readOnlyBanner.appendChild(
          createEl(
            this.doc,
            "div",
            "mz-banner-title",
            t("reconcile-undo-none-title"),
          ),
        );
        readOnlyBanner.appendChild(
          createEl(this.doc, "p", undefined, t("reconcile-undo-read-only")),
        );
        container.appendChild(readOnlyBanner);
      } else if (view.summary !== null) {
        const banner = createEl(this.doc, "div", "mz-banner");
        banner.appendChild(
          createEl(
            this.doc,
            "div",
            "mz-banner-title",
            view.summary === "undone"
              ? t("reconcile-undo-result-title")
              : t("reconcile-undo-none-title"),
          ),
        );

        const list = createEl(this.doc, "ul");
        if (res.restoredItems > 0) {
          list.appendChild(
            createEl(
              this.doc,
              "li",
              undefined,
              t("reconcile-undo-restored", { count: res.restoredItems }),
            ),
          );
        }
        if (res.trashedParents > 0) {
          list.appendChild(
            createEl(
              this.doc,
              "li",
              undefined,
              t("reconcile-undo-trashed", { count: res.trashedParents }),
            ),
          );
        }
        if (list.childNodes.length > 0) {
          banner.appendChild(list);
        }

        if (res.skipped.length > 0) {
          banner.appendChild(
            createEl(
              this.doc,
              "p",
              undefined,
              t("reconcile-undo-skipped-heading", {
                count: res.skipped.length,
              }),
            ),
          );
          const skippedList = createEl(this.doc, "ul");
          for (const item of res.skipped) {
            skippedList.appendChild(
              createEl(
                this.doc,
                "li",
                undefined,
                item.title.trim() || t("reconcile-item-untitled"),
              ),
            );
          }
          banner.appendChild(skippedList);
        }

        container.appendChild(banner);
      }

      if (view.hasFailed) {
        const failBanner = createEl(
          this.doc,
          "div",
          "mz-banner mz-banner-danger",
        );
        failBanner.appendChild(
          createEl(
            this.doc,
            "div",
            "mz-banner-title",
            t("reconcile-undo-failed-heading", { count: res.failed.length }),
          ),
        );

        const failList = createEl(this.doc, "ul");
        for (const fail of res.failed) {
          const li = createEl(this.doc, "li");
          const title = fail.title.trim() || t("reconcile-item-untitled");
          li.appendChild(createEl(this.doc, "div", undefined, title));
          if (fail.detail && fail.detail.trim()) {
            li.appendChild(
              createEl(
                this.doc,
                "div",
                "mz-failure-detail",
                t("reconcile-failure-detail", { detail: fail.detail.trim() }),
              ),
            );
          }
          failList.appendChild(li);
        }
        failBanner.appendChild(failList);
        container.appendChild(failBanner);
      }
    }
  }

  private renderChangesTable(
    childID: number,
    changes: FieldChange[],
    controlsDisabled: boolean,
    showCheckbox: boolean,
  ): HTMLElement {
    const table = createEl(
      this.doc,
      "table",
      showCheckbox ? "mz-table mz-table-check" : "mz-table",
    );

    const colgroup = createEl(this.doc, "colgroup");
    if (showCheckbox) {
      const checkCol = createEl(this.doc, "col");
      checkCol.style.width = "24px";
      colgroup.appendChild(checkCol);
    }
    const fieldCol = createEl(this.doc, "col");
    fieldCol.style.width = "150px";
    colgroup.appendChild(fieldCol);
    colgroup.appendChild(createEl(this.doc, "col"));
    colgroup.appendChild(createEl(this.doc, "col"));
    table.appendChild(colgroup);

    const thead = createEl(this.doc, "thead");
    const headRow = createEl(this.doc, "tr");
    if (showCheckbox) {
      headRow.appendChild(createEl(this.doc, "th", undefined, ""));
    }
    headRow.appendChild(
      createEl(this.doc, "th", undefined, t("reconcile-table-field")),
    );
    headRow.appendChild(
      createEl(this.doc, "th", undefined, t("reconcile-table-before")),
    );
    headRow.appendChild(
      createEl(this.doc, "th", undefined, t("reconcile-table-after")),
    );
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = createEl(this.doc, "tbody");
    for (const change of changes) {
      const tr = createEl(this.doc, "tr");

      if (showCheckbox) {
        const checkCell = createEl(this.doc, "td");
        const checkbox = createEl(this.doc, "input");
        checkbox.type = "checkbox";
        checkbox.checked = this.state
          ? !isFieldSkipped(this.state, childID, change.field)
          : true;
        checkbox.disabled = controlsDisabled;
        checkbox.setAttribute("data-mz-key", `skip-${childID}-${change.field}`);
        checkbox.addEventListener("change", () => {
          if (!this.state) return;
          setFieldSkipped(this.state, childID, change.field, !checkbox.checked);
          this.updateFooterSummary();
        });
        checkCell.appendChild(checkbox);
        tr.appendChild(checkCell);
      }

      tr.appendChild(
        createEl(this.doc, "td", undefined, getFieldLabel(change.field)),
      );
      tr.appendChild(
        createEl(
          this.doc,
          "td",
          change.before ? undefined : "mz-muted",
          change.before || t("reconcile-value-empty"),
        ),
      );
      tr.appendChild(createEl(this.doc, "td", undefined, change.after));
      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    return table;
  }

  private renderAutoSection(
    container: HTMLElement,
    plan: ReconcilePlan,
    state: ReconcileState,
    autoCases: ChildCase[],
  ): void {
    const section = createEl(this.doc, "section", "mz-section");
    const head = createEl(this.doc, "div", "mz-section-head");
    head.appendChild(
      createEl(
        this.doc,
        "h2",
        "mz-section-title",
        t("reconcile-section-auto", { count: autoCases.length }),
      ),
    );

    if (plan.editable) {
      const actions = createEl(this.doc, "div", "mz-section-actions");
      const allBtn = createEl(
        this.doc,
        "button",
        "mz-btn mz-btn-small",
        t("reconcile-select-all"),
      );
      allBtn.type = "button";
      allBtn.setAttribute("data-mz-key", "auto-all");
      allBtn.addEventListener("click", () => {
        setAllAutoSelected(plan, state, true);
        this.render();
      });
      const noneBtn = createEl(
        this.doc,
        "button",
        "mz-btn mz-btn-small",
        t("reconcile-select-none"),
      );
      noneBtn.type = "button";
      noneBtn.setAttribute("data-mz-key", "auto-none");
      noneBtn.addEventListener("click", () => {
        setAllAutoSelected(plan, state, false);
        this.render();
      });
      actions.appendChild(allBtn);
      actions.appendChild(noneBtn);
      head.appendChild(actions);
    }

    section.appendChild(head);
    if (plan.editable) {
      section.appendChild(
        createEl(
          this.doc,
          "p",
          "mz-section-desc",
          t("reconcile-section-auto-desc"),
        ),
      );
    }

    const visibleCases = autoCases.slice(0, this.visibleLimits.auto);
    for (const childCase of visibleCases) {
      const card = createEl(this.doc, "div", "mz-card");
      const cardHead = createEl(this.doc, "div", "mz-card-head");

      const titleWrap = createEl(this.doc, "span");
      titleWrap.appendChild(
        createEl(
          this.doc,
          "span",
          "mz-item-title",
          formatItemTitle(childCase.child),
        ),
      );
      const meta = formatItemMeta(childCase.child);
      if (meta) {
        titleWrap.appendChild(createEl(this.doc, "span", "mz-item-meta", meta));
      }

      if (plan.editable) {
        const label = createEl(this.doc, "label", "mz-check-label");
        const checkbox = createEl(this.doc, "input");
        checkbox.type = "checkbox";
        checkbox.checked = !!state.autoSelected[childCase.childID];
        checkbox.setAttribute("data-mz-key", `auto-${childCase.childID}`);
        checkbox.addEventListener("change", () => {
          setAutoSelected(state, childCase.childID, checkbox.checked);
          this.render();
        });
        label.appendChild(checkbox);
        label.appendChild(titleWrap);
        cardHead.appendChild(label);
      } else {
        cardHead.appendChild(titleWrap);
      }

      cardHead.appendChild(this.createShowInZoteroLink(childCase.childID));
      card.appendChild(cardHead);

      const parentSummary = resolveParentSummaryForCase(
        childCase,
        childCase.recommendedParentID,
      );
      const parentLabel = parentSummary
        ? formatItemTitle(parentSummary)
        : childCase.parentTitleInChild || t("reconcile-item-untitled");
      const actionKey =
        childCase.problem === "differs"
          ? "reconcile-auto-differs"
          : "reconcile-auto-link";
      card.appendChild(
        createEl(
          this.doc,
          "div",
          plan.editable ? "mz-action-line" : "mz-action-line-ro",
          t(actionKey, { parent: parentLabel }),
        ),
      );

      const changes =
        childCase.recommendedParentID !== null
          ? childCase.changesByParentID[childCase.recommendedParentID] || []
          : [];
      if (changes.length > 0) {
        card.appendChild(
          this.renderChangesTable(
            childCase.childID,
            changes,
            !plan.editable || !state.autoSelected[childCase.childID],
            plan.editable,
          ),
        );
      }

      section.appendChild(card);
    }

    const remainingCases = autoCases.slice(visibleCases.length);
    if (remainingCases.length > 0) {
      const selectedHidden = plan.editable
        ? remainingCases.filter((c) => !!state.autoSelected[c.childID]).length
        : 0;
      const moreLabel =
        selectedHidden > 0
          ? t("reconcile-show-more-selected", {
              count: remainingCases.length,
              selected: selectedHidden,
            })
          : t("reconcile-show-more", { count: remainingCases.length });
      const moreBtn = createEl(
        this.doc,
        "button",
        "mz-btn mz-btn-small mz-show-more",
        moreLabel,
      );
      moreBtn.type = "button";
      moreBtn.setAttribute("data-mz-key", "more-auto");
      moreBtn.addEventListener("click", () => {
        this.visibleLimits.auto += PAGE_SIZE;
        this.render();
      });
      section.appendChild(moreBtn);
    }

    container.appendChild(section);
  }

  private renderDecideSection(
    container: HTMLElement,
    plan: ReconcilePlan,
    state: ReconcileState,
    decideCases: ChildCase[],
  ): void {
    const section = createEl(this.doc, "section", "mz-section");
    const head = createEl(this.doc, "div", "mz-section-head");
    head.appendChild(
      createEl(
        this.doc,
        "h2",
        "mz-section-title",
        t("reconcile-section-decide", { count: decideCases.length }),
      ),
    );

    if (plan.editable) {
      const actions = createEl(this.doc, "div", "mz-section-actions");
      const noneBtn = createEl(
        this.doc,
        "button",
        "mz-btn mz-btn-small",
        t("reconcile-select-none"),
      );
      noneBtn.type = "button";
      noneBtn.setAttribute("data-mz-key", "decide-none");
      noneBtn.addEventListener("click", () => {
        resetAllDecideChoices(plan, state);
        this.render();
      });
      actions.appendChild(noneBtn);
      head.appendChild(actions);
    }

    section.appendChild(head);
    if (plan.editable) {
      section.appendChild(
        createEl(
          this.doc,
          "p",
          "mz-section-desc",
          t("reconcile-section-decide-desc"),
        ),
      );
    }

    const visibleCases = decideCases.slice(0, this.visibleLimits.decide);
    for (const childCase of visibleCases) {
      const card = createEl(this.doc, "div", "mz-card");
      const cardHead = createEl(this.doc, "div", "mz-card-head");

      const titleWrap = createEl(this.doc, "div");
      titleWrap.appendChild(
        createEl(
          this.doc,
          "span",
          "mz-item-title",
          formatItemTitle(childCase.child),
        ),
      );
      const meta = formatItemMeta(childCase.child);
      if (meta) {
        titleWrap.appendChild(createEl(this.doc, "span", "mz-item-meta", meta));
      }
      cardHead.appendChild(titleWrap);
      cardHead.appendChild(this.createShowInZoteroLink(childCase.childID));
      card.appendChild(cardHead);

      card.appendChild(
        createEl(
          this.doc,
          "div",
          "mz-problem-line",
          getProblemText(childCase.problem),
        ),
      );

      const hasRestoreOption =
        childCase.problem === "trashedParent" && !!childCase.currentParent;
      const hasOptions =
        childCase.candidates.length > 0 ||
        !!childCase.draftID ||
        hasRestoreOption;

      if (!hasOptions) {
        card.appendChild(
          createEl(
            this.doc,
            "div",
            "mz-problem-line",
            t("reconcile-no-suggestions"),
          ),
        );
        section.appendChild(card);
        continue;
      }

      const radioName = `mz-decide-${childCase.childID}`;
      const currentChoice = state.decideChoices[childCase.childID] || {
        kind: "skip",
      };
      const radioList = createEl(this.doc, "div", "mz-radio-list");

      for (const candidate of childCase.candidates) {
        const row = createEl(this.doc, "div", "mz-radio-row");
        const optionText = createEl(this.doc, "div", "mz-option-text");
        optionText.appendChild(
          createEl(
            this.doc,
            "span",
            undefined,
            t("reconcile-auto-link", { parent: formatItemTitle(candidate) }),
          ),
        );
        const metaParts = [
          formatItemMeta(candidate, true),
          getMatchReasonText(candidate.match),
        ].filter(Boolean);
        if (metaParts.length > 0) {
          optionText.appendChild(
            createEl(this.doc, "span", "mz-option-meta", metaParts.join(" · ")),
          );
        }

        if (plan.editable) {
          const label = createEl(this.doc, "label", "mz-check-label");
          const radio = createEl(this.doc, "input");
          radio.type = "radio";
          radio.name = radioName;
          radio.setAttribute(
            "data-mz-key",
            `decide-${childCase.childID}-link-${candidate.itemID}`,
          );
          radio.checked =
            currentChoice.kind === "link" &&
            currentChoice.parentID === candidate.itemID;
          radio.addEventListener("change", () => {
            if (!radio.checked) return;
            setDecideChoice(state, childCase.childID, {
              kind: "link",
              parentID: candidate.itemID,
            });
            this.render();
          });
          label.appendChild(radio);
          label.appendChild(optionText);
          row.appendChild(label);
        } else {
          row.appendChild(optionText);
        }

        row.appendChild(this.createShowInZoteroLink(candidate.itemID));
        radioList.appendChild(row);
      }

      if (hasRestoreOption && childCase.currentParent) {
        const row = createEl(this.doc, "div", "mz-radio-row");
        const optionText = createEl(this.doc, "div", "mz-option-text");
        optionText.appendChild(
          createEl(
            this.doc,
            "span",
            undefined,
            t("reconcile-option-restore-parent", {
              parent: formatItemTitle(childCase.currentParent),
            }),
          ),
        );
        const parentMeta = formatItemMeta(childCase.currentParent, true);
        if (parentMeta) {
          optionText.appendChild(
            createEl(this.doc, "span", "mz-option-meta", parentMeta),
          );
        }

        if (plan.editable) {
          const label = createEl(this.doc, "label", "mz-check-label");
          const radio = createEl(this.doc, "input");
          radio.type = "radio";
          radio.name = radioName;
          radio.setAttribute(
            "data-mz-key",
            `decide-${childCase.childID}-restore`,
          );
          radio.checked = currentChoice.kind === "restoreParent";
          radio.addEventListener("change", () => {
            if (!radio.checked) return;
            setDecideChoice(state, childCase.childID, {
              kind: "restoreParent",
            });
            this.render();
          });
          label.appendChild(radio);
          label.appendChild(optionText);
          row.appendChild(label);
        } else {
          row.appendChild(optionText);
        }
        radioList.appendChild(row);
      }

      if (childCase.draftID) {
        const draftID = childCase.draftID;
        const row = createEl(this.doc, "div", "mz-radio-row");
        if (plan.editable) {
          const label = createEl(this.doc, "label", "mz-check-label");
          const radio = createEl(this.doc, "input");
          radio.type = "radio";
          radio.name = radioName;
          radio.setAttribute(
            "data-mz-key",
            `decide-${childCase.childID}-create`,
          );
          radio.checked =
            currentChoice.kind === "create" &&
            currentChoice.draftID === draftID;
          radio.addEventListener("change", () => {
            if (!radio.checked) return;
            setDecideChoice(state, childCase.childID, {
              kind: "create",
              draftID,
            });
            this.render();
          });
          label.appendChild(radio);
          label.appendChild(
            createEl(
              this.doc,
              "span",
              undefined,
              t("reconcile-option-create-parent"),
            ),
          );
          row.appendChild(label);
        } else {
          row.appendChild(
            createEl(
              this.doc,
              "span",
              undefined,
              t("reconcile-option-create-parent"),
            ),
          );
        }
        radioList.appendChild(row);
      }

      if (plan.editable) {
        const skipRow = createEl(this.doc, "div", "mz-radio-row");
        const skipLabel = createEl(this.doc, "label", "mz-check-label");
        const skipRadio = createEl(this.doc, "input");
        skipRadio.type = "radio";
        skipRadio.name = radioName;
        skipRadio.setAttribute(
          "data-mz-key",
          `decide-${childCase.childID}-skip`,
        );
        skipRadio.checked = currentChoice.kind === "skip";
        skipRadio.addEventListener("change", () => {
          if (!skipRadio.checked) return;
          setDecideChoice(state, childCase.childID, { kind: "skip" });
          this.render();
        });
        skipLabel.appendChild(skipRadio);
        skipLabel.appendChild(
          createEl(this.doc, "span", undefined, t("reconcile-option-skip")),
        );
        skipRow.appendChild(skipLabel);
        radioList.appendChild(skipRow);
      }

      card.appendChild(radioList);

      if (plan.editable && currentChoice.kind === "link") {
        const changes =
          childCase.changesByParentID[currentChoice.parentID] || [];
        if (changes.length > 0) {
          card.appendChild(
            this.renderChangesTable(childCase.childID, changes, false, true),
          );
        }
      }

      section.appendChild(card);
    }

    const remaining = decideCases.length - visibleCases.length;
    if (remaining > 0) {
      const moreBtn = createEl(
        this.doc,
        "button",
        "mz-btn mz-btn-small mz-show-more",
        t("reconcile-show-more", { count: remaining }),
      );
      moreBtn.type = "button";
      moreBtn.setAttribute("data-mz-key", "more-decide");
      moreBtn.addEventListener("click", () => {
        this.visibleLimits.decide += PAGE_SIZE;
        this.render();
      });
      section.appendChild(moreBtn);
    }

    container.appendChild(section);
  }

  private renderCreateSection(
    container: HTMLElement,
    plan: ReconcilePlan,
    state: ReconcileState,
    drafts: NewParentDraft[],
    childByID: Map<number, ChildCase>,
  ): void {
    const section = createEl(this.doc, "section", "mz-section");
    const head = createEl(this.doc, "div", "mz-section-head");
    head.appendChild(
      createEl(
        this.doc,
        "h2",
        "mz-section-title",
        t("reconcile-section-create", { count: drafts.length }),
      ),
    );

    if (plan.editable) {
      const actions = createEl(this.doc, "div", "mz-section-actions");
      const allBtn = createEl(
        this.doc,
        "button",
        "mz-btn mz-btn-small",
        t("reconcile-select-all"),
      );
      allBtn.type = "button";
      allBtn.setAttribute("data-mz-key", "create-all");
      allBtn.addEventListener("click", () => {
        setAllDraftsEnabled(plan, state, true);
        this.render();
      });
      const noneBtn = createEl(
        this.doc,
        "button",
        "mz-btn mz-btn-small",
        t("reconcile-select-none"),
      );
      noneBtn.type = "button";
      noneBtn.setAttribute("data-mz-key", "create-none");
      noneBtn.addEventListener("click", () => {
        setAllDraftsEnabled(plan, state, false);
        this.render();
      });
      actions.appendChild(allBtn);
      actions.appendChild(noneBtn);
      head.appendChild(actions);
    }

    section.appendChild(head);
    if (plan.editable) {
      section.appendChild(
        createEl(
          this.doc,
          "p",
          "mz-section-desc",
          t("reconcile-section-create-desc"),
        ),
      );
    }

    const visibleDrafts = drafts.slice(0, this.visibleLimits.create);
    for (const draft of visibleDrafts) {
      const card = createEl(this.doc, "div", "mz-card");
      const enabled = !!state.draftEnabled[draft.draftID];
      const childCheckboxes: Array<{
        box: HTMLInputElement;
        childID: number;
      }> = [];
      let draftCheckbox: HTMLInputElement | null = null;

      const draftTitleValue = (
        state.draftValues[draft.draftID]?.title || ""
      ).trim();
      const titleEl = createEl(
        this.doc,
        "span",
        "mz-item-title",
        `${t("reconcile-draft-create-label")}: ${draftTitleValue || t("reconcile-draft-no-title")}`,
      );

      if (plan.editable) {
        const checkLabel = createEl(this.doc, "label", "mz-check-label");
        const checkbox = createEl(this.doc, "input");
        checkbox.type = "checkbox";
        checkbox.checked = enabled;
        checkbox.setAttribute("data-mz-key", `draft-${draft.draftID}`);
        checkbox.addEventListener("change", () => {
          setDraftEnabled(state, draft.draftID, checkbox.checked);
          this.render();
        });
        draftCheckbox = checkbox;
        checkLabel.appendChild(checkbox);
        checkLabel.appendChild(titleEl);
        card.appendChild(checkLabel);
      } else {
        card.appendChild(titleEl);
      }

      const ensureDraftEnabledOnEdit = () => {
        if (!plan.editable || state.draftEnabled[draft.draftID]) {
          return;
        }
        setDraftEnabled(state, draft.draftID, true);
        if (draftCheckbox) {
          draftCheckbox.checked = true;
        }
        const childMap = state.draftChildSelected[draft.draftID];
        for (const entry of childCheckboxes) {
          entry.box.disabled = false;
          entry.box.checked = childMap
            ? childMap[entry.childID] !== false
            : true;
        }
        this.updateDraftTitleWarning(draft.draftID);
      };

      const grid = createEl(this.doc, "div", "mz-field-grid");
      for (const field of draft.fields) {
        const labelEl = createEl(this.doc, "label", "mz-field-label");
        labelEl.appendChild(
          createEl(this.doc, "span", undefined, getFieldLabel(field.field)),
        );
        if (field.required) {
          labelEl.appendChild(
            createEl(
              this.doc,
              "span",
              "mz-required-badge",
              t("reconcile-draft-required"),
            ),
          );
        }
        grid.appendChild(labelEl);

        grid.appendChild(
          this.createFieldInputWithSuggestions({
            field,
            currentValue: state.draftValues[draft.draftID]?.[field.field] ?? "",
            disabled: !plan.editable,
            focusKey: `draft-input-${draft.draftID}-${field.field}`,
            onValueChange: (val) => {
              setDraftFieldValue(state, draft.draftID, field.field, val);
              ensureDraftEnabledOnEdit();
              if (field.field === "title") {
                titleEl.textContent = `${t("reconcile-draft-create-label")}: ${val.trim() || t("reconcile-draft-no-title")}`;
                this.updateDraftTitleWarning(draft.draftID);
              }
              this.updateFooterSummary();
            },
          }),
        );
      }

      const editorsText = formatCreatorsList(draft.creators);
      if (editorsText) {
        grid.appendChild(
          createEl(
            this.doc,
            "div",
            "mz-field-label",
            t("reconcile-draft-editors-label"),
          ),
        );
        grid.appendChild(createEl(this.doc, "div", "mz-muted", editorsText));
      }

      card.appendChild(grid);

      const warningEl = createEl(
        this.doc,
        "div",
        "mz-warning-inline",
        t("reconcile-draft-title-missing"),
      );
      warningEl.style.display =
        plan.editable && enabled && !isDraftTitleValid(state, draft.draftID)
          ? "block"
          : "none";
      this.draftWarningByID.set(draft.draftID, warningEl);
      card.appendChild(warningEl);

      const createChildCases: ChildCase[] = [];
      const decideLinkedCases: ChildCase[] = [];
      const seenChildIDs = new Set<number>();

      for (const childID of draft.childIDs) {
        const childCase = childByID.get(childID);
        if (!childCase) continue;
        seenChildIDs.add(childID);
        if (childCase.group === "create") {
          createChildCases.push(childCase);
        } else if (childCase.group === "decide") {
          const choice = state.decideChoices[childID];
          if (choice?.kind === "create" && choice.draftID === draft.draftID) {
            decideLinkedCases.push(childCase);
          }
        }
      }
      for (const childCase of plan.childCases) {
        if (
          childCase.group === "decide" &&
          !seenChildIDs.has(childCase.childID)
        ) {
          const choice = state.decideChoices[childCase.childID];
          if (choice?.kind === "create" && choice.draftID === draft.draftID) {
            decideLinkedCases.push(childCase);
          }
        }
      }

      const totalChildren = createChildCases.length + decideLinkedCases.length;
      if (totalChildren > 0) {
        const sublist = createEl(this.doc, "div", "mz-sublist");
        sublist.appendChild(
          createEl(
            this.doc,
            "div",
            "mz-sublist-title",
            t("reconcile-draft-children-heading", { count: totalChildren }),
          ),
        );

        for (const childCase of createChildCases) {
          const row = createEl(this.doc, "div", "mz-sublist-row");
          const textWrap = createEl(this.doc, "span");
          textWrap.appendChild(
            createEl(
              this.doc,
              "span",
              undefined,
              formatItemTitle(childCase.child),
            ),
          );
          const meta = formatItemMeta(childCase.child);
          if (meta) {
            textWrap.appendChild(
              createEl(this.doc, "span", "mz-item-meta", meta),
            );
          }

          if (plan.editable) {
            const cLabel = createEl(this.doc, "label", "mz-check-label");
            const cBox = createEl(this.doc, "input");
            cBox.type = "checkbox";
            const childMap = state.draftChildSelected[draft.draftID];
            cBox.checked =
              enabled &&
              (childMap ? childMap[childCase.childID] !== false : true);
            cBox.disabled = !enabled;
            cBox.setAttribute(
              "data-mz-key",
              `draft-child-${draft.draftID}-${childCase.childID}`,
            );
            cBox.addEventListener("change", () => {
              setDraftChildSelected(
                state,
                draft.draftID,
                childCase.childID,
                cBox.checked,
              );
              this.updateFooterSummary();
            });
            childCheckboxes.push({ box: cBox, childID: childCase.childID });
            cLabel.appendChild(cBox);
            cLabel.appendChild(textWrap);
            row.appendChild(cLabel);
          } else {
            row.appendChild(textWrap);
          }

          row.appendChild(this.createShowInZoteroLink(childCase.childID));
          sublist.appendChild(row);
        }

        for (const childCase of decideLinkedCases) {
          const row = createEl(this.doc, "div", "mz-sublist-row");
          const textWrap = createEl(this.doc, "span");
          textWrap.appendChild(
            createEl(
              this.doc,
              "span",
              undefined,
              formatItemTitle(childCase.child),
            ),
          );
          const meta = formatItemMeta(childCase.child);
          if (meta) {
            textWrap.appendChild(
              createEl(this.doc, "span", "mz-item-meta", meta),
            );
          }
          row.appendChild(textWrap);
          row.appendChild(this.createShowInZoteroLink(childCase.childID));
          sublist.appendChild(row);
        }

        card.appendChild(sublist);
      }

      section.appendChild(card);
    }

    const remaining = drafts.length - visibleDrafts.length;
    if (remaining > 0) {
      const moreBtn = createEl(
        this.doc,
        "button",
        "mz-btn mz-btn-small mz-show-more",
        t("reconcile-show-more", { count: remaining }),
      );
      moreBtn.type = "button";
      moreBtn.setAttribute("data-mz-key", "more-create");
      moreBtn.addEventListener("click", () => {
        this.visibleLimits.create += PAGE_SIZE;
        this.render();
      });
      section.appendChild(moreBtn);
    }

    container.appendChild(section);
  }

  private renderParentFillsSection(
    container: HTMLElement,
    plan: ReconcilePlan,
    state: ReconcileState,
    fills: ParentFillCase[],
  ): void {
    const section = createEl(this.doc, "section", "mz-section");
    const head = createEl(this.doc, "div", "mz-section-head");
    head.appendChild(
      createEl(
        this.doc,
        "h2",
        "mz-section-title",
        t("reconcile-section-fills", { count: fills.length }),
      ),
    );

    if (plan.editable) {
      const actions = createEl(this.doc, "div", "mz-section-actions");
      const allBtn = createEl(
        this.doc,
        "button",
        "mz-btn mz-btn-small",
        t("reconcile-select-all"),
      );
      allBtn.type = "button";
      allBtn.setAttribute("data-mz-key", "fills-all");
      allBtn.addEventListener("click", () => {
        setAllParentFills(plan, state, true);
        this.render();
      });
      const noneBtn = createEl(
        this.doc,
        "button",
        "mz-btn mz-btn-small",
        t("reconcile-select-none"),
      );
      noneBtn.type = "button";
      noneBtn.setAttribute("data-mz-key", "fills-none");
      noneBtn.addEventListener("click", () => {
        setAllParentFills(plan, state, false);
        this.render();
      });
      actions.appendChild(allBtn);
      actions.appendChild(noneBtn);
      head.appendChild(actions);
    }

    section.appendChild(head);
    if (plan.editable) {
      section.appendChild(
        createEl(
          this.doc,
          "p",
          "mz-section-desc",
          t("reconcile-section-fills-desc"),
        ),
      );
    }

    const visibleFills = fills.slice(0, this.visibleLimits.fills);
    for (const fill of visibleFills) {
      const card = createEl(this.doc, "div", "mz-card");
      const cardHead = createEl(this.doc, "div", "mz-card-head");

      const titleWrap = createEl(this.doc, "div");
      titleWrap.appendChild(
        createEl(
          this.doc,
          "span",
          "mz-item-title",
          formatItemTitle(fill.parent),
        ),
      );
      const meta = formatItemMeta(fill.parent, true);
      if (meta) {
        titleWrap.appendChild(createEl(this.doc, "span", "mz-item-meta", meta));
      }
      cardHead.appendChild(titleWrap);
      cardHead.appendChild(this.createShowInZoteroLink(fill.parentID));
      card.appendChild(cardHead);

      card.appendChild(
        createEl(
          this.doc,
          "div",
          "mz-problem-line",
          t("reconcile-fill-note", { count: fill.childIDs.length }),
        ),
      );

      const grid = createEl(this.doc, "div", "mz-field-grid");
      for (const field of fill.fields) {
        const labelEl = createEl(this.doc, "label", "mz-field-label");
        labelEl.appendChild(
          createEl(this.doc, "span", undefined, getFieldLabel(field.field)),
        );
        if (field.required) {
          labelEl.appendChild(
            createEl(
              this.doc,
              "span",
              "mz-required-badge",
              t("reconcile-draft-required"),
            ),
          );
        }
        grid.appendChild(labelEl);

        grid.appendChild(
          this.createFieldInputWithSuggestions({
            field,
            currentValue:
              state.parentFillValues[fill.parentID]?.[field.field] ?? "",
            disabled: !plan.editable,
            focusKey: `fill-input-${fill.parentID}-${field.field}`,
            onValueChange: (val) => {
              setParentFillValue(state, fill.parentID, field.field, val);
              this.updateFooterSummary();
            },
          }),
        );
      }

      card.appendChild(grid);
      section.appendChild(card);
    }

    const remaining = fills.length - visibleFills.length;
    if (remaining > 0) {
      const moreBtn = createEl(
        this.doc,
        "button",
        "mz-btn mz-btn-small mz-show-more",
        t("reconcile-show-more", { count: remaining }),
      );
      moreBtn.type = "button";
      moreBtn.setAttribute("data-mz-key", "more-fills");
      moreBtn.addEventListener("click", () => {
        this.visibleLimits.fills += PAGE_SIZE;
        this.render();
      });
      section.appendChild(moreBtn);
    }

    container.appendChild(section);
  }

  private renderFooter(): HTMLElement {
    const footer = createEl(this.doc, "div", "mz-footer");
    const showApplyControls =
      this.phase === "ready" &&
      !!this.plan?.editable &&
      hasAnyFindings(this.plan);

    if (showApplyControls) {
      const countEl = createEl(this.doc, "div", "mz-footer-count");
      this.footerCountEl = countEl;
      footer.appendChild(countEl);
    }

    const actions = createEl(this.doc, "div", "mz-footer-actions");

    if (showApplyControls) {
      const applyBtn = createEl(
        this.doc,
        "button",
        "mz-btn mz-btn-primary",
        t("reconcile-btn-apply"),
      );
      applyBtn.type = "button";
      applyBtn.addEventListener("click", () => void this.handleApply());
      this.applyBtnEl = applyBtn;
      actions.appendChild(applyBtn);
    }

    const recheckBtn = createEl(
      this.doc,
      "button",
      "mz-btn",
      t("reconcile-btn-recheck"),
    );
    recheckBtn.type = "button";
    recheckBtn.disabled = this.isBusy();
    recheckBtn.addEventListener("click", () => void this.loadPlan(false));
    actions.appendChild(recheckBtn);

    if (this.undoInfo && (!this.plan || this.plan.editable)) {
      const undoBtn = createEl(
        this.doc,
        "button",
        "mz-btn",
        t("reconcile-btn-undo-short"),
      );
      undoBtn.type = "button";
      undoBtn.title = t("reconcile-btn-undo", {
        date: formatTimestamp(this.undoInfo.timestamp),
      });
      undoBtn.disabled = this.isBusy();
      undoBtn.addEventListener("click", () => void this.handleUndo());
      actions.appendChild(undoBtn);
    }

    const closeBtn = createEl(
      this.doc,
      "button",
      "mz-btn",
      t("reconcile-btn-close"),
    );
    closeBtn.type = "button";
    closeBtn.disabled = this.isBusy();
    closeBtn.addEventListener("click", () => {
      if (!this.isBusy()) {
        this.win.close();
      }
    });
    actions.appendChild(closeBtn);

    footer.appendChild(actions);
    this.updateFooterSummary();
    return footer;
  }

  private render(): void {
    const preserveView =
      this.lastRenderedPhase === "ready" && this.phase === "ready";
    const prevBody = preserveView
      ? (this.root.querySelector(".mz-body") as HTMLElement | null)
      : null;
    const prevScrollTop = prevBody ? prevBody.scrollTop : 0;
    const activeEl = preserveView
      ? (this.doc.activeElement as HTMLElement | null)
      : null;
    const prevFocusKey = activeEl?.getAttribute("data-mz-key") || null;

    this.draftWarningByID.clear();
    this.footerCountEl = null;
    this.applyBtnEl = null;
    this.root.textContent = "";

    const body = createEl(this.doc, "div", "mz-body");

    if (this.phase === "ready" && this.plan) {
      const header = createEl(this.doc, "div", "mz-header");
      header.appendChild(
        createEl(
          this.doc,
          "div",
          "mz-header-title",
          t("reconcile-header-summary", {
            library: this.plan.libraryName,
            count: this.plan.checkedChildren,
          }),
        ),
      );
      if (this.plan.editable && hasAnyFindings(this.plan)) {
        header.appendChild(
          createEl(
            this.doc,
            "p",
            "mz-header-note",
            t("reconcile-header-safety"),
          ),
        );
      }
      this.root.appendChild(header);
    }

    if (this.phase === "loading") {
      const box = createEl(this.doc, "div", "mz-state-box");
      box.appendChild(
        createEl(this.doc, "div", "mz-state-title", t("reconcile-loading")),
      );
      body.appendChild(box);
    } else if (this.phase === "applying") {
      const box = createEl(this.doc, "div", "mz-state-box");
      box.appendChild(
        createEl(this.doc, "div", "mz-state-title", t("reconcile-applying")),
      );
      body.appendChild(box);
    } else if (this.phase === "undoing") {
      const box = createEl(this.doc, "div", "mz-state-box");
      box.appendChild(
        createEl(this.doc, "div", "mz-state-title", t("reconcile-undoing")),
      );
      body.appendChild(box);
    } else if (this.phase === "error") {
      const banner = createEl(this.doc, "div", "mz-banner mz-banner-danger");
      banner.appendChild(
        createEl(
          this.doc,
          "div",
          "mz-warning-inline",
          t("reconcile-action-error", { error: this.errorMessage }),
        ),
      );
      body.appendChild(banner);
    } else if (this.plan && this.state) {
      const hasResultBanner = Boolean(
        this.lastApplyResult || this.lastUndoResult,
      );
      this.renderResultBanners(body);

      if (!this.plan.editable) {
        const roBanner = createEl(this.doc, "div", "mz-banner");
        roBanner.appendChild(
          createEl(
            this.doc,
            "div",
            "mz-banner-title",
            t("reconcile-readonly-banner"),
          ),
        );
        body.appendChild(roBanner);
      }

      if (!hasAnyFindings(this.plan)) {
        const box = createEl(this.doc, "div", "mz-state-box");
        box.appendChild(
          createEl(
            this.doc,
            "div",
            "mz-state-title",
            t(
              hasResultBanner
                ? "reconcile-all-ok-after-run-title"
                : "reconcile-all-ok-title",
            ),
          ),
        );
        const detailKey = hasResultBanner
          ? "reconcile-all-ok-after-run-detail"
          : this.plan.checkedChildren > 0
            ? "reconcile-all-ok-detail"
            : "reconcile-no-children";
        box.appendChild(
          createEl(
            this.doc,
            "p",
            "mz-muted",
            hasResultBanner
              ? t(detailKey)
              : t(detailKey, { count: this.plan.checkedChildren }),
          ),
        );
        body.appendChild(box);
      } else {
        if (hasResultBanner) {
          const divider = createEl(this.doc, "div", "mz-open-divider");
          divider.appendChild(
            createEl(
              this.doc,
              "h2",
              "mz-open-divider-title",
              t("reconcile-open-heading"),
            ),
          );
          divider.appendChild(
            createEl(
              this.doc,
              "p",
              "mz-open-divider-desc",
              t("reconcile-open-desc"),
            ),
          );
          body.appendChild(divider);
        }

        const childByID = new Map<number, ChildCase>();
        const autoCases: ChildCase[] = [];
        const decideCases: ChildCase[] = [];

        for (const childCase of this.plan.childCases) {
          childByID.set(childCase.childID, childCase);
          if (childCase.group === "auto") {
            autoCases.push(childCase);
          } else if (childCase.group === "decide") {
            decideCases.push(childCase);
          }
        }

        if (autoCases.length > 0) {
          this.renderAutoSection(body, this.plan, this.state, autoCases);
        }
        if (decideCases.length > 0) {
          this.renderDecideSection(body, this.plan, this.state, decideCases);
        }

        const visibleDrafts = getVisibleDrafts(this.plan, this.state);
        if (visibleDrafts.length > 0) {
          this.renderCreateSection(
            body,
            this.plan,
            this.state,
            visibleDrafts,
            childByID,
          );
        }

        if (this.plan.parentFills.length > 0) {
          this.renderParentFillsSection(
            body,
            this.plan,
            this.state,
            this.plan.parentFills,
          );
        }
      }
    }

    this.root.appendChild(body);
    this.root.appendChild(this.renderFooter());
    this.lastRenderedPhase = this.phase;

    if (preserveView) {
      body.scrollTop = prevScrollTop;
      if (prevFocusKey) {
        const target = findElementByKey(this.root, prevFocusKey);
        if (target) {
          try {
            target.focus({ preventScroll: true });
          } catch {
            target.focus();
          }
          body.scrollTop = prevScrollTop;
        }
      }
    }
  }
}

/**
 * @param sourceWin main window the command came from (default: latest)
 * @param sourceView library view the command came from (default: its active one)
 * @param targetLibraryID explicit library; otherwise exactly one library
 *   selected in the source view. There is no silent fallback to "My Library".
 */
export function openReconcileWindow(
  sourceWin?: Window | null,
  sourceView?: LibraryView | null,
  targetLibraryID?: number,
): void {
  try {
    if (activeWindow && !activeWindow.closed) {
      // One assistant at a time: it holds a plan and the single undo journal.
      // Its header names the library it works on.
      activeWindow.focus();
      return;
    }

    const origin = resolveOrigin(sourceWin, sourceView);
    const mainWin = origin.win as any;
    const libraryID =
      typeof targetLibraryID === "number" && targetLibraryID > 0
        ? targetLibraryID
        : getViewLibraryID(origin.view);
    if (!libraryID) {
      // No library view, or collections of several libraries selected.
      Services.prompt.alert(mainWin, "MyZot", t("review-check-error"));
      return;
    }
    activeOrigin = origin;
    const availWidth = Number(mainWin?.screen?.availWidth || 1366);
    const availHeight = Number(mainWin?.screen?.availHeight || 900);
    const width = Math.min(980, Math.max(720, availWidth - 200));
    const height = Math.min(820, Math.max(580, availHeight - 120));

    const dialog = new ztoolkit.Dialog(1, 1);
    dialog
      .addCell(
        0,
        0,
        {
          tag: "div",
          namespace: "html",
          id: ROOT_ID,
          styles: {
            width: "100%",
            height: "100%",
          },
        },
        true,
      )
      .setDialogData({
        loadCallback: () => {
          try {
            const win = dialog.window;
            const root = win.document.getElementById(
              ROOT_ID,
            ) as HTMLElement | null;
            if (!root) {
              throw new Error("Reconcile window root element not found.");
            }
            new ReconcileWindowController(win, root, libraryID);
          } catch (error) {
            Zotero.logError(error as Error);
            Services.prompt.alert(
              dialog.window as any,
              "MyZot",
              t("reconcile-error", { error: formatError(error) }),
            );
          }
        },
        unloadCallback: () => {
          if (activeWindow === dialog.window) {
            activeWindow = null;
            activeOrigin = { win: null, view: null };
          }
        },
      })
      .open(`MyZot: ${t("reconcile-window-title")}`, {
        centerscreen: true,
        resizable: true,
        fitContent: false,
        noDialogMode: true,
        width,
        height,
      });

    activeWindow = dialog.window;
    activeWindow?.addEventListener("unload", () => {
      if (activeWindow === dialog.window) {
        activeWindow = null;
        activeOrigin = { win: null, view: null };
      }
    });
  } catch (error) {
    Zotero.logError(error as Error);
    const mainWin = Zotero.getMainWindow() as any;
    Services.prompt.alert(
      mainWin,
      "MyZot",
      t("reconcile-error", { error: formatError(error) }),
    );
  }
}
