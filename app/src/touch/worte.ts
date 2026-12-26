// Texte für Finger statt Maus. Die Sätze stehen weiter nur einmal im Programm (für die Maus), hier
// werden sie beim Anzeigen umgeschrieben. Lizenz- und Datenschutztexte bleiben Wort für Wort.

const REGELN: [RegExp, string][] = [
  // Ganze Sätze, bei denen die Bedienung anders ist
  [/Links oder mit der mittleren Taste ziehen dreht, rechts ziehen verschiebt, das Rad zoomt\./g, 'Ein Finger dreht, zwei Finger verschieben und zoomen.'],
  [/Klick füllt die Fläche, die beim Darüberfahren aufleuchtet\./g, 'Antippen färbt die ganze Fläche.'],
  [/ ?Rechtsklick nimmt eine Farbe vom Modell( auf)?\./g, ''],
  [/ ?Rechtsklick geht auch jederzeit\./g, ''],
  [/, die beim Darüberfahren aufleuchtet,/g, ''],
  [/Die Schicht unter der Maus leuchtet in ihren Druckfarben, der/g, 'Tipp auf eine Schicht, dann leuchtet sie in ihren Druckfarben. Der'],
  [/Fahr mit der Maus (darüber|über das Modell) oder/g, 'Tipp aufs Modell oder'],
  [/ ?Strg\+Klick wählt (mehrere|weitere dazu)\./g, ' Mit „Mehrere“ wählst du weitere dazu.'],
  [/, Strg\+Klick weitere dazu/g, ', mit „Mehrere“ weitere dazu'],
  [/dann Strg\+Klick auf die weiteren/g, 'dann „Mehrere“ und die weiteren antippen'],
  [/(Maus kurz auf einer Ecke ruhen lassen)/g, 'eine Ecke lange drücken'],
  [/unten rechts unter „Spoolpop“/g, 'unter „Öffnen“'],
  [/mit der Farbe von rechts/g, 'mit der gewählten Farbe'],
  [/rechts eine andere wählen/g, 'unter „Farben“ ändern'],
  // Vorführungen
  [/Zum Drehen drückst du die linke Maustaste und hältst sie fest\. Dann ziehst du die Maus zur Seite\./g, 'Zum Drehen ziehst du mit einem Finger zur Seite.'],
  [/Mit der rechten Maustaste schiebst du/g, 'Mit zwei Fingern schiebst du'],
  [/Mit dem Rädchen an der Maus kommst du ganz nah heran\. Dreh es andersherum, und/g, 'Zieh zwei Finger auseinander, dann kommst du ganz nah heran. Schieb sie zusammen, und'],
  [/Halt die linke Maustaste fest und zieh: So drehst du dein Modell\. Mit dem Rädchen kommst/g, 'Zieh mit einem Finger: So drehst du dein Modell. Mit zwei Fingern kommst'],
  [/Halt die linke Maustaste gedrückt und zieh es/g, 'Zieh es mit dem Finger'],
  [/suchst du dir rechts eine Farbe aus/g, 'suchst du dir bei „Farben“ eine Farbe aus'],
  [/Fahr mit der Maus über das Modell, dann leuchtet die Schicht darunter\./g, 'Tipp auf eine Stelle, dann leuchtet die Schicht dort.'],
  // Statt Bambu Studio zu öffnen, entsteht hier eine Datei zum Weitergeben
  [/Jetzt oben rechts „In Bambu Studio öffnen“/g, 'Jetzt oben „Speichern“'],
  [/gibt „Bambu Studio“ das Modell an den Drucker/g, 'macht „Speichern“ daraus die Datei zum Drucken'],
  [/In Bambu Studio öffnen/g, 'Speichern'],
  [/^Bambu Studio$/, 'Speichern'],
  [/Speichere für Bambu Studio …/g, 'Speichere …'],
  // Tasten gibt es nicht
  [/ ?\((Strg|Esc|Enter|Entf|Taste|Umschalt|wie Umschalt|oder mit der Maus)[^()]*\)/g, ''],
  [/( ·)? ?Esc (bricht ab|fängt neu an|legt ihn zurück)\.?/g, ''],
  [/, ?Esc legt ihn zurück/g, ''],
  [/ oder Esc( für einen neuen Schnitt)?/g, ''],
  [/Strg\+Z/g, '„Zurück“'],
  // Maus und Klick
  [/Mit gedrückter Maus/g, 'Mit dem Finger'],
  [/mit gedrückter Maus/g, 'mit dem Finger'],
  [/Mit Ziehen und gedrückter Maus/g, 'Mit Ziehen und dem Finger'],
  [/([Mm])it der Maus/g, '$1it dem Finger'],
  [/unter der Maus/g, 'unter dem Finger'],
  [/Hängt an der Maus/g, 'Hängt am Finger'],
  [/beim Zeichnen nimmt ein Rechtsklick/gi, 'Beim Zeichnen nimmt langes Drücken'],
  [/(beim Zeichnen Strg \+ Rechtsklick)/g, 'beim Zeichnen geht das nicht'],
  [/Rechtsklick/g, 'Lange drücken'],
  [/beim nächsten Klick/gi, 'Beim nächsten Tippen'],
  [/Klick (genau|weiter|eine)\b/g, 'Tipp $1'],
  [/Klick (auf\S*(?: \S+){1,4}?) (schneidet|trennt|zeigt|steckt|wählt|nimmt|setzt|färbt|füllt)\b/g, 'Tippen $1 $2'],
  [/Klick (auf|einfach|einmal|Punkte)/g, 'Tipp $1'],
  [/\bKlick (?=[a-zäöü])/g, 'Antippen '],
  [/([Aa])nklick/g, '$1ntipp'],
  [/([Aa])ngeklickt/g, '$1ngetippt'],
  [/geklickt/g, 'getippt'],
  [/Klick/g, 'Tipp'],
  [/klick/g, 'tipp'],
];

export function umschreiben(text: string): string {
  let t = text;
  for (const [von, nach] of REGELN) t = t.replace(von, nach);
  return t;
}

/** Gesprochen würde der Satz eine Bedienung erklären, die es hier nicht gibt */
export const nurLesen = (text: string) => /Maus|Rädchen|dir rechts/.test(text) && document.body.classList.contains('touch');

const WOERTLICH = 'pre, .textseite, .anbieter, textarea, script, style';

function knoten(n: Node) {
  if (n instanceof Text) {
    if (n.parentElement?.closest(WOERTLICH)) return;
    const neu = umschreiben(n.data);
    if (neu !== n.data) n.data = neu;
  } else if (n instanceof Element && !n.closest(WOERTLICH)) for (const k of n.childNodes) knoten(k);
}

export function worteAnpassen() {
  knoten(document.body);
  new MutationObserver((liste) => {
    for (const m of liste) {
      if (m.type === 'characterData') knoten(m.target);
      else m.addedNodes.forEach(knoten);
    }
  }).observe(document.body, { childList: true, characterData: true, subtree: true });
}
