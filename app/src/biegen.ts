// Biegen mit Nadeln (ohne KI): Nadeln aufs Modell setzen, an einer ziehen, das Stück dazwischen
// biegt sich mit, Einzelheiten bleiben erhalten (wie das Formgitter in Photoshop, nur in 3D).
//
// Verfahren: Auf der Fläche liegt ein grobes Netz aus Knoten (Abstand ρ, Verformungsgraph nach
// Sumner, Schmid und Pauly 2007). Jeder Knoten hat eine eigene Drehung und Lage. Gesucht wird die
// Verformung, die die Nadeln trifft und jedes Stück möglichst nur dreht statt dehnt („so starr wie
// möglich“, ARAP nach Sorkine und Alexa 2007): abwechselnd die beste Drehung je Knoten (aus seinen
// Kanten) und neue Lagen aus einem linearen Gleichungssystem, das nur einmal je Nadelsatz zerlegt
// wird. Die Punkte des Netzes folgen den vier nächsten Knoten, gewichtet nach Abstand. Knoten
// gehören zu dem Knoten, der entlang der Fläche am nächsten liegt: So hängen zwei Beine, die sich
// fast berühren, nicht aneinander.

export type V3 = [number, number, number];

export interface Graph {
  /** Ruhelage der Knoten (x, y, z je Knoten) */
  knoten: Float64Array;
  /** Netzpunkt, auf dem der Knoten sitzt */
  knotenPunkt: Int32Array;
  nachbarn: number[][];
  /** Netzpunkte, die sich mitbewegen */
  punkte: Int32Array;
  /** je Netzpunkt (Stelle in `punkte`) vier Knoten (−1 = keiner) und ihre Gewichte */
  wahl: Int32Array;
  gewicht: Float64Array;
  /** Ruhelage der Netzpunkte (Stelle in `punkte`) */
  ruhe: Float64Array;
  /** Knoten, dem ein Netzpunkt gehört (Nummer im ganzen Netz), −1 = keiner */
  besitzer: Int32Array;
  /** Abstand der Knoten (mm) */
  rho: number;
}

const JE = 4;
/** So viele Ringe von Nachbarknoten hält eine haltende Nadel mit fest (am X: 2 Ringe ≈ 2 cm) */
const HALTE_RINGE = 2;

/** Kleine Vorrangschlange (Min-Heap) */
class Schlange {
  private s: number[] = [];
  private w: number[] = [];
  get laenge() {
    return this.s.length;
  }
  rein(s: number, w: number) {
    const k = this.s;
    const v = this.w;
    let i = k.length;
    k.push(s);
    v.push(w);
    while (i > 0) {
      const e = (i - 1) >> 1;
      if (v[e] <= w) break;
      k[i] = k[e];
      v[i] = v[e];
      i = e;
    }
    k[i] = s;
    v[i] = w;
  }
  raus(): [number, number] {
    const k = this.s;
    const v = this.w;
    const top: [number, number] = [k[0], v[0]];
    const ls = k.pop()!;
    const lw = v.pop()!;
    if (k.length) {
      let i = 0;
      const n = k.length;
      for (;;) {
        const a = 2 * i + 1;
        if (a >= n) break;
        const b = a + 1;
        const c = b < n && v[b] < v[a] ? b : a;
        if (v[c] >= lw) break;
        k[i] = k[c];
        v[i] = v[c];
        i = c;
      }
      k[i] = ls;
      v[i] = lw;
    }
    return top;
  }
}

/**
 * Verformungsgraph über die Punkte, die in Dreiecken vorkommen. `zahl` = ungefähre Knotenzahl
 * (mehr = feiner biegbar, aber langsamer).
 */
