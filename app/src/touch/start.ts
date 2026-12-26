// Bedienung für iPad und iPhone einschalten (nur Browser-Fassung)

import type { Ansicht } from '../ansicht.ts';
import type { Maler } from '../malen.ts';
import { anordnen } from './anordnung.ts';
import { Gesten } from './gesten.ts';
import { worteAnpassen } from './worte.ts';

export function touchStarten(a: { ansicht: Ansicht; maler: Maler; verlauf: { stand: number } }) {
  if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./offline.js').catch((e) => console.warn('[Spoolpop] Ohne Internet geht hier nicht:', e));

  const haupt = document.getElementById('haupt')!;
  const gesten = new Gesten(haupt, a.ansicht, a.maler, a.verlauf, () => document.getElementById('zurueck')!.click());
  if (!window.matchMedia('(any-pointer: coarse)').matches) return;
  document.body.classList.add('touch');

  const knoepfe = document.createElement('div');
  knoepfe.id = 'finger-knoepfe';
  const schalter = (id: string, text: string, setzen: (an: boolean) => void) => {
    const k = document.createElement('button');
    k.id = id;
    k.className = 'knopf';
    k.textContent = text;
    const stellen = (an: boolean) => {
      setzen(an);
      k.setAttribute('aria-pressed', String(an));
      k.classList.toggle('p', an);
    };
    k.addEventListener('click', () => stellen(k.getAttribute('aria-pressed') !== 'true'));
    stellen(false);
    knoepfe.append(k);
    return { k, stellen };
  };
  // Ist das Modell groß im Bild, gibt es kein „daneben“ mehr zum Drehen
  const drehen = schalter('finger-drehen', 'Drehen', (an) => (gesten.nurAnsicht = an));
  // Ersatz für Strg+Klick, in der Ansicht und in der Liste der Objekte
  const mehrere = schalter('finger-mehrere', 'Mehrere', (an) => (gesten.mehrere = an));
  document.getElementById('objekte')!.addEventListener(
    'click',
    (e) => {
      if (!gesten.mehrere || !e.isTrusted) return;
      e.stopPropagation();
      e.preventDefault();
      e.target!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    },
    true,
  );

  worteAnpassen();
  anordnen({
    knoepfe,
    beiWerkzeug: (werkzeug) => {
      drehen.stellen(false);
      mehrere.stellen(false);
      drehen.k.hidden = werkzeug === '' || werkzeug === 'ansicht';
      mehrere.k.hidden = werkzeug !== 'objekt';
    },
    beiStufe: (arbeit) => {
      gesten.ruht = !arbeit;
      drehen.stellen(false);
    },
  });

  // Steht der Grund dabei, reicht bei einer Panne ein Bildschirmfoto
  const grund = (e: unknown) => {
    const text = e instanceof Error ? `${e.name}: ${e.message}` : String(e ?? '');
    const m = document.getElementById('meldung')!;
    if (!text || m.hidden || !m.textContent?.startsWith('Da ist etwas schiefgegangen')) return;
    const s = document.createElement('small');
    s.textContent = text.slice(0, 160);
    m.append(s);
  };
  window.addEventListener('error', (e) => setTimeout(() => grund(e.error)));
  window.addEventListener('unhandledrejection', (e) => setTimeout(() => grund(e.reason)));
}
