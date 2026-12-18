/**
 * Reparatur-Vorschläge zur angemalten Stelle (0.9.12): erkennt, was los ist (diagnose.ts), rechnet
 * die passenden Reparaturen durch und stellt die besten nach vorn, höchstens vier.
 *
 * Läuft auf der Formung, ohne Fenster. `rechnen()` geht in kleinen Schritten: dazwischen kann die
 * Oberfläche den Fortschritt zeigen, ein Bildchen machen oder aufhören. Alles passiert in einem Zug
 * der Formung; `zugAbbrechen` holt jederzeit das Original zurück, `zugBeenden` übernimmt.
 */

import {
  Flaeche,
  artErkennen,
  dreieckeVon,
  eckenVon,
  gueteVon,
  knickLaenge,
  kreuzungen,
  kruemelBei,
  lageVon,
  lochRaender,
  umgebungVon,
  vorherMerken,
  weiteVon,
  type Befund,
  type Dreiecke,
  type Fehlerart,
  type Vorher,
} from './diagnose.ts';
import type { Aenderung, Formung, NeuFuellung } from './formen.ts';
import type { Mangel } from './pruefung.ts';
import type { Fuellart } from './fuellung.ts';
import { aufBezugLegen, aufBezugSchieben, bisZumHeilenRand, fehlerstelleSuchen, nurEineSeite, type Bezug, type HeilerRand } from './heilerrand.ts';
import { auslaufen, type Rechnung } from './schritte.ts';
import { fetzenSuchen, type Fetzen } from './wegnehmen.ts';
import { SCHICHTEN_VON_HAND } from './beta.ts';
import { aufSchichtenLegen, aufSchichtenSchieben, schichtplanRechnen, unterkanteBis, type Schichteinteilung, type Schichtplan } from './schichtautomatik.ts';

/** Arten, die am Original arbeiten (ohne die Stelle herauszunehmen) */
export type Direktart = 'glaetten' | 'ausbessern' | 'dicker' | 'wegnehmen';
export type VorschlagArt = Fuellart | Direktart;

export interface Kandidat {
  art: VorschlagArt;
  titel: string;
  /** Ein Satz, warum das hier passt */
  grund: string;
  /** Rang: größer ist besser */
  wert: number;
}

/** Was `rechnen()` zwischendurch meldet */
export type Schritt =
  /** Fortschritt (Text und Anteil 0…1) */
  | { art: 'stand'; text: string; anteil: number }
  /** Das Netz zeigt gerade diesen Vorschlag: Zeit für ein Bildchen */
  | { art: 'bild'; vorschlag: VorschlagArt; a: Aenderung }
  /** Die Liste `kandidaten` ist (neu) sortiert, der beste ist im Netz zu sehen */
  | { art: 'liste'; a: Aenderung | null };

export const MAX_VORSCHLAEGE = 4;

/** Der Modell-Check hat die Stelle gefunden und weiß schon, was es ist */
export interface Anlass {
  art: Mangel;
  /** Dünne Wand: ihre Dicke (mm) */
  mass: number;
}

/** So dick wird eine dünne Wand (mm), etwas mehr als zwei Bahnen der 0,4-mm-Düse */
const WAND_GUT = 0.9;
/** Bis zu dieser Breite (mm) ist eine frei abstehende dünne Stelle ein Fetzen … */
const FETZEN_BREIT = 3;
/** … und so dünn (mm) ist sie es immer: das druckt keine Düse */
const FETZEN_DUENN = 0.1;
/** Schmalere Dreiecke (mm) sind nur noch ein Strich: Was sich dort kreuzt, kommt im Druck nicht vor */
const STRICH = 0.1;

const TITEL: Record<VorschlagArt, string> = {
  glatt: 'Rund weiter',
  flach: 'Flach',
  kanten: 'Kanten weiter',
  gegenstueck: 'Wie die heile Seite',
  schichten: 'Schicht für Schicht',
  glaetten: 'Glätten',
  ausbessern: 'Ausbessern',
  dicker: 'Dicker machen',
  wegnehmen: 'Wegnehmen',
};

export const istDirekt = (a: VorschlagArt | null): a is Direktart => a === 'glaetten' || a === 'ausbessern' || a === 'dicker' || a === 'wegnehmen';

/** Höchstens so weit (mm) über dem tiefsten Punkt des Teils gehört eine Fläche zur Unterseite auf der Platte */
const BODEN = 0.05;
/** So hoch (mm) ist eine abgerundete Unterkante üblicherweise */
const UNTERKANTE = 2;
/** Schicht für Schicht nur, wenn so viel der Stelle steil steht */
const STEIL_GENUG = 0.6;

/** Ab dieser Höhe oder Tiefe (mm) hilft „Glätten“ gegen eine Beule oder Delle nicht mehr */
const GLAETTEN_BIS = 0.3;

/** Mehr (mm) darf ein Vorschlag an heiler Fläche nicht ab- oder auftragen … */
const HEIL_BLEIBT = 0.3;
/** … außer an so wenig davon (Anteil der Stelle): einzelne Punkte am Rand des Fehlers messen ungenau */
const HEIL_ANTEIL = 0.005;
/** So weit (mm) darf „Schicht für Schicht“ höchstens über die heile Fläche vorstehen */
const VORSTEHEN = 0.3;
/** Empfohlen wird nur, was höchstens diesen Anteil des Fehlers (oder so viel mm) übrig lässt */
const REST_ANTEIL = 0.2;
const REST_KLEIN = 0.05;
/** So viel (mm) weniger Rest muss ein Vorschlag lassen, damit er bei genauer Bezugsfläche vorrückt */
/** So nah an der Unterseite (mm) bleibt eine Füllung über dem tiefsten Punkt der Stelle */
const UNTEN_NAH = 1.5;
/** Bis zu so vielen Kreuzungen wird an der Stelle geglättet, in so vielen Runden */
const ENTKNOTEN_BIS = 30;
const ENTKNOTEN_RUNDEN = 3;
const REST_UNTERSCHIED = 0.05;
/** Weicht „Kanten weiter“ weiter (mm) von der Bezugsfläche ab, kennt die eine Seite der Kante nicht */
const KANTE_UNBEKANNT = 0.4;

/** Zeigt die Stelle in so verschiedene Richtungen (1 = eben, 0 = ganz herum), schneidet eine Füllung die Rundung ab */
const STARK_RUND = 0.85;

/** So viel Zeit (ms) darf die Suche nach einer heilen Stelle höchstens brauchen */
const SUCHZEIT = 5000;

export class Reparatur {
  readonly f: Formung;
  /** Laufende Füllung (Glatt, Flach …); null, solange das Original im Netz steht */
  nf: NeuFuellung | null = null;
  befund: Befund | null = null;
  /** Die Vorschläge, der beste zuerst */
  kandidaten: Kandidat[] = [];
  /** Dieser Vorschlag steht gerade im Netz */
  gezeigt: VorschlagArt | null = null;
  /** Satz unter den Vorschlägen, wenn ein anderes Werkzeug hier mehr hilft */
  tipp: string | null = null;
  /** Warum gar nichts ging */
  fehler: string | null = null;

