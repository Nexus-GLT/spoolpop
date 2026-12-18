// Bambu-Farbpalette: alle PLA- und PETG-Filamente von Bambu Lab zum Auswählen, nach Art und Farbe.
// Farbnamen und Farbwerte aus den Farbtabellen (Hex Code Tables), die Bambu Lab zu jeder Sorte im
// Webshop verlinkt, Stand 09.12.2026. Bestellnummer = Farbcode auf Rolle und Etikett (z. B. 10100).
// Die Werte sind Bildschirmfarben; Bambu Studio ordnet beim Drucken nach Farbe und Material den
// AMS-Plätzen zu. Arten ohne Muster in den Einstellungen des Druckers druckt die Werkstatt mit den
// Einstellungen von PLA Basic bzw. PETG HF (mit Hinweis beim Speichern).

export interface Palettenfarbe {
  name: string;
  farbe: string;
  /** Bambu-Bestellnummer (Farbcode auf der Rolle) */
  code: string;
  /** Farbverlauf (Gradient): die beiden Endfarben; `farbe` ist dann die Mitte */
  verlauf?: [string, string];
}

export interface Filamentart {
  id: string;
  /** kurz, für Überschriften und Reiter */
  kurz: string;
  /** Name wie in Bambu Studio (ohne „@BBL …“) */
  name: string;
  typ: string;
  farben: Palettenfarbe[];
}

