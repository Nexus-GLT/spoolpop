//! 3MF lesen: Bambu-Projekte (Production-Erweiterung, `model_settings.config`,
//! `project_settings.config`, Bemalung je Dreieck) und Standard-3MF mit Farben
//! (`basematerials`, `colorgroup`).

use std::collections::HashMap;
use std::io::Cursor;

use roxmltree::{Document, Node, ParsingOptions};

use crate::grenzen::{self, begrenzt_lesen, kurz, Vorrat, Zaehler};
use crate::netztext::{self, Dreiecke, Gerippe};
use crate::{bemalung, format_fehler, grundfilamente, haeufigstes, hex_farbe, Fehler, Filament, Modell, Platte, Quelle, Teil};

/// 3MF-Transformation: 3×3-Drehanteil zeilenweise, dann Verschiebung (Zeilenvektor-Konvention).
type Matrix = [f64; 12];
const EINHEIT: Matrix = [1., 0., 0., 0., 1., 0., 0., 0., 1., 0., 0., 0.];

fn matrix_lesen(text: Option<&str>) -> Result<Matrix, Fehler> {
    let Some(text) = text else { return Ok(EINHEIT) };
    let werte: Vec<f64> = text
        .split_whitespace()
        .map(|w| w.parse::<f64>())
        .collect::<Result<_, _>>()
        .map_err(|_| format_fehler("ungültige Transformation"))?;
    if werte.len() != 12 {
        return Err(format_fehler("Transformation braucht 12 Zahlen"));
    }
    let mut m = EINHEIT;
    m.copy_from_slice(&werte);
    Ok(m)
}

/// Erst `innen`, dann `aussen` anwenden.
fn verketten(innen: &Matrix, aussen: &Matrix) -> Matrix {
    let zeile = |r: usize| -> [f64; 4] {
        if r < 3 {
            [innen[r * 3], innen[r * 3 + 1], innen[r * 3 + 2], 0.0]
        } else {
            [innen[9], innen[10], innen[11], 1.0]
        }
    };
    let a = |k: usize, c: usize| -> f64 { aussen[k * 3 + c] };
    let mut m = [0f64; 12];
    for r in 0..4 {
        let z = zeile(r);
        for c in 0..3 {
            m[r * 3 + c] = z[0] * a(0, c) + z[1] * a(1, c) + z[2] * a(2, c) + z[3] * a(3, c);
        }
    }
    m
}

fn anwenden(m: &Matrix, p: [f64; 3]) -> [f32; 3] {
    [
        (p[0] * m[0] + p[1] * m[3] + p[2] * m[6] + m[9]) as f32,
        (p[0] * m[1] + p[1] * m[4] + p[2] * m[7] + m[10]) as f32,
        (p[0] * m[2] + p[1] * m[5] + p[2] * m[8] + m[11]) as f32,
    ]
}

fn determinante(m: &Matrix) -> f64 {
    m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])
}

/// Teil-Matrix aus model_settings.config (16 Zahlen, zeilenweise 4 × 4)
fn teil_matrix_spiegelt(text: &str) -> bool {
    let w: Vec<f64> = text.split_whitespace().filter_map(|x| x.parse().ok()).collect();
    if w.len() != 16 {
        return false;
    }
    determinante(&[w[0], w[1], w[2], w[4], w[5], w[6], w[8], w[9], w[10], 0., 0., 0.]) < 0.0
}

// ---------------------------------------------------------------- Archiv

struct Archiv<'a> {
    zip: zip::ZipArchive<Cursor<&'a [u8]>>,
    /// klein geschriebener Pfad → Pfad im Archiv
    namen: HashMap<String, String>,
    vorrat: Vorrat,
}

fn pfad_normal(pfad: &str) -> String {
    pfad.trim_start_matches('/').replace('\\', "/").to_lowercase()
}

impl<'a> Archiv<'a> {
    fn oeffnen(daten: &'a [u8]) -> Result<Self, Fehler> {
        let zip = zip::ZipArchive::new(Cursor::new(daten))
            .map_err(|_| format_fehler("keine gültige 3MF-Datei (kein ZIP-Archiv)"))?;
        let namen = zip
            .file_names()
            .filter_map(|n| n.ok())
            .map(|n| (pfad_normal(&n), n.into_owned()))
            .collect();
        Ok(Archiv { zip, namen, vorrat: Vorrat::neu() })
    }

    /// Eine Modelldatei (mit Netzen, darf groß sein)
    fn modelltext(&mut self, pfad: &str) -> Result<Option<String>, Fehler> {
        self.text_bis(pfad, u64::MAX)
    }

    /// Eine Einstellungsdatei
    fn text(&mut self, pfad: &str) -> Result<Option<String>, Fehler> {
        self.text_bis(pfad, grenzen::EINSTELLUNGEN_MAX)
    }

