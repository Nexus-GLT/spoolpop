// Anordnung für iPad und iPhone. Es sind dieselben Knöpfe wie am PC, nur anders verteilt (touch.css):
//   breit  iPad quer: Aufgaben links, Werkzeuge daneben, Farben rechts
//   hoch   iPad und iPhone hochkant: Aufgaben unten
//   flach  iPhone quer: Aufgaben links
//
// Auf den kleinen Schirmen (hoch, flach) gibt es zwei Stufen (data-stufe):
//   wahl    Aufgabe antippen, Funktion aussuchen. Das Modell lässt sich dabei nur ansehen.
//   arbeit  Genau diese Funktion. Alle Menüs sind weg, unten steht nur eine schmale Leiste.
//           „Fertig“ führt zurück zur Wahl.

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
const AUFKLAPPEN = ['#schnitt-entwurf', '#bereich-aktionen', '#putzen', '#scan', '#einfach .vorschlaege'];
/** Eine Vorschau, die erst noch angenommen werden muss. Wer jetzt aufhört, verwirft sie. */
const VORSCHAU = '#biegen-uebernehmen, #einfach [data-tat="uebernehmen"]';
/** Werkzeuge, bei denen die gewählte Farbe zählt */
const MIT_FARBE = new Set(['pinsel', 'fuellen', 'ring', 'farbwechsel', 'bereich', 'koerper']);
/** Regler, die in der schmalen Leiste als Minus und Plus stehen */
const GROESSEN = ['#groesse', '#form-groesse'];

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

interface Finger {
  /** Knöpfe „Drehen“ und „Mehrere“ */
  knoepfe: HTMLElement;
  /** Ein anderes Werkzeug gilt */
  beiWerkzeug(werkzeug: string): void;
  /** Wird gerade mit einer Funktion gearbeitet, oder nur angesehen und ausgesucht? */
  beiStufe(arbeit: boolean): void;
}

