// Malwerkzeuge: Pinsel (Kreis, Kugel, Dreieck), Ring-Pinsel, Fülleimer, Pipette,
// dazu Teilen (Klick auf eine Farbfläche) und Schneiden (waagerecht per Klick, mit
// Umschalt+Ziehen entlang einer Linie oder an der Engstelle; erst als Entwurf).
//
// Maus beim Malen: links auf dem Modell malt, links daneben oder mit der mittleren Taste dreht,
// rechts verschiebt, Mausrad zoomt. Strg+Mausrad ändert die Pinselgröße (Umschalt dazu: feiner),
// beim Ring die Zahl der Schichten, beim Füllen den Kantenwinkel.
// Umschalt+Linksklick radiert (zurück auf das Filament des Teils). Alt+Mausrad: Schnittansicht.
// Das Werkzeug „Formen“ steckt in formwerkzeug.ts; hier kommen nur die Mausereignisse an.

import * as THREE from 'three';
import type { Ansicht, Bildpunkt, Griff, Netzeintrag, Treffer, Zeigerart } from './ansicht.ts';
import { AUSSEN, INNEN, RAND, blatt, blattBei, langeSeiten, malen, malenNurFarbe, type Ecke, type Pinsel } from './baum.ts';
import type { Betroffen, TeilBemalung, Verlauf } from './bemalung.ts';
import { SCHNITT_FARBE, type Schnittvorschlag } from './entwurf.ts';
import { schnittStart } from './schnittstart.ts';
import { bereichFaerben, Fueller, imBereich, type Bereich } from './fuellen.ts';
import { Formwerkzeug } from './formwerkzeug.ts';
import { Bereichwerkzeug } from './bereichwerkzeug.ts';
import { Biegewerkzeug } from './biegewerkzeug.ts';
import { Koerperwerkzeug } from './koerperwerkzeug.ts';
import { Freischnittwerkzeug } from './freischnittwerkzeug.ts';
import { formPinsel, schraegForm, streifenForm, type Form } from './ringformen.ts';
import { einrasten as randEinrasten, randLinie, randNachziehen, type Randpunkt } from './randgerade.ts';

export type Fuellweite = 'kante' | 'farbe' | 'teil';
export type Werkzeug = 'ansicht' | 'pinsel' | 'ring' | 'fuellen' | 'pipette' | 'teilen' | 'schneiden' | 'formen' | 'bereich' | 'koerper' | 'biegen' | 'randgerade';
export type Pinselform = 'kreis' | 'quadrat' | 'kugel' | 'dreieck';
/** Schneiden: gerade (waagerecht oder Linie), an der Engstelle, frei mit Punkten oder mit einem Körper als Form */
export type Schnittweise = 'gerade' | 'linie' | 'engstelle' | 'frei' | 'koerper';

export type RingArt = 'waagerecht' | 'schraeg' | 'streifen';

export interface MalEinstellungen {
  werkzeug: Werkzeug;
  /** gewähltes Filament, 1-basiert */
  filament: number;
  /** Pinseldurchmesser in mm */
  groesse: number;
  form: Pinselform;
  /** Ring-Pinsel: Zahl der Schichten */
  schichten: number;
  /** Ring-Pinsel „Farbwechsel nach Höhe“: ab der Schicht unter der Maus bis ganz oben, alles auf der Platte */
  abHier: boolean;
  /** Ring-Pinsel: waagerecht (ein Klick), schräg (Ebene aus drei Klicks) oder Streifen (zwei Klicks quer darüber) */
  ringArt: RingArt;
  /** Streifen: wie viele zwischen den beiden Klicks */
  streifenZahl: number;
  /** Streifen: wie weit sie zu jeder Seite der Klicklinie reichen (mm) */
  streifenLaenge: number;
  /** Rand nachziehen: Wellen bis zu dieser Länge (mm) verschwinden, 0 = ganz gerade */
  randWelle: number;
  /** Ring-Pinsel: nur die angeklickte Farbfläche färben (hält an Farbgrenzen und, mit `kanten`, an Knicken an) */
  nurFlaeche: boolean;
  /** Füllen und Ring: an Knicken anhalten */
  kanten: boolean;
  /** Füllen: Knickwinkel in Grad */
/** Wie weit „Fläche füllen“ geht: bis zum nächsten Knick, bis zur nächsten Farbe oder über das ganze Teil */
  fuellArt: Fuellweite;
    winkel: number;
  /** links und rechts gleichzeitig malen */
  symmetrie: boolean;
  schnittweise: Schnittweise;
  /** Wie mit gedrückter Umschalttaste: Pinsel radiert, Füllen setzt zurück, Ziehen drückt hinein (Einfach-Modus) */
  umkehren: boolean;
}

export interface MalDienste {
  /** Farbe eines Filaments (#RRGGBB) */
  farbe(f: number): string;
  /** Schichthöhen [erste, weitere] der gewählten Druckeinstellungen */
  schichten(): [number, number];
  /** Nach jeder Änderung (Statistik, Titel, Knöpfe) */
  geaendert(): void;
  /** Pipette hat ein Filament gewählt, oder Einstellungen wurden per Mausrad geändert */
  einstellungenGeaendert(): void;
  /** Werkzeug „Teilen“: Klick auf eine Farbfläche (Punkt in Schwerpunktkoordinaten) */
  teilen(t: Treffer, punkt: number[]): void;
  /** Werkzeug „Schneiden“: Schnitt als Entwurf vorschlagen (wird erst nach Bestätigung ausgeführt) */
  schnittVorschlagen(v: Schnittvorschlag): void;
  /** Werkzeug „Schneiden“, Engstelle: Klick auf das Stück, das ab soll */
  engstelle(t: Treffer): void;
  /** Liegt gerade ein Schnitt-Entwurf vor? */
  entwurfOffen(): boolean;
  /** Strg+Rad bei offenem Entwurf: Ebene verschieben */
  entwurfSchieben(schritte: number, fein: boolean): void;
  /** Höhe des waagerechten Schnitts unter dem Mauszeiger (null = keiner) */
  schnittHoehe(z: number | null): void;
  /** Schichten ansehen: Höhe unter dem Mauszeiger (null = nicht über dem Modell) */
  schichtUnterMaus(z: number | null): void;
  /** Kurze Meldung an den Nutzer */
  melden(text: string): void;
  /** Erfolg melden (grün) */
  gutMelden(text: string): void;
  /** Ein Teil hat seine Form geändert (Formen-Zug, Rückgängig) */
  geformt(tb: TeilBemalung): void;
  /** Bereich entstanden, geändert oder weg */
  bereichGeaendert(): void;
  /** Werkzeug „Ansicht“: Objekt wurde auf der Platte gezogen (dx, dy in mm) */
  objektVerschoben(objektNr: number, dx: number, dy: number): void;
  /** Werkzeug „Objekt“: Diese Objekte gehen mit, wenn `objektNr` gezogen wird (die Auswahl, wenn es dazugehört) */
  zugObjekte(objektNr: number): number[];
  /** Werkzeug „Ansicht“: Objekt nur angeklickt (Normale der Fläche in Platten-Koordinaten);
   *  null = daneben geklickt. `mehr`: mit Strg oder Umschalt (zur Auswahl dazu oder heraus) */
  objektGeklickt(objektNr: number | null, normale: THREE.Vector3 | null, mehr: boolean): void;
  /** Werkzeug Messen: angeklickter Punkt (Modell-Koordinaten, wie gezeigt) oder daneben (null) */
  messPunkt(punkt: THREE.Vector3 | null, art: string): void;
  /** Werkzeug „Objekt“: an einem Griff gezogen (Faktor), `fertig` beim Loslassen */
  griffGezogen(art: Griff['art'], faktor: number, fertig: boolean): void;
  /** Werkzeug „Objekt“: am Höhen-Griff hoch (+) oder runter (−) gezogen (mm), `fertig` beim Loslassen */
  hoeheGezogen(dz: number, fertig: boolean): void;
  /** Werkzeug „Körper“: festgesetzt, versetzt, verworfen oder per Strg+Rad skaliert */
  koerperGeaendert(): void;
  /** Werkzeug „Biegen“: Nadel gesteckt, gezogen, herausgezogen, übernommen */
  biegenGeaendert(): void;
  /** Freier Schnitt: Punkte oder Form geändert */
  freiGeaendert(): void;
  /** Schichtweise reparieren: Klick aufs Modell wählt Teil und Schicht (null = daneben) */
  schichtGeklickt(t: Treffer | null): void;
}

export const GROESSE_MIN = 0.2;
export const GROESSE_MAX = 60;
/** Formen: Pinseldurchmesser in mm */
export const FORM_MIN = 1;
export const FORM_MAX = 120;

interface Zug {
  objektNr: number;
  letzter: THREE.Vector3 | null;
  radieren: boolean;
  punkte: { x: number; y: number }[];
}

export class Maler {
  readonly e: MalEinstellungen = {
    werkzeug: 'ansicht',
    filament: 1,
    groesse: 4,
    form: 'kreis',
    schichten: 1,
    abHier: false,
    ringArt: 'waagerecht',
    streifenZahl: 3,
    streifenLaenge: 8,
    randWelle: 8,
    nurFlaeche: true,
    fuellArt: 'kante',
    kanten: false,
    winkel: 25,
    symmetrie: false,
    schnittweise: 'gerade',
    umkehren: false,
  };

