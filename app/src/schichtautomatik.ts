/**
 * Schichten-Automatik ohne Oberfläche (0.9.12): ein Vorschlag bei „Kaputte Stelle anmalen“.
 *
 * Die Druckschichten der angemalten Stelle legen sich gleichmäßig zwischen die heile Schicht
 * darunter und die darüber, mit derselben Rechnung wie „Schichten → Reparieren“ (stapelRechnen in
 * schichtstapel.ts). Gebaut wird aber nicht das ganze Teil neu: die neuen Punkte der Füllung wandern
 * waagerecht auf die neuen Umrisse. So bleibt alles neben der Stelle genau, wie es war, und der
 * Vorschlag lässt sich wie die anderen sofort zeigen und wieder wegnehmen.
 *
 * Taugt nur für steile Wände: oben auf einer Form liegen die Umrisse der Schichten weit auseinander.
 */

import type { Umriss } from './bruecke.ts';
import type { Aenderung, Formung, NeuFuellung } from './formen.ts';
import { kreuztSich, vereinfachen } from './schichteditor.ts';
import { GLATT_KRAEFTIG, Kantensuche, MAX_SCHICHTEN, stapelRechnen, type Lage, type P } from './schichtstapel.ts';

/** Einteilung des Modells in Druckschichten (1 = unterste) */
export interface Schichteinteilung {
  grenzen(nr: number): [number, number];
  bei(z: number): number;
  zahl: number;
}

/** Kennzeichen der Kanten eines Umrisses: außerhalb und in der angemalten Stelle */
const DRAUSSEN = 1;
const DRIN = 2;

/**
 * Umrisse des Teils in mehreren Höhen (aufsteigend), aus den Dreiecken, wie sie sind. Die „Farbe“
 * einer Kante sagt, ob ihr Dreieck angemalt ist. Nicht geschlossene Umrisse fallen weg.
 */
export function umrisseSchneiden(f: Formung, hoehen: readonly number[]): Umriss[][] {
  const n = hoehen.length;
  const { idx, pos, maske } = f;
  const N = f.nP;
  // je Höhe: Kante, an der eine Strecke beginnt → [Kante am Ende, x, y am Anfang, angemalt]
  const strecken = hoehen.map(() => new Map<number, [number, number, number, number]>());
  const z0 = hoehen[0];
  const z1 = hoehen[n - 1];
  for (let d = 0; d < f.nD; d++) {
    const a = idx[d * 3];
    const b = idx[d * 3 + 1];
    const c = idx[d * 3 + 2];
    const za = pos[a * 3 + 2];
    const zb = pos[b * 3 + 2];
    const zc = pos[c * 3 + 2];
    const lo = Math.min(za, zb, zc);
    const hi = Math.max(za, zb, zc);
    if (hi < z0 || lo >= z1 + 1e-9 || lo === hi) continue;
    // erste Höhe über lo
    let i = 0;
    let j = n;
    while (i < j) {
      const m = (i + j) >> 1;
      if (hoehen[m] <= lo) i = m + 1;
      else j = m;
    }
    const v = [a, b, c];
    const z = [za, zb, zc];
    for (; i < n && hoehen[i] <= hi; i++) {
      const h = hoehen[i];
      let von = -1;
      let nach = -1;
      let x = 0;
      let y = 0;
      for (let k = 0; k < 3; k++) {
        const k2 = (k + 1) % 3;
        const unten = z[k] < h;
        if (unten === z[k2] < h) continue;
        const p = v[k];
        const q = v[k2];
        const schluessel = p < q ? p * N + q : q * N + p;
        if (unten) nach = schluessel;
        else {
          // Hier fängt die Strecke an; am Nachbardreieck hört seine an derselben Kante auf
          const t = (h - z[k]) / (z[k2] - z[k]);
          von = schluessel;
          x = pos[p * 3] + (pos[q * 3] - pos[p * 3]) * t;
          y = pos[p * 3 + 1] + (pos[q * 3 + 1] - pos[p * 3 + 1]) * t;
        }
      }
      if (von >= 0 && nach >= 0) strecken[i].set(von, [nach, x, y, maske[d] ? DRIN : DRAUSSEN]);
    }
  }
  return strecken.map((m) => {
    const ringe: Umriss[] = [];
    for (const anfang of [...m.keys()]) {
      if (!m.has(anfang)) continue;
      const r: Umriss = { punkte: [], farben: [] };
      let k = anfang;
      let zu = false;
      for (;;) {
        const s = m.get(k);
        if (!s) break;
        m.delete(k);
        r.punkte.push([s[1], s[2]]);
        r.farben.push(s[3]);
        k = s[0];
        if (k === anfang) {
          zu = true;
          break;
        }
      }
      if (zu && r.punkte.length >= 3) ringe.push(r);
    }
    return ringe;
  });
}

