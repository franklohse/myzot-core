import {
  ChildCase,
  ChildDecision,
  NewParentDraft,
  ReconcileDecisions,
  ReconcilePlan,
  UndoInfo,
  UndoResult,
} from "./reconcileTypes";

type DecideChoice =
  | { kind: "skip" }
  | { kind: "link"; parentID: number }
  | { kind: "restoreParent" }
  | { kind: "create"; draftID: string };

export type ReconcileState = {
  autoSelected: Record<number, boolean>;
  decideChoices: Record<number, DecideChoice>;
  skippedFields: Record<number, string[]>;
  draftEnabled: Record<string, boolean>;
  draftValues: Record<string, Record<string, string>>;
  draftChildSelected: Record<string, Record<number, boolean>>;
  parentFillValues: Record<number, Record<string, string>>;
};

export function createInitialState(plan: ReconcilePlan): ReconcileState {
  const autoSelected: Record<number, boolean> = {};
  const decideChoices: Record<number, DecideChoice> = {};
  const skippedFields: Record<number, string[]> = {};
  const draftEnabled: Record<string, boolean> = {};
  const draftValues: Record<string, Record<string, string>> = {};
  const draftChildSelected: Record<string, Record<number, boolean>> = {};
  const parentFillValues: Record<number, Record<string, string>> = {};

  const childGroupByID = new Map<number, ChildCase["group"]>();
  for (const childCase of plan.childCases) {
    childGroupByID.set(childCase.childID, childCase.group);
    if (childCase.group === "auto") {
      autoSelected[childCase.childID] = true;
    } else if (childCase.group === "decide") {
      decideChoices[childCase.childID] = { kind: "skip" };
    }
  }

  for (const draft of plan.drafts) {
    draftEnabled[draft.draftID] = false;
    const values: Record<string, string> = {};
    for (const field of draft.fields) {
      values[field.field] = field.value;
    }
    draftValues[draft.draftID] = values;

    const childSelection: Record<number, boolean> = {};
    for (const childID of draft.childIDs) {
      if (childGroupByID.get(childID) === "create") {
        childSelection[childID] = true;
      }
    }
    draftChildSelected[draft.draftID] = childSelection;
  }

  for (const fill of plan.parentFills) {
    const values: Record<string, string> = {};
    for (const field of fill.fields) {
      values[field.field] = field.value;
    }
    parentFillValues[fill.parentID] = values;
  }

  return {
    autoSelected,
    decideChoices,
    skippedFields,
    draftEnabled,
    draftValues,
    draftChildSelected,
    parentFillValues,
  };
}

function draftHasCreateChildren(
  plan: ReconcilePlan,
  draft: NewParentDraft,
): boolean {
  const createIDs = new Set<number>();
  for (const childCase of plan.childCases) {
    if (childCase.group === "create") {
      createIDs.add(childCase.childID);
    }
  }
  return draft.childIDs.some((id) => createIDs.has(id));
}

export function getVisibleDrafts(
  plan: ReconcilePlan,
  state: ReconcileState,
): NewParentDraft[] {
  const createIDs = new Set<number>();
  const chosenByDecideDraftIDs = new Set<string>();
  for (const childCase of plan.childCases) {
    if (childCase.group === "create") {
      createIDs.add(childCase.childID);
    } else if (childCase.group === "decide") {
      const choice = state.decideChoices[childCase.childID];
      if (choice?.kind === "create") {
        chosenByDecideDraftIDs.add(choice.draftID);
      }
    }
  }

  return plan.drafts.filter(
    (draft) =>
      draft.childIDs.some((id) => createIDs.has(id)) ||
      chosenByDecideDraftIDs.has(draft.draftID),
  );
}

export function setAutoSelected(
  state: ReconcileState,
  childID: number,
  selected: boolean,
): void {
  state.autoSelected[childID] = selected;
}

export function setAllAutoSelected(
  plan: ReconcilePlan,
  state: ReconcileState,
  selected: boolean,
): void {
  for (const childCase of plan.childCases) {
    if (childCase.group === "auto") {
      state.autoSelected[childCase.childID] = selected;
    }
  }
}

export function setFieldSkipped(
  state: ReconcileState,
  childID: number,
  field: string,
  skipped: boolean,
): void {
  const current = new Set(state.skippedFields[childID] || []);
  if (skipped) {
    current.add(field);
  } else {
    current.delete(field);
  }
  if (current.size === 0) {
    delete state.skippedFields[childID];
  } else {
    state.skippedFields[childID] = Array.from(current);
  }
}

export function isFieldSkipped(
  state: ReconcileState,
  childID: number,
  field: string,
): boolean {
  return (state.skippedFields[childID] || []).includes(field);
}

