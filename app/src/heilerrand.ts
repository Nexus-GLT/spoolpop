/**
 * Bis zum heilen Rand (0.9.12): Malt man eine Delle nicht ganz an, liegt der Malrand selbst noch in
 * der Delle, und jede Füllung erbt sie. Deshalb wird vor dem Füllen geprüft, ob der Malrand heil ist:
 *
 *  1. Rund um die Stelle, etwas weiter draußen, liegt heile Fläche. Durch sie kommt eine Bezugsfläche:
 *     eine Ebene, sonst eine Fläche 2. Grades (Kugel, Zylinder und Kegel trifft sie genau). Ausreißer
 *     zählen nicht, denn auch draußen kann noch ein Stück Delle liegen. Passt beides nicht, ist das Teil
 *     dort vielleicht ein Drehkörper (Pilzhut, Vase): dann zeigt die gleiche Höhe ringsum, was heil ist.
 *  2. Wo der Malrand von der Bezugsfläche abweicht, wächst die Stelle um einen Dreiecksring, immer
 *     wieder, bis der Rand passt oder die Grenze erreicht ist.
 *
 *  3. Ist viel heile Fläche mit angemalt (bis um die Hutkante herum), passt ringsum oft keine Bezugsfläche.
 *     Dann wird die Fehlerstelle in der Markierung selbst gesucht und die Stelle auf sie verkleinert.
 *
 *  4. Große Delle (0.9.14): Liegt eine kleine Markierung mitten in einer großen, tiefen Delle, sieht der Ring
 *     ringsum nur die glatte Mulde selbst. Dann wird weiter draußen nach einer Ebene gesucht, die genau passt
 *     und gegen die die Markierung deutlich tiefer liegt; die Stelle wächst über die ganze Mulde. Reicht die
 *     Delle bis an eine Kante, kommen die Flächen dahinter (Seitenwand, Boden, Kerbe) mit ihrer Rundung dazu.
 *
 * Proben kommen gleichmäßig über die Fläche, nicht über die Ecken: CAD-Buchstaben haben auf ebenen Flächen
 * wenige riesige Dreiecke und in den Rundungen viele kleine. Geht die Stelle über eine scharfe Kante, hat
 * jede Seite ihre eigene Bezugsfläche. Über eine scharfe Kante hinweg wächst nichts (außer bei der großen
 * Delle). Nur Rechnung, ohne Fenster und ohne das Netz zu ändern.
 */

import type { Aenderung, Formung } from './formen.ts';
import { DreieckRaster, PunktBaum } from './gegenstueck.ts';
import { harmonisch, type Lochfuellung, type V3 } from './fuellung.ts';

/** Ab diesem Knick zwischen zwei Dreiecken ist eine Kante scharf */
const SCHARF = Math.cos((30 * Math.PI) / 180);
/** So weit darf der Malrand von der Bezugsfläche abweichen (mm bzw. Anteil am Radius der Stelle) */
const GENAU = 0.02;
const GENAU_ANTEIL = 0.003;
/** So weit wächst die Stelle höchstens über den Malrand hinaus (Anteil am Radius) */
const WACHSEN = 1.5;
/** Ringe für die Bezugsfläche: Abstand vom Malrand von … bis (Anteil am Radius), der weiteste zuerst */
const RINGE: readonly [number, number][] = [
  [0.6, 2.2],
  [0.35, 1.2],
  [0.15, 0.7],
];
/** Bis zu dieser Streuung (mm) trifft eine runde Bezugsfläche genau (Kugel, Zylinder, Kegel) */
const SICHER = 0.01;
/** Umgebung ist eben, wenn sie höchstens so weit von ihrer Ebene abweicht (mm bzw. Anteil am Radius) */
const EBEN = 0.05;
const EBEN_ANTEIL = 0.01;

const kreuz = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const punkt = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const einheit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Fläche, wie sie ohne den Fehler wäre */
export interface Bezug {
  /** Abstand mit Vorzeichen (+ = außen davor, in mm) */
  abstand(p: V3): number;
  /** Richtung nach außen bei p */
  normale(p: V3): V3;
  /** Streuung der heilen Fläche um den Bezug (mm) */
  readonly streuung: number;
  readonly eben: boolean;
  /** Gilt auch weit weg von den Punkten, aus denen er kommt */
  readonly sicher: boolean;
}

/**
 * Bezugsfläche w = c0 + c1u + c2v + c3u² + c4uv + c5v² + c6uw + c7vw + c8w² in einem Rahmen auf der
 * Fläche. Die Glieder mit w auf der rechten Seite machen Kugel, Zylinder und Kegel genau.
 */
class Flaeche2 implements Bezug {
  private readonly o: V3;
  private readonly e: [V3, V3, V3];
  private readonly l: number;
  private readonly c: number[];
  readonly streuung: number;
  readonly eben: boolean;
  readonly sicher: boolean;

  constructor(o: V3, e: [V3, V3, V3], l: number, c: number[], streuung: number) {
    this.o = o;
    this.e = e;
    this.l = l;
    this.c = c;
    this.streuung = streuung;
    this.eben = c.length === 3;
    this.sicher = this.eben || streuung <= SICHER;
  }

  private rechnen(p: V3): { f: number; g: V3 } {
    const d: V3 = [(p[0] - this.o[0]) / this.l, (p[1] - this.o[1]) / this.l, (p[2] - this.o[2]) / this.l];
    const [u, v, w] = [punkt(d, this.e[0]), punkt(d, this.e[1]), punkt(d, this.e[2])];
    const c = this.c;
    if (c.length === 3) return { f: w - c[0] - c[1] * u - c[2] * v, g: [-c[1], -c[2], 1] };
    return {
      f: w - (c[0] + c[1] * u + c[2] * v + c[3] * u * u + c[4] * u * v + c[5] * v * v + c[6] * u * w + c[7] * v * w + c[8] * w * w),
      g: [-(c[1] + 2 * c[3] * u + c[4] * v + c[6] * w), -(c[2] + c[4] * u + 2 * c[5] * v + c[7] * w), 1 - (c[6] * u + c[7] * v + 2 * c[8] * w)],
    };
  }

  /** Abstand mit Vorzeichen (+ = außen davor, in mm) */
  abstand(p: V3): number {
    const { f, g } = this.rechnen(p);
    return (f * this.l) / Math.max(0.2, Math.hypot(g[0], g[1], g[2]));
  }

  /** Normale der Bezugsfläche bei p (zeigt nach außen) */
  normale(p: V3): V3 {
    const { g } = this.rechnen(p);
    const [a, b, c] = this.e;
    return einheit([0, 1, 2].map((k) => g[0] * a[k] + g[1] * b[k] + g[2] * c[k]) as V3);
  }
}

