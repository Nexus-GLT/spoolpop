// Rechnet einen Abschnitt von „Optimieren“ auf einem eigenen Kern (siehe optimierenMehrkern.ts).
// Bekommt die Form und Bemalung eines Teils, schickt Fortschritt und am Ende die Änderungen zurück.

import type { Knoten } from './baum.ts';
import { TeilBemalung } from './bemalung.ts';
import type { TeilDaten } from './modell.ts';
import { teilOptimieren, type OptimierWahl } from './optimieren.ts';

export interface WorkerAuftrag {
  positionen: Float32Array;
  indizes: Uint32Array;
  filament: Uint8Array;
  grund: number;
  gespiegelt: boolean;
  baeume: [number, Knoten][];
  wahl: OptimierWahl;
  k: number;
  n: number;
}

export type WorkerAntwort =
  | { typ: 'takt'; anteil: number }
  | {
      typ: 'fertig';
      aenderungen: { d: number; k: Knoten }[];
      orte: [number, number, number][];
      waagerecht: number;
      info?: Record<string, number>;
    }
  | { typ: 'fehler'; text: string };

const ort = self as unknown as { onmessage: ((e: MessageEvent<WorkerAuftrag>) => void) | null; postMessage(m: WorkerAntwort): void };

ort.onmessage = (e) => {
  const a = e.data;
  const teil = {
    kopf: { name: '', objekt: '', objekt_nr: 0, platte: 0, punkte: a.positionen.length / 3, dreiecke: a.filament.length, grund: a.grund, gespiegelt: a.gespiegelt, geteilt: 0 },
    positionen: a.positionen,
    indizes: a.indizes,
    filament: a.filament,
    geteilt: new Map<number, string>(),
    scanfarben: null,
  } as unknown as TeilDaten;
  const tb = new TeilBemalung(0, teil);
  for (const [d, k] of a.baeume) tb.baeume.set(d, k);
  let letzte = 0;
  teilOptimieren(
    tb,
    a.wahl,
    (anteil) => {
      const jetzt = performance.now();
      if (jetzt - letzte < 150) return;
      letzte = jetzt;
      ort.postMessage({ typ: 'takt', anteil });
    },
    { k: a.k, n: a.n },
  ).then(
    (r) => ort.postMessage({ typ: 'fertig', aenderungen: r.aenderungen, orte: r.orte, waagerecht: r.waagerecht, info: r.info }),
    (err) => ort.postMessage({ typ: 'fehler', text: String(err instanceof Error ? err.message : err) }),
  );
};
