// Vorführung „Zeig's mir“: Der runde (i)-Knopf an einem Werkzeug spielt ein kleines Drehbuch ab.
// Eine Hand mit Maus bedient die echte Oberfläche (Knöpfe, Ansicht, Klicks und Ziehen auf dem Modell),
// unten links steht Spoolpop (maskottchen.ts) und spricht den Satz aus seiner Sprechblase. Nichts ist aufgenommen: Die Vorführung passt immer zur
// aktuellen Oberfläche und zum offenen Modell. Danach wird alles zurückgenommen, was sie am Modell geändert
// hat, und das Werkzeug bleibt gewählt.
// Stimme: fertige Tondateien public/zeigen/<drehbuch>-<nr>.mp3 (werkzeuge/zeigen-stimme.py), austauschbar.

import * as THREE from 'three';
import type { Ansicht } from './ansicht.ts';
import { imWeb } from './bruecke.ts';
import { Maskottchen } from './maskottchen.ts';
import { nurLesen } from './touch/worte.ts';
import TEXTE from './vorfuehrung-texte.json';

export interface VorfuehrDienste {
  ansicht: Ansicht;
  /** Bühne mit der 3D-Ansicht (Untertitel und Stopp liegen darüber) */
  buehne: HTMLElement;
  modellDa: () => boolean;
  beispielOeffnen: () => Promise<void>;
  /** Rechnet Spoolpop gerade? Dann wartet die Vorführung bzw. das Zurücknehmen */
  beschaeftigt: () => boolean;
  /** Stelle im Verlauf, bis zu der am Ende zurückgenommen wird */
  verlaufMarke: () => number;
  zurueckBis: (marke: number) => Promise<void>;
  melden: (text: string) => void;
  /** Einen Fehler unter (x, y) hineinmachen, den das Werkzeug danach behebt: `delle`, `beule`, `rau`, `zacken` */
  fehlerMachen: (art: string, x: number, y: number) => boolean;
  /** Zustand vorbereiten, den ein Drehbuch braucht (z. B. `putzen-zu`) */
  einstellen: (was: string) => void;
  /** Werkstatt: Gruppe, in der ein Werkzeug steht */
  gruppeVon: (werkzeug: string) => string | null;
  /** Schichten reparieren: wo die gewählte Schicht zu packen ist und wohin sie gehört (null = noch keine Schichten zu sehen) */
  /** Farbe des Modells unter einem Bildschirmpunkt (null: daneben) */
  farbeBei: (x: number, y: number) => number | null;
  stapelZug: () => { von: { x: number; y: number }; nach: { x: number; y: number } } | null;
}

const texte = TEXTE as Record<string, string[]>;

const warte = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
const bild = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const sanft = (t: number) => t * t * (3 - 2 * t);

class Abgebrochen extends Error {}

type Taste = 'links' | 'rechts' | 'rad' | null;

// ------------------------------------------------------------ Hand mit Maus

const HAND_SVG = `<svg class="zeig-hand-bild" viewBox="-2 -2 52 60" width="66" height="76" aria-hidden="true">
  <path d="M14 4a4 4 0 0 1 8 0V22a4 4 0 0 1 8 0V24a4 4 0 0 1 8 0V26a4 4 0 0 1 8 0V40c0 8-6 14-14 14H22c-5 0-8-2-11-5L4 41a3.5 3.5 0 0 1 5-5L14 40Z"
    fill="#fff" stroke="#1f2937" stroke-width="3" stroke-linejoin="round"/>
  <path d="M22 22v9M30 24v8M38 26v7" fill="none" stroke="#1f2937" stroke-width="2.4" stroke-linecap="round"/>
</svg>`;

const MAUS_SVG = `<svg class="zeig-maus" viewBox="0 0 26 38" width="38" height="56" aria-hidden="true">
  <rect x="1.5" y="1.5" width="23" height="35" rx="11.5" fill="#fff"/>
  <path class="m-links" d="M13 1.5h-.5A11 11 0 0 0 1.5 12.5V15H13Z"/>
  <path class="m-rechts" d="M13 1.5h.5a11 11 0 0 1 11 11V15H13Z"/>
  <rect x="1.5" y="1.5" width="23" height="35" rx="11.5" fill="none" stroke="#1f2937" stroke-width="2.6"/>
  <path d="M13 1.5V15M1.5 15h23" stroke="#1f2937" stroke-width="2.2"/>
  <rect class="m-rad" x="10.6" y="4.5" width="4.8" height="8" rx="2.4" stroke="#1f2937" stroke-width="1.8"/>
</svg>`;

class Hand {
  readonly el: HTMLDivElement;
  private x = 0;
  private y = 0;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'zeig-hand';
    this.el.hidden = true;
    this.el.innerHTML = `${HAND_SVG}${MAUS_SVG}<div class="zeig-welle"></div>`;
    document.body.appendChild(this.el);
  }

  /** Fingerspitze auf einen Bildschirmpunkt (clientX/Y); sie liegt bei (25, 3) im Bild */
  setzen(x: number, y: number) {
    this.x = x;
    this.y = y;
    this.el.style.transform = `translate(${x - 25}px, ${y - 3}px)`;
  }

  zeigen(an: boolean) {
    this.el.hidden = !an;
  }

  taste(t: Taste) {
    this.el.dataset.taste = t ?? '';
    if (t === 'links' || t === 'rechts') {
      const w = this.el.querySelector<HTMLElement>('.zeig-welle')!;
      w.classList.remove('los');
      void w.offsetWidth;
      w.classList.add('los');
    }
  }

  /** Weich zu einem Punkt; `mit` bekommt nach jedem Bild den Anteil 0…1 */
  async gehe(x: number, y: number, ms: number, pruefen: () => void, mit?: (t: number) => void) {
    const x0 = this.x;
    const y0 = this.y;
    const beginn = performance.now();
    for (;;) {
      pruefen();
      const t = Math.min(1, (performance.now() - beginn) / ms);
      const w = sanft(t);
      this.setzen(x0 + (x - x0) * w, y0 + (y - y0) * w);
      mit?.(w);
      if (t >= 1) break;
      await bild();
    }
  }

  get pos() {
    return { x: this.x, y: this.y };
  }
}

// ------------------------------------------------------------ Bühne: was ein Drehbuch tun kann

export class Buehne {
  /** Taste, die gerade (künstlich) gedrückt ist */
  private gedrueckt: { knopf: number; x: number; y: number } | null = null;

  constructor(
    readonly v: Vorfuehrung,
    readonly id: string,
    readonly hand: Hand,
    readonly pruefen: () => void,
    /** Der Knopf, an dem der (i)-Knopf hing (Werkzeug oder Wahl), oder null */
    private readonly quelleAnfang: HTMLElement | null,
  ) {}

  /** Der Knopf des Werkzeugs, so wie er jetzt dasteht (Einfach baut seine Knöpfe öfter neu) */
  get quelle(): HTMLElement | null {
    const q = this.quelleAnfang;
    if (!q || q.isConnected) return q;
    const { wahl, werkzeug } = q.dataset;
    if (wahl) return this.sichtbar(`.wahl[data-wahl="${wahl}"]`);
    if (werkzeug) return this.sichtbar(`[data-werkzeug="${werkzeug}"]`);
    return null;
  }

  get a() {
    return this.v.d.ansicht;
  }

  warte = async (ms: number) => {
    this.pruefen();
    await warte(ms);
    this.pruefen();
  };

  /** Ein Satz (Nummer im Drehbuch): Untertitel und Stimme, dazu `tun`; fertig, wenn beides fertig ist */
  async sag(nr: number, tun?: () => Promise<void>) {
    this.pruefen();
    const text = texte[this.id]?.[nr] ?? '';
    this.v.untertitel(text);
    await Promise.all([this.v.sprechen(`${this.id}-${nr}`, text), tun?.()]);
    this.pruefen();
    await warte(400);
  }

  // ---------- Hand an der Oberfläche

