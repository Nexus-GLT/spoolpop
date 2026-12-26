// Finger und Stift auf der 3D-Ansicht. Die Werkzeuge kennen nur die Maus, deshalb wird aus jeder Geste
// eine passende Mausbewegung:
//   ein Finger            = Werkzeug benutzen (links); neben dem Modell dreht das die Ansicht
//   ein Finger, „Drehen“  = Ansicht drehen, auch über dem Modell (mittlere Taste)
//   zwei Finger           = zoomen, dazu mit Werkzeug drehen, ohne Werkzeug schieben
//   lange drücken         = Rechtsklick, wo er beim Zeichnen gebraucht wird (Punkt zurück, festhalten)
//   Stift                 = Werkzeug; solange er benutzt wird, bewegen Finger nur die Ansicht

import type { Ansicht } from '../ansicht.ts';
import type { Maler } from '../malen.ts';
import { schwenken, type Punkt } from './zweifinger.ts';

/** So weit darf ein Finger beim Antippen wackeln (Pixel) */
const WACKELN = 7;
/** So lange wird auf einen zweiten Finger gewartet, bevor das Werkzeug anfängt */
const WARTEN_MS = 70;
const LANGE_MS = 500;
/** Kommt der zweite Finger so kurz nach dem ersten, war das Malen nicht gemeint */
const VERSEHEN_MS = 350;
const STIFT_MERKEN_MS = 20_000;
/** Hier bedeutet ein Rechtsklick etwas, das es sonst nicht als Knopf gibt */
const MIT_RECHTS = new Set(['bereich', 'schneiden', 'biegen']);

interface Zeiger extends Punkt {
  id: number;
  art: string;
}

type Lage =
  | { art: 'ruhe' }
  // `seit`: Zeit der Berührung selbst. Rechnet das Gerät gerade, kommen die Meldungen verspätet an.
  | { art: 'wartet'; id: number; weg: Punkt[]; seit: number; uhren: number[] }
  | { art: 'zieht'; id: number; knopf: 0 | 1; seit: number; standVorher: number }
  | { art: 'zwei'; ids: [number, number] }
  /** Geste vorbei, es liegen aber noch Finger auf */
  | { art: 'aus' };

export class Gesten {
  /** Knopf „Drehen“: ein Finger bewegt nur die Ansicht */
  nurAnsicht = false;
  /** Es wird nur angesehen und ausgesucht, kein Werkzeug soll etwas ändern */
  ruht = false;
  /** Knopf „Mehrere“: Antippen wählt dazu (wie Strg+Klick) */
  mehrere = false;
  private lage: Lage = { art: 'ruhe' };
  private readonly finger = new Map<number, Zeiger>();
  private stiftZuletzt = -Infinity;

