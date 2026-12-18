// Bereich: eine Fläche mit Klicks umranden (Werkzeug „Bereich“).
//
// Zwischen zwei Klickpunkten läuft die Linie so über die Oberfläche, wie man sie auf dem
// Bildschirm als gerade Strecke sieht: Sie folgt dem Schnitt der Oberfläche mit der Ebene
// durch das Auge und die beiden Punkte („Ebenenwanderung“). Klappt das nicht (die Ebene
// trifft die Fläche nur in getrennten Stücken), nimmt sie den kürzesten Weg über die Kanten.
//
// Beim Schließen wird die Linie genau ins Netz eingesetzt: Klickpunkte werden Ecken, wo die
// Linie eine Kante kreuzt, wird die Kante geteilt (sehr nahe an einer Ecke: die Ecke). Danach
// trennt die Linie das Netz in Stücke; der Bereich ist das Stück innen.

import { Haufen, schwerpunktIn, type Aenderung, type Formstand, type Formung, type V3 } from './formen.ts';

/** Ein Klick auf das Teil: Dreieck, Punkt und Auge (alles in Teil-Koordinaten) */
export interface Klickpunkt {
  d: number;
  p: V3;
  auge: V3;
}

/** Wo eine Wanderung beginnt oder endet: an einer Ecke oder an einem Punkt in einem Dreieck */
export type Ort = { v: number } | { d: number; p: V3 };

/** Die Linie kreuzt die Kante x–y bei x + t·(y − x) */
export interface Kreuzung {
  x: number;
  y: number;
  t: number;
}

/** Näher als das an einer Ecke: die Ecke nehmen (mm, höchstens ein Fünftel der Kante) */
const SCHNAPP = 0.1;

const K = 2 ** 23;
const kante = (a: number, b: number) => (a < b ? a * K + b : b * K + a);

