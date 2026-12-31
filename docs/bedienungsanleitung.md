# MyZot für Zotero 11: Bedienungsanleitung

Diese Anleitung beschreibt, wie Sie MyZot installieren, einstellen und
bedienen. Sie gilt für Zotero 11 unter Windows. Auf dem Mac sollte MyZot
ebenso laufen, ist dort aber noch nicht erprobt; die Einstellungen finden Sie
dort unter **Zotero → Einstellungen** statt unter
**Bearbeiten → Einstellungen**.

Wenn Sie das Jura-Profil verwenden, lesen Sie zuerst
[Juristisch zitieren mit Zotero, MyZot und dem Jura-Profil](juristisch-zitieren.md).
Wenn Sie ein eigenes Profil schreiben möchten, geht es nach der Installation
mit [Ein eigenes Profil erstellen](eigenes-profil.md) weiter.

## Inhalt

- [Was MyZot ohne weiteres Profil kann](#was-myzot-ohne-weiteres-profil-kann)
- [Vor der Installation: Daten sichern](#vor-der-installation-daten-sichern)
- [MyZot installieren](#myzot-installieren)
- [Profil auswählen oder importieren](#profil-auswählen-oder-importieren)
- [Zitierstil hinzufügen](#zitierstil-hinzufügen)
- [Ansicht einstellen](#ansicht-einstellen)
- [Das Menü „Werkzeuge → MyZot“](#das-menü-werkzeuge--myzot)
- [Mit Beiträgen und Hauptwerken arbeiten](#mit-beiträgen-und-hauptwerken-arbeiten)
- [Gerichtsentscheidungen: die Entscheidungsart](#gerichtsentscheidungen-die-entscheidungsart)
- [MyZot aktualisieren](#myzot-aktualisieren)
- [MyZot abschalten oder entfernen](#myzot-abschalten-oder-entfernen)
- [Fehler melden](#fehler-melden)

## Was MyZot ohne weiteres Profil kann

Nach der Installation ist das Profil **Zotero Standard** aktiv. Es benennt
keine Felder um und blendet keine aus. Sie können damit bereits

- Ihre Einträge sortieren lassen: Bücher und Aufsätze nach Kategorie und
  Titel, Gerichtsentscheidungen nach Gericht und Datum,
- nachsehen, wie Zotero die Felder eines Eintrags intern nennt und welche
  Angaben ein Zitierstil verwenden kann,
- sich in den Feldern **Gericht** und **Entscheidungssammlung** beim Tippen
  passende Angaben aus derselben Bibliothek vorschlagen lassen.

Alles Weitere bringt ein Profil mit: eigene Feldbezeichnungen und Hilfetexte,
eine Kompaktansicht, Beiträge mit Hauptwerk und automatisch gebildete Titel
für Gerichtsentscheidungen.

## Vor der Installation: Daten sichern

**Je nach Profil ändert MyZot Ihre Einträge dauerhaft.** Ein Profil kann zum
Beispiel Titel von Gerichtsentscheidungen bilden oder Angaben aus einem Buch
in seine Beiträge übertragen. Ein Profilwechsel oder das Abschalten des
Plugins macht solche Änderungen nicht rückgängig.

1. Öffnen Sie in Zotero **Bearbeiten → Einstellungen → Erweitert**.
   Klicken Sie unter „Dateien und Ordner“ auf **Datenverzeichnis anzeigen**.
2. Schließen Sie Zotero. Kopieren Sie den gesamten angezeigten Ordner an einen
   sicheren Ort, etwa auf ein externes Laufwerk.
3. Sichern Sie auch die Dokumente, in denen Sie mit Zotero zitieren.

Wiederholen Sie die Sicherung regelmäßig. Die Synchronisierung von Zotero
ersetzt keine Sicherung, denn sie überträgt auch versehentliche Änderungen
auf andere Geräte.

## MyZot installieren

Sie brauchen Zotero 11. Arbeiten Sie mit einer älteren Fassung, wählen Sie in
Zotero **Hilfe → Auf Updates überprüfen** oder installieren Sie Zotero neu von
[zotero.org](https://www.zotero.org/download/).

1. Öffnen Sie die
   [Downloadseite von MyZot](https://github.com/franklohse/myzot-core/releases).
   Wählen Sie die neueste Fassung mit einer Versionsnummer, zum Beispiel
   „v0.9.1“. Laden Sie dort unter „Assets“ die Datei herunter, die auf
   `.xpi` endet, zum Beispiel `myzot-0.9.1.xpi`. In Firefox
   klicken Sie mit der rechten Maustaste auf die Datei und wählen
   „Ziel speichern unter …“, sonst versucht Firefox, sie selbst zu
   installieren.
2. Öffnen Sie in Zotero **Werkzeuge → Plugins**. Das Fenster heißt
   „Plugins Manager“ und ist auf Englisch.
3. Klicken Sie oben rechts auf das Zahnrad und dann auf
   **Install Plugin From File…**
4. Wählen Sie die heruntergeladene `.xpi`-Datei aus.
5. Starten Sie Zotero neu. Unter **Werkzeuge** steht jetzt der Eintrag
   **MyZot**. Er ist nur zu sehen, solange Sie Ihre Bibliothek vor sich
   haben, nicht in einem geöffneten PDF oder einer Notiz.

## Profil auswählen oder importieren

Öffnen Sie **Bearbeiten → Einstellungen → MyZot**.

- **Verfügbare Profile**: Wählen Sie das gewünschte Profil aus. MyZot wendet
  es sofort an.
- **Profil importieren**: Wählen Sie eine Profildatei mit der Endung `.json`
  aus. MyZot prüft sie und aktiviert das Profil sofort. Gibt es schon ein
  gespeichertes Profil mit derselben Kennung, fragt MyZot vorher, ob es
  ersetzt werden soll. **Abbrechen** lässt alles unverändert. Sieht das neue
  Profil Beiträge vor und findet MyZot in Ihrer persönlichen Bibliothek
  Beiträge ohne Hauptwerk, weist es Sie einmal darauf hin. **Jetzt ansehen**
  öffnet die Vorschläge, **Später** überspringt sie. MyZot ändert von sich
  aus nichts.
- **Profil exportieren**: Speichert das aktive Profil als `.json`-Datei. Die
  Datei enthält die Einstellungen des Profils, nicht Ihre Bibliothek. Sie
  eignet sich als Sicherung eines angepassten Profils und als Vorlage für
  ein eigenes, siehe [Ein eigenes Profil erstellen](eigenes-profil.md).

## Zitierstil hinzufügen

MyZot liefert keinen Zitierstil mit. Wie Fußnoten und Literaturverzeichnis
gesetzt werden, bestimmt der Zitierstil, den Sie in Zotero und Word
auswählen. Das Profil sorgt dafür, dass die Angaben, die der Stil braucht, in
den richtigen Feldern stehen. Zitierstile sind Dateien
mit der Endung `.csl`. Haben Sie zu Ihrem Profil einen Stil erhalten, fügen
Sie ihn so hinzu:

1. Öffnen Sie **Bearbeiten → Einstellungen → Zitieren**.
2. Klicken Sie unter „Zitierstile verwalten“ auf das Pluszeichen
   („Stil aus Datei hinzufügen“) und wählen Sie die `.csl`-Datei aus.
3. Öffnen Sie Ihr Dokument in Word. Klicken Sie im Reiter **Zotero** auf
   **Document Preferences** und wählen Sie den Stil aus.

## Ansicht einstellen

Unter **Bearbeiten → Einstellungen → MyZot** finden Sie drei Häkchen. Anfangs
sind alle gesetzt.

- **Nicht benötigte Felder ausblenden (Kompaktansicht)**: MyZot zeigt bei
  einem Eintrag nur die Felder, die das Profil für diese Eintragsart
  vorsieht, und alle Felder, in denen schon etwas steht. Mit „Zotero
  Standard“ sehen Sie beim Umschalten keinen Unterschied.
- **Beiträge unter ihrem Hauptwerk anzeigen**: Sieht Ihr Profil Beiträge vor,
  stehen sie in der Eintragsliste unter ihrem Hauptwerk. Dazu muss genau ein
  Hauptwerk zugeordnet sein und ebenfalls in der Liste stehen.
- **Erst nach Kategorie, dann nach Titel sortieren**: MyZot sortiert Bücher
  und Aufsätze jeweils nach Titel, Gerichtsentscheidungen nach Gericht und
  dann nach Datum, die neuesten zuerst. Möchten Sie wieder allein nach den
  Spalten von Zotero sortieren, entfernen Sie die Häkchen für Sortierung und
  Gruppierung.

## Das Menü „Werkzeuge → MyZot“

- **Beiträge abgleichen**: Prüft die Beiträge der ausgewählten Bibliothek,
  siehe [unten](#beiträge-abgleichen). Mit „Zotero Standard“ gibt es keine
  Beiträge zum Abgleichen.
- **Kompaktansicht umschalten**: Wechselt zwischen Kompaktansicht und allen
  Feldern. Hinter dem Befehl steht je nach Stand „(AN)“ oder „(AUS)“. Sie
  können auch in die Eintragsliste klicken und **Strg+Alt+L** drücken.
- **Angaben zum ausgewählten Eintrag und ihre Verwendung beim Zitieren**:
  Wählen Sie zuerst einen Eintrag aus, zum Beispiel ein Buch. Die Übersicht
  zeigt zu jedem Feld die interne Bezeichnung in Zotero, die Bezeichnung von
  Zotero, die Bezeichnung Ihres Profils und unter **CSL**, dem Format der
  Zitierstile, die Angabe, unter der ein Zitierstil das Feld verwenden kann.
  Das ist keine Vorschau auf das fertige Zitat.

Ein Profil kann zwei weitere Befehle anbieten und ihre Namen festlegen:

- eine **Prüfung der Bibliothek**, zum Beispiel auf fehlende Angaben, gleiche
  Kurztitel oder möglicherweise doppelt erfasste Einträge. Ein Klick auf eine
  Zeile wählt den Eintrag in Zotero aus. Die Prüfung selbst ändert nichts.
- eine **Abhakliste** für den Abschluss einer Arbeit. Sie haken erledigte
  Schritte ab; die Häkchen bleiben erhalten, wenn Sie das Fenster schließen.
  Mit **Alle Häkchen entfernen** verwenden Sie die Liste erneut.

## Mit Beiträgen und Hauptwerken arbeiten

Ein Kapitel ist ein Beitrag, das Buch dazu sein Hauptwerk. Ein Profil kann
solche Paare festlegen, etwa Kommentierung und Kommentar. Der Beitrag
übernimmt dann bestimmte Angaben aus dem Hauptwerk, und Sie geben sie nur
einmal ein. „Zotero Standard“ legt keine solchen Paare fest.

### Beitrag anlegen

Klicken Sie in der Eintragsliste mit der rechten Maustaste auf das Hauptwerk
und wählen Sie den Befehl für die gewünschte Art des Beitrags. Fehlen im
Hauptwerk Angaben, die das Profil für den Beitrag verlangt, fragt MyZot
danach.

Manche Kataloge führen die Herausgeber eines Sammelbands als Autoren. Hat das
Hauptwerk Autoren, aber keine Herausgeber, fragt MyZot deshalb je nach Profil
beim Anlegen, ob die Autoren als Herausgeber eingetragen werden sollen.
Prüfen Sie das am Titelblatt. **Unverändert lassen** oder die Esc-Taste lässt
die Rollen, wie sie sind. Der Beitrag wird in beiden Fällen angelegt. MyZot
fragt je Hauptwerk nur einmal, bis Sie Zotero neu starten.

### Hauptwerk nachträglich zuordnen, wechseln oder lösen

Klicken Sie mit der rechten Maustaste auf den Beitrag:

- **Hauptwerk zuordnen …**: Wählen Sie das Werk aus derselben Bibliothek, in
  dem der Beitrag erschienen ist. Nach Ihrer Bestätigung ersetzt MyZot die
  Angaben im Beitrag, die er vom Hauptwerk übernimmt. Ist ein Feld im
  Hauptwerk leer, bleibt die Angabe im Beitrag stehen.
- **Anderes Hauptwerk zuordnen …**: Wie oben, für eine Korrektur.
- **Zuordnung zum Hauptwerk lösen**: Die übernommenen Angaben bleiben im
  Beitrag stehen, und Sie können sie wieder bearbeiten.
- **Hauptwerk anzeigen**: Wählt das Hauptwerk in der Eintragsliste aus. Der
  Befehl erscheint, wenn genau ein Hauptwerk zugeordnet ist und MyZot es
  findet.

Prüfen Sie vor dem Bestätigen, ob Sie das richtige Hauptwerk gewählt haben.

### Was Sie am Beitrag sehen

- Ist genau ein Hauptwerk zugeordnet, steht in der Infoansicht die Zeile
  **Hauptwerk**. Ein Klick auf den Titel öffnet das Hauptwerk. Unter
  **Zugehörig** sind beide Einträge in der Regel ebenfalls verbunden. Fehlt
  diese Verbindung, schlägt **Beiträge abgleichen** vor, sie zu ergänzen.
- Ein Schloss neben einer Feldbezeichnung zeigt, dass Sie die Angabe im
  Beitrag nicht ändern können. Zeigen Sie mit der Maus auf das Schloss, um
  den Grund zu erfahren. Übernimmt der Beitrag die Angabe aus dem Hauptwerk,
  ändern Sie sie dort. Die Änderung wirkt dann auf alle Beiträge dieses
  Hauptwerks.
- Personen sperrt MyZot im Beitrag nicht.

Die Zuordnung steht im Feld **Extra** in der Zeile, die mit `parent-uri:`
beginnt. Ändern oder löschen Sie diese Zeile nicht von Hand, sondern
verwenden Sie die Befehle oben. Einträge unter **Zugehörig** hinzuzufügen
oder zu entfernen ändert die Zuordnung nicht.

### Beiträge abgleichen

**Werkzeuge → MyZot → Beiträge abgleichen** prüft die gesamte ausgewählte
Bibliothek, nicht nur eine Sammlung. MyZot zeigt, welchen Beiträgen ein
Hauptwerk fehlt, wo mehrere Hauptwerke zugeordnet sind und wo Angaben von
Beitrag und Hauptwerk voneinander abweichen.

1. Prüfen Sie die Vorschläge und entfernen Sie die Häkchen bei Änderungen,
   die Sie nicht möchten.
2. Klicken Sie auf **Ausgewählte Änderungen übernehmen**. Erst dann speichert
   MyZot etwas.

**Letzte Änderungen rückgängig machen** nimmt die Änderungen des letzten
Abgleichs zurück, nicht die Befehle nach einem Rechtsklick. Angaben, die Sie
inzwischen selbst geändert haben, stellt MyZot nicht auf den alten Stand
zurück. Ein Hauptwerk, das der Abgleich neu angelegt hat, verschiebt MyZot
dabei in den Papierkorb.

## Gerichtsentscheidungen: die Entscheidungsart

Bildet Ihr Profil die Titel von Gerichtsentscheidungen automatisch, sehen Sie
bei diesen Einträgen unter **Info** die Zeile **Entscheidungsart**.

- Gibt das Profil eine Auswahl vor, klicken Sie zum Beispiel auf **Urteil**.
  Ein zweiter Klick auf dieselbe Auswahl hebt sie wieder auf. Mit der
  Tabulatortaste erreichen Sie die Auswahl, mit den Pfeiltasten wechseln Sie
  sie.
- Ohne vorgegebene Auswahl sehen Sie ein Textfeld.

MyZot speichert die Entscheidungsart im Feld **Extra**, zum Beispiel als
„Genre: Urt.“. Andere Angaben in **Extra** bleiben erhalten. Den Titel der
Entscheidung bildet MyZot aus Gericht, Entscheidungsart, Datum und Kurztitel,
zum Beispiel „BVerwG Urt. v. 21.3.2017 – Kurztitel“. Leere Teile entfallen.
Der Titel dient der Anzeige in der Eintragsliste. Einen von Hand eingegebenen
Titel überschreibt MyZot, sobald Sie den Eintrag ändern und Gericht, Datum
oder Kurztitel ausgefüllt ist.

## MyZot aktualisieren

Öffnen Sie **Werkzeuge → Plugins**. Klicken Sie oben rechts auf das Zahnrad
und dann auf **Check for Updates**. Gibt es eine neue Fassung, installiert
Zotero sie. Ist im selben Menü **Update Add-Ons Automatically** angehakt,
sucht Zotero von Zeit zu Zeit auch von selbst nach neuen Fassungen.

Ihre Profile bleiben bei einer Aktualisierung erhalten.

## MyZot abschalten oder entfernen

Öffnen Sie **Werkzeuge → Plugins**. Schalten Sie MyZot dort aus oder wählen Sie
im Menü des Plugins **Remove**, um es zu entfernen. Ihre Einträge bleiben
erhalten, auch die Änderungen, die MyZot daran gespeichert hat. Die
Bezeichnungen und Hilfetexte des Profils verschwinden.

## Fehler melden

Melden Sie Fehler über die
[Fehlermeldungen (GitHub-Issues) von MyZot](https://github.com/franklohse/myzot-core/issues).
Nennen Sie die Fassungen von Zotero, MyZot und Windows und das verwendete
Profil. Beschreiben Sie, was Sie getan haben, was Sie erwartet haben und
was stattdessen passiert ist.

Die Meldungen sind öffentlich sichtbar. Verwenden Sie erfundene Beispiele.
Veröffentlichen Sie keine vertraulichen Daten, keine Bibliotheken und keine
ungeprüften Bildschirmfotos.