/** Die neuen Umrisse der Stelle, je Höhe (aufsteigend) */
export interface Schichtplan {
  hoehen: number[];
  suche: Kantensuche[];
  /** Zahl der Schichten in der Stelle */
  schichten: number;
  /** Bis hier oben reicht eine abgerundete Unterkante (mm, sonst -Infinity): darunter gibt es keinen Plan */
  ab: number;
  /** Die Unterkante vorher glätten: nötig, wenn sie so rau ist, dass sonst Falten bleiben */
  glaetten: boolean;
}

/** So hoch (mm) wird nach einer abgerundeten oder schrägen Unterkante gesucht, höher darf sie nicht sein */
const KANTE_SUCHEN = 4;
const KANTE_HOECHSTENS = 3.2;

/**
 * Bis zu welcher Höhe ist die Unterkante der Stelle abgerundet oder abgeschrägt? Dort wird die
 * Schnittfläche nach unten schnell kleiner, darüber bleibt sie gleich (auch bei schrägen Beinen).
 * -Infinity: scharfe Kante, oder die Form wird gleichmäßig schmaler (dann ist das keine Unterkante).
 */
export function unterkanteBis(f: Formung, tief: number): number {
  const hoehen = Array.from({ length: Math.round(KANTE_SUCHEN / 0.2) }, (_, i) => tief + 0.05 + i * 0.2);
  const inhalt: number[] = [];
  let umfang = 0;
  for (const ringe of umrisseSchneiden(f, hoehen)) {
    let a = 0;
    let u = 0;
    for (const { punkte, farben } of ringe) {
      if (!farben.includes(DRIN)) continue;
      punkte.forEach((p, i) => {
        const q = punkte[(i + 1) % punkte.length];
        a += (p[0] * q[1] - q[0] * p[1]) / 2;
        u += Math.hypot(p[0] - q[0], p[1] - q[1]);
      });
    }
    if (!u) break;
    inhalt.push(Math.abs(a));
    umfang = u;
  }
  if (inhalt.length < 5) return -Infinity;
  // Um so viel (mm) ist der Umriss ringsum weiter innen als weiter oben
  const voll = Math.max(...inhalt);
  const innen = inhalt.map((a) => (voll - a) / umfang);
  if (innen[0] < 0.2) return -Infinity;
  const i = innen.findIndex((x) => x < 0.15 * innen[0]);
  return hoehen[i] - tief > KANTE_HOECHSTENS ? -Infinity : hoehen[i];
}

/**
 * Umrisse der angemalten Stelle zwischen den heilen Schichten rechnen (vor dem Füllen, am Original).
 * null, wenn es hier nicht geht: zu viele Schichten, keine heile daneben oder ein Umriss kreuzt sich.
 * `ab`: erst ab dieser Höhe rechnen (darunter ist die Unterkante abgerundet, siehe unterkanteBis).
 */
