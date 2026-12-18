// Tests für die Reparatur-Vorschläge (0.9.12): Was ist kaputt, wo liegt es, was wird vorgeschlagen?
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { befundSatz, dreieckeVon, eckenVon, eherFlach, Flaeche, knickLaenge, lageVon, lochRaender } from '../src/diagnose.ts';
import { Formung } from '../src/formen.ts';
import { bisZumHeilenRand, nurEineSeite } from '../src/heilerrand.ts';
import { besteSicht, blickrichtung, pruefenGanz, sichtproben, zumAnmalen, type Pruefteil, type Stelle } from '../src/pruefung.ts';
import { umrisseSchneiden, type Schichteinteilung } from '../src/schichtautomatik.ts';
import { MAX_VORSCHLAEGE, Reparatur, type VorschlagArt } from '../src/vorschlaege.ts';
import { kreuzBalken, kugel, pruefeDicht, quader, teilAus, volumen } from './netze.ts';

/** Schichten zu 0,2 mm ab z = 0 */
const schichten = (hoehe: number): Schichteinteilung => ({
  grenzen: (nr) => [(nr - 1) * 0.2, nr * 0.2],
  bei: (z) => Math.max(1, Math.floor(z / 0.2 + 1e-6) + 1),
  zahl: Math.round(hoehe / 0.2),
});

/** Stehender Zylinder (Radius r, Höhe h), Wand im Raster, Boden und Deckel als Fächer mit Ringen */
function zylinder(r: number, h: number, n: number, m: number): Formung {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= m; j++)
    for (let i = 0; i < n; i++) {
      const w = (i / n) * Math.PI * 2;
      pos.push(Math.cos(w) * r, Math.sin(w) * r, (j / m) * h);
    }
  for (let j = 0; j < m; j++)
    for (let i = 0; i < n; i++) {
      const a = j * n + i;
      const b = j * n + ((i + 1) % n);
      idx.push(a, b, b + n, a, b + n, a + n);
    }
  const u = pos.length / 3;
  pos.push(0, 0, 0, 0, 0, h);
  for (let i = 0; i < n; i++) {
    const i2 = (i + 1) % n;
    idx.push(u, i2, i, u + 1, m * n + i, m * n + i2);
  }
  return new Formung(teilAus(pos, idx));
}

function naechstes(f: Formung, m: [number, number, number]): number {
  return f.naechsterPunkt(m);
}

/** Fläche um m ziehen (Beule) oder drücken (Delle), danach dort anmalen */
function beule(f: Formung, m: [number, number, number], r: number, hoehe: number, gemalt = r * 1.3) {
  const v = naechstes(f, m);
  f.ziehen([v], m, r, hoehe);
  anmalen(f, m, gemalt);
}
function anmalen(f: Formung, m: [number, number, number], r: number) {
  f.maske.fill(0);
  f.markieren([naechstes(f, m)], m, r, false);
  f.maskeLueckenSchliessen();
}

/** Alles durchrechnen wie die Oberfläche; gibt die Reparatur und die Reihenfolge der Bildchen zurück */
function rechnen(f: Formung, s: Schichteinteilung | null) {
  f.zugBeginnen();
  const r = new Reparatur(f, s);
  const bilder: VorschlagArt[] = [];
  for (const x of r.rechnen()) if (x.art === 'bild') bilder.push(x.vorschlag);
  const arten = r.kandidaten.map((k) => k.art);
  console.log(`  ${r.befund ? befundSatz(r.befund) : r.fehler} (${r.befund?.hoehe.toFixed(2)} mm) → ${r.kandidaten.map((k) => `${k.art} ${k.wert.toFixed(2)}`).join(', ')}`);
  assert.ok(arten.length <= MAX_VORSCHLAEGE);
  for (const a of arten) assert.ok(bilder.includes(a), `Bildchen für ${a}`);
  for (const k of r.kandidaten) assert.ok(k.titel && k.grund.endsWith('.'), `Begründung für ${k.art}`);
  return { r, arten };
}

test('Kugel mit Delle oben: flach, Delle, „Rund weiter“ empfohlen, keine Schichten', () => {
  const f = new Formung(kugel(20, 5, [0, 0, 20]));
  const v0 = volumen(f);
  beule(f, [0, 0, 40], 6, -2);
  const { r, arten } = rechnen(f, schichten(40));
  assert.equal(r.befund!.lage, 'oben');
  assert.equal(r.befund!.art, 'delle');
  assert.equal(befundSatz(r.befund!), 'Erkannt: Delle oben auf der Form');
  // Ringsum rund und 2 mm tief: „Flach“ und „Glätten“ würden hier nur schaden
  assert.deepEqual(arten, ['glatt']);
  // Der empfohlene steht im Netz und macht die Kugel wieder rund
  assert.equal(r.gezeigt, 'glatt');
  pruefeDicht(f);
  assert.ok(Math.abs(volumen(f) / v0 - 1) < 0.002, `Volumen ${volumen(f)} statt ${v0}`);
});

/** Kiste 60×8×50 im 1-mm-Raster, vorn mitten eine Gauss-Delle 2,4 mm tief (Radius etwa 7 mm) */
function kisteMitDelle(): Formung {
  const { pos, idx } = quader([0, 0, 0], [60, 8, 50], 1);
  for (let v = 0; v < pos.length; v += 3) if (pos[v + 1] === 0) pos[v + 1] = 2.4 * Math.exp(-((Math.hypot(pos[v] - 30, pos[v + 2] - 25) / 3.5) ** 2));
  return new Formung(teilAus(pos, idx));
}
/** Größte Abweichung eines Vorschlags von der heilen Fläche, gemessen an allen Punkten in deren Nähe */
function rest(f: Formung, r: Reparatur, art: VorschlagArt, abstand: (x: number, y: number, z: number) => number): number {
  assert.equal(typeof r.zeigen(art), 'object', art);
  pruefeDicht(f);
  let max = 0;
  for (let v = 0; v < f.nP; v++) max = Math.max(max, Math.abs(abstand(f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2])));
  return max;
}
const vornAnDerKiste = (x: number, y: number, z: number) => (y < 4 && x > 1 && x < 59 && z > 1 && z < 49 ? y : 0);

for (const [name, x, z, radius] of [['mittig', 30, 25, 5.6], ['4 mm daneben', 34, 25, 5.6], ['4 mm schräg daneben', 27.2, 22.2, 5.6], ['ganz', 30, 25, 11]] as const)
  test(`Delle in der Kiste, ${name} angemalt: die Stelle wächst bis zum heilen Rand, keine Restdelle`, () => {
    const f = kisteMitDelle();
    anmalen(f, [x, 0, z], radius);
    const { r, arten } = rechnen(f, null);
    const flach = rest(f, r, 'flach', vornAnDerKiste);
    const rund = rest(f, r, 'glatt', vornAnDerKiste);
    console.log(`  Rest: flach ${flach.toFixed(3)}, rund ${rund.toFixed(3)} mm`);
    assert.equal(arten[0], 'flach');
    assert.ok(flach <= (name === 'ganz' ? 0.002 : 0.02), `flach ${flach}`);
    assert.ok(rund <= (name === 'ganz' ? 0.002 : 0.05), `rund ${rund}`);
    assert.equal(r.gewachsen, name !== 'ganz');
    if (name === 'ganz') assert.equal(r.randSatz, null);
    else assert.equal(r.randSatz, 'Die Delle ging über deinen Malrand hinaus, ich habe die Stelle etwas größer gemacht.');
  });

