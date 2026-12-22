**Beta / Vorabversion** – zum Ausprobieren, ohne Gewähr. / *Beta pre-release – for testing, no warranty.*

### Neu seit 0.9.15

- **Eine Oberfläche statt zwei:** Der Umschalter Einfach/Werkstatt ist weg. Links stehen sechs Aufgaben: Öffnen, Reparieren, Färben, Formen, Teilen, Drucken.
- **Ränder glätten:** macht zackige Farbränder im ganzen Modell auf einmal glatt.
- **Rand nachziehen:** zwei Klicks auf einen welligen Farbrand, dazwischen verschwinden die Wellen, Rundungen bleiben.
- **Umranden:** Die Linie folgt von selbst dem Farbrand und läuft ruhig.
- **Ringe und Streifen:** auch schräg, auf Wunsch nur auf einer Farbfläche.
- **Hilfen überarbeitet:** Rundgang und das kleine „i“ passen zur neuen Oberfläche.

### Installieren (Windows 10/11)

1. `Spoolpop_…_x64-setup.exe` unten herunterladen.
2. Der Installer ist **noch nicht signiert**. Chrome oder Edge fragen deshalb nach („nicht häufig heruntergeladen“): **Behalten** wählen.
3. Windows zeigt „Der Computer wurde durch Windows geschützt“: **Weitere Informationen → Trotzdem ausführen**.
4. Wer sicher gehen will: Die Prüfsumme in der `.sha256`-Datei muss zu `Get-FileHash <Datei>` in PowerShell passen.

Spoolpop läuft komplett auf deinem Rechner und baut keine Verbindung ins Internet auf. Siehe [Datenschutz](../../blob/main/DATENSCHUTZ.md).
Fehler gefunden? Bitte [hier melden](../../issues/new/choose).

### What's new since 0.9.15

One interface with six tasks instead of two modes, smoothing of jagged color edges, retracing a single edge with two clicks, outlines that follow color edges, slanted rings and stripes, updated in-app help.

### Install (Windows 10/11)

The installer is **not signed yet**. Your browser may warn about an uncommon download (choose *Keep*), and Windows SmartScreen shows "Windows protected your PC" (click *More info → Run anyway*). Spoolpop makes no internet connections. See [Privacy](../../blob/main/PRIVACY.md).