export function anordnen(finger: Finger) {
  const b = document.body;
  const gibt = (wo: string) => {
    const e = document.querySelector(wo);
    return !!e && !e.closest('[hidden]');
  };
  let form: Form | null = null;
  let blatt: Blatt = 'zu';
  let arbeit = false;

  // Die schmale Leiste
  const leiste = document.createElement('div');
  leiste.id = 'arbeit';
  const oben = document.createElement('div');
  const unten = document.createElement('div');
  oben.className = unten.className = 'arbeit-reihe';
  const farbe = knopf('arbeit-farbe', '', () => zeigen(blatt === 'farben' ? 'zu' : 'farben'));
  const punkt = document.createElement('i');
  farbe.append(punkt, 'Farbe');
  const groesse = document.createElement('div');
  groesse.id = 'arbeit-groesse';
  const wert = document.createElement('b');
  const regler = () => document.querySelector<HTMLInputElement>(GROESSEN.filter(gibt)[0] ?? '#keiner');
  const stellen = (richtung: 1 | -1) => {
    const r = regler();
    if (!r) return;
    r.value = String(Number(r.value) + richtung * (Number(r.max) - Number(r.min)) * 0.06);
    r.dispatchEvent(new Event('input', { bubbles: true }));
    r.dispatchEvent(new Event('change', { bubbles: true }));
    nachziehen();
  };
  const kleiner = knopf('arbeit-kleiner', '−', () => stellen(-1));
  const groesser = knopf('arbeit-groesser', '+', () => stellen(1));
  kleiner.setAttribute('aria-label', 'Kleiner');
  groesser.setAttribute('aria-label', 'Größer');
  groesse.append(kleiner, wert, groesser);
  const mehr = knopf('arbeit-mehr', 'Mehr', () => zeigen(blatt === 'werkzeug' ? 'zu' : 'werkzeug'));
  const naechster = () => [...document.querySelectorAll<HTMLButtonElement>(NAECHSTE)].find((k) => !k.disabled && !k.closest('[hidden]'));
  const weiter = knopf('arbeit-weiter', '', () => naechster()?.click(), 'knopf p');
  const fertig = knopf('arbeit-fertig', 'Fertig', () => {
    if (naechster()?.matches(VORSCHAU)) {
      // Vorschau verwerfen und mit derselben Funktion weitermachen
      const weg = document.querySelector<HTMLButtonElement>(gibt('#einfach [data-tat="uebernehmen"]') ? '#einfach [data-tat="verwerfen"]' : '#biegen-verwerfen');
      if (weg) return weg.click();
    }
    stufe(false);
    // Ohne Werkzeug bleibt nur das Modell übrig: ansehen, was daraus geworden ist
    document.querySelector<HTMLButtonElement>('.immer-da [data-werkzeug="ansicht"]')!.click();
  }, 'knopf p');
  oben.append(farbe, groesse);
  unten.append(mehr, weiter, fertig);
  leiste.append(oben, unten);
  b.append(leiste);

  const kopf = document.createElement('div');
  kopf.id = 'arbeit-kopf';
  const titel = document.createElement('b');
  const satz = document.createElement('small');
  kopf.append(titel, satz);
  document.querySelector('header')!.prepend(kopf);
  menue();

  function zeigen(neu: Blatt) {
    blatt = neu;
    b.dataset.blatt = neu;
    farbe.classList.toggle('offen', neu === 'farben');
    mehr.classList.toggle('offen', neu === 'werkzeug');
    farbe.setAttribute('aria-expanded', String(neu === 'farben'));
    mehr.setAttribute('aria-expanded', String(neu === 'werkzeug'));
  }
  function stufe(neu: boolean) {
    arbeit = neu && form !== 'breit';
    b.dataset.stufe = form === 'breit' ? '' : arbeit ? 'arbeit' : 'wahl';
    if (form !== 'breit') zeigen('zu');
    finger.beiStufe(arbeit || form === 'breit');
    nachziehen();
  }

  const messen = () => {
    // Die Bildschirmtastatur macht die Seite niedriger, das ist kein Drehen des Geräts
    if (form && document.activeElement instanceof HTMLInputElement && ['text', 'number'].includes(document.activeElement.type)) return;
    const neu = formFuer(window.innerWidth, window.innerHeight);
    b.classList.toggle('doppelt', neu === 'hoch' && window.innerWidth >= 700);
    if (neu === form) return;
    const warBreit = form === 'breit';
    form = neu;
    b.dataset.form = neu;
    if (neu === 'breit') $('haupt').append(finger.knoepfe);
    else unten.prepend(finger.knoepfe);
    // Beim Drehen des Geräts geht es mit derselben Funktion weiter
    stufe(arbeit || (warBreit && !['', 'ansicht'].includes(b.dataset.werkzeug ?? '')));
  };

  // Ein anderes Modell: erst einmal groß zeigen
  let leer = !$('start').hidden;
  new MutationObserver(() => {
    if (leer !== !$('start').hidden) stufe(false);
    leer = !$('start').hidden;
  }).observe($('start'), { attributes: true, attributeFilter: ['hidden'] });

  // Der Modell-Check braucht den Platz über dem Blatt
  new MutationObserver(() => {
    if (form !== 'breit' && !$('check').hidden && !$('check').classList.contains('schmal')) zeigen('zu');
  }).observe($('check'), { attributes: true, attributeFilter: ['hidden', 'class'] });

  // Noch einmal auf dieselbe Aufgabe: Blatt zu, sonst auf
  let vorher: string | undefined;
  const aufgaben = document.querySelector('.leiste')!;
  aufgaben.addEventListener('click', () => (vorher = aufgaben.querySelector<HTMLElement>('[data-gruppe].an')?.dataset.gruppe), true);
  aufgaben.addEventListener('click', (e) => {
    const g = (e.target as Element).closest<HTMLElement>('[data-gruppe]')?.dataset.gruppe;
    if (!g || form === 'breit') return;
    const zu = g === vorher && blatt === 'werkzeug' && !arbeit;
    stufe(false);
    zeigen(zu ? 'zu' : 'werkzeug');
  });
  // Funktion ausgesucht: Menüs weg, los geht's
  document.addEventListener('click', (e) => {
    const z = e.target as Element;
    if (form === 'breit' || z.closest('.zeig-info')) return;
    if (z.closest('#werkzeug-reihe [data-werkzeug], #einfach-wahlen [data-wahl], .immer-da [data-werkzeug]:not([data-werkzeug="ansicht"])')) {
      // Ein Hinweis von vorhin läge jetzt über dem Modell
      document.querySelector<HTMLElement>('#meldung.ok:not([hidden]) .zu')?.click();
      // Auch nach „Fertig“ soll das Ergebnis frei zu sehen sein. Unter „⋯“ gibt es den Check weiter.
      document.querySelector<HTMLElement>('#check:not([hidden], .schmal) .zu')?.click();
      stufe(true);
      aufklappen(true);
      // Hier muss man zuerst etwas aussuchen
      if (z.closest('[data-werkzeug="koerper"]') || fuehrtVor()) zeigen('werkzeug');
    } else if (z.closest('#koerper-arten [data-koerper]:not([data-koerper="text"])') && arbeit) zeigen('zu');
  });
  // Eine Vorführung zeigt auf die Knöpfe im Blatt, also bleibt es offen, bis sie fertig ist
  const fuehrtVor = () => !!document.querySelector('.zeig-untertitel:not([hidden])');
  let uhr = 0;
  document.addEventListener('click', (e) => {
    if (form === 'breit' || !(e.target as Element).closest('#werkzeug-reihe .zeig-info, #einfach-wahlen .zeig-info')) return;
    stufe(true);
    zeigen('werkzeug');
    const anfang = performance.now();
    window.clearInterval(uhr);
    uhr = window.setInterval(() => {
      if (fuehrtVor() || performance.now() - anfang < 3000) return;
      window.clearInterval(uhr);
      if (arbeit) zeigen('zu');
    }, 400);
  }, true);
  // Farbe gewählt: Platz machen zum Malen
  $('slots').addEventListener('click', (e) => {
    if ((e.target as Element).closest('[data-palette]') && form !== 'breit') zeigen('zu');
  });

  let vorhin = '';
  function aufklappen(immer = false) {
    const jetzt = AUFKLAPPEN.filter(gibt);
    if (jetzt.length && (immer || jetzt.join() !== vorhin) && form !== 'breit') {
      zeigen('werkzeug');
      document.querySelector(jetzt[0])!.scrollIntoView({ block: 'nearest' });
    } else if (!jetzt.length && vorhin && arbeit && blatt === 'werkzeug') zeigen('zu');
    vorhin = jetzt.join();
  }

  const setzen = (e: HTMLElement, text: string) => {
    if (e.textContent !== text) e.textContent = text;
  };
  /** Kopf und Leiste zeigen, was gerade gilt */
  function nachziehen() {
    const gruppe = $('gruppe-titel').textContent || '';
    // „Reparieren“ hat eigene Wahlen, darunter läuft ein anderes Werkzeug weiter
    const eigene = gruppe === 'Reparieren' && !document.querySelector('.immer-da .werkzeug.an:not([data-werkzeug="ansicht"])');
    const an = eigene ? null : document.querySelector<HTMLElement>('#werkzeug-reihe .werkzeug.an:not([hidden]), .immer-da .werkzeug.an');
    const wahl = eigene ? document.querySelector<HTMLElement>('#einfach-wahlen .wahl.an') : null;
    const jetzt = eigene ? 'reparieren' : (an?.dataset.werkzeug ?? '');
    setzen(titel, an?.querySelector('small')?.textContent || wahl?.querySelector('span')?.textContent || gruppe);
    setzen(satz, $(eigene ? 'einfach-satz' : 'werkzeug-satz').textContent ?? '');
    punkt.style.background = document.querySelector<HTMLElement>('#gewaehlt .farbfeld')?.style.background ?? '';
    farbe.hidden = !MIT_FARBE.has(jetzt);
    const r = regler();
    groesse.hidden = !r;
    if (r) setzen(wert, $(`${r.id}-wert`).textContent ?? '');
    oben.hidden = farbe.hidden && groesse.hidden;
    const n = naechster();
    weiter.hidden = !n;
    fertig.classList.toggle('p', !n);
    setzen(fertig, n?.matches(VORSCHAU) ? 'Verwerfen' : 'Fertig');
    if (n) setzen(weiter, n.textContent?.trim() ?? '');
    if (b.dataset.werkzeug !== jetzt) {
      b.dataset.werkzeug = jetzt;
      finger.beiWerkzeug(jetzt);
    }
  }
  let geplant = false;
  new MutationObserver(() => {
    if (geplant) return;
    geplant = true;
    requestAnimationFrame(() => {
      geplant = false;
      nachziehen();
      aufklappen();
    });
  }).observe(document.querySelector('.optionen')!, { attributes: true, attributeFilter: ['hidden', 'disabled', 'class'], childList: true, characterData: true, subtree: true });
  new MutationObserver(nachziehen).observe(document.querySelector('.immer-da')!, { attributes: true, attributeFilter: ['class'], subtree: true });

  zeigen('zu');
  messen();
  window.addEventListener('resize', messen);
}
