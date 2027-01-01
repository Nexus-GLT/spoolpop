**Beta / Vorabversion** – zum Ausprobieren, ohne Gewähr. / *Beta pre-release – for testing, no warranty.*

### Neu in 0.9.23

- **Farben auf mehreren Platten:** Eine neue Farbe auf einer Platte hat in 0.9.22 Objekte auf anderen Platten umgefärbt. Das ist behoben. Bitte aktualisieren.
- **Weniger auf einmal:** ein Startbild mit zwei Karten, zuerst nur die beliebtesten Farben, weniger Werkzeuge je Aufgabe.
- **Füllen:** hält jetzt an Kanten. Auf Wunsch füllt es gleiche Farben oder das ganze Teil.
- **Beschädigte Modelle:** werden beim Öffnen geheilt, Schneiden und Reparieren klappen viel öfter.
- **„Passend machen“:** hilft, wenn ein Modell zu groß für die Platte oder winzig ist.
- **Große Modelle:** lassen sich deutlich flüssiger drehen.

### Neu in 0.9.22

- **Modelle robuster öffnen:** Beschädigte und übergroße Dateien bringen jetzt eine klare Meldung. Bitte aktualisieren.
- **Grenzen:** Dateien bis 1 GB und 20 Millionen Dreiecke, 3MF bis etwa 11 Millionen.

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

### What's new in 0.9.23

Fixes a bug in 0.9.22 where choosing a new color on one plate recolored objects on other plates. Please update. Also: a simpler start screen and color list, fill that stops at edges, automatic healing of damaged models, a "make it fit" hint for models that are too large or tiny, and smoother rotation of large models.

### What's new in 0.9.22

More robust opening of damaged or oversized model files, with clear messages. Please update. Limits: 1 GB and 20 million triangles per file, about 11 million for 3MF.

### What's new since 0.9.15

One interface with six tasks instead of two modes, smoothing of jagged color edges, retracing a single edge with two clicks, outlines that follow color edges, slanted rings and stripes, updated in-app help.

### Install (Windows 10/11)

The installer is **not signed yet**. Your browser may warn about an uncommon download (choose *Keep*), and Windows SmartScreen shows "Windows protected your PC" (click *More info → Run anyway*). Spoolpop makes no internet connections. See [Privacy](../../blob/main/PRIVACY.md).
