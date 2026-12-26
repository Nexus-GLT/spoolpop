// Verbindung zum Rust-Teil (Tauri). Im normalen Browser (nur für Tests) gibt es
// einen Ersatz: Modelle im Übertragungsformat .fwm über ?datei=… laden.

import type { TeilBemalung } from './bemalung.ts';
import { dekodieren, type ModellDaten } from './modell.ts';

declare const __WEB__: boolean;
/** Browser-Fassung für iPad und iPhone: src/web/ ersetzt Tauri, gerechnet wird mit WebAssembly */
export const imWeb = __WEB__;
/** Der Rechenkern ist da (im Programm oder in der Browser-Fassung), also gehen alle Werkzeuge */
export const inTauri = imWeb || '__TAURI_INTERNALS__' in window;

let abgleich: (() => Promise<void>) | null = null;

/** Gibt geformte Teile und Bemalung an den Rechenkern, bevor er rechnet (setzt main.ts) */
export function abgleichSetzen(f: () => Promise<void>) {
  abgleich = f;
}

async function abgleichen() {
  if (abgleich) await abgleich();
}

function alsPuffer(antwort: unknown): ArrayBuffer {
  if (antwort instanceof ArrayBuffer) return antwort;
  if (ArrayBuffer.isView(antwort)) {
    const v = antwort as Uint8Array;
    return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer;
  }
  if (Array.isArray(antwort)) return new Uint8Array(antwort).buffer;
  throw new Error('Unerwartete Antwort vom Rechenkern');
}

export async function modellLaden(pfad: string): Promise<ArrayBuffer> {
  if (!inTauri) {
    const r = await fetch(pfad);
    if (!r.ok) throw new Error(`${pfad}: ${r.status}`);
    return r.arrayBuffer();
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return alsPuffer(await invoke('modell_laden', { pfad }));
}

/** Datei wählen; `scan`: Scans (GLB, OBJ, ZIP) zuerst anbieten */
export async function dateiWaehlen(art: 'alle' | 'scan' = 'alle'): Promise<string | null> {
  if (!inTauri) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const alle = { name: '3D-Modelle und Scans', extensions: ['3mf', 'stl', 'glb', 'gltf', 'obj', 'zip'] };
  const scans = { name: 'Scans (GLB, OBJ, ZIP)', extensions: ['glb', 'gltf', 'obj', 'zip'] };
  const wahl = await open({
    multiple: false,
    directory: false,
    title: art === 'scan' ? 'Scan einlesen' : 'Modell öffnen',
    filters: [...(art === 'scan' ? [scans, alle] : [alle]), { name: 'Alle Dateien', extensions: ['*'] }],
  });
  return typeof wahl === 'string' ? wahl : null;
}

/** Beispielmodell ablegen (Dokumente\Spoolpop\Beispiel), Pfad zum Öffnen; im Browser die Datei vom Server */
export async function beispielAblegen(): Promise<string> {
  if (!inTauri) return '/beispiel/Pilz.stl';
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('beispiel_ablegen');
}

/** Datei aus „Öffnen mit“ bzw. Doppelklick, sonst aus ?datei= im Browser */
export async function startdatei(): Promise<string | null> {
  if (!inTauri) return new URLSearchParams(location.search).get('datei');
  const { invoke } = await import('@tauri-apps/api/core');
  return (await invoke<string | null>('startdatei')) ?? null;
}

/** Wo eine Datei aus dem früheren Ordner Dokumente\Tintiq jetzt liegt (null: dort gibt es sie nicht) */
export async function neuerOrt(pfad: string): Promise<string | null> {
  if (!inTauri) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string | null>('neuer_ort', { pfad });
}

export async function beiAblegen(ablegen: (pfade: string[]) => void, schweben: (an: boolean) => void) {
  if (!inTauri) return;
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  await getCurrentWebview().onDragDropEvent((e) => {
    const p = e.payload;
    if (p.type === 'enter' || p.type === 'over') schweben(true);
    else if (p.type === 'leave') schweben(false);
    else if (p.type === 'drop') {
      schweben(false);
      ablegen(p.paths);
    }
  });
}

export async function titelSetzen(titel: string) {
  document.title = titel;
  if (!inTauri) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().setTitle(titel);
}

/** Antwort des Rechenkerns nach dem Speichern */
export interface Gespeichert {
  pfad: string;
  hinweise: string[];
  /** Womit die Datei geöffnet wurde (nur bei „In Bambu Studio öffnen“) */
  programm: string | null;
}

/** Druckeinstellungen fürs Speichern: aus der Datei oder Christians Grundeinstellungen */
export type EinstellungsWahl = 'datei' | 'grund';
/** Dasselbe, auf Wunsch mit eingeschalteten Stützen */
export type DruckWahl = EinstellungsWahl | `${EinstellungsWahl}+stuetzen`;

/** „Speichern unter …“: Dialog mit Vorschlag neben der Originaldatei. null = abgebrochen */
export async function speicherzielWaehlen(): Promise<string | null> {
  const { invoke } = await import('@tauri-apps/api/core');
  const { save } = await import('@tauri-apps/plugin-dialog');
  const vorschlag = await invoke<string>('speichern_vorschlag');
  return save({
    title: 'Als H2C-Projekt speichern',
    defaultPath: vorschlag,
    filters: [{ name: 'Bambu-Studio-Projekt (3MF)', extensions: ['3mf'] }],
  });
}

export async function speichern(ziel: string, einstellungen: DruckWahl): Promise<Gespeichert> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<Gespeichert>('speichern', { ziel, einstellungen });
}

