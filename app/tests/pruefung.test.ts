// Tests für den Modell-Check (0.9.12): Was findet er, und was darf er nicht melden?
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_STELLEN, pruefenGanz, stellenText, zaehlText, type Pruefteil } from '../src/pruefung.ts';
import { kugel, quader } from './netze.ts';

type Netz = { pos: number[]; idx: number[] };

/** Quader von lo bis hi, die längste Seite in n Feldern */
function kasten(lo: number[], hi: number[], n = 4): Netz {
  const l = hi.map((h, k) => h - lo[k]);
  return quader(lo, l, Math.max(...l) / n);
}
function ball(r: number, stufen: number, mitte: [number, number, number]): Netz {
  const t = kugel(r, stufen, mitte);
  return { pos: [...t.teil.positionen], idx: [...t.teil.indizes] };
}
function zusammen(...netze: Netz[]): Netz {
  const aus: Netz = { pos: [], idx: [] };
  for (const n of netze) {
    const ab = aus.pos.length / 3;
    aus.pos.push(...n.pos);
    aus.idx.push(...n.idx.map((i) => i + ab));
  }
  return aus;
}
const teil = (n: Netz, nr = 0, objekt = nr): Pruefteil => ({ nr, objekt, platte: 0, positionen: new Float32Array(n.pos), indizes: new Uint32Array(n.idx) });
const umgestuelpt = (n: Netz): Netz => ({ pos: n.pos, idx: n.idx.map((_, i) => n.idx[i - (i % 3) + [0, 2, 1][i % 3]]) });
const arten = (r: ReturnType<typeof pruefenGanz>) => r.stellen.map((s) => s.art);

test('Heile Körper: nichts zu melden', () => {
  for (const n of [kasten([0, 0, 0], [20, 20, 20]), ball(15, 4, [0, 0, 15]), umgestuelpt(kasten([0, 0, 0], [20, 20, 20]))]) {
    const r = pruefenGanz([teil(n)]);
    assert.deepEqual(arten(r), []);
    assert.equal(zaehlText(r.anzahl), '');
  }
});

test('Loch: gefunden mit Breite und Rand; offener Boden gilt als groß', () => {
  const n = ball(15, 4, [0, 0, 15]);
  // Fächer um einen Punkt an der Seite heraus
  let v = 0;
  for (let i = 0; i < n.pos.length / 3; i++) if (n.pos[i * 3] > n.pos[v * 3]) v = i;
  const idx: number[] = [];
  for (let d = 0; d < n.idx.length; d += 3) if (!n.idx.slice(d, d + 3).includes(v)) idx.push(...n.idx.slice(d, d + 3));
  const r = pruefenGanz([teil({ pos: n.pos, idx })]);
  assert.deepEqual(arten(r), ['loch']);
  assert.ok(!r.stellen[0].gross);
  assert.ok(r.stellen[0].mitte[0] > 12, 'an der richtigen Seite');
  assert.match(stellenText(r.stellen[0]), /^Loch, \d,\d mm breit$/);

  const k = kasten([0, 0, 0], [20, 20, 20]);
  const ohneBoden: number[] = [];
  for (let d = 0; d < k.idx.length; d += 3) if (!k.idx.slice(d, d + 3).every((i) => k.pos[i * 3 + 2] === 0)) ohneBoden.push(...k.idx.slice(d, d + 3));
  const b = pruefenGanz([teil({ pos: k.pos, idx: ohneBoden })], { nur: ['loch'] });
  assert.deepEqual(arten(b), ['loch']);
  assert.equal(b.stellen[0].gross, true);
});

test('Nicht verbundene Naht ist kein Loch', () => {
  // Zwei halbe Kästen, an der Trennfläche offen, die Randpunkte liegen aufeinander
  const ohne = (n: Netz, x: number) => {
    const idx: number[] = [];
    for (let d = 0; d < n.idx.length; d += 3) if (!n.idx.slice(d, d + 3).every((i) => n.pos[i * 3] === x)) idx.push(...n.idx.slice(d, d + 3));
    return { pos: n.pos, idx };
  };
  const r = pruefenGanz([teil(zusammen(ohne(kasten([0, 0, 0], [10, 20, 20]), 10), ohne(kasten([10, 0, 0], [20, 20, 20]), 10)))], { nur: ['loch'] });
  assert.deepEqual(arten(r), []);
});

test('Zacken und Krümel', () => {
  const n = ball(15, 4, [0, 0, 15]);
  let v = 0;
  for (let i = 0; i < n.pos.length / 3; i++) if (n.pos[i * 3] > n.pos[v * 3]) v = i;
  n.pos[v * 3] += 8;
  const r = pruefenGanz([teil(zusammen(n, ball(0.8, 1, [30, 0, 5])))]);
  assert.deepEqual(arten(r), ['zacken', 'kruemel']);
  assert.ok(Math.abs(r.stellen[0].mass - 8) < 0.5, `Länge ${r.stellen[0].mass}`);
  assert.equal(zaehlText(r.anzahl), '1 Zacken und 1 loser Krümel');
});

