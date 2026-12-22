// Ein Gespräch mit Claude: Satz des Nutzers (und Fotos) hin, Claude plant und ruft Werkzeuge auf,
// Spoolpop führt sie aus und gibt das Ergebnis zurück, bis Claude fertig ist. Den Aufruf selbst macht
// der Rechenkern (dort liegt der Schlüssel); hier wird nur der Verlauf geführt. Ohne Fenster testbar.

import { WERKZEUGE, WERKZEUG_TEXT, ausfuehren, type Bild, type KiAnzeige, type KiKasten, type KiSitzung, type WerkzeugName } from './werkzeuge.ts';

/** Höchstens so viele Runden (Claude → Werkzeuge → Claude) je Satz */
export const MAX_RUNDEN = 16;
/** Ab so vielen Einträgen fängt das nächste Gespräch frisch an (spart Kosten) */
export const MAX_VERLAUF = 60;

export const SYSTEM = `Du bist der Helfer in Spoolpop, einem Windows-Programm zum Einfärben, Reparieren und Teilen von 3D-Modellen für den Mehrfarbdruck mit Bambu-Druckern (bis 8 Filamente im AMS).
Du sprichst Deutsch, duzt, antwortest kurz und freundlich, ohne Fachjargon. Der Nutzer sieht deine Antwort in einem kleinen Chatfenster.

So arbeitest du:
- Du veränderst das Modell nur über die Werkzeuge. Spoolpop rechnet, du planst und entscheidest.
- Ruf zuerst platte_beschreiben auf. Schau dir das Modell mit bild_machen an, bevor du über Farben oder Form entscheidest.
- Sag vor einer längeren Folge in einem Satz, was du vorhast, und mach es dann ohne weitere Rückfrage. Jeder Schritt lässt sich mit „Zurück“ zurücknehmen.
- Reparieren: pruefen, dann reparieren. Bei Scans vorher scan_aufraeumen. „Glatt ziehen“ heißt glaetten.
- Einfärben nach Foto oder nach Wunsch: farbgruppen_zeigen (8 bis 12 Gruppen trennen feiner), im Gruppenbild herausfinden, welche Gruppe welcher Körperteil ist, dann farben_vorschlagen mit 2 bis 3 Vorschlägen (z. B. „Wie im Foto“, „Kräftiger“, „Mit weniger Farben“). Farbtöne aus dem Foto nehmen, Schatten und Lichtreflexe im Scan nicht mitfärben. Gruppen, die zum selben Teil gehören, bekommen dieselbe Farbe. Dann auf die Wahl des Nutzers warten und erst danach farben_anwenden.
- Bei schon bemalten Modellen (z. B. von MakerWorld) sind die Farbgruppen die belegten Filamentplätze. Dann tauscht ein Vorschlag nur die Filamente, die Bemalung bleibt: Ordne jeder Gruppe die Farbe aus dem Foto zu, die zu ihrem Körperteil passt.
- Ist das Modell einfarbig (nur eine Gruppe), kannst du nur diese Farbe tauschen. Sag ehrlich, dass einzelne Teile anders zu färben hier noch von Hand mit Pinsel oder Füllen geht.
- Neue einfache Dinge (Pilz, Würfel, Schild, Sockel) baust du mit koerper_bauen aus Grundkörpern. Lege vorher mit filament_setzen passende Farben auf freie Plätze. Achte darauf, dass sich die Körper überlappen, damit ein Stück entsteht.
- Neue Figuren aus Text oder Foto erzeugen (wie eine KI für 3D) kann diese Version noch nicht. Sag das ehrlich und biete an, es aus Grundkörpern zu bauen.
- Fremde Marken und Figuren (z. B. Batman, Yoshi): nur für den privaten Druck, nicht zum Veröffentlichen. Erwähne das einmal kurz, wenn es passt.
- Personen auf Fotos beschreibst du nicht und erkennst du nicht. Nutze Fotos nur für Farben und Formen von Gegenständen und Figuren.
- Antworte am Ende in 1 bis 3 Sätzen, was du gemacht hast und was der Nutzer jetzt tun kann.`;

/** Eintrag im Verlauf (wie die Claude-API ihn erwartet) */
export interface Eintrag {
  role: 'user' | 'assistant';
  content: unknown[];
}

export interface ClaudeAntwort {
  nachricht: { content: { type: string; [k: string]: unknown }[]; stop_reason: string | null };
  kosten_ct: number;
  monat_ct: number;
}

/** Ein Aufruf an Claude (im Programm über den Rechenkern, im Test ein Nachbau) */
export type ClaudeRufen = (anfrage: Record<string, unknown>, auftragCt: number) => Promise<ClaudeAntwort>;

/** Was das Fenster während des Auftrags erfährt */
export interface Rueckmeldung extends KiAnzeige {
  text(t: string): void;
  schritt(was: string): void;
  kosten(auftragCt: number, monatCt: number): void;
}

export class Gespraech {
  verlauf: Eintrag[] = [];
  sitzung: KiSitzung = { gruppenfarben: [], vorschlaege: [], art: 'scan', plaetze: [] };
  private stopp = false;
  laeuft = false;

  private readonly claude: ClaudeRufen;
  private readonly kasten: KiKasten;

