import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aufKoerperLegen,
  aufQuerschnitt,
  auszugsRichtung,
  eigen3,
  aufRundkoerper,
  gebietBauen,
  lochFuellen,
  mischen,
  radiusAn,
  rundkoerperSuchen,
  type Ebene,
  type Rundkoerper,
  type V3,
} from '../src/fuellung.ts';

/** Prüft ein Gebiet: alle Dreiecke links herum, Rand genau einmal, Scheibe (Euler) */
function gebietPruefen(g: { uv: number[]; m: number; dreiecke: number[] }) {
  const { uv, m, dreiecke } = g;
  const n = uv.length / 2;
  let kanten = new Map<string, number>();
  for (let t = 0; t < dreiecke.length; t += 3) {
    const [a, b, c] = [dreiecke[t], dreiecke[t + 1], dreiecke[t + 2]];
    const f = (uv[b * 2] - uv[a * 2]) * (uv[c * 2 + 1] - uv[a * 2 + 1]) - (uv[b * 2 + 1] - uv[a * 2 + 1]) * (uv[c * 2] - uv[a * 2]);
    assert.ok(f > 0, 'Dreieck links herum');
    for (const [x, y] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const k = `${x},${y}`;
      assert.ok(!kanten.has(k), 'keine Kante doppelt in derselben Richtung');
      kanten.set(k, 1);
    }
  }
  // Randkanten: genau die des Vielecks
  for (let i = 0; i < m; i++) assert.ok(kanten.has(`${i},${(i + 1) % m}`), 'Randkante vorhanden');
  let offen = 0;
  for (const k of kanten.keys()) {
    const [x, y] = k.split(',');
    if (!kanten.has(`${y},${x}`)) offen++;
  }
  assert.equal(offen, m, 'nur der Rand ist offen');
  const F = dreiecke.length / 3;
  const E = (kanten.size + m) / 2;
  assert.equal(n - E + F, 1, 'Scheibe');
}

test('Gebiet: Quadrat mit Raster, Delaunay, Rand bleibt', () => {
  const rand: V3[] = [];
  for (let i = 0; i < 10; i++) rand.push([i, 0, 0]);
  for (let i = 0; i < 10; i++) rand.push([10, i, 0]);
  for (let i = 0; i < 10; i++) rand.push([10 - i, 10, 0]);
  for (let i = 0; i < 10; i++) rand.push([0, 10 - i, 0]);
  const g = gebietBauen(rand, 1);
  assert.ok(typeof g !== 'string');
  assert.equal(g.kreis, false);
  gebietPruefen(g);
  const innen = g.uv.length / 2 - g.m;
  // Fläche 100, Raster 1: rund 115 Punkte, abzüglich des Rands
  assert.ok(innen > 60 && innen < 120, `Punkte innen: ${innen}`);
});

test('Gebiet: verschlungener Rand (überschneidet sich flach) geht auf den Kreis', () => {
  // Rand um einen Zylinder herum (mehr als halb): flach hingelegt überschneidet er sich
  const rand: V3[] = [];
  const R = 5;
  for (let i = 0; i <= 30; i++) {
    const w = -Math.PI * 0.85 + (1.7 * Math.PI * i) / 30;
    rand.push([0, R * Math.sin(w), R * Math.cos(w)]);
  }
  for (let i = 1; i < 8; i++) rand.push([i, rand[30][1], rand[30][2]]);
  for (let i = 30; i >= 0; i--) {
    const w = -Math.PI * 0.85 + (1.7 * Math.PI * i) / 30;
    rand.push([8, R * Math.sin(w), R * Math.cos(w)]);
  }
  for (let i = 7; i > 0; i--) rand.push([i, rand[0][1], rand[0][2]]);
  const g = gebietBauen(rand, 0.7);
  assert.ok(typeof g !== 'string');
  gebietPruefen(g);
});