export function graphBauen(pos: ArrayLike<number>, idx: ArrayLike<number>, nP: number, nD: number, zahl = 500): Graph {
  // Nachbarn je Punkt (über die Dreieckskanten) und Normalen
  const grad = new Int32Array(nP + 1);
  for (let d = 0; d < nD; d++) for (let k = 0; k < 3; k++) grad[idx[d * 3 + k]] += 2;
  const anfang = new Int32Array(nP + 1);
  for (let v = 0; v < nP; v++) anfang[v + 1] = anfang[v] + grad[v];
  const nb = new Int32Array(anfang[nP]);
  const fuell = anfang.slice(0, nP);
  const normale = new Float64Array(nP * 3);
  let flaeche = 0;
  for (let d = 0; d < nD; d++) {
    const a = idx[d * 3];
    const b = idx[d * 3 + 1];
    const c = idx[d * 3 + 2];
    nb[fuell[a]++] = b;
    nb[fuell[a]++] = c;
    nb[fuell[b]++] = c;
    nb[fuell[b]++] = a;
    nb[fuell[c]++] = a;
    nb[fuell[c]++] = b;
    const ux = pos[b * 3] - pos[a * 3];
    const uy = pos[b * 3 + 1] - pos[a * 3 + 1];
    const uz = pos[b * 3 + 2] - pos[a * 3 + 2];
    const vx = pos[c * 3] - pos[a * 3];
    const vy = pos[c * 3 + 1] - pos[a * 3 + 1];
    const vz = pos[c * 3 + 2] - pos[a * 3 + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    flaeche += Math.hypot(nx, ny, nz) / 2;
    for (const p of [a, b, c]) {
      normale[p * 3] += nx;
      normale[p * 3 + 1] += ny;
      normale[p * 3 + 2] += nz;
    }
  }
  const benutzt: number[] = [];
  for (let v = 0; v < nP; v++) {
    if (!grad[v]) continue;
    benutzt.push(v);
    const l = Math.hypot(normale[v * 3], normale[v * 3 + 1], normale[v * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) normale[v * 3 + k] /= l;
  }
  const rho = Math.max(0.3, Math.sqrt((0.7 * flaeche) / Math.max(1, zahl)));
  // Knoten: Punkte in gemischter Reihenfolge, angenommen, wenn kein Knoten näher als ρ liegt,
  // der nicht in die Gegenrichtung zeigt: Dünne Wände bekommen vorn und hinten eigene Knoten.
  // (Nur die Gegenrichtung zählt: Bei rauen Flächen, etwa nach dem Reparieren, kämen mit „schon
  // etwas andere Normale“ Tausende Knoten zusammen, und das Lösen bliebe hängen.)
  const reihe = benutzt.slice();
  let zufall = 12345;
  for (let i = reihe.length - 1; i > 0; i--) {
    zufall = (zufall * 1103515245 + 12345) >>> 0;
    const j = zufall % (i + 1);
    const t = reihe[i];
    reihe[i] = reihe[j];
    reihe[j] = t;
  }
  const zelle = (x: number) => Math.floor(x / rho);
  const raster = new Map<string, number[]>();
  const knotenPunkt: number[] = [];
  const rho2 = rho * rho;
  const frei = (v: number): boolean => {
    const x = pos[v * 3];
    const y = pos[v * 3 + 1];
    const z = pos[v * 3 + 2];
    const cx = zelle(x);
    const cy = zelle(y);
    const cz = zelle(z);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++) {
          const liste = raster.get(`${cx + i},${cy + j},${cz + k}`);
          if (!liste) continue;
          for (const u of liste) {
            const d = (pos[u * 3] - x) ** 2 + (pos[u * 3 + 1] - y) ** 2 + (pos[u * 3 + 2] - z) ** 2;
            if (d >= rho2) continue;
            if (normale[u * 3] * normale[v * 3] + normale[u * 3 + 1] * normale[v * 3 + 1] + normale[u * 3 + 2] * normale[v * 3 + 2] > -0.5) return false;
          }
        }
    return true;
  };
  const aufnehmen = (v: number) => {
    const s = `${zelle(pos[v * 3])},${zelle(pos[v * 3 + 1])},${zelle(pos[v * 3 + 2])}`;
    const l = raster.get(s);
    if (l) l.push(v);
    else raster.set(s, [v]);
    knotenPunkt.push(v);
  };
  for (const v of reihe) if (frei(v)) aufnehmen(v);
  // Jeder Punkt gehört dem Knoten, der entlang der Fläche am nächsten ist (mehrere Quellen)
  const besitzer = new Int32Array(nP).fill(-1);
  const weg = new Float64Array(nP).fill(Infinity);
  const fertig = new Uint8Array(nP);
  const laufen = (start: number[]) => {
    const h = new Schlange();
    for (const j of start) {
      const v = knotenPunkt[j];
      weg[v] = 0;
      besitzer[v] = j;
      h.rein(v, 0);
    }
    while (h.laenge) {
      const [v, d] = h.raus();
      if (fertig[v] || d > weg[v]) continue;
      fertig[v] = 1;
      for (let q = anfang[v]; q < anfang[v + 1]; q++) {
        const u = nb[q];
        if (fertig[u]) continue;
        const nd = d + Math.hypot(pos[u * 3] - pos[v * 3], pos[u * 3 + 1] - pos[v * 3 + 1], pos[u * 3 + 2] - pos[v * 3 + 2]);
        if (nd < weg[u]) {
          weg[u] = nd;
          besitzer[u] = besitzer[v];
          h.rein(u, nd);
        }
      }
    }
  };
  laufen(knotenPunkt.map((_, j) => j));
  // Inseln ohne eigenen Knoten (der Knoten nebenan liegt auf einem anderen Stück): eigener Knoten
  for (const v of benutzt) {
    if (besitzer[v] >= 0) continue;
    aufnehmen(v);
    laufen([knotenPunkt.length - 1]);
  }
  const K = knotenPunkt.length;
  const knoten = new Float64Array(K * 3);
  knotenPunkt.forEach((v, j) => {
    for (let k = 0; k < 3; k++) knoten[j * 3 + k] = pos[v * 3 + k];
  });
  // Kanten: Knoten, deren Gebiete aneinanderstoßen
  const nachbarMengen: Set<number>[] = Array.from({ length: K }, () => new Set<number>());
  for (const v of benutzt) {
    const a = besitzer[v];
    for (let q = anfang[v]; q < anfang[v + 1]; q++) {
      const b = besitzer[nb[q]];
      if (b !== a && b >= 0) {
        nachbarMengen[a].add(b);
        nachbarMengen[b].add(a);
      }
    }
  }
  const nachbarn = nachbarMengen.map((s) => [...s]);
  // Gewichte je Punkt: der eigene Knoten und seine Nachbarn, die vier nächsten (Sumner et al.)
  const n = benutzt.length;
  const punkte = Int32Array.from(benutzt);
  const wahl = new Int32Array(n * JE).fill(-1);
  const gewicht = new Float64Array(n * JE);
  const ruhe = new Float64Array(n * 3);
  const kandidat: { j: number; d: number }[] = [];
  for (let i = 0; i < n; i++) {
    const v = benutzt[i];
    const x = pos[v * 3];
    const y = pos[v * 3 + 1];
    const z = pos[v * 3 + 2];
    ruhe[i * 3] = x;
    ruhe[i * 3 + 1] = y;
    ruhe[i * 3 + 2] = z;
    const eigen = besitzer[v];
    kandidat.length = 0;
    for (const j of [eigen, ...nachbarn[eigen]]) kandidat.push({ j, d: Math.hypot(knoten[j * 3] - x, knoten[j * 3 + 1] - y, knoten[j * 3 + 2] - z) });
    kandidat.sort((a, b) => a.d - b.d);
    const m = Math.min(JE, kandidat.length);
    const dmax = kandidat.length > JE ? kandidat[JE].d : kandidat[m - 1].d * 1.5 + rho * 0.5;
    let summe = 0;
    for (let k = 0; k < m; k++) {
      const w = dmax > 0 ? (1 - kandidat[k].d / dmax) ** 2 : 0;
      wahl[i * JE + k] = kandidat[k].j;
      gewicht[i * JE + k] = w;
      summe += w;
    }
    if (summe <= 1e-12) {
      wahl[i * JE] = eigen;
      gewicht[i * JE] = 1;
      for (let k = 1; k < JE; k++) gewicht[i * JE + k] = 0;
    } else for (let k = 0; k < m; k++) gewicht[i * JE + k] /= summe;
  }
  return { knoten, knotenPunkt: Int32Array.from(knotenPunkt), nachbarn, punkte, wahl, gewicht, ruhe, besitzer, rho };
}

// ------------------------------------------------------------ Drehung aus 3×3 (Kabsch)

/** Eigenwerte und -vektoren einer symmetrischen 3×3-Matrix (Jacobi); Spalten von V, absteigend */
function eigen3(a: number[]): { w: number[]; v: number[][] } {
  const m = [
    [a[0], a[1], a[2]],
    [a[3], a[4], a[5]],
    [a[6], a[7], a[8]],
  ];
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 12; sweep++) {
    const aus = Math.abs(m[0][1]) + Math.abs(m[0][2]) + Math.abs(m[1][2]);
    if (aus < 1e-14 * (Math.abs(m[0][0]) + Math.abs(m[1][1]) + Math.abs(m[2][2]) + 1e-300)) break;
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ]) {
      if (Math.abs(m[p][q]) < 1e-300) continue;
      const theta = (m[q][q] - m[p][p]) / (2 * m[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let k = 0; k < 3; k++) {
        const mkp = m[k][p];
        const mkq = m[k][q];
        m[k][p] = c * mkp - s * mkq;
        m[k][q] = s * mkp + c * mkq;
      }
      for (let k = 0; k < 3; k++) {
        const mpk = m[p][k];
        const mqk = m[q][k];
        m[p][k] = c * mpk - s * mqk;
        m[q][k] = s * mpk + c * mqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p];
        const vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq;
        v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  const ordnung = [0, 1, 2].sort((i, j) => m[j][j] - m[i][i]);
  return { w: ordnung.map((i) => m[i][i]), v: ordnung.map((i) => [v[0][i], v[1][i], v[2][i]]) };
}

const kreuz = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const laenge = (a: number[]) => Math.hypot(a[0], a[1], a[2]);

/**
 * Beste Drehung R (Zeilenweise, 9 Zahlen) mit R·e ≈ e' für H = Σ e·e'ᵀ (Kabsch). Auch für flache
 * oder linienförmige Nachbarschaften (dann wird sinnvoll ergänzt), immer det R = +1.
 */
export function besteDrehung(H: number[], aus: Float64Array, o: number) {
  // HᵀH
  const M = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) M[i * 3 + j] += H[k * 3 + i] * H[k * 3 + j];
  const { w, v } = eigen3(M);
  const Hv = (x: number[]) => [H[0] * x[0] + H[1] * x[1] + H[2] * x[2], H[3] * x[0] + H[4] * x[1] + H[5] * x[2], H[6] * x[0] + H[7] * x[1] + H[8] * x[2]];
  const s0 = Math.sqrt(Math.max(0, w[0]));
  if (s0 < 1e-12) {
    aus.set([1, 0, 0, 0, 1, 0, 0, 0, 1], o);
    return;
  }
  const v0 = v[0];
  let u0 = Hv(v0);
  const l0 = laenge(u0);
  u0 = u0.map((x) => x / l0);
  let v1 = v[1];
  let u1 = Hv(v1);
  const pr = u1[0] * u0[0] + u1[1] * u0[1] + u1[2] * u0[2];
  u1 = [u1[0] - pr * u0[0], u1[1] - pr * u0[1], u1[2] - pr * u0[2]];
  let l1 = laenge(u1);
  if (l1 < 1e-9 * l0) {
    // nur eine Richtung bekannt: kleinste Drehung, die v0 auf u0 bringt, nimmt v1 mit
    const c = v0[0] * u0[0] + v0[1] * u0[1] + v0[2] * u0[2];
    const ax = kreuz(v0, u0);
    const sn = laenge(ax);
    if (sn < 1e-12) {
      // gleich oder genau entgegen (dann eine halbe Drehung um v1): v1 bleibt
      u1 = v1.slice();
    } else {
      const k = ax.map((x) => x / sn);
      const kv = kreuz(k, v1);
      const kd = k[0] * v1[0] + k[1] * v1[1] + k[2] * v1[2];
      u1 = [0, 1, 2].map((i) => v1[i] * c + kv[i] * sn + k[i] * kd * (1 - c));
    }
    l1 = laenge(u1);
  }
  u1 = u1.map((x) => x / l1);
  // v1 genau senkrecht auf v0, beide Dreibeine rechtshändig
  const pv = v1[0] * v0[0] + v1[1] * v0[1] + v1[2] * v0[2];
  v1 = [v1[0] - pv * v0[0], v1[1] - pv * v0[1], v1[2] - pv * v0[2]];
  const lv = laenge(v1) || 1;
  v1 = v1.map((x) => x / lv);
  const v2 = kreuz(v0, v1);
  const u2 = kreuz(u0, u1);
  // u_i liegen in der Ruhelage, v_i in der Biegung: R = Σ v_i u_iᵀ bildet Ruhe auf Biegung ab
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) aus[o + i * 3 + j] = v0[i] * u0[j] + v1[i] * u1[j] + v2[i] * u2[j];
}

