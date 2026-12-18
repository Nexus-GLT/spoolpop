// Werkzeug „Biegen“ (ohne KI): Nadeln aufs Modell stecken und an einer ziehen. Das Stück
// dazwischen biegt sich weich mit, Einzelheiten (Gesicht, Schrift, Kanten) bleiben, wie sie sind:
// Jedes kleine Stück dreht und verschiebt sich nur, es wird nicht gedehnt (Rechnung in biegen.ts).
//
// Drücken aufs Modell steckt dort eine Nadel und zieht sie gleich mit der Maus mit, parallel zum
// Bildschirm. Die anderen Nadeln halten das Stück um sich herum fest (Lage und Richtung), die
// Unterseite bleibt von selbst stehen. Ein Klick ohne Ziehen steckt nur die Nadel.
// Rechtsklick zieht eine Nadel wieder heraus. Enter übernimmt, Esc verwirft, ein anderes Werkzeug
// übernimmt auch. Neben dem Modell ziehen dreht die Ansicht.

import * as THREE from 'three';
import type { Ansicht, Netzeintrag } from './ansicht.ts';
import { Biegung, graphBauen, sockelFinden, type V3 } from './biegen.ts';
import type { Aenderung, Formung, Verbiegung } from './formen.ts';
import type { Formwerkzeug } from './formwerkzeug.ts';

export interface BiegeDienste {
  /** Anzeige der Einstellungen auffrischen */
  geaendert(): void;
  melden(text: string): void;
}

/** So nah (Pixel) muss die Maus an einer Nadel sein, um sie zu greifen */
const GREIFEN_PX = 14;
/** Ungefähre Zahl der Knoten: mehr biegt feiner, rechnet aber langsamer */
const KNOTEN = 400;
/** Höchstens so viele Knoten (das Gleichungssystem wächst mit der dritten Potenz) */
const KNOTEN_MAX = 1200;
/** Ab so vielen Pixeln ist es ein Ziehen, kein Klick */
const KLICK_PX = 4;
/** Rechenschritte je Bild beim Ziehen und zum Schluss */
const RUNDEN_ZIEHEN = 6;
const RUNDEN_ENDE = 40;
/** Knoten so nah an der Druckplatte oder der Unterseite eines Stücks (mm) halten fest */
const BODEN_MM = 0.5;

/** Laufendes Biegen eines Teils */
interface Lauf {
  e: Netzeintrag;
  f: Formung;
  /** Punkte und Dreiecke des Teils (nach dem Verfeinern) */
  v: Verbiegung;
  b: Biegung;
  /** Nadeln: Knoten → Ziel (Teil-Koordinaten) */
  nadeln: Map<number, V3>;
  /** Knoten an der Unterseite (auf der Platte oder schwebend): bleiben stehen (unsichtbare
   *  Nadeln), bis man dort selbst eine steckt */
  boden: Map<number, V3>;
  /** je Bodenknoten: bis zu dieser Höhe bleiben seine Netzpunkte genau stehen */
  grenze: Map<number, number>;
  /** Lagen der Netzpunkte nach der Biegung (Stelle in b.g.punkte) */
  aus: Float64Array;
  /** schnelle Vorschau: Eckennormalen beim Start und Drehung je Netzpunkt */
  normalen: Float32Array;
  dreh: Float32Array;
  /** wurde schon an einer Nadel gezogen? */
  gebogen: boolean;
}

interface Zug {
  knoten: number;
  start: V3;
  ebeneStart: THREE.Vector3;
  x: number;
  y: number;
  bewegt: boolean;
  /** Nadel war vorher nicht da (ein Klick ohne Ziehen lässt sie stecken) */
  neu: boolean;
}

export class Biegewerkzeug {
  private lauf: Lauf | null = null;
  private zug: Zug | null = null;
  /** Nadel unter der Maus (Knoten) */
  private aktiv: number | null = null;
  /** Ein Rechenschritt ist fürs nächste Bild bestellt */
  private wartet = false;

  constructor(
    private ansicht: Ansicht,
    private form: Formwerkzeug,
    private dienste: BiegeDienste,
  ) {}

  /** Wird gerade ein Teil gebogen (Nadeln stecken)? */
  get da(): boolean {
    return this.lauf !== null;
  }

