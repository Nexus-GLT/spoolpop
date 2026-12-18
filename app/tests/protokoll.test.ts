// Tests für den Fehlerbericht: Schritte, Meldungen und was nicht hinein darf
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alsText, berichtName, berichtText, ohneOrdner, Protokoll } from '../src/protokoll.ts';

const uhr = () => new Date(2026, 11, 15, 16, 5, 9);

test('Ordner fallen weg, der Dateiname bleibt', () => {
  assert.equal(ohneOrdner('C:\\Users\\Mia Muster\\Documents\\Pilz.stl geladen'), '…\\Pilz.stl geladen');
  assert.equal(ohneOrdner('D:/Modelle/Haus/Dach 2.3mf'), '…\\Dach 2.3mf');
  assert.equal(ohneOrdner('/home/mia/modelle/Pilz.stl'), '…/Pilz.stl');
  assert.equal(ohneOrdner('at https://tauri.localhost/assets/index.js:3:14'), 'at https://tauri.localhost/assets/index.js:3:14');
  assert.equal(ohneOrdner('Größe 12 mm, 3/4 fertig'), 'Größe 12 mm, 3/4 fertig');
});

test('Gleiche Schritte hintereinander werden gezählt, alte fallen weg', () => {
  const p = new Protokoll(uhr);
  p.schritt('Knopf „Größer“');
  p.schritt('Knopf „Größer“');
  p.schritt('Knopf „Größer“');
  p.schritt('Am Modell gezogen');
  assert.deepEqual(p.schritte, ['16:05:09  Knopf „Größer“ (3 ×)', '16:05:09  Am Modell gezogen']);
  for (let i = 0; i < 500; i++) p.schritt(`Schritt ${i}`);
  assert.equal(p.schritte.length, 200);
  assert.ok(p.schritte[199].endsWith('Schritt 499'));
});

test('Fehler stehen mit Ort im Protokoll', () => {
  const p = new Protokoll(uhr);
  p.zeile('FEHLER', new Error('kaputt'));
  assert.match(p.zeilen[0], /16:05:09 {2}FEHLER {2}Error: kaputt\n\s+at /);
  const rund: Record<string, unknown> = {};
  rund.ich = rund;
  assert.equal(alsText(['a', 1, rund]), 'a 1 [object Object]');
});

test('Der Bericht nennt Version, Beschreibung und Schritte', () => {
  const p = new Protokoll(uhr);
  p.schritt('Knopf „Vorschläge zeigen“');
  const t = berichtText({ zeit: uhr(), version: '1.2.3', beschreibung: ' Die Delle blieb ', angaben: [['Modell', 'C:\\Users\\Mia\\Pilz.stl']] }, p);
  assert.match(t, /Version: 1\.2\.3\r\n/);
  assert.match(t, /Modell: …\\Pilz\.stl\r\n/);
  assert.match(t, /Was ist passiert\?\r\nDie Delle blieb\r\n/);
  assert.match(t, /16:05:09 {2}Knopf „Vorschläge zeigen“$/);
  assert.equal(berichtName(uhr()), 'Fehlerbericht-2026-12-15-1605');
});
