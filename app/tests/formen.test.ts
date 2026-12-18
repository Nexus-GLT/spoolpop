// Tests für das Formen-Werkzeug (Ziehen, Greifen, Glätten, Verfeinern). Start: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blattBei, lesen, type Knoten } from '../src/baum.ts';
import { TeilBemalung } from '../src/bemalung.ts';
import { FEINHEIT, Formung, formKodieren, gummiAbfall, neuAbtasten } from '../src/formen.ts';
import { kugel, pruefeDicht, quader, teilAus, volumen } from './netze.ts';

function oben(f: Formung): number {
  let beste = 0;
  for (let v = 1; v < f.nP; v++) if (f.pos[v * 3 + 2] > f.pos[beste * 3 + 2]) beste = v;
  return beste;
}

function treffer(f: Formung, v: number): number {
  return f.stern[v][0];
}

test('Ziehen hebt die Fläche an und lässt den Rest in Ruhe', () => {
  const tb = kugel(20, 3);
  const f = new Formung(tb);
  const v0 = oben(f);
  const z0 = f.pos[v0 * 3 + 2];
  const unten = f.pos.slice(0, f.nP * 3).reduce((m, x, i) => (i % 3 === 2 ? Math.min(m, x) : m), Infinity);
  const vol0 = volumen(f);
  f.zugBeginnen();
  const a = f.ziehen(f.ecken(treffer(f, v0)), [0, 0, 20], 8, 2);
  const zug = f.zugBeenden();
  assert.ok(zug, 'Zug hat etwas geändert');
  assert.ok(a.dreiecke.size > 0);
  assert.ok(Math.abs(f.pos[v0 * 3 + 2] - (z0 + 2)) < 0.15, `Spitze bei ${f.pos[v0 * 3 + 2]}`);
  // die Unterseite bleibt, wo sie war
  const unten2 = f.pos.slice(0, f.nP * 3).reduce((m, x, i) => (i % 3 === 2 ? Math.min(m, x) : m), Infinity);
  assert.equal(unten2, unten);
  assert.ok(volumen(f) > vol0, 'Volumen wächst beim Ziehen');
  pruefeDicht(f);
  // Daten des Teils zeigen auf die neuen Puffer
  assert.equal(tb.teil.positionen.length, f.nP * 3);
  assert.equal(tb.teil.filament.length, f.nD);
  assert.equal(tb.teil.kopf.dreiecke, f.nD);
});

test('Drücken (negative Höhe) senkt die Fläche', () => {
  const f = new Formung(kugel(20, 3));
  const v0 = oben(f);
  const z0 = f.pos[v0 * 3 + 2];
  const vol0 = volumen(f);
  f.ziehen(f.ecken(treffer(f, v0)), [0, 0, 20], 8, -2);
  assert.ok(f.pos[v0 * 3 + 2] < z0 - 1.8);
  assert.ok(volumen(f) < vol0);
  pruefeDicht(f);
});

test('Ein kleiner Pinsel auf groben Dreiecken verfeinert das Netz erst', () => {
  // Würfel 40 mm aus 12 Dreiecken
  const p = [0, 0, 0, 40, 0, 0, 40, 40, 0, 0, 40, 0, 0, 0, 40, 40, 0, 40, 40, 40, 40, 0, 40, 40];
  const idx = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  const f = new Formung(teilAus(p, idx));
  pruefeDicht(f);
  f.zugBeginnen();
  // Treffer auf dem Deckel (z = 40), Dreieck 2
  const a = f.ziehen(f.ecken(2), [20, 20, 40], 4, 1.5);
  const zug = f.zugBeenden()!;
  assert.ok(a.topologie, 'Dreiecke dazugekommen');
  assert.ok(zug.vorher.topo && zug.nachher.topo);
  assert.ok(f.nD > 12);
  pruefeDicht(f);
  // In der Pinselkugel sind alle Kanten höchstens r/FEINHEIT lang
  const lmax = 4 / FEINHEIT;
  let hoch = 0;
  for (let d = 0; d < f.nD; d++) {
    const ecken = [0, 1, 2].map((k) => f.idx[d * 3 + k]);
    const mitte = [0, 1, 2].map((i) => ecken.reduce((s, v) => s + f.pos[v * 3 + i], 0) / 3);
    if (Math.hypot(mitte[0] - 20, mitte[1] - 20) > 3 || mitte[2] < 39) continue;
    for (let k = 0; k < 3; k++) {
      const u = ecken[k], w = ecken[(k + 1) % 3];
      const l = Math.hypot(...[0, 1, 2].map((i) => f.pos[u * 3 + i] - f.pos[w * 3 + i]));
      assert.ok(l <= lmax * 1.001 + 1e-6, `Kante ${l} zu lang`);
    }
    hoch = Math.max(hoch, mitte[2]);
  }
  assert.ok(hoch > 41, `Beule ${hoch}`);
  // Seiten des Würfels sind unberührt
  for (let v = 0; v < 8; v++) assert.deepEqual([...f.pos.slice(v * 3, v * 3 + 3)], p.slice(v * 3, v * 3 + 3));
});