  mitteVon(el: Element) {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  async zeigeAuf(el: Element, ms = 900) {
    // Liegt der Knopf unten außerhalb der Leiste, erst hinscrollen
    const r = el.getBoundingClientRect();
    if (r.bottom > window.innerHeight - 4 || r.top < 0) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      await this.warte(450);
    }
    const p = this.mitteVon(el);
    await this.hand.gehe(p.x, p.y, ms, this.pruefen);
  }

  /** Hand fährt zum Knopf und drückt ihn (echter Klick) */
  async klickeKnopf(el: HTMLElement, ms = 900) {
    await this.zeigeAuf(el, ms);
    this.hand.taste('links');
    el.classList.add('zeig-drueckt');
    await this.warte(220);
    el.classList.remove('zeig-drueckt');
    this.hand.taste(null);
    el.click();
    await this.warte(250);
  }

  /** Den Werkzeug- oder Wahl-Knopf drücken, an dem der (i)-Knopf hing (falls er noch nicht an ist) */
  async werkzeugWaehlen(immer = false) {
    let q = this.quelle;
    // Werkstatt: steht das Werkzeug gerade nicht in der Leiste, erst seine Gruppe öffnen
    if (q && q.offsetParent === null && q.dataset.werkzeug) {
      const g = this.v.d.gruppeVon(q.dataset.werkzeug);
      const gk = g ? this.sichtbar(`[data-gruppe="${g}"]`) : null;
      if (gk) await this.klickeKnopf(gk, 700);
      q = this.quelle;
      const mehr = document.getElementById('werkzeug-mehr');
      if (q && q.offsetParent === null && mehr?.offsetParent && mehr.getAttribute('aria-expanded') === 'false') await this.klickeKnopf(mehr, 600);
    }
    if (!q || q.offsetParent === null || (!immer && q.classList.contains('an'))) return;
    await this.klickeKnopf(q, 700);
  }

  /** Warten, bis `ok()` stimmt (höchstens `ms`); true, wenn es geklappt hat */
  async warteAuf(ok: () => boolean, ms: number) {
    const ende = performance.now() + ms;
    while (performance.now() < ende) {
      this.pruefen();
      if (ok()) return true;
      await warte(150);
    }
    return ok();
  }

  /** Sichtbares Element zu einem Selektor (oder null) */
  sichtbar(sel: string): HTMLElement | null {
    for (const el of document.querySelectorAll<HTMLElement>(sel)) if (el.offsetParent !== null) return el;
    return null;
  }

  /** Die Hand drückt kurz auf die Stelle, und dort entsteht ein Fehler (siehe VorfuehrDienste.fehlerMachen) */
  async fehler(art: string) {
    const p = this.hand.pos;
    this.hand.taste('links');
    await this.warte(250);
    this.v.d.fehlerMachen(art, p.x, p.y);
    await this.warte(250);
    this.hand.taste(null);
  }

  /** Bildschirm-Pixel je mm an einer Stelle des Modells (für Bewegungen in passender Größe) */
  pixelProMm(x: number, y: number): number {
    const t = this.a.treffer(x, y);
    if (!t) return 4;
    const p = t.punkt;
    const r = this.a.kameraAchsenLokal().rechts;
    const a = this.a.aufBildschirm(p.x, p.y, p.z);
    const b = this.a.aufBildschirm(p.x + r.x * 10, p.y + r.y * 10, p.z + r.z * 10);
    return Math.max(0.5, Math.hypot(b.x - a.x, b.y - a.y) / 10);
  }

  /** Mit gedrückter Taste in einer Spirale um (x, y) bis zum Radius `r` (Pixel) malen */
  async spirale(x: number, y: number, r: number, ms: number) {
    const runden = 2.5;
    const beginn = performance.now();
    await this.hand.gehe(x, y, 500, this.pruefen);
    await this.runter(0);
    for (;;) {
      this.pruefen();
      const t = Math.min(1, (performance.now() - beginn) / ms);
      const w = t * runden * Math.PI * 2;
      const px = x + Math.cos(w) * r * t;
      const py = y + Math.sin(w) * r * t * 0.8;
      this.hand.setzen(px, py);
      this.zeiger('pointermove', px, py, -1, 1);
      if (t >= 1) break;
      await bild();
    }
    // zurück zur Mitte, damit der Pinsel-Kreis danach auf der Stelle steht
    await this.ziehe(x, y, 500);
    await this.hoch();
  }

  /** Mit gedrückter Taste mehrmals hin und her über (x, y) fahren */
  async hinUndHer(x: number, y: number, breite: number, mal: number, msJe: number) {
    await this.hand.gehe(x - breite / 2, y, 500, this.pruefen);
    await this.runter(0);
    for (let i = 0; i < mal; i++) {
      const ziel = i % 2 ? x - breite / 2 : x + breite / 2;
      await this.ziehe(ziel, y + ((i % 3) - 1) * breite * 0.12, msJe);
    }
    await this.hoch();
  }

  /** Mit gedrückter Taste eine Welle quer über (x, y) malen (`boegen` halbe Wellen, `hoehe` als Anteil der Breite) */
  async welle(x: number, y: number, breite: number, ms: number, boegen = 3, anteil = 0.16) {
    const hoehe = breite * anteil;
    const beginn = performance.now();
    await this.hand.gehe(x - breite / 2, y, 500, this.pruefen);
    await this.runter(0);
    for (;;) {
      this.pruefen();
      const t = Math.min(1, (performance.now() - beginn - 500) / ms);
      const u = Math.max(0, t);
      const px = x - breite / 2 + breite * u;
      const py = y + Math.sin(u * Math.PI * boegen) * hoehe;
      this.hand.setzen(px, py);
      this.zeiger('pointermove', px, py, -1, 1);
      if (t >= 1) break;
      await bild();
    }
    await this.hoch();
  }

  /**
   * Rechts in der Palette eine Farbe antippen, die sich deutlich von den Farben im Modell abhebt
   * (satt, nicht weiß oder grau). Kommt sie noch nicht vor, belegt Spoolpop damit einen Platz (ein Schritt,
   * der am Ende zurückgenommen wird).
   */
  async farbeWaehlen(): Promise<boolean> {
    const rgb = (k: HTMLElement): number[] | null => {
      const i = k.querySelector('i');
      const c = i ? getComputedStyle(i).backgroundColor.match(/[\d.]+/g)?.map(Number) : null;
      if (!c || c.length < 3 || (c.length > 3 && c[3] === 0)) return null;
      return c.slice(0, 3);
    };
    const kreise = [...document.querySelectorAll<HTMLElement>('#slots .palette-kreis[data-palette]')].filter((k) => k.offsetParent !== null);
    const im = kreise.filter((k) => k.classList.contains('im-modell')).map(rgb).filter((c): c is number[] => !!c);
    if (im.length === 0) im.push([200, 200, 200]);
    let beste: HTMLElement | null = null;
    let wert = -1;
    for (const k of kreise) {
      if (k.classList.contains('im-modell')) continue;
      const c = rgb(k);
      if (!c) continue;
      const satt = Math.max(...c) - Math.min(...c);
      const w = Math.min(...im.map((m) => Math.hypot(c[0] - m[0], c[1] - m[1], c[2] - m[2]))) + satt * 0.6;
      if (w > wert) {
        wert = w;
        beste = k;
      }
    }
    if (!beste) return false;
    beste.scrollIntoView({ block: 'nearest' });
    await this.warte(100);
    await this.klickeKnopf(beste, 900);
    await this.warteAuf(() => !this.v.d.beschaeftigt(), 10000);
    await this.warte(300);
    return true;
  }

  /** Größen-Regler des Pinsels (Einfach: Plus/Minus, Werkstatt: Schieber) */
  get groessenRegler(): HTMLElement | null {
    const form = document.getElementById('form-groesse')?.closest<HTMLElement>('label');
    return this.sichtbar('#einfach-unter .groesse') ?? this.sichtbar('#groesse-regler') ?? (form?.offsetParent ? form : null);
  }

