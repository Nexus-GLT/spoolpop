// Schnitt-Entwurf: Vor jedem Schnitt zeigt die Werkstatt die Ebene und die Schnittlinien.
// Man kann sie noch verschieben und kippen und schneidet erst mit „Schneiden“ (oder Enter).
//
// Gerechnet wird in den Koordinaten des ersten Teils (bei einer Linie durch mehrere Teile
// werden die anderen über ihren Versatz beim Anlegen umgerechnet, falls sie auseinandergezogen
// sind). Angezeigt wird mit dem aktuellen Versatz des ersten Teils.

import * as THREE from 'three';
import type { Ansicht, Netzeintrag } from './ansicht.ts';
import { inTauri, querschnitt } from './bruecke.ts';

export type SchnittArt = 'waagerecht' | 'linie' | 'engstelle';

/** Ein Teil und die Ebene, an der es geschnitten wird (Teil-Koordinaten) */
export interface Schnittebene {
  teil: number;
  punkt: number[];
  normale: number[];
  /** Nur an der Schleife um `punkt` trennen (Engstellen-Schnitt) */
  nur_hier?: boolean;
}

export interface Schnittvorschlag {
  art: SchnittArt;
  teile: Netzeintrag[];
  /** Punkt der Ebene in Koordinaten des ersten Teils */
  punkt: THREE.Vector3;
  normale: THREE.Vector3;
  /** Engstelle: Bereich zum Verschieben (± mm) */
  spanne?: number;
}

export const SCHNITT_FARBE = '#ff5a5f';

export class Entwurf {
  /** Verschiebung entlang der Normalen (mm) und Kippwinkel (Grad) */
  schieben = 0;
  neigen = 0;
  drehen = 0;
  readonly spanne: number;
  /** Querschnittsfläche (mm²) und Durchmesser (mm) aus der letzten Vorschau; null = noch keine */
  flaeche: number | null = null;
  durchmesser: number | null = null;
  /** Die Ebene trifft an dieser Stelle nichts */
  daneben = false;

  private achsen: [THREE.Vector3, THREE.Vector3];
  private drehpunkt: THREE.Vector3;
  private box = new THREE.Box3();
  /** Versatz der Teile gegenüber dem ersten (beim Anlegen) */
  private versatz: THREE.Vector3[];
  private linien: THREE.Vector3[][] = [];
  private laeuft = false;
  private nochmal = false;
  private weg = false;

  constructor(
    readonly v: Schnittvorschlag,
    private ansicht: Ansicht,
    /** Nächste Schichtgrenze zur Höhe z (Teil-Koordinaten) */
    private einrasten: (z: number) => number,
    /** Nach jeder Änderung der Vorschau (Anzeige links) */
    private geaendert: () => void,
  ) {
    const n0 = v.normale.clone().normalize();
    const nullpunkt = v.teile[0].pick.position;
    this.versatz = v.teile.map((e) => e.pick.position.clone().sub(nullpunkt));
    v.teile.forEach((e, i) => this.box.union(ansicht.teilBox(e).translate(this.versatz[i])));
    // Kippachsen: bei einer liegenden Ebene die x- und y-Achse, sonst waagerecht und schräg dazu
    const a1 = Math.abs(n0.z) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3().crossVectors(n0, new THREE.Vector3(0, 0, 1)).normalize();
    const a2 = new THREE.Vector3().crossVectors(n0, a1).normalize();
    this.achsen = [a1, a2];
    if (v.art === 'engstelle') {
      this.drehpunkt = v.punkt.clone();
      this.spanne = v.spanne ?? 10;
    } else {
      // Drehpunkt: Mitte der Teile, auf die Ebene geschoben
      const m = this.box.getCenter(new THREE.Vector3());
      this.drehpunkt = m.addScaledVector(n0, v.punkt.clone().sub(m).dot(n0));
      const ecken = [0, 1, 2, 3, 4, 5, 6, 7].map(
        (i) => new THREE.Vector3(i & 1 ? this.box.max.x : this.box.min.x, i & 2 ? this.box.max.y : this.box.min.y, i & 4 ? this.box.max.z : this.box.min.z),
      );
      this.spanne = Math.max(1, Math.ceil(Math.max(...ecken.map((e) => Math.abs(e.clone().sub(this.drehpunkt).dot(n0))))));
    }
  }

  get gekippt() {
    return this.neigen !== 0 || this.drehen !== 0;
  }