/** Gleichungen A x = b lösen (symmetrisch, mit Zeilentausch); null, wenn es nicht geht */
function loesen(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((z, i) => [...z, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let j = i + 1; j < n; j++) if (Math.abs(M[j][i]) > Math.abs(M[p][i])) p = j;
    if (!(Math.abs(M[p][i]) > 1e-14)) return null;
    [M[i], M[p]] = [M[p], M[i]];
    for (let j = i + 1; j < n; j++) {
      const q = M[j][i] / M[i][i];
      for (let k = i; k <= n; k++) M[j][k] -= q * M[i][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let k = i + 1; k < n; k++) s -= M[i][k] * x[k];
    x[i] = s / M[i][i];
  }
  return x;
}

const glieder = (u: number, v: number, w: number, eben: boolean) => (eben ? [1, u, v] : [1, u, v, u * u, u * v, v * v, u * w, v * w, w * w]);

/** Wert, unter dem `anteil` des Gewichts liegt */
function quantil(werte: readonly number[], gewicht: readonly number[], anteil: number): number {
  const reihe = werte.map((_, i) => i).sort((a, b) => werte[a] - werte[b]);
  const ziel = anteil * gewicht.reduce((a, b) => a + b, 0);
  let s = 0;
  for (const i of reihe) if ((s += gewicht[i]) >= ziel) return werte[i];
  return reihe.length ? werte[reihe[reihe.length - 1]] : 0;
}

interface Anpassung {
  bezug: Bezug;
  /** Abweichung, die 70 % der Punkte einhalten (mm) */
  fehler: number;
}

/**
 * Fläche durch Punkte, von denen ein Teil nicht dazugehört (Rest der Delle). Die Delle liegt meist auf
 * einer Seite: darum wird auch mit je einem weggelassenen Sektor angefangen und der beste Anfang verfeinert.
 */
function anpassen(p: readonly V3[], g: readonly number[], mitte: V3, n: V3, l: number, eben: boolean): Anpassung | null {
  const zahl = eben ? 3 : 9;
  if (p.length < (eben ? 3 : 18)) return null;
  const e1 = einheit(Math.abs(n[0]) < 0.9 ? [0, n[2], -n[1]] : [-n[2], 0, n[0]]);
  const e: [V3, V3, V3] = [e1, kreuz(n, e1), n];
  const uvw = p.map((q): V3 => {
    const d: V3 = [(q[0] - mitte[0]) / l, (q[1] - mitte[1]) / l, (q[2] - mitte[2]) / l];
    return [punkt(d, e[0]), punkt(d, e[1]), punkt(d, e[2])];
  });
  const rechnen = (w: readonly number[]): Flaeche2 | null => {
    const A = Array.from({ length: zahl }, () => new Array<number>(zahl).fill(0));
    const b = new Array<number>(zahl).fill(0);
    let summe = 0;
    uvw.forEach((q, i) => {
      if (!(w[i] > 0)) return;
      const z = glieder(q[0], q[1], q[2], eben);
      summe += w[i];
      for (let j = 0; j < zahl; j++) {
        b[j] += w[i] * z[j] * q[2];
        for (let k = 0; k < zahl; k++) A[j][k] += w[i] * z[j] * z[k];
      }
    });
    if (!(summe > 0)) return null;
    // Auf fast ebener Fläche sagen die Glieder mit w nichts aus: dann bleiben sie klein
    for (let j = 0; j < zahl; j++) A[j][j] += summe * (j < 3 ? 1e-12 : j < 6 ? 1e-10 : 1e-8);
    const c = loesen(A, b);
    return c && new Flaeche2(mitte, e, l, c, 0);
  };
  const reste = (b: Bezug) => p.map((q) => Math.abs(b.abstand(q)));
  let beste: { r: number[]; fehler: number } | null = null;
  const winkel = uvw.map((q) => Math.atan2(q[1], q[0]));
  for (let s = -1; s < 8; s++) {
    const weg = (s * Math.PI) / 4;
    const b = rechnen(g.map((x, i) => (s >= 0 && Math.cos(winkel[i] - weg) > Math.cos((67.5 * Math.PI) / 180) ? 0 : x)));
    if (!b) continue;
    const r = reste(b);
    const fehler = quantil(r, g, 0.7);
    if (!beste || fehler < beste.fehler) beste = { r, fehler };
  }
  if (!beste) return null;
  let { r } = beste;
  let aus: Flaeche2 | null = null;
  for (let runde = 0; runde < 12; runde++) {
    // Ausreißer zählen immer weniger, weit draußen gar nicht (Tukey)
    const k = 4.7 * Math.max(1.48 * quantil(r, g, 0.5), 1e-5 * l, 1e-4);
    const b = rechnen(g.map((x, i) => (r[i] < k ? x * (1 - (r[i] / k) ** 2) ** 2 : 0)));
    if (!b) return null;
    aus = b;
    r = reste(b);
  }
  const b = aus!;
  return { bezug: new Flaeche2(b['o'], b['e'], b['l'], b['c'], 1.48 * quantil(r, g, 0.5)), fehler: quantil(r, g, 0.7) };
}

/** Höchstens so viele Punkte hat der Querschnitt eines Drehkörpers */
const QUERSCHNITT = 3000;

/** Drehkörper mit senkrechter Achse: Vergleich mit der heilen Fläche auf gleicher Höhe ringsum */
class Drehkoerper implements Bezug {
  readonly eben = false;
  readonly sicher = true;
  streuung = Infinity;
  private readonly x: number;
  private readonly y: number;
  private readonly baum: PunktBaum;
  /** Je Punkt des Querschnitts sein Nachbar links und rechts auf der Linie (−1 = Ende) */
  private readonly nachbar: Int32Array;

  /** `proben`: heile Punkte mit Normale */
  constructor(x: number, y: number, proben: readonly { p: V3; n: V3 }[]) {
    this.x = x;
    this.y = y;
    const flach = proben.map((e) => {
      const [dx, dy] = [e.p[0] - x, e.p[1] - y];
      const r = Math.hypot(dx, dy);
      return [r, e.p[2], ...einheit([r > 1e-6 ? (e.n[0] * dx + e.n[1] * dy) / r : 0, e.n[2], 0])];
    });
    // Gleiche Stellen ringsum zu einem Punkt zusammenfassen (Vorder- und Rückseite dünner Wände getrennt)
    let punkte: number[][] = [];
    for (let zelle = 0.05; ; zelle *= 1.6) {
      const zellen = new Map<string, number[]>();
      for (const [r, z, nr, nz] of flach) {
        const s = `${Math.round(r / zelle)},${Math.round(z / zelle)},${Math.round(Math.atan2(nz, nr))}`;
        const c = zellen.get(s);
        if (c) [r, z, nr, nz, 1].forEach((w, k) => (c[k] += w));
        else zellen.set(s, [r, z, nr, nz, 1]);
      }
      punkte = [...zellen.values()];
      if (punkte.length <= QUERSCHNITT) break;
    }
    const q = new Float64Array(punkte.length * 3);
    const n = new Float64Array(punkte.length * 3);
    punkte.forEach(([r, z, nr, nz, g], i) => {
      q.set([r / g, z / g, 0], i * 3);
      n.set(einheit([nr, nz, 0]), i * 3);
    });
    this.baum = new PunktBaum(q, n);
    const { p: bp, n: bn } = this.baum;
    this.nachbar = new Int32Array(punkte.length * 2).fill(-1);
    for (let i = 0; i < punkte.length; i++) {
      const weit = [Infinity, Infinity];
      for (let j = 0; j < punkte.length; j++) {
        const [dx, dy] = [bp[j * 3] - bp[i * 3], bp[j * 3 + 1] - bp[i * 3 + 1]];
        const d = dx * dx + dy * dy;
        if (d >= weit[0] && d >= weit[1]) continue;
        const t = dy * bn[i * 3] - dx * bn[i * 3 + 1];
        const h = dx * bn[i * 3] + dy * bn[i * 3 + 1];
        const seite = t > 0 ? 1 : 0;
        // Nur auf derselben Wand, und nicht der fast gleiche Punkt daneben
        if (d >= weit[seite] || Math.abs(t) < 0.02 || Math.abs(h) > Math.abs(t) || bn[i * 3] * bn[j * 3] + bn[i * 3 + 1] * bn[j * 3 + 1] < 0.3) continue;
        weit[seite] = d;
        this.nachbar[i * 2 + seite] = j;
      }
    }
  }

  /** Vergleich im Querschnitt: Abstand, Richtung nach außen und wie weit (mm) p neben den heilen Proben liegt */
  private messen(p: V3): { s: number; n: [number, number]; neben: number; r: number } {
    const r = Math.hypot(p[0] - this.x, p[1] - this.y);
    const i = this.baum.naechster([r, p[2], 0]);
    if (i < 0) return { s: 0, n: [0, 1], neben: Infinity, r };
    const { p: q, n } = this.baum;
    const [dx, dy] = [r - q[i * 3], p[2] - q[i * 3 + 1]];
    const [a, b] = [n[i * 3], n[i * 3 + 1]];
    const t = dy * a - dx * b;
    const j = this.nachbar[i * 2 + (t > 0 ? 1 : 0)];
    if (j < 0) return { s: dx * a + dy * b, n: [a, b], neben: Math.abs(t), r };
    // Zwischen zwei Proben liegt die heile Fläche auf ihrer Verbindung
    const [ex, ey] = [q[j * 3] - q[i * 3], q[j * 3 + 1] - q[i * 3 + 1]];
    const l = Math.hypot(ex, ey);
    const anteil = Math.max(0, Math.min(1, (dx * ex + dy * ey) / (l * l)));
    const vor = ex * b - ey * a > 0 ? 1 : -1;
    const m = einheit([a + (n[j * 3] - a) * anteil, b + (n[j * 3 + 1] - b) * anteil, 0]);
    return { s: ((dy * ex - dx * ey) / l) * vor, n: [m[0], m[1]], neben: l > 3 ? Math.min(anteil, 1 - anteil) * l : 0, r };
  }
  /** Wie weit (mm) neben den heilen Proben liegt p? */
  neben(p: V3): number {
    return this.messen(p).neben;
  }
  abstand(p: V3): number {
    return this.messen(p).s;
  }
  normale(p: V3): V3 {
    const { n, r, neben } = this.messen(p);
    if (neben === Infinity || r < 1e-6) return [0, 0, 1];
    return einheit([((p[0] - this.x) / r) * n[0], ((p[1] - this.y) / r) * n[0], n[1]]);
  }
}

/** So viele Punkte reichen, um die Achse eines Drehkörpers zu finden, und so viele für seinen Querschnitt */
const ACHSE = 3000;
const PROBEN = 40000;

/** Höchstens etwa `zahl` Einträge, gleichmäßig verteilt */
function ausduennen<T>(liste: readonly T[], zahl: number): readonly T[] {
  if (liste.length <= zahl) return liste;
  const schritt = liste.length / zahl;
  return Array.from({ length: zahl }, (_, i) => liste[Math.floor(i * schritt)]);
}

/**
 * Drehkörper rund um die Stelle suchen. Die Achse steht senkrecht und liegt dort, wo sich die Normalen der
 * Umgebung `ring` treffen. Geprüft wird an ihren Punkten `punkte`; `tabu`: diese Punkte sind keine heilen Proben.
 */
function drehkoerperSuchen(f: Formung, ring: readonly number[], punkte: readonly number[], tabu: (v: number) => boolean, grund: number): (Anpassung & { bezug: Drehkoerper; ebenFehler: number }) | null {
  const { fn, fa, idx, pos } = f;
  interface Zeile { a: number; b: number; c: number; g: number }
  const zeile = (x: number, y: number, nx: number, ny: number, g: number): Zeile | null => {
    const l = Math.hypot(nx, ny);
    return l > 0.1 ? { a: ny / l, b: -nx / l, c: (x * ny - y * nx) / l, g: g * l } : null;
  };
  /** Wo sich die Normalen treffen; null = alle fast gleich gerichtet, keine Achse */
  const achse = (reihen: readonly Zeile[]): [number, number] | null => {
    const g = reihen.map((z) => z.g);
    let w = g;
    let [x, y] = [0, 0];
    for (let runde = 0; runde < 10; runde++) {
      let [aa, ab, bb, ac, bc] = [0, 0, 0, 0, 0];
      reihen.forEach((z, i) => {
        aa += w[i] * z.a * z.a;
        ab += w[i] * z.a * z.b;
        bb += w[i] * z.b * z.b;
        ac += w[i] * z.a * z.c;
        bc += w[i] * z.b * z.c;
      });
      const det = aa * bb - ab * ab;
      if (!(det > 1e-3 * (aa + bb) ** 2)) return null;
      [x, y] = [(ac * bb - bc * ab) / det, (bc * aa - ac * ab) / det];
      const r = reihen.map((z) => Math.abs(z.a * x + z.b * y - z.c));
      const k = 4.7 * Math.max(1.48 * quantil(r, g, 0.5), 1e-3);
      w = g.map((q, i) => (r[i] < k ? q * (1 - (r[i] / k) ** 2) ** 2 : 0));
    }
    return [x, y];
  };
  const reihen = ausduennen(ring, ACHSE)
    .map((t) => {
      const m = [0, 1].map((k) => (pos[idx[t * 3] * 3 + k] + pos[idx[t * 3 + 1] * 3 + k] + pos[idx[t * 3 + 2] * 3 + k]) / 3);
      return zeile(m[0], m[1], fn[t * 3], fn[t * 3 + 1], fa[t]);
    })
    .filter((z) => z !== null);
  if (reihen.length < 30) return null;
  const grob = achse(reihen);
  if (!grob) return null;
  let [x, y] = grob;
  const heile: { p: V3; n: V3 }[] = [];
  // Feine Netze: ein Teil der Punkte reicht, ringsum gibt es jede Höhe oft genug
  const schritt = Math.max(1, Math.floor(f.nP / PROBEN));
  for (let v = 0; v < f.nP; v += schritt) {
    if (tabu(v) || !f.stern[v].length) continue;
    const n: V3 = [0, 0, 0];
    for (const t of f.stern[v]) {
      const e = idx[t * 3] === v ? 0 : idx[t * 3 + 1] === v ? 1 : 2;
      for (let k = 0; k < 3; k++) n[k] += fn[t * 3 + k] * f.fw[t * 3 + e];
    }
    if (Math.hypot(n[0], n[1], n[2]) > 0) heile.push({ p: [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]], n: einheit(n) });
  }
  // Nur Proben, die selbst zur Achse passen (nicht der Henkel an der Tasse)
  const passend = (grenze: number) => heile.filter(({ p, n }) => Math.abs(n[0] * (p[1] - y) - n[1] * (p[0] - x)) < grenze * (Math.hypot(p[0] - x, p[1] - y) || 1));
  // Rund um die Stelle ist die Achse nur ungefähr zu sehen, aus allen Proben ringsum genau
  const fein = ausduennen(passend(0.1), ACHSE).map(({ p, n }) => zeile(p[0], p[1], n[0], n[1], 1)).filter((z) => z !== null);
  const genauer = fein.length >= 30 ? achse(fein) : null;
  if (genauer) [x, y] = genauer;
  const proben = passend(0.03);
  if (proben.length < 50) return null;
  const bezug = new Drehkoerper(x, y, proben);
  const P = ausduennen(punkte, ACHSE).map((v): V3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
  const eins = P.map(() => 1);
  const r = P.map((p) => (bezug.neben(p) < 1 ? Math.abs(bezug.abstand(p)) : Infinity));
  const fehler = quantil(r, eins, 0.7);
  // Ein ovaler Hut ist fast rund: hier zählt nur, was genau passt
  if (!(fehler <= grund)) return null;
  bezug.streuung = 1.48 * quantil(r, eins, 0.5);
  return { bezug, fehler, ebenFehler: Infinity };
}

/** Punkte mit dem kleinsten Abstand zuerst (Heap) */
class Schlange {
  private s: number[] = [];
  private w: number[] = [];
  get laenge() {
    return this.s.length;
  }
  rein(s: number, w: number) {
    let i = this.s.length;
    this.s.push(s);
    this.w.push(w);
    while (i > 0) {
      const o = (i - 1) >> 1;
      if (this.w[o] <= this.w[i]) break;
      this.tauschen(i, o);
      i = o;
    }
  }
  raus(): [number, number] {
    const aus: [number, number] = [this.s[0], this.w[0]];
    const s = this.s.pop()!;
    const w = this.w.pop()!;
    if (this.s.length) {
      this.s[0] = s;
      this.w[0] = w;
      for (let i = 0; ; ) {
        let k = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < this.s.length && this.w[c] < this.w[k]) k = c;
        if (k === i) break;
        this.tauschen(i, k);
        i = k;
      }
    }
    return aus;
  }
  private tauschen(i: number, j: number) {
    [this.s[i], this.s[j]] = [this.s[j], this.s[i]];
    [this.w[i], this.w[j]] = [this.w[j], this.w[i]];
  }
}

