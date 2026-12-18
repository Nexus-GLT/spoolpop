/**
 * Kleine Markdown-Seite (Datenschutzerklärung) als HTML: Überschriften, Absätze, Listen, Tabellen, fett,
 * kursiv, Code. Links bleiben reiner Text (Adresse als Tooltip): Spoolpop öffnet nichts im Netz.
 */
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function zeile(t: string): string {
  // Erst die Links herausnehmen (ihre Adresse soll nicht als Text erscheinen), dann escapen und formatieren
  const links: string[] = [];
  const merke = (text: string, url: string) => `\u0000${links.push(`<span class="link-text" title="${esc(url)}">${esc(text)}</span>`) - 1}\u0000`;
  let s = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text: string, url: string) => merke(text, url)).replace(/<(https?:\/\/[^>\s]+)>/g, (_, url: string) => merke(url, url));
  s = esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, n: string) => links[Number(n)]);
}

const zellen = (z: string) => z.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export function textseiteHtml(md: string): string {
  const html: string[] = [];
  const zeilen = md.replace(/\r\n/g, '\n').split('\n');
  let absatz: string[] = [];
  const absatzEnde = () => {
    if (absatz.length) html.push(`<p>${absatz.map(zeile).join('<br>')}</p>`);
    absatz = [];
  };
  for (let i = 0; i < zeilen.length; i++) {
    const z = zeilen[i];
    const h = /^(#{1,3})\s+(.*)$/.exec(z);
    if (h) {
      absatzEnde();
      const n = h[1].length + 1;
      html.push(`<h${n}>${zeile(h[2])}</h${n}>`);
    } else if (/^\s*-\s+/.test(z)) {
      absatzEnde();
      const punkte: string[] = [];
      while (i < zeilen.length && /^\s*-\s+/.test(zeilen[i])) punkte.push(zeilen[i++].replace(/^\s*-\s+/, ''));
      i--;
      html.push(`<ul>${punkte.map((p) => `<li>${zeile(p)}</li>`).join('')}</ul>`);
    } else if (/^\s*\|/.test(z) && i + 1 < zeilen.length && /^\s*\|[\s|:-]+\|\s*$/.test(zeilen[i + 1])) {
      absatzEnde();
      const kopf = zellen(z);
      i += 2;
      const reihen: string[][] = [];
      while (i < zeilen.length && /^\s*\|/.test(zeilen[i])) reihen.push(zellen(zeilen[i++]));
      i--;
      html.push(
        `<table><thead><tr>${kopf.map((c) => `<th>${zeile(c)}</th>`).join('')}</tr></thead><tbody>${reihen
          .map((r) => `<tr>${r.map((c) => `<td>${zeile(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`,
      );
    } else if (!z.trim()) absatzEnde();
    // Zwei Leerzeichen am Zeilenende = Zeilenumbruch im selben Absatz
    else absatz.push(z.replace(/\s+$/, ''));
  }
  absatzEnde();
  return html.join('\n');
}

/** Reiner Text der Seite (zum Vergleichen mit der Datei) */
export function textseiteText(md: string): string {
  return textseiteHtml(md)
    .replace(/<br>/g, ' ')
    .replace(/<\/(p|h\d|li|th|td|tr)>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}
