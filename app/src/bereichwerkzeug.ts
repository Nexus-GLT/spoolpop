// Werkzeug „Bereich“: Punkte aufs Modell klicken, die Linie läuft über die Oberfläche;
// ein Klick auf den ersten Punkt (oder Enter) schließt den Bereich. Dann lässt er sich
// färben, heben oder senken (harte oder weiche Kante), glätten und abtrennen. Pinsel,
// Füllen und Formen wirken, solange er besteht, nur darin (abschaltbar).
//
// Der Bereich gehört zum Netz (eine Marke je Dreieck in der Formung, siehe formen.ts) und
// geht mit Rückgängig/Wiederholen mit.

import * as THREE from 'three';
import type { Ansicht, Bildpunkt, Netzeintrag, Treffer } from './ansicht.ts';
import { blatt } from './baum.ts';
import type { TeilBemalung, Verlauf } from './bemalung.ts';
import { bereichBilden, bereichDurchstossen, linieZeigen, type Klickpunkt } from './bereich.ts';
import { magnetWeg } from './magnet.ts';
import { ruhigerWeg, zackenWeg } from './umranden.ts';
import type { Aenderung, Formstand, Formung, Hub, NeuFuellung, V3 } from './formen.ts';
import type { Bewegung } from './gegenstueck.ts';
import type { Formwerkzeug } from './formwerkzeug.ts';
import type { Fuellart } from './fuellung.ts';
import type { Schichteinteilung } from './schichtautomatik.ts';
import { Reparatur, type Anlass, type VorschlagArt } from './vorschlaege.ts';

export type Kante = 'hart' | 'weich';
/** Extrudieren: alle Punkte in eine Richtung (gerade) oder jeder entlang seiner Fläche */
export type HubRichtung = 'gerade' | 'flaeche';
/** Größte Tiefe beim Extrudieren in mm (eingetippt; der Regler geht bis 20) */
export const HUB_GRENZE = 100;

export interface BereichDienste {
  melden(text: string): void;
  /** Erfolg melden (grüne Meldung) */
  gutMelden(text: string): void;
  /** Bereich entstanden, geändert oder weg (Anzeige links) */
  bereichGeaendert(): void;
  /** Bemalung geändert (Statistik, Titel, Knöpfe) */
  bemalt(): void;
}

/** Abstand in Bildpunkten, ab dem ein Klick den ersten Punkt trifft */
const FANG = 12;

/** Gebogene Linie zwischen zwei Punkten */
interface Bogen {
  scheitel: Klickpunkt;
  zwischen: Klickpunkt[];
}

/**
 * Kreisbogen von a über m nach b (Bildschirm): Punkte dazwischen (ohne a und b), etwa alle
 * `schritt` Bildpunkte. null, wenn die drei fast auf einer Geraden liegen (dann gerade).
 */
export function bogenPunkte(a: Bildpunkt, m: Bildpunkt, b: Bildpunkt, schritt = 10): Bildpunkt[] | null {
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
  const sehne = Math.hypot(b.x - a.x, b.y - a.y);
  // Abstand der Mitte von der Sehne: unter 3 Bildpunkten bleibt die Linie gerade
  const hoehe = sehne > 0 ? Math.abs((b.x - a.x) * (m.y - a.y) - (b.y - a.y) * (m.x - a.x)) / sehne : 0;
  if (Math.abs(d) < 1e-9 || hoehe < 3) return null;
  const q = (p: Bildpunkt) => p.x * p.x + p.y * p.y;
  const cx = (q(a) * (m.y - b.y) + q(m) * (b.y - a.y) + q(b) * (a.y - m.y)) / d;
  const cy = (q(a) * (b.x - m.x) + q(m) * (a.x - b.x) + q(b) * (m.x - a.x)) / d;
  const r = Math.hypot(a.x - cx, a.y - cy);
  const w = (p: Bildpunkt) => Math.atan2(p.y - cy, p.x - cx);
  const wa = w(a);
  // Winkel von a aus gemessen, in Drehrichtung über m nach b
  const norm = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  let wm = norm(w(m) - wa);
  let wb = norm(w(b) - wa);
  let richtung = 1;
  if (wm > wb) {
    richtung = -1;
    wm = 2 * Math.PI - wm;
    wb = 2 * Math.PI - wb;
  }
  const n = Math.min(60, Math.max(3, Math.ceil((wb * r) / schritt)));
  const aus: Bildpunkt[] = [];
  for (let i = 1; i < n; i++) {
    const t = wa + richtung * (wb * i) / n;
    aus.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) });
  }
  return aus;
}

export class Bereichwerkzeug {
  /** Teil mit dem markierten Bereich */
  tb: TeilBemalung | null = null;
  /** Pinsel, Füllen und Formen nur im Bereich */
  nurImBereich = true;
  /** Markierung bleibt beim Wechsel zu Pinsel, Ring, Füllen und Formen („Darin malen“) */
  mitnehmen = false;
  /** Heben/Senken */
  kante: Kante = 'hart';
  richtung: HubRichtung = 'gerade';
  uebergang = 4;
  /** Höhe der laufenden Vorschau */
  hoehe = 0;
  /** Größe des Bereichs (für die Anzeige) */
  info: { dreiecke: number; flaeche: number } | null = null;
  /** Neu füllen: Art und Spannung (0 = ganz glatt, 1 = wie flach) */
  fuellart: Fuellart = 'glatt';
  spannung = 0;

  private punkte: Klickpunkt[] = [];
  /** Magnet-Strich: Linie zwischen zwei Klicks läuft an Farbgrenzen und Knicken entlang */
  magnet = true;
  /** Vom Magnet eingefügte Zwischenpunkte (Nummern in `punkte`; ohne Griff, Rücktaste nimmt sie mit) */
  private zwischen = new Set<number>();
  /** Der geschlossene Bereich wurde mit Magnet umrandet: beim Färben fallen überstehende Zacken weg */
  private amFarbrand = false;
  /** Vorschau des Magnet-Wegs (zuletzt gerechnet für diese Ecke) */
  private magnetVorschau: { schluessel: string; xyz: number[] } | null = null;
  /** Linie vom vorigen zu jedem Punkt (xyz, zum Zeigen) */
  private strecken: number[][] = [];
  /**
   * Gebogene Linien („Rundung zwischen zwei Punkten“): Schlüssel = Nummer des Endpunkts der Linie
   * (0 = die schließende Linie vom letzten zum ersten Punkt). Scheitel = gezogene Mitte, zwischen =
   * Punkte auf dem Bogen (auf die Oberfläche gelegt).
   */
  private boegen = new Map<number, Bogen>();
  private e: Netzeintrag | null = null;
  private schweben: { t: Treffer; p: Bildpunkt } | null = null;
  private hub: { f: Formung; e: Netzeintrag; hub: Hub } | null = null;
  /**
   * Laufende Vorschau von „Neu füllen“ (Art und Spannung lassen sich noch umstellen) oder von den
   * Reparatur-Vorschlägen (nf null: gerade steht keine Füllung im Netz)
   */
  private fuell: { f: Formung; e: Netzeintrag; nf: NeuFuellung | null } | null = null;
  /** „Heile Stelle übertragen“ rechnet gerade */
  private quelleLaeuft = false;
  /** Stempel: Umriss am Mauszeiger und Umriss der übertragenen Stelle (xyz je Umriss) */
  private stempelSchwebend: number[][] = [];
  private stempelAktuell: number[][] = [];
  /** Stempel: gesammeltes Feinschieben (mm im Bereich) und Drehen (Bogenmaß), das noch gerechnet wird */
  private schieben: { d: V3; winkel: number } | null = null;
  private schiebenUhr: ReturnType<typeof setTimeout> | null = null;
  /** Zuletzt geschlossener Bereich: seine Punkte lassen sich noch verschieben, solange das Schließen der letzte Schritt ist */
  private geschlossen: { tb: TeilBemalung; punkte: Klickpunkt[]; boegen: Map<number, Bogen>; nachher: Formstand } | null = null;
  /** Der Entwurf ist ein wieder geöffneter Bereich (Linie zum ersten Punkt zeigen, nach dem Ziehen wieder schließen) */
  private wiederOffen = false;
  /** Punkt, der gerade gezogen wird */
  private gezogen: { i: number; hoehe: number } | null = null;
  /** Fixierte Punkte (Rechtsklick): lassen sich nicht verschieben */
  private fix = new Set<number>();
  /** Werkzeug „Bereich“ gewählt (dann zeigen sich die Punkte des geschlossenen Bereichs als Griffe) */
  private aktiv = false;
  private ansicht: Ansicht;
  private verlauf: Verlauf;
  private form: Formwerkzeug;
  private dienste: BereichDienste;

