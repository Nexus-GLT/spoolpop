/**
 * Fang: Punkte rasten beim Setzen und Ziehen an Ecken, scharfen Kanten, am Umriss oder auf
 * der Fläche des Modells ein (wie der Objektfang in CAD-Programmen).
 *
 * Hier steckt nur die Rechnung auf den Dreiecken rund um die Maus (ohne three.js), damit sie
 * sich ohne Fenster prüfen lässt. Welche Dreiecke in der Nähe liegen und wie weit ein Punkt
 * auf dem Bildschirm von der Maus entfernt ist, entscheidet die Ansicht.
 */

export type V3 = [number, number, number];

/** Woran ein Punkt eingerastet ist */
/** spur = auf einer gedachten Linie durch gemerkte Ecken (wie die Objektfang-Spur in CAD), mitte = Mitte zwischen zwei gemerkten Ecken */
export type Fangart = 'ecke' | 'kante' | 'umriss' | 'flaeche' | 'spur' | 'mitte';

/** Was der Fang finden darf (Schalter in der Ansicht) */
export interface FangWahl {
  an: boolean;
  ecken: boolean;
  kanten: boolean;
  flaeche: boolean;
}

export const FANG_STANDARD: FangWahl = { an: true, ecken: true, kanten: true, flaeche: true };

/** Ab diesem Knick zwischen zwei Dreiecken gilt eine Kante als scharf */
export const KNICK_GRAD = 30;

/** So nah (in Bildschirm-Pixeln) muss die Maus an einer Ecke oder Kante sein */
export const FANG_PX = 12;

export const FANG_NAMEN: Record<Fangart, string> = {
  ecke: 'Ecke',
  kante: 'Kante',
  umriss: 'Umriss',
  flaeche: 'Fläche',
  spur: 'Spurlinie',
  mitte: 'Mitte',
};

/** So lange (ms) muss die Maus auf einer Ecke ruhen, bis sie für Spurlinien gemerkt wird */
export const SPUR_MERKEN_MS = 500;

/**
 * Spurlinien zu gemerkten Ecken: bei zwei Ecken die Gerade durch beide (und ihre Mitte), bei einer
 * Ecke die Achsen X, Y, Z durch sie. Richtung jeweils mit Länge 1.
 */
export function spurLinien(punkte: readonly V3[]): { p: V3; r: V3; mitte?: V3 }[] {
  if (punkte.length >= 2) {
    const [a, b] = punkte.slice(-2);
    const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(u[0], u[1], u[2]);
    if (l < 1e-6) return [];
    return [{ p: a, r: [u[0] / l, u[1] / l, u[2] / l], mitte: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2] }];
  }
  if (punkte.length === 1) {
    const a = punkte[0];
    return [
      { p: a, r: [1, 0, 0] },
      { p: a, r: [0, 1, 0] },
      { p: a, r: [0, 0, 1] },
    ];
  }
  return [];
}

export interface ScharfeKante {
  a: number;
  b: number;
  /** ein Dreieck an der Kante (für den Treffer) */
  d: number;
}

export interface KantenUndEcken {
  kanten: ScharfeKante[];
  /** Punkte, an denen scharfe Kanten zusammenstoßen oder abknicken (Kreuzungen) */
  ecken: { v: number; d: number }[];
}

function normale(idx: ArrayLike<number>, punkt: (v: number) => V3, d: number): V3 {
  const a = punkt(idx[d * 3]);
  const b = punkt(idx[d * 3 + 1]);
  const c = punkt(idx[d * 3 + 2]);
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const l = Math.hypot(n[0], n[1], n[2]);
  return l > 0 ? [n[0] / l, n[1] / l, n[2] / l] : [0, 0, 0];
}

/**
 * Scharfe Kanten (Knick über `knickGrad`) und Ecken in einer Gruppe von Dreiecken.
 * Eine Kante zählt nur, wenn beide Dreiecke an ihr in der Gruppe sind.
 * Ecke = drei oder mehr scharfe Kanten treffen sich, oder zwei, die dort abknicken.
 */
