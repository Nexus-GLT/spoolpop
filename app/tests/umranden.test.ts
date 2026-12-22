// Tests fürs Umranden mit ruhiger Linie (0.9.20). Start: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blatt } from '../src/baum.ts';
import type { TeilBemalung } from '../src/bemalung.ts';
import { bereichBilden, type Klickpunkt } from '../src/bereich.ts';
import { Formung, type V3 } from '../src/formen.ts';
import { magnetWeg } from '../src/magnet.ts';
import { ruhigerWeg, zackenWeg } from '../src/umranden.ts';
import { teilAus } from './netze.ts';

const K = 0.2, N = 100;
/** Senkrechte Wand 20 × 20 mm, Blick von vorne (−y) */
function wand(farbe: (x: number, z: number) => number): TeilBemalung {
  const pos: number[] = [], idx: number[] = [], fil: number[] = [];
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) pos.push(i * K, 0, j * K);
  const p = (i: number, j: number) => j * (N + 1) + i;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const f = farbe((i + 0.5) * K, (j + 0.5) * K);
    idx.push(p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j), p(i + 1, j + 1), p(i, j + 1));
    fil.push(f, f);
  }
  return teilAus(pos, idx, fil);
}
const bei = (x: number, z: number) => {
  const i = Math.floor(x / K), j = Math.floor(z / K);
  return { d: (j * N + i) * 2 + (x / K - i >= z / K - j ? 0 : 1), p: [x, 0, z] as V3 };
};
const AUGE: V3 = [10, -100, 10];
/** Augenbraue: Bogen oben und unten, Rand mit Zacken und Wellen */
const oben = (x: number) => 12 - ((x - 10) / 6) ** 2 * 1.5;
const unten = (x: number) => 9 - ((x - 10) / 6) ** 2 * 1.5;
const welle = (x: number) => 0.3 * Math.sin(x * 4.3) + 0.15 * Math.sin(x * 13);
const braue = (x: number, z: number) => x > 4 && x < 16 && z < oben(x) + welle(x) && z > unten(x) + welle(x + 1);

function umrandet(tb: TeilBemalung): Formung {
  const f = new Formung(tb);
  const klicks = [[4, oben(4)], [8, oben(8)], [12, oben(12)], [16, oben(16)], [16, unten(16)], [12, unten(12)], [8, unten(8)], [4, unten(4)]].map(([x, z]) => bei(x + 0.01, z + 0.013));
  const punkte: Klickpunkt[] = [];
  klicks.forEach((a, i) => {
    const b = klicks[(i + 1) % klicks.length];
    punkte.push({ ...a, auge: AUGE });
    const weg = magnetWeg(f, a, b);
    assert.ok(weg);
    for (const z of ruhigerWeg(f, weg, a.p, b.p)) punkte.push({ ...z, auge: AUGE });
  });
  const r = bereichBilden(f, punkte, punkte.map(() => AUGE), bei(10, 10.5));
  assert.notEqual(typeof r, 'string', String(r));
  return f;
}
const mitten = (f: Formung) => Array.from({ length: f.nD }, (_, d) => {
  const e = [0, 1, 2].map((k) => f.idx[d * 3 + k] * 3);
  return [(f.pos[e[0]] + f.pos[e[1]] + f.pos[e[2]]) / 3, (f.pos[e[0] + 2] + f.pos[e[1] + 2] + f.pos[e[2] + 2]) / 3];
});

test('Linie zwischen den Klicks folgt dem Bogen, nicht den Zacken', () => {
  const f = new Formung(wand((x, z) => (braue(x, z) ? 2 : 1)));
  const a = bei(5, oben(5)), b = bei(15, oben(15));
  const p = ruhigerWeg(f, magnetWeg(f, a, b)!, a.p, b.p);
  assert.ok(p.length > 10);
  for (const { p: q } of p) assert.ok(Math.abs(q[2] - oben(q[0])) < 0.22, `x=${q[0].toFixed(2)}: ${q[2].toFixed(2)} statt ${oben(q[0]).toFixed(2)}`);
});

test('Umranden und färben: außen bleiben keine Zacken stehen', () => {
  const tb = wand((x, z) => (braue(x, z) ? 2 : 1));
  const f = umrandet(tb);
  const weg = zackenWeg(f);
  assert.ok(weg.length > 0);
  for (const { d, k } of weg) { assert.equal(f.maske[d], 0); tb.setzen(d, k); }
  for (const d of f.bereichDreiecke()) tb.setzen(d, blatt(3));
  const m = mitten(f);
  for (let d = 0; d < f.nD; d++) {
    const [x, z] = m[d];
    assert.notEqual(tb.knoten(d).f, 2, `Zacke bei ${x.toFixed(2)} / ${z.toFixed(2)}`);
    if (x > 5 && x < 15 && z > oben(x) + 0.3) assert.equal(tb.knoten(d).f, 1);
    if (x > 5 && x < 15 && z < oben(x) - 0.3 && z > unten(x) + 0.3) assert.equal(tb.knoten(d).f, 3);
  }
});

test('geht die Farbe draußen weiter, bleibt sie', () => {
  // Die Braue hängt rechts an einer großen Fläche derselben Farbe
  const tb = wand((x, z) => (braue(x, z) || x > 16 ? 2 : 1));
  const f = umrandet(tb);
  for (const { d, k } of zackenWeg(f)) tb.setzen(d, k);
  const m = mitten(f);
  for (let d = 0; d < f.nD; d++) if (m[d][0] > 16.5) assert.equal(tb.knoten(d).f, 2);
});
