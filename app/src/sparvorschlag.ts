// Teilen-Vorschlag mit Spülabfall: Welche Farbfläche lohnt es abzutrennen und für sich (auf einer
// eigenen Platte, in einer Farbe) zu drucken? Gezählt wird wie beim Optimieren: je Schicht
// (Farben − 1) Wechsel, dazu einer, wenn eine Schicht keine Farbe der vorigen hat. Eine Fläche ist
// zusammenhängend in einer Farbe (Dreiecke, die sich eine Ecke teilen, Hauptfarbe je Dreieck).

import type { TeilBemalung } from './bemalung.ts';

export interface Sparvorschlag {
  /** Teil (Nummer im Modell) und ein Dreieck der Fläche */
  teil: number;
  dreieck: number;
  farbe: number;
  /** Oberfläche der Fläche in mm² */
  flaeche: number;
  /** Höhe von..bis (mm) */
  unten: number;
  oben: number;
  /** Farbwechsel ohne die Fläche (das Stück selbst druckt in einer Farbe, also ohne Wechsel) */
  nachher: number;
  gespart: number;
}

export interface Sparbefund {
  wechsel: number;
  vorschlaege: Sparvorschlag[];
}

/** Spülabfall je Farbwechsel in Gramm (Annahme, von–bis) */
export const SPUEL_GRAMM: [number, number] = [0.2, 0.5];

function schichtVon(z: number, h0: number, h: number) {
  return z < h0 ? 0 : 1 + Math.floor((z - h0) / h);
}
function schichtMitte(k: number, h0: number, h: number) {
  return k === 0 ? h0 / 2 : h0 + (k - 0.5) * h;
}

/** Schichten, die ein Dreieck trifft (wie beim Zählen der Farbwechsel) */
function schichtenVon(lo: number, hi: number, h0: number, h: number, aus: number[]) {
  aus.length = 0;
  const k0 = schichtVon(lo, h0, h);
  const k1 = schichtVon(hi, h0, h);
  for (let k = k0; k <= k1; k++) {
    const m = schichtMitte(k, h0, h);
    if (m >= lo && m <= hi) aus.push(k);
  }
  if (!aus.length) aus.push(schichtVon((lo + hi) / 2, h0, h));
}

/** Wechsel aus „Schicht → Farbe → Zahl der Treffer“ (ohne die Treffer in `weg`) */
function wechselZaehlen(zahl: Map<number, Map<number, number>>, weg?: Map<number, number>, wegFarbe = 0): number {
  const nummern = [...zahl.keys()].sort((a, b) => a - b);
  let wechsel = 0;
  let vorher: number[] | null = null;
  let vorherNr = -2;
  for (const k of nummern) {
    const m = zahl.get(k)!;
    const farben: number[] = [];
    for (const [f, n] of m) {
      const rest = f === wegFarbe && weg ? n - (weg.get(k) ?? 0) : n;
      if (rest > 0) farben.push(f);
    }
    if (!farben.length) continue;
    wechsel += farben.length - 1;
    if (vorher && vorherNr === k - 1 && !farben.some((f) => vorher!.includes(f))) wechsel++;
    vorher = farben;
    vorherNr = k;
  }
  return wechsel;
}

/**
 * Sucht bis zu `hoechstens` Farbflächen, deren Abtrennen die meisten Farbwechsel spart. Nur Flächen,
 * die groß genug zum Abtrennen sind (mindestens `minFlaeche` mm² und 2 % der Oberfläche) und nicht
 * der größte Teil ihres Teils (der Rest bleibt dann ja stehen).
 */
