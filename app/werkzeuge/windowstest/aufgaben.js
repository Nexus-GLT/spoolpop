// Jede Aufgabe einmal am Beispiel-Pilz, mit Zeiten und Bildern
const { o, sep, warte, sag, klick, maus, taste, ruhe, oeffne, meldung, punkt, netz, fehler, alle, fw, frag, bild, speicher, stand } = T;
const gl = document.createElement('canvas').getContext('webgl2'), ei = gl?.getExtension('WEBGL_debug_renderer_info');
sag('Startzeit', o.start, 'ms;', navigator.userAgent.match(/Edg\/[\d.]+/)?.[0] ?? '', `${innerWidth}x${innerHeight} x${devicePixelRatio}, ${navigator.hardwareConcurrency} Kerne,`, ei ? gl.getParameter(ei.UNMASKED_RENDERER_WEBGL) : 'kein WebGL');
let gut = 0, schlecht = 0;
const pos = () => fw().verlauf.position;
const auf = async (dx = 0, dy = 0) => { const [x, y] = punkt(); await maus.nach(x + dx, y + dy); await warte(200); await maus.klick(x + dx, y + dy); await ruhe(); await warte(300); };
const gruppe = async (g, w) => { await klick(`[data-gruppe="${g}"]`); if (w) { if (!alle(`#werkzeug-reihe [data-werkzeug="${w}"]`).length) await klick('#werkzeug-mehr'); await klick(`#werkzeug-reihe [data-werkzeug="${w}"]`); } };
const farbe = async (n) => { await klick(`.palette-kreis[title*="${n}"]`); await warte(300); };
const schritt = async (name, los, aendert = true) => {
  stand(name); const t = Date.now(), f0 = fehler.length, v0 = pos() + fw().modell?.kopf.name; let e = '';
  try { await los(); } catch (x) { e = x.message; }
  const n = netz(), m = meldung(); if (n.schlecht) e ||= n.schlecht; if (fehler.length > f0) e ||= fehler.slice(f0).join(' | '); if (aendert && v0 === pos() + fw().modell?.kopf.name) e ||= 'hat nichts geändert';
  e ? schlecht++ : gut++;
  sag(`${e ? '✗' : '✓'} ${name}: ${Date.now() - t} ms, ${n.n} Dreiecke, offen ${n.offen}, mehrfach ${n.viel}${m ? ' · ' + m : ''}${e ? ' · FEHLER ' + e : ''}`);
  await bild(`aufgabe-${String(gut + schlecht).padStart(2, '0')}-${name.replace(/[^A-Za-z]+/g, '-')}`);
};
await bild('aufgabe-00-start');
await schritt('Beispiel öffnen', async () => { await klick('#start-beispiel'); while (!fw().modell) await warte(100); await ruhe(); await warte(2500); });
await schritt('Alles ausbessern', async () => { await klick('.check.schmal button.p'); await klick('button.p', { text: /^Ausbessern/, letzter: true }); await warte(1500); });
await schritt('Hut füllen bis Kante', async () => { await gruppe('faerben', 'fuellen'); await farbe('Basic Red'); await auf(); });
await schritt('Malen', async () => { await gruppe('faerben', 'pinsel'); await farbe('Basic Blue'); const [x, y] = punkt(); await maus.zieh(x - 40, y, 80, 20); await ruhe(); });
await schritt('Ring', async () => { await gruppe('faerben', 'ring'); await farbe('Jade White'); await auf(); });
await schritt('Kneten', async () => { await gruppe('formen', 'formen'); const [x, y] = punkt(); await maus.zieh(x + 60, y - 20, 50, 10); await ruhe(); });
await schritt('Nach Farbe teilen', async () => { await gruppe('trennen', 'teilen'); await auf(); await warte(800); });
await schritt('Zurück', async () => { await klick('#zurueck'); });
await schritt('Körper dazu', async () => { await gruppe('formen', 'koerper'); await auf(30, 20); if (alle('#koerper-hinzufuegen').length) { await klick('#koerper-hinzufuegen'); await warte(800); } });
await schritt('Waagerecht schneiden', async () => { await gruppe('trennen', 'schneiden'); await auf(); await klick('.entwurf button.p'); await warte(800); });
await schritt('Ganzes Teil füllen', async () => { await gruppe('faerben', 'fuellen'); await klick('[data-fuellweite="teil"]'); await farbe('Basic Orange'); await auf(); });
await schritt('Farbwechsel sparen', async () => { await gruppe('drucken', 'optimieren'); await warte(500); }, false);
if (!o.web) {
  const ziel = o.ergebnis + sep + 'gespeichert' + sep + 'pilz-test.3mf'; window.__speichereDatei = ziel;
  await schritt('Drucker wählen und speichern', async () => { await taste('Escape'); await klick('#speichern'); await warte(600); if (alle('[data-drucker="h2c"]').length) { await klick('[data-drucker="h2c"]'); await warte(300); await bild('speichern-drucker'); await klick('#fenster-knoepfe .p'); } for (let i = 0; i < 4 && !document.getElementById('fenster').hidden; i++) { await bild('speichern-fenster' + i); await klick('#fenster-knoepfe .p'); await warte(800); } await warte(1500); const g = await frag('groesse', ziel); if (!g) throw new Error('Datei fehlt'); sag('   gespeichert:', g, 'Bytes'); }, false);
  await schritt('Gespeichertes wieder öffnen', async () => { const r = await oeffne(ziel); if (!r.gut) throw new Error('öffnet nicht'); }, false);
  await schritt('In Bambu Studio (abgefangen)', async () => { await klick('#bambu'); for (let i = 0; i < 20 && !window.__abgefangen.includes('in_bambu_oeffnen'); i++) { await warte(300); if (!document.getElementById('fenster').hidden) { await bild('bambu-fenster' + i); await klick(alle('[data-fenster="drucken"]').length ? '[data-fenster="drucken"]' : '#fenster-knoepfe .p'); } } await ruhe(); if (!window.__abgefangen.includes('in_bambu_oeffnen')) throw new Error('kam nicht an'); }, false);
}
sag('Speicher MB', await speicher(), '| gut', gut, '| schlecht', schlecht, '| Fehler', fehler);
