// Nachgemachter Claude-Server für den Prüfstand: feste Antworten je Auftrag, keine echten Kosten.
import http from 'node:http';
import fs from 'node:fs';
const LOG = (process.env.PRUEF_ORDNER ?? '/tmp/pruef') + '/anfragen.jsonl';
fs.writeFileSync(LOG, '');
let n = 0;
const tool = (name, input) => ({ type: 'tool_use', id: `toolu_${++n}`, name, input });
const text = (t) => ({ type: 'text', text: t });
const SKRIPTE = {
  foto: [
    [text('Ich schaue mir zuerst die Platte an.'), tool('platte_beschreiben', {})],
    [tool('pruefen', {})],
    [tool('reparieren', {})],
    [tool('farbgruppen_zeigen', { anzahl: 5 })],
    [tool('farben_vorschlagen', { vorschlaege: [
      { titel: 'Wie im Foto', zuordnung: [{ gruppe: 1, farbe: '#d8261c', wofuer: 'Hut' }, { gruppe: 2, farbe: '#f5f1e6', wofuer: 'Stiel' }, { gruppe: 3, farbe: '#ffffff', wofuer: 'Punkte' }] },
      { titel: 'Kräftiger', zuordnung: [{ gruppe: 1, farbe: '#b0000f', wofuer: 'Hut' }, { gruppe: 2, farbe: '#e8dcc0', wofuer: 'Stiel' }, { gruppe: 3, farbe: '#ffffff', wofuer: 'Punkte' }] },
    ] })],
    [text('Ich habe dir zwei Vorschläge gemacht. Klick den an, der dir gefällt.')],
  ],
  waehlen: [
    [tool('farben_anwenden', { vorschlag: 1 })],
    [tool('bild_machen', { richtung: 'iso' })],
    [text('Fertig: Der Pilz ist jetzt rot mit weißem Stiel. Mit „Zurück“ geht es wieder weg.')],
  ],
  bemalt: [
    [tool('farbgruppen_zeigen', {})],
    [tool('farben_vorschlagen', { vorschlaege: [
      { titel: 'Wie im Foto', zuordnung: [{ gruppe: 1, farbe: '#d8261c', wofuer: 'Würfel' }, { gruppe: 2, farbe: '#f5f1e6', wofuer: 'Zylinder' }] },
      { titel: 'Dunkel', zuordnung: [{ gruppe: 1, farbe: '#202020', wofuer: 'Würfel' }] },
    ] })],
    [text('Zwei Vorschläge: Klick einen an.')],
  ],
  pilz: [
    [tool('koerper_bauen', { name: 'Fliegenpilz', verschmelzen: true, koerper: [
      { art: 'zylinder', x: 128, y: 128, z: 0, durchmesser: 16, hoehe: 30, platz: 2 },
      { art: 'kugel', x: 128, y: 128, z: 24, durchmesser: 50, hoehe_faktor: 0.5, platz: 1 },
      { art: 'kugel', x: 118, y: 128, z: 42, durchmesser: 7, platz: 3 },
      { art: 'kugel', x: 138, y: 122, z: 40, durchmesser: 6, platz: 3 },
    ] })],
    [tool('bild_machen', { richtung: 'iso' })],
    [text('Dein Fliegenpilz steht auf der Platte, 6 cm hoch.')],
  ],
};
function letzterSatz(msgs) {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.role !== 'user') continue;
    const c = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content;
    if (c.some((b) => b.type === 'tool_result')) continue;
    return { i, text: c.filter((b) => b.type === 'text').map((b) => b.text).join(' '), bilder: c.filter((b) => b.type === 'image').length };
  }
  return { i: 0, text: '', bilder: 0 };
}
http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const a = JSON.parse(body || '{}');
    const msgs = a.messages ?? [];
    const s = letzterSatz(msgs);
    const schritt = msgs.slice(s.i + 1).filter((m) => m.role === 'assistant').length;
    const art = /Vorschlag/.test(s.text) ? 'waehlen' : /Fliegenpilz/i.test(s.text) ? 'pilz' : /bemalt/i.test(s.text) ? 'bemalt' : /Foto|druckfertig/i.test(s.text) ? 'foto' : 'ok';
    const bilderGesamt = JSON.stringify(msgs).split('"type":"image"').length - 1;
    const letzte = msgs[msgs.length - 1];
    const fehler = Array.isArray(letzte?.content) ? letzte.content.filter((b) => b.type === 'tool_result' && b.is_error).map((b) => JSON.stringify(b.content).slice(0, 200)) : [];
    const ergebnisse = Array.isArray(letzte?.content) ? letzte.content.filter((b) => b.type === 'tool_result').map((b) => JSON.stringify(b.content).replace(/"data":"[^"]{40,}"/g, '"data":"…"').slice(0, 300)) : [];
    fs.appendFileSync(LOG, JSON.stringify({ pfad: req.url, key: (req.headers['x-api-key'] ?? req.headers['authorization'] ?? '').slice(0, 10), modell: a.model, max_tokens: a.max_tokens, werkzeuge: a.tools?.length ?? 0, art, schritt, bytes: body.length, bilderGesamt, fehler, ergebnisse }) + '\n');
    const plan = SKRIPTE[art];
    const inhalt = plan ? plan[Math.min(schritt, plan.length - 1)] : [text('OK')];
    const stop = inhalt.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn';
    res.writeHead(200, { 'content-type': 'application/json', 'request-id': 'req_test' });
    res.end(JSON.stringify({ id: `msg_${n++}`, type: 'message', role: 'assistant', model: a.model, content: inhalt, stop_reason: stop, stop_sequence: null,
      usage: { input_tokens: Math.round(body.length / 4), output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } }));
  });
}).listen(8787, '127.0.0.1', () => console.log('Mock auf 8787'));