/** Speichert unter Dokumente\Spoolpop und startet Bambu Studio mit der Datei */
export async function inBambuOeffnen(einstellungen: DruckWahl): Promise<Gespeichert> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<Gespeichert>('in_bambu_oeffnen', { einstellungen });
}

// ------------------------------------------------------------ Auto-Sicherung

export interface Sicherung {
  datei: string;
  quelle: string;
  /** Sekunden seit 1970 */
  zeit: number;
}

/** Sichert den aktuellen Stand nach Dokumente\Spoolpop\Sicherung (der Rechenkern muss abgeglichen sein) */
export async function sicherungSchreiben(einstellungen: DruckWahl) {
  if (!inTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('sicherung_schreiben', { einstellungen });
}

export async function sicherungFinden(): Promise<Sicherung | null> {
  if (!inTauri) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<Sicherung | null>('sicherung_finden');
}

export async function sicherungLoeschen() {
  if (!inTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('sicherung_loeschen');
}

/** Nach dem Öffnen einer Sicherung: Speichern schlägt den Ort der ursprünglichen Datei vor */
export async function quelleSetzen(pfad: string) {
  if (!inTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('quelle_setzen', { pfad });
}

export async function imOrdnerZeigen(pfad: string) {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('im_ordner_zeigen', { pfad });
}

/** Gibt die gemalten Änderungen an den Rechenkern (vor dem Speichern). */
export async function bemalungUebergeben(teile: readonly TeilBemalung[]) {
  const aenderungen = teile.map((t) => t.aenderung()).filter((a) => a !== null);
  if (aenderungen.length === 0 || !inTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke<number>('bemalung_uebernehmen', { aenderungen });
  for (const t of teile) t.geaendert.clear();
}

/** Ja/Nein-Frage (im Browser-Testmodus immer ja) */
export async function nachfragen(frage: string): Promise<boolean> {
  if (!inTauri) return true;
  const { ask } = await import('@tauri-apps/plugin-dialog');
  return ask(frage, { title: 'Spoolpop', kind: 'warning', okLabel: 'Ja', cancelLabel: 'Abbrechen' });
}

/** Vor dem Schließen des Fensters fragen, wenn `darf` nein sagt */
export async function beimSchliessen(darf: () => Promise<boolean>) {
  if (!inTauri) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().onCloseRequested(async (e) => {
    if (!(await darf())) e.preventDefault();
  });
}

// ------------------------------------------------------------ Teilen

/** Ein Stück nach dem Teilen (siehe Stueck in kern/src/teilen.rs) */
export interface Stueck {
  teil: number;
  abgetrennt: boolean;
  farbe: number;
  /** mm³ */
  volumen: number;
  einlage: boolean;
  /** Stift zum Zusammenstecken */
  stift: boolean;
}

export interface TeilenBericht {
  farbe: number;
  /** das abgetrennte Stück zuerst */
  stuecke: Stueck[];
  deckel: number;
  unsicher: number;
  einlagen: number;
  /** Stifte zum Zusammenstecken */
  stifte: number;
  hinweise: string[];
}

export interface TeilenAuftrag {
  teil: number;
  dreieck: number;
  /** Klickpunkt in Schwerpunktkoordinaten (Ecken in Baum-Reihenfolge) */
  punkt: number[];
  einlage_tiefe: number;
  /** Löcher und Stifte zum Zusammenstecken, wo Platz ist */
  stifte: boolean;
  /** Spiel zwischen Stift und Loch je Seite (mm) */
  spiel: number;
}

/** Antwort „FWT1“: Länge, JSON, dann das Modell */
function mitModell<T>(puffer: ArrayBuffer): { info: T; daten: ModellDaten } {
  const kennung = new TextDecoder().decode(new Uint8Array(puffer, 0, 4));
  if (kennung !== 'FWT1') throw new Error('Unbekannte Antwort vom Rechenkern');
  const laenge = new DataView(puffer).getUint32(4, true);
  const info = JSON.parse(new TextDecoder().decode(new Uint8Array(puffer, 8, laenge))) as T;
  return { info, daten: dekodieren(puffer, 8 + laenge) };
}

/** Trennt die Farbfläche am Klickpunkt ab. Der Rechenkern legt dafür einen neuen Stand an. */
export async function teilen(auftrag: TeilenAuftrag): Promise<{ stand: number; bericht: TeilenBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Teilen geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: TeilenBericht }>(alsPuffer(await invoke('teilen', { auftrag })));
  return { ...info, daten };
}

/** Markierten Bereich als eigenes Stück abtrennen (siehe BereichAuftrag in kern/src/teilen.rs) */
export interface BereichAuftrag {
  teil: number;
  dreiecke: number[];
  stifte: boolean;
  spiel: number;
}

export async function bereichAbtrennen(auftrag: BereichAuftrag): Promise<{ stand: number; bericht: TeilenBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Abtrennen geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: TeilenBericht }>(alsPuffer(await invoke('bereich_abtrennen', { auftrag })));
  return { ...info, daten };
}

// ------------------------------------------------------------ Schneiden

/** Ein Stück nach dem Schneiden (siehe Stueck in kern/src/schneiden.rs) */
export interface SchnittStueck {
  teil: number;
  /** 0 = unter der Ebene, 1 = darüber, 2 = Stift */
  seite: number;
  farbe: number;
  volumen: number;
  stift: boolean;
}

export interface SchneidenBericht {
  stuecke: SchnittStueck[];
  /** Zahl der Schnittflächen */
  flaechen: number;
  stifte: number;
  hinweise: string[];
}

export interface SchneidenAuftrag {
  teil: number;
  /** Punkt der Ebene in Koordinaten des Teils (mm) */
  punkt: number[];
  /** Normale der Ebene, zeigt zur Seite „oben“ */
  normale: number[];
  stifte: boolean;
  spiel: number;
  /** Nur an der Schleife um `punkt` trennen (Engstellen-Schnitt) */
  nur_hier?: boolean;
}

/** Ebener Querschnitt (siehe Querschnitt in kern/src/engstelle.rs), Teil-Koordinaten */
export interface Querschnitt {
  /** Mitte des Querschnitts (liegt in der Ebene) */
  punkt: number[];
  /** Normale, zeigt zum abgetrennten Stück */
  normale: number[];
  /** Schnittlinien; beim Engstellen-Schnitt zuerst der Außenrand, dann Löcher */
  linien: number[][][];
  /** mm² */
  flaeche: number;
  /** Durchmesser eines Kreises gleicher Fläche (mm) */
  durchmesser: number;
}

export interface EngstellenFund {
  schnitt: Querschnitt;
  /** Sinnvoller Bereich zum Verschieben (± mm) */
  spanne: number;
}

/** Sucht die schmalste Stelle zwischen Klickpunkt (Teil-Koordinaten) und dem Rest des Teils */
export async function engstelleSuchen(teil: number, dreieck: number, punkt: number[]): Promise<EngstellenFund> {
  if (!inTauri) throw new Error('Der Engstellen-Schnitt geht nur im Programm, nicht im Browser-Testmodus.');
  await abgleichen();
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<EngstellenFund>('engstelle_suchen', { suche: { teil, dreieck, punkt } });
}

/** Schnittlinien eines Teils an einer Ebene (Vorschau); `nurHier` = nur die Schleife um `punkt` */
export async function querschnitt(teil: number, punkt: number[], normale: number[], nurHier: boolean): Promise<Querschnitt> {
  if (!inTauri) throw new Error('Die Vorschau der Schnittlinie geht nur im Programm.');
  await abgleichen();
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<Querschnitt>('querschnitt', { teil, punkt, normale, nurHier });
}

/** Schneidet Teile an einer Ebene durch, je Teil ein Auftrag (neuer Stand im Rechenkern) */
export async function schneiden(auftraege: SchneidenAuftrag[]): Promise<{ stand: number; bericht: SchneidenBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Schneiden geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: SchneidenBericht }>(alsPuffer(await invoke('schneiden', { auftraege })));
  return { ...info, daten };
}

/** Freier Schnitt (siehe FreiAuftrag in kern/src/freischnitt.rs), Teil-Koordinaten */
export type FreiForm =
  | { art: 'linie'; richtung: number[]; punkte: number[][]; geschlossen: boolean }
  | { art: 'koerper'; koerper: number; versatz: number[] };

export interface FreiAuftrag {
  teil: number;
  form: FreiForm;
}

/** Schneidet frei: entlang einer Linie aus Punkten oder mit einem Körper als Form.
 *  Seite 0 der Stücke = in der Form (ausgestochen / im Körper), 1 = Rest. */
export async function freiSchneiden(auftraege: FreiAuftrag[], entfernen: number | null): Promise<{ stand: number; bericht: SchneidenBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Schneiden geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: SchneidenBericht }>(alsPuffer(await invoke('frei_schneiden', { auftraege, entfernen })));
  return { ...info, daten };
}