  private zug: Zug | null = null;
  /** Lineal: der Pinsel malt gerade Striche (drücken, ziehen, loslassen) */
  lineal = false;
  /** Gerader Strich, der gerade gezogen wird (Bildschirmpunkte) */
  private linealZug: { von: Bildpunkt; bis: Bildpunkt; radieren: boolean } | null = null;
  private bildAngefordert = false;
  private maus: { x: number; y: number; shift: boolean } | null = null;
  private fueller = new Map<TeilBemalung, Fueller>();
  private vorschau: { b: Bereich; schluessel: string } | null = null;
  /** Schräger Ring und Streifen: die bisher geklickten Punkte */
  private ringPunkte: Treffer[] = [];
  /** Rand nachziehen: eingerasteter Anfang */
  private randPunkt: { e: Netzeintrag; p: Randpunkt } | null = null;
  /** Rand nachziehen: der letzte fertige Rand (zum Ändern der Glättung) und der Stand danach */
  private randLetzter: { e: Netzeintrag; a: Randpunkt; b: Randpunkt; stand: number } | null = null;
  /** Schnittlinie, die gerade gezogen wird (Bildschirmpunkte) */
  private linie: { von: Bildpunkt; bis: Bildpunkt } | null = null;
  /** Maus auf dem Modell gedrückt (Schneiden): schneidet beim Loslassen, wenn sie still blieb */
  private klick: { x: number; y: number; t: Treffer } | null = null;
  /** Wo die Maus zuletzt über dem Bild war (für Entf) */
  private zeigerPos: Bildpunkt | null = null;
  /** Werkzeug „Formen“ */
  readonly form: Formwerkzeug;
  /** Werkzeug „Bereich“ */
  readonly bereich: Bereichwerkzeug;
  /** Werkzeug „Körper“ (Standardformen) */
  readonly koerper: Koerperwerkzeug;
  readonly biege: Biegewerkzeug;
  /** Schneiden „Frei (Punkte)“ und „Mit Körper“ */
  readonly frei: Freischnittwerkzeug;
  /** Klick im freien Schnitt (Ziehen dreht die Ansicht) */
  private freiKlick: Bildpunkt | null = null;
  /** Maus gedrückt mit dem Werkzeug „Körper“: setzt beim Loslassen, wenn sie still blieb */
  private koerperKlick: Bildpunkt | null = null;
  /** Auf dem festgesetzten Körper gedrückt: Ziehen verschiebt ihn, Loslassen ohne Ziehen hängt ihn an die Maus */
  private koerperZug: { x: number; y: number; zieht: boolean } | null = null;
  /** Maus auf einem Punkt des Bereichs gedrückt (Ziehen verschiebt ihn) */
  private punktGriff: { i: number; x: number; y: number; zieht: boolean } | null = null;
  /** Werkzeug „Ansicht“: Maus auf einem Objekt gedrückt (Ziehen verschiebt es auf der Platte) */
  private objektZug: { nr: number; nrs: number[]; start: THREE.Vector3; normale: THREE.Vector3; x: number; y: number; zieht: boolean; dx: number; dy: number; mehr: boolean } | null = null;
  /** Werkzeug „Objekt“, Größe: an einem Griff des Rahmens gezogen */
  private griffZug: { g: Griff; faktor: number } | null = null;
  /** Ziehen am Höhen-Griff: Höhe unter der Maus beim Anfassen, bisher gezogen (mm) */
  private hoeheZug: { g: Griff; start: number | null; dz: number } | null = null;
  /** Werkzeug „Objekt“: Ziehen auf einem Objekt schiebt es über die Platte. Sonst dreht Ziehen
   *  immer die Ansicht, ein Klick ohne Ziehen wählt das Objekt trotzdem. */
  objekteZiehen = false;
  /** Werkzeug „Messen“ (Ansicht, in der ein Klick einen Messpunkt setzt) */
  messen = false;
  /** Ansicht zeigt die Schicht unter der Maus (Gruppe „Schichten“) */
  schichtZeigen = false;
  /** Schichtweise reparieren: ein Klick wählt Teil und Schicht (statt ein Objekt) */
  schichtWaehlen = false;
  /** Klick ohne Ziehen in der Ansicht (wählt ein Objekt, ohne die Drehung zu stören) */
  private klickStart: { x: number; y: number; mehr: boolean } | null = null;
  /** Rechtsklick ohne Ziehen beim Malen nimmt die Farbe auf (statt eigener Pipette) */
  private rechtsStart: { x: number; y: number } | null = null;
  /** Rechtsklick ohne Ziehen beim Punktesetzen (Bereich, freier Schnitt) nimmt den letzten Punkt zurück */
  private rechtsZurueck: { x: number; y: number } | null = null;
  /** Werkzeug „Ansicht“: der nächste Klick wählt die Fläche, die nach unten auf die Platte soll */
  flachLegen = false;
  /** Werkzeug „Ansicht“: der nächste Klick setzt den Drehpunkt (Knopf statt Doppelklick) */
  drehpunktWaehlen = false;
  /** Ein Werkzeug, das die Maus selbst nimmt (Schichten reparieren): true = verbraucht */
  hand: { runter(ev: PointerEvent): boolean; bewegen(ev: PointerEvent, drin: boolean): boolean; hoch(ev: PointerEvent): boolean } | null = null;

  constructor(
    private ansicht: Ansicht,
    private verlauf: Verlauf,
    private dienste: MalDienste,
  ) {
    this.form = new Formwerkzeug(ansicht, verlauf, {
      symmetrie: () => this.e.symmetrie,
      spiegelX: (nr) => this.spiegelX(nr),
      geformt: (tb) => {
        // Nachbarschaften und Vorschau gehören zur alten Form
        this.fueller.delete(tb);
        this.vorschau = null;
        this.dienste.geformt(tb);
        this.bereich?.auffrischen(tb);
      },
    });
    this.bereich = new Bereichwerkzeug(ansicht, verlauf, this.form, {
      melden: (text) => this.dienste.melden(text),
      gutMelden: (text) => this.dienste.gutMelden(text),
      bereichGeaendert: () => this.dienste.bereichGeaendert(),
      bemalt: () => {
        this.vorschau = null;
        this.dienste.geaendert();
      },
    });
    this.koerper = new Koerperwerkzeug(ansicht, {
      filament: () => this.e.filament,
      farbe: (f) => this.dienste.farbe(f),
      geaendert: () => this.dienste.koerperGeaendert(),
    });
    this.biege = new Biegewerkzeug(ansicht, this.form, {
      geaendert: () => this.dienste.biegenGeaendert(),
      melden: (text) => this.dienste.melden(text),
    });
    this.frei = new Freischnittwerkzeug(ansicht, {
      geaendert: () => this.dienste.freiGeaendert(),
      melden: (text) => this.dienste.melden(text),
    });
    const flaeche = ansicht.behaelter;
    flaeche.addEventListener('pointerdown', (e) => this.runter(e), { capture: true });
    window.addEventListener('pointermove', (e) => this.bewegen(e));
    window.addEventListener('pointerup', (e) => this.hoch(e));
    flaeche.addEventListener('pointerleave', () => {
      this.zeigerPos = null;
      if (!this.zug && !this.form.aktiv) this.hoverAus();
    });
    flaeche.addEventListener('wheel', (e) => this.rad(e), { capture: true, passive: false });
    // Umschalt drücken/loslassen färbt den Zeiger um (Formen: drücken statt ziehen)
    const umschalt = (ev: KeyboardEvent) => {
      if (ev.key !== 'Shift' || !this.maus || this.maus.shift === ev.shiftKey) return;
      this.maus.shift = ev.shiftKey;
      this.vorschau = null;
      this.bildAnfordern();
    };
    window.addEventListener('keydown', umschalt);
    window.addEventListener('keyup', umschalt);
  }

  /** Was liegt gerade unter der Maus? (Entf löscht dieses Teil) */
  trefferUnterMaus(): Treffer | null {
    const p = this.zeigerPos;
    return p ? this.ansicht.treffer(p.x, p.y) : null;
  }

  /** Neues Modell geladen */
  zuruecksetzen() {
    this.form.zuruecksetzen();
    this.bereich.zuruecksetzen();
    this.koerper.zuruecksetzen();
    this.biege.vergessen();
    // Ein Körper als Form gehört zum alten Stand; Punkte bleiben (Koordinaten der Modellgruppe)
    if (this.frei.form) this.frei.verwerfen();
    this.zug = null;
    this.fueller.clear();
    this.vorschau = null;
    this.ansicht.zeigerAus();
  }

  werkzeugWaehlen(w: Werkzeug) {
    this.bereich.festmachen();
    if (w !== 'bereich') this.bereich.verwerfen();
    if (w !== 'koerper') {
      this.koerper.zuruecksetzen();
      this.koerperZug = null;
    }
    // Biegen gilt beim Werkzeugwechsel als übernommen
    if (w !== 'biegen') this.biege.festmachen();
    if (w !== 'schneiden') this.frei.verwerfen();
    this.bereich.aktivSetzen(w === 'bereich');
    this.e.werkzeug = w;
    this.abbrechen();
    this.hoverAus();
    this.ansicht.leinwand.style.cursor = w === 'ansicht' ? '' : 'crosshair';
  }

  // ------------------------------------------------------------ Maus

  /** Schnittlinie abbrechen (Esc). true, wenn eine gezogen wurde. */
  abbrechen(): boolean {
    if (this.linealZug) {
      this.linealZug = null;
      this.ansicht.linieZeigen(null);
      return true;
    }
    if (!this.linie) return false;
    this.linie = null;
    this.ansicht.linieZeigen(null);
    return true;
  }

  /**
   * Treffer für Klicks und Ziehen mit Punkten (Bereich, Schneiden): mit dem Fang eingerastet
   * (die Marke zeigt woran), sonst der Punkt unter der Maus. `nurTeil`: nur auf diesem Teil.
   */
  private fangTreffer(x: number, y: number, nurTeil: Netzeintrag | null = null): Treffer | null {
    const f = this.ansicht.fangen(x, y, nurTeil);
    this.ansicht.fangZeigen(f);
    if (f) return f;
    const t = this.ansicht.treffer(x, y);
    return t && (!nurTeil || t.e === nurTeil) ? t : null;
  }

  /** Bildschirmpunkt eines Treffers */
  private trefferBild(t: Treffer): Bildpunkt {
    const o = t.e.pick.position;
    return this.ansicht.aufBildschirm(t.punkt.x + o.x, t.punkt.y + o.y, t.punkt.z + o.z);
  }

  /** Rechtsklick auf einen Punkt (Bereich: fixieren oder lösen, Biegen: Nadel heraus). true = erledigt. */
  private fixieren(x: number, y: number): boolean {
    if (this.e.werkzeug === 'biegen') return this.biege.rechtsklick(x, y);
    if (this.e.werkzeug === 'bereich') return this.bereich.fixUmschalten({ x, y });
    if (this.freiAn) return this.frei.rechtsklick(x, y);
    return false;
  }

  /** Werden gerade Punkte gesetzt, von denen ein Rechtsklick den letzten zurücknimmt? */
  private get punkteZurueck(): boolean {
    if (this.e.werkzeug === 'bereich') return this.bereich.entwurf > 0;
    return this.e.werkzeug === 'schneiden' && this.e.schnittweise === 'frei' && this.frei.punkte.length > 0;
  }

  /** Schneiden frei (Punkte) oder mit Körper */
  get freiAn(): boolean {
    return this.e.werkzeug === 'schneiden' && (this.e.schnittweise === 'frei' || this.e.schnittweise === 'koerper');
  }

