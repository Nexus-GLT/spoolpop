// Werkzeug „Formen“: Maus → Tupfer (siehe formen.ts), Anzeige und Rückgängig.
//
// Ziehen und Glätten tupfen entlang der Mausbewegung (Abstand ein Viertel des Radius),
// Greifen packt beim Drücken die Fläche und zieht sie in der Bildschirmebene mit.
// Mit „Symmetrisch“ wirkt jeder Tupfer auch an der gespiegelten Stelle (Mitte des Objekts).

import * as THREE from 'three';
import type { Ansicht, Bildpunkt, Netzeintrag, Treffer } from './ansicht.ts';
import type { TeilBemalung, Verlauf } from './bemalung.ts';
import { FEINHEIT, Formung, type Aenderung, type Formart, type Formstand, type Griff, type V3 } from './formen.ts';

export interface FormEinstellungen {
  art: Formart;
  /** Pinseldurchmesser in mm */
  groesse: number;
  /** 0–1 */
  staerke: number;
  /** Spitze rund (Kugel) oder eckig (Quadrat zur Ansicht) */
  spitze: Spitze;
}

export type Spitze = 'rund' | 'eckig';

export interface FormDienste {
  symmetrie(): boolean;
  spiegelX(objektNr: number): number;
  /** Ein Teil hat seine Form geändert (Zug zu Ende, Rückgängig): Statistik, Füller usw. */
  geformt(tb: TeilBemalung): void;
}

interface Zug {
  e: Netzeintrag;
  f: Formung;
  umschalt: boolean;
  /** Ziehen/Glätten: letzter Tupfer */
  letzter: THREE.Vector3 | null;
  letzterBild: Bildpunkt | null;
  punkte: Bildpunkt[];
  /** Greifen */
  griffe: { g: Griff; spiegel: boolean }[];
  start: THREE.Vector3;
  spiegelX: number | null;
}

/** Farbe des Zeigers je Art (Drücken eigen) */
export const FORM_FARBE: Record<Formart | 'druecken', string> = {
  ziehen: '#ffffff',
  druecken: '#7fb2ff',
  greifen: '#ffd166',
  gummi: '#ff9f6e',
  glaetten: '#9be7c4',
};

/** Zeigerfarbe beim Anmalen einer kaputten Stelle (Einfach-Modus) und beim Wegnehmen */
export const MARKIER_FARBE = '#3d8bff';
export const MARKIER_WEG_FARBE = '#9aa4b2';

const leer = (): Aenderung => ({ dreiecke: new Set(), topologie: false });

function dazu(ziel: Aenderung, a: Aenderung) {
  for (const d of a.dreiecke) ziel.dreiecke.add(d);
  ziel.topologie ||= a.topologie;
}

export class Formwerkzeug {
  readonly e: FormEinstellungen = { art: 'ziehen', groesse: 16, staerke: 0.5, spitze: 'rund' };
  /**
   * Einfach-Modus „Kaputte Stelle anmalen“: der Pinsel formt nicht, sondern malt den Bereich
   * (mit Umschalttaste bzw. „Wegnehmen“: aus dem Bereich nehmen)
   */
  markieren = false;
  private formungen = new WeakMap<TeilBemalung, Formung>();
  private zug: Zug | null = null;
  private ansicht: Ansicht;
  private verlauf: Verlauf;
  readonly dienste: FormDienste;

  constructor(ansicht: Ansicht, verlauf: Verlauf, dienste: FormDienste) {
    this.ansicht = ansicht;
    this.verlauf = verlauf;
    this.dienste = dienste;
    verlauf.formSetzen = (tb, s) => this.standSetzen(tb, s);
  }

  get aktiv() {
    return this.zug !== null;
  }

  /** Farbe des Zeigers während des Zugs */
  get zugFarbe(): string {
    return this.farbe(this.zug?.umschalt ?? false);
  }

  formungFuer(tb: TeilBemalung): Formung {
    let f = this.formungen.get(tb);
    if (!f) {
      f = new Formung(tb);
      this.formungen.set(tb, f);
    }
    return f;
  }

  /** Zeigerform passend zur Spitze */
  get zeigerArt(): 'kreis' | 'quadrat' {
    if (this.markieren) return 'kreis';
    return this.e.spitze === 'eckig' && this.e.art !== 'gummi' ? 'quadrat' : 'kreis';
  }

  /** Eckige Spitze: Richtungen der Ansicht in Teil-Koordinaten (gespiegelt für die andere Seite), rund: null */
  private achsen(spiegel: boolean): [V3, V3, V3] | null {
    if (this.e.spitze !== 'eckig') return null;
    const { rechts, oben, blick } = this.ansicht.kameraAchsenLokal();
    const v = (a: THREE.Vector3): V3 => (spiegel ? [-a.x, a.y, a.z] : [a.x, a.y, a.z]);
    return [v(rechts), v(oben), v(blick)];
  }

