# Spoolpop (früher Tintiq, davor Farb-Werkstatt)

Desktop-Programm zum Einfärben von 3D-Modellen für den Bambu Lab H2C (2 × AMS 2 Pro, 8 Filamente).
Entwicklungs-Tagebuch: was in welcher Version dazukam (Deutsch). Für Nutzer siehe [README](../README.md).

Aufbau: Tauri 2, Rechenkern in Rust, Oberfläche in TypeScript mit three.js.

## Browser-Fassung für iPad und iPhone (in Arbeit)

Dieselbe Oberfläche wie im Programm, nur ohne Tauri. Der Rechenkern läuft als WebAssembly im Browser, kein Server rechnet mit.

- `app/web-kern/`: Rechenkern mit denselben Befehlen wie `src-tauri/src/main.rs` (ein Test vergleicht die Listen).
- `app/src/web/`: ersetzt die Tauri-Pakete (`vite.config.ts`, `--mode web`). Dateien liegen in der Ablage des Browsers, hinaus gehen sie nur über „Teilen“ oder „Sichern“. `offline.js` lässt die Seite ohne Internet starten.
- `app/src/touch/`: `gesten.ts` macht aus Fingern und Stift Mausbewegungen, `anordnung.ts` und `touch.css` verteilen dieselben Knöpfe für iPad und iPhone, `worte.ts` schreibt Texte von Maus auf Finger um. Auf kleinen Schirmen gilt: erst eine Funktion aussuchen, dann verschwinden alle Menüs bis „Fertig“. Die Werkzeuge bleiben unverändert.
- Im Rechenkern deshalb außerhalb von Tests kein `Instant::now()` und keine Dateizugriffe auf Rechenwegen: Beides gibt es im Browser nicht.
- Bauen: einmal `rustup target add wasm32-unknown-unknown`, dann in `app/`: `npm run web:build`. Prüfen: `werkzeuge/web-klicktest.cjs` (Aufruf steht oben in der Datei). Zufallsklicks: `werkzeuge/web-zufall.cjs`.
- Große Modelle: Der Speicher des Rechenkerns wächst nur, er schrumpft nie. Deshalb zählt die Spitze. 3MF-Netze liest `kern/src/netztext.rs` direkt aus dem Text (der XML-Leser bekommt nur das Gerippe), geschrieben werden sie stückweise. Bei 2 Mio. Dreiecken braucht die Seite im nachgestellten iPhone rund 1,1 GB. Ab 2,5 Mio. wird vorher gefragt (`src/web/groesse.ts`). Beendet das Gerät die Seite beim Öffnen, steht beim nächsten Start der Grund da.
- Noch offen: Probe in echtem Safari, große Modelle auf dem iPhone, Stimme der Vorführungen (Sätze über die Maus bleiben stumm und stehen nur da).

## Härtetest (ab 26.12.2026, in 0.9.23)

- **Kaputte Modelle:** `python3 werkzeuge/haertetest/kern.py` (im Ordner `app`) erzeugt 480 schwierige Modelle und schickt
  sie durch alle Werkzeuge des Rechenkerns, `oberflaeche.py` durch die Werkzeuge der Oberfläche. Geprüft wird nach jedem
  Schritt: Netz geschlossen, keine Kante doppelt, alle Zahlen gültig, „Zurück“ stellt den alten Stand her. Erster Lauf
  411 Fehler, danach 0. Mit `[von]` lassen sich neue, noch nie benutzte Modelle nehmen.
- **Heilen beim Öffnen** (`kern/src/heilen.rs`): doppelte und verdrehte Dreiecke, offene Nähte und Berührkanten.
- **Bedienung:** alte Absagen verschwinden beim Werkzeugwechsel, Hinweis bei Modellen, die nicht auf die Platte passen
  oder winzig sind. Stürzt eine Rechnung ab, kommt eine Meldung (`rechnen` in `src-tauri/src/main.rs`).

## Farben auf mehreren Platten (01.01.2027, in 0.9.23)

- **Fund von Christian:** Wer auf einer Platte eine neue Farbe wählte, färbte Objekte auf anderen Platten um. Die Suche nach
  einem freien Filamentplatz sah nur die sichtbare Platte (`ansicht.statistik()`), Plätze gelten aber für die ganze Datei.
- Jetzt entscheidet `app/src/plaetze.ts` über freie Plätze und zählt alle Platten und fein gemalte Stellen. Auch beim
  Färben von Scans bleiben die Farben anderer Teile stehen. Wer einen Platz neu belegt, soll immer dort fragen.
- „Überall tauschen“ tauscht weiter im ganzen Modell und sagt jetzt dazu, wenn das andere Platten mit betrifft.

## Unter echtem Windows durchgespielt (26.12.2026, in 0.9.23)

- **Testwerkzeug** `app/werkzeuge/windowstest`: bedient die gebaute `spoolpop.exe` automatisch, ohne Installation. Erster
  Lauf: Aufgaben, 480 Modelle, 30 Vorführungen und 42 Zufallsläufe ohne Absturz und ohne Hänger.
- **Schneiden beschädigter Modelle:** Überkreuzt sich der Schnittrand, schließt ein letzter Versuch die Fläche trotzdem
  dicht (`nachsichtig_fuellen` in `kern/src/schneiden.rs`), ohne Stifte und mit einem Hinweis.
- **Klick auf die Oberseite** beginnt den waagerechten Schnitt in der Mitte des Teils (`src/schnittstart.ts`), vorher traf
  die Ebene dort nichts.
- **Drehen großer Modelle:** höchstens einmal je Bild zeichnen, auch wenn die Maus sich öfter meldet, und fein bemalte
  Stellen in höchstens etwa 1.500 Gruppen zeichnen (`stueckGroesse` in `src/ansicht.ts`), vorher waren es bis zu 12.000.
- **Seitenleisten:** Unter Windows nehmen Rollbalken Platz weg, dadurch waren Knöpfe abgeschnitten. Jetzt schmale
  Rollbalken und umbrechende Knopfreihen.

## Weniger auf einmal (26.12.2026, in 0.9.23)

- **Füllen** hat drei Weiten: „Bis zur Kante“ (Knick ab 25°, Voreinstellung), „Gleiche Farbe“ (Voreinstellung bei
  mehrfarbigen Modellen) und „Ganzes Teil“ (`Fuellweite` in `src/malen.ts`, `ganzesTeil` in `src/fuellen.ts`).
- **Ein Startbild** mit zwei Karten. Nach dem Drucker fragt Spoolpop erst beim ersten Speichern oder Drucken.
- **Farben:** zuerst die im Modell und zwölf beliebte, die ganze Palette hinter „Alle Farben zeigen“.
- **Modell-Check** als eine Zeile mit „Reparieren“ und „Ansehen“ (`schmaleZeile` in `src/modellcheck.ts`).
- **Seltene Werkzeuge** stehen je Aufgabe hinter „Mehr“ (`UNTER_MEHR` in `src/main.ts`), freie Schnitte unter „Mehr Arten“.
- **„Passend machen“** verkleinert zu große Modelle auf die Platte, winzige wachsen auf 5 cm.

## Stand: 0.9.23

- **Modelle robuster öffnen** (0.9.22): Beschädigte und übergroße Dateien bringen eine klare Meldung. Grenzen: Datei 1 GB,
  20 Mio. Dreiecke (3MF etwa 11 Mio.), 1.000 Druckplatten, 100.000 Einzelteile (`kern/src/grenzen.rs`). Texturen und
  Materialdateien lädt Spoolpop aus dem Ordner des Modells und seinen Unterordnern.
- **Hilfen nachgezogen** (0.9.21): Vorführungen für „Rand nachziehen“ und „Ränder glätten“, Texte an die sechs
  Aufgaben angepasst. Ein Test prüft, dass jedes Werkzeug mit Knopf eine Vorführung und jeder Satz einen Ton hat.
- **Umranden** (0.9.20): Linie folgt dem Farbrand und wird geglättet (`src/umranden.ts`).
- **Rand nachziehen** (0.9.18/0.9.19): zwei Klicks auf einen Farbrand nehmen die Wellen weg (`src/randgerade.ts`).
- **Eine Oberfläche** (0.9.17) statt Einfach und Werkstatt: Öffnen, Reparieren, Färben, Formen, Teilen, Drucken.
- **Ränder glätten, Ringe schräg, Streifen, Magnet und Hilfslinien** (0.9.16).

