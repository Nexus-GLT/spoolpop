// Umranden mit ruhiger Linie (0.9.20): Der Magnet-Weg läuft über die Kanten der Dreiecke und ist deshalb
// so zackig wie der Farbrand selbst. Hier wird er zwischen zwei Klicks geglättet wie beim „Rand nachziehen“
// (kleine Wellen weg, Bögen bleiben, Klickpunkte fest) und wieder auf die Oberfläche gelegt.
// Beim Färben fallen dann auch die Zacken weg, die außen über die ruhige Linie hinausstehen.

import { blatt, blaetterSetzen, flaechen, type Knoten } from './baum.ts';
import type { TeilBemalung } from './bemalung.ts';
import { Haufen, type Formung, type V3 } from './formen.ts';
import { wellenWeg } from './randgerade.ts';

/** Wellen bis zu dieser Länge (mm) verschwinden zwischen zwei Klicks */
export const UMRANDEN_WELLE = 5;
/** So weit (mm) dürfen Zacken über die Linie hinausstehen, um beim Färben wegzufallen */
export const ZACKEN_WEIT = 1.2;

const abstand = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const lage = (f: Formung, v: number): V3 => [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
const mix = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Nächster Punkt auf Dreieck d zu p */
function aufDreieck(f: Formung, d: number, p: V3): V3 {
  const a = lage(f, f.idx[d * 3]), b = lage(f, f.idx[d * 3 + 1]), c = lage(f, f.idx[d * 3 + 2]);
  const n = [f.fn[d * 3], f.fn[d * 3 + 1], f.fn[d * 3 + 2]] as const;
  const h = (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1] + (p[2] - a[2]) * n[2];
  const q: V3 = [p[0] - n[0] * h, p[1] - n[1] * h, p[2] - n[2] * h];
  let innen = true, beste: V3 = a, bestA = Infinity;
  for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
    const e = [v[0] - u[0], v[1] - u[1], v[2] - u[2]], w = [q[0] - u[0], q[1] - u[1], q[2] - u[2]];
    const s = (e[1] * w[2] - e[2] * w[1]) * n[0] + (e[2] * w[0] - e[0] * w[2]) * n[1] + (e[0] * w[1] - e[1] * w[0]) * n[2];
    if (s < 0) innen = false;
    const t = Math.min(1, Math.max(0, (e[0] * w[0] + e[1] * w[1] + e[2] * w[2]) / (e[0] ** 2 + e[1] ** 2 + e[2] ** 2 || 1)));
    const r = mix(u, v, t);
    if (abstand(r, p) < bestA) { bestA = abstand(r, p); beste = r; }
  }
  return innen ? q : beste;
}

/**
 * Magnet-Weg (Ecken) zwischen zwei Klickpunkten geglättet: Punkte auf der Oberfläche, etwa alle
 * `schritt` mm, ohne Anfang und Ende.
 */
export function ruhigerWeg(f: Formung, weg: readonly number[], von: V3, nach: V3, welle = UMRANDEN_WELLE, schritt = 0.5): { d: number; p: V3 }[] {
  const roh: V3[] = [von, ...weg.map((v) => lage(f, v)), nach];
  const bogen = [0];
  for (let i = 1; i < roh.length; i++) bogen.push(bogen[i - 1] + abstand(roh[i], roh[i - 1]));
  const L = bogen[bogen.length - 1];
  if (L < schritt) return [];
  const n = Math.max(8, Math.min(400, Math.round(L / 0.1)));
  const fein: V3[] = [];
  for (let i = 0, j = 0; i <= n; i++) {
    const s = (i * L) / n;
    while (j < bogen.length - 2 && bogen[j + 1] < s) j++;
    fein.push(mix(roh[j], roh[j + 1], Math.min(1, Math.max(0, (s - bogen[j]) / (bogen[j + 1] - bogen[j] || 1)))));
  }
  const glatt = wellenWeg(fein, (welle * n) / L);

  // Dreiecke rund um den alten Weg: so weit, wie die neue Linie davon weggeht
  let weit = 0;
  for (let i = 0; i <= n; i++) weit = Math.max(weit, abstand(glatt[i], fein[i]));
  const nah = new Set<number>();
  const gesehen = new Map<number, number>(weg.map((v, i) => [v, i]));
  const liste = [...gesehen.keys()];
  for (let i = 0; i < liste.length; i++) {
    const quelle = gesehen.get(liste[i])!;
    for (const d of f.stern[liste[i]]) {
      nah.add(d);
      for (let k = 0; k < 3; k++) {
        const u = f.idx[d * 3 + k];
        if (gesehen.has(u) || abstand(lage(f, u), lage(f, weg[quelle])) > weit + 0.2) continue;
        gesehen.set(u, quelle);
        liste.push(u);
      }
    }
  }
  const Lg = glatt.reduce((s, p, i) => (i ? s + abstand(p, glatt[i - 1]) : 0), 0);
  const teile = Math.max(1, Math.round(Lg / schritt));
  const aus: { d: number; p: V3 }[] = [];
  for (let i = 1; i < teile; i++) {
    const ziel = glatt[Math.round((i * n) / teile)];
    let beste: { d: number; p: V3 } | null = null, bestA = Infinity;
    for (const d of nah) {
      const p = aufDreieck(f, d, ziel);
      const a = abstand(p, ziel);
      if (a < bestA) { bestA = a; beste = { d, p }; }
    }
    if (beste) aus.push(beste);
  }
  return aus;
}

