#!/usr/bin/env node
// Schreibt public/DRITTLIZENZEN.txt: alle fremden Bausteine, die im fertigen Windows-Programm stecken,
// mit Lizenz und Lizenztext. Neu laufen lassen, wenn sich Cargo.lock oder package.json ändern:
//
//   node werkzeuge/drittlizenzen.mjs
//
// Rust: `cargo metadata` für Windows mit allen Features (auch der KI-Zusatz), nur was wirklich ins Programm geht (ohne Test-Bausteine),
// abgeglichen mit `cargo tree` (gleiche Feature-Auswahl wie der echte Bau).
// Die Lizenztexte kommen aus den Quellen im Cargo-Zwischenspeicher (vorher `cargo fetch`).
// Oberfläche: die Pakete aus `dependencies` in package.json samt ihren Abhängigkeiten.
// Gleiche Texte stehen nur einmal darin, die Bausteine verweisen darauf.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZIEL = join(app, 'public', 'DRITTLIZENZEN.txt');
const LIZENZDATEI = /^(licen[sc]e|copying|notice|unlicense|copyright)/i;

/** Lizenztexte eines Ordners (LICENSE, LICENSE-MIT, COPYING …) */
function texte(ordner) {
  if (!existsSync(ordner)) return [];
  return readdirSync(ordner)
    .filter((n) => LIZENZDATEI.test(n) && statSync(join(ordner, n)).isFile())
    .sort()
    .map((n) => readFileSync(join(ordner, n), 'utf8').replace(/\r\n/g, '\n').trim());
}

// ------------------------------------------------------------ Rust

const meta = JSON.parse(
  execFileSync('cargo', ['metadata', '--format-version', '1', '--all-features', '--filter-platform', 'x86_64-pc-windows-msvc', '--locked'], {
    cwd: app,
    maxBuffer: 256 * 1024 * 1024,
  }).toString(),
);
const pakete = new Map(meta.packages.map((p) => [p.id, p]));
const knoten = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
const eigene = new Set(meta.workspace_members);
const erreicht = new Set();
const offen = [...eigene];
while (offen.length) {
  const id = offen.pop();
  if (erreicht.has(id)) continue;
  erreicht.add(id);
  for (const d of knoten.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null || k.kind === 'build')) offen.push(d.pkg);
}