  constructor(ansicht: Ansicht, verlauf: Verlauf, form: Formwerkzeug, dienste: BereichDienste) {
    this.ansicht = ansicht;
    this.verlauf = verlauf;
    this.form = form;
    this.dienste = dienste;
  }

  /** Werden gerade Punkte gesetzt? */
  get entwurf(): number {
    return this.punkte.length;
  }

  /** Gibt es einen markierten Bereich? */
  get da(): boolean {
    return this.info !== null;
  }

  /** Läuft eine Vorschau beim Heben? */
  get hebtGerade(): boolean {
    return this.hub !== null;
  }

  /** Läuft eine Vorschau von „Neu füllen“? */
  get fuelltGerade(): boolean {
    return this.fuell !== null;
  }

  private get f(): Formung | null {
    return this.tb ? this.form.formungFuer(this.tb) : null;
  }

  // ------------------------------------------------------------ Pinsel nur im Bereich

  /** Darf auf Dreieck d dieses Teils gemalt/geformt werden? */
  erlaubt(tb: TeilBemalung, d: number): boolean {
    if (!this.nurImBereich || !this.da) return true;
    return tb === this.tb && this.f!.maske[d] === 1;
  }

  /** Darf auf diesem Teil überhaupt gemalt/geformt werden? */
  teilErlaubt(tb: TeilBemalung): boolean {
    return !this.nurImBereich || !this.da || tb === this.tb;
  }

  nurImBereichSetzen(an: boolean) {
    this.nurImBereich = an;
    this.maskeAnFormungen();
  }

  private maskeAnFormungen() {
    const f = this.f;
    if (f) f.nurMaske = this.nurImBereich && this.da;
  }

  // ------------------------------------------------------------ Punkte setzen

  /** Klick aufs Modell (ohne Ziehen) */
  klick(t: Treffer, p: Bildpunkt, umschalt = false) {
    // „Heile Stelle übertragen“: der Klick wählt die heile Stelle, statt einen neuen Bereich zu beginnen
    if (this.stempelAn) {
      this.quelleWaehlen(t, umschalt);
      return;
    }
    this.festmachen();
    if (this.punkte.length >= 3 && this.amErsten(p)) {
      this.schliessen();
      return;
    }
    if (this.e && t.e !== this.e) {
      this.dienste.melden('Alle Punkte eines Bereichs müssen auf demselben Teil liegen. „Abbrechen“ verwirft die Punkte.');
      return;
    }
    if (!this.punkte.length) this.fix.clear();
    this.e = t.e;
    const neu: Klickpunkt = { d: t.d, p: [t.punkt.x, t.punkt.y, t.punkt.z], auge: this.auge(t.e) };
    if (this.magnet) this.magnetEinfuegen(t.e, neu);
    const vorher = this.punkte[this.punkte.length - 1];
    this.strecken.push(vorher ? linieZeigen(this.form.formungFuer(t.e.tb), vorher, neu, neu.auge) : []);
    this.punkte.push(neu);
    this.entwurfZeigen();
    this.dienste.bereichGeaendert();
  }

  /** Maus über dem Modell (ohne Taste): Vorschau der nächsten Linie */
  schwebenUeber(t: Treffer | null, p: Bildpunkt | null) {
    if (this.stempelAn) {
      this.stempelSchweben(t);
      return;
    }
    const vorher = this.schweben;
    this.schweben = t && p && t.e === this.e ? { t, p } : null;
    if (this.punkte.length && (vorher || this.schweben)) this.entwurfZeigen();
  }

  /** Rücktaste: letzten Punkt weg. true, wenn einer da war. */
  zurueck(): boolean {
    if (!this.punkte.length) return false;
    do {
      this.punkte.pop();
      this.strecken.pop();
      this.fix.delete(this.punkte.length);
      this.boegen.delete(this.punkte.length);
      this.zwischen.delete(this.punkte.length);
    } while (this.punkte.length && this.zwischen.has(this.punkte.length - 1));
    if (!this.punkte.length) this.e = null;
    this.entwurfZeigen();
    this.dienste.bereichGeaendert();
    return true;
  }

  /** Esc: Punkte verwerfen. true, wenn welche da waren. */
  verwerfen(): boolean {
    if (!this.punkte.length) return false;
    this.punkte = [];
    this.zwischen.clear();
    this.fix.clear();
    this.strecken = [];
    this.boegen = new Map();
    this.e = null;
    this.schweben = null;
    this.wiederOffen = false;
    this.gezogen = null;
    this.ansicht.bereichEntwurfZeigen(null);
    this.griffeZeigen();
    this.dienste.bereichGeaendert();
    return true;
  }

  // ------------------------------------------------------------ Punkte verschieben

  /** Werkzeug gewählt oder abgewählt */
  aktivSetzen(an: boolean) {
    this.aktiv = an;
    if (!this.punkte.length) this.griffeZeigen();
  }

  /** Lassen sich die Punkte des geschlossenen Bereichs noch verschieben? */
  private get griffeDa(): boolean {
    const g = this.geschlossen;
    return !!g && g.tb === this.tb && this.verlauf.istLetzterForm(g.nachher) && this.ansicht.eintragFuer(g.tb) !== null;
  }

  /** Punkte des geschlossenen Bereichs als Griffe zeigen (nur ohne Entwurf, solange sie verschiebbar sind) */
  private griffeZeigen() {
    if (this.punkte.length) return;
    const g = this.geschlossen;
    if (!this.aktiv || !g || !this.griffeDa) {
      this.ansicht.bereichEntwurfZeigen(null);
      return;
    }
    const e = this.ansicht.eintragFuer(g.tb);
    this.ansicht.bereichEntwurfZeigen(e, g.punkte.flatMap((k) => [...k.p]), [], false, this.fix, e ? this.mittenVon(e, g.punkte, g.boegen, true) : []);
  }

  /** Lage der Mitten-Griffe (xyz je Linie, in der Reihenfolge der Endpunkte 1, 2, …, dann 0) */
  private mittenVon(e: Netzeintrag, punkte: Klickpunkt[], boegen: Map<number, Bogen>, zu: boolean): number[] {
    const aus: number[] = [];
    const n = punkte.length;
    for (const j of this.linienNummern(n, zu)) {
      const b = boegen.get(j);
      if (b) {
        aus.push(...b.scheitel.p);
        continue;
      }
      const a = this.aufBildschirm(e, punkte[(j + n - 1) % n].p);
      const z = this.aufBildschirm(e, punkte[j].p);
      // Zu kurze Linien bekommen keinen Mitten-Griff (er läge auf den Punkten)
      if (Math.hypot(a.x - z.x, a.y - z.y) < 3 * FANG) {
        aus.push(NaN, NaN, NaN);
        continue;
      }
      const t = this.ansicht.treffer((a.x + z.x) / 2, (a.y + z.y) / 2);
      if (t && t.e === e) aus.push(t.punkt.x, t.punkt.y, t.punkt.z);
      else aus.push(NaN, NaN, NaN);
    }
    return aus;
  }