## Stand: 0.9.15

- **Schneller** bei großen Markierungen an Kanten (Prüfstand 15 s → 8 s): „Glatt direkt auf die Fläche“ kommt
  nach den anderen Füllungen dran (keine zweite große Füllung mehr), der erste Durchgang sucht keine heile Stelle,
  wenn ohnehin ein zweiter folgt, und die Kreuzungsprüfung (`kreuzungen` in `src/diagnose.ts`) sortiert Dreiecke
  ganz auf einer Seite der anderen Ebene vorab aus.
- **Große Dellen:** nahe der Unterseite gehen Füllungen nicht tiefer als die Stelle vorher; „Kanten weiter“ auch
  in ebener Fläche, wenn sonst nichts hilft; wenige Kreuzungen in Innenecken werden geglättet statt den Vorschlag
  zu verwerfen (`entknoten`).
- **Für die Beta:** Sicherheitsregel für Webinhalte (CSP in `tauri.conf.json`), kein „Öffnen mit“ mehr für .usdz,
  Liste aller fremden Bausteine mit Lizenztexten (`public/DRITTLIZENZEN.txt`, erzeugt mit
  `node werkzeuge/drittlizenzen.mjs` nach `cargo fetch`, im Fenster „Über Spoolpop“ aufklappbar; ein Test meldet,
  wenn sie nicht mehr zu den Versionen passt).
- Grenze: auf stark gegliederten Formen wie dem Baum bleibt Reparieren bei großen, tiefen Dellen schwach.

## Stand: 0.9.14

- **Große tiefe Dellen** (`src/heilerrand.ts`, `grosseDelle`): Liegt der Rand der Markierung noch in der
  Mulde, sucht die Stelle in Ringen weiter draußen (½ bis 16 × Pinselweite) die heile Fläche, passt eine
  Ebene an und, wo nötig, Seitenflächen mit runden Kanten (`Kantenflaeche`). Dann wächst sie in zwei
  Stufen (Kern, Saum) bis dorthin. Proben flächengleich über die Dreiecke (`flaechenProben`), damit feine
  Rundungen nicht die Ebene verfälschen.
- **Zweiter Durchgang** (`Reparatur.rechnen`): Hilft mit der großen Stelle kein Vorschlag, wird wie in
  0.9.13 gerechnet und das Bessere genommen. Hilfreiche Vorschläge stehen dann nach Rest sortiert.
- Grenze: auf stark gewölbten Flächen (Baum) bleibt es wie vorher; Rechenzeit bis etwa 13 s bei sehr
  großen Markierungen an Kanten.

## Stand: 0.9.13

- **Neuer Name Spoolpop.** Der Bezeichner `com.nexusglt.farbwerkstatt` und die Ordner im Repo bleiben.
  Beim ersten Start wird aus Dokumente\Tintiq der Ordner Dokumente\Spoolpop (`kern/src/umzug.rs`; geht
  das Umbenennen nicht, wird kopiert). Sicherung und „Zuletzt geöffnet“ finden ihre Dateien danach dort.
  Die alte Tintiq wird nicht von selbst deinstalliert.
- **Maskottchen** (`src/maskottchen.ts`): steht bei „Zeig's mir“ und im Rundgang unten links, der Satz ist
  seine Sprechblase. Mund nach Lautstärke (Kopie des Tons über `captureStream` an einen AnalyserNode,
  sonst im Takt), Pupillen folgen der Hand. Auch neben der Frage beim ersten Start.
- **„Schicht für Schicht“** fällt weg, wenn die geknickten Kanten um mehr als die Weite der Stelle
  länger werden oder es über 0,3 mm vorsteht (`verknittert` in `src/vorschlaege.ts`).

## Stand: 0.9.12

### Teil 1: Reparatur-Vorschläge

- „Kaputte Stelle anmalen“ erkennt jetzt Lage und Art (`src/diagnose.ts`), z. B. „Erkannt: Delle
  oben auf der Form“, und zeigt höchstens vier passende Bildchen mit je einem Satz Begründung, das
  beste mit „Empfohlen“ (`src/vorschlaege.ts`). Arten: Rund weiter, Flach, Kanten weiter, Wie die
  heile Seite, Schichten-Automatik, Ausbessern, Glätten. Was sich kreuzt oder umklappt, fällt weg.
- Reihenfolge: Grundrang je Fehler und Umgebung, davon ab: Knick am Rand und Größe der Änderung.
- Schichten-Automatik (`src/schichtautomatik.ts`): nur an steilen Stellen, höchstens 240 Schichten,
  mit heiler Schicht darunter oder darüber. Rechnet mit `stapelRechnen`, legt die Punkte der
  Füllung dann waagerecht auf die neuen Umrisse. Bewusst nicht über `schichten_ersetzen` im Kern:
  Das tauscht das ganze Modell aus, die anderen Bildchen passten danach nicht mehr dazu.
- Schichten → Reparieren (von Hand ziehen) gibt es nur noch in der Werkstatt. Ist die angemalte
  Stelle eher flach, führt dort „Vorschläge zeigen“ mit derselben Markierung zu den Vorschlägen.
- Stelle an der unteren Kante (z. B. schräge Beine auf der Platte): Die mit angemalte Unterseite gilt
  als heil und bleibt liegen. Lässt sich die Stelle nicht neu füllen, weil sie um Kanten herumgeht,
  verschiebt „Schicht für Schicht“ die vorhandenen Punkte waagerecht (`aufSchichtenSchieben`).
  Eine abgerundete oder schräge Unterkante (bis gut 3 mm hoch) behält ihre Form und wandert nur mit.
- „Übernehmen“ und „Verwerfen“ bleiben unten in der Leiste stehen, auch wenn man scrollen muss.
- Lange Rechnungen laufen in Häppchen (`src/schritte.ts`), damit Balken und „Abbrechen“ reagieren.

### Teil 2: Fehler melden

- Knopf „Fehler melden“ unten rechts in beiden Modi. Packt eine ZIP-Datei nach
  Dokumente\Spoolpop\Fehlerberichte. Verschickt wird nichts. Inhalt: `bericht.txt` (Version,
  Beschreibung, letzte 200 Schritte), `protokoll.txt` (Meldungen und Fehler), `zustand.json`
  (Werkzeug, Kamera, Vorschläge), `leiste.txt` (Text der linken Leiste), `ansicht.png` (Bild des
  Modells, ohne die Leisten), `modell.3mf`, die Originaldatei (bis 25 MB), `markierung.json` (die
  angemalte Stelle), `rechenkern.txt` (Abstürze im Kern), `letztes-mal.txt` (nach einem Absturz).
- Ordnernamen werden gekürzt, getippter Text steht nur als Zahl der Zeichen darin.
- Bei einem unerwarteten Fehler erscheint der Knopf auch in der Meldung.

### Teil 3: Modell-Check beim Öffnen

- Nach dem Öffnen sucht ein Worker im Hintergrund (`src/pruefung.ts`, `src/pruefWorker.ts`) nach
  Löchern, Zacken, losen Krümeln, dünnen Wänden und Stücken, die in der Luft hängen. Findet er
  etwas, geht eine kleine Karte auf (`src/modellcheck.ts`), die Stellen sind rot im Modell. Klick
  zeigt die Stelle groß, „Beheben“ malt sie an und zeigt die Vorschläge. Abschalten in der Karte,
  jederzeit neu starten mit „Modell-Check“ unten rechts. Bei Scans bleibt „Scan aufräumen“ zuständig.
- Dünn heißt: stehende Wand unter 0,8 mm (zwei Bahnen der 0,4er Düse), liegende Fläche unter
  0,4 mm. Was an einem anderen Stück anliegt oder darin steckt, zählt mit ihm zusammen. Der Spalt
  zwischen zwei Stücken ist keine Wand.
- Zacken: nur eine einzelne Spitze, die aus einer Fläche ragt. Scharfe Kanten, Kegel und Ecken
  gehören zur Form. Krümel: höchstens 3 mm oder 2 % des Modells, größere Stücke sind Absicht.
- Neue Hilfen: „Dicker machen“ (dünne Wand auf 0,9 mm), „Wegnehmen“ (dünner Fetzen, der frei absteht,
  `src/wegnehmen.ts`; empfohlen bis 3 mm Breite oder unter 0,1 mm Dicke), loses Stück wegnehmen, ganzes Objekt auf
  die Platte stellen. Offener Boden und große Löcher gehen zu „Ausbessern“.
