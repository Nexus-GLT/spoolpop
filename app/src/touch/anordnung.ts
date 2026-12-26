// Anordnung für iPad und iPhone. Es sind dieselben Knöpfe wie am PC, nur anders verteilt (touch.css):
//   breit  iPad quer: Aufgaben links, Werkzeuge daneben, Farben rechts
//   hoch   iPad und iPhone hochkant: Aufgaben unten, darüber ein Blatt mit Werkzeugen oder Farben
//   flach  iPhone quer: Aufgaben links, Werkzeuge oder Farben klappen neben dem Modell auf

import { symbolSetzen, type SymbolName } from '../symbole.ts';

export type Form = 'breit' | 'hoch' | 'flach';
type Blatt = 'zu' | 'werkzeug' | 'farben';

export function formFuer(breite: number, hoehe: number): Form {
  if (hoehe < 480 && breite > hoehe) return 'flach';
  return breite >= 1000 ? 'breit' : 'hoch';
}

/** Knöpfe im Blatt, die einen angefangenen Schritt abschließen */
const NAECHSTE =
  '#bereich-schliessen, #biegen-uebernehmen, #koerper-hinzufuegen, #bereich-neu-fuellen, #einfach [data-tat="uebernehmen"], #einfach [data-tat="vorschlaege"], #frei-schnitt .knopf.p';
/** Diese Felder brauchen Regler oder eine Auswahl: dafür geht das Blatt von selbst auf */
const AUFKLAPPEN = ['schnitt-entwurf', 'bereich-aktionen'];

const $ = (id: string) => document.getElementById(id)!;

function knopf(id: string, text: string, tun: () => void, klasse = 'knopf') {
  const k = document.createElement('button');
  k.id = id;
  k.className = klasse;
  k.textContent = text;
  k.addEventListener('click', tun);
  return k;
}

/** „⋯“ oben rechts: was selten gebraucht wird */
function menue() {
  const liste = document.createElement('div');
  liste.id = 'mehr-menue';
  liste.hidden = true;
  const eintraege: [string, SymbolName, string][] = [
    ['Anderes Modell öffnen', 'oeffnen', '#oeffnen'],
    ['Zuletzt geöffnet', 'kopieren', '#zuletzt-knopf'],
    ['Modell prüfen', 'check', '#check-knopf'],
    ['Fehler melden', 'fehler', '#bericht-knopf'],
    ['Hell oder dunkel', 'system', '#thema-knopf'],
    ['Über Spoolpop', 'ansehen', '#ueber-knopf'],
  ];
  const auf = knopf('mehr-knopf', '⋯', () => {
    liste.replaceChildren(
      ...eintraege
        .map(([text, symbol, ziel]) => ({ text, symbol, ziel: document.querySelector<HTMLButtonElement>(ziel)! }))
        .filter(({ ziel }) => !ziel.hidden && !ziel.disabled)
        .map(({ text, symbol, ziel }) => {
          const k = knopf('', '', () => {
            liste.hidden = true;
            ziel.click();
          }, 'mehr-eintrag');
          k.removeAttribute('id');
          const s = document.createElement('span');
          k.append(s, text);
          symbolSetzen(k, symbol, 20);
          return k;
        }),
    );
    liste.hidden = !liste.hidden;
  });
  auf.setAttribute('aria-label', 'Mehr');
  document.querySelector('header')!.insertBefore(auf, $('bambu'));
  document.body.append(liste);
  document.addEventListener('pointerdown', (e) => {
    if (!liste.contains(e.target as Node) && e.target !== auf) liste.hidden = true;
  }, true);
}

