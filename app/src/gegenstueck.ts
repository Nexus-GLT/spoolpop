// Heiles Gegenstück übertragen: Eine heile Stelle des Modells, die so aussieht, wie es an der
// kaputten Stelle aussehen soll, wird passend gedreht, gespiegelt und verschoben und in den
// Bereich übertragen. Ganz ohne KI.
//
// 1. Einpassen: Die heile Umgebung rund um den Bereich (ein Band) wird so lange gedreht,
//    gespiegelt und verschoben, bis sie möglichst genau auf der Fläche um die angeklickte heile
//    Stelle liegt (ICP, Punkt-zu-Ebene, nächster Punkt über einen k-d-Baum). Probiert werden
//    mehrere Startdrehungen um die Normale, jeweils mit und ohne Spiegelung; die beste gewinnt.
//    Eine Achse muss niemand angeben.
// 2. Übertragen: Die heile Fläche wird mit derselben Bewegung rückwärts über den Bereich gelegt
//    (`Abbild`). Die glatte Füllung bekommt deren Höhen, gemessen entlang ihrer Normalen
//    (aufAbbildLegen in fuellung.ts); Unterschiede an der Naht werden weich ausgeglichen.

import { harmonisch, type V3 } from './fuellung.ts';
import { auslaufen, Takt, type Rechnung } from './schritte.ts';

