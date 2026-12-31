# Ein eigenes Profil erstellen (ohne Programmierkenntnisse)

Ein Profil legt fest, wie Zotero mit MyZot aussieht und sich verhält: wie
Felder und Eintragsarten heißen, welche Hilfetexte erscheinen, welche Felder
die Kompaktansicht zeigt und welche Einträge als Beiträge zu einem Hauptwerk
gehören. So passen Sie Zotero an Ihr Fach an.

Ein Profil ist eine Textdatei mit der Endung `.json`. Sie brauchen keine
Programmierkenntnisse, nur einen Texteditor wie den Windows-Editor oder
Notepad++ und etwas Sorgfalt bei Kommas und Anführungszeichen. Drei Regeln
genügen:

- Namen und Texte stehen in geraden Anführungszeichen (`"`).
- In Ihren eigenen Texten verwenden Sie keine geraden Anführungszeichen. Die
  deutschen („ “) sind erlaubt.
- Zwischen zwei Angaben steht ein Komma, nach der letzten keines.

Wie Fußnoten und Literaturverzeichnis gesetzt werden, bestimmt der
Zitierstil, nicht das Profil. Das Profil sorgt dafür, dass die Angaben, die der
Stil braucht, in den richtigen Feldern stehen.

Wie Sie MyZot installieren und bedienen, steht in der
[Bedienungsanleitung](bedienungsanleitung.md). Jede Einstellung im Einzelnen
beschreibt die englische [Profile format reference](profile-format-reference.md).

## Inhalt

