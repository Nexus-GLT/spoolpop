// Tests fürs Ränder-Glätten auf der Oberfläche (0.9.16). Start: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blattBei, flaechen } from '../src/baum.ts';
import type { TeilBemalung } from '../src/bemalung.ts';
import { breiteVorschlag, raenderGlaetten } from '../src/randglaetten.ts';
import { Fueller } from '../src/fuellen.ts';
import { teilAus } from './netze.ts';

/** Senkrechte Wand (x–z) 20 × 20 mm aus Quadraten mit Kante `k`, Farbe je Dreieck aus farbe(Mitte x, Mitte z) */
function wand(k: number, farbe: (x: number, z: number) => number): TeilBemalung {
  const n = Math.round(20 / k);
  const pos: number[] = [], idx: number[] = [], fil: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) pos.push(i * k, 0, j * k);
  const p = (i: number, j: number) => j * (n + 1) + i;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const f = farbe((i + 0.5) * k, (j + 0.5) * k);
    idx.push(p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j), p(i + 1, j + 1), p(i, j + 1));
    fil.push(f, f);
  }
  return teilAus(pos, idx, fil);
}

/** Farbe an Stelle (x, z) nach dem Glätten */
function farbeBei(tb: TeilBemalung, k: number, x: number, z: number): number {
  const n = Math.round(20 / k);
  const i = Math.min(n - 1, Math.floor(x / k)), j = Math.min(n - 1, Math.floor(z / k));
  const u = x / k - i, v = z / k - j;
  // Dreieck 1: (i,j) (i+1,j) (i+1,j+1) wenn u >= v
  const q = j * n + i;
  if (u >= v) return blattBei(tb.knoten(q * 2), [1 - u, u - v, v]).f;
  return blattBei(tb.knoten(q * 2 + 1), [1 - v, u, v - u]).f;
}

test('Sägezahn-Rand wird eine glatte Linie', async () => {
  const k = 0.2;
  // Rand bei x = 10, je Zeile abwechselnd um eine Dreiecksbreite versetzt (Sägezähne)
  const tb = wand(k, (x, z) => (x < 10 + (Math.floor(z / k) % 2 ? k : 0) ? 1 : 2));
  const r = await raenderGlaetten(tb, { breite: breiteVorschlag(tb) });
  assert.ok(r.aenderungen.length > 0);
  for (const { d, k: kn } of r.aenderungen) tb.setzen(d, kn);
  // In jeder Höhe liegt der Rand nun an derselben Stelle (± 0,05 mm)
  const lagen: number[] = [];
  for (let z = 2; z < 18; z += 0.13) {
    let x = 5;
    while (x < 15 && farbeBei(tb, k, x, z) === 1) x += 0.01;
    lagen.push(x);
  }
  const min = Math.min(...lagen), max = Math.max(...lagen);
  assert.ok(max - min < 0.1, `Rand schwankt ${min.toFixed(2)}–${max.toFixed(2)}`);
  assert.ok(min > 9.9 && max < 10.4, `Rand bei ${min.toFixed(2)}–${max.toFixed(2)}`);
});

test('Streifen und kleine Punkte bleiben stehen', async () => {
  const k = 0.2;
  // Streifen 2 mm breit (bleibt), Punkt 0,4 × 0,4 mm (Schutz)
  const tb = wand(k, (x, z) => (x >= 6 && x < 8 ? 2 : x >= 14 && x < 14.4 && z >= 10 && z < 10.4 ? 3 : 1));
  const vorher = [0, 0, 0, 0];
  const fl = (t: TeilBemalung, ziel: number[]) => { for (let d = 0; d < t.dreiecke; d++) { const a: number[] = []; flaechen(t.knoten(d), 1, a); a.forEach((x, f) => (ziel[f] += x)); } };
  fl(tb, vorher);
  const r = await raenderGlaetten(tb, { breite: 0.6 });
  for (const { d, k: kn } of r.aenderungen) tb.setzen(d, kn);
  const nachher = [0, 0, 0, 0];
  fl(tb, nachher);
  assert.ok(Math.abs(nachher[2] - vorher[2]) / vorher[2] < 0.05, `Streifen ${vorher[2]} → ${nachher[2]}`);
  assert.equal(nachher[3], vorher[3], 'Punkt geschützt');
  assert.ok(r.geschuetzt >= 1);
});

test('Ohne Farbrand ändert sich nichts', async () => {
  const tb = wand(0.5, () => 1);
  const r = await raenderGlaetten(tb, { breite: 0.5 });
  assert.equal(r.aenderungen.length, 0);
});

