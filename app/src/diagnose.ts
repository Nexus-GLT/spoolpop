/**
 * Was ist an einer angemalten Stelle kaputt, und wo liegt sie? (0.9.12)
 *
 *  - Lage: aus der Ausrichtung der Stelle (Seite, oben, unten, Schräge)
 *  - Art: aus dem Netz (Loch, Zacken, loser Krümel) und aus dem Vergleich mit der glatten Füllung:
 *    steht das Original davor, ist es eine Beule, liegt es dahinter, eine Delle; springt es hin und
 *    her, ist die Stelle rau
 *  - Güte einer Reparatur: glatter Übergang am Rand, keine Kreuzung, nicht mehr geändert als nötig
 *
 * Nur Rechnung (ohne Fenster), damit auch der Fehlerbericht und der Modell-Check sie nutzen können.
 */

import type { Formung } from './formen.ts';
import type { V3 } from './fuellung.ts';
import { PunktBaum } from './gegenstueck.ts';

// ------------------------------------------------------------ Lage

export type Stellenlage = 'seite' | 'oben' | 'unten' | 'schraeg';

export interface Lagebefund {
  lage: Stellenlage;
  /** Anteil der Fläche, der steil steht (0…1) */
  steil: number;
  /** Höhen-Anteil der mittleren Richtung: 1 = zeigt genau nach oben, 0 = zur Seite, −1 = nach unten */
  nz: number;
}

/** Bis hierhin (|nz|) gilt eine Fläche als steil: ab 60° gegen die Druckplatte */
const STEIL = 0.5;
/** Ab hier (|nz|) gilt sie als fast flach: bis etwa 37° gegen die Druckplatte */
const FLACH = 0.8;
/** „Überwiegend flach“ für den Hinweis bei Schichten → Reparieren: flacher als 45° */
const EHER_FLACH = 0.7;

/**
 * Lage der Dreiecke. Die Summe der gerichteten Flächen hängt nur vom Rand der Stelle ab, nicht von
 * Beulen und Dellen darin. Geht die Stelle ganz herum, hebt sie sich auf; dann zählt der Anteil
 * steiler Fläche.
 */
export function lageVon(f: Formung, dreiecke: ArrayLike<number>): Lagebefund {
  const s = [0, 0, 0];
  let flaeche = 0;
  let steil = 0;
  for (let i = 0; i < dreiecke.length; i++) {
    const d = dreiecke[i];
    const a = f.fa[d];
    flaeche += a;
    for (let k = 0; k < 3; k++) s[k] += f.fn[d * 3 + k] * a;
    if (Math.abs(f.fn[d * 3 + 2]) <= STEIL) steil += a;
  }
  const l = Math.hypot(s[0], s[1], s[2]);
  const anteil = flaeche > 0 ? steil / flaeche : 0;
  if (!(l > 0.3 * flaeche)) return { lage: anteil >= 0.5 ? 'seite' : 'schraeg', steil: anteil, nz: 0 };
  const nz = s[2] / l;
  const lage: Stellenlage = Math.abs(nz) <= STEIL ? 'seite' : nz >= FLACH ? 'oben' : nz <= -FLACH ? 'unten' : 'schraeg';
  return { lage, steil: anteil, nz };
}

/** Liegt die Stelle eher flach? Dann helfen Schichten nicht weiter. */
export const eherFlach = (l: Lagebefund): boolean => Math.abs(l.nz) > EHER_FLACH || (l.nz === 0 && l.steil < 0.5);

// ------------------------------------------------------------ Löcher, Krümel

/**
 * Ränder von Löchern, die die Dreiecke berühren: je Loch seine Punkte der Reihe nach. Verzweigte
 * oder nicht geschlossene Ränder fallen weg. `maxPunkte` begrenzt die Suche.
 */
