// Tests für große Dellen (Spoolpop 0.9.14): kleine Markierung mitten in einer großen, tiefen Delle und
// Dellen bis über eine Kante. Die Kiste hat wie CAD-Buchstaben wenige große Dreiecke auf den Flächen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Formung } from '../src/formen.ts';
import { bisZumHeilenRand } from '../src/heilerrand.ts';
import { Reparatur, type VorschlagArt } from '../src/vorschlaege.ts';
import { pruefeDicht, quader, teilAus } from './netze.ts';

/** Kiste 60 × 20 × 50 mm, Raster 10 mm; Abstand eines Punkts zu ihrer Oberfläche (+ = außen) */
const kiste = () => new Formung(teilAus(...(Object.values(quader([0, 0, 0], [60, 20, 50], 10)) as [number[], number[]])));
const zurKiste = (x: number, y: number, z: number) => {
  const d = [-x, x - 60, -y, y - 20, -z, z - 50];
  const aussen = Math.hypot(...d.map((q) => Math.max(q, 0)));
  return aussen > 0 ? aussen : Math.max(...d);
};

/** Delle in die Vorderseite (y = 0) drücken wie „Zeig's mir“ (Radius r, Tiefe t), dann am Grund anmalen */
function delleUndAnmalen(f: Formung, x: number, z: number, r: number, t: number, malen: number) {
  const m: [number, number, number] = [x, 0, z];
  f.zugBeginnen();
  f.ziehen(f.ecken(f.stern[f.naechsterPunkt(m)][0]), m, r, -t);
  f.zugBeenden();
  const v = f.naechsterPunkt([x, t, z]);
  f.maske.fill(0);
  f.markieren([v], [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]], malen, false);
  f.maskeLueckenSchliessen();
}

/** Größte Abweichung von der Kiste nach dem Vorschlag `art` */
function rest(f: Formung, r: Reparatur, art: VorschlagArt): number {
  assert.equal(typeof r.zeigen(art), 'object', art);
  pruefeDicht(f);
  let max = 0;
  for (let v = 0; v < f.nP; v++) if (f.stern[v].length) max = Math.max(max, Math.abs(zurKiste(f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2])));
  return max;
}

function rechnen(f: Formung) {
  f.zugBeginnen();
  const r = new Reparatur(f, null);
  for (const _ of r.rechnen());
  return r;
}

for (const malen of [3, 6, 12])
  test(`Große Delle (11 mm, 5 mm tief) vorn mitten, ${malen} mm angemalt: die Stelle wächst über die ganze Mulde`, () => {
    const f = kiste();
    delleUndAnmalen(f, 30, 25, 11, 5, malen);
    const r = rechnen(f);
    assert.equal(r.befund!.art, 'delle');
    const erste = r.empfohlen!;
    assert.ok(erste === 'flach' || erste === 'glatt', `${r.kandidaten.map((k) => k.art)}`);
    assert.ok(r.sicherEmpfohlen);
    const mm = rest(f, r, erste);
    console.log(`  ${malen} mm: ${erste} Rest ${mm.toFixed(3)} mm`);
    assert.ok(mm <= 0.05, `${erste}: ${mm}`);
  });

test('Kleine Markierung in großer Delle: ohne die heile Fläche weiter draußen bliebe die Mulde', () => {
  const f = kiste();
  delleUndAnmalen(f, 30, 25, 11, 5, 3);
  const st = f.bereichDreiecke();
  const ohne = bisZumHeilenRand(f, st, () => false, false);
  const mit = bisZumHeilenRand(f, st, () => false, true);
  assert.ok(!ohne.gross && mit.gross);
  assert.ok(mit.bezug?.eben && mit.genau);
  assert.ok(mit.stelle.length > ohne.stelle.length, `${mit.stelle.length} > ${ohne.stelle.length}`);
});

for (const [x, malen] of [[54, 4.5], [55, 9]] as const)
  test(`Delle bis über die rechte Kante (Mitte ${60 - x} mm davor, ${malen} mm angemalt): Vorderseite und Seite kommen wieder`, () => {
    const f = kiste();
    delleUndAnmalen(f, x, 25, 11, 4, malen);
    const r = rechnen(f);
    const gut = r.kandidaten.filter((k) => k.art !== 'glaetten');
    assert.ok(gut.length, r.kandidaten.map((k) => k.art).join());
    let beste = Infinity;
    for (const k of gut) beste = Math.min(beste, rest(f, r, k.art));
    const erste = rest(f, r, r.empfohlen!);
    console.log(`  ${r.kandidaten.map((k) => k.art).join(', ')}: erste ${erste.toFixed(3)}, beste ${beste.toFixed(3)} mm`);
    assert.ok(erste <= 0.35, `erste ${r.empfohlen}: ${erste}`);
  });

for (const malen of [3, 6])
  test(`Große Delle bis an die Unterkante (Mitte 8 mm hoch, ${malen} mm angemalt): nichts geht unter die Platte, der beste Vorschlag ist gut`, () => {
    const f = kiste();
    delleUndAnmalen(f, 30, 8, 11, 4, malen);
    const r = rechnen(f);
    assert.ok(r.kandidaten.length, r.fehler ?? '');
    for (const k of r.kandidaten) {
      if (k.art === 'glaetten') continue;
      assert.equal(typeof r.zeigen(k.art), 'object', k.art);
      for (let v = 0; v < f.nP; v++) if (f.stern[v].length) assert.ok(f.pos[v * 3 + 2] > -0.01, `${k.art}: Punkt unter der Platte`);
    }
    const besterRest = Math.min(...r.kandidaten.filter((k) => k.art !== 'glaetten').map((k) => rest(f, r, k.art)));
    console.log(`  Unterkante, ${malen} mm: bester Rest ${besterRest.toFixed(3)} mm`);
    assert.ok(besterRest <= 0.35, `${besterRest}`);
  });
