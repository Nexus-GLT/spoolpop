// Zufallsklicks durch die Browser-Fassung auf nachgestelltem iPad und iPhone:
//   npm run web:build && npx vite preview --mode web --outDir dist-web --port 4180 &
//   node werkzeuge/web-zufall.cjs [Gerät wie web-klicktest] [Anfang=1] [Schritte=150]
// Derselbe Anfang gibt dieselben Zufallszahlen. Nach jedem Schritt wird geprüft: kein Fehler, keine rote
// Absturzmeldung, nichts hängt, und beim Arbeiten bleibt das Modell frei und „Fertig“ erreichbar.
const { chromium, devices } = require('playwright');
const wer = process.argv[2] ?? 'iphone';
const anfang = Number(process.argv[3] ?? 1);
const schritte = Number(process.argv[4] ?? 150);
const GERAET = { ipad: 'iPad (gen 7) landscape', 'ipad-hoch': 'iPad (gen 7)', iphone: 'iPhone 14', 'iphone-quer': 'iPhone 14 landscape', 'iphone-klein': 'iPhone SE' }[wer];
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

let a = anfang * 7919;
/** Zufall mit festem Anfang (mulberry32) */
const zufall = () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const { defaultBrowserType: _, ...geraet } = devices[GERAET];
  const c = await b.newContext({ ...geraet, deviceScaleFactor: 1, acceptDownloads: true });
  const p = await c.newPage();
  p.setDefaultTimeout(20000);
  const protokoll = [];
  const funde = new Map();
  const fund = (was) => {
    const kurz = was.slice(0, 220);
    if (!funde.has(kurz)) funde.set(kurz, protokoll.slice(-7).join(' → '));
  };
  p.on('console', (m) => m.type() === 'error' && fund(`Konsole: ${m.text()}`));
  p.on('pageerror', (e) => fund(`Fehler: ${e.message} ${(e.stack ?? '').split('\n')[1] ?? ''}`));
  p.on('dialog', (d) => d.accept());
  p.on('filechooser', () => {});
  c.on('page', (neu) => neu !== p && neu.close().catch(() => {}));
  const cdp = await c.newCDPSession(p);
  const finger = (type, punkte) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: punkte.map((q, id) => ({ x: q[0], y: q[1], id })) });
  const js = (f, x) => p.evaluate(f, x);

  await p.goto(process.env.ADRESSE ?? 'http://localhost:4180/');
  await p.waitForFunction(() => window.__farbWerkstatt);
  await warte(800);
  // Druckerwahl und Begrüßung wegräumen
  for (let i = 0; i < 4; i++) {
    await js(() => {
      document.querySelector('#fenster:not([hidden]) .druckerwahl-reihe .start-wahl')?.click();
      [...document.querySelectorAll('#fenster:not([hidden]) #fenster-knoepfe button')].at(-1)?.click();
    });
    await warte(250);
  }
  const beispiel = async () => {
    await js(() => document.querySelector('#start-beispiel')?.click());
    await p.waitForFunction(() => window.__farbWerkstatt.modell, null, { timeout: 20000 });
    await warte(500);
  };
  await beispiel();

  /** Was gerade wirklich antippbar ist */
  const knoepfe = () =>
    js(() =>
      [...document.querySelectorAll('button, summary, label, input[type=range], select')].flatMap((k, i) => {
        if (k.disabled || !k.checkVisibility() || k.closest('a')) return [];
        const r = k.getBoundingClientRect();
        const x = r.x + r.width / 2;
        const y = r.y + r.height / 2;
        const oben = document.elementFromPoint(x, y);
        if (!oben || !(k.contains(oben) || oben.contains(k))) return [];
        return [{ x, y, text: (k.id || k.dataset.werkzeug || k.dataset.gruppe || k.textContent.trim() || k.title || k.className).slice(0, 28), i }];
      }),
    );
  const pruefen = async () => {
    for (let i = 0; i < 100 && !(await js(() => document.getElementById('laden').hidden)); i++) await warte(200);
    const z = await js(() => {
      const d = document.body.dataset;
      const h = document.getElementById('haupt');
      const fertig = document.getElementById('arbeit-fertig');
      const r = fertig.getBoundingClientRect();
      const treffer = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      const fenster = !!document.querySelector('.fenster-huelle:not([hidden])') || document.body.classList.contains('vorfuehrung') || !!document.querySelector('dialog[open]');
      const k = window.__farbWerkstatt.ansicht.kamera.position.toArray();
      return {
        laedt: !document.getElementById('laden').hidden,
        meldung: document.getElementById('meldung').hidden ? '' : document.getElementById('meldung').innerText,
        stufe: d.stufe, blatt: d.blatt, werkzeug: d.werkzeug, fenster,
        anteil: (h.offsetWidth * h.offsetHeight) / (innerWidth * innerHeight),
        fertigDa: treffer === fertig || fertig.contains(treffer),
        breite: document.documentElement.scrollWidth - innerWidth,
        kamera: k.every(Number.isFinite),
      };
    });
    if (z.laedt) fund('Hängt: „Lade“ seit 20 s');
    if (/schiefgegangen|gestolpert|undefined|NaN|\[object/.test(z.meldung)) fund(`Meldung: ${z.meldung}`);
    if (!z.kamera) fund('Kamera ohne gültige Lage');
    if (z.breite > 1) fund(`Seite ist ${z.breite} px zu breit`);
    if (z.stufe === 'arbeit' && !z.fenster) {
      if (!z.fertigDa) fund(`„Fertig“ nicht erreichbar bei ${z.werkzeug} (Blatt ${z.blatt})`);
      if (z.blatt === 'zu' && z.anteil < 0.5) fund(`Modell hat beim Arbeiten nur ${Math.round(z.anteil * 100)} % bei ${z.werkzeug}`);
    }
    return z;
  };

  const ende = Date.now() + Number(process.env.SEKUNDEN ?? 75) * 1000;
  let n = 0;
  const benutzt = new Set();
  const werkzeuge = new Set();
  for (; n < schritte && Date.now() < ende; n++) {
    const m = await js(() => {
      const r = document.querySelector('#haupt canvas').getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, modell: !!window.__farbWerkstatt.modell };
    });
    if (!m.modell) await beispiel().catch(() => fund('Beispiel öffnet nicht'));
    const ort = () => [m.x + m.w * (0.2 + 0.6 * zufall()), m.y + m.h * (0.2 + 0.6 * zufall())];
    const w = zufall();
    try {
      if (n % 12 === 0) {
        // Reiner Zufall bleibt oft in Fenstern und Menüs hängen: regelmäßig eine neue Funktion wählen
        const neu = await js((z) => {
          if (document.querySelector('.fenster-huelle:not([hidden])')) return null;
          if (document.body.dataset.stufe === 'arbeit') document.getElementById('arbeit-fertig').click();
          const gruppen = [...document.querySelectorAll('.leiste [data-gruppe]')].filter((k) => !k.disabled);
          gruppen[Math.floor(z[0] * gruppen.length)]?.click();
          const alle = [...document.querySelectorAll('#werkzeug-reihe [data-werkzeug]')].filter((k) => !k.disabled && k.checkVisibility());
          const k = alle[Math.floor(z[1] * alle.length)];
          k?.click();
          return k?.dataset.werkzeug ?? null;
        }, [zufall(), zufall()]);
        protokoll.push(`<${neu}>`);
        if (neu) werkzeuge.add(neu);
      } else if (w < 0.45) {
        const alle = await knoepfe();
        const k = alle[Math.floor(zufall() * alle.length)];
        if (!k) {
          fund('Kein Knopf antippbar');
          break;
        }
        protokoll.push(`[${k.text}]`);
        benutzt.add(k.text);
        await finger('touchStart', [[k.x, k.y]]);
        await finger('touchEnd', []);
      } else {
        const zahl = w < 0.92 ? 1 : 2;
        const von = Array.from({ length: zahl }, ort);
        protokoll.push(w < 0.75 ? 'Tipp' : `Zug${zahl}`);
        await finger('touchStart', von);
        if (w >= 0.75) {
          const nach = Array.from({ length: zahl }, ort);
          for (let i = 1; i <= 5; i++) {
            await warte(16);
            await finger('touchMove', von.map((v, k) => [v[0] + ((nach[k][0] - v[0]) * i) / 5, v[1] + ((nach[k][1] - v[1]) * i) / 5]));
          }
        }
        await finger(zufall() < 0.05 ? 'touchCancel' : 'touchEnd', []);
      }
      await warte(120);
      const z = await pruefen();
      if (process.env.REDEN) console.log(n, protokoll.at(-1), JSON.stringify(z));
    } catch (e) {
      fund(`Seite antwortet nicht: ${e.message.split('\n')[0]}`);
      break;
    }
  }
  if (funde.size) await p.screenshot({ path: `/tmp/zufall-${wer}-${anfang}.png` }).catch(() => {});
  console.log(`${funde.size ? '✗' : '✓'} ${wer} Anfang ${anfang}: ${n} Schritte, ${benutzt.size} Knöpfe, ${werkzeuge.size} Werkzeuge, ${funde.size} Funde`);
  if (process.env.REDEN) console.log([...werkzeuge].join(" "));
  for (const [was, weg] of funde) console.log(`   ${was}\n      ${weg}`);
  await b.close();
  process.exit(funde.size ? 1 : 0);
})().catch((e) => {
  console.log('✗ Abbruch:', e.message.slice(0, 400));
  process.exit(1);
});
