// Tests für das Werkzeug „Bereich“: Linie über die Oberfläche, Bereich festlegen, heben, glätten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blattBei, lesen } from '../src/baum.ts';
import { bereichBilden, ebenenWeg, hatKante, linieEinsetzen, punktEinsetzen, type Klickpunkt } from '../src/bereich.ts';
import { Formung, type Aenderung, type V3 } from '../src/formen.ts';
import { kugel, pruefeDicht, teilAus, volumen } from './netze.ts';

const leer = (): Aenderung => ({ dreiecke: new Set(), topologie: false });

/** Punkt auf der Kugel (Radius r um 0) in Richtung (Polwinkel, Azimut) und das Dreieck dort */
function aufKugel(f: Formung, r: number, pol: number, azimut: number, auge: V3): Klickpunkt {
  const p: V3 = [r * Math.sin(pol) * Math.cos(azimut), r * Math.sin(pol) * Math.sin(azimut), r * Math.cos(pol)];
  // Dreieck, das den Strahl vom Mittelpunkt durch p trifft (Kugel ist konvex)
  let beste = -1;
  let besterAbstand = Infinity;
  for (let d = 0; d < f.nD; d++) {
    const s = [0, 1, 2].map((k) => [0, 1, 2].reduce((acc, c) => acc + f.pos[f.idx[d * 3 + c] * 3 + k] / 3, 0));
    const a = Math.hypot(s[0] - p[0], s[1] - p[1], s[2] - p[2]);
    if (a < besterAbstand) {
      besterAbstand = a;
      beste = d;
    }
  }
  // p auf die Ebene des Dreiecks legen (Strahl vom Mittelpunkt)
  const o = beste * 3;
  const A = [0, 1, 2].map((k) => f.pos[f.idx[o] * 3 + k]);
  const n = [f.fn[o], f.fn[o + 1], f.fn[o + 2]];
  const t = (A[0] * n[0] + A[1] * n[1] + A[2] * n[2]) / (p[0] * n[0] + p[1] * n[1] + p[2] * n[2]);
  return { d: beste, p: [p[0] * t, p[1] * t, p[2] * t], auge };
}

function schwerpunktZ(f: Formung, d: number) {
  return (f.pos[f.idx[d * 3] * 3 + 2] + f.pos[f.idx[d * 3 + 1] * 3 + 2] + f.pos[f.idx[d * 3 + 2] * 3 + 2]) / 3;
}

/** Bereich rund um den Nordpol (Polwinkel `pol`) mit `n` Klicks, Auge darüber */
function kappe(f: Formung, r: number, pol: number, n = 6) {
  const auge: V3 = [0, 0, r * 6];
  const punkte = Array.from({ length: n }, (_, i) => aufKugel(f, r, pol, (i / n) * Math.PI * 2 + 0.1, auge));
  return bereichBilden(
    f,
    punkte,
    punkte.map(() => auge),
    null,
  );
}

test('Die Linie läuft in der Ebene durch Auge und beide Punkte', () => {
  const f = new Formung(kugel(20, 3));
  const auge: V3 = [0, 0, 120];
  const a = aufKugel(f, 20, 0.6, Math.PI, auge);
  const b = aufKugel(f, 20, 0.6, 0, auge);
  const kr = ebenenWeg(f, a, b, auge);
  assert.ok(kr && kr.length > 3, 'Weg gefunden');
  // Ebene durch Auge, a, b
  const u = a.p.map((x, i) => x - auge[i]);
  const v = b.p.map((x, i) => x - auge[i]);
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(n[0], n[1], n[2]);
  let xVorher = -Infinity;
  for (const k of kr!) {
    const q = [0, 1, 2].map((c) => f.pos[k.x * 3 + c] + (f.pos[k.y * 3 + c] - f.pos[k.x * 3 + c]) * k.t);
    const s = ((q[0] - a.p[0]) * n[0] + (q[1] - a.p[1]) * n[1] + (q[2] - a.p[2]) * n[2]) / l;
    assert.ok(Math.abs(s) < 1e-4, `Kreuzung neben der Ebene (${s})`);
    assert.ok(q[2] > 10, 'Weg bleibt oben auf der Kugel');
    assert.ok(q[0] >= xVorher - 1e-6, 'Weg läuft von a nach b');
    xVorher = q[0];
  }
});