/** Eine glatte Fläche neben der Stelle mit ihrer Bezugsfläche */
interface Nachbarflaeche {
  bezug: Bezug;
  /** So weit (mm) darf der Rand abweichen */
  grenze: number;
  /** Ringsum eben? */
  eben: boolean;
}

export interface HeilerRand {
  /** Die Stelle, wenn nötig gewachsen (Dreiecke, aufsteigend) */
  stelle: number[];
  /** So viele Dreiecke sind dazugekommen */
  dazu: number;
  /** Der Rand passt überall (oder es gab nichts zu vergleichen); false = Grenze erreicht, er liegt noch in der Delle */
  heil: boolean;
  /** Bezugsfläche, wenn es rund um die ganze Stelle nur eine gibt */
  bezug: Bezug | null;
  /** Die Bezugsfläche trifft genau (Ebene, Kugel, Zylinder, Kegel): was davon abweicht, ist der Fehler */
  genau: boolean;
  /** Umgebung eben? null = ließ sich nicht sagen */
  eben: boolean | null;
  /** Normale der heilen Fläche an einem Randpunkt p mit der Netznormale n; null = die des Netzes nehmen */
  normale(p: V3, n: V3): V3 | null;
  /** Lag ein Punkt der alten Fläche (Normale n) auf einer heilen Fläche? */
  warHeil(p: V3, n: V3): boolean;
  /** Es gibt überhaupt heile Fläche zum Vergleichen */
  vergleich: boolean;
  /** Die Stelle ist über eine große Delle bis zur heilen Fläche weiter draußen gewachsen */
  gross: boolean;
}

/** Stelle bis zum heilen Rand wachsen lassen. `fest`: diese Dreiecke kommen nie dazu (Unterseite auf der Platte) */
export function bisZumHeilenRand(f: Formung, stelle: readonly number[], fest: (d: number) => boolean = () => false, gross = true): HeilerRand {
  const drin = new Uint8Array(f.nD);
  for (const d of stelle) drin[d] = 1;
  const flaechen: Nachbarflaeche[] = [];
  let heil = true;
  let offen = false;
  const vorher = new Uint8Array(drin);
  let grossGewachsen = false;
  // Das größte Stück zuerst: wächst es über ein kleines hinweg (Splitter am Rand der Delle), gehört das dazu
  for (const stueck of stuecke(f, stelle, drin).sort((a, b) => b.length - a.length)) {
    const verschluckt = stueck.some((d) => f.ecken(d).some((v) => f.stern[v].some((t) => drin[t] && !vorher[t])));
    if (verschluckt) continue;
    const r = stueckWachsen(f, stueck, drin, fest, gross);
    flaechen.push(...r.flaechen);
    grossGewachsen ||= r.gross;
    heil &&= r.heil;
    offen ||= r.offen;
  }
  const aus: number[] = [];
  for (let d = 0; d < f.nD; d++) if (drin[d]) aus.push(d);
  return { ...ergebnis(aus, aus.length - new Set(stelle).size, heil, offen, flaechen), gross: grossGewachsen };
}

function ergebnis(aus: number[], dazu: number, heil: boolean, offen: boolean, flaechen: readonly Nachbarflaeche[]): HeilerRand {
  return {
    gross: false,
    stelle: aus,
    dazu,
    heil,
    bezug: flaechen.length === 1 && !offen ? flaechen[0].bezug : null,
    genau: flaechen.length === 1 && !offen && (flaechen[0].bezug.eben || flaechen[0].bezug.streuung <= SICHER || flaechen[0].bezug instanceof Kantenflaeche),
    eben: flaechen.length && !offen ? flaechen.length === 1 && flaechen[0].eben : null,
    normale: (p, n) => {
      let beste: { b: Bezug; n: V3; gleich: number } | null = null;
      for (const { bezug, grenze } of flaechen) {
        const s = Math.abs(bezug.abstand(p));
        const m = bezug.normale(p);
        const gleich = punkt(m, n);
        if (gleich < 0.75 || (beste && gleich <= beste.gleich)) continue;
        // Passt der Rand schon, weiß das Netz die Richtung selbst am besten, außer die Bezugsfläche trifft genau
        if (s <= grenze && !bezug.eben && bezug.streuung > SICHER) continue;
        beste = { b: bezug, n: m, gleich };
      }
      return beste?.n ?? null;
    },
    warHeil: (p, n) => flaechen.some(({ bezug, grenze }) => Math.abs(bezug.abstand(p)) <= grenze && punkt(bezug.normale(p), n) > 0.95),
    vergleich: flaechen.length > 0,
  };
}

/** Nur was mindestens so weit (mm) absteht, ist beim Suchen in der Markierung ein Fehler */
const KERN_AB = 0.15;
/** Suche mit kleinen Scheiben: so viele Mitten, ihre Radien (Anteil am Radius der Markierung), so viele Punkte je Ring */
const SCHEIBEN = 48;
const SCHEIBEN_RADIEN = [1.3, 0.9, 0.65, 0.5, 0.37, 0.27];
const SCHEIBEN_PUNKTE = 300;

