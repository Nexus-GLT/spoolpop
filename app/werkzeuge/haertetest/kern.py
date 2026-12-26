#!/usr/bin/env python3
"""Härtetest des Rechenkerns: startet kern/examples/haertetest.rs nebeneinander und zählt aus.

    python3 werkzeuge/haertetest/kern.py [anzahl=480] [ausgabe.tsv] [von=0]

Hängt ein Schritt länger als GRENZE Sekunden, gilt er als HÄNGT und das nächste Modell ist dran.
Rückgabe 1, wenn es einen Absturz, einen Hänger oder ein falsches Ergebnis gab.
"""
import collections, concurrent.futures as cf, os, pathlib, subprocess, sys, threading

GRENZE = 60
app = pathlib.Path(__file__).resolve().parents[2]
anzahl = int(sys.argv[1]) if len(sys.argv) > 1 else 480
ziel = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "/tmp/haertetest-kern.tsv")
von = int(sys.argv[3]) if len(sys.argv) > 3 else 0
subprocess.run(["cargo", "build", "--release", "-q", "--example", "haertetest", "-p", "farb-kern"], cwd=app, check=True)
prog = app / "target/release/examples/haertetest"


def lauf(nr):
    p = subprocess.Popen([prog, str(nr), str(nr + 1)], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    fehler = []
    threading.Thread(target=lambda: fehler.extend(p.stderr), daemon=True).start()
    zeilen, schritt, form = [], "?", ["?", "?"]
    uhr = threading.Timer(GRENZE, p.kill)
    uhr.start()
    for z in p.stdout:
        uhr.cancel()
        t = z.rstrip("\n").split("\t")
        if t[0] == "ANFANG":
            schritt = t[2]
        else:
            form = t[1:3]
            zeilen.append(t)
        uhr = threading.Timer(GRENZE, p.kill)
        uhr.start()
    uhr.cancel()
    if p.wait() != 0:
        art = "HÄNGT" if p.returncode == -9 else "ABSTURZ"
        zeilen.append([str(nr), *form, schritt, art, str(GRENZE * 1000), f"Rückgabe {p.returncode}"])
    orte = [z.strip() for z in fehler if z.startswith("ABSTURZ")]
    for z in zeilen:
        if z[4] == "ABSTURZ" and orte:
            z[6] += " | " + orte.pop(0)
    return zeilen


with cf.ThreadPoolExecutor(os.cpu_count()) as pool:
    alle = [z for r in pool.map(lauf, range(von, von + anzahl)) for z in r]
ziel.write_text("".join("\t".join(z) + "\n" for z in alle))

zahl = collections.Counter(z[4] for z in alle)
print(f"{anzahl} Modelle, {len(alle)} Schritte:", ", ".join(f"{k} {v}" for k, v in zahl.most_common()))
schlimm = collections.defaultdict(list)
for z in alle:
    if z[4] not in ("ok", "nein"):
        schlimm[z[3].rstrip("0123456789-") if z[4] != "FALSCH" else z[3], z[4]].append(z)
for (s, e), l in sorted(schlimm.items(), key=lambda x: -len(x[1])):
    heil = sum(z[2] == "heil" for z in l)
    print(f"  {e:8} {s:32} {len(l):4}  (davon heile Modelle {heil})  z. B. Nr. {l[0][0]} {l[0][1]}/{l[0][2]}: {l[0][6][:110]}")
print("Absagen bei heilen Modellen:")
nein = collections.Counter((z[3].rstrip("0123456789-"), z[6][:100]) for z in alle if z[4] == "nein" and z[2] == "heil")
for (s, t), n in nein.most_common(16):
    print(f"  {n:4} {s}: {t}")
print("Langsamste Schritte:")
for z in sorted(alle, key=lambda z: -int(z[5]))[:8]:
    print(f"  {int(z[5]) / 1000:6.1f} s  Nr. {z[0]} {z[1]}/{z[2]} {z[3]}")
sys.exit(1 if schlimm else 0)
