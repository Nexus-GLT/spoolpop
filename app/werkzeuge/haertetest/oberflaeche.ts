// Härtetest der Werkzeuge in der Oberfläche (Formen, Bereich, Reparieren, Ränder, Optimieren, Biegen,
// Modell-Check) mit den kaputten und schwierigen Modellen aus kern/examples/haertetest.rs.
//   python3 werkzeuge/haertetest/oberflaeche.py [anzahl] [ausgabe.tsv] [von]
// startet das hier nebeneinander: node werkzeuge/haertetest/oberflaeche.ts <Modell.daten …>
// Ausgabe wie beim Kern: nr form fehler schritt ergebnis ms text
import { readFileSync, writeSync } from 'node:fs';
import { basename } from 'node:path';
import { flaechen as knotenFlaechen, blatt, type Knoten } from '../../src/baum.ts';
import { TeilBemalung } from '../../src/bemalung.ts';
import { bereichBilden } from '../../src/bereich.ts';
import { Biegung, graphBauen, sockelFinden, type V3 } from '../../src/biegen.ts';
import { Formung, type Aenderung, type Formstand } from '../../src/formen.ts';
import { Fueller } from '../../src/fuellen.ts';
import { grenzenFuer, inselnSuchen } from '../../src/inseln.ts';
import { magnetWeg } from '../../src/magnet.ts';
import { dekodieren } from '../../src/modell.ts';
import { schichtPlan, teilOptimieren } from '../../src/optimieren.ts';
import { pruefenGanz, zumAnmalen, type Pruefteil, type Stelle } from '../../src/pruefung.ts';
import { einrasten, randNachziehen } from '../../src/randgerade.ts';
import { breiteVorschlag, raenderGlaetten } from '../../src/randglaetten.ts';
import type { Schichteinteilung } from '../../src/schichtautomatik.ts';
import { ruhigerWeg, zackenWeg } from '../../src/umranden.ts';
import { Reparatur } from '../../src/vorschlaege.ts';

type P3 = [number, number, number];
/** Absage mit freundlichem Text (kein Fehler) */
class Nein extends Error {}
/** Hier stimmt etwas nicht */
class Falsch extends Error {}
const falsch = (t: string): never => {
  throw new Falsch(t);
};
const muss = <T>(r: T | string): T => {
  if (typeof r === 'string') throw new Nein(r);
  return r;
};

