// Optimieren (Gruppe „Schichten“, 0.9.6): Farbränder so umlegen, wie der Drucker sie gut drucken kann.
//
// 1. Ränder begradigen: Jede Stelle nahe einem Farbrand bekommt die Farbe, die in einem länglichen
//    Fenster ringsum überwiegt. Das Fenster liegt längs des Rands (Richtung aus der Streuung der
//    Farbflächen), quer ist es nur etwa eine Schicht bzw. eine Bahn breit. So wird ein zackiger Rand
//    gerade (Mittelwert entlang des Rands), schmale gewollte Streifen und Ringe bleiben aber stehen.
//    Auf Wänden liegt das Fenster in der Mitte der Schicht: Ein fast waagerechter Rand rastet so
//    auf die nächste Schichtgrenze ein, Zipfel von einer Schicht verschwinden.
// 2. Fast waagerechte Ränder auf eine Schicht: Ein Rand zwischen zwei Farben, der rundherum nur
//    wenig in der Höhe schwankt (und oben immer dieselbe Farbe hat), wird als Ganzes auf eine
//    Schichtgrenze gelegt. Dann wechselt die Farbe nur in einer Schicht statt in mehreren.
//
// Gerechnet wird mit Stichproben der alten Bemalung (Blätter, große Blätter weiter unterteilt) und
// einem neuen Baum je Dreieck nahe einem Rand. Nur Dreiecke, deren Farbflächen sich merklich ändern,
// werden zurückgegeben.

import { blaetter, blatt, blattBei, flaechen, MAX_TIEFE, zusammenfassen, type Ecke, type Knoten } from './baum.ts';
import type { TeilBemalung } from './bemalung.ts';

export type Staerke = 'wenig' | 'mittel' | 'viel';

export interface OptimierWahl {
  /** Schichthöhen: erste, weitere (mm) */
  h0: number;
  h: number;
  staerke: Staerke;
  /** Zackige Ränder begradigen */
  raender: boolean;
  /** Fast waagerechte Ränder als Ganzes auf eine Schichtgrenze legen */
  waagerecht: boolean;
}

export interface Optimiert {
  aenderungen: { d: number; k: Knoten }[];
  /** Mitten der geänderten Stellen (Teil-Koordinaten) */
  orte: [number, number, number][];
  /** Ränder, die als Ganzes auf eine Schicht gelegt wurden */
  waagerecht: number;
  /** Zum Nachsehen: Zahlen und Zeiten der Schritte */
  info?: Record<string, number>;
}

/**
 * Meldet den Fortschritt (Anteil 0 bis 1) und lässt die Oberfläche zwischendurch zeichnen. Darf werfen,
 * wenn abgebrochen wurde. Bei großen Modellen (Millionen Dreiecke) dauert Optimieren sonst ohne Rückmeldung.
 */
export type Takt = (anteil: number) => void | Promise<void>;

/** Länge des Fensters längs des Rands (mm) und wie hoch ein „fast waagerechter“ Rand schwanken darf (Schichten) */
const STAERKE: Record<Staerke, { lang: number; schichten: number; krumel: number }> = {
  wenig: { lang: 0.8, schichten: 3, krumel: 0.3 },
  mittel: { lang: 1.6, schichten: 5, krumel: 0.8 },
  viel: { lang: 3.2, schichten: 8, krumel: 2 },
};

/** Krümel unter dieser Fläche (mm²) bekommen die Nachbarfarbe */
export function krumelGrenze(s: Staerke): number {
  return STAERKE[s].krumel;
}

// ------------------------------------------------------------ Gitter

/** e^(−u) für 0 ≤ u ≤ 4,5 aus einer Tafel (Abstimmung im Fenster: quer höchstens 3 σ, also u ≤ 4,5) */
const GLOCKE_N = 4096;
const GLOCKE_MAX = 4.5;
const GLOCKE = new Float64Array(GLOCKE_N + 2);
for (let i = 0; i < GLOCKE.length; i++) GLOCKE[i] = Math.exp(-(i * GLOCKE_MAX) / GLOCKE_N);
function glocke(u: number): number {
  const t = u * (GLOCKE_N / GLOCKE_MAX);
  const i = t | 0;
  if (i >= GLOCKE_N) return Math.exp(-u);
  return GLOCKE[i] + (GLOCKE[i + 1] - GLOCKE[i]) * (t - i);
}

/** Zellen je Richtung. Mit Zellen ab 0,1 mm reicht das ± 800 mm; mal 512 bleibt der Schlüssel eine genaue Zahl. */
const BREIT = 16384;
const AUS = BREIT / 2;
const WEIT_MAX = 800;
const schluessel = (ix: number, iy: number, iz: number) => ((ix + AUS) * BREIT + (iy + AUS)) * BREIT + (iz + AUS);

class Gitter {
  readonly zellen = new Map<number, number[]>();
  constructor(readonly g: number) {}
  rein(x: number, y: number, z: number, i: number) {
    const k = schluessel(Math.floor(x / this.g), Math.floor(y / this.g), Math.floor(z / this.g));
    const l = this.zellen.get(k);
    if (l) l.push(i);
    else this.zellen.set(k, [i]);
  }
  /** Ruft `f` für jeden Eintrag in den Zellen um (x, y, z) im Umkreis r auf */
  um(x: number, y: number, z: number, r: number, f: (i: number) => void) {
    const g = this.g;
    const x0 = Math.floor((x - r) / g), x1 = Math.floor((x + r) / g);
    const y0 = Math.floor((y - r) / g), y1 = Math.floor((y + r) / g);
    const z0 = Math.floor((z - r) / g), z1 = Math.floor((z + r) / g);
    for (let ix = x0; ix <= x1; ix++)
      for (let iy = y0; iy <= y1; iy++)
        for (let iz = z0; iz <= z1; iz++) {
          const l = this.zellen.get(schluessel(ix, iy, iz));
          if (l) for (let j = 0; j < l.length; j++) f(l[j]);
        }
  }
}

/**
 * Dichtes Gitter: Zellen als Feld statt Map, Einträge je Zelle hintereinander. Bei Millionen Abfragen
 * (große Modelle) viel schneller als das Gitter mit Map. Sehr große Hüllen bekommen gröbere Zellen.
 */
