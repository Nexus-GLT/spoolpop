/**
 * Neu füllen (Werkzeug „Bereich“): Die kaputte Stelle wird herausgenommen und das Loch mit
 * frischen, gleichmäßigen Dreiecken geschlossen, wie „Erase & Fill“ in Meshmixer.
 *
 *  - flach: wie eine gespannte Haut über dem Rand (Membran, harmonisch)
 *  - glatt: wölbt sich so weiter, wie die Fläche am Rand läuft (biharmonisch; ein Streifen
 *    gedachter Punkte außen am Rand gibt die Richtung der Fläche vor)
 *  - kanten: die ebenen Flächen rundherum werden verlängert, Kanten und Ecken bekommen die
 *    Rundung von nebenan
 *  - gegenstueck: eine heile Stelle des Modells wird passend gedreht oder gespiegelt über den
 *    Bereich gelegt (Einpassen in gegenstueck.ts, Übertragen der Höhen hier mit aufAbbildLegen)
 *  - schichten: jede Druckschicht liegt zwischen der heilen darunter und darüber (schichtautomatik.ts)
 *
 * Hier steckt nur die Rechnung (ohne three.js und ohne das Netz des Modells), damit sie sich
 * ohne Fenster prüfen lässt. Das Herausnehmen und Einsetzen macht die Formung (formen.ts).
 */

import type { Abbild } from './gegenstueck.ts';
import { auslaufen, Takt, type Rechnung } from './schritte.ts';

export type V3 = [number, number, number];
export type Fuellart = 'glatt' | 'flach' | 'kanten' | 'gegenstueck' | 'schichten';

/** So viele neue Punkte höchstens (sonst wird das Raster gröber) */
export const FUELL_MAX_PUNKTE = 9000;

const kreuz = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const punkt = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const laenge = (a: V3) => Math.hypot(a[0], a[1], a[2]);

// ------------------------------------------------------------ Gebiet in der Ebene

/** Ebene Lage des Lochs: Randpunkte 0..m-1 (gegen den Uhrzeigersinn), dann die Punkte innen */
export interface Gebiet {
  uv: number[];
  m: number;
  /** Dreiecke (je drei Nummern), gegen den Uhrzeigersinn wie der Rand */
  dreiecke: number[];
  /** Rasterweite in der Ebene */
  h2: number;
  /** Der Rand ließ sich nicht flach hinlegen, er liegt auf einem Kreis */
  kreis: boolean;
  /** mm auf dem Modell je Einheit in der Ebene (über den Umfang) */
  masstab: number;
}

const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/** Schneiden sich die Strecken (a,b) und (c,d) (auch Berühren zählt)? */
function streckenSchneiden(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
  eps: number,
): boolean {
  const d1 = orient(cx, cy, dx, dy, ax, ay);
  const d2 = orient(cx, cy, dx, dy, bx, by);
  const d3 = orient(ax, ay, bx, by, cx, cy);
  const d4 = orient(ax, ay, bx, by, dx, dy);
  if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) return true;
  const auf = (px: number, py: number, qx: number, qy: number, rx: number, ry: number, d: number) =>
    Math.abs(d) <= eps &&
    Math.min(px, qx) - 1e-12 <= rx &&
    rx <= Math.max(px, qx) + 1e-12 &&
    Math.min(py, qy) - 1e-12 <= ry &&
    ry <= Math.max(py, qy) + 1e-12;
  return (
    auf(cx, cy, dx, dy, ax, ay, d1) || auf(cx, cy, dx, dy, bx, by, d2) || auf(ax, ay, bx, by, cx, cy, d3) || auf(ax, ay, bx, by, dx, dy, d4)
  );
}

/** Ist der Linienzug (geschlossen) ohne Überschneidung und gegen den Uhrzeigersinn? */
export function einfachesVieleck(uv: number[], m: number): boolean {
  let flaeche = 0;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    flaeche += uv[i * 2] * uv[j * 2 + 1] - uv[j * 2] * uv[i * 2 + 1];
  }
  if (!(flaeche > 0)) return false;
  // Größe für die Toleranz
  let groesse = 0;
  for (let i = 0; i < m * 2; i++) groesse = Math.max(groesse, Math.abs(uv[i]));
  const eps = 1e-12 * (groesse * groesse + 1);
  // Gitter über die Strecken, damit nicht jede mit jeder verglichen werden muss
  let minx = Infinity,
    miny = Infinity,
    maxx = -Infinity,
    maxy = -Infinity;
  for (let i = 0; i < m; i++) {
    minx = Math.min(minx, uv[i * 2]);
    maxx = Math.max(maxx, uv[i * 2]);
    miny = Math.min(miny, uv[i * 2 + 1]);
    maxy = Math.max(maxy, uv[i * 2 + 1]);
  }
  const zellen = Math.max(1, Math.ceil(Math.sqrt(m)));
  const zx = (maxx - minx) / zellen || 1;
  const zy = (maxy - miny) / zellen || 1;
  const fach = new Map<number, number[]>();
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const x0 = Math.floor((Math.min(uv[i * 2], uv[j * 2]) - minx) / zx);
    const x1 = Math.floor((Math.max(uv[i * 2], uv[j * 2]) - minx) / zx);
    const y0 = Math.floor((Math.min(uv[i * 2 + 1], uv[j * 2 + 1]) - miny) / zy);
    const y1 = Math.floor((Math.max(uv[i * 2 + 1], uv[j * 2 + 1]) - miny) / zy);
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const k = x * 100003 + y;
        const l = fach.get(k);
        if (l) l.push(i);
        else fach.set(k, [i]);
      }
  }
  const geprueft = new Set<number>();
  for (const liste of fach.values()) {
    for (let x = 0; x < liste.length; x++) {
      for (let y = x + 1; y < liste.length; y++) {
        const i = Math.min(liste[x], liste[y]);
        const j = Math.max(liste[x], liste[y]);
        if (j === i + 1 || (i === 0 && j === m - 1)) continue;
        const k = i * m + j;
        if (geprueft.has(k)) continue;
        geprueft.add(k);
        const i2 = (i + 1) % m;
        const j2 = (j + 1) % m;
        if (
          streckenSchneiden(uv[i * 2], uv[i * 2 + 1], uv[i2 * 2], uv[i2 * 2 + 1], uv[j * 2], uv[j * 2 + 1], uv[j2 * 2], uv[j2 * 2 + 1], eps)
        )
          return false;
      }
    }
  }
  return true;
}

/** Vieleck in Dreiecke zerlegen (Ohren abschneiden). null, wenn es nicht geht. */
export function ohrenSchneiden(uv: number[], m: number): number[] | null {
  const vor = new Int32Array(m);
  const nach = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    vor[i] = (i + m - 1) % m;
    nach[i] = (i + 1) % m;
  }
  let groesse = 0;
  for (let i = 0; i < m * 2; i++) groesse = Math.max(groesse, Math.abs(uv[i]));
  const eps = 1e-12 * (groesse * groesse + 1);
  const x = (i: number) => uv[i * 2];
  const y = (i: number) => uv[i * 2 + 1];
  const istOhr = (b: number): boolean => {
    const a = vor[b];
    const c = nach[b];
    if (orient(x(a), y(a), x(b), y(b), x(c), y(c)) <= eps) return false;
    for (let v = nach[c]; v !== a; v = nach[v]) {
      // Punkt im Dreieck (Rand eingeschlossen)?
      if (
        orient(x(a), y(a), x(b), y(b), x(v), y(v)) >= -eps &&
        orient(x(b), y(b), x(c), y(c), x(v), y(v)) >= -eps &&
        orient(x(c), y(c), x(a), y(a), x(v), y(v)) >= -eps
      )
        return false;
    }
    return true;
  };
  const tri: number[] = [];
  let zahl = m;
  let i = 0;
  let ohneOhr = 0;
  while (zahl > 3) {
    if (istOhr(i)) {
      const a = vor[i];
      const c = nach[i];
      tri.push(a, i, c);
      nach[a] = c;
      vor[c] = a;
      zahl--;
      ohneOhr = 0;
      i = a;
    } else {
      i = nach[i];
      if (++ohneOhr > zahl) return null;
    }
  }
  const a = vor[i];
  const c = nach[i];
  if (orient(x(a), y(a), x(i), y(i), x(c), y(c)) <= 0) return null;
  tri.push(a, i, c);
  return tri;
}

/**
 * Dreiecksnetz mit Nachbarn, für das Einfügen von Punkten mit Kantenklappen (Delaunay, die
 * Randkanten bleiben fest). N[3t+k] = Dreieck jenseits der Kante (T[3t+k], T[3t+k+1]), -1 = Rand.
 */
class Netz2 {
  T: number[];
  N: number[];
  uv: number[];
  constructor(uv: number[], tri: number[]) {
    this.uv = uv;
    this.T = tri.slice();
    this.N = new Array(tri.length).fill(-1);
    const kante = new Map<number, number>();
    const n = uv.length / 2 + 1;
    for (let t = 0; t < tri.length / 3; t++) {
      for (let k = 0; k < 3; k++) {
        const a = tri[t * 3 + k];
        const b = tri[t * 3 + ((k + 1) % 3)];
        const gegen = kante.get(b * n + a);
        if (gegen !== undefined) {
          // gegen = Stelle (3u + j) der Gegenkante im Nachbardreieck u
          this.N[t * 3 + k] = Math.floor(gegen / 3);
          this.N[gegen] = t;
          kante.delete(b * n + a);
        } else kante.set(a * n + b, t * 3 + k);
      }
    }
  }

