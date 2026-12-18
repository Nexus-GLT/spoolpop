// Liest das Binärformat „FWM1“ aus dem Rust-Rechenkern (siehe kern/src/uebertragung.rs).

export interface FilamentKopf {
  farbe: string;
  name: string;
  typ: string;
}

export interface PlatteKopf {
  name: string;
  versatz: [number, number];
}

export interface TeilKopf {
  name: string;
  objekt: string;
  objekt_nr: number;
  platte: number;
  punkte: number;
  dreiecke: number;
  /** Filament des Teils (für unbemalte Dreiecke) */
  grund: number;
  /** Bemalung bezieht sich auf die Ecken in der Reihenfolge 1, 3, 2 */
  gespiegelt: boolean;
  /** Zahl der fein unterteilten Dreiecke */
  geteilt: number;
  /** Scanfarben je Dreieck folgen (nur Scans) */
  farbig: boolean;
}

export interface Kopf {
  version: number;
  name: string;
  quelle: 'bambu' | '3mf' | 'stl' | 'scan';
  bett: [number, number];
  /** Schichthöhen [erste, weitere] in mm: aus der Datei (nur Bambu-Projekte) und Grundeinstellungen */
  schichten_datei: [number, number] | null;
  schichten_grund: [number, number];
  /** Die Datei bringt eingeschaltete Stützen mit (fehlt in älteren Testdateien) */
  stuetzen_datei?: boolean;
  filamente: FilamentKopf[];
  platten: PlatteKopf[];
  teile: TeilKopf[];
  hinweise: string[];
}

export interface TeilDaten {
  kopf: TeilKopf;
  positionen: Float32Array;
  indizes: Uint32Array;
  /** Filament je Dreieck (bei fein unterteilten: das mit der größten Fläche) */
  filament: Uint8Array;
  /** Bemalungstexte der fein unterteilten Dreiecke (Nummer → Text) */
  geteilt: Map<number, string>;
  /** Farbe je Dreieck aus der Textur eines Scans (RGB), sonst null */
  scanfarben: Uint8Array | null;
}

export interface ModellDaten {
  kopf: Kopf;
  teile: TeilDaten[];
}

const aufgerundet = (n: number) => Math.ceil(n / 4) * 4;

/** Liest die Modelldaten ab Byte `start` (muss durch 4 teilbar sein) */
export function dekodieren(puffer: ArrayBuffer, start = 0): ModellDaten {
  const sicht = new DataView(puffer);
  const kennung = new TextDecoder().decode(new Uint8Array(puffer, start, 4));
  if (kennung !== 'FWM1') throw new Error('Unbekanntes Datenformat vom Rechenkern');
  const laenge = sicht.getUint32(start + 4, true);
  const kopf = JSON.parse(new TextDecoder().decode(new Uint8Array(puffer, start + 8, laenge))) as Kopf;
  if (kopf.version !== 3) throw new Error(`Rechenkern und Oberfläche passen nicht zusammen (Format ${kopf.version})`);
  let pos = start + aufgerundet(8 + laenge);
  const teile: TeilDaten[] = kopf.teile.map((t) => {
    const positionen = new Float32Array(puffer, pos, t.punkte * 3);
    pos += t.punkte * 12;
    const indizes = new Uint32Array(puffer, pos, t.dreiecke * 3);
    pos += t.dreiecke * 12;
    const filament = new Uint8Array(puffer, pos, t.dreiecke);
    pos = aufgerundet(pos + t.dreiecke);
    let scanfarben: Uint8Array | null = null;
    if (t.farbig) {
      scanfarben = new Uint8Array(puffer, pos, t.dreiecke * 3);
      pos = aufgerundet(pos + t.dreiecke * 3);
    }
    const geteilt = new Map<number, string>();
    if (t.geteilt > 0) {
      const nummern = new Uint32Array(puffer, pos, t.geteilt);
      pos += t.geteilt * 4;
      const textLaenge = sicht.getUint32(pos, true);
      const texte = new TextDecoder().decode(new Uint8Array(puffer, pos + 4, textLaenge)).split('\n');
      pos = aufgerundet(pos + 4 + textLaenge);
      nummern.forEach((d, i) => geteilt.set(d, texte[i] ?? ''));
    }
    return { kopf: t, positionen, indizes, filament, geteilt, scanfarben };
  });
  if (pos > puffer.byteLength) throw new Error('Modelldaten sind unvollständig');
  return { kopf, teile };
}

/** „Bambu PLA Basic“ → „PLA Basic“ */
export function filamentAnzeigename(f: FilamentKopf): string {
  const n = f.name.replace(/^(Bambu|Generic)\s+/, '').trim();
  if (!n || n.startsWith('#')) return f.typ || 'Farbe aus der Datei';
  return n;
}
