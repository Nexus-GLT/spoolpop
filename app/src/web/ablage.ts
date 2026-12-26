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

/** Nur, was nicht in die Datenbank passte. Große Modelle doppelt zu halten kostet auf dem iPhone zu viel. */
const imSpeicher = new Map<string, Eintrag>();

/** Zeile im Verzeichnis: alles außer dem Inhalt, damit Aufräumen die Dateien nicht laden muss */
interface Zeile {
  name: string;
  zeit: number;
  bytes: number;
}
let datenbank: Promise<IDBDatabase | null> | null = null;

function oeffnen(): Promise<IDBDatabase | null> {
  datenbank ??= new Promise((fertig) => {
    try {
      const a = indexedDB.open('spoolpop', 2);
      a.onupgradeneeded = () => {
        const db = a.result;
        const neu = !db.objectStoreNames.contains('dateien');
        if (neu) db.createObjectStore('dateien', { keyPath: 'name' });
        const verzeichnis = db.createObjectStore('verzeichnis', { keyPath: 'name' });
        if (neu) return;
        a.transaction!.objectStore('dateien').openCursor().onsuccess = (ev) => {
          const c = (ev.target as IDBRequest<IDBCursorWithValue | null>).result;
          if (!c) return;
          verzeichnis.put(zeile(c.value as Eintrag));
          c.continue();
        };
      };
      a.onsuccess = () => fertig(a.result);
      a.onerror = () => fertig(null);
    } catch {
      fertig(null);
    }
  });
  return datenbank;
}

async function auftrag<T>(art: IDBTransactionMode, tun: (dateien: IDBObjectStore, verzeichnis: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const db = await oeffnen();
  if (!db) return undefined;
  return new Promise((fertig, fehler) => {
    const t = db.transaction(['dateien', 'verzeichnis'], art);
    const a = tun(t.objectStore('dateien'), t.objectStore('verzeichnis'));
    // Beim Schreiben zählt erst das Ende des ganzen Vorgangs, vorher kann noch der Platz fehlen
    t.oncomplete = () => fertig(a.result);
    t.onabort = t.onerror = () => fehler(t.error ?? new Error('Ablage'));
  });
}

const gesamt = (e: Eintrag) => e.daten.byteLength + (e.neben ?? []).reduce((s, n) => s + n.daten.byteLength, 0);
const zeile = (e: Eintrag): Zeile => ({ name: e.name, zeit: e.zeit, bytes: gesamt(e) });

/** Ablegen. Gibt false zurück, wenn es nur für diesen Besuch gemerkt ist (kein Platz, privates Surfen). */
export async function ablegen(e: Eintrag): Promise<boolean> {
  try {
    if (!(await oeffnen())) throw new Error('keine Datenbank');
    await auftrag('readwrite', (dateien, verzeichnis) => {
      verzeichnis.put(zeile(e));
      return dateien.put(e);
    });
  } catch (f) {
    console.warn('[Spoolpop] Ablegen ging nicht:', f);
    imSpeicher.clear();
    imSpeicher.set(e.name, e);
    return false;
  }
  imSpeicher.delete(e.name);
  await aufraeumen(e.name).catch((f) => console.warn('[Spoolpop] Aufräumen ging nicht:', f));
  return true;
}

/** Der Inhalt gehört dem Aufrufer, er darf ihn weiterreichen (es ist immer eine eigene Kopie). */
export async function holen(name: string): Promise<Eintrag | null> {
  const da = imSpeicher.get(name);
  if (da) return { ...da, daten: da.daten.slice(0), neben: da.neben?.map((n) => ({ ...n, daten: n.daten.slice(0) })) };
  return (await auftrag<Eintrag>('readonly', (s) => s.get(name)).catch(() => undefined)) ?? null;
}

/** Gerade benutzt: rückt beim Aufräumen nach hinten */
export async function benutzt(name: string) {
  await auftrag('readwrite', (_, verzeichnis) => {
    const a = verzeichnis.get(name) as IDBRequest<Zeile | undefined>;
    a.onsuccess = () => {
      if (a.result) verzeichnis.put({ ...a.result, zeit: Date.now() });
    };
    return a;
  }).catch(() => undefined);
}

export async function loeschen(name: string) {
  imSpeicher.delete(name);
  await auftrag('readwrite', (dateien, verzeichnis) => {
    verzeichnis.delete(name);
    return dateien.delete(name);
  }).catch(() => undefined);
}

/** Die ältesten Dateien weg, wenn es zu viele oder zu große werden */
async function aufraeumen(behalten: string) {
  const liste = await auftrag<Zeile[]>('readonly', (_, verzeichnis) => verzeichnis.getAll());
  for (const n of zuViel(liste ?? [], behalten)) await loeschen(n);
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