export function lochRaender(f: Formung, dreiecke: ArrayLike<number>, maxPunkte = 20000): number[][] {
  const { idx, stern } = f;
  /** Offene Kanten, die von v ausgehen (kein Dreieck auf der anderen Seite): ihre Endpunkte */
  const weiter = (v: number): number[] => {
    const aus: number[] = [];
    for (const t of stern[v]) {
      for (let k = 0; k < 3; k++) {
        if (idx[t * 3 + k] !== v) continue;
        const w = idx[t * 3 + ((k + 1) % 3)];
        let zu = false;
        for (const u of stern[v]) {
          if (u === t) continue;
          const o = u * 3;
          if (idx[o] === w || idx[o + 1] === w || idx[o + 2] === w) {
            zu = true;
            break;
          }
        }
        if (!zu) aus.push(w);
      }
    }
    return aus;
  };
  const gesehen = new Set<number>();
  const loecher: number[][] = [];
  for (let i = 0; i < dreiecke.length; i++) {
    for (let k = 0; k < 3; k++) {
      const v0 = idx[dreiecke[i] * 3 + k];
      if (gesehen.has(v0)) continue;
      gesehen.add(v0);
      const erste = weiter(v0);
      if (erste.length !== 1) continue;
      const kette = [v0];
      let v = erste[0];
      while (v !== v0 && !gesehen.has(v) && kette.length < maxPunkte) {
        gesehen.add(v);
        kette.push(v);
        const w = weiter(v);
        if (w.length !== 1) break;
        v = w[0];
      }
      if (v === v0 && kette.length >= 3) loecher.push(kette);
    }
  }
  return loecher;
}

/** Größe einer Punktmenge (Diagonale ihres Kastens) */
export function weiteVon(f: Formung, punkte: Iterable<number>): number {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const v of punkte)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], f.pos[v * 3 + k]);
      hi[k] = Math.max(hi[k], f.pos[v * 3 + k]);
    }
  return lo[0] <= hi[0] ? Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) : 0;
}

/** Ein loses Stück gilt als Krümel bis zu diesem Anteil der ganzen Oberfläche … */
const KRUEMEL_ANTEIL = 0.03;
/** … und bis zu so vielen Dreiecken (so weit wird höchstens gesucht) */
const KRUEMEL_DREIECKE = 20000;

/** Lose Krümel, die die Dreiecke berühren: je Krümel alle seine Dreiecke */
export function kruemelBei(f: Formung, dreiecke: ArrayLike<number>): number[][] {
  let gesamt = 0;
  for (let d = 0; d < f.nD; d++) gesamt += f.fa[d];
  // 0 = noch nicht gesehen, 1 = in einem Krümel (oder gerade in Arbeit), 2 = gehört zu einem großen Stück
  const stand = new Uint8Array(f.nD);
  const aus: number[][] = [];
  for (let i = 0; i < dreiecke.length; i++) {
    if (stand[dreiecke[i]]) continue;
    const stueck = [dreiecke[i]];
    stand[dreiecke[i]] = 1;
    let flaeche = 0;
    let gross = false;
    for (let j = 0; j < stueck.length && !gross; j++) {
      const t = stueck[j];
      flaeche += f.fa[t];
      if (flaeche > KRUEMEL_ANTEIL * gesamt || stueck.length > KRUEMEL_DREIECKE) gross = true;
      for (let k = 0; k < 3 && !gross; k++)
        for (const u of f.stern[f.idx[t * 3 + k]]) {
          if (stand[u] === 2) gross = true;
          else if (!stand[u]) {
            stand[u] = 1;
            stueck.push(u);
          }
        }
    }
    if (gross) for (const t of stueck) stand[t] = 2;
    else aus.push(stueck);
  }
  return aus;
}

// ------------------------------------------------------------ Das Original merken

/** Die Stelle, wie sie war, bevor etwas repariert wird */
export interface Vorher {
  /** Punkte der Stelle: Lage, Fläche rundum (mm²), Nachbarn als mittlerer Abstand */
  punkte: Float64Array;
  flaeche: Float64Array;
  /** Punkte, die Zacken sind (1) */
  zacken: Uint8Array;
  /** mittlere Kantenlänge */
  kante: number;
  /** mittlerer Knick zwischen benachbarten Dreiecken (Grad, nach Kantenlänge gewichtet) */
  knick: number;
  /** Fläche der Stelle (mm²) */
  gesamt: number;
  /** Dreiecke der Stelle: Punktnummern und Ecken (9 Zahlen), für Kreuzungen und Abstände */
  nummern: Int32Array;
  ecken: Float64Array;
}

