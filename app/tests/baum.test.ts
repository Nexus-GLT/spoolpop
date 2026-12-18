// Tests für den Bemalungsbaum. Start: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUSSEN, INNEN, RAND, blaetter, blaetterSetzen, blatt, blattBei, blattZahl, flaechen, hauptfilament,
  langeSeiten, lesen, malen, schreiben, type Ecke, type Knoten, type Pinsel,
} from '../src/baum.ts';

test('einfache Zustände wie in Bambu Studio', () => {
  for (const [text, f] of [['4', 1], ['8', 2], ['0C', 3], ['1C', 4], ['5C', 8]] as const) {
    const k = lesen(text, 9)!;
    assert.equal(k.f, f);
    assert.equal(schreiben(k, 9), text);
  }
  // Zustand 0 = Filament des Teils
  assert.equal(lesen('', 3), null); // leerer Text ist kein Baum
  assert.equal(lesen('0', 3)!.f, 3);
  assert.equal(schreiben(blatt(3), 3), '0');
});

test('geteilte Bäume lesen und wieder gleich schreiben', () => {
  for (const text of ['48883', '0C482', '8842', '485']) {
    const k = lesen(text, 7)!;
    assert.ok(k.k, text);
    assert.equal(schreiben(k, 7), text);
  }
  // Kinder kommen im Text rückwärts: "48883" = 3 geteilte Seiten, Kinder 4, 3, 2, 1 gelesen
  const k = lesen('48883', 7)!;
  assert.deepEqual(k.k!.map((c) => c.f), [1, 2, 2, 2]);
  assert.equal(hauptfilament(k), 2);
  assert.equal(lesen('3', 1), null);
  assert.equal(lesen('X', 1), null);
});

test('Flächenanteile bei zwei geteilten Seiten', () => {
  const k = lesen('0C482', 7)!; // großes Kind (Index 2) Filament 2, kleine 1 und 3
  assert.deepEqual(k.k!.map((c) => c.f), [3, 1, 2]);
  const fl: number[] = [];
  flaechen(k, 1, fl);
  assert.equal(fl[2], 0.5);
  assert.equal(fl[1], 0.25);
  assert.equal(hauptfilament(k), 2);
});

const E: [Ecke, Ecke, Ecke] = [[0, 0, 0], [8, 0, 0], [0, 8, 0]];

function geometrie(k: Knoten) {
  const t: number[][] = [];
  blaetter(k, E[0], E[1], E[2], (a, b, c, f) => t.push([...a, ...b, ...c, f]));
  return t;
}

test('Teilung mit einer Seite: Mitte gegenüber der besonderen Ecke', () => {
  // 1 geteilte Seite, besondere Ecke 1: Ziffer 0b0101 = 5, dann Kind 1 (8 = Filament 2), Kind 0 (4 = Filament 1)
  const k = lesen('485', 7)!;
  assert.equal(k.s, 1);
  assert.equal(k.b, 1);
  // r0 = Ecke 1 (8,0), r1 = Ecke 2 (0,8), r2 = Ecke 0; Mitte von r1–r2 = (0,4)
  assert.deepEqual(geometrie(k), [
    [8, 0, 0, 0, 8, 0, 0, 4, 0, 1],
    [0, 4, 0, 0, 0, 0, 8, 0, 0, 2],
  ]);
});

test('Teilung mit drei Seiten: vier gleiche Kinder', () => {
  const t = geometrie(lesen('48883', 7)!);
  assert.equal(t.length, 4);
  assert.deepEqual(t[3].slice(0, 9), [4, 0, 0, 4, 4, 0, 0, 4, 0]); // Mittelstück
});

/** Kreis um (cx, cy) mit Radius r in der Ebene */
function kreis(cx: number, cy: number, r: number, f: number, grenze = 0.5): Pinsel {
  const d = (p: Ecke) => Math.hypot(p[0] - cx, p[1] - cy);
  return {
    f,
    lage(a, b, c) {
      if (d(a) <= r && d(b) <= r && d(c) <= r) return INNEN;
      // grob: Abstand zum Schwerpunkt minus Umkreis-Näherung
      const s = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, 0];
      const radius = Math.max(d2(a, s), d2(b, s), d2(c, s));
      return d(s) - radius > r ? AUSSEN : RAND;
    },
    teilen: (a, b, c) => langeSeiten(a, b, c, grenze),
    innen: (a, b, c) => d([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, 0]) <= r,
  };
}
const d2 = (p: Ecke, q: Ecke) => Math.hypot(p[0] - q[0], p[1] - q[1]);

test('Malen teilt nur am Rand und fasst innen zusammen', () => {
  const start = blatt(1);
  const k = malen(start, E[0], E[1], E[2], kreis(0, 0, 3, 2));
  assert.ok(k.k);
  const fl: number[] = [];
  flaechen(k, 1, fl);
  // Viertelkreis r=3 in einem Dreieck der Fläche 32: π·9/4 / 32 ≈ 0,22
  assert.ok(Math.abs(fl[2] - (Math.PI * 9) / 4 / 32) < 0.03, String(fl[2]));
  assert.ok(Math.abs(fl[1] + fl[2] - 1) < 1e-12);
  // Text lesbar und gleich
  const text = schreiben(k, 1);
  assert.equal(schreiben(lesen(text, 1)!, 1), text);
  // Zweimal malen ändert nichts
  assert.equal(malen(k, E[0], E[1], E[2], kreis(0, 0, 3, 2)), k);
  // Alles übermalen fasst wieder zu einem Blatt zusammen
  assert.equal(malen(k, E[0], E[1], E[2], kreis(0, 0, 100, 2)), blatt(2));
  // Daneben malen ändert nichts
  assert.equal(malen(k, E[0], E[1], E[2], kreis(50, 50, 1, 3)), k);
});

test('Blatt an einem Punkt finden und Blätter ersetzen', () => {
  const k = malen(blatt(1), E[0], E[1], E[2], kreis(0, 0, 3, 2));
  // Punkt nahe Ecke 0 (Schwerpunktkoordinaten) liegt im Kreis, nahe Ecke 1 nicht
  assert.equal(blattBei(k, [0.95, 0.03, 0.02]).f, 2);
  assert.equal(blattBei(k, [0.02, 0.95, 0.03]).f, 1);
  const n = blattZahl(k);
  const alle = blaetterSetzen(k, () => 4);
  assert.equal(alle, blatt(4));
  const einzeln = blaetterSetzen(k, (nr, f) => (nr === n - 1 ? 5 : f));
  assert.equal(blattZahl(einzeln), n);
});
