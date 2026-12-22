// Bemalung eines Dreiecks als Unterteilungsbaum im Bambu-Format („paint_color“).
//
// Der Text wird von hinten gelesen, jede Hex-Ziffer liefert 4 Bits, das niedrigste zuerst.
// Knoten: 2 Bits „geteilte Seiten“ (0 = Blatt). Blatt: 2 Bits Zustand (3 = weitere 4 Bits,
// Zustand = 3 + Wert). Geteilt: 2 Bits „besondere Ecke“, dann die Kinder, das letzte zuerst.
// Zustand 0 = Filament des Teils, sonst die Filamentnummer.
//
// Teilung (Ecken ab der besonderen Ecke gezählt: r0, r1, r2):
// - 1 Seite:  Mitte m von r1–r2,                  Kinder (r0 r1 m), (m r2 r0)
// - 2 Seiten: Mitten a von r0–r1, c von r2–r0,     Kinder (r0 a c), (a r1 c), (r1 r2 c)
// - 3 Seiten: Mitten a, b, c von r0–r1, r1–r2, r2–r0, Kinder (r0 a c), (a r1 b), (b r2 c), (a b c)
//
// Hier im Baum steht in jedem Blatt das tatsächliche Filament (nie 0). Beim Schreiben
// wird das Filament des Teils wieder zu 0. Knoten werden nie verändert, sondern ersetzt;
// so kann „Rückgängig“ einfach den alten Knoten zurücklegen.

export interface Knoten {
  /** Filament des Blatts (1-basiert); bei geteilten Knoten 0 */
  readonly f: number;
  /** Zahl der geteilten Seiten (0 = Blatt) */
  readonly s: number;
  /** besondere Ecke */
  readonly b: number;
  readonly k: readonly Knoten[] | null;
}

/** Eine Ecke mit beliebigen Werten (Lage, Normale, Schwerpunktkoordinaten …), die beim Teilen gemittelt werden */
export type Ecke = readonly number[];

export const MAX_TIEFE = 18;

const BLAETTER: Knoten[] = [];
export function blatt(f: number): Knoten {
  return (BLAETTER[f] ??= Object.freeze({ f, s: 0, b: 0, k: null }));
}

// ------------------------------------------------------------ Lesen und Schreiben

/** Liest einen Bemalungstext. `null` bei unlesbarem Text. */
export function lesen(text: string, grund: number): Knoten | null {
  let pos = text.length - 1;
  let wert = 0;
  let rest = 0;
  const bit = (): number => {
    if (rest === 0) {
      if (pos < 0) throw new Error('zu kurz');
      const z = parseInt(text[pos--], 16);
      if (Number.isNaN(z)) throw new Error('keine Hex-Ziffer');
      wert = z;
      rest = 4;
    }
    const b = wert & 1;
    wert >>= 1;
    rest--;
    return b;
  };
  const zahl = (bits: number) => {
    let n = 0;
    for (let i = 0; i < bits; i++) n |= bit() << i;
    return n;
  };
  const knoten = (tiefe: number): Knoten => {
    if (tiefe > 40) throw new Error('zu tief');
    const s = zahl(2);
    if (s > 0) {
      const b = zahl(2);
      const k: Knoten[] = new Array(s + 1);
      for (let i = s; i >= 0; i--) k[i] = knoten(tiefe + 1);
      return { f: 0, s, b, k };
    }
    let z = zahl(2);
    if (z === 3) z = 3 + zahl(4);
    return blatt(z === 0 ? grund : z);
  };
  try {
    return knoten(0);
  } catch {
    return null;
  }
}

/** Schreibt einen Baum als Bemalungstext (Großbuchstaben, wie Bambu Studio). */
export function schreiben(wurzel: Knoten, grund: number): string {
  const bits: number[] = [];
  const zwei = (v: number) => bits.push(v & 1, (v >> 1) & 1);
  const rek = (k: Knoten) => {
    if (k.k) {
      zwei(k.s);
      zwei(k.b);
      for (let i = k.k.length - 1; i >= 0; i--) rek(k.k[i]);
      return;
    }
    zwei(0);
    const z = k.f === grund ? 0 : k.f;
    if (z < 3) zwei(z);
    else {
      zwei(3);
      const n = z - 3;
      bits.push(n & 1, (n >> 1) & 1, (n >> 2) & 1, (n >> 3) & 1);
    }
  };
  rek(wurzel);
  const ziffern: string[] = [];
  for (let i = 0; i < bits.length; i += 4) {
    ziffern.push('0123456789ABCDEF'[bits[i] | (bits[i + 1] << 1) | ((bits[i + 2] ?? 0) << 2) | ((bits[i + 3] ?? 0) << 3)]);
  }
  return ziffern.reverse().join('');
}

// ------------------------------------------------------------ Geometrie