/** Original merken. `ohne`: Dreiecke, die nicht zählen (lose Krümel) */
export function vorherMerken(f: Formung, dreiecke: readonly number[], zacken: readonly number[], ohne: ReadonlySet<number>): Vorher {
  const liste = ohne.size ? dreiecke.filter((d) => !ohne.has(d)) : dreiecke;
  const { idx, pos, fa } = f;
  const stelle = new Map<number, number>();
  const p: number[] = [];
  const a: number[] = [];
  const nummern = new Int32Array(liste.length * 3);
  const ecken = new Float64Array(liste.length * 9);
  let gesamt = 0;
  let kante = 0;
  let knick = 0;
  let knickLaenge = 0;
  const { fn, stern } = f;
  const zackenmenge = new Set(zacken);
  liste.forEach((d, i) => {
    gesamt += fa[d];
    for (let k = 0; k < 3; k++) {
      const v = idx[d * 3 + k];
      const w = idx[d * 3 + ((k + 1) % 3)];
      kante += Math.hypot(pos[v * 3] - pos[w * 3], pos[v * 3 + 1] - pos[w * 3 + 1], pos[v * 3 + 2] - pos[w * 3 + 2]);
      if (!zackenmenge.has(v) && !zackenmenge.has(w))
        for (const u of stern[v]) {
          const o = u * 3;
          if (u <= d || !f.maske[u] || (idx[o] !== w && idx[o + 1] !== w && idx[o + 2] !== w)) continue;
          const l = Math.hypot(pos[v * 3] - pos[w * 3], pos[v * 3 + 1] - pos[w * 3 + 1], pos[v * 3 + 2] - pos[w * 3 + 2]);
          knick += Math.acos(Math.max(-1, Math.min(1, fn[d * 3] * fn[o] + fn[d * 3 + 1] * fn[o + 1] + fn[d * 3 + 2] * fn[o + 2]))) * l;
          knickLaenge += l;
          break;
        }
      nummern[i * 3 + k] = v;
      for (let c = 0; c < 3; c++) ecken[i * 9 + k * 3 + c] = pos[v * 3 + c];
      let s = stelle.get(v);
      if (s === undefined) {
        s = a.length;
        stelle.set(v, s);
        p.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
        a.push(0);
      }
      a[s] += fa[d] / 3;
    }
  });
  const z = new Uint8Array(a.length);
  for (const v of zacken) {
    const s = stelle.get(v);
    if (s !== undefined) z[s] = 1;
  }
  return { punkte: Float64Array.from(p), flaeche: Float64Array.from(a), zacken: z, kante: liste.length ? kante / (liste.length * 3) : 0, knick: knickLaenge > 0 ? (knick / knickLaenge) * (180 / Math.PI) : 0, gesamt, nummern, ecken };
}

// ------------------------------------------------------------ Abstand zu einer Fläche

/** Fläche, zu der sich Abstände messen lassen (+ = außen davor) */
export interface Messflaeche {
  abstand(p: V3): number;
}

/** Dreiecke (9 Zahlen je Dreieck) als Fläche, zu der sich Abstände messen lassen */
export class Flaeche {
  private baum: PunktBaum;

  constructor(ecken: Float64Array) {
    const n = ecken.length / 9;
    const c = new Float64Array(n * 3);
    const nor = new Float64Array(n * 3);
    for (let t = 0; t < n; t++) {
      const o = t * 9;
      const ux = ecken[o + 3] - ecken[o],
        uy = ecken[o + 4] - ecken[o + 1],
        uz = ecken[o + 5] - ecken[o + 2];
      const vx = ecken[o + 6] - ecken[o],
        vy = ecken[o + 7] - ecken[o + 1],
        vz = ecken[o + 8] - ecken[o + 2];
      const x = uy * vz - uz * vy,
        y = uz * vx - ux * vz,
        z = ux * vy - uy * vx;
      const l = Math.hypot(x, y, z) || 1;
      nor[t * 3] = x / l;
      nor[t * 3 + 1] = y / l;
      nor[t * 3 + 2] = z / l;
      for (let k = 0; k < 3; k++) c[t * 3 + k] = (ecken[o + k] + ecken[o + 3 + k] + ecken[o + 6 + k]) / 3;
    }
    this.baum = new PunktBaum(c, nor);
  }

  /** Abstand mit Vorzeichen (+ = außen davor), gemessen zur Ebene des nächsten Dreiecks */
  abstand(p: V3): number {
    const i = this.baum.naechster(p);
    if (i < 0) return 0;
    const b = this.baum;
    return (p[0] - b.p[i * 3]) * b.n[i * 3] + (p[1] - b.p[i * 3 + 1]) * b.n[i * 3 + 1] + (p[2] - b.p[i * 3 + 2]) * b.n[i * 3 + 2];
  }
}

/** Ecken von Dreiecken (9 Zahlen je Dreieck) */
export function eckenVon(f: Formung, dreiecke: readonly number[]): Float64Array {
  const aus = new Float64Array(dreiecke.length * 9);
  dreiecke.forEach((d, i) => {
    for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) aus[i * 9 + k * 3 + c] = f.pos[f.idx[d * 3 + k] * 3 + c];
  });
  return aus;
}

