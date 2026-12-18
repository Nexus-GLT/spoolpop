// Schichten reparieren (0.9.11), Gruppe „Schichten“, Werkzeug „Reparieren“:
//
// 1. Die Stelle mit dem Fehler am Modell anmalen (z. B. eine Beule über 30 Schichten).
// 2. „Schichten zeigen“: Die Schichten im markierten Bereich erscheinen als Umrisse im Modell,
//    der Rest ist grau. Darunter und darüber je eine heile Schicht (blau) als Maß, dazu weiter
//    entfernte heile Schichten (blass) zum Einrasten.
// 3. Eine Schicht am Rand packen und dahin ziehen, wo sie hingehört. Die Schichten zwischen ihr und
//    den heilen Schichten gehen gleichmäßig mit. Der gepackte Punkt rastet an Ecken, Mitten und
//    Umrissen heiler Schichten ein. Spurlinien wie in AutoCAD: über einer Ecke oder Mitte kurz
//    warten merkt den Punkt; zieht man dann weg, erscheint eine gestrichelte Linie durch ihn
//    (senkrecht darüber/darunter, waagerecht in x und y, entlang der Kante), auf der man einrastet.
//    Danach werden die geänderten Schichten senkrecht geglättet (0.9.12), damit benachbarte Schichten
//    nicht gegeneinander springen.
// 4. „Übernehmen“ baut die geänderten Schichten im Rechenkern neu (kern/src/schichtweise.rs).
//
// Koordinaten: echte Lage des Teils in mm (ohne Auseinanderziehen).

import * as THREE from 'three';
import type { Ansicht, Netzeintrag } from './ansicht.ts';
import type { NeueSchicht, Umriss } from './bruecke.ts';
import { kreuztSich, vereinfachen } from './schichteditor.ts';

export type P = [number, number];

export interface StapelDienste {
  /** Unter- und Oberkante der Schicht `nr` (1 = unterste) in mm */
  schichtGrenzen(nr: number): [number, number];
  /** Zahl der Schichten des Modells */
  schichtZahl(): number;
  /** Nummer der Schicht in Höhe z */
  schichtBei(z: number): number;
  umrisse(teil: number, hoehen: number[]): Promise<Umriss[][]>;
  /** Stand, Auswahl oder Änderungen anders (Feld links) */
  geaendert(): void;
  melden(text: string): void;
}

/** Die markierte Stelle (Dreiecke des Formen-Netzes in Teil-Koordinaten) */
export interface Markiert {
  pos: Float32Array;
  idx: Uint32Array;
  dreiecke: number[];
}

export interface Lage {
  nr: number;
  /** Höhe, in der der Umriss gelesen ist (Mitte der Schicht) */
  z: number;
  orig: Umriss[];
  /** Geändert (gezogen oder mitgegangen); null = wie im Modell */
  neu: Umriss[] | null;
  /** Von Hand gezogen: gibt den Takt für die Schichten dazwischen vor */
  anker: boolean;
  /** Je Punkt: 1 = in der markierten Stelle, 0 = bleibt (dazwischen weich) */
  gewicht: Float64Array[];
}

/** Ein Punkt, an dem man einrasten kann (Teil-Koordinaten, Höhe z) */
export interface Fangpunkt {
  p: P;
  z: number;
  nr: number;
  art: 'ecke' | 'mitte';
  /** Richtung der Kante (Länge 1) für die Spurlinie entlang der Kante */
  richtung: P | null;
}

interface Fang {
  p: P;
  text: string;
  glyphe: 'ecke' | 'mitte' | 'kontur' | 'spur' | 'schnitt';
  /** Beim Einrasten auf dem Umriss einer heilen Schicht: ihre Nummer (die ganze Stelle legt sich an);
   *  IDEAL = auf dem Umriss genau zwischen den heilen Schichten darunter und darüber */
  nr?: number;
  /** Spurlinien, die gerade greifen: Fußpunkt (in der Ebene der gezogenen Schicht) und gemerkter Punkt */
  spuren: { punkt: Fangpunkt; richtung: P | null }[];
}

const NS = 'http://www.w3.org/2000/svg';
/** So nah (Bildschirmpunkte) muss die Maus an einen Umriss, um ihn zu packen */
const GREIF_PX = 10;
const FANG_PX = 10;
const SPUR_PX = 7;
/** So lange über einer Ecke warten, bis sie gemerkt ist (wie in AutoCAD) */
const MERKEN_MS = 450;
const MAX_GEMERKT = 5;
/** Höchstens so viele Schichten in der markierten Stelle */
export const MAX_SCHICHTEN = 240;
/** So viele Schichten der Stelle sind höchstens als Linie zu sehen (sonst wird es ein heller Fleck) */
const SICHTBAR_MAX = 24;
/** Fang.nr für den gedachten Umriss genau zwischen den heilen Schichten */
const IDEAL = -1;

const FARBE_BEREICH = new THREE.Color('#f4f1ea');
const FARBE_GEWAEHLT = new THREE.Color('#ffbe0b');
const FARBE_GEAENDERT = new THREE.Color('#1fc8a8');
const FARBE_HEIL = new THREE.Color('#3a86ff');
const FARBE_UMFELD = new THREE.Color('#8f86c8');
const FARBE_AUSSEN = new THREE.Color('#9aa0a8');

export class Schichtstapel {
  e: Netzeintrag | null = null;
  /** Erste und letzte Schicht der markierten Stelle */
  von = 0;
  bis = 0;
  /** Die Schicht, die beim Packen Vorrang hat (Pfeil hoch/runter) */
  gewaehlt = 0;
  /** Radius, in dem der Umriss beim Ziehen mitgeht (mm); 0 = nur ein Punkt */
  weich = 3;
  einrasten = true;
  spuren = true;
  /** Alle Schichten der Stelle gleichmäßig zwischen den heilen Schichten (ohne eigenes Ziehen) */
  private automatik = false;
  private lagen = new Map<number, Lage>();
  /** Heile Schichten zum Messen und Einrasten (direkt unter/über der Stelle und weiter weg) */
  private heil: number[] = [];
  private schritte: { neu: Map<number, Umriss[] | null>; anker: Set<number>; automatik: boolean }[] = [];
  private zug: { nr: number; griff: P; basis: Umriss[]; bewegt: boolean; vorher: ReturnType<Schichtstapel['schnappschuss']> } | null = null;
  private schweben: { nr: number; p: P } | null = null;
  private gemerkt: Fangpunkt[] = [];
  private merkKandidat: { schluessel: string; punkt: Fangpunkt; zeit: number; uhr: number } | null = null;
  private fang: Fang | null = null;
  private maus: { x: number; y: number } | null = null;
  private svg: SVGSVGElement | null = null;
  private fangCache: Fangpunkt[] | null = null;
  /** Gedachter Umriss je Schicht genau zwischen den heilen Nachbarn (ändert sich nicht, solange die Stelle offen ist) */
  private idealCache = new Map<number, Umriss[] | null>();
  private offen = true;
  /** Zuletzt nur schnell geglättet (während des Ziehens): vor dem Übernehmen noch gründlich */
  private nurSchnell = false;
  private kamerabild = () => this.overlay();

  private readonly ansicht: Ansicht;
  private readonly dienste: StapelDienste;

  constructor(ansicht: Ansicht, dienste: StapelDienste) {
    this.ansicht = ansicht;
    this.dienste = dienste;
  }

  get aktiv(): boolean {
    return !!this.e;
  }

  /** Zahl der Schichten in der markierten Stelle */
  get zahl(): number {
    return this.aktiv ? this.bis - this.von + 1 : 0;
  }

  /** Geänderte Schichten */
  get geaendert(): number {
    let n = 0;
    for (const l of this.lagen.values()) if (l.neu && this.imBereich(l.nr)) n++;
    return n;
  }

  get zieht(): boolean {
    return !!this.zug;
  }

  /** Schichten, deren Umriss sich kreuzt (lassen sich so nicht bauen) */
  get kaputt(): number[] {
    return [...this.lagen.values()].filter((l) => l.neu && this.imBereich(l.nr) && kreuztSich(l.neu)).map((l) => l.nr);
  }

  private imBereich(nr: number) {
    return nr >= this.von && nr <= this.bis;
  }

  /** Abstand der gezeigten Schichten in der Stelle (bei vielen Schichten nur jede n-te) */
  get schritt(): number {
    return Math.max(1, Math.ceil(this.zahl / SICHTBAR_MAX));
  }

  /** Ist die Schicht der Stelle als Linie zu sehen (und zu packen)? */
  sichtbar(nr: number): boolean {
    if (!this.imBereich(nr)) return false;
    const l = this.lagen.get(nr);
    return nr === this.gewaehlt || nr === this.von || nr === this.bis || !!l?.anker || (nr - this.von) % this.schritt === 0;
  }

  // ------------------------------------------------------------ Start, Ende

