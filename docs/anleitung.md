# MyZot für Zotero 11: Bedienungsanleitung

Diese Anleitung gilt für MyZot ab Fassung 0.9.0 und Zotero 11 unter Windows. MyZot ist
noch eine Beta-Fassung. Auf dem Mac und mit LibreOffice wurde es bisher nicht
erprobt. Arbeiten Sie noch mit einer älteren Zotero-Fassung, wählen Sie in
Zotero **Hilfe → Auf Updates überprüfen** oder installieren Sie Zotero neu von
[zotero.org](https://www.zotero.org/download/).

## Was können Sie mit dem Standardprofil tun?

Sie brauchen nur die Installationsdatei mit der Endung `.xpi`. Das Profil
**Zotero Standard** ist bereits enthalten. Ein Zitierstil wird nicht mitgeliefert.

- Sie können Ihre Einträge nach Kategorie und Titel sortieren lassen.
- Sie können nachsehen, wie Zotero die Felder eines Eintrags intern nennt
  und welche Angaben ein Zitierstil verwenden kann.
- In den Feldern **Gericht** und **Entscheidungssammlung** schlägt MyZot beim
  Tippen passende Angaben aus derselben Bibliothek vor. Bei der
  Entscheidungssammlung berücksichtigt es auch Zeitschriftenabkürzungen.

Das Standardprofil benennt keine Felder um und blendet keine Felder aus.
Es ordnet Beiträge keinem Hauptwerk zu und erzeugt keine Titel für
Gerichtsentscheidungen. Wenn Sie nur die Sortierung oder die Übersicht der
Felder nutzen möchten, brauchen Sie kein eigenes Profil.

## Vor der Installation: Daten sichern

**Je nach Profil ändert MyZot Ihre Einträge dauerhaft.** Ein Profil kann zum
Beispiel Titel überschreiben oder Angaben aus einem Buch in mehrere Beiträge
übertragen. Ein Profilwechsel oder das Abschalten des Plugins macht solche
Änderungen nicht rückgängig.

1. Öffnen Sie in Zotero **Bearbeiten → Einstellungen → Erweitert**.
   Klicken Sie unter „Dateien und Ordner“ auf **Datenverzeichnis anzeigen**.
2. Schließen Sie Zotero. Kopieren Sie den gesamten angezeigten Ordner an einen
   sicheren Ort, etwa auf ein externes Laufwerk.
3. Sichern Sie auch die Dokumente, in denen Sie mit Zotero zitieren.

Wiederholen Sie die Sicherung regelmäßig. Die Synchronisierung ersetzt keine
Sicherung, denn sie überträgt auch unbeabsichtigte Änderungen auf andere Geräte.

## MyZot installieren

1. Öffnen Sie die Seite
   [github.com/franklohse/myzot-core/releases](https://github.com/franklohse/myzot-core/releases)
   und laden Sie unter „Assets“ die Datei herunter, die auf `.xpi` endet, zum
   Beispiel `myzot-0.9.1.xpi`. In Firefox
   klicken Sie mit der rechten Maustaste auf die Datei und wählen
   „Ziel speichern unter …“, sonst versucht Firefox, sie selbst zu installieren.
2. Öffnen Sie Zotero und wählen Sie **Werkzeuge → Plugins**.
3. Klicken Sie im englischsprachigen „Plugins Manager“ oben rechts auf das
   Zahnrad und dann auf **Install Plugin From File…**
4. Wählen Sie die heruntergeladene `.xpi`-Datei aus und bestätigen Sie die
   Installation.
5. Starten Sie Zotero neu. Prüfen Sie, ob unter **Werkzeuge** der Eintrag
   **MyZot** erscheint.

## Ansicht und Profil einstellen

Öffnen Sie **Bearbeiten → Einstellungen → MyZot**. Die drei Häkchen sind
anfangs gesetzt.

- **Nicht benötigte Felder ausblenden (Kompaktansicht)**: Bei einem Profil
  mit eigener Feldliste kann MyZot leere Felder ohne eigene Beschriftung
  ausblenden. Dafür muss bei der Eintragsart `"zoteroLayout": false` stehen
  oder die Angabe ganz fehlen. Bereits ausgefüllte Felder bleiben sichtbar.
  Mit dem Standardprofil sehen Sie beim Umschalten keinen Unterschied.
- **Beiträge unter ihrem Hauptwerk anzeigen**: Wenn Ihr Profil Beiträge
  vorsieht, zeigt MyZot sie unter dem zugeordneten Hauptwerk an. Dazu muss
  genau ein Hauptwerk zugeordnet sein und ebenfalls in der Liste stehen.
- **Erst nach Kategorie, dann nach Titel sortieren**: MyZot sortiert Bücher
  und Aufsätze jeweils nach Titel, Gerichtsentscheidungen nach Gericht und
  dann nach Datum, die neuesten zuerst. Möchten Sie wieder allein nach den
  Spalten in Zotero sortieren, entfernen Sie die Häkchen für Sortierung und
  Gruppierung.
- **Verfügbare Profile**: Wählen Sie das gewünschte Profil aus. MyZot wendet
  es sofort an.
- **Profil exportieren**: Speichern Sie das aktive Profil als `.json`-Datei.
  Die Datei enthält die Regeln des Profils, keine Sicherung Ihrer Bibliothek.
  Sie führt alle Eintragsarten für Quellen mit ihren Feldern auf; Notizen und
  Anhänge gehören nicht dazu. Was das Profil nicht festlegt, steht dort mit
  leerem Text. Beim Export aus „Zotero Standard“ bleibt so alles, wie Zotero
  es zeigt. Bei einem Profil mit eigener Reihenfolge bestimmt die Feldliste
  weiter Reihenfolge und Kompaktansicht. Die Datei eignet sich als Vorlage
  für ein eigenes Profil.
- **Profil importieren**: Wählen Sie eine `.json`-Datei aus. MyZot prüft das
  Profil und aktiviert es bei erfolgreichem Import. Gibt es schon ein Profil
  mit derselben Kennung, fragt MyZot vorher, ob es ersetzt werden soll.

## Das Menü „Werkzeuge → MyZot“

- **Angaben zum ausgewählten Eintrag und ihre Verwendung beim Zitieren**:
  Wählen Sie zuerst einen Eintrag aus, zum Beispiel ein Buch. Vergleichen Sie
  die Spalten **Interne Bezeichnung in Zotero**, **Zotero-Standard** und
  **MyZot-Profil**. Die Spalte **CSL** nennt mögliche Entsprechungen im
  Zitierstil. Das ist keine Vorschau auf das fertige Zitat.
- **Kompaktansicht umschalten**: Wechseln Sie zwischen beiden Ansichten.
  Sie können auch in die Eintragsliste klicken und **Strg+Alt+L** drücken.
- **Beiträge abgleichen**: Prüfen Sie die Beiträge der ausgewählten Bibliothek.
  Mit „Zotero Standard“ gibt es keine Beiträge zum Abgleichen.

Ein eigenes Profil kann zwei weitere Befehle anbieten und deren Namen
festlegen. Mit „Zotero Standard“ stehen diese Befehle nicht zur Verfügung.

- **Abschlussliste**: Haken Sie erledigte Aufgaben ab. Mit **Alle Häkchen
  entfernen** können Sie die Liste erneut verwenden.
- **Bibliotheksprüfung**: Prüfen Sie die ausgewählte Bibliothek zum Beispiel
  auf fehlende Angaben, gleiche Kurztitel oder mögliche Dubletten. Klicken Sie
  auf eine Fundstelle, um den Eintrag in Zotero auszuwählen. Die Prüfung
  selbst ändert die Einträge nicht.

## Ihr erstes eigenes Profil: „Titel“ als „Buchtitel“ anzeigen

In diesem Beispiel ändern Sie bei Büchern die Beschriftung eines Feldes,
nicht den gespeicherten Titel. Probieren Sie das Profil zunächst an einem
Testeintrag aus.

1. Wählen Sie unter **Bearbeiten → Einstellungen → MyZot → Verfügbare Profile**
   das Profil **Zotero Standard** aus. Klicken Sie auf **Profil exportieren**
   und speichern Sie die Datei, zum Beispiel unter dem vorgeschlagenen Namen
   `mein-profil.profile.json`. Gibt es schon ein Profil mit diesem Namen,
   schlägt MyZot einen Namen mit einer Nummer vor, etwa
   `mein-profil-2.profile.json`.
2. Öffnen Sie die Datei mit einem Texteditor, zum Beispiel dem Windows-Editor.
   Die Datei ist lang, denn sie enthält alle Eintragsarten für Quellen mit
   ihren Feldern. Suchen Sie mit **Strg+F** nach `"book": {`.
3. Darunter steht die Feldliste für Bücher. Die erste Zeile lautet:

   ```json
   { "key": "title", "label": "", "helpText": "" },
   ```

   Schreiben Sie Ihre Beschriftung und einen Hilfetext zwischen die leeren
   Anführungszeichen. Lassen Sie das Komma am Zeilenende stehen:

   ```json
   { "key": "title", "label": "Buchtitel", "helpText": "Tragen Sie den Titel so ein, wie er auf dem Titelblatt steht." },
   ```

4. Speichern Sie die Datei (**Strg+S**). Falls Sie unter einem neuen Namen
   speichern, achten Sie auf die Endung `.json`, nicht `.txt`. Klicken Sie in
   den MyZot-Einstellungen auf **Profil importieren** und wählen Sie die
   Datei aus. Sie erscheint als eigenes Profil **Mein Profil**,
   gegebenenfalls mit einer Nummer, etwa **Mein Profil 2**.
5. Wechseln Sie zurück in Ihre Bibliothek und wählen Sie einen Eintrag vom
   Typ **Buch** aus. Unter **Info**
   sollte jetzt **Buchtitel** stehen. Wählen Sie zum Vergleich unter
   **Verfügbare Profile** wieder **Zotero Standard**.

Weil die Datei aus „Zotero Standard“ stammt, bleiben alle anderen Felder so,
wie Zotero sie zeigt: Leerer Text bedeutet „nicht festgelegt“. Über den Feldern steht `"zoteroLayout": true`. Damit
ändern Sie nur Beschriftungen und Hilfetexte; Reihenfolge und Kompaktansicht
bleiben wie in Zotero. Wann Sie den Schalter auf `false` setzen, erklärt der
Abschnitt
[Reihenfolge und Kompaktansicht: der Schalter zoteroLayout](profil-anleitung.md#3-reihenfolge-und-kompaktansicht-der-schalter-zoterolayout).

Mit `profileName` bestimmen Sie den angezeigten Namen, mit `profileId` die
eindeutige Kennung. **Gibt es schon ein Profil mit derselben Kennung, fragt
MyZot beim Import, ob es ersetzt werden soll.** Exportieren Sie es vorher,
wenn Sie die bisherige Fassung behalten möchten. Für ein weiteres Profil vergeben Sie eine neue Kennung.

Die internen Namen wie `title` stehen in der exportierten Datei. Welches
Feld in Zotero dazugehört, zeigt die Übersicht unter **Werkzeuge → MyZot**.
Weitere Beispiele enthält die
[Anleitung zum Anpassen von Profilen](profil-anleitung.md). Alle Einzelheiten
finden Sie in der [englischen Beschreibung des Profilformats](profile-format-v1.md).

## Beiträge und Hauptwerke mit einem passenden Profil

Ein Kapitel kann ein Beitrag sein, das Buch dazu das Hauptwerk. Weder
„Zotero Standard“ noch das Beispiel „Mein Profil“ legt diese Beziehung fest.
Wenn Ihr Profil sie vorsieht, gehen Sie so vor:

1. Klicken Sie mit der rechten Maustaste auf das Hauptwerk und wählen Sie die
   gewünschte Art des Beitrags. Existiert der Beitrag bereits, klicken Sie
   stattdessen mit der rechten Maustaste auf den Beitrag und wählen Sie
   **Hauptwerk zuordnen …**.
2. Prüfen Sie vor dem Bestätigen, ob Sie das richtige Hauptwerk gewählt haben.
   MyZot kann vorhandene Angaben im Beitrag durch Angaben aus dem Hauptwerk
   ersetzen. Änderungen am Hauptwerk können später auch andere zugeordnete
   Beiträge betreffen.
3. Über **Hauptwerk anzeigen** gelangen Sie vom Beitrag zum Hauptwerk.
   Ein Schloss neben einem Feld zeigt an, dass Sie diese Angabe im Beitrag
   nicht direkt ändern können.

Für eine Korrektur wählen Sie am Beitrag **Anderes Hauptwerk zuordnen …**
oder **Zuordnung zum Hauptwerk lösen**. Beim Lösen bleiben die übernommenen
Feldinhalte erhalten. Bearbeiten Sie die Zeile `parent-uri:` im Feld **Extra**
nicht von Hand. Sie bestimmt die Zuordnung, nicht die Verknüpfung unter
**Zugehörig**.

Über **Werkzeuge → MyZot → Beiträge abgleichen** prüfen Sie die gesamte
ausgewählte Bibliothek, nicht nur eine Sammlung. Prüfen Sie die Vorschläge
und entfernen Sie unerwünschte Häkchen. Erst mit **Ausgewählte Änderungen
übernehmen** speichern Sie die ausgewählten Änderungen.

**Letzte Änderungen rückgängig machen** bezieht sich nur auf den letzten
Abgleich, nicht auf Befehle nach einem Rechtsklick. Inzwischen geänderte
Angaben stellt MyZot nicht auf den alten Stand zurück. Beim Abgleich neu
angelegte Hauptwerke kann MyZot in den Papierkorb verschieben.

## MyZot abschalten oder entfernen

Öffnen Sie **Werkzeuge → Plugins**. Schalten Sie MyZot dort aus oder wählen Sie
im Menü des Plugins **Remove**, um es zu entfernen. Bereits gespeicherte
Änderungen an Ihren Einträgen bleiben erhalten.

## Fehler melden

Melden Sie Fehler über die [GitHub-Issues von MyZot](https://github.com/franklohse/myzot-core/issues).
Nennen Sie die Versionen von Zotero, MyZot und Windows und das verwendete
Profil. Beschreiben Sie, was Sie getan haben, was Sie erwartet haben und
was stattdessen passiert ist.

Verwenden Sie erfundene Beispiele. Veröffentlichen Sie keine vertraulichen
Daten, Bibliotheken oder ungeprüften Bildschirmfotos.
