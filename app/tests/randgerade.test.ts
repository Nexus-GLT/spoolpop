// Tests für „Rand gerade ziehen“ (0.9.18). Start: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blattBei } from '../src/baum.ts';
import type { TeilBemalung } from '../src/bemalung.ts';
import { Fueller } from '../src/fuellen.ts';
import { randGerade } from '../src/randgerade.ts';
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


test('welliger Streifenrand wird gerade, andere Kante bleibt', () => {
  const k = 0.2;
  // Grund 1, schwarzer Streifen 2 von x = 8 + Welle (±0,6 mm) bis x = 11 (gerade)
  const welle = (z: number) => 8 + 0.6 * Math.sin(z * 1.3);
  const tb = wand(k, (x, z) => (x >= welle(z) && x < 11 ? 2 : 1));
  const fu = new Fueller(tb);
  const r = randGerade(fu, [welle(4), 0, 4], [welle(16), 0, 16], k / 4, 3);
  assert.equal(r.fehler, undefined, r.fehler);
  assert.ok(r.aenderungen.length > 0);
  for (const { d, k: kn } of r.aenderungen) tb.setzen(d, kn);
  // Zwischen den Punkten liegt der linke Rand auf der Geraden a–b (± 0,25 mm)
  const [ax, , az] = r.a, [bx, , bz] = r.b;
  for (let z = 5; z <= 15; z += 0.37) {
    const soll = ax + ((z - az) / (bz - az)) * (bx - ax);
    const ist = randAb(tb, k, 5, z, 1);
    assert.ok(Math.abs(ist - soll) < 0.25, `z=${z.toFixed(2)}: Rand ${ist.toFixed(2)}, soll ${soll.toFixed(2)}`);
    // rechte Kante unverändert bei 11
    const rechts = randAb(tb, k, ist + 0.05, z, 2);
    assert.ok(Math.abs(rechts - 11) < 0.05, `rechte Kante ${rechts.toFixed(2)}`);
  }
  // außerhalb (z = 1, z = 19) unverändert
  for (const z of [0.9, 19.1]) assert.ok(Math.abs(randAb(tb, k, 5, z, 1) - welle(z)) < 0.3);
});

test('Klick neben dem Rand meldet einen Fehler', () => {
  const tb = wand(0.5, (x) => (x < 10 ? 1 : 2));
  const r = randGerade(new Fueller(tb), [3, 0, 4], [3, 0, 16], 0.1);
  assert.ok(r.fehler);
  assert.equal(r.aenderungen.length, 0);
});

test('dritte Farbe in der Nähe bleibt unberührt', () => {
  const k = 0.25;
  const welle = (z: number) => 10 + 0.5 * Math.sin(z);
  const tb = wand(k, (x, z) => (x >= 8.5 && x < 9.25 && z > 9 && z < 11 ? 3 : x < welle(z) ? 1 : 2));
  const r = randGerade(new Fueller(tb), [welle(4), 0, 4], [welle(16), 0, 16], k / 4, 3);
  assert.equal(r.fehler, undefined, r.fehler);
  for (const { d, k: kn } of r.aenderungen) tb.setzen(d, kn);
  assert.equal(farbeBei(tb, k, 8.8, 10), 3);
});
