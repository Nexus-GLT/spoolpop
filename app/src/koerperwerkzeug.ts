// Werkzeug „Körper“: Standardformen (Würfel, Zylinder, Kugel, Kegel) aufs Modell oder auf die
// Platte setzen. Beim Darüberfahren folgt eine durchsichtige Vorschau der Maus, ein Klick setzt
// sie fest. Maße, Drehung und Einsinken lassen sich dann noch ändern, „Hinzufügen“ (Enter)
// gibt den Körper an den Rechenkern (neues Teil, Strg+Z nimmt es zurück).
// Der festgesetzte Körper lässt sich wieder anfassen: Ziehen verschiebt ihn, ein Klick auf ihn
// hängt ihn an die Maus, bis der nächste Klick ihn absetzt (Esc legt ihn zurück).
//
// Auf dem Modell wird der Körper ein Teil dieses Objekts (Bambu Studio druckt die Teile eines
// Objekts als ein Stück) und sinkt so weit ein, dass er auch auf gewölbten Flächen überall
// aufliegt. Auf der Platte wird er ein eigenes Objekt.

import * as THREE from 'three';
import type { Ansicht, Netzeintrag, Treffer } from './ansicht.ts';
import type { KoerperAuftrag } from './bruecke.ts';
import { GROESSTES_MASS, KLEINSTES_MASS, KOERPER_NAMEN, koerperFuss, koerperHoehe, koerperNetz, type KoerperArt, type KoerperMasse, type Netz } from './koerper.ts';

export type Ausrichtung = 'flaeche' | 'senkrecht';

export interface KoerperEinstellungen {
  art: KoerperArt;
  masse: KoerperMasse;
  /** Körper „Text“: der Schriftzug */
  text: string;
  /** Auf dem Modell: Achse wie die Fläche oder senkrecht nach oben */
  ausrichtung: Ausrichtung;
  /** Drehung um die eigene Achse in Grad */
  drehung: number;
  einsinkenAuto: boolean;
  /** Text auf dem Modell: der Wölbung der Fläche folgen statt flach zu liegen */
  anschmiegen: boolean;
  /** mm, wenn nicht automatisch */
  einsinken: number;
}

/** Wo der Körper steht: auf einem Teil (e) oder auf der Platte (e = null) */
export interface KoerperOrt {
  e: Netzeintrag | null;
  /** Teil-Koordinaten (Druckplatten-Koordinaten) */
  punkt: THREE.Vector3;
  /** gemittelte Flächennormale (Platte: +z) */
  normale: THREE.Vector3;
  /** Rechts auf dem Bildschirm beim Setzen (Text liest sich in diese Richtung) */
  rechts: THREE.Vector3;
  /** Oben auf dem Bildschirm beim Setzen (Text steht von hier aus gesehen waagerecht) */
  oben: THREE.Vector3;
  /** Blickrichtung beim Setzen (in die Szene hinein) */
  blick: THREE.Vector3;
}

export interface KoerperDienste {
  filament(): number;
  farbe(f: number): string;
  /** Anzeige der Einstellungen auffrischen */
  geaendert(): void;
}

const Z = new THREE.Vector3(0, 0, 1);

export class Koerperwerkzeug {
  readonly e: KoerperEinstellungen = {
    art: 'quader',
    masse: { breite: 20, tiefe: 20, hoehe: 20, durchmesser: 20, oben: 0, innen: 10, schrift: 10, dicke: 2 },
    text: 'Text',
    ausrichtung: 'flaeche',
    drehung: 0,
    einsinkenAuto: true,
    einsinken: 1,
    anschmiegen: true,
  };
  /** Festgesetzter Ort (nach dem Klick), sonst null */
  ort: KoerperOrt | null = null;
  /** Angefasst: der festgesetzte Körper hängt an der Maus, bis ein Klick ihn absetzt */
  haengt = false;
  /** Wo er gerade an der Maus hängt (null: noch nicht bewegt) */
  private haengtBei: KoerperOrt | null = null;
  /** Einsinken beim letzten Zeigen (automatisch gerechnet oder eingestellt) */
  einsinkenJetzt = 0;
  private netzSpeicher: { schluessel: string; netz: Netz } | null = null;