function mitte(a: Ecke, b: Ecke): number[] {
  const m = new Array<number>(a.length);
  for (let i = 0; i < a.length; i++) m[i] = (a[i] + b[i]) / 2;
  return m;
}

/** Ecken der Kinder eines geteilten Knotens (Reihenfolge wie im Baum). */
export function kinderEcken(s: number, b: number, e0: Ecke, e1: Ecke, e2: Ecke): [Ecke, Ecke, Ecke][] {
  const e = [e0, e1, e2];
  const r0 = e[b % 3];
  const r1 = e[(b + 1) % 3];
  const r2 = e[(b + 2) % 3];
  if (s === 1) {
    const m = mitte(r1, r2);
    return [
      [r0, r1, m],
      [m, r2, r0],
    ];
  }
  if (s === 2) {
    const a = mitte(r0, r1);
    const c = mitte(r2, r0);
    return [
      [r0, a, c],
      [a, r1, c],
      [r1, r2, c],
    ];
  }
  const a = mitte(r0, r1);
  const m = mitte(r1, r2);
  const c = mitte(r2, r0);
  return [
    [r0, a, c],
    [a, r1, m],
    [m, r2, c],
    [a, m, c],
  ];
}

/** Ruft `besuch` für jedes Blatt auf (Tiefensuche, immer in derselben Reihenfolge). */
export function blaetter(k: Knoten, e0: Ecke, e1: Ecke, e2: Ecke, besuch: (a: Ecke, b: Ecke, c: Ecke, f: number) => void) {
  if (!k.k) {
    besuch(e0, e1, e2, k.f);
    return;
  }
  const kinder = kinderEcken(k.s, k.b, e0, e1, e2);
  for (let i = 0; i < k.k.length; i++) blaetter(k.k[i], kinder[i][0], kinder[i][1], kinder[i][2], besuch);
}

export function blattZahl(k: Knoten): number {
  if (!k.k) return 1;
  let n = 0;
  for (const c of k.k) n += blattZahl(c);
  return n;
}

/** Flächenanteile der Kinder in Baum-Reihenfolge */
const ANTEILE: Record<number, number[]> = { 1: [0.5, 0.5], 2: [0.25, 0.25, 0.5], 3: [0.25, 0.25, 0.25, 0.25] };

/** Addiert die Flächenanteile je Filament (Index = Filament) */
export function flaechen(k: Knoten, anteil: number, ziel: number[]) {
  if (!k.k) {
    ziel[k.f] = (ziel[k.f] ?? 0) + anteil;
    return;
  }
  const a = ANTEILE[k.s];
  for (let i = 0; i < k.k.length; i++) flaechen(k.k[i], anteil * a[i], ziel);
}

/** Filament mit der größten Fläche (bei Gleichstand das kleinere) */
export function hauptfilament(k: Knoten): number {
  if (!k.k) return k.f;
  const fl: number[] = [];
  flaechen(k, 1, fl);
  let bestes = 0;
  for (let f = 1; f < fl.length; f++) if ((fl[f] ?? 0) > (fl[bestes] ?? 0) + 1e-12) bestes = f;
  return bestes;
}

/** Fasst Kinder zusammen, die alle dasselbe Filament haben. */
export function zusammenfassen(k: Knoten): Knoten {
  if (!k.k) return k;
  const f = k.k[0].k ? -1 : k.k[0].f;
  if (f < 0) return k;
  for (const c of k.k) if (c.k || c.f !== f) return k;
  return blatt(f);
}

/**
 * Liefert das Blatt, in dem ein Punkt liegt. `punkt` und die Ecken sind
 * Schwerpunktkoordinaten [w0, w1, w2] bezogen auf das ganze Dreieck.
 */
export function blattBei(k: Knoten, punkt: Ecke): Knoten {
  let e: [Ecke, Ecke, Ecke] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  while (k.k) {
    const kinder = kinderEcken(k.s, k.b, e[0], e[1], e[2]);
    let beste = 0;
    let besterWert = -Infinity;
    for (let i = 0; i < kinder.length; i++) {
      // kleinste Schwerpunktkoordinate des Punkts im Kind: >= 0 heißt „drin“
      const w = innenMass(kinder[i], punkt);
      if (w > besterWert) {
        besterWert = w;
        beste = i;
      }
    }
    e = kinder[beste];
    k = k.k[beste];
  }
  return k;
}

/** Wie weit liegt der Punkt innerhalb des Teildreiecks (kleinste eigene Schwerpunktkoordinate). */
function innenMass(t: [Ecke, Ecke, Ecke], p: Ecke): number {
  // Im 2D-Raum (w1, w2) rechnen
  const ax = t[0][1], ay = t[0][2];
  const bx = t[1][1], by = t[1][2];
  const cx = t[2][1], cy = t[2][2];
  const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (det === 0) return -Infinity;
  const l1 = ((p[1] - ax) * (cy - ay) - (cx - ax) * (p[2] - ay)) / det;
  const l2 = ((bx - ax) * (p[2] - ay) - (p[1] - ax) * (by - ay)) / det;
  return Math.min(1 - l1 - l2, l1, l2);
}

