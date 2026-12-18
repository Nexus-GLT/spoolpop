// Mini-Inseln: Farbflächen, die zu klein oder zu dünn zum Drucken sind
// (Krümel vom Malen, hauchdünne Streifen zwischen zwei Strichen).
//
// Jede zusammenhängende Fläche gleicher Farbe wird vermessen: Fläche, Umfang und
// daraus eine mittlere Breite (2 · Fläche / Umfang; bei einem Streifen ist das seine
// Breite). Klein ist, was unter den Grenzen liegt und an eine andere Farbe grenzt.

import { blaetterSetzen, blatt, type Knoten } from './baum.ts';
import type { TeilBemalung } from './bemalung.ts';
import { S, type Bereich, type Fueller, type Wurzel } from './fuellen.ts';

export interface Insel {
  bereich: Bereich;
  /** mm² */
  flaeche: number;
  /** mm */
  umfang: number;
  /** mittlere Breite in mm */
  breite: number;
  /** Filament, an das die Fläche am längsten grenzt (0 = keins) */
  nachbar: number;
  /** Schwerpunkt in Teil-Koordinaten */
  mitte: [number, number, number];
}

export interface Grenzen {
  /** kleiner als das ist ein Krümel (mm²) */
  flaeche: number;
  /** schmaler als das ist ein hauchdünner Streifen (mm) */
  breite: number;
}

/** Grenzen passend zur Schichthöhe: Krümel unter 0,25 mm², Streifen unter ¼ Schicht */
export function grenzenFuer(schichthoehe: number): Grenzen {
  return { flaeche: 0.25, breite: Math.max(0.02, schichthoehe / 4) };
}

type Punkt = [number, number, number];

function abstand(a: Punkt, b: Punkt) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function dreiecksflaeche(a: Punkt, b: Punkt, c: Punkt) {
  const ux = b[0] - a[0],
    uy = b[1] - a[1],
    uz = b[2] - a[2];
  const vx = c[0] - a[0],
    vy = c[1] - a[1],
    vz = c[2] - a[2];
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
}

function ueberlappung(lo1: number, hi1: number, lo2: number, hi2: number) {
  return Math.max(0, Math.min(hi1, hi2) - Math.max(lo1, lo2));
}

/** Alle Farbflächen eines Teils, vermessen. `nur` filtert, welche behalten werden. */
export function flaechenVermessen(fu: Fueller, nur: (i: Omit<Insel, 'bereich'>) => boolean): Insel[] {
  const v = vermesser(fu, nur);
  for (let d = 0; d < v.n; d++) v.schritt(d);
  return v.ergebnis;
}

/** Wie flaechenVermessen, lässt aber zwischendurch die Oberfläche arbeiten (große Modelle). `takt` bekommt den Anteil 0 bis 1. */
export async function flaechenVermessenNachUndNach(
  fu: Fueller,
  nur: (i: Omit<Insel, 'bereich'>) => boolean,
  takt: (anteil: number) => void | Promise<void>,
): Promise<Insel[]> {
  const v = vermesser(fu, nur);
  for (let d = 0; d < v.n; d++) {
    if ((d & 8191) === 0) await takt(d / v.n);
    v.schritt(d);
  }
  return v.ergebnis;
}