  get anzahl() {
    return this.T.length / 3;
  }

  private ux(i: number) {
    return this.uv[i * 2];
  }
  private uy(i: number) {
    return this.uv[i * 2 + 1];
  }

  /** Liegt d im Umkreis von (a, b, c)? (a, b, c gegen den Uhrzeigersinn) */
  private imUmkreis(a: number, b: number, c: number, d: number): boolean {
    const dx = this.ux(d),
      dy = this.uy(d);
    const ax = this.ux(a) - dx,
      ay = this.uy(a) - dy;
    const bx = this.ux(b) - dx,
      by = this.uy(b) - dy;
    const cx = this.ux(c) - dx,
      cy = this.uy(c) - dy;
    const det =
      (ax * ax + ay * ay) * (bx * cy - cx * by) - (bx * bx + by * by) * (ax * cy - cx * ay) + (cx * cx + cy * cy) * (ax * by - bx * ay);
    return det > 1e-10;
  }

  private nachbarTauschen(t: number, alt: number, neu: number) {
    if (t < 0) return;
    for (let k = 0; k < 3; k++)
      if (this.N[t * 3 + k] === alt) {
        this.N[t * 3 + k] = neu;
        return;
      }
  }

  /** Kante k von t klappen, wenn sie nicht Delaunay ist. Gibt true zurück, wenn geklappt. */
  private klappen(t: number, k: number, stapel: number[]): boolean {
    const u = this.N[t * 3 + k];
    if (u < 0) return false;
    const T = this.T;
    const a = T[t * 3 + k];
    const b = T[t * 3 + ((k + 1) % 3)];
    const c = T[t * 3 + ((k + 2) % 3)];
    let j = 0;
    for (; j < 3; j++) if (T[u * 3 + j] === b && T[u * 3 + ((j + 1) % 3)] === a) break;
    if (j === 3) return false;
    const d = T[u * 3 + ((j + 2) % 3)];
    if (!this.imUmkreis(a, b, c, d)) return false;
    // Nur klappen, wenn beide neuen Dreiecke richtig herum liegen
    if (orient(this.ux(a), this.uy(a), this.ux(d), this.uy(d), this.ux(c), this.uy(c)) <= 0) return false;
    if (orient(this.ux(d), this.uy(d), this.ux(b), this.uy(b), this.ux(c), this.uy(c)) <= 0) return false;
    const nBC = this.N[t * 3 + ((k + 1) % 3)];
    const nCA = this.N[t * 3 + ((k + 2) % 3)];
    const nAD = this.N[u * 3 + ((j + 1) % 3)];
    const nDB = this.N[u * 3 + ((j + 2) % 3)];
    // t = (a, d, c), u = (d, b, c)
    T[t * 3] = a;
    T[t * 3 + 1] = d;
    T[t * 3 + 2] = c;
    this.N[t * 3] = nAD;
    this.N[t * 3 + 1] = u;
    this.N[t * 3 + 2] = nCA;
    T[u * 3] = d;
    T[u * 3 + 1] = b;
    T[u * 3 + 2] = c;
    this.N[u * 3] = nDB;
    this.N[u * 3 + 1] = nBC;
    this.N[u * 3 + 2] = t;
    this.nachbarTauschen(nAD, u, t);
    this.nachbarTauschen(nBC, t, u);
    stapel.push(t, 0, t, 2, u, 0, u, 1);
    return true;
  }

  private abarbeiten(stapel: number[]) {
    let grenze = 1e7;
    while (stapel.length && grenze-- > 0) {
      const k = stapel.pop()!;
      const t = stapel.pop()!;
      this.klappen(t, k, stapel);
    }
  }

  /** Alle Kanten in Ordnung bringen (nach dem Ohrenschneiden) */
  allesKlappen() {
    const stapel: number[] = [];
    for (let t = 0; t < this.anzahl; t++) for (let k = 0; k < 3; k++) if (this.N[t * 3 + k] > t) stapel.push(t, k);
    this.abarbeiten(stapel);
  }

  /** Dreieck, in dem Punkt p liegt (Suche ab Dreieck `start`); -1 = keins */
  finden(p: number, start: number): number {
    const px = this.ux(p),
      py = this.uy(p);
    const T = this.T;
    let t = start;
    for (let schritt = 0; schritt < 4 * this.anzahl + 10 && t >= 0; schritt++) {
      let weiter = -1;
      for (let k = 0; k < 3; k++) {
        const a = T[t * 3 + k];
        const b = T[t * 3 + ((k + 1) % 3)];
        if (orient(this.ux(a), this.uy(a), this.ux(b), this.uy(b), px, py) < 0) {
          weiter = this.N[t * 3 + k];
          break;
        }
      }
      if (weiter === -1) {
        // Kein Schritt nötig: drin. Oder der Weg stößt an den Rand
        let drin = true;
        for (let k = 0; k < 3; k++) {
          const a = T[t * 3 + k];
          const b = T[t * 3 + ((k + 1) % 3)];
          if (orient(this.ux(a), this.uy(a), this.ux(b), this.uy(b), px, py) < 0) drin = false;
        }
        if (drin) return t;
        break;
      }
      t = weiter;
    }
    // Ausweichen: alle durchsehen
    for (let s = 0; s < this.anzahl; s++) {
      let drin = true;
      for (let k = 0; k < 3 && drin; k++) {
        const a = T[s * 3 + k];
        const b = T[s * 3 + ((k + 1) % 3)];
        if (orient(this.ux(a), this.uy(a), this.ux(b), this.uy(b), px, py) < -1e-12) drin = false;
      }
      if (drin) return s;
    }
    return -1;
  }

  /** Punkt p in Dreieck t setzen (aus einem werden drei), dann Kanten klappen */
  einsetzen(p: number, t: number) {
    const T = this.T;
    const [a, b, c] = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
    const [nBC, nCA] = [this.N[t * 3 + 1], this.N[t * 3 + 2]];
    const t2 = this.anzahl;
    const t3 = t2 + 1;
    T[t * 3 + 2] = p;
    this.N[t * 3 + 1] = t2;
    this.N[t * 3 + 2] = t3;
    T.push(b, c, p, c, a, p);
    this.N.push(nBC, t3, t, nCA, t, t2);
    this.nachbarTauschen(nBC, t, t2);
    this.nachbarTauschen(nCA, t, t3);
    this.abarbeiten([t, 0, t2, 0, t3, 0]);
  }
}

/**
 * Das Loch in der Ebene auslegen: Rand flach hinlegen (oder, wenn er sich dabei überschneidet,
 * auf einen Kreis), innen ein gleichmäßiges Dreiecksraster mit der Weite h (in mm, auf dem
 * Modell gemessen), alles zu Dreiecken verbunden (Delaunay, der Rand bleibt).
 */