  private runter(ev: PointerEvent) {
    this.klickStart = null;
    this.rechtsStart = null;
    this.rechtsZurueck = null;
    this.freiKlick = null;
    if (ev.button === 2 && (this.e.werkzeug === 'pinsel' || this.e.werkzeug === 'ring' || this.e.werkzeug === 'fuellen')) {
      // Rechts ziehen verschiebt weiter die Ansicht; ein Rechtsklick ohne Ziehen nimmt die Farbe auf
      this.rechtsStart = { x: ev.clientX, y: ev.clientY };
      return;
    }
    if (ev.button === 2) {
      // Beim Bereich-Zeichnen nimmt ein Rechtsklick ohne Ziehen immer den letzten Punkt zurück,
      // auch auf einem Punkt (Strg + Rechtsklick fixiert dann). Sonst fixiert ein Rechtsklick
      // auf einen Punkt ihn (beim freien Schnitt: nimmt ihn weg). Rechts Ziehen verschiebt die Ansicht.
      const mitStrg = ev.ctrlKey || ev.metaKey;
      const zurueck = this.punkteZurueck;
      // Rechtsklick auf die Mitte einer gebogenen Linie macht sie wieder gerade (auch beim Zeichnen)
      const mitte = this.e.werkzeug === 'bereich' ? this.bereich.griffBei({ x: ev.clientX, y: ev.clientY }) : null;
      if (zurueck && this.e.werkzeug === 'bereich' && !mitStrg && !(mitte !== null && mitte < 0)) {
        this.rechtsZurueck = { x: ev.clientX, y: ev.clientY };
        return;
      }
      if (this.fixieren(ev.clientX, ev.clientY)) {
        ev.stopPropagation();
        ev.preventDefault();
        return;
      }
      if (zurueck) this.rechtsZurueck = { x: ev.clientX, y: ev.clientY };
      return;
    }
    if (ev.button !== 0) return;
    if (this.hand?.runter(ev)) {
      ev.stopPropagation();
      ev.preventDefault();
      this.ansicht.leinwand.setPointerCapture?.(ev.pointerId);
      return;
    }
    if (this.e.werkzeug === 'ansicht') {
      // Nur im Werkzeug „Objekt“: auf einem Objekt gedrückt, verschiebt Ziehen es auf der Platte.
      // Sonst dreht Ziehen die Ansicht; ein Klick ohne Ziehen wählt trotzdem das Objekt.
      const mehr = ev.ctrlKey || ev.shiftKey || ev.metaKey;
      if (!this.objekteZiehen) {
        this.klickStart = { x: ev.clientX, y: ev.clientY, mehr };
        return;
      }
      const g = this.flachLegen ? null : this.ansicht.griffBei(ev.clientX, ev.clientY);
      if (g) {
        ev.stopPropagation();
        ev.preventDefault();
        this.ansicht.leinwand.setPointerCapture?.(ev.pointerId);
        if (g.art === 'hoehe') this.hoeheZug = { g, start: this.ansicht.hoeheUnterMaus(g.punkt, ev.clientX, ev.clientY), dz: 0 };
        else this.griffZug = { g, faktor: 1 };
        return;
      }
      const t = this.ansicht.treffer(ev.clientX, ev.clientY);
      if (!t) {
        // Daneben: Ziehen dreht die Ansicht, ein Klick hebt die Auswahl auf
        this.klickStart = { x: ev.clientX, y: ev.clientY, mehr };
        return;
      }
      ev.stopPropagation();
      ev.preventDefault();
      this.ansicht.leinwand.setPointerCapture?.(ev.pointerId);
      const start = t.punkt.clone().add(t.e.pick.position);
      this.objektZug = { nr: t.e.objektNr, nrs: [], start, normale: t.normale.clone(), x: ev.clientX, y: ev.clientY, zieht: false, dx: 0, dy: 0, mehr };
      return;
    }
    if (this.freiAn) {
      // Auf einem Punkt: Ziehen verschiebt ihn. Sonst setzt ein Klick einen Punkt (bzw. wählt den
      // Körper), Ziehen dreht wie gewohnt.
      if (this.e.schnittweise === 'frei' && this.frei.runter(ev.clientX, ev.clientY)) {
        ev.stopPropagation();
        ev.preventDefault();
        this.ansicht.leinwand.setPointerCapture?.(ev.pointerId);
        this.hoverAus();
        return;
      }
      this.freiKlick = { x: ev.clientX, y: ev.clientY };
      return;
    }
    if (this.e.werkzeug === 'schneiden' && (ev.shiftKey || this.e.schnittweise === 'linie')) {
      // „Entlang einer Linie“ (oder Umschalt+Ziehen): Schnittlinie, auch neben dem Modell anfangen
      ev.stopPropagation();
      ev.preventDefault();
      this.ansicht.leinwand.setPointerCapture?.(ev.pointerId);
      this.hoverAus();
      // Mit Fang beginnt die Linie genau an der Ecke oder Kante
      const f = this.ansicht.fangen(ev.clientX, ev.clientY);
      const p = f && f.art !== 'flaeche' ? this.trefferBild(f) : { x: ev.clientX, y: ev.clientY };
      this.linie = { von: p, bis: p };
      this.ansicht.linieZeigen(p, p);
      return;
    }
    if (this.e.werkzeug === 'bereich') {
      // Auf einem Punkt gedrückt: Ziehen verschiebt ihn (auch beim schon geschlossenen Bereich)
      const g = this.bereich.griffBei({ x: ev.clientX, y: ev.clientY });
      if (g !== null) {
        ev.stopPropagation();
        ev.preventDefault();
        this.ansicht.leinwand.setPointerCapture?.(ev.pointerId);
        this.punktGriff = { i: g, x: ev.clientX, y: ev.clientY, zieht: false };
        return;
      }
    }
    if (this.e.werkzeug === 'koerper') {
      if (this.koerper.greifbar(ev.clientX, ev.clientY)) {
        // Den gesetzten Körper angefasst: Ziehen verschiebt ihn, ein Klick hängt ihn an die Maus
        ev.stopPropagation();
        ev.preventDefault();
        this.ansicht.leinwand.setPointerCapture?.(ev.pointerId);
        this.ansicht.leinwand.style.cursor = 'grabbing';
        this.koerperZug = { x: ev.clientX, y: ev.clientY, zieht: false };
        return;
      }
      // Ein Klick setzt den Körper (aufs Modell oder auf die Platte), Ziehen dreht wie gewohnt
      this.koerperKlick = { x: ev.clientX, y: ev.clientY };
      return;
    }
    if (this.e.werkzeug === 'biegen') {
      // Auf dem Modell: Nadel stecken bzw. greifen und ziehen. Daneben dreht Ziehen die Ansicht.
      if (this.biege.runter(ev.clientX, ev.clientY)) {
        ev.stopPropagation();
        ev.preventDefault();
        this.ansicht.leinwand.setPointerCapture?.(ev.pointerId);
        this.ansicht.leinwand.style.cursor = 'grabbing';
      }
      return;
    }
    const mitFang = this.e.werkzeug === 'schneiden' || this.e.werkzeug === 'bereich';
    let t = mitFang ? this.fangTreffer(ev.clientX, ev.clientY, this.e.werkzeug === 'bereich' ? this.bereich.teil : null) : this.ansicht.treffer(ev.clientX, ev.clientY);
    if (t && this.e.werkzeug === 'formen' && this.form.markieren && this.bereich.fuelltGerade) {
      // Weiter angemalt, während Vorschläge zu sehen sind: erst das Original samt Markierung zurück
      this.bereich.fuellVerwerfen();
      t = this.ansicht.treffer(ev.clientX, ev.clientY);
    }
    if (!t) return; // daneben: drehen wie gewohnt
    if (mitFang) {
      // Ein Klick schneidet bzw. setzt einen Punkt, Ziehen dreht wie gewohnt
      this.klick = { x: ev.clientX, y: ev.clientY, t };
      return;
    }
    const nurDort = this.e.werkzeug === 'pinsel' || this.e.werkzeug === 'ring' || this.e.werkzeug === 'fuellen' || this.e.werkzeug === 'formen';
    if (nurDort && !(this.e.werkzeug === 'formen' && this.form.markieren) && !this.bereich.teilErlaubt(t.e.tb)) {
      this.dienste.melden('Es ist ein Bereich auf einem anderen Teil markiert, gemalt und geformt wird nur darin. Bereich aufheben oder „Nur im Bereich“ ausschalten.');
      return;
    }
    ev.stopPropagation();
    ev.preventDefault();
    this.ansicht.leinwand.setPointerCapture?.(ev.pointerId);
    switch (this.e.werkzeug) {
      case 'formen':
        this.vorschau = null;
        this.form.runter(t, { x: ev.clientX, y: ev.clientY }, ev.shiftKey !== this.e.umkehren);
        this.ansicht.zeigerSetzen(this.form.zeigerArt, t.punkt, t.normale, this.form.e.groesse / 2, this.form.zugFarbe);
        return;
      case 'pipette': {
        this.e.filament = this.filamentBei(t);
        this.dienste.einstellungenGeaendert();
        return;
      }
      case 'fuellen':
        this.fuellen(t, ev.shiftKey !== this.e.umkehren);
        return;
      case 'randgerade':
        this.randPunktSetzen(t);
        return;
      case 'teilen':
        this.ansicht.vorschau(null);
        this.vorschau = null;
        this.dienste.teilen(t, schwerpunkt(t));
        return;
      case 'pinsel':
      case 'ring':
        if (this.lineal && this.e.werkzeug === 'pinsel') {
          const von = { x: ev.clientX, y: ev.clientY };
          this.linealZug = { von, bis: von, radieren: ev.shiftKey !== this.e.umkehren };
          this.ansicht.zeigerAus();
          this.linealZeigen();
          return;
        }
        if (this.vorschau?.schluessel === 'ring') this.vorschauAus();
        if (this.e.werkzeug === 'ring' && this.e.ringArt !== 'waagerecht' && !this.e.abHier) {
          this.ringPunktSetzen(t, ev.shiftKey !== this.e.umkehren);
          return;
        }
        this.verlauf.beginnen();
        this.zug = { objektNr: t.e.objektNr, letzter: null, radieren: ev.shiftKey !== this.e.umkehren, punkte: [] };
        this.tupfenBis(t);
        this.ansicht.spaeterZeichnen();
        return;
    }
  }

  private bewegen(ev: PointerEvent) {
    const r = this.ansicht.leinwand.getBoundingClientRect();
    const drin = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
    this.zeigerPos = drin ? { x: ev.clientX, y: ev.clientY } : null;
    if (this.hand?.bewegen(ev, drin)) return;
    if (this.biege.zieht) {
      this.biege.ziehen(ev.clientX, ev.clientY);
      return;
    }
    if (this.e.werkzeug === 'biegen' && ev.buttons === 0 && drin) this.ansicht.leinwand.style.cursor = this.biege.schweben(ev.clientX, ev.clientY);
    if (this.frei.zieht) {
      this.frei.bewegen(ev.clientX, ev.clientY);
      return;
    }
    if (this.freiAn && this.e.schnittweise === 'frei' && ev.buttons === 0) {
      // Gestrichelte Linie zur Maus; über einem Punkt zeigt der Zeiger, dass er sich ziehen lässt
      if (drin) {
        this.frei.bewegen(ev.clientX, ev.clientY);
        this.ansicht.leinwand.style.cursor = this.frei.punktBei(ev.clientX, ev.clientY) !== null ? 'move' : 'crosshair';
      } else this.frei.mausWeg();
    }
    const kz = this.koerperZug;
    if (kz) {
      if (!kz.zieht && Math.hypot(ev.clientX - kz.x, ev.clientY - kz.y) >= 5) {
        kz.zieht = true;
        this.koerper.aufnehmen();
      }
      if (kz.zieht) this.koerper.schweben(ev.clientX, ev.clientY);
      return;
    }
    if (this.e.werkzeug === 'koerper' && ev.buttons === 0 && drin) {
      // Über dem gesetzten Körper zeigt die Hand, dass er sich anfassen lässt
      this.ansicht.leinwand.style.cursor = this.koerper.greifbar(ev.clientX, ev.clientY) ? 'grab' : '';
    }
    const hz = this.hoeheZug;
    if (hz) {
      const z = this.ansicht.hoeheUnterMaus(hz.g.punkt, ev.clientX, ev.clientY);
      if (hz.start === null) hz.start = z;
      else if (z !== null) {
        // Auf 0,1 mm runden, mit Umschalt auf ganze Millimeter
        const d = z - hz.start;
        hz.dz = ev.shiftKey ? Math.round(d) : Math.round(d * 10) / 10;
        this.dienste.hoeheGezogen(hz.dz, false);
      }
      return;
    }
    const gz = this.griffZug;
    if (gz) {
      // Auf 0,5 % runden, mit Umschalt auf 5 %
      const f = THREE.MathUtils.clamp(this.ansicht.griffFaktor(gz.g, ev.clientX, ev.clientY), 0.05, 20);
      gz.faktor = ev.shiftKey ? Math.max(0.05, Math.round(f * 20) / 20) : Math.round(f * 200) / 200;
      this.dienste.griffGezogen(gz.g.art, gz.faktor, false);
      return;
    }
    const oz = this.objektZug;
    if (oz) {
      if (!oz.zieht && Math.hypot(ev.clientX - oz.x, ev.clientY - oz.y) >= 5) {
        oz.zieht = true;
        oz.nrs = this.dienste.zugObjekte(oz.nr);
      }
      if (oz.zieht) {
        const p = this.ansicht.aufHoehe(ev.clientX, ev.clientY, oz.start.z);
        if (p) {
          // Auf 0,1 mm runden, mit Umschalt auf ganze Millimeter
          const runden = (v: number) => (ev.shiftKey ? Math.round(v) : Math.round(v * 10) / 10);
          oz.dx = runden(p.x - oz.start.x);
          oz.dy = runden(p.y - oz.start.y);
          this.ansicht.objektVersatzSetzen(oz.nrs, oz.dx, oz.dy);
        }
      }
      return;
    }
    if (this.e.werkzeug === 'ansicht' && this.messen && ev.buttons === 0) {
      const f = drin ? this.ansicht.fangen(ev.clientX, ev.clientY) : null;
      this.ansicht.fangZeigen(f && f.art !== 'flaeche' ? f : null);
      this.ansicht.leinwand.style.cursor = drin && (f || this.ansicht.treffer(ev.clientX, ev.clientY)) ? 'crosshair' : '';
    } else if (this.e.werkzeug === 'ansicht' && ev.buttons === 0 && drin) {
      // Über einem Griff zeigt der Zeiger Größe ändern, über einem Objekt, dass es sich ziehen lässt
      const g = this.objekteZiehen && !this.flachLegen ? this.ansicht.griffBei(ev.clientX, ev.clientY) : null;
      this.ansicht.leinwand.style.cursor = g
        ? g.art === 'z' || g.art === 'hoehe'
          ? 'ns-resize'
          : g.art === 'ecke'
            ? 'nwse-resize'
            : 'ew-resize'
        : this.ansicht.treffer(ev.clientX, ev.clientY)
          ? this.flachLegen
            ? 'crosshair'
            : 'move'
          : '';
    }
    const g = this.punktGriff;
    if (g) {
      if (!g.zieht && Math.hypot(ev.clientX - g.x, ev.clientY - g.y) >= 4) {
        g.zieht = this.bereich.ziehenBeginnen(g.i);
        if (!g.zieht) this.punktGriff = null;
      }
      if (g.zieht) {
        this.ansicht.zeigerAus();
        this.bereich.ziehen(this.fangTreffer(ev.clientX, ev.clientY, this.bereich.teil));
      }
      return;
    }
    if (this.form.aktiv) {
      this.form.merken({ x: ev.clientX, y: ev.clientY });
      this.bildAnfordern();
      return;
    }
    if (this.linealZug) {
      this.linealZug.bis = einrasten(this.linealZug.von, { x: ev.clientX, y: ev.clientY });
      this.linealZeigen();
      return;
    }
    if (this.linie) {
      this.linie.bis = this.linienEnde(this.linie.von, ev.clientX, ev.clientY);
      this.ansicht.linieZeigen(this.linie.von, this.linie.bis);
      return;
    }
    if (this.zug) {
      this.zug.punkte.push({ x: ev.clientX, y: ev.clientY });
    } else {
      // Während die Ansicht gedreht wird (Taste gedrückt), keinen Zeiger zeigen
      this.maus = drin && ev.buttons === 0 ? { x: ev.clientX, y: ev.clientY, shift: ev.shiftKey } : null;
      if (!this.maus) this.hoverAus();
    }
    this.bildAnfordern();
  }