test('Rückgängig holt Lage und Netz genau zurück', () => {
  const tb = kugel(15, 2);
  tb.teil.scanfarben = new Uint8Array(tb.teil.filament.length * 3).map((_, i) => (i * 7) % 256);
  const f = new Formung(tb);
  const pos0 = f.pos.slice(0, f.nP * 3);
  const idx0 = f.idx.slice(0, f.nD * 3);
  const scan0 = f.scan!.slice(0, f.nD * 3);
  f.zugBeginnen();
  f.ziehen(f.ecken(treffer(f, oben(f))), [0, 0, 15], 3, 3);
  const zug = f.zugBeenden()!;
  const pos1 = f.pos.slice(0, f.nP * 3);
  const nD1 = f.nD;
  assert.ok(nD1 > idx0.length / 3);
  f.wiederherstellen(zug.vorher);
  assert.deepEqual(f.pos.slice(0, f.nP * 3), pos0);
  assert.deepEqual(f.idx.slice(0, f.nD * 3), idx0);
  assert.deepEqual(tb.teil.scanfarben, scan0);
  pruefeDicht(f);
  f.wiederherstellen(zug.nachher);
  assert.equal(f.nD, nD1);
  assert.deepEqual(f.pos.slice(0, f.nP * 3), pos1);
  pruefeDicht(f);
  // Die Stände selbst bleiben unverändert, auch wenn weiter geformt wird
  f.zugBeginnen();
  f.ziehen(f.ecken(treffer(f, oben(f))), [0, 0, 18], 3, 3);
  f.zugBeenden();
  assert.deepEqual(zug.nachher.positionen, pos1);
});

test('Neue Dreiecke erben Filament und Scanfarbe', () => {
  const tb = kugel(15, 1);
  const n = tb.teil.filament.length;
  tb.teil.filament.fill(3);
  tb.teil.scanfarben = new Uint8Array(n * 3).fill(200);
  const f = new Formung(tb);
  f.ziehen(f.ecken(treffer(f, oben(f))), [0, 0, 15], 2, 1);
  assert.ok(f.nD > n);
  for (let d = 0; d < f.nD; d++) assert.equal(f.fil[d], 3);
  for (let i = 0; i < f.nD * 3; i++) assert.equal(f.scan![i], 200);
});

function laengsteKante(f: Formung): number {
  let l = 0;
  for (let d = 0; d < f.nD; d++) {
    for (let k = 0; k < 3; k++) {
      const u = f.idx[d * 3 + k], w = f.idx[d * 3 + ((k + 1) % 3)];
      l = Math.max(l, Math.hypot(...[0, 1, 2].map((i) => f.pos[u * 3 + i] - f.pos[w * 3 + i])));
    }
  }
  return l;
}