// `cargo metadata` vereinigt die Features aller Ziele und Test-Bausteine. Dadurch tauchen Pakete auf, die gar
// nicht ins Windows-Programm kommen (z. B. chrono über serde_with). `cargo tree` rechnet wie der echte Bau.
// Laufzeit-Bausteine zählen deshalb nur, wenn `cargo tree` sie für Windows auch zeigt. Bau-Werkzeuge (über
// build-dependencies) wertet `cargo tree` für den Rechner aus, auf dem das Skript läuft; dort wird mit
// `--target all` verglichen, damit die Liste unter Linux und Windows gleich herauskommt (die Plattform-Auswahl
// kommt weiter aus `cargo metadata`). Issue 84 / SV-Checkliste A6.
const nurNormal = new Set();
const stapel = [...eigene];
while (stapel.length) {
  const id = stapel.pop();
  if (nurNormal.has(id)) continue;
  nurNormal.add(id);
  for (const d of knoten.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) stapel.push(d.pkg);
}
const ueberBau = new Set();
const stapel2 = [];
for (const id of nurNormal) for (const d of knoten.get(id).deps) if (d.dep_kinds.some((k) => k.kind === 'build')) stapel2.push(d.pkg);
while (stapel2.length) {
  const id = stapel2.pop();
  if (ueberBau.has(id)) continue;
  ueberBau.add(id);
  for (const d of knoten.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null || k.kind === 'build')) stapel2.push(d.pkg);
}
function baum(...arg) {
  return new Set(
    execFileSync('cargo', ['tree', '--workspace', ...arg, '--prefix', 'none', '--format', '{p}', '--locked'],
      { cwd: app, maxBuffer: 64 * 1024 * 1024 })
      .toString().split('\n').map((z) => z.replace(/ \(.*$/, '').trim()).filter(Boolean),
  );
}
const laufzeit = baum('--all-features', '--target', 'x86_64-pc-windows-msvc', '-e', 'normal');
const bauwerk = baum('--all-features', '--target', 'all', '-e', 'normal,build');
for (const id of [...erreicht]) {
  const p = pakete.get(id);
  const n = `${p.name} v${p.version}`;
  if (!eigene.has(id) && !laufzeit.has(n) && !(ueberBau.has(id) && bauwerk.has(n))) erreicht.delete(id);
}

const bausteine = [];
for (const id of erreicht) {
  if (eigene.has(id)) continue;
  const p = pakete.get(id);
  bausteine.push({
    art: 'Rust',
    name: p.name,
    version: p.version,
    lizenz: p.license ?? (p.license_file ? `siehe ${p.license_file}` : 'keine Angabe'),
    quelle: p.repository ?? `https://crates.io/crates/${p.name}`,
    texte: texte(dirname(p.manifest_path)),
  });
}

// ------------------------------------------------------------ Oberfläche (npm)

const npmGesehen = new Set();
function npmDazu(name) {
  if (npmGesehen.has(name)) return;
  npmGesehen.add(name);
  const ordner = join(app, 'node_modules', name);
  const pj = JSON.parse(readFileSync(join(ordner, 'package.json'), 'utf8'));
  const repo = typeof pj.repository === 'string' ? pj.repository : pj.repository?.url;
  bausteine.push({
    art: 'Oberfläche',
    name,
    version: pj.version,
    lizenz: pj.license ?? 'keine Angabe',
    quelle: repo ?? pj.homepage ?? `https://www.npmjs.com/package/${name}`,
    texte: texte(ordner),
  });
  for (const d of Object.keys(pj.dependencies ?? {})) npmDazu(d);
}
for (const d of Object.keys(JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')).dependencies)) npmDazu(d);

// ------------------------------------------------------------ Schriften und Stimme (liegen im Programm)

bausteine.push(
  {
    art: 'Schrift',
    name: 'Nunito',
    version: 'Variable',
    lizenz: 'OFL-1.1',
    quelle: 'https://github.com/googlefonts/nunito',
    texte: [readFileSync(join(app, 'src', 'marke', 'LIZENZ-Nunito-OFL.txt'), 'utf8').trim()],
  },
  {
    art: 'Schrift',
    name: 'DejaVu Sans Bold (Ausschnitt, Werkzeug „Körper → Text“)',
    version: '2.37',
    lizenz: 'Bitstream-Vera, DejaVu-Änderungen gemeinfrei',
    quelle: 'https://dejavu-fonts.github.io/',
    texte: [readFileSync(join(app, 'src', 'LIZENZ-DejaVu.txt'), 'utf8').trim()],
  },
  {
    art: 'Stimme',
    name: 'Thorsten (Sprachaufnahmen der Vorführungen, vorab erzeugt mit Piper)',
    version: 'thorsten-low',
    lizenz: 'Sprachdaten CC0-1.0 (gemeinfrei), Piper MIT',
    quelle: 'https://github.com/thorstenMueller/Thorsten-Voice, https://github.com/rhasspy/piper',
    texte: [],
  },
);

// Bausteine ohne eigene Lizenzdatei bekommen den Standardtext ihrer (ersten) Lizenz
const MIT = (wer) => `MIT License\n\nCopyright (c) ${wer}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.`;
const BSD3 = (wer) => `BSD 3-Clause License\n\nCopyright (c) ${wer}\n\nRedistribution and use in source and binary forms, with or without\nmodification, are permitted provided that the following conditions are met:\n\n1. Redistributions of source code must retain the above copyright notice, this\n   list of conditions and the following disclaimer.\n\n2. Redistributions in binary form must reproduce the above copyright notice,\n   this list of conditions and the following disclaimer in the documentation\n   and/or other materials provided with the distribution.\n\n3. Neither the name of the copyright holder nor the names of its\n   contributors may be used to endorse or promote products derived from\n   this software without specific prior written permission.\n\nTHIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"\nAND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE\nIMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE\nDISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE\nFOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL\nDAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR\nSERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER\nCAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,\nOR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE\nOF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;
/** Ein unveränderter Standardtext (Apache, MPL) aus einem anderen Baustein mit genau dieser Lizenz */
function vonAnderem(id, datei) {
  const b = bausteine.find((x) => x.lizenz === id && x.texte.some((t) => datei.test(t)));
  return b?.texte.find((t) => datei.test(t));
}
for (const b of bausteine) {
  if (b.texte.length || b.art === 'Stimme') continue;
  const id = (b.lizenz.match(/[A-Za-z0-9.-]+/) ?? [''])[0];
  const wer = `the ${b.name} authors (${b.quelle})`;
  const t =
    id === 'MIT' ? MIT(wer)
    : id === 'BSD-3-Clause' ? BSD3(wer)
    : id === 'Apache-2.0' ? vonAnderem('Apache-2.0', /Apache License\s+Version 2\.0/)
    : id === 'MPL-2.0' ? vonAnderem('MPL-2.0', /Mozilla Public License Version 2\.0/)
    : undefined;
  if (!t) throw new Error(`Kein Lizenztext für ${b.name} ${b.version} (${b.lizenz})`);
  b.texte = [t];
}

bausteine.sort((a, b) => a.art.localeCompare(b.art) || a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

// ------------------------------------------------------------ Schreiben

const textNr = new Map();
const textListe = [];
for (const b of bausteine) {
  b.nr = b.texte.map((t) => {
    const h = createHash('sha256').update(t).digest('hex');
    if (!textNr.has(h)) {
      textNr.set(h, textListe.length + 1);
      textListe.push(t);
    }
    return textNr.get(h);
  });
}

const zeilen = [
  'Spoolpop – Lizenzen der verwendeten fremden Bausteine',
  '=====================================================',
  '',
  'Spoolpop selbst steht unter der MIT-Lizenz. Darin stecken die folgenden Bausteine anderer Leute.',
  'Keiner davon steht unter GPL, AGPL oder LGPL. Die MPL-2.0-Bausteine sind unverändert, ihre Quellen',
  'gibt es unter der jeweils genannten Adresse.',
  'Die Liste gilt auch für die getrennte Testversion mit KI-Zusatz. Bausteine wie anthropic, reqwest, tokio-rustls',
  'und keyring stecken nur dort. Die normale Version enthält keine KI und keinen Netz-Code dafür.',
  '',
  `Erzeugt mit werkzeuge/drittlizenzen.mjs · ${bausteine.length} Bausteine`,
  '',
  'Übersicht',
  '---------',
  '',
];
for (const b of bausteine) {
  zeilen.push(`${b.art}: ${b.name} ${b.version} – ${b.lizenz}`, `    ${b.quelle}`);
  // MPL-2.0: wo es genau diesen Quelltext gibt (unverändert aus crates.io)
  if (b.art === 'Rust' && /MPL-2\.0/.test(b.lizenz))
    zeilen.push(`    Quelltext: https://crates.io/crates/${b.name}/${b.version} (https://static.crates.io/crates/${b.name}/${b.name}-${b.version}.crate)`);
  zeilen.push(`    Lizenztext: ${b.nr.length ? b.nr.map((n) => `[${n}]`).join(' ') : 'Standardtext der genannten Lizenz'}`);
}
zeilen.push('', 'Lizenztexte', '-----------', '');
textListe.forEach((t, i) => zeilen.push(`[${i + 1}]`, '', t, '', '-'.repeat(72), ''));

writeFileSync(ZIEL, zeilen.join('\n'));
// Dieselbe Liste als Datei im Quellordner (kommt beim Umzug ins öffentliche Repo mit)
writeFileSync(
  join(app, '..', 'THIRD-PARTY-NOTICES.md'),
  [
    '# Third-Party Notices – Spoolpop',
    '',
    'Spoolpop is MIT-licensed. This file lists every third-party component shipped in the Windows program, with its',
    'license text. MPL-2.0 components are unmodified; their exact source is linked next to each one.',
    'Same content as „Über Spoolpop → Alle fremden Bausteine“ in the program (German).',
    '',
    '```text',
    ...zeilen,
    '```',
    '',
  ].join('\n'),
);
const ohne = bausteine.filter((b) => !b.nr.length).map((b) => `${b.name} ${b.version} (${b.lizenz})`);
console.log(`${bausteine.length} Bausteine, ${textListe.length} verschiedene Lizenztexte → ${ZIEL}`);
if (ohne.length) console.log(`Ohne eigene Lizenzdatei (${ohne.length}): ${ohne.join(', ')}`);