/** Loch in einem Zylinder (Achse x, Radius R), Rand bei Winkel ±w0 und x in [0, L] */
function zylinderLoch(R: number, w0: number, L: number, schritte = 24) {
  const rand: V3[] = [];
  const aussen: V3[] = [];
  const ort = (x: number, w: number): V3 => [x, R * Math.sin(w), R * Math.cos(w)];
  const tangW = (w: number): V3 => [0, Math.cos(w), -Math.sin(w)];
  // Umlauf links herum von außen gesehen (Normale nach außen)
  for (let i = 0; i < schritte; i++) {
    const w = -w0 + (2 * w0 * i) / schritte;
    rand.push(ort(0, w));
    aussen.push([-1, 0, 0]);
  }
  for (let i = 0; i < schritte; i++) {
    const x = (L * i) / schritte;
    rand.push(ort(x, w0));
    aussen.push(tangW(w0));
  }
  for (let i = 0; i < schritte; i++) {
    const w = w0 - (2 * w0 * i) / schritte;
    rand.push(ort(L, w));
    aussen.push([1, 0, 0]);
  }
  for (let i = 0; i < schritte; i++) {
    const x = L - (L * i) / schritte;
    rand.push(ort(x, -w0));
    const t = tangW(-w0);
    aussen.push([-t[0], -t[1], -t[2]]);
  }
  // Umlauf prüfen: Flächenvektor soll nach außen (z) zeigen; sonst umdrehen
  return { rand, aussen };
}

test('Füllen: Zylinderloch – glatt folgt der Wölbung, flach nicht', () => {
  const R = 10;
  let { rand, aussen } = zylinderLoch(R, 0.6, 8);
  // Richtung: von außen (z+) gesehen links herum
  let N = 0;
  for (let i = 0; i < rand.length; i++) {
    const a = rand[i],
      b = rand[(i + 1) % rand.length];
    N += a[0] * b[1] - a[1] * b[0];
  }
  if (N < 0) {
    rand = rand.slice().reverse();
    aussen = aussen.slice().reverse();
  }
  const t0 = performance.now();
  const f = lochFuellen(rand, aussen, 0.3);
  const ms = performance.now() - t0;
  assert.ok(typeof f !== 'string');
  const radial = (p: Float64Array) => {
    let max = 0;
    for (let i = 0; i < f.nI; i++) max = Math.max(max, Math.abs(Math.hypot(p[i * 3 + 1], p[i * 3 + 2]) - R));
    return max;
  };
  const eGlatt = radial(f.glatt);
  const eFlach = radial(f.flach);
  console.log(`  Zylinder: ${f.nI} Punkte, ${ms.toFixed(0)} ms, Abweichung glatt ${eGlatt.toFixed(4)} mm, flach ${eFlach.toFixed(4)} mm`);
  assert.ok(eGlatt < 0.08, `glatt weicht ${eGlatt} ab`);
  assert.ok(eFlach > 0.2, `flach sollte flacher sein (${eFlach})`);
  // Spannung 1 = flach
  const s1 = mischen(f, 1);
  assert.ok(Math.abs(s1[5] - f.flach[5]) < 1e-12);
  // Dreiecke zeigen nach außen (Normale wie die Fläche)
  const P = (i: number): V3 => (i < f.m ? rand[i] : [f.glatt[(i - f.m) * 3], f.glatt[(i - f.m) * 3 + 1], f.glatt[(i - f.m) * 3 + 2]]);
  let falsch = 0;
  for (let t = 0; t < f.dreiecke.length; t += 3) {
    const [a, b, c] = [P(f.dreiecke[t]), P(f.dreiecke[t + 1]), P(f.dreiecke[t + 2])];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const m = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    if (n[1] * m[1] + n[2] * m[2] <= 0) falsch++;
  }
  assert.equal(falsch, 0, 'alle Dreiecke nach außen');
});

test('Füllen: ebenes Loch bleibt eben', () => {
  const rand: V3[] = [];
  const aussen: V3[] = [];
  const k = 40;
  for (let i = 0; i < k; i++) {
    const w = (2 * Math.PI * i) / k;
    rand.push([3 * Math.cos(w), 2 * Math.sin(w), 1]);
    aussen.push([Math.cos(w), Math.sin(w), 0]);
  }
  const f = lochFuellen(rand, aussen, 0.25);
  assert.ok(typeof f !== 'string');
  for (let i = 0; i < f.nI; i++) {
    assert.ok(Math.abs(f.glatt[i * 3 + 2] - 1) < 1e-6);
    assert.ok(Math.abs(f.flach[i * 3 + 2] - 1) < 1e-6);
  }
});

// Kante zweier Ebenen (oben z ≤ 0, vorne y ≤ 0), gerundet mit r = 1
const OBEN: Ebene = { n: [0, 0, 1], d: 0 };
const VORNE: Ebene = { n: [0, 1, 0], d: 0 };

