# Dev Start (VS Code + Zotero)

Dieses Projekt nutzt den nativen `zotero-plugin-scaffold`-Workflow.
MyZot unterstützt ausschließlich Zotero 11. Das [Manifest](addon/manifest.json)
legt `strict_min_version` auf `11.0` und `strict_max_version` auf `11.*` fest.
Verwenden Sie für den Funktionstest Zotero 11.

## 1) .env anlegen

Kopieren Sie `.env.example` nach `.env` und passen Sie die folgenden
Beispielpfade an. Verwenden Sie ein eigenes Zotero-Testprofil und einen
separaten Datenordner für die Testbibliothek:

```env
ZOTERO_PLUGIN_ZOTERO_BIN_PATH="C:\\Program Files\\Zotero\\zotero.exe"
ZOTERO_PLUGIN_PROFILE_PATH="C:\\Users\\<benutzername>\\AppData\\Roaming\\Zotero\\Zotero\\Profiles\\<testprofil>"
ZOTERO_PLUGIN_DATA_DIR="C:\\Users\\<benutzername>\\Zotero-Testdaten"
```

Hinweise:

- `ZOTERO_PLUGIN_ZOTERO_BIN_PATH` ist der volle Pfad zur `zotero.exe`.
- `ZOTERO_PLUGIN_PROFILE_PATH` ist der Profilordner (nicht nur der Profilname).
- `ZOTERO_PLUGIN_DATA_DIR` bezeichnet den Ordner für die Datenbank und
  Anhänge. Bei vorgegebenem Profilpfad und leerem Datenpfad startet das
  Scaffold ohne eigenes Datenverzeichnis. Das Testprofil allein schützt
  Ihre Arbeitsbibliothek daher nicht.
- Setzen Sie Pfade mit Leerzeichen in Anführungszeichen.
- `ZOTERO_PLUGIN_KILL_COMMAND` überschreibt den eingebauten Befehl zum
  Beenden von Zotero. Normalerweise bleibt diese Einstellung leer.

## 2) Starten

**Achtung:** `npm run dev`, `npm start`, `npm run test` und das unten genannte
F5-Profil können ein laufendes Zotero auch mit einem anderen Profil schließen.
Speichern Sie Ihre Arbeit und schließen Sie Zotero vorher selbst.
Für isolierte Tests ohne Zotero genügt
`npm run test:unit`.

- Terminal: `npm run dev`
- VS Code: `F5` mit Launch-Profil `Start`

## 3) Was passiert dabei

`zotero-plugin dev` baut das Plugin im Entwicklungsmodus, startet Zotero
mit dem Testprofil und lädt das Plugin aus dem Build-Verzeichnis.
Änderungen in `src/**` und `addon/**` werden automatisch neu gebaut und
nachgeladen.

Ein über `devLiveProfilePath` konfiguriertes MyZot-Profil erscheint nur im
Entwicklungsmodus als eigener Eintrag mit dem Zusatz „(Live)“. Die
`profileId` muss gültig sein und darf nicht `default` lauten.
„Zotero Standard“ bleibt das neutrale
Standardprofil. Ein importiertes Profil mit derselben ID hat Vorrang vor dem
Live-Profil und wird nicht automatisch aus der Datei aktualisiert.

## 4) Scripts

- `npm run dev` - Scaffold-Dev-Workflow mit Live-Reload.
- `npm run build` - Produktions-Add-on bauen inkl. Typecheck.
- `npm run test` - Scaffold-basierte automatisierte Tests.
- `npm run test:unit` - Isolierte Regressionstests ohne laufendes Zotero.
- `npm run lint:check` - Prettier-Check + ESLint.
- `npm run lint:fix` - Prettier-Write + ESLint-Autofix.
- `npm run guard:public` - Versionierte und neue, nicht ignorierte Dateien gegen eine Erlaubnisliste prüfen: Profile nur als `addon/default.profile.json`, keine `.csl`-Dateien, unter `docs/` nur die im Skript freigegebenen Dateien. Weitere Muster liest der Befehl, falls vorhanden, aus der nicht versionierten Datei `.git/info/private-guard-patterns` (ein Glob je Zeile). Der Befehl prüft keine Dateiinhalte. Eine neue Datei unter `docs/` tragen Sie in `scripts/assert-public-files.mjs` ein.
- `npm run guard:release` - Public-Guard + Release-Safety-Checks.
- `npm run release` - Release über das Scaffold nach erfolgreichem `guard:release`.

## Technische Leitplanken

- Zoteros offizielle APIs vor DOM- oder Methoden-Patches bevorzugen.
- `Zotero.MenuManager` hängt eigene Menüs am Ende des Kontextmenüs an und sortiert sie alphabetisch nach `menuID`. Kinder von `#zotero-itemmenu` nie manuell umordnen, weil Zotero native Einträge positionsbasiert verwaltet.
- Beim Sortieren oder Gruppieren der mittleren Eintragsliste vollständige Blöcke von Baumzeilen bewahren und Unterzeilen über Zoteros `row.level` erkennen. Beiträge anhand des ermittelten Hauptwerks gruppieren, nicht anhand sichtbarer Titel.
- Notifier-Reaktionen, die weitere Einträge im Hintergrund speichern, müssen `saveTx({ skipSelect: true })` verwenden. Die Gruppensortierung nach Änderungen muss warten, solange der Fokus im `#item-pane` oder `item-pane` liegt.
- Better BibTeX positioniert seine eigene Zitierschlüssel-Zeile. Sie nicht per DOM umsortieren, umbenennen oder ersetzen; nur die native Zotero-Zeile darf dieses Plugin behandeln.
- Vor einer Profildiagnose die tatsächlich geladene Konfiguration prüfen. Sie kann die mitgelieferte Profildatei überschreiben.
- Das mitgelieferte Standardprofil liegt in `addon/default.profile.json`. Die lokalen Pfade `addon/profiles/` und `addon/styles/` sind weder Teil des Repositorys noch des Builds.
- Für die Autovervollständigung in Zotero zuerst native Mechanismen erweitern oder wiederverwenden. Eine eigene Suche nur für nicht nativ abgedeckte Felder einsetzen, auf nicht gelöschte Einträge der aktiven Bibliothek beschränken und Diagnoseprotokolle nach der Klärung entfernen.
- Creator-Typen aus Zotero robust normalisieren: Sie können als Name, numerische ID oder numerische Zeichenkette vorliegen.
- Git-Historie statt Dokumentation für erledigte Arbeit und alte Entscheidungen verwenden.

## 5) Contributions

Dieses Repo wird primär vom Autor selbst gepflegt. Beiträge (Bugfixes,
Kompatibilität zu neuen Zotero-Versionen) sind willkommen, es wird aber keine
aktive Contributor-Community angestrebt. Separat bereitgestellte Profile
sind nicht Teil dieses Repositorys.