test('Greifen zieht die Mitte mit, den Rand weich', () => {
  const f = new Formung(kugel(20, 3));
  const vorher = laengsteKante(f);
  const v0 = oben(f);
  const z0 = f.pos[v0 * 3 + 2];
  f.zugBeginnen();
  const vorbereitung = { dreiecke: new Set<number>(), topologie: false };
  const g = f.greifenBeginnen(f.ecken(treffer(f, v0)), [0, 0, 20], 10, vorbereitung);
  assert.ok(g.punkte.length > 5);
  for (let s = 1; s <= 5; s++) f.greifenZiehen(g, [0, 0, 2 * s], 10);
  f.zugBeenden();
  assert.ok(Math.abs(f.pos[v0 * 3 + 2] - (z0 + 10)) < 0.05, `Spitze ${f.pos[v0 * 3 + 2]}`);
  pruefeDicht(f);
  // gedehnte Flanken wurden verfeinert: keine Kante länger als vorher oder als r/FEINHEIT
  assert.ok(laengsteKante(f) <= Math.max(vorher, 10 / FEINHEIT) * 1.01, `${laengsteKante(f)} > ${vorher}`);
  assert.ok(f.nD > 1280);
});

test('Glätten nimmt Rauschen weg', () => {
  const tb = kugel(20, 3);
  // Rauschen auf alle Punkte
  let z = 1;
  const zufall = () => ((z = (z * 16807) % 2147483647) / 2147483647) - 0.5;
  const p = tb.teil.positionen;
  for (let v = 0; v < p.length / 3; v++) {
    const l = Math.hypot(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]);
    const s = (20 + zufall() * 1.5) / l;
    for (let k = 0; k < 3; k++) p[v * 3 + k] *= s;
  }
  const f = new Formung(tb);
  // Streuung des Abstands zur Mitte nahe der Pinselmitte
  const streuung = () => {
    const r: number[] = [];
    for (let v = 0; v < f.nP; v++) {
      if (Math.hypot(f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2] - 20) > 7) continue;
      r.push(Math.hypot(f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]));
    }
    const m = r.reduce((a, x) => a + x, 0) / r.length;
    return Math.sqrt(r.reduce((a, x) => a + (x - m) ** 2, 0) / r.length);
  };
  const vorher = streuung();
  const nD = f.nD;
  for (let i = 0; i < 5; i++) f.glaetten(f.ecken(treffer(f, oben(f))), [0, 0, 20], 12, 0.6);
  assert.ok(streuung() < vorher * 0.5, `${vorher} → ${streuung()}`);
  assert.equal(f.nD, nD, 'Glätten fügt keine Dreiecke hinzu');
  pruefeDicht(f);
});

test('Der Pinsel wirkt nur auf die zusammenhängende Fläche', () => {
  // zwei Kugeln dicht nebeneinander im selben Teil
  const a = kugel(10, 2, [0, 0, 0]);
  const b = kugel(10, 2, [21, 0, 0]);
  const pa = [...a.teil.positionen];
  const pb = [...b.teil.positionen];
  const n = pa.length / 3;
  const ia = [...a.teil.indizes];
  const ib = [...b.teil.indizes].map((i) => i + n);
  const tb = teilAus([...pa, ...pb], [...ia, ...ib]);
  const f = new Formung(tb);
  // Punkt rechts an der ersten Kugel (x = 10)
  let v0 = 0;
  for (let v = 0; v < n; v++) if (f.pos[v * 3] > f.pos[v0 * 3]) v0 = v;
  f.ziehen(f.ecken(treffer(f, v0)), [10, 0, 0], 6, 1);
  for (let v = n; v < 2 * n; v++) for (let k = 0; k < 3; k++) assert.equal(f.pos[v * 3 + k], pb[(v - n) * 3 + k]);
  assert.ok(f.pos[v0 * 3] > 10.8);
});