function lage(f: Formung, v: number): [number, number, number] {
  return [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
}

const sub = (a: V3, b: V3): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const kreuz = (a: V3, b: V3): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const laenge = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const abstand = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function hatEcke(f: Formung, d: number, v: number) {
  const o = d * 3;
  return f.idx[o] === v || f.idx[o + 1] === v || f.idx[o + 2] === v;
}

/** Gibt es die Kante a–b? */
export function hatKante(f: Formung, a: number, b: number): boolean {
  for (const t of f.stern[a]) if (hatEcke(f, t, b)) return true;
  return false;
}

/** Das andere Dreieck an der Kante x–y (−1 am offenen Rand) */
function gegenueber(f: Formung, t: number, x: number, y: number): number {
  for (const u of f.stern[x]) if (u !== t && hatEcke(f, u, y)) return u;
  return -1;
}

/** Dritte Ecke von d neben x und y */
function dritte(f: Formung, d: number, x: number, y: number): number {
  for (let k = 0; k < 3; k++) {
    const v = f.idx[d * 3 + k];
    if (v !== x && v !== y) return v;
  }
  return -1;
}

/** Kürzester Weg über die Kanten von a nach b (beide eingeschlossen), null wenn keiner */
export function kantenWeg(f: Formung, a: number, b: number): number[] | null {
  if (a === b) return [a];
  const ziel = lage(f, b);
  const g = new Map<number, number>([[a, 0]]);
  const vor = new Map<number, number>();
  const fertig = new Set<number>();
  const heap = new Haufen();
  heap.rein(a, abstand(lage(f, a), ziel));
  let schritte = 0;
  while (heap.laenge && schritte++ < 3_000_000) {
    const [v] = heap.raus();
    if (v === b) {
      const weg = [b];
      for (let x = b; x !== a; ) {
        x = vor.get(x)!;
        weg.push(x);
      }
      return weg.reverse();
    }
    if (fertig.has(v)) continue;
    fertig.add(v);
    const pv = lage(f, v);
    const gv = g.get(v)!;
    for (const t of f.stern[v]) {
      for (let k = 0; k < 3; k++) {
        const u = f.idx[t * 3 + k];
        if (u === v || fertig.has(u)) continue;
        const pu = lage(f, u);
        const neu = gv + abstand(pv, pu);
        if (neu < (g.get(u) ?? Infinity)) {
          g.set(u, neu);
          vor.set(u, v);
          heap.rein(u, neu + abstand(pu, ziel));
        }
      }
    }
  }
  return null;
}

/**
 * Ebenenwanderung von `von` nach `nach` über die Oberfläche, in der Ebene durch das Auge
 * und beide Punkte. Liefert die gekreuzten Kanten der Reihe nach, null wenn die Ebene nicht
 * hinführt (getrennte Stücke, offener Rand, Umweg).
 */
export function ebenenWeg(f: Formung, von: Ort, nach: Ort, auge: V3): Kreuzung[] | null {
  const P = 'v' in von ? lage(f, von.v) : von.p;
  const Q = 'v' in nach ? lage(f, nach.v) : nach.p;
  const pq = sub(Q, P);
  const lpq = laenge(pq);
  const amZiel = (d: number) => ('v' in nach ? hatEcke(f, d, nach.v) : d === nach.d);
  if ('v' in von) {
    if ('v' in nach ? von.v === nach.v || hatKante(f, von.v, nach.v) : hatEcke(f, nach.d, von.v)) return [];
  } else if (amZiel(von.d)) return [];
  if (lpq < 1e-9) return [];
  const n0 = kreuz(sub(P, auge), sub(Q, auge));
  const ln = laenge(n0);
  if (ln < 1e-12) return null;
  const N: V3 = [n0[0] / ln, n0[1] / ln, n0[2] / ln];
  const s = (v: number) => dot(N, sub(lage(f, v), P));
  // Punkte genau auf der Ebene zählen zur Plus-Seite (so gibt es keine Sonderfälle)
  const plus = (v: number) => s(v) >= 0;
  const kreuzung = (x: number, y: number): { t: number; q: [number, number, number] } => {
    const sx = s(x);
    const sy = s(y);
    const t = sx === sy ? 0.5 : Math.min(1, Math.max(0, sx / (sx - sy)));
    const a = lage(f, x);
    const b = lage(f, y);
    return { t, q: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t] };
  };

  // Erste Kante: die, die von P aus am ehesten auf Q zu liegt
  const richtung: V3 = [pq[0] / lpq, pq[1] / lpq, pq[2] / lpq];
  let beste: { t: number; x: number; y: number } | null = null;
  let besteWert = -Infinity;
  const pruefen = (t: number, x: number, y: number) => {
    if (plus(x) === plus(y)) return;
    const { q } = kreuzung(x, y);
    const d = sub(q, P);
    const l = laenge(d);
    const w = l < 1e-12 ? -1 : dot(d, richtung) / l;
    if (w > besteWert) {
      besteWert = w;
      beste = { t, x, y };
    }
  };
  if ('v' in von) {
    for (const t of f.stern[von.v]) {
      const o = t * 3;
      const k = [f.idx[o], f.idx[o + 1], f.idx[o + 2]];
      const i = k.indexOf(von.v);
      pruefen(t, k[(i + 1) % 3], k[(i + 2) % 3]);
    }
  } else {
    const o = von.d * 3;
    const k = [f.idx[o], f.idx[o + 1], f.idx[o + 2]];
    for (let i = 0; i < 3; i++) pruefen(von.d, k[i], k[(i + 1) % 3]);
  }
  if (!beste) return null;
  let { t, x, y } = beste as { t: number; x: number; y: number };
  const aus: Kreuzung[] = [];
  let weg = 0;
  let zuletzt: V3 = P;
  for (let schritt = 0; schritt < 400_000; schritt++) {
    const k = kreuzung(x, y);
    aus.push({ x, y, t: k.t });
    weg += abstand(zuletzt, k.q);
    zuletzt = k.q;
    if (weg > 3 * lpq + 20 || abstand(k.q, Q) > 2 * lpq + 10) return null;
    const u = gegenueber(f, t, x, y);
    if (u < 0) return null;
    if (amZiel(u)) return aus;
    const z = dritte(f, u, x, y);
    if (z < 0) return null;
    if (plus(z) === plus(x)) x = z;
    else y = z;
    t = u;
  }
  return null;
}