test('Rundkörper: nächster Punkt und Radius', () => {
  const k: Rundkoerper = {
    ebenen: [OBEN, VORNE],
    r: 1,
    radien: [[0, 1]],
    gleich: true,
    innen: false,
  };
  // Punkt auf der Rundung (Mitte bei y = z = −1)
  const w = 0.7;
  const auf: V3 = [3, -1 + Math.sin(w), -1 + Math.cos(w)];
  const q = aufRundkoerper(k, auf);
  assert.ok(Math.hypot(q[0] - auf[0], q[1] - auf[1], q[2] - auf[2]) < 1e-9);
  // Punkt draußen an der Kante: auf die Rundung
  const q2 = aufRundkoerper(k, [0, 0.5, 0.5]);
  assert.ok(Math.abs(Math.hypot(q2[1] + 1, q2[2] + 1) - 1) < 1e-9);
  // Punkt auf der Fläche oben, weit weg von der Kante
  const q3 = aufRundkoerper(k, [0, -5, 0.2]);
  assert.ok(Math.abs(q3[2]) < 1e-9 && Math.abs(q3[1] + 5) < 1e-9);
  // Radius aus einem Punkt auf der Rundung
  const r = radiusAn([OBEN, VORNE], auf, 5, 0.01);
  assert.ok(r !== null && Math.abs(r - 1) < 1e-6, `r = ${r}`);
});

test('Rundkörper suchen: Kante mit Rundung, auch mit falschen Flächen dabei', () => {
  const proben: V3[] = [];
  for (let x = 0; x < 6; x += 0.5) {
    for (let s = 0; s < 3; s += 0.25) proben.push([x, -1 - s, 0]); // oben
    for (let s = 0; s < 3; s += 0.25) proben.push([x, 0, -1 - s]); // vorne
    for (let i = 0; i <= 6; i++) {
      const w = (i / 6) * (Math.PI / 2);
      proben.push([x, -1 + Math.sin(w), -1 + Math.cos(w)]);
    }
  }
  const schief: Ebene = { n: [0, Math.SQRT1_2, Math.SQRT1_2], d: 0.2 };
  const r = rundkoerperSuchen([OBEN, VORNE, schief], proben, 5, 0.01);
  assert.ok(r);
  assert.equal(r.k.ebenen.length, 2);
  assert.equal(r.k.innen, false);
  assert.ok(Math.abs(r.k.r - 1) < 0.01, `r = ${r.k.r}`);
  assert.ok(r.fehler < 1e-6);
});

test('Kanten fortsetzen: Loch über einer gerundeten Kante', () => {
  // Rand: Schleife über die Kante, von oben (z = 0) über die Rundung nach vorne (y = 0)
  const k: Rundkoerper = {
    ebenen: [OBEN, VORNE],
    r: 1,
    radien: [[0, 1]],
    gleich: true,
    innen: false,
  };
  // Profil der Kante als Weg s: oben (y von −4 bis −1), Rundung, vorne (z von −1 bis −4)
  const profil = (s: number): { p: [number, number]; t: [number, number] } => {
    if (s < 3) return { p: [-4 + s, 0], t: [1, 0] };
    if (s < 3 + Math.PI / 2) {
      const w = s - 3;
      return {
        p: [-1 + Math.sin(w), -1 + Math.cos(w)],
        t: [Math.cos(w), -Math.sin(w)],
      };
    }
    const u = s - 3 - Math.PI / 2;
    return { p: [0, -1 - u], t: [0, -1] };
  };
  const S = 6 + Math.PI / 2;
  const rand: V3[] = [];
  const aussen: V3[] = [];
  const L = 6;
  const n1 = 40;
  for (let i = 0; i < n1; i++) {
    const { p, t } = profil((S * i) / n1);
    rand.push([0, p[0], p[1]]);
    aussen.push([-1, 0, 0]);
  }
  const ende = profil(S);
  for (let i = 0; i < 20; i++) {
    rand.push([(L * i) / 20, ende.p[0], ende.p[1]]);
    aussen.push([0, -ende.t[0], -ende.t[1]]);
  }
  for (let i = 0; i < n1; i++) {
    const { p } = profil(S - (S * i) / n1);
    rand.push([L, p[0], p[1]]);
    aussen.push([1, 0, 0]);
  }
  const anfang = profil(0);
  for (let i = 0; i < 20; i++) {
    rand.push([L - (L * i) / 20, anfang.p[0], anfang.p[1]]);
    aussen.push([0, -anfang.t[0], -anfang.t[1]]);
  }
  // Umlauf so, dass die Füllung nach außen zeigt: Flächenvektor in Richtung (0, 1, 1)
  let N: V3 = [0, 0, 0];
  for (let i = 0; i < rand.length; i++) {
    const a = rand[i],
      b = rand[(i + 1) % rand.length];
    N = [N[0] + a[1] * b[2] - a[2] * b[1], N[1] + a[2] * b[0] - a[0] * b[2], N[2] + a[0] * b[1] - a[1] * b[0]];
  }
  let r2 = rand,
    a2 = aussen;
  if (N[1] + N[2] < 0) {
    r2 = rand.slice().reverse();
    a2 = aussen.slice().reverse();
  }
  const f = lochFuellen(r2, a2, 0.25);
  assert.ok(typeof f !== 'string');
  const t0 = performance.now();
  const pos = aufKoerperLegen(f, r2, k);
  const ms = performance.now() - t0;
  let max = 0;
  let maxGlatt = 0;
  for (let i = 0; i < f.nI; i++) {
    const x: V3 = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    const q = aufRundkoerper(k, x);
    max = Math.max(max, Math.hypot(q[0] - x[0], q[1] - x[1], q[2] - x[2]));
    const g: V3 = [f.glatt[i * 3], f.glatt[i * 3 + 1], f.glatt[i * 3 + 2]];
    const qg = aufRundkoerper(k, g);
    maxGlatt = Math.max(maxGlatt, Math.hypot(qg[0] - g[0], qg[1] - g[1], qg[2] - g[2]));
  }
  console.log(`  Kante: ${f.nI} Punkte, Abweichung glatt ${maxGlatt.toFixed(3)} mm, Kanten ${max.toFixed(5)} mm, ${ms.toFixed(0)} ms`);
  assert.ok(max < 1e-6, `Abweichung ${max}`);
});