// ------------------------------------------------------------ Lösen

/** Laufende Biegung: Knotenlagen und -drehungen, Nadeln als feste Knoten */
/**
 * Wo ein Stück von selbst stehen bleibt (unsichtbare Nadeln), je zusammenhängendem Stück:
 * Steht es auf der Platte (Höhe `unten`), halten die Knoten bis `mm` darüber. Schwebt es (liegt es
 * etwa auf einem anderen Teil), hält seine Unterseite: die Knoten bis `mm` über seinem tiefsten,
 * bei einem runden Fuß (weniger als drei) auch deren Nachbarn, damit sich nichts darum dreht.
 * Ergebnis: Knoten → Höhe, bis zu der die Netzpunkte dort genau stehen bleiben.
 */
export function sockelFinden(g: Graph, unten: number, mm: number): Map<number, number> {
  const { knoten, nachbarn } = g;
  const K = knoten.length / 3;
  const aus = new Map<number, number>();
  const gesehen = new Uint8Array(K);
  for (let s = 0; s < K; s++) {
    if (gesehen[s]) continue;
    const stueck = [s];
    gesehen[s] = 1;
    let tiefst = Infinity;
    for (let q = 0; q < stueck.length; q++) {
      const a = stueck[q];
      tiefst = Math.min(tiefst, knoten[a * 3 + 2]);
      for (const b of nachbarn[a])
        if (!gesehen[b]) {
          gesehen[b] = 1;
          stueck.push(b);
        }
    }
    const grenze = tiefst < unten + mm ? unten + mm : tiefst + mm;
    const fuss = stueck.filter((j) => knoten[j * 3 + 2] < grenze);
    for (const j of fuss) aus.set(j, grenze);
    if (tiefst >= unten + mm && fuss.length < 3) for (const j of fuss) for (const k of nachbarn[j]) aus.set(k, grenze);
  }
  return aus;
}