test('Eingesetzte Linie: lauter Kanten von Ecke zu Ecke, Netz bleibt dicht', () => {
  const f = new Formung(kugel(20, 3));
  const auge: V3 = [0, 0, 120];
  const a = aufKugel(f, 20, 0.5, 2.5, auge);
  const b = aufKugel(f, 20, 0.7, -0.3, auge);
  f.zugBeginnen();
  const betroffen: number[] = [];
  const va = punktEinsetzen(f, a.d, a.p, betroffen);
  const vb = punktEinsetzen(f, b.d, b.p, betroffen);
  const kette = linieEinsetzen(f, va, vb, auge, betroffen);
  assert.ok(kette && kette.length > 2);
  assert.equal(kette![0], va);
  assert.equal(kette![kette!.length - 1], vb);
  for (let i = 1; i < kette!.length; i++) assert.ok(hatKante(f, kette![i - 1], kette![i]), `Lücke bei ${i}`);
  assert.equal(new Set(kette).size, kette!.length, 'keine Ecke doppelt');
  pruefeDicht(f);
  // Der Klickpunkt liegt genau an seiner Stelle
  assert.ok(Math.hypot(f.pos[va * 3] - a.p[0], f.pos[va * 3 + 1] - a.p[1], f.pos[va * 3 + 2] - a.p[2]) < 0.11);
});

test('Bereich rund um den Pol: genau die Kappe ist markiert', () => {
  const f = new Formung(kugel(20, 3));
  const nD0 = f.nD;
  const r = kappe(f, 20, 0.6);
  assert.ok(typeof r !== 'string', String(r));
  pruefeDicht(f);
  assert.ok(f.nD > nD0, 'Linie wurde ins Netz gesetzt');
  const zRand = 20 * Math.cos(0.6);
  // Sechseck: die Seitenmitten liegen weiter innen als die Ecken
  const zInnen = 20 * Math.cos(Math.asin(Math.sin(0.6) * Math.cos(Math.PI / 6)));
  let drin = 0;
  for (let d = 0; d < f.nD; d++) {
    const z = schwerpunktZ(f, d);
    if (f.maske[d]) {
      drin++;
      assert.ok(z > zRand - 1.2, `markiertes Dreieck zu tief (${z})`);
    } else assert.ok(z < zInnen + 0.6, `Dreieck oben nicht markiert (${z})`);
  }
  assert.ok(drin > 20);
  assert.equal(tbDreiecke(f), f.nD);
});

function tbDreiecke(f: Formung) {
  return f.tb.teil.filament.length;
}

test('Rückgängig nimmt Linie und Bereich wieder heraus', () => {
  const f = new Formung(kugel(20, 3));
  const nD0 = f.nD;
  const r = kappe(f, 20, 0.6);
  assert.ok(typeof r !== 'string');
  if (typeof r === 'string') return;
  f.wiederherstellen(r.schritt.vorher);
  assert.equal(f.nD, nD0);
  assert.equal(f.hatBereich, false);
  pruefeDicht(f);
  f.wiederherstellen(r.schritt.nachher);
  assert.equal(f.hatBereich, true);
  pruefeDicht(f);
});

test('Die Seite mit dem Dreieck „innen“ wird der Bereich', () => {
  const f = new Formung(kugel(20, 3));
  const auge: V3 = [0, 0, 120];
  const punkte = Array.from({ length: 5 }, (_, i) => aufKugel(f, 20, 1.2, (i / 5) * Math.PI * 2, auge));
  // Unten am Südpol zeigen: dann ist der große Rest der Bereich
  const sued = aufKugel(f, 20, Math.PI - 0.1, 0, auge);
  const r = bereichBilden(
    f,
    punkte,
    punkte.map(() => auge),
    { d: sued.d, p: sued.p },
  );
  assert.ok(typeof r !== 'string');
  let unten = 0;
  for (let d = 0; d < f.nD; d++) if (f.maske[d] && schwerpunktZ(f, d) < -15) unten++;
  assert.ok(unten > 0, 'Südpol gehört zum Bereich');
  let oben = 0;
  for (let d = 0; d < f.nD; d++) if (f.maske[d] && schwerpunktZ(f, d) > 19) oben++;
  assert.equal(oben, 0, 'Nordpol nicht');
});

