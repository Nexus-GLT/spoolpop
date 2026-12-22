import { defineConfig } from 'vite';

// Tauri lädt im Entwicklungsmodus von diesem Server, im fertigen Programm aus dist/
export default defineConfig({
  clearScreen: false,
  // KI-Zusatz nur im Bau mit SPOOLPOP_KI=1 (sonst fällt der ganze Teil beim Bauen weg)
  define: { __KI__: JSON.stringify(process.env.SPOOLPOP_KI === '1') },
  server: { port: 5173, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
