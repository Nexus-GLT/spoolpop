// Steuert das echte Spoolpop (Debug-Bau mit KI) über tauri-driver und WebDriver.
import fs from 'node:fs';
import { execSync } from 'node:child_process';
const WD = 'http://127.0.0.1:4444';
const BIN = new URL('../../target/debug/farb-werkstatt', import.meta.url).pathname;
const O = process.env.PRUEF_ORDNER ?? '/tmp/pruef';
async function wd(method, pfad, body) {
  const r = await fetch(WD + pfad, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (j.value && j.value.error) throw new Error(`${pfad}: ${j.value.error} ${j.value.message}`);
  return j.value;
}
const neueSitzung = async () => (await wd('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: BIN } } } })).sessionId;
let sid = await neueSitzung();
const js = (script, args = []) => wd('POST', `/session/${sid}/execute/async`, { script: `const fertig = arguments[arguments.length-1]; (async () => { ${script} })().then(v => fertig({ok:v}), e => fertig({fehler:String(e && e.stack || e)}));`, args });
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const foto = (name) => execSync(`import -display :99 -window root ${O}/${name}.png`);
const ergebnis = {};
try {
  await warte(4000);
  await wd('POST', `/session/${sid}/timeouts`, { script: 120000 });
  // Rundgang-Frage weg, Modell öffnen
  console.log(await js(`localStorage.setItem('fw-rundgang','fertig'); document.querySelectorAll('.rundgang, #rundgang').forEach(e=>e.remove()); return !!window.__farbWerkstatt;`));
  console.log('öffnen', await js(`return await window.__farbWerkstatt.oeffnen('${O}/scanpilz.obj');`));
  await warte(3000);
  console.log('dialog', await js(`const d=[...document.querySelectorAll('dialog,[role=dialog],.fenster,.dialog')].find(e=>/Dein Drucker/.test(e.textContent)); if(!d) return 'keiner'; const f=[...d.querySelectorAll('button')].find(b=>/Fertig|Weiter|Übernehmen|Los|OK/i.test(b.textContent)); if(f){f.click(); return 'knopf '+f.textContent.trim();} if(d.close) d.close(); d.remove(); return 'entfernt';`));
  await warte(800);
  foto('01-geladen');
  // KI-Fenster öffnen
  console.log('ki-knopf', await js(`const k=document.getElementById('ki-knopf'); if(!k) return 'kein KI-Knopf'; k.click(); await new Promise(r=>setTimeout(r,800)); return !document.getElementById('ki').hidden;`));
  foto('02-einstellungen');
  // Schlüssel eintragen und testen (falscher zuerst)
  console.log('falsch', await js(`document.getElementById('ki-schluessel').value='abc'; document.getElementById('ki-schluessel-speichern').click(); await new Promise(r=>setTimeout(r,800)); return document.getElementById('ki-schluessel-stand').textContent;`));
  console.log('richtig', await js(`document.getElementById('ki-schluessel').value='sk-ant-pruefstand-123'; document.getElementById('ki-schluessel-speichern').click(); await new Promise(r=>setTimeout(r,1200)); return document.getElementById('ki-schluessel-stand').textContent;`));
  console.log('testen', await js(`document.getElementById('ki-testen').click(); for(let i=0;i<40;i++){ await new Promise(r=>setTimeout(r,250)); const t=document.getElementById('ki-schluessel-stand').textContent; if(/✓|✗/.test(t)) return t;} return 'zeitüberschreitung';`));
  foto('03-getestet');
  // Foto einfügen und Auftrag
  const b64 = fs.readFileSync(O + '/foto.png').toString('base64');
  console.log('auftrag1', await js(`
    document.getElementById('ki-einst-zu').click();
    const bin = Uint8Array.from(atob(arguments[0]), c => c.charCodeAt(0));
    const datei = new File([bin], 'pilz.png', { type: 'image/png' });
    const dt = new DataTransfer(); dt.items.add(datei);
    const inp = document.getElementById('ki-foto-datei'); inp.files = dt.files; inp.dispatchEvent(new Event('change'));
    await new Promise(r=>setTimeout(r,800));
    document.getElementById('ki-satz').value = 'Mach ihn druckfertig und färbe ihn wie auf dem Foto';
    document.getElementById('ki-senden').click();
    for(let i=0;i<240;i++){ await new Promise(r=>setTimeout(r,500)); if(document.getElementById('ki-stopp').hidden && document.querySelectorAll('#ki-verlauf .ki-vorschlag, #ki-verlauf [data-vorschlag]').length) break; }
    return { zeilen: [...document.querySelectorAll('#ki-verlauf > *')].map(e=>e.className+': '+e.textContent.slice(0,140)), vorschlaege: document.querySelectorAll('#ki-verlauf [data-vorschlag]').length };`, [b64]));
  foto('04-vorschlaege');
  console.log('wählen', await js(`
    const k = document.querySelector('#ki-verlauf [data-vorschlag]'); if(!k) return 'kein Vorschlag-Knopf'; k.click();
    await new Promise(r=>setTimeout(r,500));
    for(let i=0;i<240;i++){ await new Promise(r=>setTimeout(r,500)); if(document.getElementById('ki-stopp').hidden) break; }
    const fw = window.__farbWerkstatt;
    return { zeilen: [...document.querySelectorAll('#ki-verlauf > *')].slice(-4).map(e=>e.className+': '+e.textContent.slice(0,140)) };`));
  await warte(1500);
  foto('05-gefaerbt');
  console.log('pilz', await js(`
    document.getElementById('ki-satz').value = 'Bau mir schnell einen Fliegenpilz, 6 cm hoch';
    document.getElementById('ki-senden').click();
    await new Promise(r=>setTimeout(r,500));
    for(let i=0;i<240;i++){ await new Promise(r=>setTimeout(r,500)); if(document.getElementById('ki-stopp').hidden) break; }
    return { zeilen: [...document.querySelectorAll('#ki-verlauf > *')].slice(-4).map(e=>e.className+': '+e.textContent.slice(0,140)) };`));
  await warte(1500);
  foto('06-fliegenpilz');
  // Teil 2 in einem frischen Programm (sonst fragt Windows-/GTK-Dialog nach dem Verwerfen):
  // schon bemaltes Modell (3MF) – Gruppen sind die Filamentplätze, nur Filamente tauschen
  await wd('DELETE', `/session/${sid}`).catch(() => {});
  sid = await neueSitzung();
  await warte(4000);
  await wd('POST', `/session/${sid}/timeouts`, { script: 120000 });
  const bemalt = new URL('../../kern/tests/daten/wuerfel_zylinder_bemalt.3mf', import.meta.url).pathname;
  console.log('bemalt öffnen', await js(`return await window.__farbWerkstatt.oeffnen(arguments[0]);`, [bemalt]));
  await warte(2000);
  console.log('bemalt', await js(`
    document.getElementById('ki-knopf').click();
    await new Promise(r=>setTimeout(r,800));
    document.getElementById('ki-einst-zu').click();
    document.getElementById('ki-satz').value = 'Färbe das bemalte Modell wie auf dem Foto';
    document.getElementById('ki-senden').click();
    await new Promise(r=>setTimeout(r,500));
    for(let i=0;i<240;i++){ await new Promise(r=>setTimeout(r,500)); if(document.getElementById('ki-stopp').hidden) break; }
    return { zeilen: [...document.querySelectorAll('#ki-verlauf > *')].slice(-3).map(e=>e.className+': '+e.textContent.replace(/\\s+/g,' ').slice(0,160)), vorschlaege: document.querySelectorAll('#ki-verlauf [data-vorschlag]').length };`));
  foto('07-bemalt-vorschlaege');
  const vorher = await js(`return window.__farbWerkstatt.modell.kopf.filamente.map(f=>f.farbe);`);
  console.log('bemalt wählen', await js(`
    const k = document.querySelector('#ki-verlauf [data-vorschlag]'); if(!k) return 'kein Vorschlag-Knopf'; k.click();
    await new Promise(r=>setTimeout(r,500));
    for(let i=0;i<240;i++){ await new Promise(r=>setTimeout(r,500)); if(document.getElementById('ki-stopp').hidden) break; }
    return [...document.querySelectorAll('#ki-verlauf > *')].slice(-2).map(e=>e.className+': '+e.textContent.slice(0,160));`));
  const nachher = await js(`return window.__farbWerkstatt.modell.kopf.filamente.map(f=>f.farbe);`);
  console.log('Filamente vorher', JSON.stringify(vorher), 'nachher', JSON.stringify(nachher));
  await warte(1500);
  foto('08-bemalt-getauscht');
} catch (e) { console.error('FEHLER', e); }
finally { await wd('DELETE', `/session/${sid}`).catch(() => {}); }