- Tempo: 5,2 Mio. Dreiecke in gut 6 s (gemessen ohne Oberfläche auf dem Server).

### Teil 4: Ampel vor dem Drucken

- „Drucken“ (Werkstatt: „In Bambu Studio öffnen“) prüft vorher sechs Punkte (`src/ampel.ts`): passt
  auf die Platte, lose Stücke, Löcher, dünne Wände, Überhänge, Farbwechsel. Alles grün: Es geht
  ohne Nachfrage weiter. Sonst zeigt ein Fenster die Lichter, jeder Punkt mit einem Knopf, der hilft.
- „Trotzdem drucken“ geht immer. Zu denselben Punkten fragt Spoolpop erst wieder, wenn sich die Form
  geändert hat. Klappt die Prüfung selbst nicht, wird trotzdem gedruckt.
- „Stützen einschalten“ setzt in der gespeicherten Datei `enable_support` (gilt für dieses Modell,
  auch bei „Speichern unter …“). Art und Winkel bleiben wie in den Druckeinstellungen.
- Grenzen: Überhang über 2 cm² steiler als 45°; Spülabfall über 15 g und über dem halben Gewicht
  des Modells (geschätzt mit 0,2–0,5 g je Wechsel).

### Teil 5: Rundgang beim ersten Start

- Nach der Druckerwahl beim allerersten Start bietet Spoolpop einen Rundgang an. Das Maskottchen und die Hand aus „Zeig's
  mir“ (`src/vorfuehrung.ts`, Drehbuch `rundgang`) zeigt am Pilz zum Üben Drehen, Reparieren, Färben,
  die übrigen Gruppen, Zurück, Modell-Check, Drucken und die kleinen (i)-Knöpfe. Danach ist alles
  Gemalte wieder weg.
- Gefragt wird einmal. Wer mit einer Datei startet, wird beim nächsten Start ohne Datei gefragt.
  Jederzeit: Knopf auf der Startseite (Einfach) oder „Spoolpop“ unten rechts → „Rundgang ansehen“.
- Danach steht alles wieder wie vorher: Modus, Gruppe oder Aufgabe, Werkzeug und Markierung.
- Die Tondateien `public/zeigen/rundgang-0.mp3` bis `-8.mp3` gehören zu den Sätzen in
  `src/vorfuehrung-texte.json`. Neu erzeugen: `werkzeuge/zeigen-stimme.py … 1.15 rundgang`.

## Stand: 0.9.2 Werkstatt-Modus Werkzeug für Werkzeug vereinfacht

- **Bereich**: Nach dem Markieren fünf große Aktionen (Färben mit …, Glätten, Neu füllen,
  Heben oder senken, Abtrennen). Erst nach der Wahl erscheinen deren Einstellungen, oben ein
  Zurück-Pfeil zur Wahl. „Neu füllen“ rechnet beim Klick gleich los. Nach Übernehmen oder
  Verwerfen geht es zurück zur Wahl. Abtrennen mit Stecken | Kleben statt Häkchen. Unten
  „Alles andere markieren“ und „Markierung weg“. Sichtbare Bedienelemente nach dem Markieren:
  8 statt 32, die Leiste passt wieder auf den Bildschirm.
- **„Mehr“ für Seltenes**: Pinsel (Kugel, Dreieck), Kneten (Rund, Eckig), Körper (Richtung,
  Einsinken), Objekt (Winkel), Schneiden (schräg schneiden), Nach Farbe/Schneiden (Farbtiefe,
  Luft am Stift). Ist dort etwas gewählt, bleibt „Mehr“ offen.
- **Fachwörter**: Spannung heißt Wölbung (100 % folgt dem Rand), Einlage heißt Farbtiefe, Spiel
  heißt Luft am Stift. Nach Farbe und Schneiden haben Stecken | Kleben wie im Einfach-Modus.
- **Fehler behoben**: Beim Körper „Text“ wurde jeder Buchstabe doppelt so langsam wie der
  vorige (11. Buchstabe 11 s), weil sich bei jedem Auffrischen neue Zuhörer anmeldeten.

## Stand: 0.9.1 Durchsicht des ganzen Programms

Maßstab wie bei 0.9.0: Erstnutzer ohne Anleitung, die meisten klicken lieber, als Tasten zu lernen.

- **Werkstatt in vier Gruppen** (links): Ansehen (Ansicht, Objekt), Färben (Pinsel, Füllen),
  Formen (Kneten, Körper, Biegen), Auswählen und Trennen (Bereich, Nach Farbe, Schneiden). Ein
  Klick auf die Gruppe nimmt das zuletzt benutzte Werkzeug. Neues Werkzeug **Objekt** (Taste O):
  Ziehen schiebt Objekte über die Platte, darunter Drehen, Kippen, Hinlegen, Stück löschen. In
  „Ansicht“ dreht Ziehen jetzt immer nur die Ansicht.
- Ring ist eine Pinselspitze **Rundherum**, die Pipette ein **Rechtsklick** beim Malen und
  Füllen (rechts ziehen verschiebt weiter die Ansicht). Ebnen und Ecke ergänzen sind weg (Neu
  füllen kann beides).
- **Jede Taste hat einen Knopf**: Malen ⇄ Radieren bzw. Heraus ⇄ Hinein (statt Umschalt),
  Bereich: Letzter Punkt weg, Schließen, Abbrechen; Heile Stelle übertragen: Pfeile zum
  Feinschieben und Drehen, „Beim nächsten Klick neu ausrichten“; Biegen: Nadel raus; Ansehen:
  Aufschneiden (Regler, auch Alt+Rad), Drehpunkt setzen; Schneiden: Waagerecht, Entlang einer
  Linie (ohne Umschalt), Dünnste Stelle; Objekt: Stück löschen (statt Entf). Symbole überall
  Lucide.
- **Ein Satz je Werkzeug** oben unter den Werkzeugen, Tasten nur noch im Tooltip. Tooltips der
  Werkzeuge mit Vorher-Nachher-Bildchen (`app/src/tipps.ts`). Der nächste Schritt leuchtet
  (Schließen, Schneiden, Übernehmen, Hinzufügen, Zum Drucken auslegen, Öffnen). Meldungen nennen
  Knöpfe statt Tasten („Zurück“ statt Strg+Z). Dreiecke (Zahl, Netz) nur mit „Dreiecke zeigen“.
- **Druckerwahl beim ersten Start**: H2C, wie viele Farben auf einmal (ohne AMS 1, ein AMS 4,
  zwei AMS 8). Danach richten sich die Plätze rechts und die Vorgabe beim Scan. Ändern über den
  Knopf „H2C · n Farben“ rechts oben.
- **Bambu-Farbpalette**: Knopf an jedem Platz rechts, Art (PLA Basic, PLA Matte, PLA Silk,
  PETG HF) und Farbe wählen (`app/src/palette.ts`). Beim Speichern bekommt ein umbelegter Platz
  die Druckeinstellungen eines Platzes mit genau diesem Filament (Temperaturen usw.); gibt es
  keins, sagt ein Hinweis, dass in Bambu Studio das Filament zu wählen ist.
- **Scan**: große Knöpfe Einfarbig / 4 Farben / 8 Farben (Vorgabe aus der Druckerwahl, der
  Regler „Genau“ bleibt in der Werkstatt). „Passende Bambu-Filamente wählen“ (Standard): jede
  Scanfarbe bekommt das ähnlichste Filament aus PLA Basic und Matte (Lab-Abstand, keins doppelt),
  die Plätze 1, 2, … werden damit belegt.
- **Beim Speichern** statt eigener Abschnitte: Mini-Inseln werden gesucht, gefundene rot gezeigt
  mit „Nachbarfarbe geben und speichern“, „So speichern“ oder „Erst ansehen“. Bei Bambu-Projekten
  wird einmal gefragt, ob die Druckeinstellungen der Datei oder die eigenen gelten.
- Trennen (aus Christians Test von 0.9.0): nach jedem Trennen gehen die Stücke auf 30 %
  auseinander. Im Einfach-Modus **Stecken | Kleben** und **Auf die Platte legen** ⇄
  **Zusammensetzen** (Umschalten statt Regler). Schneiden versucht es um 0,05 bis 0,25 mm
  verschoben noch einmal, wenn ein Stück genau an der Stelle nicht dicht würde.