// ------------------------------------------------------------ Art des Fehlers

export type Fehlerart = 'beule' | 'delle' | 'uneben' | 'rau' | 'zacken' | 'stachel' | 'loch' | 'kruemel' | 'duenn' | 'lose' | 'heil';

export interface Befund extends Lagebefund {
  art: Fehlerart;
  /** Wie weit die Stelle höchstens absteht (mm, ohne die äußersten Ausreißer) */
  hoehe: number;
  /** Zahl der Zacken, Löcher oder Krümel */
  zahl: number;
}

/** Ab diesem Anteil springender Höhen gilt eine Stelle als rau */
const RAU_ANTEIL = 0.6;
/** … oder ab diesem mittleren Knick zwischen benachbarten Dreiecken (Grad), auch wenn der Rand der Stelle selbst rau ist */
const RAU_KNICK = 20;
/** So viel höher als breit (Mittel um die Spitze) ist ein Stachel */
const STACHEL = 4;

/** Wert, unter dem `anteil` der Fläche liegt */
function quantil(werte: Float64Array, gewicht: Float64Array, anteil: number): number {
  const reihe = Array.from(werte, (_, i) => i).sort((a, b) => werte[a] - werte[b]);
  let summe = 0;
  for (let i = 0; i < gewicht.length; i++) summe += gewicht[i];
  let s = 0;
  for (const i of reihe) {
    s += gewicht[i];
    if (s >= anteil * summe) return werte[i];
  }
  return reihe.length ? werte[reihe[reihe.length - 1]] : 0;
}

/**
 * Art des Fehlers. `glatt` ist die Fläche, wie sie ohne den Fehler weiterliefe (Bezugsfläche, sonst glatte Füllung);
 * null, wenn sich dort nichts füllen ließ.
 */
export function artErkennen(v: Vorher, glatt: Messflaeche | null, loecher: number, kruemel: number): { art: Fehlerart; hoehe: number; zahl: number } {
  const zacken = v.zacken.reduce((a, b) => a + b, 0);
  if (loecher) return { art: 'loch', hoehe: 0, zahl: loecher };
  if (kruemel && !v.flaeche.length) return { art: 'kruemel', hoehe: 0, zahl: kruemel };
  if (!glatt) return zacken ? { art: 'zacken', hoehe: 0, zahl: zacken } : kruemel ? { art: 'kruemel', hoehe: 0, zahl: kruemel } : { art: v.knick > RAU_KNICK ? 'rau' : 'uneben', hoehe: 0, zahl: 0 };
  const n = v.flaeche.length;
  const s = new Float64Array(n);
  const betrag = new Float64Array(n);
  const ruhig = new Float64Array(n);
  const P = (i: number): V3 => [v.punkte[i * 3], v.punkte[i * 3 + 1], v.punkte[i * 3 + 2]];
  let max = 0;
  let spitze = -1;
  for (let i = 0; i < n; i++) {
    s[i] = glatt.abstand(P(i));
    betrag[i] = Math.abs(s[i]);
    ruhig[i] = v.zacken[i] ? 0 : betrag[i];
    if (betrag[i] > max) {
      max = betrag[i];
      spitze = i;
    }
  }
  const weite = Math.sqrt(v.gesamt);
  const klein = Math.max(0.03, 0.004 * weite);
  const ohneZacken = ruhig.reduce((a, b) => Math.max(a, b), 0);
  if (zacken && (ohneZacken < 0.3 * max || ohneZacken < klein)) return { art: 'zacken', hoehe: max, zahl: zacken };
  const hoehe = quantil(betrag, v.flaeche, 0.98);
  if (kruemel && hoehe < klein) return { art: 'kruemel', hoehe: 0, zahl: kruemel };
  // Stachel: ragt weit heraus und ist dabei schmal
  if (spitze >= 0 && s[spitze] > 0 && max > 1) {
    const fuss = (i: number): V3 => {
      const b = i * 3;
      return [v.punkte[b], v.punkte[b + 1], v.punkte[b + 2]];
    };
    const p0 = fuss(spitze);
    // Breite quer zur Spitze: Abstand der oberen Hälfte von der Linie Spitze → Fläche
    const unten = glattFuss(glatt, p0, s[spitze]);
    const l = Math.hypot(p0[0] - unten[0], p0[1] - unten[1], p0[2] - unten[2]) || 1;
    const r: V3 = [(p0[0] - unten[0]) / l, (p0[1] - unten[1]) / l, (p0[2] - unten[2]) / l];
    let q = 0;
    let g = 0;
    for (let i = 0; i < n; i++) {
      if (s[i] < 0.5 * max) continue;
      const p = fuss(i);
      const d = [p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]];
      const t = d[0] * r[0] + d[1] * r[1] + d[2] * r[2];
      q += (d[0] * d[0] + d[1] * d[1] + d[2] * d[2] - t * t) * v.flaeche[i];
      g += v.flaeche[i];
    }
    if (g > 0 && max > STACHEL * Math.sqrt(Math.max(0, q / g))) return { art: 'stachel', hoehe: max, zahl: 1 };
  }
  if (hoehe < klein) return { art: 'heil', hoehe, zahl: 0 };
  // Rau: was von den Höhen übrig bleibt, wenn man sie über kleine Würfel mittelt
  const zelle = Math.max(weite / 8, 2.5 * v.kante);
  const mittel = new Map<string, [number, number]>();
  const schluessel = (i: number) => `${Math.floor(v.punkte[i * 3] / zelle)},${Math.floor(v.punkte[i * 3 + 1] / zelle)},${Math.floor(v.punkte[i * 3 + 2] / zelle)}`;
  for (let i = 0; i < n; i++) {
    const k = schluessel(i);
    const m = mittel.get(k) ?? [0, 0];
    m[0] += s[i] * v.flaeche[i];
    m[1] += v.flaeche[i];
    mittel.set(k, m);
  }
  let springt = 0;
  let alles = 0;
  let mitVorzeichen = 0;
  let ohneVorzeichen = 0;
  for (let i = 0; i < n; i++) {
    const a = v.flaeche[i];
    const m = mittel.get(schluessel(i))!;
    springt += (s[i] - (m[1] > 0 ? m[0] / m[1] : 0)) ** 2 * a;
    alles += s[i] * s[i] * a;
    mitVorzeichen += s[i] * a;
    ohneVorzeichen += betrag[i] * a;
  }
  if (v.knick > RAU_KNICK || (alles > 0 && Math.sqrt(springt / alles) > RAU_ANTEIL)) return { art: 'rau', hoehe, zahl: 0 };
  const seite = ohneVorzeichen > 0 ? mitVorzeichen / ohneVorzeichen : 0;
  return { art: seite > 0.35 ? 'beule' : seite < -0.35 ? 'delle' : 'uneben', hoehe, zahl: 0 };
}