// ------------------------------------------------------------ Schichtweise reparieren

/** Ein geschlossener Umriss einer Schicht, von oben gesehen (siehe kern/src/schichtweise.rs) */
export interface Umriss {
  /** x, y in mm; Außenrand gegen den Uhrzeigersinn, Loch im Uhrzeigersinn */
  punkte: [number, number][];
  /** Filament je Kante (von punkte[i] nach punkte[i + 1]) */
  farben: number[];
}

export interface NeueSchicht {
  unten: number;
  oben: number;
  umrisse: Umriss[];
}

export interface SchichtenBericht {
  schichten: number;
  hinweise: string[];
}

/** Umrisse eines Teils in diesen Höhen (je Höhe eine Liste) */
export async function schichtUmrisse(teil: number, hoehen: number[]): Promise<Umriss[][]> {
  if (!inTauri) throw new Error('Schichtweise reparieren geht nur im Programm, nicht im Browser-Testmodus.');
  await abgleichen();
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<Umriss[][]>('schicht_umrisse', { teil, hoehen });
}

/** Geänderte Schichten eines Teils neu bauen (neuer Stand im Rechenkern) */
export async function schichtenErsetzen(teil: number, schichten: NeueSchicht[]): Promise<{ stand: number; bericht: SchichtenBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Schichtweise reparieren geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: SchichtenBericht }>(alsPuffer(await invoke('schichten_ersetzen', { auftrag: { teil, schichten } })));
  return { ...info, daten };
}

