// Tests für „Rand nachziehen“ (0.9.19). Start: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blattBei } from '../src/baum.ts';
import type { TeilBemalung } from '../src/bemalung.ts';
import { Fueller } from '../src/fuellen.ts';
import { randNachziehen, wellenWeg, type V3 } from '../src/randgerade.ts';
import { teilAus } from './netze.ts';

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

function farbeBei(tb: TeilBemalung, k: number, x: number, z: number): number {
  const n = Math.round(20 / k);
  const i = Math.min(n - 1, Math.floor(x / k)), j = Math.min(n - 1, Math.floor(z / k));
  const u = x / k - i, v = z / k - j;
  const q = j * n + i;
  if (u >= v) return blattBei(tb.knoten(q * 2), [1 - u, u - v, v]).f;
  return blattBei(tb.knoten(q * 2 + 1), [1 - v, u, v - u]).f;
}

/** Erste Stelle ab x0, an der die Farbe nicht mehr f ist */
function randAb(tb: TeilBemalung, k: number, x0: number, z: number, f: number) {
  let x = x0;
  while (x < 19.9 && farbeBei(tb, k, x, z) === f) x += 0.01;
  return x;
}


/** Nachziehen und gleich anwenden */
function ziehen(tb: TeilBemalung, a: V3, b: V3, welle: number, k: number) {
  const r = randNachziehen(new Fueller(tb), { p: a }, { p: b }, welle, k / 4);
  assert.equal(r.fehler, undefined, r.fehler);
  assert.ok(r.aenderungen.length > 0);
  for (const { d, k: kn } of r.aenderungen) tb.setzen(d, kn);
  return r;
}

test('gebogener Rand mit Wellen: Bogen bleibt, Wellen gehen', () => {
  const k = 0.2;
  // Kreis um (0, 10) mit Radius 12: Rand zwischen z = 2 und 18, Bogenhöhe 3 mm
  const bogen = (z: number) => Math.sqrt(144 - (z - 10) ** 2);
  const welle = (z: number) => bogen(z) + 0.4 * Math.sin((z - 3) * 2 * Math.PI / 3.5);
  const tb = wand(k, (x, z) => (x < welle(z) ? 1 : 2));
  ziehen(tb, [welle(3), 0, 3], [welle(17), 0, 17], 8, k);
  for (let z = 4; z <= 16; z += 0.31) {
    const ist = randAb(tb, k, 5, z, 1);
    assert.ok(Math.abs(ist - bogen(z)) < 0.2, `z=${z.toFixed(2)}: Rand ${ist.toFixed(2)}, Bogen ${bogen(z).toFixed(2)}`);
  }
});

test('welliger Streifenrand: Linie ruhig, andere Kante bleibt, außerhalb unverändert', () => {
  const k = 0.2;
  const welle = (z: number) => 8 + 0.6 * Math.sin((z - 4) * 2 * Math.PI / 4);
  for (const w of [8, Infinity]) {
    const tb = wand(k, (x, z) => (x >= welle(z) && x < 10 ? 2 : 1));
    ziehen(tb, [8, 0, 4], [8, 0, 16], w, k);
    for (let z = 5; z <= 15; z += 0.37) {
      const ist = randAb(tb, k, 5, z, 1);
      assert.ok(Math.abs(ist - 8) < 0.25, `welle ${w}, z=${z.toFixed(2)}: Rand ${ist.toFixed(2)}`);
      const rechts = randAb(tb, k, ist + 0.05, z, 2);
      assert.ok(Math.abs(rechts - 10) < 0.05, `rechte Kante ${rechts.toFixed(2)}`);
    }
    for (const z of [0.9, 19.1]) assert.ok(Math.abs(randAb(tb, k, 5, z, 1) - welle(z)) < 0.3);
  }
});

test('zweites Nachziehen auf schon unterteilten Dreiecken', () => {
  const k = 0.2;
  const bogen = (z: number) => Math.sqrt(144 - (z - 10) ** 2);
  const tb = wand(k, (x, z) => (x < bogen(z) + 0.4 * Math.sin(z * 1.8) ? 1 : 2));
  const p = (z: number): V3 => [randAb(tb, k, 5, z, 1), 0, z];
  ziehen(tb, p(3), p(17), 3, k);
  ziehen(tb, p(3), p(17), 8, k);
  for (let z = 5; z <= 15; z += 0.4) assert.ok(Math.abs(randAb(tb, k, 5, z, 1) - bogen(z)) < 0.25, `z=${z.toFixed(1)}`);
});

test('Glätten hält Enden und Bögen fest', () => {
  const kreis = Array.from({ length: 101 }, (_, i): V3 => [10 * Math.cos(i / 100), 10 * Math.sin(i / 100), 0]);
  const g = wellenWeg(kreis, 80);
  g.forEach((p, i) => assert.ok(Math.hypot(p[0] - kreis[i][0], p[1] - kreis[i][1]) < 0.02, `Punkt ${i}`));
});

test('Klick neben dem Rand meldet einen Fehler', () => {
  const tb = wand(0.5, (x) => (x < 10 ? 1 : 2));
  const r = randNachziehen(new Fueller(tb), { p: [3, 0, 4] }, { p: [3, 0, 16] }, 8, 0.1);
  assert.ok(r.fehler);
  assert.equal(r.aenderungen.length, 0);
});

test('dritte Farbe in der Nähe bleibt unberührt', () => {
  const k = 0.25;
  const welle = (z: number) => 10 + 0.5 * Math.sin(z * 1.6);
  const tb = wand(k, (x, z) => (x >= 8.5 && x < 9.25 && z > 9 && z < 11 ? 3 : x < welle(z) ? 1 : 2));
  ziehen(tb, [welle(4), 0, 4], [welle(16), 0, 16], 8, k);
  assert.equal(farbeBei(tb, k, 8.8, 10), 3);
});
