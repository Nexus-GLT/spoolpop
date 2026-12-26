/**
 * Modell-Check: prüft nach dem Öffnen im Hintergrund, zeigt gefundene Stellen rot im Modell und in
 * einer kleinen Karte. „Beheben“ führt mit der angemalten Stelle zu den Reparatur-Vorschlägen.
 */
import type { TeilBemalung } from './bemalung.ts';
import type { PruefAntwort, PruefAuftrag } from './pruefWorker.ts';
import { MAENGEL, stellenText, zaehlText, type Mangel, type Pruefergebnis, type Pruefstand, type Pruefteil, type Pruefwahl, type Stelle } from './pruefung.ts';

/** Prüft im Hintergrund. `abbrechen` beendet sofort, das Versprechen bleibt dann offen. */
export function imHintergrundPruefen(teile: readonly TeilBemalung[], wahl: Pruefwahl, stand: (s: Pruefstand) => void): { fertig: Promise<Pruefergebnis>; abbrechen: () => void } {
  const w = new Worker(new URL('./pruefWorker.ts', import.meta.url), { type: 'module' });
  const fertig = new Promise<Pruefergebnis>((ja, nein) => {
    w.onmessage = (e: MessageEvent<PruefAntwort>) => {
      const m = e.data;
      if (m.typ === 'stand') return stand(m.stand);
      w.terminate();
      if (m.typ === 'fertig') ja(m.ergebnis);
      else nein(new Error(m.text));
    };
    w.onerror = (e) => {
      e.preventDefault();
      w.terminate();
      nein(new Error(e.message || 'Der Modell-Check ließ sich nicht starten.'));
    };
  });
  // Nur die gebrauchten Zahlen kopieren und hinüberreichen: das Programm arbeitet mit seinen weiter
  const kopien: Pruefteil[] = teile.map((tb) => ({
    nr: tb.nr,
    objekt: tb.teil.kopf.objekt_nr,
    platte: tb.teil.kopf.platte,
    positionen: tb.teil.positionen.slice(),
    indizes: tb.teil.indizes.slice(),
  }));
  const auftrag: PruefAuftrag = { teile: kopien, wahl };
  w.postMessage(auftrag, kopien.flatMap((t) => [t.positionen.buffer, t.indizes.buffer]));
  return { fertig, abbrechen: () => w.terminate() };
}

export interface CheckDienste {
  /** Alle Teile des Modells (leer = nichts offen) */
  teile(): readonly TeilBemalung[];
  /** Ändert sich, sobald sich die Form ändert */
  formStand(): string;
  /** Gerade ungünstig (es wird gerechnet, eine Vorschau steht, eine Vorführung läuft) */
  besetzt(): boolean;
  /** Platte, die gerade zu sehen ist */
  platte(): number;
  /** Stellen rot zeigen; `filamente`: Filament (ab 1) je Dreieck, auf rotem Filament wird die Stelle blau */
  rot(ecken: Float32Array | null, filamente: number[]): void;
  hinsehen(s: Stelle): void;
  beheben(s: Stelle): void;
  /** „Ausbessern“ fürs ganze Modell; null = geht hier nicht */
  alles: (() => void) | null;
  /** Eine Stelle, die der Check nicht findet (Delle, falsche Form), selbst anmalen */
  anmalen(): void;
}

const SCHLUESSEL = 'fw-check';

export class ModellCheck {
  private readonly karte: HTMLElement;
  private readonly knopf: HTMLElement;
  private readonly d: CheckDienste;
  private lauf: { abbrechen: () => void; stand: Pruefstand } | null = null;
  private ergebnis: { r: Pruefergebnis; form: string } | null = null;
  private fehler = false;
  private offen = false;
  /** Von selbst aufgegangen: nur eine schmale Zeile, damit das Modell zu sehen bleibt */
  private schmal = false;
  private gewaehlt = -1;
  /** Gerade wird eine Stelle behoben: danach noch einmal nachsehen */
  private folgt = false;
  private warten = 0;
  /** Beim Öffnen von selbst prüfen */
  private auto: boolean;