/** Punkte der Linie von a nach b zum Zeigen (ohne das Netz zu ändern): xyz hintereinander */
export function linieZeigen(f: Formung, a: { d: number; p: V3 }, b: { d: number; p: V3 }, auge: V3): number[] {
  const kr = ebenenWeg(f, a, b, auge);
  const r: number[] = [...a.p];
  if (kr) {
    for (const k of kr) {
      const x = lage(f, k.x);
      const y = lage(f, k.y);
      r.push(x[0] + (y[0] - x[0]) * k.t, x[1] + (y[1] - x[1]) * k.t, x[2] + (y[2] - x[2]) * k.t);
    }
  } else {
    // Kein ebener Weg: kürzester Weg über die Kanten
    const nah = (o: { d: number; p: V3 }) => {
      let beste = f.idx[o.d * 3];
      for (let k = 1; k < 3; k++) {
        const v = f.idx[o.d * 3 + k];
        if (abstand(lage(f, v), o.p) < abstand(lage(f, beste), o.p)) beste = v;
      }
      return beste;
    };
    const w = kantenWeg(f, nah(a), nah(b));
    if (w) for (const v of w) r.push(...lage(f, v));
  }
  r.push(...b.p);
  return r;
}

/** Dreieck, in dem p liegt: d selbst oder (falls d inzwischen geteilt wurde) ein Nachbar */
function dreieckBei(f: Formung, d: number, p: V3): number {
  const kandidaten = new Set<number>([d]);
  for (let k = 0; k < 3; k++) for (const t of f.stern[f.idx[d * 3 + k]]) kandidaten.add(t);
  let beste = d;
  let besterAbstand = Infinity;
  for (const t of kandidaten) {
    const o = t * 3;
    const w = schwerpunktIn(f.pos, f.idx[o], f.idx[o + 1], f.idx[o + 2], p);
    const q = [0, 1, 2].map((k) => w[0] * f.pos[f.idx[o] * 3 + k] + w[1] * f.pos[f.idx[o + 1] * 3 + k] + w[2] * f.pos[f.idx[o + 2] * 3 + k]);
    const a = abstand(q as unknown as V3, p);
    if (a < besterAbstand - 1e-9) {
      besterAbstand = a;
      beste = t;
    }
  }
  return beste;
}

/** Klickpunkt als Ecke ins Netz setzen (nah an einer Ecke: die Ecke; nah an einer Kante: Kante teilen) */
export function punktEinsetzen(f: Formung, d0: number, p: V3, betroffen: number[]): number {
  const d = dreieckBei(f, d0, p);
  const o = d * 3;
  const ecken = [f.idx[o], f.idx[o + 1], f.idx[o + 2]];
  const lagen = ecken.map((v) => lage(f, v));
  let kuerzeste = Infinity;
  for (let k = 0; k < 3; k++) kuerzeste = Math.min(kuerzeste, abstand(lagen[k], lagen[(k + 1) % 3]));
  const schnapp = Math.min(SCHNAPP, kuerzeste * 0.2);
  for (let k = 0; k < 3; k++) if (abstand(lagen[k], p) < schnapp) return ecken[k];
  for (let k = 0; k < 3; k++) {
    const a = lagen[k];
    const b = lagen[(k + 1) % 3];
    const ab = sub(b, a);
    const l2 = dot(ab, ab);
    if (l2 <= 0) continue;
    const t = dot(sub(p, a), ab) / l2;
    if (t <= 0 || t >= 1) continue;
    const q: V3 = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
    if (abstand(q, p) < schnapp) return f.kanteTeilen(ecken[k], ecken[(k + 1) % 3], betroffen, t);
  }
  return f.dreieckTeilen(d, p, betroffen);
}

