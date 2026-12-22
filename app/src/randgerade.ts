// „Rand nachziehen“ (0.9.18 als gerade Linie, seit 0.9.19 entlang der Kontur): Zwei Klicks an einen Farbrand,
// dazwischen verschwinden Wellen und Zacken, die Rundung des Rands bleibt.
//
// Ablauf:
// 1. Die Klickpunkte rasten auf den nächsten Farbrand ein (höchstens EINRASTEN mm entfernt).
// 2. Vom ersten zum zweiten Punkt wird der Weg am Farbrand entlang gesucht (billig am Rand, teuer daneben;
//    kleine Lücken werden so überbrückt). Das ist der Rand, wie er jetzt ist, mit allen Wellen.
// 3. Der Weg wird geglättet: Wellen kürzer als `welle` mm fallen weg, längere Bögen bleiben. Bestraft wird
//    dabei die dritte Ableitung, deshalb wird ein gleichmäßiger Bogen nicht zur Mitte hin enger gezogen
//    (das täte ein einfacher Mittelwert). Die beiden Klickpunkte bleiben fest. `welle` = Infinity: gerade.
// 4. Umgefärbt wird nur zwischen altem und neuem Rand, und nur dieser eine Rand: Von ihm aus wird über
//    gleichfarbige Dreiecke gesucht, die andere Kante eines Streifens und dritte Farben bleiben.

import { flaechen, malenNurFarbe, type Knoten } from './baum.ts';
import { Haufen } from './formen.ts';
import type { Fueller } from './fuellen.ts';
import { formPinsel, type Form } from './ringformen.ts';

export type V3 = readonly [number, number, number];

/** Klickpunkt: Lage und (wenn bekannt) das getroffene Dreieck, dann wird nur in der Nähe gesucht */
export interface Randpunkt {
  p: V3;
  d?: number;
}

export interface Randlinie {
  /** Neuer Rand als Punktfolge */
  punkte: V3[];
  /** Richtung quer zum Rand in der Oberfläche, je Punkt */
  quer: V3[];
  /** Weg am alten Rand: Punkte und Dreiecke */
  alt: V3[];
  weg: number[];
  farben: [number, number];
  /** mittlere Dreieckskante am Rand (mm) */
  kante: number;
}

export interface RandErgebnis {
  aenderungen: { d: number; k: Knoten }[];
  linie: Randlinie | null;
  /** Kurzer Grund, wenn nichts geht */
  fehler?: string;
}

/** So weit darf ein Klick neben dem Farbrand liegen (mm) */
export const EINRASTEN = 1.2;
/** Kosten je mm am Farbrand (daneben 1) */
const AM_RAND = 0.05;
/** Höchstens so viele Dreiecke bei der Wegsuche */
const HOECHSTENS = 300_000;
/** Weiter als das wird nie umgefärbt (mm) */
const R_MAX = 4;

