// Tests für „Schichten reparieren“ (0.9.11): die rechnerischen Hilfen des Schichtstapels. Start: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GLATT_KRAEFTIG, Kantensuche, RAND_WEICH, ZUGABE, bereichsGewichte, schlaufenKappen, stapelRechnen, fangpunkteVon, naechsterAufUmriss, scheibe, schneiden, senkrechtGlaetten, ziehenWeich, zwischen } from '../src/schichtstapel.ts';
import type { GlattLage, Lage } from '../src/schichtstapel.ts';
import type { Umriss } from '../src/bruecke.ts';
import { kreuztSich } from '../src/schichteditor.ts';

type P = [number, number];

/** Kreis mit n Punkten gegen den Uhrzeigersinn; `r` je Winkel (Bogenmaß) */
const kreis = (n: number, r: (w: number) => number): Umriss => ({
  punkte: Array.from({ length: n }, (_, i): P => {
    const w = (i / n) * Math.PI * 2;
    return [Math.cos(w) * r(w), Math.sin(w) * r(w)];
  }),
  farben: Array(n).fill(1),
});
const radius = (p: P) => Math.hypot(p[0], p[1]);
/** Beule zwischen 80° und 100° (Mitte bei 90°), 2 mm hoch */
const beule = (w: number) => {
  const d = Math.abs(w - Math.PI / 2);
  return d < (10 * Math.PI) / 180 ? 2 * Math.cos((d / ((10 * Math.PI) / 180)) * (Math.PI / 2)) : 0;
};
/** Gewicht 1 zwischen 70° und 110°, sonst 0 */
const gewichte = (u: Umriss, von = 70, bis = 110) =>
  [Float64Array.from(u.punkte, (p) => {
    const w = (Math.atan2(p[1], p[0]) * 180) / Math.PI;
    return w >= von && w <= bis ? 1 : 0;
  })];

test('Dazwischen: Beule an einem Zylinder verschwindet', () => {
  const mit = kreis(180, (w) => 10 + beule(w));
  const heil = kreis(180, () => 10);
  const neu = zwischen([mit], gewichte(mit), [heil], [heil], 0.5);
  for (const p of neu[0].punkte) assert.ok(Math.abs(radius(p) - 10) < 0.05, `Radius ${radius(p)}`);
});

test('Dazwischen mit Randausgleich: an einer Kuppel bleibt die Rundung', () => {
  // Heile Schichten darunter (r = 14) und darüber (r = 6): genau dazwischen wäre r = 10,
  // die Schicht selbst (Kuppel) hat aber r = 12 und eine Beule. Ergebnis: wieder r = 12 ohne Beule.
  const mit = kreis(180, (w) => 12 + beule(w));
  const neu = zwischen([mit], gewichte(mit), [kreis(180, () => 14)], [kreis(180, () => 6)], 0.5);
  for (const p of neu[0].punkte) assert.ok(Math.abs(radius(p) - 12) < 0.05, `Radius ${radius(p)}`);
  // Punkte außerhalb der Stelle bleiben, wo sie sind
  neu[0].punkte.forEach((p, i) => {
    if (gewichte(mit)[0][i] === 0) assert.deepEqual(p, mit.punkte[i]);
  });
});

test('Dazwischen: liegt der ganze Ring in der Stelle, gilt der Umriss der Nachbarn', () => {
  const mit = kreis(90, (w) => 12 + beule(w));
  const alle = [new Float64Array(90).fill(1)];
  const neu = zwischen([mit], alle, [kreis(90, () => 14)], [kreis(90, () => 6)], 0.5);
  for (const p of neu[0].punkte) assert.ok(Math.abs(radius(p) - 10) < 0.05);
});