- Bekannt: „An der dünnsten Stelle“ findet am Beispiel-Pilz nichts (der Hut ist breiter als der
  Rest, das Verfahren sucht Ohren, Köpfe, Äste). Bleibt so (Christian 09.12.).

## Stand: 0.9.0 Einfach-Modus

Maßstab: Ein Zehnjähriger soll damit reparieren, färben, ein bisschen formen, Scans einlesen
und trennen können, ohne Anleitung und ohne Tastenkürzel.

- Oben der Umschalter **Einfach | Werkstatt** (gemerkt, Start im Einfach-Modus). Die Werkstatt
  ist das Programm wie bisher. Im Einfach-Modus stehen links fünf Aufgaben mit je drei großen
  Knöpfen, darunter ein Satz, was jetzt zu tun ist:
  - Öffnen: Modell öffnen, Scan einlesen, Beispiel ausprobieren (ein Pilz zum Üben mit Delle,
    Loch, Zacken und losem Krümel; liegt im Programm und wird unter
    Dokumente\Farb-Werkstatt\Beispiel abgelegt, erzeugt von `app/werkzeuge/beispiel-pilz.py`).
  - Reparieren: **Kaputte Stelle anmalen** (der Pinsel malt den Bereich, Lücken darin schließen
    sich von selbst, „Wegnehmen“ radiert), dann „Vorschläge zeigen“: bis zu drei Bildchen
    (Rund weiter = Glatt, Kanten weiter oder Flach, Wie die heile Seite = Heile Stelle
    übertragen, die Stelle dafür sucht das Programm selbst: gespiegelt links/rechts,
    vorne/hinten und halb gedreht). **Glätten** (Pinsel). **Ausbessern**: Krümel, Löcher und
    Zacken im ganzen Modell suchen und rot zeigen (wie Scan aufräumen, jetzt für jedes Modell).
  - Färben: Malen, Füllen (hält an Kanten), Radieren; große Farbfelder.
  - Formen: Kneten (Ziehen, Drücken, Glätten, Gummi), Form dazu (Körper, Größe mit − und +),
    Biegen.
  - Trennen: Nach Farbe, Gerade, An der dünnsten Stelle; „Stück löschen“ (Papierkorb statt
    Entf); „Zum Drucken auslegen“ leuchtet, sobald etwas getrennt ist.
- Oben große Knöpfe Zurück/Vor und **Drucken** (= In Bambu Studio öffnen). Beim ersten Start
  drei Karten: Modell öffnen, Scan einlesen, Beispiel.
- Im Einfach-Modus gehen nur Strg+Z/Y/O/S, Esc, Enter und die Zahlen 1–8, alles andere per
  Knopf. Fachkram (Maße, Spitzen, Einlage, Fang, Ansichtsknöpfe …) ist ausgeblendet
  (`data-nw` im HTML), beide Seitenleisten bleiben stehen. Auch in der Werkstatt sind die
  Leisten jetzt standardmäßig fest (die Nadel blendet sie auf Wunsch aus).
- Strich-Symbole aus Lucide (ISC) statt Emoji in der Werkzeugleiste (`src/symbole.ts`).
- Zacken: Punkte, an denen die Dreiecke zusammen weniger als 100° Winkel haben (glatte Fläche
  360°, Würfelecke 270°), mit geschlossenem Fächer; werden auf die Mitte der Nachbarn gesetzt.

## Schritt 4c (0.8.12: Biegen hängt nicht mehr an fein reparierten Teilen)

- Fehler aus Christians Test von 0.8.11: Am reparierten X (254.000 Dreiecke, viele winzige,
  schiefe Dreiecke) legte das Biegen über 8.000 Knoten an. Das dichte Gleichungssystem
  (Cholesky, wächst mit der dritten Potenz) lief sich tot, das Programm fror ein. Das war schon
  in 0.8.10 so, fiel aber erst mit dieser Datei auf.
- Knoten liegen jetzt nur noch dichter als ρ, wenn ihre Normalen fast entgegengesetzt sind
  (dünne Wände vorn und hinten), nicht schon bei „etwas anderer“ Richtung. Am reparierten X 189
  statt 8.298 Knoten, am Original 330 statt 374.
- Sicherung: Mehr als 1.200 Knoten → gröber legen; reicht das nicht, sagt das Programm, dass
  sich das Teil nicht biegen lässt, statt einzufrieren. Der Boden zählt nur in Stücken mit
  Nadel, die übrigen rechnen nicht mit.
- Prüftest: jedes dritte Dreieck verkehrt herum (Normalen kreuz und quer) ergibt 481 statt
  20.994 Knoten.

## Schritt 4c (0.8.11: Festhalten beim Biegen, Gitter entfernt)

- Eine haltende Nadel (jede außer der, an der gerade gezogen wird) hält jetzt auch ihre Richtung
  und zwei Ringe Nachbarknoten (am X etwa 2 cm), wo sie gerade sind. Vorher drehte sich das
  Stück um eine haltende Nadel wie um einen Nagel (am Stab gemessen 18°), jetzt bleibt es dort
  stehen und biegt sich dazwischen (`Biegung.halten`, Knoten mit fester Drehung lässt der
  Drehschritt aus). Am X mit einer Nadel in der Mitte: rechter Arm 29 mm gezogen, der linke
  bewegt sich noch 2,8 mm (vorher 8,4 mm).
- Die Unterseite hält auch bei Teilen, die nicht auf der Platte stehen (etwa auf einem anderen
  Teil): die Knoten bis 0,5 mm über dem tiefsten, bei einem runden Fuß auch deren Nachbarn
  (`sockelFinden`). So biegt schon eine einzelne Nadel, statt das ganze Teil zu verschieben.
- Das Werkzeug „Gitter“ (Taste U, Füllen und Verbiegen) ist entfernt (Entscheidung nach dem Test
  von 0.8.10): Biegen, Gummi und Bereich → Neu füllen ersetzen es. Weg sind `src/gitter.ts`,
  `src/gitterwerkzeug.ts` und ihre Tests.
- Prüftests: haltende Nadel hält ihr Stück (unter 0,3 mm statt über 0,8 mm), Unterseite auf der
  Platte wie schwebend, eine Nadel biegt eine schwebende Säule. Am X geprüft (auf der Platte mit
  zwei Nadeln, angehoben mit einer Nadel).

## Schritt 4c (0.8.10: Biegen mit Nadeln und Gummi-Ziehen)

- Neues Werkzeug „Biegen“ (Taste N, `src/biegewerkzeug.ts`, Rechnung in `src/biegen.ts`): Klick
  aufs Modell steckt eine Nadel, Ziehen an einer Nadel biegt das Teil, die anderen halten fest,
  Rechtsklick zieht eine heraus. Was auf der Druckplatte steht, bleibt stehen (dort halten
  unsichtbare Nadeln), nichts geht unter die Platte. Übernehmen (Enter), Gerade richten, Verwerfen
  (Esc); ein anderes Werkzeug übernimmt auch, Strg+Z nimmt es zurück.
- Verfahren: Verformungsgraph mit etwa 400 Knoten auf der Fläche (Sumner, Schmid und Pauly 2007,
  Knoten gehören zum entlang der Fläche nächsten Knoten, so hängen fast berührende Beine nicht
  aneinander), dazu „so starr wie möglich“ (ARAP nach Sorkine und Alexa 2007, selbst geschrieben):
  abwechselnd neue Lagen aus einem einmal je Nadelsatz zerlegten Gleichungssystem (Cholesky) und
  die beste Drehung je Knoten (Kabsch). Jeder Netzpunkt folgt seinen vier nächsten Knoten. Beim
  Ziehen zeigt eine schnelle Vorschau die Lagen und die mitgedrehten Normalen, beim Loslassen
  wird alles genau gerechnet.
- Formen hat eine vierte Art „Gummi“: wie Greifen, aber weit (Standard 40 mm, eigene Größe je
  Art) und ganz weich auslaufend. Das Gewicht hängt vom Weg über die Fläche ab, nicht vom Abstand
  durch die Luft: Die Rückseite einer dünnen Wand oder ein Bein daneben gehen nicht mit.
