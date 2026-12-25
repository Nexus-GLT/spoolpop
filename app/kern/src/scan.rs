//! Scans lesen: GLB/glTF und OBJ (mit MTL und Textur, auch in einer ZIP-Datei).
//!
//! Scans bringen ihre Farben als Bild (Textur) mit. Die Werkstatt bestimmt daraus je
//! Dreieck eine Farbe, die Scanfarbe: das Mittel der Textur über die Fläche des Dreiecks.
//! Aus den Scanfarben verteilt [`crate::farben`] später die Filamente.
//!
//! Achsen: glTF und die OBJ-Dateien der Handy-Scanner stehen mit y nach oben und in Metern.
//! Die Werkstatt rechnet mit z nach oben und in mm.

use std::borrow::Cow;
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};

use serde_json::Value;

use crate::grenzen::{self, begrenzt_lesen, koordinate_ok, kurz, Vorrat, Zaehler};
use crate::{format_fehler, grundfilamente, Fehler, Modell, Platte, Quelle, Teil};

/// Liefert eine Datei, auf die das Modell verweist (Textur, MTL, BIN), oder None
pub type Holen<'a> = &'a dyn Fn(&str) -> Option<Vec<u8>>;

// ---------------------------------------------------------------------------------------
// Bilder und Farben

struct Bild {
    b: usize,
    h: usize,
    px: Vec<u8>,
}

/// Bildpunkte und Bytes, die für Texturen noch übrig sind
struct Bildvorrat {
    punkte: Cell<u64>,
    bytes: Cell<u64>,
}

impl Bildvorrat {
    fn neu() -> Self {
        Bildvorrat { punkte: Cell::new(grenzen::BILDPUNKTE_MAX), bytes: Cell::new(grenzen::BILDDATEN_MAX) }
    }
}

impl Bild {
    /// `frei`: was alle Texturen zusammen noch belegen dürfen. Die Größe steht im Kopf des Bildes
    /// und wird geprüft, bevor es ausgepackt wird.
    fn laden(daten: &[u8], frei: &Bildvorrat) -> Option<Bild> {
        frei.bytes.set(frei.bytes.get().checked_sub(daten.len() as u64)?);
        let leser = || image::ImageReader::new(std::io::Cursor::new(daten)).with_guessed_format().ok();
        let (b, h) = leser()?.into_dimensions().ok()?;
        frei.punkte.set(frei.punkte.get().checked_sub(b as u64 * h as u64)?);
        let bild = leser()?.decode().ok()?.to_rgb8();
        let (b, h) = (bild.width() as usize, bild.height() as usize);
        (b > 0 && h > 0).then(|| Bild { b, h, px: bild.into_raw() })
    }

    fn pixel(&self, x: i64, y: i64) -> [f32; 3] {
        let x = x.rem_euclid(self.b as i64) as usize;
        let y = y.rem_euclid(self.h as i64) as usize;
        let o = (y * self.b + x) * 3;
        [self.px[o] as f32, self.px[o + 1] as f32, self.px[o + 2] as f32]
    }

    /// Farbe (0–255) an der Stelle (u, v), v von oben gezählt; bilinear, die Textur wiederholt sich
    fn farbe(&self, u: f32, v: f32) -> [f32; 3] {
        let x = u.rem_euclid(1.0) * self.b as f32 - 0.5;
        let y = v.rem_euclid(1.0) * self.h as f32 - 0.5;
        let (x0, y0) = (x.floor(), y.floor());
        let (fx, fy) = (x - x0, y - y0);
        let (xi, yi) = (x0 as i64, y0 as i64);
        let a = self.pixel(xi, yi);
        let b = self.pixel(xi + 1, yi);
        let c = self.pixel(xi, yi + 1);
        let d = self.pixel(xi + 1, yi + 1);
        std::array::from_fn(|k| {
            let oben = a[k] + (b[k] - a[k]) * fx;
            let unten = c[k] + (d[k] - c[k]) * fx;
            oben + (unten - oben) * fy
        })
    }

    /// Mittlere Farbe des Dreiecks mit den Texturkoordinaten `uv` (v von oben)
    fn mittel(&self, uv: [[f32; 2]; 3]) -> [f32; 3] {
        let (w, h) = (self.b as f32, self.h as f32);
        let e1 = [(uv[1][0] - uv[0][0]) * w, (uv[1][1] - uv[0][1]) * h];
        let e2 = [(uv[2][0] - uv[0][0]) * w, (uv[2][1] - uv[0][1]) * h];
        let pixel_flaeche = (e1[0] * e2[1] - e1[1] * e2[0]).abs() / 2.0;
        // In k² gleich große Dreiecke teilen und jeweils in der Mitte messen
        let k = ((pixel_flaeche.sqrt() / 3.0).ceil() as usize).clamp(1, 6);
        let kf = k as f32;
        let mut summe = [0.0f32; 3];
        let mut n = 0.0;
        let mut messen = |a: f32, b: f32| {
            let c = 1.0 - a - b;
            let u = uv[0][0] * c + uv[1][0] * a + uv[2][0] * b;
            let v = uv[0][1] * c + uv[1][1] * a + uv[2][1] * b;
            let f = self.farbe(u, v);
            for j in 0..3 {
                summe[j] += f[j];
            }
            n += 1.0;
        };
        for i in 0..k {
            for j in 0..k - i {
                messen((i as f32 + 1.0 / 3.0) / kf, (j as f32 + 1.0 / 3.0) / kf);
                if j + 1 < k - i {
                    messen((i as f32 + 2.0 / 3.0) / kf, (j as f32 + 2.0 / 3.0) / kf);
                }
            }
        }
        summe.map(|s| s / n)
    }
}

fn linear(s: f32) -> f32 {
    let s = s / 255.0;
    if s <= 0.04045 {
        s / 12.92
    } else {
        ((s + 0.055) / 1.055).powf(2.4)
    }
}

fn srgb(l: f32) -> f32 {
    let l = l.clamp(0.0, 1.0);
    255.0 * if l <= 0.003_130_8 { l * 12.92 } else { 1.055 * l.powf(1.0 / 2.4) - 0.055 }
}

fn als_byte(f: [f32; 3]) -> [u8; 3] {
    f.map(|x| x.round().clamp(0.0, 255.0) as u8)
}

// ---------------------------------------------------------------------------------------
// Sammeln der Dreiecke

/// Ein Netz im Aufbau; gleiche Punkte werden zusammengelegt (Scans doppeln sie an Texturnähten)
#[derive(Default)]
struct Sammler {
    name: String,
    positionen: Vec<[f32; 3]>,
    dreiecke: Vec<[u32; 3]>,
    farben: Vec<[u8; 3]>,
    farbig: bool,
    punkte: HashMap<[u32; 3], u32>,
}

impl Sammler {
    fn neu(name: &str) -> Self {
        Sammler { name: name.to_string(), ..Default::default() }
    }

    /// Nummer des Punkts, oder None, wenn seine Lage keine brauchbare Zahl ist
    fn punkt(&mut self, p: [f32; 3]) -> Option<u32> {
        if !koordinate_ok(p) {
            return None;
        }
        // +0.0 macht aus −0 eine 0, damit beide gleich zählen
        let schluessel = p.map(|x| (x + 0.0).to_bits());
        let n = self.positionen.len() as u32;
        Some(*self.punkte.entry(schluessel).or_insert_with(|| {
            self.positionen.push(p);
            n
        }))
    }

    fn dreieck(&mut self, d: [Option<u32>; 3], farbe: Option<[u8; 3]>) {
        let [Some(a), Some(b), Some(c)] = d else { return };
        let d = [a, b, c];
        if d[0] == d[1] || d[1] == d[2] || d[0] == d[2] {
            return;
        }
        self.dreiecke.push(d);
        self.farbig |= farbe.is_some();
        self.farben.push(farbe.unwrap_or([200, 200, 200]));
    }
}