test('Dazwischen: auch eine schmale, hohe Beule faltet nichts', () => {
  const spitz = (w: number) => {
    const d = Math.abs(w - Math.PI / 2);
    return d < (6 * Math.PI) / 180 ? 5 * (1 - d / ((6 * Math.PI) / 180)) : 0;
  };
  const mit = kreis(240, (w) => 10 + spitz(w));
  const g = gewichte(mit, 80, 100);
  const neu = zwischen([mit], g, [kreis(240, () => 10)], [kreis(240, () => 10)], 0.5);
  assert.equal(kreuztSich(neu), false);
  for (const p of neu[0].punkte) assert.ok(Math.abs(radius(p) - 10) < 0.05, `Radius ${radius(p)}`);
  // Reihenfolge entlang des Rands bleibt (Winkel steigen)
  const winkel = neu[0].punkte.map((p) => Math.atan2(p[1], p[0])).filter((x) => x > 1.2 && x < 1.9);
  for (let i = 1; i < winkel.length; i++) assert.ok(winkel[i] > winkel[i - 1]);
});

test('Gewichte: 1 auf den angemalten Strecken, weich bis zum Rand, sonst 0', () => {
  const u: Umriss = { punkte: [[0, 0], [1, 0], [2, 0], [3, 0], [3, 5]], farben: [1, 1, 1, 1, 1] };
  const g = bereichsGewichte([u], [0, 0, 1, 0], 1.2)[0];
  assert.equal(g[0], 1);
  assert.equal(g[1], 1);
  assert.ok(g[2] > 0 && g[2] < 1, String(g[2]));
  assert.equal(g[3], 0);
});

test('Scheibe: Schnitt eines Dreiecks mit einer Höhe', () => {
  const pos = new Float32Array([0, 0, 0, 10, 0, 0, 0, 0, 10]);
  const s = scheibe(pos, new Uint32Array([0, 1, 2]), [0], 5);
  assert.equal(s.length, 4);
  const xs = [s[0], s[2]].sort((a, b) => a - b);
  assert.deepEqual(xs.map((x) => Math.round(x * 1000) / 1000), [0, 5]);
});

test('Weich ziehen: nur in der Stelle und im Radius, ganz links nur ein Punkt', () => {
  const u = kreis(36, () => 10);
  const g = gewichte(u, 0, 180);
  const griff = u.punkte[9]; // 90°
  const weich = ziehenWeich([u], g, griff, [0, -2], 3)[0];
  assert.ok(Math.abs(weich.punkte[9][1] - (griff[1] - 2)) < 1e-9);
  assert.deepEqual(weich.punkte[27], u.punkte[27]); // 270°: nicht in der Stelle
  const einer = ziehenWeich([u], g, griff, [0, -2], 0)[0];
  const bewegt = einer.punkte.filter((p, i) => p[0] !== u.punkte[i][0] || p[1] !== u.punkte[i][1]);
  assert.equal(bewegt.length, 1);
});

test('Fangpunkte eines Quadrats: vier Ecken und vier Mitten', () => {
  const q: Umriss = { punkte: [[0, 0], [10, 0], [10, 10], [0, 10]], farben: [1, 1, 1, 1] };
  const f = fangpunkteVon([q]);
  assert.equal(f.filter((x) => x.art === 'ecke').length, 4);
  const mitten = f.filter((x) => x.art === 'mitte').map((x) => x.p.join(','));
  assert.deepEqual(mitten.sort(), ['0,5', '10,5', '5,0', '5,10']);
});

test('Nächster Punkt auf dem Umriss und Schnitt zweier Spurlinien', () => {
  const q: Umriss = { punkte: [[0, 0], [10, 0], [10, 10], [0, 10]], farben: [1, 1, 1, 1] };
  const n = naechsterAufUmriss([q], [5, -3])!;
  assert.deepEqual(n.q, [5, 0]);
  assert.equal(n.d, 3);
  assert.deepEqual(schneiden([0, 2], [1, 0], [7, 0], [0, 1]), [7, 2]);
  assert.equal(schneiden([0, 0], [1, 0], [0, 1], [1, 0]), null);
});

/** Senkrechte Rauheit: Mittel von |r(n-1) - 2 r(n) + r(n+1)| über die Punkte in der Stelle (Gewicht 1) */
const rauheit = (stapel: Umriss[][], g: Float64Array): number => {
  let summe = 0;
  let zahl = 0;
  for (let n = 1; n < stapel.length - 1; n++) {
    stapel[n][0].punkte.forEach((p, i) => {
      if (g[i] !== 1) return;
      summe += Math.abs(radius(stapel[n - 1][0].punkte[i]) - 2 * radius(p) + radius(stapel[n + 1][0].punkte[i]));
      zahl++;
    });
  }
  return summe / zahl;
};

