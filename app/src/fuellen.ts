// Fülleimer: findet die zusammenhängende Fläche gleicher Farbe, auch über fein
// unterteilte Dreiecke hinweg (Teildreieck für Teildreieck).
//
// Zwei Teildreiecke hängen zusammen, wenn sie ein Stück Kante gemeinsam haben.
// Gerechnet wird mit Schwerpunktkoordinaten als ganzen Zahlen (Vielfache von 2^-24),
// so sind die Vergleiche exakt.

import { blaetter, blaetterSetzen, blatt, type Knoten } from './baum.ts';
import type { TeilBemalung } from './bemalung.ts';

export const S = 2 ** 24;

export interface Blatt {
  f: number;
  /** 3 Ecken × 3 Schwerpunktkoordinaten (ganze Zahlen, Summe S) */
  w: number[];
}

interface Seitenstueck {
  i: number;
  /** Seite des Blatts (zwischen seinen Ecken p und p+1) */
  p: number;
  lo: number;
  hi: number;
}

/** Berührung zweier Teildreiecke im selben Dreieck: Blatt j deckt `anteil` der Seite p ab */
export interface Kontakt {
  j: number;
  p: number;
  anteil: number;
}

export interface Wurzel {
  blaetter: Blatt[];
  nachbarn: number[][] | null;
  /** je Blatt: wie viel seiner Seiten an welchen Nachbarn im selben Dreieck grenzt */
  kontakte: Kontakt[][] | null;
  besucht: Uint8Array;
  /** je Dreiecksseite k (gegenüber Ecke k): Blätter auf der Seite, Abschnitt gemessen vom Punkt mit kleinerer Nummer */
  seiten: Seitenstueck[][];
}

export interface Bereich {
  tb: TeilBemalung;
  /** Filament der gefundenen Fläche */
  f: number;
  /** ganze (nicht unterteilte) Dreiecke */
  ganz: number[];
  /** unterteilte Dreiecke → Nummern ihrer Teildreiecke (Aufzählungsreihenfolge aus baum.ts) */
  teile: Map<number, Set<number>>;
}

export class Fueller {
  /** Dreiecke je Punkt (kompakte Liste) */
  private anfang: Uint32Array;
  private liste: Uint32Array;
  readonly normalen: Float32Array;
  readonly tb: TeilBemalung;

