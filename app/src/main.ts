import { kontextJetzt, kontextSetzen, protokoll, vorherigesProtokoll } from './mitschreiben.ts';
import * as THREE from 'three';
import { Ansicht, type Anzeige, type Treffer } from './ansicht.ts';
import { Vorfuehrung, zeigbar, zeigTitel } from './vorfuehrung.ts';
import { type Stand, TeilBemalung, Verlauf } from './bemalung.ts';
import { belegtePlaetze, FARBEN_MAX, freiePlaetze } from './plaetze.ts';
import {
  abgleichSetzen,
  bemalungUebergeben,
  bereichAbtrennen,
  beiAblegen,
  beimSchliessen,
  dateiWaehlen,
  engstelleSuchen,
  type DruckWahl,
  type EinstellungsWahl,
  type Gespeichert,
  imOrdnerZeigen,
  inBambuOeffnen,
  inTauri,
  imWeb,
  modellLaden,
  nachfragen,
  speichern,
  speicherzielWaehlen,
  auslegen,
  type AuslegenBericht,
  standAktivieren,
  staendeBehalten,
  startdatei,
  neuerOrt,
  schneiden,
  freiSchneiden,
  type SchneidenBericht,
  schichtUmrisse,
  schichtenErsetzen,
  scanfarbenAnwenden,
  filamenteSetzen,
  druckerSetzen,
  platteAnpassen,
  scanfarbenVorschau,
  type ScanVorschau,
  scanAufraeumen,
  scanBefund,
  type ScanBefund,
  formUebergeben,
  koerperHinzufuegen,
  objektVerschieben,
  objektDrehen,
  objektSkalieren,
  objektKopieren,
  objekteZusammenfassen,
  objekteAuseinandernehmen,
  objekteVerschmelzen,
  objekteAufNeuePlatte,
  objekteLoeschen,
  objekteAnordnen,
  teilLoeschen,
  teilen,
  type TeilenBericht,
  titelSetzen,
  beispielAblegen,
  sicherungSchreiben,
  sicherungFinden,
  sicherungLoeschen,
  quelleSetzen,
  fehlerberichtSchreiben,
} from './bruecke.ts';
import { berichtName, berichtText } from './protokoll.ts';
import { abgebrochenBei, oeffnetGerade } from './web/groesse.ts';
import { Entwurf, SCHNITT_FARBE, type SchnittArt, type Schnittebene, type Schnittvorschlag } from './entwurf.ts';
import { formKodieren, type Aenderung, type Formart } from './formen.ts';
import { flaechenVermessenNachUndNach, grenzenFuer, type Insel, inselnSuchen, inselnZuschlagen } from './inseln.ts';
import {
  farbwechselZaehlen,
  krumelGrenze,
  markenAuswaehlen,
  orteBuendeln,
  schichtPlan,
  type SchichtPlan,
  type Staerke,
  type Takt,
  type Wechselzahl,
} from './optimieren.ts';
import { kernZahl, MEHRKERN_AB, teilOptimierenMehrkern } from './optimierenMehrkern.ts';
import { breiteVorschlag, GLAETT_FAKTOR, raenderGlaetten } from './randglaetten.ts';
import { GROESSTES_MASS, KLEINSTES_MASS, koerperHoehe, koerperNetz, type KoerperArt, type KoerperMasse } from './koerper.ts';
import { fehlendeZeichen } from './textkoerper.ts';
import { DEJAVU_SANS_BOLD } from './schrift-dejavu.ts';
import { FORM_MAX, FORM_MIN, GROESSE_MAX, GROESSE_MIN, Maler, type Fuellweite, type Pinselform, type RingArt, type Schnittweise, type Werkzeug } from './malen.ts';
import { HUB_GRENZE, type HubRichtung } from './bereichwerkzeug.ts';
import { befundSatz, eherFlach, lageVon } from './diagnose.ts';
import type { Fuellart } from './fuellung.ts';
import type { Anlass, Reparatur, VorschlagArt } from './vorschlaege.ts';
import { SCHICHTEN_VON_HAND } from './beta.ts';
import { textseiteHtml } from './textseite.ts';
import type { Spitze } from './formwerkzeug.ts';
import { dekodieren, filamentAnzeigename, type ModellDaten } from './modell.ts';
import { Ansichtswuerfel } from './wuerfel.ts';
import { ModellCheck } from './modellcheck.ts';
import { ampel, gesamt, messen, type AmpelLage, type Licht, type Punktart } from './ampel.ts';
import type { Mangel } from './pruefung.ts';
import { blickrichtung, sichtproben, stellenText, zumAnmalen, type Stelle } from './pruefung.ts';
import { Schichtstapel } from './schichtstapel.ts';
import { symbol, symbolSetzen, type SymbolName } from './symbole.ts';
import { TIPP_BILD, TIPP_PFEIL } from './tipps.ts';
import { sparvorschlaege, SPUEL_GRAMM, type Sparbefund, type Sparvorschlag } from './sparvorschlag.ts';
import { aehnlichste, artVon, eintragVon, farbnameVon, kreisFuellung, PALETTE, type Filamentart, type Zuordnung } from './palette.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const ansicht = new Ansicht($('leinwand'));
const verlauf = new Verlauf();
let modell: ModellDaten | null = null;
/** Stand des Verlaufs beim Start einer Vorführung (hat sie etwas geändert?) */
let vorfuehrStand = 0;
/** Gab es vor der Vorführung schon eine Markierung? */
let vorfuehrMarkiert = false;
/** Vorher gewählte Farbe */
let vorfuehrFilament = 1;
/** Einstellungen vor der Vorführung (werden danach wiederhergestellt) */
let vorfuehrEinst: {
  umkehren: boolean;
  art: Formart;
  kneten: Knete;
  koerper: string;
  biegt: boolean;
  koerperOrt: boolean;
  schicht: number | null;
  schichtVonMaus: boolean;
  schichtStapel: boolean;
  magnet: boolean;
  ringArt: typeof maler.e.ringArt;
  nurFlaeche: boolean;
  randWelle: number;
} | null = null;
/** Einfach-Modus: welche Vorführung zu welcher Wahl gehört */
const WAHL_ZEIG: Record<string, string> = {
  anmalen: 'anmalen',
  glaetten: 'glaetten',
  ausbessern: 'ausbessern',
  malen: 'pinsel',
  fuellen: 'fuellen',
  radieren: 'radieren',
  kneten: 'formen',
  dazu: 'koerper',
  groesse: 'groesse',
  biegen: 'biegen',
  farbe: 'teilen',
  gerade: 'schneiden',
  duenn: 'engstelle',
  schichtansicht: 'schichtblick',
  schichtfarbe: 'ring',
  ohneams: 'farbwechsel',
  schichtschnitt: 'schichtschnitt',
  optimieren: 'optimieren',
};

/** „Zeig's mir“ (runder (i)-Knopf an den Werkzeugen): Hand und Stimme führen das Werkzeug am Modell vor */
const vorfuehrung = new Vorfuehrung({
  ansicht,
  buehne: $('haupt'),
  modellDa: () => !!modell,
  beispielOeffnen: () => beispielOeffnen(true),
  beschaeftigt: () => beschaeftigt,
  verlaufMarke: () => {
    check.schliessen();
    vorfuehrStand = verlauf.stand;
    vorfuehrMarkiert = maler.bereich.da;
    vorfuehrFilament = maler.e.filament;
    vorfuehrEinst = {
      umkehren: maler.e.umkehren,
      art: maler.form.e.art,
      kneten,
      koerper: JSON.stringify(maler.koerper.e),
      biegt: maler.biege.da,
      koerperOrt: !!maler.koerper.ort,
      schicht: schichtGewaehlt,
      schichtVonMaus,
      schichtStapel: stapel.aktiv,
      magnet: maler.bereich.magnet,
      ringArt: maler.e.ringArt,
      nurFlaeche: maler.e.nurFlaeche,
      randWelle: maler.e.randWelle,
    };
    // Die Hand umrandet eine freie Stelle, die Linie soll dabei nicht zu Farbrändern abbiegen
    maler.bereich.magnet = false;
    // Ring und Rand so zeigen, wie die Texte sie erklären
    maler.ringPunkteVergessen();
    maler.e.ringArt = 'waagerecht';
    maler.e.nurFlaeche = true;
    maler.e.randWelle = 8;
    // Die Schritte der Vorführung dürfen keine alten aus der Zurück-Liste verdrängen
    verlauf.ohneGrenze(true);
    return verlauf.position;
  },
  zurueckBis: async (marke) => {
    // offene Vorschauen der Vorführung (Vorschläge, Ausbessern, Schnitt, Körper, Nadeln) verwerfen, sonst bleibt „Zurück“ hängen
    if (reparatur) reparaturVerwerfen();
    entwurfVerwerfen();
    putzenSchliessen();
    if (!vorfuehrEinst?.koerperOrt && maler.koerper.ort) maler.koerper.verwerfen();
    if (!vorfuehrEinst?.biegt && maler.biege.da) maler.biege.verwerfen();
    if (!vorfuehrEinst?.schichtStapel && stapel.aktiv) stapel.schliessen();
    aufbauStoppen();
    for (let i = 0; i < 60 && verlauf.position > marke; i++) {
      const vor = verlauf.position;
      await rueckgaengig();
      if (verlauf.position === vor) break;
    }
    const allesZurueck = verlauf.position <= marke;
    // Die Schritte der Vorführung nicht zum Wiederholen anbieten
    if (verlauf.stand !== vorfuehrStand) verlauf.zukunftVerwerfen();
    verlauf.ohneGrenze(false);
    // Ihre Modell-Stände im Rechenkern freigeben, sonst verdrängen sie nach ein paar Vorführungen den echten Stand
    try {
      await staendeBehalten([...verlauf.standIds(), standId]);
    } catch (e) {
      console.warn('[Spoolpop] Stände aufräumen ging nicht:', e);
    }
    knoepfeZeigen();
    // Farbe, die vorher gewählt war (die Vorführung sucht sich rechts eine aus)
    if (modell && vorfuehrFilament >= 1 && vorfuehrFilament <= modell.kopf.filamente.length) maler.e.filament = vorfuehrFilament;
    // Einstellungen, die die Vorführung umgestellt hat (Kneten/Drücken, Körper-Form und -Größe)
    if (vorfuehrEinst) {
      maler.e.umkehren = vorfuehrEinst.umkehren;
      maler.bereich.magnet = vorfuehrEinst.magnet;
      maler.ringPunkteVergessen();
      maler.e.ringArt = vorfuehrEinst.ringArt;
      maler.e.nurFlaeche = vorfuehrEinst.nurFlaeche;
      maler.e.randWelle = vorfuehrEinst.randWelle;
      maler.form.e.art = vorfuehrEinst.art;
      kneten = vorfuehrEinst.kneten;
      Object.assign(maler.koerper.e, JSON.parse(vorfuehrEinst.koerper));
      koerperOptionenZeigen();
      schichtGewaehlt = vorfuehrEinst.schicht;
      schichtVonMaus = vorfuehrEinst.schichtVonMaus;
      schichtMarkeZeigen();
    }
    // Markierung, die erst die Vorführung angemalt hat, wieder weg
    if (!vorfuehrMarkiert && maler.bereich.da) maler.bereich.aufheben();
    malOptionenZeigen();
    // Meldungen aus der Vorführung („Repariert …“) gelten nicht mehr; ging das Zurücknehmen schief, bleibt der Grund stehen
    if (allesZurueck) meldung(null);
  },
  melden: (text) => meldung(text),
  fehlerMachen: (art, x, y) => fehlerMachen(art, x, y),
  einstellen: (was) => vorfuehrEinstellen(was),
  gruppeVon: (w) => (Object.keys(GRUPPEN) as Gruppe[]).find((g) => GRUPPEN[g].werkzeuge.includes(w as WerkzeugWahl)) ?? null,
  farbeBei: (x, y) => {
    const t = ansicht.treffer(x, y);
    return t ? maler.filamentBei(t) : null;
  },
  stapelZug: () => (stapel.aktiv ? stapel.zugFuerVorfuehrung(stapel.gewaehlt) : null),
});
let bemalung: TeilBemalung[] = [];
let platteNr = 0;
/** Stand des Verlaufs beim letzten Speichern */
let gespeichertBei = 0;
/** Nummer des Modell-Stands im Rechenkern (ändert sich beim Teilen) */
let standId = 0;
/** Läuft gerade eine Aktion im Rechenkern (Teilen, Stand wechseln)? */
let beschaeftigt = false;

const zahl = (n: number) => n.toLocaleString('de-DE');
/** Schichten-Ansicht: Höhe unter der Maus, gewählte Schicht beim Durchgehen (ab 1), wer gerade zeigt */
let schichtMausZ: number | null = null;
let schichtGewaehlt: number | null = null;
let schichtVonMaus = true;
/** Schichten → Trennen: Höhe des Schnitts unter der Maus */
let schnittMausZ: number | null = null;
/** Aufbau-Zeitraffer: läuft gerade (Startzeit, Startschicht) */
let aufbau: { start: number; von: number; raf: number } | null = null;
/** Beim Durchgehen nur bis zur gewählten Schicht zeigen */
let schichtBisHier = false;
/** Überhang-Ampel in der Gruppe Schichten */
let ueberhangAn = false;
const mm = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: n < 10 ? 1 : 0 })} mm`;

const maler = new Maler(ansicht, verlauf, {
  farbe: (f) => modell?.kopf.filamente[f - 1]?.farbe ?? '#c8c8c8',
  schichten,
  geaendert: () => {
    inselnVergessen();
    statistikZeigen();
    knoepfeZeigen();
    titelZeigen();
  },
  einstellungenGeaendert: () => {
    // „Farbe vom Modell nehmen“: nach dem Klick zurück zum Werkzeug davor
    if (pipetteZurueck && maler.e.werkzeug === 'pipette') {
      maler.werkzeugWaehlen(pipetteZurueck);
      pipetteZurueck = null;
    }
    malOptionenZeigen();
  },
  teilen: (t, punkt) => teilenBei(t, punkt),
  schnittVorschlagen: (v) => entwurfStarten(v),
  engstelle: (t) => engstelleBei(t),
  entwurfOffen: () => entwurf !== null,
  entwurfSchieben: (schritte, fein) => entwurf?.schiebenUm(schritte, fein, schichten()[1]),
  schnittHoehe: (z) => {
    if (entwurf) return;
    schnittMausZ = z;
    const text = z === null ? '' : `Schnitt bei ${z.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} mm Höhe`;
    if (z === null || !schichtSchnitt) $('schnitt-hoehe').textContent = text;
    schichtMarkeZeigen();
  },
  schichtUnterMaus: (z) => schichtMausZeigen(z),
  melden: (text) => meldung(text),
  gutMelden: (text) => gutMelden(text),
  geformt: () => {
    inselnVergessen();
    const a = ansicht.statistik();
    statistikZeigen(a);
    masseZeigen(a);
    knoepfeZeigen();
    titelZeigen();
  },
  bereichGeaendert: () => {
    bereichOptionenZeigen();
    // Schichten reparieren: „Angemalt: Schicht … bis …“ und der Knopf „Schichten zeigen“
    if (schichtRepAn && !stapel.aktiv) schichtRepZeigen();
  },
  koerperGeaendert: () => koerperOptionenZeigen(),
  biegenGeaendert: () => biegenOptionenZeigen(),
  freiGeaendert: () => freiOptionenZeigen(),
  schichtGeklickt: (t) => schichtRepKlick(t),
  objektVerschoben: (nr, dx, dy) => void objektVerschiebenJetzt(nr, dx, dy),
  zugObjekte: (nr) => zugObjekte(nr),
  objektGeklickt: (nr, n, mehr) => objektGeklickt(nr, n, mehr),
  messPunkt: (p, art) => messPunktSetzen(p, art),
  griffGezogen: (art, f, fertig) => griffGezogen(art, f, fertig),
  hoeheGezogen: (dz, fertig) => hoeheGezogen(dz, fertig),
});

/** Schichten reparieren: Stelle anmalen, Schichten im Modell zurechtziehen (Gruppe „Schichten“, Werkzeug „Reparieren“) */
const stapel = new Schichtstapel(ansicht, {
  schichtGrenzen: (nr) => schichtGrenzen(nr),
  schichtZahl: () => schichtZahl(ansicht.modellHoehe()),
  schichtBei: (z) => maler.schichtBei(z).nr,
  umrisse: async (teil, hoehen) => {
    // Geformtes und Gemaltes zuerst an den Rechenkern, sonst liest er den alten Umriss
    await aenderungenUebergeben();
    return schichtUmrisse(teil, hoehen);
  },
  geaendert: () => schichtRepZeigen(),
  melden: (text) => meldung(text),
});
maler.hand = {
  runter: (ev) => schichtRepAn && stapel.runter(ev),
  bewegen: (ev, drin) => schichtRepAn && stapel.bewegen(ev, drin),
  hoch: (ev) => stapel.hoch(ev),
};
/** Stand des Modells, als „Reparieren“ verlassen wurde (Änderungen bleiben nur, wenn das Modell gleich blieb) */
let schichtRepStand: number | null = null;

/**
 * Geformte Teile und neue Bemalung an den Rechenkern geben: vor jeder Rechnung dort
 * (Teilen, Schneiden, Scanfarben …) und vor dem Speichern. Ein geformtes Teil geht als
 * Ganzes hinüber, mit seiner Bemalung.
 */
async function aenderungenUebergeben() {
  // Eine laufende Vorschau beim Heben und ein laufendes Verbiegen gelten als übernommen
  maler.bereich.festmachen();
  maler.biege.festmachen();
  for (const tb of bemalung) {
    if (!tb.formOffen) continue;
    const stand = tb.formStand;
    const daten = formKodieren(tb);
    const gemalt = [...tb.geaendert];
    tb.geaendert.clear();
    try {
      await formUebergeben(daten);
    } catch (e) {
      for (const d of gemalt) tb.geaendert.add(d);
      throw e;
    }
    tb.formUebergeben = stand;
  }
  await bemalungUebergeben(bemalung);
}
abgleichSetzen(aenderungenUebergeben);

let meldungZeit = 0;

function meldung(text: string | null) {
  const m = $('meldung');
  window.clearTimeout(meldungZeit);
  m.classList.remove('ok');
  m.hidden = !text;
  m.textContent = text ?? '';
  if (text) protokoll.zeile('Meldung', text);
}
// Eine alte Absage gehört zum alten Werkzeug: Wer ein anderes wählt, soll sie nicht weiter lesen
document.addEventListener(
  'click',
  (e) => {
    const m = $('meldung');
    if (!m.hidden && !m.classList.contains('ok') && (e.target as HTMLElement).closest('.werkzeug')) meldung(null);
  },
  true,
);
$('meldung').addEventListener('click', (e) => {
  const m = $('meldung');
  const ziel = (e.target as HTMLElement).closest<HTMLElement>('[data-ordner]');
  if ((e.target as HTMLElement).closest('[data-aktion]') && meldungAktion) {
    const los = meldungAktion;
    meldungAktion = null;
    meldung(null);
    los();
  } else if (ziel) {
    imOrdnerZeigen(ziel.dataset.ordner!).catch((f) => meldung(String(f)));
  } else if (!m.classList.contains('ok') || (e.target as HTMLElement).closest('.zu')) {
    meldung(null);
  }
});

/** Grüne Meldung nach dem Speichern, mit Link zum Ordner und den Hinweisen des Rechenkerns */
function gespeichertMelden(g: Gespeichert) {
  const m = $('meldung');
  window.clearTimeout(meldungZeit);
  const was = g.programm ? `Gespeichert und mit ${escape(g.programm)} geöffnet:` : 'Gespeichert:';
  m.innerHTML = `<div class="zeile"><span>${was} <b>${escape(dateiname(g.pfad))}</b></span>
      <button class="link" data-ordner="${escape(g.pfad)}">${imWeb ? 'Teilen oder sichern' : 'Im Ordner zeigen'}</button>
      <button class="zu" title="Schließen">×</button></div>
    ${g.hinweise.map((h) => `<p class="klein">${escape(h)}</p>`).join('')}`;
  m.classList.add('ok');
  m.hidden = false;
  if (g.hinweise.length === 0) meldungZeit = window.setTimeout(() => meldung(null), 12000);
}

function laden(an: boolean, text = 'Lade …') {
  $('laden').hidden = !an;
  $('laden-text').textContent = text;
}

function dateiname(pfad: string) {
  return pfad.split(/[\\/]/).pop() ?? pfad;
}

const ungespeichert = () => modell !== null && verlauf.stand !== gespeichertBei;

async function aenderungenVerwerfen(): Promise<boolean> {
  if (!ungespeichert()) return true;
  return nachfragen('Die Bemalung ist noch nicht gespeichert. Trotzdem verwerfen?');
}

/** Öffnet eine Datei. `sicherung`: die Auto-Sicherung (sie bleibt liegen, bis gespeichert ist). true = geöffnet */
async function oeffnen(pfad: string, sicherung = false): Promise<boolean> {
  if (optimiertRechnet) {
    meldung('Optimieren rechnet noch. Erst abwarten oder abbrechen, dann öffnen.');
    return false;
  }
  // Ungespeichertes wird verworfen: dann auch seine Sicherung
  const verwirft = ungespeichert();
  if (!(await aenderungenVerwerfen())) return false;
  meldung(null);
  laden(true, `Lade ${dateiname(pfad)} …`);
  if (imWeb) oeffnetGerade(dateiname(pfad));
  try {
    const t0 = performance.now();
    const daten = dekodieren(await modellLaden(pfad));
    modell = daten;
    bemalung = daten.teile.map((t, i) => new TeilBemalung(i, t));
    standId = 0;
    teilenErgebnis = null;
    verlauf.leeren();
    gespeichertBei = verlauf.stand;
    maler.zuruecksetzen();
    platteNr = 0;
    plattenwahlFuellen();
    einstellungenVorbereiten();
    anzeigen();
    teilenErgebnisZeigen();
    knoepfeZeigen();
    putzenSchliessen();
    scanSchliessen();
    if (istScan()) void putzenOeffnen(true);
    else if (hatScanfarben()) scanOeffnen();
    await titelZeigen();
    console.info(`[Spoolpop] ${daten.kopf.name} in ${Math.round(performance.now() - t0)} ms geladen`);
    gesichertBei = verlauf.stand;
    if (!sicherung) zuletztMerken(pfad);
    if (!sicherung && verwirft) void sicherungLoeschen().catch(() => {});
    // Scans: „Scan aufräumen“ ist schon offen und sucht dasselbe
    // Ein buntes Modell färbt man meist Farbe für Farbe um, ein einfarbiges Fläche für Fläche
    maler.e.fuellArt = ansicht.statistik().flaeche.filter((x) => x > 0).length > 1 ? 'farbe' : 'kante';
    malOptionenZeigen();
    check.neuesModell(!istScan() && !vorfuehrung.laeuft);
    return true;
  } catch (e) {
    meldung(String(e instanceof Error ? e.message : e));
    return false;
  } finally {
    laden(false);
    // Erst nach dem ersten Bild: dabei braucht die Seite am meisten Speicher
    if (imWeb) window.setTimeout(() => oeffnetGerade(null), 1500);
  }
}
// Selbst geschlossen oder neu geladen ist kein Abbruch
if (imWeb) window.addEventListener('pagehide', () => oeffnetGerade(null));

/** Browser-Fassung: Wurde die Seite beim letzten Öffnen beendet, sagen, woran es wohl lag */
async function abbruchErklaeren() {
  const name = imWeb ? abgebrochenBei() : null;
  if (!name) return;
  while (fensterFertig) await new Promise((r) => setTimeout(r, 300));
  await fenster(
    'Das Modell war wohl zu groß',
    `<p>Beim Öffnen von <b>${escape(name)}</b> wurde die Seite beendet. Meist reicht dann der Speicher auf diesem Gerät nicht.</p>
     <p class="klein">Das hilft: andere Tabs und Apps schließen und noch einmal öffnen, das Modell vorher verkleinern (weniger Dreiecke) oder es am Computer öffnen.</p>`,
    [{ text: 'Verstanden', wert: 'ja', haupt: true }],
  );
}

// ------------------------------------------------------------ Auto-Sicherung
// Solange etwas ungespeichert ist, sichert das Programm alle zwei Minuten nach
// Dokumente\Spoolpop\Sicherung. Nach einem Absturz bietet es die Sicherung beim Start an.

/** Stand der letzten Sicherung (wie gespeichertBei) */
let gesichertBei = 0;
let sichertGerade = false;
let zeigerUnten = false;
window.addEventListener('pointerdown', () => (zeigerUnten = true), true);
for (const art of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(art, () => (zeigerUnten = false), true);
const SICHERN_MS = 2 * 60 * 1000;

async function sichernWennNoetig() {
  if (!inTauri || !modell || sichertGerade || beschaeftigt || zeigerUnten) return;
  if (!ungespeichert() || verlauf.stand === gesichertBei) return;
  // Eine laufende Vorschau (Heben, Neu füllen) oder gesteckte Nadeln nicht mittendrin festmachen
  const b = maler.bereich;
  if (b.hebtGerade || b.fuelltGerade || maler.biege.da || maler.form.aktiv) return;
  const stand = verlauf.stand;
  sichertGerade = true;
  try {
    await aenderungenUebergeben();
    await sicherungSchreiben(druckWahl());
    gesichertBei = stand;
  } catch (e) {
    console.warn('[Spoolpop] Sicherung ging nicht:', e);
  } finally {
    sichertGerade = false;
  }
}
window.setInterval(() => void sichernWennNoetig(), SICHERN_MS);
// iPad und iPhone beenden Seiten im Hintergrund ohne Vorwarnung: beim Weggehen gleich sichern
if (imWeb) document.addEventListener('visibilitychange', () => document.hidden && void sichernWennNoetig());

/** Beim Start: gibt es eine Sicherung, fragen, ob sie geöffnet werden soll. true = geöffnet */
async function sicherungAnbieten(): Promise<boolean> {
  const s = await sicherungFinden().catch(() => null);
  if (!s) return false;
  // Erst ein anderes offenes Fenster (Druckerwahl beim ersten Start) abwarten
  while (fensterFertig) await new Promise((r) => setTimeout(r, 300));
  const w = await fenster(
    'Sicherung gefunden',
    `<p>Beim letzten Mal wurde Spoolpop beendet, ohne dass alles gespeichert war. Es gibt eine Sicherung von <b>${escape(dateiname(s.quelle))}</b> (${zeitText(s.zeit * 1000)}).</p>
     <p class="klein">${imWeb ? 'Die Sicherung entsteht alle zwei Minuten und beim Verlassen von selbst' : 'Die Sicherung entsteht alle zwei Minuten von selbst'}, solange etwas ungespeichert ist.</p>`,
    [
      { text: 'Verwerfen', wert: 'weg' },
      { text: 'Sicherung öffnen', wert: 'ja', haupt: true },
    ],
  );
  if (w === 'weg') {
    await sicherungLoeschen().catch(() => {});
    return false;
  }
  if (w !== 'ja' || !(await oeffnen(s.datei, true))) return false;
  await quelleSetzen((await neuerOrt(s.quelle).catch(() => null)) ?? s.quelle).catch(() => {});
  // Noch nicht an einem festen Ort gespeichert
  gespeichertBei = -1;
  gesichertBei = verlauf.stand;
  await titelZeigen();
  gutMelden('Sicherung geöffnet. Bitte mit „Speichern unter …“ an einen festen Ort speichern.');
  return true;
}

/** „heute 18:42“, „gestern 9:05“, „8.12. 14:10“ */
function zeitText(ms: number): string {
  const d = new Date(ms);
  const jetzt = new Date();
  const uhr = d.toLocaleTimeString('de-DE', { hour: 'numeric', minute: '2-digit' });
  const tag = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const tage = Math.round((tag(jetzt) - tag(d)) / 86400000);
  if (tage === 0) return `heute ${uhr}`;
  if (tage === 1) return `gestern ${uhr}`;
  const datum = d.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric', ...(d.getFullYear() === jetzt.getFullYear() ? {} : { year: 'numeric' }) });
  return `${datum} ${uhr}`;
}

// ------------------------------------------------------------ Zuletzt geöffnet

interface ZuletztEintrag {
  pfad: string;
  zeit: number;
}
const ZULETZT_SCHLUESSEL = 'fw-zuletzt';
const ZULETZT_MAX = 8;

function zuletztLesen(): ZuletztEintrag[] {
  try {
    const l: unknown = JSON.parse(localStorage.getItem(ZULETZT_SCHLUESSEL) ?? '[]');
    return Array.isArray(l) ? l.filter((e): e is ZuletztEintrag => typeof e?.pfad === 'string' && typeof e?.zeit === 'number') : [];
  } catch {
    return [];
  }
}

function zuletztSchreiben(l: ZuletztEintrag[]) {
  try {
    localStorage.setItem(ZULETZT_SCHLUESSEL, JSON.stringify(l.slice(0, ZULETZT_MAX)));
  } catch {
    // voll oder gesperrt: dann eben ohne Liste
  }
  zuletztZeigen();
}

const gleicherPfad = (a: string, b: string) => a.replace(/\//g, '\\').toLowerCase() === b.replace(/\//g, '\\').toLowerCase();

function zuletztMerken(pfad: string) {
  if (/[\\/](Spoolpop|Tintiq|Farb-Werkstatt)[\\/]Sicherung[\\/]/i.test(pfad)) return;
  zuletztSchreiben([{ pfad, zeit: Date.now() }, ...zuletztLesen().filter((e) => !gleicherPfad(e.pfad, pfad))]);
}

function zuletztVergessen(pfad: string) {
  zuletztSchreiben(zuletztLesen().filter((e) => !gleicherPfad(e.pfad, pfad)));
}

function zuletztZeigen() {
  const l = zuletztLesen();
  const html = l
    .map((e) => {
      const name = dateiname(e.pfad);
      const ordner = e.pfad.slice(0, Math.max(0, e.pfad.length - name.length - 1));
      return `<button class="zuletzt-eintrag" data-zuletzt="${escape(e.pfad)}" title="${escape(e.pfad)}"><b>${escape(name)}</b><small>\u200e${escape(ordner)}\u200e</small><em>${escape(zeitText(e.zeit))}</em></button>`;
    })
    .join('');
  $('start-zuletzt').hidden = l.length === 0;
  $('zuletzt-knopf').hidden = l.length === 0;
  for (const ziel of document.querySelectorAll<HTMLElement>('.zuletzt-liste')) ziel.innerHTML = html;
  if (!l.length) $('zuletzt-menue').hidden = true;
}

/** Einträge aus dem früheren Ordner Dokumente\Tintiq zeigen auf Dokumente\Spoolpop (seit 0.9.13) */
async function zuletztUmziehen() {
  const alt = zuletztLesen();
  if (!alt.some((e) => /[\\/]Tintiq[\\/]/i.test(e.pfad))) return;
  const orte = new Map<string, string>();
  for (const { pfad } of alt) orte.set(pfad, (await neuerOrt(pfad)) ?? pfad);
  // Frisch lesen: inzwischen kann eine Datei dazugekommen sein
  zuletztSchreiben(zuletztLesen().map((e) => ({ ...e, pfad: orte.get(e.pfad) ?? e.pfad })));
}

async function zuletztOeffnen(pfad: string) {
  $('zuletzt-menue').hidden = true;
  if (!(await oeffnen(pfad)) && !modell) zuletztVergessen(pfad);
}

function zuletztMenueUmschalten() {
  const m = $('zuletzt-menue');
  if (!m.hidden) {
    m.hidden = true;
    return;
  }
  zuletztZeigen();
  const r = $('zuletzt-knopf').getBoundingClientRect();
  m.hidden = false;
  m.style.top = `${r.bottom + 6}px`;
  m.style.left = `${Math.max(8, r.right - m.offsetWidth)}px`;
}

async function titelZeigen() {
  if (!modell) return;
  await titelSetzen(`${ungespeichert() ? '• ' : ''}${modell.kopf.name} – Spoolpop`);
}

function plattenwahlFuellen() {
  if (!modell) return;
  const { platten, teile } = modell.kopf;
  const wahl = $<HTMLSelectElement>('platte');
  wahl.innerHTML = '';
  platten.forEach((p, i) => {
    const objekte = new Set(teile.filter((t) => t.platte === i).map((t) => t.objekt_nr)).size;
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = `${p.name} (${objekte} ${objekte === 1 ? 'Objekt' : 'Objekte'})`;
    wahl.appendChild(o);
  });
  wahl.value = String(platteNr);
  $('plattenwahl').hidden = platten.length < 2;
}

const QUELLEN = { bambu: 'Bambu-Projekt', '3mf': '3MF-Standard', stl: 'STL', scan: 'Scan' } as const;

function anzeigen(kameraBehalten = false) {
  if (!modell) return;
  entwurfVerwerfen();
  inselnVergessen();
  const k = modell.kopf;
  const anzeige = ansicht.zeige(
    modell,
    bemalung,
    platteNr,
    k.filamente.map((f) => f.farbe),
    kameraBehalten,
  );
  $('start').hidden = true;
  $('ansicht-werkzeuge').hidden = false;
  $('quelle').hidden = false;
  $('quelle').textContent = QUELLEN[k.quelle];
  statistikZeigen(anzeige);
  hinweiseZeigen(anzeige);
  $('auseinander-regler').hidden = !ansicht.mehrteilig;
  $('scan-oeffnen').hidden = scan !== null || putzen !== null || !hatScanfarben();
  $('putzen-oeffnen').hidden = scan !== null || putzen !== null || !istScan();
  if (scan) scanZeigen();
  if (putzen) putzenZeigen();
  masseZeigen(anzeige);
  maler.bereich.zeigen();
}

/** Größe und Zahl der Dreiecke (ändern sich auch beim Formen) */
function masseZeigen(a: Anzeige) {
  if (!modell) return;
  const g = a.groesse;
  $('datei').textContent = dreieckeZeigen() ? `${modell.kopf.name} · ${zahl(a.dreiecke)} Dreiecke` : modell.kopf.name;
  $('mass').textContent = `${g.x.toFixed(0)} × ${g.y.toFixed(0)} × ${g.z.toFixed(0)} mm`;
  $('dreiecke').textContent = `${zahl(a.dreiecke)} Dreiecke`;
  $('dreiecke').hidden = !dreieckeZeigen();
}

/** Dreiecke (Zahl, Netz) nur auf Wunsch: Haken „Dreiecke zeigen“ unter Ansehen */
function dreieckeZeigen() {
  return $<HTMLInputElement>('zeige-kanten').checked;
}

function statistikZeigen(a: Anzeige = ansicht.statistik()) {
  slotsZeigen(a);
  objekteZeigen(a);
  // Nach jeder Änderung an der Bemalung: Wechselplan (ohne AMS) neu, wenn er zu sehen ist
  farbwechselZeigen();
}

/** Auf- und zugeklappte Arten der Palette (rechts), wie zuletzt eingestellt */
const paletteOffen = new Map<string, boolean>();

/** „PLA Basic Jade White · Nr. 10100“, für Farben aus der Datei Name und Farbwert */
function farbText(f: { name: string; farbe: string; typ: string }): string {
  const e = eintragVon(f.name, f.farbe);
  return e ? `${e.art.kurz} ${e.farbe.name} · Nr. ${e.farbe.code}` : `${filamentAnzeigename(f)} ${f.farbe}`;
}

/** Beliebte Farben (PLA Basic, Bestellnummern): damit kommt man fast immer aus */
const BELIEBT = ['10100', '10101', '10103', '10800', '10200', '10300', '10400', '10501', '10603', '10601', '10700', '10203'];
/** „Alle Farben zeigen“ ist an */
let alleFarben = false;

function slotsZeigen(a: Anzeige) {
  if (!modell) return;
  const filamente = modell.kopf.filamente;
  const gesamt = a.flaeche.reduce((s, x) => s + x, 0) || 1;
  const benutzt = a.flaeche.filter((x) => x > 0).length;
  const plaetze = drucker.farben;
  $('belegt').textContent =
    `${benutzt} ${benutzt === 1 ? 'Farbe' : 'Farben'} im Modell` +
    (benutzt > plaetze ? ` · der Drucker kann ${plaetze} auf einmal${plaetze === 1 ? ' (Tipp: Drucken → Ohne AMS)' : ''}` : '');
  $('belegt').classList.toggle('warnen', benutzt > plaetze);
  // Rechts steht nur die Bambu-Palette (PLA und PETG). Welche Farbe auf welchen AMS-Platz kommt,
  // entscheidet Bambu Studio beim Drucken; die Plätze der Werkstatt sind nur intern.
  const gleich = (f: { name: string; farbe: string }, art: Filamentart, p: { farbe: string }) =>
    f.name === art.name && f.farbe.toLowerCase() === p.farbe.toLowerCase();
  const anteilText = (i: number) => {
    const x = a.flaeche[i] ?? 0;
    return x > 0 ? `, im Modell ${Math.max(1, Math.round((x / gesamt) * 100))} %` : '';
  };
  const kreis = (fuellung: string, titel: string, attr: string, platz: number) => {
    const im = platz > 0 && (a.flaeche[platz - 1] ?? 0) > 0;
    const an = platz > 0 && platz === maler.e.filament;
    return `<button class="palette-kreis ${an ? 'gewaehlt' : ''} ${im ? 'im-modell' : ''}" ${attr}${platz > 0 ? ` data-f="${platz}"` : ''} title="${escape(titel)}"><i style="background:${fuellung}"></i></button>`;
  };
  // Platz zu einer Palettenfarbe: zuerst einer, der im Modell benutzt wird
  const platzFuer = (art: Filamentart, p: { farbe: string }) => {
    let wahl = 0;
    filamente.forEach((f, i) => {
      if (!gleich(f, art, p)) return;
      if (!wahl || ((a.flaeche[i] ?? 0) > 0 && !((a.flaeche[wahl - 1] ?? 0) > 0))) wahl = i + 1;
    });
    return wahl;
  };
  const html: string[] = [];
  // Zuerst nur, was man meistens braucht: die Farben im Modell und zwölf beliebte
  const imModellListe = filamente.map((f, i) => ({ f, i })).filter(({ i }) => (a.flaeche[i] ?? 0) > 0);
  if (imModellListe.length) {
    html.push('<div class="ams-kopf">Im Modell</div><div class="palette-kreise">');
    for (const { f, i } of imModellListe) {
      const e = eintragVon(f.name, f.farbe);
      html.push(kreis(e ? kreisFuellung(e.farbe) : f.farbe, `${farbText(f)}${anteilText(i)}`, '', i + 1));
    }
    html.push('</div>');
  }
  html.push('<div class="ams-kopf">Beliebt</div><div class="palette-kreise">');
  const basic = PALETTE[0];
  for (const code of BELIEBT) {
    const fi = basic.farben.findIndex((p) => p.code === code);
    const p = basic.farben[fi];
    const platz = platzFuer(basic, p);
    html.push(kreis(p.farbe, `${basic.kurz} ${p.name} · Nr. ${p.code}${platz ? anteilText(platz - 1) : ''}`, `data-palette="0:${fi}"`, platz));
  }
  html.push(`</div><button class="chip alle-farben" id="alle-farben" aria-expanded="${alleFarben}">${alleFarben ? 'Weniger Farben' : 'Alle Farben zeigen'}</button>`);
  if (alleFarben) PALETTE.forEach((art, ai) => {
    const plaetzeDerArt = art.farben.map((p) => platzFuer(art, p));
    const imModell = plaetzeDerArt.some((pl) => pl > 0 && (a.flaeche[pl - 1] ?? 0) > 0);
    const gewaehlt = plaetzeDerArt.includes(maler.e.filament);
    // Aufgeklappt: PLA Basic, Arten im Modell und die der gewählten Farbe; was du auf- oder zuklappst, bleibt so
    const offen = paletteOffen.get(art.id) ?? (ai === 0 || imModell || gewaehlt);
    html.push(
      `<details class="palette-art" data-art-id="${art.id}" ${offen ? 'open' : ''}><summary>${escape(art.kurz)}${imModell ? '<i class="punkt-im-modell" title="Kommt im Modell vor"></i>' : ''}<small>${art.farben.length}</small></summary><div class="palette-kreise">`,
    );
    art.farben.forEach((p, fi) => {
      const platz = plaetzeDerArt[fi];
      html.push(kreis(kreisFuellung(p), `${art.kurz} ${p.name} · Nr. ${p.code}${platz ? anteilText(platz - 1) : ''}`, `data-palette="${ai}:${fi}"`, platz));
    });
    html.push('</div></details>');
  });
  $('slots').innerHTML = `${html.join('')}<div class="palette-gewaehlt"></div>`;
  letzteFlaeche = a.flaeche;
  gewaehlteFarbeZeigen();
}

let letzteFlaeche: number[] = [];

/** Gewählte Farbe mit Bestellnummer; kommt sie im Modell vor: überall gegen eine andere tauschen */
function gewaehlteFarbeZeigen() {
  const zeile = $('slots').querySelector<HTMLElement>('.palette-gewaehlt');
  if (!zeile || !modell) return;
  const g = maler.e.filament;
  const f = modell.kopf.filamente[g - 1];
  zeile.hidden = !f;
  if (!f) return;
  const e = eintragVon(f.name, f.farbe);
  const tauschen = (letzteFlaeche[g - 1] ?? 0) > 0;
  zeile.innerHTML = `<i style="background:${e ? kreisFuellung(e.farbe) : f.farbe}"></i><span>${escape(farbText(f))}</span>
    ${tauschen ? `<button class="chip" data-aendern="${g}" title="Diese Farbe im ganzen Modell gegen eine andere tauschen"><span></span>Überall tauschen</button>` : ''}`;
  zeile.querySelectorAll('[data-aendern]').forEach((k) => symbolSetzen(k, 'faerben', 14));
}

/** Plätze für die Farben eines Scans: frei von allem, was der Scan nicht ohnehin neu färbt */
function scanPlaetze(anzahl: number): number[] {
  return freiePlaetze(bemalung.filter((tb) => !tb.teil.scanfarben), anzahl) ?? Array.from({ length: anzahl }, (_, i) => i + 1);
}

/** Zusatz, wenn eine dieser Farben auch auf einer Platte liegt, die gerade nicht zu sehen ist */
function auchAnderePlatten(plaetze: number[]): boolean {
  const woanders = belegtePlaetze(bemalung.filter((tb) => tb.teil.kopf.platte !== platteNr));
  return plaetze.some((p) => woanders.has(p));
}

/** Farbe aus der Palette zum Malen wählen: schon im Modell → wählen, sonst einen freien Platz damit belegen */
async function farbeAusPalette(art: Filamentart, f: { name: string; farbe: string }) {
  if (!modell || beschaeftigt) return;
  const liste = modell.kopf.filamente;
  // Alle Platten zählen: die Statistik der Ansicht kennt nur die sichtbare
  const belegt = belegtePlaetze(bemalung);
  const passend = liste.map((_, i) => i).filter((i) => liste[i].name === art.name && liste[i].farbe.toLowerCase() === f.farbe.toLowerCase());
  const da = passend.find((i) => belegt.has(i + 1)) ?? passend[0];
  if (da !== undefined) {
    filamentWaehlen(da + 1);
    return;
  }
  // Frei ist ein Platz, den nichts im Modell benutzt, auch nicht auf einer anderen Platte
  const platz = freiePlaetze(bemalung, 1)?.[0];
  if (!platz) {
    meldung(`Mehr als ${FARBEN_MAX} Farben gehen nicht. Erst eine Farbe im Modell gegen eine andere tauschen.`);
    return;
  }
  await modellAendern(
    'Wähle Farbe …',
    () => filamenteSetzen([{ platz, farbe: f.farbe, name: art.name, typ: art.typ }]).then((r) => ({ ...r, bericht: null })),
    () => filamentWaehlen(platz),
    true,
  );
}

function objekteZeigen(a: Anzeige) {
  if (!modell) return;
  const farben = modell.kopf.filamente.map((f) => f.farbe);
  $('objektzahl').textContent = `(${a.objekte.length})`;
  objekteJetzt = a.objekte;
  $('objekte').innerHTML = a.objekte
    .map(
      (o) => `<button class="objekt" data-nr="${o.nr}" title="${zahl(o.dreiecke)} Dreiecke – klicken zum Heranholen">
        <span class="objname">${escape(o.name)}</span>
        <span class="punkte">${o.filamente.map((f) => `<i style="background:${farben[f - 1] ?? '#c8c8c8'}"></i>`).join('')}</span>
      </button>`,
    )
    .join('');
  drehenZeigen();
}

function hinweiseZeigen(a?: Anzeige) {
  const hinweise = [...(modell?.kopf.hinweise ?? [])];
  let passend = '';
  // Falsche Maßeinheit in der Datei (Zoll, Meter) oder einfach zu groß: gleich sagen, wie es weitergeht
  if (modell && a) {
    const [b, t] = modell.kopf.bett;
    const lang = Math.max(a.groesse.x, a.groesse.y, a.groesse.z);
    const knopf = (text: string) => `<button class="knopf" id="passend-machen" data-faktor="$F">${text}</button>`;
    const warnung = (text: string, faktor: number, k: string) =>
      `<div class="hinweis warnung">${escape(text)}</div>${knopf(k).replace('$F', String(faktor))}`;
    if (lang > 1.5 * Math.max(b, t))
      passend = warnung(`Das Modell ist ${zahl(Math.round(lang / 10))} cm groß und passt nicht auf die Druckplatte.`, passenderFaktor(a.groesse, b, t), 'Passend machen');
    else if (lang > 0 && lang < 3) passend = warnung(`Das Modell ist nur ${lang.toFixed(1).replace('.', ',')} mm groß.`, 50 / lang, 'Auf 5 cm vergrößern');
  }
  const unlesbar = bemalung.reduce((s, tb) => s + tb.unlesbar, 0);
  if (unlesbar > 0) {
    hinweise.push(
      `${zahl(unlesbar)} Dreiecke haben eine Bemalung, die Spoolpop nicht lesen kann. Sie bleiben beim Speichern unverändert, solange du dort nicht malst.`,
    );
  }
  $('modellhinweise').innerHTML = passend + hinweise.map((h) => `<div class="hinweis warnung">${escape(h)}</div>`).join('');
}

/** Verkleinern, bis das Modell mit etwas Luft auf die Platte und unter die Decke passt */
function passenderFaktor(g: { x: number; y: number; z: number }, bettX: number, bettY: number): number {
  return 0.8 * Math.min(bettX / g.x, bettY / g.y, (druckerHoehe ?? 250) / g.z);
}

$('modellhinweise').addEventListener('click', (e) => {
  const k = (e.target as HTMLElement).closest<HTMLElement>('#passend-machen');
  if (!k || !modell || beschaeftigt) return;
  const f = Number(k.dataset.faktor);
  const nrs = objekteJetzt.map((o) => o.nr);
  void modellAendern(
    'Ändere die Größe …',
    async () => {
      // Der Rechenkern ändert je Schritt höchstens auf das Hundertfache
      const schritt = (rest: number) => Math.min(100, Math.max(0.01, rest));
      let k = schritt(f);
      let rest = f / k;
      let r = await objektSkalieren(nrs, platteNr, [k, k, k]);
      while (Math.abs(rest - 1) > 1e-9) {
        k = schritt(rest);
        rest /= k;
        r = await objektSkalieren(nrs, platteNr, [k, k, k]);
      }
      return r;
    },
    (b) => gutMelden(`Jetzt ist das Modell ${b.masse.map(zahlMm).join(' × ')} mm groß. „Zurück“ nimmt es zurück.`),
    true,
  ).then(() => ansicht.blick('iso'));
});

function escape(t: string) {
  return t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

// ------------------------------------------------------------ Malen

/** Tooltips der Kneten-Arten */
const FORMART_HINWEIS: Record<Formart, string> = {
  ziehen: 'Hebt die Fläche unter dem Pinsel an oder drückt sie hinein (Umschalt). Mehrmals darüberfahren verstärkt, die Farben bleiben, wo sie sind.',
  greifen: 'Packt die Fläche unter dem Pinsel und zieht sie mit der Maus mit (Nase, Ohren, Kinn). Für eine andere Richtung erst die Ansicht drehen.',
  gummi: 'Wie ein Stück Gummi: Anklicken und ziehen, die Umgebung geht weich mit. Für große, sanfte Änderungen (Bauch, Kopf, Rücken).',
  glaetten: 'Gleicht Beulen, Rillen und Scan-Rauschen aus. Mehrmals darüberfahren macht es glatter.',
};

/** Ein Satz je Kneten-Art (oben unter den Werkzeugen) */
const FORMART_SATZ: Record<Formart, string> = {
  ziehen: 'Über die Fläche streichen hebt sie an.',
  greifen: 'Fläche packen und mit der Maus mitziehen.',
  gummi: 'Anklicken und ziehen, die Umgebung geht weich mit wie Gummi.',
  glaetten: 'Darüberstreichen glättet Beulen und Rillen.',
};

/** Ein Satz je Werkzeug, oben unter den Werkzeugen. Tasten stehen nur im Tooltip der Knöpfe. */
function werkzeugSatz(): string {
  const e = maler.e;
  switch (aktivesWerkzeug()) {
    case 'ansicht':
      if (!maler.drehpunktWaehlen && !werkstattReparieren && gezeigteGruppe === 'oeffnen')
        return modell ? 'Ein anderes Modell, einen Scan oder das Übungs-Beispiel öffnen.' : 'Öffne ein Modell oder einen Scan, oder übe mit dem Beispiel-Pilz.';
      if (!maler.drehpunktWaehlen && !werkstattReparieren && gezeigteGruppe === 'drucken')
        return 'Wenn alles passt, gibt „Bambu Studio“ das Modell an den Drucker. Vorher kannst du es prüfen. Unter „Mehr“ kannst du Farbwechsel sparen oder ohne AMS drucken.';
      return maler.drehpunktWaehlen
        ? 'Jetzt die Stelle am Modell anklicken, um die sich die Ansicht drehen soll.'
        : 'Links oder mit der mittleren Taste ziehen dreht, rechts ziehen verschiebt, das Rad zoomt.';
    case 'objekt':
      if (maler.flachLegen) return 'Jetzt die Fläche anklicken, die unten auf der Platte liegen soll.';
      if (papierkorb) return 'Jetzt jedes Stück anklicken, das weg soll. Danach „Fertig“ oder Esc.';
      if (objektArt === 'drehen') return 'Objekt anklicken, dann hier unten drehen, kippen oder eine Fläche nach unten legen.';
      if (objektArt === 'groesse') return 'Objekt anklicken, dann an den bunten Griffen ziehen oder die Größe eintippen.';
      return 'Objekt anklicken und über die Platte ziehen, am gelben Griff darüber hoch oder runter. Strg+Klick wählt mehrere.';
    case 'messen':
      return ansicht.fangWahl.an
        ? 'Zwei Punkte am Modell anklicken, der Abstand steht dazwischen. Ecken und Kanten rasten ein.'
        : 'Zwei Punkte am Modell anklicken, der Abstand steht dazwischen.';
    case 'schichtblick':
      return 'So baut der Drucker das Modell auf. Die Schicht unter der Maus leuchtet in ihren Druckfarben, der Regler geht Schicht für Schicht durch.';
    case 'ring':
      if (maler.e.ringArt !== 'waagerecht') {
        const { gesetzt, noetig } = maler.ringPunktStand;
        const was = maler.e.ringArt === 'schraeg' ? 'Drei Punkte rund ums Modell anklicken, wo das schräge Band liegen soll' : 'Zwei Punkte quer über die Stelle klicken, wo die Streifen hin sollen';
        return gesetzt ? `${was}: Punkt ${gesetzt + 1} von ${noetig}.` : `${was}.`;
      }
      return maler.e.nurFlaeche ? 'Klick färbt die Schichten unter der Maus auf dieser Farbfläche, Ziehen färbt weitere.' : 'Klick färbt die Schichten unter der Maus rundherum, Ziehen färbt weitere.';
    case 'farbwechsel':
      return 'Ohne AMS: Farbe wählen und aufs Modell klicken. Ab dieser Schicht wird alles bis oben so gedruckt, der Drucker hält dort zum Wechseln an.';
    case 'schichtschnitt':
      return 'Klick aufs Modell schneidet genau zwischen zwei Schichten.';
    case 'optimieren':
      return 'Spart Farbwechsel beim Drucken: Ränder auf eine Schicht legen, Farbkrümel weg. Erst ansehen, dann übernehmen.';
    case 'randgerade':
      if (maler.randPunktGesetzt) return 'Jetzt am selben Farbrand das Ende anklicken. Die Linie zeigt, wie der Rand danach läuft. Esc fängt neu an.';
      return maler.randAenderbar
        ? 'Fertig. Unten kannst du die Linie noch ruhiger oder genauer machen, oder den nächsten Rand anklicken.'
        : 'Klick auf den Anfang eines welligen Farbrands, genau auf die Grenze zwischen zwei Farben. Die Rundung bleibt, die Wellen verschwinden.';
    case 'randglatt':
      return 'Macht aus zackigen Farbrändern glatte Linien, im ganzen Modell auf einmal. Erst ansehen, dann übernehmen.';
    case 'schichtreparatur':
      return stapel.aktiv
        ? 'Einen hellen Umriss packen und dahin ziehen, wo er hingehört. Die Schichten dazwischen gehen mit. Über einer Ecke kurz warten zeigt eine Spurlinie.'
        : 'Male die Stelle mit dem Fehler an, zum Beispiel eine Beule. Dann „Schichten zeigen“.';
    case 'pinsel':
      return e.umkehren ? 'Über das Modell ziehen radiert die Farbe weg.' : 'Über das Modell ziehen malt mit der Farbe von rechts. Rechtsklick nimmt eine Farbe vom Modell.';
    case 'fuellen':
      return e.umkehren
        ? 'Klick setzt die Fläche, die beim Darüberfahren aufleuchtet, auf die Grundfarbe zurück.'
        : e.fuellArt === 'teil'
          ? 'Ein Klick färbt das ganze Teil in einer Farbe.'
          : e.fuellArt === 'farbe'
            ? 'Ein Klick färbt alles um, was hier zusammenhängt und dieselbe Farbe hat.'
            : 'Ein Klick färbt die Fläche bis zur nächsten Kante. Wird es zu wenig, nimm „Gleiche Farbe“ oder „Ganzes Teil“.';
    case 'formen':
      return maler.form.e.art === 'ziehen' && e.umkehren ? 'Über die Fläche streichen drückt sie hinein.' : FORMART_SATZ[maler.form.e.art];
    case 'koerper':
      return 'Form wählen, dann aufs Modell oder auf die Platte klicken. Anfassen und ziehen verschiebt sie.';
    case 'biegen':
      return 'Klick steckt Nadeln. Zieh an einer, das Modell biegt sich, die anderen halten fest.';
    case 'bereich': {
      const b = maler.bereich;
      if (b.entwurf > 0) return b.entwurf >= 3 ? 'Weiter rund um die Stelle klicken, zum Schluss auf den ersten Punkt. Rechtsklick: letzter Punkt zurück. Raute mitten auf einer Linie ziehen: Linie wird rund.' : 'Weiter rund um die Stelle klicken. Rechtsklick: letzter Punkt zurück. Raute mitten auf einer Linie ziehen: Linie wird rund.';
      if (!b.da)
        return 'Punkte rund um eine Stelle aufs Modell klicken, zum Schluss wieder auf den ersten. Die Linie folgt von selbst den Farbgrenzen.';
      if (bereichAktion === 'fuellen')
        return b.stempelAn ? 'Auf eine heile Stelle klicken, die hierher übertragen wird. Dann „Übernehmen“.' : 'Die Stelle ist neu gefüllt. Passt die Art, dann „Übernehmen“.';
      if (bereichAktion === 'heben') return 'Regler nach rechts zieht den Bereich heraus, nach links drückt er ihn hinein.';
      if (bereichAktion === 'abtrennen') return 'Stecken oder Kleben wählen, dann „Jetzt abtrennen“.';
      return 'Was soll mit dem markierten Bereich passieren? Neue Klicks aufs Modell markieren neu.';
    }
    case 'teilen':
      return 'Klick auf eine Farbfläche trennt sie als eigenes Stück ab.';
    case 'schneiden':
      if (e.schnittweise === 'frei') {
        const f = maler.frei;
        return !f.punkte.length
          ? 'Punkte setzen, auch neben dem Modell. Geschnitten wird gerade in Blickrichtung durchs ganze Modell.'
          : f.geschlossen
            ? 'Ausstechform fertig. Punkte ziehen, dann „Schneiden“.'
            : f.punkte.length >= 3
              ? 'Weitere Punkte setzen, oder auf den ersten klicken für eine Ausstechform. Dann „Schneiden“.'
              : 'Weitere Punkte setzen, dann „Schneiden“.';
      }
      if (e.schnittweise === 'koerper')
        return maler.frei.form ? 'Passt die Form? Dann „Schneiden“.' : 'Klick auf einen Körper, der als Form dient (Würfel, Zylinder, Kugel, Kegel).';
      return e.schnittweise === 'engstelle'
        ? 'Klick auf ein Stück (Ohr, Kopf, Ast), geschnitten wird an seiner dünnsten Stelle.'
        : e.schnittweise === 'linie'
          ? 'Eine Linie übers Modell ziehen, entlang der Linie wird geschnitten.'
          : 'Klick aufs Modell schneidet waagerecht in dieser Höhe.';
    default:
      return 'Klick aufs Modell nimmt seine Farbe.';
  }
}

const FORM_HINWEIS: Record<Pinselform, string> = {
  kreis: 'Malt nur die Seite, auf die du schaust.',
  quadrat: 'Eckiger Pinsel: auf dem Bildschirm ein Quadrat, gerade zur Ansicht ausgerichtet. Malt nur die Seite, auf die du schaust.',
  kugel: 'Malt alles in der Kugel, auch Rückseiten dünner Wände.',
  dreieck: 'Färbt ganze Dreiecke des Modells, ohne sie zu teilen.',
};

/** Düse für Schichten (Werkstatt): 0 = wie in den Druckeinstellungen, sonst mm; die Schicht ist halb so dick */
let duese = (() => {
  try {
    const d = Number(localStorage.getItem('fw-duese'));
    return [0.2, 0.4, 0.6, 0.8].includes(d) ? d : 0;
  } catch {
    return 0;
  }
})();

/** Schichthöhen [erste, weitere]: Einfach immer 0,2 mm, Werkstatt nach gewählter Düse oder den Druckeinstellungen */
function schichten(): [number, number] {
  if (modus === 'einfach') return [0.2, 0.2];
  if (duese > 0) return [duese / 2, duese / 2];
  return schichtenEingestellt();
}
function schichtenEingestellt(): [number, number] {
  const k = modell?.kopf;
  if (!k) return [0.2, 0.2];
  return einstellungsWahl() === 'datei' && k.schichten_datei ? k.schichten_datei : k.schichten_grund;
}

const groesseZuRegler = (g: number, min = GROESSE_MIN, max = GROESSE_MAX) => Math.round((Math.log(g / min) / Math.log(max / min)) * 1000);
const reglerZuGroesse = (v: number, min = GROESSE_MIN, max = GROESSE_MAX) => Math.round(min * (max / min) ** (v / 1000) * 10) / 10;

// ------------------------------------------------------------ Werkzeug-Gruppen (Werkstatt)

/**
 * Sechs Aufgaben in der Leiste (seit 0.9.17, eine Oberfläche für alle): Öffnen, Reparieren, Färben, Formen,
 * Teilen (intern 'trennen'), Drucken. „ansehen“ ist keine Aufgabe, sondern die Knöpfe über dem Modell
 * (Drehen, Messen, Schichten), die immer da sind. Ein Werkzeug darf in mehreren Aufgaben stehen (Umranden).
 */
type Gruppe = 'ansehen' | 'oeffnen' | 'faerben' | 'formen' | 'trennen' | 'drucken';
const GRUPPEN: Record<Gruppe, { titel: string; werkzeuge: WerkzeugWahl[]; aktionen?: string[] }> = {
  ansehen: { titel: 'Ansehen', werkzeuge: ['ansicht', 'messen', 'schichtblick'] },
  oeffnen: { titel: 'Öffnen', werkzeuge: [], aktionen: ['modell', 'scan', 'beispiel', 'rundgang'] },
  faerben: { titel: 'Färben', werkzeuge: ['pinsel', 'fuellen', 'bereich', 'ring', 'randgerade', 'randglatt'] },
  formen: { titel: 'Formen', werkzeuge: ['formen', 'koerper', 'biegen', 'bereich', 'objekt'] },
  // Schichten von Hand ziehen ist in der Beta aus (SCHICHTEN_VON_HAND): ohne Eintrag hier bleibt der Knopf versteckt
  trennen: { titel: 'Teilen', werkzeuge: ['teilen', 'schneiden', 'schichtschnitt', 'bereich', ...(SCHICHTEN_VON_HAND ? (['schichtreparatur'] as const) : [])] },
  drucken: { titel: 'Drucken', werkzeuge: ['optimieren', 'farbwechsel'], aktionen: ['drucker', 'pruefen', 'bambu'] },
};
/** Reihenfolge der Knöpfe je Aufgabe (Werkzeuge und Aktionen gemischt) */
const REIHE: Partial<Record<Gruppe, string[]>> = {
  formen: ['formen', 'koerper', 'biegen', 'objekt', 'bereich'],
  trennen: ['teilen', 'schneiden', 'schichtschnitt', 'bereich'],
  drucken: ['drucker', 'optimieren', 'farbwechsel', 'pruefen', 'bambu'],
};
/** Steht hinter „Mehr“: braucht man selten, zuerst sieht man nur die zwei oder drei wichtigsten */
const UNTER_MEHR: Partial<Record<Gruppe, string[]>> = {
  faerben: ['ring', 'randgerade', 'randglatt'],
  formen: ['biegen', 'bereich'],
  trennen: ['schichtschnitt', 'bereich', 'schichtreparatur'],
  drucken: ['optimieren', 'farbwechsel'],
};
/** Aufgaben, bei denen „Mehr“ gerade offen ist */
const mehrOffen = new Set<Gruppe>();
/** Gruppen in der Leiste: die Aufgaben und „Reparieren“ (zeigt die Wahlen wie im Einfach-Modus) */
type LeistenGruppe = Gruppe | 'reparieren';
/** Die Aufgabe, deren Knöpfe gerade oben stehen (bleibt, wenn man über dem Modell auf Drehen oder Messen geht) */
let gezeigteGruppe: Gruppe = 'oeffnen';
/** Werkstatt-Gruppe „Reparieren“ ist offen */
let werkstattReparieren = false;
/** Zuletzt benutztes Werkzeug je Gruppe (ein Klick auf die Gruppe nimmt es wieder) */
const letztesJeGruppe: Partial<Record<Gruppe, WerkzeugWahl>> = {};

/** Das Werkzeug, das in der Leiste leuchtet (Pipette ist ein Rechtsklick) */
function aktivesWerkzeug(): WerkzeugWahl {
  const w = maler.e.werkzeug;
  if (schichtRepAn && (w === 'ansicht' || (w === 'formen' && maler.form.markieren))) return 'schichtreparatur';
  if (w === 'ansicht')
    return maler.messen
      ? 'messen'
      : maler.objekteZiehen
        ? 'objekt'
        : maler.schichtZeigen
          ? 'schichtblick'
          : optimierenAn
            ? optArt === 'raender'
              ? 'randglatt'
              : 'optimieren'
            : 'ansicht';
  if (w === 'schneiden' && schichtSchnitt) return 'schichtschnitt';
  if (w === 'ring' && maler.e.abHier) return 'farbwechsel';
  if (w === 'pipette') return 'pinsel';
  return w;
}

/** Ist die Gruppe bzw. Aufgabe „Schichten“ offen? Dann zeigt das Modell seine Druckschichten. */
function schichtenOffen(): boolean {
  if (!modell) return false;
  if (modus === 'einfach') return aufgabe === 'schichten';
  if (werkstattReparieren) return false;
  // Die Druckschichten erscheinen bei allem, was mit Schichten arbeitet
  const w = aktivesWerkzeug();
  // „Ränder glätten“ bewusst nicht: die Schichtlinien machen das Bild dort nur unruhig
  return w === 'schichtblick' || w === 'ring' || w === 'farbwechsel' || w === 'schichtschnitt' || w === 'optimieren' || w === 'schichtreparatur';
}
function gruppeVon(w: WerkzeugWahl): Gruppe {
  // Steht das Werkzeug auch in der gerade gezeigten Aufgabe (Umranden), bleibt es dort
  if (GRUPPEN[gezeigteGruppe].werkzeuge.includes(w)) return gezeigteGruppe;
  return (Object.keys(GRUPPEN) as Gruppe[]).find((g) => GRUPPEN[g].werkzeuge.includes(w)) ?? 'ansehen';
}
function gruppeWaehlen(g: LeistenGruppe) {
  if (g === 'reparieren') {
    reparierenOeffnen();
    return;
  }
  reparierenVerlassen();
  gezeigteGruppe = g;
  const w = letztesJeGruppe[g] ?? GRUPPEN[g].werkzeuge[0];
  // Öffnen hat nur Aktionen, Drucken fängt ohne Werkzeug an: dann einfach die Ansicht
  if (g === 'oeffnen' || (g === 'drucken' && !letztesJeGruppe[g]) || !w) werkzeugWaehlen('ansicht');
  else werkzeugWaehlen(w);
}
/** Gruppenfarbe fürs Aussehen (tintiq.css): body[data-farbe] = angezeigte Gruppe bzw. Aufgabe */
function farbeSetzen() {
  const einfach = document.body.classList.contains('einfach');
  const an = document.querySelector<HTMLElement>(einfach ? '.leiste [data-aufgabe].an' : '.leiste [data-gruppe].an');
  // Öffnen und Drucken haben die Grundfarbe Blau
  const f = an?.dataset.aufgabe ?? an?.dataset.gruppe ?? '';
  if (document.body.dataset.farbe !== f) document.body.dataset.farbe = f;
}

function gruppenZeigen() {
  if (werkstattReparieren) reparierenPruefen();
  const aktiv = aktivesWerkzeug();
  // Drehen, Messen und Schichten zeigen (über dem Modell) lassen die Aufgabe oben stehen
  const g0 = gruppeVon(aktiv);
  if (g0 !== 'ansehen') gezeigteGruppe = g0;
  const g = gezeigteGruppe;
  const zeigt: LeistenGruppe = werkstattReparieren ? 'reparieren' : g;
  if (!werkstattReparieren && g0 === g) letztesJeGruppe[g] = aktiv;
  document.querySelectorAll<HTMLButtonElement>('[data-gruppe]').forEach((b) => b.classList.toggle('an', b.dataset.gruppe === zeigt));
  $('gruppe-titel').textContent = werkstattReparieren ? 'Reparieren' : GRUPPEN[g].titel;
  const reihe = REIHE[g] ?? [...(GRUPPEN[g].aktionen ?? []), ...GRUPPEN[g].werkzeuge];
  const selten = UNTER_MEHR[g] ?? [];
  // Das Werkzeug in der Hand bleibt immer zu sehen
  const versteckt = (x: string) => !mehrOffen.has(g) && x !== aktiv && selten.includes(x);
  const mehr = $('werkzeug-mehr');
  mehr.hidden = !selten.length;
  mehr.style.order = '99';
  mehr.setAttribute('aria-expanded', String(mehrOffen.has(g)));
  mehr.querySelector('span')!.textContent = mehrOffen.has(g) ? '▴' : '▾';
  mehr.querySelector('small')!.textContent = mehrOffen.has(g) ? 'Weniger' : 'Mehr';
  document.querySelectorAll<HTMLButtonElement>('#werkzeug-reihe [data-werkzeug]').forEach((b) => {
    const ww = b.dataset.werkzeug as WerkzeugWahl;
    b.hidden = !GRUPPEN[g].werkzeuge.includes(ww) || versteckt(ww);
    b.style.order = String(reihe.indexOf(ww));
    b.classList.toggle('an', ww === aktiv);
  });
  document.querySelectorAll<HTMLButtonElement>('#werkzeug-reihe [data-aktion]').forEach((b) => {
    b.hidden = !(GRUPPEN[g].aktionen ?? []).includes(b.dataset.aktion!);
    b.style.order = String(reihe.indexOf(b.dataset.aktion!));
  });
  document.querySelectorAll<HTMLButtonElement>('.immer-da [data-werkzeug]').forEach((b) => b.classList.toggle('an', b.dataset.werkzeug === aktiv));
  farbeSetzen();
}

function malOptionenZeigen() {
  const e = maler.e;
  const w = e.werkzeug;
  $('malen').hidden = w === 'ansicht' || schichtRepAn;
  $('opt-ansicht').hidden = aktivesWerkzeug() !== 'ansicht';
  messenZeigen();
  schichtenZeigen();
  drehenZeigen();
  gruppenZeigen();

  const f = modell?.kopf.filamente[e.filament - 1];
  $('gewaehlt').innerHTML = f
    ? `<div class="farbfeld" style="background:${f.farbe}"></div><div>${escape(farbText(f))}<small>rechts eine andere wählen</small></div>`
    : '';
  $('gewaehlt').hidden = w === 'biegen' || w === 'pipette' || w === 'teilen' || w === 'schneiden' || w === 'formen' || w === 'randgerade' || (w === 'bereich' && !maler.bereich.da);
  $('pipette-knopf').hidden = !(w === 'pinsel' || w === 'fuellen' || w === 'ring' || w === 'pipette' || (w === 'bereich' && maler.bereich.da)) || aktivesWerkzeug() === 'farbwechsel';
  $('pipette-knopf').classList.toggle('an', w === 'pipette');

  $('lineal-reihe').hidden = w !== 'pinsel';
  $('lineal-knopf').classList.toggle('an', maler.lineal);
  const fe = maler.form.e;
  $('opt-formen').hidden = w !== 'formen';
  document.querySelectorAll<HTMLButtonElement>('[data-formart]').forEach((b) => b.classList.toggle('an', b.dataset.formart === fe.art));
  document.querySelectorAll<HTMLButtonElement>('[data-spitze]').forEach((b) => b.classList.toggle('an', b.dataset.spitze === fe.spitze));
  $<HTMLInputElement>('form-groesse').value = String(groesseZuRegler(fe.groesse, FORM_MIN, FORM_MAX));
  $('form-groesse-wert').textContent = mm(fe.groesse);
  $('form-staerke-regler').hidden = fe.art === 'greifen' || fe.art === 'gummi';
  $('spitzen-mehr').hidden = fe.art === 'gummi';
  // Ist eine Einstellung unter „Mehr“ gewählt, bleibt „Mehr“ offen, damit man sie sieht
  if (fe.spitze === 'eckig') $<HTMLDetailsElement>('spitzen-mehr').open = true;
  $<HTMLInputElement>('form-staerke').value = String(fe.staerke);
  $('form-staerke-wert').textContent = `${Math.round(fe.staerke * 100)} %`;

  $('opt-pinsel').hidden = w !== 'pinsel';
  $<HTMLInputElement>('groesse').value = String(groesseZuRegler(e.groesse));
  $('groesse-wert').textContent = mm(e.groesse);
  document.querySelectorAll<HTMLButtonElement>('[data-form]').forEach((b) => b.classList.toggle('an', w === 'pinsel' && b.dataset.form === e.form));
  if (w === 'pinsel' && (e.form === 'kugel' || e.form === 'dreieck')) $<HTMLDetailsElement>('pinsel-mehr').open = true;

  $('opt-ring').hidden = w !== 'ring' || maler.e.abHier;
  $('opt-rand').hidden = w !== 'randgerade';
  document.querySelectorAll<HTMLButtonElement>('[data-rand-welle]').forEach((b) => b.classList.toggle('an', Number(b.dataset.randWelle) === e.randWelle));
  $<HTMLInputElement>('schichten').value = String(e.schichten);
  $('schichten-wert').textContent = String(e.schichten);
  const [h0, h] = schichten();
  const quelle = einstellungsWahl() === 'datei' && modell?.kopf.schichten_datei ? 'aus der Datei' : 'aus deinen Grundeinstellungen';
  $('schichten-wert').textContent = `${e.schichten} = ${mm(e.schichten * h)}`;
  $('schichten-regler').title =
    `${e.schichten} ${e.schichten === 1 ? 'Schicht' : 'Schichten'} = ${(e.schichten * h).toLocaleString('de-DE', { maximumFractionDigits: 2 })} mm. ` +
    `Schichthöhe ${h.toLocaleString('de-DE')} mm (erste ${h0.toLocaleString('de-DE')} mm) ${quelle}; der Ring rastet auf die Schichten ein.`;

  if (w === 'ring' || w === 'randgerade') $('werkzeug-satz').textContent = werkzeugSatz();
  $<HTMLInputElement>('ring-flaeche').checked = e.nurFlaeche;
  document.querySelectorAll<HTMLButtonElement>('[data-ring-art]').forEach((b) => b.classList.toggle('an', b.dataset.ringArt === e.ringArt));
  $('streifen-zahl-regler').hidden = e.ringArt !== 'streifen';
  $('streifen-laenge-regler').hidden = e.ringArt !== 'streifen';
  $<HTMLInputElement>('streifen-zahl').value = String(e.streifenZahl);
  $('streifen-zahl-wert').textContent = String(e.streifenZahl);
  $<HTMLInputElement>('streifen-laenge').value = String(e.streifenLaenge);
  $('streifen-laenge-wert').textContent = mm(e.streifenLaenge);
  $('schichten-regler').querySelector('span')!.textContent = e.ringArt === 'waagerecht' ? 'Schichten' : 'Breite';
  // „An Kanten anhalten“ gilt fürs Füllen und für den Ring auf einer Farbfläche
  $('opt-fuellen').hidden = w !== 'fuellen' && !(w === 'ring' && !e.abHier && e.nurFlaeche);
  $('fuell-arten').hidden = w !== 'fuellen';
  $('kanten-zeile').hidden = w === 'fuellen';
  document.querySelectorAll<HTMLButtonElement>('[data-fuellweite]').forEach((b) => b.classList.toggle('an', b.dataset.fuellweite === e.fuellArt));
  $<HTMLInputElement>('kanten').checked = e.kanten;
  $<HTMLInputElement>('winkel').value = String(e.winkel);
  $('winkel-wert').textContent = `${e.winkel}°`;
  $('fuellen-mehr').hidden = w === 'fuellen' ? e.fuellArt !== 'kante' : !e.kanten;

  $('opt-teilen').hidden = w !== 'teilen' && w !== 'schneiden';
  sparZeigen(w === 'teilen');
  $('einlage-regler').hidden = w !== 'teilen';
  $<HTMLInputElement>('einlage-tiefe').value = String(einlageTiefe);
  $('einlage-tiefe-wert').textContent = mm(einlageTiefe);
  document.querySelectorAll<HTMLButtonElement>('[data-verbindung]').forEach((k) => k.classList.toggle('an', (k.dataset.verbindung === 'stecken') === mitStiften));
  $('spiel-regler').hidden = !mitStiften || maler.freiAn;
  // Freier Schnitt setzt keine Stifte (die Schnittfläche ist nicht eben)
  $('verbindung-wahl').hidden = maler.freiAn;
  $('trennen-mehr').hidden = (w !== 'teilen' && !mitStiften) || maler.freiAn;
  $<HTMLInputElement>('stift-spiel').value = String(stiftSpiel);
  $('stift-spiel-wert').textContent = spielText(stiftSpiel);

  $('schnittweisen').hidden = w !== 'schneiden';
  $('schnitt-mehr').hidden = w !== 'schneiden';
  if (w === 'schneiden' && (e.schnittweise === 'frei' || e.schnittweise === 'koerper')) $<HTMLDetailsElement>('schnitt-mehr').open = true;
  document.querySelectorAll<HTMLButtonElement>('[data-schnittweise]').forEach((b) => b.classList.toggle('an', b.dataset.schnittweise === e.schnittweise));
  $('schnitt-hoehe').hidden = w !== 'schneiden' || e.schnittweise !== 'gerade';
  freiOptionenZeigen();

  $('opt-symmetrie').hidden = w === 'pipette' || w === 'ring' || w === 'teilen' || w === 'schneiden' || w === 'bereich' || w === 'koerper' || w === 'biegen' || w === 'randgerade';
  $<HTMLInputElement>('symmetrie').checked = e.symmetrie;
  $('werkzeug-satz').textContent = werkzeugSatz();

  // Malen ⇄ Radieren, Herausziehen ⇄ Hineindrücken als Knöpfe (statt Umschalt gedrückt halten)
  const kneten = w === 'formen';
  $('opt-umkehren').hidden = !(w === 'pinsel' || w === 'ring' || w === 'fuellen' || (kneten && fe.art === 'ziehen'));
  const [ausText, anText] = kneten ? ['Heraus', 'Hinein'] : w === 'fuellen' ? ['Füllen', 'Zurücksetzen'] : ['Malen', 'Radieren'];
  $('umkehren-aus').querySelector('b')!.textContent = ausText;
  $('umkehren-an').querySelector('b')!.textContent = anText;
  symbolSetzen($('umkehren-aus'), kneten ? 'herausziehen' : w === 'fuellen' ? 'fuellen' : 'pinsel', 16);
  symbolSetzen($('umkehren-an'), kneten ? 'hineindruecken' : 'radieren', 16);
  $('umkehren-aus').classList.toggle('an', !e.umkehren);
  $('umkehren-an').classList.toggle('an', e.umkehren);
  $('umkehren-an').title = kneten ? 'Drückt die Fläche hinein (wie Umschalt gedrückt halten)' : 'Nimmt die Farbe wieder weg (wie Umschalt gedrückt halten)';

  // Ansehen: Aufschneiden und Drehpunkt
  const anteil = Math.round(ansicht.schnittAnteil * 100);
  $<HTMLInputElement>('aufschneiden').value = String(anteil);
  $('aufschneiden-wert').textContent = anteil ? `${anteil} %` : 'aus';
  $('drehpunkt-waehlen').classList.toggle('an', maler.drehpunktWaehlen);

  document.querySelectorAll<HTMLElement>('.palette-kreis').forEach((s) => s.classList.toggle('gewaehlt', !!s.dataset.f && Number(s.dataset.f) === e.filament));
  gewaehlteFarbeZeigen();
  bereichOptionenZeigen();
  koerperOptionenZeigen();
  biegenOptionenZeigen();
  naechsterSchrittZeigen();
  maler.auffrischen();
}

/** Der nächste Schritt leuchtet: der Knopf, mit dem es jetzt weitergeht */
function naechsterSchrittZeigen() {
  const b = maler.bereich;
  const w = maler.e.werkzeug;
  const leuchten: [string, boolean][] = [
    ['oeffnen', !modell],
    ['entwurf-schneiden', entwurf !== null],
    ['biegen-uebernehmen', w === 'biegen' && maler.biege.gebogen],
    ['koerper-hinzufuegen', w === 'koerper' && !!maler.koerper.ort],
    ['bereich-neu-fuellen', w === 'bereich' && b.fuelltGerade],
    ['bereich-uebernehmen', w === 'bereich' && b.hebtGerade],
    ['auslegen', modus === 'werkstatt' && teilenErgebnis !== null && teilenErgebnis.art !== 'auslegen'],
  ];
  for (const [id, an] of leuchten) $(id).classList.toggle('leuchtet', an);
}

const zahlMm = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 1 });
const flaecheMm2 = (a: number) => `${a.toLocaleString('de-DE', { maximumFractionDigits: a < 10 ? 1 : 0 })} mm²`;

type BereichAktion = 'fuellen' | 'heben' | 'abtrennen';
const BEREICH_AKTION_TITEL: Record<BereichAktion, string> = { fuellen: 'Neu füllen', heben: 'Heben oder senken', abtrennen: 'Abtrennen' };
/** Gewählte Aktion für den markierten Bereich (null = die großen Knöpfe zur Wahl) */
let bereichAktion: BereichAktion | null = null;
/** Lief beim letzten Zeigen eine Vorschau? Endet sie (Übernehmen, Verwerfen), geht es zurück zur Wahl */
let bereichVorher = { fuellt: false, hebt: false };

/** Werkzeug „Bereich“: Stand, Knöpfe, Heben; bei anderen Werkzeugen der Kasten „Nur im Bereich“ */
function bereichOptionenZeigen() {
  const w = maler.e.werkzeug;
  const b = maler.bereich;
  $('opt-bereich').hidden = w !== 'bereich';
  const n = b.entwurf;
  let status: string;
  if (n > 0) {
    status = `${n} ${n === 1 ? 'Punkt' : 'Punkte'} gesetzt.`;
  } else if (b.da && b.info) {
    status = `Markiert: ${flaecheMm2(b.info.flaeche)}${dreieckeZeigen() ? ` (${zahl(b.info.dreiecke)} Dreiecke)` : ''}.`;
  } else {
    status = '';
  }
  $('bereich-status').innerHTML = status;
  $('bereich-status').hidden = !status;
  $('bereich-entwurf-knoepfe').hidden = n === 0;
  $<HTMLButtonElement>('bereich-schliessen').disabled = n < 3;
  $('bereich-schliessen').classList.toggle('leuchtet', n >= 3);
  $('stempel-knoepfe').hidden = !b.stempelGesetzt;
  $('stempel-neu-suchen').classList.toggle('an', b.neuAusrichten);
  naechsterSchrittZeigen();
  $('bereich-aktionen').hidden = !b.da || n > 0;
  // Nach dem Abtrennen: das abgetrennte Stück gleich löschen können
  $('bereich-stueck-loeschen').hidden = b.da || n > 0 || !mehrereStuecke();
  // Erst eine Aktion wählen, dann erscheinen nur deren Einstellungen
  if (!b.da || n > 0) bereichAktion = null;
  else if (b.fuelltGerade) bereichAktion = 'fuellen';
  else if (b.hebtGerade) bereichAktion = 'heben';
  else if ((bereichVorher.fuellt && bereichAktion === 'fuellen') || (bereichVorher.hebt && bereichAktion === 'heben')) bereichAktion = null;
  bereichVorher = { fuellt: b.fuelltGerade, hebt: b.hebtGerade };
  $('bereich-wahl').hidden = bereichAktion !== null;
  $('bereich-feld').hidden = bereichAktion === null;
  $('bereich-feld-titel').textContent = bereichAktion ? BEREICH_AKTION_TITEL[bereichAktion] : '';
  for (const a of ['fuellen', 'heben', 'abtrennen'] as const) $(`bereich-feld-${a}`).hidden = bereichAktion !== a;
  // Die Farbe steht schon auf „Färben“: kein zweites Farbfeld
  if (w === 'bereich') $('gewaehlt').hidden = true;
  if (w === 'bereich') $('werkzeug-satz').textContent = werkzeugSatz();
  $<HTMLInputElement>('bereich-hoehe').value = String(b.hoehe);
  const zahlFeld = $<HTMLInputElement>('bereich-hoehe-zahl');
  if (document.activeElement !== zahlFeld) zahlFeld.value = (b.hoehe > 0 ? '+' : '') + zahlMm(b.hoehe);
  document.querySelectorAll<HTMLButtonElement>('[data-kante]').forEach((k) => k.classList.toggle('an', k.dataset.kante === b.kante));
  document.querySelectorAll<HTMLButtonElement>('[data-hubrichtung]').forEach((k) => k.classList.toggle('an', k.dataset.hubrichtung === b.richtung));
  $('bereich-uebergang-regler').hidden = b.kante !== 'weich';
  $<HTMLInputElement>('bereich-uebergang').value = String(b.uebergang);
  $('bereich-uebergang-wert').textContent = mm(b.uebergang);
  $('bereich-heben-knoepfe').hidden = !b.hebtGerade;
  document.querySelectorAll<HTMLButtonElement>('[data-fuellart]').forEach((k) => k.classList.toggle('an', k.dataset.fuellart === b.fuellart));
  $('bereich-spannung-regler').hidden = b.fuellart !== 'glatt';
  // Angezeigt wird die Wölbung (100 % = folgt dem Rand), gerechnet mit der Spannung (0 = folgt dem Rand)
  $<HTMLInputElement>('bereich-spannung').value = String(100 - Math.round(b.spannung * 100));
  $('bereich-spannung-wert').textContent = `${100 - Math.round(b.spannung * 100)} %`;
  $('bereich-neu-fuellen').textContent = b.fuelltGerade ? 'Übernehmen' : 'Noch einmal füllen';
  $('bereich-fuell-zurueck').hidden = !b.fuelltGerade;
  const f = modell?.kopf.filamente[maler.e.filament - 1];
  const farbname = f ? farbnameVon(f.name, f.farbe) : '';
  $('bereich-faerben-mit').textContent = f ? `mit ${filamentAnzeigename(f)}${farbname ? ' ' + farbname : ''}` : 'mit dem Filament von rechts';
  ($('bereich-faerben').firstElementChild as HTMLElement).style.color = f?.farbe ?? '';
  $('bereich-aktiv').hidden = !b.da || !['pinsel', 'ring', 'fuellen', 'formen'].includes(w);
  $<HTMLInputElement>('nur-im-bereich').checked = b.nurImBereich;
  einfachZeigen();
}


/** Werkzeug „Körper“: Form, Maße, Lage */
function koerperOptionenZeigen() {
  const w = maler.e.werkzeug;
  const k = maler.koerper;
  $('opt-koerper').hidden = w !== 'koerper';
  naechsterSchrittZeigen();
  if (w !== 'koerper') return;
  k.auffrischen();
  const e = k.e;
  document.querySelectorAll<HTMLButtonElement>('[data-koerper]').forEach((b) => b.classList.toggle('an', b.dataset.koerper === e.art));
  const sichtbar: Record<keyof KoerperMasse, boolean> = {
    breite: e.art === 'quader' || e.art === 'pyramide',
    tiefe: e.art === 'quader' || e.art === 'pyramide',
    durchmesser: ['zylinder', 'kugel', 'kegel', 'ring'].includes(e.art),
    innen: e.art === 'ring',
    oben: e.art === 'kegel',
    schrift: e.art === 'text',
    dicke: e.art === 'text',
    hoehe: e.art !== 'kugel' && e.art !== 'text',
  };
  $('koerper-durchmesser-name').textContent = e.art === 'ring' ? 'Außen-Ø' : 'Durchmesser';
  $('koerper-text-feld').hidden = e.art !== 'text';
  const textFeld = $<HTMLInputElement>('koerper-text');
  if (document.activeElement !== textFeld) textFeld.value = e.text;
  document.querySelectorAll<HTMLLabelElement>('#koerper-masse [data-mass]').forEach((l) => {
    const m = l.dataset.mass as keyof typeof e.masse;
    l.hidden = !sichtbar[m];
    const input = l.querySelector('input')!;
    // Nicht überschreiben, während dort getippt wird
    if (document.activeElement !== input) input.value = zahlMm(e.masse[m]);
  });
  const o = k.ort;
  let status: string;
  if (k.leer) {
    status = 'Erst einen Text eingeben.';
  } else if (!o) {
    status = '';
  } else if (k.haengt) {
    status = 'Hängt an der Maus. Klick setzt ihn ab, Esc legt ihn zurück.';
  } else if (o.e) {
    status = `Sitzt an „${escape(o.e.tb.teil.kopf.name)}“. Zum Verschieben anfassen und ziehen.`;
  } else {
    status = 'Steht als eigenes Objekt auf der Platte. Zum Verschieben anfassen und ziehen.';
  }
  const unter = k.unterPlatte();
  if (unter > 0.05) status += ` <span class="warnen">Ragt ${zahlMm(unter)} mm unter die Druckplatte.</span>`;
  const fehlt = e.art === 'text' ? fehlendeZeichen(e.text) : '';
  if (fehlt) status += ` <span class="warnen">Diese Zeichen kennt die Schrift nicht, sie werden „?“: ${escape(fehlt)}</span>`;
  if (e.art === 'ring' && e.masse.innen >= e.masse.durchmesser) status += ' <span class="warnen">Innen-Ø ist nicht kleiner als außen: das wird ein Zylinder.</span>';
  $('koerper-status').innerHTML = status;
  $('koerper-status').hidden = !status;
  $('koerper-fest').hidden = !o;
  const aufModell = !!o?.e;
  $('koerper-richtungen').hidden = !aufModell;
  $('koerper-mehr').hidden = !aufModell;
  document.querySelectorAll<HTMLButtonElement>('[data-richtung]').forEach((b) => b.classList.toggle('an', b.dataset.richtung === e.ausrichtung));
  $<HTMLInputElement>('koerper-drehung').value = String(e.drehung);
  $('koerper-drehung-wert').textContent = `${e.drehung}°`;
  $('koerper-einsinken-regler').hidden = !aufModell;
  $('koerper-auto-schalter').hidden = !aufModell;
  $('koerper-anschmiegen-schalter').hidden = !aufModell || e.art !== 'text';
  $<HTMLInputElement>('koerper-anschmiegen').checked = e.anschmiegen;
  const hoehe = koerperHoehe(e.art, e.masse);
  const regler = $<HTMLInputElement>('koerper-einsinken');
  regler.max = String(Math.max(1, Math.round(hoehe * 0.8 * 10) / 10));
  regler.value = String(k.einsinkenJetzt);
  $('koerper-einsinken-wert').textContent = `${zahlMm(k.einsinkenJetzt)} mm`;
  $<HTMLInputElement>('koerper-auto').checked = e.einsinkenAuto;
  const f = modell?.kopf.filamente[maler.e.filament - 1];
  $('koerper-hinzufuegen').textContent = f ? `${k.name} hinzufügen` : 'Hinzufügen';
  $<HTMLButtonElement>('koerper-hinzufuegen').disabled = k.leer || k.haengt;
}

/** Objekte auf der Platte verschieben (Werkzeug „Objekt“, Ziehen; „Zurück“ nimmt es zurück) */
async function objektVerschiebenJetzt(nr: number, dx: number, dy: number) {
  await objekteVerschieben(zugObjekte(nr), dx, dy);
  // Nach dem neuen Stand (oder wenn es nicht ging) zeigt die Anzeige wieder das Modell, wie es ist
  ansicht.objektVersatzSetzen(null);
}

function objekteVerschieben(nrs: number[], dx: number, dy: number, dz = 0) {
  return modellAendern(
    'Verschiebe …',
    () => objektVerschieben(nrs, platteNr, dx, dy, dz),
    (b) => {
      const wo = b.ueber_platte < 0.05 ? ', es steht auf der Platte' : `, es schwebt ${zahlMm(b.ueber_platte)} mm über der Platte`;
      gutMelden(
        dx === 0 && dy === 0
          ? `„${b.objekt}“ ${b.dz >= 0 ? 'angehoben' : 'abgesenkt'} um ${zahlMm(Math.abs(b.dz))} mm${wo}. „Zurück“ nimmt es zurück.`
          : `„${b.objekt}“ um ${zahlMm(dx)} mm / ${zahlMm(dy)} mm verschoben${dz !== 0 ? ` und ${zahlMm(b.dz)} mm in der Höhe` : ''}. „Zurück“ nimmt es zurück.`,
      );
    },
    true,
  ).then(drehenZeigen);
}

/** Am Höhen-Griff gezogen: Vorschau, beim Loslassen hoch oder runter schieben (nicht unter die Platte) */
function hoeheGezogen(dz: number, fertig: boolean) {
  const nrs = gewaehlte();
  if (!nrs.length) return;
  const unten = ansicht.objekteBox(nrs, false).min.z;
  const d = Math.max(dz, -Math.max(unten, 0));
  if (!fertig) {
    ansicht.objektVersatzSetzen(nrs, 0, 0, d);
    hoeheFeldZeigen(unten + d);
    return;
  }
  if (Math.abs(d) < 0.05) {
    ansicht.objektVersatzSetzen(null);
    hoeheFeldZeigen();
    return;
  }
  void objekteVerschieben(nrs, 0, 0, d).then(() => ansicht.objektVersatzSetzen(null));
}

/** Feld „Über der Platte“ und Hinweis, wenn die Auswahl schwebt (`vorschau`: Höhe beim Ziehen) */
function hoeheFeldZeigen(vorschau: number | null = null) {
  const nrs = gewaehlte();
  const box = nrs.length ? ansicht.objekteBox(nrs, false) : null;
  const f = $<HTMLInputElement>('lage-hoch');
  f.disabled = !box || box.isEmpty() || beschaeftigt;
  const h = vorschau ?? (box && !box.isEmpty() ? box.min.z : null);
  if (document.activeElement !== f) f.value = h === null ? '' : zahlFeld(Math.abs(h) < 0.005 ? 0 : h);
  $<HTMLButtonElement>('objekt-absetzen').disabled = f.disabled || h === null || Math.abs(h) < 0.05;
  const w = $('hoehe-hinweis');
  w.hidden = h === null || h < 0.05;
  w.textContent = w.hidden ? '' : `Schwebt. Zum Drucken muss es auf der Platte stehen oder mit einem Objekt darunter zusammengefasst sein.`;
}

// ------------------------------------------------------------ Objekt: Auswahl, Verschieben, Drehen, Größe

/** Ausgewählte Objekte (Werkzeug „Objekt“ oder Liste rechts); leer = keins */
let auswahl: number[] = [];
/** Objekte auf der gezeigten Platte */
let objekteJetzt: { nr: number; name: string }[] = [];
type Objektart = 'schieben' | 'drehen' | 'groesse';
let objektArt: Objektart = 'schieben';
/** Strg+C merkt sich die Auswahl, Strg+V setzt Kopien davon ein */
let zwischenablage: number[] = [];

/** Die Objekte, die Drehen, Größe usw. betreffen: die Auswahl, sonst das einzige auf der Platte */
function gewaehlte(): number[] {
  const da = auswahl.filter((nr) => objekteJetzt.some((o) => o.nr === nr));
  if (da.length) return da;
  return objekteJetzt.length === 1 ? [objekteJetzt[0].nr] : [];
}

/** Wird `nr` gezogen, gehen die gewählten mit (gehört es dazu), sonst wird es allein gewählt */
function zugObjekte(nr: number): number[] {
  if (auswahl.includes(nr)) return gewaehlte();
  auswahl = [nr];
  drehenZeigen();
  return [nr];
}

function alleWaehlen() {
  if (!modell) return;
  if (aktivesWerkzeug() !== 'objekt') werkzeugWaehlen('objekt');
  auswahl = objekteJetzt.map((o) => o.nr);
  drehenZeigen();
}

function winkelLesen(): number | null {
  const v = Number($<HTMLInputElement>('drehen-winkel').value.trim().replace(',', '.'));
  return Number.isFinite(v) && v >= 0.1 && v <= 180 ? v : null;
}

/** Zahl aus einem Eingabefeld (Komma oder Punkt), null wenn keine */
function zahlAus(id: string): number | null {
  const t = $<HTMLInputElement>(id).value.trim().replace(',', '.').replace('%', '');
  if (!t) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

const zahlFeld = (v: number) => (Math.round(v * 10) / 10).toLocaleString('de-DE', { maximumFractionDigits: 1 });

/** Größe und Lage der Auswahl (mm, Lage bezogen auf die vordere linke Ecke der Platte) */
function auswahlMasse(nrs: number[]) {
  const box = ansicht.objekteBox(nrs, false);
  if (box.isEmpty()) return null;
  const v = modell?.kopf.platten[platteNr]?.versatz ?? [0, 0];
  const g = box.getSize(new THREE.Vector3());
  const m = box.getCenter(new THREE.Vector3());
  return { groesse: [g.x, g.y, g.z] as [number, number, number], mitte: [m.x - v[0], m.y - v[1]] as [number, number] };
}

/** Felder der Größe zeigen; `vorschau`: Faktor beim Ziehen an einem Griff */
function groesseFelderZeigen(vorschau: [number, number, number] | null = null) {
  const nrs = gewaehlte();
  const m = auswahlMasse(nrs);
  for (let k = 0; k < 3; k++) {
    const mm = $<HTMLInputElement>(`groesse-mm-${k}`);
    const pz = $<HTMLInputElement>(`groesse-pz-${k}`);
    mm.disabled = pz.disabled = !m || beschaeftigt;
    const f = vorschau?.[k] ?? 1;
    // Nicht überschreiben, während jemand tippt
    if (document.activeElement !== mm) mm.value = m ? zahlFeld(m.groesse[k] * f) : '';
    if (document.activeElement !== pz) pz.value = m ? zahlFeld(f * 100) : '';
  }
  for (let k = 0; k < 2; k++) {
    const f = $<HTMLInputElement>(`lage-${k}`);
    f.disabled = !m || beschaeftigt;
    if (document.activeElement !== f) f.value = m ? zahlFeld(m.mitte[k]) : '';
  }
}

/** Teilt sich die Auswahl Stifte und Löcher mit Stücken, die nicht mitwachsen? */
function stifteBetroffen(nrs: number[]): 'teilweise' | 'alle' | null {
  const teile = modell?.kopf.teile.filter((t) => t.platte === platteNr) ?? [];
  if (!teile.some((t) => t.name.includes('Stift'))) return null;
  const alle = objekteJetzt.every((o) => nrs.includes(o.nr));
  return alle ? 'alle' : 'teilweise';
}

function drehenZeigen() {
  const w = maler.e.werkzeug;
  const objektWerkzeug = aktivesWerkzeug() === 'objekt' && !!modell;
  $('opt-drehen').hidden = !objektWerkzeug;
  auswahl = auswahl.filter((nr) => objekteJetzt.some((o) => o.nr === nr));
  const nrs = gewaehlte();
  const n = nrs.length;
  const name = n === 1 ? (objekteJetzt.find((o) => o.nr === nrs[0])?.name ?? '') : '';
  $('drehen-objekt').innerHTML = maler.flachLegen
    ? '<b>Jetzt die Fläche anklicken</b>, die unten auf der Platte liegen soll.'
    : n > 1
      ? `<b>${n} Objekte</b> gewählt. Sie werden zusammen verschoben, gedreht und in der Größe geändert.`
      : n === 1
        ? `Gewählt: <b>${escape(name)}</b>${objekteJetzt.length > 1 ? '. Strg+Klick wählt weitere dazu.' : ''}`
        : 'Klick auf ein Objekt wählt es, Strg+Klick weitere dazu.';
  document.querySelectorAll<HTMLButtonElement>('[data-objektart]').forEach((b) => b.classList.toggle('an', b.dataset.objektart === objektArt));
  $('objekt-schieben').hidden = objektArt !== 'schieben';
  $('objekt-drehen').hidden = objektArt !== 'drehen';
  $('objekt-groesse').hidden = objektArt !== 'groesse';
  document.querySelectorAll<HTMLButtonElement>('[data-drehen], [data-spiegeln], #objekt-mitte, #objekt-kopieren').forEach((b) => (b.disabled = n === 0 || beschaeftigt));
  // Zusammenfassen braucht mehrere gewählte Objekte, Auseinander eins; Verschmelzen mehrere oder eins aus mehreren Teilen
  const zusammen = $<HTMLButtonElement>('objekt-zusammen');
  zusammen.disabled = auswahl.length < 2 || beschaeftigt;
  zusammen.title =
    auswahl.length < 2
      ? 'Erst mehrere Objekte wählen (anklicken, dann Strg+Klick auf die weiteren), dann zu einem Objekt zusammenfassen (Strg+G)'
      : `Die ${auswahl.length} gewählten Objekte zu einem zusammenfassen. Sie bleiben, wo sie sind, und werden zusammen gedruckt und verschoben (Strg+G)`;
  const auseinander = $<HTMLButtonElement>('objekt-auseinander');
  auseinander.disabled = auswahl.length !== 1 || beschaeftigt;
  const teileVon = (nr: number) => modell?.kopf.teile.filter((t) => t.objekt_nr === nr && t.platte === platteNr).length ?? 0;
  const schmelz = $<HTMLButtonElement>('objekt-verschmelzen');
  schmelz.disabled = beschaeftigt || !(auswahl.length >= 2 || (auswahl.length === 1 && teileVon(auswahl[0]) >= 2));
  schmelz.title = schmelz.disabled
    ? 'Erst die Objekte wählen, die zu einem Körper verschmelzen sollen (Strg+Klick), oder ein zusammengefasstes Objekt'
    : 'Zu einem Körper verschmelzen: wo die Teile ineinanderstecken, fallen die inneren Wände weg. Danach lässt sich das nicht mehr auseinandernehmen, nur „Zurück“'
  $<HTMLButtonElement>('objekte-anordnen').disabled = !modell || objekteJetzt.length === 0 || beschaeftigt;
  $<HTMLButtonElement>('objekt-alle').disabled = !modell || objekteJetzt.length < 2 || beschaeftigt;
  const flach = $<HTMLButtonElement>('flach-legen');
  flach.disabled = !modell || beschaeftigt;
  flach.classList.toggle('an', maler.flachLegen);
  const weg = $<HTMLButtonElement>('objekt-loeschen');
  const explizit = auswahl.length > 0;
  weg.disabled = !modell || beschaeftigt;
  weg.classList.toggle('an', papierkorb);
  weg.lastChild!.textContent = papierkorb ? (papierkorbZahl ? 'Fertig' : 'Doch nicht') : 'Löschen';
  weg.title = explizit
    ? `${auswahl.length === 1 ? 'Das gewählte Objekt' : `Die ${auswahl.length} gewählten Objekte`} löschen (Entf)`
    : 'Danach auf das Stück klicken, das weg soll (oder mit der Maus darauf zeigen und Entf drücken)';
  $('anleitung').hidden = !maler.flachLegen;
  const g = winkelLesen();
  document.querySelectorAll<HTMLButtonElement>('[data-winkel]').forEach((b) => b.classList.toggle('an', Number(b.dataset.winkel) === g));
  $('drehen-winkel-text').textContent = g === null ? '?' : `${g.toLocaleString('de-DE')}°`;
  document.querySelectorAll<HTMLElement>('#objekte .objekt').forEach((b) =>
    b.classList.toggle('gewaehlt', w === 'ansicht' && maler.objekteZiehen && nrs.includes(Number(b.dataset.nr)) && (objekteJetzt.length > 1 || auswahl.length > 0)),
  );
  groesseFelderZeigen();
  // Stifte und Löcher: nur zusammen mit allen Stücken die Größe ändern
  const st = objektArt === 'groesse' && n > 0 ? stifteBetroffen(nrs) : null;
  const hinweis = $('groesse-hinweis');
  hinweis.hidden = !st;
  hinweis.textContent =
    st === 'teilweise'
      ? 'Hier gibt es Stifte und Löcher. Damit sie zusammenpassen, „Alle wählen“ und alles zusammen ändern.'
      : st === 'alle'
        ? 'Stifte und Löcher wachsen mit, ihr Spiel auch. Bei großen Änderungen lieber erst die Größe ändern, dann trennen.'
        : '';
  // Rahmen und Griffe in der Ansicht
  hoeheFeldZeigen();
  ansicht.auswahlSetzen(
    objektWerkzeug && !maler.flachLegen && !papierkorb ? nrs : [],
    objektWerkzeug && objektArt === 'groesse' && !beschaeftigt,
    objektWerkzeug && objektArt === 'schieben' && !beschaeftigt,
  );
}

const DREH_TEXT: Record<string, string> = {
  links: 'nach links gedreht',
  rechts: 'nach rechts gedreht',
  vorne: 'nach vorne gekippt',
  hinten: 'nach hinten gekippt',
  kipplinks: 'nach links gekippt',
  kipprechts: 'nach rechts gekippt',
};

/** Drehmatrix (zeilenweise) in Platten-Koordinaten: x rechts, y nach hinten, z oben */
function drehMatrix(richtung: string, grad: number): number[][] {
  const w = (grad * Math.PI) / 180;
  const c = Math.cos(w);
  const s = Math.sin(w);
  switch (richtung) {
    case 'links': // gegen den Uhrzeigersinn, von oben gesehen
      return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
    case 'rechts':
      return [[c, s, 0], [-s, c, 0], [0, 0, 1]];
    case 'vorne': // oben geht nach vorne (−y)
      return [[1, 0, 0], [0, c, -s], [0, s, c]];
    case 'hinten':
      return [[1, 0, 0], [0, c, s], [0, -s, c]];
    case 'kipprechts': // oben geht nach rechts (+x)
      return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
    default: // kipplinks
      return [[c, 0, -s], [0, 1, 0], [s, 0, c]];
  }
}

function objektDrehenJetzt(nrs: number[], matrix: number[][], was: string) {
  return modellAendern(
    'Drehe …',
    () => objektDrehen(nrs, platteNr, matrix),
    (b) => {
      const [x, y, z] = b.masse.map(zahlMm);
      gutMelden(`„${b.objekt}“ ${was}, jetzt ${x} × ${y} × ${z} mm. „Zurück“ nimmt es zurück.`);
    },
    true,
  ).then(drehenZeigen);
}

/** Größe ändern (Faktor je Richtung, negativ = spiegeln) */
async function objektSkalierenJetzt(faktor: [number, number, number], was = 'in der Größe geändert') {
  const nrs = gewaehlte();
  if (!nrs.length || faktor.every((f) => Math.abs(f - 1) < 1e-4)) {
    ansicht.objektSkalaSetzen(null);
    drehenZeigen();
    return;
  }
  const st = stifteBetroffen(nrs);
  await modellAendern(
    faktor.some((f) => f < 0) ? 'Spiegle …' : 'Ändere die Größe …',
    () => objektSkalieren(nrs, platteNr, faktor),
    (b) => {
      const [x, y, z] = b.masse.map(zahlMm);
      gutMelden(
        `„${b.objekt}“ ${was}, jetzt ${x} × ${y} × ${z} mm.${st === 'teilweise' && faktor.some((f) => Math.abs(Math.abs(f) - 1) > 1e-4) ? ' Achtung: Die anderen Stücke sind gleich geblieben, Stifte und Löcher passen so nicht mehr.' : ''} „Zurück“ nimmt es zurück.`,
      );
    },
    true,
  );
  ansicht.objektSkalaSetzen(null);
  drehenZeigen();
}

/** Faktor aus einem Wert in Richtung k (gleichmäßig: alle Richtungen) */
function faktorFuer(k: number, f: number): [number, number, number] {
  if ($<HTMLInputElement>('groesse-gleich').checked) return [f, f, f];
  const faktor: [number, number, number] = [1, 1, 1];
  faktor[k] = f;
  return faktor;
}

function griffGezogen(art: 'x' | 'y' | 'z' | 'ecke' | 'hoehe', f: number, fertig: boolean) {
  const nrs = gewaehlte();
  if (!nrs.length || art === 'hoehe') return;
  const faktor = art === 'ecke' ? ([f, f, f] as [number, number, number]) : faktorFuer({ x: 0, y: 1, z: 2 }[art], f);
  if (!fertig) {
    ansicht.objektSkalaSetzen(nrs, faktor);
    groesseFelderZeigen(faktor);
    return;
  }
  void objektSkalierenJetzt(faktor);
}

/** Gewählte Objekte zu einem zusammenfassen (das zuerst gewählte gibt Namen und Nummer) */
async function zusammenfassenJetzt() {
  const nrs = auswahl.filter((nr) => objekteJetzt.some((o) => o.nr === nr));
  if (nrs.length < 2) {
    meldung('Zum Zusammenfassen erst mehrere Objekte wählen: anklicken, dann Strg+Klick auf die weiteren.');
    return;
  }
  await modellAendern(
    'Fasse zusammen …',
    () => objekteZusammenfassen(nrs, platteNr),
    (b) => {
      auswahl = [b.objekt_nr];
      gutMelden(
        `${b.objekte} Objekte sind jetzt ein Objekt „${b.objekt}“ mit ${b.teile} Teilen. Es wird zusammen verschoben und gedruckt. „Zurück“ nimmt es zurück.${b.hinweise.map((h) => ` ${h}`).join('')}`,
      );
    },
    true,
  );
  drehenZeigen();
}

/** Echtes Verschmelzen: eine Hülle ohne innere Wände (Rechenkern verschmelzen.rs) */
async function verschmelzenJetzt() {
  const nrs = auswahl.filter((nr) => objekteJetzt.some((o) => o.nr === nr));
  if (!nrs.length) {
    meldung('Erst die Objekte wählen, die verschmelzen sollen: anklicken, dann Strg+Klick auf die weiteren.');
    return;
  }
  await modellAendern(
    'Verschmelze …',
    () => objekteVerschmelzen(nrs, platteNr),
    (b) => {
      const nr = modell?.kopf.teile.find((t) => t.objekt === b.objekt)?.objekt_nr;
      auswahl = nr === undefined ? [] : [nr];
      const getrennt =
        b.koerper > 1 ? ` Nicht alle Teile berühren sich: es bleiben ${b.koerper} getrennte Körper, zusammen in einem Objekt.` : '';
      const naht = b.naht ? ` An der Naht wurden ${zahl(b.naht)} Dreiecke neu geteilt; feine Bemalung ist dort weg, einfach nachmalen.` : '';
      gutMelden(`${b.teile} Teile sind jetzt ein Körper „${b.objekt}“, ohne innere Wände.${getrennt}${naht} „Zurück“ nimmt es zurück.`);
    },
    true,
  );
  drehenZeigen();
}

/** Gegenstück zu Zusammenfassen: jedes Teil (oder lose Stück) des gewählten Objekts wird ein eigenes Objekt */
async function auseinandernehmenJetzt() {
  const nrs = auswahl.filter((nr) => objekteJetzt.some((o) => o.nr === nr));
  if (!nrs.length) {
    meldung('Erst das Objekt anklicken, das auseinander soll.');
    return;
  }
  await modellAendern(
    'Nehme auseinander …',
    () => objekteAuseinandernehmen(nrs, platteNr),
    (b) => {
      auswahl = b.objekte;
      const schweben = b.schweben
        ? ` ${b.schweben === 1 ? 'Eins hängt' : `${b.schweben} hängen`} in der Luft: zum Drucken mit „Auf die Platte“ absetzen oder mit „Alles anordnen“ nebeneinanderlegen.`
        : '';
      gutMelden(`Jetzt ${b.objekte.length} einzelne Objekte${b.aus_stuecken ? ' (auch lose Stücke getrennt)' : ''}, alle noch an ihrem Platz.${schweben} „Zurück“ nimmt es zurück.`);
    },
    true,
  );
  drehenZeigen();
}

async function kopierenJetzt(nrs: number[]) {
  if (!nrs.length) return;
  await modellAendern(
    'Kopiere …',
    () => objektKopieren(nrs, platteNr),
    (b) => {
      auswahl = b.objekte;
      gutMelden(
        `„${b.objekt}“ kopiert, die Kopie steht daneben${b.kein_platz ? ', ragt aber über die Platte („Alles anordnen“ hilft)' : ''}. „Zurück“ nimmt es zurück.`,
      );
    },
    true,
  );
  drehenZeigen();
}

async function auswahlLoeschen() {
  const nrs = auswahl.filter((nr) => objekteJetzt.some((o) => o.nr === nr));
  if (!nrs.length) return;
  await modellAendern(
    'Lösche …',
    () => objekteLoeschen(nrs, platteNr),
    (b) => {
      auswahl = [];
      teilenErgebnis = null;
      gutMelden(`„${b.name}“ gelöscht. „Zurück“ holt es wieder.`);
    },
    true,
  );
  drehenZeigen();
}

/** Werkzeug „Ansicht“/„Objekt“: Objekt angeklickt (Fläche mit ihrer Normale), null = daneben */
function objektGeklickt(nr: number | null, normale: THREE.Vector3 | null, mehr = false) {
  if (papierkorb) {
    // „Stück löschen“: das angeklickte Stück. Der Modus bleibt, bis „Fertig“ oder Esc; ist nur noch ein Stück übrig, endet er von selbst.
    if (nr === null) return;
    void Promise.resolve(teilLoeschenUnterMaus()).then(() => {
      if (!papierkorb) return;
      papierkorbZahl++;
      if (!mehrereStuecke()) papierkorbBeenden();
      else malOptionenZeigen();
    });
    return;
  }
  if (nr === null || !normale) {
    if (!mehr && !maler.flachLegen && auswahl.length) {
      auswahl = [];
      drehenZeigen();
    }
    return;
  }
  if (!maler.flachLegen) {
    if (mehr) auswahl = auswahl.includes(nr) ? auswahl.filter((x) => x !== nr) : [...auswahl, nr];
    else auswahl = [nr];
    drehenZeigen();
    return;
  }
  maler.flachLegen = false;
  drehenZeigen();
  const n = normale.clone().normalize();
  // Fast gerade Flächen (bis 3°) genau auf die Achse legen, sonst kippt das Teil um ein Haar schief
  for (const achse of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
    const a = new THREE.Vector3(...achse);
    if (n.dot(a) > Math.cos((3 * Math.PI) / 180)) n.copy(a);
  }
  const unten = new THREE.Vector3(0, 0, -1);
  if (n.dot(unten) > 0.9999) {
    meldung('Diese Fläche liegt schon unten auf der Platte.');
    return;
  }
  // Drehung, die die Normale der Fläche nach unten zeigen lässt
  const e = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(n, unten)).elements;
  const matrix = [
    [e[0], e[4], e[8]],
    [e[1], e[5], e[9]],
    [e[2], e[6], e[10]],
  ];
  void objektDrehenJetzt([nr], matrix, 'auf die angeklickte Fläche gelegt');
}

document.querySelectorAll<HTMLButtonElement>('[data-drehen]').forEach((b) =>
  b.addEventListener('click', () => {
    const nrs = gewaehlte();
    const g = winkelLesen();
    if (!nrs.length) return;
    if (g === null) {
      meldung('Bitte einen Winkel zwischen 0,1 und 180 Grad eintragen.');
      return;
    }
    const r = b.dataset.drehen ?? '';
    void objektDrehenJetzt(nrs, drehMatrix(r, g), `um ${g.toLocaleString('de-DE')}° ${DREH_TEXT[r]}`);
  }),
);
document.querySelectorAll<HTMLButtonElement>('[data-winkel]').forEach((b) =>
  b.addEventListener('click', () => {
    $<HTMLInputElement>('drehen-winkel').value = b.dataset.winkel ?? '90';
    drehenZeigen();
  }),
);
$('drehen-winkel').addEventListener('input', () => drehenZeigen());
$('drehen-winkel').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
});
$('flach-legen').addEventListener('click', () => {
  maler.flachLegen = !maler.flachLegen;
  drehenZeigen();
});
document.querySelectorAll<HTMLButtonElement>('[data-objektart]').forEach((b) =>
  b.addEventListener('click', () => {
    b.blur();
    objektArt = b.dataset.objektart as Objektart;
    if (objektArt !== 'drehen') maler.flachLegen = false;
    drehenZeigen();
    $('werkzeug-satz').textContent = werkzeugSatz();
  }),
);
// Größe: mm oder % eintippen, Enter (oder Feld verlassen) übernimmt
for (let k = 0; k < 3; k++) {
  const mm = $<HTMLInputElement>(`groesse-mm-${k}`);
  const pz = $<HTMLInputElement>(`groesse-pz-${k}`);
  mm.addEventListener('change', () => {
    const v = zahlAus(mm.id);
    const m = auswahlMasse(gewaehlte());
    if (v === null || !m || v <= 0 || m.groesse[k] < 1e-6) return groesseFelderZeigen();
    void objektSkalierenJetzt(faktorFuer(k, v / m.groesse[k]));
  });
  pz.addEventListener('change', () => {
    const v = zahlAus(pz.id);
    if (v === null || v <= 0) return groesseFelderZeigen();
    void objektSkalierenJetzt(faktorFuer(k, v / 100));
  });
}
$('lage-hoch').addEventListener('change', () => {
  const v = zahlAus('lage-hoch');
  const nrs = gewaehlte();
  const box = nrs.length ? ansicht.objekteBox(nrs, false) : null;
  if (v === null || !box || box.isEmpty() || v < 0) return hoeheFeldZeigen();
  const d = Math.round((v - box.min.z) * 100) / 100;
  if (Math.abs(d) < 0.01) return hoeheFeldZeigen();
  void objekteVerschieben(nrs, 0, 0, d);
});
$('lage-hoch').addEventListener('keydown', (e) => {
  const f = e.target as HTMLInputElement;
  if (e.key === 'Enter') f.blur();
  if (e.key === 'Escape') {
    f.blur();
    hoeheFeldZeigen();
  }
});
$('objekt-absetzen').addEventListener('click', () => {
  const nrs = gewaehlte();
  const box = nrs.length ? ansicht.objekteBox(nrs, false) : null;
  if (!box || box.isEmpty() || box.min.z < 0.05) return;
  void objekteVerschieben(nrs, 0, 0, -box.min.z);
});
for (let k = 0; k < 2; k++) {
  const f = $<HTMLInputElement>(`lage-${k}`);
  f.addEventListener('change', () => {
    const v = zahlAus(f.id);
    const nrs = gewaehlte();
    const m = auswahlMasse(nrs);
    if (v === null || !m) return groesseFelderZeigen();
    const d = Math.round((v - m.mitte[k]) * 100) / 100;
    if (Math.abs(d) < 0.01) return groesseFelderZeigen();
    void objekteVerschieben(nrs, k === 0 ? d : 0, k === 1 ? d : 0);
  });
}
document.querySelectorAll<HTMLInputElement>('.mass-tabelle input').forEach((f) =>
  f.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') f.blur();
    if (e.key === 'Escape') {
      f.blur();
      groesseFelderZeigen();
    }
  }),
);
$('groesse-gleich').addEventListener('change', () => drehenZeigen());
document.querySelectorAll<HTMLButtonElement>('[data-spiegeln]').forEach((b) =>
  b.addEventListener('click', () => {
    const k = Number(b.dataset.spiegeln);
    const faktor: [number, number, number] = [1, 1, 1];
    faktor[k] = -1;
    void objektSkalierenJetzt(faktor, ['links/rechts gespiegelt', 'vorne/hinten gespiegelt', 'oben/unten gespiegelt'][k]);
  }),
);
$('objekt-mitte').addEventListener('click', () => {
  const nrs = gewaehlte();
  const m = auswahlMasse(nrs);
  if (!m || !modell) return;
  const [b, t] = modell.kopf.bett;
  const dx = Math.round((b / 2 - m.mitte[0]) * 100) / 100;
  const dy = Math.round((t / 2 - m.mitte[1]) * 100) / 100;
  if (Math.hypot(dx, dy) < 0.01) return meldung('Steht schon in der Mitte der Platte.');
  void objekteVerschieben(nrs, dx, dy);
});
$('objekte-anordnen').addEventListener('click', () => void allesAnordnen());
function allesAnordnen() {
  return modellAendern(
    'Ordne an …',
    () => objekteAnordnen(platteNr),
    (b) =>
      gutMelden(
        `${b.objekte === 1 ? 'Das Objekt steht' : `${b.objekte} Objekte stehen`} jetzt ordentlich auf der Platte.${b.passt ? '' : ' Nicht alles passt auf die Platte.'} „Zurück“ nimmt es zurück.`,
      ),
    true,
  ).then(drehenZeigen);
}
$('objekt-alle').addEventListener('click', () => alleWaehlen());
$('objekt-kopieren').addEventListener('click', () => void kopierenJetzt(gewaehlte()));
$('objekt-zusammen').addEventListener('click', () => void zusammenfassenJetzt());
$('objekt-auseinander').addEventListener('click', () => void auseinandernehmenJetzt());
$('objekt-verschmelzen').addEventListener('click', () => void verschmelzenJetzt());

// ------------------------------------------------------------ Biegen mit Nadeln

function biegenOptionenZeigen() {
  const w = maler.e.werkzeug;
  const b = maler.biege;
  $('opt-biegen').hidden = w !== 'biegen';
  if (w !== 'biegen') return;
  const n = b.nadelZahl;
  $('biegen-stand').innerHTML =
    n === 0
      ? 'Noch keine Nadel. Klick aufs Modell steckt die erste. Die Unterseite bleibt von selbst stehen.'
      : n === 1
        ? b.haeltUnten
          ? '1 Nadel. Zieh daran: Das Modell biegt sich, die Unterseite bleibt stehen. Steck mehr Nadeln, wo es sonst noch festhalten soll.'
          : '1 Nadel. Ziehen daran verschiebt das ganze Teil. Steck noch eine Nadel dorthin, wo es festhalten soll.'
        : `${n} Nadeln. Zieh an einer, die anderen halten das Stück um sich herum fest.`;
  $<HTMLButtonElement>('biegen-uebernehmen').disabled = !b.gebogen;
  $<HTMLButtonElement>('biegen-gerade').disabled = !b.gebogen;
  $<HTMLButtonElement>('biegen-nadel-raus').disabled = n === 0;
  naechsterSchrittZeigen();
  $<HTMLButtonElement>('biegen-verwerfen').disabled = !b.da;
}

/** Gebogene Form übernehmen (Strg+Z nimmt sie zurück) */
function biegenUebernehmen() {
  if (maler.biege.festmachen()) gutMelden('Gebogen. „Zurück“ nimmt es zurück.');
  biegenOptionenZeigen();
}

$('biegen-uebernehmen').addEventListener('click', biegenUebernehmen);
$('biegen-gerade').addEventListener('click', () => maler.biege.geraderichten());
$('biegen-verwerfen').addEventListener('click', () => maler.biege.verwerfen());

/** Festgesetzten Körper an den Rechenkern geben (neues Teil, „Zurück“ nimmt es zurück) */
function koerperHinzufuegenJetzt() {
  const a = maler.koerper.auftrag(platteNr);
  if (!a) return;
  return modellAendern(
    'Füge hinzu …',
    () => koerperHinzufuegen(a),
    (b) => {
      // Text heißt schon „Text „…““: dann nicht noch einmal in Anführungszeichen
      const name = b.name.includes('„') ? b.name : `„${b.name}“`;
      if (b.neues_objekt) {
        gutMelden(`${name} steht als eigenes Objekt auf der Platte. „Zurück“ nimmt es zurück.`);
        return;
      }
      // Gleich anbieten, den Körper mit dem Modell zu einer Hülle zu verschmelzen
      const nr = modell?.kopf.teile[b.teil]?.objekt_nr;
      gutMelden(
        `${name} ist jetzt ein Teil von „${b.objekt}“ und wird mit ihm gedruckt. „Zurück“ nimmt es zurück.`,
        nr === undefined
          ? undefined
          : {
              titel: 'Verschmelzen',
              los: () => {
                auswahl = [nr];
                void verschmelzenJetzt();
              },
            },
      );
    },
    true,
  );
}

/** Bereich als eigenes Stück abtrennen (im Rechenkern) */
function bereichAbtrennenJetzt() {
  const b = maler.bereich;
  if (!b.tb || !b.da) return;
  b.festmachen();
  const tb = b.tb;
  const dreiecke = b.dreiecke();
  return modellAendern(
    'Trenne ab …',
    () => bereichAbtrennen({ teil: tb.nr, dreiecke, stifte: mitStiften, spiel: stiftSpiel }),
    (r) => {
      teilenErgebnis = { art: 'teilen', b: r };
      teilenErgebnisZeigen();
      auseinanderZeigen();
      gutMelden('Bereich abgetrennt. „Zurück“ setzt die Stücke wieder zusammen.');
    },
    true,
  );
}

/** Was man wählen kann: die Werkzeuge des Malers, „Objekt“ (= Ansicht, in der Ziehen Objekte schiebt) und „Messen“ */
type WerkzeugWahl = Werkzeug | 'objekt' | 'messen' | 'schichtblick' | 'schichtschnitt' | 'optimieren' | 'randglatt' | 'farbwechsel' | 'schichtreparatur';

/** Gruppe „Schichten“: Schneiden rastet zwischen zwei Schichten ein und zeigt die Schicht */
let schichtSchnitt = false;
/** Gruppe „Schichten“: Optimieren ist offen */
let optimierenAn = false;
/** Gruppe „Schichten“: Schichtweise reparieren ist offen */
let schichtRepAn = false;

// ------------------------------------------------------------ Schichten

/** Zahl der Schichten bis zur Höhe H */
function schichtZahl(H: number): number {
  const [h0, h] = schichten();
  return H <= h0 ? 1 : 1 + Math.ceil((H - h0) / h - 1e-6);
}
const mm2 = (n: number) => `${n.toLocaleString('de-DE', { minimumFractionDigits: n < 10 ? 1 : 0, maximumFractionDigits: 2 })} mm`;

/** Schalter „Schichtlinien“ (Werkstatt, Ansehen): Schichtlinien in jeder Gruppe, wie die Dreiecke */
let schichtlinien = (() => {
  try {
    return localStorage.getItem('fw-schichtlinien') === '1';
  } catch {
    return false;
  }
})();

/** Gruppe „Schichten“: Schichten-Ansicht an/aus, Düse, Schichtzahl, Optimieren-Feld */
function schichtenZeigen() {
  const an = schichtenOffen();
  ansicht.schichtBlick(an || (schichtlinien && modus === 'werkstatt'), schichten(), an);
  $('opt-schichten').hidden = !an;
  optimierenZeigen();
  farbwechselZeigen();
  schichtRepZeigen();
  ansicht.ueberhangZeigen(an && ueberhangAn && !(schichtRepAn && stapel.aktiv));
  if (!an) {
    aufbauStoppen();
    ansicht.hoeheKappen(null);
    ansicht.schichtMarke(null);
    return;
  }
  ueberhangInfoZeigen();
  document.querySelectorAll<HTMLButtonElement>('[data-duese]').forEach((k) => k.classList.toggle('an', Number(k.dataset.duese) === duese));
  const [h0, h] = schichten();
  const n = schichtZahl(ansicht.modellHoehe());
  let text = `Schichthöhe ${mm2(h)}${h0 !== h ? ` (erste ${mm2(h0)})` : ''} · ${zahl(n)} Schichten`;
  if (modus === 'werkstatt' && duese > 0) {
    const [e0, e] = schichtenEingestellt();
    if (e0 !== h0 || e !== h) text += `. In Bambu Studio dieselbe Düse und ${mm2(h)} Schichthöhe einstellen, damit es passt.`;
  }
  $('schicht-info').textContent = text;
  schichtMarkeZeigen();
}

function schichtMausZeigen(z: number | null) {
  schichtMausZ = z;
  // Während der Aufbau läuft, zeigt er die Schicht (die Maus stört nicht)
  if (z !== null && !aufbau) schichtVonMaus = true;
  schichtMarkeZeigen();
}


/** Grenzen der Schicht Nummer nr (ab 1) */
function schichtGrenzen(nr: number): [number, number] {
  const [h0, h] = schichten();
  return nr <= 1 ? [0, h0] : [h0 + (nr - 2) * h, h0 + (nr - 1) * h];
}

/** Farben einer Schicht als Punkte mit Namen, die meiste Farbe zuerst */
function schichtFarbenHtml(laengen: Map<number, number> | undefined, vorne = ''): string {
  if (!modell || !laengen || laengen.size === 0) return vorne ? `<span class="leise">${vorne} keine Wand</span>` : '';
  const liste = [...laengen.entries()].filter(([, l]) => l > 0).sort((a, b) => b[1] - a[1]);
  const teile = liste.slice(0, 4).map(([f]) => {
    const fk = modell!.kopf.filamente[f - 1];
    // Farben aus der Datei ohne Namen in der Palette: Nummer wie in der Farbliste (Taste 1 bis 9)
    const name = (fk && farbnameVon(fk.name, fk.farbe)) ?? `Farbe ${f}`;
    return `<span class="schicht-farbe" title="${escape(fk ? farbText(fk) : name)}"><i style="background:${fk?.farbe ?? '#c8c8c8'}"></i>${escape(name)}</span>`;
  });
  if (liste.length > 4) teile.push(`<span class="leise">+ ${liste.length - 4} weitere</span>`);
  const kopf = vorne ? `<span class="leise">${vorne}</span>` : liste.length > 1 ? `<span class="leise">${liste.length} Farben:</span>` : '';
  return kopf + teile.join('');
}

/**
 * Schichten in ihren Druckfarben zeigen: in „Ansehen“ die Schicht unter der Maus (oder die beim
 * Durchgehen gewählte, dann ist der Rest etwas dunkler), in „Teilen“ die beiden Schichten am Schnitt.
 */
function schichtMarkeZeigen() {
  const w = aktivesWerkzeug();
  const an = schichtenOffen();
  $('schicht-waehlen').hidden = !an || w !== 'schichtblick';
  if (an && w === 'schichtblick') {
    const n = schichtZahl(ansicht.modellHoehe());
    if (schichtGewaehlt !== null) schichtGewaehlt = Math.min(Math.max(1, schichtGewaehlt), n);
    const regler = $<HTMLInputElement>('schicht-regler');
    regler.max = String(n);
    if (schichtGewaehlt !== null) regler.value = String(schichtGewaehlt);
    $('aufbau-abspielen').textContent = aufbau ? '■ Anhalten' : '▶ Aufbau abspielen';
    $<HTMLInputElement>('schicht-bis-hier').checked = schichtBisHier;
    ansicht.hoeheKappen((aufbau || schichtBisHier) && schichtGewaehlt !== null ? schichtGrenzen(schichtGewaehlt)[1] + 0.001 : null);
    const maus = schichtVonMaus && schichtMausZ !== null ? maler.schichtBei(schichtMausZ).nr : null;
    const nr = maus ?? schichtGewaehlt;
    if (nr === null) {
      ansicht.schichtMarke(null);
      $('schicht-maus').textContent = 'Fahr mit der Maus über das Modell oder geh mit dem Regler durch die Schichten.';
      $('schicht-maus').classList.add('leise');
      return;
    }
    const [z0, z1] = schichtGrenzen(nr);
    const [farben] = ansicht.schichtMarke([[z0, z1]], maus === null);
    $('schicht-maus').classList.remove('leise');
    $('schicht-maus').innerHTML = `Schicht ${zahl(nr)} von ${zahl(n)} · ${mm2(z0)} bis ${mm2(z1)}<div class="schicht-farben">${schichtFarbenHtml(farben)}</div>`;
    return;
  }
  $('schicht-maus').textContent = '';
  aufbauStoppen();
  ansicht.hoeheKappen(null);
  const z = entwurf ? entwurf.hoehe() : schnittMausZ;
  if (an && w === 'schichtschnitt' && z !== null) {
    const unten = maler.schichtBei(z - 0.001).nr;
    const oben = maler.schichtBei(z + 0.001).nr;
    const [fu, fo] = ansicht.schichtMarke([schichtGrenzen(unten), schichtGrenzen(oben)]);
    const text = `${entwurf ? '' : `Schnitt bei ${zahl2(z)} mm Höhe, `}zwischen Schicht ${zahl(unten)} und ${zahl(oben)}`;
    $('schnitt-hoehe').innerHTML =
      `${text}<div class="schicht-farben">${schichtFarbenHtml(fu, 'Darunter:')}</div><div class="schicht-farben">${schichtFarbenHtml(fo, 'Darüber:')}</div>`;
    return;
  }
  ansicht.schichtMarke(null);
}

/** Beim Durchgehen eine Schicht weiter (Regler, Knöpfe, Pfeiltasten) */
function schichtSchritt(um: number) {
  aufbauStoppen();
  const n = schichtZahl(ansicht.modellHoehe());
  const von = schichtGewaehlt ?? (schichtMausZ !== null ? maler.schichtBei(schichtMausZ).nr : um > 0 ? 0 : n + 1);
  schichtGewaehlt = Math.min(Math.max(1, von + um), n);
  schichtVonMaus = false;
  schichtMarkeZeigen();
}
/** Aufbau-Zeitraffer: Schicht für Schicht von unten nach oben, mit den echten Farben (6 bis 20 Sekunden) */
function aufbauSchritt(t: number) {
  if (!aufbau) return;
  const n = schichtZahl(ansicht.modellHoehe());
  const dauer = Math.min(20000, Math.max(6000, n * 25));
  const k = Math.min(n, aufbau.von + Math.floor(((t - aufbau.start) / dauer) * n));
  schichtGewaehlt = Math.max(1, k);
  schichtVonMaus = false;
  if (k >= n) {
    aufbauStoppen();
    schichtMarkeZeigen();
    return;
  }
  schichtMarkeZeigen();
  if (aufbau) aufbau.raf = requestAnimationFrame(aufbauSchritt);
}
function aufbauStoppen() {
  if (!aufbau) return;
  cancelAnimationFrame(aufbau.raf);
  aufbau = null;
  $('aufbau-abspielen').textContent = '▶ Aufbau abspielen';
}
$('aufbau-abspielen').addEventListener('click', () => {
  if (aufbau) {
    aufbauStoppen();
    schichtMarkeZeigen();
    return;
  }
  const n = schichtZahl(ansicht.modellHoehe());
  // Angehalten mitten drin: dort weiter, sonst von unten
  const von = schichtGewaehlt !== null && schichtGewaehlt < n && schichtBisHier ? schichtGewaehlt : 1;
  aufbau = { start: performance.now(), von, raf: 0 };
  schichtGewaehlt = von;
  schichtVonMaus = false;
  schichtMarkeZeigen();
  aufbau.raf = requestAnimationFrame(aufbauSchritt);
});
$<HTMLInputElement>('schicht-bis-hier').addEventListener('change', (e) => {
  schichtBisHier = (e.target as HTMLInputElement).checked;
  if (schichtBisHier && schichtGewaehlt === null) schichtGewaehlt = schichtMausZ !== null ? maler.schichtBei(schichtMausZ).nr : 1;
  schichtVonMaus = false;
  schichtMarkeZeigen();
});
/** Überhang-Ampel: Flächen in cm² unter dem Schalter */
function ueberhangInfoZeigen() {
  const info = $('ueberhang-info');
  $<HTMLInputElement>('ueberhang-zeigen').checked = ueberhangAn;
  info.hidden = !ueberhangAn;
  if (!ueberhangAn) return;
  const { rot, gelb } = ansicht.ueberhangFlaechen(schichten()[0]);
  const cm2 = (f: number) => `${(f / 100).toLocaleString('de-DE', { maximumFractionDigits: f < 1000 ? 1 : 0 })} cm²`;
  info.innerHTML =
    rot < 1 && gelb < 1
      ? 'Keine Überhänge: Das Modell druckt ohne Stützen.'
      : `<div class="schicht-farben"><span class="schicht-farbe"><i style="background:#ff5a5f"></i>Rot ${cm2(rot)}</span><span class="leise">steiler als 45°, braucht meist Stützen</span></div>` +
        `<div class="schicht-farben"><span class="schicht-farbe"><i style="background:#ffbe0b"></i>Gelb ${cm2(gelb)}</span><span class="leise">35° bis 45°, wird knapp</span></div>`;
}
$<HTMLInputElement>('ueberhang-zeigen').addEventListener('change', (e) => {
  ueberhangAn = (e.target as HTMLInputElement).checked;
  ansicht.ueberhangZeigen(ueberhangAn && schichtenOffen());
  ueberhangInfoZeigen();
});
$('schicht-runter').addEventListener('click', () => schichtSchritt(-1));
$('schicht-hoch').addEventListener('click', () => schichtSchritt(1));
$<HTMLInputElement>('schicht-regler').addEventListener('input', (e) => {
  aufbauStoppen();
  schichtGewaehlt = Number((e.target as HTMLInputElement).value);
  schichtVonMaus = false;
  schichtMarkeZeigen();
});

// ---------- Schichten reparieren: Stelle anmalen, Schichten im Modell zurechtziehen, neu bauen

/** Beim Anmalen: wegnehmen statt anmalen */
let srWegnehmen = false;
/** Ist das Modell gerade grau (die Schichten der Stelle sind zu sehen)? */
let srGrau = false;
const SR_GRAU = new THREE.Color('#8a8f98');

function srGrauSetzen(an: boolean) {
  if (an === srGrau) return;
  srGrau = an;
  ansicht.farbenZeigen(an ? (_tb, _d, ziel) => (ziel.copy(SR_GRAU), true) : null);
  // Die angemalte Stelle stört, solange ihre Schichten zu sehen sind
  ansicht.bereichVerstecken(an || reparatur !== null, !!reparatur?.r.gewachsen);
}

/** Werkzeug passend zum Schritt: anmalen (Formen-Pinsel) oder Schichten ziehen (Ansicht) */
function srWerkzeugStellen() {
  if (!schichtRepAn) return;
  const soll = stapel.aktiv ? 'ansicht' : 'formen';
  if (maler.e.werkzeug !== soll) maler.werkzeugWaehlen(soll);
  maler.form.markieren = !stapel.aktiv;
  maler.e.umkehren = !stapel.aktiv && srWegnehmen;
}

/** Ein Klick aufs Modell (ohne einen Umriss zu packen): nichts, die Ansicht dreht beim Ziehen */
function schichtRepKlick(_t: Treffer | null) {}

/** Erste und letzte Schicht der angemalten Stelle */
function srSchichtenDer(m: { pos: Float32Array; idx: Uint32Array; dreiecke: number[] }): [number, number] {
  let zMin = Infinity;
  let zMax = -Infinity;
  for (const d of m.dreiecke) {
    for (let k = 0; k < 3; k++) {
      const z = m.pos[m.idx[d * 3 + k] * 3 + 2];
      if (z < zMin) zMin = z;
      if (z > zMax) zMax = z;
    }
  }
  return [maler.schichtBei(zMin).nr, maler.schichtBei(zMax).nr];
}

/** Feld links: erst Anmalen, dann die Schichten */
function schichtRepZeigen() {
  const feld = $('schichtrep-feld');
  const st = stapel;
  const offen = schichtRepAn && !!modell && schichtenOffen();
  st.anzeigen(offen);
  srGrauSetzen(offen && st.aktiv);
  feld.hidden = !offen;
  // Ampel und Schicht-Zeile gehören zu den anderen Werkzeugen der Gruppe
  $('ueberhang-feld').hidden = offen;
  if (schichtRepAn) {
    srWerkzeugStellen();
    $('werkzeug-satz').textContent = werkzeugSatz();
  }
  if (feld.hidden) return;
  const chip = (id: string, text: string, titel: string, an = false, aus = false) =>
    `<button class="chip${an ? ' an' : ''}" data-sr="${id}" title="${titel}"${aus ? ' disabled' : ''}>${text}</button>`;
  if (!st.aktiv) {
    const m = maler.bereich.markiert();
    const da = !!m && m.dreiecke.length > 0;
    let info = 'Noch nichts angemalt.';
    let flach = false;
    if (da) {
      flach = eherFlach(lageVon(maler.form.formungFuer(m!.tb), m!.dreiecke));
      const [von, bis] = srSchichtenDer(m!);
      const n = bis - von + 1;
      info = n === 1 ? `Angemalt: Schicht ${zahl(von)}.` : `Angemalt: Schicht ${zahl(von)} bis ${zahl(bis)} (${zahl(n)} Schichten).`;
    }
    feld.innerHTML = `<div class="sr-schritt"><b>1</b><span>Male die Stelle mit dem Fehler an, ruhig etwas größer als die Beule oder Delle.</span></div>
    <div class="knopfreihe">
      ${chip('anmalen', 'Anmalen', 'Mit gedrückter Maus über die Stelle fahren', !srWegnehmen)}
      ${chip('wegnehmen', 'Wegnehmen', 'Zu viel Angemaltes wieder wegnehmen (wie Umschalt gedrückt halten)', srWegnehmen)}
      ${chip('alles-weg', 'Alles weg', 'Die ganze Markierung weg', false, !da)}
    </div>
    <label class="sr-weich" title="Größe des Pinsels. Auch Strg+Rad über dem Modell.">
      <span class="reihe-name">Größe</span><input type="range" id="sr-groesse" min="0" max="1000" value="${groesseZuRegler(maler.form.e.groesse, FORM_MIN, FORM_MAX)}" /><b id="sr-groesse-wert">${mm(maler.form.e.groesse)}</b>
    </label>
    <div class="hinweis${da ? ' gut' : ''}">${info}</div>
    ${
      flach
        ? `<div class="hinweis warnung" id="sr-flach">Diese Stelle liegt eher flach. Dort liegen die Schichten weit auseinander und lassen sich schlecht ziehen. Spoolpop hat bessere Ideen dafür.
      <button class="knopf" id="sr-vorschlaege" title="Mit derselben Markierung zu Reparieren → Kaputte Stelle anmalen"><span></span>Vorschläge zeigen</button></div>`
        : ''
    }
    <div class="sr-schritt"><b>2</b><span>Dann die Schichten dort zeigen. Der Rest wird grau.</span></div>
    <div class="knopfreihe">
      <button class="knopf${flach ? '' : ' p'}${da && !flach ? ' leuchtet' : ''}" id="sr-zeigen"${da ? '' : ' disabled'} title="Die Schichten der angemalten Stelle als Umrisse im Modell zeigen (Enter)"><span></span>Schichten zeigen</button>
    </div>`;
    symbolSetzen($('sr-zeigen'), 'schichtblick', 16);
    if (flach) symbolSetzen($('sr-vorschlaege'), 'beispiel', 16);
    return;
  }
  const g = st.gewaehlt;
  const [z0, z1] = schichtGrenzen(g);
  const zahlGeaendert = st.geaendert;
  const nb = st.heileNachbarn();
  const name = modell?.kopf.teile[st.e!.tb.nr]?.name ?? '';
  const weich = st.weich > 0 ? mm2(st.weich) : 'ein Punkt';
  const kaputt = st.kaputt;
  feld.innerHTML = `<div class="sr-schicht">
      ${chip('runter', '▼', 'Eine Schicht tiefer (Pfeil runter, Bild runter: 10 Schichten)', false, g <= st.von)}
      <div class="sr-nr"><b>Schicht ${zahl(g)}</b><small>Stelle: Schicht ${zahl(st.von)} bis ${zahl(st.bis)} · ${mm2(z0)} bis ${mm2(z1)}${name ? ` · ${escape(name)}` : ''}</small></div>
      ${chip('hoch', '▲', 'Eine Schicht höher (Pfeil hoch, Bild hoch: 10 Schichten)', false, g >= st.bis)}
    </div>
    <div class="hinweis${zahlGeaendert ? ' gut' : ''}">${
      zahlGeaendert
        ? `${zahl(zahlGeaendert)} ${zahlGeaendert === 1 ? 'Schicht' : 'Schichten'} geändert. „Übernehmen“ baut sie ins Modell.`
        : `Noch nichts geändert. Tipp: Eine Schicht auf einen blauen Umriss ziehen, dann legt sich die ganze Stelle an.${st.schritt > 1 ? ` Zu sehen ist jede ${zahl(st.schritt)}. Schicht.` : ''}`
    }</div>
    ${kaputt.length ? `<div class="hinweis warnung">Schicht ${kaputt.map(zahl).join(', ')}: Der Umriss kreuzt sich. Dort etwas zurückziehen oder „Mitgehen“ größer stellen.</div>` : ''}
    <div class="knopfreihe">
      <button class="knopf p" id="sr-uebernehmen"${zahlGeaendert && !kaputt.length ? '' : ' disabled'} title="Geänderte Schichten ins Modell bauen (Enter)"><span></span>Übernehmen</button>
      <button class="knopf" id="sr-verwerfen" title="${zahlGeaendert ? 'Änderungen wegwerfen und' : ''} zurück zum Anmalen (Esc)"><span></span>${zahlGeaendert ? 'Verwerfen' : 'Neu anmalen'}</button>
    </div>
    <label class="sr-weich" title="So weit geht der Umriss beim Ziehen mit. Ganz links: nur der eine Punkt.">
      <span class="reihe-name">Mitgehen</span><input type="range" id="sr-weich" min="0" max="10" step="0.5" value="${st.weich}" /><b id="sr-weich-wert">${weich}</b>
    </label>
    <div class="knopfreihe sr-befehle">
      ${chip('automatik', 'Automatik', 'Alle Schichten der Stelle gleichmäßig zwischen der heilen Schicht darunter und darüber. Gut für Beulen und Dellen.', false, nb.unten === null && nb.oben === null)}
      ${chip('zurueck', 'Wie vorher', 'Alle Schichten wieder wie im Modell', false, !zahlGeaendert)}
      ${chip('vergessen', 'Punkte vergessen', 'Gemerkte Punkte der Spurlinien vergessen')}
    </div>
    <label class="schalter-klein" title="Der gepackte Punkt rastet an Ecken, Mitten und Umrissen der heilen Schichten ein (senkrecht darüber oder darunter)"
      ><input type="checkbox" id="sr-einrasten"${st.einrasten ? ' checked' : ''} /> Einrasten an heilen Schichten</label>
    <label class="schalter-klein" title="Wie in AutoCAD: über einer Ecke oder Mitte kurz warten merkt den Punkt (gelbes Plus). Beim Ziehen erscheint eine gestrichelte Linie durch ihn, auf der man einrastet."
      ><input type="checkbox" id="sr-spuren"${st.spuren ? ' checked' : ''} /> Spurlinien</label>
    <div class="sr-legende">
      <span><i style="background:#ffbe0b"></i>gewählt</span><span><i style="background:#f4f1ea"></i>Stelle</span><span><i style="background:#1fc8a8"></i>geändert</span><span><i style="background:#3a86ff"></i>heil, direkt daneben</span><span><i style="background:#8f86c8"></i>heil, weiter weg</span>
    </div>`;
  symbolSetzen($('sr-uebernehmen'), 'ja', 16);
  symbolSetzen($('sr-verwerfen'), 'nein', 16);
}

/** Die Schichten der angemalten Stelle zeigen */
async function schichtRepStarten() {
  const m = maler.bereich.markiert();
  if (!m || !m.dreiecke.length || beschaeftigt || !modell) return;
  const e = ansicht.eintragFuer(m.tb);
  if (!e) return;
  meldung(null);
  if (await stapel.starten(e, m)) malOptionenZeigen();
}

async function schichtRepUebernehmen() {
  const st = stapel;
  if (!st.aktiv || !st.geaendert || beschaeftigt) return;
  const kaputt = st.kaputt;
  if (kaputt.length) {
    meldung(`Schicht ${kaputt.map(zahl).join(', ')}: Der Umriss kreuzt sich. Dort etwas zurückziehen oder „Mitgehen“ größer stellen.`);
    st.waehlen(kaputt[0]);
    return;
  }
  const teil = st.e!.tb.nr;
  const auftrag = st.schichtenFuerKern();
  const name = modell?.kopf.teile[teil]?.name ?? '';
  const wieviele = auftrag.length === 1 ? 'Eine Schicht' : `${zahl(auftrag.length)} Schichten`;
  await modellAendern(
    auftrag.length === 1 ? 'Baue die Schicht neu …' : `Baue ${zahl(auftrag.length)} Schichten neu …`,
    () => schichtenErsetzen(teil, auftrag),
    (b) => {
      const dazu = b.hinweise.length ? ` ${b.hinweise.join(' ')}` : '';
      gutMelden(`${wieviele} neu gebaut${name ? ` (${name})` : ''}. Strg+Z nimmt es zurück.${dazu}`);
    },
    true,
  );
  srWegnehmen = false;
  schichtRepZeigen();
  malOptionenZeigen();
}

/** Zurück zum Anmalen (Änderungen an den Schichten weg) */
async function schichtRepZurueck(fragen = true) {
  const n = stapel.geaendert;
  if (fragen && n > 1 && !(await nachfragen(`Die Änderungen an ${zahl(n)} Schichten verwerfen?`))) return;
  stapel.schliessen();
  malOptionenZeigen();
}

$('schichtrep-feld').addEventListener('click', (ev) => {
  const z = ev.target as HTMLElement;
  const st = stapel;
  if (z.closest('#sr-zeigen')) return void schichtRepStarten();
  if (z.closest('#sr-vorschlaege')) {
    reparierenOeffnen(true);
    return void vorschlaegeRechnen();
  }
  if (z.closest('#sr-uebernehmen')) return void schichtRepUebernehmen();
  if (z.closest('#sr-verwerfen')) return void schichtRepZurueck();
  const k = z.closest<HTMLButtonElement>('[data-sr]');
  if (!k || k.disabled) return;
  switch (k.dataset.sr) {
    case 'anmalen':
    case 'wegnehmen':
      srWegnehmen = k.dataset.sr === 'wegnehmen';
      maler.e.umkehren = srWegnehmen;
      return schichtRepZeigen();
    case 'alles-weg':
      maler.bereich.aufheben();
      return schichtRepZeigen();
    case 'runter':
      return st.waehlen(st.gewaehlt - 1);
    case 'hoch':
      return st.waehlen(st.gewaehlt + 1);
    case 'automatik':
      return st.automatikSetzen();
    case 'zurueck':
      return st.allesZurueck();
    case 'vergessen':
      return st.gemerktLeeren();
  }
});
$('schichtrep-feld').addEventListener('input', (ev) => {
  const z = ev.target as HTMLInputElement;
  if (z.id === 'sr-weich') {
    stapel.weich = Number(z.value);
    $('sr-weich-wert').textContent = stapel.weich > 0 ? mm2(stapel.weich) : 'ein Punkt';
  } else if (z.id === 'sr-groesse') {
    maler.form.e.groesse = reglerZuGroesse(Number(z.value), FORM_MIN, FORM_MAX);
    $('sr-groesse-wert').textContent = mm(maler.form.e.groesse);
  }
});
$('schichtrep-feld').addEventListener('change', (ev) => {
  const z = ev.target as HTMLInputElement;
  if (z.id === 'sr-einrasten') stapel.einrasten = z.checked;
  else if (z.id === 'sr-spuren') {
    stapel.spuren = z.checked;
    if (!z.checked) stapel.gemerktLeeren();
  }
});

// ---------- Optimieren: Ränder begradigen, auf Schichten einrasten, Krümel weg

const optWahl: { staerke: Staerke; raender: boolean; waagerecht: boolean; krumel: boolean } = { staerke: 'mittel', raender: true, waagerecht: true, krumel: true };
/**
 * Optimieren gibt es seit 0.9.17 zweimal: „Ränder glätten“ unter Färben (nur Glätten) und „Farbwechsel sparen“
 * unter Drucken (alles, was Wechsel spart). Gerechnet wird gleich, nur die Haken sind vorbelegt.
 */
type OptArt = 'raender' | 'sparen';
let optArt: OptArt = 'sparen';
/** Haken der Art „Farbwechsel sparen“ (bleiben gemerkt, wenn man zwischendurch Ränder glättet) */
const optSparenWahl = { raender: true, waagerecht: true, krumel: true };
function optArtSetzen(a: OptArt) {
  if (optArt === 'sparen') Object.assign(optSparenWahl, { raender: optWahl.raender, waagerecht: optWahl.waagerecht, krumel: optWahl.krumel });
  optArt = a;
  if (a === 'raender') Object.assign(optWahl, { raender: true, waagerecht: false, krumel: false });
  else Object.assign(optWahl, optSparenWahl);
}
/** Farbwechsel jetzt (gemerkt bis zur nächsten Änderung) */
let wechselJetzt: { stand: number; schichten: string; w: Wechselzahl } | null = null;
/** Letzte Optimierung, solange sie noch verworfen werden kann */
let optimiert: { stand: number; vorher: Wechselzahl; nachher: Wechselzahl; stellen: number; waagerecht: number; krumel: number; orte: [number, number, number][] } | null =
  null;
let optimiertRechnet = false;
/** Fortschritt beim Rechnen (0 bis 1) und ob abgebrochen werden soll */
let optAnteil = 0;
let optAbbruch = false;
class OptAbbruch extends Error {}

const plattenTeile = () => [...new Set(ansicht.eintraege.map((e) => e.tb))];

function wechselZahl(): Wechselzahl {
  const [h0, h] = schichten();
  const key = `${h0}/${h}`;
  if (!wechselJetzt || wechselJetzt.stand !== verlauf.stand || wechselJetzt.schichten !== key)
    wechselJetzt = { stand: verlauf.stand, schichten: key, w: farbwechselZaehlen(plattenTeile(), h0, h) };
  return wechselJetzt.w;
}

// ------------------------------------------------------------ Teilen-Vorschlag mit Spülabfall

let sparJetzt: { stand: number; schichten: string; b: Sparbefund } | null = null;
let sparGrossErlaubt = false;

/** Werkzeug „Nach Farbe“: welche Farbfläche lohnt es abzutrennen und für sich zu drucken? */
function sparZeigen(an: boolean) {
  const box = $('spar-vorschlag');
  if (!an || !modell || beschaeftigt) {
    box.hidden = true;
    return;
  }
  const [h0, h] = schichten();
  const key = `${h0}/${h}`;
  if (!sparJetzt || sparJetzt.stand !== verlauf.stand || sparJetzt.schichten !== key) {
    // Große Modelle (über eine Million Dreiecke): erst auf Knopfdruck rechnen, sonst hakt das Werkzeug
    const dreiecke = plattenTeile().reduce((n, tb) => n + tb.dreiecke, 0);
    if (dreiecke > 1_000_000 && !sparGrossErlaubt) {
      box.innerHTML = `<div class="spar-kopf">Spar-Tipp</div><div class="spar-text">Welche Farbfläche lohnt es abzutrennen, um Spülabfall zu sparen?</div>
        <button class="knopf klein" id="spar-rechnen">Suchen (dauert bei diesem großen Modell ein paar Sekunden)</button>`;
      box.hidden = false;
      return;
    }
    const t0 = performance.now();
    sparJetzt = { stand: verlauf.stand, schichten: key, b: sparvorschlaege(plattenTeile(), h0, h) };
    console.info(`[Spoolpop] Spar-Vorschlag in ${Math.round(performance.now() - t0)} ms`);
  }
  const b = sparJetzt.b;
  if (!b.vorschlaege.length) {
    box.hidden = true;
    return;
  }
  const g = (n: number) => `${zahl(Math.round(n * SPUEL_GRAMM[0]))}–${zahl(Math.round(n * SPUEL_GRAMM[1]))} g`;
  box.innerHTML = `<div class="spar-kopf">Spar-Tipp</div>
    <div class="spar-text">Gerade ${zahl(b.wechsel)} Farbwechsel. Diese Flächen für sich zu drucken (abtrennen, auf eine eigene Platte, in einer Farbe) spart Spülabfall:</div>
    ${b.vorschlaege
      .map((v, i) => {
        const fk = modell!.kopf.filamente[v.farbe - 1];
        const name = (fk && farbnameVon(fk.name, fk.farbe)) ?? `Farbe ${v.farbe}`;
        return `<div class="spar-zeile">
        <i style="background:${fk?.farbe ?? '#888'}"></i>
        <span><b>${escape(name)}</b> (${zahlMm(v.unten)}–${zahlMm(v.oben)} mm hoch): ${zahl(v.gespart)} Wechsel weniger, ≈ ${g(v.gespart)}</span>
        <button class="knopf klein" data-spar="${i}" title="Diese Fläche abtrennen und auf eine eigene Platte legen">Abtrennen und eigene Platte</button></div>`;
      })
      .join('')}
    <div class="spar-fuss">Annahme: ${zahl(SPUEL_GRAMM[0])}–${zahl(SPUEL_GRAMM[1])} g je Wechsel. Beim H2C mit mehreren Düsen oft weniger.</div>`;
  box.hidden = false;
}

$('spar-vorschlag').addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('#spar-rechnen')) {
    sparGrossErlaubt = true;
    laden(true, 'Suche Flächen zum Abtrennen …');
    setTimeout(() => {
      try {
        sparZeigen(true);
      } finally {
        laden(false);
        sparGrossErlaubt = false;
      }
    }, 30);
    return;
  }
  const k = (e.target as HTMLElement).closest<HTMLElement>('[data-spar]');
  const v = k && sparJetzt?.b.vorschlaege[Number(k.dataset.spar)];
  if (v) void sparAbtrennen(v);
});

/** Fläche abtrennen (wie ein Klick mit „Nach Farbe“), dann das Stück auf eine eigene Platte */
async function sparAbtrennen(v: Sparvorschlag) {
  if (!modell) return;
  let stueck: number | null = null;
  await modellAendern(
    'Trenne ab …',
    () => teilen({ teil: v.teil, dreieck: v.dreieck, punkt: [1 / 3, 1 / 3, 1 / 3], einlage_tiefe: einlageTiefe, stifte: mitStiften, spiel: stiftSpiel }),
    (b) => {
      teilenErgebnis = { art: 'teilen', b };
      const s = b.stuecke.find((x) => x.abgetrennt);
      if (s) stueck = s.teil;
    },
    true,
  );
  if (stueck === null || !modell) return;
  const teil: number = stueck;
  const alt = platteNr;
  await modellAendern(
    'Lege auf eine eigene Platte …',
    () => objekteAufNeuePlatte([], alt, teil),
    (b) => {
      gutMelden(
        `Abgetrennt und auf Platte ${b.platte + 1} gelegt: Es druckt dort in einer Farbe, ohne Wechsel. Oben kannst du zwischen den Platten wechseln. „Zurück“ holt es zurück.`,
      );
    },
    true,
  );
  malOptionenZeigen();
}

function optimierenVergessen() {
  wechselJetzt = null;
  planJetzt = null;
}

// ---------- Farbwechsel nach Höhe (Drucker ohne AMS)

let planJetzt: { stand: number; schichten: string; p: SchichtPlan } | null = null;

function plan(): SchichtPlan {
  const [h0, h] = schichten();
  const key = `${h0}/${h}`;
  if (!planJetzt || planJetzt.stand !== verlauf.stand || planJetzt.schichten !== key)
    planJetzt = { stand: verlauf.stand, schichten: key, p: schichtPlan(plattenTeile(), h0, h) };
  return planJetzt.p;
}

/** Punkt in der Druckfarbe und Name (wie in der Schichtzeile) */
function farbPunkt(f: number): string {
  const fk = modell?.kopf.filamente[f - 1];
  const name = (fk && farbnameVon(fk.name, fk.farbe)) ?? `Farbe ${f}`;
  return `<span class="schicht-farbe"><i style="background:${fk?.farbe ?? '#c8c8c8'}"></i>${escape(name)}</span>`;
}

/** Schichten → Ohne AMS: der Wechselplan (wo der Drucker anhält, was man einlegt) und „Je Schicht eine Farbe“ */
function farbwechselZeigen() {
  const feld = $('farbwechsel-feld');
  const an = !!modell && schichtenOffen() && aktivesWerkzeug() === 'farbwechsel';
  feld.hidden = !an;
  if (!an) return;
  const p = plan();
  if (p.baender.length === 0) {
    feld.innerHTML = '';
    return;
  }
  const zeilen: string[] = [];
  const zeigen = p.baender.length > 12 ? p.baender.slice(0, 11) : p.baender;
  zeigen.forEach((b, i) => {
    const ab = schichtGrenzen(b.von)[0];
    zeilen.push(
      i === 0
        ? `<li><span class="leise">Zum Start einlegen:</span> ${farbPunkt(b.farbe)}</li>`
        : `<li><span class="leise">Schicht ${zahl(b.von)}, ab ${mm2(ab)}:</span> anhalten, ${farbPunkt(b.farbe)} einlegen</li>`,
    );
  });
  if (zeigen.length < p.baender.length) zeilen.push(`<li class="leise">… und ${zahl(p.baender.length - zeigen.length)} weitere Wechsel</li>`);
  const wechsel = p.baender.length - 1;
  let kopf = wechsel === 0 ? '<b>Eine Farbe je Schicht, kein Wechsel nötig.</b>' : `<b>Ohne AMS: ${zahl(wechsel)} ${wechsel === 1 ? 'Wechsel' : 'Wechsel'} von Hand</b>`;
  let warnung = '';
  if (p.mehrfarbig.length) {
    const von = p.mehrfarbig[0].nr;
    const bis = p.mehrfarbig[p.mehrfarbig.length - 1].nr;
    kopf = `<b>Ohne AMS geht das so noch nicht</b>`;
    warnung = `<div class="hinweis warnen">In ${zahl(p.mehrfarbig.length)} ${p.mehrfarbig.length === 1 ? 'Schicht sind' : 'Schichten sind'} mehrere Farben (${von === bis ? `Schicht ${zahl(von)}` : `Schicht ${zahl(von)} bis ${zahl(bis)}`}). Dort müsste der Drucker in jeder Schicht anhalten, rund ${zahl(wechselZahl().wechsel)} Wechsel.
      <button class="knopf p breit" id="je-schicht-einfarbig"><span></span>Je Schicht eine Farbe</button>
      <small>Jede dieser Schichten bekommt ihre häufigste Farbe. „Zurück“ holt die Bemalung wieder.</small></div>`;
  }
  feld.innerHTML = `<div class="hinweis">${kopf}<ul class="wechselplan">${zeilen.join('')}</ul>
      <small>Beim Senden in Bambu Studio die Farben der externen Spule zuordnen. Der Drucker hält bei jedem Wechsel an, dann die nächste Farbe einlegen und weiter.</small></div>${warnung}`;
  const knopf = document.getElementById('je-schicht-einfarbig');
  if (knopf) {
    symbolSetzen(knopf, 'farbwechsel', 16);
    knopf.addEventListener('click', () => {
      const baender = plan().mehrfarbig.map((m): [number, number, number] => {
        const [z0, z1] = schichtGrenzen(m.nr);
        return [z0, z1, m.haupt];
      });
      laden(true, 'Färbe die Schichten …');
      // Erst zeichnen lassen, dann rechnen (große Modelle brauchen etwas)
      setTimeout(() => {
        try {
          maler.schichtenFaerben(baender);
          gutMelden(`${zahl(baender.length)} ${baender.length === 1 ? 'Schicht hat' : 'Schichten haben'} jetzt eine Farbe. „Zurück“ holt die Bemalung wieder.`);
        } finally {
          laden(false);
          malOptionenZeigen();
        }
      }, 30);
    });
  }
}

/** Beim Verlassen von „Optimieren“ bleibt das Ergebnis (wie Übernehmen), nur die Markierungen gehen. Läuft die Rechnung noch, wird sie abgebrochen. */
function optimierenSchliessen() {
  if (optimiertRechnet) optAbbruch = true;
  if (!optimiert) return;
  optimiert = null;
  ansicht.markieren(null);
}

const wechselText = (w: Wechselzahl) =>
  `${zahl(w.wechsel)} Farbwechsel, in ${zahl(w.mehrfarbig)} von ${zahl(Math.max(w.schichten, schichtZahl(ansicht.modellHoehe())))} Schichten mehrere Farben`;

function optimierenZeigen() {
  const feld = $('optimieren-feld');
  const an = optimierenAn && !!modell;
  feld.hidden = !an;
  if (!an) return;
  if (optimiertRechnet) {
    feld.innerHTML = `<div class="hinweis"><div class="kreisel"></div> Rechne … <b id="opt-prozent"></b>
        <div class="balken"><i id="opt-balken"></i></div>
        <small>Große Modelle mit Millionen Dreiecken brauchen eine Weile${kernZahl(MEHRKERN_AB) > 1 ? `. Spoolpop rechnet dann auf ${kernZahl(MEHRKERN_AB)} Kernen gleichzeitig.` : '.'}</small></div>
      <button class="knopf breit" id="opt-abbrechen"${optAbbruch ? ' disabled' : ''}><span></span>Abbrechen</button>`;
    symbolSetzen($('opt-abbrechen'), 'nein', 16);
    optFortschrittZeigen();
    return;
  }
  const o = optimiert;
  if (o && o.stand !== verlauf.stand) optimierenSchliessen();
  if (optimiert) {
    const teile: string[] = [];
    if (o!.stellen) teile.push(`${zahl(o!.stellen)} ${o!.stellen === 1 ? 'Stelle' : 'Stellen'} geglättet`);
    if (o!.waagerecht) teile.push(`${zahl(o!.waagerecht)} ${o!.waagerecht === 1 ? 'Rand' : 'Ränder'} auf eine Schicht gelegt`);
    if (o!.krumel) teile.push(`${zahl(o!.krumel)} ${o!.krumel === 1 ? 'Krümel' : 'Krümel'} entfernt`);
    const nichts = !o!.stellen && !o!.waagerecht && !o!.krumel;
    feld.innerHTML = nichts
      ? `<div class="hinweis gut">Hier gibt es nichts zu verbessern. 👍<br>${wechselText(o!.nachher)}.</div>`
      : `<div class="hinweis gut"><b>Farbwechsel: ${zahl(o!.vorher.wechsel)} → ${zahl(o!.nachher.wechsel)}</b><br>
          Schichten mit mehreren Farben: ${zahl(o!.vorher.mehrfarbig)} → ${zahl(o!.nachher.mehrfarbig)}<br>
          ${teile.join(', ')}. Die Stellen sind markiert.</div>
        <div class="knopfreihe">
          <button class="knopf p" id="opt-uebernehmen"><span></span>Übernehmen</button>
          <button class="knopf" id="opt-verwerfen"><span></span>Verwerfen</button>
        </div>`;
    if (!nichts) {
      symbolSetzen($('opt-uebernehmen'), 'ja', 16);
      symbolSetzen($('opt-verwerfen'), 'nein', 16);
    }
    return;
  }
  const w = wechselZahl();
  const chip = (st: Staerke, text: string, titel: string) =>
    `<button class="chip${optWahl.staerke === st ? ' an' : ''}" data-opt-staerke="${st}" title="${titel}">${text}</button>`;
  const haken = (id: keyof typeof optWahl, text: string, titel: string) =>
    `<label title="${titel}"><input type="checkbox" data-opt-wahl="${id}"${optWahl[id] ? ' checked' : ''} /> ${text}</label>`;
  const nurRand = optArt === 'raender';
  feld.innerHTML = `<div class="hinweis">${nurRand ? 'Zackige Farbränder werden glatte Linien. Streifen, Augen und Schrift bleiben.' : `Jetzt: ${wechselText(w)}.`}</div>
    <div class="schalter" data-nw${nurRand ? ' hidden' : ''}>
      ${haken('raender', 'Zackige Ränder glätten', 'Sägezähne an Farbrändern verschwinden, der Rand wird eine glatte Linie. Streifen, Augen und Schrift bleiben.')}
      ${haken('waagerecht', 'Fast waagerechte Ränder auf eine Schicht', 'Ein Rand, der rundherum nur wenig in der Höhe schwankt, wechselt die Farbe dann in genau einer Schicht.')}
      ${haken('krumel', 'Farbkrümel entfernen', 'Winzige Farbflecken bekommen die Farbe drumherum. Jeder Fleck kostet sonst einen Farbwechsel.')}
    </div>
    <div class="knopfreihe"><span class="reihe-name">Stärke</span>
      ${chip('wenig', 'Sanft', 'Nur kleine Zacken, Fenster 0,8 mm')}
      ${chip('mittel', 'Normal', 'Zacken bis etwa 1,5 mm, Fenster 1,6 mm')}
      ${chip('viel', 'Kräftig', 'Auch grobe Zacken, Fenster 3,2 mm. Feine Details können verschwinden.')}
    </div>
    <button class="knopf p breit" id="opt-los"${!optWahl.raender && !optWahl.waagerecht && !optWahl.krumel ? ' disabled' : ''}><span></span>${nurRand ? 'Ränder glätten' : 'Farbwechsel sparen'}</button>`;
  symbolSetzen($('opt-los'), 'optimieren', 18);
}

function optFortschrittZeigen() {
  const p = document.getElementById('opt-prozent');
  const b = document.getElementById('opt-balken');
  const z = Math.min(99, Math.floor(optAnteil * 100));
  if (p) p.textContent = `${z} %`;
  if (b) b.style.width = `${z}%`;
}

let optLetzteRuhe = 0;
/** Takt für einen Abschnitt der Rechnung (von `basis` bis `basis + breite`): zeigt den Fortschritt, lässt etwa alle 50 ms zeichnen und bricht ab, wenn gewünscht */
const optTakt =
  (basis: number, breite: number): Takt =>
  async (anteil) => {
    if (optAbbruch) throw new OptAbbruch();
    if (performance.now() - optLetzteRuhe < 50) return;
    optAnteil = basis + breite * anteil;
    optFortschrittZeigen();
    await new Promise((r) => setTimeout(r, 0));
    optLetzteRuhe = performance.now();
    if (optAbbruch) throw new OptAbbruch();
  };

function optimierenLos() {
  if (!modell || optimiertRechnet || beschaeftigt) return;
  optimiertRechnet = true;
  optAbbruch = false;
  optAnteil = 0;
  // Solange gerechnet wird, nichts anderes am Modell ändern (die Ansicht ist abgedeckt, „Zurück“ gesperrt)
  beschaeftigt = true;
  optimierenZeigen();
  laden(true, 'Optimiere …');
  // Erst die Anzeige „Rechne …“ zeichnen lassen
  setTimeout(() => {
    optLetzteRuhe = performance.now();
    void optimierenRechnen()
      .catch((e) => {
        if (e instanceof OptAbbruch) gutMelden('Optimieren abgebrochen. Es hat sich nichts geändert.');
        else meldung(String(e instanceof Error ? e.message : e));
      })
      .finally(() => {
        optimiertRechnet = false;
        optAbbruch = false;
        beschaeftigt = false;
        laden(false);
        malOptionenZeigen();
      });
  }, 40);
}

async function optimierenRechnen() {
  const t0 = performance.now();
  const [h0, h] = schichten();
  const teile = plattenTeile();
  const vorher = wechselZahl();
  const betroffen = new Map<TeilBemalung, Set<number>>();
  const merken = (tb: TeilBemalung, d: number) => {
    let s = betroffen.get(tb);
    if (!s) betroffen.set(tb, (s = new Set()));
    s.add(d);
  };
  const orte: [number, number, number][] = [];
  let krumel = 0;
  let stellen = 0;
  let waagerecht = 0;
  const randTeil = optWahl.raender || optWahl.waagerecht;
  // Anteile am Fortschrittsbalken: Krümel ein Viertel, Ränder der Rest
  const kAnteil = optWahl.krumel ? (randTeil ? 0.25 : 1) : 0;
  const nT = Math.max(1, teile.length);
  verlauf.beginnen();
  try {
    if (optWahl.krumel) {
      const grenze = krumelGrenze(optWahl.staerke);
      for (let i = 0; i < teile.length; i++) {
        const tb = teile[i];
        const gefunden = await flaechenVermessenNachUndNach(
          maler.fuellerFuer(tb),
          (m) => m.nachbar > 0 && m.flaeche < grenze,
          optTakt((kAnteil * i) / nT, kAnteil / nT),
        );
        krumel += gefunden.length;
        for (const ins of gefunden) orte.push(ins.mitte);
        inselnZuschlagen(gefunden, (t, d, k) => {
          if (verlauf.aendern(t, d, k)) merken(t, d);
        });
      }
    }
    if (randTeil) {
      // Je Teil: erst die Ränder auf der Oberfläche glätten (0.9.16, ohne Bezug zu Schichten), dann fast
      // waagerechte Ränder auf eine Schichtgrenze legen. Das alte schichtweise Begradigen machte Ränder
      // fein vernetzter Figuren unruhiger (Schnipsel von Schicht zu Schicht).
      const glattAnteil = optWahl.raender ? (optWahl.waagerecht ? 0.5 : 1) : 0;
      for (let i = 0; i < teile.length; i++) {
        const tb = teile[i];
        const start = kAnteil + ((1 - kAnteil) * i) / nT;
        const breite = (1 - kAnteil) / nT;
        if (optWahl.raender) {
          const g = await raenderGlaetten(
            tb,
            { breite: breiteVorschlag(tb) * GLAETT_FAKTOR[optWahl.staerke] },
            optTakt(start, breite * glattAnteil),
          );
          console.info('[Spoolpop] Ränder glätten Teil', JSON.stringify(g.info, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
          // Markiert werden nur Stellen, an denen sichtbar etwas passiert ist (je 3-mm-Würfel mindestens
          // MERKLICH mm² umgefärbt). Sonst stehen Kringel auf winzigen Änderungen, die man nicht sieht.
          const MERKLICH = 0.8;
          const zellen = new Map<string, { p: [number, number, number]; flaeche: number }>();
          for (const a of g.aenderungen) {
            if (verlauf.aendern(tb, a.d, a.k)) {
              merken(tb, a.d);
              const [i0, i1, i2] = tb.ecken(a.d);
              const p0 = tb.punkt(i0), p1 = tb.punkt(i1), p2 = tb.punkt(i2);
              const m: [number, number, number] = [(p0[0] + p1[0] + p2[0]) / 3, (p0[1] + p1[1] + p2[1]) / 3, (p0[2] + p1[2] + p2[2]) / 3];
              const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
              const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
              const fl = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
              const k = `${Math.floor(m[0] / 3)},${Math.floor(m[1] / 3)},${Math.floor(m[2] / 3)}`;
              const z = zellen.get(k);
              if (z) z.flaeche += fl;
              else zellen.set(k, { p: m, flaeche: fl });
            }
          }
          const gOrte = [...zellen.values()].filter((z) => z.flaeche >= MERKLICH).map((z) => z.p);
          const gebuendelt = orteBuendeln(gOrte, 6);
          stellen += gebuendelt.length;
          orte.push(...gebuendelt);
        }
        if (!optWahl.waagerecht) continue;
        const r = await teilOptimierenMehrkern(
          tb,
          { h0, h, staerke: optWahl.staerke, raender: false, waagerecht: true },
          optTakt(start + breite * glattAnteil, breite * (1 - glattAnteil)),
        );
        waagerecht += r.waagerecht;
        console.info('[Spoolpop] Optimieren Teil', JSON.stringify(r.info, (_, v) => (typeof v === 'number' ? Math.round(v) : v)));
        const gebuendelt = orteBuendeln(r.orte);
        stellen += gebuendelt.length;
        orte.push(...gebuendelt);
        for (const a of r.aenderungen) if (verlauf.aendern(tb, a.d, a.k)) merken(tb, a.d);
      }
    }
  } catch (e) {
    // Abgebrochen (oder Fehler): Alles wie vorher, kein Schritt in „Zurück“
    maler.betroffenZeigen(verlauf.abbrechen());
    throw e;
  }
  const geaendert = verlauf.beenden();
  if (geaendert) maler.betroffenZeigen(betroffen);
  if (!geaendert) {
    stellen = 0;
    waagerecht = 0;
    krumel = 0;
  }
  const nachher = wechselZahl();
  optimiert = { stand: verlauf.stand, vorher, nachher, stellen, waagerecht, krumel, orte };
  ansicht.markieren(geaendert ? markenAuswaehlen(orte) : null);
  console.info(`[Spoolpop] Optimieren: ${stellen} Stellen, ${waagerecht} Ränder, ${krumel} Krümel in ${Math.round(performance.now() - t0)} ms, Wechsel ${vorher.wechsel} → ${nachher.wechsel}`);
}

$('optimieren-feld').addEventListener('click', (e) => {
  const z = e.target as HTMLElement;
  const st = z.closest<HTMLElement>('[data-opt-staerke]');
  if (st) {
    optWahl.staerke = st.dataset.optStaerke as Staerke;
    optimierenZeigen();
    return;
  }
  if (z.closest('#opt-abbrechen')) {
    optAbbruch = true;
    (z.closest('#opt-abbrechen') as HTMLButtonElement).disabled = true;
    return;
  }
  if (z.closest('#opt-los')) optimierenLos();
  else if (z.closest('#opt-uebernehmen')) {
    optimierenSchliessen();
    gutMelden('Optimiert. „Zurück“ holt die alte Bemalung wieder.');
    optimierenZeigen();
  } else if (z.closest('#opt-verwerfen')) {
    const o = optimiert;
    optimierenSchliessen();
    if (o && o.stand === verlauf.stand) void rueckgaengig().then(() => malOptionenZeigen());
    else optimierenZeigen();
  }
});
$('optimieren-feld').addEventListener('change', (e) => {
  const k = (e.target as HTMLElement).closest<HTMLInputElement>('[data-opt-wahl]');
  if (!k) return;
  optWahl[k.dataset.optWahl as 'raender' | 'waagerecht' | 'krumel'] = k.checked;
  optimierenZeigen();
});

document.querySelectorAll<HTMLButtonElement>('[data-duese]').forEach((k) =>
  k.addEventListener('click', () => {
    duese = Number(k.dataset.duese) || 0;
    try {
      localStorage.setItem('fw-duese', String(duese));
    } catch {
      /* nur für diese Sitzung */
    }
    optimierenVergessen();
    malOptionenZeigen();
  }),
);

// ------------------------------------------------------------ Messen

/** Gesetzte Messpunkte (Modell-Koordinaten, wie gezeigt) */
let messPunkte: THREE.Vector3[] = [];
let messArten: string[] = [];
const messMm = (n: number) => `${n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: n < 10 ? 2 : 1 })} mm`;
const MESS_ART: Record<string, string> = { ecke: 'Ecke', kante: 'Kante', umriss: 'Rand', flaeche: 'Fläche' };

function messPunktSetzen(p: THREE.Vector3 | null, art: string) {
  if (!p) {
    meldung('Für einen Messpunkt aufs Modell klicken.');
    return;
  }
  if (messPunkte.length >= 2) {
    messPunkte = [];
    messArten = [];
  }
  messPunkte.push(p);
  messArten.push(art);
  messenZeigen();
}

function messungLeeren() {
  if (!messPunkte.length) return;
  messPunkte = [];
  messArten = [];
  messenZeigen();
}

function messenZeigen() {
  const an = aktivesWerkzeug() === 'messen' && !!modell;
  $('opt-messen').hidden = !an;
  const [a, b] = messPunkte;
  const abstand = a && b ? a.distanceTo(b) : 0;
  ansicht.messungSetzen(an ? messPunkte : [], a && b ? messMm(abstand) : '');
  const ziel = $('mess-werte');
  $<HTMLButtonElement>('mess-neu').disabled = !messPunkte.length;
  if (!a) {
    ziel.innerHTML = '<span>Noch kein Punkt gesetzt.</span><b></b>';
    return;
  }
  if (!b) {
    ziel.innerHTML = `<span>Erster Punkt</span><b>${escape(MESS_ART[messArten[0]] ?? '')}</b><span>Jetzt den zweiten Punkt anklicken.</span><b></b>`;
    return;
  }
  const d = b.clone().sub(a);
  ziel.innerHTML =
    `<span>Abstand</span><b class="gross">${messMm(abstand)}</b>` +
    `<span>X (links/rechts)</span><b>${messMm(Math.abs(d.x))}</b>` +
    `<span>Y (vorn/hinten)</span><b>${messMm(Math.abs(d.y))}</b>` +
    `<span>Z (Höhe)</span><b>${messMm(Math.abs(d.z))}</b>` +
    `<span>Von – bis</span><b>${escape(MESS_ART[messArten[0]] ?? '')} – ${escape(MESS_ART[messArten[1]] ?? '')}</b>`;
}

function werkzeugWaehlen(wahl: WerkzeugWahl) {
  const w: Werkzeug =
    wahl === 'objekt' || wahl === 'messen' || wahl === 'schichtblick' || wahl === 'optimieren' || wahl === 'randglatt' || wahl === 'schichtreparatur'
      ? 'ansicht'
      : wahl === 'schichtschnitt'
        ? 'schneiden'
        : wahl === 'farbwechsel'
          ? 'ring'
          : wahl;
  if (wahl !== 'ansicht' && !modell) return;
  // Ein anderes Werkzeug (Taste oder Knopf) verlässt „Reparieren“; Ansicht (Esc) bleibt dort, wie im Einfach-Modus
  if (werkstattReparieren && !wahlStellt && wahl !== 'ansicht') reparierenVerlassen();
  if (w !== 'schneiden') entwurfVerwerfen();
  maler.ringPunkteVergessen();
  if (w !== maler.e.werkzeug) ansicht.spurVergessen();
  if (w !== 'ansicht') {
    scanSchliessen();
    putzenSchliessen();
  }
  if (wahl !== 'objekt') maler.flachLegen = false;
  // Ein anderes Werkzeug beendet „Stück löschen“ (sonst löscht später ein Klick im Werkzeug Objekt unerwartet)
  if (papierkorb && wahl !== 'objekt' && wahl !== 'ansicht') {
    papierkorb = false;
    papierkorbZahl = 0;
    papierkorbZurueck = null;
  }
  maler.drehpunktWaehlen = false;
  maler.bereich.neuAusrichten = false;
  maler.objekteZiehen = wahl === 'objekt';
  maler.messen = wahl === 'messen';
  if (wahl !== 'messen') messungLeeren();
  maler.schichtZeigen = wahl === 'schichtblick';
  maler.schichtWaehlen = wahl === 'schichtreparatur';
  // Reparieren verlassen: Die Arbeit bleibt gemerkt, solange sich das Modell nicht ändert
  if (schichtRepAn && wahl !== 'schichtreparatur') {
    schichtRepStand = verlauf.stand;
    stapel.zugAbbrechen();
  }
  if (!schichtRepAn && wahl === 'schichtreparatur' && stapel.aktiv && schichtRepStand !== verlauf.stand) {
    if (stapel.geaendert) meldung('Das Modell hat sich inzwischen geändert. Die nicht übernommenen Schichten sind verworfen.');
    stapel.schliessen();
  }
  schichtRepAn = wahl === 'schichtreparatur';
  maler.e.abHier = wahl === 'farbwechsel';
  schichtSchnitt = wahl === 'schichtschnitt';
  schichtMausZ = null;
  schnittMausZ = null;
  if (schichtSchnitt) maler.e.schnittweise = 'gerade';
  const neueArt: OptArt = wahl === 'randglatt' ? 'raender' : 'sparen';
  if ((wahl !== 'optimieren' && wahl !== 'randglatt') || (optimierenAn && neueArt !== optArt)) optimierenSchliessen();
  if ((wahl === 'optimieren' || wahl === 'randglatt') && (!optimierenAn || neueArt !== optArt)) optArtSetzen(neueArt);
  optimierenAn = wahl === 'optimieren' || wahl === 'randglatt';
  // Einfach-Modus: umgekehrter Pinsel und Anmalen gelten nur für ihre Wahl
  maler.e.umkehren = false;
  maler.form.markieren = false;
  // Schichten reparieren: erst die Stelle anmalen (Pinsel „Anmalen“), dann die Schichten ziehen (Ansicht)
  if (wahl === 'schichtreparatur') {
    maler.werkzeugWaehlen(stapel.aktiv ? 'ansicht' : 'formen');
    maler.form.markieren = !stapel.aktiv;
    maler.e.umkehren = !stapel.aktiv && srWegnehmen;
  } else maler.werkzeugWaehlen(w);
  bereichAufraeumen();
  malOptionenZeigen();
}

/**
 * Darf gerade eine Markierung (Bereich) stehen? Nur in „Auswählen und Trennen“, beim Anmalen
 * einer kaputten Stelle, während einer Vorschau und nach „Darin malen“ bei Pinsel, Füllen, Formen.
 */
function bereichErlaubt(): boolean {
  const b = maler.bereich;
  if (b.fuelltGerade || b.hebtGerade) return true;
  if (schichtRepAn) return true;
  if (einfachWahl === 'anmalen' && (modus === 'einfach' || werkstattReparieren)) return true;
  if (modus !== 'werkstatt' || werkstattReparieren) return false;
  const w = maler.e.werkzeug;
  if (w === 'bereich' || w === 'teilen' || w === 'schneiden') return true;
  // Ansehen (auch die reine Ansicht) ist ein anderes Werkzeug: Die Markierung geht weg, wie bei jedem Wechsel
  return b.mitnehmen && (w === 'pinsel' || w === 'ring' || w === 'fuellen' || w === 'formen' || w === 'pipette');
}

/** Markierung wegräumen, wenn sie hier nicht hingehört (ohne Rückgängig-Schritt, „Zurück“ bleibt sauber) */
function bereichAufraeumen() {
  const b = maler.bereich;
  if (!b.da) {
    b.mitnehmen = false;
    return;
  }
  if (!bereichErlaubt()) b.stillAufheben();
}

function filamentWaehlen(f: number) {
  if (!modell || f < 1 || f > modell.kopf.filamente.length) return;
  maler.e.filament = f;
  if (schichtenOffen() && aktivesWerkzeug() === 'schichtblick' && !vorfuehrung.laeuft) {
    // In „Schichten“ färbt eine neue Farbe ganze Schichten
    if (modus === 'einfach') wahlWaehlen('schichtfarbe');
    else werkzeugWaehlen('ring');
    return;
  }
  if (maler.e.werkzeug === 'ansicht' || maler.e.werkzeug === 'pipette') maler.werkzeugWaehlen('pinsel');
  malOptionenZeigen();
}

/** Modell-Check nach jedem Schritt (wird weiter unten gesetzt, vorher gibt es noch nichts zu prüfen) */
let checkBereit: (() => void) | null = null;

function knoepfeZeigen() {
  $<HTMLButtonElement>('zurueck').disabled = !verlauf.kannZurueck;
  $<HTMLButtonElement>('vor').disabled = !verlauf.kannVor;
  $<HTMLButtonElement>('zurueck-oben').disabled = !verlauf.kannZurueck;
  $<HTMLButtonElement>('vor-oben').disabled = !verlauf.kannVor;
  document.querySelectorAll<HTMLButtonElement>('[data-werkzeug]').forEach((b) => {
    if (b.dataset.werkzeug !== 'ansicht') b.disabled = !modell;
  });
  document.querySelectorAll<HTMLButtonElement>('[data-gruppe]').forEach((b) => {
    if (b.dataset.gruppe !== 'oeffnen') b.disabled = !modell;
  });
  // Öffnen-Aktionen gehen immer, die anderen erst mit Modell
  document.querySelectorAll<HTMLButtonElement>('[data-aktion]').forEach((b) => {
    if (!(GRUPPEN.oeffnen.aktionen ?? []).includes(b.dataset.aktion!)) b.disabled = !modell;
  });
  $<HTMLButtonElement>('inseln-suchen').disabled = !modell;
  einfachZeigen();
  checkBereit?.();
}

// ------------------------------------------------------------ Mini-Inseln

/** Ergebnis der letzten Suche (null = nicht gesucht oder seitdem gemalt) */
let inseln: Insel[] | null = null;

function inselnVergessen() {
  if (!inseln) return;
  inseln = null;
  ansicht.markieren(null);
  inselnZeigen();
}

function inselnPruefen() {
  if (!modell) return;
  const t0 = performance.now();
  const [h0, h] = schichten();
  const grenzen = grenzenFuer(Math.min(h0, h));
  const gefunden: Insel[] = [];
  for (const tb of new Set(ansicht.eintraege.map((e) => e.tb))) gefunden.push(...inselnSuchen(maler.fuellerFuer(tb), grenzen));
  gefunden.sort((a, b) => a.flaeche - b.flaeche);
  inseln = gefunden;
  ansicht.markieren(gefunden.map((i) => i.mitte));
  inselnZeigen();
  console.info(`[Spoolpop] ${gefunden.length} Mini-Inseln in ${Math.round(performance.now() - t0)} ms gesucht`);
}

const MAX_ZEILEN = 12;

function inselnZeigen() {
  const ziel = $('inseln');
  if (!inseln) {
    ziel.innerHTML = '';
    return;
  }
  if (inseln.length === 0) {
    ziel.innerHTML = '<div class="hinweis gut">Keine Mini-Inseln auf dieser Platte. 👍</div>';
    return;
  }
  const farbe = (f: number) => modell?.kopf.filamente[f - 1]?.farbe ?? '#c8c8c8';
  const zeilen = inseln.slice(0, MAX_ZEILEN).map((ins, nr) => {
    const was = ins.flaeche < grenzenFuer(0).flaeche ? `${flaecheText(ins.flaeche)}` : `${breiteText(ins.breite)} breit`;
    return `<button class="insel" data-insel="${nr}" title="Hinsehen">
        <span class="punkt" style="background:${farbe(ins.bereich.f)}"></span>${was}
        <small>→</small><span class="punkt" style="background:${farbe(ins.nachbar)}"></span></button>`;
  });
  const mehr = inseln.length > MAX_ZEILEN ? `<small class="mehr">… und ${inseln.length - MAX_ZEILEN} weitere</small>` : '';
  ziel.innerHTML = `<div class="hinweis warnung">
      <b>${inseln.length === 1 ? '1 Mini-Insel' : `${zahl(inseln.length)} Mini-Inseln`}</b> (rot markiert): zu klein oder zu dünn,
      der Drucker lässt sie weg oder macht Fäden. Klick auf eine Zeile fährt hin.
      <div class="inselliste">${zeilen.join('')}${mehr}</div>
      <button class="knopf breit" id="inseln-zuschlagen" title="Jede Insel bekommt die Farbe, an die sie am längsten grenzt">Der Nachbarfarbe zuschlagen</button>
    </div>`;
}

const flaecheText = (a: number) => `${a.toLocaleString('de-DE', { maximumFractionDigits: a < 0.1 ? 3 : 2 })} mm²`;
const breiteText = (b: number) => `${b.toLocaleString('de-DE', { maximumFractionDigits: 2 })} mm`;

function inselnBeheben() {
  if (!inseln?.length) return;
  const zahlVorher = inseln.length;
  const betroffen = new Map<TeilBemalung, Set<number>>();
  verlauf.beginnen();
  inselnZuschlagen(inseln, (tb, d, k) => {
    if (!verlauf.aendern(tb, d, k)) return;
    let s = betroffen.get(tb);
    if (!s) betroffen.set(tb, (s = new Set()));
    s.add(d);
  });
  verlauf.beenden();
  maler.betroffenZeigen(betroffen);
  inselnPruefen();
  const rest = inseln?.length ?? 0;
  if (rest > 0) {
    const ziel = $('inseln').querySelector('.hinweis');
    ziel?.insertAdjacentHTML('afterbegin', `<p>${zahlVorher} zugeschlagen, dabei sind ${rest} neue entstanden.</p>`);
  } else {
    $('inseln').innerHTML = `<div class="hinweis gut">${zahlVorher === 1 ? 'Die Mini-Insel ist' : `Alle ${zahlVorher} Mini-Inseln sind`} jetzt in der Nachbarfarbe („Zurück“ holt sie wieder).</div>`;
  }
}

$('inseln-suchen').addEventListener('click', inselnPruefen);
$('inseln').addEventListener('click', (e) => {
  const ziel = e.target as HTMLElement;
  if (ziel.closest('#inseln-zuschlagen')) {
    inselnBeheben();
    return;
  }
  const zeile = ziel.closest<HTMLElement>('[data-insel]');
  const ins = zeile && inseln?.[Number(zeile.dataset.insel)];
  if (ins) ansicht.hinsehen(ins.mitte, Math.max(12, Math.sqrt(ins.flaeche) * 20));
});

// ------------------------------------------------------------ Teilen

/** Tiefe, mit der flach aufgemalte Flächen eingelassen werden (mm) */
let einlageTiefe = 1;
/** Löcher und Stifte zum Zusammenstecken */
let mitStiften = true;
/** Stecken (Stift und Loch) oder Kleben (glatte Fläche) */
function stifteSetzen(an: boolean) {
  mitStiften = an;
  malOptionenZeigen();
}

/** So weit (in %) gehen die Stücke nach dem Trennen auseinander, damit man die Schnittstelle sieht */
const AUSEINANDER_NACH_TRENNEN = 30;
/** Zieht die Stücke nach dem Trennen sanft auseinander (nur Ansicht, Regler „Auseinander“ stellt es zurück) */
function auseinanderZeigen() {
  const regler = $<HTMLInputElement>('auseinander');
  const start = Number(regler.value);
  const ziel = AUSEINANDER_NACH_TRENNEN;
  if (start >= ziel || !ansicht.mehrteilig) return;
  const t0 = performance.now();
  const schritt = (t: number) => {
    const k = Math.min(1, (t - t0) / 450);
    regler.value = String(Math.round(start + (ziel - start) * (1 - (1 - k) ** 3)));
    regler.dispatchEvent(new Event('input'));
    if (k < 1) requestAnimationFrame(schritt);
  };
  requestAnimationFrame(schritt);
}
/** Spiel zwischen Stift und Loch je Seite (mm), wird gemerkt. Probedruck H2C: 0,15 war zu locker. */
let stiftSpiel = (() => {
  try {
    const w = Number(localStorage.getItem('fw-stift-spiel'));
    return localStorage.getItem('fw-stift-spiel') !== null && w >= 0 && w <= 0.3 ? w : 0.05;
  } catch {
    return 0.05;
  }
})();
const spielText = (n: number) => `${n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} mm`;
/** Ergebnis des letzten Teilens oder Auslegens (für die Anzeige links) */
let teilenErgebnis:
  | { art: 'teilen'; b: TeilenBericht }
  | { art: 'schneiden'; b: SchneidenBericht; schnitt: SchnittArt | 'frei' | 'ausstechen' | 'koerper' }
  | { art: 'auslegen'; b: AuslegenBericht }
  | null = null;

/** Führt eine Aktion im Rechenkern aus, die einen neuen Stand des Modells liefert */
async function modellAendern<B>(
  text: string,
  aktion: () => Promise<{ stand: number; bericht: B; daten: ModellDaten }>,
  fertig: (b: B) => void,
  kameraBehalten: boolean,
): Promise<boolean> {
  if (!modell || beschaeftigt) return false;
  if (!inTauri) {
    meldung('Teilen, Schneiden und Auslegen gehen nur im Programm, nicht im Browser-Testmodus.');
    return false;
  }
  beschaeftigt = true;
  meldung(null);
  laden(true, text);
  try {
    // Gemalte und geformte Änderungen zuerst an den Rechenkern geben
    await aenderungenUebergeben();
    const vorher: Stand = { id: standId, daten: modell, bemalung };
    const r = await aktion();
    const nachher: Stand = { id: r.stand, daten: r.daten, bemalung: r.daten.teile.map((td, i) => new TeilBemalung(i, td)) };
    standSetzen(nachher, kameraBehalten);
    verlauf.modellGeaendert(vorher, nachher);
    fertig(r.bericht);
    knoepfeZeigen();
    await titelZeigen();
    return true;
  } catch (e) {
    meldung(String(e instanceof Error ? e.message : e));
    letzterFehler = String(e instanceof Error ? e.message : e);
    return false;
  } finally {
    laden(false);
    beschaeftigt = false;
  }
}

/** Letzte Fehlermeldung aus modellAendern (für die KI, die sie Claude zurückgibt) */
let letzterFehler = '';

function teilenBei(t: Treffer, punkt: number[]) {
  return modellAendern(
    'Teile …',
    () => teilen({ teil: t.e.tb.nr, dreieck: t.d, punkt, einlage_tiefe: einlageTiefe, stifte: mitStiften, spiel: stiftSpiel }),
    (b) => {
      teilenErgebnis = { art: 'teilen', b };
      teilenErgebnisZeigen();
      auseinanderZeigen();
    },
    true,
  );
}

function schneidenAn(ebenen: Schnittebene[], art: SchnittArt) {
  return modellAendern(
    'Schneide …',
    () => schneiden(ebenen.map((e) => ({ ...e, stifte: mitStiften, spiel: stiftSpiel }))),
    (b) => {
      teilenErgebnis = { art: 'schneiden', b, schnitt: art === 'engstelle' ? art : Math.abs(ebenen[0]?.normale[2] ?? 1) > 0.7 ? 'waagerecht' : 'linie' };
      teilenErgebnisZeigen();
      auseinanderZeigen();
    },
    true,
  );
}

// ------------------------------------------------------------ Freier Schnitt

/** Feld für „Frei (Punkte)“ und „Mit Körper“: Stand, Knöpfe */
function freiOptionenZeigen() {
  const f = maler.frei;
  const an = maler.freiAn;
  $('frei-schnitt').hidden = !an || f.leer;
  if (maler.e.werkzeug === 'schneiden') $('werkzeug-satz').textContent = werkzeugSatz();
  $('frei-schneiden').classList.toggle('leuchtet', an && f.bereit);
  if (!an || f.leer) return;
  const { teile } = f.auftraege();
  const namen = [...new Set(teile.map((e) => modell?.kopf.teile[e.tb.nr]?.name ?? ''))].filter(Boolean);
  const wen = teile.length ? `Trifft ${namen.slice(0, 3).map((n) => `„${escape(n)}“`).join(', ')}${namen.length > 3 ? ` und ${namen.length - 3} weitere` : ''}.` : 'Trifft noch kein Teil.';
  if (f.form) {
    const name = modell?.kopf.teile[f.form.tb.nr]?.name ?? 'Körper';
    $('frei-titel').innerHTML = `<b>Form: „${escape(name)}“</b>`;
    $('frei-hilfe').innerHTML = `${wen} Was im Körper liegt, wird vom Rest getrennt. Der Körper selbst fällt danach weg.`;
  } else {
    const n = f.punkte.length;
    $('frei-titel').innerHTML = `<b>${f.geschlossen ? 'Ausstechform' : 'Schnittlinie'}</b>, ${n === 1 ? '1 Punkt' : `${n} Punkte`}`;
    $('frei-hilfe').innerHTML =
      n < 2
        ? 'Noch mindestens einen Punkt setzen.'
        : `${wen}<br><b>Punkt ziehen</b>: verschieben<br><b>Raute ziehen</b>: Linie wird rund<br><b>Klick auf die Linie</b>: Punkt dazu<br><b>Rechtsklick</b>: Punkt oder Rundung weg<br>Drehen ändert die Schnittrichtung nicht.`;
  }
  $<HTMLButtonElement>('frei-schneiden').disabled = !f.bereit || !teile.length;
  $('frei-zurueck').hidden = !!f.form;
  $('frei-zurueck').textContent = f.geschlossen ? 'Form wieder öffnen' : 'Letzten Punkt weg';
}

/** Freien Schnitt ausführen */
function freiSchneidenJetzt() {
  const f = maler.frei;
  if (!f.bereit) return;
  const { auftraege, entfernen } = f.auftraege();
  if (!auftraege.length) {
    meldung(f.form ? 'Der Körper berührt kein anderes Teil.' : 'Die Schnittlinie geht an allen Teilen vorbei.');
    return;
  }
  const schnitt = f.form ? 'koerper' : f.geschlossen ? 'ausstechen' : 'frei';
  return modellAendern(
    'Schneide …',
    () => freiSchneiden(auftraege, entfernen),
    (b) => {
      maler.frei.verwerfen();
      teilenErgebnis = { art: 'schneiden', b, schnitt };
      teilenErgebnisZeigen();
      auseinanderZeigen();
      if (schnitt === 'koerper') gutMelden('Geschnitten. Der Körper war nur die Form und ist jetzt weg. „Zurück“ holt alles wieder.');
    },
    true,
  );
}

$('frei-schneiden').addEventListener('click', () => void freiSchneidenJetzt());
$('frei-zurueck').addEventListener('click', () => maler.frei.zurueck());
$('frei-verwerfen').addEventListener('click', () => maler.frei.verwerfen());

/** Grüne Meldung mit Schließen-Knopf */
/** Knopf in der grünen Meldung (z. B. „Verschmelzen“ gleich nach dem Hinzufügen) */
let meldungAktion: (() => void) | null = null;

function gutMelden(text: string, aktion?: { titel: string; los: () => void }) {
  const m = $('meldung');
  window.clearTimeout(meldungZeit);
  meldungAktion = aktion?.los ?? null;
  const knopf = aktion ? `<button class="link" data-aktion>${escape(aktion.titel)}</button>` : '';
  m.innerHTML = `<div class="zeile"><span>${escape(text)}</span>${knopf}<button class="zu" title="Schließen">×</button></div>`;
  protokoll.zeile('Meldung', text);
  m.classList.add('ok');
  m.hidden = false;
  meldungZeit = window.setTimeout(() => meldung(null), aktion ? 20000 : 10000);
}

/** Entf: das Teil unter der Maus löschen („Zurück“ holt es wieder) */
function teilLoeschenUnterMaus() {
  if (!modell || beschaeftigt || maler.form.aktiv) return;
  const t = maler.trefferUnterMaus();
  if (!t) {
    meldung('Zum Löschen „Stück löschen“ drücken (Formen → Größe, Lage) und das Stück anklicken.');
    return;
  }
  entwurfVerwerfen();
  return modellAendern(
    'Lösche …',
    () => teilLoeschen(t.e.tb.nr),
    (b) => {
      teilenErgebnis = null;
      teilenErgebnisZeigen();
      gutMelden(
        b.objekt_weg ? `„${b.name}“ gelöscht. „Zurück“ holt es wieder.` : `Ein Stück von „${b.name}“ gelöscht, der Rest bleibt. „Zurück“ holt es wieder.`,
      );
    },
    true,
  );
}

// ------------------------------------------------------------ Scan aufräumen

interface Putzen {
  befund: ScanBefund | null;
  kruemel: boolean;
  loecher: boolean;
  boden: boolean;
  /** Zacken glätten (im Programm gesucht, nicht im Rechenkern) */
  zacken: boolean;
  zackenPunkte: Map<TeilBemalung, number[]>;
  zackenZahl: number;
  /** mm über dem tiefsten Punkt */
  hoehe: number;
}
/** Das Fenster „Scan aufräumen“ (null = zu) */
let putzen: Putzen | null = null;

function istScan() {
  return modell?.kopf.quelle === 'scan';
}

/** Zacken auf allen Teilen der Platte suchen */
function zackenSuchen(): Map<TeilBemalung, number[]> {
  const aus = new Map<TeilBemalung, number[]>();
  for (const tb of new Set(ansicht.eintraege.map((e) => e.tb))) {
    const punkte = maler.form.formungFuer(tb).zackenFinden();
    if (punkte.length) aus.set(tb, punkte);
  }
  return aus;
}

/** Zacken glätten (je Teil ein Schritt für Rückgängig); Zahl der geglätteten Punkte */
function zackenGlaetten(liste: Map<TeilBemalung, number[]>): number {
  let n = 0;
  for (const [tb, punkte] of liste) {
    const f = maler.form.formungFuer(tb);
    const e = ansicht.eintragFuer(tb);
    if (!e) continue;
    if (e.form !== f || e.formPuffer !== f.puffer) ansicht.formVerbinden(e, f);
    f.zugBeginnen();
    const a = f.zackenGlaetten(punkte);
    const r = f.zugBeenden();
    ansicht.formAktualisieren(e, f, a);
    ansicht.suchbaumFertig(e);
    if (!r) continue;
    verlauf.formGeaendert(tb, r.vorher, r.nachher);
    tb.formStand++;
    maler.form.dienste.geformt(tb);
    n += punkte.length;
  }
  return n;
}

/** Öffnet das Fenster und lässt den Scan untersuchen. `automatisch` (gleich nach dem Öffnen):
 *  Ist nichts aufzuräumen, geht es direkt weiter zu den Farben. `alle`: auch für Modelle, die
 *  kein Scan sind (Einfach-Modus „Ausbessern“). */
async function putzenOeffnen(automatisch = false, alle = false) {
  if (!modell || (!alle && !istScan()) || putzen || beschaeftigt) return;
  scanSchliessen();
  werkzeugWaehlen('ansicht');
  const p: Putzen = { befund: null, kruemel: true, loecher: true, boden: false, hoehe: 1, zacken: true, zackenPunkte: new Map(), zackenZahl: 0 };
  putzen = p;
  $('putzen').hidden = false;
  $('putzen-oeffnen').hidden = true;
  $('scan-oeffnen').hidden = true;
  putzenZeigen();
  try {
    // Geformtes und Gemaltes erst an den Rechenkern, er untersucht seinen Stand
    await aenderungenUebergeben();
    const b = await scanBefund();
    if (putzen !== p) return;
    p.befund = b;
    p.zackenPunkte = zackenSuchen();
    p.zackenZahl = [...p.zackenPunkte.values()].reduce((s, l) => s + l.length, 0);
    p.zacken = p.zackenZahl > 0;
    p.boden = istScan() && b.boden_offen;
    p.hoehe = Math.round(b.boden_vorschlag * 10) / 10;
    p.kruemel = b.kruemel > 0;
    p.loecher = b.loecher.length > 0;
    if (automatisch && b.kruemel === 0 && b.loecher.length === 0 && !b.boden_offen && p.zackenZahl === 0) {
      putzenSchliessen(true);
      return;
    }
    putzenZeigen();
  } catch (e) {
    meldung(String(e instanceof Error ? e.message : e));
    putzenSchliessen();
  }
}

/** Schließt das Fenster; `weiter` öffnet danach die Scanfarben. false, wenn es nicht offen war. */
function putzenSchliessen(weiter = false): boolean {
  if (!putzen) return false;
  putzen = null;
  $('putzen').hidden = true;
  einfachZeigen();
  ansicht.farbenZeigen(null);
  ansicht.entwurfZeigen(null);
  $('putzen-oeffnen').hidden = !istScan();
  $('scan-oeffnen').hidden = !hatScanfarben();
  if (weiter && hatScanfarben()) scanOeffnen();
  return true;
}

function putzenZeigen() {
  const p = putzen;
  if (!p || !modell) return;
  einfachZeigen();
  const b = p.befund;
  const kr = $<HTMLInputElement>('putzen-kruemel');
  const lo = $<HTMLInputElement>('putzen-loecher');
  const za = $<HTMLInputElement>('putzen-zacken');
  const bo = $<HTMLInputElement>('putzen-boden');
  const hoehe = $<HTMLInputElement>('putzen-hoehe');
  const scan = istScan();
  $('putzen-titel').textContent = scan ? 'Scan aufräumen' : 'Ausbessern';
  $('putzen-boden-zeile').hidden = !scan;
  $<HTMLButtonElement>('putzen-los').textContent = scan ? 'Aufräumen' : 'Ausbessern';
  $<HTMLButtonElement>('putzen-los').classList.toggle('p', !scan);
  const auto = $<HTMLButtonElement>('putzen-auto');
  auto.hidden = !scan;
  auto.disabled = !b;
  auto.textContent = 'Alles automatisch';
  auto.title = hatScanfarben()
    ? `Aufräumen wie angehakt, dann gleich in ${drucker.farben === 1 ? 'eine Farbe' : `bis zu ${drucker.farben} passende Bambu-Farben`} färben. Danach nur noch „In Bambu Studio öffnen“.`
    : 'Aufräumen wie angehakt. Danach nur noch „In Bambu Studio öffnen“.';
  $<HTMLButtonElement>('putzen-spaeter').textContent = scan ? 'Überspringen' : 'Schließen';
  if (!b) {
    $('putzen-text').textContent = scan ? 'Ich sehe mir den Scan an …' : 'Ich sehe mir das Modell an …';
    for (const x of [kr, lo, za, bo, hoehe]) x.disabled = true;
    $<HTMLButtonElement>('putzen-los').disabled = true;
    return;
  }
  const teile: string[] = [];
  if (b.kruemel) teile.push(`${b.kruemel} ${b.kruemel === 1 ? 'loser' : 'lose'} Krümel`);
  const loecher = b.loecher.filter((l) => !l.unten).length;
  if (loecher) teile.push(`${loecher} ${loecher === 1 ? 'Loch' : 'Löcher'}`);
  if (p.zackenZahl) teile.push(`${p.zackenZahl} ${p.zackenZahl === 1 ? 'Zacken' : 'Zacken'}`);
  if (scan && b.tisch) teile.push(`er steht auf einem Stück Tisch${b.neigung >= 0.1 ? ` (${b.neigung.toFixed(1).replace('.', ',')}° schräg)` : ''}`);
  else if (scan && b.boden_offen) teile.push('unten offen');
  $('putzen-text').textContent = !scan
    ? teile.length
      ? `Gefunden: ${teile.join(', ')}. Rot markiert ist, was sich ändert.`
      : 'Alles sauber: keine losen Krümel, keine Löcher und keine Zacken.'
    : teile.length
      ? `Im Scan: ${teile.join(', ')}. Rot markiert ist, was sich ändert. Danach geht es weiter mit den Farben.`
      : 'Der Scan ist sauber: keine Krümel und keine Löcher. Den Boden kannst du trotzdem plan schneiden.';
  if (b.wirr) $('putzen-text').textContent += ` ${b.wirr} ${b.wirr === 1 ? 'Rand ist' : 'Ränder sind'} verzweigt und bleiben offen.`;
  kr.disabled = b.kruemel === 0;
  kr.checked = p.kruemel && !kr.disabled;
  $('putzen-kruemel-text').textContent = b.kruemel ? (b.kruemel === 1 ? '1 losen Krümel entfernen' : `${b.kruemel} lose Krümel entfernen`) : 'Keine losen Krümel';
  const offenUnten = b.boden_offen && !b.tisch;
  lo.disabled = loecher === 0 && !offenUnten;
  lo.checked = p.loecher && !lo.disabled;
  $('putzen-loecher-text').textContent =
    loecher === 0 && !offenUnten
      ? 'Keine Löcher'
      : !loecher
        ? 'Den offenen Boden schließen'
        : `${loecher} ${loecher === 1 ? 'Loch' : 'Löcher'}${offenUnten ? ' und den offenen Boden' : ''} schließen`;
  za.disabled = p.zackenZahl === 0;
  za.checked = p.zacken && !za.disabled;
  $('putzen-zacken-text').textContent = p.zackenZahl ? `${p.zackenZahl} ${p.zackenZahl === 1 ? 'Zacken' : 'Zacken'} glätten` : 'Keine Zacken';
  bo.disabled = false;
  bo.checked = p.boden;
  $('putzen-boden-text').textContent = b.tisch ? 'Tisch abschneiden, Boden plan und gerade' : 'Boden plan abschneiden';
  const hoch = Math.max(0.5, b.zmax - b.zmin);
  hoehe.max = String(Math.max(2, Math.min(30, Math.round(hoch / 2))));
  hoehe.disabled = !p.boden;
  hoehe.value = String(p.hoehe);
  $('putzen-hoehe-zeile').hidden = !p.boden;
  $('putzen-hoehe-wert').textContent = `${p.hoehe.toFixed(1)} mm`;
  $<HTMLButtonElement>('putzen-los').disabled = !(kr.checked || lo.checked || za.checked || bo.checked);

  // Im Modell: Scanfarben, Krümel rot; Lochränder und Schnittebene
  const rot = new THREE.Color(SCHNITT_FARBE);
  const kruemel = p.kruemel ? b.kruemel_dreiecke.map((l) => new Set(l)) : [];
  // Ränder, die mit dem Boden wegfallen, nicht markieren, wenn der Boden geschnitten wird
  const zuMarkieren = b.loecher.filter((l) => !(p.boden && l.unten));
  if (p.loecher) {
    for (const l of zuMarkieren) {
      const menge = (kruemel[l.teil] ??= new Set());
      for (const d of l.dreiecke) menge.add(d);
    }
  }
  if (p.zacken) {
    for (const [tb, punkte] of p.zackenPunkte) {
      const menge = (kruemel[tb.nr] ??= new Set());
      for (const d of maler.form.formungFuer(tb).sterne(punkte)) menge.add(d);
    }
  }
  ansicht.farbenZeigen((tb, d, ziel) => {
    if (kruemel[tb.nr]?.has(d)) {
      ziel.copy(rot);
      return true;
    }
    const f = tb.teil.scanfarben;
    if (!f) return false;
    ziel.setRGB(f[d * 3] / 255, f[d * 3 + 1] / 255, f[d * 3 + 2] / 255, THREE.SRGBColorSpace);
    return true;
  });
  const eintraege = ansicht.eintraege;
  const versatz = (teil: number) => eintraege.find((e) => e.tb.nr === teil)?.pick.position ?? new THREE.Vector3();
  const box = new THREE.Box3(new THREE.Vector3(...b.lo), new THREE.Vector3(...b.hi)).translate(versatz(0));
  const linien = p.loecher ? zuMarkieren.map((l) => l.punkte.map(([x, y, z]) => new THREE.Vector3(x, y, z).add(versatz(l.teil)))) : [];
  if (!linien.length && !p.boden) {
    ansicht.entwurfZeigen(null);
    return;
  }
  const normale = new THREE.Vector3(...b.boden_normale);
  ansicht.entwurfZeigen({
    box,
    punkt: new THREE.Vector3(...b.boden_punkt).addScaledVector(normale, p.hoehe).add(versatz(0)),
    normale,
    ebene: p.boden,
    linien,
    fuellen: false,
    farbe: SCHNITT_FARBE,
  });
}

function putzenLos() {
  const p = putzen;
  if (!p?.befund || beschaeftigt) return;
  const auftrag = { kruemel: p.kruemel && p.befund.kruemel > 0, loecher: p.loecher && p.befund.loecher.length > 0, boden: p.boden ? p.hoehe : null };
  const zacken = p.zacken && p.zackenZahl > 0 ? zackenGlaetten(p.zackenPunkte) : 0;
  putzenSchliessen();
  if (!auftrag.kruemel && !auftrag.loecher && auftrag.boden === null) {
    if (zacken) gutMelden(`${zacken} ${zacken === 1 ? 'Zacken' : 'Zacken'} geglättet. „Zurück“ nimmt es zurück.`);
    return;
  }
  void modellAendern(
    'Räume den Scan auf …',
    () => scanAufraeumen(auftrag),
    (b) => {
      $('teilen-ergebnis').innerHTML = '';
      const was: string[] = [];
      if (b.kruemel) was.push(`${b.kruemel} Krümel entfernt`);
      if (b.loecher) was.push(`${b.loecher} ${b.loecher === 1 ? 'Loch' : 'Löcher'} geschlossen`);
      if (b.geheilt) was.push('das Netz gerichtet');
      if (b.boden) was.push(b.tisch ? 'Tisch abgeschnitten' : 'Boden plan geschnitten');
      if (zacken) was.push(`${zacken} Zacken geglättet`);
      if (b.gedreht >= 0.1) was.push(`um ${b.gedreht.toFixed(1).replace('.', ',')}° gerade gestellt`);
      const m = $('meldung');
      const text = `Aufgeräumt: ${was.join(', ')}. „Zurück“ macht es rückgängig.${b.hinweise.length ? ' ' + b.hinweise.join(' ') : ''}`;
      m.innerHTML = `<div class="zeile"><span>${escape(text)}</span><button class="zu" title="Schließen">×</button></div>`;
      m.classList.add('ok');
      m.hidden = false;
      if (hatScanfarben()) scanOeffnen();
    },
    true,
  );
}

/**
 * Scan in drei Klicks (Öffnen, „Alles automatisch“, „In Bambu Studio öffnen“): aufräumen wie
 * angehakt (die Vorschläge), dann in so viele Farben, wie der Drucker auf einmal kann, mit den
 * ähnlichsten Bambu-Filamenten färben.
 */
async function scanAutomatisch() {
  const p = putzen;
  if (!p?.befund || beschaeftigt || !modell) return;
  const auftrag = { kruemel: p.kruemel && p.befund.kruemel > 0, loecher: p.loecher && p.befund.loecher.length > 0, boden: p.boden ? p.hoehe : null };
  const zacken = p.zacken && p.zackenZahl > 0 ? zackenGlaetten(p.zackenPunkte) : 0;
  putzenSchliessen();
  const was: string[] = [];
  if (zacken) was.push(`${zacken} Zacken geglättet`);
  if (auftrag.kruemel || auftrag.loecher || auftrag.boden !== null) {
    let ok = false;
    await modellAendern(
      'Räume den Scan auf …',
      () => scanAufraeumen(auftrag),
      (b) => {
        ok = true;
        if (b.kruemel) was.push(`${b.kruemel} Krümel entfernt`);
        if (b.loecher) was.push(`${b.loecher} ${b.loecher === 1 ? 'Loch' : 'Löcher'} geschlossen`);
      if (b.geheilt) was.push('das Netz gerichtet');
        if (b.boden) was.push(b.tisch ? 'Tisch abgeschnitten' : 'Boden plan geschnitten');
        if (b.gedreht >= 0.1) was.push(`um ${b.gedreht.toFixed(1).replace('.', ',')}° gerade gestellt`);
      },
      true,
    );
    if (!ok) return;
  }
  if (hatScanfarben() && modell) {
    const anzahl = Math.max(1, Math.min(drucker.farben, 8));
    let v: ScanVorschau;
    try {
      laden(true, 'Suche passende Farben …');
      v = await scanfarbenVorschau(anzahl, FLECKEN[scanWahl.flecken], modell.teile.map((t) => t.kopf.dreiecke));
    } catch (e) {
      meldung(String(e instanceof Error ? e.message : e));
      return;
    } finally {
      laden(false);
    }
    const palette = aehnlichste(v.farben);
    if (v.farben.length && palette.length === v.farben.length) {
      let ok = false;
      const plaetze = scanPlaetze(palette.length);
      await modellAendern(
        'Verteile die Farben …',
        () =>
          scanfarbenAnwenden({
            anzahl,
            flecken: FLECKEN[scanWahl.flecken],
            slots: plaetze,
            angleichen: false,
            filamente: palette.map((z, i) => ({ platz: plaetze[i], farbe: z.farbe.farbe, name: z.art.name, typ: z.art.typ })),
          }),
        (b) => {
          ok = true;
          was.push(`in ${b.farben} ${b.farben === 1 ? 'Farbe' : 'Farben'} gefärbt (${palette.map((z) => z.farbe.name).join(', ')})`);
        },
        true,
      );
      if (!ok) return;
    }
  }
  const m = $('meldung');
  const text = `Fertig: ${was.length ? was.join(', ') : 'nichts zu tun'}. Jetzt oben rechts „In Bambu Studio öffnen“. Nacharbeiten geht mit Pinsel und Füllen, „Zurück“ nimmt Schritt für Schritt zurück.`;
  m.innerHTML = `<div class="zeile"><span>${escape(text)}</span><button class="zu" title="Schließen">×</button></div>`;
  m.classList.add('ok');
  m.hidden = false;
}

$<HTMLInputElement>('putzen-kruemel').addEventListener('change', (e) => {
  if (!putzen) return;
  putzen.kruemel = (e.target as HTMLInputElement).checked;
  putzenZeigen();
});
$<HTMLInputElement>('putzen-loecher').addEventListener('change', (e) => {
  if (!putzen) return;
  putzen.loecher = (e.target as HTMLInputElement).checked;
  putzenZeigen();
});
$<HTMLInputElement>('putzen-zacken').addEventListener('change', (e) => {
  if (!putzen) return;
  putzen.zacken = (e.target as HTMLInputElement).checked;
  putzenZeigen();
});
$<HTMLInputElement>('putzen-boden').addEventListener('change', (e) => {
  if (!putzen) return;
  putzen.boden = (e.target as HTMLInputElement).checked;
  putzenZeigen();
});
$<HTMLInputElement>('putzen-hoehe').addEventListener('input', (e) => {
  if (!putzen) return;
  putzen.hoehe = Number((e.target as HTMLInputElement).value);
  putzenZeigen();
});
$('putzen-los').addEventListener('click', putzenLos);
$('putzen-auto').addEventListener('click', () => void scanAutomatisch());
$('putzen-spaeter').addEventListener('click', () => putzenSchliessen(true));
$('putzen-oeffnen').addEventListener('click', () => void putzenOeffnen());

// ------------------------------------------------------------ Scanfarben

/** Flecken unter diesem Anteil der Oberfläche gehen an die Nachbarfarbe */
const FLECKEN = [0, 0.0001, 0.0004, 0.0015];
const FLECKEN_TEXT = ['aus', 'wenig', 'mittel', 'viel'];

/** Das Fenster „Scanfarben verteilen“ (null = zu) */
let scan: {
  anzahl: number;
  flecken: number;
  vorschau: ScanVorschau | null;
  slots: number[];
  /** Palette: ähnlichstes Bambu-Filament je Farbe */
  palette: Zuordnung[];
  original: boolean;
  laeuft: boolean;
  nochmal: boolean;
} | null = null;
/** Einstellungen bleiben für das nächste Öffnen */
let scanWahl = { anzahl: 5, flecken: 2 };

function hatScanfarben() {
  return !!modell?.teile.some((t) => t.scanfarben);
}

function scanOeffnen() {
  if (!modell || !hatScanfarben() || scan) return;
  werkzeugWaehlen('ansicht');
  scan = { ...scanWahl, vorschau: null, slots: [], palette: [], original: false, laeuft: false, nochmal: false };
  const toene = new Set<number>();
  for (const t of modell.teile) {
    const f = t.scanfarben;
    if (!f) continue;
    for (let i = 0; i < f.length; i += 3) toene.add((f[i] << 16) | (f[i + 1] << 8) | f[i + 2]);
  }
  $('scan-text').textContent = `Der Scan hat ${zahl(toene.size)} Farbtöne. In wie vielen Farben soll gedruckt werden?`;
  $<HTMLInputElement>('scan-anzahl').value = String(scan.anzahl);
  $<HTMLInputElement>('scan-flecken').value = String(scan.flecken);
  $('scan').hidden = false;
  $('scan-oeffnen').hidden = true;
  $('putzen-oeffnen').hidden = true;
  scanZeigen();
  void scanRechnen();
}

function scanSchliessen(): boolean {
  if (!scan) return false;
  scan = null;
  $('scan').hidden = true;
  $('scan-oeffnen').hidden = !hatScanfarben();
  $('putzen-oeffnen').hidden = !istScan();
  ansicht.farbenZeigen(null);
  return true;
}

/** Höchstens eine Rechnung gleichzeitig; was sich inzwischen geändert hat, kommt danach dran */
async function scanRechnen() {
  const s = scan;
  if (!s || !modell) return;
  if (s.laeuft) {
    s.nochmal = true;
    return;
  }
  s.laeuft = true;
  try {
    do {
      s.nochmal = false;
      const v = await scanfarbenVorschau(
        s.anzahl,
        FLECKEN[s.flecken],
        modell.teile.map((t) => t.kopf.dreiecke),
      );
      if (scan !== s) return;
      if (s.nochmal) continue;
      s.vorschau = v;
      s.slots = [...v.slots];
      s.palette = aehnlichste(v.farben);
      scanZeigen();
    } while (s.nochmal);
  } catch (e) {
    meldung(String(e instanceof Error ? e.message : e));
  } finally {
    s.laeuft = false;
  }
}

const scanPalette = () => $<HTMLInputElement>('scan-palette').checked;
const scanAngleichen = () => !scanPalette() && $<HTMLInputElement>('scan-angleichen').checked;

/** Farbe, in der eine zusammengefasste Farbe gedruckt würde */
function scanZielfarbe(s: NonNullable<typeof scan>, z: number): string {
  const v = s.vorschau!;
  if (scanPalette() && s.palette[z]) return s.palette[z].farbe.farbe;
  if (scanAngleichen()) return v.farben[z];
  return modell?.kopf.filamente[s.slots[z] - 1]?.farbe ?? v.farben[z];
}

function scanZeigen() {
  const s = scan;
  if (!s || !modell) return;
  $('scan-anzahl-wert').textContent = String(s.anzahl);
  $<HTMLInputElement>('scan-anzahl').value = String(s.anzahl);
  document.querySelectorAll<HTMLButtonElement>('[data-scan-anzahl]').forEach((b) => b.classList.toggle('an', Number(b.dataset.scanAnzahl) === s.anzahl));
  $('scan-angleichen-zeile').hidden = scanPalette();
  $('scan-flecken-wert').textContent = FLECKEN_TEXT[s.flecken];
  $('scan-original').classList.toggle('an', s.original);
  const v = s.vorschau;
  const filamente = modell.kopf.filamente;
  const plaetze = Math.max(8, filamente.length);
  if (!v) {
    $('scan-liste').innerHTML = '<div class="hinweis">Rechne …</div>';
  } else {
    $('scan-liste').innerHTML = v.farben
      .map((f, z) => {
        const optionen = Array.from({ length: plaetze }, (_, i) => {
          const fil = filamente[i];
          const name = fil ? filamentAnzeigename(fil).replace(/^Generic\s+/, '') : 'frei';
          return `<option value="${i + 1}" ${s.slots[z] === i + 1 ? 'selected' : ''}>${i + 1} · ${escape(name)}</option>`;
        }).join('');
        const prozent = Math.max(1, Math.round(v.anteile[z] * 100));
        const p = s.palette[z];
        if (scanPalette() && p) {
          return `<div class="scan-farbe">
          <i style="background:${f}" title="Farbe aus dem Scan ${f}"></i><span class="anteil">${prozent} %</span>
          <i style="background:${p.farbe.farbe}" title="So wird gedruckt"></i>
          <span class="scan-filament" title="Platz ${z + 1}: ${escape(p.art.kurz)} ${escape(p.farbe.name)}">${escape(p.farbe.name)}</span></div>`;
        }
        return `<div class="scan-farbe">
          <i style="background:${f}" title="Farbe aus dem Scan ${f}"></i><span class="anteil">${prozent} %</span>
          <i style="background:${scanZielfarbe(s, z)}" title="So wird gedruckt"></i>
          <select data-z="${z}" title="Filament für diese Farbe">${optionen}</select></div>`;
      })
      .join('');
  }
  $<HTMLButtonElement>('scan-uebernehmen').disabled = !v || v.farben.length === 0;
  // Anzeige im Modell
  if (s.original) {
    ansicht.farbenZeigen((tb, d, ziel) => {
      const f = tb.teil.scanfarben;
      if (!f) return false;
      ziel.setRGB(f[d * 3] / 255, f[d * 3 + 1] / 255, f[d * 3 + 2] / 255, THREE.SRGBColorSpace);
      return true;
    });
  } else if (v) {
    const farben = v.farben.map((_, z) => new THREE.Color(scanZielfarbe(s, z)));
    ansicht.farbenZeigen((tb, d, ziel) => {
      const z = v.zuordnung[tb.nr]?.[d];
      if (z === undefined || z === 255 || !farben[z]) return false;
      ziel.copy(farben[z]);
      return true;
    });
  }
}

function scanUebernehmen() {
  const s = scan;
  if (!s?.vorschau || beschaeftigt) return;
  const palette = scanPalette() && s.palette.length === s.vorschau.farben.length;
  const plaetze = scanPlaetze(s.palette.length);
  const auftrag = {
    anzahl: s.anzahl,
    flecken: FLECKEN[s.flecken],
    slots: palette ? plaetze : s.slots,
    angleichen: scanAngleichen(),
    filamente: palette ? s.palette.map((p, i) => ({ platz: plaetze[i], farbe: p.farbe.farbe, name: p.art.name, typ: p.art.typ })) : [],
  };
  scanSchliessen();
  void modellAendern(
    'Verteile die Farben …',
    () => scanfarbenAnwenden(auftrag),
    (b) => {
      $('teilen-ergebnis').innerHTML = '';
      const m = $('meldung');
      m.innerHTML = `<div class="zeile"><span>Der Scan ist jetzt in ${b.farben} ${b.farben === 1 ? 'Farbe' : 'Farben'} gefärbt. Mit Pinsel und Füllen kannst du nacharbeiten, „Zurück“ holt die Scanfarben wieder.</span><button class="zu" title="Schließen">×</button></div>`;
      m.classList.add('ok');
      m.hidden = false;
    },
    true,
  );
}

$<HTMLInputElement>('scan-anzahl').addEventListener('input', (e) => {
  if (!scan) return;
  scan.anzahl = scanWahl.anzahl = Number((e.target as HTMLInputElement).value);
  scanZeigen();
  void scanRechnen();
});
$<HTMLInputElement>('scan-flecken').addEventListener('input', (e) => {
  if (!scan) return;
  scan.flecken = scanWahl.flecken = Number((e.target as HTMLInputElement).value);
  scanZeigen();
  void scanRechnen();
});
$('scan-original').addEventListener('click', () => {
  if (!scan) return;
  scan.original = !scan.original;
  scanZeigen();
});
$('scan-angleichen').addEventListener('change', scanZeigen);
$('scan-palette').addEventListener('change', scanZeigen);
document.querySelectorAll<HTMLButtonElement>('[data-scan-anzahl]').forEach((b) =>
  b.addEventListener('click', () => {
    if (!scan) return;
    scan.anzahl = scanWahl.anzahl = Number(b.dataset.scanAnzahl);
    scanZeigen();
    void scanRechnen();
  }),
);
$('scan-liste').addEventListener('change', (e) => {
  const wahl = (e.target as HTMLElement).closest<HTMLSelectElement>('select[data-z]');
  if (!scan || !wahl) return;
  scan.slots[Number(wahl.dataset.z)] = Number(wahl.value);
  scanZeigen();
});
$('scan-uebernehmen').addEventListener('click', scanUebernehmen);
$('scan-spaeter').addEventListener('click', () => scanSchliessen());
$('scan-oeffnen').addEventListener('click', scanOeffnen);

// ------------------------------------------------------------ Schnitt-Entwurf

/** Der Schnitt, der gerade gezeigt wird und noch verschoben/gekippt werden kann */
let entwurf: Entwurf | null = null;

function entwurfStarten(v: Schnittvorschlag) {
  if (!modell) return;
  entwurf?.verwerfen();
  entwurf = new Entwurf(v, ansicht, (z) => maler.schnittHoehe(z), entwurfAnzeigen);
  const r = $<HTMLInputElement>('entwurf-schieben');
  r.min = String(-entwurf.spanne);
  r.max = String(entwurf.spanne);
  $('schnitt-entwurf').hidden = false;
  naechsterSchrittZeigen();
  $('schnitt-hoehe').textContent = '';
  entwurf.zeigen();
}

function entwurfVerwerfen() {
  if (!entwurf) return false;
  entwurf.verwerfen();
  entwurf = null;
  $('schnitt-entwurf').hidden = true;
  naechsterSchrittZeigen();
  schnittMausZ = null;
  $('schnitt-hoehe').textContent = '';
  schichtMarkeZeigen();
  maler.auffrischen();
  return true;
}

function entwurfAusfuehren() {
  if (!entwurf || beschaeftigt) return;
  if (entwurf.daneben) {
    meldung('An dieser Stelle trifft die Ebene nichts. Bitte zurückschieben.');
    return;
  }
  const ebenen = entwurf.ebenen();
  const art = entwurf.v.art;
  entwurfVerwerfen();
  void schneidenAn(ebenen, art);
}

const zahl2 = (n: number, stellen = 2) => n.toLocaleString('de-DE', { minimumFractionDigits: stellen, maximumFractionDigits: stellen });
const mitVorzeichen = (n: number, stellen = 2) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${zahl2(Math.abs(n), stellen)}`;

/** Anzeige links: was geschnitten wird und die Regler */
function entwurfAnzeigen() {
  const en = entwurf;
  if (!en) return;
  const v = en.v;
  const h = en.hoehe();
  let titel: string;
  if (v.art === 'engstelle') {
    titel = en.durchmesser !== null ? `<b>Engstelle</b> · Ø ${zahl2(en.durchmesser, 1)} mm (${zahl(Math.round(en.flaeche ?? 0))} mm²)` : '<b>Engstelle</b>';
  } else if (h !== null) {
    titel = `<b>Waagerecht</b> bei ${zahl2(h)} mm Höhe`;
  } else {
    const teile = v.teile.length;
    titel = `<b>${v.art === 'waagerecht' ? 'Schräg' : 'Entlang der Linie'}</b>${teile > 1 ? ` durch ${teile} Teile` : ''}`;
  }
  $('entwurf-titel').innerHTML = titel;
  $<HTMLInputElement>('entwurf-schieben').value = String(en.schieben);
  $('entwurf-schieben-wert').textContent = `${mitVorzeichen(en.schieben)} mm`;
  $<HTMLInputElement>('entwurf-neigen').value = String(en.neigen);
  $('entwurf-neigen-wert').textContent = `${mitVorzeichen(en.neigen, 0)}°`;
  $<HTMLInputElement>('entwurf-drehen').value = String(en.drehen);
  $('entwurf-drehen-wert').textContent = `${mitVorzeichen(en.drehen, 0)}°`;
  $('entwurf-daneben').hidden = !en.daneben;
  if (schichtSchnitt) schichtMarkeZeigen();
}

async function engstelleBei(t: Treffer) {
  if (!modell || beschaeftigt) return;
  if (!inTauri) {
    meldung('Der Engstellen-Schnitt geht nur im Programm, nicht im Browser-Testmodus.');
    return;
  }
  beschaeftigt = true;
  meldung(null);
  laden(true, 'Suche die Engstelle …');
  try {
    const f = await engstelleSuchen(t.e.tb.nr, t.d, t.punkt.toArray());
    const s = f.schnitt;
    entwurfStarten({ art: 'engstelle', teile: [t.e], punkt: new THREE.Vector3(...s.punkt), normale: new THREE.Vector3(...s.normale), spanne: f.spanne });
  } catch (e) {
    meldung(String(e instanceof Error ? e.message : e));
  } finally {
    laden(false);
    beschaeftigt = false;
  }
}

$('entwurf-schieben').addEventListener('input', (e) => entwurf?.setzen({ schieben: Number((e.target as HTMLInputElement).value) }));
$('entwurf-neigen').addEventListener('input', (e) => entwurf?.setzen({ neigen: Number((e.target as HTMLInputElement).value) }));
$('entwurf-drehen').addEventListener('input', (e) => entwurf?.setzen({ drehen: Number((e.target as HTMLInputElement).value) }));
$('entwurf-schneiden').addEventListener('click', entwurfAusfuehren);
$('entwurf-verwerfen').addEventListener('click', () => entwurfVerwerfen());
$('entwurf-zuruecksetzen').addEventListener('click', () => entwurf?.setzen({ schieben: 0, neigen: 0, drehen: 0 }));
document.querySelectorAll<HTMLButtonElement>('[data-schnittweise]').forEach((b) =>
  b.addEventListener('click', () => {
    maler.e.schnittweise = b.dataset.schnittweise as Schnittweise;
    maler.frei.verwerfen();
    entwurfVerwerfen();
    malOptionenZeigen();
  }),
);

// ------------------------------------------------------------ Knöpfe für Tasten (Werkstatt)
// Die meisten klicken lieber: alles, was sonst nur per Taste oder Umschalt geht, hat einen Knopf.

document.querySelectorAll<HTMLButtonElement>('[data-umkehren]').forEach((b) =>
  b.addEventListener('click', () => {
    maler.e.umkehren = b.dataset.umkehren === '1';
    b.blur();
    malOptionenZeigen();
  }),
);
$('bereich-punkt-zurueck').addEventListener('click', () => {
  maler.bereich.zurueck();
  bereichOptionenZeigen();
});
$('bereich-schliessen').addEventListener('click', () => {
  maler.bereich.schliessen();
  bereichOptionenZeigen();
});
$('bereich-abbrechen').addEventListener('click', () => {
  maler.bereich.verwerfen();
  bereichOptionenZeigen();
});
const STEMPEL_SCHUB: Record<string, [number, number, number]> = {
  hoch: [0, 1, 0],
  runter: [0, -1, 0],
  links: [-1, 0, 0],
  rechts: [1, 0, 0],
  drehlinks: [0, 0, 5],
  drehrechts: [0, 0, -5],
};
document.querySelectorAll<HTMLButtonElement>('[data-stempel]').forEach((b) =>
  b.addEventListener('click', () => {
    const [r, h, w] = STEMPEL_SCHUB[b.dataset.stempel!];
    const s = $<HTMLInputElement>('stempel-fein').checked ? 0.25 : 1;
    maler.bereich.stempelSchieben(r * s, h * s, w * s);
  }),
);
$('stempel-neu-suchen').addEventListener('click', () => {
  maler.bereich.neuAusrichten = !maler.bereich.neuAusrichten;
  bereichOptionenZeigen();
});
$('biegen-nadel-raus').addEventListener('click', () => {
  maler.biege.letzteNadelRaus();
  biegenOptionenZeigen();
});
$('aufschneiden').addEventListener('input', (e) => {
  ansicht.schnittSetzen(Number((e.target as HTMLInputElement).value) / 100);
  malOptionenZeigen();
});
$('drehpunkt-waehlen').addEventListener('click', () => {
  maler.drehpunktWaehlen = !maler.drehpunktWaehlen;
  malOptionenZeigen();
});
$('mess-neu').addEventListener('click', () => {
  $('mess-neu').blur();
  messungLeeren();
});
document.querySelectorAll<HTMLButtonElement>('.stueck-loeschen').forEach((k) =>
  k.addEventListener('click', () => {
    k.blur();
    stueckLoeschenStarten();
  }),
);
$('objekt-loeschen').addEventListener('click', () => {
  // Gewählte Objekte löschen; ist nichts gewählt, löscht der nächste Klick ein Stück
  if (auswahl.length && !papierkorb) {
    void auswahlLoeschen();
    return;
  }
  maler.flachLegen = false;
  if (papierkorb) {
    papierkorbBeenden();
    return;
  }
  papierkorb = true;
  papierkorbZahl = 0;
  papierkorbZurueck = null;
  malOptionenZeigen();
});

/** Stand direkt nach „Zum Drucken auslegen“ (dann heißt der Knopf im Einfach-Modus „Zusammensetzen“) */
let ausgelegtStand: number | null = null;
/** Gerade ausgelegt und seitdem nichts anderes gemacht: „Zusammensetzen“ nimmt genau das Auslegen zurück */
const frischAusgelegt = () => standId === ausgelegtStand && verlauf.standZurueck() !== null;

function zumDruckenAuslegen() {
  return modellAendern(
    'Lege zum Drucken aus …',
    () => auslegen(platteNr),
    (b) => {
      teilenErgebnis = { art: 'auslegen', b };
      ausgelegtStand = standId;
      teilenErgebnisZeigen();
    },
    false,
  );
}

function standSetzen(s: Stand, kameraBehalten = true) {
  // Befund und Vorschau gehören zum alten Stand
  putzenSchliessen();
  scanSchliessen();
  // Die Schichten gehören zum alten Netz (das Modell wird neu gezeigt, in seinen Farben)
  stapel.schliessen();
  srGrau = false;
  standId = s.id;
  modell = s.daten;
  bemalung = s.bemalung;
  maler.zuruecksetzen();
  if (platteNr >= modell.kopf.platten.length) platteNr = 0;
  plattenwahlFuellen();
  anzeigen(kameraBehalten);
  // Ein festgesetzter Körper gehört zum alten Stand
  koerperOptionenZeigen();
}

/** Rückgängig/Wiederholen über einen Teilen-Schritt: Stand im Rechenkern und hier wechseln */
async function standWechseln(s: Stand): Promise<boolean> {
  beschaeftigt = true;
  try {
    await aenderungenUebergeben();
    await standAktivieren(s.id);
    standSetzen(s);
    teilenErgebnis = null;
    teilenErgebnisZeigen();
    meldung(null);
    return true;
  } catch (e) {
    meldung(String(e instanceof Error ? e.message : e));
    return false;
  } finally {
    beschaeftigt = false;
  }
}

const cm3 = (v: number) => `${(v / 1000).toLocaleString('de-DE', { maximumFractionDigits: v < 10000 ? 2 : 1 })} cm³`;

/** Gibt es mehr als ein Stück (dann lohnt „Stück löschen“ nach dem Trennen)? */
const mehrereStuecke = () => !!modell && (ansicht.mehrteilig || objekteJetzt.length > 1);

/** „Stück löschen“ nach dem Trennen: zum Werkzeug Objekt, der nächste Klick löscht ein Stück */
function stueckLoeschenStarten() {
  if (!modell) return;
  if (papierkorb) {
    papierkorbBeenden();
    return;
  }
  const vorher = aktivesWerkzeug();
  werkzeugWaehlen('objekt');
  papierkorb = true;
  papierkorbZahl = 0;
  papierkorbZurueck = vorher !== 'objekt' ? vorher : null;
  malOptionenZeigen();
}

function teilenErgebnisZeigen() {
  const ziel = $('teilen-ergebnis');
  const e = teilenErgebnis;
  $<HTMLButtonElement>('auslegen').disabled = !modell;
  document.querySelector<HTMLElement>('#opt-teilen .stueck-loeschen')!.hidden = !mehrereStuecke();
  naechsterSchrittZeigen();
  if (!e || !modell) {
    ziel.innerHTML = '';
    return;
  }
  if (e.art === 'auslegen') {
    const a = e.b;
    ziel.innerHTML = `<div class="hinweis gut">
        <b>${a.teile === 1 ? '1 Teil' : `${a.teile} Teile`} ausgelegt</b>${a.gedreht ? `, ${a.gedreht} davon auf eine andere Seite gelegt` : ''}.
        Jedes ist jetzt ein eigenes Objekt. ${modus === 'einfach' ? '„Zusammensetzen“' : '„Zurück“'} stellt sie wieder zusammen.
      </div>
      ${a.hinweise.map((h) => `<div class="hinweis warnung">${escape(h)}</div>`).join('')}`;
    return;
  }
  const farbe = (n: number) => modell?.kopf.filamente[n - 1]?.farbe ?? '#c8c8c8';
  const stifteText = (n: number) =>
    n
      ? `<div class="stuecke">${n === 1 ? '1 Stift' : `${n} Stifte`} zum Zusammenstecken (steckt im Loch; „${modus === 'einfach' ? 'Auf die Platte legen' : 'Zum Drucken auslegen'}“ stellt ${n === 1 ? 'ihn' : 'sie'} daneben).</div>`
      : '';
  if (e.art === 'schneiden') {
    const s = e.b;
    const stueck = (x: { farbe: number; volumen: number }) => `<span class="stueck"><span class="punkt" style="background:${farbe(x.farbe)}"></span>${cm3(x.volumen)}</span>`;
    const seite = (n: number) => s.stuecke.filter((x) => x.seite === n).map(stueck).join('');
    const zahl = s.stuecke.filter((x) => !x.stift).length;
    const [unten, oben] = {
      waagerecht: ['Unten', 'Oben'],
      linie: ['Eine Seite', 'Andere Seite'],
      engstelle: ['Rest', 'Abgetrennt'],
      frei: ['Eine Seite', 'Andere Seite'],
      ausstechen: ['Ausgestochen', 'Rest'],
      koerper: ['Im Körper', 'Rest'],
    }[e.schnitt];
    ziel.innerHTML = `<div class="hinweis gut">
        <b>Geschnitten</b> in ${zahl} Stücke${s.flaechen > 1 ? `, ${s.flaechen} Schnittflächen` : ''}.
        <div class="stuecke">${unten}: ${seite(0)}</div>
        <div class="stuecke">${oben}: ${seite(1)}</div>
        ${stifteText(s.stifte)}
      </div>
      ${s.hinweise.map((h) => `<div class="hinweis warnung">${escape(h)}</div>`).join('')}`;
    return;
  }
  const b = e.b;
  const f = modell.kopf.filamente[b.farbe - 1];
  const [ab, ...rest] = b.stuecke;
  const art = ab.einlage ? `flach eingelassen, ${mm(einlageTiefe)} tief` : 'als eigenes Stück';
  const reste = rest
    .filter((s) => !s.stift)
    .map((s) => `<span class="stueck"><span class="punkt" style="background:${farbe(s.farbe)}"></span>${cm3(s.volumen)}${s.einlage ? ' (eingelassen)' : ''}</span>`)
    .join('');
  const stifte = stifteText(b.stifte);
  ziel.innerHTML = `<div class="hinweis gut">
      <b>Abgetrennt:</b> <span class="punkt" style="background:${farbe(b.farbe)}"></span> ${escape(f ? filamentAnzeigename(f) : `Farbe ${b.farbe}`)},
      ${cm3(ab.volumen)}, ${art}.
      <div class="stuecke">Rest: ${reste}</div>
      ${stifte}
    </div>
    ${b.hinweise.map((h) => `<div class="hinweis warnung">${escape(h)}</div>`).join('')}`;
}

$('auslegen').addEventListener('click', zumDruckenAuslegen);
document.querySelectorAll<HTMLButtonElement>('[data-verbindung]').forEach((k) => k.addEventListener('click', () => stifteSetzen(k.dataset.verbindung === 'stecken')));
$('stift-spiel').addEventListener('input', (e) => {
  stiftSpiel = Number((e.target as HTMLInputElement).value);
  $('stift-spiel-wert').textContent = spielText(stiftSpiel);
  try {
    localStorage.setItem('fw-stift-spiel', String(stiftSpiel));
  } catch {
    // ohne Speicher gilt der Wert nur bis zum Schließen
  }
});
$('einlage-tiefe').addEventListener('input', (e) => {
  einlageTiefe = Number((e.target as HTMLInputElement).value);
  $('einlage-tiefe-wert').textContent = mm(einlageTiefe);
});

async function rueckgaengig() {
  if (beschaeftigt) return;
  // Schichten reparieren: erst die Züge an den Schichten zurücknehmen, dann zurück zum Anmalen
  if (schichtRepAn && stapel.aktiv) {
    if (!stapel.rueckgaengig()) void schichtRepZurueck(false);
    return;
  }
  maler.bereich.festmachen();
  maler.biege.festmachen();
  const s = verlauf.standZurueck();
  if (s && !(await standWechseln(s))) return;
  maler.betroffenZeigen(verlauf.rueckgaengig());
  bereichAufraeumen();
  bereichOptionenZeigen();
}

async function wiederholen() {
  if (beschaeftigt) return;
  maler.bereich.festmachen();
  maler.biege.festmachen();
  const s = verlauf.standVor();
  if (s && !(await standWechseln(s))) return;
  maler.betroffenZeigen(verlauf.wiederholen());
  bereichAufraeumen();
  bereichOptionenZeigen();
}

document.querySelectorAll<HTMLButtonElement>('[data-werkzeug]').forEach((b) =>
  b.addEventListener('click', () => werkzeugWaehlen(b.dataset.werkzeug as WerkzeugWahl)),
);
document.querySelectorAll<HTMLButtonElement>('[data-form]').forEach((b) =>
  b.addEventListener('click', () => {
    maler.e.form = b.dataset.form as Pinselform;
    if (maler.e.werkzeug === 'ring') werkzeugWaehlen('pinsel');
    else malOptionenZeigen();
  }),
);
document.querySelectorAll<HTMLButtonElement>('[data-gruppe]').forEach((b) =>
  b.addEventListener('click', () => {
    b.blur();
    gruppeWaehlen(b.dataset.gruppe as LeistenGruppe);
  }),
);
/** Werkzeug, zu dem „Farbe vom Modell nehmen“ nach dem Klick zurückkehrt */
let pipetteZurueck: Werkzeug | null = null;
$('pipette-knopf').addEventListener('click', () => {
  if (maler.e.werkzeug === 'pipette') {
    maler.werkzeugWaehlen(pipetteZurueck ?? 'pinsel');
    pipetteZurueck = null;
  } else {
    pipetteZurueck = maler.e.werkzeug === 'ansicht' ? 'pinsel' : maler.e.werkzeug;
    maler.werkzeugWaehlen('pipette');
    meldung('Klick aufs Modell: Diese Farbe wird gewählt. Rechtsklick geht auch jederzeit.');
  }
  malOptionenZeigen();
});
$('werkzeug-mehr').addEventListener('click', () => {
  $('werkzeug-mehr').blur();
  if (!mehrOffen.delete(gezeigteGruppe)) mehrOffen.add(gezeigteGruppe);
  gruppenZeigen();
});
// Knöpfe unter Öffnen und Drucken, die kein Werkzeug sind, sondern etwas auslösen
document.querySelectorAll<HTMLButtonElement>('[data-aktion]').forEach((b) =>
  b.addEventListener('click', () => {
    b.blur();
    const a = b.dataset.aktion;
    if (a === 'modell') $('start-modell').click();
    else if (a === 'scan') $('start-scan').click();
    else if (a === 'beispiel') $('start-beispiel').click();
    else if (a === 'rundgang') $('start-rundgang').click();
    else if (a === 'drucker') $('drucker-knopf').click();
    else if (a === 'pruefen') $('check-knopf').click();
    else if (a === 'bambu') $('bambu').click();
  }),
);
// Jede Art merkt sich ihre Größe (Gummi fängt groß an)
const formGroesseJeArt: Partial<Record<Formart, number>> = { gummi: 40 };
document.querySelectorAll<HTMLButtonElement>('[data-formart]').forEach((b) =>
  b.addEventListener('click', () => {
    const fe = maler.form.e;
    const neu = b.dataset.formart as Formart;
    if (neu === fe.art) return;
    formGroesseJeArt[fe.art] = fe.groesse;
    fe.art = neu;
    const g = formGroesseJeArt[neu];
    if (g !== undefined) fe.groesse = g;
    malOptionenZeigen();
  }),
);
document.querySelectorAll<HTMLButtonElement>('[data-spitze]').forEach((b) =>
  b.addEventListener('click', () => {
    maler.form.e.spitze = b.dataset.spitze as Spitze;
    malOptionenZeigen();
  }),
);
$('form-groesse').addEventListener('input', (e) => {
  maler.form.e.groesse = reglerZuGroesse(Number((e.target as HTMLInputElement).value), FORM_MIN, FORM_MAX);
  $('form-groesse-wert').textContent = mm(maler.form.e.groesse);
});
$('form-staerke').addEventListener('input', (e) => {
  maler.form.e.staerke = Number((e.target as HTMLInputElement).value);
  $('form-staerke-wert').textContent = `${Math.round(maler.form.e.staerke * 100)} %`;
});
$('groesse').addEventListener('input', (e) => {
  maler.e.groesse = reglerZuGroesse(Number((e.target as HTMLInputElement).value));
  $('groesse-wert').textContent = mm(maler.e.groesse);
});
$('schichten').addEventListener('input', (e) => {
  maler.e.schichten = Number((e.target as HTMLInputElement).value);
  malOptionenZeigen();
});
$('bereich-spur').addEventListener('change', (e) => {
  ansicht.spurAn = (e.target as HTMLInputElement).checked;
  if (!ansicht.spurAn) ansicht.spurVergessen();
});
$('bereich-magnet').addEventListener('change', (e) => {
  maler.bereich.magnet = !(e.target as HTMLInputElement).checked;
});
$('ring-arten').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ring-art]');
  if (!b) return;
  maler.e.ringArt = b.dataset.ringArt as RingArt;
  maler.ringPunkteVergessen();
  maler.vorschauAus();
  malOptionenZeigen();
});
$('rand-wellen').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rand-welle]');
  if (b) maler.randWelleSetzen(Number(b.dataset.randWelle));
});
$('streifen-zahl').addEventListener('input', (e) => {
  maler.e.streifenZahl = Number((e.target as HTMLInputElement).value);
  malOptionenZeigen();
});
$('streifen-laenge').addEventListener('input', (e) => {
  maler.e.streifenLaenge = Number((e.target as HTMLInputElement).value);
  malOptionenZeigen();
});
$('ring-flaeche').addEventListener('change', (e) => {
  maler.e.nurFlaeche = (e.target as HTMLInputElement).checked;
  maler.vorschauAus();
  malOptionenZeigen();
});
$('kanten').addEventListener('change', (e) => {
  maler.e.kanten = (e.target as HTMLInputElement).checked;
  malOptionenZeigen();
});
document.querySelectorAll<HTMLButtonElement>('[data-fuellweite]').forEach((b) =>
  b.addEventListener('click', () => {
    b.blur();
    maler.e.fuellArt = b.dataset.fuellweite as Fuellweite;
    maler.vorschauAus();
    malOptionenZeigen();
  }),
);
$('winkel').addEventListener('input', (e) => {
  maler.e.winkel = Number((e.target as HTMLInputElement).value);
  malOptionenZeigen();
});
$('symmetrie').addEventListener('change', (e) => {
  maler.e.symmetrie = (e.target as HTMLInputElement).checked;
});
$('slots').addEventListener('click', (e) => {
  const aendern = (e.target as HTMLElement).closest<HTMLElement>('[data-aendern]');
  if (aendern) {
    void paletteOeffnen(Number(aendern.dataset.aendern));
    return;
  }
  const t = e.target as HTMLElement;
  if (t.closest('#alle-farben')) {
    alleFarben = !alleFarben;
    slotsZeigen(ansicht.statistik());
    return;
  }
  const kreis = t.closest<HTMLElement>('.palette-kreis');
  if (!kreis) return;
  if (kreis.dataset.palette) {
    // Palettenfarbe: schon im Modell → wählen, sonst freien Platz damit belegen
    const [ai, fi] = kreis.dataset.palette.split(':').map(Number);
    void farbeAusPalette(PALETTE[ai], PALETTE[ai].farben[fi]);
  } else if (kreis.dataset.f) filamentWaehlen(Number(kreis.dataset.f));
});
// Auf- und Zuklappen der Arten merken (das Ereignis steigt nicht auf, deshalb beim Herabsteigen abfangen)
$('slots').addEventListener(
  'toggle',
  (e) => {
    const d = e.target as HTMLDetailsElement;
    if (d.dataset?.artId) paletteOffen.set(d.dataset.artId, d.open);
  },
  true,
);
$('bereich-faerben').addEventListener('click', () => maler.bereich.faerben(maler.e.filament));
document.querySelectorAll<HTMLButtonElement>('[data-bereich-aktion]').forEach((k) =>
  k.addEventListener('click', () => {
    const a = k.dataset.bereichAktion as BereichAktion;
    bereichAktion = a;
    bereichOptionenZeigen();
    // „Neu füllen“ rechnet gleich los: ein Klick weniger bis zum Ergebnis
    if (a === 'fuellen' && !maler.bereich.fuelltGerade) $('bereich-neu-fuellen').click();
  }),
);
$('bereich-feld-zurueck').addEventListener('click', () => {
  maler.bereich.festmachen();
  bereichAktion = null;
  bereichOptionenZeigen();
});
$('bereich-glaetten').addEventListener('click', () => maler.bereich.glaetten());
$('lineal-knopf').addEventListener('click', () => {
  maler.lineal = !maler.lineal;
  malOptionenZeigen();
});
$('bereich-darin-malen').addEventListener('click', () => {
  maler.bereich.festmachen();
  maler.bereich.nurImBereichSetzen(true);
  maler.bereich.mitnehmen = true;
  werkzeugWaehlen('pinsel');
});
$('bereich-durch').addEventListener('click', () => {
  maler.bereich.durchstossen();
  bereichAktion = null;
  bereichOptionenZeigen();
});
$('bereich-neu-fuellen').addEventListener('click', () => {
  const knopf = $<HTMLButtonElement>('bereich-neu-fuellen');
  if (maler.bereich.fuelltGerade) {
    maler.bereich.festmachen();
    bereichOptionenZeigen();
    return;
  }
  // Rechnet ein paar Sekunden: erst „Rechne …“ zeigen, dann füllen
  knopf.disabled = true;
  knopf.textContent = 'Rechne …';
  requestAnimationFrame(() =>
    setTimeout(() => {
      try {
        maler.bereich.neuFuellen();
      } finally {
        knopf.disabled = false;
        bereichOptionenZeigen();
      }
    }, 0),
  );
});
$('bereich-fuell-zurueck').addEventListener('click', () => {
  maler.bereich.fuellVerwerfen();
  bereichOptionenZeigen();
});
document.querySelectorAll<HTMLButtonElement>('[data-fuellart]').forEach((k) =>
  k.addEventListener('click', () => {
    maler.bereich.fuellArtSetzen(k.dataset.fuellart as Fuellart);
    bereichOptionenZeigen();
  }),
);
$('bereich-spannung').addEventListener('input', (e) => {
  maler.bereich.spannungSetzen(1 - Number((e.target as HTMLInputElement).value) / 100);
  $('bereich-spannung-wert').textContent = `${100 - Math.round(maler.bereich.spannung * 100)} %`;
});
$('bereich-hoehe').addEventListener('input', (e) => {
  maler.bereich.heben(Number((e.target as HTMLInputElement).value));
  bereichOptionenZeigen();
});
/** Eingetippte Tiefe übernehmen (Komma oder Punkt, bis ±100 mm) */
function tiefeEingetippt(feld: HTMLInputElement) {
  const v = Number(feld.value.replace(',', '.').replace('−', '-').replace(/\s|mm/g, ''));
  if (!feld.value.trim()) return;
  if (!Number.isFinite(v)) return;
  const h = Math.max(-HUB_GRENZE, Math.min(HUB_GRENZE, Math.round(v * 10) / 10));
  if (h === maler.bereich.hoehe) return;
  maler.bereich.heben(h);
  if (Math.abs(v) > HUB_GRENZE) meldung(`Höchstens ${HUB_GRENZE} mm auf einmal. Danach „Übernehmen“ und noch einmal, wenn es mehr sein soll.`);
  bereichOptionenZeigen();
}
$('bereich-hoehe-zahl').addEventListener('change', (e) => tiefeEingetippt(e.target as HTMLInputElement));
$('bereich-hoehe-zahl').addEventListener('keydown', (e) => {
  const feld = e.target as HTMLInputElement;
  if (e.key === 'Enter') {
    tiefeEingetippt(feld);
    feld.blur();
  } else if (e.key === 'Escape') {
    feld.blur();
    bereichOptionenZeigen();
  }
  e.stopPropagation();
});
document.querySelectorAll<HTMLButtonElement>('[data-hubrichtung]').forEach((k) =>
  k.addEventListener('click', () => {
    maler.bereich.richtung = k.dataset.hubrichtung as HubRichtung;
    maler.bereich.hebenNeu();
    bereichOptionenZeigen();
  }),
);
document.querySelectorAll<HTMLButtonElement>('[data-kante]').forEach((k) =>
  k.addEventListener('click', () => {
    maler.bereich.kante = k.dataset.kante as 'hart' | 'weich';
    maler.bereich.hebenNeu();
    bereichOptionenZeigen();
  }),
);
$('bereich-uebergang').addEventListener('change', (e) => {
  maler.bereich.uebergang = Number((e.target as HTMLInputElement).value);
  maler.bereich.hebenNeu();
  bereichOptionenZeigen();
});
$('bereich-uebergang').addEventListener('input', (e) => {
  $('bereich-uebergang-wert').textContent = mm(Number((e.target as HTMLInputElement).value));
});
$('bereich-uebernehmen').addEventListener('click', () => {
  maler.bereich.festmachen();
  bereichOptionenZeigen();
});
$('bereich-null').addEventListener('click', () => {
  maler.bereich.hebenVerwerfen();
  bereichOptionenZeigen();
});
$('bereich-abtrennen').addEventListener('click', () => {
  bereichAbtrennenJetzt();
  bereichAktion = null;
  bereichOptionenZeigen();
});
$('bereich-umkehren').addEventListener('click', () => maler.bereich.umkehren());
$('bereich-aufheben').addEventListener('click', () => maler.bereich.aufheben());
$('bereich-weg').addEventListener('click', () => maler.bereich.aufheben());
$('nur-im-bereich').addEventListener('change', (e) => maler.bereich.nurImBereichSetzen((e.target as HTMLInputElement).checked));
document.querySelectorAll<HTMLButtonElement>('[data-koerper]').forEach((b) =>
  b.addEventListener('click', () => {
    maler.koerper.e.art = b.dataset.koerper as KoerperArt;
    koerperOptionenZeigen();
    maler.auffrischen();
  }),
);
document.querySelectorAll<HTMLLabelElement>('#koerper-masse [data-mass]').forEach((l) => {
  const input = l.querySelector('input')!;
  const m = l.dataset.mass as keyof KoerperMasse;
  const uebernehmen = () => {
    const v = Number(input.value.replace(',', '.'));
    if (!Number.isFinite(v)) return;
    const min = m === 'oben' || m === 'innen' ? 0 : KLEINSTES_MASS;
    maler.koerper.e.masse[m] = Math.min(GROESSTES_MASS, Math.max(min, v));
    maler.koerper.auffrischen();
    maler.auffrischen();
  };
  input.addEventListener('input', uebernehmen);
  input.addEventListener('change', () => {
    uebernehmen();
    input.blur();
    koerperOptionenZeigen();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      input.blur();
      koerperOptionenZeigen();
    }
  });
});
$('koerper-anschmiegen').addEventListener('change', (ev) => {
  maler.koerper.e.anschmiegen = (ev.target as HTMLInputElement).checked;
  koerperOptionenZeigen();
  maler.auffrischen();
});
$('koerper-text').addEventListener('input', (ev) => {
  maler.koerper.e.text = (ev.target as HTMLInputElement).value;
  koerperOptionenZeigen();
  maler.auffrischen();
});
$('koerper-text').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' || ev.key === 'Escape') {
    ev.preventDefault();
    (ev.target as HTMLInputElement).blur();
    koerperOptionenZeigen();
  }
});
document.querySelectorAll<HTMLButtonElement>('[data-richtung]').forEach((b) =>
  b.addEventListener('click', () => {
    maler.koerper.e.ausrichtung = b.dataset.richtung as 'flaeche' | 'senkrecht';
    koerperOptionenZeigen();
  }),
);
$('koerper-drehung').addEventListener('input', (e) => {
  maler.koerper.e.drehung = Number((e.target as HTMLInputElement).value);
  koerperOptionenZeigen();
});
$('koerper-einsinken').addEventListener('input', (e) => {
  maler.koerper.e.einsinkenAuto = false;
  maler.koerper.e.einsinken = Number((e.target as HTMLInputElement).value);
  koerperOptionenZeigen();
});
$('koerper-auto').addEventListener('change', (e) => {
  const k = maler.koerper;
  k.e.einsinkenAuto = (e.target as HTMLInputElement).checked;
  if (!k.e.einsinkenAuto) k.e.einsinken = k.einsinkenJetzt;
  koerperOptionenZeigen();
});
$('koerper-hinzufuegen').addEventListener('click', () => koerperHinzufuegenJetzt());
$('koerper-verwerfen').addEventListener('click', () => maler.koerper.verwerfen());
$('zurueck').addEventListener('click', rueckgaengig);
$('vor').addEventListener('click', wiederholen);

// ------------------------------------------------------------ Speichern

/** In der Ampel vor dem Drucken eingeschaltet, gilt für dieses Modell */
let stuetzen = false;

/** Was der Rechenkern beim Speichern bekommt */
function druckWahl(): DruckWahl {
  return stuetzen ? `${einstellungsWahl()}+stuetzen` : einstellungsWahl();
}

function einstellungsText(w: EinstellungsWahl): string {
  return grundText(w) + (stuetzen ? ' Stützen sind eingeschaltet.' : '');
}

function grundText(w: EinstellungsWahl): string {
  if (w === 'datei')
    return 'Schichthöhe, Wände, Stützen und Reinigungsturm bleiben so, wie der Ersteller sie eingestellt hat. Nur die Filamentfarben kommen aus Spoolpop.';
  const h = modell?.kopf.schichten_grund[1] ?? 0.2;
  return `Die Grundeinstellungen von Spoolpop für den ${druckerVon(drucker.drucker).name} (${mm2(h)} Schichthöhe, Schicht für Schicht). Die Filamentfarben kommen aus Spoolpop.`;
}

function einstellungsWahl(): EinstellungsWahl {
  return $<HTMLSelectElement>('einstellungen').value === 'datei' ? 'datei' : 'grund';
}

function einstellungsTextZeigen() {
  $('einstellungen-hinweis').textContent = einstellungsText(einstellungsWahl());
  malOptionenZeigen();
}

/** Bambu-Projekte bringen eigene Einstellungen mit, andere Dateien nicht */
function einstellungenVorbereiten() {
  stuetzen = false;
  ampelGesehen = null;
  const wahl = $<HTMLSelectElement>('einstellungen');
  const bambu = modell?.kopf.quelle === 'bambu';
  const datei = wahl.querySelector<HTMLOptionElement>('option[value="datei"]')!;
  datei.disabled = !bambu;
  datei.textContent = bambu ? 'Aus der Datei' : 'Aus der Datei (nur Bambu-Projekte)';
  wahl.value = bambu ? 'datei' : 'grund';
  einstellungenGefragt = !bambu;
  einstellungsTextZeigen();
  speicherKnoepfe(true);
}

function speicherKnoepfe(an: boolean) {
  for (const id of ['speichern', 'bambu']) $<HTMLButtonElement>(id).disabled = !an || !modell;
}

async function speichernMit(aktion: () => Promise<Gespeichert | null>, vorher?: () => Promise<boolean>) {
  if (!modell) return;
  if (!inTauri) {
    if (vorher && !(await vorher())) return;
    meldung('Speichern geht nur im Programm, nicht im Browser-Testmodus.');
    return;
  }
  if (!druckerGewaehlt() && !(await druckerWaehlen())) return;
  if (!(await vorDemSpeichern())) return;
  if (vorher && !(await vorher())) return;
  meldung(null);
  speicherKnoepfe(false);
  try {
    // Gemalte und geformte Änderungen zuerst an den Rechenkern geben
    const stand = verlauf.stand;
    await aenderungenUebergeben();
    const ergebnis = await aktion();
    if (ergebnis) {
      gespeichertBei = stand;
      gesichertBei = stand;
      void sicherungLoeschen().catch(() => {});
      // Im Browser gibt es keinen Ordner, in dem man die Datei wiederfindet
      if (imWeb) zuletztMerken(ergebnis.pfad);
      gespeichertMelden(ergebnis);
      await titelZeigen();
    }
  } catch (e) {
    meldung(String(e instanceof Error ? e.message : e));
  } finally {
    laden(false);
    speicherKnoepfe(true);
  }
}

function speichernDialog() {
  return speichernMit(async () => {
    const ziel = await speicherzielWaehlen();
    if (!ziel) return null;
    laden(true, 'Speichere …');
    return speichern(ziel, druckWahl());
  });
}

function inBambu() {
  return speichernMit(async () => {
    laden(true, 'Speichere für Bambu Studio …');
    return inBambuOeffnen(druckWahl());
  }, ampelVorDruck);
}

// ------------------------------------------------------------ Prüf-Ampel vor dem Drucken

/** Punkte, zu denen schon „Trotzdem drucken“ kam: erst nach einer neuen Form wieder fragen */
let ampelGesehen: { form: string; arten: Set<Punktart> } | null = null;
const formJetzt = () => `${standId}/${bemalung.map((t) => t.formStand).join()}`;

/** Prüft alles vor dem Drucken. Alles grün: gleich weiter. true = drucken */
async function ampelVorDruck(): Promise<boolean> {
  if (!modell || beschaeftigt || fensterFertig) return false;
  const form = formJetzt();
  let lage: AmpelLage;
  let vieleWechsel = platteNr;
  beschaeftigt = true;
  laden(true, 'Prüfe vor dem Drucken …');
  try {
    const befund = await check.fuerDruck((text) => laden(true, text));
    const [h0, h] = schichten();
    const teile = bemalung.map((t) => ({ objekt: t.teil.kopf.objekt_nr, platte: t.teil.kopf.platte, positionen: t.teil.positionen, indizes: t.teil.indizes }));
    let wechsel = 0;
    let meiste = 0;
    for (const nr of new Set(teile.map((t) => t.platte))) {
      const w = farbwechselZaehlen(bemalung.filter((t) => t.teil.kopf.platte === nr), h0, h).wechsel;
      wechsel += w;
      if (w > meiste) {
        meiste = w;
        vieleWechsel = nr;
      }
    }
    lage = {
      messung: messen(teile, modell.kopf.platten.map((p) => p.versatz), h0),
      bett: modell.kopf.bett,
      hoehe: druckerHoehe,
      drucker: druckerVon(drucker.drucker).name,
      stuetzen: 'aus',
      wechsel,
      spuel: SPUEL_GRAMM,
      check: befund,
    };
  } catch (e) {
    // Die Ampel soll helfen und nie das Drucken verhindern
    console.error('[Spoolpop] Ampel vor dem Drucken:', e);
    return true;
  } finally {
    beschaeftigt = false;
    laden(false);
  }
  if (ampelGesehen?.form !== form) ampelGesehen = { form, arten: new Set() };
  const gesehen = ampelGesehen.arten;
  const zeichen: Record<Licht, string> = { gruen: '✓', gelb: '!', rot: '✕' };
  const wort: Record<Licht, string> = { gruen: 'gut', gelb: 'besser ansehen', rot: 'geht so nicht gut' };
  for (let umgestellt = false; ; ) {
    const ausDatei = einstellungsWahl() === 'datei' && !!modell.kopf.stuetzen_datei;
    const punkte = ampel({ ...lage, stuetzen: ausDatei ? 'datei' : stuetzen ? 'an' : 'aus' });
    // Nur fragen, wo es auch etwas zu tun gibt
    const offen = punkte.filter((p) => p.licht !== 'gruen' && p.tun);
    if (!umgestellt && offen.every((p) => gesehen.has(p.art))) return true;
    const alles = gesamt(punkte);
    const wahl = await fenster(
      alles === 'gruen' ? 'Alles bereit zum Drucken' : 'Vor dem Drucken kurz ansehen',
      `<div class="ampel">${punkte
        .map(
          (p) =>
            `<div class="ampel-zeile"><i class="${p.licht}" role="img" aria-label="${wort[p.licht]}">${zeichen[p.licht]}</i><span><b>${escape(p.titel)}</b>${escape(p.text)}</span>${p.tun ? `<button class="knopf klein" data-fenster="${escape(p.tun.wert)}">${escape(p.tun.text)}</button>` : ''}</div>`,
        )
        .join('')}</div>${offen.length ? '<div class="satz">Ein Knopf rechts hilft dir beim Beheben. Danach klickst du den Knopf zum Drucken noch einmal.</div>' : ''}`,
      [
        { text: 'Abbrechen', wert: 'nein' },
        { text: offen.length ? 'Trotzdem drucken' : 'Drucken', wert: 'drucken', haupt: !offen.length },
      ],
    );
    if (wahl === 'drucken') {
      offen.forEach((p) => gesehen.add(p.art));
      return true;
    }
    if (wahl !== 'stuetzen') {
      if (wahl && wahl !== 'nein') ampelBeheben(wahl, vieleWechsel);
      return false;
    }
    stuetzen = !stuetzen;
    umgestellt = true;
    $('einstellungen-hinweis').textContent = einstellungsText(einstellungsWahl());
  }
}

/** Knopf in der Ampel: zum passenden Werkzeug */
function ampelBeheben(wert: string, vieleWechsel: number) {
  const [was, zusatz] = wert.split(':');
  if (was === 'stelle') return check.beheben(zusatz as Mangel);
  if (was === 'anordnen') {
    platteWechseln(Number(zusatz));
    return void allesAnordnen();
  }
  if (was === 'groesse') {
    platteWechseln(Number(zusatz));
    if (modus === 'einfach') {
      aufgabeWaehlen('formen');
      return wahlWaehlen('groesse');
    }
    werkzeugWaehlen('objekt');
    objektArt = 'groesse';
    return drehenZeigen();
  }
  if (was === 'farben') {
    platteWechseln(vieleWechsel);
    if (modus === 'einfach') {
      aufgabeWaehlen('schichten');
      return wahlWaehlen('optimieren');
    }
    werkzeugWaehlen('optimieren');
  }
}

async function oeffnenDialog() {
  if (!inTauri) {
    meldung('Im Browser-Testmodus bitte ?datei=/pfad/zum/modell.fwm verwenden.');
    return;
  }
  const pfad = await dateiWaehlen();
  if (pfad) await oeffnen(pfad);
}

// ------------------------------------------------------------ Fenster (Fragen, Palette, Drucker)

interface FensterKnopf {
  text: string;
  wert: string;
  haupt?: boolean;
}

let fensterFertig: ((wert: string | null) => void) | null = null;

/** Zeigt ein Fenster mitten im Programm und wartet auf einen Knopf (Esc oder daneben klicken = null) */
function fenster(titel: string, inhalt: string | HTMLElement, knoepfe: FensterKnopf[]): Promise<string | null> {
  fensterFertig?.(null);
  $('fenster-titel').textContent = titel;
  const ziel = $('fenster-inhalt');
  if (typeof inhalt === 'string') ziel.innerHTML = inhalt;
  else ziel.replaceChildren(inhalt);
  $('fenster-knoepfe').innerHTML = knoepfe
    .map((k) => `<button class="knopf ${k.haupt ? 'p' : ''}" data-fenster="${escape(k.wert)}">${escape(k.text)}</button>`)
    .join('');
  $('fenster').hidden = false;
  return new Promise((fertig) => {
    fensterFertig = (wert) => {
      fensterFertig = null;
      $('fenster').hidden = true;
      fertig(wert);
    };
  });
}

// Nur ein Klick, der auch daneben begann, schließt (nicht, wenn man Text markiert und dabei hinausfährt)
let danebenBegonnen = false;
$('fenster').addEventListener('pointerdown', (e) => (danebenBegonnen = e.target === $('fenster')));
$('fenster').addEventListener('click', (e) => {
  const k = (e.target as HTMLElement).closest<HTMLElement>('[data-fenster]');
  if (k) fensterFertig?.(k.dataset.fenster!);
  else if (e.target === $('fenster') && danebenBegonnen) fensterFertig?.(null);
});
window.addEventListener(
  'keydown',
  (e) => {
    if (!fensterFertig) return;
    if (e.key === 'Escape') fensterFertig(null);
    // Solange das Fenster offen ist, gehen Tasten nicht ans Programm
    e.stopImmediatePropagation();
  },
  true,
);

// ------------------------------------------------------------ Palette

/** Filament für einen Platz aus der Bambu-Palette wählen (Art und Farbe) */
async function paletteOeffnen(platz: number) {
  if (!modell || beschaeftigt) return;
  const jetzt = modell.kopf.filamente[platz - 1];
  let art: Filamentart = (jetzt && artVon(jetzt.name, jetzt.farbe)) || PALETTE[0];
  let farbe = art.farben.find((f) => jetzt && f.farbe.toLowerCase() === jetzt.farbe.toLowerCase()) ?? null;
  const vorher = jetzt ? farbText(jetzt) : 'diese Farbe';
  const woanders = auchAnderePlatten([platz]) ? ' Das gilt auch auf den anderen Platten.' : '';
  const inhalt = document.createElement('div');
  inhalt.className = 'palette';
  const zeigen = () => {
    inhalt.innerHTML = `
      <div class="palette-arten">${PALETTE.map((a, i) => `<button class="chip ${a === art ? 'an' : ''}" data-art="${i}">${escape(a.kurz)}</button>`).join('')}</div>
      <div class="palette-farben">${art.farben
        .map(
          (f, i) =>
            `<button class="palette-farbe ${f === farbe ? 'an' : ''}" data-farbe="${i}" title="${escape(f.name)} · Nr. ${f.code}"><i style="background:${kreisFuellung(f)}"></i><small>${escape(f.name)}</small></button>`,
        )
        .join('')}</div>
      <div class="satz">${farbe ? `Überall, wo jetzt ${escape(vorher)} ist, wird es <b>${escape(art.kurz)} ${escape(farbe.name)}</b>.${woanders}` : 'Die neue Farbe anklicken.'}</div>`;
  };
  inhalt.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const a = t.closest<HTMLElement>('[data-art]');
    const f = t.closest<HTMLElement>('[data-farbe]');
    if (a) {
      art = PALETTE[Number(a.dataset.art)];
      farbe = null;
    } else if (f) farbe = art.farben[Number(f.dataset.farbe)];
    else return;
    zeigen();
  });
  zeigen();
  const wahl = await fenster('Farbe überall tauschen', inhalt, [
    { text: 'Abbrechen', wert: 'nein' },
    { text: 'Übernehmen', wert: 'ja', haupt: true },
  ]);
  if (wahl !== 'ja' || !farbe) return;
  const gewaehlt = farbe;
  await modellAendern(
    'Wähle Filament …',
    () => filamenteSetzen([{ platz, farbe: gewaehlt.farbe, name: art.name, typ: art.typ }]).then((r) => ({ ...r, bericht: null })),
    () => gutMelden(`Getauscht: überall jetzt ${art.kurz} ${gewaehlt.name}. „Zurück“ nimmt es zurück.`),
    true,
  );
}

// ------------------------------------------------------------ Drucker

/** Die Drucker, die Spoolpop kennt (Einstellungen und Plattengröße im Rechenkern) */
const DRUCKER = [
  { reihe: 'A', id: 'a1mini', name: 'A1 mini', platte: '18 × 18 cm' },
  { reihe: 'A', id: 'a1', name: 'A1', platte: '26 × 26 cm' },
  { reihe: 'A', id: 'a2l', name: 'A2L', platte: '33 × 32 cm' },
  { reihe: 'P', id: 'p1p', name: 'P1P', platte: '26 × 26 cm' },
  { reihe: 'P', id: 'p1s', name: 'P1S', platte: '26 × 26 cm' },
  { reihe: 'P', id: 'p2s', name: 'P2S', platte: '26 × 26 cm' },
  { reihe: 'P', id: 'p3c', name: 'P3C', platte: '26 × 26 cm' },
  { reihe: 'X', id: 'x1', name: 'X1', platte: '26 × 26 cm' },
  { reihe: 'X', id: 'x1c', name: 'X1 Carbon', platte: '26 × 26 cm' },
  { reihe: 'X', id: 'x1e', name: 'X1E', platte: '26 × 26 cm' },
  { reihe: 'H', id: 'h2s', name: 'H2S', platte: '34 × 32 cm' },
  { reihe: 'H', id: 'h2d', name: 'H2D', platte: '35 × 32 cm' },
  { reihe: 'H', id: 'h2dpro', name: 'H2D Pro', platte: '35 × 32 cm' },
  { reihe: 'H', id: 'h2c', name: 'H2C', platte: '33 × 32 cm' },
  { reihe: 'H', id: 'h3c', name: 'H3C', platte: '33 × 32 cm' },
] as const;
type DruckerId = (typeof DRUCKER)[number]['id'];
const druckerVon = (id: string) => DRUCKER.find((d) => d.id === id) ?? DRUCKER.find((d) => d.id === 'h2c')!;
/** A1 und A1 mini: AMS lite mit 4 Plätzen */
const nurVierFarben = (id: string) => id === 'a1' || id === 'a1mini';
/** Drucker mit zwei Düsen (links/rechts) */
const zweiDuesen = (id: string) => id === 'h2d' || id === 'h2dpro' || id === 'h2c';

/** Welche Farbe auf welche Düse (nur Drucker mit zwei Düsen) */
type Aufteilung = 'platz' | 'tausch' | 'abgleich' | 'spuelen';
const AUFTEILUNGEN: [Aufteilung, string, string][] = [
  ['platz', 'Farbe 1–4 links, 5–8 rechts', 'je ein AMS pro Düse'],
  ['tausch', 'Farbe 1–4 rechts, 5–8 links', 'AMS andersherum'],
  ['abgleich', 'Wie in meinen AMS', 'Bambu Studio sucht die Farben'],
  ['spuelen', 'Wenig Spülabfall', 'Bambu Studio, evtl. alles auf einer Düse'],
];

interface Druckerwahl {
  drucker: DruckerId;
  /** wie viele Farben gleichzeitig: ohne AMS 1, ein AMS 4, zwei AMS 8 */
  farben: 1 | 4 | 8;
  /** Düsen-Aufteilung beim Speichern (H2D, H2D Pro, H2C) */
  duesen: Aufteilung;
}

/** Vorgabe: mit zwei AMS nach Platz, sonst gleicht Bambu Studio mit den AMS ab */
const duesenVorgabe = (farben: number): Aufteilung => (farben === 8 ? 'platz' : 'abgleich');

const DRUCKER_SPEICHER = 'fw-drucker';

let drucker: Druckerwahl = (() => {
  try {
    const d = JSON.parse(localStorage.getItem(DRUCKER_SPEICHER) ?? 'null');
    // bis 0.9.2 stand dort immer „H2C“
    if (d && [1, 4, 8].includes(d.farben)) {
      const duesen = AUFTEILUNGEN.some(([a]) => a === d.duesen) ? (d.duesen as Aufteilung) : duesenVorgabe(d.farben);
      return { drucker: druckerVon(String(d.drucker ?? 'h2c').toLowerCase()).id, farben: d.farben, duesen };
    }
  } catch {
    /* erster Start */
  }
  return { drucker: 'h2c', farben: 8, duesen: 'platz' };
})();

const druckerGewaehlt = () => {
  try {
    return localStorage.getItem(DRUCKER_SPEICHER) !== null;
  } catch {
    return true;
  }
};

/** So hoch kann der Drucker bauen (mm), null = nicht bekannt (Browser-Testmodus) */
let druckerHoehe: number | null = null;

/** Drucker an den Rechenkern geben (beim Start vor dem ersten Laden und nach jeder Wahl) */
const druckerBereit = druckerAnKern().catch(() => null);

async function druckerAnKern() {
  const info = await druckerSetzen(drucker.drucker, drucker.duesen);
  if (info) druckerHoehe = info.hoehe;
  return info;
}

function druckerZeigen() {
  // Vor der ersten Wahl rechnet Spoolpop mit dem H2C, fragt aber spätestens beim Speichern
  $('drucker-text').textContent = !druckerGewaehlt() ? 'Drucker wählen' : `${druckerVon(drucker.drucker).name} · ${drucker.farben === 1 ? '1 Farbe' : `${drucker.farben} Farben`}`;
  $('einstellungen-hinweis').textContent = einstellungsText(einstellungsWahl());
  if (modell) statistikZeigen();
}

/** Vor dem ersten Speichern (und über den Knopf rechts oben): Drucker und Zahl der Farben. false = abgebrochen */
async function druckerWaehlen(): Promise<boolean> {
  // Beim ersten Mal ist nichts vorausgewählt, sonst übernimmt man leicht den falschen Drucker
  let gewaehlt = druckerGewaehlt();
  let id: DruckerId = drucker.drucker;
  let farben = drucker.farben;
  let duesen = drucker.duesen;
  let duesenGewaehlt = false;
  const inhalt = document.createElement('div');
  inhalt.className = 'druckerwahl';
  const zeigen = () => {
    if (nurVierFarben(id) && farben === 8) farben = 4;
    const reihen = ['A', 'P', 'X', 'H'].map(
      (r) =>
        `<div class="druckerwahl-reihe">${DRUCKER.filter((d) => d.reihe === r)
          .map((d) => `<button class="start-wahl klein ${gewaehlt && d.id === id ? 'an' : ''}" data-drucker="${d.id}"><b>${d.name}</b><small>${d.platte}</small></button>`)
          .join('')}</div>`,
    );
    const wahl: [1 | 4 | 8, string, string][] = [
      [1, 'Eine Farbe', 'ohne AMS'],
      [4, '4 Farben', nurVierFarben(id) ? 'AMS lite' : 'ein AMS'],
    ];
    if (!nurVierFarben(id)) wahl.push([8, '8 Farben', 'zwei AMS']);
    inhalt.innerHTML = `
      <div class="druckerwahl-frage">Welchen Bambu-Drucker hast du?</div>
      ${reihen.join('')}
      ${!gewaehlt ? '' : `<div class="druckerwahl-frage">Wie viele Farben kann er auf einmal drucken?</div>
      <div class="druckerwahl-karten">
        ${wahl.map(([n, t, u]) => `<button class="start-wahl ${n === farben ? 'an' : ''}" data-farben="${n}"><b>${t}</b><small>${u}</small></button>`).join('')}
      </div>
      ${
        zweiDuesen(id) && farben > 1
          ? `<div class="druckerwahl-frage">Welche Farbe auf welche Düse?</div>
      <div class="druckerwahl-karten duesen">
        ${AUFTEILUNGEN.map(([a, t, u]) => `<button class="start-wahl klein ${a === duesen ? 'an' : ''}" data-duesen="${a}"><b>${t}</b><small>${u}</small></button>`).join('')}
      </div>`
          : ''
      }`}
      <div class="satz">Danach richten sich die Druckplatte, die Druckeinstellungen beim Speichern und die Farben beim Scan. Ändern geht jederzeit über den Druckerknopf rechts oben.</div>`;
    const fertig = document.querySelector<HTMLButtonElement>('#fenster-knoepfe .p');
    if (fertig) fertig.disabled = !gewaehlt;
  };
  inhalt.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const d = t.closest<HTMLElement>('[data-drucker]');
    const k = t.closest<HTMLElement>('[data-farben]');
    const a = t.closest<HTMLElement>('[data-duesen]');
    if (d) {
      id = druckerVon(d.dataset.drucker ?? '').id;
      gewaehlt = true;
    }
    else if (k) {
      farben = Number(k.dataset.farben) as Druckerwahl['farben'];
      if (!duesenGewaehlt) duesen = duesenVorgabe(farben);
    } else if (a) {
      duesen = a.dataset.duesen as Aufteilung;
      duesenGewaehlt = true;
    } else return;
    zeigen();
  });
  const antwort = fenster('Dein Drucker', inhalt, [{ text: 'Fertig', wert: 'ja', haupt: true }]);
  zeigen();
  if ((await antwort) !== 'ja' || !gewaehlt) return false;
  {
    const neu = id !== drucker.drucker;
    const neueDuesen = duesen !== drucker.duesen;
    drucker = { drucker: id, farben, duesen };
    try {
      localStorage.setItem(DRUCKER_SPEICHER, JSON.stringify(drucker));
    } catch {
      /* nur für diese Sitzung */
    }
    scanWahl.anzahl = drucker.farben;
    druckerZeigen();
    if (neu) await druckerWechseln();
    else if (neueDuesen) await druckerAnKern().catch(() => null);
  }
  return true;
}

/** Neuer Drucker: Rechenkern umstellen, ein geöffnetes Modell auf die neue Platte legen */
async function druckerWechseln() {
  let info = null;
  try {
    info = await druckerAnKern();
  } catch (e) {
    meldung(String(e instanceof Error ? e.message : e));
    return;
  }
  if (!info || !modell) return;
  const [b, t] = modell.kopf.bett;
  if (b === info.bett[0] && t === info.bett[1]) return;
  await modellAendern(
    'Lege auf die neue Platte …',
    () => platteAnpassen(),
    (name) => gutMelden(`Jetzt für den ${name}: Platte ${zahlMm(info.bett[0])} × ${zahlMm(info.bett[1])} mm. „Zurück“ legt das Modell zurück, der Drucker bleibt.`),
    false,
  );
}

$('drucker-knopf').addEventListener('click', () => void druckerWaehlen());

// ------------------------------------------------------------ Tooltips mit Bild (Werkzeuge)

{
  const tipp = document.createElement('div');
  tipp.className = 'tipp';
  tipp.hidden = true;
  document.body.appendChild(tipp);
  document.querySelectorAll<HTMLButtonElement>('#werkzeug-reihe [data-werkzeug]').forEach((b) => {
    const w = b.dataset.werkzeug!;
    const text = b.title;
    b.removeAttribute('title');
    b.addEventListener('mouseenter', () => {
      const bild = TIPP_BILD[w];
      // „Pinsel (B), …“: die Taste als kleines Schild
      // „Pinsel (B): Satz“ → Kopf, Taste als kleines Schild, Satz
      const m = text.match(/^([^(:]*?)\s*\(([A-Z]|Esc)\):?\s*(.*)$/);
      const [kopf, taste, rest] = m ? [m[1], m[2], m[3].charAt(0).toUpperCase() + m[3].slice(1) + '.'] : [b.innerText.trim(), '', text];
      tipp.innerHTML = `<div class="tipp-kopf"><b>${escape(kopf)}</b>${taste ? `<kbd>${taste}</kbd>` : ''}</div>
        ${rest ? `<div class="tipp-text">${escape(rest)}</div>` : ''}
        ${bild ? `<div class="tipp-bild">${bild[0]}${TIPP_PFEIL}${bild[1]}</div><div class="tipp-unter"><span>vorher</span><span>nachher</span></div>` : ''}`;
      const r = b.getBoundingClientRect();
      const leiste = (document.querySelector('.optionen') as HTMLElement).getBoundingClientRect();
      tipp.style.left = `${leiste.right + 10}px`;
      tipp.style.top = `${Math.max(8, Math.min(r.top - 10, window.innerHeight - 260))}px`;
      tipp.hidden = false;
    });
    b.addEventListener('mouseleave', () => (tipp.hidden = true));
    b.addEventListener('click', () => (tipp.hidden = true));
  });
}

// ------------------------------------------------------------ Vor dem Speichern

/** Druckeinstellungen für diese Datei schon gefragt (nur Bambu-Projekte bringen eigene mit) */
let einstellungenGefragt = true;

/**
 * Vor dem Speichern: bei Bambu-Projekten einmal fragen, welche Druckeinstellungen gelten, und nach
 * Mini-Inseln suchen (zu kleine Farbflächen). false = nicht speichern.
 */
async function vorDemSpeichern(): Promise<boolean> {
  if (!modell) return false;
  if (!einstellungenGefragt) {
    const wahl = await fenster(
      'Welche Druckeinstellungen?',
      '<div class="satz">Die Datei bringt eigene Druckeinstellungen vom Ersteller mit (Schichthöhe, Wände, Stützen). Die Farben kommen in jedem Fall aus Spoolpop.</div>',
      [
        { text: 'Meine Grundeinstellungen', wert: 'grund' },
        { text: 'Die aus der Datei', wert: 'datei', haupt: true },
      ],
    );
    if (!wahl) return false;
    $<HTMLSelectElement>('einstellungen').value = wahl;
    einstellungenGefragt = true;
    einstellungsTextZeigen();
  }
  inselnPruefen();
  const n = inseln?.length ?? 0;
  if (n === 0) {
    inselnVergessen();
    return true;
  }
  const wahl = await fenster(
    n === 1 ? 'Eine winzige Farbstelle' : `${zahl(n)} winzige Farbstellen`,
    `<div class="satz">${n === 1 ? 'Eine Stelle ist' : `${zahl(n)} Stellen sind`} so klein oder so dünn, dass der Drucker sie weglässt oder Fäden zieht. Sie sind im Modell rot markiert.</div>`,
    [
      { text: 'Erst ansehen', wert: 'ansehen' },
      { text: 'So speichern', wert: 'so' },
      { text: 'Nachbarfarbe geben und speichern', wert: 'beheben', haupt: true },
    ],
  );
  if (wahl === 'beheben') {
    inselnBeheben();
    inselnVergessen();
    return true;
  }
  if (wahl === 'so') {
    inselnVergessen();
    return true;
  }
  return false;
}

// ------------------------------------------------------------ Einfach-Modus
/** Leisten fest oder von selbst ausblenden (unten gesetzt, hängt am Modus) */
let leistenAnwenden = () => {};
// Fünf Aufgaben mit je drei großen Knöpfen (Öffnen, Reparieren, Färben, Formen, Trennen).
// Darunter dieselben Einstellungen wie in der Werkstatt, nur ohne Fachkram (data-nw).
// Alles geht mit Klicks, keine Taste nötig.

type Modus = 'einfach' | 'werkstatt';
type Aufgabe = 'oeffnen' | 'reparieren' | 'faerben' | 'formen' | 'trennen' | 'schichten';

interface Wahl {
  id: string;
  titel: string;
  symbol: SymbolName;
  /** Ein Satz, was jetzt zu tun ist */
  satz: string;
  /** Wird beim Klick ausgeführt; `bleibt`: die Wahl bleibt gewählt (Werkzeug), sonst einmalige Aktion */
  los: () => void;
  bleibt: boolean;
}

let modus: Modus = (() => {
  try {
    // Seit 0.9.17 gibt es nur noch eine Oberfläche (die frühere Werkstatt mit sechs Aufgaben).
    // Der Einfach-Code bleibt vorerst im Programm, wird aber nicht mehr eingeschaltet.
    return 'werkstatt' as Modus;
  } catch {
    return 'werkstatt' as Modus;
  }
})();
let aufgabe: Aufgabe = 'oeffnen';
let einfachWahl: string | null = null;
/** Eine Wahl stellt gerade ihr Werkzeug ein (dann nicht prüfen, ob es zur Wahl passt) */
let wahlStellt = false;
/** Papierkorb: der nächste Klick auf ein Stück löscht es */
let papierkorb = false;
/** Stücke, die im laufenden „Stück löschen“ schon weg sind (danach heißt der Knopf „Fertig“) */
let papierkorbZahl = 0;
/** Werkzeug, zu dem es nach „Stück löschen“ zurückgeht (z. B. Trennen), null = bleiben */
let papierkorbZurueck: WerkzeugWahl | null = null;

/** „Stück löschen“ beenden (Fertig, Esc, Doch nicht): zurück zum Werkzeug von vorher */
function papierkorbBeenden() {
  papierkorb = false;
  papierkorbZahl = 0;
  const zurueck = papierkorbZurueck;
  papierkorbZurueck = null;
  if (zurueck && modell) werkzeugWaehlen(zurueck);
  malOptionenZeigen();
}
/** Kaputte Stelle anmalen: Pinsel nimmt weg statt dazu */
let wegnehmen = false;
/** Größen je Wahl (mm), damit Anmalen und Kneten ihre eigene Größe behalten */
const einfachGroessen: Record<string, number> = { anmalen: 12 };

/** Laufende Reparatur: Vorschläge zur angemalten Stelle (Rechnung in vorschlaege.ts) */
interface LaufendeReparatur {
  box: THREE.Box3;
  r: Reparatur;
  bilder: Map<VorschlagArt, string>;
  /** Text und Anteil (0…1), solange noch gerechnet wird */
  sucht: { text: string; anteil: number } | null;
}
let reparatur: LaufendeReparatur | null = null;

const AUFGABEN_TITEL: Record<Aufgabe, string> = {
  oeffnen: 'Öffnen',
  reparieren: 'Reparieren',
  faerben: 'Färben',
  formen: 'Formen',
  trennen: 'Trennen',
  schichten: 'Schichten',
};

function wahlenFuer(a: Aufgabe): Wahl[] {
  switch (a) {
    case 'oeffnen':
      return [
        { id: 'modell', titel: 'Modell öffnen', symbol: 'oeffnen', satz: 'Eine fertige Figur öffnen, zum Beispiel von MakerWorld (3MF oder STL).', los: () => void oeffnenDialog(), bleibt: false },
        { id: 'scan', titel: 'Scan einlesen', symbol: 'scan', satz: 'Einen 3D-Scan vom Handy öffnen. Danach räumt Spoolpop ihn auf.', los: () => void scanDialog(), bleibt: false },
        { id: 'beispiel', titel: 'Beispiel ausprobieren', symbol: 'beispiel', satz: 'Ein Pilz mit ein paar Fehlern zum Üben.', los: () => void beispielOeffnen(), bleibt: false },
      ];
    case 'reparieren':
      return [
        {
          id: 'anmalen',
          titel: 'Kaputte Stelle anmalen',
          symbol: 'reparieren',
          satz: 'Male die kaputte Stelle an, ruhig etwas größer. Dann auf „Vorschläge zeigen“.',
          los: () => {
            werkzeugWaehlen('formen');
            maler.form.markieren = true;
            maler.e.umkehren = wegnehmen;
          },
          bleibt: true,
        },
        {
          id: 'glaetten',
          titel: 'Glätten',
          symbol: 'glaetten',
          satz: 'Mit gedrückter Maus über raue Stellen fahren, sie werden glatt.',
          los: () => {
            werkzeugWaehlen('formen');
            maler.form.e.art = 'glaetten';
          },
          bleibt: true,
        },
        {
          id: 'ausbessern',
          titel: 'Ausbessern',
          symbol: 'ausbessern',
          satz: 'Spoolpop sucht im ganzen Modell nach losen Krümeln, Löchern und Zacken und zeigt sie rot.',
          los: () => void putzenOeffnen(false, true),
          bleibt: true,
        },
      ];
    case 'faerben':
      return [
        {
          id: 'malen',
          titel: 'Malen',
          symbol: 'pinsel',
          satz: 'Farbe unten wählen und mit gedrückter Maus aufs Modell malen.',
          los: () => werkzeugWaehlen('pinsel'),
          bleibt: true,
        },
        {
          id: 'fuellen',
          titel: 'Füllen',
          symbol: 'fuellen',
          satz: 'Farbe wählen und auf eine Fläche klicken: Sie wird bis zur nächsten Kante gefärbt.',
          los: () => {
            werkzeugWaehlen('fuellen');
            maler.e.fuellArt = 'kante';
            malOptionenZeigen();
          },
          bleibt: true,
        },
        {
          id: 'radieren',
          titel: 'Radieren',
          symbol: 'radieren',
          satz: 'Mit gedrückter Maus über Farbe fahren, die Stelle bekommt wieder die Grundfarbe.',
          los: () => {
            werkzeugWaehlen('pinsel');
            maler.e.umkehren = true;
          },
          bleibt: true,
        },
      ];
    case 'formen':
      return [
        {
          id: 'kneten',
          titel: 'Kneten',
          symbol: 'kneten',
          satz: 'Mit gedrückter Maus über das Modell fahren: Ziehen holt Fläche heraus, Drücken drückt sie hinein.',
          los: () => {
            werkzeugWaehlen('formen');
            if (maler.form.e.art === 'greifen') maler.form.e.art = 'ziehen';
            maler.e.umkehren = kneten === 'druecken';
          },
          bleibt: true,
        },
        {
          id: 'dazu',
          titel: 'Form dazu',
          symbol: 'dazu',
          satz: 'Form wählen und aufs Modell oder auf die Platte klicken. Mit − und + die Größe ändern, dann „Hinzufügen“.',
          los: () => werkzeugWaehlen('koerper'),
          bleibt: true,
        },
        {
          id: 'groesse',
          titel: 'Größe',
          symbol: 'groesse',
          satz: 'Mit − und + wird das Modell größer oder kleiner, die Form bleibt gleich. Oder die Höhe eintippen oder an einem bunten Griff ziehen.',
          los: () => {
            werkzeugWaehlen('objekt');
            objektArt = 'groesse';
            // Im Einfach-Modus immer gleichmäßig, damit nichts verzerrt
            $<HTMLInputElement>('groesse-gleich').checked = true;
            auswahl = objekteJetzt.map((o) => o.nr);
            drehenZeigen();
          },
          bleibt: true,
        },
        {
          id: 'biegen',
          titel: 'Biegen',
          symbol: 'biegen',
          satz: 'Klick steckt eine Nadel ins Modell. Zieh an einer Nadel, das Modell biegt sich mit.',
          los: () => werkzeugWaehlen('biegen'),
          bleibt: true,
        },
      ];
    case 'trennen':
      return [
        {
          id: 'farbe',
          titel: 'Nach Farbe',
          symbol: 'teilen',
          satz: 'Klick auf eine Farbfläche: Sie wird ein eigenes Stück, das extra gedruckt wird.',
          los: () => werkzeugWaehlen('teilen'),
          bleibt: true,
        },
        {
          id: 'gerade',
          titel: 'Gerade',
          symbol: 'schneiden',
          satz: 'Klick aufs Modell zeigt dort einen waagerechten Schnitt. Verschieben, dann „Schneiden“.',
          los: () => {
            werkzeugWaehlen('schneiden');
            maler.e.schnittweise = 'gerade';
            malOptionenZeigen();
          },
          bleibt: true,
        },
        {
          id: 'duenn',
          titel: 'An der dünnsten Stelle',
          symbol: 'trennen',
          satz: 'Klick auf das Stück, das ab soll (Ohr, Kopf, Ast): Geschnitten wird an seiner dünnsten Stelle.',
          los: () => {
            werkzeugWaehlen('schneiden');
            maler.e.schnittweise = 'engstelle';
            malOptionenZeigen();
          },
          bleibt: true,
        },
      ];
    case 'schichten':
      return [
        {
          id: 'schichtansicht',
          titel: 'Ansehen',
          symbol: 'schichtblick',
          satz: 'So baut der Drucker dein Modell auf, Schicht für Schicht. Fahr mit der Maus darüber oder nimm den Regler: Jede Schicht zeigt ihre Farben.',
          los: () => werkzeugWaehlen('schichtblick'),
          bleibt: true,
        },
        {
          id: 'schichtfarbe',
          titel: 'Färben',
          symbol: 'ring',
          satz: 'Farbe wählen und aufs Modell klicken: Die Schichten dort werden rundherum gefärbt.',
          los: () => werkzeugWaehlen('ring'),
          bleibt: true,
        },
        {
          id: 'ohneams',
          titel: 'Ohne AMS',
          symbol: 'farbwechsel',
          satz: 'Für Drucker ohne AMS: Farbe wählen und aufs Modell klicken. Ab da wird alles bis oben in der Farbe gedruckt.',
          los: () => werkzeugWaehlen('farbwechsel'),
          bleibt: true,
        },
        {
          id: 'schichtschnitt',
          titel: 'Trennen',
          symbol: 'schichtschnitt',
          satz: 'Klick aufs Modell zeigt einen Schnitt genau zwischen zwei Schichten. Dann „Schneiden“.',
          los: () => werkzeugWaehlen('schichtschnitt'),
          bleibt: true,
        },
        {
          id: 'optimieren',
          titel: 'Optimieren',
          symbol: 'optimieren',
          satz: 'Macht zackige Farbränder gerade und spart Farbwechsel. Du siehst vorher, was sich ändert.',
          los: () => werkzeugWaehlen('optimieren'),
          bleibt: true,
        },
      ];
  }
}

/** Kneten: welche Art (Drücken = Ziehen nach innen) */
type Knete = 'ziehen' | 'druecken' | 'glaetten' | 'gummi';
let kneten: Knete = 'ziehen';
const KNETEN: { id: Knete; titel: string }[] = [
  { id: 'ziehen', titel: 'Ziehen' },
  { id: 'druecken', titel: 'Drücken' },
  { id: 'glaetten', titel: 'Glätten' },
  { id: 'gummi', titel: 'Gummi' },
];

function modusSetzen(m: Modus) {
  reparierenVerlassen();
  wahlVerlassen();
  modus = m;
  try {
    localStorage.setItem('fw-modus', m);
  } catch {
    /* ohne Speicher nur für diese Sitzung */
  }
  if (m === 'werkstatt') {
    // Einfach-Besonderheiten zurücksetzen, die Werkstatt zeigt alles wie gewohnt
    maler.form.markieren = false;
    maler.e.umkehren = false;
    papierkorb = false;
    papierkorbZahl = 0;
    papierkorbZurueck = null;
    einfachWahl = null;
  } else {
    werkzeugWaehlen('ansicht');
  }
  bereichAufraeumen();
  leistenAnwenden();
  malOptionenZeigen();
  knoepfeZeigen();
}

/** Größe der gewählten Wahl merken, bevor eine andere kommt */
function groesseMerken() {
  if (!einfachWahl) return;
  const w = maler.e.werkzeug;
  if (w === 'formen') einfachGroessen[einfachWahl] = maler.form.e.groesse;
}

function aufgabeWaehlen(a: Aufgabe) {
  if (a !== 'oeffnen' && !modell) return;
  wahlVerlassen();
  aufgabe = a;
  einfachWahl = null;
  werkzeugWaehlen('ansicht');
  // Gleich das Erste wählen, wenn es ein Werkzeug ist (spart einen Klick)
  const erste = wahlenFuer(a)[0];
  if (erste.bleibt && modell) wahlWaehlen(erste.id);
  else malOptionenZeigen();
}

/** Beim Verlassen einer Wahl: Reste aufräumen (angemalte Stelle, Vorschau, Papierkorb) */
function wahlVerlassen() {
  groesseMerken();
  papierkorb = false;
  papierkorbZahl = 0;
  papierkorbZurueck = null;
  const b = maler.bereich;
  if (einfachWahl === 'anmalen') {
    if (b.fuelltGerade) b.fuellVerwerfen();
    reparatur = null;
    if (b.da) b.aufheben();
  }
  if (einfachWahl === 'ausbessern') putzenSchliessen();
  if (modus === 'einfach') maler.lineal = false;
  maler.form.markieren = false;
  maler.e.umkehren = false;
}

function wahlWaehlen(id: string) {
  const w = wahlenFuer(aufgabe).find((x) => x.id === id);
  if (!w) return;
  if (!w.bleibt) {
    w.los();
    return;
  }
  if (!modell) return;
  if (einfachWahl !== id) wahlVerlassen();
  einfachWahl = id;
  // Während die Wahl ihr Werkzeug einstellt, passt es kurz noch nicht dazu
  wahlStellt = true;
  try {
    w.los();
  } finally {
    wahlStellt = false;
  }
  const g = einfachGroessen[id];
  if (g && maler.e.werkzeug === 'formen') maler.form.e.groesse = g;
  if (id === 'kneten') knetenSetzen(kneten);
  malOptionenZeigen();
}

// ---------- Werkstatt-Gruppe „Reparieren“: dieselben Wahlen wie im Einfach-Modus

/** `mitMarkierung`: die angemalte Stelle aus Schichten → Reparieren bleibt */
function reparierenOeffnen(mitMarkierung = false) {
  if (!modell || (werkstattReparieren && einfachWahl)) return;
  werkstattReparieren = true;
  aufgabe = 'reparieren';
  einfachWahl = null;
  // Eine Markierung aus „Auswählen und Trennen“ ist keine kaputte Stelle
  if (maler.bereich.da && !mitMarkierung) maler.bereich.stillAufheben();
  wahlWaehlen('anmalen');
}

function reparierenVerlassen() {
  if (!werkstattReparieren) return;
  // Zuerst den Schalter, damit Anzeigen beim Aufräumen nicht noch einmal hierher führen
  werkstattReparieren = false;
  wahlVerlassen();
  einfachWahl = null;
}

/** Kam ein Werkzeug ohne die Leiste dazu (z. B. Farbe rechts gewählt, Modell zu), wird „Reparieren“ verlassen */
function reparierenPruefen() {
  if (wahlStellt) return;
  const w = maler.e.werkzeug;
  if (!modell || modus !== 'werkstatt' || (w !== 'formen' && w !== 'ansicht') || maler.objekteZiehen) reparierenVerlassen();
}

function knetenSetzen(k: Knete) {
  kneten = k;
  maler.form.e.art = k === 'druecken' ? 'ziehen' : k;
  maler.e.umkehren = k === 'druecken';
}

/** Größe des aktuellen Pinsels ändern (−/+) */
function groesseAendern(mehr: boolean) {
  const f = mehr ? 1.25 : 1 / 1.25;
  const w = maler.e.werkzeug;
  if (w === 'koerper') {
    maler.koerper.skalieren(mehr ? 1.15 : 1 / 1.15);
    koerperOptionenZeigen();
    return;
  }
  if (w === 'formen') {
    const fe = maler.form.e;
    fe.groesse = Math.round(Math.min(FORM_MAX, Math.max(FORM_MIN, fe.groesse * f)) * 10) / 10;
  } else {
    maler.e.groesse = Math.round(Math.min(GROESSE_MAX, Math.max(GROESSE_MIN, maler.e.groesse * f)) * 10) / 10;
  }
  malOptionenZeigen();
}

function groesseText(): string | null {
  const w = maler.e.werkzeug;
  if (w === 'formen') return mm(maler.form.e.groesse);
  if (w === 'pinsel') return mm(maler.e.groesse);
  if (w === 'koerper') return '';
  return null;
}

async function scanDialog() {
  if (!inTauri) {
    meldung('Im Browser-Testmodus bitte ?datei=/pfad/zum/scan.glb verwenden.');
    return;
  }
  const pfad = await dateiWaehlen('scan');
  if (pfad) await oeffnen(pfad);
}

const PILZ_TEXT = 'Das ist ein Pilz zum Üben. Er hat eine Delle im Hut, ein kleines Loch, einen Zacken und einen Krümel daneben. Probier „Reparieren“!';

async function beispielOeffnen(still = false) {
  try {
    await oeffnen(await beispielAblegen());
    if (modell && !still) gutMelden(PILZ_TEXT);
  } catch (e) {
    meldung(String(e instanceof Error ? e.message : e));
  }
}

// ---------- Reparieren: Vorschläge zur angemalten Stelle

/** Box der angemalten Stelle (in Koordinaten der Szene, also mit Lage des Teils) */
function bereichBox(): THREE.Box3 | null {
  const b = maler.bereich;
  if (!b.tb) return null;
  const f = maler.form.formungFuer(b.tb);
  const e = ansicht.eintragFuer(b.tb);
  if (!e) return null;
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (let d = 0; d < f.nD; d++) {
    if (!f.maske[d]) continue;
    for (let k = 0; k < 3; k++) {
      const i = f.idx[d * 3 + k];
      box.expandByPoint(v.set(f.pos[i * 3], f.pos[i * 3 + 1], f.pos[i * 3 + 2]));
    }
  }
  return box.isEmpty() ? null : box.translate(e.pick.position);
}

/** So viel größer als die Stelle ist der Ausschnitt auf dem Bildchen */
const BILD_AUSSCHNITT = 1.6;

/** Bildchen der Stelle, so wie sie gerade zu sehen ist (ohne Zeiger und Markierung) */
function bildchen(box: THREE.Box3): string {
  // Die Kamera rückt kurz vor die Stelle und so weit zurück, dass ringsum noch etwas zu sehen ist
  const kamera = ansicht.kamera;
  const standort = kamera.position.clone();
  const { rechts, oben, blick } = ansicht.kameraAchsenLokal();
  const weg = box.getCenter(new THREE.Vector3()).sub(ansicht.kameraLokal());
  const halb = Math.tan((kamera.fov * Math.PI) / 360) * Math.min(1, kamera.aspect);
  const abstand = Math.max(weg.dot(blick), (BILD_AUSSCHNITT * box.getSize(new THREE.Vector3()).length()) / 2 / halb);
  kamera.translateX(weg.dot(rechts));
  kamera.translateY(weg.dot(oben));
  kamera.translateZ(abstand - weg.dot(blick));
  ansicht.hilfenZeigen(false);
  ansicht.zeichnen();
  const leinwand = ansicht.leinwand;
  const r = leinwand.getBoundingClientRect();
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (let i = 0; i < 8; i++) {
    const p = ansicht.aufBildschirm(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const seite = Math.min(r.width, r.height, Math.max(60, Math.max(x1 - x0, y1 - y0) * BILD_AUSSCHNITT));
  const mx = (x0 + x1) / 2 - r.left;
  const my = (y0 + y1) / 2 - r.top;
  const sx = leinwand.width / r.width;
  const sy = leinwand.height / r.height;
  const c = document.createElement('canvas');
  c.width = c.height = 168;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1b1e24';
  g.fillRect(0, 0, 168, 168);
  g.drawImage(leinwand, (mx - seite / 2) * sx, (my - seite / 2) * sy, seite * sx, seite * sy, 0, 0, 168, 168);
  kamera.position.copy(standort);
  ansicht.hilfenZeigen(true);
  ansicht.zeichnen();
  return c.toDataURL('image/png');
}

const pause = () => new Promise<void>((weiter) => requestAnimationFrame(() => setTimeout(weiter, 0)));

/** „Vorschläge zeigen“: erkennen, was kaputt ist, und bis zu vier passende Reparaturen als Bildchen zeigen */
async function vorschlaegeRechnen(anlass: Anlass | null = null) {
  const b = maler.bereich;
  if (!b.da || b.fuelltGerade || beschaeftigt) return;
  const box = bereichBox();
  if (!box) return;
  meldung(null);
  const rechnung = b.reparaturBeginnen({ grenzen: schichtGrenzen, bei: (z) => maler.schichtBei(z).nr, zahl: schichtZahl(ansicht.modellHoehe()) }, anlass);
  if (!rechnung) return;
  const l: LaufendeReparatur = { box, r: rechnung, bilder: new Map(), sucht: { text: 'Ich sehe mir die Stelle an …', anteil: 0 } };
  reparatur = l;
  einfachZeigen();
  // Verworfen, übernommen oder weiter angemalt: dann gehört das Netz nicht mehr dieser Rechnung
  const gilt = () => reparatur === l && b.fuelltGerade;
  try {
    for (const s of rechnung.rechnen()) {
      if (s.art === 'bild') {
        b.reparaturAnzeigen(rechnung, s.a);
        // Gewachsene Stelle: der Ausschnitt der Bildchen wächst mit
        if (!l.bilder.size && rechnung.gewachsen) l.box = bereichBox() ?? l.box;
        l.bilder.set(s.vorschlag, bildchen(l.box));
      } else if (s.art === 'liste') {
        if (s.a) b.reparaturAnzeigen(rechnung, s.a);
        einfachZeigen();
      } else {
        const balken = l.sucht?.text === s.text ? document.querySelector<HTMLElement>('#einfach-unter .rep-fortschritt i') : null;
        l.sucht = { text: s.text, anteil: s.anteil };
        // Nur der Balken rückt weiter: die Bildchen nicht neu bauen, sonst geht ein Klick daneben
        if (balken) balken.style.width = `${Math.round(s.anteil * 100)}%`;
        else einfachZeigen();
        await pause();
        if (!gilt()) return;
      }
    }
  } catch (e) {
    console.error('[Spoolpop] Vorschläge:', e);
    rechnung.fehler = 'Beim Ausrechnen ist etwas schiefgegangen. Mal die Stelle etwas größer oder kleiner an und versuch es noch einmal.';
  }
  if (!gilt()) return;
  l.sucht = null;
  if (rechnung.fehler || !rechnung.kandidaten.length) {
    reparaturVerwerfen();
    meldung(rechnung.fehler ?? 'Für diese Stelle finde ich keine passende Reparatur. Mal sie etwas größer oder kleiner an und versuch es noch einmal.');
    return;
  }
  einfachZeigen();
}

function vorschlagWaehlen(art: VorschlagArt) {
  const l = reparatur;
  if (!l || !maler.bereich.fuelltGerade || art === l.r.gezeigt) return;
  const a = l.r.zeigen(art);
  if (typeof a === 'string') {
    reparaturVerwerfen();
    meldung(a);
    return;
  }
  maler.bereich.reparaturAnzeigen(l.r, a);
  einfachZeigen();
}

function reparaturUebernehmen() {
  if (!maler.bereich.fuelltGerade) return;
  maler.bereich.festmachen(true);
  reparatur = null;
  gutMelden('Repariert. „Zurück“ oben nimmt es wieder zurück.');
  malOptionenZeigen();
}

function reparaturVerwerfen() {
  maler.bereich.fuellVerwerfen();
  reparatur = null;
  malOptionenZeigen();
}

// ---------- Zeig's mir: runder (i)-Knopf

/**
 * Vorführungen: einen Fehler an der Stelle unter (x, y) hineinmachen, den das Werkzeug danach behebt
 * (ein Formen-Schritt, am Ende der Vorführung wieder zurückgenommen). `delle`, `rau` oder `zacken`.
 */
function fehlerMachen(art: string, x: number, y: number): boolean {
  const t = ansicht.treffer(x, y);
  if (!t || beschaeftigt) return false;
  const tb = t.e.tb;
  const f = maler.form.formungFuer(tb);
  if (t.e.form !== f || t.e.formPuffer !== f.puffer) ansicht.formVerbinden(t.e, f);
  const groesse = ansicht.alleBox().getSize(new THREE.Vector3()).length() || 50;
  const m: [number, number, number] = [t.punkt.x, t.punkt.y, t.punkt.z];
  const a: Aenderung = { dreiecke: new Set(), topologie: false };
  const dazu = (b: Aenderung) => {
    for (const d of b.dreiecke) a.dreiecke.add(d);
    a.topologie ||= b.topologie;
  };
  f.zugBeginnen();
  if (art === 'zacken') {
    const v = f.naechsterPunkt(m);
    if (v >= 0) dazu(f.zackeMachen(v, groesse * 0.05));
  } else if (art === 'delle' || art === 'beule') {
    const r = groesse * 0.07;
    dazu(f.ziehen(f.ecken(t.d), m, r, (art === 'delle' ? -r : r) * 0.45));
  } else {
    // Rau: jeder Punkt um die Stelle springt ein Stück nach außen oder innen
    dazu(f.rauMachen(f.ecken(t.d), m, groesse * 0.06, groesse * 0.005));
  }
  ansicht.formAktualisieren(t.e, f, a);
  const r = f.zugBeenden();
  ansicht.suchbaumFertig(t.e);
  if (!r) return false;
  verlauf.formGeaendert(tb, r.vorher, r.nachher);
  tb.formStand++;
  maler.form.dienste.geformt(tb);
  knoepfeZeigen();
  return true;
}

/** Vorführungen: Zustand vorbereiten, den das Drehbuch braucht */
function vorfuehrEinstellen(was: string) {
  if (was === 'putzen-zu') putzenSchliessen();
  else if (was === 'meldung-weg') meldung(null);
  else if (was === 'pinsel') {
    // „Nach Farbe“: erst etwas Farbe aufmalen (nur der Pinsel des Malers, Gruppe und Knöpfe bleiben)
    maler.werkzeugWaehlen('pinsel');
    maler.e.umkehren = false;
  }
}

function infoKnopf(id: string): HTMLSpanElement {
  const i = document.createElement('span');
  i.className = 'zeig-info';
  i.dataset.zeig = id;
  i.title = `Zeig's mir: ${zeigTitel(id)}`;
  i.textContent = 'i';
  return i;
}

// Vor allen anderen Klicks: der (i)-Knopf sitzt im Werkzeug-Knopf, der soll nicht selbst reagieren
document.addEventListener(
  'click',
  (e) => {
    const i = (e.target as HTMLElement).closest<HTMLElement>('[data-zeig]');
    if (!i) return;
    e.preventDefault();
    e.stopPropagation();
    const quelle = i.classList.contains('zeig-info') ? i.parentElement : null;
    void vorfuehrung.starten(i.dataset.zeig!, quelle);
  },
  true,
);

// ---------- Anzeige

let einfachSchluessel = '';

function einfachZeigen() {
  const einfach = modus === 'einfach';
  document.body.classList.toggle('einfach', einfach);
  document.body.classList.toggle('reparieren-feld', !einfach && werkstattReparieren);
  document.querySelectorAll<HTMLButtonElement>('[data-modus]').forEach((k) => k.classList.toggle('an', k.dataset.modus === modus));
  $('bambu-text').textContent = einfach ? 'Drucken' : 'In Bambu Studio öffnen';
  document.querySelectorAll<HTMLButtonElement>('[data-aufgabe]').forEach((k) => {
    k.classList.toggle('an', k.dataset.aufgabe === aufgabe);
    k.disabled = k.dataset.aufgabe !== 'oeffnen' && !modell;
  });
  farbeSetzen();
  if (!einfach && !werkstattReparieren) {
    ansicht.bereichVerstecken(srGrau);
    return;
  }
  const b = maler.bereich;
  if (reparatur && !b.fuelltGerade) reparatur = null;
  ansicht.bereichVerstecken(reparatur !== null || srGrau, !!reparatur?.r.gewachsen);
  // Die gewählte Wahl passt nicht mehr zum Werkzeug (z. B. Esc): Wahl lösen
  if (einfachWahl && !papierkorb && !wahlStellt) {
    const w = maler.e.werkzeug;
    const passt: Record<string, boolean> = {
      anmalen: w === 'formen' && maler.form.markieren,
      glaetten: w === 'formen' && !maler.form.markieren,
      ausbessern: true,
      malen: w === 'pinsel' && !maler.e.umkehren,
      radieren: w === 'pinsel' && maler.e.umkehren,
      fuellen: w === 'fuellen',
      kneten: w === 'formen' && !maler.form.markieren,
      dazu: w === 'koerper',
      groesse: aktivesWerkzeug() === 'objekt',
      biegen: w === 'biegen',
      farbe: w === 'teilen',
      gerade: w === 'schneiden' && maler.e.schnittweise === 'gerade',
      duenn: w === 'schneiden' && maler.e.schnittweise === 'engstelle',
      schichtansicht: aktivesWerkzeug() === 'schichtblick',
      schichtfarbe: w === 'ring' && !maler.e.abHier,
      ohneams: w === 'ring' && maler.e.abHier,
      schichtschnitt: aktivesWerkzeug() === 'schichtschnitt',
      optimieren: aktivesWerkzeug() === 'optimieren',
    };
    if (passt[einfachWahl] === false) {
      maler.form.markieren = false;
      einfachWahl = null;
    }
  }
  const wahlen = wahlenFuer(aufgabe);
  const gewaehlt = wahlen.find((w) => w.id === einfachWahl) ?? null;
  // Nur neu bauen, wenn sich etwas Sichtbares geändert hat (sonst flackern Knöpfe unter der Maus)
  const r = reparatur;
  const schluessel = JSON.stringify([
    modus,
    aufgabe,
    einfachWahl,
    !!putzen,
    !!modell,
    papierkorb,
    wegnehmen,
    mitStiften,
    ansicht.mehrteilig,
    frischAusgelegt(),
    teilenErgebnis?.art ?? null,
    kneten,
    maler.e.filament,
    maler.lineal,
    groesseText(),
    b.da,
    r && [r.r.kandidaten.map((k) => k.art).join(), r.r.gezeigt, r.sucht],
    modell?.kopf.filamente.map((f) => f.farbe).join(),
    maler.e.werkzeug === 'koerper' && !!maler.koerper.ort,
    einfachWahl === 'groesse' ? [gewaehlte().join(), auswahlMasse(gewaehlte())?.groesse.map((v) => v.toFixed(1)).join()] : null,
  ]);
  if (schluessel === einfachSchluessel) return;
  einfachSchluessel = schluessel;

  $('einfach-titel').textContent = AUFGABEN_TITEL[aufgabe];
  const feld = $('einfach-wahlen');
  feld.innerHTML = '';
  for (const w of wahlen) {
    const k = document.createElement('button');
    k.className = 'wahl' + (w.id === einfachWahl ? ' an' : '');
    k.dataset.wahl = w.id;
    k.disabled = aufgabe !== 'oeffnen' && !modell;
    k.title = w.satz;
    k.append(symbol(w.symbol, 26));
    const t = document.createElement('span');
    t.textContent = w.titel;
    k.append(t);
    const z = WAHL_ZEIG[w.id];
    if (z && zeigbar(z)) k.append(infoKnopf(z));
    feld.append(k);
  }

  let satz: string;
  if (papierkorb) satz = 'Klick auf jedes Stück, das weg soll. „Zurück“ holt es wieder, „Fertig“ oder Esc beendet.';
  else if (r?.sucht) satz = r.sucht.text;
  else if (r) satz = 'Klick auf das Bild, das am besten aussieht. Dann „Übernehmen“.';
  else if (gewaehlt) satz = gewaehlt.satz;
  else if (aufgabe === 'oeffnen' && modell) satz = 'Das Modell ist offen. Wähle links, was du machen möchtest.';
  else if (aufgabe === 'oeffnen') satz = 'Womit möchtest du anfangen?';
  else satz = 'Wähle oben, was du machen möchtest.';
  if (einfachWahl === 'anmalen' && b.da && !r) satz = 'Die markierte Stelle wird repariert. Weiter anmalen oder „Vorschläge zeigen“.';
  $('einfach-satz').textContent = satz;

  const unter = $('einfach-unter');
  unter.innerHTML = '';
  const knopf = (text: string, tat: string, opt: { p?: boolean; sym?: SymbolName; an?: boolean; aus?: boolean; titel?: string; halb?: boolean } = {}) => {
    const k = document.createElement('button');
    k.className = 'knopf' + (opt.p ? ' p' : '') + (opt.an ? ' an' : '') + (opt.halb ? ' halb' : '');
    k.dataset.tat = tat;
    if (opt.titel) k.title = opt.titel;
    if (opt.aus) k.disabled = true;
    if (opt.sym) k.append(symbol(opt.sym, 18));
    if (text) k.append(document.createTextNode(text));
    unter.append(k);
    return k;
  };
  const reihe = () => {
    const d = document.createElement('div');
    d.className = 'trenner';
    unter.append(d);
  };
  // Größe −/+
  const g = groesseText();
  const groesse = () => {
    if (g === null) return;
    const box = document.createElement('div');
    box.className = 'groesse';
    const minus = document.createElement('button');
    minus.className = 'knopf rund';
    minus.dataset.tat = 'kleiner';
    minus.title = 'Kleiner';
    minus.append(symbol('kleiner', 18));
    const plus = document.createElement('button');
    plus.className = 'knopf rund';
    plus.dataset.tat = 'groesser';
    plus.title = 'Größer';
    plus.append(symbol('groesser', 18));
    const text = document.createElement('span');
    text.textContent = g ? `Größe ${g}` : 'Größe';
    box.append(minus, text, plus);
    unter.append(box);
  };
  // Lineal an/aus (gerade Striche)
  const linealKnopf = () => {
    knopf(maler.lineal ? 'Lineal an' : 'Lineal', 'lineal', { sym: 'lineal', an: maler.lineal, titel: 'Gerade Striche: drücken, ziehen, loslassen' });
  };
  // Farben zum Anklicken
  const farben = () => {
    if (!modell) return;
    const box = document.createElement('div');
    box.className = 'farben';
    // Die Farben im Modell und die gewählte; alle anderen stehen rechts in der Palette
    const flaeche = ansicht.statistik().flaeche;
    modell.kopf.filamente.forEach((f, i) => {
      if (!((flaeche[i] ?? 0) > 0) && maler.e.filament !== i + 1) return;
      const k = document.createElement('button');
      k.className = 'farbe' + (maler.e.filament === i + 1 ? ' an' : '');
      k.dataset.filament = String(i + 1);
      k.style.background = f.farbe;
      k.title = filamentAnzeigename(f);
      box.append(k);
    });
    unter.append(box);
    const tipp = document.createElement('div');
    tipp.className = 'klein-hinweis';
    tipp.textContent = 'Weitere Farben rechts in der Palette.';
    unter.append(tipp);
  };

  if (einfachWahl === 'anmalen') {
    if (r) {
      const liste = r.r.kandidaten;
      if (r.r.befund && liste.length) {
        const z = document.createElement('div');
        z.className = 'erkannt';
        z.id = 'erkannt';
        z.textContent = befundSatz(r.r.befund);
        unter.append(z);
        if (r.r.randSatz) {
          const t = document.createElement('div');
          t.className = 'klein-hinweis';
          t.id = 'rand-satz';
          t.textContent = r.r.randSatz;
          unter.append(t);
        }
      }
      if (r.sucht) {
        const z = document.createElement('div');
        z.className = 'rep-fortschritt';
        const innen = document.createElement('i');
        innen.style.width = `${Math.round(r.sucht.anteil * 100)}%`;
        z.append(innen);
        unter.append(z);
      }
      if (liste.length) {
        const kacheln = document.createElement('div');
        kacheln.className = 'vorschlaege';
        liste.forEach((v, i) => {
          const k = document.createElement('button');
          k.className = 'vorschlag' + (v.art === r.r.gezeigt ? ' an' : '') + (i === 0 && r.r.sicherEmpfohlen ? ' empfohlen' : '');
          k.dataset.vorschlag = v.art;
          k.title = `${v.titel}: ${v.grund}`;
          const img = document.createElement('img');
          img.src = r.bilder.get(v.art) ?? '';
          img.alt = v.titel;
          const t = document.createElement('b');
          t.textContent = v.titel;
          const g = document.createElement('small');
          g.textContent = v.grund;
          k.append(img, t, g);
          if (i === 0 && r.r.sicherEmpfohlen) {
            const e = document.createElement('i');
            e.className = 'marke';
            e.textContent = 'Empfohlen';
            k.append(e);
          }
          kacheln.append(k);
        });
        unter.append(kacheln);
        if (r.r.tipp) {
          const t = document.createElement('div');
          t.className = 'klein-hinweis';
          t.textContent = r.r.tipp;
          unter.append(t);
        }
        // Bleibt beim Scrollen unten in der Leiste stehen: so sind beide immer zu sehen
        const fest = document.createElement('div');
        fest.className = 'knopfreihe fest-unten';
        fest.append(knopf('Übernehmen', 'uebernehmen', { p: true, sym: 'ja', halb: true }), knopf('Verwerfen', 'verwerfen', { sym: 'nein', halb: true }));
        unter.append(fest);
      } else knopf('Abbrechen', 'verwerfen', { sym: 'nein' });
    } else {
      knopf('Vorschläge zeigen', 'vorschlaege', { p: true, sym: 'beispiel', aus: !b.da, titel: 'Erkennt, was kaputt ist, und zeigt bis zu vier passende Reparaturen' });
      reihe();
      knopf('Anmalen', 'anmalen-dazu', { sym: 'pinsel', an: !wegnehmen, halb: true, titel: 'Pinsel markiert die kaputte Stelle' });
      knopf('Radieren', 'anmalen-weg', { sym: 'radieren', an: wegnehmen, halb: true, titel: 'Radiert die Markierung wieder weg' });
      groesse();
      if (b.da) knopf('Alles neu', 'anmalen-neu', { sym: 'loeschen', titel: 'Die Markierung ganz entfernen' });
    }
  } else if (einfachWahl === 'glaetten') {
    groesse();
  } else if (einfachWahl === 'ausbessern') {
    if (!putzen) knopf('Noch einmal suchen', 'ausbessern', { sym: 'ausbessern' });
  } else if (einfachWahl === 'malen' || einfachWahl === 'fuellen' || einfachWahl === 'schichtfarbe' || einfachWahl === 'ohneams') {
    farben();
    if (einfachWahl === 'malen') {
      groesse();
      linealKnopf();
    }
  } else if (einfachWahl === 'radieren') {
    groesse();
    linealKnopf();
  } else if (einfachWahl === 'kneten') {
    const chips = document.createElement('div');
    chips.className = 'knopfreihe';
    for (const k of KNETEN) {
      const c = document.createElement('button');
      c.className = 'chip gross' + (k.id === kneten ? ' an' : '');
      c.dataset.knete = k.id;
      c.textContent = k.titel;
      chips.append(c);
    }
    unter.append(chips);
    groesse();
  } else if (einfachWahl === 'dazu') {
    groesse();
  } else if (einfachWahl === 'groesse') {
    const m = auswahlMasse(einfachGroesseObjekte());
    const box = document.createElement('div');
    box.className = 'groesse';
    const minus = document.createElement('button');
    minus.className = 'knopf rund';
    minus.dataset.tat = 'modell-kleiner';
    minus.title = '10 % kleiner';
    minus.append(symbol('kleiner', 18));
    const plus = document.createElement('button');
    plus.className = 'knopf rund';
    plus.dataset.tat = 'modell-groesser';
    plus.title = '10 % größer';
    plus.append(symbol('groesser', 18));
    const text = document.createElement('span');
    text.textContent = 'Größe';
    minus.disabled = plus.disabled = !m;
    box.append(minus, text, plus);
    unter.append(box);
    if (m) {
      const zeile = document.createElement('label');
      zeile.className = 'einfach-mass';
      zeile.innerHTML = `<span>Höhe</span><input type="text" inputmode="decimal" id="einfach-hoehe" value="${zahlFeld(m.groesse[2])}" /><span>mm</span>`;
      unter.append(zeile);
      const t = document.createElement('div');
      t.className = 'klein-hinweis';
      const [x, y, z] = m.groesse.map(zahlMm);
      const st = stifteBetroffen(einfachGroesseObjekte());
      t.textContent =
        `Jetzt ${x} × ${y} × ${z} mm (breit × tief × hoch).` +
        (st === 'alle' ? ' Stifte und Löcher wachsen mit. Am besten erst die Größe ändern, dann trennen.' : st === 'teilweise' ? ' Achtung: Nur ein Teil ist gewählt, Stifte und Löcher passen danach nicht mehr.' : '');
      unter.append(t);
    }
  } else if (aufgabe === 'trennen' && modell) {
    // Wie die Stücke nachher halten: Stift und Loch oder glatte Fläche zum Kleben
    knopf('Stecken', 'stecken', { sym: 'stecken', an: mitStiften, halb: true, titel: 'Stift und Loch an der Schnittfläche, die Stücke werden zusammengesteckt' });
    knopf('Kleben', 'kleben', { sym: 'kleben', an: !mitStiften, halb: true, titel: 'Glatte Schnittfläche, die Stücke werden zusammengeklebt' });
    reihe();
    // Zusammen ⇄ auf der Platte ausgelegt (jedes Stück flach hingelegt, wie es gedruckt wird)
    if (frischAusgelegt()) {
      knopf('Zusammensetzen', 'zusammen', { sym: 'zusammen', titel: 'Die Stücke wieder so zusammensetzen, wie sie getrennt wurden' });
      reihe();
    } else if (ansicht.mehrteilig) {
      const k = knopf('Auf die Platte legen', 'auslegen', { sym: 'auseinander', titel: 'Jedes Stück flach auf die Druckplatte legen, so wie es gedruckt wird' });
      k.classList.toggle('leuchtet', teilenErgebnis !== null && teilenErgebnis.art !== 'auslegen');
      reihe();
    }
    knopf(papierkorb ? (papierkorbZahl ? 'Fertig mit Löschen' : 'Doch nicht löschen') : 'Stück löschen', 'papierkorb', { sym: 'loeschen', an: papierkorb, titel: 'Danach auf jedes Stück klicken, das weg soll' });
  }
  if (aufgabe === 'trennen' && modell && !einfachWahl) {
    // ohne Werkzeug: trotzdem Löschen anbieten (oben schon), Auslegen steht im Bereich „Teilen“
  }
  unter.hidden = unter.childElementCount === 0;
}

/** Einfach „Größe“: die gewählten Objekte, sonst alle (dann sind auch alle gewählt) */
function einfachGroesseObjekte(): number[] {
  if (!gewaehlte().length) auswahl = objekteJetzt.map((o) => o.nr);
  return gewaehlte();
}

// Einfach „Größe“: Höhe eingetippt
$('einfach').addEventListener('change', (ev) => {
  const f = ev.target as HTMLInputElement;
  if (f.id !== 'einfach-hoehe') return;
  const m = auswahlMasse(einfachGroesseObjekte());
  const v = Number(f.value.trim().replace(',', '.'));
  if (!m || !Number.isFinite(v) || v <= 0) {
    einfachSchluessel = '';
    einfachZeigen();
    return;
  }
  const k = v / m.groesse[2];
  void objektSkalierenJetzt([k, k, k]);
});
$('einfach').addEventListener('keydown', (ev) => {
  const f = ev.target as HTMLInputElement;
  if (f.id === 'einfach-hoehe' && ev.key === 'Enter') f.blur();
});

// Klicks im Feld (ein Abnehmer für alle Knöpfe, sie werden ja immer wieder neu gebaut)
$('einfach').addEventListener('click', (ev) => {
  const ziel = (ev.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!ziel || ziel.disabled) return;
  ziel.blur();
  const d = ziel.dataset;
  if (d.wahl) wahlWaehlen(d.wahl);
  else if (d.filament) filamentWaehlen(Number(d.filament));
  else if (d.knete) {
    knetenSetzen(d.knete as Knete);
    malOptionenZeigen();
  } else if (d.vorschlag) vorschlagWaehlen(d.vorschlag as VorschlagArt);
  else
    switch (d.tat) {
      case 'kleiner':
      case 'groesser':
        groesseAendern(d.tat === 'groesser');
        break;
      case 'modell-kleiner':
      case 'modell-groesser': {
        einfachGroesseObjekte();
        const f = d.tat === 'modell-groesser' ? 1.1 : 1 / 1.1;
        void objektSkalierenJetzt([f, f, f], d.tat === 'modell-groesser' ? 'größer gemacht' : 'kleiner gemacht');
        break;
      }
      case 'vorschlaege':
        void vorschlaegeRechnen();
        break;
      case 'uebernehmen':
        reparaturUebernehmen();
        break;
      case 'verwerfen':
        reparaturVerwerfen();
        break;
      case 'anmalen-dazu':
      case 'anmalen-weg':
        wegnehmen = d.tat === 'anmalen-weg';
        maler.e.umkehren = wegnehmen;
        malOptionenZeigen();
        break;
      case 'lineal':
        maler.lineal = !maler.lineal;
        malOptionenZeigen();
        break;
      case 'anmalen-neu':
        maler.bereich.aufheben();
        malOptionenZeigen();
        break;
      case 'ausbessern':
        void putzenOeffnen(false, true);
        break;
      case 'auslegen':
        void zumDruckenAuslegen();
        break;
      case 'zusammen':
        void rueckgaengig();
        break;
      case 'stecken':
      case 'kleben':
        stifteSetzen(d.tat === 'stecken');
        break;
      case 'papierkorb':
        if (papierkorb) {
          papierkorbBeenden();
          break;
        }
        papierkorb = true;
        papierkorbZahl = 0;
        papierkorbZurueck = null;
        groesseMerken();
        einfachWahl = null;
        werkzeugWaehlen('ansicht');
        malOptionenZeigen();
        break;
    }
});

document.querySelectorAll<HTMLButtonElement>('[data-modus]').forEach((k) =>
  k.addEventListener('click', () => {
    k.blur();
    modusSetzen(k.dataset.modus === 'werkstatt' ? 'werkstatt' : 'einfach');
  }),
);
document.querySelectorAll<HTMLButtonElement>('[data-aufgabe]').forEach((k) =>
  k.addEventListener('click', () => {
    k.blur();
    aufgabeWaehlen(k.dataset.aufgabe as Aufgabe);
  }),
);
$('zurueck-oben').addEventListener('click', () => void rueckgaengig());
$('vor-oben').addEventListener('click', () => void wiederholen());
$('start-modell').addEventListener('click', () => void oeffnenDialog());
$('start-scan').addEventListener('click', () => void scanDialog());
$('start-beispiel').addEventListener('click', () => void beispielOeffnen());
$('start-rundgang').addEventListener('click', () => void rundgangStarten());

// Strich-Symbole statt Emoji
{
  const WERKZEUG_SYMBOL: Record<WerkzeugWahl, SymbolName> = {
    ansicht: 'ansicht',
    objekt: 'objekt',
    messen: 'messen',
    pinsel: 'pinsel',
    ring: 'ring',
    schichtblick: 'schichtblick',
    schichtschnitt: 'schichtschnitt',
    optimieren: 'optimieren',
    randglatt: 'glaetten',
    randgerade: 'schneiden',
    farbwechsel: 'farbwechsel',
    schichtreparatur: 'reparieren',
    fuellen: 'fuellen',
    pipette: 'pipette',
    teilen: 'teilen',
    schneiden: 'schneiden',
    formen: 'formen',
    bereich: 'bereich',
    koerper: 'koerper',
    biegen: 'biegen',
  };
  const AUFGABE_SYMBOL: Record<Aufgabe, SymbolName> = { oeffnen: 'oeffnen', reparieren: 'reparieren', faerben: 'faerben', formen: 'kneten', trennen: 'trennen', schichten: 'schichten' };
  document.querySelectorAll<HTMLButtonElement>('[data-werkzeug]').forEach((k) => {
    symbolSetzen(k, WERKZEUG_SYMBOL[k.dataset.werkzeug as WerkzeugWahl], 20);
    if (zeigbar(k.dataset.werkzeug!)) k.append(infoKnopf(k.dataset.werkzeug!));
  });
  const GRUPPE_SYMBOL: Record<LeistenGruppe, SymbolName> = { ansehen: 'ansehen', oeffnen: 'oeffnen', reparieren: 'reparieren', faerben: 'faerben', formen: 'kneten', trennen: 'trennen', drucken: 'drucken' };
  document.querySelectorAll<HTMLButtonElement>('[data-gruppe]').forEach((k) => symbolSetzen(k, GRUPPE_SYMBOL[k.dataset.gruppe as LeistenGruppe], 22));
  const AKTIONS_SYMBOL: Record<string, SymbolName> = { modell: 'oeffnen', scan: 'scan', beispiel: 'beispiel', rundgang: 'ansehen', drucker: 'drucken', pruefen: 'check', bambu: 'drucken' };
  document.querySelectorAll<HTMLButtonElement>('[data-aktion]').forEach((k) => symbolSetzen(k, AKTIONS_SYMBOL[k.dataset.aktion!], 20));
  document.querySelectorAll<HTMLButtonElement>('[data-aufgabe]').forEach((k) => symbolSetzen(k, AUFGABE_SYMBOL[k.dataset.aufgabe as Aufgabe], 22));
  symbolSetzen($('zurueck'), 'zurueck', 22);
  symbolSetzen($('vor'), 'vor', 22);
  symbolSetzen($('zurueck-oben'), 'zurueck', 18);
  symbolSetzen($('vor-oben'), 'vor', 18);
  // Werkstatt: Knöpfe für Tastenfunktionen und Tooltips der Spitzen und Kneten-Arten
  symbolSetzen($('bereich-punkt-zurueck'), 'zurueck', 16);
  symbolSetzen($('bereich-schliessen'), 'ja', 16);
  symbolSetzen($('bereich-abbrechen'), 'nein', 16);
  document.querySelectorAll<HTMLButtonElement>('[data-stempel]').forEach((k) => symbolSetzen(k, k.dataset.stempel as SymbolName, 16));
  symbolSetzen($('biegen-nadel-raus'), 'nadelRaus', 16);
  symbolSetzen($('drehpunkt-waehlen'), 'drehpunkt', 16);
  symbolSetzen($('objekt-loeschen'), 'loeschen', 18);
  document.querySelectorAll<HTMLButtonElement>('.stueck-loeschen').forEach((k) => symbolSetzen(k, 'loeschen', 16));
  symbolSetzen($('objekt-kopieren'), 'kopieren', 18);
  symbolSetzen($('objekt-zusammen'), 'zusammenfassen', 18);
  symbolSetzen($('objekt-auseinander'), 'zerlegen', 18);
  symbolSetzen($('objekt-verschmelzen'), 'verschmelzen', 18);
  symbolSetzen($('mess-neu'), 'messen', 14);
  symbolSetzen($('objekt-alle'), 'alle', 18);
  symbolSetzen($('objekte-anordnen'), 'anordnen', 14);
  const OBJEKTART_SYMBOL: Record<Objektart, SymbolName> = { schieben: 'verschieben', drehen: 'drehrechts', groesse: 'groesse' };
  document.querySelectorAll<HTMLButtonElement>('[data-objektart]').forEach((k) => symbolSetzen(k, OBJEKTART_SYMBOL[k.dataset.objektart as Objektart], 18));
  symbolSetzen($('bereich-faerben'), 'faerben', 24);
  symbolSetzen($('bereich-glaetten'), 'glaetten', 24);
  symbolSetzen($('bereich-darin-malen'), 'pinsel', 24);
  symbolSetzen($('lineal-knopf'), 'lineal', 16);
  symbolSetzen($('pipette-knopf'), 'pipette', 16);
  const AKTION_SYMBOL: Record<BereichAktion, SymbolName> = { fuellen: 'reparieren', heben: 'herausziehen', abtrennen: 'trennen' };
  document.querySelectorAll<HTMLButtonElement>('[data-bereich-aktion]').forEach((k) => symbolSetzen(k, AKTION_SYMBOL[k.dataset.bereichAktion as BereichAktion], 24));
  symbolSetzen($('bereich-feld-zurueck'), 'links', 18);
  symbolSetzen(document.querySelector('[data-drehen="links"]')!, 'drehlinks', 16);
  symbolSetzen(document.querySelector('[data-drehen="rechts"]')!, 'drehrechts', 16);
  symbolSetzen($('bereich-abtrennen'), 'trennen', 16);
  symbolSetzen($('bereich-umkehren'), 'tauschen', 16);
  symbolSetzen($('bereich-aufheben'), 'nein', 16);
  document.querySelectorAll<HTMLButtonElement>('[data-verbindung]').forEach((k) => symbolSetzen(k, k.dataset.verbindung as SymbolName, 16));
  $('entwurf-zuruecksetzen').replaceChildren(symbol('drehlinks', 14));
  for (const [k, n] of [['links', 'drehlinks'], ['rechts', 'drehrechts']] as const) {
    const b = document.querySelector(`[data-drehen="${k}"]`)!;
    b.replaceChildren(symbol(n, 14), ` ${k}`);
  }
  document.querySelectorAll<HTMLButtonElement>('[data-form]').forEach((k) => (k.title = FORM_HINWEIS[k.dataset.form as Pinselform]));
  document.querySelectorAll<HTMLButtonElement>('[data-formart]').forEach((k) => (k.title = FORMART_HINWEIS[k.dataset.formart as Formart]));
  $('bambu-symbol').append(symbol('drucken', 18));
  document.querySelectorAll<HTMLElement>('[data-symbol]').forEach((s) => s.append(symbol(s.dataset.symbol as SymbolName, 40)));
}

// ------------------------------------------------------------ Bedienung

$('oeffnen').addEventListener('click', oeffnenDialog);
$('oeffnen2').addEventListener('click', oeffnenDialog);
$('speichern').addEventListener('click', speichernDialog);
$('bambu').addEventListener('click', inBambu);
$('einstellungen').addEventListener('change', einstellungsTextZeigen);
einstellungsTextZeigen();

// ------------------------------------------------------------ Ansichtswürfel, 2D/3D, Fang

new Ansichtswuerfel($('wuerfel-platz'), ansicht);
$('start-ansicht').addEventListener('click', () => ansicht.blick('iso'));

function zweiDZeigen() {
  const an = ansicht.parallelAn;
  const k = $('zwei-d');
  k.textContent = an ? '2D' : '3D';
  k.classList.toggle('an', an);
  k.title = an
    ? '2D-Ansicht ohne Perspektive: Kanten bleiben parallel, wie in einer technischen Zeichnung. Klick oder Taste P: zurück zu 3D.'
    : '3D-Ansicht mit Perspektive. Klick oder Taste P: 2D-Ansicht ohne Perspektive (wie in CAD), gut zum genauen Setzen von Punkten mit dem Würfel (Vorne, Links, Oben …).';
}
function zweiDUmschalten() {
  ansicht.parallelSetzen(!ansicht.parallelAn);
  zweiDZeigen();
}
$('zwei-d').addEventListener('click', zweiDUmschalten);
zweiDZeigen();

const FANG_SPEICHER = 'fw-fang';
try {
  const gemerkt = JSON.parse(localStorage.getItem(FANG_SPEICHER) ?? 'null');
  if (gemerkt && typeof gemerkt === 'object') Object.assign(ansicht.fangWahl, gemerkt);
} catch {
  /* Standard */
}
function fangZeigen() {
  const w = ansicht.fangWahl;
  $('fang-knopf').classList.toggle('an', w.an);
  $('fang-knopf').textContent = w.an ? 'Einrasten an' : 'Einrasten aus';
  $<HTMLInputElement>('fang-ecken').checked = w.ecken;
  $<HTMLInputElement>('fang-kanten').checked = w.kanten;
  $<HTMLInputElement>('fang-flaeche').checked = w.flaeche;
  try {
    localStorage.setItem(FANG_SPEICHER, JSON.stringify(w));
  } catch {
    /* nur für diese Sitzung */
  }
}
function fangUmschalten() {
  ansicht.fangWahl.an = !ansicht.fangWahl.an;
  if (!ansicht.fangWahl.an) ansicht.fangZeigen(null);
  fangZeigen();
}
$('fang-knopf').addEventListener('click', fangUmschalten);
$('fang-menue-knopf').addEventListener('click', (e) => {
  e.stopPropagation();
  $('fang-menue').hidden = !$('fang-menue').hidden;
});
document.addEventListener('pointerdown', (e) => {
  if (!$('fang-menue').hidden && !(e.target as HTMLElement).closest('#fang-menue, #fang-menue-knopf')) $('fang-menue').hidden = true;
});
for (const [id, feld] of [
  ['fang-ecken', 'ecken'],
  ['fang-kanten', 'kanten'],
  ['fang-flaeche', 'flaeche'],
] as const) {
  $<HTMLInputElement>(id).addEventListener('change', (e) => {
    ansicht.fangWahl[feld] = (e.target as HTMLInputElement).checked;
    if (!ansicht.fangWahl.an) ansicht.fangWahl.an = true;
    fangZeigen();
  });
}
fangZeigen();
$<HTMLInputElement>('zeige-platte').addEventListener('change', (e) => ansicht.platteZeigen((e.target as HTMLInputElement).checked));
$('auseinander').addEventListener('input', (e) => {
  const v = Number((e.target as HTMLInputElement).value);
  $('auseinander-wert').textContent = `${v} %`;
  ansicht.auseinanderSetzen((v / 100) * 1.5);
  entwurf?.zeigen();
});
$<HTMLInputElement>('zeige-schichtlinien').checked = schichtlinien;
$<HTMLInputElement>('zeige-schichtlinien').addEventListener('change', (e) => {
  schichtlinien = (e.target as HTMLInputElement).checked;
  try {
    localStorage.setItem('fw-schichtlinien', schichtlinien ? '1' : '0');
  } catch {
    /* ohne Speicher gilt es bis zum Schließen */
  }
  schichtenZeigen();
});
$<HTMLInputElement>('zeige-kanten').addEventListener('change', (e) => {
  ansicht.kanten((e.target as HTMLInputElement).checked);
  if (modell) masseZeigen(ansicht.statistik());
  bereichOptionenZeigen();
});
$<HTMLSelectElement>('platte').addEventListener('change', (e) => {
  platteNr = Number((e.target as HTMLSelectElement).value);
  maler.zuruecksetzen();
  anzeigen();
  check.neuZeigen();
});
$('objekte').addEventListener('click', (e) => {
  const knopf = (e.target as HTMLElement).closest<HTMLElement>('.objekt');
  if (!knopf) return;
  const nr = Number(knopf.dataset.nr);
  ansicht.objektZeigen(nr);
  if (e.ctrlKey || e.shiftKey || e.metaKey) auswahl = auswahl.includes(nr) ? auswahl.filter((x) => x !== nr) : [...auswahl, nr];
  else auswahl = [nr];
  drehenZeigen();
});

const TASTEN_WERKZEUG: Record<string, WerkzeugWahl> = { b: 'pinsel', g: 'fuellen', o: 'objekt', l: 'messen', t: 'teilen', s: 'schneiden', m: 'formen', a: 'bereich', k: 'koerper', n: 'biegen' };

/** Tastenkürzel nur dort abfangen, wo nicht gerade getippt oder ausgewählt wird */
function tippt(ziel: EventTarget | null) {
  if (ziel instanceof HTMLSelectElement || ziel instanceof HTMLTextAreaElement) return true;
  return ziel instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'button'].includes(ziel.type);
}

// Nach einer Auswahl den Fokus abgeben, damit die Tastenkürzel gleich wieder gehen
document.addEventListener('change', (e) => {
  if (e.target instanceof HTMLSelectElement) e.target.blur();
});

window.addEventListener('keydown', (e) => {
  if (tippt(e.target)) return;
  // Während der Vorführung zählt nur Esc (hält sie an)
  if (vorfuehrung.laeuft) {
    e.preventDefault();
    if (e.key === 'Escape') vorfuehrung.stoppen();
    return;
  }
  const taste = e.key.toLowerCase();
  // Einfach-Modus: nur Strg+Z/Y/O/S, Esc, Enter und die Zahlen (Farben); alles andere per Knopf
  const durchgehen = /^(arrowup|arrowdown|pageup|pagedown)$/.test(taste) && (aktivesWerkzeug() === 'schichtblick' || (schichtRepAn && stapel.aktiv));
  if (modus === 'einfach' && !e.ctrlKey && taste !== 'escape' && taste !== 'enter' && !durchgehen && !/^[1-9]$/.test(taste)) return;
  if (e.ctrlKey && taste === 'o') {
    e.preventDefault();
    oeffnenDialog();
  } else if (e.ctrlKey && taste === 's') {
    e.preventDefault();
    speichernDialog();
  } else if (e.ctrlKey && (taste === 'y' || (taste === 'z' && e.shiftKey))) {
    e.preventDefault();
    wiederholen();
  } else if (e.ctrlKey && taste === 'z') {
    e.preventDefault();
    rueckgaengig();
  } else if (e.ctrlKey && taste === 'a' && modus === 'werkstatt' && modell) {
    // Alle Objekte auf der Platte wählen (Werkzeug Objekt)
    e.preventDefault();
    alleWaehlen();
  } else if (e.ctrlKey && taste === 'c' && modus === 'werkstatt' && aktivesWerkzeug() === 'objekt' && gewaehlte().length) {
    e.preventDefault();
    zwischenablage = gewaehlte();
    meldung('Gemerkt. Strg+V setzt eine Kopie daneben.');
  } else if (e.ctrlKey && taste === 'g' && modus === 'werkstatt' && aktivesWerkzeug() === 'objekt') {
    e.preventDefault();
    void (e.shiftKey ? auseinandernehmenJetzt() : zusammenfassenJetzt());
  } else if (e.ctrlKey && taste === 'v' && modus === 'werkstatt' && zwischenablage.length) {
    e.preventDefault();
    void kopierenJetzt(zwischenablage.filter((nr) => objekteJetzt.some((o) => o.nr === nr)));
  } else if (e.ctrlKey || e.altKey) {
    return;
  } else if (taste === 'f') {
    ansicht.einpassen();
  } else if (taste === 'e') {
    fangUmschalten();
  } else if (taste === 'p') {
    zweiDUmschalten();
  } else if (taste === 'escape') {
    ansicht.spurVergessen();
    maler.ringPunkteVergessen();
    if (papierkorb) {
      maler.drehpunktWaehlen = false;
      papierkorbBeenden();
    } else if (maler.drehpunktWaehlen) {
      maler.drehpunktWaehlen = false;
      malOptionenZeigen();
    } else if (maler.flachLegen) {
      maler.flachLegen = false;
      drehenZeigen();
    } else if (maler.e.werkzeug === 'biegen' && maler.biege.da) {
      maler.biege.verwerfen();
    } else if (maler.e.werkzeug === 'koerper' && maler.koerper.ort) {
      if (!maler.koerper.zuruecklegen()) maler.koerper.verwerfen();
    } else if (maler.bereich.hebtGerade) {
      maler.bereich.hebenVerwerfen();
      bereichOptionenZeigen();
    } else if (maler.bereich.fuelltGerade) {
      maler.bereich.fuellVerwerfen();
      bereichOptionenZeigen();
    } else if (maler.e.werkzeug === 'bereich' && bereichAktion !== null) {
      bereichAktion = null;
      bereichOptionenZeigen();
    } else if (maler.freiAn && !maler.frei.leer) {
      maler.frei.verwerfen();
    } else if (schichtRepAn && stapel.aktiv) {
      if (!stapel.zugAbbrechen()) void schichtRepZurueck();
    } else if (!maler.bereich.verwerfen() && !maler.abbrechen() && !entwurfVerwerfen() && !putzenSchliessen(true) && !scanSchliessen()) werkzeugWaehlen('ansicht');
  } else if (taste === 'enter' && maler.e.werkzeug === 'biegen' && maler.biege.da) {
    e.preventDefault();
    biegenUebernehmen();
  } else if (taste === 'enter' && maler.e.werkzeug === 'koerper' && maler.koerper.ort) {
    e.preventDefault();
    koerperHinzufuegenJetzt();
  } else if (taste === 'enter' && maler.e.werkzeug === 'bereich' && maler.bereich.entwurf) {
    e.preventDefault();
    maler.bereich.schliessen();
    bereichOptionenZeigen();
  } else if (taste === 'enter' && maler.bereich.fuelltGerade) {
    e.preventDefault();
    if (reparatur) {
      // Vorschläge: erst übernehmen, wenn einer da ist
      if (reparatur.r.kandidaten.length) reparaturUebernehmen();
      return;
    }
    maler.bereich.festmachen();
    bereichOptionenZeigen();
  } else if (taste === 'enter' && maler.bereich.hebtGerade) {
    e.preventDefault();
    maler.bereich.festmachen();
    bereichOptionenZeigen();
  } else if (taste === 'backspace' && maler.e.werkzeug === 'bereich') {
    e.preventDefault();
    maler.bereich.zurueck();
  } else if (taste === 'backspace' && maler.freiAn) {
    e.preventDefault();
    maler.frei.zurueck();
  } else if (taste === 'enter' && maler.freiAn && maler.frei.bereit) {
    e.preventDefault();
    void freiSchneidenJetzt();
  } else if (taste === 'enter' && entwurf) {
    e.preventDefault();
    entwurfAusfuehren();
  } else if (taste === 'enter' && schichtRepAn && stapel.aktiv && stapel.geaendert) {
    e.preventDefault();
    void schichtRepUebernehmen();
  } else if (taste === 'enter' && schichtRepAn && !stapel.aktiv && maler.bereich.da) {
    e.preventDefault();
    void schichtRepStarten();
  } else if ((taste === 'arrowup' || taste === 'arrowdown' || taste === 'pageup' || taste === 'pagedown') && schichtRepAn && stapel.aktiv) {
    e.preventDefault();
    stapel.waehlen(stapel.gewaehlt + (taste.endsWith('up') ? 1 : -1) * (taste.startsWith('page') ? 10 : 1));
  } else if ((taste === 'arrowup' || taste === 'arrowdown' || taste === 'pageup' || taste === 'pagedown') && aktivesWerkzeug() === 'schichtblick' && schichtenOffen()) {
    // Schichten durchgehen: eine Schicht, mit Bild hoch/runter zehn
    e.preventDefault();
    schichtSchritt((taste.endsWith('up') ? 1 : -1) * (taste.startsWith('page') ? 10 : 1));
  } else if (taste.startsWith('arrow') && maler.bereich.stempelGesetzt) {
    // Heile Stelle übertragen: Muster fein schieben (1 mm, mit Umschalt 0,25 mm)
    e.preventDefault();
    const s = e.shiftKey ? 0.25 : 1;
    maler.bereich.stempelSchieben(taste === 'arrowright' ? s : taste === 'arrowleft' ? -s : 0, taste === 'arrowup' ? s : taste === 'arrowdown' ? -s : 0);
  } else if (taste === 'delete') {
    e.preventDefault();
    if (aktivesWerkzeug() === 'objekt' && auswahl.length) void auswahlLoeschen();
    else teilLoeschenUnterMaus();
  } else if (/^[1-9]$/.test(taste)) {
    filamentWaehlen(Number(taste));
  } else if (TASTEN_WERKZEUG[taste]) {
    werkzeugWaehlen(TASTEN_WERKZEUG[taste]);
  }
});

// Rechtsklick-Menü des Browsers im Programm abschalten (rechte Maustaste verschiebt)
window.addEventListener('contextmenu', (e) => e.preventDefault());

beiAblegen(
  (pfade) => {
    if (pfade[0]) oeffnen(pfade[0]);
  },
  (an) => ($('ablage').hidden = !an),
);

beimSchliessen(async () => {
  if (ungespeichert() && !(await nachfragen('Die Bemalung ist noch nicht gespeichert. Trotzdem schließen?'))) return false;
  // Ordentlich geschlossen: die Sicherung braucht es nicht mehr
  await sicherungLoeschen().catch(() => {});
  return true;
});

// Erst den Drucker an den Rechenkern, dann die Startdatei laden (Platte und Startfarben je Drucker)
void druckerBereit.then(async () => {
  await abbruchErklaeren();
  if (await sicherungAnbieten()) return;
  const pfad = await startdatei();
  if (pfad) await oeffnen(pfad);
});
zuletztZeigen();
void zuletztUmziehen().catch((e) => console.warn('[Spoolpop] „Zuletzt geöffnet“ umziehen ging nicht:', e));

// ------------------------------------------------------------ Über Spoolpop (Version, Lizenzen)

const LOGO_HELL = new URL('./marke/spoolpop-logo.svg', import.meta.url).href;
const LOGO_DUNKEL = new URL('./marke/spoolpop-logo-weiss.svg', import.meta.url).href;
const NUNITO_LIZENZ = new URL('./marke/LIZENZ-Nunito-OFL.txt', import.meta.url).href;
/** Erzeugt mit werkzeuge/drittlizenzen.mjs, liegt in public/ und damit im Programm */
const DRITTLIZENZEN = '/DRITTLIZENZEN.txt';
/** Datenschutzerklärung von [SV], unverändert aus farb-werkstatt/DATENSCHUTZ.md */
const DATENSCHUTZ = '/DATENSCHUTZ.md';

async function ueberZeigen() {
  const hell = document.documentElement.dataset.thema === 'hell';
  const version = $('version').textContent ?? '';
  let ofl = 'SIL Open Font License 1.1, https://openfontlicense.org';
  try {
    ofl = await (await fetch(NUNITO_LIZENZ)).text();
  } catch {
    /* dann bleibt der kurze Hinweis */
  }
  const inhalt = document.createElement('div');
  inhalt.className = 'ueber';
  inhalt.innerHTML = `<img class="ueber-logo" src="${hell ? LOGO_HELL : LOGO_DUNKEL}" alt="spoolpop: Färben, Reparieren und Teilen für Bambu-Mehrfarbdruck" />
    <p class="ueber-version">Version ${escape(version)}</p>
    <p>3D-Modelle einfärben, reparieren und teilen und für den Mehrfarbdruck vorbereiten.</p>
    <p class="anbieter">Ein privates Hobbyprojekt von Christian Thonen · c@ht66.de<br>${__KI__ ? 'Kostenlos, ohne Gewähr. Spoolpop läuft auf deinem Rechner. Nur der KI-Zusatz schickt, wenn du ihn benutzt, deinen Text und Bilder an Anthropic (Claude) bzw. an das Spoolpop-KI-Relais.' : 'Kostenlos, ohne Gewähr. Spoolpop läuft komplett auf deinem Rechner und verschickt keine Daten.'.replace('Rechner', imWeb ? 'Gerät' : 'Rechner')}<br>Spoolpop steht in keiner Verbindung zu Bambu Lab. Bambu Lab, AMS, Bambu Studio und MakerWorld sind Marken ihrer Inhaber.</p>
    <p class="leise">© 2026 Werkstatt-Apps · früher „Tintiq“ und „Farb-Werkstatt“</p>
    <details class="datenschutz"><summary>Datenschutz</summary><div class="textseite">Wird geladen …</div></details>
    <div class="lizenzen">
      <h3>Verwendete freie Bausteine</h3>
      <ul>
        <li><b>Nunito</b> (Schrift), The Nunito Project Authors, SIL Open Font License 1.1</li>
        <li><b>DejaVu Sans Bold</b> (Schrift im Körper „Text“), Bitstream-Vera-Lizenz, DejaVu-Änderungen gemeinfrei</li>
        <li><b>Lucide</b> (Symbole), ISC-Lizenz</li>
        <li><b>Thorsten</b> (Stimme der Vorführungen „Zeig's mir“), Sprachdaten von Thorsten Müller, CC0 (gemeinfrei), gesprochen mit <b>Piper</b> (MIT-Lizenz)</li>
        <li><b>three.js</b> und <b>three-mesh-bvh</b> (3D-Darstellung), MIT-Lizenz</li>
        <li><b>Tauri</b> (Programmrahmen), MIT- oder Apache-2.0-Lizenz</li>
        <li>Rust-Bibliotheken <b>image</b>, <b>robust</b>, <b>roxmltree</b>, <b>serde</b>, <b>spade</b>, <b>zip</b> und weitere, unter MIT, Apache-2.0 oder ähnlich freien Lizenzen (einige Tauri-Bausteine unter MPL-2.0, unverändert); die vollständige Liste steht unten</li>
      </ul>
      <details><summary>Lizenztext Nunito (SIL Open Font License 1.1)</summary><pre>${escape(ofl)}</pre></details>
      <details><summary>Lizenztext DejaVu Sans</summary><pre>${escape(DEJAVU_SANS_BOLD.lizenz)}</pre></details>
      <details class="alle-lizenzen"><summary>Alle fremden Bausteine mit Lizenztexten</summary><pre>Wird geladen …</pre></details>
    </div>`;
  // Die volle Liste ist gut eine halbe Million Zeichen: erst laden, wenn jemand sie aufklappt
  const alle = inhalt.querySelector<HTMLDetailsElement>('.alle-lizenzen')!;
  alle.addEventListener('toggle', async () => {
    const pre = alle.querySelector('pre')!;
    if (!alle.open || pre.dataset.geladen) return;
    try {
      pre.textContent = await (await fetch(imWeb ? `.${DRITTLIZENZEN}` : DRITTLIZENZEN)).text();
      pre.dataset.geladen = '1';
    } catch {
      pre.textContent = 'Die Liste liegt im Programmordner nicht vor.';
    }
  });
  // Datenschutzerklärung: liegt im Programm (public/DATENSCHUTZ.md), geht also auch ohne Netz
  const ds = inhalt.querySelector<HTMLDetailsElement>('.datenschutz')!;
  ds.addEventListener('toggle', async () => {
    const feld = ds.querySelector<HTMLElement>('.textseite')!;
    if (!ds.open || feld.dataset.geladen) return;
    try {
      feld.innerHTML = textseiteHtml(await (await fetch(imWeb ? `.${DATENSCHUTZ}` : DATENSCHUTZ)).text());
      feld.dataset.geladen = '1';
    } catch {
      feld.textContent = 'Die Datenschutzerklärung liegt im Programmordner nicht vor.';
    }
  });
  const wahl = await fenster('Über Spoolpop', inhalt, [
    { text: 'Rundgang ansehen', wert: 'rundgang' },
    { text: 'Schließen', wert: 'zu', haupt: true },
  ]);
  if (wahl === 'rundgang') await rundgangStarten();
}

$('ueber-knopf').addEventListener('click', () => {
  $('ueber-knopf').blur();
  void ueberZeigen();
});

// ------------------------------------------------------------ Modell-Check

const check = new ModellCheck($('check'), $('check-knopf'), {
  teile: () => (modell ? bemalung : []),
  formStand: formJetzt,
  besetzt: () => {
    const b = maler.bereich;
    return beschaeftigt || !!optimiertRechnet || vorfuehrung.laeuft || putzen !== null || fensterFertig !== null || b.da || b.fuelltGerade || b.hebtGerade || maler.biege.da || maler.form.aktiv || stapel.aktiv;
  },
  platte: () => platteNr,
  rot: (ecken, filamente) => {
    // Rot auf Rot sieht man nicht: dort blau
    const roetlich = (modell?.kopf.filamente ?? []).map((f) => {
      const { h, s, l } = new THREE.Color(f.farbe.slice(0, 7)).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
      return (h < 0.09 || h > 0.9) && s > 0.4 && l > 0.2 && l < 0.8;
    });
    ansicht.maengelZeigen(ecken, filamente.map((f) => !!roetlich[f - 1]));
  },
  hinsehen: (s) => {
    platteWechseln(s.platte);
    stelleAnsehen(s);
  },
  beheben: (s) => void stelleBeheben(s),
  alles: inTauri ? () => ausbessernOeffnen() : null,
  anmalen: () => anmalenOeffnen(),
});
symbolSetzen($('check-knopf'), 'check', 16);
checkBereit = () => check.aufSchritt();

function platteWechseln(nr: number) {
  if (nr === platteNr) return;
  platteNr = nr;
  $<HTMLSelectElement>('platte').value = String(nr);
  maler.zuruecksetzen();
  anzeigen();
}

/** Reparieren → Kaputte Stelle anmalen, in beiden Modi */
function anmalenOeffnen() {
  if (modus === 'einfach') aufgabeWaehlen('reparieren');
  else reparierenOeffnen();
  if (einfachWahl !== 'anmalen') wahlWaehlen('anmalen');
}

/** Reparieren → Ausbessern (ganzes Modell), in beiden Modi */
function ausbessernOeffnen() {
  anmalenOeffnen();
  wahlWaehlen('ausbessern');
}

/** Nah heran und auf die Seite, auf der die Stelle liegt */
function stelleAnsehen(s: Stelle) {
  const teil = bemalung.find((t) => t.nr === s.teil)?.teil;
  ansicht.stelleZeigen(s.mitte, s.radius, teil ? blickrichtung(teil, s) : null, teil ? sichtproben(teil, s) : []);
}

/** „Beheben“ im Modell-Check: die gefundene Stelle anmalen und die Vorschläge dazu zeigen */
async function stelleBeheben(s: Stelle) {
  const tb = bemalung.find((t) => t.nr === s.teil);
  if (!modell || !tb || beschaeftigt) return;
  platteWechseln(s.platte);
  if (s.art === 'schwebt') {
    if (s.ganz) return void objekteVerschieben([tb.teil.kopf.objekt_nr], 0, 0, -s.mass);
    // Das lose Stück ist ein ganzes Teil: dann fällt das Teil weg
    if (s.dreiecke.length >= tb.teil.filament.length)
      return void modellAendern(
        'Lösche …',
        () => teilLoeschen(tb.nr),
        (b) => gutMelden(`„${b.name}“ hing in der Luft und ist weg. „Zurück“ holt es wieder.`),
        true,
      );
  }
  if (s.gross) {
    if (inTauri) return ausbessernOeffnen();
    return meldung('Große Löcher schließt „Ausbessern“. Das geht nur im Programm, nicht im Browser-Testmodus.');
  }
  anmalenOeffnen();
  if (!maler.bereich.stelleAnmalen(tb, zumAnmalen(maler.form.formungFuer(tb), s))) return;
  stelleAnsehen(s);
  await vorschlaegeRechnen({ art: s.art, mass: s.mass });
}

// ------------------------------------------------------------ Fehlerbericht
// Packt alles zum Nachstellen in eine ZIP-Datei auf diesem Rechner. Verschickt wird nichts.

kontextSetzen(() => {
  const teile = [modus === 'einfach' ? 'Einfach' : 'Werkstatt', aktivesWerkzeug() as string];
  if (einfachWahl) teile.push(einfachWahl);
  return teile.join(' · ');
});

/** Wie das Programm gerade steht, zum Nachstellen */
function zustandFuerBericht() {
  const b = maler.bereich.markiert();
  const k = ansicht.kamera;
  return {
    modus,
    werkzeug: aktivesWerkzeug(),
    aufgabe: modus === 'einfach' || werkstattReparieren ? aufgabe : null,
    wahl: einfachWahl,
    platte: platteNr,
    pinsel: { filament: maler.e.filament, groesse: maler.e.groesse, formen: maler.form.e.groesse, art: maler.form.e.art },
    kamera: { ort: k.position.toArray(), ziel: ansicht.steuerung.target.toArray() },
    teile: bemalung.map((t) => ({ nr: t.nr, punkte: t.teil.positionen.length / 3, dreiecke: t.teil.filament.length })),
    vorschlaege: reparatur && { befund: reparatur.r.befund, gezeigt: reparatur.r.gezeigt, liste: reparatur.r.kandidaten },
    check: check.fund,
    schichten: stapel.aktiv ? { gewaehlt: stapel.gewaehlt, geaendert: stapel.geaendert, kaputt: stapel.kaputt } : null,
    // Steht eine Vorschau im Netz, kommt die Markierung erst nach dem Zurücknehmen dazu (markierungFuerBericht)
    markiert: b ? b.dreiecke.length : 0,
  };
}

/** Die angemalte Stelle: Nummern der Dreiecke im Teil, passend zu modell.3mf */
function markierungFuerBericht(): string | null {
  const b = maler.bereich.markiert();
  if (!b || !b.dreiecke.length) return null;
  return JSON.stringify({ teil: b.tb.nr, dreiecke: [...b.dreiecke] });
}

let berichtLaeuft = false;

async function fehlerMelden() {
  if (berichtLaeuft) return;
  if (vorfuehrung.laeuft) vorfuehrung.stoppen();
  berichtLaeuft = true;
  try {
    // Alles so festhalten, wie es beim Klick aussah, noch vor dem Fenster
    const zeit = new Date();
    const bild = modell ? ansicht.bildDaten() : null;
    const zustand = zustandFuerBericht();
    const anzeige = document.querySelector<HTMLElement>('.optionen')?.innerText ?? '';
    const vorschau = maler.bereich.fuelltGerade || maler.bereich.hebtGerade;

    const inhalt = document.createElement('div');
    inhalt.className = 'bericht';
    inhalt.innerHTML = `
      <p>Schreib kurz auf, was du gemacht hast und was nicht geklappt hat.</p>
      <textarea id="bericht-text" maxlength="4000" placeholder="Zum Beispiel: Ich habe oben am Hut gemalt, dann war ein Loch da."></textarea>
      ${modell ? `<label class="wahl"><input type="checkbox" id="bericht-modell" checked /> <span>Das Modell mit einpacken. Damit lässt sich der Fehler am besten finden.${vorschau ? ' Die Vorschau wird dafür zurückgenommen, deine Markierung bleibt.' : ''}</span></label>` : ''}
      <p class="klein">Alles landet in einer Datei auf deinem ${imWeb ? 'Gerät' : 'Rechner'}. Spoolpop verschickt nichts. Du entscheidest, wem du sie gibst.</p>`;
    const fertig = fenster('Fehler melden', inhalt, [
      { text: 'Abbrechen', wert: 'nein' },
      { text: 'Bericht speichern', wert: 'ja', haupt: true },
    ]);
    $('bericht-text').focus();
    if ((await fertig) !== 'ja') return;
    const beschreibung = inhalt.querySelector<HTMLTextAreaElement>('#bericht-text')!.value;
    const mitModell = !!inhalt.querySelector<HTMLInputElement>('#bericht-modell')?.checked;

    laden(true, 'Packe den Fehlerbericht …');
    const texte: [string, string][] = [];
    if (mitModell) {
      if (beschaeftigt) protokoll.zeile('Hinweis', 'Beim Einpacken lief noch eine Rechnung: modell.3mf ist der Stand davor.');
      else {
        // Eine Vorschau gehört nicht ins Modell: gebraucht wird die Stelle, wie sie davor war
        if (reparatur) reparaturVerwerfen();
        else if (maler.bereich.fuelltGerade) maler.bereich.fuellVerwerfen();
        if (maler.bereich.hebtGerade) maler.bereich.hebenVerwerfen();
        const stelle = markierungFuerBericht();
        if (stelle) texte.push(['markierung.json', stelle]);
        try {
          await aenderungenUebergeben();
        } catch (e) {
          protokoll.zeile('FEHLER', 'Übergabe an den Rechenkern:', e);
        }
      }
    }
    const angaben: [string, string][] = [
      ['Modell', modell ? `${modell.kopf.name} (${zahl(ansicht.statistik().dreiecke)} Dreiecke)` : 'keins offen'],
      ['Ansicht', kontextJetzt()],
      ['Drucker', $('drucker-text').textContent ?? ''],
      ['Fenster', `${innerWidth} × ${innerHeight}, Faktor ${devicePixelRatio}`],
      ['Grafik', ansicht.grafikkarte()],
      ['System', navigator.userAgent],
    ];
    const name = berichtName(zeit);
    texte.unshift(
      ['bericht.txt', berichtText({ zeit, version: $('version').textContent ?? '', beschreibung, angaben }, protokoll)],
      ['protokoll.txt', protokoll.zeilen.join('\r\n')],
      ['zustand.json', JSON.stringify(zustand, null, 1)],
      ['leiste.txt', anzeige.replace(/\r?\n/g, '\r\n')],
    );
    if (vorherigesProtokoll) texte.push(['letztes-mal.txt', vorherigesProtokoll]);
    const pfad = await fehlerberichtSchreiben({ name, texte, bild, mit_modell: mitModell, einstellungen: druckWahl() });
    gutMelden(imWeb ? 'Der Fehlerbericht ist fertig.' : 'Der Fehlerbericht liegt auf deinem Rechner unter Dokumente, Spoolpop, Fehlerberichte.', {
      titel: imWeb ? 'Teilen oder sichern' : 'Im Ordner zeigen',
      los: () => void imOrdnerZeigen(pfad).catch((f) => meldung(String(f))),
    });
  } catch (e) {
    meldung(String(e instanceof Error ? e.message : e));
  } finally {
    laden(false);
    berichtLaeuft = false;
    malOptionenZeigen();
  }
}

$('bericht-knopf').addEventListener('click', () => {
  $('bericht-knopf').blur();
  void fehlerMelden();
});
symbolSetzen($('bericht-knopf'), 'fehler', 16);

/** Unerwarteter Fehler: einmal pro Minute auf den Fehlerbericht hinweisen, sonst nur mitschreiben */
let hingewiesen = -Infinity;
function unerwartet(e: unknown) {
  if (!e || berichtLaeuft || performance.now() - hingewiesen < 60_000) return;
  hingewiesen = performance.now();
  meldung('Da ist etwas schiefgegangen. ');
  const k = document.createElement('button');
  k.className = 'link';
  k.dataset.aktion = '';
  k.textContent = 'Fehler melden';
  meldungAktion = () => void fehlerMelden();
  $('meldung').append(k);
}
window.addEventListener('error', (e) => unerwartet(e.error));
window.addEventListener('unhandledrejection', (e) => unerwartet(e.reason));

// ------------------------------------------------------------ Hell / Dunkel / Wie Windows

type Thema = 'system' | 'hell' | 'dunkel';
const THEMA_TEXT: Record<Thema, string> = { system: imWeb ? 'Wie das Gerät' : 'Wie Windows', hell: 'Hell', dunkel: 'Dunkel' };
const THEMA_NAECHSTES: Record<Thema, Thema> = { system: 'hell', hell: 'dunkel', dunkel: 'system' };
const dunkelWindows = window.matchMedia('(prefers-color-scheme: dark)');
let thema: Thema = (() => {
  try {
    const t = localStorage.getItem('fw-thema');
    return t === 'hell' || t === 'dunkel' ? t : 'system';
  } catch {
    return 'system';
  }
})();

function themaAnwenden() {
  const hell = thema === 'hell' || (thema === 'system' && !dunkelWindows.matches);
  document.documentElement.dataset.thema = hell ? 'hell' : 'dunkel';
  ansicht.themaSetzen(hell);
  const k = $('thema-knopf');
  symbolSetzen(k, thema, 14);
  $('thema-text').textContent = THEMA_TEXT[thema];
  k.title = `Aussehen: ${THEMA_TEXT[thema]}. Klick wechselt zu „${THEMA_TEXT[THEMA_NAECHSTES[thema]]}“.`;
}

$('thema-knopf').addEventListener('click', () => {
  $('thema-knopf').blur();
  thema = THEMA_NAECHSTES[thema];
  try {
    localStorage.setItem('fw-thema', thema);
  } catch {
    /* ohne Speicher nur für diese Sitzung */
  }
  themaAnwenden();
});
dunkelWindows.addEventListener('change', () => {
  if (thema === 'system') themaAnwenden();
});
themaAnwenden();

$('zuletzt-knopf').addEventListener('click', (e) => {
  e.stopPropagation();
  ($('zuletzt-knopf') as HTMLButtonElement).blur();
  zuletztMenueUmschalten();
});
document.addEventListener('click', (e) => {
  const k = (e.target as HTMLElement).closest<HTMLElement>('[data-zuletzt]');
  if (k) {
    void zuletztOeffnen(k.dataset.zuletzt!);
    return;
  }
  if (!(e.target as HTMLElement).closest('#zuletzt-menue')) $('zuletzt-menue').hidden = true;
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('zuletzt-menue').hidden = true;
});

malOptionenZeigen();
knoepfeZeigen();
druckerZeigen();
scanWahl.anzahl = drucker.farben;

// ------------------------------------------------------------ Rundgang beim ersten Start

/** Die Hand führt einmal durch das ganze Programm (ohne offenes Modell am Pilz zum Üben) */
async function rundgangStarten() {
  const leer = !modell;
  if (vorfuehrung.laeuft || beschaeftigt) return void (await vorfuehrung.starten('rundgang', null));
  const zurueck = platzMerken();
  await vorfuehrung.starten('rundgang', null);
  zurueck();
  if (leer && modell) gutMelden(PILZ_TEXT);
}

/** Merkt sich Modus, Aufgabe oder Gruppe, Werkzeug und Markierung; der Rückgabewert stellt alles wieder her */
function platzMerken(): () => void {
  const vorher = { modus, aufgabe, wahl: einfachWahl, reparieren: werkstattReparieren, werkzeug: aktivesWerkzeug(), schnittweise: maler.e.schnittweise, gruppen: { ...letztesJeGruppe } };
  const markiert = maler.bereich.markiert();
  const { nurImBereich, mitnehmen } = maler.bereich;
  return () => {
    // Erst ohne Rückgängig-Schritt weg, sonst legt der Wechsel der Aufgabe einen an
    if (markiert && maler.bereich.da) maler.bereich.stillAufheben();
    if (modus !== vorher.modus) modusSetzen(vorher.modus);
    if (modus === 'einfach') {
      aufgabeWaehlen(vorher.aufgabe);
      if (vorher.wahl) {
        if (einfachWahl !== vorher.wahl) wahlWaehlen(vorher.wahl);
      } else if (einfachWahl) {
        wahlVerlassen();
        einfachWahl = null;
        werkzeugWaehlen('ansicht');
      }
      // „Größe“, „Objekt“ und andere Werkzeuge ohne eigene Wahl
      if (!einfachWahl && aktivesWerkzeug() !== vorher.werkzeug) werkzeugWaehlen(vorher.werkzeug);
    } else if (vorher.reparieren) {
      reparierenOeffnen();
      if (vorher.wahl && einfachWahl !== vorher.wahl) wahlWaehlen(vorher.wahl);
    } else {
      reparierenVerlassen();
      werkzeugWaehlen(vorher.werkzeug);
    }
    maler.e.schnittweise = vorher.schnittweise;
    for (const g of Object.keys(letztesJeGruppe) as Gruppe[]) delete letztesJeGruppe[g];
    Object.assign(letztesJeGruppe, vorher.gruppen);
    if (markiert && !maler.bereich.da && bemalung.includes(markiert.tb)) {
      maler.bereich.nurImBereich = nurImBereich;
      maler.bereich.stillMarkieren(markiert.tb, markiert.dreiecke);
      maler.bereich.mitnehmen = mitnehmen;
    }
    malOptionenZeigen();
  };
}

// ------------------------------------------------------------ Seitenleisten von selbst ausblenden
// Auf Wunsch (Nadel) blenden sich die Leisten aus. Die linke kommt, wenn die Maus über die Werkzeuge
// links fährt, die rechte, wenn sie ganz an den rechten Bildschirmrand fährt. Die Nadel hält fest.
{
  const LEISTEN = [
    { seite: 'links', nadel: $('nadel-links'), leiste: document.querySelector('.optionen') as HTMLElement },
    { seite: 'rechts', nadel: $('nadel-rechts'), leiste: document.querySelector('.filamente') as HTMLElement },
  ] as const;
  const merken = (seite: string, fest: boolean) => {
    try {
      localStorage.setItem(`fw-leiste-${seite}`, fest ? 'fest' : 'auto');
    } catch {
      /* ohne Speicher eben nur für diese Sitzung */
    }
  };
  // Standard ist fest (beim ersten Start waren sonst Farben und Einstellungen versteckt)
  const gemerkt = (seite: string) => {
    try {
      return localStorage.getItem(`fw-leiste-${seite}`) !== 'auto';
    } catch {
      return true;
    }
  };
  const setzen = (seite: string, nadel: HTMLElement, fest: boolean) => {
    document.body.classList.toggle(`${seite}-auto`, !fest);
    document.body.classList.toggle(`${seite}-offen`, false);
    nadel.classList.toggle('fest', fest);
    nadel.replaceChildren(symbol(fest ? 'nadel' : 'nadelRaus', 16));
    nadel.title = fest
      ? 'Leiste ist festgehalten. Klicken: von selbst ausblenden'
      : seite === 'links'
        ? 'Leiste blendet sich aus und kommt, wenn die Maus über die Werkzeuge links fährt. Klicken: festhalten'
        : 'Leiste blendet sich aus und kommt, wenn die Maus ganz an den rechten Rand fährt. Klicken: festhalten';
  };
  // Im Einfach-Modus bleiben beide Leisten immer stehen
  leistenAnwenden = () => {
    for (const { seite, nadel } of LEISTEN) setzen(seite, nadel, modus === 'einfach' || gemerkt(seite));
  };
  leistenAnwenden();
  for (const { seite, nadel } of LEISTEN) {
    nadel.addEventListener('click', () => {
      const fest = !nadel.classList.contains('fest');
      setzen(seite, nadel, fest);
      merken(seite, fest);
      nadel.blur();
    });
  }

  const zu: Record<string, number> = {};
  const oeffnen = (seite: string) => {
    clearTimeout(zu[seite]);
    zu[seite] = 0;
    document.body.classList.add(`${seite}-offen`);
  };
  const schliessenBald = (seite: string, leiste: HTMLElement) => {
    if (zu[seite] || !document.body.classList.contains(`${seite}-offen`)) return;
    zu[seite] = window.setTimeout(() => {
      zu[seite] = 0;
      // offen lassen, solange dort gerade etwas eingegeben wird (Zahl, Farbe, Text)
      if (leiste.contains(document.activeElement) && tippt(document.activeElement)) return;
      if (leiste.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'color') return;
      document.body.classList.remove(`${seite}-offen`);
    }, 350);
  };
  const werkzeugleiste = document.querySelector('.leiste') as HTMLElement;
  window.addEventListener('mousemove', (e) => {
    const b = document.body.classList;
    const breite = window.innerWidth;
    if (b.contains('links-auto')) {
      const r = werkzeugleiste.getBoundingClientRect();
      const ueberWerkzeugen = e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if ((ueberWerkzeugen || e.clientX <= 4) && e.buttons === 0) oeffnen('links');
      else if (e.clientX > r.right + LEISTEN[0].leiste.offsetWidth + 24 || e.clientY < r.top || e.clientY > r.bottom) schliessenBald('links', LEISTEN[0].leiste);
      else clearTimeout(zu.links), (zu.links = 0);
    }
    if (b.contains('rechts-auto')) {
      if (e.clientX >= breite - 6 && e.buttons === 0) oeffnen('rechts');
      else if (e.clientX < breite - LEISTEN[1].leiste.offsetWidth - 24) schliessenBald('rechts', LEISTEN[1].leiste);
      else if (b.contains('rechts-offen')) clearTimeout(zu.rechts), (zu.rechts = 0);
    }
  });
}


// ------------------------------------------------------------ KI-Zusatz (nur im Bau mit KI)
// Der „Kasten“ gibt dem Chat Zugriff auf die vorhandenen Werkzeuge. Alles läuft über dieselben Wege
// wie die Knöpfe (modellAendern, Verlauf), deshalb geht jeder Schritt mit „Zurück“ zurück.

declare const __KI__: boolean;
if (__KI__) void kiEinrichten();

async function kiEinrichten() {
  const [{ KiFenster }, fotofarben, kiBruecke] = await Promise.all([import('./ki/fenster.ts'), import('./ki/fotofarben.ts'), import('./ki/bruecke.ts')]);
  type Bild = import('./ki/werkzeuge.ts').Bild;
  type Richtung = import('./ki/werkzeuge.ts').Richtung;
  let gruppen: { v: import('./bruecke.ts').ScanVorschau; anzahl: number; flecken: number } | null = null;
  let letzterCheck: Stelle[] = [];

  const brauchtModell = () => {
    if (!modell) throw new Error('Es ist noch kein Modell geöffnet.');
    return modell;
  };
  const ohneFehler = async (ok: Promise<boolean>, text: string) => {
    letzterFehler = '';
    if (!(await ok)) throw new Error(letzterFehler || 'Das ging gerade nicht (Spoolpop ist noch beschäftigt).');
    return text;
  };
  /** Bild der Ansicht, auf eine quadratische Kachel verkleinert */
  const aufnehmen = (seite: number): string => {
    ansicht.hilfenZeigen(false);
    ansicht.zeichnen();
    const l = ansicht.leinwand;
    const c = document.createElement('canvas');
    c.width = c.height = seite;
    const g = c.getContext('2d')!;
    // Die 3D-Ansicht ist durchsichtig, ihr Hintergrund kommt aus dem Stil der Seite: den nehmen
    // (Ränder und Himmel wie im Programm statt schwarz)
    let hinten = 'rgb(246, 241, 228)';
    for (let el: HTMLElement | null = l.parentElement; el; el = el.parentElement) {
      const c = getComputedStyle(el).backgroundColor;
      if (c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c)) {
        hinten = c;
        break;
      }
    }
    g.fillStyle = hinten;
    g.fillRect(0, 0, seite, seite);
    const f = Math.min(seite / l.width, seite / l.height);
    const w = l.width * f;
    const h = l.height * f;
    g.drawImage(l, (seite - w) / 2, (seite - h) / 2, w, h);
    ansicht.hilfenZeigen(true);
    ansicht.zeichnen();
    return c.toDataURL('image/png');
  };
  const bildVon = (url: string): Bild => ({ typ: 'image/png', daten: url.slice(url.indexOf(',') + 1) });
  /** Bild aus einer Richtung; danach steht die Kamera wieder, wo der Nutzer sie hatte */
  const blick = (r: Richtung, seite = 512) => {
    const zurueck = ansicht.kameraMerken();
    ansicht.blick(r);
    try {
      return aufnehmen(seite);
    } finally {
      zurueck();
    }
  };
  const objekteDerPlatte = () => {
    const m = brauchtModell();
    const nrs = [...new Set(m.kopf.teile.filter((t) => t.platte === platteNr).map((t) => t.objekt_nr))];
    return nrs.map((nr) => {
      const t = m.kopf.teile.filter((x) => x.objekt_nr === nr);
      const g = ansicht.objekteBox([nr]).getSize(new THREE.Vector3());
      return { nr, name: t[0].objekt, masse_mm: [g.x, g.y, g.z].map((x) => Math.round(x * 10) / 10), dreiecke: t.reduce((a, x) => a + x.dreiecke, 0), teile: t.length };
    });
  };
  const naeheste = (alt: Stelle, neu: readonly Stelle[]) =>
    neu.filter((s) => s.art === alt.art).sort((a, b) => Math.hypot(...a.mitte.map((x, i) => x - alt.mitte[i])) - Math.hypot(...b.mitte.map((x, i) => x - alt.mitte[i])))[0];

  const kasten: import('./ki/werkzeuge.ts').KiKasten = {
    async beschreiben() {
      const m = brauchtModell();
      return {
        datei: m.kopf.name,
        quelle: m.kopf.quelle,
        druckplatte_mm: m.kopf.bett,
        platte: platteNr + 1,
        platten: m.kopf.platten.length,
        objekte: objekteDerPlatte(),
        filamente: m.kopf.filamente.map((f, i) => ({ platz: i + 1, name: filamentAnzeigename(f), farbe: f.farbe })),
        freie_plaetze: Math.max(0, 8 - m.kopf.filamente.length),
        hat_scanfarben: hatScanfarben(),
        ist_scan: istScan(),
      };
    },
    async bild(r) {
      brauchtModell();
      return bildVon(blick(r));
    },
    async pruefen() {
      brauchtModell();
      const r = await check.fuerDruck(() => {});
      if (!r) throw new Error('Der Modell-Check ging gerade nicht.');
      letzterCheck = r.stellen;
      return { anzahl: r.anzahl, stellen: r.stellen.map((x, i) => ({ nr: i + 1, art: x.art, text: stellenText(x), gross: !!x.gross })) };
    },
    async reparieren(nrs) {
      brauchtModell();
      if (!letzterCheck.length) await this.pruefen();
      const ziele = (nrs ?? letzterCheck.map((_, i) => i + 1)).slice(0, 10).map((n) => letzterCheck[n - 1]).filter(Boolean);
      const bericht: string[] = [];
      for (const alt of ziele) {
        // Nach jeder Reparatur neu prüfen: Nummern und Dreiecke ändern sich
        const r = await check.fuerDruck(() => {});
        const s = r && naeheste(alt, r.stellen);
        if (!s) {
          bericht.push(`${stellenText(alt)}: schon weg`);
          continue;
        }
        if (s.gross) {
          bericht.push(`${stellenText(s)}: zu groß für eine Stelle, dafür „Ausbessern“ (ganzes Modell) nehmen`);
          continue;
        }
        await stelleBeheben(s);
        if (reparatur && maler.bereich.fuelltGerade && reparatur.r.kandidaten.length) {
          reparaturUebernehmen();
          bericht.push(`${stellenText(s)}: repariert`);
        } else bericht.push(`${stellenText(s)}: ${s.art === 'schwebt' ? 'behoben' : 'keine passende Reparatur gefunden'}`);
      }
      const danach = await check.fuerDruck(() => {});
      letzterCheck = danach?.stellen ?? [];
      return `${bericht.join('\n') || 'Nichts zu reparieren.'}\nDanach noch ${letzterCheck.length} Stellen.`;
    },
    async aufraeumen() {
      brauchtModell();
      if (!istScan()) return 'Kein Scan, Aufräumen ist nur für Scans.';
      const b = await scanBefund();
      const auftrag = { kruemel: b.kruemel > 0, loecher: b.loecher.length > 0, boden: null };
      if (!auftrag.kruemel && !auftrag.loecher) return 'Der Scan hat keine Krümel und keine Löcher.';
      let text = '';
      await ohneFehler(
        modellAendern('Räume den Scan auf …', () => scanAufraeumen(auftrag), (r) => (text = `${r.kruemel} Krümel entfernt, ${r.loecher} Löcher geschlossen. ${r.hinweise.join(' ')}`), true),
        '',
      );
      return text;
    },
    async glaetten() {
      brauchtModell();
      const n = zackenGlaetten(zackenSuchen());
      return n ? `${n} Zacken geglättet.` : 'Keine Zacken gefunden, die Oberfläche ist schon glatt.';
    },
    async farbgruppen(anzahl) {
      const m = brauchtModell();
      if (!hatScanfarben()) {
        // Schon bemaltes (oder einfarbiges) Modell: Gruppen = belegte Filamentplätze dieser Platte
        gruppen = null;
        const fl = ansicht.statistik().flaeche;
        const gesamt = fl.reduce((a, x) => a + x, 0) || 1;
        const plaetze = fl.flatMap((x, i) => (x > 0 ? [i + 1] : []));
        if (!plaetze.length) throw new Error('Auf dieser Platte liegt nichts.');
        const palette = Array.from({ length: Math.max(m.kopf.filamente.length, ...plaetze) }, (_, i) => {
          const g = plaetze.indexOf(i + 1);
          return g < 0 ? '#808080' : fotofarben.GRUPPEN_FARBEN[g % fotofarben.GRUPPEN_FARBEN.length];
        });
        ansicht.paletteZeigen(palette);
        let bilder: Bild[];
        try {
          bilder = [bildVon(blick('vorne')), bildVon(blick('hinten'))];
        } finally {
          ansicht.paletteZeigen(null);
        }
        return {
          art: 'plaetze' as const,
          farben: plaetze.map((p) => m.kopf.filamente[p - 1]?.farbe ?? '#808080'),
          anteile: plaetze.map((p) => fl[p - 1] / gesamt),
          plaetze,
          namen: plaetze.map((p) => (m.kopf.filamente[p - 1] ? filamentAnzeigename(m.kopf.filamente[p - 1]) : `Platz ${p}`)),
          materialien: plaetze.map((p) => m.kopf.filamente[p - 1]?.name ?? null),
          bilder,
        };
      }
      scanSchliessen();
      const flecken = FLECKEN[2];
      const v = await scanfarbenVorschau(anzahl, flecken, m.teile.map((t) => t.kopf.dreiecke));
      gruppen = { v, anzahl, flecken };
      const farben = fotofarben.GRUPPEN_FARBEN.map((f) => new THREE.Color(f));
      ansicht.farbenZeigen((tb, d, ziel) => {
        const z = v.zuordnung[tb.nr]?.[d];
        if (z === undefined || z === 255) return false;
        ziel.copy(farben[z % farben.length]);
        return true;
      });
      const bilder = [bildVon(blick('vorne')), bildVon(blick('hinten'))];
      ansicht.farbenZeigen(null);
      return { art: 'scan' as const, farben: v.farben, anteile: v.anteile, bilder };
    },
    async farbenVorschau(vor) {
      const m = brauchtModell();
      if (vor.art === 'plaetze') {
        const palette = m.kopf.filamente.map((f) => f.farbe);
        for (const f of vor.filamente) palette[f.platz - 1] = f.farbe;
        ansicht.paletteZeigen(palette.map((f) => f ?? '#808080'));
        try {
          return bildVon(blick('vorne', 384));
        } finally {
          ansicht.paletteZeigen(null);
        }
      }
      const g = gruppen;
      if (!g) throw new Error('Erst farbgruppen_zeigen aufrufen.');
      const farben = vor.slots.map((s) => new THREE.Color(vor.filamente[s - 1].farbe));
      ansicht.farbenZeigen((tb, d, ziel) => {
        const z = g.v.zuordnung[tb.nr]?.[d];
        if (z === undefined || z === 255 || !farben[z]) return false;
        ziel.copy(farben[z]);
        return true;
      });
      const bild = bildVon(blick('vorne', 384));
      ansicht.farbenZeigen(null);
      return bild;
    },
    async farbenAnwenden(vor) {
      if (vor.art === 'plaetze') {
        brauchtModell();
        await ohneFehler(
          modellAendern(
            'Lege die Farben ein …',
            () => filamenteSetzen(vor.filamente.map(({ platz, farbe, name, typ }) => ({ platz, farbe, name, typ }))).then((r) => ({ ...r, bericht: null })),
            () => gutMelden(`Farben nach „${vor.titel}“ eingelegt. „Zurück“ holt die alten Farben.`),
            true,
          ),
          '',
        );
        const woanders = auchAnderePlatten(vor.filamente.map((f) => f.platz)) ? ' Achtung: Diese Plätze sind auch auf anderen Platten in Gebrauch, dort haben sich die Farben mit geändert.' : '';
        return `Filamente getauscht, die Bemalung ist geblieben: ${vor.filamente.map((f) => `Platz ${f.platz} ${f.farbname}`).join(', ')}.${woanders}`;
      }
      const g = gruppen;
      if (!g) throw new Error('Erst farbgruppen_zeigen aufrufen.');
      const auftrag = fotofarben.scanAuftragAus(vor, g.anzahl, g.flecken);
      await ohneFehler(
        modellAendern('Färbe nach Vorschlag …', () => scanfarbenAnwenden(auftrag), () => gutMelden(`Gefärbt nach „${vor.titel}“. „Zurück“ holt die Scanfarben wieder.`), true),
        '',
      );
      gruppen = null;
      return `Gefärbt mit ${vor.filamente.length} Filamenten: ${vor.filamente.map((f) => `Platz ${f.platz} ${f.farbname}`).join(', ')}.`;
    },
    async filamentSetzen(platz, farbe) {
      brauchtModell();
      const hex = fotofarben.hexLesen(farbe);
      if (!hex) throw new Error(`„${farbe}“ ist keine Farbe wie #3a8f2c.`);
      const f = fotofarben.naechstesFilament(hex);
      return ohneFehler(
        modellAendern('Lege das Filament ein …', () => filamenteSetzen([{ platz, farbe: f.farbe.farbe, name: f.art.name, typ: f.art.typ }]).then((r) => ({ ...r, bericht: null })), () => {}, true),
        `Platz ${platz}: ${f.art.kurz} ${f.farbe.name} (${f.farbe.code}).${auchAnderePlatten([platz]) ? ' Gilt auch auf den anderen Platten.' : ''}`,
      );
    },
    async koerperBauen(name, liste, verschmelzen) {
      const m = brauchtModell();
      const versatz = m.kopf.platten[platteNr]?.versatz ?? [0, 0];
      const neue: number[] = [];
      const mm = (x: unknown, d: number) => Math.min(GROESSTES_MASS, Math.max(KLEINSTES_MASS, Number.isFinite(Number(x)) ? Number(x) : d));
      for (const [i, k] of liste.entries()) {
        const masse: KoerperMasse = {
          breite: mm(k.breite, 20),
          tiefe: mm(k.tiefe, 20),
          hoehe: mm(k.hoehe, 20),
          durchmesser: mm(k.durchmesser, 20),
          oben: Math.max(0, Number(k.oben) || 0),
          innen: mm(k.innen, 10),
          schrift: 10,
          dicke: 2,
        };
        const netz = koerperNetz(k.art as KoerperArt, masse);
        const fz = Math.min(5, Math.max(0.2, Number(k.hoehe_faktor) || 1));
        const positionen: [number, number, number][] = [];
        for (let j = 0; j < netz.pos.length; j += 3) positionen.push([netz.pos[j] + Number(k.x) + versatz[0], netz.pos[j + 1] + Number(k.y) + versatz[1], netz.pos[j + 2] * fz + Number(k.z)]);
        if (positionen.some((p) => p.some((x) => !Number.isFinite(x)))) throw new Error(`Körper ${i + 1}: Lage fehlt (x, y, z in mm).`);
        const dreiecke: [number, number, number][] = [];
        for (let j = 0; j < netz.idx.length; j += 3) dreiecke.push([netz.idx[j], netz.idx[j + 1], netz.idx[j + 2]]);
        const platz = Math.min(Math.max(1, Math.round(k.platz)), Math.max(1, brauchtModell().kopf.filamente.length));
        await ohneFehler(
          modellAendern(
            `Baue ${name} (${i + 1}/${liste.length}) …`,
            () => koerperHinzufuegen({ name: liste.length > 1 ? `${name} ${i + 1}` : name, positionen, dreiecke, filament: platz, an_teil: null, platte: platteNr }),
            (b) => {
              const nr = modell?.kopf.teile[b.teil]?.objekt_nr;
              if (nr !== undefined) neue.push(nr);
            },
            true,
          ),
          '',
        );
      }
      if (verschmelzen && neue.length > 1) {
        auswahl = [...new Set(neue)];
        await verschmelzenJetzt();
      }
      ansicht.blick('iso');
      return `${liste.length} Körper gebaut${verschmelzen && neue.length > 1 ? ' und zu einem Stück verschmolzen' : ''}. Mit bild_machen kannst du nachsehen.`;
    },
    async groesse(nr, hoehe, faktor) {
      brauchtModell();
      if (!objekteDerPlatte().some((o) => o.nr === nr)) throw new Error(`Objekt ${nr} liegt nicht auf dieser Platte.`);
      const h = ansicht.objekteBox([nr]).getSize(new THREE.Vector3()).z;
      const f = hoehe !== null ? hoehe / Math.max(h, 0.01) : faktor!;
      auswahl = [nr];
      await objektSkalierenJetzt([f, f, f]);
      const neu = ansicht.objekteBox([nr]).getSize(new THREE.Vector3());
      return `Jetzt ${neu.x.toFixed(1)} × ${neu.y.toFixed(1)} × ${neu.z.toFixed(1)} mm.`;
    },
    async ansichtenSpeichern() {
      const m = brauchtModell();
      const bilder: [string, string][] = (['vorne', 'hinten', 'links', 'rechts'] as const).map((r) => [r, blick(r, 1024)]);
      const pfad = await kiBruecke.ansichtenSpeichern(dateiname(m.kopf.name).replace(/\.[^.]+$/, ''), bilder);
      return `Vier Ansichten gespeichert, die erste: ${pfad}`;
    },
  };

  const wurzel = document.createElement('section');
  wurzel.id = 'ki';
  wurzel.className = 'ki';
  wurzel.hidden = true;
  document.body.append(wurzel);
  const fenster = new KiFenster(wurzel, kasten);
  const knopf = document.createElement('button');
  knopf.className = 'knopf';
  knopf.id = 'ki-knopf';
  knopf.title = 'Spoolpop-KI: sag in Worten, was passieren soll (schickt Text und Bilder an Claude)';
  knopf.innerHTML = '<b>KI</b>';
  knopf.addEventListener('click', () => {
    knopf.blur();
    fenster.zeigen(!fenster.offen);
  });
  $('check-knopf').before(knopf);
}

// für automatische Tests
Object.assign(window, {
  __farbWerkstatt: {
    ansicht,
    maler,
    verlauf,
    oeffnen,
    get modell() {
      return modell;
    },
    get bemalung() {
      return bemalung;
    },
  },
});

if (imWeb) void import('./touch/start.ts').then((t) => t.touchStarten({ ansicht, maler, verlauf }));