  private hoch(ev: PointerEvent) {
    const ks = this.klickStart;
    const rs = this.rechtsStart;
    const rz = this.rechtsZurueck;
    this.klickStart = null;
    this.rechtsStart = null;
    this.rechtsZurueck = null;
    if (this.hand?.hoch(ev)) return;
    if (rz && ev.button === 2 && Math.hypot(ev.clientX - rz.x, ev.clientY - rz.y) < 5) {
      if (this.e.werkzeug === 'bereich') this.bereich.zurueck();
      else if (this.freiAn) this.frei.zurueck();
      return;
    }
    if (ks && ev.button === 0 && Math.hypot(ev.clientX - ks.x, ev.clientY - ks.y) < 5) {
      if (this.drehpunktWaehlen) {
        if (this.ansicht.drehpunktBei(ev.clientX, ev.clientY)) {
          this.drehpunktWaehlen = false;
          this.dienste.einstellungenGeaendert();
        }
        return;
      }
      if (this.messen) {
        // Ecken und Kanten rasten ein (wenn „Einrasten“ an ist), sonst zählt die Stelle auf der Fläche
        const f = this.ansicht.fangen(ev.clientX, ev.clientY);
        const t = f ?? this.ansicht.treffer(ev.clientX, ev.clientY);
        this.dienste.messPunkt(t ? t.punkt.clone().add(t.e.pick.position) : null, f?.art ?? 'flaeche');
        return;
      }
      const t = this.ansicht.treffer(ev.clientX, ev.clientY);
      if (this.schichtWaehlen) {
        this.dienste.schichtGeklickt(t);
        return;
      }
      this.dienste.objektGeklickt(t ? t.e.objektNr : null, t ? t.normale : null, ks.mehr);
      return;
    }
    if (rs && ev.button === 2 && Math.hypot(ev.clientX - rs.x, ev.clientY - rs.y) < 5) {
      const t = this.ansicht.treffer(ev.clientX, ev.clientY);
      if (t) {
        this.e.filament = this.filamentBei(t);
        this.dienste.einstellungenGeaendert();
      }
      return;
    }
    if (this.frei.zieht) {
      this.frei.hoch();
      return;
    }
    const fk = this.freiKlick;
    this.freiKlick = null;
    if (fk && ev.button === 0 && this.freiAn && Math.hypot(ev.clientX - fk.x, ev.clientY - fk.y) < 5) {
      this.ansicht.fangZeigen(null);
      if (this.e.schnittweise === 'koerper') {
        const t = this.ansicht.treffer(ev.clientX, ev.clientY);
        if (t) this.frei.formWaehlen(t.e);
        else this.dienste.melden('Auf den Körper klicken, der als Form dienen soll (z. B. einen Würfel aus Formen → Form dazu).');
        return;
      }
      // Ecken und Kanten rasten ein, dann geht die Schnittwand genau hindurch
      const f = this.ansicht.fangen(ev.clientX, ev.clientY);
      this.frei.klick(ev.clientX, ev.clientY, f && f.art !== 'flaeche' ? f.punkt.clone().add(f.e.pick.position) : null);
      return;
    }
    if (this.biege.zieht) {
      this.biege.loslassen();
      this.ansicht.leinwand.style.cursor = this.biege.schweben(ev.clientX, ev.clientY);
      return;
    }
    const hz = this.hoeheZug;
    if (hz) {
      this.hoeheZug = null;
      this.dienste.hoeheGezogen(hz.dz, true);
      return;
    }
    const gz = this.griffZug;
    if (gz) {
      this.griffZug = null;
      this.dienste.griffGezogen(gz.g.art, gz.faktor, true);
      return;
    }
    const oz = this.objektZug;
    if (oz) {
      this.objektZug = null;
      if (oz.zieht && Math.hypot(oz.dx, oz.dy) >= 0.05) this.dienste.objektVerschoben(oz.nr, oz.dx, oz.dy);
      else {
        this.ansicht.objektVersatzSetzen(null);
        if (!oz.zieht) {
          // Für „Stück löschen“: das Stück unter dem Klick, nicht unter der letzten Schwebe-Stelle
          this.zeigerPos = { x: ev.clientX, y: ev.clientY };
          this.dienste.objektGeklickt(oz.nr, oz.normale, oz.mehr);
        }
      }
      return;
    }
    const g = this.punktGriff;
    if (g) {
      this.punktGriff = null;
      this.ansicht.fangZeigen(null);
      if (g.zieht) this.bereich.ziehenEnde();
      else {
        // Nur geklickt: auf dem ersten Punkt schließt das den Entwurf
        const t = this.ansicht.treffer(ev.clientX, ev.clientY);
        if (t && g.i === 0 && this.bereich.entwurf >= 3) this.bereich.klick(t, { x: ev.clientX, y: ev.clientY });
      }
      this.maus = { x: ev.clientX, y: ev.clientY, shift: ev.shiftKey };
      this.bildAnfordern();
      return;
    }
    const kz = this.koerperZug;
    if (kz) {
      this.koerperZug = null;
      this.ansicht.leinwand.style.cursor = '';
      if (!kz.zieht) this.koerper.aufnehmen();
      else if (!this.koerper.klick(ev.clientX, ev.clientY)) this.koerper.zuruecklegen();
      return;
    }
    if (this.koerperKlick) {
      const { x, y } = this.koerperKlick;
      this.koerperKlick = null;
      if (Math.hypot(ev.clientX - x, ev.clientY - y) < 5 && !this.koerper.klick(ev.clientX, ev.clientY)) {
        this.dienste.melden('Zum Setzen auf das Modell oder auf die Druckplatte klicken.');
      }
      return;
    }
    if (this.linealZug) {
      const { von, radieren } = this.linealZug;
      const bis = einrasten(von, { x: ev.clientX, y: ev.clientY });
      this.linealZug = null;
      this.ansicht.linieZeigen(null);
      this.geradeMalen(von, bis, radieren);
      this.maus = { x: ev.clientX, y: ev.clientY, shift: ev.shiftKey };
      this.bildAnfordern();
      return;
    }
    if (this.linie) {
      const { von } = this.linie;
      const bis = this.linienEnde(von, ev.clientX, ev.clientY);
      this.ansicht.fangZeigen(null);
      this.abbrechen();
      if (Math.hypot(bis.x - von.x, bis.y - von.y) >= 8) this.linieSchneiden(von, bis);
      return;
    }
    if (this.klick) {
      const { x, y, t } = this.klick;
      this.klick = null;
      if (Math.hypot(ev.clientX - x, ev.clientY - y) < 5) {
        if (this.e.werkzeug === 'bereich') {
          this.bereich.klick(t, { x: ev.clientX, y: ev.clientY }, ev.shiftKey);
          this.maus = { x: ev.clientX, y: ev.clientY, shift: ev.shiftKey };
          this.bildAnfordern();
          return;
        }
        this.hoverAus();
        if (this.e.schnittweise === 'engstelle') {
          this.dienste.engstelle(t);
        } else {
          const { min, max } = this.ansicht.teilBox(t.e);
          this.dienste.schnittVorschlagen({
            art: 'waagerecht',
            teile: [t.e],
            punkt: new THREE.Vector3(t.punkt.x, t.punkt.y, schnittStart(this.schnittHoehe(t.punkt.z), min.z, max.z)),
            normale: new THREE.Vector3(0, 0, 1),
          });
        }
      }
      return;
    }
    if (this.form.aktiv) {
      this.form.merken({ x: ev.clientX, y: ev.clientY });
      this.form.hoch();
      this.maus = { x: ev.clientX, y: ev.clientY, shift: ev.shiftKey };
      this.bildAnfordern();
      return;
    }
    if (!this.zug) return;
    this.zug.punkte.push({ x: ev.clientX, y: ev.clientY });
    this.zugAbarbeiten();
    this.zug = null;
    if (this.verlauf.beenden()) this.dienste.geaendert();
    this.maus = { x: ev.clientX, y: ev.clientY, shift: ev.shiftKey };
    this.bildAnfordern();
  }

  private rad(ev: WheelEvent) {
    if (ev.shiftKey && !ev.ctrlKey && !ev.altKey && this.e.werkzeug === 'bereich' && this.bereich.stempelGesetzt) {
      // Umschalt+Rad: übertragene heile Stelle drehen (unter Windows kommt Umschalt+Rad als waagerechtes Rad)
      ev.preventDefault();
      ev.stopPropagation();
      const d = ev.deltaY || ev.deltaX;
      if (d) this.bereich.stempelSchieben(0, 0, d < 0 ? 5 : -5);
      return;
    }
    if (ev.altKey) {
      ev.preventDefault();
      ev.stopPropagation();
      this.ansicht.schnitt(ev.deltaY > 0 ? 1 : -1);
      this.dienste.einstellungenGeaendert();
      return;
    }
    if (ev.ctrlKey && this.e.werkzeug === 'schneiden' && this.dienste.entwurfOffen()) {
      ev.preventDefault();
      ev.stopPropagation();
      this.dienste.entwurfSchieben(ev.deltaY < 0 ? 1 : -1, ev.shiftKey);
      return;
    }
    if (ev.ctrlKey && this.e.werkzeug === 'koerper') {
      // Strg+Rad: Körper größer/kleiner (alle Maße zugleich)
      ev.preventDefault();
      ev.stopPropagation();
      const faktor = ev.shiftKey ? 1.02 : 1.1;
      this.koerper.skalieren(ev.deltaY < 0 ? faktor : 1 / faktor);
      this.dienste.koerperGeaendert();
      this.maus = { x: ev.clientX, y: ev.clientY, shift: ev.shiftKey };
      this.bildAnfordern();
      return;
    }
    if (!ev.ctrlKey || this.e.werkzeug === 'ansicht' || this.e.werkzeug === 'teilen' || this.e.werkzeug === 'schneiden' || this.e.werkzeug === 'bereich') return;
    ev.preventDefault();
    ev.stopPropagation();
    const hoch = ev.deltaY < 0;
    if (this.e.werkzeug === 'ring') {
      this.e.schichten = THREE.MathUtils.clamp(this.e.schichten + (hoch ? 1 : -1), 1, 10);
    } else if (this.e.werkzeug === 'fuellen') {
      this.e.fuellArt = 'kante';
      this.e.winkel = THREE.MathUtils.clamp(this.e.winkel + (hoch ? 5 : -5), 5, 90);
    } else if (this.e.werkzeug === 'formen') {
      if (this.form.aktiv) return;
      const faktor = ev.shiftKey ? 1.03 : 1.12;
      const g = this.form.e.groesse * (hoch ? faktor : 1 / faktor);
      this.form.e.groesse = Math.round(THREE.MathUtils.clamp(g, FORM_MIN, FORM_MAX) * 10) / 10;
    } else {
      const faktor = ev.shiftKey ? 1.03 : 1.12;
      const g = this.e.groesse * (hoch ? faktor : 1 / faktor);
      this.e.groesse = Math.round(THREE.MathUtils.clamp(g, GROESSE_MIN, GROESSE_MAX) * 100) / 100;
    }
    this.dienste.einstellungenGeaendert();
    this.vorschau = null;
    this.maus = { x: ev.clientX, y: ev.clientY, shift: ev.shiftKey };
    this.bildAnfordern();
  }

