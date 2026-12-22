// Chat-Fenster „Spoolpop-KI“ rechts unten: Satz eintippen, Fotos als Vorlage einfügen, Vorschläge
// anklicken. Daneben steht immer, was rausgeht (Datenschutz-Check 6). Nur im Bau mit KI.

import { Gespraech, type ClaudeRufen } from './gespraech.ts';
import type { Bild, KiKasten } from './werkzeuge.ts';
import type { Farbvorschlag } from './fotofarben.ts';
import type { KiStatus } from './bruecke.ts';
import * as kb from './bruecke.ts';
import './ki.css';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ct = (n: number) => (n < 1 ? `${n.toFixed(2).replace('.', ',')} ct` : `${n.toFixed(1).replace('.', ',')} ct`);

/** Leeres oder kaputtes Feld = bisheriger Wert */
const zahlOder = (feld: string, bisher: number) => {
  const n = Number(feld.replace(',', '.'));
  return feld.trim() === '' || !Number.isFinite(n) ? bisher : Math.max(0, n);
};

/** Fotos werden vorher verkleinert (größte Seite), das spart Tokens und Upload */
const FOTO_SEITE = 1024;
const MAX_FOTOS = 3;

export const HINWEIS_DATENSCHUTZ =
  'Dein Text, eingefügte Fotos und kleine Bilder der Ansicht gehen an Anthropic (Claude, USA). Das 3D-Modell selbst bleibt auf deinem Rechner. Keine Fotos von Personen einfügen.';

const HTML = `
<div class="ki-kopf"><b>Spoolpop-KI</b><span class="ki-kosten" id="ki-kosten"></span>
  <button class="ki-klein" id="ki-neu" title="Neues Gespräch (das alte wird vergessen)">Neu</button>
  <button class="ki-klein" id="ki-einst-knopf" title="Schlüssel, Modell und Kostendeckel">⚙</button>
  <button class="ki-klein" id="ki-zu" title="Schließen">×</button></div>
<div class="ki-hinweis" id="ki-hinweis"></div>
<div class="ki-einst" id="ki-einst" hidden>
  <fieldset class="ki-weg"><legend>Wie soll Spoolpop die KI erreichen?</legend>
    <label><input type="radio" name="ki-weg" value="eigen" /> Mit meinem eigenen Claude-Schlüssel</label>
    <label><input type="radio" name="ki-weg" value="relais" /> Über Spoolpop-Guthaben (ohne eigenes Konto)</label>
  </fieldset>
  <div id="ki-weg-eigen">
    <ol class="ki-schritte">
      <li>Öffne <b>console.anthropic.com</b> im Browser und melde dich an (oder leg ein Konto an). <button class="ki-klein" id="ki-adresse-kopieren" title="Adresse in die Zwischenablage">Adresse kopieren</button></li>
      <li>Lade dort unter „Billing“ ein paar Dollar Guthaben auf, 5 $ reichen für sehr viele Aufträge.</li>
      <li>Klicke links auf „API Keys“ → „Create Key“, nenne ihn „spoolpop“ und kopiere ihn.</li>
      <li>Füge ihn hier ein, klicke „Speichern“ und dann „Testen“.</li>
    </ol>
  </div>
  <div id="ki-weg-relais" hidden>
    <label>Relais-Adresse <input type="text" id="ki-relais-adresse" autocomplete="off" spellcheck="false" placeholder="https://…" /></label>
    <p class="leise">Mit Guthaben brauchst du kein eigenes Konto. Den Guthaben-Schlüssel (beginnt mit „kr_“) bekommst du zusammen mit dem Guthaben.</p>
  </div>
  <label><span id="ki-schluessel-name">Claude-Schlüssel</span> <input type="password" id="ki-schluessel" autocomplete="off" spellcheck="false" placeholder="sk-ant-…" /></label>
  <div class="ki-zeile"><button class="knopf p" id="ki-schluessel-speichern">Speichern</button><button class="knopf" id="ki-testen">Testen</button><button class="knopf" id="ki-schluessel-weg">Löschen</button></div>
  <p id="ki-schluessel-stand" class="ki-stand"></p>
  <p class="leise">Der Schlüssel liegt in der Windows-Anmeldeinformationsverwaltung, nicht in einer Datei. Ohne Schlüssel bleibt Spoolpop ganz offline.</p>
  <label>Modell <select id="ki-modell"></select></label>
  <label>Deckel je Monat (US-Dollar) <input type="number" id="ki-deckel-monat" min="0" max="1000" step="1" /></label>
  <label>Deckel je Auftrag (US-Cent) <input type="number" id="ki-deckel-auftrag" min="0" max="10000" step="10" /></label>
  <div class="ki-zeile"><button class="knopf" id="ki-einst-speichern">Übernehmen</button><button class="knopf" id="ki-einst-zu">Fertig</button></div>
</div>
<div class="ki-verlauf" id="ki-verlauf"></div>
<div class="ki-fotos" id="ki-fotos"></div>
<div class="ki-eingabe">
  <textarea id="ki-satz" rows="2" placeholder="z. B. „Zieh den Yoshi glatt und färbe ihn wie auf dem Foto“"></textarea>
  <div class="ki-zeile">
    <button class="knopf" id="ki-foto-knopf" title="Foto als Vorlage einfügen (auch per Einfügen oder Hineinziehen)">Foto …</button>
    <button class="knopf" id="ki-ansichten" title="Vier Ansichten als Bilder speichern (z. B. für MakerLab)">Ansichten speichern</button>
    <span class="ki-luecke"></span>
    <button class="knopf" id="ki-stopp" hidden>Stopp</button>
    <button class="knopf p" id="ki-senden" title="Senden (Strg+Enter)">Senden</button>
  </div>
  <input type="file" id="ki-foto-datei" accept="image/png,image/jpeg,image/webp" multiple hidden />
</div>`;

