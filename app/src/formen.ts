// Formen: die Oberfläche eines Teils mit dem Pinsel verformen, ganz ohne KI.
//
// - Ziehen: hebt die Fläche unter dem Pinsel an, mit Umschalt drückt es sie ein. So lassen
//   sich auch Dellen auffüllen.
// - Greifen: packt die Fläche unter dem Pinsel und zieht sie weich mit der Maus mit.
// - Glätten: gleicht Unebenheiten aus (Scan-Rauschen, Kanten nach dem Ziehen).
//
// Gerechnet wird in der Oberfläche, damit jeder Tupfer sofort zu sehen ist. Der Rechenkern
// bekommt das fertige Netz, bevor er selbst rechnet oder speichert (siehe formKodieren).
//
// Damit beim Ziehen keine langen Spitzen entstehen, wird jede Kante im Pinselbereich, die
// länger als ein Viertel des Pinselradius ist, halbiert: Das Netz wird dort feiner, je
// kleiner der Pinsel, desto feiner. Die neuen Dreiecke erben Filament, Scanfarbe und die
// feine Bemalung ihres Elterndreiecks. Das Netz bleibt dabei geschlossen (an der halbierten
// Kante werden immer beide Nachbardreiecke geteilt).
//
// Der Pinsel wirkt nur auf die zusammenhängende Fläche um den Trefferpunkt, nicht auf
// Stellen, die zufällig mit in der Kugel liegen (das andere Bein, die Rückseite einer Wand
// erst über den Rand).

import { blatt, blattBei, hauptfilament, kinderEcken, schreiben, zusammenfassen, type Ecke, type Knoten } from './baum.ts';
import type { TeilBemalung } from './bemalung.ts';
import { ebeneFlaechen } from './fang.ts';
import { auslaufen, type Rechnung } from './schritte.ts';
import {
  aufAbbildLegen,
  aufKoerperLegen,
  aufQuerschnitt,
  auszugsRichtung,
  lochFuellenSchritte,
  mischen,
  rundkoerperSuchen,
  type Fuellart,
  type Lochfuellung,
  type Querschnitt,
  type Rundkoerper,
} from './fuellung.ts';
import {
  DreieckRaster,
  abbildVon,
  anwenden,
  bewegen,
  drehung,
  drehungVonNach,
  einpassenSchritte,
  lageBewerten,
  mal,
  nachruecken,
  nahtAusrichten,
  quelleVon,
  type Band,
  type Bewegung,
  type Einpassung,
  type Quelle,
} from './gegenstueck.ts';

export type Formart = 'ziehen' | 'greifen' | 'gummi' | 'glaetten';

/** Kanten mit mehr als diesem Knick bleiben in der Anzeige hart, flachere werden weich schattiert */
export const KNICKWINKEL = (40 * Math.PI) / 180;
const KNICK_COS = Math.cos(KNICKWINKEL);

/** Kürzeste Kante, die beim Verfeinern noch halbiert wird (mm) */
export const KANTE_MIN = 0.15;
/** Mehr Dreiecke entstehen je Teil nicht durchs Verfeinern */
export const MAX_DREIECKE = 3_000_000;
/** Feinheit beim Verfeinern: Kanten bis Pinselradius / FEINHEIT */
/** Ausbessern: Punkte, an denen die Dreiecke zusammen weniger Winkel haben, sind Zacken (Grad) */
export const ZACKEN_WINKEL = 100;
export const FEINHEIT = 4;

/** Netz ohne Lage: was sich nur durchs Verfeinern ändert */
export interface Topologie {
  indizes: Uint32Array;
  filament: Uint8Array;
  scanfarben: Uint8Array | null;
  baeume: Map<number, Knoten>;
  /** markierter Bereich (1 je Dreieck darin) */
  maske: Uint8Array;
}

/** Stand eines Teils für Rückgängig. `topo` nur, wenn der Schritt Dreiecke dazugemacht hat. */
export interface Formstand {
  positionen: Float32Array;
  topo: Topologie | null;
  /** Nur der Bereich hat sich geändert (sonst steckt er in `topo`) */
  maske?: Uint8Array | null;
}

/** Was ein Tupfer geändert hat */
export interface Aenderung {
  /** Dreiecke, deren Anzeige neu muss (Lage, Schattierung, neue Dreiecke) */
  dreiecke: Set<number>;
  /** Es sind Dreiecke dazugekommen */
  topologie: boolean;
}

/** Biegen: die Punkte im Ruhe-Kasten (vorher verfeinert) und ihre Lage darin */
export interface Verbiegung {
  /** Ruhe-Kasten (achsenparallel): Ecke unten links vorne und Kantenlängen */
  min: V3;
  groesse: V3;
  /** Punkte des Netzes im Kasten */
  punkte: number[];
  /** Lage (u, v, w) ∈ [0, 1]³ je Punkt */
  lage: number[];
  /** Punkt → Stelle in `punkte` */
  stelle: Map<number, number>;
  /** So fein wird vorher verfeinert; gedehnte Kanten über dem 1,5-Fachen werden geteilt */
  lmax: number;
  /** Dreiecke an den Punkten (bewegen sich) und dazu ein Ring außen herum (Schattierung) */
  dreiecke: number[];
  anzeige: number[];
}

/** Was „Greifen“ gepackt hat */
export interface Griff {
  punkte: number[];
  gewicht: number[];
  /** Lage beim Zupacken (x, y, z je Punkt) */
  start: number[];
  /** zuletzt angewandte Verschiebung */
  delta: [number, number, number];
  /** Kantenlänge beim Nachverfeinern (sonst Radius / FEINHEIT) */
  lmax?: number;
}

/** Heben/Senken eines Bereichs: jeder Punkt wandert entlang seiner Richtung */
export interface Hub {
  punkte: number[];
  gewicht: number[];
  /** Richtung je Punkt (x, y, z, Länge 1) */
  richtung: number[];
  /** Lage bei Höhe 0 */
  start: number[];
  /** Stelle je Punkt in den Listen */
  stelle: Map<number, number>;
  /** gedehnte Kanten über dieser Länge werden halbiert (Infinity = nie) */
  lmax: number;
  h: number;
}

export type V3 = readonly [number, number, number];

type P3 = [number, number, number];

const punkt3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const einheit3 = (a: V3): P3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Ergebnis von „Neu füllen“: die neuen Punkte und ihre Lage je Art */
export interface NeuFuellung {
  punkte: number[];
  glatt: Float64Array;
  flach: Float64Array;
  kanten: Float64Array;
  /** Warum „Kanten fortsetzen“ hier nicht geht (null = geht) */
  kantenFehler: string | null;
  /** Rundung der Kanten in mm (0 = scharf); bei verschiedenen Kanten die kleinste und größte */
  radius: number;
  radiusMin: number;
  /** Zahl der verlängerten Flächen */
  flaechen: number;
  /** „Kanten fortsetzen“ verlängert ebene Flächen (mit Rundungen) oder einen gleichbleibenden Querschnitt */
  kantenArt: 'ebenen' | 'querschnitt' | null;
  /** neue Dreiecke */
  dreiecke: number;
  /** Änderung durch das Einsetzen (fürs Anzeigen) */
  a: Aenderung;
  /** Je Loch die Füllung und ihr Rand (für „Heile Stelle übertragen“, das erst nach einem Klick rechnet) */
  loecher: { f: Lochfuellung; rand: [number, number, number][] }[];
  /** Lage der neuen Punkte, wenn eine heile Stelle übertragen wurde (sonst null) */
  gegenstueck: Float64Array | null;
  /** Lage der neuen Punkte Schicht für Schicht zwischen den heilen Schichten (sonst null), siehe schichtautomatik.ts */
  schichten: Float64Array | null;
  /**
   * Wie gut die heile Stelle passt: Abweichung rundum (Median, mm), Anteil passender Punkte,
   * gespiegelt? Naht: Abweichung im Streifen am Rand vor und nach dem Ausrichten, größte Verschiebung (mm)
   */
  gegenstueckInfo: { fehler: number; anteil: number; gespiegelt: boolean; naht: { vorher: number; nachher: number; max: number } } | null;
  /** Rechenstand von „Heile Stelle übertragen“ (Band, Quelle, aktuelle Lage); null bis zum ersten Klick */
  gegenstueckDaten: GegenstueckDaten | null;
}

/** Was „Heile Stelle übertragen“ zwischen den Klicks behält */
export interface GegenstueckDaten {
  /** Mitte des Bereichs auf der Fläche und mittlere Normale dort */
  mitte: P3;
  nZiel: P3;
  /** größter Abstand eines Bandpunkts von der Mitte; Breite des Bands (mm) */
  weite: number;
  breite: number;
  /** heile Fläche rund um den Bereich */
  band: Band;
  ring: Set<number>;
  /** je Loch und Randpunkt die Normale der Fläche (für den Umriss am Mauszeiger) */
  randN: P3[][];
  /** heile Fläche um die gewählte Stelle (Raster und Suchbaum) und ihre Mitte */
  quelle: Quelle | null;
  quellMitte: P3 | null;
  /** aktuelle Lage: Punkt im Bereich ↦ Punkt auf der heilen Stelle */
  lage: Bewegung | null;
}

/**
 * Ebene, die am besten durch gewichtete Punkte [x, y, z, w] passt: [Normale, Punkt darauf].
 * null, wenn die Punkte fast auf einer Linie liegen.
 */
export function ebeneDurch(punkte: [number, number, number, number][]): [[number, number, number], [number, number, number]] | null {
  let w = 0;
  const c: [number, number, number] = [0, 0, 0];
  for (const [x, y, z, g] of punkte) {
    c[0] += x * g;
    c[1] += y * g;
    c[2] += z * g;
    w += g;
  }
  if (!(w > 0)) return null;
  for (let k = 0; k < 3; k++) c[k] /= w;
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const [x, y, z, g] of punkte) {
    const d = [x - c[0], y - c[1], z - c[2]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i * 3 + j] += d[i] * d[j] * g;
  }
  const { werte, vektoren } = eigen3(m);
  // Werte aufsteigend: kleinster = Normale; der mittlere muss deutlich über 0 liegen
  if (!(werte[1] > 1e-9 * Math.max(1, werte[2])) || werte[1] < werte[2] * 1e-4) return null;
  return [[vektoren[0][0], vektoren[0][1], vektoren[0][2]], c];
}

/** Eigenwerte (aufsteigend) und -vektoren einer symmetrischen 3×3-Matrix (Jacobi) */
export function eigen3(m0: number[]): { werte: number[]; vektoren: number[][] } {
  const a = m0.slice();
  const v = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let runde = 0; runde < 50; runde++) {
    let p = 0,
      q = 1,
      groesste = Math.abs(a[1]);
    for (const [i, j] of [
      [0, 2],
      [1, 2],
    ]) {
      if (Math.abs(a[i * 3 + j]) > groesste) {
        groesste = Math.abs(a[i * 3 + j]);
        p = i;
        q = j;
      }
    }
    if (groesste < 1e-15 * (Math.abs(a[0]) + Math.abs(a[4]) + Math.abs(a[8]) + 1e-300)) break;
    const theta = (a[q * 3 + q] - a[p * 3 + p]) / (2 * a[p * 3 + q]);
    const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
    const cos = 1 / Math.sqrt(t * t + 1);
    const sin = t * cos;
    for (let k = 0; k < 3; k++) {
      const akp = a[k * 3 + p],
        akq = a[k * 3 + q];
      a[k * 3 + p] = cos * akp - sin * akq;
      a[k * 3 + q] = sin * akp + cos * akq;
    }
    for (let k = 0; k < 3; k++) {
      const apk = a[p * 3 + k],
        aqk = a[q * 3 + k];
      a[p * 3 + k] = cos * apk - sin * aqk;
      a[q * 3 + k] = sin * apk + cos * aqk;
    }
    for (let k = 0; k < 3; k++) {
      const vkp = v[k * 3 + p],
        vkq = v[k * 3 + q];
      v[k * 3 + p] = cos * vkp - sin * vkq;
      v[k * 3 + q] = sin * vkp + cos * vkq;
    }
  }
  const paare = [0, 1, 2].map((i) => ({ wert: a[i * 3 + i], vektor: [v[i], v[3 + i], v[6 + i]] }));
  paare.sort((x, y) => x.wert - y.wert);
  return { werte: paare.map((x) => x.wert), vektoren: paare.map((x) => x.vektor) };
}

/** Eckige Spitze: so tief (in Radien) greift sie entlang des Blicks vor und hinter die Mitte */
export const ECKIG_TIEFE = 1.5;

/** Weicher Abfall zum Rand des Pinsels (1 in der Mitte, 0 am Rand) */
export function abfall(t: number): number {
  if (t >= 1) return 0;
  const u = 1 - t * t;
  return u * u;
}

/** Gummi: ganz weicher Auslauf (in der Mitte und am Rand ohne Knick) */
export function gummiAbfall(t: number): number {
  if (t <= 0) return 1;
  if (t >= 1) return 0;
  return 1 - t * t * t * (t * (6 * t - 15) + 10);
}

const platz = (n: number) => Math.ceil(n * 1.5) + 1024;

/** Ecken eines Dreiecks in der Reihenfolge, auf die sich ein Bemalungsbaum bezieht */
function baumEcken(idx: Uint32Array, d: number, gespiegelt: boolean): [number, number, number] {
  const o = d * 3;
  return gespiegelt ? [idx[o], idx[o + 2], idx[o + 1]] : [idx[o], idx[o + 1], idx[o + 2]];
}

function tiefe(k: Knoten): number {
  if (!k.k) return 0;
  let t = 0;
  for (const c of k.k) t = Math.max(t, tiefe(c));
  return t + 1;
}

/** Proben zum Abtasten eines Teildreiecks (Ecken etwas nach innen, Seitenmitten, Mitte) */
const PROBEN: Ecke[] = [
  [0.8, 0.1, 0.1],
  [0.1, 0.8, 0.1],
  [0.1, 0.1, 0.8],
  [0.45, 0.45, 0.1],
  [0.1, 0.45, 0.45],
  [0.45, 0.1, 0.45],
  [1 / 3, 1 / 3, 1 / 3],
];

/**
 * Bemalung für ein Teildreieck: `ecken` sind die Ecken des Teildreiecks in
 * Schwerpunktkoordinaten des Elterndreiecks (in Baum-Reihenfolge). Gleichfarbige Stellen
 * werden ein Blatt, sonst wird bis `maxTiefe` geviertelt.
 */
export function neuAbtasten(k: Knoten, ecken: [Ecke, Ecke, Ecke], maxTiefe: number, t = 0): Knoten {
  const farbe = (p: Ecke) => {
    const [a, b, c] = ecken;
    const q = [0, 1, 2].map((i) => a[i] * p[0] + b[i] * p[1] + c[i] * p[2]);
    return blattBei(k, q).f;
  };
  const f0 = farbe(PROBEN[6]);
  let gleich = true;
  for (const p of PROBEN) {
    if (farbe(p) !== f0) {
      gleich = false;
      break;
    }
  }
  if (gleich || t >= maxTiefe) return blatt(f0);
  const kinder = kinderEcken(3, 0, ecken[0], ecken[1], ecken[2]);
  return zusammenfassen({ f: 0, s: 3, b: 0, k: kinder.map((e) => neuAbtasten(k, e, maxTiefe, t + 1)) });
}

/** Schwerpunktkoordinaten des Punkts q (auf die Ebene von A, B, C gelegt, in das Dreieck geklemmt) */
export function schwerpunktIn(p: Float32Array, A: number, B: number, C: number, q: V3): [number, number, number] {
  const ax = p[A * 3],
    ay = p[A * 3 + 1],
    az = p[A * 3 + 2];
  const v0 = [p[B * 3] - ax, p[B * 3 + 1] - ay, p[B * 3 + 2] - az];
  const v1 = [p[C * 3] - ax, p[C * 3 + 1] - ay, p[C * 3 + 2] - az];
  const v2 = [q[0] - ax, q[1] - ay, q[2] - az];
  const dot = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const d00 = dot(v0, v0),
    d01 = dot(v0, v1),
    d11 = dot(v1, v1),
    d20 = dot(v2, v0),
    d21 = dot(v2, v1);
  const nenner = d00 * d11 - d01 * d01;
  if (Math.abs(nenner) < 1e-20) return [1 / 3, 1 / 3, 1 / 3];
  let v = (d11 * d20 - d01 * d21) / nenner;
  let w = (d00 * d21 - d01 * d20) / nenner;
  let u = 1 - v - w;
  // ins Dreieck klemmen und wieder auf Summe 1
  const e = 1e-4;
  u = Math.max(e, u);
  v = Math.max(e, v);
  w = Math.max(e, w);
  const s = u + v + w;
  return [u / s, v / s, w / s];
}

/** Kleiner Vorrangschlange (Min-Heap) für kürzeste Wege */
/** Querschnitt als Linienzug in der Ebene, mit Weglänge λ je Punkt */
interface Profil {
  q: [number, number][];
  lam: number[];
}

/** Laufrichtung des Profils bei λ = 0 */
function profilRichtung(p: Profil): [number, number] {
  let i = p.lam.findIndex((l) => l >= 0);
  if (i < 0) i = p.lam.length - 1;
  const a = p.q[Math.max(0, i - 1)];
  const b = p.q[Math.min(p.q.length - 1, i + 1)];
  return [b[0] - a[0], b[1] - a[1]];
}

/** Profil andersherum ablaufen (λ = 0 bleibt am selben Punkt) */
function profilUmdrehen(p: Profil) {
  p.q.reverse();
  p.lam = p.lam.reverse().map((l) => -l);
}

/** Punkt auf dem Profil bei Weglänge λ (am Ende festgehalten) */
function profilPunkt(p: Profil, lam: number): [number, number] {
  const { q, lam: L } = p;
  if (lam <= L[0]) return q[0];
  if (lam >= L[L.length - 1]) return q[q.length - 1];
  let lo = 0;
  let hi = L.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (L[m] <= lam) lo = m;
    else hi = m;
  }
  const f = L[hi] > L[lo] ? (lam - L[lo]) / (L[hi] - L[lo]) : 0;
  return [q[lo][0] + f * (q[hi][0] - q[lo][0]), q[lo][1] + f * (q[hi][1] - q[lo][1])];
}

/** Weglänge λ des Profilpunkts, der am nächsten an x liegt */
function profilNaechster(p: Profil, x: [number, number]): number {
  const { q, lam } = p;
  let best = Infinity;
  let r = 0;
  const [x0, x1] = x;
  for (let i = 0; i + 1 < q.length; i++) {
    const a = q[i];
    const b = q[i + 1];
    const ax = x0 - a[0];
    const ay = x1 - a[1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const ll = dx * dx + dy * dy;
    let f = ll > 0 ? (ax * dx + ay * dy) / ll : 0;
    if (f < 0) f = 0;
    else if (f > 1) f = 1;
    const ex = ax - f * dx;
    const ey = ay - f * dy;
    const d = ex * ex + ey * ey;
    if (d < best) {
      best = d;
      r = lam[i] + f * (lam[i + 1] - lam[i]);
    }
  }
  return r;
}

export class Haufen {
  private schluessel: number[] = [];
  private wert: number[] = [];

  get laenge() {
    return this.schluessel.length;
  }

  rein(s: number, w: number) {
    const k = this.schluessel;
    const v = this.wert;
    let i = k.length;
    k.push(s);
    v.push(w);
    while (i > 0) {
      const e = (i - 1) >> 1;
      if (v[e] <= w) break;
      k[i] = k[e];
      v[i] = v[e];
      i = e;
    }
    k[i] = s;
    v[i] = w;
  }

  raus(): [number, number] {
    const k = this.schluessel;
    const v = this.wert;
    const top: [number, number] = [k[0], v[0]];
    const ls = k.pop()!;
    const lw = v.pop()!;
    if (k.length) {
      let i = 0;
      const n = k.length;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && v[c + 1] < v[c]) c++;
        if (v[c] >= lw) break;
        k[i] = k[c];
        v[i] = v[c];
        i = c;
      }
      k[i] = ls;
      v[i] = lw;
    }
    return top;
  }
}

/**
 * Innenwinkel des Dreiecks d an seinen drei Ecken (u, v = Kanten ab Ecke 0, l = Länge von u × v). Nach
 * ihnen werden Normalen gemittelt: nach der Fläche gewichtet kippen sie, wo große neben kleinen
 * Dreiecken liegen (Naht einer Reparatur), und das sieht man als Schattenfleck.
 */
export function eckwinkel(fw: Float32Array, d: number, ux: number, uy: number, uz: number, vx: number, vy: number, vz: number, l: number) {
  const uv = ux * vx + uy * vy + uz * vz;
  fw[d * 3] = Math.atan2(l, uv);
  fw[d * 3 + 1] = Math.atan2(l, ux * ux + uy * uy + uz * uz - uv);
  fw[d * 3 + 2] = Math.atan2(l, vx * vx + vy * vy + vz * vz - uv);
}

export class Formung {
  pos: Float32Array;
  idx: Uint32Array;
  fil: Uint8Array;
  scan: Uint8Array | null;
  /** Flächennormale je Dreieck */
  fn: Float32Array;
  /** Fläche je Dreieck (mm²) */
  fa: Float32Array;
  /** Innenwinkel je Ecke (Gewicht beim Mitteln der Normalen) */
  fw: Float32Array;
  nP: number;
  nD: number;
  /** Dreiecke je Punkt */
  stern: number[][] = [];
  /** Markierter Bereich: 1 je Dreieck darin (Werkzeug „Bereich“) */
  maske: Uint8Array;
  /** Pinsel wirken nur im Bereich */
  nurMaske = false;
  /**
   * Eckige Spitze: Richtungen rechts, oben, Blick (Länge 1). Dann greift der Pinsel in einem
   * Quadrat (auf dem Bildschirm) statt in einer Kugel, der Abfall geht zum Rand des Quadrats.
   * null = rund.
   */
  eckig: [V3, V3, V3] | null = null;
  /** Zählt Pufferwechsel: dann muss die Anzeige neu verbinden */
  puffer = 0;
  private marke: Uint32Array;
  private markeZahl = 0;
  private zug: { vorher: Formstand; topo: boolean; geaendert: boolean } | null = null;
  /** Punkte nach dem letzten Zug (oder Rückgängig): der nächste Zug teilt sie sich als „vorher“ */
  private letztePos: Float32Array | null = null;
  readonly tb: TeilBemalung;

