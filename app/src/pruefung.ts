/**
 * Modell-Check: sucht im ganzen Modell nach Löchern, Zacken, losen Krümeln, dünnen Wänden und
 * Stücken, die in der Luft hängen. Ändert nichts. Rechnet ohne Fenster (läuft im Hintergrund, siehe
 * pruefWorker.ts) und meldet zwischendurch, wie weit es ist.
 */
import * as THREE from 'three';
import { MeshBVH, type ExtendedTriangle } from 'three-mesh-bvh';
import type { Formung } from './formen.ts';

export interface Pruefteil {
  nr: number;
  objekt: number;
  platte: number;
  /** mm, Koordinaten der Platte (Unterseite der Platte bei z = 0) */
  positionen: Float32Array;
  indizes: Uint32Array;
}

export type Mangel = 'loch' | 'zacken' | 'kruemel' | 'duenn' | 'schwebt';
export const MAENGEL: readonly Mangel[] = ['loch', 'zacken', 'kruemel', 'schwebt', 'duenn'];

export interface Stelle {
  art: Mangel;
  teil: number;
  platte: number;
  /** Dreiecke im Teil, zum Rotfärben und Markieren */
  dreiecke: number[];
  mitte: [number, number, number];
  /** Halbe Diagonale der Stelle (mm) */
  radius: number;
  /** Loch: Breite, Zacken: Länge, Krümel: Größe, Wand: Dicke, Luft: Abstand nach unten (mm) */
  mass: number;
  /** Zu groß für „Kaputte Stelle anmalen“ (z. B. offener Boden) */
  gross?: boolean;
  /** Das ganze Objekt hängt in der Luft, nicht nur ein Stück davon */
  ganz?: boolean;
}

export interface Pruefergebnis {
  /** Je Art höchstens MAX_STELLEN, die wichtigsten zuerst */
  stellen: Stelle[];
  /** Wirkliche Zahl je Art */
  anzahl: Record<Mangel, number>;
  /** Was sich nicht prüfen ließ */
  ohne: Mangel[];
}

export interface Pruefstand {
  text: string;
  anteil: number;
}

export const MAX_STELLEN = 20;
/** Dünner als zwei Bahnen der 0,4-mm-Düse: wird brüchig */
export const WAND_DUENN = 0.8;
/** Liegende Flächen tragen schon ab zwei Schichten */
const FLAECHE_DUENN = 0.4;
/** wie ZACKEN_WINKEL in formen.ts */
const ZACKEN_GRAD = 100;
/** So viel (Grad) muss die Fläche am Fuß eines Zackens abknicken, sonst läuft die Form nur spitz zu */
const ZACKEN_FUSS = 30;
/** Quer gemessen: schmalste zu breitester Seite. Flacher ist es die Ecke einer Klinge oder Kante. */
const ZACKEN_RUND = 0.25;
/** wie KRUEMEL_ANTEIL in aufraeumen.rs */
const KRUEMEL_ANTEIL = 0.05;
/** Ein Krümel ist höchstens so groß (mm) oder dieser Anteil des Modells, sonst ist es ein eigenes Stück */
const KRUEMEL_MM = 3;
const KRUEMEL_GROESSE = 0.02;
/** Näher als das gilt als berührt (mm) */
const KONTAKT = 0.2;
/** So hoch darf ein Stück über der Platte anfangen (mm) */
const PLATTE_NAH = 0.3;
/** Höchstens so viele Messungen der Wanddicke */
const MESSUNGEN = 120_000;

type P3 = [number, number, number];

/** Gruppen zusammenlegen (mit Pfadverkürzung) */
class Gruppen {
  eltern: Int32Array;
  constructor(n: number) {
    this.eltern = new Int32Array(n);
    for (let i = 0; i < n; i++) this.eltern[i] = i;
  }
  von(i: number): number {
    const e = this.eltern;
    while (e[i] !== i) {
      e[i] = e[e[i]];
      i = e[i];
    }
    return i;
  }
  verbinden(a: number, b: number) {
    const x = this.von(a);
    const y = this.von(b);
    if (x !== y) this.eltern[Math.max(x, y)] = Math.min(x, y);
  }
}

/** Ein zusammenhängendes Stück */
interface Stueck {
  teil: Pruefteil;
  /** Dreiecke im Teil */
  dreiecke: number[];
  flaeche: number;
  lo: P3;
  hi: P3;
  dicht: boolean;
  kruemel: boolean;
  /** Rauminhalt (mm³), negativ: innen und außen vertauscht oder ein Hohlraum */
  inhalt: number;
}

/** Nachbarschaft eines Teils: Dreiecke je Punkt hintereinander */
class Netz {
  readonly t: Pruefteil;
  readonly nP: number;
  readonly nD: number;
  readonly anfang: Uint32Array;
  readonly stern: Uint32Array;
  constructor(t: Pruefteil) {
    this.t = t;
    this.nP = t.positionen.length / 3;
    this.nD = Math.floor(t.indizes.length / 3);
    const anfang = new Uint32Array(this.nP + 1);
    const idx = t.indizes;
    for (let i = 0; i < this.nD * 3; i++) anfang[idx[i] + 1]++;
    for (let v = 0; v < this.nP; v++) anfang[v + 1] += anfang[v];
    const stern = new Uint32Array(this.nD * 3);
    const frei = anfang.slice(0, this.nP);
    for (let d = 0; d < this.nD; d++) for (let k = 0; k < 3; k++) stern[frei[idx[d * 3 + k]]++] = d;
    this.anfang = anfang;
    this.stern = stern;
  }
  /** Wie viele Dreiecke haben die Kante a–b? */
  anKante(a: number, b: number): number {
    const { anfang, stern } = this;
    const idx = this.t.indizes;
    let n = 0;
    for (let i = anfang[a]; i < anfang[a + 1]; i++) {
      const d = stern[i] * 3;
      if (idx[d] === b || idx[d + 1] === b || idx[d + 2] === b) n++;
    }
    return n;
  }
}

function umriss(t: Pruefteil, punkte: Iterable<number>): { lo: P3; hi: P3; mitte: P3; radius: number } {
  const lo: P3 = [Infinity, Infinity, Infinity];
  const hi: P3 = [-Infinity, -Infinity, -Infinity];
  const p = t.positionen;
  for (const v of punkte)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p[v * 3 + k]);
      hi[k] = Math.max(hi[k], p[v * 3 + k]);
    }
  return {
    lo,
    hi,
    mitte: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2],
    radius: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2,
  };
}

