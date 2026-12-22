// Werkzeuge, die Claude im Chat aufrufen darf. Jedes ruft ein vorhandenes Spoolpop-Werkzeug auf
// (über den „Kasten“, den main.ts füllt). Claude rechnet nichts am Netz selbst: es plant, schaut sich
// Bilder an und wählt Farben, Spoolpop rechnet. Jeder Schritt am Modell geht mit „Zurück“ zurück.

import { MAX_PLAETZE, MAX_VORSCHLAEGE, gruppenText, ohneZuordnung, plaetzeText, plaetzeVorschlag, vorschlagPruefen, type Farbvorschlag, type Farbwunsch } from './fotofarben.ts';

export type Richtung = 'iso' | 'vorne' | 'hinten' | 'links' | 'rechts' | 'oben';
export const RICHTUNGEN: readonly Richtung[] = ['iso', 'vorne', 'hinten', 'links', 'rechts', 'oben'];

/** Bild für Claude: Base64 ohne „data:…“-Vorsatz */
export interface Bild {
  typ: 'image/png' | 'image/jpeg';
  daten: string;
}

export interface KoerperWunsch {
  art: 'quader' | 'zylinder' | 'kugel' | 'kegel' | 'ring' | 'pyramide';
  /** Mitte der Grundfläche auf der Platte (mm) und Höhe der Unterkante */
  x: number;
  y: number;
  z: number;
  breite?: number;
  tiefe?: number;
  hoehe?: number;
  durchmesser?: number;
  oben?: number;
  innen?: number;
  /** Filamentplatz 1–8 */
  platz: number;
  /** Nachher in der Höhe stauchen oder strecken (z. B. 0,5 für einen flachen Pilzhut) */
  hoehe_faktor?: number;
}

/** Was main.ts für die KI bereitstellt */
export interface KiKasten {
  beschreiben(): Promise<unknown>;
  bild(richtung: Richtung): Promise<Bild>;
  pruefen(): Promise<unknown>;
  reparieren(stellen: number[] | null): Promise<string>;
  aufraeumen(): Promise<string>;
  glaetten(): Promise<string>;
  /**
   * Farbgruppen bilden; merkt sich das Ergebnis für Vorschau und Anwenden. Bei Scans fasst Spoolpop
   * die Scanfarben zu `anzahl` Gruppen zusammen, bei schon bemalten Modellen ist jede Gruppe ein
   * belegter Filamentplatz (`plaetze`, `namen`).
   */
  farbgruppen(anzahl: number): Promise<{ art?: 'scan' | 'plaetze'; farben: string[]; anteile: number[]; plaetze?: number[]; namen?: string[]; materialien?: (string | null)[]; bilder: Bild[] }>;
  /** Bild des Modells mit diesem Vorschlag (ändert nichts) */
  farbenVorschau(v: Farbvorschlag): Promise<Bild>;
  farbenAnwenden(v: Farbvorschlag): Promise<string>;
  filamentSetzen(platz: number, farbe: string): Promise<string>;
  koerperBauen(name: string, koerper: KoerperWunsch[], verschmelzen: boolean): Promise<string>;
  groesse(objekt: number, hoehe: number | null, faktor: number | null): Promise<string>;
  ansichtenSpeichern(): Promise<string>;
}

/** Was das Chat-Fenster für Vorschläge bereitstellt */
export interface KiAnzeige {
  vorschlaegeZeigen(liste: { v: Farbvorschlag; bild: Bild }[]): void;
}

/** Zustand eines Gesprächs, den die Werkzeuge brauchen */
export interface KiSitzung {
  gruppenfarben: string[];
  vorschlaege: Farbvorschlag[];
  /** Woher die Gruppen kommen (fehlt = Scan) */
  art?: 'scan' | 'plaetze';
  /** Bei art = plaetze: Filamentplatz je Gruppe */
  plaetze?: number[];
  /** Bei art = plaetze: Filament-Name je Gruppe (Material bleibt beim Farbtausch, wenn möglich) */
  materialien?: (string | null)[];
}