export function gebietBauen(rand: V3[], h: number, maxPunkte = FUELL_MAX_PUNKTE): Gebiet | string {
  const m = rand.length;
  if (m < 3) return 'Der Rand des Bereichs ist zu kurz.';
  const c: V3 = [0, 0, 0];
  for (const p of rand) for (let k = 0; k < 3; k++) c[k] += p[k] / m;
  // Ebene des Rands: Flächenvektor des Linienzugs (zeigt so, dass der Rand links herum läuft)
  const N: V3 = [0, 0, 0];
  let umfang3 = 0;
  for (let i = 0; i < m; i++) {
    const a = minus(rand[i], c);
    const b = minus(rand[(i + 1) % m], c);
    const x = kreuz(a, b);
    for (let k = 0; k < 3; k++) N[k] += x[k] / 2;
    umfang3 += laenge(minus(rand[(i + 1) % m], rand[i]));
  }
  const uv: number[] = [];
  let kreis = false;
  const nl = laenge(N);
  if (nl > 1e-9 * umfang3 * umfang3) {
    const n: V3 = [N[0] / nl, N[1] / nl, N[2] / nl];
    const e1: V3 = Math.abs(n[0]) < 0.9 ? [0, n[2], -n[1]] : [-n[2], 0, n[0]];
    const l1 = laenge(e1);
    for (let k = 0; k < 3; k++) e1[k] /= l1;
    const e2 = kreuz(n, e1);
    for (const p of rand) {
      const d = minus(p, c);
      uv.push(punkt(d, e1), punkt(d, e2));
    }
    if (!einfachesVieleck(uv, m)) kreis = true;
  } else kreis = true;
  let tri: number[] | null = null;
  if (!kreis) {
    tri = ohrenSchneiden(uv, m);
    if (!tri) kreis = true;
  }
  if (kreis) {
    // Rand nach seiner Länge auf einen Kreis legen (gleicher Umfang)
    uv.length = 0;
    const R = umfang3 / (2 * Math.PI);
    let s = 0;
    for (let i = 0; i < m; i++) {
      const w = (2 * Math.PI * s) / umfang3;
      uv.push(R * Math.cos(w), R * Math.sin(w));
      s += laenge(minus(rand[(i + 1) % m], rand[i]));
    }
    tri = ohrenSchneiden(uv, m);
    if (!tri) return 'Der Rand des Bereichs lässt sich nicht auslegen (Punkte doppelt?).';
  }
  // Weite in der Ebene: Umfang in der Ebene zu Umfang auf dem Modell
  let umfang2 = 0;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    umfang2 += Math.hypot(uv[j * 2] - uv[i * 2], uv[j * 2 + 1] - uv[i * 2 + 1]);
  }
  let h2 = (h * umfang2) / umfang3;
  let flaeche = 0;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    flaeche += (uv[i * 2] * uv[j * 2 + 1] - uv[j * 2] * uv[i * 2 + 1]) / 2;
  }
  // Nicht mehr als maxPunkte: dann gröber
  const proPunkt = (Math.sqrt(3) / 2) * h2 * h2;
  if (flaeche / proPunkt > maxPunkte) h2 = Math.sqrt(flaeche / (maxPunkte * (Math.sqrt(3) / 2)));
  // Auf Rasterweite 1 umrechnen (Toleranzen beim Klappen)
  const sk = 1 / h2;
  for (let i = 0; i < uv.length; i++) uv[i] *= sk;
  const netz = new Netz2(uv, tri!);
  netz.allesKlappen();
  // Raster innen: Abstand zum Rand mindestens 0,55
  let minx = Infinity,
    miny = Infinity,
    maxx = -Infinity,
    maxy = -Infinity;
  for (let i = 0; i < m; i++) {
    minx = Math.min(minx, uv[i * 2]);
    maxx = Math.max(maxx, uv[i * 2]);
    miny = Math.min(miny, uv[i * 2 + 1]);
    maxy = Math.max(maxy, uv[i * 2 + 1]);
  }
  // Randstrecken in Fächer (Weite 1) für die Abstandsprobe
  const fach = new Map<number, number[]>();
  const schl = (x: number, y: number) => (x + 50000) * 100003 + (y + 50000);
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const x0 = Math.floor(Math.min(uv[i * 2], uv[j * 2]) - 0.6);
    const x1 = Math.floor(Math.max(uv[i * 2], uv[j * 2]) + 0.6);
    const y0 = Math.floor(Math.min(uv[i * 2 + 1], uv[j * 2 + 1]) - 0.6);
    const y1 = Math.floor(Math.max(uv[i * 2 + 1], uv[j * 2 + 1]) + 0.6);
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const k = schl(x, y);
        const l = fach.get(k);
        if (l) l.push(i);
        else fach.set(k, [i]);
      }
  }
  const randNah = (px: number, py: number): boolean => {
    const l = fach.get(schl(Math.floor(px), Math.floor(py)));
    if (!l) return false;
    for (const i of l) {
      const j = (i + 1) % m;
      const ax = uv[i * 2],
        ay = uv[i * 2 + 1];
      const dx = uv[j * 2] - ax,
        dy = uv[j * 2 + 1] - ay;
      const ll = dx * dx + dy * dy;
      let t = ll > 0 ? ((px - ax) * dx + (py - ay) * dy) / ll : 0;
      t = Math.max(0, Math.min(1, t));
      if ((ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2 < 0.55 * 0.55) return true;
    }
    return false;
  };
  const hoehe = Math.sqrt(3) / 2;
  let letztes = 0;
  const zeilen = Math.ceil((maxy - miny) / hoehe);
  for (let zj = 0; zj <= zeilen; zj++) {
    const py = miny + zj * hoehe + 0.13;
    // Schnittpunkte der Zeile mit dem Rand: nur dazwischen suchen
    const xs: number[] = [];
    for (let i = 0, j = m - 1; i < m; j = i++) {
      const ay = uv[i * 2 + 1],
        by = uv[j * 2 + 1];
      if (ay > py !== by > py) xs.push(((uv[j * 2] - uv[i * 2]) * (py - ay)) / (by - ay) + uv[i * 2]);
    }
    xs.sort((a, b) => a - b);
    const versatz = (zj % 2) * 0.5 + 0.07;
    for (let s = 0; s + 1 < xs.length; s += 2) {
      const von = Math.ceil(xs[s] - minx - versatz);
      const bis = Math.floor(xs[s + 1] - minx - versatz);
      for (let zi = von; zi <= bis; zi++) {
        const px = minx + zi + versatz;
        if (px <= xs[s] || px >= xs[s + 1]) continue;
        if (randNah(px, py)) continue;
        const p = uv.length / 2;
        uv.push(px, py);
        const t = netz.finden(p, letztes);
        if (t < 0) {
          uv.length -= 2;
          continue;
        }
        netz.einsetzen(p, t);
        letztes = t;
      }
    }
  }
  for (let i = 0; i < uv.length; i++) uv[i] /= sk;
  return {
    uv,
    m,
    dreiecke: netz.T,
    h2: 1 / sk,
    kreis,
    masstab: umfang3 / umfang2,
  };
}

// ------------------------------------------------------------ Form der Füllung

/** Nachbarn je Punkt (aus den Dreiecken), als Listen */
export function nachbarnVon(anzahl: number, dreiecke: number[]): number[][] {
  const nb: Set<number>[] = [];
  for (let i = 0; i < anzahl; i++) nb.push(new Set());
  for (let t = 0; t < dreiecke.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = dreiecke[t + k];
      const b = dreiecke[t + ((k + 1) % 3)];
      nb[a].add(b);
      nb[b].add(a);
    }
  }
  return nb.map((s) => [...s]);
}

/**
 * Harmonisch (Membran): jeder Punkt innen in der Mitte seiner Nachbarn. Punkte 0..m-1 sind
 * fest (Werte in `wert`), die anderen werden gerechnet. `wert` hat je Punkt `dim` Zahlen.
 */
export function harmonisch(nb: number[][], m: number, wert: Float64Array, dim: number, runden = 4000, genau = 1e-10): void {
  const n = nb.length;
  const nI = n - m;
  if (nI <= 0) return;
  // CG auf (D - W) x = W_rand x_rand, für jede Spalte
  const x = new Float64Array(nI);
  const b = new Float64Array(nI);
  const r = new Float64Array(nI);
  const z = new Float64Array(nI);
  const p = new Float64Array(nI);
  const q = new Float64Array(nI);
  const grad = new Float64Array(nI);
  for (let i = 0; i < nI; i++) grad[i] = nb[m + i].length || 1;
  const mal = (v: Float64Array, aus: Float64Array) => {
    for (let i = 0; i < nI; i++) {
      let s = grad[i] * v[i];
      for (const w of nb[m + i]) if (w >= m) s -= v[w - m];
      aus[i] = s;
    }
  };
  for (let k = 0; k < dim; k++) {
    let skala = 0;
    for (let i = 0; i < nI; i++) {
      let s = 0;
      for (const w of nb[m + i]) if (w < m) s += wert[w * dim + k];
      b[i] = s;
      x[i] = wert[(m + i) * dim + k];
      skala += s * s;
    }
    mal(x, q);
    let rz = 0;
    for (let i = 0; i < nI; i++) {
      r[i] = b[i] - q[i];
      z[i] = r[i] / grad[i];
      p[i] = z[i];
      rz += r[i] * z[i];
    }
    const ziel = genau * genau * (skala + 1e-30);
    for (let it = 0; it < runden; it++) {
      let rr = 0;
      for (let i = 0; i < nI; i++) rr += r[i] * r[i];
      if (rr <= ziel) break;
      mal(p, q);
      let pq = 0;
      for (let i = 0; i < nI; i++) pq += p[i] * q[i];
      if (!(pq > 0)) break;
      const al = rz / pq;
      let rzNeu = 0;
      for (let i = 0; i < nI; i++) {
        x[i] += al * p[i];
        r[i] -= al * q[i];
        z[i] = r[i] / grad[i];
        rzNeu += r[i] * z[i];
      }
      const be = rzNeu / rz;
      rz = rzNeu;
      for (let i = 0; i < nI; i++) p[i] = z[i] + be * p[i];
    }
    for (let i = 0; i < nI; i++) wert[(m + i) * dim + k] = x[i];
  }
}

/**
 * Biharmonisch (Dünne Platte): Summe der Quadrate des Laplace (gleiche Gewichte) an allen
 * Punkten innen und am Rand möglichst klein. Am Rand hängt je Punkt ein gedachter Punkt
 * außen (`geist`, auf der Fläche draußen), so setzt die Füllung die Richtung der Fläche fort.
 * `wert`: 3 Zahlen je Punkt; Rand fest, innen = Startwert, wird überschrieben.
 */
