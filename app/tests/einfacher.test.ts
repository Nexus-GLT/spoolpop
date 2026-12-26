// „Weniger auf einmal“: Füllweiten und was hinter „Mehr“ steht
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { TeilDaten } from '../src/modell.ts';
import { TeilBemalung } from '../src/bemalung.ts';
import { Fueller, bereichFaerben } from '../src/fuellen.ts';
import { PALETTE } from '../src/palette.ts';
import { schnittStart } from '../src/schnittstart.ts';

const lesen = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/** Würfel mit 10 mm, die ersten zwei Dreiecke (unten) in Farbe 2 */
function wuerfel() {
  const teil = {
    kopf: { grund: 1, gespiegelt: false },
    positionen: new Float32Array([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0, 0, 0, 10, 10, 0, 10, 10, 10, 10, 0, 10, 10]),
    indizes: new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]),
    filament: new Uint8Array([2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]),
    geteilt: new Map(),
  } as unknown as TeilDaten;
  return new TeilBemalung(0, teil);
}

test('Füllen am Würfel: bis zur Kante 2, gleiche Farbe 10, ganzes Teil 12 Dreiecke', () => {
  const fu = new Fueller(wuerfel());
  assert.equal(fu.bereich(2, [5, 2, 10], 25).ganz.length, 2);
  assert.equal(fu.bereich(2, [5, 2, 10], null).ganz.length, 10);
  const alles = fu.ganzesTeil();
  assert.equal(alles.ganz.length, 12);
  const gefaerbt: number[] = [];
  bereichFaerben(alles, 3, (d) => gefaerbt.push(d));
  assert.deepEqual(gefaerbt, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
});

test('Hinter „Mehr“ stehen nur Werkzeuge ihrer Aufgabe, und vorne bleibt immer etwas', () => {
  const main = lesen('src/main.ts');
  const gruppen = main.slice(main.indexOf('const GRUPPEN'), main.indexOf('const REIHE'));
  const mehr = main.slice(main.indexOf('const UNTER_MEHR'), main.indexOf('const mehrOffen'));
  const zeilen = [...mehr.matchAll(/^ {2}(\w+): \[(.*)\]/gm)];
  assert.equal(zeilen.length, 4);
  for (const [, g, liste] of zeilen) {
    const zeile = gruppen.split('\n').find((z) => z.startsWith(`  ${g}: {`))!;
    const namen = [...liste.matchAll(/'(\w+)'/g)].map((m) => m[1]);
    for (const n of namen) assert.ok(zeile.includes(`'${n}'`), `${n} gehört nicht zu ${g}`);
    const vorne = [...zeile.matchAll(/'(\w+)'/g)].map((m) => m[1]).filter((n) => !namen.includes(n));
    assert.ok(vorne.length >= 2, `${g} zeigt vorne zu wenig`);
  }
});

test('Die zwölf beliebten Farben gibt es in der Palette', () => {
  const main = lesen('src/main.ts');
  const codes = [...main.slice(main.indexOf('const BELIEBT')).split(';')[0].matchAll(/'(\d+)'/g)].map((m) => m[1]);
  assert.equal(codes.length, 12);
  for (const c of codes) assert.ok(PALETTE[0].farben.some((f) => f.code === c), c);
});

test('Schneiden: Klick auf Ober- oder Unterseite beginnt in der Mitte, sonst auf Klickhöhe', () => {
  assert.equal(schnittStart(40, 0, 40), 20);
  assert.equal(schnittStart(39.8, 0, 40), 20);
  assert.equal(schnittStart(0.1, 0, 40), 20);
  assert.equal(schnittStart(12, 0, 40), 12);
  // Dünne Platte: Der Rand darf nicht das ganze Teil ausmachen
  assert.equal(schnittStart(0.2, 0, 0.5), 0.2);
  assert.equal(schnittStart(-5, -5, 5), 0);
});