export interface AuslegenBericht {
  teile: number;
  gedreht: number;
  passt: boolean;
  hinweise: string[];
}

/** Legt alle Teile einer Platte zum Drucken aus (neuer Stand im Rechenkern) */
export async function auslegen(platte: number): Promise<{ stand: number; bericht: AuslegenBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Auslegen geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: AuslegenBericht }>(alsPuffer(await invoke('auslegen', { platte })));
  return { ...info, daten };
}

// ------------------------------------------------------------ Scanfarben

export interface ScanVorschau {
  /** Zusammengefasste Farben (#RRGGBB), nach Fläche absteigend */
  farben: string[];
  /** Flächenanteil je Farbe (Summe 1) */
  anteile: number[];
  /** Vorgeschlagenes Filament (1-basiert) je Farbe */
  slots: number[];
  /** Je Teil die Nummer der Farbe je Dreieck (255 = keine Scanfarbe) */
  zuordnung: Uint8Array[];
}

/** Fasst die Scanfarben auf `anzahl` Farben zusammen (nur Vorschau, ändert nichts) */
export async function scanfarbenVorschau(anzahl: number, flecken: number, dreiecke: number[]): Promise<ScanVorschau> {
  if (!inTauri) throw new Error('Scanfarben gehen nur im Programm.');
  await abgleichen();
  const { invoke } = await import('@tauri-apps/api/core');
  const puffer = alsPuffer(await invoke('scanfarben_vorschau', { anzahl, flecken }));
  if (new TextDecoder().decode(new Uint8Array(puffer, 0, 4)) !== 'FWF1') throw new Error('Unbekannte Antwort vom Rechenkern');
  const laenge = new DataView(puffer).getUint32(4, true);
  const info = JSON.parse(new TextDecoder().decode(new Uint8Array(puffer, 8, laenge))) as Omit<ScanVorschau, 'zuordnung'>;
  let pos = 8 + laenge;
  const zuordnung = dreiecke.map((n) => {
    const z = new Uint8Array(puffer, pos, n);
    pos += Math.ceil(n / 4) * 4;
    return z;
  });
  return { ...info, zuordnung };
}