  /** Änderungen von außen (Regler, Filament): Zeiger und Vorschau neu */
  auffrischen() {
    this.vorschau = null;
    this.bildAnfordern();
  }

  private bildAnfordern() {
    if (this.bildAngefordert) return;
    this.bildAngefordert = true;
    requestAnimationFrame(() => {
      this.bildAngefordert = false;
      if (this.form.aktiv) {
        const z = this.form.abarbeiten();
        if (z) this.ansicht.zeigerSetzen(this.form.zeigerArt, z.punkt, z.normale, this.form.e.groesse / 2, this.form.zugFarbe);
      } else if (this.zug) this.zugAbarbeiten();
      else this.hoverZeigen();
    });
  }

  /** Ende der Schnittlinie: mit Fang an Ecke oder Kante, sonst waagerecht/senkrecht einrasten */
  private linienEnde(von: Bildpunkt, x: number, y: number): Bildpunkt {
    const f = this.ansicht.fangen(x, y);
    const ecke = f && f.art !== 'flaeche' ? f : null;
    this.ansicht.fangZeigen(ecke);
    return ecke ? this.trefferBild(ecke) : einrasten(von, { x, y });
  }

  private hoverAus() {
    if (this.schichtZeigen) this.dienste.schichtUnterMaus(null);
    this.ansicht.fangZeigen(null);
    this.maus = null;
    this.ansicht.zeigerAus();
    this.bereich.schwebenUeber(null, null);
    this.koerper.schweben(null, null);
    if (this.e.werkzeug === 'schneiden') this.dienste.schnittHoehe(null);
    if (this.vorschau) {
      this.vorschau = null;
      this.ansicht.vorschau(null);
    }
  }

  private hoverZeigen() {
    const m = this.maus;
    if (m && this.e.werkzeug === 'ansicht' && this.schichtZeigen) {
      const t = this.ansicht.treffer(m.x, m.y);
      if (!t) return this.hoverAus();
      this.ansicht.zeigerAus();
      this.dienste.schichtUnterMaus(t.punkt.z);
      return;
    }
    if (!m || this.e.werkzeug === 'ansicht' || this.e.werkzeug === 'biegen') return this.hoverAus();
    if (this.e.werkzeug === 'koerper') {
      // Die Vorschau des Körpers ist der Zeiger (auch über der Platte)
      this.ansicht.zeigerAus();
      this.koerper.schweben(m.x, m.y);
      return;
    }
    const mitFang = this.e.werkzeug === 'bereich' || (this.e.werkzeug === 'schneiden' && this.e.schnittweise !== 'engstelle' && this.e.schnittweise !== 'koerper');
    const t = mitFang ? this.fangTreffer(m.x, m.y, this.e.werkzeug === 'bereich' ? this.bereich.teil : null) : this.ansicht.treffer(m.x, m.y);
    if (!mitFang) this.ansicht.fangZeigen(null);
    if (!t) {
      // Neben dem Modell: Zeiger weg, die Linie zur Maus auch (die Punkte bleiben)
      this.ansicht.zeigerAus();
      this.bereich.schwebenUeber(null, null);
      if (this.vorschau) {
        this.vorschau = null;
        this.ansicht.vorschau(null);
      }
      return;
    }
    const farbe = m.shift !== this.e.umkehren ? this.dienste.farbe(t.e.tb.grund) : this.dienste.farbe(this.e.filament);
    switch (this.e.werkzeug) {
      case 'bereich': {
        const griff = this.bereich.griffBei(m) !== null;
        this.ansicht.leinwand.style.cursor = griff ? 'move' : 'crosshair';
        this.bereich.schwebenUeber(griff ? null : t, griff ? null : m);
        if (griff) {
          this.ansicht.zeigerAus();
          this.ansicht.fangZeigen(null);
        }
        else this.ansicht.zeigerSetzen('kreis', t.punkt, t.normale, 0.5, this.bereich.zeigerFarbe());
        break;
      }
      case 'formen':
        this.ansicht.zeigerSetzen(this.form.zeigerArt, t.punkt, t.normale, this.form.e.groesse / 2, this.form.farbe(m.shift !== this.e.umkehren));
        break;
      case 'pinsel':
        this.ansicht.zeigerSetzen(this.pinselZeiger(), t.punkt, t.normale, this.e.groesse / 2, farbe);
        break;
      case 'ring': {
        if (this.e.ringArt !== 'waagerecht' && !this.e.abHier) {
          this.ansicht.zeigerSetzen('kreis', t.punkt, t.normale, 0.6, farbe);
          break;
        }
        const [z0, z1] = this.band(t.punkt.z);
        const box = this.e.abHier ? this.ansicht.alleBox() : this.ansicht.objektBox(t.e.objektNr);
        this.ansicht.zeigerBandSetzen(box, z0, Math.min(z1, box.max.z + 0.01), farbe);
        if (this.e.nurFlaeche && !this.e.abHier) {
          // Welche Farbfläche gefärbt würde (hell in der Malfarbe)
          const b = this.ringFlaeche(t, z0, z1);
          this.vorschau = { b, schluessel: 'ring' };
          const hell = new THREE.Color(farbe).lerp(new THREE.Color(0xffffff), 0.45);
          const erlaubt = (d: number) => this.bereich.erlaubt(t.e.tb, d);
          this.ansicht.vorschau({ e: t.e, farbe: hell, ganz: b.ganz.filter(erlaubt), teile: new Map([...b.teile].filter(([d]) => erlaubt(d))) });
        } else if (this.vorschau?.schluessel === 'ring') this.vorschauAus();
        break;
      }
      case 'pipette':
        this.ansicht.zeigerSetzen('kreis', t.punkt, t.normale, 0.6, this.dienste.farbe(this.filamentBei(t)));
        break;
      case 'randgerade':
        this.ansicht.zeigerSetzen('kreis', t.punkt, t.normale, 0.4, '#ffbe0b');
        this.randVorschau(t);
        break;
      case 'fuellen':
        this.ansicht.zeigerAus();
        this.fuellVorschau(t, m.shift !== this.e.umkehren);
        break;
      case 'teilen':
        this.ansicht.zeigerAus();
        this.teilVorschau(t);
        break;
      case 'schneiden': {
        if (this.dienste.entwurfOffen()) {
          // Der Entwurf zeigt schon seine Ebene; ein neuer Klick ersetzt ihn
          this.ansicht.zeigerAus();
          this.dienste.schnittHoehe(null);
        } else if (this.e.schnittweise === 'engstelle') {
          this.ansicht.zeigerSetzen('kreis', t.punkt, t.normale, 1.2, SCHNITT_FARBE);
          this.dienste.schnittHoehe(null);
        } else if (this.e.schnittweise === 'linie' || this.e.schnittweise === 'frei' || this.e.schnittweise === 'koerper') {
          this.ansicht.zeigerAus();
          this.dienste.schnittHoehe(null);
        } else {
          const z = this.schnittHoehe(t.punkt.z);
          this.ansicht.zeigerEbeneSetzen(t.e, new THREE.Vector3(0, 0, z), new THREE.Vector3(0, 0, 1), SCHNITT_FARBE);
          this.dienste.schnittHoehe(z);
        }
        break;
      }
    }
  }

  // ------------------------------------------------------------ Schneiden

  /** Nächste Schichtgrenze zur Höhe z (der Schnitt liegt dann genau zwischen zwei Schichten) */
  schnittHoehe(z: number): number {
    const [h0, h] = this.dienste.schichten();
    const k = Math.max(0, Math.round((z - h0) / h));
    return Math.round((h0 + k * h) * 10000) / 10000;
  }

  /** Schnitt entlang einer Linie: durch alle Teile darunter, senkrecht zum Bildschirm */
  private linieSchneiden(von: Bildpunkt, bis: Bildpunkt) {
    const teile = this.ansicht.teileUnterLinie(von, bis);
    if (teile.length === 0) {
      this.dienste.melden('Die Schnittlinie geht über kein Teil. Zieh sie quer über das Modell, am besten von außen bis außen.');
      return;
    }
    const { punkt, normale } = this.ansicht.ebeneAusLinie(von, bis);
    this.dienste.schnittVorschlagen({ art: 'linie', teile, punkt: punkt.clone().sub(teile[0].pick.position), normale });
  }

  // ------------------------------------------------------------ Pinsel und Ring

  private zugAbarbeiten() {
    const zug = this.zug;
    if (!zug) return;
    const punkte = zug.punkte.splice(0);
    for (const p of punkte) {
      const t = this.ansicht.treffer(p.x, p.y);
      if (t && t.e.objektNr === zug.objektNr) this.tupfenBis(t);
    }
    const letzter = punkte[punkte.length - 1];
    if (letzter && zug.letzter) {
      const t = this.ansicht.treffer(letzter.x, letzter.y);
      if (t) this.hoverZeigerFuer(t, zug.radieren);
    }
  }

  private hoverZeigerFuer(t: Treffer, radieren: boolean) {
    const farbe = radieren ? this.dienste.farbe(t.e.tb.grund) : this.dienste.farbe(this.e.filament);
    if (this.e.werkzeug === 'ring') {
      const [z0, z1] = this.band(t.punkt.z);
      const box = this.e.abHier ? this.ansicht.alleBox() : this.ansicht.objektBox(t.e.objektNr);
      this.ansicht.zeigerBandSetzen(box, z0, Math.min(z1, box.max.z + 0.01), farbe);
    } else {
      this.ansicht.zeigerSetzen(this.pinselZeiger(), t.punkt, t.normale, this.e.groesse / 2, farbe);
    }
  }

  /** Zeiger passend zur Pinselform */
  private pinselZeiger(): Zeigerart {
    return this.e.form === 'kugel' ? 'kugel' : this.e.form === 'quadrat' ? 'quadrat' : 'kreis';
  }

  /** Vorschau des geraden Strichs in der Malfarbe (beim Radieren in der Grundfarbe) */
  private linealZeigen() {
    const l = this.linealZug;
    if (!l) return;
    const t = this.ansicht.treffer(l.von.x, l.von.y);
    const f = l.radieren ? (t ? t.e.tb.grund : 1) : this.e.filament;
    this.ansicht.linieZeigen(l.von, l.bis, this.dienste.farbe(f));
  }

