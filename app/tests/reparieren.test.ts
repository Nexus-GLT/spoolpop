// Tests für „Ebnen“ und „Ecke ergänzen“ (Bereich reparieren)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eigen3, ebeneDurch, Formung } from '../src/formen.ts';
import { koerperNetz } from '../src/koerper.ts';
import { pruefeDicht, teilAus } from './netze.ts';

/** Würfel 20 mm (Mitte unten bei 0), Netz im 2-mm-Raster */
function wuerfel(): Formung {
  const n = koerperNetz('quader', { breite: 20, tiefe: 20, hoehe: 20, durchmesser: 20, oben: 0 });
  return new Formung(teilAus(Array.from(n.pos), Array.from(n.idx)));
}

function markieren(f: Formung, drin: (x: number, y: number, z: number) => boolean) {
  f.maske.fill(0);
  for (let d = 0; d < f.nD; d++) {
    let alle = true;
    for (let k = 0; k < 3; k++) {
      const v = f.idx[d * 3 + k];
      if (!drin(f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2])) alle = false;
    }
    f.maske[d] = alle ? 1 : 0;
  }
}

function innenPunkte(f: Formung): number[] {
  const r: number[] = [];
  for (let v = 0; v < f.nP; v++) if (f.stern[v].length && f.innen(v)) r.push(v);
  return r;
}

test('eigen3 findet Eigenwerte und -vektoren', () => {
  const { werte, vektoren } = eigen3([4, 1, 0, 1, 3, 0, 0, 0, 1]);
  assert.ok(Math.abs(werte[0] - 1) < 1e-9);
  assert.ok(Math.abs(Math.abs(vektoren[0][2]) - 1) < 1e-9);
  assert.ok(Math.abs(werte[1] + werte[2] - 7) < 1e-9);
  // Ebene durch Punkte auf z = 2x + 1
  const pts: [number, number, number, number][] = [];
  for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) pts.push([x, y, 2 * x + 1, 1]);
  const e = ebeneDurch(pts)!;
  const [n, c] = e;
  for (const [x, y, z] of pts) assert.ok(Math.abs((x - c[0]) * n[0] + (y - c[1]) * n[1] + (z - c[2]) * n[2]) < 1e-9);
  assert.equal(ebeneDurch([[0, 0, 0, 1], [1, 1, 1, 1], [2, 2, 2, 1]]), null, 'Punkte auf einer Linie');
});