  /** Hand an den Schieber eines Reglers und ihn von seinem Wert aus um `um` bewegen (hin und wieder ein Stück zurück) */
  async regler(input: HTMLInputElement, um: number, ms: number) {
    const ir = input.getBoundingClientRect();
    if (ir.bottom > window.innerHeight - 4 || ir.top < 0) {
      input.scrollIntoView({ block: 'center', behavior: 'smooth' });
      await this.warte(450);
    }
    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const start = Number(input.value);
    const lage = (v: number) => {
      const r = input.getBoundingClientRect();
      const t = max > min ? (v - min) / (max - min) : 0.5;
      return { x: r.left + 8 + (r.width - 16) * t, y: r.top + r.height / 2 };
    };
    const p0 = lage(start);
    await this.hand.gehe(p0.x, p0.y, 800, this.pruefen);
    this.hand.taste('links');
    const setzen = (v: number) => {
      input.value = String(Math.max(min, Math.min(max, v)));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const p = lage(Number(input.value));
      this.hand.setzen(p.x, p.y);
    };
    const beginn = performance.now();
    for (;;) {
      this.pruefen();
      const t = Math.min(1, (performance.now() - beginn) / ms);
      setzen(start + um * Math.sin(t * Math.PI * 0.75) / Math.sin(Math.PI * 0.75));
      if (t >= 1) break;
      await bild();
    }
    input.dispatchEvent(new Event('change', { bubbles: true }));
    this.hand.taste(null);
  }

  /** Einen sichtbaren Knopf drücken, wenn er nicht schon an ist */
  async anmachen(sel: string, ms = 700) {
    const k = this.sichtbar(sel);
    if (k && !k.classList.contains('an')) await this.klickeKnopf(k, ms);
  }

  /** Warten, bis Spoolpop fertig gerechnet hat */
  async fertig(ms = 15000) {
    await this.warte(200);
    await this.warteAuf(() => !this.v.d.beschaeftigt(), ms);
  }

  /** Knopf „Zurück“ (Einfach oben, Werkstatt in der Leiste) */
  get zurueckKnopf(): HTMLElement | null {
    return this.sichtbar('#zurueck-oben') ?? this.sichtbar('#zurueck');
  }

  // ---------- Maus auf der 3D-Ansicht (echte Zeiger-Ereignisse an der Leinwand)

  private zeiger(typ: string, x: number, y: number, knopf: number, knoepfe: number) {
    this.a.leinwand.dispatchEvent(
      new PointerEvent(typ, { clientX: x, clientY: y, button: knopf, buttons: knoepfe, bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true }),
    );
  }

  /** Taste an der Stelle der Hand drücken (0 links, 2 rechts) */
  async runter(knopf = 0) {
    const p = this.hand.pos;
    this.zeiger('pointermove', p.x, p.y, -1, 0);
    await bild();
    this.hand.taste(knopf === 2 ? 'rechts' : 'links');
    this.gedrueckt = { knopf, x: p.x, y: p.y };
    this.zeiger('pointerdown', p.x, p.y, knopf, knopf === 2 ? 2 : 1);
  }

  /** Mit gedrückter Taste (oder ohne) zur Stelle ziehen */
  async ziehe(x: number, y: number, ms: number) {
    const g = this.gedrueckt;
    await this.hand.gehe(x, y, ms, this.pruefen, () => {
      const p = this.hand.pos;
      this.zeiger('pointermove', p.x, p.y, -1, g ? (g.knopf === 2 ? 2 : 1) : 0);
    });
  }

  async hoch() {
    const g = this.gedrueckt;
    if (!g) return;
    this.gedrueckt = null;
    const p = this.hand.pos;
    this.zeiger('pointerup', p.x, p.y, g.knopf, 0);
    this.hand.taste(null);
    await bild();
  }

  /** Klick an der Stelle der Hand */
  async klick() {
    await this.runter(0);
    await this.warte(160);
    await this.hoch();
  }

  /** Eine gedrückte Taste beim Abbrechen loslassen */
  loslassen() {
    const g = this.gedrueckt;
    if (!g) return;
    this.gedrueckt = null;
    this.zeiger('pointerup', this.hand.pos.x, this.hand.pos.y, g.knopf, 0);
  }

  /** Bildschirmpunkt auf dem Modell nahe einer Stelle der Hülle (Anteile 0…1 der Box, z von unten) */
  modellPunkt(fx: number, fy: number, fz: number): { x: number; y: number } | null {
    const b = this.a.alleBox();
    if (b.isEmpty()) return null;
    const ziel = this.a.aufBildschirm(
      b.min.x + (b.max.x - b.min.x) * fx,
      b.min.y + (b.max.y - b.min.y) * fy,
      b.min.z + (b.max.z - b.min.z) * fz,
    );
    return this.trefferNahe(ziel.x, ziel.y);
  }

  /** Nächster Bildschirmpunkt um (x, y), an dem das Modell getroffen wird (Spirale bis 120 px) */
  trefferNahe(x: number, y: number): { x: number; y: number } | null {
    if (this.a.treffer(x, y)) return { x, y };
    for (let r = 6; r <= 120; r += 6) {
      const n = Math.max(8, Math.round(r / 2));
      for (let i = 0; i < n; i++) {
        const w = (i / n) * Math.PI * 2;
        const px = x + Math.cos(w) * r;
        const py = y + Math.sin(w) * r;
        if (this.a.treffer(px, py)) return { x: px, y: py };
      }
    }
    return null;
  }

  // ---------- Kamera direkt bewegen (wie mit der Maus, aber genau planbar)

  /** Um die Senkrechte durch den Drehpunkt drehen (wie Ziehen mit der linken Taste) */
  drehen(winkel: number) {
    if (!winkel) return;
    const ziel = this.a.steuerung.target;
    const r = this.a.kamera.position.clone().sub(ziel).applyAxisAngle(new THREE.Vector3(0, 0, 1), winkel);
    this.a.kamera.position.copy(ziel).add(r);
    this.a.steuerung.update();
  }

  /** Bild mitziehen (wie die rechte Taste): Kamera und Drehpunkt wandern gegen die Hand */
  schieben(dx: number, dy: number) {
    if (!dx && !dy) return;
    const k = this.a.kamera;
    const abstand = k.position.distanceTo(this.a.steuerung.target);
    const proPixel = (2 * abstand * Math.tan(THREE.MathUtils.degToRad(k.fov / 2))) / (this.a.leinwand.clientHeight || 600);
    k.updateMatrixWorld();
    const rechts = new THREE.Vector3().setFromMatrixColumn(k.matrixWorld, 0);
    const oben = new THREE.Vector3().setFromMatrixColumn(k.matrixWorld, 1);
    const weg = rechts.multiplyScalar(-dx * proPixel).add(oben.multiplyScalar(dy * proPixel));
    k.position.add(weg);
    this.a.steuerung.target.add(weg);
    this.a.steuerung.update();
  }

  /** Hand zieht von hier nach (x, y) und bewegt dabei die Kamera; `mit` bekommt die Pixel seit dem letzten Bild */
  async kameraZiehen(x: number, y: number, ms: number, mit: (dx: number, dy: number) => void) {
    let vx = this.hand.pos.x;
    let vy = this.hand.pos.y;
    await this.hand.gehe(x, y, ms, this.pruefen, () => {
      const p = this.hand.pos;
      mit(p.x - vx, p.y - vy);
      vx = p.x;
      vy = p.y;
    });
  }

  async zoom(von: number, nach: number, ms: number) {
    const beginn = performance.now();
    let rad = 0;
    for (;;) {
      this.pruefen();
      const t = Math.min(1, (performance.now() - beginn) / ms);
      const abstand = von + (nach - von) * sanft(t);
      const ziel = this.a.steuerung.target;
      const r = this.a.kamera.position.clone().sub(ziel).setLength(abstand);
      this.a.kamera.position.copy(ziel).add(r);
      this.a.steuerung.update();
      // Das Rädchen dreht sichtbar mit
      rad = (rad + 1) % 8;
      this.hand.el.dataset.rad = rad < 4 ? (nach < von ? 'vor' : 'zurueck') : '';
      if (t >= 1) break;
      await bild();
    }
    this.hand.el.dataset.rad = '';
  }
}