test('Delle in der Kugel, schief und zu klein angemalt: „Rund weiter“ trifft die Kugel', () => {
  const f = new Formung(kugel(20, 5, [0, 0, 20]));
  f.ziehen([naechstes(f, [0, 0, 40])], [0, 0, 40], 6, -2);
  anmalen(f, [2.5, 0, 39.8], 4.5);
  const { r, arten } = rechnen(f, null);
  assert.equal(arten[0], 'glatt');
  assert.ok(r.gewachsen);
  assert.ok(rest(f, r, 'glatt', (x, y, z) => Math.hypot(x, y, z - 20) - 20) <= 0.03);
});

test('Stelle wächst nur auf der Seite mit der Delle, nie über scharfe Kanten, nie auf die Unterseite', () => {
  const f = kisteMitDelle();
  anmalen(f, [34, 0, 25], 5.6);
  const vorher = new Set(f.bereichDreiecke());
  const r = bisZumHeilenRand(f, [...vorher]);
  assert.ok(r.heil && r.dazu > 0 && r.eben === true);
  const dazu = r.stelle.filter((d) => !vorher.has(d));
  for (const d of dazu) assert.ok(Math.min(...f.ecken(d).map((v) => Math.hypot(f.pos[v * 3] - 30, f.pos[v * 3 + 2] - 25))) < 8, 'weiter draußen ist alles heil');

  // Delle an der Unterkante der Vorderwand: Unterseite und Seitenwände bleiben draußen
  const { pos, idx } = quader([0, 0, 0], [20, 8, 20], 1);
  for (let v = 0; v < pos.length; v += 3) if (pos[v + 1] === 0) pos[v + 1] = 1.5 * Math.exp(-((Math.hypot(pos[v] - 4, pos[v + 2] - 4) / 3) ** 2));
  const g = new Formung(teilAus(pos, idx));
  anmalen(g, [5, 0, 5], 3);
  const vor = g.bereichDreiecke().length;
  const s = bisZumHeilenRand(g, g.bereichDreiecke());
  assert.ok(s.stelle.length > vor);
  for (const d of s.stelle) assert.ok(g.fn[d * 3 + 1] < -0.5, 'nur die Vorderwand');
});

/** Punkt am Pilz: Radius, Höhe, Winkel (Grad) */
const amPilz = (r: number, z: number, grad: number): [number, number, number] => [r * Math.cos((grad * Math.PI) / 180), r * Math.sin((grad * Math.PI) / 180), z];
for (const [name, orte] of [
  ['6 mm', [[19, 32.5, -100, 6]]],
  ['bis über die Hutkante', [[19, 32.5, -100, 6], [23, 27, -100, 6]]],
  ['dazu die heile Fläche darüber', [[19, 32.5, -100, 6], [15, 36, -100, 5]]],
  ['nur der untere Rand der Delle', [[21, 29.5, -100, 6]]],
  ['10 mm', [[19, 32.5, -100, 10]]],
] as [string, [number, number, number, number][]][])
  test(`Delle im Pilzhut, angemalt: ${name}. „Rund weiter“ füllt sie und lässt die Hutkante stehen`, () => {
    const { pos, idx } = pilz();
    const f = new Formung(teilAus(pos, idx));
    // Der Pilz ist rund: die Rückseite (halb herum gedreht) ist das heile Vorbild
    const heil = new Flaeche(eckenVon(f, Array.from({ length: f.nD }, (_, d) => d).filter((d) => f.pos[f.idx[d * 3] * 3 + 1] > 5)));
    f.maske.fill(0);
    for (const [r, z, w, radius] of orte) {
      const m = amPilz(r, z, w);
      f.markieren([naechstes(f, m)], m, radius, false);
    }
    f.maskeLueckenSchliessen();
    const { r, arten } = rechnen(f, null);
    assert.equal(r.befund!.art, 'delle');
    assert.equal(arten[0], 'glatt');
    assert.ok(!arten.includes('flach') && !arten.includes('glaetten'), arten.join());
    assert.equal(typeof r.zeigen('glatt'), 'object');
    let [lo, hi] = [0, 0];
    for (const d of f.bereichDreiecke())
      for (const v of f.ecken(d)) {
        const a = heil.abstand([-f.pos[v * 3], -f.pos[v * 3 + 1], f.pos[v * 3 + 2]]);
        [lo, hi] = [Math.min(lo, a), Math.max(hi, a)];
      }
    console.log(`  Rest ${lo.toFixed(3)} … ${hi.toFixed(3)} mm`);
    assert.ok(lo > -0.1 && hi < 0.1, `${lo} … ${hi}`);
  });

/** Kanten ohne Nachbar (der Pilz hat absichtlich ein Loch im Stiel) */
function offeneKanten(f: Formung): number {
  const kanten = new Set<string>();
  for (let d = 0; d < f.nD; d++) f.ecken(d).forEach((v, k, e) => kanten.add(`${v}>${e[(k + 1) % 3]}`));
  return [...kanten].filter((k) => !kanten.has(k.split('>').reverse().join('>'))).length;
}
/** Heile Stelle über der Delle im Pilzhut, auf die man beim Anmalen zielt */
const P0 = amPilz(19.06, 33.1, -101);
/** Pilz mit großer Markierung: alles bis `weit` mm um P0, das nach vorn zeigt (über die Hutkante bis zur Unterseite) */
function pilzGrossAngemalt(weit: number, form: (p: number[]) => number[] = (p) => p): Formung {
  const { pos, idx } = pilz();
  const f = new Formung(teilAus(pos, idx));
  const maske = Array.from({ length: f.nD }, (_, d) => {
    const m = [0, 1, 2].map((k) => f.ecken(d).reduce((s, v) => s + f.pos[v * 3 + k] / 3, 0));
    return f.fn[d * 3 + 1] < 0 && Math.hypot(m[0] - P0[0], m[1] - P0[1], m[2] - P0[2]) <= weit;
  });
  for (let v = 0; v < pos.length; v += 3) pos.splice(v, 3, ...form(pos.slice(v, v + 3)));
  const g = new Formung(teilAus(pos, idx));
  maske.forEach((an, d) => (g.maske[d] = an ? 1 : 0));
  return g;
}
/** Abweichung vom heilen Pilz (halb herum gedreht) in der Delle und im übrigen Hut vorn: [tiefster, höchster] */
function abweichung(f: Formung, zurueck: (p: number[]) => number[] = (p) => p): { delle: [number, number]; sonst: [number, number] } {
  const { pos, idx } = pilz();
  const g = new Formung(teilAus(pos, idx));
  const heil = new Flaeche(eckenVon(g, Array.from({ length: g.nD }, (_, d) => d).filter((d) => g.ecken(d).every((v) => g.pos[v * 3 + 1] > -1 && g.pos[v * 3 + 2] > 19 && g.pos[v * 3] < 27))));
  const aus = { delle: [0, 0] as [number, number], sonst: [0, 0] as [number, number] };
  const mitte = amPilz(19, 32.5, -100);
  for (let v = 0; v < f.nP; v++) {
    if (!f.stern[v].length) continue;
    const p = zurueck([f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]]);
    if (p[1] > -1 || p[2] < 20.5 || p[0] > 27) continue;
    const a = heil.abstand([-p[0], -p[1], p[2]]);
    const z = Math.hypot(p[0] - mitte[0], p[1] - mitte[1], p[2] - mitte[2]) < 9 ? aus.delle : aus.sonst;
    [z[0], z[1]] = [Math.min(z[0], a), Math.max(z[1], a)];
  }
  return aus;
}

