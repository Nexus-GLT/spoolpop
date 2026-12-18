/**
 * Lange Rechnungen in Häppchen: Die Rechnung ist ein Generator, der zwischendurch `yield` macht. Wer
 * die Oberfläche am Leben halten will, geht Schritt für Schritt; wer nur das Ergebnis braucht, nimmt
 * `auslaufen`.
 */
export type Rechnung<T> = Generator<void, T>;

/** In einem Rutsch bis zum Ergebnis */
export function auslaufen<T>(g: Rechnung<T>): T {
  for (;;) {
    const s = g.next();
    if (s.done) return s.value;
  }
}

/** Sagt, wann es wieder Zeit für eine Pause ist */
export class Takt {
  private seit = performance.now();
  /** true, wenn seit der letzten Pause `ms` vergangen sind. Nach der Pause `weiter()` rufen. */
  faellig(ms = 200): boolean {
    return performance.now() - this.seit >= ms;
  }
  weiter() {
    this.seit = performance.now();
  }
}