test('Dünne Wand: stehend unter 0,8 mm, liegend erst unter 0,4 mm', () => {
  const wand = (d: number) => pruefenGanz([teil(kasten([0, 0, 0], [d, 20, 20]))], { nur: ['duenn'] });
  const duenn = wand(0.5);
  assert.deepEqual(arten(duenn), ['duenn']);
  assert.ok(Math.abs(duenn.stellen[0].mass - 0.5) < 0.01);
  assert.equal(stellenText(duenn.stellen[0]), 'Dünne Wand, nur 0,5 mm dick');
  assert.deepEqual(arten(wand(1.2)), []);
  const platte = (h: number) => arten(pruefenGanz([teil(kasten([0, 0, 0], [20, 20, h]))], { nur: ['duenn'] }));
  assert.deepEqual(platte(0.6), []);
  assert.deepEqual(platte(0.2), ['duenn']);
});

test('Dünnes Stück, das an einem dicken liegt oder darin steckt, ist keine dünne Wand', () => {
  const dick = kasten([0, 0, 0], [10, 20, 20]);
  assert.deepEqual(arten(pruefenGanz([teil(dick, 0), teil(kasten([10, 2, 2], [10.5, 18, 18]), 1, 0)], { nur: ['duenn'] })), []);
  assert.deepEqual(arten(pruefenGanz([teil(dick, 0), teil(kasten([9.8, 2, 2], [10.3, 18, 18]), 1, 0)], { nur: ['duenn'] })), []);
});

test('Schwebende Stücke: lose in der Luft ja, berührend, steckend oder als Hohlraum nein', () => {
  const unten = kasten([0, 0, 0], [20, 20, 10]);
  const schwebt = (n: Netz) => pruefenGanz([teil(unten, 0), teil(n, 1, 0)], { nur: ['schwebt'] });
  const frei = schwebt(kasten([5, 5, 12], [15, 15, 22]));
  assert.deepEqual(arten(frei), ['schwebt']);
  assert.equal(frei.stellen[0].teil, 1);
  assert.equal(frei.stellen[0].ganz, false);
  assert.equal(stellenText(frei.stellen[0]), 'Loses Stück, hängt 12 mm hoch in der Luft');
  assert.deepEqual(arten(schwebt(kasten([5, 5, 10], [15, 15, 20]))), []);
  // Kreuz: kein Punkt des einen liegt im anderen
  assert.deepEqual(arten(schwebt(kasten([-5, 8, 4], [25, 12, 6], 1))), []);
  assert.deepEqual(arten(schwebt(umgestuelpt(kasten([5, 5, 3], [15, 15, 7])))), []);
  // Kette: das dritte hängt am zweiten, das auf dem ersten steht
  const kette = pruefenGanz([teil(unten, 0), teil(kasten([5, 5, 10], [15, 15, 20]), 1, 0), teil(kasten([5, 5, 20], [15, 15, 30]), 2, 0)], { nur: ['schwebt'] });
  assert.deepEqual(arten(kette), []);
  // Ein ganzes Objekt über der Platte
  const ganz = pruefenGanz([teil(kasten([0, 0, 3], [20, 20, 10]))], { nur: ['schwebt'] });
  assert.equal(ganz.stellen[0].ganz, true);
  assert.equal(stellenText(ganz.stellen[0]), 'Hängt 3,0 mm über der Platte');
});

test('Viele Stellen: gezählt werden alle, gezeigt die größten', () => {
  const kr = Array.from({ length: 30 }, (_, i) => ball(0.3 + i * 0.02, 1, [30 + i * 3, 0, 5]));
  const r = pruefenGanz([teil(zusammen(ball(15, 4, [0, 0, 15]), ...kr))]);
  assert.equal(r.anzahl.kruemel, 30);
  assert.equal(r.stellen.length, MAX_STELLEN);
  assert.ok(r.stellen[0].mass > r.stellen[19].mass);
});

// ------------------------------------------------------------ Heile Modelle mit scharfen Kanten und mehreren Stücken