for (const weit of [13, 15, 17])
  test(`Delle im Pilzhut, ${weit} mm weit bis um die Hutkante angemalt: nur die Delle wird gefüllt, alles andere bleibt`, () => {
    const f = pilzGrossAngemalt(weit);
    const offen = offeneKanten(f);
    const { r, arten } = rechnen(f, null);
    assert.equal(r.befund!.art, 'delle');
    assert.equal(arten[0], 'glatt');
    assert.ok(r.sicherEmpfohlen && !arten.includes('glaetten'), arten.join());
    for (const art of arten) {
      assert.equal(typeof r.zeigen(art), 'object');
      assert.equal(offeneKanten(f), offen, 'kein neues Loch');
      const { delle, sonst } = abweichung(f);
      console.log(`  ${art}: Delle ${delle.map((x) => x.toFixed(3)).join(' … ')}, sonst ${sonst.map((x) => x.toFixed(3)).join(' … ')} mm`);
      assert.ok(delle[0] > -0.1 && delle[1] < 0.1, `Delle ${delle}`);
      assert.ok(sonst[0] > -0.05 && sonst[1] < 0.05, `sonst ${sonst}`);
    }
  });

test('Delle im gekippten Pilz (keine senkrechte Achse), groß angemalt: Fehlerstelle wird trotzdem gefunden', () => {
  const [c, s] = [Math.cos(0.5), Math.sin(0.5)];
  const f = pilzGrossAngemalt(15, ([x, y, z]) => [x * c + z * s, y, z * c - x * s + 30]);
  const { r, arten } = rechnen(f, null);
  assert.equal(r.befund!.art, 'delle');
  assert.equal(arten[0], 'glatt');
  const { delle, sonst } = abweichung(f, ([x, y, z]) => [x * c - (z - 30) * s, y, x * s + (z - 30) * c]);
  console.log(`  Delle ${delle.map((x) => x.toFixed(3)).join(' … ')}, sonst ${sonst.map((x) => x.toFixed(3)).join(' … ')} mm`);
  assert.ok(delle[0] > -0.3 && delle[1] < 0.3, `Delle ${delle}`);
  assert.ok(sonst[0] > -0.1 && sonst[1] < 0.1, `sonst ${sonst}`);
});

test('Sicherheitsnetz: was heile Fläche abschneidet, fällt weg; was den Fehler stehen lässt, ist nicht „Empfohlen“', () => {
  // Würfelkante eingedrückt: „Rund weiter“ würde die heile Kante daneben abrunden
  const { pos, idx } = quader([0, 0, 0], [20, 20, 20], 1);
  const f = new Formung(teilAus(pos, idx));
  beule(f, [10, 0, 20], 4, -1.5, 8);
  const { r, arten } = rechnen(f, null);
  assert.equal(arten[0], 'kanten', arten.join());
  assert.ok(!arten.includes('glatt'), arten.join());
  // Nur „Glätten“ in der Liste: die Delle bliebe stehen
  const g = kisteMitDelle();
  anmalen(g, [30, 0, 25], 11);
  const q = rechnen(g, null).r;
  assert.ok(q.sicherEmpfohlen);
  q['alle'] = q['alle'].filter((k) => k.art === 'glaetten');
  assert.equal(q['alle'].length, 1);
  q['ordnen']();
  assert.equal(q.empfohlen, 'glaetten');
  assert.ok(!q.sicherEmpfohlen);
});

test('Delle nur auffüllen, Beule nur abtragen: die alte Fläche bleibt, wo die Füllung zu weit geht', () => {
  const f = kisteMitDelle();
  anmalen(f, [30, 0, 25], 11);
  const original = eckenVon(f, f.bereichDreiecke());
  f.zugBeginnen();
  const nf = f.bereichNeuFuellen();
  assert.ok(typeof nf !== 'string');
  const { f: netz } = nf.loecher[0];
  const vorn = Float64Array.from(nf.flach, (_, i) => (i % 3 === 1 ? -1 : 0));
  // Füllung 0,5 mm zu tief: heile Wand bleibt bei y = 0, nur in der Delle liegt die Füllung vorn
  const tief = nf.flach.map((x, i) => (i % 3 === 1 ? 0.5 : x));
  const voll = nurEineSeite(1, original, netz, tief, vorn, 5);
  const weg = nurEineSeite(-1, original, netz, tief, vorn, 5);
  for (let i = 0; i < tief.length; i += 3) {
    const mitte = Math.hypot(tief[i] - 30, tief[i + 2] - 25);
    if (mitte < 2) assert.ok(Math.abs(voll[i + 1] - 0.5) < 1e-6 && weg[i + 1] > 1.5);
    if (mitte > 8 && mitte < 9) assert.ok(voll[i + 1] < 0.1 && Math.abs(weg[i + 1] - 0.5) < 1e-6, `${voll[i + 1]} ${weg[i + 1]}`);
  }
});

test('Zylinder mit Beule an der Seite: steil, Beule, Schichten-Automatik ist dabei und macht die Wand glatt', () => {
  const f = zylinder(12, 40, 120, 80);
  beule(f, [12, 0, 20], 5, 2);
  const { r, arten } = rechnen(f, schichten(40));
  assert.equal(r.befund!.lage, 'seite');
  assert.equal(r.befund!.art, 'beule');
  assert.ok(arten.includes('schichten'), arten.join());
  r.zeigen('schichten');
  pruefeDicht(f);
  for (const d of f.bereichDreiecke()) for (const v of f.ecken(d)) assert.ok(Math.abs(Math.hypot(f.pos[v * 3], f.pos[v * 3 + 1]) - 12) < 0.12);
});

/** Gekreuzte Balken mit Gauss-Delle (`tief`, Radius `breit`) vorn bei (mx, mz ab der Kreuzung), `gemalt` mm angemalt */
function kreuzMitDelle(tief: number, breit: number, mx: number, mz: number, gemalt: number): Formung {
  const { pos, idx } = kreuzBalken((x, y, z) => [x, y + tief * Math.exp(-((Math.hypot(x - mx, z - 55 - mz) / breit) ** 2)) * (1 - y / 20), z]);
  const f = new Formung(teilAus(pos, idx));
  f.maske.fill(0);
  for (let d = 0; d < f.nD; d++) {
    const m = [0, 1, 2].map((k) => f.ecken(d).reduce((s, v) => s + f.pos[v * 3 + k] / 3, 0));
    if (f.fn[d * 3 + 1] < -0.05 && m[1] < 12 && Math.hypot(m[0] - mx, m[2] - 55 - mz) < gemalt) f.maske[d] = 1;
  }
  f.maskeLueckenSchliessen();
  return f;
}