export function* biharmonisch(
  nb: number[][],
  m: number,
  geist: Float64Array,
  wert: Float64Array,
  geistGewicht?: Float64Array,
  runden = 6000,
  genau = 1e-5,
): Rechnung<void> {
  const n = nb.length;
  const nI = n - m;
  if (nI <= 0) return;
  // Zeilen: Punkte innen und Randpunkte mit mindestens einem Nachbarn innen.
  // Laplace(v) = Σ ω x_w / Ω − x_v; der gedachte Punkt außen zählt so viel wie die Nachbarn innen.
  const zeileVon: number[] = [];
  const spalte: number[] = [];
  const gewicht: number[] = [];
  const beginn: number[] = [0];
  const konst: number[][] = [[], [], []];
  const neue = (v: number) => {
    const liste = nb[v];
    let innen = 0;
    for (const w of liste) if (w >= m) innen++;
    if (v < m && innen === 0) return;
    const gGeist = v < m ? (geistGewicht ? geistGewicht[v] : innen) : 0;
    const omega = liste.length + gGeist;
    const c = [0, 0, 0];
    if (v >= m) {
      spalte.push(v - m);
      gewicht.push(-1);
    } else for (let k = 0; k < 3; k++) c[k] -= wert[v * 3 + k];
    for (const w of liste) {
      if (w >= m) {
        spalte.push(w - m);
        gewicht.push(1 / omega);
      } else for (let k = 0; k < 3; k++) c[k] += wert[w * 3 + k] / omega;
    }
    if (gGeist) for (let k = 0; k < 3; k++) c[k] += (gGeist * geist[v * 3 + k]) / omega;
    zeileVon.push(v);
    beginn.push(spalte.length);
    for (let k = 0; k < 3; k++) konst[k].push(c[k]);
  };
  for (let v = 0; v < n; v++) neue(v);
  const nz = zeileVon.length;
  // als feste Felder (schneller in den vielen Runden)
  const sp = Int32Array.from(spalte);
  const gw = Float64Array.from(gewicht);
  const be0 = Int32Array.from(beginn);
  const A = (x: Float64Array, aus: Float64Array) => {
    for (let r = 0; r < nz; r++) {
      let s = 0;
      const e = be0[r + 1];
      for (let j = be0[r]; j < e; j++) s += gw[j] * x[sp[j]];
      aus[r] = s;
    }
  };
  const At = (y: Float64Array, aus: Float64Array) => {
    aus.fill(0);
    for (let r = 0; r < nz; r++) {
      const yr = y[r];
      if (yr === 0) continue;
      const e = be0[r + 1];
      for (let j = be0[r]; j < e; j++) aus[sp[j]] += gw[j] * yr;
    }
  };
  // Spalten gleich gewichten (Vorkonditionierung)
  const dsp = new Float64Array(nI);
  for (let j = 0; j < spalte.length; j++) dsp[spalte[j]] += gewicht[j] * gewicht[j];
  for (let i = 0; i < nI; i++) dsp[i] = dsp[i] > 0 ? 1 / Math.sqrt(dsp[i]) : 1;
  const x = new Float64Array(nI);
  const r = new Float64Array(nz);
  const s = new Float64Array(nI);
  const p = new Float64Array(nI);
  const q = new Float64Array(nz);
  const tmp = new Float64Array(nI);
  const takt = new Takt();
  for (let k = 0; k < 3; k++) {
    // y = D⁻¹ x: Start aus dem Startwert
    for (let i = 0; i < nI; i++) x[i] = wert[(m + i) * 3 + k] / dsp[i];
    for (let i = 0; i < nI; i++) tmp[i] = x[i] * dsp[i];
    A(tmp, q);
    for (let rr = 0; rr < nz; rr++) r[rr] = -konst[k][rr] - q[rr];
    At(r, s);
    for (let i = 0; i < nI; i++) s[i] *= dsp[i];
    let gamma = 0;
    for (let i = 0; i < nI; i++) {
      p[i] = s[i];
      gamma += s[i] * s[i];
    }
    const start = gamma;
    let it = 0;
    for (; it < runden && gamma > genau * genau * start && gamma > 1e-30; it++) {
      if (it % 20 === 19 && takt.faellig()) {
        yield;
        takt.weiter();
      }
      for (let i = 0; i < nI; i++) tmp[i] = p[i] * dsp[i];
      A(tmp, q);
      let qq = 0;
      for (let rr = 0; rr < nz; rr++) qq += q[rr] * q[rr];
      if (!(qq > 0)) break;
      const al = gamma / qq;
      for (let i = 0; i < nI; i++) x[i] += al * p[i];
      for (let rr = 0; rr < nz; rr++) r[rr] -= al * q[rr];
      At(r, s);
      let g2 = 0;
      for (let i = 0; i < nI; i++) {
        s[i] *= dsp[i];
        g2 += s[i] * s[i];
      }
      const be = g2 / gamma;
      gamma = g2;
      for (let i = 0; i < nI; i++) p[i] = s[i] + be * p[i];
    }
    for (let i = 0; i < nI; i++) wert[(m + i) * 3 + k] = x[i] * dsp[i];
  }
}

/** Ergebnis für ein Loch */
export interface Lochfuellung {
  /** Randpunkte */
  m: number;
  /** neue Punkte innen */
  nI: number;
  /** Dreiecke: Nummer < m = Randpunkt, sonst neuer Punkt (Nummer − m) */
  dreiecke: number[];
  /** Nachbarn je Punkt (Rand zuerst) */
  nb: number[][];
  /** Lage der neuen Punkte (3 je Punkt) */
  glatt: Float64Array;
  flach: Float64Array;
  /** Weite des Rasters in mm */
  h: number;
}

/**
 * Loch füllen. `rand`: Randpunkte in der Reihenfolge, in der die Dreiecke der Füllung sie
 * umlaufen (wie im herausgenommenen Bereich). `aussen`: je Randpunkt die Richtung vom Loch weg,
 * entlang der Fläche draußen (Länge 1). `h`: gewünschte Kantenlänge in mm.
 */
export function lochFuellen(rand: V3[], aussen: V3[], h: number, maxPunkte = FUELL_MAX_PUNKTE): Lochfuellung | string {
  return auslaufen(lochFuellenSchritte(rand, aussen, h, maxPunkte));
}

/** `lochFuellen` in Häppchen */
export function* lochFuellenSchritte(rand: V3[], aussen: V3[], h: number, maxPunkte = FUELL_MAX_PUNKTE): Rechnung<Lochfuellung | string> {
  const g = gebietBauen(rand, h, maxPunkte);
  if (typeof g === 'string') return g;
  const m = g.m;
  const n = g.uv.length / 2;
  const nI = n - m;
  const nb = nachbarnVon(n, g.dreiecke);
  // Weite auf dem Modell: aus der Weite in der Ebene zurückgerechnet
  const hEcht = g.h2 * g.masstab;
  const wert = new Float64Array(n * 3);
  const mitte: V3 = [0, 0, 0];
  for (let i = 0; i < m; i++)
    for (let k = 0; k < 3; k++) {
      wert[i * 3 + k] = rand[i][k];
      mitte[k] += rand[i][k] / m;
    }
  for (let i = m; i < n; i++) for (let k = 0; k < 3; k++) wert[i * 3 + k] = mitte[k];
  yield;
  harmonisch(nb, m, wert, 3);
  yield;
  const flach = wert.slice(m * 3);
  // Gedachte Punkte außen: so gelegt, dass sie die Nachbarn innen in der Ebene genau
  // ausgleichen (Spiegelbild). Dann misst der Laplace am Rand nur die Biegung, nicht die
  // ungleiche Verteilung der Punkte, und die Füllung läuft mit der Richtung der Fläche weiter.
  const geist = new Float64Array(m * 3);
  const geistGewicht = new Float64Array(m);
  const uv = g.uv;
  for (let i = 0; i < m; i++) {
    let innen = 0;
    let cx = 0;
    let cy = 0;
    for (const w of nb[i]) {
      if (w >= m) innen++;
      cx += uv[w * 2] - uv[i * 2];
      cy += uv[w * 2 + 1] - uv[i * 2 + 1];
    }
    const gw = Math.max(1, innen);
    geistGewicht[i] = gw;
    const gx = -cx / gw;
    const gy = -cy / gw;
    // Rahmen in der Ebene: entlang des Rands und nach außen (rechts, der Rand läuft links herum)
    const a = (i + m - 1) % m;
    const b = (i + 1) % m;
    let tx = uv[b * 2] - uv[a * 2];
    let ty = uv[b * 2 + 1] - uv[a * 2 + 1];
    const t2l = Math.hypot(tx, ty) || 1;
    tx /= t2l;
    ty /= t2l;
    const al = gx * tx + gy * ty;
    const be = gx * ty - gy * tx;
    // derselbe Rahmen auf dem Modell
    const o = aussen[i];
    const t3 = minus(rand[b], rand[a]);
    const t3l = laenge(t3);
    const massstab = t3l > 1e-12 ? t3l / t2l : g.masstab;
    const ot = punkt(t3, o);
    for (let k = 0; k < 3; k++) t3[k] -= ot * o[k];
    const tl = laenge(t3) || 1;
    for (let k = 0; k < 3; k++) geist[i * 3 + k] = rand[i][k] + massstab * ((al * t3[k]) / tl + be * o[k]);
  }
  yield* biharmonisch(nb, m, geist, wert, geistGewicht);
  const glatt = wert.slice(m * 3);
  return { m, nI, dreiecke: g.dreiecke, nb, glatt, flach, h: hEcht };
}

/** Glatt mit Spannung (0 = ganz glatt, 1 = wie flach) */
export function mischen(f: Lochfuellung, spannung: number): Float64Array {
  const s = Math.max(0, Math.min(1, spannung));
  const r = new Float64Array(f.glatt.length);
  for (let i = 0; i < r.length; i++) r[i] = (1 - s) * f.glatt[i] + s * f.flach[i];
  return r;
}

// ------------------------------------------------------------ Kanten fortsetzen

export interface Ebene {
  /** Normale (Länge 1), zeigt aus dem Körper heraus */
  n: V3;
  d: number;
}

/**
 * Körper aus bis zu vier ebenen Flächen mit gerundeten Kanten. Der Körper ist der Schnitt der
 * Halbräume n·x ≤ d (Außenkanten). Bei Innenkanten ist es der leere Raum davor: dann sind die
 * Ebenen umgedreht (`innen`). Jede Kante (Paar i < j) hat ihren eigenen Radius (0 = scharf).
 * Sind alle Radien gleich (`gleich`), wird der ganze Körper mit r gerundet, Ecken wie eine Kugel.
 */
export interface Rundkoerper {
  ebenen: Ebene[];
  r: number;
  /** Radius je Kante: radien[i][j] mit i < j */
  radien: number[][];
  gleich: boolean;
  innen: boolean;
}

