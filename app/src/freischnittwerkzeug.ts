// Freier Schnitt (0.9.7), im Werkzeug „Schneiden“:
//
// - „Frei (Punkte)“: Klicks setzen Punkte, auch neben dem Modell. Geschnitten wird gerade in
//   Blickrichtung durchs ganze Modell, entlang der Linie durch die Punkte (auch zackig). Ein
//   Klick auf den ersten Punkt schließt die Linie zur Ausstechform. Punkte lassen sich ziehen,
//   ein Klick auf ein Linienstück setzt dort einen Punkt dazu, Rechtsklick nimmt einen weg.
//   Die kleine Raute mitten auf einem Linienstück ziehen macht es zum Bogen (0.9.8), Rechtsklick
//   auf die Raute wieder gerade.
//   Die Blickrichtung des ersten Punkts gilt für den ganzen Schnitt; man kann die Ansicht danach
//   drehen und sieht die Schnittwände von der Seite.
// - „Mit Körper“: Klick auf einen Körper (Würfel, Zylinder, Kugel, Kegel, Pyramide). Er dient
//   als Form: was in ihm liegt, wird vom Rest getrennt, danach fällt der Körper weg.
//
// Gerechnet wird im Rechenkern (kern/src/freischnitt.rs).

import * as THREE from 'three';
import type { Ansicht, Bildpunkt, Netzeintrag } from './ansicht.ts';
import type { FreiAuftrag } from './bruecke.ts';

export interface FreiDienste {
  /** Punkte oder Form geändert (Knöpfe, Hinweis) */
  geaendert(): void;
  melden(text: string): void;
}

/** So nah (Pixel) muss ein Klick an einem Punkt oder Linienstück sein */
const NAH_PX = 10;
/** Blickrichtung rastet auf eine Achse ein, wenn sie so nah daran liegt (Grad) */
const ACHSE_GRAD = 10;

export class Freischnittwerkzeug {
  /** Punkte in Koordinaten der Modellgruppe */
  punkte: THREE.Vector3[] = [];
  /** Schnittrichtung (Blickrichtung beim ersten Punkt), Länge 1 */
  richtung: THREE.Vector3 | null = null;
  geschlossen = false;
  /** „Mit Körper“: das Teil, das als Form dient */
  form: Netzeintrag | null = null;
  /** Bögen: Linienstück i (von Punkt i zu i+1, beim geschlossenen auch vom letzten zum ersten) → Scheitel */
  boegen = new Map<number, THREE.Vector3>();
  /** Ein Punkt wird gezogen (i ≥ 0) oder die Raute von Linienstück −i−1 */
  private zug: { i: number; x: number; y: number; zieht: boolean } | null = null;
  private maus: Bildpunkt | null = null;

  constructor(
    private ansicht: Ansicht,
    private dienste: FreiDienste,
  ) {}

  get leer(): boolean {
    return this.punkte.length === 0 && !this.form;
  }

  /** Genug für einen Schnitt? */
  get bereit(): boolean {
    return !!this.form || this.punkte.length >= 2;
  }

  get zieht(): boolean {
    return !!this.zug;
  }

  verwerfen() {
    const war = !this.leer;
    this.punkte = [];
    this.boegen.clear();
    this.richtung = null;
    this.geschlossen = false;
    this.form = null;
    this.zug = null;
    this.maus = null;
    this.zeigen();
    if (war) this.dienste.geaendert();
  }

  // ------------------------------------------------------------ Punkte