- Prüftests: beste Drehung (auch flache Nachbarschaft), eine Nadel verschiebt starr und ein Stück
  ohne Nadel bleibt, Stab biegen ohne Längen zu ändern (unter 4 %), Gummi über die Fläche statt
  durch die Luft. Am XMAS-Modell geprüft (X, S).

## Schritt 4c (0.8.9: Kopierstempel und Naht ausrichten)

- „Heile Stelle übertragen“ arbeitet jetzt wie ein Kopierstempel (`src/bereichwerkzeug.ts`,
  `Formung.stempelLage`/`stempelUmriss`/`gegenstueckSchieben` in `src/formen.ts`): Der Umriss des
  Bereichs folgt orange dem Mauszeiger und liegt auf der Fläche, so sieht man vor dem Klick, welche
  Stelle übertragen wird. Vor dem ersten Klick bleibt „oben“ oben, danach behält der Stempel
  Drehung und Spiegelung bei, ein Klick rückt nur fein nach (`nachruecken`, ICP von der Lage aus).
  Umschalt+Klick sucht Drehen und Spiegeln neu. Pfeiltasten schieben das Muster um 1 mm (mit
  Umschalt 0,25 mm) in Bildschirmrichtung, Umschalt+Rad dreht um 5°.
- Naht ausrichten (`nahtAusrichten` in `src/gegenstueck.ts`): Rund um den Rand wird ein Streifen
  der echten Fläche mit der übertragenen verglichen (wie zwei Tapetenbahnen). Je Stelle am Rand
  wird eine Verschiebung in der Grundfläche gesucht, bei der Falte auf Falte trifft; Nachbarn
  dürfen sich nur wenig unterscheiden (kürzester Weg rundherum, grob und fein). Verschoben wird
  nur, wo der Streifen die heile Fläche überwiegend trifft und die Naht deutlich besser wird; wie
  weit, hängt davon ab, wie gut die Stelle insgesamt passt (höchstens dreimal die Abweichung).
  Nach innen läuft die Verschiebung harmonisch aus, `aufAbbildLegen` tastet die heile Fläche
  entsprechend versetzt ab. Musste weit verschoben werden, setzt die heile Fläche breiter ein.
- Geprüft: Baum (Naht 1,23 → 1,12 mm, obere Beule flacher), X und M unverändert gut (dort wird
  kaum verschoben). Test „Naht ausrichten“ mit versetzten Falten.

## Schritt 4c (0.8.8: Heile Stelle übertragen)

- Vierte Art beim Neu füllen: „Heile Stelle übertragen“ (`Formung.gegenstueckRechnen` in
  `src/formen.ts`, Rechenkern in `src/gegenstueck.ts`, Übertragen in `aufAbbildLegen` in
  `src/fuellung.ts`). Nach „Neu füllen“ klickt man ungefähr die Mitte einer heilen Stelle an, die
  so aussieht, wie es im Bereich aussehen soll. Eine Achse muss niemand angeben.
  - Einpassen: Das heile Band rund um den Bereich wird per ICP (Punkt-zu-Ebene, Huber-Gewichte,
    k-d-Baum über die Dreiecksmitten) auf die Fläche um den Klick gelegt. 12 Startdrehungen um die
    Normale, je mit und ohne Spiegelung, die besten drei genauer. Abweichung rundum = Median.
  - Übertragen: Die glatte Füllung bekommt die Höhen der heilen Fläche entlang ihrer eigenen
    Normalen (Strahl durch ein Dreiecksraster, Amanatides-Woo). Bei mehreren Treffern zählt der,
    der zu den Nachbarn passt (Breitensuche vom Rand), so bleibt die Fläche zusammenhängend. Was am
    Rand nicht passt, wird harmonisch nach innen ausgeglichen, die Einzelheiten setzen am Rand
    weich ein.
- Geprüft an X (anderes Bein, 0,16 mm), M (andere Seite, 0,23 mm) und Baum (andere Seite, 1,3 mm:
  Falten kommen, passen aber nur ungefähr). Rechenzeit 0,5 bis 1,5 s.
- Tests in `tests/gegenstueck.test.ts` (k-d-Baum, Strahl, Einpassen gedreht und gespiegelt,
  Höhen mit zweiter Lage).

## Schritt 4c (0.8.7: Bereich „Neu füllen“)

- Im Werkzeug Bereich: „Kaputte Stelle neu füllen“ (`Formung.bereichNeuFuellen` in
  `src/formen.ts`, Rechenkern in `src/fuellung.ts`). Die Dreiecke im Bereich werden
  herausgenommen, lange Randkanten geteilt, die Lücke in der Ebene trianguliert (Ohren schneiden,
  Delaunay mit festem Rand, gleichmäßiges Dreiecksraster) und neu gelegt. Drei Arten:
  - Glatt: biharmonische Fläche (CGLS über die Zeilen innen und am Rand; gedachte Punkte außen
    als Spiegelbild in der Ebene, so geht die Fläche mit der Richtung vom Rand weiter).
    „Spannung“ mischt zu Flach.
  - Flach: harmonisch (gespannte Haut).
  - Kanten fortsetzen: ebene Flächen rundherum (`ebeneFlaechen` aus dem Fang) und je Kante die
    Rundung von nebenan (Halbräume und gerundete Keile, gleiche Radien mit kugeligen Ecken);
    Kanten ganz im Bereich bekommen die kleinere Rundung der Nachbarkanten. Scharfe Kanten werden
    als gerade Linie aus Dreieckskanten gesetzt (keine Zacken). Passt das nicht, wird ein
    gleichbleibender Querschnitt gesucht (Richtung senkrecht zu allen Normalen, Kurve aus einem
    Schnitt durch die heile Fläche neben dem Bereich): so wird die gebogene Seite vom S gefüllt.
    Verkehrt herum liegende Dreiecke werden beim Ausgleichen verhindert bzw. danach gelöst.
- Vorschau: Art und Spannung lassen sich umstellen, Enter übernimmt, Esc verwirft. Die neuen
  Dreiecke sind danach der Bereich. Farbe je neuem Dreieck vom nächsten Dreieck draußen.
- Tests in `tests/fuellung.test.ts` (Zylinder, Leiste mit Rundung, Quader mit scharfer Kante,
  gemischte Radien, Querschnitt-Raster).

## Schritt 4c (0.8.6: Fang, Ansichtswürfel, 2D/3D, Punkte fixieren)

- Fang (`src/fang.ts`, Knopf „Fang an“ oben rechts, Taste E, Menü ▾ für Ecken / Kanten / Fläche):
  Punkte von Bereich, Schneiden und Gitter rasten beim Setzen und Ziehen an Ecken (auch
  Kreuzungen), Kanten, am Umriss (Maus knapp neben dem Modell) oder auf der Fläche ein. Scharfe
  Kanten über den Knick zwischen zwei Dreiecken (ab 30°), abgerundete Kanten und Ecken über die
  ebenen Flächen daneben (gleich gerichtete Dreiecke zusammengefasst, Schnittgerade zweier bzw.
  Schnittpunkt dreier Ebenen, eingerastet auf der nächsten Stelle des Modells). Verdeckte Punkte
  zählen nicht. Marke an der Maus: Quadrat = Ecke, Raute = Kante, Kreis = Fläche/Umriss.
- Rechtsklick auf einen Punkt (Bereich und Gitter) fixiert ihn (oranges Quadrat): er bleibt
  stehen, auch wenn Reihen oder der ganze Kasten mitgehen; noch ein Rechtsklick löst ihn.
- Ansichtswürfel (`src/wuerfel.ts`): dreht sich mit der Kamera; Klick auf Seite, Kante oder Ecke
  schaut von dort aufs Modell. Je Seite eine eigene `matrix3d` (WebKitGTK kann kein
  `preserve-3d`). ⌂ = Startansicht.
- 2D/3D (Taste P): 2D = fast parallele Ansicht (Öffnungswinkel 1°, Kamera weit weg), so lassen
  sich Punkte von vorne oder von der Seite ohne Perspektive schieben.
- Tests in `tests/fang.test.ts` und `tests/wuerfel.test.ts`.

## Schritt 4c (0.8.5: feines Gitter und Verbiegen)

- Gitter mit 2 bis 6 Punkten je Kante (Regler „Punkte je Kante“): Bézier-Volumen wie die
  Free-Form Deformation („Lattice“ in Blender, „FFD“ in 3ds Max). Mehr Punkte durch
  Graderhöhung (Form bleibt genau), weniger durch Abtasten. Verdreht-Prüfung über das Vorzeichen
  der Jacobi-Determinante an einem Raster.