const sub = (p: V3, q: V3): V3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot = (p: V3, q: V3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const cross = (p: V3, q: V3): V3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const len = (p: V3) => Math.hypot(p[0], p[1], p[2]);
const dist = (p: V3, q: V3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const einheit = (p: V3): V3 => {
  const l = len(p) || 1;
  return [p[0] / l, p[1] / l, p[2] / l];
};

/** Farben eines Dreiecks (Index = Filament, Wert = Flächenanteil) */
function anteile(fu: Fueller, d: number): number[] {
  const k = fu.tb.baeume.get(d);
  const a: number[] = [];
  if (k) flaechen(k, 1, a);
  else a[fu.tb.filament[d]] = 1;
  return a;
}

/** Einfarbig: die Farbe, sonst 0 */
const einfarbig = (fu: Fueller, d: number) => (fu.tb.baeume.has(d) ? 0 : fu.tb.filament[d]);

function ecken(fu: Fueller, d: number): [V3, V3, V3] {
  const [a, b, c] = fu.tb.ecken(d);
  return [fu.tb.punkt(a), fu.tb.punkt(b), fu.tb.punkt(c)];
}

function mitte(fu: Fueller, d: number): V3 {
  const [a, b, c] = ecken(fu, d);
  return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
}

function flaeche(fu: Fueller, d: number): number {
  const [a, b, c] = ecken(fu, d);
  return len(cross(sub(b, a), sub(c, a))) / 2;
}

/** Dreieck an einem Farbrand (mehrfarbig unterteilt oder Nachbar mit anderer Farbe) */
function amRand(fu: Fueller, d: number): boolean {
  const f = einfarbig(fu, d);
  if (!f) return anteile(fu, d).filter((x) => x > 1e-9).length > 1;
  for (let s = 0; s < 3; s++) for (const [o] of fu.nachbarnUeber(d, s)) if (einfarbig(fu, o) !== f) return true;
  return false;
}

/** Dreiecke rund um d, deren Mitte höchstens `weite` mm von p liegt (über Nachbarn erreichbar) */
function umkreis(fu: Fueller, d: number, p: V3, weite: number): number[] {
  const gesehen = new Set([d]);
  const liste = [d];
  for (let i = 0; i < liste.length; i++)
    for (let s = 0; s < 3; s++)
      for (const [o] of fu.nachbarnUeber(liste[i], s)) {
        if (gesehen.has(o) || dist(mitte(fu, o), p) > weite) continue;
        gesehen.add(o);
        liste.push(o);
      }
  return liste;
}

/** Nächstes Randdreieck (seine Mitte und Nummer) innerhalb `weite` mm, sonst null */
export function einrasten(fu: Fueller, q: Randpunkt, weite = EINRASTEN): { p: V3; d: number } | null {
  let beste: { p: V3; d: number } | null = null, bestA = weite;
  const pruefen = (d: number) => {
    const m = mitte(fu, d);
    const ab = dist(m, q.p);
    if (ab < bestA && amRand(fu, d)) {
      bestA = ab;
      beste = { p: m, d };
    }
  };
  if (q.d !== undefined) for (const d of umkreis(fu, q.d, q.p, weite)) pruefen(d);
  else for (let d = 0; d < fu.tb.dreiecke; d++) pruefen(d);
  return beste;
}

/** Farben rund um einen Randpunkt, nach Fläche (Summe 1) */
function farbenUm(fu: Fueller, r: { p: V3; d: number }): number[] {
  const fl: number[] = [];
  let summe = 0;
  for (const d of umkreis(fu, r.d, r.p, 0.8)) {
    const a = flaeche(fu, d);
    summe += a;
    anteile(fu, d).forEach((x, f) => (fl[f] = (fl[f] ?? 0) + x * a));
  }
  // Große Dreiecke: der Nachbar mit der anderen Farbe kann weiter weg liegen
  for (let s = 0; s < 3; s++)
    for (const [o] of fu.nachbarnUeber(r.d, s)) anteile(fu, o).forEach((x, f) => (fl[f] = (fl[f] ?? 0) + x * summe * 0.01));
  return fl.map((x) => x / (summe || 1));
}

/**
 * Der Punkt des Farbrands f1|f2 in einem Dreieck, null wenn dort keiner ist: bei einfarbigen Dreiecken die
 * Mitte der Seiten zur anderen Farbe, bei unterteilten die Mitte zwischen beiden Farbflächen.
 */
function randStelle(fu: Fueller, d: number, f1: number, f2: number): V3 | null {
  const f = einfarbig(fu, d);
  const e = ecken(fu, d);
  if (f) {
    if (f !== f1 && f !== f2) return null;
    const andere = f === f1 ? f2 : f1;
    const s: [number, number, number] = [0, 0, 0];
    let n = 0;
    for (let k = 0; k < 3; k++) {
      if (!fu.nachbarnUeber(d, k).some(([o]) => einfarbig(fu, o) === andere)) continue;
      const a = e[(k + 1) % 3], b = e[(k + 2) % 3];
      for (let j = 0; j < 3; j++) s[j] += (a[j] + b[j]) / 2;
      n++;
    }
    return n ? [s[0] / n, s[1] / n, s[2] / n] : null;
  }
  const a = anteile(fu, d);
  return (a[f1] ?? 0) > 1e-9 && (a[f2] ?? 0) > 1e-9 ? mitte(fu, d) : null;
}

/** Billigster Weg von Dreieck zu Dreieck, bevorzugt am Farbrand f1|f2 entlang */
function wegSuchen(fu: Fueller, von: number, nach: number, f1: number, f2: number): number[] | null {
  const kosten = new Map([[von, 0]]);
  const zurueck = new Map<number, number>();
  const fertig = new Set<number>();
  const rand = new Map<number, boolean>();
  const istRand = (d: number) => {
    let r = rand.get(d);
    if (r === undefined) rand.set(d, (r = randStelle(fu, d, f1, f2) !== null));
    return r;
  };
  const h = new Haufen();
  h.rein(von, 0);
  while (h.laenge) {
    const [x, kx] = h.raus();
    if (fertig.has(x)) continue;
    fertig.add(x);
    if (x === nach) break;
    if (fertig.size > HOECHSTENS) return null;
    const mx = mitte(fu, x), rx = istRand(x);
    for (let s = 0; s < 3; s++)
      for (const [o] of fu.nachbarnUeber(x, s)) {
        if (fertig.has(o)) continue;
        const k = kx + dist(mx, mitte(fu, o)) * (rx && istRand(o) ? AM_RAND : 1);
        if (k < (kosten.get(o) ?? Infinity)) {
          kosten.set(o, k);
          zurueck.set(o, x);
          h.rein(o, k);
        }
      }
  }
  if (!fertig.has(nach)) return null;
  const weg = [nach];
  while (weg[weg.length - 1] !== von) weg.push(zurueck.get(weg[weg.length - 1])!);
  return weg.reverse();
}

/** Punktfolge gleitend mitteln (± n Punkte, an den Enden schmaler, Enden fest) */
function mitteln(p: V3[], n: number): V3[] {
  return p.map((_, i) => {
    const w = Math.min(n, i, p.length - 1 - i);
    const s: [number, number, number] = [0, 0, 0];
    for (let j = i - w; j <= i + w; j++) for (let a = 0; a < 3; a++) s[a] += p[j][a];
    return [s[0] / (2 * w + 1), s[1] / (2 * w + 1), s[2] / (2 * w + 1)];
  });
}

/**
 * Glätten mit festen Enden: kleinste Summe aus (Abstand zum alten Rand)² + λ·(dritte Differenz)².
 * λ so, dass eine Welle der Länge `welle` (in Schritten) gerade halbiert wird; kürzere fallen steil ab
 * (sechste Potenz), längere bleiben.
 */
export function wellenWeg(p: readonly V3[], welle: number): V3[] {
  const n = p.length;
  if (n < 5) return [...p];
  const lambda = (welle / (2 * Math.PI)) ** 6;
  // Bandmatrix (Breite 3) I + λ·DᵀD, nur untere Hälfte: A[i][k] = Eintrag (i, i−k)
  const A = Array.from({ length: n }, () => [1, 0, 0, 0]);
  const D = [-1, 3, -3, 1];
  for (let i = 0; i + 3 < n; i++) for (let a = 0; a < 4; a++) for (let b = 0; b <= a; b++) A[i + a][a - b] += lambda * D[a] * D[b];
  const r = p.map((q) => [...q]);
  // Enden festhalten: bekannte Werte auf die rechte Seite, Zeile und Spalte leeren
  for (const f of [0, n - 1]) {
    for (let k = 1; k <= 3; k++) {
      if (f + k < n) { for (let a = 0; a < 3; a++) r[f + k][a] -= A[f + k][k] * p[f][a]; A[f + k][k] = 0; }
      if (f - k >= 0) { for (let a = 0; a < 3; a++) r[f - k][a] -= A[f][k] * p[f][a]; A[f][k] = 0; }
    }
    A[f][0] = 1;
    r[f] = [...p[f]];
  }
  // LDLᵀ-Zerlegung und Einsetzen
  for (let i = 0; i < n; i++)
    for (let k = Math.min(3, i); k >= 0; k--) {
      let s = A[i][k];
      for (let m = k + 1; m <= Math.min(3, i); m++) s -= A[i][m] * A[i - m][0] * A[i - k][m - k];
      A[i][k] = k ? s / A[i - k][0] : s;
    }
  for (let a = 0; a < 3; a++) {
    for (let i = 0; i < n; i++) for (let k = 1; k <= Math.min(3, i); k++) r[i][a] -= A[i][k] * r[i - k][a];
    for (let i = 0; i < n; i++) r[i][a] /= A[i][0];
    for (let i = n - 1; i >= 0; i--) for (let k = 1; k <= 3 && i + k < n; k++) r[i][a] -= A[i + k][k] * r[i + k][a];
  }
  return r as unknown as V3[];
}

/** Lage eines Punkts zur neuen Linie: s = Abstand quer (mit Vorzeichen), ende = so weit hinter einem Ende */
function lageZu(l: Pick<Randlinie, 'punkte' | 'quer'>, p: V3): { s: number; ende: number } {
  const { punkte: q, quer } = l;
  const n = q.length;
  let i = 0, best = Infinity;
  const pruefen = (j: number) => {
    const a = (q[j][0] - p[0]) ** 2 + (q[j][1] - p[1]) ** 2 + (q[j][2] - p[2]) ** 2;
    if (a < best) { best = a; i = j; }
  };
  for (let j = 0; j < n; j += 8) pruefen(j);
  pruefen(n - 1);
  const m = i;
  for (let j = Math.max(0, m - 8); j <= Math.min(n - 1, m + 8); j++) pruefen(j);
  let bestA = Infinity, s = 0, ende = 0;
  for (const j of [i - 1, i]) {
    if (j < 0 || j + 1 >= n) continue;
    const ab = sub(q[j + 1], q[j]), v = sub(p, q[j]);
    const L = len(ab) || 1e-9;
    const t = dot(v, ab) / (L * L), tt = Math.min(1, Math.max(0, t));
    const f: V3 = [q[j][0] + ab[0] * tt, q[j][1] + ab[1] * tt, q[j][2] + ab[2] * tt];
    const a = dist(p, f);
    if (a >= bestA) continue;
    bestA = a;
    const c = einheit([quer[j][0] * (1 - tt) + quer[j + 1][0] * tt, quer[j][1] * (1 - tt) + quer[j + 1][1] * tt, quer[j][2] * (1 - tt) + quer[j + 1][2] * tt]);
    s = dot(sub(p, f), c);
    ende = j === 0 && t < 0 ? -t * L : j === n - 2 && t > 1 ? (t - 1) * L : -Math.min(j === 0 ? t * L : Infinity, j === n - 2 ? (1 - t) * L : Infinity, 1);
  }
  return { s, ende };
}

/** Den neuen Rand zwischen zwei Klickpunkten rechnen, ohne etwas zu ändern (auch für die Vorschau) */
export function randLinie(fu: Fueller, a0: Randpunkt, b0: Randpunkt, welle: number): Randlinie | string {
  const a = einrasten(fu, a0);
  if (!a) return 'Der erste Punkt liegt nicht an einem Farbrand. Klick genau auf die Grenze zwischen zwei Farben.';
  const b = einrasten(fu, b0);
  if (!b) return 'Der zweite Punkt liegt nicht an einem Farbrand. Klick genau auf die Grenze zwischen zwei Farben.';
  if (dist(a.p, b.p) < 0.5) return 'Die beiden Punkte liegen zu dicht beieinander. Klick weiter weg am selben Rand.';
  // Die zwei Farben, die an beiden Punkten vorkommen
  const fa = farbenUm(fu, a), fb = farbenUm(fu, b);
  const gemeinsam = fa.map((x, f) => [f, Math.min(x ?? 0, fb[f] ?? 0)]).filter(([, x]) => x > 1e-6).sort((p, q) => q[1] - p[1]);
  if (gemeinsam.length < 2) return 'Die beiden Punkte liegen nicht am selben Farbrand.';
  const f1 = gemeinsam[0][0], f2 = gemeinsam[1][0];
  const weg = wegSuchen(fu, a.d, b.d, f1, f2);
  if (!weg) return 'Zwischen den beiden Punkten finde ich keinen Farbrand.';
  const alt = weg.map((d) => randStelle(fu, d, f1, f2) ?? mitte(fu, d));

  let kante = 0;
  for (const d of weg) kante += Math.sqrt((flaeche(fu, d) * 4) / Math.sqrt(3)) / weg.length;

  // Gleichmäßig verteilte Punkte auf dem (von Dreieck zu Dreieck beruhigten) Weg, samt Normalen
  const ruhig = mitteln(alt, 2);
  const normalen = weg.map((d): V3 => [fu.normalen[d * 3], fu.normalen[d * 3 + 1], fu.normalen[d * 3 + 2]]);
  const bogen = [0];
  for (let i = 1; i < ruhig.length; i++) bogen.push(bogen[i - 1] + dist(ruhig[i], ruhig[i - 1]));
  const L = bogen[bogen.length - 1];
  if (L < 0.3) return 'Die beiden Punkte liegen zu dicht beieinander. Klick weiter weg am selben Rand.';
  const n = Math.max(12, Math.min(400, Math.round(L / 0.1)));
  const schritt = L / n;
  const roh: V3[] = [], norm: V3[] = [];
  for (let i = 0, j = 0; i <= n; i++) {
    const s = i * schritt;
    while (j < bogen.length - 2 && bogen[j + 1] < s) j++;
    const t = Math.min(1, Math.max(0, (s - bogen[j]) / (bogen[j + 1] - bogen[j] || 1)));
    const zwischen = (x: V3, y: V3): V3 => [x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t];
    roh.push(zwischen(ruhig[j], ruhig[j + 1]));
    norm.push(zwischen(normalen[j], normalen[j + 1]));
  }
  const gerade = !Number.isFinite(welle);
  const A = roh[0], B = roh[n];
  const punkte = gerade ? roh.map((_, i): V3 => [A[0] + ((B[0] - A[0]) * i) / n, A[1] + ((B[1] - A[1]) * i) / n, A[2] + ((B[2] - A[2]) * i) / n]) : wellenWeg(roh, welle / schritt);
  // Normalen über gut 1 mm mitteln, damit Unebenheiten der Oberfläche die Linie nicht kippen
  const nm = gerade ? norm.map(() => norm.reduce<V3>((s, x) => [s[0] + x[0], s[1] + x[1], s[2] + x[2]], [0, 0, 0])) : mitteln(norm, Math.ceil(0.6 / schritt));
  const quer = punkte.map((_, i) => einheit(cross(sub(punkte[Math.min(n, i + 1)], punkte[Math.max(0, i - 1)]), nm[i])));
  return { punkte, quer, alt, weg, farben: [f1, f2], kante };
}

/**
 * Den Farbrand zwischen a und b nachziehen. `welle`: Wellen bis zu dieser Länge (mm) verschwinden,
 * Infinity zieht gerade durch. `genau`: so fein wird an der neuen Linie unterteilt (mm).
 * Ändert nichts, gibt nur die neuen Knoten zurück.
 */
export function randNachziehen(fu: Fueller, a: Randpunkt, b: Randpunkt, welle: number, genau: number): RandErgebnis {
  const l = randLinie(fu, a, b, welle);
  if (typeof l === 'string') return { aenderungen: [], linie: null, fehler: l };
  const tb = fu.tb;
  const [f1, f2] = l.farben;
  const nah = 2.5 * l.kante;
  let weit = 0;
  for (const p of l.alt) weit = Math.max(weit, Math.abs(lageZu(l, p).s));
  if (weit > R_MAX) return { aenderungen: [], linie: l, fehler: 'So weit weg vom jetzigen Rand färbe ich nicht um. Setz die Punkte dichter oder lass die Linie mehr der Rundung folgen.' };
  const R = weit + nah;

  // Vom alten Rand aus über gleichfarbige Dreiecke; über die Farbgrenze nur direkt am angeklickten Rand
  const zumAlten = (d: number) => {
    const m = mitte(fu, d);
    let best = Infinity;
    for (const p of l.alt) best = Math.min(best, dist(m, p));
    return best;
  };
  const abstand = new Map<number, number>();
  for (const d of l.weg) abstand.set(d, 0);
  const drin = [...abstand.keys()];
  const zuweit = new Set<number>();
  for (let i = 0; i < drin.length; i++) {
    const x = drin[i];
    const ex = einfarbig(fu, x);
    for (let s = 0; s < 3; s++)
      for (const [o] of fu.nachbarnUeber(x, s)) {
        if (abstand.has(o) || zuweit.has(o)) continue;
        const ab = zumAlten(o);
        if (ab > R) { zuweit.add(o); continue; }
        const eo = einfarbig(fu, o);
        if (ab > nah) {
          if (eo !== f1 && eo !== f2) continue;
          if (ex ? ex !== eo : !anteile(fu, x)[eo]) continue;
        }
        abstand.set(o, ab);
        drin.push(o);
      }
  }

  // Welche Farbe liegt auf der Minus-Seite?
  const seite = [0, 0], menge = [0, 0];
  for (const d of drin) {
    const { s, ende } = lageZu(l, mitte(fu, d));
    if (ende > 0) continue;
    const an = anteile(fu, d), ar = flaeche(fu, d);
    [f1, f2].forEach((f, i) => {
      seite[i] += (an[f] ?? 0) * ar * s;
      menge[i] += (an[f] ?? 0) * ar;
    });
  }
  const minus = seite[0] / (menge[0] || 1) < seite[1] / (menge[1] || 1) ? f1 : f2;
  const plus = minus === f1 ? f2 : f1;
  const gMinus: Form = (x, y, z) => { const { s, ende } = lageZu(l, [x, y, z]); return Math.max(s, ende); };
  const gPlus: Form = (x, y, z) => { const { s, ende } = lageZu(l, [x, y, z]); return Math.max(-s, ende); };
  const pMinus = formPinsel(gMinus, minus, genau), pPlus = formPinsel(gPlus, plus, genau);
  const aenderungen: { d: number; k: Knoten }[] = [];
  for (const d of drin) {
    const [e0, e1, e2] = ecken(fu, d);
    const k0 = tb.knoten(d);
    const k = malenNurFarbe(malenNurFarbe(k0, e0, e1, e2, pMinus, plus), e0, e1, e2, pPlus, minus);
    if (k !== k0) aenderungen.push({ d, k });
  }
  return { aenderungen, linie: l };
}
