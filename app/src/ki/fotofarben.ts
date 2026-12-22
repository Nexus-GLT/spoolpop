// KI-Farbvorlage: Claude ordnet jeder Farbgruppe des Modells eine Farbe aus dem Foto zu, Spoolpop
// macht daraus echte Bambu-Filamente (höchstens 8 Plätze) und einen Auftrag für „Scanfarben
// verteilen“. Alles hier rechnet nur, ohne Fenster und ohne Netz (Tests in tests/ki.test.ts).

import { PALETTE, artVon, lab, type Filamentart, type Palettenfarbe } from '../palette.ts';
import type { Palettenfilament, ScanAuftrag } from '../bruecke.ts';

/** Höchstens so viele Filamente gleichzeitig (2 × AMS) */
export const MAX_PLAETZE = 8;
/** Höchstens so viele Vorschläge auf einmal */
export const MAX_VORSCHLAEGE = 3;

/** So schickt Claude einen Vorschlag (Werkzeug „farben_vorschlagen“) */
export interface Farbwunsch {
  titel: string;
  /** Eine Zeile je Farbgruppe */
  zuordnung: { gruppe: number; farbe: string; wofuer?: string }[];
}

/** Ein geprüfter Vorschlag mit echten Bambu-Farben */
export interface Farbvorschlag {
  titel: string;
  /**
   * scan = Scanfarben werden neu auf Plätze verteilt (Modell wird umgefärbt);
   * plaetze = schon bemaltes Modell, nur die Filamente auf den Plätzen wechseln (nichts wird umgemalt)
   */
  art?: 'scan' | 'plaetze';
  /** Je Farbgruppe (Index) der Platz 1–8 */
  slots: number[];
  /** Die Filamente auf den Plätzen 1…n */
  filamente: (Palettenfilament & { code: string; farbname: string; wofuer: string; materialVorher?: string })[];
}

/** Bis zu diesem Farbabstand (Lab) bleibt beim Farbtausch das Material des Platzes (z. B. PETG) */
export const MATERIAL_BEHALTEN_BIS = 20;

const HEX = /^#?([0-9a-f]{6})$/i;

/** „#a1b2c3“ aus allem, was Claude schreibt (mit oder ohne #); null = keine Farbe */
export function hexLesen(t: unknown): string | null {
  const m = typeof t === 'string' ? HEX.exec(t.trim()) : null;
  return m ? `#${m[1].toLowerCase()}` : null;
}

function abstand(a: [number, number, number], b: [number, number, number]) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Arten, aus denen die KI wählt: PLA Basic und Matte (es gibt sie in vielen Farben, sie drucken gleich) */
export const KI_ARTEN: Filamentart[] = PALETTE.filter((a) => a.id === 'pla-basic' || a.id === 'pla-matte');

/** Ähnlichste Bambu-Farbe zu einem Farbwert */
export function naechstesFilament(hex: string, arten: Filamentart[] = KI_ARTEN): { art: Filamentart; farbe: Palettenfarbe; abstand: number } {
  const l = lab(hex);
  let best: { art: Filamentart; farbe: Palettenfarbe; abstand: number } | null = null;
  for (const art of arten)
    for (const farbe of art.farben) {
      if (farbe.verlauf) continue;
      const d = abstand(l, lab(farbe.farbe));
      if (!best || d < best.abstand) best = { art, farbe, abstand: d };
    }
  return best!;
}

/**
 * Prüft Claudes Vorschlag und macht echte Filamente daraus. Fehlende Gruppen behalten die Farbe,
 * die der Scan ihnen gibt; gleiche Filamente teilen sich einen Platz; mehr als 8 werden zusammengelegt
 * (die ähnlichsten zuerst). Wirft einen verständlichen Fehler, wenn der Vorschlag nicht passt.
 */
export function vorschlagPruefen(w: Farbwunsch, gruppenfarben: readonly string[]): Farbvorschlag {
  const n = gruppenfarben.length;
  const { ziel, wofuer } = zuordnungLesen(w, n, gruppenfarben);
  // Jede Gruppe → nächstes Filament, gleiche Filamente zusammen
  const fil = ziel.map((h) => naechstesFilament(h!));
  const schluessel = (i: number) => `${fil[i].art.id}:${fil[i].farbe.code}`;
  let plaetze: { schluessel: string; gruppen: number[] }[] = [];
  fil.forEach((_, i) => {
    const k = schluessel(i);
    const p = plaetze.find((x) => x.schluessel === k);
    if (p) p.gruppen.push(i);
    else plaetze.push({ schluessel: k, gruppen: [i] });
  });
  // Zu viele: die beiden ähnlichsten Plätze zusammenlegen, bis 8 übrig sind
  while (plaetze.length > MAX_PLAETZE) {
    let best = { a: 0, b: 1, d: Infinity };
    for (let a = 0; a < plaetze.length; a++)
      for (let b = a + 1; b < plaetze.length; b++) {
        const d = abstand(lab(fil[plaetze[a].gruppen[0]].farbe.farbe), lab(fil[plaetze[b].gruppen[0]].farbe.farbe));
        if (d < best.d) best = { a, b, d };
      }
    plaetze[best.a].gruppen.push(...plaetze[best.b].gruppen);
    plaetze = plaetze.filter((_, i) => i !== best.b);
  }
  const slots: number[] = new Array(n).fill(1);
  const filamente = plaetze.map((p, i) => {
    for (const g of p.gruppen) slots[g] = i + 1;
    const f = fil[p.gruppen[0]];
    return {
      platz: i + 1,
      farbe: f.farbe.farbe,
      name: f.art.name,
      typ: f.art.typ,
      code: f.farbe.code,
      farbname: f.farbe.name,
      wofuer: p.gruppen.map((g) => wofuer[g]).filter(Boolean).join(', '),
    };
  });
  return { titel: String(w.titel || 'Vorschlag').slice(0, 60), art: 'scan', slots, filamente };
}