    fn text_bis(&mut self, pfad: &str, max: u64) -> Result<Option<String>, Fehler> {
        let Some(name) = self.namen.get(&pfad_normal(pfad)).cloned() else { return Ok(None) };
        let unlesbar = |e: &dyn std::fmt::Display| format_fehler(format!("{}: {e}", kurz(&name)));
        let datei = self.zip.by_name(&name).map_err(|e| unlesbar(&e))?;
        let angegeben = datei.size();
        let daten = begrenzt_lesen(datei, angegeben, max.min(self.vorrat.rest())).map_err(|e| match e {
            Fehler::Datei(e) => unlesbar(&e),
            e => e,
        })?;
        self.vorrat.verbrauchen(daten.len());
        String::from_utf8(daten).map(Some).map_err(|e| unlesbar(&e))
    }
}

fn xml<'a>(text: &'a str, zaehler: &Zaehler) -> Result<Document<'a>, Fehler> {
    grenzen::xml_pruefen(text, zaehler)?;
    xml_baum(text)
}

/// Nur für Text, der schon durch `grenzen::xml_pruefen` ging
fn xml_baum(text: &str) -> Result<Document<'_>, Fehler> {
    // Eine DTD kann winzige Dateien auf Gigabytes aufblasen, 3MF verbietet sie ohnehin
    let optionen = ParsingOptions { allow_dtd: false, ..ParsingOptions::default() };
    Document::parse_with_options(text, optionen).map_err(|e| format_fehler(format!("XML: {}", kurz(&e.to_string()))))
}

/// Attribut nach lokalem Namen, egal mit welchem Namensraum-Präfix.
fn attr<'a>(knoten: &Node<'a, '_>, name: &str) -> Option<&'a str> {
    knoten.attributes().find(|a| a.name() == name).map(|a| a.value())
}

fn kinder<'a, 'i>(knoten: Node<'a, 'i>, name: &'static str) -> impl Iterator<Item = Node<'a, 'i>> {
    knoten.children().filter(move |k| k.is_element() && k.tag_name().name() == name)
}

fn zahl<T: std::str::FromStr>(text: Option<&str>) -> Option<T> {
    text?.trim().parse().ok()
}

// ---------------------------------------------------------------- Modelldateien

#[derive(Default)]
struct Netz {
    punkte: Vec<[f64; 3]>,
    dreiecke: Vec<[u32; 3]>,
    /// Farbverweis je Dreieck (Ressource, Index). Leer, wenn keines eine Farbe hat.
    farbe: Vec<Option<(u32, u32)>>,
    /// Bemalung je Dreieck (Bambu `paint_color` oder Prusa `mmu_segmentation`). Leer, wenn keines bemalt ist.
    bemalung: Vec<Option<Box<str>>>,
    /// Länge aller Bemalungstexte zusammen
    bemalung_zeichen: usize,
}

struct Komponente {
    pfad: Option<String>,
    objekt: u32,
    matrix: Matrix,
}

enum Inhalt {
    Netz(Netz),
    Komponenten(Vec<Komponente>),
}

struct Objekt {
    name: Option<String>,
    art: String,
    inhalt: Inhalt,
}

#[derive(Default)]
struct ModellDatei {
    objekte: HashMap<u32, Objekt>,
    /// basematerials und colorgroup: Ressourcen-ID → (Reihenfolge in der Datei, Farben)
    farben: HashMap<u32, (usize, Vec<[u8; 3]>)>,
    bauteile: Vec<(u32, Matrix)>,
    anwendung: String,
    /// Reihenfolge, in der die Datei gelesen wurde (für die Filament-Reihenfolge)
    rang: usize,
}

fn modelldatei_lesen(text: &str, zaehler: &Zaehler) -> Result<ModellDatei, Fehler> {
    grenzen::xml_pruefen(text, zaehler)?;
    if let Some(mut g) = netztext::trennen(text) {
        let gerippe = std::mem::take(&mut g.text);
        // Bei einem Fehler liest der XML-Leser alles, dann stimmt auch die Stelle in der Meldung
        if let Ok(datei) = xml_baum(&gerippe).and_then(|doc| modelldatei_auswerten(&doc, &mut g)) {
            return Ok(datei);
        }
    }
    modelldatei_auswerten(&xml_baum(text)?, &mut Gerippe::default())
}