  /** Farbe des Zeigers */
  farbe(umschalt: boolean): string {
    if (this.markieren) return umschalt ? MARKIER_WEG_FARBE : MARKIER_FARBE;
    return this.e.art === 'ziehen' && umschalt ? FORM_FARBE.druecken : FORM_FARBE[this.e.art];
  }

  /** Maus auf dem Modell gedrückt */
  runter(t: Treffer, p: Bildpunkt, umschalt: boolean) {
    const f = this.formungFuer(t.e.tb);
    if (t.e.form !== f || t.e.formPuffer !== f.puffer) this.ansicht.formVerbinden(t.e, f);
    f.zugBeginnen();
    const spiegelX = !this.markieren && this.dienste.symmetrie() ? this.dienste.spiegelX(t.e.objektNr) : null;
    const zug: Zug = { e: t.e, f, umschalt, letzter: null, letzterBild: null, punkte: [], griffe: [], start: t.punkt.clone(), spiegelX };
    this.zug = zug;
    if (!this.markieren && (this.e.art === 'greifen' || this.e.art === 'gummi')) {
      const gummi = this.e.art === 'gummi';
      const r = this.e.groesse / 2;
      const a = leer();
      const m: [number, number, number] = [t.punkt.x, t.punkt.y, t.punkt.z];
      const fassen = (saat: readonly number[], mitte: V3, spiegel: boolean) => {
        f.eckig = gummi ? null : this.achsen(spiegel);
        try {
          return gummi ? f.gummiBeginnen(saat, mitte, r, a) : f.greifenBeginnen(saat, mitte, r, a);
        } finally {
          f.eckig = null;
        }
      };
      let g = fassen(f.ecken(t.d), m, false);
      const gespiegelt = this.spiegel(m, r);
      if (gespiegelt) {
        const vorher = a.topologie;
        a.topologie = false;
        const g2 = fassen([gespiegelt.v], gespiegelt.m, true);
        // Hat das Verfeinern beim Spiegelbild Dreiecke geteilt, den ersten Griff neu fassen
        if (a.topologie) g = fassen(f.ecken(t.d), m, false);
        a.topologie ||= vorher;
        zug.griffe.push({ g: g2, spiegel: true });
      }
      zug.griffe.unshift({ g, spiegel: false });
      if (a.dreiecke.size) this.ansicht.formAktualisieren(t.e, f, a);
    } else {
      this.tupfenBis(t, p);
    }
  }

  /** Mausbewegung während des Zugs (abgearbeitet beim nächsten Bild) */
  merken(p: Bildpunkt) {
    this.zug?.punkte.push(p);
  }

  /** Gesammelte Mausbewegungen abarbeiten; gibt den letzten Treffer für den Zeiger zurück */
  abarbeiten(): { punkt: THREE.Vector3; normale: THREE.Vector3 } | null {
    const zug = this.zug;
    if (!zug) return null;
    const punkte = zug.punkte.splice(0);
    if (punkte.length === 0) return null;
    if (!this.markieren && (this.e.art === 'greifen' || this.e.art === 'gummi')) {
      const p = punkte[punkte.length - 1];
      const ziel = this.ansicht.aufEbene(p.x, p.y, zug.e, zug.start);
      if (!ziel) return null;
      const d = ziel.clone().sub(zug.start);
      const r = this.e.groesse / 2;
      const a = leer();
      for (const { g, spiegel } of zug.griffe) dazu(a, zug.f.greifenZiehen(g, spiegel ? [-d.x, d.y, d.z] : [d.x, d.y, d.z], r));
      this.ansicht.formAktualisieren(zug.e, zug.f, a);
      return { punkt: ziel, normale: this.ansicht.kameraLokal().sub(ziel).normalize() };
    }
    let letzter: Treffer | null = null;
    for (const p of punkte) {
      const t = this.ansicht.treffer(p.x, p.y);
      if (!this.gilt(t)) continue;
      this.tupfenBis(t, p);
      letzter = t;
    }
    return letzter;
  }

  /** Maus losgelassen: Zug für Rückgängig merken. true, wenn sich etwas geändert hat. */
  hoch(): boolean {
    this.abarbeiten();
    const zug = this.zug;
    this.zug = null;
    if (!zug) return false;
    if (this.markieren && zug.f.maskeLueckenSchliessen() > 0) this.ansicht.bereichZeigen(zug.e, zug.f);
    const r = zug.f.zugBeenden();
    this.ansicht.suchbaumFertig(zug.e);
    if (!r) return false;
    this.verlauf.formGeaendert(zug.f.tb, r.vorher, r.nachher);
    zug.f.tb.formStand++;
    this.dienste.geformt(zug.f.tb);
    return true;
  }