// ------------------------------------------------------------ Drehbücher

interface Drehbuch {
  /** Kurzer Name für den (i)-Knopf („Zeig's mir: …“) */
  titel: string;
  /** Kamera vorher auf die Startansicht (sonst bleibt sie, wie sie ist) */
  startansicht: boolean;
  lauf: (b: Buehne) => Promise<void>;
}

const DREHBUECHER: Record<string, Drehbuch> = {
  ansicht: {
    titel: 'drehen, verschieben, näher heran',
    startansicht: true,
    async lauf(b) {
      const a = b.a;
      const mitte = b.modellPunkt(0.5, 0.5, 0.65) ?? a.aufBildschirm(0, 0, 0);
      await b.sag(0, async () => {
        await b.werkzeugWaehlen();
        await b.hand.gehe(mitte.x + 40, mitte.y + 30, 1200, b.pruefen);
      });
      const h = a.leinwand.clientHeight || 600;
      const drehe = (dx: number) => b.drehen((-2 * Math.PI * dx) / h);
      await b.sag(1, async () => {
        await b.warte(1600);
        const p = b.hand.pos;
        b.hand.taste('links');
        await b.warte(500);
        await b.kameraZiehen(p.x + 240, p.y, 2600, drehe);
        await b.warte(300);
        const q = b.hand.pos;
        await b.kameraZiehen(q.x - 120, q.y, 1500, drehe);
        b.hand.taste(null);
      });
      await b.sag(2, async () => {
        await b.warte(800);
        const p = b.hand.pos;
        b.hand.taste('rechts');
        await b.warte(400);
        await b.kameraZiehen(p.x - 150, p.y + 40, 1600, (dx, dy) => b.schieben(dx, dy));
        await b.warte(250);
        const q = b.hand.pos;
        await b.kameraZiehen(q.x + 150, q.y - 40, 1400, (dx, dy) => b.schieben(dx, dy));
        b.hand.taste(null);
      });
      await b.sag(3, async () => {
        await b.warte(600);
        b.hand.taste('rad');
        const d0 = a.kamera.position.distanceTo(a.steuerung.target);
        await b.zoom(d0, d0 * 0.55, 2200);
        await b.warte(700);
        await b.zoom(d0 * 0.55, d0 * 0.85, 1500);
        b.hand.taste(null);
      });
      await b.sag(4, async () => {
        await b.warte(900);
        const heim = document.getElementById('start-ansicht');
        if (heim) await b.klickeKnopf(heim, 1400);
      });
      await b.sag(5, async () => {
        await b.hand.gehe(mitte.x + 60, mitte.y + 200, 900, b.pruefen);
      });
    },
  },

  objekt: {
    titel: 'Teile verschieben, drehen, Größe ändern',
    startansicht: true,
    async lauf(b) {
      await b.sag(0, async () => {
        await b.werkzeugWaehlen();
      });
      const p = b.modellPunkt(0.5, 0.5, 0.55);
      if (!p) return;
      await b.sag(1, async () => {
        await b.hand.gehe(p.x, p.y, 1000, b.pruefen);
        await b.warte(300);
        await b.klick();
      });
      await b.sag(2, async () => {
        await b.warte(500);
        await b.runter(0);
        await b.warte(300);
        await b.ziehe(p.x + 150, p.y + 40, 2200);
        await b.warte(250);
        await b.hoch();
      });
      await b.sag(3, async () => {
        const drehen = document.querySelector<HTMLElement>('[data-objektart="drehen"]');
        const groesse = document.querySelector<HTMLElement>('[data-objektart="groesse"]');
        const schieben = document.querySelector<HTMLElement>('[data-objektart="schieben"]');
        if (drehen) await b.klickeKnopf(drehen, 1000);
        await b.warte(900);
        if (groesse) await b.klickeKnopf(groesse, 600);
        await b.warte(900);
        if (schieben) await b.klickeKnopf(schieben, 600);
      });
      await b.sag(4, async () => {
        await b.warte(700);
        // Zurück: oben (Einfach) oder in der Leiste (Werkstatt), je nachdem, was zu sehen ist
        const zurueck = [document.getElementById('zurueck'), document.getElementById('zurueck-oben')].find((k) => k && k.offsetParent !== null);
        if (zurueck) await b.klickeKnopf(zurueck as HTMLElement, 1100);
      });
    },
  },

  messen: {
    titel: 'Abstände in Millimetern messen',
    startansicht: true,
    async lauf(b) {
      await b.sag(0, async () => {
        await b.werkzeugWaehlen();
      });
      const p1 = b.modellPunkt(0.08, 0.5, 0.62);
      const p2 = b.modellPunkt(0.92, 0.5, 0.62);
      if (!p1 || !p2) return;
      await b.sag(1, async () => {
        await b.hand.gehe(p1.x, p1.y, 1100, b.pruefen);
        await b.warte(300);
        await b.klick();
      });
      await b.sag(2, async () => {
        await b.warte(300);
        await b.hand.gehe(p2.x, p2.y, 1500, b.pruefen);
        await b.warte(200);
        await b.klick();
      });
      await b.sag(3, async () => {
        const werte = document.getElementById('mess-werte');
        if (werte && werte.offsetParent !== null) await b.zeigeAuf(werte, 1200);
      });
      await b.sag(4, async () => {
        const neu = document.getElementById('mess-neu');
        await b.warte(1200);
        if (neu && neu.offsetParent !== null) await b.klickeKnopf(neu as HTMLElement, 1000);
      });
    },
  },
};

Object.assign(DREHBUECHER, {
  anmalen: {
    titel: 'kaputte Stelle anmalen und reparieren',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.5, 0.3, 0.72);
      if (!p) return;
      await b.sag(0, async () => {
        await b.hand.gehe(p.x, p.y, 1200, b.pruefen);
        await b.warte(1800);
        await b.fehler('delle');
      });
      const proMm = b.pixelProMm(p.x, p.y);
      const groesse = b.a.alleBox().getSize(new THREE.Vector3()).length() || 50;
      await b.sag(1, async () => {
        await b.werkzeugWaehlen();
        await b.spirale(p.x, p.y, Math.min(140, groesse * 0.1 * proMm), 3200);
      });
      await b.sag(2, async () => {
        const k = b.sichtbar('[data-tat="vorschlaege"]');
        if (k) await b.klickeKnopf(k, 1000);
        // Manchmal passt nur ein Vorschlag (z. B. Delle in einer Kugel): dann reicht es, dass die Suche fertig ist
        await b.warteAuf(() => {
          const zahl = document.querySelectorAll('.vorschlaege [data-vorschlag]').length;
          return zahl >= 2 || (zahl === 1 && !document.querySelector('.rep-fortschritt'));
        }, 20000);
      });
      await b.sag(3, async () => {
        // erst ein anderes Bild antippen (das Modell zeigt es gleich), dann das empfohlene
        const anders = [...document.querySelectorAll<HTMLElement>('.vorschlaege [data-vorschlag]')].find((k) => !k.classList.contains('an'));
        if (anders) {
          await b.klickeKnopf(anders, 900);
          await b.warte(1400);
        }
        const k = document.querySelector<HTMLElement>('.vorschlaege .empfohlen');
        if (k && k !== anders) await b.klickeKnopf(k, 800);
      });
      await b.sag(4, async () => {
        const k = b.sichtbar('[data-tat="uebernehmen"]');
        if (k) await b.klickeKnopf(k, 900);
      });
    },
  },

  glaetten: {
    titel: 'raue Stellen glatt machen',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.5, 0.3, 0.72);
      if (!p) return;
      await b.sag(0, async () => {
        await b.hand.gehe(p.x, p.y, 1200, b.pruefen);
        await b.warte(2600);
        await b.fehler('rau');
      });
      const proMm = b.pixelProMm(p.x, p.y);
      const groesse = b.a.alleBox().getSize(new THREE.Vector3()).length() || 50;
      await b.sag(1, async () => {
        await b.werkzeugWaehlen();
        await b.hinUndHer(p.x, p.y, Math.min(200, groesse * 0.14 * proMm), 8, 600);
      });
      await b.sag(2, async () => {
        const g = b.sichtbar('#einfach-unter .groesse');
        if (g) await b.zeigeAuf(g, 1200);
      });
    },
  },

  ausbessern: {
    titel: 'Krümel, Löcher und Zacken finden und reparieren',
    startansicht: true,
    async lauf(b: Buehne) {
      b.v.d.einstellen('putzen-zu');
      const p = b.modellPunkt(0.5, 0.3, 0.72);
      if (!p) return;
      await b.sag(0, async () => {
        await b.hand.gehe(p.x, p.y, 1200, b.pruefen);
        await b.warte(2800);
        await b.fehler('zacken');
      });
      await b.sag(1, async () => {
        const q = b.quelle;
        if (q && !q.classList.contains('an')) await b.klickeKnopf(q, 900);
        else {
          const k = b.sichtbar('[data-tat="ausbessern"]') ?? q;
          if (k) await b.klickeKnopf(k, 900);
        }
        await b.warteAuf(() => {
          const los = document.getElementById('putzen-los') as HTMLButtonElement | null;
          return !!los && los.offsetParent !== null && !los.disabled;
        }, 20000);
      });
      await b.sag(2, async () => {
        const t = b.sichtbar('#putzen .putzen-wahl') ?? b.sichtbar('#putzen-text');
        if (t) await b.zeigeAuf(t, 1100);
      });
      await b.sag(3, async () => {
        const los = b.sichtbar('#putzen-los');
        if (los) await b.klickeKnopf(los, 900);
        await b.warteAuf(() => b.sichtbar('#putzen') === null && !b.v.d.beschaeftigt(), 20000);
      });
    },
  },
} satisfies Record<string, Drehbuch>);

