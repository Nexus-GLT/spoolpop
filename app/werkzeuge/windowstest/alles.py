"""Alle Prüfungen auf dem Büro-PC, höchstens drei Spoolpop gleichzeitig. Ausgabe je Teil in ergebnis/<name>.txt"""
import os, pathlib, subprocess, sys, time
hier = pathlib.Path(__file__).resolve().parent; erg = hier / "ergebnis"; erg.mkdir(exist_ok=True)
def runde(*teile):
    l = []
    for platz, (name, *was) in enumerate(teile):
        a = open(erg / f"{name}.txt", "w", encoding="utf-8")
        l.append((name, time.time(), a, subprocess.Popen([sys.executable, str(hier / "lauf.py"), *map(str, was)], cwd=hier, stdout=a, stderr=a, env={**os.environ, "PLATZ": str(platz)})))
    for name, t, a, p in l:
        p.wait(); a.close(); print(f"{name}: Code {p.returncode}, {time.time() - t:.0f} s", flush=True)
runde(("aufgaben", "aufgaben.js"))
runde(("gross-396", "gross.js", "modelle" + os.sep + sorted(f.name for f in (hier / "modelle").glob("*.stl"))[396]))
for f in sorted(hier.glob("*.3mf")):
    runde((f"gross-{f.stem}", "gross.js", f.name))
runde(*[(f"modelle-{i}", "modelle.js", i * 160, i * 160 + 160) for i in range(3)])
runde(*[(f"zeig-{i}", "zeig.js", i, 3) for i in range(3)])
runde(*[(f"affe-{i}", "affe.js", i + 1, 42, 3, 60) for i in range(3)])
print("ALLES FERTIG", flush=True)
