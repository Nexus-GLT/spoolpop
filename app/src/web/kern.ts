// Ersatz für „@tauri-apps/api/core“ in der Browser-Fassung (vite.config.ts tauscht ihn ein).
// Rechenbefehle gehen an den Rechenkern im Worker, alles mit Dateien macht der Browser selbst.

import type { Antwort } from './kernWorker.ts';
import { ablegen, benutzt, holen, loeschen, SICHERUNG } from './ablage.ts';
import { weitergeben } from './weitergeben.ts';

const worker = new Worker(new URL('./kernWorker.ts', import.meta.url), { type: 'module' });
const offen = new Map<number, { fertig: (w: unknown) => void; fehler: (e: unknown) => void }>();
/** Wo der Kern gestolpert ist (für den Fehlerbericht) */
const abstuerze: string[] = [];
let zaehler = 0;

worker.onmessage = (ev: MessageEvent<Antwort>) => {
  const r = ev.data;
  const o = offen.get(r.nr);
  offen.delete(r.nr);
  if (!o) return;
  if ('fehler' in r) {
    if (r.absturz) {
      abstuerze.push(r.absturz);
      console.error('[Spoolpop] Rechenkern:', r.absturz);
    }
    // Wie bei Tauri kommen Fehler als Text
    o.fehler(r.fehler);
  } else o.fertig('bytes' in r ? r.bytes : r.json);
};
worker.onerror = (e) => {
  for (const o of offen.values()) o.fehler(`Der Rechenkern startet nicht: ${e.message || 'dieser Browser ist zu alt'}`);
  offen.clear();
};

/** Mit `abgeben` wandert `roh` ohne Kopie zum Rechenkern und ist hier danach leer. */
function rechnen<T>(befehl: string, angaben: unknown = {}, roh?: Uint8Array, abgeben = false): Promise<T> {
  return new Promise((fertig, fehler) => {
    const nr = ++zaehler;
    offen.set(nr, { fertig: fertig as (w: unknown) => void, fehler });
    worker.postMessage({ nr, befehl, angaben, roh }, abgeben && roh ? [roh.buffer] : []);
  });
}

/** „FWS1“: Länge, JSON, dann die Datei */
async function packen(einstellungen: unknown): Promise<{ name: string; hinweise: string[]; daten: ArrayBuffer }> {
  const p = await rechnen<ArrayBuffer>('projekt_packen', { einstellungen });
  const n = new DataView(p).getUint32(4, true);
  const info = JSON.parse(new TextDecoder().decode(new Uint8Array(p, 8, n))) as { name: string; hinweise: string[] };
  return { ...info, daten: p.slice(8 + n) };
}

async function datei(adresse: string): Promise<ArrayBuffer> {
  const r = await fetch(adresse);
  if (!r.ok) throw new Error(`${adresse}: ${r.status}`);
  return r.arrayBuffer();
}

const DREIMF = 'model/3mf';

/** Befehle, die im Programm Dateien anfassen */
const imBrowser: Record<string, (a: Record<string, unknown>) => Promise<unknown>> = {
  async modell_laden({ pfad }) {
    const e = await holen(String(pfad));
    if (!e) throw 'Diese Datei ist nicht mehr da. Bitte noch einmal öffnen.';
    for (const n of e.neben ?? []) await rechnen('datei_daneben', { name: n.name }, new Uint8Array(n.daten), true);
    // Die Sicherung heißt wie die Datei, aus der sie entstanden ist (quelle_setzen kommt danach)
    const daten = await rechnen<ArrayBuffer>('modell_laden', { pfad: e.name }, new Uint8Array(e.daten), true);
    if (e.name !== SICHERUNG) void benutzt(e.name);
    return daten;
  },
  async beispiel_ablegen() {
    const adresse = (await import('../../src-tauri/beispiel/Pilz.stl?url')).default;
    await ablegen({ name: 'Pilz.stl', daten: await datei(adresse), zeit: Date.now() });
    return 'Pilz.stl';
  },
  async startdatei() {
    return null;
  },
  async neuer_ort({ pfad }) {
    return pfad;
  },
  async speichern({ einstellungen }) {
    const p = await packen(einstellungen);
    const bleibt = await ablegen({ name: p.name, daten: p.daten, zeit: Date.now() });
    void weitergeben(p.name, p.daten, DREIMF);
    const hinweise = bleibt ? p.hinweise : [...p.hinweise, 'Auf diesem Gerät ist kein Platz zum Ablegen. Bitte die Datei gleich weitergeben oder sichern.'];
    return { pfad: p.name, hinweise, programm: null };
  },
  in_bambu_oeffnen: (a) => imBrowser.speichern(a),
  async im_ordner_zeigen({ pfad }) {
    const e = await holen(String(pfad));
    if (!e) throw 'Diese Datei ist nicht mehr da.';
    void weitergeben(e.name, e.daten, e.name.endsWith('.3mf') ? DREIMF : 'application/zip');
  },
  async sicherung_schreiben({ einstellungen }) {
    const quelle = await rechnen<string>('speichern_vorschlag');
    const p = await packen(einstellungen);
    await ablegen({ name: SICHERUNG, daten: p.daten, zeit: Date.now(), quelle });
  },
  async sicherung_finden() {
    const e = await holen(SICHERUNG);
    return e && { datei: SICHERUNG, quelle: e.quelle ?? e.name, zeit: Math.round(e.zeit / 1000) };
  },
  sicherung_loeschen: () => loeschen(SICHERUNG),
  async fehlerbericht_schreiben({ auftrag }) {
    const a = auftrag as { name: string; texte: [string, string][] };
    if (abstuerze.length) a.texte.push(['rechenkern.txt', abstuerze.join('\r\n')]);
    const daten = await rechnen<ArrayBuffer>('fehlerbericht_packen', { auftrag: a });
    const name = `${a.name}.zip`;
    await ablegen({ name, daten, zeit: Date.now() });
    return name;
  },
};

export async function invoke<T>(befehl: string, angaben?: Record<string, unknown> | Uint8Array): Promise<T> {
  if (angaben instanceof Uint8Array) return rechnen<T>(befehl, {}, angaben);
  if (Object.hasOwn(imBrowser, befehl)) return (await imBrowser[befehl](angaben ?? {})) as T;
  return rechnen<T>(befehl, angaben);
}
