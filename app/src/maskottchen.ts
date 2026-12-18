// Maskottchen (0.9.13): Spoolpop, der Drucker mit den Glubschaugen, spricht die Vorführungen („Zeig's mir“)
// und den Rundgang. Die Düse ist sein Mund und geht mit der Lautstärke der Stimme auf und zu, die Augen
// schauen der Hand hinterher, ab und zu blinzelt er. Zeichnung wie marke/spoolpop-zeichen.svg, nur in
// bewegliche Teile zerlegt. Ohne Vorführung ist er nicht zu sehen.

/** Mitte der Augen und Maße (Einheiten der Zeichnung) */
const AUGEN = [33.935, 66.065];
const AUGE_Y = 21.585;
const WEISS = 13.158;
const PUPILLE = 6.579;
/** So weit (Einheiten) wandert eine Pupille höchstens, dann bleibt sie innerhalb des Augenweiß */
export const BLICK_WEIT = WEISS - PUPILLE - 1.2;
/** So weit (Einheiten) geht der Mund auf; mehr stößt an das gedruckte Teil */
const MUND_WEIT = 9;
/** Zeit (ms), nach der er wieder zum Betrachter schaut, wenn sich die Hand nicht mehr bewegt */
const HAND_RUHT = 1600;

/** Helle Karte dahinter mit Rand, auch in der Öffnung: Augenringe und Düse bleiben auf dunklem Grund zu sehen */
const UMRISS =
  '<path d="M0 120V48Q0 30 18 30H100L110 34.5V115.5L100 120Z"/>' +
  `${AUGEN.map((x) => `<circle cx="${x}" cy="${AUGE_Y}" r="15.3"/>`).join('')}`;

const SVG = `<svg viewBox="-7 -1 124 128" aria-hidden="true">
  <g class="mk-rand">${UMRISS}</g>
  <path d="M100 30 L110 34.5 L110 54.25 L100 52Z" fill="#E09A00" stroke="#E09A00" stroke-width="1.5" stroke-linejoin="round"/>
  <path d="M100 52 L110 54.25 L110 115.5 L100 120Z" fill="#2364D2" stroke="#2364D2" stroke-width="1.5" stroke-linejoin="round"/>
  <path d="M0 120 L0 48 Q0 30 18 30 L30 30 L30 120Z" fill="#FF5A5F"/>
  <rect x="70" y="30" width="30" height="90" fill="#3A86FF"/>
  <path d="M18 30 L100 30 L100 52 L18 52Z" fill="#FFBE0B"/>
  <path d="M0 48 Q0 30 18 30 L30 30 L30 52 L0 52Z" fill="#FFBE0B"/>
  <rect x="34" y="108" width="32" height="12" rx="3" fill="#1FC8A8"/>
  <rect x="38" y="97" width="24" height="10" rx="3" fill="#8338EC"/>
  <rect x="43" y="87" width="14" height="9" rx="3" fill="#FF5A5F"/>
  <circle data-teil="tropfen" cx="50" cy="76" r="3" fill="#FF5A5F"/>
  <rect data-teil="rachen" x="41.5" y="57" width="17" height="2" fill="#7F1D1D"/>
  <ellipse data-teil="zunge" cx="50" cy="60" rx="6" ry="0" fill="#FF8A8D"/>
  <path d="M40 59V55a3 3 0 0 1 3-3H57a3 3 0 0 1 3 3V59Z" fill="#1F2937"/>
  <path data-teil="kiefer" d="M40 58.5H60V61a3 3 0 0 1-3 3H55L50 70L45 64H43a3 3 0 0 1-3-3Z" fill="#1F2937"/>
  ${AUGEN.map(
    (x) => `<circle cx="${x}" cy="${AUGE_Y}" r="15.3" fill="#1F2937"/>
  <g data-teil="lid"><circle cx="${x}" cy="${AUGE_Y}" r="${WEISS}" fill="#fff"/>
    <g data-teil="pupille"><circle cx="${x}" cy="${AUGE_Y}" r="${PUPILLE}" fill="#1F2937"/><circle cx="${x - 2.3}" cy="${AUGE_Y - 2.5}" r="1.97" fill="#fff"/></g></g>`,
  ).join('')}
</svg>`;

