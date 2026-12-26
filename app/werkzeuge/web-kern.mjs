// Baut den Rechenkern als WebAssembly und legt ihn dorthin, wo ihn die Browser-Fassung lädt.
// Aufruf: npm run web:kern (braucht einmalig: rustup target add wasm32-unknown-unknown)
import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const hier = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
execFileSync('cargo', ['build', '--release', '--locked', '-p', 'spoolpop-web-kern', '--target', 'wasm32-unknown-unknown'], {
  cwd: hier('.'),
  stdio: 'inherit',
  // Nach einem Absturz setzt der Worker den Stapel zurück, dafür muss der Zeiger sichtbar sein
  env: { ...process.env, RUSTFLAGS: '-C link-arg=--export=__stack_pointer' },
});
const ziel = hier('src/web/kern.wasm');
const gebaut = hier('target/wasm32-unknown-unknown/release/spoolpop_web_kern.wasm');
// Erlaubt ist nur, was das ZIP-Paket für verschlüsselte Dateien mitbringt (Zufall über wasm-bindgen).
// Spoolpop verschlüsselt nichts, deshalb setzt kernWorker.ts dort Platzhalter ein.
const fremd = WebAssembly.Module.imports(new WebAssembly.Module(readFileSync(gebaut))).filter((i) => !i.module.startsWith('__wbindgen_') || i.kind !== 'function');
if (fremd.length) throw new Error(`Der Rechenkern verlangt unbekannte Funktionen: ${fremd.map((i) => `${i.module}.${i.name}`).join(', ')}`);
copyFileSync(gebaut, ziel);
console.log(`${ziel}: ${(statSync(ziel).size / 1e6).toFixed(1)} MB`);
