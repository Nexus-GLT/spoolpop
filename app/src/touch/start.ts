// Fingerbedienung einschalten (nur Browser-Fassung). Die Anordnung der Knöpfe bleibt vorerst wie am PC.

import type { Ansicht } from '../ansicht.ts';
import type { Maler } from '../malen.ts';
import { Gesten } from './gesten.ts';

export function touchStarten(a: { ansicht: Ansicht; maler: Maler; verlauf: { stand: number } }) {
  if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./offline.js').catch((e) => console.warn('[Spoolpop] Ohne Internet geht hier nicht:', e));

  const haupt = document.getElementById('haupt')!;
  const gesten = new Gesten(haupt, a.ansicht, a.maler, a.verlauf, () => document.getElementById('zurueck')!.click());
  if (!window.matchMedia('(any-pointer: coarse)').matches) return;

  // Ist das Modell groß im Bild, gibt es kein „daneben“ mehr zum Drehen
  const k = document.createElement('button');
  k.id = 'finger-drehen';
  k.className = 'knopf';
  k.textContent = 'Drehen';
  k.setAttribute('aria-pressed', 'false');
  k.addEventListener('click', () => {
    gesten.nurAnsicht = !gesten.nurAnsicht;
    k.setAttribute('aria-pressed', String(gesten.nurAnsicht));
    k.classList.toggle('p', gesten.nurAnsicht);
  });
  haupt.append(k);
}