  /** Die markierte Stelle als Schichten zeigen. false = geht nicht (Grund gemeldet) */
  async starten(e: Netzeintrag, m: Markiert): Promise<boolean> {
    this.schliessen();
    if (!m.dreiecke.length) {
      this.dienste.melden('Erst die Stelle mit dem Fehler anmalen.');
      return false;
    }
    let zMin = Infinity;
    let zMax = -Infinity;
    for (const d of m.dreiecke) {
      for (let k = 0; k < 3; k++) {
        const z = m.pos[m.idx[d * 3 + k] * 3 + 2];
        zMin = Math.min(zMin, z);
        zMax = Math.max(zMax, z);
      }
    }
    const n = this.dienste.schichtZahl();
    const von = Math.max(1, this.dienste.schichtBei(zMin));
    const bis = Math.min(n, this.dienste.schichtBei(zMax));
    if (bis - von + 1 > MAX_SCHICHTEN) {
      this.dienste.melden(`Die markierte Stelle geht über ${bis - von + 1} Schichten. Bitte kleiner anmalen (höchstens ${MAX_SCHICHTEN}).`);
      return false;
    }
    // Heile Schichten: direkt darunter und darüber, dazu weiter weg (zum Einrasten, „15 höher ohne Beule“)
    const heil: number[] = [];
    for (const abstand of [1, 5, 10, 15]) {
      if (von - abstand >= 1) heil.push(von - abstand);
      if (bis + abstand <= n) heil.push(bis + abstand);
    }
    const nrs = [...new Set([...heil, ...Array.from({ length: bis - von + 1 }, (_, i) => von + i)])].sort((a, b) => a - b);
    const hoehen = nrs.map((nr) => {
      const [a, b] = this.dienste.schichtGrenzen(nr);
      return (a + b) / 2;
    });
    let umrisse: Umriss[][];
    try {
      umrisse = await this.dienste.umrisse(e.tb.nr, hoehen);
    } catch (err) {
      this.dienste.melden(String(err instanceof Error ? err.message : err));
      return false;
    }
    this.e = e;
    this.von = von;
    this.bis = bis;
    this.gewaehlt = Math.round((von + bis) / 2);
    this.heil = heil.sort((a, b) => a - b);
    nrs.forEach((nr, i) => {
      const orig = (umrisse[i] ?? []).map((r) => vereinfachen(r));
      const imBereich = nr >= von && nr <= bis;
      const gewicht = imBereich ? bereichsGewichte(orig, scheibe(m.pos, m.idx, m.dreiecke, hoehen[i]), RAND_WEICH, ZUGABE) : orig.map((r) => new Float64Array(r.punkte.length));
      this.lagen.set(nr, { nr, z: hoehen[i], orig, neu: null, anker: false, gewicht });
    });
    const leer = [...this.lagen.values()].filter((l) => this.imBereich(l.nr) && !l.gewicht.some((g) => g.some((w) => w > 0)));
    if (leer.length === this.zahl) {
      this.schliessen();
      this.dienste.melden('In der markierten Stelle liegt kein Rand, den man ziehen könnte. Bitte die Außenseite anmalen, nicht Boden oder Deckel.');
      return false;
    }
    this.aufbauen();
    this.zeichnen();
    this.dienste.geaendert();
    return true;
  }

  /** Alles weg (Änderungen verworfen) */
  schliessen() {
    this.e = null;
    this.lagen.clear();
    this.heil = [];
    this.schritte = [];
    this.zug = null;
    this.schweben = null;
    this.gemerkt = [];
    this.merkenAbbrechen();
    this.fang = null;
    this.fangCache = null;
    this.idealCache.clear();
    this.automatik = false;
    const g = this.ansicht.stapel;
    for (const k of [...g.children]) {
      g.remove(k);
      (k as THREE.LineSegments).geometry?.dispose();
    }
    this.ansicht.steuerung.removeEventListener('change', this.kamerabild);
    this.svg?.remove();
    this.svg = null;
    this.ansicht.spaeterZeichnen();
    this.dienste.geaendert();
  }

  /** Werkzeug offen? Sonst bleibt alles gemerkt, ist aber nicht zu sehen */
  anzeigen(offen: boolean) {
    this.offen = offen;
    this.ansicht.stapel.visible = offen && this.aktiv;
    if (this.svg) this.svg.style.display = offen ? '' : 'none';
    this.ansicht.spaeterZeichnen();
  }

  // ------------------------------------------------------------ Befehle

  /** Gewählte Schicht ändern (Pfeil hoch/runter) */
  waehlen(nr: number) {
    if (!this.aktiv) return;
    this.gewaehlt = Math.min(this.bis, Math.max(this.von, Math.round(nr)));
    this.zeichnen();
    this.dienste.geaendert();
  }

  /** Alle Schichten der Stelle gleichmäßig zwischen der heilen Schicht darunter und darüber */
  automatikSetzen() {
    if (!this.aktiv) return;
    const vorher = this.schnappschuss();
    this.automatik = true;
    for (const l of this.lagen.values()) l.anker = false;
    this.neuBerechnen();
    this.schrittMerken(vorher);
  }

  /** Alles wieder wie im Modell */
  allesZurueck() {
    if (!this.aktiv || !this.geaendert) return;
    const vorher = this.schnappschuss();
    this.automatik = false;
    for (const l of this.lagen.values()) {
      l.anker = false;
      l.neu = null;
    }
    this.schrittMerken(vorher);
  }

  /** Letzte Änderung zurücknehmen (Strg+Z); false = es gab keine */
  rueckgaengig(): boolean {
    const s = this.schritte.pop();
    if (!s) return false;
    this.wiederherstellen(s);
    this.zeichnen();
    this.dienste.geaendert();
    return true;
  }

  /** Aufträge für den Rechenkern */
  schichtenFuerKern(): NeueSchicht[] {
    if (this.nurSchnell) this.neuBerechnen(true);
    return [...this.lagen.values()]
      .filter((l) => l.neu && this.imBereich(l.nr))
      .sort((a, b) => a.nr - b.nr)
      .map((l) => {
        const [unten, oben] = this.dienste.schichtGrenzen(l.nr);
        return { unten, oben, umrisse: l.neu! };
      });
  }

  /** Umriss einer Schicht, wie er gerade gilt (für Tests und die Vorführung) */
  umriss(nr: number): Umriss[] | undefined {
    const l = this.lagen.get(nr);
    return l ? (l.neu ?? l.orig) : undefined;
  }

  /** Umriss der Schicht nr, wie er genau zwischen der heilen Schicht darunter und darüber läge; fehlt eine Seite,
   *  wie die heilen Schichten der anderen Seite weiterlaufen (null = geht nicht) */
  private ideal(nr: number): Umriss[] | null {
    if (this.idealCache.has(nr)) return this.idealCache.get(nr)!;
    const l = this.lagen.get(nr);
    const nb = this.heileNachbarn();
    const lu = nb.unten !== null ? this.lagen.get(nb.unten) : undefined;
    const lo = nb.oben !== null ? this.lagen.get(nb.oben) : undefined;
    let u: Umriss[] | null = null;
    if (l && lu && lo && lu.orig.length && lo.orig.length) {
      const t = (l.z - lu.z) / (lo.z - lu.z || 1);
      u = zwischen(l.orig, l.gewicht, lu.orig, lo.orig, t);
    } else if (l && (lu || lo)) {
      // Nur eine Seite heil: so, wie die heilen Schichten dort weiterlaufen
      const virt = fortsetzungFuer(this.lagen, this.heil, (lu ?? lo)!, !lu, l.z);
      if (virt) u = zwischen(l.orig, l.gewicht, virt, null, 0);
    }
    this.idealCache.set(nr, u);
    return u;
  }

  /** Hinweis beim Einrasten auf dem gedachten Umriss */
  private idealText(): string {
    const nb = this.heileNachbarn();
    if (nb.unten !== null && nb.oben !== null) return 'Genau zwischen den heilen Schichten: die Stelle legt sich an';
    return nb.oben !== null ? 'Wie die heilen Schichten darüber weiterlaufen: die Stelle legt sich an' : 'Wie die heilen Schichten darunter weiterlaufen: die Stelle legt sich an';
  }

  /** Für die Vorführung: wo die Schicht nr zu packen ist und wohin sie gehört (Bildschirm) */
  zugFuerVorfuehrung(nr: number): { von: { x: number; y: number }; nach: { x: number; y: number } } | null {
    const g = this.griffpunkt(nr);
    const l = this.lagen.get(nr);
    if (!g || !l) return null;
    const ziel = this.ideal(nr) ?? (() => {
      const nb = this.heileNachbarn();
      const h = this.lagen.get(nb.unten ?? nb.oben ?? -1);
      return h ? h.orig : null;
    })();
    const q = ziel ? naechsterAufUmriss(ziel, g.p) : null;
    const nach = q ? this.aufSchirm(q.q, l.z) : null;
    return nach ? { von: { x: g.x, y: g.y }, nach } : null;
  }

  /** Bildschirmpunkt eines Randpunkts der Schicht nr, der in der Stelle liegt (für die Vorführung): weitester nach außen */
  griffpunkt(nr: number): { x: number; y: number; p: P } | null {
    const l = this.lagen.get(nr);
    if (!l || !this.e) return null;
    const u = l.neu ?? l.orig;
    // Der Punkt mit dem größten Gewicht, bei Gleichstand der weiteste von der Mitte der heilen Schicht
    const unten = this.lagen.get(this.heil.filter((h) => h < this.von).pop() ?? -1);
    let best: P | null = null;
    let bestW = -1;
    u.forEach((r, k) =>
      r.punkte.forEach((p, i) => {
        const w = l.gewicht[k]?.[i] ?? 0;
        const d = unten ? (naechsterAufUmriss(unten.orig, p)?.d ?? 0) : 0;
        const wert = w + d;
        if (w > 0.5 && wert > bestW) {
          bestW = wert;
          best = p;
        }
      }),
    );
    if (!best) return null;
    const s = this.aufSchirm(best, l.z);
    return s ? { ...s, p: best } : null;
  }

  /** Bildschirmpunkt eines Punkts (Teil-Koordinaten) */
  aufSchirm(p: P, z: number): { x: number; y: number } | null {
    if (!this.e) return null;
    const o = this.e.pick.position;
    const aus = [0, 0];
    return this.ansicht.bildschirmAbbildung()(p[0] + o.x, p[1] + o.y, z + o.z, aus) ? { x: aus[0], y: aus[1] } : null;
  }

  /** Höhe einer Schicht (Mitte), für die Vorführung */
  hoehe(nr: number): number | null {
    return this.lagen.get(nr)?.z ?? null;
  }

  /** Heile Schicht direkt über (1) oder unter (-1) der Stelle */
  heileNachbarn(): { unten: number | null; oben: number | null } {
    const u = this.heil.filter((h) => h < this.von);
    const o = this.heil.filter((h) => h > this.bis);
    return { unten: u.length ? u[u.length - 1] : null, oben: o.length ? o[0] : null };
  }

  private schnappschuss() {
    const neu = new Map<number, Umriss[] | null>();
    const anker = new Set<number>();
    for (const l of this.lagen.values()) {
      neu.set(l.nr, l.neu);
      if (l.anker) anker.add(l.nr);
    }
    return { neu, anker, automatik: this.automatik };
  }

  private wiederherstellen(s: ReturnType<Schichtstapel['schnappschuss']>) {
    this.automatik = s.automatik;
    this.nurSchnell = false;
    for (const l of this.lagen.values()) {
      l.neu = s.neu.get(l.nr) ?? null;
      l.anker = s.anker.has(l.nr);
    }
  }

  private schrittMerken(vorher: ReturnType<Schichtstapel['schnappschuss']>) {
    this.schritte.push(vorher);
    if (this.schritte.length > 100) this.schritte.shift();
    this.fangCache = null;
    this.zeichnen();
    this.dienste.geaendert();
  }

