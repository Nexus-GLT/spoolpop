import { defineConfig } from 'vite';

// Tauri lädt im Entwicklungsmodus von diesem Server, im fertigen Programm aus dist/
export default defineConfig({
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