  constructor(tb: TeilBemalung) {
    this.tb = tb;
    const t = tb.teil;
    this.nP = t.positionen.length / 3;
    this.nD = t.indizes.length / 3;
    const kP = platz(this.nP);
    const kD = platz(this.nD);
    this.pos = new Float32Array(kP * 3);
    this.pos.set(t.positionen);
    this.idx = new Uint32Array(kD * 3);
    this.idx.set(t.indizes);
    this.fil = new Uint8Array(kD);
    this.fil.set(t.filament);
    this.scan = t.scanfarben && t.scanfarben.length === this.nD * 3 ? new Uint8Array(kD * 3) : null;
    if (this.scan) this.scan.set(t.scanfarben!);
    this.fn = new Float32Array(kD * 3);
    this.fa = new Float32Array(kD);
    this.fw = new Float32Array(kD * 3);
    this.maske = new Uint8Array(kD);
    this.marke = new Uint32Array(kP);
    for (let d = 0; d < this.nD; d++) this.flaecheRechnen(d);
    this.sternBauen();
    this.sichten();
  }

  get kapazitaetD() {
    return this.fil.length;
  }

  /** Die Daten des Teils zeigen auf die eigenen Puffer (ohne Kopie) */
  private sichten() {
    const t = this.tb.teil;
    t.positionen = this.pos.subarray(0, this.nP * 3);
    t.indizes = this.idx.subarray(0, this.nD * 3);
    t.filament = this.fil.subarray(0, this.nD);
    if (this.scan) t.scanfarben = this.scan.subarray(0, this.nD * 3);
    t.kopf.punkte = this.nP;
    t.kopf.dreiecke = this.nD;
  }

  private sternBauen() {
    this.stern = new Array(this.nP);
    for (let i = 0; i < this.nP; i++) this.stern[i] = [];
    for (let d = 0; d < this.nD; d++) {
      const o = d * 3;
      this.stern[this.idx[o]].push(d);
      this.stern[this.idx[o + 1]].push(d);
      this.stern[this.idx[o + 2]].push(d);
    }
  }

  private platzP(n: number) {
    if (n * 3 <= this.pos.length) return;
    const k = platz(n);
    const p = new Float32Array(k * 3);
    p.set(this.pos.subarray(0, this.nP * 3));
    this.pos = p;
    const m = new Uint32Array(k);
    m.set(this.marke);
    this.marke = m;
    this.puffer++;
  }

  private platzD(n: number) {
    if (n <= this.fil.length) return;
    const k = platz(n);
    const grow = <T extends Float32Array | Uint32Array | Uint8Array>(alt: T, je: number, neu: (n: number) => T): T => {
      const a = neu(k * je);
      a.set(alt.subarray(0, this.nD * je));
      return a;
    };
    this.idx = grow(this.idx, 3, (n) => new Uint32Array(n));
    this.fil = grow(this.fil, 1, (n) => new Uint8Array(n));
    if (this.scan) this.scan = grow(this.scan, 3, (n) => new Uint8Array(n));
    this.fn = grow(this.fn, 3, (n) => new Float32Array(n));
    this.fa = grow(this.fa, 1, (n) => new Float32Array(n));
    this.fw = grow(this.fw, 3, (n) => new Float32Array(n));
    this.maske = grow(this.maske, 1, (n) => new Uint8Array(n));
    this.puffer++;
  }