/// y nach oben (m) → z nach oben (mm)
fn achsen(p: [f64; 3], faktor: f64) -> [f32; 3] {
    [(p[0] * faktor) as f32, (-p[2] * faktor) as f32, (p[1] * faktor) as f32]
}

/// Punkte, die nur um Rechenungenauigkeit auseinanderliegen (unter [`NAHT`] mm), werden
/// einer. Manche Programme rechnen die Punkte an einer Textur-Naht für jede Seite neu aus,
/// dann stimmen sie nicht aufs Bit überein und das Netz hätte dort einen Schlitz.
const NAHT: f32 = 0.001;

fn naehte_schliessen(s: &mut Sammler) {
    let zelle = |p: [f32; 3]| p.map(|x| (x / NAHT).floor() as i64);
    let mut raster: HashMap<[i64; 3], Vec<u32>> = HashMap::with_capacity(s.positionen.len());
    let mut ziel: Vec<u32> = (0..s.positionen.len() as u32).collect();
    let mut zusammen = 0;
    for i in 0..s.positionen.len() {
        let p = s.positionen[i];
        let z = zelle(p);
        let mut gefunden = None;
        'suche: for dx in -1..=1 {
            for dy in -1..=1 {
                for dz in -1..=1 {
                    if let Some(liste) = raster.get(&[z[0] + dx, z[1] + dy, z[2] + dz]) {
                        for &j in liste {
                            let q = s.positionen[j as usize];
                            if (0..3).all(|k| (p[k] - q[k]).abs() <= NAHT) {
                                gefunden = Some(j);
                                break 'suche;
                            }
                        }
                    }
                }
            }
        }
        match gefunden {
            Some(j) => {
                ziel[i] = j;
                zusammen += 1;
            }
            None => raster.entry(z).or_default().push(i as u32),
        }
    }
    if zusammen == 0 {
        return;
    }
    let mut dreiecke = Vec::with_capacity(s.dreiecke.len());
    let mut farben = Vec::with_capacity(s.farben.len());
    for (d, f) in s.dreiecke.iter().zip(&s.farben) {
        let d = d.map(|i| ziel[i as usize]);
        if d[0] != d[1] && d[1] != d[2] && d[0] != d[2] {
            dreiecke.push(d);
            farben.push(*f);
        }
    }
    s.dreiecke = dreiecke;
    s.farben = farben;
}

/// Mehr Hinweise liest niemand; präparierte Dateien könnten Hunderttausende auslösen
const HINWEISE_MAX: usize = 20;

fn modell_bauen(name: &str, mut sammler: Vec<Sammler>, mut hinweise: Vec<String>) -> Result<Modell, Fehler> {
    let mut gesehen = HashSet::new();
    hinweise.retain(|h| gesehen.insert(h.clone()));
    hinweise.truncate(HINWEISE_MAX);
    for s in sammler.iter_mut() {
        naehte_schliessen(s);
    }
    sammler.retain(|s| !s.dreiecke.is_empty());
    // Gleiche Namen durchnummerieren („Yoshi 1“, „Yoshi 2“), damit man die Objekte unterscheidet
    let mut zahl: HashMap<String, (usize, usize)> = HashMap::new();
    for s in &sammler {
        zahl.entry(s.name.clone()).or_default().0 += 1;
    }
    for s in sammler.iter_mut() {
        if let Some(z) = zahl.get_mut(&s.name) {
            if z.0 > 1 {
                z.1 += 1;
                s.name = format!("{} {}", s.name, z.1);
            }
        }
    }
    let teile: Vec<Teil> = sammler
        .into_iter()
        .filter(|s| !s.dreiecke.is_empty())
        .enumerate()
        .map(|(i, s)| {
            let n = s.dreiecke.len();
            Teil {
                name: s.name.clone(),
                objekt: s.name,
                objekt_nr: i as u32,
                platte: 0,
                positionen: s.positionen,
                dreiecke: s.dreiecke,
                filament: vec![1; n],
                grund: 1,
                bemalung: Vec::new(),
                bemalung_gespiegelt: false,
                scanfarben: if s.farbig { s.farben } else { Vec::new() },
            }
        })
        .collect();
    if teile.is_empty() {
        return Err(format_fehler("die Datei enthält keine Dreiecke"));
    }
    if teile.iter().all(|t| t.scanfarben.is_empty()) {
        hinweise.push("Die Datei bringt keine Farben mit (keine Textur gefunden). Du kannst sie wie eine STL anmalen.".into());
    }
    let mut m = Modell {
        name: name.to_string(),
        quelle: Quelle::Scan,
        filamente: grundfilamente(),
        teile,
        platten: vec![Platte::neu("Platte 1", [0.0, 0.0])],
        bett: crate::drucker::aktuell().bett,
        hinweise,
        projekt_einstellungen: None,
    };
    m.auf_platte_stellen();
    let (min, max) = m.grenzen();
    let groesse = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    let d = crate::drucker::aktuell();
    if groesse[0] > d.bett[0] || groesse[1] > d.bett[1] || groesse[2] > d.hoehe {
        m.hinweise.push(format!(
            "Der Scan ist {:.0} × {:.0} × {:.0} mm groß und passt so nicht auf den {}. Verkleinern kannst du ihn in Bambu Studio (Skalieren), die Farben bleiben dabei erhalten.",
            groesse[0], groesse[1], groesse[2], d.name
        ));
    }
    Ok(m)
}

// ---------------------------------------------------------------------------------------
// Hilfen für Dateinamen und Adressen

/// Name fürs Objekt: der Dateiname ohne Endung, bei einer ZIP-Datei deren Name
/// („Yoshi.zip (textured_output.obj)“ → „Yoshi“)
fn dateistamm(name: &str) -> String {
    let klein = name.to_lowercase();
    let datei = match klein.find(".zip (") {
        Some(i) => &name[..i],
        None => name,
    };
    let datei = datei.rsplit(['/', '\\']).next().unwrap_or(datei);
    datei.rsplit_once('.').map(|x| x.0).filter(|s| !s.trim().is_empty()).unwrap_or(datei).to_string()
}

/// Namen, die Programme einem Knoten geben, wenn sie keinen besseren haben
/// („mesh“ bei Scaniverse, „Object_2“ bei Sketchfab, „Mesh.001“ bei Blender)
fn nichtssagend(name: &str) -> bool {
    let n: String = name.to_lowercase().chars().filter(|c| c.is_alphabetic()).collect();
    matches!(
        n.as_str(),
        "" | "mesh"
            | "meshes"
            | "root"
            | "rootnode"
            | "object"
            | "objects"
            | "defaultobject"
            | "node"
            | "default"
            | "scene"
            | "model"
            | "geometry"
            | "group"
            | "polysurface"
            | "untitled"
            | "body"
            | "texturedmesh"
            | "texturedoutput"
            | "sketchfabmodel"
            | "gltfscenerootnode"
    )
}

/// „Textur%20A.jpg“ → „Textur A.jpg“
fn prozent_dekodieren(s: &str) -> String {
    let b = s.as_bytes();
    let mut aus = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let ziffer = |b: u8| (b as char).to_digit(16);
            if let (Some(x), Some(y)) = (ziffer(b[i + 1]), ziffer(b[i + 2])) {
                aus.push((x * 16 + y) as u8);
                i += 3;
                continue;
            }
        }
        aus.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&aus).into_owned()
}

fn base64(text: &str) -> Option<Vec<u8>> {
    let wert = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return None,
        } as u32)
    };
    let zeichen: Vec<u8> = text.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'=').collect();
    let mut aus = Vec::with_capacity(zeichen.len() * 3 / 4);
    for block in zeichen.chunks(4) {
        let mut n = 0u32;
        for (i, &c) in block.iter().enumerate() {
            n |= wert(c)? << (18 - 6 * i);
        }
        let bytes = n.to_be_bytes();
        aus.extend_from_slice(&bytes[1..block.len()]);
    }
    Some(aus)
}

