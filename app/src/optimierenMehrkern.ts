// Optimieren auf mehreren Kernen (0.9.8): Bei großen Teilen (Hunderttausende Dreiecke) rechnet der teure letzte
// Schritt (neue Bemalung je Dreieck am Rand) in mehreren Workern gleichzeitig, jeder einen Abschnitt der Dreiecke.
// Die Vorarbeit (Stichproben, Randpunkte, Ränder) macht jeder Worker selbst; sie ist kurz und kommt überall gleich heraus.
// Geht etwas schief (kein Worker möglich, zu wenig Speicher), rechnet alles wie bisher auf einem Kern.

import { blatt, type Knoten } from './baum.ts';
import type { TeilBemalung } from './bemalung.ts';
import { teilOptimieren, type OptimierWahl, type Optimiert, type Takt } from './optimieren.ts';
import type { WorkerAntwort, WorkerAuftrag } from './optimierWorker.ts';

/** Ab so vielen Dreiecken lohnt sich die Aufteilung (darunter dauert Optimieren ohnehin nur Sekunden) */
export const MEHRKERN_AB = 250_000;

/** Wie viele Worker: ein Kern bleibt für die Oberfläche frei, höchstens 6 (jeder braucht eine Kopie des Teils) */
export function kernZahl(dreiecke: number): number {
  const da = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 1;
  let n = Math.min(6, da - 1);
  // Sehr große Teile: weniger Kopien auf einmal
  if (dreiecke > 4_000_000) n = Math.min(n, 4);
  return Math.max(1, n);
}

/** Baut einen vom Worker zurückgeschickten Baum mit den gemeinsamen Blättern dieser Seite neu auf */
function einbuergern(k: Knoten): Knoten {
  if (!k.k) return blatt(k.f);
  return { f: k.f, s: k.s, b: k.b, k: k.k.map(einbuergern) };
}

export async function teilOptimierenMehrkern(tb: TeilBemalung, w: OptimierWahl, takt: Takt = () => {}): Promise<Optimiert & { kerne: number }> {
  const n = kernZahl(tb.dreiecke);
  if (tb.dreiecke < MEHRKERN_AB || n < 2 || typeof Worker === 'undefined') return { ...(await teilOptimieren(tb, w, takt)), kerne: 1 };
  const t0 = performance.now();
  const worker: Worker[] = [];
  const anteile = new Array<number>(n).fill(0);
  const ergebnisse = new Array<Optimiert | null>(n).fill(null);
  let fehler: string | null = null;
  try {
    const baeume = [...tb.baeume];
    for (let k = 0; k < n; k++) {
      let wk: Worker;
      try {
        wk = new Worker(new URL('./optimierWorker.ts', import.meta.url), { type: 'module' });
      } catch (e) {
        fehler = String(e);
        break;
      }
      worker.push(wk);
      wk.onmessage = (e: MessageEvent<WorkerAntwort>) => {
        const m = e.data;
        if (m.typ === 'takt') anteile[k] = m.anteil;
        else if (m.typ === 'fertig') {
          anteile[k] = 1;
          ergebnisse[k] = { aenderungen: m.aenderungen, orte: m.orte, waagerecht: m.waagerecht, info: m.info };
        } else fehler = m.text;
      };
      wk.onerror = (e) => {
        fehler = e.message || 'Worker-Fehler';
        e.preventDefault();
      };
      const auftrag: WorkerAuftrag = {
        // Kopien: Jeder Worker bekommt seine eigenen (die Seite rechnet und malt weiter mit ihren)
        positionen: tb.teil.positionen,
        indizes: tb.teil.indizes,
        filament: tb.teil.filament,
        grund: tb.grund,
        gespiegelt: tb.gespiegelt,
        baeume,
        wahl: w,
        k,
        n,
      };
      wk.postMessage(auftrag);
    }
    // Warten, dabei Fortschritt melden; takt wirft bei „Abbrechen“
    while (ergebnisse.some((r) => !r) && !fehler) {
      await new Promise((r) => setTimeout(r, 100));
      await takt(anteile.reduce((a, b) => a + b, 0) / n);
    }
  } catch (e) {
    for (const wk of worker) wk.terminate();
    throw e;
  }
  for (const wk of worker) wk.terminate();
  if (fehler) {
    // Ein Kern ist ausgestiegen: dann eben wie bisher auf einem
    console.warn('[Spoolpop] Optimieren auf mehreren Kernen ging nicht, rechne auf einem:', fehler);
    return { ...(await teilOptimieren(tb, w, takt)), kerne: 1 };
  }
  const r: Optimiert & { kerne: number } = { aenderungen: [], orte: [], waagerecht: ergebnisse[0]!.waagerecht, kerne: n };
  const info: Record<string, number> = { ...(ergebnisse[0]!.info ?? {}), kerne: n, bearbeitet: 0 };
  for (const e of ergebnisse) {
    for (const a of e!.aenderungen) r.aenderungen.push({ d: a.d, k: einbuergern(a.k) });
    for (const o of e!.orte) r.orte.push(o);
    info.bearbeitet += e!.info?.bearbeitet ?? 0;
  }
  info.tGesamt = performance.now() - t0;
  r.info = info;
  return r;
}