function* eckenVon(t: Pruefteil, dreiecke: Iterable<number>) {
  for (const d of dreiecke) for (let k = 0; k < 3; k++) yield t.indizes[d * 3 + k];
}

function flaecheVon(t: Pruefteil, d: number): number {
  const p = t.positionen;
  const a = t.indizes[d * 3] * 3,
    b = t.indizes[d * 3 + 1] * 3,
    c = t.indizes[d * 3 + 2] * 3;
  const ux = p[b] - p[a],
    uy = p[b + 1] - p[a + 1],
    uz = p[b + 2] - p[a + 2];
  const vx = p[c] - p[a],
    vy = p[c + 1] - p[a + 1],
    vz = p[c + 2] - p[a + 2];
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
}

/** Beitrag des Dreiecks zum Rauminhalt */
function inhaltVon(t: Pruefteil, d: number): number {
  const p = t.positionen;
  const a = t.indizes[d * 3] * 3,
    b = t.indizes[d * 3 + 1] * 3,
    c = t.indizes[d * 3 + 2] * 3;
  return (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
}

// ------------------------------------------------------------ Löcher, Zacken, Krümel (je Teil)

function stueckeVon(n: Netz): { stuecke: Stueck[]; je: Int32Array } {
  const { t, nD } = n;
  const g = new Gruppen(n.nP);
  for (let d = 0; d < nD; d++) {
    g.verbinden(t.indizes[d * 3], t.indizes[d * 3 + 1]);
    g.verbinden(t.indizes[d * 3], t.indizes[d * 3 + 2]);
  }
  const nummer = new Map<number, number>();
  const stuecke: Stueck[] = [];
  const je = new Int32Array(nD);
  for (let d = 0; d < nD; d++) {
    const w = g.von(t.indizes[d * 3]);
    let s = nummer.get(w);
    if (s === undefined) {
      nummer.set(w, (s = stuecke.length));
      stuecke.push({ teil: t, dreiecke: [], flaeche: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], dicht: true, kruemel: false, inhalt: 0 });
    }
    je[d] = s;
    const x = stuecke[s];
    x.dreiecke.push(d);
    x.flaeche += flaecheVon(t, d);
    x.inhalt += inhaltVon(t, d);
    for (let k = 0; k < 3; k++) {
      const v = t.indizes[d * 3 + k] * 3;
      for (let j = 0; j < 3; j++) {
        const w = t.positionen[v + j];
        if (w < x.lo[j]) x.lo[j] = w;
        if (w > x.hi[j]) x.hi[j] = w;
      }
    }
  }
  return { stuecke, je };
}

/** Offene Ränder zu Löchern sammeln. Nebenbei: welche Stücke sind dicht? */
function loecher(n: Netz, stuecke: Stueck[], je: Int32Array): { stellen: Stelle[]; offen: Uint8Array } {
  const { t } = n;
  const idx = t.indizes;
  const p = t.positionen;
  const offen = new Uint8Array(n.nP);
  const kanten: number[] = []; // a, b, Dreieck
  for (let d = 0; d < n.nD; d++)
    for (let k = 0; k < 3; k++) {
      const a = idx[d * 3 + k];
      const b = idx[d * 3 + ((k + 1) % 3)];
      if (a === b) continue;
      const zahl = n.anKante(a, b);
      if (zahl !== 2) stuecke[je[d]].dicht = false;
      if (zahl === 1) {
        kanten.push(a, b, d);
        offen[a] = offen[b] = 1;
      }
    }
  if (!kanten.length) return { stellen: [], offen };
  const raender = new Map<number, { dreiecke: Set<number>; punkte: Set<number>; umfang: number }>();
  const g = new Gruppen(n.nP);
  for (let i = 0; i < kanten.length; i += 3) g.verbinden(kanten[i], kanten[i + 1]);
  for (let i = 0; i < kanten.length; i += 3) {
    const w = g.von(kanten[i]);
    let r = raender.get(w);
    if (!r) raender.set(w, (r = { dreiecke: new Set(), punkte: new Set(), umfang: 0 }));
    const a = kanten[i] * 3,
      b = kanten[i + 1] * 3;
    r.dreiecke.add(kanten[i + 2]);
    r.punkte.add(kanten[i]).add(kanten[i + 1]);
    r.umfang += Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]);
  }
  // Naht: Liegt an jedem Randpunkt genau noch einer, sind die Ränder nur nicht verbunden, da ist kein Loch
  const schluessel = (v: number) => `${Math.round(p[v * 3] * 1e3)},${Math.round(p[v * 3 + 1] * 1e3)},${Math.round(p[v * 3 + 2] * 1e3)}`;
  const dort = new Map<string, number>();
  for (const r of raender.values()) for (const v of r.punkte) dort.set(schluessel(v), (dort.get(schluessel(v)) ?? 0) + 1);
  const ganz = umriss(t, t.indizes);
  const stellen: Stelle[] = [];
  for (const r of raender.values()) {
    const d0 = r.dreiecke.values().next().value!;
    if (stuecke[je[d0]].kruemel || r.umfang < 0.6) continue;
    let naht = 0;
    for (const v of r.punkte) if (dort.get(schluessel(v))! > 1) naht++;
    if (naht >= 0.8 * r.punkte.size) continue;
    const u = umriss(t, r.punkte);
    const boden = u.hi[2] - ganz.lo[2] < 1 && u.radius > 0.2 * ganz.radius;
    stellen.push({
      art: 'loch',
      teil: t.nr,
      platte: t.platte,
      dreiecke: [...r.dreiecke],
      mitte: u.mitte,
      radius: u.radius,
      mass: Math.max(r.umfang / Math.PI, 0.1),
      gross: boden || u.radius > 0.4 * ganz.radius,
    });
  }
  return { stellen, offen };
}

/**
 * Lose Krümel: wenig Fläche, nur ein paar Millimeter groß und nicht als Hohlraum ganz im Modell.
 * Größere Stücke sind Absicht (Baum neben Buchstabe); hängen sie in der Luft, meldet das `schwebende`.
 */
