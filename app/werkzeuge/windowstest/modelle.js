// modelle.js <von> <bis>: jedes Testmodell öffnen, ausbessern, färben, schneiden, speichern, wieder öffnen
const { o, sep, warte, sag, klick, maus, ruhe, oeffne, meldung, punkt, netz, fehler, fw, bild, speicher, stand, neustart } = T;
const [von, bis, g0 = 0, s0 = 0] = o.args.map(Number); let gut = g0, anzahl = 0; let schlechte = s0; const zo = [], zs = [];
const haengt = async () => { if (!(await ruhe(120000))) throw new Error('HÄNGT'); };
for (let i = von; i < Math.min(bis, o.modelle.length); i++) {
  // Alle 60 Modelle neu starten, damit die Speicherzahlen vergleichbar bleiben
  if (anzahl++ === 60) { sag(`… bis ${i}, gut ${gut}, Speicher ${JSON.stringify(await speicher())}, öffnen Mitte ${zo.sort((a, b) => a - b)[zo.length >> 1]} ms, längstes ${zo.at(-1)} ms`); neustart([String(i), String(bis), String(gut), String(schlechte)]); return; }
  const f = o.modelle[i], f0 = fehler.length, p = []; let wo = 'öffnen'; stand(f);
  try {
    const r = await oeffne(o.ordner + sep + 'modelle' + sep + f); if (!r.gut) throw new Error('öffnet nicht: ' + meldung()); zo.push(r.ms);
    let n = netz(); if (n.schlecht) p.push(`nach Öffnen: ${n.schlecht}`);
    wo = 'ausbessern'; await klick('[data-gruppe="reparieren"]'); await klick('#einfach button', { text: /^Ausbessern/ }); await haengt(); await warte(150);
    const k = T.alle('button.p', /^Ausbessern/).at(-1); if (k && !k.disabled) { await klick('button.p', { text: /^Ausbessern/, letzter: true }); await haengt(); }
    n = netz(); if (n.schlecht || n.offen || n.viel) p.push(`nach Ausbessern: ${n.schlecht} offen ${n.offen} mehrfach ${n.viel}`);
    wo = 'füllen'; await klick('[data-gruppe="faerben"]'); await klick('#werkzeug-reihe [data-werkzeug="fuellen"]'); await klick('[data-fuellweite="kante"]'); await klick('.palette-kreis[title*="Basic Red"]');
    let q = punkt(); await maus.nach(...q); await warte(80); await maus.klick(...q); await haengt();
    wo = 'schneiden'; await klick('[data-gruppe="trennen"]'); await klick('#werkzeug-reihe [data-werkzeug="schneiden"]'); await klick('[data-schnittweise="gerade"]'); q = punkt(); await maus.nach(...q); await warte(80); await maus.klick(...q); await haengt(); await warte(150);
    const v = fw().verlauf.position; await klick('.entwurf button.p'); await haengt(); if (fw().verlauf.position === v) p.push('Schnitt ging nicht: ' + meldung());
    n = netz(); if (n.schlecht || n.offen || n.viel) p.push(`nach Schneiden: ${n.schlecht} offen ${n.offen} mehrfach ${n.viel}`);
    if (!o.web) {
      wo = 'speichern'; const ziel = `${o.ergebnis}${sep}gespeichert${sep}modell-${o.platz}.3mf`, t = Date.now();
      await window.__TAURI_INTERNALS__.invoke('speichern', { ziel, einstellungen: 'grund' }).catch((e) => { throw new Error(String(e)); }); zs.push(Date.now() - t);
      wo = 'wieder öffnen'; if (!(await oeffne(ziel)).gut) throw new Error('Gespeichertes öffnet nicht: ' + meldung());
      const m = netz(); if (m.n !== n.n || m.offen || m.viel || m.schlecht) p.push(`Gespeichertes anders: ${n.n} → ${m.n}, offen ${m.offen} mehrfach ${m.viel} ${m.schlecht}`);
    }
  } catch (e) { p.push(`${wo}: ${e.message ?? e}`); }
  if (fehler.length > f0) p.push(fehler.slice(f0).join(' | '));
  if (p.length) { schlechte++; sag(`✗ ${f}: ${p.join(' ; ').slice(0, 700)}`); await bild('modell-' + f.replace('.stl', '')); } else gut++;
  if (p.some((x) => /HÄNGT/.test(x))) { neustart([String(i + 1), String(bis), String(gut), String(schlechte)]); return; }
}
const mitte = (l) => l.sort((a, b) => a - b)[l.length >> 1];
sag(`FERTIG gut ${gut}, schlecht ${schlechte}; öffnen Mitte ${mitte(zo)} ms, längstes ${zo.at(-1)} ms; speichern Mitte ${mitte(zs)} ms, längstes ${zs.at(-1)} ms; Speicher ${JSON.stringify(await speicher())}`);
