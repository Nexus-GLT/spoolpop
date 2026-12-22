// KI-Zusatz (Stufe 1): Farbvorschläge aus Claudes Antwort und der Ablauf eines Gesprächs mit
// nachgebautem Claude (kein Netz, kein Schlüssel, kein Guthaben)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hexLesen, naechstesFilament, ohneZuordnung, plaetzeVorschlag, scanAuftragAus, vorschlagPruefen, MAX_PLAETZE } from '../src/ki/fotofarben.ts';
import { Gespraech, type ClaudeAntwort, type Rueckmeldung } from '../src/ki/gespraech.ts';
import { WERKZEUGE, type KiKasten } from '../src/ki/werkzeuge.ts';

test('Farbe lesen: mit und ohne #, sonst null', () => {
  assert.equal(hexLesen('#3A8F2C'), '#3a8f2c');
  assert.equal(hexLesen('3a8f2c'), '#3a8f2c');
  assert.equal(hexLesen('grün'), null);
  assert.equal(hexLesen(12), null);
});

test('Nächstes Filament: Reinweiß wird ein Weiß, Signalrot wird ein Rot', () => {
  assert.match(naechstesFilament('#ffffff').farbe.name, /white/i);
  const rot = naechstesFilament('#d0021b').farbe.farbe;
  const r = parseInt(rot.slice(1, 3), 16), g = parseInt(rot.slice(3, 5), 16);
  assert.ok(r > 150 && g < 90, rot);
});

test('Vorschlag: gleiche Filamente teilen sich einen Platz, fehlende Gruppen behalten die Scanfarbe', () => {
  const gruppen = ['#3c8a3a', '#4a9a44', '#f4f4f0', '#e07020'];
  const v = vorschlagPruefen(
    { titel: 'Wie im Foto', zuordnung: [{ gruppe: 1, farbe: '#2f9e2f', wofuer: 'Körper' }, { gruppe: 2, farbe: '#2f9e2f', wofuer: 'Körper' }, { gruppe: 3, farbe: '#ffffff', wofuer: 'Bauch' }] },
    gruppen,
  );
  assert.equal(v.slots.length, 4);
  assert.equal(v.slots[0], v.slots[1], 'Gruppe 1 und 2 gleich');
  assert.notEqual(v.slots[0], v.slots[2]);
  assert.equal(v.filamente.length, 3);
  assert.deepEqual(v.filamente.map((f) => f.platz), [1, 2, 3]);
  assert.ok(v.filamente[0].wofuer.includes('Körper'));
  const a = scanAuftragAus(v, 4, 0.0004);
  assert.deepEqual(a.slots, v.slots);
  assert.equal(a.filamente!.length, 3);
  assert.equal(a.angleichen, false);
});

test('Vorschlag: höchstens 8 Plätze, auch bei 12 verschiedenen Farben', () => {
  const bunt = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#ffffff', '#000000', '#808080', '#ff8800', '#8800ff', '#884400'];
  const v = vorschlagPruefen({ titel: 'Bunt', zuordnung: bunt.map((farbe, i) => ({ gruppe: i + 1, farbe })) }, bunt);
  assert.ok(v.filamente.length <= MAX_PLAETZE);
  assert.ok(v.slots.every((s) => s >= 1 && s <= v.filamente.length));
});

test('Vorschlag: falsche Gruppe oder Farbe gibt eine klare Meldung', () => {
  assert.throws(() => vorschlagPruefen({ titel: 'x', zuordnung: [{ gruppe: 9, farbe: '#ffffff' }] }, ['#000000']), /Gruppe 9/);
  assert.throws(() => vorschlagPruefen({ titel: 'x', zuordnung: [{ gruppe: 1, farbe: 'rot' }] }, ['#000000']), /keine Farbe/);
  assert.throws(() => vorschlagPruefen({ titel: 'x', zuordnung: [] }, []), /farbgruppen_zeigen/);
});

test('Werkzeuge: Namen eindeutig, jedes Schema ohne Zusatzfelder', () => {
  const namen = WERKZEUGE.map((w) => w.name);
  assert.equal(new Set(namen).size, namen.length);
  for (const w of WERKZEUGE) assert.equal((w.input_schema as { additionalProperties: boolean }).additionalProperties, false, w.name);
});

// ---------- Gespräch mit nachgebautem Claude