/** Prüft die Zuordnung (Gruppen 1…n, Farben) und gibt Zielfarbe und Zweck je Gruppe zurück */
function zuordnungLesen(w: Farbwunsch, n: number, start: readonly (string | null)[]) {
  if (!n) throw new Error('Es gibt noch keine Farbgruppen. Ruf zuerst farbgruppen_zeigen auf.');
  if (!w || !Array.isArray(w.zuordnung)) throw new Error('Der Vorschlag braucht eine Liste „zuordnung“.');
  const ziel = [...start];
  const wofuer: string[] = new Array(n).fill('');
  for (const z of w.zuordnung) {
    const g = Number(z?.gruppe);
    if (!Number.isInteger(g) || g < 1 || g > n) throw new Error(`Gruppe ${z?.gruppe} gibt es nicht (1 bis ${n}).`);
    const hex = hexLesen(z.farbe);
    if (!hex) throw new Error(`Gruppe ${g}: „${z.farbe}“ ist keine Farbe wie #3a8f2c.`);
    ziel[g - 1] = hex;
    wofuer[g - 1] = String(z.wofuer ?? '').slice(0, 40);
  }
  return { ziel, wofuer };
}

/**
 * Vorschlag für ein schon bemaltes Modell: Jede Gruppe ist ein belegter Filamentplatz, der nur ein
 * anderes Filament bekommt. Nichts wird umgemalt, Gruppen ohne Zuordnung bleiben, wie sie sind.
 */
export function plaetzeVorschlag(w: Farbwunsch, gruppenfarben: readonly string[], plaetze: readonly number[], materialien: readonly (string | null)[] = []): Farbvorschlag {
  const n = gruppenfarben.length;
  if (plaetze.length !== n) throw new Error('Es gibt noch keine Farbgruppen. Ruf zuerst farbgruppen_zeigen auf.');
  const { ziel, wofuer } = zuordnungLesen(w, n, new Array<string | null>(n).fill(null));
  const filamente: Farbvorschlag['filamente'] = [];
  ziel.forEach((hex, i) => {
    if (!hex) return;
    // Material des Platzes behalten (z. B. PETG HF), wenn es den Farbton dort ungefähr gibt
    const art = materialien[i] ? artVon(materialien[i]!) : null;
    const gleich = art && art.farben.some((x) => !x.verlauf) ? naechstesFilament(hex, [art]) : null;
    const f = gleich && gleich.abstand <= MATERIAL_BEHALTEN_BIS ? gleich : naechstesFilament(hex);
    const vorher = art && art.id !== f.art.id ? art.kurz : undefined;
    filamente.push({ platz: plaetze[i], farbe: f.farbe.farbe, name: f.art.name, typ: f.art.typ, code: f.farbe.code, farbname: f.farbe.name, wofuer: wofuer[i], materialVorher: vorher });
  });
  if (!filamente.length) throw new Error('Der Vorschlag ordnet keiner Gruppe eine Farbe zu.');
  return { titel: String(w.titel || 'Vorschlag').slice(0, 60), art: 'plaetze', slots: [...plaetze], filamente };
}

/** Gruppen, die ein Vorschlag nicht nennt (1-basiert) */
export function ohneZuordnung(w: Farbwunsch, n: number): number[] {
  const da = new Set((Array.isArray(w?.zuordnung) ? w.zuordnung : []).map((z) => Number(z?.gruppe)));
  return Array.from({ length: n }, (_, i) => i + 1).filter((g) => !da.has(g));
}

/** Auftrag für „Scanfarben verteilen“ aus einem Vorschlag */
export function scanAuftragAus(v: Farbvorschlag, anzahl: number, flecken: number): ScanAuftrag {
  return {
    anzahl,
    flecken,
    slots: v.slots,
    angleichen: false,
    filamente: v.filamente.map(({ platz, farbe, name, typ }) => ({ platz, farbe, name, typ })),
  };
}

/** Gut unterscheidbare Erkennungsfarben für das Bild der Farbgruppen (nicht die Druckfarben) */
export const GRUPPEN_FARBEN = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#fabebe', '#008080', '#9a6324'];

/** Beschreibung der Gruppen bei einem schon bemalten Modell (Gruppe = Filamentplatz) */
export function plaetzeText(plaetze: readonly number[], namen: readonly string[], farben: readonly string[], anteile: readonly number[]): string {
  return plaetze
    .map((p, i) => `Gruppe ${i + 1} = Filamentplatz ${p}, jetzt ${namen[i] ?? ''} ${farben[i]}, ${Math.max(1, Math.round((anteile[i] ?? 0) * 100))} % der Fläche, im Gruppenbild ${GRUPPEN_FARBEN[i % GRUPPEN_FARBEN.length]}`)
    .join('\n');
}

/** Kurze Beschreibung der Gruppen für Claude (Text statt Bild, spart Tokens) */
export function gruppenText(farben: readonly string[], anteile: readonly number[]): string {
  return farben
    .map((f, i) => `Gruppe ${i + 1}: Scanfarbe ${f}, ${Math.max(1, Math.round((anteile[i] ?? 0) * 100))} % der Fläche, im Gruppenbild ${GRUPPEN_FARBEN[i % GRUPPEN_FARBEN.length]}`)
    .join('\n');
}