export interface ScanAuftrag {
  anzahl: number;
  flecken: number;
  /** Filament (1-basiert) je Farbe */
  slots: number[];
  /** Filamente bekommen die Farben des Scans */
  angleichen: boolean;
  /** Palette: diese Filamente vorher auf die Plätze legen */
  filamente?: Palettenfilament[];
}

export interface ScanBericht {
  farben: number;
  dreiecke: number;
}

/** Färbt den Scan nach den zusammengefassten Farben (neuer Stand im Rechenkern) */
export async function scanfarbenAnwenden(auftrag: ScanAuftrag): Promise<{ stand: number; bericht: ScanBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Scanfarben gehen nur im Programm.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: ScanBericht }>(alsPuffer(await invoke('scanfarben_anwenden', { auftrag })));
  return { ...info, daten };
}

/** Ein Filament aus der Palette auf einem Platz (1-basiert) */
export interface Palettenfilament {
  platz: number;
  farbe: string;
  name: string;
  typ: string;
}

/** Palette: Filamentplätze mit Art und Farbe neu belegen (neuer Stand) */
export async function filamenteSetzen(liste: Palettenfilament[]): Promise<{ stand: number; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Filamente wählen geht nur im Programm.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number }>(alsPuffer(await invoke('filamente_setzen', { liste })));
  return { ...info, daten };
}