const kreuz = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const punkt = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const laenge = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const einheit = (a: V3): V3 => {
  const l = laenge(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** 3×3-Matrix, zeilenweise */
export type M3 = number[];
export const EINS: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const mal = (A: M3, B: M3): M3 => {
  const r: M3 = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += A[i * 3 + k] * B[k * 3 + j];
  return r;
};
export const anwenden = (A: M3, x: V3): V3 => [
  A[0] * x[0] + A[1] * x[1] + A[2] * x[2],
  A[3] * x[0] + A[4] * x[1] + A[5] * x[2],
  A[6] * x[0] + A[7] * x[1] + A[8] * x[2],
];
export const transponiert = (A: M3): M3 => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
export const det = (A: M3) => A[0] * (A[4] * A[8] - A[5] * A[7]) - A[1] * (A[3] * A[8] - A[5] * A[6]) + A[2] * (A[3] * A[7] - A[4] * A[6]);

/** Drehung um die Achse `w` (Länge = Winkel im Bogenmaß) */
export function drehung(w: V3): M3 {
  const t = laenge(w);
  if (t < 1e-12) return EINS.slice();
  const [x, y, z] = [w[0] / t, w[1] / t, w[2] / t];
  const s = Math.sin(t);
  const c = 1 - Math.cos(t);
  return [1 - c * (y * y + z * z), -s * z + c * x * y, s * y + c * x * z, s * z + c * x * y, 1 - c * (x * x + z * z), -s * x + c * y * z, -s * y + c * x * z, s * x + c * y * z, 1 - c * (x * x + y * y)];
}

/** Drehung, die Richtung a auf Richtung b bringt (beide Länge 1) */
export function drehungVonNach(a: V3, b: V3): M3 {
  const k = kreuz(a, b);
  const s = laenge(k);
  const c = punkt(a, b);
  if (s < 1e-9) {
    if (c > 0) return EINS.slice();
    // entgegengesetzt: 180° um eine beliebige Senkrechte
    const h: V3 = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = einheit(kreuz(a, h));
    return drehung([u[0] * Math.PI, u[1] * Math.PI, u[2] * Math.PI]);
  }
  const w = Math.atan2(s, c);
  return drehung([(k[0] / s) * w, (k[1] / s) * w, (k[2] / s) * w]);
}

// ------------------------------------------------------------ Raster über den heilen Dreiecken

/**
 * Raster über Dreiecken: gleich große Würfel, jedes Dreieck in allen Würfeln, die sein Umriss
 * berührt. Damit lässt sich schnell finden, wo eine Gerade die Dreiecke trifft.
 */
export class DreieckRaster {
  /** 9 Zahlen je Dreieck */
  readonly tri: Float64Array;
  /** Normale (Länge 1) je Dreieck */
  readonly n: Float64Array;
  readonly anzahl: number;
  private min: V3;
  private s: number;
  private dim: [number, number, number];
  private start: Int32Array;
  private liste: Int32Array;
  private marke: Uint32Array;
  private runde = 0;

  constructor(tri: Float64Array, normalen: Float64Array, zelle?: number) {
    this.tri = tri;
    this.n = normalen;
    const n = (this.anzahl = tri.length / 9);
    const min: V3 = [Infinity, Infinity, Infinity];
    const max: V3 = [-Infinity, -Infinity, -Infinity];
    let kanten = 0;
    for (let t = 0; t < n; t++) {
      for (let e = 0; e < 3; e++)
        for (let k = 0; k < 3; k++) {
          const v = tri[t * 9 + e * 3 + k];
          if (v < min[k]) min[k] = v;
          if (v > max[k]) max[k] = v;
        }
      kanten += Math.hypot(tri[t * 9 + 3] - tri[t * 9], tri[t * 9 + 4] - tri[t * 9 + 1], tri[t * 9 + 5] - tri[t * 9 + 2]);
    }
    if (!n) for (let k = 0; k < 3; k++) (min[k] = 0), (max[k] = 0);
    const groesse = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1e-6);
    let s = zelle ?? Math.max(n ? (2 * kanten) / n : 1, groesse / 120);
    // nicht mehr als ~2 Mio. Zellen
    const zellen = () => Math.ceil((max[0] - min[0]) / s + 1) * Math.ceil((max[1] - min[1]) / s + 1) * Math.ceil((max[2] - min[2]) / s + 1);
    while (zellen() > 2e6) s *= 1.5;
    this.s = s;
    this.min = min;
    this.dim = [Math.ceil((max[0] - min[0]) / s + 1e-9) || 1, Math.ceil((max[1] - min[1]) / s + 1e-9) || 1, Math.ceil((max[2] - min[2]) / s + 1e-9) || 1];
    const [dx, dy, dz] = this.dim;
    const zahl = new Int32Array(dx * dy * dz + 1);
    const bereich = (t: number): number[] => {
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (let e = 0; e < 3; e++)
        for (let k = 0; k < 3; k++) {
          const v = tri[t * 9 + e * 3 + k];
          lo[k] = Math.min(lo[k], v);
          hi[k] = Math.max(hi[k], v);
        }
      const r: number[] = [];
      for (let k = 0; k < 3; k++) {
        r.push(Math.max(0, Math.min(this.dim[k] - 1, Math.floor((lo[k] - min[k]) / s))));
        r.push(Math.max(0, Math.min(this.dim[k] - 1, Math.floor((hi[k] - min[k]) / s))));
      }
      return r;
    };
    for (let t = 0; t < n; t++) {
      const [x0, x1, y0, y1, z0, z1] = bereich(t);
      for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) for (let k = z0; k <= z1; k++) zahl[(i * dy + j) * dz + k + 1]++;
    }
    for (let i = 1; i < zahl.length; i++) zahl[i] += zahl[i - 1];
    this.start = zahl;
    const pos = zahl.slice();
    this.liste = new Int32Array(zahl[zahl.length - 1]);
    for (let t = 0; t < n; t++) {
      const [x0, x1, y0, y1, z0, z1] = bereich(t);
      for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) for (let k = z0; k <= z1; k++) this.liste[pos[(i * dy + j) * dz + k]++] = t;
    }
    this.marke = new Uint32Array(n);
  }

  normale(t: number): V3 {
    return [this.n[t * 3], this.n[t * 3 + 1], this.n[t * 3 + 2]];
  }

  /**
   * Wo die Gerade o + t·d (d Länge 1) zwischen t = −L und t = L die Dreiecke trifft: alle t,
   * aufsteigend. Die Würfel entlang der Geraden werden der Reihe nach besucht (Amanatides und Woo).
   */
  strahl(o: V3, d: V3, L: number): number[] {
    const treffer: number[] = [];
    if (!this.anzahl) return treffer;
    const { s, min, dim, tri } = this;
    // Strecke auf den Rasterkasten kürzen
    let ta = -L;
    let tb = L;
    for (let k = 0; k < 3; k++) {
      const lo = min[k];
      const hi = min[k] + dim[k] * s;
      if (Math.abs(d[k]) < 1e-12) {
        if (o[k] < lo || o[k] > hi) return treffer;
        continue;
      }
      let t0 = (lo - o[k]) / d[k];
      let t1 = (hi - o[k]) / d[k];
      if (t0 > t1) [t0, t1] = [t1, t0];
      ta = Math.max(ta, t0);
      tb = Math.min(tb, t1);
    }
    if (ta > tb) return treffer;
    const zelleVon = (k: number, v: number) => Math.max(0, Math.min(dim[k] - 1, Math.floor((v - min[k]) / s)));
    const idx = [0, 0, 0];
    const schritt = [0, 0, 0];
    const tMax = [Infinity, Infinity, Infinity];
    const tDelta = [Infinity, Infinity, Infinity];
    for (let k = 0; k < 3; k++) {
      idx[k] = zelleVon(k, o[k] + ta * d[k]);
      if (d[k] > 1e-12) {
        schritt[k] = 1;
        tMax[k] = (min[k] + (idx[k] + 1) * s - o[k]) / d[k];
        tDelta[k] = s / d[k];
      } else if (d[k] < -1e-12) {
        schritt[k] = -1;
        tMax[k] = (min[k] + idx[k] * s - o[k]) / d[k];
        tDelta[k] = -s / d[k];
      }
    }
    if (++this.runde === 0xffffffff) {
      this.marke.fill(0);
      this.runde = 1;
    }
    const stempel = this.runde;
    const [dx, dy, dz] = dim;
    for (let sicher = 0; sicher < dx + dy + dz + 3; sicher++) {
      const z = (idx[0] * dy + idx[1]) * dz + idx[2];
      for (let q = this.start[z]; q < this.start[z + 1]; q++) {
        const t = this.liste[q];
        if (this.marke[t] === stempel) continue;
        this.marke[t] = stempel;
        // Möller und Trumbore, Gerade in beide Richtungen
        const o9 = t * 9;
        const e1x = tri[o9 + 3] - tri[o9];
        const e1y = tri[o9 + 4] - tri[o9 + 1];
        const e1z = tri[o9 + 5] - tri[o9 + 2];
        const e2x = tri[o9 + 6] - tri[o9];
        const e2y = tri[o9 + 7] - tri[o9 + 1];
        const e2z = tri[o9 + 8] - tri[o9 + 2];
        const px = d[1] * e2z - d[2] * e2y;
        const py = d[2] * e2x - d[0] * e2z;
        const pz = d[0] * e2y - d[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det;
        const sx = o[0] - tri[o9];
        const sy = o[1] - tri[o9 + 1];
        const sz = o[2] - tri[o9 + 2];
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < -1e-7 || u > 1 + 1e-7) continue;
        const qx = sy * e1z - sz * e1y;
        const qy = sz * e1x - sx * e1z;
        const qz = sx * e1y - sy * e1x;
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
        if (v < -1e-7 || u + v > 1 + 1e-7) continue;
        const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (tt >= -L && tt <= L) treffer.push(tt);
      }
      // nächster Würfel
      let a = 0;
      if (tMax[1] < tMax[a]) a = 1;
      if (tMax[2] < tMax[a]) a = 2;
      if (tMax[a] > tb) break;
      idx[a] += schritt[a];
      if (idx[a] < 0 || idx[a] >= dim[a]) break;
      tMax[a] += tDelta[a];
    }
    treffer.sort((a, b) => a - b);
    return treffer;
  }
}