// ------------------------------------------------------------ im Netz (Formung)

import { Formung } from '../src/formen.ts';
import { pruefeDicht, teilAus, volumen } from './netze.ts';

/** Leiste entlang x (0…30): Querschnitt 10 × 6 mm, Längskanten mit Radius 1,5 gerundet (je 6 Stücke) */
function leiste(): { f: Formung; profil: (y: number, z: number) => number } {
  const B = 5,
    H = 3,
    R = 1.5;
  const prof: [number, number][] = [];
  const ecken: [number, number, number][] = [
    [B - R, H - R, 0],
    [-B + R, H - R, 0.5],
    [-B + R, -H + R, 1],
    [B - R, -H + R, 1.5],
  ];
  // links herum (von +x gesehen): Ecke oben rechts, oben links, unten links, unten rechts
  for (const [cy, cz, w0] of ecken) {
    for (let i = 0; i <= 6; i++) {
      const w = Math.PI * w0 + (i / 6) * (Math.PI / 2);
      prof.push([cy + R * Math.cos(w), cz + R * Math.sin(w)]);
    }
  }
  // Zwischenpunkte auf den geraden Stücken
  const voll: [number, number][] = [];
  for (let i = 0; i < prof.length; i++) {
    const a = prof[i],
      b = prof[(i + 1) % prof.length];
    voll.push(a);
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.round(l / 0.5);
    for (let k = 1; k < n; k++) voll.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  const N = voll.length;
  const pos: number[] = [];
  const idx: number[] = [];
  const X = 31;
  for (let s = 0; s < X; s++) for (const [y, z] of voll) pos.push(s, y, z);
  for (let s = 0; s + 1 < X; s++)
    for (let i = 0; i < N; i++) {
      const a = s * N + i,
        b = s * N + ((i + 1) % N),
        c = (s + 1) * N + ((i + 1) % N),
        d = (s + 1) * N + i;
      // Profil links herum (von +x gesehen) → Normale nach außen bei (a, b, c), (a, c, d)
      idx.push(a, b, c, a, c, d);
    }
  // Deckel
  const m0 = pos.length / 3;
  pos.push(0, 0, 0);
  const m1 = pos.length / 3;
  pos.push(X - 1, 0, 0);
  for (let i = 0; i < N; i++) {
    idx.push(m0, (i + 1) % N, i);
    idx.push(m1, (X - 1) * N + i, (X - 1) * N + ((i + 1) % N));
  }
  const f = new Formung(teilAus(pos, idx));
  // Abstand eines Punkts (y, z) zum Profil (gerundetes Rechteck), positiv = draußen
  const profil = (y: number, z: number) => {
    const qy = Math.abs(y) - (B - R),
      qz = Math.abs(z) - (H - R);
    return Math.hypot(Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qy, qz), 0) - R;
  };
  return { f, profil };
}

