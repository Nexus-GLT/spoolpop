// Testnetze und Prüfungen für die Formen- und Bereich-Tests
import assert from 'node:assert/strict';
import { TeilBemalung } from '../src/bemalung.ts';
import type { Formung } from '../src/formen.ts';
import type { TeilDaten } from '../src/modell.ts';

export function teilAus(pos: number[], idx: number[], filament?: number[], scan = false): TeilBemalung {
  const n = idx.length / 3;
  const teil = {
    kopf: { grund: 1, gespiegelt: false, punkte: pos.length / 3, dreiecke: n },
    positionen: new Float32Array(pos),
    indizes: new Uint32Array(idx),
    filament: new Uint8Array(filament ?? new Array(n).fill(1)),
    geteilt: new Map(),
    scanfarben: scan ? new Uint8Array(n * 3).map((_, i) => i % 251) : null,
  } as unknown as TeilDaten;
  return new TeilBemalung(0, teil);
}

/** Kugel (Ikosaeder, `stufen` mal unterteilt), nach außen gerichtet */
export function kugel(r: number, stufen: number, mitte = [0, 0, 0]): TeilBemalung {
  const t = (1 + Math.sqrt(5)) / 2;
  let pos: number[][] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t],
    [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  let tri = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (let s = 0; s < stufen; s++) {
    const mitten = new Map<string, number>();
    const mitteVon = (a: number, b: number) => {
      const k = a < b ? `${a}_${b}` : `${b}_${a}`;
      let m = mitten.get(k);
      if (m === undefined) {
        m = pos.length;
        pos.push(pos[a].map((x, i) => (x + pos[b][i]) / 2));
        mitten.set(k, m);
      }
      return m;
    };
    const neu: number[][] = [];
    for (const [a, b, c] of tri) {
      const ab = mitteVon(a, b), bc = mitteVon(b, c), ca = mitteVon(c, a);
      neu.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    tri = neu;
  }
  pos = pos.map((p) => {
    const l = Math.hypot(p[0], p[1], p[2]);
    return p.map((x, i) => (x / l) * r + mitte[i]);
  });
  return teilAus(pos.flat(), tri.flat());
}

/** Jede gerichtete Kante genau einmal, jede Kante in genau zwei Dreiecken: geschlossen und gleich ausgerichtet */
export function pruefeDicht(f: Formung) {
  const gerichtet = new Set<string>();
  for (let d = 0; d < f.nD; d++) {
    for (let k = 0; k < 3; k++) {
      const a = f.idx[d * 3 + k];
      const b = f.idx[d * 3 + ((k + 1) % 3)];
      assert.notEqual(a, b, `Dreieck ${d} ist entartet`);
      const s = `${a}>${b}`;
      assert.ok(!gerichtet.has(s), `Kante ${s} doppelt`);
      gerichtet.add(s);
    }
  }
  for (const s of gerichtet) {
    const [a, b] = s.split('>');
    assert.ok(gerichtet.has(`${b}>${a}`), `Kante ${s} hat keinen Nachbarn`);
  }
  // Stern stimmt mit den Dreiecken überein
  for (let v = 0; v < f.nP; v++) {
    for (const d of f.stern[v]) assert.ok([0, 1, 2].some((k) => f.idx[d * 3 + k] === v), `Stern von ${v} falsch`);
  }
}

export function volumen(f: Formung): number {
  let v = 0;
  const p = f.pos;
  for (let d = 0; d < f.nD; d++) {
    const [a, b, c] = [0, 1, 2].map((k) => f.idx[d * 3 + k] * 3);
    v += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
  }
  return v;
}

/** Geschlossener Quader aus Rasterdreiecken (Schritt h), Ecke bei `o`; Punkte gemeinsam */
export function quader(o: number[], l: number[], h: number, pos: number[] = [], idx: number[] = []) {
  const schluessel = new Map<string, number>();
  const punkt = (x: number, y: number, z: number) => {
    const s = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
    let i = schluessel.get(s);
    if (i === undefined) {
      i = pos.length / 3;
      pos.push(x, y, z);
      schluessel.set(s, i);
    }
    return i;
  };
  // je Seite: Achse a fest (0 oder l[a]), Raster in b, c
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3;
    const c = (a + 2) % 3;
    const nb = Math.max(1, Math.round(l[b] / h));
    const nc = Math.max(1, Math.round(l[c] / h));
    for (const seite of [0, 1]) {
      const P = (i: number, j: number) => {
        const q = [0, 0, 0];
        q[a] = o[a] + seite * l[a];
        q[b] = o[b] + (i / nb) * l[b];
        q[c] = o[c] + (j / nc) * l[c];
        return punkt(q[0], q[1], q[2]);
      };
      for (let i = 0; i < nb; i++)
        for (let j = 0; j < nc; j++) {
          const p00 = P(i, j);
          const p10 = P(i + 1, j);
          const p01 = P(i, j + 1);
          const p11 = P(i + 1, j + 1);
          if (seite) idx.push(p00, p10, p11, p00, p11, p01);
          else idx.push(p00, p11, p10, p00, p01, p11);
        }
    }
  }
  return { pos, idx };
}