test('Füllen mit Grenze: Fläche bleibt im erlaubten Band', () => {
  const k = 0.5;
  const tb = wand(k, () => 1);
  const fu = new Fueller(tb);
  const P = tb.teil.positionen, I = tb.teil.indizes;
  const imBand = (d: number) => { const z = [0, 1, 2].map((j) => P[I[d * 3 + j] * 3 + 2]); return Math.max(...z) > 5 && Math.min(...z) < 6; };
  const b = fu.bereich(10 * 80 + 4, [1 / 3, 1 / 3, 1 / 3], null, imBand);
  assert.ok(b.ganz.length > 0);
  for (const d of b.ganz) assert.ok(imBand(d));
});

test('Schräger Ring: Band um die Ebene durch drei Punkte', async () => {
  const { schraegForm } = await import('../src/ringformen.ts');
  const THREE = await import('three');
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  // Ebene steigt nach +x um 0,5 mm je mm an
  const g = schraegForm([V(0, 0, 10), V(10, 0, 15), V(0, 10, 10)], 2)!;
  assert.ok(g(0, 5, 10) < 0 && g(4, 5, 12) < 0, 'auf der Ebene innen');
  assert.ok(g(4, 5, 10) > 0, 'waagerecht daneben außen');
  assert.ok(Math.abs(g(0, 0, 10 + 1 / Math.cos(Math.atan(0.5)))) < 1e-6, 'Rand bei halber Breite');
  assert.equal(schraegForm([V(0, 0, 0), V(1, 1, 1), V(2, 2, 2)], 1), null, 'auf einer Linie');
});

test('Streifen: Anzahl, gleiche Breite, Länge zur Seite', async () => {
  const { streifenForm } = await import('../src/ringformen.ts');
  const THREE = await import('three');
  const g = streifenForm(new THREE.Vector3(0, 0, 0), new THREE.Vector3(10, 0, 0), 3, 2, 5)!;
  // Streifen bei x 0–2, 4–6, 8–10
  const innen = (x: number) => g(x, 0, 0) < 0;
  assert.deepEqual([1, 3, 5, 7, 9].map(innen), [true, false, true, false, true]);
  assert.ok(g(1, 4, 0) < 0 && g(1, 6, 0) > 0, 'reicht 5 mm zur Seite');
});

test('Form-Pinsel teilt den Rand fein und färbt innen', async () => {
  const { formPinsel } = await import('../src/ringformen.ts');
  const { malen, blaetter } = await import('../src/baum.ts');
  const { blatt } = await import('../src/baum.ts');
  const p = formPinsel((x) => x - 1, 2, 0.05);
  const k = malen(blatt(1), [0, 0, 0], [2, 0, 0], [0, 2, 0], p);
  let f2 = 0;
  blaetter(k, [0, 0, 0], [2, 0, 0], [0, 2, 0], (a, b, c, f) => {
    if (f === 2) f2 += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
  });
  // Fläche x < 1 im Dreieck (0,0)(2,0)(0,2): 2 − 0,5 = 1,5
  assert.ok(Math.abs(f2 - 1.5) < 0.05, `Fläche ${f2}`);
});

test('Magnet-Weg folgt der Farbgrenze statt der geraden Linie', async () => {
  const { Formung } = await import('../src/formen.ts');
  const { magnetWeg } = await import('../src/magnet.ts');
  // Wand 20 × 20 mm, Farbgrenze im Bogen: x < 10 + 3·sin(z/20·π)
  const k = 0.5;
  const tb = wand(k, (x, z) => (x < 10 + 3 * Math.sin((z / 20) * Math.PI) ? 1 : 2));
  const f = new Formung(tb);
  const n = Math.round(20 / k);
  const dreieck = (x: number, z: number) => (Math.floor(z / k) * n + Math.floor(x / k)) * 2;
  const weg = magnetWeg(f, { d: dreieck(10, 1), p: [10, 0, 1] }, { d: dreieck(10, 19), p: [10, 0, 19] })!;
  assert.ok(weg && weg.length > 10);
  // In der Mitte (z ≈ 10) liegt der Weg an der Grenze bei x ≈ 13, nicht gerade bei x = 10
  const mitte = weg.map((v) => [f.pos[v * 3], f.pos[v * 3 + 2]]).filter(([, z]) => Math.abs(z - 10) < 0.6);
  assert.ok(mitte.length && mitte.every(([x]) => x > 12 && x < 14), JSON.stringify(mitte));
});

test('Spurlinien: Gerade durch zwei Ecken mit Mitte, Achsen durch eine', async () => {
  const { spurLinien } = await import('../src/fang.ts');
  const [l] = spurLinien([[0, 0, 0], [4, 0, 0]]);
  assert.deepEqual(l.r, [1, 0, 0]);
  assert.deepEqual(l.mitte, [2, 0, 0]);
  assert.equal(spurLinien([[1, 2, 3]]).length, 3);
  assert.equal(spurLinien([]).length, 0);
});