test('Neu füllen im Netz: Delle an gerundeter Kante, alle drei Arten', () => {
  const { f, profil } = leiste();
  pruefeDicht(f);
  // Lage prüfen: Volumen positiv (Normalen außen)
  let vol = 0;
  for (let d = 0; d < f.nD; d++) {
    const [a, b, c] = [0, 1, 2].map((k) => f.idx[d * 3 + k] * 3);
    const p = f.pos;
    vol +=
      (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) -
        p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) +
        p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) /
      6;
  }
  assert.ok(vol > 0, `Volumen ${vol}`);
  // Delle in die Kante oben rechts drücken
  for (let v = 0; v < f.nP; v++) {
    const [x, y, z] = [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
    if (x > 12.5 && x < 16.5 && y > 2.5 && z > 1) {
      f.pos[v * 3 + 1] -= 0.8;
      f.pos[v * 3 + 2] -= 0.6;
    }
  }
  for (let d = 0; d < f.nD; d++) f.flaecheRechnen(d);
  // Bereich: um die Delle, über die Kante
  f.maske.fill(0);
  for (let d = 0; d < f.nD; d++) {
    let alle = true;
    for (let k = 0; k < 3; k++) {
      const v = f.idx[d * 3 + k];
      const [x, y, z] = [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
      if (!(x > 10.5 && x < 18.5 && y > 0.5 && z > -0.5)) alle = false;
    }
    f.maske[d] = alle ? 1 : 0;
  }
  const vorherD = f.nD;
  f.zugBeginnen();
  const t0 = performance.now();
  const nf = f.bereichNeuFuellen();
  const ms = performance.now() - t0;
  assert.ok(typeof nf !== 'string', String(nf));
  pruefeDicht(f);
  assert.ok(f.hatBereich, 'die neue Fläche ist der Bereich');
  console.log(
    `  Leiste: ${nf.punkte.length} Punkte, ${nf.dreiecke} Dreiecke, ${ms.toFixed(0)} ms, Radius ${nf.radius.toFixed(3)}, Flächen ${nf.flaechen}, Fehler ${nf.kantenFehler}`,
  );
  assert.equal(nf.kantenFehler, null);
  assert.ok(Math.abs(nf.radius - 1.5) < 0.02, `Radius ${nf.radius}`);
  const abweichung = () => {
    let max = 0;
    for (const v of nf.punkte) max = Math.max(max, Math.abs(profil(f.pos[v * 3 + 1], f.pos[v * 3 + 2])));
    return max;
  };
  for (const art of ['glatt', 'flach', 'kanten'] as const) {
    const a = f.fuellungZeigen(nf, art, 0);
    assert.ok(typeof a !== 'string');
    console.log(`  ${art}: Abweichung vom Profil ${abweichung().toFixed(3)} mm`);
  }
  assert.ok(abweichung() < 0.03, 'Kanten fortsetzen trifft die Rundung');
  // Dreiecke zeigen nach außen
  let falsch = 0;
  for (let d = 0; d < f.nD; d++) {
    if (!f.maske[d]) continue;
    const v = f.idx[d * 3];
    const [y, z] = [f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
    const e = 1e-3;
    const g = [(profil(y + e, z) - profil(y - e, z)) / (2 * e), (profil(y, z + e) - profil(y, z - e)) / (2 * e)];
    if (f.fn[d * 3 + 1] * g[0] + f.fn[d * 3 + 2] * g[1] < 0.3) falsch++;
  }
  assert.equal(falsch, 0, 'Dreiecke nach außen');
  // Rückgängig: alles wie vorher
  f.zugAbbrechen();
  assert.equal(f.nD, vorherD);
  pruefeDicht(f);
});

test('Rundkörper: senkrechte Kante gerundet, Unterkante scharf (wie am Bein vom X)', () => {
  // Seite x ≤ 0 (n = +x), vorne y ≥ 0 (n = −y), Boden z ≥ 0 (n = −z); Kante Seite/vorne mit r = 2
  const SEITE: Ebene = { n: [1, 0, 0], d: 0 };
  const VORN: Ebene = { n: [0, -1, 0], d: 0 };
  const BODEN: Ebene = { n: [0, 0, -1], d: 0 };
  const proben: V3[] = [];
  for (let z = 0; z <= 10; z += 0.5) {
    for (let y = 2; y <= 8; y += 0.5) proben.push([0, y, z]); // Seite
    for (let x = -2; x >= -8; x -= 0.5) proben.push([x, 0, z]); // vorne
    for (let i = 0; i <= 6; i++) {
      const w = (i / 6) * (Math.PI / 2);
      proben.push([-2 + 2 * Math.cos(w), 2 - 2 * Math.sin(w), z]);
    }
  }
  for (let x = -8; x <= 0; x += 0.5) for (let y = 0.5; y <= 8; y += 0.5) proben.push([x, y, 0]); // Boden
  const r = rundkoerperSuchen([SEITE, VORN, BODEN], proben, 5, 0.01);
  assert.ok(r);
  assert.equal(r.k.ebenen.length, 3);
  assert.equal(r.k.gleich, false, 'verschiedene Radien');
  assert.ok(r.fehler < 1e-6, `Fehler ${r.fehler}`);
  // Punkt an der Unterkante bleibt scharf, Punkt an der senkrechten Kante rund
  const q = aufRundkoerper(r.k, [0.3, 5, -0.3]);
  assert.ok(Math.hypot(q[0], q[1] - 5, q[2]) < 1e-6, `Unterkante: ${q}`);
  const q2 = aufRundkoerper(r.k, [0.5, -0.5, 5]);
  assert.ok(Math.abs(Math.hypot(q2[0] + 2, q2[1] - 2) - 2) < 1e-6, `Rundung: ${q2}`);
});

/** Quader 0…a × 0…b × 0…c mit scharfen Kanten, Raster 1 mm, Normalen außen */
function quader(a: number, b: number, c: number): Formung {
  const pos: number[] = [];
  const idx: number[] = [];
  const nr = new Map<string, number>();
  const punktNr = (p: number[]) => {
    const s = p.map((x) => x.toFixed(6)).join(',');
    let v = nr.get(s);
    if (v === undefined) {
      v = pos.length / 3;
      pos.push(p[0], p[1], p[2]);
      nr.set(s, v);
    }
    return v;
  };
  // Fläche: Ursprung o, Richtungen u (Länge lu), w (Länge lw); u × w zeigt nach außen
  const flaeche = (o: number[], u: number[], lu: number, w: number[], lw: number) => {
    for (let i = 0; i < lu; i++)
      for (let j = 0; j < lw; j++) {
        const p = (s: number, t: number) => punktNr([0, 1, 2].map((k) => o[k] + u[k] * s + w[k] * t));
        const [p00, p10, p11, p01] = [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)];
        idx.push(p00, p10, p11, p00, p11, p01);
      }
  };
  flaeche([0, 0, 0], [0, 1, 0], b, [1, 0, 0], a); // unten (−z)
  flaeche([0, 0, c], [1, 0, 0], a, [0, 1, 0], b); // oben (+z)
  flaeche([0, 0, 0], [1, 0, 0], a, [0, 0, 1], c); // vorne (−y)
  flaeche([0, b, 0], [0, 0, 1], c, [1, 0, 0], a); // hinten (+y)
  flaeche([0, 0, 0], [0, 0, 1], c, [0, 1, 0], b); // links (−x)
  flaeche([a, 0, 0], [0, 1, 0], b, [0, 0, 1], c); // rechts (+x)
  return new Formung(teilAus(pos, idx));
}