  /** Nummern der Linien (Endpunkt), 0 = schließende Linie */
  private linienNummern(n: number, zu: boolean): number[] {
    const l: number[] = [];
    for (let j = 1; j < n; j++) l.push(j);
    if (zu && n >= 3) l.push(0);
    return l;
  }

  /** Bogen der Linie j neu legen: Kreis durch die beiden Endpunkte und den Scheitel (wie gerade zu sehen) */
  private bogenLegen(e: Netzeintrag, punkte: Klickpunkt[], j: number, scheitel: Klickpunkt): Bogen | null {
    const n = punkte.length;
    const a = this.aufBildschirm(e, punkte[(j + n - 1) % n].p);
    const b = this.aufBildschirm(e, punkte[j].p);
    const m = this.aufBildschirm(e, scheitel.p);
    const liste = bogenPunkte(a, m, b);
    if (!liste) return null;
    const auge = this.auge(e);
    const zwischen: Klickpunkt[] = [];
    for (const q of liste) {
      const t = this.ansicht.treffer(q.x, q.y);
      if (t && t.e === e) zwischen.push({ d: t.d, p: [t.punkt.x, t.punkt.y, t.punkt.z], auge });
    }
    return { scheitel, zwischen };
  }

  /** Linie zum Punkt j (vom vorigen, j = 0: vom letzten), mit Bogen, falls gebogen */
  private streckeFuer(j: number): number[] {
    const e = this.e;
    const n = this.punkte.length;
    if (!e || n < 2) return [];
    const f = this.form.formungFuer(e.tb);
    const von = this.punkte[(j + n - 1) % n];
    const bis = this.punkte[j];
    const kette = [von, ...(this.boegen.get(j)?.zwischen ?? []), bis];
    const linie: number[] = [];
    for (let k = 1; k < kette.length; k++) {
      const s = linieZeigen(f, kette[k - 1], kette[k], kette[k].auge);
      linie.push(...(linie.length ? s.slice(3) : s));
    }
    return linie;
  }

  /** Alle Punkte des Bereichs mit den Punkten auf den Bögen, in Umlaufreihenfolge */
  private allePunkte(): Klickpunkt[] {
    const n = this.punkte.length;
    const aus: Klickpunkt[] = [];
    for (let i = 0; i < n; i++) {
      aus.push(this.punkte[i]);
      const b = this.boegen.get((i + 1) % n);
      if (b) aus.push(...b.zwischen);
    }
    return aus;
  }

  /** Welcher Punkt liegt unter der Maus? (Entwurf oder Griffe des geschlossenen Bereichs) */
  griffBei(p: Bildpunkt, mitMitten = true): number | null {
    let e: Netzeintrag | null = this.e;
    let punkte = this.punkte;
    let boegen = this.boegen;
    let zu = this.wiederOffen;
    if (!punkte.length) {
      if (!this.aktiv || !this.griffeDa) return null;
      e = this.ansicht.eintragFuer(this.geschlossen!.tb);
      punkte = this.geschlossen!.punkte;
      boegen = this.geschlossen!.boegen;
      zu = true;
    }
    if (!e) return null;
    let beste: number | null = null;
    let bestAbstand = FANG * 0.8;
    punkte.forEach((k, i) => {
      const q = this.aufBildschirm(e!, k.p);
      const a = Math.hypot(q.x - p.x, q.y - p.y);
      if (a < bestAbstand) {
        bestAbstand = a;
        beste = i;
      }
    });
    if (beste !== null || !mitMitten) return beste;
    // Mitten-Griffe der Linien: −(j + 1) für die Linie zum Punkt j
    const mitten = this.mittenVon(e, punkte, boegen, zu);
    const nummern = this.linienNummern(punkte.length, zu);
    nummern.forEach((j, k) => {
      const x = mitten[k * 3];
      if (!Number.isFinite(x)) return;
      const q = this.aufBildschirm(e!, [x, mitten[k * 3 + 1], mitten[k * 3 + 2]]);
      const a = Math.hypot(q.x - p.x, q.y - p.y);
      if (a < bestAbstand) {
        bestAbstand = a;
        beste = -(j + 1);
      }
    });
    return beste;
  }

  /**
   * Ziehen eines Punkts beginnt. Bei einem geschlossenen Bereich wird das Schließen
   * zurückgenommen (der Bereich ist wieder Entwurf) und nach dem Loslassen neu geschlossen.
   * false, wenn es nicht geht.
   */
  ziehenBeginnen(i: number): boolean {
    if (i >= 0 && this.fix.has(i)) {
      this.dienste.melden('Dieser Punkt ist fixiert. Rechtsklick auf den Punkt löst ihn wieder.');
      return false;
    }
    if (this.punkte.length) {
      this.gezogen = { i, hoehe: 0 };
      return true;
    }
    const g = this.geschlossen;
    if (!g || !this.griffeDa) return false;
    // Eine laufende Vorschau beim Heben kommt nach dem neuen Schließen wieder
    const hoehe = this.hub ? this.hoehe : 0;
    if (this.hub) this.hebenVerwerfen();
    // Eine Vorschau von „Neu füllen“ fällt weg (der Bereich ändert sich)
    if (this.fuell) this.fuellVerwerfen();
    this.verlauf.rueckgaengig();
    this.dienste.bemalt();
    const e = this.ansicht.eintragFuer(g.tb);
    if (!e) return false;
    this.geschlossen = null;
    this.zwischen.clear();
    this.e = e;
    this.punkte = g.punkte.map((k) => ({ d: k.d, p: [...k.p] as V3, auge: k.auge }));
    this.boegen = new Map(g.boegen);
    this.wiederOffen = true;
    this.strecken = this.punkte.map((_, j) => (j ? this.streckeFuer(j) : []));
    this.gezogen = { i, hoehe };
    this.entwurfZeigen();
    this.dienste.bereichGeaendert();
    return true;
  }

  /** Rechtsklick: Punkt unter der Maus fixieren oder lösen. true = da war ein Punkt. */
  fixUmschalten(p: Bildpunkt): boolean {
    const i = this.griffBei(p);
    if (i === null) return false;
    if (i < 0) {
      // Rechtsklick auf die Mitte einer gebogenen Linie: wieder gerade
      this.geradeMachen(-i - 1);
      return true;
    }
    if (this.fix.has(i)) this.fix.delete(i);
    else this.fix.add(i);
    if (this.punkte.length) this.entwurfZeigen();
    else this.griffeZeigen();
    return true;
  }

  /** Teil, auf dem gerade Punkte gesetzt werden (null = noch keiner) */
  get teil(): Netzeintrag | null {
    return this.e;
  }

  /** Gezogener Punkt (oder Mitte einer Linie) folgt der Maus (nur auf demselben Teil) */
  ziehen(t: Treffer | null) {
    const z = this.gezogen;
    const e = this.e;
    if (!z || !e || !t || t.e !== e) return;
    const k: Klickpunkt = { d: t.d, p: [t.punkt.x, t.punkt.y, t.punkt.z], auge: this.auge(e) };
    const n = this.punkte.length;
    if (z.i < 0) {
      // Mitte gezogen: die Linie wird ein Bogen durch diesen Punkt
      const j = -z.i - 1;
      const b = this.bogenLegen(e, this.punkte, j, k);
      if (b) this.boegen.set(j, b);
      else this.boegen.delete(j);
      if (j > 0) this.strecken[j] = this.streckeFuer(j);
      this.entwurfZeigen();
      return;
    }
    this.punkte[z.i] = k;
    // Bögen an diesem Punkt gehen mit (Scheitel bleibt)
    for (const j of [z.i, (z.i + 1) % n]) {
      const b = this.boegen.get(j);
      if (!b) continue;
      const neu = this.bogenLegen(e, this.punkte, j, b.scheitel);
      if (neu) this.boegen.set(j, neu);
      else this.boegen.delete(j);
    }
    if (z.i > 0) this.strecken[z.i] = this.streckeFuer(z.i);
    if (z.i + 1 < n) this.strecken[z.i + 1] = this.streckeFuer(z.i + 1);
    this.entwurfZeigen();
  }

