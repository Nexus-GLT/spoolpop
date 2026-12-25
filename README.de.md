<p align="center">
  <img src="assets/logo/spoolpop-logo.svg" alt="Spoolpop" width="420">
</p>

<p align="center">
  <b>Färben, Reparieren und Teilen für Bambu-Mehrfarbdruck</b><br>
  Kaputte Modelle reparieren, teilen und einfärben, ohne 3D-Kenntnisse.
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Deutsch</b>
</p>

---

> **Hobbyprojekt, ohne Gewähr.** Spoolpop ist ein privates Freizeitprojekt. Es wird nach bestem Wissen entwickelt, aber ohne jede Garantie. Prüfe deine Modelle vor dem Druck im Slicer. Für Fehldrucke, verbrauchtes Filament oder Schäden an Druckern wird keine Haftung übernommen (siehe [Lizenz](LICENSE)).

> **Beta-Phase:** Spoolpop ist noch in Version 0.9.22. Es kann noch Fehler geben. Rückmeldungen sind sehr willkommen!

## Was ist Spoolpop?

Spoolpop ist ein kostenloses Windows-Programm für alle, die mit einem Bambu-Lab-Drucker mehrfarbig drucken. Du öffnest ein Modell (zum Beispiel von MakerWorld oder aus einem 3D-Scan), reparierst kaputte Stellen, malst es in deinen Filamentfarben an, teilst es in druckbare Teile und speicherst es als 3MF für Bambu Studio.

Alles läuft auf deinem Rechner. Spoolpop braucht kein Konto, kein Internet und keine KI.

<!-- Screenshot oder kurzes GIF hier einfügen -->
<!-- <p align="center"><img src="assets/screenshot.png" width="800" alt="Spoolpop Bildschirmfoto"></p> -->

## Was kann Spoolpop?

- **Öffnen:** 3MF und STL (z. B. von MakerWorld), auch per Ziehen ins Fenster oder „Öffnen mit“ im Explorer.
- **Scans einlesen:** GLB, glTF, OBJ oder ZIP vom Handy-Scanner. Die Scanfarben werden auf deine Filamente verteilt, Krümel und Löcher aufgeräumt, der Boden plan gemacht.
- **Modell-Check:** findet beim Öffnen Löcher, Zacken, Krümel, dünne Wände und schwebende Teile und bietet „Beheben“ an.
- **Reparieren:** kaputte Stelle anmalen, Spoolpop zeigt bis zu 4 Vorschläge mit Vorschaubild.
- **Färben:** malen, Flächen füllen, Stellen umranden, Ringe und Streifen mit der ganzen Bambu-Palette; zackige Farbränder glätten oder einen Rand mit zwei Klicks nachziehen.
- **Formen:** drücken, ziehen, biegen, Kopierstempel; Würfel, Zylinder, Text und mehr hinzufügen.
- **Teilen:** an einer Farbfläche teilen (mit Stiften und Löchern zum Zusammenstecken), an einer Ebene oder an der Engstelle schneiden.
- **Prüf-Ampel vor dem Drucken:** Platte, lose Stücke, Löcher, Wände, Überhänge, Farbwechsel.
- **Drucken:** speichert ein Bambu-Studio-Projekt (3MF) für 15 Bambu-Lab-Drucker und öffnet es in Bambu Studio; „Wechsel sparen“ senkt vorher die Zahl der Farbwechsel. Deine Originaldatei wird nie überschrieben.
- **Für Einsteiger:** sechs klare Aufgaben (Öffnen, Reparieren, Färben, Formen, Teilen, Drucken), Rundgang mit Maskottchen beim ersten Start, „Zeig's mir“ an jedem Werkzeug.
- **Fehlerbericht** als ZIP-Datei auf Knopfdruck (bleibt auf deinem Rechner).