test('Senkrecht glätten: ±0,3 mm Zickzack zwischen den Schichten wird um mehr als 70 % ruhiger', () => {
  // 20 Schichten zwischen zwei heilen (r = 10); in der Stelle (70°–110°) springt der Rand abwechselnd 0,3 mm rein und raus
  const g = gewichte(kreis(180, () => 10))[0];
  const stapel: GlattLage[] = [];
  stapel.push({ umriss: [kreis(180, () => 10)], gewicht: [g], fest: true });
  for (let n = 0; n < 20; n++) {
    const u = kreis(180, () => 10);
    u.punkte = u.punkte.map((p, i): P => {
      const f = g[i] === 1 ? (10 + (n % 2 ? 0.3 : -0.3)) / 10 : 1;
      return [p[0] * f, p[1] * f];
    });
    stapel.push({ umriss: [u], gewicht: [g], fest: false });
  }
  stapel.push({ umriss: [kreis(180, () => 10)], gewicht: [g], fest: true });
  const vorher = rauheit(stapel.map((l) => l.umriss), g);
  const glatt = senkrechtGlaetten(stapel);
  const nachher = rauheit(glatt, g);
  assert.ok(nachher < 0.3 * vorher, `Rauheit ${vorher.toFixed(3)} → ${nachher.toFixed(3)}`);
  // Feste Schichten und Punkte außerhalb der Stelle bleiben
  assert.deepEqual(glatt[0][0].punkte, stapel[0].umriss[0].punkte);
  glatt[5][0].punkte.forEach((p, i) => {
    if (g[i] === 0) assert.deepEqual(p, stapel[5].umriss[0].punkte[i]);
  });
  for (const u of glatt) assert.equal(kreuztSich(u), false);
});

test('Senkrecht glätten: eine glatte Kuppel bleibt rund', () => {
  // Kugel r = 20, Schichten 0,2 mm von z = 8 bis 14: der Radius nimmt nach oben gekrümmt ab
  const alle = [new Float64Array(90).fill(1)];
  const stapel: GlattLage[] = [];
  const r = (z: number) => Math.sqrt(400 - z * z);
  for (let n = 0; n <= 30; n++) {
    const z = 8 + n * 0.2;
    stapel.push({ umriss: [kreis(90, () => r(z))], gewicht: alle, fest: n === 0 || n === 30 });
  }
  const glatt = senkrechtGlaetten(stapel);
  glatt.forEach((u, n) => {
    for (const p of u[0].punkte) assert.ok(Math.abs(radius(p) - r(8 + n * 0.2)) < 0.02, `Schicht ${n}: ${radius(p)} statt ${r(8 + n * 0.2)}`);
  });
});

/** Kuppel (Kugel r = 20) von z = 8 bis 14 in 0,2-mm-Schichten; `stoerung(n)` mm kommen in der Stelle (70°–110°) dazu */
const kuppel = (stoerung: (n: number) => number): GlattLage[] => {
  const g = gewichte(kreis(180, () => 10))[0];
  const r = (n: number) => Math.sqrt(400 - (8 + n * 0.2) ** 2);
  return Array.from({ length: 31 }, (_, n) => {
    const u = kreis(180, () => r(n));
    const fest = n === 0 || n === 30;
    if (!fest) u.punkte = u.punkte.map((p, i): P => {
      const f = (r(n) + g[i] * stoerung(n)) / r(n);
      return [p[0] * f, p[1] * f];
    });
    return { umriss: [u], gewicht: [g], fest };
  });
};