/// Zeigt die Adresse auf etwas außerhalb des Modellordners?
fn adresse_verboten(uri: &str) -> bool {
    !uri.starts_with("data:") && grenzen::verweis_teile(&prozent_dekodieren(uri)).is_none()
}

/// Hinweis zu einer Datei, die nicht geladen wurde: gesperrter Verweis oder `sonst`
fn fehlt_hinweis(uri: &str, sonst: String) -> String {
    if adresse_verboten(uri) {
        format!(
            "Das Modell verweist auf „{}“ außerhalb seines Ordners. Spoolpop lädt das zu deiner Sicherheit nicht. Leg die Datei neben das Modell, wenn du sie brauchst.",
            kurz(uri)
        )
    } else {
        sonst
    }
}

/// Inhalt einer Adresse aus glTF/OBJ: eingebettet (data:) oder Datei daneben. Führt der Verweis
/// woandershin, zählt nur noch der Dateiname: viele Programme schreiben volle Pfade hinein,
/// und die Textur liegt trotzdem neben dem Modell.
fn adresse_holen(uri: &str, holen: Holen) -> Option<Vec<u8>> {
    if let Some(rest) = uri.strip_prefix("data:") {
        let (kopf, daten) = rest.split_once(',')?;
        return if kopf.ends_with(";base64") { base64(daten) } else { Some(prozent_dekodieren(daten).into_bytes()) };
    }
    let name = prozent_dekodieren(uri).replace('\\', "/");
    let versuch = |n: &str| grenzen::verweis_teile(n).and_then(|_| holen(n));
    versuch(&name).or_else(|| name.rsplit('/').next().filter(|k| *k != name).and_then(versuch))
}

// ---------------------------------------------------------------------------------------
// glTF / GLB

/// Liest eine GLB-Datei (glTF in einer Datei)
pub fn glb_lesen(daten: &[u8], name: &str, holen: Holen) -> Result<Modell, Fehler> {
    let u32_bei = |o: usize| daten.get(o..o + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    if daten.get(0..4) != Some(b"glTF") {
        return Err(format_fehler("keine GLB-Datei (Kennung fehlt)"));
    }
    if u32_bei(4) != Some(2) {
        return Err(Fehler::NichtUnterstuetzt("Diese GLB-Datei hat das alte Format glTF 1. Bitte neu als GLB exportieren.".into()));
    }
    let mut json: Option<&[u8]> = None;
    let mut bin: Option<&[u8]> = None;
    let mut o = 12;
    while let (Some(laenge), Some(art)) = (u32_bei(o), u32_bei(o + 4)) {
        let inhalt = daten.get(o + 8..).and_then(|d| d.get(..laenge as usize)).ok_or_else(|| format_fehler("GLB-Datei ist abgeschnitten"))?;
        match art {
            0x4E4F_534A if json.is_none() => json = Some(inhalt),
            0x004E_4942 if bin.is_none() => bin = Some(inhalt),
            _ => {}
        }
        o += 8 + laenge as usize;
    }
    let json = json.ok_or_else(|| format_fehler("GLB-Datei ohne Inhaltsverzeichnis"))?;
    gltf_lesen(json, bin, name, holen)
}

struct Zugriff<'a> {
    g: &'a Value,
    puffer: Vec<Option<Vec<u8>>>,
    zaehler: Zaehler,
}

fn zahl(v: &Value, feld: &str, vorgabe: u64) -> u64 {
    v.get(feld).and_then(Value::as_u64).unwrap_or(vorgabe)
}

fn liste<'a>(g: &'a Value, feld: &str) -> &'a [Value] {
    g.get(feld).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

impl Zugriff<'_> {
    /// Rohdaten einer bufferView
    fn ansicht(&self, nr: usize) -> Result<(&[u8], usize), Fehler> {
        let v = liste(self.g, "bufferViews").get(nr).ok_or_else(|| format_fehler("bufferView fehlt"))?;
        let puffer = self.puffer.get(zahl(v, "buffer", 0) as usize).and_then(|p| p.as_deref());
        let puffer = puffer.ok_or_else(|| format_fehler("Datenpuffer fehlt (fehlt die .bin-Datei?)"))?;
        let start = zahl(v, "byteOffset", 0) as usize;
        let laenge = zahl(v, "byteLength", 0) as usize;
        let daten = puffer.get(start..).and_then(|p| p.get(..laenge)).ok_or_else(|| format_fehler("bufferView zeigt aus dem Puffer heraus"))?;
        Ok((daten, zahl(v, "byteStride", 0) as usize))
    }

    /// Ein Accessor als Zahlen (normierte Ganzzahlen werden zu 0–1), dazu die Zahl der Komponenten
    fn zahlen(&self, nr: usize, normieren: bool) -> Result<(Vec<f64>, usize), Fehler> {
        let a = liste(self.g, "accessors").get(nr).ok_or_else(|| format_fehler("accessor fehlt"))?;
        let anzahl = zahl(a, "count", 0) as usize;
        let komp = match a.get("type").and_then(Value::as_str).unwrap_or("") {
            "SCALAR" => 1,
            "VEC2" => 2,
            "VEC3" => 3,
            "VEC4" => 4,
            "MAT4" => 16,
            t => return Err(format_fehler(format!("unbekannter accessor-Typ {t}"))),
        };
        let typ = zahl(a, "componentType", 5126);
        let groesse = match typ {
            5120 | 5121 => 1,
            5122 | 5123 => 2,
            5125 | 5126 => 4,
            _ => return Err(format_fehler(format!("unbekannter Zahlentyp {typ}"))),
        };
        if a.get("sparse").is_some() {
            return Err(Fehler::NichtUnterstuetzt("Diese GLB-Datei nutzt „sparse accessors“, die kann Spoolpop nicht lesen.".into()));
        }
        let normiert = normieren || a.get("normalized").and_then(Value::as_bool).unwrap_or(false);
        // Erst prüfen, ob es die Zahlen wirklich gibt, dann Speicher anfordern
        let gesamt = anzahl.saturating_mul(komp);
        self.zaehler.zahlen(gesamt)?;
        let Some(ansicht) = a.get("bufferView").and_then(Value::as_u64) else {
            return Ok((vec![0.0; gesamt], komp));
        };
        let (daten, schritt) = self.ansicht(ansicht as usize)?;
        let schritt = if schritt == 0 { komp * groesse } else { schritt };
        if schritt < komp * groesse {
            return Err(format_fehler("accessor überlappt sich selbst"));
        }
        let versatz = zahl(a, "byteOffset", 0) as usize;
        let ende = (anzahl.saturating_sub(1)).checked_mul(schritt).and_then(|n| n.checked_add(versatz)?.checked_add(komp * groesse));
        if anzahl > 0 && ende.is_none_or(|e| e > daten.len()) {
            return Err(format_fehler("accessor ist länger als seine Daten"));
        }
        let mut aus = vec![0.0; gesamt];
        for i in 0..anzahl {
            for k in 0..komp {
                let o = versatz + i * schritt + k * groesse;
                let b = &daten[o..o + groesse];
                aus[i * komp + k] = match typ {
                    5120 => {
                        let x = b[0] as i8 as f64;
                        if normiert { (x / 127.0).max(-1.0) } else { x }
                    }
                    5121 => {
                        let x = b[0] as f64;
                        if normiert { x / 255.0 } else { x }
                    }
                    5122 => {
                        let x = i16::from_le_bytes([b[0], b[1]]) as f64;
                        if normiert { (x / 32767.0).max(-1.0) } else { x }
                    }
                    5123 => {
                        let x = u16::from_le_bytes([b[0], b[1]]) as f64;
                        if normiert { x / 65535.0 } else { x }
                    }
                    5125 => u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f64,
                    _ => f32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f64,
                };
            }
        }
        Ok((aus, komp))
    }
}

