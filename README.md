<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/spoolpop-logo-weiss.svg">
    <img src="assets/logo/spoolpop-logo.svg" alt="Spoolpop" width="420">
  </picture>
</p>

<p align="center"><b>Färben, Reparieren und Teilen für Bambu-Mehrfarbdruck</b><br>
<i>Paint, repair &amp; split for Bambu multicolor</i></p>

---

> 🧪 **Beta.** Test-Downloads für Windows gibt es als Vorabversion unter [Releases](../../releases). Der Installer ist noch nicht signiert.
> 🧪 **Beta.** Windows test builds are available as pre-releases under [Releases](../../releases). The installer is not signed yet.

## Deutsch

**Spoolpop** ist ein kostenloses Programm für den 3D-Mehrfarbdruck: Modelle einfärben, kaputte Dateien reparieren und Teile trennen, damit sie auf Bambu-Lab-Druckern mit mehreren Farben gedruckt werden können. Ziel: Wer es zum ersten Mal öffnet, kommt ohne Anleitung zurecht.

- **Download:** nur über [GitHub Releases](../../releases)
- **Fehler gefunden?** Bitte [hier melden](../../issues/new/choose)
- **Datenschutz:** Spoolpop läuft auf deinem Rechner. Deine Modelle bleiben bei dir. Details: [DATENSCHUTZ.md](DATENSCHUTZ.md)

**Hobbyprojekt, ohne Gewähr.** Spoolpop ist ein Freizeitprojekt einer Einzelperson. Es wird kostenlos und ohne jede Garantie bereitgestellt. Nutzung auf eigene Verantwortung; prüfe Druckdateien vor dem Druck.

Spoolpop ist kein offizielles Produkt von Bambu Lab und steht in keiner Verbindung zu Bambu Lab. „Bambu Lab“ ist eine Marke ihres jeweiligen Inhabers und wird hier nur beschreibend verwendet.

## English

**Spoolpop** is a free tool for multicolor 3D printing: paint models, repair broken files and split parts so they can be printed in multiple colors on Bambu Lab printers. Goal: anyone opening it for the first time can use it without reading a manual.

- **Download:** only via [GitHub Releases](../../releases)
- **Found a bug?** Please [report it here](../../issues/new/choose)
- **Privacy:** Spoolpop runs on your computer. Your models stay with you. Details: [PRIVACY.md](PRIVACY.md)

**Hobby project, no warranty.** Spoolpop is a spare-time project by a single person. It is provided free of charge and without any warranty. Use at your own risk; check print files before printing.

Spoolpop is not an official Bambu Lab product and is not affiliated with Bambu Lab. "Bambu Lab" is a trademark of its respective owner and is used here for descriptive purposes only.

## Selbst bauen / Build from source

Tauri 2, Rust-Rechenkern (`app/kern`), Oberfläche in TypeScript mit three.js (`app/src`).

```
cd app
npm ci
cargo test -p farb-kern && npm test
npm run tauri build
```

Fremde Bausteine und ihre Lizenzen: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Entwicklungs-Tagebuch: [docs/ENTWICKLUNG.md](docs/ENTWICKLUNG.md).

## Lizenz / License

Der Programmcode steht unter der [MIT-Lizenz](LICENSE). Name und Logo „Spoolpop“ sind davon ausgenommen.
The source code is licensed under the [MIT License](LICENSE). The name and logo "Spoolpop" are not covered by it.