function anteile(tb: TeilBemalung, d: number): number[] {
  const a: number[] = [];
  flaechen(tb.knoten(d), 1, a);
  return a;
}

/**
 * Zacken, die außen über den markierten Bereich hinausstehen: Reste der Farbe, die der Bereich vor dem
 * Färben hauptsächlich hat, höchstens ZACKEN_WEIT von ihm weg. Sie bekommen die Farbe daneben. Geht die
 * Farbe draußen weiter (größere Fläche), bleibt sie dort unberührt.
 */
export function zackenWeg(f: Formung, weit = ZACKEN_WEIT): { d: number; k: Knoten }[] {
  const tb = f.tb;
  const mengen: number[] = [];
  for (let d = 0; d < f.nD; d++) if (f.maske[d]) anteile(tb, d).forEach((x, c) => (mengen[c] = (mengen[c] ?? 0) + x * f.fa[d]));
  let X = 0;
  mengen.forEach((x, c) => { if (x > (mengen[X] ?? 0)) X = c; });
  if (!X) return [];
  const hatX = (d: number) => (anteile(tb, d)[X] ?? 0) > 1e-9;
  const rand: number[] = [];
  for (let v = 0; v < f.nP; v++) if (f.stern[v]?.length && f.stern[v].some((d) => f.maske[d]) && f.stern[v].some((d) => !f.maske[d])) rand.push(v);
  // Von der Linie aus nach draußen über die Farbe X, jede Ecke mit ihrem Abstand entlang der Oberfläche
  const kosten = new Map<number, number>(rand.map((v) => [v, 0]));
  const h = new Haufen();
  for (const v of rand) h.rein(v, 0);
  const fertig = new Set<number>();
  const teil = new Set<number>();
  while (h.laenge) {
    const [v, kv] = h.raus();
    if (fertig.has(v)) continue;
    fertig.add(v);
    if (kv > weit * 1.5) continue;
    for (const d of f.stern[v]) {
      if (f.maske[d] || !hatX(d)) continue;
      teil.add(d);
      for (let k = 0; k < 3; k++) {
        const u = f.idx[d * 3 + k];
        const neu = kv + abstand(lage(f, u), lage(f, v));
        if (neu < (kosten.get(u) ?? Infinity)) { kosten.set(u, neu); h.rein(u, neu); }
      }
    }
  }
  // Zusammenhängende Stücke; eines, das zu weit reicht, ist eine eigene Fläche und bleibt
  const aus: { d: number; k: Knoten }[] = [];
  const erledigt = new Set<number>();
  for (const start of teil) {
    if (erledigt.has(start)) continue;
    erledigt.add(start);
    const stueck = [start];
    const daneben: number[] = [];
    let zuWeit = false;
    for (let i = 0; i < stueck.length; i++) {
      const d = stueck[i];
      anteile(tb, d).forEach((x, c) => { if (c !== X) daneben[c] = (daneben[c] ?? 0) + x * f.fa[d]; });
      for (let k = 0; k < 3; k++) {
        const v = f.idx[d * 3 + k], w = f.idx[d * 3 + ((k + 1) % 3)];
        if ((kosten.get(v) ?? Infinity) > weit) zuWeit = true;
        for (const o of f.stern[v]) {
          if (o === d || f.maske[o] || ![0, 1, 2].some((j) => f.idx[o * 3 + j] === w)) continue;
          if (teil.has(o)) {
            if (!erledigt.has(o)) { erledigt.add(o); stueck.push(o); }
          } else anteile(tb, o).forEach((x, c) => { if (c !== X) daneben[c] = (daneben[c] ?? 0) + x * f.fa[o]; });
        }
      }
    }
    let ziel = 0;
    daneben.forEach((x, c) => { if (x > (daneben[ziel] ?? 0)) ziel = c; });
    if (zuWeit || !ziel) continue;
    for (const d of stueck) {
      const k = tb.knoten(d);
      aus.push({ d, k: k.k ? blaetterSetzen(k, (_, alt) => (alt === X ? ziel : alt)) : blatt(ziel) });
    }
  }
  return aus;
}