  /**
   * Zug, den ein anderes Werkzeug (Biegen) an einer Formung geführt hat, für Rückgängig
   * abschließen. true, wenn sich etwas geändert hat.
   */
  zugAbschliessen(e: Netzeintrag, f: Formung): boolean {
    const r = f.zugBeenden();
    this.ansicht.suchbaumFertig(e);
    if (!r) return false;
    this.verlauf.formGeaendert(f.tb, r.vorher, r.nachher);
    f.tb.formStand++;
    this.dienste.geformt(f.tb);
    return true;
  }

  /** Neues Modell oder anderer Stand: laufenden Zug vergessen */
  zuruecksetzen() {
    if (this.zug) this.zug.f.zugBeenden();
    this.zug = null;
  }

  /** Treffer auf dem Teil des Zugs, von vorne (nicht durch ein Loch auf die Rückseite) */
  private gilt(t: Treffer | null): t is Treffer {
    const zug = this.zug;
    if (!t || !zug || t.e !== zug.e) return false;
    return t.normale.dot(this.ansicht.kameraLokal().sub(t.e.pick.position).sub(t.punkt)) > 0;
  }

  /** Gespiegelter Mittelpunkt und ein Punkt des Netzes dort (null ohne Symmetrie oder zu nah an der Mitte) */
  private spiegel(m: readonly [number, number, number], r: number): { m: [number, number, number]; v: number } | null {
    const zug = this.zug!;
    if (zug.spiegelX === null || Math.abs(m[0] - zug.spiegelX) < r * 0.5) return null;
    const gm: [number, number, number] = [2 * zug.spiegelX - m[0], m[1], m[2]];
    const v = zug.f.naechsterPunkt(gm);
    return v < 0 ? null : { m: gm, v };
  }

  /** Ziehen/Glätten: vom letzten Tupfer bis hierher tupfen */
  private tupfenBis(t: Treffer, p: Bildpunkt) {
    const zug = this.zug!;
    const r = this.e.groesse / 2;
    const abstand = r / FEINHEIT;
    const schritte: Treffer[] = [];
    if (zug.letzter && zug.letzterBild) {
      const n = Math.min(40, Math.floor(zug.letzter.distanceTo(t.punkt) / abstand));
      if (n < 1) return;
      for (let s = 1; s < n; s++) {
        const ts = this.ansicht.treffer(zug.letzterBild.x + ((p.x - zug.letzterBild.x) * s) / n, zug.letzterBild.y + ((p.y - zug.letzterBild.y) * s) / n);
        if (this.gilt(ts)) schritte.push(ts);
      }
    }
    schritte.push(t);
    const a = leer();
    for (const ts of schritte) dazu(a, this.tupfen(ts));
    zug.letzter = t.punkt.clone();
    zug.letzterBild = p;
    if (this.markieren) {
      if (a.topologie) this.ansicht.formAktualisieren(zug.e, zug.f, a);
      if (a.dreiecke.size) this.ansicht.bereichZeigen(zug.e, zug.f);
      return;
    }
    if (a.dreiecke.size) this.ansicht.formAktualisieren(zug.e, zug.f, a);
  }

  private tupfen(t: Treffer): Aenderung {
    const zug = this.zug!;
    const { f } = zug;
    const r = this.e.groesse / 2;
    const m: [number, number, number] = [t.punkt.x, t.punkt.y, t.punkt.z];
    if (this.markieren) return f.markieren(f.ecken(t.d), m, r, zug.umschalt, t.d);
    const einmal = (saat: readonly number[], mitte: [number, number, number], spiegel: boolean) => {
      f.eckig = this.achsen(spiegel);
      try {
        return this.e.art === 'glaetten'
          ? f.glaetten(saat, mitte, r, this.e.staerke * 0.6)
          : f.ziehen(saat, mitte, r, this.e.staerke * r * 0.2 * (zug.umschalt ? -1 : 1));
      } finally {
        f.eckig = null;
      }
    };
    const a = einmal(f.ecken(t.d), m, false);
    const g = this.spiegel(m, r);
    if (g) dazu(a, einmal([g.v], g.m, true));
    return a;
  }

  /** Rückgängig/Wiederholen eines Formen-Schritts */
  private standSetzen(tb: TeilBemalung, s: Formstand) {
    this.zuruecksetzen();
    const f = this.formungFuer(tb);
    f.wiederherstellen(s);
    tb.formStand++;
    const e = this.ansicht.eintragFuer(tb);
    if (e) this.ansicht.formVerbinden(e, f);
    this.dienste.geformt(tb);
  }
}