test('Feine Bemalung wird beim Teilen eines Dreiecks mitgenommen', () => {
  // Dreieck halb/halb bemalt: Text „48883“ hat Kinder 1, 2, 2, 2
  const baum = lesen('48883', 1)!;
  const ecken: [number[], number[], number[]] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const gleich = neuAbtasten(baum, ecken as never, 4);
  for (const p of [[0.8, 0.1, 0.1], [0.1, 0.8, 0.1], [0.1, 0.1, 0.8], [0.3, 0.3, 0.4]]) {
    assert.equal(blattBei(gleich, p).f, blattBei(baum, p).f, `bei ${p}`);
  }
  // Hälfte (Ecke 0, Mitte 1–2, Ecke 2): Farben an denselben Stellen
  const haelfte = neuAbtasten(baum, [[1, 0, 0], [0, 0.5, 0.5], [0, 0, 1]], 5);
  const imEltern = (w: number[]) => [w[0], w[1] * 0.5, w[1] * 0.5 + w[2]];
  for (const p of [[0.9, 0.05, 0.05], [0.2, 0.7, 0.1], [0.1, 0.1, 0.8], [0.4, 0.3, 0.3]]) {
    assert.equal(blattBei(haelfte, p).f, blattBei(baum, imEltern(p)).f, `bei ${p}`);
  }
});

test('Formen eines fein bemalten Teils behält die Farben an ihrer Stelle', () => {
  const tb = kugel(15, 1);
  const k: Knoten = lesen('48883', 1)!;
  const n = tb.teil.filament.length;
  for (let d = 0; d < n; d++) tb.setzen(d, k);
  const f = new Formung(tb);
  const v0 = oben(f);
  f.ziehen(f.ecken(treffer(f, v0)), [0, 0, 15], 6, 0.5);
  assert.ok(f.nD > n);
  // Flächenanteile bleiben grob gleich (Filament 1: ein Viertel, Filament 2: drei Viertel)
  let a1 = 0, a2 = 0;
  for (let d = 0; d < f.nD; d++) {
    const b = tb.baeume.get(d);
    const fl = b ? flaechenVon(b) : { [f.fil[d]]: 1 };
    a1 += (fl[1] ?? 0) * f.fa[d];
    a2 += (fl[2] ?? 0) * f.fa[d];
  }
  const anteil = a1 / (a1 + a2);
  assert.ok(Math.abs(anteil - 0.25) < 0.05, `Anteil ${anteil}`);
});

function flaechenVon(k: Knoten): Record<number, number> {
  const aus: Record<number, number> = {};
  const rek = (k: Knoten, a: number) => {
    if (!k.k) {
      aus[k.f] = (aus[k.f] ?? 0) + a;
      return;
    }
    const anteile = k.s === 1 ? [0.5, 0.5] : k.s === 2 ? [0.25, 0.25, 0.5] : [0.25, 0.25, 0.25, 0.25];
    k.k.forEach((c, i) => rek(c, a * anteile[i]));
  };
  rek(k, 1);
  return aus;
}

test('Übergabe an den Rechenkern (FWG1)', () => {
  const tb = teilAus([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 1, 2, 0, 3, 1, 0, 2, 3, 1, 3, 2], [1, 2, 1, 1], true);
  tb.setzen(1, lesen('48883', 1)!);
  const b = formKodieren(tb);
  assert.equal(new TextDecoder().decode(b.slice(0, 4)), 'FWG1');
  const sicht = new DataView(b.buffer);
  const laenge = sicht.getUint32(4, true);
  assert.equal(laenge % 4, 0);
  const kopf = JSON.parse(new TextDecoder().decode(b.slice(8, 8 + laenge)));
  assert.deepEqual(kopf, { teil: 0, punkte: 4, dreiecke: 4, farbig: true, geteilt: 1 });
  let pos = 8 + laenge;
  assert.equal(sicht.getFloat32(pos + 12, true), 1);
  pos += 48;
  assert.equal(sicht.getUint32(pos + 12, true), 0);
  assert.equal(sicht.getUint32(pos + 16, true), 3);
  pos += 48;
  assert.deepEqual([...b.slice(pos, pos + 4)], [1, 2, 1, 1]);
  pos += 4;
  pos += 12; // Scanfarben
  assert.equal(sicht.getUint32(pos, true), 1); // Nummer des fein bemalten Dreiecks
  assert.equal(sicht.getUint32(pos + 4, true), 5);
  assert.equal(new TextDecoder().decode(b.slice(pos + 8, pos + 13)), '08883'); // Filament 1 = Filament des Teils → 0
  assert.equal(b.length, pos + 16);
});