/** Zufall mit festem Anfang (mulberry32) */
function zufall(nr: number) {
  let a = (nr * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Kanten ohne Gegenstück; Kanten, die in derselben Richtung mehrfach vorkommen */
function offen(idx: Uint32Array, nD: number): [number, number] {
  const k = new Map<number, number>();
  let mehrfach = 0;
  for (let i = 0; i < nD * 3; i += 3)
    for (let j = 0; j < 3; j++) {
      const s = idx[i + j] * 2 ** 26 + idx[i + ((j + 1) % 3)];
      const z = (k.get(s) ?? 0) + 1;
      if (z > 1) mehrfach++;
      k.set(s, z);
    }
  let o = 0;
  for (const s of k.keys()) if (!k.has((s % 2 ** 26) * 2 ** 26 + Math.floor(s / 2 ** 26))) o++;
  return [o, mehrfach];
}

function stimmig(f: Formung, tb: TeilBemalung, vorher: [number, number]) {
  for (let i = 0; i < f.nP * 3; i++) if (!Number.isFinite(f.pos[i])) falsch(`Punkt ${(i / 3) | 0} ist keine Zahl`);
  for (let i = 0; i < f.nD * 3; i++) if (f.idx[i] >= f.nP) falsch(`Dreieck ${(i / 3) | 0} zeigt ins Leere`);
  for (let d = 0; d < f.nD; d++) if (!f.fil[d]) falsch(`Dreieck ${d} ohne Farbe`);
  for (let d = 0; d < f.nD; d++) {
    const [a, b, c] = [f.idx[d * 3], f.idx[d * 3 + 1], f.idx[d * 3 + 2]];
    if (a === b || b === c || a === c) falsch(`Dreieck ${d} ist entartet`);
  }
  if (tb.teil.filament.length !== f.nD) falsch(`${tb.teil.filament.length} Farben für ${f.nD} Dreiecke`);
  for (const d of tb.baeume.keys()) if (d >= f.nD) falsch(`Bemalung für Dreieck ${d} von ${f.nD}`);
  const o = offen(f.idx, f.nD);
  // An einem Loch werden Randkanten beim Verfeinern nur geteilt, das zählt nicht
  if ((!vorher[0] && o[0]) || o[1] > vorher[1]) falsch(`offene/mehrfache Kanten ${vorher} → ${o}`);
}

function gueltig(aenderungen: { d: number; k: Knoten }[], tb: TeilBemalung) {
  for (const { d, k } of aenderungen) {
    if (!(d >= 0 && d < tb.dreiecke)) falsch(`Farbe für Dreieck ${d} von ${tb.dreiecke}`);
    const a: number[] = [];
    knotenFlaechen(k, 1, a);
    if (Math.abs(a.reduce((s, x) => s + (x ?? 0), 0) - 1) > 1e-6 || a[0]) falsch(`Farbe von Dreieck ${d} unvollständig`);
  }
}

const schichten = (hoehe: number): Schichteinteilung => ({
  grenzen: (nr) => [(nr - 1) * 0.2, nr * 0.2],
  bei: (z) => Math.max(1, Math.floor(z / 0.2 + 1e-6) + 1),
  zahl: Math.max(1, Math.round(hoehe / 0.2)),
});

for (const pfad of process.argv.slice(2)) {
  const datei = basename(pfad);
  const [nrText, ...rest] = datei.replace('.daten', '').split('-');
  const nr = +nrText;
  const form = rest.join('-');
  const name = form.replace(/^(.*?)-(heil|loecher|boden-offen|verdreht|alles-verdreht|doppelt|flosse|splitter|zacken|delle|rauschen|kruemel|lose-ecken|innenwand|spiegel-hoehlung|nullflaeche|t-stoss|weit-weg)$/, '$1\t$2');
  const roh = readFileSync(pfad);
  const neu = () => new TeilBemalung(0, dekodieren(roh.buffer.slice(roh.byteOffset, roh.byteOffset + roh.byteLength)).teile[0]);
  const z = zufall(nr);
  const schritt = async (was: string, los: () => string | void | Promise<string | void>) => {
    writeSync(1, `ANFANG\t${nr}\t${was}\n`);
    const t = performance.now();
    let art = 'ok';
    let text = '';
    try {
      text = (await los()) ?? '';
    } catch (e) {
      const x = e as Error;
      art = x instanceof Nein || x.message.includes('größer als jeder Drucker') ? 'nein' : x instanceof Falsch ? 'FALSCH' : 'ABSTURZ';
      text = x.message + (art === 'ABSTURZ' ? ` ${x.stack?.split('\n')[1]?.trim().replace(/file:.*\/app\//, '')}` : '');
    }
    writeSync(1, `${nr}\t${name}\t${was}\t${art}\t${Math.round(performance.now() - t)}\t${text.replaceAll(/\s+/g, ' ')}\n`);
  };

  /** Zug wie in der Oberfläche: danach muss alles stimmen und „Zurück“ den alten Stand bringen */
  const formen = async (was: string, los: (f: Formung, tb: TeilBemalung, vorher: [number, number]) => string | void) =>
    schritt(was, () => {
      const tb = neu();
      const f = new Formung(tb);
      const o = offen(f.idx, f.nD);
      const pos = f.pos.slice(0, f.nP * 3);
      const idx = f.idx.slice(0, f.nD * 3);
      f.zugBeginnen();
      const text = los(f, tb, o);
      stimmig(f, tb, o);
      const zug: { vorher: Formstand; nachher: Formstand } | null = f.zugBeenden();
      if (!zug) return text;
      f.wiederherstellen(zug.vorher);
      if (!was.startsWith('reparieren') && !was.startsWith('beheben') && (f.nP * 3 !== pos.length || f.nD * 3 !== idx.length || pos.some((x, i) => x !== f.pos[i]) || idx.some((x, i) => x !== f.idx[i]))) falsch('„Zurück“ bringt nicht den alten Stand');
      f.wiederherstellen(zug.nachher);
      stimmig(f, tb, o);
      return text;
    });

  const probe = new Formung(neu());
  const { min, max } = probe.grenzen();
  const groesse = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  const d0 = Math.floor(z() * probe.nD);
  const punktAuf = (f: Formung, d: number, w = [0.3, 0.3, 0.4]): P3 => [0, 1, 2].map((i) => [0, 1, 2].reduce((s, e) => s + w[e] * f.pos[f.idx[d * 3 + e] * 3 + i], 0)) as P3;
  const m = punktAuf(probe, d0);
  const r = groesse * (0.03 + z() * 0.2);
  const h = r * (0.2 + z() * 0.6);

  let stellen: Stelle[] = [];
  await schritt('modellcheck', () => {
    const tb = neu();
    const teil: Pruefteil = { nr: 0, objekt: 0, platte: 0, positionen: tb.teil.positionen, indizes: tb.teil.indizes };
    const e = pruefenGanz([teil]);
    for (const s of e.stellen) if (![...s.mitte, s.radius, s.mass].every(Number.isFinite) || s.dreiecke.some((d) => d >= tb.dreiecke)) falsch(`Stelle ${s.art} ohne Ort`);
    stellen = e.stellen;
    return JSON.stringify(e.anzahl);
  });
  await formen('ziehen', (f) => void f.ziehen(f.ecken(d0), m, r, h));
  await formen('druecken', (f) => void f.ziehen(f.ecken(d0), m, r, -h));
  await formen('ziehen-riesig', (f) => void f.ziehen(f.ecken(d0), m, groesse * 2, h));
  await formen('ziehen-winzig', (f) => void f.ziehen(f.ecken(d0), m, 0.2, 0.1));
  await formen('glaetten', (f) => {
    for (let i = 0; i < 5; i++) f.glaetten(f.ecken(d0), m, r, 0.7);
  });
  for (const art of ['greifen', 'gummi'] as const)
    await formen(art, (f) => {
      const a: Aenderung = { dreiecke: new Set(), topologie: false };
      const g = art === 'gummi' ? f.gummiBeginnen(f.ecken(d0), m, r, a) : f.greifenBeginnen(f.ecken(d0), m, r, a);
      for (let i = 1; i <= 4; i++) f.greifenZiehen(g, [r * 0.3 * i, -r * 0.2 * i, r * 0.25 * i], r);
    });
  await formen('zacken', (f) => {
    const p = f.zackenFinden();
    if (!p.length) throw new Nein('keine Zacken');
    f.zackenGlaetten(p);
    return `${p.length} Zacken`;
  });
  // Bereich angemalt, dann jede Aktion
  const bereich = async (was: string, los: (f: Formung, a: Aenderung) => string | void) =>
    formen(`bereich-${was}`, (f, _tb, o) => {
      f.markieren(f.ecken(d0), m, r, false);
      f.maskeLueckenSchliessen();
      stimmig(f, _tb, o);
      return los(f, { dreiecke: new Set(), topologie: false });
    });
  for (const [was, hoehe] of [['heben', h], ['senken', -h]] as const) {
    await bereich(`${was}-hart`, (f, a) => void f.hubSetzen(muss(f.extrudieren(a)), hoehe));
    await bereich(`${was}-weich`, (f, a) => {
      const hub = f.weichVorbereiten(r * 0.3, a);
      if (!hub) throw new Nein('kein Hub');
      f.hubSetzen(hub, hoehe);
    });
  }
  await bereich('glaetten', (f) => void f.bereichGlaetten(0.7, 10));
  await bereich('ebnen', (f) => void muss(f.bereichEbnen()));
  await bereich('ecke', (f) => void muss(f.bereichEckeErgaenzen()));
  await bereich('neu-fuellen', (f) => {
    const nf = muss(f.bereichNeuFuellen());
    for (const art of ['glatt', 'flach', 'kanten'] as const) f.fuellungZeigen(nf, art, 0.5);
    return nf.kantenFehler ?? '';
  });
  const reparieren = (was: string, malen: (f: Formung) => void, anlass: Stelle | null) =>
    formen(was, (f) => {
      malen(f);
      // Das Anmalen ist in der Oberfläche ein eigener Schritt
      f.zugBeenden();
      f.zugBeginnen();
      if (!f.hatBereich) throw new Nein('nichts angemalt');
      const rep = new Reparatur(f, schichten(max[2]), anlass ? { art: anlass.art, mass: anlass.mass } as never : null);
      for (const _ of rep.rechnen());
      if (!rep.kandidaten.length) throw new Nein(rep.fehler ?? rep.tipp ?? 'nichts vorgeschlagen, ohne Satz');
      return `${rep.kandidaten.map((x) => x.art)}`;
    });
  await reparieren('reparieren', (f) => {
    f.markieren(f.ecken(d0), m, r, false);
    f.maskeLueckenSchliessen();
  }, null);
  const gesehen = new Set<string>();
  for (const s of stellen) {
    if (s.gross || gesehen.has(s.art)) continue;
    gesehen.add(s.art);
    await reparieren(`beheben-${s.art}`, (f) => void f.maskeSetzen(zumAnmalen(f, s)), s);
  }
  // Umranden: Klicks im Kreis um eine Stelle, einmal gerade und einmal mit Magnet
  const nx = probe.mittlereNormale(d0, m, r * 0.3);
  const auge: P3 = [0, 1, 2].map((i) => m[i] + nx[i] * groesse * 3) as P3;
  const u: P3 = Math.abs(nx[0]) < 0.6 ? [0, nx[2], -nx[1]] : [-nx[2], 0, nx[0]];
  const ul = Math.hypot(...u) || 1;
  const v: P3 = [nx[1] * u[2] - nx[2] * u[1], nx[2] * u[0] - nx[0] * u[2], nx[0] * u[1] - nx[1] * u[0]];
  const klicks: { d: number; p: P3 }[] = [];
  for (let i = 0; i < 6; i++) {
    const [c, s] = [Math.cos((i / 6) * 2 * Math.PI) * r, Math.sin((i / 6) * 2 * Math.PI) * r];
    const t = strahl(probe, auge, [0, 1, 2].map((j) => m[j] + (u[j] * c + v[j] * s) / ul - auge[j]) as P3);
    if (t) klicks.push(t);
  }
  for (const mit of [false, true])
    await formen(mit ? 'umranden-magnet' : 'umranden', (f, tb, o) => {
      if (klicks.length < 3) throw new Nein('zu wenige Klicks treffen');
      const punkte: { d: number; p: V3; auge: V3 }[] = [];
      klicks.forEach((a, i) => {
        punkte.push({ ...a, auge });
        if (!mit) return;
        const b = klicks[(i + 1) % klicks.length];
        const weg = magnetWeg(f, a, b);
        if (weg) for (const x of ruhigerWeg(f, weg, a.p, b.p)) punkte.push({ ...x, auge });
      });
      f.zugAbbrechen();
      const e = bereichBilden(f, punkte, punkte.map(() => auge), { d: d0, p: m });
      f.zugBeginnen();
      muss(e);
      stimmig(f, tb, o);
      const weg = zackenWeg(f);
      gueltig(weg, tb);
      for (const d of f.bereichDreiecke()) tb.setzen(d, blatt(3));
    });
  await schritt('biegen', () => {
    const tb = neu();
    const f = new Formung(tb);
    const b = new Biegung(graphBauen(f.pos, f.idx, f.nP, f.nD, 500));
    const sockel = sockelFinden(b.g, min[2], 0.5);
    if (sockel.size) b.halten(new Map(), null, new Map([...sockel.keys()].map((j) => [j, [b.g.knoten[j * 3], b.g.knoten[j * 3 + 1], b.g.knoten[j * 3 + 2]] as V3])));
    const j = Math.floor(z() * b.knotenZahl);
    b.nadelnSetzen(new Map([[j, [b.g.knoten[j * 3] + r, b.g.knoten[j * 3 + 1], b.g.knoten[j * 3 + 2] + r]], [0, [b.g.knoten[0], b.g.knoten[1], b.g.knoten[2]]]]));
    b.loesen();
    const aus = new Float64Array(b.g.punkte.length * 3);
    b.punkteRechnen(aus);
    if (!aus.every(Number.isFinite)) falsch('Punkt ist keine Zahl');
    let weit = 0;
    b.g.punkte.forEach((p, i) => (weit = Math.max(weit, Math.hypot(aus[i * 3] - f.pos[p * 3], aus[i * 3 + 1] - f.pos[p * 3 + 1], aus[i * 3 + 2] - f.pos[p * 3 + 2]))));
    if (weit > groesse * 4 + r * 4) falsch(`Punkt fliegt ${weit.toFixed(0)} mm weit`);
  });
  await schritt('fuellen', () => {
    const tb = neu();
    const fu = new Fueller(tb);
    for (const w of [null, 20, 60]) {
      const b = fu.bereich(d0, [0.3, 0.3, 0.4], w);
      if (!b) falsch('kein Bereich');
    }
    return `${inselnSuchen(fu, grenzenFuer(0.2)).length} Inseln`;
  });
  await schritt('raender-glaetten', async () => {
    const tb = neu();
    const e = await raenderGlaetten(tb, { breite: breiteVorschlag(tb) });
    gueltig(e.aenderungen, tb);
    return `${e.aenderungen.length}`;
  });
  for (const staerke of ['mittel', 'viel'] as const)
    await schritt(`optimieren-${staerke}`, async () => {
      const tb = neu();
      const e = await teilOptimieren(tb, { h0: 0.2, h: 0.2, staerke, raender: true, waagerecht: true });
      gueltig(e.aenderungen, tb);
      for (const { d, k: kn } of e.aenderungen) tb.setzen(d, kn);
      const p = schichtPlan([tb], 0.2, 0.2);
      if (!p) falsch('kein Schichtplan');
      return `${e.aenderungen.length}`;
    });
  await schritt('rand-nachziehen', () => {
    const tb = neu();
    const fu = new Fueller(tb);
    const [a, b] = [0, 1].map(() => {
      const p = punktAuf(probe, Math.floor(z() * probe.nD));
      return einrasten(fu, { p }, r * 2)?.p;
    });
    if (!a || !b) throw new Nein('kein Farbrand in der Nähe');
    const e = randNachziehen(fu, { p: a }, { p: b }, 8, 0.1);
    if (e.fehler) throw new Nein(e.fehler);
    gueltig(e.aenderungen, tb);
  });
}

function strahl(f: Formung, o: P3, r: P3): { d: number; p: P3 } | null {
  let [t, best] = [Infinity, -1];
  for (let d = 0; d < f.nD; d++) {
    const [a, b, c] = [0, 1, 2].map((k) => f.idx[d * 3 + k] * 3);
    const q = f.pos;
    const [e1, e2] = [[q[b] - q[a], q[b + 1] - q[a + 1], q[b + 2] - q[a + 2]], [q[c] - q[a], q[c + 1] - q[a + 1], q[c + 2] - q[a + 2]]];
    const h = [r[1] * e2[2] - r[2] * e2[1], r[2] * e2[0] - r[0] * e2[2], r[0] * e2[1] - r[1] * e2[0]];
    const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
    if (Math.abs(det) < 1e-12) continue;
    const s = [o[0] - q[a], o[1] - q[a + 1], o[2] - q[a + 2]];
    const u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
    const g = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = (r[0] * g[0] + r[1] * g[1] + r[2] * g[2]) / det;
    const w = (e2[0] * g[0] + e2[1] * g[1] + e2[2] * g[2]) / det;
    if (u >= 0 && v >= 0 && u + v <= 1 && w > 0 && w < t) [t, best] = [w, d];
  }
  return best < 0 ? null : { d: best, p: [o[0] + r[0] * t, o[1] + r[1] * t, o[2] + r[2] * t] };
}
