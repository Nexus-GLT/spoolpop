#!/usr/bin/env python3
"""Erzeugt das Beispielmodell der Farb-Werkstatt: ein Pilz (STL, Millimeter) mit Absicht
eingebauten Fehlern zum Ausprobieren: eine Delle im Hut (Reparieren: Stelle anmalen), ein
kleines Loch im Stiel, ein Zacken oben auf dem Hut und ein loser Krümel neben dem Pilz
(Reparieren: Ausbessern). Nur Standardbibliothek.

Aufruf: python3 werkzeuge/beispiel-pilz.py src-tauri/beispiel/Pilz.stl
"""
import math
import struct
import sys

SEGMENTE = 96
ABSTAND = 0.9  # mm zwischen Profilpunkten

# Profil (Radius, Höhe) vom Rand der Bodenplatte bis zur Spitze des Huts
STEUER = [
    (8.5, 0.0), (9.0, 0.7), (8.0, 3.0), (7.2, 10.0), (7.0, 16.0), (7.4, 19.0),
    (9.0, 19.8), (16.0, 20.6), (21.0, 21.2), (23.6, 22.4), (24.2, 24.0),
    (23.5, 27.0), (20.5, 32.0), (15.0, 36.5), (8.0, 39.2), (2.0, 40.0), (0.0, 40.0),
]


def chaikin(p, n=4):
    for _ in range(n):
        q = [p[0]]
        for a, b in zip(p, p[1:]):
            q.append((0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]))
            q.append((0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]))
        q.append(p[-1])
        p = q
    return p


def gleichmaessig(p, schritt):
    laengen = [0.0]
    for a, b in zip(p, p[1:]):
        laengen.append(laengen[-1] + math.dist(a, b))
    n = max(2, round(laengen[-1] / schritt))
    aus, j = [], 0
    for i in range(n + 1):
        s = laengen[-1] * i / n
        while j < len(p) - 2 and laengen[j + 1] < s:
            j += 1
        t = (s - laengen[j]) / max(1e-9, laengen[j + 1] - laengen[j])
        aus.append((p[j][0] + (p[j + 1][0] - p[j][0]) * t, p[j][1] + (p[j + 1][1] - p[j][1]) * t))
    return aus


def pilz():
    boden = [(8.5 * i / 9, 0.0) for i in range(1, 9)]
    profil = boden + gleichmaessig(chaikin(STEUER), ABSTAND)[:-1]
    punkte = [(0.0, 0.0, 0.0)]  # Mitte unten
    for r, z in profil:
        for s in range(SEGMENTE):
            w = 2 * math.pi * s / SEGMENTE
            punkte.append((r * math.cos(w), r * math.sin(w), z))
    oben = len(punkte)
    punkte.append((0.0, 0.0, 40.0))
    ring = lambda i, s: 1 + i * SEGMENTE + s % SEGMENTE
    dreiecke = []
    for s in range(SEGMENTE):  # Boden: Normale nach unten
        dreiecke.append((0, ring(0, s + 1), ring(0, s)))
    for i in range(len(profil) - 1):
        for s in range(SEGMENTE):
            a, b, c, d = ring(i, s), ring(i, s + 1), ring(i + 1, s), ring(i + 1, s + 1)
            dreiecke.append((a, b, d))
            dreiecke.append((a, d, c))
    letzte = len(profil) - 1
    for s in range(SEGMENTE):
        dreiecke.append((ring(letzte, s), ring(letzte, s + 1), oben))
    return punkte, dreiecke


def normalen(punkte, dreiecke):
    n = [[0.0, 0.0, 0.0] for _ in punkte]
    for a, b, c in dreiecke:
        u = [punkte[b][k] - punkte[a][k] for k in range(3)]
        v = [punkte[c][k] - punkte[a][k] for k in range(3)]
        x = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
        for i in (a, b, c):
            for k in range(3):
                n[i][k] += x[k]
    aus = []
    for x in n:
        l = math.sqrt(sum(c * c for c in x)) or 1.0
        aus.append([c / l for c in x])
    return aus


def stelle(r, z, grad):
    w = math.radians(grad)
    return (r * math.cos(w), r * math.sin(w), z)


def naechster(punkte, ziel):
    return min(range(len(punkte)), key=lambda i: math.dist(punkte[i], ziel))


def fehler_einbauen(punkte, dreiecke):
    punkte = [list(p) for p in punkte]
    n = normalen(punkte, dreiecke)
    # 1. Delle vorne im Hut (Blick von vorne = −y)
    mitte = punkte[naechster(punkte, stelle(19.0, 32.5, -100))][:]
    for i, p in enumerate(punkte):
        d = math.dist(p, mitte)
        if d < 9:
            t = 3.2 * math.exp(-((d / 4.2) ** 2))
            for k in range(3):
                p[k] -= n[i][k] * t
    # 2. Zacken oben auf dem Hut (hinten rechts)
    z = naechster(punkte, stelle(11.0, 38.5, 140))
    for k in range(3):
        punkte[z][k] += n[z][k] * 5.0
    # 3. Kleines Loch im Stiel (vorne links)
    loch = stelle(7.2, 11.0, -125)
    dreiecke = [t for t in dreiecke if math.dist([sum(punkte[i][k] for i in t) / 3 for k in range(3)], loch) > 1.1]
    # 4. Loser Krümel neben dem Pilz (kleiner Achtflächner)
    m = (31.0, -12.0, 1.2)
    basis = len(punkte)
    r = 1.2
    for x, y, zz in ((r, 0, 0), (-r, 0, 0), (0, r, 0), (0, -r, 0), (0, 0, r), (0, 0, -r)):
        punkte.append([m[0] + x, m[1] + y, m[2] + zz])
    for a, b, c in ((0, 2, 4), (2, 1, 4), (1, 3, 4), (3, 0, 4), (2, 0, 5), (1, 2, 5), (3, 1, 5), (0, 3, 5)):
        dreiecke.append((basis + a, basis + b, basis + c))
    return punkte, dreiecke


def schreiben(pfad, punkte, dreiecke):
    with open(pfad, 'wb') as f:
        kopf = b'Farb-Werkstatt Beispiel: Pilz'
        f.write(kopf + b' ' * (80 - len(kopf)))
        f.write(struct.pack('<I', len(dreiecke)))
        for a, b, c in dreiecke:
            pa, pb, pc = punkte[a], punkte[b], punkte[c]
            u = [pb[k] - pa[k] for k in range(3)]
            v = [pc[k] - pa[k] for k in range(3)]
            x = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
            l = math.sqrt(sum(c * c for c in x)) or 1.0
            f.write(struct.pack('<12fH', x[0] / l, x[1] / l, x[2] / l, *pa, *pb, *pc, 0))


if __name__ == '__main__':
    p, d = pilz()
    vol = sum(
        (p[a][0] * (p[b][1] * p[c][2] - p[b][2] * p[c][1]) - p[a][1] * (p[b][0] * p[c][2] - p[b][2] * p[c][0]) + p[a][2] * (p[b][0] * p[c][1] - p[b][1] * p[c][0])) / 6
        for a, b, c in d
    )
    assert vol > 0, 'Dreiecke zeigen nach innen'
    p, d = fehler_einbauen(p, d)
    schreiben(sys.argv[1], p, d)
    print(f'{len(d)} Dreiecke, Volumen ohne Fehler {vol / 1000:.1f} cm³')