// ------------------------------------------------------------ Nächster Punkt unter vielen Punkten

/**
 * k-d-Baum über Punkten mit Normale (hier: die Mitten der heilen Dreiecke). Findet den nächsten
 * Punkt auch dann schnell, wenn er weit weg liegt; das braucht das Einpassen, solange die
 * Startlage noch grob ist.
 */
export class PunktBaum {
  /** Punkte (umsortiert, 3 Zahlen je Platz) */
  readonly p: Float64Array;
  /** Normalen je Platz */
  readonly n: Float64Array;
  readonly anzahl: number;
  private achse: Uint8Array;
  // Suchzustand (spart Speicher pro Anfrage)
  private x0 = 0;
  private x1 = 0;
  private x2 = 0;
  private best = -1;
  private bd2 = Infinity;

  constructor(punkte: Float64Array, normalen: Float64Array) {
    const n = (this.anzahl = punkte.length / 3);
    const idx = new Int32Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    const achse = (this.achse = new Uint8Array(n));
    const stapel: number[] = [0, n];
    while (stapel.length) {
      const hi = stapel.pop()!;
      const lo = stapel.pop()!;
      if (hi - lo <= 1) continue;
      // längste Ausdehnung
      const mn = [Infinity, Infinity, Infinity];
      const mx = [-Infinity, -Infinity, -Infinity];
      for (let i = lo; i < hi; i++)
        for (let k = 0; k < 3; k++) {
          const v = punkte[idx[i] * 3 + k];
          if (v < mn[k]) mn[k] = v;
          if (v > mx[k]) mx[k] = v;
        }
      let a = 0;
      for (let k = 1; k < 3; k++) if (mx[k] - mn[k] > mx[a] - mn[a]) a = k;
      const m = (lo + hi) >> 1;
      // Median nach vorn holen (Quickselect)
      let l = lo;
      let r = hi - 1;
      while (r > l) {
        const piv = punkte[idx[(l + r) >> 1] * 3 + a];
        let i = l;
        let j = r;
        while (i <= j) {
          while (punkte[idx[i] * 3 + a] < piv) i++;
          while (punkte[idx[j] * 3 + a] > piv) j--;
          if (i <= j) {
            const t = idx[i];
            idx[i] = idx[j];
            idx[j] = t;
            i++;
            j--;
          }
        }
        if (m <= j) r = j;
        else if (m >= i) l = i;
        else break;
      }
      achse[m] = a;
      stapel.push(lo, m, m + 1, hi);
    }
    this.p = new Float64Array(n * 3);
    this.n = new Float64Array(n * 3);
    for (let i = 0; i < n; i++)
      for (let k = 0; k < 3; k++) {
        this.p[i * 3 + k] = punkte[idx[i] * 3 + k];
        this.n[i * 3 + k] = normalen[idx[i] * 3 + k];
      }
  }

  /** Platz des nächsten Punkts (−1, wenn keiner näher als `maxAbstand`); Abstand² in `abstand2` */
  naechster(x: V3, maxAbstand = Infinity): number {
    this.x0 = x[0];
    this.x1 = x[1];
    this.x2 = x[2];
    this.best = -1;
    this.bd2 = maxAbstand === Infinity ? Infinity : maxAbstand * maxAbstand;
    if (this.anzahl) this.suchen(0, this.anzahl);
    this.abstand2 = this.bd2;
    return this.best;
  }
  abstand2 = Infinity;

  private suchen(lo: number, hi: number) {
    const m = (lo + hi) >> 1;
    const p = this.p;
    const dx = this.x0 - p[m * 3];
    const dy = this.x1 - p[m * 3 + 1];
    const dz = this.x2 - p[m * 3 + 2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < this.bd2) {
      this.bd2 = d2;
      this.best = m;
    }
    if (hi - lo <= 1) return;
    const a = this.achse[m];
    const diff = a === 0 ? dx : a === 1 ? dy : dz;
    if (diff < 0) {
      if (m > lo) this.suchen(lo, m);
      if (m + 1 < hi && diff * diff < this.bd2) this.suchen(m + 1, hi);
    } else {
      if (m + 1 < hi) this.suchen(m + 1, hi);
      if (m > lo && diff * diff < this.bd2) this.suchen(lo, m);
    }
  }
}

// ------------------------------------------------------------ Einpassen

/** Bewegung x ↦ R·x + T (R darf spiegeln) */
export interface Bewegung {
  R: M3;
  T: V3;
}

