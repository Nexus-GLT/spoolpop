// Zwei Finger schieben und zoomen: Die Stelle, die beim Aufsetzen zwischen den Fingern lag, bleibt
// zwischen den Fingern. Reine Rechnung ohne Browser, damit sie sich testen lässt.

export interface Punkt {
  x: number;
  y: number;
}

export interface Blick {
  /** Drehpunkt */
  ziel: [number, number, number];
  /** Abstand Kamera–Drehpunkt */
  abstand: number;
}

export interface Rahmen {
  /** Achsen der Kamera in der Welt */
  rechts: [number, number, number];
  oben: [number, number, number];
  /** halber Öffnungswinkel senkrecht (Bogenmaß) */
  halberWinkel: number;
  mitte: Punkt;
  hoehe: number;
}

export const mitteVon = (a: Punkt, b: Punkt): Punkt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
/** Mindestens 20 Pixel, sonst springt der Zoom bei eng stehenden Fingern */
export const weite = (a: Punkt, b: Punkt) => Math.max(20, Math.hypot(a.x - b.x, a.y - b.y));

/** Neuer Blick, wenn die Finger von `von` nach `nach` gewandert sind */
export function schwenken(b: Blick, r: Rahmen, von: [Punkt, Punkt], nach: [Punkt, Punkt], grenzen: [number, number]): Blick {
  const jePixel = (2 * Math.tan(r.halberWinkel)) / r.hoehe;
  const m0 = mitteVon(...von);
  const m1 = mitteVon(...nach);
  const abstand = Math.min(grenzen[1], Math.max(grenzen[0], (b.abstand * weite(...von)) / weite(...nach)));
  const dx = ((m0.x - r.mitte.x) * b.abstand - (m1.x - r.mitte.x) * abstand) * jePixel;
  const dy = ((r.mitte.y - m0.y) * b.abstand - (r.mitte.y - m1.y) * abstand) * jePixel;
  const ziel = b.ziel.map((z, i) => z + r.rechts[i] * dx + r.oben[i] * dy) as Blick['ziel'];
  return { ziel, abstand };
}