export class Biegung {
  readonly g: Graph;
  /** aktuelle Lage je Knoten */
  readonly lage: Float64Array;
  /** aktuelle Drehung je Knoten (9 Zahlen, zeilenweise) */
  readonly dreh: Float64Array;
  private ziele = new Map<number, V3>();
  private festSchluessel = '';
  /** frei: Knoten, die sich bewegen; stelle[j] = Stelle in `frei`, −1 = fest */
  private frei: number[] = [];
  private stelle: Int32Array;
  private chol: Float64Array | null = null;
  private fest = new Set<number>();
  /** Stück (zusammenhängend) je Knoten */
  private stueck: Int32Array;
  /** Knoten, deren Drehung festgehalten wird (haltende Nadeln, Boden): dort bleibt die Richtung */
  private drehFest = new Set<number>();

  constructor(g: Graph) {
    this.g = g;
    const K = g.knoten.length / 3;
    this.lage = g.knoten.slice();
    this.dreh = new Float64Array(K * 9);
    for (let j = 0; j < K; j++) this.dreh.set([1, 0, 0, 0, 1, 0, 0, 0, 1], j * 9);
    this.stelle = new Int32Array(K).fill(-1);
    this.stueck = new Int32Array(K).fill(-1);
    let s = 0;
    for (let j = 0; j < K; j++) {
      if (this.stueck[j] >= 0) continue;
      const liste = [j];
      this.stueck[j] = s;
      for (let q = 0; q < liste.length; q++)
        for (const b of g.nachbarn[liste[q]])
          if (this.stueck[b] < 0) {
            this.stueck[b] = s;
            liste.push(b);
          }
      s++;
    }
  }

