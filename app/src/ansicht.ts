// 3D-Ansicht mit three.js: Druckplatte, Modell mit Farbe je Dreieck, Drehen/Zoomen.
// Koordinaten wie im Slicer: z zeigt nach oben, Millimeter, Plattenecke vorne links = (0, 0).
//
// Je Teil gibt es drei Netze:
// - basis: alle Dreiecke einfarbig (fein unterteilte in ihrer Hauptfarbe, etwas nach hinten
//   versetzt, damit an T-Stößen der Teildreiecke keine Löcher durchscheinen)
// - stücke: die Teildreiecke der fein unterteilten Dreiecke, in Gruppen fester Größe,
//   davor gezeichnet; beim Malen werden nur die betroffenen Gruppen neu gebaut
// - pick: unsichtbar, mit Suchbaum (BVH) zum Treffen mit der Maus und für den Pinsel

import * as THREE from 'three';
import { imWeb } from './bruecke.ts';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree, INTERSECTED, MeshBVH } from 'three-mesh-bvh';
import { blaetter, flaechen as baumFlaechen, type Ecke } from './baum.ts';
import type { TeilBemalung } from './bemalung.ts';
import {
  dreiEbenen,
  ebeneFlaechen,
  FANG_NAMEN,
  SPUR_MERKEN_MS,
  spurLinien,
  FANG_PX,
  FANG_STANDARD,
  kantenUndEcken,
  naechsterAufGerade,
  naechsterAufStrecke,
  zweiEbenen,
  type Fangart,
  type FangWahl,
  type V3 as FangV3,
} from './fang.ts';
import { eckwinkel, KNICKWINKEL, type Aenderung, type Formung } from './formen.ts';
import type { ModellDaten } from './modell.ts';
import { besteSicht, type Sichtprobe } from './pruefung.ts';

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

/**
 * Dreiecke je Gruppe der fein unterteilten Anzeige. Kleine Gruppen sind beim Malen schnell neu
 * gebaut, jede kostet aber beim Zeichnen Zeit (12.000 Gruppen: 42 ms je Bild). Große Modelle
 * bekommen deshalb größere Gruppen, höchstens etwa GRUPPEN_MAX.
 */
const STUECK_MIN = 256;
const GRUPPEN_MAX = 1500;
const stueckGroesse = (dreiecke: number) => Math.max(STUECK_MIN, Math.ceil(dreiecke / GRUPPEN_MAX));
const GRAU = new THREE.Color(0xc8c8c8);

export type Blickrichtung = 'iso' | 'vorne' | 'hinten' | 'oben' | 'links' | 'rechts';

const RICHTUNGEN: Record<Blickrichtung, THREE.Vector3> = {
  iso: new THREE.Vector3(0.55, -1, 0.75),
  vorne: new THREE.Vector3(0, -1, 0.0001),
  hinten: new THREE.Vector3(0, 1, 0.0001),
  oben: new THREE.Vector3(0, -0.0001, 1),
  links: new THREE.Vector3(-1, 0, 0.0001),
  rechts: new THREE.Vector3(1, 0, 0.0001),
};

export interface Anzeige {
  /** Fläche je Filament in mm² (Index = Filamentnummer − 1) */
  flaeche: number[];
  groesse: THREE.Vector3;
  dreiecke: number;
  objekte: { nr: number; name: string; dreiecke: number; filamente: number[] }[];
}

export interface Netzeintrag {
  tb: TeilBemalung;
  objektNr: number;
  basis: THREE.Mesh;
  pick: THREE.Mesh;
  bvh: MeshBVH;
  /** Fläche je Dreieck in mm² */
  flaeche: Float32Array;
  /** Dreiecke je Gruppe in `stuecke` */
  stueck: number;
  /** Gruppe → Netz mit den Teildreiecken */
  stuecke: Map<number, THREE.Mesh>;
  /** Formen: das Teil zeigt die Puffer dieser Formung (mit Platz für neue Dreiecke) */
  form: Formung | null;
  /** Pufferstand der Formung beim Verbinden */
  formPuffer: number;
  /** Platz für so viele Dreiecke in der Anzeige */
  kap: number;
  /** Formen: so viele Dreiecke kennt der Suchbaum; neuere stehen im Zusatz-Suchbaum */
  bvhD: number;
  /** Formen: Blatt des Suchbaums je Dreieck und Eltern je Knoten (zum gezielten Nachmessen) */
  blatt: Int32Array | null;
  eltern: Int32Array | null;
  /** Formen: kleiner Suchbaum über die Dreiecke ab `bvhD` (während eines Zugs) */
  zusatz: { geo: THREE.BufferGeometry; bvh: MeshBVH; bis: number } | null;
}

/**
 * Griff am Rahmen der Auswahl (Werkzeug „Objekt“). Größe: Seite x/y, oben z oder Ecke (gleichmäßig).
 * Verschieben: „hoehe“ über der Auswahl schiebt hoch oder runter.
 */
export interface Griff {
  art: 'x' | 'y' | 'z' | 'ecke' | 'hoehe';
  /** Lage des Griffs beim Anfassen (Teil-Koordinaten) */
  punkt: THREE.Vector3;
  /** Daran wird gemessen, wie weit gezogen ist (Mitte bzw. Mitte unten) */
  mass: THREE.Vector3;
}

export interface Treffer {
  e: Netzeintrag;
  /** Dreiecksnummer im Teil */
  d: number;
  /** Trefferpunkt in Teil-Koordinaten (wie die Punkte des Modells) */
  punkt: THREE.Vector3;
  /** Flächennormale in Teil-Koordinaten */
  normale: THREE.Vector3;
}

/** Treffer, der an einer Ecke, Kante, am Umriss oder auf der Fläche eingerastet ist */
export interface Fang extends Treffer {
  art: Fangart;
}

/** Öffnungswinkel der Kamera: 3D mit Perspektive, 2D fast parallel (wie in CAD) */
const FOV_3D = 35;
const FOV_2D = 1;

export type Zeigerart = 'kreis' | 'kugel' | 'dreieck' | 'quadrat';

/** Punkt auf dem Bildschirm (clientX/clientY) */
export interface Bildpunkt {
  x: number;
  y: number;
}

/** Vorübergehend andere Farben (Vorschau beim Füllen) */
interface Vorschau {
  e: Netzeintrag;
  farbe: THREE.Color;
  ganz: Iterable<number>;
  teile: Map<number, Set<number>>;
}

