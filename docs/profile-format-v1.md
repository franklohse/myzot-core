# Profile Format v1

## Purpose

This document defines the JSON format for label profiles (`*.profile.json`).
It is the contract between:

- the built-in profile in [addon/default.profile.json](../addon/default.profile.json)
  and separately imported JSON profiles
- parser/validator in `src/config/profileValidator.ts`
- runtime adapter/store in `src/config/profileAdapter.ts` and `src/config/profileStore.ts`

## File naming

Recommended naming:

- `<profileId>.profile.json`
- examples: `default.profile.json`, `my-profile.profile.json`

## Root schema (v1)

```json
{
  "profileVersion": 1,
  "profileId": "my-profile",
  "profileName": "My Profile",
  "creators": {
    "roleTypeTooltip": "Click to change the role",
    "types": [{ "key": "author", "keyGerman": "Autor", "label": "Writer" }]
  },
  "itemTypes": {
    "book": {
      "itemTypeLabel": "Book",
      "itemTypeHelpText": "A complete book.",
      "fields": [{ "key": "title", "label": "Book title" }]
    }
  }
}
```

## Fields

- `profileVersion` (optional number)
- `profileId` (optional string; use ASCII letters, digits, hyphens and underscores)
- `profileName` (optional string)
- `caseTitleAutoFill` (optional boolean, default `false`)
- `caseDecisionTypes` (optional array of strings or objects with `value` and
  optional `label`)
- `newItemMenuTypes` (optional array of Zotero item type keys)
- `creators` (optional object)
- `itemTypes` (optional object)
- `parentUri` (optional object)
- `completionChecklist` and `libraryCheck` (optional objects, see below)

Set `caseTitleAutoFill` to `true` to generate and maintain case titles from
court, decision date, genre and short title. This can overwrite an existing
case title when the item changes. Profiles created before this setting was
introduced must be updated and re-imported to keep using this automation.

With this setting enabled, Zotero 11 shows **Decision Type** in the Info
pane for case items only. Editing it writes a `Genre:`
line in Extra, replacing any earlier genre lines and preserving other lines.
Clearing the field removes the genre lines. A missing decision type is
omitted from the title. Old `[Genre]` placeholders disappear on the next
edit that regenerates the title. If court, decision date and short title
are all empty, MyZot leaves the existing title alone.

The optional top-level array `caseDecisionTypes` defines choices for this row.
The list alone does not enable automatic titles or the row. For example:

```json
{
  "caseTitleAutoFill": true,
  "caseDecisionTypes": [
    { "value": "Urt.", "label": "Urteil" },
    { "value": "Beschl.", "label": "Beschluss" }
  ]
}
```

Each option stores `value` and displays `label`. Omitting `label` displays
`value`. A string such as `"Urt."` is shorthand for `{ "value": "Urt." }`.
Strings are trimmed and must not be empty. The first option for each stored
value wins.

Clicking a radio button saves the value. Clicking it again clears the
selection. Tab and arrow keys provide keyboard access. The buttons are
disabled in read-only libraries. Without usable choices, the row remains a
text field. Existing values that do not match any option remain visible as
text; viewing the row does not rewrite them.

Text matching checks both values and labels, ignoring case and trailing
periods. For example, `urteil` and `urt` map to `Urt.`, and `b` maps to
`Beschl.`. Exact matches take priority over unique prefixes. A word beginning
with a single known abbreviation also matches. Unrecognized or ambiguous
prefixes are kept after trimming outer whitespace.

`newItemMenuTypes` lists item types that always appear in the upper section of
Zotero's new-item menus, for example `["book", "journalArticle", "case"]`.
Remaining places are filled with recently used types; Zotero sorts the section
alphabetically. Unknown item types are ignored.

Item types used as `childType` in `parentUri.relations` are left out of these
menus, because child items are created from their parent. They remain available
when changing the type of an existing item.

Parent-child synchronization and bibliography behavior apply only to
relations explicitly listed in `parentUri.relations`. Registering synchronization
at startup does not scan or change existing items. Adding or editing a linked
item can update the configured fields in contributions. The neutral default
profile enables neither this synchronization nor case-title generation.

For example:

```json
{
  "parentUri": {
    "relations": [
      {
        "childType": "bookSection",
        "parentType": "book",
        "bibliographyBehavior": "no-parent-injection",
        "creatorSeedMode": "authors-editors-to-editors",
        "askParentAuthorsAsEditors": true,
        "lockedFields": [{ "parentField": "title", "childField": "bookTitle" }]
      }
    ]
  }
}
```