for (const [name, tief, breit, mz, gemalt] of [['9 mm', 5, 5, 0, 9], ['12 mm', 5, 5, 0, 12], ['7 mm, etwas tiefer', 5, 4, -3, 7]] as const)
  test(`Delle in der Kreuzung eines X, ${name} angemalt: „Schicht für Schicht“ knittert dort und fällt weg`, () => {
    const f = kreuzMitDelle(tief, breit, 0, mz, gemalt);
    pruefeDicht(f);
    const { r, arten } = rechnen(f, schichten(110));
    assert.equal(r.befund!.art, 'delle');
    assert.ok(arten.length > 0 && !arten.includes('schichten'), arten.join());
    assert.ok(!r['alle'].some((k) => k.art === 'schichten'));
  });

test('Beule in der Kreuzung eines X: „Schicht für Schicht“ bleibt dabei, wenn es sauber ist', () => {
  const f = kreuzMitDelle(-4, 4, 0, 0, 9);
  const { r, arten } = rechnen(f, schichten(110));
  assert.ok(arten.includes('schichten'), arten.join());
  r.zeigen('schichten');
  pruefeDicht(f);
  assert.equal(knickLaenge(dreieckeVon(f, f.bereichDreiecke())), 0);
  for (const d of f.bereichDreiecke()) for (const v of f.ecken(d)) assert.ok(f.pos[v * 3 + 1] > -0.3, `steht ${-f.pos[v * 3 + 1]} mm vor`);
});

test('Schichten-Automatik: nicht bei zu vielen Schichten oder ohne heile Schicht daneben', () => {
  const f = zylinder(12, 60, 60, 60);
  beule(f, [12, 0, 30], 5, 2, 26);
  assert.ok(!rechnen(f, schichten(60)).arten.includes('schichten'), 'über 240 Schichten');
  const g = zylinder(12, 4, 60, 20);
  g.maske.fill(0);
  for (let d = 0; d < g.nD; d++) if (Math.abs(g.fn[d * 3 + 2]) < 0.5 && g.fn[d * 3] > 0.5) g.maske[d] = 1;
  assert.ok(!rechnen(g, schichten(4)).arten.includes('schichten'), 'Stelle geht über die ganze Höhe');
});

test('Würfel mit Delle in der Seite: „Flach“ oder „Kanten weiter“ empfohlen', () => {
  const { pos, idx } = quader([0, 0, 0], [30, 30, 30], 1);
  const f = new Formung(teilAus(pos, idx));
  beule(f, [30, 15, 15], 5, -2);
  const { r, arten } = rechnen(f, schichten(30));
  assert.equal(r.befund!.lage, 'seite');
  assert.equal(r.befund!.art, 'delle');
  assert.ok(arten[0] === 'flach' || arten[0] === 'kanten', arten.join());
  for (const d of f.bereichDreiecke()) for (const v of f.ecken(d)) assert.ok(Math.abs(f.pos[v * 3] - 30) < 0.01);
});

test('Würfel, Kante eingedrückt: „Kanten weiter“ empfohlen', () => {
  const { pos, idx } = quader([0, 0, 0], [30, 30, 30], 1);
  const f = new Formung(teilAus(pos, idx));
  beule(f, [30, 30, 15], 4, -2);
  const { r, arten } = rechnen(f, schichten(30));
  assert.equal(arten[0], 'kanten');
  assert.ok(!arten.includes('flach'), 'über eine Kante hinweg ist nichts flach');
  assert.equal(r.befund!.art, 'delle');
  assert.ok(!arten.includes('glaetten'));
});

test('„Glätten“ nur bei flachen Dellen, „Flach“ nur in ebener Umgebung', () => {
  for (const [tiefe, dabei] of [[0.2, true], [1, false]] as const) {
    const f = new Formung(kugel(20, 5, [0, 0, 20]));
    beule(f, [0, 0, 40], 6, -tiefe);
    const { r, arten } = rechnen(f, null);
    assert.equal(r.befund!.art, 'delle');
    assert.equal(arten.includes('glaetten'), dabei, `${tiefe} mm: ${arten}`);
    assert.ok(!arten.includes('flach'));
  }
});