/**
 * Buchstabe X aus zwei gekreuzten Balken (12 mm breit, 110 mm hoch, 20 mm tief), Vorderseite bei y = 0,
 * Kreuzung bei x = 0, z = 55. `verschieben`: Punkt der Fläche verbiegen, z. B. für eine Delle.
 */
export function kreuzBalken(verschieben: (x: number, y: number, z: number) => [number, number, number] = (x, y, z) => [x, y, z], schritt = 1) {
  const winkel = (32 * Math.PI) / 180;
  const [s, c] = [Math.sin(winkel), Math.cos(winkel)];
  const h = 6;
  const halb = (55 - h * s) / c;
  const pos: number[] = [];
  const idx: number[] = [];
  const nummern = new Map<string, number>();
  const punkt = (x: number, y: number, z: number) => {
    const k = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
    let i = nummern.get(k);
    if (i === undefined) {
      i = pos.length / 3;
      pos.push(...verschieben(x, y, z + 55));
      nummern.set(k, i);
    }
    return i;
  };
  type P3 = [number, number, number];
  /** Viereck a b c d (von außen gegen den Uhrzeigersinn) im Raster n × m */
  const viereck = (a: P3, b: P3, cc: P3, d: P3, n: number, m: number) => {
    const P = (i: number, j: number) => {
      const [u, v] = [i / n, j / m];
      const q = [0, 1, 2].map((k) => (a[k] * (1 - u) + b[k] * u) * (1 - v) + (d[k] * (1 - u) + cc[k] * u) * v);
      return punkt(q[0], q[1], q[2]);
    };
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) idx.push(P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j), P(i + 1, j + 1), P(i, j + 1));
  };
  // Umriss (x, z) reihum gegen den Uhrzeigersinn: innere Ecke, dann die zwei Ecken am Balkenende
  const innen: [number, number][] = [[h / c, 0], [0, h / s], [-h / c, 0], [0, -h / s]];
  const richtung: [number, number][] = [[s, c], [-s, c], [-s, -c], [s, -c]];
  const n = Math.max(2, Math.round(14 / schritt));
  const lang = Math.round(halb / schritt);
  const tief = Math.round(20 / schritt);
  const vorn = ([x, z]: [number, number]): P3 => [x, 0, z];
  const hinten = ([x, z]: [number, number]): P3 => [x, 20, z];
  const [A, B, C, D] = innen;
  viereck(vorn(A), vorn(B), vorn(C), vorn(D), n, n);
  viereck(hinten(D), hinten(C), hinten(B), hinten(A), n, n);
  innen.forEach((p, i) => {
    const q = innen[(i + 1) % 4];
    const [rx, rz] = richtung[i];
    // Balkenende senkrecht zum Balken
    const quer: [number, number] = [rz * h, -rx * h];
    const e1: [number, number] = [rx * halb + quer[0], rz * halb + quer[1]];
    const e2: [number, number] = [rx * halb - quer[0], rz * halb - quer[1]];
    viereck(vorn(p), vorn(e1), vorn(e2), vorn(q), lang, n);
    viereck(hinten(q), hinten(e2), hinten(e1), hinten(p), lang, n);
    viereck(vorn(p), hinten(p), hinten(e1), vorn(e1), tief, lang);
    viereck(vorn(e1), hinten(e1), hinten(e2), vorn(e2), tief, n);
    viereck(vorn(e2), hinten(e2), hinten(q), vorn(q), tief, lang);
  });
  return { pos, idx };
}
