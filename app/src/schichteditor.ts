// Schichtweise reparieren (0.9.7), Gruppe „Schichten“, Werkzeug „Ausbessern“:
//
// Klick aufs Modell wählt Teil und Schicht. Die Schicht erscheint groß von oben: darunter die
// Schicht darunter (grau), ihr Rahmen für Überhänge bis 45° (mint), darüber gestrichelt die
// Schicht darüber. Am Umriss ziehen verformt ihn weich (Radius „Weich“), über den Rahmen hinaus
// geht es nicht (abschaltbar). Dazu: wie eine andere Schicht, Mitte aus darunter und darüber
// (Automatik), linke oder rechte Hälfte spiegeln. „Übernehmen“ baut die geänderten Schichten im
// Rechenkern neu (kern/src/schichtweise.rs).
//
// Koordinaten: echte Lage des Teils in mm (ohne Auseinanderziehen), von oben gesehen.

import type { Ansicht, Netzeintrag } from './ansicht.ts';
import type { NeueSchicht, Umriss } from './bruecke.ts';

export interface SchichtDienste {
  /** Unter- und Oberkante der Schicht `nr` (1 = unterste) in mm */
  schichtGrenzen(nr: number): [number, number];
  /** Zahl der Schichten des Modells */
  schichtZahl(): number;
  farbe(f: number): string;
  umrisse(teil: number, hoehen: number[]): Promise<Umriss[][]>;
  /** Schicht, Änderungen oder Laden geändert (Feld links, Marke im Modell) */
  geaendert(): void;
  melden(text: string): void;
}

type P = [number, number];

/** Vereinfachen: so weit darf der Umriss abweichen (mm) */
const GENAU = 0.01;
const KREUZT = 'Der Umriss kreuzt sich. So lässt er sich nicht bauen: Punkte auseinanderziehen oder Strg+Z.';
const NS = 'http://www.w3.org/2000/svg';

export class Schichteditor {
  /** Das Teil, dessen Schichten bearbeitet werden */
  e: Netzeintrag | null = null;
  /** Gezeigte Schicht (1 = unterste) */
  nr = 1;
  /** Radius, in dem der Umriss beim Ziehen mitgeht (mm); 0 = nur ein Punkt */
  weich = 2;
  /** Überhang-Grenze: höchstens 45° über die Schicht darunter hinaus */
  grenze = true;
  /** Aufsicht gezeigt (sonst das Modell in 3D) */
  sichtbar = true;
  /** Geänderte Umrisse je Schicht */
  readonly neu = new Map<number, Umriss[]>();
  private orig = new Map<number, Umriss[]>();
  private ladend = new Map<number, Promise<void>>();
  private svg: SVGSVGElement | null = null;
  private g: SVGGElement | null = null;
  /** Ausschnitt in mm: x, y (unten links), Breite, Höhe */
  private sicht = { x: 0, y: 0, w: 100, h: 100 };
  private zug: { start: P; vorher: Umriss[]; gewichte: Float64Array[]; alt: Umriss[] | undefined; bewegt: boolean; geklemmt: boolean } | null = null;
  /** Für Strg+Z: Schicht und ihr Stand vorher (undefined = wie im Modell) */
  private schritte: { nr: number; vorher: Umriss[] | undefined }[] = [];
  private schieben: { x: number; y: number; sx: number; sy: number } | null = null;
  private maus: P | null = null;
  private bildAngefordert = false;
  /** Warnung zur gezeigten Schicht (Umriss kreuzt sich) */
  warnung: string | null = null;

  private readonly ansicht: Ansicht;
  private readonly dienste: SchichtDienste;

  constructor(ansicht: Ansicht, dienste: SchichtDienste) {
    this.ansicht = ansicht;
    this.dienste = dienste;
  }

  get aktiv(): boolean {
    return !!this.e;
  }

  // ------------------------------------------------------------ Start, Ende, Schichten

  /** Teil und Schicht wählen; ein anderes Teil verwirft die Änderungen am alten */
  async starten(e: Netzeintrag, nr: number) {
    if (this.e && this.e.tb.nr !== e.tb.nr) this.schliessen();
    const neu = !this.e;
    this.e = e;
    this.sichtbar = true;
    this.aufbauen();
    if (neu) this.einpassen();
    await this.gehe(nr);
  }

  /** Alles weg (Änderungen verworfen) */
  schliessen() {
    this.e = null;
    this.neu.clear();
    this.orig.clear();
    this.ladend.clear();
    this.zug = null;
    this.schieben = null;
    this.warnung = null;
    this.schritte = [];
    this.svg?.remove();
    this.svg = null;
    this.g = null;
    this.dienste.geaendert();
  }

