# Profile anpassen (ohne Programmierkenntnisse)

Diese Anleitung erklärt, wie Sie ein MyZot-Profil in Zotero 11 aktivieren und
wie sich einzelne Einträge in einer `profile.json`-Datei auswirken. Sie
brauchen dafür keine Programmierkenntnisse. Zum Bearbeiten der JSON-Datei
genügt ein Texteditor wie der Windows-Editor oder Notepad++.

## 1) Profil aktivieren oder importieren

Öffnen Sie in Zotero **Bearbeiten → Einstellungen → MyZot**.

- **Verfügbare Profile**: Wählen Sie ein Profil aus. MyZot wendet es sofort an.
- **Profil importieren**: Hier wählen Sie eine eigene `*.json`-Datei aus.
  MyZot prüft das Profil und aktiviert es bei erfolgreichem Import. Gibt es
  schon ein Profil mit derselben Kennung, fragt MyZot vorher, ob es ersetzt
  werden soll. **Abbrechen** lässt alles unverändert.
- **Profil exportieren**: Speichern Sie das aktive Profil als `.json`-Datei,
  etwa als Vorlage für eigene Anpassungen. Die Datei enthält alle
  Eintragstypen für Quellen mit ihren Feldern; Notizen und Anhänge gehören
  nicht dazu. Was das Profil nicht festlegt, steht dort mit leerem Text.

Exportieren Sie am besten zuerst ein bestehendes Profil. Bearbeiten Sie
anschließend eine Kopie der Datei. Exportieren Sie **Zotero Standard**, trägt
die Datei die Kennung `mein-profil` und den Namen „Mein Profil“. Ist eines
davon schon vergeben, hängt MyZot eine Zahl an, zum Beispiel `mein-profil-2`
und „Mein Profil 2“. Nach dem Import erscheint die Datei als eigenes Profil.
Haben Sie zweimal exportiert, bevor Sie importiert haben, tragen beide
Dateien dieselbe Kennung. Beim zweiten Import fragt MyZot dann, ob das
Profil ersetzt werden soll.

Das mitgelieferte Profil **Zotero Standard** verändert keine Titel von
Gerichtsentscheidungen und gleicht Beiträge nicht mit ihrem Hauptwerk ab.
Ein anderes Profil kann diese Funktionen aktivieren. Bei aktivierter
Titelerzeugung können vorhandene Titel
von Gerichtsentscheidungen bei Änderungen überschrieben werden. Profile aus
älteren Versionen müssen dafür um `"caseTitleAutoFill": true` ergänzt und erneut
importiert werden. Sichern Sie ein angepasstes Profil vor dem erneuten
Import durch Export: Ein Import mit derselben Profil-ID ersetzt nach Ihrer
Bestätigung das gespeicherte Profil.

Auch bei aktivierter Synchronisierung gleicht MyZot beim Start nicht automatisch
die Bibliothek ab. Wenn Sie ein Hauptwerk bearbeiten, können die verknüpften
Beiträge aber Angaben daraus übernehmen. Das gilt auch, wenn Sie beim Anlegen
eines Beitrags fehlende Angaben im Hauptwerk ergänzen. Je nach Profil können
sich dabei auch die Titel bestehender Beiträge ändern.

Unter **Werkzeuge → MyZot → Beiträge abgleichen** können Sie die gesamte
ausgewählte Bibliothek prüfen. Ist ein Beitrag mehreren Hauptwerken
zugeordnet, wählen Sie dort das richtige Hauptwerk aus.
MyZot speichert die vorgeschlagenen Änderungen erst,
wenn Sie auf **Ausgewählte Änderungen übernehmen** klicken.

### Entscheidungsart bei Gerichtsentscheidungen

Wenn Ihr Profil die Titel von Gerichtsentscheidungen automatisch bildet,
finden Sie bei diesen Einträgen unter **Info** die Zeile **Entscheidungsart**.
Wenn das Profil eine Auswahl vorgibt, klicken Sie zum Beispiel auf **Urteil**.
MyZot speichert die zugehörige Abkürzung im Feld **Extra**, zum Beispiel als
„Genre: Urt.“. Klicken Sie erneut auf den ausgewählten Knopf, um die Auswahl
aufzuheben. MyZot entfernt dann die zugehörige Zeile. Andere Angaben in
**Extra** bleiben erhalten.