/**
 * Die Fehlerstelle in einer großen Markierung suchen: was von der heilen Fläche abweicht, mit heilem Rand.
 * Als Vorbild dient ein Drehkörper (gleiche Höhe ringsum), sonst die Fläche durch einen Ring in der Markierung,
 * in dessen Mitte das Original deutlich absteht. null = nichts Eindeutiges gefunden. `fest` wie oben.
 */
export function fehlerstelleSuchen(f: Formung, stelle: readonly number[], fest: (d: number) => boolean = () => false): HeilerRand | null {
  const { fa, fn, pos, stern } = f;
  const P = (v: number): V3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  let flaeche = 0;
  const innen = new Set<number>();
  for (const d of stelle) {
    flaeche += fa[d];
    for (const v of f.ecken(d)) innen.add(v);
  }
  const radius = Math.sqrt(flaeche / Math.PI);
  if (!(radius > 0)) return null;
  // Umgebung der Markierung
  const abstand = new Map<number, number>();
  const schlange = new Schlange();
  for (const v of innen) {
    abstand.set(v, 0);
    schlange.rein(v, 0);
  }
  const ring = new Set<number>();
  const drin = new Set(stelle);
  while (schlange.laenge) {
    const [v, a] = schlange.raus();
    if (a > abstand.get(v)!) continue;
    for (const t of stern[v]) {
      if (drin.has(t)) continue;
      ring.add(t);
      for (const u of f.ecken(t)) {
        const b = a + Math.hypot(pos[u * 3] - pos[v * 3], pos[u * 3 + 1] - pos[v * 3 + 1], pos[u * 3 + 2] - pos[v * 3 + 2]);
        if (b >= (abstand.get(u) ?? Infinity) || b > RINGE[0][1] * radius) continue;
        abstand.set(u, b);
        schlange.rein(u, b);
      }
    }
  }
  const grund = Math.max(GENAU, GENAU_ANTEIL * radius);

  /** Stelle aus allem, was absteht, samt einem Ring heiler Dreiecke ringsum */
  const ausschneiden = (bezug: Bezug, grenze: number, anfang: Iterable<number>, gilt: (v: number) => boolean): HeilerRand | null => {
    const weg = (v: number) => (gilt(v) ? Math.abs(bezug.abstand(P(v))) : 0);
    const gesehen = new Set<number>();
    const kern = new Set<number>();
    for (const v0 of anfang) {
      if (gesehen.has(v0) || weg(v0) <= grenze) continue;
      gesehen.add(v0);
      const teil = [v0];
      let hoch = 0;
      for (let i = 0; i < teil.length; i++) {
        hoch = Math.max(hoch, weg(teil[i]));
        for (const t of stern[teil[i]])
          for (const u of f.ecken(t))
            if (!gesehen.has(u) && weg(u) > grenze) {
              gesehen.add(u);
              // Läuft es weit über die Markierung hinaus, passt das Vorbild nicht
              if ((abstand.get(u) ?? Infinity) > WACHSEN * radius) return null;
              teil.push(u);
            }
      }
      if (hoch >= Math.max(KERN_AB, 3 * grenze)) for (const v of teil) kern.add(v);
    }
    if (!kern.size) return null;
    const menge = new Set<number>();
    for (const t of f.sterne(kern)) if (!fest(t)) menge.add(t);
    // Nur noch ein Stück der Markierung, sonst ist nichts gewonnen
    let gross = 0;
    for (const t of menge) gross += fa[t];
    if (gross > 1.2 * flaeche) return null;
    return ergebnis([...menge].sort((a, b) => a - b), [...menge].filter((t) => !drin.has(t)).length, true, false, [{ bezug, grenze, eben: bezug.eben }]);
  };

  // 1. Drehkörper: die gleiche Höhe ringsum ist das Vorbild
  const ringpunkte = [...abstand.keys()].filter((v) => abstand.get(v)! > 0.1 * radius);
  // Proben möglichst weit weg: eine kleine Markierung kann noch mitten in der Delle liegen
  for (const weit of [Infinity, 0.75, 0.3]) {
    const rund = ringpunkte.length >= 12 ? drehkoerperSuchen(f, [...stelle, ...ring], ringpunkte, (v) => abstand.has(v) && abstand.get(v)! < weit * radius, grund) : null;
    if (!rund) continue;
    const { bezug } = rund;
    const kern = ausschneiden(bezug, Math.max(GENAU, 3 * bezug.streuung), innen, (v) => bezug.neben(P(v)) < 1);
    if (kern) return kern;
  }

  // 2. Kleine Scheiben: ringsum eine glatte Fläche, in der Mitte steht das Original ab
  const normale = (v: number): V3 => {
    const n: V3 = [0, 0, 0];
    for (const t of stern[v]) for (let k = 0; k < 3; k++) n[k] += fn[t * 3 + k] * fa[t];
    return einheit(n);
  };
  const alle = [...abstand.keys()];
  // Feine Netze ausdünnen: ein Punkt je Würfel reicht zum Suchen
  const zelle = radius / 18;
  const zellen = new Map<string, number>();
  for (const v of alle) {
    const s = P(v).map((x) => Math.floor(x / zelle)).join();
    if (!zellen.has(s)) zellen.set(s, v);
  }
  const proben = [...zellen.values()].map((v) => ({ v, p: P(v), n: normale(v), drin: innen.has(v) }));
  const weite = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // Mitten gleichmäßig über die Markierung verteilen (immer der Punkt, der am weitesten weg ist)
  const mitten: typeof proben = [];
  const naechste = proben.map((q) => (q.drin ? Infinity : -1));
  while (mitten.length < SCHEIBEN) {
    let i = 0;
    for (let j = 1; j < naechste.length; j++) if (naechste[j] > naechste[i]) i = j;
    if (!(naechste[i] > zelle)) break;
    mitten.push(proben[i]);
    proben.forEach((q, j) => (naechste[j] = Math.min(naechste[j], weite(q.p, proben[i].p))));
  }
  const funde: { bezug: Bezug; mitte: V3; r: number; guete: number; fehler: number; v: number[] }[] = [];
  for (const m of mitten)
    for (const anteil of SCHEIBEN_RADIEN) {
      const r = anteil * radius;
      const nah = proben.filter((q) => weite(q.p, m.p) < 1.6 * r && punkt(q.n, m.n) > 0);
      const aussen = nah.filter((q) => weite(q.p, m.p) > r);
      const mitteDrin = nah.filter((q) => weite(q.p, m.p) <= r);
      if (aussen.length < 18 || mitteDrin.length < 4) continue;
      const schritt = Math.max(1, aussen.length / SCHEIBEN_PUNKTE);
      const punkte: V3[] = [];
      const n: V3 = [0, 0, 0];
      for (let i = 0; i < aussen.length; i += schritt) {
        const q = aussen[Math.floor(i)];
        punkte.push(q.p);
        for (let k = 0; k < 3; k++) n[k] += q.n[k];
      }
      const a = anpassen(punkte, punkte.map(() => 1), m.p, einheit(n), r, false);
      if (!a || a.fehler > Math.max(0.06, 0.005 * r)) continue;
      const hoch = Math.max(...mitteDrin.map((q) => Math.abs(a.bezug.abstand(q.p))));
      if (hoch < KERN_AB || hoch < 10 * a.fehler) continue;
      funde.push({ bezug: a.bezug, mitte: m.p, r, guete: hoch / (a.fehler + 0.02), fehler: a.fehler, v: mitteDrin.filter((q) => Math.abs(a.bezug.abstand(q.p)) > 0.5 * hoch).map((q) => q.v) });
    }
  funde.sort((a, b) => b.guete - a.guete);
  // Der größte Fehler zählt (Fläche mal Höhe), nicht der einzelne Zacken daneben; gleich große: der am besten passende
  let beste: { kern: HeilerRand; menge: number } | null = null;
  const erledigt = new Set<number>();
  let versuche = 0;
  for (const { bezug, mitte, r, fehler, v } of funde) {
    if (versuche >= 60) break;
    if (v.every((u) => erledigt.has(u))) continue;
    versuche++;
    const grenze = Math.max(GENAU, 2 * fehler, 3 * bezug.streuung);
    const kern = ausschneiden(bezug, grenze, v, (u) => weite(P(u), mitte) <= 1.6 * r);
    // Reicht der Fehler bis über den Ring hinaus, ist die Scheibe zu klein
    if (!kern || kern.stelle.some((t) => f.ecken(t).some((u) => weite(P(u), mitte) > 1.5 * r))) continue;
    let menge = 0;
    for (const t of kern.stelle) {
      menge += f.ecken(t).reduce((s, u) => s + Math.abs(bezug.abstand(P(u))), 0) * fa[t];
      for (const u of f.ecken(t)) erledigt.add(u);
    }
    // Je ungenauer das Vorbild, desto mehr heile Fläche sieht nach Fehler aus
    menge /= grenze + GENAU;
    if (!beste || menge > 1.5 * beste.menge) beste = { kern, menge };
  }
  return beste?.kern ?? null;
}

/** Zusammenhängende Stücke der Stelle */
function stuecke(f: Formung, stelle: readonly number[], drin: Uint8Array): number[][] {
  const gesehen = new Set<number>();
  const aus: number[][] = [];
  for (const d0 of stelle) {
    if (gesehen.has(d0)) continue;
    gesehen.add(d0);
    const s = [d0];
    for (let i = 0; i < s.length; i++)
      for (let k = 0; k < 3; k++)
        for (const t of f.stern[f.idx[s[i] * 3 + k]])
          if (drin[t] && !gesehen.has(t)) {
            gesehen.add(t);
            s.push(t);
          }
    aus.push(s);
  }
  return aus;
}