fn modelldatei_auswerten(doc: &Document, gelesen: &mut Gerippe) -> Result<ModellDatei, Fehler> {
    let wurzel = doc.root_element();
    let mut datei = ModellDatei::default();
    for m in kinder(wurzel, "metadata") {
        if attr(&m, "name") == Some("Application") {
            datei.anwendung = m.text().unwrap_or_default().to_string();
        }
    }
    for res in kinder(wurzel, "resources") {
        for k in res.children().filter(|k| k.is_element()) {
            match k.tag_name().name() {
                "basematerials" => {
                    let id = zahl(attr(&k, "id")).ok_or_else(|| format_fehler("basematerials ohne id"))?;
                    let farben = kinder(k, "base")
                        .map(|b| attr(&b, "displaycolor").and_then(hex_farbe).unwrap_or([200, 200, 200]))
                        .collect();
                    let rang = datei.farben.len();
                    datei.farben.insert(id, (rang, farben));
                }
                "colorgroup" => {
                    let id = zahl(attr(&k, "id")).ok_or_else(|| format_fehler("colorgroup ohne id"))?;
                    let farben = kinder(k, "color")
                        .map(|c| attr(&c, "color").and_then(hex_farbe).unwrap_or([200, 200, 200]))
                        .collect();
                    let rang = datei.farben.len();
                    datei.farben.insert(id, (rang, farben));
                }
                "object" => {
                    let id: u32 = zahl(attr(&k, "id")).ok_or_else(|| format_fehler("Objekt ohne id"))?;
                    let standardfarbe = match (zahl(attr(&k, "pid")), zahl(attr(&k, "pindex"))) {
                        (Some(p), i) => Some((p, i.unwrap_or(0))),
                        _ => None,
                    };
                    let inhalt = if let Some(netz) = kinder(k, "mesh").next() {
                        Inhalt::Netz(netz_lesen(netz, standardfarbe, gelesen)?)
                    } else if let Some(komp) = kinder(k, "components").next() {
                        let mut liste = Vec::new();
                        for c in kinder(komp, "component") {
                            liste.push(Komponente {
                                pfad: attr(&c, "path").map(teilpfad).transpose()?,
                                objekt: zahl(attr(&c, "objectid"))
                                    .ok_or_else(|| format_fehler("Komponente ohne objectid"))?,
                                matrix: matrix_lesen(attr(&c, "transform"))?,
                            });
                        }
                        Inhalt::Komponenten(liste)
                    } else {
                        continue;
                    };
                    datei.objekte.insert(
                        id,
                        Objekt {
                            name: attr(&k, "name").map(kurz),
                            art: attr(&k, "type").unwrap_or("model").to_string(),
                            inhalt,
                        },
                    );
                }
                _ => {}
            }
        }
    }
    for build in kinder(wurzel, "build") {
        for item in kinder(build, "item") {
            let id = zahl(attr(&item, "objectid")).ok_or_else(|| format_fehler("Bauteil ohne objectid"))?;
            datei.bauteile.push((id, matrix_lesen(attr(&item, "transform"))?));
        }
    }
    Ok(datei)
}

/// Verweis auf eine andere Datei im Archiv. Er wird je Kopie gemerkt, darf also nicht endlos sein.
fn teilpfad(pfad: &str) -> Result<String, Fehler> {
    if pfad.len() > 1000 {
        return Err(format_fehler("Verweis auf eine Teil-Datei ist zu lang"));
    }
    Ok(pfad.to_string())
}

fn netz_lesen(netz: Node, standardfarbe: Option<(u32, u32)>, gelesen: &mut Gerippe) -> Result<Netz, Fehler> {
    let mut n = Netz::default();
    if let Some(v) = kinder(netz, "vertices").next() {
        match gelesen.punkte.remove(&v.range().start) {
            Some(punkte) => n.punkte = punkte,
            None => {
                for p in kinder(v, "vertex") {
                    let k = |a| zahl::<f64>(attr(&p, a)).ok_or_else(|| format_fehler("Punkt ohne Koordinate"));
                    n.punkte.push([k("x")?, k("y")?, k("z")?]);
                }
            }
        }
    }
    let anzahl = n.punkte.len() as u32;
    if let Some(t) = kinder(netz, "triangles").next() {
        let d = match gelesen.dreiecke.remove(&t.range().start) {
            Some(d) => d,
            None => {
                let mut alle = Dreiecke::default();
                for d in kinder(t, "triangle") {
                    let ecke = |a| zahl::<u32>(attr(&d, a)).ok_or_else(|| format_fehler(FEHLENDER_PUNKT));
                    let bemalung = attr(&d, "paint_color").or_else(|| attr(&d, "mmu_segmentation"));
                    alle.dazu([ecke("v1")?, ecke("v2")?, ecke("v3")?], (zahl(attr(&d, "pid")), zahl(attr(&d, "p1"))), bemalung);
                }
                alle
            }
        };
        if d.ecken.iter().flatten().any(|i| *i >= anzahl) {
            return Err(format_fehler(FEHLENDER_PUNKT));
        }
        let farbe = |(pid, p1): (Option<u32>, Option<u32>)| match pid {
            Some(pid) => Some((pid, p1.or(standardfarbe.map(|s| s.1)).unwrap_or(0))),
            None => standardfarbe.map(|(pid, i)| (pid, p1.unwrap_or(i))),
        };
        n.farbe = if d.farbe.is_empty() && standardfarbe.is_some() {
            vec![standardfarbe; d.ecken.len()]
        } else {
            d.farbe.into_iter().map(farbe).collect()
        };
        n.dreiecke = d.ecken;
        n.bemalung = d.bemalung;
        n.bemalung_zeichen = d.zeichen;
    }
    Ok(n)
}

