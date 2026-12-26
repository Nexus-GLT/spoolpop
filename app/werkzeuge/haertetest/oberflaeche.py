#!/usr/bin/env python3
"""Härtetest der Werkzeuge in der Oberfläche: dieselben Modelle wie kern.py, Schritte in oberflaeche.ts.

    python3 werkzeuge/haertetest/oberflaeche.py [anzahl=480] [ausgabe.tsv] [von=0] [jedes=1]
"""
import concurrent.futures as cf, os, pathlib, subprocess, sys, tempfile

from auswerten import auszaehlen, laufen

app = pathlib.Path(__file__).resolve().parents[2]
anzahl = int(sys.argv[1]) if len(sys.argv) > 1 else 480
ziel = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "/tmp/haertetest-oberflaeche.tsv")
von = int(sys.argv[3]) if len(sys.argv) > 3 else 0
jedes = int(sys.argv[4]) if len(sys.argv) > 4 else 1
subprocess.run(["cargo", "build", "--release", "-q", "--example", "haertetest", "-p", "farb-kern"], cwd=app, check=True)
with tempfile.TemporaryDirectory() as ordner:
    subprocess.run([app / "target/release/examples/haertetest", str(von), str(von + anzahl), ordner], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    dateien = sorted(pathlib.Path(ordner).glob("*.daten"))[::jedes]
    node = ["node", "--experimental-transform-types", "--disable-warning=ExperimentalWarning", "werkzeuge/haertetest/oberflaeche.ts"]
    with cf.ThreadPoolExecutor(os.cpu_count()) as pool:
        alle = [z for r in pool.map(lambda d: laufen([*node, str(d)], int(d.name[:5]), app), dateien) for z in r]
sys.exit(auszaehlen(alle, len(dateien), ziel))
