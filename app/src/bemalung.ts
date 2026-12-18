// Bemalung je Teil (was gerade wie gefärbt ist) und der Verlauf für Rückgängig/Wiederholen.

import { blatt, hauptfilament, lesen, schreiben, type Knoten } from './baum.ts';
import type { Formstand } from './formen.ts';
import type { ModellDaten, TeilDaten } from './modell.ts';

/** Änderung für den Rechenkern (siehe BemalungsAenderung in kern/src/lib.rs) */
export interface BemalungsAenderung {
  teil: number;
  dreiecke: number[];
  filament: number[];
  texte: string[];
}

export class TeilBemalung {
  /** Fein unterteilte Dreiecke; alle anderen sind einfarbig mit `filament[d]` */
  readonly baeume = new Map<number, Knoten>();
  /** Seit der letzten Übergabe an den Rechenkern geändert */
  readonly geaendert = new Set<number>();
  readonly grund: number;
  readonly gespiegelt: boolean;
  /** Dreiecke, deren Bemalung nicht lesbar war (bleiben beim Speichern, wie sie sind) */
  readonly unlesbar: number;
  /** Welche das sind (fällt weg, sobald dort gemalt oder geformt wird) */
  readonly unlesbarListe = new Set<number>();
  /** Zählt jede Änderung der Form (Formen-Werkzeug, Rückgängig) */
  formStand = 0;
  /** Stand der Form, den der Rechenkern zuletzt bekommen hat */
  formUebergeben = 0;
  readonly nr: number;
  readonly teil: TeilDaten;

  constructor(nr: number, teil: TeilDaten) {
    this.nr = nr;
    this.teil = teil;
    this.grund = Math.max(1, teil.kopf.grund);
    this.gespiegelt = teil.kopf.gespiegelt;
    let unlesbar = 0;
    for (const [d, text] of teil.geteilt) {
      const k = lesen(text, this.grund);
      if (k?.k) this.baeume.set(d, k);
      else {
        unlesbar++;
        this.unlesbarListe.add(d);
      }
    }
    this.unlesbar = unlesbar;
  }

  get dreiecke() {
    return this.teil.filament.length;
  }

  /** Form geändert, seit der Rechenkern sie zuletzt bekommen hat? */
  get formOffen() {
    return this.formStand !== this.formUebergeben;
  }

  get filament() {
    return this.teil.filament;
  }

  knoten(d: number): Knoten {
    return this.baeume.get(d) ?? blatt(this.teil.filament[d]);
  }

  /** Setzt die Bemalung eines Dreiecks. true, wenn sich etwas geändert hat. */
  setzen(d: number, k: Knoten): boolean {
    const alt = this.baeume.get(d);
    this.unlesbarListe.delete(d);
    if (k.k) {
      if (alt === k) return false;
      this.baeume.set(d, k);
      this.teil.filament[d] = hauptfilament(k);
    } else {
      if (!alt && this.teil.filament[d] === k.f) return false;
      this.baeume.delete(d);
      this.teil.filament[d] = k.f;
    }
    this.geaendert.add(d);
    return true;
  }

  /** Punktnummern in der Reihenfolge, auf die sich der Baum bezieht */
  ecken(d: number): [number, number, number] {
    const i = this.teil.indizes;
    const o = d * 3;
    return this.gespiegelt ? [i[o], i[o + 2], i[o + 1]] : [i[o], i[o + 1], i[o + 2]];
  }