/** Verschiebung der Pupillen (Einheiten), wenn das Ziel `dx`, `dy` Bildschirm-Pixel von den Augen weg ist */
export function blickRichtung(dx: number, dy: number): [number, number] {
  const l = Math.hypot(dx, dy);
  if (l < 1) return [0, 0];
  // Ganz nah dran schaut er nur ein wenig hin, ab 160 px voll
  const w = (BLICK_WEIT * Math.min(1, l / 160)) / l;
  return [dx * w, dy * w];
}

/** Wie weit der Mund aufgeht (0…1) bei dieser Lautstärke (Effektivwert 0…1): leises Rauschen zählt nicht */
export function mundAus(laut: number): number {
  return Math.min(1, Math.max(0, (laut - 0.012) / 0.2)) ** 0.7;
}

/** Mund im festen Takt (etwa 7 Hz), wenn sich die Lautstärke nicht messen lässt */
export function mundTakt(ms: number): number {
  const t = ms / 1000;
  return (0.5 - 0.5 * Math.cos(t * 7 * Math.PI * 2)) * (0.65 + 0.35 * Math.sin(t * 5.3));
}

type Messung = { knoten: AnalyserNode; quelle: MediaStreamAudioSourceNode; werte: Float32Array<ArrayBuffer>; gehoert: boolean };

/** Nur ein AudioContext fürs ganze Programm (Browser erlauben nicht beliebig viele) */
let tonwerk: AudioContext | null = null;

function tonwerkWecken(): AudioContext | null {
  try {
    tonwerk ??= new AudioContext();
    if (tonwerk.state === 'suspended') void tonwerk.resume().catch(() => {});
  } catch {
    /* ohne WebAudio spricht er im Takt */
  }
  return tonwerk;
}

