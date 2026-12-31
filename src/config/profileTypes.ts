export type ZoteroItemTypeName = Exclude<
  Extract<ConstructorParameters<typeof Zotero.Item>[0], string>,
  undefined
>;

export interface ProfileFieldEntry {
  key?: string;
  label?: string;
  helpText?: string;
}

export interface ProfileCreatorTypeEntry {
  key?: string;
  keyGerman?: string;
  label?: string;
}

export interface ProfileCreatorsConfig {
  roleTypeTooltip?: string;
  types?: ProfileCreatorTypeEntry[];
}

export interface ItemTypeProfile {
  itemTypeLabel?: string;
  itemTypeHelpText?: string;
  creatorTypesAvailable?: ProfileCreatorTypeEntry[];
  /**
   * true: Zotero keeps its own field order and shows all fields; "fields"
   * only supplies labels and tooltips. Missing or false: the field list also
   * decides the order and the compact view.
   */
  zoteroLayout?: boolean;
  fields?: ProfileFieldEntry[];
  /** Where the creator rows appear and whether names without a first name are flagged. */
  creatorRows?: ProfileCreatorRowsConfig;
}

export type ProfileCreatorRowsPosition = "afterTitle" | "afterFields";

export interface ProfileCreatorRowsConfig {
  /** afterTitle: Zotero's arrangement; afterFields: after the last field of "fields". */
  position?: ProfileCreatorRowsPosition;
  /** true: warn once per item when a creator row holds a name without a first name. */
  warnNameWithoutFirstName?: boolean;
}

export type ProfileParentBibliographyBehavior =
  "add-parent-uncited" | "no-parent-injection";

export type ProfileParentUriCreatorSeedMode =
  "authors-editors-to-editors" | "none";

export interface ProfileParentUriLockedFieldEntry {
  parentField?: string;
  childField?: string;
  /** false: an empty parent value is accepted without asking for it. */
  required?: boolean;
}

export interface ProfileParentUriRelationEntry {
  childType?: string;
  parentType?: string;
  bibliographyBehavior?: ProfileParentBibliographyBehavior;
  autoMatchParentTitleField?: string;
  deriveChildTitleFromParentShortTitle?: boolean;
  creatorSeedMode?: ProfileParentUriCreatorSeedMode;
  /** true: creating a contribution asks whether the main work's authors become its editors. */
  askParentAuthorsAsEditors?: boolean;
  /** Example shown in brackets after the create command, e.g. "Kommentierung". */
  menuExample?: string;
  lockedFields?: ProfileParentUriLockedFieldEntry[];
}

export interface ParentUriProfileConfig {
  bibliographyBehaviorByChildType?: Record<
    string,
    ProfileParentBibliographyBehavior
  >;
  relations?: ProfileParentUriRelationEntry[];
}

/** A decision type: "value" is stored in Extra, "label" is shown at the button. */
export interface ProfileCaseDecisionTypeEntry {
  value?: string;
  label?: string;
}

interface ProfileTool {
  menuLabel: string;
  menuLabelEn?: string;
}

export interface CompletionChecklist extends ProfileTool {
  title: string;
  intro: string;
  steps: { title: string; text: string }[];
}

export interface EntryChecks {
  required?: string[];
  anyOf?: string[][];
  duplicateBy?: string[];
  pageRange?: boolean;
  checkNames?: boolean;
}

export interface LibraryCheck extends ProfileTool {
  types?: Record<string, EntryChecks>;
  uniqueShortTitles?: boolean;
  checkParents?: boolean;
}

export interface LabelProfile {
  completionChecklist?: CompletionChecklist;
  libraryCheck?: LibraryCheck;
  profileVersion?: number;
  profileId?: string;
  profileName?: string;
  caseTitleAutoFill?: boolean;
  /** Decision types offered in the item pane row of court decisions, e.g. "Urt.". */
  caseDecisionTypes?: Array<string | ProfileCaseDecisionTypeEntry>;
  newItemMenuTypes?: string[];
  creators?: ProfileCreatorsConfig;
  itemTypes?: Record<string, ItemTypeProfile>;
  parentUri?: ParentUriProfileConfig;
}

export type ProfileValidationIssueSeverity = "error" | "warning";

export interface ProfileValidationIssue {
  code:
    | "json-parse-error"
    | "duplicate-field-key"
    | "root-not-object"
    | "invalid-completion-checklist"
    | "invalid-library-check"
    | "case-title-auto-fill-not-boolean"
    | "case-decision-types-not-array"
    | "case-decision-type-invalid-entry"
    | "new-item-menu-types-not-array"
    | "damaged-characters"
    | "item-types-not-object"
    | "item-type-not-object"
    | "item-type-creator-rows-not-object"
    | "item-type-creator-rows-invalid-value"
    | "item-type-zotero-layout-not-boolean"
    | "item-type-zotero-layout-creator-rows-ignored"
    | "fields-not-array"
    | "field-not-object"
    | "field-key-missing"
    | "parent-uri-not-object"
    | "parent-uri-behavior-not-object"
    | "parent-uri-behavior-invalid-value"
    | "parent-uri-relations-not-array"
    | "parent-uri-relation-not-object"
    | "parent-uri-relation-child-type-missing"
    | "parent-uri-relation-parent-type-missing"
    | "parent-uri-relation-creator-seed-mode-invalid-value"
    | "parent-uri-relation-ask-parent-authors-as-editors-not-boolean"
    | "parent-uri-relation-menu-example-invalid"
    | "parent-uri-relation-locked-fields-not-array"
    | "parent-uri-relation-locked-field-not-object"
    | "parent-uri-relation-locked-field-parent-missing"
    | "parent-uri-relation-locked-field-child-missing"
    | "parent-uri-relation-locked-field-required-invalid-value";
  severity: ProfileValidationIssueSeverity;
  message: string;
  path: string;
}

export interface ProfileValidationResult {
  isValid: boolean;
  errors: ProfileValidationIssue[];
  warnings: ProfileValidationIssue[];
}

export interface ProfileParseResult {
  ok: boolean;
  profile: LabelProfile | null;
  validation: ProfileValidationResult;
}