const FEHLENDER_PUNKT: &str = "Dreieck verweist auf fehlenden Punkt";

// ---------------------------------------------------------------- Bambu-Zusatzdateien

#[derive(Default)]
struct BambuObjekt {
    name: Option<String>,
    extruder: Option<u8>,
    teile: HashMap<u32, BambuTeil>,
}

#[derive(Default)]
struct BambuTeil {
    name: Option<String>,
    extruder: Option<u8>,
    art: String,
    /// Teil-Matrix spiegelt (Bambu hat das Netz dann schon gespiegelt gespeichert)
    gespiegelt: bool,
}

#[derive(Default)]
struct BambuEinstellungen {
    objekte: HashMap<u32, BambuObjekt>,
    /// (Objekt-ID, Instanz) → Platte (0-basiert)
    platten_zuordnung: HashMap<(u32, u32), u32>,
    platten_namen: Vec<String>,
}

fn metadaten<'a>(knoten: Node<'a, '_>) -> impl Iterator<Item = (&'a str, &'a str)> {
    kinder(knoten, "metadata").filter_map(|m| Some((attr(&m, "key")?, attr(&m, "value")?)))
}

fn extruder(wert: &str) -> Option<u8> {
    wert.trim().parse::<u8>().ok().filter(|e| *e > 0)
}

fn model_settings_lesen(text: &str) -> Result<BambuEinstellungen, Fehler> {
    let doc = xml(text, &Zaehler::default())?;
    let mut e = BambuEinstellungen::default();
    let wurzel = doc.root_element();
    for o in kinder(wurzel, "object") {
        let Some(id) = zahl(attr(&o, "id")) else { continue };
        let mut obj = BambuObjekt::default();
        for (k, v) in metadaten(o) {
            match k {
                "name" => obj.name = Some(kurz(v)),
                "extruder" => obj.extruder = extruder(v),
                _ => {}
            }
        }
        for p in kinder(o, "part") {
            let Some(pid) = zahl(attr(&p, "id")) else { continue };
            let mut teil = BambuTeil { art: attr(&p, "subtype").unwrap_or("normal_part").to_string(), ..Default::default() };
            for (k, v) in metadaten(p) {
                match k {
                    "name" => teil.name = Some(kurz(v)),
                    "extruder" => teil.extruder = extruder(v),
                    "matrix" => teil.gespiegelt = teil_matrix_spiegelt(v),
                    _ => {}
                }
            }
            obj.teile.insert(pid, teil);
        }
        e.objekte.insert(id, obj);
    }
    for (nr, platte) in kinder(wurzel, "plate").enumerate() {
        let mut nummer = nr as u32;
        let mut name = String::new();
        for (k, v) in metadaten(platte) {
            match k {
                "plater_id" => nummer = v.trim().parse::<u32>().map(|n| n.saturating_sub(1)).unwrap_or(nummer),
                "plater_name" => name = kurz(v),
                _ => {}
            }
        }
        for inst in kinder(platte, "model_instance") {
            let mut obj = None;
            let mut instanz = 0;
            for (k, v) in metadaten(inst) {
                match k {
                    "object_id" => obj = v.trim().parse::<u32>().ok(),
                    "instance_id" => instanz = v.trim().parse::<u32>().unwrap_or(0),
                    _ => {}
                }
            }
            if let Some(obj) = obj {
                e.platten_zuordnung.insert((obj, instanz), nummer);
            }
        }
        if nummer as usize >= grenzen::PLATTEN_MAX {
            return Err(grenzen::zu_gross("sie hat mehr als 1.000 Druckplatten"));
        }
        if e.platten_namen.len() <= nummer as usize {
            e.platten_namen.resize(nummer as usize + 1, String::new());
        }
        e.platten_namen[nummer as usize] = name;
    }
    Ok(e)
}

struct Projekt {
    filamente: Vec<Filament>,
    bett: [f32; 2],
}

fn textliste(json: &serde_json::Value, name: &str) -> Vec<String> {
    json.get(name)
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(kurz)).collect())
        .unwrap_or_default()
}

/// Filamentliste aus einer project_settings.config (Farbe, Name, Typ je Platz).
pub(crate) fn filamente_aus_einstellungen(text: &str) -> Option<Vec<Filament>> {
    let json: serde_json::Value = serde_json::from_str(text).ok()?;
    filamente_aus_json(&json)
}