export const bewegen = (b: Bewegung, x: V3): V3 => {
  const y = anwenden(b.R, x);
  return [y[0] + b.T[0], y[1] + b.T[1], y[2] + b.T[2]];
};

export interface Einpassung extends Bewegung {
  /** mittlere Abweichung der passenden Bandpunkte in mm */
  fehler: number;
  /** Anteil der Bandpunkte, die passen (0…1) */
  anteil: number;
  /** mittlere Abweichung aller Bandpunkte (Median) in mm */
  median: number;
  gespiegelt: boolean;
}

/** 6×6-Gleichungssystem lösen (Gauß mit Pivotsuche); null, wenn singulär */
function loesen6(A: number[], b: number[]): number[] | null {
  const n = 6;
  const M = A.slice();
  const x = b.slice();
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r * n + c]) > Math.abs(M[p * n + c])) p = r;
    if (Math.abs(M[p * n + c]) < 1e-14) return null;
    if (p !== c) {
      for (let k = 0; k < n; k++) [M[c * n + k], M[p * n + k]] = [M[p * n + k], M[c * n + k]];
      [x[c], x[p]] = [x[p], x[c]];
    }
    for (let r = c + 1; r < n; r++) {
      const f = M[r * n + c] / M[c * n + c];
      if (!f) continue;
      for (let k = c; k < n; k++) M[r * n + k] -= f * M[c * n + k];
      x[r] -= f * x[c];
    }
  }
  for (let c = n - 1; c >= 0; c--) {
    let s = x[c];
    for (let k = c + 1; k < n; k++) s -= M[c * n + k] * x[k];
    x[c] = s / M[c * n + c];
  }
  return x;
}

export interface Band {
  /** Punkte und Normalen (je 3 Zahlen) */
  p: Float64Array;
  n: Float64Array;
}

/** Nächster Punkt im Baum: Abstand (nah: senkrecht zur Fläche, sonst Luftlinie), Rest entlang der Normale */
interface Treffer {
  i: number;
  d: number;
  r: number;
}

function treffen(baum: PunktBaum, y: V3, max: number, nahe: number): Treffer | null {
  const i = baum.naechster(y, max);
  if (i < 0) return null;
  const e = Math.sqrt(baum.abstand2);
  const r = baum.n[i * 3] * (y[0] - baum.p[i * 3]) + baum.n[i * 3 + 1] * (y[1] - baum.p[i * 3 + 1]) + baum.n[i * 3 + 2] * (y[2] - baum.p[i * 3 + 2]);
  return { i, d: e <= nahe ? Math.abs(r) : e, r };
}

interface Lauf {
  b: Bewegung;
  guete: number;
  fehler: number;
  anteil: number;
  median: number;
}

/**
 * ICP Punkt-zu-Ebene von einer Startbewegung aus. Gibt die verbesserte Bewegung und die Güte
 * (gekappte mittlere quadratische Abweichung) zurück.
 */
function* icp(band: Band, baum: PunktBaum, nahe: number, start: Bewegung, drehpunkt: V3, weite: number, runden: number, auswahl: number[]): Rechnung<Lauf> {
  const takt = new Takt();
  let R = start.R.slice();
  let T: V3 = [start.T[0], start.T[1], start.T[2]];
  const kappe = Math.max(0.5, weite * 0.05);
  let grenze = weite * 0.5;
  for (let runde = 0; runde < runden; runde++) {
    if (takt.faellig()) {
      yield;
      takt.weiter();
    }
    const A = new Array(36).fill(0);
    const rhs = new Array(6).fill(0);
    const abst: number[] = [];
    const zeilen: { a: number[]; r: number; d: number }[] = [];
    for (const i of auswahl) {
      const x: V3 = [band.p[i * 3], band.p[i * 3 + 1], band.p[i * 3 + 2]];
      const y = bewegen({ R, T }, x);
      const h = treffen(baum, y, grenze, nahe);
      if (!h) continue;
      const ns: V3 = [baum.n[h.i * 3], baum.n[h.i * 3 + 1], baum.n[h.i * 3 + 2]];
      const nb = anwenden(R, [band.n[i * 3], band.n[i * 3 + 1], band.n[i * 3 + 2]]);
      if (punkt(ns, nb) < 0.5) continue;
      const d: V3 = [y[0] - drehpunkt[0], y[1] - drehpunkt[1], y[2] - drehpunkt[2]];
      const dn = kreuz(d, ns);
      zeilen.push({ a: [dn[0], dn[1], dn[2], ns[0], ns[1], ns[2]], r: h.r, d: h.d });
      abst.push(h.d);
    }
    if (zeilen.length < 12) break;
    abst.sort((u, v) => u - v);
    const med = abst[abst.length >> 1];
    const k = Math.max(0.1, 2 * med);
    for (const z of zeilen) {
      const w = z.d <= k ? 1 : k / z.d;
      for (let p = 0; p < 6; p++) {
        rhs[p] -= w * z.a[p] * z.r;
        for (let q = 0; q < 6; q++) A[p * 6 + q] += w * z.a[p] * z.a[q];
      }
    }
    // etwas Dämpfung, damit schlecht bestimmte Richtungen (z. B. Verschieben entlang einer Rinne) ruhig bleiben
    const spur = (A[0] + A[7] + A[14] + A[21] + A[28] + A[35]) / 6;
    for (let p = 0; p < 6; p++) A[p * 7] += 1e-6 * spur + 1e-9;
    const x = loesen6(A, rhs);
    if (!x) break;
    const w: V3 = [x[0], x[1], x[2]];
    const tau: V3 = [x[3], x[4], x[5]];
    const Rw = drehung(w);
    // y' = Rw (y − drehpunkt) + drehpunkt + tau
    R = mal(Rw, R);
    const Td = anwenden(Rw, [T[0] - drehpunkt[0], T[1] - drehpunkt[1], T[2] - drehpunkt[2]]);
    T = [Td[0] + drehpunkt[0] + tau[0], Td[1] + drehpunkt[1] + tau[1], Td[2] + drehpunkt[2] + tau[2]];
    grenze = Math.max(3 * k, kappe * 2, weite * 0.5 * Math.pow(0.8, runde + 1));
    if (laenge(w) < 1e-5 && laenge(tau) < 1e-4) break;
  }
  return bewerten(band, baum, nahe, { R, T }, weite, auswahl);
}