  constructor(karte: HTMLElement, knopf: HTMLElement, d: CheckDienste) {
    this.karte = karte;
    this.knopf = knopf;
    this.d = d;
    try {
      this.auto = localStorage.getItem(SCHLUESSEL) !== '0';
    } catch {
      this.auto = true;
    }
    knopf.addEventListener('click', () => {
      knopf.blur();
      if (this.offen && !this.schmal) this.schliessen();
      else this.oeffnen();
    });
    karte.addEventListener('click', (e) => this.klick(e.target as HTMLElement));
    karte.addEventListener('change', (e) => {
      const z = e.target as HTMLInputElement;
      if (z.id !== 'check-auto') return;
      this.auto = z.checked;
      z.blur();
      try {
        localStorage.setItem(SCHLUESSEL, this.auto ? '1' : '0');
      } catch {
        /* ohne Speicher nur bis zum Schließen */
      }
    });
  }

  /** Neues Modell offen. `pruefen`: gleich im Hintergrund nachsehen (wenn nicht abgeschaltet) */
  neuesModell(pruefen: boolean) {
    this.stopp();
    this.ergebnis = null;
    this.fehler = false;
    this.offen = false;
    this.folgt = false;
    this.gewaehlt = -1;
    this.zeigen();
    if (pruefen && this.auto) this.baldPruefen(300);
  }

  /** Nach jedem Schritt: Hat sich die Form geändert, gilt der alte Fund nicht mehr */
  aufSchritt() {
    const da = this.d.teile().length > 0;
    this.knopf.hidden = !da;
    if (!da) {
      if (this.ergebnis || this.lauf || this.offen) this.neuesModell(false);
      return;
    }
    if (!this.ergebnis || this.ergebnis.form === this.d.formStand()) return;
    this.ergebnis = null;
    this.gewaehlt = -1;
    this.zeigen();
    if (this.offen || this.folgt) this.baldPruefen(1500);
  }

  /** Letzter Fund (für den Fehlerbericht), ohne die langen Listen der Dreiecke */
  get fund() {
    const r = this.ergebnis?.r;
    return r ? { anzahl: r.anzahl, stellen: r.stellen.map((s) => ({ ...s, dreiecke: s.dreiecke.length })) } : null;
  }

  /** Für die Ampel vor dem Drucken: der letzte Fund, wenn er noch gilt, sonst neu prüfen. null = ging nicht */
  async fuerDruck(stand: (text: string) => void): Promise<Pruefergebnis | null> {
    const form = this.d.formStand();
    if (this.ergebnis?.form === form) return this.ergebnis.r;
    this.stopp();
    let r: Pruefergebnis | null = null;
    try {
      r = await imHintergrundPruefen(this.d.teile(), {}, (s) => stand(s.text)).fertig;
      if (form === this.d.formStand()) {
        this.ergebnis = { r, form };
        this.fehler = false;
      }
    } catch (e) {
      console.error('[Spoolpop] Modell-Check vor dem Drucken:', e);
    }
    this.zeigen();
    return r;
  }

  /** Die wichtigste Stelle dieser Art beheben (Knopf in der Ampel) */
  beheben(art: Mangel) {
    const s = this.ergebnis?.r.stellen.find((x) => x.art === art);
    if (!s) return this.oeffnen();
    this.schliessen();
    this.folgt = true;
    this.d.beheben(s);
  }

  /** Andere Platte zu sehen: die roten Stellen dort zeigen */
  neuZeigen() {
    this.zeigen();
  }

  schliessen() {
    if (!this.offen) return;
    this.offen = false;
    this.gewaehlt = -1;
    this.zeigen();
  }

  oeffnen() {
    this.offen = true;
    this.schmal = false;
    this.zeigen();
    if (!this.ergebnis && !this.lauf) this.baldPruefen(0);
  }

  private stopp() {
    window.clearTimeout(this.warten);
    this.warten = 0;
    this.lauf?.abbrechen();
    this.lauf = null;
  }

  private baldPruefen(ms: number) {
    window.clearTimeout(this.warten);
    this.warten = window.setTimeout(() => {
      this.warten = 0;
      if (this.d.besetzt()) this.baldPruefen(1000);
      else void this.pruefen();
    }, ms);
  }

