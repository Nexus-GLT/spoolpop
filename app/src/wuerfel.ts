// Ansichtswürfel oben rechts in der 3D-Ansicht (wie in Fusion und anderen CAD-Programmen):
// dreht sich mit der Kamera. Ein Klick auf eine Seite schaut genau von dort aufs Modell, ein
// Klick auf eine Kante oder Ecke schräg von dort. Darunter: Startansicht, 2D/3D und Fang.

import * as THREE from 'three';
import type { Ansicht } from './ansicht.ts';

type V3 = [number, number, number];

interface Seite {
  name: string;
  /** nach außen */
  n: V3;
  /** auf der Seite nach rechts und nach unten, so wie man sie von außen sieht */
  rechts: V3;
  unten: V3;
}

// Koordinaten wie im Slicer: x nach rechts, y nach hinten, z nach oben; „Vorne“ schaut aus −y
const SEITEN: Seite[] = [
  { name: 'Vorne', n: [0, -1, 0], rechts: [1, 0, 0], unten: [0, 0, -1] },
  { name: 'Hinten', n: [0, 1, 0], rechts: [-1, 0, 0], unten: [0, 0, -1] },
  { name: 'Rechts', n: [1, 0, 0], rechts: [0, 1, 0], unten: [0, 0, -1] },
  { name: 'Links', n: [-1, 0, 0], rechts: [0, -1, 0], unten: [0, 0, -1] },
  { name: 'Oben', n: [0, 0, 1], rechts: [1, 0, 0], unten: [0, -1, 0] },
  { name: 'Unten', n: [0, 0, -1], rechts: [1, 0, 0], unten: [0, 1, 0] },
];

const GROESSE = 76;

/** Name einer Blickrichtung aus ihren Anteilen, z. B. „Vorne rechts oben“ */
export function richtungsName(r: V3): string {
  const teile: string[] = [];
  if (r[1] < 0) teile.push('Vorne');
  if (r[1] > 0) teile.push('Hinten');
  if (r[0] < 0) teile.push('Links');
  if (r[0] > 0) teile.push('Rechts');
  if (r[2] > 0) teile.push('Oben');
  if (r[2] < 0) teile.push('Unten');
  return teile.map((t, i) => (i ? t.toLowerCase() : t)).join(' ');
}

/** Blickrichtung für Feld (spalte, zeile) 0..2 auf einer Seite: Mitte = Seite, Rand = Kante, Ecke = Ecke */
export function feldRichtung(s: { n: V3; rechts: V3; unten: V3 }, spalte: number, zeile: number): V3 {
  const a = spalte - 1;
  const b = zeile - 1;
  return [0, 1, 2].map((k) => s.n[k] + a * s.rechts[k] + b * s.unten[k]) as V3;
}

export class Ansichtswuerfel {
  private wuerfel: HTMLDivElement;
  private seiten: { s: Seite; el: HTMLDivElement }[] = [];
  private letzte = '';
  private ansicht: Ansicht;

  constructor(behaelter: HTMLElement, ansicht: Ansicht) {
    this.ansicht = ansicht;
    const rahmen = document.createElement('div');
    rahmen.className = 'wuerfel-rahmen';
    rahmen.title = '';
    this.wuerfel = document.createElement('div');
    this.wuerfel.className = 'wuerfel';
    for (const s of SEITEN) {
      const seite = document.createElement('div');
      seite.className = 'wuerfel-seite';
      this.seiten.push({ s, el: seite });
      const schrift = document.createElement('span');
      schrift.className = 'wuerfel-name';
      schrift.textContent = s.name;
      seite.appendChild(schrift);
      for (let zeile = 0; zeile < 3; zeile++) {
        for (let spalte = 0; spalte < 3; spalte++) {
          const feld = document.createElement('button');
          feld.className = 'wuerfel-feld';
          const r = feldRichtung(s, spalte, zeile);
          feld.title = `Von ${richtungsName(r).toLowerCase()} ansehen`;
          feld.dataset.richtung = r.join(',');
          feld.addEventListener('click', (ev) => {
            ev.stopPropagation();
            this.ansicht.blickAus(new THREE.Vector3(...r));
          });
          // Beim Überfahren alle Felder mit derselben Richtung hervorheben (Kante/Ecke über zwei, drei Seiten)
          feld.addEventListener('pointerenter', () => this.hervorheben(feld.dataset.richtung!));
          feld.addEventListener('pointerleave', () => this.hervorheben(null));
          seite.appendChild(feld);
        }
      }
      this.wuerfel.appendChild(seite);
    }
    rahmen.appendChild(this.wuerfel);
    behaelter.appendChild(rahmen);
    ansicht.beimZeichnen = () => this.drehen();
    this.drehen();
  }

  private hervorheben(richtung: string | null) {
    for (const f of this.wuerfel.querySelectorAll<HTMLElement>('.wuerfel-feld')) f.classList.toggle('an', f.dataset.richtung === richtung);
  }

  /**
   * Würfel so drehen, wie die Kamera aufs Modell schaut. Jede Seite bekommt ihre ganze Drehung
   * selbst (ohne preserve-3d, das nicht jede Web-Ansicht kann); Seiten, die von der Kamera
   * wegzeigen, werden ausgeblendet. Ohne Perspektive, wie eine Parallelprojektion.
   */
  private drehen() {
    const { rechts: r, oben: o, blick: b } = this.ansicht.kameraBasis();
    // Modellachsen → Bildschirm (CSS: x rechts, y unten, z zum Betrachter)
    const bild = (v: V3): V3 => [
      v[0] * r.x + v[1] * r.y + v[2] * r.z,
      -(v[0] * o.x + v[1] * o.y + v[2] * o.z),
      -(v[0] * b.x + v[1] * b.y + v[2] * b.z),
    ];
    const schluessel = [r.x, r.y, r.z, o.x, o.y, o.z].map((v) => v.toFixed(4)).join(',');
    if (schluessel === this.letzte) return;
    this.letzte = schluessel;
    const halb = GROESSE / 2;
    for (const { s, el } of this.seiten) {
      const n = bild(s.n);
      // zeigt die Seite zur Kamera? (z zum Betrachter)
      if (n[2] < 0.02) {
        el.style.display = 'none';
        continue;
      }
      el.style.display = '';
      const x = bild(s.rechts);
      const y = bild(s.unten);
      const m = [...x, 0, ...y, 0, ...n, 0, n[0] * halb, n[1] * halb, n[2] * halb, 1].map((v) => Math.round(v * 10000) / 10000);
      el.style.transform = `matrix3d(${m.join(',')})`;
      el.style.zIndex = String(Math.round(n[2] * 100));
    }
  }
}