  flaecheRechnen(d: number) {
    const { pos: p, idx } = this;
    const a = idx[d * 3] * 3,
      b = idx[d * 3 + 1] * 3,
      c = idx[d * 3 + 2] * 3;
    const ux = p[b] - p[a],
      uy = p[b + 1] - p[a + 1],
      uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a],
      vy = p[c + 1] - p[a + 1],
      vz = p[c + 2] - p[a + 2];
    let nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    this.fa[d] = l / 2;
    eckwinkel(this.fw, d, ux, uy, uz, vx, vy, vz, l);
    if (l > 0) {
      nx /= l;
      ny /= l;
      nz /= l;
    }
    this.fn[d * 3] = nx;
    this.fn[d * 3 + 1] = ny;
    this.fn[d * 3 + 2] = nz;
  }

  /** Normale der Ecke k von Dreieck d (weich über flache Kanten, hart an Knicken) */
  eckenNormale(d: number, k: number, aus: Float32Array, o: number) {
    const { fn, fw, idx } = this;
    const v = idx[d * 3 + k];
    const dx = fn[d * 3],
      dy = fn[d * 3 + 1],
      dz = fn[d * 3 + 2];
    let sx = 0,
      sy = 0,
      sz = 0;
    for (const e of this.stern[v]) {
      const ex = fn[e * 3],
        ey = fn[e * 3 + 1],
        ez = fn[e * 3 + 2];
      if (ex * dx + ey * dy + ez * dz >= KNICK_COS) {
        const w = fw[idx[e * 3] === v ? e * 3 : idx[e * 3 + 1] === v ? e * 3 + 1 : e * 3 + 2];
        sx += ex * w;
        sy += ey * w;
        sz += ez * w;
      }
    }
    const l = Math.hypot(sx, sy, sz);
    if (l > 0) {
      aus[o] = sx / l;
      aus[o + 1] = sy / l;
      aus[o + 2] = sz / l;
    } else {
      aus[o] = dx;
      aus[o + 1] = dy;
      aus[o + 2] = dz;
    }
  }

  // ------------------------------------------------------------ Züge und Rückgängig

  /** Ein Zug beginnt (Maus gedrückt): Ausgangslage merken */
  zugBeginnen() {
    const l = this.letztePos;
    const positionen = l && l.length === this.nP * 3 ? l : this.pos.slice(0, this.nP * 3);
    this.zug = { vorher: { positionen, topo: null }, topo: false, geaendert: false };
  }

  /** Zug zu Ende: Stände vorher/nachher für Rückgängig, null wenn sich nichts geändert hat */
  zugBeenden(): { vorher: Formstand; nachher: Formstand } | null {
    const zug = this.zug;
    this.zug = null;
    if (!zug || (!zug.geaendert && !zug.topo)) return null;
    const nachher: Formstand = { positionen: this.pos.slice(0, this.nP * 3), topo: zug.topo ? this.topologie() : null };
    this.letztePos = nachher.positionen;
    return { vorher: zug.vorher, nachher };
  }

  private topologie(): Topologie {
    return {
      indizes: this.idx.slice(0, this.nD * 3),
      filament: this.fil.slice(0, this.nD),
      scanfarben: this.scan ? this.scan.slice(0, this.nD * 3) : null,
      baeume: new Map(this.tb.baeume),
      maske: this.maske.slice(0, this.nD),
    };
  }

  /** Vor dem ersten Verfeinern im Zug: Netz für Rückgängig merken */
  private topoMerken() {
    if (this.zug && !this.zug.topo) {
      this.zug.vorher.topo = this.topologie();
      this.zug.topo = true;
    }
  }

  /** Netz für Rückgängig merken, auch wenn danach keine Dreiecke dazukommen (Bereich festlegen) */
  topologieMerken() {
    this.topoMerken();
    if (this.zug) this.zug.geaendert = true;
  }

  /** Laufenden Zug verwerfen: alles wie vor dem Zug */
  zugAbbrechen() {
    const zug = this.zug;
    this.zug = null;
    if (!zug || (!zug.geaendert && !zug.topo)) return;
    this.wiederherstellen({ positionen: zug.vorher.positionen, topo: zug.vorher.topo });
  }

  get zugLaeuft() {
    return this.zug !== null;
  }

  /** Nur den Bereich ändern (eigener Schritt für Rückgängig) */
  maskeAendern(aendern: (maske: Uint8Array, nD: number) => void): { vorher: Formstand; nachher: Formstand } {
    const l = this.letztePos;
    const positionen = l && l.length === this.nP * 3 ? l : this.pos.slice(0, this.nP * 3);
    this.letztePos = positionen;
    const alt = this.maske.slice(0, this.nD);
    aendern(this.maske, this.nD);
    return { vorher: { positionen, topo: null, maske: alt }, nachher: { positionen, topo: null, maske: this.maske.slice(0, this.nD) } };
  }

  /** Gibt es einen Bereich? */
  get hatBereich(): boolean {
    for (let d = 0; d < this.nD; d++) if (this.maske[d]) return true;
    return false;
  }

  /** Rückgängig/Wiederholen: Stand zurückholen (die Stände selbst bleiben unverändert) */
  wiederherstellen(s: Formstand) {
    const nP = s.positionen.length / 3;
    if (s.topo) {
      const nD = s.topo.filament.length;
      this.platzD(nD);
      this.nD = nD;
      this.idx.set(s.topo.indizes);
      this.fil.set(s.topo.filament);
      if (this.scan && s.topo.scanfarben) this.scan.set(s.topo.scanfarben);
      this.tb.baeume.clear();
      for (const [d, k] of s.topo.baeume) this.tb.baeume.set(d, k);
      this.maske.fill(0);
      this.maske.set(s.topo.maske);
    } else if (s.maske) {
      this.maske.fill(0);
      this.maske.set(s.maske);
    }
    this.platzP(nP);
    this.nP = nP;
    this.pos.set(s.positionen);
    this.letztePos = s.positionen;
    for (let d = 0; d < this.nD; d++) this.flaecheRechnen(d);
    if (s.topo || this.stern.length !== nP) this.sternBauen();
    this.sichten();
  }

  // ------------------------------------------------------------ Bereiche

  private neueMarke(): number {
    if (++this.markeZahl === 0xffffffff) {
      this.marke.fill(0);
      this.markeZahl = 1;
    }
    return this.markeZahl;
  }

  /** Wie weit liegt Punkt v von der Mitte, gemessen an der Spitze? 0 Mitte, 1 Rand, darüber außerhalb */
  private spitzeAbstand(v: number, m: V3, r: number): number {
    const p = this.pos;
    const dx = p[v * 3] - m[0],
      dy = p[v * 3 + 1] - m[1],
      dz = p[v * 3 + 2] - m[2];
    const e = this.eckig;
    if (!e) return Math.sqrt(dx * dx + dy * dy + dz * dz) / r;
    const k = (a: V3) => Math.abs(dx * a[0] + dy * a[1] + dz * a[2]);
    if (k(e[2]) > r * ECKIG_TIEFE) return Infinity;
    return Math.max(k(e[0]), k(e[1])) / r;
  }

  /** Radius der Kugel, in der die Spitze greift (eckig: um den Quader) */
  private huelle(r: number): number {
    return this.eckig ? r * Math.sqrt(2 + ECKIG_TIEFE * ECKIG_TIEFE) : r;
  }

  /** Punkte der Fläche um `saat` in der Spitze (Kugel oder Quader), mit Gewicht nach Abstand zur Mitte */
  bereich(saat: readonly number[], m: V3, r: number): { punkte: number[]; gewicht: number[] } {
    const marke = this.neueMarke();
    const punkte: number[] = [];
    const gewicht: number[] = [];
    const stapel: number[] = [];
    const saatMenge = new Set(saat);
    for (const v of saat) {
      if (v >= this.nP || this.marke[v] === marke) continue;
      this.marke[v] = marke;
      stapel.push(v);
    }
    const { idx } = this;
    while (stapel.length) {
      const v = stapel.pop()!;
      const t = this.spitzeAbstand(v, m, r);
      if (t < 1) {
        if (!this.nurMaske || this.innen(v)) {
          punkte.push(v);
          gewicht.push(abfall(t));
        }
      } else if (!saatMenge.has(v)) continue;
      for (const t of this.stern[v]) {
        for (let k = 0; k < 3; k++) {
          const u = idx[t * 3 + k];
          if (this.marke[u] !== marke) {
            this.marke[u] = marke;
            stapel.push(u);
          }
        }
      }
    }
    return { punkte, gewicht };
  }

  /** Liegt Punkt v ganz im Bereich (alle Dreiecke daran markiert)? */
  innen(v: number): boolean {
    const s = this.stern[v];
    if (s.length === 0) return false;
    for (const t of s) if (!this.maske[t]) return false;
    return true;
  }

  /** Nächster Punkt zu `m` (für den gespiegelten Pinsel) */
  naechsterPunkt(m: V3): number {
    const p = this.pos;
    let beste = -1;
    let abstand = Infinity;
    for (let v = 0; v < this.nP; v++) {
      if (this.stern[v].length === 0) continue;
      const d2 = (p[v * 3] - m[0]) ** 2 + (p[v * 3 + 1] - m[1]) ** 2 + (p[v * 3 + 2] - m[2]) ** 2;
      if (d2 < abstand) {
        abstand = d2;
        beste = v;
      }
    }
    return beste;
  }

  /** Ecken eines Dreiecks (als Saat für einen Bereich) */
  ecken(d: number): number[] {
    return [this.idx[d * 3], this.idx[d * 3 + 1], this.idx[d * 3 + 2]];
  }

  /** Dreiecke um die Punkte */
  sterne(punkte: Iterable<number>, ziel = new Set<number>()): Set<number> {
    for (const v of punkte) for (const t of this.stern[v]) ziel.add(t);
    return ziel;
  }

  // ------------------------------------------------------------ Verfeinern

  /** Liegt Dreieck d (grob) in der Kugel? */
  private beruehrt(d: number, m: V3, r: number): boolean {
    const { pos: p, idx } = this;
    const a = idx[d * 3] * 3,
      b = idx[d * 3 + 1] * 3,
      c = idx[d * 3 + 2] * 3;
    const sx = (p[a] + p[b] + p[c]) / 3,
      sy = (p[a + 1] + p[b + 1] + p[c + 1]) / 3,
      sz = (p[a + 2] + p[b + 2] + p[c + 2]) / 3;
    let rad = 0;
    for (const q of [a, b, c]) rad = Math.max(rad, (p[q] - sx) ** 2 + (p[q + 1] - sy) ** 2 + (p[q + 2] - sz) ** 2);
    const abstand = Math.hypot(sx - m[0], sy - m[1], sz - m[2]);
    return abstand - Math.sqrt(rad) < r;
  }

  /** Längste Kante von d: [a, b, Länge²] */
  private laengsteKante(d: number): [number, number, number] {
    const { pos: p, idx } = this;
    let a = idx[d * 3];
    let b = idx[d * 3 + 1];
    let laenge = -1;
    for (let k = 0; k < 3; k++) {
      const x = idx[d * 3 + k];
      const y = idx[d * 3 + ((k + 1) % 3)];
      const q = (p[x * 3] - p[y * 3]) ** 2 + (p[x * 3 + 1] - p[y * 3 + 1]) ** 2 + (p[x * 3 + 2] - p[y * 3 + 2]) ** 2;
      if (q > laenge) {
        laenge = q;
        a = x;
        b = y;
      }
    }
    return [a, b, laenge];
  }

  /**
   * Kante, die zum Verfeinern von d geteilt wird (nach Rivara): die längste Kante von d,
   * wenn sie auch beim Nachbarn die längste ist, sonst erst die des Nachbarn usw. So
   * entstehen keine immer dünneren Splitter.
   */
  private endKante(d: number): [number, number] {
    let cur = d;
    for (let schritt = 0; schritt < 200; schritt++) {
      const [a, b, l2] = this.laengsteKante(cur);
      let weiter = -1;
      for (const t of this.stern[a]) {
        if (t === cur) continue;
        const o = t * 3;
        if (this.idx[o] !== b && this.idx[o + 1] !== b && this.idx[o + 2] !== b) continue;
        if (this.laengsteKante(t)[2] > l2 * (1 + 1e-9)) {
          weiter = t;
          break;
        }
      }
      if (weiter < 0) return [a, b];
      cur = weiter;
    }
    const [a, b] = this.laengsteKante(d);
    return [a, b];
  }

  /**
   * Halbiert die Kante a–b in allen Dreiecken daran. Gibt den neuen Punkt zurück; die
   * geänderten und neuen Dreiecke kommen nach `betroffen`.
   */
  kanteTeilen(a: number, b: number, betroffen: number[], s = 0.5): number {
    this.topoMerken();
    const an = this.stern[a].filter((t) => {
      const o = t * 3;
      return this.idx[o] === b || this.idx[o + 1] === b || this.idx[o + 2] === b;
    });
    this.platzP(this.nP + 1);
    const m = this.nP++;
    const p = this.pos;
    p[m * 3] = p[a * 3] + (p[b * 3] - p[a * 3]) * s;
    p[m * 3 + 1] = p[a * 3 + 1] + (p[b * 3 + 1] - p[a * 3 + 1]) * s;
    p[m * 3 + 2] = p[a * 3 + 2] + (p[b * 3 + 2] - p[a * 3 + 2]) * s;
    this.marke[m] = 0;
    this.stern[m] = [];
    const { tb } = this;
    for (const t of an) {
      const o = t * 3;
      let i = 0;
      for (; i < 3; i++) {
        const x = this.idx[o + i];
        const y = this.idx[o + ((i + 1) % 3)];
        if ((x === a && y === b) || (x === b && y === a)) break;
      }
      if (i === 3) continue; // a und b im selben Dreieck, aber nicht als Kante (kaputtes Netz)
      const vj = this.idx[o + ((i + 1) % 3)];
      const c = this.idx[o + ((i + 2) % 3)];
      const baum = tb.baeume.get(t);
      const vorher = baum ? baumEcken(this.idx, t, tb.gespiegelt) : null;

      // t wird (vi, m, c), das neue Dreieck (m, vj, c): gleicher Umlaufsinn
      this.platzD(this.nD + 1);
      const n = this.nD++;
      this.idx[n * 3] = m;
      this.idx[n * 3 + 1] = vj;
      this.idx[n * 3 + 2] = c;
      this.idx[o + ((i + 1) % 3)] = m;
      this.fil[n] = this.fil[t];
      this.maske[n] = this.maske[t];
      if (this.scan) {
        this.scan[n * 3] = this.scan[o];
        this.scan[n * 3 + 1] = this.scan[o + 1];
        this.scan[n * 3 + 2] = this.scan[o + 2];
      }
      const sv = this.stern[vj];
      sv[sv.indexOf(t)] = n;
      this.stern[c].push(n);
      this.stern[m].push(t, n);
      tb.unlesbarListe.delete(t);

      if (baum && vorher) {
        // Schwerpunktkoordinaten im Elterndreieck (Baum-Reihenfolge)
        const lage = (v: number): number[] => {
          if (v === m) {
            const w = [0, 0, 0];
            w[vorher.indexOf(a)] += 1 - s;
            w[vorher.indexOf(b)] += s;
            return w;
          }
          const w = [0, 0, 0];
          w[vorher.indexOf(v)] = 1;
          return w;
        };
        const maxTiefe = Math.min(10, tiefe(baum) + 1);
        for (const kind of [t, n]) {
          const e = baumEcken(this.idx, kind, tb.gespiegelt).map(lage) as unknown as [Ecke, Ecke, Ecke];
          const k = neuAbtasten(baum, e, maxTiefe);
          if (k.k) {
            tb.baeume.set(kind, k);
            this.fil[kind] = hauptfilament(k);
          } else {
            tb.baeume.delete(kind);
            this.fil[kind] = k.f;
          }
        }
      }
      this.flaecheRechnen(t);
      this.flaecheRechnen(n);
      betroffen.push(t, n);
    }
    return m;
  }

  /**
   * Setzt einen neuen Punkt in Dreieck t (an die Stelle `q`, auf die Fläche gelegt): aus t
   * werden drei Dreiecke. Gibt den neuen Punkt zurück, die Dreiecke kommen nach `betroffen`.
   */
  dreieckTeilen(t: number, q: V3, betroffen: number[]): number {
    this.topoMerken();
    const { tb } = this;
    const o = t * 3;
    const [A, B, C] = [this.idx[o], this.idx[o + 1], this.idx[o + 2]];
    const w = schwerpunktIn(this.pos, A, B, C, q);
    this.platzP(this.nP + 1);
    const m = this.nP++;
    const p = this.pos;
    for (let k = 0; k < 3; k++) p[m * 3 + k] = w[0] * p[A * 3 + k] + w[1] * p[B * 3 + k] + w[2] * p[C * 3 + k];
    this.marke[m] = 0;
    const baum = tb.baeume.get(t);
    const vorher = baum ? baumEcken(this.idx, t, tb.gespiegelt) : null;
    this.platzD(this.nD + 2);
    const n1 = this.nD++;
    const n2 = this.nD++;
    // t = (A, B, m), n1 = (B, C, m), n2 = (C, A, m)
    this.idx[o + 2] = m;
    this.idx.set([B, C, m], n1 * 3);
    this.idx.set([C, A, m], n2 * 3);
    for (const n of [n1, n2]) {
      this.fil[n] = this.fil[t];
      this.maske[n] = this.maske[t];
      if (this.scan) for (let k = 0; k < 3; k++) this.scan[n * 3 + k] = this.scan[o + k];
    }
    this.stern[A].push(n2);
    this.stern[B].push(n1);
    const sc = this.stern[C];
    sc[sc.indexOf(t)] = n1;
    sc.push(n2);
    this.stern[m] = [t, n1, n2];
    tb.unlesbarListe.delete(t);
    if (baum && vorher) {
      const lage = (v: number): number[] => {
        const e = [0, 0, 0];
        if (v === m) {
          e[vorher.indexOf(A)] = w[0];
          e[vorher.indexOf(B)] = w[1];
          e[vorher.indexOf(C)] = w[2];
        } else e[vorher.indexOf(v)] = 1;
        return e;
      };
      const maxTiefe = Math.min(10, tiefe(baum) + 1);
      for (const kind of [t, n1, n2]) {
        const e = baumEcken(this.idx, kind, tb.gespiegelt).map(lage) as unknown as [Ecke, Ecke, Ecke];
        const k = neuAbtasten(baum, e, maxTiefe);
        if (k.k) {
          tb.baeume.set(kind, k);
          this.fil[kind] = hauptfilament(k);
        } else {
          tb.baeume.delete(kind);
          this.fil[kind] = k.f;
        }
      }
    }
    for (const d of [t, n1, n2]) this.flaecheRechnen(d);
    betroffen.push(t, n1, n2);
    return m;
  }

  /**
   * Halbiert Kanten länger als `lmax` in den Dreiecken aus `start` (und den dabei neu
   * entstehenden), solange `pruefen` sie zulässt. `neu` erfährt jeden neuen Punkt.
   */
  private verfeinern(
    start: Iterable<number>,
    lmax: number,
    a: Aenderung,
    pruefen: (d: number) => boolean = () => true,
    neu?: (m: number, x: number, y: number) => void,
  ) {
    const l = Math.max(lmax, KANTE_MIN);
    const l2 = l * l;
    const schlange = [...start];
    let runden = 0;
    const betroffen: number[] = [];
    while (schlange.length && this.nD < MAX_DREIECKE && runden++ < 500_000) {
      const d = schlange.pop()!;
      if (this.laengsteKante(d)[2] <= l2 || !pruefen(d)) continue;
      const [x, y] = this.endKante(d);
      betroffen.length = 0;
      const m = this.kanteTeilen(x, y, betroffen);
      neu?.(m, x, y);
      a.topologie = true;
      for (const t of betroffen) {
        a.dreiecke.add(t);
        schlange.push(t);
      }
      if (!betroffen.includes(d)) schlange.push(d);
    }
  }

  /** Vor einem Tupfer: Netz in der Kugel so fein machen, dass der Pinsel greifen kann */
  private vorVerfeinern(saat: readonly number[], m: V3, r: number, lmax: number, a: Aenderung) {
    r = this.huelle(r);
    const start = [...this.sterne(saat)].filter((d) => this.beruehrt(d, m, r));
    // alle Dreiecke in der Kugel, die über Nachbarn von der Saat aus erreichbar sind
    const marke = this.neueMarke();
    const gesehen = new Set<number>(start);
    const stapel = [...start];
    const liste: number[] = [];
    while (stapel.length) {
      const d = stapel.pop()!;
      liste.push(d);
      for (let k = 0; k < 3; k++) {
        const v = this.idx[d * 3 + k];
        if (this.marke[v] === marke) continue;
        this.marke[v] = marke;
        for (const t of this.stern[v]) {
          if (gesehen.has(t) || !this.beruehrt(t, m, r)) continue;
          gesehen.add(t);
          stapel.push(t);
        }
      }
    }
    this.verfeinern(liste, lmax, a, (d) => this.beruehrt(d, m, r) && (!this.nurMaske || this.maske[d] === 1));
  }

  /** Saat nach dem Verfeinern: dazu der nächste neue Punkt zur Mitte (die alte Saat liegt evtl. weit weg) */
  private saatNahe(saat: readonly number[], m: V3, a: Aenderung): number[] {
    if (!a.topologie) return [...saat];
    const p = this.pos;
    let beste = -1;
    let abstand = Infinity;
    for (const d of a.dreiecke) {
      for (let k = 0; k < 3; k++) {
        const v = this.idx[d * 3 + k];
        const q = (p[v * 3] - m[0]) ** 2 + (p[v * 3 + 1] - m[1]) ** 2 + (p[v * 3 + 2] - m[2]) ** 2;
        if (q < abstand) {
          abstand = q;
          beste = v;
        }
      }
    }
    return beste < 0 ? [...saat] : [...saat, beste];
  }

  /** Nach Änderungen am Netz von außen (Bereich festlegen): wie nach einem Tupfer */
  abschliessenVonAussen(a: Aenderung) {
    this.abschliessen([], a);
  }

  /** Nach einem Tupfer: Flächen der bewegten Dreiecke neu, und welche Dreiecke die Anzeige neu braucht */
  private abschliessen(punkte: Iterable<number>, a: Aenderung) {
    const geaendert = this.sterne(punkte, new Set(a.dreiecke));
    for (const d of geaendert) this.flaecheRechnen(d);
    const ecken = new Set<number>();
    for (const d of geaendert) {
      ecken.add(this.idx[d * 3]);
      ecken.add(this.idx[d * 3 + 1]);
      ecken.add(this.idx[d * 3 + 2]);
    }
    a.dreiecke = this.sterne(ecken, geaendert);
    if (this.zug) this.zug.geaendert = true;
    else this.letztePos = null;
    if (a.topologie) this.sichten();
  }

  // ------------------------------------------------------------ Pinsel

  /**
   * Ziehen: Fläche um `m` entlang ihrer mittleren Normale verschieben (in der Mitte um
   * `hoehe` mm, zum Rand weich weniger). Negative Höhe drückt hinein.
   */
  ziehen(saat: readonly number[], m: V3, r: number, hoehe: number): Aenderung {
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    const lmax = r / FEINHEIT;
    this.vorVerfeinern(saat, m, r, lmax, a);
    const { punkte, gewicht } = this.bereich(this.saatNahe(saat, m, a), m, r);
    if (punkte.length === 0) {
      if (a.topologie) this.abschliessen([], a);
      return a;
    }
    const { fn, fa, pos: p } = this;
    let nx = 0,
      ny = 0,
      nz = 0;
    for (let i = 0; i < punkte.length; i++) {
      const w = gewicht[i];
      for (const t of this.stern[punkte[i]]) {
        nx += fn[t * 3] * fa[t] * w;
        ny += fn[t * 3 + 1] * fa[t] * w;
        nz += fn[t * 3 + 2] * fa[t] * w;
      }
    }
    const l = Math.hypot(nx, ny, nz);
    if (l === 0) return a;
    nx /= l;
    ny /= l;
    nz /= l;
    for (let i = 0; i < punkte.length; i++) {
      const v = punkte[i];
      const s = hoehe * gewicht[i];
      p[v * 3] += nx * s;
      p[v * 3 + 1] += ny * s;
      p[v * 3 + 2] += nz * s;
    }
    // Was jetzt zu lang ist (die Flanken des Hügels), wird halbiert
    for (const d of this.sterne(punkte)) this.flaecheRechnen(d);
    this.verfeinern(this.sterne(punkte), lmax, a);
    this.abschliessen(punkte, a);
    return a;
  }

  /**
   * Bereich anmalen (Einfach-Modus, „Kaputte Stelle anmalen“): Dreiecke in der Kugel um `m`
   * kommen in den Bereich (`weg`: aus dem Bereich). Das Netz wird dabei etwas verfeinert, damit
   * auch große Dreiecke einen sauberen Rand bekommen. Gilt auch außerhalb eines Bereichs.
   */
  markieren(saat: readonly number[], m: V3, r: number, weg: boolean, treffer = -1): Aenderung {
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    const nur = this.nurMaske;
    this.nurMaske = false;
    try {
      this.topologieMerken();
      const vorher = this.nD;
      this.vorVerfeinern(saat, m, r, (r * 2) / FEINHEIT, a);
      const { punkte } = this.bereich(this.saatNahe(saat, m, a), m, r);
      const drin = new Set(punkte);
      const setzen = (d: number) => {
        const soll = weg ? 0 : 1;
        if (this.maske[d] !== soll) {
          this.maske[d] = soll;
          a.dreiecke.add(d);
        }
      };
      for (const d of this.sterne(punkte)) {
        let n = 0;
        for (let k = 0; k < 3; k++) if (drin.has(this.idx[d * 3 + k])) n++;
        if (n >= 2) setzen(d);
      }
      // Das getroffene Dreieck immer (auch wenn es größer als der Pinsel ist)
      if (treffer >= 0 && treffer < vorher && !a.topologie) setzen(treffer);
      this.abschliessen([], a);
    } finally {
      this.nurMaske = nur;
    }
    return a;
  }

  /** Genau diese Dreiecke anmalen, alles andere nicht (gefundene Stelle aus dem Modell-Check) */
  maskeSetzen(dreiecke: Iterable<number>): Aenderung {
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    this.topologieMerken();
    this.maske.fill(0, 0, this.nD);
    for (const d of dreiecke)
      if (d < this.nD) {
        this.maske[d] = 1;
        a.dreiecke.add(d);
      }
    this.abschliessen([], a);
    return a;
  }

  /**
   * Nach dem Anmalen: kleine Lücken im Bereich schließen (Inseln ohne Marke, die ringsum vom
   * Bereich umgeben sind und weniger als die Hälfte seiner Fläche haben). Gibt die Zahl der
   * dazugenommenen Dreiecke zurück.
   */
  maskeLueckenSchliessen(): number {
    const { nD, idx, maske, fa } = this;
    let bereichFlaeche = 0;
    for (let d = 0; d < nD; d++) if (maske[d]) bereichFlaeche += fa[d];
    if (bereichFlaeche === 0) return 0;
    const gruppe = new Int32Array(nD).fill(-1);
    const gruppen: { dreiecke: number[]; flaeche: number; amBereich: boolean }[] = [];
    const stapel: number[] = [];
    for (let s = 0; s < nD; s++) {
      if (maske[s] || gruppe[s] >= 0) continue;
      const g = { dreiecke: [] as number[], flaeche: 0, amBereich: false };
      const nr = gruppen.length;
      gruppen.push(g);
      gruppe[s] = nr;
      stapel.push(s);
      while (stapel.length) {
        const d = stapel.pop()!;
        g.dreiecke.push(d);
        g.flaeche += fa[d];
        for (let k = 0; k < 3; k++) {
          for (const t of this.stern[idx[d * 3 + k]]) {
            if (maske[t]) g.amBereich = true;
            else if (gruppe[t] < 0) {
              gruppe[t] = nr;
              stapel.push(t);
            }
          }
        }
      }
    }
    if (gruppen.length < 2) return 0;
    // Die größte Gruppe ist der Rest des Teils, nie füllen
    let groesste = 0;
    for (let i = 1; i < gruppen.length; i++) if (gruppen[i].flaeche > gruppen[groesste].flaeche) groesste = i;
    let n = 0;
    for (let i = 0; i < gruppen.length; i++) {
      const g = gruppen[i];
      if (i === groesste || !g.amBereich || g.flaeche >= bereichFlaeche * 0.5) continue;
      for (const d of g.dreiecke) maske[d] = 1;
      n += g.dreiecke.length;
    }
    return n;
  }

  /**
   * Zacken (Ausbessern): einzelne Punkte, die spitz aus der Fläche ragen. Gemessen an der
   * Summe der Winkel, die die Dreiecke am Punkt haben: auf glatter Fläche 360°, an einer
   * Würfelecke 270°, an einem Zacken nur wenige Grad. Punkte am Rand eines Lochs zählen nicht.
   * `nur`: nur diese Punkte ansehen (angemalte Stelle), sonst das ganze Teil.
   */
  zackenFinden(grenzeGrad = ZACKEN_WINKEL, nur?: readonly number[]): number[] {
    const { pos: p, idx } = this;
    const grenze = (grenzeGrad * Math.PI) / 180;
    const aus: number[] = [];
    const zaehler = new Map<number, number>();
    const anzahl = nur ? nur.length : this.nP;
    for (let i = 0; i < anzahl; i++) {
      const v = nur ? nur[i] : i;
      const s = this.stern[v];
      if (s.length < 3) continue;
      let summe = 0;
      zaehler.clear();
      for (const d of s) {
        let a = -1,
          b = -1;
        for (let k = 0; k < 3; k++) {
          const u = idx[d * 3 + k];
          if (u === v) continue;
          if (a < 0) a = u;
          else b = u;
          zaehler.set(u, (zaehler.get(u) ?? 0) + 1);
        }
        if (a < 0 || b < 0) continue;
        const ux = p[a * 3] - p[v * 3],
          uy = p[a * 3 + 1] - p[v * 3 + 1],
          uz = p[a * 3 + 2] - p[v * 3 + 2];
        const wx = p[b * 3] - p[v * 3],
          wy = p[b * 3 + 1] - p[v * 3 + 1],
          wz = p[b * 3 + 2] - p[v * 3 + 2];
        const l = Math.hypot(ux, uy, uz) * Math.hypot(wx, wy, wz);
        if (l > 0) summe += Math.acos(Math.max(-1, Math.min(1, (ux * wx + uy * wy + uz * wz) / l)));
        if (summe >= grenze) break;
      }
      if (summe >= grenze) continue;
      // Geschlossener Fächer: jeder Nachbar gehört zu genau zwei Dreiecken am Punkt
      let geschlossen = true;
      for (const n of zaehler.values()) if (n !== 2) geschlossen = false;
      if (geschlossen) aus.push(v);
    }
    return aus;
  }

  /**
   * Einen Zacken hineinmachen (Vorführung „Ausbessern“): Punkt `v` entlang seiner Normale
   * hinausschieben, mindestens `mindest` mm und so weit, dass er sicher als Zacken zählt.
   */
  zackeMachen(v: number, mindest: number): Aenderung {
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    const { pos: p, idx } = this;
    let nx = 0,
      ny = 0,
      nz = 0,
      abstand = 0,
      n = 0;
    for (const t of this.stern[v]) {
      const i0 = idx[t * 3],
        i1 = idx[t * 3 + 1],
        i2 = idx[t * 3 + 2];
      const ax = p[i1 * 3] - p[i0 * 3],
        ay = p[i1 * 3 + 1] - p[i0 * 3 + 1],
        az = p[i1 * 3 + 2] - p[i0 * 3 + 2];
      const bx = p[i2 * 3] - p[i0 * 3],
        by = p[i2 * 3 + 1] - p[i0 * 3 + 1],
        bz = p[i2 * 3 + 2] - p[i0 * 3 + 2];
      nx += ay * bz - az * by;
      ny += az * bx - ax * bz;
      nz += ax * by - ay * bx;
      for (let k = 0; k < 3; k++) {
        const u = idx[t * 3 + k];
        if (u === v) continue;
        abstand += Math.hypot(p[u * 3] - p[v * 3], p[u * 3 + 1] - p[v * 3 + 1], p[u * 3 + 2] - p[v * 3 + 2]);
        n++;
      }
    }
    const l = Math.hypot(nx, ny, nz);
    if (!l || !n) return a;
    // Siebenmal der Nachbarabstand: die Winkelsumme am Punkt liegt dann weit unter ZACKEN_WINKEL
    const h = Math.max(mindest, (abstand / n) * 7);
    p[v * 3] += (nx / l) * h;
    p[v * 3 + 1] += (ny / l) * h;
    p[v * 3 + 2] += (nz / l) * h;
    this.abschliessen([v], a);
    return a;
  }

  /** Zacken glätten: jeden Punkt auf die Mitte seiner Nachbarn setzen (bis er kein Zacken mehr ist) */
  zackenGlaetten(punkte: readonly number[]): Aenderung {
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    const { pos: p, idx } = this;
    for (let runde = 0; runde < 4; runde++) {
      for (const v of punkte) {
        let sx = 0,
          sy = 0,
          sz = 0,
          n = 0;
        for (const t of this.stern[v]) {
          for (let k = 0; k < 3; k++) {
            const u = idx[t * 3 + k];
            if (u === v) continue;
            sx += p[u * 3];
            sy += p[u * 3 + 1];
            sz += p[u * 3 + 2];
            n++;
          }
        }
        if (!n) continue;
        p[v * 3] = sx / n;
        p[v * 3 + 1] = sy / n;
        p[v * 3 + 2] = sz / n;
      }
    }
    this.abschliessen(punkte, a);
    return a;
  }

  /** Die Dreiecke um `um` mm nach außen setzen (dünne Wand von beiden Seiten dicker machen), aber nichts unter die Höhe `unten` */
  dickerMachen(dreiecke: readonly number[], um: number, unten = -Infinity): Aenderung {
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    const { pos: p, idx, fn, fa } = this;
    const richtung = new Map<number, [number, number, number]>();
    for (const d of dreiecke)
      for (let k = 0; k < 3; k++) {
        const v = idx[d * 3 + k];
        let n = richtung.get(v);
        if (!n) richtung.set(v, (n = [0, 0, 0]));
        // Sehr schmale Dreiecke zählen wenigstens ein bisschen
        const w = Math.max(fa[d], 1e-6);
        for (let j = 0; j < 3; j++) n[j] += fn[d * 3 + j] * w;
      }
    for (const [v, n] of richtung) {
      const l = Math.hypot(n[0], n[1], n[2]);
      if (l < 1e-12) continue;
      const tief = Math.min(p[v * 3 + 2], unten);
      for (let j = 0; j < 3; j++) p[v * 3 + j] += (n[j] / l) * um;
      p[v * 3 + 2] = Math.max(p[v * 3 + 2], tief);
    }
    this.abschliessen(richtung.keys(), a);
    return a;
  }

  /**
   * Vorführung „Glätten“: die Fläche um `m` rau machen. Jeder Punkt springt zufällig (aber immer gleich)
   * ein Stück nach außen oder innen, mindestens `mindest`, sonst gut eine halbe Kantenlänge.
   */
  rauMachen(saat: readonly number[], m: V3, r: number, mindest: number): Aenderung {
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    // erst fein unterteilen, sonst gibt es bei langen Dreiecken Streifen statt Rauheit
    this.vorVerfeinern(saat, m, r, r / (FEINHEIT * 2), a);
    const { punkte, gewicht } = this.bereich(this.saatNahe(saat, m, a), m, r);
    if (punkte.length === 0) {
      if (a.topologie) this.abschliessen([], a);
      return a;
    }
    const { pos: p, idx } = this;
    const neu = new Float64Array(punkte.length * 3);
    let kante = 0,
      kanten = 0;
    for (const v of punkte)
      for (const t of this.stern[v])
        for (let k = 0; k < 3; k++) {
          const u = idx[t * 3 + k];
          if (u === v) continue;
          kante += Math.hypot(p[u * 3] - p[v * 3], p[u * 3 + 1] - p[v * 3 + 1], p[u * 3 + 2] - p[v * 3 + 2]);
          kanten++;
        }
    const hoehe = Math.max(mindest, kanten ? (kante / kanten) * 0.6 : mindest);
    for (let i = 0; i < punkte.length; i++) {
      const v = punkte[i];
      let nx = 0,
        ny = 0,
        nz = 0;
      for (const t of this.stern[v]) {
        const i0 = idx[t * 3],
          i1 = idx[t * 3 + 1],
          i2 = idx[t * 3 + 2];
        const ax = p[i1 * 3] - p[i0 * 3],
          ay = p[i1 * 3 + 1] - p[i0 * 3 + 1],
          az = p[i1 * 3 + 2] - p[i0 * 3 + 2];
        const bx = p[i2 * 3] - p[i0 * 3],
          by = p[i2 * 3 + 1] - p[i0 * 3 + 1],
          bz = p[i2 * 3 + 2] - p[i0 * 3 + 2];
        nx += ay * bz - az * by;
        ny += az * bx - ax * bz;
        nz += ax * by - ay * bx;
      }
      const l = Math.hypot(nx, ny, nz) || 1;
      // fester Zufall je Punkt (gleiches Modell → gleiche Rauheit)
      const z = Math.sin(v * 12.9898 + 78.233) * 43758.5453;
      const s = (z - Math.floor(z)) * 2 - 1;
      const d = hoehe * s * Math.min(1, gewicht[i] * 1.5);
      neu[i * 3] = p[v * 3] + (nx / l) * d;
      neu[i * 3 + 1] = p[v * 3 + 1] + (ny / l) * d;
      neu[i * 3 + 2] = p[v * 3 + 2] + (nz / l) * d;
    }
    for (let i = 0; i < punkte.length; i++) {
      const v = punkte[i];
      p[v * 3] = neu[i * 3];
      p[v * 3 + 1] = neu[i * 3 + 1];
      p[v * 3 + 2] = neu[i * 3 + 2];
    }
    this.abschliessen(punkte, a);
    return a;
  }

  /** Glätten: jeden Punkt ein Stück zur Mitte seiner Nachbarn ziehen (`staerke` 0–1) */
  glaetten(saat: readonly number[], m: V3, r: number, staerke: number): Aenderung {
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    const { punkte, gewicht } = this.bereich(saat, m, r);
    if (punkte.length === 0) return a;
    const { pos: p, idx } = this;
    const neu = new Float64Array(punkte.length * 3);
    for (let i = 0; i < punkte.length; i++) {
      const v = punkte[i];
      let sx = 0,
        sy = 0,
        sz = 0,
        n = 0;
      for (const t of this.stern[v]) {
        for (let k = 0; k < 3; k++) {
          const u = idx[t * 3 + k];
          if (u === v) continue;
          sx += p[u * 3];
          sy += p[u * 3 + 1];
          sz += p[u * 3 + 2];
          n++;
        }
      }
      const f = n ? staerke * gewicht[i] : 0;
      neu[i * 3] = p[v * 3] + (n ? (sx / n - p[v * 3]) * f : 0);
      neu[i * 3 + 1] = p[v * 3 + 1] + (n ? (sy / n - p[v * 3 + 1]) * f : 0);
      neu[i * 3 + 2] = p[v * 3 + 2] + (n ? (sz / n - p[v * 3 + 2]) * f : 0);
    }
    for (let i = 0; i < punkte.length; i++) {
      const v = punkte[i];
      p[v * 3] = neu[i * 3];
      p[v * 3 + 1] = neu[i * 3 + 1];
      p[v * 3 + 2] = neu[i * 3 + 2];
    }
    this.abschliessen(punkte, a);
    return a;
  }

  /** Greifen: die Fläche um `m` packen. `a` sammelt, was das Vorbereiten geändert hat. */
  greifenBeginnen(saat: readonly number[], m: V3, r: number, a: Aenderung): Griff {
    this.vorVerfeinern(saat, m, r, r / FEINHEIT, a);
    const { punkte, gewicht } = this.bereich(this.saatNahe(saat, m, a), m, r);
    if (a.topologie) this.abschliessen([], a);
    const start: number[] = [];
    for (const v of punkte) start.push(this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2]);
    return { punkte, gewicht, start, delta: [0, 0, 0] };
  }

  /**
   * Gummi-Ziehen: wie Greifen, aber weit und ganz weich. Das Gewicht hängt vom Weg über die Fläche
   * ab, nicht vom Abstand durch die Luft: ein Bein daneben oder die Rückseite einer dünnen Wand
   * gehen nicht mit.
   */
  gummiBeginnen(saat: readonly number[], m: V3, r: number, a: Aenderung): Griff {
    const lmax = r / (2 * FEINHEIT);
    this.vorVerfeinern(saat, m, r, lmax, a);
    const { punkte, gewicht } = this.flaechenBereich(this.saatNahe(saat, m, a), m, r);
    if (a.topologie) this.abschliessen([], a);
    const start: number[] = [];
    for (const v of punkte) start.push(this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2]);
    return { punkte, gewicht, start, delta: [0, 0, 0], lmax };
  }

  /** Punkte, die über die Fläche (entlang der Kanten) weniger als r von `m` entfernt sind */
  flaechenBereich(saat: readonly number[], m: V3, r: number): { punkte: number[]; gewicht: number[] } {
    const { pos: p, idx } = this;
    const abstand = new Map<number, number>();
    const heap = new Haufen();
    for (const v of saat) {
      if (v >= this.nP || this.stern[v].length === 0) continue;
      const d = Math.hypot(p[v * 3] - m[0], p[v * 3 + 1] - m[1], p[v * 3 + 2] - m[2]);
      if (d < r && d < (abstand.get(v) ?? Infinity)) {
        abstand.set(v, d);
        heap.rein(v, d);
      }
    }
    const punkte: number[] = [];
    const gewicht: number[] = [];
    const fertig = new Set<number>();
    while (heap.laenge) {
      const [v, d] = heap.raus();
      if (fertig.has(v)) continue;
      fertig.add(v);
      if (!this.nurMaske || this.innen(v)) {
        punkte.push(v);
        gewicht.push(gummiAbfall(d / r));
      }
      for (const t of this.stern[v])
        for (let k = 0; k < 3; k++) {
          const u = idx[t * 3 + k];
          if (fertig.has(u)) continue;
          const nd = d + Math.hypot(p[u * 3] - p[v * 3], p[u * 3 + 1] - p[v * 3 + 1], p[u * 3 + 2] - p[v * 3 + 2]);
          if (nd < r && nd < (abstand.get(u) ?? Infinity)) {
            abstand.set(u, nd);
            heap.rein(u, nd);
          }
        }
    }
    return { punkte, gewicht };
  }

  /** Greifen: gepackte Fläche um `delta` (ab Zupacken) verschieben */
  greifenZiehen(g: Griff, delta: V3, r: number): Aenderung {
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    if (g.punkte.length === 0) return a;
    const p = this.pos;
    for (let i = 0; i < g.punkte.length; i++) {
      const v = g.punkte[i];
      const w = g.gewicht[i];
      p[v * 3] = g.start[i * 3] + delta[0] * w;
      p[v * 3 + 1] = g.start[i * 3 + 1] + delta[1] * w;
      p[v * 3 + 2] = g.start[i * 3 + 2] + delta[2] * w;
    }
    g.delta = [delta[0], delta[1], delta[2]];
    for (const d of this.sterne(g.punkte)) this.flaecheRechnen(d);
    // Gedehnte Kanten halbieren; neue Punkte bewegen sich mit dem Mittel ihrer Kante
    const stelle = new Map<number, number>();
    g.punkte.forEach((v, i) => stelle.set(v, i));
    this.verfeinern(this.sterne(g.punkte), g.lmax ?? r / FEINHEIT, a, undefined, (m, x, y) => {
      const wx = stelle.has(x) ? g.gewicht[stelle.get(x)!] : 0;
      const wy = stelle.has(y) ? g.gewicht[stelle.get(y)!] : 0;
      const w = (wx + wy) / 2;
      if (w <= 0) return;
      stelle.set(m, g.punkte.length);
      g.punkte.push(m);
      g.gewicht.push(w);
      const q = this.pos;
      g.start.push(q[m * 3] - delta[0] * w, q[m * 3 + 1] - delta[1] * w, q[m * 3 + 2] - delta[2] * w);
    });
    this.abschliessen(g.punkte, a);
    return a;
  }

  // ------------------------------------------------------------ Biegen (Punkte im Kasten)

  /**
   * Verbiegen vorbereiten: das Netz im Kasten (min, groesse) auf Kanten ≤ lmax verfeinern, damit
   * sich auch große flache Dreiecke biegen lassen, und jedem Punkt darin seine Lage merken.
   */
  verbiegenBeginnen(min: V3, groesse: V3, lmax: number, a: Aenderung): Verbiegung {
    const p = this.pos;
    const g = groesse.map((x) => Math.max(x, 1e-6));
    const rand = 1e-6;
    const beruehrt = (d: number) => {
      for (let k = 0; k < 3; k++) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let e = 0; e < 3; e++) {
          const x = p[this.idx[d * 3 + e] * 3 + k];
          if (x < lo) lo = x;
          if (x > hi) hi = x;
        }
        if (hi < min[k] - rand || lo > min[k] + g[k] + rand) return false;
      }
      return true;
    };
    const start: number[] = [];
    for (let d = 0; d < this.nD; d++) if (beruehrt(d)) start.push(d);
    this.verfeinern(start, lmax, a, beruehrt);
    const v: Verbiegung = { min, groesse: [g[0], g[1], g[2]], punkte: [], lage: [], stelle: new Map(), lmax, dreiecke: [], anzeige: [] };
    const q = this.pos;
    for (let i = 0; i < this.nP; i++) {
      if (this.stern[i].length === 0) continue;
      const l = [0, 1, 2].map((k) => (q[i * 3 + k] - min[k]) / g[k]);
      if (l.some((x) => x < -rand || x > 1 + rand)) continue;
      v.stelle.set(i, v.punkte.length);
      v.punkte.push(i);
      v.lage.push(...l.map((x) => Math.min(1, Math.max(0, x))));
    }
    if (a.topologie) this.abschliessen([], a);
    this.verbiegungsDreiecke(v);
    return v;
  }

  /** Dreiecke an den Punkten der Verbiegung und den Ring darum neu sammeln (nach neuen Dreiecken) */
  private verbiegungsDreiecke(v: Verbiegung) {
    const innen = this.sterne(v.punkte);
    v.dreiecke = [...innen];
    const ecken = new Set<number>();
    for (const d of innen) for (let k = 0; k < 3; k++) ecken.add(this.idx[d * 3 + k]);
    v.anzeige = [...this.sterne(ecken)];
  }

  /**
   * Biegen mit Nadeln: die Punkte von `v` auf neue Lagen setzen (`neu[i·3…]` für `punkte[i]`).
   * Ohne Verfeinern: Die Biegung dehnt kaum, sie dreht und verschiebt nur.
   */
  punkteSetzen(v: Verbiegung, punkte: ArrayLike<number>, neu: ArrayLike<number>, flaechen = true): Aenderung {
    const p = this.pos;
    for (let i = 0; i < punkte.length; i++) {
      const q = punkte[i] * 3;
      p[q] = neu[i * 3];
      p[q + 1] = neu[i * 3 + 1];
      p[q + 2] = neu[i * 3 + 2];
    }
    // (ohne Flächen nur für die schnelle Vorschau beim Ziehen; danach einmal mit)
    if (flaechen) for (const d of v.dreiecke) this.flaecheRechnen(d);
    if (this.zug) this.zug.geaendert = true;
    else this.letztePos = null;
    return { dreiecke: new Set(v.anzeige), topologie: false };
  }

  // ------------------------------------------------------------ Bereich heben, senken, glätten

  /** Dreiecke des Bereichs */
  bereichDreiecke(): number[] {
    const r: number[] = [];
    for (let d = 0; d < this.nD; d++) if (this.maske[d]) r.push(d);
    return r;
  }

  /** Punkte der Dreiecke des Bereichs */
  bereichPunkte(): number[] {
    const marke = this.neueMarke();
    const r: number[] = [];
    for (let d = 0; d < this.nD; d++) {
      if (!this.maske[d]) continue;
      for (let k = 0; k < 3; k++) {
        const v = this.idx[d * 3 + k];
        if (this.marke[v] !== marke) {
          this.marke[v] = marke;
          r.push(v);
        }
      }
    }
    return r;
  }

  /** Richtung je Punkt zum Heben: Normale über die Dreiecke des Bereichs, etwas geglättet */
  private bereichNormalen(punkte: number[], glaettRunden = 2): Float64Array {
    const { fn, fa, idx } = this;
    const stelle = new Map<number, number>();
    punkte.forEach((v, i) => stelle.set(v, i));
    let n = new Float64Array(punkte.length * 3);
    punkte.forEach((v, i) => {
      for (const t of this.stern[v]) {
        if (!this.maske[t]) continue;
        for (let k = 0; k < 3; k++) n[i * 3 + k] += fn[t * 3 + k] * fa[t];
      }
    });
    const einheit = (a: Float64Array) => {
      for (let i = 0; i < punkte.length; i++) {
        const l = Math.hypot(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]) || 1;
        for (let k = 0; k < 3; k++) a[i * 3 + k] /= l;
      }
    };
    einheit(n);
    // Mit den Nachbarn mitteln: Scan-Rauschen soll beim Heben nicht wachsen
    for (let runde = 0; runde < glaettRunden; runde++) {
      const neu = new Float64Array(n);
      punkte.forEach((v, i) => {
        const gesehen = new Set<number>([v]);
        for (const t of this.stern[v]) {
          if (!this.maske[t]) continue;
          for (let k = 0; k < 3; k++) {
            const u = idx[t * 3 + k];
            if (gesehen.has(u)) continue;
            gesehen.add(u);
            const j = stelle.get(u);
            if (j === undefined) continue;
            for (let c = 0; c < 3; c++) neu[i * 3 + c] += n[j * 3 + c];
          }
        }
      });
      einheit(neu);
      n = neu;
    }
    return n;
  }

  /**
   * Gemalte Bereiche haben oft Stellen, an denen sich der Rand an einem Punkt selbst berührt
   * (zwei Flecken stoßen nur an einer Ecke aneinander), oder kleine nicht bemalte Inseln darin.
   * Beides schließt diese Funktion: an einer Berührstelle kommen die Dreiecke rundherum dazu,
   * kleine Inseln (höchstens ein Fünftel so groß wie der Bereich) werden mit markiert.
   * Gehört zum laufenden Zug (Rückgängig stellt den Bereich wieder her). Gibt zurück, wie viele
   * Dreiecke dazugekommen sind.
   */
  bereichBereinigen(): number {
    let dazu = 0;
    const setzen = (d: number) => {
      if (this.maske[d]) return;
      if (!dazu) this.topoMerken();
      this.maske[d] = 1;
      dazu++;
    };
    // 1. Berührstellen: Punkte, von denen mehr als eine Randkante ausgeht. Rund um den Punkt
    //    wechseln sich markierte und freie Fächer ab; alle freien Fächer außer dem größten
    //    (nach Winkel am Punkt) kommen dazu, dann hängt der Bereich dort in einem Stück. So
    //    wächst er nur wenig, auch an einem Fächer mit langen Dreiecken (z. B. ein Boden).
    const { idx, pos } = this;
    const winkelBei = (t: number, v: number) => {
      const o = t * 3;
      const k = idx[o] === v ? 0 : idx[o + 1] === v ? 1 : 2;
      const p = idx[o + ((k + 1) % 3)];
      const q = idx[o + ((k + 2) % 3)];
      const a = [0, 1, 2].map((c) => pos[p * 3 + c] - pos[v * 3 + c]);
      const b = [0, 1, 2].map((c) => pos[q * 3 + c] - pos[v * 3 + c]);
      const l = Math.hypot(a[0], a[1], a[2]) * Math.hypot(b[0], b[1], b[2]);
      return l > 0 ? Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / l))) : 0;
    };
    for (let runde = 0; runde < 40; runde++) {
      const vorher = dazu;
      const rand = this.bereichRand();
      const zahl = new Map<number, number>();
      for (let i = 0; i < rand.length; i += 3) zahl.set(rand[i], (zahl.get(rand[i]) ?? 0) + 1);
      for (const [v, n] of zahl) {
        if (n < 2) continue;
        const frei = this.stern[v].filter((d) => !this.maske[d]);
        // Freie Fächer: freie Dreiecke um v, die eine Kante mit v teilen
        const faecher: { ds: number[]; winkel: number }[] = [];
        const drin = new Set<number>();
        for (const d0 of frei) {
          if (drin.has(d0)) continue;
          const f = { ds: [d0], winkel: 0 };
          drin.add(d0);
          for (let i = 0; i < f.ds.length; i++) {
            const t = f.ds[i];
            f.winkel += winkelBei(t, v);
            for (let k = 0; k < 3; k++) {
              const w = idx[t * 3 + k];
              if (w === v) continue;
              for (const u of frei) {
                if (drin.has(u)) continue;
                const o = u * 3;
                if (idx[o] === w || idx[o + 1] === w || idx[o + 2] === w) {
                  drin.add(u);
                  f.ds.push(u);
                }
              }
            }
          }
          faecher.push(f);
        }
        faecher.sort((x, y) => y.winkel - x.winkel);
        // Nur ein freier Fächer (offener Rand o. Ä.): dann alles rundherum
        const dazuFaecher = faecher.length > 1 ? faecher.slice(1) : faecher;
        for (const f of dazuFaecher) for (const d of f.ds) setzen(d);
      }
      // Nichts mehr dazu (keine Berührstelle mehr, oder eine am offenen Rand des Netzes)
      if (dazu === vorher) break;
    }
    // 2. Kleine Inseln: nicht markierte Stücke am Rand des Bereichs, die klein sind. Gesucht
    //    wird nur von den Randkanten aus und höchstens bis zur Grenzgröße (große Modelle).
    const { fa } = this;
    let flaecheBereich = 0;
    for (let d = 0; d < this.nD; d++) if (this.maske[d]) flaecheBereich += fa[d];
    if (flaecheBereich > 0) {
      const grenze = 0.2 * flaecheBereich;
      // 0 = noch nicht gesehen, 1 = in einer kleinen Insel, 2 = gehört zu einem großen Stück
      const stand = new Map<number, number>();
      const rand = this.bereichRand();
      for (let i = 0; i < rand.length; i += 3) {
        const t0 = this.draussenAn(rand[i], rand[i + 1]);
        if (t0 < 0 || stand.has(t0)) continue;
        const liste = [t0];
        stand.set(t0, 1);
        let flaeche = 0;
        let gross = false;
        for (let j = 0; j < liste.length && !gross; j++) {
          const t = liste[j];
          flaeche += fa[t];
          if (flaeche > grenze) gross = true;
          for (let k = 0; k < 3 && !gross; k++) {
            const a = idx[t * 3 + k];
            const b = idx[t * 3 + ((k + 1) % 3)];
            for (const u of this.stern[a]) {
              if (u === t || this.maske[u]) continue;
              const o = u * 3;
              if (idx[o] !== b && idx[o + 1] !== b && idx[o + 2] !== b) continue;
              const st = stand.get(u);
              if (st === 2) {
                gross = true;
                break;
              }
              if (st === undefined) {
                stand.set(u, 1);
                liste.push(u);
              }
            }
          }
        }
        if (gross) for (const t of liste) stand.set(t, 2);
        else for (const t of liste) setzen(t);
      }
    }
    return dazu;
  }

  /** Randkanten des Bereichs, gerichtet wie im Dreieck des Bereichs: [a, b, Dreieck] je Kante */
  bereichRand(): number[] {
    const r: number[] = [];
    const { idx } = this;
    for (let t = 0; t < this.nD; t++) {
      if (!this.maske[t]) continue;
      for (let k = 0; k < 3; k++) {
        const a = idx[t * 3 + k];
        const b = idx[t * 3 + ((k + 1) % 3)];
        let innen = false;
        for (const u of this.stern[a]) {
          if (u === t || !this.maske[u]) continue;
          const o = u * 3;
          if (idx[o] === b || idx[o + 1] === b || idx[o + 2] === b) {
            innen = true;
            break;
          }
        }
        if (!innen) r.push(a, b, t);
      }
    }
    return r;
  }

  /** Mittlere Richtung des Bereichs (flächengewichtete Normale), für gerades Extrudieren */
  bereichRichtung(): V3 {
    const { fn, fa } = this;
    const r = [0, 0, 0];
    for (let t = 0; t < this.nD; t++) {
      if (!this.maske[t]) continue;
      for (let k = 0; k < 3; k++) r[k] += fn[t * 3 + k] * fa[t];
    }
    const l = Math.hypot(r[0], r[1], r[2]);
    return l > 1e-12 ? [r[0] / l, r[1] / l, r[2] / l] : [0, 0, 1];
  }

  /** gerade: alle Punkte wandern in dieselbe Richtung (mittlere Normale), sonst jeder entlang seiner Fläche */
  private hubBauen(punkte: number[], gewicht: number[], lmax: number, gerade = false): Hub {
    let n: ArrayLike<number>;
    if (gerade) {
      const r = this.bereichRichtung();
      const a = new Float64Array(punkte.length * 3);
      for (let i = 0; i < punkte.length; i++) a.set(r, i * 3);
      n = a;
    } else n = this.bereichNormalen(punkte);
    const start: number[] = [];
    const stelle = new Map<number, number>();
    punkte.forEach((v, i) => {
      start.push(this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2]);
      stelle.set(v, i);
    });
    return { punkte, gewicht, richtung: Array.from(n), start, stelle, lmax, h: 0 };
  }

  /**
   * Harte Kante: der Bereich bekommt eigene Randpunkte, dazwischen eine Wand (anfangs ohne
   * Höhe). Danach hebt `hubSetzen` den Bereich wie einen Deckel. Fehlertext, wenn der Rand
   * sich an einer Ecke selbst berührt.
   */
  extrudieren(a: Aenderung, gerade = false): Hub | string {
    if (this.bereichBereinigen()) for (let d = 0; d < this.nD; d++) if (this.maske[d]) a.dreiecke.add(d);
    const rand = this.bereichRand();
    if (rand.length === 0) return 'Der Bereich hat keinen Rand (er ist das ganze Teil).';
    const aus = new Map<number, number>();
    for (let i = 0; i < rand.length; i += 3) {
      if (aus.has(rand[i])) return 'Der Rand des Bereichs berührt sich an einer Ecke selbst. Markier die Stelle etwas großzügiger (oder setz die Punkte weiter auseinander).';
      aus.set(rand[i], i);
    }
    this.topoMerken();
    // Eigene Randpunkte für den Bereich
    const neu = new Map<number, number>();
    for (const u of aus.keys()) {
      this.platzP(this.nP + 1);
      const v = this.nP++;
      for (let k = 0; k < 3; k++) this.pos[v * 3 + k] = this.pos[u * 3 + k];
      this.marke[v] = 0;
      this.stern[v] = [];
      neu.set(u, v);
    }
    const nDvorher = this.nD;
    for (let t = 0; t < nDvorher; t++) {
      if (!this.maske[t]) continue;
      for (let k = 0; k < 3; k++) {
        const v = neu.get(this.idx[t * 3 + k]);
        if (v !== undefined) this.idx[t * 3 + k] = v;
        a.dreiecke.add(t);
      }
    }
    // Wand: je Randkante u→v (im Bereich) zwei Dreiecke (u, v, v'), (u, v', u')
    for (let i = 0; i < rand.length; i += 3) {
      const [u, v, t] = [rand[i], rand[i + 1], rand[i + 2]];
      const u2 = neu.get(u)!;
      const v2 = neu.get(v)!;
      this.platzD(this.nD + 2);
      for (const tri of [
        [u, v, v2],
        [u, v2, u2],
      ]) {
        const d = this.nD++;
        this.idx.set(tri, d * 3);
        this.fil[d] = this.fil[t];
        this.maske[d] = 0;
        if (this.scan) for (let k = 0; k < 3; k++) this.scan[d * 3 + k] = this.scan[t * 3 + k];
        a.dreiecke.add(d);
      }
    }
    a.topologie = true;
    this.sternBauen();
    for (const d of a.dreiecke) this.flaecheRechnen(d);
    const punkte = this.bereichPunkte();
    const hub = this.hubBauen(
      punkte,
      punkte.map(() => 1),
      Infinity,
      gerade,
    );
    this.abschliessen([...neu.keys()], a);
    return hub;
  }

  /**
   * Weiche Kante: am Rand bleibt alles, wo es ist, nach innen steigt der Bereich auf
   * `uebergang` mm sanft an. Vorher wird das Netz dort fein genug gemacht.
   */
  weichVorbereiten(uebergang: number, a: Aenderung, gerade = false): Hub | null {
    const lmax = Math.max(KANTE_MIN * 2, uebergang / 4);
    // Netz am Rand verfeinern (bis zur Breite des Übergangs)
    let abstand = this.randAbstand();
    if (!abstand) return null;
    const nah = (d: number) => {
      if (!this.maske[d]) return false;
      for (let k = 0; k < 3; k++) if ((abstand!.get(this.idx[d * 3 + k]) ?? Infinity) < uebergang * 1.2) return true;
      return false;
    };
    const start = this.bereichDreiecke().filter(nah);
    const nDvorher = this.nD;
    // neue Punkte bekommen den Abstand ihrer Kante (gemittelt), das reicht zum Weiterteilen
    this.verfeinern(start, lmax, a, (d) => this.maske[d] === 1 && nah(d), (m, x, y) => {
      abstand!.set(m, ((abstand!.get(x) ?? 0) + (abstand!.get(y) ?? 0)) / 2);
    });
    if (this.nD !== nDvorher) abstand = this.randAbstand()!;
    const punkte = [...abstand.keys()];
    let weit = 0;
    for (const d of abstand.values()) weit = Math.max(weit, d);
    const breite = Math.max(1e-6, Math.min(uebergang, weit));
    const gewicht = punkte.map((v) => {
      const t = Math.min(1, abstand!.get(v)! / breite);
      return t * t * (3 - 2 * t);
    });
    if (a.topologie) this.abschliessen([], a);
    return this.hubBauen(punkte, gewicht, lmax, gerade);
  }

  /** Abstand jedes Bereichspunkts zum Rand (über die Kanten im Bereich), null ohne Rand */
  private randAbstand(): Map<number, number> | null {
    const rand = this.bereichRand();
    if (rand.length === 0) return null;
    const abstand = new Map<number, number>();
    const heap = new Haufen();
    for (let i = 0; i < rand.length; i += 3) {
      for (const v of [rand[i], rand[i + 1]]) {
        if (abstand.get(v) === 0) continue;
        abstand.set(v, 0);
        heap.rein(v, 0);
      }
    }
    const { pos: p, idx } = this;
    const fertig = new Set<number>();
    while (heap.laenge) {
      const [v, d] = heap.raus();
      if (fertig.has(v)) continue;
      fertig.add(v);
      for (const t of this.stern[v]) {
        if (!this.maske[t]) continue;
        for (let k = 0; k < 3; k++) {
          const u = idx[t * 3 + k];
          if (fertig.has(u)) continue;
          const nd = d + Math.hypot(p[u * 3] - p[v * 3], p[u * 3 + 1] - p[v * 3 + 1], p[u * 3 + 2] - p[v * 3 + 2]);
          if (nd < (abstand.get(u) ?? Infinity)) {
            abstand.set(u, nd);
            heap.rein(u, nd);
          }
        }
      }
    }
    return abstand;
  }

  /** Bereich auf Höhe h (mm) heben, negativ senken */
  hubSetzen(hub: Hub, h: number): Aenderung {
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    const p = this.pos;
    for (let i = 0; i < hub.punkte.length; i++) {
      const v = hub.punkte[i];
      const s = h * hub.gewicht[i];
      for (let k = 0; k < 3; k++) p[v * 3 + k] = hub.start[i * 3 + k] + hub.richtung[i * 3 + k] * s;
    }
    hub.h = h;
    for (const d of this.sterne(hub.punkte)) this.flaecheRechnen(d);
    if (hub.lmax < Infinity) {
      this.verfeinern(this.sterne(hub.punkte), hub.lmax, a, (d) => this.maske[d] === 1, (m, x, y) => {
        const ix = hub.stelle.get(x);
        const iy = hub.stelle.get(y);
        if (ix === undefined && iy === undefined) return;
        const w = ((ix === undefined ? 0 : hub.gewicht[ix]) + (iy === undefined ? 0 : hub.gewicht[iy])) / 2;
        const r = [0, 0, 0];
        for (let k = 0; k < 3; k++) r[k] = (ix === undefined ? 0 : hub.richtung[ix * 3 + k]) + (iy === undefined ? 0 : hub.richtung[iy * 3 + k]);
        const l = Math.hypot(r[0], r[1], r[2]) || 1;
        hub.stelle.set(m, hub.punkte.length);
        hub.punkte.push(m);
        hub.gewicht.push(w);
        for (let k = 0; k < 3; k++) {
          hub.richtung.push(r[k] / l);
          hub.start.push(this.pos[m * 3 + k] - (r[k] / l) * h * w);
        }
      });
    }
    this.abschliessen(hub.punkte, a);
    return a;
  }

  /** Bereich glätten (der Rand bleibt fest): `runden` Durchgänge, ohne dass er schrumpft */
  bereichGlaetten(staerke: number, runden: number): Aenderung {
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    const punkte = this.bereichPunkte().filter((v) => this.innen(v));
    if (punkte.length === 0) return a;
    const { pos: p, idx } = this;
    const nachbarn = punkte.map((v) => {
      const n = new Set<number>();
      for (const t of this.stern[v]) for (let k = 0; k < 3; k++) n.add(idx[t * 3 + k]);
      n.delete(v);
      return [...n];
    });
    const neu = new Float64Array(punkte.length * 3);
    const schritt = (f: number) => {
      for (let i = 0; i < punkte.length; i++) {
        const v = punkte[i];
        const nb = nachbarn[i];
        for (let k = 0; k < 3; k++) {
          let s = 0;
          for (const u of nb) s += p[u * 3 + k];
          neu[i * 3 + k] = p[v * 3 + k] + (nb.length ? (s / nb.length - p[v * 3 + k]) * f : 0);
        }
      }
      for (let i = 0; i < punkte.length; i++) for (let k = 0; k < 3; k++) p[punkte[i] * 3 + k] = neu[i * 3 + k];
    };
    // Taubin: abwechselnd glätten und etwas zurück aufblähen
    for (let r = 0; r < runden; r++) {
      schritt(staerke);
      schritt(-staerke * 1.06);
    }
    this.abschliessen(punkte, a);
    return a;
  }

  // ------------------------------------------------------------ Bereich reparieren

  /**
   * Ebnen: alle Punkte im Bereich auf die Ebene legen, die am besten durch den Rand passt
   * (der Rand bleibt, wo er ist). Für Dellen und Beulen in ebenen Flächen. Fehlertext, wenn
   * der Bereich keinen Rand hat oder der Rand auf einer Linie liegt.
   */
  bereichEbnen(): Aenderung | string {
    const rand = this.bereichRand();
    if (rand.length === 0) return 'Der Bereich hat keinen Rand (er ist das ganze Teil).';
    const p = this.pos;
    // Randpunkte, gewichtet mit der halben Länge ihrer Randkanten
    const gewicht = new Map<number, number>();
    for (let i = 0; i < rand.length; i += 3) {
      const [u, v] = [rand[i], rand[i + 1]];
      const l = Math.hypot(p[u * 3] - p[v * 3], p[u * 3 + 1] - p[v * 3 + 1], p[u * 3 + 2] - p[v * 3 + 2]) / 2;
      gewicht.set(u, (gewicht.get(u) ?? 0) + l);
      gewicht.set(v, (gewicht.get(v) ?? 0) + l);
    }
    const ebene = ebeneDurch([...gewicht].map(([v, w]) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2], w]));
    if (!ebene) return 'Der Rand liegt fast auf einer Linie, da passt keine Ebene. Setz die Punkte rundherum.';
    const [n, c] = ebene;
    // Normale zur Außenseite des Bereichs drehen (nur fürs Verständnis, die Lage hängt nicht davon ab)
    const r = this.bereichRichtung();
    if (n[0] * r[0] + n[1] * r[1] + n[2] * r[2] < 0) for (let k = 0; k < 3; k++) n[k] = -n[k];
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    const alle = this.bereichPunkte();
    const punkte = alle.filter((v) => this.innen(v));
    // Lage in der Ebene (u, v): Randpunkte nur gedacht projiziert, sie bleiben, wo sie sind
    const e1: number[] = Math.abs(n[0]) < 0.9 ? [0, n[2], -n[1]] : [-n[2], 0, n[0]];
    const l1 = Math.hypot(e1[0], e1[1], e1[2]);
    for (let k = 0; k < 3; k++) e1[k] /= l1;
    const e2 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
    const uv = new Map<number, [number, number]>();
    for (const v of alle) {
      const d = [p[v * 3] - c[0], p[v * 3 + 1] - c[1], p[v * 3 + 2] - c[2]];
      uv.set(v, [d[0] * e1[0] + d[1] * e1[1] + d[2] * e1[2], d[0] * e2[0] + d[1] * e2[1] + d[2] * e2[2]]);
    }
    // Senkrecht draufgeschoben klappen Dreiecke um, wo die Fläche über die Ebene hinaus
    // gewölbt ist (mehr als eine Halbkugel, Beulen im Scan). Dann die Punkte innen in der
    // Ebene ausgleichen, bis keins mehr umgeklappt ist (Tutte: jeder Punkt in die Mitte seiner
    // Nachbarn, das ergibt bei einem Rand ohne Einbuchtungen nie umgeklappte Dreiecke).
    if (this.umgeklappt(uv) > 0) {
      const nachbarn = new Map<number, number[]>();
      let arbeit = 1;
      for (const v of punkte) {
        const m = new Set<number>();
        for (const t of this.stern[v]) for (let k = 0; k < 3; k++) m.add(this.idx[t * 3 + k]);
        m.delete(v);
        nachbarn.set(v, [...m]);
        arbeit += m.size;
      }
      // Rechenzeit begrenzen (große Bereiche: weniger Runden)
      const runden = Math.max(100, Math.min(2000, Math.floor(4e7 / arbeit)));
      for (let runde = 0; runde < runden; runde++) {
        for (const v of punkte) {
          const nb = nachbarn.get(v)!;
          let su = 0;
          let sv = 0;
          for (const w of nb) {
            const q = uv.get(w)!;
            su += q[0];
            sv += q[1];
          }
          uv.set(v, [su / nb.length, sv / nb.length]);
        }
        if (runde % 25 === 24 && this.umgeklappt(uv) === 0) break;
      }
    }
    for (const v of punkte) {
      const [u, w] = uv.get(v)!;
      for (let k = 0; k < 3; k++) p[v * 3 + k] = c[k] + u * e1[k] + w * e2[k];
    }
    this.abschliessen(punkte, a);
    return a;
  }

  /** Wie viele Dreiecke im Bereich sind in der Ebene (u, v) umgeklappt oder zusammengefallen? */
  private umgeklappt(uv: Map<number, [number, number]>): number {
    let n = 0;
    for (let d = 0; d < this.nD; d++) {
      if (!this.maske[d]) continue;
      const a = uv.get(this.idx[d * 3])!;
      const b = uv.get(this.idx[d * 3 + 1])!;
      const c = uv.get(this.idx[d * 3 + 2])!;
      const flaeche = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (!(flaeche > 1e-9)) n++;
    }
    return n;
  }

  /** Dreiecke rund um den Bereich (außerhalb) bis zur Tiefe `tiefe`, über die Kanten gemessen */
  private ringUm(rand: number[], tiefe: number): Set<number> {
    const p = this.pos;
    const { idx } = this;
    const abstand = new Map<number, number>();
    const heap = new Haufen();
    for (let i = 0; i < rand.length; i += 3) {
      for (const v of [rand[i], rand[i + 1]]) {
        if (abstand.get(v) === 0) continue;
        abstand.set(v, 0);
        heap.rein(v, 0);
      }
    }
    const fertig = new Set<number>();
    const ring = new Set<number>();
    while (heap.laenge) {
      const [v, d] = heap.raus();
      if (fertig.has(v)) continue;
      fertig.add(v);
      for (const t of this.stern[v]) {
        if (this.maske[t]) continue;
        ring.add(t);
        for (let k = 0; k < 3; k++) {
          const u = idx[t * 3 + k];
          if (fertig.has(u)) continue;
          const nd = d + Math.hypot(p[u * 3] - p[v * 3], p[u * 3 + 1] - p[v * 3 + 1], p[u * 3 + 2] - p[v * 3 + 2]);
          if (nd <= tiefe && nd < (abstand.get(u) ?? Infinity)) {
            abstand.set(u, nd);
            heap.rein(u, nd);
          }
        }
      }
    }
    return ring;
  }

  /**
   * Ecke ergänzen: die ebenen Flächen rund um den Bereich (bis zu drei) suchen und so
   * verlängern, dass sie sich wieder in einer scharfen Kante oder Ecke treffen. Der Bereich
   * wird dafür fein unterteilt, dann wandert jeder Punkt entlang seiner (geglätteten)
   * Normale bis auf die verlängerten Flächen. Geht für außen liegende (konvexe) und innen
   * liegende (konkave) Ecken. Fehlertext, wenn rundum keine ebenen Flächen sind.
   */
  bereichEckeErgaenzen(): { a: Aenderung; flaechen: number; profil?: boolean } | string {
    const rand = this.bereichRand();
    if (rand.length === 0) return 'Der Bereich hat keinen Rand (er ist das ganze Teil).';
    const p = this.pos;
    const { idx, fn, fa } = this;
    // Größe des Bereichs
    let diag = 0;
    {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (const v of this.bereichPunkte()) {
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], p[v * 3 + k]);
          max[k] = Math.max(max[k], p[v * 3 + k]);
        }
      }
      diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    }
    if (!(diag > 0)) return 'Der Bereich ist zu klein.';
    // Ring außerhalb des Bereichs: Dreiecke bis zur Tiefe `tiefe` (über die Kanten gemessen)
    const tiefe = Math.min(8, Math.max(1.5, diag * 0.3));
    const ring = this.ringUm(rand, tiefe);
    const ringListe = [...ring].filter((t) => fa[t] > 1e-9);
    let ringFlaeche = 0;
    for (const t of ringListe) ringFlaeche += fa[t];
    if (ringFlaeche <= 0) return 'Um den Bereich herum ist keine Fläche.';
    // Ebene Flächen im Ring: Dreiecke mit fast gleicher Normale und Lage zusammenfassen
    const schwer = (t: number): V3 => {
      const [a, b, c] = [idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]];
      return [(p[a * 3] + p[b * 3] + p[c * 3]) / 3, (p[a * 3 + 1] + p[b * 3 + 1] + p[c * 3 + 1]) / 3, (p[a * 3 + 2] + p[b * 3 + 2] + p[c * 3 + 2]) / 3];
    };
    const WINKEL = Math.cos((15 * Math.PI) / 180);
    const lageTol = Math.max(0.2, diag * 0.03);
    const sortiert = ringListe.slice().sort((x, y) => fa[y] - fa[x]);
    const gruppe = new Map<number, number>();
    const flaechen: { n: [number, number, number]; d: number; flaeche: number; mitte: [number, number, number] }[] = [];
    for (const t0 of sortiert) {
      if (gruppe.has(t0)) continue;
      const n0: V3 = [fn[t0 * 3], fn[t0 * 3 + 1], fn[t0 * 3 + 2]];
      const s0 = schwer(t0);
      const d0 = n0[0] * s0[0] + n0[1] * s0[1] + n0[2] * s0[2];
      const nr = flaechen.length;
      const n: [number, number, number] = [0, 0, 0];
      const mitte: [number, number, number] = [0, 0, 0];
      let flaeche = 0;
      for (const t of sortiert) {
        if (gruppe.has(t)) continue;
        const dot = fn[t * 3] * n0[0] + fn[t * 3 + 1] * n0[1] + fn[t * 3 + 2] * n0[2];
        if (dot < WINKEL) continue;
        const st = schwer(t);
        if (Math.abs(n0[0] * st[0] + n0[1] * st[1] + n0[2] * st[2] - d0) > lageTol) continue;
        gruppe.set(t, nr);
        for (let k = 0; k < 3; k++) {
          n[k] += fn[t * 3 + k] * fa[t];
          mitte[k] += st[k] * fa[t];
        }
        flaeche += fa[t];
      }
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      for (let k = 0; k < 3; k++) {
        n[k] /= l;
        mitte[k] /= flaeche;
      }
      flaechen.push({ n, d: n[0] * mitte[0] + n[1] * mitte[1] + n[2] * mitte[2], flaeche, mitte });
    }
    const gross = flaechen.filter((f) => f.flaeche >= ringFlaeche * 0.08).sort((x, y) => y.flaeche - x.flaeche);
    // Flächen, die weniger als 25° auseinander liegen, sind dieselbe (leicht geknickte) Fläche:
    // dort gibt es keine Kante zu ergänzen, die kleinere zählt zur größeren
    const behalten: typeof gross = [];
    const KNICK = Math.cos((25 * Math.PI) / 180);
    for (const f of gross) {
      const gleich = behalten.find((g) => f.n[0] * g.n[0] + f.n[1] * g.n[1] + f.n[2] * g.n[2] > KNICK);
      if (gleich) gleich.flaeche += f.flaeche;
      else if (behalten.length < 3) behalten.push(f);
    }
    let abgedeckt = 0;
    for (const f of behalten) abgedeckt += f.flaeche;
    // Zuerst: Querschnitt von daneben fortsetzen (Kanten mit Rundungen, Buchstaben). Wenn die Form
    // dafür nicht passt oder sich dabei nichts ändert (z. B. Würfelecke): ebene Flächen verlängern.
    {
      const profil = this.profilFortsetzen(this.ringUm(rand, Math.min(4, Math.max(1.5, diag * 0.12))), diag);
      if (profil) return { a: profil, flaechen: 0, profil: true };
    }
    if (behalten.length === 0 || abgedeckt < ringFlaeche * 0.7) {
      return 'Rund um den Bereich sind keine ebenen Flächen. „Ecke ergänzen“ geht bei glatten, ebenen Flächen wie an Buchstaben oder Kästen; bei Scans hilft eher Glätten.';
    }
    // Außen- oder Innenecke? Liegt die Mitte der anderen Fläche hinter (außen) oder vor (innen) der Ebene?
    let aussen = 0;
    let innen = 0;
    for (const f of behalten) {
      for (const g of behalten) {
        if (f === g) continue;
        const dot = f.n[0] * g.n[0] + f.n[1] * g.n[1] + f.n[2] * g.n[2];
        if (dot > 0.97) return 'Rund um den Bereich liegen zwei Flächen fast parallel übereinander (eine Stufe). Setz den Bereich so, dass nur die Ecke drin ist.';
        const s = f.n[0] * g.mitte[0] + f.n[1] * g.mitte[1] + f.n[2] * g.mitte[2] - f.d;
        if (s < 0) aussen++;
        else innen++;
      }
    }
    if (aussen && innen) return 'Hier treffen außen und innen liegende Kanten zusammen. Setz den Bereich kleiner, so dass nur eine Kante oder Ecke drin ist.';
    const konvex = innen === 0;
    // Bereich fein unterteilen, damit die Kante scharf wird
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    const lmax = Math.min(1, Math.max(0.25, diag / 40));
    this.verfeinern(this.bereichDreiecke(), lmax, a, (d) => this.maske[d] === 1);
    if (a.topologie) this.abschliessen([], a);
    // Das Verfeinern kann die Puffer vergrößert haben
    const q = this.pos;
    const punkte = this.bereichPunkte().filter((v) => this.innen(v));
    const normalen = this.bereichNormalen(punkte, 6);
    // F < 0 im Körper: Außenecke = Schnitt der Halbräume (größter Abstand zählt), Innenecke = Vereinigung (kleinster)
    const F = (x: number, y: number, z: number) => {
      let w = konvex ? -Infinity : Infinity;
      for (const f of behalten) {
        const s = f.n[0] * x + f.n[1] * y + f.n[2] * z - f.d;
        w = konvex ? Math.max(w, s) : Math.min(w, s);
      }
      return w;
    };
    const weit = diag * 1.5;
    // Weiter als so weit darf kein Punkt wandern, sonst passt die Ecke nicht zur Stelle
    const grenze = Math.max(1, diag * 0.25);
    const ziele: [number, number, number, number][] = [];
    let zuWeit = 0;
    punkte.forEach((v, i) => {
      const x = q[v * 3],
        y = q[v * 3 + 1],
        z = q[v * 3 + 2];
      const dx = normalen[i * 3],
        dy = normalen[i * 3 + 1],
        dz = normalen[i * 3 + 2];
      const bei = (t: number) => F(x + dx * t, y + dy * t, z + dz * t);
      // Nullstelle entlang der Normale, vom aktuellen Punkt aus nach beiden Seiten
      let lo = -weit,
        hi = weit;
      if (bei(lo) > 0 || bei(hi) < 0) return;
      for (let k = 0; k < 50; k++) {
        const m = (lo + hi) / 2;
        if (bei(m) > 0) hi = m;
        else lo = m;
      }
      const t = (lo + hi) / 2;
      if (Math.abs(t) > grenze) {
        zuWeit++;
        return;
      }
      ziele.push([v, x + dx * t, y + dy * t, z + dz * t]);
    });
    if (zuWeit > 0.02 * punkte.length) {
      // Nur verfeinert, Form unverändert: das darf als Schritt bleiben, ist aber nicht nötig
      return 'Die verlängerten Flächen passen hier nicht zusammen (die Punkte müssten zu weit wandern). Zieh den Bereich enger um die kaputte Kante, so dass rundherum noch ein Stück heile Fläche liegt.';
    }
    const bewegt: number[] = [];
    for (const [v, x, y, z] of ziele) {
      q[v * 3] = x;
      q[v * 3 + 1] = y;
      q[v * 3 + 2] = z;
      bewegt.push(v);
    }
    this.abschliessen(bewegt, a);
    return { a, flaechen: behalten.length };
  }

  /**
   * Profil fortsetzen: Bleibt die Form rund um den Bereich entlang einer Richtung gleich
   * (Wände und Kanten von Buchstaben, Leisten, Zylinder), wird der Querschnitt von neben dem
   * Bereich über den Bereich gelegt, samt Rundungen. Die Punkte im Bereich werden dafür auf
   * das Profil verteilt (gleichmäßig wie bei Tutte, damit nichts umklappt). null, wenn die
   * Form rundum nicht so gebaut ist; dann ist am Netz noch nichts geändert.
   */
  private profilFortsetzen(ring: Set<number>, diag: number): Aenderung | null {
    const { fn, fa } = this;
    // Ring und Bereich zusammen: der Bereich ist oft großzügig gezogen und zum großen Teil heil
    const ringListe = [...ring, ...this.bereichDreiecke()].filter((t) => fa[t] > 1e-9);
    let ringFlaeche = 0;
    for (const t of ringListe) ringFlaeche += fa[t];
    if (ringFlaeche <= 0) return null;
    // 1. Richtung e, entlang der sich die Form nicht ändert: senkrecht zu (fast) allen Normalen im Ring
    const toepfe = new Map<string, number[]>();
    for (const t of ringListe) {
      const n = [fn[t * 3], fn[t * 3 + 1], fn[t * 3 + 2]];
      const schluessel = n.map((x) => Math.round(x * 4)).join(',');
      const g = toepfe.get(schluessel) ?? [0, 0, 0, 0];
      for (let k = 0; k < 3; k++) g[k] += n[k] * fa[t];
      g[3] += fa[t];
      toepfe.set(schluessel, g);
    }
    const gruppen = [...toepfe.values()]
      .filter((g) => g[3] > ringFlaeche * 0.01)
      .sort((x, y) => y[3] - x[3])
      .slice(0, 16)
      .map((g) => {
        const l = Math.hypot(g[0], g[1], g[2]) || 1;
        return [g[0] / l, g[1] / l, g[2] / l];
      });
    const traeger = (e: number[], tol: number) => {
      let s = 0;
      for (const t of ringListe) if (Math.abs(fn[t * 3] * e[0] + fn[t * 3 + 1] * e[1] + fn[t * 3 + 2] * e[2]) < tol) s += fa[t];
      return s;
    };
    let e: number[] | null = null;
    let bester = 0;
    for (let i = 0; i < gruppen.length; i++) {
      for (let j = i + 1; j < gruppen.length; j++) {
        const [a, b] = [gruppen[i], gruppen[j]];
        if (Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) > 0.97) continue;
        const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        const l = Math.hypot(c[0], c[1], c[2]);
        const kand = [c[0] / l, c[1] / l, c[2] / l];
        const s = traeger(kand, 0.12);
        if (s > bester) {
          bester = s;
          e = kand;
        }
      }
    }
    if (!e) return null;
    // Genauer: kleinster Eigenvektor der Normalen, die die Richtung tragen
    {
      const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      let summe = 0;
      for (const t of ringListe) {
        const n = [fn[t * 3], fn[t * 3 + 1], fn[t * 3 + 2]];
        if (Math.abs(n[0] * e[0] + n[1] * e[1] + n[2] * e[2]) >= 0.2) continue;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[r * 3 + c] += fa[t] * n[r] * n[c];
        summe += fa[t];
      }
      const { werte, vektoren } = eigen3(m);
      // Nur eine Normale (ebene Fläche): das macht die Ebene besser
      if (!(werte[1] > 0.05 * summe)) return null;
      const v = vektoren[0];
      const l = Math.hypot(v[0], v[1], v[2]) || 1;
      e = [v[0] / l, v[1] / l, v[2] / l];
    }
    if (traeger(e, 0.12) < 0.6 * ringFlaeche) return null;
    // 2. Querschnitte quer zu e durch den Bereich und knapp daneben
    const ea = Math.abs(e[0]) < 0.9 ? [0, e[2], -e[1]] : [-e[2], 0, e[0]];
    const la = Math.hypot(ea[0], ea[1], ea[2]);
    for (let k = 0; k < 3; k++) ea[k] /= la;
    const eb = [e[1] * ea[2] - e[2] * ea[1], e[2] * ea[0] - e[0] * ea[2], e[0] * ea[1] - e[1] * ea[0]];
    // this.pos jedes Mal neu lesen: das Verfeinern kann die Puffer vergrößern
    const sVon = (v: number) => this.pos[v * 3] * e![0] + this.pos[v * 3 + 1] * e![1] + this.pos[v * 3 + 2] * e![2];
    const abVon = (v: number): [number, number] => {
      const q = this.pos;
      return [q[v * 3] * ea[0] + q[v * 3 + 1] * ea[1] + q[v * 3 + 2] * ea[2], q[v * 3] * eb[0] + q[v * 3 + 1] * eb[1] + q[v * 3 + 2] * eb[2]];
    };
    const vorher = this.bereichPunkte();
    let smin = Infinity;
    let smax = -Infinity;
    const fmin = [Infinity, Infinity];
    const fmax = [-Infinity, -Infinity];
    const mitte = [0, 0];
    for (const v of vorher) {
      const s = sVon(v);
      smin = Math.min(smin, s);
      smax = Math.max(smax, s);
      const q = abVon(v);
      for (let k = 0; k < 2; k++) {
        fmin[k] = Math.min(fmin[k], q[k]);
        fmax[k] = Math.max(fmax[k], q[k]);
        mitte[k] += q[k] / vorher.length;
      }
    }
    const fenster = Math.hypot(fmax[0] - fmin[0], fmax[1] - fmin[1]);
    const rand2 = Math.max(1.5, 0.15 * fenster);
    const imFenster = (q: number[]) => q[0] > fmin[0] - rand2 && q[0] < fmax[0] + rand2 && q[1] > fmin[1] - rand2 && q[1] < fmax[1] + rand2;
    // Nur Dreiecke in der Nähe ansehen
    const kandidaten: number[] = [];
    {
      const { idx } = this;
      for (let t = 0; t < this.nD; t++) {
        if (this.fa[t] <= 1e-12) continue;
        let nah = false;
        for (let k = 0; k < 3 && !nah; k++) {
          const v = idx[t * 3 + k];
          const s = sVon(v);
          if (s < smin - 3 || s > smax + 3) continue;
          if (imFenster(abVon(v))) nah = true;
        }
        if (nah) kandidaten.push(t);
      }
    }
    // Randpunkte des Bereichs liegen auf der heilen Fläche: an ihnen erkennt man das richtige Stück Profil
    const randPunkte = new Set<number>();
    {
      const r = this.bereichRand();
      for (let i = 0; i < r.length; i += 3) randPunkte.add(r[i]);
    }
    const anker: [number, number][] = [];
    {
      const liste = [...randPunkte];
      const schritt = Math.max(1, Math.floor(liste.length / 150));
      for (let i = 0; i < liste.length; i += schritt) anker.push(abVon(liste[i]));
    }
    const h = Math.max(0.25, (smax - smin) / 80);
    const schnitte: { s: number; pr: Profil }[] = [];
    for (let s = smin - 2 * h; s <= smax + 2.01 * h; s += h) {
      const pr = this.querschnitt(sVon, abVon, s, e, imFenster, mitte, kandidaten, anker);
      if (pr) schnitte.push({ s, pr });
    }
    if (schnitte.length < 3) return null;
    // 3. Das Profil, das am häufigsten gleich vorkommt, ist das unbeschädigte
    const tol = Math.max(0.15, 0.008 * fenster);
    const abstand = (x: Profil, y: Profil) => {
      const lo = Math.max(x.lam[0], y.lam[0]);
      const hi = Math.min(x.lam[x.lam.length - 1], y.lam[y.lam.length - 1]);
      if (!(hi - lo > 0.3 * fenster)) return Infinity;
      let m = 0;
      for (let i = 0; i <= 30; i++) {
        const l = lo + ((hi - lo) * i) / 30;
        const [qa, qb] = [profilPunkt(x, l), profilPunkt(y, l)];
        m = Math.max(m, Math.hypot(qa[0] - qb[0], qa[1] - qb[1]));
      }
      return m;
    };
    for (const sc of schnitte.slice(1)) {
      const ta = profilRichtung(schnitte[0].pr);
      const tb = profilRichtung(sc.pr);
      if (ta[0] * tb[0] + ta[1] * tb[1] < 0) profilUmdrehen(sc.pr);
    }
    const D = schnitte.map((x) => schnitte.map((y) => (x === y ? 0 : abstand(x.pr, y.pr))));
    // Querschnitte knapp außerhalb des Bereichs sind sicher heil (der Bereich liegt um die
    // kaputte Stelle). Gibt es dort keine (z. B. Rundung zur Stirnfläche), zählt die Mehrheit.
    const zahl = D.map((zeile) => zeile.filter((d) => d < tol).length);
    const aussen = schnitte.map((x, i) => (x.s < smin || x.s > smax ? i : -1)).filter((i) => i >= 0 && zahl[i] >= 4);
    const waehlbar = aussen.length ? aussen : schnitte.map((_, i) => i);
    let bestI = -1;
    let bestN = 0;
    for (const i of waehlbar) {
      const n = zahl[i];
      if (n > bestN) {
        bestN = n;
        bestI = i;
      }
    }
    if (bestN < 3) return null;
    const gleichI = schnitte.map((_, j) => j).filter((j) => D[bestI][j] < tol);
    // Vorbild: das typischste Profil der Gruppe (am Rand der Gruppe beginnen oft schon Rundungen)
    let vorbildI = bestI;
    let vorbildN = -1;
    for (const i of gleichI) {
      const n = gleichI.filter((j) => D[i][j] < tol / 2).length;
      if (n > vorbildN) {
        vorbildN = n;
        vorbildI = i;
      }
    }
    const vorbild = schnitte[vorbildI].pr;
    const gleich = schnitte.filter((_, j) => D[bestI][j] < tol);
    const sLo = Math.min(...gleich.map((x) => x.s));
    const sHi = Math.max(...gleich.map((x) => x.s));
    // 4. Bereich fein unterteilen, damit Rundungen und Kanten Platz haben
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    const lmax = Math.min(0.6, Math.max(0.25, diag / 60));
    this.verfeinern(this.bereichDreiecke(), lmax, a, (d) => this.maske[d] === 1);
    if (a.topologie) this.abschliessen([], a);
    const p = this.pos;
    // 5. Jeder Punkt bekommt (s, λ): s entlang e, λ = Weg entlang des Profils. Bewegt werden
    // nur Punkte zwischen den unbeschädigten Querschnitten und nah genug am Profil.
    const alle = this.bereichPunkte();
    const lamEnde = [vorbild.lam[0] + 0.02 * fenster, vorbild.lam[vorbild.lam.length - 1] - 0.02 * fenster];
    const stelle = new Map<number, number>();
    alle.forEach((v, i) => stelle.set(v, i));
    const S = new Float64Array(alle.length);
    const L = new Float64Array(alle.length);
    alle.forEach((v, i) => {
      S[i] = sVon(v);
      L[i] = profilNaechster(vorbild, abVon(v));
    });
    const innen = alle.filter((v) => {
      if (!this.innen(v)) return false;
      const i = stelle.get(v)!;
      return S[i] > sLo && S[i] < sHi && L[i] > lamEnde[0] && L[i] < lamEnde[1];
    });
    if (innen.length === 0) return a.topologie ? a : null;
    // 6. Gleichmäßig verteilen (jeder Punkt in die Mitte seiner Nachbarn), die anderen halten fest
    const ii = innen.map((v) => stelle.get(v)!);
    const beginn = new Int32Array(innen.length + 1);
    const nb: number[] = [];
    innen.forEach((v, j) => {
      const m = new Set<number>();
      for (const t of this.stern[v]) for (let k = 0; k < 3; k++) m.add(this.idx[t * 3 + k]);
      m.delete(v);
      for (const w of m) {
        const x = stelle.get(w);
        if (x !== undefined) nb.push(x);
      }
      beginn[j + 1] = nb.length;
    });
    const runden = Math.max(100, Math.min(3000, Math.floor(3e7 / (nb.length + 1))));
    const genau = 1e-5 * Math.max(1, diag);
    for (let runde = 0; runde < runden; runde++) {
      let groesste = 0;
      for (let j = 0; j < ii.length; j++) {
        const i = ii[j];
        const von = beginn[j];
        const bis = beginn[j + 1];
        if (bis === von) continue;
        let ss = 0;
        let sl = 0;
        for (let k = von; k < bis; k++) {
          ss += S[nb[k]];
          sl += L[nb[k]];
        }
        // etwas überrelaxiert, damit es schneller ruhig wird
        const ds = 1.7 * (ss / (bis - von) - S[i]);
        const dl = 1.7 * (sl / (bis - von) - L[i]);
        S[i] += ds;
        L[i] += dl;
        groesste = Math.max(groesste, Math.abs(ds), Math.abs(dl));
      }
      if (groesste < genau) break;
    }
    // 7. Zurück in den Raum: Punkt auf dem Profil
    let weg = 0;
    for (const i of ii) {
      const v = alle[i];
      const [qa, qb] = profilPunkt(vorbild, L[i]);
      for (let k = 0; k < 3; k++) {
        const neu = S[i] * e[k] + qa * ea[k] + qb * eb[k];
        weg = Math.max(weg, Math.abs(neu - p[v * 3 + k]));
        p[v * 3 + k] = neu;
      }
    }
    // Nichts Nennenswertes geändert: dann passt das Profil nicht zur kaputten Stelle
    if (weg < 0.02) {
      if (a.topologie) this.abschliessen(innen, a);
      return null;
    }
    this.abschliessen(innen, a);
    return a;
  }

  /**
   * Querschnitt des Teils mit der Ebene s = s0, nur das zusammenhängende Stück
   * im Fenster, das am nächsten an `mitte` liegt. Als Linienzug in (a, b) mit Weglänge λ, λ = 0
   * am Punkt nächst `mitte`. null, wenn dort kein sauberes Profil ist (z. B. Stirnfläche).
   */
  private querschnitt(
    sVon: (v: number) => number,
    abVon: (v: number) => [number, number],
    s0: number,
    e: number[],
    imFenster: (q: number[]) => boolean,
    mitte: number[],
    kandidaten: number[],
    anker: [number, number][],
  ): Profil | null {
    const { idx, fn } = this;
    const nP = this.nP;
    // Schnittpunkte auf Kanten, Schlüssel = Kante
    const punkt = new Map<number, [number, number]>();
    const nachbar = new Map<number, number[]>();
    const quer = new Set<number>();
    const kantenPunkt = (u: number, w: number): number => {
      const [x, y] = u < w ? [u, w] : [w, u];
      const k = x * nP + y;
      if (!punkt.has(k)) {
        const su = sVon(x) - s0;
        const sw = sVon(y) - s0;
        const f = su / (su - sw);
        const qu = abVon(x);
        const qw = abVon(y);
        punkt.set(k, [qu[0] + f * (qw[0] - qu[0]), qu[1] + f * (qw[1] - qu[1])]);
      }
      return k;
    };
    for (const t of kandidaten) {
      const v = [idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]];
      const s = v.map((x) => sVon(x) - s0);
      if ((s[0] > 0 && s[1] > 0 && s[2] > 0) || (s[0] <= 0 && s[1] <= 0 && s[2] <= 0)) continue;
      const ks: number[] = [];
      for (let k = 0; k < 3; k++) {
        const [i, j] = [k, (k + 1) % 3];
        if (s[i] > 0 !== s[j] > 0) ks.push(kantenPunkt(v[i], v[j]));
      }
      if (ks.length !== 2) continue;
      const [qa, qb] = [punkt.get(ks[0])!, punkt.get(ks[1])!];
      if (!imFenster(qa) && !imFenster(qb)) continue;
      // Dreiecke, deren Normale entlang e zeigt, gehören nicht zum Profil (Stirnflächen, Dellen)
      if (Math.abs(fn[t * 3] * e[0] + fn[t * 3 + 1] * e[1] + fn[t * 3 + 2] * e[2]) >= 0.3) {
        quer.add(ks[0]);
        quer.add(ks[1]);
      }
      for (const [x, y] of [
        [ks[0], ks[1]],
        [ks[1], ks[0]],
      ]) {
        const l = nachbar.get(x) ?? [];
        l.push(y);
        nachbar.set(x, l);
      }
    }
    // Zusammenhängende Stücke; das Stück, an dem die meisten Randpunkte des Bereichs liegen
    const teil = new Map<number, number>();
    const stuecke: number[][] = [];
    for (const k of nachbar.keys()) {
      if (teil.has(k)) continue;
      const nr = stuecke.length;
      const liste = [k];
      teil.set(k, nr);
      for (let i = 0; i < liste.length; i++) {
        for (const x of nachbar.get(liste[i])!) {
          if (teil.has(x)) continue;
          teil.set(x, nr);
          liste.push(x);
        }
      }
      stuecke.push(liste);
    }
    if (stuecke.length === 0) return null;
    const stimmen = new Array(stuecke.length).fill(0);
    for (const q of anker) {
      let best = Infinity;
      let bestK = -1;
      for (const k of nachbar.keys()) {
        const r = punkt.get(k)!;
        const d = (r[0] - q[0]) ** 2 + (r[1] - q[1]) ** 2;
        if (d < best) {
          best = d;
          bestK = k;
        }
      }
      if (bestK >= 0 && best < 4) stimmen[teil.get(bestK)!]++;
    }
    let wahl = 0;
    for (let i = 1; i < stuecke.length; i++) if (stimmen[i] > stimmen[wahl]) wahl = i;
    if (stimmen[wahl] === 0) return null;
    // Linienzug ordnen: an einem offenen Ende beginnen (oder irgendwo, wenn es ein Ring ist)
    const stueck = stuecke[wahl];
    const start = stueck.find((k) => nachbar.get(k)!.length === 1) ?? stueck[0];
    const schluessel: number[] = [start];
    {
      const gesehen = new Set<number>([start]);
      let jetzt = start;
      for (;;) {
        const weiter = nachbar.get(jetzt)!.find((x) => !gesehen.has(x));
        if (weiter === undefined) break;
        gesehen.add(weiter);
        schluessel.push(weiter);
        jetzt = weiter;
      }
    }
    if (schluessel.length < 3) return null;
    if (schluessel.filter((k) => quer.has(k)).length > 0.15 * schluessel.length) return null;
    const kette = schluessel.map((k) => punkt.get(k)!);
    const lam = [0];
    for (let i = 1; i < kette.length; i++) lam.push(lam[i - 1] + Math.hypot(kette[i][0] - kette[i - 1][0], kette[i][1] - kette[i - 1][1]));
    // λ = 0 genau am Fußpunkt von `mitte` (bei beiden Querschnitten dieselbe Stelle des Profils)
    const profil: Profil = { q: kette, lam };
    const null0 = profilNaechster(profil, mitte as [number, number]);
    for (let i = 0; i < lam.length; i++) lam[i] -= null0;
    return profil;
  }

  // ------------------------------------------------------------ Neu füllen

  /**
   * Rand des Bereichs als geschlossene Schleifen (Punkte in Umlaufrichtung der Dreiecke im
   * Bereich, dazu je Kante das Dreieck im Bereich). Fehlertext, wenn der Rand sich selbst
   * berührt oder ein Stück des Bereichs eine Insel hat.
   */
  /**
   * Gleichbleibender Querschnitt um den Bereich (ausgezogene Form wie ein Buchstabe): Richtung aus
   * den Normalen rundherum, Kurve aus einem Schnitt durch die heile Fläche gleich neben dem Bereich
   * (vorne oder hinten, der besser passende). Fehler = typischer Abstand der Fläche rundherum.
   */
  private querschnittSuchen(ring: Set<number>, proben: P3[]): { q: Querschnitt; fehler: number } | null {
    const { fn, fa, idx, pos } = this;
    const normalen: { n: [number, number, number]; a: number }[] = [];
    for (const t of ring) normalen.push({ n: [fn[t * 3], fn[t * 3 + 1], fn[t * 3 + 2]], a: fa[t] });
    const t = auszugsRichtung(normalen);
    if (!t) return null;
    const hilf: P3 = Math.abs(t[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    let u: P3 = [t[1] * hilf[2] - t[2] * hilf[1], t[2] * hilf[0] - t[0] * hilf[2], t[0] * hilf[1] - t[1] * hilf[0]];
    const ul = Math.hypot(u[0], u[1], u[2]);
    u = [u[0] / ul, u[1] / ul, u[2] / ul];
    const v: P3 = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]];
    const dot = (a: ArrayLike<number>, i: number) => a[0] * pos[i * 3] + a[1] * pos[i * 3 + 1] + a[2] * pos[i * 3 + 2];
    // Lage des Bereichs entlang t und Ausschnitt in u/v (Bereich und Ring)
    let tmin = Infinity;
    let tmax = -Infinity;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    const inBox = (w: number) => {
      const a = dot(u, w);
      const b = dot(v, w);
      box[0] = Math.min(box[0], a);
      box[1] = Math.min(box[1], b);
      box[2] = Math.max(box[2], a);
      box[3] = Math.max(box[3], b);
    };
    for (let d = 0; d < this.nD; d++) {
      if (!this.maske[d]) continue;
      for (let k = 0; k < 3; k++) {
        const w = idx[d * 3 + k];
        const s = dot(t, w);
        tmin = Math.min(tmin, s);
        tmax = Math.max(tmax, s);
        inBox(w);
      }
    }
    for (const d of ring) for (let k = 0; k < 3; k++) inBox(idx[d * 3 + k]);
    const rand = 1;
    let best: { q: Querschnitt; fehler: number } | null = null;
    for (const t0 of [tmin - 0.3, tmax + 0.3]) {
      const st: number[] = [];
      for (let d = 0; d < this.nD; d++) {
        if (this.maske[d]) continue;
        const e = [idx[d * 3], idx[d * 3 + 1], idx[d * 3 + 2]];
        const sd = e.map((w) => dot(t, w) - t0);
        if ((sd[0] > 0 && sd[1] > 0 && sd[2] > 0) || (sd[0] < 0 && sd[1] < 0 && sd[2] < 0)) continue;
        const pkt: [number, number][] = [];
        for (let k = 0; k < 3; k++) {
          const a = k;
          const b = (k + 1) % 3;
          if (sd[a] < 0 === sd[b] < 0 || sd[a] === sd[b]) continue;
          const w = sd[a] / (sd[a] - sd[b]);
          const X: P3 = [0, 1, 2].map((c) => pos[e[a] * 3 + c] + w * (pos[e[b] * 3 + c] - pos[e[a] * 3 + c])) as P3;
          pkt.push([u[0] * X[0] + u[1] * X[1] + u[2] * X[2], v[0] * X[0] + v[1] * X[1] + v[2] * X[2]]);
        }
        if (pkt.length < 2) continue;
        const [[ax, ay], [bx, by]] = pkt;
        const drin = (x: number, y: number) => x >= box[0] - rand && x <= box[2] + rand && y >= box[1] - rand && y <= box[3] + rand;
        if (!drin(ax, ay) && !drin(bx, by)) continue;
        const nx = fn[d * 3] * u[0] + fn[d * 3 + 1] * u[1] + fn[d * 3 + 2] * u[2];
        const ny = fn[d * 3] * v[0] + fn[d * 3 + 1] * v[1] + fn[d * 3 + 2] * v[2];
        const nl = Math.hypot(nx, ny) || 1;
        st.push(ax, ay, bx, by, nx / nl, ny / nl);
      }
      if (st.length < 18) continue;
      const q: Querschnitt = {
        t: [t[0], t[1], t[2]],
        u,
        v,
        strecken: Float64Array.from(st),
      };
      const schritt = Math.max(1, Math.floor(proben.length / 400));
      const ab: number[] = [];
      for (let i = 0; i < proben.length; i += schritt) ab.push(aufQuerschnitt(q, proben[i]).d);
      ab.sort((x, y) => x - y);
      const fehler = ab[Math.min(ab.length - 1, Math.floor(ab.length * 0.8))];
      if (!best || fehler < best.fehler) best = { q, fehler };
    }
    return best;
  }

  private randSchleifen(): { punkte: number[]; innen: number[] }[] | string {
    const rand = this.bereichRand();
    if (rand.length === 0) return 'Der Bereich hat keinen Rand (er ist das ganze Teil).';
    const aus = new Map<number, number>();
    for (let i = 0; i < rand.length; i += 3) {
      if (aus.has(rand[i]))
        return 'Der Rand der markierten Stelle berührt sich an einem Punkt selbst. Mal die Stelle etwas großzügiger an (oder setz die Punkte mit etwas Abstand zueinander).';
      aus.set(rand[i], i);
    }
    const benutzt = new Set<number>();
    const schleifen: { punkte: number[]; innen: number[] }[] = [];
    for (let i = 0; i < rand.length; i += 3) {
      if (benutzt.has(i)) continue;
      const punkte: number[] = [];
      const innen: number[] = [];
      let j = i;
      while (!benutzt.has(j)) {
        benutzt.add(j);
        punkte.push(rand[j]);
        innen.push(rand[j + 2]);
        const weiter = aus.get(rand[j + 1]);
        if (weiter === undefined) return 'Der Rand des Bereichs ist nicht geschlossen.';
        j = weiter;
      }
      if (punkte.length < 3) return 'Der Rand des Bereichs ist zu kurz.';
      schleifen.push({ punkte, innen });
    }
    // Zusammenhängende Stücke des Bereichs: jedes darf nur einen Rand haben (keine Insel darin)
    const stueck = new Int32Array(this.nD).fill(-1);
    let zahl = 0;
    const { idx } = this;
    for (let t0 = 0; t0 < this.nD; t0++) {
      if (!this.maske[t0] || stueck[t0] >= 0) continue;
      const liste = [t0];
      stueck[t0] = zahl;
      for (let i = 0; i < liste.length; i++) {
        const t = liste[i];
        for (let k = 0; k < 3; k++) {
          const a = idx[t * 3 + k];
          const b = idx[t * 3 + ((k + 1) % 3)];
          for (const u of this.stern[a]) {
            if (!this.maske[u] || stueck[u] >= 0) continue;
            const o = u * 3;
            if (idx[o] === b || idx[o + 1] === b || idx[o + 2] === b) {
              stueck[u] = zahl;
              liste.push(u);
            }
          }
        }
      }
      zahl++;
    }
    // Ein Loch im Netz, das ganz im Bereich liegt, hat auch einen Rand. Daneben ist aber nichts, es
    // verschwindet mit dem Bereich: solche Ränder zählen nicht, wenn das Stück noch einen anderen hat.
    const offen = schleifen.map((s) => s.punkte.every((v, i) => this.draussenAn(v, s.punkte[(i + 1) % s.punkte.length]) < 0));
    if (offen.some((o) => o)) {
      const mitRand = new Set(schleifen.filter((_, i) => !offen[i]).map((s) => stueck[s.innen[0]]));
      const bleibt = schleifen.filter((s, i) => !offen[i] || !mitRand.has(stueck[s.innen[0]]));
      schleifen.splice(0, schleifen.length, ...bleibt);
    }
    const gesehen = new Set<number>();
    for (const s of schleifen) {
      const nr = stueck[s.innen[0]];
      if (gesehen.has(nr)) return 'Im Bereich liegt eine Insel (ein Stück, das nicht markiert ist). „Neu füllen“ braucht einen Bereich ohne Loch darin.';
      gesehen.add(nr);
    }
    return schleifen;
  }

  /** Dreieck außerhalb des Bereichs an der Randkante a→b (gibt -1, wenn keins) */
  private draussenAn(a: number, b: number): number {
    const { idx } = this;
    for (const u of this.stern[b]) {
      if (this.maske[u]) continue;
      const o = u * 3;
      for (let k = 0; k < 3; k++) if (idx[o + k] === b && idx[o + ((k + 1) % 3)] === a) return u;
    }
    return -1;
  }

  /**
   * Neu füllen: Die Dreiecke im Bereich werden herausgenommen und das Loch mit neuen,
   * gleichmäßigen Dreiecken geschlossen (siehe fuellung.ts). Gerechnet werden gleich alle
   * Arten (glatt, flach, Kanten fortsetzen); welche gezeigt wird, setzt `fuellungZeigen`.
   * Danach ist der Bereich genau die neue Fläche. Vorher `zugBeginnen`.
   */
  bereichNeuFuellen(): NeuFuellung | string {
    return auslaufen(this.bereichNeuFuellenSchritte());
  }

  /**
   * `bereichNeuFuellen` in Häppchen. Das Netz ist erst am Ende fertig umgebaut. `heileNormale`: Richtung
   * der heilen Fläche an einem Randpunkt, wenn der Rand selbst noch schief liegt (null = die des Netzes).
   */
  *bereichNeuFuellenSchritte(heileNormale?: (p: P3, n: P3) => P3 | null): Rechnung<NeuFuellung | string> {
    const { fa } = this;
    let flaeche = 0;
    let gesamt = 0;
    for (let d = 0; d < this.nD; d++) {
      gesamt += fa[d];
      if (this.maske[d]) flaeche += fa[d];
    }
    if (!(flaeche > 0)) return 'Der Bereich ist leer.';
    if (flaeche > 0.5 * gesamt)
      return 'Der Bereich ist größer als der Rest des Teils. „Neu füllen“ ersetzt den Bereich durch eine neue Fläche und ist für kaputte Stellen gedacht. Sind innen und außen vertauscht? Dann erst „Umkehren“.';
    // Gemalte Stellen: Berührpunkte und kleine Inseln schließen
    this.bereichBereinigen();
    let schleifen = this.randSchleifen();
    if (typeof schleifen === 'string') return schleifen;
    const P = (v: number): P3 => [this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2]];
    const abstand = (u: number, v: number) =>
      Math.hypot(this.pos[u * 3] - this.pos[v * 3], this.pos[u * 3 + 1] - this.pos[v * 3 + 1], this.pos[u * 3 + 2] - this.pos[v * 3 + 2]);
    // 1. Je Loch: Größe, ebene Flächen rundherum (für „Kanten fortsetzen“), Rasterweite
    const plan: {
      h: number;
      koerper: Rundkoerper | Querschnitt | null;
      fehler: string | null;
      flaechen: number;
    }[] = [];
    for (const s of schleifen) {
      yield;
      const randKanten: number[] = [];
      for (let i = 0; i < s.punkte.length; i++) randKanten.push(s.punkte[i], s.punkte[(i + 1) % s.punkte.length], s.innen[i]);
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      let umfang = 0;
      for (let i = 0; i < s.punkte.length; i++) {
        const v = s.punkte[i];
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], this.pos[v * 3 + k]);
          max[k] = Math.max(max[k], this.pos[v * 3 + k]);
        }
        umfang += abstand(v, s.punkte[(i + 1) % s.punkte.length]);
      }
      const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
      // Kantenlänge der heilen Fläche daneben
      const nah = this.ringUm(randKanten, Math.max(1, Math.min(3, diag * 0.2)));
      const laengen: number[] = [];
      for (const t of nah) for (let k = 0; k < 3; k++) laengen.push(abstand(this.idx[t * 3 + k], this.idx[t * 3 + ((k + 1) % 3)]));
      laengen.sort((x, y) => x - y);
      let h = Math.min(0.6, Math.max(0.15, laengen.length ? laengen[laengen.length >> 1] : 0.4));
      h = Math.min(h, Math.max(0.05, umfang / 40));
      // Ebene Flächen rundherum und Rundung
      let koerper: Rundkoerper | Querschnitt | null = null;
      let fehler: string | null = null;
      let zahlFlaechen = 0;
      {
        const ring = this.ringUm(randKanten, Math.max(2, Math.min(8, diag * 0.4)));
        const ebenen = ebeneFlaechen(ring, this.idx, P, 12, 0.06, 0.1).sort((x, y) => y.flaeche - x.flaeche);
        const probenRing = this.ringUm(randKanten, Math.max(0.8, Math.min(3, diag * 0.15)));
        const proben: P3[] = [];
        const schon = new Set<number>();
        for (const t of probenRing)
          for (let k = 0; k < 3; k++) {
            const v = this.idx[t * 3 + k];
            if (schon.has(v)) continue;
            schon.add(v);
            proben.push(P(v));
          }
        const tol = Math.max(0.1, diag * 0.012);
        const r = ebenen.length
          ? rundkoerperSuchen(
              ebenen.map((e) => ({ n: e.n, d: e.d })),
              proben,
              Math.min(5, Math.max(0.5, diag * 0.5)),
              0.02,
            )
          : null;
        if (r && r.fehler <= tol) {
          koerper = r.k;
          zahlFlaechen = r.k.ebenen.length;
          if (r.k.r > 0) h = Math.min(h, Math.max(0.08, r.k.r / 3));
        } else {
          // Keine Flächen mit Rundung: vielleicht ein gleichbleibender Querschnitt (gebogene Seite eines Buchstabens)
          yield;
          const q = this.querschnittSuchen(probenRing, proben);
          if (q && q.fehler <= tol) koerper = q.q;
          else {
            const ab = Math.min(r ? r.fehler : Infinity, q ? q.fehler : Infinity);
            fehler =
              ab < Infinity
                ? `Die Fläche rund um den Bereich passt weder zu ebenen Flächen mit Rundung noch zu einem gleichbleibenden Querschnitt (Abweichung ${ab.toFixed(2).replace('.', ',')} mm). Nimm „Glatt“ oder zieh den Bereich enger um die kaputte Stelle.`
                : 'Rund um den Bereich sind weder ebene Flächen noch ein gleichbleibender Querschnitt. „Kanten fortsetzen“ geht an Kästen, Leisten und Buchstaben; hier passt „Glatt“.';
          }
        }
      }
      // Nicht zu viele Punkte
      h = Math.max(h, Math.sqrt(flaeche / ((Math.sqrt(3) / 2) * 9000)));
      plan.push({ h, koerper, fehler, flaechen: zahlFlaechen });
    }
    yield;
    // 2. Lange Randkanten teilen (die Dreiecke außen werden mitgeteilt, das Netz bleibt dicht)
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    {
      const betroffen: number[] = [];
      schleifen.forEach((s, j) => {
        const h = plan[j].h;
        for (let i = 0; i < s.punkte.length; i++) {
          let x = s.punkte[i];
          const y = s.punkte[(i + 1) % s.punkte.length];
          const l = abstand(x, y);
          const stuecke = Math.ceil(l / (1.15 * h));
          for (let q = stuecke; q > 1; q--) x = this.kanteTeilen(x, y, betroffen, 1 / q);
        }
      });
      // Kanten draußen, die zwei Randpunkte quer verbinden: Die Füllung kann dieselbe Kante brauchen, dann
      // hingen vier Dreiecke daran. Mit einem Punkt in der Mitte gehört sie nur noch dem Netz draußen.
      const kanten = this.bereichRand();
      const amRand = new Set<number>();
      const randKanten = new Set<string>();
      for (let i = 0; i < kanten.length; i += 3) {
        amRand.add(kanten[i]);
        randKanten.add(`${Math.min(kanten[i], kanten[i + 1])}_${Math.max(kanten[i], kanten[i + 1])}`);
      }
      for (const v of amRand) {
        const quer = new Set<number>();
        for (const t of this.stern[v]) if (!this.maske[t]) for (let k = 0; k < 3; k++) quer.add(this.idx[t * 3 + k]);
        for (const u of quer) if (u > v && amRand.has(u) && !randKanten.has(`${v}_${u}`)) this.kanteTeilen(v, u, betroffen);
      }
      if (betroffen.length) a.topologie = true;
      const neu = this.randSchleifen();
      if (typeof neu === 'string') return neu;
      if (neu.length !== schleifen.length) return 'Der Rand des Bereichs hat sich beim Teilen verändert.';
      // gleiche Reihenfolge wie vorher (über ein gemeinsames Dreieck im Bereich zuordnen)
      schleifen = schleifen.map((alt) => neu.find((n) => n.punkte.includes(alt.punkte[0]))!) as typeof schleifen;
      if (schleifen.some((x) => !x)) return 'Der Rand des Bereichs hat sich beim Teilen verändert.';
    }
    // 3. Je Loch füllen
    const nP0 = this.nP;
    const neuePos: number[] = [];
    const glatt: number[] = [];
    const flach: number[] = [];
    const kanten: number[] = [];
    let kantenFehler: string | null = null;
    const dreiecke: { ecken: [number, number, number]; wie: number }[] = [];
    let radius = 0;
    let flaechenZahl = 0;
    let kantenArt: 'ebenen' | 'querschnitt' | null = null;
    let radiusMin = Infinity;
    const loecher: NeuFuellung['loecher'] = [];
    for (let j = 0; j < schleifen.length; j++) {
      const s = schleifen[j];
      const m = s.punkte.length;
      const rand: P3[] = s.punkte.map(P);
      const aussen: P3[] = [];
      const draussen: number[] = [];
      // Richtung vom Loch weg je Kante, aus dem Dreieck draußen
      const kanteRaus: P3[] = [];
      const kanteN: P3[] = [];
      for (let i = 0; i < m; i++) {
        const x = s.punkte[i];
        const y = s.punkte[(i + 1) % m];
        const u = this.draussenAn(x, y);
        const t = u >= 0 ? u : s.innen[i];
        draussen.push(t);
        const n: P3 = [this.fn[t * 3], this.fn[t * 3 + 1], this.fn[t * 3 + 2]];
        const e = [this.pos[y * 3] - this.pos[x * 3], this.pos[y * 3 + 1] - this.pos[x * 3 + 1], this.pos[y * 3 + 2] - this.pos[x * 3 + 2]];
        let r: P3 = [e[1] * n[2] - e[2] * n[1], e[2] * n[0] - e[0] * n[2], e[0] * n[1] - e[1] * n[0]];
        if (u >= 0) {
          // zur dritten Ecke des Dreiecks draußen
          let c = -1;
          for (let k = 0; k < 3; k++) {
            const w = this.idx[u * 3 + k];
            if (w !== x && w !== y) c = w;
          }
          if (c >= 0) {
            const d = [this.pos[c * 3] - this.pos[x * 3], this.pos[c * 3 + 1] - this.pos[x * 3 + 1], this.pos[c * 3 + 2] - this.pos[x * 3 + 2]];
            if (r[0] * d[0] + r[1] * d[1] + r[2] * d[2] < 0) r = [-r[0], -r[1], -r[2]];
          }
        }
        const rl = Math.hypot(r[0], r[1], r[2]) || 1;
        kanteRaus.push([r[0] / rl, r[1] / rl, r[2] / rl]);
        kanteN.push(n);
      }
      for (let i = 0; i < m; i++) {
        const v = (i + m - 1) % m;
        const o = [kanteRaus[v][0] + kanteRaus[i][0], kanteRaus[v][1] + kanteRaus[i][1], kanteRaus[v][2] + kanteRaus[i][2]];
        const netz: P3 = [kanteN[v][0] + kanteN[i][0], kanteN[v][1] + kanteN[i][1], kanteN[v][2] + kanteN[i][2]];
        const n = heileNormale?.(rand[i], einheit3(netz)) ?? netz;
        const nl = Math.hypot(n[0], n[1], n[2]) || 1;
        const on = (o[0] * n[0] + o[1] * n[1] + o[2] * n[2]) / (nl * nl);
        for (let k = 0; k < 3; k++) o[k] -= on * n[k];
        const ol = Math.hypot(o[0], o[1], o[2]) || 1;
        aussen.push([o[0] / ol, o[1] / ol, o[2] / ol]);
      }
      const f = yield* lochFuellenSchritte(rand, aussen, plan[j].h);
      if (typeof f === 'string') return f;
      loecher.push({ f, rand });
      const basis = nP0 + neuePos.length / 3;
      for (let i = 0; i < f.nI; i++) {
        for (let k = 0; k < 3; k++) {
          glatt.push(f.glatt[i * 3 + k]);
          flach.push(f.flach[i * 3 + k]);
          neuePos.push(f.glatt[i * 3 + k]);
        }
      }
      const k = plan[j].koerper;
      yield;
      if (k) {
        const pos = aufKoerperLegen(f, rand, k);
        for (let i = 0; i < pos.length; i++) kanten.push(pos[i]);
        if ('radien' in k) {
          for (let a = 0; a < k.ebenen.length; a++)
            for (let b = a + 1; b < k.ebenen.length; b++) {
              const na = k.ebenen[a].n;
              const nb = k.ebenen[b].n;
              if (na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2] < -0.97) continue;
              const r = k.gleich ? k.r : (k.radien[a]?.[b] ?? 0);
              radius = Math.max(radius, r);
              radiusMin = Math.min(radiusMin, r);
            }
          flaechenZahl = Math.max(flaechenZahl, plan[j].flaechen);
          kantenArt = kantenArt ?? 'ebenen';
        } else kantenArt = 'querschnitt';
      } else {
        kantenFehler = kantenFehler ?? plan[j].fehler;
        for (let i = 0; i < f.glatt.length; i++) kanten.push(f.glatt[i]);
      }
      // Dreiecke: Farbe wie das Dreieck draußen am nächsten Randpunkt
      const nummer = (q: number) => (q < m ? s.punkte[q] : basis + q - m);
      const lage = (q: number): P3 => (q < m ? rand[q] : [f.glatt[(q - m) * 3], f.glatt[(q - m) * 3 + 1], f.glatt[(q - m) * 3 + 2]]);
      for (let t = 0; t < f.dreiecke.length; t += 3) {
        const ecken: [number, number, number] = [nummer(f.dreiecke[t]), nummer(f.dreiecke[t + 1]), nummer(f.dreiecke[t + 2])];
        const [p0, p1, p2] = [lage(f.dreiecke[t]), lage(f.dreiecke[t + 1]), lage(f.dreiecke[t + 2])];
        const c = [(p0[0] + p1[0] + p2[0]) / 3, (p0[1] + p1[1] + p2[1]) / 3, (p0[2] + p1[2] + p2[2]) / 3];
        let best = 0;
        let bd = Infinity;
        for (let i = 0; i < m; i++) {
          const d = (rand[i][0] - c[0]) ** 2 + (rand[i][1] - c[1]) ** 2 + (rand[i][2] - c[2]) ** 2;
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
        dreiecke.push({ ecken, wie: draussen[best] });
      }
    }
    yield;
    // 4. Einsetzen: neue Punkte anhängen, Bereich raus, neue Dreiecke rein (sie sind der neue Bereich)
    const nNeu = neuePos.length / 3;
    this.platzP(nP0 + nNeu);
    for (let i = 0; i < nNeu; i++) {
      const v = this.nP++;
      for (let k = 0; k < 3; k++) this.pos[v * 3 + k] = neuePos[i * 3 + k];
      this.stern[v] = [];
    }
    const weg = new Set(this.bereichDreiecke());
    yield;
    const neuNr = this.netzUmbauen(weg, dreiecke, a, true);
    const punkte: number[] = [];
    for (let i = 0; i < nNeu; i++) punkte.push(neuNr[nP0 + i]);
    return {
      punkte,
      glatt: Float64Array.from(glatt),
      flach: Float64Array.from(flach),
      kanten: Float64Array.from(kanten),
      kantenFehler,
      radius,
      radiusMin: radiusMin < Infinity ? radiusMin : radius,
      flaechen: flaechenZahl,
      kantenArt,
      dreiecke: dreiecke.length,
      a,
      loecher,
      gegenstueck: null,
      schichten: null,
      gegenstueckInfo: null,
      gegenstueckDaten: null,
    };
  }

  /** Band, Mitte und Normalen für „Heile Stelle übertragen“ (einmal je Füllung) */
  private gegenstueckVorbereiten(nf: NeuFuellung): GegenstueckDaten | string {
    if (nf.gegenstueckDaten) return nf.gegenstueckDaten;
    const P = (v: number): P3 => [this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2]];
    const rand = this.bereichRand();
    if (!rand.length || !nf.loecher.length) return 'Erst „Neu füllen“, dann die heile Stelle anklicken.';
    // Größe des Bereichs (aus der glatten Füllung und dem Rand)
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    const mittelpunkt: P3 = [0, 0, 0];
    let zahl = 0;
    const nehmen = (x: number, y: number, z: number) => {
      const q = [x, y, z];
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], q[k]);
        max[k] = Math.max(max[k], q[k]);
        mittelpunkt[k] += q[k];
      }
      zahl++;
    };
    for (let i = 0; i < nf.glatt.length; i += 3) nehmen(nf.glatt[i], nf.glatt[i + 1], nf.glatt[i + 2]);
    for (const l of nf.loecher) for (const r of l.rand) nehmen(r[0], r[1], r[2]);
    for (let k = 0; k < 3; k++) mittelpunkt[k] /= zahl || 1;
    const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    // Mitte auf der Fläche: der Punkt der glatten Füllung, der dem Mittelpunkt am nächsten liegt
    let mitte: P3 = mittelpunkt;
    let bd = Infinity;
    for (let i = 0; i < nf.glatt.length; i += 3) {
      const d = (nf.glatt[i] - mittelpunkt[0]) ** 2 + (nf.glatt[i + 1] - mittelpunkt[1]) ** 2 + (nf.glatt[i + 2] - mittelpunkt[2]) ** 2;
      if (d < bd) {
        bd = d;
        mitte = [nf.glatt[i], nf.glatt[i + 1], nf.glatt[i + 2]];
      }
    }
    // Band: heile Fläche rund um den Bereich
    const breite = Math.max(2, Math.min(8, diag * 0.2));
    const ring = this.ringUm(rand, breite);
    const nVon = (t: number): P3 => [this.fn[t * 3], this.fn[t * 3 + 1], this.fn[t * 3 + 2]];
    const nPunkt = new Map<number, P3>();
    const nZiel: P3 = [0, 0, 0];
    for (const t of ring) {
      const n = nVon(t);
      const a = this.fa[t];
      for (let k = 0; k < 3; k++) {
        nZiel[k] += n[k] * a;
        const v = this.idx[t * 3 + k];
        const alt = nPunkt.get(v) ?? [0, 0, 0];
        for (let c = 0; c < 3; c++) alt[c] += n[c] * a;
        nPunkt.set(v, alt);
      }
    }
    // die Füllung zählt für die mittlere Normale mit (mit der glatten Lage)
    for (let d = 0; d < this.nD; d++) {
      if (!this.maske[d]) continue;
      const n = nVon(d);
      for (let k = 0; k < 3; k++) nZiel[k] += n[k] * this.fa[d];
    }
    const nzl = Math.hypot(nZiel[0], nZiel[1], nZiel[2]) || 1;
    for (let k = 0; k < 3; k++) nZiel[k] /= nzl;
    const bandP: number[] = [];
    const bandN: number[] = [];
    let weite = 0;
    for (const [v, n] of nPunkt) {
      const l = Math.hypot(n[0], n[1], n[2]);
      if (!(l > 0)) continue;
      const p = P(v);
      bandP.push(p[0], p[1], p[2]);
      bandN.push(n[0] / l, n[1] / l, n[2] / l);
      weite = Math.max(weite, Math.hypot(p[0] - mitte[0], p[1] - mitte[1], p[2] - mitte[2]));
    }
    if (bandP.length < 36) return 'Rund um den Bereich ist zu wenig heile Fläche zum Einpassen.';
    // Normale je Randpunkt: die des nächsten Bandpunkts (der Rand gehört selbst zum Band)
    const randN = nf.loecher.map((l) =>
      l.rand.map((r): P3 => {
        let best = 0;
        let bd2 = Infinity;
        for (let i = 0; i < bandP.length; i += 3) {
          const d = (bandP[i] - r[0]) ** 2 + (bandP[i + 1] - r[1]) ** 2 + (bandP[i + 2] - r[2]) ** 2;
          if (d < bd2) {
            bd2 = d;
            best = i;
          }
        }
        return [bandN[best], bandN[best + 1], bandN[best + 2]];
      }),
    );
    const gd: GegenstueckDaten = {
      mitte,
      nZiel,
      weite,
      breite,
      band: { p: Float64Array.from(bandP), n: Float64Array.from(bandN) },
      ring,
      randN,
      quelle: null,
      quellMitte: null,
      lage: null,
    };
    nf.gegenstueckDaten = gd;
    return gd;
  }

  /**
   * Heile Fläche um `zentrum` (nicht der Bereich und nicht das Band) als Raster und Suchbaum,
   * dazu die mittlere Normale dort (über ungefähr dieselbe Größe wie Band und Bereich)
   */
  private *quelleBauen(gd: GegenstueckDaten, zentrum: V3): Rechnung<P3 | string> {
    const radius = gd.weite * 1.25 + 1;
    const tri: number[] = [];
    const nor: number[] = [];
    const nQuelle: P3 = [0, 0, 0];
    for (let t = 0; t < this.nD; t++) {
      if (this.maske[t] || gd.ring.has(t)) continue;
      let nah = false;
      for (let k = 0; k < 3 && !nah; k++) {
        const v = this.idx[t * 3 + k];
        const x = this.pos[v * 3] - zentrum[0];
        const y = this.pos[v * 3 + 1] - zentrum[1];
        const z = this.pos[v * 3 + 2] - zentrum[2];
        if (x * x + y * y + z * z <= radius * radius) nah = true;
      }
      if (!nah) continue;
      for (let k = 0; k < 3; k++) {
        const v = this.idx[t * 3 + k];
        tri.push(this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2]);
      }
      const n: P3 = [this.fn[t * 3], this.fn[t * 3 + 1], this.fn[t * 3 + 2]];
      nor.push(n[0], n[1], n[2]);
      const c = [0, 1, 2].map((k) => (this.pos[this.idx[t * 3] * 3 + k] + this.pos[this.idx[t * 3 + 1] * 3 + k] + this.pos[this.idx[t * 3 + 2] * 3 + k]) / 3);
      if (Math.hypot(c[0] - zentrum[0], c[1] - zentrum[1], c[2] - zentrum[2]) <= gd.weite) for (let k = 0; k < 3; k++) nQuelle[k] += n[k] * this.fa[t];
    }
    if (tri.length < 9 * 20) return 'An der angeklickten Stelle ist zu wenig heile Fläche. Klicke eine Stelle weiter weg vom Bereich an.';
    yield;
    const raster = new DreieckRaster(Float64Array.from(tri), Float64Array.from(nor));
    yield;
    gd.quelle = quelleVon(raster);
    gd.quellMitte = [zentrum[0], zentrum[1], zentrum[2]];
    const l = Math.hypot(nQuelle[0], nQuelle[1], nQuelle[2]) || 1;
    return [nQuelle[0] / l, nQuelle[1] / l, nQuelle[2] / l];
  }

  /**
   * Heile Stelle übertragen: Nach „Neu füllen“ (der Bereich ist jetzt die neue Füllung) wird die
   * heile Umgebung des Bereichs auf die Fläche um den angeklickten Punkt `quelle` eingepasst
   * (drehen, spiegeln, verschieben; siehe gegenstueck.ts) und die heile Fläche rückwärts über
   * den Bereich gelegt. `neuSuchen = false` (Stempel): Drehung und Spiegelung der vorigen Lage
   * bleiben, es wird nur fein nachgerückt. Ergebnis in `nf.gegenstueck`; Fehlertext, wenn nichts passt.
   */
  gegenstueckRechnen(nf: NeuFuellung, quelle: V3, neuSuchen = true): string | null {
    return auslaufen(this.gegenstueckRechnenSchritte(nf, quelle, neuSuchen));
  }

  /** `gegenstueckRechnen` in Häppchen */
  *gegenstueckRechnenSchritte(nf: NeuFuellung, quelle: V3, neuSuchen = true): Rechnung<string | null> {
    const gd = this.gegenstueckVorbereiten(nf);
    if (typeof gd === 'string') return gd;
    yield;
    const nQuelle = yield* this.quelleBauen(gd, quelle);
    if (typeof nQuelle === 'string') return nQuelle;
    const q = gd.quelle!;
    yield;
    const klick: P3 = [quelle[0], quelle[1], quelle[2]];
    // ungefähr passend reicht (bei gewachsenen Formen wie Falten ist keine Stelle genau gleich);
    // was gar nicht passt, wird abgelehnt
    const passt = (x: Einpassung | null): x is Einpassung => !!x && x.anteil >= 0.2 && x.median <= Math.max(2, gd.weite * 0.06);
    let e: Einpassung | null = null;
    if (!neuSuchen && gd.lage) {
      // Drehung behalten, nur auf die Neigung der neuen Stelle stellen
      const R0 = gd.lage.R;
      const R = mal(drehungVonNach(einheit3(anwenden(R0, gd.nZiel)), nQuelle), R0);
      const Rm = anwenden(R, gd.mitte);
      e = nachruecken(gd.band, q, gd.mitte, { R, T: [klick[0] - Rm[0], klick[1] - Rm[1], klick[2] - Rm[2]] }, klick);
    }
    // erster Klick, Umschalt+Klick oder die alte Drehung passt hier nicht: Drehen und Spiegeln neu suchen
    if (!passt(e)) e = yield* einpassenSchritte(gd.band, q, gd.mitte, gd.nZiel, klick, nQuelle);
    if (!passt(e))
      return 'Die angeklickte Stelle passt nicht zur Umgebung des Bereichs. Klicke eine Stelle an, die so aussieht, wie es hier aussehen soll (ungefähr ihre Mitte).';
    gd.lage = { R: e.R, T: e.T };
    yield;
    this.gegenstueckUebertragen(nf, e);
    return null;
  }

  /**
   * Stempel fein verschieben: das übertragene Muster um `d` (mm, Richtung im Bereich) schieben und
   * um `winkel` (Bogenmaß) um die Normale des Bereichs drehen. Ohne Nachrücken, genau wie angegeben.
   */
  gegenstueckSchieben(nf: NeuFuellung, d: V3, winkel: number): string | null {
    const gd = nf.gegenstueckDaten;
    if (!gd?.lage || !gd.quelle) return 'Erst eine heile Stelle anklicken.';
    let R = gd.lage.R;
    let T: P3 = [gd.lage.T[0], gd.lage.T[1], gd.lage.T[2]];
    if (winkel) {
      // Muster dreht sich um +winkel: abgetastet wird um −winkel gedreht (um die Mitte)
      const R2 = mal(R, drehung([-gd.nZiel[0] * winkel, -gd.nZiel[1] * winkel, -gd.nZiel[2] * winkel]));
      const a = anwenden(R, gd.mitte);
      const b = anwenden(R2, gd.mitte);
      T = [T[0] + a[0] - b[0], T[1] + a[1] - b[1], T[2] + a[2] - b[2]];
      R = R2;
    }
    // nur entlang der Fläche schieben (Länge bleibt)
    const dn = punkt3(d, gd.nZiel);
    const dd: P3 = [d[0] - dn * gd.nZiel[0], d[1] - dn * gd.nZiel[1], d[2] - dn * gd.nZiel[2]];
    const l0 = Math.hypot(d[0], d[1], d[2]);
    const l1 = Math.hypot(dd[0], dd[1], dd[2]);
    if (l1 > 1e-9) for (let k = 0; k < 3; k++) dd[k] *= l0 / l1;
    const Rd = anwenden(R, dd);
    T = [T[0] - Rd[0], T[1] - Rd[1], T[2] - Rd[2]];
    gd.lage = { R, T };
    // weit gewandert: heile Fläche um die neue Stelle neu sammeln
    const c = bewegen(gd.lage, gd.mitte);
    const qm = gd.quellMitte!;
    if (Math.hypot(c[0] - qm[0], c[1] - qm[1], c[2] - qm[2]) > gd.weite * 0.3) {
      const r = auslaufen(this.quelleBauen(gd, c));
      if (typeof r === 'string') return r;
    }
    this.gegenstueckUebertragen(nf, lageBewerten(gd.band, gd.quelle, gd.mitte, gd.lage));
    return null;
  }

  /** Die heile Fläche in der aktuellen Lage rückwärts über jedes Loch legen, Naht vorher ausrichten */
  private gegenstueckUebertragen(nf: NeuFuellung, e: Einpassung) {
    const gd = nf.gegenstueckDaten!;
    const q = gd.quelle!;
    const lage = gd.lage!;
    const abbild = abbildVon(q.raster, lage);
    const einstellung = {
      streifen: Math.max(1.5, Math.min(4, gd.breite * 0.5)),
      // je besser die Stelle insgesamt passt, desto weniger darf an der Naht verschoben werden
      weg: Math.max(0.3, Math.min(4, gd.weite * 0.2, 3 * e.median)),
      kappe: Math.max(0.3, gd.weite * 0.03),
    };
    const pos: number[] = [];
    let vorher = 0;
    let nachher = 0;
    let max = 0;
    for (const l of nf.loecher) {
      const naht = nahtAusrichten(l.rand, l.f.nb, gd.band, q, lage, einstellung);
      vorher = Math.max(vorher, naht.vorher);
      nachher = Math.max(nachher, naht.nachher);
      max = Math.max(max, naht.max);
      // musste die Naht weit verschoben werden, setzt die heile Fläche breiter und weicher ein
      const uebergang = Math.min(0.15 * gd.weite, naht.max);
      const x = aufAbbildLegen(l.f, l.rand, abbild, Math.max(2, gd.weite * 0.3), naht.versatz, uebergang);
      for (let i = 0; i < x.length; i++) pos.push(x[i]);
    }
    nf.gegenstueck = Float64Array.from(pos);
    nf.gegenstueckInfo = { fehler: e.median, anteil: e.anteil, gespiegelt: e.gespiegelt, naht: { vorher, nachher, max } };
  }

  /**
   * Stempel am Mauszeiger: Lage, in der der Bereich mit seiner Mitte auf `punkt` läge (Normale
   * `normale`, zusätzlich um `winkel` gedreht). Gibt es schon eine Lage, bleiben Drehung und
   * Spiegelung; sonst bleibt „oben“ oben. null, wenn es (noch) nicht geht.
   */
  stempelLage(nf: NeuFuellung, punkt: V3, normale: V3, winkel = 0): Bewegung | null {
    const gd = this.gegenstueckVorbereiten(nf);
    if (typeof gd === 'string') return null;
    const n = einheit3([normale[0], normale[1], normale[2]]);
    let R: number[];
    if (gd.lage) R = mal(drehungVonNach(einheit3(anwenden(gd.lage.R, gd.nZiel)), n), gd.lage.R);
    else {
      // Rahmen aus Normale und „oben“ (z; bei fast waagerechten Flächen y)
      const rahmen = (nn: P3): number[] => {
        const oben: P3 = Math.abs(nn[2]) < 0.95 ? [0, 0, 1] : [0, 1, 0];
        const o = punkt3(oben, nn);
        const u = einheit3([oben[0] - o * nn[0], oben[1] - o * nn[1], oben[2] - o * nn[2]]);
        const r = einheit3([u[1] * nn[2] - u[2] * nn[1], u[2] * nn[0] - u[0] * nn[2], u[0] * nn[1] - u[1] * nn[0]]);
        // Spalten r, u, n
        return [r[0], u[0], nn[0], r[1], u[1], nn[1], r[2], u[2], nn[2]];
      };
      const Fz = rahmen(gd.nZiel);
      const Fq = rahmen(n);
      R = mal(Fq, [Fz[0], Fz[3], Fz[6], Fz[1], Fz[4], Fz[7], Fz[2], Fz[5], Fz[8]]);
    }
    if (winkel) R = mal(drehung([n[0] * winkel, n[1] * winkel, n[2] * winkel]), R);
    const Rm = anwenden(R, gd.mitte);
    return { R, T: [punkt[0] - Rm[0], punkt[1] - Rm[1], punkt[2] - Rm[2]] };
  }

  /** Die aktuelle Lage von „Heile Stelle übertragen“ (null = noch keine) */
  gegenstueckLage(nf: NeuFuellung): Bewegung | null {
    return nf.gegenstueckDaten?.lage ?? null;
  }

  /** Umriss des Bereichs in einer Lage: je Loch Punkte und Normalen (höchstens 160 je Loch) */
  stempelUmriss(nf: NeuFuellung, b: Bewegung): { p: P3; n: P3 }[][] {
    const gd = nf.gegenstueckDaten;
    if (!gd) return [];
    return nf.loecher.map((l, j) => {
      const schritt = Math.max(1, Math.floor(l.rand.length / 160));
      const r: { p: P3; n: P3 }[] = [];
      for (let i = 0; i < l.rand.length; i += schritt) {
        const p = bewegen(b, l.rand[i]);
        const n = anwenden(b.R, gd.randN[j][i]);
        r.push({ p: [p[0], p[1], p[2]], n: [n[0], n[1], n[2]] });
      }
      return r;
    });
  }

  /** Größe für den Stempel: so weit reicht das Band von der Mitte (mm) */
  stempelWeite(nf: NeuFuellung): number {
    const gd = this.gegenstueckVorbereiten(nf);
    return typeof gd === 'string' ? 0 : gd.weite;
  }

  /** Mittlere Normale der zusammenhängenden Fläche um Dreieck `d` bis Abstand `r` von `p` */
  mittlereNormale(d: number, p: V3, r: number): P3 {
    const n: P3 = [0, 0, 0];
    const gesehen = new Set<number>([d]);
    const offen = [d];
    const r2 = r * r;
    while (offen.length && gesehen.size < 6000) {
      const t = offen.pop()!;
      for (let k = 0; k < 3; k++) n[k] += this.fn[t * 3 + k] * this.fa[t];
      for (let k = 0; k < 3; k++) {
        const v = this.idx[t * 3 + k];
        for (const u of this.stern[v] ?? []) {
          if (gesehen.has(u) || u >= this.nD) continue;
          const w = this.idx[u * 3];
          if ((this.pos[w * 3] - p[0]) ** 2 + (this.pos[w * 3 + 1] - p[1]) ** 2 + (this.pos[w * 3 + 2] - p[2]) ** 2 > r2) continue;
          gesehen.add(u);
          offen.push(u);
        }
      }
    }
    return einheit3(n);
  }

  /** Lage der neu gefüllten Punkte nach Art (Glatt mit Spannung 0…1). Fehlertext, wenn die Art hier nicht geht. */
  fuellungZeigen(nf: NeuFuellung, art: Fuellart, spannung: number): Aenderung | string {
    if (art === 'kanten' && nf.kantenFehler) return nf.kantenFehler;
    // „Heile Stelle übertragen“: bis zum Klick auf die heile Stelle wird glatt gezeigt
    const quelle = art === 'flach' ? nf.flach : art === 'kanten' ? nf.kanten : art === 'gegenstueck' ? (nf.gegenstueck ?? nf.glatt) : art === 'schichten' ? (nf.schichten ?? nf.glatt) : null;
    const lage = quelle ?? mischen({ glatt: nf.glatt, flach: nf.flach } as Parameters<typeof mischen>[0], spannung);
    nf.punkte.forEach((v, i) => {
      for (let k = 0; k < 3; k++) this.pos[v * 3 + k] = lage[i * 3 + k];
    });
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    this.abschliessen(nf.punkte, a);
    return a;
  }

  /**
   * Netz umbauen: neue Dreiecke anhängen (Farbe wie das Dreieck `wie`), Dreiecke aus `weg`
   * entfernen und Punkte, die danach an keinem Dreieck mehr hängen, ebenfalls. Danach ist der
   * Bereich leer. Für Löcher (Durchstoßen); vorher `zugBeginnen`.
   */
  netzUmbauen(weg: Set<number>, neu: { ecken: [number, number, number]; wie: number }[], a: Aenderung, neuImBereich = false): Int32Array {
    this.topoMerken();
    const tb = this.tb;
    // Ohne `neuImBereich` ist der Bereich danach leer; sonst sind es genau die neuen Dreiecke
    if (neuImBereich) this.maske.fill(0, 0, this.nD);
    // 1. Neue Dreiecke anhängen
    this.platzD(this.nD + neu.length);
    for (const { ecken, wie } of neu) {
      const d = this.nD++;
      this.idx.set(ecken, d * 3);
      this.fil[d] = this.fil[wie];
      if (this.scan) for (let k = 0; k < 3; k++) this.scan[d * 3 + k] = this.scan[wie * 3 + k];
      this.maske[d] = neuImBereich ? 1 : 0;
    }
    // 2. Entfernen: von hinten nach vorn, das jeweils letzte Dreieck rückt in die Lücke
    const liste = [...weg].sort((x, y) => y - x);
    for (const t of liste) {
      const letztes = this.nD - 1;
      if (t !== letztes) {
        this.idx.copyWithin(t * 3, letztes * 3, letztes * 3 + 3);
        this.fil[t] = this.fil[letztes];
        if (this.scan) this.scan.copyWithin(t * 3, letztes * 3, letztes * 3 + 3);
        this.maske[t] = this.maske[letztes];
        const baum = tb.baeume.get(letztes);
        if (baum) tb.baeume.set(t, baum);
        else tb.baeume.delete(t);
      } else tb.baeume.delete(t);
      tb.baeume.delete(letztes);
      this.nD--;
    }
    // 3. Unbenutzte Punkte entfernen (Indizes neu durchzählen)
    const benutzt = new Uint8Array(this.nP);
    for (let i = 0; i < this.nD * 3; i++) benutzt[this.idx[i]] = 1;
    const neuNr = new Int32Array(this.nP).fill(-1);
    let n = 0;
    for (let v = 0; v < this.nP; v++) {
      if (!benutzt[v]) continue;
      if (n !== v) for (let k = 0; k < 3; k++) this.pos[n * 3 + k] = this.pos[v * 3 + k];
      neuNr[v] = n++;
    }
    for (let i = 0; i < this.nD * 3; i++) this.idx[i] = neuNr[this.idx[i]];
    this.nP = n;
    if (!neuImBereich) this.maske.fill(0, 0, this.nD);
    for (let d = 0; d < this.nD; d++) this.flaecheRechnen(d);
    this.sternBauen();
    this.sichten();
    // Die Anzeige muss alles neu aufbauen
    this.puffer++;
    a.topologie = true;
    for (let d = 0; d < this.nD; d++) a.dreiecke.add(d);
    if (this.zug) this.zug.geaendert = true;
    return neuNr;
  }

  /** Größe des Teils (für Tests und Anzeige) */
  grenzen(): { min: [number, number, number]; max: [number, number, number] } {
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < this.nP; v++) {
      if (this.stern[v].length === 0) continue;
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], this.pos[v * 3 + k]);
        max[k] = Math.max(max[k], this.pos[v * 3 + k]);
      }
    }
    return { min, max };
  }
}