/** Fußpunkt auf der Ebene des nächsten Dreiecks */
function glattFuss(glatt: Messflaeche, p: V3, s: number): V3 {
  // Richtung aus kleinen Schritten: wohin der Abstand am schnellsten wächst
  const e = 1e-3;
  const g = [0, 1, 2].map((k) => {
    const q: V3 = [p[0], p[1], p[2]];
    q[k] += e;
    return (glatt.abstand(q) - s) / e;
  });
  const l = Math.hypot(g[0], g[1], g[2]) || 1;
  return [p[0] - (g[0] / l) * s, p[1] - (g[1] / l) * s, p[2] - (g[2] / l) * s];
}

const ART_TEXT: Record<Fehlerart, string> = {
  beule: 'Beule',
  delle: 'Delle',
  uneben: 'unebene Stelle',
  rau: 'raue Stelle',
  zacken: 'Zacken',
  stachel: 'Stachel',
  loch: 'Loch',
  kruemel: 'loser Krümel',
  duenn: 'dünne Wand',
  lose: 'loses Stück in der Luft',
  heil: 'fast heile Stelle',
};
const LAGE_TEXT: Record<Stellenlage, string> = {
  seite: 'an der Seite',
  oben: 'oben auf der Form',
  unten: 'unten an der Form',
  schraeg: 'an einer Schräge',
};

/** Zeile über den Vorschlägen, z. B. „Erkannt: Delle oben auf der Form“ */
export function befundSatz(b: Befund): string {
  const mehrere: Partial<Record<Fehlerart, string>> = { loch: 'Löcher', zacken: 'Zacken', kruemel: 'lose Krümel' };
  const was = b.zahl > 1 && mehrere[b.art] ? `${b.zahl} ${mehrere[b.art]}` : ART_TEXT[b.art];
  if (b.art === 'lose') return `Erkannt: ${was}`;
  return `Erkannt: ${was} ${LAGE_TEXT[b.lage]}`;
}

// ------------------------------------------------------------ Güte einer Reparatur