/** Eine Probe auf der Fläche: Lage, Gewicht (mm²), Normale des Dreiecks, Abstand vom Malrand (mm) */
interface Probe {
  p: V3;
  w: number;
  n: V3;
  a: number;
}
/** So viele Proben höchstens je Fläche */
const PROBEN_MAX = 6000;
/** Hauptrichtung: Normalen bis zu diesem Winkel gehören dazu, und so viel der Fläche muss sie haben */
const HAUPT_WINKEL = Math.cos((10 * Math.PI) / 180);
const HAUPT_ANTEIL = 0.55;

/**
 * Proben gleichmäßig über die Dreiecke `g` verteilt (Mitten einer regelmäßigen Unterteilung). Der Abstand vom
 * Malrand wird über die nächste Ecke geschätzt. Dreiecke ohne bekannten Abstand bleiben weg.
 */
function flaechenProben(f: Formung, g: readonly number[], abstand: ReadonlyMap<number, number>, radius: number): Probe[] {
  const { idx, pos, fn, fa } = f;
  let gesamt = 0;
  for (const t of g) gesamt += fa[t];
  const zelle = Math.max(radius / 8, Math.sqrt(gesamt / PROBEN_MAX));
  const aus: Probe[] = [];
  for (const t of g) {
    const e = [idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]];
    if (e.every((v) => !abstand.has(v))) continue;
    const E = e.map((v): V3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
    const L = Math.max(1, Math.min(16, Math.round(Math.sqrt(fa[t]) / zelle)));
    const w = fa[t] / (L * L);
    const n: V3 = [fn[t * 3], fn[t * 3 + 1], fn[t * 3 + 2]];
    const rein = (u: number, v: number) => {
      const p: V3 = [0, 1, 2].map((k) => E[0][k] + (E[1][k] - E[0][k]) * u + (E[2][k] - E[0][k]) * v) as V3;
      let a = Infinity;
      e.forEach((q, k) => {
        const d = abstand.get(q);
        if (d !== undefined) a = Math.min(a, d + Math.hypot(p[0] - E[k][0], p[1] - E[k][1], p[2] - E[k][2]));
      });
      aus.push({ p, w, n, a });
    };
    for (let i = 0; i < L; i++)
      for (let j = 0; i + j < L; j++) {
        rein((i + 1 / 3) / L, (j + 1 / 3) / L);
        if (i + j < L - 1) rein((i + 2 / 3) / L, (j + 2 / 3) / L);
      }
  }
  return aus;
}

/** Proben wie bis 0.9.13: je Ecke eine, Gewicht ein Drittel der Dreiecke daran */
function eckenProben(gewicht: ReadonlyMap<number, number>, abstand: ReadonlyMap<number, number>, P: (v: number) => V3): Probe[] {
  const aus: Probe[] = [];
  for (const [v, w] of gewicht) aus.push({ p: P(v), w, n: [0, 0, 0], a: abstand.get(v)! });
  return aus;
}

/**
 * Die Richtung, in die der größte Teil der Fläche zeigt, mit den Proben dazu und ihrem Anteil.
 * `nahe`: nur Richtungen, die höchstens etwa 35° davon abweichen.
 */
function hauptrichtung(proben: readonly Probe[], nahe?: V3): { n: V3; proben: Probe[]; anteil: number } | null {
  let gesamt = 0;
  for (const q of proben) gesamt += q.w;
  if (!(gesamt > 0)) return null;
  let beste: { n: V3; s: number } | null = null;
  const schritt = Math.max(1, Math.floor(proben.length / 60));
  for (let i = 0; i < proben.length; i += schritt) {
    const c = proben[i].n;
    if (nahe && punkt(c, nahe) < 0.82) continue;
    let s = 0;
    const m: V3 = [0, 0, 0];
    for (const q of proben)
      if (punkt(q.n, c) > HAUPT_WINKEL) {
        s += q.w;
        for (let k = 0; k < 3; k++) m[k] += q.n[k] * q.w;
      }
    if (!beste || s > beste.s) beste = { n: einheit(m), s };
  }
  if (!beste) return null;
  const n = beste.n;
  const dazu = proben.filter((q) => punkt(q.n, n) > HAUPT_WINKEL);
  let s = 0;
  for (const q of dazu) s += q.w;
  return { n, proben: dazu, anteil: s / gesamt };
}

function stueckWachsen(f: Formung, stueck: number[], drin: Uint8Array, fest: (d: number) => boolean, grossErlaubt: boolean): { flaechen: Nachbarflaeche[]; heil: boolean; offen: boolean; gross: boolean } {
  const { idx, pos, fn, fa, stern } = f;
  const P = (v: number): V3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  let flaeche = 0;
  const mitte: V3 = [0, 0, 0];
  for (const d of stueck) {
    flaeche += fa[d];
    for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) mitte[j] += (pos[idx[d * 3 + k] * 3 + j] * fa[d]) / 3;
  }
  const radius = Math.sqrt(flaeche / Math.PI);
  const nichts = { flaechen: [], heil: true, offen: true, gross: false };
  if (!(radius > 0)) return nichts;
  for (let j = 0; j < 3; j++) mitte[j] /= flaeche;

  // Abstand vom Malrand, über die Kanten gemessen
  const weit = RINGE[0][1] * radius;
  const abstand = new Map<number, number>();
  const schlange = new Schlange();
  for (const d of stueck)
    for (let k = 0; k < 3; k++) {
      const v = idx[d * 3 + k];
      if (!abstand.has(v) && stern[v].some((t) => !drin[t])) {
        abstand.set(v, 0);
        schlange.rein(v, 0);
      }
    }
  const rand = [...abstand.keys()];
  if (rand.length < 3) return nichts;
  const ring = new Set<number>();
  while (schlange.laenge) {
    const [v, a] = schlange.raus();
    if (a > abstand.get(v)!) continue;
    for (const t of stern[v]) {
      if (drin[t]) continue;
      ring.add(t);
      for (let k = 0; k < 3; k++) {
        const u = idx[t * 3 + k];
        const b = a + Math.hypot(pos[u * 3] - pos[v * 3], pos[u * 3 + 1] - pos[v * 3 + 1], pos[u * 3 + 2] - pos[v * 3 + 2]);
        if (b >= (abstand.get(u) ?? Infinity)) continue;
        abstand.set(u, b);
        if (b <= weit) schlange.rein(u, b);
      }
    }
  }

  // Glatte Flächen: Dreiecke, die ohne scharfe Kante zusammenhängen
  const gruppe = new Map<number, number>();
  const gruppen: number[][] = [];
  for (const t0 of ring) {
    if (gruppe.has(t0)) continue;
    const g = [t0];
    gruppe.set(t0, gruppen.length);
    for (let i = 0; i < g.length; i++) {
      const t = g[i];
      for (let k = 0; k < 3; k++) {
        const a = idx[t * 3 + k];
        const b = idx[t * 3 + ((k + 1) % 3)];
        for (const u of stern[a]) {
          if (!ring.has(u) || gruppe.has(u)) continue;
          const o = u * 3;
          if (idx[o] !== b && idx[o + 1] !== b && idx[o + 2] !== b) continue;
          if (fn[t * 3] * fn[o] + fn[t * 3 + 1] * fn[o + 1] + fn[t * 3 + 2] * fn[o + 2] < SCHARF) continue;
          gruppe.set(u, gruppen.length);
          g.push(u);
        }
      }
    }
    gruppen.push(g);
  }
  const amRand = new Set<number>();
  for (const v of rand) for (const t of stern[v]) if (!drin[t]) amRand.add(gruppe.get(t)!);

  const aus: Nachbarflaeche[] = [];
  /** Alles, was in diesem Stück dazugekommen ist (falls doch die große Delle gilt) */
  const alleGewachsen: number[] = [];
  let heil = true;
  let offen = false;
  for (const nr of amRand) {
    const g = gruppen[nr];
    // Winzige Splitter am Rand (raue Stelle) sind keine eigene Fläche
    const gross = g.reduce((s, t) => s + fa[t], 0);
    if (gross < 0.02 * flaeche) continue;
    const gewicht = new Map<number, number>();
    for (const t of g) for (let k = 0; k < 3; k++) gewicht.set(idx[t * 3 + k], (gewicht.get(idx[t * 3 + k]) ?? 0) + fa[t] / 3);
    const n: V3 = [0, 0, 0];
    for (const t of g) for (let k = 0; k < 3; k++) n[k] += fn[t * 3 + k] * fa[t];
    if (!(Math.hypot(n[0], n[1], n[2]) > 0.3 * gross)) {
      offen = true;
      continue;
    }
    const grund = Math.max(GENAU, GENAU_ANTEIL * radius);
    let wahl: (Anpassung & { ebenFehler: number }) | null = null;
    // Proben gleichmäßig über die Fläche: ebene Flächen haben oft wenige riesige Dreiecke, Rundungen viele kleine.
    // Ohne große Delle (zweiter Versuch, wenn sie sich nicht füllen ließ) wie bis 0.9.13 über die Ecken.
    const proben = grossErlaubt ? flaechenProben(f, g, abstand, radius) : eckenProben(gewicht, abstand, P);
    for (const [von, bis] of RINGE) {
      let sel = proben.filter((q) => q.a >= von * radius && q.a <= bis * radius);
      // Bei großen Dreiecken (Würfel aus 12 Stück) liegen die Ecken viel weiter draußen: die zählen mit
      if (!grossErlaubt && sel.length < 24) sel = proben.filter((q) => q.a >= von * radius);
      if (sel.length < 3) continue;
      const punkte = sel.map((q) => q.p);
      let w = sel.map((q) => q.w);
      if (!grossErlaubt) {
        // Ein einzelnes riesiges Dreieck soll nicht alles bestimmen
        const deckel = 4 * quantil(w, w.map(() => 1), 0.5);
        w = w.map((x) => Math.min(x, deckel));
      }
      let ebene = anpassen(punkte, w, mitte, einheit(n), radius, true);
      // Liegt der größte Teil des Rings in einer Richtung (Buchstabe mit runden Kanten), zählt nur dieser Teil als Ebene
      const haupt = grossErlaubt ? hauptrichtung(sel) : null;
      if (haupt && haupt.anteil >= HAUPT_ANTEIL && haupt.anteil < 0.999) {
        const e = anpassen(haupt.proben.map((q) => q.p), haupt.proben.map((q) => q.w), mitte, haupt.n, radius, true);
        if (e && (!ebene || e.fehler < ebene.fehler)) ebene = e;
      }
      const a = ebene && ebene.fehler <= grund ? ebene : (anpassen(punkte, w, mitte, einheit(n), radius, false) ?? ebene);
      if (!a || !ebene) continue;
      if (!wahl || a.fehler < 0.5 * wahl.fehler) wahl = { ...a, ebenFehler: ebene.fehler };
      if (wahl.fehler <= grund) break;
    }
    if (!wahl || (wahl.fehler > grund && !wahl.bezug.sicher)) {
      const ringpunkte = [...gewicht.keys()].filter((v) => abstand.get(v)! >= RINGE[1][0] * radius);
      const inStelle = new Set<number>();
      for (const d of stueck) for (const v of f.ecken(d)) inStelle.add(v);
      // Proben möglichst weit weg von der Delle; bleiben bei einer großen Stelle zu wenige, auch nähere
      const rund =
        drehkoerperSuchen(f, g, ringpunkte, (v) => inStelle.has(v) || abstand.has(v), grund) ??
        drehkoerperSuchen(f, g, ringpunkte, (v) => inStelle.has(v) || (abstand.get(v) ?? Infinity) < 0.75 * radius, grund);
      if (rund && (!wahl || rund.fehler < wahl.fehler)) wahl = rund;
    }
    // Nichts Passendes: hier lässt sich nicht sagen, was heil ist
    if (!wahl || wahl.fehler > Math.max(0.1, 0.02 * radius)) {
      offen = true;
      continue;
    }
    const { bezug } = wahl;
    const grenze = Math.max(grund, 3 * bezug.streuung);
    const eben = wahl.ebenFehler <= Math.max(EBEN, EBEN_ANTEIL * radius);
    // Wachsen, immer um einen Ring, nur wo der Rand abweicht
    const meins = new Set(g);
    const gewachsen: number[] = [];
    let erreicht = false;
    let front = rand.filter((v) => stern[v].some((t) => meins.has(t)));
    while (front.length) {
      const neu: number[] = [];
      for (const v of front) {
        if (Math.abs(bezug.abstand(P(v))) <= grenze) continue;
        for (const t of stern[v]) {
          if (drin[t] || !meins.has(t) || fest(t)) continue;
          if (Math.max(...f.ecken(t).map((u) => abstand.get(u)!)) > WACHSEN * radius) {
            erreicht = true;
            continue;
          }
          neu.push(t);
        }
      }
      const naechste = new Set<number>();
      for (const t of neu) {
        if (!drin[t]) {
          gewachsen.push(t);
          alleGewachsen.push(t);
        }
        drin[t] = 1;
        for (const u of f.ecken(t)) naechste.add(u);
      }
      front = [...naechste].filter((v) => stern[v].some((t) => !drin[t]));
    }
    // Bis an die Grenze gewachsen und die runde Bezugsfläche trifft nur ungefähr: dann stimmt eher sie nicht
    if (erreicht && !bezug.sicher) {
      for (const t of gewachsen) drin[t] = 0;
      offen = true;
      continue;
    }
    if (erreicht) heil = false;
    aus.push({ bezug, grenze, eben });
  }
  // Kleine Markierung mitten in einer großen Delle: ringsum sieht man nur die Delle selbst, eine glatte Mulde.
  // Dann weiter draußen nach der heilen Ebene suchen; ebenso, wenn die Stelle bis an ihre Grenze gewachsen ist.
  if (grossErlaubt && (!heil || !aus.some((x) => x.eben))) {
    const gross = grosseDelle(f, rand, drin, fest, radius, mitte, stueck, alleGewachsen);
    if (gross) return { flaechen: [gross], heil: true, offen: false, gross: true };
  }
  return { flaechen: aus, heil, offen, gross: false };
}