  /**
   * Schichten zwischen den Ankern (gezogene Schichten und heile Schichten) gleichmäßig mitnehmen.
   * `kraeftig`: danach gründlich senkrecht glätten (nach dem Loslassen, Automatik, vor dem Übernehmen);
   * sonst schnell (während die Maus zieht)
   */
  private neuBerechnen(kraeftig = true) {
    if (!this.automatik && ![...this.lagen.values()].some((l) => l.anker)) return;
    stapelRechnen(this.lagen, this.heil, this.von, this.bis, kraeftig ? GLATT_KRAEFTIG : GLATT_SCHNELL);
    this.nurSchnell = !kraeftig;
  }

  // ------------------------------------------------------------ Maus (vom Maler weitergereicht)

  /** Linke Taste gedrückt: auf einem Rand der Stelle → packen (true), sonst nichts (Ansicht dreht) */
  runter(ev: PointerEvent): boolean {
    if (!this.aktiv || !this.offen || !this.e) return false;
    const g = this.greifen(ev.clientX, ev.clientY);
    if (!g) return false;
    const l = this.lagen.get(g.nr)!;
    this.gewaehlt = g.nr;
    this.zug = { nr: g.nr, griff: g.p, basis: kopie(l.neu ?? l.orig), bewegt: false, vorher: this.schnappschuss() };
    this.maus = { x: ev.clientX, y: ev.clientY };
    this.ansicht.leinwand.style.cursor = 'grabbing';
    this.merkenAbbrechen();
    this.dienste.geaendert();
    this.zeichnen();
    return true;
  }

  /** Maus bewegt; true = das Ziehen hier hat sie verbraucht */
  bewegen(ev: PointerEvent, drin: boolean): boolean {
    if (!this.aktiv || !this.offen) return false;
    this.maus = drin || this.zug ? { x: ev.clientX, y: ev.clientY } : null;
    const z = this.zug;
    if (z) {
      const l = this.lagen.get(z.nr)!;
      const o = this.e!.pick.position;
      const hit = this.ansicht.aufHoehe(ev.clientX, ev.clientY, l.z + o.z);
      if (hit) {
        let ziel: P = [hit.x - o.x, hit.y - o.y];
        this.fang = this.einrastenBei(ziel, l, ev.clientX, ev.clientY);
        if (this.fang) ziel = this.fang.p;
        const d: P = [ziel[0] - z.griff[0], ziel[1] - z.griff[1]];
        const an = this.fang?.glyphe === 'kontur' && this.fang.nr !== undefined ? this.anlegeUmriss(this.fang.nr, l.nr) : null;
        // Auf dem Umriss einer heilen Schicht (oder genau dazwischen) eingerastet: Die ganze Stelle legt sich an ihn an
        l.neu = an ? zwischen(z.basis, l.gewicht, an, null, 0) : ziehenWeich(z.basis, l.gewicht, z.griff, d, this.weich);
        l.anker = true;
        z.bewegt = true;
        this.neuBerechnen(false);
        this.zeichnen();
      }
      this.merkenPruefen(ev.clientX, ev.clientY);
      this.overlay();
      return true;
    }
    if (!this.maus) {
      this.schweben = null;
      this.merkenAbbrechen();
      this.overlay();
      return false;
    }
    const g = this.greifen(ev.clientX, ev.clientY);
    const vorher = this.schweben?.nr ?? null;
    this.schweben = g;
    if ((g?.nr ?? null) !== vorher) this.zeichnen();
    this.ansicht.leinwand.style.cursor = g ? 'grab' : '';
    this.merkenPruefen(ev.clientX, ev.clientY);
    this.overlay();
    // Über einem Umriss: der Zeiger bleibt die Hand (sonst setzt die Ansicht ihren eigenen)
    return !!g;
  }

  hoch(_ev: PointerEvent): boolean {
    const z = this.zug;
    if (!z) return false;
    this.zug = null;
    this.ansicht.leinwand.style.cursor = 'grab';
    this.fang = null;
    if (z.bewegt) {
      this.neuBerechnen(true);
      this.schrittMerken(z.vorher);
    } else {
      this.zeichnen();
      this.dienste.geaendert();
    }
    this.overlay();
    return true;
  }

  /** Umriss, an den sich die Stelle beim Einrasten anlegt: eine heile Schicht oder IDEAL (für Schicht nr) */
  private anlegeUmriss(fangNr: number, nr: number): Umriss[] | null {
    if (fangNr === IDEAL) return this.ideal(nr);
    const h = this.lagen.get(fangNr);
    return h ? (h.neu ?? h.orig) : null;
  }

  /** Zug abbrechen (Esc während des Ziehens) */
  zugAbbrechen(): boolean {
    const z = this.zug;
    if (!z) return false;
    this.zug = null;
    this.fang = null;
    this.wiederherstellen(z.vorher);
    this.zeichnen();
    this.overlay();
    this.dienste.geaendert();
    return true;
  }

