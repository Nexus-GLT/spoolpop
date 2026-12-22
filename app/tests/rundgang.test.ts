// Rundgang (0.9.12): Drehbuch und Sätze gehören zusammen, und die Knöpfe darin gibt es wirklich
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const lesen = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('Rundgang: jeder Satz kommt genau einmal und der Reihe nach dran', () => {
  const texte = JSON.parse(lesen('src/vorfuehrung-texte.json')) as Record<string, string[]>;
  const buch = lesen('src/vorfuehrung.ts').split('\n  rundgang: {')[1];
  const nummern = [...buch.matchAll(/b\.sag\((\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(nummern, texte.rundgang.map((_, i) => i));
});

test('Rundgang: die gezeigten Knöpfe stehen in der Oberfläche', () => {
  const html = lesen('index.html');
  for (const id of ['check-knopf', 'bambu', 'start-rundgang', 'zurueck-oben', 'zurueck']) assert.ok(html.includes(`id="${id}"`), id);
  // Seit 0.9.17 eine Oberfläche: sechs Aufgaben in der Leiste
  for (const g of ['oeffnen', 'reparieren', 'faerben', 'formen', 'trennen', 'drucken']) assert.ok(html.includes(`data-gruppe="${g}"`), `gruppe ${g}`);
  const buch = lesen('src/vorfuehrung.ts');
  assert.ok(buch.includes("['formen', 'trennen', 'drucken']"));
  const main = lesen('src/main.ts');
  for (const id of ['anmalen', 'malen']) assert.ok(main.includes(`id: '${id}'`), id);
});

test('Zeig’s mir: jedes Werkzeug mit Knopf hat eine Vorführung, jeder Satz eine Tondatei', () => {
  const texte = JSON.parse(lesen('src/vorfuehrung-texte.json')) as Record<string, string[]>;
  const buch = lesen('src/vorfuehrung.ts');
  for (const [, w] of lesen('index.html').matchAll(/data-werkzeug="([a-z]+)"/g)) {
    assert.ok(texte[w], `Texte für ${w}`);
    assert.ok(buch.includes(`\n  ${w}: {`), `Drehbuch für ${w}`);
  }
  for (const [name, saetze] of Object.entries(texte))
    saetze.forEach((_, i) => assert.ok(existsSync(new URL(`../public/zeigen/${name}-${i}.mp3`, import.meta.url)), `${name}-${i}.mp3`));
});