/** Linie von Ecke a nach Ecke b ins Netz setzen. Liefert die Ecken der Linie (a … b). */
export function linieEinsetzen(f: Formung, a: number, b: number, auge: V3, betroffen: number[]): number[] | null {
  const kr = ebenenWeg(f, { v: a }, { v: b }, auge);
  let kette: number[];
  if (kr) {
    kette = [a];
    for (const k of kr) {
      if (!hatKante(f, k.x, k.y)) continue; // sollte nicht vorkommen; dann hilft unten der Kantenweg
      const l = abstand(lage(f, k.x), lage(f, k.y));
      const schnapp = Math.min(SCHNAPP, l * 0.2);
      let v: number;
      if (k.t * l < schnapp) v = k.x;
      else if ((1 - k.t) * l < schnapp) v = k.y;
      else v = f.kanteTeilen(k.x, k.y, betroffen, k.t);
      if (v !== kette[kette.length - 1]) kette.push(v);
    }
    if (kette[kette.length - 1] !== b) kette.push(b);
  } else {
    const w = kantenWeg(f, a, b);
    if (!w) return null;
    kette = w;
  }
  // Benachbarte Ecken müssen durch eine Kante verbunden sein, sonst den Kantenweg einsetzen
  const fertig = [kette[0]];
  for (let i = 1; i < kette.length; i++) {
    const v = kette[i];
    const u = fertig[fertig.length - 1];
    if (v === u) continue;
    if (hatKante(f, u, v)) fertig.push(v);
    else {
      const w = kantenWeg(f, u, v);
      if (!w) return null;
      fertig.push(...w.slice(1));
    }
  }
  return fertig;
}

/** Schleife aufräumen: doppelte Ecken hintereinander und Hin-und-zurück-Zacken weg */
export function schleifeAufraeumen(s: number[]): number[] {
  const r: number[] = [];
  for (const v of s) {
    if (r.length && r[r.length - 1] === v) continue;
    if (r.length >= 2 && r[r.length - 2] === v) {
      r.pop();
      continue;
    }
    r.push(v);
  }
  while (r.length > 2 && (r[0] === r[r.length - 1] || r[1] === r[r.length - 1])) {
    if (r[0] === r[r.length - 1]) r.pop();
    else r.shift();
  }
  return r;
}

/**
 * Welche Dreiecke liegen innerhalb der geschlossenen Linie? Die Linie trennt die Fläche in
 * Stücke; Bereich ist das Stück mit `innen` (ein Dreieck, das man innerhalb der Linie
 * sieht), sonst alles außer dem größten Stück. Fehlertext, wenn die Linie nichts abtrennt.
 */
export function bereichAusSchleife(f: Formung, schleife: number[], innen?: number): Uint8Array | string {
  const rand = new Set<number>();
  for (let i = 0; i < schleife.length; i++) {
    const a = schleife[i];
    const b = schleife[(i + 1) % schleife.length];
    if (a !== b) rand.add(kante(a, b));
  }
  if (rand.size < 3) return 'Die Linie ist zu kurz für einen Bereich.';
  const stueck = new Int32Array(f.nD).fill(-1);
  const flaechen: number[] = [];
  const { idx } = f;
  for (const v of schleife) {
    for (const s of f.stern[v]) {
      if (stueck[s] >= 0) continue;
      const nr = flaechen.length;
      let flaeche = 0;
      stueck[s] = nr;
      const stapel = [s];
      while (stapel.length) {
        const t = stapel.pop()!;
        flaeche += f.fa[t];
        for (let k = 0; k < 3; k++) {
          const a = idx[t * 3 + k];
          const b = idx[t * 3 + ((k + 1) % 3)];
          if (rand.has(kante(a, b))) continue;
          for (const u of f.stern[a]) {
            if (stueck[u] < 0 && hatEcke(f, u, b)) {
              stueck[u] = nr;
              stapel.push(u);
            }
          }
        }
      }
      flaechen.push(flaeche);
    }
  }
  if (flaechen.length < 2) return 'Die Linie schließt keinen Bereich ein. Setz die Punkte rund um die Stelle und klick zum Schluss auf den ersten Punkt.';
  const wahl = new Set<number>();
  if (innen !== undefined && innen >= 0 && innen < f.nD && stueck[innen] >= 0) wahl.add(stueck[innen]);
  else {
    let groesste = 0;
    for (let i = 1; i < flaechen.length; i++) if (flaechen[i] > flaechen[groesste]) groesste = i;
    for (let i = 0; i < flaechen.length; i++) if (i !== groesste) wahl.add(i);
  }
  const maske = new Uint8Array(f.nD);
  for (let t = 0; t < f.nD; t++) if (stueck[t] >= 0 && wahl.has(stueck[t])) maske[t] = 1;
  return maske;
}

/**
 * Bereich festlegen: Klickpunkte und Linien ins Netz setzen, Bereich markieren. `augen[i]`
 * gilt für die Linie von Punkt i zu Punkt i + 1 (die letzte schließt zum ersten).
 * Liefert die Änderung für die Anzeige und den Schritt für Rückgängig, sonst einen Fehlertext.
 */
