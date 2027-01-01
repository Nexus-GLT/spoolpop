# Spoolpop unter echtem Windows durchspielen

Bedient eine frisch gebaute `spoolpop.exe` automatisch mit echten Mausklicks, ohne sie zu installieren. Braucht auf dem
Windows-Rechner nur Python (keine Zusatzpakete).

1. Einen leeren Testordner anlegen, alle Dateien von hier hineinkopieren.
2. Dazulegen: `spoolpop.exe` (aus dem Installer entpackt), `Pilz.stl` (Beispiel aus dem Programm), den Ordner `modelle`
   mit den Härtetest-Modellen (`cargo run --release -p farb-kern --example haertetest -- 0 480 modelle`) und nach Wunsch
   große eigene Modelle.
3. `py lauf.py aufgaben.js` spielt jede Aufgabe einmal am Pilz durch (1 Minute), `py alles.py` macht alles
   (rund 30 Minuten, höchstens drei Programme gleichzeitig).

Ergebnisse und Bilder liegen danach in `ergebnis`. Zeilen mit ✗, ABBRUCH, HÄNGT, FEHLER oder ZURÜCK ansehen.

Das Programm läuft mit eigenem Profil im Testordner. `vorspann.js` fängt alle Befehle ab, die nach „Dokumente“ schreiben,
Windows-Fenster öffnen oder Bambu Studio starten. Greift das nicht, bricht `lauf.py` ab. Gesteuert wird nur über
127.0.0.1 (Ports 9340 bis 9349).
