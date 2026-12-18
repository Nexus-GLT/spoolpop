import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kantenUndEcken, naechsterAufStrecke, type V3 } from '../src/fang.ts';

// Würfel 10 mm: 8 Punkte, 12 Dreiecke (je Seite zwei, außen gegen den Uhrzeigersinn)
const P: V3[] = [
  [0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0],
  [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10],
];
const W = [
  0, 2, 1, 0, 3, 2, // unten
  4, 5, 6, 4, 6, 7, // oben
  0, 1, 5, 0, 5, 4, // vorne
  2, 3, 7, 2, 7, 6, // hinten
  1, 2, 6, 1, 6, 5, // rechts
  3, 0, 4, 3, 4, 7, // links
];
const alle = Array.from({ length: 12 }, (_, i) => i);

test('Würfel: 12 scharfe Kanten, 8 Ecken, keine Diagonalen', () => {
  const { kanten, ecken } = kantenUndEcken(alle, W, (v) => P[v]);
  assert.equal(kanten.length, 12);
  assert.equal(ecken.length, 8);
  for (const k of kanten) {
    const a = P[k.a], b = P[k.b];
    const gleich = [0, 1, 2].filter((i) => a[i] === b[i]).length;
    assert.equal(gleich, 2, 'Würfelkanten laufen entlang einer Achse');
  }
});

test('Flache Platte: keine Kanten und keine Ecken', () => {
  // 3 × 3 Punkte in der Ebene, 8 Dreiecke
  const Q: V3[] = [];
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) Q.push([x * 5, y * 5, 0]);
  const I: number[] = [];
  for (let y = 0; y < 2; y++)
    for (let x = 0; x < 2; x++) {
      const a = y * 3 + x;
      I.push(a, a + 1, a + 4, a, a + 4, a + 3);
    }
  const r = kantenUndEcken([0, 1, 2, 3, 4, 5, 6, 7], I, (v) => Q[v]);
  assert.equal(r.kanten.length, 0);
  assert.equal(r.ecken.length, 0);
});

test('Nur ein Teil der Dreiecke: Kanten am Rand der Auswahl zählen nicht', () => {
  // nur die beiden Dreiecke oben und eins vorne: gemeinsame Kante oben-vorne ist scharf
  const r = kantenUndEcken([2, 3, 5], W, (v) => P[v]);
  assert.equal(r.kanten.length, 1);
  assert.equal(r.ecken.length, 0);
});

test('Flacher Knick (20°) ist keine scharfe Kante, 45° schon', () => {
  const knick = (grad: number): V3[] => {
    const w = (grad * Math.PI) / 180;
    return [[0, 0, 0], [0, 10, 0], [-10, 5, 0], [10 * Math.cos(w), 5, 10 * Math.sin(w)]];
  };
  const I = [0, 1, 2, 1, 0, 3];
  assert.equal(kantenUndEcken([0, 1], I, (v) => knick(20)[v]).kanten.length, 0);
  assert.equal(kantenUndEcken([0, 1], I, (v) => knick(45)[v]).kanten.length, 1);
});

test('Nächster Punkt auf einer Strecke zum Mausstrahl', () => {
  // Strahl von oben auf (3, 1, ·), Strecke entlang x in y = 0
  const p = naechsterAufStrecke([3, 1, 50], [0, 0, -1], [0, 0, 0], [10, 0, 0]);
  assert.deepEqual(p.map((x) => Math.round(x * 1000) / 1000), [3, 0, 0]);
  // jenseits des Endes: bleibt am Ende
  const q = naechsterAufStrecke([15, 0, 50], [0, 0, -1], [0, 0, 0], [10, 0, 0]);
  assert.deepEqual(q, [10, 0, 0]);
});

test('Abgerundeter Würfel: Ecke und Kante aus den Flächen daneben', async () => {
  const { ebeneFlaechen, dreiEbenen, zweiEbenen } = await import('../src/fang.ts');
  // Ecke eines Würfels, dessen Kanten mit 4 Schritten (je 22,5°) gerundet sind (Radius 1)
  // Vereinfachung: drei Flächen in x=10, y=0, z=10 (nach außen +x, −y, +z) und ein Streifen dazwischen
  const Q: V3[] = [];
  const I: number[] = [];
  const quad = (a: V3, b: V3, c: V3, d: V3) => {
    const o = Q.length;
    Q.push(a, b, c, d);
    I.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  quad([2, 0, 2], [9, 0, 2], [9, 0, 9], [2, 0, 9]); // vorne (Normale −y)
  quad([10, 1, 2], [10, 8, 2], [10, 8, 9], [10, 1, 9]); // rechts (Normale +x)
  quad([2, 1, 10], [9, 1, 10], [9, 8, 10], [2, 8, 10]); // oben (Normale +z)
  // Rundung zwischen vorne und rechts: schmale Streifen (zählen nicht als eigene Fläche)
  for (let i = 0; i < 4; i++) {
    const w0 = (i * Math.PI) / 8, w1 = ((i + 1) * Math.PI) / 8;
    const p = (w: number, z: number): V3 => [9 + Math.sin(w), 1 - Math.cos(w), z];
    quad(p(w0, 2), p(w1, 2), p(w1, 9), p(w0, 9));
  }
  const dreiecke = Array.from({ length: I.length / 3 }, (_, i) => i);
  const ebenen = ebeneFlaechen(dreiecke, I, (v) => Q[v]);
  assert.equal(ebenen.length, 3, 'drei große Flächen');
  const ecke = dreiEbenen(ebenen[0], ebenen[1], ebenen[2])!;
  assert.deepEqual(ecke.map((x) => Math.round(x * 1000) / 1000), [10, 0, 10]);
  const kante = zweiEbenen(ebenen.find((e) => e.n[1] < -0.9)!, ebenen.find((e) => e.n[0] > 0.9)!)!;
  assert.ok(Math.abs(Math.abs(kante.r[2]) - 1) < 1e-9, 'Kante senkrecht');
  assert.ok(Math.abs(kante.p[0] - 10) < 1e-9 && Math.abs(kante.p[1]) < 1e-9);
});

test('Gewölbte Fläche (Zylinder) ist keine Ebene', async () => {
  const { ebeneFlaechen } = await import('../src/fang.ts');
  const Q: V3[] = [];
  const I: number[] = [];
  const n = 60; // fein unterteilt, 90° Bogen
  for (let i = 0; i <= n; i++) {
    const w = (i / n) * (Math.PI / 2);
    Q.push([10 * Math.cos(w), 10 * Math.sin(w), 0], [10 * Math.cos(w), 10 * Math.sin(w), 10]);
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    I.push(a, a + 2, a + 3, a, a + 3, a + 1);
  }
  const ebenen = ebeneFlaechen(Array.from({ length: I.length / 3 }, (_, i) => i), I, (v) => Q[v]);
  assert.equal(ebenen.length, 0);
});