- Füllen: Die Form geht durch die Punkte (aus den Punkten werden je Richtung die
  Bézier-Steuerpunkte interpoliert), so liegt die Füllung dort, wo man die Punkte hinlegt. Ein
  Punkt der Außenseite nimmt die Punkte dahinter mit (Kasten bleibt gleich dick). „Anlegen“ legt
  den Rand der Außenseite entlang der Blickrichtung auf die Fläche, das Innere überbrückt ihn als
  Coons-Fläche, die Tiefe geht entlang der mittleren Normale: so füllen sich auch runde Kanten
  (S im XMAS-Modell). Reihen in Blickrichtung rasten mit Umschalt/Strg nur quer zum Blick ein.
- Verbiegen (zweite Art im Werkzeug Gitter): Rahmen über ein Stück oder Klick fürs ganze Teil
  legt ein Gitter um die Punkte; Ziehen an Gitterpunkten verbiegt das Modell weich mit
  (`Formung.verbiegen` in `src/formen.ts`, gedehnte Kanten werden geteilt). Punkte in
  Blickrichtung hintereinander gehen zusammen, Strg+Klick wählt mehrere, Strg+Rad macht die
  gewählten enger/weiter, „Gerade richten“, Enter übernimmt als ein Schritt (Strg+Z), Esc verwirft.
  Tests in `tests/gitter.test.ts` und `tests/verbiegen.test.ts`.

## Schritt 4c (0.8.4: Gitter zum Auffüllen)

- Neues Werkzeug „Gitter“ (Taste U) für kaputte oder fehlende Stellen, ohne KI und ohne
  Formerkennung: Ziehen über die heile Fläche spannt einen Kasten auf (Klick = Würfel). Er liegt
  bündig auf der angeklickten Fläche und reicht „Tiefe“ mm ins Modell; die Außenseite setzt so die
  heile Fläche über die Delle fort. Ecken der Außenseite gleiten in dieser Ebene (an der Platte
  rasten sie bergab ein, Strg = an Modellecke, Umschalt = auf die Fläche), innere Ecken quer zum
  Blick, der ganze Kasten gleitet auf der Fläche, Strg+Rad skaliert um die Mitte der Außenseite.
- `src/gitter.ts`: Kasten aus acht Ecken, Seiten bilinear gerastert, an den Kanten verschweißt,
  Normalen nach außen, Warnung bei verdrehtem Kasten. Tests in `tests/gitter.test.ts`.
- „Füllen“ (Enter) gibt den Kasten über `koerper_hinzufuegen` als Teil „Füllung“ an das
  angeklickte Objekt; Bambu Studio vereinigt überlappende Teile eines Objekts beim Slicen.
  Strg+Z nimmt es zurück. Grenze: füllt nur, rundet nicht (gerundete Kanten werden eckig).

## Schritt 4c (0.8.3: Ecke am Buchstaben, Loch, Seitenleisten, Drehen)

- „Ecke ergänzen“ versucht zuerst „Profil fortsetzen“: Extrusionsrichtung aus den Normalen von
  Ring und Bereich, Querschnitte quer dazu außerhalb des Bereichs, Konsens-Profil (Stimmen über
  die Ankerpunkte am Bereichsrand), harmonische Parametrisierung (s, λ) des Bereichs und
  Abbildung auf das Profil. So kommen auch gerundete Kanten an Buchstaben wieder. Nur wenn das
  nicht passt, verlängert es wie bisher die ebenen Flächen (Ebenen innerhalb 25° zusammengefasst,
  Schutz gegen weite Ausreißer). Tests: abgeschrägte Würfelkante, Zylinder.
- „Ganz durch (Loch)“ (`bereichDurchstossen` in `src/bereich.ts`): Strahlen gegen die
  Durchstoßrichtung finden die Gegenseite, die Randschleife wird dort eingeschnitten, beide
  Flächen entfernt und mit einer geraden Röhre verbunden. Tests in `tests/durchstossen.test.ts`.
- Seitenleisten: beide blenden sich standardmäßig aus (links über den Werkzeugen, rechts am
  rechten Bildschirmrand), die Nadel hält sie fest (`localStorage` fw-leiste-links/-rechts).
- Objekt drehen und kippen (Werkzeug Ansicht): Klick wählt das Objekt, Winkel 15/45/90° oder
  frei, Drehen um z, Kippen um x/y, „Fläche auf die Platte legen“ (Normale der angeklickten
  Fläche nach unten). `objekt_drehen` im Rechenkern: nur echte Drehmatrizen, Drehung um die
  Mitte des Umrisses, danach Mitte in x/y und Unterkante wie vorher. Neuer Stand, Strg+Z.

## Schritt 4c (0.8.2: Wünsche aus dem Test von 0.8.0/0.8.1)

- Bereich: Punkte lassen sich mit der Maus verschieben, auch nach dem Schließen (solange der
  Bereich der letzte Schritt ist; die Linie wird neu eingeschnitten).
- Extrudieren: Tiefe als Zahl eintippen (Komma geht), −100 bis +100 mm, Regler bis ±20 mm.
  Richtung „Gerade“ (gemittelte Normale des Bereichs, alle Punkte gleich weit) oder „Entlang
  der Fläche“ (jeder Punkt entlang seiner geglätteten Normale).
- Reparieren ohne KI: „Ebnen“ legt eine Ebene durch den Rand (gewichtete Hauptachsen) und
  schiebt die Punkte innen senkrecht darauf. „Ecke ergänzen“ sucht im Ring um den Bereich
  ebene Flächenstücke (Ebenen-Cluster), verfeinert innen und schiebt die Punkte entlang der
  geglätteten Normalen bis zum Schnitt der verlängerten Flächen (konvex: größter, konkav:
  kleinster Abstand), Bisektion. Tests in `tests/reparieren.test.ts` (abgeschrägte Würfelkante).
- Pinsel „Quadrat“ und Formen „Eckig“: Spitze als Quader zur Ansicht ausgerichtet
  (halbe Kanten r, r, 1,5 r), beim Formen mit Chebyshev-Abfall; symmetrisch gespiegelt.
- Körper Ring (Außen-/Innen-Ø), Pyramide (Grundfläche) und Text: Schrift DejaVu Sans Bold
  (Ausschnitt, `src/schrift-dejavu.ts`, Lizenz in `src/LIZENZ-DejaVu.txt` und in den
  Schriftdaten), `Font.generateShapes` → `ExtrudeGeometry` → verschweißt. Text steht so, wie
  man beim Setzen draufschaut; „Der Wölbung folgen“ wirft die Schrift wie ein Dia in
  Blickrichtung auf die Fläche, die Dicke zeigt entlang der gemittelten Normale.
- Werkzeug Ansicht: Objekte mit der Maus über die Platte ziehen (0,1 mm, mit Umschalt ganze mm),
  `objekt_verschieben` im Rechenkern, neuer Stand, Strg+Z.

## Schritt 4c (Körper 0.8.1)

- Werkzeug „Körper“ (K, `src/koerper.ts` baut die Netze, `src/koerperwerkzeug.ts` bedient):
  Würfel/Quader, Zylinder, Kugel (Ikosaeder verfeinert), Kegel und Kegelstumpf, Maße in mm
  (0,4–320). Die Netze sind verschweißt und geschlossen, Kanten etwa 1,5–4 mm, damit Malen,
  Bereich und Formen gleich darauf arbeiten können. Eine durchsichtige Vorschau folgt der
  Maus, Klick setzt fest, Strg+Rad skaliert alle Maße, Drehen um die eigene Achse.
- Klick aufs Modell: Achse wie die gemittelte Flächennormale unter dem Fuß (oder senkrecht),
  der Körper wird ein Teil dieses Objekts (Bambu druckt die Teile eines Objekts als ein Stück).
  Einsinken automatisch: Strahlen von Punkten der Grundfläche entlang −Achse, größte Lücke plus
  Überlappung (Kugel 0,2 × Radius, sonst bis 0,4 mm), höchstens 80 % der Höhe; von Hand
  einstellbar. Klick auf die Platte: eigenes Objekt (`koerper_hinzufuegen` im Rechenkern,
  neuer Stand, Strg+Z nimmt ihn zurück).