export function kantenUndEcken(
  dreiecke: Iterable<number>,
  idx: ArrayLike<number>,
  punkt: (v: number) => V3,
  knickGrad = KNICK_GRAD,
): KantenUndEcken {
  const grenze = Math.cos((knickGrad * Math.PI) / 180);
  const offen = new Map<number, { a: number; b: number; d: number; n: V3 }>();
  const kanten: ScharfeKante[] = [];
  const SCHLUESSEL = 4194304; // 2^22 Punkte je Teil reichen weit
  for (const d of dreiecke) {
    const n = normale(idx, punkt, d);
    if (n[0] === 0 && n[1] === 0 && n[2] === 0) continue; // entartet: zählt nicht
    for (let k = 0; k < 3; k++) {
      const a = idx[d * 3 + k];
      const b = idx[d * 3 + ((k + 1) % 3)];
      const s = a < b ? a * SCHLUESSEL + b : b * SCHLUESSEL + a;
      const anderes = offen.get(s);
      if (!anderes) {
        offen.set(s, { a, b, d, n });
        continue;
      }
      offen.delete(s);
      const cos = n[0] * anderes.n[0] + n[1] * anderes.n[1] + n[2] * anderes.n[2];
      if (cos < grenze) kanten.push({ a, b, d });
    }
  }
  // Ecken: an jedem Punkt die Richtungen der scharfen Kanten sammeln
  const richtungen = new Map<number, { r: V3[]; d: number }>();
  for (const k of kanten) {
    const pa = punkt(k.a);
    const pb = punkt(k.b);
    const l = Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]) || 1;
    const r: V3 = [(pb[0] - pa[0]) / l, (pb[1] - pa[1]) / l, (pb[2] - pa[2]) / l];
    for (const [v, s] of [
      [k.a, 1],
      [k.b, -1],
    ] as const) {
      const e = richtungen.get(v) ?? { r: [], d: k.d };
      e.r.push([r[0] * s, r[1] * s, r[2] * s]);
      richtungen.set(v, e);
    }
  }
  const ecken: { v: number; d: number }[] = [];
  const geradeGrenze = Math.cos(((180 - knickGrad) * Math.PI) / 180); // fast gegenläufig = gerade weiter
  for (const [v, { r, d }] of richtungen) {
    if (r.length >= 3) ecken.push({ v, d });
    else if (r.length === 2) {
      const cos = r[0][0] * r[1][0] + r[0][1] * r[1][1] + r[0][2] * r[1][2];
      if (cos > geradeGrenze) ecken.push({ v, d });
    }
  }
  return { kanten, ecken };
}

/** Nächster Punkt einer Strecke a–b zu einem Strahl (Ursprung o, Richtung r mit Länge 1) */
export function naechsterAufStrecke(o: V3, r: V3, a: V3, b: V3): V3 {
  // Parameter s auf der Strecke, der den Abstand zur Geraden des Strahls klein macht
  const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const w: V3 = [a[0] - o[0], a[1] - o[1], a[2] - o[2]];
  const uu = u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
  const ur = u[0] * r[0] + u[1] * r[1] + u[2] * r[2];
  const uw = u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
  const rw = r[0] * w[0] + r[1] * w[1] + r[2] * w[2];
  const nenner = uu - ur * ur;
  let s = nenner > 1e-12 ? (ur * rw - uw) / nenner : 0;
  s = Math.max(0, Math.min(1, s));
  return [a[0] + u[0] * s, a[1] + u[1] * s, a[2] + u[2] * s];
}

/** Ebene n·x = d (n mit Länge 1) und ihre Fläche in der Nähe */
export interface Ebene {
  n: V3;
  d: number;
  flaeche: number;
}

/**
 * Ebene Flächen in einer Gruppe von Dreiecken: Dreiecke mit fast gleicher Normale (innerhalb
 * `winkel` Grad) zusammenfassen, nur Gruppen mit mindestens `minAnteil` der Gesamtfläche. So
 * werden auch abgerundete Kanten erkannt: die beiden Flächen daneben sind groß, die schmalen
 * Streifen der Rundung fallen weg. Gewölbte Flächen (Normalen breit gestreut) zählen nicht.
 */