Mit der Tabulatortaste erreichen Sie die Auswahl, mit den Pfeiltasten
wechseln Sie die Entscheidungsart. In schreibgeschützten Bibliotheken sind
die Knöpfe deaktiviert. Ohne vorgegebene Auswahl sehen Sie ein Textfeld.
Passt eine vorhandene Angabe wie „Gerichtsbescheid“ zu keinem Knopf, bleibt
sie als Text sichtbar und wird nicht von selbst geändert.

Ohne Entscheidungsart lautet der Titel zum Beispiel „BVerwG v. 21.3.2017 –
Kurztitel“. Steht dort noch der alte Platzhalter „[Genre]“, verschwindet er
bei der nächsten Änderung, sobald MyZot den Titel neu bilden kann.

### Wie ordnen Sie einem Beitrag ein Hauptwerk zu?

Wenn das Profil für einen Eintrag ein Hauptwerk vorsieht, klicken Sie in
der Eintragsliste mit der rechten Maustaste auf genau diesen Beitrag.
Mit **Hauptwerk anzeigen** wählen Sie das zugeordnete Hauptwerk auch in einer
schreibgeschützten Bibliothek aus. Der Befehl erscheint nur, wenn MyZot
genau ein passendes Hauptwerk findet.

Wenn Sie die Bibliothek bearbeiten dürfen, stehen je nach Zuordnung weitere
Befehle zur Verfügung:

- **Hauptwerk zuordnen …**: Wählen Sie das Werk aus derselben Bibliothek,
  in dem der Beitrag erschienen ist, etwa den Sammelband zu einem Buchteil.
  Nach Ihrer Bestätigung ersetzt MyZot die bisherigen Angaben in den Feldern,
  die der Beitrag vom Hauptwerk übernimmt.
- **Anderes Hauptwerk zuordnen …**: Wählen Sie das richtige Hauptwerk.
  Nach Ihrer Bestätigung ersetzt MyZot die übernommenen Angaben im Beitrag
  durch die Angaben des neuen Hauptwerks.
- **Zuordnung zum Hauptwerk lösen**: Nach Ihrer Bestätigung sind Beitrag und
  Hauptwerk auch unter **Zugehörig** nicht mehr verbunden. Die Angaben bleiben
  im Beitrag stehen und Sie können sie wieder bearbeiten.

Auch wenn das bisherige Hauptwerk fehlt oder mehrere Hauptwerke eingetragen
sind, können Sie die Zuordnung ändern oder lösen. Dabei ersetzt oder entfernt
MyZot alle bisherigen Zuordnungen dieses Beitrags zu Hauptwerken.

Die Zeile mit **parent-uri:** im Feld **Extra** verbindet den Beitrag mit
seinem Hauptwerk. Ist genau ein Hauptwerk zugeordnet und noch verfügbar,
setzt MyZot diese Zeile wieder ein, wenn Sie sie von Hand ändern oder
löschen. Verwenden Sie stattdessen die Befehle oben.

### Wie wechseln Sie zwischen Beitrag und Hauptwerk?

Bei genau einer Zuordnung sehen Sie in der Infoansicht des Beitrags die
Zeile **Hauptwerk**. Klicken Sie dort auf den Kurztitel oder Titel, um das
Hauptwerk zu öffnen. Ist es nicht verfügbar, erscheint stattdessen ein Hinweis.

In beiden Richtungen können Sie unter **Zugehörig** auf den Titel des
anderen Eintrags klicken. MyZot verknüpft beide Einträge beim Anlegen
des Beitrags miteinander. Wenn Sie
unter **Zugehörig** einen Eintrag hinzufügen oder entfernen, ändern Sie
damit nicht die Zuordnung zum Hauptwerk.

Fehlt die Verknüpfung bei einem bestehenden Beitrag, schlägt **Beiträge
abgleichen** vor, sie nachzutragen. Das gilt auch, wenn alle übrigen Angaben
übereinstimmen. Die Zeile mit dem Titel des Hauptwerks ist vorausgewählt.
Entfernen Sie das Häkchen, wenn Sie diese Änderung nicht übernehmen möchten.
**Letzte Änderungen rückgängig machen** entfernt auch die Verknüpfungen, die
der letzte Abgleich hinzugefügt hat.

### Wo ändern Sie die Angaben eines Beitrags?

Ist genau ein Hauptwerk zugeordnet und verfügbar, zeigt ein Schloss rechts
neben der Feldbezeichnung an, dass Sie die Angabe im Beitrag nicht ändern
können. Zeigen Sie mit der Maus auf das Schloss, um den Grund zu erfahren.

- Übernimmt der Beitrag die Angabe aus dem Hauptwerk, ändern Sie sie dort.
- Bildet MyZot den Titel eines Beitrags automatisch, prüfen Sie den
  Kurztitel im Hauptwerk und den Bearbeiter im Beitrag.

