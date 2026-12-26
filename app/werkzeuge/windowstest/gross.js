// gross.js <Datei im Testordner>: Zeiten und Speicher je Schritt bei großen Modellen
const { o, sep, warte, sag, klick, maus, ruhe, oeffne, meldung, punkt, fehler, fw, frag, bild, speicher, stand } = T;
const datei = o.args[0], name = datei.replace(/\W+/g, '-');
const zeig = async (was, t) => { const ok = await ruhe(900000); sag(`${was}: ${((Date.now() - t) / 1000).toFixed(1)} s${ok ? '' : ' HÄNGT'}; Speicher ${JSON.stringify(await speicher())}; Oberfläche ${Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6)} MB; ${meldung()}${fehler.length ? ' FEHLER ' + fehler.splice(0).join(' | ') : ''}`); await bild(`gross-${name}-${was.replace(/[^A-Za-z]+/g, '-')}`); };
const tue = async (was, los) => { stand(was); const t = Date.now(); try { await los(); } catch (e) { sag('  ', was, 'ging nicht:', String(e.message ?? e)); } await zeig(was, t); };
sag('leer', await speicher());
await tue('Öffnen', async () => { const r = await oeffne(o.ordner + sep + datei); sag('gelesen nach', r.ms, 'ms', String(r.gut)); });
sag(fw().bemalung.map((x) => x.dreiecke).join('+'), 'Dreiecke,', document.getElementById('belegt').textContent);
{ const l = []; let v = performance.now(), an = true; const f = (t) => { l.push(t - v); v = t; if (an) requestAnimationFrame(f); }; requestAnimationFrame(f); const [x, y] = punkt(); await maus.zieh(x, y, 180, 60, 60, 'middle'); an = false; l.splice(0, 2); l.sort((a, b) => a - b); sag(`Drehen: ${l.length} Bilder, Abstand Mitte ${l[l.length >> 1]?.toFixed(0)} ms, 95 % ${l[Math.floor(l.length * 0.95)]?.toFixed(0)} ms, längster ${l.at(-1)?.toFixed(0)} ms`); }
{ // Ein Bild zeichnen und warten, bis die Grafikkarte wirklich fertig ist
  const a = fw().ansicht, gl = a.leinwand.getContext('webgl2'), eins = () => { const t = performance.now(); a.zeichnen(); const cpu = performance.now() - t; gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); return [cpu, performance.now() - t]; };
  const l = Array.from({ length: 12 }, eins).slice(2), m = (k) => l.map((x) => x[k]).sort((x, y) => x - y)[l.length >> 1].toFixed(1); sag(`Ein Bild: ${m(1)} ms, davon Rechnen ${m(0)} ms`); }
{ stand('Modell-Check'); const t = Date.now(), c = () => document.querySelector('.check')?.innerText.replace(/\s+/g, ' ') ?? ''; while (/^Ich |^$/.test(c()) && Date.now() - t < 300000) await warte(500); sag('Modell-Check', ((Date.now() - t) / 1000).toFixed(1), 's:', c().slice(0, 200)); }
await tue('Füllen', async () => { await klick('[data-gruppe="faerben"]'); await klick('#werkzeug-reihe [data-werkzeug="fuellen"]'); await klick('.palette-kreis[title*="Basic Pink"]'); const q = punkt(); await maus.nach(...q); await warte(300); await maus.klick(...q); });
await tue('Malen', async () => { await klick('#werkzeug-reihe [data-werkzeug="pinsel"]'); const q = punkt(); await maus.zieh(...q, 60, 20, 12); });
await tue('Kneten', async () => { await klick('[data-gruppe="formen"]'); await klick('#werkzeug-reihe [data-werkzeug="formen"]'); const q = punkt(); await maus.zieh(...q, 30, 0, 6); });
await tue('Schneiden', async () => { await klick('[data-gruppe="trennen"]'); await klick('#werkzeug-reihe [data-werkzeug="schneiden"]'); const q = punkt(); await maus.nach(...q); await warte(300); await maus.klick(...q); await ruhe(300000); await klick('.entwurf button.p', { max: 60000 }); });
await tue('Zurück', () => klick('#zurueck'));
if (!o.web) {
  const ziel = `${o.ergebnis}${sep}gespeichert${sep}gross-${name}.3mf`;
  await tue('Speichern', () => window.__TAURI_INTERNALS__.invoke('speichern', { ziel, einstellungen: 'datei' }));
  sag('Datei', Math.round((await frag('groesse', ziel)) / 1e6), 'MB');
  await tue('Gespeichertes öffnen', async () => { if (!(await oeffne(ziel)).gut) throw new Error('öffnet nicht'); });
}
sag('Ende');