fn filamente_aus_json(json: &serde_json::Value) -> Option<Vec<Filament>> {
    let farben = textliste(json, "filament_colour");
    if farben.is_empty() {
        return None;
    }
    let typen = textliste(json, "filament_type");
    let namen = textliste(json, "filament_settings_id");
    Some(
        farben
        .iter()
        .take(255) // Filamentnummern passen in ein Byte
        .enumerate()
        .map(|(i, f)| Filament {
            farbe: hex_farbe(f).unwrap_or([200, 200, 200]),
            name: namen
                .get(i)
                .map(|n| n.split(" @").next().unwrap_or(n).trim().to_string())
                .unwrap_or_default(),
            typ: typen.get(i).cloned().unwrap_or_default(),
        })
        .collect(),
    )
}

fn project_settings_lesen(text: &str) -> Option<Projekt> {
    let json: serde_json::Value = serde_json::from_str(text).ok()?;
    let filamente = filamente_aus_json(&json)?;
    let mut bett = crate::drucker::aktuell().bett;
    let flaeche = textliste(&json, "printable_area");
    if !flaeche.is_empty() {
        let mut max = [0f32; 2];
        for p in &flaeche {
            let mut xy = p.split('x').filter_map(|w| w.trim().parse::<f32>().ok());
            if let (Some(x), Some(y)) = (xy.next(), xy.next()) {
                max[0] = max[0].max(x);
                max[1] = max[1].max(y);
            }
        }
        if max[0] > 0.0 && max[1] > 0.0 {
            bett = max;
        }
    }
    Some(Projekt { filamente, bett })
}

/// Lage der Platten wie in Bambu Studio: Spalten = aufgerundete Wurzel der Anzahl,
/// Abstand = Plattengröße × 1,2, weitere Reihen nach vorn (negatives y).
pub(crate) fn plattenversatz(anzahl: usize, bett: [f32; 2]) -> Vec<[f32; 2]> {
    let wurzel = (anzahl as f32).sqrt();
    let spalten = if wurzel > wurzel.round() { wurzel.round() as usize + 1 } else { wurzel.round() as usize }.max(1);
    (0..anzahl)
        .map(|i| {
            let (reihe, spalte) = (i / spalten, i % spalten);
            let x = spalte as f32 * bett[0] * 6.0 / 5.0;
            let y = if reihe == 0 { 0.0 } else { -(reihe as f32) * bett[1] * 6.0 / 5.0 };
            [x, y]
        })
        .collect()
}

// ---------------------------------------------------------------- Zusammensetzen

/// Ein Netz mit seiner Lage im Bauraum, bevor die Filamente feststehen.
struct Rohteil {
    datei: String,
    objekt: u32,
    matrix: Matrix,
    /// ID des Teils in `model_settings.config` (= objectid der obersten Komponente)
    teil_id: u32,
}

struct Leser<'a> {
    archiv: Archiv<'a>,
    dateien: HashMap<String, ModellDatei>,
    zaehler: Zaehler,
}

impl<'a> Leser<'a> {
    fn datei(&mut self, pfad: &str) -> Result<&ModellDatei, Fehler> {
        let schluessel = pfad_normal(pfad);
        if !self.dateien.contains_key(&schluessel) {
            let text = self
                .archiv
                .modelltext(pfad)?
                .ok_or_else(|| format_fehler(format!("Teil-Datei {pfad} fehlt")))?;
            let mut datei = modelldatei_lesen(&text, &self.zaehler)?;
            datei.rang = self.dateien.len();
            self.dateien.insert(schluessel.clone(), datei);
        }
        Ok(&self.dateien[&schluessel])
    }

    fn sammeln(
        &mut self,
        pfad: &str,
        objekt: u32,
        matrix: Matrix,
        teil_id: Option<u32>,
        tiefe: u32,
        aus: &mut Vec<Rohteil>,
    ) -> Result<(), Fehler> {
        if tiefe > 16 {
            return Err(format_fehler("Komponenten sind zu tief verschachtelt"));
        }
        self.datei(pfad)?;
        let datei = &self.dateien[&pfad_normal(pfad)];
        let obj = datei
            .objekte
            .get(&objekt)
            .ok_or_else(|| format_fehler(format!("Objekt {objekt} fehlt in {pfad}")))?;
        match &obj.inhalt {
            Inhalt::Netz(n) => {
                self.zaehler.dreiecke(n.dreiecke.len())?;
                self.zaehler.punkte(n.punkte.len())?;
                self.zaehler.bemalung(n.bemalung_zeichen)?;
                aus.push(Rohteil { datei: pfad_normal(pfad), objekt, matrix, teil_id: teil_id.unwrap_or(objekt) });
                Ok(())
            }
            Inhalt::Komponenten(liste) => {
                self.zaehler.komponenten(liste.len())?;
                let schritte: Vec<(String, u32, Matrix)> = liste
                    .iter()
                    .map(|k| (k.pfad.clone().unwrap_or_else(|| pfad.to_string()), k.objekt, verketten(&k.matrix, &matrix)))
                    .collect();
                for (p, o, m) in schritte {
                    self.sammeln(&p, o, m, Some(teil_id.unwrap_or(o)), tiefe + 1, aus)?;
                }
                Ok(())
            }
        }
    }
}