  constructor(tb: TeilBemalung) {
    this.tb = tb;
    const idx = tb.teil.indizes;
    const p = tb.teil.positionen;
    const nP = p.length / 3;
    this.anfang = new Uint32Array(nP + 1);
    for (let i = 0; i < idx.length; i++) this.anfang[idx[i] + 1]++;
    for (let i = 0; i < nP; i++) this.anfang[i + 1] += this.anfang[i];
    const fuell = this.anfang.slice(0, nP);
    this.liste = new Uint32Array(idx.length);
    for (let i = 0; i < idx.length; i++) this.liste[fuell[idx[i]]++] = (i / 3) | 0;

    const n = idx.length / 3;
    this.normalen = new Float32Array(n * 3);
    for (let d = 0; d < n; d++) {
      const a = idx[d * 3] * 3,
        b = idx[d * 3 + 1] * 3,
        c = idx[d * 3 + 2] * 3;
      const ux = p[b] - p[a],
        uy = p[b + 1] - p[a + 1],
        uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a],
        vy = p[c + 1] - p[a + 1],
        vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      this.normalen[d * 3] = nx / l;
      this.normalen[d * 3 + 1] = ny / l;
      this.normalen[d * 3 + 2] = nz / l;
    }
  }

  /** Dreiecke jenseits der Seite k (gegenüber Ecke k) von d: [Dreieck, dessen Seite] */
  nachbarnUeber(d: number, k: number): [number, number][] {
    const e = this.tb.ecken(d);
    const vi = e[(k + 1) % 3];
    const vj = e[(k + 2) % 3];
    if (vi === vj) return [];
    const r: [number, number][] = [];
    for (let j = this.anfang[vi]; j < this.anfang[vi + 1]; j++) {
      const d2 = this.liste[j];
      if (d2 === d) continue;
      const e2 = this.tb.ecken(d2);
      if (e2[0] !== vj && e2[1] !== vj && e2[2] !== vj) continue;
      for (let k2 = 0; k2 < 3; k2++) {
        if (e2[k2] !== vi && e2[k2] !== vj) {
          r.push([d2, k2]);
          break;
        }
      }
    }
    return r;
  }

  /** Teildreiecke eines unterteilten Dreiecks (einmal je Durchlauf aufbereitet) */
  wurzel(d: number, alle: Map<number, Wurzel>): Wurzel {
    let w = alle.get(d);
    if (w) return w;
    const k = this.tb.baeume.get(d)!;
    const liste: Blatt[] = [];
    blaetter(k, [S, 0, 0], [0, S, 0], [0, 0, S], (a, b, c, f) => {
      liste.push({ f, w: [...a, ...b, ...c].map(Math.round) });
    });
    const e = this.tb.ecken(d);
    const seiten: Seitenstueck[][] = [[], [], []];
    liste.forEach((bl, i) => {
      for (let p = 0; p < 3; p++) {
        const q = (p + 1) % 3;
        for (let k = 0; k < 3; k++) {
          if (bl.w[p * 3 + k] !== 0 || bl.w[q * 3 + k] !== 0) continue;
          // Seite k verbindet die Ecken k+1 und k+2; gemessen vom Punkt mit kleinerer Nummer
          const vi = e[(k + 1) % 3];
          const vj = e[(k + 2) % 3];
          const nach = vi < vj ? (k + 2) % 3 : (k + 1) % 3;
          const a = bl.w[p * 3 + nach];
          const b = bl.w[q * 3 + nach];
          if (a !== b) seiten[k].push({ i, p, lo: Math.min(a, b), hi: Math.max(a, b) });
        }
      }
    });
    w = { blaetter: liste, nachbarn: null, kontakte: null, besucht: new Uint8Array(liste.length), seiten };
    alle.set(d, w);
    return w;
  }

  /** Nachbarn innerhalb eines unterteilten Dreiecks (gemeinsames Kantenstück) */
  innere(w: Wurzel): number[][] {
    if (w.nachbarn) return w.nachbarn;
    const nachbarn: number[][] = w.blaetter.map(() => []);
    const kontakte: Kontakt[][] = w.blaetter.map(() => []);
    const gruppen = new Map<string, { i: number; p: number; lo: number; hi: number }[]>();
    w.blaetter.forEach((bl, i) => {
      for (let p = 0; p < 3; p++) {
        const q = (p + 1) % 3;
        // In der Ebene (w1, w2) rechnen
        const px = bl.w[p * 3 + 1],
          py = bl.w[p * 3 + 2];
        const qx = bl.w[q * 3 + 1],
          qy = bl.w[q * 3 + 2];
        let dx = qx - px,
          dy = qy - py;
        const g = ggt(Math.abs(dx), Math.abs(dy));
        if (g === 0) continue;
        dx /= g;
        dy /= g;
        if (dx < 0 || (dx === 0 && dy < 0)) {
          dx = -dx;
          dy = -dy;
        }
        const c = dy * px - dx * py;
        const t1 = dx * px + dy * py;
        const t2 = dx * qx + dy * qy;
        const schluessel = `${dx},${dy},${c}`;
        let gr = gruppen.get(schluessel);
        if (!gr) gruppen.set(schluessel, (gr = []));
        gr.push({ i, p, lo: Math.min(t1, t2), hi: Math.max(t1, t2) });
      }
    });
    for (const gr of gruppen.values()) {
      if (gr.length < 2) continue;
      gr.sort((a, b) => a.lo - b.lo);
      for (let a = 0; a < gr.length; a++) {
        for (let b = a + 1; b < gr.length && gr[b].lo < gr[a].hi; b++) {
          const ueber = Math.min(gr[a].hi, gr[b].hi) - gr[b].lo;
          if (gr[a].i !== gr[b].i && ueber > 0) {
            nachbarn[gr[a].i].push(gr[b].i);
            nachbarn[gr[b].i].push(gr[a].i);
            kontakte[gr[a].i].push({ j: gr[b].i, p: gr[a].p, anteil: ueber / (gr[a].hi - gr[a].lo) });
            kontakte[gr[b].i].push({ j: gr[a].i, p: gr[b].p, anteil: ueber / (gr[b].hi - gr[b].lo) });
          }
        }
      }
    }
    w.kontakte = kontakte;
    return (w.nachbarn = nachbarn);
  }

  /** Nummer des Teildreiecks an einem Punkt (Schwerpunktkoordinaten in Baum-Reihenfolge) */
  blattNummer(d: number, punkt: readonly number[]): number {
    const k = this.tb.baeume.get(d);
    if (!k) return -1;
    let beste = 0;
    let besterWert = -Infinity;
    let nr = 0;
    blaetter(k, [1, 0, 0], [0, 1, 0], [0, 0, 1], (a, b, c) => {
      const w = innenMass(a, b, c, punkt);
      if (w > besterWert) {
        besterWert = w;
        beste = nr;
      }
      nr++;
    });
    return beste;
  }

  /**
   * Zusammenhängende Fläche gleicher Farbe ab Dreieck d0 (Punkt in Schwerpunktkoordinaten).
   * `winkel` (Bogenmaß): an Knicken über diesem Winkel anhalten; null = nur an Farbgrenzen.
   */
  /** `erlaubt`: nur über diese Dreiecke weitersuchen (z. B. nur in einem Schicht-Band) */
  bereich(d0: number, punkt: readonly number[], winkel: number | null, erlaubt?: (d: number) => boolean): Bereich {
    const tb = this.tb;
    const alle = new Map<number, Wurzel>();
    const ganzBesucht = new Uint8Array(tb.dreiecke);
    const ganz: number[] = [];
    const schlange: number[] = [];
    let f0: number;
    if (!tb.baeume.has(d0)) {
      f0 = tb.filament[d0];
      ganzBesucht[d0] = 1;
      ganz.push(d0);
      schlange.push(d0, -1);
    } else {
      const w = this.wurzel(d0, alle);
      const i = this.blattNummer(d0, punkt);
      f0 = w.blaetter[i].f;
      w.besucht[i] = 1;
      schlange.push(d0, i);
    }
    const cosGrenze = winkel === null ? -2 : Math.cos(winkel);
    const n = this.normalen;

    for (let z = 0; z < schlange.length; z += 2) {
      const d = schlange[z];
      const i = schlange[z + 1];
      const w = i >= 0 ? alle.get(d)! : null;
      if (w) {
        for (const j of this.innere(w)[i]) {
          if (!w.besucht[j] && w.blaetter[j].f === f0) {
            w.besucht[j] = 1;
            schlange.push(d, j);
          }
        }
      }
      for (let k = 0; k < 3; k++) {
        let lo = 0;
        let hi = S;
        if (w) {
          const s = w.seiten[k].find((x) => x.i === i);
          if (!s) continue;
          lo = s.lo;
          hi = s.hi;
        }
        for (const [d2, k2] of this.nachbarnUeber(d, k)) {
          if (cosGrenze > -2 && n[d * 3] * n[d2 * 3] + n[d * 3 + 1] * n[d2 * 3 + 1] + n[d * 3 + 2] * n[d2 * 3 + 2] < cosGrenze) {
            continue;
          }
          if (erlaubt && !erlaubt(d2)) continue;
          if (!tb.baeume.has(d2)) {
            if (!ganzBesucht[d2] && tb.filament[d2] === f0) {
              ganzBesucht[d2] = 1;
              ganz.push(d2);
              schlange.push(d2, -1);
            }
            continue;
          }
          const w2 = this.wurzel(d2, alle);
          for (const s of w2.seiten[k2]) {
            if (!w2.besucht[s.i] && w2.blaetter[s.i].f === f0 && Math.min(hi, s.hi) > Math.max(lo, s.lo)) {
              w2.besucht[s.i] = 1;
              schlange.push(d2, s.i);
            }
          }
        }
      }
    }

    const teile = new Map<number, Set<number>>();
    for (const [d, w] of alle) {
      const s = new Set<number>();
      w.besucht.forEach((b, i) => b && s.add(i));
      if (s.size) teile.set(d, s);
    }
    return { tb, f: f0, ganz, teile };
  }

  /** Das ganze Teil, egal welche Farben und Kanten es hat */
  ganzesTeil(): Bereich {
    const { tb } = this;
    return { tb, f: tb.grund, ganz: Array.from({ length: tb.dreiecke }, (_, d) => d), teile: new Map() };
  }
}