  /** Linie zum Punkt j wieder gerade */
  private geradeMachen(j: number) {
    if (this.punkte.length) {
      if (!this.boegen.delete(j)) return;
      if (j > 0) this.strecken[j] = this.streckeFuer(j);
      this.entwurfZeigen();
      return;
    }
    // Geschlossener Bereich: wieder öffnen, gerade machen, neu schließen
    const g = this.geschlossen;
    if (!g || !g.boegen.has(j) || !this.ziehenBeginnen(-(j + 1))) return;
    this.gezogen = null;
    this.boegen.delete(j);
    this.schliessen();
    this.dienste.bereichGeaendert();
  }

  /** Punkt losgelassen: ein wieder geöffneter Bereich wird neu geschlossen */
  ziehenEnde() {
    const z = this.gezogen;
    this.gezogen = null;
    if (!z || !this.wiederOffen) return;
    if (this.schliessen() && z.hoehe && this.da) this.heben(z.hoehe);
    this.dienste.bereichGeaendert();
  }

  /** Wird gerade ein Punkt gezogen? */
  get ziehtPunkt(): boolean {
    return this.gezogen !== null;
  }

  private auge(e: Netzeintrag): V3 {
    const a = this.ansicht.kameraLokal().sub(e.pick.position);
    return [a.x, a.y, a.z];
  }

  private aufBildschirm(e: Netzeintrag, p: V3): Bildpunkt {
    return this.ansicht.aufBildschirm(p[0] + e.pick.position.x, p[1] + e.pick.position.y, p[2] + e.pick.position.z);
  }

  private amErsten(p: Bildpunkt): boolean {
    if (!this.e || !this.punkte.length) return false;
    const q = this.aufBildschirm(this.e, this.punkte[0].p);
    return Math.hypot(q.x - p.x, q.y - p.y) < FANG;
  }

  /** Magnet-Weg; null, wenn er ein großer Umweg wäre (dann gerade, sonst wandert die Linie über Falten davon) */
  private magnetOhneUmweg(f: Formung, von: { d: number; p: V3 }, nach: { d: number; p: V3 }): number[] | null {
    const weg = magnetWeg(f, von, nach);
    if (!weg) return null;
    const lage = (v: number): V3 => [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
    const abstand = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    let l = 0;
    for (let i = 1; i < weg.length; i++) l += abstand(lage(weg[i]), lage(weg[i - 1]));
    // Zackige Ränder sind über die Dreieckskanten bis zu 1,5-mal so lang wie die ruhige Linie
    return l > 3 * abstand(von.p, nach.p) + 3 ? null : weg;
  }

  /** Magnet: Zwischenpunkte vom letzten Punkt bis `ziel` einfügen (an Farbgrenzen und Knicken entlang) */
  private magnetEinfuegen(e: Netzeintrag, ziel: Klickpunkt) {
    const vorher = this.punkte[this.punkte.length - 1];
    if (!vorher) return;
    const f = this.form.formungFuer(e.tb);
    const weg = this.magnetOhneUmweg(f, vorher, ziel);
    if (!weg) return;
    for (const z of ruhigerWeg(f, weg, vorher.p, ziel.p)) {
      const k: Klickpunkt = { d: z.d, p: z.p, auge: ziel.auge };
      const davor = this.punkte[this.punkte.length - 1];
      this.strecken.push(linieZeigen(f, davor, k, k.auge));
      this.zwischen.add(this.punkte.length);
      this.punkte.push(k);
    }
    this.magnetVorschau = null;
  }

  /** Magnet-Vorschau: Weg als Linie (xyz), gemerkt je Zielecke */
  private magnetLinie(f: Formung, von: { d: number; p: V3 }, nach: { d: number; p: V3 }): number[] | null {
    const schluessel = `${von.p.join()}|${nach.d}`;
    if (this.magnetVorschau?.schluessel === schluessel) return this.magnetVorschau.xyz;
    const weg = this.magnetOhneUmweg(f, von, nach);
    if (!weg) return null;
    const xyz = [...von.p];
    for (const z of ruhigerWeg(f, weg, von.p, nach.p)) xyz.push(...z.p);
    xyz.push(...nach.p);
    this.magnetVorschau = { schluessel, xyz };
    return xyz;
  }

  private entwurfZeigen() {
    const e = this.e;
    if (!e || !this.punkte.length) {
      this.ansicht.bereichEntwurfZeigen(null);
      return;
    }
    const f = this.form.formungFuer(e.tb);
    const punkte = this.punkte.flatMap((k) => [...k.p]);
    const linie: number[] = [];
    for (let i = 1; i < this.punkte.length; i++) {
      const strecke = this.strecken[i];
      linie.push(...(linie.length ? strecke.slice(3) : strecke));
    }
    const s = this.gezogen ? null : this.schweben;
    let hell = false;
    if (this.wiederOffen && this.punkte.length >= 3) {
      // Wieder geöffneter Bereich: die Linie zum ersten Punkt gehört dazu
      const strecke = this.streckeFuer(0);
      linie.push(...(linie.length ? strecke.slice(3) : strecke));
    } else if (s) {
      hell = this.punkte.length >= 3 && this.amErsten(s.p);
      const ziel = hell ? this.punkte[0] : { d: s.t.d, p: [s.t.punkt.x, s.t.punkt.y, s.t.punkt.z] as V3 };
      const letzter = this.punkte[this.punkte.length - 1];
      const strecke = (this.magnet && this.magnetLinie(f, letzter, ziel)) || linieZeigen(f, letzter, ziel, this.auge(e));
      linie.push(...(linie.length ? strecke.slice(3) : strecke));
    }
    // Zwischenpunkte des Magnets ohne Griff zeigen
    const sichtbar = this.zwischen.size ? this.punkte.flatMap((k, i) => (this.zwischen.has(i) ? [] : [...k.p])) : punkte;
    const fix = this.zwischen.size ? new Set([...this.fix].map((i) => i - [...this.zwischen].filter((z) => z < i).length)) : this.fix;
    this.ansicht.bereichEntwurfZeigen(e, sichtbar, linie, hell, fix, this.zwischen.size ? [] : this.mittenVon(e, this.punkte, this.boegen, this.wiederOffen));
  }

  /** Bereich schließen (Klick auf den ersten Punkt oder Enter) */
  schliessen(): boolean {
    const e = this.e;
    if (!e || this.punkte.length === 0) return false;
    if (this.punkte.length < 3) {
      this.dienste.melden('Für einen Bereich braucht es mindestens drei Punkte.');
      return true;
    }
    this.festmachen();
    // Auch die Linie zurück zum ersten Punkt folgt dem Farbrand
    if (!this.wiederOffen) {
      if (this.magnet && !this.boegen.has(0)) this.magnetEinfuegen(e, this.punkte[0]);
      this.amFarbrand = this.zwischen.size > 0;
    }
    const tb = e.tb;
    const f = this.form.formungFuer(tb);
    if (e.form !== f || e.formPuffer !== f.puffer) this.ansicht.formVerbinden(e, f);
    const alle = this.allePunkte();
    const augen = alle.map((_, i) => (i + 1 < alle.length ? alle[i + 1].auge : this.auge(e)));
    const r = bereichBilden(f, alle, augen, this.innen(e, alle));
    if (typeof r === 'string') {
      this.dienste.melden(r);
      return true;
    }
    // Ein Bereich auf einem anderen Teil fällt weg
    if (this.tb && this.tb !== tb) {
      const alt = this.form.formungFuer(this.tb);
      alt.maske.fill(0);
      alt.nurMaske = false;
    }
    const punkte = this.punkte;
    const boegen = this.boegen;
    this.punkte = [];
    this.zwischen.clear();
    this.ansicht.spurVergessen();
    this.strecken = [];
    this.boegen = new Map();
    this.e = null;
    this.schweben = null;
    this.wiederOffen = false;
    this.geschlossen = { tb, punkte, boegen, nachher: r.schritt.nachher };
    this.ansicht.bereichEntwurfZeigen(null);
    this.ansicht.formAktualisieren(e, f, r.a);
    this.ansicht.suchbaumFertig(e);
    this.verlauf.formGeaendert(tb, r.schritt.vorher, r.schritt.nachher);
    tb.formStand++;
    this.tb = tb;
    this.form.dienste.geformt(tb);
    return true;
  }

  /**
   * Ein Punkt, den man innerhalb der Klickpunkte sieht (auf dem Bildschirm): legt fest,
   * welche Seite der Linie der Bereich ist. null, wenn keiner zu finden ist.
   */
  private innen(e: Netzeintrag, punkte: Klickpunkt[] = this.punkte): { d: number; p: V3 } | null {
    const vieleck = punkte.map((k) => this.aufBildschirm(e, k.p));
    const drin = (x: number, y: number) => {
      let ja = false;
      for (let i = 0, j = vieleck.length - 1; i < vieleck.length; j = i++) {
        const a = vieleck[i];
        const b = vieleck[j];
        if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) ja = !ja;
      }
      return ja;
    };
    const kandidaten: Bildpunkt[] = [];
    const mx = vieleck.reduce((s, p) => s + p.x, 0) / vieleck.length;
    const my = vieleck.reduce((s, p) => s + p.y, 0) / vieleck.length;
    kandidaten.push({ x: mx, y: my });
    // Waagerechte Linie durch die Mitte: Mitte zwischen den ersten beiden Schnittpunkten
    const xs: number[] = [];
    for (let i = 0, j = vieleck.length - 1; i < vieleck.length; j = i++) {
      const a = vieleck[i];
      const b = vieleck[j];
      if (a.y > my !== b.y > my) xs.push(((b.x - a.x) * (my - a.y)) / (b.y - a.y) + a.x);
    }
    xs.sort((x, y) => x - y);
    if (xs.length >= 2) kandidaten.push({ x: (xs[0] + xs[1]) / 2, y: my });
    // Gebogene oder schmale Bereiche: knapp neben der Mitte jeder Linie (nach innen)
    for (let i = 0, j = vieleck.length - 1; i < vieleck.length; j = i++) {
      const a = vieleck[j];
      const b = vieleck[i];
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      if (l < 1) continue;
      for (const abst of [6, -6]) kandidaten.push({ x: (a.x + b.x) / 2 + (-(b.y - a.y) / l) * abst, y: (a.y + b.y) / 2 + ((b.x - a.x) / l) * abst });
    }
    for (const k of kandidaten) {
      if (!drin(k.x, k.y)) continue;
      const t = this.ansicht.treffer(k.x, k.y);
      if (t && t.e === e) return { d: t.d, p: [t.punkt.x, t.punkt.y, t.punkt.z] };
    }
    return null;
  }

