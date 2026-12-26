import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hauptdatei } from '../src/web/auswahl.ts';
import { zuViel, SICHERUNG } from '../src/web/ablage.ts';
import { schwenken, type Blick, type Punkt, type Rahmen } from '../src/touch/zweifinger.ts';

const MB = 1024 * 1024;

test('Modelldatei wird zwischen Farbtabelle und Bildern gefunden', () => {
  assert.equal(hauptdatei(['holz.png', 'figur.mtl', 'Figur.OBJ']), 2);
  assert.equal(hauptdatei(['nur.txt']), 0);
});

test('Ablage: älteste zuerst weg, Sicherung und neue Datei bleiben', () => {
  const viele = Array.from({ length: 14 }, (_, i) => ({ name: `d${i}`, zeit: i, bytes: MB }));
  assert.deepEqual(zuViel(viele, 'd13').sort(), ['d0', 'd1']);
  assert.deepEqual(zuViel([{ name: 'neu', zeit: 3, bytes: 500 * MB }, { name: 'alt', zeit: 2, bytes: MB }, { name: SICHERUNG, zeit: 1, bytes: MB }], 'neu'), ['alt']);
});

const r: Rahmen = { rechts: [1, 0, 0], oben: [0, 0, 1], halberWinkel: Math.PI / 8, mitte: { x: 400, y: 300 }, hoehe: 600 };
/** Welcher Weltpunkt in der Ebene des Drehpunkts liegt unter dem Bildschirmpunkt? */
const unter = (b: Blick, p: Punkt) => {
  const k = (2 * Math.tan(r.halberWinkel) * b.abstand) / r.hoehe;
  return [b.ziel[0] + (p.x - r.mitte.x) * k, b.ziel[2] + (r.mitte.y - p.y) * k];
};

test('Zwei Finger: die Stelle zwischen den Fingern bleibt zwischen den Fingern', () => {
  const b: Blick = { ziel: [5, 0, 10], abstand: 200 };
  const neu = schwenken(b, r, [{ x: 100, y: 100 }, { x: 200, y: 100 }], [{ x: 250, y: 220 }, { x: 450, y: 220 }], [1, 1e5]);
  assert.equal(neu.abstand, 100);
  const vorher = unter(b, { x: 150, y: 100 });
  const nachher = unter(neu, { x: 350, y: 220 });
  vorher.forEach((v, i) => assert.ok(Math.abs(v - nachher[i]) < 1e-9));
});

test('Zwei Finger: Zoom bleibt in den Grenzen', () => {
  const neu = schwenken({ ziel: [0, 0, 0], abstand: 2 }, r, [{ x: 0, y: 0 }, { x: 30, y: 0 }], [{ x: 0, y: 0 }, { x: 600, y: 0 }], [1, 10]);
  assert.equal(neu.abstand, 1);
});