test('Zacke: „Ausbessern“ empfohlen, danach ist sie weg und der Rest unverändert', () => {
  const f = new Formung(kugel(20, 4, [0, 0, 20]));
  const v = naechstes(f, [20, 0, 20]);
  const spitze: [number, number, number] = [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
  f.zackeMachen(v, 5);
  anmalen(f, spitze, 4);
  f.maske.fill(0);
  for (const d of f.sterne(f.ecken(f.stern[v][0]))) f.maske[d] = 1;
  const { r, arten } = rechnen(f, schichten(40));
  assert.equal(r.befund!.art, 'zacken');
  assert.equal(arten[0], 'ausbessern');
  assert.equal(f.zackenFinden().length, 0);
  pruefeDicht(f);
});

test('Loch in der Kugel: erkannt, „Ausbessern“ macht es zu, auch die anderen Füllungen gehen', () => {
  const tb = kugel(20, 4, [0, 0, 20]);
  // ein paar Dreiecke an der Seite weglassen
  const ganz = new Formung(tb);
  const v = naechstes(ganz, [0, 20, 20]);
  const weg = ganz.sterne(ganz.ecken(ganz.stern[v][0]));
  const idx: number[] = [];
  for (let d = 0; d < ganz.nD; d++) if (!weg.has(d)) idx.push(...ganz.ecken(d));
  const f = new Formung(teilAus(Array.from(ganz.pos.slice(0, ganz.nP * 3)), idx));
  for (let d = 0; d < f.nD; d++) {
    const u = f.idx[d * 3];
    f.maske[d] = Math.hypot(f.pos[u * 3], f.pos[u * 3 + 1] - 20, f.pos[u * 3 + 2] - 20) < 7 ? 1 : 0;
  }
  assert.equal(lochRaender(f, f.bereichDreiecke()).length, 1);
  const { r, arten } = rechnen(f, schichten(40));
  assert.equal(r.befund!.art, 'loch');
  assert.equal(arten[0], 'ausbessern');
  pruefeDicht(f);
  assert.ok(arten.includes('glatt'));
  assert.equal(typeof r.zeigen('glatt'), 'object');
  pruefeDicht(f);
});

test('Loser Krümel: erkannt und mit „Ausbessern“ weg', () => {
  const { pos, idx } = quader([0, 0, 0], [30, 30, 30], 2);
  const haupt = idx.length / 3;
  quaderDazu(pos, idx, [31, 15, 15], 1);
  const f = new Formung(teilAus(pos, idx));
  for (let d = haupt; d < f.nD; d++) f.maske[d] = 1;
  const { r, arten } = rechnen(f, schichten(30));
  assert.equal(r.befund!.art, 'kruemel');
  assert.deepEqual(arten, ['ausbessern']);
  assert.equal(f.nD, haupt);
  pruefeDicht(f);
});

/** Kleiner Würfel dazu (eigenes, loses Stück) */
function quaderDazu(pos: number[], idx: number[], o: number[], l: number) {
  const k = quader(o, [l, l, l], l);
  const basis = pos.length / 3;
  pos.push(...k.pos);
  idx.push(...k.idx.map((i) => i + basis));
}

test('Raue Stelle: „Glätten“ empfohlen', () => {
  const f = new Formung(kugel(20, 5, [0, 0, 20]));
  const m: [number, number, number] = [0, -20, 20];
  f.rauMachen([naechstes(f, m)], m, 6, 0.3);
  anmalen(f, m, 5);
  const { r, arten } = rechnen(f, schichten(40));
  assert.equal(r.befund!.art, 'rau');
  assert.equal(arten[0], 'glaetten');
});

test('Zwischen den Vorschlägen wechseln und verwerfen: das Original kommt genau zurück', () => {
  const f = new Formung(kugel(20, 4, [0, 0, 20]));
  beule(f, [0, 0, 40], 6, 2);
  const pos0 = f.pos.slice(0, f.nP * 3);
  const idx0 = f.idx.slice(0, f.nD * 3);
  const maske0 = f.maske.slice(0, f.nD);
  const { r } = rechnen(f, schichten(40));
  for (const art of ['glaetten', 'flach', 'glaetten', 'glatt'] as const) {
    assert.equal(typeof r.zeigen(art), 'object');
    pruefeDicht(f);
  }
  f.zugAbbrechen();
  assert.deepEqual(f.pos.slice(0, f.nP * 3), pos0);
  assert.deepEqual(f.idx.slice(0, f.nD * 3), idx0);
  assert.deepEqual(f.maske.slice(0, f.nD), maske0);
});

test('Übernehmen nach „Glätten“ ist ein Schritt, Zurück holt Form und Markierung', () => {
  const f = new Formung(kugel(20, 4, [0, 0, 20]));
  beule(f, [0, 0, 40], 6, 2);
  const maske0 = f.maske.slice(0, f.nD);
  const { r } = rechnen(f, schichten(40));
  r.zeigen('glaetten');
  const schritt = f.zugBeenden();
  assert.ok(schritt);
  f.maske.fill(0);
  f.wiederherstellen(schritt.vorher);
  assert.deepEqual(f.maske.slice(0, f.nD), maske0);
});

test('Lage: Beulen in der Stelle ändern sie nicht, ganz herum zählt die steile Fläche', () => {
  const { pos, idx } = quader([0, 0, 0], [30, 30, 30], 1);
  const f = new Formung(teilAus(pos, idx));
  beule(f, [15, 15, 30], 5, -6);
  const oben = lageVon(f, f.bereichDreiecke());
  assert.equal(oben.lage, 'oben');
  assert.ok(eherFlach(oben));
  const z = zylinder(10, 20, 60, 20);
  const wand = Array.from({ length: z.nD }, (_, d) => d).filter((d) => Math.abs(z.fn[d * 3 + 2]) < 0.1);
  const ringsum = lageVon(z, wand);
  assert.equal(ringsum.lage, 'seite');
  assert.ok(!eherFlach(ringsum));
});

test('Umrisse schneiden: geschlossene Ringe gegen den Uhrzeigersinn, angemalte Kanten gekennzeichnet', () => {
  const f = zylinder(10, 20, 60, 20);
  for (let d = 0; d < f.nD; d++) f.maske[d] = f.fn[d * 3] > 0.8 ? 1 : 0;
  const [u] = umrisseSchneiden(f, [5.3]);
  assert.equal(u.length, 1);
  let a = 0;
  const q = u[0].punkte;
  q.forEach((p, i) => (a += (p[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * p[1]) / 2));
  assert.ok(a > 300 && a < Math.PI * 100, `Fläche ${a}`);
  assert.ok(u[0].farben.includes(1) && u[0].farben.includes(2));
});

// ------------------------------------------------------------ Vom Modell-Check gefunden, dann „Beheben“

const alsTeil = (f: Formung): Pruefteil => ({ nr: 0, objekt: 0, platte: 0, positionen: f.pos.slice(0, f.nP * 3), indizes: f.idx.slice(0, f.nD * 3) });

/** Stelle anmalen, rechnen, den empfohlenen Vorschlag übernehmen; gibt die Reparatur zurück */
function beheben(f: Formung, s: Stelle) {
  f.zugBeginnen();
  f.maskeSetzen(zumAnmalen(f, s));
  f.zugBeenden();
  f.zugBeginnen();
  const r = new Reparatur(f, null, { art: s.art, mass: s.mass });
  for (const _ of r.rechnen());
  assert.equal(r.fehler, null);
  console.log(`  ${befundSatz(r.befund!)} → ${r.kandidaten.map((k) => k.art).join(', ')}`);
  if (r.gezeigt !== r.empfohlen) r.zeigen(r.empfohlen!);
  f.zugBeenden();
  return r;
}

/** Das mitgelieferte Beispiel: Delle vorn im Hut, Loch im Stiel, Zacken, Krümel */
function pilz() {
  const b = readFileSync(new URL('../src-tauri/beispiel/Pilz.stl', import.meta.url));
  // STL: gleiche Punkte zusammenlegen
  const nummer = new Map<string, number>();
  const pos: number[] = [];
  const idx: number[] = [];
  for (let d = 0; d < b.readUInt32LE(80); d++)
    for (let k = 0; k < 3; k++) {
      const p = [0, 1, 2].map((j) => b.readFloatLE(84 + d * 50 + 12 + k * 12 + j * 4));
      const s = p.map((x) => x.toFixed(4)).join();
      if (!nummer.has(s)) {
        nummer.set(s, pos.length / 3);
        pos.push(...p);
      }
      idx.push(nummer.get(s)!);
    }
  return { pos, idx };
}

test('Modell-Check am Pilz: Loch, Zacken und Krümel lassen sich nacheinander beheben', () => {
  const { pos, idx } = pilz();
  let f = new Formung(teilAus(pos, idx));
  const gefunden = () => pruefenGanz([alsTeil(f)]);
  assert.deepEqual(gefunden().stellen.map((s) => s.art), ['loch', 'zacken', 'kruemel']);
  for (const [art, rest] of [['loch', 2], ['zacken', 1], ['kruemel', 0]] as const) {
    const r = beheben(f, gefunden().stellen.find((s) => s.art === art)!);
    assert.equal(r.empfohlen, 'ausbessern', art);
    assert.equal(gefunden().stellen.length, rest, `nach ${art}: ${gefunden().stellen.map((s) => s.art)}`);
  }
});

test('Dünne Wand: „Dicker machen“ ist der einzige Vorschlag und hilft', () => {
  const { pos, idx } = quader([0, 0, 0], [0.4, 20, 20], 1);
  const f = new Formung(teilAus(pos, idx));
  const s = pruefenGanz([alsTeil(f)]).stellen;
  assert.deepEqual(s.map((x) => x.art), ['duenn']);
  const r = beheben(f, s[0]);
  assert.deepEqual(r.kandidaten.map((k) => k.art), ['dicker']);
  assert.match(befundSatz(r.befund!), /^Erkannt: dünne Wand/);
  assert.deepEqual(pruefenGanz([alsTeil(f)]).stellen, []);
  pruefeDicht(f);
});

/** Umriss (x, z, gegen den Uhrzeigersinn, vom ersten Punkt aus überall zu sehen) in n Schritten nach y ziehen */
function gezogen(umriss: [number, number][], tief: number, n: number) {
  const m = umriss.length;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= n; j++) for (const [x, z] of umriss) pos.push(x, (tief * j) / n, z);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < m; i++) {
      const a = j * m + i;
      const b = j * m + ((i + 1) % m);
      idx.push(a, a + m, b + m, a, b + m, b);
    }
  for (let i = 1; i + 1 < m; i++) idx.push(0, i, i + 1, n * m, n * m + i + 1, n * m + i);
  return { pos, idx };
}