  /** Rand der Stelle unter der Maus (Bildschirm), die gewählte Schicht hat Vorrang */
  private greifen(x: number, y: number): { nr: number; p: P } | null {
    if (!this.e) return null;
    const abb = this.ansicht.bildschirmAbbildung();
    const o = this.e.pick.position;
    const a = [0, 0];
    const b = [0, 0];
    let best: { nr: number; p: P; d: number } | null = null;
    let gewaehlt: { nr: number; p: P; d: number } | null = null;
    for (let nr = this.von; nr <= this.bis; nr++) {
      const l = this.lagen.get(nr);
      if (!l || !this.sichtbar(nr)) continue;
      const u = l.neu ?? l.orig;
      u.forEach((r, k) => {
        const n = r.punkte.length;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          if ((l.gewicht[k][i] ?? 0) <= 0.05 && (l.gewicht[k][j] ?? 0) <= 0.05) continue;
          const p = r.punkte[i];
          const q = r.punkte[j];
          if (!abb(p[0] + o.x, p[1] + o.y, l.z + o.z, a) || !abb(q[0] + o.x, q[1] + o.y, l.z + o.z, b)) continue;
          const t = streckenT([x, y], [a[0], a[1]], [b[0], b[1]]);
          const sx = a[0] + (b[0] - a[0]) * t;
          const sy = a[1] + (b[1] - a[1]) * t;
          const d = Math.hypot(sx - x, sy - y);
          if (d > GREIF_PX) continue;
          const treffer = { nr, p: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t] as P, d };
          if (!best || d < best.d) best = treffer;
          if (nr === this.gewaehlt && (!gewaehlt || d < gewaehlt.d)) gewaehlt = treffer;
        }
      });
    }
    // (in forEach gesetzt, TypeScript sieht das nicht)
    const g = (gewaehlt ?? best) as { nr: number; p: P; d: number } | null;
    return g ? { nr: g.nr, p: g.p } : null;
  }

  // ------------------------------------------------------------ Einrasten und Spurlinien

  /** Punkte heiler Schichten (und schon gezogener), an denen man einrasten kann */
  private fangpunkte(): Fangpunkt[] {
    if (this.fangCache) return this.fangCache;
    const liste: Fangpunkt[] = [];
    for (const l of this.lagen.values()) {
      const quelle = this.heil.includes(l.nr) || l.anker;
      if (!quelle) continue;
      for (const f of fangpunkteVon(l.neu ?? l.orig)) liste.push({ ...f, z: l.z, nr: l.nr });
    }
    this.fangCache = liste;
    return liste;
  }

  /** Wohin rastet der gezogene Punkt ein? (Ebene der Schicht l, Maus bei x/y) */
  private einrastenBei(p: P, l: Lage, x: number, y: number): Fang | null {
    if (!this.e || (!this.einrasten && !this.spuren)) return null;
    const o = this.e.pick.position;
    const abb = this.ansicht.bildschirmAbbildung();
    const a = [0, 0];
    const schirm = (q: P): [number, number] | null => (abb(q[0] + o.x, q[1] + o.y, l.z + o.z, a) ? [a[0], a[1]] : null);
    // 1. Ecken und Mitten heiler Schichten, genau darüber oder darunter
    if (this.einrasten) {
      let best: { f: Fangpunkt; d: number } | null = null;
      for (const f of this.fangpunkte()) {
        if (f.nr === l.nr) continue;
        const s = schirm(f.p);
        if (!s) continue;
        const d = Math.hypot(s[0] - x, s[1] - y);
        if (d <= FANG_PX && (!best || d < best.d)) best = { f, d };
      }
      if (best) {
        return {
          p: [best.f.p[0], best.f.p[1]],
          text: `${best.f.art === 'ecke' ? 'Ecke' : 'Mitte'} von Schicht ${best.f.nr}`,
          glyphe: best.f.art,
          spuren: [{ punkt: best.f, richtung: null }],
        };
      }
    }
    // 2. Spurlinien durch gemerkte Punkte (x, y und entlang der Kante), Schnittpunkte zweier Linien
    if (this.spuren && this.gemerkt.length) {
      const linien: { punkt: Fangpunkt; richtung: P; d: number; q: P }[] = [];
      for (const g of this.gemerkt) {
        const richtungen: P[] = [[1, 0], [0, 1]];
        if (g.richtung && Math.abs(g.richtung[0]) > 0.02 && Math.abs(g.richtung[1]) > 0.02) richtungen.push(g.richtung);
        for (const r of richtungen) {
          const t = (p[0] - g.p[0]) * r[0] + (p[1] - g.p[1]) * r[1];
          const q: P = [g.p[0] + r[0] * t, g.p[1] + r[1] * t];
          const s = schirm(q);
          if (!s) continue;
          const d = Math.hypot(s[0] - x, s[1] - y);
          if (d <= SPUR_PX) linien.push({ punkt: g, richtung: r, d, q });
        }
      }
      // Fußpunkt eines gemerkten Punkts (genau senkrecht darüber/darunter)
      for (const g of this.gemerkt) {
        if (g.nr === l.nr) continue;
        const s = schirm(g.p);
        if (s && Math.hypot(s[0] - x, s[1] - y) <= FANG_PX)
          return { p: [g.p[0], g.p[1]], text: `Senkrecht über/unter Schicht ${g.nr}`, glyphe: g.art, spuren: [{ punkt: g, richtung: null }] };
      }
      if (linien.length >= 2) {
        linien.sort((u, v) => u.d - v.d);
        for (let i = 0; i < linien.length; i++) {
          for (let j = i + 1; j < linien.length; j++) {
            const u = linien[i];
            const v = linien[j];
            if (u.punkt === v.punkt && u.richtung === v.richtung) continue;
            const s = schneiden(u.punkt.p, u.richtung, v.punkt.p, v.richtung);
            if (!s) continue;
            const sp = schirm(s);
            if (sp && Math.hypot(sp[0] - x, sp[1] - y) <= FANG_PX)
              return { p: s, text: 'Schnittpunkt zweier Spurlinien', glyphe: 'schnitt', spuren: [{ punkt: u.punkt, richtung: u.richtung }, { punkt: v.punkt, richtung: v.richtung }] };
          }
        }
      }
      if (linien.length) {
        const u = linien.sort((a2, b2) => a2.d - b2.d)[0];
        const art = u.richtung[1] === 0 ? 'in x' : u.richtung[0] === 0 ? 'in y' : 'entlang der Kante';
        return { p: u.q, text: `Spur ${art} durch Schicht ${u.punkt.nr}`, glyphe: 'spur', spuren: [{ punkt: u.punkt, richtung: u.richtung }] };
      }
    }
    // 3. Umriss genau zwischen den heilen Schichten oder Umriss einer heilen Schicht (senkrecht darüber/darunter)
    if (this.einrasten) {
      let best: { q: P; d: number; nr: number } | null = null;
      const ideal = this.ideal(l.nr);
      for (const nr of ideal ? [IDEAL, ...this.heil] : this.heil) {
        const u = nr === IDEAL ? ideal : this.lagen.get(nr)?.orig;
        if (!u) continue;
        const n = naechsterAufUmriss(u, p);
        if (!n) continue;
        const s = schirm(n.q);
        if (!s) continue;
        // Genau dazwischen hat bei gleichem Abstand Vorrang (meist das, was man will)
        const d = Math.hypot(s[0] - x, s[1] - y) - (nr === IDEAL ? 1.5 : 0);
        if (d <= FANG_PX && (!best || d < best.d)) best = { q: n.q, d, nr };
      }
      if (best)
        return {
          p: best.q,
          text: best.nr === IDEAL ? this.idealText() : `Wie Schicht ${best.nr}: die Stelle legt sich an`,
          glyphe: 'kontur',
          spuren: [],
          nr: best.nr,
        };
    }
    return null;
  }

  /** Über einer Ecke oder Mitte kurz warten merkt sie (noch einmal: vergessen) */
  private merkenPruefen(x: number, y: number) {
    if (!this.spuren || !this.e) return this.merkenAbbrechen();
    const o = this.e.pick.position;
    const abb = this.ansicht.bildschirmAbbildung();
    const a = [0, 0];
    let best: { f: Fangpunkt; d: number } | null = null;
    const kandidaten: Fangpunkt[] = [...this.fangpunkte()];
    // Auch Ecken und Mitten der Schichten in der Stelle (z. B. eine schon richtige Kante)
    for (let nr = this.von; nr <= this.bis; nr++) {
      if (this.zug && nr === this.zug.nr) continue;
      const l = this.lagen.get(nr);
      if (l && (nr === this.gewaehlt || l.anker)) for (const f of fangpunkteVon(l.neu ?? l.orig)) kandidaten.push({ ...f, z: l.z, nr });
    }
    for (const f of kandidaten) {
      if (!abb(f.p[0] + o.x, f.p[1] + o.y, f.z + o.z, a)) continue;
      const d = Math.hypot(a[0] - x, a[1] - y);
      if (d <= SPUR_PX && (!best || d < best.d)) best = { f, d };
    }
    if (!best) return this.merkenAbbrechen();
    const schluessel = `${best.f.nr}:${best.f.p[0].toFixed(4)}:${best.f.p[1].toFixed(4)}`;
    if (this.merkKandidat?.schluessel === schluessel) return;
    this.merkenAbbrechen();
    const punkt = best.f;
    this.merkKandidat = {
      schluessel,
      punkt,
      zeit: performance.now(),
      uhr: window.setTimeout(() => {
        this.merkKandidat = null;
        const i = this.gemerkt.findIndex((g) => g.nr === punkt.nr && Math.hypot(g.p[0] - punkt.p[0], g.p[1] - punkt.p[1]) < 1e-6);
        if (i >= 0) this.gemerkt.splice(i, 1);
        else {
          this.gemerkt.push(punkt);
          if (this.gemerkt.length > MAX_GEMERKT) this.gemerkt.shift();
        }
        this.overlay();
      }, MERKEN_MS),
    };
  }

  private merkenAbbrechen() {
    if (this.merkKandidat) window.clearTimeout(this.merkKandidat.uhr);
    this.merkKandidat = null;
  }

  /** Zahl der gemerkten Punkte (Spurlinien) */
  get gemerkte(): number {
    return this.gemerkt.length;
  }

  /** Gemerkte Punkte vergessen */
  gemerktLeeren() {
    this.gemerkt = [];
    this.overlay();
  }

  /** Einen Punkt merken (für Tests und die Vorführung) */
  merken(f: Fangpunkt) {
    this.gemerkt.push(f);
    this.overlay();
  }

  /** Ecken und Mitten einer Schicht (für Tests und die Vorführung) */
  fangpunkteDer(nr: number): Fangpunkt[] {
    const l = this.lagen.get(nr);
    return l ? fangpunkteVon(l.neu ?? l.orig).map((f) => ({ ...f, z: l.z, nr })) : [];
  }

  // ------------------------------------------------------------ Zeichnen

  private aufbauen() {
    this.ansicht.steuerung.addEventListener('change', this.kamerabild);
    if (this.svg) return;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'stapel-hilfen');
    svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:6;overflow:visible';
    this.ansicht.behaelter.appendChild(svg);
    this.svg = svg;
  }

  /** Umrisse als Linien im Modell */
  zeichnen() {
    const g = this.ansicht.stapel;
    for (const k of [...g.children]) {
      g.remove(k);
      (k as THREE.LineSegments).geometry?.dispose();
    }
    if (!this.e) {
      this.ansicht.spaeterZeichnen();
      return;
    }
    g.position.copy(this.e.pick.position);
    g.visible = this.offen;
    const vorne: number[] = [];
    const vorneF: number[] = [];
    const hinten: number[] = [];
    const hintenF: number[] = [];
    const schweben = this.zug?.nr ?? this.schweben?.nr ?? null;
    for (const l of this.lagen.values()) {
      const u = l.neu ?? l.orig;
      const bereich = this.imBereich(l.nr);
      if (bereich && !this.sichtbar(l.nr)) continue;
      const heil = this.heil.includes(l.nr);
      const nah = heil && (l.nr === this.von - 1 || l.nr === this.bis + 1);
      // Den ganzen Umriss nur bei der gewählten Schicht, sonst nur die Stelle (sonst wird es unübersichtlich)
      const ganz = !bereich || l.nr === schweben || l.nr === this.gewaehlt;
      const farbe = !bereich
        ? nah
          ? FARBE_HEIL
          : FARBE_UMFELD
        : l.nr === schweben || l.nr === this.gewaehlt
          ? FARBE_GEWAEHLT
          : l.neu
            ? FARBE_GEAENDERT
            : FARBE_BEREICH;
      u.forEach((r, k) => {
        const n = r.punkte.length;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const p = r.punkte[i];
          const q = r.punkte[j];
          const drin = bereich ? (l.gewicht[k][i] ?? 0) > 0.05 || (l.gewicht[k][j] ?? 0) > 0.05 : nah;
          if (!drin && !ganz) continue;
          const ziel = drin ? vorne : hinten;
          const zf = drin ? vorneF : hintenF;
          const c = drin ? farbe : bereich ? FARBE_AUSSEN : farbe;
          ziel.push(p[0], p[1], l.z, q[0], q[1], l.z);
          zf.push(c.r, c.g, c.b, c.r, c.g, c.b);
        }
      });
    }
    const linien = (pos: number[], farben: number[], deckend: boolean, ordnung: number, deckkraft: number) => {
      if (!pos.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(farben, 3));
      const mat = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: !deckend, depthWrite: false, transparent: true, opacity: deckkraft });
      const ls = new THREE.LineSegments(geo, mat);
      ls.renderOrder = ordnung;
      ls.frustumCulled = false;
      ls.raycast = () => {};
      g.add(ls);
    };
    linien(hinten, hintenF, false, 14, 0.55);
    linien(vorne, vorneF, true, 15, 1);
    this.ansicht.spaeterZeichnen();
    this.overlay();
  }

  /** Hilfen auf dem Bildschirm: gemerkte Punkte, Spurlinien, Einrast-Zeichen */
  overlay() {
    const svg = this.svg;
    if (!svg) return;
    if (!this.e || !this.offen) {
      svg.innerHTML = '';
      return;
    }
    const o = this.e.pick.position;
    const abb = this.ansicht.bildschirmAbbildung();
    const r = this.ansicht.behaelter.getBoundingClientRect();
    const a = [0, 0];
    const s = (p: P, z: number): [number, number] | null => (abb(p[0] + o.x, p[1] + o.y, z + o.z, a) ? [a[0] - r.left, a[1] - r.top] : null);
    const teile: string[] = [];
    // Gemerkte Punkte: kleines Plus (wie in AutoCAD)
    for (const g of this.gemerkt) {
      const q = s(g.p, g.z);
      if (!q) continue;
      teile.push(`<path d="M${q[0] - 6},${q[1]}h12M${q[0]},${q[1] - 6}v12" stroke="#000" stroke-width="4" opacity=".5"/><path d="M${q[0] - 6},${q[1]}h12M${q[0]},${q[1] - 6}v12" stroke="#ffbe0b" stroke-width="2"/>`);
    }
    // Merken läuft: Kreis um den Punkt
    if (this.merkKandidat) {
      const q = s(this.merkKandidat.punkt.p, this.merkKandidat.punkt.z);
      if (q) teile.push(`<circle cx="${q[0]}" cy="${q[1]}" r="9" fill="none" stroke="#ffbe0b" stroke-width="1.5" stroke-dasharray="3 3"/>`);
    }
    const f = this.fang;
    const z = this.zug;
    if (f && z) {
      const l = this.lagen.get(z.nr)!;
      const ziel = s(f.p, l.z);
      for (const sp of f.spuren) {
        // Senkrechte gedachte Linie vom gemerkten Punkt bis in die Ebene der gezogenen Schicht
        const oben = s(sp.punkt.p, sp.punkt.z);
        const fuss = s(sp.punkt.p, l.z);
        if (oben && fuss) teile.push(strich(oben, fuss));
        if (sp.richtung && fuss && ziel) {
          // Waagerechte Spur vom Fußpunkt bis über die Maus hinaus
          const weiter: P = [f.p[0] + (f.p[0] - sp.punkt.p[0]) * 0.15, f.p[1] + (f.p[1] - sp.punkt.p[1]) * 0.15];
          const w = s(weiter, l.z);
          teile.push(strich(fuss, w ?? ziel));
        }
      }
      if (f.nr !== undefined) {
        // Der Umriss der heilen Schicht, gedacht in der Ebene der gezogenen Schicht
        for (const ring of this.anlegeUmriss(f.nr, z.nr) ?? []) {
          const pts: string[] = [];
          for (const p of ring.punkte) {
            const q = s(p, l.z);
            if (q) pts.push(`${q[0].toFixed(1)},${q[1].toFixed(1)}`);
          }
          if (pts.length > 2) teile.push(`<polygon points="${pts.join(' ')}" fill="none" stroke="${f.nr === IDEAL ? '#1fc8a8' : '#3a86ff'}" stroke-width="1.5" stroke-dasharray="5 4"/>`);
        }
      }
      if (ziel) {
        teile.push(glyphe(f.glyphe, ziel));
        teile.push(
          `<text x="${ziel[0] + 14}" y="${ziel[1] + 26}" font-size="12" font-family="Nunito, sans-serif" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke">${f.text}</text>`,
        );
      }
    }
    svg.innerHTML = teile.join('');
  }
}