## Schritt 4c (Bereich, 0.8.0)

- Werkzeug „Bereich“ (A, `src/bereich.ts` rechnet, `src/bereichwerkzeug.ts` bedient): Klicks
  setzen Punkte aufs Modell, zwischen zwei Punkten läuft die Linie über die Oberfläche
  (Schnitt der Fläche mit der Ebene durch Auge und beide Punkte, also auf dem Bildschirm
  gerade; wenn das nicht durchkommt, kürzester Kantenweg). Klick auf den ersten Punkt oder
  Enter schließt, Rücktaste nimmt den letzten Punkt zurück, Esc verwirft. Die Linie wird ins
  Netz eingeschnitten (Kanten an der genauen Stelle geteilt, nahe Punkte eingerastet), innen
  ist das Stück, das man auf dem Bildschirm innerhalb der Klickpunkte trifft (sonst alles außer
  dem größten Stück).
- Aktionen: Färben, Heben/Senken −10 bis +10 mm mit Vorschau (hart = Rand wird zur Wand,
  weich = Übergang 0,5–20 mm mit glattem Abfall), Glätten (Taubin, Rand bleibt), Umkehren,
  Aufheben, Abtrennen (`bereich_abtrennen` im Rechenkern, Schnittflächen mit Seifenhaut zu,
  auf Wunsch mit Löchern und Stiften wie beim Teilen).
- Solange ein Bereich markiert ist, wirken Pinsel, Ring, Füllen und Formen nur darin
  (Häkchen „Nur im markierten Bereich“). Die Markierung erbt sich beim Verfeinern mit und
  gehört zum Rückgängig-Stand.

## Schritt 4b (Formen, 0.7.0)

- Werkzeug „Formen“ (M, `src/formen.ts` rechnet, `src/formwerkzeug.ts` bedient) mit drei Arten:
  Ziehen (Fläche entlang ihrer mittleren Normale anheben, Umschalt drückt hinein; Höhe je
  Tupfer = Stärke × Radius × 0,2, weicher Abfall (1 − t²)²), Greifen (beim Drücken gepackte
  Punkte folgen der Maus in der Ebene senkrecht zur Blickrichtung) und Glätten (jeder Punkt ein
  Stück zur Mitte seiner Nachbarn). Gewirkt wird nur auf die zusammenhängende Fläche in der
  Pinselkugel. „Symmetrisch“ tupft auch an der gespiegelten Stelle (Mitte des Objekts).
- Das Netz wird von selbst feiner: vor dem Tupfer alle Dreiecke in der Kugel bis Radius/4,
  danach gedehnte Kanten. Längste-Kante-Halbierung nach Rivara (LEPP), so entstehen keine
  Splitter; nie kürzer als 0,15 mm. Geteilte Dreiecke erben Filament und Scanfarbe, fein bemalte
  werden neu abgetastet (7 Proben je Dreieck, Bäume bis Tiefe 10).
- Rückgängig je Zug (Punkte vorher/nachher, Netz nur wenn geteilt wurde; aufeinanderfolgende
  Züge teilen sich die Punkte). Ein geformtes Teil geht vor jeder Rechnung im Rechenkern und vor
  dem Speichern als Ganzes hinüber (`form_uebernehmen`, Rohdaten „FWG1“, `kern/src/form.rs`).
- Anzeige: Puffer mit Platz für neue Dreiecke, nur geänderte Dreiecke werden neu geschrieben.
  Suchbaum während des Zugs: nur die Äste der bewegten Dreiecke nachmessen, neue Dreiecke in
  einem kleinen Zusatz-Suchbaum, nach dem Zug alles neu. Am Yoshi-Scan (42 000 Dreiecke) unter
  2 ms Rechenzeit je Bild.
- Entf löscht das Teil unter der Maus (z. B. ein abgeschnittenes Stück, `teil_loeschen`, neuer
  Stand, Strg+Z holt es zurück). Das letzte Teil bleibt stehen.

## Schritt 4 (Scans, 0.6.1)

- Öffnen von GLB/glTF, OBJ (mit MTL und Textur) und ZIP (OBJ-Ordner aus Scan-Apps)
  (`kern/src/scan.rs`). Achsen: y oben in Metern → z oben in mm. Punkte an Textur-Nähten
  werden verschweißt (gleiche Bits oder unter 0,001 mm Abstand), Farbe je Dreieck aus der Textur
  (bilinear über mehrere Proben im Dreieck), aus `COLOR_0` oder `baseColorFactor`. Draco und
  meshopt werden abgelehnt (mit Hinweis). Heißt der Knoten nichtssagend („mesh“, „root“,
  „Object_2“, „Mesh.001“), heißt das Objekt wie die Datei (bei ZIP wie die ZIP-Datei),
  gleiche Namen werden durchnummeriert.
- „Scan aufräumen“ (`kern/src/aufraeumen.rs`) öffnet sich nach dem Laden: Befund (lose Krümel
  = Stücke unter 5 % der Fläche des größten, außer geschlossenen Körpern im Umriss der großen,
  z. B. eingesetzte Augen; Löcher; offener Boden), alles rot markiert.
  Löcher bekommen Deckel wie beim Teilen (Seifenhaut), der Boden wird waagerecht in der
  gewählten Höhe abgeschnitten (`schneiden::an_ebene_schneiden` ohne Stifte, Vorschlag: knapp
  über dem offenen Rand). Danach steht das Modell wieder auf 0. Neue Dreiecke erben Filament
  und Scanfarbe vom nächsten Randdreieck.
- Tisch im Scan (seit 0.6.1, gefunden am Yoshi-Scan aus Scaniverse): nach oben zeigende Flächen
  im unteren Teil, Höhen-Histogramm, Ebene nach Fläche gewichtet ausgeglichen (bis 15° schräg).
  Abgeschnitten wird knapp darüber (`unten_abschneiden`: offenes Netz zerlegen, obere Seite
  behalten, geschlossene Schnittschleifen eben füllen), danach wird das Modell gerade gestellt
  (Drehung um die Ebenen-Normale) und Tischreste fallen weg. Löcher, deren Rand ganz am Boden
  liegt, gehören dann zur Bodenfläche.
- „Scanfarben verteilen“ (`kern/src/farben.rs`): k-Means (Gewicht Wurzel der Fläche) auf
  Merkmalen, die Licht und Schatten wenig beachten (seit 0.6.1): Helligkeit L × 0,4, Buntheit
  aus den Anteilen von Rot, Grün, Blau im linearen RGB × 120, bei sehr dunklen Stellen gedämpft.
  Angezeigte Farbe je Gruppe = Mittel der helleren Hälfte (bis 95 %), also die Farbe im Licht.
  Kleine Flecken an die Nachbarfarbe. Vorschlag der AMS-Plätze über `scan_abstand`
  (Helligkeit × 0,5, Buntheit × 0,4, Farbton × 1,2; bunt passt nie zu unbunt, viel blasser oder
  kräftiger auch nicht; ≤ 32 passt, sonst freier Platz), auf Wunsch Filamentfarben angleichen.
  Vorschau im Modell, „Original zeigen“.
- Scanfarben gehen beim Teilen und Schneiden mit (nächstes Dreieck der Vorlage).
- Kommandozeile: `--aufraeumen [boden_mm|vorschlag]`, `--scanfarben anzahl[,flecken]`.

## Schritt 3c (Eigene Schnitte, 0.5.1)

- Werkzeug „Schneiden“ (S, `kern/src/schneiden.rs`), Art „Gerade“: Klick legt einen
  waagerechten Schnitt in der Höhe unter dem Mauszeiger an (rastet auf die nächste
  Schichtgrenze ein), Umschalt+Ziehen zieht eine Linie: die Ebene steht senkrecht zum
  Bildschirm und schneidet alle sichtbaren Teile darunter (fast waagerechte/senkrechte Linien
  rasten ein, Esc bricht ab).
