import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Biegung, besteDrehung, graphBauen, sockelFinden, type V3 } from '../src/biegen.ts';
import { quader } from './netze.ts';

function kantenVerzerrung(pos0: ArrayLike<number>, pos1: ArrayLike<number>, idx: number[]) {
  let summe = 0;
  let zahl = 0;
  for (let t = 0; t < idx.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = idx[t + k];
      const b = idx[t + ((k + 1) % 3)];
      const l0 = Math.hypot(pos0[a * 3] - pos0[b * 3], pos0[a * 3 + 1] - pos0[b * 3 + 1], pos0[a * 3 + 2] - pos0[b * 3 + 2]);
      const l1 = Math.hypot(pos1[a * 3] - pos1[b * 3], pos1[a * 3 + 1] - pos1[b * 3 + 1], pos1[a * 3 + 2] - pos1[b * 3 + 2]);
      summe += Math.abs(l1 - l0) / l0;
      zahl++;
    }
  return summe / zahl;
}

/** Netzpunkte nach der Biegung als volles Positionsfeld */
function gebogen(b: Biegung, pos0: number[]) {
  const aus = new Float64Array(b.g.punkte.length * 3);
  b.punkteRechnen(aus);
  const p = Float64Array.from(pos0);
  b.g.punkte.forEach((v, i) => {
    for (let k = 0; k < 3; k++) p[v * 3 + k] = aus[i * 3 + k];
  });
  return p;
}

const knotenBei = (b: Biegung, f: (x: number, y: number, z: number) => boolean) => {
  const r: number[] = [];
  for (let j = 0; j < b.knotenZahl; j++) if (f(b.g.knoten[j * 3], b.g.knoten[j * 3 + 1], b.g.knoten[j * 3 + 2])) r.push(j);
  return r;
};

test('Biegen: beste Drehung findet eine Drehung wieder, auch bei flacher Nachbarschaft', () => {
  const w = 0.7;
  const R = [Math.cos(w), -Math.sin(w), 0, Math.sin(w), Math.cos(w), 0, 0, 0, 1];
  // um eine schräge Achse noch etwas kippen
  const c = Math.cos(0.4);
  const s = Math.sin(0.4);
  const Rx = [1, 0, 0, 0, c, -s, 0, s, c];
  const M = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) M[i * 3 + j] += Rx[i * 3 + k] * R[k * 3 + j];
  for (const flach of [false, true]) {
    const e: number[][] = flach
      ? [
          [1, 0, 0],
          [0, 2, 0],
          [-1, 1, 0],
          [0.5, -1, 0],
        ]
      : [
          [1, 0, 0],
          [0, 2, 0],
          [0, 0, 1.5],
          [1, 1, 1],
        ];
    const H = new Array(9).fill(0);
    for (const x of e) {
      const y = [0, 1, 2].map((i) => M[i * 3] * x[0] + M[i * 3 + 1] * x[1] + M[i * 3 + 2] * x[2]);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) H[i * 3 + j] += x[i] * y[j];
    }
    const aus = new Float64Array(9);
    besteDrehung(H, aus, 0);
    for (let i = 0; i < 9; i++) assert.ok(Math.abs(aus[i] - M[i]) < 1e-6, `flach=${flach} Element ${i}: ${aus[i]} statt ${M[i]}`);
  }
});

test('Biegen: eine Nadel verschiebt das ganze Stück starr, ein Stück ohne Nadel bleibt', () => {
  const { pos, idx } = quader([0, 0, 0], [30, 6, 6], 1.5);
  const n1 = pos.length / 3;
  quader([0, 8, 0], [30, 6, 6], 1.5, pos, idx); // zweites Stück daneben (2 mm Luft)
  const g = graphBauen(pos, idx, pos.length / 3, idx.length / 3, 150);
  // keine Kante zwischen den beiden Stücken
  for (let j = 0; j < g.knoten.length / 3; j++)
    for (const k of g.nachbarn[j]) assert.equal(g.knoten[j * 3 + 1] < 7, g.knoten[k * 3 + 1] < 7, 'Kante über die Luft');
  const b = new Biegung(g);
  const j = knotenBei(b, (x, y) => y < 7 && x > 28)[0];
  const ziel: V3 = [b.g.knoten[j * 3] + 3, b.g.knoten[j * 3 + 1] - 1, b.g.knoten[j * 3 + 2] + 2];
  b.nadelnSetzen(new Map([[j, ziel]]));
  b.loesen(30);
  const p = gebogen(b, pos);
  for (let v = 0; v < pos.length / 3; v++) {
    const d = [p[v * 3] - pos[v * 3], p[v * 3 + 1] - pos[v * 3 + 1], p[v * 3 + 2] - pos[v * 3 + 2]];
    const soll = v < n1 ? [3, -1, 2] : [0, 0, 0];
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(d[k] - soll[k]) < 1e-3, `Punkt ${v}: ${d} statt ${soll}`);
  }
});