export const PALETTE: Filamentart[] = [
  {
    id: 'pla-basic',
    kurz: 'PLA Basic',
    name: 'Bambu PLA Basic',
    typ: 'PLA',
    farben: [
      { name: 'Jade White', farbe: '#FFFFFF', code: '10100' },
      { name: 'Beige', farbe: '#F7E6DE', code: '10201' },
      { name: 'Light Gray', farbe: '#D1D3D5', code: '10104' },
      { name: 'Silver', farbe: '#A6A9AA', code: '10102' },
      { name: 'Gray', farbe: '#8E9089', code: '10103' },
      { name: 'Dark Gray', farbe: '#545454', code: '10105' },
      { name: 'Black', farbe: '#000000', code: '10101' },
      { name: 'Yellow', farbe: '#F4EE2A', code: '10400' },
      { name: 'Sunflower Yellow', farbe: '#FEC600', code: '10402' },
      { name: 'Gold', farbe: '#E4BD68', code: '10401' },
      { name: 'Orange', farbe: '#FF6A13', code: '10300' },
      { name: 'Pumpkin Orange', farbe: '#FF9016', code: '10301' },
      { name: 'Red', farbe: '#C12E1F', code: '10200' },
      { name: 'Maroon Red', farbe: '#9D2235', code: '10205' },
      { name: 'Pink', farbe: '#F55A74', code: '10203' },
      { name: 'Hot Pink', farbe: '#F5547C', code: '10204' },
      { name: 'Magenta', farbe: '#EC008C', code: '10202' },
      { name: 'Purple', farbe: '#5E43B7', code: '10700' },
      { name: 'Indigo Purple', farbe: '#482960', code: '10701' },
      { name: 'Blue', farbe: '#0A2989', code: '10601' },
      { name: 'Cobalt Blue', farbe: '#0056B8', code: '10604' },
      { name: 'Cyan', farbe: '#0086D6', code: '10603' },
      { name: 'Turquoise', farbe: '#00B1B7', code: '10605' },
      { name: 'Blue Grey', farbe: '#5B6579', code: '10602' },
      { name: 'Bambu Green', farbe: '#00AE42', code: '10501' },
      { name: 'Mistletoe Green', farbe: '#3F8E43', code: '10502' },
      { name: 'Bright Green', farbe: '#BECF00', code: '10503' },
      { name: 'Bronze', farbe: '#847D48', code: '10801' },
      { name: 'Brown', farbe: '#9D432C', code: '10800' },
      { name: 'Cocoa Brown', farbe: '#6F5034', code: '10802' },
    ],
  },
  {
    id: 'pla-matte',
    kurz: 'PLA Matte',
    name: 'Bambu PLA Matte',
    typ: 'PLA',
    farben: [
      { name: 'Ivory White', farbe: '#FFFFFF', code: '11100' },
      { name: 'Bone White', farbe: '#CBC6B8', code: '11103' },
      { name: 'Desert Tan', farbe: '#E8DBB7', code: '11401' },
      { name: 'Latte Brown', farbe: '#D3B7A7', code: '11800' },
      { name: 'Caramel', farbe: '#AE835B', code: '11803' },
      { name: 'Terracotta', farbe: '#B15533', code: '11203' },
      { name: 'Dark Brown', farbe: '#7D6556', code: '11801' },
      { name: 'Dark Chocolate', farbe: '#4D3324', code: '11802' },
      { name: 'Lilac Purple', farbe: '#AE96D4', code: '11700' },
      { name: 'Sakura Pink', farbe: '#E8AFCF', code: '11201' },
      { name: 'Mandarin Orange', farbe: '#F99963', code: '11300' },
      { name: 'Lemon Yellow', farbe: '#F7D959', code: '11400' },
      { name: 'Plum', farbe: '#950051', code: '11204' },
      { name: 'Scarlet Red', farbe: '#DE4343', code: '11200' },
      { name: 'Dark Red', farbe: '#BB3D43', code: '11202' },
      { name: 'Dark Green', farbe: '#68724D', code: '11501' },
      { name: 'Grass Green', farbe: '#61C680', code: '11500' },
      { name: 'Apple Green', farbe: '#C2E189', code: '11502' },
      { name: 'Ice Blue', farbe: '#A3D8E1', code: '11601' },
      { name: 'Sky Blue', farbe: '#56B7E6', code: '11603' },
      { name: 'Marine Blue', farbe: '#0078BF', code: '11600' },
      { name: 'Dark Blue', farbe: '#042F56', code: '11602' },
      { name: 'Ash Gray', farbe: '#9B9EA0', code: '11102' },
      { name: 'Nardo Gray', farbe: '#757575', code: '11104' },
      { name: 'Charcoal', farbe: '#000000', code: '11101' },
    ],
  },
  {
    id: 'pla-silk',
    kurz: 'PLA Silk+',
    name: 'Bambu PLA Silk+',
    typ: 'PLA',
    farben: [
      { name: 'White', farbe: '#FFFFFF', code: '13110' },
      { name: 'Silver', farbe: '#C8C8C8', code: '13109' },
      { name: 'Champagne', farbe: '#F3CFB2', code: '13404' },
      { name: 'Pink', farbe: '#F7ADA6', code: '13207' },
      { name: 'Rose Gold', farbe: '#BA9594', code: '13206' },
      { name: 'Candy Red', farbe: '#D02727', code: '13205' },
      { name: 'Gold', farbe: '#F4A925', code: '13405' },
      { name: 'Mint', farbe: '#96DCB9', code: '13507' },
      { name: 'Candy Green', farbe: '#018814', code: '13506' },
      { name: 'Baby Blue', farbe: '#A8C6EE', code: '13603' },
      { name: 'Blue', farbe: '#008BDA', code: '13604' },
      { name: 'Purple', farbe: '#8671CB', code: '13702' },
      { name: 'Titan Gray', farbe: '#5F6367', code: '13108' },
    ],
  },
  {
    id: 'pla-translucent',
    kurz: 'PLA Translucent',
    name: 'Bambu PLA Translucent',
    typ: 'PLA',
    farben: [
      { name: 'Teal', farbe: '#009FA1', code: '13612' },
      { name: 'Light Jade', farbe: '#96D8AF', code: '13510' },
      { name: 'Blue', farbe: '#0047BB', code: '13611' },
      { name: 'Mellow Yellow', farbe: '#F5DBAB', code: '13410' },
      { name: 'Purple', farbe: '#8344B0', code: '13710' },
      { name: 'Cherry Pink', farbe: '#F5B6CD', code: '13211' },
      { name: 'Orange', farbe: '#F74E02', code: '13301' },
      { name: 'Ice Blue', farbe: '#B8CDE9', code: '13610' },
      { name: 'Red', farbe: '#B50011', code: '13210' },
      { name: 'Lavender', farbe: '#B8ACD6', code: '13711' },
    ],
  },
  {
    id: 'pla-tough',
    kurz: 'PLA Tough+',
    name: 'Bambu PLA Tough+',
    typ: 'PLA',
    farben: [
      { name: 'White', farbe: '#FFFFFF', code: '12107' },
      { name: 'Gray', farbe: '#AFB1AE', code: '12105' },
      { name: 'Black', farbe: '#000000', code: '12104' },
      { name: 'Silver', farbe: '#959698', code: '12106' },
      { name: 'Yellow', farbe: '#F4D53F', code: '12401' },
      { name: 'Cyan', farbe: '#009BD8', code: '12601' },
      { name: 'Orange', farbe: '#DC3A27', code: '12301' },
    ],
  },
  {
    id: 'pla-gradient',
    kurz: 'PLA Basic Gradient',
    name: 'Bambu PLA Basic',
    typ: 'PLA',
    farben: [
      { name: 'Arctic Whisper', farbe: '#CEEDEC', code: '10900', verlauf: ['#FFFFFF', '#9CDBD9'] },
      { name: 'Solar Breeze', farbe: '#F4A59E', code: '10901', verlauf: ['#FFFFFF', '#E94B3C'] },
      { name: 'Ocean to Meadow', farbe: '#42BFBE', code: '10902', verlauf: ['#54FF9B', '#307FE2'] },
      { name: 'Pink Citrus', farbe: '#EE7068', code: '10903', verlauf: ['#F78F77', '#E4505A'] },
      { name: 'Mint Lime', farbe: '#82E43E', code: '10904', verlauf: ['#4EC939', '#B6FF43'] },
      { name: 'Blueberry Bubblegum', farbe: '#7A9EE6', code: '10905', verlauf: ['#6FCAEF', '#8573DD'] },
      { name: 'Dusk Glare', farbe: '#DE6C2F', code: '10906', verlauf: ['#ED9558', '#CE4406'] },
      { name: 'Cotton Candy Cloud', farbe: '#BAC5DF', code: '10907', verlauf: ['#E7C1D5', '#8EC9E9'] },
    ],
  },
  {
    id: 'pla-metal',
    kurz: 'PLA Metal',
    name: 'Bambu PLA Metal',
    typ: 'PLA',
    farben: [
      { name: 'Iridium Gold Metallic', farbe: '#B39B84', code: '13400' },
      { name: 'Copper Brown Metallic', farbe: '#AA6443', code: '13800' },
      { name: 'Oxide Green Metallic', farbe: '#1D7C6A', code: '13500' },
      { name: 'Cobalt Blue Metallic', farbe: '#39699E', code: '13600' },
      { name: 'Iron Gray Metallic', farbe: '#43403D', code: '13100' },
    ],
  },
  {
    id: 'pla-sparkle',
    kurz: 'PLA Sparkle',
    name: 'Bambu PLA Sparkle',
    typ: 'PLA',
    farben: [
      { name: 'Classic Gold Sparkle', farbe: '#CEA629', code: '13402' },
      { name: 'Slate Gray Sparkle', farbe: '#8E9089', code: '13102' },
      { name: 'Crimson Red Sparkle', farbe: '#792B36', code: '13200' },
      { name: 'Royal Purple Sparkle', farbe: '#483D8B', code: '13700' },
      { name: 'Alpine Green Sparkle', farbe: '#3F5443', code: '13501' },
      { name: 'Onyx Black Sparkle', farbe: '#2D2B28', code: '13101' },
    ],
  },
  {
    id: 'pla-galaxy',
    kurz: 'PLA Galaxy',
    name: 'Bambu PLA Galaxy',
    typ: 'PLA',
    farben: [
      { name: 'Brown', farbe: '#684A43', code: '13203' },
      { name: 'Green', farbe: '#3B665E', code: '13503' },
      { name: 'Nebulae', farbe: '#424379', code: '13504' },
      { name: 'Purple', farbe: '#594177', code: '13602' },
    ],
  },
  {
    id: 'pla-marble',
    kurz: 'PLA Marble',
    name: 'Bambu PLA Marble',
    typ: 'PLA',
    farben: [
      { name: 'White Marble', farbe: '#F7F3F0', code: '13103' },
      { name: 'Red Granite', farbe: '#AD4E38', code: '13201' },
    ],
  },
  {
    id: 'pla-wood',
    kurz: 'PLA Wood',
    name: 'Bambu PLA Wood',
    typ: 'PLA',
    farben: [
      { name: 'White Oak', farbe: '#D6CCA3', code: '13106' },
      { name: 'Ochre Yellow', farbe: '#C98935', code: '13403' },
      { name: 'Clay Brown', farbe: '#995F11', code: '13801' },
      { name: 'Classic Birch', farbe: '#918669', code: '13505' },
      { name: 'Rosewood', farbe: '#4C241C', code: '13204' },
      { name: 'Black Walnut', farbe: '#4F3F24', code: '13107' },
    ],
  },
  {
    id: 'pla-glow',
    kurz: 'PLA Glow',
    name: 'Bambu PLA Glow',
    typ: 'PLA',
    farben: [
      { name: 'Glow Green', farbe: '#A1FFAC', code: '15500' },
      { name: 'Glow Yellow', farbe: '#F8FF80', code: '15400' },
      { name: 'Glow Pink', farbe: '#F17B8F', code: '15200' },
      { name: 'Glow Blue', farbe: '#7AC0E9', code: '15600' },
      { name: 'Glow Orange', farbe: '#FF9D5B', code: '15300' },
    ],
  },
  {
    id: 'pla-cf',
    kurz: 'PLA-CF',
    name: 'Bambu PLA-CF',
    typ: 'PLA-CF',
    farben: [
      { name: 'Burgundy Red', farbe: '#951E23', code: '14200' },
      { name: 'Iris Purple', farbe: '#69398E', code: '14700' },
      { name: 'Matcha Green', farbe: '#5C9748', code: '14500' },
      { name: 'Jeans Blue', farbe: '#6E88BC', code: '14600' },
      { name: 'Royal Blue', farbe: '#2842AD', code: '14601' },
      { name: 'Lava Gray', farbe: '#4D5054', code: '14101' },
      { name: 'Black', farbe: '#000000', code: '14100' },
    ],
  },
  {
    id: 'pla-palette',
    kurz: 'PLA Palette',
    name: 'Bambu PLA Palette',
    typ: 'PLA',
    farben: [
      { name: 'Cyan', farbe: '#0090DA', code: '18600' },
      { name: 'Magenta', farbe: '#E24585', code: '18200' },
      { name: 'Yellow', farbe: '#FCE300', code: '18400' },
      { name: 'Key', farbe: '#000000', code: '18101' },
      { name: 'White', farbe: '#FFFFFF', code: '18100' },
    ],
  },
  {
    id: 'petg-hf',
    kurz: 'PETG HF',
    name: 'Bambu PETG HF',
    typ: 'PETG',
    farben: [
      { name: 'White', farbe: '#FFFFFF', code: '33100' },
      { name: 'Cream', farbe: '#F9DFB9', code: '33401' },
      { name: 'Yellow', farbe: '#FFD00B', code: '33400' },
      { name: 'Orange', farbe: '#F75403', code: '33300' },
      { name: 'Red', farbe: '#EB3A3A', code: '33200' },
      { name: 'Lime Green', farbe: '#6EE53C', code: '33501' },
      { name: 'Green', farbe: '#00AE42', code: '33500' },
      { name: 'Forest Green', farbe: '#39541A', code: '33502' },
      { name: 'Lake Blue', farbe: '#1F79E5', code: '33601' },
      { name: 'Blue', farbe: '#002E96', code: '33600' },
      { name: 'Peanut Brown', farbe: '#875718', code: '33801' },
      { name: 'Gray', farbe: '#ADB1B2', code: '33101' },
      { name: 'Dark Gray', farbe: '#515151', code: '33103' },
      { name: 'Black', farbe: '#000000', code: '33102' },
    ],
  },
  {
    id: 'petg-matte',
    kurz: 'PETG Matte',
    name: 'Bambu PETG Matte',
    typ: 'PETG',
    farben: [
      { name: 'Black', farbe: '#000000', code: '35101' },
      { name: 'White', farbe: '#FFFFFF', code: '35100' },
      { name: 'Pink', farbe: '#FABBCB', code: '35700' },
      { name: 'Violet', farbe: '#A7A4E0', code: '35702' },
      { name: 'Baby Blue', farbe: '#B9D9EB', code: '35600' },
      { name: 'Avocado Green', farbe: '#BCE194', code: '35501' },
      { name: 'Lime', farbe: '#C0DF16', code: '35500' },
      { name: 'Gray', farbe: '#7F7E83', code: '35102' },
    ],
  },
  {
    id: 'petg-translucent',
    kurz: 'PETG Translucent',
    name: 'Bambu PETG Translucent',
    typ: 'PETG',
    farben: [
      { name: 'Translucent Pink', farbe: '#F9C1BD', code: '32200' },
      { name: 'Translucent Purple', farbe: '#D6ABFF', code: '32700' },
      { name: 'Translucent Orange', farbe: '#FF911A', code: '32300' },
      { name: 'Translucent Brown', farbe: '#C9A381', code: '32800' },
      { name: 'Translucent Teal', farbe: '#77EDD7', code: '32501' },
      { name: 'Translucent Light Blue', farbe: '#61B0FF', code: '32600' },
      { name: 'Translucent Olive', farbe: '#748C45', code: '32500' },
      { name: 'Translucent Gray', farbe: '#8E8E8E', code: '32100' },
    ],
  },
  {
    id: 'petg-basic',
    kurz: 'PETG Basic',
    name: 'Bambu PETG Basic',
    typ: 'PETG',
    farben: [
      { name: 'White', farbe: '#FFFFFF', code: '30106' },
      { name: 'Yellow', farbe: '#FCE300', code: '30402' },
      { name: 'Red', farbe: '#D6001C', code: '30201' },
      { name: 'Reflex Blue', farbe: '#001489', code: '30603' },
      { name: 'Dark Brown', farbe: '#4F2C1D', code: '30800' },
      { name: 'Gray', farbe: '#7F7E83', code: '30107' },
      { name: 'Black', farbe: '#000000', code: '30105' },
    ],
  },
  {
    id: 'petg-cf',
    kurz: 'PETG-CF',
    name: 'Bambu PETG-CF',
    typ: 'PETG-CF',
    farben: [
      { name: 'Brick Red', farbe: '#9F332A', code: '31200' },
      { name: 'Violet Purple', farbe: '#583061', code: '31700' },
      { name: 'Indigo Blue', farbe: '#324585', code: '31600' },
      { name: 'Malachite Green', farbe: '#16B08E', code: '31500' },
      { name: 'Titan Gray', farbe: '#565656', code: '31101' },
      { name: 'Black', farbe: '#000000', code: '31100' },
    ],
  },
];

