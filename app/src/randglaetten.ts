// Farbränder glätten (0.9.16): zackige Ränder, die den Dreieckskanten folgen, als glatte Linie neu ziehen.
//
// Bei Scans und fein vernetzten Figuren folgt jede Farbgrenze den Dreieckskanten. Das gibt Sägezähne in
// Dreiecksgröße, im Druck kleine Farbschnipsel in jeder Schicht. Die Optimierung „Ränder begradigen“
// entscheidet je Schicht und macht solche Ränder eher unruhiger (Streifen von Schicht zu Schicht).
//
// Hier wird der Rand auf der Oberfläche geglättet, ohne Bezug zu Schichten:
// 1. Je Ecke ein Anteil für jede Farbe (flächengewichtet aus den Dreiecken ringsum).
// 2. Diese Anteile werden nahe den Rändern über die Nachbarecken verschmiert (wie eine Gauß-Glocke mit
//    Breite `breite` mm). Zacken kleiner als die Breite verschwinden, große Formen bleiben.
// 3. Neue Farbe an jedem Punkt = Farbe mit dem größten Anteil. Dreiecke, durch die die neue Grenze
//    läuft, werden fein unterteilt, so dass der Rand eine glatte Linie wird.
// Schutz: Eine zusammenhängende Farbfläche, die dabei mehr als ein Viertel ihrer Fläche verlieren würde
// (feine Linien, Augen, Schrift), bleibt wie sie war.

import { blatt, flaechen, MAX_TIEFE, zusammenfassen, type Ecke, type Knoten } from './baum.ts';
import type { TeilBemalung } from './bemalung.ts';
import type { Takt } from './optimieren.ts';

export interface GlaettWahl {
  /** Wie weit verschmiert wird (mm, etwa die Größe der Zacken, die verschwinden sollen) */
  breite: number;
  /** So fein wird die neue Grenze gezogen (mm) */
  genau?: number;
  /** Flächen, die mehr als diesen Anteil verlieren würden, bleiben unverändert */
  schutz?: number;
}

export interface Geglaettet {
  aenderungen: { d: number; k: Knoten }[];
  /** Farbflächen, die wegen des Schutzes unverändert blieben */
  geschuetzt: number;
  info: Record<string, number>;
}

/** Stärke im Optimieren-Fenster → Faktor auf die empfohlene Breite */
export const GLAETT_FAKTOR: Record<'wenig' | 'mittel' | 'viel', number> = { wenig: 0.7, mittel: 1, viel: 1.6 };

/** Empfohlene Breite: etwa drei mittlere Dreieckskanten, mindestens 0,3 mm, höchstens 1,5 mm */
export function breiteVorschlag(tb: TeilBemalung): number {
  const I = tb.teil.indizes, P = tb.teil.positionen, n = tb.dreiecke;
  const schritt = Math.max(1, Math.floor(n / 20000));
  const l: number[] = [];
  for (let d = 0; d < n; d += schritt) {
    const a = I[d * 3], b = I[d * 3 + 1];
    l.push(Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]));
  }
  l.sort((x, y) => x - y);
  const median = l.length ? l[l.length >> 1] : 0.3;
  return Math.min(1.5, Math.max(0.3, 3 * median));
}