/** Rundung zweier Flächen: Schnitt (beide innen, konvexe Kante) mit Radius r, wie eine gefaste Kante gedreht */
function rundMax(a: number, b: number, r: number): number {
  if (r <= 0) return Math.max(a, b);
  const u = Math.max(r + a, 0);
  const v = Math.max(r + b, 0);
  return Math.min(-r, Math.max(a, b)) + Math.hypot(u, v);
}

/**
 * Mehrere Ebenen mit gerundeten Kanten (Buchstabe mit runden Kanten): die erste ist die Fläche der Stelle.
 * Jeder weitere Teil ist eine Ebene oder eine Innenecke aus mehreren Ebenen (Kerbe am X: Vereinigung, Rundung
 * `r2`); `art` 1: das Teil liegt hinter der Vorderfläche und dem Teil (konvexe Kante), −1: Innenkante. Jede
 * Kante hat ihre eigene Rundung `r` (Seiten rund, Boden auf der Platte scharf).
 */
class Kantenflaeche implements Bezug {
  readonly eben = false;
  readonly sicher = true;
  readonly teile: readonly Kantenteil[];
  readonly streuung: number;
  private readonly vorne: Bezug;
  constructor(vorne: Bezug, teile: readonly Kantenteil[], streuung: number) {
    this.vorne = vorne;
    this.teile = teile;
    this.streuung = streuung;
  }
  abstand(p: V3): number {
    let d = this.vorne.abstand(p);
    for (const { b, art, r, r2 } of this.teile) {
      // Innenecke: das Teil liegt hinter einer der Ebenen
      let t = b[0].abstand(p);
      for (let i = 1; i < b.length; i++) t = -rundMax(-t, -b[i].abstand(p), r2);
      d = art * rundMax(art * d, art * t, r);
    }
    return d;
  }
  normale(p: V3): V3 {
    const h = 0.005;
    const g: V3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const a: V3 = [p[0], p[1], p[2]];
      const b: V3 = [p[0], p[1], p[2]];
      a[k] += h;
      b[k] -= h;
      g[k] = this.abstand(a) - this.abstand(b);
    }
    return einheit(g);
  }
}

/** Ein Teil der Kantenfläche: Ebene (oder Innenecke aus Ebenen), Art der Kante, Rundung zur Vorderfläche und in der Innenecke */
interface Kantenteil {
  b: readonly Bezug[];
  art: 1 | -1;
  r: number;
  r2: number;
}

/** Rundungen, die ausprobiert werden (mm) */
const RUNDUNGEN = [0, 0.3, 0.6, 1, 1.3, 1.6, 2, 2.5, 3, 4, 5, 6.5, 8];
/** So genau muss die Kantenfläche ringsum passen (mm): im Ring liegt oft noch ein Stück der Delle auf der Seite */
const KANTE_GENAU = 0.12;
/** Eine Seitenfläche zählt, wenn sie so viel des Rings hat */
const KANTE_ANTEIL = 0.06;

/**
 * Reicht die Stelle bis an eine Kante, kommen die Flächen dahinter dazu (Seitenwand, Boden, Kerbe), mit der
 * Rundung, die am besten zu den Proben `sel` passt. Nur, wenn es deutlich besser passt als die Ebene allein.
 */