  punkt(i: number): [number, number, number] {
    const p = this.teil.positionen;
    return [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
  }

  /** Änderungen seit der letzten Übergabe, `null` wenn keine */
  aenderung(): BemalungsAenderung | null {
    if (this.geaendert.size === 0) return null;
    const a: BemalungsAenderung = { teil: this.nr, dreiecke: [], filament: [], texte: [] };
    for (const d of [...this.geaendert].sort((x, y) => x - y)) {
      const k = this.baeume.get(d);
      a.dreiecke.push(d);
      a.filament.push(this.teil.filament[d]);
      a.texte.push(k ? schreiben(k, this.grund) : '');
    }
    return a;
  }
}

interface Eintrag {
  tb: TeilBemalung;
  d: number;
  vorher: Knoten;
  nachher: Knoten;
}

/** Ein Stand des Modells (nach Teilen entsteht ein neuer; der Rechenkern kennt ihn unter `id`) */
export interface Stand {
  id: number;
  daten: ModellDaten;
  bemalung: TeilBemalung[];
}

type Schritt =
  | { art: 'malen'; eintraege: Eintrag[] }
  | { art: 'modell'; vorher: Stand; nachher: Stand }
  | { art: 'form'; tb: TeilBemalung; vorher: Formstand; nachher: Formstand };

/** Betroffene Dreiecke je Teil (für die Anzeige) */
export type Betroffen = Map<TeilBemalung, Set<number>>;

const MAX_SCHRITTE = 30;

export class Verlauf {
  private schritte: Schritt[] = [];
  /** Zahl der ausgeführten Schritte (dahinter liegen die zum Wiederholen) */
  private zeiger = 0;
  private laufend: Map<TeilBemalung, Map<number, Knoten>> | null = null;
  /** Zählt jede Änderung, damit „ungespeichert“ auch nach Rückgängig stimmt */
  stand = 0;
  /** Setzt bei Rückgängig/Wiederholen eines Formen-Schritts die Form eines Teils */
  formSetzen: ((tb: TeilBemalung, s: Formstand) => void) | null = null;
  /** Höchstzahl der Schritte (während einer Vorführung aufgehoben, damit ihre Schritte keine alten verdrängen) */
  private grenze = MAX_SCHRITTE;

  beginnen() {
    this.laufend = new Map();
  }

  /** Ändert ein Dreieck und merkt sich den alten Zustand für Rückgängig */
  aendern(tb: TeilBemalung, d: number, k: Knoten): boolean {
    const vorher = tb.knoten(d);
    if (!tb.setzen(d, k)) return false;
    if (this.laufend) {
      let m = this.laufend.get(tb);
      if (!m) this.laufend.set(tb, (m = new Map()));
      if (!m.has(d)) m.set(d, vorher);
    }
    return true;
  }

  /** Schließt einen Malzug ab. true, wenn er etwas geändert hat. */
  beenden(): boolean {
    const laufend = this.laufend;
    this.laufend = null;
    if (!laufend) return false;
    const eintraege: Eintrag[] = [];
    for (const [tb, m] of laufend) {
      for (const [d, vorher] of m) {
        const nachher = tb.knoten(d);
        if (nachher !== vorher) eintraege.push({ tb, d, vorher, nachher });
      }
    }
    if (eintraege.length === 0) return false;
    this.hinzufuegen({ art: 'malen', eintraege });
    return true;
  }

  /** Bricht einen laufenden Zug ab: Alles wird wie vorher, es entsteht kein Schritt. Liefert die betroffenen Dreiecke. */
  abbrechen(): Betroffen {
    const betroffen: Betroffen = new Map();
    const laufend = this.laufend;
    this.laufend = null;
    if (!laufend) return betroffen;
    for (const [tb, m] of laufend) {
      const s = new Set<number>();
      for (const [d, vorher] of m) {
        tb.setzen(d, vorher);
        s.add(d);
      }
      betroffen.set(tb, s);
    }
    return betroffen;
  }

  /** Das Modell selbst hat sich geändert (Teilen): neuer Schritt */
  modellGeaendert(vorher: Stand, nachher: Stand) {
    this.hinzufuegen({ art: 'modell', vorher, nachher });
  }

  /** Ein Teil wurde geformt (ein Zug mit dem Formen-Werkzeug) */
  formGeaendert(tb: TeilBemalung, vorher: Formstand, nachher: Formstand) {
    this.hinzufuegen({ art: 'form', tb, vorher, nachher });
  }

