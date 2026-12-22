// „Rand gerade ziehen“ (0.9.18): Zwei Klicks an einen Farbrand, dazwischen wird der Rand eine gerade Linie.
//
// Warum nicht Glätten? Glätten bügelt kleine Sägezähne weg. Ein Rand, der sich über Millimeter wellt, ließe
// sich nur mit so viel Glätten begradigen, dass schmale Streifen dünner werden oder verschwinden. Hier sagt
// der Mensch mit zwei Klicks, wo der Rand hin soll, und nur dieser eine Rand wird umgefärbt.
//
// Ablauf:
// 1. Die Klickpunkte rasten auf den nächsten Farbrand ein (höchstens EINRASTEN mm entfernt).
// 2. Die neue Linie ist der Schnitt der Oberfläche mit der Ebene durch beide Punkte, die die Blickrichtung
//    der Oberfläche (mittlere Normale) enthält: von vorn gesehen eine gerade Linie.
// 3. Umgefärbt wird nur in einer Kapsel um die Strecke (Radius R) und nur der Rand, auf den geklickt wurde:
//    Von den Randdreiecken an den Klickpunkten aus wird über gleichfarbige Dreiecke gesucht. So bleibt die
//    andere Kante eines schmalen Streifens unberührt, auch wenn sie in der Kapsel liegt.
// 4. Die Seite der Linie mit mehr Fläche der Farbe X bekommt X, die andere Seite die andere Farbe.
//    Dritte Farben (Gürtel, Schrift) bleiben, wie sie sind.

import { flaechen, malenNurFarbe, type Knoten } from './baum.ts';
import type { Fueller } from './fuellen.ts';
import { formPinsel, type Form } from './ringformen.ts';

export type V3 = readonly [number, number, number];

export interface RandGeradeErgebnis {
  aenderungen: { d: number; k: Knoten }[];
  /** [Farbe auf der einen Seite, Farbe auf der anderen] */
  farben: [number, number];
  /** Eingerastete Punkte (zum Weiterklicken: der zweite wird der nächste Anfang) */
  a: V3;
  b: V3;
  /** Kurzer Grund, wenn nichts geht */
  fehler?: string;
}

/** So weit darf ein Klick neben dem Farbrand liegen (mm) */
export const EINRASTEN = 1.2;