test('Kräftig glätten: Zickzack und Welle über 4 Schichten auf einer Kuppel werden so ruhig wie die glatte Kuppel', () => {
  const g = gewichte(kreis(180, () => 10))[0];
  const glatt = rauheit(kuppel(() => 0).map((l) => l.umriss), g);
  for (const [name, stoerung] of [
    ['Zickzack', (n: number) => (n % 2 ? 0.15 : -0.15)],
    ['Welle 4', (n: number) => 0.15 * Math.sin((n * Math.PI) / 2)],
  ] as const) {
    const st = kuppel(stoerung);
    const vorher = rauheit(st.map((l) => l.umriss), g);
    const nachher = rauheit(senkrechtGlaetten(st, GLATT_KRAEFTIG), g);
    assert.ok(nachher <= 1.2 * glatt, `${name}: ${vorher.toFixed(4)} → ${nachher.toFixed(4)} (glatt ${glatt.toFixed(4)})`);
  }
  // Die glatte Kuppel selbst bleibt rund
  const r = (n: number) => Math.sqrt(400 - (8 + n * 0.2) ** 2);
  senkrechtGlaetten(kuppel(() => 0), GLATT_KRAEFTIG).forEach((u, n) => {
    for (const p of u[0].punkte) assert.ok(Math.abs(radius(p) - r(n)) < 0.05, `Schicht ${n}: ${radius(p)} statt ${r(n)}`);
  });
});

/** Größter Knick (Richtungsänderung in Grad) an den Punkten i0..i1 eines Rings */
const knick = (u: Umriss, i0: number, i1: number): number => {
  const q = u.punkte;
  const n = q.length;
  let max = 0;
  for (let i = i0; i <= i1; i++) {
    const a = q[(i - 1 + n) % n];
    const b = q[i % n];
    const c = q[(i + 1) % n];
    const w = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
    max = Math.max(max, Math.abs(Math.atan2(Math.sin(w), Math.cos(w))) * (180 / Math.PI));
  }
  return max;
};

test('Weicher Rand: am Übergang der Stelle bleibt keine Kante', () => {
  // Schicht r = 10 mit einer flachen Beule (1 mm) über 60° (60°–120°); angemalt ist nur 70°–110°.
  // Repariert wird auf die heilen Nachbarn (r = 10). Am Rand der Stelle geht die Beule weich in den Rest über.
  const beule60 = (w: number) => {
    const d = Math.abs(w - Math.PI / 2) / ((30 * Math.PI) / 180);
    return d < 1 ? 1 * (0.5 + 0.5 * Math.cos(d * Math.PI)) : 0;
  };
  const mit = kreis(360, (w) => 10 + beule60(w));
  const strecken: number[] = [];
  for (let i = 70; i < 110; i++) strecken.push(...mit.punkte[i], ...mit.punkte[i + 1]);
  const ergebnis = (rand: number) => {
    const g = bereichsGewichte([mit], strecken, rand);
    return zwischen([mit], g, [kreis(360, () => 10)], [kreis(360, () => 10)], 0.5)[0];
  };
  const neu = ergebnis(RAND_WEICH);
  const innen = knick(neu, 80, 100);
  const rand = Math.max(knick(neu, 40, 75), knick(neu, 105, 140));
  const original = knick(mit, 40, 140);
  const alt = ergebnis(1.2);
  const altRand = Math.max(knick(alt, 40, 75), knick(alt, 105, 140));
  // Am Rand kein Knick, der schärfer ist als die Form selbst; mit dem alten schmalen Rand (1,2 mm) war er doppelt so scharf
  assert.ok(rand <= original, `Knick am Rand ${rand.toFixed(2)}° größer als die Beule selbst (${original.toFixed(2)}°)`);
  assert.ok(rand < 0.5 * altRand, `${rand.toFixed(2)}° gegen ${altRand.toFixed(2)}° mit schmalem Rand`);
  assert.ok(innen <= rand);
});

