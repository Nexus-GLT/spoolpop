// Einheitliche Strich-Symbole aus der freien Sammlung Lucide (https://lucide.dev, Lizenz ISC).
// Nur die gebrauchten werden eingebunden.

import {
  ArrowDown,
  ArrowDownToDot,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ArrowUpFromDot,
  ArrowUpFromLine,
  Bandage,
  Box,
  Bug,
  Boxes,
  Brush,
  BrushCleaning,
  Check,
  Blend,
  PaintRoller,
  Combine,
  Ungroup,
  Copy,
  Crosshair,
  Droplet,
  Eraser,
  Eye,
  Layers,
  Rows4,
  SeparatorHorizontal,
  LayoutGrid,
  FolderOpen,
  Hand,
  HandGrab,
  LassoSelect,
  Minus,
  Monitor,
  Moon,
  Move,
  Move3d,
  PaintBucket,
  Palette,
  Pin,
  PinOff,
  Pipette,
  Plus,
  Printer3d,
  Puzzle,
  Redo2,
  RotateCcw,
  RotateCw,
  Rotate3d,
  Ruler,
  Scale3d,
  ScanLine,
  ShieldCheck,
  Scissors,
  Shapes,
  Shrink,
  Slice,
  Sparkles,
  Sun,
  Spline,
  Split,
  SquareMousePointer,
  Trash,
  Undo2,
  WandSparkles,
  X,
  createElement,
  type IconNode,
  PencilRuler,
} from 'lucide';
import { IKONEN } from './ikonen.ts';

export const SYMBOLE = {
  ansicht: Rotate3d,
  objekt: Move,
  ansehen: Eye,
  pinsel: Brush,
  ring: PaintRoller,
  fuellen: PaintBucket,
  pipette: Pipette,
  teilen: Split,
  schneiden: Slice,
  formen: Hand,
  bereich: LassoSelect,
  koerper: Box,
  biegen: Pin,
  oeffnen: FolderOpen,
  scan: ScanLine,
  beispiel: Sparkles,
  reparieren: Bandage,
  glaetten: BrushCleaning,
  ausbessern: WandSparkles,
  faerben: Palette,
  radieren: Eraser,
  lineal: PencilRuler,
  schichten: Layers,
  schichtblick: Rows4,
  schichtschnitt: SeparatorHorizontal,
  optimieren: Sparkles,
  farbwechsel: ArrowUpFromLine,
  kneten: Hand,
  greifen: HandGrab,
  dazu: Shapes,
  kurve: Spline,
  trennen: Scissors,
  zurueck: Undo2,
  vor: Redo2,
  drucken: Printer3d,
  kleiner: Minus,
  groesser: Plus,
  ja: Check,
  nein: X,
  loeschen: Trash,
  stecken: Puzzle,
  kleben: Droplet,
  auseinander: LayoutGrid,
  zusammen: Shrink,
  hoch: ArrowUp,
  runter: ArrowDown,
  links: ArrowLeft,
  rechts: ArrowRight,
  drehlinks: RotateCcw,
  drehrechts: RotateCw,
  nadel: Pin,
  nadelRaus: PinOff,
  drehpunkt: Crosshair,
  herausziehen: ArrowUpFromDot,
  hineindruecken: ArrowDownToDot,
  tauschen: ArrowLeftRight,
  verschieben: Move3d,
  groesse: Scale3d,
  kopieren: Copy,
  zusammenfassen: Combine,
  verschmelzen: Blend,
  zerlegen: Ungroup,
  alle: SquareMousePointer,
  anordnen: Boxes,
  messen: Ruler,
  hell: Sun,
  dunkel: Moon,
  system: Monitor,
  fehler: Bug,
  check: ShieldCheck,
} satisfies Record<string, IconNode>;

export type SymbolName = keyof typeof SYMBOLE;

/** Welche Namen ein eigenes Spoolpop-Symbol haben (ikonen.ts). Unter 20 px bleibt der schlichte Lucide-Strich. */
const EIGENE: Partial<Record<SymbolName, string>> = {
  oeffnen: 'oeffnen',
  ansehen: 'ansehen',
  reparieren: 'reparieren',
  faerben: 'faerben',
  formen: 'formen',
  kneten: 'formen',
  trennen: 'trennen',
  pinsel: 'malen',
  fuellen: 'fuellen',
  radieren: 'radieren',
  scan: 'scan',
  beispiel: 'beispiel',
  glaetten: 'glaetten',
  ausbessern: 'ausbessern',
  dazu: 'dazu',
  groesse: 'groesse',
  biegen: 'biegen',
  teilen: 'teilen',
  schneiden: 'schneiden',
  schichten: 'schichten',
};

/** Ein Symbol als SVG-Element (Strichfarbe = Textfarbe; eigene Symbole haben feste Farben) */
export function symbol(name: SymbolName, groesse = 20): SVGElement {
  const eigen = EIGENE[name];
  if (eigen && groesse >= 20) {
    const t = document.createElement('template');
    t.innerHTML = IKONEN[eigen];
    const e = t.content.firstElementChild as SVGElement;
    e.setAttribute('width', String(groesse));
    e.setAttribute('height', String(groesse));
    e.setAttribute('aria-hidden', 'true');
    return e;
  }
  const s = createElement(SYMBOLE[name], { width: groesse, height: groesse, 'stroke-width': 1.75 });
  s.setAttribute('aria-hidden', 'true');
  s.classList.add('symbol');
  return s;
}

/** Ersetzt den Inhalt des ersten <span> eines Knopfs durch das Symbol */
export function symbolSetzen(knopf: Element, name: SymbolName, groesse = 20) {
  const span = knopf.querySelector('span');
  if (!span) return;
  span.textContent = '';
  span.appendChild(symbol(name, groesse));
}
