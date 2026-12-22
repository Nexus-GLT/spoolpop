# KI-Prüfstand (Linux, ohne echte Kosten)

Prüft den ganzen Chat-Ablauf im echten Programm: Schlüssel eintragen und testen, Foto als
Farbvorlage, Vorschläge wählen, Fliegenpilz bauen. Statt Claude antwortet `claude-mock.mjs`
mit festen Antworten. Es geht kein Cent Guthaben drauf und kein echter Schlüssel ins Spiel.

```bash
export PRUEF_ORDNER=/tmp/pruef; mkdir -p $PRUEF_ORDNER
sudo apt-get install -y webkit2gtk-driver imagemagick xvfb && cargo install tauri-driver --locked
python3 scanpilz.py                     # „gescannter“ Pilz mit Eckfarben
node claude-mock.mjs &                   # nachgemachter Claude-Server auf 127.0.0.1:8787
(cd ../.. && SPOOLPOP_KI=1 npx vite --port 5173 --strictPort &)
(cd ../../src-tauri && cargo build --features ki)
Xvfb :99 -screen 0 1600x1000x24 &
DISPLAY=:99 SPOOLPOP_KI_TESTSERVER=http://127.0.0.1:8787 tauri-driver &
node lauf.mjs                            # Bildschirmfotos und anfragen.jsonl landen in $PRUEF_ORDNER
```

Vorher `cp foto.png $PRUEF_ORDNER/` (ein gemalter Pilz, keine Person). `SPOOLPOP_KI_TESTSERVER`
wirkt nur in Debug-Bauten, der Installer kann das nicht.
