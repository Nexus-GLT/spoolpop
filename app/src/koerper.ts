// Standardformen (Werkzeug „Körper“): Quader, Zylinder, Kugel, Kegel, Ring, Pyramide und Text
// als geschlossene Netze.
//
// Jeder Körper steht mit der Mitte seiner Grundfläche im Ursprung, die Achse zeigt nach +z.
// Die Netze sind verschweißt (jede Kante gehört zu genau zwei Dreiecken) und zeigen nach
// außen, damit Malen, Bereich, Formen, Teilen und der Export damit umgehen wie mit jedem
// anderen Teil. Kanten etwa 1,5–4 mm lang, damit Pinsel und Bereich genug Punkte finden.

import { textNetz } from './textkoerper.ts';

export type KoerperArt = 'quader' | 'zylinder' | 'kugel' | 'kegel' | 'ring' | 'pyramide' | 'text';

export interface KoerperMasse {
  /** Quader, Pyramide: Breite (x), Tiefe (y), Höhe (z) */
  breite: number;
  tiefe: number;
  hoehe: number;
  /** Zylinder, Kugel, Kegel unten, Ring außen */
  durchmesser: number;
  /** Kegel oben (0 = Spitze) */
  oben: number;
  /** Ring innen */
  innen: number;
  /** Text: Höhe der Großbuchstaben und wie weit er heraussteht */
  schrift: number;
  dicke: number;
}

export interface Netz {
  pos: Float32Array;
  idx: Uint32Array;
}

export const KOERPER_NAMEN: Record<KoerperArt, string> = {
  quader: 'Würfel',
  zylinder: 'Zylinder',
  kugel: 'Kugel',
  kegel: 'Kegel',
  ring: 'Ring',
  pyramide: 'Pyramide',
  text: 'Text',
};

/** Kleinste Maße in mm (darunter druckt der H2C nichts Sinnvolles) */
export const KLEINSTES_MASS = 0.4;
/** Größte Maße in mm (Druckraum des H2C) */
export const GROESSTES_MASS = 320;

/** Sammelt Punkte und verschweißt gleiche (auf 1/1000 mm) */
class Bauer {
  pos: number[] = [];
  idx: number[] = [];
  private schon = new Map<string, number>();