  get knotenZahl() {
    return this.g.knoten.length / 3;
  }

  /**
   * Nadeln setzen: Knoten → Ziel. Ändert sich, welche Knoten fest sind, wird neu zerlegt.
   * `drehFest`: Knoten, die auch ihre Richtung behalten (eine haltende Nadel hält so das Stück um
   * sich herum fest, statt dass es sich um sie dreht). Ihre Drehung bleibt, wie sie gerade ist.
   */
  nadelnSetzen(ziele: Map<number, V3>, drehFest: Iterable<number> = []) {
    this.ziele = new Map(ziele);
    this.drehFest = new Set(drehFest);
    const schluessel = [...ziele.keys()].sort((a, b) => a - b).join(',');
    if (schluessel !== this.festSchluessel || !this.chol) {
      this.festSchluessel = schluessel;
      this.zerlegen();
    }
  }

  /**
   * Nadeln und Boden setzen, wie man sie beim Biegen braucht: Der Boden (unsichtbare Nadeln) hält
   * Lage und Richtung. Jede Nadel außer `ziehend` (an der gerade gezogen wird) hält ebenso ihre
   * Richtung und die Knoten rundherum (HALTE_RINGE Ringe) dort, wo sie gerade sind. Sonst dreht
   * sich das Stück um eine haltende Nadel wie um einen Nagel, statt sich zu biegen.
   */
  halten(nadeln: Map<number, V3>, ziehend: number | null, boden: Map<number, V3> = new Map()) {
    // Boden nur in Stücken mit Nadel (die übrigen bleiben ohnehin, wo sie sind, und rechnen nicht mit)
    const mitNadel = new Set<number>();
    for (const j of nadeln.keys()) mitNadel.add(this.stueck[j]);
    const ziele = new Map<number, V3>();
    const drehFest = new Set<number>();
    for (const [j, z] of boden)
      if (mitNadel.has(this.stueck[j])) {
        ziele.set(j, z);
        drehFest.add(j);
      }
    for (const [j, z] of nadeln) ziele.set(j, z);
    for (const j of nadeln.keys()) {
      if (j === ziehend) continue;
      drehFest.add(j);
      let rand = [j];
      for (let r = 0; r < HALTE_RINGE; r++) {
        const naechster: number[] = [];
        for (const a of rand)
          for (const k of this.g.nachbarn[a])
            if (!ziele.has(k)) {
              ziele.set(k, [this.lage[k * 3], this.lage[k * 3 + 1], this.lage[k * 3 + 2]]);
              drehFest.add(k);
              naechster.push(k);
            }
        rand = naechster;
      }
    }
    this.nadelnSetzen(ziele, drehFest);
  }