  // ------------------------------------------------------------ Mit dem Bereich arbeiten

  /** Nach jeder Änderung am Teil (Zug, Rückgängig): Anzeige des Bereichs neu */
  auffrischen(tb: TeilBemalung) {
    if (this.hub && this.hub.f.tb === tb && !this.hub.f.zugLaeuft) this.hub = null;
    if (this.fuell && this.fuell.f.tb === tb && !this.fuell.f.zugLaeuft) this.fuell = null;
    // Das Netz hat sich geändert: angefangene Punkte passen nicht mehr
    if (this.e?.tb === tb) this.verwerfen();
    const f = this.form.formungFuer(tb);
    if (tb !== this.tb && !f.hatBereich) return;
    if (tb !== this.tb && this.tb) {
      // Rückgängig hat den Bereich auf einem anderen Teil zurückgeholt
      const alt = this.form.formungFuer(this.tb);
      alt.maske.fill(0);
      alt.nurMaske = false;
    }
    this.tb = tb;
    this.zeigen();
  }

  /** Neu zeigen (nach Ansicht neu aufgebaut, Platte gewechselt) */
  zeigen() {
    const tb = this.tb;
    const e = tb ? this.ansicht.eintragFuer(tb) : null;
    const f = this.f;
    if (!tb || !f || !f.hatBereich) {
      this.tb = null;
      this.info = null;
      this.ansicht.bereichZeigen(null);
      this.dienste.bereichGeaendert();
      return;
    }
    let flaeche = 0;
    let dreiecke = 0;
    for (let d = 0; d < f.nD; d++) {
      if (!f.maske[d]) continue;
      dreiecke++;
      flaeche += f.fa[d];
    }
    this.info = { dreiecke, flaeche };
    f.nurMaske = this.nurImBereich;
    this.ansicht.bereichZeigen(e, f);
    this.griffeZeigen();
    this.dienste.bereichGeaendert();
  }

  /** Neues Modell oder anderer Stand: alles vergessen */
  zuruecksetzen() {
    this.punkte = [];
    this.zwischen.clear();
    this.fix.clear();
    this.strecken = [];
    this.boegen = new Map();
    this.e = null;
    this.schweben = null;
    this.hub = null;
    this.fuell = null;
    this.tb = null;
    this.info = null;
    this.hoehe = 0;
    this.geschlossen = null;
    this.wiederOffen = false;
    this.gezogen = null;
    this.ansicht.bereichEntwurfZeigen(null);
    this.ansicht.bereichZeigen(null);
  }

  /** Bereich mit einem Filament färben */
  faerben(filament: number) {
    const f = this.f;
    const tb = this.tb;
    if (!f || !tb || !this.da) return;
    this.festmachen();
    this.verlauf.beginnen();
    const geaendert: number[] = [];
    if (this.amFarbrand) for (const { d, k } of zackenWeg(f)) if (this.verlauf.aendern(tb, d, k)) geaendert.push(d);
    for (const d of f.bereichDreiecke()) if (this.verlauf.aendern(tb, d, blatt(filament))) geaendert.push(d);
    if (this.verlauf.beenden()) {
      this.ansicht.aktualisieren(tb, geaendert);
      this.dienste.bemalt();
      this.griffeZeigen();
    }
  }

  /** Heben/Senken auf Höhe h (Vorschau, bis „Übernehmen“ oder eine andere Aktion) */
  heben(h: number) {
    h = Math.max(-HUB_GRENZE, Math.min(HUB_GRENZE, h));
    this.hoehe = h;
    const tb = this.tb;
    if (!tb || !this.da) return;
    if (this.fuell) this.festmachen();
    if (!this.hub) {
      if (h === 0) return;
      const e = this.ansicht.eintragFuer(tb);
      if (!e) return;
      const f = this.form.formungFuer(tb);
      if (e.form !== f || e.formPuffer !== f.puffer) this.ansicht.formVerbinden(e, f);
      f.zugBeginnen();
      const a: Aenderung = { dreiecke: new Set(), topologie: false };
      const gerade = this.richtung === 'gerade';
      const hub = this.kante === 'hart' ? f.extrudieren(a, gerade) : f.weichVorbereiten(this.uebergang, a, gerade);
      if (typeof hub === 'string' || !hub) {
        f.zugAbbrechen();
        this.ansicht.formVerbinden(e, f);
        this.dienste.melden(typeof hub === 'string' ? hub : 'Der Bereich hat keinen Rand.');
        return;
      }
      this.hub = { f, e, hub };
      if (a.dreiecke.size) this.ansicht.formAktualisieren(e, f, a);
      this.ansicht.bereichZeigen(e, f);
    }
    const { f, e, hub } = this.hub;
    const a = f.hubSetzen(hub, h);
    this.ansicht.formAktualisieren(e, f, a);
    if (a.topologie) this.ansicht.bereichZeigen(e, f);
    else this.ansicht.bereichBewegt();
  }