// ---------- Gruppe Färben: erst eine Farbe aussuchen, dann malen/füllen; am Ende alles zurück

Object.assign(DREHBUECHER, {
  pinsel: {
    titel: 'mit dem Pinsel Farbe aufs Modell malen',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.5, 0.3, 0.62);
      if (!p) return;
      const proMm = b.pixelProMm(p.x, p.y);
      const groesse = b.a.alleBox().getSize(new THREE.Vector3()).length() || 50;
      await b.sag(0, async () => {
        await b.warte(1800);
        await b.farbeWaehlen();
      });
      await b.sag(1, async () => {
        await b.werkzeugWaehlen();
        await b.welle(p.x, p.y, Math.min(280, groesse * 0.32 * proMm), 2600);
      });
      await b.sag(2, async () => {
        const g = b.groessenRegler;
        if (g) await b.zeigeAuf(g, 1100);
      });
      await b.sag(3, async () => {
        const z = b.zurueckKnopf;
        if (z) await b.zeigeAuf(z, 1100);
      });
    },
  },

  fuellen: {
    titel: 'eine ganze Fläche auf einmal färben',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.5, 0.3, 0.7);
      if (!p) return;
      await b.sag(0, async () => {
        await b.warte(1800);
        await b.farbeWaehlen();
      });
      await b.sag(1, async () => {
        await b.werkzeugWaehlen();
        await b.hand.gehe(p.x, p.y, 900, b.pruefen);
        await b.warte(300);
        await b.klick();
        await b.warteAuf(() => !b.v.d.beschaeftigt(), 15000);
      });
      await b.sag(2, async () => {
        const z = b.zurueckKnopf;
        if (z) await b.zeigeAuf(z, 1100);
      });
    },
  },

  radieren: {
    titel: 'Farbe wieder wegnehmen',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.5, 0.3, 0.62);
      if (!p) return;
      const proMm = b.pixelProMm(p.x, p.y);
      const groesse = b.a.alleBox().getSize(new THREE.Vector3()).length() || 50;
      const breite = Math.min(280, groesse * 0.32 * proMm);
      await b.sag(0, async () => {
        await b.farbeWaehlen();
        const malen = b.sichtbar('.wahl[data-wahl="malen"]');
        if (malen && !malen.classList.contains('an')) await b.klickeKnopf(malen, 700);
        await b.welle(p.x, p.y, breite, 2200);
      });
      await b.sag(1, async () => {
        await b.werkzeugWaehlen();
        await b.welle(p.x, p.y, breite, 2600);
      });
      await b.sag(2);
    },
  },
} satisfies Record<string, Drehbuch>);


/** Gibt es zu diesem Werkzeug eine Vorführung? */
export function zeigbar(id: string): boolean {
  return id in DREHBUECHER;
}

export function zeigTitel(id: string): string {
  return DREHBUECHER[id]?.titel ?? '';
}

// ------------------------------------------------------------ Ablauf

export class Vorfuehrung {
  private hand = new Hand();
  private untertitelEl: HTMLDivElement;
  private maskottchen: Maskottchen;
  private schild: HTMLDivElement;
  private ton: HTMLAudioElement | null = null;
  private lauf = 0;
  private aktiv: string | null = null;

  constructor(readonly d: VorfuehrDienste) {
    this.untertitelEl = document.createElement('div');
    this.untertitelEl.className = 'zeig-untertitel';
    this.untertitelEl.hidden = true;
    this.schild = document.createElement('div');
    this.schild.className = 'zeig-schild';
    this.schild.hidden = true;
    this.schild.innerHTML = '<button class="knopf" data-zeig-stopp>■ Stopp (Esc)</button>';
    d.buehne.append(this.schild, this.untertitelEl);
    this.maskottchen = new Maskottchen(d.buehne, () => (this.hand.el.hidden ? null : this.hand.pos));
    this.schild.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-zeig-stopp]')) this.stoppen();
    });
  }

  get laeuft() {
    return this.aktiv !== null;
  }

  untertitel(text: string) {
    this.untertitelEl.textContent = text;
    this.untertitelEl.hidden = !text;
  }

  /** Vorführung anhalten (Esc oder Stopp); aufgeräumt wird im laufenden Ablauf */
  stoppen() {
    if (this.aktiv) {
      this.lauf++;
      this.ton?.pause();
      this.maskottchen.weg();
      this.untertitel('');
    }
  }

  /** Spielt die Tondatei; ohne Datei (oder wenn der Ton nicht geht) so lange, wie man zum Lesen braucht */
  sprechen(name: string, text: string): Promise<void> {
    const lesen = Math.max(2200, text.length * 58);
    return new Promise((fertig) => {
      const ton = new Audio(`zeigen/${name}.mp3`);
      this.ton = ton;
      let erledigt = false;
      const ende = () => {
        if (erledigt) return;
        erledigt = true;
        if (this.ton === ton) this.maskottchen.schweigen();
        fertig();
      };
      let stumm = false;
      const ohneTon = () => {
        // Fehler am Element und play() melden sich beide
        if (stumm || erledigt) return;
        stumm = true;
        if (this.ton === ton) this.maskottchen.sprechen(null);
        window.setTimeout(ende, lesen);
      };
      ton.addEventListener('playing', () => {
        if (this.ton === ton && !erledigt) this.maskottchen.sprechen(ton);
      });
      ton.addEventListener('ended', ende);
      ton.addEventListener('error', ohneTon);
      ton.addEventListener('pause', ende);
      if (imWeb && nurLesen(text)) ohneTon();
      else ton.play().catch(ohneTon);
    });
  }

  /** Vorführung `id` starten; `quelle`: Knopf, an dem der (i)-Knopf hing */
  async starten(id: string, quelle: HTMLElement | null) {
    const buch = DREHBUECHER[id];
    if (!buch) return;
    if (this.aktiv) {
      this.stoppen();
      return;
    }
    if (this.d.beschaeftigt()) {
      this.d.melden('Spoolpop rechnet gerade. Gleich noch einmal probieren.');
      return;
    }
    const nummer = ++this.lauf;
    const pruefen = () => {
      if (nummer !== this.lauf) throw new Abgebrochen();
    };
    this.aktiv = id;
    document.body.classList.add('zeigt');
    this.schild.hidden = false;
    const a = this.d.ansicht;
    let kamera: { pos: THREE.Vector3; ziel: THREE.Vector3 } | null = null;
    let marke = -1;
    const b = new Buehne(this, id, this.hand, pruefen, quelle);
    try {
      if (!this.d.modellDa()) {
        await this.d.beispielOeffnen();
        pruefen();
        if (!this.d.modellDa()) return;
      } else {
        kamera = { pos: a.kamera.position.clone(), ziel: a.steuerung.target.clone() };
      }
      marke = this.d.verlaufMarke();
      // Die Hand kommt vom (i)-Knopf
      const start = quelle ?? document.querySelector<HTMLElement>(`[data-zeig="${id}"]`);
      if (start) {
        const r = start.getBoundingClientRect();
        this.hand.setzen(r.right - 4, r.bottom - 4);
      } else {
        this.hand.setzen(window.innerWidth / 2, window.innerHeight - 80);
      }
      this.hand.zeigen(true);
      if (buch.startansicht) a.blick('iso');
      await Promise.all([this.maskottchen.auftritt(), b.warte(350)]);
      pruefen();
      await buch.lauf(b);
    } catch (e) {
      if (!(e instanceof Abgebrochen)) console.error(e);
    } finally {
      b.loslassen();
      this.ton?.pause();
      this.ton = null;
      this.hand.zeigen(false);
      this.hand.taste(null);
      this.untertitel('');
      // Nach Stopp oder Esc ist er schon weg, sonst verabschiedet er sich
      if (nummer === this.lauf) void this.maskottchen.abgang();
      // Was die Vorführung am Modell geändert hat, wieder zurücknehmen
      if (marke >= 0) {
        for (let i = 0; i < 100 && this.d.beschaeftigt(); i++) await warte(100);
        await this.d.zurueckBis(marke);
      }
      if (kamera && id !== 'ansicht') {
        a.kamera.position.copy(kamera.pos);
        a.steuerung.target.copy(kamera.ziel);
        a.steuerung.update();
      }
      this.schild.hidden = true;
      document.body.classList.remove('zeigt');
      // Das vorgeführte Werkzeug bleibt gewählt (die Knöpfe sind nach dem Zurücknehmen evtl. neu gebaut)
      const knopf = quelle ? b.quelle : null;
      if (knopf && knopf.offsetParent !== null && !(knopf as HTMLButtonElement).disabled) knopf.click();
      if (nummer === this.lauf) this.lauf++;
      this.aktiv = null;
    }
  }
}