`bibliographyBehavior` accepts `add-parent-uncited` or
`no-parent-injection`. `creatorSeedMode` accepts
`authors-editors-to-editors` or `none`. Relations may also specify
`autoMatchParentTitleField` and `deriveChildTitleFromParentShortTitle`.
The optional `parentUri.bibliographyBehaviorByChildType` map overrides
`bibliographyBehavior` for the specified contribution types. When you create
a contribution from MyZot’s context menu, MyZot prompts for missing values in
the main work’s mapped fields. Set `"required": false` on a mapping to accept
an empty value. For `bookSection`, the supported target fields are `bookTitle`,
`shortTitle`, `date`, `edition` and `place`. Use only one relation per
`childType`: the last valid rule for that type governs synchronization.

`askParentAuthorsAsEditors` is an optional boolean on each relation. It
defaults to `false`. Only `true` enables the question. When creating a
contribution from a main work in an editable library, MyZot asks at most once
per main work per session, and only if the main work has authors but no
editors. Confirming changes all author roles on the main work to editor and
saves it. Other roles, names and their order stay the same. Declining or
pressing Esc leaves the roles unchanged. Creation continues even if the
change cannot be saved. This option is independent of `creatorSeedMode`,
which controls which people are copied into the new contribution.

`menuExample` is an optional nonblank string on each relation. It adds an
example in brackets to the create command, for example
`"menuExample": "Kommentierung"` gives "Beitrag ohne Literaturverzeichniseintrag
erstellen (Kommentierung)". A blank or non-string value is ignored with a
warning (`parent-uri-relation-menu-example-invalid`).

When exactly one main work can be resolved from a single link and is not in
the trash, fields inherited through `lockedFields` are read-only in the
contribution. The same applies to a title generated through
`deriveChildTitleFromParentShortTitle`. A lock icon next to the field label
marks both cases. Its tooltip explains whether the field is inherited or
generated. These rules do not lock creator rows.

The `parent-uri:` line in Extra is authoritative. For a single link to an
available main work, MyZot restores the line after a manual change or deletion.
This protection does not apply to changes downloaded by Zotero sync. Use the
contribution's context menu to assign, change or unlink its main work. Changing
replaces all previous assignments; unlinking keeps the copied values editable.
The **Main work** row in the Info pane appears only for a single link.
It shows a hint if the work cannot be found.

MyZot also adds both directions under **Related** when creating a contribution,
saving the main work if needed. These are navigation shortcuts, not assignments.
Zotero's [sync server](https://github.com/zotero/dataserver/blob/master/model/Item.inc.php)
also includes the reverse direction when reading related items. Reconciliation
offers to add missing links even when no other changes are needed. Each link
has its own checkbox, selected by default. Undo removes links added during
the last reconciliation.

`creators` supports:

- `roleTypeTooltip` (optional string): tooltip text shown on creator role label
- `types` (optional array): creator role catalog/overrides

Each `creators.types[]` entry supports:

- `key` (optional string): Zotero creator type key (for example `author`)
- `keyGerman` (optional string): helper metadata for profile editing
- `label` (optional string): optional override label for creator role display

`itemTypes` maps Zotero item type keys to profile settings.

Each item type object supports:

- `itemTypeLabel` (optional string)
- `itemTypeHelpText` (optional string): tooltip shown for this item type in
  - the item type change dropdown in the item pane
  - the new-item dropdown menu