export function schichtplanRechnen(f: Formung, dreiecke: readonly number[], s: Schichteinteilung, ab = -Infinity): Schichtplan | null {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const d of dreiecke)
    for (let e = 0; e < 3; e++)
      for (let k = 0; k < 3; k++) {
        const x = f.pos[f.idx[d * 3 + e] * 3 + k];
        lo[k] = Math.min(lo[k], x);
        hi[k] = Math.max(hi[k], x);
      }
  if (!(lo[2] < hi[2])) return null;
  const rund = ab > lo[2];
  const von = Math.max(1, s.bei(rund ? ab : lo[2]));
  const bis = Math.min(s.zahl, s.bei(hi[2]));
  if (bis < von || bis - von + 1 > MAX_SCHICHTEN) return null;
  const heil: number[] = [];
  for (const abstand of [1, 5, 10, 15]) {
    if (!rund && von - abstand >= 1) heil.push(von - abstand);
    if (bis + abstand <= s.zahl) heil.push(bis + abstand);
  }
  if (!heil.length) return null;
  heil.sort((a, b) => a - b);
  const nrs = [...new Set([...heil, ...Array.from({ length: bis - von + 1 }, (_, i) => von + i)])].sort((a, b) => a - b);
  const hoehen = nrs.map((nr) => {
    const [a, b] = s.grenzen(nr);
    return (a + b) / 2;
  });
  const roh = umrisseSchneiden(f, hoehen);
  // Nur Umrisse, die in die Nähe der Stelle kommen (andere Beine, Arme … stören nur)
  const nah = (r: Umriss, weit: number) =>
    r.punkte.some((p) => p[0] >= lo[0] - weit && p[0] <= hi[0] + weit && p[1] >= lo[1] - weit && p[1] <= hi[1] + weit);
  const lagen = new Map<number, Lage>();
  let drin = 0;
  nrs.forEach((nr, i) => {
    const imBereich = nr >= von && nr <= bis;
    // Farbwechsel bleiben beim Vereinfachen stehen: so liegt genau am Rand der Stelle ein Punkt
    const orig = roh[i].filter((r) => (imBereich ? r.farben.includes(DRIN) : nah(r, 5))).map((r) => vereinfachen(r));
    const gewicht = orig.map((r) => {
      const n = r.punkte.length;
      return Float64Array.from(r.punkte, (_, k) => (imBereich && r.farben[k] === DRIN && r.farben[(k + n - 1) % n] === DRIN ? 1 : 0));
    });
    if (imBereich && orig.length) drin++;
    lagen.set(nr, { nr, z: hoehen[i], orig, neu: null, anker: false, gewicht });
  });
  if (!drin) return null;
  // Heile Schichten ohne Umriss helfen nicht (z. B. knapp über der höchsten Stelle)
  const stuetzen = heil.filter((nr) => lagen.get(nr)!.orig.length);
  if (!stuetzen.length) return null;
  stapelRechnen(lagen, stuetzen, von, bis, GLATT_KRAEFTIG);
  const plan: Schichtplan = { hoehen: [], suche: [], schichten: bis - von + 1, ab: rund ? ab : -Infinity, glaetten: false };
  for (const nr of nrs) {
    if (nr < von - 1 || nr > bis + 1) continue;
    const l = lagen.get(nr)!;
    if (l.neu && kreuztSich(l.neu)) return null;
    const u = l.neu ?? l.orig;
    if (!u.length) continue;
    plan.hoehen.push(l.z);
    plan.suche.push(new Kantensuche(u));
  }
  return plan.hoehen.length ? plan : null;
}

/** So oft gleiten die Punkte auf der Wand zwischen ihre Nachbarn */
const GLEITEN = 12;

/** Punkt waagerecht auf den neuen Umriss seiner Höhe legen; null = weiter als `weit` (mm) weg */
function aufPlan({ hoehen, suche }: Schichtplan, x: number, y: number, z: number, weit: number): P | null {
  let j = 0;
  while (j < hoehen.length && hoehen[j] < z) j++;
  const u = Math.max(0, j - 1);
  const o = Math.min(hoehen.length - 1, j);
  const pu: P | null = suche[u].naechster(x, y);
  const po: P | null = u === o ? pu : suche[o].naechster(x, y);
  if (!pu || !po) return null;
  const t = u === o ? 0 : Math.max(0, Math.min(1, (z - hoehen[u]) / (hoehen[o] - hoehen[u])));
  const aus: P = [pu[0] + (po[0] - pu[0]) * t, pu[1] + (po[1] - pu[1]) * t];
  return Math.hypot(aus[0] - x, aus[1] - y) > weit ? null : aus;
}

