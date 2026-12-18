/**
 * Dünnen Fetzen wegnehmen (Vorschlag bei „Dünne Wand“): eine hauchdünne Fahne, die frei absteht,
 * wird bis an den Körper zurückgeschoben. Ihr äußerer Rand ist danach das letzte Stück der Wand, Ober-
 * und Unterseite haben keine Fläche mehr. Das Netz wird dabei nicht umgebaut: An solchen Stellen
 * ist es oft so zersplittert, dass sich ein Loch darin nicht sauber schließen ließe.
 */

import * as THREE from 'three';
import type { Formung } from './formen.ts';

type P3 = [number, number, number];

export interface Fetzen {
  /** Punkte des Fetzens und wohin sie rücken */
  ziele: Map<number, P3>;
  /** So weit (mm) steht er höchstens ab */
  breite: number;
}

/** Kleinere einseitige Stücke (mm²) sind Splitter am Fuß des Fetzens und zählen nicht */
const SPLITTER = 0.05;
/** So weit (mm) dürfen Ober- und Unterseite am ausgefransten Rand gegeneinander versetzt sein */
const VERSATZ = 0.15;

/** Fetzen an der dünnen Stelle suchen. null = sie steht nicht frei ab. */
export function fetzenSuchen(f: Formung, gemessen: readonly number[], dicke: number): Fetzen | null {
  const { idx, pos, stern, fn, fa } = f;
  const P = (v: number): P3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  const ecken = (d: number) => [idx[d * 3], idx[d * 3 + 1], idx[d * 3 + 2]];
  // So dick kann die Stelle überall sein (gemessen ist ihre dünnste)
  const grenze = Math.max(0.1, 1.5 * dicke + 0.02);

  // Die schmalen Streifen rund um den Rand des Fetzens sind keine seiner beiden Seiten und zeigen quer dazu
  const groesste = gemessen.reduce((a, b) => (fa[b] > fa[a] ? b : a));
  const schmal = (d: number) => {
    const [a, b, c] = ecken(d).map(P);
    return 2 * fa[d] <= grenze * Math.max(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), Math.hypot(b[0] - c[0], b[1] - c[1], b[2] - c[2]), Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]));
  };
  const quer = (d: number) => Math.abs(fn[d * 3] * fn[groesste * 3] + fn[d * 3 + 1] * fn[groesste * 3 + 1] + fn[d * 3 + 2] * fn[groesste * 3 + 2]) < 0.5;
  const stelle = gemessen.filter((d) => !(quer(d) && schmal(d)));

  // Wohin zeigt die Fläche an jedem Punkt der Stelle?
  const richtung = new Map<number, P3>();
  for (const d of stelle)
    for (const v of ecken(d)) {
      let n = richtung.get(v);
      if (!n) richtung.set(v, (n = [0, 0, 0]));
      for (let k = 0; k < 3; k++) n[k] += fn[d * 3 + k] * fa[d];
    }

  // Fuß des Fetzens: Punkte, an denen eine Wand aus der Fläche herauswächst. Am freien Rand geht das nicht,
  // dort liegt der Körper nur auf der anderen Seite der Fläche.
  const fuss = new Map<number, P3>();
  for (const [v, r] of richtung) {
    const l = Math.hypot(r[0], r[1], r[2]);
    if (l < 1e-15) continue;
    const n: P3 = [r[0] / l, r[1] / l, r[2] / l];
    const hoch = (w: number) => (pos[w * 3] - pos[v * 3]) * n[0] + (pos[w * 3 + 1] - pos[v * 3 + 1]) * n[1] + (pos[w * 3 + 2] - pos[v * 3 + 2]) * n[2];
    const weg2 = (w: number) => (pos[w * 3] - pos[v * 3]) ** 2 + (pos[w * 3 + 1] - pos[v * 3 + 1]) ** 2 + (pos[w * 3 + 2] - pos[v * 3 + 2]) ** 2;
    // Von Punkt zu Punkt fast senkrecht nach oben, bis es höher ist, als der Fetzen dick sein kann. Bei
    // großen Dreiecken reicht eins, bei feinen geht es über mehrere hinweg.
    const punkte = [v];
    const da = new Set(punkte);
    let waechst = false;
    for (let i = 0; i < punkte.length && i < 200 && !waechst; i++)
      for (const t of stern[punkte[i]])
        for (const w of ecken(t)) {
          if (da.has(w)) continue;
          da.add(w);
          const h = hoch(w);
          if (h > grenze && Math.abs(fn[t * 3] * n[0] + fn[t * 3 + 1] * n[1] + fn[t * 3 + 2] * n[2]) < 0.8) waechst = true;
          else if (weg2(w) - h * h < (0.6 * grenze) ** 2) punkte.push(w);
        }
    if (waechst) fuss.set(v, n);
  }
  if (!fuss.size) return null;
  const linien: [number, number][] = [];
  for (const v of fuss.keys()) {
    const mit = new Set<number>();
    for (const t of stern[v]) for (const w of ecken(t)) if (w > v && fuss.has(w)) mit.add(w);
    if (mit.size) for (const w of mit) linien.push([v, w]);
    else linien.push([v, v]);
  }
  /** Nächster Punkt auf dem Fuß */
  const amFuss = (p: P3) => {
    let beste = { weit: Infinity, q: p, n: [0, 0, 1] as P3 };
    for (const [a, b] of linien) {
      const ax = pos[a * 3],
        ay = pos[a * 3 + 1],
        az = pos[a * 3 + 2];
      const ux = pos[b * 3] - ax,
        uy = pos[b * 3 + 1] - ay,
        uz = pos[b * 3 + 2] - az;
      const l2 = ux * ux + uy * uy + uz * uz;
      const t = l2 ? Math.max(0, Math.min(1, ((p[0] - ax) * ux + (p[1] - ay) * uy + (p[2] - az) * uz) / l2)) : 0;
      const q: P3 = [ax + t * ux, ay + t * uy, az + t * uz];
      const weit = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      if (weit < beste.weit) beste = { weit, q, n: fuss.get(t < 0.5 ? a : b)! };
    }
    return beste;
  };

  // Zum Fetzen gehört, was dicht hinter einem Dreieck der anderen Seite liegt. Auch die Dreiecke nebenan zählen:
  // Die Unterseite reicht oft in einem Stück bis unter den Körper und gilt dann nicht als dünn.
  const nahe = new Set<number>();
  for (const v of richtung.keys()) for (const t of stern[v]) for (const w of ecken(t)) nahe.add(w);
  const duenn = new Set(stelle);
  const ringsum = new Set(stelle);
  for (const v of nahe) for (const t of stern[v]) ringsum.add(t);
  const seiten = [...ringsum]
    .filter((d) => fa[d] > 1e-9)
    .map((d) => {
      const [a, b, c] = ecken(d).map((v) => new THREE.Vector3(...P(v)));
      return { d, dreieck: new THREE.Triangle(a, b, c), kasten: new THREE.Box3().setFromPoints([a, b, c]).expandByScalar(grenze) };
    });
  const frei = new Set<number>();
  const punkt = new THREE.Vector3();
  const ziel = new THREE.Vector3();
  for (const v of nahe) {
    if (fuss.has(v)) continue;
    punkt.set(...P(v));
    const r = richtung.get(v);
    // Ringsum nur dünn gemessen (bis auf den Rand): gehört sicher dazu
    if (r && stern[v].every((t) => duenn.has(t) || fn[t * 3] * r[0] + fn[t * 3 + 1] * r[1] + fn[t * 3 + 2] * r[2] < 0.8 * Math.hypot(r[0], r[1], r[2]))) {
      frei.add(v);
      continue;
    }
    const dahinter = seiten.some(({ d, dreieck, kasten }) => {
      if (!kasten.containsPoint(punkt)) return false;
      // Eines von beiden muss als dünn gemessen sein, sonst ist es nur der Körper knapp über seiner Unterseite
      if (!duenn.has(d) && (!r || r[0] * fn[d * 3] + r[1] * fn[d * 3 + 1] + r[2] * fn[d * 3 + 2] > -0.5 * Math.hypot(r[0], r[1], r[2]))) return false;
      const tiefe = (dreieck.a.x - punkt.x) * fn[d * 3] + (dreieck.a.y - punkt.y) * fn[d * 3 + 1] + (dreieck.a.z - punkt.z) * fn[d * 3 + 2];
      return tiefe > 1e-5 && tiefe <= grenze && dreieck.closestPointToPoint(punkt, ziel).distanceTo(punkt) <= tiefe + VERSATZ;
    });
    if (dahinter) frei.add(v);
  }

  // Ein Fetzen hat beide Seiten in einem Stück. Sonst ist es eine Wand vor einem Hohlraum, die muss bleiben.
  const offen = new Set(stelle);
  for (const v of frei) for (const t of stern[v]) offen.add(t);
  for (const d0 of [...offen]) {
    if (!offen.delete(d0)) continue;
    const stueck = [d0];
    for (let i = 0; i < stueck.length; i++) for (const v of ecken(stueck[i])) for (const t of stern[v]) if (offen.delete(t)) stueck.push(t);
    const groesstes = stueck.reduce((a, b) => (fa[b] > fa[a] ? b : a));
    const beide = stueck.some((d) => fa[d] > 1e-9 && fn[d * 3] * fn[groesstes * 3] + fn[d * 3 + 1] * fn[groesstes * 3 + 1] + fn[d * 3 + 2] * fn[groesstes * 3 + 2] < -0.5);
    if (beide) continue;
    if (stueck.reduce((s, d) => s + fa[d], 0) > SPLITTER) return null;
    for (const d of stueck) for (const v of ecken(d)) frei.delete(v);
  }

  const ziele = new Map<number, P3>();
  let breite = 0;
  for (const v of frei) {
    const p = P(v);
    const { weit, q, n } = amFuss(p);
    // Genau über oder unter dem Fuß beginnt schon der Körper
    if (weit <= 1e-4) continue;
    // Nur in der Fläche rücken: Die Höhe bleibt, so wird der Rand zum letzten Stück der Wand
    const h = (p[0] - q[0]) * n[0] + (p[1] - q[1]) * n[1] + (p[2] - q[2]) * n[2];
    const z: P3 = [q[0] + h * n[0], q[1] + h * n[1], Math.max(q[2] + h * n[2], Math.min(0, p[2]))];
    breite = Math.max(breite, Math.hypot(z[0] - p[0], z[1] - p[1], z[2] - p[2]));
    ziele.set(v, z);
  }
  if (breite < 0.05) return null;

  // Zur Sicherheit: Es darf nur so viel Material fehlen, wie in einem Fetzen steckt
  const betroffen = f.sterne([...ziele.keys()]);
  let fehlt = 0;
  let flaeche = 0;
  const bezug = new THREE.Vector3(...P(ziele.keys().next().value!));
  const inhalt = (e: P3[]) => {
    const [a, b, c] = e.map((p) => new THREE.Vector3(...p).sub(bezug));
    return a.dot(b.cross(c)) / 6;
  };
  for (const d of betroffen) {
    flaeche += fa[d];
    fehlt += inhalt(ecken(d).map(P)) - inhalt(ecken(d).map((v) => ziele.get(v) ?? P(v)));
  }
  if (Math.abs(fehlt) > grenze * flaeche + 0.5) return null;
  return { ziele, breite };
}