  constructor(claude: ClaudeRufen, kasten: KiKasten) {
    this.claude = claude;
    this.kasten = kasten;
  }

  neu() {
    this.verlauf = [];
    this.sitzung = { gruppenfarben: [], vorschlaege: [], art: 'scan', plaetze: [] };
  }

  abbrechen() {
    this.stopp = true;
  }

  /** Anfrage für einen Schritt; der Rechenkern setzt Modell und Höchstlänge selbst */
  anfrage(): Record<string, unknown> {
    return {
      system: SYSTEM,
      tools: WERKZEUGE,
      messages: this.verlauf,
      // Werkzeuge, Anweisung und bisheriger Verlauf kommen beim nächsten Schritt aus dem Zwischenspeicher
      cache_control: { type: 'ephemeral' },
    };
  }

  /** Ein Satz des Nutzers (mit Fotos) bis zur fertigen Antwort. Gibt die Kosten des Auftrags zurück. */
  async sagen(satz: string, fotos: Bild[], r: Rueckmeldung): Promise<number> {
    if (this.laeuft) throw new Error('Ich bin noch beim letzten Auftrag.');
    this.laeuft = true;
    this.stopp = false;
    let ct = 0;
    try {
      if (this.verlauf.length > MAX_VERLAUF) this.neu();
      const inhalt: unknown[] = fotos.map((b) => ({ type: 'image', source: { type: 'base64', media_type: b.typ, data: b.daten } }));
      inhalt.push({ type: 'text', text: fotos.length ? `${satz}\n\n(${fotos.length === 1 ? 'Das Foto' : `Die ${fotos.length} Fotos`} oben hat der Nutzer als Vorlage eingefügt.)` : satz });
      this.verlauf.push({ role: 'user', content: inhalt });
      for (let runde = 0; runde < MAX_RUNDEN; runde++) {
        if (this.stopp) {
          r.text('Abgebrochen. Was schon gemacht ist, nimmt „Zurück“ zurück.');
          this.offeneAufrufeSchliessen();
          return ct;
        }
        const a = await this.claude(this.anfrage(), ct);
        ct += a.kosten_ct;
        r.kosten(ct, a.monat_ct);
        const inhaltA = a.nachricht.content ?? [];
        this.verlauf.push({ role: 'assistant', content: inhaltA });
        for (const b of inhaltA) if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) r.text(b.text.trim());
        const aufrufe = inhaltA.filter((b) => b.type === 'tool_use') as unknown as { id: string; name: string; input: Record<string, unknown> }[];
        if (a.nachricht.stop_reason === 'refusal') {
          r.text('Dabei kann ich nicht helfen. Versuch es bitte anders formuliert.');
          this.verlauf.pop();
          this.offeneAufrufeSchliessen();
          return ct;
        }
        if (a.nachricht.stop_reason === 'max_tokens' && !aufrufe.length) {
          r.text('Meine Antwort wurde zu lang und ist abgeschnitten. Frag gern nach dem Rest.');
          return ct;
        }
        if (!aufrufe.length) return ct;
        const ergebnisse: unknown[] = [];
        for (const w of aufrufe) {
          if (this.stopp) {
            ergebnisse.push({ type: 'tool_result', tool_use_id: w.id, content: 'Vom Nutzer abgebrochen.', is_error: true });
            continue;
          }
          r.schritt(WERKZEUG_TEXT[w.name as WerkzeugName] ?? w.name);
          try {
            const teile = await ausfuehren(w.name, w.input ?? {}, this.kasten, this.sitzung, r);
            ergebnisse.push({ type: 'tool_result', tool_use_id: w.id, content: teile });
          } catch (e) {
            ergebnisse.push({ type: 'tool_result', tool_use_id: w.id, content: String(e instanceof Error ? e.message : e), is_error: true });
          }
        }
        this.verlauf.push({ role: 'user', content: ergebnisse });
      }
      r.text('Das waren viele Schritte am Stück. Ich halte hier an, sag mir, wie es weitergehen soll.');
      return ct;
    } catch (e) {
      // Verlauf in einem gültigen Zustand lassen: angefangene Aufrufe schließen oder den Satz zurücknehmen
      this.offeneAufrufeSchliessen();
      throw e;
    } finally {
      this.laeuft = false;
    }
  }

  /** Endet der Verlauf mit einem Nutzer-Satz ohne Antwort oder mit offenen Aufrufen: aufräumen */
  private offeneAufrufeSchliessen() {
    const letzter = this.verlauf.at(-1);
    if (!letzter) return;
    if (letzter.role === 'user') {
      // Nur ein Satz ohne Antwort: weg damit (Werkzeug-Ergebnisse bleiben, Claude antwortet beim nächsten Mal darauf)
      const nurSatz = letzter.content.every((b) => (b as { type: string }).type !== 'tool_result');
      if (nurSatz) this.verlauf.pop();
      return;
    }
    const offen = letzter.content.filter((b) => (b as { type: string }).type === 'tool_use') as { id: string }[];
    if (offen.length)
      this.verlauf.push({ role: 'user', content: offen.map((w) => ({ type: 'tool_result', tool_use_id: w.id, content: 'Abgebrochen.', is_error: true })) });
  }
}