  /**
   * Lineal: entlang der Linie auf dem Bildschirm tupfen. Wo die Linie neben das Modell oder auf
   * ein anderes Objekt fällt oder in die Tiefe springt (Rand eines Hutes), setzt der Strich ab.
   */
  private geradeMalen(von: Bildpunkt, bis: Bildpunkt, radieren: boolean) {
    const n = Math.max(1, Math.ceil(Math.hypot(bis.x - von.x, bis.y - von.y) / 2));
    const sprung = Math.max(this.e.groesse, 3);
    this.verlauf.beginnen();
    for (let i = 0; i <= n; i++) {
      const t = this.ansicht.treffer(von.x + ((bis.x - von.x) * i) / n, von.y + ((bis.y - von.y) * i) / n);
      const z = this.zug;
      if (!t || (z && t.e.objektNr !== z.objektNr)) {
        if (z) z.letzter = null;
        continue;
      }
      if (!z) this.zug = { objektNr: t.e.objektNr, letzter: null, radieren, punkte: [] };
      else if (z.letzter && z.letzter.distanceTo(t.punkt) > sprung) z.letzter = null;
      this.tupfenBis(t);
    }
    this.zug = null;
    if (this.verlauf.beenden()) this.dienste.geaendert();
  }

  /** Tupft vom letzten Punkt bis hierher (Abstand ein Drittel des Radius, damit keine Lücken bleiben) */
  private tupfenBis(t: Treffer) {
    const zug = this.zug!;
    const kamera = this.ansicht.kameraLokal();
    const betroffen: Betroffen = new Map();
    if (this.e.werkzeug === 'ring') {
      // „Ab hier nach oben“ färbt beim Klick; Ziehen würde immer wieder alles darüber neu malen
      if (!this.e.abHier || !zug.letzter) this.ringMalen(t.punkt.z, zug.objektNr, zug.radieren, betroffen, t);
    } else {
      const r = this.e.groesse / 2;
      const ziel = t.punkt;
      const von = zug.letzter;
      const schritte = von ? Math.min(60, Math.max(1, Math.ceil(von.distanceTo(ziel) / (r / 3)))) : 1;
      const achsen = this.e.form === 'quadrat' ? this.ansicht.kameraAchsenLokal() : null;
      const spiegelAchsen = achsen && {
        rechts: new THREE.Vector3(-achsen.rechts.x, achsen.rechts.y, achsen.rechts.z),
        oben: new THREE.Vector3(-achsen.oben.x, achsen.oben.y, achsen.oben.z),
        blick: new THREE.Vector3(-achsen.blick.x, achsen.blick.y, achsen.blick.z),
      };
      for (let s = 1; s <= schritte; s++) {
        const m = von ? von.clone().lerp(ziel, s / schritte) : ziel.clone();
        this.tupfen(m, kamera, zug.objektNr, zug.radieren, betroffen, achsen);
        if (this.e.symmetrie) {
          const x = this.spiegelX(zug.objektNr);
          this.tupfen(new THREE.Vector3(2 * x - m.x, m.y, m.z), new THREE.Vector3(2 * x - kamera.x, kamera.y, kamera.z), zug.objektNr, zug.radieren, betroffen, spiegelAchsen);
        }
      }
    }
    zug.letzter = t.punkt.clone();
    for (const [tb, ds] of betroffen) this.ansicht.aktualisieren(tb, ds);
  }

  private spiegelX(objektNr: number) {
    const box = this.ansicht.objektBox(objektNr);
    return (box.min.x + box.max.x) / 2;
  }

  private teileDesObjekts(objektNr: number): Netzeintrag[] {
    return this.ansicht.eintraege.filter((e) => e.objektNr === objektNr);
  }

  private aendern(tb: TeilBemalung, d: number, k: ReturnType<typeof blatt>, betroffen: Betroffen) {
    if (!this.verlauf.aendern(tb, d, k)) return;
    let s = betroffen.get(tb);
    if (!s) betroffen.set(tb, (s = new Set()));
    s.add(d);
  }

  /** Ein Tupfer mit dem Pinsel um `mitte` (Teil-Koordinaten) */
  private tupfen(mitte: THREE.Vector3, kamera: THREE.Vector3, objektNr: number, radieren: boolean, betroffen: Betroffen, achsen: Achsen | null = null) {
    const r = this.e.groesse / 2;
    // Eckig: Quader um die Mitte, die Kugel drumherum sucht die Kandidaten
    const kugel = new THREE.Sphere(mitte, achsen ? r * QUADER_HUELLE : r);
    const nurVorne = this.e.form !== 'kugel';
    for (const e of this.teileDesObjekts(objektNr)) {
      const tb = e.tb;
      const f = radieren ? tb.grund : this.e.filament;
      const kandidaten = kandidatenInKugel(e, kugel);
      const pinsel = achsen ? quaderPinsel(mitte, r, achsen, f) : kugelPinsel(mitte, r, f);
      for (const d of kandidaten) {
        if (nurVorne && !zeigtZu(tb, d, kamera)) continue;
        if (!this.bereich.erlaubt(tb, d)) continue;
        if (this.e.form === 'dreieck') {
          this.aendern(tb, d, blatt(f), betroffen);
          continue;
        }
        const [a, b, c] = tb.ecken(d).map((v) => tb.punkt(v));
        const neu = malen(tb.knoten(d), a, b, c, pinsel);
        this.aendern(tb, d, neu, betroffen);
      }
    }
  }

  /** Die Schicht in Höhe z: Nummer (ab 1) und ihre Grenzen */
  schichtBei(z: number): { nr: number; z0: number; z1: number } {
    const [h0, h] = this.dienste.schichten();
    if (z < h0) return { nr: 1, z0: 0, z1: h0 };
    const k = Math.floor((z - h0) / h);
    return { nr: k + 2, z0: h0 + k * h, z1: h0 + (k + 1) * h };
  }

  /** Schichtgrenzen des Bands um die Höhe z (rastet auf die echten Schichten ein) */
  band(z: number): [number, number] {
    const [h0, h] = this.dienste.schichten();
    const grenze = (k: number) => (k <= 0 ? 0 : h0 + (k - 1) * h);
    const schicht = z < h0 ? 0 : 1 + Math.floor((z - h0) / h);
    if (this.e.abHier) return [grenze(schicht), Infinity];
    const start = Math.max(0, schicht - Math.floor((this.e.schichten - 1) / 2));
    return [grenze(start), grenze(start + this.e.schichten)];
  }

  private ringMalen(z: number, objektNr: number, radieren: boolean, betroffen: Betroffen, t?: Treffer) {
    const [z0, z1] = this.band(z);
    if (t && this.e.nurFlaeche && !this.e.abHier) {
      this.bandMalen([t.e], z0, z1, (tb) => (radieren ? tb.grund : this.e.filament), betroffen, this.ringFlaeche(t, z0, z1));
      return;
    }
    const teile = this.e.abHier ? [...this.ansicht.eintraege] : this.teileDesObjekts(objektNr);
    this.bandMalen(teile, z0, z1, (tb) => (radieren ? tb.grund : this.e.filament), betroffen);
  }

  /** Die angeklickte Farbfläche, soweit sie im Band z0–z1 liegt (an Farbgrenzen, mit „Kanten“ auch an Knicken zu Ende) */
  ringFlaeche(t: Treffer, z0: number, z1: number): Bereich {
    const tb = t.e.tb;
    const P = tb.teil.positionen, I = tb.teil.indizes;
    const imBand = (d: number) => {
      const a = P[I[d * 3] * 3 + 2], b = P[I[d * 3 + 1] * 3 + 2], c = P[I[d * 3 + 2] * 3 + 2];
      return Math.max(a, b, c) > z0 && Math.min(a, b, c) < z1;
    };
    return this.fuellerFuer(tb).bereich(t.d, schwerpunkt(t), this.e.kanten ? THREE.MathUtils.degToRad(this.e.winkel) : null, imBand);
  }

  /** Wie viele Punkte für schrägen Ring / Streifen schon gesetzt sind und wie viele es braucht */
  get ringPunktStand(): { gesetzt: number; noetig: number } {
    return { gesetzt: this.ringPunkte.length, noetig: this.e.ringArt === 'schraeg' ? 3 : 2 };
  }

  /** Gesetzte Punkte vergessen (Werkzeug- oder Artwechsel, Esc) */
  ringPunkteVergessen() {
    if (!this.ringPunkte.length && !this.randPunkt) return;
    this.ringPunkte = [];
    if (this.randPunkt) this.ansicht.bereichEntwurfZeigen(null);
    this.randPunkt = null;
    this.ansicht.markieren(null);
  }

  /** Rand nachziehen: Anfang gesetzt? */
  get randPunktGesetzt() {
    return this.randPunkt !== null;
  }

  /** Rand nachziehen: Lässt sich der letzte Rand noch anders glätten (seitdem nichts geändert)? */
  get randAenderbar() {
    return this.randLetzter !== null && this.randLetzter.stand === this.verlauf.stand;
  }

  private get randWelle() {
    return this.e.randWelle || Infinity;
  }

  /** Rand nachziehen: Linie vom Anfang bis zur Maus zeigen, so wie der Rand danach läuft */
  private randVorschau(t: Treffer) {
    const von = this.randPunkt;
    if (!von) return;
    const l = von.e === t.e ? randLinie(this.fuellerFuer(t.e.tb), von.p, { p: [t.punkt.x, t.punkt.y, t.punkt.z], d: t.d }, this.randWelle) : '';
    // Nicht am Farbrand: nur der Anfang bleibt stehen
    this.ansicht.bereichEntwurfZeigen(von.e, [...von.p.p], typeof l === 'string' ? [] : l.punkte.flatMap((p) => [...p]));
  }

  /** Rand nachziehen: erster Klick merkt den Anfang, der zweite glättet den Rand bis dorthin */
  private randPunktSetzen(t: Treffer) {
    const p: Randpunkt = { p: [t.punkt.x, t.punkt.y, t.punkt.z], d: t.d };
    if (!this.randPunkt || this.randPunkt.e !== t.e) {
      this.ringPunkteVergessen();
      const r = randEinrasten(this.fuellerFuer(t.e.tb), p);
      if (!r) {
        this.dienste.melden('Hier ist kein Farbrand. Klick genau auf die Grenze zwischen zwei Farben.');
        return;
      }
      this.randPunkt = { e: t.e, p: r };
      this.ansicht.bereichEntwurfZeigen(t.e, [...r.p]);
      this.dienste.einstellungenGeaendert();
      return;
    }
    const a = this.randPunkt.p;
    const fehler = this.randZiehen(t.e, a, p);
    // Bei einem Fehler bleibt der Anfang stehen, nur das Ende muss neu geklickt werden
    if (fehler) this.dienste.melden(fehler);
    else this.ringPunkteVergessen();
    this.dienste.einstellungenGeaendert();
  }

  /** Rand zwischen zwei Punkten umfärben, ein Schritt für „Zurück“. Liefert den Grund, wenn es nicht geht. */
  private randZiehen(e: Netzeintrag, a: Randpunkt, b: Randpunkt): string | null {
    const tb = e.tb;
    // An der neuen Linie viermal feiner als die Dreiecke dort, damit sie glatt aussieht
    const P = tb.teil.positionen, [i0, i1, i2] = tb.ecken(b.d ?? 0);
    const kante = (u: number, v: number) => Math.hypot(P[u * 3] - P[v * 3], P[u * 3 + 1] - P[v * 3 + 1], P[u * 3 + 2] - P[v * 3 + 2]);
    const genau = Math.min(0.1, Math.max(0.01, Math.max(kante(i0, i1), kante(i1, i2), kante(i2, i0)) / 4));
    const r = randNachziehen(this.fuellerFuer(tb), a, b, this.randWelle, genau);
    if (r.fehler) return r.fehler;
    this.verlauf.beginnen();
    const betroffen: Betroffen = new Map();
    for (const { d, k } of r.aenderungen) if (this.bereich.erlaubt(tb, d)) this.aendern(tb, d, k, betroffen);
    for (const [tb2, ds] of betroffen) this.ansicht.aktualisieren(tb2, ds);
    const geaendert = this.verlauf.beenden();
    this.randLetzter = geaendert ? { e, a, b, stand: this.verlauf.stand } : null;
    if (geaendert) this.dienste.geaendert();
    return null;
  }