test('Kanten fortsetzen: scharfe Kante wird eine gerade Linie (keine Zacken)', () => {
  const f = quader(20, 10, 10);
  pruefeDicht(f);
  assert.ok(volumen(f) > 0);
  // Delle in die Kante oben rechts
  for (let v = 0; v < f.nP; v++) {
    const [x, y, z] = [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
    if (x > 17.5 && z > 7.5 && y > 3.5 && y < 6.5) {
      f.pos[v * 3] -= 0.7;
      f.pos[v * 3 + 2] -= 0.5;
    }
  }
  for (let d = 0; d < f.nD; d++) f.flaecheRechnen(d);
  f.maske.fill(0);
  for (let d = 0; d < f.nD; d++) {
    let alle = true;
    for (let k = 0; k < 3; k++) {
      const v = f.idx[d * 3 + k];
      const [x, y, z] = [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
      if (!(x > 15.5 && z > 5.5 && y > 1.5 && y < 8.5)) alle = false;
    }
    f.maske[d] = alle ? 1 : 0;
  }
  f.zugBeginnen();
  const nf = f.bereichNeuFuellen();
  assert.ok(typeof nf !== 'string', String(nf));
  assert.equal(nf.kantenFehler, null);
  assert.ok(nf.radius < 0.05, `scharf, Radius ${nf.radius}`);
  const a = f.fuellungZeigen(nf, 'kanten', 0);
  assert.ok(typeof a !== 'string');
  pruefeDicht(f);
  // Jedes neue Dreieck liegt ganz auf der Seite (x = 20) oder ganz oben (z = 10)
  let schief = 0;
  let aufKante = 0;
  for (let d = 0; d < f.nD; d++) {
    if (!f.maske[d]) continue;
    const ecken = [0, 1, 2].map((k) => f.idx[d * 3 + k]);
    const seite = ecken.every((v) => Math.abs(f.pos[v * 3] - 20) < 1e-4);
    const oben = ecken.every((v) => Math.abs(f.pos[v * 3 + 2] - 10) < 1e-4);
    if (!seite && !oben) schief++;
  }
  for (const v of nf.punkte) if (Math.abs(f.pos[v * 3] - 20) < 1e-4 && Math.abs(f.pos[v * 3 + 2] - 10) < 1e-4) aufKante++;
  console.log(`  Quader: ${nf.punkte.length} Punkte, ${aufKante} auf der Kante, ${schief} schräge Dreiecke`);
  assert.equal(schief, 0, 'keine Dreiecke schräg über die Kante');
  assert.ok(aufKante >= 8, 'Punkte auf der Kante');
  f.zugAbbrechen();
  pruefeDicht(f);
});

test('Querschnitt: Raster findet dieselbe nächste Strecke wie die volle Suche', () => {
  // Kurve: Halbkreis mit Zacken, dazu verstreute Strecken
  const st: number[] = [];
  let seed = 7;
  const zufall = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 300; i++) {
    const w0 = (i / 300) * Math.PI;
    const w1 = ((i + 1) / 300) * Math.PI;
    st.push(10 * Math.cos(w0), 10 * Math.sin(w0), 10 * Math.cos(w1), 10 * Math.sin(w1), Math.cos(w0), Math.sin(w0));
  }
  for (let i = 0; i < 40; i++) {
    const x = zufall() * 40 - 20;
    const y = zufall() * 40 - 20;
    st.push(x, y, x + zufall() * 3, y + zufall() * 3, 0, 1);
  }
  const q = { t: [0, 0, 1] as V3, u: [1, 0, 0] as V3, v: [0, 1, 0] as V3, strecken: Float64Array.from(st) };
  for (let k = 0; k < 500; k++) {
    const x: V3 = [zufall() * 80 - 40, zufall() * 80 - 40, zufall() * 10];
    let voll = Infinity;
    for (let i = 0; i < st.length; i += 6) {
      const [ax, ay, bx, by] = [st[i], st[i + 1], st[i + 2], st[i + 3]];
      const dx = bx - ax;
      const dy = by - ay;
      const w = Math.max(0, Math.min(1, ((x[0] - ax) * dx + (x[1] - ay) * dy) / (dx * dx + dy * dy)));
      voll = Math.min(voll, Math.hypot(x[0] - ax - w * dx, x[1] - ay - w * dy));
    }
    const r = aufQuerschnitt(q, x);
    assert.ok(Math.abs(r.d - voll) < 1e-9, `Punkt ${x}: Raster ${r.d}, voll ${voll}`);
    assert.ok(Math.abs(r.p[2] - x[2]) < 1e-12, 'Lage entlang t bleibt');
  }
});

test('Querschnitt: Auszugsrichtung und Eigenwerte', () => {
  const { werte, vektoren } = eigen3([
    [4, 1, 0],
    [1, 3, 0],
    [0, 0, 1],
  ]);
  const A = [
    [4, 1, 0],
    [1, 3, 0],
    [0, 0, 1],
  ];
  for (let i = 0; i < 3; i++) {
    const v = vektoren[i];
    const Av = A.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(Av[k] - werte[i] * v[k]) < 1e-9);
  }
  assert.ok(werte[0] <= werte[1] && werte[1] <= werte[2]);
  // Normalen eines gebogenen Profils (Kreisbogen in x/z): Auszug entlang y
  const normalen = Array.from({ length: 30 }, (_, i) => {
    const w = (i / 29) * 2;
    return { n: [Math.cos(w), 0, Math.sin(w)] as V3, a: 1 };
  });
  const t = auszugsRichtung(normalen);
  assert.ok(t && Math.abs(Math.abs(t[1]) - 1) < 1e-9, `Richtung ${t}`);
  // Ebene: keine Auszugsrichtung (alle Normalen gleich)
  assert.equal(auszugsRichtung([{ n: [0, 0, 1], a: 1 }, { n: [0, 0, 1], a: 2 }]), null);
});