// ---------- Gruppe Formen: kneten, Form dazu, Größe, Biegen; am Ende alles zurück

Object.assign(DREHBUECHER, {
  formen: {
    titel: 'das Modell kneten wie Knete',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.62, 0.3, 0.7);
      const q = b.modellPunkt(0.38, 0.3, 0.7);
      if (!p || !q) return;
      const proMm = b.pixelProMm(p.x, p.y);
      const groesse = b.a.alleBox().getSize(new THREE.Vector3()).length() || 50;
      const r = Math.min(60, groesse * 0.04 * proMm);
      const einfach = !!b.sichtbar('[data-knete]');
      await b.sag(0, async () => {
        await b.werkzeugWaehlen();
        if (einfach) await b.anmachen('[data-knete="ziehen"]');
        else {
          await b.anmachen('[data-formart="ziehen"]');
          await b.anmachen('#umkehren-aus');
        }
        await b.spirale(p.x, p.y, r, 2600);
      });
      await b.sag(einfach ? 1 : 3, async () => {
        await b.anmachen(einfach ? '[data-knete="druecken"]' : '#umkehren-an');
        await b.spirale(q.x, q.y, r, 2600);
      });
      await b.sag(2, async () => {
        const g = b.groessenRegler;
        if (g) await b.zeigeAuf(g, 1100);
      });
    },
  },

  koerper: {
    titel: 'eine Form ans Modell setzen',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.62, 0.3, 0.72);
      if (!p) return;
      await b.sag(0, async () => {
        await b.werkzeugWaehlen();
        await b.anmachen('[data-koerper="kugel"]', 900);
      });
      await b.sag(1, async () => {
        await b.hand.gehe(p.x, p.y, 1000, b.pruefen);
        await b.warte(300);
        await b.klick();
        await b.fertig(5000);
      });
      await b.sag(2, async () => {
        const plus = b.sichtbar('#einfach-unter [data-tat="groesser"]');
        if (plus) {
          await b.klickeKnopf(plus, 900);
          await b.warte(500);
          await b.klickeKnopf(plus, 400);
        } else {
          const m = b.sichtbar('#koerper-masse input');
          if (m) await b.zeigeAuf(m, 1000);
        }
      });
      await b.sag(3, async () => {
        const k = b.sichtbar('#koerper-hinzufuegen');
        if (k && !(k as HTMLButtonElement).disabled) await b.klickeKnopf(k, 900);
        await b.fertig();
      });
    },
  },

  groesse: {
    titel: 'das Modell größer oder kleiner machen',
    startansicht: true,
    async lauf(b: Buehne) {
      await b.sag(0, async () => {
        await b.werkzeugWaehlen();
      });
      await b.sag(1, async () => {
        const plus = b.sichtbar('[data-tat="modell-groesser"]');
        if (!plus) return;
        await b.klickeKnopf(plus, 900);
        await b.fertig();
        const plus2 = b.sichtbar('[data-tat="modell-groesser"]');
        if (plus2) await b.klickeKnopf(plus2, 400);
        await b.fertig();
      });
      await b.sag(2, async () => {
        const minus = b.sichtbar('[data-tat="modell-kleiner"]');
        if (minus) await b.klickeKnopf(minus, 900);
        await b.fertig();
      });
      await b.sag(3, async () => {
        const h = b.sichtbar('#einfach-hoehe');
        if (h) await b.zeigeAuf(h, 1000);
      });
    },
  },

  biegen: {
    titel: 'das Modell biegen',
    startansicht: true,
    async lauf(b: Buehne) {
      const unten = b.modellPunkt(0.5, 0.3, 0.12);
      const oben = b.modellPunkt(0.5, 0.3, 0.82);
      if (!unten || !oben) return;
      const proMm = b.pixelProMm(oben.x, oben.y);
      const groesse = b.a.alleBox().getSize(new THREE.Vector3()).length() || 50;
      await b.sag(0, async () => {
        await b.werkzeugWaehlen();
        await b.hand.gehe(unten.x, unten.y, 1000, b.pruefen);
        await b.warte(300);
        await b.klick();
      });
      await b.sag(1, async () => {
        await b.hand.gehe(oben.x, oben.y, 1000, b.pruefen);
        await b.warte(300);
        await b.klick();
      });
      await b.sag(2, async () => {
        await b.warte(300);
        await b.runter(0);
        await b.ziehe(oben.x + Math.min(160, groesse * 0.22 * proMm), oben.y + 10, 2200);
        await b.hoch();
        await b.fertig(8000);
      });
      await b.sag(3, async () => {
        const k = b.sichtbar('#biegen-uebernehmen');
        if (k && !(k as HTMLButtonElement).disabled) await b.klickeKnopf(k, 900);
        await b.fertig();
      });
    },
  },
} satisfies Record<string, Drehbuch>);

// ---------- Gruppe Trennen: nach Farbe, gerade schneiden, dünnste Stelle, Bereich; am Ende alles zurück

/** Schnitt-Entwurf da? */
const entwurfDa = () => {
  const e = document.getElementById('schnitt-entwurf');
  return !!e && !e.hidden && e.offsetParent !== null;
};