export class KiFenster {
  private readonly g: Gespraech;
  private fotos: Bild[] = [];
  private status: KiStatus | null = null;
  private monatCt = 0;
  private arbeit: HTMLElement | null = null;

  private readonly wurzel: HTMLElement;
  private readonly kasten: KiKasten;

  constructor(wurzel: HTMLElement, kasten: KiKasten, claude: ClaudeRufen = kb.claudeRufen) {
    this.wurzel = wurzel;
    this.kasten = kasten;
    this.g = new Gespraech(claude, kasten);
    wurzel.innerHTML = HTML;
    $('ki-hinweis').textContent = HINWEIS_DATENSCHUTZ;
    $('ki-zu').addEventListener('click', () => this.zeigen(false));
    $('ki-neu').addEventListener('click', () => {
      if (this.g.laeuft) return;
      this.g.neu();
      $('ki-verlauf').innerHTML = '';
      this.begruessen();
    });
    $('ki-einst-knopf').addEventListener('click', () => this.einstellungenZeigen(!!$('ki-einst').hidden));
    $('ki-einst-zu').addEventListener('click', () => this.einstellungenZeigen(false));
    $('ki-schluessel-speichern').addEventListener('click', () => void this.schluessel($<HTMLInputElement>('ki-schluessel').value));
    $('ki-schluessel-weg').addEventListener('click', () => void this.schluessel(''));
    $('ki-testen').addEventListener('click', () => void this.testen());
    $('ki-adresse-kopieren').addEventListener('click', () => {
      void navigator.clipboard?.writeText('https://console.anthropic.com/settings/keys');
      $('ki-adresse-kopieren').textContent = 'Kopiert ✓';
    });
    for (const r of document.querySelectorAll<HTMLInputElement>('input[name="ki-weg"]')) {
      r.addEventListener('change', () => this.wegZeigen(r.value as kb.KiWeg));
    }
    $('ki-einst-speichern').addEventListener('click', () => void this.einstellungenSpeichern());
    $('ki-senden').addEventListener('click', () => void this.senden());
    $('ki-stopp').addEventListener('click', () => this.g.abbrechen());
    $('ki-satz').addEventListener('keydown', (e) => {
      e.stopPropagation(); // Tasten gehören hier dem Textfeld, nicht den Werkzeugen
      if (e.key === 'Enter' && (e.ctrlKey || !e.shiftKey)) {
        e.preventDefault();
        void this.senden();
      }
    });
    $('ki-foto-knopf').addEventListener('click', () => $('ki-foto-datei').click());
    $<HTMLInputElement>('ki-foto-datei').addEventListener('change', (e) => {
      const f = (e.target as HTMLInputElement).files;
      if (f) void this.fotosDazu([...f]);
      (e.target as HTMLInputElement).value = '';
    });
    wurzel.addEventListener('paste', (e) => {
      const dateien = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      if (dateien.length) {
        e.preventDefault();
        void this.fotosDazu(dateien);
      }
    });
    wurzel.addEventListener('dragover', (e) => e.preventDefault());
    wurzel.addEventListener('drop', (e) => {
      const dateien = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      if (!dateien.length) return;
      e.preventDefault();
      e.stopPropagation();
      void this.fotosDazu(dateien);
    });
    $('ki-fotos').addEventListener('click', (e) => {
      const x = (e.target as HTMLElement).closest<HTMLElement>('[data-foto-weg]');
      if (!x) return;
      this.fotos.splice(Number(x.dataset.fotoWeg), 1);
      this.fotosZeigen();
    });
    $('ki-ansichten').addEventListener('click', async () => {
      try {
        this.zeile('ki', await this.kasten.ansichtenSpeichern());
      } catch (e) {
        this.zeile('fehler', String(e instanceof Error ? e.message : e));
      }
    });
    $('ki-verlauf').addEventListener('click', (e) => {
      const k = (e.target as HTMLElement).closest<HTMLElement>('[data-vorschlag]');
      if (k && !this.g.laeuft) void this.senden(`Nimm Vorschlag ${k.dataset.vorschlag}.`);
    });
    this.begruessen();
  }

