// Körper „Text“: Schriftzug als geschlossenes Netz (DejaVu Sans Bold, siehe schrift-dejavu.ts).
//
// Die Buchstaben liegen in der x-y-Ebene (Leserichtung +x, oben +y), die Mitte des Schriftzugs
// im Ursprung, und stehen von z = 0 bis z = Dicke heraus – wie die anderen Körper mit der Achse
// nach +z. Die Umrisse kommen aus three.js (Font, ExtrudeGeometry), danach werden gleiche Punkte
// verschweißt, damit das Netz dicht ist.

import * as THREE from 'three';
import { Font, type FontData } from 'three/examples/jsm/loaders/FontLoader.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEJAVU_SANS_BOLD } from './schrift-dejavu.ts';

export interface TextNetz {
  pos: Float32Array;
  idx: Uint32Array;
}

let schrift: Font | null = null;
let versal = 0;

function font(): Font {
  if (!schrift) {
    schrift = new Font(DEJAVU_SANS_BOLD as unknown as FontData);
    // Versalhöhe (Höhe des „H“) im Verhältnis zur Schriftgröße
    const h = schrift.generateShapes('H', 1);
    const box = new THREE.Box2();
    for (const s of h) for (const p of s.getPoints()) box.expandByPoint(p);
    versal = box.max.y > 0 ? box.max.y : 0.73;
  }
  return schrift;
}

/** Zeichen, die die Schrift nicht kennt (werden als „?“ gesetzt) */
export function fehlendeZeichen(text: string): string {
  const g = DEJAVU_SANS_BOLD.glyphs as Record<string, unknown>;
  let r = '';
  for (const c of text) if (c !== '\n' && c !== ' ' && !(c in g) && !r.includes(c)) r += c;
  return r;
}

/**
 * Schriftzug als Netz: `hoehe` ist die Höhe der Großbuchstaben in mm, `dicke` wie weit er
 * heraussteht. null bei leerem Text.
 */
export function textNetz(text: string, hoehe: number, dicke: number): TextNetz | null {
  if (!text.trim()) return null;
  const f = font();
  const groesse = hoehe / versal;
  // Statt unbekannter Zeichen ein Fragezeichen (die Schrift meldet sonst Fehler)
  const g = DEJAVU_SANS_BOLD.glyphs as Record<string, unknown>;
  const sauber = [...text].map((c) => (c === '\n' || c in g ? c : '?')).join('');
  const umrisse = f.generateShapes(sauber, groesse);
  if (umrisse.length === 0) return null;
  const segmente = Math.max(3, Math.min(10, Math.round(groesse / 1.5)));
  const geo = new THREE.ExtrudeGeometry(umrisse, { depth: dicke, bevelEnabled: false, curveSegments: segmente });
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  const netz = mergeVertices(geo, Math.min(1e-3, hoehe * 1e-4));
  geo.dispose();
  netz.computeBoundingBox();
  const box = netz.boundingBox!;
  const mx = (box.min.x + box.max.x) / 2;
  const my = (box.min.y + box.max.y) / 2;
  const p = netz.getAttribute('position');
  const pos = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    pos[i * 3] = p.getX(i) - mx;
    pos[i * 3 + 1] = p.getY(i) - my;
    pos[i * 3 + 2] = p.getZ(i);
  }
  const index = netz.getIndex()!;
  const idx = new Uint32Array(index.count);
  // Entartete Dreiecke (zwei gleiche Ecken nach dem Verschweißen) fallen weg
  let n = 0;
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t),
      b = index.getX(t + 1),
      c = index.getX(t + 2);
    if (a === b || b === c || a === c) continue;
    idx[n++] = a;
    idx[n++] = b;
    idx[n++] = c;
  }
  netz.dispose();
  return { pos, idx: idx.slice(0, n) };
}