  /** Aufsicht ein- oder ausblenden (das Modell in 3D ansehen) */
  umschalten(an = !this.sichtbar) {
    this.sichtbar = an;
    this.anzeigen(this.offen);
    this.dienste.geaendert();
  }

  /** Werkzeug offen? Sonst ist die Aufsicht nur versteckt, die Änderungen bleiben gemerkt. */
  private offen = true;
  anzeigen(offen: boolean) {
    this.offen = offen;
    if (this.svg) this.svg.style.display = offen && this.sichtbar ? '' : 'none';
    if (offen && this.sichtbar) this.zeichnen();
  }

  async gehe(nr: number) {
    if (!this.e) return;
    this.nr = Math.min(Math.max(1, Math.round(nr)), this.dienste.schichtZahl());
    const u = this.neu.get(this.nr);
    this.warnung = u && kreuztSich(u) ? KREUZT : null;
    this.dienste.geaendert();
    this.zeichnen();
    await this.laden([this.nr - 1, this.nr, this.nr + 1]);
    if (this.e) this.zeichnen();
    this.dienste.geaendert();
  }

  /** Umrisse der Schicht (geändert oder wie im Modell), undefined = noch nicht geladen */
  umriss(nr: number): Umriss[] | undefined {
    if (nr < 1 || nr > this.dienste.schichtZahl()) return [];
    return this.neu.get(nr) ?? this.orig.get(nr);
  }

  get geladen(): boolean {
    return this.umriss(this.nr) !== undefined;
  }

  private async laden(nrs: number[]) {
    const e = this.e;
    if (!e) return;
    const fehlt = nrs.filter((n) => n >= 1 && n <= this.dienste.schichtZahl() && !this.orig.has(n) && !this.ladend.has(n));
    if (fehlt.length) {
      const auftrag = (async () => {
        try {
          const hoehen = fehlt.map((n) => {
            const [a, b] = this.dienste.schichtGrenzen(n);
            return (a + b) / 2;
          });
          const r = await this.dienste.umrisse(e.tb.nr, hoehen);
          if (this.e !== e) return;
          fehlt.forEach((n, i) => this.orig.set(n, (r[i] ?? []).map(vereinfachen)));
        } catch (err) {
          this.dienste.melden(String(err instanceof Error ? err.message : err));
        } finally {
          fehlt.forEach((n) => this.ladend.delete(n));
        }
      })();
      fehlt.forEach((n) => this.ladend.set(n, auftrag));
    }
    await Promise.all(nrs.map((n) => this.ladend.get(n)).filter(Boolean));
  }

  // ------------------------------------------------------------ Befehle

  /** Diese Schicht wie Schicht `von` */
  async wieSchicht(von: number) {
    await this.laden([von]);
    const u = this.umriss(von);
    if (!u) return;
    this.setzen(kopie(u));
  }

  /** Automatik: Mitte aus der Schicht darunter und darüber */
  async mitte() {
    await this.laden([this.nr - 1, this.nr + 1]);
    const a = this.umriss(this.nr - 1) ?? [];
    const b = this.umriss(this.nr + 1) ?? [];
    if (!a.length && !b.length) {
      this.dienste.melden('Darunter und darüber ist nichts, woraus sich die Schicht bilden ließe.');
      return;
    }
    this.setzen(!a.length ? kopie(b) : !b.length ? kopie(a) : mitteAus(a, b));
  }

  /**
   * Eine Hälfte (von oben gesehen) auf die andere spiegeln. Die Achse geht durch die Mitte der
   * Schichten darunter und darüber (die kaputte Schicht selbst ist dafür kein guter Maßstab).
   */
  async spiegeln(behalte: 'links' | 'rechts') {
    await this.laden([this.nr - 1, this.nr + 1]);
    const u = this.umriss(this.nr);
    if (!u || !this.e) return;
    const mitteX = (v: Umriss[]) => {
      let lo = Infinity;
      let hi = -Infinity;
      for (const r of v) for (const p of r.punkte) (lo = Math.min(lo, p[0])), (hi = Math.max(hi, p[0]));
      return (lo + hi) / 2;
    };
    const nachbarn = [this.umriss(this.nr - 1), this.umriss(this.nr + 1)].filter((v): v is Umriss[] => !!v && v.length > 0);
    const cx = nachbarn.length ? nachbarn.reduce((a, v) => a + mitteX(v), 0) / nachbarn.length : mitteX(u);
    const r = spiegelnAn(u, cx, behalte);
    if (!r.length) {
      this.dienste.melden(`Auf der ${behalte === 'links' ? 'linken' : 'rechten'} Seite ist in dieser Schicht nichts zum Spiegeln.`);
      return;
    }
    this.setzen(r);
  }