// ------------------------------------------------------------ Drucker

export interface DruckerInfo {
  id: string;
  name: string;
  bett: [number, number];
  hoehe: number;
}

/** Drucker im Rechenkern wählen (gilt für neu geladene Modelle und fürs Speichern) */
export async function druckerSetzen(id: string, aufteilung?: string): Promise<DruckerInfo | null> {
  if (!inTauri) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<DruckerInfo>('drucker_setzen', { id, aufteilung: aufteilung ?? null });
}

/** Geöffnetes Modell auf die Platte des gewählten Druckers umstellen (neuer Stand) */
export async function platteAnpassen(): Promise<{ stand: number; bericht: string; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Geht nur im Programm.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: string }>(alsPuffer(await invoke('platte_anpassen')));
  return { ...info, daten };
}

// ------------------------------------------------------------ Scan aufräumen

export interface ScanLoch {
  teil: number;
  /** Randpunkte der Reihe nach (Teil-Koordinaten) */
  punkte: [number, number, number][];
  /** mm */
  umfang: number;
  /** der offene Boden */
  unten: boolean;
  /** Dreiecke am Rand (zum Markieren) */
  dreiecke: number[];
}

export interface ScanBefund {
  kruemel: number;
  /** Je Teil die Dreiecke der Krümel */
  kruemel_dreiecke: number[][];
  loecher: ScanLoch[];
  /** Ränder, die sich nicht verfolgen lassen */
  wirr: number;
  zmin: number;
  zmax: number;
  /** Umriss ohne Krümel (Teil-Koordinaten) */
  lo: [number, number, number];
  hi: [number, number, number];
  boden_offen: boolean;
  /** steht auf einem mitgescannten Stück Tisch */
  tisch: boolean;
  /** Neigung der Bodenebene (Grad) */
  neigung: number;
  /** Bodenebene (Teil-Koordinaten); geschnitten wird so viele mm darüber, wie eingestellt */
  boden_punkt: [number, number, number];
  boden_normale: [number, number, number];
  /** mm über der Bodenebene */
  boden_vorschlag: number;
}

/** Was am Scan aufzuräumen ist (ändert nichts) */
export async function scanBefund(): Promise<ScanBefund> {
  if (!inTauri) throw new Error('Aufräumen geht nur im Programm.');
  await abgleichen();
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<ScanBefund>('scan_befund');
}

export interface AufraeumAuftrag {
  kruemel: boolean;
  loecher: boolean;
  /** Boden plan abschneiden, so viele mm über der Bodenebene; null = nicht */
  boden: number | null;
}

export interface AufraeumBericht {
  kruemel: number;
  loecher: number;
  /** Teile, in denen kleine Netzfehler gerichtet wurden (verdrehte, doppelte, lose Dreiecke) */
  geheilt: number;
  boden: boolean;
  tisch: boolean;
  /** Grad, um die der Scan gerade gestellt wurde */
  gedreht: number;
  hinweise: string[];
}

/** Räumt den Scan auf (neuer Stand im Rechenkern) */
export async function scanAufraeumen(auftrag: AufraeumAuftrag): Promise<{ stand: number; bericht: AufraeumBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Aufräumen geht nur im Programm.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: AufraeumBericht }>(alsPuffer(await invoke('scan_aufraeumen', { auftrag })));
  return { ...info, daten };
}

