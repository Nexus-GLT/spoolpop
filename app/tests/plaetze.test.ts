// Filamentplätze gelten für alle Platten einer Datei. Start: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blatt } from '../src/baum.ts';
import { TeilBemalung } from '../src/bemalung.ts';
import type { TeilDaten } from '../src/modell.ts';
import { belegtePlaetze, FARBEN_MAX, freiePlaetze } from '../src/plaetze.ts';

/** Teil auf einer Platte, dessen Dreiecke diese Filamente haben */
function teil(nr: number, platte: number, filament: number[], grund = filament[0]): TeilBemalung {
  const kopf = { name: 'T', objekt: 'T', objekt_nr: nr, platte, punkte: 3, dreiecke: filament.length, grund, gespiegelt: false, geteilt: 0, farbig: false };
  const daten = { kopf, positionen: new Float32Array(9), indizes: new Uint32Array(filament.length * 3), filament: Uint8Array.from(filament), geteilt: new Map(), scanfarben: null };
  return new TeilBemalung(nr, daten as unknown as TeilDaten);
}

test('Farbe auf einer anderen Platte gilt als belegt', () => {
  // Christians Fund vom 01.01.2027: Platte 1 benutzt Platz 1, Platte 2 Platz 2. Platz 2 galt als frei.
  const teile = [teil(0, 0, [1, 1]), teil(1, 1, [2, 2])];
  assert.deepEqual([...belegtePlaetze(teile)], [1, 2]);
  assert.deepEqual(freiePlaetze(teile, 1), [3]);
});

test('fein gemalte Stellen zählen mit', () => {
  const t = teil(0, 1, [1, 1]);
  t.setzen(1, { f: 0, s: 1, b: 0, k: [blatt(1), blatt(4)] });
  assert.deepEqual([...belegtePlaetze([t])].sort(), [1, 4]);
  assert.deepEqual(freiePlaetze([t], 3), [2, 3, 5]);
});

test('Grundfarbe eines ganz übermalten Teils kommt zuletzt dran', () => {
  const t = teil(0, 0, [2, 2], 1);
  assert.deepEqual(freiePlaetze([t], 1), [3]);
  assert.equal(freiePlaetze([t], FARBEN_MAX - 1)!.at(-1), 1);
});

test('mehr als 16 Farben gehen nicht', () => {
  const alle = Array.from({ length: FARBEN_MAX }, (_, i) => i + 1);
  assert.equal(freiePlaetze([teil(0, 0, alle.slice(0, 8)), teil(1, 1, alle.slice(8))], 1), null);
});
