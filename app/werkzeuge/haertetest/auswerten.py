"""Gemeinsames der Härtetests: Programm mit Zeitgrenze je Schritt laufen lassen, Ergebnis auszählen."""
import collections, subprocess, threading

GRENZE = 60


def laufen(befehl, nr, cwd=None):
    """Startet `befehl` und sammelt seine Zeilen (nr form fehler schritt ergebnis ms text)."""
    p = subprocess.Popen(befehl, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, cwd=cwd)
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


def auszaehlen(alle, anzahl, ziel):
    """Schreibt die Tabelle, zeigt die Zahlen. True, wenn etwas schiefging."""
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
    return bool(schlimm)