  constructor(
    private ansicht: Ansicht,
    private dienste: KoerperDienste,
  ) {}

  get name() {
    if (this.e.art === 'text') {
      const t = this.e.text.trim().replace(/\s+/g, ' ');
      return `Text „${t.length > 24 ? t.slice(0, 23) + '…' : t}“`;
    }
    return KOERPER_NAMEN[this.e.art];
  }

  /** Gibt es etwas zu setzen? (Text ohne Buchstaben: nein) */
  get leer(): boolean {
    return this.grundnetz().idx.length === 0;
  }

  /** Wo käme der Körper hin? Erst das Modell, sonst die Platte. */
  ortBei(x: number, y: number): KoerperOrt | null {
    const { rechts, oben, blick } = this.ansicht.kameraAchsenLokal();
    const t = this.ansicht.treffer(x, y);
    if (t) return { e: t.e, punkt: t.punkt.clone(), normale: this.normaleBei(t), rechts, oben, blick };
    const p = this.ansicht.aufPlatte(x, y);
    return p ? { e: null, punkt: p, normale: Z.clone(), rechts, oben, blick } : null;
  }

  /** Maus bewegt (nichts gedrückt): Vorschau folgt, solange nichts festgesetzt ist */
  schweben(x: number | null, y: number | null) {
    if (this.ort && !this.haengt) return;
    const o = x === null || y === null ? null : this.ortBei(x, y);
    if (this.haengt) {
      // Neben Modell und Platte oder außerhalb des Fensters bleibt er, wo er zuletzt hing
      this.haengtBei = o ?? this.haengtBei;
      this.zeigen(this.haengtBei ?? this.ort, false);
      return;
    }
    this.zeigen(o, false);
  }

  /** Klick: Körper hier festsetzen (ein weiterer Klick versetzt ihn) */
  klick(x: number, y: number): boolean {
    const o = this.ortBei(x, y);
    if (!o) return false;
    this.ort = o;
    this.haengt = false;
    this.haengtBei = null;
    this.zeigen(o, true);
    this.dienste.geaendert();
    return true;
  }

  /** Liegt der festgesetzte Körper unter dem Zeiger? (zum Anfassen) */
  greifbar(x: number, y: number): boolean {
    return !!this.ort && !this.haengt && this.ansicht.aufKoerper(x, y);
  }

  /** Festgesetzten Körper anfassen: er hängt jetzt an der Maus */
  aufnehmen() {
    if (!this.ort || this.haengt) return;
    this.haengt = true;
    this.haengtBei = null;
    this.zeigen(this.ort, false);
    this.dienste.geaendert();
  }

  /** Esc, während er an der Maus hängt: zurück an seinen Platz. false, wenn er nicht hing. */
  zuruecklegen(): boolean {
    if (!this.haengt) return false;
    this.haengt = false;
    this.haengtBei = null;
    this.zeigen(this.ort, true);
    this.dienste.geaendert();
    return true;
  }

  /** Esc oder anderes Werkzeug: Vorschau weg */
  verwerfen() {
    const war = this.ort !== null;
    this.ort = null;
    this.haengt = false;
    this.haengtBei = null;
    this.ansicht.koerperVorschau(null);
    if (war) this.dienste.geaendert();
    return war;
  }

  /** Strg+Rad: alle Maße zugleich größer oder kleiner */
  skalieren(faktor: number) {
    const m = this.e.masse;
    const g = (v: number, min: number) => Math.round(Math.min(GROESSTES_MASS, Math.max(min, v * faktor)) * 10) / 10;
    m.breite = g(m.breite, KLEINSTES_MASS);
    m.tiefe = g(m.tiefe, KLEINSTES_MASS);
    m.hoehe = g(m.hoehe, KLEINSTES_MASS);
    m.durchmesser = g(m.durchmesser, KLEINSTES_MASS);
    m.innen = m.innen > 0 ? g(m.innen, 0) : 0;
    m.schrift = g(m.schrift, KLEINSTES_MASS);
    m.dicke = g(m.dicke, KLEINSTES_MASS);
    m.oben = m.oben > 0 ? g(m.oben, 0) : 0;
    if (!this.e.einsinkenAuto) this.e.einsinken = g(this.e.einsinken, 0);
    this.auffrischen();
  }