function kantenDazu(sel: readonly Probe[], vorne: { bezug: Bezug; n: V3; proben: readonly Probe[] }, mitte: V3, l: number): Kantenflaeche | null {
  let gesamt = 0;
  for (const q of sel) gesamt += q.w;
  const fehlerVon = (b: Bezug) => quantil(sel.map((q) => Math.abs(b.abstand(q.p))), sel.map((q) => q.w), 0.7);
  // Die Rundung sitzt auf wenig Fläche: für sie zählt der mittlere Abstand (Ausreißer höchstens 1 mm)
  const mittel = (b: Bezug) => sel.reduce((s, q) => s + q.w * Math.min(1, Math.abs(b.abstand(q.p))), 0) / gesamt;
  const median = (werte: number[]) => quantil(werte, werte.map(() => 1), 0.5);
  // Weitere Ebenen in anderen Richtungen, die größte zuerst
  const seiten: { b: Bezug; proben: readonly Probe[]; art: 1 | -1; flaeche: number }[] = [];
  const richtungen: V3[] = [vorne.n];
  for (let i = 0; i < 5; i++) {
    const rest = sel.filter((q) => richtungen.every((n) => punkt(q.n, n) < 0.82));
    const h = hauptrichtung(rest);
    if (!h) break;
    richtungen.push(h.n);
    const flaeche = h.proben.reduce((s, q) => s + q.w, 0);
    if (flaeche / gesamt < KANTE_ANTEIL) continue;
    const e = anpassen(h.proben.map((q) => q.p), h.proben.map((q) => q.w), mitte, h.n, l, true);
    if (!e || e.fehler > 2 * GROSS_GENAU) continue;
    // Konvex: die Vorderfläche liegt hinter der neuen Ebene und umgekehrt
    const a = median(vorne.proben.map((q) => e.bezug.abstand(q.p)));
    const b = median(h.proben.map((q) => vorne.bezug.abstand(q.p)));
    if (a < 0 && b < 0) seiten.push({ b: e.bezug, proben: h.proben, art: 1, flaeche });
    else if (a > 0 && b > 0) seiten.push({ b: e.bezug, proben: h.proben, art: -1, flaeche });
  }
  if (!seiten.length) return null;
  // Konvexe Seiten, die zueinander eine Innenecke bilden (jede liegt vor der anderen), gehören zusammen
  const gruppe = seiten.map((_, i) => i);
  const wurzel = (i: number): number => (gruppe[i] === i ? i : (gruppe[i] = wurzel(gruppe[i])));
  for (let i = 0; i < seiten.length; i++)
    for (let j = i + 1; j < seiten.length; j++) {
      if (seiten[i].art !== 1 || seiten[j].art !== 1) continue;
      const a = median(seiten[i].proben.map((q) => seiten[j].b.abstand(q.p)));
      const b = median(seiten[j].proben.map((q) => seiten[i].b.abstand(q.p)));
      if (a > 0 && b > 0) gruppe[wurzel(j)] = wurzel(i);
    }
  const einheiten = new Map<number, { b: Bezug[]; art: 1 | -1; flaeche: number }>();
  seiten.forEach((s, i) => {
    const w = wurzel(i);
    const e = einheiten.get(w) ?? { b: [], art: s.art, flaeche: 0 };
    e.b.push(s.b);
    e.flaeche += s.flaeche;
    einheiten.set(w, e);
  });
  const allein = fehlerVon(vorne.bezug);
  let beste: { k: Kantenflaeche; fehler: number } | null = null;
  // Teile einzeln dazunehmen, die größten zuerst, nur was hilft; dabei die Rundungen
  let teile: Kantenteil[] = [];
  let jetzt = allein;
  let jetztMittel = mittel(vorne.bezug);
  for (const e of [...einheiten.values()].sort((x, y) => y.flaeche - x.flaeche)) {
    let gut: { k: Kantenflaeche; mittel: number } | null = null;
    const zweite: readonly number[] = e.b.length > 1 ? RUNDUNGEN : [0];
    for (const r of RUNDUNGEN)
      for (const r2 of zweite) {
        const k = new Kantenflaeche(vorne.bezug, [...teile, { b: e.b, art: e.art, r, r2 }], vorne.bezug.streuung);
        const m = mittel(k);
        if (!gut || m < gut.mittel) gut = { k, mittel: m };
      }
    const fehler = gut ? fehlerVon(gut.k) : Infinity;
    // Hilft das Teil? Am meisten zeigt sich das an der kleinen Fläche bei der Kante, also am Mittel
    if (gut && (fehler < 0.7 * jetzt || (gut.mittel < 0.85 * jetztMittel && fehler <= Math.max(jetzt, GROSS_GENAU)))) {
      teile = [...gut.k.teile];
      jetzt = fehler;
      jetztMittel = gut.mittel;
      beste = { k: gut.k, fehler };
    }
  }
  if (!beste) return null;
  return beste.fehler <= Math.max(KANTE_GENAU, GENAU_ANTEIL * l) ? beste.k : null;
}

/** Ringe für die große Delle: vom Malrand k bis 2k Radien entfernt, höchstens so weit (mm) */
const GROSS_RINGE = [0.5, 1, 2, 4, 8, 16];
const GROSS_MAX = 60;
/** So genau muss die Ebene weit draußen passen (mm), und so tief muss die Markierung mindestens daneben liegen */
const GROSS_GENAU = 0.03;
const GROSS_TIEF = 0.3;
/** Rundungen aus wenigen Dreiecken knicken stark: für die große Delle ist eine Kante erst ab hier scharf */
const SEHR_SCHARF = Math.cos((60 * Math.PI) / 180);
/** Kern der großen Delle: wo sie tiefer ist als dieser Anteil ihrer Tiefe; danach wächst sie noch so weit (mm, Anteil am Kernradius) */
const KERN_TIEFE = 0.5;
const SAUM_MIN = 2;
const SAUM_ANTEIL = 1;
/** So viel des Rings muss die Hauptrichtung weit draußen mindestens haben */
const GROSS_ANTEIL = 0.15;

/**
 * Große Delle, kleine Markierung: Weiter draußen liegt eine Ebene, die ringsum genau passt, und die Markierung
 * liegt deutlich (auf einer Seite) daneben. Dann wächst die Stelle über die ganze Mulde bis zum heilen Rand.
 * `vorher`: was das Stück schon gewachsen ist; gilt die große Delle, wird das ersetzt. null = keine gefunden.
 */
function grosseDelle(f: Formung, rand: readonly number[], drin: Uint8Array, fest: (d: number) => boolean, radius: number, mitte: V3, stueck: readonly number[], vorher: readonly number[]): Nachbarflaeche | null {
  const { idx, pos, fn, stern } = f;
  const P = (v: number): V3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  const weit = Math.min(2 * GROSS_RINGE[GROSS_RINGE.length - 1] * radius, GROSS_MAX);
  if (!(weit > 2 * GROSS_RINGE[0] * radius)) return null;
  // Was vorher dazugekommen ist, zählt hier wieder als draußen
  for (const t of vorher) drin[t] = 0;
  const zurueck = () => {
    for (const t of vorher) drin[t] = 1;
    return null;
  };
  // Die glatte Fläche ringsum (Nachbarn über keine sehr scharfe Kante), so weit, wie gerade gemessen erreichbar
  const glatt = new Set<number>();
  const liste: number[] = [];
  for (const v of rand) for (const t of stern[v]) if (!drin[t] && !glatt.has(t)) {
    glatt.add(t);
    liste.push(t);
  }
  const nahGenug = (t: number) => f.ecken(t).some((v) => Math.hypot(pos[v * 3] - mitte[0], pos[v * 3 + 1] - mitte[1], pos[v * 3 + 2] - mitte[2]) <= weit + radius);
  for (let i = 0; i < liste.length; i++) {
    const t = liste[i];
    for (let k = 0; k < 3; k++) {
      const [a, b] = [idx[t * 3 + k], idx[t * 3 + ((k + 1) % 3)]];
      for (const s of stern[a]) {
        if (s === t || glatt.has(s) || drin[s] || !stern[b].includes(s)) continue;
        if (fn[t * 3] * fn[s * 3] + fn[t * 3 + 1] * fn[s * 3 + 1] + fn[t * 3 + 2] * fn[s * 3 + 2] < SEHR_SCHARF || !nahGenug(s)) continue;
        glatt.add(s);
        liste.push(s);
      }
    }
  }
  // Abstand vom Malrand über die Kanten der glatten Fläche
  const abstand = new Map<number, number>();
  const schlange = new Schlange();
  for (const v of rand) {
    abstand.set(v, 0);
    schlange.rein(v, 0);
  }
  while (schlange.laenge) {
    const [v, a] = schlange.raus();
    if (a > abstand.get(v)!) continue;
    for (const t of stern[v]) {
      if (!glatt.has(t)) continue;
      for (let k = 0; k < 3; k++) {
        const u = idx[t * 3 + k];
        const b = a + Math.hypot(pos[u * 3] - pos[v * 3], pos[u * 3 + 1] - pos[v * 3 + 1], pos[u * 3 + 2] - pos[v * 3 + 2]);
        if (b >= (abstand.get(u) ?? Infinity)) continue;
        abstand.set(u, b);
        if (b <= weit) schlange.rein(u, b);
      }
    }
  }
  const G = [...glatt];
  const proben = flaechenProben(f, G, abstand, radius);
  const innen = new Set<number>();
  const summe: V3 = [0, 0, 0];
  for (const d of stueck) {
    for (const v of f.ecken(d)) innen.add(v);
    for (let k = 0; k < 3; k++) summe[k] += fn[d * 3 + k] * f.fa[d];
  }
  const nStueck = einheit(summe);
  for (const k of GROSS_RINGE) {
    const [von, bis] = [k * radius, 2 * k * radius];
    if (bis > weit) break;
    const sel = proben.filter((q) => q.a >= von && q.a <= bis);
    const haupt = sel.length >= 12 ? hauptrichtung(sel, nStueck) : null;
    // Weit draußen kommen Seitenwände und Rundungen dazu: gesucht ist die Fläche, die so liegt wie die Markierung
    if (!haupt || haupt.anteil < GROSS_ANTEIL || punkt(haupt.n, nStueck) < 0.8) continue;
    const e = anpassen(haupt.proben.map((q) => q.p), haupt.proben.map((q) => q.w), mitte, haupt.n, bis, true);
    if (!e || e.fehler > Math.max(GROSS_GENAU, GENAU_ANTEIL * bis)) continue;
    // Reicht die Delle bis an eine Kante, gehören die Flächen dahinter samt Rundung dazu
    const bezug: Bezug = kantenDazu(sel, { bezug: e.bezug, n: haupt.n, proben: haupt.proben }, mitte, bis) ?? e.bezug;
    const grenze = Math.max(GENAU, GENAU_ANTEIL * radius, 3 * e.bezug.streuung);
    // Die Markierung liegt deutlich daneben, fast ganz auf einer Seite
    const ab = [...innen].map((v) => bezug.abstand(P(v)));
    const tief = ab.reduce((m, x) => (Math.abs(x) > Math.abs(m) ? x : m), 0);
    if (Math.abs(tief) < Math.max(GROSS_TIEF, 10 * e.fehler)) continue;
    const daneben = ab.filter((x) => Math.abs(x) > grenze);
    if (daneben.filter((x) => Math.sign(x) === Math.sign(tief)).length < 0.9 * daneben.length) continue;
    // Wachsen bis zum heilen Rand, höchstens durch den Ring, aus dem die Ebene kommt
    const gewachsen: number[] = [];
    let erreicht = false;
    /** Um Ringe wachsen, solange der Rand weiter als `schwelle` danebenliegt; `nah`: nur diese Dreiecke */
    const wachsen = (start: readonly number[], schwelle: number, nah: (t: number) => boolean): number[] => {
      let front = start.slice();
      while (front.length && !erreicht) {
        const neu: number[] = [];
        for (const v of front) {
          if (Math.abs(bezug.abstand(P(v))) <= schwelle) continue;
          for (const t of stern[v]) {
            if (drin[t] || !glatt.has(t) || fest(t) || !nah(t)) continue;
            // Große ebene Dreiecke reichen weit hinaus: es zählt die Ecke, die am nächsten liegt. Der Abstand über
            // die Kanten durch eine tiefe Mulde ist länger als gerade gemessen: darum bis zum äußeren Ringrand
            if (Math.min(...f.ecken(t).map((u) => abstand.get(u) ?? Infinity)) > bis) {
              erreicht = true;
              break;
            }
            neu.push(t);
          }
        }
        const naechste = new Set<number>();
        for (const t of neu) {
          if (!drin[t]) gewachsen.push(t);
          drin[t] = 1;
          for (const u of f.ecken(t)) naechste.add(u);
        }
        front = [...naechste].filter((v) => stern[v].some((t) => !drin[t]));
      }
      return front;
    };
    // Erst der Kern der Delle (bis zur halben Tiefe): kleine Ungenauigkeiten der Bezugsfläche weiter
    // draußen (Ecke zweier Rundungen) lassen die Stelle so nicht davonlaufen
    const kernSchwelle = Math.max(grenze, KERN_TIEFE * Math.abs(tief));
    wachsen(rand, kernSchwelle, () => true);
    // Dann der flache Auslauf, nur ein Stück über den Kern hinaus
    if (!erreicht) {
      const kernRand: number[] = [];
      let flaeche = 0;
      const kern = new Set<number>([...stueck, ...gewachsen]);
      for (const t of kern) {
        flaeche += f.fa[t];
        for (const v of f.ecken(t)) if (stern[v].some((u) => !drin[u])) kernRand.push(v);
      }
      const saum = Math.max(SAUM_MIN, SAUM_ANTEIL * Math.sqrt(flaeche / Math.PI));
      const vomKern = new Map<number, number>();
      const s2 = new Schlange();
      for (const v of kernRand) {
        vomKern.set(v, 0);
        s2.rein(v, 0);
      }
      while (s2.laenge) {
        const [v, a] = s2.raus();
        if (a > vomKern.get(v)!) continue;
        for (const t of stern[v]) {
          if (!glatt.has(t) || drin[t]) continue;
          for (const u of f.ecken(t)) {
            const b = a + Math.hypot(pos[u * 3] - pos[v * 3], pos[u * 3 + 1] - pos[v * 3 + 1], pos[u * 3 + 2] - pos[v * 3 + 2]);
            if (b >= (vomKern.get(u) ?? Infinity)) continue;
            vomKern.set(u, b);
            if (b <= saum) s2.rein(u, b);
          }
        }
      }
      // Was dort tiefer liegt als der Kernrand, ist keine Delle mehr, sondern Form, die die Bezugsfläche nicht kennt
      wachsen(kernRand, grenze, (t) => Math.min(...f.ecken(t).map((u) => vomKern.get(u) ?? Infinity)) <= saum && f.ecken(t).every((u) => Math.abs(bezug.abstand(P(u))) <= kernSchwelle));
    }
    if (erreicht) {
      for (const t of gewachsen) drin[t] = 0;
      continue;
    }
    return { bezug, grenze, eben: bezug.eben };
  }
  return zurueck();
}

