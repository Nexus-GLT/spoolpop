// Formen für den Ring-Pinsel (0.9.16): schräger Ring (Ebene aus drei Klicks) und Streifen (zwei Klicks quer darüber).

import * as THREE from 'three';
import { AUSSEN, INNEN, RAND, langeSeiten, type Ecke, type Pinsel } from './baum.ts';

/** Form für schrägen Ring und Streifen: Wert < 0 innen; ändert sich höchstens so schnell wie der Abstand (mm) */
export type Form = (x: number, y: number, z: number) => number;

/** Band der Breite `breite` um die Ebene durch drei Punkte (zwei Punkte: Ebene so waagerecht wie möglich) */
export function schraegForm(p: readonly THREE.Vector3[], breite: number): Form | null {
  let n: THREE.Vector3;
  if (p.length >= 3) n = new THREE.Vector3().subVectors(p[1], p[0]).cross(new THREE.Vector3().subVectors(p[2], p[0]));
  else {
    const l = new THREE.Vector3().subVectors(p[1], p[0]);
    const quer = l.clone().cross(new THREE.Vector3(0, 0, 1));
    n = l.cross(quer);
  }
  if (n.length() < 1e-6) return null;
  n.normalize();
  if (n.z < 0) n.negate();
  const m = new THREE.Vector3();
  for (const q of p) m.add(q);
  m.divideScalar(p.length);
  const s0 = n.dot(m);
  const halb = breite / 2;
  return (x, y, z) => Math.abs(n.x * x + n.y * y + n.z * z - s0) - halb;
}

/**
 * `zahl` gleich breite Streifen quer zur Linie a→b: der erste beginnt bei a, der letzte endet bei b.
 * Sie reichen `laenge` mm zu jeder Seite der Linie (gemessen senkrecht zur Linie).
 */
export function streifenForm(a: THREE.Vector3, b: THREE.Vector3, zahl: number, breite: number, laenge: number): Form | null {
  const r = new THREE.Vector3().subVectors(b, a);
  const L = r.length();
  if (L < 1e-3) return null;
  r.divideScalar(L);
  const n = Math.max(1, Math.round(zahl));
  const w = Math.min(breite, L / n);
  // Mitten der Streifen entlang der Linie
  const mitten: number[] = [];
  for (let i = 0; i < n; i++) mitten.push(n === 1 ? L / 2 : w / 2 + ((L - w) * i) / (n - 1));
  return (x, y, z) => {
    const dx = x - a.x, dy = y - a.y, dz = z - a.z;
    const s = dx * r.x + dy * r.y + dz * r.z;
    let quer = Infinity;
    for (const m of mitten) quer = Math.min(quer, Math.abs(s - m) - w / 2);
    const seitlich = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - s * s)) - laenge;
    return Math.max(quer, seitlich);
  };
}

/** Pinsel aus einer Form: innen, wo sie < 0 ist; Ränder genau bis `genau` geteilt */
export function formPinsel(g: Form, f: number, genau: number): Pinsel {
  const laenge = (a: Ecke, b: Ecke) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  return {
    f,
    lage(a, b, c) {
      const L = Math.max(laenge(a, b), laenge(b, c), laenge(c, a));
      const ga = g(a[0], a[1], a[2]), gb = g(b[0], b[1], b[2]), gc = g(c[0], c[1], c[2]);
      if (Math.max(ga, gb, gc) < -L) return INNEN;
      if (Math.min(ga, gb, gc) > L) return AUSSEN;
      return RAND;
    },
    teilen: (a, b, c) => langeSeiten(a, b, c, genau),
    innen(a, b, c) {
      return g((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3) < 0;
    },
  };
}