/** Nächster Punkt im Schnitt der Halbräume n·y ≤ d */
export function inHalbraeumen(ebenen: Ebene[], x: V3): V3 {
  const ok = (y: V3) => ebenen.every((e) => punkt(e.n, y) <= e.d + 1e-9);
  if (ok(x)) return x;
  let best: V3 | null = null;
  let bestD = Infinity;
  const nehmen = (y: V3 | null) => {
    if (!y || !ok(y)) return;
    const d = laenge(minus(y, x));
    if (d < bestD) {
      bestD = d;
      best = y;
    }
  };
  const k = ebenen.length;
  for (let i = 0; i < k; i++) {
    const e = ebenen[i];
    const s = punkt(e.n, x) - e.d;
    nehmen([x[0] - s * e.n[0], x[1] - s * e.n[1], x[2] - s * e.n[2]]);
  }
  for (let i = 0; i < k; i++)
    for (let j = i + 1; j < k; j++) {
      const a = ebenen[i];
      const b = ebenen[j];
      const ab = punkt(a.n, b.n);
      const det = 1 - ab * ab;
      if (det < 1e-9) continue;
      const ra = punkt(a.n, x) - a.d;
      const rb = punkt(b.n, x) - b.d;
      const al = (ra - ab * rb) / det;
      const be = (rb - ab * ra) / det;
      nehmen([x[0] - al * a.n[0] - be * b.n[0], x[1] - al * a.n[1] - be * b.n[1], x[2] - al * a.n[2] - be * b.n[2]]);
    }
  for (let i = 0; i < k; i++)
    for (let j = i + 1; j < k; j++)
      for (let l = j + 1; l < k; l++) {
        const [a, b, c] = [ebenen[i], ebenen[j], ebenen[l]];
        const bc = kreuz(b.n, c.n);
        const det = punkt(a.n, bc);
        if (Math.abs(det) < 1e-6) continue;
        const ca = kreuz(c.n, a.n);
        const ab = kreuz(a.n, b.n);
        nehmen([0, 1, 2].map((q) => (a.d * bc[q] + b.d * ca[q] + c.d * ab[q]) / det) as V3);
      }
  return best ?? x;
}

/** Ebenen um r nach innen versetzt */
const versetzt = (ebenen: Ebene[], r: number): Ebene[] => ebenen.map((e) => ({ n: e.n, d: e.d - r }));

/** Nächster Punkt auf der Oberfläche: alle Kanten mit demselben Radius (Ecken wie eine Kugel) */
function aufGleichRund(ebenen: Ebene[], r: number, x: V3): V3 {
  const kern = versetzt(ebenen, r);
  const p = inHalbraeumen(kern, x);
  const d = minus(x, p);
  const l = laenge(d);
  if (l > 1e-9) return [p[0] + (r * d[0]) / l, p[1] + (r * d[1]) / l, p[2] + (r * d[2]) / l];
  // Tief drin: zur nächsten Fläche
  let best = ebenen[0];
  let bs = -Infinity;
  for (const e of ebenen) {
    const s = punkt(e.n, x) - e.d;
    if (s > bs) {
      bs = s;
      best = e;
    }
  }
  return [x[0] - bs * best.n[0], x[1] - bs * best.n[1], x[2] - bs * best.n[2]];
}

/** Abstand mit Vorzeichen (> 0 draußen) und nächster Randpunkt eines Teilstücks des Körpers */
type Stueck = (x: V3) => { s: number; q: V3 };

function stuecke(k: Rundkoerper): Stueck[] {
  const r: Stueck[] = [];
  for (const e of k.ebenen)
    r.push((x) => {
      const s = punkt(e.n, x) - e.d;
      return {
        s,
        q: [x[0] - s * e.n[0], x[1] - s * e.n[1], x[2] - s * e.n[2]],
      };
    });
  for (let i = 0; i < k.ebenen.length; i++)
    for (let j = i + 1; j < k.ebenen.length; j++) {
      const rr = k.radien[i]?.[j] ?? 0;
      if (!(rr > 0)) continue;
      const paar = [k.ebenen[i], k.ebenen[j]];
      if (punkt(paar[0].n, paar[1].n) < -0.97) continue;
      r.push((x) => {
        const q = aufGleichRund(paar, rr, x);
        const kern = inHalbraeumen(versetzt(paar, rr), x);
        const drin = paar.every((e) => punkt(e.n, x) <= e.d) && laenge(minus(x, kern)) <= rr;
        const l = laenge(minus(x, q));
        return { s: drin ? -l : l, q };
      });
    }
  return r;
}

/** Nächster Punkt auf der Oberfläche des gerundeten Körpers */
export function aufRundkoerper(k: Rundkoerper, x: V3): V3 {
  if (k.gleich || k.ebenen.length === 1) return aufGleichRund(k.ebenen, k.r, x);
  // Kanten mit eigenen Radien: Schnitt aus Halbräumen und gerundeten Keilen. Draußen: so lange
  // auf das am weitesten verletzte Stück legen, bis alle passen; drin: auf das nächste Stück.
  const st = stuecke(k);
  let y = x;
  for (let runde = 0; runde < 12; runde++) {
    let best = -Infinity;
    let bq: V3 = y;
    for (const f of st) {
      const { s, q } = f(y);
      if (s > best) {
        best = s;
        bq = q;
      }
    }
    if (best > 1e-7 || runde === 0) y = bq;
    else break;
  }
  return y;
}

/** Abstand mit Vorzeichen zur Oberfläche des Körpers (> 0 draußen), als Funktion */
export function abstandKoerper(k: Rundkoerper): (x: V3) => number {
  if (k.gleich || k.ebenen.length === 1) {
    const kern = versetzt(k.ebenen, k.r);
    return (x) => {
      const p = inHalbraeumen(kern, x);
      const l = laenge(minus(x, p));
      if (l > 1e-12) return l - k.r;
      let s = -Infinity;
      for (const e of k.ebenen) s = Math.max(s, punkt(e.n, x) - e.d);
      return s;
    };
  }
  const st = stuecke(k);
  return (x) => {
    let s = -Infinity;
    for (const f of st) s = Math.max(s, f(x).s);
    return s;
  };
}

/** Radius, auf dem Punkt x läge (null, wenn x nicht auf einer Rundung liegen kann) */
export function radiusAn(ebenen: Ebene[], x: V3, rmax: number, tol: number): number | null {
  for (const e of ebenen) if (punkt(e.n, x) - e.d > tol) return null; // außerhalb
  for (const e of ebenen) if (Math.abs(punkt(e.n, x) - e.d) <= tol) return null; // auf einer Fläche
  const f = (r: number) => laenge(minus(x, inHalbraeumen(versetzt(ebenen, r), x))) - r;
  let lo = tol;
  let hi = rmax;
  if (!(f(lo) < 0) || !(f(hi) > 0)) return null;
  for (let i = 0; i < 32; i++) {
    const mi = (lo + hi) / 2;
    if (f(mi) > 0) hi = mi;
    else lo = mi;
  }
  return (lo + hi) / 2;
}

const median = (a: number[]) => {
  const b = a.slice().sort((x, y) => x - y);
  return b[Math.floor(b.length / 2)];
};

/**
 * Passenden gerundeten Körper suchen: aus den ebenen Flächen rundherum (nach Größe sortiert)
 * die Auswahl von ein bis vier Flächen, Außen- oder Innenkanten, mit den Radien, die die heile
 * Fläche um das Loch (`proben`) am besten treffen. Gibt den Körper und die typische Abweichung
 * (80 % der Proben liegen näher) zurück.
 */