  private readonly schichten: Schichteinteilung | null;
  /** Angemalte Stelle samt ganzen Krümeln und Lochrändern (Dreiecke am Original) */
  private stelle: number[] = [];
  /** Mit angemalte Unterseite auf der Platte: sie ist heil und gehört nicht zur Stelle */
  private boden: number[] = [];
  /** Tiefster Punkt des Teils (mm) */
  private tief = 0;
  private loecher: number[][] = [];
  private kruemel: number[][] = [];
  private zacken: number[] = [];
  /** Die ganze Stelle ist ein loses Stück */
  private lose = false;
  private vorher!: Vorher;
  private originalFlaeche: Flaeche | null = null;
  /** Vergleich mit der heilen Fläche ringsum; null, wenn hier nichts gefüllt wird */
  private rand: HeilerRand | null = null;
  private plan: Schichtplan | null = null;
  private weite = 0;
  /** Steht die Füllung im Netz (sonst das Original)? */
  private gefuellt = false;
  /** „Schicht für Schicht“ verschiebt die Punkte der Stelle selbst, ohne neue Füllung */
  private schichtenDirekt = false;
  /** „Rund weiter“ ebenso: die Stelle geht um eine runde Kante und lässt sich nicht neu füllen */
  private glattDirekt = false;
  private kreuzungenVorher: number | null = null;
  private umgebungVorher: Dreiecke | null = null;
  /** `rest`: so weit (mm) steht die Stelle danach noch von der heilen Fläche ab; null = nichts zum Vergleichen */
  private alle: (Kandidat & { lage: Float64Array | null; aenderung: number; rest: number | null })[] = [];
  /** Punkte der alten Fläche, die schon heil waren: Lage (3 Zahlen) und Fläche (mm²) */
  private heile: { p: [number, number, number]; a: number }[] | null = null;

  private readonly anlass: Anlass | null;
  /** Dünne Stelle, die frei absteht */
  private fetzen: Fetzen | null = null;
  /** Darf die Stelle über eine große Delle bis zur heilen Fläche weiter draußen wachsen? */
  private grossErlaubt = true;
  /** Daran wird der Rest gemessen, wenn nach der großen Delle noch einmal gerechnet wird */
  private richter: Bezug | null = null;

  constructor(f: Formung, schichten: Schichteinteilung | null, anlass: Anlass | null = null) {
    this.f = f;
    this.anlass = anlass;
    this.schichten = schichten;
  }

  /** Die Füllung, die gerade im Netz steht (null: das Netz der Stelle ist noch das alte) */
  get fuellung(): NeuFuellung | null {
    return this.gefuellt ? this.nf : null;
  }

  /** Die Stelle ging über den Malrand hinaus und ist gewachsen */
  get gewachsen(): boolean {
    return !!this.rand && this.rand.dazu > 0;
  }

  /** Satz dazu für die Oberfläche (null = der Malrand war schon heil) */
  get randSatz(): string | null {
    if (!this.rand || !this.gewachsen) return null;
    const art = this.befund?.art;
    const was = art === 'delle' ? 'Die Delle' : art === 'beule' ? 'Die Beule' : 'Der Fehler';
    const satz = `${was} ging über deinen Malrand hinaus, ich habe die Stelle etwas größer gemacht.`;
    return this.rand.heil ? satz : `${satz} Es reicht noch nicht ganz: „Verwerfen“, größer anmalen und noch einmal.`;
  }

  /** Der empfohlene Vorschlag */
  get empfohlen(): VorschlagArt | null {
    return this.kandidaten[0]?.art ?? null;
  }

  /** Hilft der erste Vorschlag so sicher, dass „Empfohlen“ daran stehen darf? */
  get sicherEmpfohlen(): boolean {
    const k = this.alle.find((x) => x.art === this.empfohlen);
    return !!k && this.hilft({ art: k.art, rest: this.restAnDerKante()?.get(k) ?? k.rest });
  }

  // ------------------------------------------------------------ Ablauf

  /** Alles durchrechnen. Vorher `zugBeginnen` an der Formung. */
  *rechnen(): Generator<Schritt, void> {
    yield* this.einmalRechnen();
    // Die große Delle (Stelle über die ganze Mulde bis zur heilen Fläche weiter draußen) ließ sich nicht gut
    // füllen: dann noch einmal wie bisher, nur mit der Fläche gleich um die Markierung
    if (!this.gleichNochmal()) return;
    const vorher = this.besterRest();
    // Die Fläche der großen Delle passt weit draußen genau: sie bleibt der Maßstab für den Rest
    this.richter = this.rand!.bezug;
    this.vonVorn();
    yield* this.einmalRechnen();
    // War es so auch nicht besser, gilt doch die große Delle
    if (this.besterRest() < vorher) return;
    this.vonVorn(true);
    yield* this.einmalRechnen();
  }

  /** Kleinster Rest (mm) der Vorschläge, die neu füllen */
  private besterRest(): number {
    let r = Infinity;
    for (const k of this.alle) if (!istDirekt(k.art) && k.rest !== null) r = Math.min(r, k.rest);
    return r;
  }

  /** Alles zurück auf die Markierung, wie sie war (`gross`: mit oder ohne große Delle) */
  private vonVorn(gross = false) {
    const { f } = this;
    f.zugAbbrechen();
    f.puffer++;
    f.zugBeginnen();
    this.grossErlaubt = gross;
    this.nf = null;
    this.befund = null;
    this.kandidaten = [];
    this.gezeigt = null;
    this.tipp = null;
    this.fehler = null;
    this.stelle = [];
    this.boden = [];
    this.loecher = [];
    this.kruemel = [];
    this.zacken = [];
    this.lose = false;
    this.originalFlaeche = null;
    this.rand = null;
    this.plan = null;
    this.weite = 0;
    this.gefuellt = false;
    this.schichtenDirekt = false;
    this.glattDirekt = false;
    this.kreuzungenVorher = null;
    this.umgebungVorher = null;
    this.alle = [];
    this.heile = null;
    this.fetzen = null;
  }

