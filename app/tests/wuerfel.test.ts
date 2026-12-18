import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feldRichtung, richtungsName } from '../src/wuerfel.ts';

const VORNE = { n: [0, -1, 0] as [number, number, number], rechts: [1, 0, 0] as [number, number, number], unten: [0, 0, -1] as [number, number, number] };

test('Ansichtswürfel: Mitte = Seite, Rand = Kante, Ecke = Ecke', () => {
  assert.deepEqual(feldRichtung(VORNE, 1, 1), [0, -1, 0]);
  assert.equal(richtungsName(feldRichtung(VORNE, 1, 1)), 'Vorne');
  assert.equal(richtungsName(feldRichtung(VORNE, 2, 1)), 'Vorne rechts');
  assert.equal(richtungsName(feldRichtung(VORNE, 1, 0)), 'Vorne oben');
  assert.equal(richtungsName(feldRichtung(VORNE, 0, 2)), 'Vorne links unten');
});