/**
 * Füllung auf die Bezugsfläche legen: Die neuen Punkte liegen genau auf der heilen Fläche, kleine
 * Abweichungen am Rand laufen nach innen weich aus. `lage` ist die Lage der neuen Punkte (Start: glatt).
 */
export function aufBezugLegen(bezug: Bezug, f: Lochfuellung, rand: readonly V3[], lage: Float64Array): Float64Array {
  const ab = new Float64Array(f.m + f.nI);
  rand.forEach((p, i) => (ab[i] = bezug.abstand(p)));
  harmonisch(f.nb, f.m, ab, 1);
  const aus = new Float64Array(lage.length);
  for (let i = 0; i < f.nI; i++) {
    const p: V3 = [lage[i * 3], lage[i * 3 + 1], lage[i * 3 + 2]];
    for (let runde = 0; runde < 4; runde++) {
      const n = bezug.normale(p);
      const s = bezug.abstand(p) - ab[f.m + i];
      for (let k = 0; k < 3; k++) p[k] -= s * n[k];
    }
    aus.set(p, i * 3);
  }
  // An gerundeten Kanten (Kantenfläche) rutschen die Punkte beim Andrücken zusammen und die Dreiecke falten:
  // ein paar Runden in der Fläche gleichmäßig verteilen und wieder andrücken
  if (bezug instanceof Kantenflaeche) {
    const lage2 = (j: number): V3 => (j < f.m ? rand[j] : [aus[(j - f.m) * 3], aus[(j - f.m) * 3 + 1], aus[(j - f.m) * 3 + 2]]);
    for (let runde = 0; runde < KANTE_GLAETTEN; runde++) {
      const neu = new Float64Array(aus.length);
      for (let i = 0; i < f.nI; i++) {
        const nb = f.nb[f.m + i];
        const m: V3 = [0, 0, 0];
        for (const j of nb) {
          const q = lage2(j);
          for (let k = 0; k < 3; k++) m[k] += q[k] / nb.length;
        }
        for (let r = 0; r < 4; r++) {
          const n = bezug.normale(m);
          const s = bezug.abstand(m) - ab[f.m + i];
          for (let k = 0; k < 3; k++) m[k] -= s * n[k];
        }
        neu.set(m, i * 3);
      }
      aus.set(neu);
    }
  }
  return aus;
}

/** So oft werden die Punkte auf einer Kantenfläche verteilt */
const KANTE_GLAETTEN = 6;

/**
 * Punkte der Stelle selbst auf die Bezugsfläche schieben, ohne neues Netz: für Stellen, die um eine runde
 * Kante herumgehen und sich deshalb nicht neu füllen lassen. Der Rand bleibt stehen.
 */
export function aufBezugSchieben(f: Formung, stelle: readonly number[], bezug: Bezug): Aenderung {
  const drin = new Set(stelle);
  const punkte = new Set<number>();
  for (const d of stelle) for (const v of f.ecken(d)) if (f.stern[v].every((t) => drin.has(t))) punkte.add(v);
  for (const v of punkte) {
    const p: V3 = [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
    for (let runde = 0; runde < 6; runde++) {
      const n = bezug.normale(p);
      const s = bezug.abstand(p);
      for (let k = 0; k < 3; k++) p[k] -= s * n[k];
    }
    f.pos.set(p, v * 3);
  }
  const a: Aenderung = { dreiecke: f.sterne(punkte), topologie: false };
  f.abschliessenVonAussen(a);
  return a;
}

/**
 * Delle nur auffüllen (`seite` = 1), Beule nur abtragen (−1): Wo die Füllung eine heile Rundung in der
 * Markierung abschneiden (oder aufpolstern) würde, bleibt die alte Fläche stehen. `lage`: neue Punkte,
 * `normalen`: ihre Richtung nach außen, `original`: Ecken der alten Dreiecke (9 Zahlen je Dreieck).
 */
export function nurEineSeite(seite: 1 | -1, original: Float64Array, f: Lochfuellung, lage: Float64Array, normalen: Float64Array, weit: number): Float64Array {
  const zahl = original.length / 9;
  const nor = new Float64Array(zahl * 3);
  for (let t = 0; t < zahl; t++) {
    const E = (e: number): V3 => [original[t * 9 + e * 3], original[t * 9 + e * 3 + 1], original[t * 9 + e * 3 + 2]];
    const [a, b, c] = [E(0), E(1), E(2)];
    nor.set(einheit(kreuz([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]])), t * 3);
  }
  const raster = new DreieckRaster(original, nor);
  // So weit (entlang der Normale) steht die alte Fläche über der neuen; am Rand liegen beide gleich
  let hub = new Float64Array(f.m + f.nI);
  for (let i = 0; i < f.nI; i++) {
    const p: V3 = [lage[i * 3], lage[i * 3 + 1], lage[i * 3 + 2]];
    const n: V3 = [normalen[i * 3] * seite, normalen[i * 3 + 1] * seite, normalen[i * 3 + 2] * seite];
    const treffer = raster.strahl(p, n, weit);
    if (treffer.length) hub[f.m + i] = Math.max(0, treffer.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a)));
  }
  // An der Übergangslinie weich auslaufen lassen
  for (let runde = 0; runde < 2; runde++) {
    const neu = hub.slice();
    for (let v = f.m; v < hub.length; v++) {
      let s = 0;
      for (const w of f.nb[v]) s += hub[w];
      neu[v] = 0.5 * hub[v] + (0.5 * s) / (f.nb[v].length || 1);
    }
    hub = neu;
  }
  const aus = Float64Array.from(lage);
  for (let i = 0; i < f.nI; i++) for (let k = 0; k < 3; k++) aus[i * 3 + k] += hub[f.m + i] * normalen[i * 3 + k] * seite;
  return aus;
}