  private *einmalRechnen(): Generator<Schritt, void> {
    const { f } = this;
    yield { art: 'stand', text: 'Ich sehe mir die Stelle an …', anteil: 0.05 };
    const gemalt = f.bereichDreiecke();
    if (!gemalt.length) {
      this.fehler = 'Es ist noch nichts angemalt.';
      return;
    }
    this.stelleVorbereiten(gemalt);
    const lage = lageVon(f, this.stelle);
    // Dünne Wand oder loses Stück: Füllen passt da nicht, es gibt nur ein oder zwei sinnvolle Hilfen
    const duenn = this.anlass?.art === 'duenn';
    if (duenn) this.fetzen = fetzenSuchen(f, this.stelle, this.anlass!.mass);
    const passend: Direktart[] = duenn ? (this.fetzen ? ['wegnehmen', 'dicker'] : ['dicker']) : this.lose ? ['ausbessern'] : [];
    if (passend.length) {
      yield { art: 'stand', text: 'Ich probiere aus, was passt …', anteil: 0.4 };
      this.befund = { ...lage, art: duenn ? 'duenn' : this.anlass?.art === 'schwebt' ? 'lose' : 'kruemel', zahl: 1, hoehe: 0 };
      let grund = 'Das ließ sich hier nicht reparieren.';
      for (const art of passend) {
        const a = this.zeigen(art);
        if (typeof a === 'string') grund = a;
        else if (this.aufnehmen(art, null)) yield { art: 'bild', vorschlag: art, a };
      }
      if (!this.alle.length) {
        this.fehler = grund;
        return;
      }
      yield { art: 'liste', a: this.ordnen() };
      return;
    }

    // Am Original: Schichten lesen, dann die Vorschläge, die nur Punkte verschieben
    if (this.schichten && lage.lage === 'seite') {
      yield { art: 'stand', text: 'Ich sehe mir die Schichten an …', anteil: 0.15 };
      this.plan = schichtplanRechnen(f, this.stelle, this.schichten, this.boden.length ? unterkanteBis(f, this.tief) : undefined);
    }
    const direkt: Direktart[] = ['glaetten'];
    if (this.zacken.length || this.loecher.length || this.kruemel.length) direkt.push('ausbessern');
    for (const art of direkt) {
      const a = yield* haeppchen('Ich probiere aus, was passt …', 0.25, 0.38, this.zeigenSchritte(art));
      if (typeof a === 'string') continue;
      if (this.aufnehmen(art, null)) yield { art: 'bild', vorschlag: art, a };
    }

    // Stelle herausnehmen und neu füllen
    let a = yield* haeppchen('Ich fülle die Stelle neu …', 0.4, 0.5, this.zeigenSchritte('glatt'));
    const nf = this.nf;
    if (typeof a === 'string' || !nf) {
      this.befund = { ...lage, ...artErkennen(this.vorher, null, this.loecher.length, this.kruemel.length) };
      if (lage.steil >= STEIL_GENUG) yield* this.schichtenVersuchen(null);
      if (!this.alle.length) {
        this.fehler = typeof a === 'string' ? a : 'Hier ließ sich nichts füllen.';
        return;
      }
      yield { art: 'liste', a: this.ordnen() };
      return;
    }
    const gefuellt = f.bereichDreiecke();
    // Ohne die Unterseite auf der Platte zählt die Lage am Original: die Füllung wölbt sich dort oft
    const lageGlatt = this.boden.length ? lage : lageVon(f, gefuellt);
    this.befund = { ...lageGlatt, ...artErkennen(this.vorher, this.rand?.bezug ?? new Flaeche(eckenVon(f, gefuellt)), this.loecher.length, this.kruemel.length) };
    yield { art: 'stand', text: 'Ich vergleiche …', anteil: 0.5 };
    a = this.rundungBehalten('glatt', a);
    if (this.aufnehmen('glatt', nf.glatt)) yield { art: 'bild', vorschlag: 'glatt', a };
    // Füllung verknotet (Stelle geht um eine Kante): Sie sagt dann auch nichts über die Form aus. Die Punkte
    // direkt auf die Bezugsfläche schieben kommt erst nach den anderen Füllungen dran: es nimmt die Füllung
    // wieder heraus, und sie neu zu rechnen dauert bei großen Stellen Sekunden
    let direktVersuchen = false;
    if (!this.alle.some((k) => k.art === 'glatt')) {
      const bezug = this.rand?.bezug ?? null;
      this.befund = { ...lage, ...artErkennen(this.vorher, bezug, this.loecher.length, this.kruemel.length) };
      direktVersuchen = !!bezug && !this.loecher.length;
    }
    const kantenVersuchen = function* (this: Reparatur): Generator<Schritt, void> {
      yield { art: 'stand', text: 'Ich führe die Kanten weiter …', anteil: 0.5 };
      let k = this.zeigen('kanten');
      if (typeof k !== 'string' && this.aufnehmen('kanten', nf.kanten)) {
        // Geht die Stelle über eine Kante, hängt die glatte Füllung dort durch: die verlängerten Flächen sagen mehr
        if (!this.rand?.bezug) this.befund = { ...this.befund!, ...artErkennen(this.vorher, new Flaeche(eckenVon(f, f.bereichDreiecke())), this.loecher.length, this.kruemel.length) };
        k = this.rundungBehalten('kanten', k);
        yield { art: 'bild', vorschlag: 'kanten', a: k };
      }
    };
    if (!nf.kantenFehler && !this.eben) yield* kantenVersuchen.call(this);
    a = yield* haeppchen('Ich vergleiche …', 0.55, 0.6, this.zeigenSchritte('flach'));
    if (typeof a !== 'string' && this.aufnehmen('flach', nf.flach)) yield { art: 'bild', vorschlag: 'flach', a };
    // Bei der großen Delle heißt „eben“ nur, dass weit draußen eine Ebene passt: am Rand der Mulde kann trotzdem
    // eine Kante liegen. Hilft weder „Glatt“ noch „Flach“, führt „Kanten weiter“ die Flächen dort fort.
    if (!nf.kantenFehler && this.eben && this.rand?.gross && !this.alle.some((k) => !istDirekt(k.art) && this.hilft(k))) yield* kantenVersuchen.call(this);
    // Wie steil die Stelle ist, zählt am Original: eine Füllung um eine Kante herum steht oft schräger
    if (Math.max(lage.steil, lageGlatt.steil) >= STEIL_GENUG) yield* this.schichtenVersuchen(nf);
    if (direktVersuchen) {
      this.glattDirekt = true;
      a = this.zeigen('glatt');
      if (typeof a !== 'string' && this.aufnehmen('glatt', null)) yield { art: 'bild', vorschlag: 'glatt', a };
      else this.glattDirekt = false;
    }
    const sucht = this.heileStelleSinnvoll();
    yield { art: 'liste', a: this.ordnen() };
    // Hilft bei der großen Delle nichts, rechnet `rechnen` ohnehin noch einmal mit der engeren Stelle und
    // sucht dort die heile Stelle: hier wäre das nur doppelte Arbeit
    if (sucht && !this.gleichNochmal()) yield* this.heileStelleSuchen(nf);
  }

  /** Folgt nach diesem Durchgang noch einer (große Delle, und nichts hat geholfen)? */
  private gleichNochmal(): boolean {
    return !!this.rand?.gross && !this.richter && this.grossErlaubt && !this.alle.some((k) => !istDirekt(k.art) && this.hilft(k));
  }

  /**
   * Ist die Stelle eine Delle, wird nur aufgefüllt, bei einer Beule nur abgetragen: eine heile Rundung in
   * der Markierung (Hutkante am Pilz) bleibt so stehen. Trifft die Bezugsfläche genau, ist das nicht nötig,
   * und kleine Grate neben einer Delle gehen mit weg. Die Füllung `art` steht gerade im Netz.
   */
  private rundungBehalten(art: 'glatt' | 'kanten' | 'schichten', a: Aenderung): Aenderung {
    const { f, nf } = this;
    const fehler = this.befund?.art;
    const lage = nf?.[art];
    if (!nf || !lage || this.rand?.genau || nf.loecher.length !== 1 || (fehler !== 'delle' && fehler !== 'beule')) return a;
    const normalen = new Float64Array(lage.length);
    nf.punkte.forEach((v, i) => {
      const n = [0, 0, 0];
      for (const t of f.stern[v]) for (let k = 0; k < 3; k++) n[k] += f.fn[t * 3 + k] * f.fa[t];
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      for (let k = 0; k < 3; k++) normalen[i * 3 + k] = n[k] / l;
    });
    nf[art] = nurEineSeite(fehler === 'delle' ? 1 : -1, this.vorher.ecken, nf.loecher[0].f, lage, normalen, this.weite / 2);
    const b = f.fuellungZeigen(nf, art, 0);
    if (typeof b === 'string') return a;
    b.topologie = a.topologie;
    return b;
  }