fn hauptdatei_finden(archiv: &mut Archiv) -> Result<String, Fehler> {
    if let Some(rels) = archiv.text("_rels/.rels")? {
        let doc = xml(&rels, &Zaehler::default())?;
        for r in doc.descendants().filter(|n| n.has_tag_name(("http://schemas.openxmlformats.org/package/2006/relationships", "Relationship")) || n.tag_name().name() == "Relationship") {
            if attr(&r, "Type").is_some_and(|t| t.ends_with("/3dmodel")) {
                if let Some(ziel) = attr(&r, "Target") {
                    return teilpfad(ziel);
                }
            }
        }
    }
    Ok("3D/3dmodel.model".into())
}

/// Liest eine 3MF-Datei aus dem Speicher.
pub fn lesen(daten: &[u8], name: &str) -> Result<Modell, Fehler> {
    let mut archiv = Archiv::oeffnen(daten)?;
    let haupt = hauptdatei_finden(&mut archiv)?;
    let bambu = match archiv.text("Metadata/model_settings.config")? {
        Some(t) => Some(model_settings_lesen(&t)?),
        None => None,
    };
    let einstellungen_text = archiv.text("Metadata/project_settings.config")?;
    if let Some(t) = &einstellungen_text {
        grenzen::json_pruefen(t.as_bytes())?;
    }
    let projekt = einstellungen_text.as_deref().and_then(project_settings_lesen);

    let mut leser = Leser { archiv, dateien: HashMap::new(), zaehler: Zaehler::default() };
    let bauteile = leser.datei(&haupt)?.bauteile.clone();
    if bauteile.is_empty() {
        return Err(format_fehler("die Datei enthält keine Bauteile"));
    }
    leser.zaehler.komponenten(bauteile.len())?;

    let mut quelle = if bambu.is_some() { Quelle::BambuProjekt } else { Quelle::Standard3mf };
    let bett = projekt.as_ref().map(|p| p.bett).unwrap_or(crate::drucker::aktuell().bett);

    let mut teile: Vec<Teil> = Vec::new();
    let mut platte_je_teil: Vec<Option<u32>> = Vec::new();
    // Standard-3MF: Farbe je Dreieck, Filamente werden danach vergeben
    let mut farbe_je_teil: Vec<Vec<Option<[u8; 3]>>> = Vec::new();
    // Farbe → Sortierschlüssel (Datei, Ressource, Index), damit die Reihenfolge der Datei gilt
    let mut farb_schluessel: HashMap<[u8; 3], (usize, usize, u32)> = HashMap::new();

    let mut unlesbar = 0usize;
    let mut ausgeblendet = 0usize;
    let mut instanzen: HashMap<u32, u32> = HashMap::new();

    for (objekt_nr, (objekt_id, matrix)) in bauteile.iter().enumerate() {
        let instanz = {
            let z = instanzen.entry(*objekt_id).or_insert(0);
            *z += 1;
            *z - 1
        };
        let mut roh = Vec::new();
        leser.sammeln(&haupt, *objekt_id, *matrix, None, 0, &mut roh)?;
        let b_obj = bambu.as_ref().and_then(|b| b.objekte.get(objekt_id));
        let haupt_obj_name = leser.datei(&haupt)?.objekte.get(objekt_id).and_then(|o| o.name.clone());
        let objekt_name = b_obj
            .and_then(|o| o.name.clone())
            .or(haupt_obj_name)
            .unwrap_or_else(|| format!("Objekt {}", objekt_nr + 1));
        let platte = bambu.as_ref().and_then(|b| b.platten_zuordnung.get(&(*objekt_id, instanz)).copied());

        for r in roh {
            let b_teil = b_obj.and_then(|o| o.teile.get(&r.teil_id));
            if b_teil.is_some_and(|t| t.art != "normal_part") {
                ausgeblendet += 1;
                continue;
            }
            let datei = &leser.dateien[&r.datei];
            let obj = &datei.objekte[&r.objekt];
            if obj.art != "model" && obj.art != "solidsupport" {
                ausgeblendet += 1;
                continue;
            }
            let Inhalt::Netz(netz) = &obj.inhalt else { continue };
            let grund = b_teil.and_then(|t| t.extruder).or(b_obj.and_then(|o| o.extruder)).unwrap_or(1);

            let positionen: Vec<[f32; 3]> = netz.punkte.iter().map(|p| anwenden(&r.matrix, *p)).collect();
            if !positionen.iter().all(|p| grenzen::koordinate_ok(*p)) {
                return Err(format_fehler("ein Punkt hat eine ungültige Lage"));
            }
            let gespiegelt = determinante(&r.matrix) < 0.0;
            let dreiecke: Vec<[u32; 3]> = netz
                .dreiecke
                .iter()
                .map(|d| if gespiegelt { [d[0], d[2], d[1]] } else { *d })
                .collect();

            let mut filament = vec![grund; dreiecke.len()];
            let mut farben = Vec::new();
            if quelle == Quelle::BambuProjekt {
                for (i, b) in netz.bemalung.iter().enumerate() {
                    let Some(text) = b.as_deref() else { continue };
                    match bemalung::auswerten(text) {
                        Some(a) => {
                            if a.zustand > 0 {
                                filament[i] = a.zustand;
                            }
                        }
                        None => unlesbar += 1,
                    }
                }
            } else {
                farben = netz
                    .farbe
                    .iter()
                    .map(|f| {
                        let (pid, idx) = (*f)?;
                        let (rang, liste) = datei.farben.get(&pid)?;
                        let c = *liste.get(idx as usize)?;
                        let s = (datei.rang, *rang, idx);
                        let e = farb_schluessel.entry(c).or_insert(s);
                        *e = (*e).min(s);
                        Some(c)
                    })
                    .collect();
            }

            let teil_name = b_teil
                .and_then(|t| t.name.clone())
                .or_else(|| obj.name.clone())
                .unwrap_or_else(|| objekt_name.clone());
            let bemalung = if quelle == Quelle::BambuProjekt && netz.bemalung.iter().any(Option::is_some) {
                netz.bemalung.clone()
            } else {
                Vec::new()
            };
            // Die Bemalung passt zur Reihenfolge in der Datei; die ist umgedreht, wenn genau
            // eine der beiden Spiegelungen (Teil-Matrix oder Transformation) vorliegt
            let bemalung_gespiegelt = !bemalung.is_empty() && gespiegelt != b_teil.is_some_and(|t| t.gespiegelt);
            teile.push(Teil {
                name: teil_name,
                objekt: objekt_name.clone(),
                objekt_nr: objekt_nr as u32,
                platte: 0,
                positionen,
                dreiecke,
                filament,
                grund,
                bemalung,
                bemalung_gespiegelt,
                scanfarben: Vec::new(),
            });
            platte_je_teil.push(platte);
            farbe_je_teil.push(farben);
        }
    }
    if teile.is_empty() {
        return Err(format_fehler("die Datei enthält keine sichtbaren Teile"));
    }

    let mut hinweise = Vec::new();

    // ---- Filamente
    let filamente = if quelle == Quelle::BambuProjekt {
        let mut f = projekt.map(|p| p.filamente).unwrap_or_else(grundfilamente);
        let hoechstes = teile.iter().flat_map(|t| t.filament.iter()).copied().max().unwrap_or(1) as usize;
        while f.len() < hoechstes {
            // Teil verweist auf ein Filament, das in der Liste fehlt: grau ergänzen
            f.push(Filament { farbe: [200, 200, 200], name: format!("Filament {}", f.len() + 1), typ: String::new() });
        }
        f
    } else if farb_schluessel.is_empty() {
        // Standard-3MF ohne Farben: Grundbelegung, alles Filament 1
        teile.iter_mut().for_each(|t| {
            t.filament.iter_mut().for_each(|f| *f = 1);
            t.grund = 1;
        });
        grundfilamente()
    } else {
        let mut reihe: Vec<([u8; 3], (usize, usize, u32))> = farb_schluessel.into_iter().collect();
        reihe.sort_by_key(|(_, s)| *s);
        if reihe.len() > 254 {
            hinweise.push("Mehr als 254 Farben – die übrigen werden als Filament 1 angezeigt.".into());
        }
        let nummer: HashMap<[u8; 3], u8> =
            reihe.iter().take(254).enumerate().map(|(i, (c, _))| (*c, i as u8 + 1)).collect();
        let mut f: Vec<Filament> = reihe
            .iter()
            .take(254)
            .map(|(c, _)| Filament { farbe: *c, name: crate::farbe_hex(*c), typ: String::new() })
            .collect();
        // Eine leere Liste heißt: kein Dreieck dieses Teils hat eine Farbe
        let ohne = teile.iter().zip(&farbe_je_teil).any(|(t, f)| f.len() < t.filament.len() || f.iter().any(Option::is_none));
        if ohne {
            f.push(Filament { farbe: [200, 200, 200], name: "ohne Farbe".into(), typ: String::new() });
        }
        let ohne_nr = f.len() as u8;
        for (t, farben) in teile.iter_mut().zip(&farbe_je_teil) {
            for (ziel, c) in t.filament.iter_mut().zip(farben.iter().chain(std::iter::repeat(&None))) {
                *ziel = match c {
                    Some(c) => nummer.get(c).copied().unwrap_or(1),
                    None => ohne_nr,
                };
            }
            t.grund = haeufigstes(&t.filament);
        }
        if f.len() > 8 {
            hinweise.push(format!(
                "Die Datei hat {} Farben, der H2C hat 8 Filamentplätze. Zusammenlegen kommt in einem späteren Schritt.",
                f.len()
            ));
        }
        f
    };

    // ---- Platten
    let mut platten: Vec<Platte> = Vec::new();
    if let Some(b) = &bambu {
        let anzahl = b.platten_namen.len().max(1);
        let versatz = plattenversatz(anzahl, bett);
        for i in 0..anzahl {
            let eigener = b.platten_namen.get(i).filter(|n| !n.trim().is_empty());
            platten.push(Platte::neu(eigener.cloned().unwrap_or_else(|| format!("Platte {}", i + 1)), versatz[i]));
        }
        // Teile ohne Zuordnung: nach Lage einer Platte zuordnen, sonst „außerhalb“
        let mut ausserhalb: Vec<usize> = Vec::new();
        for (i, t) in teile.iter_mut().enumerate() {
            if let Some(p) = platte_je_teil[i].filter(|p| (*p as usize) < anzahl) {
                t.platte = p;
                continue;
            }
            let (min, max) = grenzen(&t.positionen);
            let mitte = [(min[0] + max[0]) / 2.0, (min[1] + max[1]) / 2.0];
            match versatz.iter().position(|v| {
                mitte[0] >= v[0] && mitte[0] <= v[0] + bett[0] && mitte[1] >= v[1] && mitte[1] <= v[1] + bett[1]
            }) {
                Some(p) => t.platte = p as u32,
                None => ausserhalb.push(i),
            }
        }
        if !ausserhalb.is_empty() {
            let mut min = [f32::MAX; 2];
            let mut max = [f32::MIN; 2];
            for &i in &ausserhalb {
                let (a, b) = grenzen(&teile[i].positionen);
                for k in 0..2 {
                    min[k] = min[k].min(a[k]);
                    max[k] = max[k].max(b[k]);
                }
                teile[i].platte = anzahl as u32;
            }
            platten.push(Platte {
                name: "Außerhalb der Platten".into(),
                versatz: [(min[0] + max[0] - bett[0]) / 2.0, (min[1] + max[1] - bett[1]) / 2.0],
                ausserhalb: true,
            });
        }
    } else {
        quelle = Quelle::Standard3mf;
        platten.push(Platte::neu("Platte 1", [0.0, 0.0]));
    }

    if unlesbar > 0 {
        hinweise.push(format!("{unlesbar} Dreiecke hatten eine unlesbare Bemalung und zeigen die Grundfarbe."));
    }
    if ausgeblendet > 0 {
        hinweise.push(format!("{ausgeblendet} Hilfsteile (Modifier, Stützsperren …) sind ausgeblendet."));
    }

    let projekt_einstellungen = if quelle == Quelle::BambuProjekt { einstellungen_text } else { None };
    let mut modell = Modell { name: name.to_string(), quelle, filamente, teile, platten, bett, hinweise, projekt_einstellungen };
    if quelle != Quelle::BambuProjekt {
        modell.auf_platte_stellen();
    }
    Ok(modell)
}