function vermesser(fu: Fueller, nur: (i: Omit<Insel, 'bereich'>) => boolean) {
  const tb = fu.tb;
  const n = tb.dreiecke;
  const alle = new Map<number, Wurzel>();
  const ganzBesucht = new Uint8Array(n);
  const ergebnis: Insel[] = [];

  const ecken = (d: number): [Punkt, Punkt, Punkt] => {
    const e = tb.ecken(d);
    return [tb.punkt(e[0]), tb.punkt(e[1]), tb.punkt(e[2])];
  };
  const blattEcken = (d: number, w: Wurzel, i: number): [Punkt, Punkt, Punkt] => {
    const [a, b, c] = ecken(d);
    const bw = w.blaetter[i].w;
    const q = (o: number): Punkt => {
      const x = bw[o] / S,
        y = bw[o + 1] / S,
        z = bw[o + 2] / S;
      return [a[0] * x + b[0] * y + c[0] * z, a[1] * x + b[1] * y + c[1] * z, a[2] * x + b[2] * y + c[2] * z];
    };
    return [q(0), q(3), q(6)];
  };

  const fluten = (d0: number, i0: number) => {
    const f0 = i0 < 0 ? tb.filament[d0] : alle.get(d0)!.blaetter[i0].f;
    const schlange = [d0, i0];
    if (i0 < 0) ganzBesucht[d0] = 1;
    else alle.get(d0)!.besucht[i0] = 1;
    let flaeche = 0;
    let umfang = 0;
    const mitte: Punkt = [0, 0, 0];
    const grenzt = new Map<number, number>();
    const anFarbe = (f: number, laenge: number) => grenzt.set(f, (grenzt.get(f) ?? 0) + laenge);
    const ganz: number[] = [];
    const teile = new Map<number, Set<number>>();

    // Was liegt jenseits eines Stücks [lo, hi] der Dreiecksseite k von d? Gibt die gleichfarbig abgedeckte Länge zurück.
    const jenseits = (d: number, k: number, lo: number, hi: number, laenge: number) => {
      let gedeckt = 0;
      for (const [d2, k2] of fu.nachbarnUeber(d, k)) {
        if (!tb.baeume.has(d2)) {
          const l = ((hi - lo) / S) * laenge;
          if (tb.filament[d2] === f0) {
            gedeckt += l;
            if (!ganzBesucht[d2]) {
              ganzBesucht[d2] = 1;
              schlange.push(d2, -1);
            }
          } else anFarbe(tb.filament[d2], l);
          continue;
        }
        const w2 = fu.wurzel(d2, alle);
        for (const s of w2.seiten[k2]) {
          const ov = ueberlappung(lo, hi, s.lo, s.hi);
          if (ov <= 0) continue;
          const l = (ov / S) * laenge;
          if (w2.blaetter[s.i].f === f0) {
            gedeckt += l;
            if (!w2.besucht[s.i]) {
              w2.besucht[s.i] = 1;
              schlange.push(d2, s.i);
            }
          } else anFarbe(w2.blaetter[s.i].f, l);
        }
      }
      return gedeckt;
    };

    for (let z = 0; z < schlange.length; z += 2) {
      const d = schlange[z];
      const i = schlange[z + 1];
      const [a, b, c] = ecken(d);
      const seitenLaenge = [abstand(b, c), abstand(c, a), abstand(a, b)];
      if (i < 0) {
        ganz.push(d);
        const fl = dreiecksflaeche(a, b, c);
        flaeche += fl;
        for (let k = 0; k < 3; k++) mitte[k] += (fl * (a[k] + b[k] + c[k])) / 3;
        for (let k = 0; k < 3; k++) {
          const gedeckt = jenseits(d, k, 0, S, seitenLaenge[k]);
          umfang += Math.max(0, seitenLaenge[k] - gedeckt);
        }
        continue;
      }
      const w = alle.get(d)!;
      let s = teile.get(d);
      if (!s) teile.set(d, (s = new Set()));
      s.add(i);
      const q = blattEcken(d, w, i);
      const fl = dreiecksflaeche(q[0], q[1], q[2]);
      flaeche += fl;
      for (let k = 0; k < 3; k++) mitte[k] += (fl * (q[0][k] + q[1][k] + q[2][k])) / 3;
      const gedeckt = [0, 0, 0];
      const laenge = [abstand(q[0], q[1]), abstand(q[1], q[2]), abstand(q[2], q[0])];
      fu.innere(w);
      for (const ko of w.kontakte![i]) {
        const l = ko.anteil * laenge[ko.p];
        if (w.blaetter[ko.j].f === f0) {
          gedeckt[ko.p] += l;
          if (!w.besucht[ko.j]) {
            w.besucht[ko.j] = 1;
            schlange.push(d, ko.j);
          }
        } else anFarbe(w.blaetter[ko.j].f, l);
      }
      for (let k = 0; k < 3; k++) {
        for (const st of w.seiten[k]) {
          if (st.i === i) gedeckt[st.p] += jenseits(d, k, st.lo, st.hi, seitenLaenge[k]);
        }
      }
      for (let p = 0; p < 3; p++) umfang += Math.max(0, laenge[p] - gedeckt[p]);
    }

    let nachbar = 0;
    let laengste = 0;
    for (const [f, l] of grenzt) {
      if (l > laengste) {
        laengste = l;
        nachbar = f;
      }
    }
    const masse = {
      flaeche,
      umfang,
      breite: umfang > 0 ? (2 * flaeche) / umfang : Infinity,
      nachbar,
      mitte: (flaeche > 0 ? mitte.map((x) => x / flaeche) : ecken(d0)[0]) as Punkt,
    };
    if (nur(masse)) ergebnis.push({ ...masse, bereich: { tb, f: f0, ganz, teile } });
  };

  const schritt = (d: number) => {
    if (!tb.baeume.has(d)) {
      if (!ganzBesucht[d]) fluten(d, -1);
      return;
    }
    const w = fu.wurzel(d, alle);
    for (let i = 0; i < w.blaetter.length; i++) if (!w.besucht[i]) fluten(d, i);
  };
  return { n, ergebnis, schritt };
}

/** Nur die zu kleinen Flächen, die an eine andere Farbe grenzen */
export function inselnSuchen(fu: Fueller, g: Grenzen): Insel[] {
  return flaechenVermessen(fu, (m) => m.nachbar > 0 && (m.flaeche < g.flaeche || m.breite < g.breite));
}

/** Schlägt jede Insel ihrer Nachbarfarbe zu (alle Änderungen je Dreieck auf einmal, damit die Blattnummern stimmen) */
export function inselnZuschlagen(inseln: Insel[], aendern: (tb: TeilBemalung, d: number, k: Knoten) => void) {
  const jeDreieck = new Map<TeilBemalung, Map<number, Map<number, number> | number>>();
  for (const ins of inseln) {
    const tb = ins.bereich.tb;
    let m = jeDreieck.get(tb);
    if (!m) jeDreieck.set(tb, (m = new Map()));
    for (const d of ins.bereich.ganz) m.set(d, ins.nachbar);
    for (const [d, nummern] of ins.bereich.teile) {
      let z = m.get(d);
      if (typeof z !== 'object') m.set(d, (z = new Map()));
      for (const nr of nummern) z.set(nr, ins.nachbar);
    }
  }
  for (const [tb, m] of jeDreieck) {
    for (const [d, z] of m) {
      if (typeof z === 'number') aendern(tb, d, blatt(z));
      else aendern(tb, d, blaetterSetzen(tb.knoten(d), (nr, alt) => z.get(nr) ?? alt));
    }
  }
}