/** Würfel 20 mm, unten an einer Seite mittendrin eine 10 mm lange, 1 mm breite Fahne */
function fahneMittendrin(dicke: number) {
  const { pos, idx } = quader([0, 0, 0], [20, 20, 20], 1);
  for (let v = 0; v < pos.length; v += 3) if (pos[v + 2] === 1) pos[v + 2] = dicke;
  const aussen = new Map<number, number>();
  const raus = (v: number) => {
    if (!aussen.has(v)) {
      aussen.set(v, pos.length / 3);
      pos.push(21, pos[v * 3 + 1], pos[v * 3 + 2]);
    }
    return aussen.get(v)!;
  };
  const neu: number[] = [];
  const kanten = new Set<string>();
  const seite: number[][] = [];
  for (let d = 0; d < idx.length; d += 3) {
    const e = idx.slice(d, d + 3);
    if (e.every((v) => pos[v * 3] === 20 && pos[v * 3 + 2] <= dicke && pos[v * 3 + 1] >= 5 && pos[v * 3 + 1] <= 15)) {
      seite.push(e);
      for (let k = 0; k < 3; k++) kanten.add(`${e[k]},${e[(k + 1) % 3]}`);
    } else neu.push(...e);
  }
  for (const e of seite) {
    neu.push(...e.map(raus));
    for (let k = 0; k < 3; k++) {
      const [a, b] = [e[k], e[(k + 1) % 3]];
      if (!kanten.has(`${b},${a}`)) neu.push(a, b, raus(b), a, raus(b), raus(a));
    }
  }
  return { pos, idx: neu };
}

/** Fahnenrand unregelmäßig weit draußen, Oberseite 0,012 bis 0,016 mm hoch */
function ausgefranst(n: { pos: number[]; idx: number[] }) {
  for (let v = 0; v < n.pos.length; v += 3)
    if (n.pos[v] === 21) {
      const w = Math.sin(n.pos[v + 1] * 7.3 + (n.pos[v + 2] ? 0.4 : 0));
      n.pos[v] = 20.6 + 0.35 * w;
      if (n.pos[v + 2]) n.pos[v + 2] = 0.014 + 0.002 * w;
    }
  return n;
}

/**
 * Wie am X und am M von MakerWorld: die Seitenwand ist ein einziger Fächer aus 2000 Splittern von einem
 * Punkt ganz oben, unten daran eine krumme Fahne (bis 0,015 mm dick, 1 mm breit), am Fuß fast entartete Splitter.
 */