function kruemel(t: Pruefteil, stuecke: Stueck[]): Stelle[] {
  if (stuecke.length < 2) return [];
  const groesste = Math.max(...stuecke.map((s) => s.flaeche));
  const klein = stuecke.map((s) => s.flaeche < KRUEMEL_ANTEIL * groesste);
  const lo: P3 = [Infinity, Infinity, Infinity];
  const hi: P3 = [-Infinity, -Infinity, -Infinity];
  stuecke.forEach((s, i) => {
    if (klein[i]) return;
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], s.lo[k]);
      hi[k] = Math.max(hi[k], s.hi[k]);
    }
  });
  const grenze = Math.max(KRUEMEL_MM, KRUEMEL_GROESSE * Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]));
  const aus: Stelle[] = [];
  stuecke.forEach((s, i) => {
    if (Math.max(s.hi[0] - s.lo[0], s.hi[1] - s.lo[1], s.hi[2] - s.lo[2]) > grenze) return;
    if (!klein[i] || (s.dicht && [0, 1, 2].every((k) => s.lo[k] >= lo[k] && s.hi[k] <= hi[k]))) return;
    s.kruemel = true;
    const u = umriss(t, eckenVon(t, s.dreiecke));
    aus.push({ art: 'kruemel', teil: t.nr, platte: t.platte, dreiecke: s.dreiecke, mitte: u.mitte, radius: u.radius, mass: Math.max(u.hi[0] - u.lo[0], u.hi[1] - u.lo[1], u.hi[2] - u.lo[2]) });
  });
  return aus;
}

/**
 * Steht die Spitze `v` einzeln auf einer Fläche? Am Fuß muss die Fläche ringsum abknicken, und sie
 * darf quer nicht flach sein. Die Spitze eines Kegels, eines Baums oder einer Kante gehört zur Form:
 * dort geht es hinter den Nachbarpunkten genauso schräg oder noch steiler nach unten weiter.
 */
function einzelneSpitze(n: Netz, v: number, dreiecke: readonly number[], nachbarn: ReadonlySet<number>, fuss: readonly number[]): boolean {
  const { t, anfang, stern } = n;
  const idx = t.indizes;
  const p = t.positionen;
  const ort = (u: number) => new THREE.Vector3().fromArray(p, u * 3);
  const spitze = ort(v);
  const mitte = new THREE.Vector3(fuss[0], fuss[1], fuss[2]);
  const normale = (d: number) => {
    const a = ort(idx[d * 3]);
    return ort(idx[d * 3 + 1]).sub(a).cross(ort(idx[d * 3 + 2]).sub(a)).normalize();
  };
  let lang = 0;
  let geknickt = 0;
  for (const d of dreiecke) {
    const [a, b] = [0, 1, 2].map((k) => idx[d * 3 + k]).filter((u) => u !== v);
    let nachbar = -1;
    for (let i = anfang[a]; i < anfang[a + 1]; i++) {
      const o = stern[i];
      if (o !== d && [0, 1, 2].some((k) => idx[o * 3 + k] === b)) nachbar = o;
    }
    const l = ort(a).distanceTo(ort(b));
    lang += l;
    if (nachbar < 0) continue;
    const dritter = [0, 1, 2].map((k) => idx[nachbar * 3 + k]).find((u) => u !== a && u !== b);
    if (dritter === undefined) continue;
    const nd = normale(d);
    const nn = normale(nachbar);
    // Am Fuß eines Zackens geht die Fläche von seiner Mitte weg weiter, am Fuß eines Kegels darunter
    const weg = nd.dot(ort(a).add(ort(b)).multiplyScalar(0.5).sub(mitte)) >= 0 ? 1 : -1;
    const vorn = nd.dot(ort(dritter).sub(ort(a))) * weg > 0;
    if (vorn && nd.dot(nn) < Math.cos((ZACKEN_FUSS * Math.PI) / 180)) geknickt += l;
  }
  if (geknickt < 0.7 * lang) return false;
  // Ausdehnung quer zur Achse, in 12 Richtungen
  const achse = spitze.clone().sub(mitte).normalize();
  const e1 = new THREE.Vector3(Math.abs(achse.x) < 0.8 ? 1 : 0, Math.abs(achse.x) < 0.8 ? 0 : 1, 0).cross(achse).normalize();
  const e2 = achse.clone().cross(e1);
  let schmal = Infinity;
  let breit = 0;
  for (let i = 0; i < 12; i++) {
    const r = e1.clone().multiplyScalar(Math.cos((i * Math.PI) / 12)).addScaledVector(e2, Math.sin((i * Math.PI) / 12));
    const s = [...nachbarn].map((u) => ort(u).dot(r));
    const w = Math.max(...s) - Math.min(...s);
    schmal = Math.min(schmal, w);
    breit = Math.max(breit, w);
  }
  return schmal >= ZACKEN_RUND * breit;
}

/**
 * Zacken wie `zackenFinden` in formen.ts: zusammen weniger als 100° Winkel am Punkt, ringsum
 * geschlossen. Hier zählt aber nur eine einzelne Spitze auf einer Fläche (siehe einzelneSpitze).
 */
function zacken(n: Netz, offen: Uint8Array, stuecke: Stueck[], je: Int32Array): Stelle[] {
  const { t, anfang, stern } = n;
  const idx = t.indizes;
  const p = t.positionen;
  const grenze = (ZACKEN_GRAD * Math.PI) / 180;
  const aus: Stelle[] = [];
  for (let v = 0; v < n.nP; v++) {
    const von = anfang[v];
    const bis = anfang[v + 1];
    if (bis - von < 3 || offen[v] || stuecke[je[stern[von]]].kruemel) continue;
    let summe = 0;
    for (let i = von; i < bis && summe < grenze; i++) {
      const d = stern[i] * 3;
      const k = idx[d] === v ? 0 : idx[d + 1] === v ? 1 : 2;
      const a = idx[d + ((k + 1) % 3)] * 3,
        b = idx[d + ((k + 2) % 3)] * 3,
        o = v * 3;
      const ux = p[a] - p[o],
        uy = p[a + 1] - p[o + 1],
        uz = p[a + 2] - p[o + 2];
      const wx = p[b] - p[o],
        wy = p[b + 1] - p[o + 1],
        wz = p[b + 2] - p[o + 2];
      const l = Math.hypot(ux, uy, uz) * Math.hypot(wx, wy, wz);
      if (l > 0) summe += Math.acos(Math.max(-1, Math.min(1, (ux * wx + uy * wy + uz * wz) / l)));
    }
    if (summe >= grenze) continue;
    const dreiecke = [...stern.subarray(von, bis)];
    let geschlossen = true;
    const nachbarn = new Set<number>(eckenVon(t, dreiecke));
    nachbarn.delete(v);
    for (const u of nachbarn) if (n.anKante(v, u) !== 2) geschlossen = false;
    if (!geschlossen) continue;
    // Länge: vom Zacken bis zur Mitte seiner Nachbarn
    const m = [0, 0, 0];
    for (const u of nachbarn) for (let k = 0; k < 3; k++) m[k] += p[u * 3 + k] / nachbarn.size;
    const lang = Math.hypot(p[v * 3] - m[0], p[v * 3 + 1] - m[1], p[v * 3 + 2] - m[2]);
    if (lang < 0.2 || !einzelneSpitze(n, v, dreiecke, nachbarn, m)) continue;
    const u = umriss(t, eckenVon(t, dreiecke));
    aus.push({ art: 'zacken', teil: t.nr, platte: t.platte, dreiecke, mitte: u.mitte, radius: u.radius, mass: lang });
  }
  return aus;
}