test('Weicher Rand mit Zugabe: knapp gemalt, daneben eine Rille – keine Kerbe', () => {
  // Beule 1 mm über 70°–110°, gleich daneben (110°–130°) eine Rille 0,6 mm tief. Gemalt ist nur 75°–110°,
  // also etwas knapp. Ohne Zugabe käme die Rille in den weichen Rand und hinterließe eine Kerbe.
  const grad = Math.PI / 180;
  const form = (w: number) => {
    const b = Math.abs(w - 90 * grad) / (20 * grad);
    const r = Math.abs(w - 120 * grad) / (10 * grad);
    return 10 + (b < 1 ? 0.5 + 0.5 * Math.cos(b * Math.PI) : 0) - (r < 1 ? 0.6 * (0.5 + 0.5 * Math.cos(r * Math.PI)) : 0);
  };
  const mit = kreis(360, form);
  const strecken: number[] = [];
  for (let i = 75; i < 110; i++) strecken.push(...mit.punkte[i], ...mit.punkte[i + 1]);
  const ergebnis = (zugabe: number) =>
    zwischen([mit], bereichsGewichte([mit], strecken, RAND_WEICH, zugabe), [kreis(360, () => 10)], [kreis(360, () => 10)], 0.5)[0];
  const original = knick(mit, 40, 150);
  const neu = ergebnis(ZUGABE);
  const rand = Math.max(knick(neu, 40, 74), knick(neu, 111, 150));
  assert.ok(rand <= original, `Knick am Rand ${rand.toFixed(2)}° schärfer als das Original (${original.toFixed(2)}°)`);
  // Die Rille ist mit repariert (Grund bei 120°)
  assert.ok(Math.abs(radius(neu.punkte[120]) - 10) < 0.05, `Rille noch ${radius(neu.punkte[120])}`);
  // Ohne Zugabe bliebe dort eine Kerbe
  const ohne = ergebnis(0);
  assert.ok(Math.max(knick(ohne, 40, 74), knick(ohne, 111, 150)) > original);
});

/** Stapel wie im Werkzeug: Schichten 1..n (0,2 mm), Stelle von..bis, heile Schichten im Abstand 1, 5, 10, 15 */
const stapelVon = (n: number, von: number, bis: number, umriss: (nr: number, z: number) => Umriss, gewicht: (u: Umriss, nr: number) => Float64Array[]) => {
  const heil: number[] = [];
  for (const a of [1, 5, 10, 15]) {
    if (von - a >= 1) heil.push(von - a);
    if (bis + a <= n) heil.push(bis + a);
  }
  heil.sort((a, b) => a - b);
  const lagen = new Map<number, Lage>();
  for (const nr of new Set([...heil, ...Array.from({ length: bis - von + 1 }, (_, i) => von + i)])) {
    const z = (nr - 0.5) * 0.2;
    const orig = [umriss(nr, z)];
    const drin = nr >= von && nr <= bis;
    lagen.set(nr, { nr, z, orig, neu: null, anker: false, gewicht: drin ? gewicht(orig[0], nr) : [new Float64Array(orig[0].punkte.length)] });
  }
  stapelRechnen(lagen, heil, von, bis, GLATT_KRAEFTIG);
  return lagen;
};

