// affe.js <von> <bis> <schritt> <schritte>: zufälliges Klicken mit festen Saaten, danach alles zurück
const { o, sep, warte, sag, maus, taste, ruhe, oeffne, fehler, fw, frag, bild, stand, neustart, netz } = T;
const [saat, bis, weite, schritte] = o.args.map(Number);
let a = (saat * 2654435761) >>> 0; const z = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const wahl = (l) => l[Math.floor(z() * l.length)], log = [];
const melde = async (art, text) => { sag(`${saat} ${art} ${String(text).replace(/\s+/g, ' ').slice(0, 600)} <<< ${log.slice(-7).join(' > ')}`); await bild(`affe-${saat}-${log.length}`); };
const lage = () => { let h = 0, n = 0; for (const tb of fw().bemalung ?? []) { const { positionen: P, indizes: I, filament: F } = tb.teil; n += F.length; for (const x of P) h = (h * 31 + Math.round(x * 1000)) | 0; for (const x of I) h = (h * 31 + x) | 0; for (const x of F) h = (h * 31 + x) | 0; } return { h, n }; };
await frag('fenster', saat % 3 === 0 ? [1024, 700] : [1280, 800]); await warte(300); stand(`Saat ${saat}`);
const modell = saat % 3 ? o.modelle[(saat * 37) % o.modelle.length] : '';
if (modell && !o.web) { if (!(await oeffne(o.ordner + sep + 'modelle' + sep + modell)).gut) await melde('NICHT GEÖFFNET', modell); } else { document.getElementById('start-beispiel').click(); while (!fw().modell) await warte(100); }
await warte(1000); await ruhe(); const anfang = lage(); let gesehen = fehler.length, ok = true;
for (let i = 0; i < schritte && ok; i++) {
  const r = z();
  try {
    if (r < 0.5) {
      const k0 = [...document.querySelectorAll('button, input, summary, select')].map((k) => { const q = k.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2, v = q.width && document.elementFromPoint(x, y); if (!v || !(k === v || k.contains(v)) || k.disabled || k.type === 'file') return null; const t = (k.dataset.werkzeug ?? k.dataset.aktion ?? k.dataset.gruppe ?? '') + '|' + (k.innerText || k.title || k.id || k.className || k.type).replace(/\s+/g, ' ').slice(0, 34); return /Modell öffnen|Scan einlesen|^\|?Öffnen …|Beispiel|Rundgang|Fehler melden|Web|github/i.test(t) ? null : { x, y, t, art: k.tagName + (k.type ?? ''), bunt: k.classList.contains('palette-kreis') }; }).filter(Boolean);
      const ohne = k0.filter((k) => !k.bunt), k = wahl(z() < 0.85 && ohne.length ? ohne : k0); if (!k) continue; log.push(k.t);
      await maus.klick(k.x + (k.art === 'INPUTrange' ? (z() - 0.5) * 60 : 0), k.y);
      if (k.art === 'INPUTtext' || k.art === 'INPUTnumber') { await frag('text', wahl(['5', '0', '-3', '99999', 'Hallo', '0,5', '1e9'])); await taste('Enter'); }
    } else if (r < 0.9) {
      const an = fw().ansicht, l = an.leinwand.getBoundingClientRect(); let q = null; for (let j = 0; j < 40; j++) { const x = l.left + l.width * (0.15 + 0.7 * z()), y = l.top + l.height * (0.1 + 0.8 * z()); if (document.elementFromPoint(x, y) === an.leinwand) { q = [x, y]; if (an.treffer(x, y)) break; } } if (!q) continue;
      if (z() < 0.55) { log.push(`klick ${q.map(Math.round)}`); await maus.klick(...q, z() < 0.08 ? 'right' : 'left', z() < 0.1 ? 2 : 1); } else { log.push(`ziehen ${q.map(Math.round)}`); await maus.zieh(...q, (z() - 0.4) * 150, (z() - 0.5) * 150, 5); }
    } else { const t = wahl(['Escape', 'Enter', 'Control+z', 'Control+z', 'Control+y', 'Delete', 'b', 'g', 'a', 'm', 'k', 'n', 'o', 's', 't', 'Backspace', '1']); log.push('Taste ' + t); await taste(t); }
  } catch (e) { await melde('SCHRITT', e.message); break; }
  if (!(await ruhe(60000))) { await melde('HÄNGT', 'über 60 s'); ok = false; }
  let n = netz(); for (let q = 0; q < 12 && n.schlecht; q++) { await warte(500); n = netz(); } if (n.schlecht) { await melde('FALSCH', n.schlecht); break; }
  if (fehler.length > gesehen) { await melde('FEHLER', fehler.slice(gesehen).join(' || ')); gesehen = fehler.length; }
}
let n = 0;
if (ok) {
  if (!document.getElementById('fenster').hidden) [...document.querySelectorAll('#fenster button')].at(-1)?.click();
  await warte(400); await ruhe(); for (let i = 0; i < 3; i++) await taste('Escape');
  while (fw().verlauf.kannZurueck && n < 400) { n++; document.getElementById('zurueck').click(); if (!(await ruhe())) break; }
  const e = lage(); if (n < 30 && (e.h !== anfang.h || e.n !== anfang.n)) await melde('ZURÜCK', `nach ${n}× nicht der Anfang: ${anfang.n} → ${e.n} Dreiecke, noch möglich ${fw().verlauf.kannZurueck}`);
}
sag(`${saat} fertig ${log.length} Schritte, ${n}× zurück ${modell}`);
if (saat + weite <= bis) neustart([saat + weite, bis, weite, schritte].map(String));