class DichtGitter {
  readonly g: number;
  readonly x0: number;
  readonly y0: number;
  readonly z0: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  /** Einträge der Zelle c: liste[start[c]] bis liste[start[c + 1] - 1] */
  readonly start: Int32Array;
  readonly liste: Int32Array;
  constructor(xs: ArrayLike<number>, ys: ArrayLike<number>, zs: ArrayLike<number>, n: number, g: number) {
    let lx = Infinity, ly = Infinity, lz = Infinity, hx = -Infinity, hy = -Infinity, hz = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = xs[i], y = ys[i], z = zs[i];
      if (x < lx) lx = x;
      if (x > hx) hx = x;
      if (y < ly) ly = y;
      if (y > hy) hy = y;
      if (z < lz) lz = z;
      if (z > hz) hz = z;
    }
    if (n === 0) lx = ly = lz = hx = hy = hz = 0;
    g = Math.max(g, Math.cbrt(((hx - lx + 2 * g) * (hy - ly + 2 * g) * (hz - lz + 2 * g)) / 8e6));
    this.g = g;
    this.x0 = lx - g;
    this.y0 = ly - g;
    this.z0 = lz - g;
    this.nx = Math.floor((hx - this.x0) / g) + 2;
    this.ny = Math.floor((hy - this.y0) / g) + 2;
    this.nz = Math.floor((hz - this.z0) / g) + 2;
    const zellen = this.nx * this.ny * this.nz;
    const start = new Int32Array(zellen + 1);
    const wo = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const c = this.zelle(this.ix(xs[i]), this.iy(ys[i]), this.iz(zs[i]));
      wo[i] = c;
      start[c + 1]++;
    }
    for (let c = 0; c < zellen; c++) start[c + 1] += start[c];
    const pos = start.slice(0, zellen);
    const liste = new Int32Array(n);
    for (let i = 0; i < n; i++) liste[pos[wo[i]]++] = i;
    this.start = start;
    this.liste = liste;
  }
  ix(x: number) {
    return Math.floor((x - this.x0) / this.g);
  }
  iy(y: number) {
    return Math.floor((y - this.y0) / this.g);
  }
  iz(z: number) {
    return Math.floor((z - this.z0) / this.g);
  }
  /** Nummer der Zelle, -1 außerhalb */
  zelle(ix: number, iy: number, iz: number): number {
    if (ix < 0 || iy < 0 || iz < 0 || ix >= this.nx || iy >= this.ny || iz >= this.nz) return -1;
    return (ix * this.ny + iy) * this.nz + iz;
  }
}

/** Zellen-Menge zum schnellen „liegt in der Nähe von …“ */
class Naehe {
  private zellen = new Set<number>();
  constructor(readonly g: number) {}
  box(lo: number[], hi: number[]) {
    const g = this.g;
    for (let ix = Math.floor(lo[0] / g); ix <= Math.floor(hi[0] / g); ix++)
      for (let iy = Math.floor(lo[1] / g); iy <= Math.floor(hi[1] / g); iy++)
        for (let iz = Math.floor(lo[2] / g); iz <= Math.floor(hi[2] / g); iz++) this.zellen.add(schluessel(ix, iy, iz));
  }
  punkt(x: number, y: number, z: number) {
    const g = this.g;
    this.zellen.add(schluessel(Math.floor(x / g), Math.floor(y / g), Math.floor(z / g)));
  }
  get leer() {
    return this.zellen.size === 0;
  }
  /** Neue Menge: jede gemerkte Zelle um k Zellen in jede Richtung erweitert (einmal rechnen, dann nur noch nachsehen) */
  erweitert(k: number): Naehe {
    const neu = new Naehe(this.g);
    for (const key of this.zellen) {
      const iz = (key % BREIT) - AUS;
      const iy = (Math.floor(key / BREIT) % BREIT) - AUS;
      const ix = Math.floor(key / BREIT / BREIT) - AUS;
      for (let ox = -k; ox <= k; ox++) for (let oy = -k; oy <= k; oy++) for (let oz = -k; oz <= k; oz++) neu.zellen.add(schluessel(ix + ox, iy + oy, iz + oz));
    }
    return neu;
  }
  /** Berührt die Box eine gemerkte Zelle? */
  trifft(lo: number[], hi: number[]): boolean {
    const g = this.g;
    for (let ix = Math.floor(lo[0] / g); ix <= Math.floor(hi[0] / g); ix++)
      for (let iy = Math.floor(lo[1] / g); iy <= Math.floor(hi[1] / g); iy++)
        for (let iz = Math.floor(lo[2] / g); iz <= Math.floor(hi[2] / g); iz++) if (this.zellen.has(schluessel(ix, iy, iz))) return true;
    return false;
  }
  /** Liegt die Box (um r vergrößert) an einer gemerkten Zelle? */
  nahe(lo: number[], hi: number[], r: number): boolean {
    const g = this.g;
    for (let ix = Math.floor((lo[0] - r) / g); ix <= Math.floor((hi[0] + r) / g); ix++)
      for (let iy = Math.floor((lo[1] - r) / g); iy <= Math.floor((hi[1] + r) / g); iy++)
        for (let iz = Math.floor((lo[2] - r) / g); iz <= Math.floor((hi[2] + r) / g); iz++) if (this.zellen.has(schluessel(ix, iy, iz))) return true;
    return false;
  }
}

// ------------------------------------------------------------ Hilfen

type P = [number, number, number];
const ab = (a: Ecke, b: Ecke) => {
  const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2];
  return Math.sqrt(x * x + y * y + z * z);
};
const laengste = (a: Ecke, b: Ecke, c: Ecke) => Math.max(ab(a, b), ab(b, c), ab(c, a));
function flaecheVon(a: Ecke, b: Ecke, c: Ecke) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
}
const mitte = (a: Ecke, b: Ecke): P => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

/** Schicht in Höhe z (0 = erste) */
function schichtVon(z: number, h0: number, h: number) {
  return z < h0 ? 0 : 1 + Math.floor((z - h0) / h);
}
/** Mitte einer Schicht */
function schichtMitte(k: number, h0: number, h: number) {
  return k === 0 ? h0 / 2 : h0 + (k - 0.5) * h;
}

// ------------------------------------------------------------ Farbwechsel nach Höhe (ohne AMS)

export interface SchichtPlan {
  /** Schichten gesamt (bis zur höchsten mit Farbe) */
  schichten: number;
  /** Von unten nach oben: Schichten von..bis (Nummern ab 1) in einer Farbe (bei mehrfarbigen die Hauptfarbe) */
  baender: { von: number; bis: number; farbe: number }[];
  /** Schichten mit mehr als einer Farbe: Nummer ab 1 und die Farbe mit der meisten Fläche */
  mehrfarbig: { nr: number; haupt: number }[];
}

/**
 * Wie die Platte ohne AMS gedruckt würde: je Schicht die Farben mit ihrer Fläche (ein Blatt zählt in
 * jeder Schicht, deren Mitte es schneidet, flache Blätter in ihrer Schicht), daraus die Bänder in einer
 * Farbe. Zwischen zwei Bändern legt man am Drucker die nächste Farbe ein.
 */