  get offen() {
    return !this.wurzel.hidden;
  }

  zeigen(an = true) {
    this.wurzel.hidden = !an;
    if (an) {
      void this.statusLaden();
      $('ki-satz').focus();
    }
  }

  private begruessen() {
    this.zeile(
      'ki',
      'Hallo! Sag mir, was ich mit dem Modell machen soll, zum Beispiel „Mach ihn druckfertig“, „Färbe ihn wie auf dem Foto“ oder „Bau mir einen Fliegenpilz, 6 cm hoch“. Jeder Schritt geht mit „Zurück“ wieder weg.',
    );
  }

  private async statusLaden() {
    try {
      this.status = await kb.kiStatus();
      this.monatCt = this.status.monat_ct;
      this.kostenZeigen(0);
      if ($('ki-einst').hidden) this.felderFuellen();
      if (!this.bereit()) this.einstellungenZeigen(true);
    } catch (e) {
      this.zeile('fehler', String(e instanceof Error ? e.message : e));
    }
  }

  private kostenZeigen(auftrag: number) {
    const modell = this.status?.modelle.find(([id]) => id === this.status?.einstellungen.modell)?.[1] ?? '';
    $('ki-kosten').textContent = `${modell}${auftrag ? ` · dieser Auftrag ${ct(auftrag)}` : ''} · Monat ${ct(this.monatCt)}`;
  }

  /** Ist der gewählte Weg fertig eingerichtet? */
  private bereit(): boolean {
    const s = this.status;
    if (!s) return false;
    return s.einstellungen.weg === 'relais' ? s.relais && !!s.einstellungen.relais_adresse : s.claude;
  }

  private gewaehlterWeg(): kb.KiWeg {
    return (document.querySelector<HTMLInputElement>('input[name="ki-weg"]:checked')?.value as kb.KiWeg) ?? 'eigen';
  }

  private wegZeigen(weg: kb.KiWeg) {
    const s = this.status;
    $('ki-weg-eigen').hidden = weg !== 'eigen';
    $('ki-weg-relais').hidden = weg !== 'relais';
    $('ki-schluessel-name').textContent = weg === 'relais' ? 'Guthaben-Schlüssel' : 'Claude-Schlüssel';
    $<HTMLInputElement>('ki-schluessel').placeholder = weg === 'relais' ? 'kr_…' : 'sk-ant-…';
    const da = weg === 'relais' ? s?.relais : s?.claude;
    $('ki-schluessel-stand').textContent = da ? 'Schlüssel ist gespeichert. Mit „Testen“ siehst du, ob er geht.' : 'Noch kein Schlüssel.';
  }

  private einstellungenZeigen(an: boolean) {
    $('ki-einst').hidden = !an;
    if (an) this.felderFuellen();
  }