  /** „Schicht für Schicht“: zuerst auf der neuen Füllung, sonst mit den Punkten der Stelle selbst */
  private *schichtenVersuchen(nf: NeuFuellung | null): Generator<Schritt, void> {
    if (!this.plan) return this.schichtenTipp();
    yield { art: 'stand', text: 'Ich lege Schicht für Schicht …', anteil: 0.6 };
    // Reicht die Stelle bis an die Platte, muss auch die Kante dort wandern: das geht nur mit den alten Punkten
    if (nf && !this.boden.length) {
      nf.schichten = aufSchichtenLegen(nf, this.plan, this.schichtWeit);
      if (nf.schichten) {
        let a = this.zeigen('schichten');
        if (typeof a !== 'string') a = this.rundungBehalten('schichten', a);
        if (typeof a !== 'string' && this.aufnehmen('schichten', nf.schichten)) {
          yield { art: 'bild', vorschlag: 'schichten', a };
          return;
        }
        nf.schichten = null;
      }
    }
    this.schichtenDirekt = true;
    for (;;) {
      const a = this.zeigen('schichten');
      if (typeof a !== 'string' && this.aufnehmen('schichten', null)) {
        yield { art: 'bild', vorschlag: 'schichten', a };
        return;
      }
      if (!this.boden.length || !this.schichten || this.plan.glaetten) break;
      if (this.plan.ab > -Infinity) this.plan.glaetten = true;
      else {
        // Klappt die Wand an der Platte um, ist die Unterkante dort wohl doch nicht scharf: ohne sie noch einmal
        this.original(true);
        const plan = schichtplanRechnen(this.f, this.stelle, this.schichten, this.tief + UNTERKANTE);
        if (!plan) break;
        this.plan = plan;
      }
    }
    this.schichtenTipp();
  }

  /** Steile Stelle, aber nur „Glätten“ geht: dann hilft das Werkzeug zum Ziehen von Hand */
  private schichtenTipp() {
    if (SCHICHTEN_VON_HAND && this.alle.every((k) => k.art === 'glaetten')) this.tipp = 'Für diese Stelle hilft auch: Werkstatt → Schichten → Reparieren.';
  }

  /** So weit (mm) darf ein Punkt bei „Schicht für Schicht“ wandern */
  private get schichtWeit(): number {
    return Math.max(1, this.weite * 0.35);
  }

  /** Rundum eine einzige ebene Fläche? Dann ist „Flach“ genau richtig. */
  private get eben(): boolean {
    if (this.rand?.eben != null) return this.rand.eben;
    return !!this.nf && this.nf.kantenArt === 'ebenen' && this.nf.flaechen === 1 && !this.nf.kantenFehler;
  }

  /** Löcher, Krümel und Zacken in der Stelle suchen, ganze Krümel und kleine Löcher dazunehmen */
  private stelleVorbereiten(gemalt: number[]) {
    const { f } = this;
    this.lose = this.anlass?.art === 'kruemel' || this.anlass?.art === 'schwebt';
    this.kruemel = this.lose ? [gemalt] : kruemelBei(f, gemalt);
    const lose = new Set<number>();
    for (const k of this.kruemel) for (const d of k) lose.add(d);
    const fest = gemalt.filter((d) => !lose.has(d));
    const punkte = new Set<number>();
    for (const d of fest) for (const v of f.ecken(d)) punkte.add(v);
    this.weite = weiteVon(f, punkte.size ? punkte : f.ecken(gemalt[0]));
    // Ein Loch gehört zur Stelle, wenn es nicht größer ist als sie (sonst ist es z. B. ein offener Boden)
    this.loecher = fest.length ? lochRaender(f, fest).filter((l) => weiteVon(f, l) <= 1.2 * this.weite) : [];
    const menge = new Set(gemalt);
    for (const d of lose) menge.add(d);
    for (const l of this.loecher) for (const d of f.sterne(l)) menge.add(d);
    this.stelle = [...menge].sort((x, y) => x - y);
    this.bodenAbziehen();
    if (!this.lose && this.anlass?.art !== 'duenn') {
      const unterseite = this.unterseite();
      this.rand = bisZumHeilenRand(f, this.stelle, unterseite, this.grossErlaubt);
      // Über eine scharfe Kante hinweg hat jede Seite schon ihre eigene heile Fläche: dann bleibt es dabei
      if (!this.rand.genau && (this.rand.bezug || this.rand.eben === null) && !this.boden.length) this.enger(unterseite, lose);
      this.stelle = this.rand.stelle;
      for (const d of this.stelle) if (!lose.has(d)) for (const v of f.ecken(d)) punkte.add(v);
      this.weite = weiteVon(f, punkte);
    }
    this.zacken = f.zackenFinden(undefined, [...punkte]);
    this.vorher = vorherMerken(f, this.stelle, this.zacken, lose);
    this.markieren();
  }

  /**
   * Ist viel heile Fläche mit angemalt, zählt nur die Fehlerstelle darin: die heile Fläche ringsum (Hutkante am
   * Pilz) bleibt dann unberührt. Lose Krümel und Lochränder bleiben dabei.
   */
  private enger(unterseite: (d: number) => boolean, lose: ReadonlySet<number>) {
    const { f } = this;
    const kern = fehlerstelleSuchen(f, this.stelle.filter((d) => !lose.has(d)), unterseite);
    if (!kern) return;
    const menge = new Set(kern.stelle);
    for (const d of lose) menge.add(d);
    for (const l of this.loecher) for (const d of f.sterne(l)) menge.add(d);
    // Kleine heile Inseln mitten in der Fehlerstelle gehören dazu
    this.stelle = [...menge];
    this.markieren();
    f.maskeLueckenSchliessen();
    this.rand = { ...kern, stelle: f.bereichDreiecke() };
  }

  /**
   * An der unteren Kante malt man leicht die Unterseite auf der Platte mit an. Sie ist eben und heil:
   * ohne sie bleibt die Kante zur Platte stehen und nur die Seite wird repariert.
   */
  private bodenAbziehen() {
    const { f } = this;
    this.boden = [];
    const aufPlatte = this.unterseite();
    const boden = this.stelle.filter(aufPlatte);
    if (!boden.length) return;
    const rest = this.stelle.filter((d) => !aufPlatte(d));
    if (!rest.length || lageVon(f, rest).steil < STEIL_GENUG) return;
    this.stelle = rest;
    this.boden = boden;
  }

  /** Dreiecke, mit denen das Teil auf der Platte steht (merkt sich auch den tiefsten Punkt) */
  private unterseite(): (d: number) => boolean {
    const { f } = this;
    let tief = Infinity;
    for (let v = 0; v < f.nP; v++) if (f.stern[v].length && f.pos[v * 3 + 2] < tief) tief = f.pos[v * 3 + 2];
    this.tief = tief;
    return (d) => f.fn[d * 3 + 2] < -0.9 && f.ecken(d).every((v) => f.pos[v * 3 + 2] <= tief + BODEN);
  }

  private markieren() {
    this.f.topologieMerken();
    this.f.maske.fill(0, 0, this.f.nD);
    for (const d of this.stelle) this.f.maske[d] = 1;
  }

  // ------------------------------------------------------------ Einen Vorschlag ins Netz bringen

  /** Vorschlag zeigen. Fehlertext, wenn er hier nicht geht (dann steht das Original oder „Rund weiter“ im Netz). */
  zeigen(art: VorschlagArt): Aenderung | string {
    return auslaufen(this.zeigenSchritte(art));
  }