  /** Diese Schicht wieder wie im Modell */
  zuruecksetzen() {
    if (!this.neu.has(this.nr)) return;
    this.schritte.push({ nr: this.nr, vorher: this.neu.get(this.nr) });
    this.neu.delete(this.nr);
    this.warnung = null;
    this.zeichnen();
    this.dienste.geaendert();
  }

  /** Letzte Änderung zurücknehmen (Strg+Z); false = es gab keine */
  rueckgaengig(): boolean {
    const s = this.schritte.pop();
    if (!s) return false;
    if (s.vorher) this.neu.set(s.nr, s.vorher);
    else this.neu.delete(s.nr);
    if (s.nr !== this.nr) void this.gehe(s.nr);
    else {
      this.warnung = s.vorher && kreuztSich(s.vorher) ? KREUZT : null;
      this.zeichnen();
      this.dienste.geaendert();
    }
    return true;
  }

  /** Schichten, deren Umriss sich kreuzt (lassen sich so nicht bauen) */
  get kaputt(): number[] {
    return [...this.neu.entries()].filter(([, u]) => kreuztSich(u)).map(([nr]) => nr).sort((a, b) => a - b);
  }

  /** Neuer Umriss der gezeigten Schicht; `vorher` = Stand für Strg+Z (Vorgabe: der jetzige) */
  private setzen(u: Umriss[], vorher: { u: Umriss[] | undefined } = { u: this.neu.get(this.nr) }) {
    this.schritte.push({ nr: this.nr, vorher: vorher.u });
    if (this.schritte.length > 200) this.schritte.shift();
    this.neu.set(this.nr, u);
    this.warnung = kreuztSich(u) ? KREUZT : null;
    this.zeichnen();
    this.dienste.geaendert();
  }

  /** Aufträge für den Rechenkern */
  schichtenFuerKern(): NeueSchicht[] {
    return [...this.neu.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([nr, umrisse]) => {
        const [unten, oben] = this.dienste.schichtGrenzen(nr);
        return { unten, oben, umrisse };
      });
  }

  // ------------------------------------------------------------ Aufsicht (SVG)