export function rundkoerperSuchen(flaechen: Ebene[], proben: V3[], rmax: number, tol: number): { k: Rundkoerper; fehler: number } | null {
  if (!flaechen.length || !proben.length) return null;
  const kandidaten = flaechen.slice(0, 6);
  const n = kandidaten.length;
  const auswahl: number[][] = [];
  const bilden = (start: number, liste: number[]) => {
    if (liste.length) auswahl.push(liste);
    if (liste.length === 4) return;
    for (let i = start; i < n; i++) bilden(i + 1, [...liste, i]);
  };
  bilden(0, []);
  const KNICK = Math.cos((25 * Math.PI) / 180);
  // Proben ausdünnen (Rechenzeit)
  const schritt = Math.max(1, Math.floor(proben.length / 300));
  const p = proben.filter((_, i) => i % schritt === 0);
  const gedreht = kandidaten.map((e) => ({
    n: [-e.n[0], -e.n[1], -e.n[2]] as V3,
    d: -e.d,
  }));
  // Radius je Probe und Kantenpaar (einmal gerechnet)
  const radCache = new Map<string, (number | null)[]>();
  const radien = (i: number, j: number, innen: boolean) => {
    const sch = `${i},${j},${innen ? 1 : 0}`;
    let r = radCache.get(sch);
    if (!r) {
      const q = innen ? gedreht : kandidaten;
      r = p.map((x) => radiusAn([q[i], q[j]], x, rmax, tol));
      radCache.set(sch, r);
    }
    return r;
  };
  let best: { k: Rundkoerper; fehler: number } | null = null;
  let bestWert = Infinity;
  for (const wahl of auswahl) {
    let passt = true;
    for (let i = 0; i < wahl.length && passt; i++)
      for (let j = i + 1; j < wahl.length; j++) if (punkt(kandidaten[wahl[i]].n, kandidaten[wahl[j]].n) > KNICK) passt = false;
    if (!passt) continue;
    for (const innen of wahl.length > 1 ? [false, true] : [false]) {
      const q = innen ? gedreht : kandidaten;
      const ebenen = wahl.map((i) => q[i]);
      const L = wahl.length;
      // Proben auf einer Rundung: die beiden nächsten Flächen bestimmen die Kante
      const proPaar: number[][][] = [];
      for (let i = 0; i < L; i++) proPaar.push(Array.from({ length: L }, () => []));
      const scharf: number[][] = Array.from({ length: L }, () => new Array(L).fill(0));
      p.forEach((x, pi) => {
        let a = -1;
        let b = -1;
        let sa = Infinity;
        let sb = Infinity;
        for (let i = 0; i < L; i++) {
          const s = ebenen[i].d - punkt(ebenen[i].n, x);
          if (s < sa) {
            sb = sa;
            b = a;
            sa = s;
            a = i;
          } else if (s < sb) {
            sb = s;
            b = i;
          }
        }
        if (b < 0) return;
        const [i, j] = a < b ? [a, b] : [b, a];
        if (punkt(ebenen[i].n, ebenen[j].n) < -0.97) return;
        if (sa > tol && sb > tol) {
          const r = radien(wahl[i], wahl[j], innen)[pi];
          if (r !== null) proPaar[i][j].push(r);
        } else if (Math.abs(sa) <= tol && sb <= 0.3) scharf[i][j]++; // auf einer Fläche direkt an der Kante
      });
      const rad: number[][] = Array.from({ length: L }, () => new Array(L).fill(0));
      const alle: number[] = [];
      const unbekannt: [number, number][] = [];
      let gemischt = false;
      for (let i = 0; i < L; i++)
        for (let j = i + 1; j < L; j++) {
          if (proPaar[i][j].length >= 3) {
            rad[i][j] = median(proPaar[i][j]);
            alle.push(rad[i][j]);
          } else if (scharf[i][j] >= 3) gemischt = true;
          else unbekannt.push([i, j]);
        }
      const rGleich = alle.length ? median(alle) : 0;
      // Kanten ganz im Bereich (keine Probe daneben): wie die übrigen Kanten an denselben Flächen
      // (von den beiden Flächen die mit der kleineren Rundung, im Zweifel lieber schärfer)
      const anFlaeche = (f: number) => {
        const r: number[] = [];
        for (let a = 0; a < L; a++)
          for (let b = a + 1; b < L; b++) if ((a === f || b === f) && proPaar[a][b].length >= 3) r.push(rad[a][b]);
        return r.length ? median(r) : Infinity;
      };
      for (const [i, j] of unbekannt) {
        const r = Math.min(anFlaeche(i), anFlaeche(j));
        rad[i][j] = r < Infinity ? r : rGleich;
      }
      const gleich = !gemischt && alle.every((r) => Math.abs(r - rGleich) <= 0.15 * rGleich + 0.02);
      const k: Rundkoerper = { ebenen, r: rGleich, radien: rad, gleich, innen };
      const ab = p.map((x) => laenge(minus(x, aufRundkoerper(k, x)))).sort((x, y) => x - y);
      const fehler = ab[Math.min(ab.length - 1, Math.floor(ab.length * 0.8))];
      // Bei gleichem Fehler lieber weniger Flächen
      const wert = fehler + 0.003 * L;
      if (wert < bestWert) {
        bestWert = wert;
        best = { k, fehler };
      }
    }
  }
  return best;
}

/**
 * Füllung auf den gerundeten Körper legen: Start ist die glatte Füllung; jeder Punkt wird in
 * mehreren Runden in die Mitte seiner Nachbarn gezogen und wieder auf den Körper gelegt
 * (gleichmäßig verteilt). Zum Schluss wird die Abweichung des echten Rands vom Körper weich
 * nach innen ausgeglichen, damit am Rand keine Stufe bleibt.
 */
export function aufKoerperLegen(f: Lochfuellung, rand: V3[], koerper: Rundkoerper | Querschnitt, runden = 25): Float64Array {
  const { m, nI, nb } = f;
  const n = m + nI;
  const x = new Float64Array(n * 3);
  const versatz = new Float64Array(n * 3);
  const rund = 'radien' in koerper ? koerper : null;
  const auf = rund ? (y: V3) => aufRundkoerper(rund, y) : (y: V3) => aufQuerschnitt(koerper as Querschnitt, y).p;
  for (let i = 0; i < m; i++) {
    const q = auf(rand[i]);
    for (let c = 0; c < 3; c++) {
      x[i * 3 + c] = q[c];
      versatz[i * 3 + c] = rand[i][c] - q[c];
    }
  }
  for (let i = 0; i < nI; i++) {
    const q = auf([f.glatt[i * 3], f.glatt[i * 3 + 1], f.glatt[i * 3 + 2]]);
    for (let c = 0; c < 3; c++) x[(m + i) * 3 + c] = q[c];
  }
  // So herum sollen die Dreiecke liegen: Normale des Körpers an ihren Ecken (einmal am Anfang)
  const { dreiecke } = f;
  const nAn: V3[] = [];
  if (rund) {
    const sd = abstandKoerper(rund);
    const richtung = rund.innen ? -1 : 1;
    for (let v = 0; v < n; v++) {
      const q: V3 = [x[v * 3], x[v * 3 + 1], x[v * 3 + 2]];
      const e = 0.01;
      const gr: V3 = [0, 0, 0];
      for (let c = 0; c < 3; c++) {
        const a: V3 = [q[0], q[1], q[2]];
        const b: V3 = [q[0], q[1], q[2]];
        a[c] += e;
        b[c] -= e;
        gr[c] = richtung * (sd(a) - sd(b));
      }
      const l = laenge(gr) || 1;
      nAn.push([gr[0] / l, gr[1] / l, gr[2] / l]);
    }
  } else for (let v = 0; v < n; v++) nAn.push(aufQuerschnitt(koerper as Querschnitt, [x[v * 3], x[v * 3 + 1], x[v * 3 + 2]]).n);
  const soll: V3[] = [];
  const imDreieck: number[][] = Array.from({ length: n }, () => []);
  for (let t = 0; t < dreiecke.length; t += 3) {
    const [a, b, c] = [nAn[dreiecke[t]], nAn[dreiecke[t + 1]], nAn[dreiecke[t + 2]]];
    soll.push([a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]]);
    for (let q = 0; q < 3; q++) imDreieck[dreiecke[t + q]].push(t);
  }
  const P = (v: number): V3 => [x[v * 3], x[v * 3 + 1], x[v * 3 + 2]];
  const verkehrt = (t: number) => {
    const [a, b, c] = [P(dreiecke[t]), P(dreiecke[t + 1]), P(dreiecke[t + 2])];
    const nn = kreuz(minus(b, a), minus(c, a));
    const s = soll[t / 3];
    return punkt(nn, s) < -0.3 * laenge(nn) * laenge(s);
  };
  const umgeklappt = (v: number) => {
    let z = 0;
    for (const t of imDreieck[v]) if (verkehrt(t)) z++;
    return z;
  };
  for (let runde = 0; runde < runden; runde++) {
    for (let i = 0; i < nI; i++) {
      const v = m + i;
      const s: V3 = [0, 0, 0];
      for (const w of nb[v]) for (let c = 0; c < 3; c++) s[c] += x[w * 3 + c];
      const l = nb[v].length || 1;
      const y: V3 = [0, 0, 0];
      for (let c = 0; c < 3; c++) y[c] = x[v * 3 + c] + 0.6 * (s[c] / l - x[v * 3 + c]);
      const q = auf(y);
      // nur verschieben, wenn dabei kein Dreieck umklappt (an einspringenden Ecken des Rands
      // liegt die Mitte der Nachbarn sonst jenseits des Rands)
      const alt = P(v);
      const vorher = umgeklappt(v);
      for (let c = 0; c < 3; c++) x[v * 3 + c] = q[c];
      if (umgeklappt(v) > vorher) for (let c = 0; c < 3; c++) x[v * 3 + c] = alt[c];
    }
  }
  if (rund) scharfeKantenSetzen(f, rund, x);
  // Abweichung am Rand weich nach innen
  harmonisch(nb, m, versatz, 3, 2000, 1e-8);
  for (let i = m * 3; i < n * 3; i++) x[i] += versatz[i];
  for (let i = 0; i < m; i++) for (let c = 0; c < 3; c++) x[i * 3 + c] = rand[i][c];
  entwirren(f, x, verkehrt, imDreieck);
  return x.slice(m * 3);
}

/**
 * Heile Stelle übertragen: Die glatte Füllung bekommt die Höhen der übertragenen heilen Fläche,
 * gemessen entlang ihrer eigenen Normalen. Die grobe Form bleibt so die der Umgebung, und nur die
 * Einzelheiten (Falten, Kanten, Wellen) kommen von der heilen Stelle. Was die heile Fläche am Rand
 * anders macht als die echte Umgebung, wird weich nach innen ausgeglichen; dadurch gibt es keine
 * Stufe an der Naht. Punkte, über denen die heile Fläche keine eindeutige Höhe hat (sie liegt
 * schräg weg oder doppelt), bekommen die Höhe aus ihren Nachbarn. `versatz` (je Punkt, Rand zuerst):
 * dort wird die heile Fläche abgetastet, damit Falten an der Naht aufeinandertreffen.
 */
