// Sehr große Modelle: Safari beendet eine Seite ohne Vorwarnung, wenn sie zu viel Speicher braucht.
// Deshalb wird vor dem Öffnen geschätzt und gefragt, und nach einem Abbruch steht da, woran es lag.

/** Ab hier wird gefragt. Zwei Millionen brauchen beim Öffnen gut 1 GB (gemessen am nachgestellten iPhone). */
export const GROSS_AB = 2_500_000;
/** Größer lädt der Rechenkern nicht (kern/src/grenzen.rs) */
const DATEI_MAX = 1024 * 1024 * 1024;
/** So viel Text braucht ein Dreieck samt seinem halben Punkt in einer 3MF-Datei ungefähr */
const ZEICHEN_JE_DREIECK = 75;

/** Schätzt die Dreiecke, ohne die Datei ganz zu lesen. null: unbekannt */
export async function dreieckeSchaetzen(datei: Blob, name: string): Promise<number | null> {
  if (/\.stl$/i.test(name)) {
    const kopf = new DataView(await datei.slice(80, 84).arrayBuffer());
    const n = kopf.byteLength === 4 ? kopf.getUint32(0, true) : 0;
    // Sonst ist es eine STL-Datei als Text
    return 84 + n * 50 === datei.size ? n : Math.round(datei.size / 250);
  }
  if (/\.3mf$/i.test(name)) return modellText(datei).then((n) => n && Math.round(n / ZEICHEN_JE_DREIECK));
  return null;
}

/** Größe aller Modelldateien im ZIP laut seinem Verzeichnis am Ende */
async function modellText(datei: Blob): Promise<number | null> {
  const ab = Math.max(0, datei.size - 65557);
  const ende = new DataView(await datei.slice(ab).arrayBuffer());
  let e = ende.byteLength - 22;
  while (e >= 0 && ende.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) return null;
  const laenge = ende.getUint32(e + 12, true);
  const ort = ende.getUint32(e + 16, true);
  if (ort + laenge > datei.size) return null;
  const v = new DataView(await datei.slice(ort, ort + laenge).arrayBuffer());
  let summe = 0;
  for (let i = 0; i + 46 <= v.byteLength && v.getUint32(i, true) === 0x02014b50; ) {
    const n = v.getUint16(i + 28, true);
    if (i + 46 + n > v.byteLength) break;
    const name = new TextDecoder().decode(new Uint8Array(v.buffer, i + 46, n));
    if (/\.model$/i.test(name)) summe += v.getUint32(i + 24, true);
    i += 46 + n + v.getUint16(i + 30, true) + v.getUint16(i + 32, true);
  }
  return summe;
}

/** Was vor dem Öffnen zu sagen ist. null: einfach öffnen */
export function einwand(dreiecke: number | null, bytes: number): { frage: string; geht: boolean } | null {
  if (bytes > DATEI_MAX) return { frage: 'Diese Datei ist größer als 1 GB. So große Modelle kann Spoolpop nicht öffnen.', geht: false };
  if (dreiecke === null || dreiecke < GROSS_AB) return null;
  const mio = (dreiecke / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 });
  return {
    frage: `Dieses Modell ist sehr groß (etwa ${mio} Millionen Dreiecke). Auf einem iPhone oder iPad reicht der Speicher dafür vielleicht nicht, dann lädt sich die Seite neu. Am Computer geht es besser. Trotzdem öffnen?`,
    geht: true,
  };
}

const SCHLUESSEL = 'fw-oeffnet';

/** Vor dem Öffnen merken, danach mit null löschen. Bleibt es stehen, wurde die Seite dabei beendet. */
export function oeffnetGerade(name: string | null) {
  try {
    if (name === null) localStorage.removeItem(SCHLUESSEL);
    else localStorage.setItem(SCHLUESSEL, name);
  } catch {
    // Kein Speicher: dann eben ohne Hinweis
  }
}

/** Beim Start: welche Datei beim letzten Mal nicht zu Ende geöffnet wurde */
export function abgebrochenBei(): string | null {
  try {
    const name = localStorage.getItem(SCHLUESSEL);
    oeffnetGerade(null);
    return name;
  } catch {
    return null;
  }
}