Object.assign(DREHBUECHER, {
  teilen: {
    titel: 'eine Farbfläche als eigenes Stück abtrennen',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.5, 0.3, 0.72);
      if (!p) return;
      const proMm = b.pixelProMm(p.x, p.y);
      const groesse = b.a.alleBox().getSize(new THREE.Vector3()).length() || 50;
      await b.sag(0, async () => {
        await b.warte(2500);
        b.v.d.einstellen('pinsel');
        await b.farbeWaehlen();
        await b.spirale(p.x, p.y, Math.min(70, groesse * 0.06 * proMm), 2600);
      });
      await b.sag(1, async () => {
        await b.werkzeugWaehlen(true);
        await b.hand.gehe(p.x, p.y, 900, b.pruefen);
        await b.warte(300);
        await b.klick();
        await b.fertig();
      });
      await b.sag(2);
    },
  },

  schneiden: {
    titel: 'das Modell waagerecht durchschneiden',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.5, 0.3, 0.45);
      if (!p) return;
      await b.sag(0, async () => {
        await b.werkzeugWaehlen();
        await b.anmachen('[data-schnittweise="gerade"]');
        await b.hand.gehe(p.x, p.y, 1000, b.pruefen);
        await b.warte(300);
        await b.klick();
        await b.warteAuf(entwurfDa, 8000);
      });
      await b.sag(1, async () => {
        const r = document.getElementById('entwurf-schieben') as HTMLInputElement | null;
        if (r && r.offsetParent) await b.regler(r, -(Number(r.max) - Number(r.min)) * 0.06, 2400);
      });
      await b.sag(2, async () => {
        const k = b.sichtbar('#entwurf-schneiden');
        if (k) await b.klickeKnopf(k, 900);
        await b.fertig(30000);
      });
      await b.sag(3);
    },
  },

  engstelle: {
    titel: 'ein Stück an seiner dünnsten Stelle abtrennen',
    startansicht: true,
    async lauf(b: Buehne) {
      let gefunden = false;
      await b.sag(0, async () => {
        await b.werkzeugWaehlen();
        await b.anmachen('[data-schnittweise="engstelle"]');
        // Erst oben (Kopf), dann unten und an den Seiten probieren
        for (const [fx, fy, fz] of [
          [0.5, 0.35, 0.92],
          [0.5, 0.3, 0.1],
          [0.12, 0.5, 0.6],
          [0.88, 0.5, 0.6],
        ]) {
          const q = b.modellPunkt(fx, fy, fz);
          if (!q) continue;
          await b.hand.gehe(q.x, q.y, 900, b.pruefen);
          await b.warte(250);
          await b.klick();
          await b.fertig(20000);
          if (await b.warteAuf(entwurfDa, 1500)) {
            gefunden = true;
            break;
          }
          b.v.d.einstellen('meldung-weg');
        }
      });
      if (!gefunden) {
        await b.sag(3);
        return;
      }
      await b.sag(1, async () => {
        const k = b.sichtbar('#entwurf-schneiden');
        if (k) await b.klickeKnopf(k, 900);
        await b.fertig(30000);
      });
      await b.sag(2);
    },
  },

  bereich: {
    titel: 'eine Stelle umranden und damit arbeiten',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.5, 0.3, 0.7);
      if (!p) return;
      const proMm = b.pixelProMm(p.x, p.y);
      const groesse = b.a.alleBox().getSize(new THREE.Vector3()).length() || 50;
      const r = Math.min(90, groesse * 0.1 * proMm);
      await b.sag(0, async () => {
        await b.werkzeugWaehlen();
        const n = 6;
        const punkte: { x: number; y: number }[] = [];
        for (let i = 0; i < n; i++) {
          const w = (i / n) * Math.PI * 2 - Math.PI / 2;
          const q = b.trefferNahe(p.x + Math.cos(w) * r, p.y + Math.sin(w) * r * 0.8);
          if (q) punkte.push(q);
        }
        for (const q of punkte) {
          await b.hand.gehe(q.x, q.y, 600, b.pruefen);
          await b.klick();
          await b.warte(150);
        }
        if (punkte.length) {
          await b.hand.gehe(punkte[0].x, punkte[0].y, 600, b.pruefen);
          await b.klick();
        }
        await b.warte(400);
      });
      await b.sag(1, async () => {
        const w = b.sichtbar('#bereich-wahl');
        if (w) await b.zeigeAuf(w, 1100);
      });
      await b.sag(2);
    },
  },
} satisfies Record<string, Drehbuch>);

/** Wechsel sparen und Ränder glätten: Farbe mit zackigem Rand aufmalen, rechnen lassen, übernehmen */
async function optimierenZeigen(b: Buehne) {
  const p = b.modellPunkt(0.5, 0.3, 0.6);
  if (!p) return;
  const proMm = b.pixelProMm(p.x, p.y);
  const groesse = b.a.alleBox().getSize(new THREE.Vector3()).length() || 50;
  const breite = Math.min(260, groesse * 0.3 * proMm);
  await b.sag(0, async () => {
    await b.farbeWaehlen();
    b.v.d.einstellen('pinsel');
    // eine Farbfläche mit zackigem Rand: drei Wellen übereinander
    for (const dy of [-0.08, 0, 0.08]) await b.welle(p.x, p.y + dy * breite, breite, 1100);
  });
  await b.sag(1, async () => {
    await b.werkzeugWaehlen(true);
    const k = b.sichtbar('#opt-los');
    if (k && !(k as HTMLButtonElement).disabled) await b.klickeKnopf(k, 900);
    await b.fertig(60000);
    await b.warteAuf(() => !!b.sichtbar('#opt-uebernehmen'), 3000);
  });
  await b.sag(2, async () => {
    const k = b.sichtbar('#opt-uebernehmen');
    if (k) await b.klickeKnopf(k, 900);
    await b.fertig();
  });
}

// ---------- Gruppe Schichten: ansehen, färben, ohne AMS, trennen, optimieren, reparieren; am Ende alles zurück

