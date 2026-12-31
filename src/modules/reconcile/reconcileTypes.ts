// Shared contract of the "Beiträge abgleichen" assistant.
//
// Vocabulary: a "child" is a contribution (Beitrag), a "parent" is the work it
// belongs to (Hauptwerk). The plan never contains localized text; the window
// turns the structured data into sentences.

export type ItemSummary = {
  itemID: number;
  title: string;
  /** Last names joined by "/", or "" */
  creators: string;
  /** Four-digit year or "" */
  year: string;
  edition: string;
  /** Zotero item type name, e.g. "bookSection" */
  itemTypeName: string;
  deleted: boolean;
};

export type ParentCandidateMatch =
  "exactTitle" | "similarTitle" | "shortTitle" | "related" | "existingLink";

export type ParentCandidate = ItemSummary & { match: ParentCandidateMatch };

/** Pseudo field name for the editor list of a contribution. */
export const EDITORS_FIELD = "creators:editor";

/**
 * Pseudo field name for Zotero's own "related" link from a contribution to its
 * parent. `after` is the title of the parent.
 */
export const RELATED_FIELD = "relation:parent";

/** A change to a contribution. `after` is never "" when `before` has a value. */
export type FieldChange = {
  /** Zotero field name of the contribution, EDITORS_FIELD or RELATED_FIELD */
  field: string;
  before: string;
  after: string;
};

/** An editable value of a parent that is created or completed. */
export type ParentFieldInput = {
  /** Zotero field name of the parent */
  field: string;
  required: boolean;
  /** Proposed value, "" if there is none */
  value: string;
  /** Values found in the contributions, most frequent first */
  suggestions: Array<{ value: string; count: number }>;
};

export type DraftCreator = {
  creatorType: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  fieldMode?: number;
};

/** A parent that does not exist yet and can be created from contributions. */
export type NewParentDraft = {
  draftID: string;
  itemTypeName: string;
  creators: DraftCreator[];
  /** "title" first, then the other mirrored and shared fields */
  fields: ParentFieldInput[];
  childIDs: number[];
  collectionIDs: number[];
};

export type ChildProblem =
  | "unlinked"
  | "brokenLink"
  | "trashedParent"
  | "multipleLinks"
  | "wrongParentType"
  | "differs";

export type ChildCaseGroup = "auto" | "decide" | "create";

export type ChildCase = {
  childID: number;
  child: ItemSummary;
  /** Title of the parent as stored in the contribution, e.g. its bookTitle */
  parentTitleInChild: string;
  problem: ChildProblem;
  group: ChildCaseGroup;
  /** The parent the contribution currently points to, if it resolves */
  currentParent: ItemSummary | null;
  /** Existing items the contribution could belong to, best first */
  candidates: ParentCandidate[];
  /** Preselected parent; only set in the group "auto" */
  recommendedParentID: number | null;
  /** Draft that could be created for this contribution */
  draftID: string | null;
  /** Preview of the changes to the contribution, per possible parent */
  changesByParentID: Record<number, FieldChange[]>;
};

/** An existing parent lacks values that its contributions have or need. */
export type ParentFillCase = {
  parentID: number;
  parent: ItemSummary;
  fields: ParentFieldInput[];
  childIDs: number[];
};

export type ReconcilePlan = {
  libraryID: number;
  libraryName: string;
  editable: boolean;
  checkedChildren: number;
  childCases: ChildCase[];
  parentFills: ParentFillCase[];
  drafts: NewParentDraft[];
};

export type ChildDecision = {
  childID: number;
  /**
   * link: use the existing parent `parentID` (also for "differs", then with the
   * current parent). create: use the draft `draftID`. restoreParent: take the
   * current parent out of the trash.
   */
  action: "link" | "create" | "restoreParent";
  parentID?: number;
  draftID?: string;
  /** Fields of the contribution that must stay untouched */
  skipFields?: string[];
};

export type ReconcileDecisions = {
  children: ChildDecision[];
  /** Field values of the drafts as edited in the window */
  drafts: Array<{ draftID: string; values: Record<string, string> }>;
  /** Only non-empty values are written */
  parentFills: Array<{ parentID: number; values: Record<string, string> }>;
};

export type ReconcileFailure = {
  itemID: number;
  title: string;
  /**
   * parentNotCreated: the new parent the contribution was meant for could not
   * be created, so the contribution was left alone.
   */
  reason:
    | "saveFailed"
    | "itemMissing"
    | "parentMissing"
    | "parentNotCreated"
    | "readOnly";
  /** Technical message of the error behind the failure, if known */
  detail?: string;
};

/** One saved change of a run, in the order saved */
export type ReconcileChange = {
  itemID: number;
  title: string;
  kind:
    | "linked"
    | "updated"
    | "createdParent"
    | "completedParent"
    | "restoredParent";
};

export type ReconcileResult = {
  linked: number;
  updated: number;
  createdParents: number;
  completedParents: number;
  restoredParents: number;
  /** What was saved; one entry per counted change */
  changes: ReconcileChange[];
  failed: ReconcileFailure[];
  /** True if the run can be undone */
  undoAvailable: boolean;
};

export type UndoInfo = {
  libraryID: number;
  /** ISO timestamp of the run */
  timestamp: string;
  changedItems: number;
  /** Titles of the entries changed by the run */
  titles: string[];
};

export type UndoResult = {
  restoredItems: number;
  trashedParents: number;
  /**
   * Items that were edited after the run or are gone and were therefore left
   * alone. They are not tried again.
   */
  skipped: Array<{ itemID: number; title: string }>;
  /** Items Zotero could not save. They stay in the log and can be tried again. */
  failed: Array<{ itemID: number; title: string; detail?: string }>;
  /** True if the library is read-only; then nothing was changed */
  readOnly: boolean;
  /** True if changes are left that can still be undone */
  undoAvailable: boolean;
};