  get zieht(): boolean {
    return this.zug !== null;
  }

  get nadelZahl(): number {
    return this.lauf?.nadeln.size ?? 0;
  }

  /** Hält die Unterseite von selbst fest (auf der Platte oder auf dem, worauf das Teil liegt)? */
  get haeltUnten(): boolean {
    return (this.lauf?.boden.size ?? 0) > 0;
  }

  /** Wurde schon etwas verbogen (Übernehmen lohnt sich)? */
  get gebogen(): boolean {
    return this.lauf?.gebogen ?? false;
  }

  /**
   * Maus links gedrückt: an einer Nadel ziehen, sonst auf dem Modell eine neue Nadel stecken und
   * gleich daran ziehen. false = daneben (die Ansicht dreht sich wie gewohnt).
   */
  runter(x: number, y: number): boolean {
    const nadel = this.nadelBei(x, y);
    if (nadel !== null) {
      this.zugBeginnen(nadel, x, y, false);
      return true;
    }
    const t = this.ansicht.treffer(x, y);
    if (!t) return false;
    if (!this.lauf || this.lauf.e !== t.e) {
      // anderes Teil: das bisherige gilt als übernommen
      this.festmachen();
      if (!this.beginnen(t.e)) return false;
    }
    const l = this.lauf!;
    // Knoten, dem der nächste Eckpunkt des getroffenen Dreiecks gehört (entlang der Fläche am nächsten)
    let beste = -1;
    let abstand = Infinity;
    for (let k = 0; k < 3; k++) {
      const v = l.f.idx[t.d * 3 + k];
      const d = (l.f.pos[v * 3] - t.punkt.x) ** 2 + (l.f.pos[v * 3 + 1] - t.punkt.y) ** 2 + (l.f.pos[v * 3 + 2] - t.punkt.z) ** 2;
      if (d < abstand && v < l.b.g.besitzer.length && l.b.g.besitzer[v] >= 0) {
        abstand = d;
        beste = l.b.g.besitzer[v];
      }
    }
    if (beste < 0) beste = this.naechsterKnoten([t.punkt.x, t.punkt.y, t.punkt.z]);
    if (beste < 0) return false;
    const neu = !l.nadeln.has(beste);
    // An der Unterseite selbst eine Nadel gesteckt: dort hält dann die Nadel (sie lässt sich ziehen)
    l.boden.delete(beste);
    if (neu) l.nadeln.set(beste, [l.b.lage[beste * 3], l.b.lage[beste * 3 + 1], l.b.lage[beste * 3 + 2]]);
    this.zugBeginnen(beste, x, y, neu);
    this.haltSetzen(l);
    if (neu) this.dienste.geaendert();
    this.zeigen();
    return true;
  }

  /** Maus bewegt bei gedrückter Taste */
  ziehen(x: number, y: number) {
    const z = this.zug;
    const l = this.lauf;
    if (!z || !l) return;
    if (!z.bewegt && Math.hypot(x - z.x, y - z.y) < KLICK_PX) return;
    z.bewegt = true;
    const p = this.ansicht.aufEbene(x, y, l.e, z.ebeneStart);
    if (!p) return;
    const d = p.sub(z.ebeneStart);
    l.nadeln.set(z.knoten, [z.start[0] + d.x, z.start[1] + d.y, z.start[2] + d.z]);
    this.haltSetzen(l);
    l.gebogen = true;
    this.anwenden();
  }

  /** Maus losgelassen: zu Ende rechnen, danach hält auch diese Nadel ihr Stück fest */
  loslassen() {
    const z = this.zug;
    const l = this.lauf;
    if (!z || !l) {
      this.zug = null;
      return;
    }
    if (z.bewegt) {
      this.wartet = false;
      this.biegenJetzt(RUNDEN_ENDE, true);
    }
    this.zug = null;
    this.haltSetzen(l);
    this.zeigen();
    this.dienste.geaendert();
  }

  /** Maus ohne Taste bewegt: Nadel darunter hervorheben; gibt den Mauszeiger zurück */
  schweben(x: number | null, y: number | null): string {
    const n = x === null || y === null ? null : this.nadelBei(x, y);
    if (n !== this.aktiv) {
      this.aktiv = n;
      this.zeigen();
    }
    return n !== null ? 'grab' : 'crosshair';
  }