  /** Laufende Vorschau verwerfen (Kante oder Übergang geändert, „Zurück auf 0“) */
  hebenVerwerfen() {
    const h = this.hub;
    this.hub = null;
    this.hoehe = 0;
    if (!h) return;
    h.f.zugAbbrechen();
    this.ansicht.formVerbinden(h.e, h.f);
    this.zeigen();
  }

  /** Kante oder Übergang geändert: Vorschau mit der neuen Einstellung neu */
  hebenNeu() {
    if (!this.hub) return;
    const h = this.hoehe;
    this.hebenVerwerfen();
    this.heben(h);
  }

  /** Vorschau übernehmen (auch automatisch vor jeder anderen Aktion). true, wenn sich etwas geändert hat. */
  festmachen(ohneBereich = false): boolean {
    const z = this.fuell;
    if (z) {
      this.fuell = null;
      this.stempelAus();
      if (ohneBereich) {
        // Einfach-Modus: nach dem Reparieren ist die Stelle fertig, der Bereich geht mit weg
        z.f.maske.fill(0, 0, z.f.nD);
        z.f.nurMaske = false;
      }
      const r = z.f.zugBeenden();
      this.ansicht.suchbaumFertig(z.e);
      if (!r) return false;
      this.verlauf.formGeaendert(z.f.tb, r.vorher, r.nachher);
      z.f.tb.formStand++;
      this.form.dienste.geformt(z.f.tb);
      return true;
    }
    const h = this.hub;
    if (!h) return false;
    this.hub = null;
    this.hoehe = 0;
    if (h.hub.h === 0) {
      h.f.zugAbbrechen();
      this.ansicht.formVerbinden(h.e, h.f);
      this.zeigen();
      return false;
    }
    const r = h.f.zugBeenden();
    this.ansicht.suchbaumFertig(h.e);
    if (!r) return false;
    this.verlauf.formGeaendert(h.f.tb, r.vorher, r.nachher);
    h.f.tb.formStand++;
    this.form.dienste.geformt(h.f.tb);
    return true;
  }

  /** Glätten (Reparieren): Rauschen und Beulen im Bereich ausgleichen, der Rand bleibt */
  glaetten() {
    const f = this.f;
    const tb = this.tb;
    const e = tb ? this.ansicht.eintragFuer(tb) : null;
    if (!f || !tb || !e || !this.da) return;
    this.festmachen();
    if (e.form !== f || e.formPuffer !== f.puffer) this.ansicht.formVerbinden(e, f);
    f.zugBeginnen();
    const a = f.bereichGlaetten(0.5, 4);
    const r = f.zugBeenden();
    this.ansicht.formAktualisieren(e, f, a);
    this.ansicht.suchbaumFertig(e);
    if (!r) return;
    this.verlauf.formGeaendert(tb, r.vorher, r.nachher);
    tb.formStand++;
    this.form.dienste.geformt(tb);
  }

  /** Ebnen: Bereich plan machen (Ebene durch den Rand) */
  ebnen() {
    this.formSchritt(
      (f) => f.bereichEbnen(),
      () => 'Geebnet.',
    );
  }

  /** Ecke ergänzen: Querschnitt von daneben fortsetzen oder ebene Nachbarflächen verlängern */
  eckeErgaenzen() {
    let flaechen = 0;
    let profil = false;
    this.formSchritt(
      (f) => {
        const r = f.bereichEckeErgaenzen();
        if (typeof r === 'string') return r;
        flaechen = r.flaechen;
        profil = !!r.profil;
        return r.a;
      },
      () =>
        profil
          ? 'Kante ergänzt: Der Querschnitt von daneben ist über den Bereich gelegt, samt Rundungen.'
          : flaechen === 1
            ? 'Eine ebene Fläche gefunden: Bereich geebnet.'
            : `${flaechen} Flächen verlängert: ${flaechen === 2 ? 'Kante' : 'Ecke'} ergänzt.`,
    );
  }

  /**
   * Neu füllen: die Stelle im Bereich herausnehmen und neu schließen (Art: Glatt, Flach oder
   * Kanten fortsetzen). Bleibt Vorschau, bis Enter oder die nächste Aktion sie übernimmt; Art
   * und Spannung lassen sich so lange umstellen, Esc nimmt alles zurück.
   */
  neuFuellen(melden = true) {
    const f = this.f;
    const tb = this.tb;
    const e = tb ? this.ansicht.eintragFuer(tb) : null;
    if (!f || !tb || !e || !this.da) return;
    this.festmachen();
    if (e.form !== f || e.formPuffer !== f.puffer) this.ansicht.formVerbinden(e, f);
    f.zugBeginnen();
    const nf = f.bereichNeuFuellen();
    if (typeof nf === 'string') {
      f.zugAbbrechen();
      this.ansicht.formVerbinden(e, f);
      this.dienste.melden(nf);
      return;
    }
    this.fuell = { f, e, nf };
    this.ansicht.formVerbinden(e, f);
    this.fuellungAnzeigen(melden);
  }

  /**
   * „Kaputte Stelle anmalen“: Vorschläge zur markierten Stelle beginnen (siehe vorschlaege.ts). Läuft
   * als Vorschau wie „Neu füllen“: `festmachen` übernimmt, `fuellVerwerfen` holt das Original zurück.
   */
  reparaturBeginnen(schichten: Schichteinteilung | null, anlass: Anlass | null = null): Reparatur | null {
    const f = this.f;
    const tb = this.tb;
    const e = tb ? this.ansicht.eintragFuer(tb) : null;
    if (!f || !tb || !e || !this.da) return null;
    this.festmachen();
    if (e.form !== f || e.formPuffer !== f.puffer) this.ansicht.formVerbinden(e, f);
    f.zugBeginnen();
    this.fuell = { f, e, nf: null };
    this.fuellart = 'glatt';
    return new Reparatur(f, schichten, anlass);
  }

  /** Eine gefundene Stelle anmalen, als hätte man sie mit dem Pinsel markiert (ein Schritt für „Zurück“) */
  stelleAnmalen(tb: TeilBemalung, dreiecke: readonly number[]): boolean {
    const e = this.ansicht.eintragFuer(tb);
    if (!e) return false;
    const f = this.form.formungFuer(tb);
    this.festmachen();
    if (e.form !== f || e.formPuffer !== f.puffer) this.ansicht.formVerbinden(e, f);
    f.zugBeginnen();
    f.maskeSetzen(dreiecke);
    f.maskeLueckenSchliessen();
    if (!this.form.zugAbschliessen(e, f)) return false;
    this.auffrischen(tb);
    return this.da;
  }

  /** Den Vorschlag zeigen, der gerade im Netz steht (nach `Reparatur.zeigen`) */
  reparaturAnzeigen(r: Reparatur, a: Aenderung) {
    const z = this.fuell;
    if (!z || z.f !== r.f) return;
    const art: VorschlagArt | null = r.gezeigt;
    z.nf = r.fuellung;
    if (z.nf && art) this.fuellart = art as Fuellart;
    this.ansicht.formAktualisieren(z.e, z.f, a);
    this.ansicht.bereichZeigen(z.e, z.f);
  }