  private async pruefen() {
    this.stopp();
    const teile = this.d.teile();
    if (!teile.length) return;
    const form = this.d.formStand();
    this.folgt = false;
    const t0 = performance.now();
    this.fehler = false;
    try {
      const h = imHintergrundPruefen(teile, {}, (s) => {
        if (this.lauf !== lauf) return;
        lauf.stand = s;
        this.standZeigen();
      });
      const lauf = { abbrechen: h.abbrechen, stand: { text: 'Ich sehe mir das Modell an …', anteil: 0 } };
      this.lauf = lauf;
      this.zeigen();
      const r = await h.fertig;
      if (this.lauf !== lauf) return;
      this.lauf = null;
      // Inzwischen weitergearbeitet: noch einmal, wenn jemand zusieht
      if (form !== this.d.formStand()) {
        this.zeigen();
        if (this.offen) this.baldPruefen(1500);
        return;
      }
      this.ergebnis = { r, form };
      console.info(`[Spoolpop] Modell-Check: ${zaehlText(r.anzahl) || 'alles gut'} (${Math.round(performance.now() - t0)} ms)`);
      // Gefunden: von selbst aufgehen, aber nie mitten in eine Vorschau hinein
      if (r.stellen.length && !this.d.besetzt() && !this.offen) {
        this.offen = true;
        this.schmal = true;
      }
      // Nach dem Reparieren ist nichts mehr übrig: die Zeile geht von selbst
      if (!r.stellen.length && this.schmal) this.offen = false;
    } catch (e) {
      console.error('[Spoolpop] Modell-Check:', e);
      this.lauf = null;
      this.fehler = true;
    }
    this.zeigen();
  }

  private klick(z: HTMLElement) {
    const liste = this.ergebnis?.r.stellen ?? [];
    const beheben = z.closest<HTMLElement>('[data-beheben]');
    const stelle = z.closest<HTMLElement>('[data-stelle]');
    if (z.closest('[data-check="zu"]')) this.schliessen();
    else if (z.closest('[data-check="neu"]')) this.baldPruefen(0);
    else if (z.closest('[data-check="ansehen"]')) this.oeffnen();
    else if (z.closest('[data-check="anmalen"]')) {
      this.schliessen();
      this.d.anmalen();
    }
    else if (z.closest('[data-check="alles"]')) {
      this.schliessen();
      this.d.alles?.();
    } else if (beheben) {
      const s = liste[Number(beheben.dataset.beheben)];
      if (!s || this.d.besetzt()) return;
      this.schliessen();
      this.folgt = true;
      this.d.beheben(s);
    } else if (stelle) this.waehlen(Number(stelle.dataset.stelle));
  }

  private waehlen(i: number) {
    const s = this.ergebnis?.r.stellen[i];
    if (!s) return;
    this.gewaehlt = i;
    this.d.hinsehen(s);
    this.zeigen();
  }

  // ------------------------------------------------------------ Anzeige

  private standZeigen() {
    const l = this.lauf;
    const text = this.karte.querySelector('#check-stand');
    const balken = this.karte.querySelector<HTMLElement>('.rep-fortschritt i');
    if (l && text) text.textContent = l.stand.text;
    if (l && balken) balken.style.width = `${Math.round(l.stand.anteil * 100)}%`;
  }