  /** Rechtsklick: Nadel herausziehen. true, wenn eine da war. */
  rechtsklick(x: number, y: number): boolean {
    const l = this.lauf;
    const n = this.nadelBei(x, y);
    if (!l || n === null) return false;
    l.nadeln.delete(n);
    this.haltSetzen(l);
    this.aktiv = null;
    // Die übrigen Nadeln halten, das Stück federt um die herausgezogene zurück
    if (l.gebogen && l.nadeln.size) this.biegenJetzt(RUNDEN_ENDE, true);
    else this.zeigen();
    this.dienste.geaendert();
    return true;
  }

  /** Knopf „Nadel raus“: die zuletzt gesetzte Nadel herausziehen. true, wenn eine da war. */
  letzteNadelRaus(): boolean {
    const l = this.lauf;
    if (!l || !l.nadeln.size) return false;
    const n = [...l.nadeln.keys()].pop()!;
    l.nadeln.delete(n);
    this.haltSetzen(l);
    this.aktiv = null;
    if (l.gebogen && l.nadeln.size) this.biegenJetzt(RUNDEN_ENDE, true);
    else this.zeigen();
    this.dienste.geaendert();
    return true;
  }

  /** Alle Nadeln zurück an ihren Platz (das Modell wie vorher), die Nadeln bleiben stecken */
  geraderichten() {
    const l = this.lauf;
    if (!l) return;
    for (const j of l.nadeln.keys()) l.nadeln.set(j, [l.b.g.knoten[j * 3], l.b.g.knoten[j * 3 + 1], l.b.g.knoten[j * 3 + 2]]);
    // ohne Nadel bleibt das Stück, wo es ist: einmal alles auf Ruhe setzen
    l.b.lage.set(l.b.g.knoten);
    for (let j = 0; j < l.b.knotenZahl; j++) l.b.dreh.set([1, 0, 0, 0, 1, 0, 0, 0, 1], j * 9);
    this.haltSetzen(l);
    this.biegenJetzt(1, true);
    this.dienste.geaendert();
  }

  /** Enter oder anderes Werkzeug: Biegung übernehmen. true, wenn etwas verbogen war. */
  festmachen(): boolean {
    const l = this.lauf;
    if (!l) return false;
    // (nach dem Loslassen ist schon alles genau gerechnet; mitten im Ziehen jetzt)
    if (this.wartet || this.zug?.bewegt) {
      this.wartet = false;
      this.biegenJetzt(RUNDEN_ENDE, true);
    }
    if (!l.gebogen) {
      // nur Nadeln gesteckt: nichts zu übernehmen (auch das Verfeinern nicht)
      this.verwerfen();
      return false;
    }
    this.lauf = null;
    this.zug = null;
    this.aktiv = null;
    const r = this.form.zugAbschliessen(l.e, l.f);
    this.zeigen();
    this.dienste.geaendert();
    return r;
  }

  /** Esc: Nadeln weg, das Modell wie vorher. true, wenn etwas da war. */
  verwerfen(): boolean {
    const l = this.lauf;
    this.lauf = null;
    this.zug = null;
    this.aktiv = null;
    this.wartet = false;
    if (l) {
      l.f.zugAbbrechen();
      this.ansicht.formVerbinden(l.e, l.f);
      this.ansicht.suchbaumFertig(l.e);
    }
    this.zeigen();
    if (l) this.dienste.geaendert();
    return l !== null;
  }

  /** Neues Modell: alles vergessen, ohne am alten Modell etwas zurückzusetzen */
  vergessen() {
    this.lauf = null;
    this.zug = null;
    this.aktiv = null;
    this.wartet = false;
    this.ansicht.gitterZeigen(null);
  }

  // ------------------------------------------------------------ intern

