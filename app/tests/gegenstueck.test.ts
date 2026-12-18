import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DreieckRaster, PunktBaum, abbildVon, det, drehung, einpassen, mal, anwenden, nahtAusrichten, quelleVon, type Abbild, type M3 } from '../src/gegenstueck.ts';
import { aufAbbildLegen, lochFuellen, type V3 } from '../src/fuellung.ts';

/** Zufallszahlen mit festem Startwert (gleiche Prüfung bei jedem Lauf) */
function zufall(start: number) {
  let s = start >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Höhenfeld z = f(x, y) als Dreiecke (9 Zahlen je Dreieck) mit Normalen */
function hoehenfeld(f: (x: number, y: number) => number, von: number, bis: number, schritt: number) {
  const tri: number[] = [];
  const nor: number[] = [];
  const P = (x: number, y: number): V3 => [x, y, f(x, y)];
  for (let x = von; x < bis - 1e-9; x += schritt)
    for (let y = von; y < bis - 1e-9; y += schritt) {
      const a = P(x, y);
      const b = P(x + schritt, y);
      const c = P(x + schritt, y + schritt);
      const d = P(x, y + schritt);
      for (const [p, q, r] of [
        [a, b, c],
        [a, c, d],
      ]) {
        tri.push(...p, ...q, ...r);
        const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
        const v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const l = Math.hypot(n[0], n[1], n[2]);
        nor.push(n[0] / l, n[1] / l, n[2] / l);
      }
    }
  return { tri: Float64Array.from(tri), nor: Float64Array.from(nor) };
}

/** Unsymmetrische Beulen (damit Drehung und Spiegelung eindeutig sind) */
const beulen = (x: number, y: number) => 2 * Math.exp(-((x - 3) ** 2 + (y - 1) ** 2) / 8) - 1.2 * Math.exp(-((x + 2) ** 2 + (y + 4) ** 2) / 6) + 0.05 * x;

test('Gegenstück: k-d-Baum findet denselben nächsten Punkt wie die Suche über alle', () => {
  const r = zufall(7);
  const n = 3000;
  const p = new Float64Array(n * 3);
  for (let i = 0; i < p.length; i++) p[i] = r() * 100;
  const baum = new PunktBaum(p, new Float64Array(n * 3));
  for (let k = 0; k < 300; k++) {
    const x: V3 = [r() * 120 - 10, r() * 120 - 10, r() * 120 - 10];
    let best = Infinity;
    for (let i = 0; i < n; i++) best = Math.min(best, (p[i * 3] - x[0]) ** 2 + (p[i * 3 + 1] - x[1]) ** 2 + (p[i * 3 + 2] - x[2]) ** 2);
    const j = baum.naechster(x);
    assert.ok(j >= 0);
    assert.ok(Math.abs(baum.abstand2 - best) < 1e-9, `Abstand ${baum.abstand2} statt ${best}`);
    // mit Grenze: nur wenn wirklich näher
    const grenze = 4;
    const g = baum.naechster(x, grenze);
    assert.equal(g >= 0, best < grenze * grenze);
  }
});

test('Gegenstück: Strahl durchs Raster trifft wie die Prüfung aller Dreiecke', () => {
  const { tri, nor } = hoehenfeld(beulen, -10, 10, 0.5);
  const raster = new DreieckRaster(tri, nor);
  const r = zufall(11);
  const alle = (o: V3, d: V3, L: number) => {
    const t: number[] = [];
    for (let k = 0; k < tri.length / 9; k++) {
      const a = [tri[k * 9], tri[k * 9 + 1], tri[k * 9 + 2]];
      const e1 = [tri[k * 9 + 3] - a[0], tri[k * 9 + 4] - a[1], tri[k * 9 + 5] - a[2]];
      const e2 = [tri[k * 9 + 6] - a[0], tri[k * 9 + 7] - a[1], tri[k * 9 + 8] - a[2]];
      const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
      const dt = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
      if (Math.abs(dt) < 1e-12) continue;
      const s = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
      const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / dt;
      const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
      const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / dt;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const tt = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / dt;
      if (Math.abs(tt) <= L) t.push(tt);
    }
    return t.sort((x, y) => x - y);
  };
  let geprueft = 0;
  for (let k = 0; k < 200; k++) {
    const o: V3 = [r() * 16 - 8, r() * 16 - 8, r() * 6 - 3];
    const d0: V3 = [r() - 0.5, r() - 0.5, r() * 2 - 1];
    const l = Math.hypot(...d0);
    const d: V3 = [d0[0] / l, d0[1] / l, d0[2] / l];
    const soll = alle(o, d, 8);
    const ist = raster.strahl(o, d, 8);
    // Treffer genau auf einer Dreieckskante zählen doppelt oder gar nicht: nur den nächsten vergleichen
    if (!soll.length) {
      assert.equal(ist.length, 0);
      continue;
    }
    const nah = (a: number[]) => a.reduce((b, t) => (Math.abs(t) < Math.abs(b) ? t : b), Infinity);
    assert.ok(Math.abs(nah(ist) - nah(soll)) < 1e-6, `nächster Treffer ${nah(ist)} statt ${nah(soll)}`);
    geprueft++;
  }
  assert.ok(geprueft > 50);
});

/** Band: Punkte auf dem Höhenfeld in einem Ring um (0, 0) mit Normalen */
function band(f: (x: number, y: number) => number, rInnen: number, rAussen: number) {
  const p: number[] = [];
  const n: number[] = [];
  for (let x = -rAussen; x <= rAussen; x += 0.4)
    for (let y = -rAussen; y <= rAussen; y += 0.4) {
      const r = Math.hypot(x, y);
      if (r < rInnen || r > rAussen) continue;
      p.push(x, y, f(x, y));
      const e = 1e-4;
      const gx = (f(x + e, y) - f(x - e, y)) / (2 * e);
      const gy = (f(x, y + e) - f(x, y - e)) / (2 * e);
      const l = Math.hypot(gx, gy, 1);
      n.push(-gx / l, -gy / l, 1 / l);
    }
  return { p: Float64Array.from(p), n: Float64Array.from(n) };
}

/** Dreiecke mit einer Bewegung (R, T) versetzen; Normalen mitdrehen und bei Spiegelung umdrehen */
function versetzt(tri: Float64Array, nor: Float64Array, R: M3, T: V3) {
  const t2 = new Float64Array(tri.length);
  const n2 = new Float64Array(nor.length);
  const spiegel = det(R) < 0;
  for (let k = 0; k < tri.length / 9; k++) {
    for (let e = 0; e < 3; e++) {
      // bei Spiegelung die Reihenfolge der Ecken tauschen, damit „außen“ außen bleibt
      const q = spiegel ? [0, 2, 1][e] : e;
      const y = anwenden(R, [tri[k * 9 + q * 3], tri[k * 9 + q * 3 + 1], tri[k * 9 + q * 3 + 2]]);
      for (let c = 0; c < 3; c++) t2[k * 9 + e * 3 + c] = y[c] + T[c];
    }
    const n = anwenden(R, [nor[k * 3], nor[k * 3 + 1], nor[k * 3 + 2]]);
    for (let c = 0; c < 3; c++) n2[k * 3 + c] = n[c];
  }
  return { t2, n2 };
}

for (const spiegeln of [false, true]) {
  test(`Gegenstück: Einpassen findet die Bewegung wieder (${spiegeln ? 'gespiegelt' : 'gedreht'})`, () => {
    const { tri, nor } = hoehenfeld(beulen, -14, 14, 0.4);
    // heile Stelle: dieselbe Fläche, gedreht (und ggf. gespiegelt) und verschoben
    const S: M3 = spiegeln ? [-1, 0, 0, 0, 1, 0, 0, 0, 1] : [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const R = mal(drehung([0, 0, 1.9]), mal(drehung([0.15, 0, 0]), S));
    const T: V3 = [40, -15, 6];
    const { t2, n2 } = versetzt(tri, nor, R, T);
    const raster = new DreieckRaster(t2, n2);
    const b = band(beulen, 6, 10);
    const quelle = anwenden(R, [0, 0, beulen(0, 0)]);
    // angeklickt: ungefähr die Mitte (1 mm daneben)
    const klick: V3 = [quelle[0] + T[0] + 0.7, quelle[1] + T[1] - 0.7, quelle[2] + T[2]];
    const nQ = anwenden(R, [0, 0, 1]);
    const t0 = performance.now();
    const e = einpassen(b, raster, [0, 0, beulen(0, 0)], [0, 0, 1], klick, nQ);
    const ms = performance.now() - t0;
    assert.ok(e);
    console.log(`  Einpassen ${spiegeln ? 'gespiegelt' : 'gedreht'}: ${ms.toFixed(0)} ms, Abweichung ${e.median.toFixed(3)} mm, Anteil ${e.anteil.toFixed(2)}`);
    assert.equal(e.gespiegelt, spiegeln);
    assert.ok(e.median < 0.05, `Abweichung ${e.median}`);
    // ein Punkt in der Mitte landet dort, wo die Bewegung ihn hinbringt
    const x: V3 = [1, -2, beulen(1, -2)];
    const soll = anwenden(R, x);
    const ist = anwenden(e.R, x);
    const d = Math.hypot(ist[0] + e.T[0] - soll[0] - T[0], ist[1] + e.T[1] - soll[1] - T[1], ist[2] + e.T[2] - soll[2] - T[2]);
    assert.ok(d < 0.1, `Mitte liegt ${d} mm daneben`);
  });
}

test('Gegenstück: Höhen übertragen – Beule kommt in die Füllung, Rand bleibt, nächster passender Treffer zählt', () => {
  // Loch: Kreis mit Radius 5 in der Ebene z = 0, von oben gesehen links herum
  const rand: V3[] = [];
  const aussen: V3[] = [];
  const m = 64;
  for (let i = 0; i < m; i++) {
    const w = (2 * Math.PI * i) / m;
    rand.push([5 * Math.cos(w), 5 * Math.sin(w), 0]);
    aussen.push([Math.cos(w), Math.sin(w), 0]);
  }
  const f = lochFuellen(rand, aussen, 0.3);
  assert.ok(typeof f !== 'string');
  const beule = (x: V3) => 1.5 * Math.exp(-(x[0] ** 2 + x[1] ** 2) / 3);
  // heile Fläche: z = Beule; dazu eine zweite Lage 3 mm darüber (darf nicht gewählt werden)
  const abbild: Abbild = {
    hoehen(x: V3, n: V3) {
      const s = n[2] >= 0 ? 1 : -1;
      return [s * (beule(x) - x[2]), s * (beule(x) + 3 - x[2])];
    },
  };
  const x = aufAbbildLegen(f, rand, abbild, 6);
  let mitte = 0;
  let maxFehler = 0;
  for (let i = 0; i < f.nI; i++) {
    const p: V3 = [x[i * 3], x[i * 3 + 1], x[i * 3 + 2]];
    const r = Math.hypot(p[0], p[1]);
    if (r < 0.3) mitte = Math.max(mitte, p[2]);
    if (r < 3.5) maxFehler = Math.max(maxFehler, Math.abs(p[2] - beule(p)));
  }
  console.log(`  Höhen: Mitte ${mitte.toFixed(3)} mm (soll 1,5), Abweichung innen ${maxFehler.toFixed(3)} mm`);
  assert.ok(Math.abs(mitte - 1.5) < 0.05, `Mitte ${mitte}`);
  assert.ok(maxFehler < 0.08, `Abweichung ${maxFehler}`);
});

test('Gegenstück: Naht ausrichten – versetzte Falten treffen am Rand aufeinander', () => {
  // echte Fläche: Falten quer zu x (Abstand 5 mm); heile Stelle: dieselben Falten, um 1,2 mm versetzt
  const lambda = 5;
  const A = 0.6;
  const ziel = (x: number) => A * Math.sin((2 * Math.PI * x) / lambda);
  const versatzSoll = 1.2;
  const heil = (x: number) => A * Math.sin((2 * Math.PI * (x - versatzSoll)) / lambda);
  const { tri, nor } = hoehenfeld((x) => heil(x), -16, 16, 0.25);
  const q = quelleVon(new DreieckRaster(tri, nor));
  // Loch: Kreis mit Radius 6 auf der echten Fläche
  const m = 96;
  const rand: V3[] = [];
  const aussen: V3[] = [];
  for (let i = 0; i < m; i++) {
    const w = (2 * Math.PI * i) / m;
    const x = 6 * Math.cos(w);
    rand.push([x, 6 * Math.sin(w), ziel(x)]);
    aussen.push([Math.cos(w), Math.sin(w), 0]);
  }
  const f = lochFuellen(rand, aussen, 0.3);
  assert.ok(typeof f !== 'string');
  // Band: echte Fläche im Ring 6…9 mm
  const bp: number[] = [];
  const bn: number[] = [];
  for (let x = -9; x <= 9; x += 0.3)
    for (let y = -9; y <= 9; y += 0.3) {
      const r = Math.hypot(x, y);
      if (r < 6 || r > 9) continue;
      bp.push(x, y, ziel(x));
      const dz = ((A * 2 * Math.PI) / lambda) * Math.cos((2 * Math.PI * x) / lambda);
      const l = Math.hypot(dz, 1);
      bn.push(-dz / l, 0, 1 / l);
    }
  const band = { p: Float64Array.from(bp), n: Float64Array.from(bn) };
  const b = { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], T: [0, 0, 0] as V3 };
  const t0 = performance.now();
  const naht = nahtAusrichten(rand, f.nb, band, q, b, { streifen: 3, weg: 2, kappe: 0.4 });
  const ms = performance.now() - t0;
  let sx = 0;
  for (let i = 0; i < m; i++) sx += naht.versatz[i * 3];
  sx /= m;
  console.log(`  Naht: ${ms.toFixed(0)} ms, vorher ${naht.vorher.toFixed(3)} mm, nachher ${naht.nachher.toFixed(3)} mm, Versatz am Rand im Mittel ${sx.toFixed(2)} mm (soll 1,2)`);
  assert.ok(Math.abs(sx - versatzSoll) < 0.2, `Versatz ${sx}`);
  assert.ok(naht.nachher < naht.vorher * 0.4, `nachher ${naht.nachher} vorher ${naht.vorher}`);
  // übertragen: mit Versatz liegen die Falten innen dort, wo sie draußen hinlaufen
  const fehler = (v?: Float64Array) => {
    const x = aufAbbildLegen(f, rand, abbildVon(q.raster, b), 4, v);
    let s = 0;
    for (let i = 0; i < f.nI; i++) s += (x[i * 3 + 2] - ziel(x[i * 3])) ** 2;
    return Math.sqrt(s / f.nI);
  };
  const ohne = fehler();
  const mit = fehler(naht.versatz);
  console.log(`  Falten innen: ohne Ausrichten ${ohne.toFixed(3)} mm, mit ${mit.toFixed(3)} mm`);
  assert.ok(mit < ohne * 0.3, `mit ${mit} ohne ${ohne}`);
});
