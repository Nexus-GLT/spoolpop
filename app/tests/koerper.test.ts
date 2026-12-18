import { test } from 'node:test';
import assert from 'node:assert/strict';
import { geschlossen, koerperNetz, rauminhalt, type KoerperArt, type KoerperMasse } from '../src/koerper.ts';

const masse = (m: Partial<KoerperMasse>): KoerperMasse => ({ breite: 20, tiefe: 20, hoehe: 20, durchmesser: 20, oben: 0, innen: 10, schrift: 10, dicke: 2, ...m });

function grenzen(pos: Float32Array) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], pos[i + k]);
      max[k] = Math.max(max[k], pos[i + k]);
    }
  return { min, max };
}

const faelle: [KoerperArt, Partial<KoerperMasse>, number][] = [
  ['quader', { breite: 30, tiefe: 10, hoehe: 5 }, 30 * 10 * 5],
  ['quader', { breite: 2, tiefe: 2, hoehe: 2 }, 8],
  ['zylinder', { durchmesser: 20, hoehe: 40 }, Math.PI * 100 * 40],
  ['zylinder', { durchmesser: 3, hoehe: 1 }, Math.PI * 2.25 * 1],
  ['kegel', { durchmesser: 20, hoehe: 30, oben: 0 }, (Math.PI * 100 * 30) / 3],
  ['kegel', { durchmesser: 20, hoehe: 30, oben: 10 }, ((Math.PI * 30) / 3) * (100 + 25 + 50)],
  ['kugel', { durchmesser: 20 }, (4 / 3) * Math.PI * 1000],
  ['kugel', { durchmesser: 2 }, (4 / 3) * Math.PI],
  ['ring', { durchmesser: 30, innen: 20, hoehe: 5 }, Math.PI * (225 - 100) * 5],
  ['ring', { durchmesser: 4, innen: 3, hoehe: 1 }, Math.PI * (4 - 2.25) * 1],
  ['pyramide', { breite: 30, tiefe: 20, hoehe: 15 }, (30 * 20 * 15) / 3],
  ['pyramide', { breite: 2, tiefe: 2, hoehe: 3 }, 4],
];

for (const [art, m, soll] of faelle) {
  test(`${art} ${JSON.stringify(m)}: geschlossen, nach außen, richtiger Rauminhalt`, () => {
    const n = koerperNetz(art, masse(m));
    assert.ok(geschlossen(n), 'jede Kante genau zweimal, gegenläufig');
    const v = rauminhalt(n);
    assert.ok(v > 0, 'Dreiecke zeigen nach außen');
    // Rund wird durch Vielecke genähert: bis 3 % kleiner
    const toleranz = art === 'quader' || art === 'pyramide' ? 1e-3 : 0.03;
    assert.ok(Math.abs(v - soll) / soll < toleranz, `Rauminhalt ${v.toFixed(1)} statt ${soll.toFixed(1)}`);
    const { min, max } = grenzen(n.pos);
    assert.ok(Math.abs(min[2]) < 1e-4, 'steht auf z = 0');
    assert.ok(Math.abs(min[0] + max[0]) < 1e-3 && Math.abs(min[1] + max[1]) < 1e-3, 'mittig über dem Ursprung');
    assert.ok(n.idx.length / 3 < 60000, 'nicht zu viele Dreiecke');
  });
}

test('große Körper bleiben handlich, kleine bekommen genug Punkte', () => {
  const gross = koerperNetz('kugel', masse({ durchmesser: 200 }));
  assert.ok(gross.idx.length / 3 <= 20 * 4 ** 5);
  const quader = koerperNetz('quader', masse({ breite: 300, tiefe: 300, hoehe: 300 }));
  assert.ok(quader.idx.length / 3 <= 6 * 60 * 60 * 2);
  const zyl = koerperNetz('zylinder', masse({ durchmesser: 5, hoehe: 5 }));
  assert.ok(zyl.pos.length / 3 >= 48, 'auch ein kleiner Zylinder ist rund');
});

test('Text: geschlossen, nach außen, Größe wie eingestellt', () => {
  for (const text of ['Yoshi', 'Ä ö ü ß 123 €', 'Frohe Weihnachten!', 'B8@%&']) {
    const n = koerperNetz('text', masse({ schrift: 12, dicke: 2 }), text);
    assert.ok(n.idx.length > 0, `${text}: Netz da`);
    assert.ok(geschlossen(n), `${text}: jede Kante genau zweimal, gegenläufig`);
    assert.ok(rauminhalt(n) > 0, `${text}: nach außen`);
    const { min, max } = grenzen(n.pos);
    assert.ok(Math.abs(min[2]) < 1e-4 && Math.abs(max[2] - 2) < 1e-4, `${text}: Dicke 2 mm`);
    assert.ok(Math.abs(min[0] + max[0]) < 1e-3 && Math.abs(min[1] + max[1]) < 1e-3, `${text}: mittig`);
  }
  // Großbuchstaben so hoch wie eingestellt
  const h = grenzen(koerperNetz('text', masse({ schrift: 12, dicke: 2 }), 'HEH').pos);
  assert.ok(Math.abs(h.max[1] - h.min[1] - 12) < 0.05, `Versalhöhe ${h.max[1] - h.min[1]}`);
  assert.equal(koerperNetz('text', masse({}), '   ').idx.length, 0, 'leerer Text');
});