const bild = { typ: 'image/png' as const, daten: 'iVBORw0KGgo=' };
function kasten(log: string[]): KiKasten {
  return {
    beschreiben: async () => (log.push('beschreiben'), { objekte: [{ nr: 0, name: 'Yoshi' }] }),
    bild: async (r) => (log.push(`bild:${r}`), bild),
    pruefen: async () => (log.push('pruefen'), { stellen: [] }),
    reparieren: async () => (log.push('reparieren'), 'repariert'),
    aufraeumen: async () => 'ok',
    glaetten: async () => (log.push('glaetten'), '12 Zacken geglättet.'),
    farbgruppen: async (n) => (log.push(`gruppen:${n}`), { farben: ['#3c8a3a', '#f4f4f0', '#e07020'], anteile: [0.6, 0.3, 0.1], bilder: [bild, bild] }),
    farbenVorschau: async () => bild,
    farbenAnwenden: async (v) => (log.push(`anwenden:${v.titel}`), 'gefärbt'),
    filamentSetzen: async () => 'ok',
    koerperBauen: async (name, k) => (log.push(`koerper:${name}:${k.length}`), 'gebaut'),
    groesse: async () => 'ok',
    ansichtenSpeichern: async () => 'gespeichert',
  };
}
function rueck(texte: string[], vorschlaege: number[] = []): Rueckmeldung {
  return { text: (t) => texte.push(t), schritt: () => {}, kosten: () => {}, vorschlaegeZeigen: (l) => vorschlaege.push(l.length) };
}
const antwort = (content: ClaudeAntwort['nachricht']['content'], stop: string, kosten = 0.1): ClaudeAntwort => ({ nachricht: { content, stop_reason: stop }, kosten_ct: kosten, monat_ct: 5 });
const aufruf = (id: string, name: string, input: Record<string, unknown> = {}) => ({ type: 'tool_use', id, name, input });

test('Gespräch: Yoshi glätten und nach Foto färben, Vorschläge zeigen und erst nach Wahl anwenden', async () => {
  const drehbuch: ClaudeAntwort[] = [
    antwort([{ type: 'text', text: 'Ich sehe mir Yoshi an.' }, aufruf('a', 'platte_beschreiben'), aufruf('b', 'bild_machen', { richtung: 'iso' })], 'tool_use'),
    antwort([aufruf('c', 'glaetten'), aufruf('d', 'farbgruppen_zeigen', { anzahl: 3 })], 'tool_use'),
    antwort(
      [
        aufruf('e', 'farben_vorschlagen', {
          vorschlaege: [
            { titel: 'Wie im Foto', zuordnung: [{ gruppe: 1, farbe: '#2f9e2f' }, { gruppe: 2, farbe: '#ffffff' }, { gruppe: 3, farbe: '#ff7a00' }] },
            { titel: 'Kräftiger', zuordnung: [{ gruppe: 1, farbe: '#00b000' }, { gruppe: 2, farbe: '#ffffff' }, { gruppe: 3, farbe: '#ff4000' }] },
          ],
        }),
      ],
      'tool_use',
    ),
    antwort([{ type: 'text', text: 'Such dir einen Vorschlag aus.' }], 'end_turn'),
    // zweiter Satz: Nutzer wählt
    antwort([aufruf('f', 'farben_anwenden', { vorschlag: 2 })], 'tool_use'),
    antwort([{ type: 'text', text: 'Fertig gefärbt.' }], 'end_turn'),
  ];
  const anfragen: Record<string, unknown>[] = [];
  const claude = async (a: Record<string, unknown>) => {
    anfragen.push(structuredClone(a));
    return drehbuch.shift()!;
  };
  const log: string[] = [];
  const texte: string[] = [];
  const vorschlaege: number[] = [];
  const g = new Gespraech(claude, kasten(log));
  const kosten = await g.sagen('Zieh den Yoshi glatt und färbe ihn wie auf dem Foto', [{ typ: 'image/jpeg', daten: 'abc' }], rueck(texte, vorschlaege));
  assert.ok(Math.abs(kosten - 0.4) < 1e-9);
  assert.deepEqual(log, ['beschreiben', 'bild:iso', 'glaetten', 'gruppen:3']);
  assert.deepEqual(vorschlaege, [2]);
  assert.deepEqual(texte, ['Ich sehe mir Yoshi an.', 'Such dir einen Vorschlag aus.']);
  // Foto steht vor dem Text im ersten Satz
  const erste = (anfragen[0].messages as { content: { type: string }[] }[])[0].content;
  assert.deepEqual(erste.map((b) => b.type), ['image', 'text']);
  // Werkzeug-Ergebnisse gehen mit passender Kennung zurück
  const zweite = anfragen[1].messages as { role: string; content: { type: string; tool_use_id?: string }[] }[];
  assert.deepEqual(zweite.at(-1)!.content.map((b) => b.tool_use_id), ['a', 'b']);
  await g.sagen('Nimm Vorschlag 2.', [], rueck(texte));
  assert.equal(log.at(-1), 'anwenden:Kräftiger');
  assert.equal(texte.at(-1), 'Fertig gefärbt.');
  assert.equal(drehbuch.length, 0);
});