Personen können Sie im Beitrag weiterhin bearbeiten. Fehlt das Hauptwerk,
ist es gelöscht oder sind mehrere Hauptwerke zugeordnet, sperrt MyZot die
Felder nicht.

## 2) Aufbau der Datei in einfachen Worten

```json
{
  "profileVersion": 1,
  "profileId": "mein-profil",
  "profileName": "Mein Profil",
  "creators": {
    "roleTypeTooltip": "Klicken, um die Rolle zu wechseln",
    "types": [{ "key": "author", "keyGerman": "Autor", "label": "Verfasser" }]
  },
  "itemTypes": {
    "book": {
      "itemTypeLabel": "Buch",
      "itemTypeHelpText": "Für vollständige Monografien.",
      "zoteroLayout": false,
      "fields": [
        { "key": "title", "label": "Buchtitel" },
        { "key": "date", "label": "Erscheinungsjahr" }
      ]
    }
  }
}
```

| Eintrag                             | Wirkung                                                                                                    |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `profileId`                         | Eindeutige Kennung des Profils. Erlaubt sind A bis Z, a bis z, 0 bis 9, `-` und `_`.                       |
| `profileName`                       | Name unter „Verfügbare Profile“ in den Zotero-Einstellungen.                                               |
| `creators.roleTypeTooltip`          | Hilfetext, der erscheint, wenn Sie mit der Maus auf die Rolle einer Person zeigen.                         |
| `creators.types[].key`              | Ändern Sie den internen Rollennamen (z. B. `author`, `editor`) **nicht**.                                  |
| `creators.types[].label`            | Wie diese Rolle in Zotero angezeigt wird (z. B. „Verfasser“ statt „Autor“).                                |
| `itemTypes.<typ>`                   | Einstellungen für einen bestimmten Zotero-Eintragstyp, z. B. `book`, `bookSection`, `encyclopediaArticle`. |
| `itemTypes.<typ>.itemTypeLabel`     | Bezeichnung des Eintragstyps beim Anlegen eines Eintrags und beim Wechsel des Eintragstyps.                |
| `itemTypes.<typ>.itemTypeHelpText`  | Hilfetext zu diesem Eintragstyp.                                                                           |
| `itemTypes.<typ>.zoteroLayout`      | `true`: Die Feldliste ändert nur Beschriftungen und Hilfetexte. `false` oder fehlt: auch die Reihenfolge.  |
| `itemTypes.<typ>.fields[]`          | Legt die Beschriftung der Felder fest, bei `"zoteroLayout": false` auch ihre Reihenfolge.                  |
| `itemTypes.<typ>.fields[].key`      | Ändern Sie den internen Feldnamen (z. B. `title`, `date`, `extra`) **nicht**.                              |
| `itemTypes.<typ>.fields[].label`    | Wie das Feld in Zotero beschriftet wird (z. B. „Buchtitel“ statt „Titel“).                                 |
| `itemTypes.<typ>.fields[].helpText` | Hilfetext für das Feld.                                                                                    |

Leerer Text (`""`) bedeutet überall „nicht festgelegt“. Ein leeres `label`
zeigt die Bezeichnung von Zotero, ein leerer `helpText` erzeugt keinen
Hilfetext. Dasselbe gilt für `itemTypeLabel` und `itemTypeHelpText`. In der
Kompaktansicht zählt ein Feld mit leerem `label` nicht als vom Profil
beschriftet. Ist es leer, blendet MyZot es also aus. Das gilt nur, wenn die
Feldliste wirkt: Sie enthält mindestens ein Feld, und bei dem Eintragstyp
steht nicht `"zoteroLayout": true`.

Mit `"newItemMenuTypes": ["book", "journalArticle", "case"]` legen Sie fest, welche
Eintragstypen im Menü „Neuer Eintrag“ immer oben stehen. Freie Plätze füllt
Zotero mit den zuletzt benutzten Typen auf. Eintragstypen, die laut Profil aus
einem Hauptwerk erstellt werden, erscheinen in diesem Menü nicht. Klicken Sie
stattdessen mit der rechten Maustaste auf das Hauptwerk und wählen Sie die
gewünschte Art des Beitrags.

### Auswahl für die Entscheidungsart

Mit `caseDecisionTypes` legen Sie fest, welche Knöpfe zur Auswahl stehen.
Ergänzen Sie dazu auf derselben Ebene wie `profileName` zum Beispiel diese
beiden Angaben:

```json
"caseTitleAutoFill": true,
"caseDecisionTypes": [
  { "value": "Urt.", "label": "Urteil" },
  { "value": "Beschl.", "label": "Beschluss" }
]
```

`label` ist die Beschriftung des Knopfs, `value` die gespeicherte Angabe.
Fehlt `label`, steht auf dem Knopf der gespeicherte Wert. Für Knöpfe mit
den Abkürzungen genügt daher auch `"caseDecisionTypes": ["Urt.", "Beschl."]`.
Lassen Sie `label` weg, statt es leer zu lassen. Bei einem leeren oder
ungültigen Text meldet MyZot das Problem und überspringt den Eintrag.

Auch bei Texteingaben erkennt MyZot die Beschriftung und die Abkürzung:
„urteil“ und „urt“ ergeben hier „Urt.“. Ein eindeutiger Anfang reicht aus,
zum Beispiel „b“ für „Beschl.“.

### Autoren oder Herausgeber?

Manche Kataloge führen die Herausgeber eines Sammelbands als Autoren. Das kann
die Darstellung des Hauptwerks im Literaturverzeichnis verändern. Prüfen Sie
die Rollen anhand des Titelblatts, bevor Sie sie ändern.

Mit `"askParentAuthorsAsEditors": true` in der jeweiligen Beziehung unter
`parentUri.relations` fragt MyZot beim Anlegen eines Beitrags nach, wenn das
Hauptwerk Autoren, aber keine Herausgeber hat. In schreibgeschützten
Bibliotheken, bei `false` oder ohne diese Einstellung entfällt die Frage.

- **Als Herausgeber eintragen**: MyZot stellt alle Autoren im Hauptwerk auf
  Herausgeber um und speichert das Hauptwerk. Andere Rollen bleiben erhalten.
- **Unverändert lassen** oder **Esc**: Die Rollen bleiben unverändert. MyZot
  fragt in dieser Sitzung für dieses Hauptwerk nicht noch einmal nach.

Der Beitrag wird in beiden Fällen angelegt. Welche Personen der Beitrag
übernimmt, bestimmt unabhängig davon die Einstellung `creatorSeedMode`.

## 3) Reihenfolge und Kompaktansicht: der Schalter zoteroLayout

In einer exportierten Datei steht bei jedem Eintragstyp direkt über der
Feldliste der Schalter `zoteroLayout`. Er legt fest, wie viel die Feldliste
bewirkt:

| Was die Feldliste bewirkt                                   | `true`                         | `false` |
| ----------------------------------------------------------- | ------------------------------ | ------- |
| Beschriftungen (`label`)                                    | ja                             | ja      |
| Hilfetexte (`helpText`)                                     | ja                             | ja      |
| Reihenfolge der Felder wie in der Liste                     | nein, Reihenfolge von Zotero   | ja      |
| Leere Felder in der Kompaktansicht ausblenden               | nein, Zotero zeigt alle Felder | ja      |
| Personen unterhalb der Felder (falls im Profil eingestellt) | nein, Personen nach dem Titel  | ja      |

Fehlt der Schalter, gilt `false`. Reihenfolge und Kompaktansicht älterer
Profile bleiben deshalb wie bisher. Neu ist nur: Eigene Rollenbezeichnungen
für einen Eintragstyp (`creatorTypesAvailable`) gelten jetzt auch dann, wenn
das Profil für diesen Typ keine Feldliste hat. Beim Export schreibt MyZot überall dort `true`, wo das
Profil bisher keine eigene Reihenfolge vorgibt. Bei **Zotero Standard** sind
das alle Eintragstypen.

Wenn Sie nur einzelne Felder umbenennen wollen, lassen Sie `true` stehen.
Wenn Ihre Liste auch die Reihenfolge und die Kompaktansicht bestimmen soll,
setzen Sie `false`.

Die beiden folgenden Ausschnitte sind gekürzt. In Ihrer Datei stehen vor,
zwischen und nach diesen Zeilen weitere Felder; die Auslassungen sind mit
`…` markiert. Kopieren Sie die Ausschnitte deshalb nicht in Ihre Datei,
sondern ändern Sie dort die entsprechenden Zeilen.

**Vorher**: Aus dem Export von **Zotero Standard** haben Sie bei Büchern nur
den Titel umbenannt. In der Datei folgen bei Büchern „Verlag“ (`publisher`)
und „Ort“ (`place`) aufeinander. Zotero zeigt sie in dieser Reihenfolge und
weiterhin alle Felder.