test('Heben mit harter Kante: Wand, dicht, Deckel 3 mm höher', () => {
  const f = new Formung(kugel(20, 3));
  const r = kappe(f, 20, 0.5);
  assert.ok(typeof r !== 'string');
  const vol0 = volumen(f);
  f.zugBeginnen();
  const a = leer();
  const hub = f.extrudieren(a);
  assert.ok(typeof hub !== 'string', String(hub));
  if (typeof hub === 'string') return;
  pruefeDicht(f);
  f.hubSetzen(hub, 3);
  pruefeDicht(f);
  const schritt = f.zugBeenden();
  assert.ok(schritt);
  // Der Pol liegt jetzt ~3 mm höher
  let zMax = -Infinity;
  for (let v = 0; v < f.nP; v++) if (f.stern[v].length) zMax = Math.max(zMax, f.pos[v * 3 + 2]);
  assert.ok(Math.abs(zMax - 23) < 0.3, `Pol bei ${zMax}`);
  assert.ok(volumen(f) > vol0 + 50, 'Volumen wächst');
  // Senken geht genauso (negativ)
  f.wiederherstellen(schritt!.vorher);
  f.zugBeginnen();
  const hub2 = f.extrudieren(leer());
  if (typeof hub2 === 'string') return assert.fail(hub2);
  f.hubSetzen(hub2, -2);
  pruefeDicht(f);
  assert.ok(volumen(f) < vol0 - 20, 'Volumen sinkt');
  f.zugAbbrechen();
  assert.ok(Math.abs(volumen(f) - vol0) < 1e-3, 'Abbrechen stellt alles wieder her');
  pruefeDicht(f);
});

test('Heben mit weicher Kante: Rand bleibt, Mitte steigt um die volle Höhe', () => {
  const f = new Formung(kugel(20, 3));
  const r = kappe(f, 20, 0.6);
  assert.ok(typeof r !== 'string');
  const rand = f.bereichRand();
  const randLage = new Map<number, number[]>();
  for (let i = 0; i < rand.length; i += 3) randLage.set(rand[i], [0, 1, 2].map((k) => f.pos[rand[i] * 3 + k]));
  f.zugBeginnen();
  const hub = f.weichVorbereiten(4, leer());
  assert.ok(hub);
  f.hubSetzen(hub!, 2);
  pruefeDicht(f);
  for (const [v, p] of randLage) for (let k = 0; k < 3; k++) assert.ok(Math.abs(f.pos[v * 3 + k] - p[k]) < 1e-6, 'Rand bewegt sich nicht');
  let zMax = -Infinity;
  for (let v = 0; v < f.nP; v++) if (f.stern[v].length) zMax = Math.max(zMax, f.pos[v * 3 + 2]);
  assert.ok(zMax > 21.7 && zMax < 22.3, `Pol bei ${zMax}`);
  f.zugBeenden();
});

test('Glätten im Bereich: Rauschen weg, Rand fest, außen unverändert', () => {
  const tb = kugel(20, 4);
  const f = new Formung(tb);
  // Rauschen auf alle Punkte
  let s = 1;
  const zufall = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.6;
  for (let i = 0; i < f.nP * 3; i++) f.pos[i] += zufall();
  for (let d = 0; d < f.nD; d++) f.flaecheRechnen(d);
  const r = kappe(f, 20, 0.6);
  assert.ok(typeof r !== 'string');
  const vorher = f.pos.slice(0, f.nP * 3);
  const rauheit = (pos: Float32Array) => {
    let summe = 0;
    let n = 0;
    for (let v = 0; v < f.nP; v++) {
      if (!f.innen(v)) continue;
      const nb = new Set<number>();
      for (const t of f.stern[v]) for (let k = 0; k < 3; k++) nb.add(f.idx[t * 3 + k]);
      nb.delete(v);
      for (let k = 0; k < 3; k++) {
        let m = 0;
        for (const u of nb) m += pos[u * 3 + k];
        summe += Math.abs(pos[v * 3 + k] - m / nb.size);
      }
      n++;
    }
    return summe / n;
  };
  const r0 = rauheit(vorher);
  f.zugBeginnen();
  f.bereichGlaetten(0.5, 5);
  f.zugBeenden();
  assert.ok(rauheit(f.pos) < r0 * 0.5, `glatter: ${rauheit(f.pos)} statt ${r0}`);
  for (let v = 0; v < f.nP; v++) {
    if (f.innen(v)) continue;
    for (let k = 0; k < 3; k++) assert.equal(f.pos[v * 3 + k], vorher[v * 3 + k]);
  }
});