test('Gespräch: Fehler im Werkzeug geht als Fehler an Claude, das Gespräch läuft weiter', async () => {
  const drehbuch = [antwort([aufruf('a', 'farben_anwenden', { vorschlag: 1 })], 'tool_use'), antwort([{ type: 'text', text: 'Erst Gruppen.' }], 'end_turn')];
  const anfragen: Record<string, unknown>[] = [];
  const g = new Gespraech(async (a) => (anfragen.push(structuredClone(a)), drehbuch.shift()!), kasten([]));
  await g.sagen('Färb ihn', [], rueck([]));
  const letzte = (anfragen[1].messages as { content: { is_error?: boolean; content: unknown }[] }[]).at(-1)!.content[0];
  assert.equal(letzte.is_error, true);
  assert.match(String(letzte.content), /Vorschlag 1 gibt es nicht/);
});

test('Gespräch: Fliegenpilz aus Grundkörpern', async () => {
  const log: string[] = [];
  const pilz = {
    name: 'Fliegenpilz',
    verschmelzen: true,
    koerper: [
      { art: 'zylinder', x: 128, y: 128, z: 0, durchmesser: 14, hoehe: 30, platz: 1 },
      { art: 'kugel', x: 128, y: 128, z: 18, durchmesser: 44, platz: 2, hoehe_faktor: 0.5 },
    ],
  };
  const drehbuch = [antwort([aufruf('a', 'koerper_bauen', pilz)], 'tool_use'), antwort([{ type: 'text', text: 'Dein Pilz steht auf der Platte.' }], 'end_turn')];
  const g = new Gespraech(async () => drehbuch.shift()!, kasten(log));
  await g.sagen('Bau mir einen Fliegenpilz', [], rueck([]));
  assert.deepEqual(log, ['koerper:Fliegenpilz:2']);
});

test('Gespräch: Fehler beim Aufruf lässt einen gültigen Verlauf zurück', async () => {
  let n = 0;
  const g = new Gespraech(async () => {
    if (n++ === 0) return antwort([aufruf('a', 'glaetten')], 'tool_use');
    throw new Error('Claude ist nicht erreichbar.');
  }, kasten([]));
  await assert.rejects(g.sagen('Glätten', [], rueck([])), /nicht erreichbar/);
  // Verlauf: Satz, Aufruf, Ergebnis – das nächste Mal kann es weitergehen
  assert.deepEqual(g.verlauf.map((e) => e.role), ['user', 'assistant', 'user']);
  const g2 = new Gespraech(async () => {
    throw new Error('weg');
  }, kasten([]));
  await assert.rejects(g2.sagen('Hallo', [], rueck([])));
  assert.equal(g2.verlauf.length, 0, 'unbeantworteter Satz fällt weg');
});

test('Gespräch: Abbrechen hält vor dem nächsten Schritt an', async () => {
  const texte: string[] = [];
  let g: Gespraech;
  g = new Gespraech(async () => (g.abbrechen(), antwort([aufruf('a', 'glaetten')], 'tool_use')), kasten([]));
  await g.sagen('Glätten', [], rueck(texte));
  assert.match(texte.at(-1)!, /Abgebrochen/);
  const letzte = g.verlauf.at(-1)!;
  assert.equal(letzte.role, 'user');
  assert.equal((letzte.content[0] as { is_error: boolean }).is_error, true);
});

test('Bemaltes Modell: Vorschlag tauscht nur die genannten Filamentplätze, nichts wird zusammengelegt', () => {
  // Gruppen = belegte Plätze 1, 3, 4 (Platz 2 ist frei)
  const v = plaetzeVorschlag(
    { titel: 'Wie im Foto', zuordnung: [{ gruppe: 1, farbe: '#1a1a1a', wofuer: 'Umhang' }, { gruppe: 3, farbe: '#1a1a1a', wofuer: 'Maske' }] },
    ['#808080', '#ffffff', '#3050a0'],
    [1, 3, 4],
  );
  assert.equal(v.art, 'plaetze');
  assert.deepEqual(v.slots, [1, 3, 4]);
  // Gruppe 2 (Platz 3) bleibt, wie sie ist; gleiche Farben bleiben auf ihren eigenen Plätzen
  assert.deepEqual(v.filamente.map((f) => f.platz), [1, 4]);
  assert.equal(v.filamente[0].farbe, v.filamente[1].farbe);
  assert.equal(v.filamente[1].wofuer, 'Maske');
  assert.throws(() => plaetzeVorschlag({ titel: 'x', zuordnung: [] }, ['#808080'], [1]), /keiner Gruppe/);
  assert.throws(() => plaetzeVorschlag({ titel: 'x', zuordnung: [{ gruppe: 2, farbe: '#000000' }] }, ['#808080'], [1]), /Gruppe 2 gibt es nicht/);
});

