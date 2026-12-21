// Magnet-Strich (0.9.16): Die Bereich-Linie zwischen zwei Klicks sucht sich den Weg an Farbgrenzen
// und Knicken entlang (wie die „magnetische Schere“ in Bildprogrammen).
//
// Kürzester Weg über die Kanten des Netzes; eine Kante kostet ihre Länge mal einem Faktor:
// an einer Farbgrenze fast nichts, an einem Knick umso weniger, je schärfer er ist, sonst die volle
// Länge. So folgt der Weg Grenzen und Falten, wo es welche gibt, und läuft sonst gerade.
// Gesucht wird nur in einem Umkreis um die beiden Punkte, damit es auch bei Millionen Dreiecken flott geht.

import { Haufen, type Formung, type V3 } from './formen.ts';

/** Kostenfaktor an einer Farbgrenze */
const FARBGRENZE = 0.05;
/** Ab diesem Knick (Grad) kostet eine Kante am wenigsten */
const KNICK_VOLL = 35;
const KNICK_MIN = 0.08;
/** Höchstens so viele Ecken besuchen (sonst kein Magnet-Weg) */
const HOECHSTENS = 150_000;

function naechsteEcke(f: Formung, d: number, p: V3): number {
  let beste = f.idx[d * 3], bestA = Infinity;
  for (let j = 0; j < 3; j++) {
    const v = f.idx[d * 3 + j];
    const a = Math.hypot(f.pos[v * 3] - p[0], f.pos[v * 3 + 1] - p[1], f.pos[v * 3 + 2] - p[2]);
    if (a < bestA) { bestA = a; beste = v; }
  }
  return beste;
}

function normale(f: Formung, d: number): V3 {
  const i = d * 3;
  const a = f.idx[i] * 3, b = f.idx[i + 1] * 3, c = f.idx[i + 2] * 3;
  const P = f.pos;
  const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
  const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

/** Kostenfaktor der Kante u–v (Farbgrenze, Knick oder normal) */
export function kantenFaktor(f: Formung, u: number, v: number): number {
  const an: number[] = [];
  for (const d of f.stern[u]) {
    const i = d * 3;
    if (f.idx[i] === v || f.idx[i + 1] === v || f.idx[i + 2] === v) an.push(d);
  }
  if (an.length !== 2) return 1;
  if (f.fil[an[0]] !== f.fil[an[1]]) return FARBGRENZE;
  const a = normale(f, an[0]), b = normale(f, an[1]);
  const cos = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const grad = (Math.acos(cos) * 180) / Math.PI;
  return Math.max(KNICK_MIN, 1 - (1 - KNICK_MIN) * Math.min(1, grad / KNICK_VOLL));
}

/**
 * Weg von Punkt a nach Punkt b (je Dreieck und Lage) als Liste von Ecken, die an Farbgrenzen und
 * Knicken entlangläuft. null, wenn kein Weg im Umkreis liegt.
 */
export function magnetWeg(f: Formung, a: { d: number; p: V3 }, b: { d: number; p: V3 }): number[] | null {
  const s = naechsteEcke(f, a.d, a.p);
  const z = naechsteEcke(f, b.d, b.p);
  if (s === z) return [s];
  const P = f.pos;
  const m: V3 = [(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2, (a.p[2] + b.p[2]) / 2];
  const halb = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]) / 2;
  const R = halb * 1.6 + 1.5;
  const abst = new Map<number, number>();
  const zurueck = new Map<number, number>();
  const fertig = new Set<number>();
  const h = new Haufen();
  abst.set(s, 0);
  h.rein(s, 0);
  while (h.laenge) {
    const [u, du] = h.raus();
    if (fertig.has(u)) continue;
    fertig.add(u);
    if (u === z) break;
    if (fertig.size > HOECHSTENS) return null;
    const nachbarn = new Set<number>();
    for (const d of f.stern[u]) for (let j = 0; j < 3; j++) nachbarn.add(f.idx[d * 3 + j]);
    nachbarn.delete(u);
    for (const v of nachbarn) {
      if (fertig.has(v)) continue;
      const x = P[v * 3], y = P[v * 3 + 1], w = P[v * 3 + 2];
      if (Math.hypot(x - m[0], y - m[1], w - m[2]) > R) continue;
      const l = Math.hypot(x - P[u * 3], y - P[u * 3 + 1], w - P[u * 3 + 2]);
      const neu = du + l * kantenFaktor(f, u, v);
      if (neu < (abst.get(v) ?? Infinity)) {
        abst.set(v, neu);
        zurueck.set(v, u);
        h.rein(v, neu);
      }
    }
  }
  if (!fertig.has(z)) return null;
  const weg = [z];
  let v = z;
  while (v !== s) {
    v = zurueck.get(v)!;
    weg.push(v);
  }
  return weg.reverse();
}

/** Aus einem Weg Zwischenpunkte für den Bereich: etwa alle `abstand` mm eine Ecke (ohne Anfang und Ende) */
export function zwischenpunkte(f: Formung, weg: readonly number[], abstand = 0.6): { d: number; p: V3 }[] {
  const aus: { d: number; p: V3 }[] = [];
  let seit = 0;
  for (let i = 1; i < weg.length - 1; i++) {
    const u = weg[i - 1], v = weg[i];
    seit += Math.hypot(f.pos[v * 3] - f.pos[u * 3], f.pos[v * 3 + 1] - f.pos[u * 3 + 1], f.pos[v * 3 + 2] - f.pos[u * 3 + 2]);
    if (seit < abstand) continue;
    seit = 0;
    aus.push({ d: f.stern[v][0], p: [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]] });
  }
  return aus;
}
