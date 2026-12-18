// Eigene Spoolpop-Symbole im Klötzchen-Stil (0.9.5): dicke Tusche-Kontur, weiße Flächen, ein, zwei Logo-Farben
// und ein heller Aufkleber-Rand (g.rand), damit sie auch auf dunklen und bunten Knöpfen gut zu sehen sind.
// Selbst gezeichnet für Spoolpop. Rand-Farbe über --ikon-rand.
const T = '#1F2937', W = '#FFFFFF', BL = '#3A86FF', BLD = '#2364D2', MI = '#1FC8A8', KO = '#FF5A5F', GE = '#FFBE0B', GED = '#E09A00', VI = '#8338EC', HG = '#CBD5E1';
const s = (inhalt: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="${T}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" class="symbol tintiq">`
  + `<g class="rand" style="stroke:var(--ikon-rand,#fff);fill:var(--ikon-rand,#fff)" stroke-width="7.5">${inhalt}</g>${inhalt}</svg>`;
// Formen zu einer Fläche mit gemeinsamer Kontur verschmelzen: erst alle mit Kontur, dann alle ohne darüber
const u = (formen: string, f: string) => `<g fill="${f}">${formen}</g><g fill="${f}" stroke="none">${formen}</g>`;
const punkt = (x: number, y: number, r = 1.4) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${T}" stroke="none"/>`;
// Isometrischer Klotz: Mitte oben-vorne (cx, cy), Kantenlänge s
const klotz = (cx: number, cy: number, k: number, oben: string, links: string, rechts: string) => `<path d="M${cx} ${cy - k}l${k} ${k / 2}-${k} ${k / 2}-${k}-${k / 2}z" fill="${oben}"/>`
  + `<path d="M${cx - k} ${cy - k / 2}l${k} ${k / 2}v${k}l-${k}-${k / 2}z" fill="${links}"/><path d="M${cx} ${cy}l${k}-${k / 2}v${k}l-${k} ${k / 2}z" fill="${rechts}"/>`;
const stern = (cx: number, cy: number, r: number, f: string) => {
  const p: string[] = []; for (let i = 0; i < 10; i++) { const w = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r; p.push(`${(cx + rr * Math.cos(w)).toFixed(1)} ${(cy + rr * Math.sin(w)).toFixed(1)}`); } return `<path d="M${p.join('L')}z" fill="${f}" stroke-width="2.4"/>`; };
/** Eigene Symbole (48er-Raster) nach Name; symbole.ts nimmt sie ab 20 px statt der Lucide-Striche */
export const IKONEN: Record<string, string> = {
  // Ordner, aus dem ein Klotz schaut
  oeffnen: s(`<path d="M5 12a3 3 0 0 1 3-3h10l4 4h18a3 3 0 0 1 3 3v6H5z" fill="${GE}"/>
    <path d="M24 5l9 4.5-9 4.5-9-4.5z" fill="${W}"/><path d="M15 9.5l9 4.5v11l-9-4.5z" fill="${BL}"/><path d="M33 9.5l-9 4.5v11l9-4.5z" fill="${BLD}"/>
    <path d="M4 21h40l-3 17.5a3 3 0 0 1-3 2.5H10a3 3 0 0 1-3-2.5z" fill="${GE}"/>`),
  // Auge mit Wimpern
  ansehen: s(`<path d="M4 26c6-9 13-13 20-13s14 4 20 13c-6 9-13 13-20 13S10 35 4 26z" fill="${W}"/>
    <circle cx="24" cy="26" r="8" fill="${BL}"/>${punkt(24, 26, 3.6)}<circle cx="27" cy="23" r="1.8" fill="${W}" stroke="none"/>
    <path d="M13 14l-2-4M24 11V6M35 14l2-4"/>`),
  // Pflaster
  reparieren: s(`<g transform="rotate(-40 24 24)"><rect x="3" y="15.5" width="42" height="17" rx="8.5" fill="${MI}"/>
    <rect x="16" y="15.5" width="16" height="17" fill="${W}"/>${punkt(20.5, 20.5)}${punkt(27.5, 20.5)}${punkt(20.5, 27.5)}${punkt(27.5, 27.5)}</g>`),
  // Malerpalette
  faerben: s(`<path d="M24 6C12.5 6 4 13.5 4 23.5 4 33 11 40 20 40c3 0 4.5-1.7 4.5-4 0-2-1.5-3-1.5-5 0-2.3 1.8-3.8 4-3.8h6c7.5 0 12-4.5 12-10.7C45 10.5 35.5 6 24 6z" fill="${W}"/>
    <circle cx="13.5" cy="21" r="3.7" fill="${KO}"/><circle cx="20" cy="13" r="3.7" fill="${GE}"/><circle cx="30" cy="12.5" r="3.7" fill="${BL}"/><circle cx="37" cy="19.5" r="3.7" fill="${MI}"/>`),
  // Comic-Handschuh mit gelbem Bündchen
  formen: s(u(`<rect x="12.6" y="10" width="7.6" height="20" rx="3.8"/><rect x="20.2" y="5.5" width="7.6" height="24" rx="3.8"/>
      <rect x="27.8" y="8.5" width="7.6" height="21" rx="3.8"/><rect x="35" y="13.5" width="6.8" height="16" rx="3.4"/>
      <rect x="4.5" y="21" width="7.6" height="15" rx="3.8" transform="rotate(-38 8.3 28.5)"/><rect x="11" y="20.5" width="30.8" height="17" rx="7.5"/>`, W)
    + `<path d="M22 27.5v3.5M27.5 27v4.5M33 27.5v3.5" stroke-width="2.4"/><rect x="15" y="35.5" width="23" height="8.5" rx="3" fill="${GE}"/>`),
  // Schere mit violetten Griffen
  trennen: s(`<path d="M19 30L32.2 5.2c1.1-2 4.1-1 3.6 1.2L27.6 31.5z" fill="${W}"/><path d="M29 30L15.8 5.2c-1.1-2-4.1-1-3.6 1.2L20.4 31.5z" fill="${W}"/>
    <circle cx="14.5" cy="36.5" r="7" fill="${VI}"/><circle cx="33.5" cy="36.5" r="7" fill="${VI}"/><circle cx="14.5" cy="36.5" r="2.4" fill="${W}"/><circle cx="33.5" cy="36.5" r="2.4" fill="${W}"/>
    ${punkt(24, 21.5, 1.9)}`),
  // Pinsel
  malen: s(`<g transform="rotate(38 24 24)"><rect x="19.5" y="1.5" width="9" height="20" rx="4.5" fill="${W}"/><rect x="18" y="21" width="12" height="7" rx="1.5" fill="${HG}"/>
    <path d="M18 28h12v3c0 6-3 10.5-6 13.5-3-3-6-7.5-6-13.5z" fill="${KO}"/></g>`),
  // Farbeimer, der ausgießt
  fuellen: s(`<g transform="rotate(50 20 22)"><path d="M10 14c0-10 20-10 20 0"/><path d="M8.5 14h23l-2.4 19.5a3 3 0 0 1-3 2.6H14a3 3 0 0 1-3-2.6z" fill="${W}"/>
      <path d="M10 14.5c3 2.5 7 2.5 10 0s7-2.5 10 0" stroke="${KO}" stroke-width="3.4"/></g>
    <path d="M34 27c2.5 3 3.5 6.5 3.5 10" stroke="${KO}" stroke-width="5"/><path d="M28 41.5c0-2.5 4-3.8 8.5-3.8s8.5 1.3 8.5 3.8-4 3.5-8.5 3.5S28 44 28 41.5z" fill="${KO}"/>`),
  // Radiergummi mit Krümeln
  radieren: s(`<g transform="rotate(-35 24 22)"><rect x="5" y="13" width="38" height="16" rx="3" fill="${W}"/><path d="M5 16a3 3 0 0 1 3-3h13v16H8a3 3 0 0 1-3-3z" fill="${KO}"/></g>
    <path d="M30 42h12"/>${punkt(24, 42.5, 1.5)}${punkt(19, 41.5, 1.5)}`),
  // Handy, das einen Klotz scannt
  scan: s(`<rect x="13" y="4" width="22" height="40" rx="5" fill="${W}"/>${klotz(24, 22, 6, W, BL, BLD)}<path d="M7 31h34" stroke="${MI}" stroke-width="3.6"/><path d="M21 8.5h6"/>`),
  // Fliegenpilz (das Beispiel)
  beispiel: s(`<path d="M17 26h14l1.6 12.5a4 4 0 0 1-4 4.5h-9.2a4 4 0 0 1-4-4.5z" fill="${W}"/>
    <path d="M4.5 24.5C4.5 13 13 6 24 6s19.5 7 19.5 18.5a3 3 0 0 1-3 3h-33a3 3 0 0 1-3-3z" fill="${KO}"/>
    <circle cx="14.5" cy="16.5" r="3.2" fill="${W}" stroke-width="2"/><circle cx="26" cy="11.5" r="2.6" fill="${W}" stroke-width="2"/><circle cx="34.5" cy="19" r="2.9" fill="${W}" stroke-width="2"/><circle cx="23" cy="21" r="2" fill="${W}" stroke-width="2"/>`),
  // Bügeleisen
  glaetten: s(`<path d="M19 20c0-6 3-9 8-9h9a4 4 0 0 1 4 4v5"/><path d="M5 36c0-10 8-16 19-16h16a3 3 0 0 1 3 3v13z" fill="${W}"/>
    <rect x="3.5" y="36" width="41" height="6" rx="2.5" fill="${MI}"/><circle cx="30" cy="28" r="3" fill="${MI}"/><path d="M9 13c-2-2 2-4 0-6M15 11c-2-2 2-4 0-6" stroke-width="2.6"/>`),
  // Zauberstab mit Sternen
  ausbessern: s(`<rect x="3" y="21.5" width="36" height="7" rx="3.5" transform="rotate(-45 21 25)" fill="${T}"/><rect x="27" y="21.5" width="12" height="7" rx="3.5" transform="rotate(-45 21 25)" fill="${W}"/>
    ${stern(36, 11, 9.5, GE)}${stern(13, 10, 6, MI)}${stern(41, 29, 5.5, KO)}`),
  // Klötze: Würfel, Kugel, Kegel
  dazu: s(`${klotz(14, 31, 9, W, BL, BLD)}<path d="M32 42l6.5-18 6.5 18z" fill="${KO}"/><circle cx="25" cy="13" r="7.5" fill="${GE}"/><circle cx="22.5" cy="10.5" r="2" fill="${W}" stroke="none"/>`),
  // kleiner Klotz wird groß
  groesse: s(`${klotz(11, 36, 7, W, GE, GED)}${klotz(32, 25, 12, W, GE, GED)}<path d="M7 23c0-8 4-13 10-15"/><path d="M12 6.5l5.5 1.3-2 5.2"/>`),
  // Reißzwecke
  biegen: s(`<g transform="rotate(-25 24 24)"><path d="M24 30v15" stroke-width="3.6"/><path d="M16 4.5h16v4l-3 2.5v8l6 5v4H13v-4l6-5v-8l-3-2.5z" fill="${KO}"/></g>`),
  // zwei Klötze gehen nach Farbe auseinander
  teilen: s(`${klotz(12, 26, 9, W, KO, '#C8454A')}${klotz(36, 26, 9, W, BL, BLD)}<path d="M24 12v4M24 23v4M24 34v4" stroke-width="2.6"/>`),
  // Küchenmesser
  schneiden: s(`<g transform="rotate(-35 24 24)"><path d="M27 15v12H6.5c-2.2 0-2.8-1.6-1.4-3.4C10.5 17.5 17.5 15 27 15z" fill="${W}"/><rect x="27" y="17.5" width="17" height="9.5" rx="3.5" fill="${VI}"/>
    <circle cx="32" cy="22.2" r="1.4" fill="${W}" stroke="none"/><circle cx="38.5" cy="22.2" r="1.4" fill="${W}" stroke="none"/></g><path d="M6 42h4M15 42h4M24 42h4M33 42h4" stroke-width="2.6"/>`),
  // Schichten-Stapel in den Logofarben, oben druckt die Düse gerade die nächste Schicht
  schichten: s(`<rect x="5" y="35" width="38" height="7.5" rx="3.75" fill="${BL}"/><rect x="6" y="27.5" width="36" height="7.5" rx="3.75" fill="${MI}"/>
    <rect x="7" y="20" width="34" height="7.5" rx="3.75" fill="${GE}"/><rect x="8" y="12.5" width="25" height="7.5" rx="3.75" fill="${KO}"/>
    <path d="M27 1.5h12l-3 6h-6z" fill="${VI}"/><path d="M31 7.5h4l-2 3.5z" fill="${T}"/>`),
};