/** Güte einer Lage über die ausgewählten Bandpunkte */
function bewerten(band: Band, baum: PunktBaum, nahe: number, b: Bewegung, weite: number, auswahl: number[]): Lauf {
  const kappe = Math.max(0.5, weite * 0.05);
  const tolIn = Math.max(0.3, weite * 0.015);
  let summe = 0;
  let passend = 0;
  let fehler2 = 0;
  const alle: number[] = [];
  for (const i of auswahl) {
    const y = bewegen(b, [band.p[i * 3], band.p[i * 3 + 1], band.p[i * 3 + 2]]);
    const h = treffen(baum, y, kappe * 4, nahe);
    const d = h ? h.d : kappe * 4;
    alle.push(d);
    summe += Math.min(d, kappe) ** 2;
    if (d <= tolIn) {
      passend++;
      fehler2 += d * d;
    }
  }
  const zahl = auswahl.length;
  alle.sort((u, v) => u - v);
  return {
    b,
    guete: zahl ? summe / zahl : Infinity,
    fehler: passend ? Math.sqrt(fehler2 / passend) : Infinity,
    anteil: zahl ? passend / zahl : 0,
    median: zahl ? alle[zahl >> 1] : Infinity,
  };
}

/** Heile Fläche zum Einpassen: Raster (für Geraden) und k-d-Baum über den Dreiecksmitten */
export interface Quelle {
  raster: DreieckRaster;
  baum: PunktBaum;
  /** bis zu diesem Luftlinien-Abstand zur nächsten Dreiecksmitte zählt der Abstand senkrecht zur Fläche */
  nahe: number;
}

export function quelleVon(raster: DreieckRaster): Quelle {
  const mittenP = new Float64Array(raster.anzahl * 3);
  let kanten = 0;
  for (let t = 0; t < raster.anzahl; t++) {
    const o = t * 9;
    for (let k = 0; k < 3; k++) mittenP[t * 3 + k] = (raster.tri[o + k] + raster.tri[o + 3 + k] + raster.tri[o + 6 + k]) / 3;
    kanten += Math.hypot(raster.tri[o + 3] - raster.tri[o], raster.tri[o + 4] - raster.tri[o + 1], raster.tri[o + 5] - raster.tri[o + 2]);
  }
  return { raster, baum: new PunktBaum(mittenP, raster.n), nahe: 1.5 * (kanten / (raster.anzahl || 1)) };
}

/** Größter Abstand eines Bandpunkts von der Mitte des Bereichs */
function bandWeite(band: Band, mitte: V3): number {
  let weite = 0;
  for (let i = 0; i < band.p.length; i += 3) weite = Math.max(weite, Math.hypot(band.p[i] - mitte[0], band.p[i + 1] - mitte[1], band.p[i + 2] - mitte[2]));
  return weite;
}

/** Gleichmäßig verteilte Auswahl von höchstens `max` Bandpunkten */
function auswahlVon(zahl: number, max: number): number[] {
  const schritt = Math.max(1, zahl / max);
  const r: number[] = [];
  for (let i = 0; i < zahl; i += schritt) r.push(Math.floor(i));
  return r;
}

const ergebnis = (l: Lauf): Einpassung => ({ R: l.b.R, T: l.b.T, fehler: l.fehler, anteil: l.anteil, median: l.median, gespiegelt: det(l.b.R) < 0 });

/**
 * Bewegung suchen, die das Band (heile Umgebung des Bereichs) auf die Fläche im Raster
 * (Umgebung der angeklickten heilen Stelle) legt. `mitte`/`nZiel`: Mitte des Bereichs auf der
 * Fläche und mittlere Normale dort; `quelle`/`nQuelle`: angeklickte Stelle und mittlere Normale.
 */
export function einpassen(band: Band, raster: DreieckRaster | Quelle, mitte: V3, nZiel: V3, quelle: V3, nQuelle: V3, winkel = 12): Einpassung | null {
  return auslaufen(einpassenSchritte(band, raster, mitte, nZiel, quelle, nQuelle, winkel));
}