type Schema = Record<string, unknown>;
const zahl = (beschreibung: string, mehr: Schema = {}): Schema => ({ type: 'number', description: beschreibung, ...mehr });
const objekt = (eigenschaften: Record<string, Schema>, pflicht: string[] = []): Schema => ({
  type: 'object',
  properties: eigenschaften,
  required: pflicht,
  additionalProperties: false,
});

/** Werkzeug-Liste für Claude (gleich in jeder Anfrage, damit der Zwischenspeicher greift) */
export const WERKZEUGE = [
  {
    name: 'platte_beschreiben',
    description: 'Was auf der Druckplatte liegt: Objekte mit Nummer, Name und Maßen in mm, belegte Filamentplätze, ob es ein Scan mit Farben ist. Immer zuerst aufrufen.',
    input_schema: objekt({}),
  },
  {
    name: 'bild_machen',
    description: 'Ein Bild der Platte aus einer Richtung (512 Pixel). Vor jeder Entscheidung über Farben oder Form ansehen.',
    input_schema: objekt({ richtung: { type: 'string', enum: [...RICHTUNGEN] } }, ['richtung']),
  },
  {
    name: 'pruefen',
    description: 'Modell-Check: findet Löcher, Zacken, Krümel, dünne Wände und Stücke in der Luft. Gibt die Stellen mit Nummer zurück.',
    input_schema: objekt({}),
  },
  {
    name: 'reparieren',
    description: 'Behebt Stellen aus „pruefen“ mit der jeweils empfohlenen Reparatur. Ohne Liste: alle gefundenen Stellen (höchstens 10).',
    input_schema: objekt({ stellen: { type: 'array', items: { type: 'integer' }, description: 'Nummern aus „pruefen“' } }),
  },
  {
    name: 'scan_aufraeumen',
    description: 'Nur bei Scans: entfernt lose Krümel und schließt Löcher.',
    input_schema: objekt({}),
  },
  {
    name: 'glaetten',
    description: 'Zieht spitze Zacken und raue Stellen auf der ganzen Oberfläche glatt.',
    input_schema: objekt({}),
  },
  {
    name: 'farbgruppen_zeigen',
    description:
      'Zeigt dir, aus welchen Farbgruppen das Modell besteht: ein Bild von vorne und hinten, in dem jede Gruppe eine kräftige Erkennungsfarbe hat, dazu eine Liste. Bei Scans fasst Spoolpop die Scanfarben zu „anzahl“ Gruppen zusammen (8–12 trennen feiner). Bei schon bemalten Modellen (z. B. von MakerWorld) ist jede Gruppe ein belegter Filamentplatz, „anzahl“ zählt dann nicht; ein neuer Vorschlag tauscht dort nur die Filamente, die Bemalung bleibt.',
    input_schema: objekt({ anzahl: { type: 'integer', minimum: 2, maximum: 12, description: 'nur bei Scans, Standard 8' } }),
  },
  {
    name: 'farben_vorschlagen',
    description:
      'Zeigt dem Nutzer 1 bis 3 Farbvorschläge als Bilder zum Auswählen. Jeder Vorschlag ordnet jeder Farbgruppe eine Farbe zu (#rrggbb, so wie im Foto oder wie das Original aussieht). Spoolpop nimmt die ähnlichsten Bambu-Filamente, höchstens 8. Ändert noch nichts am Modell.',
    input_schema: objekt(
      {
        vorschlaege: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_VORSCHLAEGE,
          items: objekt(
            {
              titel: { type: 'string', description: 'kurz, z. B. „Wie im Foto“ oder „Kräftiger“' },
              zuordnung: {
                type: 'array',
                items: objekt(
                  {
                    gruppe: { type: 'integer', minimum: 1 },
                    farbe: { type: 'string', description: '#rrggbb' },
                    wofuer: { type: 'string', description: 'z. B. „Körper“, „Bauch“, „Schuhe“' },
                  },
                  ['gruppe', 'farbe'],
                ),
              },
            },
            ['titel', 'zuordnung'],
          ),
        },
      },
      ['vorschlaege'],
    ),
  },
  {
    name: 'farben_anwenden',
    description: 'Färbt das Modell nach einem Vorschlag (Nummer 1–3 aus farben_vorschlagen). Nur aufrufen, wenn der Nutzer einen Vorschlag gewählt hat.',
    input_schema: objekt({ vorschlag: { type: 'integer', minimum: 1, maximum: MAX_VORSCHLAEGE } }, ['vorschlag']),
  },
  {
    name: 'filament_setzen',
    description: 'Legt auf einen Filamentplatz (1–8) das Bambu-Filament, das der Farbe am nächsten kommt.',
    input_schema: objekt({ platz: { type: 'integer', minimum: 1, maximum: 8 }, farbe: { type: 'string', description: '#rrggbb' } }, ['platz', 'farbe']),
  },
  {
    name: 'koerper_bauen',
    description:
      'Baut ein neues Objekt aus Grundkörpern (Quader, Zylinder, Kugel, Kegel, Ring, Pyramide), z. B. einen Pilz aus Zylinder (Stiel) und flach gestauchter Kugel (Hut) und kleinen Kugeln (Punkte). Maße in mm, x/y = Mitte der Grundfläche auf der Platte, z = Unterkante. Farbe über den Filamentplatz.',
    input_schema: objekt(
      {
        name: { type: 'string' },
        verschmelzen: { type: 'boolean', description: 'am Ende zu einer Hülle verschmelzen (empfohlen)' },
        koerper: {
          type: 'array',
          minItems: 1,
          maxItems: 40,
          items: objekt(
            {
              art: { type: 'string', enum: ['quader', 'zylinder', 'kugel', 'kegel', 'ring', 'pyramide'] },
              x: zahl('mm'),
              y: zahl('mm'),
              z: zahl('mm, Unterkante'),
              breite: zahl('Quader/Pyramide'),
              tiefe: zahl('Quader/Pyramide'),
              hoehe: zahl('Quader, Pyramide, Zylinder, Kegel, Ring'),
              durchmesser: zahl('Zylinder, Kugel, Kegel unten, Ring außen'),
              oben: zahl('Kegel oben, 0 = Spitze'),
              innen: zahl('Ring innen'),
              platz: { type: 'integer', minimum: 1, maximum: 8 },
              hoehe_faktor: zahl('nachher in z stauchen/strecken, 0.2–5', { minimum: 0.2, maximum: 5 }),
            },
            ['art', 'x', 'y', 'z', 'platz'],
          ),
        },
      },
      ['name', 'koerper'],
    ),
  },
  {
    name: 'groesse_aendern',
    description: 'Macht ein Objekt größer oder kleiner (gleichmäßig): entweder auf eine Höhe in mm oder um einen Faktor.',
    input_schema: objekt({ objekt: { type: 'integer', description: 'Nummer aus platte_beschreiben' }, hoehe: zahl('Zielhöhe mm'), faktor: zahl('z. B. 1.5') }, ['objekt']),
  },
  {
    name: 'ansichten_speichern',
    description: 'Speichert vier Ansichten (vorne, hinten, links, rechts) als Bilder in Dokumente\\Spoolpop\\Ansichten, z. B. für MakerLab.',
    input_schema: objekt({}),
  },
] as const;