export function ebeneFlaechen(
  dreiecke: Iterable<number>,
  idx: ArrayLike<number>,
  punkt: (v: number) => V3,
  winkel = 12,
  minAnteil = 0.12,
  ebenTol = 0.1,
): Ebene[] {
  const liste: { n: V3; c: V3; a: number }[] = [];
  let gesamt = 0;
  for (const d of dreiecke) {
    const p = [punkt(idx[d * 3]), punkt(idx[d * 3 + 1]), punkt(idx[d * 3 + 2])];
    const ux = p[1][0] - p[0][0], uy = p[1][1] - p[0][1], uz = p[1][2] - p[0][2];
    const vx = p[2][0] - p[0][0], vy = p[2][1] - p[0][1], vz = p[2][2] - p[0][2];
    const n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(n[0], n[1], n[2]);
    if (l < 1e-12) continue;
    const c: V3 = [(p[0][0] + p[1][0] + p[2][0]) / 3, (p[0][1] + p[1][1] + p[2][1]) / 3, (p[0][2] + p[1][2] + p[2][2]) / 3];
    liste.push({ n: [n[0] / l, n[1] / l, n[2] / l], c, a: l / 2 });
    gesamt += l / 2;
  }
  liste.sort((x, y) => y.a - x.a);
  const grenze = Math.cos((winkel * Math.PI) / 180);
  const frei = new Uint8Array(liste.length).fill(1);
  const ebenen: Ebene[] = [];
  for (let i = 0; i < liste.length; i++) {
    if (!frei[i]) continue;
    const s = liste[i].n;
    let a = 0;
    const glieder: number[] = [];
    for (let j = i; j < liste.length; j++) {
      if (!frei[j]) continue;
      const m = liste[j].n;
      if (m[0] * s[0] + m[1] * s[1] + m[2] * s[2] < grenze) continue;
      frei[j] = 0;
      glieder.push(j);
      a += liste[j].a;
    }
    if (a < gesamt * minAnteil) continue;
    // Lage der Ebene nur aus den wirklich ebenen Dreiecken (fast gleiche Normale wie das größte),
    // sonst zieht der Anfang einer Rundung die Ebene schief
    const eng = Math.cos((3 * Math.PI) / 180);
    const n2: V3 = [0, 0, 0];
    let a2 = 0;
    // … und nur die in derselben Ebene wie das größte (zwei versetzte, gleich gerichtete Flächen trennen)
    const ds = s[0] * liste[i].c[0] + s[1] * liste[i].c[1] + s[2] * liste[i].c[2];
    const kern = glieder.filter(
      (j) =>
        liste[j].n[0] * s[0] + liste[j].n[1] * s[1] + liste[j].n[2] * s[2] >= eng &&
        Math.abs(s[0] * liste[j].c[0] + s[1] * liste[j].c[1] + s[2] * liste[j].c[2] - ds) < ebenTol,
    );
    for (const j of kern) {
      for (let k = 0; k < 3; k++) n2[k] += liste[j].n[k] * liste[j].a;
      a2 += liste[j].a;
    }
    // Gewölbte Flächen (viele leicht verschiedene Normalen) sind keine Ebene
    if (a2 < a * 0.5) continue;
    const l = Math.hypot(n2[0], n2[1], n2[2]);
    const nn: V3 = [n2[0] / l, n2[1] / l, n2[2] / l];
    let d = 0;
    for (const j of kern) d += (nn[0] * liste[j].c[0] + nn[1] * liste[j].c[1] + nn[2] * liste[j].c[2]) * liste[j].a;
    ebenen.push({ n: nn, d: d / a2, flaeche: a });
  }
  return ebenen;
}

/** Schnittpunkt dreier Ebenen (null, wenn sie fast parallel liegen) */
export function dreiEbenen(a: Ebene, b: Ebene, c: Ebene): V3 | null {
  const kreuz = (x: V3, y: V3): V3 => [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  const bc = kreuz(b.n, c.n);
  const det = a.n[0] * bc[0] + a.n[1] * bc[1] + a.n[2] * bc[2];
  if (Math.abs(det) < 0.25) return null;
  const ca = kreuz(c.n, a.n);
  const ab = kreuz(a.n, b.n);
  return [0, 1, 2].map((k) => (a.d * bc[k] + b.d * ca[k] + c.d * ab[k]) / det) as V3;
}

/** Schnittgerade zweier Ebenen: Punkt und Richtung (null, wenn fast parallel) */
export function zweiEbenen(a: Ebene, b: Ebene): { p: V3; r: V3 } | null {
  const r: V3 = [a.n[1] * b.n[2] - a.n[2] * b.n[1], a.n[2] * b.n[0] - a.n[0] * b.n[2], a.n[0] * b.n[1] - a.n[1] * b.n[0]];
  const l = Math.hypot(r[0], r[1], r[2]);
  if (l < 0.5) return null; // unter 30° gilt nicht als Kante
  const rn: V3 = [r[0] / l, r[1] / l, r[2] / l];
  // dritte Ebene durch den Ursprung senkrecht zur Geraden
  const p = dreiEbenen(a, b, { n: rn, d: 0, flaeche: 0 });
  return p ? { p, r: rn } : null;
}

/** Nächster Punkt einer Geraden (p, r) zu einem Strahl (o, s); beide Richtungen mit Länge 1 */
export function naechsterAufGerade(o: V3, s: V3, p: V3, r: V3): V3 {
  const w: V3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
  const rs = r[0] * s[0] + r[1] * s[1] + r[2] * s[2];
  const rw = r[0] * w[0] + r[1] * w[1] + r[2] * w[2];
  const sw = s[0] * w[0] + s[1] * w[1] + s[2] * w[2];
  const nenner = 1 - rs * rs;
  const t = nenner > 1e-9 ? (rs * sw - rw) / nenner : 0;
  return [p[0] + r[0] * t, p[1] + r[1] * t, p[2] + r[2] * t];
}
