// Vorher-Nachher-Bildchen für die Tooltips der Werkzeuge: ein Pilz, einfach gezeichnet.

const PLATTE = '<path d="M2 66 H78" stroke="#4a505c" stroke-width="2"/>';
const HUT = 'M10 38 Q10 8 40 8 Q70 8 70 38 Z';
const STIEL = 'M31 38 L29 63 Q40 67 51 63 L49 38 Z';
const GELB = '#e7c23a';
const BEIGE = '#efe2c8';
const ROT = '#d9453b';
const BLAU = '#3f7fd9';

interface Pilz {
  hut?: string;
  stiel?: string;
  hutForm?: string;
  stielForm?: string;
  /** zusätzlicher Inhalt im Hut-Bereich (über dem Hut gezeichnet) */
  auf?: string;
  /** SVG-transform für Hut (und alles darauf) */
  hutDreh?: string;
  /** SVG-transform für den ganzen Pilz */
  ganz?: string;
  davor?: string;
  dahinter?: string;
}

function pilz(p: Pilz = {}): string {
  const hut = `<g transform="${p.hutDreh ?? ''}"><path d="${p.hutForm ?? HUT}" fill="${p.hut ?? GELB}" stroke="#0006" stroke-width="1.5"/>${p.auf ?? ''}</g>`;
  const stiel = `<path d="${p.stielForm ?? STIEL}" fill="${p.stiel ?? BEIGE}" stroke="#0006" stroke-width="1.5"/>`;
  return `<svg viewBox="0 0 80 70" width="104" height="91" aria-hidden="true">${PLATTE}${p.dahinter ?? ''}<g transform="${p.ganz ?? ''}">${stiel}${hut}</g>${p.davor ?? ''}</svg>`;
}

const PFEIL = (d: string) => `<path d="${d}" stroke="#3fbf7f" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;

/** Bildchen vorher und nachher je Werkzeug */
export const TIPP_BILD: Record<string, [string, string]> = {
  ansicht: [pilz(), pilz({ ganz: 'translate(40 40) scale(1.25) translate(-40 -40)', davor: PFEIL('M8 20 Q4 8 16 6 M16 6 L12 2 M16 6 L12 10') })],
  objekt: [
    pilz({ ganz: 'translate(-12 0) scale(0.75) translate(10 22)' }),
    pilz({ ganz: 'translate(18 0) scale(0.75) translate(10 22)', davor: PFEIL('M4 10 H28 M28 10 L23 5 M28 10 L23 15') }),
  ],
  pinsel: [pilz(), pilz({ auf: `<path d="M20 28 Q40 14 60 28" stroke="${ROT}" stroke-width="6" fill="none" stroke-linecap="round"/>` })],
  fuellen: [pilz(), pilz({ hut: ROT })],
  formen: [pilz(), pilz({ hutForm: 'M10 38 Q10 8 30 8 Q34 -4 40 -4 Q46 -4 50 8 Q70 8 70 38 Z' })],
  koerper: [pilz(), pilz({ auf: `<rect x="33" y="-4" width="14" height="13" rx="1.5" fill="${BLAU}" stroke="#0006" stroke-width="1.5"/>` })],
  biegen: [
    pilz({ auf: `<circle cx="40" cy="14" r="3" fill="${ROT}"/>` }),
    pilz({
      stielForm: 'M31 38 Q24 52 29 63 Q40 67 51 63 Q44 52 49 38 Z',
      hutDreh: 'rotate(-22 40 38) translate(-8 2)',
      auf: `<circle cx="40" cy="14" r="3" fill="${ROT}"/>`,
    }),
  ],
  bereich: [
    pilz({ auf: '<path d="M24 30 L36 16 L54 20 L56 32 Z" fill="none" stroke="#fff" stroke-width="1.5" stroke-dasharray="3 2"/>' }),
    pilz({ auf: `<path d="M24 30 L36 16 L54 20 L56 32 Z" fill="${BLAU}" stroke="#fff" stroke-width="1"/>` }),
  ],
  teilen: [pilz({ hut: ROT }), pilz({ hut: ROT, hutDreh: 'translate(0 -9)' })],
  schneiden: [
    pilz({ davor: '<path d="M18 50 H62" stroke="#fff" stroke-width="1.5" stroke-dasharray="4 3"/>' }),
    `<svg viewBox="0 0 80 70" width="104" height="91" aria-hidden="true">${PLATTE}
      <g transform="translate(-14 -6)"><path d="M31 38 L30 50 L50 50 L49 38 Z" fill="${BEIGE}" stroke="#0006" stroke-width="1.5"/><path d="${HUT}" fill="${GELB}" stroke="#0006" stroke-width="1.5"/></g>
      <g transform="translate(16 0)"><path d="M30 50 L29 63 Q40 67 51 63 L50 50 Z" fill="${BEIGE}" stroke="#0006" stroke-width="1.5"/></g></svg>`,
  ],
};

export const TIPP_PFEIL =
  '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 12 H19 M19 12 L13 6 M19 12 L13 18" stroke="#8b92a0" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