  private zeigen() {
    const r = this.ergebnis?.r ?? null;
    const summe = r ? MAENGEL.reduce((s, m) => s + r.anzahl[m], 0) : 0;
    this.knopf.hidden = this.d.teile().length === 0;
    this.knopf.classList.toggle('achtung', summe > 0);
    this.knopf.querySelector('b')!.textContent = this.lauf
      ? 'Prüft …'
      : !r
        ? 'Prüfen'
        : summe
          ? `Prüfen: ${summe} ${summe === 1 ? 'Stelle' : 'Stellen'}`
          : 'Prüfen: Modell heil';
    this.karte.hidden = !this.offen;
    if (!this.offen) {
      this.karte.replaceChildren();
      this.d.rot(null, []);
      return;
    }
    this.karte.classList.toggle('schmal', this.schmal);
    if (this.schmal) {
      this.karte.innerHTML = this.schmaleZeile(r, summe);
      this.standZeigen();
      this.rotZeigen(r);
      return;
    }
    let html = '<h3>Modell-Check<button class="zu" data-check="zu" title="Schließen">×</button></h3>';
    if (this.lauf) html += '<p id="check-stand"></p><div class="rep-fortschritt"><i></i></div>';
    else if (this.fehler) html += '<p>Das hat nicht geklappt.</p><button class="knopf" data-check="neu">Noch einmal prüfen</button>';
    else if (!r) html += '<p>Gleich geht es los …</p>';
    else if (!summe) html += '<p>Alles gut: keine Löcher, keine Zacken, keine losen Krümel, keine dünnen Wände, und nichts hängt in der Luft.</p>';
    else {
      html += `<p>Gefunden: ${zaehlText(r.anzahl)}. Die Stellen sind rot im Modell, auf roten Farben blau. Klick eine an, dann siehst du sie groß.</p><div class="check-liste">`;
      r.stellen.forEach((s, i) => {
        html += `<div class="check-zeile${i === this.gewaehlt ? ' an' : ''}"><button data-stelle="${i}" title="Im Modell zeigen">${stellenText(s)}</button><button class="knopf" data-beheben="${i}" title="Zeigt passende Reparaturen">Beheben</button></div>`;
      });
      html += '</div>';
      if (summe > r.stellen.length) html += `<p>Und ${summe - r.stellen.length} weitere.</p>`;
      if (this.d.alles && r.anzahl.loch + r.anzahl.zacken + r.anzahl.kruemel > 1)
        html += '<button class="knopf" data-check="alles" title="Löcher, Zacken und Krümel im ganzen Modell auf einmal">Löcher, Zacken und Krümel auf einmal</button>';
    }
    if (!this.lauf && r)
      html += '<p class="check-selbst">Siehst du selbst noch einen Fehler, zum Beispiel eine Delle?</p><button class="knopf" data-check="anmalen">Kaputte Stelle anmalen</button>';
    html += `<label><input type="checkbox" id="check-auto"${this.auto ? ' checked' : ''} /> Beim Öffnen von selbst prüfen</label>`;
    const rollen = this.karte.scrollTop;
    this.karte.innerHTML = html;
    this.karte.scrollTop = rollen;
    this.standZeigen();
    this.rotZeigen(r);
  }

  /** „3 Fehler gefunden“ mit einem Knopf, der gleich repariert */
  private schmaleZeile(r: Pruefergebnis | null, summe: number): string {
    const zu = '<button class="zu" data-check="zu" title="Schließen">×</button>';
    if (!r) return `<b id="check-stand">Ich sehe noch einmal nach …</b>${zu}`;
    // Mehrere einfache Fehler auf einmal, sonst die wichtigste Stelle
    const alle = this.d.alles && r.anzahl.loch + r.anzahl.zacken + r.anzahl.kruemel > 1;
    return `<b title="${zaehlText(r.anzahl)}">${summe} Fehler gefunden</b>
      <button class="knopf p" ${alle ? 'data-check="alles"' : 'data-beheben="0"'} title="Zeigt passende Reparaturen">Reparieren</button>
      <button class="knopf" data-check="ansehen" title="Alle Stellen einzeln ansehen">Ansehen</button>${zu}`;
  }

  private rotZeigen(r: Pruefergebnis | null) {
    if (!r) return this.d.rot(null, []);
    const filamente: number[] = [];
    this.d.rot(this.ecken(r.stellen.filter((s) => s.platte === this.d.platte()), filamente), filamente);
  }

  /** Alle roten Dreiecke hintereinander (je 9 Zahlen), ihre Filamente kommen nach `filamente` */
  private ecken(stellen: Stelle[], filamente: number[]): Float32Array {
    const aus = new Float32Array(stellen.reduce((s, x) => s + x.dreiecke.length, 0) * 9);
    const teile = new Map(this.d.teile().map((t) => [t.nr, t.teil]));
    let o = 0;
    for (const s of stellen) {
      const t = teile.get(s.teil);
      if (!t) continue;
      for (const d of s.dreiecke) {
        filamente.push(t.filament[d]);
        for (let k = 0; k < 3; k++) {
          const v = t.indizes[d * 3 + k] * 3;
          aus[o++] = t.positionen[v];
          aus[o++] = t.positionen[v + 1];
          aus[o++] = t.positionen[v + 2];
        }
      }
    }
    return aus;
  }
}
