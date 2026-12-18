/**
 * Schreibt von Anfang an mit, was geschieht (siehe protokoll.ts). Steht in main.ts als erster Import,
 * damit auch Fehler beim Starten darin landen.
 */
import { Protokoll } from './protokoll.ts';

const SCHLUESSEL = 'fw-protokoll';

export const protokoll = new Protokoll();

/** Was beim letzten Mal zuletzt geschah, falls das Programm da abgestürzt ist (sonst leer) */
export const vorherigesProtokoll: string = (() => {
  try {
    const alt = localStorage.getItem(SCHLUESSEL) ?? '';
    localStorage.removeItem(SCHLUESSEL);
    return alt;
  } catch {
    return '';
  }
})();

let kontext: () => string = () => '';
export function kontextSetzen(f: () => string) {
  kontext = f;
}
/** „Einfach · formen · anmalen“ */
export function kontextJetzt(): string {
  try {
    return kontext();
  } catch {
    return '';
  }
}

// Alle paar Sekunden beiseitelegen. Beim ordentlichen Schließen kommt es wieder weg.
let wartet = 0;
let zu = false;
protokoll.beiEintrag = () => {
  if (wartet || zu) return;
  wartet = window.setTimeout(() => {
    wartet = 0;
    if (zu) return;
    try {
      localStorage.setItem(SCHLUESSEL, ['Schritte:', ...protokoll.schritte.slice(-100), '', 'Meldungen:', ...protokoll.zeilen.slice(-100)].join('\r\n'));
    } catch {
      /* voll oder gesperrt: dann nur bis zum Schließen */
    }
  }, 2000);
};
window.addEventListener('pagehide', () => {
  zu = true;
  try {
    localStorage.removeItem(SCHLUESSEL);
  } catch {
    /* nichts zu tun */
  }
});

for (const art of ['info', 'warn', 'error'] as const) {
  const echt = console[art].bind(console);
  const name = { info: 'Info', warn: 'Warnung', error: 'FEHLER' }[art];
  console[art] = (...teile: unknown[]) => {
    protokoll.zeile(name, ...teile);
    echt(...teile);
  };
}
window.addEventListener('error', (e) => protokoll.zeile('FEHLER', e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => protokoll.zeile('FEHLER', 'nicht abgefangen:', e.reason));

// ------------------------------------------------------------ Schritte

/** Beschriftung eines Knopfs: was darauf steht, sonst der Anfang des Hinweistexts */
function beschriftung(k: HTMLElement): string {
  if (k.dataset.zuletzt !== undefined) return `Zuletzt geöffnet: ${k.querySelector('b')?.textContent ?? ''}`;
  // Der kleine (i)-Knopf sitzt im Knopf, gehört aber nicht zum Namen
  const ohne = k.cloneNode(true) as HTMLElement;
  ohne.querySelectorAll('.zeig-info').forEach((i) => i.remove());
  const text = (ohne.querySelector('b')?.textContent || ohne.textContent || '').replace(/\s+/g, ' ').trim();
  const t = text.length > 1 ? text : k.title.split(/[:.(]/)[0].trim() || k.getAttribute('aria-label') || k.id || text;
  return t.length > 60 ? `${t.slice(0, 60)}…` : t;
}

window.addEventListener(
  'click',
  (e) => {
    const k = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('button');
    if (k) protokoll.schritt(`Knopf „${beschriftung(k)}“${k.id ? ` [${k.id}]` : ''}`);
  },
  true,
);

window.addEventListener(
  'change',
  (e) => {
    const z = e.target;
    if (z instanceof HTMLInputElement) {
      const name = z.closest('label')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 50) || z.id;
      if (z.type === 'checkbox' || z.type === 'radio') protokoll.schritt(`Haken „${name}“ ${z.checked ? 'an' : 'aus'}`);
      else if (z.type === 'range' || z.type === 'number') protokoll.schritt(`Regler „${name}“ auf ${z.value}`);
      else if (z.type !== 'file') protokoll.schritt(`Text eingegeben (${z.value.length} Zeichen) [${z.id}]`);
    } else if (z instanceof HTMLSelectElement) protokoll.schritt(`Auswahl [${z.id}]: ${z.selectedOptions[0]?.textContent ?? ''}`);
  },
  true,
);

window.addEventListener(
  'keydown',
  (e) => {
    const z = e.target;
    // Was jemand in ein Textfeld tippt, geht niemanden etwas an
    if (e.repeat || z instanceof HTMLTextAreaElement || z instanceof HTMLSelectElement) return;
    if (z instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'button'].includes(z.type)) return;
    if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return;
    protokoll.schritt(`Taste ${e.ctrlKey ? 'Strg+' : ''}${e.shiftKey ? 'Umschalt+' : ''}${e.key === ' ' ? 'Leertaste' : e.key}`);
  },
  true,
);

let unten: { x: number; y: number; taste: number } | null = null;
window.addEventListener(
  'pointerdown',
  (e) => {
    unten = e.target instanceof HTMLCanvasElement ? { x: e.clientX, y: e.clientY, taste: e.button } : null;
  },
  true,
);
window.addEventListener(
  'pointerup',
  (e) => {
    const u = unten;
    unten = null;
    if (!u) return;
    const gezogen = Math.hypot(e.clientX - u.x, e.clientY - u.y) > 4;
    const taste = ['', ' (mittlere Maustaste)', ' (rechte Maustaste)'][u.taste] ?? '';
    const ort = gezogen ? `${Math.round(u.x)},${Math.round(u.y)} → ${Math.round(e.clientX)},${Math.round(e.clientY)}` : `${Math.round(u.x)},${Math.round(u.y)}`;
    protokoll.schritt(`Im Bild ${gezogen ? 'gezogen' : 'geklickt'}${taste}: ${ort} [${kontextJetzt()}]`);
  },
  true,
);