/// Material: Grundfarbe (linear) und Textur
#[derive(Clone)]
struct Stoff {
    faktor: [f32; 3],
    bild: Option<usize>,
    texcoord: usize,
}

type Matrix = [f64; 16];
const EINHEIT: Matrix = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.];

fn mal(a: &Matrix, b: &Matrix) -> Matrix {
    // spaltenweise gespeichert wie in glTF
    let mut c = [0.0; 16];
    for s in 0..4 {
        for z in 0..4 {
            c[s * 4 + z] = (0..4).map(|k| a[k * 4 + z] * b[s * 4 + k]).sum();
        }
    }
    c
}

fn knoten_matrix(n: &Value) -> Matrix {
    if let Some(m) = n.get("matrix").and_then(Value::as_array).filter(|m| m.len() == 16) {
        return std::array::from_fn(|i| m[i].as_f64().unwrap_or(0.0));
    }
    let feld = |name: &str, vorgabe: &[f64]| -> Vec<f64> {
        n.get(name)
            .and_then(Value::as_array)
            .map(|a| a.iter().map(|x| x.as_f64().unwrap_or(0.0)).collect())
            .filter(|a: &Vec<f64>| a.len() == vorgabe.len())
            .unwrap_or_else(|| vorgabe.to_vec())
    };
    let t = feld("translation", &[0., 0., 0.]);
    let r = feld("rotation", &[0., 0., 0., 1.]);
    let s = feld("scale", &[1., 1., 1.]);
    let (x, y, z, w) = (r[0], r[1], r[2], r[3]);
    let rot = [
        1. - 2. * (y * y + z * z),
        2. * (x * y + z * w),
        2. * (x * z - y * w),
        2. * (x * y - z * w),
        1. - 2. * (x * x + z * z),
        2. * (y * z + x * w),
        2. * (x * z + y * w),
        2. * (y * z - x * w),
        1. - 2. * (x * x + y * y),
    ];
    let mut m = EINHEIT;
    for spalte in 0..3 {
        for zeile in 0..3 {
            m[spalte * 4 + zeile] = rot[spalte * 3 + zeile] * s[spalte];
        }
    }
    m[12] = t[0];
    m[13] = t[1];
    m[14] = t[2];
    m
}

fn anwenden(m: &Matrix, p: [f64; 3]) -> [f64; 3] {
    std::array::from_fn(|z| m[z] * p[0] + m[4 + z] * p[1] + m[8 + z] * p[2] + m[12 + z])
}

fn gespiegelt(m: &Matrix) -> bool {
    let det = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
    det < 0.0
}

/// Führt ein Knoten über seine Kinder wieder zu sich selbst?
fn hat_kreis(knoten: &[Value]) -> bool {
    let kinder = |n: usize| liste(&knoten[n], "children");
    // 0 = neu, 1 = gerade unterwegs, 2 = fertig
    let mut stand = vec![0u8; knoten.len()];
    for start in 0..knoten.len() {
        if stand[start] != 0 {
            continue;
        }
        stand[start] = 1;
        let mut weg = vec![(start, 0)];
        while let Some((n, i)) = weg.last_mut() {
            let Some(k) = kinder(*n).get(*i) else {
                stand[*n] = 2;
                weg.pop();
                continue;
            };
            *i += 1;
            let Some(k) = k.as_u64().map(|k| k as usize).filter(|k| *k < knoten.len()) else { continue };
            match stand[k] {
                0 => {
                    stand[k] = 1;
                    weg.push((k, 0));
                }
                1 => return true,
                _ => {}
            }
        }
    }
    false
}