test('Pinsel nur im Bereich: Ziehen bewegt nichts außerhalb', () => {
  const f = new Formung(kugel(20, 3));
  const r = kappe(f, 20, 0.35);
  assert.ok(typeof r !== 'string');
  f.nurMaske = true;
  const vorher = f.pos.slice(0, f.nP * 3);
  const nP0 = f.nP;
  f.zugBeginnen();
  // großer Pinsel am Pol, reicht weit über den Bereich hinaus
  let pol = 0;
  for (let v = 1; v < f.nP; v++) if (f.pos[v * 3 + 2] > f.pos[pol * 3 + 2]) pol = v;
  f.ziehen(f.ecken(f.stern[pol][0]), [0, 0, 20], 14, 2);
  f.zugBeenden();
  pruefeDicht(f);
  let bewegt = 0;
  for (let v = 0; v < nP0; v++) {
    const weg = Math.hypot(f.pos[v * 3] - vorher[v * 3], f.pos[v * 3 + 1] - vorher[v * 3 + 1], f.pos[v * 3 + 2] - vorher[v * 3 + 2]);
    if (weg > 1e-6) {
      bewegt++;
      assert.ok(f.innen(v), `Punkt ${v} außerhalb bewegt`);
    }
  }
  assert.ok(bewegt > 0);
  // neue Dreiecke im Bereich sind markiert, außen nicht
  for (let d = 0; d < f.nD; d++) if (schwerpunktZ(f, d) < 20 * Math.cos(0.35) - 1.5) assert.equal(f.maske[d], 0);
});

test('Ein Klickpunkt teilt ein fein bemaltes Dreieck, die Farben bleiben', () => {
  // ein großes, halb bemaltes Dreieck (plus Rückseite, damit es dicht ist)
  const tb = teilAus([0, 0, 0, 10, 0, 0, 0, 10, 0], [0, 1, 2, 0, 2, 1], [1, 1]);
  const baum = lesen('48883', 1)!;
  tb.baeume.set(0, baum);
  const f = new Formung(tb);
  const welt = (d: number, w: number[]) => [0, 1, 2].map((k) => w.reduce((s, x, j) => s + x * f.pos[f.idx[d * 3 + j] * 3 + k], 0));
  // Schwerpunktkoordinaten im ursprünglichen Dreieck (0,0)-(10,0)-(0,10)
  const imEltern = (q: number[]) => [1 - q[0] / 10 - q[1] / 10, q[0] / 10, q[1] / 10];
  f.zugBeginnen();
  const betroffen: number[] = [];
  const v = punktEinsetzen(f, 0, [3, 3, 0], betroffen);
  assert.equal(f.nD, 4);
  assert.ok(Math.abs(f.pos[v * 3] - 3) < 1e-5 && Math.abs(f.pos[v * 3 + 1] - 3) < 1e-5);
  pruefeDicht(f);
  let verglichen = 0;
  for (const d of [0, 2, 3]) {
    const k = tb.baeume.get(d) ?? { f: f.fil[d] };
    for (const w of [[0.8, 0.1, 0.1], [0.1, 0.8, 0.1], [0.1, 0.1, 0.8], [0.34, 0.33, 0.33]]) {
      const q = welt(d, w);
      const soll = blattBei(baum, imEltern(q)).f;
      const ist = 'k' in k && k.k ? blattBei(k as never, w).f : k.f;
      assert.equal(ist, soll, `Dreieck ${d} bei ${q}`);
      verglichen++;
    }
  }
  assert.equal(verglichen, 12);
  // Nahe an einer Kante: Kante teilen statt Dreieck
  const w = punktEinsetzen(f, 0, [5, 0.01, 0], betroffen);
  assert.ok(Math.abs(f.pos[w * 3 + 1]) < 1e-6, 'auf die Kante gelegt');
  pruefeDicht(f);
});