  punkt(x: number, y: number, z: number): number {
    const k = `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
    let i = this.schon.get(k);
    if (i === undefined) {
      i = this.pos.length / 3;
      this.pos.push(x, y, z);
      this.schon.set(k, i);
    }
    return i;
  }

  dreieck(a: number, b: number, c: number) {
    if (a === b || b === c || a === c) return;
    this.idx.push(a, b, c);
  }

  /** Viereck a-b-c-d (gegen den Uhrzeigersinn von außen gesehen) */
  viereck(a: number, b: number, c: number, d: number) {
    this.dreieck(a, b, c);
    this.dreieck(a, c, d);
  }

  netz(): Netz {
    return { pos: new Float32Array(this.pos), idx: new Uint32Array(this.idx) };
  }
}

const stueckeFuer = (laenge: number, ziel: number, max: number) => Math.max(1, Math.min(max, Math.ceil(laenge / ziel - 1e-6)));

/** Quader mit Rastern auf allen sechs Seiten, Grundfläche mittig im Ursprung */
export function quader(b: number, t: number, h: number): Netz {
  const z = new Bauer();
  const ziel = Math.max(2, Math.max(b, t, h) / 40);
  const n = [stueckeFuer(b, ziel, 60), stueckeFuer(t, ziel, 60), stueckeFuer(h, ziel, 60)];
  const masse = [b, t, h];
  const start = [-b / 2, -t / 2, 0];
  // Je Seite: feste Achse, Wert, zwei laufende Achsen (Reihenfolge so, dass die Normale nach außen zeigt)
  const seiten: [number, number, number, number][] = [
    [0, 0, 2, 1], // links (x = min): Normale −x
    [0, 1, 1, 2], // rechts (x = max): +x
    [1, 0, 0, 2], // vorne (y = min): −y
    [1, 1, 2, 0], // hinten (y = max): +y
    [2, 0, 1, 0], // unten (z = 0): −z
    [2, 1, 0, 1], // oben (z = h): +z
  ];
  for (const [fest, seite, u, v] of seiten) {
    const ids: number[][] = [];
    for (let i = 0; i <= n[u]; i++) {
      const reihe: number[] = [];
      for (let j = 0; j <= n[v]; j++) {
        const p = [0, 0, 0];
        p[fest] = start[fest] + seite * masse[fest];
        p[u] = start[u] + (masse[u] * i) / n[u];
        p[v] = start[v] + (masse[v] * j) / n[v];
        reihe.push(z.punkt(p[0], p[1], p[2]));
      }
      ids.push(reihe);
    }
    for (let i = 0; i < n[u]; i++) for (let j = 0; j < n[v]; j++) z.viereck(ids[i][j], ids[i + 1][j], ids[i + 1][j + 1], ids[i][j + 1]);
  }
  return z.netz();
}

/**
 * Kegelstumpf (oben = unten: Zylinder, oben = 0: Kegel mit Spitze). Deckel als Ringe bis zur
 * Mitte, damit keine langen Splitter entstehen.
 */
export function kegelstumpf(dUnten: number, dOben: number, h: number): Netz {
  const z = new Bauer();
  const r0 = dUnten / 2;
  const r1 = dOben / 2;
  const rMax = Math.max(r0, r1);
  const ziel = Math.max(1.5, (2 * Math.PI * rMax) / 160);
  const n = Math.max(24, Math.min(160, Math.ceil((2 * Math.PI * rMax) / ziel / 4) * 4));
  const schraeg = Math.hypot(h, r0 - r1);
  const m = stueckeFuer(schraeg, Math.max(ziel, schraeg / 60), 60);
  const ring = (r: number, hz: number) => {
    const ids: number[] = [];
    for (let k = 0; k < n; k++) {
      const w = (2 * Math.PI * k) / n;
      ids.push(r <= 1e-6 ? z.punkt(0, 0, hz) : z.punkt(r * Math.cos(w), r * Math.sin(w), hz));
    }
    return ids;
  };
  // Mantel
  const ringe: number[][] = [];
  for (let i = 0; i <= m; i++) ringe.push(ring(r0 + ((r1 - r0) * i) / m, (h * i) / m));
  for (let i = 0; i < m; i++)
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      z.viereck(ringe[i][k], ringe[i][k1], ringe[i + 1][k1], ringe[i + 1][k]);
    }
  // Deckel: Ringe nach innen, der innerste als Fächer
  const deckel = (r: number, hz: number, oben: boolean) => {
    if (r <= 1e-6) return;
    const s = stueckeFuer(r, Math.max(ziel, r / 30), 30);
    let aussen = ring(r, hz);
    for (let j = s - 1; j >= 0; j--) {
      const innen = ring((r * j) / s, hz);
      for (let k = 0; k < n; k++) {
        const k1 = (k + 1) % n;
        if (oben) z.viereck(aussen[k], aussen[k1], innen[k1], innen[k]);
        else z.viereck(aussen[k1], aussen[k], innen[k], innen[k1]);
      }
      aussen = innen;
    }
  };
  deckel(r0, 0, false);
  deckel(r1, h, true);
  return z.netz();
}

/** Ring (Rohrstück): Außen- und Innendurchmesser, Höhe. Ohne Loch wird es ein Zylinder. */
export function ring(dAussen: number, dInnen: number, h: number): Netz {
  const r0 = dAussen / 2;
  const r1 = Math.min(dInnen / 2, r0 - KLEINSTES_MASS / 2);
  if (r1 < KLEINSTES_MASS / 2) return kegelstumpf(dAussen, dAussen, h);
  const z = new Bauer();
  const ziel = Math.max(1.5, (2 * Math.PI * r0) / 160);
  const n = Math.max(24, Math.min(160, Math.ceil((2 * Math.PI * r0) / ziel / 4) * 4));
  const m = stueckeFuer(h, Math.max(ziel, h / 60), 60);
  const s = stueckeFuer(r0 - r1, Math.max(ziel, (r0 - r1) / 30), 30);
  const kreis = (r: number, hz: number) => {
    const ids: number[] = [];
    for (let k = 0; k < n; k++) {
      const w = (2 * Math.PI * k) / n;
      ids.push(z.punkt(r * Math.cos(w), r * Math.sin(w), hz));
    }
    return ids;
  };
  // Wände: außen nach außen, innen zur Achse
  for (const [r, aussen] of [
    [r0, true],
    [r1, false],
  ] as const) {
    let unten = kreis(r, 0);
    for (let i = 1; i <= m; i++) {
      const oben = kreis(r, (h * i) / m);
      for (let k = 0; k < n; k++) {
        const k1 = (k + 1) % n;
        if (aussen) z.viereck(unten[k], unten[k1], oben[k1], oben[k]);
        else z.viereck(unten[k1], unten[k], oben[k], oben[k1]);
      }
      unten = oben;
    }
  }
  // Deckel oben und unten: Ringe von außen nach innen
  for (const [hz, oben] of [
    [h, true],
    [0, false],
  ] as const) {
    let aussen = kreis(r0, hz);
    for (let j = 1; j <= s; j++) {
      const innen = kreis(r0 - ((r0 - r1) * j) / s, hz);
      for (let k = 0; k < n; k++) {
        const k1 = (k + 1) % n;
        if (oben) z.viereck(aussen[k], aussen[k1], innen[k1], innen[k]);
        else z.viereck(aussen[k1], aussen[k], innen[k], innen[k1]);
      }
      aussen = innen;
    }
  }
  return z.netz();
}

/** Pyramide mit rechteckiger Grundfläche (Breite x, Tiefe y), Spitze über der Mitte */
export function pyramide(b: number, t: number, h: number): Netz {
  const z = new Bauer();
  const ziel = Math.max(2, Math.max(b, t, h) / 40);
  const nb = stueckeFuer(b, ziel, 60);
  const nt = stueckeFuer(t, ziel, 60);
  const m = stueckeFuer(Math.hypot(h, Math.max(b, t) / 2), ziel, 60);
  // Boden (Normale −z), Raster wie beim Quader
  const boden: number[][] = [];
  for (let i = 0; i <= nt; i++) {
    const reihe: number[] = [];
    for (let j = 0; j <= nb; j++) reihe.push(z.punkt(-b / 2 + (b * j) / nb, -t / 2 + (t * i) / nt, 0));
    boden.push(reihe);
  }
  for (let i = 0; i < nt; i++) for (let j = 0; j < nb; j++) z.viereck(boden[i][j], boden[i + 1][j], boden[i + 1][j + 1], boden[i][j + 1]);
  // Rand auf Höhe i/m (gegen den Uhrzeigersinn von oben), zur Spitze hin kleiner
  const rand = (i: number) => {
    const f = 1 - i / m;
    const hz = (h * i) / m;
    const ids: number[] = [];
    const p = (x: number, y: number) => ids.push(z.punkt(x * f, y * f, hz));
    for (let j = 0; j < nb; j++) p(-b / 2 + (b * j) / nb, -t / 2);
    for (let j = 0; j < nt; j++) p(b / 2, -t / 2 + (t * j) / nt);
    for (let j = 0; j < nb; j++) p(b / 2 - (b * j) / nb, t / 2);
    for (let j = 0; j < nt; j++) p(-b / 2, t / 2 - (t * j) / nt);
    return ids;
  };
  let unten = rand(0);
  for (let i = 1; i <= m; i++) {
    const oben = rand(i);
    const n = unten.length;
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      z.viereck(unten[k], unten[k1], oben[k1], oben[k]);
    }
    unten = oben;
  }
  return z.netz();
}

/** Kugel aus einem verfeinerten Ikosaeder, unterster Punkt im Ursprung */
export function kugel(d: number): Netz {
  const r = d / 2;
  const g = (1 + Math.sqrt(5)) / 2;
  let pos: number[][] = [
    [-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0],
    [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g],
    [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1],
  ].map((p) => normiert(p));
  let dr: number[][] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  // Kantenlänge eines Ikosaeders ≈ 1,05 r, jede Stufe halbiert sie
  const stufen = Math.max(3, Math.min(5, Math.ceil(Math.log2((1.05 * r) / 1.8))));
  for (let s = 0; s < stufen; s++) {
    const mitte = new Map<string, number>();
    const mittel = (a: number, b: number) => {
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      let i = mitte.get(k);
      if (i === undefined) {
        i = pos.length;
        pos.push(normiert([pos[a][0] + pos[b][0], pos[a][1] + pos[b][1], pos[a][2] + pos[b][2]]));
        mitte.set(k, i);
      }
      return i;
    };
    const neu: number[][] = [];
    for (const [a, b, c] of dr) {
      const ab = mittel(a, b);
      const bc = mittel(b, c);
      const ca = mittel(c, a);
      neu.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    dr = neu;
  }
  pos = pos.map(([x, y, zz]) => [x * r, y * r, zz * r + r]);
  return { pos: new Float32Array(pos.flat()), idx: new Uint32Array(dr.flat()) };
}

function normiert(p: number[]) {
  const l = Math.hypot(p[0], p[1], p[2]);
  return [p[0] / l, p[1] / l, p[2] / l];
}

/** Leeres Netz (Text ohne Buchstaben) */
const LEER: Netz = { pos: new Float32Array(0), idx: new Uint32Array(0) };

/** Netz einer Standardform in ihren eigenen Koordinaten (`text` nur für den Körper „Text“) */
export function koerperNetz(art: KoerperArt, m: KoerperMasse, text = ''): Netz {
  const g = (v: number) => Math.max(KLEINSTES_MASS, v);
  switch (art) {
    case 'ring':
      return ring(g(m.durchmesser), Math.max(0, m.innen), g(m.hoehe));
    case 'pyramide':
      return pyramide(g(m.breite), g(m.tiefe), g(m.hoehe));
    case 'text':
      return textNetz(text, g(m.schrift), g(m.dicke)) ?? LEER;
    case 'quader':
      return quader(g(m.breite), g(m.tiefe), g(m.hoehe));
    case 'zylinder':
      return kegelstumpf(g(m.durchmesser), g(m.durchmesser), g(m.hoehe));
    case 'kegel':
      return kegelstumpf(g(m.durchmesser), Math.max(0, Math.min(m.oben, 4 * g(m.durchmesser))), g(m.hoehe));
    case 'kugel':
      return kugel(g(m.durchmesser));
  }
}

/** Höhe des Körpers entlang seiner Achse */
export function koerperHoehe(art: KoerperArt, m: KoerperMasse): number {
  if (art === 'text') return Math.max(KLEINSTES_MASS, m.dicke);
  return art === 'kugel' ? Math.max(KLEINSTES_MASS, m.durchmesser) : Math.max(KLEINSTES_MASS, m.hoehe);
}

/** Halbe Breite der Grundfläche (für das Einsinken auf gewölbten Flächen); Text: aus dem Netz */
export function koerperFuss(art: KoerperArt, m: KoerperMasse, netz?: Netz): { x: number; y: number; rund: boolean } {
  switch (art) {
    case 'quader':
    case 'pyramide':
      return { x: Math.max(KLEINSTES_MASS, m.breite) / 2, y: Math.max(KLEINSTES_MASS, m.tiefe) / 2, rund: false };
    case 'text': {
      let x = KLEINSTES_MASS / 2,
        y = KLEINSTES_MASS / 2;
      if (netz)
        for (let i = 0; i < netz.pos.length; i += 3) {
          x = Math.max(x, Math.abs(netz.pos[i]));
          y = Math.max(y, Math.abs(netz.pos[i + 1]));
        }
      return { x, y, rund: false };
    }
    case 'kugel':
      // Eine Kugel berührt die Fläche nur im Punkt: Fuß so breit wie ein Drittel des Durchmessers
      return { x: m.durchmesser / 6, y: m.durchmesser / 6, rund: true };
    default:
      return { x: Math.max(KLEINSTES_MASS, m.durchmesser) / 2, y: Math.max(KLEINSTES_MASS, m.durchmesser) / 2, rund: true };
  }
}

/** Prüft ein Netz: jede Kante genau zweimal, in entgegengesetzter Richtung (für Tests) */
export function geschlossen(n: Netz): boolean {
  const kanten = new Map<string, number>();
  for (let t = 0; t < n.idx.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = n.idx[t + k];
      const b = n.idx[t + ((k + 1) % 3)];
      const s = `${a},${b}`;
      kanten.set(s, (kanten.get(s) ?? 0) + 1);
    }
  for (const [s, z] of kanten) {
    if (z !== 1) return false;
    const [a, b] = s.split(',');
    if (kanten.get(`${b},${a}`) !== 1) return false;
  }
  return true;
}

/** Rauminhalt (positiv, wenn die Dreiecke nach außen zeigen) */
export function rauminhalt(n: Netz): number {
  let v = 0;
  const p = n.pos;
  for (let t = 0; t < n.idx.length; t += 3) {
    const [a, b, c] = [n.idx[t] * 3, n.idx[t + 1] * 3, n.idx[t + 2] * 3];
    v +=
      p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) -
      p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) +
      p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}