function deactivateDraftIfOrphaned(
  state: ReconcileState,
  draftID: string,
): void {
  const hasCreateChildren =
    Object.keys(state.draftChildSelected[draftID] || {}).length > 0;
  if (hasCreateChildren) {
    return;
  }
  const stillChosenByDecide = Object.values(state.decideChoices).some(
    (choice) => choice.kind === "create" && choice.draftID === draftID,
  );
  if (!stillChosenByDecide) {
    state.draftEnabled[draftID] = false;
  }
}

export function setDecideChoice(
  state: ReconcileState,
  childID: number,
  choice: DecideChoice,
): void {
  const previous = state.decideChoices[childID];
  state.decideChoices[childID] = choice;

  if (choice.kind === "create") {
    state.draftEnabled[choice.draftID] = true;
  }

  if (
    previous?.kind === "create" &&
    (choice.kind !== "create" || choice.draftID !== previous.draftID)
  ) {
    deactivateDraftIfOrphaned(state, previous.draftID);
  }
}

export function resetAllDecideChoices(
  plan: ReconcilePlan,
  state: ReconcileState,
): void {
  const affectedDraftIDs = new Set<string>();
  for (const childCase of plan.childCases) {
    if (childCase.group === "decide") {
      const prev = state.decideChoices[childCase.childID];
      if (prev?.kind === "create") {
        affectedDraftIDs.add(prev.draftID);
      }
      state.decideChoices[childCase.childID] = { kind: "skip" };
    }
  }
  for (const draftID of affectedDraftIDs) {
    deactivateDraftIfOrphaned(state, draftID);
  }
}

export function setDraftEnabled(
  state: ReconcileState,
  draftID: string,
  enabled: boolean,
): void {
  state.draftEnabled[draftID] = enabled;
}

export function setAllDraftsEnabled(
  plan: ReconcilePlan,
  state: ReconcileState,
  enabled: boolean,
): void {
  for (const draft of plan.drafts) {
    if (enabled) {
      if (draftHasCreateChildren(plan, draft)) {
        state.draftEnabled[draft.draftID] = true;
      }
    } else {
      state.draftEnabled[draft.draftID] = false;
    }
  }
}

export function setDraftFieldValue(
  state: ReconcileState,
  draftID: string,
  field: string,
  value: string,
): void {
  if (!state.draftValues[draftID]) {
    state.draftValues[draftID] = {};
  }
  state.draftValues[draftID][field] = value;
}

export function setDraftChildSelected(
  state: ReconcileState,
  draftID: string,
  childID: number,
  selected: boolean,
): void {
  if (!state.draftChildSelected[draftID]) {
    state.draftChildSelected[draftID] = {};
  }
  state.draftChildSelected[draftID][childID] = selected;
}

export function isDraftTitleValid(
  state: ReconcileState,
  draftID: string,
): boolean {
  const title = state.draftValues[draftID]?.title ?? "";
  return title.trim().length > 0;
}

export function setParentFillValue(
  state: ReconcileState,
  parentID: number,
  field: string,
  value: string,
): void {
  if (!state.parentFillValues[parentID]) {
    state.parentFillValues[parentID] = {};
  }
  state.parentFillValues[parentID][field] = value;
}

export function setAllParentFills(
  plan: ReconcilePlan,
  state: ReconcileState,
  restoreSuggested: boolean,
): void {
  for (const fill of plan.parentFills) {
    const values: Record<string, string> = {};
    for (const field of fill.fields) {
      values[field.field] = restoreSuggested ? field.value : "";
    }
    state.parentFillValues[fill.parentID] = values;
  }
}

function getSkipFieldsForParent(
  childCase: ChildCase,
  parentID: number,
  state: ReconcileState,
): string[] {
  const rawSkipped = state.skippedFields[childCase.childID];
  if (!rawSkipped?.length) {
    return [];
  }
  const availableFields = new Set(
    (childCase.changesByParentID[parentID] || []).map((change) => change.field),
  );
  return rawSkipped.filter((field) => availableFields.has(field));
}