/** Rückgängig/Wiederholen über Teilen und Schneiden hinweg: dem Rechenkern sagen, welcher Stand gilt */
export async function standAktivieren(stand: number) {
  if (!inTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('stand_aktivieren', { stand });
}

/** Nur diese Stände (und den aktiven) im Rechenkern behalten, z. B. nach einer Vorführung */
export async function staendeBehalten(behalten: number[]) {
  if (!inTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('staende_behalten', { behalten });
}

// ------------------------------------------------------------ Formen

/** Ein geformtes Teil komplett an den Rechenkern geben (Format „FWG1“, siehe formKodieren) */
export async function formUebergeben(daten: Uint8Array) {
  if (!inTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('form_uebernehmen', daten);
}

export interface LoeschBericht {
  name: string;
  /** Das Objekt ist ganz weg (es war sein letztes Teil) */
  objekt_weg: boolean;
}

/** Löscht ein Teil (neuer Stand im Rechenkern) */
export interface VerschiebeBericht {
  objekt: string;
  teile: number;
  /** Tatsächlich hoch (+) oder runter (−) geschoben (mm, hält an der Platte an) */
  dz: number;
  /** Abstand der Unterseite zur Platte danach (mm) */
  ueber_platte: number;
}

/** Objekte verschieben: dx/dy über die Platte, dz hoch oder runter (neuer Stand) */
export async function objektVerschieben(objekte: number[], platte: number, dx: number, dy: number, dz = 0): Promise<{ stand: number; bericht: VerschiebeBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Verschieben geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: VerschiebeBericht }>(alsPuffer(await invoke('objekt_verschieben', { objekte, platte, dx, dy, dz })));
  return { ...info, daten };
}

export interface DrehBericht {
  objekt: string;
  teile: number;
  /** Maße nach dem Drehen in mm */
  masse: [number, number, number];
}

/** Objekte drehen oder kippen (Drehmatrix zeilenweise, neuer Stand) */
export async function objektDrehen(objekte: number[], platte: number, matrix: number[][]): Promise<{ stand: number; bericht: DrehBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Drehen geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: DrehBericht }>(alsPuffer(await invoke('objekt_drehen', { objekte, platte, matrix })));
  return { ...info, daten };
}

/** Größe von Objekten ändern: Faktor je Richtung, negativ = gespiegelt (neuer Stand) */
export async function objektSkalieren(objekte: number[], platte: number, faktor: [number, number, number]): Promise<{ stand: number; bericht: DrehBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Die Größe ändern geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: DrehBericht }>(alsPuffer(await invoke('objekt_skalieren', { objekte, platte, faktor })));
  return { ...info, daten };
}

export interface KopierBericht {
  objekt: string;
  /** Nummern der Kopien */
  objekte: number[];
  teile: number;
  /** neben den Originalen war kein Platz mehr auf der Platte */
  kein_platz: boolean;
}

export interface ZusammenfassBericht {
  objekt: string;
  objekt_nr: number;
  objekte: number;
  teile: number;
  hinweise: string[];
}

/** Objekte zu einem zusammenfassen: alle Teile gehören danach zum ersten gewählten (neuer Stand) */
export async function objekteZusammenfassen(objekte: number[], platte: number): Promise<{ stand: number; bericht: ZusammenfassBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Zusammenfassen geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: ZusammenfassBericht }>(alsPuffer(await invoke('objekte_zusammenfassen', { objekte, platte })));
  return { ...info, daten };
}

export interface AuseinanderBericht {
  objekte: number[];
  schweben: number;
  aus_stuecken: number;
}

/** Gegenstück zu Zusammenfassen: jedes Teil bzw. lose Stück wird ein eigenes Objekt (neuer Stand) */
export async function objekteAuseinandernehmen(objekte: number[], platte: number): Promise<{ stand: number; bericht: AuseinanderBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Auseinandernehmen geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: AuseinanderBericht }>(alsPuffer(await invoke('objekte_auseinandernehmen', { objekte, platte })));
  return { ...info, daten };
}

export interface VerschmelzBericht {
  objekt: string;
  teile: number;
  koerper: number;
  naht: number;
  dreiecke: number;
}