  /** Einstellungen geändert: festgesetzten Körper neu zeigen */
  auffrischen() {
    if (this.haengt) this.zeigen(this.haengtBei ?? this.ort, false);
    else if (this.ort) this.zeigen(this.ort, true);
  }

  /** Neues Modell, Rückgängig usw.: der Ort gehört zum alten Netz */
  zuruecksetzen() {
    this.ort = null;
    this.haengt = false;
    this.haengtBei = null;
    this.ansicht.koerperVorschau(null);
  }

  /** Auftrag für den Rechenkern (null, wenn nichts festgesetzt ist) */
  auftrag(platte: number): KoerperAuftrag | null {
    const o = this.ort;
    if (!o || this.leer || this.haengt) return null;
    const n = this.netzAmOrt(o);
    const positionen: [number, number, number][] = [];
    for (let i = 0; i < n.pos.length; i += 3) positionen.push([n.pos[i], n.pos[i + 1], n.pos[i + 2]]);
    const dreiecke: [number, number, number][] = [];
    for (let i = 0; i < n.idx.length; i += 3) dreiecke.push([n.idx[i], n.idx[i + 1], n.idx[i + 2]]);
    return { name: this.name, positionen, dreiecke, filament: this.dienste.filament(), an_teil: o.e ? o.e.tb.nr : null, platte };
  }

  /** Höhe über/unter der Platte: ragt der Körper unter z = 0? (mm, positiv = so weit darunter) */
  unterPlatte(): number {
    if (!this.ort) return 0;
    const n = this.netzAmOrt(this.ort);
    let min = Infinity;
    for (let i = 2; i < n.pos.length; i += 3) min = Math.min(min, n.pos[i]);
    return Math.max(0, -min);
  }

  // ------------------------------------------------------------ intern

  private zeigen(o: KoerperOrt | null, fest: boolean) {
    if (!o) {
      this.ansicht.koerperVorschau(null);
      return;
    }
    if (this.leer) {
      this.ansicht.koerperVorschau(null);
      return;
    }
    const n = this.netzAmOrt(o);
    this.ansicht.koerperVorschau(n, this.dienste.farbe(this.dienste.filament()), fest, o.e);
  }

  /** Netz der Standardform in ihren eigenen Koordinaten (zwischengespeichert) */
  private grundnetz(): Netz {
    const text = this.e.art === 'text' ? this.e.text : '';
    const s = JSON.stringify([this.e.art, this.e.masse, text]);
    if (this.netzSpeicher?.schluessel !== s) this.netzSpeicher = { schluessel: s, netz: koerperNetz(this.e.art, this.e.masse, text) };
    return this.netzSpeicher.netz;
  }

  /** Achse und Drehung am Ort */
  private lage(o: KoerperOrt): { achse: THREE.Vector3; q: THREE.Quaternion } {
    const achse = o.e && this.e.ausrichtung === 'flaeche' ? o.normale.clone() : Z.clone();
    const q = new THREE.Quaternion().setFromUnitVectors(Z, achse);
    let winkel = (this.e.drehung * Math.PI) / 180;
    if (this.e.art === 'text') {
      // Text liest sich von links nach rechts und steht waagerecht, so wie die Ansicht beim
      // Setzen war: Leserichtung quer zu „oben“ in der Fläche (sonst rechts in die Fläche gelegt)
      const x = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      let r = new THREE.Vector3().crossVectors(o.oben, achse);
      if (r.lengthSq() < 0.04) r = o.rechts.clone().addScaledVector(achse, -o.rechts.dot(achse));
      else if (r.dot(o.rechts) < 0) r.negate();
      if (r.lengthSq() > 1e-6) {
        r.normalize();
        winkel += Math.atan2(x.clone().cross(r).dot(achse), x.dot(r));
      }
    }
    q.multiply(new THREE.Quaternion().setFromAxisAngle(Z, winkel));
    return { achse, q };
  }