// ------------------------------------------------------------------ Hilfen (rein rechnerisch, getestet)

function strich(a: [number, number], b: [number, number]): string {
  return `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#000" stroke-width="3" opacity=".35"/><line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#ffbe0b" stroke-width="1.5" stroke-dasharray="6 4"/>`;
}

function glyphe(art: Fang['glyphe'], [x, y]: [number, number]): string {
  const st = 'fill="none" stroke="#ffbe0b" stroke-width="2"';
  switch (art) {
    case 'ecke':
      return `<rect x="${x - 6}" y="${y - 6}" width="12" height="12" ${st}/>`;
    case 'mitte':
      return `<path d="M${x},${y - 7}L${x + 7},${y + 5}L${x - 7},${y + 5}Z" ${st}/>`;
    case 'schnitt':
      return `<path d="M${x - 6},${y - 6}L${x + 6},${y + 6}M${x + 6},${y - 6}L${x - 6},${y + 6}" ${st}/>`;
    case 'spur':
      return `<path d="M${x - 6},${y}h12M${x},${y - 6}v12" ${st}/>`;
    default:
      return `<path d="M${x - 6},${y - 6}L${x + 6},${y - 6}L${x - 6},${y + 6}L${x + 6},${y + 6}Z" ${st}/>`;
  }
}

function kopie(u: Umriss[]): Umriss[] {
  return u.map((r) => ({ punkte: r.punkte.map((p): P => [p[0], p[1]]), farben: r.farben.slice() }));
}

function gleich(a: Umriss[], b: Umriss[]): boolean {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) {
    const p = a[k].punkte;
    const q = b[k].punkte;
    if (p.length !== q.length) return false;
    for (let i = 0; i < p.length; i++) if (Math.abs(p[i][0] - q[i][0]) > 1e-6 || Math.abs(p[i][1] - q[i][1]) > 1e-6) return false;
  }
  return true;
}

/** Anteil t (0..1) des nächsten Punkts auf der Strecke a–b */
function streckenT(p: P, a: P, b: P): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  return l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
}

/** Nächster Punkt auf einem Umriss */
export function naechsterAufUmriss(u: Umriss[], p: P): { q: P; d: number; ring: number; kante: number } | null {
  let best: { q: P; d: number; ring: number; kante: number } | null = null;
  u.forEach((r, k) => {
    const n = r.punkte.length;
    for (let i = 0; i < n; i++) {
      const a = r.punkte[i];
      const b = r.punkte[(i + 1) % n];
      const t = streckenT(p, a, b);
      const q: P = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (!best || d < best.d) best = { q, d, ring: k, kante: i };
    }
  });
  return best;
}

/** Schnitt der markierten Dreiecke mit der Ebene z: Strecken x1,y1,x2,y2,… */
export function scheibe(pos: Float32Array, idx: Uint32Array, dreiecke: number[], z: number): number[] {
  const aus: number[] = [];
  const pt: number[] = [];
  for (const d of dreiecke) {
    pt.length = 0;
    for (let k = 0; k < 3; k++) {
      const a = idx[d * 3 + k] * 3;
      const b = idx[d * 3 + ((k + 1) % 3)] * 3;
      const za = pos[a + 2] - z;
      const zb = pos[b + 2] - z;
      if ((za < 0 && zb >= 0) || (za >= 0 && zb < 0)) {
        const t = za / (za - zb);
        pt.push(pos[a] + (pos[b] - pos[a]) * t, pos[a + 1] + (pos[b + 1] - pos[a + 1]) * t);
      }
    }
    if (pt.length >= 4) aus.push(pt[0], pt[1], pt[2], pt[3]);
  }
  return aus;
}

/** Je Punkt eines Umrisses: liegt er in der markierten Stelle (1), daneben (0) oder am Rand weich dazwischen */
export function bereichsGewichte(u: Umriss[], strecken: number[], rand: number, zugabe = 0): Float64Array[] {
  const innen = 0.05;
  // Gewicht 1 bis `zugabe` über die gemalten Strecken hinaus (man malt eher etwas knapp), dann weich bis `zugabe + rand`
  const voll = innen + zugabe;
  const ende = zugabe + rand;
  return u.map((r) => {
    const w = new Float64Array(r.punkte.length);
    if (!strecken.length) return w;
    r.punkte.forEach((p, i) => {
      let d = Infinity;
      for (let s = 0; s < strecken.length; s += 4) {
        const a: P = [strecken[s], strecken[s + 1]];
        const b: P = [strecken[s + 2], strecken[s + 3]];
        const t = streckenT(p, a, b);
        d = Math.min(d, Math.hypot(a[0] + (b[0] - a[0]) * t - p[0], a[1] + (b[1] - a[1]) * t - p[1]));
        if (d <= voll) break;
      }
      if (d <= voll) w[i] = 1;
      else if (d < ende) {
        const x = 1 - (d - voll) / (ende - voll);
        w[i] = x * x * (3 - 2 * x);
      }
    });
    return w;
  });
}

/** Umriss mit Längen entlang des Rands (für Punkte nach Bogenlänge) */
interface Ring {
  q: P[];
  /** Länge bis Punkt i (bis[n] = ganze Länge) */
  bis: number[];
}

function ringVon(r: Umriss): Ring {
  const q = r.punkte;
  const bis = [0];
  for (let i = 1; i <= q.length; i++) {
    const a = q[i - 1];
    const b = q[i % q.length];
    bis.push(bis[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  return { q, bis };
}

/** Nächster Punkt auf den Ringen: Ring, Bogenlänge s */
function projektion(ringe: Ring[], p: P): { ring: number; s: number } | null {
  let best: { ring: number; s: number; d: number } | null = null;
  ringe.forEach((r, k) => {
    const n = r.q.length;
    for (let i = 0; i < n; i++) {
      const a = r.q[i];
      const b = r.q[(i + 1) % n];
      const t = streckenT(p, a, b);
      const d = Math.hypot(a[0] + (b[0] - a[0]) * t - p[0], a[1] + (b[1] - a[1]) * t - p[1]);
      if (!best || d < best.d) best = { ring: k, s: r.bis[i] + (r.bis[i + 1] - r.bis[i]) * t, d };
    }
  });
  const g = best as { ring: number; s: number; d: number } | null;
  return g ? { ring: g.ring, s: g.s } : null;
}

/** Punkt und Richtung (Länge 1) auf dem Ring bei Bogenlänge s */
function punktAuf(r: Ring, s: number): { p: P; t: P } {
  const n = r.q.length;
  const L = r.bis[n] || 1;
  const x = ((s % L) + L) % L;
  let lo = 0;
  let hi = n;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (r.bis[m] <= x) lo = m;
    else hi = m;
  }
  const a = r.q[lo];
  const b = r.q[(lo + 1) % n];
  const l = r.bis[lo + 1] - r.bis[lo] || 1;
  const t = (x - r.bis[lo]) / l;
  return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], t: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
}

/**
 * Kanten eines Umrisses in einem Gitter, für viele Fragen „nächster Punkt auf dem Umriss“ hintereinander.
 * Liefert dasselbe wie naechsterAufUmriss, sucht aber nur in den Gitterzellen um den Punkt herum.
 */
export class Kantensuche {
  private readonly k: Float64Array; // ax, ay, bx, by je Kante
  private readonly zellen = new Map<number, number[]>();
  private readonly lo: P;
  private readonly zelle: number;
  private readonly nx: number;
  private readonly ny: number;

  constructor(u: Umriss[]) {
    const kanten: number[] = [];
    let lx = Infinity;
    let ly = Infinity;
    let hx = -Infinity;
    let hy = -Infinity;
    let laenge = 0;
    for (const r of u) {
      const n = r.punkte.length;
      for (let i = 0; i < n; i++) {
        const a = r.punkte[i];
        const b = r.punkte[(i + 1) % n];
        kanten.push(a[0], a[1], b[0], b[1]);
        lx = Math.min(lx, a[0]);
        ly = Math.min(ly, a[1]);
        hx = Math.max(hx, a[0]);
        hy = Math.max(hy, a[1]);
        laenge += Math.hypot(b[0] - a[0], b[1] - a[1]);
      }
    }
    this.k = Float64Array.from(kanten);
    const zahl = kanten.length / 4;
    this.lo = [lx, ly];
    // Zellen etwa doppelt so groß wie eine Kante, aber höchstens 256 × 256
    this.zelle = Math.max(zahl ? (2 * laenge) / zahl : 1, (hx - lx) / 256, (hy - ly) / 256, 1e-6);
    this.nx = Math.floor((hx - lx) / this.zelle) + 1;
    this.ny = Math.floor((hy - ly) / this.zelle) + 1;
    for (let e = 0; e < zahl; e++) {
      const [ax, ay, bx, by] = [this.k[4 * e], this.k[4 * e + 1], this.k[4 * e + 2], this.k[4 * e + 3]];
      const x0 = Math.floor((Math.min(ax, bx) - lx) / this.zelle);
      const x1 = Math.floor((Math.max(ax, bx) - lx) / this.zelle);
      const y0 = Math.floor((Math.min(ay, by) - ly) / this.zelle);
      const y1 = Math.floor((Math.max(ay, by) - ly) / this.zelle);
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++) {
          const s = x * 65536 + y;
          const l = this.zellen.get(s);
          if (l) l.push(e);
          else this.zellen.set(s, [e]);
        }
    }
  }

  /** Nächster Punkt auf dem Umriss (null bei leerem Umriss) */
  naechster(px: number, py: number): P | null {
    if (!this.k.length) return null;
    const cx = Math.floor((px - this.lo[0]) / this.zelle);
    const cy = Math.floor((py - this.lo[1]) / this.zelle);
    // Abstand des Punkts zum Gitter (in Zellen): erst ab da kann etwas gefunden werden
    const aussen = Math.max(0, -cx, cx - this.nx + 1, -cy, cy - this.ny + 1);
    const grenze = aussen + this.nx + this.ny + 2;
    let bd = Infinity;
    let bx = 0;
    let by = 0;
    for (let r = aussen; r <= grenze; r++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || x >= this.nx) continue;
        const rand = x === cx - r || x === cx + r;
        for (let y = cy - r; y <= cy + r; y += rand ? 1 : 2 * r || 1) {
          if (y < 0 || y >= this.ny) continue;
          const l = this.zellen.get(x * 65536 + y);
          if (!l) continue;
          for (const e of l) {
            const ax = this.k[4 * e];
            const ay = this.k[4 * e + 1];
            const dx = this.k[4 * e + 2] - ax;
            const dy = this.k[4 * e + 3] - ay;
            const l2 = dx * dx + dy * dy;
            let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const qx = ax + dx * t;
            const qy = ay + dy * t;
            const d = (qx - px) * (qx - px) + (qy - py) * (qy - py);
            if (d < bd) {
              bd = d;
              bx = qx;
              by = qy;
            }
          }
        }
      }
      // Alles, was noch nicht angesehen ist, liegt mindestens r Zellen weit weg
      if (bd < Infinity && Math.sqrt(bd) <= r * this.zelle) break;
    }
    return bd < Infinity ? [bx, by] : null;
  }
}