- Art „Engstelle“ (`kern/src/engstelle.rs`, seit 0.5.1): Klick auf das Stück, das ab soll (Ohr,
  Kopf, Blüte). Abstand über die Oberfläche vom fernsten Punkt aus, je Abstand der Rand des
  angeklickten Stücks als Schleife, Ebene durch die Schleife, echter Querschnitt. Wo der
  Querschnitt sprunghaft größer wird, sitzt das Stück am Rest; geschnitten wird an der
  schmalsten Stelle nach einer dicken (Hals unter dem Kopf, Stiel unter der Blüte), sonst am
  Ansatz. Danach wird die Ebene fein nachgestellt (kleinste Fläche, bis 45° kippen).
  Der Schnitt trennt nur an dieser einen Schleife (`nur_hier`), alles andere, was die Ebene
  trifft, bleibt ganz; Körper ohne Schnitt (z. B. ein Auge) gehen zu dem Stück, in dem sie stecken.
- Jeder Schnitt ist erst ein Entwurf (`src/entwurf.ts`): Ebene und Schnittlinien werden gezeigt,
  Regler (und Strg+Rad) verschieben und kippen sie, Enter oder „Schneiden“ führt ihn aus.
- Dreiecke werden an der Ebene geteilt (liegt eine Ecke genau darauf, rückt die Ebene um
  0,002 mm, einzelne Ecken notfalls selbst um 0,0005 mm), die Schnittschleifen werden je Körper eben trianguliert (Löcher hohler Teile bleiben
  frei, überlappende Körper bekommen je eine eigene Fläche). Jede Seite zerfällt in
  zusammenhängende Stücke; Hohlräume und eingesetzte Körper bleiben beim umgebenden Stück.
- Stifte wie beim Teilen; ist die Fläche groß genug (≥ 14 mm Abstand), kommen zwei hinein,
  damit sich die Stücke nicht verdrehen. Farbe der Schnittfläche = häufigste Farbe am Rand.
- Kommandozeile: `--schneiden teil,px,py,pz,nx,ny,nz` (auch mehrfach, Reihenfolge wie angegeben).

## Schritt 3b (Teilen nach Farbe, 0.4.1)

- Werkzeug „Teilen“ (T): Darüberfahren zeigt die Farbfläche, Klick trennt sie als eigenes Teil ab
  (`kern/src/teilen.rs`). Die Bemalung wird dafür in echte Dreiecke umgerechnet
  (`kern/src/verfeinern.rs`). Schnittränder werden geschlossen: flach legbar als „Seifenhaut“
  (Delaunay + harmonische Höhe), sonst über einen Kreis (harmonische Lage, Faltenprüfung).
- Nur aufgemalte Flächen (dünner als 0,3 mm im Mittel, oder ein Strich um eine Kante)
  werden als Einlage mit einstellbarer Tiefe eingelassen, die Gegenseite bekommt die Tasche.
- Löcher und Stift (abschaltbar): Kreis an der Stelle mit dem meisten Abstand zum Rand,
  Loch 5 mm tief in beide Stücke, wenn dahinter mindestens 6,2 mm Material sind,
  Stift Ø 4 mm × 9,6 mm mit 0,4-mm-Fase als eigenes Teil. Sonst Hinweis „dort bitte kleben“.
  Spiel je Seite im Werkzeug einstellbar (0–0,3 mm, Vorgabe 0,05 mm; 0,15 mm war am H2C zu locker).
- Rückgängig/Wiederholen über das Teilen hinweg (der Rechenkern hält bis zu 10 Stände).
- Auseinanderziehen (nur Ansicht) und „Zum Drucken auslegen“ (`kern/src/auslegen.rs`):
  jedes Teil wird ein eigenes Objekt, auf seine größte flache Seite gelegt und nebeneinander gestellt.
- Kommandozeile: `fw-umwandeln datei --farbflaechen`, `--teilen teil,dreieck[,a,b,c[,tiefe]]`,
  `--ohne-stifte`, `--auslegen`.

## Stand: Schritt 2 (Export als H2C-Projekt)

- „Speichern unter …“ (Strg+S, Vorschlag `<name>-farbig.3mf` neben dem Original) und
  „In Bambu Studio öffnen“ (speichert unter Dokumente\Farb-Werkstatt und startet Bambu Studio,
  sonst das Standardprogramm für .3mf). Die Originaldatei wird nie überschrieben.
- Gespeichert wird immer als Bambu-Projekt: je Objekt eine Datei, Teile mit Filament,
  Bemalung je Dreieck als `paint_color`, Platten mit Namen, Objekte außerhalb der Platten
  bleiben außerhalb. Feine Bambu-Bemalung wird unverändert durchgereicht (auch bei
  gespiegelten Objekten; bei gemischt gespiegelten Objekten vereinfacht, mit Hinweis).
- Druckeinstellungen: „Aus der Datei“ (Bambu-Projekte für den H2C, wie vom Ersteller) oder
  „Grundeinstellungen“ (`app/kern/vorlagen/h2c-grundeinstellungen.json`, 8 Filamente,
  Schicht für Schicht). Dateien für andere Drucker bekommen automatisch die Grundeinstellungen.
  Es werden nur die Filamentfarben eingetragen; weichen sie von den Grundeinstellungen ab,
  gibt es einen Hinweis zum Zuordnen und Spülmengen-Neuberechnen in Bambu Studio.
- Hilfsteile (Modifier, Stützsperren) werden noch nicht mitgespeichert (Hinweis).

## Stand: Schritt 1 (Grundgerüst)

- Windows-Installer (NSIS, ohne Admin-Rechte) mit Startmenü, Desktop-Verknüpfung
  (Häkchen auf der letzten Installer-Seite) und Eintrag „Öffnen mit“ für
  .3mf/.stl/.obj/.glb/.usdz. Bambu Studio bleibt Standard-App für .3mf.
- Öffnen per Knopf, Strg+O, Hineinziehen oder „Öffnen mit“.
- Liest Bambu-Projekte (Teile je Filament, Bemalung je Dreieck, mehrere Platten),
  3MF nach Standard (Farben aus basematerials/colorgroup) und STL.
- Ansicht: drehen, verschieben, zoomen, Blickrichtungen, Doppelklick setzt den Drehpunkt,
  Dreieckskanten, Filamentliste mit Flächenanteil, Objektliste.
- Fein unterteilte Bambu-Bemalung wird noch vereinfacht angezeigt (Farbe mit dem
  größten Anteil je Dreieck); die genaue Unterteilung kommt mit dem Malen.

## Ordner

    app/kern/        Rechenkern (Rust): Dateien lesen, als Bambu-Projekt speichern, Übertragungsformat FWM1
    app/kern/vorlagen/  H2C-Grundeinstellungen (project_settings eines leeren Bambu-Projekts)
    app/src-tauri/   Programmhülle (Rust/Tauri), Installer-Einstellungen
    app/src/         Oberfläche (TypeScript, three.js)
    app/gestaltung/  Programmsymbol als SVG
    app/werkzeuge/   Erzeuger des Beispielmodells (Pilz, Python ohne Zusatzpakete)
    schritt0/        Wegwerf-Generator der Testdateien aus Schritt 0

## Bauen

Der Windows-Installer entsteht automatisch auf GitHub (Workflow
„Farb-Werkstatt Windows-Installer“), sobald sich etwas unter `farb-werkstatt/app` ändert.

Lokal (Rust, Node 22; unter Linux zusätzlich WebKitGTK):

    cd farb-werkstatt/app
    npm ci
    cargo test -p farb-kern          # Tests des Rechenkerns
    npm run tauri dev                # Programm im Entwicklungsmodus
    npm run tauri build              # Installer

Echte Testdateien prüfen: `FW_TESTDATEIEN=<ordner> cargo test -p farb-kern`.
Modell ins Übertragungsformat umwandeln (für Oberflächentests im Browser über `?datei=`):
`cargo run -p farb-kern --bin fw-umwandeln -- modell.3mf modell.fwm`.
Als Bambu-Projekt speichern wie im Programm:
`cargo run -p farb-kern --bin fw-umwandeln -- modell.3mf ausgabe.3mf [datei|grund]`.

## Schritt 0: Export-Test

`schritt0/erzeuge_testdateien.py` erzeugt drei Testdateien (Bambu-Bemalung je Dreieck,
Teile je Farbe, Standard-3MF mit Farben). Ergebnis (04.12.2026): Bambu Studio 2.09
übernimmt beide Bambu-Varianten fehlerfrei; Standard-3MF-Farben nur in der Oberfläche
über den Assistenten „Farben vereinfachen“ → „Filamentanpassung“.

    python3 schritt0/erzeuge_testdateien.py <bambu-projekt-h2c.3mf> <ausgabeordner>
