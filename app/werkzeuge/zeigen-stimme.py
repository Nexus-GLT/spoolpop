"""Sprechtexte für die Vorführungen („Zeig's mir“, runder (i)-Knopf an den Werkzeugen) erzeugen.

Liest src/vorfuehrung-texte.json und schreibt je Satz public/zeigen/<drehbuch>-<nr>.mp3.
Mit weiteren Namen als Argumenten nach dem Tempo nur diese Drehbücher.
Stimme: Piper (https://github.com/rhasspy/piper, MIT) mit der freien Stimme „Thorsten“
(Datensatz CC0). Aufruf:
    python3 -I werkzeuge/zeigen-stimme.py <piper-programm> <stimme.onnx> [tempo] [drehbuch …]
Braucht ffmpeg. Die Dateien sind austauschbar (z. B. gegen eine andere Stimme oder eine eigene Aufnahme),
solange Name und Reihenfolge gleich bleiben.
"""
import json
import os
import subprocess
import sys
import tempfile

piper, stimme = sys.argv[1], sys.argv[2]
tempo = sys.argv[3] if len(sys.argv) > 3 else '1.15'
app = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
nur = set(sys.argv[4:])
texte = json.load(open(os.path.join(app, 'src', 'vorfuehrung-texte.json'), encoding='utf-8'))
ziel = os.path.join(app, 'public', 'zeigen')
os.makedirs(ziel, exist_ok=True)
umgebung = dict(os.environ, LD_LIBRARY_PATH=os.path.dirname(piper))
for lektion, saetze in texte.items():
    if nur and lektion not in nur:
        continue
    for nr, text in enumerate(saetze):
        with tempfile.TemporaryDirectory() as t:
            wav = os.path.join(t, 'a.wav')
            subprocess.run([piper, '-m', stimme, '--length_scale', tempo, '--sentence_silence', '0.35', '-f', wav],
                           input=text.encode('utf-8'), check=True, env=umgebung, capture_output=True)
            mp3 = os.path.join(ziel, f'{lektion}-{nr}.mp3')
            subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav, '-af', 'loudnorm=I=-18:TP=-1.5',
                            '-ac', '1', '-ar', '22050', '-b:a', '48k', mp3], check=True)
            print(mp3, os.path.getsize(mp3))