/** Ersetzt die Filamente einzelner Blätter (Nummer in Aufzählungsreihenfolge). */
export function blaetterSetzen(k: Knoten, neu: (nr: number, f: number) => number): Knoten {
  let nr = 0;
  const rek = (k: Knoten): Knoten => {
    if (!k.k) {
      const f = neu(nr++, k.f);
      return f === k.f ? k : blatt(f);
    }
    let anders = false;
    const kinder = k.k.map((c) => {
      const n = rek(c);
      if (n !== c) anders = true;
      return n;
    });
    return anders ? zusammenfassen({ f: 0, s: k.s, b: k.b, k: kinder }) : k;
  };
  return rek(k);
}

// ------------------------------------------------------------ Malen

export const AUSSEN = 0;
export const INNEN = 1;
export const RAND = 2;

export interface Pinsel {
  /** Neues Filament */
  f: number;
  /** Liegt das Teildreieck ganz außen, ganz innen oder am Rand des Pinsels? */
  lage(a: Ecke, b: Ecke, c: Ecke): number;
  /** Welche Seiten sollen geteilt werden? Bit i = Seite gegenüber Ecke i. 0 = nicht teilen */
  teilen(a: Ecke, b: Ecke, c: Ecke): number;
  /** Für kleine Teildreiecke am Rand: gehört es dazu? (meist: liegt der Schwerpunkt innen?) */
  innen(a: Ecke, b: Ecke, c: Ecke): boolean;
}

/** Teilt ein Blatt so, dass genau die Seiten aus `maske` geteilt werden. */
function geteilt(maske: number, f: number): Knoten {
  const zahl = (maske & 1) + ((maske >> 1) & 1) + ((maske >> 2) & 1);
  let b = 0;
  if (zahl === 1) b = maske === 1 ? 0 : maske === 2 ? 1 : 2; // geteilte Seite
  else if (zahl === 2) b = (maske & 1) === 0 ? 0 : (maske & 2) === 0 ? 1 : 2; // behaltene Seite
  const kinder = new Array<Knoten>(zahl + 1).fill(blatt(f));
  return { f: 0, s: zahl, b, k: kinder };
}

/** Malt mit einem Pinsel in einen Baum. Liefert denselben Knoten, wenn sich nichts ändert. */
export function malen(k: Knoten, e0: Ecke, e1: Ecke, e2: Ecke, p: Pinsel, tiefe = 0): Knoten {
  const lage = p.lage(e0, e1, e2);
  if (lage === AUSSEN) return k;
  if (lage === INNEN) return !k.k && k.f === p.f ? k : blatt(p.f);
  const vorher = k;
  if (!k.k) {
    if (k.f === p.f) return k;
    const maske = tiefe < MAX_TIEFE ? p.teilen(e0, e1, e2) : 0;
    if (maske === 0) return p.innen(e0, e1, e2) ? blatt(p.f) : k;
    k = geteilt(maske, k.f);
  }
  const kinder = kinderEcken(k.s, k.b, e0, e1, e2);
  let anders = false;
  const neu = k.k!.map((c, i) => {
    const n = malen(c, kinder[i][0], kinder[i][1], kinder[i][2], p, tiefe + 1);
    if (n !== c) anders = true;
    return n;
  });
  if (!anders) return vorher;
  return zusammenfassen({ f: 0, s: k.s, b: k.b, k: neu });
}

/** Seiten länger als `grenze` (Bit i = Seite gegenüber Ecke i), Lage in den ersten 3 Werten */
export function langeSeiten(a: Ecke, b: Ecke, c: Ecke, grenze: number): number {
  const g2 = grenze * grenze;
  const l = (p: Ecke, q: Ecke) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
  return (l(b, c) > g2 ? 1 : 0) | (l(c, a) > g2 ? 2 : 0) | (l(a, b) > g2 ? 4 : 0);
}

/** Wie `malen`, ändert aber nur Blätter mit Filament `nur` (Ring auf einer Farbfläche: Nachbarfarben bleiben) */
export function malenNurFarbe(k: Knoten, e0: Ecke, e1: Ecke, e2: Ecke, p: Pinsel, nur: number): Knoten {
  if (!k.k) return k.f === nur ? malen(k, e0, e1, e2, p) : k;
  const kinder = kinderEcken(k.s, k.b, e0, e1, e2);
  let anders = false;
  const neu = k.k.map((c, i) => {
    const n = malenNurFarbe(c, kinder[i][0], kinder[i][1], kinder[i][2], p, nur);
    if (n !== c) anders = true;
    return n;
  });
  return anders ? zusammenfassen({ f: 0, s: k.s, b: k.b, k: neu }) : k;
}