test('Biegen: Stab an einem Ende festhalten, am anderen hochziehen – biegt sich, Längen bleiben', () => {
  const { pos, idx } = quader([0, 0, 0], [60, 6, 6], 1);
  const g = graphBauen(pos, idx, pos.length / 3, idx.length / 3, 300);
  const b = new Biegung(g);
  const ziele = new Map<number, V3>();
  for (const j of knotenBei(b, (x) => x < 4)) ziele.set(j, [b.g.knoten[j * 3], b.g.knoten[j * 3 + 1], b.g.knoten[j * 3 + 2]]);
  const ende = knotenBei(b, (x, _y, z) => x > 57 && z > 5)[0];
  const ziel: V3 = [b.g.knoten[ende * 3] - 4, b.g.knoten[ende * 3 + 1], b.g.knoten[ende * 3 + 2] + 20];
  ziele.set(ende, ziel);
  b.nadelnSetzen(ziele);
  b.loesen(60);
  const p = gebogen(b, pos);
  // Nadeln sitzen
  for (const [j, z] of ziele) for (let k = 0; k < 3; k++) assert.ok(Math.abs(b.lage[j * 3 + k] - z[k]) < 1e-9);
  // Ende ist oben, Anfang ist geblieben
  let maxAnfang = 0;
  let zEnde = 0;
  let nEnde = 0;
  for (let v = 0; v < pos.length / 3; v++) {
    if (pos[v * 3] < 2) maxAnfang = Math.max(maxAnfang, Math.hypot(p[v * 3] - pos[v * 3], p[v * 3 + 1] - pos[v * 3 + 1], p[v * 3 + 2] - pos[v * 3 + 2]));
    if (pos[v * 3] > 58) {
      zEnde += p[v * 3 + 2] - pos[v * 3 + 2];
      nEnde++;
    }
  }
  assert.ok(maxAnfang < 0.3, `Anfang bewegt sich um ${maxAnfang.toFixed(2)} mm`);
  assert.ok(zEnde / nEnde > 15, `Ende nur ${(zEnde / nEnde).toFixed(1)} mm hoch`);
  // Kanten kaum gedehnt (starr wie möglich), deutlich weniger als bei einfachem Mitziehen
  const verz = kantenVerzerrung(pos, p, idx);
  assert.ok(verz < 0.04, `mittlere Längenänderung ${(verz * 100).toFixed(1)} %`);
});

test('Biegen: eine haltende Nadel hält ihr Stück fest, statt dass es sich um sie dreht', () => {
  const { pos, idx } = quader([0, 0, 10], [60, 6, 6], 1); // schwebt, ohne Boden
  const g = graphBauen(pos, idx, pos.length / 3, idx.length / 3, 300);
  const erste = (f: (x: number, y: number, z: number) => boolean) => knotenBei(new Biegung(g), f)[0];
  const a = erste((x, _y, z) => x < 3 && z > 15);
  const e = erste((x, _y, z) => x > 57 && z > 15);
  const weg = (b: Biegung, j: number) =>
    Math.hypot(b.lage[j * 3] - g.knoten[j * 3], b.lage[j * 3 + 1] - g.knoten[j * 3 + 1], b.lage[j * 3 + 2] - g.knoten[j * 3 + 2]);
  const versuch = (halten: boolean) => {
    const b = new Biegung(g);
    const nadeln = new Map<number, V3>([[a, [g.knoten[a * 3], g.knoten[a * 3 + 1], g.knoten[a * 3 + 2]]]]);
    if (halten) b.halten(nadeln, null);
    nadeln.set(e, [g.knoten[e * 3] - 4, g.knoten[e * 3 + 1], g.knoten[e * 3 + 2] + 20]);
    if (halten) b.halten(nadeln, e);
    else b.nadelnSetzen(nadeln);
    b.loesen(60);
    // wie weit sich das Stück nahe der haltenden Nadel bewegt, und wie hoch das Ende kommt
    let nah = 0;
    let hoch = 0;
    let zahl = 0;
    for (let j = 0; j < b.knotenZahl; j++) {
      const d = Math.hypot(g.knoten[j * 3] - g.knoten[a * 3], g.knoten[j * 3 + 1] - g.knoten[a * 3 + 1], g.knoten[j * 3 + 2] - g.knoten[a * 3 + 2]);
      if (d < 2 * g.rho) nah = Math.max(nah, weg(b, j));
      if (g.knoten[j * 3] > 55) {
        hoch += b.lage[j * 3 + 2] - g.knoten[j * 3 + 2];
        zahl++;
      }
    }
    return { nah, hoch: hoch / zahl };
  };
  const ohne = versuch(false);
  const mit = versuch(true);
  // nur eine Nadel als Nagel: das Stück dreht sich darum
  assert.ok(ohne.nah > 0.8, `ohne Halten nur ${ohne.nah.toFixed(2)} mm`);
  assert.ok(mit.nah < 0.3, `Stück an der Nadel bewegt sich ${mit.nah.toFixed(2)} mm`);
  assert.ok(mit.hoch > 15, `Ende nur ${mit.hoch.toFixed(1)} mm hoch`);
});