/** `einpassen` in Häppchen */
export function* einpassenSchritte(band: Band, raster: DreieckRaster | Quelle, mitte: V3, nZiel: V3, quelle: V3, nQuelle: V3, winkel = 12): Rechnung<Einpassung | null> {
  const zahl = band.p.length / 3;
  const q = raster instanceof DreieckRaster ? quelleVon(raster) : raster;
  if (zahl < 12 || !q.raster.anzahl) return null;
  const { baum, nahe } = q;
  const weite = bandWeite(band, mitte);
  const grob = auswahlVon(zahl, 300);
  const fein = auswahlVon(zahl, 2000);
  const nz = einheit(nZiel);
  const nq = einheit(nQuelle);
  const R0 = drehungVonNach(nz, nq);
  // Spiegelung an einer Ebene durch die Normale (zusammen mit allen Drehungen um die Normale
  // sind das alle Spiegelungen, die die Normale behalten)
  const h: V3 = Math.abs(nz[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = einheit(kreuz(nz, h));
  const F: M3 = [1 - 2 * u[0] * u[0], -2 * u[0] * u[1], -2 * u[0] * u[2], -2 * u[1] * u[0], 1 - 2 * u[1] * u[1], -2 * u[1] * u[2], -2 * u[2] * u[0], -2 * u[2] * u[1], 1 - 2 * u[2] * u[2]];
  const kandidaten: Lauf[] = [];
  const takt = new Takt();
  for (const spiegeln of [false, true]) {
    for (let k = 0; k < winkel; k++) {
      const phi = (2 * Math.PI * k) / winkel;
      const R = mal(mal(drehung([nq[0] * phi, nq[1] * phi, nq[2] * phi]), R0), spiegeln ? F : EINS);
      const Rm = anwenden(R, mitte);
      const T: V3 = [quelle[0] - Rm[0], quelle[1] - Rm[1], quelle[2] - Rm[2]];
      kandidaten.push(yield* icp(band, baum, nahe, { R, T }, quelle, weite, 15, grob));
      if (takt.faellig()) {
        yield;
        takt.weiter();
      }
    }
  }
  kandidaten.sort((x, y) => x.guete - y.guete);
  // die besten drei genauer
  let best: Lauf | null = null;
  for (const k of kandidaten.slice(0, 3)) {
    yield;
    const r = yield* icp(band, baum, nahe, k.b, quelle, weite, 40, fein);
    if (!best || r.guete < best.guete) best = r;
  }
  return best ? ergebnis(best) : null;
}

/**
 * Von einer gegebenen Lage aus nur fein nachrücken (Drehung und Spiegelung bleiben ungefähr,
 * wie sie sind): für den Stempel, wenn die Lage schon gefunden ist und nur die Stelle wechselt.
 */
export function nachruecken(band: Band, q: Quelle, mitte: V3, start: Bewegung, drehpunkt: V3, runden = 30): Einpassung | null {
  const zahl = band.p.length / 3;
  if (zahl < 12 || !q.raster.anzahl) return null;
  const weite = bandWeite(band, mitte);
  return ergebnis(auslaufen(icp(band, q.baum, q.nahe, start, drehpunkt, weite, runden, auswahlVon(zahl, 2000))));
}

/** Güte einer festen Lage (ohne Nachrücken), z. B. nach dem Feinschieben mit den Pfeiltasten */
export function lageBewerten(band: Band, q: Quelle, mitte: V3, b: Bewegung): Einpassung {
  const zahl = band.p.length / 3;
  return ergebnis(bewerten(band, q.baum, q.nahe, b, bandWeite(band, mitte), auswahlVon(zahl, 2000)));
}

// ------------------------------------------------------------ Naht ausrichten

export interface Naht {
  /** Versatz je Punkt der Füllung (Rand zuerst, 3 Zahlen je Punkt), an dem die heile Fläche abgetastet wird */
  versatz: Float64Array;
  /** mittlere Abweichung im Streifen an der Naht vorher und nachher (mm) */
  vorher: number;
  nachher: number;
  /** größte Verschiebung am Rand (mm) */
  max: number;
}

export interface NahtEinstellung {
  /** so breit ist der Streifen draußen am Rand, der verglichen wird (mm) */
  streifen: number;
  /** so weit darf die heile Stelle am Rand höchstens verschoben werden (mm) */
  weg: number;
  /** Abweichungen darüber zählen nicht mehr (mm) */
  kappe: number;
}

/**
 * Naht ausrichten: Entlang des Rands wird verglichen, wie gut die übertragene heile Fläche auf die
 * echte Fläche draußen passt (wie bei zwei Tapetenbahnen). Für jede Stelle am Rand wird die
 * Verschiebung entlang der Fläche gesucht, bei der Falte auf Falte trifft. Benachbarte Stellen
 * dürfen sich nur wenig unterscheiden (kürzester Weg über alle Stellen, rundherum geschlossen,
 * erst grob, dann fein). Nach innen läuft die Verschiebung weich aus (harmonisch). Ergebnis: je
 * Punkt der Füllung ein Versatz, an dem die heile Fläche abgetastet wird.
 */
export function nahtAusrichten(rand: V3[], nb: number[][], band: Band, q: Quelle, b: Bewegung, e: NahtEinstellung): Naht {
  const m = rand.length;
  const n = nb.length;
  const versatz = new Float64Array(n * 3);
  const leer: Naht = { versatz, vorher: 0, nachher: 0, max: 0 };
  if (m < 6 || !q.raster.anzahl) return leer;
  const N = Math.min(m, 96);
  const proben: number[] = [];
  for (let j = 0; j < N; j++) proben.push(Math.floor((j * m) / N));
  // Streifen: jeder Bandpunkt gehört zur nächsten Probe am Rand (wenn er nah genug ist)
  const B = band.p.length / 3;
  const fensterAlle: number[][] = proben.map(() => []);
  const s2 = e.streifen * e.streifen;
  for (let i = 0; i < B; i++) {
    const x = band.p[i * 3];
    const y = band.p[i * 3 + 1];
    const z = band.p[i * 3 + 2];
    let best = -1;
    let bd = s2;
    for (let j = 0; j < N; j++) {
      const r = rand[proben[j]];
      const d = (x - r[0]) ** 2 + (y - r[1]) ** 2 + (z - r[2]) ** 2;
      if (d < bd) {
        bd = d;
        best = j;
      }
    }
    if (best >= 0) fensterAlle[best].push(i);
  }
  const fenster = fensterAlle.map((w) => (w.length <= 12 ? w : auswahlVon(w.length, 12).map((k) => w[k])));
  // Rahmen je Probe: Grundnormale, entlang des Rands, quer dazu in der Grundfläche. Die Normale
  // wird über einen weiten Umkreis gemittelt, damit Falten sie nicht kippen: verschoben wird in
  // der Grundfläche (so wie die Höhen beim Übertragen gemessen werden), nicht schräg die Falte hinauf.
  const spanne = Math.max(1, Math.round(m / N / 2));
  let weiteRand = 0;
  {
    const c: V3 = [0, 0, 0];
    for (const r of rand) for (let k = 0; k < 3; k++) c[k] += r[k] / m;
    for (const r of rand) weiteRand = Math.max(weiteRand, Math.hypot(r[0] - c[0], r[1] - c[1], r[2] - c[2]));
  }
  const umkreis = Math.max(3 * e.streifen, 0.5 * weiteRand);
  const u2 = umkreis * umkreis;
  const tau: V3[] = [];
  const nu: V3[] = [];
  for (let j = 0; j < N; j++) {
    const p = proben[j];
    const r = rand[p];
    let nn: V3 = [0, 0, 0];
    for (let i = 0; i < B; i++) {
      const d = (band.p[i * 3] - r[0]) ** 2 + (band.p[i * 3 + 1] - r[1]) ** 2 + (band.p[i * 3 + 2] - r[2]) ** 2;
      if (d < u2) for (let k = 0; k < 3; k++) nn[k] += band.n[i * 3 + k];
    }
    const a = rand[(p - spanne + m) % m];
    const c = rand[(p + spanne) % m];
    let t: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    if (laenge(nn) < 1e-9) {
      // ohne Streifen: irgendeine Senkrechte zur Randrichtung
      const h: V3 = Math.abs(t[0]) < 0.9 * laenge(t) ? [1, 0, 0] : [0, 1, 0];
      nn = kreuz(t, h);
    }
    nn = einheit(nn);
    const tn = punkt(t, nn);
    t = einheit([t[0] - tn * nn[0], t[1] - tn * nn[1], t[2] - tn * nn[2]]);
    tau.push(t);
    nu.push(einheit(kreuz(nn, t)));
  }
  const kappe2 = e.kappe * e.kappe;
  /** zuletzt von `kosten` gezählt: Anteil der Streifenpunkte, die die heile Fläche treffen */
  let getroffen = 0;
  const kosten = (j: number, a: number, c: number): number => {
    const W = fenster[j];
    getroffen = 0;
    if (!W.length) return 0;
    let s = 0;
    let gut = 0;
    for (const i of W) {
      const y: V3 = [
        band.p[i * 3] + a * tau[j][0] + c * nu[j][0],
        band.p[i * 3 + 1] + a * tau[j][1] + c * nu[j][1],
        band.p[i * 3 + 2] + a * tau[j][2] + c * nu[j][2],
      ];
      const h = treffen(q.baum, bewegen(b, y), e.kappe * 3, q.nahe);
      let d = h ? h.d : e.kappe;
      if (h) {
        const nb2 = anwenden(b.R, [band.n[i * 3], band.n[i * 3 + 1], band.n[i * 3 + 2]]);
        if (q.baum.n[h.i * 3] * nb2[0] + q.baum.n[h.i * 3 + 1] * nb2[1] + q.baum.n[h.i * 3 + 2] * nb2[2] < 0.3) d = e.kappe;
      }
      if (d < e.kappe) gut++;
      s += Math.min(d * d, kappe2);
    }
    getroffen = gut / W.length;
    return s / W.length;
  };
  /**
   * Kürzester Weg rundherum: je Probe eine Verschiebung aus dem Gitter `zu(j, k)`; Kosten =
   * Abweichung + kleine Strafe für große Verschiebungen + Strafe für Sprünge zur Nachbarprobe.
   * Der geschlossene Rand wird zweimal durchlaufen, genommen wird die Mitte.
   */
  const weg = (G: number, zu: (j: number, k: number) => [number, number], sprung: number): [number, number][] => {
    const M = G * G;
    const daten = new Float64Array(N * M);
    for (let j = 0; j < N; j++)
      for (let k = 0; k < M; k++) {
        const [a, c] = zu(j, k);
        daten[j * M + k] = kosten(j, a, c) + (0.1 * kappe2 * (a * a + c * c)) / (e.weg * e.weg);
      }
    const L = 2 * N;
    const D = new Float64Array(L * M);
    const zurueck = new Int32Array(L * M);
    for (let k = 0; k < M; k++) D[k] = daten[k];
    const glatt = (0.05 * kappe2) / (sprung * sprung);
    const r = G > 7 ? 1 : 3;
    for (let t = 1; t < L; t++) {
      const j = t % N;
      const jv = (t - 1) % N;
      for (let k = 0; k < M; k++) {
        const ka = Math.floor(k / G);
        const kc = k % G;
        const [a, c] = zu(j, k);
        let best = Infinity;
        let bk = k;
        for (let da = -r; da <= r; da++)
          for (let dc = -r; dc <= r; dc++) {
            const ia = ka + da;
            const ic = kc + dc;
            if (ia < 0 || ia >= G || ic < 0 || ic >= G) continue;
            const kv = ia * G + ic;
            const [av, cv] = zu(jv, kv);
            const w = D[(t - 1) * M + kv] + glatt * ((a - av) ** 2 + (c - cv) ** 2);
            if (w < best) {
              best = w;
              bk = kv;
            }
          }
        D[t * M + k] = best + daten[j * M + k];
        zurueck[t * M + k] = bk;
      }
    }
    let k = 0;
    for (let s = 1; s < M; s++) if (D[(L - 1) * M + s] < D[(L - 1) * M + k]) k = s;
    const wahl = new Int32Array(L);
    for (let t = L - 1; t >= 0; t--) {
      wahl[t] = k;
      k = zurueck[t * M + k];
    }
    const r2: [number, number][] = new Array(N);
    const anfang = N >> 1;
    for (let t = anfang; t < anfang + N; t++) r2[t % N] = zu(t % N, wahl[t]);
    return r2;
  };
  // grob: ±4 Schritte, dann fein um die grobe Wahl
  const s1 = e.weg / 4;
  const grob = weg(9, (_j, k) => [(Math.floor(k / 9) - 4) * s1, ((k % 9) - 4) * s1], s1);
  const s2b = s1 / 3;
  const fein = weg(7, (j, k) => [grob[j][0] + (Math.floor(k / 7) - 3) * s2b, grob[j][1] + ((k % 7) - 3) * s2b], s2b);
  // Nur Stellen, an denen die Naht deutlich besser wird und der Streifen die heile Fläche
  // überwiegend trifft, werden verschoben. Wo draußen etwas ganz anderes liegt (z. B. eine Kante,
  // die bei der heilen Stelle woanders verläuft), bleibt es beim Übertragen ohne Verschiebung.
  const wahl: [number, number][] = [];
  for (let j = 0; j < N; j++) {
    const k0 = kosten(j, 0, 0);
    const k1 = kosten(j, fein[j][0], fein[j][1]);
    const traut = fenster[j].length > 0 && getroffen >= 0.6 && k1 < 0.7 * k0;
    wahl.push(traut ? fein[j] : [0, 0]);
  }
  // entlang des Rands glätten (keine Sprünge zwischen verschobenen und festen Stellen)
  for (let runde = 0; runde < 3; runde++) {
    const alt = wahl.map((w) => [w[0], w[1]] as [number, number]);
    for (let j = 0; j < N; j++) {
      const a = alt[(j + N - 1) % N];
      const c = alt[(j + 1) % N];
      wahl[j] = [0.25 * a[0] + 0.5 * alt[j][0] + 0.25 * c[0], 0.25 * a[1] + 0.5 * alt[j][1] + 0.25 * c[1]];
    }
  }
  // Abweichung vorher/nachher (nur Proben mit Streifen)
  let vorher = 0;
  let nachher = 0;
  let zahl = 0;
  for (let j = 0; j < N; j++) {
    if (!fenster[j].length) continue;
    vorher += kosten(j, 0, 0);
    nachher += kosten(j, wahl[j][0], wahl[j][1]);
    zahl++;
  }
  // Versatz am Rand: zwischen den Proben linear
  let max = 0;
  const am = (j: number): V3 => {
    const [a, c] = wahl[j];
    return [a * tau[j][0] + c * nu[j][0], a * tau[j][1] + c * nu[j][1], a * tau[j][2] + c * nu[j][2]];
  };
  for (let j = 0; j < N; j++) {
    const p0 = proben[j];
    const p1 = j + 1 < N ? proben[j + 1] : proben[0] + m;
    const v0 = am(j);
    const v1 = am((j + 1) % N);
    for (let p = p0; p < p1; p++) {
      const w = (p - p0) / (p1 - p0);
      const i = p % m;
      for (let k = 0; k < 3; k++) versatz[i * 3 + k] = (1 - w) * v0[k] + w * v1[k];
      max = Math.max(max, Math.hypot(versatz[i * 3], versatz[i * 3 + 1], versatz[i * 3 + 2]));
    }
  }
  // nach innen weich auslaufen
  harmonisch(nb, m, versatz, 3, 2000, 1e-8);
  return { versatz, vorher: zahl ? Math.sqrt(vorher / zahl) : 0, nachher: zahl ? Math.sqrt(nachher / zahl) : 0, max };
}

/** Die heile Fläche, rückwärts über den Bereich gelegt */
export interface Abbild {
  /** Wie weit entlang der Richtung n (Länge 1) von x aus die heile Fläche liegt: alle Treffer bis ±L */
  hoehen(x: V3, n: V3, L: number): number[];
}

export function abbildVon(raster: DreieckRaster, b: Bewegung): Abbild {
  return {
    hoehen(x: V3, n: V3, L: number) {
      return raster.strahl(bewegen(b, x), anwenden(b.R, n), L);
    },
  };
}