- `zoteroLayout` (optional boolean, default `false`): `true` keeps Zotero's
  own field order and shows all fields; `fields` then only supplies labels and
  help text. Missing or `false`: `fields` also decides the order and the
  compact view, see [Field order and compact view](#field-order-and-compact-view)
- `fields` (optional array)
- `creatorTypesAvailable` (optional array of creator role entries): overrides
  role labels for this item type. Changed: this now applies with or without
  `fields`; earlier versions ignored it unless `fields` was an array
- `creatorRows` (optional object): where the creator rows appear and whether
  MyZot checks their names, see below

Each `fields` entry supports:

- `key` (optional string, but effectively required to be used)
- `label` (optional string)
- `helpText` (optional string)

Empty text means "not set" everywhere: an empty `label` shows Zotero's own
label, an empty `helpText` adds no tooltip, and the same applies to
`itemTypeLabel`, `itemTypeHelpText` and role labels. In the compact view a
field with an empty `label` does not count as labeled by the profile, so it
is hidden while empty. This hiding only happens where the field list takes
effect: `fields` has at least one entry with a key and `zoteroLayout` is not
`true`. An entry with only a `key` or with empty text still counts for the
order unless `zoteroLayout` is `true`.

### Field order and compact view

With `zoteroLayout` missing or `false`, every `fields` entry with a key
counts, in the given order. A known Zotero field that does not belong to this
item type (for example `court` in `book`) is removed from the order and does
not shift the others, including `citationKey`. Keys Zotero does not know at
all stay in the order on purpose, for profile-driven rows; Zotero renders no
field for them. Fields that are not listed follow after the listed ones.
With the compact view enabled, MyZot hides empty fields without a
profile label. Filled fields stay visible. `creatorRows.position`
`afterFields` takes effect.

With `"zoteroLayout": true`, the item type keeps Zotero's arrangement as if
it were not in the profile: Zotero's order, all fields visible, creator rows
after the title. Labels, help text, role labels and `warnNameWithoutFirstName`
still apply. A value other than `true` or `false` is reported
(`item-type-zotero-layout-not-boolean`) and counts as `false`. Combining
`true` with `creatorRows.position` `afterFields` is reported as well
(`item-type-zotero-layout-creator-rows-ignored`), because the creator rows
then stay after the title.

`creatorRows` supports:

- `position` (optional string): `afterTitle` (default) keeps Zotero's
  arrangement, with the creator rows right after the title. `afterFields`
  shows them after the last field of `fields` that the compact view shows.
  In the expanded view, the remaining fields follow after the creator rows.
  This requires `fields` to be an array and `zoteroLayout` not to be
  `true`. MyZot never hides creator rows.
  If the item pane does not have the expected structure, or the field is
  missing, Zotero's arrangement remains. Rows that MyZot shows after the
  creators, such as the decision type, stay right after the title.
- `warnNameWithoutFirstName` (optional boolean, default `false`): `true` shows
  a hint when a creator row of this item type holds a name without a first
  name (a single-field name or a last name alone). The hint does not block
  saving. It appears at most once per item and session, only for the item
  shown in the item pane, and only after the cursor has left the creator row.
  The wording refers to court decisions and the **Court** field, so use it
  for `case`.

Without `creatorRows`, or with `afterTitle` and no check, nothing changes.
Example for court decisions:

```json
"case": {
  "creatorRows": { "position": "afterFields", "warnNameWithoutFirstName": true },
  "fields": [{ "key": "court" }, { "key": "dateDecided" }]
}
```

## Optional tools

Each section enables one command under Tools → MyZot. Omit the section to
hide it. Each command needs a nonblank `menuLabel`; `menuLabelEn` overrides
it for English locales. Example of both sections:

```json
{
  "completionChecklist": {
    "menuLabel": "Finish writing …",
    "title": "Final review",
    "intro": "Check off each step when you have completed it.",
    "steps": [{ "title": "Save a copy", "text": "Keep the original file." }]
  },
  "libraryCheck": {
    "menuLabel": "Check the library …",
    "uniqueShortTitles": true,
    "checkParents": true,
    "types": {
      "book": { "required": ["title", "date"], "duplicateBy": ["ISBN"] },
      "journalArticle": { "pageRange": true },
      "webpage": { "anyOf": [["DOI"], ["url", "accessDate"]] }
    }
  }
}
```

The checklist requires nonblank `title`, `intro` and at least one step with
nonblank `title` and `text`. Checkmarks are local preferences by profile ID
and step position. Clear them before starting another project.

The read-only check covers the selected library, excluding trash, notes and
attachments. Specify at least one enabled rule. All switches default to false.

- `uniqueShortTitles` compares short titles across different full titles,
  excluding contribution types in `parentUri.relations`.
- `checkParents` requires a single link to a matching main work in the same
  library for each contribution type in those relations.
- `types` maps Zotero type names to rules. Field lists must be nonempty and
  use Zotero field names. The special name `genre` reads the Genre line in
  Extra. Messages prefer labels from `itemTypes`.
- `required` requires all fields; `anyOf` requires one complete group. To
  require an access date unconditionally, add `accessDate` to `required`.
- `duplicateBy` compares complete combinations within one type, ignoring
  capitalization and differences in whitespace.
- `pageRange` checks for start and end numbers in `pages`. `checkNames`
  flags creator rows containing a name but no first name.

Malformed sections prevent import (`invalid-completion-checklist` or
`invalid-library-check`). Neither tool edits entries or documents.

## Runtime behavior

- Missing sections are allowed.
- Unknown/invalid structures are ignored where possible.
- Labels are overrides only; missing or empty labels fall back to Zotero
  defaults.
- Field order is taken from `fields[]` in the given order, unless the item
  type sets `"zoteroLayout": true`.

## Validation behavior (current implementation)

The validator is intentionally tolerant.

Hard errors:

- invalid JSON syntax (`json-parse-error`)
- root is not an object (`root-not-object`)
- `caseTitleAutoFill` is not a boolean (`case-title-auto-fill-not-boolean`)
- duplicate `key` values within one item type (case-insensitive) (`duplicate-field-key`)

Warnings (profile still loads):

- damaged characters in the profile (`damaged-characters`)
- `caseDecisionTypes` is not an array (`case-decision-types-not-array`)
- an invalid `caseDecisionTypes` entry is skipped, including an empty string,
  a missing or invalid `value`, or an explicitly empty or non-string `label`
  (`case-decision-type-invalid-entry`)
- invalid `parentUri` settings, relations or locked fields (`parent-uri-*`)
- `newItemMenuTypes` is not an array (`new-item-menu-types-not-array`)
- `itemTypes` is not an object (`item-types-not-object`)
- an `itemTypes.<type>` entry is not an object (`item-type-not-object`)
- `fields` is not an array (`fields-not-array`)
- a `fields[]` entry is not an object (`field-not-object`)
- a `fields[]` entry has no usable `key` (`field-key-missing`)
- `creatorRows` is not an object (`item-type-creator-rows-not-object`) or has
  an invalid `position` or `warnNameWithoutFirstName`
  (`item-type-creator-rows-invalid-value`); invalid values count as the default
- `zoteroLayout` is not a boolean (`item-type-zotero-layout-not-boolean`);
  it counts as `false`
- `zoteroLayout` is `true` while `creatorRows.position` is `afterFields`
  (`item-type-zotero-layout-creator-rows-ignored`)

## Reserved built-in IDs

The following profile IDs are reserved for built-in profiles:

- `default`

Custom imports using reserved IDs are renamed automatically (for example: `default-custom`).

## Exporting a complete profile

**Export profile** in the MyZot settings writes the active profile with every
Zotero item type and all its fields, read from the running Zotero in Zotero's
order: `Zotero.ItemTypes.getTypes()` and, per type,
`Zotero.ItemFields.getItemTypeFields()`. This is the item type's own schema
field list; item-level properties such as `dateAdded`, `dateModified` or
`itemType` are not part of it and are only written if the profile already
lists them. The item types `attachment`, `note` and `annotation` are left
out unless the profile already lists them. Item types unknown to this Zotero
version stay unchanged. If Zotero does not provide the type or field lists
(missing or failing API, no item types), the export stops with an error and
writes no file.

- Settings the profile does not make are written as empty text: fields as
  `{ "key": "...", "label": "", "helpText": "" }`, item types with
  `"itemTypeLabel": ""` and `"itemTypeHelpText": ""`.
- Existing entries keep their order and come first; missing fields follow in
  Zotero's order. All other settings are copied unchanged.
- Each item type gets `zoteroLayout` directly before `fields`: `true` where
  the profile did not arrange the fields so far, otherwise `false`.
- Importing the file again therefore changes nothing in what MyZot shows.
- An export of a built-in profile gets its own identifier and name,
  `mein-profil` and "Mein Profil" (`my-profile` and "My Profile" in English).
  If a built-in or saved profile already uses the identifier or the name, or
  the live profile uses the identifier, at export time, a number is added,
  such as `mein-profil-2`. The check happens when exporting:
  two exports made before either is imported carry the same identifier, as
  can a file from elsewhere.
- Importing a file whose `profileId` matches a saved custom profile asks
  before replacing it ("Replace" / "Cancel"). On Cancel the saved profile is
  unchanged and the previously active profile stays active.

## Example: neutral default profile

```json
{
  "profileVersion": 1,
  "profileId": "default",
  "profileName": "Zotero Standard",
  "itemTypes": {}
}
```

This profile does not override labels or field order. It does not turn off
separate MyZot settings such as sorting the item list by category.

## Example: custom profile

```json
{
  "profileVersion": 1,
  "profileId": "my-profile",
  "profileName": "My Profile",
  "itemTypes": {
    "book": {
      "itemTypeLabel": "Book",
      "itemTypeHelpText": "A complete book.",
      "fields": [
        { "key": "title", "label": "Book title" },
        { "key": "date", "label": "Publication year" }
      ]
    }
  }
}
```

## Notes for future v2

Potential v2 candidates:

- explicit global field labels (`fieldLabelsGlobal`) in file format
- richer per-field options (visibility, formatting)
- migration metadata
