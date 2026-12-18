// Datenschutz und Anbieterangabe (0.9.15, Text von [SV]): im Programm genau wie die Datei, ohne Netz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { textseiteHtml, textseiteText } from '../src/textseite.ts';

const lesen = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('Datenschutz: die Programmkopie ist die Datei im Quellordner, Wort für Wort', () => {
  assert.equal(lesen('public/DATENSCHUTZ.md'), lesen('../DATENSCHUTZ.md'));
  for (const d of ['../PRIVACY.md', '../THIRD-PARTY-NOTICES.md']) assert.ok(lesen(d).length > 1000, d);
});

test('Datenschutz: der angezeigte Text hat jedes Wort der Datei, Links sind nur Text', () => {
  const md = lesen('public/DATENSCHUTZ.md');
  const html = textseiteHtml(md);
  assert.ok(!/<a\b/.test(html), 'kein klickbarer Link');
  assert.ok(!/href=/.test(html));
  // Wörter der Datei ohne Markdown-Zeichen und ohne Link-Adressen
  const woerter = (t: string) =>
    t
      .replace(/\]\([^)]*\)/g, '')
      .replace(/<(https?:[^>]+)>/g, '$1')
      .replace(/[`*]/g, '')
      .replace(/[#|[\]-]+/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
  const gezeigt = woerter(textseiteText(md));
  assert.deepEqual(gezeigt, woerter(md));
  assert.ok(html.includes('<table>') && html.includes('<h3>1. Wer ist verantwortlich?</h3>'));
  assert.ok(html.includes('Stand: 18.12.2026'));
});

test('Über-Fenster: Anbieterangabe von [SV] und Datenschutz aus dem Programmordner', () => {
  const main = lesen('src/main.ts');
  for (const satz of [
    'Ein privates Hobbyprojekt von Christian Thonen · c@ht66.de',
    'Kostenlos, ohne Gewähr. Spoolpop läuft komplett auf deinem Rechner und verschickt keine Daten.',
    'Spoolpop steht in keiner Verbindung zu Bambu Lab. Bambu Lab, AMS, Bambu Studio und MakerWorld sind Marken ihrer Inhaber.',
  ])
    assert.ok(main.includes(satz), satz);
  assert.ok(main.includes("const DATENSCHUTZ = '/DATENSCHUTZ.md'"));
});