  constructor(
    rahmen: HTMLElement,
    private readonly ansicht: Ansicht,
    private readonly maler: Maler,
    private readonly verlauf: { stand: number },
    private readonly rueckgaengig: () => void,
  ) {
    // Ein Finger bleibt von selbst bei der Fläche, auf der er aufkam. Festhalten ist unnötig, und Safari
    // bricht dabei mit einem Fehler ab, wenn die Berührung schon vorbei ist (Antippen, Abbruch).
    const l = ansicht.leinwand;
    for (const name of ['setPointerCapture', 'releasePointerCapture'] as const) {
      l[name] = (id: number) => {
        try {
          Element.prototype[name].call(l, id);
        } catch {
          // Berührung schon vorbei
        }
      };
    }
    // Die Steuerung hört beim Drehen auf der ganzen Seite mit. Hebt dabei ein anderer Finger ab, der auf
    // einem Knopf lag, stolpert sie über ihn. Sie bekommt nur, was sie selbst angefangen hat.
    const s = ansicht.steuerung as unknown as { _pointers: number[] } & Record<'_onPointerMove' | '_onPointerUp', (e: PointerEvent) => void>;
    for (const name of ['_onPointerMove', '_onPointerUp'] as const) {
      const weiter = s[name];
      s[name] = (e) => {
        if (s._pointers.includes(e.pointerId)) weiter(e);
      };
    }
    const fang = { capture: true } as const;
    const ab = (typ: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', tun: (e: PointerEvent) => void) =>
      rahmen.addEventListener(
        typ,
        (e) => {
          // Die selbst erzeugten Mausbewegungen laufen durch
          if (!e.isTrusted || e.pointerType === 'mouse' || e.target !== this.ansicht.leinwand) return;
          e.stopPropagation();
          tun(e);
        },
        fang,
      );
    ab('pointerdown', (e) => this.runter(e));
    ab('pointermove', (e) => this.bewegen(e));
    ab('pointerup', (e) => this.hoch(e));
    ab('pointercancel', (e) => this.abbruch(e));
    // Der Doppeltipp-Drehpunkt würde beim schnellen Tupfen die Ansicht wegspringen lassen
    rahmen.addEventListener(
      'dblclick',
      (e) => {
        if (e.target === this.ansicht.leinwand && this.maler.e.werkzeug !== 'ansicht') e.stopPropagation();
      },
      fang,
    );
    // iPhone und iPad: keine Lupe, kein Markieren, kein Zoomen der ganzen Seite
    rahmen.addEventListener('touchstart', (e) => e.cancelable && e.target === this.ansicht.leinwand && this.maler.e.werkzeug !== 'ansicht' && e.preventDefault(), { passive: false });
    document.addEventListener('gesturestart', (e) => e.preventDefault());
  }

  private runter(e: PointerEvent) {
    const p: Zeiger = { id: e.pointerId, art: e.pointerType, x: e.clientX, y: e.clientY };
    if (p.art === 'pen') {
      this.stiftZuletzt = performance.now();
      // Handballen und Finger zählen nicht mehr, sobald der Stift aufsetzt
      if (this.lage.art !== 'ruhe') this.beenden(false);
      this.finger.clear();
      this.lage = { art: 'ruhe' };
    } else if ([...this.finger.values()].some((f) => f.art === 'pen')) return;
    this.finger.set(p.id, p);
    const l = this.lage;
    if (l.art === 'ruhe') {
      const warten: Lage & { art: 'wartet' } = { art: 'wartet', id: p.id, weg: [{ x: p.x, y: p.y }], seit: e.timeStamp, uhren: [] };
      this.lage = warten;
      warten.uhren.push(window.setTimeout(() => this.vielleichtLos(), WARTEN_MS));
      warten.uhren.push(window.setTimeout(() => this.lange(warten), LANGE_MS));
    } else if (this.finger.size === 2 && (l.art === 'wartet' || (l.art === 'zieht' && (l.knopf === 1 || e.timeStamp - l.seit < VERSEHEN_MS)))) {
      this.beenden(true);
      this.lage = { art: 'zwei', ids: [...this.finger.keys()] as [number, number] };
    }
    // Ein später zweiter Finger beim Malen ist ein Versehen und tut nichts
  }

  private bewegen(e: PointerEvent) {
    const f = this.finger.get(e.pointerId);
    if (!f) return;
    if (f.art === 'pen') this.stiftZuletzt = performance.now();
    const l = this.lage;
    if (l.art === 'zwei' && l.ids.includes(f.id)) {
      const paar = () => l.ids.map((i) => ({ x: this.finger.get(i)!.x, y: this.finger.get(i)!.y })) as [Punkt, Punkt];
      const von = paar();
      f.x = e.clientX;
      f.y = e.clientY;
      this.schwenken(von, paar());
      return;
    }
    f.x = e.clientX;
    f.y = e.clientY;
    if (l.art === 'wartet' && l.id === f.id) {
      l.weg.push({ x: f.x, y: f.y });
      this.vielleichtLos();
    } else if (l.art === 'zieht' && l.id === f.id) this.maus('pointermove', f.id, f, -1, l.knopf === 1 ? 4 : 1);
  }

  private hoch(e: PointerEvent) {
    const f = this.finger.get(e.pointerId);
    if (!f) return;
    f.x = e.clientX;
    f.y = e.clientY;
    this.finger.delete(f.id);
    const l = this.lage;
    if (l.art === 'wartet' && l.id === f.id) {
      this.uhrenAus(l);
      // Antippen gilt an der Stelle, wo der Finger aufkam
      if (!this.nurDrehen(f)) this.klick(f.id, l.weg[0], 0);
      this.lage = { art: 'aus' };
    } else if (l.art === 'zieht' && l.id === f.id) this.beenden(false, f);
    else if (l.art === 'zwei' && l.ids.includes(f.id)) this.lage = { art: 'aus' };
    if (this.finger.size === 0) this.lage = { art: 'ruhe' };
  }

  private abbruch(e: PointerEvent) {
    const f = this.finger.get(e.pointerId);
    if (!f) return;
    const l = this.lage;
    if ((l.art === 'wartet' || l.art === 'zieht') && l.id === f.id) this.beenden(false);
    this.finger.delete(f.id);
    this.lage = this.finger.size === 0 ? { art: 'ruhe' } : { art: 'aus' };
  }

  /** Bewegt der Finger nur die Ansicht? */
  private nurDrehen(f: Zeiger) {
    if (f.art === 'pen') return false;
    return this.nurAnsicht || this.ruht || performance.now() - this.stiftZuletzt < STIFT_MERKEN_MS;
  }

  /** Aus dem Warten ins Ziehen, sobald klar ist, dass kein zweiter Finger kommt */
  private vielleichtLos() {
    const l = this.lage;
    if (l.art !== 'wartet') return;
    const f = this.finger.get(l.id)!;
    const weit = Math.max(...l.weg.map((p) => Math.hypot(p.x - l.weg[0].x, p.y - l.weg[0].y)));
    if (weit < WACKELN || (f.art !== 'pen' && performance.now() - l.seit < WARTEN_MS)) return;
    this.uhrenAus(l);
    const knopf = this.nurDrehen(f) ? 1 : 0;
    this.lage = { art: 'zieht', id: l.id, knopf, seit: l.seit, standVorher: this.verlauf.stand };
    this.maus('pointermove', l.id, l.weg[0], -1, 0);
    this.maus('pointerdown', l.id, l.weg[0], knopf, knopf === 1 ? 4 : 1);
    // Der Weg während des Wartens gehört zum Strich
    for (const p of l.weg.slice(1)) this.maus('pointermove', l.id, p, -1, knopf === 1 ? 4 : 1);
  }

  private lange(l: Lage & { art: 'wartet' }) {
    if (this.lage !== l) return;
    const f = this.finger.get(l.id)!;
    if (!MIT_RECHTS.has(this.maler.e.werkzeug) || this.nurDrehen(f)) return;
    this.uhrenAus(l);
    this.lage = { art: 'aus' };
    this.klick(l.id, l.weg[0], 2);
  }

  /** Laufendes Ziehen abschließen; `versehen`: kam ein zweiter Finger dazu, den angefangenen Strich zurücknehmen */
  private beenden(versehen: boolean, f?: Zeiger) {
    const l = this.lage;
    this.lage = { art: 'aus' };
    if (l.art === 'wartet') this.uhrenAus(l);
    if (l.art !== 'zieht') return;
    const p = f ?? this.finger.get(l.id);
    if (!p) return;
    this.maus('pointerup', l.id, p, l.knopf, 0);
    this.weg(l.id, p);
    if (versehen && l.knopf === 0 && this.verlauf.stand !== l.standVorher) this.rueckgaengig();
  }

  private klick(id: number, p: Punkt, knopf: 0 | 2) {
    // Erst schweben, dann drücken: Manche Werkzeuge rechnen ihre Vorschau beim Schweben
    this.maus('pointermove', id, p, -1, 0);
    this.maus('pointerdown', id, p, knopf, knopf === 2 ? 2 : 1, this.mehrere && knopf === 0);
    this.maus('pointerup', id, p, knopf, 0);
    this.weg(id, p);
  }

  /** Nach dem Loslassen schwebt nichts mehr über dem Modell: Pinselkreis und Vorschau aus */
  private weg(id: number, p: Punkt) {
    // Beim Ansehen bleibt die angetippte Schicht oder Messstelle stehen
    if (this.maler.e.werkzeug === 'ansicht') return;
    this.maus('pointerleave', id, p, -1, 0);
  }

  private maus(typ: string, id: number, p: Punkt, knopf: number, knoepfe: number, strg = false) {
    this.ansicht.leinwand.dispatchEvent(
      new PointerEvent(typ, { clientX: p.x, clientY: p.y, button: knopf, buttons: knoepfe, bubbles: typ !== 'pointerleave', cancelable: true, pointerId: id, pointerType: 'mouse', isPrimary: true, ctrlKey: strg }),
    );
  }

  private uhrenAus(l: Lage & { art: 'wartet' }) {
    for (const u of l.uhren) window.clearTimeout(u);
  }

  private drehen(seite: number, hoch: number) {
    const { kamera, steuerung } = this.ansicht;
    const weg = kamera.position.clone().sub(steuerung.target);
    weg.applyAxisAngle(kamera.up, -seite);
    const neigung = weg.angleTo(kamera.up);
    // Nicht über den Pol kippen, sonst steht das Modell kopf
    const ziel = Math.min(Math.PI - 0.02, Math.max(0.02, neigung - hoch));
    const achse = kamera.up.clone().cross(weg).normalize();
    weg.applyAxisAngle(achse, ziel - neigung);
    kamera.position.copy(steuerung.target).add(weg);
    kamera.lookAt(steuerung.target);
  }

  private schwenken(von: [Punkt, Punkt], nach: [Punkt, Punkt]) {
    const { kamera, steuerung, leinwand } = this.ansicht;
    const r = leinwand.getBoundingClientRect();
    if (!this.nurAnsicht && !this.ruht && this.maler.e.werkzeug !== 'ansicht') {
      // Beim Arbeiten gehört ein Finger dem Werkzeug, also drehen zwei. Zoomen geht weiter um ihre Mitte.
      const dx = (nach[0].x + nach[1].x - von[0].x - von[1].x) / 2;
      const dy = (nach[0].y + nach[1].y - von[0].y - von[1].y) / 2;
      this.drehen((dx * 2 * Math.PI) / r.height, (dy * 2 * Math.PI) / r.height);
      nach = nach.map((p) => ({ x: p.x - dx, y: p.y - dy })) as [Punkt, Punkt];
    }
    kamera.updateMatrixWorld();
    const m = kamera.matrixWorld.elements;
    const richtung = kamera.position.clone().sub(steuerung.target);
    const abstand = richtung.length();
    const neu = schwenken(
      { ziel: steuerung.target.toArray(), abstand },
      {
        rechts: [m[0], m[1], m[2]],
        oben: [m[4], m[5], m[6]],
        halberWinkel: (kamera.fov * Math.PI) / 360,
        mitte: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
        hoehe: r.height,
      },
      von,
      nach,
      [1, 100_000],
    );
    steuerung.target.set(...neu.ziel);
    kamera.position.copy(steuerung.target).addScaledVector(richtung.normalize(), neu.abstand);
    steuerung.update();
  }
}