/** Färbt einen gefundenen Bereich um */
export function bereichFaerben(b: Bereich, f: number, aendern: (d: number, k: Knoten) => void) {
  for (const d of b.ganz) aendern(d, blatt(f));
  for (const [d, nummern] of b.teile) {
    aendern(
      d,
      blaetterSetzen(b.tb.knoten(d), (nr, alt) => (nummern.has(nr) ? f : alt)),
    );
  }
}

/** Liegt ein Teildreieck dieses Bereichs an diesem Punkt? */
export function imBereich(b: Bereich, fueller: Fueller, d: number, punkt: readonly number[]): boolean {
  if (b.tb !== fueller.tb) return false;
  if (!b.tb.baeume.has(d)) return b.ganz.includes(d);
  return b.teile.get(d)?.has(fueller.blattNummer(d, punkt)) ?? false;
}

function ggt(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

function innenMass(a: readonly number[], b: readonly number[], c: readonly number[], p: readonly number[]): number {
  const ax = a[1],
    ay = a[2];
  const det = (b[1] - ax) * (c[2] - ay) - (c[1] - ax) * (b[2] - ay);
  if (det === 0) return -Infinity;
  const l1 = ((p[1] - ax) * (c[2] - ay) - (c[1] - ax) * (p[2] - ay)) / det;
  const l2 = ((b[1] - ax) * (p[2] - ay) - (p[1] - ax) * (b[2] - ay)) / det;
  return Math.min(1 - l1 - l2, l1, l2);
}