  /** Biegen eines Teils vorbereiten: fein genug machen, Knoten legen */
  private beginnen(e: Netzeintrag): boolean {
    const f = this.form.formungFuer(e.tb);
    if (e.form !== f || e.formPuffer !== f.puffer) this.ansicht.formVerbinden(e, f);
    // Knotenabstand aus der Fläche; so fein verfeinern, dass sich auch große, flache Dreiecke biegen
    const { pos, idx } = f;
    let flaeche = 0;
    const min: V3 = [Infinity, Infinity, Infinity];
    const max: V3 = [-Infinity, -Infinity, -Infinity];
    for (let d = 0; d < f.nD; d++) {
      const a = idx[d * 3] * 3;
      const b = idx[d * 3 + 1] * 3;
      const c = idx[d * 3 + 2] * 3;
      const u = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]];
      const w = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
      flaeche += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
      for (const q of [a, b, c])
        for (let k = 0; k < 3; k++) {
          if (pos[q + k] < min[k]) min[k] = pos[q + k];
          if (pos[q + k] > max[k]) max[k] = pos[q + k];
        }
    }
    if (!(flaeche > 0)) return false;
    const rho = Math.sqrt((0.7 * flaeche) / KNOTEN);
    const rand = 0.5;
    const lo: V3 = [min[0] - rand, min[1] - rand, min[2] - rand];
    const groesse: V3 = [max[0] - min[0] + 2 * rand, max[1] - min[1] + 2 * rand, max[2] - min[2] + 2 * rand];
    f.zugBeginnen();
    const a: Aenderung = { dreiecke: new Set(), topologie: false };
    const v = f.verbiegenBeginnen(lo, groesse, Math.max(0.4, rho / 2), a);
    if (v.punkte.length === 0) {
      f.zugAbbrechen();
      this.ansicht.formVerbinden(e, f);
      return false;
    }
    if (a.dreiecke.size) this.ansicht.formAktualisieren(e, f, a);
    // Sicherung: Werden es viel zu viele Knoten, gröber legen, sonst bleibt die Rechnung hängen
    let g = graphBauen(f.pos, f.idx, f.nP, f.nD, KNOTEN);
    for (let zahl = KNOTEN / 2; g.knoten.length / 3 > KNOTEN_MAX && zahl >= KNOTEN / 8; zahl /= 2) g = graphBauen(f.pos, f.idx, f.nP, f.nD, zahl);
    if (g.knoten.length / 3 > KNOTEN_MAX) {
      f.zugAbbrechen();
      this.ansicht.formVerbinden(e, f);
      this.dienste.melden('Dieses Teil lässt sich nicht biegen: Es ist zu zerklüftet. Formen → Gummi geht.');
      return false;
    }
    const b = new Biegung(g);
    // Die Unterseite bleibt stehen: auf der Platte (so bleibt das Modell druckbar) wie auf einem
    // anderen Teil. So biegt schon eine einzelne Nadel, statt das ganze Teil zu verschieben.
    const grenze = sockelFinden(g, -e.pick.position.z, BODEN_MM);
    const boden = new Map<number, V3>();
    for (const j of grenze.keys()) boden.set(j, [g.knoten[j * 3], g.knoten[j * 3 + 1], g.knoten[j * 3 + 2]]);
    if (boden.size) b.halten(new Map(), null, boden);
    this.lauf = {
      e,
      f,
      v,
      b,
      nadeln: new Map(),
      boden,
      grenze,
      aus: new Float64Array(g.punkte.length * 3),
      normalen: this.ansicht.formNormalen(e, f),
      dreh: new Float32Array(f.nP * 9),
      gebogen: false,
    };
    return true;
  }

  /**
   * Punkte an der Unterseite bleiben genau, wo sie sind (zwischen den Knoten würden sie sonst ein
   * wenig ein- oder abtauchen), und nichts geht unter die Platte.
   */
  private bodenHalten(l: Lauf) {
    const { punkte, ruhe, besitzer } = l.b.g;
    const unten = -l.e.pick.position.z;
    const aus = l.aus;
    for (let i = 0; i < punkte.length; i++) {
      const j = besitzer[punkte[i]];
      if (l.boden.has(j) && ruhe[i * 3 + 2] < (l.grenze.get(j) ?? -Infinity)) {
        aus[i * 3] = ruhe[i * 3];
        aus[i * 3 + 1] = ruhe[i * 3 + 1];
        aus[i * 3 + 2] = ruhe[i * 3 + 2];
      } else if (aus[i * 3 + 2] < unten) aus[i * 3 + 2] = unten;
    }
  }

  /** Nadeln und Boden zusammen an die Rechnung geben (haltende Nadeln halten auch ihr Stück) */
  private haltSetzen(l: Lauf) {
    l.b.halten(l.nadeln, this.zug?.knoten ?? null, l.boden);
  }

  private zugBeginnen(knoten: number, x: number, y: number, neu: boolean) {
    const l = this.lauf!;
    const start: V3 = l.nadeln.get(knoten) ?? [l.b.lage[knoten * 3], l.b.lage[knoten * 3 + 1], l.b.lage[knoten * 3 + 2]];
    this.zug = { knoten, start, ebeneStart: new THREE.Vector3(...start), x, y, bewegt: false, neu };
    this.aktiv = knoten;
  }

  /** Höchstens einmal je Bild rechnen (der Rest wird übersprungen) */
  private anwenden() {
    if (this.wartet) return;
    this.wartet = true;
    requestAnimationFrame(() => {
      if (!this.wartet) return;
      this.wartet = false;
      this.biegenJetzt(RUNDEN_ZIEHEN);
    });
  }

  /** Rechnen und zeigen; `genau` = auch Flächen, Normalen und Suchbaum (sonst schnelle Vorschau) */
  private biegenJetzt(runden: number, genau = false) {
    const l = this.lauf;
    if (!l) return;
    l.b.loesen(runden);
    l.b.punkteRechnen(l.aus);
    this.bodenHalten(l);
    if (!genau) {
      l.f.punkteSetzen(l.v, l.b.g.punkte, l.aus, false);
      l.b.drehungenRechnen(l.dreh);
      if (this.ansicht.formGebogenZeigen(l.e, l.f, l.normalen, l.dreh)) {
        this.zeigen();
        return;
      }
    }
    const a = l.f.punkteSetzen(l.v, l.b.g.punkte, l.aus);
    this.ansicht.formAktualisieren(l.e, l.f, a);
    this.zeigen();
  }

  /** Nadeln zeigen (gesteckte orange, die unter der Maus hell) */
  private zeigen() {
    const l = this.lauf;
    if (!l || l.nadeln.size === 0) {
      this.ansicht.gitterZeigen(null);
      return;
    }
    const o = l.e.pick.position;
    const punkte = new Float32Array(l.nadeln.size * 3);
    const hell = new Set<number>();
    const fix = new Set<number>();
    let i = 0;
    for (const j of l.nadeln.keys()) {
      punkte[i * 3] = l.b.lage[j * 3] + o.x;
      punkte[i * 3 + 1] = l.b.lage[j * 3 + 1] + o.y;
      punkte[i * 3 + 2] = l.b.lage[j * 3 + 2] + o.z;
      if (j === this.aktiv || j === this.zug?.knoten) hell.add(i);
      else fix.add(i);
      i++;
    }
    this.ansicht.gitterZeigen({ kaefig: new Float32Array(0), punkte, hell, fix, warnen: false });
  }

  /** Nadel nahe der Maus (in Pixeln), als Knoten */
  private nadelBei(x: number, y: number): number | null {
    const l = this.lauf;
    if (!l) return null;
    const o = l.e.pick.position;
    let best = GREIFEN_PX;
    let wahl: number | null = null;
    for (const j of l.nadeln.keys()) {
      const b = this.ansicht.aufBildschirm(l.b.lage[j * 3] + o.x, l.b.lage[j * 3 + 1] + o.y, l.b.lage[j * 3 + 2] + o.z);
      const a = Math.hypot(b.x - x, b.y - y);
      if (a < best) {
        best = a;
        wahl = j;
      }
    }
    return wahl;
  }

  private naechsterKnoten(p: V3): number {
    const l = this.lauf!;
    let beste = -1;
    let abstand = Infinity;
    for (let j = 0; j < l.b.knotenZahl; j++) {
      const d = (l.b.lage[j * 3] - p[0]) ** 2 + (l.b.lage[j * 3 + 1] - p[1]) ** 2 + (l.b.lage[j * 3 + 2] - p[2]) ** 2;
      if (d < abstand) {
        abstand = d;
        beste = j;
      }
    }
    return beste;
  }
}