  /** Netz in Teil-Koordinaten: gedreht, an den Ort geschoben, eingesunken */
  netzAmOrt(o: KoerperOrt): Netz {
    const g = this.grundnetz();
    const { achse, q } = this.lage(o);
    if (o.e && this.schmiegt) return this.angeschmiegt(o, g, achse);
    const sink = !o.e ? 0 : this.e.einsinkenAuto ? this.autoEinsinken(o, achse, q) : Math.max(0, this.e.einsinken);
    this.einsinkenJetzt = sink;
    const basis = o.punkt.clone().addScaledVector(achse, -sink);
    const pos = new Float32Array(g.pos.length);
    const v = new THREE.Vector3();
    for (let i = 0; i < g.pos.length; i += 3) {
      v.set(g.pos[i], g.pos[i + 1], g.pos[i + 2]).applyQuaternion(q).add(basis);
      pos[i] = v.x;
      pos[i + 1] = v.y;
      pos[i + 2] = v.z;
    }
    return { pos, idx: g.idx };
  }

  /** Folgt der Körper der Fläche, wenn er auf dem Modell steht? (nur Text, abschaltbar) */
  get schmiegt(): boolean {
    return this.e.art === 'text' && this.e.anschmiegen;
  }

  /**
   * Text, der der Wölbung folgt: wie ein Dia von der Kamera aus auf die Fläche geworfen. Die
   * Schrift steht so, wie man beim Setzen draufschaut (rechts, oben auf dem Bildschirm), jeder
   * Punkt wandert in Blickrichtung bis auf die Fläche. Die Dicke zeigt von der Fläche weg
   * (gemittelte Normale), dazu ein kleines Stück hinein. So sieht die Schrift aus der Ansicht
   * genau so aus wie gesetzt und bleibt überall gleich erhaben, auch auf Bauch oder Kopf.
   */
  private angeschmiegt(o: KoerperOrt, g: Netz, achse: THREE.Vector3): Netz {
    const e = o.e!;
    const fuss = koerperFuss(this.e.art, this.e.masse, g);
    const start = Math.max(3, Math.max(fuss.x, fuss.y));
    const sink = this.e.einsinkenAuto ? Math.min(0.4, 0.2 * koerperHoehe(this.e.art, this.e.masse)) : Math.max(0, this.e.einsinken);
    this.einsinkenJetzt = sink;
    // Bildschirm-Achsen beim Setzen, um „Drehen“ gedreht
    const blick = o.blick.clone().normalize();
    const r0 = o.rechts.clone().addScaledVector(blick, -o.rechts.dot(blick)).normalize();
    const o0 = blick.clone().negate().cross(r0);
    const w = (this.e.drehung * Math.PI) / 180;
    const rechts = r0.clone().multiplyScalar(Math.cos(w)).addScaledVector(o0, Math.sin(w));
    const oben = o0.clone().multiplyScalar(Math.cos(w)).addScaledVector(r0, -Math.sin(w));
    const strahl = new THREE.Ray();
    const luecken = new Map<string, number>();
    const v = new THREE.Vector3();
    const pos = new Float32Array(g.pos.length);
    const gefunden: number[] = [];
    const offen: number[] = [];
    for (let i = 0; i < g.pos.length; i += 3) {
      const schluessel = `${Math.round(g.pos[i] * 1000)},${Math.round(g.pos[i + 1] * 1000)}`;
      v.copy(o.punkt).addScaledVector(rechts, g.pos[i]).addScaledVector(oben, g.pos[i + 1]);
      let l = luecken.get(schluessel);
      if (l === undefined) {
        strahl.set(v.clone().addScaledVector(blick, -start), blick);
        const hit = e.bvh.raycastFirst(strahl, THREE.DoubleSide);
        l = hit && hit.distance < start * 3 ? hit.distance - start : NaN;
        luecken.set(schluessel, l);
      }
      if (Number.isNaN(l)) offen.push(i);
      else gefunden.push(l);
      v.addScaledVector(blick, Number.isNaN(l) ? 0 : l).addScaledVector(achse, g.pos[i + 2] - sink);
      pos[i] = v.x;
      pos[i + 1] = v.y;
      pos[i + 2] = v.z;
    }
    // Punkte über einem Loch oder neben dem Modell: so tief wie im Mittel die anderen
    if (offen.length && gefunden.length) {
      gefunden.sort((a, b) => a - b);
      const mitte = gefunden[gefunden.length >> 1];
      for (const i of offen) for (let k = 0; k < 3; k++) pos[i + k] += blick.getComponent(k) * mitte;
    }
    return { pos, idx: g.idx };
  }