  /** Die Ebene, wie sie gerade eingestellt ist (Koordinaten des ersten Teils) */
  ebene(): { punkt: THREE.Vector3; normale: THREE.Vector3 } {
    const grad = Math.PI / 180;
    const n = this.v.normale
      .clone()
      .normalize()
      .applyAxisAngle(this.achsen[0], this.neigen * grad)
      .applyAxisAngle(this.achsen[1], this.drehen * grad)
      .normalize();
    const p = this.drehpunkt.clone().addScaledVector(n, this.schieben);
    if (this.v.art === 'waagerecht' && !this.gekippt) {
      // Bei hauchdünnen Teilen läge die nächste Schichtgrenze schon außerhalb
      const z = this.einrasten(p.z);
      if (z > this.box.min.z && z < this.box.max.z) p.z = z;
    }
    return { punkt: p, normale: n };
  }

  /** Höhe eines waagerechten Schnitts (Teil-Koordinaten), sonst null */
  hoehe(): number | null {
    return this.v.art === 'waagerecht' && !this.gekippt ? this.ebene().punkt.z : null;
  }

  /** Für den Rechenkern: je Teil die Ebene in seinen Koordinaten */
  ebenen(): Schnittebene[] {
    const { punkt, normale } = this.ebene();
    return this.v.teile.map((e, i) => ({
      teil: e.tb.nr,
      punkt: punkt.clone().sub(this.versatz[i]).toArray(),
      normale: normale.toArray(),
      nur_hier: this.v.art === 'engstelle',
    }));
  }

  setzen(werte: { schieben?: number; neigen?: number; drehen?: number }) {
    if (werte.schieben !== undefined) this.schieben = THREE.MathUtils.clamp(werte.schieben, -this.spanne, this.spanne);
    if (werte.neigen !== undefined) this.neigen = THREE.MathUtils.clamp(werte.neigen, -45, 45);
    if (werte.drehen !== undefined) this.drehen = THREE.MathUtils.clamp(werte.drehen, -45, 45);
    this.zeigen();
  }

  /** Strg+Rad: eine Schicht (waagerecht) bzw. 0,5 mm (fein 0,1 mm) weiter */
  schiebenUm(schritte: number, fein: boolean, schicht: number) {
    const schritt = this.v.art === 'waagerecht' && !this.gekippt ? schicht : fein ? 0.1 : 0.5;
    this.setzen({ schieben: Math.round((this.schieben + schritte * schritt) * 1000) / 1000 });
  }

  /** Vorschau zeigen und die Schnittlinien beim Rechenkern holen */
  zeigen() {
    if (this.weg) return;
    this.malen();
    this.geaendert();
    void this.linienHolen();
  }

  verwerfen() {
    this.weg = true;
    this.ansicht.entwurfZeigen(null);
  }

  private malen() {
    const { punkt, normale } = this.ebene();
    const nullpunkt = this.v.teile[0].pick.position;
    const zuGruppe = (p: THREE.Vector3) => p.clone().add(nullpunkt);
    this.ansicht.entwurfZeigen({
      box: this.box.clone().translate(nullpunkt),
      punkt: zuGruppe(punkt),
      normale,
      ebene: this.v.art !== 'engstelle',
      linien: this.linien.map((l) => l.map(zuGruppe)),
      fuellen: this.v.art === 'engstelle',
      farbe: SCHNITT_FARBE,
    });
  }

  /** Höchstens eine Anfrage gleichzeitig; was sich inzwischen geändert hat, kommt danach dran */
  private async linienHolen() {
    if (!inTauri) return;
    if (this.laeuft) {
      this.nochmal = true;
      return;
    }
    this.laeuft = true;
    try {
      do {
        this.nochmal = false;
        const ebenen = this.ebenen();
        const ergebnisse = await Promise.all(
          ebenen.map((x) => querschnitt(x.teil, x.punkt, x.normale, !!x.nur_hier).then((q) => q, () => null)),
        );
        if (this.weg) return;
        if (this.nochmal) continue;
        this.linien = ergebnisse.flatMap((q, i) => (q ? q.linien.map((l) => l.map((x) => new THREE.Vector3(...x).add(this.versatz[i]))) : []));
        const da = ergebnisse.filter((q) => q !== null);
        this.daneben = da.length === 0 || this.linien.length === 0;
        this.flaeche = da.length ? da.reduce((s, q) => s + q!.flaeche, 0) : null;
        this.durchmesser = this.flaeche !== null ? 2 * Math.sqrt(this.flaeche / Math.PI) : null;
        this.malen();
        this.geaendert();
      } while (this.nochmal);
    } finally {
      this.laeuft = false;
    }
  }
}