  /** Rand nachziehen: Glättung wählen; der eben gezogene Rand wird damit neu gezogen */
  randWelleSetzen(welle: number) {
    if (this.e.randWelle === welle) return;
    this.e.randWelle = welle;
    const l = this.randLetzter;
    if (l && this.randAenderbar && !this.randPunkt) {
      this.betroffenZeigen(this.verlauf.rueckgaengig());
      const fehler = this.randZiehen(l.e, l.a, l.b);
      if (fehler) {
        this.betroffenZeigen(this.verlauf.wiederholen());
        this.randLetzter = { ...l, stand: this.verlauf.stand };
        this.dienste.melden(fehler);
      }
    }
    this.dienste.einstellungenGeaendert();
  }

  /** Schräger Ring / Streifen: Punkt merken; mit dem letzten nötigen Punkt wird gefärbt */
  private ringPunktSetzen(t: Treffer, radieren: boolean) {
    if (this.ringPunkte.length && this.ringPunkte[0].e !== t.e) this.ringPunkte = [];
    this.ringPunkte.push({ ...t, punkt: t.punkt.clone(), normale: t.normale.clone() });
    const { noetig } = this.ringPunktStand;
    if (this.ringPunkte.length < noetig) {
      this.ansicht.markieren(this.ringPunkte.map((p) => [p.punkt.x, p.punkt.y, p.punkt.z]));
      this.dienste.einstellungenGeaendert();
      return;
    }
    const punkte = this.ringPunkte.map((p) => p.punkt);
    const letzter = this.ringPunkte[this.ringPunkte.length - 1];
    this.ringPunkte = [];
    this.ansicht.markieren(null);
    const [h0, h] = this.dienste.schichten();
    const breite = Math.max(h0, this.e.schichten * h);
    const g = this.e.ringArt === 'schraeg' ? schraegForm(punkte, breite) : streifenForm(punkte[0], punkte[1], this.e.streifenZahl, breite, this.e.streifenLaenge);
    if (!g) {
      this.dienste.melden('Die Punkte liegen auf einer Linie. Setz sie etwas weiter auseinander, rund um das Modell.');
      this.dienste.einstellungenGeaendert();
      return;
    }
    this.verlauf.beginnen();
    const betroffen: Betroffen = new Map();
    const f = (tb: TeilBemalung) => (radieren ? tb.grund : this.e.filament);
    const genau = Math.max(Math.min(h0, h) / 4, feinste(this.teileDesObjekts(letzter.e.objektNr)));
    if (this.e.nurFlaeche) {
      // Fläche je Klickpunkt (beim Streifen liegt der erste Klick oft zwischen zwei Streifen)
      for (const t of this.e.ringArt === 'schraeg' ? [letzter] : [letzter, ...this.streifenTreffer(letzter, punkte, g)]) {
        const b = this.formFlaeche(t, g);
        this.formMalen([t.e], g, f, betroffen, genau, b);
      }
    } else this.formMalen(this.teileDesObjekts(letzter.e.objektNr), g, f, betroffen, genau);
    for (const [tb, ds] of betroffen) this.ansicht.aktualisieren(tb, ds);
    if (this.verlauf.beenden()) this.dienste.geaendert();
    this.dienste.einstellungenGeaendert();
  }

  /** Streifen: Startpunkte für die Flächensuche in jedem Streifen (Dreieck auf der Klicklinie in Streifenmitte) */
  private streifenTreffer(t: Treffer, punkte: THREE.Vector3[], g: Form): Treffer[] {
    const aus: Treffer[] = [];
    const tb = t.e.tb;
    const P = tb.teil.positionen, I = tb.teil.indizes;
    const [a, b] = punkte;
    const n = this.e.streifenZahl;
    for (let i = 0; i < n; i++) {
      const m = a.clone().lerp(b, (i + 0.5) / n);
      // nächstes Dreieck (Schwerpunkt) zu m, das in der Form liegt
      let beste = -1, bestA = Infinity;
      for (let d = 0; d < tb.dreiecke; d++) {
        const x = (P[I[d * 3] * 3] + P[I[d * 3 + 1] * 3] + P[I[d * 3 + 2] * 3]) / 3;
        if (Math.abs(x - m.x) > 3) continue;
        const y = (P[I[d * 3] * 3 + 1] + P[I[d * 3 + 1] * 3 + 1] + P[I[d * 3 + 2] * 3 + 1]) / 3;
        const z = (P[I[d * 3] * 3 + 2] + P[I[d * 3 + 1] * 3 + 2] + P[I[d * 3 + 2] * 3 + 2]) / 3;
        const ab = Math.hypot(x - m.x, y - m.y, z - m.z);
        if (ab < bestA && g(x, y, z) < 0) { bestA = ab; beste = d; }
      }
      if (beste >= 0 && bestA < 3) aus.push({ e: t.e, d: beste, punkt: m, normale: t.normale });
    }
    return aus;
  }

  /** Die Farbfläche am Treffer, soweit Dreiecke die Form berühren */
  private formFlaeche(t: Treffer, g: Form): Bereich {
    const tb = t.e.tb;
    const P = tb.teil.positionen, I = tb.teil.indizes;
    const beruehrt = (d: number) => {
      let lo = Infinity, L = 0;
      for (let j = 0; j < 3; j++) {
        const v = I[d * 3 + j] * 3, w = I[d * 3 + ((j + 1) % 3)] * 3;
        lo = Math.min(lo, g(P[v], P[v + 1], P[v + 2]));
        L = Math.max(L, Math.hypot(P[v] - P[w], P[v + 1] - P[w + 1], P[v + 2] - P[w + 2]));
      }
      return lo < L;
    };
    return this.fuellerFuer(tb).bereich(t.d, schwerpunkt(t), this.e.kanten ? THREE.MathUtils.degToRad(this.e.winkel) : null, beruehrt);
  }

  /** Alles innerhalb der Form färben (Form: < 0 innen, ändert sich höchstens so schnell wie der Abstand) */
  private formMalen(teile: Netzeintrag[], g: Form, farbeFuer: (tb: TeilBemalung) => number, betroffen: Betroffen, genau: number, nur?: Bereich) {
    const pinsel = (f: number) => formPinsel(g, f, genau);
    for (const e of teile) {
      const tb = e.tb;
      const p = pinsel(farbeFuer(tb));
      const kandidaten: number[] = [];
      e.bvh.shapecast({
        intersectsBounds: (box) => {
          const c = box.getCenter(new THREE.Vector3());
          return g(c.x, c.y, c.z) - box.getSize(new THREE.Vector3()).length() / 2 < 0;
        },
        intersectsTriangle: (tri, i) => {
          const L = Math.max(tri.a.distanceTo(tri.b), tri.b.distanceTo(tri.c), tri.c.distanceTo(tri.a));
          if (Math.min(g(tri.a.x, tri.a.y, tri.a.z), g(tri.b.x, tri.b.y, tri.b.z), g(tri.c.x, tri.c.y, tri.c.z)) < L) kandidaten.push(i);
          return false;
        },
      });
      const flaeche = nur && nur.tb === tb ? new Set([...nur.ganz, ...nur.teile.keys()]) : null;
      for (const d of kandidaten) {
        if (!this.bereich.erlaubt(tb, d)) continue;
        if (nur && !flaeche?.has(d)) continue;
        const [a, b, c] = tb.ecken(d).map((v) => tb.punkt(v));
        const k = nur && tb.baeume.has(d) ? malenNurFarbe(tb.knoten(d), a, b, c, p, nur.f) : malen(tb.knoten(d), a, b, c, p);
        this.aendern(tb, d, k, betroffen);
      }
    }
  }

  /**
   * Ganze Schichten der Platte färben, ein Schritt für „Zurück“ (Farbwechsel ohne AMS: je Schicht eine
   * Farbe). Je Eintrag [von, bis, Filament] in mm Höhe.
   */
  schichtenFaerben(baender: [number, number, number][]) {
    if (baender.length === 0) return;
    this.verlauf.beginnen();
    const betroffen: Betroffen = new Map();
    const teile = [...this.ansicht.eintraege];
    for (const [z0, z1, f] of baender) this.bandMalen(teile, z0, z1, () => f, betroffen);
    for (const [tb, ds] of betroffen) this.ansicht.aktualisieren(tb, ds);
    if (this.verlauf.beenden()) this.dienste.geaendert();
  }

  /** Band zwischen z0 und z1 auf den Teilen färben (genau auf den Schichtgrenzen geteilt) */
  private bandMalen(teile: Netzeintrag[], z0: number, z1: number, farbeFuer: (tb: TeilBemalung) => number, betroffen: Betroffen, nur?: Bereich) {
    const [h0, h] = this.dienste.schichten();
    const genau = Math.max(Math.min(h0, h) / 4, feinste(teile));
    for (const e of teile) {
      const tb = e.tb;
      const f = farbeFuer(tb);
      const pinsel = bandPinsel(z0, z1, f, genau);
      const kandidaten: number[] = [];
      e.bvh.shapecast({
        intersectsBounds: (box) => box.max.z > z0 && box.min.z < z1,
        intersectsTriangle: (tri, i) => {
          const lo = Math.min(tri.a.z, tri.b.z, tri.c.z);
          const hi = Math.max(tri.a.z, tri.b.z, tri.c.z);
          if (hi > z0 && lo < z1) kandidaten.push(i);
          return false;
        },
      });
      const flaeche = nur && nur.tb === tb ? new Set([...nur.ganz, ...nur.teile.keys()]) : null;
      for (const d of kandidaten) {
        if (!this.bereich.erlaubt(tb, d)) continue;
        if (nur && !flaeche?.has(d)) continue;
        const [a, b, c] = tb.ecken(d).map((v) => tb.punkt(v));
        // Unterteilte Dreiecke am Rand der Fläche: nur die Teile in der Farbe der Fläche umfärben
        const k = nur && tb.baeume.has(d) ? malenNurFarbe(tb.knoten(d), a, b, c, pinsel, nur.f) : malen(tb.knoten(d), a, b, c, pinsel);
        this.aendern(tb, d, k, betroffen);
      }
    }
  }

  // ------------------------------------------------------------ Füllen und Pipette

  /** Nachbarschaften eines Teils (hängen nur von der Form ab, bleiben also gültig) */
  fuellerFuer(tb: TeilBemalung): Fueller {
    let f = this.fueller.get(tb);
    if (!f) this.fueller.set(tb, (f = new Fueller(tb)));
    return f;
  }

  private bereichBei(t: Treffer): Bereich {
    const fu = this.fuellerFuer(t.e.tb);
    if (this.e.fuellArt === 'teil') return fu.ganzesTeil();
    return fu.bereich(t.d, schwerpunkt(t), this.e.fuellArt === 'kante' ? THREE.MathUtils.degToRad(this.e.winkel) : null);
  }

  private fuellVorschau(t: Treffer, radieren: boolean) {
    const fu = this.fuellerFuer(t.e.tb);
    const punkt = schwerpunkt(t);
    const ziel = radieren ? t.e.tb.grund : this.e.filament;
    const schluessel = `${ziel}|${this.e.fuellArt}|${this.e.winkel}`;
    const alt = this.vorschau?.schluessel === schluessel ? this.vorschau.b : null;
    if (alt && (this.e.fuellArt === 'teil' ? alt.tb === t.e.tb : imBereich(alt, fu, t.d, punkt))) return;
    const b = this.bereichBei(t);
    this.vorschau = { b, schluessel };
    const farbe = new THREE.Color(this.dienste.farbe(ziel)).lerp(new THREE.Color(0xffffff), 0.3);
    const erlaubt = (d: number) => this.bereich.erlaubt(t.e.tb, d);
    const ganz = [...b.ganz].filter(erlaubt);
    const teile = new Map([...b.teile].filter(([d]) => erlaubt(d)));
    this.ansicht.vorschau({ e: t.e, farbe, ganz, teile });
  }