function faecherwand(rau = 0, schief = 0) {
  const pos: number[] = [];
  const idx: number[] = [];
  const punkt = (x: number, y: number, z: number) => pos.push(x, y, z) / 3 - 1;
  const n = 2000;
  const m = 60;
  // Immer dieselbe Zufallsreihe
  let z = 1;
  const zufall = () => ((z = (z * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * rau;
  const dicke = (y: number) => 0.0085 + 0.0065 * Math.sin(y * 1.7);
  // Jeder fünfzigste Punkt am Fuß liegt fast auf dem davor
  const fuss = Array.from({ length: n + 1 }, (_, i) => {
    const y = (20 * (i % 50 === 7 ? i - 0.999 : i)) / n;
    return punkt(20 + 0.15 * Math.sin(y * 2) + 0.1 * zufall(), y, i % 50 === 7 ? 0.002 : dicke(y));
  });
  const oben = Array.from({ length: m + 1 }, (_, i) => punkt(21 + 0.2 * Math.sin(i) + zufall(), (20 * i) / m, dicke((20 * i) / m)));
  const unten = oben.map((v) => punkt(pos[v * 3], pos[v * 3 + 1], 0));
  const [a0, a1, b0, b1, c0, c1] = [punkt(0, 0, 0), punkt(0, 20, 0), punkt(0, 0, 6), punkt(0, 20, 6), punkt(20, 0, 6), punkt(20, 20, 6)];
  const spitze = punkt(20 - schief, 10, 6);
  for (let i = 0; i < n; i++) idx.push(spitze, fuss[i], fuss[i + 1]);
  idx.push(spitze, c0, fuss[0], spitze, fuss[n], c1);
  // Oberseite der Fahne zwischen Fuß und Rand
  for (let i = 0, j = 0; i < n || j < m; )
    if (j >= m || (i < n && (i + 1) / n <= (j + 1) / m)) idx.push(fuss[i], oben[j], fuss[++i]);
    else idx.push(oben[j], oben[++j], fuss[i]);
  for (let j = 0; j < m; j++) idx.push(unten[j], unten[j + 1], oben[j + 1], unten[j], oben[j + 1], oben[j]);
  // Unterseite: ein Fächer bis unter den ganzen Körper
  for (let j = 0; j < m; j++) idx.push(a0, unten[j + 1], unten[j]);
  idx.push(a0, a1, unten[m]);
  idx.push(b0, c0, spitze, b0, spitze, c1, b0, c1, b1, a0, b0, b1, a0, b1, a1);
  // Seiten
  idx.push(a0, unten[0], fuss[0], unten[0], oben[0], fuss[0], a0, fuss[0], c0, a0, c0, b0);
  idx.push(a1, fuss[n], unten[m], unten[m], fuss[n], oben[m], a1, c1, fuss[n], a1, b1, c1);
  return { pos, idx };
}

/** Runder Klotz (Radius 10) mit einem Saum ringsum unten (Radius 11) */
function saumRingsum(dicke: number) {
  const profil = [[11, 0], [11, dicke], [10, dicke], [10, 20]];
  const n = 48;
  const m = profil.length;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < n; i++) for (const [r, z] of profil) pos.push(r * Math.cos((i / n) * 2 * Math.PI), r * Math.sin((i / n) * 2 * Math.PI), z);
  const unten = pos.length / 3;
  pos.push(0, 0, 0, 0, 0, 20);
  for (let i = 0; i < n; i++) {
    const a = i * m;
    const b = ((i + 1) % n) * m;
    for (let k = 0; k + 1 < m; k++) idx.push(a + k, b + k, b + k + 1, a + k, b + k + 1, a + k + 1);
    idx.push(unten, b, a, unten + 1, a + m - 1, b + m - 1);
  }
  return { pos, idx };
}

const D = 0.02;
const FAHNEN: [string, { pos: number[]; idx: number[] }, number][] = [
  ['ganze Seite, große Dreiecke', gezogen([[20, D], [20, 20], [0, 20], [0, 0], [21, 0], [21, D]], 20, 1), 8000],
  ['ganze Seite, viele Streifen', gezogen([[20, D], [20, 20], [0, 20], [0, 0], [10, 0], [20, 0], [21, 0], [21, D]], 20, 20), 8000],
  ['ganze Seite, Streifen bis unter den Körper', gezogen([[20, D], [20, 20], [0, 20], [0, 0], [21, 0], [21, D]], 20, 40), 8000],
  ['mitten an einer Seite', fahneMittendrin(D), 8000],
  ['ausgefranst, ungleich dick', ausgefranst(fahneMittendrin(0.014)), 8000],
  ['Wand aus 2000 Splittern', faecherwand(), 2400],
  ['schiefe, raue Wand aus 2000 Splittern', faecherwand(0.3, 0.9), 2365],
  ['Saum ringsum', saumRingsum(D), 20 * 48 * 50 * Math.sin((2 * Math.PI) / 48)],
];
for (const [name, { pos, idx }, inhalt] of FAHNEN)
  test(`Dünner Fetzen (${name}): „Wegnehmen“ empfohlen, danach ist der Fund weg`, () => {
    const f = new Formung(teilAus(pos, idx));
    pruefeDicht(f);
    const s = pruefenGanz([alsTeil(f)]).stellen;
    assert.deepEqual(s.map((x) => x.art), ['duenn']);
    const r = beheben(f, s[0]);
    assert.deepEqual(r.kandidaten.map((k) => k.art), ['wegnehmen', 'dicker']);
    pruefeDicht(f);
    assert.ok(Math.abs(volumen(f) - inhalt) < 10, `Volumen ${volumen(f)} statt ${inhalt}`);
    let [lo, hi, tief] = [0, 0, 0];
    for (let v = 0; v < f.nP; v++) [lo, hi, tief] = [Math.min(lo, f.pos[v * 3]), Math.max(hi, f.pos[v * 3]), Math.min(tief, f.pos[v * 3 + 2])];
    assert.ok(hi < (name === 'Saum ringsum' ? 10.01 : name.includes('raue') ? 20.19 : name.startsWith('Wand') ? 20.16 : 20.01), `steht noch bis ${hi} ab`);
    assert.ok(tief > -1e-6);
    assert.deepEqual(pruefenGanz([alsTeil(f)]).stellen, []);
  });

test('Dünner Fetzen: „Dicker machen“ bleibt auf der Platte, Verwerfen holt alles zurück', () => {
  const { pos, idx } = fahneMittendrin(0.02);
  const f = new Formung(teilAus(pos, idx));
  const vorher = f.pos.slice(0, f.nP * 3);
  const [s] = pruefenGanz([alsTeil(f)]).stellen;
  f.zugBeginnen();
  f.maskeSetzen(zumAnmalen(f, s));
  f.zugBeenden();
  f.zugBeginnen();
  const r = new Reparatur(f, null, { art: s.art, mass: s.mass });
  for (const _ of r.rechnen());
  r.zeigen('dicker');
  for (let v = 0; v < f.nP; v++) assert.ok(f.pos[v * 3 + 2] > -1e-6, 'nichts unter der Platte');
  f.zugAbbrechen();
  assert.deepEqual(f.pos.slice(0, f.nP * 3), vorher);
  pruefeDicht(f);
});

test('Breite dünne Wand auf einem Klotz: „Dicker machen“ bleibt empfohlen, „Wegnehmen“ steht daneben', () => {
  const { pos, idx } = gezogen([[10.2, 0], [20, 0], [20, 10], [10.5, 10], [10.5, 30], [10, 30], [10, 10], [0, 10], [0, 0]], 20, 20);
  const f = new Formung(teilAus(pos, idx));
  const [s] = pruefenGanz([alsTeil(f)], { nur: ['duenn'] }).stellen;
  const r = beheben(f, s);
  assert.deepEqual(r.kandidaten.map((k) => k.art), ['dicker', 'wegnehmen']);
});

test('Dünne Wand vor einem Hohlraum: nur „Dicker machen“', () => {
  const a = quader([0, 0, 0], [20, 20, 20], 1);
  const b = quader([0.5, 3, 3], [14, 14, 14], 1);
  const n = a.pos.length / 3;
  const innen = b.idx.map((_, i) => b.idx[i - (i % 3) + [0, 2, 1][i % 3]] + n);
  const f = new Formung(teilAus([...a.pos, ...b.pos], [...a.idx, ...innen]));
  const [s] = pruefenGanz([alsTeil(f)]).stellen;
  assert.deepEqual(beheben(f, s).kandidaten.map((k) => k.art), ['dicker']);
});

test('Loses Stück in der Luft: wird weggenommen, der Rest bleibt', () => {
  const a = quader([0, 0, 0], [20, 20, 10], 2);
  const n = a.pos.length / 3;
  const b = quader([2, 2, 14], [16, 16, 10], 2);
  const f = new Formung(teilAus([...a.pos, ...b.pos], [...a.idx, ...b.idx.map((i) => i + n)]));
  const s = pruefenGanz([alsTeil(f)]).stellen;
  assert.deepEqual(s.map((x) => x.art), ['schwebt']);
  const r = beheben(f, s[0]);
  assert.deepEqual(r.kandidaten.map((k) => k.art), ['ausbessern']);
  assert.equal(befundSatz(r.befund!), 'Erkannt: loses Stück in der Luft');
  assert.ok(Math.abs(volumen(f) - 4000) < 1, `Volumen ${volumen(f)}`);
});

/** Zwei schräge Beine (wie ein X unten), vorn unten eine Beule bis an die Platte; angemalt im Zickzack bis unter die Kante */
function schraegeBeine(rundum: boolean, unterkante: 'scharf' | 'fase' | 'rund' = 'scharf', rau = 0): Formung {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const s of [-1, 1]) {
    const n = quader([s * 25 - 6, 0, 0], [12, 10, 45], unterkante === 'scharf' ? 1 : 0.5);
    // Unterkante 2 mm hoch gebrochen: die Schichten werden nach unten ringsum schmaler
    for (let i = 0; unterkante !== 'scharf' && i < n.pos.length; i += 3) {
      const h = 2 - n.pos[i + 2];
      if (h <= 0) continue;
      const ein = unterkante === 'fase' ? h / 2 : 2 - Math.sqrt(4 - h * h);
      n.pos[i] = s * 25 + (n.pos[i] - s * 25) * (1 - ein / 6);
      n.pos[i + 1] = 5 + (n.pos[i + 1] - 5) * (1 - ein / 5);
    }
    const ab = pos.length / 3;
    for (let i = 0; i < n.pos.length; i += 3) pos.push(n.pos[i] - s * 0.5 * n.pos[i + 2], n.pos[i + 1], n.pos[i + 2]);
    idx.push(...n.idx.map((i) => i + ab));
  }
  for (let v = 0; v < pos.length; v += 3) {
    const d = Math.min(...[-1, 1].map((s) => Math.hypot(pos[v] - s * 24, pos[v + 2] - 1.5))) / 5;
    if (d < 1 && pos[v + 1] < (unterkante === 'scharf' ? 0.01 : 2.01 - pos[v + 2])) pos[v + 1] -= 1.2 * (1 - d * d) ** 2;
  }
  let zahl = 1;
  const unruhe = () => ((zahl = (zahl * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * rau;
  for (let v = 0; rau && v < pos.length; v += 3)
    if (pos[v + 2] > 0.01 && pos[v + 2] < 8) {
      pos[v] += unruhe();
      pos[v + 1] += unruhe();
    }
  const f = new Formung(teilAus(pos, idx));
  f.maske.fill(0);
  for (const s of [-1, 1])
    for (let i = 0; i <= 48; i++) {
      const z = [0.3, 3, 5.7, 8.5][i % 4];
      for (const y of rundum ? [0, 10] : [0]) {
        const p: [number, number, number] = [s * 25 - 6 + i / 4 - s * 0.5 * z, y, z];
        f.markieren([naechstes(f, p)], p, 2.5, false);
      }
    }
  if (rundum) for (let d = 0; d < f.nD; d++) if (f.ecken(d).every((v) => f.pos[v * 3 + 2] < 8)) f.maske[d] = 1;
  f.maskeLueckenSchliessen();
  return f;
}

for (const [rundum, unterkante] of [[false, 'scharf'], [true, 'scharf'], [false, 'fase'], [true, 'fase'], [false, 'rund'], [true, 'rund'], [true, 'rau']] as const)
  test(`Schräge Beine, Unterkante ${unterkante}, Stelle ganz unten${rundum ? ' rundherum' : ' vorn'}: „Schicht für Schicht“ geht und steht auf der Platte`, () => {
    const f = unterkante === 'rau' ? schraegeBeine(rundum, 'fase', 0.25) : schraegeBeine(rundum, unterkante);
    const { r, arten } = rechnen(f, schichten(45));
    assert.equal(r.befund!.lage, 'seite');
    // Bei einer rauen Stelle steht „Glätten“ vorn, „Schicht für Schicht“ muss aber dabei sein
    if (unterkante === 'rau') assert.ok(arten.includes('schichten'), arten.join());
    else assert.equal(arten[0], 'schichten', arten.join());
    assert.equal(typeof r.zeigen('schichten'), 'object');
    pruefeDicht(f);
    let vorn = 0;
    let ganzUnten = Infinity;
    for (let v = 0; v < f.nP; v++) {
      if (!f.stern[v].length) continue;
      assert.ok(f.pos[v * 3 + 2] > -0.01, 'nichts unter der Platte');
      vorn = Math.min(vorn, f.pos[v * 3 + 1]);
      if (f.pos[v * 3 + 2] < 0.01) ganzUnten = Math.min(ganzUnten, f.pos[v * 3 + 1]);
    }
    assert.ok(vorn > (unterkante === 'rau' ? -0.3 : -0.15), `Beule steht noch ${(-vorn).toFixed(2)} mm vor`);
    // Eine schräge oder runde Unterkante bleibt, sie wird nicht zu einer scharfen Kante aufgefüllt
    if (unterkante !== 'scharf') assert.ok(ganzUnten > 0.6, `Unterkante aufgefüllt, unten bei ${ganzUnten.toFixed(2)}`);
  });

test('In Häppchen: auch eine große Füllung macht unterwegs Pausen, Abbrechen holt das Original zurück', () => {
  const f = new Formung(kugel(20, 6, [0, 0, 20]));
  beule(f, [0, 0, 40], 12, 3);
  const { nP, nD } = f;
  f.zugBeginnen();
  const vorher = f.pos.slice(0, nP * 3);
  let pausen = 0;
  for (const s of new Reparatur(f, schichten(40)).rechnen()) {
    if (s.art === 'stand' && s.text.startsWith('Ich fülle') && ++pausen === 6) break;
  }
  assert.equal(pausen, 6);
  f.zugAbbrechen();
  assert.deepEqual([f.nP, f.nD], [nP, nD]);
  assert.deepEqual(f.pos.slice(0, nP * 3), vorher);
  pruefeDicht(f);
});

test('Modell-Check: Die Kamera schaut auf die Stelle, auch wenn sie auf der abgewandten Seite liegt', () => {
  // Hebt sich die Richtung auf (zwei Seiten), geht es von der Mitte nach außen und etwas von oben
  const positionen = [0, 0, 0, 20, 0, 0, 20, 20, 0, 0, 20, 0, 19, 9, 0, 21, 9, 0, 21, 11, 0];
  const b = blickrichtung({ positionen, indizes: [4, 5, 6, 4, 6, 5] } as unknown as Pruefteil, { dreiecke: [0, 1], mitte: [20, 10, 0] })!;
  assert.ok(b[0] > 0.8 && Math.abs(b[1]) < 1e-9 && b[2] > 0.3);

  const { pos, idx } = faecherwand();
  const f = new Formung(teilAus(pos, idx));
  const t = alsTeil(f);
  const proben = sichtproben(t, pruefenGanz([t]).stellen[0]);
  const ecken = Array.from({ length: f.nD }, (_, d) => f.ecken(d).map((v) => new THREE.Vector3(f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2])));
  const strahl = new THREE.Ray();
  const ort = new THREE.Vector3();
  const verstellt = (von: number[], zu: number[]) => {
    strahl.set(new THREE.Vector3(...von), new THREE.Vector3(...zu));
    return ecken.some(([x, y, z]) => strahl.intersectTriangle(x, y, z, false, ort) !== null);
  };
  // Die Fahne liegt bei x = 20 bis 21, die Kamera stand bisher auf der anderen Seite: Der Körper ist im Weg
  const wunsch: [number, number, number] = [-0.9, 0, 0.436];
  const oben = proben.filter((q) => q.n[2] > 0.9);
  assert.ok(oben.length > 0);
  assert.ok(oben.every((q) => verstellt([q.mitte[0], q.mitte[1], q.mitte[2] + 1e-3], wunsch)));
  const blick = besteSicht(proben, wunsch, verstellt);
  assert.ok(blick[2] > 0, String(blick));
  assert.ok(oben.filter((q) => !verstellt([q.mitte[0], q.mitte[1], q.mitte[2] + 1e-3], blick)).length > 0.9 * oben.length);
  // Sieht man die Stelle schon, bleibt der Blick
  const gut: [number, number, number] = [0.5, 0, Math.sqrt(0.75)];
  assert.ok(besteSicht(proben, gut, verstellt)[0] > 0.2);
});
