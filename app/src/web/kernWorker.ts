// Rechnet im Hintergrund, damit die Oberfläche beim Rechnen nicht hängt. Hier läuft derselbe
// Rechenkern wie im Windows-Programm, übersetzt in WebAssembly (siehe web-kern/).

import kernAdresse from './kern.wasm?url';

interface Kern {
  memory: WebAssembly.Memory;
  __stack_pointer: WebAssembly.Global;
  starten(): void;
  platz(laenge: number): number;
  rufen(name: number, nameN: number, angaben: number, angabenN: number, roh: number, rohN: number): number;
  antwort_ort(): number;
  antwort_laenge(): number;
  antwort_weg(): void;
  absturztext(): void;
}

export interface Auftrag {
  nr: number;
  befehl: string;
  angaben: unknown;
  roh?: Uint8Array;
}

export type Antwort = { nr: number } & ({ json: unknown } | { bytes: ArrayBuffer } | { fehler: string; absturz?: string });

const kern: Promise<Kern> = (async () => {
  const antwort = await fetch(kernAdresse);
  if (!antwort.ok) throw new Error(`Der Rechenkern ließ sich nicht laden (${antwort.status}).`);
  const modul = await WebAssembly.compile(await antwort.arrayBuffer());
  // Der Kern verlangt nur den Zufall des ZIP-Pakets (für verschlüsselte Dateien). Den braucht er nie.
  const einfuhr: Record<string, Record<string, () => never>> = {};
  for (const { module, name } of WebAssembly.Module.imports(modul)) {
    (einfuhr[module] ??= {})[name] = () => {
      throw new Error(`Nicht vorgesehen: ${name}`);
    };
  }
  const instance = await WebAssembly.instantiate(modul, einfuhr);
  const k = instance.exports as unknown as Kern;
  k.starten();
  return k;
})();
kern.catch(() => {}); // gemeldet wird es beim ersten Auftrag

function hinein(k: Kern, daten: Uint8Array): [number, number] {
  const ort = k.platz(daten.length);
  new Uint8Array(k.memory.buffer, ort, daten.length).set(daten);
  return [ort, daten.length];
}

function heraus(k: Kern): Uint8Array<ArrayBuffer> {
  const daten = new Uint8Array(k.memory.buffer, k.antwort_ort(), k.antwort_laenge()).slice();
  k.antwort_weg();
  return daten;
}

async function arbeiten(a: Auftrag): Promise<Antwort> {
  const k = await kern;
  const text = new TextEncoder();
  const stapel = k.__stack_pointer.value;
  try {
    const name = hinein(k, text.encode(a.befehl));
    const angaben = hinein(k, text.encode(JSON.stringify(a.angaben ?? {})));
    const roh = hinein(k, a.roh ?? new Uint8Array());
    a.roh = undefined; // liegt jetzt im Kern, hier wäre es nur doppelt
    const art = k.rufen(...name, ...angaben, ...roh);
    const daten = heraus(k);
    if (art === 1) return { nr: a.nr, bytes: daten.buffer };
    const t = new TextDecoder().decode(daten);
    return art === 0 ? { nr: a.nr, json: JSON.parse(t) } : { nr: a.nr, fehler: t };
  } catch (e) {
    // Gestolpert oder kein Speicher mehr. Das geöffnete Modell liegt heil im Kern, es geht weiter.
    k.__stack_pointer.value = stapel;
    let absturz = String(e);
    try {
      k.absturztext();
      absturz = `${new TextDecoder().decode(heraus(k))} (${absturz})`;
    } catch {
      // dann eben ohne Text
    }
    return { nr: a.nr, fehler: 'Das hat nicht geklappt: Der Rechenkern ist gestolpert oder das Modell ist zu groß für dieses Gerät.', absturz };
  }
}

// Einer nach dem anderen: der Kern hat nur einen Stand
let reihe: Promise<unknown> = Promise.resolve();
self.onmessage = (ev: MessageEvent<Auftrag>) => {
  reihe = reihe.then(async () => {
    const r = await arbeiten(ev.data).catch((e): Antwort => ({ nr: ev.data.nr, fehler: String(e instanceof Error ? e.message : e) }));
    (self as unknown as Worker).postMessage(r, 'bytes' in r ? [r.bytes] : []);
  });
};
