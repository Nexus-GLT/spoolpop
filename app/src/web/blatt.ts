/** Kleines Fenster im Stil der Oberfläche. `abgebrochen`: daneben getippt oder Esc */
export function blatt(titel: string, abgebrochen: () => void = () => {}) {
  const huelle = document.createElement('div');
  huelle.className = 'fenster-huelle';
  const f = document.createElement('div');
  f.className = 'fenster';
  f.setAttribute('role', 'dialog');
  f.setAttribute('aria-modal', 'true');
  f.setAttribute('aria-label', titel);
  const h = document.createElement('h2');
  h.textContent = titel;
  const inhalt = document.createElement('div');
  f.append(h, inhalt);
  huelle.append(f);
  const taste = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    abgebrochen();
    zu();
  };
  const zu = () => {
    huelle.remove();
    window.removeEventListener('keydown', taste, true);
  };
  window.addEventListener('keydown', taste, true);
  huelle.addEventListener('click', (e) => {
    if (e.target !== huelle) return;
    abgebrochen();
    zu();
  });
  return { huelle, inhalt, zu };
}