/// Liest glTF (JSON, dazu der BIN-Teil einer GLB-Datei)
pub fn gltf_lesen(json: &[u8], bin: Option<&[u8]>, name: &str, holen: Holen) -> Result<Modell, Fehler> {
    grenzen::json_pruefen(json)?;
    let g: Value = serde_json::from_slice(json).map_err(|e| format_fehler(format!("glTF-Inhalt unlesbar: {e}")))?;
    let mut hinweise = Vec::new();
    for e in liste(&g, "extensionsRequired").iter().filter_map(Value::as_str) {
        if e.contains("draco") || e.contains("meshopt") {
            return Err(Fehler::NichtUnterstuetzt(
                "Diese GLB-Datei ist komprimiert (Draco/Meshopt), das kann Spoolpop nicht lesen. Bitte ohne Komprimierung oder als OBJ exportieren.".into(),
            ));
        }
    }

    // Datenpuffer
    for uri in liste(&g, "buffers").iter().filter_map(|b| b.get("uri")).filter_map(Value::as_str) {
        if adresse_verboten(uri) {
            return Err(format_fehler(fehlt_hinweis(uri, String::new())));
        }
    }
    let puffer = liste(&g, "buffers")
        .iter()
        .enumerate()
        .map(|(i, b)| match b.get("uri").and_then(Value::as_str) {
            Some(uri) => adresse_holen(uri, holen),
            None if i == 0 => bin.map(<[u8]>::to_vec),
            None => None,
        })
        .collect();
    let z = Zugriff { g: &g, puffer, zaehler: Zaehler::default() };

    // Bilder werden erst geladen, wenn ein Material sie braucht
    let mut bilder: Vec<Bild> = Vec::new();
    let frei = Bildvorrat::neu();
    let mut bild_nr: HashMap<usize, Option<usize>> = HashMap::new();
    let mut bild_laden = |quelle: usize, hinweise: &mut Vec<String>| -> Option<usize> {
        *bild_nr.entry(quelle).or_insert_with(|| {
            let bild = liste(&g, "images").get(quelle)?;
            let uri = bild.get("uri").and_then(Value::as_str);
            let daten = if let Some(v) = bild.get("bufferView").and_then(Value::as_u64) {
                z.ansicht(v as usize).ok().map(|(d, _)| Cow::Borrowed(d))
            } else {
                uri.and_then(|u| adresse_holen(u, holen)).map(Cow::Owned)
            };
            match daten.as_deref().and_then(|d| Bild::laden(d, &frei)) {
                Some(b) => {
                    bilder.push(b);
                    Some(bilder.len() - 1)
                }
                None => {
                    let sonst = "Eine Textur ließ sich nicht lesen (nur PNG und JPEG gehen), dort fehlen die Farben.".to_string();
                    hinweise.push(if daten.is_none() { fehlt_hinweis(uri.unwrap_or("data:"), sonst) } else { sonst });
                    None
                }
            }
        })
    };

    let stoffe: Vec<Stoff> = liste(&g, "materials")
        .iter()
        .map(|m| {
            let pbr = m.get("pbrMetallicRoughness");
            let spec = m.get("extensions").and_then(|e| e.get("KHR_materials_pbrSpecularGlossiness"));
            let faktor = pbr
                .and_then(|p| p.get("baseColorFactor"))
                .or_else(|| spec.and_then(|s| s.get("diffuseFactor")))
                .and_then(Value::as_array)
                .map(|a| std::array::from_fn(|i| a.get(i).and_then(Value::as_f64).unwrap_or(1.0) as f32))
                .unwrap_or([1.0; 3]);
            let textur = pbr.and_then(|p| p.get("baseColorTexture")).or_else(|| spec.and_then(|s| s.get("diffuseTexture")));
            let quelle = textur
                .and_then(|t| t.get("index"))
                .and_then(Value::as_u64)
                .and_then(|t| liste(&g, "textures").get(t as usize))
                .and_then(|t| t.get("source"))
                .and_then(Value::as_u64);
            let bild = quelle.and_then(|q| bild_laden(q as usize, &mut hinweise));
            let texcoord = textur.map(|t| zahl(t, "texCoord", 0) as usize).unwrap_or(0);
            Stoff { faktor, bild, texcoord }
        })
        .collect();

    // Knoten durchlaufen (Szene, sonst alle Wurzeln)
    let knoten = liste(&g, "nodes");
    if hat_kreis(knoten) {
        return Err(format_fehler("die Teile verweisen im Kreis aufeinander"));
    }
    let wurzeln: Vec<usize> = match g.get("scenes").and_then(Value::as_array).filter(|s| !s.is_empty()) {
        Some(szenen) => {
            let s = &szenen[(zahl(&g, "scene", 0) as usize).min(szenen.len() - 1)];
            liste(s, "nodes").iter().filter_map(Value::as_u64).map(|n| n as usize).collect()
        }
        None => {
            let kinder: HashSet<usize> = knoten.iter().flat_map(|n| liste(n, "children").iter().filter_map(Value::as_u64)).map(|n| n as usize).collect();
            (0..knoten.len()).filter(|i| !kinder.contains(i)).collect()
        }
    };
    let mut stapel: Vec<(usize, Matrix, usize)> = wurzeln.into_iter().map(|n| (n, EINHEIT, 0)).collect();
    let mut sammler: Vec<Sammler> = Vec::new();
    let objektname = dateistamm(name);
    while let Some((nr, eltern, tiefe)) = stapel.pop() {
        let Some(n) = knoten.get(nr) else { continue };
        if tiefe > 64 {
            continue;
        }
        let welt = mal(&eltern, &knoten_matrix(n));
        // Ein Knoten darf mehrfach vorkommen, jede Kopie zählt
        z.zaehler.komponenten(1 + liste(n, "children").len())?;
        for k in liste(n, "children").iter().filter_map(Value::as_u64) {
            stapel.push((k as usize, welt, tiefe + 1));
        }
        let Some(netz) = n.get("mesh").and_then(Value::as_u64).and_then(|m| liste(&g, "meshes").get(m as usize)) else {
            continue;
        };
        let teilname = [n.get("name"), netz.get("name")]
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .find(|s| !nichtssagend(s))
            .map(|s| kurz(s.trim()))
            .unwrap_or_else(|| objektname.clone());
        let mut s = Sammler::neu(&teilname);
        let umdrehen = gespiegelt(&welt);
        z.zaehler.komponenten(liste(netz, "primitives").len())?;
        for prim in liste(netz, "primitives") {
            if prim.get("extensions").is_some_and(|e| e.get("KHR_draco_mesh_compression").is_some()) {
                return Err(Fehler::NichtUnterstuetzt(
                    "Diese GLB-Datei ist mit Draco komprimiert, das kann Spoolpop nicht lesen. Bitte ohne Komprimierung oder als OBJ exportieren.".into(),
                ));
            }
            let modus = zahl(prim, "mode", 4);
            if !(4..=6).contains(&modus) {
                continue; // Punkte und Linien
            }
            let attr = prim.get("attributes");
            let Some(pos_nr) = attr.and_then(|a| a.get("POSITION")).and_then(Value::as_u64) else { continue };
            let (pos, komp) = z.zahlen(pos_nr as usize, false)?;
            if komp != 3 {
                return Err(format_fehler("Punkte ohne drei Koordinaten"));
            }
            z.zaehler.punkte(pos.len() / 3)?;
            let punkte: Vec<Option<u32>> = pos.chunks_exact(3).map(|p| s.punkt(achsen(anwenden(&welt, [p[0], p[1], p[2]]), 1000.0))).collect();
            let stoff = prim.get("material").and_then(Value::as_u64).and_then(|m| stoffe.get(m as usize)).cloned();
            let uv = match &stoff {
                Some(Stoff { bild: Some(_), texcoord, .. }) => attr
                    .and_then(|a| a.get(format!("TEXCOORD_{texcoord}")))
                    .and_then(Value::as_u64)
                    .map(|nr| z.zahlen(nr as usize, false))
                    .transpose()?
                    .filter(|(d, komp)| *komp == 2 && d.len() / 2 >= punkte.len())
                    .map(|(d, _)| d),
                _ => None,
            };
            let ecken_farbe = attr
                .and_then(|a| a.get("COLOR_0"))
                .and_then(Value::as_u64)
                .map(|nr| z.zahlen(nr as usize, true))
                .transpose()?
                .filter(|(d, komp)| (3..=4).contains(komp) && d.len() / komp >= punkte.len());
            let indizes: Vec<u32> = match prim.get("indices").and_then(Value::as_u64) {
                Some(i) => z.zahlen(i as usize, false)?.0.into_iter().map(|x| x as u32).collect(),
                None => (0..punkte.len() as u32).collect(),
            };
            let dreiecke: Vec<[u32; 3]> = match modus {
                5 => (2..indizes.len())
                    .map(|i| if i % 2 == 0 { [indizes[i - 2], indizes[i - 1], indizes[i]] } else { [indizes[i - 1], indizes[i - 2], indizes[i]] })
                    .collect(),
                6 => (2..indizes.len()).map(|i| [indizes[0], indizes[i - 1], indizes[i]]).collect(),
                _ => indizes.chunks_exact(3).map(|d| [d[0], d[1], d[2]]).collect(),
            };
            z.zaehler.dreiecke(dreiecke.len())?;
            for mut d in dreiecke {
                if d.iter().any(|&i| i as usize >= punkte.len()) {
                    return Err(format_fehler("Dreieck zeigt auf einen Punkt, den es nicht gibt"));
                }
                if umdrehen {
                    d.swap(1, 2);
                }
                let farbe = farbe_bestimmen(&stoff, &bilder, uv.as_deref(), ecken_farbe.as_ref(), d);
                s.dreieck(d.map(|i| punkte[i as usize]), farbe);
            }
        }
        sammler.push(s);
    }
    modell_bauen(name, sammler, hinweise)
}

/// Scanfarbe eines glTF-Dreiecks (Ecken `d` als Nummern im Primitiv)
fn farbe_bestimmen(
    stoff: &Option<Stoff>,
    bilder: &[Bild],
    uv: Option<&[f64]>,
    ecken: Option<&(Vec<f64>, usize)>,
    d: [u32; 3],
) -> Option<[u8; 3]> {
    let faktor = stoff.as_ref().map(|s| s.faktor).unwrap_or([1.0; 3]);
    if let (Some(Stoff { bild: Some(b), .. }), Some(uv)) = (stoff, uv) {
        let t = d.map(|i| [uv[i as usize * 2] as f32, uv[i as usize * 2 + 1] as f32]);
        if t.iter().all(|p| p[0].is_finite() && p[1].is_finite()) {
            let f = bilder[*b].mittel(t);
            return Some(als_byte(std::array::from_fn(|k| srgb(linear(f[k]) * faktor[k]))));
        }
    }
    if let Some((werte, komp)) = ecken {
        let mut summe = [0.0f32; 3];
        for i in d {
            for k in 0..3 {
                summe[k] += werte[i as usize * komp + k] as f32 / 3.0;
            }
        }
        return Some(als_byte(std::array::from_fn(|k| srgb(summe[k] * faktor[k]))));
    }
    stoff.as_ref().map(|_| als_byte(faktor.map(srgb)))
}

// ---------------------------------------------------------------------------------------
// OBJ

#[derive(Clone, Default)]
struct ObjStoff {
    farbe: Option<[f32; 3]>,
    bild: Option<usize>,
}

/// Dateiname hinter map_Kd (Optionen wie „-s 1 1 1“ überspringen)
fn textur_name(rest: &str) -> Option<String> {
    let teile: Vec<&str> = rest.split_whitespace().collect();
    let mut i = 0;
    while i < teile.len() && teile[i].starts_with('-') {
        i += 1;
        while i < teile.len() - 1 && (teile[i].parse::<f32>().is_ok() || teile[i] == "on" || teile[i] == "off") {
            i += 1;
        }
    }
    let name = teile.get(i..)?.join(" ");
    (!name.is_empty()).then_some(name)
}