/** Gedachter Umriss zwischen zwei Schichten (t = 0 unten): jeder Punkt unten wandert zum nächsten oben */
export function zielUmriss(unten: Umriss[] | null, oben: Umriss[] | null, t: number): Umriss[] | null {
  if (!unten || !oben) return unten ?? oben;
  const suche = new Kantensuche(oben);
  return unten.map((r) => ({
    punkte: r.punkte.map((p): P => {
      const b = suche.naechster(p[0], p[1]);
      return b ? [p[0] + (b[0] - p[0]) * t, p[1] + (b[1] - p[1]) * t] : [p[0], p[1]];
    }),
    farben: r.farben.slice(),
  }));
}

/**
 * Eine Schicht zwischen zwei anderen: Die Punkte in der Stelle legen sich auf den gedachten Umriss
 * zwischen den Schichten darunter und darüber (Höhe t, 0 = unten). Fehlt eine Seite, zählt nur die andere.
 *
 * Wo die Stelle auf der Schicht anfängt und aufhört, liegt die Schicht schon richtig. Die Punkte
 * dazwischen kommen in derselben Reihenfolge und nach Bogenlänge verteilt auf den gedachten Umriss
 * (so faltet sich nichts). Weicht der gedachte Umriss an den Enden ab (z. B. an einer Kuppel, die
 * zwischen den heilen Schichten bauchig ist), wird diese Abweichung über die Stelle mitgenommen
 * (Randausgleich, quer zum Rand und entlang). So bleibt die Schicht ohne Knick und folgt der Rundung.
 */
export function zwischen(orig: Umriss[], gewicht: Float64Array[], unten: Umriss[] | null, oben: Umriss[] | null, t: number): Umriss[] {
  const ziel = zielUmriss(unten, oben, t);
  const ringe = ziel ? ziel.filter((r) => r.punkte.length >= 2).map(ringVon) : [];
  return orig.map((r, k) => {
    const q = r.punkte;
    const n = q.length;
    const w = (i: number) => gewicht[k]?.[i] ?? 0;
    const aus = q.map((p): P => [p[0], p[1]]);
    const hin = (i: number, x: P) => {
      aus[i] = [q[i][0] + (x[0] - q[i][0]) * w(i), q[i][1] + (x[1] - q[i][1]) * w(i)];
    };
    const naechster = (i: number) => {
      const z = ziel ? naechsterAufUmriss(ziel, q[i])?.q : undefined;
      if (z) hin(i, z);
    };
    if (!ringe.length) return { punkte: aus, farben: r.farben.slice() };
    const draussen = q.findIndex((_, i) => w(i) <= 0);
    if (draussen < 0) {
      // Der ganze Ring liegt in der Stelle: jeder Punkt auf den nächsten Punkt des gedachten Umrisses
      for (let i = 0; i < n; i++) naechster(i);
      return { punkte: aus, farben: r.farben.slice() };
    }
    // Läufe von Punkten in der Stelle (ringsum), je mit dem Punkt davor (a) und danach (b)
    let s = 1;
    while (s < n) {
      const j = (draussen + s) % n;
      if (w(j) <= 0) {
        s++;
        continue;
      }
      const lauf = [j];
      while (s + lauf.length < n && w((j + lauf.length) % n) > 0) lauf.push((j + lauf.length) % n);
      s += lauf.length;
      const a = (j - 1 + n) % n;
      const b = (lauf[lauf.length - 1] + 1) % n;
      const pa = projektion(ringe, q[a]);
      const pb = projektion(ringe, q[b]);
      if (!pa || !pb || pa.ring !== pb.ring) {
        for (const i of lauf) naechster(i);
        continue;
      }
      const ring = ringe[pa.ring];
      const LT = ring.bis[ring.q.length];
      const ds = (((pb.s - pa.s) % LT) + LT) % LT;
      // Bogenlänge entlang der Schicht von a über den Lauf bis b
      const kette = [a, ...lauf, b];
      const bis: number[] = [0];
      for (let m = 1; m < kette.length; m++) bis.push(bis[m - 1] + Math.hypot(q[kette[m]][0] - q[kette[m - 1]][0], q[kette[m]][1] - q[kette[m - 1]][1]));
      const L = bis[bis.length - 1] || 1;
      // Abweichung an den Enden, quer zum Rand (+ = links der Richtung) und entlang
      const rest = (i: number, sz: number): P => {
        const { p, t: [tx, ty] } = punktAuf(ring, sz);
        const dx = q[i][0] - p[0];
        const dy = q[i][1] - p[1];
        return [dx * -ty + dy * tx, dx * tx + dy * ty];
      };
      const ra = rest(a, pa.s);
      const rb = rest(b, pa.s + ds);
      for (let m = 1; m < kette.length - 1; m++) {
        const f = bis[m] / L;
        const { p, t: [tx, ty] } = punktAuf(ring, pa.s + ds * f);
        const quer = ra[0] + (rb[0] - ra[0]) * f;
        const lang = ra[1] + (rb[1] - ra[1]) * f;
        hin(kette[m], [p[0] - quer * ty + lang * tx, p[1] + quer * tx + lang * ty]);
      }
    }
    return { punkte: aus, farben: r.farben.slice() };
  });
}

/**
 * Fehlt auf einer Seite eine heile Schicht (Stelle ganz unten oder ganz oben im Teil): gedachter
 * Umriss in Höhe z, der die Schräge der anderen Seite fortsetzt. h1 in Höhe z1 ist die nächste
 * Stütze, h2 in Höhe z2 eine weiter entfernte heile Schicht derselben Seite. Jeder Punkt von h1 geht
 * zum nächsten Punkt von h2 und von dort aus linear weiter (t < 0). Bei einer senkrechten Wand ist
 * das wieder h1. null, wenn die Ringzahl nicht passt oder z zu weit weg liegt (mehr als achtmal so
 * weit wie h2 von h1).
 */
export function fortsetzen(h1: Umriss[], z1: number, h2: Umriss[], z2: number, z: number): Umriss[] | null {
  if (!h1.length || h1.length !== h2.length || Math.abs(z2 - z1) < 1e-9) return null;
  if (Math.abs(z - z1) > 8 * Math.abs(z2 - z1)) return null;
  const t = (z - z1) / (z2 - z1);
  const k2 = h2.map(kennwerte);
  const suchen = h2.map((r) => new Kantensuche([r]));
  return h1.map((r) => {
    // Zugehöriger Ring in h2: gleiche Drehrichtung, nächster Schwerpunkt. Erst um die Verschiebung des
    // Schwerpunkts versetzen, dann den nächsten Punkt suchen: so wird auch eine Wand richtig fortgesetzt,
    // die entlang ihrer selbst wandert (z. B. die Vorderseite eines schrägen Prismas)
    const k1 = kennwerte(r);
    let j = -1;
    for (let i = 0; i < k2.length; i++) {
      if (k2[i].flaeche > 0 !== k1.flaeche > 0) continue;
      if (j < 0 || Math.hypot(k2[i].mitte[0] - k1.mitte[0], k2[i].mitte[1] - k1.mitte[1]) < Math.hypot(k2[j].mitte[0] - k1.mitte[0], k2[j].mitte[1] - k1.mitte[1])) j = i;
    }
    if (j < 0) return { punkte: r.punkte.map((p): P => [p[0], p[1]]), farben: r.farben.slice() };
    const dx = k2[j].mitte[0] - k1.mitte[0];
    const dy = k2[j].mitte[1] - k1.mitte[1];
    // Was über die Verschiebung hinausgeht (z. B. Verjüngung), wird mit t vervielfacht, ganz unten im
    // Teil bis zum Achtfachen. Dabei würden kleine Unterschiede, wie die Schichten eine Rundung in
    // Stücke teilen, zu Zacken und Schlaufen. Darum diesen Rest erst entlang des Rings glätten.
    const rest = r.punkte.map((p): P => {
      const b = suchen[j].naechster(p[0] + dx, p[1] + dy) ?? [p[0] + dx, p[1] + dy];
      return [b[0] - p[0] - dx, b[1] - p[1] - dy];
    });
    const glatt = entlangGlaetten(r.punkte, rest, FORTSETZEN_GLATT);
    return {
      punkte: r.punkte.map((p, i): P => [p[0] + (dx + glatt[i][0]) * t, p[1] + (dy + glatt[i][1]) * t]),
      farben: r.farben.slice(),
    };
  });
}