/** Kleine Unruhe glätten, ohne dass Rundungen schrumpfen: abwechselnd ein Schritt hinein und einer zurück */
function unruheHeraus(pos: Float32Array | Float64Array, nachbarn: ReadonlyMap<number, readonly number[]>) {
  const neu = new Float64Array(nachbarn.size * 3);
  for (let runde = 0; runde < 20; runde++) {
    const weit = runde % 2 ? -0.53 : 0.5;
    let i = 0;
    for (const [v, nb] of nachbarn)
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (const w of nb) s += pos[w * 3 + c];
        const alt = pos[v * 3 + c];
        neu[i++] = nb.length > 1 ? alt + weit * (s / nb.length - alt) : alt;
      }
    i = 0;
    for (const v of nachbarn.keys()) for (let c = 0; c < 3; c++) pos[v * 3 + c] = neu[i++];
  }
}

/**
 * Punkte, die nur mitwandern: jeder rückt waagerecht so weit wie im Mittel seine Nachbarn, dadurch
 * bleibt die Form dazwischen, wie sie war. Was sonst stehen bleibt, hält sie am Rand fest. An der
 * Kante zur Platte zählt nur die Wand, die Unterseite (`unten`) rückt nach. Nachbarn zählen nach der
 * Form der Dreiecke (Kotangens), sonst rutscht die Verschiebung schräg an den Kanten entlang.
 */
function mitnehmer({ idx, pos, stern }: Formung, mit: ReadonlySet<number>, unten: ReadonlySet<number>): (runden: number) => void {
  const nachbarn = new Map<number, [number, number][]>();
  const vorher = new Map<number, P>();
  const merken = (v: number) => vorher.has(v) || vorher.set(v, [pos[v * 3], pos[v * 3 + 1]]);
  const kotangens = (o: number, a: number, b: number) => {
    const u = [0, 1, 2].map((k) => pos[a * 3 + k] - pos[o * 3 + k]);
    const w = [0, 1, 2].map((k) => pos[b * 3 + k] - pos[o * 3 + k]);
    const kreuz = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]);
    return Math.max(0.01, Math.min(10, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / Math.max(kreuz, 1e-9)));
  };
  for (const v of mit) {
    const wand = stern[v].filter((t) => !unten.has(t));
    const gewicht = new Map<number, number>();
    for (const t of wand.length ? wand : stern[v]) {
      const [a, b] = [0, 1, 2].map((k) => idx[t * 3 + k]).filter((w) => w !== v);
      gewicht.set(a, (gewicht.get(a) ?? 0) + kotangens(b, v, a));
      gewicht.set(b, (gewicht.get(b) ?? 0) + kotangens(a, v, b));
    }
    let summe = 0;
    for (const g of gewicht.values()) summe += g;
    nachbarn.set(
      v,
      [...gewicht].map(([w, g]) => [w, g / summe]),
    );
    merken(v);
    for (const w of gewicht.keys()) merken(w);
  }
  return (runden) => {
    for (let runde = 0; runde < runden; runde++)
      for (const [v, nb] of nachbarn) {
        const o = vorher.get(v)!;
        let x = o[0];
        let y = o[1];
        for (const [w, g] of nb) {
          const q = vorher.get(w)!;
          x += g * (pos[w * 3] - q[0]);
          y += g * (pos[w * 3 + 1] - q[1]);
        }
        pos[v * 3] = x;
        pos[v * 3 + 1] = y;
      }
  };
}

/**
 * Dasselbe ohne neue Füllung: die Punkte der Stelle selbst wandern waagerecht auf die neuen Umrisse.
 * Für Stellen, die sich nicht füllen lassen (ganz um ein Bein herum, bis an die Platte). `boden`: die
 * mit angemalte Unterseite auf der Platte, sie rückt in der Ebene nach. null, wenn es nicht passt.
 */
