# MyZot

[Deutsch](#deutsch) · [English](#english)

## Deutsch

MyZot ist ein Plugin (eine Erweiterung) für das Literaturverwaltungsprogramm
[Zotero](https://www.zotero.org/) 11. Es macht einstellbar, was Zotero fest
vorgibt: wie die Felder eines Eintrags heißen, welche Hinweise beim Ausfüllen
erscheinen und welche Angaben ein Beitrag von seinem Hauptwerk übernimmt, zum
Beispiel ein Kapitel von seinem Buch. Diese Einstellungen stehen in einer
Datei, dem Profil. Sie können ein fertiges Profil verwenden oder ein eigenes
schreiben.

### Was Sie mit dem Plugin allein tun können

Bei der ersten Installation ist das Profil „Zotero Standard“ aktiv. Es lässt
Ihre Felder, wie sie sind. Sie können damit bereits

- Ihre Einträge sortieren lassen: Bücher und Aufsätze nach Kategorie und
  Titel, Gerichtsentscheidungen nach Gericht und Datum,
- nachsehen, wie Zotero die Felder eines Eintrags intern nennt und welche
  Angaben ein Zitierstil verwenden kann,
- sich in den Feldern „Gericht“ und „Entscheidungssammlung“ beim Tippen
  passende Angaben aus Ihrer Bibliothek vorschlagen lassen.

### Was ein Profil hinzufügt

Seinen eigentlichen Nutzen zeigt MyZot erst mit einem Profil. Ein Profil kann

- Felder und Eintragsarten umbenennen und mit kurzen Hilfetexten versehen,
- in der Kompaktansicht leere Felder ausblenden, die das Profil für eine
  Eintragsart nicht vorsieht,
- Beiträge mit ihrem Hauptwerk verbinden, sodass Sie gemeinsame Angaben nur
  einmal eingeben,
- Titel für Gerichtsentscheidungen automatisch bilden.

Ein Profil ist eine Textdatei. Wie Sie ein eigenes Profil aufbauen, erklärt
[Ein eigenes Profil erstellen (ohne Programmierkenntnisse)](docs/eigenes-profil.md).
**Profil exportieren** in den MyZot-Einstellungen liefert eine vollständige
Vorlage mit allen Eintragsarten für Quellen und ihren Feldern; Notizen und
Anhänge gehören nicht dazu. Sie füllen nur aus, was Sie ändern möchten. In
einer Vorlage aus „Zotero Standard“ lassen leere Angaben alles, wie Zotero es
zeigt. Wie das geht, zeigt die Übung
[„Titel“ als „Buchtitel“ anzeigen](docs/eigenes-profil.md#erste-übung-titel-als-buchtitel-anzeigen).

### Jura-Profil

Für das juristische Zitieren gibt es ein fertiges Profil. Es ist nicht im
Plugin enthalten, sondern wird gesondert bereitgestellt. Mit dem Jura-Profil

- sehen Sie bei einer Gerichtsentscheidung, wo Sie Gericht, Datum und
  Aktenzeichen eintragen, und kurze Hinweise erklären die Felder,
- übernimmt eine Kommentierung die gemeinsamen Angaben aus dem bereits
  erfassten Kommentar, und Sie ergänzen nur den Bearbeiter. Auch bei Beiträgen
  in Sammelbänden und Festschriften geben Sie die Angaben zum Buch nicht
  erneut ein,
- prüfen Sie Ihre Einträge vor der Abgabe auf fehlende Angaben.

Zum Jura-Profil gehören passende Zitierstile für Fußnoten und
Literaturverzeichnis in Word. Wie die Arbeit damit aussieht und wie die
Fußnoten am Ende lauten, zeigt
[Juristisch zitieren mit Zotero, MyZot und dem Jura-Profil](docs/juristisch-zitieren.md).

Das Jura-Profil wird derzeit erprobt. Wenn Sie es ausprobieren möchten,
schreiben Sie an [myzot@web.de](mailto:myzot@web.de).

### Installieren

Sie brauchen Zotero 11. Verwenden Sie eine ältere Fassung, wählen Sie in
Zotero **Hilfe → Auf Updates überprüfen**. Erprobt ist MyZot unter Windows.
Auf dem Mac sollte es ebenso laufen, ist dort aber noch nicht getestet.

1. Laden Sie auf der
   [Downloadseite](https://github.com/franklohse/myzot-core/releases) unter
   „Assets“ die Datei herunter, die auf `.xpi` endet, zum Beispiel
   `myzot-0.9.1.xpi`. In Firefox klicken Sie mit der rechten Maustaste auf
   die Datei und wählen „Ziel speichern unter …“.
2. Wählen Sie in Zotero **Werkzeuge → Plugins**. Klicken Sie oben rechts auf
   das Zahnrad und dann auf **Install Plugin From File…**
3. Wählen Sie die heruntergeladene Datei aus und starten Sie Zotero neu.
4. Unter **Bearbeiten → Einstellungen → MyZot** (am Mac:
   **Zotero → Einstellungen → MyZot**) wählen Sie ein Profil aus oder
   importieren eine Profildatei. Ein importiertes Profil ist sofort aktiv.
   Gibt es schon ein gespeichertes Profil mit derselben Kennung, fragt MyZot
   vor dem Ersetzen nach.

Die [Bedienungsanleitung](docs/bedienungsanleitung.md) beschreibt alle
Schritte ausführlich, auch wie Sie einen Zitierstil hinzufügen und MyZot
später aktualisieren. Eine Übersicht aller Anleitungen finden Sie im Ordner
[docs](docs/README.md).

### Bitte beachten

MyZot ist noch eine Beta-Fassung. Ich habe das Plugin ursprünglich für den
eigenen Gebrauch entwickelt. Bei mir läuft es zuverlässig, eine Gewähr kann
ich aber nicht übernehmen.

- Sichern Sie Ihre Zotero-Daten und die Dokumente, in denen Sie mit Zotero
  zitieren, bevor Sie MyZot installieren. Je nach Profil ergänzt oder ändert
  MyZot Angaben in Ihren Einträgen dauerhaft. Es bildet zum Beispiel Titel für
  Gerichtsentscheidungen oder übernimmt Angaben aus dem Hauptwerk. Das
  Abschalten des Plugins macht solche Änderungen nicht rückgängig. Wie Sie
  sichern, steht in der
  [Bedienungsanleitung](docs/bedienungsanleitung.md#vor-der-installation-daten-sichern).
- MyZot ist ein Hilfsmittel. Für die Richtigkeit Ihrer Fußnoten und Ihres
  Literaturverzeichnisses bleiben Sie selbst verantwortlich.

### Fehler melden

Fehler melden Sie über die [Fehlermeldungen (GitHub-Issues) von
MyZot](https://github.com/franklohse/myzot-core/issues). Die Meldungen sind
öffentlich sichtbar. Verwenden Sie deshalb bitte erfundene Beispiele und keine
vertraulichen Unterlagen.

## English

MyZot is a plugin for [Zotero](https://www.zotero.org/) 11. It lets you
customize field labels and help text and choose which details a contribution
inherits from its main work. For example, a chapter can inherit the book's
title and publication date. These settings are stored in a file called a
profile. You can use a ready-made profile or write your own.

### What the plugin does on its own

On first installation, the built-in profile "Zotero Standard" is active. It
leaves your fields unchanged. You can already

- sort your items: books and articles by category and title, court
  decisions by court and date,
- look up Zotero's internal field names and see which details a citation
  style can use,
- get suggestions from your own library while typing in the Court and
  Reporter fields of case items.

### What a profile adds

MyZot becomes really useful with a profile. A profile can

- rename fields and item types and add short help text,
- hide empty fields in compact view that the profile does not use for an
  item type,
- link contributions to their main work so that you enter shared details
  only once,
- generate titles for court decisions.

A profile is a plain text file. See the
[profile format reference](docs/profile-format-reference.md). The step-by-step
guides are in German. **Export profile** in the MyZot settings gives you a
complete template with every item type for sources and its fields (notes and
attachments are not included). Fill in only what you want to change. In a
template from "Zotero Standard", anything left empty stays as Zotero shows
it. See
[Exporting a complete profile](docs/profile-format-reference.md#exporting-a-complete-profile).

### Jura profile for German legal citation

A ready-made profile for German legal citation is available separately. It is
not part of this repository. It provides German field names and help text for
court decisions, commentaries and contributions to edited volumes, and comes
with matching citation styles for Word. A commentary entry inherits the shared
details from the commentary it belongs to, and you can check your items for
missing details before you submit your work. The profile and its documentation
are in German; see
[Juristisch zitieren mit Zotero, MyZot und dem Jura-Profil](docs/juristisch-zitieren.md)
for the workflow and sample footnotes.

The Jura profile is currently being tested. If you would like to try it,
write to [myzot@web.de](mailto:myzot@web.de).

### Installation

MyZot requires Zotero 11. If you use an older version, choose **Help → Check
for Updates…** in Zotero. MyZot has been tested on Windows only; macOS should
work as well but is untested so far.

Download the `.xpi` file (for example `myzot-0.9.1.xpi`) from [GitHub
Releases](https://github.com/franklohse/myzot-core/releases). In Firefox,
right-click the file and choose **Save Link As…** To install it, open **Tools
→ Plugins** in Zotero. Click the gear button, choose **Install Plugin From
File…** and select the file. Restart Zotero if prompted. In **Settings →
MyZot**, use **Import profile** to open a separately supplied `.json` file, or
select an existing profile under **Available profiles**. Importing a profile
activates it immediately. If a saved profile already has the same ID, MyZot
asks before replacing it.

MyZot uses Zotero's interface language. Its interface is available in English
and German; English is used as the fallback for untranslated resources.
Profile names, labels and help text are supplied by each profile and are not
automatically translated.

### Please note

MyZot is still a beta release. I originally built the plugin for my own use.
It works reliably for me, but I can't guarantee it will work for you.

- Back up your Zotero data and the documents in which you cite with Zotero
  before you install MyZot. Depending on the profile, MyZot adds or changes
  details in your items permanently. For example, it generates titles for
  court decisions or copies details from the main work. Disabling the plugin
  does not undo such changes.
- MyZot is an aid. You remain responsible for checking your footnotes and
  bibliography.

### Reporting problems

Please report bugs via [GitHub
Issues](https://github.com/franklohse/myzot-core/issues). Reports are public,
so please use made-up examples and no confidential material.

## For developers

### Scope

This repository contains the core plugin for Zotero 11.
The [plugin manifest](addon/manifest.json) allows versions from `11.0`
through `11.*`.

- The built-in [Zotero Standard profile](addon/default.profile.json) does not
  define contribution types or generate titles for court decisions.
- Additional profiles are supplied separately.
- A guard script checks tracked files against an allowlist; review files before publishing.

### Main features

- Profile-based item type and field label overrides.
- **Tools → MyZot → Selected item details and how citation styles use them**
  (German: **Angaben zum ausgewählten Eintrag und ihre Verwendung beim Zitieren**)
  compares internal field names, native
  labels, profile overrides, and possible CSL variables for the selected item
  type and its creator roles. It also identifies possible CSL entries in the
  selected item's Extra field. `–` means no direct mapping, and `?` means the
  mapping could not be determined. Output depends on field values, Extra entry
  order and precedence, and the citation style.
- Right-click a main work to create a contribution of a type enabled by your
  profile. Use **Related** to navigate in either direction or see **Main work**
  in the contribution's Info pane.
- Right-click a single linked contribution to **Show main work**, even in a
  read-only library. In an editable library, you can also **Assign main work…**,
  **Assign a different main work…** or **Unlink from main work**. MyZot asks
  for confirmation before applying these commands. If a contribution has a
  single link to an available main work, MyZot restores the `parent-uri:` line
  in Extra if you edit or delete it by hand. This line, not Related, determines
  which work MyZot uses for synchronization and the bibliography according to
  the profile.
- When exactly one main work is linked and available, a lock icon next to a
  field label marks a read-only field in the contribution. Hover over the
  lock to see whether the value comes from the main work or is generated
  from its short title and the contribution's author. Creator rows remain
  editable.
- If your profile enables the option, MyZot asks whether the authors of a
  main work should be listed as editors when no editors are recorded. Check
  the title page before confirming. **Leave unchanged** or Esc keeps their
  roles and still creates the contribution.
- **Tools → MyZot → Reconcile contributions** (German: **Beiträge abgleichen**)
  checks the selected library for missing or conflicting links. If several
  main works are linked to one contribution, choose the right one here.
  If the link under **Related** is missing, MyZot proposes adding it even
  when all other details match. The suggestion is selected by default.
  You can deselect it before applying changes. Undoing the last changes
  removes links added in that run.
- With automatic case titles enabled, choose the **Decision Type** in the
  Info section of a court decision. Click an option to save its value in
  Extra. Click the selected option again to clear it. Profiles without
  options use a text field. Existing values that match no option remain
  visible as text.
- Database-backed autocomplete suggestions for the `court` and `reporter`
  fields of case items. Reporter suggestions combine values from
  `reporter` and `journalAbbreviation`; deleted items are excluded.

To inspect how fields can be used in citations, select an item in a library
tab and open **Tools → MyZot → Selected item details and how citation styles
use them**. The MyZot submenu is hidden in reader and note tabs.

### Development

This repo is maintained primarily for the author's own use; it also fulfills
the AGPL-3.0 requirement to make build/modification instructions available.
Contributions (bugfixes, Zotero compatibility updates) are welcome, but this
is not run as a community-driven project. See [DEV.md](DEV.md) for local
setup, available scripts, and the build/release workflow.

### Documentation

- [Overview of all guides](docs/README.md)
- [Bedienungsanleitung](docs/bedienungsanleitung.md) (German user guide)
- [Ein eigenes Profil erstellen](docs/eigenes-profil.md) (German guide to writing a profile)
- [Profile format reference](docs/profile-format-reference.md) (English)
- [Juristisch zitieren mit Zotero, MyZot und dem Jura-Profil](docs/juristisch-zitieren.md) (German, the separately supplied Jura profile)

### License

MyZot is licensed under [AGPL-3.0-or-later](LICENSE).

### Third-party licenses

MyZot is based on the [Zotero Plugin Template](https://github.com/windingwind/zotero-plugin-template)
(AGPL-3.0) and bundles [zotero-plugin-toolkit](https://github.com/windingwind/zotero-plugin-toolkit)
(MIT). The [third-party notices](addon/THIRD-PARTY-NOTICES.txt) include the
copyright and license texts. The XPI includes both `LICENSE` and
`THIRD-PARTY-NOTICES.txt` at its root.

Zotero is a registered trademark of the Corporation for Digital Scholarship. MyZot is an independent project and is not affiliated with or endorsed by the Corporation for Digital Scholarship.