Object.assign(DREHBUECHER, {
  schichtblick: {
    titel: 'sehen, wie der Drucker Schicht für Schicht baut',
    startansicht: true,
    async lauf(b: Buehne) {
      const unten = b.modellPunkt(0.5, 0.3, 0.15);
      const oben = b.modellPunkt(0.5, 0.3, 0.85);
      if (!unten || !oben) return;
      await b.sag(0, async () => {
        await b.werkzeugWaehlen();
        await b.hand.gehe(unten.x, unten.y, 900, b.pruefen);
        await b.ziehe(oben.x, oben.y, 2600);
        await b.ziehe(unten.x + (oben.x - unten.x) * 0.5, unten.y + (oben.y - unten.y) * 0.5, 1400);
      });
      await b.sag(1, async () => {
        const r = document.getElementById('schicht-regler') as HTMLInputElement | null;
        if (r && r.offsetParent) await b.regler(r, -(Number(r.max) - Number(r.min)) * 0.3, 2400);
      });
      await b.sag(2, async () => {
        const k = b.sichtbar('#aufbau-abspielen');
        if (!k) return;
        await b.klickeKnopf(k, 900);
        await b.warte(3500);
        const k2 = b.sichtbar('#aufbau-abspielen');
        if (k2 && k2.textContent?.includes('Anhalten')) await b.klickeKnopf(k2, 400);
      });
    },
  },

  ring: {
    titel: 'Ringe und Streifen färben',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.5, 0.3, 0.55);
      if (!p) return;
      await b.sag(0, async () => {
        await b.warte(2200);
        await b.farbeWaehlen();
      });
      await b.sag(1, async () => {
        await b.werkzeugWaehlen(true);
        await b.hand.gehe(p.x, p.y, 900, b.pruefen);
        await b.warte(300);
        await b.klick();
        await b.fertig();
      });
      await b.sag(2, async () => {
        const r = document.getElementById('schichten');
        const l = r?.closest<HTMLElement>('label') ?? r;
        if (l && l.offsetParent) await b.zeigeAuf(l, 1000);
      });
    },
  },

  farbwechsel: {
    titel: 'die Farbe ab einer Höhe wechseln (ohne AMS)',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.5, 0.3, 0.55);
      if (!p) return;
      await b.sag(0, async () => {
        await b.warte(2600);
        await b.farbeWaehlen();
      });
      await b.sag(1, async () => {
        await b.werkzeugWaehlen(true);
        await b.hand.gehe(p.x, p.y, 900, b.pruefen);
        await b.warte(300);
        await b.klick();
        await b.fertig();
      });
      await b.sag(2);
    },
  },

  schichtschnitt: {
    titel: 'genau zwischen zwei Schichten trennen',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.5, 0.3, 0.5);
      if (!p) return;
      await b.sag(0, async () => {
        await b.werkzeugWaehlen();
        await b.hand.gehe(p.x, p.y, 1000, b.pruefen);
        await b.warte(300);
        await b.klick();
        await b.warteAuf(entwurfDa, 8000);
      });
      await b.sag(1, async () => {
        const k = b.sichtbar('#entwurf-schneiden');
        if (k) await b.klickeKnopf(k, 900);
        await b.fertig(30000);
      });
      await b.sag(2);
    },
  },

  optimieren: {
    titel: 'seltener die Farbe wechseln',
    startansicht: true,
    lauf: optimierenZeigen,
  },

  randglatt: {
    titel: 'alle zackigen Farbränder glätten',
    startansicht: true,
    lauf: optimierenZeigen,
  },

  randgerade: {
    titel: 'einen welligen Farbrand ruhig machen',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.5, 0.3, 0.62);
      if (!p) return;
      const proMm = b.pixelProMm(p.x, p.y);
      const groesse = b.a.alleBox().getSize(new THREE.Vector3()).length() || 50;
      const breite = Math.min(240, groesse * 0.28 * proMm);
      const boegen = 11;
      const anteil = 0.045;
      await b.sag(0, async () => {
        await b.farbeWaehlen();
        b.v.d.einstellen('pinsel');
        // Kurze Wellen, die „Normal“ (bis 8 mm) wegnimmt
        await b.welle(p.x, p.y, breite, 3200, boegen, anteil);
        await b.fertig();
      });
      // Oberer Rand der gemalten Welle, kurz nach dem Anfang und kurz vor dem Ende
      const rand = (u: number) => {
        const x = p.x + (u - 0.5) * breite;
        const y = p.y + Math.sin(u * Math.PI * boegen) * breite * anteil;
        const farbe = b.v.d.farbeBei(x, y);
        for (let dy = 1; dy < breite; dy++) {
          const f = b.v.d.farbeBei(x, y - dy);
          if (f === null) return null;
          if (f !== farbe) return { x, y: y - dy };
        }
        return null;
      };
      const von = rand(0.12);
      const bis = rand(0.88);
      if (!von || !bis) return;
      await b.sag(1, async () => {
        await b.werkzeugWaehlen(true);
        await b.hand.gehe(von.x, von.y, 900, b.pruefen);
        await b.warte(300);
        await b.klick();
      });
      await b.sag(2, async () => {
        await b.hand.gehe(bis.x, bis.y, 1500, b.pruefen);
        await b.warte(300);
        await b.klick();
        await b.fertig();
      });
      await b.sag(3, async () => {
        const w = b.sichtbar('#rand-wellen');
        if (w) await b.zeigeAuf(w, 1000);
      });
    },
  },

  schichtreparatur: {
    titel: 'eine Beule über viele Schichten reparieren',
    startansicht: true,
    async lauf(b: Buehne) {
      const p = b.modellPunkt(0.5, 0.3, 0.6);
      if (!p) return;
      await b.sag(0, async () => {
        await b.hand.gehe(p.x, p.y, 1200, b.pruefen);
        await b.warte(1800);
        await b.fehler('beule');
      });
      const proMm = b.pixelProMm(p.x, p.y);
      const groesse = b.a.alleBox().getSize(new THREE.Vector3()).length() || 50;
      await b.sag(1, async () => {
        await b.werkzeugWaehlen(true);
        await b.spirale(p.x, p.y, Math.min(110, groesse * 0.085 * proMm), 2800);
        const k = b.sichtbar('#sr-zeigen');
        if (k && !(k as HTMLButtonElement).disabled) await b.klickeKnopf(k, 900);
        await b.warteAuf(() => b.v.d.stapelZug() !== null, 10000);
      });
      await b.sag(2, async () => {
        await b.warte(600);
      });
      await b.sag(3, async () => {
        const z = b.v.d.stapelZug();
        if (!z) return;
        await b.hand.gehe(z.von.x, z.von.y, 900, b.pruefen);
        await b.warte(300);
        await b.runter(0);
        await b.ziehe(z.nach.x, z.nach.y, 1800);
        await b.warte(800);
        await b.hoch();
      });
      await b.sag(4, async () => {
        const k = b.sichtbar('#sr-uebernehmen');
        if (k && !(k as HTMLButtonElement).disabled) await b.klickeKnopf(k, 900);
        await b.fertig(30000);
      });
    },
  },
} satisfies Record<string, Drehbuch>);

// ---------- Rundgang beim ersten Start: einmal durch das ganze Programm, in beiden Modi

Object.assign(DREHBUECHER, {
  rundgang: {
    titel: 'einmal durch das ganze Programm',
    startansicht: true,
    async lauf(b: Buehne) {
      const a = b.a;
      const gruppe = (name: string) => b.sichtbar(`[data-aufgabe="${name}"], [data-gruppe="${name}"]`);
      const mitte = b.modellPunkt(0.5, 0.5, 0.6) ?? a.aufBildschirm(0, 0, 0);
      await b.sag(0, () => b.hand.gehe(mitte.x, mitte.y, 1600, b.pruefen));
      await b.sag(1, async () => {
        const h = a.leinwand.clientHeight || 600;
        const drehe = (dx: number) => b.drehen((-2 * Math.PI * dx) / h);
        await b.warte(500);
        b.hand.taste('links');
        await b.kameraZiehen(mitte.x + 180, mitte.y, 1800, drehe);
        await b.kameraZiehen(mitte.x, mitte.y, 1500, drehe);
        b.hand.taste('rad');
        const d = a.kamera.position.distanceTo(a.steuerung.target);
        await b.zoom(d, d * 0.7, 1200);
        await b.zoom(d * 0.7, d, 1000);
        b.hand.taste(null);
      });
      await b.sag(2, async () => {
        const g = gruppe('reparieren');
        if (g) await b.klickeKnopf(g, 1000);
        const w = b.sichtbar('.wahl[data-wahl="anmalen"]');
        if (w) await b.zeigeAuf(w, 900);
      });
      await b.sag(3, async () => {
        const g = gruppe('faerben');
        if (g) await b.klickeKnopf(g, 1000);
        await b.anmachen('.wahl[data-wahl="malen"], [data-werkzeug="pinsel"]');
        await b.farbeWaehlen();
        const p = b.modellPunkt(0.5, 0.3, 0.62);
        if (!p) return;
        const groesse = a.alleBox().getSize(new THREE.Vector3()).length() || 50;
        await b.welle(p.x, p.y, Math.min(240, groesse * 0.28 * b.pixelProMm(p.x, p.y)), 2200);
        await b.fertig();
      });
      // Ab hier nur zeigen: ein Klick könnte eigene Schritte zurücknehmen, prüfen oder Bambu Studio öffnen
      await b.sag(4, async () => {
        for (const name of ['formen', 'trennen', 'drucken']) {
          const g = gruppe(name);
          if (!g) continue;
          await b.zeigeAuf(g, 800);
          await b.warte(500);
        }
      });
      await b.sag(5, async () => {
        const z = b.zurueckKnopf;
        if (z) await b.zeigeAuf(z, 1000);
      });
      await b.sag(6, async () => {
        const k = b.sichtbar('#check-knopf');
        if (k) await b.zeigeAuf(k, 1200);
      });
      await b.sag(7, async () => {
        const k = b.sichtbar('#bambu');
        if (k) await b.zeigeAuf(k, 1200);
      });
      await b.sag(8, async () => {
        const k = b.sichtbar('#bericht-knopf');
        if (k) await b.zeigeAuf(k, 1200);
      });
      await b.sag(9, async () => {
        const i = b.sichtbar('.zeig-info') ?? b.sichtbar('[data-zeig="ansicht"]');
        if (i) await b.zeigeAuf(i, 1200);
      });
    },
  },
} satisfies Record<string, Drehbuch>);