test('Gemalter Bereich: Berührpunkt und kleine Insel werden geschlossen, Neu füllen klappt', () => {
  const f = quader(20, 20, 6);
  // Oben (z = 6): zwei Quadrate, die sich nur an der Ecke (10, 10) berühren
  const oben = (d: number, wo: (x: number, y: number) => boolean) => {
    let x = 0;
    let y = 0;
    for (let k = 0; k < 3; k++) {
      const v = f.idx[d * 3 + k];
      if (f.pos[v * 3 + 2] < 5.99) return false;
      x += f.pos[v * 3] / 3;
      y += f.pos[v * 3 + 1] / 3;
    }
    return wo(x, y);
  };
  f.maske.fill(0);
  for (let d = 0; d < f.nD; d++) if (oben(d, (x, y) => (x > 6 && x < 10 && y > 6 && y < 10) || (x > 10 && x < 14 && y > 10 && y < 14))) f.maske[d] = 1;
  f.zugBeginnen();
  const n = f.bereichBereinigen();
  assert.ok(n > 0, 'an der Ecke kommen Dreiecke dazu');
  const rand = f.bereichRand();
  const aus = new Set<number>();
  for (let i = 0; i < rand.length; i += 3) {
    assert.ok(!aus.has(rand[i]), 'kein Punkt mit zwei Randkanten mehr');
    aus.add(rand[i]);
  }
  // Rückgängig stellt den gemalten Bereich wieder her
  const z = f.zugBeenden();
  assert.ok(z && z.vorher.topo, 'Bereich gehört zum Zug');
  // Großer Fleck mit einem nicht gemalten Dreieck darin
  f.maske.fill(0);
  let loch = -1;
  for (let d = 0; d < f.nD; d++) {
    if (!oben(d, (x, y) => x > 5 && x < 15 && y > 5 && y < 15)) continue;
    if (loch < 0 && oben(d, (x, y) => x > 9 && x < 10 && y > 9 && y < 10)) loch = d;
    else f.maske[d] = 1;
  }
  assert.ok(loch >= 0);
  f.zugBeginnen();
  const nf = f.bereichNeuFuellen();
  assert.ok(typeof nf !== 'string', String(nf));
  pruefeDicht(f);
  // Zwei getrennte Flecken (nicht berührend) bleiben getrennt: keine Insel dazwischen gefüllt
  const g = quader(20, 20, 6);
  g.maske.fill(0);
  const obenG = (d: number, wo: (x: number, y: number) => boolean) => {
    let x = 0;
    let y = 0;
    for (let k = 0; k < 3; k++) {
      const v = g.idx[d * 3 + k];
      if (g.pos[v * 3 + 2] < 5.99) return false;
      x += g.pos[v * 3] / 3;
      y += g.pos[v * 3 + 1] / 3;
    }
    return wo(x, y);
  };
  for (let d = 0; d < g.nD; d++) if (obenG(d, (x, y) => (x > 2 && x < 6 && y > 2 && y < 6) || (x > 12 && x < 16 && y > 12 && y < 16))) g.maske[d] = 1;
  g.zugBeginnen();
  assert.equal(g.bereichBereinigen(), 0, 'nichts dazu');
});