- [Vorlage exportieren](#vorlage-exportieren)
- [Erste Übung: „Titel“ als „Buchtitel“ anzeigen](#erste-übung-titel-als-buchtitel-anzeigen)
- [Aufbau der Datei](#aufbau-der-datei)
- [Reihenfolge und Kompaktansicht: der Schalter zoteroLayout](#reihenfolge-und-kompaktansicht-der-schalter-zoterolayout)
- [Rollen von Personen umbenennen](#rollen-von-personen-umbenennen)
- [Das Menü „Neuer Eintrag“ ordnen](#das-menü-neuer-eintrag-ordnen)
- [Beiträge und Hauptwerke einrichten](#beiträge-und-hauptwerke-einrichten)
- [Titel für Gerichtsentscheidungen bilden](#titel-für-gerichtsentscheidungen-bilden)
- [Abhakliste und Prüfung der Bibliothek einrichten](#abhakliste-und-prüfung-der-bibliothek-einrichten)
- [Wenn etwas nicht klappt](#wenn-etwas-nicht-klappt)

## Vorlage exportieren

Beginnen Sie nicht mit einer leeren Datei, sondern mit einer Vorlage:

1. Öffnen Sie **Bearbeiten → Einstellungen → MyZot** und wählen Sie unter
   **Verfügbare Profile** das Profil **Zotero Standard**.
2. Klicken Sie auf **Profil exportieren** und speichern Sie die Datei unter
   dem vorgeschlagenen Namen `mein-profil.profile.json`.

Die Datei führt alle Eintragsarten für Quellen mit ihren Feldern auf; Notizen
und Anhänge gehören nicht dazu. Bei allen Bezeichnungen und Hilfetexten steht
leerer Text (`""`). Das bedeutet „nicht festgelegt“: Es bleibt, wie Zotero es
zeigt. Sie füllen nur aus, was Sie ändern möchten.

Die Vorlage trägt die Kennung `mein-profil` und den Namen „Mein Profil“. Ist
eines von beiden schon vergeben, hängt MyZot eine Zahl an, zum Beispiel
`mein-profil-2` und „Mein Profil 2“. Nach dem Import erscheint die Datei
deshalb als eigenes Profil neben „Zotero Standard“.

## Erste Übung: „Titel“ als „Buchtitel“ anzeigen

In dieser Übung ändern Sie bei Büchern die Beschriftung eines Feldes, nicht
den gespeicherten Titel.

1. Öffnen Sie die exportierte Datei mit einem Texteditor. Sie ist lang.
   Suchen Sie mit **Strg+F** nach `"book": {`.
2. Darunter steht die Feldliste für Bücher. Suchen Sie dort diese Zeile:

   ```json
   { "key": "title", "label": "", "helpText": "" },
   ```

3. Schreiben Sie Ihre Beschriftung und einen Hilfetext zwischen die leeren
   Anführungszeichen. Lassen Sie das Komma am Zeilenende stehen:

   ```json
   { "key": "title", "label": "Buchtitel", "helpText": "Tragen Sie den Titel so ein, wie er auf dem Titelblatt steht." },
   ```

4. Speichern Sie die Datei (**Strg+S**). Achten Sie darauf, dass sie weiter
   auf `.json` endet, nicht auf `.txt`.
5. Klicken Sie in den MyZot-Einstellungen auf **Profil importieren** und
   wählen Sie die Datei aus. MyZot aktiviert das Profil sofort.
6. Wählen Sie in Ihrer Bibliothek ein Buch aus. Unter **Info** steht jetzt
   **Buchtitel**. Zeigen Sie mit der Maus auf die Bezeichnung, erscheint Ihr
   Hilfetext. Zum Vergleich wählen Sie unter **Verfügbare Profile** wieder
   **Zotero Standard**.

Wenn Sie die Datei später weiter ändern und erneut importieren, fragt MyZot,
ob das gespeicherte Profil mit derselben Kennung ersetzt werden soll.

## Aufbau der Datei

Ein kleines Profil sieht so aus:

```json
{
  "profileVersion": 1,
  "profileId": "mein-profil",
  "profileName": "Mein Profil",
  "itemTypes": {
    "book": {
      "itemTypeLabel": "Monographie",
      "itemTypeHelpText": "Für vollständige Bücher.",
      "zoteroLayout": true,
      "fields": [
        { "key": "title", "label": "Buchtitel", "helpText": "" },
        { "key": "date", "label": "Erscheinungsjahr", "helpText": "" }
      ]
    }
  }
}
```

| Angabe             | Wirkung                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------- |
| `profileId`        | Kennung des Profils. Erlaubt sind die Buchstaben A–Z und a–z, Ziffern, `-` und `_`.                         |
| `profileName`      | Name unter **Verfügbare Profile**.                                                                          |
| `itemTypes`        | Die Eintragsarten. `book` ist das Buch, `journalArticle` der Zeitschriftenartikel, `case` die Entscheidung. |
| `itemTypeLabel`    | Bezeichnung der Eintragsart, zum Beispiel beim Anlegen eines Eintrags.                                      |
| `itemTypeHelpText` | Hilfetext zur Eintragsart.                                                                                  |
| `zoteroLayout`     | Legt fest, ob die Feldliste auch Reihenfolge und Kompaktansicht bestimmt, siehe nächster Abschnitt.         |
| `fields`           | Die Feldliste der Eintragsart.                                                                              |
| `key`              | Interner Name des Feldes in Zotero. Ändern Sie ihn nicht.                                                   |
| `label`            | Bezeichnung des Feldes.                                                                                     |
| `helpText`         | Hilfetext, der erscheint, wenn Sie mit der Maus auf die Bezeichnung zeigen.                                 |

Die internen Namen stehen in der exportierten Vorlage. Welches Feld in Zotero
dazugehört und unter welcher Angabe ein Zitierstil es verwenden kann, zeigt
**Werkzeuge → MyZot → Angaben zum ausgewählten Eintrag und ihre Verwendung
beim Zitieren**.

## Reihenfolge und Kompaktansicht: der Schalter zoteroLayout

Bei jeder Eintragsart steht in der Vorlage über der Feldliste der Schalter
`zoteroLayout`. Er legt fest, wie viel die Feldliste bewirkt:

| Was die Feldliste bewirkt                         | `true`                         | `false` |
| ------------------------------------------------- | ------------------------------ | ------- |
| Bezeichnungen (`label`)                           | ja                             | ja      |
| Hilfetexte (`helpText`)                           | ja                             | ja      |
| Reihenfolge der Felder wie in der Liste           | nein, Reihenfolge von Zotero   | ja      |
| Leere Felder in der Kompaktansicht ausblenden     | nein, Zotero zeigt alle Felder | ja      |
| Personen unterhalb der Felder (falls eingestellt) | nein, Personen nach dem Titel  | ja      |

In der Vorlage aus „Zotero Standard“ steht überall `true`. Wenn Sie nur
einzelne Felder umbenennen wollen, lassen Sie es dabei. Soll Ihre Liste auch
Reihenfolge und Kompaktansicht bestimmen, setzen Sie `false`. Fehlt der
Schalter, gilt `false`.

Mit `false` gilt:

- Die Felder erscheinen in der Reihenfolge Ihrer Liste.
- In der Kompaktansicht blendet MyZot leere Felder aus, denen Sie keine
  Bezeichnung (`label`) gegeben haben. Geben Sie also jedem Feld, das immer
  zu sehen sein soll, eine Bezeichnung. Ausgefüllte Felder bleiben immer
  sichtbar.

**Beispiel:** Bei Büchern soll das Erscheinungsjahr direkt nach dem Titel
stehen, und von den leeren Feldern soll die Kompaktansicht nur diese beiden
zeigen. Sie setzen
den Schalter auf `false`, verschieben die Zeile mit `date` unter die Zeile mit
`title` und geben beiden eine Bezeichnung. Die übrigen Zeilen bleiben, wie sie
sind; die Auslassung ist hier mit `…` markiert.

```json
"book": {
  "itemTypeLabel": "",
  "itemTypeHelpText": "",
  "zoteroLayout": false,
  "fields": [
    { "key": "title", "label": "Buchtitel", "helpText": "" },
    { "key": "date", "label": "Erscheinungsjahr", "helpText": "" },
    …
```

Prüfen Sie das Ergebnis an einem Testeintrag. Die Kompaktansicht schalten Sie
unter **Werkzeuge → MyZot** oder mit **Strg+Alt+L** ein und aus.

Sollen die Personen nicht nach dem Titel, sondern unter den Feldern stehen,
ergänzen Sie bei der Eintragsart
`"creatorRows": { "position": "afterFields" }`. Auch das wirkt nur mit
`"zoteroLayout": false` und wenn mindestens ein Feld der Liste eine
Bezeichnung hat. Die Personen stehen dann nach dem letzten Feld der
Kompaktansicht.

## Rollen von Personen umbenennen

Mit `creators` auf der obersten Ebene der Datei, also neben `profileName`
und außerhalb von `itemTypes`, benennen Sie Rollen für alle
Eintragsarten um:

```json
"creators": {
  "roleTypeTooltip": "Klicken, um die Rolle zu wechseln",
  "types": [{ "key": "author", "label": "Verfasser" }]
}
```

`key` ist der interne Name der Rolle in Zotero, etwa `author` oder `editor`.
`roleTypeTooltip` ist der Hilfetext, der erscheint, wenn Sie mit der Maus auf
die Rolle zeigen.

Soll eine Rolle nur bei einer Eintragsart anders heißen, schreiben Sie dort
zum Beispiel
`"creatorTypesAvailable": [{ "key": "author", "label": "Bearbeiter" }]`.
Diese Angabe geht der allgemeinen vor. Sie ändert nur die Bezeichnung, nicht
die Auswahl der Rollen.

## Das Menü „Neuer Eintrag“ ordnen

Mit `"newItemMenuTypes": ["book", "journalArticle", "case"]` auf der obersten
Ebene legen Sie fest, welche Eintragsarten im Menü **Neuer Eintrag** immer
oben stehen. Freie Plätze füllt Zotero mit den zuletzt benutzten Arten auf.

Eintragsarten, die Ihr Profil als Beiträge einrichtet, erscheinen in diesem
Menü nicht. Sie werden mit einem Rechtsklick auf das Hauptwerk angelegt.

## Beiträge und Hauptwerke einrichten

Mit `parentUri` legen Sie fest, dass eine Eintragsart als Beitrag zu einer
anderen gehört, zum Beispiel der Buchteil zum Buch. MyZot bietet dann am
Hauptwerk einen Befehl zum Anlegen des Beitrags an, überträgt die
festgelegten Angaben und sperrt sie im Beitrag gegen versehentliche
Änderungen. Wie Sie damit arbeiten, steht in der
[Bedienungsanleitung](bedienungsanleitung.md#mit-beiträgen-und-hauptwerken-arbeiten).

Ein vollständiges kleines Profil mit einer solchen Beziehung:

```json
{
  "profileVersion": 1,
  "profileId": "beispiel-beitraege",
  "profileName": "Beispiel mit Beiträgen",
  "itemTypes": {
    "bookSection": { "itemTypeLabel": "Buchbeitrag" }
  },
  "parentUri": {
    "relations": [
      {
        "childType": "bookSection",
        "parentType": "book",
        "menuExample": "Kapitel",
        "lockedFields": [
          { "parentField": "title", "childField": "bookTitle" },
          { "parentField": "date", "childField": "date" },
          { "parentField": "place", "childField": "place", "required": false }
        ],
        "creatorSeedMode": "authors-editors-to-editors",
        "askParentAuthorsAsEditors": true,
        "bibliographyBehavior": "no-parent-injection"
      }
    ]
  }
}
```

Mit diesem Profil steht im Rechtsklick-Menü eines Buchs der Befehl
**Buchbeitrag erstellen (Kapitel)**.

| Angabe                      | Wirkung                                                                                                                                                                                                                                               |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `childType`                 | Eintragsart des Beitrags. Legen Sie je Eintragsart nur eine Beziehung an.                                                                                                                                                                             |
| `parentType`                | Eintragsart des Hauptwerks.                                                                                                                                                                                                                           |
| `menuExample`               | Zusatz in Klammern hinter dem Befehl. Der Befehl selbst lautet „… erstellen“ mit der Bezeichnung der Eintragsart (`itemTypeLabel`).                                                                                                                   |
| `lockedFields`              | Welche Angabe des Hauptwerks (`parentField`) in welches Feld des Beitrags (`childField`) übernommen und dort gesperrt wird.                                                                                                                           |
| `required`                  | Fehlt die Angabe im Hauptwerk, fragt MyZot beim Anlegen des Beitrags danach und speichert sie im Hauptwerk. Mit `"required": false` darf sie leer bleiben.                                                                                            |
| `creatorSeedMode`           | `authors-editors-to-editors`: Der neue Beitrag übernimmt Autoren und Herausgeber des Hauptwerks als Herausgeber. `none`: Er übernimmt keine Personen.                                                                                                 |
| `askParentAuthorsAsEditors` | `true`: Hat das Hauptwerk Autoren, aber keine Herausgeber, fragt MyZot beim Anlegen, ob die Autoren als Herausgeber eingetragen werden sollen, je Hauptwerk nur einmal bis zum Neustart von Zotero.                                                   |
| `bibliographyBehavior`      | `add-parent-uncited`: Zitieren Sie in Word einen Beitrag, nimmt MyZot sein Hauptwerk zusätzlich in das Literaturverzeichnis auf, auch wenn Sie es selbst nicht zitiert haben. `no-parent-injection`: Das Hauptwerk wird nicht zusätzlich aufgenommen. |

Bei Buchteilen (`bookSection`) können Sie in die Felder `bookTitle`,
`shortTitle`, `date`, `edition` und `place` übernehmen.

Zwei weitere Angaben brauchen Sie seltener:

- `"deriveChildTitleFromParentShortTitle": true` bildet den Titel des
  Beitrags aus den Nachnamen der Personen im Beitrag und dem Kurztitel des
  Hauptwerks, zum Beispiel „Meier/Schulze in Handbuch“. Das eignet sich für
  Beiträge ohne eigenen Titel. Das Hauptwerk braucht dazu einen Kurztitel;
  ein vorhandener Titel des Beitrags wird überschrieben.
- `autoMatchParentTitleField` nennt das Feld des Beitrags, in dem der Titel
  des Hauptwerks steht. **Beiträge abgleichen** sucht damit nach einem
  passenden Hauptwerk für Beiträge, denen noch keines zugeordnet ist.

Ob im Literaturverzeichnis der Beitrag selbst erscheint, entscheidet der
Zitierstil, nicht das Profil.

## Titel für Gerichtsentscheidungen bilden

Mit `"caseTitleAutoFill": true` auf der obersten Ebene bildet MyZot den Titel
einer Gerichtsentscheidung aus Gericht, Entscheidungsart, Datum und
Kurztitel, zum Beispiel „BVerwG Urt. v. 21.3.2017 – Kurztitel“. Leere Teile
entfallen. **Ein vorhandener Titel wird dabei überschrieben**, sobald Sie den
Eintrag ändern und Gericht, Datum oder Kurztitel ausgefüllt ist.

Unter **Info** erscheint dann die Zeile **Entscheidungsart**. Mit
`caseDecisionTypes` geben Sie eine Auswahl vor:

```json
"caseTitleAutoFill": true,
"caseDecisionTypes": [
  { "value": "Urt.", "label": "Urteil" },
  { "value": "Beschl.", "label": "Beschluss" }
]
```

`label` steht auf dem Knopf, `value` ist die gespeicherte Angabe. Lassen Sie
`label` weg, steht auf dem Knopf der gespeicherte Wert. Ohne
`caseDecisionTypes` zeigt MyZot ein Textfeld.

Soll MyZot bei Entscheidungen auf Namen ohne Vornamen hinweisen und sollen
die Personen unter den Feldern stehen, ergänzen Sie bei der Eintragsart
`case` die folgende Zeile. Für die Position der Personen setzen Sie dort
außerdem `zoteroLayout` auf `false` und geben den Feldern, die Sie
brauchen, eine Bezeichnung.

```json
"creatorRows": { "position": "afterFields", "warnNameWithoutFirstName": true }
```

## Abhakliste und Prüfung der Bibliothek einrichten

Ein Profil kann unter **Werkzeuge → MyZot** zwei weitere Befehle anbieten.
Beide ändern weder Einträge noch Dokumente. Die Angaben dazu stehen auf der
obersten Ebene der Datei.

```json
"completionChecklist": {
  "menuLabel": "Arbeit abschließen …",
  "title": "Vor der Abgabe",
  "intro": "Haken Sie jeden Schritt ab, sobald Sie ihn erledigt haben.",
  "steps": [
    { "title": "Kopie speichern", "text": "Bewahren Sie das Original auf." }
  ]
},
"libraryCheck": {
  "menuLabel": "Einträge prüfen …",
  "uniqueShortTitles": true,
  "checkParents": true,
  "types": {
    "book": { "required": ["title", "date"], "duplicateBy": ["ISBN"] },
    "journalArticle": { "pageRange": true },
    "webpage": { "anyOf": [["DOI"], ["url", "accessDate"]] }
  }
}
```

`completionChecklist` ist die Abhakliste. `menuLabel` ist der Name des
Befehls, `title` und `intro` stehen über der Liste, jeder Schritt hat einen
`title` und einen `text`. MyZot merkt sich die Häkchen je Profil auf diesem
Rechner, nicht je Dokument.

`libraryCheck` ist die Prüfung der ausgewählten Bibliothek:

| Angabe              | Die Prüfung meldet                                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uniqueShortTitles` | Einträge mit demselben Kurztitel, aber unterschiedlichem Titel. Beiträge bleiben außer Betracht.                                                    |
| `checkParents`      | Beiträge, denen kein, mehr als ein oder ein unpassendes Hauptwerk zugeordnet ist.                                                                   |
| `required`          | jedes der genannten Felder, das leer ist.                                                                                                           |
| `anyOf`             | Einträge, bei denen keine der genannten Gruppen vollständig ausgefüllt ist. Im Beispiel: weder `DOI` noch `url` zusammen mit `accessDate`.          |
| `duplicateBy`       | möglicherweise doppelt erfasste Einträge: gleiche Art und gleiche Angaben in allen genannten Feldern. Groß- und Kleinschreibung spielt keine Rolle. |
| `pageRange`         | Einträge, deren Seitenangabe nicht aus Anfangs- und Endseite besteht.                                                                               |
| `checkNames`        | Personen ohne Vornamen.                                                                                                                             |

Die Felder nennen Sie mit ihren internen Namen. Mit dem besonderen Namen
`genre` prüfen Sie die Entscheidungsart.

## Wenn etwas nicht klappt

- **Der Import scheitert.** Meist fehlt ein Komma oder ein Anführungszeichen.
  Editoren wie Notepad++ oder Visual Studio Code zeigen die fehlerhafte
  Stelle. Der Import scheitert auch, wenn derselbe `key` in einer Feldliste
  zweimal vorkommt oder wenn die Abhakliste oder die Prüfung unvollständig
  beschrieben ist.
- **MyZot meldet „Profil importiert (mit Warnungen)“.** Das Profil ist aktiv.
  Die Meldung nennt bis zu acht Stellen, an denen MyZot eine Angabe
  übersprungen oder durch den Standardwert ersetzt hat.
- **Die Reihenfolge ändert sich nicht, oder leere Felder bleiben in der
  Kompaktansicht stehen.** Dann steht bei dieser Eintragsart meist noch
  `"zoteroLayout": true`. Prüfen Sie auch, ob die Kompaktansicht
  eingeschaltet ist.
- **Ihr Profil hat nach dem Import eine andere Kennung.** Die Kennung
  `default` ist dem Profil „Zotero Standard“ vorbehalten. Ein importiertes
  Profil mit dieser Kennung erhält die Kennung `default-custom`. Sein Name
  bleibt.
- **Sie möchten zu einer früheren Fassung zurück.** Exportieren Sie Ihr
  Profil, bevor Sie eine geänderte Datei mit derselben Kennung importieren.
  Der Import ersetzt nach Ihrer Bestätigung das gespeicherte Profil.

Probieren Sie ein neues Profil zuerst an Testeinträgen aus und sichern Sie
vorher Ihre Zotero-Daten. Je nach Profil ändert MyZot Einträge dauerhaft, zum
Beispiel die Titel von Gerichtsentscheidungen und die Angaben in Beiträgen.