export function schichtPlan(teile: TeilBemalung[], h0: number, h: number): SchichtPlan {
  const schichten = new Map<number, Map<number, number>>();
  const dazu = (k: number, f: number, a: number) => {
    let m = schichten.get(k);
    if (!m) schichten.set(k, (m = new Map()));
    m.set(f, (m.get(f) ?? 0) + a);
  };
  const ks: number[] = [];
  const blattZaehlen = (a: Ecke, b: Ecke, c: Ecke, f: number) => {
    const lo = Math.min(a[2], b[2], c[2]);
    const hi = Math.max(a[2], b[2], c[2]);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nz = ux * vy - uy * vx;
    const flaeche = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, nz) / 2;
    ks.length = 0;
    for (let k = schichtVon(lo, h0, h); k <= schichtVon(hi, h0, h); k++) {
      const m = schichtMitte(k, h0, h);
      if (m >= lo && m <= hi) ks.push(k);
    }
    // Der Drucker schneidet jede Schicht in ihrer Mitte. Was keine Mitte trifft, zählt nur, wenn es fast
    // waagerecht liegt (Deckel und Böden); schmale Streifen am Rand eines Bands druckt er nicht.
    if (ks.length === 0) {
      if (flaeche === 0 || Math.abs(nz) / (2 * flaeche) < 0.9) return;
      ks.push(schichtVon((lo + hi) / 2, h0, h));
    }
    for (const k of ks) dazu(k, f, flaeche / ks.length);
  };
  for (const tb of teile) {
    for (let d = 0; d < tb.dreiecke; d++) {
      const [i0, i1, i2] = tb.ecken(d);
      const e0 = tb.punkt(i0), e1 = tb.punkt(i1), e2 = tb.punkt(i2);
      const k = tb.baeume.get(d);
      if (k) blaetter(k, e0, e1, e2, blattZaehlen);
      else blattZaehlen(e0, e1, e2, tb.filament[d]);
    }
  }
  const nummern = [...schichten.keys()].sort((a, b) => a - b);
  const baender: SchichtPlan['baender'] = [];
  const mehrfarbig: SchichtPlan['mehrfarbig'] = [];
  for (const k of nummern) {
    const m = schichten.get(k)!;
    let haupt = 0;
    let best = -1;
    for (const [f, a] of m) if (a > best) [haupt, best] = [f, a];
    if (m.size > 1) mehrfarbig.push({ nr: k + 1, haupt });
    const letztes = baender[baender.length - 1];
    if (letztes && letztes.farbe === haupt) letztes.bis = k + 1;
    else baender.push({ von: k + 1, bis: k + 1, farbe: haupt });
  }
  return { schichten: nummern.length ? nummern[nummern.length - 1] + 1 : 0, baender, mehrfarbig };
}

// ------------------------------------------------------------ Farbwechsel zählen

export interface Wechselzahl {
  /** Schichten, in denen mehr als eine Farbe vorkommt */
  mehrfarbig: number;
  /** geschätzte Farbwechsel beim Drucken */
  wechsel: number;
  schichten: number;
}

/**
 * Zählt, welche Farben in welcher Schicht vorkommen (alle Teile der Platte zusammen, denn der Drucker
 * druckt eine Schicht für alle Objekte). Ein Blatt zählt in jeder Schicht, deren Mitte es schneidet.
 * Wechsel: je Schicht (Farben − 1), dazu einer, wenn eine Schicht keine Farbe der vorigen hat.
 */
export function farbwechselZaehlen(teile: TeilBemalung[], h0: number, h: number): Wechselzahl {
  const schichten = new Map<number, Set<number>>();
  const dazu = (k: number, f: number) => {
    let s = schichten.get(k);
    if (!s) schichten.set(k, (s = new Set()));
    s.add(f);
  };
  const blattZaehlen = (a: Ecke, b: Ecke, c: Ecke, f: number) => {
    const lo = Math.min(a[2], b[2], c[2]);
    const hi = Math.max(a[2], b[2], c[2]);
    const k0 = schichtVon(lo, h0, h);
    const k1 = schichtVon(hi, h0, h);
    let getroffen = false;
    for (let k = k0; k <= k1; k++) {
      const m = schichtMitte(k, h0, h);
      if (m >= lo && m <= hi) {
        dazu(k, f);
        getroffen = true;
      }
    }
    if (!getroffen) dazu(schichtVon((lo + hi) / 2, h0, h), f);
  };
  for (const tb of teile) {
    for (let d = 0; d < tb.dreiecke; d++) {
      const [i0, i1, i2] = tb.ecken(d);
      const e0 = tb.punkt(i0), e1 = tb.punkt(i1), e2 = tb.punkt(i2);
      const k = tb.baeume.get(d);
      if (k) blaetter(k, e0, e1, e2, blattZaehlen);
      else blattZaehlen(e0, e1, e2, tb.filament[d]);
    }
  }
  const nummern = [...schichten.keys()].sort((a, b) => a - b);
  let mehrfarbig = 0;
  let wechsel = 0;
  let vorher: Set<number> | null = null;
  let vorherNr = -2;
  for (const k of nummern) {
    const s = schichten.get(k)!;
    if (s.size > 1) mehrfarbig++;
    wechsel += s.size - 1;
    if (vorher && vorherNr === k - 1 && ![...s].some((f) => vorher!.has(f))) wechsel++;
    vorher = s;
    vorherNr = k;
  }
  return { mehrfarbig, wechsel, schichten: nummern.length };
}

// ------------------------------------------------------------ Optimieren

/** Ein Teil optimieren. Ändert nichts am Teil, sondern liefert die neuen Bäume. */
/**
 * Optimiert ein Teil. Mit `anteil` (k von n) baut es im letzten, teuersten Schritt nur den k-ten von n
 * gleich großen Abschnitten der Dreiecke neu: So rechnen mehrere Kerne gleichzeitig (siehe optimierenMehrkern.ts).
 */