  private aufbauen() {
    this.offen = true;
    if (this.svg) {
      this.svg.style.display = this.sichtbar ? '' : 'none';
      return;
    }
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'schicht-editor');
    const g = document.createElementNS(NS, 'g');
    svg.appendChild(g);
    this.ansicht.behaelter.appendChild(svg);
    this.svg = svg;
    this.g = g;
    svg.addEventListener('pointerdown', (ev) => this.runter(ev));
    svg.addEventListener('pointermove', (ev) => this.bewegen(ev));
    svg.addEventListener('pointerup', (ev) => this.hoch(ev));
    svg.addEventListener('pointerleave', () => {
      this.maus = null;
      this.bildAnfordern();
    });
    svg.addEventListener('contextmenu', (ev) => ev.preventDefault());
    svg.addEventListener('wheel', (ev) => this.rad(ev), { passive: false });
    new ResizeObserver(() => this.zeichnen()).observe(svg);
  }

  /** Ausschnitt auf das ganze Teil */
  einpassen() {
    if (!this.e) return;
    const b = this.ansicht.teilBox(this.e);
    const rand = Math.max(b.max.x - b.min.x, b.max.y - b.min.y) * 0.12 + 2;
    this.sicht = { x: b.min.x - rand, y: b.min.y - rand, w: b.max.x - b.min.x + 2 * rand, h: b.max.y - b.min.y + 2 * rand };
    this.zeichnen();
  }

  zoomen(faktor: number) {
    const s = this.sicht;
    const cx = s.x + s.w / 2;
    const cy = s.y + s.h / 2;
    s.w *= faktor;
    s.h *= faktor;
    s.x = cx - s.w / 2;
    s.y = cy - s.h / 2;
    this.zeichnen();
  }

  /** mm je Bildschirmpunkt */
  private massstab(): number {
    const svg = this.svg;
    if (!svg || !svg.clientWidth || !svg.clientHeight) return 0.1;
    return Math.max(this.sicht.w / svg.clientWidth, this.sicht.h / svg.clientHeight);
  }

  /** Bildschirm (clientX/Y) → mm */
  private inMm(x: number, y: number): P {
    const svg = this.svg!;
    const r = svg.getBoundingClientRect();
    const m = this.massstab();
    const s = this.sicht;
    const cx = s.x + s.w / 2;
    const cy = s.y + s.h / 2;
    return [cx + (x - r.left - r.width / 2) * m, cy - (y - r.top - r.height / 2) * m];
  }

  private bildAnfordern() {
    if (this.bildAngefordert) return;
    this.bildAngefordert = true;
    requestAnimationFrame(() => {
      this.bildAngefordert = false;
      this.zeichnen();
    });
  }

  zeichnen() {
    const svg = this.svg;
    const g = this.g;
    if (!svg || !g || !this.e) return;
    const m = this.massstab();
    const s = this.sicht;
    const cx = s.x + s.w / 2;
    const cy = s.y + s.h / 2;
    const bw = svg.clientWidth * m;
    const bh = svg.clientHeight * m;
    svg.setAttribute('viewBox', `${cx - bw / 2} ${-cy - bh / 2} ${bw} ${bh}`);
    g.setAttribute('transform', 'scale(1,-1)');
    const teile: string[] = [];
    const pfad = (u: Umriss[]) => u.map((r) => `M${r.punkte.map((p) => `${p[0]},${p[1]}`).join('L')}Z`).join('');
    const unten = this.umriss(this.nr - 1);
    const jetzt = this.umriss(this.nr);
    const oben = this.umriss(this.nr + 1);
    const [z0, z1] = this.dienste.schichtGrenzen(this.nr);
    const d = z1 - z0; // 45°: eine Schichthöhe zur Seite
    // Raster alle 5 mm
    const raster: string[] = [];
    const x0 = Math.floor((cx - bw / 2) / 5) * 5;
    const y0 = Math.floor((cy - bh / 2) / 5) * 5;
    for (let x = x0; x <= cx + bw / 2; x += 5) raster.push(`M${x},${cy - bh / 2}V${cy + bh / 2}`);
    for (let y = y0; y <= cy + bh / 2; y += 5) raster.push(`M${cx - bw / 2},${y}H${cx + bw / 2}`);
    teile.push(`<path d="${raster.join('')}" class="se-raster" />`);
    if (unten && unten.length) {
      if (this.grenze) teile.push(`<path d="${pfad(unten)}" class="se-rahmen" stroke-width="${2 * d}" />`);
      teile.push(`<path d="${pfad(unten)}" class="se-unten" />`);
    }
    if (jetzt) {
      const farbe = this.dienste.farbe(hauptfarbe(jetzt));
      teile.push(`<path d="${pfad(jetzt)}" class="se-jetzt${this.neu.has(this.nr) ? ' geaendert' : ''}" style="fill:${farbe}" />`);
      // Farbige Kanten (nur wo die Farbe wechselt, sieht man es)
      for (const r of jetzt) {
        const n = r.punkte.length;
        let i = 0;
        while (i < n) {
          const f = r.farben[i];
          const zug: P[] = [r.punkte[i]];
          let j = i;
          while (j < n && r.farben[j] === f) {
            zug.push(r.punkte[(j + 1) % n]);
            j++;
          }
          teile.push(`<path d="M${zug.map((p) => `${p[0]},${p[1]}`).join('L')}" class="se-kante" style="stroke:${this.dienste.farbe(f)}" />`);
          i = j;
        }
      }
    }
    if (oben && oben.length) teile.push(`<path d="${pfad(oben)}" class="se-oben" />`);
    // Einflussbereich an der Maus
    const nah = this.maus && jetzt && !this.schieben ? naechster(jetzt, this.maus) : null;
    if (this.zug && this.maus) {
      teile.push(`<circle cx="${this.maus[0]}" cy="${this.maus[1]}" r="${Math.max(this.weich, 4 * m)}" class="se-weich zieht" />`);
    } else if (nah && nah.abstand < 14 * m) {
      teile.push(`<circle cx="${nah.p[0]}" cy="${nah.p[1]}" r="${Math.max(this.weich, 4 * m)}" class="se-weich" />`);
      teile.push(`<circle cx="${nah.p[0]}" cy="${nah.p[1]}" r="${4 * m}" class="se-griff" />`);
    }
    g.innerHTML = teile.join('');
    svg.style.cursor = this.zug ? 'grabbing' : this.schieben ? 'move' : nah && nah.abstand < 14 * m ? 'grab' : 'default';
    // Beschriftung in Bildschirm-Koordinaten
    let text = svg.querySelector<SVGTextElement>('text.se-text');
    if (!text) {
      text = document.createElementNS(NS, 'text');
      text.setAttribute('class', 'se-text');
      svg.appendChild(text);
    }
    text.setAttribute('x', String(cx - bw / 2 + 12 * m));
    text.setAttribute('y', String(-cy - bh / 2 + 22 * m));
    text.setAttribute('font-size', String(14 * m));
    text.textContent = jetzt
      ? `Schicht ${this.nr} · ${z0.toFixed(2).replace('.', ',')}–${z1.toFixed(2).replace('.', ',')} mm · von oben`
      : `Schicht ${this.nr} wird gelesen …`;
  }

  // ------------------------------------------------------------ Maus

  private runter(ev: PointerEvent) {
    ev.preventDefault();
    const p = this.inMm(ev.clientX, ev.clientY);
    if (ev.button !== 0) {
      // Rechts oder mittlere Taste: Ausschnitt verschieben
      this.schieben = { x: ev.clientX, y: ev.clientY, sx: this.sicht.x, sy: this.sicht.y };
      fangen(this.svg, ev.pointerId);
      return;
    }
    const u = this.umriss(this.nr);
    if (!u) return;
    const nah = naechster(u, p);
    const m = this.massstab();
    if (!nah || nah.abstand > 14 * m) {
      // Daneben: Ausschnitt verschieben
      this.schieben = { x: ev.clientX, y: ev.clientY, sx: this.sicht.x, sy: this.sicht.y };
      fangen(this.svg, ev.pointerId);
      return;
    }
    const vorher = kopie(u);
    // Weich = 0: genau dort einen Punkt einsetzen und nur ihn ziehen
    if (this.weich <= 0 && nah.t > 0.001 && nah.t < 0.999) {
      const r = vorher[nah.ring];
      r.punkte.splice(nah.kante + 1, 0, nah.p);
      r.farben.splice(nah.kante + 1, 0, r.farben[nah.kante]);
    }
    const start: P = this.weich <= 0 && (nah.t <= 0.001 || nah.t >= 0.999) ? vorher[nah.ring].punkte[nah.t >= 0.999 ? (nah.kante + 1) % vorher[nah.ring].punkte.length : nah.kante] : nah.p;
    const gewichte = vorher.map((r) => {
      const w = new Float64Array(r.punkte.length);
      r.punkte.forEach((q, i) => {
        const dd = Math.hypot(q[0] - start[0], q[1] - start[1]);
        if (this.weich <= 0) w[i] = dd < 1e-9 ? 1 : 0;
        else if (dd < this.weich) w[i] = (1 - (dd / this.weich) ** 2) ** 2;
      });
      return w;
    });
    this.zug = { start, vorher, gewichte, alt: this.neu.get(this.nr), bewegt: false, geklemmt: false };
    this.maus = p;
    fangen(this.svg, ev.pointerId);
  }

  private bewegen(ev: PointerEvent) {
    const p = this.inMm(ev.clientX, ev.clientY);
    this.maus = p;
    const s = this.schieben;
    if (s) {
      const m = this.massstab();
      this.sicht.x = s.sx - (ev.clientX - s.x) * m;
      this.sicht.y = s.sy + (ev.clientY - s.y) * m;
      this.bildAnfordern();
      return;
    }
    const z = this.zug;
    if (z) {
      const dx = p[0] - z.start[0];
      const dy = p[1] - z.start[1];
      const unten = this.grenze ? (this.umriss(this.nr - 1) ?? []) : [];
      const [z0, z1] = this.dienste.schichtGrenzen(this.nr);
      const d = z1 - z0;
      const neu = z.vorher.map((r, k) => ({
        punkte: r.punkte.map((q, i): P => {
          const w = z.gewichte[k][i];
          if (!w) return q;
          const x: P = [q[0] + dx * w, q[1] + dy * w];
          if (!unten.length || this.nr <= 1) return x;
          const kl = klemmen(x, unten, d);
          if (Math.hypot(kl[0] - x[0], kl[1] - x[1]) > 0.3) z.geklemmt = true;
          return kl;
        }),
        farben: r.farben.slice(),
      }));
      this.neu.set(this.nr, neu);
      z.bewegt = true;
    }
    this.bildAnfordern();
  }

  private hoch(ev: PointerEvent) {
    loslassen(this.svg, ev.pointerId);
    if (this.schieben) {
      this.schieben = null;
      return;
    }
    const z = this.zug;
    if (z) {
      this.zug = null;
      const u = this.neu.get(this.nr);
      if (u && z.bewegt) this.setzen(u, { u: z.alt });
      else this.bildAnfordern();
      if (z.geklemmt)
        this.dienste.melden('Weiter geht es nicht: Der Rand stünde mehr als 45° über die Schicht darunter hinaus und würde in die Luft gedruckt. Ohne Haken bei „Überhang-Grenze“ geht es trotzdem.');
    }
  }

  private rad(ev: WheelEvent) {
    ev.preventDefault();
    if (ev.ctrlKey) {
      // Strg+Rad: Weich-Radius
      this.weich = Math.round(Math.min(20, Math.max(0, this.weich * (ev.deltaY > 0 ? 0.85 : 1.18) + (ev.deltaY > 0 ? -0.05 : 0.05))) * 10) / 10;
      this.dienste.geaendert();
      this.bildAnfordern();
      return;
    }
    const f = ev.deltaY > 0 ? 1.15 : 1 / 1.15;
    const p = this.inMm(ev.clientX, ev.clientY);
    const s = this.sicht;
    s.x = p[0] - (p[0] - s.x) * f;
    s.y = p[1] - (p[1] - s.y) * f;
    s.w *= f;
    s.h *= f;
    this.bildAnfordern();
  }
}