test('Biegen: die Unterseite hält, auf der Platte wie schwebend auf einem anderen Teil', () => {
  const { pos, idx } = quader([0, 0, 0], [6, 6, 40], 1); // Säule auf der Platte
  quader([20, 0, 12], [6, 6, 40], 1, pos, idx); // Säule, die auf etwas anderem steht
  const g = graphBauen(pos, idx, pos.length / 3, idx.length / 3, 300);
  const s = sockelFinden(g, 0, 0.5);
  let platte = 0;
  let schwebend = 0;
  for (const [j, grenze] of s) {
    const z = g.knoten[j * 3 + 2];
    if (g.knoten[j * 3] < 10) {
      assert.ok(z < 0.5 && grenze === 0.5, `Platte: Knoten bei z ${z}`);
      platte++;
    } else {
      assert.ok(z < 12.5 && Math.abs(grenze - 12.5) < 1e-9, `schwebend: Knoten bei z ${z}, Grenze ${grenze}`);
      schwebend++;
    }
  }
  assert.ok(platte >= 3 && schwebend >= 3, `${platte} auf der Platte, ${schwebend} schwebend`);
  // Eine einzelne Nadel oben an der schwebenden Säule biegt sie nun, statt sie zu verschieben
  const b = new Biegung(g);
  const boden = new Map<number, V3>();
  for (const j of s.keys()) boden.set(j, [g.knoten[j * 3], g.knoten[j * 3 + 1], g.knoten[j * 3 + 2]]);
  const oben = knotenBei(b, (x, _y, z) => x > 20 && z > 51.5)[0];
  b.halten(new Map([[oben, [g.knoten[oben * 3] + 10, g.knoten[oben * 3 + 1], g.knoten[oben * 3 + 2]]]]), oben, boden);
  b.loesen(60);
  for (const j of s.keys()) for (let k = 0; k < 3; k++) assert.ok(Math.abs(b.lage[j * 3 + k] - g.knoten[j * 3 + k]) < 1e-9);
  assert.ok(Math.abs(b.lage[oben * 3] - g.knoten[oben * 3] - 10) < 1e-9);
});

test('Biegen: raue Fläche (wie nach dem Reparieren) bekommt nicht Tausende Knoten', () => {
  const { pos, idx } = quader([0, 0, 0], [60, 60, 6], 0.25);
  // Jedes dritte Dreieck verkehrt herum: die Normalen der Punkte zeigen kreuz und quer, so wie
  // bei einem fein reparierten Modell mit vielen winzigen, schiefen Dreiecken
  let zufall = 7;
  for (let d = 0; d < idx.length / 3; d++) {
    zufall = (zufall * 1103515245 + 12345) >>> 0;
    if (zufall % 3 === 0) [idx[d * 3 + 1], idx[d * 3 + 2]] = [idx[d * 3 + 2], idx[d * 3 + 1]];
  }
  const g = graphBauen(pos, idx, pos.length / 3, idx.length / 3, 300);
  const K = g.knoten.length / 3;
  assert.ok(K < 700, `${K} Knoten`);
});