  private *zeigenSchritte(art: VorschlagArt): Rechnung<Aenderung | string> {
    const { f } = this;
    if (istDirekt(art)) {
      this.original();
      const a = art === 'glaetten' ? this.glaetten() : art === 'dicker' ? this.dicker() : art === 'wegnehmen' ? this.wegnehmen() : yield* this.ausbessern();
      if (typeof a === 'string') this.original(true);
      else this.gezeigt = art;
      return a;
    }
    if (art === 'schichten' && this.schichtenDirekt) {
      this.original();
      const a = this.plan && aufSchichtenSchieben(f, this.stelle, this.boden, this.plan, this.schichtWeit);
      if (!a) return 'Die Schichten passen hier nicht zusammen.';
      this.gezeigt = art;
      return a;
    }
    if (art === 'glatt' && this.glattDirekt) {
      this.original();
      this.gezeigt = art;
      return aufBezugSchieben(f, this.stelle, this.rand!.bezug!);
    }
    let umgebaut: Aenderung | null = null;
    if (!this.gefuellt) {
      this.original();
      const nf = yield* f.bereichNeuFuellenSchritte(this.rand?.normale);
      if (typeof nf === 'string') {
        this.original(true);
        return nf;
      }
      const { bezug } = this.rand ?? {};
      if (bezug) {
        let ab = 0;
        for (const l of nf.loecher) {
          const bis = ab + l.f.nI * 3;
          nf.glatt.set(aufBezugLegen(bezug, l.f, l.rand, nf.glatt.slice(ab, bis)), ab);
          ab = bis;
        }
      }
      // Reicht die Stelle bis an die Unterseite, führen die Füllungen die Rundung dort sonst ein Stück zu weit
      // und schneiden durch die Unterseite: nicht tiefer als die Stelle vorher war (`tief` stammt vom Original)
      let unten = Infinity;
      const e = this.vorher.ecken;
      for (let i = 2; i < e.length; i += 3) unten = Math.min(unten, e[i]);
      if (unten < this.tief + UNTEN_NAH)
        for (const lage of [nf.glatt, nf.flach, nf.kanten]) for (let i = 2; i < lage.length; i += 3) if (lage[i] < unten) lage[i] = unten;
      // Nach „Glätten“ oder „Ausbessern“ noch einmal dieselbe Füllung: was schon gerechnet ist, gilt weiter
      if (this.nf && this.nf.glatt.length === nf.glatt.length) {
        nf.schichten = this.nf.schichten;
        nf.gegenstueck = this.nf.gegenstueck;
        nf.gegenstueckInfo = this.nf.gegenstueckInfo;
      }
      this.nf = nf;
      this.gefuellt = true;
      umgebaut = nf.a;
    }
    const a = f.fuellungZeigen(this.nf!, art, 0);
    if (typeof a === 'string') return a;
    if (umgebaut) a.topologie = true;
    this.gezeigt = art;
    return a;
  }

  /** Original zurückholen (mit der vorbereiteten Markierung) */
  private original(immer = false) {
    if (!immer && this.gezeigt === null && !this.gefuellt) return;
    const { f } = this;
    f.zugAbbrechen();
    // Die Anzeige muss neu verbinden: Punkte und Dreiecke sind wieder andere
    f.puffer++;
    f.zugBeginnen();
    this.markieren();
    this.gezeigt = null;
    this.gefuellt = false;
  }

  private dicker(): Aenderung {
    // Nicht unter die Druckplatte (z = 0)
    return this.f.dickerMachen(this.stelle, Math.max(0.05, (WAND_GUT - (this.anlass?.mass ?? 0.5)) / 2), 0);
  }