/** Eintrag der Palette zu einem Filament der Werkstatt (Name wie in Bambu Studio und Farbe), sonst null */
export function eintragVon(name: string, farbe: string): Zuordnung | null {
  const f = farbe.toLowerCase();
  for (const art of PALETTE) {
    if (art.name !== name) continue;
    const p = art.farben.find((x) => x.farbe.toLowerCase() === f);
    if (p) return { art, farbe: p };
  }
  return null;
}

/** Art eines Filaments (nach Name und, wenn möglich, Farbe), sonst null */
export function artVon(name: string, farbe?: string): Filamentart | null {
  return (farbe ? eintragVon(name, farbe)?.art : null) ?? PALETTE.find((a) => a.name === name) ?? null;
}

/** Farbname aus der Palette, wenn Art und Farbe passen */
export function farbnameVon(name: string, farbe: string): string | null {
  return eintragVon(name, farbe)?.farbe.name ?? null;
}

/** Kreisfüllung für CSS: Farbe oder Verlauf */
export function kreisFuellung(p: Palettenfarbe): string {
  return p.verlauf ? `linear-gradient(135deg, ${p.verlauf[0]}, ${p.verlauf[1]})` : p.farbe;
}

// ------------------------------------------------------------ Ähnlichste Farbe (für Scans)