// ------------------------------------------------------------ Übergabe an den Rechenkern

/**
 * Ein ganzes Teil für den Rechenkern („FWG1“, siehe `teil_lesen` in kern/src/uebertragung.rs):
 * Kennung, u32 Länge, JSON-Kopf (auf 4 Byte aufgefüllt), dann wie ein Teil im Format FWM1:
 * Punkte, Dreiecke, Filament je Dreieck, ggf. Scanfarben, Nummern und Texte der fein
 * bemalten Dreiecke.
 */
export function formKodieren(tb: TeilBemalung): Uint8Array {
  const t = tb.teil;
  const nP = t.positionen.length / 3;
  const nD = t.filament.length;
  const farbig = !!t.scanfarben && t.scanfarben.length === nD * 3 && nD > 0;
  const nummern: number[] = [];
  const texte: string[] = [];
  for (let d = 0; d < nD; d++) {
    const k = tb.baeume.get(d);
    if (k?.k) {
      nummern.push(d);
      texte.push(schreiben(k, tb.grund));
    } else if (!k && tb.unlesbarListe.has(d)) {
      const text = t.geteilt.get(d);
      if (text) {
        nummern.push(d);
        texte.push(text);
      }
    }
  }
  const kopf = new TextEncoder().encode(JSON.stringify({ teil: tb.nr, punkte: nP, dreiecke: nD, farbig, geteilt: nummern.length }));
  const text = new TextEncoder().encode(texte.join('\n'));
  const auf = (n: number) => Math.ceil(n / 4) * 4;
  const kopfLaenge = auf(kopf.length);
  let groesse = 8 + kopfLaenge + nP * 12 + nD * 12 + auf(nD);
  if (farbig) groesse += auf(nD * 3);
  if (nummern.length) groesse += nummern.length * 4 + 4 + auf(text.length);
  const b = new Uint8Array(groesse);
  const sicht = new DataView(b.buffer);
  b.set([0x46, 0x57, 0x47, 0x31]); // „FWG1“
  sicht.setUint32(4, kopfLaenge, true);
  b.fill(0x20, 8, 8 + kopfLaenge);
  b.set(kopf, 8);
  let pos = 8 + kopfLaenge;
  new Float32Array(b.buffer, pos, nP * 3).set(t.positionen);
  pos += nP * 12;
  new Uint32Array(b.buffer, pos, nD * 3).set(t.indizes);
  pos += nD * 12;
  b.set(t.filament, pos);
  pos += auf(nD);
  if (farbig) {
    b.set(t.scanfarben!, pos);
    pos += auf(nD * 3);
  }
  if (nummern.length) {
    new Uint32Array(b.buffer, pos, nummern.length).set(nummern);
    pos += nummern.length * 4;
    sicht.setUint32(pos, text.length, true);
    b.set(text, pos + 4);
    pos += 4 + auf(text.length);
  }
  return b;
}
