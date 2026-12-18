// Tests für die Prüf-Ampel vor dem Drucken (0.9.12)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ampel, gesamt, messen, type AmpelLage, type Messteil, type Punktart } from '../src/ampel.ts';
import type { Pruefergebnis } from '../src/pruefung.ts';
import { quader } from './netze.ts';

const kasten = (o: number[], l: number[], objekt = 0, platte = 0): Messteil => {
  const n = quader(o, l, Math.max(...l) / 2);
  return { objekt, platte, positionen: new Float32Array(n.pos), indizes: new Uint32Array(n.idx) };
};
const gut = (): Pruefergebnis => ({ stellen: [], anzahl: { loch: 0, zacken: 0, kruemel: 0, duenn: 0, schwebt: 0 }, ohne: [] });
const lage = (teile: Messteil[], mehr: Partial<AmpelLage> = {}, versatz: [number, number][] = [[0, 0]]): AmpelLage => ({
  messung: messen(teile, versatz, 0.2),
  bett: [256, 256],
  hoehe: 250,
  drucker: 'P1S',
  stuetzen: 'aus',
  wechsel: 0,
  spuel: [0.2, 0.5],
  check: gut(),
  ...mehr,
});
const punkt = (l: AmpelLage, art: Punktart) => ampel(l).find((p) => p.art === art)!;

test('Würfel auf der Platte: alles grün', () => {
  const l = lage([kasten([100, 100, 0], [20, 20, 20])]);
  assert.equal(gesamt(ampel(l)), 'gruen');
  assert.equal(ampel(l).length, 6);
  assert.ok(Math.abs(l.messung.volumen - 8000) < 1);
});

test('Platte: daneben, zu groß, zu hoch; die zweite Platte zählt ab ihrer eigenen Ecke', () => {
  assert.equal(punkt(lage([kasten([250, 100, 0], [20, 20, 20])]), 'platte').tun?.wert, 'anordnen:0');
  assert.equal(punkt(lage([kasten([0, 0, 0], [300, 20, 20])]), 'platte').tun?.wert, 'groesse:0');
  const hoch = [kasten([100, 100, 0], [20, 20, 260])];
  assert.equal(punkt(lage(hoch), 'platte').licht, 'rot');
  assert.equal(punkt(lage(hoch, { hoehe: null }), 'platte').licht, 'gruen');
  const zweite: [number, number][] = [[0, 0], [300, 0]];
  assert.equal(punkt(lage([kasten([310, 10, 0], [20, 20, 20], 0, 1)], {}, zweite), 'platte').licht, 'gruen');
  assert.equal(punkt(lage([kasten([10, 10, 0], [20, 20, 20], 0, 1)], {}, zweite), 'platte').tun?.wert, 'anordnen:1');
});

test('Überhang: Tischplatte braucht Stützen, eingeschaltet wird es grün; auch umgestülpt', () => {
  const tisch = [kasten([100, 100, 0], [10, 10, 20]), kasten([80, 80, 20], [50, 50, 5])];
  assert.ok(Math.abs(messen(tisch, [[0, 0]], 0.2).ueberhang - 2500) < 1);
  assert.equal(punkt(lage(tisch), 'ueberhang').tun?.wert, 'stuetzen');
  const an = punkt(lage(tisch, { stuetzen: 'an' }), 'ueberhang');
  assert.deepEqual([an.licht, an.tun?.text], ['gruen', 'Ausschalten']);
  assert.equal(punkt(lage(tisch, { stuetzen: 'datei' }), 'ueberhang').tun, null);
  const um = tisch.map((t) => ({ ...t, indizes: t.indizes.map((_, i) => t.indizes[i - (i % 3) + [0, 2, 1][i % 3]]) }));
  assert.ok(Math.abs(messen(um, [[0, 0]], 0.2).ueberhang - 2500) < 1);
});

test('Farbwechsel: wenige sind egal, viel Abfall an einem kleinen Modell nicht', () => {
  const klein = [kasten([100, 100, 0], [20, 20, 20])];
  assert.equal(punkt(lage(klein, { wechsel: 20 }), 'farben').licht, 'gruen');
  assert.equal(punkt(lage(klein, { wechsel: 300 }), 'farben').licht, 'gelb');
  // Großes Modell (rund 500 g gedruckt): 105 g Abfall sind verhältnismäßig wenig
  assert.equal(punkt(lage([kasten([50, 50, 0], [100, 100, 100])], { wechsel: 300 }), 'farben').licht, 'gruen');
});

test('Funde aus dem Modell-Check: rot, gelb und „nicht geprüft“', () => {
  const t = [kasten([100, 100, 0], [20, 20, 20])];
  const c = gut();
  c.anzahl.schwebt = 1;
  c.anzahl.loch = 3;
  const l = lage(t, { check: c });
  assert.equal(punkt(l, 'luft').licht, 'rot');
  assert.match(punkt(l, 'loecher').text, /^3 Löcher/);
  assert.equal(punkt(l, 'loecher').tun?.wert, 'stelle:loch');
  assert.equal(punkt(l, 'waende').licht, 'gruen');
  assert.equal(punkt(lage(t, { check: null }), 'waende').licht, 'gelb');
});