/** Quadrat 10 × 10 mit 40 Punkten je Seite, um dx verschoben */
const quadrat = (dx: number): Umriss => {
  const punkte: P[] = [];
  const ecken: P[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  for (let k = 0; k < 4; k++) {
    const [a, b] = [ecken[k], ecken[(k + 1) % 4]];
    for (let i = 0; i < 40; i++) punkte.push([a[0] + ((b[0] - a[0]) * i) / 40 + dx, a[1] + ((b[1] - a[1]) * i) / 40]);
  }
  return { punkte, farben: Array(160).fill(1) };
};

test('Ganz unten im Teil: ein schräges Prisma springt nicht auf die Lage der ersten heilen Schicht', () => {
  // Parallelogramm-Prisma, 30° schräg in x; Stelle Schicht 1–40 (ohne Fehler), nur die Vorderseite (y ≈ 0) angemalt
  const schraeg = Math.tan((30 * Math.PI) / 180);
  const lagen = stapelVon(60, 1, 40, (_, z) => quadrat(z * schraeg), (u) => [
    Float64Array.from(u.punkte, (p) => (p[1] < 0.01 ? 1 : p[1] < 2.5 ? 1 - p[1] / 2.5 : 0)),
  ]);
  for (let nr = 1; nr <= 40; nr++) {
    const l = lagen.get(nr)!;
    const u = l.neu ?? l.orig;
    assert.equal(kreuztSich(u), false, `Schicht ${nr} kreuzt sich`);
    for (const p of u[0].punkte) {
      const d = naechsterAufUmriss(l.orig, p)!.d;
      assert.ok(d < 0.1, `Schicht ${nr}: ${d.toFixed(3)} mm vom Original`);
    }
  }
});

test('Ganz unten an einer senkrechten Wand: die Beule geht weg (wie bisher)', () => {
  // Zylinder r = 10, in Schicht 1–10 eine Beule bei 90°; darüber heil
  const lagen = stapelVon(40, 1, 10, (nr, _) => kreis(180, (w) => 10 + (nr <= 10 ? beule(w) * (1 - (nr - 1) / 12) : 0)), (u) => gewichte(u));
  for (let nr = 1; nr <= 10; nr++) {
    const l = lagen.get(nr)!;
    for (const p of (l.neu ?? l.orig)[0].punkte) assert.ok(Math.abs(radius(p) - 10) < 0.05, `Schicht ${nr}: Radius ${radius(p)}`);
  }
});

test('Ganz oben an einer senkrechten Wand: die Beule geht weg', () => {
  // Zylinder r = 10, 40 Schichten, in Schicht 31–40 (bis zur obersten) eine Beule; darunter heil
  const lagen = stapelVon(40, 31, 40, (nr, _) => kreis(180, (w) => 10 + (nr >= 31 ? beule(w) * (1 - (40 - nr) / 12) : 0)), (u) => gewichte(u));
  for (let nr = 31; nr <= 40; nr++) {
    const l = lagen.get(nr)!;
    for (const p of (l.neu ?? l.orig)[0].punkte) assert.ok(Math.abs(radius(p) - 10) < 0.05, `Schicht ${nr}: Radius ${radius(p)}`);
  }
});

test('Kantensuche im Gitter findet dasselbe wie die Suche über alle Kanten', () => {
  // Zwei unregelmäßige Ringe, Punkte drinnen, draußen und weit weg
  let x = 7;
  const zufall = () => ((x = (x * 16807) % 2147483647) / 2147483647);
  const u: Umriss[] = [kreis(300, (w) => 10 + 2 * Math.sin(5 * w) + zufall()), { ...kreis(40, () => 3), punkte: kreis(40, () => 3).punkte.map((p): P => [p[0] + 25, p[1] - 4]) }];
  const suche = new Kantensuche(u);
  for (let i = 0; i < 2000; i++) {
    const p: P = [(zufall() - 0.5) * 80, (zufall() - 0.5) * 80];
    const a = naechsterAufUmriss(u, p)!;
    const b = suche.naechster(p[0], p[1])!;
    assert.ok(Math.abs(Math.hypot(b[0] - p[0], b[1] - p[1]) - a.d) < 1e-9, `bei ${p}: ${Math.hypot(b[0] - p[0], b[1] - p[1])} statt ${a.d}`);
  }
});

/**
 * Rechteck 20 × 10 mit runden Ecken (r = 1), um dx verschoben. Wie beim Schneiden eines echten Netzes
 * je Schicht etwas anders zerlegt: Seiten in 2–4 Stücken, Ecken in 3–5, leicht versetzt.
 * `breite` erlaubt kleine Unterschiede in der Form von Schicht zu Schicht.
 */
const runderBalken = (dx: number, nr: number, breite = 20): Umriss => {
  const punkte: P[] = [];
  const phase = (nr * 0.37) % 1;
  const [w, h, r] = [breite, 10, 1];
  const ecken: [number, number, number][] = [[w - r, r, -90], [w - r, h - r, 0], [r, h - r, 90], [r, r, 180]];
  const grad = Math.PI / 180;
  for (let k = 0; k < 4; k++) {
    const [cx, cy, a0] = ecken[k];
    const ne = 3 + (nr % 3);
    for (let i = 0; i < ne; i++) {
      const a = (a0 + ((i + phase * 0.5) * 90) / ne) * grad;
      punkte.push([cx + r * Math.cos(a) + dx, cy + r * Math.sin(a)]);
    }
    const [nx, ny, b0] = ecken[(k + 1) % 4];
    const s0: P = [cx + r * Math.cos((a0 + 90) * grad), cy + r * Math.sin((a0 + 90) * grad)];
    const e0: P = [nx + r * Math.cos(b0 * grad), ny + r * Math.sin(b0 * grad)];
    const m = 2 + (nr % 3);
    for (let i = 0; i < m; i++) {
      const f = (i + (i ? phase : 0)) / m;
      punkte.push([s0[0] + (e0[0] - s0[0]) * f + dx, s0[1] + (e0[1] - s0[1]) * f]);
    }
  }
  return { punkte, farben: Array(punkte.length).fill(1) };
};

/** Schräger Balken (30°), Schichten 0,1 mm; Stelle Schicht 1–96 ohne heile Schicht darunter, nur die Vorderseite (y = 0) gemalt; Automatik */
const schraegerBalken = (breite: (nr: number) => number) => {
  const schraeg = Math.tan((30 * Math.PI) / 180);
  const [n, von, bis] = [120, 1, 96];
  const heil = [97, 101, 106, 111];
  const lagen = new Map<number, Lage>();
  for (const nr of [...heil, ...Array.from({ length: bis }, (_, i) => i + 1)]) {
    const z = (nr - 0.5) * 0.1;
    const orig = [runderBalken(z * schraeg, nr, breite(nr))];
    const gemalt: number[] = [];
    for (let x = 1.5; x < 18.5; x += 0.5) gemalt.push(x + z * schraeg, 0, x + 0.5 + z * schraeg, 0);
    lagen.set(nr, { nr, z, orig, neu: null, anker: false, gewicht: nr <= bis ? bereichsGewichte(orig, gemalt, RAND_WEICH, ZUGABE) : [new Float64Array(orig[0].punkte.length)] });
  }
  assert.ok(n > 111);
  stapelRechnen(lagen, heil, von, bis, GLATT_KRAEFTIG);
  return [...lagen.values()].filter((l) => l.nr <= bis);
};

test('Ganz unten, schräger Balken mit runden Ecken: keine Schlaufen, nah am Original', () => {
  for (const l of schraegerBalken(() => 20)) {
    const u = l.neu ?? l.orig;
    assert.equal(kreuztSich(u), false, `Schicht ${l.nr} kreuzt sich`);
    for (const p of u[0].punkte) {
      const d = naechsterAufUmriss(l.orig, p)!.d;
      assert.ok(d < 0.1, `Schicht ${l.nr}: ${d.toFixed(3)} mm vom Original`);
    }
  }
});

test('Ganz unten, schräger Balken, Form schwankt leicht von Schicht zu Schicht: keine Schlaufen', () => {
  // Die Breite schwankt um ±0,3 %. Ganz unten wird das bis zum Siebenfachen fortgesetzt; ohne Glätten
  // des Rests und ohne Kappen gab das an den Ecken kleine Schlaufen in 8 von 96 Schichten.
  for (const l of schraegerBalken((nr) => 20 * (1 + 0.003 * Math.sin(nr * 2.3)))) assert.equal(kreuztSich(l.neu ?? l.orig), false, `Schicht ${l.nr} kreuzt sich`);
});

test('Schlaufen kappen: eine kleine Schlaufe fällt auf den Schnittpunkt, eine große Kreuzung bleibt', () => {
  // Kreis r = 10 mit 100 Punkten; Punkte 20 und 21 vertauscht: kleine Schlaufe (etwa 1,3 mm)
  const k = kreis(100, () => 10);
  const verdreht: Umriss = { punkte: k.punkte.map((p): P => [p[0], p[1]]), farben: k.farben.slice() };
  [verdreht.punkte[20], verdreht.punkte[21]] = [verdreht.punkte[21], verdreht.punkte[20]];
  assert.equal(kreuztSich([verdreht]), true);
  const gekappt = schlaufenKappen([verdreht]);
  assert.equal(kreuztSich(gekappt), false);
  assert.equal(gekappt[0].punkte.length, 100, 'Zahl der Punkte bleibt');
  // Weit weg von der Schlaufe ändert sich nichts
  assert.deepEqual(gekappt[0].punkte[60], verdreht.punkte[60]);
  // Große Kreuzung: eine Acht (jede Hälfte ist der halbe Ring) bleibt kaputt
  const acht: Umriss = { punkte: [[0, 0], [20, 16], [20, 0], [0, 20]], farben: [1, 1, 1, 1] };
  const bleibt = schlaufenKappen([acht]);
  assert.equal(kreuztSich(bleibt), true);
  assert.deepEqual(bleibt[0].punkte, acht.punkte);
});
