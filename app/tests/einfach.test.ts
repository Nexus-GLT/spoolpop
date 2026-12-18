// Tests für den Einfach-Modus: Stelle anmalen (Bereich als Pinsel), Lücken im Bereich
// schließen, Zacken finden und glätten. Start: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Formung } from '../src/formen.ts';
import { kugel, pruefeDicht, quader, teilAus } from './netze.ts';

function oben(f: Formung): number {
  let beste = 0;
  for (let v = 1; v < f.nP; v++) if (f.pos[v * 3 + 2] > f.pos[beste * 3 + 2]) beste = v;
  return beste;
}

const markiert = (f: Formung) => {
  let n = 0;
  for (let d = 0; d < f.nD; d++) if (f.maske[d]) n++;
  return n;
};

const flaeche = (f: Formung) => {
  let a = 0;
  for (let d = 0; d < f.nD; d++) if (f.maske[d]) a += f.fa[d];
  return a;
};

test('Anmalen markiert die Dreiecke im Pinsel, Wegnehmen nimmt sie wieder heraus', () => {
  const f = new Formung(kugel(20, 3));
  const v0 = oben(f);
  const pos0 = f.pos.slice(0, f.nP * 3);
  f.zugBeginnen();
  const a = f.markieren(f.ecken(f.stern[v0][0]), [0, 0, 20], 6, false);
  const r = f.zugBeenden();
  assert.ok(r, 'Anmalen ist ein Schritt für Rückgängig');
  assert.ok(a.dreiecke.size > 0);
  const n = flaeche(f);
  assert.ok(n > 0, 'etwas ist markiert');
  // Nur in der Nähe der Spitze
  for (let d = 0; d < f.nD; d++) {
    if (!f.maske[d]) continue;
    for (const v of f.ecken(d)) assert.ok(f.pos[v * 3 + 2] > 12, `markiertes Dreieck weit unten (z ${f.pos[v * 3 + 2]})`);
  }
  // Die Form selbst ändert sich nicht (höchstens feiner geteilt)
  if (f.nP * 3 === pos0.length) assert.deepEqual([...f.pos.slice(0, f.nP * 3)], [...pos0]);
  pruefeDicht(f);
  // Wegnehmen
  f.zugBeginnen();
  f.markieren(f.ecken(f.stern[oben(f)][0]), [0, 0, 20], 3, true);
  f.zugBeenden();
  assert.ok(flaeche(f) < n - 1, `Wegnehmen nimmt Fläche heraus (${flaeche(f).toFixed(1)} statt ${n.toFixed(1)} mm²)`);
  // Rückgängig holt den Stand vor dem Anmalen (ohne Bereich)
  f.wiederherstellen(r!.vorher);
  assert.equal(markiert(f), 0);
});

test('Anmalen wirkt auch dann, wenn schon ein Bereich besteht und „nur im Bereich“ gilt', () => {
  const f = new Formung(kugel(20, 3));
  f.markieren(f.ecken(f.stern[oben(f)][0]), [0, 0, 20], 4, false);
  const n = markiert(f);
  f.nurMaske = true;
  // Stelle an der Seite (außerhalb des Bereichs)
  let seite = 0;
  for (let v = 1; v < f.nP; v++) if (f.pos[v * 3] > f.pos[seite * 3]) seite = v;
  f.markieren(f.ecken(f.stern[seite][0]), [f.pos[seite * 3], f.pos[seite * 3 + 1], f.pos[seite * 3 + 2]], 4, false);
  assert.ok(markiert(f) > n, 'zweite Stelle kommt dazu');
  assert.equal(f.nurMaske, true, 'Einstellung bleibt');
});

test('Lücken im angemalten Bereich werden geschlossen, der Rest des Teils nicht', () => {
  const f = new Formung(kugel(20, 3));
  // Ring um die Spitze anmalen: alle Dreiecke mit 12 < z < 18
  for (let d = 0; d < f.nD; d++) {
    const z = f.ecken(d).reduce((s, v) => s + f.pos[v * 3 + 2], 0) / 3;
    if (z > 12 && z < 18) f.maske[d] = 1;
  }
  const vorher = markiert(f);
  const dazu = f.maskeLueckenSchliessen();
  assert.ok(dazu > 0, 'die Kappe oben (Lücke im Ring) kommt dazu');
  for (let d = 0; d < f.nD; d++) {
    const z = f.ecken(d).reduce((s, v) => s + f.pos[v * 3 + 2], 0) / 3;
    if (z >= 18) assert.equal(f.maske[d], 1, 'Kappe markiert');
    if (z <= 12) assert.equal(f.maske[d], 0, 'große Unterseite bleibt frei');
  }
  assert.equal(markiert(f), vorher + dazu);
});

test('Zacken: ein herausgezogener Punkt wird gefunden und geglättet, Ecken eines Quaders nicht', () => {
  const { pos, idx } = quader([0, 0, 0], [20, 20, 20], 2);
  const q = new Formung(teilAus(pos, idx));
  assert.equal(q.zackenFinden().length, 0, 'Würfelecken sind keine Zacken');
  const f = new Formung(kugel(20, 3));
  assert.equal(f.zackenFinden().length, 0, 'glatte Kugel hat keine Zacken');
  const v = oben(f);
  const z0 = f.pos[v * 3 + 2];
  f.pos[v * 3 + 2] += 12;
  const gefunden = f.zackenFinden();
  assert.deepEqual(gefunden, [v]);
  f.zugBeginnen();
  f.zackenGlaetten(gefunden);
  assert.ok(f.zugBeenden(), 'Glätten ist ein Schritt für Rückgängig');
  assert.ok(Math.abs(f.pos[v * 3 + 2] - z0) < 1.5, `Spitze wieder bei ${f.pos[v * 3 + 2]} (vorher ${z0})`);
  assert.equal(f.zackenFinden().length, 0);
});
