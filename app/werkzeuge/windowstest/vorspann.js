// Läuft in Spoolpop vor allem anderen: fängt schreibende Befehle ab und stellt den Testskripten kleine Helfer bereit.
(() => {
  if (window.__abgefangen || window.top !== window) return;
  const o = window.__o, sep = o.trenner;
  window.__abgefangen = [];
  let laufend = 0;
  const echt = window.fetch.bind(window);
  const gut = (w) => new Response(JSON.stringify(w ?? null), { status: 200, headers: { 'content-type': 'application/json', 'Tauri-Response': 'ok' } });
  window.fetch = async (u, ...rest) => {
    const m = /ipc(?:\.localhost|:\/\/localhost)\/(.*)$/.exec(String(u?.url ?? u));
    if (!m) return echt(u, ...rest);
    const b = decodeURIComponent(m[1]);
    if (/^(sicherung_|im_ordner_zeigen|fehlerbericht|plugin:dialog|plugin:opener|plugin:shell|plugin:window\|(destroy|close)|in_bambu_oeffnen|beispiel_ablegen)/.test(b)) {
      window.__abgefangen.push(b);
      if (b === 'beispiel_ablegen') return gut(o.ordner + sep + 'Pilz.stl');
      if (b === 'in_bambu_oeffnen') return gut({ pfad: o.ergebnis + sep + 'bambu.3mf', hinweise: [], programm: 'Bambu Studio' });
      if (b === 'plugin:dialog|open') return gut(null);
      if (b === 'plugin:dialog|save') return gut(window.__speichereDatei ?? null);
      if (b === 'plugin:dialog|message') return gut('Ja');
      if (/plugin:dialog\|(ask|confirm)/.test(b)) return gut(true);
      return gut(null);
    }
    laufend++;
    try { return await echt(u, ...rest); } finally { laufend--; }
  };
  const fehler = (window.__fehler = []);
  for (const art of ['error', 'warn']) { const alt = console[art].bind(console); console[art] = (...a) => { const t = a.map((x) => x?.stack ?? String(x)).join(' '); if (!/GPU stall|swiftshader/i.test(t)) fehler.push(t.slice(0, 600)); alt(...a); }; }
  addEventListener('error', (e) => fehler.push('SEITE ' + (e.error?.stack ?? e.message).slice(0, 600)));
  addEventListener('unhandledrejection', (e) => fehler.push('SEITE ' + String(e.reason?.stack ?? e.reason).slice(0, 600)));

  const warte = (ms) => new Promise((r) => setTimeout(r, ms));
  const offen = new Map(); let nr = 0;
  window.__wirtAntwort = (n, w) => { offen.get(n)?.(w); offen.delete(n); };
  window.__wirtRuf = (art, w) => window.__wirt(JSON.stringify({ art, w }));
  const frag = (art, w) => new Promise((r) => { offen.set(++nr, r); window.__wirt(JSON.stringify({ art, w, nr })); });
  const sag = (...a) => __wirtRuf('sag', a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  const stand = (t) => __wirtRuf('stand', t);
  const sichtbar = (e) => { const q = e.getBoundingClientRect(), s = getComputedStyle(e); return q.width > 0 && q.height > 0 && s.visibility !== 'hidden'; };
  const alle = (sel, text) => [...document.querySelectorAll(sel)].filter((e) => sichtbar(e) && (!text || text.test(e.innerText.trim())));
  const maus = { x: 0, y: 0,
    async nach(x, y, schritte = 1, knopf = 'none', unten = 0) { const x0 = maus.x, y0 = maus.y; for (let i = 1; i <= schritte; i++) await frag('maus', { type: 'mouseMoved', x: x0 + ((x - x0) * i) / schritte, y: y0 + ((y - y0) * i) / schritte, button: knopf, buttons: unten }); maus.x = x; maus.y = y; },
    async klick(x, y, knopf = 'left', mal = 1) { await maus.nach(x, y); const b = knopf === 'left' ? 1 : 2; for (let i = 1; i <= mal; i++) { await frag('maus', { type: 'mousePressed', x, y, button: knopf, buttons: b, clickCount: i }); await frag('maus', { type: 'mouseReleased', x, y, button: knopf, buttons: 0, clickCount: i }); } },
    async zieh(x, y, dx, dy, schritte = 8, knopf = 'left') { const b = knopf === 'left' ? 1 : 4; await maus.nach(x, y); await frag('maus', { type: 'mousePressed', x, y, button: knopf, buttons: b, clickCount: 1 }); await maus.nach(x + dx, y + dy, schritte, knopf, b); await frag('maus', { type: 'mouseReleased', x: x + dx, y: y + dy, button: knopf, buttons: 0, clickCount: 1 }); } };
  const beschaeftigt = () => !document.getElementById('laden').hidden || laufend > 0;
  const ruhe = async (max = 60000) => { const t = Date.now(); let still = 0; await warte(80); while (still < 2) { if (Date.now() - t > max) return false; still = beschaeftigt() ? 0 : still + 1; await warte(60); } return true; };
  /** Echter Mausklick auf einen Knopf; meldet, wenn er fehlt, gesperrt oder verdeckt ist */
  const klick = async (sel, { text, letzter = false, max = 6000 } = {}) => {
    const ende = Date.now() + max; let grund = 'fehlt';
    for (;;) {
      const l = alle(sel, text), e = letzter ? l.at(-1) : l[0];
      if (e) {
        if (e.disabled) grund = 'gesperrt';
        else { e.scrollIntoView({ block: 'nearest' }); await warte(30); const q = e.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2, v = document.elementFromPoint(x, y); if (v && (e === v || e.contains(v))) { await maus.klick(x, y); await ruhe(); return e; } grund = 'verdeckt von ' + (v ? v.tagName + (v.id ? '#' + v.id : '.' + v.className) : 'nichts'); }
      }
      if (Date.now() > ende) throw new Error(`Knopf ${sel}${text ? ' ' + text : ''} ${grund}`);
      await warte(100);
    }
  };
  const TASTEN = { Escape: 27, Enter: 13, Delete: 46, Backspace: 8 };
  const taste = async (t) => { const strg = t.startsWith('Control+'), k = strg ? t.slice(8) : t, vk = TASTEN[k] ?? k.toUpperCase().charCodeAt(0), m = { key: k, code: k.length === 1 && /[a-z]/i.test(k) ? 'Key' + k.toUpperCase() : k, windowsVirtualKeyCode: vk, modifiers: strg ? 2 : 0 }; await frag('taste', { type: 'rawKeyDown', ...m }); if (k.length === 1 && !strg) await frag('taste', { type: 'char', ...m, text: k }); await frag('taste', { type: 'keyUp', ...m }); };
  const fw = () => window.__farbWerkstatt;
  const oeffne = async (datei) => { const t = Date.now(); if (o.web) { document.getElementById('start-beispiel').click(); for (let i = 0; i < 20; i++) { await warte(100); [...document.querySelectorAll('#fenster:not([hidden]) button')].find((b) => /^Ja|Verwerfen/.test(b.innerText.trim()))?.click(); } await ruhe(); return { gut: true, ms: 0 }; } const g = await fw().oeffnen(datei), ms = Date.now() - t; await ruhe(); return { gut: g, ms }; };
  const meldung = () => { const e = document.getElementById('meldung'); return e && !e.hidden ? e.innerText.replace(/\s+/g, ' ').slice(0, 260) : ''; };
  /** Punkt auf dem Modell nahe der Bildmitte */
  const punkt = () => { const a = fw().ansicht, l = a.leinwand.getBoundingClientRect(); for (let r = 0; r < 320; r += 12) for (let w = 0; w < 6.2; w += 0.5) { const x = l.left + l.width / 2 + r * Math.cos(w), y = l.top + l.height / 2 + r * Math.sin(w); if (document.elementFromPoint(x, y) === a.leinwand && a.treffer(x, y)) return [x, y]; } throw new Error('Modell nicht im Bild'); };
  const netz = () => {
    let n = 0, schlecht = '', kahl = 0, viel = 0;
    for (const tb of fw().bemalung ?? []) {
      const { positionen: P, indizes: I, filament: F } = tb.teil; n += F.length;
      for (let i = 0; i < P.length; i++) if (!Number.isFinite(P[i])) { schlecht = 'Punkt keine Zahl'; break; }
      if (I.length !== F.length * 3) schlecht = 'Farben passen nicht';
      if (F.length > 600000) continue;
      const m = P.length / 3, k = new Map();
      for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) { const a = I[t + e], b = I[t + ((e + 1) % 3)]; if (a >= m || b >= m) schlecht = 'Dreieck ins Leere'; const s = a < b ? a * m + b : b * m + a; k.set(s, (k.get(s) ?? 0) + (a < b ? 1 : 1000)); }
      for (const v of k.values()) { if (v === 1 || v === 1000) kahl++; else if (v !== 1001) viel++; }
    }
    return { n, schlecht, offen: kahl, viel };
  };
  Object.assign(window, { T: { o, args: o.args, sep, warte, sag, stand, klick, maus, taste, ruhe, oeffne, meldung, punkt, netz, fehler, alle, fw, frag, bild: (n) => frag('bild', n), speicher: () => frag('speicher'), neustart: (a) => __wirtRuf('neustart', a) } });
})();