export async function raenderGlaetten(tb: TeilBemalung, w: GlaettWahl, takt: Takt = () => {}): Promise<Geglaettet> {
  const t0 = performance.now();
  const info: Record<string, number> = {};
  const n = tb.dreiecke;
  const I = tb.teil.indizes;
  const P = tb.teil.positionen;
  const nP = P.length / 3;
  const genau = w.genau ?? Math.max(0.02, w.breite / 10);
  const schutz = w.schutz ?? 0.25;

  // Flächen und Farbanteile je Dreieck (fein unterteilte: Anteile aus dem Baum)
  const flaeche = new Float32Array(n);
  for (let d = 0; d < n; d++) {
    const a = I[d * 3] * 3, b = I[d * 3 + 1] * 3, c = I[d * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    flaeche[d] = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  await takt(0.05);

  // Ecken am Rand: Ecken mit Dreiecken verschiedener Farbe oder an einem fein unterteilten Dreieck
  const eckFarbe = new Int32Array(nP).fill(-1);
  for (let d = 0; d < n; d++) {
    const f = tb.baeume.has(d) ? -2 : tb.filament[d];
    for (let j = 0; j < 3; j++) {
      const v = I[d * 3 + j];
      if (eckFarbe[v] === -1) eckFarbe[v] = f;
      else if (eckFarbe[v] !== f) eckFarbe[v] = -2;
    }
  }

  // Nachbarecken (CSR)
  const grad = new Uint32Array(nP + 1);
  for (let d = 0; d < n; d++) for (let j = 0; j < 3; j++) grad[I[d * 3 + j] + 1] += 2;
  for (let i = 0; i < nP; i++) grad[i + 1] += grad[i];
  const nb = new Uint32Array(grad[nP]);
  const fuell = grad.slice(0, nP);
  for (let d = 0; d < n; d++) {
    for (let j = 0; j < 3; j++) {
      const v = I[d * 3 + j];
      nb[fuell[v]++] = I[d * 3 + ((j + 1) % 3)];
      nb[fuell[v]++] = I[d * 3 + ((j + 2) % 3)];
    }
  }
  await takt(0.15);

  // Band um die Ränder: so viele Ringe, wie die Glocke reicht (3 Breiten)
  let kanteSumme = 0, kanteZahl = 0;
  const band = new Int32Array(nP).fill(-1); // Ring-Nummer
  let front: number[] = [];
  for (let v = 0; v < nP; v++) if (eckFarbe[v] === -2) { band[v] = 0; front.push(v); }
  info.randEcken = front.length;
  if (!front.length) return { aenderungen: [], geschuetzt: 0, info };
  for (let i = 0; i < Math.min(front.length, 20000); i++) {
    const v = front[i];
    for (let q = grad[v]; q < grad[v + 1]; q++) {
      const u = nb[q];
      kanteSumme += Math.hypot(P[v * 3] - P[u * 3], P[v * 3 + 1] - P[u * 3 + 1], P[v * 3 + 2] - P[u * 3 + 2]);
      kanteZahl++;
    }
  }
  const kante = kanteSumme / Math.max(1, kanteZahl);
  const ringe = Math.max(2, Math.min(40, Math.ceil((3 * w.breite) / kante)));
  for (let r = 1; r <= ringe; r++) {
    const neu: number[] = [];
    for (const v of front) for (let q = grad[v]; q < grad[v + 1]; q++) {
      const u = nb[q];
      if (band[u] < 0) { band[u] = r; neu.push(u); }
    }
    front = neu;
  }
  const bandEcken: number[] = [];
  for (let v = 0; v < nP; v++) if (band[v] >= 0) bandEcken.push(v);
  const platz = new Int32Array(nP).fill(-1);
  bandEcken.forEach((v, i) => (platz[v] = i));
  const nB = bandEcken.length;
  info.bandEcken = nB;
  info.ringe = ringe;
  info.kante = kante;

  // Farben im Band
  const farbenSet = new Set<number>();
  const bandDreiecke: number[] = [];
  for (let d = 0; d < n; d++) {
    if (platz[I[d * 3]] < 0 && platz[I[d * 3 + 1]] < 0 && platz[I[d * 3 + 2]] < 0) continue;
    bandDreiecke.push(d);
    const k = tb.baeume.get(d);
    if (k) { const fl: number[] = []; flaechen(k, 1, fl); fl.forEach((x, f) => x > 0 && farbenSet.add(f)); }
    else farbenSet.add(tb.filament[d]);
  }
  const farben = [...farbenSet].sort((a, b) => a - b);
  const nF = farben.length;
  const fi = new Int32Array(256).fill(-1);
  farben.forEach((f, i) => (fi[f] = i));
  await takt(0.3);

  // 1. Anteile je Ecke
  let phi = new Float32Array(nB * nF);
  const gew = new Float32Array(nB);
  for (const d of bandDreiecke) {
    const A = flaeche[d];
    const k = tb.baeume.get(d);
    let anteile: [number, number][];
    if (k) { const fl: number[] = []; flaechen(k, 1, fl); anteile = []; fl.forEach((x, f) => x > 0 && anteile.push([f, x])); }
    else anteile = [[tb.filament[d], 1]];
    for (let j = 0; j < 3; j++) {
      const p = platz[I[d * 3 + j]];
      if (p < 0) continue;
      gew[p] += A;
      for (const [f, x] of anteile) phi[p * nF + fi[f]] += A * x;
    }
  }
  for (let p = 0; p < nB; p++) if (gew[p] > 0) for (let c = 0; c < nF; c++) phi[p * nF + c] /= gew[p];

  // 2. Verschmieren: Schritte mit λ = 0,5, Varianz je Schritt ≈ λ·kante²/2 → Glocke mit σ = breite/2
  const sigma = w.breite / 2;
  const schritte = Math.max(1, Math.min(200, Math.round((2 * sigma * sigma) / (0.5 * kante * kante))));
  info.schritte = schritte;
  let neu = new Float32Array(phi.length);
  const summe = new Float32Array(nF);
  for (let s = 0; s < schritte; s++) {
    if ((s & 3) === 0) await takt(0.3 + (0.4 * s) / schritte);
    for (let p = 0; p < nB; p++) {
      const v = bandEcken[p];
      const aussen = band[v] === ringe; // äußerster Ring bleibt fest
      if (aussen) { for (let c = 0; c < nF; c++) neu[p * nF + c] = phi[p * nF + c]; continue; }
      summe.fill(0);
      let m = 0;
      for (let q = grad[v]; q < grad[v + 1]; q++) {
        const u = platz[nb[q]];
        if (u < 0) continue;
        for (let c = 0; c < nF; c++) summe[c] += phi[u * nF + c];
        m++;
      }
      for (let c = 0; c < nF; c++) neu[p * nF + c] = m ? 0.5 * phi[p * nF + c] + (0.5 * summe[c]) / m : phi[p * nF + c];
    }
    const t = phi; phi = neu; neu = t;
  }

  // 3. Neue Bemalung je Dreieck im Band
  const anteilBei = (p0: number, p1: number, p2: number, w0: number, w1: number, w2: number, eck: number[]): number => {
    // eck: Farben der Ecken, die nicht im Band liegen (p = -1)
    let beste = -1, wert = -Infinity;
    for (let c = 0; c < nF; c++) {
      const x0 = p0 >= 0 ? phi[p0 * nF + c] : eck[0] === farben[c] ? 1 : 0;
      const x1 = p1 >= 0 ? phi[p1 * nF + c] : eck[1] === farben[c] ? 1 : 0;
      const x2 = p2 >= 0 ? phi[p2 * nF + c] : eck[2] === farben[c] ? 1 : 0;
      const x = w0 * x0 + w1 * x1 + w2 * x2;
      if (x > wert + 1e-6) { wert = x; beste = farben[c]; }
    }
    return beste;
  };
  const laengste = (d: number, e0: Ecke, e1: Ecke, e2: Ecke) => {
    // Schwerpunktkoordinaten → Länge im Raum
    const A = I[d * 3] * 3, B = I[d * 3 + 1] * 3, C = I[d * 3 + 2] * 3;
    const pt = (e: Ecke) => [0, 1, 2].map((i) => e[0] * P[A + i] + e[1] * P[B + i] + e[2] * P[C + i]);
    const a = pt(e0), b = pt(e1), c = pt(e2);
    const l = (x: number[], y: number[]) => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
    return Math.max(l(a, b), l(b, c), l(c, a));
  };
  const mitte = (a: Ecke, b: Ecke): Ecke => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

  const vorschlag = new Map<number, Knoten>();
  let nr = 0;
  for (const d of bandDreiecke) {
    if ((nr++ & 16383) === 0) await takt(0.7 + (0.2 * nr) / bandDreiecke.length);
    const p = [platz[I[d * 3]], platz[I[d * 3 + 1]], platz[I[d * 3 + 2]]];
    const eck = [eckFarbe[I[d * 3]], eckFarbe[I[d * 3 + 1]], eckFarbe[I[d * 3 + 2]]];
    const f = (e: Ecke) => anteilBei(p[0], p[1], p[2], e[0], e[1], e[2], eck);
    const baue = (e0: Ecke, e1: Ecke, e2: Ecke, f0: number, f1: number, f2: number, tiefe: number): Knoten => {
      const z: Ecke = [(e0[0] + e1[0] + e2[0]) / 3, (e0[1] + e1[1] + e2[1]) / 3, (e0[2] + e1[2] + e2[2]) / 3];
      if (tiefe >= MAX_TIEFE || laengste(d, e0, e1, e2) <= genau) return blatt(f(z));
      const a = mitte(e0, e1), m = mitte(e1, e2), c = mitte(e2, e0);
      const fa = f(a), fm = f(m), fc = f(c), fz = f(z);
      if (f0 === fz && f1 === fz && f2 === fz && fa === fz && fm === fz && fc === fz) return blatt(fz);
      return zusammenfassen({
        f: 0, s: 3, b: 0,
        k: [baue(e0, a, c, f0, fa, fc, tiefe + 1), baue(a, e1, m, fa, f1, fm, tiefe + 1), baue(m, e2, c, fm, f2, fc, tiefe + 1), baue(a, m, c, fa, fm, fc, tiefe + 1)],
      });
    };
    const E0: Ecke = [1, 0, 0], E1: Ecke = [0, 1, 0], E2: Ecke = [0, 0, 1];
    const k = baue(E0, E1, E2, f(E0), f(E1), f(E2), 0);
    const alt = tb.knoten(d);
    if (!k.k && !alt.k && k.f === alt.f) continue;
    vorschlag.set(d, k);
  }
  info.vorschlag = vorschlag.size;
  await takt(0.9);

  // 4. Schutz: zusammenhängende Farbflächen (über Kanten, nach Hauptfarbe), die zu viel verlieren
  const flaeche0 = new Map<number, number>(); // Fläche je Fläche-Nr. vorher
  const flaeche1 = new Map<number, number>();
  const region = new Int32Array(n).fill(-1);
  const kschl = (a: number, b: number) => (a < b ? a * nP + b : b * nP + a);
  // nur Dreiecke im Band und deren Flächen betrachten: Regionen, die das Band berühren
  // Kanten → die (höchstens zwei) Banddreiecke daran
  const paar = new Map<number, [number, number]>();
  for (const d of bandDreiecke) for (let j = 0; j < 3; j++) {
    const s = kschl(I[d * 3 + j], I[d * 3 + ((j + 1) % 3)]);
    const x = paar.get(s);
    if (x) x[1] = d; else paar.set(s, [d, -1]);
  }
  const nachbarnB = (d: number): number[] => {
    const aus: number[] = [];
    for (let j = 0; j < 3; j++) {
      const x = paar.get(kschl(I[d * 3 + j], I[d * 3 + ((j + 1) % 3)]));
      if (!x) continue;
      const o = x[0] === d ? x[1] : x[0];
      if (o >= 0) aus.push(o);
    }
    return aus;
  };
  let regionen = 0;
  const hauptVorher = (d: number) => tb.filament[d];
  for (const d0 of bandDreiecke) {
    if (region[d0] >= 0) continue;
    const r = regionen++;
    const f = hauptVorher(d0);
    const stapel = [d0];
    region[d0] = r;
    while (stapel.length) {
      const d = stapel.pop()!;
      for (const o of nachbarnB(d)) if (region[o] < 0 && hauptVorher(o) === f) { region[o] = r; stapel.push(o); }
    }
  }
  const anteilVon = (k: Knoten, f: number) => { const fl: number[] = []; flaechen(k, 1, fl); return fl[f] ?? 0; };
  for (const d of bandDreiecke) {
    const r = region[d];
    const f = hauptVorher(d);
    flaeche0.set(r, (flaeche0.get(r) ?? 0) + flaeche[d] * anteilVon(tb.knoten(d), f));
    const k = vorschlag.get(d) ?? tb.knoten(d);
    flaeche1.set(r, (flaeche1.get(r) ?? 0) + flaeche[d] * anteilVon(k, f));
  }
  // Regionen, die ganz im Band liegen, sind klein (Linien, Punkte): nur dort kann der Schutz greifen.
  // Regionen, die über das Band hinausreichen, verlieren am Rand nur einen schmalen Saum.
  const offen = new Uint8Array(regionen);
  for (const [, x] of paar) {
    if (x[1] >= 0) continue;
    // Kante mit nur einem Banddreieck: Nachbar liegt außerhalb des Bands
    const d = x[0];
    offen[region[d]] = 1;
  }
  const schuetzen = new Uint8Array(regionen);
  let geschuetzt = 0;
  for (let r = 0; r < regionen; r++) {
    if (offen[r]) continue;
    const a0 = flaeche0.get(r) ?? 0, a1 = flaeche1.get(r) ?? 0;
    if (a0 > 0 && a1 < (1 - schutz) * a0) { schuetzen[r] = 1; geschuetzt++; }
  }
  // Geschützte Regionen: keine Änderung an ihren Dreiecken und an Dreiecken, die in sie hineinmalen würden
  const aenderungen: { d: number; k: Knoten }[] = [];
  for (const [d, k] of vorschlag) {
    if (schuetzen[region[d]]) continue;
    let verboten = false;
    for (const o of nachbarnB(d)) if (schuetzen[region[o]]) { verboten = true; break; }
    if (verboten) continue;
    aenderungen.push({ d, k });
  }
  info.geschuetzt = geschuetzt;
  info.aenderungen = aenderungen.length;
  info.ms = performance.now() - t0;
  await takt(1);
  return { aenderungen, geschuetzt, info };
}