  /** Frei abstehenden Fetzen bis an den Körper zurückschieben */
  private wegnehmen(): Aenderung | string {
    if (!this.fetzen) return 'Hier steht nichts ab, das sich wegnehmen lässt.';
    const { f } = this;
    const { ziele } = this.fetzen;
    // Danach darf sich nichts Neues kreuzen. Dreiecke, die nur noch ein Strich sind, zählen dabei nicht.
    const stern = [...f.sterne([...ziele.keys()])];
    const echte = (liste: readonly number[]) =>
      dreieckeVon(
        f,
        liste.filter((d) => {
          const [a, b, c] = f.ecken(d).map((v) => [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]]);
          const lang = Math.max(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), Math.hypot(b[0] - c[0], b[1] - c[1], b[2] - c[2]), Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]));
          return lang > 0 && (2 * f.fa[d]) / lang > STRICH;
        }),
      );
    const gekreuzt = () => kreuzungen(echte(stern), echte(umgebungVon(f, stern)));
    const vorher = gekreuzt();
    for (const [v, p] of ziele) for (let k = 0; k < 3; k++) f.pos[v * 3 + k] = p[k];
    const a: Aenderung = { dreiecke: f.sterne([...ziele.keys()]), topologie: false };
    f.abschliessenVonAussen(a);
    return gekreuzt() > vorher ? 'Der Fetzen lässt sich hier nicht sauber wegnehmen.' : a;
  }

  /** Nur Unruhe herausnehmen, die Form bleibt: je feiner die Dreiecke, desto mehr Durchgänge */
  private glaetten(): Aenderung {
    const runden = Math.max(12, Math.min(60, Math.round(6 * (0.6 / Math.max(0.05, this.vorher.kante)) ** 2)));
    return this.f.bereichGlaetten(0.5, runden);
  }

  /** Zacken einebnen, lose Krümel weg, Löcher schließen; der Rest der Stelle bleibt, wie er ist */
  private *ausbessern(): Rechnung<Aenderung | string> {
    const { f } = this;
    let a: Aenderung = { dreiecke: new Set(), topologie: false };
    if (this.zacken.length) a = f.zackenGlaetten(this.zacken);
    const lose = this.kruemel.flat();
    if (this.loecher.length) {
      // Nur ein schmaler Streifen um jedes Loch wird neu gefüllt, das Loch schließt sich dabei
      f.maske.fill(0, 0, f.nD);
      for (const l of this.loecher) for (const d of f.sterne(l)) f.maske[d] = 1;
      for (const d of lose) f.maske[d] = 1;
      const nf = yield* f.bereichNeuFuellenSchritte();
      if (typeof nf === 'string') return nf;
      f.fuellungZeigen(nf, 'glatt', 0);
      return nf.a;
    }
    if (lose.length) f.netzUmbauen(new Set(lose), [], a);
    return a;
  }

  // ------------------------------------------------------------ Bewerten

  /** Gezeigten Vorschlag prüfen und in die Liste nehmen. false = taugt nicht (fällt still weg) */
  private aufnehmen(art: VorschlagArt, lage: Float64Array | null): boolean {
    const { f } = this;
    const dreiecke = f.bereichDreiecke();
    // Beim Entfernen loser Krümel bleibt keine Markierung übrig: nichts zu prüfen
    if (!dreiecke.length) {
      this.eintragen(art, lage, { knick: 0, aenderung: 0 });
      return true;
    }
    this.originalFlaeche ??= this.vorher.ecken.length ? new Flaeche(this.vorher.ecken) : null;
    const g = gueteVon(f, dreiecke, this.originalFlaeche);
    if (!istDirekt(art)) {
      if (g.falten > 0.01) return false;
      // Nichts darf unter die Druckplatte wachsen
      if (this.boden.length && dreiecke.some((d) => f.ecken(d).some((v) => f.pos[v * 3 + 2] < this.tief - 0.1))) return false;
      let stelle = dreieckeVon(f, dreiecke);
      const umgebung = dreieckeVon(f, umgebungVon(f, dreiecke));
      let treffer = new Set<number>();
      let zahl = kreuzungen(stelle, umgebung, 200, treffer);
      // Wenige Kreuzungen (Füllung knickt in einer Innenecke um): dort glätten und noch einmal prüfen
      for (let runde = 0; runde < ENTKNOTEN_RUNDEN && zahl > this.originalKreuzungen(umgebung) && zahl <= ENTKNOTEN_BIS && lage; runde++) {
        if (!this.entknoten(art, lage, dreiecke, treffer)) break;
        stelle = dreieckeVon(f, dreiecke);
        treffer = new Set();
        zahl = kreuzungen(stelle, umgebung, 200, treffer);
      }
      // War das Original dort schon verschlungen (z. B. ineinandergesteckte Teile), zählt nur, was dazukommt
      if (zahl > 0 && zahl > this.originalKreuzungen(umgebung)) return false;
      if (this.schadetHeilem(stelle.ecken)) return false;
      if (art === 'schichten' && this.verknittert(stelle)) return false;
    }
    this.eintragen(art, lage, g);
    return true;
  }

  /**
   * Die Punkte der Füllung um die sich kreuzenden Dreiecke (`treffer`, Nummern in `dreiecke`) ein paar Runden
   * zur Mitte ihrer Nachbarn ziehen. Ändert `lage` (die Füllung `art`) und das Netz. false: nichts zu tun.
   */
  private entknoten(art: VorschlagArt, lage: Float64Array, dreiecke: readonly number[], treffer: ReadonlySet<number>): boolean {
    const { f, nf } = this;
    if (!nf || (art !== 'glatt' && art !== 'kanten' && art !== 'flach')) return false;
    const nr = new Map<number, number>();
    nf.punkte.forEach((v, i) => nr.set(v, i));
    // Die Punkte der Treffer und zwei Ringe drumherum, soweit sie zur Füllung gehören
    let ring = new Set<number>();
    for (const s of treffer) for (const v of f.ecken(dreiecke[s])) ring.add(v);
    const punkte = new Set(ring);
    for (let r = 0; r < 2; r++) {
      const neu = new Set<number>();
      for (const v of ring) for (const t of f.stern[v]) for (const w of f.ecken(t)) if (!punkte.has(w)) neu.add(w);
      for (const w of neu) punkte.add(w);
      ring = neu;
    }
    const beweglich = [...punkte].filter((v) => nr.has(v));
    if (!beweglich.length) return false;
    const P = (v: number, k: number) => (nr.has(v) ? lage[nr.get(v)! * 3 + k] : f.pos[v * 3 + k]);
    for (let runde = 0; runde < 4; runde++) {
      const neu = beweglich.map((v) => {
        const m = [0, 0, 0];
        let n = 0;
        for (const t of f.stern[v])
          for (const w of f.ecken(t)) {
            if (w === v) continue;
            for (let k = 0; k < 3; k++) m[k] += P(w, k);
            n++;
          }
        return m.map((x) => x / n);
      });
      beweglich.forEach((v, i) => {
        for (let k = 0; k < 3; k++) lage[nr.get(v)! * 3 + k] = neu[i][k];
      });
    }
    nf[art] = lage;
    return typeof f.fuellungZeigen(nf, art, 0) !== 'string';
  }

  /** Trägt der Vorschlag (seine Dreiecke `ecken`) dort etwas ab oder auf, wo die alte Fläche heil war? */
  private schadetHeilem(ecken: Float64Array): boolean {
    const { rand, vorher } = this;
    if (!rand || this.loecher.length) return false;
    // Weder heile Fläche noch Fehlerstelle erkannt, und die Stelle geht um eine Rundung: dann gilt alles als heil
    const blind = this.blind;
    if (!this.heile) {
      this.heile = [];
      const { ecken: e, nummern } = vorher;
      const n = new Map<number, [number, number, number]>();
      for (let t = 0; t < nummern.length / 3; t++) {
        const o = t * 9;
        const [u, v] = [3, 6].map((q) => [0, 1, 2].map((k) => e[o + q + k] - e[o + k]));
        const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        for (let k = 0; k < 3; k++) {
          const s = n.get(nummern[t * 3 + k]) ?? [0, 0, 0];
          for (let j = 0; j < 3; j++) s[j] += x[j];
          n.set(nummern[t * 3 + k], s);
        }
      }
      // Reihenfolge der Punkte wie in `vorherMerken`: beim ersten Auftreten
      let i = 0;
      for (const [, s] of n) {
        const l = Math.hypot(s[0], s[1], s[2]) || 1;
        const p: [number, number, number] = [vorher.punkte[i * 3], vorher.punkte[i * 3 + 1], vorher.punkte[i * 3 + 2]];
        if (!vorher.zacken[i] && (blind || rand.warHeil(p, [s[0] / l, s[1] / l, s[2] / l]))) this.heile.push({ p, a: vorher.flaeche[i] });
        i++;
      }
    }
    if (!this.heile.length) return false;
    const neu = new Flaeche(ecken);
    let schlecht = 0;
    for (const { p, a } of this.heile) if (Math.abs(neu.abstand(p)) > HEIL_BLEIBT) schlecht += a;
    return schlecht > HEIL_ANTEIL * vorher.gesamt;
  }

  /**
   * „Schicht für Schicht“ kann Falten werfen oder sich vorwölben, wenn die Umrisse darüber und darunter
   * anders aussehen als die der Stelle (z. B. an der Kreuzung eines X). Dann lieber gar nicht anbieten.
   */
  private verknittert(neu: Dreiecke): boolean {
    const bezug = this.rand?.bezug;
    if (bezug) for (let i = 0; i < neu.ecken.length; i += 3) if (bezug.abstand([neu.ecken[i], neu.ecken[i + 1], neu.ecken[i + 2]]) > VORSTEHEN) return true;
    // Reicht die Stelle bis an die Platte, gehören lange Kanten dort zur Form
    return !this.boden.length && knickLaenge(neu) > knickLaenge(this.vorher) + this.weite;
  }

  /** Stark gerundete Stelle, bei der sich nicht sagen lässt, was heil ist */
  private get blind(): boolean {
    const { ecken: e, gesamt } = this.vorher;
    if (!this.rand || this.rand.vergleich || this.boden.length) return false;
    const n = [0, 0, 0];
    for (let o = 0; o < e.length; o += 9) {
      const [u, v] = [3, 6].map((q) => [0, 1, 2].map((k) => e[o + q + k] - e[o + k]));
      n[0] += (u[1] * v[2] - u[2] * v[1]) / 2;
      n[1] += (u[2] * v[0] - u[0] * v[2]) / 2;
      n[2] += (u[0] * v[1] - u[1] * v[0]) / 2;
    }
    return Math.hypot(n[0], n[1], n[2]) < STARK_RUND * gesamt;
  }

  /** So weit (mm) steht die Stelle im Netz noch von der heilen Fläche ab (ohne die äußersten 2 %) */
  private restImNetz(dreiecke: readonly number[]): number | null {
    const bezug = this.richter ?? this.rand?.bezug;
    if (!bezug) return null;
    const { f } = this;
    const mass = dreiecke
      .map((d) => {
        const m: [number, number, number] = [0, 0, 0];
        for (const v of f.ecken(d)) for (let k = 0; k < 3; k++) m[k] += f.pos[v * 3 + k] / 3;
        return { s: Math.abs(bezug.abstand(m)), a: f.fa[d] };
      })
      .sort((a, b) => b.s - a.s);
    let uebrig = 0.02 * mass.reduce((s, x) => s + x.a, 0);
    for (const { s, a } of mass) if ((uebrig -= a) <= 0) return s;
    return 0;
  }

  /**
   * Große Delle an einer Kante: die eine Bezugsfläche kennt dort nur eine Seite und misst die Füllung, die
   * Kante und Seite weiterführt, schlechter, als sie ist. Haben die heilen Flächen ringsum mehrere Ebenen
   * ergeben, die sauber passen, ist „Kanten weiter“ der bessere Maßstab: Rest je Vorschlag = wie weit seine
   * Punkte davon abliegen (ohne die äußersten 2 %). null = gilt hier nicht.
   */
  private restAnDerKante(): Map<object, number> | null {
    const { nf } = this;
    if (!this.rand?.gross || !nf || nf.kantenFehler || nf.kantenArt !== 'ebenen' || nf.flaechen < 2) return null;
    const kante = this.alle.find((k) => k.art === 'kanten');
    // Liegt „Kanten weiter“ auch nach der Bezugsfläche gut, kennt sie die Kante schon: dann bleibt sie der Maßstab
    if (!kante?.lage || kante.rest === null || kante.rest <= KANTE_UNBEKANNT) return null;
    // Die heile Seite gespiegelt bringt die Kante selbst mit: dann entscheidet weiter die Bezugsfläche
    if (this.alle.some((k) => k.art === 'gegenstueck')) return null;
    const ziel = kante.lage;
    const aus = new Map<object, number>();
    for (const k of this.alle) {
      if (!k.lage || k.lage.length !== ziel.length) continue;
      const d: number[] = [];
      for (let i = 0; i < ziel.length; i += 3) d.push(Math.hypot(k.lage[i] - ziel[i], k.lage[i + 1] - ziel[i + 1], k.lage[i + 2] - ziel[i + 2]));
      d.sort((a, b) => b - a);
      aus.set(k, d[Math.floor(0.02 * d.length)] ?? 0);
    }
    return aus;
  }

  /** Behebt der Vorschlag den erkannten Fehler zum größten Teil? */
  private hilft(k: { art: VorschlagArt; rest: number | null }): boolean {
    const b = this.befund;
    if (!b || !(b.art === 'delle' || b.art === 'beule' || b.art === 'stachel' || b.art === 'uneben')) return true;
    if (k.rest !== null && (this.richter ?? this.rand?.bezug)) return k.rest <= Math.max(REST_KLEIN, REST_ANTEIL * b.hoehe);
    // Nichts zum Vergleichen: „Glätten“ ändert die Form nicht, gegen eine Delle oder Beule ist das keine Empfehlung
    return k.art !== 'glaetten' || (b.art === 'uneben' && b.hoehe > 0 && b.hoehe <= GLAETTEN_BIS);
  }

  private originalKreuzungen(umgebung: Dreiecke): number {
    if (this.kreuzungenVorher === null) {
      this.umgebungVorher ??= umgebung;
      this.kreuzungenVorher = kreuzungen(
        // andere Nummern als im gefüllten Netz: Nachbarn am Rand werden dann mitgezählt, berühren sich aber nur
        { nummern: this.vorher.nummern.map((v) => -1 - v), ecken: this.vorher.ecken },
        this.umgebungVorher,
      );
    }
    return this.kreuzungenVorher;
  }

  private eintragen(art: VorschlagArt, lage: Float64Array | null, g: { knick: number; aenderung: number }) {
    // Glatter Übergang am Rand zählt viel, wenig Änderung etwas
    const wert = -0.4 * Math.min(1, g.knick / 45) - Math.min(0.2, (1.5 * g.aenderung) / Math.max(1, this.weite));
    this.alle.push({ art, titel: TITEL[art], grund: '', wert, lage, aenderung: g.aenderung, rest: this.restImNetz(this.f.bereichDreiecke()) });
  }

  /** Grundrang je Art des Fehlers und Umgebung */
  private rang(art: VorschlagArt): number {
    const fehler: Fehlerart = this.befund?.art ?? 'uneben';
    const kanten = !!this.nf && !this.nf.kantenFehler && !this.eben;
    switch (art) {
      case 'glatt':
        // An der Kante zur Platte läuft die Füllung mit der Unterseite weiter und beult sich dort aus
        if (this.boden.length) return 0.4;
        return this.eben ? 0.7 : kanten ? 0.55 : 0.75;
      case 'flach':
        return this.eben ? 0.95 : 0.3;
      case 'kanten':
        return 0.95;
      case 'gegenstueck': {
        const g = this.nf?.gegenstueckInfo;
        return g && g.fehler < 0.1 ? 0.65 : 0.5;
      }
      case 'schichten':
        return fehler === 'beule' || fehler === 'delle' || fehler === 'uneben' ? 0.65 : 0.5;
      case 'ausbessern':
        return fehler === 'zacken' || fehler === 'loch' || fehler === 'kruemel' ? 1.2 : 0.5;
      case 'dicker':
        return 1;
      case 'wegnehmen':
        // Ein schmaler oder hauchdünner Fetzen soll weg, eine breite dünne Wand gehört eher zum Modell
        return this.fetzen && (this.fetzen.breite <= FETZEN_BREIT || this.anlass!.mass <= FETZEN_DUENN) ? 2 : 0.5;
      case 'glaetten':
        return fehler === 'rau' ? 1.1 : fehler === 'heil' ? 1 : 0.25;
    }
  }

  private grund(art: VorschlagArt): string {
    switch (art) {
      case 'glatt':
        return 'Führt die Rundung von ringsum weiter.';
      case 'flach':
        return this.eben ? 'Wird so eben wie die Fläche drumherum.' : 'Spannt sich straff über die Stelle.';
      case 'kanten':
        return 'Führt die Kanten von nebenan weiter.';
      case 'gegenstueck':
        return 'Sieht aus wie die gleiche Stelle gegenüber.';
      case 'schichten':
        return 'Jede Schicht liegt zwischen den heilen darunter und darüber.';
      case 'glaetten':
        return 'Macht es nur glatter, die Form bleibt.';
      case 'dicker':
        return 'Macht die Wand knapp 1 mm dick, dann bricht sie nicht so leicht.';
      case 'wegnehmen':
        return 'Nimmt den dünnen Fetzen weg, der hier absteht.';
      case 'ausbessern': {
        if (this.lose) return this.anlass?.art === 'schwebt' ? 'Nimmt das lose Stück weg.' : 'Nimmt den losen Krümel weg.';
        const was = [
          ...(this.zacken.length ? [this.zacken.length === 1 ? 'den Zacken' : 'die Zacken'] : []),
          ...(this.kruemel.length ? [this.kruemel.length === 1 ? 'den losen Krümel' : 'die losen Krümel'] : []),
        ];
        const loch = this.loecher.length === 1 ? 'das Loch' : 'die Löcher';
        if (!was.length) return `Macht nur ${loch} zu, der Rest bleibt.`;
        return this.loecher.length ? `Nimmt ${was.join(' und ')} weg und macht ${loch} zu.` : `Nimmt nur ${was.join(' und ')} weg, der Rest bleibt.`;
      }
    }
  }

  /** Hilft der Vorschlag hier überhaupt? Sonst steht er nur da, wenn es gar nichts anderes gibt. */
  private passt(art: VorschlagArt): boolean {
    if (art === 'flach') return this.eben;
    const b = this.befund;
    if (art === 'glaetten') return !b || !(b.art === 'beule' || b.art === 'delle' || b.art === 'stachel') || b.hoehe <= GLAETTEN_BIS;
    return true;
  }

  /**
   * Sortieren, Gleiches weglassen, die besten vier behalten und den besten zeigen. `behalten`: dieser
   * Vorschlag bleibt im Netz und in der Liste (schon angeklickt).
   */
  private ordnen(behalten: VorschlagArt | null = null): Aenderung | null {
    const passend = this.alle.filter((k) => k.art === behalten || this.passt(k.art));
    const genauGemessen = !!this.richter || !!this.rand?.gross;
    const anKante = this.restAnDerKante();
    const reihe = (passend.length ? passend : this.alle)
      .map((k) => ({ ...k, rest: anKante?.get(k) ?? k.rest, wert: k.wert + this.rang(k.art), grund: this.grund(k.art) }))
      // Was den Fehler kaum behebt, kommt hinter alles, was hilft
      // Bei der großen Delle passt die Fläche ringsum genau: dann zählt zuerst, was am wenigsten Rest lässt
      .sort((a, b) => Number(this.hilft(b)) - Number(this.hilft(a)) || (genauGemessen && a.rest !== null && b.rest !== null && Math.abs(a.rest - b.rest) > REST_UNTERSCHIED ? a.rest - b.rest : 0) || b.wert - a.wert);
    const liste: typeof reihe = [];
    for (const k of reihe) {
      // Glätten, das nichts ändert, ist kein Vorschlag
      if (k.art === 'glaetten' && k.aenderung < 1e-4) continue;
      const zwilling = liste.findIndex((l) => l.lage && k.lage && gleich(l.lage, k.lage));
      if (zwilling < 0) liste.push(k);
      else if (k.art === behalten) liste[zwilling] = k;
    }
    // Was deutlich schlechter passt, nur zeigen, wenn es sonst keine Auswahl gibt
    let aus = liste.filter((k, i) => i < 2 || k.wert > 0).slice(0, MAX_VORSCHLAEGE);
    if (behalten && !aus.some((k) => k.art === behalten)) {
      const k = liste.find((l) => l.art === behalten);
      if (k) aus = [...aus.slice(0, MAX_VORSCHLAEGE - 1), k];
    }
    this.kandidaten = aus.map(({ art, titel, grund, wert }) => ({ art, titel, grund, wert }));
    // Nur „Glätten“ übrig und keine Ahnung, was heil ist: enger angemalt klappt es meistens
    if (this.blind && !this.loecher.length && this.alle.every((k) => k.art === 'glaetten')) this.tipp = 'Hier ist viel Rundung mit angemalt. Verwirf es und mal nur die kaputte Stelle an, dann finde ich mehr.';
    const ziel = behalten ?? this.empfohlen;
    if (!ziel || ziel === this.gezeigt) return null;
    const a = this.zeigen(ziel);
    return typeof a === 'string' ? null : a;
  }

  // ------------------------------------------------------------ Heile Stelle gegenüber

  /** Bei Zacken, Krümeln und rauen Stellen hilft das Abschauen nicht weiter, da zählt die Form selbst */
  private heileStelleSinnvoll(): boolean {
    const a = this.befund!.art;
    return a !== 'zacken' && a !== 'kruemel' && a !== 'rau' && a !== 'heil';
  }

  private *heileStelleSuchen(nf: NeuFuellung): Generator<Schritt, void> {
    const { f } = this;
    const ziele = heileKandidaten(f);
    const t0 = Date.now();
    let beste: { q: [number, number, number]; fehler: number } | null = null;
    let zuletzt: [number, number, number] | null = null;
    for (let i = 0; i < ziele.length; i++) {
      if (Date.now() - t0 > SUCHZEIT) break;
      const text = `Ich suche eine heile Stelle zum Abschauen (${i + 1} von ${ziele.length}) …`;
      const suche = f.gegenstueckRechnenSchritte(nf, ziele[i], true);
      let geht: string | null = null;
      for (let j = 0; ; j++) {
        yield { art: 'stand', text, anteil: 0.7 + (0.25 * (i + j / (j + 8))) / ziele.length };
        // Inzwischen „Glätten“ oder „Ausbessern“ angeklickt: dann steht das Original im Netz, Suche zu Ende
        if (!this.gefuellt || this.nf !== nf) return;
        const s = suche.next();
        if (!s.done) continue;
        geht = s.value;
        break;
      }
      zuletzt = ziele[i];
      if (geht) continue;
      const fehler = nf.gegenstueckInfo?.fehler ?? Infinity;
      if (!beste || fehler < beste.fehler) beste = { q: ziele[i], fehler };
      if (beste.fehler < 0.1) break;
    }
    if (!beste || beste.fehler > 0.6) {
      nf.gegenstueck = null;
      nf.gegenstueckInfo = null;
      return;
    }
    if (zuletzt !== beste.q && f.gegenstueckRechnen(nf, beste.q, true)) return;
    const vorher = this.gezeigt;
    const angeklickt = vorher !== this.empfohlen;
    const a = this.zeigen('gegenstueck');
    if (typeof a === 'string') return;
    if (this.aufnehmen('gegenstueck', nf.gegenstueck)) yield { art: 'bild', vorschlag: 'gegenstueck', a };
    yield { art: 'liste', a: this.ordnen(angeklickt ? vorher : null) };
  }
}