  /** Welche Knoten fest sind, und das Gleichungssystem für die freien zerlegen (Cholesky) */
  private zerlegen() {
    const { nachbarn } = this.g;
    const K = this.knotenZahl;
    // Stücke ohne Nadel bleiben, wo sie sind
    const fest = new Set<number>(this.ziele.keys());
    const stueck = new Int32Array(K).fill(-1);
    let s = 0;
    for (let j = 0; j < K; j++) {
      if (stueck[j] >= 0) continue;
      const liste = [j];
      stueck[j] = s;
      let mitNadel = false;
      for (let q = 0; q < liste.length; q++) {
        const a = liste[q];
        if (this.ziele.has(a)) mitNadel = true;
        for (const b of nachbarn[a])
          if (stueck[b] < 0) {
            stueck[b] = s;
            liste.push(b);
          }
      }
      if (!mitNadel) for (const a of liste) fest.add(a);
      s++;
    }
    this.fest = fest;
    this.frei = [];
    this.stelle.fill(-1);
    for (let j = 0; j < K; j++)
      if (!fest.has(j)) {
        this.stelle[j] = this.frei.length;
        this.frei.push(j);
      }
    const n = this.frei.length;
    if (n === 0) {
      this.chol = new Float64Array(0);
      return;
    }
    // L_ff (Grad auf der Diagonale, −1 je freiem Nachbarn), dicht; dann Cholesky L·Lᵀ
    const A = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      const j = this.frei[i];
      A[i * n + i] = nachbarn[j].length;
      for (const k of nachbarn[j]) {
        const sk = this.stelle[k];
        if (sk >= 0) A[i * n + sk] -= 1;
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j <= i; j++) {
        let sum = A[i * n + j];
        for (let k = 0; k < j; k++) sum -= A[i * n + k] * A[j * n + k];
        if (i === j) A[i * n + i] = Math.sqrt(Math.max(sum, 1e-12));
        else A[i * n + j] = sum / A[j * n + j];
      }
      for (let j = i + 1; j < n; j++) A[i * n + j] = 0;
    }
    this.chol = A;
  }

  /** `runden` Schritte „so starr wie möglich“ (warm gestartet von der letzten Lage) */
  loesen(runden = 6) {
    const { knoten: g0, nachbarn } = this.g;
    const K = this.knotenZahl;
    const L = this.chol;
    if (!L) return;
    const p = this.lage;
    const R = this.dreh;
    // feste Knoten: Nadeln aufs Ziel, Stücke ohne Nadel bleiben
    for (const j of this.fest) {
      const z = this.ziele.get(j);
      if (z) for (let k = 0; k < 3; k++) p[j * 3 + k] = z[k];
    }
    const n = this.frei.length;
    const b = new Float64Array(n * 3);
    const y = new Float64Array(n);
    const H = new Array(9);
    // zuerst die Lagen mit den bisherigen Drehungen (eine einzelne Nadel verschiebt so genau,
    // ohne dass sich das Stück um die Nadel verdreht), dann die Drehungen dazu
    const lagen = () => {
      // neue Lagen: L_ff x = Σ ½(R_j + R_k)(g_j − g_k) + feste Nachbarn
      b.fill(0);
      for (let i = 0; i < n; i++) {
        const j = this.frei[i];
        for (const k of nachbarn[j]) {
          const ex = g0[j * 3] - g0[k * 3];
          const ey = g0[j * 3 + 1] - g0[k * 3 + 1];
          const ez = g0[j * 3 + 2] - g0[k * 3 + 2];
          for (let r = 0; r < 3; r++) {
            const a = (R[j * 9 + r * 3] + R[k * 9 + r * 3]) * 0.5;
            const c = (R[j * 9 + r * 3 + 1] + R[k * 9 + r * 3 + 1]) * 0.5;
            const d = (R[j * 9 + r * 3 + 2] + R[k * 9 + r * 3 + 2]) * 0.5;
            b[i * 3 + r] += a * ex + c * ey + d * ez;
          }
          if (this.stelle[k] < 0) for (let r = 0; r < 3; r++) b[i * 3 + r] += p[k * 3 + r];
        }
      }
      for (let r = 0; r < 3; r++) {
        // L y = b
        for (let i = 0; i < n; i++) {
          let s = b[i * 3 + r];
          for (let k = 0; k < i; k++) s -= L[i * n + k] * y[k];
          y[i] = s / L[i * n + i];
        }
        // Lᵀ x = y
        for (let i = n - 1; i >= 0; i--) {
          let s = y[i];
          for (let k = i + 1; k < n; k++) s -= L[k * n + i] * y[k];
          y[i] = s / L[i * n + i];
        }
        for (let i = 0; i < n; i++) p[this.frei[i] * 3 + r] = y[i];
      }
    };
    const drehungen = () => {
      // beste Drehung je Knoten
      for (let j = 0; j < K; j++) {
        if (nachbarn[j].length === 0 || this.drehFest.has(j)) continue;
        H.fill(0);
        for (const k of nachbarn[j]) {
          const ex = g0[j * 3] - g0[k * 3];
          const ey = g0[j * 3 + 1] - g0[k * 3 + 1];
          const ez = g0[j * 3 + 2] - g0[k * 3 + 2];
          const fx = p[j * 3] - p[k * 3];
          const fy = p[j * 3 + 1] - p[k * 3 + 1];
          const fz = p[j * 3 + 2] - p[k * 3 + 2];
          H[0] += ex * fx;
          H[1] += ex * fy;
          H[2] += ex * fz;
          H[3] += ey * fx;
          H[4] += ey * fy;
          H[5] += ey * fz;
          H[6] += ez * fx;
          H[7] += ez * fy;
          H[8] += ez * fz;
        }
        besteDrehung(H, R, j * 9);
      }
    };
    for (let runde = 0; runde < runden; runde++) {
      if (n > 0) lagen();
      drehungen();
      if (n === 0) break;
    }
  }

  /** Lage der Netzpunkte (Stelle in g.punkte) nach der Biegung */
  punkteRechnen(aus: Float64Array) {
    const { ruhe, wahl, gewicht, knoten: g0 } = this.g;
    const p = this.lage;
    const R = this.dreh;
    const n = this.g.punkte.length;
    for (let i = 0; i < n; i++) {
      const x = ruhe[i * 3];
      const y = ruhe[i * 3 + 1];
      const z = ruhe[i * 3 + 2];
      let ax = 0;
      let ay = 0;
      let az = 0;
      for (let k = 0; k < JE; k++) {
        const j = wahl[i * JE + k];
        if (j < 0) break;
        const w = gewicht[i * JE + k];
        if (w === 0) continue;
        const dx = x - g0[j * 3];
        const dy = y - g0[j * 3 + 1];
        const dz = z - g0[j * 3 + 2];
        const o = j * 9;
        ax += w * (R[o] * dx + R[o + 1] * dy + R[o + 2] * dz + p[j * 3]);
        ay += w * (R[o + 3] * dx + R[o + 4] * dy + R[o + 5] * dz + p[j * 3 + 1]);
        az += w * (R[o + 6] * dx + R[o + 7] * dy + R[o + 8] * dz + p[j * 3 + 2]);
      }
      aus[i * 3] = ax;
      aus[i * 3 + 1] = ay;
      aus[i * 3 + 2] = az;
    }
  }

  /**
   * Drehung je Netzpunkt (gewichtetes Mittel der Knoten-Drehungen, 9 Zahlen) an der Stelle
   * `punkt · 9` in `aus`: für die schnelle Vorschau der Normalen beim Ziehen.
   */
  drehungenRechnen(aus: Float32Array) {
    const { wahl, gewicht, punkte } = this.g;
    const R = this.dreh;
    for (let i = 0; i < punkte.length; i++) {
      const o = punkte[i] * 9;
      for (let q = 0; q < 9; q++) aus[o + q] = 0;
      for (let k = 0; k < JE; k++) {
        const j = wahl[i * JE + k];
        if (j < 0) break;
        const w = gewicht[i * JE + k];
        for (let q = 0; q < 9; q++) aus[o + q] += w * R[j * 9 + q];
      }
    }
  }
}