/** Breite (mm, Gauß-σ entlang des Rands), mit der der Rest beim Fortsetzen geglättet wird */
const FORTSETZEN_GLATT = 1;

/** Werte je Punkt eines geschlossenen Rings entlang des Rands glätten (Gauß nach Bogenlänge, ±3σ) */
function entlangGlaetten(q: P[], werte: P[], sigma: number): P[] {
  const n = q.length;
  if (n < 3) return werte.map((w): P => [w[0], w[1]]);
  const lang: number[] = [];
  for (let i = 0; i < n; i++) lang.push(Math.hypot(q[(i + 1) % n][0] - q[i][0], q[(i + 1) % n][1] - q[i][1]));
  const umfang = lang.reduce((a, b) => a + b, 0);
  const weit = Math.min(3 * sigma, umfang / 2);
  return werte.map((w, i): P => {
    let sx = w[0];
    let sy = w[1];
    let sg = 1;
    for (const richtung of [1, -1]) {
      let d = 0;
      let j = i;
      for (let k = 1; k < n; k++) {
        d += richtung > 0 ? lang[j] : lang[(j - 1 + n) % n];
        j = (j + richtung + n) % n;
        if (d > weit) break;
        const g = Math.exp(-(d * d) / (2 * sigma * sigma));
        sx += werte[j][0] * g;
        sy += werte[j][1] * g;
        sg += g;
      }
    }
    return [sx / sg, sy / sg];
  });
}

/** Fläche (gegen den Uhrzeigersinn positiv) und Schwerpunkt eines Rings */
function kennwerte(r: Umriss): { flaeche: number; mitte: P } {
  const q = r.punkte;
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < q.length; i++) {
    const [x0, y0] = q[i];
    const [x1, y1] = q[(i + 1) % q.length];
    const k = x0 * y1 - x1 * y0;
    a += k;
    cx += (x0 + x1) * k;
    cy += (y0 + y1) * k;
  }
  return Math.abs(a) < 1e-12 ? { flaeche: 0, mitte: q[0] ?? [0, 0] } : { flaeche: a / 2, mitte: [cx / (3 * a), cy / (3 * a)] };
}

/** Fortsetzung für Schicht in Höhe z ab der Stütze s1 (oben = die Stützen liegen darüber), mit der weitesten heilen Schicht dahinter */
function fortsetzungFuer(lagen: Map<number, Lage>, heil: number[], s1: Lage, oben: boolean, z: number): Umriss[] | null {
  const weiter = heil.filter((h) => (oben ? h > s1.nr : h < s1.nr));
  const nr2 = oben ? weiter[weiter.length - 1] : weiter[0];
  const s2 = nr2 !== undefined ? lagen.get(nr2) : undefined;
  return s2 ? fortsetzen(s1.neu ?? s1.orig, s1.z, s2.neu ?? s2.orig, s2.z, z) : null;
}

/**
 * Schichten von..bis (ohne Anker) aus den Ankern (gezogene Schichten) und den heilen Nachbarn neu
 * rechnen, danach senkrecht glätten. Zwischen zwei Stützen gleichmäßig; fehlt auf einer Seite eine
 * Stütze, setzt sich die Schräge der anderen Seite fort (sonst würde z. B. ein schräges Bein ganz
 * unten im Teil auf die Lage der ersten heilen Schicht springen).
 */
export function stapelRechnen(lagen: Map<number, Lage>, heil: number[], von: number, bis: number, durchgaenge: number) {
  const anker = [...lagen.values()].filter((l) => l.anker).map((l) => l.nr);
  const u = heil.filter((h) => h < von);
  const o = heil.filter((h) => h > bis);
  const nbUnten = u.length ? u[u.length - 1] : null;
  const nbOben = o.length ? o[0] : null;
  const stuetzen = [...anker, ...(nbUnten !== null ? [nbUnten] : []), ...(nbOben !== null ? [nbOben] : [])].sort((a, b) => a - b);
  for (let nr = von; nr <= bis; nr++) {
    const l = lagen.get(nr);
    if (!l || l.anker) continue;
    const unten = stuetzen.filter((s) => s < nr).pop();
    const oben = stuetzen.find((s) => s > nr);
    const lu = unten !== undefined ? lagen.get(unten) : undefined;
    const lo = oben !== undefined ? lagen.get(oben) : undefined;
    if (!lu && !lo) {
      l.neu = null;
      continue;
    }
    let neu: Umriss[];
    if (lu && lo) {
      const t = (l.z - lu.z) / (lo.z - lu.z || 1);
      neu = zwischen(l.orig, l.gewicht, lu.neu ?? lu.orig, lo.neu ?? lo.orig, t);
    } else {
      const s1 = (lu ?? lo)!;
      const ziel = fortsetzungFuer(lagen, heil, s1, !lu, l.z) ?? s1.neu ?? s1.orig;
      neu = zwischen(l.orig, l.gewicht, ziel, null, 0);
    }
    l.neu = gleich(neu, l.orig) ? null : neu;
  }
  // Die geänderten Schichten (ohne Anker) senkrecht glätten: Nachbarschichten springen sonst gegeneinander
  const nrs: number[] = [];
  for (let nr = von - 1; nr <= bis + 1; nr++) nrs.push(nr);
  const stapel = nrs.map((nr): GlattLage | null => {
    const l = lagen.get(nr);
    if (!l) return null;
    return { umriss: l.neu ?? l.orig, gewicht: l.gewicht, fest: nr < von || nr > bis || l.anker || !l.neu };
  });
  const glatt = senkrechtGlaetten(stapel, durchgaenge);
  nrs.forEach((nr, k) => {
    const l = lagen.get(nr);
    if (!l || !stapel[k] || stapel[k]!.fest) return;
    l.neu = gleich(glatt[k], l.orig) ? null : glatt[k];
  });
  // Sicherheitsnetz: kleine Schlaufen kappen (auch in gezogenen Schichten)
  for (let nr = von; nr <= bis; nr++) {
    const l = lagen.get(nr);
    if (l?.neu) l.neu = schlaufenKappen(l.neu);
  }
}

/** Eine Schlaufe gilt als klein (wird gekappt), wenn sie höchstens so lang ist (mm) … */
const SCHLAUFE_MM = 5;
/** … oder höchstens diesen Anteil des Ringumfangs hat */
const SCHLAUFE_ANTEIL = 0.05;

/** Echte Kreuzungen eines Rings: Paare von Kanten (i < j), nach x sortiert gesucht */
function kreuzungen(q: P[]): [number, number][] {
  const n = q.length;
  const lo = (i: number) => Math.min(q[i][0], q[(i + 1) % n][0]);
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => lo(a) - lo(b));
  const ccw = (a: P, b: P, c: P) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const gleichP = (x: P, y: P) => Math.abs(x[0] - y[0]) < 1e-12 && Math.abs(x[1] - y[1]) < 1e-12;
  const aus: [number, number][] = [];
  for (let a = 0; a < n; a++) {
    const i = idx[a];
    const p = q[i];
    const r = q[(i + 1) % n];
    const maxX = Math.max(p[0], r[0]);
    for (let b = a + 1; b < n; b++) {
      const j = idx[b];
      const s2 = q[j];
      const t2 = q[(j + 1) % n];
      if (Math.min(s2[0], t2[0]) > maxX) break;
      if (gleichP(p, s2) || gleichP(p, t2) || gleichP(r, s2) || gleichP(r, t2)) continue;
      if (ccw(p, r, s2) * ccw(p, r, t2) < 0 && ccw(s2, t2, p) * ccw(s2, t2, r) < 0) aus.push(i < j ? [i, j] : [j, i]);
    }
  }
  return aus;
}

/**
 * Kleine Schlaufen kappen: Kreuzt sich ein Ring und ist das Stück zwischen den beiden Kanten kurz
 * (höchstens SCHLAUFE_MM oder SCHLAUFE_ANTEIL des Umfangs), fallen seine Punkte auf den Schnittpunkt.
 * Die Zahl der Punkte bleibt (Gewichte und Griffe zählen sie durch); doppelte Punkte räumt der
 * Rechenkern weg. Große Kreuzungen bleiben, wie sie sind (die Schicht ist dann wirklich kaputt).
 */
export function schlaufenKappen(u: Umriss[]): Umriss[] {
  let kopiert = false;
  const aus = u.map((r) => {
    let q = r.punkte;
    const n = q.length;
    for (let runde = 0; runde < 100; runde++) {
      const paare = kreuzungen(q);
      if (!paare.length) break;
      const lang: number[] = q.map((p, i) => Math.hypot(q[(i + 1) % n][0] - p[0], q[(i + 1) % n][1] - p[1]));
      const umfang = lang.reduce((a, b) => a + b, 0);
      let best: { i: number; j: number; x: P; vorwaerts: boolean; l: number } | null = null;
      for (const [i, j] of paare) {
        const a = q[i];
        const b = q[(i + 1) % n];
        const c = q[j];
        const d = q[(j + 1) % n];
        const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
        if (Math.abs(den) < 1e-15) continue;
        const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
        const x: P = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        // Stück vorwärts: von x über die Punkte i+1 … j zurück zu x
        let l = Math.hypot(b[0] - x[0], b[1] - x[1]) + Math.hypot(x[0] - c[0], x[1] - c[1]);
        for (let k = i + 1; k < j; k++) l += lang[k];
        const vorwaerts = l <= umfang - l;
        const klein = Math.min(l, umfang - l);
        if (klein <= SCHLAUFE_MM || klein <= SCHLAUFE_ANTEIL * umfang) {
          if (!best || klein < best.l) best = { i, j, x, vorwaerts, l: klein };
        }
      }
      if (!best) break;
      if (!kopiert || q === r.punkte) {
        q = q.map((p): P => [p[0], p[1]]);
        kopiert = true;
      }
      const { i, j, x, vorwaerts } = best;
      if (vorwaerts) for (let k = i + 1; k <= j; k++) q[k] = [x[0], x[1]];
      else for (let k = (j + 1) % n; k !== (i + 1) % n; k = (k + 1) % n) q[k] = [x[0], x[1]];
    }
    return q === r.punkte ? r : { punkte: q, farben: r.farben.slice() };
  });
  return kopiert ? aus : u;
}

