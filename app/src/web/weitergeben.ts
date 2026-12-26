// Nach dem Speichern: die Datei weitergeben. Ein eigener Knopf ist nötig, weil iPhone und iPad das
// Teilen-Menü nur direkt nach einem Antippen öffnen, und das Packen kann bis dahin zu lange dauern.

import { blatt } from './blatt.ts';

export async function weitergeben(name: string, daten: ArrayBuffer, art: string) {
  document.querySelector('.weitergeben')?.remove();
  const datei = new File([daten], name, { type: art });
  const { huelle, inhalt, zu } = blatt('Fertig!');
  huelle.classList.add('weitergeben');
  const projekt = name.endsWith('.3mf');
  const p = document.createElement('p');
  p.append('Deine Datei: ');
  const b = document.createElement('b');
  b.textContent = name;
  p.append(b);
  const reihe = document.createElement('div');
  reihe.className = 'knopfreihe fenster-knoepfe';
  const knopf = (text: string, haupt: boolean, tun: () => void) => {
    const k = document.createElement('button');
    k.className = haupt ? 'knopf p' : 'knopf';
    k.textContent = text;
    k.addEventListener('click', tun);
    reihe.append(k);
  };
  const kannTeilen = !!navigator.canShare?.({ files: [datei] });
  knopf('Schließen', false, zu);
  knopf('In Dateien sichern', !kannTeilen, () => sichern(datei));
  if (kannTeilen) {
    knopf('Teilen …', true, () => {
      navigator.share({ files: [datei] }).then(zu, (e: unknown) => {
        // Abgebrochen ist kein Fehler; geht Teilen nicht, bleibt das Sichern
        if (!(e instanceof DOMException && e.name === 'AbortError')) sichern(datei);
      });
    });
  }
  inhalt.append(p);
  if (projekt) {
    const weg = document.createElement('p');
    weg.className = 'klein';
    weg.textContent =
      'Drucken am Computer: Datei schicken (AirDrop, Mail) und in Bambu Studio öffnen. Drucken ohne Computer: Datei sichern, auf makerworld.com als privates Modell hochladen und in Bambu Handy drucken.';
    inhalt.append(weg);
  }
  inhalt.append(reihe);
  document.body.append(huelle);
}

function sichern(datei: File) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(datei);
  a.download = datei.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
