// Ersatz für „@tauri-apps/api/window“ und „@tauri-apps/api/webview“ in der Browser-Fassung.

import { dateienAblegen } from './dialog.ts';

export function getCurrentWindow() {
  return {
    async setTitle(_titel: string) {
      // steht schon in document.title
    },
    async onCloseRequested(fragen: (e: { preventDefault(): void }) => Promise<void>) {
      // Der Browser wartet nicht auf eine Antwort: Die Auto-Sicherung fängt das Schließen auf
      void fragen;
    },
  };
}

type Ablegen = { payload: { type: 'over' } | { type: 'leave' } | { type: 'drop'; paths: string[] } };

export function getCurrentWebview() {
  return {
    /** Dateien aus der Dateien-App herüberziehen (iPad) */
    async onDragDropEvent(melden: (e: Ablegen) => void) {
      window.addEventListener('dragover', (e) => {
        e.preventDefault();
        melden({ payload: { type: 'over' } });
      });
      window.addEventListener('dragleave', (e) => {
        if (!e.relatedTarget) melden({ payload: { type: 'leave' } });
      });
      window.addEventListener('drop', (e) => {
        e.preventDefault();
        void dateienAblegen([...(e.dataTransfer?.files ?? [])]).then((name) => melden({ payload: name ? { type: 'drop', paths: [name] } : { type: 'leave' } }));
      });
    },
  };
}