// ------------------------------------------------------------------ Hilfen (2D)

function fangen(el: Element | null, id: number) {
  try {
    el?.setPointerCapture?.(id);
  } catch {
    /* Zeiger schon weg: dann eben ohne */
  }
}
function loslassen(el: Element | null, id: number) {
  try {
    el?.releasePointerCapture?.(id);
  } catch {
    /* nicht gefangen */
  }
}

function kopie(u: Umriss[]): Umriss[] {
  return u.map((r) => ({ punkte: r.punkte.map((p): P => [p[0], p[1]]), farben: r.farben.slice() }));
}

/** Die Farbe mit der längsten Kante */
export function hauptfarbe(u: Umriss[]): number {
  const je = new Map<number, number>();
  for (const r of u) {
    const n = r.punkte.length;
    for (let i = 0; i < n; i++) {
      const a = r.punkte[i];
      const b = r.punkte[(i + 1) % n];
      je.set(r.farben[i], (je.get(r.farben[i]) ?? 0) + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
  }
  let best = 1;
  let bestL = -1;
  for (const [f, l] of je) {
    if (l > bestL) {
      bestL = l;
      best = f;
    }
  }
  return best;
}

/** Douglas-Peucker für einen geschlossenen Umriss (Farbwechsel bleiben als Punkte erhalten) */
export function vereinfachen(r: Umriss, genau = GENAU): Umriss {
  const n = r.punkte.length;
  if (n <= 8) return { punkte: r.punkte.map((p): P => [p[0], p[1]]), farben: r.farben.slice() };
  const behalten = new Uint8Array(n);
  // Farbwechsel festhalten
  for (let i = 0; i < n; i++) if (r.farben[i] !== r.farben[(i + n - 1) % n]) behalten[i] = 1;
  behalten[0] = 1;
  let weit = 0;
  let weitD = -1;
  for (let i = 1; i < n; i++) {
    const d = Math.hypot(r.punkte[i][0] - r.punkte[0][0], r.punkte[i][1] - r.punkte[0][1]);
    if (d > weitD) {
      weitD = d;
      weit = i;
    }
  }
  behalten[weit] = 1;
  const fest = [...behalten.keys()].filter((i) => behalten[i]);
  const stapel: [number, number][] = [];
  for (let k = 0; k < fest.length; k++) stapel.push([fest[k], k + 1 < fest.length ? fest[k + 1] : fest[0] + n]);
  while (stapel.length) {
    const [a, b] = stapel.pop()!;
    if (b - a < 2) continue;
    const pa = r.punkte[a % n];
    const pb = r.punkte[b % n];
    let best = -1;
    let bestD = genau;
    for (let i = a + 1; i < b; i++) {
      const d = streckenAbstand(r.punkte[i % n], pa, pb);
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      behalten[best % n] = 1;
      stapel.push([a, best], [best, b]);
    }
  }
  const punkte: P[] = [];
  const farben: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!behalten[i]) continue;
    punkte.push([r.punkte[i][0], r.punkte[i][1]]);
    farben.push(r.farben[i]);
  }
  return { punkte, farben };
}