export class Ansicht {
  private renderer: THREE.WebGLRenderer;
  private szene = new THREE.Scene();
  readonly kamera: THREE.PerspectiveCamera;
  readonly steuerung: OrbitControls;
  private platte = new THREE.Group();
  private modellGruppe = new THREE.Group();
  private kantenMaterial = new THREE.MeshBasicMaterial({
    color: 0x000000,
    wireframe: true,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
  });
  private material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 4,
  });
  private stueckMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  private netze: Netzeintrag[] = [];
  private kantenAn = false;
  /** Schichten-Ansicht: Werte für den Shader beider Modell-Materialien (an, erste Schicht, weitere) */
  private schichtWerte = {
    uSchichtAn: { value: 0 },
    uSchichtH0: { value: 0.2 },
    uSchichtH: { value: 0.2 },
    uMarkeZ0: { value: -1 },
    uMarkeZ1: { value: -1 },
    uMarkeDunkel: { value: 1 },
    uUeberhang: { value: 0 },
  };
  /** Schichtringe: Umriss gewählter Schichten in ihren Druckfarben (Kinder der Teile, wandern mit) */
  private ringe: { e: Netzeintrag; linien: LineSegments2[] }[] = [];
  private ringMaterial = new LineMaterial({ vertexColors: true, linewidth: 4, worldUnits: false, depthWrite: false });
  private ringRandMaterial = new LineMaterial({ vertexColors: true, linewidth: 8.5, worldUnits: false, depthWrite: false });
  /** Was zuletzt als Ring gezeigt wurde (gleiche Schichten, gleiches Modell: nichts neu rechnen) */
  private ringSchluessel = '';
  /** Zählt Änderungen an Farben und Lage der Anzeige (Ringe neu rechnen) */
  private ringStand = 0;
  /** Höhenbereich je Block aus 256 Dreiecken einer Anzeige (schnell die Dreiecke einer Schicht finden) */
  private hoehenBloecke = new WeakMap<THREE.BufferGeometry, { stand: string; lo: Float32Array; hi: Float32Array }>();
  /** Farben der zuletzt gezeigten Schichten: je Schicht Filament → Länge des Umrisses in mm */
  ringFarben: Map<number, number>[] = [];
  private bett: [number, number] = [330, 320];
  private gerendert = false;
  private farben: THREE.Color[] = [];
  private vorschauDaten: Vorschau | null = null;
  private strahl = new THREE.Raycaster();

  // Pinsel-Zeiger
  private zeiger = new THREE.Group();
  private zeigerRing: THREE.Mesh;
  private zeigerFlaeche: THREE.Mesh;
  private zeigerKugel: THREE.Mesh;
  private zeigerBand: THREE.Mesh;
  /** Eckige Spitze: Quadrat senkrecht zur Blickrichtung (Rahmen + leichte Fläche) */
  private zeigerQuadrat: THREE.Mesh;
  private zeigerQuadratFlaeche: THREE.Mesh;

  // Schnitt-Entwurf: Ebene und Schnittlinien, bis geschnitten oder verworfen wird
  private entwurf = new THREE.Group();

  // Markierungen (Mini-Inseln), immer sichtbar, feste Größe auf dem Bildschirm
  private marken: THREE.Points | null = null;

  // Werkzeug „Bereich“: Klickpunkte und Linie (Entwurf), markierte Fläche mit Rand
  private bereichEntwurf = new THREE.Group();
  private bereichMarkiert = new THREE.Group();
  private bereichDaten: { e: Netzeintrag; f: Formung; rand: number[] } | null = null;
  // „Heile Stelle übertragen“: Umriss am Mauszeiger (hell) und Umriss der übertragenen Stelle (blass)
  private stempel = new THREE.Group();

  // Freier Schnitt: Punkte, Linie und durchscheinende Schnittwände
  private freiGruppe = new THREE.Group();
  /** Schichten reparieren: Umrisse der Schichten in der markierten Stelle */
  readonly stapel = new THREE.Group();
  // Werkzeug „Körper“: Vorschau der Standardform
  private koerper = new THREE.Group();
  // Werkzeug „Gitter“: Kasten mit Gitterlinien und Eckpunkten
  private gitter = new THREE.Group();
  private koerperMaterial = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0, flatShading: true, transparent: true });

  // Auseinanderziehen (Teile eines Objekts, z. B. nach dem Teilen)
  private auseinanderFaktor = 0;
  /** Objekte, die gerade auf der Platte gezogen werden (nur Anzeige, bis der Rechenkern es übernimmt) */
  private objektVersatz: { nrs: Set<number>; x: number; y: number; z: number } | null = null;
  /** Objekte, deren Größe gerade an einem Griff gezogen wird (nur Anzeige) */
  private objektSkala: { nrs: Set<number>; s: [number, number, number]; anker: THREE.Vector3 } | null = null;
  // Auswahl im Werkzeug „Objekt“: Rahmen um die gewählten Objekte, Griffe zum Größe-Ändern
  private auswahlGruppe = new THREE.Group();
  /** Messen: Linie und Punkte (Modell-Koordinaten, wie gezeigt) und das Schild mit dem Abstand */
  private messGruppe = new THREE.Group();
  private messPunkte: THREE.Vector3[] = [];
  private messSchild: HTMLDivElement;
  private messPunktMaterial = new THREE.PointsMaterial({ color: 0xffd60a, size: 9, sizeAttenuation: false, depthTest: false, depthWrite: false, transparent: true });
  private messLinieMaterial = new THREE.LineBasicMaterial({ color: 0xffd60a, depthTest: false, depthWrite: false, transparent: true });
  private auswahlNr: number[] = [];
  private griffeAn = false;
  /** Griff zum Hoch- und Runterschieben über der Auswahl (Objekt → Verschieben) */
  private hoeheAn = false;
  private griffGeo = new THREE.BoxGeometry(1, 1, 1);
  /** Doppelspitze (oben und unten spitz) für den Höhen-Griff */
  private hoeheGeo = new THREE.OctahedronGeometry(0.75).scale(1, 1, 2.2);
  private griffMaterial: Record<Griff['art'], THREE.MeshBasicMaterial> = {
    x: new THREE.MeshBasicMaterial({ color: 0xe5484d, depthTest: false, depthWrite: false, transparent: true, opacity: 1, fog: false }),
    y: new THREE.MeshBasicMaterial({ color: 0x30a46c, depthTest: false, depthWrite: false, transparent: true, opacity: 1, fog: false }),
    z: new THREE.MeshBasicMaterial({ color: 0x3e63dd, depthTest: false, depthWrite: false, transparent: true, opacity: 1, fog: false }),
    ecke: new THREE.MeshBasicMaterial({ color: 0x12a594, depthTest: false, depthWrite: false, transparent: true, opacity: 1, fog: false }),
    hoehe: new THREE.MeshBasicMaterial({ color: 0xffbe0b, depthTest: false, depthWrite: false, transparent: true, opacity: 1, fog: false }),
  };
  /** Versatz des Teils beim letzten Treffer (für den Zeiger) */
  private trefferVersatz = new THREE.Vector3();

  // Schnittansicht
  private schnittEbene = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  /** Was der Fang finden darf (Schalter unter dem Ansichtswürfel) */
  fangWahl: FangWahl = { ...FANG_STANDARD };
  private fangMarke: HTMLDivElement;
  /** 2D-Ansicht: fast parallele Projektion */
  private parallel = false;
  /** Wird nach jedem Bild aufgerufen (Ansichtswürfel) */
  beimZeichnen: (() => void) | null = null;
  private drehung: number | null = null;
  private schnittTiefe: number | null = null;
  /** Aufbau: Modell nur bis zu dieser Höhe (Welt) zeigen, darüber weg; die Schnittfläche zeigt die Grundfarbe */
  private kappeZ: number | null = null;
  private kappeEbene = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  /** Innenseiten der Teile, solange gekappt ist (sehen von oben wie die gefüllte Schnittfläche aus) */
  private kappen: { e: Netzeintrag; netz: THREE.Mesh }[] = [];
  /** Zahl der Schnittebenen, mit der die Materialien zuletzt gebaut wurden */
  private ebenenZahl = 0;

  constructor(readonly behaelter: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    // Dreifache Auflösung (iPhone) sieht man kaum, sie kostet aber mehr als das Doppelte an Rechenzeit
    this.renderer.setPixelRatio(imWeb ? Math.min(window.devicePixelRatio, 2) : window.devicePixelRatio);
    this.renderer.localClippingEnabled = true;
    behaelter.appendChild(this.renderer.domElement);
    this.schichtShader(this.material);
    this.schichtShader(this.stueckMaterial);

    this.kamera = new THREE.PerspectiveCamera(FOV_3D, 1, 0.1, 10000);
    this.fangMarke = document.createElement('div');
    this.fangMarke.className = 'fang-marke';
    this.fangMarke.hidden = true;
    this.fangMarke.innerHTML = '<i></i><span></span>';
    document.body.appendChild(this.fangMarke);
    this.messSchild = document.createElement('div');
    this.messSchild.className = 'mess-schild';
    this.messSchild.hidden = true;
    document.body.appendChild(this.messSchild);
    // Licht wandert mit der Kamera, damit die Seite, auf die man schaut, immer hell ist
    const kopflicht = new THREE.DirectionalLight(0xffffff, 1.9);
    kopflicht.position.set(-0.4, 0.6, 1);
    this.kamera.add(kopflicht);
    this.szene.add(this.kamera);
    this.szene.add(new THREE.HemisphereLight(0xffffff, 0x2a2e37, 1.25));

    this.szene.add(this.platte);
    this.szene.add(this.modellGruppe);
    this.platteBauen(this.bett);

    // Zeiger: Ring + leichte Fläche (Kreis), Kugel, Band (Ring-Pinsel)
    const zeigerMaterial = (deckkraft: number) =>
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: deckkraft, depthWrite: false, side: THREE.DoubleSide });
    this.zeigerRing = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 48), zeigerMaterial(0.95));
    this.zeigerFlaeche = new THREE.Mesh(new THREE.CircleGeometry(0.92, 48), zeigerMaterial(0.25));
    this.zeigerKugel = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), zeigerMaterial(0.22));
    this.zeigerBand = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), zeigerMaterial(0.3));
    const rahmen = new THREE.Shape([new THREE.Vector2(-1, -1), new THREE.Vector2(1, -1), new THREE.Vector2(1, 1), new THREE.Vector2(-1, 1)]);
    rahmen.holes.push(new THREE.Path([new THREE.Vector2(-0.93, -0.93), new THREE.Vector2(-0.93, 0.93), new THREE.Vector2(0.93, 0.93), new THREE.Vector2(0.93, -0.93)]));
    this.zeigerQuadrat = new THREE.Mesh(new THREE.ShapeGeometry(rahmen), zeigerMaterial(0.95));
    this.zeigerQuadratFlaeche = new THREE.Mesh(new THREE.PlaneGeometry(1.86, 1.86), zeigerMaterial(0.16));
    for (const z of [this.zeigerRing, this.zeigerFlaeche, this.zeigerKugel, this.zeigerBand, this.zeigerQuadrat, this.zeigerQuadratFlaeche]) {
      z.renderOrder = 10;
      z.raycast = () => {};
      this.zeiger.add(z);
    }
    (this.zeigerRing.material as THREE.MeshBasicMaterial).depthTest = false;
    (this.zeigerQuadrat.material as THREE.MeshBasicMaterial).depthTest = false;
    (this.zeigerQuadratFlaeche.material as THREE.MeshBasicMaterial).depthTest = false;
    this.zeiger.visible = false;
    this.modellGruppe.add(this.zeiger, this.entwurf, this.bereichEntwurf, this.bereichMarkiert, this.koerper, this.gitter, this.stempel, this.auswahlGruppe, this.messGruppe, this.freiGruppe, this.stapel);

    this.steuerung = new OrbitControls(this.kamera, this.renderer.domElement);
    // Mittlere Taste dreht wie in Blender und vielen CAD-Programmen, in jedem Werkzeug (auch beim Malen über dem Modell)
    this.steuerung.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN };
    this.steuerung.zoomToCursor = true;
    this.steuerung.screenSpacePanning = true;
    this.steuerung.addEventListener('change', () => {
      if (this.parallel) this.nahFern();
      this.schnittAktualisieren();
      // Eine schnelle Maus meldet sich mehrmals je Bild; große Modelle sollen trotzdem nur einmal gezeichnet werden
      this.spaeterZeichnen();
    });

    this.renderer.domElement.addEventListener('dblclick', (e) => this.drehpunktBei(e.clientX, e.clientY));
    new ResizeObserver(() => this.groesseAnpassen()).observe(behaelter);
    this.groesseAnpassen();
    this.blick('iso', true);
  }

  get leinwand() {
    return this.renderer.domElement;
  }

  /** Markierten Bereich nicht einfärben (Einfach-Modus: Vorschläge sollen ohne Tönung zu sehen sein) */
  private bereichVersteckt = false;
  /** … aber seinen Rand als Linie zeigen (die Stelle ist über den Malrand hinaus gewachsen) */
  private bereichNurRand = false;
  bereichVerstecken(an: boolean, nurRand = false) {
    nurRand &&= an;
    if (this.bereichVersteckt === an && this.bereichNurRand === nurRand) return;
    this.bereichVersteckt = an;
    this.bereichNurRand = nurRand;
    this.bereichSichtbar();
    this.spaeterZeichnen();
  }

  private bereichSichtbar() {
    this.bereichMarkiert.visible = !this.bereichVersteckt || this.bereichNurRand;
    const [flaeche, linie] = this.bereichMarkiert.children as (THREE.Mesh | THREE.LineSegments)[];
    if (!flaeche) return;
    flaeche.visible = !this.bereichVersteckt;
    // Ohne Tönung daneben muss die Linie auch auf weißen Modellen zu sehen sein
    (linie.material as THREE.LineBasicMaterial).color.set(this.bereichNurRand ? BEREICH_FARBE : 0xffffff);
  }

  /** Zeiger, Bereich und Stempel-Umriss aus- oder einblenden (für Vorschaubildchen) */
  hilfenZeigen(an: boolean) {
    this.zeiger.visible = an;
    if (an) this.bereichSichtbar();
    else this.bereichMarkiert.visible = false;
    this.bereichEntwurf.visible = an;
    this.stempel.visible = an;
    if (this.maengel) this.maengel.visible = an;
  }

  private groesseAnpassen() {
    const { clientWidth: b, clientHeight: h } = this.behaelter;
    if (b === 0 || h === 0) return;
    this.renderer.setSize(b, h, false);
    this.ringMaterial.resolution.set(b, h);
    this.ringRandMaterial.resolution.set(b, h);
    this.kamera.aspect = b / h;
    this.kamera.updateProjectionMatrix();
    this.zeichnen();
  }

  private zeichnenAngefordert = false;

  zeichnen() {
    this.renderer.render(this.szene, this.kamera);
    this.gerendert = true;
    this.messSchildSetzen();
    this.beimZeichnen?.();
  }

  /** Zeichnet beim nächsten Bild (mehrere Änderungen werden zusammengefasst) */
  spaeterZeichnen() {
    if (this.zeichnenAngefordert) return;
    this.zeichnenAngefordert = true;
    requestAnimationFrame(() => {
      this.zeichnenAngefordert = false;
      this.zeichnen();
    });
  }

  get bereit() {
    return this.gerendert;
  }

  // ------------------------------------------------------------ Druckplatte

  /** Helles Aussehen: Druckplatte und Auswahlrahmen in hellen Farben */
  private hell = false;

  themaSetzen(hell: boolean) {
    if (this.hell === hell) return;
    this.hell = hell;
    this.platteBauen(this.bett);
    this.auswahlBauen();
    this.zeichnen();
  }

  private platteBauen([b, t]: [number, number]) {
    this.platte.clear();
    const flaeche = new THREE.Mesh(
      new THREE.PlaneGeometry(b, t),
      new THREE.MeshBasicMaterial({ color: this.hell ? 0xdfe3ea : 0x23272f, transparent: true, opacity: this.hell ? 0.95 : 0.85, depthWrite: false }),
    );
    flaeche.position.set(b / 2, t / 2, -0.05);
    flaeche.renderOrder = -1;
    this.platte.add(flaeche);

    const fein: number[] = [];
    const grob: number[] = [];
    for (let x = 0; x <= b + 0.01; x += 10) (x % 50 === 0 ? grob : fein).push(x, 0, 0, x, t, 0);
    for (let y = 0; y <= t + 0.01; y += 10) (y % 50 === 0 ? grob : fein).push(0, y, 0, b, y, 0);
    const linien = (punkte: number[], farbe: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(punkte, 3));
      return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: farbe }));
    };
    this.platte.add(linien(fein, this.hell ? 0xcdd2da : 0x2f343d));
    this.platte.add(linien(grob, this.hell ? 0xb6bdc8 : 0x3c424e));
    this.platte.add(linien([0, 0, 0, b, 0, 0, b, 0, 0, b, t, 0, b, t, 0, 0, t, 0, 0, t, 0, 0, 0, 0], this.hell ? 0x8a93a1 : 0x5a616e));
    // Markierung vorne, damit man sieht, wo „vorne“ ist
    this.platte.add(linien([b / 2 - 15, -4, 0, b / 2 + 15, -4, 0], 0x3fbf7f));
  }

  platteZeigen(an: boolean) {
    this.platte.visible = an;
    this.zeichnen();
  }

  // ------------------------------------------------------------ Modell

  /** Zeigt das Modell (eine Platte). `kameraBehalten`: nach Teilen/Rückgängig nicht neu ausrichten */
  zeige(modell: ModellDaten, bemalung: TeilBemalung[], platteNr: number, farben: string[], kameraBehalten = false): Anzeige {
    this.objektVersatz = null;
    this.objektSkala = null;
    this.messungSetzen([]);
    this.vorschauDaten = null;
    for (const e of this.netze) {
      e.basis.geometry.dispose();
      e.pick.geometry.disposeBoundsTree?.();
      e.pick.geometry.dispose();
      e.zusatz?.geo.dispose();
      for (const s of e.stuecke.values()) s.geometry.dispose();
    }
    this.ringeWeg();
    this.ringSchluessel = '';
    this.ringStand++;
    this.ringFarben = [];
    this.kappenWeg();
    this.kappeZ = null;
    this.ebenenSetzen();
    this.schichtWerte.uMarkeZ0.value = -1;
    this.schichtWerte.uMarkeZ1.value = -1;
    this.schichtWerte.uMarkeDunkel.value = 1;
    this.netze = [];
    this.modellGruppe.clear();
    this.entwurfZeigen(null);
    this.bereichEntwurfZeigen(null);
    this.bereichZeigen(null);
    this.stempelZeigen(null);
    this.modellGruppe.add(this.zeiger, this.entwurf, this.bereichEntwurf, this.bereichMarkiert, this.koerper, this.gitter, this.stempel, this.auswahlGruppe, this.messGruppe, this.freiGruppe, this.stapel);
    this.marken = null;

    const bett = modell.kopf.bett;
    if (bett[0] !== this.bett[0] || bett[1] !== this.bett[1]) {
      this.bett = bett;
      this.platteBauen(bett);
    }

    this.farben = farben.map((f) => new THREE.Color(f));
    this.echteFarben = null;
    for (const tb of bemalung) {
      const teil = tb.teil;
      if (teil.kopf.platte !== platteNr) continue;
      const { geo, flaeche } = geometrieBauen(tb, this.farben);
      const basis = new THREE.Mesh(geo, this.material);
      basis.raycast = () => {};
      const kanten = new THREE.Mesh(geo, this.kantenMaterial);
      kanten.visible = this.kantenAn && !this.kantenSchichtAus;
      kanten.raycast = () => {};
      basis.add(kanten);

      const pickGeo = new THREE.BufferGeometry();
      pickGeo.setAttribute('position', new THREE.BufferAttribute(teil.positionen, 3));
      pickGeo.setIndex(new THREE.BufferAttribute(teil.indizes, 1));
      pickGeo.computeBoundsTree({ indirect: true });
      const pick = new THREE.Mesh(pickGeo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      pick.visible = false;

      const stueck = stueckGroesse(tb.dreiecke);
      const e: Netzeintrag = {
        tb,
        objektNr: teil.kopf.objekt_nr,
        basis,
        pick,
        bvh: pickGeo.boundsTree as MeshBVH,
        flaeche,
        stueck,
        stuecke: new Map(),
        form: null,
        formPuffer: 0,
        kap: tb.dreiecke,
        bvhD: tb.dreiecke,
        blatt: null,
        eltern: null,
        zusatz: null,
      };
      this.modellGruppe.add(basis, pick);
      this.netze.push(e);
      const gruppen = new Set<number>();
      for (const d of tb.baeume.keys()) gruppen.add(Math.floor(d / stueck));
      for (const g of gruppen) this.stueckBauen(e, g);
    }

    // Lage: Der Rechenkern stellt Dateien aus anderen Programmen schon mittig auf
    // die Platte; hier nur die gewählte Platte in den Ursprung schieben.
    const versatz = modell.kopf.platten[platteNr]?.versatz ?? [0, 0];
    this.modellGruppe.position.set(-versatz[0], -versatz[1], 0);
    this.auseinanderSetzen(this.auseinanderFaktor, false);
    this.modellGruppe.updateMatrixWorld(true);
    if (kameraBehalten) this.zeichnen();
    else this.blick('iso');
    return this.statistik();
  }

  /** Flächen je Filament, Größe und Objekte der angezeigten Platte */
  statistik(): Anzeige {
    const flaeche = new Array<number>(Math.max(this.farben.length, 1)).fill(0);
    const objekte = new Map<number, { nr: number; name: string; dreiecke: number; filamente: Set<number> }>();
    let dreiecke = 0;
    const anteile: number[] = [];
    for (const e of this.netze) {
      const { tb } = e;
      const f = tb.filament;
      const o = objekte.get(e.objektNr) ?? {
        nr: e.objektNr,
        name: tb.teil.kopf.objekt,
        dreiecke: 0,
        filamente: new Set<number>(),
      };
      for (let d = 0; d < f.length; d++) {
        const k = tb.baeume.get(d);
        if (k) {
          anteile.length = 0;
          baumFlaechen(k, e.flaeche[d], anteile);
          anteile.forEach((a, fi) => {
            if (!a) return;
            if (fi >= 1 && fi <= flaeche.length) flaeche[fi - 1] += a;
            o.filamente.add(fi);
          });
        } else {
          if (f[d] >= 1 && f[d] <= flaeche.length) flaeche[f[d] - 1] += e.flaeche[d];
          o.filamente.add(f[d]);
        }
      }
      o.dreiecke += f.length;
      dreiecke += f.length;
      objekte.set(e.objektNr, o);
    }
    const box = this.sichtbareBox(false);
    return {
      flaeche,
      groesse: box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3()),
      dreiecke,
      objekte: [...objekte.values()]
        .sort((a, b) => a.nr - b.nr)
        .map((o) => ({ ...o, filamente: [...o.filamente].sort((a, b) => a - b) })),
    };
  }

  kanten(an: boolean) {
    this.kantenAn = an;
    this.kantenAnwenden();
    this.zeichnen();
  }

  /** Dreiecke nur zeigen, wenn eingeschaltet und keine Schichten-Ansicht läuft */
  private kantenAnwenden() {
    const an = this.kantenAn && !this.kantenSchichtAus;
    for (const e of this.netze) {
      // Nur die Dreiecks-Linien; die Teildreiecke und Schichtringe hängen auch am Teil
      for (const m of [e.basis, ...e.stuecke.values()]) m.children.forEach((k) => (k as THREE.Mesh).material === this.kantenMaterial && (k.visible = an));
    }
  }

  // ------------------------------------------------------------ Schichten-Ansicht

  /**
   * Schichten so zeigen, wie der Drucker sie legt: Rillen zwischen den Bahnen und eine leichte
   * Wölbung jeder Bahn (Licht), auf den Wänden. Höhe aus den Teil-Koordinaten (z = Höhe über der Platte).
   * Wird eine Schicht kleiner als etwa ein Bildpunkt, blendet das Muster aus (kein Flimmern).
   */
  private schichtShader(m: THREE.MeshStandardMaterial) {
    m.customProgramCacheKey = () => 'schichten';
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.schichtWerte);
      sh.vertexShader = 'varying float vDruckZ;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvDruckZ = transformed.z;');
      sh.fragmentShader =
        'uniform float uSchichtAn;\nuniform float uSchichtH0;\nuniform float uSchichtH;\nuniform float uMarkeZ0;\nuniform float uMarkeZ1;\nuniform float uMarkeDunkel;\nuniform float uUeberhang;\nvarying float vDruckZ;\n' +
        sh.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          if (uUeberhang > 0.5 && vDruckZ > uSchichtH0 * 1.5) {
            // Überhang-Ampel: Winkel zur Senkrechten (Wand 0°, Decke 90°), nz = -sin(Winkel). Auf der Platte nicht.
            float nz = dot(normal, normalize((viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz));
            // Leuchtet etwas selbst: Unterseiten liegen im Schatten und sollen trotzdem auffallen
            if (nz < -0.7071) {
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.353, 0.373), 0.75);
              totalEmissiveRadiance += vec3(1.0, 0.353, 0.373) * 0.4;
            } else if (nz < -0.5736) {
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.745, 0.043), 0.65);
              totalEmissiveRadiance += vec3(1.0, 0.745, 0.043) * 0.35;
            }
          }
          if (uSchichtAn > 0.5) {
            float sz = vDruckZ < uSchichtH0 ? vDruckZ / uSchichtH0 : 1.0 + (vDruckZ - uSchichtH0) / uSchichtH;
            float t = fract(sz);
            float sicht = 1.0 - smoothstep(0.3, 0.7, fwidth(sz));
            vec3 oben = normalize((viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
            float wand = clamp(1.0 - abs(dot(normal, oben)) * 1.15, 0.0, 1.0);
            float st = sicht * wand;
            normal = normalize(normal + oben * (t - 0.5) * 1.4 * st);
            float rille = smoothstep(0.0, 0.2, t) * (1.0 - smoothstep(0.8, 1.0, t));
            diffuseColor.rgb *= mix(1.0, mix(0.58, 1.0, rille), st);
            // Gewählte Schicht in ihrer echten Farbe, der Rest etwas dunkler (beim Durchgehen)
            if (uMarkeZ1 > uMarkeZ0 && (vDruckZ < uMarkeZ0 || vDruckZ > uMarkeZ1)) diffuseColor.rgb *= uMarkeDunkel;
          }`,
        );
    };
  }

  /**
   * Schichten hervorheben, so wie sie gedruckt werden: Umriss jeder Schicht [z0, z1] auf halber Höhe in
   * den Farben der Bemalung dort. Dick genug für jede Zoomstufe, mit hellem oder dunklem Rand, damit er
   * auf jeder Farbe auffällt. `abdunkeln`: übrige Schichten dunkler (beim Durchgehen, nur in der
   * Schichten-Ansicht). Gibt je Schicht die Farben zurück (Filament → Länge des Umrisses in mm), auch
   * in `ringFarben`. null oder [] = keine.
   */
  schichtMarke(schichten: [number, number][] | null, abdunkeln = false): Map<number, number>[] {
    const liste = schichten ?? [];
    const schluessel = `${liste.map(([a, b]) => `${a}:${b}`).join('|')}/${abdunkeln}/${this.ringStand}/${this.netze.length}`;
    if (schluessel === this.ringSchluessel) return this.ringFarben;
    this.ringSchluessel = schluessel;
    this.ringeWeg();
    const w = this.schichtWerte;
    w.uMarkeZ0.value = liste.length ? Math.min(...liste.map((s) => s[0])) : -1;
    w.uMarkeZ1.value = liste.length ? Math.max(...liste.map((s) => s[1])) : -1;
    w.uMarkeDunkel.value = abdunkeln && liste.length ? 0.6 : 1;
    this.ringFarben = liste.map(() => new Map<number, number>());
    for (const e of liste.length ? this.netze : []) {
      const pos: number[] = [];
      const col: number[] = [];
      const rand: number[] = [];
      liste.forEach(([z0, z1], i) => this.umrissAn(e, (z0 + z1) / 2, pos, col, rand, this.ringFarben[i]));
      if (pos.length === 0) continue;
      const linien = [
        { farben: rand, material: this.ringRandMaterial, reihe: 900 },
        { farben: col, material: this.ringMaterial, reihe: 901 },
      ].map(({ farben, material, reihe }) => {
        const geo = new LineSegmentsGeometry();
        geo.setPositions(pos);
        geo.setColors(farben);
        const l = new LineSegments2(geo, material);
        l.renderOrder = reihe;
        l.raycast = () => {};
        l.frustumCulled = false;
        e.basis.add(l);
        return l;
      });
      this.ringe.push({ e, linien });
    }
    this.zeichnen();
    return this.ringFarben;
  }

  private ringeWeg() {
    for (const { e, linien } of this.ringe) {
      for (const l of linien) {
        e.basis.remove(l);
        l.geometry.dispose();
      }
    }
    this.ringe = [];
  }

  /** Höhenbereich je Block aus 256 Dreiecken (nur neu, wenn sich die Lage geändert hat) */
  private bloeckeVon(geo: THREE.BufferGeometry): { n: number; lo: Float32Array; hi: Float32Array } {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const n = Math.floor(Math.min(pos.count, Number.isFinite(geo.drawRange.count) ? geo.drawRange.start + geo.drawRange.count : pos.count) / 3);
    const stand = `${pos.version}:${n}`;
    const alt = this.hoehenBloecke.get(geo);
    if (alt && alt.stand === stand) return { n, lo: alt.lo, hi: alt.hi };
    const p = pos.array as Float32Array;
    const bloecke = Math.ceil(n / 256);
    const lo = new Float32Array(bloecke);
    const hi = new Float32Array(bloecke);
    for (let k = 0; k < bloecke; k++) {
      let l = Infinity;
      let h = -Infinity;
      const ende = Math.min(n, (k + 1) * 256) * 9;
      for (let i = k * 256 * 9 + 2; i < ende; i += 3) {
        const z = p[i];
        if (z < l) l = z;
        if (z > h) h = z;
      }
      lo[k] = l;
      hi[k] = h;
    }
    this.hoehenBloecke.set(geo, { stand, lo, hi });
    return { n, lo, hi };
  }

  /**
   * Umriss eines Teils in Höhe z: Strecken (je 6 Zahlen) mit Farbe und Randfarbe, Länge je Filament.
   * Unterteilte Dreiecke zählen mit ihren Teildreiecken (die Hauptfarbe darunter nicht).
   */
  private umrissAn(e: Netzeintrag, z: number, pos: number[], col: number[], rand: number[], laengen: Map<number, number>) {
    const filBasis = e.form ? e.form.fil : e.tb.filament;
    const netze: { geo: THREE.BufferGeometry; basis: boolean }[] = [{ geo: e.basis.geometry, basis: true }];
    for (const s of e.stuecke.values()) netze.push({ geo: s.geometry, basis: false });
    const dunkel = new THREE.Color(0x1f2937);
    const hell = new THREE.Color(0xf3f4f6);
    for (const { geo, basis } of netze) {
      const { n, lo, hi } = this.bloeckeVon(geo);
      const p = geo.getAttribute('position').array as Float32Array;
      const fil = basis ? filBasis : (geo.userData.fil as Uint8Array | undefined);
      if (!fil) continue;
      for (let k = 0; k < lo.length; k++) {
        if (lo[k] > z || hi[k] < z) continue;
        const ende = Math.min(n, (k + 1) * 256);
        for (let d = k * 256; d < ende; d++) {
          const o = d * 9;
          const oben0 = p[o + 2] > z;
          const oben1 = p[o + 5] > z;
          const oben2 = p[o + 8] > z;
          if (oben0 === oben1 && oben1 === oben2) continue;
          if (basis && e.tb.baeume.has(d)) continue;
          // Die Ecke allein auf ihrer Seite, die Strecke liegt auf ihren beiden Kanten
          const allein = oben0 !== oben1 && oben0 !== oben2 ? 0 : oben1 !== oben0 && oben1 !== oben2 ? 1 : 2;
          const a = o + allein * 3;
          let laenge = 0;
          const start = pos.length;
          for (const j of [(allein + 1) % 3, (allein + 2) % 3]) {
            const b = o + j * 3;
            const t = (z - p[a + 2]) / (p[b + 2] - p[a + 2]);
            pos.push(p[a] + t * (p[b] - p[a]), p[a + 1] + t * (p[b + 1] - p[a + 1]), z);
          }
          laenge = Math.hypot(pos[start + 3] - pos[start], pos[start + 4] - pos[start + 1]);
          const f = fil[d];
          const farbe = this.farben[f - 1] ?? GRAU;
          const r = 0.2126 * farbe.r + 0.7152 * farbe.g + 0.0722 * farbe.b < 0.25 ? hell : dunkel;
          col.push(farbe.r, farbe.g, farbe.b, farbe.r, farbe.g, farbe.b);
          rand.push(r.r, r.g, r.b, r.r, r.g, r.b);
          laengen.set(f, (laengen.get(f) ?? 0) + laenge);
        }
      }
    }
  }

  /** Überhang-Ampel an oder aus: über 45° rot, 35° bis 45° gelb (gemessen von der Senkrechten) */
  ueberhangZeigen(an: boolean) {
    const w = this.schichtWerte.uUeberhang;
    if (!!w.value === an) return;
    w.value = an ? 1 : 0;
    this.zeichnen();
  }

  private ueberhangMerk: { schluessel: string; rot: number; gelb: number } | null = null;

  /** Fläche der Überhänge in mm² (rot über 45°, gelb 35° bis 45°), ohne was auf der Platte liegt (unter h0 · 1,5) */
  ueberhangFlaechen(h0: number): { rot: number; gelb: number } {
    const schluessel = `${this.ringStand}/${h0}/${this.netze.length}`;
    if (this.ueberhangMerk?.schluessel === schluessel) return this.ueberhangMerk;
    let rot = 0;
    let gelb = 0;
    const grenze = h0 * 1.5;
    for (const e of this.netze) {
      const geo = e.pick.geometry;
      const p = geo.getAttribute('position').array as ArrayLike<number>;
      const idx = geo.index!.array;
      const z0 = e.pick.position.z;
      for (let i = 0; i + 2 < idx.length; i += 3) {
        const a = idx[i] * 3;
        const b = idx[i + 1] * 3;
        const c = idx[i + 2] * 3;
        if (Math.max(p[a + 2], p[b + 2], p[c + 2]) + z0 <= grenze) continue;
        const ux = p[b] - p[a],
          uy = p[b + 1] - p[a + 1],
          uz = p[b + 2] - p[a + 2];
        const vx = p[c] - p[a],
          vy = p[c + 1] - p[a + 1],
          vz = p[c + 2] - p[a + 2];
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        const l = Math.hypot(nx, ny, nz);
        if (l === 0) continue;
        const s = nz / l;
        if (s < -0.7071) rot += l / 2;
        else if (s < -0.5736) gelb += l / 2;
      }
    }
    this.ueberhangMerk = { schluessel, rot, gelb };
    return this.ueberhangMerk;
  }

  /** Schichten-Ansicht blendet die Dreiecke aus (die Gruppe Schichten; der Schalter „Schichtlinien“ nicht) */
  private kantenSchichtAus = false;

  /**
   * Schichten-Ansicht an oder aus, mit Schichthöhen [erste, weitere] in mm. `kantenAus`: Dreiecke
   * dabei nicht zeigen (Gruppe Schichten); mit dem Schalter „Schichtlinien“ gehen beide zusammen.
   */
  schichtBlick(an: boolean, [h0, h]: [number, number], kantenAus = an) {
    const w = this.schichtWerte;
    if (!!w.uSchichtAn.value === an && w.uSchichtH0.value === h0 && w.uSchichtH.value === h && this.kantenSchichtAus === (an && kantenAus)) return;
    this.kantenSchichtAus = an && kantenAus;
    w.uSchichtAn.value = an ? 1 : 0;
    if (!an) this.schichtMarke(null);
    w.uSchichtH0.value = h0;
    w.uSchichtH.value = h;
    this.kantenAnwenden();
    this.zeichnen();
  }

  get eintraege(): readonly Netzeintrag[] {
    return this.netze;
  }

  /**
   * Andere Farben je Dreieck zeigen statt der Filamente (Scanfarben, Vorschau beim Verteilen).
   * `farbe` setzt `ziel` und gibt true zurück, sonst gilt das Filament. null = wieder die Filamente.
   */
  farbenZeigen(farbe: ((tb: TeilBemalung, d: number, ziel: THREE.Color) => boolean) | null) {
    const eigen = new THREE.Color();
    for (const e of this.netze) {
      const col = e.basis.geometry.getAttribute('color') as THREE.BufferAttribute;
      const c = col.array as Float32Array;
      const tb = e.tb;
      for (let d = 0; d < tb.dreiecke; d++) {
        const f = farbe?.(tb, d, eigen) ? eigen : (this.farben[tb.filament[d] - 1] ?? GRAU);
        for (let k = 0; k < 9; k += 3) {
          c[d * 9 + k] = f.r;
          c[d * 9 + k + 1] = f.g;
          c[d * 9 + k + 2] = f.b;
        }
      }
      col.clearUpdateRanges();
      col.needsUpdate = true;
    }
    this.spaeterZeichnen();
  }

  private echteFarben: THREE.Color[] | null = null;

  /**
   * Zeigt das Modell vorübergehend mit anderen Farben je Filamentplatz, auch die fein bemalten
   * Stellen (für Bilder der KI). null = wieder die echten Farben. Ändert nichts am Modell.
   */
  paletteZeigen(farben: readonly string[] | null) {
    if (farben) {
      this.echteFarben ??= this.farben;
      this.farben = farben.map((f) => new THREE.Color(f));
    } else if (this.echteFarben) {
      this.farben = this.echteFarben;
      this.echteFarben = null;
    }
    this.farbenZeigen(null);
    for (const e of this.netze)
      for (const s of e.stuecke.values()) {
        const fil = s.geometry.userData.fil as Uint8Array | undefined;
        if (!fil) continue;
        const col = s.geometry.getAttribute('color') as THREE.BufferAttribute;
        const c = col.array as Float32Array;
        for (let i = 0; i < fil.length; i++) {
          const f = this.farben[fil[i] - 1] ?? GRAU;
          for (let k = 0; k < 9; k += 3) {
            c[i * 9 + k] = f.r;
            c[i * 9 + k + 1] = f.g;
            c[i * 9 + k + 2] = f.b;
          }
        }
        col.clearUpdateRanges();
        col.needsUpdate = true;
      }
    this.spaeterZeichnen();
  }

  /** Nach dem Malen: Anzeige der geänderten Dreiecke erneuern */
  aktualisieren(tb: TeilBemalung, dreiecke: Iterable<number>) {
    const e = this.netze.find((n) => n.tb === tb);
    if (!e) return;
    const col = e.basis.geometry.getAttribute('color') as THREE.BufferAttribute;
    const c = col.array as Float32Array;
    let min = Infinity;
    let max = -1;
    const gruppen = new Set<number>();
    for (const d of dreiecke) {
      min = Math.min(min, d);
      max = Math.max(max, d);
      const o = d * 9;
      // Hauptfarbe unten; die Gruppe immer neu bauen (war vielleicht geteilt)
      const farbe = this.farben[tb.filament[d] - 1] ?? GRAU;
      for (let k = 0; k < 3; k++) {
        c[o + k * 3] = farbe.r;
        c[o + k * 3 + 1] = farbe.g;
        c[o + k * 3 + 2] = farbe.b;
      }
      gruppen.add(Math.floor(d / e.stueck));
    }
    if (max < 0) return;
    col.addUpdateRange(min * 9, (max - min + 1) * 9);
    col.needsUpdate = true;
    for (const g of gruppen) this.stueckBauen(e, g);
    this.spaeterZeichnen();
  }

  /** Baut die Teildreiecke einer Gruppe neu (fein unterteilte Dreiecke) */
  private stueckBauen(e: Netzeintrag, g: number, vorschau?: Vorschau) {
    this.ringStand++;
    const alt = e.stuecke.get(g);
    if (alt) {
      e.basis.remove(alt);
      alt.geometry.dispose();
      e.stuecke.delete(g);
    }
    const { tb } = e;
    const nor = e.basis.geometry.getAttribute('normal').array as Float32Array;
    const pos: number[] = [];
    const nrm: number[] = [];
    const col: number[] = [];
    const fil: number[] = [];
    const ende = Math.min((g + 1) * e.stueck, tb.dreiecke);
    const reihenfolge = tb.gespiegelt ? [0, 2, 1] : [0, 1, 2];
    for (let d = g * e.stueck; d < ende; d++) {
      const k = tb.baeume.get(d);
      if (!k) continue;
      const ecken = tb.ecken(d);
      const e3 = reihenfolge.map((slot, j) => {
        const [x, y, z] = tb.punkt(ecken[j]);
        const o = d * 9 + slot * 3;
        return [x, y, z, nor[o], nor[o + 1], nor[o + 2]] as Ecke;
      });
      const hervor = vorschau && vorschau.e === e ? vorschau.teile.get(d) : undefined;
      let nr = 0;
      blaetter(k, e3[0], e3[1], e3[2], (a, b, c, f) => {
        const farbe = hervor?.has(nr) ? vorschau!.farbe : (this.farben[f - 1] ?? GRAU);
        nr++;
        fil.push(f);
        // Umlaufsinn wie in der Anzeige (bei gespiegelten Teilen umdrehen)
        for (const q of tb.gespiegelt ? [a, c, b] : [a, b, c]) {
          pos.push(q[0], q[1], q[2]);
          nrm.push(q[3], q[4], q[5]);
          col.push(farbe.r, farbe.g, farbe.b);
        }
      });
    }
    if (pos.length === 0) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.userData.fil = Uint8Array.from(fil);
    geo.computeBoundingSphere();
    const netz = new THREE.Mesh(geo, this.stueckMaterial);
    netz.raycast = () => {};
    const kanten = new THREE.Mesh(geo, this.kantenMaterial);
    kanten.visible = this.kantenAn && !this.kantenSchichtAus;
    kanten.raycast = () => {};
    netz.add(kanten);
    e.basis.add(netz);
    e.stuecke.set(g, netz);
  }

  /** Zeigt eine Fläche vorübergehend in einer anderen Farbe (Füllen-Vorschau) */
  vorschau(v: Vorschau | null) {
    const alt = this.vorschauDaten;
    this.vorschauDaten = v;
    if (alt) this.vorschauFaerben(alt, false);
    if (v) this.vorschauFaerben(v, true);
    this.spaeterZeichnen();
  }

  private vorschauFaerben(v: Vorschau, an: boolean) {
    const col = v.e.basis.geometry.getAttribute('color') as THREE.BufferAttribute;
    const c = col.array as Float32Array;
    let min = Infinity;
    let max = -1;
    for (const d of v.ganz) {
      const farbe = an ? v.farbe : (this.farben[v.e.tb.filament[d] - 1] ?? GRAU);
      for (let k = 0; k < 3; k++) {
        c[d * 9 + k * 3] = farbe.r;
        c[d * 9 + k * 3 + 1] = farbe.g;
        c[d * 9 + k * 3 + 2] = farbe.b;
      }
      min = Math.min(min, d);
      max = Math.max(max, d);
    }
    if (max >= 0) {
      col.addUpdateRange(min * 9, (max - min + 1) * 9);
      col.needsUpdate = true;
    }
    const gruppen = new Set<number>();
    for (const d of v.teile.keys()) gruppen.add(Math.floor(d / v.e.stueck));
    for (const g of gruppen) this.stueckBauen(v.e, g, an ? v : undefined);
  }

  // ------------------------------------------------------------ Formen

  /**
   * Teil auf die Puffer einer Formung umstellen: Anzeige mit Platz für neue Dreiecke,
   * Treffer und Suchbaum über die aktuellen Punkte. Auch nach Rückgängig (alles neu).
   */
  formVerbinden(e: Netzeintrag, f: Formung) {
    this.ringStand++;
    const alt = e.basis.geometry;
    const { geo, flaeche } = formGeometrieBauen(f, this.farben);
    e.basis.geometry = geo;
    for (const k of e.basis.children) if ((k as THREE.Mesh).geometry === alt) (k as THREE.Mesh).geometry = geo;
    alt.dispose();
    // Die Puffer sind größer als das Netz: die Größe stimmt nicht, also nie wegschneiden
    e.basis.frustumCulled = false;
    for (const k of e.basis.children) k.frustumCulled = false;
    e.flaeche = flaeche;
    e.kap = f.kapazitaetD;
    e.form = f;
    e.formPuffer = f.puffer;
    this.trefferNetzNeu(e, f);
    for (const s of e.stuecke.values()) {
      e.basis.remove(s);
      s.geometry.dispose();
    }
    e.stuecke.clear();
    const gruppen = new Set<number>();
    for (const d of e.tb.baeume.keys()) gruppen.add(Math.floor(d / e.stueck));
    for (const g of gruppen) this.stueckBauen(e, g);
    this.spaeterZeichnen();
  }

  /** Unsichtbares Netz für Treffer und Pinsel auf die aktuellen Punkte und Dreiecke */
  private trefferNetzNeu(e: Netzeintrag, f: Formung) {
    const geo = e.pick.geometry;
    geo.setAttribute('position', new THREE.BufferAttribute(f.pos.subarray(0, f.nP * 3), 3));
    geo.setIndex(new THREE.BufferAttribute(f.idx.subarray(0, f.nD * 3), 1));
    geo.boundingBox = null;
    geo.boundingSphere = null;
    this.suchbaumNeu(e);
  }

  /** Suchbaum ganz neu bauen (nach einem Zug, nach Rückgängig) */
  private suchbaumNeu(e: Netzeintrag) {
    const geo = e.pick.geometry;
    geo.disposeBoundsTree?.();
    geo.computeBoundsTree({ indirect: true });
    e.bvh = geo.boundsTree as MeshBVH;
    e.bvhD = (geo.index?.count ?? 0) / 3;
    e.blatt = null;
    e.eltern = null;
    e.zusatz?.geo.dispose();
    e.zusatz = null;
  }

  /** Zug zu Ende: Suchbaum wieder vollständig (Pinsel, Füllen usw. brauchen alle Dreiecke) */
  suchbaumFertig(e: Netzeintrag) {
    if (e.zusatz || e.bvhD !== e.tb.dreiecke) this.suchbaumNeu(e);
  }

  /** Blatt je Dreieck und Eltern je Knoten, damit nach einem Tupfer nur die betroffenen Äste nachgemessen werden */
  private baumKarte(e: Netzeintrag) {
    const bvh = e.bvh;
    const blatt = new Int32Array(e.bvhD);
    const eltern = new Int32Array(2 * e.bvhD + 2).fill(-1);
    const pfad: number[] = [0];
    bvh.shapecast({
      intersectsBounds: (_box, _istBlatt, _wert, tiefe, k) => {
        pfad[tiefe] = k;
        eltern[k] = pfad[tiefe - 1] ?? -1;
        return INTERSECTED;
      },
      intersectsRange: (anfang, zahl, _drin, _tiefe, k) => {
        for (let i = anfang; i < anfang + zahl; i++) blatt[bvh.resolveTriangleIndex(i)] = k;
        return false;
      },
    });
    e.blatt = blatt;
    e.eltern = eltern;
  }

  /**
   * Während eines Zugs: Hauptsuchbaum nur dort nachmessen, wo sich etwas bewegt hat; neue
   * Dreiecke kommen in einen kleinen Zusatz-Suchbaum (ganz neu bauen wäre bei großen Modellen
   * zu langsam). Werden es zu viele, doch alles neu.
   */
  private suchbaumNachfuehren(e: Netzeintrag, f: Formung, a: Aenderung) {
    const neu = f.nD - e.bvhD;
    if (neu > Math.max(8000, e.bvhD / 4)) {
      this.suchbaumNeu(e);
      return;
    }
    if (!e.blatt) this.baumKarte(e);
    const blatt = e.blatt!;
    const eltern = e.eltern!;
    const knoten = new Set<number>();
    let zusatzBewegt = false;
    for (const d of a.dreiecke) {
      if (d >= e.bvhD) {
        zusatzBewegt = true;
        continue;
      }
      for (let k = blatt[d]; k >= 0 && !knoten.has(k); k = eltern[k]) knoten.add(k);
    }
    // Achtung: eine leere Menge hieße „alles nachmessen“
    if (knoten.size) e.bvh.refit(knoten);
    if (neu <= 0) return;
    if (!e.zusatz || e.zusatz.bis !== f.nD) {
      e.zusatz?.geo.dispose();
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', e.pick.geometry.getAttribute('position'));
      geo.setIndex(new THREE.BufferAttribute(f.idx.subarray(e.bvhD * 3, f.nD * 3), 1));
      e.zusatz = { geo, bvh: new MeshBVH(geo, { indirect: true, setBoundingBox: false }), bis: f.nD };
    } else if (zusatzBewegt) {
      e.zusatz.bvh.refit();
    }
  }

  /** Nach einem Tupfer: geänderte Dreiecke neu zeigen */
  formAktualisieren(e: Netzeintrag, f: Formung, a: Aenderung) {
    this.ringStand++;
    if (e.form !== f || e.formPuffer !== f.puffer || f.nD > e.kap) {
      this.formVerbinden(e, f);
      return;
    }
    const geo = e.basis.geometry;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
    const col = geo.getAttribute('color') as THREE.BufferAttribute;
    let min = Infinity;
    let max = -1;
    const gruppen = new Set<number>();
    for (const d of a.dreiecke) {
      formDreieckSchreiben(f, d, pos.array as Float32Array, nor.array as Float32Array, col.array as Float32Array, this.farben);
      e.flaeche[d] = f.fa[d];
      if (d < min) min = d;
      if (d > max) max = d;
      const g = Math.floor(d / e.stueck);
      if (e.stuecke.has(g) || e.tb.baeume.has(d)) gruppen.add(g);
    }
    if (max >= 0) {
      for (const at of [pos, nor, col]) {
        at.addUpdateRange(min * 9, (max - min + 1) * 9);
        at.needsUpdate = true;
      }
    }
    geo.setDrawRange(0, f.nD * 3);
    for (const g of gruppen) this.stueckBauen(e, g);
    const pick = e.pick.geometry;
    if (a.topologie) {
      pick.setAttribute('position', new THREE.BufferAttribute(f.pos.subarray(0, f.nP * 3), 3));
      pick.setIndex(new THREE.BufferAttribute(f.idx.subarray(0, f.nD * 3), 1));
    }
    pick.boundingBox = null;
    pick.boundingSphere = null;
    this.suchbaumNachfuehren(e, f, a);
    this.spaeterZeichnen();
  }

  /**
   * Biegen: schnelle Vorschau beim Ziehen, ohne Flächen, Eckennormalen und Suchbaum neu zu
   * rechnen. Lagen aus der Formung; Normalen = die beim Start (`normalen`, je Dreiecksecke wie im
   * Anzeigepuffer), gedreht mit der Drehung ihres Punkts (`dreh`, 9 Zahlen je Punkt). Danach
   * einmal `formAktualisieren` für alles. false = geht nicht (dann gleich `formAktualisieren`).
   */
  formGebogenZeigen(e: Netzeintrag, f: Formung, normalen: Float32Array, dreh: Float32Array): boolean {
    if (e.form !== f || e.formPuffer !== f.puffer || f.nD > e.kap || normalen.length < f.nD * 9) return false;
    const geo = e.basis.geometry;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
    const P = pos.array as Float32Array;
    const N = nor.array as Float32Array;
    const { pos: p, idx } = f;
    for (let d = 0; d < f.nD; d++)
      for (let k = 0; k < 3; k++) {
        const v = idx[d * 3 + k];
        const o = d * 9 + k * 3;
        const r = v * 9;
        P[o] = p[v * 3];
        P[o + 1] = p[v * 3 + 1];
        P[o + 2] = p[v * 3 + 2];
        const x = normalen[o];
        const y = normalen[o + 1];
        const z = normalen[o + 2];
        const nx = dreh[r] * x + dreh[r + 1] * y + dreh[r + 2] * z;
        const ny = dreh[r + 3] * x + dreh[r + 4] * y + dreh[r + 5] * z;
        const nz = dreh[r + 6] * x + dreh[r + 7] * y + dreh[r + 8] * z;
        const l = Math.hypot(nx, ny, nz) || 1;
        N[o] = nx / l;
        N[o + 1] = ny / l;
        N[o + 2] = nz / l;
      }
    for (const at of [pos, nor]) {
      at.addUpdateRange(0, f.nD * 9);
      at.needsUpdate = true;
    }
    e.pick.geometry.boundingBox = null;
    e.pick.geometry.boundingSphere = null;
    this.spaeterZeichnen();
    return true;
  }

  /** Eckennormalen eines geformten Teils, wie sie gerade angezeigt werden (Kopie) */
  formNormalen(e: Netzeintrag, f: Formung): Float32Array {
    const nor = e.basis.geometry.getAttribute('normal') as THREE.BufferAttribute;
    return (nor.array as Float32Array).slice(0, f.nD * 9);
  }

  /** Ebene durch `punkt` (Teil-Koordinaten), senkrecht zur Blickrichtung: wo trifft die Maus sie? */
  aufEbene(clientX: number, clientY: number, e: Netzeintrag, punkt: THREE.Vector3): THREE.Vector3 | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const zeiger = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.strahl.setFromCamera(zeiger, this.kamera);
    const welt = this.modellGruppe.localToWorld(punkt.clone().add(e.pick.position));
    const blick = this.kamera.getWorldDirection(new THREE.Vector3());
    const ebene = new THREE.Plane().setFromNormalAndCoplanarPoint(blick, welt);
    const hit = this.strahl.ray.intersectPlane(ebene, new THREE.Vector3());
    if (!hit) return null;
    return this.zuLokal(hit).sub(e.pick.position);
  }

  /** Eintrag eines Teils (falls es auf der gezeigten Platte liegt) */
  eintragFuer(tb: TeilBemalung): Netzeintrag | null {
    return this.netze.find((n) => n.tb === tb) ?? null;
  }

  // ------------------------------------------------------------ Treffen und Zeiger

  /** Teil-Koordinaten → Welt (für den Zeiger nicht nötig, der hängt an der Modellgruppe) */
  zuLokal(p: THREE.Vector3) {
    return this.modellGruppe.worldToLocal(p);
  }

  /** Bildschirmpunkt (clientX/clientY) eines Punkts in Teil-Koordinaten (für Tests) */
  aufBildschirm(x: number, y: number, z: number): { x: number; y: number } {
    const p = this.modellGruppe.localToWorld(new THREE.Vector3(x, y, z)).project(this.kamera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
  }

  /** Kamera-Position in Teil-Koordinaten */
  kameraLokal(): THREE.Vector3 {
    return this.zuLokal(this.kamera.getWorldPosition(new THREE.Vector3()));
  }

  /** Richtungen der Kamera in Teil-Koordinaten (Länge 1): rechts und oben auf dem Bildschirm, Blick in die Szene */
  kameraAchsenLokal(): { rechts: THREE.Vector3; oben: THREE.Vector3; blick: THREE.Vector3 } {
    const gruppe = this.modellGruppe.getWorldQuaternion(new THREE.Quaternion()).invert();
    const kamera = this.kamera.getWorldQuaternion(new THREE.Quaternion());
    const achse = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(kamera).applyQuaternion(gruppe).normalize();
    return { rechts: achse(1, 0, 0), oben: achse(0, 1, 0), blick: achse(0, 0, -1) };
  }

  /** Was liegt unter dem Mauszeiger? (Schnittansicht beachtet) */
  treffer(clientX: number, clientY: number): Treffer | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const zeiger = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.strahl.setFromCamera(zeiger, this.kamera);
    this.strahl.firstHitOnly = this.schnittTiefe === null && this.kappeZ === null;
    const alle = this.strahl.intersectObjects(
      this.netze.map((n) => n.pick),
      false,
    );
    // Während eines Formen-Zugs: neue Dreiecke stehen im Zusatz-Suchbaum
    let zusatz = false;
    for (const n of this.netze) {
      if (!n.zusatz) continue;
      const neu: THREE.Intersection[] = [];
      n.zusatz.bvh.raycastObject3D(n.pick, this.strahl, neu);
      for (const h of neu) if (h.faceIndex != null) alle.push({ ...h, faceIndex: h.faceIndex + n.bvhD });
      zusatz ||= neu.length > 0;
    }
    if (zusatz) alle.sort((x, y) => x.distance - y.distance);
    const t = alle.find(
      (h) => (this.schnittTiefe === null || this.schnittEbene.distanceToPoint(h.point) >= 0) && (this.kappeZ === null || this.kappeEbene.distanceToPoint(h.point) >= 0),
    );
    if (!t || t.faceIndex == null) return null;
    const e = this.netze.find((n) => n.pick === t.object)!;
    this.trefferVersatz.copy(e.pick.position);
    const punkt = this.zuLokal(t.point.clone()).sub(e.pick.position);
    const [a, b, c] = [0, 1, 2].map((k) => {
      const v = e.tb.teil.indizes[t.faceIndex! * 3 + k];
      return new THREE.Vector3(...e.tb.punkt(v));
    });
    const normale = new THREE.Triangle(a, b, c).getNormal(new THREE.Vector3());
    return { e, d: t.faceIndex, punkt, normale };
  }

  /**
   * Fang: der Treffer unter der Maus, eingerastet an einer Ecke (auch wo Kanten sich kreuzen),
   * an einer scharfen Kante, am Umriss (Maus knapp neben dem Modell) oder auf der Fläche, je
   * nach `fangWahl`. `nurTeil`: nur auf diesem Teil. null = Fang aus oder nichts in der Nähe.
   */
  fangen(clientX: number, clientY: number, nurTeil: Netzeintrag | null = null): Fang | null {
    const roh = this.fangenRoh(clientX, clientY, nurTeil);
    return this.spurFangen(clientX, clientY, roh, nurTeil);
  }

  // ------------------------------------------------------------ Spurlinien (wie Objektfang-Spur in CAD)

  /** Gemerkte Ecken (Teil-Koordinaten), höchstens zwei */
  private spur: { e: Netzeintrag; p: FangV3 }[] = [];
  private spurWarten: { e: Netzeintrag; p: FangV3; uhr: ReturnType<typeof setTimeout> } | null = null;
  private spurLinie: THREE.LineSegments | null = null;
  /** Die gerade benutzte Spurlinie (zum Zeichnen) */
  private spurAktiv: { p: FangV3; r: FangV3 } | null = null;

  /** Gemerkte Ecken vergessen (Esc, Bereich fertig, anderes Werkzeug) */
  spurVergessen() {
    if (this.spurWarten) clearTimeout(this.spurWarten.uhr);
    this.spurWarten = null;
    if (!this.spur.length && !this.spurLinie) return;
    this.spur = [];
    this.spurAktiv = null;
    this.spurZeichnen();
  }

  /** Zahl der gemerkten Ecken */
  get spurZahl(): number {
    return this.spur.length;
  }

  /** Hilfslinien an Ecken an (Haken im Umranden) */
  spurAn = true;

  private spurFangen(clientX: number, clientY: number, roh: Fang | null, nurTeil: Netzeintrag | null): Fang | null {
    if (!this.spurAn) return roh;
    // Ecke merken, wenn die Maus eine Weile darauf ruht (nochmal ruhen: vergessen)
    const gleich = (a: FangV3, b: FangV3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-4;
    if (roh?.art === 'ecke') {
      const p: FangV3 = [roh.punkt.x, roh.punkt.y, roh.punkt.z];
      if (!this.spurWarten || !gleich(this.spurWarten.p, p)) {
        if (this.spurWarten) clearTimeout(this.spurWarten.uhr);
        const e = roh.e;
        const uhr = setTimeout(() => {
          this.spurWarten = null;
          const da = this.spur.findIndex((s) => s.e === e && gleich(s.p, p));
          if (da >= 0) this.spur.splice(da, 1);
          else {
            this.spur = this.spur.filter((s) => s.e === e);
            this.spur.push({ e, p });
            if (this.spur.length > 2) this.spur.shift();
          }
          this.spurZeichnen();
        }, SPUR_MERKEN_MS);
        this.spurWarten = { e, p, uhr };
      }
    } else if (this.spurWarten) {
      clearTimeout(this.spurWarten.uhr);
      this.spurWarten = null;
    }
    const vorher = this.spurAktiv;
    this.spurAktiv = null;
    const fertig = (f: Fang | null) => {
      if (vorher !== this.spurAktiv) this.spurZeichnen();
      return f;
    };
    if (!this.spur.length || roh?.art === 'ecke' || !this.fangWahl.an) return fertig(roh);
    const e = this.spur[0].e;
    if (nurTeil && nurTeil !== e) return fertig(roh);
    const off = e.pick.position;
    const bild = (p: FangV3) => this.aufBildschirm(p[0] + off.x, p[1] + off.y, p[2] + off.z);
    const strahl = this.strahlLokal(clientX, clientY);
    const o: FangV3 = [strahl.origin.x - off.x, strahl.origin.y - off.y, strahl.origin.z - off.z];
    const r: FangV3 = [strahl.direction.x, strahl.direction.y, strahl.direction.z];
    // Auf dem Modell unter einem gedachten Punkt (dort, wo man ihn auf dem Bildschirm sieht)
    const aufModell = (p: FangV3): Treffer | null => {
      const q = bild(p);
      const t = this.treffer(q.x, q.y);
      return t && t.e === e ? t : null;
    };
    let beste: { t: Treffer; art: Fangart; abst: number; linie: { p: FangV3; r: FangV3 } } | null = null;
    for (const l of spurLinien(this.spur.map((s) => s.p))) {
      if (l.mitte) {
        const q = bild(l.mitte);
        const abst = Math.hypot(q.x - clientX, q.y - clientY);
        const t = abst < FANG_PX ? aufModell(l.mitte) : null;
        if (t && (!beste || beste.art !== 'mitte' || abst < beste.abst)) beste = { t, art: 'mitte', abst, linie: l };
      }
      if (beste?.art === 'mitte') continue;
      const p = naechsterAufGerade(o, r, l.p, l.r);
      const q = bild(p);
      const abst = Math.hypot(q.x - clientX, q.y - clientY);
      if (abst >= FANG_PX || (beste && beste.abst <= abst)) continue;
      const t = aufModell(p);
      if (t) beste = { t, art: 'spur', abst, linie: l };
    }
    // Ecken und Kanten des Modells gehen vor der Spurlinie, die Mitte geht vor Kanten
    if (!beste || (roh && roh.art === 'kante' && beste.art === 'spur')) return fertig(roh);
    this.spurAktiv = beste.linie;
    return fertig({ ...beste.t, art: beste.art });
  }

  /** Gemerkte Ecken (kleine Kreuze) und die benutzte Spurlinie (gestrichelt) zeichnen */
  private spurZeichnen() {
    if (this.spurLinie) {
      this.modellGruppe.remove(this.spurLinie);
      this.spurLinie.geometry.dispose();
      this.spurLinie = null;
    }
    if (!this.spur.length) {
      this.spaeterZeichnen();
      return;
    }
    const off = this.spur[0].e.pick.position;
    const xyz: number[] = [];
    const k = 0.6;
    for (const { p } of this.spur) {
      const [x, y, z] = [p[0] + off.x, p[1] + off.y, p[2] + off.z];
      xyz.push(x - k, y, z, x + k, y, z, x, y - k, z, x, y + k, z, x, y, z - k, x, y, z + k);
    }
    const linien = this.spurAktiv ? [this.spurAktiv] : this.spur.length === 2 ? spurLinien(this.spur.map((s) => s.p)) : [];
    for (const l of linien) {
      const L = 200;
      xyz.push(l.p[0] - l.r[0] * L + off.x, l.p[1] - l.r[1] * L + off.y, l.p[2] - l.r[2] * L + off.z, l.p[0] + l.r[0] * L + off.x, l.p[1] + l.r[1] * L + off.y, l.p[2] + l.r[2] * L + off.z);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
    const mat = new THREE.LineDashedMaterial({ color: 0x8338ec, dashSize: 0.8, gapSize: 0.5, depthTest: false, transparent: true, opacity: 0.9 });
    this.spurLinie = new THREE.LineSegments(geo, mat);
    this.spurLinie.computeLineDistances();
    this.spurLinie.renderOrder = 12;
    this.spurLinie.frustumCulled = false;
    this.modellGruppe.add(this.spurLinie);
    this.spaeterZeichnen();
  }

  private fangenRoh(clientX: number, clientY: number, nurTeil: Netzeintrag | null = null): Fang | null {
    const w = this.fangWahl;
    if (!w.an) return null;
    const passt = (u: Treffer | null) => (u && (!nurTeil || u.e === nurTeil) ? u : null);
    let t = passt(this.treffer(clientX, clientY));
    const direkt = t !== null;
    let neben: Bildpunkt | null = null;
    if (!t) {
      if (!w.ecken && !w.kanten) return null;
      // Neben dem Modell: im Umkreis nach dem nächsten Treffer suchen (Kanten, Ecken, Umriss).
      // Weiter außen nur für Ecken und Kanten (die gedachte Ecke einer Rundung liegt neben dem Modell).
      suche: for (const r of [FANG_PX / 2, FANG_PX, FANG_PX * 2]) {
        for (let i = 0; i < 8; i++) {
          const p = { x: clientX + Math.cos((i * Math.PI) / 4) * r, y: clientY + Math.sin((i * Math.PI) / 4) * r };
          const u = passt(this.treffer(p.x, p.y));
          if (u) {
            t = u;
            if (r <= FANG_PX) neben = p;
            break suche;
          }
        }
      }
      if (!t) return null;
    }
    const e = t.e;
    const off = e.pick.position;
    const bild = (p: FangV3) => this.aufBildschirm(p[0] + off.x, p[1] + off.y, p[2] + off.z);
    // Wie viele Pixel ist ein Millimeter am Treffer?
    const a = bild([t.punkt.x, t.punkt.y, t.punkt.z]);
    const { rechts } = this.kameraAchsenLokal();
    const b = bild([t.punkt.x + rechts.x, t.punkt.y + rechts.y, t.punkt.z + rechts.z]);
    const pxJeMm = Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1e-6);
    const tb = e.tb;
    const punkt = (v: number) => tb.punkt(v) as FangV3;
    const { kanten, ecken } = kantenUndEcken(this.dreieckeNahe(e, t.punkt, (FANG_PX * 2) / pxJeMm), tb.teil.indizes, punkt);
    const kandidaten: { p: FangV3; d: number; art: Fangart; abst: number }[] = [];
    if (w.ecken) {
      for (const k of ecken) {
        const p = punkt(k.v);
        const q = bild(p);
        const abst = Math.hypot(q.x - clientX, q.y - clientY);
        if (abst < FANG_PX) kandidaten.push({ p, d: k.d, art: 'ecke', abst });
      }
    }
    const strahl = this.strahlLokal(clientX, clientY);
    const o: FangV3 = [strahl.origin.x - off.x, strahl.origin.y - off.y, strahl.origin.z - off.z];
    const r: FangV3 = [strahl.direction.x, strahl.direction.y, strahl.direction.z];
    if (w.kanten && kanten.length) {
      for (const k of kanten) {
        const p = naechsterAufStrecke(o, r, punkt(k.a), punkt(k.b));
        const q = bild(p);
        const abst = Math.hypot(q.x - clientX, q.y - clientY);
        if (abst < FANG_PX) kandidaten.push({ p, d: k.d, art: 'kante', abst });
      }
    }
    // Abgerundete Kanten und Ecken (kein scharfer Knick): aus den ebenen Flächen daneben. Ecke =
    // Schnittpunkt dreier Flächen, Kante = Schnittgerade zweier; eingerastet wird auf dem Modell
    // an der Stelle, die diesem gedachten Punkt am nächsten liegt.
    // Nur nötig, wo keine scharfe Kante in der Nähe ist (spart Zeit bei fein unterteilten Modellen)
    const ebenenNahe = kandidaten.length || !(w.ecken || w.kanten) ? [] : this.dreieckeNahe(e, t.punkt, (FANG_PX * 4) / pxJeMm, 6000);
    if (ebenenNahe.length && ebenenNahe.length < 6000) {
      const rEbenen = (FANG_PX * 4) / pxJeMm;
      const ebenen = ebeneFlaechen(ebenenNahe, tb.teil.indizes, punkt, 12, 0.05).slice(0, 6);
      const gedacht = (p: FangV3, art: Fangart) => {
        const q = bild(p);
        const n = this.naechsterAufNetz(e, p);
        if (!n || n.abstand > rEbenen) return;
        // nah genug am gedachten Punkt oder an der Stelle auf dem Modell (auf der Rundung)
        const qn = bild(n.p);
        const abst = Math.min(Math.hypot(q.x - clientX, q.y - clientY), Math.hypot(qn.x - clientX, qn.y - clientY));
        if (abst < FANG_PX) kandidaten.push({ p: n.p, d: n.d, art, abst });
      };
      for (let i = 0; i < ebenen.length; i++)
        for (let j = i + 1; j < ebenen.length; j++) {
          if (w.kanten) {
            const g = zweiEbenen(ebenen[i], ebenen[j]);
            if (g) gedacht(naechsterAufGerade(o, r, g.p, g.r), 'kante');
          }
          if (w.ecken)
            for (let k = j + 1; k < ebenen.length; k++) {
              const p = dreiEbenen(ebenen[i], ebenen[j], ebenen[k]);
              if (p) gedacht(p, 'ecke');
            }
        }
    }
    // Ecken vor Kanten, jeweils die nächste; verdeckte Punkte (hinter dem Modell) zählen nicht
    kandidaten.sort((x, y) => (x.art === y.art ? x.abst - y.abst : x.art === 'ecke' ? -1 : 1));
    const kamera = this.kameraLokal();
    for (const k of kandidaten.slice(0, 6)) {
      const q = bild(k.p);
      const davor = this.treffer(q.x, q.y);
      if (davor) {
        const dp = kamera.distanceTo(new THREE.Vector3(k.p[0] + off.x, k.p[1] + off.y, k.p[2] + off.z));
        const dv = kamera.distanceTo(davor.punkt.clone().add(davor.e.pick.position));
        if (dv < dp - Math.max(0.15, 3 / pxJeMm)) continue;
      }
      return { e, d: k.d, punkt: new THREE.Vector3(...k.p), normale: this.dreiecksNormale(e, k.d), art: k.art };
    }
    if (!direkt) {
      if (!w.kanten || !neben) return null;
      // Umriss: zwischen Maus (daneben) und Fundstelle (getroffen) die Grenze suchen
      let aus = { x: clientX, y: clientY };
      let an = neben;
      let u = t;
      for (let i = 0; i < 7; i++) {
        const m = { x: (aus.x + an.x) / 2, y: (aus.y + an.y) / 2 };
        const h = passt(this.treffer(m.x, m.y));
        if (h) {
          an = m;
          u = h;
        } else aus = m;
      }
      return { ...u, punkt: u.punkt.clone(), normale: u.normale.clone(), art: 'umriss' };
    }
    return w.flaeche ? { ...t, art: 'flaeche' } : null;
  }

  /** Dreiecke eines Teils, die eine Kugel um c (Teil-Koordinaten) berühren */
  private dreieckeNahe(e: Netzeintrag, c: THREE.Vector3, r: number, hoechstens = 20000): number[] {
    const kugel = new THREE.Sphere(c.clone(), r);
    const liste: number[] = [];
    const sammeln = (bvh: MeshBVH, versatz: number) =>
      bvh.shapecast({
        intersectsBounds: (box) => box.intersectsSphere(kugel),
        intersectsTriangle: (tri, i) => {
          if (tri.intersectsSphere(kugel)) liste.push(i + versatz);
          return liste.length >= hoechstens;
        },
      });
    sammeln(e.bvh, 0);
    if (e.zusatz) sammeln(e.zusatz.bvh, e.bvhD);
    return liste;
  }

  /** Nächster Punkt auf dem Teil zu p (Teil-Koordinaten) */
  private naechsterAufNetz(e: Netzeintrag, p: FangV3): { p: FangV3; d: number; abstand: number } | null {
    const ziel = new THREE.Vector3(...p);
    const best = { p: [0, 0, 0] as FangV3, d: -1, abstand: Infinity };
    const pruefen = (bvh: MeshBVH, versatz: number) => {
      const h = bvh.closestPointToPoint(ziel, { point: new THREE.Vector3(), distance: 0, faceIndex: 0 }, 0, best.abstand);
      if (h && h.distance < best.abstand) Object.assign(best, { p: [h.point.x, h.point.y, h.point.z], d: h.faceIndex + versatz, abstand: h.distance });
    };
    pruefen(e.bvh, 0);
    if (e.zusatz) pruefen(e.zusatz.bvh, e.bvhD);
    return best.d >= 0 ? best : null;
  }

  private dreiecksNormale(e: Netzeintrag, d: number): THREE.Vector3 {
    const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3(...e.tb.punkt(e.tb.teil.indizes[d * 3 + k])));
    return new THREE.Triangle(a, b, c).getNormal(new THREE.Vector3());
  }

  /** Marke des Fangs an der Maus (Quadrat = Ecke, Raute = Kante, Kreis = Fläche) */
  fangZeigen(f: Fang | null) {
    const m = this.fangMarke;
    if (!f) {
      m.hidden = true;
      return;
    }
    const q = this.aufBildschirm(f.punkt.x + f.e.pick.position.x, f.punkt.y + f.e.pick.position.y, f.punkt.z + f.e.pick.position.z);
    m.hidden = false;
    m.className = `fang-marke ${f.art}`;
    m.style.left = `${q.x}px`;
    m.style.top = `${q.y}px`;
    m.querySelector('span')!.textContent = FANG_NAMEN[f.art];
  }

  zeigerSetzen(art: Zeigerart, punkt: THREE.Vector3, normale: THREE.Vector3, radius: number, farbe: string) {
    this.zeiger.visible = true;
    const kugel = art === 'kugel';
    const quadrat = art === 'quadrat';
    this.zeigerRing.visible = !quadrat;
    this.zeigerFlaeche.visible = !kugel && !quadrat;
    this.zeigerKugel.visible = kugel;
    this.zeigerBand.visible = false;
    this.zeigerQuadrat.visible = quadrat;
    this.zeigerQuadratFlaeche.visible = quadrat;
    if (quadrat) {
      // Quadrat senkrecht zur Blickrichtung, so wie die eckige Spitze greift
      const { rechts, oben, blick } = this.kameraAchsenLokal();
      const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(rechts, oben, blick.clone().negate()));
      for (const z of [this.zeigerQuadrat, this.zeigerQuadratFlaeche]) {
        (z.material as THREE.MeshBasicMaterial).color.set(farbe);
        z.position.copy(punkt).add(this.trefferVersatz).addScaledVector(blick, -0.05);
        z.scale.setScalar(radius);
        z.quaternion.copy(q);
      }
      this.spaeterZeichnen();
      return;
    }
    for (const z of [this.zeigerRing, this.zeigerFlaeche, this.zeigerKugel]) {
      (z.material as THREE.MeshBasicMaterial).color.set(farbe);
      z.position.copy(punkt).add(this.trefferVersatz).addScaledVector(normale, 0.02);
      z.scale.setScalar(radius);
      z.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normale);
    }
    this.spaeterZeichnen();
  }

  /** Band für den Ring-Pinsel: Quader über die Grundfläche des Objekts von z0 bis z1 */
  zeigerBandSetzen(box: THREE.Box3, z0: number, z1: number, farbe: string) {
    this.zeiger.visible = true;
    this.zeigerRing.visible = false;
    this.zeigerFlaeche.visible = false;
    this.zeigerKugel.visible = false;
    this.zeigerQuadrat.visible = false;
    this.zeigerQuadratFlaeche.visible = false;
    this.zeigerBand.visible = true;
    const rand = 1.5;
    (this.zeigerBand.material as THREE.MeshBasicMaterial).color.set(farbe);
    this.zeigerBand.quaternion.identity();
    this.zeigerBand.scale.set(box.max.x - box.min.x + 2 * rand, box.max.y - box.min.y + 2 * rand, Math.max(z1 - z0, 0.01));
    this.zeigerBand.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (z0 + z1) / 2);
    this.spaeterZeichnen();
  }

  /**
   * Schnittebene als durchscheinende Fläche über einem Teil (Punkt und Normale in
   * Teil-Koordinaten). Waagerecht so groß wie die Grundfläche des Teils, sonst ein Quadrat.
   */
  zeigerEbeneSetzen(e: Netzeintrag, punkt: THREE.Vector3, normale: THREE.Vector3, farbe: string) {
    e.pick.geometry.computeBoundingBox();
    const box = e.pick.geometry.boundingBox!;
    this.zeiger.visible = true;
    this.zeigerRing.visible = false;
    this.zeigerFlaeche.visible = false;
    this.zeigerKugel.visible = false;
    this.zeigerQuadrat.visible = false;
    this.zeigerQuadratFlaeche.visible = false;
    this.zeigerBand.visible = true;
    (this.zeigerBand.material as THREE.MeshBasicMaterial).color.set(farbe);
    const n = normale.clone().normalize();
    const rand = 2;
    const groesse = box.getSize(new THREE.Vector3());
    this.zeigerBand.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    if (Math.abs(n.z) > 0.999) {
      this.zeigerBand.scale.set(groesse.x + 2 * rand, groesse.y + 2 * rand, 0.02);
    } else {
      const d = groesse.length() + 2 * rand;
      this.zeigerBand.scale.set(d, d, 0.02);
    }
    const mitte = box.getCenter(new THREE.Vector3());
    mitte.addScaledVector(n, punkt.clone().sub(mitte).dot(n));
    this.zeigerBand.position.copy(mitte).add(e.pick.position);
    this.spaeterZeichnen();
  }

  /**
   * Vorschau eines Schnitts, bis er ausgeführt oder verworfen wird. Alles in Koordinaten der
   * Modellgruppe (Teil-Koordinaten plus Versatz des Teils). `ebene` zeigt eine durchscheinende
   * Fläche über `box`, `linien` die Schnittlinien (sie scheinen leicht durchs Modell),
   * `fuellen` füllt die erste Linie als Schnittfläche (die weiteren sind Löcher).
   */
  entwurfZeigen(
    d: { box: THREE.Box3; punkt: THREE.Vector3; normale: THREE.Vector3; ebene: boolean; linien: THREE.Vector3[][]; fuellen: boolean; farbe: string } | null,
  ) {
    for (const k of [...this.entwurf.children]) {
      this.entwurf.remove(k);
      const m = k as THREE.Mesh;
      m.geometry.dispose();
      (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
    }
    if (d) {
      const n = d.normale.clone().normalize();
      const farbe = new THREE.Color(d.farbe);
      const ohneTreffer = (o: THREE.Object3D) => {
        o.raycast = () => {};
        this.entwurf.add(o);
      };
      if (d.ebene) {
        const groesse = d.box.getSize(new THREE.Vector3());
        const rand = 2;
        const m = new THREE.Mesh(
          new THREE.PlaneGeometry(1, 1),
          new THREE.MeshBasicMaterial({ color: farbe, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }),
        );
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
        // So groß wie der Umriss der Teile, auf die Ebene projiziert (plus Rand)
        const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(m.quaternion);
        const ay = new THREE.Vector3(0, 1, 0).applyQuaternion(m.quaternion);
        const breite = (a: THREE.Vector3) => Math.abs(groesse.x * a.x) + Math.abs(groesse.y * a.y) + Math.abs(groesse.z * a.z);
        m.scale.set(breite(ax) + 2 * rand, breite(ay) + 2 * rand, 1);
        const mitte = d.box.getCenter(new THREE.Vector3());
        mitte.addScaledVector(n, d.punkt.clone().sub(mitte).dot(n));
        m.position.copy(mitte);
        m.renderOrder = 9;
        ohneTreffer(m);
      }
      if (d.fuellen && d.linien[0]?.length >= 3) {
        const u = new THREE.Vector3().crossVectors(n, Math.abs(n.x) < 0.6 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
        const v = new THREE.Vector3().crossVectors(n, u);
        const o = d.punkt;
        const zu2 = (p: THREE.Vector3) => new THREE.Vector2(p.clone().sub(o).dot(u), p.clone().sub(o).dot(v));
        const form = new THREE.Shape(d.linien[0].map(zu2));
        form.holes = d.linien.slice(1).map((l) => new THREE.Path(l.map(zu2)));
        const geo = new THREE.ShapeGeometry(form);
        geo.applyMatrix4(new THREE.Matrix4().makeBasis(u, v, n).setPosition(o));
        const m = new THREE.Mesh(
          geo,
          new THREE.MeshBasicMaterial({
            color: farbe,
            transparent: true,
            opacity: 0.5,
            depthWrite: false,
            side: THREE.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
          }),
        );
        m.renderOrder = 9;
        ohneTreffer(m);
      }
      for (const l of d.linien) {
        const geo = new THREE.BufferGeometry().setFromPoints(l);
        for (const [deckkraft, tiefe] of [
          [1, true],
          [0.55, false],
        ] as const) {
          const linie = new THREE.LineLoop(geo.clone(), new THREE.LineBasicMaterial({ color: farbe, transparent: true, opacity: deckkraft, depthTest: tiefe }));
          linie.renderOrder = 11;
          ohneTreffer(linie);
        }
        geo.dispose();
      }
    }
    this.spaeterZeichnen();
  }

  /** Begrenzungsquader eines Teils in Teil-Koordinaten */
  teilBox(e: Netzeintrag): THREE.Box3 {
    e.pick.geometry.computeBoundingBox();
    return e.pick.geometry.boundingBox!.clone();
  }

  private linieSvg: SVGSVGElement | null = null;

  /** Schnittlinie auf dem Bildschirm (clientX/clientY), `null` = weg */
  /** Gestrichelte Linie auf dem Bildschirm (Schneiden); mit `farbe` durchgezogen in dieser Farbe (Lineal) */
  linieZeigen(von: Bildpunkt | null, bis?: Bildpunkt, farbe?: string) {
    if (!von || !bis) {
      if (this.linieSvg) this.linieSvg.style.display = 'none';
      return;
    }
    if (!this.linieSvg) {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('class', 'schnittlinie');
      svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5;overflow:visible';
      for (const [farbe, breite, strich] of [
        ['rgba(0,0,0,0.55)', 4, ''],
        ['#ff5a5f', 2, '8 5'],
      ] as const) {
        const l = document.createElementNS(ns, 'line');
        l.setAttribute('stroke', farbe);
        l.setAttribute('stroke-width', String(breite));
        l.setAttribute('stroke-linecap', 'round');
        if (strich) l.setAttribute('stroke-dasharray', strich);
        svg.appendChild(l);
      }
      this.behaelter.appendChild(svg);
      this.linieSvg = svg;
    }
    const r = this.behaelter.getBoundingClientRect();
    const [rand, strich] = Array.from(this.linieSvg.querySelectorAll('line'));
    rand.setAttribute('stroke-width', farbe ? '6' : '4');
    strich.setAttribute('stroke', farbe ?? '#ff5a5f');
    strich.setAttribute('stroke-width', farbe ? '3' : '2');
    if (farbe) strich.removeAttribute('stroke-dasharray');
    else strich.setAttribute('stroke-dasharray', '8 5');
    for (const l of Array.from(this.linieSvg.querySelectorAll('line'))) {
      l.setAttribute('x1', String(von.x - r.left));
      l.setAttribute('y1', String(von.y - r.top));
      l.setAttribute('x2', String(bis.x - r.left));
      l.setAttribute('y2', String(bis.y - r.top));
    }
    this.linieSvg.style.display = '';
  }

  /**
   * Ebene durch eine Linie auf dem Bildschirm, senkrecht zum Bildschirm (wie ein Messer,
   * das man von vorn hineindrückt). Punkt und Normale in Koordinaten der Modellgruppe
   * (für ein Teil noch dessen Versatz abziehen); die Normale zeigt eher nach oben.
   */
  ebeneAusLinie(von: Bildpunkt, bis: Bildpunkt): { punkt: THREE.Vector3; normale: THREE.Vector3 } {
    const r = this.renderer.domElement.getBoundingClientRect();
    const raum = (p: Bildpunkt, tiefe: number) =>
      new THREE.Vector3(((p.x - r.left) / r.width) * 2 - 1, -((p.y - r.top) / r.height) * 2 + 1, tiefe).unproject(this.kamera);
    const a = raum(von, -1);
    const b = raum(bis, -1);
    const c = raum(von, 0.5);
    const normale = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    if (normale.z < -1e-9 || (Math.abs(normale.z) <= 1e-9 && normale.x + normale.y < 0)) normale.negate();
    return { punkt: this.zuLokal(a), normale };
  }

  /** Die sichtbaren Teile unter einer Linie auf dem Bildschirm (verdeckte, z. B. ein Stift im Loch, nicht) */
  teileUnterLinie(von: Bildpunkt, bis: Bildpunkt, proben = 96): Netzeintrag[] {
    const gefunden = new Set<Netzeintrag>();
    for (let i = 0; i <= proben; i++) {
      const t = this.treffer(von.x + ((bis.x - von.x) * i) / proben, von.y + ((bis.y - von.y) * i) / proben);
      if (t) gefunden.add(t.e);
    }
    return [...gefunden];
  }

  // ------------------------------------------------------------ Körper

  /**
   * Vorschau einer Standardform (Punkte in Teil-Koordinaten). `fest`: festgesetzt (deutlich),
   * sonst durchsichtig, solange sie der Maus folgt. `e`: Teil, an dem sie hängt (für den
   * Versatz beim Auseinanderziehen). null = weg.
   */
  koerperVorschau(netz: { pos: Float32Array; idx: Uint32Array } | null, farbe = '#ffffff', fest = false, e: Netzeintrag | null = null) {
    for (const k of [...this.koerper.children]) {
      this.koerper.remove(k);
      (k as THREE.Mesh).geometry.dispose();
    }
    if (netz) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(netz.pos, 3));
      geo.setIndex(new THREE.BufferAttribute(netz.idx, 1));
      this.koerperMaterial.color.set(farbe);
      this.koerperMaterial.opacity = fest ? 0.92 : 0.5;
      this.koerperMaterial.depthWrite = fest;
      const m = new THREE.Mesh(geo, this.koerperMaterial);
      m.renderOrder = fest ? 0 : 5;
      this.koerper.add(m);
      // Umriss, damit die Form auch auf gleichfarbigem Modell zu sehen ist
      const kanten = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo, 30),
        new THREE.LineBasicMaterial({ color: fest ? 0xffffff : 0xdfe6f0, transparent: true, opacity: fest ? 0.55 : 0.35, depthWrite: false }),
      );
      kanten.renderOrder = 6;
      this.koerper.add(kanten);
      this.koerper.position.copy(e ? e.pick.position : new THREE.Vector3());
    }
    this.spaeterZeichnen();
  }

  /** Liegt die Körper-Vorschau unter dem Zeiger? (zum Anfassen; ein paar Pixel Spielraum für dünne Körper) */
  aufKoerper(clientX: number, clientY: number): boolean {
    const netz = this.koerper.children.find((k): k is THREE.Mesh => (k as THREE.Mesh).isMesh);
    if (!netz) return false;
    const r = this.renderer.domElement.getBoundingClientRect();
    this.strahl.firstHitOnly = true;
    for (const [dx, dy] of [[0, 0], [-6, 0], [6, 0], [0, -6], [0, 6]]) {
      const zeiger = new THREE.Vector2(((clientX + dx - r.left) / r.width) * 2 - 1, -((clientY + dy - r.top) / r.height) * 2 + 1);
      this.strahl.setFromCamera(zeiger, this.kamera);
      if (this.strahl.intersectObject(netz, false).length > 0) return true;
    }
    return false;
  }

  /**
   * Werkzeug „Gitter“: Kasten zeigen (halb durchsichtig, Gitterlinien und Ecken immer sichtbar,
   * auch im Modell drin). `aktiv` = Ecke unter der Maus (größer und blau). null = weg.
   */
  /**
   * Gitter zeigen: Füll-Kasten (pos/idx, gerastert mit `linien`), Steuergitter (`kaefig`, Linien
   * zwischen benachbarten Punkten) und seine Punkte (`hell` hervorgehoben). null = weg.
   */
  gitterZeigen(
    d: {
      pos?: Float32Array;
      idx?: Uint32Array;
      linien?: Float32Array;
      kaefig: Float32Array;
      punkte: Float32Array;
      hell: Set<number>;
      /** fixierte Punkte (Rechtsklick) */
      fix?: Set<number>;
      warnen: boolean;
    } | null,
  ) {
    for (const k of [...this.gitter.children]) {
      this.gitter.remove(k);
      const o = k as THREE.Mesh;
      o.geometry.dispose();
      if (!Array.isArray(o.material) && ![...bereichMaterialien.values()].includes(o.material as THREE.PointsMaterial)) o.material.dispose();
    }
    if (d) {
      // Kasten in Signalfarbe (die Füllfarbe steht in der Seitenleiste): sichtbar auch auf
      // weißem Modell. Der Teil im Modell scheint schwach durch, die Linien liegen obenauf.
      const ton = d.warnen ? 0xf0a35a : 0x38b6ff;
      if (d.pos && d.idx) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(d.pos, 3));
        geo.setIndex(new THREE.BufferAttribute(d.idx, 1));
        geo.computeVertexNormals();
        const flaeche = new THREE.Mesh(
          geo,
          new THREE.MeshStandardMaterial({ color: ton, roughness: 0.6, metalness: 0, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide }),
        );
        flaeche.renderOrder = 7;
        const innen = new THREE.Mesh(
          geo,
          new THREE.MeshBasicMaterial({ color: ton, transparent: true, opacity: 0.12, depthTest: false, depthWrite: false, side: THREE.DoubleSide }),
        );
        innen.renderOrder = 6;
        this.gitter.add(innen, flaeche);
      }
      if (d.linien) {
        const lgeo = new THREE.BufferGeometry();
        lgeo.setAttribute('position', new THREE.BufferAttribute(d.linien, 3));
        const linien = new THREE.LineSegments(lgeo, new THREE.LineBasicMaterial({ color: ton, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false }));
        linien.renderOrder = 8;
        this.gitter.add(linien);
      }
      if (d.kaefig.length) {
        const kgeo = new THREE.BufferGeometry();
        kgeo.setAttribute('position', new THREE.BufferAttribute(d.kaefig, 3));
        const kaefig = new THREE.LineSegments(
          kgeo,
          new THREE.LineBasicMaterial({ color: d.warnen ? 0xf0a35a : 0xffffff, transparent: true, opacity: d.pos ? 0.5 : 0.8, depthTest: false, depthWrite: false }),
        );
        kaefig.renderOrder = 9;
        this.gitter.add(kaefig);
      }
      const normal: number[] = [];
      const hell: number[] = [];
      const fix: number[] = [];
      for (let i = 0; i < d.punkte.length / 3; i++) (d.fix?.has(i) ? fix : d.hell.has(i) ? hell : normal).push(d.punkte[i * 3], d.punkte[i * 3 + 1], d.punkte[i * 3 + 2]);
      for (const [liste, art] of [
        [normal, 'punkt'],
        [hell, 'hell'],
        [fix, 'fix'],
      ] as const) {
        if (!liste.length) continue;
        const pg = new THREE.BufferGeometry();
        pg.setAttribute('position', new THREE.Float32BufferAttribute(liste, 3));
        const punkte = new THREE.Points(pg, bereichPunktMaterial(art));
        punkte.renderOrder = 10;
        this.gitter.add(punkte);
      }
      for (const k of this.gitter.children) k.raycast = () => {};
    }
    this.spaeterZeichnen();
  }

  /**
   * Schnelle Abbildung Teil-Koordinaten → Bildschirm (clientX/clientY) für viele Punkte auf
   * einmal (Kamera wie gerade jetzt). false = hinter der Kamera.
   */
  bildschirmAbbildung(): (x: number, y: number, z: number, aus: number[]) => boolean {
    this.kamera.updateMatrixWorld();
    this.modellGruppe.updateMatrixWorld();
    const m = new THREE.Matrix4().multiplyMatrices(this.kamera.projectionMatrix, this.kamera.matrixWorldInverse).multiply(this.modellGruppe.matrixWorld);
    const e = m.elements;
    const r = this.renderer.domElement.getBoundingClientRect();
    return (x, y, z, aus) => {
      const w = e[3] * x + e[7] * y + e[11] * z + e[15];
      if (w <= 0) return false;
      const px = (e[0] * x + e[4] * y + e[8] * z + e[12]) / w;
      const py = (e[1] * x + e[5] * y + e[9] * z + e[13]) / w;
      aus[0] = r.left + ((px + 1) / 2) * r.width;
      aus[1] = r.top + ((1 - py) / 2) * r.height;
      return true;
    };
  }

  /** Strahl unter der Maus in Teil-Koordinaten (Ursprung an der Kamera) */
  strahlLokal(clientX: number, clientY: number): THREE.Ray {
    const r = this.renderer.domElement.getBoundingClientRect();
    const zeiger = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.strahl.setFromCamera(zeiger, this.kamera);
    const a = this.zuLokal(this.strahl.ray.origin.clone());
    const b = this.zuLokal(this.strahl.ray.origin.clone().add(this.strahl.ray.direction));
    return new THREE.Ray(a, b.sub(a).normalize());
  }

  /** Wo trifft die Maus die Druckplatte (z = 0)? Teil-Koordinaten, null = daneben */
  /** Punkt auf der waagerechten Ebene in Höhe z (Koordinaten der Modellgruppe) unter der Maus */
  aufHoehe(clientX: number, clientY: number, z: number): THREE.Vector3 | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const zeiger = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.strahl.setFromCamera(zeiger, this.kamera);
    // Ebene z in Modellkoordinaten → Welt
    const ebene = new THREE.Plane(new THREE.Vector3(0, 0, 1), -z).applyMatrix4(this.modellGruppe.matrixWorld);
    const hit = this.strahl.ray.intersectPlane(ebene, new THREE.Vector3());
    if (!hit) return null;
    // Nicht ins Unendliche (fast waagerechter Blick)
    if (hit.distanceTo(this.kamera.position) > this.kamera.position.distanceTo(this.steuerung.target) + 5000) return null;
    return this.zuLokal(hit);
  }

  /** Objekte beim Ziehen versetzt zeigen (null = alles zurück) */
  objektVersatzSetzen(nrs: number[] | null, x = 0, y = 0, z = 0) {
    this.objektVersatz = nrs === null ? null : { nrs: new Set(nrs), x, y, z };
    this.auseinanderSetzen(this.auseinanderFaktor);
  }

  /** Objekte beim Ziehen an einem Griff in neuer Größe zeigen (Faktor je Richtung; null = zurück) */
  objektSkalaSetzen(nrs: number[] | null, s: [number, number, number] = [1, 1, 1]) {
    if (nrs === null) this.objektSkala = null;
    else {
      // Wie im Rechenkern: Mitte in x/y und Unterseite bleiben stehen
      const box = this.objekteBox(nrs, false);
      const anker = new THREE.Vector3((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.min.z);
      this.objektSkala = { nrs: new Set(nrs), s, anker };
    }
    this.auseinanderSetzen(this.auseinanderFaktor);
  }

  // ------------------------------------------------------------ Auswahl und Griffe (Werkzeug „Objekt“)

  /** Gewählte Objekte mit Rahmen zeigen; `griffe`: dazu Griffe zum Größe-Ändern, `hoehe`: Griff für hoch/runter */
  auswahlSetzen(nrs: number[], griffe: boolean, hoehe = false) {
    this.auswahlNr = nrs;
    this.griffeAn = griffe;
    this.hoeheAn = hoehe && !griffe;
    this.auswahlBauen();
    this.zeichnen();
  }

  /** Umriss von Objekten in Teil-Koordinaten; `wieGezeigt`: mit Vorschau (Ziehen, Größe, Auseinander) */
  objekteBox(nrs: readonly number[], wieGezeigt = true): THREE.Box3 {
    const box = new THREE.Box3();
    for (const e of this.netze) {
      if (!nrs.includes(e.objektNr)) continue;
      e.pick.geometry.computeBoundingBox();
      const b = e.pick.geometry.boundingBox!.clone();
      if (wieGezeigt) {
        e.pick.updateMatrix();
        b.applyMatrix4(e.pick.matrix);
      }
      box.union(b);
    }
    return box;
  }

  /** Messen: bis zu zwei Punkte (Modell-Koordinaten) und der Text fürs Schild in der Mitte der Linie */
  messungSetzen(punkte: THREE.Vector3[], text = '') {
    this.messPunkte = punkte.map((p) => p.clone());
    const g = this.messGruppe;
    for (const k of [...g.children]) {
      g.remove(k);
      (k as THREE.Points).geometry.dispose();
    }
    if (punkte.length) {
      const lage = () => new THREE.Float32BufferAttribute(punkte.flatMap((p) => [p.x, p.y, p.z]), 3);
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', lage());
      const pt = new THREE.Points(pg, this.messPunktMaterial);
      pt.renderOrder = 1000;
      pt.raycast = () => {};
      g.add(pt);
      if (punkte.length > 1) {
        const lg = new THREE.BufferGeometry();
        lg.setAttribute('position', lage());
        const l = new THREE.Line(lg, this.messLinieMaterial);
        l.renderOrder = 1000;
        l.raycast = () => {};
        g.add(l);
      }
    }
    this.messSchild.textContent = text;
    this.spaeterZeichnen();
  }

  private messSchildSetzen() {
    const s = this.messSchild;
    const p = this.messPunkte;
    if (!s) return;
    if (p.length < 2 || !s.textContent) {
      s.hidden = true;
      return;
    }
    const q = this.aufBildschirm((p[0].x + p[1].x) / 2, (p[0].y + p[1].y) / 2, (p[0].z + p[1].z) / 2);
    s.hidden = false;
    s.style.left = `${q.x}px`;
    s.style.top = `${q.y}px`;
  }

  private auswahlBauen() {
    const g = this.auswahlGruppe;
    for (const k of [...g.children]) {
      g.remove(k);
      if (k instanceof THREE.LineSegments) k.geometry.dispose();
    }
    const box = this.objekteBox(this.auswahlNr);
    if (box.isEmpty()) return;
    const { min: a, max: b } = box;
    const kanten = [
      [a.x, a.y, a.z, b.x, a.y, a.z], [b.x, a.y, a.z, b.x, b.y, a.z], [b.x, b.y, a.z, a.x, b.y, a.z], [a.x, b.y, a.z, a.x, a.y, a.z],
      [a.x, a.y, b.z, b.x, a.y, b.z], [b.x, a.y, b.z, b.x, b.y, b.z], [b.x, b.y, b.z, a.x, b.y, b.z], [a.x, b.y, b.z, a.x, a.y, b.z],
      [a.x, a.y, a.z, a.x, a.y, b.z], [b.x, a.y, a.z, b.x, a.y, b.z], [b.x, b.y, a.z, b.x, b.y, b.z], [a.x, b.y, a.z, a.x, b.y, b.z],
    ].flat();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(kanten, 3));
    const rahmen = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: this.hell ? 0x2b313b : 0xffffff, transparent: true, opacity: this.hell ? 0.7 : 0.6, depthTest: false }));
    rahmen.renderOrder = 11;
    rahmen.raycast = () => {};
    g.add(rahmen);
    if (a.z > 0.05) {
      // Schwebt: gestrichelt hinunter zur Platte und der Umriss darauf
      const lot = [
        [a.x, a.y, 0, b.x, a.y, 0], [b.x, a.y, 0, b.x, b.y, 0], [b.x, b.y, 0, a.x, b.y, 0], [a.x, b.y, 0, a.x, a.y, 0],
        [a.x, a.y, 0, a.x, a.y, a.z], [b.x, a.y, 0, b.x, a.y, a.z], [b.x, b.y, 0, b.x, b.y, a.z], [a.x, b.y, 0, a.x, b.y, a.z],
      ].flat();
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.Float32BufferAttribute(lot, 3));
      const l = new THREE.LineSegments(lg, new THREE.LineDashedMaterial({ color: 0xffbe0b, dashSize: 2, gapSize: 1.5, transparent: true, opacity: 0.8, depthTest: false }));
      l.computeLineDistances();
      l.renderOrder = 11;
      l.raycast = () => {};
      g.add(l);
    }
    if (!this.griffeAn && !this.hoeheAn) return;
    const groesse = this.griffGroesse(box);
    const gr0 = this.griffe();
    const h = gr0.find((gr) => gr.art === 'hoehe');
    if (h) {
      // Stiel vom Rahmen zum Höhen-Griff
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.Float32BufferAttribute([h.mass.x, h.mass.y, h.mass.z, h.punkt.x, h.punkt.y, h.punkt.z], 3));
      const stiel = new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ color: 0xffbe0b, depthTest: false }));
      stiel.renderOrder = 998;
      stiel.raycast = () => {};
      g.add(stiel);
    }
    for (const gr of gr0) {
      const m = new THREE.Mesh(gr.art === 'hoehe' ? this.hoeheGeo : this.griffGeo, this.griffMaterial[gr.art]);
      m.position.copy(gr.punkt);
      m.scale.setScalar(gr.art === 'hoehe' ? groesse * 1.25 : groesse);
      // Zuletzt und über allem zeichnen, damit kein Griff hinter dem Modell oder der Platte verschwindet
      m.renderOrder = 999;
      m.raycast = () => {};
      g.add(m);
    }
  }

  private griffGroesse(box: THREE.Box3): number {
    return THREE.MathUtils.clamp(box.getSize(new THREE.Vector3()).length() * 0.03, 1.2, 6);
  }

  /**
   * Griffe am Rahmen der Auswahl. Größe: Seiten links/rechts (x), vorne/hinten (y), oben (z),
   * obere Ecken. Verschieben: ein Griff ein Stück über der Mitte oben (hoch/runter).
   */
  griffe(): Griff[] {
    const box = this.objekteBox(this.auswahlNr);
    if (box.isEmpty()) return [];
    const { min: a, max: b } = box;
    const m = box.getCenter(new THREE.Vector3());
    const unten = new THREE.Vector3(m.x, m.y, a.z);
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    if (this.hoeheAn) {
      const ueber = this.griffGroesse(box) * 4;
      return [{ art: 'hoehe', punkt: v(m.x, m.y, b.z + ueber), mass: v(m.x, m.y, b.z) }];
    }
    if (!this.griffeAn) return [];
    return [
      { art: 'x', punkt: v(b.x, m.y, m.z), mass: m.clone() },
      { art: 'x', punkt: v(a.x, m.y, m.z), mass: m.clone() },
      { art: 'y', punkt: v(m.x, b.y, m.z), mass: m.clone() },
      { art: 'y', punkt: v(m.x, a.y, m.z), mass: m.clone() },
      { art: 'z', punkt: v(m.x, m.y, b.z), mass: unten.clone() },
      ...[v(a.x, a.y, b.z), v(b.x, a.y, b.z), v(b.x, b.y, b.z), v(a.x, b.y, b.z)].map((p) => ({ art: 'ecke' as const, punkt: p, mass: unten.clone() })),
    ];
  }

  /** Griff unter dem Bildschirmpunkt (höchstens 12 Pixel daneben) */
  griffBei(x: number, y: number): Griff | null {
    if (!this.griffeAn && !this.hoeheAn) return null;
    let best: Griff | null = null;
    let abstand = 12;
    for (const g of this.griffe()) {
      const q = this.aufBildschirm(g.punkt.x, g.punkt.y, g.punkt.z);
      const d = Math.hypot(q.x - x, q.y - y);
      if (d < abstand) {
        abstand = d;
        best = g;
      }
    }
    return best;
  }

  /**
   * Höhe (z, Teil-Koordinaten) unter der Maus auf der senkrechten Ebene durch `punkt`, die zur
   * Kamera schaut. null, wenn man fast genau von oben oder unten blickt.
   */
  hoeheUnterMaus(punkt: THREE.Vector3, x: number, y: number): number | null {
    const r = this.strahlLokal(x, y);
    const n = new THREE.Vector3(r.direction.x, r.direction.y, 0);
    if (n.length() < 0.08) return null;
    n.normalize();
    const hit = r.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, punkt), new THREE.Vector3());
    if (!hit || hit.distanceTo(punkt) > 5000) return null;
    return hit.z;
  }

  /** Wie weit an einem Griff gezogen ist: Faktor 1 = gleich, 2 = doppelt so weit vom Messpunkt */
  griffFaktor(g: Griff, x: number, y: number): number {
    const a = this.aufBildschirm(g.mass.x, g.mass.y, g.mass.z);
    const h = this.aufBildschirm(g.punkt.x, g.punkt.y, g.punkt.z);
    const dx = h.x - a.x;
    const dy = h.y - a.y;
    const l2 = dx * dx + dy * dy;
    if (l2 < 4) return 1;
    return ((x - a.x) * dx + (y - a.y) * dy) / l2;
  }


  aufPlatte(clientX: number, clientY: number): THREE.Vector3 | null {
    if (!this.platte.visible) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    const zeiger = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.strahl.setFromCamera(zeiger, this.kamera);
    const hit = this.strahl.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
    if (!hit) return null;
    const [b, t] = this.bett;
    if (hit.x < 0 || hit.y < 0 || hit.x > b || hit.y > t) return null;
    return this.zuLokal(hit);
  }

  // ------------------------------------------------------------ Bereich

  /**
   * Entwurf eines Bereichs: Klickpunkte und Linie (xyz hintereinander, Teil-Koordinaten).
   * `ersterHell`: der erste Punkt leuchtet (ein Klick darauf schließt). null = weg.
   */
  bereichEntwurfZeigen(e: Netzeintrag | null, punkte: number[] = [], linie: number[] = [], ersterHell = false, fix: ReadonlySet<number> = new Set(), mitten: number[] = []) {
    for (const k of [...this.bereichEntwurf.children]) {
      this.bereichEntwurf.remove(k);
      (k as THREE.Mesh).geometry.dispose();
    }
    if (e && punkte.length) {
      this.bereichEntwurf.position.copy(e.pick.position);
      if (linie.length >= 6) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(linie, 3));
        const l = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: BEREICH_FARBE, depthTest: false, depthWrite: false, transparent: true }));
        l.renderOrder = 12;
        l.frustumCulled = false;
        this.bereichEntwurf.add(l);
      }
      const erster = new THREE.BufferGeometry();
      erster.setAttribute('position', new THREE.Float32BufferAttribute(fix.has(0) ? [] : punkte.slice(0, 3), 3));
      const p1 = new THREE.Points(erster, bereichPunktMaterial(ersterHell ? 'hell' : 'erster'));
      const rest = new THREE.BufferGeometry();
      const restListe: number[] = [];
      const fixListe: number[] = [];
      for (let i = 0; i < punkte.length / 3; i++) {
        if (fix.has(i)) fixListe.push(punkte[i * 3], punkte[i * 3 + 1], punkte[i * 3 + 2]);
        else if (i > 0) restListe.push(punkte[i * 3], punkte[i * 3 + 1], punkte[i * 3 + 2]);
      }
      rest.setAttribute('position', new THREE.Float32BufferAttribute(restListe, 3));
      const p2 = new THREE.Points(rest, bereichPunktMaterial('punkt'));
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.Float32BufferAttribute(fixListe, 3));
      const p3 = new THREE.Points(fg, bereichPunktMaterial('fix'));
      // Mitten der Linien: ziehen biegt die Linie zum Bogen
      const mg = new THREE.BufferGeometry();
      mg.setAttribute('position', new THREE.Float32BufferAttribute(mitten.filter((_, i) => Number.isFinite(mitten[i - (i % 3)])), 3));
      const p4 = new THREE.Points(mg, bereichPunktMaterial('mitte'));
      for (const p of [p4, p2, p1, p3]) {
        p.renderOrder = 13;
        p.frustumCulled = false;
        this.bereichEntwurf.add(p);
      }
    }
    this.spaeterZeichnen();
  }

  /**
   * Freier Schnitt (Koordinaten der Modellgruppe): Punkte und Linie, dazu die Schnittwände
   * gerade in `richtung` (so weit wie `laenge` je Seite, Mitte bei `mitte` entlang der
   * Richtung). Offene Enden laufen um `ende` weiter (wie der Schnitt). `maus`: gestrichelte
   * Linie vom letzten Punkt zur Maus. `ersterHell`: ein Klick auf den ersten Punkt schließt.
   * `form`: ein Teil, das als Form dient, durchscheinend in der Schnittfarbe. Ohne Punkte und Form = weg.
   */
  freiSchnittZeigen(a: {
    punkte: THREE.Vector3[];
    /** Linie mit Bögen (sonst die Punkte) */
    linie?: THREE.Vector3[];
    /** Rauten mitten auf den Linienstücken (zum Biegen) */
    mitten?: THREE.Vector3[];
    geschlossen: boolean;
    richtung: THREE.Vector3 | null;
    mitte: number;
    laenge: number;
    ende: number;
    maus?: THREE.Vector3 | null;
    ersterHell?: boolean;
    form?: Netzeintrag | null;
  }) {
    const g = this.freiGruppe;
    for (const k of [...g.children]) {
      g.remove(k);
      const m = k as THREE.Mesh;
      if (m.geometry && !m.userData.geteilt) m.geometry.dispose();
      const mat = m.material as THREE.Material;
      if (mat && ![...bereichMaterialien.values()].includes(mat as THREE.PointsMaterial)) mat.dispose();
    }
    const farbe = new THREE.Color(SCHNITT_FARBE_FREI);
    const { punkte, richtung: d } = a;
    if (a.form) {
      const m = new THREE.Mesh(
        a.form.pick.geometry,
        new THREE.MeshBasicMaterial({ color: farbe, transparent: true, opacity: 0.35, depthTest: false, depthWrite: false, side: THREE.DoubleSide }),
      );
      m.userData.geteilt = true;
      m.position.copy(a.form.pick.position);
      m.renderOrder = 12;
      m.raycast = () => {};
      g.add(m);
      const kanten = new THREE.LineSegments(new THREE.EdgesGeometry(a.form.pick.geometry, 30), new THREE.LineBasicMaterial({ color: farbe, depthTest: false, transparent: true }));
      kanten.position.copy(a.form.pick.position);
      kanten.renderOrder = 13;
      kanten.raycast = () => {};
      g.add(kanten);
    }
    if (punkte.length && d) {
      const lp = a.linie ?? punkte;
      const linie = lp.flatMap((p) => [p.x, p.y, p.z]);
      if (a.geschlossen) linie.push(lp[0].x, lp[0].y, lp[0].z);
      if (linie.length >= 6) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(linie, 3));
        const l = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: farbe, depthTest: false, depthWrite: false, transparent: true }));
        l.renderOrder = 12;
        l.frustumCulled = false;
        l.raycast = () => {};
        g.add(l);
      }
      if (a.maus && !a.geschlossen) {
        const p = punkte[punkte.length - 1];
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute([p.x, p.y, p.z, a.maus.x, a.maus.y, a.maus.z], 3));
        const l = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: farbe, depthTest: false, depthWrite: false, transparent: true, opacity: 0.8, dashSize: 1.5, gapSize: 1 }));
        l.computeLineDistances();
        l.renderOrder = 12;
        l.frustumCulled = false;
        l.raycast = () => {};
        g.add(l);
      }
      // Wände: je Linienstück ein Streifen entlang der Schnittrichtung
      const stuecke: [THREE.Vector3, THREE.Vector3][] = [];
      for (let i = 0; i + 1 < lp.length; i++) stuecke.push([lp[i], lp[i + 1]]);
      if (a.geschlossen && lp.length >= 3) stuecke.push([lp[lp.length - 1], lp[0]]);
      if (!a.geschlossen && lp.length >= 2) {
        const n = lp.length;
        const r0 = lp[0].clone().sub(lp[1]).normalize();
        const r1 = lp[n - 1].clone().sub(lp[n - 2]).normalize();
        stuecke.push([lp[0], lp[0].clone().addScaledVector(r0, a.ende)]);
        stuecke.push([lp[n - 1], lp[n - 1].clone().addScaledVector(r1, a.ende)]);
      }
      if (stuecke.length) {
        const pos: number[] = [];
        const kanten: number[] = [];
        const lage = (p: THREE.Vector3, t: number) => p.clone().addScaledVector(d, t - p.dot(d) + a.mitte);
        for (const [p, q] of stuecke) {
          const [p0, p1, q0, q1] = [lage(p, -a.laenge), lage(p, a.laenge), lage(q, -a.laenge), lage(q, a.laenge)];
          pos.push(...p0.toArray(), ...q0.toArray(), ...q1.toArray(), ...p0.toArray(), ...q1.toArray(), ...p1.toArray());
        }
        for (const p of punkte) kanten.push(...lage(p, -a.laenge).toArray(), ...lage(p, a.laenge).toArray());
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        const wand = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: farbe, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
        wand.renderOrder = 11;
        wand.frustumCulled = false;
        wand.raycast = () => {};
        g.add(wand);
        const kg = new THREE.BufferGeometry();
        kg.setAttribute('position', new THREE.Float32BufferAttribute(kanten, 3));
        const k = new THREE.LineSegments(kg, new THREE.LineBasicMaterial({ color: farbe, transparent: true, opacity: 0.45, depthWrite: false }));
        k.renderOrder = 11;
        k.frustumCulled = false;
        k.raycast = () => {};
        g.add(k);
      }
      const erster = new THREE.BufferGeometry();
      erster.setAttribute('position', new THREE.Float32BufferAttribute(punkte[0].toArray(), 3));
      const rest = new THREE.BufferGeometry();
      rest.setAttribute('position', new THREE.Float32BufferAttribute(punkte.slice(1).flatMap((p) => p.toArray()), 3));
      const rauten = new THREE.BufferGeometry();
      rauten.setAttribute('position', new THREE.Float32BufferAttribute((a.mitten ?? []).flatMap((p) => p.toArray()), 3));
      for (const p of [
        new THREE.Points(rauten, bereichPunktMaterial('mitte')),
        new THREE.Points(rest, bereichPunktMaterial('punkt')),
        new THREE.Points(erster, bereichPunktMaterial(a.ersterHell ? 'hell' : 'erster')),
      ]) {
        p.renderOrder = 13;
        p.frustumCulled = false;
        p.raycast = () => {};
        g.add(p);
      }
    }
    this.spaeterZeichnen();
  }

  /** Box eines Teils, wie es gerade gezeigt wird (Koordinaten der Modellgruppe) */
  teilBoxGezeigt(e: Netzeintrag): THREE.Box3 {
    if (!e.pick.geometry.boundingBox) e.pick.geometry.computeBoundingBox();
    return e.pick.geometry.boundingBox!.clone().translate(e.pick.position);
  }

  /**
   * „Heile Stelle übertragen“: Umrisse in Teil-Koordinaten (je Umriss xyz hintereinander,
   * geschlossen). `schwebend` = am Mauszeiger (hell), `aktuell` = die übertragene Stelle (blass).
   */
  stempelZeigen(e: Netzeintrag | null, schwebend: number[][] = [], aktuell: number[][] = []) {
    for (const k of [...this.stempel.children]) {
      this.stempel.remove(k);
      (k as THREE.Line).geometry.dispose();
    }
    if (e) {
      this.stempel.position.copy(e.pick.position);
      const linie = (xyz: number[], deck: number, tiefe: boolean) => {
        if (xyz.length < 9) return;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
        const l = new THREE.LineLoop(geo, new THREE.LineBasicMaterial({ color: STEMPEL_FARBE, transparent: true, opacity: deck, depthTest: tiefe, depthWrite: false }));
        l.renderOrder = 14;
        l.frustumCulled = false;
        this.stempel.add(l);
      };
      // sichtbar hell, verdeckt nur angedeutet
      for (const u of aktuell) {
        linie(u, 0.55, true);
        linie(u, 0.15, false);
      }
      for (const u of schwebend) {
        linie(u, 1, true);
        linie(u, 0.3, false);
      }
    }
    this.spaeterZeichnen();
  }

  /** Richtungen „rechts“ und „oben“ auf dem Bildschirm in Teil-Koordinaten (Länge 1) */
  bildschirmRichtungen(): { rechts: THREE.Vector3; oben: THREE.Vector3 } {
    const o = this.kamera.getWorldPosition(new THREE.Vector3());
    const q = this.kamera.getWorldQuaternion(new THREE.Quaternion());
    const lokal = (v: THREE.Vector3) => {
      const a = this.zuLokal(o.clone());
      return this.zuLokal(o.clone().add(v.applyQuaternion(q))).sub(a).normalize();
    };
    return { rechts: lokal(new THREE.Vector3(1, 0, 0)), oben: lokal(new THREE.Vector3(0, 1, 0)) };
  }

  /** Markierten Bereich eines Teils zeigen (leicht eingefärbt, mit Rand); null = keiner */
  bereichZeigen(e: Netzeintrag | null, f?: Formung) {
    for (const k of [...this.bereichMarkiert.children]) {
      this.bereichMarkiert.remove(k);
      (k as THREE.Mesh).geometry.dispose();
    }
    this.bereichDaten = null;
    if (e && f) {
      const dreiecke = f.bereichDreiecke();
      if (dreiecke.length) {
        this.bereichMarkiert.position.copy(e.pick.position);
        const index = new Uint32Array(dreiecke.length * 3);
        dreiecke.forEach((d, i) => index.set(f.idx.subarray(d * 3, d * 3 + 3), i * 3));
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(f.pos.subarray(0, f.nP * 3), 3));
        geo.setIndex(new THREE.BufferAttribute(index, 1));
        const flaeche = new THREE.Mesh(
          geo,
          new THREE.MeshBasicMaterial({
            color: BEREICH_FARBE,
            transparent: true,
            opacity: 0.35,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -4,
          }),
        );
        flaeche.renderOrder = 9;
        flaeche.frustumCulled = false;
        flaeche.raycast = () => {};
        const rand = f.bereichRand();
        const randGeo = new THREE.BufferGeometry();
        randGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((rand.length / 3) * 6), 3));
        const linie = new THREE.LineSegments(randGeo, new THREE.LineBasicMaterial({ color: 0xffffff }));
        linie.renderOrder = 9;
        linie.frustumCulled = false;
        linie.raycast = () => {};
        this.bereichMarkiert.add(flaeche, linie);
        this.bereichSichtbar();
        this.bereichDaten = { e, f, rand };
        this.bereichRandLegen();
      }
    }
    this.spaeterZeichnen();
  }

  /** Bereich hat sich bewegt (Heben): Fläche und Rand nachziehen */
  bereichBewegt() {
    const b = this.bereichDaten;
    if (!b) return;
    const [flaeche] = this.bereichMarkiert.children as THREE.Mesh[];
    const pos = flaeche.geometry.getAttribute('position') as THREE.BufferAttribute;
    if (pos.array.buffer !== b.f.pos.buffer || pos.count !== b.f.nP) {
      this.bereichZeigen(b.e, b.f);
      return;
    }
    pos.needsUpdate = true;
    this.bereichRandLegen();
    this.spaeterZeichnen();
  }

  private bereichRandLegen() {
    const b = this.bereichDaten!;
    const linie = this.bereichMarkiert.children[1] as THREE.LineSegments;
    const at = linie.geometry.getAttribute('position') as THREE.BufferAttribute;
    const a = at.array as Float32Array;
    const { pos: p, fn } = b.f;
    const r = b.rand;
    // etwas über der Fläche, damit die Linie nicht im Netz verschwindet
    const ab = 0.06;
    for (let i = 0, o = 0; i < r.length; i += 3, o += 6) {
      const t = r[i + 2];
      for (let k = 0; k < 3; k++) {
        a[o + k] = p[r[i] * 3 + k] + fn[t * 3 + k] * ab;
        a[o + 3 + k] = p[r[i + 1] * 3 + k] + fn[t * 3 + k] * ab;
      }
    }
    at.needsUpdate = true;
    linie.geometry.boundingSphere = null;
  }

  zeigerAus() {
    if (!this.zeiger.visible) return;
    this.zeiger.visible = false;
    this.spaeterZeichnen();
  }

  /** Gefundene Fehler rot auf dem Modell (Modell-Check) */
  private maengel: THREE.Mesh | null = null;

  /** Dreiecke (je 9 Zahlen, Teil-Koordinaten) rot zeigen, wo `blau` gilt blau; null = weg */
  maengelZeigen(ecken: Float32Array | null, blau: readonly boolean[] = []) {
    if (this.maengel) {
      this.maengel.removeFromParent();
      this.maengel.geometry.dispose();
      (this.maengel.material as THREE.Material).dispose();
      this.maengel = null;
    }
    if (ecken?.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(ecken, 3));
      const farben = new Float32Array(ecken.length);
      const [rot, hellblau] = [new THREE.Color(0xff2d2d), new THREE.Color(0x00b4ff)];
      for (let i = 0; i < farben.length; i += 3) (blau[Math.floor(i / 9)] ? hellblau : rot).toArray(farben, i);
      geo.setAttribute('color', new THREE.BufferAttribute(farben, 3));
      const m = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
      );
      m.renderOrder = 8;
      m.frustumCulled = false;
      m.raycast = () => {};
      this.modellGruppe.add(m);
      this.maengel = m;
    }
    this.spaeterZeichnen();
  }

  /**
   * Eine Stelle groß ins Bild holen, von der Seite, zu der sie zeigt (ohne `richtung`: von da, wo man gerade
   * steht). Ist sie von dort verdeckt, dann von da, wo man am meisten von ihr sieht.
   */
  stelleZeigen(mitte: [number, number, number], radius: number, richtung: [number, number, number] | null, proben: readonly Sichtprobe[] = []) {
    const ort = this.modellGruppe.localToWorld(new THREE.Vector3(...mitte));
    const blick = this.kamera.position.clone().sub(this.steuerung.target).normalize();
    if (richtung) {
      // Halb von dort, halb wie bisher, damit man noch weiß, wo man ist; nie genau senkrecht
      const r = new THREE.Vector3(...richtung).normalize();
      const misch = blick.clone().multiplyScalar(0.4).add(r);
      if (misch.lengthSq() > 0.05) blick.copy(misch.normalize());
      if (Math.hypot(blick.x, blick.y) < 0.15) blick.add(new THREE.Vector3(0, -0.2, 0)).normalize();
    }
    if (proben.length) {
      this.modellGruppe.updateMatrixWorld(true);
      const netze = this.netze.map((n) => n.pick);
      const strahl = new THREE.Raycaster();
      strahl.firstHitOnly = true;
      const verstellt = (von: [number, number, number], zu: [number, number, number]) => {
        strahl.set(this.modellGruppe.localToWorld(new THREE.Vector3(...von)), new THREE.Vector3(...zu));
        return strahl.intersectObjects(netze, false).length > 0;
      };
      blick.set(...besteSicht(proben, [blick.x, blick.y, blick.z], verstellt));
    }
    this.rahmen(new THREE.Box3().setFromCenterAndSize(ort, new THREE.Vector3().setScalar(Math.max(8, radius * 2.5))), blick);
  }

  /** Rote Kringel an Stellen in Teil-Koordinaten (null = weg). Sie scheinen durchs Modell. */
  markieren(punkte: [number, number, number][] | null) {
    if (this.marken) {
      this.modellGruppe.remove(this.marken);
      this.marken.geometry.dispose();
      this.marken = null;
    }
    if (punkte && punkte.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(punkte.flat(), 3));
      this.marken = new THREE.Points(geo, markenMaterial());
      this.marken.renderOrder = 10;
      this.marken.frustumCulled = false;
      this.modellGruppe.add(this.marken);
    }
    this.spaeterZeichnen();
  }

  /** Kamera auf einen Punkt (Teil-Koordinaten) richten und nah heranfahren */
  hinsehen(punkt: [number, number, number], abstand = 25) {
    const welt = this.modellGruppe.localToWorld(new THREE.Vector3(...punkt));
    const richtung = this.kamera.position.clone().sub(this.steuerung.target).normalize();
    this.steuerung.target.copy(welt);
    this.kamera.position.copy(welt).addScaledVector(richtung, this.abstandFuer(abstand));
    this.nahFern();
    this.steuerung.update();
    this.zeichnen();
  }

  /** Begrenzungsquader eines Objekts (Teil-Koordinaten) */
  /** Alle Teile der Platte zusammen (Teil-Koordinaten wie objektBox) */
  alleBox(): THREE.Box3 {
    const box = new THREE.Box3();
    for (const e of this.netze) {
      // Nach dem Formen setzt die Anzeige die Box zurück, sonst gilt die gemerkte
      if (!e.pick.geometry.boundingBox) e.pick.geometry.computeBoundingBox();
      box.union(e.pick.geometry.boundingBox!);
    }
    return box;
  }

  objektBox(objektNr: number): THREE.Box3 {
    const box = new THREE.Box3();
    for (const e of this.netze) {
      if (e.objektNr !== objektNr) continue;
      e.pick.geometry.computeBoundingBox();
      box.union(e.pick.geometry.boundingBox!);
    }
    return box;
  }

  // ------------------------------------------------------------ Auseinanderziehen

  /** Gibt es Objekte aus mehreren Teilen (dann lohnt Auseinanderziehen)? */
  get mehrteilig(): boolean {
    const zahl = new Map<number, number>();
    for (const e of this.netze) zahl.set(e.objektNr, (zahl.get(e.objektNr) ?? 0) + 1);
    return [...zahl.values()].some((n) => n > 1);
  }

  /**
   * Zieht die Teile jedes Objekts auseinander: jedes Teil wandert von der Mitte des
   * Objekts weg, um `faktor` mal den Abstand seiner Mitte (0 = zusammengebaut).
   * Nur Anzeige, das Modell bleibt, wie es ist.
   */
  auseinanderSetzen(faktor: number, zeichnen = true) {
    this.auseinanderFaktor = faktor;
    const mitten = new Map<number, THREE.Vector3>();
    for (const e of this.netze) {
      if (!mitten.has(e.objektNr)) mitten.set(e.objektNr, this.objektBox(e.objektNr).getCenter(new THREE.Vector3()));
    }
    const versatz = this.netze.map((e) => {
      e.pick.geometry.computeBoundingBox();
      const mitte = e.pick.geometry.boundingBox!.getCenter(new THREE.Vector3());
      return mitte.sub(mitten.get(e.objektNr)!).multiplyScalar(faktor);
    });
    // Nichts unter die Druckplatte: das unterste Teil jedes Objekts bleibt stehen, der Rest geht nach oben
    const tiefste = new Map<number, number>();
    this.netze.forEach((e, i) => tiefste.set(e.objektNr, Math.min(tiefste.get(e.objektNr) ?? 0, versatz[i].z)));
    for (const [i, e] of this.netze.entries()) {
      const v = versatz[i];
      v.z -= tiefste.get(e.objektNr)!;
      const o = this.objektVersatz;
      if (o && o.nrs.has(e.objektNr)) {
        v.x += o.x;
        v.y += o.y;
        v.z += o.z;
      }
      const sk = this.objektSkala;
      if (sk && sk.nrs.has(e.objektNr)) {
        // Punkt p erscheint bei Anker + Faktor · (p − Anker) + Versatz
        v.x += sk.anker.x * (1 - sk.s[0]);
        v.y += sk.anker.y * (1 - sk.s[1]);
        v.z += sk.anker.z * (1 - sk.s[2]);
        e.basis.scale.set(...sk.s);
        e.pick.scale.set(...sk.s);
      } else {
        e.basis.scale.set(1, 1, 1);
        e.pick.scale.set(1, 1, 1);
      }
      e.basis.position.copy(v);
      e.pick.position.copy(v);
      e.basis.updateMatrixWorld(true);
      e.pick.updateMatrixWorld(true);
    }
    this.auswahlBauen();
    if (zeichnen) this.zeichnen();
  }

  // ------------------------------------------------------------ Schnittansicht

  /** Wie weit die Ansicht aufgeschnitten ist: 0 = aus, 1 = ganz durch */
  get schnittAnteil(): number {
    if (this.schnittTiefe === null) return 0;
    const radius = this.sichtbareBox(false).getBoundingSphere(new THREE.Sphere()).radius || 50;
    return THREE.MathUtils.clamp((this.schnittTiefe + radius) / (2 * radius), 0, 1);
  }

  /** Aufschneiden per Regler: 0 = aus, 1 = ganz durch */
  schnittSetzen(anteil: number) {
    const radius = this.sichtbareBox(false).getBoundingSphere(new THREE.Sphere()).radius || 50;
    if (anteil <= 0) return this.schnitt(null);
    this.schnittTiefe = -radius + THREE.MathUtils.clamp(anteil, 0, 1) * 2 * radius;
    return this.schnitt(0);
  }

  /** Schnitt verschieben (Alt+Mausrad). `null` schaltet ihn aus. */
  schnitt(schritt: number | null) {
    if (schritt === null) {
      this.schnittTiefe = null;
    } else {
      const radius = this.sichtbareBox(false).getBoundingSphere(new THREE.Sphere()).radius || 50;
      const start = this.schnittTiefe ?? -radius;
      this.schnittTiefe = THREE.MathUtils.clamp(start + schritt * radius * 0.04, -radius, radius);
      if (this.schnittTiefe <= -radius) this.schnittTiefe = null;
    }
    this.ebenenSetzen();
    this.schnittAktualisieren();
    this.zeichnen();
    return this.schnittTiefe !== null;
  }

  /** Schnittebenen (Aufschneiden, Aufbau) an alle Materialien des Modells */
  private ebenenSetzen() {
    const ebenen: THREE.Plane[] = [];
    if (this.schnittTiefe !== null) ebenen.push(this.schnittEbene);
    if (this.kappeZ !== null) ebenen.push(this.kappeEbene);
    const neu = ebenen.length !== this.ebenenZahl;
    this.ebenenZahl = ebenen.length;
    for (const m of [this.material, this.stueckMaterial, this.kantenMaterial, ...this.kappen.map((k) => k.netz.material as THREE.Material)]) {
      m.clippingPlanes = ebenen.length ? ebenen : null;
      if (neu) m.needsUpdate = true;
    }
  }

  /**
   * Aufbau wie beim Drucken: nur bis zur Höhe z (Teil-Koordinaten, Höhe über der Platte) zeigen. Oben
   * offen sieht man in jedes Teil hinein; die Innenseite erscheint flach in seiner Grundfarbe, wie die
   * Füllung, die der Drucker in dieser Farbe legt. null = ganzes Modell.
   */
  hoeheKappen(z: number | null) {
    if (z === this.kappeZ) return;
    const war = this.kappeZ !== null;
    this.kappeZ = z;
    if (z !== null) this.kappeEbene.constant = z + this.modellGruppe.position.z;
    if (war !== (z !== null)) {
      this.kappenWeg();
      if (z !== null) {
        for (const e of this.netze) {
          const grund = (this.farben[e.tb.grund - 1] ?? GRAU).clone().multiplyScalar(0.78);
          const netz = new THREE.Mesh(e.basis.geometry, new THREE.MeshBasicMaterial({ color: grund, side: THREE.BackSide }));
          netz.raycast = () => {};
          netz.frustumCulled = e.basis.frustumCulled;
          e.basis.add(netz);
          this.kappen.push({ e, netz });
        }
      }
      this.ebenenSetzen();
    }
    this.zeichnen();
  }

  private kappenWeg() {
    for (const { e, netz } of this.kappen) {
      e.basis.remove(netz);
      (netz.material as THREE.Material).dispose();
    }
    this.kappen = [];
  }

  private schnittAktualisieren() {
    if (this.schnittTiefe === null) return;
    const vorwaerts = this.kamera.getWorldDirection(new THREE.Vector3());
    const punkt = this.steuerung.target.clone().addScaledVector(vorwaerts, this.schnittTiefe);
    this.schnittEbene.setFromNormalAndCoplanarPoint(vorwaerts, punkt);
  }

  // ------------------------------------------------------------ Kamera

  private rahmen(box: THREE.Box3, richtung: THREE.Vector3) {
    const kugel = box.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(kugel.radius, 5);
    const halberWinkel = THREE.MathUtils.degToRad(this.kamera.fov / 2);
    const breiteFaktor = Math.min(1, this.kamera.aspect);
    const abstand = ((radius / Math.sin(halberWinkel)) * 1.12) / Math.max(breiteFaktor, 0.5);
    const ziel = kugel.center;
    this.kamera.position.copy(ziel).addScaledVector(richtung.clone().normalize(), abstand);
    this.nahFern(abstand);
    this.steuerung.target.copy(ziel);
    this.steuerung.update();
    this.zeichnen();
  }

  /** Kamera merken; die Funktion stellt sie wieder her (Bilder für die KI ändern die Ansicht des Nutzers nicht) */
  kameraMerken(): () => void {
    const pos = this.kamera.position.clone();
    const ziel = this.steuerung.target.clone();
    const oben = this.kamera.up.clone();
    return () => {
      this.kamera.position.copy(pos);
      this.kamera.up.copy(oben);
      this.steuerung.target.copy(ziel);
      this.nahFern();
      this.steuerung.update();
      this.zeichnen();
    };
  }

  /** Höhe des höchsten Teils über der Platte (mm) */
  modellHoehe(): number {
    const box = this.sichtbareBox(false);
    return box.isEmpty() ? 0 : Math.max(0, box.max.z);
  }

  private sichtbareBox(ersatz = true): THREE.Box3 {
    const box = new THREE.Box3();
    for (const e of this.netze) box.expandByObject(e.pick);
    if (box.isEmpty() && ersatz) box.set(new THREE.Vector3(0, 0, 0), new THREE.Vector3(this.bett[0], this.bett[1], 10));
    return box;
  }

  blick(richtung: Blickrichtung, mitPlatte = false) {
    const box = this.sichtbareBox();
    if (mitPlatte) box.union(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(this.bett[0], this.bett[1], 0)));
    this.rahmen(box, RICHTUNGEN[richtung]);
  }

  /** 2D (fast parallele Ansicht wie in CAD) oder 3D mit Perspektive? */
  get parallelAn(): boolean {
    return this.parallel;
  }

  /** Zwischen 3D und 2D umschalten: Bildausschnitt und Blickrichtung bleiben */
  parallelSetzen(an: boolean) {
    if (an === this.parallel) return;
    const ziel = this.steuerung.target;
    const richtung = this.kamera.position.clone().sub(ziel);
    const hoehe = 2 * richtung.length() * Math.tan(THREE.MathUtils.degToRad(this.kamera.fov / 2));
    this.parallel = an;
    this.kamera.fov = an ? FOV_2D : FOV_3D;
    const abstand = hoehe / (2 * Math.tan(THREE.MathUtils.degToRad(this.kamera.fov / 2)));
    this.kamera.position.copy(ziel).addScaledVector(richtung.normalize(), abstand);
    this.nahFern();
    this.steuerung.update();
    this.zeichnen();
  }

  /** Abstand, der in der jetzigen Ansicht so groß zeigt wie `abstand3d` in 3D */
  private abstandFuer(abstand3d: number): number {
    if (!this.parallel) return abstand3d;
    return (abstand3d * Math.tan(THREE.MathUtils.degToRad(FOV_3D / 2))) / Math.tan(THREE.MathUtils.degToRad(FOV_2D / 2));
  }

  /** Nah- und Fernebene passend zum Abstand (in 2D steht die Kamera sehr weit weg) */
  private nahFern(abstand = this.kamera.position.distanceTo(this.steuerung.target)) {
    if (this.parallel) {
      this.kamera.near = Math.max(abstand - 5000, abstand / 1000, 0.05);
      this.kamera.far = abstand + 5000;
    } else {
      this.kamera.near = Math.max(abstand / 1000, 0.05);
      this.kamera.far = abstand * 50 + 2000;
    }
    this.kamera.updateProjectionMatrix();
  }

  /**
   * Von dieser Seite aufs Modell schauen (Richtung vom Drehpunkt zur Kamera, Teil-Koordinaten),
   * Drehpunkt und Abstand bleiben. Kurz und weich gedreht wie beim Ansichtswürfel in CAD.
   */
  blickAus(richtung: THREE.Vector3) {
    const ziel = new THREE.Vector3(...richtung.toArray()).normalize();
    // Genau von oben oder unten: eine Spur nach vorn, damit „oben“ auf dem Bildschirm klar ist
    if (Math.abs(ziel.z) > 0.9999) ziel.set(0, -0.0001 * Math.sign(ziel.z), Math.sign(ziel.z)).normalize();
    const drehpunkt = this.steuerung.target.clone();
    const abstand = this.kamera.position.distanceTo(drehpunkt);
    const start = this.kamera.position.clone().sub(drehpunkt).normalize();
    const nummer = (this.drehung = (this.drehung ?? 0) + 1);
    const beginn = performance.now();
    const DAUER = 260;
    const schritt = () => {
      if (this.drehung !== nummer) return;
      const t = Math.min(1, (performance.now() - beginn) / DAUER);
      const w = t * t * (3 - 2 * t);
      // Auf der Kugel um den Drehpunkt von start nach ziel (sanft, ohne Sprung bei Gegenrichtung)
      const winkel = start.angleTo(ziel);
      let r: THREE.Vector3;
      if (winkel < 1e-4 || t >= 1) r = ziel.clone();
      else if (Math.PI - winkel < 1e-3) r = start.clone().lerp(ziel, w).add(new THREE.Vector3(0, 0, Math.sin(w * Math.PI) * 0.5)).normalize();
      else {
        const achse = start.clone().cross(ziel).normalize();
        r = start.clone().applyAxisAngle(achse, winkel * w);
      }
      this.kamera.position.copy(drehpunkt).addScaledVector(r, abstand);
      this.kamera.up.set(0, 0, 1);
      this.steuerung.update();
      this.zeichnen();
      if (t < 1) requestAnimationFrame(schritt);
      else this.drehung = null;
    };
    requestAnimationFrame(schritt);
  }

  /** Richtungen der Kamera in Teil-Koordinaten (für den Ansichtswürfel) */
  kameraBasis(): { rechts: THREE.Vector3; oben: THREE.Vector3; blick: THREE.Vector3 } {
    this.kamera.updateMatrixWorld();
    return this.kameraAchsenLokal();
  }

  /** Aktuelle Blickrichtung behalten, nur neu einpassen */
  einpassen() {
    this.rahmen(this.sichtbareBox(), this.kamera.position.clone().sub(this.steuerung.target));
  }

  objektZeigen(nr: number) {
    const box = new THREE.Box3();
    for (const e of this.netze) if (e.objektNr === nr) box.expandByObject(e.pick);
    if (!box.isEmpty()) this.rahmen(box, this.kamera.position.clone().sub(this.steuerung.target));
  }

  /** Drehpunkt auf die Stelle unter dem Bildschirmpunkt setzen (Doppelklick oder Knopf). true, wenn getroffen. */
  drehpunktBei(x: number, y: number): boolean {
    const t = this.treffer(x, y);
    if (!t) return false;
    const welt = this.modellGruppe.localToWorld(t.punkt.clone());
    const verschiebung = welt.sub(this.steuerung.target);
    this.steuerung.target.add(verschiebung);
    this.kamera.position.add(verschiebung);
    this.steuerung.update();
    this.zeichnen();
    return true;
  }

  /** Name der Grafikkarte (für den Fehlerbericht: viele Anzeigefehler hängen daran) */
  grafikkarte(): string {
    try {
      const gl = this.renderer.getContext();
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    } catch {
      return 'unbekannt';
    }
  }

  bildDaten(): string {
    this.zeichnen();
    return this.renderer.domElement.toDataURL('image/png');
  }
}

let markenMat: THREE.PointsMaterial | null = null;

function markenMaterial(): THREE.PointsMaterial {
  if (markenMat) return markenMat;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.strokeStyle = '#ff3b30';
  g.lineWidth = 7;
  g.beginPath();
  g.arc(32, 32, 24, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#ff3b30';
  g.beginPath();
  g.arc(32, 32, 5, 0, Math.PI * 2);
  g.fill();
  markenMat = new THREE.PointsMaterial({
    size: 26,
    sizeAttenuation: false,
    map: new THREE.CanvasTexture(c),
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  return markenMat;
}

/** Farbe des Werkzeugs „Bereich“ (Linie, Einfärbung): Blau hebt sich von den meisten Filamenten ab */
const BEREICH_FARBE = 0x3d8bff;
/** Freier Schnitt: wie die anderen Schnitte (SCHNITT_FARBE in entwurf.ts) */
const SCHNITT_FARBE_FREI = 0xff5a5f;
const STEMPEL_FARBE = 0xff9a3c;

const bereichMaterialien = new Map<string, THREE.PointsMaterial>();

/** Klickpunkte des Bereichs: weiß mit dunklem Rand, der erste größer (hell = Klick schließt) */
function bereichPunktMaterial(art: 'punkt' | 'erster' | 'hell' | 'fix' | 'mitte'): THREE.PointsMaterial {
  let m = bereichMaterialien.get(art);
  if (m) return m;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  if (art === 'mitte') {
    // Mitte einer Linie: kleine Raute (blau mit hellem Rand), zum Biegen
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.moveTo(32, 4);
    g.lineTo(60, 32);
    g.lineTo(32, 60);
    g.lineTo(4, 32);
    g.closePath();
    g.fill();
    g.fillStyle = '#3a86ff';
    g.beginPath();
    g.moveTo(32, 14);
    g.lineTo(50, 32);
    g.lineTo(32, 50);
    g.lineTo(14, 32);
    g.closePath();
    g.fill();
    m = new THREE.PointsMaterial({ size: 11, sizeAttenuation: false, map: new THREE.CanvasTexture(c), transparent: true, depthTest: false, depthWrite: false });
    bereichMaterialien.set(art, m);
    return m;
  }
  if (art === 'fix') {
    // Fixierter Punkt: orangefarbenes Quadrat mit dunklem Rand und Kreuz (wie eine Reißzwecke von oben)
    g.fillStyle = '#1b1e24';
    g.fillRect(6, 6, 52, 52);
    g.fillStyle = '#ff9f0a';
    g.fillRect(12, 12, 40, 40);
    g.strokeStyle = '#1b1e24';
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(32, 18);
    g.lineTo(32, 46);
    g.moveTo(18, 32);
    g.lineTo(46, 32);
    g.stroke();
    m = new THREE.PointsMaterial({ size: 15, sizeAttenuation: false, map: new THREE.CanvasTexture(c), transparent: true, depthTest: false, depthWrite: false });
    bereichMaterialien.set(art, m);
    return m;
  }
  g.fillStyle = '#1b1e24';
  g.beginPath();
  g.arc(32, 32, 28, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = art === 'hell' ? '#3d8bff' : '#ffffff';
  g.beginPath();
  g.arc(32, 32, art === 'punkt' ? 20 : 22, 0, Math.PI * 2);
  g.fill();
  if (art !== 'punkt') {
    g.fillStyle = '#1b1e24';
    g.beginPath();
    g.arc(32, 32, 8, 0, Math.PI * 2);
    g.fill();
  }
  m = new THREE.PointsMaterial({
    size: art === 'punkt' ? 12 : art === 'hell' ? 22 : 16,
    sizeAttenuation: false,
    map: new THREE.CanvasTexture(c),
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  bereichMaterialien.set(art, m);
  return m;
}

/**
 * Baut aus einem Teil eine Geometrie mit eigener Farbe je Dreieck.
 * Normalen werden über flache Knicke gemittelt (weich), an scharfen Kanten nicht.
 * Fein unterteilte Dreiecke stehen hier in ihrer Hauptfarbe (die Teildreiecke liegen darüber).
 */
function geometrieBauen(tb: TeilBemalung, farben: THREE.Color[]): { geo: THREE.BufferGeometry; flaeche: Float32Array } {
  const { positionen: p, indizes: idx } = tb.teil;
  const filament = tb.filament;
  const nD = filament.length;
  const nP = p.length / 3;

  // Flächennormalen und -größen
  const fn = new Float32Array(nD * 3);
  const fa = new Float32Array(nD);
  const fw = new Float32Array(nD * 3);
  for (let d = 0; d < nD; d++) {
    const a = idx[d * 3] * 3,
      b = idx[d * 3 + 1] * 3,
      c = idx[d * 3 + 2] * 3;
    const ux = p[b] - p[a],
      uy = p[b + 1] - p[a + 1],
      uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a],
      vy = p[c + 1] - p[a + 1],
      vz = p[c + 2] - p[a + 2];
    let nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    eckwinkel(fw, d, ux, uy, uz, vx, vy, vz, l);
    fa[d] = l / 2;
    if (l > 0) {
      nx /= l;
      ny /= l;
      nz /= l;
    }
    fn[d * 3] = nx;
    fn[d * 3 + 1] = ny;
    fn[d * 3 + 2] = nz;
  }

  // Ecken je Punkt (kompakte Liste)
  const anfang = new Uint32Array(nP + 1);
  for (let i = 0; i < idx.length; i++) anfang[idx[i] + 1]++;
  for (let i = 0; i < nP; i++) anfang[i + 1] += anfang[i];
  const fuell = anfang.slice(0, nP);
  const liste = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) liste[fuell[idx[i]]++] = i;

  const grenze = Math.cos(KNICKWINKEL);
  const pos = new Float32Array(nD * 9);
  const nor = new Float32Array(nD * 9);
  const col = new Float32Array(nD * 9);
  for (let d = 0; d < nD; d++) {
    const farbe = farben[filament[d] - 1] ?? GRAU;
    const dx = fn[d * 3],
      dy = fn[d * 3 + 1],
      dz = fn[d * 3 + 2];
    for (let k = 0; k < 3; k++) {
      const v = idx[d * 3 + k];
      const o = d * 9 + k * 3;
      pos[o] = p[v * 3];
      pos[o + 1] = p[v * 3 + 1];
      pos[o + 2] = p[v * 3 + 2];
      let sx = 0,
        sy = 0,
        sz = 0;
      for (let j = anfang[v]; j < anfang[v + 1]; j++) {
        const ecke = liste[j];
        const e = (ecke / 3) | 0;
        const ex = fn[e * 3],
          ey = fn[e * 3 + 1],
          ez = fn[e * 3 + 2];
        if (ex * dx + ey * dy + ez * dz >= grenze) {
          sx += ex * fw[ecke];
          sy += ey * fw[ecke];
          sz += ez * fw[ecke];
        }
      }
      const l = Math.hypot(sx, sy, sz);
      if (l > 0) {
        nor[o] = sx / l;
        nor[o + 1] = sy / l;
        nor[o + 2] = sz / l;
      } else {
        nor[o] = dx;
        nor[o + 1] = dy;
        nor[o + 2] = dz;
      }
      col[o] = farbe.r;
      col[o + 1] = farbe.g;
      col[o + 2] = farbe.b;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return { geo, flaeche: fa };
}

/** Lage, Normalen und Farbe der drei Ecken von Dreieck d einer Formung schreiben */
function formDreieckSchreiben(f: Formung, d: number, pos: Float32Array, nor: Float32Array, col: Float32Array, farben: THREE.Color[]) {
  const farbe = farben[f.fil[d] - 1] ?? GRAU;
  const p = f.pos;
  for (let k = 0; k < 3; k++) {
    const v = f.idx[d * 3 + k];
    const o = d * 9 + k * 3;
    pos[o] = p[v * 3];
    pos[o + 1] = p[v * 3 + 1];
    pos[o + 2] = p[v * 3 + 2];
    f.eckenNormale(d, k, nor, o);
    col[o] = farbe.r;
    col[o + 1] = farbe.g;
    col[o + 2] = farbe.b;
  }
}

/** Anzeige eines Teils, das gerade geformt wird: Puffer mit Platz für neue Dreiecke */
function formGeometrieBauen(f: Formung, farben: THREE.Color[]): { geo: THREE.BufferGeometry; flaeche: Float32Array } {
  const kap = f.kapazitaetD;
  const pos = new Float32Array(kap * 9);
  const nor = new Float32Array(kap * 9);
  const col = new Float32Array(kap * 9);
  const flaeche = new Float32Array(kap);
  for (let d = 0; d < f.nD; d++) {
    formDreieckSchreiben(f, d, pos, nor, col, farben);
    flaeche[d] = f.fa[d];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setDrawRange(0, f.nD * 3);
  return { geo, flaeche };
}
