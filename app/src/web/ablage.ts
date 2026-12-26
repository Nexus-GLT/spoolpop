// Dateien im Browser: Was geöffnet oder gespeichert wurde, bleibt in der Ablage des Geräts
// (IndexedDB). Es verlässt das Gerät nie von selbst. Ohne Ablage (privates Surfen) reicht der Speicher
// der Seite, dann ist nach dem Schließen alles weg.

export interface Eintrag {
  name: string;
  daten: ArrayBuffer;
  /** Millisekunden seit 1970, zuletzt benutzt */
  zeit: number;
  /** Dateien daneben (Farbtabelle und Bilder zu OBJ und glTF) */
  neben?: { name: string; daten: ArrayBuffer }[];
  /** Nur bei der Auto-Sicherung: die Datei, die geöffnet war */
  quelle?: string;
}

/** Schlüssel der Auto-Sicherung; sie wird nie aufgeräumt */
export const SICHERUNG = 'Sicherung.3mf';
const HOECHSTENS = 12;
const HOECHSTENS_BYTES = 400 * 1024 * 1024;

const imSpeicher = new Map<string, Eintrag>();
let datenbank: Promise<IDBDatabase | null> | null = null;

function oeffnen(): Promise<IDBDatabase | null> {
  datenbank ??= new Promise((fertig) => {
    try {
      const a = indexedDB.open('spoolpop', 1);
      a.onupgradeneeded = () => a.result.createObjectStore('dateien', { keyPath: 'name' });
      a.onsuccess = () => fertig(a.result);
      a.onerror = () => fertig(null);
    } catch {
      fertig(null);
    }
  });
  return datenbank;
}

async function auftrag<T>(art: IDBTransactionMode, tun: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const db = await oeffnen();
  if (!db) return undefined;
  return new Promise((fertig, fehler) => {
    const t = db.transaction('dateien', art);
    const a = tun(t.objectStore('dateien'));
    // Beim Schreiben zählt erst das Ende des ganzen Vorgangs, vorher kann noch der Platz fehlen
    t.oncomplete = () => fertig(a.result);
    t.onabort = t.onerror = () => fehler(t.error ?? new Error('Ablage'));
  });
}

const gesamt = (e: Eintrag) => e.daten.byteLength + (e.neben ?? []).reduce((s, n) => s + n.daten.byteLength, 0);

/** Ablegen. Gibt false zurück, wenn es nur für diesen Besuch gemerkt ist (kein Platz, privates Surfen). */
export async function ablegen(e: Eintrag): Promise<boolean> {
  imSpeicher.clear();
  imSpeicher.set(e.name, e);
  try {
    if (!(await oeffnen())) return false;
    await auftrag('readwrite', (s) => s.put(e));
    await aufraeumen(e.name);
    return true;
  } catch (f) {
    console.warn('[Spoolpop] Ablegen ging nicht:', f);
    return false;
  }
}

export async function holen(name: string): Promise<Eintrag | null> {
  const da = imSpeicher.get(name);
  if (da) return da;
  return (await auftrag<Eintrag>('readonly', (s) => s.get(name)).catch(() => undefined)) ?? null;
}

export async function loeschen(name: string) {
  imSpeicher.delete(name);
  await auftrag('readwrite', (s) => s.delete(name)).catch(() => undefined);
}

/** Die ältesten Dateien weg, wenn es zu viele oder zu große werden */
async function aufraeumen(behalten: string) {
  const db = await oeffnen();
  if (!db) return;
  const liste: { name: string; zeit: number; bytes: number }[] = [];
  await new Promise<void>((fertig, fehler) => {
    const a = db.transaction('dateien').objectStore('dateien').openCursor();
    a.onerror = () => fehler(a.error);
    a.onsuccess = () => {
      const c = a.result;
      if (!c) return fertig();
      const e = c.value as Eintrag;
      liste.push({ name: e.name, zeit: e.zeit, bytes: gesamt(e) });
      c.continue();
    };
  });
  for (const n of zuViel(liste, behalten)) await loeschen(n);
}

/** Welche Dateien weichen müssen: die ältesten zuerst, nie die Sicherung und nie `behalten` */
export function zuViel(liste: { name: string; zeit: number; bytes: number }[], behalten: string): string[] {
  const weg: string[] = [];
  let bytes = 0;
  let zahl = 0;
  for (const e of [...liste].sort((a, b) => b.zeit - a.zeit)) {
    bytes += e.bytes;
    if (e.name === SICHERUNG) continue;
    zahl++;
    if (e.name !== behalten && (zahl > HOECHSTENS || bytes > HOECHSTENS_BYTES)) {
      weg.push(e.name);
      bytes -= e.bytes;
      zahl--;
    }
  }
  return weg;
}