const wenigBewegung = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Maskottchen {
  readonly el: HTMLDivElement;
  private teile: { tropfen: Element; rachen: Element; zunge: Element; kiefer: Element; lider: SVGGElement[]; pupillen: SVGGElement[] };
  private readonly handOrt: () => { x: number; y: number } | null;
  private bild = 0;
  /** Spricht er gerade, seit wann, und woran wird gemessen (null = im Takt) */
  private spricht: { seit: number; messung: Messung | null } | null = null;
  private mund = 0;
  private blick: [number, number] = [0, 0];
  private hand = { x: 0, y: 0, seit: -Infinity };
  private blinzeltUm = 0;
  private auftrittNr = 0;

  /** `handOrt`: wohin die Fingerspitze gerade zeigt (null = keine Hand zu sehen) */
  constructor(ziel: HTMLElement, handOrt: () => { x: number; y: number } | null = () => null) {
    this.handOrt = handOrt;
    this.el = document.createElement('div');
    this.el.className = 'maskottchen';
    this.el.hidden = true;
    this.el.innerHTML = SVG;
    ziel.appendChild(this.el);
    const teil = (name: string) => this.el.querySelector(`[data-teil="${name}"]`)!;
    const alle = (name: string) => [...this.el.querySelectorAll<SVGGElement>(`[data-teil="${name}"]`)];
    this.teile = { tropfen: teil('tropfen'), rachen: teil('rachen'), zunge: teil('zunge'), kiefer: teil('kiefer'), lider: alle('lid'), pupillen: alle('pupille') };
  }

  /** Hüpft von unten herein; fertig, wenn er steht */
  async auftritt(): Promise<void> {
    tonwerkWecken();
    this.auftrittNr++;
    this.el.hidden = false;
    this.mund = 0;
    this.blick = [0, 0];
    this.hand.seit = -Infinity;
    this.blinzeltUm = performance.now() + 1200;
    if (!this.bild) this.bild = requestAnimationFrame(this.malen);
    await this.bewegen('kommt', 650);
  }

  /** Winkt zum Abschied und verschwindet nach unten */
  async abgang(): Promise<void> {
    if (this.el.hidden) return;
    this.schweigen();
    const nr = ++this.auftrittNr;
    await this.bewegen('geht', 1250);
    if (nr === this.auftrittNr) this.weg();
  }

  /** Sofort weg (Stopp, Esc) */
  weg() {
    this.auftrittNr++;
    this.schweigen();
    this.el.hidden = true;
    this.el.classList.remove('kommt', 'geht');
    cancelAnimationFrame(this.bild);
    this.bild = 0;
  }

  private async bewegen(art: 'kommt' | 'geht', ms: number) {
    this.el.classList.remove('kommt', 'geht');
    if (wenigBewegung()) return;
    void this.el.offsetWidth;
    this.el.classList.add(art);
    await new Promise((r) => window.setTimeout(r, ms));
  }

  /** Mund bewegen, bis `schweigen` kommt: nach der Lautstärke von `ton`, ohne Ton im Takt */
  sprechen(ton: HTMLAudioElement | null) {
    this.schweigen();
    this.spricht = { seit: performance.now(), messung: ton && this.messen(ton) };
  }

  schweigen() {
    this.spricht?.messung?.quelle.disconnect();
    this.spricht = null;
  }

  /**
   * Hört an einer Kopie des Tons mit (captureStream). Der Ton selbst läuft unverändert weiter: Über
   * createMediaElementSource wäre er stumm, sobald der AudioContext nicht läuft.
   */
  private messen(ton: HTMLAudioElement): Messung | null {
    const ac = tonwerkWecken();
    const kopie = (ton as HTMLAudioElement & { captureStream?: () => MediaStream }).captureStream;
    if (ac?.state !== 'running' || !kopie) return null;
    try {
      const quelle = ac.createMediaStreamSource(kopie.call(ton));
      const knoten = ac.createAnalyser();
      knoten.fftSize = 1024;
      quelle.connect(knoten);
      return { knoten, quelle, werte: new Float32Array(knoten.fftSize), gehoert: false };
    } catch {
      return null;
    }
  }

  private mundZiel(jetzt: number): number {
    const s = this.spricht;
    if (!s) return 0;
    const m = s.messung;
    if (!m) return mundTakt(jetzt - s.seit);
    m.knoten.getFloatTimeDomainData(m.werte);
    let summe = 0;
    for (const w of m.werte) summe += w * w;
    if (summe > 0) m.gehoert = true;
    // Kommt gar nichts an, geht das Mithören hier nicht: dann im Takt
    if (!m.gehoert) return jetzt - s.seit > 700 ? mundTakt(jetzt - s.seit) : 0;
    return mundAus(Math.sqrt(summe / m.werte.length));
  }

  private blickZiel(jetzt: number): [number, number] {
    const h = this.handOrt();
    if (!h) return [0, 0];
    if (Math.hypot(h.x - this.hand.x, h.y - this.hand.y) > 1) this.hand = { x: h.x, y: h.y, seit: jetzt };
    if (jetzt - this.hand.seit > HAND_RUHT) return [0, 0];
    const r = this.el.getBoundingClientRect();
    return blickRichtung(h.x - (r.left + r.width * 0.46), h.y - (r.top + r.height * 0.18));
  }

  private malen = (jetzt: number) => {
    this.bild = requestAnimationFrame(this.malen);
    const { tropfen, rachen, zunge, kiefer, lider, pupillen } = this.teile;

    const ziel = this.mundZiel(jetzt);
    // schnell auf, etwas langsamer zu: sonst flattert der Mund
    this.mund += (ziel - this.mund) * (ziel > this.mund ? 0.55 : 0.3);
    const auf = this.mund < 0.02 ? 0 : this.mund * MUND_WEIT;
    kiefer.setAttribute('transform', `translate(0 ${auf.toFixed(2)})`);
    rachen.setAttribute('height', (auf + 2).toFixed(2));
    zunge.setAttribute('cy', (58.5 + auf).toFixed(2));
    zunge.setAttribute('ry', (auf * 0.32).toFixed(2));
    // Der Filament-Tropfen hüpft unter der Düse mit
    tropfen.setAttribute('cy', (76 + auf * 0.85).toFixed(2));

    const [bx, by] = this.blickZiel(jetzt);
    this.blick = [this.blick[0] + (bx - this.blick[0]) * 0.18, this.blick[1] + (by - this.blick[1]) * 0.18];
    for (const p of pupillen) p.setAttribute('transform', `translate(${this.blick[0].toFixed(2)} ${this.blick[1].toFixed(2)})`);

    // Blinzeln: 160 ms zu und wieder auf, das nächste Mal in 3 bis 6 s
    let offen = 1;
    if (jetzt >= this.blinzeltUm) {
      const t = (jetzt - this.blinzeltUm) / 160;
      if (t >= 1) this.blinzeltUm = jetzt + 3000 + Math.random() * 3000;
      else offen = Math.max(0.08, Math.abs(1 - 2 * t));
    }
    for (const l of lider) l.setAttribute('transform', offen === 1 ? '' : `translate(0 ${(AUGE_Y * (1 - offen)).toFixed(2)}) scale(1 ${offen.toFixed(3)})`);
  };
}