const sub = (p: V3, q: V3): [number, number, number] => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot = (p: V3, q: V3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const cross = (p: V3, q: V3): [number, number, number] => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const len = (p: V3) => Math.hypot(p[0], p[1], p[2]);

/** Farben eines Dreiecks (Index = Filament, Wert = Flächenanteil) */
function anteile(fu: Fueller, d: number): number[] {
  const tb = fu.tb;
  const k = tb.baeume.get(d);
  const a: number[] = [];
  if (k) flaechen(k, 1, a);
  else a[tb.filament[d]] = 1;
  return a;
}

/** Einfarbig: die Farbe, sonst 0 */
function einfarbig(fu: Fueller, d: number): number {
  return fu.tb.baeume.has(d) ? 0 : fu.tb.filament[d];
}

/** Dreiecke an einem Farbrand (mehrfarbig unterteilt oder Nachbar mit anderer Farbe) */
function amRand(fu: Fueller, d: number): boolean {
  const f = einfarbig(fu, d);
  if (!f) return anteile(fu, d).filter((x) => x > 1e-9).length > 1;
  for (let s = 0; s < 3; s++) for (const [o] of fu.nachbarnUeber(d, s)) if (einfarbig(fu, o) !== f) return true;
  return false;
}

function mitte(fu: Fueller, d: number): [number, number, number] {
  const P = fu.tb.teil.positionen, I = fu.tb.teil.indizes;
  const i0 = I[d * 3] * 3, i1 = I[d * 3 + 1] * 3, i2 = I[d * 3 + 2] * 3;
  return [(P[i0] + P[i1] + P[i2]) / 3, (P[i0 + 1] + P[i1 + 1] + P[i2 + 1]) / 3, (P[i0 + 2] + P[i1 + 2] + P[i2 + 2]) / 3];
}

function flaeche(fu: Fueller, d: number): number {
  const P = fu.tb.teil.positionen, I = fu.tb.teil.indizes;
  const p = (j: number): V3 => [P[I[d * 3 + j] * 3], P[I[d * 3 + j] * 3 + 1], P[I[d * 3 + j] * 3 + 2]];
  return len(cross(sub(p(1), p(0)), sub(p(2), p(0)))) / 2;
}

/** Nächstes Randdreieck (seine Mitte und Nummer) innerhalb `weite` mm, sonst null */
export function einrasten(fu: Fueller, p: V3, weite = EINRASTEN): { p: V3; d: number } | null {
  let beste: { p: V3; d: number } | null = null, bestA = weite;
  const n = fu.tb.dreiecke;
  for (let d = 0; d < n; d++) {
    const m = mitte(fu, d);
    if (Math.abs(m[0] - p[0]) > bestA || Math.abs(m[1] - p[1]) > bestA || Math.abs(m[2] - p[2]) > bestA) continue;
    const ab = len(sub(m, p));
    if (ab < bestA && amRand(fu, d)) {
      bestA = ab;
      beste = { p: m, d };
    }
  }
  return beste;
}

/**
 * Den Farbrand zwischen a0 und b0 (Klickpunkte) gerade ziehen. `genau`: so fein wird an der neuen Linie
 * unterteilt (mm). Ändert nichts, gibt nur die neuen Knoten zurück.
 */
export function randGerade(fu: Fueller, a0: V3, b0: V3, genau: number, radius?: number): RandGeradeErgebnis {
  const leer = (fehler: string, a: V3 = a0, b: V3 = b0): RandGeradeErgebnis => ({ aenderungen: [], farben: [0, 0], a, b, fehler });
  const ra = einrasten(fu, a0);
  if (!ra) return leer('Der erste Punkt liegt nicht an einem Farbrand. Klick genau auf die Grenze zwischen zwei Farben.');
  const a = ra.p;
  const rb = einrasten(fu, b0);
  if (!rb) return leer('Der zweite Punkt liegt nicht an einem Farbrand. Klick genau auf die Grenze zwischen zwei Farben.', a);
  const b = rb.p;
  // Blickrichtung: Normalen der Dreiecke an den Punkten (so wie das Netz sie hat, auch bei gespiegelten Teilen)
  const N = fu.normalen;
  const na: V3 = [N[ra.d * 3], N[ra.d * 3 + 1], N[ra.d * 3 + 2]];
  const nb: V3 = [N[rb.d * 3], N[rb.d * 3 + 1], N[rb.d * 3 + 2]];
  const ab = sub(b, a);
  const L = len(ab);
  if (L < 0.5) return leer('Die beiden Punkte liegen zu dicht beieinander. Klick weiter oben oder unten am selben Rand.', a, b);
  const u: V3 = [ab[0] / L, ab[1] / L, ab[2] / L];
  const nm = [na[0] + nb[0], na[1] + nb[1], na[2] + nb[2]] as const;
  // Ebene durch a und b, die die mittlere Normale enthält; ihre Normale m steht quer zur Linie
  let m = cross(u, nm);
  const lm = len(m);
  if (lm < 1e-6) return leer('Hier kann ich keine Linie ziehen. Dreh das Modell, sodass du den Rand von vorn siehst.', a, b);
  m = [m[0] / lm, m[1] / lm, m[2] / lm];
  const nml = len(nm) || 1;
  const blick: V3 = [nm[0] / nml, nm[1] / nml, nm[2] / nml];
  const R = radius ?? Math.min(3, Math.max(0.8, 0.3 * L));

  // Kandidaten: Dreiecke in der Kapsel um die Strecke, die ungefähr in Blickrichtung zeigen
  const tb = fu.tb;
  const n = tb.dreiecke;
  const inKapsel = new Uint8Array(n);
  const kandidaten: number[] = [];
  const fl: number[] = [];
  const sSumme: number[] = [];
  for (let d = 0; d < n; d++) {
    const c = mitte(fu, d);
    const v = sub(c, a);
    const t = dot(v, u);
    if (t < -R || t > L + R) continue;
    const tt = Math.min(L, Math.max(0, t));
    const q = len([v[0] - u[0] * tt, v[1] - u[1] * tt, v[2] - u[2] * tt]);
    if (q > R) continue;
    if (fu.normalen[d * 3] * blick[0] + fu.normalen[d * 3 + 1] * blick[1] + fu.normalen[d * 3 + 2] * blick[2] < 0.1) continue;
    inKapsel[d] = 1;
    kandidaten.push(d);
    if (t < 0 || t > L) continue;
    const ar = flaeche(fu, d);
    const s = dot(v, m);
    const an = anteile(fu, d);
    for (let f = 0; f < an.length; f++) {
      if (!an[f]) continue;
      fl[f] = (fl[f] ?? 0) + an[f] * ar;
      sSumme[f] = (sSumme[f] ?? 0) + an[f] * ar * s;
    }
  }
  // Die zwei Farben mit der meisten Fläche
  const sortiert = fl.map((x, f) => [f, x ?? 0]).filter(([f]) => f > 0).sort((p, q) => q[1] - p[1]);
  if (sortiert.length < 2 || sortiert[1][1] < 0.05 * sortiert[0][1]) return leer('Zwischen den beiden Punkten finde ich keinen Farbrand.', a, b);
  const [f1, f2] = [sortiert[0][0], sortiert[1][0]];
  // Welche Farbe liegt auf der Minus-Seite der Ebene?
  const minus = sSumme[f1] / fl[f1] < sSumme[f2] / fl[f2] ? f1 : f2;
  const plus = minus === f1 ? f2 : f1;
  const hat = (d: number, f: number) => (anteile(fu, d)[f] ?? 0) > 1e-9;

  // Randdreiecke zwischen den beiden Farben, zusammenhängende Stücke davon
  const rand = new Int32Array(n).fill(-1);
  for (const d of kandidaten) {
    const e = einfarbig(fu, d);
    if (e === 0 ? hat(d, f1) && hat(d, f2) : e === f1 || e === f2) {
      if (e === 0) { rand[d] = 0; continue; }
      const andere = e === f1 ? f2 : f1;
      for (let s = 0; s < 3 && rand[d] < 0; s++) for (const [o] of fu.nachbarnUeber(d, s)) if (inKapsel[o] && hat(o, andere)) rand[d] = 0;
    }
  }
  let stueck = 0;
  for (const d of kandidaten) {
    if (rand[d] !== 0) continue;
    stueck++;
    const stapel = [d];
    rand[d] = stueck;
    while (stapel.length) {
      const x = stapel.pop()!;
      for (let s = 0; s < 3; s++) for (const [o] of fu.nachbarnUeber(x, s)) if (rand[o] === 0) { rand[o] = stueck; stapel.push(o); }
    }
  }
  // Die Stücke, die an den eingerasteten Punkten liegen
  const naechstes = (p: V3) => {
    let beste = -1, bestA = EINRASTEN;
    for (const d of kandidaten) {
      if (rand[d] <= 0) continue;
      const ab2 = len(sub(mitte(fu, d), p));
      if (ab2 < bestA) { bestA = ab2; beste = rand[d]; }
    }
    return beste;
  };
  const sa = naechstes(a), sb = naechstes(b);
  if (sa < 0 || sb < 0) return leer('Zwischen den beiden Punkten finde ich keinen Farbrand.', a, b);
  const gewaehlt = new Set([sa, sb]);

  // Vom gewählten Rand aus über gleichfarbige Dreiecke (in der Kapsel) suchen
  const drin = new Uint8Array(n);
  const stapel: number[] = [];
  for (const d of kandidaten) if (gewaehlt.has(rand[d])) { drin[d] = 1; stapel.push(d); }
  while (stapel.length) {
    const x = stapel.pop()!;
    const ex = einfarbig(fu, x);
    for (let s = 0; s < 3; s++)
      for (const [o] of fu.nachbarnUeber(x, s)) {
        if (drin[o] || !inKapsel[o]) continue;
        const eo = einfarbig(fu, o);
        if (eo === 0) continue; // fremde Randdreiecke (anderer Rand) bleiben
        if (eo !== f1 && eo !== f2) continue;
        if (ex !== 0 && ex !== eo) continue;
        if (ex === 0 && !hat(x, eo)) continue;
        drin[o] = 1;
        stapel.push(o);
      }
  }

  // Umfärben: auf der Minus-Seite wird aus „plus“ „minus“, auf der Plus-Seite umgekehrt.
  // Die Form hört an den Enden der Strecke und am Rand der Kapsel auf.
  const ausserhalb = (x: number, y: number, z: number) => {
    const v: V3 = [x - a[0], y - a[1], z - a[2]];
    const t = dot(v, u);
    const tt = Math.min(L, Math.max(0, t));
    const q = len([v[0] - u[0] * tt, v[1] - u[1] * tt, v[2] - u[2] * tt]);
    return Math.max(-t, t - L, q - R);
  };
  const seite = (x: number, y: number, z: number) => (x - a[0]) * m[0] + (y - a[1]) * m[1] + (z - a[2]) * m[2];
  const gMinus: Form = (x, y, z) => Math.max(seite(x, y, z), ausserhalb(x, y, z));
  const gPlus: Form = (x, y, z) => Math.max(-seite(x, y, z), ausserhalb(x, y, z));
  const pMinus = formPinsel(gMinus, minus, genau);
  const pPlus = formPinsel(gPlus, plus, genau);
  const aenderungen: { d: number; k: Knoten }[] = [];
  for (const d of kandidaten) {
    if (!drin[d]) continue;
    const [e0, e1, e2] = tb.ecken(d).map((v) => tb.punkt(v));
    const k0 = tb.knoten(d);
    let k = malenNurFarbe(k0, e0, e1, e2, pMinus, plus);
    k = malenNurFarbe(k, e0, e1, e2, pPlus, minus);
    if (k !== k0) aenderungen.push({ d, k });
  }
  return { aenderungen, farben: [minus, plus], a, b };
}