  private hinzufuegen(s: Schritt) {
    this.schritte.length = this.zeiger;
    this.schritte.push(s);
    while (this.schritte.length > this.grenze) this.schritte.shift();
    this.zeiger = this.schritte.length;
    this.stand++;
  }

  /** Ist der zuletzt ausgeführte Schritt dieser Formen-Schritt (erkannt am Stand danach)? */
  istLetzterForm(nachher: Formstand): boolean {
    const s = this.schritte[this.zeiger - 1];
    return s?.art === 'form' && s.nachher === nachher;
  }

  get kannZurueck() {
    return this.zeiger > 0;
  }

  /** Zahl der ausgeführten Schritte (Marke für „bis hierhin zurücknehmen“) */
  get position() {
    return this.zeiger;
  }

  /** Schritte zum Wiederholen vergessen (nach einer Vorführung, die alles zurückgenommen hat) */
  zukunftVerwerfen() {
    this.schritte.length = this.zeiger;
  }

  /** Während einer Vorführung keine alten Schritte verdrängen (danach wieder höchstens MAX_SCHRITTE) */
  ohneGrenze(an: boolean) {
    this.grenze = an ? Infinity : MAX_SCHRITTE;
    while (this.schritte.length > this.grenze) {
      this.schritte.shift();
      this.zeiger = Math.max(0, this.zeiger - 1);
    }
  }

  /** Nummern der Stände, die die Zurück-Liste noch braucht */
  standIds(): number[] {
    const ids = new Set<number>();
    for (const s of this.schritte) {
      if (s.art !== 'modell') continue;
      ids.add(s.vorher.id);
      ids.add(s.nachher.id);
    }
    return [...ids];
  }

  get kannVor() {
    return this.zeiger < this.schritte.length;
  }

  /** Stand, auf den Rückgängig wechseln würde (null, wenn der nächste Schritt nur Malen ist) */
  standZurueck(): Stand | null {
    const s = this.schritte[this.zeiger - 1];
    return s?.art === 'modell' ? s.vorher : null;
  }

  /** Stand, auf den Wiederholen wechseln würde */
  standVor(): Stand | null {
    const s = this.schritte[this.zeiger];
    return s?.art === 'modell' ? s.nachher : null;
  }

  /** Macht den letzten Schritt rückgängig. Bei einem Modell-Schritt muss der Aufrufer
   *  vorher selbst auf `standZurueck()` wechseln; dann kommt eine leere Liste zurück. */
  rueckgaengig(): Betroffen | null {
    if (!this.kannZurueck) return null;
    const schritt = this.schritte[--this.zeiger];
    this.stand++;
    if (schritt.art === 'form') this.formSetzen?.(schritt.tb, schritt.vorher);
    return schritt.art === 'malen' ? anwenden(schritt.eintraege, (e) => e.vorher) : new Map();
  }

  wiederholen(): Betroffen | null {
    if (!this.kannVor) return null;
    const schritt = this.schritte[this.zeiger++];
    this.stand++;
    if (schritt.art === 'form') this.formSetzen?.(schritt.tb, schritt.nachher);
    return schritt.art === 'malen' ? anwenden(schritt.eintraege, (e) => e.nachher) : new Map();
  }

  leeren() {
    this.schritte = [];
    this.zeiger = 0;
    this.laufend = null;
    this.stand = 0;
  }
}

function anwenden(schritt: Eintrag[], wahl: (e: Eintrag) => Knoten): Betroffen {
  const betroffen: Betroffen = new Map();
  for (const e of schritt) {
    e.tb.setzen(e.d, wahl(e));
    let s = betroffen.get(e.tb);
    if (!s) betroffen.set(e.tb, (s = new Set()));
    s.add(e.d);
  }
  return betroffen;
}