function linear(c: number) {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** sRGB-Hex → Lab (D65) */
export function lab(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  const r = linear((n >> 16) & 255);
  const g = linear((n >> 8) & 255);
  const b = linear(n & 255);
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

function abstand(a: [number, number, number], b: [number, number, number]) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export interface Zuordnung {
  art: Filamentart;
  farbe: Palettenfarbe;
}

/**
 * Jede Scanfarbe bekommt das ähnlichste Filament aus den Arten `arten` (PLA Basic und Matte, die
 * gibt es in vielen Farben). Zwei Scanfarben bekommen nie dasselbe Filament: wer am besten passt,
 * zuerst, die anderen nehmen das nächstbeste.
 */
export function aehnlichste(scanfarben: string[], arten: Filamentart[] = PALETTE.filter((a) => a.id === 'pla-basic' || a.id === 'pla-matte')): Zuordnung[] {
  const kandidaten = arten.flatMap((art) => art.farben.map((farbe) => ({ art, farbe, lab: lab(farbe.farbe) })));
  const paare: { s: number; k: number; d: number }[] = [];
  scanfarben.forEach((f, s) => {
    const l = lab(f);
    kandidaten.forEach((k, i) => paare.push({ s, k: i, d: abstand(l, k.lab) }));
  });
  paare.sort((a, b) => a.d - b.d);
  const ergebnis: (Zuordnung | null)[] = scanfarben.map(() => null);
  const vergeben = new Set<string>();
  for (const p of paare) {
    if (ergebnis[p.s]) continue;
    const k = kandidaten[p.k];
    // gleiche Farbe in zwei Arten (Weiß, Schwarz) gilt als vergeben
    const schluessel = k.farbe.farbe.toLowerCase();
    if (vergeben.has(schluessel)) continue;
    vergeben.add(schluessel);
    ergebnis[p.s] = { art: k.art, farbe: k.farbe };
  }
  return ergebnis.map((e, i) => e ?? { art: kandidaten[i % kandidaten.length].art, farbe: kandidaten[i % kandidaten.length].farbe });
}
