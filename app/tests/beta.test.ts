// Beta-Schalter (0.9.15): Schichten von Hand ziehen ist aus, der Code bleibt
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SCHICHTEN_VON_HAND } from '../src/beta.ts';

test('Beta: Werkstatt → Schichten → Reparieren ist aus und nur über den Schalter erreichbar', () => {
  assert.equal(SCHICHTEN_VON_HAND, false);
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const zeile = main.split('\n').find((z) => z.trimStart().startsWith('schichten: { titel:'))!;
  assert.ok(zeile.includes("SCHICHTEN_VON_HAND ? (['schichtreparatur']"), zeile);
  const vorschlaege = readFileSync(new URL('../src/vorschlaege.ts', import.meta.url), 'utf8');
  assert.ok(vorschlaege.includes("SCHICHTEN_VON_HAND && this.alle.every((k) => k.art === 'glaetten')"));
});