fn mtl_lesen(text: &str, holen: Holen, bilder: &mut Vec<Bild>, frei: &Bildvorrat, hinweise: &mut Vec<String>) -> HashMap<String, ObjStoff> {
    let mut stoffe: HashMap<String, ObjStoff> = HashMap::new();
    let mut aktuell: Option<String> = None;
    let mut geladen: HashMap<String, Option<usize>> = HashMap::new();
    for zeile in text.lines() {
        let zeile = zeile.trim();
        let (wort, rest) = zeile.split_once(char::is_whitespace).unwrap_or((zeile, ""));
        let rest = rest.trim();
        match wort {
            "newmtl" => {
                aktuell = Some(rest.to_string());
                stoffe.entry(rest.to_string()).or_default();
            }
            "Kd" => {
                let w: Vec<f32> = rest.split_whitespace().filter_map(|x| x.parse().ok()).take(3).collect();
                if let (Some(n), 3..) = (aktuell.as_ref(), w.len()) {
                    stoffe.entry(n.clone()).or_default().farbe = Some([w[0], w[1], w[2]].map(|x| x * 255.0));
                }
            }
            "map_Kd" => {
                let (Some(n), Some(datei)) = (aktuell.as_ref(), textur_name(rest)) else { continue };
                let bild = *geladen.entry(datei.clone()).or_insert_with(|| {
                    match adresse_holen(&datei, holen) {
                        None => {
                            hinweise.push(fehlt_hinweis(
                                &datei,
                                format!("Die Textur „{}“ fehlt. Sie muss neben der OBJ-Datei liegen (oder mit ihr in einer ZIP-Datei).", kurz(&datei)),
                            ));
                            None
                        }
                        Some(d) => match Bild::laden(&d, frei) {
                            Some(b) => {
                                bilder.push(b);
                                Some(bilder.len() - 1)
                            }
                            None => {
                                hinweise.push(format!("Die Textur „{}“ ließ sich nicht lesen (nur PNG und JPEG gehen).", kurz(&datei)));
                                None
                            }
                        },
                    }
                });
                stoffe.entry(n.clone()).or_default().bild = bild;
            }
            _ => {}
        }
    }
    stoffe
}

/// Liest eine OBJ-Datei; `holen` liefert MTL und Texturen
pub fn obj_lesen(daten: &[u8], name: &str, holen: Holen) -> Result<Modell, Fehler> {
    let text = String::from_utf8_lossy(daten);
    let mut hinweise = Vec::new();
    let mut bilder: Vec<Bild> = Vec::new();
    let frei = Bildvorrat::neu();
    let zaehler = Zaehler::default();
    let mut stoffe: HashMap<String, ObjStoff> = HashMap::new();
    let mut mtl_gelesen: HashSet<String> = HashSet::new();
    let mut punkte: Vec<[f64; 3]> = Vec::new();
    let mut ecken_farben: Vec<Option<[f32; 3]>> = Vec::new();
    let mut uvs: Vec<[f32; 2]> = Vec::new();
    // Flächen erst sammeln, die Größe (m oder mm) steht erst am Ende fest
    let mut flaechen: Vec<([usize; 3], [Option<usize>; 3], Option<usize>)> = Vec::new();
    // Namen der Materialien aus „usemtl“; die Flächen merken sich nur die Nummer
    let mut stoffnamen: Vec<String> = Vec::new();
    let mut stoffnummern: HashMap<String, usize> = HashMap::new();
    let mut stoff: Option<usize> = None;
    let index = |t: &str, anzahl: usize| -> Option<usize> {
        let i: i64 = t.parse().ok()?;
        let i = if i < 0 { (anzahl as i64).checked_add(i)? } else { i - 1 };
        (0..anzahl as i64).contains(&i).then_some(i as usize)
    };
    for (nr, zeile) in text.lines().enumerate() {
        let zeile = zeile.trim();
        let (wort, rest) = zeile.split_once(char::is_whitespace).unwrap_or((zeile, ""));
        let rest = rest.trim();
        match wort {
            "v" => {
                zaehler.punkte(1)?;
                let w: Vec<f64> = rest.split_whitespace().filter_map(|x| x.parse().ok()).take(6).collect();
                if w.len() < 3 {
                    return Err(format_fehler(format!("Zeile {}: Punkt ohne drei Zahlen", nr + 1)));
                }
                punkte.push([w[0], w[1], w[2]]);
                ecken_farben.push((w.len() >= 6).then(|| {
                    let skala = if w[3..6].iter().any(|&x| x > 1.0) { 1.0 } else { 255.0 };
                    [w[3], w[4], w[5]].map(|x| (x * skala) as f32)
                }));
            }
            "vt" => {
                let w: Vec<f32> = rest.split_whitespace().filter_map(|x| x.parse().ok()).take(2).collect();
                if uvs.len() as u64 >= grenzen::PUNKTE_MAX {
                    return Err(grenzen::zu_gross("sie hat zu viele Texturpunkte"));
                }
                // OBJ zählt v von unten, Bilder von oben
                uvs.push([w.first().copied().unwrap_or(0.0), 1.0 - w.get(1).copied().unwrap_or(0.0)]);
            }
            "f" => {
                zaehler.dreiecke(rest.split_whitespace().count().saturating_sub(2))?;
                let ecken: Vec<(usize, Option<usize>)> = rest
                    .split_whitespace()
                    .map(|e| {
                        let mut t = e.split('/');
                        let p = index(t.next().unwrap_or(""), punkte.len());
                        let uv = t.next().and_then(|x| index(x, uvs.len()));
                        p.map(|p| (p, uv))
                    })
                    .collect::<Option<_>>()
                    .ok_or_else(|| format_fehler(format!("Zeile {}: Fläche zeigt auf einen Punkt, den es nicht gibt", nr + 1)))?;
                for i in 2..ecken.len() {
                    let e = [ecken[0], ecken[i - 1], ecken[i]];
                    flaechen.push((e.map(|x| x.0), e.map(|x| x.1), stoff));
                }
            }
            "usemtl" => {
                let nr = stoffnummern.get(rest).copied().unwrap_or_else(|| {
                    stoffnamen.push(rest.to_string());
                    stoffnummern.insert(rest.to_string(), stoffnamen.len() - 1);
                    stoffnamen.len() - 1
                });
                stoff = Some(nr);
            }
            "mtllib" if mtl_gelesen.insert(rest.to_string()) => {
                let daten = adresse_holen(rest, holen)
                    .or_else(|| rest.split_whitespace().find_map(|n| adresse_holen(n, holen)));
                match daten {
                    Some(d) => stoffe.extend(mtl_lesen(&String::from_utf8_lossy(&d), holen, &mut bilder, &frei, &mut hinweise)),
                    None => hinweise.push(fehlt_hinweis(
                        rest,
                        format!(
                            "Die Materialdatei „{}“ fehlt. Sie und die Textur müssen neben der OBJ-Datei liegen (oder mit ihr in einer ZIP-Datei).",
                            kurz(rest)
                        ),
                    )),
                }
            }
            _ => {}
        }
    }
    // Größe: Scans kommen in Metern; was größer als 5 Einheiten ist, steht schon in mm
    let groesste = (0..3)
        .map(|k| {
            let (lo, hi) = punkte.iter().fold((f64::MAX, f64::MIN), |(lo, hi), p| (lo.min(p[k]), hi.max(p[k])));
            hi - lo
        })
        .fold(0.0, f64::max);
    let faktor = if groesste < 5.0 { 1000.0 } else { 1.0 };
    let objektname = dateistamm(name);
    let mut s = Sammler::neu(&objektname);
    let neu: Vec<Option<u32>> = punkte.iter().map(|&p| s.punkt(achsen(p, faktor))).collect();
    for (p, uv, st) in flaechen {
        let st = st.and_then(|n| stoffe.get(&stoffnamen[n]));
        let farbe = match (st.and_then(|s| s.bild), uv) {
            (Some(b), [Some(a), Some(c), Some(d)]) => Some(als_byte(bilder[b].mittel([uvs[a], uvs[c], uvs[d]]))),
            _ => match p.map(|i| ecken_farben[i]) {
                [Some(a), Some(b), Some(c)] => Some(als_byte(std::array::from_fn(|k| (a[k] + b[k] + c[k]) / 3.0))),
                _ => st.and_then(|s| s.farbe).map(als_byte),
            },
        };
        s.dreieck(p.map(|i| neu[i]), farbe);
    }
    modell_bauen(name, vec![s], hinweise)
}

