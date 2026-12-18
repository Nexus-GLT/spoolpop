// Maskottchen (0.9.13): Blick und Mund bleiben im Rahmen der Zeichnung
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BLICK_WEIT, blickRichtung, mundAus, mundTakt } from '../src/maskottchen.ts';

test('Maskottchen: Pupillen schauen zum Ziel und bleiben im Augenweiß', () => {
  assert.deepEqual(blickRichtung(0, 0), [0, 0]);
  for (const [dx, dy] of [[900, 0], [-40, 25], [3, -700], [-500, -500]]) {
    const [x, y] = blickRichtung(dx, dy);
    assert.ok(Math.hypot(x, y) <= BLICK_WEIT + 1e-9);
    assert.ok(x * dx + y * dy > 0, 'Richtung stimmt');
  }
  assert.ok(BLICK_WEIT + 6.579 < 13.158);
});

test('Maskottchen: Stille hält den Mund zu, laute Stimme macht ihn auf', () => {
  assert.equal(mundAus(0), 0);
  assert.equal(mundAus(0.01), 0);
  assert.ok(mundAus(0.06) > 0.2 && mundAus(0.06) < mundAus(0.12));
  assert.equal(mundAus(0.9), 1);
});

test('Maskottchen: ohne Messung etwa 7 Mal je Sekunde auf und zu', () => {
  let wechsel = 0;
  let auf = false;
  for (let ms = 0; ms < 1000; ms += 5) {
    const m = mundTakt(ms);
    assert.ok(m >= 0 && m <= 1);
    if (!auf && m > 0.25) wechsel++;
    if (m > 0.25) auf = true;
    else if (m < 0.1) auf = false;
  }
  assert.equal(wechsel, 7);
});

test('Maskottchen: dieselben Farben und Augen wie im Zeichen', () => {
  const svg = readFileSync(new URL('../src/marke/spoolpop-zeichen.svg', import.meta.url), 'utf8');
  const ts = readFileSync(new URL('../src/maskottchen.ts', import.meta.url), 'utf8');
  for (const farbe of new Set(svg.match(/#[0-9A-F]{6}/g))) assert.ok(farbe === '#FFFFFF' || ts.includes(farbe), farbe);
  for (const x of ['33.935', '66.065']) assert.ok(svg.includes(`cx="${x}"`) && ts.includes(x));
});