  /** Felder immer aus dem gespeicherten Stand füllen, auch wenn sie gerade nicht zu sehen sind,
   *  sonst würde „Speichern“ leere Felder als Deckel 0 $ übernehmen */
  private felderFuellen() {
    const s = this.status;
    if (!s) return;
    for (const r of document.querySelectorAll<HTMLInputElement>('input[name="ki-weg"]')) r.checked = r.value === s.einstellungen.weg;
    $<HTMLInputElement>('ki-relais-adresse').value = s.einstellungen.relais_adresse;
    this.wegZeigen(s.einstellungen.weg);
    $<HTMLSelectElement>('ki-modell').innerHTML = s.modelle
      .map(([id, name]) => `<option value="${esc(id)}" ${id === s.einstellungen.modell ? 'selected' : ''}>${esc(name)}${id.includes('haiku') ? ' (günstig, Standard)' : ' (gründlicher, ~20× teurer)'}</option>`)
      .join('');
    $<HTMLInputElement>('ki-deckel-monat').value = String(Math.round(s.einstellungen.deckel_monat_ct / 100));
    $<HTMLInputElement>('ki-deckel-auftrag').value = String(Math.round(s.einstellungen.deckel_auftrag_ct));
  }

  private async schluessel(wert: string) {
    try {
      const weg = this.gewaehlterWeg();
      // Weg und Adresse gleich mit übernehmen, sonst wundert man sich, warum der Schlüssel nicht greift
      await this.einstellungenSpeichern(false);
      await kb.schluesselSetzen(weg === 'relais' ? 'relais' : 'claude', wert);
      $<HTMLInputElement>('ki-schluessel').value = '';
      await this.statusLaden();
      this.einstellungenZeigen(true);
    } catch (e) {
      $('ki-schluessel-stand').textContent = String(e instanceof Error ? e.message : e);
    }
  }

  private async einstellungenSpeichern(neuZeigen = true) {
    try {
      await kb.kiEinstellen({
        modell: $<HTMLSelectElement>('ki-modell').value || (this.status?.einstellungen.modell ?? ''),
        deckel_monat_ct: zahlOder($<HTMLInputElement>('ki-deckel-monat').value, (this.status?.einstellungen.deckel_monat_ct ?? 1000) / 100) * 100,
        deckel_auftrag_ct: zahlOder($<HTMLInputElement>('ki-deckel-auftrag').value, this.status?.einstellungen.deckel_auftrag_ct ?? 200),
        weg: this.gewaehlterWeg(),
        relais_adresse: $<HTMLInputElement>('ki-relais-adresse').value.trim(),
      });
      if (!neuZeigen) return;
      await this.statusLaden();
      this.einstellungenZeigen(true);
    } catch (e) {
      $('ki-schluessel-stand').textContent = String(e instanceof Error ? e.message : e);
      if (!neuZeigen) throw e;
    }
  }

  /** Eine winzige Frage an Claude (kostet unter 0,01 ct), damit man sofort weiß, ob alles passt */
  private async testen() {
    const stand = $('ki-schluessel-stand');
    stand.textContent = 'Ich frage kurz bei Claude nach …';
    try {
      await this.einstellungenSpeichern(false);
      await this.statusLaden();
      const a = await kb.claudeRufen({ messages: [{ role: 'user', content: 'Antworte nur mit: OK' }] }, 0);
      this.monatCt = a.monat_ct;
      this.kostenZeigen(0);
      stand.textContent = `✓ Klappt! Claude hat geantwortet (Kosten ${ct(a.kosten_ct)}). Du kannst das Fenster schließen und loslegen.`;
    } catch (e) {
      stand.textContent = `✗ ${String(e instanceof Error ? e.message : e)}`;
    }
  }

  private async fotosDazu(dateien: File[]) {
    for (const d of dateien) {
      if (this.fotos.length >= MAX_FOTOS) {
        this.zeile('fehler', `Höchstens ${MAX_FOTOS} Fotos auf einmal.`);
        break;
      }
      try {
        this.fotos.push(await verkleinern(d));
      } catch {
        this.zeile('fehler', `„${d.name}“ kann ich nicht lesen.`);
      }
    }
    this.fotosZeigen();
  }