export type WerkzeugName = (typeof WERKZEUGE)[number]['name'];

/** Inhalt eines Werkzeug-Ergebnisses für Claude */
export type Ergebnisteil = { type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: Bild['typ']; data: string } };

export const bildTeil = (b: Bild): Ergebnisteil => ({ type: 'image', source: { type: 'base64', media_type: b.typ, data: b.daten } });
const text = (t: unknown): Ergebnisteil => ({ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t) });

/** Für das Chat-Fenster: was gerade passiert */
export const WERKZEUG_TEXT: Record<WerkzeugName, string> = {
  platte_beschreiben: 'sehe mir die Platte an',
  bild_machen: 'mache ein Bild',
  pruefen: 'prüfe das Modell',
  reparieren: 'repariere',
  scan_aufraeumen: 'räume den Scan auf',
  glaetten: 'glätte',
  farbgruppen_zeigen: 'suche die Farbgruppen',
  farben_vorschlagen: 'rechne Farbvorschläge',
  farben_anwenden: 'färbe ein',
  filament_setzen: 'lege ein Filament ein',
  koerper_bauen: 'baue Körper',
  groesse_aendern: 'ändere die Größe',
  ansichten_speichern: 'speichere Ansichten',
};

const ganz = (v: unknown, name: string, min: number, max: number): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`„${name}“ muss eine ganze Zahl von ${min} bis ${max} sein.`);
  return n;
};
const kommazahl = (v: unknown): number | null => (v === undefined || v === null ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** Führt einen Werkzeug-Aufruf aus. Fehler werfen (das Fenster meldet sie Claude als Fehler). */
export async function ausfuehren(name: string, eingabe: Record<string, unknown>, k: KiKasten, s: KiSitzung, a: KiAnzeige): Promise<Ergebnisteil[]> {
  switch (name as WerkzeugName) {
    case 'platte_beschreiben':
      return [text(await k.beschreiben())];
    case 'bild_machen': {
      const r = String(eingabe.richtung) as Richtung;
      if (!RICHTUNGEN.includes(r)) throw new Error(`Richtung „${r}“ gibt es nicht.`);
      return [bildTeil(await k.bild(r))];
    }
    case 'pruefen':
      return [text(await k.pruefen())];
    case 'reparieren': {
      const l = Array.isArray(eingabe.stellen) ? eingabe.stellen.map((x) => ganz(x, 'stellen', 1, 999)) : null;
      return [text(await k.reparieren(l))];
    }
    case 'scan_aufraeumen':
      return [text(await k.aufraeumen())];
    case 'glaetten':
      return [text(await k.glaetten())];
    case 'farbgruppen_zeigen': {
      const g = await k.farbgruppen(eingabe.anzahl === undefined || eingabe.anzahl === null ? 8 : ganz(eingabe.anzahl, 'anzahl', 2, 12));
      s.gruppenfarben = g.farben;
      s.vorschlaege = [];
      s.art = g.art ?? 'scan';
      s.plaetze = g.plaetze ?? [];
      s.materialien = g.materialien ?? [];
      if (s.art === 'plaetze') {
        const einfarbig = g.farben.length === 1;
        return [
          text(
            `Das Modell ist schon bemalt, die Gruppen sind seine ${g.farben.length} belegten Filamentplätze:\n${plaetzeText(s.plaetze, g.namen ?? [], g.farben, g.anteile)}` +
              (einfarbig
                ? '\nEs ist einfarbig: Ein Vorschlag kann nur diese eine Farbe tauschen. Einzelne Teile anders färben geht nur von Hand mit Pinsel oder Füllen, sag das dem Nutzer.'
                : '\nEin Vorschlag tauscht nur die Filamente auf diesen Plätzen, die Bemalung bleibt. Gruppen ohne Zuordnung behalten ihre Farbe.'),
          ),
          ...g.bilder.map(bildTeil),
        ];
      }
      return [text(`${g.farben.length} Farbgruppen:\n${gruppenText(g.farben, g.anteile)}`), ...g.bilder.map(bildTeil)];
    }
    case 'farben_vorschlagen': {
      const liste = Array.isArray(eingabe.vorschlaege) ? (eingabe.vorschlaege as Farbwunsch[]).slice(0, MAX_VORSCHLAEGE) : [];
      if (!liste.length) throw new Error('Mindestens ein Vorschlag nötig.');
      const plaetze = s.art === 'plaetze';
      const geprueft = liste.map((w) => (plaetze ? plaetzeVorschlag(w, s.gruppenfarben, s.plaetze ?? [], s.materialien ?? []) : vorschlagPruefen(w, s.gruppenfarben)));
      // Hinweise, damit Claude es beim nächsten Mal besser macht (nur bei Scans wichtig: dort kostet jede vergessene Gruppe einen Platz)
      const hinweise: string[] = [];
      geprueft.forEach((v, i) => {
        const gewechselt = v.filamente.filter((f) => f.materialVorher);
        if (gewechselt.length)
          hinweise.push(`Vorschlag ${i + 1}: ${gewechselt.map((f) => `Platz ${f.platz} wechselt von ${f.materialVorher} zu ${f.name.replace(/^Bambu /, '')}, weil es den Farbton dort nicht gibt`).join('; ')}. Sag das dem Nutzer.`);
      });
      if (!plaetze)
        liste.forEach((w, i) => {
          const fehlt = ohneZuordnung(w, s.gruppenfarben.length);
          if (fehlt.length) hinweise.push(`Vorschlag ${i + 1}: Gruppe ${fehlt.join(', ')} hast du keine Farbe gegeben, sie behält ihre Scanfarbe und braucht dafür einen eigenen Platz.`);
          const gewuenscht = new Set(geprueft[i].slots).size;
          if (gewuenscht >= MAX_PLAETZE && new Set((w.zuordnung ?? []).map((z) => String(z.farbe).toLowerCase())).size > MAX_PLAETZE)
            hinweise.push(`Vorschlag ${i + 1}: mehr als ${MAX_PLAETZE} Farben, ähnliche Farben wurden zusammengelegt.`);
        });
      const bilder: { v: Farbvorschlag; bild: Bild }[] = [];
      for (const v of geprueft) bilder.push({ v, bild: await k.farbenVorschau(v) });
      s.vorschlaege = geprueft;
      a.vorschlaegeZeigen(bilder);
      return [
        text(
          `Dem Nutzer gezeigt (er wählt per Klick oder schreibt es dir):\n${geprueft
            .map((v, i) => `${i + 1}. ${v.titel}: ${v.filamente.map((f) => `Platz ${f.platz} ${f.name.replace(/^Bambu /, '')} ${f.farbname}${f.wofuer ? ` (${f.wofuer})` : ''}`).join(', ')}`)
            .join('\n')}${hinweise.length ? `\n\nHinweis: ${hinweise.join(' ')}` : ''}`,
        ),
        ...bilder.map((b) => bildTeil(b.bild)),
      ];
    }
    case 'farben_anwenden': {
      const n = ganz(eingabe.vorschlag, 'vorschlag', 1, MAX_VORSCHLAEGE);
      const v = s.vorschlaege[n - 1];
      if (!v) throw new Error(`Vorschlag ${n} gibt es nicht. Erst farben_vorschlagen aufrufen.`);
      return [text(await k.farbenAnwenden(v))];
    }
    case 'filament_setzen':
      return [text(await k.filamentSetzen(ganz(eingabe.platz, 'platz', 1, 8), String(eingabe.farbe ?? '')))];
    case 'koerper_bauen': {
      const liste = Array.isArray(eingabe.koerper) ? (eingabe.koerper as KoerperWunsch[]) : [];
      if (!liste.length || liste.length > 40) throw new Error('1 bis 40 Körper.');
      return [text(await k.koerperBauen(String(eingabe.name || 'KI-Objekt').slice(0, 40), liste, eingabe.verschmelzen !== false))];
    }
    case 'groesse_aendern': {
      const hoehe = kommazahl(eingabe.hoehe);
      const faktor = kommazahl(eingabe.faktor);
      if (hoehe === null && faktor === null) throw new Error('Gib „hoehe“ oder „faktor“ an.');
      if (hoehe !== null && (hoehe < 1 || hoehe > 320)) throw new Error('Höhe 1 bis 320 mm.');
      if (faktor !== null && (faktor < 0.05 || faktor > 20)) throw new Error('Faktor 0,05 bis 20.');
      return [text(await k.groesse(ganz(eingabe.objekt, 'objekt', 0, 9999), hoehe, faktor))];
    }
    case 'ansichten_speichern':
      return [text(await k.ansichtenSpeichern())];
    default:
      throw new Error(`Werkzeug „${name}“ gibt es nicht.`);
  }
}