test('Gemalter Bereich am Fächer-Boden: nur die kleine Lücke kommt dazu, nicht der ganze Boden', () => {
  // Kegel: Spitze oben, Boden als Fächer um die Mitte (wie viele Modelle aus dem Netz)
  const N = 32;
  const pos: number[] = [0, 0, 10, 0, 0, 0];
  for (let i = 0; i < N; i++) pos.push(10 * Math.cos((2 * Math.PI * i) / N), 10 * Math.sin((2 * Math.PI * i) / N), 0);
  const idx: number[] = [];
  for (let i = 0; i < N; i++) {
    const a = 2 + i;
    const b = 2 + ((i + 1) % N);
    idx.push(0, a, b); // Mantel
    idx.push(1, b, a); // Boden (Normale nach unten)
  }
  const f = new Formung(teilAus(pos, idx));
  pruefeDicht(f);
  const boden = (i: number) => 2 * i + 1;
  f.maske.fill(0);
  for (const i of [0, 1, 3, 4]) f.maske[boden(i)] = 1; // Lücke bei 2 → Berührung an der Mitte
  f.zugBeginnen();
  const n = f.bereichBereinigen();
  assert.equal(n, 1, `nur das eine Dreieck der Lücke, nicht ${n}`);
  assert.equal(f.maske[boden(2)], 1);
});
