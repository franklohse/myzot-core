# Profile format reference

MyZot uses version 1 of the JSON profile format (`"profileVersion": 1`).

- [Overview and minimal example](#overview-and-minimal-example) · [Top-level settings](#top-level-settings)
- [Item types and fields](#item-types-and-fields) · [Field order and compact view](#field-order-and-compact-view) · [Creator roles](#creator-roles)
- [Court decisions](#court-decisions) · [Contributions and main works](#contributions-and-main-works) · [New-item menu](#new-item-menu)
- [Optional tools](#optional-tools) · [Validation](#validation) · [Reserved IDs](#reserved-ids)
- [Exporting a complete profile](#exporting-a-complete-profile) · [Examples](#examples) · [For developers](#for-developers)

## Overview and minimal example

A profile tells MyZot how to display Zotero items. It can also enable tools
and rules that change saved items. The built-in profile, **Zotero Standard**,
does not change labels or field order, synchronize contributions or generate
case titles. You can write your own profile or import a separately supplied profile.

To try a single change, save this example as `reading.profile.json` in UTF-8.
Choose **Import profile** in the MyZot settings, then select a book. Its
title field reads **Book title**. The title itself and the field order stay
the same.

```json
{
  "profileVersion": 1,
  "profileId": "reading",
  "profileName": "Reading",
  "itemTypes": {
    "book": {
      "zoteroLayout": true,
      "fields": [{ "key": "title", "label": "Book title" }]
    }
  }
}
```

Use Zotero's internal names such as `book` and `title`, not translated labels.
To look them up, select an item and open **Tools → MyZot → Selected item
details and how citation styles use them**. For a template with all source
types and their fields, [export a complete profile](#exporting-a-complete-profile).

**Back up your library before enabling automatic titles or synchronization.**
Switching profiles does not undo changes already saved to items. A profile
export saves settings, not your library.

## Top-level settings

The file must contain one JSON object. All top-level settings are optional.
The examples below can stand alone or be combined by copying the settings
into that object.

| Setting               | Type    | Purpose                                                                                                    |
| --------------------- | ------- | ---------------------------------------------------------------------------------------------------------- |
| `profileVersion`      | Number  | Use `1`. MyZot supplies it when omitted and does not check the version number.                             |
| `profileId`           | String  | Identifies the saved profile. See [Reserved IDs](#reserved-ids).                                           |
| `profileName`         | String  | Names the profile under **Available profiles**. A missing or blank name defaults to the ID.                |
| `itemTypes`           | Object  | Sets [labels, help text and layout](#item-types-and-fields) by item type.                                  |
| `creators`            | Object  | Sets [creator role labels](#creator-roles) and a tooltip.                                                  |
| `caseTitleAutoFill`   | Boolean | Enables [automatic titles and a decision type row](#court-decisions). The default is `false`.              |
| `caseDecisionTypes`   | Array   | Defines the choices in the decision type row.                                                              |
| `parentUri`           | Object  | Links [contributions and main works](#contributions-and-main-works) and controls which details they share. |
| `newItemMenuTypes`    | Array   | Pins item types in the [new-item menu](#new-item-menu).                                                    |
| `completionChecklist` | Object  | Adds a [checklist](#completionchecklist) to **Tools → MyZot**.                                             |
| `libraryCheck`        | Object  | Adds a [library check](#librarycheck) to **Tools → MyZot**.                                                |

## Item types and fields

Each key in `itemTypes` names a Zotero item type. Its value is an object with
the following optional settings.

| Setting                 | Type    | Effect                                                                                |
| ----------------------- | ------- | ------------------------------------------------------------------------------------- |
| `itemTypeLabel`         | String  | Replaces the displayed name of the item type.                                         |
| `itemTypeHelpText`      | String  | Adds a tooltip in the new-item menu and the item type selector in the item pane.      |
| `fields`                | Array   | Lists fields, their labels and help text in the preferred order.                      |
| `zoteroLayout`          | Boolean | Set this to `true` to keep Zotero's layout. The default is `false`.                   |
| `creatorRows`           | Object  | Controls [where names appear](#creator-rows) and whether to flag missing first names. |
| `creatorTypesAvailable` | Array   | Overrides [role labels](#creator-roles) for this type, even without a field list.     |

Every usable entry in `fields` needs a nonblank string `key`. Use `label` to
rename the field and `helpText` to supply a tooltip. Both are optional strings.
MyZot trims these strings. Blank labels and help texts have the same effect
as omitted ones: Zotero keeps its label and MyZot adds no tooltip. This
also applies to item type labels and help text.

### Field order and compact view

Choose the layout separately for each item type:

- **Keep Zotero's layout.** Set `"zoteroLayout": true`. MyZot uses `fields`
  only for labels and tooltips. It does not hide empty fields or move creator
  rows. Role labels and name checks still apply.
- **Arrange fields yourself.** Omit `zoteroLayout` or set it to `false`.
  Supply at least one field with a key. Listed fields come first, in the
  order given, followed by unlisted fields. A key alone sets a position.
  Without a usable field list, MyZot does not change the layout.

With a custom layout, **Hide unnecessary fields (compact view)** hides empty
fields without a profile label. A tooltip alone does not keep an empty field
visible. Filled fields and fields with a nonblank profile label stay visible.
Switch off compact view to see the other fields.

MyZot removes fields that Zotero knows but does not allow for this type,
such as `court` on a `book`, before positioning the other fields, including
`citationKey`. It retains unknown keys in the order for custom rows. Adding
an unknown key does not create a Zotero field.

### Creator rows

`creatorRows` never hides creator rows. Its two settings are independent.

- **`position`** defaults to `"afterTitle"`. Use `"afterFields"` with a
  custom layout to place creators after the last field visible in compact
  view. In expanded view the remaining fields follow the creators. If MyZot
  cannot find a suitable row in the item pane, Zotero's placement applies.
  The **Decision Type** row stays near the title when creators move.
- **`warnNameWithoutFirstName`** defaults to `false`. Set it to `true` to
  flag a single-field name or a last name without a first name. The hint
  refers to **Court**, so use it for `case`. It does not block saving.
  It appears at most once per item per session, only for an item displayed
  in the item pane and not while you are editing a creator.

```json
{
  "itemTypes": {
    "case": {
      "creatorRows": {
        "position": "afterFields",
        "warnNameWithoutFirstName": true
      },
      "fields": [
        { "key": "court", "label": "Court" },
        { "key": "dateDecided", "label": "Decision date" }
      ]
    }
  }
}
```

## Creator roles

Set `creators.roleTypeTooltip` to the text shown when you point to a creator
role. Use `creators.types` for labels across item types and
`itemTypes.<type>.creatorTypesAvailable` for exceptions. Both arrays use the
same entries: `key` is the Zotero role name and `label` is the display text.
The optional string `keyGerman` is a note for profile authors, not a label.

MyZot uses the first available nonblank label in this order: item type,
global profile setting, Zotero. These settings rename roles; they do not
change the roles stored on an item or restrict the available choices.

```json
{
  "creators": {
    "roleTypeTooltip": "Click to change the role",
    "types": [{ "key": "author", "keyGerman": "Autor", "label": "Writer" }]
  },
  "itemTypes": {
    "book": {
      "creatorTypesAvailable": [{ "key": "author", "label": "Book author" }]
    }
  }
}
```

## Court decisions

### caseTitleAutoFill

Set `caseTitleAutoFill` to `true` to show **Decision Type** in the Info pane
for `case` items and generate their titles. **This can overwrite an existing
title when a case is added or edited.** MyZot combines the court, decision
type, decision date and short title. It omits a missing decision type. If
court, date and short title are all blank, it leaves the title alone.

Editing the row replaces the `Genre:` lines in **Extra** with one line and
preserves unrelated lines. Clearing the row removes the genre lines.

### caseDecisionTypes

The list alone does not enable the row. Without usable choices the row is a
text field. To display buttons, supply strings or objects like these:

```json
{
  "caseTitleAutoFill": true,
  "caseDecisionTypes": [
    { "value": "Urt.", "label": "Urteil" },
    { "value": "Beschl.", "label": "Beschluss" }
  ]
}
```

MyZot stores `value` and displays `label`. Omit `label` to display the value.
The string `"Urt."` is shorthand for `{ "value": "Urt." }`. Strings must be
nonblank after trimming. For duplicate stored values the first entry wins.

Click a button to select it and click it again to clear it. You can also
use Tab and the arrow keys. Buttons are disabled in read-only libraries.
An existing value that matches no button remains visible as text. Viewing
the row does not change that value.

For typed input, MyZot ignores case and trailing periods. It looks for an
exact value or label, then a unique prefix. It also recognizes words that
start with exactly one stored abbreviation. In the example, `urteil` and
`urt` give `Urt.`, and `b` gives `Beschl.`. Ambiguous prefixes and unrecognized
text keep their spelling, without leading or trailing whitespace.

## Contributions and main works

Use `parentUri.relations` to define which items belong to a main work. For
example, a book chapter is a **contribution** and the book is its **main
work**. Without relations, MyZot does not synchronize contributions or add
main works to bibliographies. Enabling synchronization does not scan and
rewrite the library at startup. Adding or editing linked items can change
saved fields in contributions.

```json
{
  "parentUri": {
    "relations": [
      {
        "childType": "bookSection",
        "parentType": "book",
        "menuExample": "Chapter",
        "lockedFields": [
          { "parentField": "title", "childField": "bookTitle" },
          {
            "parentField": "edition",
            "childField": "edition",
            "required": false
          }
        ],
        "autoMatchParentTitleField": "bookTitle",
        "deriveChildTitleFromParentShortTitle": false,
        "creatorSeedMode": "authors-editors-to-editors",
        "askParentAuthorsAsEditors": true,
        "bibliographyBehavior": "no-parent-injection"
      }
    ]
  }
}
```

### Item types and creation menu

Each object in `relations` needs two Zotero item type names: `childType`
for the contribution and `parentType` for the main work. Use one relation
per contribution type. If you repeat a `childType`, the last valid rule
controls synchronization. For `bookSection`, use `book` as `parentType`.
The creation command looks up creator settings for this pair.

Right-click the main work to create a contribution. The command uses the
contribution's `itemTypeLabel` or Zotero's localized type name. An optional
nonblank `menuExample` adds an example in parentheses, such as
**Create Book Section (Chapter)**.

### Defaults by contribution type

These defaults apply **only to a relation you define**. Choose the parent
type explicitly. Defaults depend on `childType`, not on `parentType`.

| Setting                                | `bookSection`                                                               | `encyclopediaArticle`                                       | Other contribution types                    |
| -------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------- |
| `lockedFields`                         | `title` → `bookTitle`; `shortTitle`, `date` and `edition` keep their names. | `title` → `encyclopediaTitle`; `shortTitle` keeps its name. | No fields are mapped.                       |
| `autoMatchParentTitleField`            | `bookTitle`                                                                 | `encyclopediaTitle`                                         | Use the first mapping from `title`, if any. |
| `deriveChildTitleFromParentShortTitle` | `false`                                                                     | `true`                                                      | `false`                                     |
| `creatorSeedMode`                      | `authors-editors-to-editors`                                                | `none`                                                      | `authors-editors-to-editors`                |
| `askParentAuthorsAsEditors`            | `false`                                                                     | `false`                                                     | `false`                                     |
| `bibliographyBehavior`                 | `no-parent-injection`                                                       | `add-parent-uncited`                                        | `no-parent-injection`                       |

### Inherited fields and required values

`lockedFields` is an array of mappings. Each mapping copies `parentField`
on the main work into `childField` on the contribution. A list with at least
one pair of nonblank field names **replaces** the default mappings. Omitting
the list, passing `[]` or supplying no complete pairs uses the defaults.
For `bookSection`, MyZot then keeps only mappings to `bookTitle`, `shortTitle`,
`date`, `edition` or `place`. Specify `place` explicitly if you want it.

When you create a contribution from the menu, MyZot prompts for missing
values on the main work and saves the answers there. A mapping's `required`
flag defaults to `true` for this prompt. Set it to `false` to allow a blank
value. This does not make the inherited field editable on the contribution.

If a main work lacks a value, synchronization normally preserves an existing
value on the contribution. Clearing a value on the main work can also clear
it on linked contributions.

### Matching and generating titles

- **`autoMatchParentTitleField`** names the field **on the contribution**
  that holds the main work's title. **Reconcile contributions** uses it
  to suggest exact or similar titles. If no field is set by the profile
  or the defaults, MyZot looks for the first `lockedFields` mapping whose
  `parentField` is `title`. It can also suggest matches by short title or
  **Related** links.
- **`deriveChildTitleFromParentShortTitle`** lets MyZot replace the
  contribution's title with its creators' last names joined by `/`, followed
  by the word “in” and the main work's short title, for example **Lee/Patel in Atlas**.
  Without creator names it can reuse the text before the last “ in ” in
  the existing title. Without a short title on the main work it generates nothing.

### Copying creators

- **`creatorSeedMode`** sets the initial creators of a new contribution.
  `authors-editors-to-editors` copies main work creators with the roles
  `author`, `editor` or `bookAuthor` as editors, preserving single-field names.
  `none` copies no creators.
- **`askParentAuthorsAsEditors`** is independent of copying. Set it to
  `true` to ask whether to change the main work's authors to editors.
  MyZot asks at most once per main work per session, only at creation in an
  editable library and only if there are authors but no editors. Accepting
  saves the changed roles **on the main work** without changing names,
  order or other roles. Declining or pressing Esc keeps the roles. Creation
  continues even if the role change cannot be saved.

### Bibliography

`bibliographyBehavior` controls what happens when you cite a contribution:

- `add-parent-uncited` adds its linked main work to the bibliography as an
  uncited item if the work can be found and is not already cited.
- `no-parent-injection` does not add the main work for that contribution.

The optional `parentUri.bibliographyBehaviorByChildType` object overrides
the relation setting by contribution type. Use the same two values, for
example `"bibliographyBehaviorByChildType": { "bookSection": "add-parent-uncited" }`.
The map does not define relations. The citation style determines the output.

Once a profile defines a relation, MyZot also looks for `parent-uri:` lines
in the data embedded in citations and in the item's **Extra** field. A link
can therefore add a main work even if MyZot cannot match the cited item to
a relation. MyZot skips this lookup when `no-parent-injection` applies, including by
default.
MyZot warns about missing main works only for contributions it identifies
as `add-parent-uncited`.

### Assignments and links

The `parent-uri:` line in **Extra** determines the assignment. For a single
link to an available main work, MyZot restores the line after a manual change
or deletion. This protection does not apply to changes downloaded by Zotero
sync. Use the contribution's context menu to assign, change or unlink a
main work. Changing replaces previous assignments. Unlinking leaves the
copied values in place and makes them editable.

The **Main work** row in the Info pane appears only for a single link.
It shows a hint if the work cannot be found. When that link resolves to an
available main work outside the trash, inherited fields and a generated
title are read-only. Point to the lock beside a label to see why. These
rules do not lock creator rows.

Creating a contribution also links the items in both directions under
**Related**, saving the main work if needed. These are navigation links,
not assignments. [Zotero's sync server](https://github.com/zotero/dataserver/blob/master/model/Item.inc.php)
also includes the reverse direction when reading related items.
**Tools → MyZot → Reconcile contributions** offers to repair missing links
even if nothing else needs changing. Each link has a separate checkbox,
selected by default. Undo removes links added by the last reconciliation.

## New-item menu

Set `newItemMenuTypes` to an array such as `["book", "journalArticle", "case"]`.
These types appear in the upper section of Zotero's new-item menus. Recent
types fill remaining places. Zotero sorts the section by localized name,
not by array position. MyZot ignores unknown types.

Types listed as contributions in `parentUri.relations` are excluded from
both sections, even if pinned. Create them from the main work instead.
You can still choose them when changing an existing item's type.

## Optional tools

Each tool adds one command to **Tools → MyZot**. Omit its section to hide
the command. Both tools require a nonblank `menuLabel`. If supplied,
`menuLabelEn` must also be nonblank and replaces the label in English
locales. Neither tool edits items or documents.

### completionChecklist

Supply a nonblank `title` and `intro`, and a nonempty `steps` array. Every step
needs a nonblank `title` and `text`. MyZot saves checkmarks locally by profile
ID and step position. Clear them before starting a new project or reordering
the steps.

### libraryCheck

The check covers the selected library, not just the selected collection.
It skips trash, notes and attachments. Enable at least one rule. All switches
default to `false`.

- **`uniqueShortTitles`** flags the same short title on works with different
  nonblank full titles. It excludes contribution types in `parentUri.relations`.
- **`checkParents`** checks that every configured contribution has a single
  link to a different item of the expected type in the same library.
- **`types`** maps Zotero item type names to objects. Each object needs
  at least one active rule from the table below.

| Rule          | Effect                                                                                                                 |
| ------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `required`    | All listed fields must have values.                                                                                    |
| `anyOf`       | At least one group of fields must be complete. To require an access date in all cases, put `accessDate` in `required`. |
| `duplicateBy` | MyZot compares complete combinations of fields within one item type, ignoring case and differences in whitespace.      |
| `pageRange`   | Set this to `true` to look for a range with start and end numbers in `pages`.                                          |
| `checkNames`  | Set this to `true` to flag names without first names.                                                                  |

Field lists must be nonempty arrays. Each group in `anyOf` is itself a
nonempty field list. Use Zotero's field names. The special key `genre` reads
the `Genre:` line in **Extra**. Messages prefer labels from `itemTypes`.

## Validation

### Errors that prevent import

| Code                               | Cause                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------- |
| `json-parse-error`                 | The file is not valid JSON.                                                     |
| `root-not-object`                  | The top level is not an object.                                                 |
| `case-title-auto-fill-not-boolean` | `caseTitleAutoFill` is not `true` or `false`.                                   |
| `duplicate-field-key`              | Two fields of one item type have the same key after trimming and ignoring case. |
| `invalid-completion-checklist`     | The checklist or one of its steps fails the requirements above.                 |
| `invalid-library-check`            | The library check has invalid settings or no active rules.                      |

For `libraryCheck`, item type and field names must start with an ASCII
letter and contain only ASCII letters and digits. Validation checks their
form, not whether Zotero recognizes the names.

### Warnings that allow import

A warning does not prevent activation. Check the affected setting before
relying on it. Not every misspelled or unknown setting produces a warning.

| Code                                                                        | Cause                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `damaged-characters`                                                        | The file contains the Unicode replacement character U+FFFD.                                                                                                                                                           |
| `case-decision-types-not-array`                                             | The choices are not an array.                                                                                                                                                                                         |
| `case-decision-type-invalid-entry`                                          | MyZot skips a blank choice, an invalid or missing value or an explicitly blank or invalid label.                                                                                                                      |
| `parent-uri-*`                                                              | Check the relation structure, type names, mappings, required flags, bibliography settings, creator settings and menu examples. A blank or non-string example is ignored (`parent-uri-relation-menu-example-invalid`). |
| `new-item-menu-types-not-array`                                             | The menu list is not an array.                                                                                                                                                                                        |
| `item-types-not-object`, `item-type-not-object`                             | The item type map or an entry is not an object.                                                                                                                                                                       |
| `fields-not-array`, `field-not-object`, `field-key-missing`                 | The list is not an array, a field is not an object or its key is missing or blank.                                                                                                                                    |
| `item-type-creator-rows-not-object`, `item-type-creator-rows-invalid-value` | The creator row settings or their values are invalid. MyZot uses the defaults for invalid values.                                                                                                                     |
| `item-type-zotero-layout-not-boolean`                                       | A nonboolean `zoteroLayout` counts as `false`.                                                                                                                                                                        |
| `item-type-zotero-layout-creator-rows-ignored`                              | `zoteroLayout` is `true`, so `afterFields` has no effect.                                                                                                                                                             |

## Reserved IDs

Use ASCII letters, digits, hyphens and underscores in `profileId`. MyZot
trims the ID. If it is missing or invalid, MyZot derives an ID from the
lowercase profile name, replacing runs of unsupported characters with
hyphens and trimming outer hyphens. If nothing remains, it generates an
ID starting with `import-`. The ID `default` is reserved for **Zotero
Standard**. Importing it produces `default-custom`.

**Import profile** asks before replacing a saved custom profile with the
same ID. Choose **Cancel** to keep both the saved profile and the active
selection unchanged. Choose **Replace** to overwrite that profile.
A successful import activates the profile.

## Exporting a complete profile

In the MyZot settings, choose **Export profile**. The suggested filename
is `<profileId>.profile.json`. MyZot reads the source types and fields from
the running Zotero installation. If Zotero cannot supply the lists, export
stops with an error and writes no file.

- **Types and fields.** The export includes each source type's own fields.
  Item properties such as `dateAdded`, `dateModified` and `itemType` appear
  only if already listed. The same applies to `attachment`, `note` and
  `annotation` types. Types unknown to this Zotero installation stay unchanged.
- **Order and labels.** Existing fields stay first in their original order.
  Missing fields follow in Zotero's order. Unset `itemTypeLabel`,
  `itemTypeHelpText`, `label` and `helpText` are empty strings. For example,
  a new field looks like `{ "key": "title", "label": "", "helpText": "" }`.
- **Layout.** Each completed type has `zoteroLayout` before `fields`. It is
  `true` if Zotero controlled the layout and `false` if the profile arranged
  the fields. This preserves the layout on reimport. Other profile settings
  carry over. To rearrange a type in an exported template, change its
  `zoteroLayout` to `false` and reorder the entries.
- **Identity.** Exporting **Zotero Standard** creates a copy named
  **My Profile** (`my-profile`) in English or **Mein Profil** (`mein-profil`)
  in German. MyZot checks built-in and saved names and IDs, plus the ID of
  any live development profile. On a conflict it adds a number to both,
  for example **My Profile 2** and `my-profile-2`. Exporting does not reserve
  the ID. Two files exported before either is imported can share an ID.

## Examples

### Built-in profile

The [built-in file](../addon/default.profile.json) leaves separate MyZot
preferences, such as sorting the item list by category, in effect.

```json
{
  "profileVersion": 1,
  "profileId": "default",
  "profileName": "Zotero Standard",
  "itemTypes": {}
}
```

### Custom book layout

This example puts the title and date first and keeps both visible even
when empty in compact view.

```json
{
  "profileVersion": 1,
  "profileId": "my-books",
  "profileName": "My Books",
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

### Checklist and library check

The website rule accepts either a DOI or both a URL and an access date.
The parent check applies when you also define contribution types.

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

## For developers

- [Profile types](../src/config/profileTypes.ts) and [validation](../src/config/profileValidator.ts) define the settings and import checks.
- The [adapter](../src/config/profileAdapter.ts) translates profile entries into labels and layouts. The [store](../src/config/profileStore.ts) handles activation and IDs.
- [Export](../src/config/profileExport.ts) reads `Zotero.ItemTypes.getTypes()` and `Zotero.ItemFields.getItemTypeFields()` to complete the file.
- [Relation rules](../src/modules/parentUriRules.ts) and [reconciliation](../src/modules/reconcile/reconcilePlan.ts) determine field mappings and matches.