  /** Art der Füllung gewählt: gilt für das nächste „Neu füllen“ und sofort für eine laufende Vorschau */
  fuellArtSetzen(art: Fuellart, melden = true) {
    this.fuellart = art;
    if (this.fuell) this.fuellungAnzeigen(melden);
  }

  /** Spannung (0…1) für „Glatt“ */
  spannungSetzen(s: number) {
    this.spannung = Math.max(0, Math.min(1, s));
    if (this.fuell && this.fuellart === 'glatt') this.fuellungAnzeigen(false);
  }

  private fuellungAnzeigen(melden = true) {
    const z = this.fuell;
    if (!z?.nf) return;
    let a = z.f.fuellungZeigen(z.nf, this.fuellart, this.spannung);
    let fehler = '';
    if (typeof a === 'string') {
      fehler = a;
      this.fuellart = 'glatt';
      a = z.f.fuellungZeigen(z.nf, 'glatt', this.spannung) as Aenderung;
    }
    this.ansicht.formAktualisieren(z.e, z.f, a);
    this.zeigen();
    this.stempelAktuellNeu();
    if (!melden) return;
    if (fehler) {
      this.dienste.melden(`${fehler} Gezeigt wird jetzt „Glatt“.`);
      return;
    }
    if (this.fuellart === 'gegenstueck') {
      const g = z.nf.gegenstueckInfo;
      if (!z.nf.gegenstueck || !g) {
        this.dienste.gutMelden(
          'Fahre mit der Maus über das Modell: Der orange Umriss zeigt, welche Stelle übertragen wird. Klicke auf eine heile Stelle, die so aussieht, wie es hier aussehen soll. Drehen und Spiegeln findet das Programm selbst. Bis dahin siehst du „Glatt“.',
        );
        return;
      }
      const mm = (x: number) => (x < 0.01 ? '0,01' : x.toFixed(2).replace('.', ','));
      const ungefaehr = g.fehler > 0.6 ? ' Die Stelle passt nur ungefähr; eine andere kann besser passen.' : '';
      const naht = g.naht.max >= 0.05 ? `, Naht um bis zu ${g.naht.max.toFixed(1).replace('.', ',')} mm angeglichen` : '';
      this.dienste.gutMelden(
        `Heile Stelle übertragen (${g.gespiegelt ? 'gespiegelt' : 'gedreht'}, Abweichung rundum ${mm(g.fehler)} mm${naht}).${ungefaehr} Andere Stelle: Umriss dorthin und klicken. Mit den Pfeilen links fein schieben und drehen. „Übernehmen“ behält es, „Verwerfen“ nimmt es zurück.`,
      );
      return;
    }
    const mm = (r: number) => r.toFixed(1).replace('.', ',');
    const { radius: rMax, radiusMin: rMin } = z.nf;
    const rundung =
      rMax <= 0.05 ? ', scharf' : rMax - rMin < 0.15 ? `, Rundung ${mm(rMax)} mm` : rMin <= 0.05 ? `, Rundung bis ${mm(rMax)} mm, teils scharf` : `, Rundungen ${mm(rMin)} bis ${mm(rMax)} mm`;
    const art =
      this.fuellart === 'kanten' && z.nf.kantenArt === 'querschnitt'
        ? 'Querschnitt fortgesetzt'
        : this.fuellart === 'kanten'
          ? `Kanten fortgesetzt (${z.nf.flaechen} ${z.nf.flaechen === 1 ? 'Fläche' : 'Flächen'}${rundung})`
          : this.fuellart === 'flach'
            ? 'flach gefüllt'
            : 'glatt gefüllt';
    this.dienste.gutMelden(`Neu ${art}. Art und Wölbung lassen sich noch umstellen. „Übernehmen“ behält es, „Verwerfen“ nimmt es zurück.`);
  }

  // ------------------------------------------------------------ Stempel (Heile Stelle übertragen)

  /** Läuft „Heile Stelle übertragen“ (nach „Neu füllen“)? */
  get stempelAn(): boolean {
    return !!this.fuell?.nf && this.fuellart === 'gegenstueck';
  }

  /** Ist schon eine heile Stelle übertragen (dann gehen Pfeiltasten und Umschalt+Rad)? */
  get stempelGesetzt(): boolean {
    const z = this.fuell;
    return this.stempelAn && !!z?.nf && z.f.gegenstueckLage(z.nf) !== null;
  }

  private stempelAus() {
    this.stempelSchwebend = [];
    this.stempelAktuell = [];
    this.schieben = null;
    if (this.schiebenUhr) clearTimeout(this.schiebenUhr);
    this.schiebenUhr = null;
    this.ansicht.stempelZeigen(null);
  }

  /** Maus über dem Modell: der Umriss des Bereichs liegt dort, wo die heile Stelle herkäme */
  private stempelSchweben(t: Treffer | null) {
    const z = this.fuell;
    if (!z?.nf) return;
    let schwebend: number[][] = [];
    if (t && t.e === z.e && !z.f.maske[t.d] && !this.quelleLaeuft) {
      const p: V3 = [t.punkt.x, t.punkt.y, t.punkt.z];
      const weite = z.f.stempelWeite(z.nf);
      const n = z.f.mittlereNormale(t.d, p, Math.max(1, weite * 0.5));
      const b = z.f.stempelLage(z.nf, p, n);
      if (b) schwebend = this.umrissAufFlaeche(z.f, z.e, z.nf, b);
    }
    this.stempelSchwebend = schwebend;
    this.ansicht.stempelZeigen(z.e, schwebend, this.stempelAktuell);
  }

  /** Umriss in einer Lage, auf die Fläche gelegt (Strahl entlang der Normale) */
  private umrissAufFlaeche(f: Formung, e: Netzeintrag, nf: NeuFuellung, b: Bewegung): number[][] {
    const L = Math.max(2, f.stempelWeite(nf) * 0.3);
    const strahl = new THREE.Ray();
    return f.stempelUmriss(nf, b).map((umriss) => {
      const xyz: number[] = [];
      for (const { p, n } of umriss) {
        strahl.origin.set(p[0] + n[0] * L, p[1] + n[1] * L, p[2] + n[2] * L);
        strahl.direction.set(-n[0], -n[1], -n[2]);
        const hit = e.bvh.raycastFirst(strahl, THREE.DoubleSide);
        const q = hit && hit.distance < 2 * L ? hit.point : null;
        // ein Hauch über der Fläche, damit die Linie nicht flimmert
        if (q) xyz.push(q.x + n[0] * 0.05, q.y + n[1] * 0.05, q.z + n[2] * 0.05);
        else xyz.push(p[0], p[1], p[2]);
      }
      return xyz;
    });
  }

  /** Umriss der übertragenen Stelle neu (nach jeder Rechnung) */
  private stempelAktuellNeu() {
    const z = this.fuell;
    const lage = z?.nf && this.fuellart === 'gegenstueck' ? z.f.gegenstueckLage(z.nf) : null;
    this.stempelAktuell = z?.nf && lage ? this.umrissAufFlaeche(z.f, z.e, z.nf, lage) : [];
    if (z && this.fuellart === 'gegenstueck') this.ansicht.stempelZeigen(z.e, this.stempelSchwebend, this.stempelAktuell);
    else this.ansicht.stempelZeigen(null);
  }