**Wichtig zu wissen:** Spoolpop ist kein Slicer. Zum Drucken brauchst du [Bambu Studio](https://bambulab.com/de/download/studio). Das Programm gibt es zurzeit nur auf Deutsch und nur für Windows.

## Herunterladen und installieren

1. Öffne die Seite [Releases](https://github.com/Nexus-GLT/spoolpop/releases).
2. Lade die Datei `Spoolpop_0.9.22_x64-setup.exe` herunter (ca. 7 MB).
3. Starte die Datei. Spoolpop installiert sich nur für dein Benutzerkonto, Administrator-Rechte sind nicht nötig.

**Voraussetzungen:** Windows 10 oder 11 (64 Bit). Spoolpop nutzt die Windows-Webansicht WebView2, die bei Windows 11 schon dabei ist; unter Windows 10 lädt der Installer sie bei Bedarf nach.

**Echtheit prüfen:** Auf der Release-Seite steht zu jeder Datei eine SHA-256-Prüfsumme. So vergleichst du sie in PowerShell:

```powershell
Get-FileHash .\Spoolpop_0.9.22_x64-setup.exe -Algorithm SHA256
```

**Warnungen beim Herunterladen:** Solange der Installer noch nicht signiert ist, kann Chrome die Datei als „unsicher“ markieren und Windows SmartScreen meldet „Der Computer wurde durch Windows geschützt“. Klicke dann auf **Weitere Informationen** und **Trotzdem ausführen**. Lade Spoolpop nur von dieser GitHub-Seite herunter.

### Deinstallieren

Windows-Einstellungen → **Apps** → **Installierte Apps** → **Spoolpop** → **⋯** → **Deinstallieren**. Wenn du dabei „App-Daten löschen“ anhakst, sind auch die Einstellungen weg. Der Ordner `Dokumente\Spoolpop` mit deinen Projekten bleibt erhalten; lösche ihn bei Bedarf von Hand.

## Datenschutz

Spoolpop baut keine einzige Verbindung ins Internet auf: kein Update-Check, keine Statistik, keine Anmeldung. Deine Modelle bleiben auf deinem Rechner. Details stehen in der [Datenschutzerklärung](DATENSCHUTZ.md).

## Rückmeldung und Fehler melden

- **Mit GitHub-Konto:** [Neues Issue anlegen](https://github.com/Nexus-GLT/spoolpop/issues/new/choose).
- **Ohne GitHub-Konto:** E-Mail an c@ht66.de. Am besten hängst du einen Fehlerbericht an (in Spoolpop: Knopf **Fehler melden**, erzeugt eine ZIP-Datei in `Dokumente\Spoolpop\Fehlerberichte`).

Bitte nenne die Spoolpop-Version (steht im Fenster „Über Spoolpop“), deinen Drucker und, wenn möglich, die Modelldatei.

## Selbst bauen

Spoolpop ist mit [Tauri 2](https://tauri.app) gebaut (Rechenkern in Rust, Oberfläche in TypeScript mit three.js).

```bash
cd app
# Voraussetzungen: Rust (stable), Node.js (LTS), Tauri-Voraussetzungen für Windows
npm install
npm run tauri dev      # zum Ausprobieren
npm run tauri build    # Installer bauen
```

Tests: `cargo test -p farb-kern` (Rechenkern) und `npm test` (Oberfläche). Sie laufen bei jedem Bau automatisch mit.

## Code-Signatur (Code signing policy)

Die Windows-Installer werden über GitHub Actions direkt aus diesem Repository gebaut. Der Installer ist **noch nicht signiert**, eine Signatur ist geplant (kostenlose Open-Source-Signatur über die SignPath Foundation, neuer Antrag, sobald das Projekt bekannter ist). Bis dahin bitte die SHA-256-Prüfsumme auf der Release-Seite vergleichen.
Details und Rollen: [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md).

## Lizenz

Spoolpop steht unter der [MIT-Lizenz](LICENSE). Verwendete fremde Bausteine und ihre Lizenzen: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Die Schrift im Logo ist Nunito (SIL Open Font License).

## Hinweis zu Marken

Spoolpop ist ein unabhängiges Projekt und steht in keiner Verbindung zu Bambu Lab. Bambu Lab, AMS, Bambu Studio und MakerWorld sind Marken ihrer jeweiligen Inhaber.

---

Ein Hobbyprojekt von [Nexus-GLT](https://github.com/Nexus-GLT), gebaut mit viel Spaß und mit Hilfe von Claude Code.