  /**
   * So weit einsinken, dass die Grundfläche überall auf dem Modell aufliegt: Strahlen von
   * Punkten auf dem Rand der Grundfläche entlang −Achse, der größte Abstand zählt, dazu ein
   * kleines Stück Überlappung. Höchstens 80 % der Höhe.
   */
  private autoEinsinken(o: KoerperOrt, achse: THREE.Vector3, q: THREE.Quaternion): number {
    const e = o.e!;
    const h = koerperHoehe(this.e.art, this.e.masse);
    const fuss = koerperFuss(this.e.art, this.e.masse, this.grundnetz());
    const ueberlappung = this.e.art === 'kugel' ? 0.2 * (this.e.masse.durchmesser / 2) : Math.min(0.4, 0.2 * h);
    const proben: [number, number][] = [[0, 0]];
    const n = 16;
    for (const s of [0.5, 1]) {
      for (let k = 0; k < n; k++) {
        const w = (2 * Math.PI * k) / n;
        if (fuss.rund) proben.push([s * fuss.x * Math.cos(w), s * fuss.y * Math.sin(w)]);
        else {
          // Rechteck: Punkte auf dem Rand (Ecken eingeschlossen)
          const c = Math.cos(w);
          const si = Math.sin(w);
          const f = 1 / Math.max(Math.abs(c) / fuss.x, Math.abs(si) / fuss.y);
          proben.push([s * f * c, s * f * si]);
        }
      }
    }
    const strahl = new THREE.Ray();
    const runter = achse.clone().negate();
    const start = h * 0.5;
    let groesste = 0;
    const p = new THREE.Vector3();
    for (const [x, y] of proben) {
      p.set(x, y, 0).applyQuaternion(q).add(o.punkt);
      strahl.set(p.clone().addScaledVector(achse, start), runter);
      const hit = e.bvh.raycastFirst(strahl, THREE.DoubleSide);
      if (!hit) continue;
      const luecke = hit.distance - start;
      // Weit darunter (Rand des Modells, andere Seite): zählt nicht
      if (luecke > h) continue;
      groesste = Math.max(groesste, luecke);
    }
    return Math.min(0.8 * h, groesste + ueberlappung);
  }

  /** Gemittelte Normale der Fläche unter der Grundfläche (Scans sind rau) */
  private normaleBei(t: Treffer): THREE.Vector3 {
    const fuss = koerperFuss(this.e.art, this.e.masse, this.grundnetz());
    const r = Math.max(0.5, Math.max(fuss.x, fuss.y) * 0.8);
    const summe = new THREE.Vector3();
    const n = new THREE.Vector3();
    const naechster = new THREE.Vector3();
    t.e.bvh.shapecast({
      intersectsBounds: (box: THREE.Box3) => box.distanceToPoint(t.punkt) <= r,
      intersectsTriangle: (tri: THREE.Triangle) => {
        tri.closestPointToPoint(t.punkt, naechster);
        if (naechster.distanceTo(t.punkt) > r) return false;
        tri.getNormal(n);
        // Nur die Seite, auf die geklickt wurde (nicht die Rückseite dünner Wände)
        if (n.dot(t.normale) < 0.2) return false;
        summe.addScaledVector(n, tri.getArea());
        return false;
      },
    });
    if (summe.lengthSq() < 1e-12) return t.normale.clone().normalize();
    return summe.normalize();
  }
}
