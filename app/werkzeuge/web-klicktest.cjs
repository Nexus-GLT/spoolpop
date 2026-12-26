// Klick-Test der Browser-Fassung auf nachgestelltem iPad und iPhone, mit echten Berührungen:
//   npm run web:build && npx vite preview --mode web --outDir dist-web --port 4180 &
//   node werkzeuge/web-klicktest.cjs [ipad|ipad-hoch|iphone|iphone-quer|iphone-klein] [Ordner für Bilder]
// Braucht Playwright mit Chromium. Safari selbst ersetzt das nicht.
const { chromium, devices } = require('playwright');
const wer = process.argv[2] ?? 'ipad';
const ordner = process.argv[3] ?? '/tmp';
const GERAET = { ipad: 'iPad (gen 7) landscape', 'ipad-hoch': 'iPad (gen 7)', iphone: 'iPhone 14', 'iphone-quer': 'iPhone 14 landscape', 'iphone-klein': 'iPhone SE' }[wer];

let rot = 0;
const pruefen = (was, ok, dazu = '') => {
  console.log(`${ok ? '✓' : '✗'} ${was}${dazu ? ` (${dazu})` : ''}`);
  if (!ok) rot++;
};
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const { defaultBrowserType: _, ...geraet } = devices[GERAET];
  const c = await b.newContext({ ...geraet, deviceScaleFactor: 1, acceptDownloads: true });
  const p = await c.newPage();
  const fehler = [];
  p.on('console', (m) => (m.type() === 'error' || (m.type() === 'warning' && !m.text().includes('GPU stall'))) && fehler.push(m.text().slice(0, 300)));
  p.on('pageerror', (e) => fehler.push(e.message.slice(0, 300)));
  p.on('response', (r) => r.status() >= 400 && fehler.push(`${r.status()} ${r.url()}`));
  p.setDefaultTimeout(15000);
  const bild = (n) => p.screenshot({ path: `${ordner}/${wer}-${n}.png` });
  const js = (f, a) => p.evaluate(f, a);
  /** Fenster mit seinem Hauptknopf schließen */
  const fensterZu = () =>
    js(() => {
      // Druckerfrage: „Fertig“ geht erst, wenn einer gewählt ist
      if (document.querySelector('#fenster:not([hidden]) #fenster-knoepfe .p')?.disabled) document.querySelector('#fenster .druckerwahl-reihe .start-wahl')?.click();
      const k = [...document.querySelectorAll('#fenster:not([hidden]) button')].filter((b) => !b.closest('.weitergeben'));
      (k.find((b) => b.textContent.includes('Nein, danke')) ?? k.filter((b) => b.classList.contains('p')).at(-1))?.click();
    });
  /** Der Hauptknopf muss ohne Rollen zu sehen und zu treffen sein */
  const knopfSichtbar = () =>
    js(() => {
      const k = document.querySelector('#fenster:not([hidden]) #fenster-knoepfe .p');
      if (!k) return 'kein Fenster offen';
      const r = k.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === k && r.bottom <= innerHeight ? 'ja' : `Knopf bei ${Math.round(r.bottom)} von ${innerHeight}`;
    });
  /** Den Modell-Check wegtippen, wenn er über der Ansicht liegt */
  const checkZu = async () => {
    await warte(300);
    if (await js(() => !!document.querySelector('#check:not([hidden])')?.checkVisibility())) await js(() => document.querySelector('#check .zu').click());
  };
  const cdp = await c.newCDPSession(p);
  const finger = (type, punkte) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: punkte.map((q, id) => ({ x: q[0], y: q[1], id })) });
  const ziehen = async (von, nach, ms = 250) => {
    await finger('touchStart', von);
    for (let i = 1; i <= 8; i++) {
      await warte(ms / 8);
      await finger('touchMove', von.map((v, k) => [v[0] + ((nach[k][0] - v[0]) * i) / 8, v[1] + ((nach[k][1] - v[1]) * i) / 8]));
    }
    await finger('touchEnd', []);
    await warte(150);
  };
  const tippen = async (x, y, ms = 40) => {
    await finger('touchStart', [[x, y]]);
    await warte(ms);
    await finger('touchEnd', []);
    await warte(150);
  };
  const lage = () =>
    js(() => {
      const f = window.__farbWerkstatt;
      const k = f.ansicht.kamera.position;
      const z = f.ansicht.steuerung.target;
      return { stand: f.verlauf.stand, abstand: k.distanceTo(z), kamera: k.toArray(), ziel: z.toArray(), werkzeug: f.maler.e.werkzeug };
    });
  const anders = (x, y) => Math.hypot(...x.map((v, i) => v - y[i])) > 0.5;

  await p.goto(process.env.ADRESSE ?? 'http://localhost:4180/');
  await p.waitForFunction(() => window.__farbWerkstatt);
  await warte(1500);
  await bild('erstes-fenster');
  for (let i = 0; i < 4; i++) {
    const da = await knopfSichtbar();
    if (da !== 'kein Fenster offen') pruefen(`Fenster ${i + 1}: Hauptknopf ist ohne Rollen zu sehen`, da === 'ja', da);
    await fensterZu();
    await warte(500);
  }
  await js(() => document.getElementById('start-beispiel').click());
  await p.waitForFunction(() => window.__farbWerkstatt.modell, null, { timeout: 20000 });
  await warte(1500);
  await fensterZu();
  await js(() => document.querySelector('#meldung .zu')?.click());
  pruefen('Beispiel geöffnet', true);
  await bild('modell');

  // Aufgabe, Farbe und Blatt wie ein Mensch antippen
  const schmal = (await js(() => document.body.dataset.form)) !== 'breit';
  if (!schmal) await checkZu();
  await p.tap('[data-gruppe="faerben"]');
  /** Funktion aussuchen: auf kleinen Schirmen sind danach alle Menüs weg */
  const funktion = async (gruppe, wahl) => {
    if (schmal) {
      if ((await js(() => document.body.dataset.stufe)) === 'arbeit') await p.tap('#arbeit-fertig');
      if ((await js(() => document.body.dataset.blatt)) !== 'zu') await p.tap(`.leiste [data-gruppe="${gruppe}"]`);
    }
    await p.tap(`.leiste [data-gruppe="${gruppe}"]`);
    await p.tap(wahl);
    await warte(400);
  };
  const modellAnteil = () => js(() => (document.getElementById('haupt').offsetWidth * document.getElementById('haupt').offsetHeight) / (innerWidth * innerHeight));
  if (schmal) {
    await funktion('faerben', '#werkzeug-reihe [data-werkzeug="pinsel"]');
    pruefen('Der Modell-Check liegt beim Arbeiten nicht über dem Modell', await js(() => !document.getElementById('check').checkVisibility()));
    const anteil = await modellAnteil();
    pruefen('Funktion gewählt: Menüs weg, das Modell hat den Platz', anteil > 0.55 && (await js(() => !document.querySelector('.leiste').checkVisibility() && !document.querySelector('.optionen').checkVisibility())), `${Math.round(anteil * 100)} % der Seite`);
    await p.tap('#arbeit-farbe');
  }
  const vorherFarbe = await js(() => window.__farbWerkstatt.maler.e.filament);
  await p.tap('#slots .palette-kreis >> nth=9');
  await warte(500);
  pruefen('Farbe antippen wählt sie', (await js(() => window.__farbWerkstatt.maler.e.filament)) !== vorherFarbe && (await js(() => window.__farbWerkstatt.maler.e.werkzeug)) === 'pinsel');
  if (schmal) {
    pruefen('Nach der Farbwahl ist das Modell wieder frei', (await js(() => document.body.dataset.blatt)) === 'zu');
    const vorG = await js(() => document.getElementById('groesse').value);
    await p.tap('#arbeit-groesser');
    pruefen('Plus macht den Pinsel größer', Number(await js(() => document.getElementById('groesse').value)) > Number(vorG));
    await p.tap('#arbeit-kleiner');
  }
  await warte(500);
  const seite = await js(() => ({ breite: innerWidth, inhalt: document.documentElement.scrollWidth, w: document.getElementById('haupt').offsetWidth, h: document.getElementById('haupt').offsetHeight }));
  pruefen('Alles passt in die Breite, Platz fürs Modell', seite.inhalt <= seite.breite && seite.w * seite.h > 0.4 * (await js(() => innerWidth * innerHeight)), `${seite.w} × ${seite.h}`);

  // Stelle auf dem Modell und daneben suchen
  const orte = await js(() => {
    const a = window.__farbWerkstatt.ansicht;
    const r = a.leinwand.getBoundingClientRect();
    const frei = (x, y) => document.elementFromPoint(x, y) === a.leinwand;
    let auf = null;
    let neben = null;
    let best = Infinity;
    for (let x = r.left + 10; x < Math.min(r.right, innerWidth) - 10; x += 12)
      for (let y = r.top + 10; y < Math.min(r.bottom, innerHeight) - 10; y += 12) {
        if (!frei(x, y)) continue;
        const t = a.treffer(x, y);
        const d = Math.hypot(x - r.left - r.width / 2, y - r.top - r.height / 2);
        if (t && d < best) [best, auf] = [d, [x, y]];
        if (!t && !neben && frei(x + 60, y + 20) && !a.treffer(x + 60, y + 20) && !a.treffer(x + 30, y + 10)) neben = [x, y];
      }
    return { auf, neben, r: [r.left, r.top, r.width, r.height] };
  });
  console.log('  Leinwand', orte.r.map(Math.round).join(' '), 'auf', orte.auf, 'neben', orte.neben);
  if (!orte.auf || !orte.neben) {
    pruefen('3D-Ansicht mit dem Finger erreichbar', false);
    await b.close();
    process.exit(1);
  }
  const [x, y] = orte.auf;

  let vor = await lage();
  await ziehen([[x - 15, y]], [[x + 15, y + 5]]);
  let nach = await lage();
  pruefen('Ein Finger malt', nach.stand > vor.stand && !anders(vor.kamera, nach.kamera), `Stand ${vor.stand} → ${nach.stand}`);

  vor = nach;
  await tippen(x, y + 12);
  nach = await lage();
  pruefen('Antippen malt einen Tupfen', nach.stand > vor.stand);
  await bild('gemalt');

  vor = nach;
  await ziehen([orte.neben], [[orte.neben[0] + 60, orte.neben[1] + 20]]);
  nach = await lage();
  pruefen('Ein Finger neben dem Modell dreht', nach.stand === vor.stand && anders(vor.kamera, nach.kamera) && Math.abs(nach.abstand - vor.abstand) < 0.1, `Stand ${vor.stand} → ${nach.stand}, Kamera ${vor.kamera.map(Math.round)} → ${nach.kamera.map(Math.round)}, Abstand ${vor.abstand.toFixed(1)} → ${nach.abstand.toFixed(1)}`);

  vor = nach;
  await ziehen([[x - 20, y], [x + 20, y]], [[x - 40, y], [x + 40, y]]);
  nach = await lage();
  pruefen('Zwei Finger zoomen', nach.stand === vor.stand && Math.abs(vor.abstand / nach.abstand - 2) < 0.1, `Faktor ${(vor.abstand / nach.abstand).toFixed(2)}`);

  vor = nach;
  await ziehen([[x - 20, y], [x + 20, y]], [[x - 50, y + 30], [x - 10, y + 30]]);
  nach = await lage();
  pruefen('Zwei Finger drehen beim Arbeiten', nach.stand === vor.stand && !anders(vor.ziel, nach.ziel) && anders(vor.kamera, nach.kamera) && Math.abs(nach.abstand - vor.abstand) < 0.1);
  await ziehen([[x - 50, y + 30], [x - 10, y + 30]], [[x - 20, y], [x + 20, y]]);

  vor = await lage();
  await finger('touchStart', [[x - 20, y]]);
  await warte(100);
  await finger('touchMove', [[x - 5, y]]);
  await warte(60);
  const mitten = await lage();
  await finger('touchStart', [[x - 5, y], [x - 50, y]]);
  await finger('touchMove', [[x - 10, y], [x - 60, y]]);
  await finger('touchEnd', []);
  await warte(600);
  const zahl = await js(() => window.__farbWerkstatt.verlauf.kannVor);
  pruefen('Zweiter Finger kurz danach nimmt den Strich zurück', zahl === true, `Stand ${vor.stand}/${mitten.stand}`);

  await js(() => document.getElementById('finger-drehen').click());
  vor = await lage();
  await ziehen([[x - 15, y]], [[x + 25, y + 5]]);
  nach = await lage();
  pruefen('Knopf „Drehen“: Finger auf dem Modell dreht', nach.stand === vor.stand && anders(vor.kamera, nach.kamera));
  await js(() => document.getElementById('finger-drehen').click());

  // Umranden: Punkte antippen, langes Drücken nimmt den letzten zurück
  await funktion('faerben', '#werkzeug-reihe [data-werkzeug="bereich"]');
  const punkte = () => js(() => window.__farbWerkstatt.maler.bereich.entwurf);
  for (const [dx, dy] of [[-14, -6], [14, -6], [14, 10]]) await tippen(x + dx, y + dy);
  const drei = await punkte();
  await tippen(x, y + 4, 650);
  pruefen('Umranden: drei Punkte, langes Drücken nimmt einen zurück', drei > 0 && (await punkte()) > 0 && (await punkte()) < drei, `${drei} → ${await punkte()}`);
  if (schmal) {
    await tippen(x + 4, y + 14);
    await bild('umranden');
    await p.tap('#arbeit-weiter');
    await warte(700);
    await bild('umrandet');
    pruefen('„Schließen“ steht in der Leiste, dann klappt die Auswahl auf', (await js(() => document.body.dataset.blatt)) === 'werkzeug' && (await js(() => document.getElementById('bereich-faerben').checkVisibility())));
    await p.tap('#arbeit-fertig');
    await warte(300);
    vor = await lage();
    await ziehen([[x - 15, y]], [[x + 15, y + 5]]);
    nach = await lage();
    pruefen('Nach „Fertig“ dreht der Finger nur und ändert nichts', nach.stand === vor.stand && anders(vor.kamera, nach.kamera));
    await bild('fertig');
  } else await js(() => document.getElementById('bereich-abbrechen').click());

  // Kaputte Stelle anmalen und einen Vorschlag übernehmen
  await funktion('reparieren', '[data-wahl="anmalen"]');
  vor = await lage();
  await tippen(x, y + 6);
  await ziehen([[x - 15, y]], [[x + 15, y + 5]]);
  nach = await lage();
  pruefen('Kaputte Stelle anmalen', nach.stand > vor.stand && !anders(vor.kamera, nach.kamera));
  await p.tap(schmal ? '#arbeit-weiter' : '#einfach [data-tat="vorschlaege"]');
  await p.waitForSelector('#einfach .vorschlag', { timeout: 20000 });
  await warte(600);
  await bild('vorschlaege');
  await p.tap(schmal ? '#arbeit-weiter' : '#einfach [data-tat="uebernehmen"]');
  await warte(1500);
  pruefen('Vorschlag übernommen', (await js(() => !document.querySelector('#einfach .vorschlag'))) && (await lage()).stand > nach.stand);
  await bild('repariert');

  // „Speichern“: Datei kommt als Download oder zum Teilen
  await js(() => document.getElementById('bambu').click());
  for (let i = 0; i < 40 && !(await js(() => !!document.querySelector('.weitergeben'))); i++) {
    await warte(500);
    // Die Prüf-Ampel meldet die Fehler des Übungs-Pilzes: trotzdem weiter
    if (!(await js(() => { const k = [...document.querySelectorAll('#fenster:not([hidden]) button')].find((q) => q.textContent.includes('Trotzdem')); k?.click(); return !!k; }))) await fensterZu();
  }
  await bild('gespeichert');
  const [datei] = await Promise.all([
    p.waitForEvent('download'),
    js(() => [...document.querySelectorAll('.weitergeben button')].find((k) => k.textContent.includes('sichern')).click()),
  ]);
  const pfad = `${ordner}/${wer}-${datei.suggestedFilename()}`;
  await datei.saveAs(pfad);
  const bytes = require('node:fs').readFileSync(pfad);
  pruefen('Speichern gibt eine 3MF-Datei', bytes.subarray(0, 2).toString() === 'PK' && pfad.endsWith('.3mf'), `${datei.suggestedFilename()}, ${bytes.length} Bytes`);

  // Ein Finger ruht auf einem Knopf, ein zweiter dreht (neben dem Modell): Hebt der erste zuerst ab, darf nichts stolpern
  await js(() => document.querySelector('.weitergeben button:not(.p)')?.click());
  await js(() => document.querySelector('#meldung .zu')?.click());
  await checkZu();
  if (schmal && (await js(() => document.body.dataset.stufe)) === 'arbeit') await p.tap('#arbeit-fertig');
  const knopf = await p.locator('.leiste [data-gruppe="faerben"]').boundingBox();
  const fehlerVorher = fehler.length;
  const [rx, ry] = await js(() => {
    const r = document.querySelector('#haupt canvas').getBoundingClientRect();
    return [r.x + 25, r.y + r.height * 0.6];
  });
  const ruht = [knopf.x + knopf.width / 2, knopf.y + knopf.height / 2];
  const kameraVorher = (await lage()).kamera;
  await finger('touchStart', [ruht, [rx, ry]]);
  for (let i = 1; i <= 6; i++) {
    await warte(40);
    await finger('touchMove', [ruht, [rx + i * 12, ry]]);
  }
  await finger('touchEnd', []);
  await warte(300);
  pruefen('Ein ruhender Finger auf einem Knopf stört das Drehen nicht', fehler.length === fehlerVorher && anders((await lage()).kamera, kameraVorher), fehler.slice(fehlerVorher).join(' | '));

  // Wieder öffnen aus „Zuletzt geöffnet“, nach neuem Laden der Seite
  await p.reload();
  await p.waitForFunction(() => window.__farbWerkstatt);
  await warte(1000);
  await fensterZu();
  const name = await js(() => document.querySelector('[data-zuletzt]')?.dataset.zuletzt);
  await js((n) => window.__farbWerkstatt.oeffnen(n), name);
  await p.waitForFunction(() => window.__farbWerkstatt.modell, null, { timeout: 20000 });
  await warte(800);
  const plaetze = await js(() => {
    const m = window.__farbWerkstatt.ansicht;
    return { name: document.title, farben: document.querySelectorAll('#slots .im-modell').length, kamera: !!m.kamera };
  });
  pruefen('Gespeicherte Datei wieder geöffnet, zweite Farbe ist da', plaetze.farben >= 2, `${plaetze.name}, ${plaetze.farben} Farben`);
  await bild('wieder');

  // Auto-Sicherung beim Verlassen
  await checkZu();
  await funktion('faerben', '#werkzeug-reihe [data-werkzeug="pinsel"]');
  await ziehen([[x - 15, y]], [[x + 15, y + 5]]);
  await js(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await warte(3000);
  await p.reload();
  await warte(3500);
  pruefen('Nach dem Verlassen wird die Sicherung angeboten', await js(() => document.body.innerText.includes('Sicherung gefunden')));

  // Ist die Seite beim Öffnen eines riesigen Modells gestorben, steht beim nächsten Start der Grund da
  const druecken = (text) => js((t) => [...document.querySelectorAll('#fenster button, .fenster-huelle button')].find((k) => k.checkVisibility() && k.textContent.trim() === t)?.click(), text);
  await p.addInitScript(() => sessionStorage.getItem('riese') || (sessionStorage.setItem('riese', '1'), localStorage.setItem('fw-oeffnet', 'Riese <b>.3mf')));
  await p.reload();
  await warte(3000);
  pruefen('Nach einem Abbruch beim Öffnen steht der Grund da', await js(() => document.body.innerText.includes('Beim Öffnen von Riese <b>.3mf')));
  await bild('abbruch');
  await druecken('Verstanden');
  await warte(500);
  pruefen('Danach kommt die Sicherung dran', await js(() => document.body.innerText.includes('Sicherung gefunden')));
  await druecken('Verwerfen');
  await warte(500);

  // Verzeichnis eines ZIPs, das 240 MB Modell ankündigt
  const kopf = Buffer.alloc(46 + 9 + 22);
  kopf.writeUInt32LE(0x02014b50, 0);
  kopf.writeUInt32LE(240e6, 24);
  kopf.writeUInt16LE(9, 28);
  kopf.write('3D/a.model'.slice(1), 46);
  kopf.writeUInt32LE(0x06054b50, 55);
  kopf.writeUInt32LE(55, 55 + 12);
  const [wahl] = await Promise.all([p.waitForEvent('filechooser'), js(() => document.querySelector('#start-modell').click())]);
  await wahl.setFiles({ name: 'gross.3mf', mimeType: 'model/3mf', buffer: kopf });
  await warte(600);
  pruefen('Vor einem riesigen Modell wird gefragt', await js(() => document.body.innerText.includes('etwa 3,2 Millionen Dreiecke')));
  await bild('riesig');
  await druecken('Abbrechen');
  await warte(400);
  pruefen('Abbrechen lässt alles, wie es war', await js(() => !document.querySelector('.fenster-huelle:not([hidden])') && document.querySelector('#meldung').hidden && document.querySelector('#laden').hidden));

  await js(() => navigator.serviceWorker.ready);
  await c.setOffline(true);
  await p.reload();
  pruefen('Startet ohne Internet', await p.waitForFunction(() => window.__farbWerkstatt).then(() => true, () => false));

  pruefen('Konsole ohne Fehler', fehler.length === 0, fehler.slice(0, 5).join(' | '));
  await b.close();
  process.exit(rot ? 1 : 0);
})().catch((e) => {
  console.log('✗ Abbruch:', e.message.slice(0, 600));
  process.exit(1);
});
