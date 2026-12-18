// Tests für „Schichtweise reparieren“: die 2D-Hilfen der Aufsicht. Start: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hauptfarbe, klemmen, kreuztSich, mitteAus, spiegelnAn, vereinfachen } from '../src/schichteditor.ts';
import type { Umriss } from '../src/bruecke.ts';

/** Quadrat gegen den Uhrzeigersinn, Kante i in Farbe f(i) */
const quadrat = (x0: number, y0: number, a: number, f = (_: number) => 1): Umriss => ({
  punkte: [
    [x0, y0],
    [x0 + a, y0],
    [x0 + a, y0 + a],
    [x0, y0 + a],
  ],
  farben: [0, 1, 2, 3].map(f),
});
const flaeche = (u: Umriss[]) =>
  u.reduce((s, r) => s + r.punkte.reduce((t, p, i) => t + (p[0] * r.punkte[(i + 1) % r.punkte.length][1] - r.punkte[(i + 1) % r.punkte.length][0] * p[1]) / 2, 0), 0);
const xBereich = (u: Umriss[]) => {
  const xs = u.flatMap((r) => r.punkte.map((p) => p[0]));
  return [Math.min(...xs), Math.max(...xs)];
};

test('Hauptfarbe ist die mit der längsten Kante', () => {
  const r = quadrat(0, 0, 10, (i) => (i === 2 ? 3 : 1));
  assert.equal(hauptfarbe([r]), 1);
  r.punkte[2] = [10, 50]; // Kante 1 und 2 werden lang, Kante 2 hat Farbe 3
  r.farben = [1, 3, 3, 1];
  assert.equal(hauptfarbe([r]), 3);
});

test('Vereinfachen nimmt Punkte auf geraden Kanten weg, Farbwechsel bleiben', () => {
  const r: Umriss = { punkte: [], farben: [] };
  for (let i = 0; i < 10; i++) r.punkte.push([i, 0]), r.farben.push(i < 5 ? 1 : 2);
  r.punkte.push([10, 0], [10, 10], [0, 10]);
  r.farben.push(2, 2, 2);
  const v = vereinfachen(r);
  assert.ok(v.punkte.length <= 6, `${v.punkte.length} Punkte`);
  assert.ok(v.punkte.some((p) => p[0] === 5 && p[1] === 0), 'Farbwechsel bei x = 5 bleibt');
  assert.ok(Math.abs(flaeche([v]) - 100) < 1e-9);
});

test('Klemmen: höchstens d über die Schicht darunter hinaus', () => {
  const unten = [quadrat(0, 0, 10)];
  assert.deepEqual(klemmen([5, 5], unten, 0.2), [5, 5]); // drinnen bleibt
  assert.deepEqual(klemmen([10.1, 5], unten, 0.2), [10.1, 5]); // im Rahmen
  const k = klemmen([13, 5], unten, 0.2);
  assert.ok(Math.abs(k[0] - 10.2) < 1e-9 && Math.abs(k[1] - 5) < 1e-9, `${k}`);
});

test('Automatik: Mitte aus zwei Quadraten', () => {
  const m = mitteAus([quadrat(0, 0, 10)], [quadrat(0, 0, 14)]);
  assert.equal(m.length, 1);
  const [lo, hi] = xBereich(m);
  assert.ok(Math.abs(lo) < 0.3 && Math.abs(hi - 12) < 0.3, `${lo} ${hi}`);
  assert.ok(Math.abs(flaeche(m) - 144) < 6, `${flaeche(m)}`);
});

test('Spiegeln: kaputte rechte Seite wird wie die linke', () => {
  // Rechteck 0..20, rechts eine Delle
  const r: Umriss = {
    punkte: [
      [0, 0],
      [20, 0],
      [20, 4],
      [15, 5],
      [20, 6],
      [20, 10],
      [0, 10],
    ],
    farben: [1, 2, 2, 2, 2, 1, 1],
  };
  const s = spiegelnAn([r], 10, 'links');
  assert.equal(s.length, 1);
  const [lo, hi] = xBereich(s);
  assert.ok(Math.abs(lo) < 1e-9 && Math.abs(hi - 20) < 1e-9, `${lo} ${hi}`);
  assert.ok(Math.abs(flaeche(s) - 200) < 1e-6, `${flaeche(s)}`);
  assert.ok(!kreuztSich(s));
  // Nichts auf der rechten Seite
  assert.equal(spiegelnAn([quadrat(0, 0, 5)], 10, 'rechts').length, 0);
});

test('Kreuzen erkennen', () => {
  assert.ok(!kreuztSich([quadrat(0, 0, 10)]));
  const acht: Umriss = {
    punkte: [
      [0, 0],
      [10, 10],
      [10, 0],
      [0, 10],
    ],
    farben: [1, 1, 1, 1],
  };
  assert.ok(kreuztSich([acht]));
  // zwei Ringe, die sich überlappen
  assert.ok(kreuztSich([quadrat(0, 0, 10), quadrat(5, 5, 10)]));
});