// ------------------------------------------------------------ Alles auf einer Platte: Wände und Luft

/** Alle Dreiecke einer Platte in einem Suchbaum */
class Platte {
  readonly bvh: MeshBVH;
  readonly pos: Float32Array;
  readonly idx: Uint32Array;
  /** Teile hintereinander: erstes Dreieck je Teil */
  readonly ab: number[] = [];
  readonly teile: Pruefteil[];
  /** Alle Stücke der Platte und zu welchem jedes Dreieck gehört */
  readonly stuecke: Stueck[];
  readonly je: Int32Array;
  constructor(teile: Pruefteil[], stuecke: Stueck[][]) {
    this.teile = teile;
    this.stuecke = stuecke.flat();
    const nP = teile.reduce((s, t) => s + t.positionen.length, 0);
    const nI = teile.reduce((s, t) => s + t.indizes.length, 0);
    this.pos = new Float32Array(nP);
    this.idx = new Uint32Array(nI);
    let p = 0;
    let i = 0;
    for (const t of teile) {
      this.ab.push(i / 3);
      this.pos.set(t.positionen, p);
      for (let k = 0; k < t.indizes.length; k++) this.idx[i + k] = t.indizes[k] + p / 3;
      p += t.positionen.length;
      i += t.indizes.length;
    }
    this.je = new Int32Array(nI / 3);
    this.stuecke.forEach((s, j) => {
      const ab = this.ab[teile.indexOf(s.teil)];
      for (const d of s.dreiecke) this.je[ab + d] = j;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setIndex(new THREE.BufferAttribute(this.idx, 1));
    this.bvh = new MeshBVH(geo, { indirect: true });
  }

  private static a = new THREE.Vector3();
  private static b = new THREE.Vector3();
  private static c = new THREE.Vector3();
  ecken(d: number, a = Platte.a, b = Platte.b, c = Platte.c): [THREE.Vector3, THREE.Vector3, THREE.Vector3] {
    a.fromArray(this.pos, this.idx[d * 3] * 3);
    b.fromArray(this.pos, this.idx[d * 3 + 1] * 3);
    c.fromArray(this.pos, this.idx[d * 3 + 2] * 3);
    return [a, b, c];
  }
  /** Normale (Länge 1) nach `ziel`; false bei einem Strich ohne Fläche */
  normale(d: number, ziel: THREE.Vector3): boolean {
    const [a, b, c] = this.ecken(d);
    ziel.subVectors(b, a).cross(c.clone().sub(a));
    const l = ziel.length();
    if (l < 1e-12) return false;
    ziel.multiplyScalar(1 / l);
    return true;
  }
}

/** Was „innen“ ist, je Stück: 1 = wie gezeichnet, -1 = umgestülpt */
interface Seiten {
  vorzeichen: Int8Array;
  /** Hohlraum: Nummer des Stücks, in dem er liegt (sonst -1) */
  hohl: Int32Array;
}

/**
 * Für jedes Stück herausfinden, wo innen ist. Ein umgestülptes Stück wird von der anderen Seite
 * gemessen, sonst gälte der Spalt zum Nachbarstück als Wand. Nur ein Hohlraum in einem Stück
 * desselben Teils ist zu Recht umgedreht: dort liegt das Material um ihn herum.
 */
function seitenVon(pl: Platte): Seiten {
  const { stuecke } = pl;
  const vorzeichen = Int8Array.from(stuecke, (s) => (s.inhalt < 0 ? -1 : 1));
  const hohl = new Int32Array(stuecke.length).fill(-1);
  const a = new THREE.Vector3();
  stuecke.forEach((s, i) => {
    const huellen = stuecke
      .map((_, j) => j)
      .filter((j) => {
        const o = stuecke[j];
        return j !== i && o.teil === s.teil && o.inhalt * s.inhalt < 0 && Math.abs(o.inhalt) > Math.abs(s.inhalt) && [0, 1, 2].every((k) => o.lo[k] <= s.lo[k] && o.hi[k] >= s.hi[k]);
      });
    if (!huellen.length) return;
    a.fromArray(s.teil.positionen, s.teil.indizes[s.dreiecke[0] * 3] * 3);
    const zahl = new Map<number, number>();
    for (const t of pl.bvh.raycast(new THREE.Ray(a, new THREE.Vector3(0.0123, 0.0271, 1).normalize()), THREE.DoubleSide)) {
      const j = pl.je[t.faceIndex!];
      zahl.set(j, (zahl.get(j) ?? 0) + 1);
    }
    const drin = huellen.filter((j) => (zahl.get(j) ?? 0) % 2).sort((x, y) => Math.abs(stuecke[x].inhalt) - Math.abs(stuecke[y].inhalt));
    if (!drin.length) return;
    hohl[i] = drin[0];
    vorzeichen[i] = stuecke[drin[0]].inhalt < 0 ? -1 : 1;
  });
  return { vorzeichen, hohl };
}

/**
 * Wie dick ist das Material unter Dreieck d? Ein Strahl nach innen, bis er wieder im Freien ist;
 * dicht aneinanderliegende oder ineinandersteckende Stücke zählen als eins. Infinity = dick genug.
 */
function dickeBei(pl: Platte, d: number, seiten: Seiten): number {
  const ich = pl.je[d];
  const vorzeichen = seiten.vorzeichen[ich];
  const n = new THREE.Vector3();
  if (!pl.normale(d, n)) return Infinity;
  n.multiplyScalar(vorzeichen);
  const [a, b, c] = pl.ecken(d);
  const ort = new THREE.Vector3().add(a).add(b).add(c).multiplyScalar(1 / 3);
  const grenze = Math.abs(n.z) > 0.7 ? FLAECHE_DUENN : WAND_DUENN;
  const strahl = new THREE.Ray(ort, n.clone().negate());
  const treffer = pl.bvh.raycast(strahl, THREE.DoubleSide, 1e-3, grenze + KONTAKT);
  treffer.sort((x, y) => x.distance - y.distance);
  const m = new THREE.Vector3();
  const w = new THREE.Vector3();
  let tiefe = 1;
  let letzter = -1;
  let richtung = 0;
  for (let i = 0; i < treffer.length; i++) {
    const t = treffer[i];
    if (t.faceIndex === d || !pl.normale(t.faceIndex!, m)) continue;
    const er = pl.je[t.faceIndex!];
    const s = m.dot(strahl.direction) * seiten.vorzeichen[er] > 0 ? -1 : 1;
    // Genau durch eine Kante zwischen zwei Dreiecken: nur einmal zählen
    if (Math.abs(t.distance - letzter) < 1e-5 && s === richtung) continue;
    letzter = t.distance;
    richtung = s;
    tiefe += s;
    if (tiefe > 0) continue;
    if (t.distance >= grenze) return Infinity;
    const weiter = treffer[i + 1];
    // Nur wenn es dort wieder hineingeht: genau auf einer Kante gibt es denselben Austritt zweimal
    if (weiter && weiter.distance - t.distance < (pl.je[weiter.faceIndex!] === er ? 0.05 : KONTAKT) && pl.normale(weiter.faceIndex!, w) && w.dot(strahl.direction) * seiten.vorzeichen[pl.je[weiter.faceIndex!]] < 0) continue;
    // Zwei getrennte Stücke nebeneinander sind zusammen keine Wand, nur ein Stück mit seinem Hohlraum
    if (er !== ich && seiten.hohl[er] !== ich && seiten.hohl[ich] !== er) return Infinity;
    // Nur Wände: die andere Seite liegt fast gleich ausgerichtet (nicht die Spitze eines Keils)
    if (m.dot(n) * seiten.vorzeichen[er] > -0.866) return Infinity;
    return verdeckt(pl, d, ort, n, seiten, Math.min(0.01, t.distance / 2)) ? Infinity : t.distance;
  }
  return Infinity;
}

/** Liegt Dreieck d an oder in einem anderen Stück? Dann ist es keine Außenwand. Gemessen ab `zurueck` mm im Material. */
function verdeckt(pl: Platte, d: number, ort: THREE.Vector3, n: THREE.Vector3, seiten: Seiten, zurueck: number): boolean {
  const m = new THREE.Vector3();
  let bilanz = 0;
  for (const t of pl.bvh.raycast(new THREE.Ray(ort.clone().addScaledVector(n, -zurueck), n), THREE.DoubleSide)) {
    if (t.faceIndex === d || !pl.normale(t.faceIndex!, m)) continue;
    const er = pl.je[t.faceIndex!];
    const hinein = m.dot(n) * seiten.vorzeichen[er] < 0;
    if (hinein && t.distance < zurueck + (er === pl.je[d] ? 0.05 : KONTAKT)) return true;
    bilanz += hinein ? -1 : 1;
  }
  return bilanz > 0;
}

function* duenneWaende(pl: Platte, kruemelDreieck: (teil: number, d: number) => boolean, anteil: (x: number) => Pruefstand): Generator<Pruefstand, Stelle[]> {
  const nD = pl.idx.length / 3;
  const schritt = Math.max(1, Math.ceil(nD / MESSUNGEN));
  const seiten = seitenVon(pl);
  const ZELLE = 2;
  interface Zelle {
    teil: number;
    dreiecke: number[];
    flaeche: number;
    dicke: number;
  }
  const zellen = new Map<string, Zelle>();
  const ort = (t: Pruefteil, d: number): P3 => {
    const p = t.positionen;
    const a = t.indizes[d * 3] * 3,
      b = t.indizes[d * 3 + 1] * 3,
      c = t.indizes[d * 3 + 2] * 3;
    return [(p[a] + p[b] + p[c]) / 3, (p[a + 1] + p[b + 1] + p[c + 1]) / 3, (p[a + 2] + p[b + 2] + p[c + 2]) / 3];
  };
  const schluessel = (teil: number, o: P3) => `${teil}/${Math.floor(o[0] / ZELLE)}/${Math.floor(o[1] / ZELLE)}/${Math.floor(o[2] / ZELLE)}`;
  let gemessen = 0;
  for (let i = 0; i < pl.teile.length; i++) {
    const t = pl.teile[i];
    const n = t.indizes.length / 3;
    for (let d = 0; d < n; d += schritt) {
      if (++gemessen % 5000 === 0) yield anteil((pl.ab[i] + d) / nD);
      if (kruemelDreieck(i, d)) continue;
      const dicke = dickeBei(pl, pl.ab[i] + d, seiten);
      if (dicke === Infinity) continue;
      const s = schluessel(i, ort(t, d));
      let z = zellen.get(s);
      if (!z) zellen.set(s, (z = { teil: i, dreiecke: [], flaeche: 0, dicke: Infinity }));
      z.dreiecke.push(d);
      z.flaeche += flaecheVon(t, d) * schritt;
      z.dicke = Math.min(z.dicke, dicke);
    }
  }
  if (!zellen.size) return [];
  // Nur jedes soundsovielte Dreieck gemessen: in den Fundzellen den Rest nachholen, damit die Stelle ganz markiert ist
  if (schritt > 1) {
    yield anteil(1);
    for (const z of zellen.values()) {
      z.dreiecke = [];
      z.flaeche = 0;
    }
    let nach = 0;
    for (let i = 0; i < pl.teile.length; i++) {
      const t = pl.teile[i];
      const n = t.indizes.length / 3;
      for (let d = 0; d < n; d++) {
        const z = zellen.get(schluessel(i, ort(t, d)));
        if (!z) continue;
        const misst = nach < 2 * MESSUNGEN;
        if (misst && ++nach % 5000 === 0) yield anteil(1);
        if (!misst || dickeBei(pl, pl.ab[i] + d, seiten) === Infinity) continue;
        z.dreiecke.push(d);
        z.flaeche += flaecheVon(t, d);
      }
    }
  }
  // Zellen zu Stellen: Nachbarzellen und Zellen, deren Dreiecke sich einen Punkt teilen (große Dreiecke)
  const namen = [...zellen.keys()];
  const nr = new Map(namen.map((s, i) => [s, i]));
  const g = new Gruppen(namen.length);
  const anPunkt = new Map<string, number>();
  namen.forEach((s, i) => {
    const [teil, x, y, w] = s.split('/').map(Number);
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (let c = -1; c <= 1; c++) {
          const j = nr.get(`${teil}/${x + a}/${y + b}/${w + c}`);
          if (j !== undefined && j < i) g.verbinden(i, j);
        }
    const z = zellen.get(s)!;
    for (const v of eckenVon(pl.teile[z.teil], z.dreiecke)) {
      const k = `${teil}/${v}`;
      const j = anPunkt.get(k);
      if (j === undefined) anPunkt.set(k, i);
      else g.verbinden(i, j);
    }
  });
  const gruppen = new Map<number, Zelle>();
  namen.forEach((s, i) => {
    const z = zellen.get(s)!;
    const w = g.von(i);
    const x = gruppen.get(w);
    if (!x) gruppen.set(w, { ...z, dreiecke: [...z.dreiecke] });
    else {
      for (const d of z.dreiecke) x.dreiecke.push(d);
      x.flaeche += z.flaeche;
      x.dicke = Math.min(x.dicke, z.dicke);
    }
  });
  const aus: Stelle[] = [];
  for (const z of gruppen.values()) {
    const t = pl.teile[z.teil];
    const u = umriss(t, eckenVon(t, z.dreiecke));
    // Beide Seiten zählen mit; ganz kleine Stellen (Kanten, Ecken) stören beim Drucken nicht
    if (z.flaeche < 6 || u.radius < 1) continue;
    aus.push({ art: 'duenn', teil: t.nr, platte: t.platte, dreiecke: z.dreiecke, mitte: u.mitte, radius: u.radius, mass: z.dicke });
  }
  return aus;
}

/** Stücke, die weder auf der Platte stehen noch an einem Stück hängen, das dort steht */
function* schwebende(pl: Platte, stuecke: Stueck[][], anteil: (x: number) => Pruefstand): Generator<Pruefstand, Stelle[] | null> {
  const alle = stuecke.flat().filter((s) => !s.kruemel);
  const unten = (s: Stueck) => s.lo[2] <= PLATTE_NAH;
  const offen = alle.map((_, i) => i).filter((i) => !unten(alle[i]));
  if (!offen.length) return [];
  if (offen.length > 400) return null;
  const je = new Int32Array(pl.idx.length / 3).fill(-1);
  alle.forEach((s, i) => {
    const ab = pl.ab[pl.teile.indexOf(s.teil)];
    for (const d of s.dreiecke) je[ab + d] = i;
  });
  const g = new Gruppen(alle.length);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const eigen = { tri: null as ExtendedTriangle | null };
  const box = new THREE.Box3();
  const nah = (s: Stueck, o: Stueck) => [0, 1, 2].every((k) => s.lo[k] <= o.hi[k] + KONTAKT && s.hi[k] >= o.lo[k] - KONTAKT);
  let fertig = 0;
  for (const i of offen) {
    yield anteil(fertig++ / offen.length);
    const s = alle[i];
    const nachbarn = alle.map((_, j) => j).filter((j) => j !== i && nah(s, alle[j]));
    if (!nachbarn.length) continue;
    const ab = pl.ab[pl.teile.indexOf(s.teil)];
    // Nur Dreiecke, die in der Nähe eines anderen Stücks liegen
    let wahl = s.dreiecke.filter((d) => {
      pl.ecken(ab + d, a, b, c);
      box.setFromPoints([a, b, c]).expandByScalar(KONTAKT);
      return nachbarn.some((j) => box.min.x <= alle[j].hi[0] && box.max.x >= alle[j].lo[0] && box.min.y <= alle[j].hi[1] && box.max.y >= alle[j].lo[1] && box.min.z <= alle[j].hi[2] && box.max.z >= alle[j].lo[2]);
    });
    if (wahl.length > 20_000) {
      const jedes = Math.ceil(wahl.length / 20_000);
      wahl = wahl.filter((_, k) => k % jedes === 0);
    }
    let runde = 0;
    for (const d of wahl) {
      if (++runde % 2000 === 0) yield anteil(fertig / offen.length);
      pl.ecken(ab + d, a, b, c);
      box.setFromPoints([a, b, c]).expandByScalar(KONTAKT);
      const x = a.clone();
      const y = b.clone();
      const z = c.clone();
      eigen.tri = null;
      pl.bvh.shapecast({
        intersectsBounds: (k) => k.intersectsBox(box),
        intersectsTriangle: (tri, t) => {
          const j = je[t];
          if (j < 0 || j === i || g.von(j) === g.von(i)) return false;
          if (!eigen.tri) {
            eigen.tri = tri.clone() as ExtendedTriangle;
            eigen.tri.a.copy(x);
            eigen.tri.b.copy(y);
            eigen.tri.c.copy(z);
            (eigen.tri as unknown as { needsUpdate: boolean }).needsUpdate = true;
          }
          if (tri.distanceToTriangle(eigen.tri) <= KONTAKT) g.verbinden(i, j);
          return false;
        },
      });
    }
    // Ganz im Inneren eines anderen Stücks (Hohlraum, eingesetztes Teil)
    const rest = nachbarn.filter((j) => g.von(j) !== g.von(i));
    if (rest.length) {
      pl.ecken(ab + s.dreiecke[0], a, b, c);
      const strahl = new THREE.Ray(a.clone().add(b).add(c).multiplyScalar(1 / 3), new THREE.Vector3(0.0123, 0.0271, 1).normalize());
      const zahl = new Map<number, number>();
      for (const t of pl.bvh.raycast(strahl, THREE.DoubleSide)) {
        const j = je[t.faceIndex!];
        if (j >= 0 && j !== i) zahl.set(j, (zahl.get(j) ?? 0) + 1);
      }
      for (const [j, n] of zahl) if (n % 2) g.verbinden(i, j);
    }
  }
  const steht = new Set<number>();
  alle.forEach((s, i) => unten(s) && steht.add(g.von(i)));
  // Was zusammenhängt, ist eine Stelle
  const gruppen = new Map<number, number[]>();
  for (const i of offen) {
    const w = g.von(i);
    if (!steht.has(w)) gruppen.set(w, [...(gruppen.get(w) ?? []), i]);
  }
  const aus: Stelle[] = [];
  for (const gruppe of gruppen.values()) {
    // Mehrere Teile: gezeigt wird das größte
    const s = gruppe.map((i) => alle[i]).sort((x, y) => y.flaeche - x.flaeche)[0];
    const t = s.teil;
    const u = umriss(t, eckenVon(t, s.dreiecke));
    const ganz = alle.every((x, i) => x.teil.objekt !== t.objekt || gruppe.includes(i));
    aus.push({ art: 'schwebt', teil: t.nr, platte: t.platte, dreiecke: s.dreiecke, mitte: u.mitte, radius: u.radius, mass: Math.min(...gruppe.map((i) => alle[i].lo[2])), ganz });
  }
  return aus;
}

// ------------------------------------------------------------ Ablauf

export interface Pruefwahl {
  /** Nur diese Arten (sonst alle) */
  nur?: readonly Mangel[];
}

export function* pruefen(teile: Pruefteil[], wahl: Pruefwahl = {}): Generator<Pruefstand, Pruefergebnis> {
  const will = (m: Mangel) => !wahl.nur || wahl.nur.includes(m);
  const stellen: Stelle[] = [];
  const ohne: Mangel[] = [];
  const gut = teile.filter((t) => t.indizes.length >= 3);
  const stuecke = new Map<Pruefteil, Stueck[]>();
  const jeDreieck = new Map<Pruefteil, Int32Array>();
  const gesamt = gut.reduce((s, t) => s + t.indizes.length, 0) || 1;
  let fertig = 0;
  for (const t of gut) {
    yield { text: 'Ich suche Löcher, Zacken und Krümel …', anteil: (0.35 * fertig) / gesamt };
    const n = new Netz(t);
    const { stuecke: st, je } = stueckeVon(n);
    stuecke.set(t, st);
    jeDreieck.set(t, je);
    yield { text: 'Ich suche Löcher, Zacken und Krümel …', anteil: (0.35 * (fertig + t.indizes.length / 2)) / gesamt };
    // Erst die Ränder (sagt auch, welche Stücke dicht sind), dann Krümel, dann Löcher ohne die der Krümel
    const vorlaeufig = loecher(n, st, je);
    const kr = kruemel(t, st);
    const lo = vorlaeufig.stellen.filter((l) => !st[je[l.dreiecke[0]]].kruemel);
    if (will('kruemel')) stellen.push(...kr);
    if (will('loch')) stellen.push(...lo);
    if (will('zacken')) stellen.push(...zacken(n, vorlaeufig.offen, st, je));
    fertig += t.indizes.length;
  }
  if (will('duenn') || will('schwebt')) {
    const platten = new Map<number, Pruefteil[]>();
    for (const t of gut) platten.set(t.platte, [...(platten.get(t.platte) ?? []), t]);
    let k = 0;
    for (const liste of platten.values()) {
      const von = 0.35 + (0.65 * k) / platten.size;
      const bis = 0.35 + (0.65 * (k + 1)) / platten.size;
      k++;
      const brauchtBaum = will('duenn') || liste.some((t) => stuecke.get(t)!.some((s) => !s.kruemel && s.lo[2] > PLATTE_NAH));
      if (!brauchtBaum) continue;
      yield { text: 'Ich messe, wie dick die Wände sind …', anteil: von };
      const pl = new Platte(liste, liste.map((t) => stuecke.get(t)!));
      if (will('duenn')) {
        const ist = (i: number, d: number) => stuecke.get(liste[i])![jeDreieck.get(liste[i])![d]].kruemel;
        stellen.push(...(yield* duenneWaende(pl, ist, (x) => ({ text: 'Ich messe, wie dick die Wände sind …', anteil: von + (bis - von) * (0.2 + 0.5 * x) }))));
      }
      if (will('schwebt')) {
        const r = yield* schwebende(pl, liste.map((t) => stuecke.get(t)!), (x) => ({ text: 'Ich suche Stücke, die in der Luft hängen …', anteil: von + (bis - von) * (0.7 + 0.3 * x) }));
        if (r) stellen.push(...r);
        else ohne.push('schwebt');
      }
    }
  }
  // Die wichtigsten zuerst: große Löcher, lange Zacken, dicke Krümel, aber die dünnste Wand
  const anzahl = Object.fromEntries(MAENGEL.map((m) => [m, 0])) as Record<Mangel, number>;
  const sortiert: Stelle[] = [];
  for (const m of MAENGEL) {
    const l = stellen.filter((s) => s.art === m).sort((a, b) => (m === 'duenn' ? a.mass - b.mass : b.mass - a.mass));
    anzahl[m] = l.length;
    sortiert.push(...l.slice(0, MAX_STELLEN));
  }
  return { stellen: sortiert, anzahl, ohne };
}

/** Alles am Stück (Tests, oder wenn kein Hintergrund-Rechner da ist) */
export function pruefenGanz(teile: Pruefteil[], wahl: Pruefwahl = {}): Pruefergebnis {
  const g = pruefen(teile, wahl);
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}

// ------------------------------------------------------------ Zum Beheben

/**
 * Welche Dreiecke werden für „Beheben“ angemalt? Loch und Zacken mit etwas heiler Fläche ringsum,
 * damit die Reparatur daran anschließen kann, alles andere genau so wie gefunden.
 */
export function zumAnmalen(f: Pick<Formung, 'nD' | 'ecken' | 'sterne'>, s: Stelle): number[] {
  let menge = new Set(s.dreiecke.filter((d) => d < f.nD));
  if (s.art !== 'loch' && s.art !== 'zacken') return [...menge];
  for (let ring = 0; ring < 2; ring++) {
    const punkte = new Set<number>();
    for (const d of menge) for (const v of f.ecken(d)) punkte.add(v);
    menge = f.sterne(punkte);
  }
  return [...menge];
}

/**
 * Von wo sieht man die Stelle? Von da, wohin ihre Fläche zeigt. Hebt sich das auf (dünner Fetzen mit zwei
 * Seiten) oder zeigt sie nach unten, dann von außen: von der Mitte des Teils durch die Stelle, etwas von
 * oben. null, wenn sie mitten im Teil liegt.
 */
export function blickrichtung(t: Pick<Pruefteil, 'positionen' | 'indizes'>, s: Pick<Stelle, 'dreiecke' | 'mitte'>): P3 | null {
  const n: P3 = [0, 0, 0];
  let summe = 0;
  const p = t.positionen;
  for (const d of s.dreiecke) {
    const [a, b, c] = [0, 1, 2].map((k) => t.indizes[d * 3 + k] * 3);
    const u = [0, 1, 2].map((k) => p[b + k] - p[a + k]);
    const v = [0, 1, 2].map((k) => p[c + k] - p[a + k]);
    const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    summe += Math.hypot(x[0], x[1], x[2]);
    for (let k = 0; k < 3; k++) n[k] += x[k];
  }
  const l = Math.hypot(n[0], n[1], n[2]);
  if (l > 0.3 * summe && n[2] > -0.7 * l) return [n[0] / l, n[1] / l, n[2] / l];
  const lo = [Infinity, Infinity];
  const hi = [-Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let k = 0; k < 2; k++) {
      lo[k] = Math.min(lo[k], p[i + k]);
      hi[k] = Math.max(hi[k], p[i + k]);
    }
  const x = s.mitte[0] - (lo[0] + hi[0]) / 2;
  const y = s.mitte[1] - (lo[1] + hi[1]) / 2;
  const w = Math.hypot(x, y);
  if (w < 0.01 * Math.hypot(hi[0] - lo[0], hi[1] - lo[1])) return null;
  const oben = 0.5;
  const ganz = Math.hypot(1, oben);
  return [x / w / ganz, y / w / ganz, oben / ganz];
}

/** Ein Dreieck der Stelle: Mitte, Richtung und Fläche */
export interface Sichtprobe {
  mitte: P3;
  n: P3;
  flaeche: number;
}

/** Die größten Dreiecke der Stelle, um zu prüfen, ob man sie sieht */
export function sichtproben(t: Pick<Pruefteil, 'positionen' | 'indizes'>, s: Pick<Stelle, 'dreiecke'>, hoechstens = 40): Sichtprobe[] {
  const p = t.positionen;
  const aus: Sichtprobe[] = [];
  for (const d of s.dreiecke) {
    const [a, b, c] = [0, 1, 2].map((k) => t.indizes[d * 3 + k] * 3);
    const u = [0, 1, 2].map((k) => p[b + k] - p[a + k]);
    const v = [0, 1, 2].map((k) => p[c + k] - p[a + k]);
    const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(x[0], x[1], x[2]);
    if (l < 1e-9) continue;
    aus.push({ mitte: [0, 1, 2].map((k) => (p[a + k] + p[b + k] + p[c + k]) / 3) as P3, n: [x[0] / l, x[1] / l, x[2] / l], flaeche: l / 2 });
  }
  return aus.sort((a, b) => b.flaeche - a.flaeche).slice(0, hoechstens);
}

/**
 * Von wo sieht man am meisten von der Stelle? Probiert `wunsch` und Blicke ringsum von schräg oben;
 * bei fast gleicher Sicht gewinnt, was näher an `wunsch` liegt. `verstellt`: Ist von diesem Punkt aus in
 * diese Richtung etwas im Weg?
 */
export function besteSicht(proben: readonly Sichtprobe[], wunsch: P3, verstellt: (von: P3, richtung: P3) => boolean): P3 {
  const blicke: P3[] = [wunsch];
  for (const hoch of [25, 55])
    for (let i = 0; i < 12; i++) {
      const [w, h] = [(i * Math.PI) / 6, (hoch * Math.PI) / 180];
      blicke.push([Math.cos(w) * Math.cos(h), Math.sin(w) * Math.cos(h), Math.sin(h)]);
    }
  const ganz = proben.reduce((s, p) => s + p.flaeche, 0) || 1;
  let beste = { wert: -Infinity, blick: wunsch };
  for (const b of blicke) {
    let sicht = 0;
    for (const { mitte, n, flaeche } of proben) {
      const zu = n[0] * b[0] + n[1] * b[1] + n[2] * b[2];
      // Ein Hauch vor der Fläche starten, sonst trifft der Strahl sie selbst
      if (zu > 0.05 && !verstellt([mitte[0] + n[0] * 1e-3, mitte[1] + n[1] * 1e-3, mitte[2] + n[2] * 1e-3], b)) sicht += zu * flaeche;
    }
    const wert = sicht / ganz + 0.15 * (b[0] * wunsch[0] + b[1] * wunsch[1] + b[2] * wunsch[2]);
    if (wert > beste.wert) beste = { wert, blick: b };
  }
  return beste.blick;
}

// ------------------------------------------------------------ Worte

const mm = (x: number) => `${x < 9.95 ? x.toFixed(1).replace('.', ',') : Math.round(x)} mm`;

/** „Loch, 4,2 mm breit“ */
export function stellenText(s: Stelle): string {
  switch (s.art) {
    case 'loch':
      return s.gross ? 'Großes Loch, hier ist es offen' : `Loch, ${mm(s.mass)} breit`;
    case 'zacken':
      return `Zacken, steht ${mm(s.mass)} heraus`;
    case 'kruemel':
      return `Loser Krümel, ${mm(s.mass)} groß`;
    case 'duenn':
      return `Dünne Wand, nur ${mm(Math.max(0.1, s.mass))} dick`;
    case 'schwebt':
      return s.ganz ? `Hängt ${mm(s.mass)} über der Platte` : `Loses Stück, hängt ${mm(s.mass)} hoch in der Luft`;
  }
}

const MEHRZAHL: Record<Mangel, [string, string]> = {
  loch: ['Loch', 'Löcher'],
  zacken: ['Zacken', 'Zacken'],
  kruemel: ['loser Krümel', 'lose Krümel'],
  duenn: ['dünne Wand', 'dünne Wände'],
  schwebt: ['Stück in der Luft', 'Stücke in der Luft'],
};

/** „2 Löcher, 1 Zacken und 1 dünne Wand“ ('' = nichts gefunden) */
export function zaehlText(anzahl: Record<Mangel, number>): string {
  const l = MAENGEL.filter((m) => anzahl[m] > 0).map((m) => `${anzahl[m]} ${MEHRZAHL[m][anzahl[m] === 1 ? 0 : 1]}`);
  return l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} und ${l[l.length - 1]}`;
}
