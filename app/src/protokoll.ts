/**
 * Was zuletzt geschah, für den Fehlerbericht: Meldungen des Programms und die Schritte des Menschen
 * davor. Bleibt im Speicher (und für den Fall eines Absturzes im Speicher des Fensters), geht nie
 * ins Netz. Pfade werden auf den Dateinamen gekürzt, getippter Text steht nicht darin.
 */

const ZEILEN_MAX = 400;
const SCHRITTE_MAX = 200;

/** Ordner weg, nur der Dateiname bleibt (im Ordner steckt oft der eigene Name) */
export function ohneOrdner(text: string): string {
  return text
    .replace(/(?:file:\/\/\/?)?[A-Za-z]:[\\/](?:[^\\/:*?"<>|\r\n]+[\\/])+/g, '…\\')
    .replace(/(?:\/(?:home|Users)\/)(?:[^/\s:]+\/)+/g, '…/');
}

/** Fehler, Objekte und Texte als eine Zeile */
export function alsText(teile: readonly unknown[]): string {
  return teile
    .map((t) => {
      if (t instanceof Error) return t.stack && t.stack.includes(t.message) ? t.stack : `${t.name}: ${t.message}\n${t.stack ?? ''}`;
      if (typeof t === 'string') return t;
      try {
        return JSON.stringify(t) ?? String(t);
      } catch {
        return String(t);
      }
    })
    .join(' ')
    .slice(0, 2000);
}

const zwei = (n: number) => String(n).padStart(2, '0');
export const uhrzeit = (d: Date) => `${zwei(d.getHours())}:${zwei(d.getMinutes())}:${zwei(d.getSeconds())}`;

export class Protokoll {
  zeilen: string[] = [];
  schritte: string[] = [];
  /** Gleiche Schritte hintereinander zählen statt wiederholen */
  private zuletzt = '';
  private wiederholt = 0;
  private jetzt: () => Date;
  /** Wird nach jedem Eintrag gerufen (zum Merken) */
  beiEintrag: (() => void) | null = null;

  constructor(jetzt: () => Date = () => new Date()) {
    this.jetzt = jetzt;
  }

  zeile(art: string, ...teile: unknown[]) {
    this.zeilen.push(`${uhrzeit(this.jetzt())}  ${art}  ${ohneOrdner(alsText(teile))}`);
    if (this.zeilen.length > ZEILEN_MAX) this.zeilen.splice(0, this.zeilen.length - ZEILEN_MAX);
    this.beiEintrag?.();
  }

  schritt(text: string) {
    const t = ohneOrdner(text).replace(/\s+/g, ' ').trim();
    if (!t) return;
    const zeit = uhrzeit(this.jetzt());
    if (t === this.zuletzt && this.schritte.length) {
      this.wiederholt++;
      this.schritte[this.schritte.length - 1] = `${zeit}  ${t} (${this.wiederholt} ×)`;
    } else {
      this.zuletzt = t;
      this.wiederholt = 1;
      this.schritte.push(`${zeit}  ${t}`);
      if (this.schritte.length > SCHRITTE_MAX) this.schritte.splice(0, this.schritte.length - SCHRITTE_MAX);
    }
    this.beiEintrag?.();
  }
}

/** „Fehlerbericht-2026-12-15-1605“ */
export function berichtName(d: Date): string {
  return `Fehlerbericht-${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}-${zwei(d.getHours())}${zwei(d.getMinutes())}`;
}

export interface Berichtsangaben {
  zeit: Date;
  version: string;
  /** Was der Mensch dazu geschrieben hat */
  beschreibung: string;
  /** Zeilen „Name: Wert“ */
  angaben: [string, string][];
}

/** Die Hauptseite des Berichts: oben, was ein Mensch zuerst wissen will */
export function berichtText(b: Berichtsangaben, p: Protokoll): string {
  const aus = [
    'Fehlerbericht von Spoolpop',
    '',
    `Version: ${b.version}`,
    `Zeit: ${b.zeit.toLocaleString('de-DE')}`,
    ...b.angaben.map(([n, w]) => `${n}: ${ohneOrdner(w)}`),
    '',
    'Was ist passiert?',
    b.beschreibung.trim() || '(nichts dazu geschrieben)',
    '',
    `Die letzten Schritte (${p.schritte.length}), der neueste unten:`,
    ...p.schritte,
  ];
  // Der Editor von Windows zeigt so überall Zeilenumbrüche
  return aus.join('\r\n');
}