export function aufSchichtenSchieben(f: Formung, stelle: readonly number[], boden: readonly number[], plan: Schichtplan, weit: number): Aenderung | null {
  const { idx, pos, stern } = f;
  const wand = new Set(stelle);
  const unten = new Set(boden);
  const bewegt = new Set<number>();
  for (const d of stelle)
    for (let k = 0; k < 3; k++) {
      const v = idx[d * 3 + k];
      // Am Rand zur heilen Fläche bleibt alles stehen, an der Kante zur Platte darf es wandern
      if (!bewegt.has(v) && stern[v].every((t) => wand.has(t) || unten.has(t))) bewegt.add(v);
    }
  if (!bewegt.size) return null;
  const innen = new Set<number>();
  for (const d of boden)
    for (let k = 0; k < 3; k++) {
      const v = idx[d * 3 + k];
      if (bewegt.has(v) || !stern[v].every((t) => unten.has(t))) continue;
      bewegt.add(v);
      innen.add(v);
    }
  // Abgerundete Unterkante: sie behält ihre Form und wandert mit der Wand darüber mit
  const mit = new Set<number>();
  if (plan.ab > -Infinity) for (const v of bewegt) if (pos[v * 3 + 2] < plan.ab) mit.add(v);
  // Nachbarn je Punkt; an der Kante zur Platte nur die auf derselben Kante, so bleibt sie unten
  const kante = (v: number) => stern[v].some((t) => unten.has(t)) && stern[v].some((t) => wand.has(t));
  const nachbarn = new Map<number, number[]>();
  for (const v of bewegt) {
    const alle = new Set<number>();
    for (const t of stern[v]) for (let k = 0; k < 3; k++) if (idx[t * 3 + k] !== v) alle.add(idx[t * 3 + k]);
    nachbarn.set(v, kante(v) ? [...alle].filter(kante) : [...alle]);
  }
  if (plan.glaetten && mit.size) unruheHeraus(pos, nachbarn);
  const mitnehmen = mitnehmer(f, mit, unten);
  for (const menge of [mit, innen]) for (const v of menge) nachbarn.delete(v);
  for (let runde = 0; runde <= GLEITEN; runde++) {
    for (const [v, nb] of nachbarn) {
      const i = v * 3;
      // Ab der zweiten Runde auf der Wand gleiten: raue Stellen liegen sonst nach dem Verschieben in Falten
      if (runde && nb.length > 1)
        for (let c = 0; c < 3; c++) {
          let s = 0;
          for (const w of nb) s += pos[w * 3 + c];
          pos[i + c] = s / nb.length;
        }
      const p = aufPlan(plan, pos[i], pos[i + 1], pos[i + 2], weit);
      if (!p) return null;
      pos[i] = p[0];
      pos[i + 1] = p[1];
    }
    mitnehmen(10);
  }
  if (mit.size) mitnehmen(100);
  // Unterseite: Punkte innen gleichmäßig zwischen ihre Nachbarn ziehen, sonst klappt sie am Rand um
  else
    for (let runde = 0; runde < 60; runde++)
      for (const v of innen) {
        let x = 0;
        let y = 0;
        let n = 0;
        for (const t of stern[v])
          for (let k = 0; k < 3; k++) {
            const w = idx[t * 3 + k];
            if (w === v) continue;
            x += pos[w * 3];
            y += pos[w * 3 + 1];
            n++;
          }
        if (n) {
          pos[v * 3] = x / n;
          pos[v * 3 + 1] = y / n;
        }
      }
  const a: Aenderung = { dreiecke: f.sterne([...bewegt]), topologie: false };
  f.abschliessenVonAussen(a);
  return a;
}

/**
 * Die Punkte der glatten Füllung waagerecht auf die neuen Umrisse legen. null, wenn ein Punkt dabei
 * weit wegspringt (`weit` mm): dann passen Umrisse und Stelle nicht zusammen.
 */
export function aufSchichtenLegen(nf: NeuFuellung, plan: Schichtplan, weit: number): Float64Array | null {
  const aus = Float64Array.from(nf.glatt);
  for (let i = 0; i < aus.length; i += 3) {
    const p = aufPlan(plan, aus[i], aus[i + 1], aus[i + 2], weit);
    if (!p) return null;
    aus[i] = p[0];
    aus[i + 1] = p[1];
  }
  return aus;
}
