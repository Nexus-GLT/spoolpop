#!/usr/bin/env python3
"""Härtetest des Rechenkerns: startet kern/examples/haertetest.rs nebeneinander und zählt aus.

    python3 werkzeuge/haertetest/kern.py [anzahl=480] [ausgabe.tsv] [von=0]

Hängt ein Schritt länger als GRENZE Sekunden, gilt er als HÄNGT und das nächste Modell ist dran.
Rückgabe 1, wenn es einen Absturz, einen Hänger oder ein falsches Ergebnis gab.
"""
import concurrent.futures as cf, os, pathlib, subprocess, sys

from auswerten import auszaehlen, laufen

app = pathlib.Path(__file__).resolve().parents[2]
anzahl = int(sys.argv[1]) if len(sys.argv) > 1 else 480
ziel = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "/tmp/haertetest-kern.tsv")
von = int(sys.argv[3]) if len(sys.argv) > 3 else 0
subprocess.run(["cargo", "build", "--release", "-q", "--example", "haertetest", "-p", "farb-kern"], cwd=app, check=True)
prog = app / "target/release/examples/haertetest"


with cf.ThreadPoolExecutor(os.cpu_count()) as pool:
    alle = [z for r in pool.map(lambda nr: laufen([prog, str(nr), str(nr + 1)], nr), range(von, von + anzahl)) for z in r]
sys.exit(auszaehlen(alle, anzahl, ziel))