export function bereichBilden(
  f: Formung,
  punkte: Klickpunkt[],
  augen: V3[],
  innen: { d: number; p: V3 } | null,
): { a: Aenderung; schritt: { vorher: Formstand; nachher: Formstand } } | string {
  if (punkte.length < 3) return 'Für einen Bereich braucht es mindestens drei Punkte.';
  f.zugBeginnen();
  f.topologieMerken();
  const betroffen: number[] = [];
  const ecken = punkte.map((k) => punktEinsetzen(f, k.d, k.p, betroffen));
  const schleife: number[] = [];
  for (let i = 0; i < ecken.length; i++) {
    const a = ecken[i];
    const b = ecken[(i + 1) % ecken.length];
    if (a === b) continue;
    const kette = linieEinsetzen(f, a, b, augen[i], betroffen);
    if (!kette) {
      f.zugAbbrechen();
      return 'Zwischen zwei Punkten gibt es keinen Weg über die Oberfläche (liegen sie auf getrennten Stücken?).';
    }
    schleife.push(...kette.slice(0, -1));
  }
  const s = schleifeAufraeumen(schleife);
  const innenD = innen ? dreieckBei(f, innen.d, innen.p) : undefined;
  const maske = bereichAusSchleife(f, s, innenD);
  if (typeof maske === 'string') {
    f.zugAbbrechen();
    return maske;
  }
  f.maske.fill(0);
  f.maske.set(maske);
  const a: Aenderung = { dreiecke: new Set(betroffen), topologie: true };
  f.abschliessenVonAussen(a);
  const schritt = f.zugBeenden();
  if (!schritt) return 'Der Bereich ließ sich nicht festlegen.';
  return { a, schritt };
}

// ------------------------------------------------------------ Durchstoßen

/** Erster Treffer des Strahls p + s·d (s > 0) mit einem Dreieck aus `liste`: [Dreieck, s] */
function strahl(f: Formung, liste: Iterable<number>, p: V3, d: V3): [number, number] | null {
  let best: [number, number] | null = null;
  const { pos, idx } = f;
  for (const t of liste) {
    const a = idx[t * 3] * 3;
    const b = idx[t * 3 + 1] * 3;
    const c = idx[t * 3 + 2] * 3;
    const e1x = pos[b] - pos[a];
    const e1y = pos[b + 1] - pos[a + 1];
    const e1z = pos[b + 2] - pos[a + 2];
    const e2x = pos[c] - pos[a];
    const e2y = pos[c + 1] - pos[a + 1];
    const e2z = pos[c + 2] - pos[a + 2];
    const hx = d[1] * e2z - d[2] * e2y;
    const hy = d[2] * e2x - d[0] * e2z;
    const hz = d[0] * e2y - d[1] * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (Math.abs(det) < 1e-12) continue;
    const inv = 1 / det;
    const sx = p[0] - pos[a];
    const sy = p[1] - pos[a + 1];
    const sz = p[2] - pos[a + 2];
    const u = (sx * hx + sy * hy + sz * hz) * inv;
    if (u < -1e-9 || u > 1 + 1e-9) continue;
    const qx = sy * e1z - sz * e1y;
    const qy = sz * e1x - sx * e1z;
    const qz = sx * e1y - sy * e1x;
    const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
    if (v < -1e-9 || u + v > 1 + 1e-9) continue;
    const s = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (s > 1e-6 && (!best || s < best[1])) best = [t, s];
  }
  return best;
}

/** Randkanten der Dreiecke mit maske[t] = 1 als Nachfolger je Ecke (Fläche links); null, wenn es nicht genau eine Schleife ist */
function randSchleife(f: Formung, maske: ArrayLike<number>): number[] | null {
  const nach = new Map<number, number>();
  let kanten = 0;
  for (let t = 0; t < f.nD; t++) {
    if (!maske[t]) continue;
    for (let k = 0; k < 3; k++) {
      const a = f.idx[t * 3 + k];
      const b = f.idx[t * 3 + ((k + 1) % 3)];
      let innen = false;
      for (const u of f.stern[a]) {
        if (u !== t && maske[u] && hatEcke(f, u, b)) {
          innen = true;
          break;
        }
      }
      if (innen) continue;
      if (nach.has(a)) return null;
      nach.set(a, b);
      kanten++;
    }
  }
  if (kanten < 3) return null;
  const start = nach.keys().next().value as number;
  const r = [start];
  for (let v = nach.get(start)!; v !== start; v = nach.get(v)!) {
    if (v === undefined || r.length > kanten) return null;
    r.push(v);
  }
  return r.length === kanten ? r : null;
}