export function buildDecisions(
  plan: ReconcilePlan,
  state: ReconcileState,
): ReconcileDecisions {
  if (!plan.editable) {
    return { children: [], drafts: [], parentFills: [] };
  }

  const eligibleDraftValues = new Map<string, Record<string, string>>();
  for (const draft of plan.drafts) {
    if (!state.draftEnabled[draft.draftID]) {
      continue;
    }
    if (!isDraftTitleValid(state, draft.draftID)) {
      continue;
    }
    const rawValues = state.draftValues[draft.draftID] || {};
    const values: Record<string, string> = {};
    for (const [key, val] of Object.entries(rawValues)) {
      const trimmed = val.trim();
      if (trimmed) {
        values[key] = trimmed;
      }
    }
    eligibleDraftValues.set(draft.draftID, values);
  }

  const children: ChildDecision[] = [];
  const referencedDraftIDs = new Set<string>();

  for (const childCase of plan.childCases) {
    if (childCase.group === "auto") {
      if (
        !state.autoSelected[childCase.childID] ||
        childCase.recommendedParentID === null
      ) {
        continue;
      }
      const parentID = childCase.recommendedParentID;
      const skipFields = getSkipFieldsForParent(childCase, parentID, state);
      const decision: ChildDecision = {
        childID: childCase.childID,
        action: "link",
        parentID,
      };
      if (skipFields.length) {
        decision.skipFields = skipFields;
      }
      children.push(decision);
      continue;
    }

    if (childCase.group === "decide") {
      const choice = state.decideChoices[childCase.childID] || { kind: "skip" };
      if (choice.kind === "link") {
        const skipFields = getSkipFieldsForParent(
          childCase,
          choice.parentID,
          state,
        );
        const decision: ChildDecision = {
          childID: childCase.childID,
          action: "link",
          parentID: choice.parentID,
        };
        if (skipFields.length) {
          decision.skipFields = skipFields;
        }
        children.push(decision);
      } else if (choice.kind === "restoreParent") {
        if (childCase.problem === "trashedParent" && childCase.currentParent) {
          children.push({
            childID: childCase.childID,
            action: "restoreParent",
            parentID: childCase.currentParent.itemID,
          });
        }
      } else if (choice.kind === "create") {
        if (eligibleDraftValues.has(choice.draftID)) {
          referencedDraftIDs.add(choice.draftID);
          children.push({
            childID: childCase.childID,
            action: "create",
            draftID: choice.draftID,
          });
        }
      }
      continue;
    }

    if (childCase.group === "create" && childCase.draftID) {
      if (!eligibleDraftValues.has(childCase.draftID)) {
        continue;
      }
      const childMap = state.draftChildSelected[childCase.draftID];
      const isSelected = childMap
        ? childMap[childCase.childID] !== false
        : true;
      if (isSelected) {
        referencedDraftIDs.add(childCase.draftID);
        children.push({
          childID: childCase.childID,
          action: "create",
          draftID: childCase.draftID,
        });
      }
    }
  }

  const drafts: ReconcileDecisions["drafts"] = [];
  for (const draft of plan.drafts) {
    if (!referencedDraftIDs.has(draft.draftID)) {
      continue;
    }
    const values = eligibleDraftValues.get(draft.draftID);
    if (values) {
      drafts.push({ draftID: draft.draftID, values });
    }
  }

  const parentFills: ReconcileDecisions["parentFills"] = [];
  for (const fill of plan.parentFills) {
    const rawValues = state.parentFillValues[fill.parentID] || {};
    const values: Record<string, string> = {};
    for (const [key, val] of Object.entries(rawValues)) {
      const trimmed = val.trim();
      if (trimmed) {
        values[key] = trimmed;
      }
    }
    if (Object.keys(values).length > 0) {
      parentFills.push({ parentID: fill.parentID, values });
    }
  }

  return { children, drafts, parentFills };
}

export function countSelectedChanges(
  plan: ReconcilePlan,
  state: ReconcileState,
): number {
  const decisions = buildDecisions(plan, state);
  return (
    decisions.children.length +
    decisions.drafts.length +
    decisions.parentFills.length
  );
}

const MAX_UNDO_CONFIRM_TITLES = 10;

type UndoResultView = {
  /** Which primary summary banner to render, if any */
  summary: "readOnly" | "undone" | "none" | null;
  /** Whether to show the failed-items danger banner */
  hasFailed: boolean;
};

export function describeUndoResult(result: UndoResult): UndoResultView {
  if (result.readOnly) {
    return { summary: "readOnly", hasFailed: false };
  }
  const hasUndone = result.restoredItems > 0 || result.trashedParents > 0;
  const hasFailed = result.failed.length > 0;
  if (hasUndone) {
    return { summary: "undone", hasFailed };
  }
  if (result.skipped.length > 0 || !hasFailed) {
    return { summary: "none", hasFailed };
  }
  return { summary: null, hasFailed: true };
}

export function buildUndoConfirmMessage(
  info: UndoInfo,
  dateLabel: string,
  translate: (key: string, args?: Record<string, unknown>) => string,
): string {
  const intro = translate("reconcile-undo-confirm", {
    date: dateLabel,
    count: info.changedItems,
  });
  const titles = info.titles || [];
  if (titles.length === 0) {
    return intro;
  }

  const lines = [intro, "", translate("reconcile-undo-confirm-titles")];
  const visible = titles.slice(0, MAX_UNDO_CONFIRM_TITLES);
  for (const rawTitle of visible) {
    const title = rawTitle.trim() || translate("reconcile-item-untitled");
    lines.push(`• ${title}`);
  }
  const remaining = titles.length - visible.length;
  if (remaining > 0) {
    lines.push(`• ${translate("reconcile-list-more", { count: remaining })}`);
  }
  return lines.join("\n");
}