fn grenzen(punkte: &[[f32; 3]]) -> ([f32; 3], [f32; 3]) {
    let mut min = [f32::MAX; 3];
    let mut max = [f32::MIN; 3];
    for p in punkte {
        for k in 0..3 {
            min[k] = min[k].min(p[k]);
            max[k] = max[k].max(p[k]);
        }
    }
    (min, max)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matrizen_verketten() {
        // erst um 10 in x verschieben, dann verdoppeln
        let schieben: Matrix = [1., 0., 0., 0., 1., 0., 0., 0., 1., 10., 0., 0.];
        let doppelt: Matrix = [2., 0., 0., 0., 2., 0., 0., 0., 2., 0., 0., 0.];
        let m = verketten(&schieben, &doppelt);
        assert_eq!(anwenden(&m, [1.0, 1.0, 1.0]), [22.0, 2.0, 2.0]);
        let m = verketten(&doppelt, &schieben);
        assert_eq!(anwenden(&m, [1.0, 1.0, 1.0]), [12.0, 2.0, 2.0]);
    }

    #[test]
    fn platten_wie_bambu_studio() {
        let v = plattenversatz(12, [330.0, 320.0]);
        // 12 Platten → 4 Spalten
        assert_eq!(v[1], [396.0, 0.0]);
        assert_eq!(v[4], [0.0, -384.0]);
        assert_eq!(plattenversatz(1, [330.0, 320.0]), vec![[0.0, 0.0]]);
        assert_eq!(plattenversatz(2, [330.0, 320.0])[1], [396.0, 0.0]);
    }
}
