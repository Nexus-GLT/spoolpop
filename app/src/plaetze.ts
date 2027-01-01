// Filamentplätze gehören der ganzen Datei, nicht einer Platte: Wer einen Platz neu belegt,
// färbt alles um, was ihn benutzt, auch auf Platten, die gerade nicht zu sehen sind.
// Deshalb zählt hier immer das ganze Modell, nie nur die Statistik der Ansicht.

import type { Knoten } from './baum.ts';
import type { TeilBemalung } from './bemalung.ts';

/** So viele Farben kann ein Modell haben (Plätze im Rechenkern) */
export const FARBEN_MAX = 16;

/** Plätze (1-basiert), die auf irgendeinem der Teile zu sehen sind, auch fein gemalte Stellen */
export function belegtePlaetze(teile: readonly TeilBemalung[]): Set<number> {
  const belegt = new Set<number>();
  const ablaufen = (k: Knoten) => {
    if (k.k) k.k.forEach(ablaufen);
    else belegt.add(k.f);
  };
  for (const tb of teile) {
    const da = new Uint8Array(256);
    const f = tb.filament;
    for (let d = 0; d < f.length; d++) da[f[d]] = 1;
    da.forEach((x, i) => x && belegt.add(i));
    tb.baeume.forEach(ablaufen);
    // Nicht lesbare Bemalung bleibt beim Speichern stehen: welche Plätze sie benutzt, sagt die Datei nicht.
  }
  return belegt;
}

/**
 * `anzahl` Plätze, die man neu belegen darf, ohne dass sich etwas im Modell umfärbt. Grundfarben
 * der Teile (dahin radiert der Radierer) kommen erst dran, wenn sonst nichts frei ist.
 * null = es gibt nicht mehr genug.
 */
export function freiePlaetze(teile: readonly TeilBemalung[], anzahl: number): number[] | null {
  const belegt = belegtePlaetze(teile);
  const grund = new Set(teile.map((tb) => tb.grund));
  const frei = Array.from({ length: FARBEN_MAX }, (_, i) => i + 1).filter((p) => !belegt.has(p));
  const reihe = [...frei.filter((p) => !grund.has(p)), ...frei.filter((p) => grund.has(p))];
  return reihe.length < anzahl ? null : reihe.slice(0, anzahl);
}
