// Ersatz für „@tauri-apps/plugin-dialog“ in der Browser-Fassung: Dateiauswahl des Geräts und
// Ja/Nein-Fragen im eigenen Fenster.

import { invoke } from './kern.ts';
import { ablegen } from './ablage.ts';
import { blatt } from './blatt.ts';
import { hauptdatei } from './auswahl.ts';

/** Datei wählen (Fotos, Dateien-App, iCloud); zu einem OBJ gehören Farbtabelle und Bilder dazu */
export function open(_wahl?: unknown): Promise<string | null> {
  return new Promise((fertig, fehler) => {
    const feld = document.createElement('input');
    feld.type = 'file';
    feld.multiple = true;
    // Kein „accept“: iPhone und iPad kennen 3MF nicht und würden die Dateien grau zeigen
    feld.style.display = 'none';
    feld.addEventListener('cancel', () => {
      feld.remove();
      fertig(null);
    });
    feld.addEventListener('change', () => {
      feld.remove();
      dateienAblegen([...(feld.files ?? [])]).then(fertig, fehler);
    });
    // Im Dokument, sonst räumt Safari das Feld weg, solange die Auswahl offen ist
    document.body.append(feld);
    feld.click();
  });
}

/** Legt gewählte oder hergezogene Dateien ab und gibt den Namen der Modelldatei zurück */
export async function dateienAblegen(dateien: File[]): Promise<string | null> {
  if (!dateien.length) return null;
  const haupt = hauptdatei(dateien.map((d) => d.name));
  const lesen = async (d: File) => ({ name: d.name, daten: await d.arrayBuffer() });
  const neben = await Promise.all(dateien.filter((_, i) => i !== haupt).map(lesen));
  await ablegen({ ...(await lesen(dateien[haupt])), zeit: Date.now(), neben });
  return dateien[haupt].name;
}

/** Einen Ort zum Speichern gibt es hier nicht: Danach kommt „Teilen“ */
export async function save(_wahl?: unknown): Promise<string | null> {
  return invoke<string>('speichern_vorschlag');
}

export function ask(frage: string, wahl?: { title?: string; okLabel?: string; cancelLabel?: string }): Promise<boolean> {
  return new Promise((fertig) => {
    const { huelle, inhalt, zu } = blatt(wahl?.title ?? 'Spoolpop', () => fertig(false));
    const p = document.createElement('p');
    p.textContent = frage;
    const reihe = document.createElement('div');
    reihe.className = 'knopfreihe fenster-knoepfe';
    for (const ja of [false, true]) {
      const k = document.createElement('button');
      k.className = ja ? 'knopf p' : 'knopf';
      k.textContent = ja ? (wahl?.okLabel ?? 'Ja') : (wahl?.cancelLabel ?? 'Abbrechen');
      k.addEventListener('click', () => {
        fertig(ja);
        zu();
      });
      reihe.append(k);
    }
    inhalt.append(p, reihe);
    document.body.append(huelle);
  });
}