function streckenAbstand(p: P, a: P, b: P): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
}

/** Nächste Stelle am Umriss */
function naechster(u: Umriss[], p: P): { ring: number; kante: number; t: number; p: P; abstand: number } | null {
  let best: { ring: number; kante: number; t: number; p: P; abstand: number } | null = null;
  u.forEach((r, k) => {
    const n = r.punkte.length;
    for (let i = 0; i < n; i++) {
      const a = r.punkte[i];
      const b = r.punkte[(i + 1) % n];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
      const q: P = [a[0] + t * dx, a[1] + t * dy];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (!best || d < best.abstand) best = { ring: k, kante: i, t, p: q, abstand: d };
    }
  });
  return best;
}

function drin(u: Umriss[], p: P): boolean {
  let x = false;
  for (const r of u) {
    const q = r.punkte;
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
      if (q[i][1] > p[1] !== q[j][1] > p[1] && p[0] < ((q[j][0] - q[i][0]) * (p[1] - q[i][1])) / (q[j][1] - q[i][1]) + q[i][0]) x = !x;
    }
  }
  return x;
}

/** Überhang-Grenze: höchstens `d` über die Fläche `unten` hinaus */
export function klemmen(p: P, unten: Umriss[], d: number): P {
  if (drin(unten, p)) return p;
  const nah = naechster(unten, p);
  if (!nah || nah.abstand <= d) return p;
  const f = d / nah.abstand;
  return [nah.p[0] + (p[0] - nah.p[0]) * f, nah.p[1] + (p[1] - nah.p[1]) * f];
}

