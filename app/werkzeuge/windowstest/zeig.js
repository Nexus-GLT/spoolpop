// zeig.js <i> <n>: jede n-te Vorführung einmal über ihren (i)-Knopf
const { o, warte, sag, klick, taste, ruhe, fehler, fw, alle, stand } = T;
const [i0, n] = o.args.map(Number), paare = [], mehr = () => alle('#werkzeug-mehr')[0];
await klick('#start-beispiel'); while (!fw().modell) await warte(100); await ruhe(); await warte(2500);
for (const g of ['reparieren', 'faerben', 'formen', 'trennen', 'drucken']) {
  await klick(`[data-gruppe="${g}"]`); await warte(200); if (mehr()?.getAttribute('aria-expanded') === 'false') await klick('#werkzeug-mehr');
  for (const z of alle('[data-zeig]')) if (z.dataset.zeig !== 'ansicht') paare.push([g, z.dataset.zeig]);
  if (mehr()) await klick('#werkzeug-mehr');
}
if (i0 === 0) sag(paare.length, 'Vorführungen');
for (const [g, z] of paare.filter((_, i) => i % n === i0)) {
  stand(z); try {
    await klick(`[data-gruppe="${g}"]`); await warte(200); if (!alle(`[data-zeig="${z}"]`).length) await klick('#werkzeug-mehr');
    const f0 = fehler.length, t = Date.now(), v0 = fw().verlauf.position; await klick(`[data-zeig="${z}"]`); await warte(1500); let max = 0;
    while (document.body.classList.contains('zeigt') && Date.now() - t < 120000) { max = Math.max(max, fw().verlauf.position - v0); await warte(150); }
    const e = fehler.slice(f0).join(' | ') || (Date.now() - t >= 120000 ? 'hört nicht auf' : fw().verlauf.position !== v0 ? 'Änderung blieb' : '');
    sag(e ? '✗' : '✓', g, z, `${((Date.now() - t) / 1000).toFixed(0)} s, Schritte ${max}`, e); await taste('Escape'); await warte(300);
  } catch (e) { sag('✗', g, z, e.message); }
}
