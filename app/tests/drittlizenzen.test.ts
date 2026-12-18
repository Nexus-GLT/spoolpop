// Die Lizenzliste im Programm (public/DRITTLIZENZEN.txt) muss zu den eingesetzten Versionen passen.
// Schlägt das fehl: `cargo fetch` und `node werkzeuge/drittlizenzen.mjs` laufen lassen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const liste = readFileSync(new URL('../public/DRITTLIZENZEN.txt', import.meta.url), 'utf8');

/** Versionen aus Cargo.lock (Name → Versionen) */
function gesperrt(): Map<string, string[]> {
  const m = new Map<string, string[]>();
  const lock = readFileSync(new URL('../Cargo.lock', import.meta.url), 'utf8');
  for (const [, name, version] of lock.matchAll(/\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"/g))
    m.set(name, [...(m.get(name) ?? []), version]);
  return m;
}

/** Namen der direkten Abhängigkeiten aus einer Cargo.toml */
function direkte(datei: string): string[] {
  const toml = readFileSync(new URL(datei, import.meta.url), 'utf8');
  const teil = toml.split(/^\[dependencies\]$/m)[1]?.split(/^\[/m)[0] ?? '';
  return [...teil.matchAll(/^([a-z0-9_-]+)\s*=/gm)].map((t) => t[1]).filter((n) => n !== 'farb-kern');
}

test('Jede direkte Rust-Abhängigkeit steht mit ihrer gesperrten Version in der Lizenzliste', () => {
  const lock = gesperrt();
  for (const name of [...direkte('../kern/Cargo.toml'), ...direkte('../src-tauri/Cargo.toml')]) {
    const versionen = lock.get(name);
    assert.ok(versionen?.length, `${name} fehlt in Cargo.lock`);
    assert.ok(versionen.some((v) => liste.includes(`Rust: ${name} ${v} – `)), `${name} ${versionen} fehlt in DRITTLIZENZEN.txt`);
  }
});

test('Jedes Oberflächen-Paket steht mit der eingebauten Version in der Lizenzliste', () => {
  const pj = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const name of Object.keys(pj.dependencies)) {
    const v = JSON.parse(readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), 'utf8')).version;
    assert.ok(liste.includes(`Oberfläche: ${name} ${v} – `), `${name} ${v} fehlt in DRITTLIZENZEN.txt`);
  }
});

test('Keine GPL, AGPL oder LGPL in der Lizenzliste', () => {
  const uebersicht = liste.split('\nLizenztexte\n')[0];
  for (const zeile of uebersicht.split('\n').filter((z) => / – /.test(z))) assert.doesNotMatch(zeile.split(' – ')[1], /GPL/, zeile);
});