/**
 * Durchstoßen: den Bereich gerade (entgegen seiner mittleren Normale) durch den ganzen Körper
 * drücken. Wo er hinten herauskäme, wird die Rückseite genauso ausgeschnitten, dazwischen
 * entstehen gerade Wände: ein Loch. Fehlertext, wenn das so nicht geht.
 */
export function bereichDurchstossen(f: Formung): Aenderung | string {
  const vorn = randSchleife(f, f.maske);
  if (!vorn) return 'Der Bereich braucht genau einen Rand, der sich nirgends selbst berührt.';
  const r = f.bereichRichtung();
  const d: V3 = [-r[0], -r[1], -r[2]];
  // Strahlen von jedem Randpunkt aus nach hinten (nur durch Dreiecke außerhalb des Bereichs)
  const draussen: number[] = [];
  for (let t = 0; t < f.nD; t++) if (!f.maske[t] && f.fa[t] > 1e-12) draussen.push(t);
  // Vorauswahl: nur Dreiecke, deren Schatten (quer zu d) den Bereich trifft
  const ea: V3 = Math.abs(d[0]) < 0.9 ? [0, d[2], -d[1]] : [-d[2], 0, d[0]];
  const la = Math.hypot(ea[0], ea[1], ea[2]);
  const e1: V3 = [ea[0] / la, ea[1] / la, ea[2] / la];
  const e2: V3 = [d[1] * e1[2] - d[2] * e1[1], d[2] * e1[0] - d[0] * e1[2], d[0] * e1[1] - d[1] * e1[0]];
  const min = [Infinity, Infinity];
  const max = [-Infinity, -Infinity];
  for (const v of vorn) {
    const q = lage(f, v);
    const u = [dot(q, e1), dot(q, e2)];
    for (let k = 0; k < 2; k++) {
      min[k] = Math.min(min[k], u[k]);
      max[k] = Math.max(max[k], u[k]);
    }
  }
  const kandidaten = draussen.filter((t) => {
    let lo0 = Infinity;
    let hi0 = -Infinity;
    let lo1 = Infinity;
    let hi1 = -Infinity;
    for (let k = 0; k < 3; k++) {
      const q = lage(f, f.idx[t * 3 + k]);
      const u0 = dot(q, e1);
      const u1 = dot(q, e2);
      lo0 = Math.min(lo0, u0);
      hi0 = Math.max(hi0, u0);
      lo1 = Math.min(lo1, u1);
      hi1 = Math.max(hi1, u1);
    }
    return hi0 >= min[0] - 0.01 && lo0 <= max[0] + 0.01 && hi1 >= min[1] - 0.01 && lo1 <= max[1] + 0.01;
  });
  const treffer: { t: number; p: V3 }[] = [];
  for (const v of vorn) {
    const P = lage(f, v);
    const h = strahl(f, kandidaten, P, d);
    if (!h) return 'Hinter dem Bereich ist kein Ende des Körpers (der Strahl kommt nirgends heraus).';
    const [t, s] = h;
    const n: V3 = [f.fn[t * 3], f.fn[t * 3 + 1], f.fn[t * 3 + 2]];
    // Der Strahl muss den Körper verlassen (Rückseite), nicht in ein anderes Stück hinein
    if (dot(n, d) <= 0.05) return 'Hinter dem Bereich liegt die Rückseite zu schräg oder es kommt noch etwas anderes. Setz den Bereich auf eine Stelle, hinter der eine einfache Rückwand liegt.';
    treffer.push({ t, p: [P[0] + d[0] * s, P[1] + d[1] * s, P[2] + d[2] * s] });
  }
  // Mitte des Bereichs: wo kommt sie hinten heraus? (zum Erkennen der Rückseite)
  const mitte: [number, number, number] = [0, 0, 0];
  for (const v of vorn) for (let k = 0; k < 3; k++) mitte[k] += f.pos[v * 3 + k] / vorn.length;
  // Ein Stück vor der Fläche starten, damit der Strahl den Bereich selbst nicht trifft
  const mitteStart: V3 = [mitte[0] - d[0] * 0.001, mitte[1] - d[1] * 0.001, mitte[2] - d[2] * 0.001];
  // Punkte hinten einsetzen und verbinden
  const betroffen: number[] = [];
  const hinten: number[] = [];
  for (const { t, p } of treffer) hinten.push(punktEinsetzen(f, t, p, betroffen));
  const schleife: number[] = [];
  for (let i = 0; i < hinten.length; i++) {
    const a = hinten[i];
    const b = hinten[(i + 1) % hinten.length];
    if (a === b) continue;
    const A = lage(f, a);
    const auge: V3 = [A[0] - d[0] * 1e4, A[1] - d[1] * 1e4, A[2] - d[2] * 1e4];
    const kette = linieEinsetzen(f, a, b, auge, betroffen);
    if (!kette) return 'Die Rückseite ließ sich nicht entlang des Bereichs ausschneiden.';
    for (const v of kette.slice(0, -1)) schleife.push(v);
  }
  const rueck = schleifeAufraeumen(schleife);
  if (rueck.length < 3) return 'Das Loch wäre zu klein.';
  // Rückseite: das Stück innerhalb der Linie, in dem die Mitte herauskommt
  const draussen2: number[] = [];
  for (let t = 0; t < f.nD; t++) if (!f.maske[t] && f.fa[t] > 1e-12) draussen2.push(t);
  const m = strahl(f, draussen2, mitteStart, d);
  if (!m) return 'Hinter der Mitte des Bereichs ist kein Ende des Körpers.';
  const hintenMaske = bereichAusSchleife(f, rueck, m[0]);
  if (typeof hintenMaske === 'string') return hintenMaske;
  for (let t = 0; t < f.nD; t++) if (hintenMaske[t] && f.maske[t]) return 'Das Loch käme wieder im Bereich selbst heraus.';
  const rueckGerichtet = randSchleife(f, hintenMaske);
  if (!rueckGerichtet) return 'Die Rückseite ist an der Stelle nicht sauber (mehrere Ränder).';
  const naechste = new Map<number, number>();
  rueckGerichtet.forEach((v, i) => naechste.set(v, rueckGerichtet[(i + 1) % rueckGerichtet.length]));
  // Wand: zwischen Randkante vorn F_j → F_j+1 und dem Stück der Rückseite von h_j+1 nach h_j
  const neu: { ecken: [number, number, number]; wie: number }[] = [];
  const wie = (() => {
    for (let t = 0; t < f.nD; t++) if (f.maske[t]) return t;
    return 0;
  })();
  const n = vorn.length;
  for (let j = 0; j < n; j++) {
    const F0 = vorn[j];
    const F1 = vorn[(j + 1) % n];
    const h0 = hinten[j];
    const h1 = hinten[(j + 1) % n];
    if (!naechste.has(h0) || !naechste.has(h1)) return 'Die Rückseite ließ sich nicht entlang des Bereichs ausschneiden.';
    const kette = [h1];
    while (kette[kette.length - 1] !== h0) {
      kette.push(naechste.get(kette[kette.length - 1])!);
      if (kette.length > rueckGerichtet.length) return 'Vorder- und Rückseite laufen verschieden herum; so lässt sich kein Loch bilden.';
    }
    neu.push({ ecken: [F0, F1, h1], wie });
    for (let k = 0; k + 1 < kette.length; k++) neu.push({ ecken: [F0, kette[k], kette[k + 1]], wie });
  }
  // Jede Kante der Rückseite muss genau einmal in der Wand vorkommen
  if (neu.length - n !== rueckGerichtet.length) return 'Vorder- und Rückseite laufen verschieden herum; so lässt sich kein Loch bilden.';
  const weg = new Set<number>();
  for (let t = 0; t < f.nD; t++) if (f.maske[t] || hintenMaske[t]) weg.add(t);
  const a: Aenderung = { dreiecke: new Set(), topologie: true };
  f.netzUmbauen(weg, neu, a);
  return a;
}