export function anordnen(beiWerkzeug: (werkzeug: string) => void) {
  const b = document.body;
  let blatt: Blatt = 'werkzeug';
  const zeigen = (neu: Blatt) => {
    blatt = neu;
    b.dataset.blatt = neu;
    werkzeug.classList.toggle('an', neu === 'werkzeug');
    farben.classList.toggle('an', neu === 'farben');
    werkzeug.setAttribute('aria-expanded', String(neu === 'werkzeug'));
    farben.setAttribute('aria-expanded', String(neu === 'farben'));
  };
  const umschalten = (w: Blatt) => zeigen(blatt === w ? 'zu' : w);

  const reiter = document.createElement('div');
  reiter.id = 'reiter';
  const werkzeug = knopf('reiter-werkzeug', '', () => umschalten('werkzeug'), 'reiter');
  const farben = knopf('reiter-farben', '', () => umschalten('farben'), 'reiter');
  const punkt = document.createElement('i');
  const farbname = document.createElement('b');
  farben.append(punkt, farbname);
  reiter.append(werkzeug, farben);
  b.append(reiter);
  zeigen('werkzeug');
  menue();

  let form: Form | null = null;
  const messen = () => {
    // Die Bildschirmtastatur macht die Seite niedriger, das ist kein Drehen des Geräts
    if (form && document.activeElement instanceof HTMLInputElement && ['text', 'number'].includes(document.activeElement.type)) return;
    const neu = formFuer(window.innerWidth, window.innerHeight);
    b.classList.toggle('doppelt', neu === 'hoch' && window.innerWidth >= 700);
    if (neu === form) return;
    form = neu;
    b.dataset.form = neu;
    if (neu !== 'breit' && !b.classList.contains('doppelt')) zeigen('zu');
  };
  messen();
  window.addEventListener('resize', messen);

  // Modell gerade geöffnet: erst einmal groß zeigen (nach einer Änderung am Modell bleibt das Blatt, wie es ist)
  let leer = !$('start').hidden;
  new MutationObserver(() => {
    if (leer && $('start').hidden && form !== 'breit') zeigen('zu');
    leer = !$('start').hidden;
  }).observe($('start'), { attributes: true, attributeFilter: ['hidden'] });

  // Der Modell-Check braucht den Platz über dem Blatt
  new MutationObserver(() => {
    if (form !== 'breit' && !$('check').hidden) zeigen('zu');
  }).observe($('check'), { attributes: true, attributeFilter: ['hidden'] });

  // Noch einmal auf dieselbe Aufgabe: Blatt zu, sonst auf
  let vorher: string | undefined;
  const leiste = document.querySelector('.leiste')!;
  leiste.addEventListener('click', () => (vorher = leiste.querySelector<HTMLElement>('[data-gruppe].an')?.dataset.gruppe), true);
  leiste.addEventListener('click', (e) => {
    const g = (e.target as Element).closest<HTMLElement>('[data-gruppe]')?.dataset.gruppe;
    if (g) zeigen(g === vorher && blatt === 'werkzeug' ? 'zu' : 'werkzeug');
  });
  // Farbe gewählt: Platz machen zum Malen
  $('slots').addEventListener('click', (e) => {
    if ((e.target as Element).closest('[data-palette]') && !(form === 'breit' || b.classList.contains('doppelt'))) zeigen('zu');
  });

  // Der nächste Schritt steht im Blatt. Ist es zu, kommt er als Knopf übers Modell, sonst fände ihn keiner.
  const weiter = knopf('finger-weiter', '', () => naechster()?.click(), 'knopf p');
  $('haupt').append(weiter);
  const naechster = () => [...document.querySelectorAll<HTMLButtonElement>(NAECHSTE)].find((k) => !k.disabled && !k.closest('[hidden]'));
  const offen = () => AUFKLAPPEN.filter((id) => !$(id).closest('[hidden]')).join();
  let vorhin = offen();
  let geplant = false;
  new MutationObserver(() => {
    if (geplant) return;
    geplant = true;
    requestAnimationFrame(() => {
      geplant = false;
      const n = naechster();
      weiter.hidden = !n;
      const text = n?.textContent?.trim() ?? '';
      if (weiter.textContent !== text) weiter.textContent = text;
      const jetzt = offen();
      if (jetzt && jetzt !== vorhin && form !== 'breit') {
        zeigen('werkzeug');
        $(jetzt.split(',')[0]).scrollIntoView({ block: 'nearest' });
      }
      vorhin = jetzt;
    });
  }).observe(document.querySelector('.optionen')!, { attributes: true, attributeFilter: ['hidden', 'disabled'], childList: true, subtree: true });
  weiter.hidden = true;

  // Was die Reiter zeigen: Werkzeug und Farbe, die gerade gelten
  const nachziehen = () => {
    const titel = $('gruppe-titel').textContent || 'Werkzeuge';
    // „Reparieren“ hat eigene Wahlen, darunter läuft ein anderes Werkzeug weiter
    const an = titel === 'Reparieren' ? null : document.querySelector<HTMLElement>('#werkzeug-reihe .werkzeug.an:not([hidden])');
    const jetzt = an?.dataset.werkzeug ?? (titel === 'Reparieren' ? 'reparieren' : '');
    const text = an?.querySelector('small')?.textContent || titel;
    if (werkzeug.textContent !== text) werkzeug.textContent = text;
    const feld = document.querySelector<HTMLElement>('#gewaehlt .farbfeld');
    punkt.style.background = feld?.style.background ?? '';
    punkt.hidden = !feld;
    if (farbname.textContent !== 'Farben') farbname.textContent = 'Farben';
    if (b.dataset.werkzeug !== jetzt) {
      b.dataset.werkzeug = jetzt;
      beiWerkzeug(jetzt);
    }
  };
  const waechter = new MutationObserver(nachziehen);
  waechter.observe($('werkzeug-reihe'), { attributes: true, attributeFilter: ['class', 'hidden'], subtree: true });
  waechter.observe($('gewaehlt'), { childList: true });
  waechter.observe($('gruppe-titel'), { childList: true, characterData: true, subtree: true });
  nachziehen();
}