export function aufAbbildLegen(f: Lochfuellung, rand: V3[], abbild: Abbild, maxHoehe: number, versatz?: Float64Array, uebergang = 0): Float64Array {
  const { m, nI, nb, dreiecke } = f;
  const n = m + nI;
  const g = new Float64Array(n * 3);
  for (let i = 0; i < m; i++) for (let c = 0; c < 3; c++) g[i * 3 + c] = rand[i][c];
  g.set(f.glatt.subarray(0, nI * 3), m * 3);
  const P = (a: Float64Array, v: number): V3 => [a[v * 3], a[v * 3 + 1], a[v * 3 + 2]];
  // Normalen der glatten Füllung (an den Ecken gemittelt)
  const nv = new Float64Array(n * 3);
  const soll: V3[] = [];
  const imDreieck: number[][] = Array.from({ length: n }, () => []);
  for (let t = 0; t < dreiecke.length; t += 3) {
    const [a, b, c] = [dreiecke[t], dreiecke[t + 1], dreiecke[t + 2]];
    const k = kreuz(minus(P(g, b), P(g, a)), minus(P(g, c), P(g, a)));
    soll.push(k);
    for (const v of [a, b, c]) {
      for (let q = 0; q < 3; q++) nv[v * 3 + q] += k[q];
      imDreieck[v].push(t);
    }
  }
  for (let v = 0; v < n; v++) {
    const l = laenge(P(nv, v)) || 1;
    for (let q = 0; q < 3; q++) nv[v * 3 + q] /= l;
  }
  // Höhe: wo die Gerade entlang der Normale die übertragene Fläche trifft. Liegt die Fläche dort
  // mehrfach (Falten, Überhänge), zählt der Treffer, der zu den Nachbarn passt: Von außen nach innen
  // (Breitensuche ab dem Rand) wird jeweils der Treffer genommen, der der Höhe der schon bekannten
  // Nachbarn am nächsten liegt. So bleibt die übertragene Fläche zusammenhängend.
  const treffer: number[][] = [];
  // `versatz` (Naht ausrichten): die heile Fläche wird ein Stück daneben abgetastet
  for (let v = 0; v < n; v++) {
    const x = P(g, v);
    if (versatz) for (let q = 0; q < 3; q++) x[q] += versatz[v * 3 + q];
    treffer.push(abbild.hoehen(x, P(nv, v), maxHoehe));
  }
  const hoehe = new Float64Array(n);
  const bekannt = new Uint8Array(n);
  const besucht = new Uint8Array(n);
  /** Schritte bis zum Rand (für den weichen Übergang an der Naht) */
  const stufe = new Int32Array(n);
  const sprung = Math.max(0.5, 3 * f.h);
  const reihe: number[] = [];
  for (let i = 0; i < m; i++) {
    // Rand: der Treffer am nächsten an der echten Fläche (Höhe 0); ohne Treffer Höhe 0
    let best = Infinity;
    for (const t of treffer[i]) if (Math.abs(t) < Math.abs(best)) best = t;
    if (Math.abs(best) <= sprung) hoehe[i] = best;
    bekannt[i] = 1;
    besucht[i] = 1;
    reihe.push(i);
  }
  for (let k = 0; k < reihe.length; k++) {
    for (const w of nb[reihe[k]]) {
      if (besucht[w]) continue;
      besucht[w] = 1;
      stufe[w] = stufe[reihe[k]] + 1;
      reihe.push(w);
      let s = 0;
      let z = 0;
      for (const u of nb[w])
        if (besucht[u] && u !== w) {
          s += hoehe[u];
          z++;
        }
      const erwartet = z ? s / z : 0;
      let best = NaN;
      for (const t of treffer[w]) if (isNaN(best) || Math.abs(t - erwartet) < Math.abs(best - erwartet)) best = t;
      hoehe[w] = erwartet;
      if (!isNaN(best) && Math.abs(best - erwartet) <= sprung) {
        hoehe[w] = best;
        bekannt[w] = 1;
      }
    }
  }
  // unbekannte Höhen innen aus den Nachbarn
  const offen: number[] = [];
  for (let v = m; v < n; v++) if (!bekannt[v]) offen.push(v);
  for (let runde = 0; runde < 500 && offen.length; runde++) {
    let max = 0;
    for (const v of offen) {
      let s = 0;
      for (const w of nb[v]) s += hoehe[w];
      const neu = s / (nb[v].length || 1);
      max = Math.max(max, Math.abs(neu - hoehe[v]));
      hoehe[v] = neu;
    }
    if (max < 1e-4) break;
  }
  // leicht glätten (Rauschen der Dreiecke der heilen Stelle)
  const alt = hoehe.slice();
  for (let v = m; v < n; v++) {
    let s = 0;
    for (const w of nb[v]) s += alt[w];
    hoehe[v] = 0.5 * alt[v] + (0.5 * s) / (nb[v].length || 1);
  }
  // Unterschied am Rand weich nach innen ausgleichen
  const korrektur = new Float64Array(n);
  for (let i = 0; i < m; i++) korrektur[i] = hoehe[i];
  harmonisch(nb, m, korrektur, 1, 2000, 1e-8);
  // die übertragenen Einzelheiten setzen am Rand weich ein (ohne Knick an der Naht); passt die
  // Naht nur ungefähr, wird der Übergang breiter (`uebergang`, mm)
  const ueber = Math.max(1, 2 * f.h, uebergang);
  const x = new Float64Array(n * 3);
  for (let v = 0; v < n; v++) {
    const a = Math.min(1, (stufe[v] * f.h) / ueber);
    const h = v < m ? 0 : (hoehe[v] - korrektur[v]) * a * a * (3 - 2 * a);
    for (let q = 0; q < 3; q++) x[v * 3 + q] = g[v * 3 + q] + h * nv[v * 3 + q];
  }
  const verkehrt = (t: number) => {
    const [a, b, c] = [P(x, dreiecke[t]), P(x, dreiecke[t + 1]), P(x, dreiecke[t + 2])];
    const nn = kreuz(minus(b, a), minus(c, a));
    const s = soll[t / 3];
    return punkt(nn, s) < -0.3 * laenge(nn) * laenge(s);
  };
  entwirren(f, x, verkehrt, imDreieck);
  return x.slice(m * 3);
}

/**
 * Umgeklappte Dreiecke lösen (Sicherheitsnetz, z. B. an einspringenden Ecken des Rands mit sehr
 * kurzen Randkanten): Jeder Punkt eines verkehrten Dreiecks bekommt die beste von drei Lagen
 * (Mitte der Nachbarn, Lage der flachen Füllung, halber Weg dahin), gemessen an der Zahl
 * verkehrter Dreiecke um ihn herum.
 */
function entwirren(f: Lochfuellung, x: Float64Array, verkehrt: (t: number) => boolean, imDreieck: number[][]): void {
  const { m, dreiecke, nb } = f;
  const zahl = (v: number) => {
    let z = 0;
    for (const t of imDreieck[v]) if (verkehrt(t)) z++;
    return z;
  };
  for (let runde = 0; runde < 20; runde++) {
    const lockern = new Set<number>();
    for (let t = 0; t < dreiecke.length; t += 3) {
      if (!verkehrt(t)) continue;
      for (let q = 0; q < 3; q++) if (dreiecke[t + q] >= m) lockern.add(dreiecke[t + q]);
    }
    if (!lockern.size) return;
    let besser = false;
    for (const v of lockern) {
      const alt: V3 = [x[v * 3], x[v * 3 + 1], x[v * 3 + 2]];
      const mitte: V3 = [0, 0, 0];
      for (const w of nb[v]) for (let c = 0; c < 3; c++) mitte[c] += x[w * 3 + c] / (nb[v].length || 1);
      const i = v - m;
      const flach: V3 = [f.flach[i * 3], f.flach[i * 3 + 1], f.flach[i * 3 + 2]];
      const halb: V3 = [(alt[0] + flach[0]) / 2, (alt[1] + flach[1]) / 2, (alt[2] + flach[2]) / 2];
      let best = alt;
      let bz = zahl(v);
      for (const kand of [mitte, halb, flach]) {
        for (let c = 0; c < 3; c++) x[v * 3 + c] = kand[c];
        const z = zahl(v);
        if (z < bz) {
          bz = z;
          best = kand;
          besser = true;
        }
      }
      for (let c = 0; c < 3; c++) x[v * 3 + c] = best[c];
    }
    if (!besser) return;
  }
}

/**
 * Scharfe Kanten sauber: Sonst schneiden die Dreiecke des Rasters die Kante schräg ab (Zacken).
 * Jede Verbindung, die von einer Fläche über die scharfe Kante auf die andere geht, bekommt
 * einen Punkt auf der Kante: Der nähere Endpunkt wird auf die Kantenlinie gelegt. Danach liegt
 * jedes Dreieck ganz auf einer Fläche, und die Kante ist eine gerade Linie aus Dreieckskanten.
 */