export function sparvorschlaege(teile: TeilBemalung[], h0: number, h: number, hoechstens = 3, minFlaeche = 80): Sparbefund {
  const zahl = new Map<number, Map<number, number>>();
  const ks: number[] = [];
  interface Flaeche { tb: TeilBemalung; wurzel: number; farbe: number; flaeche: number; dreieck: number; groesstes: number; unten: number; oben: number }
  const kandidaten: { f: Flaeche; ds: Int32Array }[] = [];
  let gesamt = 0;
  const flaechenJeTeil: { tb: TeilBemalung; wurzel: Int32Array; flaechen: Map<number, Flaeche> }[] = [];
  for (const tb of teile) {
    const n = tb.dreiecke;
    const fil = tb.filament;
    const punkte = tb.teil.positionen.length / 3;
    // Ecke → Dreiecke (CSR)
    const zaehler = new Int32Array(punkte + 1);
    for (let d = 0; d < n; d++) for (const v of tb.ecken(d)) zaehler[v + 1]++;
    for (let i = 0; i < punkte; i++) zaehler[i + 1] += zaehler[i];
    const stern = new Int32Array(n * 3);
    const pos = zaehler.slice(0, punkte);
    for (let d = 0; d < n; d++) for (const v of tb.ecken(d)) stern[pos[v]++] = d;
    // Flächen gleicher Farbe (Union-Find)
    const wurzel = new Int32Array(n);
    for (let d = 0; d < n; d++) wurzel[d] = d;
    const finde = (x: number) => {
      while (wurzel[x] !== x) {
        wurzel[x] = wurzel[wurzel[x]];
        x = wurzel[x];
      }
      return x;
    };
    for (let v = 0; v < punkte; v++) {
      for (let i = zaehler[v]; i < zaehler[v + 1]; i++) {
        const a = stern[i];
        for (let j = zaehler[v]; j < i; j++) {
          const b = stern[j];
          if (fil[a] !== fil[b]) continue;
          const ra = finde(a);
          const rb = finde(b);
          if (ra !== rb) wurzel[ra] = rb;
          break;
        }
      }
    }
    const flaechen = new Map<number, Flaeche>();
    let teilFlaeche = 0;
    for (let d = 0; d < n; d++) {
      const [i0, i1, i2] = tb.ecken(d);
      const a = tb.punkt(i0), b = tb.punkt(i1), c = tb.punkt(i2);
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const fl = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      const lo = Math.min(a[2], b[2], c[2]);
      const hi = Math.max(a[2], b[2], c[2]);
      schichtenVon(lo, hi, h0, h, ks);
      for (const k of ks) {
        let m = zahl.get(k);
        if (!m) zahl.set(k, (m = new Map()));
        m.set(fil[d], (m.get(fil[d]) ?? 0) + 1);
      }
      const r = finde(d);
      let f = flaechen.get(r);
      if (!f) flaechen.set(r, (f = { tb, wurzel: r, farbe: fil[d], flaeche: 0, dreieck: d, groesstes: 0, unten: lo, oben: hi }));
      f.flaeche += fl;
      if (fl > f.groesstes) {
        f.groesstes = fl;
        f.dreieck = d;
      }
      f.unten = Math.min(f.unten, lo);
      f.oben = Math.max(f.oben, hi);
      teilFlaeche += fl;
    }
    gesamt += teilFlaeche;
    const groesste = Math.max(...[...flaechen.values()].map((f) => f.flaeche));
    for (const f of flaechen.values()) if (f.flaeche === groesste) f.flaeche = -f.flaeche; // der Rumpf bleibt
    flaechenJeTeil.push({ tb, wurzel, flaechen });
  }
  const wechsel = wechselZaehlen(zahl);
  if (wechsel === 0) return { wechsel, vorschlaege: [] };
  // Kandidaten: die größten Flächen (höchstens 12), groß genug zum Abtrennen
  const alle = flaechenJeTeil.flatMap((x) => [...x.flaechen.values()]).filter((f) => f.flaeche >= Math.max(minFlaeche, gesamt * 0.02));
  alle.sort((a, b) => b.flaeche - a.flaeche);
  for (const f of alle.slice(0, 12)) {
    const x = flaechenJeTeil.find((y) => y.tb === f.tb)!;
    const ds: number[] = [];
    const finde = (d: number) => {
      while (x.wurzel[d] !== d) d = x.wurzel[d];
      return d;
    };
    for (let d = 0; d < f.tb.dreiecke; d++) if (finde(d) === f.wurzel) ds.push(d);
    kandidaten.push({ f, ds: Int32Array.from(ds) });
  }
  const vorschlaege: Sparvorschlag[] = [];
  for (const { f, ds } of kandidaten) {
    const weg = new Map<number, number>();
    for (const d of ds) {
      const [i0, i1, i2] = f.tb.ecken(d);
      const z = [f.tb.punkt(i0)[2], f.tb.punkt(i1)[2], f.tb.punkt(i2)[2]];
      schichtenVon(Math.min(...z), Math.max(...z), h0, h, ks);
      for (const k of ks) weg.set(k, (weg.get(k) ?? 0) + 1);
    }
    const nachher = wechselZaehlen(zahl, weg, f.farbe);
    const gespart = wechsel - nachher;
    if (gespart >= Math.max(10, wechsel * 0.05)) {
      vorschlaege.push({ teil: f.tb.nr, dreieck: f.dreieck, farbe: f.farbe, flaeche: f.flaeche, unten: f.unten, oben: f.oben, nachher, gespart });
    }
  }
  vorschlaege.sort((a, b) => b.gespart - a.gespart);
  return { wechsel, vorschlaege: vorschlaege.slice(0, hoechstens) };
}