// ---------------------------------------------------------------------------------------
// ZIP (Scanner geben OBJ, MTL und Textur oft zusammen in einer ZIP-Datei aus)

pub fn zip_lesen(daten: &[u8], name: &str) -> Result<Modell, Fehler> {
    let mut archiv = zip::ZipArchive::new(std::io::Cursor::new(daten)).map_err(|e| format_fehler(format!("ZIP-Datei unlesbar: {e}")))?;
    // Erst nur das Verzeichnis lesen und danach entpacken, was das Modell wirklich braucht
    let mut dateien: HashMap<String, usize> = HashMap::new();
    let mut modell: Option<(String, String, usize)> = None;
    for i in 0..archiv.len() {
        let eintrag = archiv.by_index(i).map_err(|e| format_fehler(format!("ZIP-Datei unlesbar: {e}")))?;
        let pfad = String::from_utf8_lossy(eintrag.name_raw()).replace('\\', "/");
        if eintrag.is_dir() || pfad.starts_with("__MACOSX") {
            continue;
        }
        let kurz = pfad.rsplit('/').next().unwrap_or(&pfad).to_string();
        if kurz.starts_with("._") {
            continue;
        }
        let endung = kurz.rsplit_once('.').map(|x| x.1.to_ascii_lowercase()).unwrap_or_default();
        if modell.is_none() && matches!(endung.as_str(), "obj" | "glb" | "gltf") {
            modell = Some((kurz.clone(), endung, i));
        }
        dateien.insert(kurz.to_lowercase(), i);
    }
    let Some((datei, endung, nr)) = modell else {
        return Err(Fehler::NichtUnterstuetzt("In der ZIP-Datei steckt kein Modell (OBJ, GLB oder glTF).".into()));
    };
    let vorrat = Vorrat::neu();
    let archiv = RefCell::new(archiv);
    let entpacken = |nr: usize, max: u64| {
        let mut archiv = archiv.borrow_mut();
        let eintrag = archiv.by_index(nr).map_err(|e| format_fehler(format!("ZIP-Datei unlesbar: {e}")))?;
        let angegeben = eintrag.size();
        begrenzt_lesen(eintrag, angegeben, max)
    };
    let holen = |n: &str| -> Option<Vec<u8>> {
        let kurz = n.replace('\\', "/").rsplit('/').next()?.to_lowercase();
        let nr = *dateien.get(&kurz)?;
        vorrat.holen(|max| entpacken(nr, max))
    };
    let inhalt = entpacken(nr, vorrat.rest())?;
    vorrat.verbrauchen(inhalt.len());
    let anzeige = format!("{name} ({datei})");
    let modell = match endung.as_str() {
        "obj" => obj_lesen(&inhalt, &anzeige, &holen),
        "glb" => glb_lesen(&inhalt, &anzeige, &holen),
        _ => gltf_lesen(&inhalt, None, &anzeige, &holen),
    };
    vorrat.pruefen()?;
    modell
}