  /** Teilen: die Farbfläche unter der Maus hervorheben (sie würde abgetrennt) */
  private teilVorschau(t: Treffer) {
    const fu = this.fuellerFuer(t.e.tb);
    const punkt = schwerpunkt(t);
    const schluessel = 'teilen';
    if (this.vorschau && this.vorschau.schluessel === schluessel && imBereich(this.vorschau.b, fu, t.d, punkt)) return;
    const b = fu.bereich(t.d, punkt, null);
    this.vorschau = { b, schluessel };
    const eigen = new THREE.Color(this.dienste.farbe(b.f));
    const hell = eigen.r * 0.3 + eigen.g * 0.59 + eigen.b * 0.11 > 0.7;
    const farbe = eigen.lerp(new THREE.Color(hell ? 0x3a3f4a : 0xffffff), 0.55);
    this.ansicht.vorschau({ e: t.e, farbe, ganz: b.ganz, teile: b.teile });
  }

  /** Vorschau weg (z. B. während der Rechenkern teilt) */
  vorschauAus() {
    this.vorschau = null;
    this.ansicht.vorschau(null);
  }

  private fuellen(t: Treffer, radieren: boolean) {
    const ziel = radieren ? t.e.tb.grund : this.e.filament;
    this.ansicht.vorschau(null);
    this.vorschau = null;
    this.verlauf.beginnen();
    const betroffen: Betroffen = new Map();
    const faerben = (b: Bereich) =>
      bereichFaerben(b, ziel, (d, k) => {
        if (this.bereich.erlaubt(b.tb, d)) this.aendern(b.tb, d, k, betroffen);
      });
    faerben(this.bereichBei(t));
    if (this.e.symmetrie) {
      const gespiegelt = this.gespiegelterTreffer(t);
      if (gespiegelt) faerben(this.bereichBei(gespiegelt));
    }
    for (const [tb, ds] of betroffen) this.ansicht.aktualisieren(tb, ds);
    if (this.verlauf.beenden()) this.dienste.geaendert();
  }

  /** Nächster Punkt auf dem Objekt an der gespiegelten Stelle */
  private gespiegelterTreffer(t: Treffer): Treffer | null {
    const x = this.spiegelX(t.e.objektNr);
    const p = new THREE.Vector3(2 * x - t.punkt.x, t.punkt.y, t.punkt.z);
    let bester: Treffer | null = null;
    let abstand = Infinity;
    for (const e of this.teileDesObjekts(t.e.objektNr)) {
      const h = e.bvh.closestPointToPoint(p);
      if (!h || h.distance >= abstand) continue;
      const d = h.faceIndex;
      abstand = h.distance;
      bester = { e, d, punkt: h.point.clone(), normale: t.normale.clone() };
    }
    return bester;
  }

  filamentBei(t: Treffer): number {
    const k = t.e.tb.knoten(t.d);
    return k.k ? blattBei(k, schwerpunkt(t)).f : k.f;
  }

  /** Nach Rückgängig/Wiederholen */
  betroffenZeigen(b: Betroffen | null) {
    if (!b) return;
    this.vorschau = null;
    this.ansicht.vorschau(null);
    for (const [tb, ds] of b) this.ansicht.aktualisieren(tb, ds);
    this.dienste.geaendert();
  }
}

// ------------------------------------------------------------ Hilfen

/**
 * Feiner als so (mm) wird ein Farbrand an diesen Teilen nicht geteilt. Bis 40 cm greift das nicht; ein Modell
 * von mehreren Metern (falsche Maßeinheit in der Datei) braucht sonst so viele Dreiecke, dass der Speicher ausgeht.
 */
function feinste(teile: readonly Netzeintrag[]): number {
  let g = 0;
  for (const e of teile) {
    const P = e.tb.teil.positionen;
    const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (let i = 0; i < P.length; i++) {
      if (P[i] < lo[i % 3]) lo[i % 3] = P[i];
      if (P[i] > hi[i % 3]) hi[i % 3] = P[i];
    }
    g = Math.max(g, hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  }
  return g > 400 ? g / 8000 : 0;
}

/** Fast waagerechte oder senkrechte Linien rasten genau ein (bis 3°) */
function einrasten(von: Bildpunkt, bis: Bildpunkt): Bildpunkt {
  const dx = bis.x - von.x;
  const dy = bis.y - von.y;
  const laenge = Math.hypot(dx, dy);
  if (laenge < 1) return bis;
  const winkel = Math.atan2(dy, dx);
  const viertel = Math.round(winkel / (Math.PI / 2)) * (Math.PI / 2);
  if (Math.abs(winkel - viertel) > THREE.MathUtils.degToRad(3)) return bis;
  return { x: von.x + Math.cos(viertel) * laenge, y: von.y + Math.sin(viertel) * laenge };
}

/** Schwerpunktkoordinaten des Trefferpunkts in der Reihenfolge des Baums */
function schwerpunkt(t: Treffer): number[] {
  const tb = t.e.tb;
  const [a, b, c] = tb.ecken(t.d).map((v) => new THREE.Vector3(...tb.punkt(v)));
  const w = new THREE.Triangle(a, b, c).getBarycoord(t.punkt, new THREE.Vector3());
  return w ? [w.x, w.y, w.z] : [1 / 3, 1 / 3, 1 / 3];
}

function kandidatenInKugel(e: Netzeintrag, kugel: THREE.Sphere): number[] {
  const r: number[] = [];
  e.bvh.shapecast({
    intersectsBounds: (box) => kugel.intersectsBox(box),
    intersectsTriangle: (tri, i) => {
      if (tri.intersectsSphere(kugel)) r.push(i);
      return false;
    },
  });
  return r;
}

/** Zeigt das Dreieck zur Kamera? (nur die sichtbare Seite bemalen) */
function zeigtZu(tb: TeilBemalung, d: number, kamera: THREE.Vector3): boolean {
  const idx = tb.teil.indizes;
  const [a, b, c] = [0, 1, 2].map((k) => tb.punkt(idx[d * 3 + k]));
  const ux = b[0] - a[0],
    uy = b[1] - a[1],
    uz = b[2] - a[2];
  const vx = c[0] - a[0],
    vy = c[1] - a[1],
    vz = c[2] - a[2];
  const nx = uy * vz - uz * vy,
    ny = uz * vx - ux * vz,
    nz = ux * vy - uy * vx;
  const sx = (a[0] + b[0] + c[0]) / 3,
    sy = (a[1] + b[1] + c[1]) / 3,
    sz = (a[2] + b[2] + c[2]) / 3;
  return nx * (kamera.x - sx) + ny * (kamera.y - sy) + nz * (kamera.z - sz) > 0;
}

const _dreieck = new THREE.Triangle();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _n = new THREE.Vector3();

export function kugelPinsel(mitte: THREE.Vector3, r: number, f: number): Pinsel {
  const r2 = r * r;
  const grenze = THREE.MathUtils.clamp(r / 6, 0.08, 0.5);
  const abstand2 = (p: Ecke) => (p[0] - mitte.x) ** 2 + (p[1] - mitte.y) ** 2 + (p[2] - mitte.z) ** 2;
  return {
    f,
    lage(a, b, c) {
      const ina = abstand2(a) <= r2,
        inb = abstand2(b) <= r2,
        inc = abstand2(c) <= r2;
      if (ina && inb && inc) return INNEN;
      if (ina || inb || inc) return RAND;
      _dreieck.set(_a.fromArray(a as number[]), _b.fromArray(b as number[]), _c.fromArray(c as number[]));
      _dreieck.closestPointToPoint(mitte, _n);
      return _n.distanceToSquared(mitte) > r2 ? AUSSEN : RAND;
    },
    teilen: (a, b, c) => langeSeiten(a, b, c, grenze),
    innen: (a, b, c) =>
      ((a[0] + b[0] + c[0]) / 3 - mitte.x) ** 2 + ((a[1] + b[1] + c[1]) / 3 - mitte.y) ** 2 + ((a[2] + b[2] + c[2]) / 3 - mitte.z) ** 2 <= r2,
  };
}

/** Richtungen der eckigen Spitze (Länge 1): rechts und oben auf dem Bildschirm, Blick in die Szene */
export interface Achsen {
  rechts: THREE.Vector3;
  oben: THREE.Vector3;
  blick: THREE.Vector3;
}

/** Eckige Spitze: so tief (in Radien) greift sie entlang des Blicks vor und hinter die Mitte */
export const QUADER_TIEFE = 1.5;
/** Radius der Kugel um den Quader (in Radien) */
export const QUADER_HUELLE = Math.sqrt(2 + QUADER_TIEFE * QUADER_TIEFE);

/**
 * Eckiger Pinsel: ein Quader um `mitte`, auf dem Bildschirm ein Quadrat mit Kantenlänge
 * 2r, entlang des Blicks QUADER_TIEFE·r tief nach vorn und hinten.
 */
export function quaderPinsel(mitte: THREE.Vector3, r: number, achsen: Achsen, f: number): Pinsel {
  const grenze = THREE.MathUtils.clamp(r / 6, 0.08, 0.5);
  const A = [achsen.rechts, achsen.oben, achsen.blick];
  const halb = [r, r, r * QUADER_TIEFE];
  const koord = (p: Ecke, i: number) => (p[0] - mitte.x) * A[i].x + (p[1] - mitte.y) * A[i].y + (p[2] - mitte.z) * A[i].z;
  const drin = (p: Ecke) => Math.abs(koord(p, 0)) <= halb[0] && Math.abs(koord(p, 1)) <= halb[1] && Math.abs(koord(p, 2)) <= halb[2];
  return {
    f,
    lage(a, b, c) {
      const ina = drin(a),
        inb = drin(b),
        inc = drin(c);
      if (ina && inb && inc) return INNEN;
      if (ina || inb || inc) return RAND;
      // Trennt eine Achse des Quaders oder die Ebene des Dreiecks? Sonst vorsichtshalber Rand
      for (let i = 0; i < 3; i++) {
        const ka = koord(a, i),
          kb = koord(b, i),
          kc = koord(c, i);
        if (Math.min(ka, kb, kc) > halb[i] || Math.max(ka, kb, kc) < -halb[i]) return AUSSEN;
      }
      const ux = b[0] - a[0],
        uy = b[1] - a[1],
        uz = b[2] - a[2];
      const vx = c[0] - a[0],
        vy = c[1] - a[1],
        vz = c[2] - a[2];
      const nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx;
      const abstand = Math.abs(nx * (a[0] - mitte.x) + ny * (a[1] - mitte.y) + nz * (a[2] - mitte.z));
      let reichweite = 0;
      for (let i = 0; i < 3; i++) reichweite += halb[i] * Math.abs(nx * A[i].x + ny * A[i].y + nz * A[i].z);
      return abstand > reichweite ? AUSSEN : RAND;
    },
    teilen: (a, b, c) => langeSeiten(a, b, c, grenze),
    innen: (a, b, c) => drin([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]),
  };
}

export function bandPinsel(z0: number, z1: number, f: number, genau: number): Pinsel {
  return {
    f,
    lage(a, b, c) {
      const lo = Math.min(a[2], b[2], c[2]);
      const hi = Math.max(a[2], b[2], c[2]);
      if (lo >= z0 && hi <= z1) return INNEN;
      if (hi <= z0 || lo >= z1) return AUSSEN;
      return RAND;
    },
    teilen: (a, b, c) => (Math.abs(b[2] - c[2]) > genau ? 1 : 0) | (Math.abs(c[2] - a[2]) > genau ? 2 : 0) | (Math.abs(a[2] - b[2]) > genau ? 4 : 0),
    innen(a, b, c) {
      const z = (a[2] + b[2] + c[2]) / 3;
      return z > z0 && z < z1;
    },
  };
}