```json
"book": {
  "itemTypeLabel": "",
  "itemTypeHelpText": "",
  "zoteroLayout": true,
  "fields": [
    { "key": "title", "label": "Buchtitel", "helpText": "" },
    …
    { "key": "publisher", "label": "", "helpText": "" },
    { "key": "place", "label": "", "helpText": "" },
    …
```

**Nachher**: Sie setzen den Schalter auf `false` und tauschen die beiden
Zeilen. Bei einem Buch mit Verlag und Ort sollte der Ort nun vor dem Verlag
stehen. In der Kompaktansicht blendet MyZot außerdem leere Felder ohne eigene
Beschriftung aus; ausgefüllte Felder bleiben sichtbar. Wo Zotero einzelne
Angaben außerhalb dieser Liste zeigt, etwa die Zusammenfassung oder die
Personen, kann von Ihrer Version abhängen. Prüfen Sie das Ergebnis deshalb an
einem Testeintrag.

```json
"book": {
  "itemTypeLabel": "",
  "itemTypeHelpText": "",
  "zoteroLayout": false,
  "fields": [
    { "key": "title", "label": "Buchtitel", "helpText": "" },
    …
    { "key": "place", "label": "", "helpText": "" },
    { "key": "publisher", "label": "", "helpText": "" },
    …
```

### Ihre Änderung wirkt nicht?

Sie haben Zeilen in der Feldliste verschoben, aber die Reihenfolge bleibt
gleich? Leere Felder werden in der Kompaktansicht nicht ausgeblendet, oder
die Personen stehen weiter direkt nach dem Titel? Dann steht bei diesem
Eintragstyp meist noch `"zoteroLayout": true`. Setzen Sie den Schalter auf
`false`, speichern Sie die Datei und importieren Sie sie erneut. Prüfen Sie
außerdem, ob die Kompaktansicht eingeschaltet ist (**Werkzeuge → MyZot**
oder **Strg+Alt+L**). Ordnet ein Profil die Personen
unterhalb der Felder an (`afterFields`) und lässt zugleich
`"zoteroLayout": true` stehen, weist MyZot beim Import darauf hin.

## 4) Praktisches Beispiel

Sie möchten, dass bei Büchern das Feld „Titel“ als „Buchtitel“ angezeigt wird
und das Erscheinungsjahr direkt danach kommt:

```json
"itemTypes": {
  "book": {
    "fields": [
      { "key": "title", "label": "Buchtitel" },
      { "key": "date", "label": "Erscheinungsjahr" }
    ]
  }
}
```

Fehlt `zoteroLayout` wie hier oder steht es auf `false`, bestimmt die
Reihenfolge der `fields[]`-Einträge die bevorzugte Feldreihenfolge.
Ohne eigene Beschriftung verwendet MyZot die Zotero-Bezeichnung. In der
Kompaktansicht können leere Felder ohne Profilbezeichnung ausgeblendet werden.
Bereits ausgefüllte Felder bleiben sichtbar. Schalten Sie die Kompaktansicht
unter **Werkzeuge → MyZot** aus, um auch die weiteren verfügbaren Felder zu sehen.

## 5) Häufige Stolperfallen

- **Ungültiges JSON** (z. B. fehlendes Komma, fehlende Anführungszeichen) führt
  zu einem Fehler beim Import. Ein lokaler Editor mit JSON-Prüfung kann helfen.
  Laden Sie private Profile nicht ungeprüft bei Online-Diensten hoch.
- **Doppelte Feldnamen**: Der Import scheitert, wenn derselbe `key` in
  der Feldliste eines Eintragstyps mehrfach vorkommt. Groß- und
  Kleinschreibung machen dabei keinen Unterschied.
- Nur die `profileId` `default` ist für das mitgelieferte Standardprofil
  reserviert; ein importiertes Profil mit dieser ID wird zu `default-custom`
  umbenannt. Der Import kann ein bestehendes Profil mit derselben ID ersetzen.
  Exportieren Sie eigene Anpassungen vorher.
- Um die internen Namen von Eintragstypen und Feldern zu sehen, wählen Sie einen
  passenden Eintrag und öffnen Sie **Werkzeuge → MyZot → Angaben zum ausgewählten
  Eintrag und ihre Verwendung beim Zitieren**. Die Feldnamen finden Sie in der
  Spalte **Interne Bezeichnung in Zotero**. Eine exportierte Datei führt alle
  Feldnamen auf.

## Weiterführend

Weitere Einzelheiten finden Sie in der
[technischen Beschreibung des Profilformats](profile-format-v1.md) (Englisch).