/// Zwei Dreiecke mit Scanfarben (für Tests anderer Module)
#[cfg(test)]
pub(crate) fn tests_modell() -> Modell {
    let mut s = Sammler::neu("t");
    let p: Vec<Option<u32>> = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [1., 1., 0.]].map(|p| s.punkt(p)).to_vec();
    s.dreieck([p[0], p[1], p[2]], Some([10, 20, 30]));
    s.dreieck([p[1], p[3], p[2]], Some([40, 50, 60]));
    modell_bauen("t.glb", vec![s], Vec::new()).expect("Testmodell")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// PNG mit 4×4 Pixeln in vier Feldern: oben rot, grün; unten blau, weiß
    pub(crate) fn karo_png() -> Vec<u8> {
        let feld = |x: u32, y: u32| match (x < 2, y < 2) {
            (true, true) => [255, 0, 0],
            (false, true) => [0, 255, 0],
            (true, false) => [0, 0, 255],
            _ => [255, 255, 255],
        };
        let bild = image::RgbImage::from_fn(4, 4, |x, y| image::Rgb(feld(x, y)));
        let mut aus = Vec::new();
        bild.write_to(&mut std::io::Cursor::new(&mut aus), image::ImageFormat::Png).unwrap();
        aus
    }

    /// Würfel (Kante 0,02 m) als OBJ, jede Seite mit zwei Dreiecken; die Seiten +x und −x
    /// nehmen das rote bzw. blaue Feld der Textur, alle anderen das grüne.
    fn wuerfel_obj() -> String {
        let mut s = String::from("mtllib wuerfel.mtl\nusemtl karo\n");
        for i in 0..8 {
            let p = [(i & 1) as f32, ((i >> 1) & 1) as f32, ((i >> 2) & 1) as f32].map(|x| x * 0.02);
            s += &format!("v {} {} {}\n", p[0], p[1], p[2]);
        }
        // Mitte der Felder (v von unten)
        s += "vt 0.25 0.75\nvt 0.75 0.75\nvt 0.25 0.25\n";
        // Seiten als Vierecke, nach außen gerichtet (Ecken 1-basiert)
        let seiten = [([2, 4, 8, 6], 1), ([1, 5, 7, 3], 3), ([1, 2, 6, 5], 2), ([3, 7, 8, 4], 2), ([1, 3, 4, 2], 2), ([5, 6, 8, 7], 2)];
        for (e, t) in seiten {
            s += &format!("f {}/{t} {}/{t} {}/{t} {}/{t}\n", e[0], e[1], e[2], e[3]);
        }
        s
    }

    #[test]
    fn obj_mit_textur() {
        let png = karo_png();
        let holen = |n: &str| match n {
            "wuerfel.mtl" => Some(b"newmtl karo\nKd 1 1 1\nmap_Kd -s 1 1 1 karo.png\n".to_vec()),
            "karo.png" => Some(png.clone()),
            _ => None,
        };
        let m = obj_lesen(wuerfel_obj().as_bytes(), "wuerfel.obj", &holen).unwrap();
        assert_eq!(m.quelle, Quelle::Scan);
        let t = &m.teile[0];
        assert_eq!(t.dreiecke.len(), 12);
        assert_eq!(t.positionen.len(), 8, "Punkte zusammengelegt");
        assert_eq!(t.scanfarben.len(), 12);
        // Meter → mm, auf die Platte gestellt
        let (min, max) = m.grenzen();
        assert!((max[2] - min[2] - 20.0).abs() < 1e-3 && min[2].abs() < 1e-4);
        let rot = t.scanfarben.iter().filter(|f| f[0] > 200 && f[1] < 60).count();
        let blau = t.scanfarben.iter().filter(|f| f[2] > 200 && f[0] < 60).count();
        let gruen = t.scanfarben.iter().filter(|f| f[1] > 200 && f[0] < 60).count();
        assert_eq!((rot, blau, gruen), (2, 2, 8), "{:?}", t.scanfarben);
        assert!(m.hinweise.is_empty(), "{:?}", m.hinweise);
    }

    #[test]
    fn obj_ohne_textur_sagt_bescheid() {
        let m = obj_lesen(wuerfel_obj().as_bytes(), "wuerfel.obj", &|_| None).unwrap();
        assert!(m.teile[0].scanfarben.is_empty());
        assert!(m.hinweise.iter().any(|h| h.contains("wuerfel.mtl")), "{:?}", m.hinweise);
    }

    /// Ein Dreieck als GLB mit eingebetteter Textur (rot oben links)
    pub(crate) fn dreieck_glb(drehen: bool) -> Vec<u8> {
        let png = karo_png();
        let mut bin: Vec<u8> = Vec::new();
        for p in [[0.0f32, 0.0, 0.0], [0.01, 0.0, 0.0], [0.0, 0.01, 0.0]] {
            for x in p {
                bin.extend_from_slice(&x.to_le_bytes());
            }
        }
        for uv in [[0.15f32, 0.15], [0.35, 0.15], [0.15, 0.35]] {
            for x in uv {
                bin.extend_from_slice(&x.to_le_bytes());
            }
        }
        for i in [0u16, 1, 2] {
            bin.extend_from_slice(&i.to_le_bytes());
        }
        bin.extend_from_slice(&[0, 0]);
        let bild_start = bin.len();
        bin.extend_from_slice(&png);
        while bin.len() % 4 != 0 {
            bin.push(0);
        }
        let rotation = if drehen { r#","rotation":[0,0,0.7071068,0.7071068]"# } else { "" };
        let json = format!(
            r#"{{"asset":{{"version":"2.0"}},"scene":0,"scenes":[{{"nodes":[0]}}],
            "nodes":[{{"mesh":0,"name":"Scan"{rotation}}}],
            "meshes":[{{"primitives":[{{"attributes":{{"POSITION":0,"TEXCOORD_0":1}},"indices":2,"material":0}}]}}],
            "materials":[{{"pbrMetallicRoughness":{{"baseColorTexture":{{"index":0}}}}}}],
            "textures":[{{"source":0}}],
            "images":[{{"bufferView":3,"mimeType":"image/png"}}],
            "accessors":[
              {{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3"}},
              {{"bufferView":1,"componentType":5126,"count":3,"type":"VEC2"}},
              {{"bufferView":2,"componentType":5123,"count":3,"type":"SCALAR"}}],
            "bufferViews":[
              {{"buffer":0,"byteOffset":0,"byteLength":36}},
              {{"buffer":0,"byteOffset":36,"byteLength":24}},
              {{"buffer":0,"byteOffset":60,"byteLength":6}},
              {{"buffer":0,"byteOffset":{bild_start},"byteLength":{}}}],
            "buffers":[{{"byteLength":{}}}]}}"#,
            png.len(),
            bin.len()
        );
        let mut json = json.into_bytes();
        while json.len() % 4 != 0 {
            json.push(b' ');
        }
        let mut glb = Vec::new();
        glb.extend_from_slice(b"glTF");
        glb.extend_from_slice(&2u32.to_le_bytes());
        glb.extend_from_slice(&((12 + 8 + json.len() + 8 + bin.len()) as u32).to_le_bytes());
        glb.extend_from_slice(&(json.len() as u32).to_le_bytes());
        glb.extend_from_slice(&0x4E4F_534Au32.to_le_bytes());
        glb.extend_from_slice(&json);
        glb.extend_from_slice(&(bin.len() as u32).to_le_bytes());
        glb.extend_from_slice(&0x004E_4942u32.to_le_bytes());
        glb.extend_from_slice(&bin);
        glb
    }

    #[test]
    fn glb_mit_textur() {
        let m = glb_lesen(&dreieck_glb(false), "scan.glb", &|_| None).unwrap();
        let t = &m.teile[0];
        assert_eq!(t.name, "Scan");
        assert_eq!(t.dreiecke.len(), 1);
        assert_eq!(t.scanfarben, vec![[255, 0, 0]]);
        // y (oben im glTF) wird z: das Dreieck steht senkrecht, 10 mm hoch
        let (min, max) = m.grenzen();
        assert!((max[2] - min[2] - 10.0).abs() < 1e-3, "{min:?} {max:?}");
        assert!((max[1] - min[1]).abs() < 1e-4);
    }

    #[test]
    fn glb_knoten_drehung_zaehlt() {
        // 90° um z (glTF): x wird zu y (glTF) und damit zur Höhe
        let m = glb_lesen(&dreieck_glb(true), "scan.glb", &|_| None).unwrap();
        let (min, max) = m.grenzen();
        assert!((max[2] - min[2] - 10.0).abs() < 1e-3);
        assert!((max[0] - min[0] - 10.0).abs() < 1e-3, "{min:?} {max:?}");
    }

    #[test]
    fn zip_mit_obj_mtl_und_textur() {
        let mut puffer = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut puffer);
            let o = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
            for (n, d) in [
                ("scan/model.obj", wuerfel_obj().replace("wuerfel.mtl", "model.mtl").into_bytes()),
                ("scan/model.mtl", b"newmtl karo\nmap_Kd textures\\karo.png\n".to_vec()),
                ("scan/textures/karo.png", karo_png()),
            ] {
                z.start_file(n, o).unwrap();
                std::io::Write::write_all(&mut z, &d).unwrap();
            }
            z.finish().unwrap();
        }
        let m = zip_lesen(puffer.get_ref(), "Mein Scan.zip").unwrap();
        assert_eq!(m.teile[0].scanfarben.len(), 12);
        assert_eq!(m.teile[0].name, "Mein Scan", "Objekt heißt wie die ZIP-Datei");
        assert!(m.hinweise.is_empty(), "{:?}", m.hinweise);
    }

    #[test]
    fn base64_und_prozent() {
        assert_eq!(base64("SGFsbG8=").unwrap(), b"Hallo");
        assert_eq!(base64("SGFsbG8h").unwrap(), b"Hallo!");
        assert_eq!(prozent_dekodieren("Textur%20A.jpg"), "Textur A.jpg");
        assert_eq!(textur_name("-s 1 1 1 -o 0 0 karo.png").as_deref(), Some("karo.png"));
        assert_eq!(textur_name("-bm 0.5 mein bild.png").as_deref(), Some("mein bild.png"));
    }

    #[test]
    fn objektname_aus_der_datei_wenn_der_knoten_nichtssagend_heisst() {
        assert_eq!(dateistamm("Yoshi.glb"), "Yoshi");
        assert_eq!(dateistamm("C:\\Scans\\Yoshi (1).glb"), "Yoshi (1)");
        assert_eq!(dateistamm("Katze.ZIP (textured_output.obj)"), "Katze");
        assert_eq!(dateistamm("ohne_endung"), "ohne_endung");
        for n in ["mesh", "Mesh.001", "root", "Object_2", "Sketchfab_model", "GLTF_SceneRootNode", " "] {
            assert!(nichtssagend(n), "{n}");
        }
        for n in ["Scan", "Yoshi", "Ohr links", "Katze_2"] {
            assert!(!nichtssagend(n), "{n}");
        }
        // Scaniverse nennt den Knoten „mesh“: das Objekt heißt dann wie die Datei
        let glb = dreieck_glb(false);
        let laenge = u32::from_le_bytes(glb[12..16].try_into().unwrap()) as usize;
        let json = String::from_utf8(glb[20..20 + laenge].to_vec()).unwrap();
        let neu_json = json.replacen("\"name\":\"Scan\"", "\"name\":\"mesh\"", 1);
        assert_ne!(json, neu_json);
        let mut neu = glb[..12].to_vec();
        neu.extend_from_slice(&(laenge as u32).to_le_bytes());
        neu.extend_from_slice(&glb[16..20]);
        neu.extend_from_slice(neu_json.as_bytes());
        neu.extend_from_slice(&glb[20 + laenge..]);
        let m = glb_lesen(&neu, "Yoshi.glb", &|_| None).unwrap();
        assert_eq!(m.teile[0].name, "Yoshi");
    }
}