  /**
   * Feinschieben (Pfeiltasten): das übertragene Muster um `rechts`/`hoch` mm in Bildschirmrichtung
   * schieben, `winkel` (Grad) drehen (Umschalt+Rad). Schnelle Tastendrücke werden gesammelt.
   */
  stempelSchieben(rechts: number, hoch: number, winkel = 0) {
    const z = this.fuell;
    if (!z?.nf || !this.stempelGesetzt) return;
    const { rechts: r, oben: o } = this.ansicht.bildschirmRichtungen();
    const s = this.schieben ?? { d: [0, 0, 0] as V3, winkel: 0 };
    this.schieben = {
      d: [s.d[0] + rechts * r.x + hoch * o.x, s.d[1] + rechts * r.y + hoch * o.y, s.d[2] + rechts * r.z + hoch * o.z],
      winkel: s.winkel + (winkel * Math.PI) / 180,
    };
    if (!this.schiebenUhr) this.schiebenUhr = setTimeout(() => this.schiebenRechnen(), 60);
  }

  private schiebenRechnen() {
    this.schiebenUhr = null;
    const z = this.fuell;
    const s = this.schieben;
    if (!z?.nf || !s || !this.stempelAn) return;
    if (this.quelleLaeuft) {
      this.schiebenUhr = setTimeout(() => this.schiebenRechnen(), 60);
      return;
    }
    this.schieben = null;
    const fehler = z.f.gegenstueckSchieben(z.nf, s.d, s.winkel);
    if (fehler) {
      this.dienste.melden(fehler);
      return;
    }
    this.fuellungAnzeigen();
  }

  /** Knopf „Beim nächsten Klick neu ausrichten“ (statt Umschalt+Klick) */
  neuAusrichten = false;

  /** Heile Stelle angeklickt: einpassen und übertragen (rechnet ein bis drei Sekunden) */
  private quelleWaehlen(t: Treffer, neuSuchen = false) {
    const z = this.fuell;
    if (!z?.nf) return;
    if (t.e !== z.e) {
      this.dienste.melden('Die heile Stelle muss auf demselben Teil liegen wie der Bereich.');
      return;
    }
    if (z.f.maske[t.d]) {
      this.dienste.melden('Das ist die neue Füllung. Klicke außerhalb des Bereichs auf eine heile Stelle, die so aussieht, wie es hier aussehen soll.');
      return;
    }
    if (this.quelleLaeuft) return;
    if (this.neuAusrichten) {
      neuSuchen = true;
      this.neuAusrichten = false;
    }
    this.quelleLaeuft = true;
    this.dienste.melden('Rechne … die heile Stelle wird eingepasst.');
    const quelle: V3 = [t.punkt.x, t.punkt.y, t.punkt.z];
    const rechnen = () => {
      try {
        if (this.fuell !== z || !z.nf) return;
        // Erster Klick oder Umschalt+Klick: Drehen und Spiegeln suchen; sonst bleibt die Drehung (Stempel)
        const fehler = z.f.gegenstueckRechnen(z.nf, quelle, neuSuchen || !z.f.gegenstueckLage(z.nf));
        if (fehler) {
          this.dienste.melden(fehler);
          return;
        }
        this.fuellungAnzeigen();
      } finally {
        this.quelleLaeuft = false;
      }
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(rechnen, 0));
    else rechnen();
  }

  /** Vorschau von „Neu füllen“ verwerfen: die alte Stelle und der Bereich kommen zurück */
  fuellVerwerfen() {
    const z = this.fuell;
    this.fuell = null;
    this.stempelAus();
    if (!z) return;
    z.f.zugAbbrechen();
    this.ansicht.formVerbinden(z.e, z.f);
    this.zeigen();
  }

  /** Ganz durch: den Bereich gerade durch den ganzen Körper drücken (Loch mit geraden Wänden) */
  durchstossen() {
    const f = this.f;
    this.formSchritt(
      (f) => bereichDurchstossen(f),
      () => 'Ganz durchgedrückt: Der Bereich ist jetzt ein Loch durch den Körper.',
    );
    // Gelungen: der Bereich ist weg, die alten Klickpunkte passen nicht mehr zum Netz
    if (f && !f.hatBereich) {
      this.zuruecksetzen();
      this.dienste.bereichGeaendert();
    }
  }

  /** Eine Änderung der Form im Bereich als ein Schritt (Strg+Z); Fehlertext wird gemeldet */
  private formSchritt(machen: (f: Formung) => Aenderung | string, gut: () => string) {
    const f = this.f;
    const tb = this.tb;
    const e = tb ? this.ansicht.eintragFuer(tb) : null;
    if (!f || !tb || !e || !this.da) return;
    this.festmachen();
    if (e.form !== f || e.formPuffer !== f.puffer) this.ansicht.formVerbinden(e, f);
    f.zugBeginnen();
    const a = machen(f);
    if (typeof a === 'string') {
      f.zugAbbrechen();
      this.ansicht.formVerbinden(e, f);
      this.dienste.melden(a);
      return;
    }
    const r = f.zugBeenden();
    this.ansicht.formAktualisieren(e, f, a);
    if (a.topologie) this.ansicht.bereichZeigen(e, f);
    this.ansicht.suchbaumFertig(e);
    if (!r) return;
    this.verlauf.formGeaendert(tb, r.vorher, r.nachher);
    tb.formStand++;
    this.form.dienste.geformt(tb);
    this.dienste.gutMelden(gut());
  }

  /** Innen und außen tauschen */
  umkehren() {
    this.maskeAendern((m, n) => {
      for (let d = 0; d < n; d++) m[d] = m[d] ? 0 : 1;
    });
  }

  /** Bereich aufheben (Strg+Z holt ihn zurück) */
  aufheben() {
    this.maskeAendern((m) => m.fill(0));
  }

  /**
   * Markierung ohne eigenen Rückgängig-Schritt entfernen: beim Wechsel weg von „Auswählen und
   * Trennen“ und wenn „Zurück“ sie bei einem anderen Werkzeug wiederbringt.
   */
  stillAufheben() {
    this.mitnehmen = false;
    const f = this.f;
    if (!f) return;
    this.festmachen();
    f.maske.fill(0, 0, f.nD);
    f.nurMaske = false;
    this.zeigen();
  }

  /** Gegenstück zu `stillAufheben`: eine gemerkte Markierung ohne Rückgängig-Schritt wiederbringen */
  stillMarkieren(tb: TeilBemalung, dreiecke: readonly number[]) {
    const f = this.form.formungFuer(tb);
    if (dreiecke.some((d) => d >= f.nD)) return;
    for (const d of dreiecke) f.maske[d] = 1;
    this.tb = tb;
    this.zeigen();
  }

  private maskeAendern(aendern: (m: Uint8Array, n: number) => void) {
    const f = this.f;
    const tb = this.tb;
    if (!f || !tb) return;
    this.festmachen();
    const r = f.maskeAendern(aendern);
    this.verlauf.formGeaendert(tb, r.vorher, r.nachher);
    this.zeigen();
    if (!this.da) f.nurMaske = false;
    this.dienste.bemalt();
  }

  /** Dreiecke des Bereichs (für Abtrennen im Rechenkern) */
  dreiecke(): number[] {
    return this.f?.bereichDreiecke() ?? [];
  }

  /** Markierte Stelle mit ihrem Netz (Teil-Koordinaten), für „Schichten reparieren“ */
  markiert(): { tb: TeilBemalung; pos: Float32Array; idx: Uint32Array; dreiecke: number[] } | null {
    const f = this.f;
    if (!f || !this.tb || !this.da) return null;
    return { tb: this.tb, pos: f.pos, idx: f.idx, dreiecke: f.bereichDreiecke() };
  }

  /** Vorschau eines Punkts unter der Maus (kleiner Zeiger) */
  zeigerFarbe(): string {
    return this.punkte.length >= 3 && this.schweben && this.amErsten(this.schweben.p) ? '#3d8bff' : '#ffffff';
  }
}
