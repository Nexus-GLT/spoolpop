// Tests für „Ganz durch“ (Bereich als Loch durch den ganzen Körper drücken)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Formung } from '../src/formen.ts';
import { koerperNetz } from '../src/koerper.ts';
import { bereichDurchstossen } from '../src/bereich.ts';
import { pruefeDicht, teilAus, volumen } from './netze.ts';

function markieren(f: Formung, drin: (x: number, y: number, z: number) => boolean) {
  f.maske.fill(0);
  for (let d = 0; d < f.nD; d++) {
    let alle = true;
    for (let k = 0; k < 3; k++) {
      const v = f.idx[d * 3 + k];
      if (!drin(f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2])) alle = false;
    }
    f.maske[d] = alle ? 1 : 0;
  }
}

test('Ganz durch: Quadrat auf der Deckfläche wird ein Loch bis zum Boden', () => {
  const n = koerperNetz('quader', { breite: 20, tiefe: 20, hoehe: 20, durchmesser: 20, oben: 0 });
  const f = new Formung(teilAus(Array.from(n.pos), Array.from(n.idx)));
  const v0 = volumen(f);
  markieren(f, (x, y, z) => z > 19.9 && Math.abs(x) < 4.5 && Math.abs(y) < 4.5);
  f.zugBeginnen();
  const a = bereichDurchstossen(f);
  assert.ok(typeof a !== 'string', String(a));
  assert.ok(f.zugBeenden(), 'Schritt für Rückgängig');
  pruefeDicht(f);
  // 8 × 8 × 20 mm fehlen jetzt
  const v1 = volumen(f);
  assert.ok(Math.abs(v0 - v1 - 8 * 8 * 20) < 1, `Volumen ${v0} → ${v1}`);
  assert.ok(!f.hatBereich, 'Bereich ist weg');
  // Kein Punkt hängt lose herum
  for (let v = 0; v < f.nP; v++) assert.ok(f.stern[v].length > 0, `Punkt ${v} ohne Dreieck`);
});

test('Ganz durch: schräger Rand und Rückgängig', () => {
  const n = koerperNetz('zylinder', { breite: 30, tiefe: 30, hoehe: 12, durchmesser: 30, oben: 0 });
  const f = new Formung(teilAus(Array.from(n.pos), Array.from(n.idx)));
  const v0 = volumen(f);
  const nD0 = f.nD;
  // Bereich: Kreis r < 5 auf der Deckfläche (Zylinder steht auf z = 0)
  let zmax = 0;
  for (let v = 0; v < f.nP; v++) zmax = Math.max(zmax, f.pos[v * 3 + 2]);
  // Deckfläche fein genug machen, damit ein Kreis drauf passt
  const a0 = { dreiecke: new Set<number>(), topologie: false };
  (f as unknown as { verfeinern: (t: number[], l: number, a: unknown) => void }).verfeinern(
    Array.from({ length: f.nD }, (_, i) => i),
    1.5,
    a0,
  );
  markieren(f, (x, y, z) => z > zmax - 0.01 && Math.hypot(x, y) < 5);
  f.zugBeginnen();
  const a = bereichDurchstossen(f);
  assert.ok(typeof a !== 'string', String(a));
  const r = f.zugBeenden();
  assert.ok(r);
  pruefeDicht(f);
  assert.ok(volumen(f) < v0 - 0.5 * Math.PI * 16 * zmax, 'Loch abgezogen');
  // Rückgängig holt den alten Zustand
  f.wiederherstellen(r.vorher);
  assert.ok(f.nD > nD0, 'verfeinerter Stand von vorher');
  pruefeDicht(f);
});
