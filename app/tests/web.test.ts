import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hauptdatei } from '../src/web/auswahl.ts';
import { zuViel, SICHERUNG } from '../src/web/ablage.ts';
import { dreieckeSchaetzen, einwand } from '../src/web/groesse.ts';
import TEXTE from '../src/vorfuehrung-texte.json' with { type: 'json' };
import { formFuer } from '../src/touch/anordnung.ts';
import { umschreiben } from '../src/touch/worte.ts';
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

test('Anordnung: iPad quer, iPad und iPhone hochkant, iPhone quer', () => {
  assert.equal(formFuer(1080, 810), 'breit');
  assert.equal(formFuer(810, 1080), 'hoch');
  assert.equal(formFuer(390, 664), 'hoch');
  assert.equal(formFuer(750, 340), 'flach');
});

test('Texte: aus Klick und Maus wird Tippen und Finger', () => {
  assert.equal(umschreiben('Klick aufs Modell schneidet waagerecht in dieser Höhe.'), 'Tippen aufs Modell schneidet waagerecht in dieser Höhe.');
  assert.equal(umschreiben('Klick auf das Bild, das am besten aussieht. Dann „Übernehmen“.'), 'Tipp auf das Bild, das am besten aussieht. Dann „Übernehmen“.');
  assert.equal(umschreiben('Klick auf ein Objekt wählt es, Strg+Klick weitere dazu.'), 'Tippen auf ein Objekt wählt es, mit „Mehrere“ weitere dazu.');
  assert.equal(umschreiben('Mit gedrückter Maus über die Stelle fahren'), 'Mit dem Finger über die Stelle fahren');
});

test('Texte: in den Vorführungen bleibt nichts von der Maus übrig, und zweimal umschreiben ändert nichts', () => {
  const saetze = JSON.stringify(TEXTE).match(/"[^"]{12,}"/g)!;
  assert.ok(saetze.length > 50);
  for (const s of saetze) {
    const t = umschreiben(s);
    assert.ok(!/Maus|[Kk]lick|Rädchen|Strg/.test(t), t);
    assert.equal(umschreiben(t), t);
  }
});

test('Große Modelle: Dreiecke schätzen, ohne die Datei zu lesen', async () => {
  const stl = new Uint8Array(84 + 3 * 50);
  new DataView(stl.buffer).setUint32(80, 3, true);
  assert.equal(await dreieckeSchaetzen(new Blob([stl]), 'a.STL'), 3);
  assert.equal(await dreieckeSchaetzen(new Blob(['solid ' + ' '.repeat(2494)]), 'a.stl'), 10);
  // 12 Dreiecke und ein Zylinder: die Größenordnung muss stimmen
  const echt = readFileSync(new URL('../kern/tests/daten/wuerfel_zylinder_bemalt.3mf', import.meta.url));
  const n = await dreieckeSchaetzen(new Blob([echt]), 'a.3mf');
  assert.ok(n! > 100 && n! < 10000, String(n));
  for (const kaputt of ['', 'PK', echt.subarray(0, 5000), echt.subarray(5000)]) {
    await dreieckeSchaetzen(new Blob([kaputt]), 'a.3mf');
  }
  assert.equal(await dreieckeSchaetzen(new Blob(['x']), 'a.obj'), null);
});

test('Große Modelle: fragen, bei mehr als 1 GB ablehnen', () => {
  assert.equal(einwand(2_000_000, 1e8), null);
  assert.equal(einwand(null, 1e8), null);
  assert.match(einwand(3_140_000, 1e8)!.frage, /etwa 3,1 Millionen/);
  assert.equal(einwand(null, 2e9)!.geht, false);
});