  /** Punkt unter der Maus (Index), sonst null */
  punktBei(x: number, y: number): number | null {
    let best: number | null = null;
    let bestD = NAH_PX;
    this.punkte.forEach((p, i) => {
      const q = this.ansicht.aufBildschirm(p.x, p.y, p.z);
      const d = Math.hypot(q.x - x, q.y - y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  /** Zahl der Linienstücke */
  get stueckZahl(): number {
    const n = this.punkte.length;
    return n < 2 ? 0 : this.geschlossen ? n : n - 1;
  }

  /** Lage der Raute von Linienstück i: Scheitel des Bogens oder Mitte */
  mitteVon(i: number): THREE.Vector3 {
    const b = this.boegen.get(i);
    if (b) return b;
    const n = this.punkte.length;
    return this.punkte[i].clone().add(this.punkte[(i + 1) % n]).multiplyScalar(0.5);
  }

  /** Raute unter der Maus (Linienstück), sonst null */
  mitteBei(x: number, y: number): number | null {
    let best: number | null = null;
    let bestD = NAH_PX;
    for (let i = 0; i < this.stueckZahl; i++) {
      const m = this.mitteVon(i);
      const q = this.ansicht.aufBildschirm(m.x, m.y, m.z);
      const d = Math.hypot(q.x - x, q.y - y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** Maus gedrückt: auf einem Punkt oder einer Raute beginnt Ziehen. true = übernommen. */
  runter(x: number, y: number): boolean {
    const i = this.punktBei(x, y);
    if (i !== null) {
      this.zug = { i, x, y, zieht: false };
      return true;
    }
    const m = this.mitteBei(x, y);
    if (m === null) return false;
    this.zug = { i: -(m + 1), x, y, zieht: false };
    return true;
  }

  bewegen(x: number, y: number) {
    const z = this.zug;
    if (z) {
      if (!z.zieht && Math.hypot(x - z.x, y - z.y) >= 4) z.zieht = true;
      if (z.zieht) {
        if (z.i >= 0) {
          const p = this.aufEbene(x, y, this.punkte[z.i]);
          if (p) this.punkte[z.i] = p;
        } else {
          const s = -z.i - 1;
          const p = this.aufEbene(x, y, this.punkte[0]);
          if (p) {
            // Kaum gebogen: bleibt gerade
            const n = this.punkte.length;
            const a = this.punkte[s];
            const b = this.punkte[(s + 1) % n];
            const sehne = b.clone().sub(a);
            const l = sehne.length();
            const t = l > 0 ? THREE.MathUtils.clamp(p.clone().sub(a).dot(sehne) / (l * l), 0, 1) : 0;
            const abstand = p.distanceTo(a.clone().addScaledVector(sehne, t));
            if (abstand < Math.max(0.2, l * 0.02)) this.boegen.delete(s);
            else this.boegen.set(s, p);
          }
        }
        this.zeigen();
      }
      return;
    }
    this.maus = { x, y };
    this.zeigen();
  }

  /** Maus losgelassen nach `runter` */
  hoch() {
    const z = this.zug;
    this.zug = null;
    if (!z) return;
    if (z.zieht) {
      this.dienste.geaendert();
      return;
    }
    // Nur auf die Raute geklickt: bei einem geraden Stück dort einen Punkt dazu (wie ein Klick auf die Linie)
    if (z.i < 0) {
      if (!this.boegen.has(-z.i - 1)) this.klick(z.x, z.y, null);
      return;
    }
    // Nur geklickt: der erste Punkt schließt die Linie
    if (z.i === 0 && !this.geschlossen && this.punkte.length >= 3) {
      this.geschlossen = true;
      this.zeigen();
      this.dienste.geaendert();
    }
  }

  /** Maus hat die Leinwand verlassen */
  mausWeg() {
    this.maus = null;
    this.zeigen();
  }

  /**
   * Klick (ohne Ziehen) neben die Punkte: auf ein Linienstück setzt er einen Punkt dazu,
   * sonst kommt ein Punkt ans Ende. `fang`: eingerastete Ecke/Kante (Modellgruppe).
   */
  klick(x: number, y: number, fang: THREE.Vector3 | null) {
    if (!this.richtung) {
      this.richtung = blickrichtung(this.ansicht);
      this.form = null;
    }
    const p = fang ? this.aufEbeneLot(fang) : this.aufEbene(x, y, this.punkte[0] ?? null);
    if (!p) {
      this.dienste.melden('Hier kann kein Punkt hin: die Ansicht schaut fast längs der Schnittrichtung. Zurückdrehen oder Esc für einen neuen Schnitt.');
      return;
    }
    const s = this.stueckBei(x, y);
    if (s !== null) {
      this.punkte.splice(s + 1, 0, p);
      this.boegenVerschieben(s + 1, 1);
    } else if (this.geschlossen) {
      this.dienste.melden('Die Form ist geschlossen. Punkte ziehen, auf eine Linie klicken für einen Punkt mehr, oder „Schneiden“.');
      return;
    } else this.punkte.push(p);
    this.zeigen();
    this.dienste.geaendert();
  }

  /** Rechtsklick auf einen Punkt nimmt ihn weg, auf die Raute eines Bogens macht ihn gerade. true = erledigt. */
  rechtsklick(x: number, y: number): boolean {
    const i = this.punktBei(x, y);
    if (i === null) {
      const m = this.mitteBei(x, y);
      if (m === null || !this.boegen.has(m)) return false;
      this.boegen.delete(m);
      this.zeigen();
      this.dienste.geaendert();
      return true;
    }
    this.punktWeg(i);
    return true;
  }

  /**
   * Nummern der Bögen nachführen: ab Punkt `ab` kommen `um` Punkte dazu (positiv) oder fallen weg.
   * Ein Linienstück, in das ein Punkt kommt oder dessen Ende wegfällt, wird gerade.
   */
  private boegenVerschieben(ab: number, um: number) {
    const neu = new Map<number, THREE.Vector3>();
    for (const [i, b] of this.boegen) {
      if (um > 0) {
        if (i === ab - 1) continue;
        neu.set(i >= ab ? i + um : i, b);
      } else {
        if (i === ab || i === ab - 1) continue;
        neu.set(i > ab ? i + um : i, b);
      }
    }
    this.boegen = neu;
  }

  /** Letzten Punkt wegnehmen (Rücktaste); eine geschlossene Form wird erst wieder offen */
  zurueck(): boolean {
    if (this.form) {
      this.verwerfen();
      return true;
    }
    if (!this.punkte.length) return false;
    if (this.geschlossen) {
      this.geschlossen = false;
      this.boegen.delete(this.punkte.length - 1);
      this.zeigen();
      this.dienste.geaendert();
      return true;
    }
    this.punktWeg(this.punkte.length - 1);
    return true;
  }

  private punktWeg(i: number) {
    const n = this.punkte.length;
    // Beim ersten Punkt einer geschlossenen Form fällt auch das Schlussstück weg
    if (this.geschlossen && i === 0) this.boegen.delete(n - 1);
    this.punkte.splice(i, 1);
    this.boegenVerschieben(i, -1);
    if (this.punkte.length < 3) {
      this.geschlossen = false;
      this.boegen.delete(this.punkte.length - 1);
    }
    if (!this.punkte.length) this.richtung = null;
    this.zeigen();
    this.dienste.geaendert();
  }

  /** Linienstück unter der Maus (Index des Anfangspunkts), sonst null */
  private stueckBei(x: number, y: number): number | null {
    const n = this.punkte.length;
    const zahl = this.geschlossen ? n : n - 1;
    for (let i = 0; i < zahl; i++) {
      const a = this.punkte[i];
      const b = this.punkte[(i + 1) % n];
      const p = this.ansicht.aufBildschirm(a.x, a.y, a.z);
      const q = this.ansicht.aufBildschirm(b.x, b.y, b.z);
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const l2 = dx * dx + dy * dy;
      if (l2 < 1) continue;
      const t = ((x - p.x) * dx + (y - p.y) * dy) / l2;
      if (t <= 0.05 || t >= 0.95) continue;
      if (Math.hypot(p.x + t * dx - x, p.y + t * dy - y) < NAH_PX * 0.7) return i;
    }
    return null;
  }

  /** Alle Punkte der Linie, Bögen in kleinen Stücken (für Anzeige und Rechenkern) */
  linie(): THREE.Vector3[] {
    const n = this.punkte.length;
    const d = this.richtung;
    if (!this.boegen.size || !d) return this.punkte.slice();
    const e1 = new THREE.Vector3(1, 0, 0);
    if (Math.abs(e1.dot(d)) > 0.9) e1.set(0, 1, 0);
    e1.addScaledVector(d, -e1.dot(d)).normalize();
    const e2 = d.clone().cross(e1);
    const aus: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      aus.push(this.punkte[i]);
      if (i >= this.stueckZahl) continue;
      const m = this.boegen.get(i);
      if (!m) continue;
      const a = this.punkte[i];
      const b = this.punkte[(i + 1) % n];
      for (const p of bogenStuecke(a, m, b, e1, e2)) aus.push(p);
    }
    return aus;
  }

  /** Mauspunkt auf der Ebene senkrecht zur Schnittrichtung durch `durch` (sonst durch die Mitte des Modells) */
  private aufEbene(x: number, y: number, durch: THREE.Vector3 | null): THREE.Vector3 | null {
    const d = this.richtung;
    if (!d) return null;
    const o = durch ?? this.ansicht.alleBox().getCenter(new THREE.Vector3());
    const strahl = this.ansicht.strahlLokal(x, y);
    const nenner = strahl.direction.dot(d);
    if (Math.abs(nenner) < 0.05) return null;
    const t = o.clone().sub(strahl.origin).dot(d) / nenner;
    if (t <= 0) return null;
    return strahl.at(t, new THREE.Vector3());
  }

  /** Eingerastete Ecke entlang der Schnittrichtung auf die Ebene der Punkte (Wand geht genau durch die Ecke) */
  private aufEbeneLot(c: THREE.Vector3): THREE.Vector3 {
    const d = this.richtung!;
    const o = this.punkte[0] ?? this.ansicht.alleBox().getCenter(new THREE.Vector3());
    return c.clone().addScaledVector(d, o.clone().sub(c).dot(d));
  }

  // ------------------------------------------------------------ Körper als Form

  /** Klick auf ein Teil: es wird die Form (Punkte fallen weg) */
  formWaehlen(e: Netzeintrag) {
    this.punkte = [];
    this.richtung = null;
    this.geschlossen = false;
    this.form = e;
    this.zeigen();
    this.dienste.geaendert();
  }

  // ------------------------------------------------------------ Anzeige

  zeigen() {
    const box = this.ansicht.alleBox();
    const d = this.richtung;
    const mitte = box.isEmpty() || !d ? 0 : box.getCenter(new THREE.Vector3()).dot(d);
    const diag = box.isEmpty() ? 100 : box.getSize(new THREE.Vector3()).length();
    const letzter = this.punkte[this.punkte.length - 1];
    const maus = this.maus && letzter && !this.geschlossen && !this.zug ? this.aufEbene(this.maus.x, this.maus.y, letzter) : null;
    const ersterHell =
      !this.geschlossen && this.punkte.length >= 3 && !!this.maus && this.punktBei(this.maus.x, this.maus.y) === 0;
    this.ansicht.freiSchnittZeigen({
      punkte: this.punkte,
      linie: this.linie(),
      mitten: Array.from({ length: this.stueckZahl }, (_, i) => this.mitteVon(i)),
      geschlossen: this.geschlossen,
      richtung: d,
      mitte,
      laenge: diag * 0.6,
      ende: diag,
      maus,
      ersterHell,
      form: this.form,
    });
  }

  // ------------------------------------------------------------ Aufträge

  /**
   * Aufträge für den Rechenkern: alle Teile auf der Platte, die der Schnitt erreichen kann
   * (je Teil in seinen Koordinaten). `entfernen` = der Körper, der danach wegfällt.
   */
  auftraege(): { auftraege: FreiAuftrag[]; entfernen: number | null; teile: Netzeintrag[] } {
    const liste: FreiAuftrag[] = [];
    const teile: Netzeintrag[] = [];
    if (this.form) {
      // Körper und Teile in ihrer echten Lage (auseinandergezogen ist nur die Anzeige)
      const f = this.form;
      const fb = this.ansicht.teilBox(f);
      for (const e of this.ansicht.eintraege) {
        if (e === f || !this.ansicht.teilBox(e).intersectsBox(fb)) continue;
        liste.push({ teil: e.tb.nr, form: { art: 'koerper', koerper: f.tb.nr, versatz: [0, 0, 0] } });
        teiler(teile, e);
      }
      return { auftraege: liste, entfernen: f.tb.nr, teile };
    }
    const d = this.richtung;
    if (!d || this.punkte.length < 2) return { auftraege: [], entfernen: null, teile: [] };
    // Prüfen in der Ebene senkrecht zur Schnittrichtung
    const e1 = new THREE.Vector3(1, 0, 0);
    if (Math.abs(e1.dot(d)) > 0.9) e1.set(0, 1, 0);
    e1.addScaledVector(d, -e1.dot(d)).normalize();
    const e2 = d.clone().cross(e1);
    const flach = (p: THREE.Vector3): [number, number] => [p.dot(e1), p.dot(e2)];
    const voll = this.linie();
    const linie = voll.map(flach);
    if (!this.geschlossen) {
      // offene Enden laufen weiter
      const n = linie.length;
      const weit = 1e5;
      const vor = (a: [number, number], b: [number, number]): [number, number] => {
        const l = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
        return [a[0] + ((a[0] - b[0]) / l) * weit, a[1] + ((a[1] - b[1]) / l) * weit];
      };
      linie.unshift(vor(linie[0], linie[1]));
      linie.push(vor(linie[n], linie[n - 1]));
    }
    for (const e of this.ansicht.eintraege) {
      const b = this.ansicht.teilBoxGezeigt(e);
      let u0 = Infinity;
      let u1 = -Infinity;
      let v0 = Infinity;
      let v1 = -Infinity;
      for (let i = 0; i < 8; i++) {
        const [u, v] = flach(new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z));
        u0 = Math.min(u0, u);
        u1 = Math.max(u1, u);
        v0 = Math.min(v0, v);
        v1 = Math.max(v1, v);
      }
      if (!linieTrifftKasten(linie, this.geschlossen, [u0, v0, u1, v1])) continue;
      const o = e.pick.position;
      liste.push({
        teil: e.tb.nr,
        form: { art: 'linie', richtung: [d.x, d.y, d.z], punkte: voll.map((p) => [p.x - o.x, p.y - o.y, p.z - o.z]), geschlossen: this.geschlossen },
      });
      teiler(teile, e);
    }
    return { auftraege: liste, entfernen: null, teile };
  }
}

function teiler(liste: Netzeintrag[], e: Netzeintrag) {
  if (!liste.includes(e)) liste.push(e);
}

/** Blickrichtung in Koordinaten der Modellgruppe; nah an einer Achse rastet sie dort ein */
export function blickrichtung(ansicht: Ansicht): THREE.Vector3 {
  const { rechts, oben } = ansicht.bildschirmRichtungen();
  const d = oben.clone().cross(rechts).normalize();
  const grenze = Math.cos((ACHSE_GRAD * Math.PI) / 180);
  for (const a of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]) {
    const c = d.dot(a);
    if (Math.abs(c) >= grenze) return a.multiplyScalar(Math.sign(c));
  }
  return d;
}

/** Trifft die Linie (oder geschlossene Form) den Kasten [u0, v0, u1, v1]? */
export function linieTrifftKasten(linie: [number, number][], geschlossen: boolean, k: [number, number, number, number]): boolean {
  const [u0, v0, u1, v1] = k;
  const drin = (p: [number, number]) => p[0] >= u0 && p[0] <= u1 && p[1] >= v0 && p[1] <= v1;
  if (linie.some(drin)) return true;
  const n = linie.length;
  const zahl = geschlossen ? n : n - 1;
  for (let i = 0; i < zahl; i++) {
    if (streckeTrifftKasten(linie[i], linie[(i + 1) % n], k)) return true;
  }
  if (!geschlossen) return false;
  // Kasten ganz in der Form?
  return imVieleck(linie, [(u0 + u1) / 2, (v0 + v1) / 2]);
}

function streckeTrifftKasten(a: [number, number], b: [number, number], k: [number, number, number, number]): boolean {
  // Liang-Barsky
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy];
  const q = [a[0] - k[0], k[2] - a[0], a[1] - k[1], k[3] - a[1]];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return false;
    }
  }
  return true;
}

function imVieleck(vieleck: [number, number][], p: [number, number]): boolean {
  let drin = false;
  for (let i = 0, j = vieleck.length - 1; i < vieleck.length; j = i++) {
    const [xi, yi] = vieleck[i];
    const [xj, yj] = vieleck[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) drin = !drin;
  }
  return drin;
}

/** Zwischenpunkte eines Kreisbogens von a über m nach b (alle in einer Ebene senkrecht zur Schnittrichtung) */
function bogenStuecke(a: THREE.Vector3, m: THREE.Vector3, b: THREE.Vector3, e1: THREE.Vector3, e2: THREE.Vector3): THREE.Vector3[] {
  const f = (p: THREE.Vector3): [number, number] => [p.dot(e1), p.dot(e2)];
  const [ax, ay] = f(a);
  const [mx, my] = f(m);
  const [bx, by] = f(b);
  const det = 2 * (ax * (my - by) + mx * (by - ay) + bx * (ay - my));
  if (Math.abs(det) < 1e-9) return [];
  const a2 = ax * ax + ay * ay;
  const m2 = mx * mx + my * my;
  const b2 = bx * bx + by * by;
  const cx = (a2 * (my - by) + m2 * (by - ay) + b2 * (ay - my)) / det;
  const cy = (a2 * (bx - mx) + m2 * (ax - bx) + b2 * (mx - ax)) / det;
  const r = Math.hypot(ax - cx, ay - cy);
  const wa = Math.atan2(ay - cy, ax - cx);
  let wm = Math.atan2(my - cy, mx - cx);
  let wb = Math.atan2(by - cy, bx - cx);
  // Richtung so, dass der Bogen durch m geht
  while (wm < wa) wm += 2 * Math.PI;
  while (wb < wa) wb += 2 * Math.PI;
  let spanne = wb - wa;
  if (wm > wb) spanne -= 2 * Math.PI;
  const stuecke = Math.max(4, Math.ceil(Math.abs(spanne) / (Math.PI / 24)));
  const tiefe = a.dot(new THREE.Vector3().crossVectors(e1, e2));
  const n = new THREE.Vector3().crossVectors(e1, e2);
  const aus: THREE.Vector3[] = [];
  for (let k = 1; k < stuecke; k++) {
    const w = wa + (spanne * k) / stuecke;
    const u = cx + r * Math.cos(w);
    const v = cy + r * Math.sin(w);
    aus.push(e1.clone().multiplyScalar(u).addScaledVector(e2, v).addScaledVector(n, tiefe));
  }
  return aus;
}