/** Liegen alle Ecken von Dreieck s (in `t`) echt auf derselben Seite der Ebene von Dreieck o (in `w`)? */
function einerSeite(t: Float64Array, s: number, w: Float64Array, o: number): boolean {
  const b = o * 9;
  const e1x = w[b + 3] - w[b],
    e1y = w[b + 4] - w[b + 1],
    e1z = w[b + 5] - w[b + 2];
  const e2x = w[b + 6] - w[b],
    e2y = w[b + 7] - w[b + 1],
    e2z = w[b + 8] - w[b + 2];
  const nx = e1y * e2z - e1z * e2y,
    ny = e1z * e2x - e1x * e2z,
    nz = e1x * e2y - e1y * e2x;
  const nl = Math.hypot(nx, ny, nz);
  if (!(nl > 0)) return false;
  // Abstand mit etwas Luft: knapp neben der Ebene entscheiden weiter die genauen Strecken-Tests
  const luft = 1e-9 * Math.sqrt(nl);
  let oben = 0,
    unten = 0;
  for (let e = 0; e < 3; e++) {
    const i = s * 9 + e * 3;
    const d = ((t[i] - w[b]) * nx + (t[i + 1] - w[b + 1]) * ny + (t[i + 2] - w[b + 2]) * nz) / nl;
    if (d > luft) oben++;
    else if (d < -luft) unten++;
    else return false;
  }
  return oben === 3 || unten === 3;
}

/** Schneidet die Strecke p–q das Dreieck (a, b, c)? Echte Schnitte, kein bloßes Berühren. */
function strecktDurch(t: Float64Array, s: number, e: number, w: Float64Array, o: number): boolean {
  const i = s * 9 + e * 3;
  const j = s * 9 + ((e + 1) % 3) * 3;
  const b = o * 9;
  const px = t[i],
    py = t[i + 1],
    pz = t[i + 2];
  const dx = t[j] - px,
    dy = t[j + 1] - py,
    dz = t[j + 2] - pz;
  const e1x = w[b + 3] - w[b],
    e1y = w[b + 4] - w[b + 1],
    e1z = w[b + 5] - w[b + 2];
  const e2x = w[b + 6] - w[b],
    e2y = w[b + 7] - w[b + 1],
    e2z = w[b + 8] - w[b + 2];
  const hx = dy * e2z - dz * e2y,
    hy = dz * e2x - dx * e2z,
    hz = dx * e2y - dy * e2x;
  const det = e1x * hx + e1y * hy + e1z * hz;
  const mass = Math.hypot(dx, dy, dz) * Math.hypot(e1x, e1y, e1z) * Math.hypot(e2x, e2y, e2z);
  if (Math.abs(det) < 1e-6 * mass || mass === 0) return false;
  const inv = 1 / det;
  const sx = px - w[b],
    sy = py - w[b + 1],
    sz = pz - w[b + 2];
  const u = (sx * hx + sy * hy + sz * hz) * inv;
  const E = 1e-4;
  if (u < E || u > 1 - E) return false;
  const qx = sy * e1z - sz * e1y,
    qy = sz * e1x - sx * e1z,
    qz = sx * e1y - sy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < E || u + v > 1 - E) return false;
  const r = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return r > E && r < 1 - E;
}

/** Dreiecke mit Punktnummern (Nachbarn mit gemeinsamem Punkt zählen nicht als Kreuzung) */
export interface Dreiecke {
  nummern: Int32Array;
  ecken: Float64Array;
}

/**
 * Wie viele Dreieckspaare sich durchdringen: die Stelle mit sich selbst und mit `umgebung`.
 * `treffer` sammelt die Nummern (in `stelle`) der beteiligten Dreiecke der Stelle.
 * Hört bei `hoechstens` auf.
 */
