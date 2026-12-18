// Modell-Check im Hintergrund (siehe pruefung.ts): bekommt Kopien der Teile, schickt Fortschritt und am Ende den Fund.

import { pruefen, type Pruefergebnis, type Pruefstand, type Pruefteil, type Pruefwahl } from './pruefung.ts';

export interface PruefAuftrag {
  teile: Pruefteil[];
  wahl: Pruefwahl;
}
export type PruefAntwort = { typ: 'stand'; stand: Pruefstand } | { typ: 'fertig'; ergebnis: Pruefergebnis } | { typ: 'fehler'; text: string };

const ort = self as unknown as { onmessage: ((e: MessageEvent<PruefAuftrag>) => void) | null; postMessage(m: PruefAntwort): void };

ort.onmessage = (e) => {
  try {
    const g = pruefen(e.data.teile, e.data.wahl);
    let letzte = -Infinity;
    for (;;) {
      const r = g.next();
      if (r.done) return ort.postMessage({ typ: 'fertig', ergebnis: r.value });
      const jetzt = performance.now();
      if (jetzt - letzte < 150) continue;
      letzte = jetzt;
      ort.postMessage({ typ: 'stand', stand: r.value });
    }
  } catch (err) {
    ort.postMessage({ typ: 'fehler', text: String(err instanceof Error ? (err.stack ?? err.message) : err) });
  }
};