test('Vergessene Gruppen werden gefunden', () => {
  assert.deepEqual(ohneZuordnung({ titel: 'x', zuordnung: [{ gruppe: 2, farbe: '#000000' }] }, 4), [1, 3, 4]);
  assert.deepEqual(ohneZuordnung({ titel: 'x', zuordnung: [] }, 0), []);
});

test('Gespräch: bemaltes Modell nach Foto – Gruppen sind Plätze, Anwenden tauscht nur Filamente', async () => {
  const log: string[] = [];
  const k: KiKasten = {
    ...kasten(log),
    farbgruppen: async (n) => (
      log.push(`gruppen:${n}`),
      { art: 'plaetze', farben: ['#808080', '#ffffff'], anteile: [0.7, 0.3], plaetze: [1, 3], namen: ['PLA Basic Gray', 'PLA Basic Jade White'], bilder: [bild] }
    ),
    farbenAnwenden: async (v) => (log.push(`anwenden:${v.art}:${v.filamente.map((f) => f.platz).join('+')}`), 'getauscht'),
  };
  const drehbuch = [
    antwort([aufruf('a', 'farbgruppen_zeigen', {})], 'tool_use'),
    antwort([aufruf('b', 'farben_vorschlagen', { vorschlaege: [{ titel: 'Wie im Foto', zuordnung: [{ gruppe: 1, farbe: '#202020' }, { gruppe: 2, farbe: '#f0c000' }] }] })], 'tool_use'),
    antwort([aufruf('c', 'farben_anwenden', { vorschlag: 1 })], 'tool_use'),
    antwort([{ type: 'text', text: 'Fertig.' }], 'end_turn'),
  ];
  const anfragen: Record<string, unknown>[] = [];
  const g = new Gespraech(async (a) => (anfragen.push(structuredClone(a)), drehbuch.shift()!), k);
  await g.sagen('Färbe ihn wie auf dem Foto', [], rueck([]));
  // ohne „anzahl“ gilt der Standard 8 (zählt bei Plätzen nicht)
  assert.deepEqual(log, ['gruppen:8', 'anwenden:plaetze:1+3']);
  const ergebnis = JSON.stringify((anfragen[1].messages as { content: unknown }[]).at(-1));
  assert.match(ergebnis, /Filamentplatz 3/);
  assert.match(ergebnis, /die Bemalung bleibt/);
});

test('Gespräch: Hinweis an Claude, wenn ein Scan-Vorschlag Gruppen vergisst', async () => {
  const drehbuch = [
    antwort([aufruf('a', 'farbgruppen_zeigen', { anzahl: 3 })], 'tool_use'),
    antwort([aufruf('b', 'farben_vorschlagen', { vorschlaege: [{ titel: 'Halb', zuordnung: [{ gruppe: 1, farbe: '#2f9e2f' }] }] })], 'tool_use'),
    antwort([{ type: 'text', text: 'Bitte wählen.' }], 'end_turn'),
  ];
  const anfragen: Record<string, unknown>[] = [];
  const g = new Gespraech(async (a) => (anfragen.push(structuredClone(a)), drehbuch.shift()!), kasten([]));
  await g.sagen('Färbe ihn grün', [], rueck([]));
  assert.match(JSON.stringify((anfragen[2].messages as { content: unknown }[]).at(-1)), /Gruppe 2, 3 hast du keine Farbe gegeben/);
});

test('Bemaltes Modell: Material des Platzes bleibt, wenn es den Farbton dort gibt, sonst Wechsel mit Hinweis', () => {
  // Platz 1 hat PETG HF: Schwarz gibt es dort → bleibt PETG HF
  const v = plaetzeVorschlag({ titel: 'x', zuordnung: [{ gruppe: 1, farbe: '#101010' }, { gruppe: 2, farbe: '#7a2bd0' }] }, ['#ffd00b', '#9b9ea0'], [1, 2], ['Bambu PETG HF', 'Bambu PLA Silk']);
  assert.equal(v.filamente[0].name, 'Bambu PETG HF');
  assert.equal(v.filamente[0].materialVorher, undefined);
  // unbekanntes Material (z. B. Fremdfilament): wie bisher PLA Basic/Matte, ohne Wechsel-Hinweis
  const u = plaetzeVorschlag({ titel: 'x', zuordnung: [{ gruppe: 1, farbe: '#101010' }] }, ['#ffd00b'], [1], ['Generic PLA']);
  assert.match(u.filamente[0].name, /PLA (Basic|Matte)/);
  assert.equal(u.filamente[0].materialVorher, undefined);
});