/** Fläche in der Ebene y = 0 (Punkte x, z gegen den Uhrzeigersinn) nach hinten zu einem Körper ziehen */
function scheibe(punkte: number[][], dicke: number): Netz {
  const n = punkte.length;
  const pos = [...punkte.flatMap(([x, z]) => [x, 0, z]), ...punkte.flatMap(([x, z]) => [x, dicke, z])];
  const idx: number[] = [];
  for (let i = 1; i + 1 < n; i++) idx.push(0, i, i + 1, n, n + i + 1, n + i);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    idx.push(i, n + i, n + j, i, n + j, j);
  }
  return { pos, idx };
}
/** Spitzer Kegel mit m Ringen */
function kegel(r: number, h: number, n: number, m: number, mitte: number[] = [0, 0, 0]): Netz {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j < m; j++)
    for (let i = 0; i < n; i++) {
      const w = (i / n) * Math.PI * 2;
      pos.push(mitte[0] + Math.cos(w) * r * (1 - j / m), mitte[1] + Math.sin(w) * r * (1 - j / m), mitte[2] + (h * j) / m);
    }
  const oben = pos.length / 3;
  pos.push(mitte[0], mitte[1], mitte[2] + h, ...mitte);
  for (let i = 0; i < n; i++) {
    const k = (i + 1) % n;
    for (let j = 0; j + 1 < m; j++) idx.push(j * n + i, j * n + k, (j + 1) * n + k, j * n + i, (j + 1) * n + k, (j + 1) * n + i);
    idx.push((m - 1) * n + i, (m - 1) * n + k, oben, oben + 1, k, i);
  }
  return { pos, idx };
}

test('Scharfe Kanten und Spitzen, die zur Form gehören, sind keine Zacken', () => {
  const formen: [string, Netz][] = [
    ['Würfel', quader([0, 0, 0], [20, 20, 20], 20)],
    ['Würfel fein', kasten([0, 0, 0], [20, 20, 20], 10)],
    ['Keil', scheibe([[0, 0], [30, 0], [0, 6]], 10)],
    ['Klinge', scheibe([[0, 0], [30, 0], [0, 6]], 1)],
    ['Kegel', kegel(5, 30, 16, 1)],
    ['Kegel fein', kegel(5, 30, 16, 12)],
    ['Pyramide', kegel(4, 30, 4, 1)],
  ];
  for (const [name, n] of formen) for (const k of [n, umgestuelpt(n)]) assert.deepEqual(arten(pruefenGanz([teil(k)], { nur: ['zacken'] })), [], `${name}${k === n ? '' : ' umgestülpt'}`);
});

test('Ein Zacken wird auch auf der Würfelfläche gefunden, auch wenn innen und außen vertauscht sind', () => {
  const n = kasten([0, 0, 0], [20, 20, 20], 10);
  for (let v = 0; v < n.pos.length; v += 3) if (n.pos[v] === 10 && n.pos[v + 1] === 10 && n.pos[v + 2] === 20) n.pos[v + 2] += 9;
  for (const k of [n, umgestuelpt(n)]) assert.deepEqual(arten(pruefenGanz([teil(k)], { nur: ['zacken'] })), ['zacken']);
});

test('Zwei getrennte Stücke: kein Krümel, auch nicht, wenn eins viel kleiner ist', () => {
  assert.deepEqual(arten(pruefenGanz([teil(zusammen(ball(15, 4, [0, 0, 15]), ball(15, 4, [40, 0, 15])))])), []);
  // 10 mm neben 100 mm: 1 % der Fläche, trotzdem ein eigenes Stück
  assert.deepEqual(arten(pruefenGanz([teil(zusammen(ball(50, 4, [0, 0, 50]), ball(5, 3, [80, 0, 5])))])), []);
  // Hängt es in der Luft, meldet es sich als loses Stück
  assert.deepEqual(arten(pruefenGanz([teil(zusammen(ball(50, 4, [0, 0, 50]), ball(5, 3, [80, 0, 30])))])), ['schwebt']);
});

test('Zwei Hüllen, die sich fast berühren, sind keine dünne Wand', () => {
  const links = kasten([0, 0, 0], [10, 20, 20]);
  const rechts = kasten([10.1, 0, 0], [20, 20, 20]);
  const duenn = (...n: Netz[]) => arten(pruefenGanz([teil(zusammen(...n))], { nur: ['duenn'] }));
  assert.deepEqual(duenn(links, rechts), []);
  // Innen und außen vertauscht: eins, das andere, beide
  assert.deepEqual(duenn(umgestuelpt(links), rechts), []);
  assert.deepEqual(duenn(links, umgestuelpt(rechts)), []);
  assert.deepEqual(duenn(umgestuelpt(links), umgestuelpt(rechts)), []);
  // Ein Hohlraum im Stück macht dagegen wirklich eine dünne Wand
  assert.deepEqual(duenn(kasten([0, 0, 0], [20, 20, 20]), umgestuelpt(kasten([0.5, 3, 3], [17, 17, 17]))), ['duenn']);
  // Ein umgestülptes dünnes Stück neben einem großen auch
  assert.deepEqual(duenn(kasten([0, 0, 0], [20, 20, 20]), umgestuelpt(kasten([30, 0, 0], [30.5, 20, 20]))), ['duenn']);
});