  private fotosZeigen() {
    $('ki-fotos').innerHTML = this.fotos
      .map((f, i) => `<span class="ki-foto"><img src="data:${f.typ};base64,${f.daten}" alt="Vorlage ${i + 1}" /><button data-foto-weg="${i}" title="Foto entfernen">×</button></span>`)
      .join('');
  }

  private zeile(art: 'du' | 'ki' | 'fehler' | 'schritt', text: string, fotos: Bild[] = []): HTMLElement {
    const d = document.createElement('div');
    d.className = `ki-zeile-${art}`;
    d.innerHTML = fotos.map((f) => `<img class="ki-mini" src="data:${f.typ};base64,${f.daten}" alt="" />`).join('') + esc(text).replace(/\n/g, '<br>');
    $('ki-verlauf').append(d);
    d.scrollIntoView({ block: 'end' });
    return d;
  }

  private vorschlaege(liste: { v: Farbvorschlag; bild: Bild }[]) {
    const d = document.createElement('div');
    d.className = 'ki-vorschlaege';
    d.innerHTML = liste
      .map(
        ({ v, bild }, i) => `<button class="ki-vorschlag" data-vorschlag="${i + 1}" title="Diesen Vorschlag nehmen">
          <img src="data:${bild.typ};base64,${bild.daten}" alt="Vorschlag ${i + 1}" />
          <b>${i + 1}. ${esc(v.titel)}</b>
          <span class="ki-filamente">${v.filamente.map((f) => `<i style="background:${esc(f.farbe)}" title="Platz ${f.platz}: ${esc(f.farbname)} (${esc(f.name)}, ${esc(f.code)})${f.wofuer ? ` für ${esc(f.wofuer)}` : ''}"></i>`).join('')}</span>
        </button>`,
      )
      .join('');
    $('ki-verlauf').append(d);
    d.scrollIntoView({ block: 'end' });
  }

  async senden(vorgabe?: string) {
    const feld = $<HTMLTextAreaElement>('ki-satz');
    const satz = (vorgabe ?? feld.value).trim();
    if (!satz || this.g.laeuft) return;
    if (!this.bereit()) {
      await this.statusLaden();
      if (!this.bereit()) {
        this.zeile('fehler', 'Richte zuerst die KI ein (Zahnrad oben): eigener Claude-Schlüssel oder Spoolpop-Guthaben.');
        this.einstellungenZeigen(true);
        return;
      }
    }
    const fotos = vorgabe ? [] : this.fotos;
    if (!vorgabe) {
      feld.value = '';
      this.fotos = [];
      this.fotosZeigen();
    }
    this.zeile('du', satz, fotos);
    this.arbeitet(true);
    try {
      await this.g.sagen(satz, fotos, {
        text: (t) => this.zeile('ki', t),
        schritt: (w) => {
          if (this.arbeit) this.arbeit.textContent = `… ${w}`;
        },
        kosten: (auftrag, monat) => {
          this.monatCt = monat;
          this.kostenZeigen(auftrag);
        },
        vorschlaegeZeigen: (l) => this.vorschlaege(l),
      });
    } catch (e) {
      this.zeile('fehler', String(e instanceof Error ? e.message : e));
    } finally {
      this.arbeitet(false);
    }
  }

  private arbeitet(an: boolean) {
    $('ki-stopp').hidden = !an;
    $<HTMLButtonElement>('ki-senden').disabled = an;
    if (an) this.arbeit = this.zeile('schritt', '… denke nach');
    else {
      this.arbeit?.remove();
      this.arbeit = null;
    }
  }
}

/** Foto auf höchstens 1024 Pixel verkleinern und als JPEG kodieren */
async function verkleinern(datei: File): Promise<Bild> {
  const bild = await createImageBitmap(datei);
  const f = Math.min(1, FOTO_SEITE / Math.max(bild.width, bild.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bild.width * f));
  c.height = Math.max(1, Math.round(bild.height * f));
  c.getContext('2d')!.drawImage(bild, 0, 0, c.width, c.height);
  bild.close();
  const url = c.toDataURL('image/jpeg', 0.85);
  return { typ: 'image/jpeg', daten: url.slice(url.indexOf(',') + 1) };
}