function flaeche(q: P[]): number {
  let s = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i];
    const b = q[(i + 1) % q.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

function schwerpunkt(q: P[]): P {
  let x = 0;
  let y = 0;
  for (const p of q) {
    x += p[0];
    y += p[1];
  }
  return [x / q.length, y / q.length];
}

/** Gleichmäßig verteilte Punkte entlang des Umrisses, mit der Farbe ihrer Kante */
function neuVerteilen(r: Umriss, n: number): { punkte: P[]; farben: number[] } {
  const q = r.punkte;
  const m = q.length;
  const laengen: number[] = [];
  let summe = 0;
  for (let i = 0; i < m; i++) {
    const l = Math.hypot(q[(i + 1) % m][0] - q[i][0], q[(i + 1) % m][1] - q[i][1]);
    laengen.push(l);
    summe += l;
  }
  const punkte: P[] = [];
  const farben: number[] = [];
  let kante = 0;
  let vorher = 0;
  for (let k = 0; k < n; k++) {
    const s = (k / n) * summe;
    while (kante < m - 1 && vorher + laengen[kante] < s) {
      vorher += laengen[kante];
      kante++;
    }
    const t = laengen[kante] > 0 ? (s - vorher) / laengen[kante] : 0;
    const a = q[kante];
    const b = q[(kante + 1) % m];
    punkte.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    farben.push(r.farben[kante]);
  }
  return { punkte, farben };
}

/** Automatik: Mitte zwischen zwei Schichten (Umrisse nach Lage zugeordnet) */
export function mitteAus(a: Umriss[], b: Umriss[]): Umriss[] {
  const frei = new Set(b.map((_, i) => i));
  const ergebnis: Umriss[] = [];
  for (const ra of a) {
    const sa = schwerpunkt(ra.punkte);
    const aussen = flaeche(ra.punkte) > 0;
    let best = -1;
    let bestD = Infinity;
    for (const j of frei) {
      if (flaeche(b[j].punkte) > 0 !== aussen) continue;
      const sb = schwerpunkt(b[j].punkte);
      const d = Math.hypot(sa[0] - sb[0], sa[1] - sb[1]);
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    if (best < 0) {
      ergebnis.push(kopie([ra])[0]);
      continue;
    }
    frei.delete(best);
    const n = Math.min(400, Math.max(64, ra.punkte.length, b[best].punkte.length));
    const pa = neuVerteilen(ra, n);
    const pb = neuVerteilen(b[best], n);
    // Passenden Anfang suchen
    let versatz = 0;
    let bestS = Infinity;
    for (let s = 0; s < n; s++) {
      let summe = 0;
      for (let i = 0; i < n; i += 4) {
        const p = pa.punkte[i];
        const q = pb.punkte[(i + s) % n];
        summe += (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
        if (summe >= bestS) break;
      }
      if (summe < bestS) {
        bestS = summe;
        versatz = s;
      }
    }
    ergebnis.push(
      vereinfachen({
        punkte: pa.punkte.map((p, i): P => {
          const q = pb.punkte[(i + versatz) % n];
          return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        }),
        farben: pa.farben,
      }),
    );
  }
  return ergebnis;
}

/**
 * Eine Hälfte auf die andere spiegeln (Achse x = cx, von oben gesehen). Die behaltene Hälfte
 * wird abgeschnitten, gespiegelt und mit sich vereint; Kanten auf der Achse fallen weg.
 */
export function spiegelnAn(u: Umriss[], cx: number, behalte: 'links' | 'rechts'): Umriss[] {
  const s = behalte === 'links' ? -1 : 1;
  const innen = (p: P) => s * (p[0] - cx) >= -1e-9;
  // Kanten: von, nach, Farbe, auf der Achse
  type K = { a: P; b: P; f: number; achse: boolean };
  const kanten: K[] = [];
  for (const r of u) {
    const q = r.punkte;
    const n = q.length;
    const aus: { p: P; f: number; achse: boolean }[] = [];
    for (let i = 0; i < n; i++) {
      const S = q[(i + n - 1) % n];
      const E = q[i];
      const fSE = r.farben[(i + n - 1) % n];
      const fE = r.farben[i];
      const schnitt = (): P => {
        const t = (cx - S[0]) / (E[0] - S[0]);
        return [cx, S[1] + (E[1] - S[1]) * t];
      };
      if (innen(E)) {
        if (!innen(S)) aus.push({ p: schnitt(), f: fSE, achse: false });
        aus.push({ p: Math.abs(E[0] - cx) < 1e-9 ? [cx, E[1]] : E, f: fE, achse: false });
      } else if (innen(S)) {
        aus.push({ p: schnitt(), f: fSE, achse: true });
      }
    }
    if (aus.length < 3) continue;
    // Kanten, die ganz auf der Achse liegen, zählen als Achse
    const m = aus.length;
    for (let i = 0; i < m; i++) {
      const a = aus[i].p;
      const b = aus[(i + 1) % m].p;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-9) continue;
      const achse = aus[i].achse || (Math.abs(a[0] - cx) < 1e-9 && Math.abs(b[0] - cx) < 1e-9);
      kanten.push({ a, b, f: aus[i].f, achse });
    }
  }
  if (!kanten.some((k) => !k.achse)) return [];
  // Gespiegelte Kanten (Richtung umgedreht, damit innen links bleibt)
  const spiegel = (p: P): P => [2 * cx - p[0], p[1]];
  const alle: K[] = [...kanten, ...kanten.map((k) => ({ a: spiegel(k.b), b: spiegel(k.a), f: k.f, achse: k.achse }))].filter((k) => !k.achse);
  // Zu Schleifen verbinden
  const schl = (p: P) => `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)}`;
  const ab = new Map<string, number[]>();
  alle.forEach((k, i) => {
    const s0 = schl(k.a);
    const l = ab.get(s0);
    if (l) l.push(i);
    else ab.set(s0, [i]);
  });
  const benutzt = new Uint8Array(alle.length);
  const ringe: Umriss[] = [];
  for (let start = 0; start < alle.length; start++) {
    if (benutzt[start]) continue;
    const punkte: P[] = [];
    const farben: number[] = [];
    let i = start;
    let zu = false;
    for (let schutz = 0; schutz <= alle.length; schutz++) {
      benutzt[i] = 1;
      punkte.push(alle[i].a);
      farben.push(alle[i].f);
      const weiter = (ab.get(schl(alle[i].b)) ?? []).filter((j) => !benutzt[j] || j === start);
      if (weiter.includes(start)) {
        zu = true;
        break;
      }
      if (!weiter.length) break;
      i = weiter[0];
    }
    if (zu && punkte.length >= 3 && Math.abs(flaeche(punkte)) > 1e-6) ringe.push({ punkte, farben });
  }
  return ringe;
}

/** Kreuzt sich ein Umriss selbst oder einen anderen? */
export function kreuztSich(u: Umriss[]): boolean {
  const st: [P, P][] = [];
  for (const r of u) {
    const n = r.punkte.length;
    for (let i = 0; i < n; i++) st.push([r.punkte[i], r.punkte[(i + 1) % n]]);
  }
  const ccw = (a: P, b: P, c: P) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  // nach x sortiert, nur überlappende vergleichen
  const idx = st.map((_, i) => i).sort((i, j) => Math.min(st[i][0][0], st[i][1][0]) - Math.min(st[j][0][0], st[j][1][0]));
  for (let a = 0; a < idx.length; a++) {
    const [p, q] = st[idx[a]];
    const maxX = Math.max(p[0], q[0]);
    for (let b = a + 1; b < idx.length; b++) {
      const [r, s] = st[idx[b]];
      if (Math.min(r[0], s[0]) > maxX) break;
      // Nachbarn teilen einen Punkt
      if (p === r || p === s || q === r || q === s) continue;
      const g = (x: P, y: P) => Math.abs(x[0] - y[0]) < 1e-12 && Math.abs(x[1] - y[1]) < 1e-12;
      if (g(p, r) || g(p, s) || g(q, r) || g(q, s)) continue;
      const d1 = ccw(p, q, r);
      const d2 = ccw(p, q, s);
      const d3 = ccw(r, s, p);
      const d4 = ccw(r, s, q);
      if (d1 * d2 < 0 && d3 * d4 < 0) return true;
    }
  }
  return false;
}
