import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

const hier = (p: string) => fileURLToPath(new URL(p, import.meta.url));

const OEFFENTLICH = hier('src/web/oeffentlich');

/** Browser-Fassung: Angaben für iPad und iPhone (Symbol, Vollbild) und die Sicherheitsregeln der Seite */
function webSeite(): Plugin {
  const regeln = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'spoolpop-web',
    // Symbole und Manifest gehören nur in diese Fassung, nicht nach public/ (das landet auch im Programm)
    generateBundle(_, buendel) {
      for (const name of readdirSync(OEFFENTLICH)) this.emitFile({ type: 'asset', fileName: name, source: readFileSync(`${OEFFENTLICH}/${name}`) });
      const summe = createHash('sha256');
      for (const [name, d] of Object.entries(buendel)) summe.update(name).update(d.type === 'chunk' ? d.code : d.source);
      const dateien = ['./', ...Object.keys(buendel).filter((n) => n !== 'index.html')];
      const source = readFileSync(hier('src/web/offline.js'), 'utf8').replace('__KENNUNG__', summe.digest('hex').slice(0, 12)).replace('__DATEIEN__', JSON.stringify(dateien));
      this.emitFile({ type: 'asset', fileName: 'offline.js', source });
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html, { server }) => ({
        html: html.replace('width=device-width, initial-scale=1.0', 'width=device-width, initial-scale=1.0, viewport-fit=cover'),
        tags: [
          // Der Entwicklungsserver braucht eingebettete Skripte
          ...(server ? [] : [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: regeln }, injectTo: 'head-prepend' as const }]),
          { tag: 'link', attrs: { rel: 'manifest', href: './manifest.webmanifest' } },
          { tag: 'link', attrs: { rel: 'apple-touch-icon', href: './symbol-180.png' } },
          { tag: 'link', attrs: { rel: 'icon', href: './symbol-192.png' } },
          { tag: 'meta', attrs: { name: 'apple-mobile-web-app-capable', content: 'yes' } },
          { tag: 'meta', attrs: { name: 'mobile-web-app-capable', content: 'yes' } },
          { tag: 'meta', attrs: { name: 'apple-mobile-web-app-title', content: 'Spoolpop' } },
          { tag: 'meta', attrs: { name: 'apple-mobile-web-app-status-bar-style', content: 'default' } },
          { tag: 'meta', attrs: { name: 'theme-color', content: '#3a86ff' } },
          { tag: 'link', attrs: { rel: 'stylesheet', href: '/src/touch/touch.css' } },
        ],
      }),
    },
  };
}

// Tauri lädt im Entwicklungsmodus von diesem Server, im fertigen Programm aus dist/.
// `--mode web` baut die Browser-Fassung für iPad und iPhone nach dist-web/: dieselbe Oberfläche,
// aber src/web/ statt Tauri und der Rechenkern als WebAssembly.
export default defineConfig(({ mode }) => {
  const web = mode === 'web';
  return {
    clearScreen: false,
    define: {
      // KI-Zusatz nur im Bau mit SPOOLPOP_KI=1 (sonst fällt der ganze Teil beim Bauen weg)
      __KI__: JSON.stringify(!web && process.env.SPOOLPOP_KI === '1'),
      __WEB__: JSON.stringify(web),
    },
    server: { port: 5173, strictPort: true },
    build: { target: 'es2022', chunkSizeWarningLimit: 1500, ...(web && { outDir: 'dist-web' }) },
    ...(web && {
      base: './',
      plugins: [webSeite()],
      worker: { format: 'es' as const },
      resolve: {
        alias: {
          '@tauri-apps/api/core': hier('src/web/kern.ts'),
          '@tauri-apps/api/window': hier('src/web/fenster.ts'),
          '@tauri-apps/api/webview': hier('src/web/fenster.ts'),
          '@tauri-apps/plugin-dialog': hier('src/web/dialog.ts'),
        },
      },
    }),
  };
});