test('Gummi: weicher Auslauf ohne Knick', () => {
  assert.equal(gummiAbfall(0), 1);
  assert.equal(gummiAbfall(1), 0);
  assert.ok(Math.abs(gummiAbfall(0.5) - 0.5) < 1e-12);
  // keine Stufe am Rand und in der Mitte
  assert.ok(1 - gummiAbfall(0.01) < 1e-4 && gummiAbfall(0.99) < 1e-4);
});

test('Gummi: zieht weit und weich mit, aber nur über die Fläche (die Rückseite einer dünnen Platte bleibt)', () => {
  const { pos, idx } = quader([0, 0, 0], [40, 40, 2], 2);
  const f = new Formung(teilAus(pos, idx));
  const naechster = (x: number, y: number, z: number) => {
    let beste = 0;
    let d = Infinity;
    for (let v = 0; v < f.nP; v++) {
      const q = (f.pos[v * 3] - x) ** 2 + (f.pos[v * 3 + 1] - y) ** 2 + (f.pos[v * 3 + 2] - z) ** 2;
      if (q < d) [d, beste] = [q, v];
    }
    return beste;
  };
  const mitte = naechster(20, 20, 2);
  const halb = naechster(30, 20, 2);
  const unten: number[] = [];
  for (let v = 0; v < f.nP; v++) if (f.pos[v * 3 + 2] < 1e-6) unten.push(v);
  const untenVorher = unten.map((v) => [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]]);
  f.zugBeginnen();
  const vorbereitung = { dreiecke: new Set<number>(), topologie: false };
  const g = f.gummiBeginnen(f.ecken(treffer(f, mitte)), [20, 20, 2], 20, vorbereitung);
  for (let s = 1; s <= 5; s++) f.greifenZiehen(g, [0, 0, s], 20);
  f.zugBeenden();
  assert.ok(Math.abs(f.pos[mitte * 3 + 2] - 7) < 0.01, `Mitte bei ${f.pos[mitte * 3 + 2]}`);
  // auf halbem Weg geht es etwa halb mit
  const h = f.pos[halb * 3 + 2] - 2;
  assert.ok(h > 1.5 && h < 3.5, `halber Weg ${h.toFixed(2)} mm`);
  // die Unterseite ist durch die Luft nur 2 mm entfernt, über die Fläche aber weit: sie bleibt
  unten.forEach((v, i) => {
    for (let k = 0; k < 3; k++) assert.equal(f.pos[v * 3 + k], untenVorher[i][k]);
  });
  pruefeDicht(f);
});

test('Angezeigte Normalen kippen nicht, wo große neben kleinen Dreiecken liegen', () => {
  const f = new Formung(kugel(20, 4));
  // Auf einer Seite feiner: jedes zweite Dreieck rund um einen Punkt in der Kugelfläche teilen
  const v = f.naechsterPunkt([0, 0, 20]);
  const betroffen: number[] = [];
  for (const d of [...f.stern[v]].filter((_, i) => i % 2)) {
    const m = [0, 1, 2].map((k) => f.ecken(d).reduce((s, u) => s + f.pos[u * 3 + k], 0) / 3);
    const l = Math.hypot(m[0], m[1], m[2]);
    f.dreieckTeilen(d, [(m[0] / l) * 20, (m[1] / l) * 20, (m[2] / l) * 20], betroffen);
  }
  for (let d = 0; d < f.nD; d++) f.flaecheRechnen(d);
  const n = new Float32Array(3);
  const d = f.stern[v][0];
  f.eckenNormale(d, f.ecken(d).indexOf(v), n, 0);
  const p = [0, 1, 2].map((k) => f.pos[v * 3 + k] / 20);
  const grad = (Math.acos(Math.min(1, n[0] * p[0] + n[1] * p[1] + n[2] * p[2])) * 180) / Math.PI;
  assert.ok(grad < 0.2, `${grad}°`);
});