export function kreuzungen(stelle: Dreiecke, umgebung: Dreiecke, hoechstens = 200, treffer?: Set<number>): number {
  const a = stelle.ecken;
  const n = a.length / 9;
  if (!n) return 0;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let kante = 0;
  for (let t = 0; t < n; t++) {
    for (let e = 0; e < 9; e++) {
      const k = e % 3;
      lo[k] = Math.min(lo[k], a[t * 9 + e]);
      hi[k] = Math.max(hi[k], a[t * 9 + e]);
    }
    kante += Math.hypot(a[t * 9 + 3] - a[t * 9], a[t * 9 + 4] - a[t * 9 + 1], a[t * 9 + 5] - a[t * 9 + 2]);
  }
  const gross = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-6);
  const z = Math.max((1.5 * kante) / n, gross / 200, 1e-6);
  const dim = [0, 1, 2].map((k) => Math.floor((hi[k] - lo[k]) / z) + 1);
  const bereich = new Int32Array(6);
  /** Zellen des Dreiecks; false = liegt ganz außerhalb */
  const zellenVon = (w: Float64Array, t: number): boolean => {
    for (let k = 0; k < 3; k++) {
      const x = w[t * 9 + k],
        y = w[t * 9 + 3 + k],
        q = w[t * 9 + 6 + k];
      const mn = Math.min(x, y, q);
      const mx = Math.max(x, y, q);
      if (mx < lo[k] || mn > hi[k]) return false;
      bereich[k * 2] = Math.max(0, Math.floor((mn - lo[k]) / z));
      bereich[k * 2 + 1] = Math.min(dim[k] - 1, Math.floor((mx - lo[k]) / z));
    }
    return true;
  };
  const zellen = new Map<number, number[]>();
  for (let t = 0; t < n; t++) {
    zellenVon(a, t);
    for (let i = bereich[0]; i <= bereich[1]; i++)
      for (let j = bereich[2]; j <= bereich[3]; j++)
        for (let k = bereich[4]; k <= bereich[5]; k++) {
          const s = (i * dim[1] + j) * dim[2] + k;
          const l = zellen.get(s);
          if (l) l.push(t);
          else zellen.set(s, [t]);
        }
  }
  let zahl = 0;
  const marke = new Int32Array(n).fill(-1);
  const pruefen = (w: Dreiecke, selbst: boolean) => {
    const b = w.ecken;
    marke.fill(-1);
    for (let t = 0; t < b.length / 9 && zahl < hoechstens; t++) {
      if (!zellenVon(b, t)) continue;
      const [x0, x1, y0, y1, z0, z1] = bereich;
      const n0 = w.nummern[t * 3],
        n1 = w.nummern[t * 3 + 1],
        n2 = w.nummern[t * 3 + 2];
      for (let i = x0; i <= x1; i++)
        for (let j = y0; j <= y1; j++)
          for (let k = z0; k <= z1; k++) {
            const l = zellen.get((i * dim[1] + j) * dim[2] + k);
            if (!l) continue;
            for (const s of l) {
              if (marke[s] === t || (selbst && s <= t)) continue;
              marke[s] = t;
              let gemeinsam = false;
              for (let e = 0; e < 3; e++) {
                const v = stelle.nummern[s * 3 + e];
                if (v === n0 || v === n1 || v === n2) gemeinsam = true;
              }
              if (gemeinsam) continue;
              let nah = true;
              for (let c = 0; c < 3 && nah; c++) {
                if (Math.min(a[s * 9 + c], a[s * 9 + 3 + c], a[s * 9 + 6 + c]) > Math.max(b[t * 9 + c], b[t * 9 + 3 + c], b[t * 9 + 6 + c])) nah = false;
                else if (Math.max(a[s * 9 + c], a[s * 9 + 3 + c], a[s * 9 + 6 + c]) < Math.min(b[t * 9 + c], b[t * 9 + 3 + c], b[t * 9 + 6 + c])) nah = false;
              }
              if (!nah) continue;
              // Liegt s ganz auf einer Seite der Ebene von t, trifft es t nicht (und umgekehrt): spart die Strecken-Tests
              if (einerSeite(a, s, b, t)) continue;
              for (let e = 0; e < 3; e++)
                if (strecktDurch(a, s, e, b, t) || strecktDurch(b, t, e, a, s)) {
                  zahl++;
                  treffer?.add(s);
                  if (selbst) treffer?.add(t);
                  break;
                }
            }
          }
    }
  };
  pruefen(stelle, true);
  if (zahl < hoechstens) pruefen(umgebung, false);
  return zahl;
}

/** Dreiecke aus dem Netz mit Nummern und Ecken */
export function dreieckeVon(f: Formung, liste: readonly number[]): Dreiecke {
  const nummern = new Int32Array(liste.length * 3);
  liste.forEach((d, i) => {
    for (let k = 0; k < 3; k++) nummern[i * 3 + k] = f.idx[d * 3 + k];
  });
  return { nummern, ecken: eckenVon(f, liste) };
}