export async function teilOptimieren(tb: TeilBemalung, w: OptimierWahl, takt: Takt = () => {}, anteil?: { k: number; n: number }): Promise<Optimiert> {
  const leer: Optimiert = { aenderungen: [], orte: [], waagerecht: 0 };
  if (!w.raender && !w.waagerecht) return leer;
  const t0 = performance.now();
  const info: Record<string, number> = {};
  let aufrufe = 0;
  const { h0, h } = w;
  if (tb.teil.positionen.some((x) => Math.abs(x) > WEIT_MAX)) throw new Error('Das Modell ist größer als jeder Drucker. Mach es zuerst kleiner, dann klappt das Optimieren.');
  const st = STAERKE[w.staerke];
  const R = st.lang;
  const zMax = st.schichten * h;
  /** Abstand der Stichproben */
  const s = Math.min(0.5, Math.max(0.2, R / 4));
  /** Bis zu dieser Größe wird ein gemischtes Stück weiter geprüft */
  const s1 = Math.min(R / 2, 2 * h);
  /** So fein wird ein neuer Rand gezogen */
  const genau = Math.max(0.03, h / 3);
  const n = tb.dreiecke;
  const idx = tb.teil.indizes;

  // Ecken, Normalen, Boxen je Dreieck
  const ecke = (d: number): [P, P, P] => {
    const [i0, i1, i2] = tb.ecken(d);
    return [tb.punkt(i0), tb.punkt(i1), tb.punkt(i2)];
  };
  const normale = new Float32Array(n * 3);
  for (let d = 0; d < n; d++) {
    if ((d & 131071) === 0) await takt(0);
    const [a, b, c] = ecke(d);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    normale[d * 3] = nx / l;
    normale[d * 3 + 1] = ny / l;
    normale[d * 3 + 2] = nz / l;
  }
  const box = (d: number): [number[], number[]] => {
    const [a, b, c] = ecke(d);
    return [
      [Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.min(a[2], b[2], c[2])],
      [Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1]), Math.max(a[2], b[2], c[2])],
    ];
  };

  // 0. Dreiecke an einem Farbrand: fein bemalt oder an einer Ecke mit anderer Farbe
  const nP = tb.teil.positionen.length / 3;
  const eckFarbe = new Int32Array(nP).fill(-1);
  for (let d = 0; d < n; d++) {
    const f = tb.filament[d];
    for (let j = 0; j < 3; j++) {
      const v = idx[d * 3 + j];
      if (eckFarbe[v] === -1) eckFarbe[v] = f;
      else if (eckFarbe[v] !== f) eckFarbe[v] = -2;
    }
  }
  const zone = R + zMax;
  // Zellen (Kante zone) mit einem Randdreieck, einmal erweitert; danach je Dreieck nur nachsehen (großzügig,
  // genauer wird später geprüft). Bei Millionen Dreiecken wäre eine Umkreis-Abfrage je Dreieck zu langsam.
  const randNah = new Naehe(zone);
  for (let d = 0; d < n; d++) {
    if ((d & 131071) === 0) await takt(0);
    if (tb.baeume.has(d) || eckFarbe[idx[d * 3]] === -2 || eckFarbe[idx[d * 3 + 1]] === -2 || eckFarbe[idx[d * 3 + 2]] === -2) {
      const [lo, hi] = box(d);
      randNah.box(lo, hi);
    }
  }
  if (randNah.leer) return leer;
  await takt(0.01);
  const probenNah = randNah.erweitert(Math.ceil((zone + R) / zone));
  const bearbeitenNah = randNah.erweitert(1);
  const bearbeiten = new Uint8Array(n);
  const proben = new Uint8Array(n);
  for (let d = 0; d < n; d++) {
    if ((d & 65535) === 0) await takt(0.02 + (0.03 * d) / n);
    const [lo, hi] = box(d);
    if (probenNah.trifft(lo, hi)) {
      proben[d] = 1;
      if (bearbeitenNah.trifft(lo, hi)) bearbeiten[d] = 1;
    }
  }

  // 1. Stichproben der alten Bemalung, je Würfel (Kante s), Farbe und Seite zusammengefasst
  const px: number[] = [], py: number[] = [], pz: number[] = [], pw: number[] = [], pf: number[] = [];
  const qx: number[] = [], qy: number[] = [], qz: number[] = [];
  const sammel = new Map<number, number>();
  const rein = (x: number, y: number, z: number, a: number, f: number, d: number) => {
    const nx = normale[d * 3], ny = normale[d * 3 + 1], nz = normale[d * 3 + 2];
    const okt = (nx > 0 ? 1 : 0) + (ny > 0 ? 2 : 0) + (nz > 0 ? 4 : 0);
    const k = schluessel(Math.floor(x / s), Math.floor(y / s), Math.floor(z / s)) * 512 + Math.min(f, 63) * 8 + okt;
    let i = sammel.get(k);
    if (i === undefined) {
      i = px.length;
      sammel.set(k, i);
      px.push(0);
      py.push(0);
      pz.push(0);
      pw.push(0);
      pf.push(f);
      qx.push(0);
      qy.push(0);
      qz.push(0);
    }
    px[i] += a * x;
    py[i] += a * y;
    pz[i] += a * z;
    pw[i] += a;
    qx[i] += a * nx;
    qy[i] += a * ny;
    qz[i] += a * nz;
  };
  const probe = (a: Ecke, b: Ecke, c: Ecke, f: number, d: number) => {
    if (laengste(a, b, c) > s) {
      const ab_ = mitte(a, b), bc = mitte(b, c), ca = mitte(c, a);
      probe(a, ab_, ca, f, d);
      probe(ab_, b, bc, f, d);
      probe(ca, bc, c, f, d);
      probe(ab_, bc, ca, f, d);
      return;
    }
    rein((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3, flaecheVon(a, b, c), f, d);
  };
  for (let d = 0; d < n; d++) {
    if (!proben[d]) continue;
    if ((d & 16383) === 0) await takt(0.05 + (0.07 * d) / n);
    const [a, b, c] = ecke(d);
    const k = tb.baeume.get(d);
    if (k) blaetter(k, a, b, c, (x, y, z, f) => probe(x, y, z, f, d));
    else probe(a, b, c, tb.filament[d], d);
  }
  const nS = px.length;
  for (let i = 0; i < nS; i++) {
    const a = pw[i] || 1;
    px[i] /= a;
    py[i] /= a;
    pz[i] /= a;
    const l = Math.hypot(qx[i], qy[i], qz[i]) || 1;
    qx[i] /= l;
    qy[i] /= l;
    qz[i] /= l;
  }
  const probenDicht = new DichtGitter(px, py, pz, nS, R / 2);
  // Für die Abstimmung im Fenster: alle Werte einer Stichprobe nebeneinander, in der Reihenfolge der Zellen
  // (die Zellen einer Spalte liegen dann am Stück im Speicher)
  const probenFolge = new Float64Array(nS * 8);
  for (let q = 0; q < nS; q++) {
    const j = probenDicht.liste[q], o = q * 8;
    probenFolge[o] = px[j];
    probenFolge[o + 1] = py[j];
    probenFolge[o + 2] = pz[j];
    probenFolge[o + 3] = qx[j];
    probenFolge[o + 4] = qy[j];
    probenFolge[o + 5] = qz[j];
    probenFolge[o + 6] = pw[j];
    probenFolge[o + 7] = pf[j];
  }
  let nF = 0;
  for (let i = 0; i < nS; i++) nF = Math.max(nF, pf[i] + 1);
  info.proben = nS;
  info.tProben = performance.now() - t0;

  // 2. Randpunkte: Mitte zwischen zwei nahen Stichproben verschiedener Farbe (je kleiner Zelle und Farbpaar einer)
  const bx: number[] = [], by: number[] = [], bz: number[] = [], bpaar: number[] = [], bsenk: number[] = [], boben: number[] = [];
  const bnx: number[] = [], bny: number[] = [], bnz: number[] = [];
  {
    const r1 = 1.6 * s;
    const fein = new DichtGitter(px, py, pz, nS, r1);

    const schon = new Map<number, Set<number>>();
    const halb = s / 2;
    for (let i = 0; i < nS; i++) {
      if ((i & 4095) === 0) await takt(0.12 + (0.08 * i) / nS);
      const fi = pf[i];
      const xi = px[i], yi = py[i], zi = pz[i];
      const jx0 = fein.ix(xi - r1), jx1 = fein.ix(xi + r1), jy0 = fein.iy(yi - r1), jy1 = fein.iy(yi + r1), jz0 = fein.iz(zi - r1), jz1 = fein.iz(zi + r1);
      for (let ix = jx0; ix <= jx1; ix++)
        for (let iy = jy0; iy <= jy1; iy++)
          for (let iz = jz0; iz <= jz1; iz++) {
            const c = fein.zelle(ix, iy, iz);
            if (c < 0) continue;
            for (let q = fein.start[c], qe = fein.start[c + 1]; q < qe; q++) {
              const j = fein.liste[q];
              if (j <= i || pf[j] === fi) continue;
              const dx = px[j] - xi, dy = py[j] - yi, dz = pz[j] - zi;
              const ll = dx * dx + dy * dy + dz * dz;
              if (ll > r1 * r1) continue;
              if (qx[i] * qx[j] + qy[i] * qy[j] + qz[i] * qz[j] < 0.5) continue;
              const mx = xi + dx / 2, my = yi + dy / 2, mz = zi + dz / 2;
              const paar = Math.min(fi, pf[j]) * 1024 + Math.max(fi, pf[j]);
              const zk = schluessel(Math.floor(mx / halb), Math.floor(my / halb), Math.floor(mz / halb));
              let gs = schon.get(zk);
              if (!gs) schon.set(zk, (gs = new Set()));
              if (gs.has(paar)) continue;
              gs.add(paar);
              bx.push(mx);
              by.push(my);
              bz.push(mz);
              bpaar.push(paar);
              const nx = qx[i] + qx[j], ny = qy[i] + qy[j], nz = qz[i] + qz[j];
              const nl = Math.hypot(nx, ny, nz) || 1;
              bnx.push(nx / nl);
              bny.push(ny / nl);
              bnz.push(nz / nl);
              const senk = Math.abs(dz) > 0.5 * Math.sqrt(ll) && Math.abs(nz / nl) < 0.9;
              bsenk.push(senk ? 1 : 0);
              boben.push(senk ? (dz > 0 ? pf[j] : fi) : -1);
            }
          }
    }
  }
  const nB = bx.length;
  info.randpunkte = nB;
  const randDicht = new DichtGitter(bx, by, bz, bx.length, Math.max(s, (R + s) / 3));
  // Randpunkte ebenso in Zellen-Reihenfolge: Lage, Normale, eigene Nummer
  const randFolge = new Float64Array(nB * 7);
  for (let q = 0; q < nB; q++) {
    const i = randDicht.liste[q], o = q * 7;
    randFolge[o] = bx[i];
    randFolge[o + 1] = by[i];
    randFolge[o + 2] = bz[i];
    randFolge[o + 3] = bnx[i];
    randFolge[o + 4] = bny[i];
    randFolge[o + 5] = bnz[i];
    randFolge[o + 6] = i;
  }
  // Weiter als R + s von jedem Randpunkt bleibt die Farbe sowieso, wie sie ist (siehe klasse)
  const randNaehe = new Naehe(R + s);
  for (let i = 0; i < nB; i++) {
    randNaehe.punkt(bx[i], by[i], bz[i]);
  }
  {
    const nah = randNaehe.erweitert(1);
    for (let d = 0; d < n; d++) {
      if (!bearbeiten[d]) continue;
      const [lo, hi] = box(d);
      if (!nah.trifft(lo, hi)) bearbeiten[d] = 0;
    }
  }
  // Richtung des Rands an jedem Randpunkt: Hauptrichtung der Randpunkte desselben Paars ringsum
  const btx = new Float32Array(nB), bty = new Float32Array(nB), btz = new Float32Array(nB);
  {
    const rt = Math.max(R / 2, 2 * s);
    for (let i = 0; i < nB; i++) {
      if ((i & 4095) === 0) await takt(0.2 + (0.05 * i) / nB);
      let m = 0, mx = 0, my = 0, mz = 0;
      const nahe: number[] = [];
      for (let ix = randDicht.ix(bx[i] - rt); ix <= randDicht.ix(bx[i] + rt); ix++)
        for (let iy = randDicht.iy(by[i] - rt); iy <= randDicht.iy(by[i] + rt); iy++)
          for (let iz = randDicht.iz(bz[i] - rt); iz <= randDicht.iz(bz[i] + rt); iz++) {
            const c = randDicht.zelle(ix, iy, iz);
            if (c < 0) continue;
            for (let q = randDicht.start[c], qe = randDicht.start[c + 1]; q < qe; q++) {
              const j = randDicht.liste[q];
              if (bpaar[j] !== bpaar[i]) continue;
              const dx = bx[j] - bx[i], dy = by[j] - by[i], dz = bz[j] - bz[i];
              if (dx * dx + dy * dy + dz * dz > rt * rt) continue;
              nahe.push(j);
              m++;
              mx += bx[j];
              my += by[j];
              mz += bz[j];
            }
          }
      mx /= m;
      my /= m;
      mz /= m;
      let xx = 0, yy = 0, zz = 0, xy = 0, xz = 0, yz = 0;
      for (const j of nahe) {
        const dx = bx[j] - mx, dy = by[j] - my, dz = bz[j] - mz;
        xx += dx * dx;
        yy += dy * dy;
        zz += dz * dz;
        xy += dx * dy;
        xz += dx * dz;
        yz += dy * dz;
      }
      // Hauptachse per Potenzverfahren, Start waagerecht in der Fläche
      let vx = -bny[i], vy = bnx[i], vz = 0;
      if (Math.hypot(vx, vy) < 0.3) [vx, vy, vz] = [1, 0, 0];
      for (let k = 0; k < 12; k++) {
        const ax = xx * vx + xy * vy + xz * vz, ay = xy * vx + yy * vy + yz * vz, az = xz * vx + yz * vy + zz * vz;
        const l = Math.hypot(ax, ay, az);
        if (l < 1e-12) break;
        vx = ax / l;
        vy = ay / l;
        vz = az / l;
      }
      btx[i] = vx;
      bty[i] = vy;
      btz[i] = vz;
    }
  }

  // 3. Fast waagerechte Ränder: Randpunkte desselben Paars zu Rändern gruppieren, flache auf eine Schicht legen
  interface Rand {
    unten: number;
    oben: number;
    zs: number;
    zmin: number;
    zmax: number;
  }
  const raender: Rand[] = [];
  const randGitter = new Gitter(R);
  const randPunkte: { x: number; y: number; z: number; i: number; r: number }[] = [];
  if (w.waagerecht && nB) {
    const eltern = new Int32Array(nB);
    for (let i = 0; i < nB; i++) eltern[i] = i;
    const wurzel = (i: number): number => {
      while (eltern[i] !== i) i = eltern[i] = eltern[eltern[i]];
      return i;
    };
    const g = Math.max(1, 3 * s);
    const zellen = new Map<number, Map<number, number>>();
    for (let i = 0; i < nB; i++) {
      const k = schluessel(Math.floor(bx[i] / g), Math.floor(by[i] / g), Math.floor(bz[i] / g));
      let z = zellen.get(k);
      if (!z) zellen.set(k, (z = new Map()));
      const erster = z.get(bpaar[i]);
      if (erster === undefined) z.set(bpaar[i], i);
      else eltern[wurzel(i)] = wurzel(erster);
    }
    for (const [k, z] of zellen) {
      const iz = (k % BREIT) - AUS;
      const iy = (Math.floor(k / BREIT) % BREIT) - AUS;
      const ix = Math.floor(k / BREIT / BREIT) - AUS;
      for (let ox = -1; ox <= 1; ox++)
        for (let oy = -1; oy <= 1; oy++)
          for (let oz = -1; oz <= 1; oz++) {
            if (ox === 0 && oy === 0 && oz === 0) continue;
            const n2 = zellen.get(schluessel(ix + ox, iy + oy, iz + oz));
            if (!n2) continue;
            for (const [paar, i] of z) {
              const j = n2.get(paar);
              if (j !== undefined) eltern[wurzel(i)] = wurzel(j);
            }
          }
    }
    const gruppen = new Map<number, number[]>();
    for (let i = 0; i < nB; i++) {
      const r = wurzel(i);
      const l = gruppen.get(r);
      if (l) l.push(i);
      else gruppen.set(r, [i]);
    }
    for (const l of gruppen.values()) {
      if (l.length < 6) continue;
      const zs = l.map((i) => bz[i]).sort((a, b) => a - b);
      const p10 = zs[Math.floor(zs.length * 0.1)];
      const p90 = zs[Math.floor(zs.length * 0.9)];
      if (p90 - p10 > zMax) continue;
      let xlo = Infinity, xhi = -Infinity, ylo = Infinity, yhi = -Infinity;
      let senk = 0;
      const oben = new Map<number, number>();
      for (const i of l) {
        xlo = Math.min(xlo, bx[i]);
        xhi = Math.max(xhi, bx[i]);
        ylo = Math.min(ylo, by[i]);
        yhi = Math.max(yhi, by[i]);
        if (bsenk[i]) {
          senk++;
          oben.set(boben[i], (oben.get(boben[i]) ?? 0) + 1);
        }
      }
      const breite = Math.hypot(xhi - xlo, yhi - ylo);
      if (breite < Math.max(3, 3 * (p90 - p10))) continue;
      if (senk < 0.5 * l.length) continue;
      let o = -1, oz = 0;
      for (const [f, z] of oben) if (z > oz) [o, oz] = [f, z];
      if (oz < 0.85 * senk) continue;
      const paar = bpaar[l[0]];
      const fa = Math.floor(paar / 1024), fb = paar % 1024;
      const median = zs[Math.floor(zs.length / 2)];
      const k = Math.round((median - h0) / h);
      const nr = raender.length;
      raender.push({ unten: o === fa ? fb : fa, oben: o, zs: k < 0 ? 0 : h0 + k * h, zmin: zs[0], zmax: zs[zs.length - 1] });
      for (const i of l) {
        randGitter.rein(bx[i], by[i], bz[i], randPunkte.length);
        randPunkte.push({ x: bx[i], y: by[i], z: bz[i], i, r: nr });
      }
    }
  }
  info.raender = raender.length;
  // Nur einrasten (nicht begradigen): nur Dreiecke an einem gefundenen Rand neu bauen
  if (!w.raender) {
    const nahe = new Naehe(R);
    for (const p of randPunkte) nahe.punkt(p.x, p.y, p.z);
    const weit = nahe.erweitert(1);
    for (let d = 0; d < n; d++) {
      if (!bearbeiten[d]) continue;
      const [lo, hi] = box(d);
      if (!weit.trifft(lo, hi)) bearbeiten[d] = 0;
    }
  }
  info.tRaender = performance.now() - t0;

  /** Alte Farbe genau an einem Punkt des Dreiecks */
  const altBei = (x: number, y: number, z: number, d: number): number => {
    const k = tb.knoten(d);
    if (!k.k) return k.f;
    const [a, b, c] = ecke(d);
    const v0x = b[0] - a[0], v0y = b[1] - a[1], v0z = b[2] - a[2];
    const v1x = c[0] - a[0], v1y = c[1] - a[1], v1z = c[2] - a[2];
    const v2x = x - a[0], v2y = y - a[1], v2z = z - a[2];
    const d00 = v0x * v0x + v0y * v0y + v0z * v0z, d01 = v0x * v1x + v0y * v1y + v0z * v1z, d11 = v1x * v1x + v1y * v1y + v1z * v1z;
    const d20 = v2x * v0x + v2y * v0y + v2z * v0z, d21 = v2x * v1x + v2y * v1y + v2z * v1z;
    const den = d00 * d11 - d01 * d01 || 1;
    const w1 = (d11 * d20 - d01 * d21) / den;
    const w2 = (d00 * d21 - d01 * d20) / den;
    return blattBei(k, [1 - w1 - w2, w1, w2]).f;
  };

  // 4. Farbe an einem Punkt: Mehrheit im länglichen Fenster längs des nächsten Rands
  const gew = new Float64Array(Math.max(1, nF));
  const beruehrt: number[] = [];
  let eindeutig = false;
  /** Hat der letzte Aufruf einen Rand auf seine Schichtgrenze gelegt? Dann wird genau unterteilt. */
  let geschnappt = false;
  let letzteD = -1;
  let letzterRand = -1;
  /** Liegt die Höhe z im Bereich eines fast waagerechten Rands? Sonst muss dort gar nicht gesucht werden. */
  const inRandHoehe = (z: number) => {
    for (const r of raender) if (z >= r.zmin - h && z <= r.zmax + h) return true;
    return false;
  };
  const klasse = (x: number, y: number, z: number, d: number): number => {
    aufrufe++;
    geschnappt = false;
    const nx = normale[d * 3], ny = normale[d * 3 + 1], nz = normale[d * 3 + 2];
    const steil = Math.abs(nz) < 0.9;
    const zc = steil ? schichtMitte(schichtVon(z, h0, h), h0, h) : z;
    // Nächster Randpunkt (gleiche Seite); keiner nah: Die Farbe bleibt, wie sie ist
    const rr = R + s;
    let naechster = -1;
    let nd = rr * rr;
    if (letzteD === d && letzterRand >= 0) {
      // Der Randpunkt des vorigen Punkts im selben Dreieck ist ein guter Startwert: Die Suche endet früher
      const dx = bx[letzterRand] - x, dy = by[letzterRand] - y, dz = bz[letzterRand] - zc;
      const dd = dx * dx + dy * dy + dz * dz;
      if (dd < nd) {
        nd = dd;
        naechster = letzterRand;
      }
    }
    {
      // Zellen schalenweise von innen nach außen; Schluss, sobald keine Schale mehr näher sein kann
      const G = randDicht;
      const rg = G.g;
      const cx = G.ix(x), cy = G.iy(y), cz = G.iz(zc);
      const K = Math.ceil(rr / rg) + 1;
      const RF = randFolge;
      for (let r = 0; r <= K; r++) {
        if (r >= 2 && ((r - 1) * rg) ** 2 >= nd) break;
        for (let ox = -r; ox <= r; ox++) {
          const ix = cx + ox;
          if (ix < 0 || ix >= G.nx) continue;
          for (let oy = -r; oy <= r; oy++) {
            const iy = cy + oy;
            if (iy < 0 || iy >= G.ny) continue;
            const basis = (ix * G.ny + iy) * G.nz;
            // Rand der Schale: die ganze Spalte cz − r … cz + r am Stück; innen nur oben und unten je eine Zelle
            const ganz = ox === r || ox === -r || oy === r || oy === -r;
            for (let teil = ganz ? 1 : 0; teil < 2; teil++) {
              let za: number, zb: number;
              if (ganz) {
                za = cz - r;
                zb = cz + r;
              } else za = zb = teil === 0 ? cz - r : cz + r;
              if (za < 0) za = 0;
              if (zb > G.nz - 1) zb = G.nz - 1;
              if (za > zb) continue;
              for (let q = G.start[basis + za], qe = G.start[basis + zb + 1]; q < qe; q++) {
                const o = q * 7;
                const dx = RF[o] - x, dy = RF[o + 1] - y, dz = RF[o + 2] - zc;
                const dd = dx * dx + dy * dy + dz * dz;
                if (dd >= nd) continue;
                if (nx * RF[o + 3] + ny * RF[o + 4] + nz * RF[o + 5] < 0.5) continue;
                nd = dd;
                naechster = RF[o + 6];
              }
            }
          }
        }
      }
    }
    letzteD = d;
    letzterRand = naechster;
    if (naechster < 0) {
      eindeutig = true;
      return altBei(x, y, z, d);
    }
    eindeutig = false;
    let best = -1;
    if (w.raender) {
      // Fenster: längs des Rands R, quer etwa eine Schicht bzw. eine Bahn
      let tx = btx[naechster], ty = bty[naechster], tz = btz[naechster];
      const tn = tx * nx + ty * ny + tz * nz;
      tx -= tn * nx;
      ty -= tn * ny;
      tz -= tn * nz;
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      const gx = ny * tz - nz * ty, gy = nz * tx - nx * tz, gz = nx * ty - ny * tx;
      const sigma = Math.max(0.12, (0.35 * h) / Math.max(Math.abs(gz), 0.35));
      const zwei2 = 2 * sigma * sigma;
      const quer = 3 * sigma;
      beruehrt.length = 0;
      // Nur die Zellen, die den schrägen Quader des Fensters berühren: längs R, quer „quer“, senkrecht zur Fläche R.
      // Je Spalte (x, y) ergibt sich daraus ein Höhenbereich; die Zellen einer Spalte liegen hintereinander.
      const G = probenDicht;
      const P = probenFolge;
      const gg = G.g, hg = gg / 2;
      const Wt = R + hg * (Math.abs(tx) + Math.abs(ty) + Math.abs(tz));
      const Wg = quer + hg * (Math.abs(gx) + Math.abs(gy) + Math.abs(gz));
      const Wn = R + hg * (Math.abs(nx) + Math.abs(ny) + Math.abs(nz));
      const ex = R * Math.abs(tx) + quer * Math.abs(gx) + R * Math.abs(nx) + hg;
      const ey = R * Math.abs(ty) + quer * Math.abs(gy) + R * Math.abs(ny) + hg;
      const kx0 = Math.max(0, G.ix(x - ex)), kx1 = Math.min(G.nx - 1, G.ix(x + ex));
      const ky0 = Math.max(0, G.iy(y - ey)), ky1 = Math.min(G.ny - 1, G.iy(y + ey));
      const R2 = R * R;
      for (let ix = kx0; ix <= kx1; ix++) {
        const cx = G.x0 + (ix + 0.5) * gg - x;
        for (let iy = ky0; iy <= ky1; iy++) {
          const cy = G.y0 + (iy + 0.5) * gg - y;
          let zlo = -Infinity, zhi = Infinity;
          let k = tx * cx + ty * cy;
          if (tz > 1e-9 || tz < -1e-9) {
            const z1 = (-Wt - k) / tz, z2 = (Wt - k) / tz;
            if (z1 < z2) { if (z1 > zlo) zlo = z1; if (z2 < zhi) zhi = z2; } else { if (z2 > zlo) zlo = z2; if (z1 < zhi) zhi = z1; }
          } else if (k > Wt || k < -Wt) continue;
          k = gx * cx + gy * cy;
          if (gz > 1e-9 || gz < -1e-9) {
            const z1 = (-Wg - k) / gz, z2 = (Wg - k) / gz;
            if (z1 < z2) { if (z1 > zlo) zlo = z1; if (z2 < zhi) zhi = z2; } else { if (z2 > zlo) zlo = z2; if (z1 < zhi) zhi = z1; }
          } else if (k > Wg || k < -Wg) continue;
          k = nx * cx + ny * cy;
          if (nz > 1e-9 || nz < -1e-9) {
            const z1 = (-Wn - k) / nz, z2 = (Wn - k) / nz;
            if (z1 < z2) { if (z1 > zlo) zlo = z1; if (z2 < zhi) zhi = z2; } else { if (z2 > zlo) zlo = z2; if (z1 < zhi) zhi = z1; }
          } else if (k > Wn || k < -Wn) continue;
          if (zlo > zhi) continue;
          let iz0 = Math.ceil((zc + zlo - G.z0) / gg - 0.5), iz1 = Math.floor((zc + zhi - G.z0) / gg - 0.5);
          if (iz0 < 0) iz0 = 0;
          if (iz1 > G.nz - 1) iz1 = G.nz - 1;
          if (iz0 > iz1) continue;
          const basis = (ix * G.ny + iy) * G.nz;
          for (let q = G.start[basis + iz0], qe = G.start[basis + iz1 + 1]; q < qe; q++) {
            const o = q * 8;
            const dx = P[o] - x, dy = P[o + 1] - y, dz = P[o + 2] - zc;
            const b = dx * gx + dy * gy + dz * gz;
            if (b > quer || b < -quer) continue;
            const a = dx * tx + dy * ty + dz * tz;
            if (a * a >= R2) continue;
            const c = dx * nx + dy * ny + dz * nz;
            if (c > R || c < -R) continue;
            if (nx * P[o + 3] + ny * P[o + 4] + nz * P[o + 5] < 0.5) continue;
            const f = P[o + 7] | 0;
            if (gew[f] === 0) beruehrt.push(f);
            gew[f] += P[o + 6] * (1 - (a * a) / R2) * glocke((b * b) / zwei2);
          }
        }
      }
      for (const f of beruehrt) if (best < 0 || gew[f] > gew[best]) best = f;
      for (const f of beruehrt) gew[f] = 0;
    }
    // Fast waagerechter Rand in der Nähe: als Ganzes auf seine Schichtgrenze
    if (raender.length && steil && inRandHoehe(z)) {
      let rn = -1, rd = R * R;
      randGitter.um(x, y, z, R, (i) => {
        const p = randPunkte[i];
        if (nx * bnx[p.i] + ny * bny[p.i] + nz * bnz[p.i] < 0.5) return;
        const r = raender[p.r];
        if (z < r.zmin - h || z > r.zmax + h) return;
        const dd = (p.x - x) ** 2 + (p.y - y) ** 2;
        if (dd < rd) [rd, rn] = [dd, p.r];
      });
      if (rn >= 0) {
        const r = raender[rn];
        const alt = best >= 0 ? best : altBei(x, y, z, d);
        if (alt === r.unten || alt === r.oben) {
          geschnappt = true;
          return zc < r.zs ? r.unten : r.oben;
        }
      }
    }
    return best >= 0 ? best : altBei(x, y, z, d);
  };

  // 5. Neue Bäume. Ecken bringen ihre Farbe (f) und „eindeutig“ (u) mit; je Teildreieck kommen 3 Seitenmitten und die Mitte dazu.
  // Seitenmitten teilen sich benachbarte Teildreiecke: Je Ausgangsdreieck wird jede nur einmal bestimmt (Schlüssel aus
  // ganzzahligen Lagekoordinaten a, b im Ausgangsdreieck, Ecken (0, 0), (S, 0), (0, S)).
  const S = 1 << 20;
  const mitten = new Map<number, number>();
  const bei = (p: Ecke, d: number, a: number, b: number): number => {
    const schl = a * (S + 1) + b;
    const v = mitten.get(schl);
    if (v !== undefined) {
      eindeutig = (v & 65536) !== 0;
      geschnappt = (v & 131072) !== 0;
      return v & 65535;
    }
    const f = klasse(p[0], p[1], p[2], d);
    mitten.set(schl, f | (eindeutig ? 65536 : 0) | (geschnappt ? 131072 : 0));
    return f;
  };
  const baue = (
    e0: Ecke, e1: Ecke, e2: Ecke, f0: number, f1: number, f2: number, u0: boolean, u1: boolean, u2: boolean, d: number, tiefe: number,
    a0: number, b0: number, a1: number, b1: number, a2: number, b2: number,
  ): Knoten => {
    const L = laengste(e0, e1, e2);
    const zx = (e0[0] + e1[0] + e2[0]) / 3, zy = (e0[1] + e1[1] + e2[1]) / 3, zz = (e0[2] + e1[2] + e2[2]) / 3;
    // Fein genug: Hier wird nicht weiter geteilt, die Seitenmitten werden gar nicht gebraucht
    if (tiefe >= MAX_TIEFE || L <= genau) return blatt(klasse(zx, zy, zz, d));
    const m01 = mitte(e0, e1), m12 = mitte(e1, e2), m20 = mitte(e2, e0);
    const a01 = (a0 + a1) / 2, b01 = (b0 + b1) / 2, a12 = (a1 + a2) / 2, b12 = (b1 + b2) / 2, a20 = (a2 + a0) / 2, b20 = (b2 + b0) / 2;
    const fa = bei(m01, d, a01, b01), ua = eindeutig;
    const fm = bei(m12, d, a12, b12), um = eindeutig;
    const fcc = bei(m20, d, a20, b20), uc = eindeutig;
    const fz = klasse(zx, zy, zz, d), uz = eindeutig;
    const alle = f0 === fz && f1 === fz && f2 === fz && fa === fz && fm === fz && fcc === fz;
    const ein = u0 && u1 && u2 && ua && um && uc && uz;
    if (alle && (ein || L <= s1)) return blatt(fz);
    // Wie kinderEcken(3, 0, …): (e0 a c), (a e1 m), (m e2 c), (a m c)
    const k = [
      baue(e0, m01, m20, f0, fa, fcc, u0, ua, uc, d, tiefe + 1, a0, b0, a01, b01, a20, b20),
      baue(m01, e1, m12, fa, f1, fm, ua, u1, um, d, tiefe + 1, a01, b01, a1, b1, a12, b12),
      baue(m12, e2, m20, fm, f2, fcc, um, u2, uc, d, tiefe + 1, a12, b12, a2, b2, a20, b20),
      baue(m01, m12, m20, fa, fm, fcc, ua, um, uc, d, tiefe + 1, a01, b01, a12, b12, a20, b20),
    ];
    return zusammenfassen({ f: 0, s: 3, b: 0, k });
  };
  const baueGanz = (a: Ecke, b: Ecke, c: Ecke, f0: number, f1: number, f2: number, u0: boolean, u1: boolean, u2: boolean, d: number) => {
    mitten.clear();
    return baue(a, b, c, f0, f1, f2, u0, u1, u2, d, 0, 0, 0, S, 0, 0, S);
  };

  const ergebnis: Optimiert = { aenderungen: [], orte: [], waagerecht: raender.length };
  const alt: number[] = [];
  const neu: number[] = [];
  // Eckpunkte gehören zu mehreren Dreiecken: Ihre Farbe wird nur einmal bestimmt (Bit 1 eindeutig, Bit 2 geschnappt)
  const eckF = new Int16Array(nP).fill(-1);
  const eckU = new Uint8Array(nP);
  const eckKlasse = (i: number, p: Ecke, d: number) => {
    let f = eckF[i];
    if (f < 0) {
      f = klasse(p[0], p[1], p[2], d);
      eckF[i] = f;
      eckU[i] = (eindeutig ? 1 : 0) | (geschnappt ? 2 : 0);
    }
    return f;
  };
  // Kleine Dreiecke (dichte Netze, z. B. 3 Millionen Dreiecke) werden nicht weiter unterteilt: Sie sind schmaler
  // als eine Bahn, die ganze Fläche bekommt eine Farbe. Nur an einem auf die Schicht gelegten Rand wird genau geteilt.
  const klein = Math.min(s1, 0.25);
  let nBearbeiten = 0;
  for (let d = 0; d < n; d++) if (bearbeiten[d]) nBearbeiten++;
  // Bei mehreren Kernen: Abschnitte zu je 8192 Dreiecken reihum verteilt (die Arbeit ist ungleich übers Modell
  // verteilt, so bekommt jeder Kern etwa gleich viel); ohne `anteil` alle
  const ABSCHNITT = 8192;
  const nEigen = anteil ? Math.max(1, Math.ceil(nBearbeiten / anteil.n)) : nBearbeiten;
  let nb = 0;
  let eigene = 0;
  for (let d = 0; d < n; d++) {
    if (!bearbeiten[d]) continue;
    nb++;
    if (anteil && Math.floor((nb - 1) / ABSCHNITT) % anteil.n !== anteil.k) continue;
    eigene++;
    if ((eigene & 2047) === 0) await takt(0.25 + (0.75 * Math.min(1, eigene / nEigen)));
    const [i0, i1, i2] = tb.ecken(d);
    const a = tb.punkt(i0), b = tb.punkt(i1), c = tb.punkt(i2);
    const vorher = tb.knoten(d);
    const f0 = eckKlasse(i0, a, d);
    const f1 = eckKlasse(i1, b, d);
    const f2 = eckKlasse(i2, c, d);
    let k: Knoten;
    if (laengste(a, b, c) <= klein && !((eckU[i0] | eckU[i1] | eckU[i2]) & 2)) {
      if (f0 === f1 && f1 === f2) k = blatt(f0);
      else {
        const fz = klasse((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3, d);
        k = geschnappt ? baueGanz(a, b, c, f0, f1, f2, (eckU[i0] & 1) === 1, (eckU[i1] & 1) === 1, (eckU[i2] & 1) === 1, d) : blatt(fz);
      }
    } else k = baueGanz(a, b, c, f0, f1, f2, (eckU[i0] & 1) === 1, (eckU[i1] & 1) === 1, (eckU[i2] & 1) === 1, d);
    if (k === vorher) continue;
    alt.length = 0;
    neu.length = 0;
    flaechen(vorher, 1, alt);
    flaechen(k, 1, neu);
    let anders = 0;
    for (let f = 0; f < Math.max(alt.length, neu.length); f++) anders += Math.abs((alt[f] ?? 0) - (neu[f] ?? 0));
    const fl = flaecheVon(a, b, c);
    if ((anders / 2) * fl < 0.002) continue;
    ergebnis.aenderungen.push({ d, k });
    ergebnis.orte.push([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]);
  }
  info.aufrufe = aufrufe;
  info.bearbeitet = eigene;
  info.dreiecke = n;
  info.tGesamt = performance.now() - t0;
  ergebnis.info = info;
  return ergebnis;
}

/** Nahe beieinander liegende Orte zu einem zusammenfassen (Markierungen) */
export function orteBuendeln(orte: [number, number, number][], abstand = 3): [number, number, number][] {
  const gesehen = new Set<number>();
  const raus: [number, number, number][] = [];
  for (const p of orte) {
    const k = schluessel(Math.floor(p[0] / abstand), Math.floor(p[1] / abstand), Math.floor(p[2] / abstand));
    if (gesehen.has(k)) continue;
    gesehen.add(k);
    raus.push(p);
  }
  return raus;
}

/**
 * Für die Anzeige: höchstens etwa `hoechstens` Kringel. Bei sehr vielen Stellen (große, fein bemalte Modelle)
 * würden sie sonst das ganze Modell zudecken; dann stehen nahe Stellen für einen Kringel.
 */
export function markenAuswaehlen(orte: [number, number, number][], hoechstens = 80): [number, number, number][] {
  let abstand = 3;
  let raus = orteBuendeln(orte, abstand);
  while (raus.length > hoechstens && abstand < 1000) {
    abstand *= 1.5;
    raus = orteBuendeln(orte, abstand);
  }
  return raus;
}
