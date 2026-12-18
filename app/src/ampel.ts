/**
 * Prüf-Ampel vor dem Drucken: sechs Punkte mit grünem, gelbem oder rotem Licht und je einem Knopf,
 * der das Problem behebt. Hier wird nur gemessen und bewertet, ohne Fenster.
 */
import type { Mangel, Pruefergebnis } from './pruefung.ts';

export type Licht = 'gruen' | 'gelb' | 'rot';
export type Punktart = 'platte' | 'luft' | 'loecher' | 'waende' | 'ueberhang' | 'farben';

export interface Punkt {
  art: Punktart;
  licht: Licht;
  titel: string;
  text: string;
  /** Knopf: was er tut (siehe main.ts) und wie er heißt */
  tun: { wert: string; text: string } | null;
}

export interface Messteil {
  objekt: number;
  platte: number;
  positionen: Float32Array;
  indizes: Uint32Array;
}

export interface Plattenmass {
  objekt: number;
  platte: number;
  min: [number, number, number];
  max: [number, number, number];
}

export interface Messung {
  objekte: Plattenmass[];
  /** Fläche, die steiler als 45° über Luft hängt (mm²) */
  ueberhang: number;
  /** mm³ */
  volumen: number;
}

/** Alle Objekte ausmessen. `versatz`: wo die Platte liegt, die Maße gelten dann ab ihrer Ecke. */
export function messen(teile: readonly Messteil[], versatz: readonly (readonly [number, number])[], h0: number): Messung {
  const objekte = new Map<string, Plattenmass>();
  const aus: Messung = { objekte: [], ueberhang: 0, volumen: 0 };
  // Was in den ersten anderthalb Schichten liegt, trägt die Platte
  const grenze = h0 * 1.5;
  for (const t of teile) {
    const [vx, vy] = versatz[t.platte] ?? [0, 0];
    const schluessel = `${t.platte}/${t.objekt}`;
    let o = objekte.get(schluessel);
    if (!o) objekte.set(schluessel, (o = { objekt: t.objekt, platte: t.platte, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
    const p = t.positionen;
    const idx = t.indizes;
    let sechsfach = 0;
    let haengt = 0;
    let haengtVerkehrt = 0;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const a = idx[i] * 3;
      const b = idx[i + 1] * 3;
      const c = idx[i + 2] * 3;
      for (const e of [a, b, c]) {
        const x = p[e] - vx;
        const y = p[e + 1] - vy;
        const z = p[e + 2];
        if (x < o.min[0]) o.min[0] = x;
        if (y < o.min[1]) o.min[1] = y;
        if (z < o.min[2]) o.min[2] = z;
        if (x > o.max[0]) o.max[0] = x;
        if (y > o.max[1]) o.max[1] = y;
        if (z > o.max[2]) o.max[2] = z;
      }
      // Alles von der ersten Ecke des Teils aus, sonst fehlen weit draußen die Nachkommastellen
      const ax = p[a] - p[0], ay = p[a + 1] - p[1], az = p[a + 2] - p[2];
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const wx = p[c] - p[a], wy = p[c + 1] - p[a + 1], wz = p[c + 2] - p[a + 2];
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      sechsfach += ax * nx + ay * ny + az * nz;
      if (Math.max(p[a + 2], p[b + 2], p[c + 2]) <= grenze) continue;
      const l = Math.hypot(nx, ny, nz);
      if (nz < -0.7071 * l) haengt += l / 2;
      else if (nz > 0.7071 * l) haengtVerkehrt += l / 2;
    }
    aus.volumen += Math.abs(sechsfach) / 6;
    // Umgestülpte Teile: dort zeigt alles nach innen
    aus.ueberhang += sechsfach < 0 ? haengtVerkehrt : haengt;
  }
  aus.objekte = [...objekte.values()].filter((o) => o.max[0] >= o.min[0]);
  return aus;
}

export interface AmpelLage {
  messung: Messung;
  bett: readonly [number, number];
  /** Bauhöhe des Druckers, null = nicht bekannt */
  hoehe: number | null;
  /** Wie der Drucker heißt */
  drucker: string;
  /** „datei“: Die Druckeinstellungen der Datei bringen sie schon mit */
  stuetzen: 'aus' | 'an' | 'datei';
  /** Geschätzte Farbwechsel, alle Platten zusammen */
  wechsel: number;
  /** Gramm je Farbwechsel [wenig, viel] */
  spuel: readonly [number, number];
  /** null = der Modell-Check hat nicht geklappt */
  check: Pruefergebnis | null;
}

/** Ab hier lohnen sich Stützen (mm²) */
export const UEBERHANG_VIEL = 200;
/** Darunter fällt Spülabfall nicht ins Gewicht (g) */
export const ABFALL_EGAL = 15;
/** So viel steht über den Rand, ohne dass es stört (mm) */
const RAND = 0.5;
/** g je mm³ PLA, und wie viel davon bei 15 % Füllung wirklich gedruckt wird */
const DICHTE = 0.00124;
const GEDRUCKT = 0.4;

const mm = (x: number) => `${x.toLocaleString('de-DE', { maximumFractionDigits: x < 10 ? 1 : 0 })} mm`;
const ganz = (x: number) => Math.round(x).toLocaleString('de-DE');

function plattePunkt(l: AmpelLage): Punkt {
  const p = (licht: Licht, text: string, tun: Punkt['tun'] = null): Punkt => ({ art: 'platte', licht, titel: 'Passt auf die Platte', text, tun });
  const groesse = (o: Plattenmass) => [0, 1, 2].map((k) => o.max[k] - o.min[k]);
  const zuGross = l.messung.objekte.find((o) => {
    const g = groesse(o);
    return g[0] > l.bett[0] + RAND || g[1] > l.bett[1] + RAND;
  });
  if (zuGross) {
    const g = groesse(zuGross);
    return p('rot', `Zu groß: ${mm(g[0])} × ${mm(g[1])}, auf die Platte passen ${mm(l.bett[0])} × ${mm(l.bett[1])}.`, { wert: `groesse:${zuGross.platte}`, text: 'Kleiner machen' });
  }
  const hoch = l.hoehe === null ? undefined : l.messung.objekte.find((o) => o.max[2] > l.hoehe! + 0.01);
  if (hoch) return p('rot', `Zu hoch: ${mm(hoch.max[2])}, dein ${l.drucker} schafft ${mm(l.hoehe!)}.`, { wert: `groesse:${hoch.platte}`, text: 'Kleiner machen' });
  const daneben = l.messung.objekte.find((o) => o.min[0] < -RAND || o.min[1] < -RAND || o.max[0] > l.bett[0] + RAND || o.max[1] > l.bett[1] + RAND);
  if (daneben) return p('rot', 'Etwas ragt über den Rand der Platte.', { wert: `anordnen:${daneben.platte}`, text: 'Ordentlich hinstellen' });
  return p('gruen', 'Alles hat Platz.');
}

/** Punkt, der aus dem Modell-Check kommt */
function checkPunkt(l: AmpelLage, art: Punktart, mangel: Mangel, schlimm: Licht, titel: string, gut: string, text: (n: number) => string): Punkt {
  const c = l.check;
  if (!c || c.ohne.includes(mangel)) return { art, licht: 'gelb', titel, text: 'Das ließ sich nicht prüfen.', tun: null };
  const n = c.anzahl[mangel];
  if (!n) return { art, licht: 'gruen', titel, text: gut, tun: null };
  return { art, licht: schlimm, titel, text: text(n), tun: { wert: `stelle:${mangel}`, text: 'Beheben' } };
}

function ueberhangPunkt(l: AmpelLage): Punkt {
  const p = (licht: Licht, text: string, tun: Punkt['tun'] = null): Punkt => ({ art: 'ueberhang', licht, titel: 'Überhänge', text, tun });
  if (l.stuetzen !== 'aus')
    return p('gruen', 'Stützen sind an. Bambu Studio setzt sie dorthin, wo etwas überhängt.', l.stuetzen === 'an' ? { wert: 'stuetzen', text: 'Ausschalten' } : null);
  if (l.messung.ueberhang < UEBERHANG_VIEL) return p('gruen', 'Es hängt kaum etwas über. Das geht ohne Stützen.');
  return p('gelb', `Etwa ${ganz(l.messung.ueberhang / 100)} cm² hängen schräg in der Luft und können herunterhängen.`, { wert: 'stuetzen', text: 'Stützen einschalten' });
}

function farbenPunkt(l: AmpelLage): Punkt {
  const p = (licht: Licht, text: string, tun: Punkt['tun'] = null): Punkt => ({ art: 'farben', licht, titel: 'Farbwechsel', text, tun });
  if (!l.wechsel) return p('gruen', 'Der Drucker muss die Farbe nicht wechseln.');
  const [wenig, viel] = l.spuel.map((g) => g * l.wechsel);
  const gewicht = l.messung.volumen * DICHTE * GEDRUCKT;
  const satz = `Etwa ${ganz(l.wechsel)} Farbwechsel, das sind ${viel < 1 ? 'unter 1 g' : `${ganz(wenig)}–${ganz(viel)} g`} Abfall.`;
  if ((wenig + viel) / 2 <= Math.max(ABFALL_EGAL, gewicht / 2)) return p('gruen', satz);
  return p('gelb', `${satz} Das Modell selbst wiegt ungefähr ${ganz(Math.max(1, gewicht))} g.`, { wert: 'farben', text: 'Farbwechsel sparen' });
}

/** Alle sechs Punkte, immer in derselben Reihenfolge */
export function ampel(l: AmpelLage): Punkt[] {
  return [
    plattePunkt(l),
    checkPunkt(l, 'luft', 'schwebt', 'rot', 'Lose Stücke', 'Alles steht auf der Platte oder hält am Modell.', (n) =>
      n === 1 ? 'Ein Stück hängt lose in der Luft. Der Drucker würde Fäden ziehen.' : `${ganz(n)} Stücke hängen lose in der Luft. Der Drucker würde Fäden ziehen.`,
    ),
    checkPunkt(l, 'loecher', 'loch', 'gelb', 'Löcher', 'Das Modell ist überall zu.', (n) =>
      n === 1 ? 'Ein Loch in der Haut des Modells. Dort kann der Druck falsch werden.' : `${ganz(n)} Löcher in der Haut des Modells. Dort kann der Druck falsch werden.`,
    ),
    checkPunkt(l, 'waende', 'duenn', 'gelb', 'Dünne Wände', 'Alle Wände sind dick genug.', (n) =>
      n === 1 ? 'Eine Wand ist sehr dünn und bricht leicht.' : `${ganz(n)} Wände sind sehr dünn und brechen leicht.`,
    ),
    ueberhangPunkt(l),
    farbenPunkt(l),
  ];
}

/** Das schlimmste Licht */
export const gesamt = (punkte: readonly Punkt[]): Licht =>
  punkte.some((p) => p.licht === 'rot') ? 'rot' : punkte.some((p) => p.licht === 'gelb') ? 'gelb' : 'gruen';