/** Dreiecke außerhalb des Bereichs, die den Kasten um den Bereich berühren */
export function umgebungVon(f: Formung, dreiecke: readonly number[], zugabe = 0.5): number[] {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const d of dreiecke)
    for (let e = 0; e < 3; e++)
      for (let k = 0; k < 3; k++) {
        const x = f.pos[f.idx[d * 3 + e] * 3 + k];
        if (x < lo[k]) lo[k] = x;
        if (x > hi[k]) hi[k] = x;
      }
  const aus: number[] = [];
  const { idx, pos } = f;
  for (let d = 0; d < f.nD; d++) {
    if (f.maske[d]) continue;
    const a = idx[d * 3] * 3,
      b = idx[d * 3 + 1] * 3,
      c = idx[d * 3 + 2] * 3;
    let nah = true;
    for (let k = 0; k < 3 && nah; k++)
      if (Math.max(pos[a + k], pos[b + k], pos[c + k]) < lo[k] - zugabe || Math.min(pos[a + k], pos[b + k], pos[c + k]) > hi[k] + zugabe) nah = false;
    if (nah) aus.push(d);
  }
  return aus;
}

/** Ab diesem Winkel zwischen zwei Nachbarn (Kosinus, 30°) ist eine Kante geknickt */
const GEKNICKT = Math.cos(Math.PI / 6);

/** Länge (mm) aller geknickten Kanten zwischen diesen Dreiecken: springt sie hoch, liegt die Fläche in Falten */
export function knickLaenge({ nummern, ecken }: Dreiecke): number {
  const n = nummern.length / 3;
  const normalen: V3[] = [];
  const kanten = new Map<string, number>();
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const [u, v] = [3, 6].map((q) => [0, 1, 2].map((k) => ecken[o + q + k] - ecken[o + k]));
    const x: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(x[0], x[1], x[2]) || 1;
    normalen.push([x[0] / l, x[1] / l, x[2] / l]);
    for (let k = 0; k < 3; k++) kanten.set(`${nummern[t * 3 + k]}>${nummern[t * 3 + ((k + 1) % 3)]}`, t);
  }
  let summe = 0;
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++) {
      const l = (k + 1) % 3;
      const u = kanten.get(`${nummern[t * 3 + l]}>${nummern[t * 3 + k]}`);
      if (u === undefined || u < t) continue;
      const [a, b] = [normalen[t], normalen[u]];
      if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] >= GEKNICKT) continue;
      const [p, q] = [t * 9 + k * 3, t * 9 + l * 3];
      summe += Math.hypot(ecken[p] - ecken[q], ecken[p + 1] - ecken[q + 1], ecken[p + 2] - ecken[q + 2]);
    }
  return summe;
}

export interface Guete {
  /** mittlerer Knick am Rand der Stelle (Grad) */
  knick: number;
  /** Anteil der Kanten in der Stelle, an denen die Fläche zurückklappt (0…1) */
  falten: number;
  /** mittlerer Abstand zum Original (mm) */
  aenderung: number;
}

/** Rand, Falten und Änderung der Stelle, wie sie gerade im Netz steht */
export function gueteVon(f: Formung, dreiecke: readonly number[], original: Flaeche | null): Guete {
  const { idx, pos, fn, maske, stern } = f;
  let knick = 0;
  let laenge = 0;
  let falten = 0;
  let kanten = 0;
  for (const t of dreiecke)
    for (let k = 0; k < 3; k++) {
      const a = idx[t * 3 + k];
      const b = idx[t * 3 + ((k + 1) % 3)];
      for (const u of stern[a]) {
        if (u === t) continue;
        const o = u * 3;
        if (idx[o] !== b && idx[o + 1] !== b && idx[o + 2] !== b) continue;
        const c = fn[t * 3] * fn[o] + fn[t * 3 + 1] * fn[o + 1] + fn[t * 3 + 2] * fn[o + 2];
        if (maske[u]) {
          if (u < t) continue;
          kanten++;
          if (c < -0.3) falten++;
        } else {
          const l = Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
          knick += Math.acos(Math.max(-1, Math.min(1, c))) * l;
          laenge += l;
        }
        break;
      }
    }
  let aenderung = 0;
  if (original && dreiecke.length) {
    // Höchstens 3000 Dreiecke messen, das reicht für den Mittelwert
    const schritt = Math.max(1, Math.floor(dreiecke.length / 3000));
    let a = 0;
    for (let i = 0; i < dreiecke.length; i += schritt) {
      const d = dreiecke[i];
      const c: V3 = [0, 0, 0];
      for (let e = 0; e < 3; e++) for (let k = 0; k < 3; k++) c[k] += pos[idx[d * 3 + e] * 3 + k] / 3;
      aenderung += Math.abs(original.abstand(c)) * f.fa[d];
      a += f.fa[d];
    }
    aenderung = a > 0 ? aenderung / a : 0;
  }
  return { knick: laenge > 0 ? (knick / laenge) * (180 / Math.PI) : 0, falten: kanten ? falten / kanten : 0, aenderung };
}