/** Eine Rechnung in Häppchen: dazwischen bekommt die Oberfläche Zeit, der Balken rückt von `von` gegen `bis` */
function* haeppchen<T>(text: string, von: number, bis: number, g: Rechnung<T>): Generator<Schritt, T> {
  for (let i = 0; ; i++) {
    yield { art: 'stand', text, anteil: von + ((bis - von) * i) / (i + 10) };
    const s = g.next();
    if (s.done) return s.value;
  }
}

/** Zwei Füllungen, denen man keinen Unterschied ansieht */
function gleich(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 0.01) return false;
  return true;
}

/**
 * Stellen, von denen „Wie die heile Seite“ übertragen werden könnte: die angemalte Stelle
 * gespiegelt (links/rechts, vorne/hinten) und halb um die Hochachse gedreht. Jeweils der
 * nächste Punkt auf dem Teil, der nicht im Bereich liegt und weit genug weg ist.
 */
export function heileKandidaten(f: Formung): [number, number, number][] {
  const { min, max } = f.grenzen();
  const m = [0, 1, 2].map((k) => (min[k] + max[k]) / 2);
  // Mitte und Größe der Stelle
  const c = [0, 0, 0];
  const bereich = f.bereichDreiecke();
  if (!bereich.length) return [];
  for (const d of bereich) for (const v of f.ecken(d)) for (let k = 0; k < 3; k++) c[k] += f.pos[v * 3 + k] / (bereich.length * 3);
  let radius = 0;
  for (const d of bereich) {
    const i = f.idx[d * 3];
    radius = Math.max(radius, Math.hypot(f.pos[i * 3] - c[0], f.pos[i * 3 + 1] - c[1], f.pos[i * 3 + 2] - c[2]));
  }
  const ziele: [number, number, number][] = [
    [2 * m[0] - c[0], c[1], c[2]],
    [c[0], 2 * m[1] - c[1], c[2]],
    [2 * m[0] - c[0], 2 * m[1] - c[1], c[2]],
  ];
  const amBereich = new Uint8Array(f.nP);
  for (const d of bereich) for (const v of f.ecken(d)) amBereich[v] = 1;
  const aus: [number, number, number][] = [];
  for (const z of ziele) {
    let beste = -1;
    let abstand = Infinity;
    for (let v = 0; v < f.nP; v++) {
      if (amBereich[v] || f.stern[v].length === 0) continue;
      const q = (f.pos[v * 3] - z[0]) ** 2 + (f.pos[v * 3 + 1] - z[1]) ** 2 + (f.pos[v * 3 + 2] - z[2]) ** 2;
      if (q < abstand) {
        abstand = q;
        beste = v;
      }
    }
    if (beste < 0) continue;
    const p: [number, number, number] = [f.pos[beste * 3], f.pos[beste * 3 + 1], f.pos[beste * 3 + 2]];
    if (Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) < radius * 1.5) continue;
    if (aus.some((a) => Math.hypot(a[0] - p[0], a[1] - p[1], a[2] - p[2]) < radius)) continue;
    aus.push(p);
  }
  return aus;
}