/** Eine Schicht für das senkrechte Glätten */
export interface GlattLage {
  /** Geltender Umriss (geändert oder wie im Modell) */
  umriss: Umriss[];
  /** Je Punkt: wie stark er sich bewegen darf (0 = bleibt) */
  gewicht: Float64Array[];
  /** Bleibt ganz, wie sie ist (heile Nachbarn, Anker, ungeänderte Schichten) */
  fest: boolean;
}

/** Durchgänge beim senkrechten Glätten: während die Maus zieht (Tempo) und danach (gründlich) */
export const GLATT_SCHNELL = 10;
export const GLATT_KRAEFTIG = 40;
/** Breite des weichen Übergangs am Rand der markierten Stelle (mm) */
export const RAND_WEICH = 2.5;
/** So weit (mm) über die gemalte Stelle hinaus gilt sie noch ganz (man malt eher etwas knapp) */
export const ZUGABE = 1.5;

// Ergebnis der letzten Suche (ohne für jeden Punkt ein neues Objekt anzulegen)
let NX = 0;
let NY = 0;
let NK = 0;
let ND = 0;

/** Nächster Punkt auf einem Ring (x, y abwechselnd), nur in den Kanten um `kante` herum */
function naechsterNahe(r: Float64Array, kante: number, px: number, py: number, fenster: number) {
  const n = r.length >> 1;
  const zahl = Math.min(2 * fenster + 1, n);
  let i = kante - fenster;
  while (i < 0) i += n;
  while (i >= n) i -= n;
  ND = Infinity;
  for (let c = 0; c < zahl; c++, i = i + 1 === n ? 0 : i + 1) {
    const j = i + 1 === n ? 0 : i + 1;
    const ax = r[2 * i];
    const ay = r[2 * i + 1];
    const dx = r[2 * j] - ax;
    const dy = r[2 * j + 1] - ay;
    const l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = ax + dx * t;
    const qy = ay + dy * t;
    const d = (qx - px) * (qx - px) + (qy - py) * (qy - py);
    if (d < ND) {
      ND = d;
      NX = qx;
      NY = qy;
      NK = i;
    }
  }
  ND = Math.sqrt(ND);
}

/**
 * Senkrecht glätten (Taubin): Jede Schicht wird für sich berechnet, dadurch springen Nachbarschichten
 * um Zehntel Millimeter gegeneinander (von der Seite eine raue Wand). Hier geht jeder bewegliche Punkt
 * zur Mitte zwischen den nächsten Punkten der Schicht darunter und darüber: p += λ·w·(Mitte − p),
 * abwechselnd mit λ = 0,5 und μ = −0,53. Der zweite, negative Schritt bläht wieder auf, was der erste
 * an gleichmäßiger Rundung weggenommen hat; so bleiben Kuppeln rund und nur das Zickzack verschwindet.
 * Ein Paar Durchgänge dämpft ein Zickzack (2 Schichten) ganz, eine Welle über 4 Schichten auf etwa
 * drei Viertel; 40 Durchgänge lassen von ihr also weniger als ein Prozent übrig.
 *
 * `stapel` sind aufeinanderfolgende Schichten von unten nach oben (null = gibt es nicht). Feste
 * Schichten und Punkte mit Gewicht 0 bleiben; ein Punkt ohne Schicht darunter oder darüber auch.
 */
export function senkrechtGlaetten(stapel: (GlattLage | null)[], durchgaenge = GLATT_SCHNELL): Umriss[][] {
  // Punkte je Ring als x, y abwechselnd (schnell und ohne viele kleine Objekte)
  const xy = stapel.map((l) =>
    l
      ? l.umriss.map((r) => {
          const a = new Float64Array(r.punkte.length * 2);
          r.punkte.forEach((p, i) => {
            a[2 * i] = p[0];
            a[2 * i + 1] = p[1];
          });
          return a;
        })
      : [],
  );
  const beweglich = stapel.map((l, k) => !!l && !l.fest && !!stapel[k - 1] && !!stapel[k + 1] && xy[k - 1].length > 0 && xy[k + 1].length > 0);
  const neu = xy.map((u, k) => (beweglich[k] ? u.map((a) => new Float64Array(a.length)) : []));
  // Je Punkt und Seite (0 = unten, 1 = oben): Ring und Kante des nächsten Punkts. Gesucht wird nahe
  // der Kante vom letzten Mal oder, beim ersten Mal, der des Punkts davor (die Punkte laufen am Rand
  // entlang); nur wenn das nichts Nahes ergibt, auf dem ganzen Umriss.
  const nahRing = xy.map((u, k) => (beweglich[k] ? u.map((a) => new Int32Array(a.length).fill(-1)) : []));
  const nahKante = xy.map((u, k) => (beweglich[k] ? u.map((a) => new Int32Array(a.length)) : []));
  const WEIT = 1; // mm: weiter weg gefunden → lieber ganz suchen
  const suchen = (u: Float64Array[], k: number, r: number, i: number, seite: number, px: number, py: number): boolean => {
    const ringe = nahRing[k][r];
    const kanten = nahKante[k][r];
    const j = i * 2 + seite;
    if (ringe[j] >= 0) {
      naechsterNahe(u[ringe[j]], kanten[j], px, py, 1);
      kanten[j] = NK;
      return true;
    }
    if (i > 0 && ringe[j - 2] >= 0) {
      naechsterNahe(u[ringe[j - 2]], kanten[j - 2], px, py, 6);
      if (ND < WEIT) {
        ringe[j] = ringe[j - 2];
        kanten[j] = NK;
        return true;
      }
    }
    let best = Infinity;
    let bx = 0;
    let by = 0;
    u.forEach((ring, ri) => {
      naechsterNahe(ring, 0, px, py, ring.length >> 1);
      if (ND < best) {
        best = ND;
        bx = NX;
        by = NY;
        ringe[j] = ri;
        kanten[j] = NK;
      }
    });
    NX = bx;
    NY = by;
    return best < Infinity;
  };
  for (let d = 0; d < durchgaenge; d++) {
    const faktor = d % 2 === 0 ? 0.5 : -0.53;
    for (let k = 0; k < stapel.length; k++) {
      if (!beweglich[k]) continue;
      const l = stapel[k]!;
      xy[k].forEach((ring, r) => {
        const ziel = neu[k][r];
        const g = l.gewicht[r];
        for (let i = 0; i < ring.length / 2; i++) {
          const px = ring[2 * i];
          const py = ring[2 * i + 1];
          ziel[2 * i] = px;
          ziel[2 * i + 1] = py;
          const w = g?.[i] ?? 0;
          if (w <= 0) continue;
          if (!suchen(xy[k - 1], k, r, i, 0, px, py)) continue;
          const ax = NX;
          const ay = NY;
          if (!suchen(xy[k + 1], k, r, i, 1, px, py)) continue;
          ziel[2 * i] = px + faktor * w * ((ax + NX) / 2 - px);
          ziel[2 * i + 1] = py + faktor * w * ((ay + NY) / 2 - py);
        }
      });
    }
    // Erst alle Schritte rechnen, dann alle setzen: so hängt nichts von der Reihenfolge ab
    for (let k = 0; k < stapel.length; k++) {
      if (!beweglich[k]) continue;
      const alt = xy[k];
      xy[k] = neu[k];
      neu[k] = alt;
    }
  }
  return stapel.map((l, k) =>
    l ? l.umriss.map((r, ri) => ({ punkte: r.punkte.map((_, i): P => [xy[k][ri][2 * i], xy[k][ri][2 * i + 1]]), farben: r.farben.slice() })) : [],
  );
}

/** Umriss weich ziehen: Punkte nahe am Griff gehen mit (Radius `weich`), nur in der Stelle */
export function ziehenWeich(basis: Umriss[], gewicht: Float64Array[], griff: P, d: P, weich: number): Umriss[] {
  // Weich = 0: nur der nächste Punkt
  let einzeln: { k: number; i: number } | null = null;
  if (weich <= 0) {
    let best = Infinity;
    basis.forEach((r, k) =>
      r.punkte.forEach((p, i) => {
        const dd = Math.hypot(p[0] - griff[0], p[1] - griff[1]);
        if (dd < best) {
          best = dd;
          einzeln = { k, i };
        }
      }),
    );
  }
  return basis.map((r, k) => ({
    punkte: r.punkte.map((p, i): P => {
      const wb = gewicht[k]?.[i] ?? 0;
      if (wb <= 0) return [p[0], p[1]];
      let w = 0;
      if (weich <= 0) w = einzeln && (einzeln as { k: number; i: number }).k === k && (einzeln as { k: number; i: number }).i === i ? 1 : 0;
      else {
        const dd = Math.hypot(p[0] - griff[0], p[1] - griff[1]);
        if (dd < weich) w = (1 - (dd / weich) ** 2) ** 2;
      }
      w *= wb;
      return [p[0] + d[0] * w, p[1] + d[1] * w];
    }),
    farben: r.farben.slice(),
  }));
}

/** Ecken (Knick über 25°) und Mitten langer Kanten (ab 1,5 mm) eines Umrisses */
export function fangpunkteVon(u: Umriss[]): Omit<Fangpunkt, 'z' | 'nr'>[] {
  const aus: Omit<Fangpunkt, 'z' | 'nr'>[] = [];
  const knick = Math.cos((25 * Math.PI) / 180);
  for (const r of u) {
    const q = r.punkte;
    const n = q.length;
    if (n < 3) continue;
    for (let i = 0; i < n; i++) {
      const a = q[(i + n - 1) % n];
      const b = q[i];
      const c = q[(i + 1) % n];
      const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
      if (l1 < 1e-9 || l2 < 1e-9) continue;
      const r1: P = [(b[0] - a[0]) / l1, (b[1] - a[1]) / l1];
      const r2: P = [(c[0] - b[0]) / l2, (c[1] - b[1]) / l2];
      if (r1[0] * r2[0] + r1[1] * r2[1] < knick) aus.push({ p: [b[0], b[1]], art: 'ecke', richtung: r2 });
      if (l2 >= 1.5) aus.push({ p: [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2], art: 'mitte', richtung: r2 });
    }
  }
  return aus;
}

/** Schnittpunkt zweier Geraden (Punkt + Richtung), null = parallel */
export function schneiden(p: P, r: P, q: P, s: P): P | null {
  const det = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(det) < 1e-9) return null;
  const t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / det;
  return [p[0] + r[0] * t, p[1] + r[1] * t];
}