test('Ebnen macht eine Delle in der Deckfläche wieder plan', () => {
  const f = wuerfel();
  // Delle: Punkte der Deckfläche nahe der Mitte 1,5 mm tiefer
  for (let v = 0; v < f.nP; v++) {
    const [x, y, z] = [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
    if (z > 19.9 && Math.abs(x) < 4.5 && Math.abs(y) < 4.5) f.pos[v * 3 + 2] = 18.5 + Math.abs(x) * 0.1;
  }
  for (let d = 0; d < f.nD; d++) f.flaecheRechnen(d);
  markieren(f, (x, y, z) => z > 18 && Math.abs(x) < 7 && Math.abs(y) < 7);
  f.zugBeginnen();
  const a = f.bereichEbnen();
  assert.ok(typeof a !== 'string', String(a));
  const r = f.zugBeenden();
  assert.ok(r, 'Schritt für Rückgängig');
  for (const v of innenPunkte(f)) assert.ok(Math.abs(f.pos[v * 3 + 2] - 20) < 1e-4, `Punkt ${v} auf z = ${f.pos[v * 3 + 2]}`);
  pruefeDicht(f);
});

test('Ebnen klappt keine Dreiecke um, auch wenn der Bereich mehr als eine Halbkugel ist', () => {
  const n = koerperNetz('kugel', { breite: 20, tiefe: 20, hoehe: 20, durchmesser: 30, oben: 0 });
  const f = new Formung(teilAus(Array.from(n.pos), Array.from(n.idx)));
  // Mittelpunkt der Kugel
  let mz = 0;
  for (let v = 0; v < f.nP; v++) mz += f.pos[v * 3 + 2] / f.nP;
  // Bereich: alles mit y > −6 (gut 70 % der Kugel), Rand ist ein Kreis
  markieren(f, (_x, y) => y > -6);
  f.zugBeginnen();
  const a = f.bereichEbnen();
  assert.ok(typeof a !== 'string', String(a));
  f.zugBeenden();
  // Punkte innen liegen alle in der Ebene durch den Rand (y ≈ −5), die Dreiecke zeigen alle
  // nach außen (+y, wie der Bereich im Mittel)
  const innen = innenPunkte(f);
  const y0 = f.pos[innen[0] * 3 + 1];
  assert.ok(y0 < -4 && y0 > -6, `Ebene bei y = ${y0}`);
  for (const v of innen) assert.ok(Math.abs(f.pos[v * 3 + 1] - y0) < 1e-3, `Punkt bei y = ${f.pos[v * 3 + 1]}`);
  let falsch = 0;
  for (let d = 0; d < f.nD; d++) {
    if (!f.maske[d]) continue;
    const [i, j, k] = [f.idx[d * 3], f.idx[d * 3 + 1], f.idx[d * 3 + 2]];
    const P = (v: number) => [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
    const [A, B, C] = [P(i), P(j), P(k)];
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const ny = u[2] * w[0] - u[0] * w[2];
    if (!(ny > 1e-9)) falsch++;
  }
  assert.equal(falsch, 0, 'umgeklappte Dreiecke');
  assert.ok(mz > 0);
  pruefeDicht(f);
});

test('Ecke ergänzen macht eine abgeschlagene Kante wieder scharf', () => {
  const f = wuerfel();
  // Kante oben rechts (x = 10, z = 20) in der Mitte abgeschrägt: x + z ≤ 26
  for (let v = 0; v < f.nP; v++) {
    const [x, y, z] = [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
    const ueber = x + z - 26;
    if (ueber > 0 && Math.abs(y) < 4.5) {
      f.pos[v * 3] -= ueber / 2;
      f.pos[v * 3 + 2] -= ueber / 2;
    }
  }
  for (let d = 0; d < f.nD; d++) f.flaecheRechnen(d);
  markieren(f, (x, y, z) => x > 3.5 && z > 13.5 && Math.abs(y) < 6.5);
  f.zugBeginnen();
  const r = f.bereichEckeErgaenzen();
  assert.ok(typeof r !== 'string', String(r));
  assert.ok(r.profil || r.flaechen >= 2, `Flächen: ${r.flaechen}`);
  assert.ok(f.zugBeenden(), 'Schritt für Rückgängig');
  // Alle Punkte im Bereich liegen wieder auf dem Würfel, einer sitzt auf der Kante
  let kante = 0;
  for (const v of innenPunkte(f)) {
    const [x, , z] = [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
    assert.ok(Math.abs(Math.max(x - 10, z - 20)) < 1e-3, `Punkt ${v} (${x}, ${z}) nicht auf dem Würfel`);
    assert.ok(x <= 10 + 1e-3 && z <= 20 + 1e-3);
    kante = Math.max(kante, x + z);
  }
  assert.ok(kante > 29.5, `Kante wieder scharf (x + z bis ${kante})`);
  pruefeDicht(f);
});

test('Ecke ergänzen meldet, wenn rundum keine ebenen Flächen sind', async () => {
  const { kugel } = await import('./netze.ts');
  const f = new Formung(kugel(20, 3));
  markieren(f, (_x, _y, z) => z > 15);
  f.zugBeginnen();
  const r = f.bereichEckeErgaenzen();
  f.zugAbbrechen();
  assert.equal(typeof r, 'string');
});

test('Ecke ergänzen legt bei runden Formen den Querschnitt von daneben über eine Delle', () => {
  // Zylinder (Achse z), Seitenwand bei +x in der Mitte eingedrückt
  const n = koerperNetz('zylinder', { breite: 20, tiefe: 20, hoehe: 40, durchmesser: 20, oben: 0 });
  const f = new Formung(teilAus(Array.from(n.pos), Array.from(n.idx)));
  // Wand fein unterteilen, damit die Delle Punkte hat
  const lmax = 0.8;
  const a0 = { dreiecke: new Set<number>(), topologie: false };
  (f as unknown as { verfeinern: (t: number[], l: number, a: unknown, filt?: unknown) => void }).verfeinern(
    Array.from({ length: f.nD }, (_, i) => i),
    lmax,
    a0,
  );
  let mz = 0;
  for (let v = 0; v < f.nP; v++) mz = Math.max(mz, f.pos[v * 3 + 2]);
  const z0 = mz / 2;
  const radius = (v: number) => Math.hypot(f.pos[v * 3], f.pos[v * 3 + 1]);
  let rWand = 0;
  for (let v = 0; v < f.nP; v++) if (f.stern[v].length) rWand = Math.max(rWand, radius(v));
  for (let v = 0; v < f.nP; v++) {
    const [x, y, z] = [f.pos[v * 3], f.pos[v * 3 + 1], f.pos[v * 3 + 2]];
    const r = Math.hypot(x, y);
    if (r > rWand - 0.01 && x > 6 && Math.abs(z - z0) < 5) {
      const tiefe = 1.5 * Math.cos(((z - z0) / 5) * (Math.PI / 2)) * Math.min(1, (x - 6) / 2);
      f.pos[v * 3] *= (r - tiefe) / r;
      f.pos[v * 3 + 1] *= (r - tiefe) / r;
    }
  }
  for (let d = 0; d < f.nD; d++) f.flaecheRechnen(d);
  markieren(f, (x, _y, z) => x > 3 && Math.abs(z - z0) < 9);
  let vorher = 0;
  for (const v of innenPunkte(f)) vorher = Math.max(vorher, rWand - radius(v));
  assert.ok(vorher > 1, `Delle angelegt (${vorher.toFixed(2)} mm)`);
  f.zugBeginnen();
  const r = f.bereichEckeErgaenzen();
  assert.ok(typeof r !== 'string', String(r));
  assert.ok(r.profil, 'Querschnitt fortgesetzt');
  assert.ok(f.zugBeenden(), 'Schritt für Rückgängig');
  // Die Wand ist wieder rund: alle Punkte im Bereich liegen (fast) auf dem Zylinder
  let schlimmst = 0;
  for (const v of innenPunkte(f)) schlimmst = Math.max(schlimmst, rWand - radius(v));
  assert.ok(schlimmst < 0.25, `Delle noch ${schlimmst.toFixed(2)} mm tief`);
  pruefeDicht(f);
});