function scharfeKantenSetzen(f: Lochfuellung, k: Rundkoerper, x: Float64Array): void {
  const { m, nI, nb, dreiecke } = f;
  const E = k.ebenen;
  const paare: [number, number][] = [];
  for (let i = 0; i < E.length; i++)
    for (let j = i + 1; j < E.length; j++) {
      const r = k.gleich ? k.r : (k.radien[i]?.[j] ?? 0);
      if (r > 0) continue;
      const c = punkt(E[i].n, E[j].n);
      if (c < -0.97 || c > 0.97) continue;
      paare.push([i, j]);
    }
  if (!paare.length) return;
  const n = m + nI;
  const P = (v: number): V3 => [x[v * 3], x[v * 3 + 1], x[v * 3 + 2]];
  const abst = (v: number, e: Ebene) => punkt(e.n, P(v)) - e.d;
  const EPS = 1e-5;
  const imDreieck: number[][] = Array.from({ length: n }, () => []);
  for (let t = 0; t < dreiecke.length; t += 3) for (let q = 0; q < 3; q++) imDreieck[dreiecke[t + q]].push(t);
  for (const [i, j] of paare) {
    const a = E[i];
    const b = E[j];
    const auf = (v: number, e: Ebene) => Math.abs(abst(v, e)) < EPS;
    const aufKante = (v: number) => auf(v, a) && auf(v, b);
    const linie = (v: number): V3 => {
      const p = P(v);
      const ab = punkt(a.n, b.n);
      const det = 1 - ab * ab;
      const ra = punkt(a.n, p) - a.d;
      const rb = punkt(b.n, p) - b.d;
      const al = (ra - ab * rb) / det;
      const be = (rb - ab * ra) / det;
      return [p[0] - al * a.n[0] - be * b.n[0], p[1] - al * a.n[1] - be * b.n[1], p[2] - al * a.n[2] - be * b.n[2]];
    };
    // Würde v auf der Kante ein Dreieck ganz auf die Linie legen?
    const flachWuerde = (v: number) =>
      imDreieck[v].some((t) => {
        let z = 0;
        for (let q = 0; q < 3; q++) {
          const w = dreiecke[t + q];
          if (w !== v && aufKante(w)) z++;
        }
        return z >= 2;
      });
    const setzen = (v: number): boolean => {
      if (v < m || aufKante(v) || flachWuerde(v)) return false;
      const q = linie(v);
      if (laenge(minus(aufRundkoerper(k, q), q)) > 1e-4) return false; // dort ist keine scharfe Kante
      if (laenge(minus(q, P(v))) > 3 * f.h) return false;
      for (let c = 0; c < 3; c++) x[v * 3 + c] = q[c];
      return true;
    };
    for (let runde = 0; runde < 3; runde++) {
      const ueber: [number, number, number][] = [];
      for (let v = 0; v < n; v++)
        for (const w of nb[v]) {
          if (w <= v) continue;
          const vi = auf(v, a) && !auf(v, b);
          const vj = auf(v, b) && !auf(v, a);
          const wi = auf(w, a) && !auf(w, b);
          const wj = auf(w, b) && !auf(w, a);
          if (!((vi && wj) || (vj && wi))) continue;
          // Abstand zur Kante: auf Fläche a zählt die Lage zu b und umgekehrt
          const dv = Math.abs(vi ? abst(v, b) : abst(v, a));
          const dw = Math.abs(wi ? abst(w, b) : abst(w, a));
          ueber.push(dv <= dw ? [v, w, dv] : [w, v, dw]);
        }
      if (!ueber.length) break;
      ueber.sort((p, q) => p[2] - q[2]);
      for (const [v, w] of ueber) {
        // schon erledigt (ein Endpunkt liegt inzwischen auf der Kante)?
        if (aufKante(v) || aufKante(w)) continue;
        if (!setzen(v)) setzen(w);
      }
    }
  }
}

/**
 * Ausgezogener Querschnitt (Buchstaben, Leisten, Profile): Die Fläche ist eine Kurve in der
 * Ebene (u, v), entlang t verschoben. Die Kurve sind Strecken aus einem Schnitt durch die heile
 * Fläche neben dem Bereich.
 */
export interface Querschnitt {
  t: V3;
  u: V3;
  v: V3;
  /** je Strecke: ax, ay, bx, by, nx, ny (Normale nach außen, in u/v) */
  strecken: Float64Array;
}

/** Eigenwerte und -vektoren einer symmetrischen 3×3-Matrix (Jacobi), aufsteigend sortiert */
export function eigen3(A: number[][]): { werte: number[]; vektoren: V3[] } {
  const a = A.map((r) => r.slice());
  const V = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 60; sweep++) {
    if (a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2 < 1e-24) break;
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ]) {
      if (Math.abs(a[p][q]) < 1e-30) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const sn = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p];
        const akq = a[k][q];
        a[k][p] = c * akp - sn * akq;
        a[k][q] = sn * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k];
        const aqk = a[q][k];
        a[p][k] = c * apk - sn * aqk;
        a[q][k] = sn * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = V[k][p];
        const vkq = V[k][q];
        V[k][p] = c * vkp - sn * vkq;
        V[k][q] = sn * vkp + c * vkq;
      }
    }
  }
  const ord = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]);
  return {
    werte: ord.map((i) => a[i][i]),
    vektoren: ord.map((i) => [V[0][i], V[1][i], V[2][i]] as V3),
  };
}

/**
 * Richtung, entlang der die Fläche ausgezogen ist: senkrecht zu allen Normalen. Gibt null, wenn
 * die Normalen nicht (fast) in einer Ebene liegen oder alle gleich sind (dann ist es eine Ebene).
 */
export function auszugsRichtung(normalen: { n: V3; a: number }[]): V3 | null {
  const M = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  let summe = 0;
  for (const { n, a } of normalen) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += a * n[i] * n[j];
    summe += a;
  }
  if (!(summe > 0)) return null;
  const { werte, vektoren } = eigen3(M);
  // Normalen weichen im Mittel höchstens ~4° von der Ebene ab, und sie drehen sich (gebogen)
  if (werte[0] / summe > 0.005 || werte[1] / summe < 0.01) return null;
  return vektoren[0];
}

/** Raster über die Strecken des Querschnitts (schnelle Suche der nächsten Strecke) */
interface Raster {
  x0: number;
  y0: number;
  zelle: number;
  nx: number;
  ny: number;
  zellen: number[][];
}
const raster = new WeakMap<Querschnitt, Raster>();

function rasterFuer(q: Querschnitt): Raster {
  let r = raster.get(q);
  if (r) return r;
  const st = q.strecken;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let l = 0;
  for (let i = 0; i < st.length; i += 6) {
    x0 = Math.min(x0, st[i], st[i + 2]);
    x1 = Math.max(x1, st[i], st[i + 2]);
    y0 = Math.min(y0, st[i + 1], st[i + 3]);
    y1 = Math.max(y1, st[i + 1], st[i + 3]);
    l += Math.hypot(st[i + 2] - st[i], st[i + 3] - st[i + 1]);
  }
  const zahl = st.length / 6;
  const zelle = Math.max(1e-3, Math.max(l / zahl, Math.max(x1 - x0, y1 - y0) / 256));
  const nx = Math.max(1, Math.ceil((x1 - x0) / zelle) + 1);
  const ny = Math.max(1, Math.ceil((y1 - y0) / zelle) + 1);
  const zellen: number[][] = Array.from({ length: nx * ny }, () => []);
  for (let i = 0; i < st.length; i += 6) {
    const ia = Math.floor((Math.min(st[i], st[i + 2]) - x0) / zelle);
    const ib = Math.floor((Math.max(st[i], st[i + 2]) - x0) / zelle);
    const ja = Math.floor((Math.min(st[i + 1], st[i + 3]) - y0) / zelle);
    const jb = Math.floor((Math.max(st[i + 1], st[i + 3]) - y0) / zelle);
    for (let ii = ia; ii <= ib; ii++) for (let jj = ja; jj <= jb; jj++) zellen[jj * nx + ii].push(i);
  }
  r = { x0, y0, zelle, nx, ny, zellen };
  raster.set(q, r);
  return r;
}

/** Nächster Punkt auf dem ausgezogenen Querschnitt und die Normale dort */
export function aufQuerschnitt(q: Querschnitt, x: V3): { p: V3; n: V3; d: number } {
  const s = punkt(q.t, x);
  const px = punkt(q.u, x);
  const py = punkt(q.v, x);
  const st = q.strecken;
  const R = rasterFuer(q);
  let bd = Infinity;
  let bx = px;
  let by = py;
  let bi = 0;
  const pruefen = (i: number) => {
    const ax = st[i];
    const ay = st[i + 1];
    const dx = st[i + 2] - ax;
    const dy = st[i + 3] - ay;
    const l2 = dx * dx + dy * dy;
    let w = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
    w = w < 0 ? 0 : w > 1 ? 1 : w;
    const cx = ax + w * dx;
    const cy = ay + w * dy;
    const d = (px - cx) ** 2 + (py - cy) ** 2;
    if (d < bd) {
      bd = d;
      bx = cx;
      by = cy;
      bi = i;
    }
  };
  // Zellen ringweise um den Punkt absuchen, bis nichts Näheres mehr kommen kann
  const ci = Math.min(R.nx - 1, Math.max(0, Math.floor((px - R.x0) / R.zelle)));
  const cj = Math.min(R.ny - 1, Math.max(0, Math.floor((py - R.y0) / R.zelle)));
  // Abstand des Punkts zur Startzelle (liegt er außerhalb des Rasters)
  const ausserhalb = Math.hypot(Math.max(0, R.x0 + ci * R.zelle - px, px - (R.x0 + (ci + 1) * R.zelle)), Math.max(0, R.y0 + cj * R.zelle - py, py - (R.y0 + (cj + 1) * R.zelle)));
  const kmax = Math.max(R.nx, R.ny);
  for (let k = 0; k <= kmax; k++) {
    for (let jj = cj - k; jj <= cj + k; jj++) {
      if (jj < 0 || jj >= R.ny) continue;
      const rand = jj === cj - k || jj === cj + k;
      for (let ii = ci - k; ii <= ci + k; ii += rand ? 1 : 2 * k || 1) {
        if (ii < 0 || ii >= R.nx) continue;
        for (const i of R.zellen[jj * R.nx + ii]) pruefen(i);
      }
    }
    const sicher = k * R.zelle - ausserhalb;
    if (bd < Infinity && sicher > 0 && bd <= sicher * sicher) break;
  }
  const p: V3 = [0, 1, 2].map((k) => s * q.t[k] + bx * q.u[k] + by * q.v[k]) as V3;
  const n: V3 = [0, 1, 2].map((k) => st[bi + 4] * q.u[k] + st[bi + 5] * q.v[k]) as V3;
  return { p, n, d: Math.sqrt(bd) };
}
