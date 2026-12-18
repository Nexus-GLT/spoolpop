// Tests für die Mini-Insel-Suche. Start: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUSSEN, INNEN, RAND, langeSeiten, malen, type Ecke, type Pinsel } from '../src/baum.ts';
import { TeilBemalung } from '../src/bemalung.ts';
import { Fueller } from '../src/fuellen.ts';
import { flaechenVermessen, grenzenFuer, inselnSuchen, inselnZuschlagen } from '../src/inseln.ts';
import type { TeilDaten } from '../src/modell.ts';

/** Quadrat 10 × 10 mm aus zwei Dreiecken, Filament 1 */
function quadrat(): TeilBemalung {
  const teil = {
    kopf: { grund: 1, gespiegelt: false },
    positionen: new Float32Array([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0]),
    indizes: new Uint32Array([0, 1, 2, 0, 2, 3]),
    filament: new Uint8Array([1, 1]),
    geteilt: new Map(),
  } as unknown as TeilDaten;
  return new TeilBemalung(0, teil);
}

/** Kreisscheibe in der Ebene z = 0 */
function scheibe(mx: number, my: number, r: number, f: number): Pinsel {
  const d = (p: Ecke) => Math.hypot(p[0] - mx, p[1] - my);
  return {
    f,
    lage: (a, b, c) => {
      if (Math.max(d(a), d(b), d(c)) <= r) return INNEN;
      const s: Ecke = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, 0];
      const weite = Math.max(d(a) - d(s), d(b) - d(s), d(c) - d(s), Math.hypot(a[0] - s[0], a[1] - s[1]), Math.hypot(b[0] - s[0], b[1] - s[1]), Math.hypot(c[0] - s[0], c[1] - s[1]));
      return d(s) - weite > r ? AUSSEN : RAND;
    },
    teilen: (a, b, c) => langeSeiten(a, b, c, Math.min(0.5, r / 6)),
    innen: (a, b, c) => d([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, 0]) <= r,
  };
}

function malenAuf(tb: TeilBemalung, p: Pinsel) {
  for (let d = 0; d < tb.dreiecke; d++) {
    const [a, b, c] = tb.ecken(d).map((v) => tb.punkt(v));
    tb.setzen(d, malen(tb.knoten(d), a, b, c, p));
  }
}

test('Flächen werden richtig vermessen', () => {
  const tb = quadrat();
  malenAuf(tb, scheibe(5, 5, 2, 3));
  const alle = flaechenVermessen(new Fueller(tb), () => true).sort((a, b) => a.flaeche - b.flaeche);
  assert.equal(alle.length, 2);
  const [kreis, rest] = alle;
  assert.equal(kreis.bereich.f, 3);
  assert.equal(kreis.nachbar, 1);
  assert.ok(Math.abs(kreis.flaeche - Math.PI * 4) < 0.6, `Kreisfläche ${kreis.flaeche}`);
  assert.ok(Math.abs(kreis.flaeche + rest.flaeche - 100) < 1e-6, 'Flächen summieren sich zum Quadrat');
  // Umfang: Kreis 4π, die Treppenkante macht ihn etwas länger
  assert.ok(kreis.umfang > 4 * Math.PI * 0.95 && kreis.umfang < 4 * Math.PI * 1.6, `Umfang ${kreis.umfang}`);
  // Rest: Außenrand 40 mm plus Loch
  assert.ok(Math.abs(rest.umfang - 40 - kreis.umfang) < 1e-6, `Restumfang ${rest.umfang}`);
  assert.ok(kreis.breite > 1 && kreis.breite < 2.2, `Breite ${kreis.breite}`);
  assert.ok(Math.abs(kreis.mitte[0] - 5) < 0.1 && Math.abs(kreis.mitte[1] - 5) < 0.1);
});

test('Krümel und dünne Streifen werden gefunden und zugeschlagen', () => {
  const tb = quadrat();
  malenAuf(tb, scheibe(5, 5, 2, 3)); // gewollt
  malenAuf(tb, scheibe(2, 8, 0.2, 3)); // Krümel
  malenAuf(tb, scheibe(8, 2, 0.25, 4)); // Krümel in anderer Farbe
  // hauchdünner Streifen: Rechteck 6 × 0,03 mm, über die Diagonale hinweg
  const streifen: Pinsel = {
    f: 2,
    lage: (a, b, c) => {
      const xs = [a[0], b[0], c[0]];
      const ys = [a[1], b[1], c[1]];
      const innen = (x: number, y: number) => x >= 2 && x <= 8 && y >= 0.5 && y <= 0.53;
      if (xs.every((x, i) => innen(x, ys[i]))) return INNEN;
      if (Math.max(...xs) < 2 || Math.min(...xs) > 8 || Math.max(...ys) < 0.5 || Math.min(...ys) > 0.53) return AUSSEN;
      return RAND;
    },
    teilen: (a, b, c) => langeSeiten(a, b, c, 0.01),
    innen: (a, b, c) => {
      const x = (a[0] + b[0] + c[0]) / 3,
        y = (a[1] + b[1] + c[1]) / 3;
      return x >= 2 && x <= 8 && y >= 0.5 && y <= 0.53;
    },
  };
  malenAuf(tb, streifen);
  const fu = new Fueller(tb);
  const inseln = inselnSuchen(fu, grenzenFuer(0.2));
  const farben = inseln.map((i) => i.bereich.f).sort();
  assert.deepEqual(farben, [2, 3, 4], JSON.stringify(inseln.map((i) => ({ f: i.bereich.f, a: i.flaeche, b: i.breite }))));
  const streifenInsel = inseln.find((i) => i.bereich.f === 2)!;
  assert.ok(streifenInsel.flaeche > 0.1 && streifenInsel.breite < 0.05, `Streifen ${streifenInsel.flaeche} / ${streifenInsel.breite}`);
  assert.ok(inseln.every((i) => i.nachbar === 1));

  inselnZuschlagen(inseln, (t, d, k) => t.setzen(d, k));
  const danach = flaechenVermessen(new Fueller(tb), () => true);
  assert.equal(danach.length, 2, 'nur noch Grund und der gewollte Kreis');
  assert.equal(inselnSuchen(new Fueller(tb), grenzenFuer(0.2)).length, 0);
});