/** Verschmilzt die Teile der gewählten Objekte zu einem Körper ohne innere Wände (neuer Stand) */
export async function objekteVerschmelzen(objekte: number[], platte: number): Promise<{ stand: number; bericht: VerschmelzBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Verschmelzen geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: VerschmelzBericht }>(alsPuffer(await invoke('objekte_verschmelzen', { objekte, platte })));
  return { ...info, daten };
}

/** Objekte auf eine neue Platte legen (neuer Stand) */
export async function objekteAufNeuePlatte(objekte: number[], platte: number, teil?: number): Promise<{ stand: number; bericht: { platte: number; platten: number }; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: { platte: number; platten: number } }>(alsPuffer(await invoke('objekte_auf_neue_platte', { objekte, platte, teil: teil ?? null })));
  return { ...info, daten };
}

/** Objekte kopieren, die Kopien stehen daneben (neuer Stand) */
export async function objektKopieren(objekte: number[], platte: number): Promise<{ stand: number; bericht: KopierBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Kopieren geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: KopierBericht }>(alsPuffer(await invoke('objekt_kopieren', { objekte, platte })));
  return { ...info, daten };
}

/** Ganze Objekte löschen (neuer Stand) */
export async function objekteLoeschen(objekte: number[], platte: number): Promise<{ stand: number; bericht: LoeschBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Löschen geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: LoeschBericht }>(alsPuffer(await invoke('objekte_loeschen', { objekte, platte })));
  return { ...info, daten };
}

export interface AnordnenBericht {
  objekte: number;
  passt: boolean;
}

/** Alle Objekte der Platte nebeneinander anordnen (neuer Stand) */
export async function objekteAnordnen(platte: number): Promise<{ stand: number; bericht: AnordnenBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Anordnen geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: AnordnenBericht }>(alsPuffer(await invoke('objekte_anordnen', { platte })));
  return { ...info, daten };
}

export async function teilLoeschen(teil: number): Promise<{ stand: number; bericht: LoeschBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Löschen geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: LoeschBericht }>(alsPuffer(await invoke('teil_loeschen', { teil })));
  return { ...info, daten };
}

// ------------------------------------------------------------ Körper (Standardformen)

export interface KoerperAuftrag {
  name: string;
  /** Punkte in Druckplatten-Koordinaten */
  positionen: [number, number, number][];
  dreiecke: [number, number, number][];
  filament: number;
  /** Teil, an das der Körper angesetzt wird; null = eigenes Objekt */
  an_teil: number | null;
  platte: number;
}

export interface KoerperBericht {
  name: string;
  objekt: string;
  neues_objekt: boolean;
  teil: number;
}

/** Fügt eine Standardform als neues Teil hinzu (neuer Stand im Rechenkern) */
export async function koerperHinzufuegen(auftrag: KoerperAuftrag): Promise<{ stand: number; bericht: KoerperBericht; daten: ModellDaten }> {
  if (!inTauri) throw new Error('Körper hinzufügen geht nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  const { info, daten } = mitModell<{ stand: number; bericht: KoerperBericht }>(alsPuffer(await invoke('koerper_hinzufuegen', { auftrag })));
  return { ...info, daten };
}

// ------------------------------------------------------------ Fehlerbericht

export interface BerichtAuftrag {
  /** Dateiname ohne Endung */
  name: string;
  /** Name und Inhalt der Textdateien */
  texte: [string, string][];
  /** Bild der Ansicht („data:image/png;base64,…“) */
  bild: string | null;
  mit_modell: boolean;
  einstellungen: DruckWahl;
}

/** Packt den Fehlerbericht nach Dokumente\Spoolpop\Fehlerberichte (nichts wird verschickt). Gibt den Pfad zurück. */
export async function fehlerberichtSchreiben(auftrag: BerichtAuftrag): Promise<string> {
  if (!inTauri) throw new Error('Den Fehlerbericht gibt es nur im Programm, nicht im Browser-Testmodus.');
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('fehlerbericht_schreiben', { auftrag });
}
