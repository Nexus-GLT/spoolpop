//! Export als Bambu-Studio-Projekt (3MF) für den gewählten Bambu-Drucker.
//!
//! Aufbau wie Bambu Studio 2.09 (in Schritt 0 mit Bambu Studio geprüft):
//! Hauptmodell mit Komponenten, je Objekt eine Datei `3D/Objects/object_N.model`,
//! Teile mit `extruder` in `Metadata/model_settings.config`, Bemalung je Dreieck
//! als `paint_color`, Druckeinstellungen in `Metadata/project_settings.config`.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::io::Write as _;

use crate::drucker::Drucker;
use crate::{bemalung, farbe_hex, hex_farbe, Fehler, Modell};

/// Kennung, an der Bambu Studio erkennt, dass es die Einstellungen der Datei laden darf.
const ANWENDUNG: &str = "BambuStudio-02.09.01.70";
const NS_KERN: &str = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";
const NS_PROD: &str = "http://schemas.microsoft.com/3dmanufacturing/production/2015/06";
const NS_BAMBU: &str = "http://schemas.bambulab.com/package/2021";
const REL_3DMODELL: &str = "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel";

const INHALTSTYPEN: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="config" ContentType="text/xml"/>
</Types>
"#;

/// Welche Druckeinstellungen ins Projekt kommen.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Einstellungen {
    /// Die eingebauten Einstellungen des gewählten Druckers (leeres Bambu-Studio-Projekt)
    Grund,
    /// Die Einstellungen der geöffneten Bambu-Datei (Rückfall: Grundeinstellungen)
    AusDatei,
    /// Eins von beiden, dazu Stützen eingeschaltet
    MitStuetzen { aus_datei: bool },
}

impl Einstellungen {
    /// „grund“ oder „datei“, mit „+stuetzen“ dahinter auch mit Stützen
    pub fn aus_text(t: &str) -> Self {
        match t.strip_suffix("+stuetzen") {
            Some(t) => Einstellungen::MitStuetzen { aus_datei: t == "datei" },
            None if t == "datei" => Einstellungen::AusDatei,
            None => Einstellungen::Grund,
        }
    }

    fn aus_datei(self) -> bool {
        matches!(self, Einstellungen::AusDatei | Einstellungen::MitStuetzen { aus_datei: true })
    }
}

/// Stützen einschalten. Art und Winkel bleiben, wie sie in den Einstellungen stehen. Bambu Studio
/// nimmt beim Öffnen für jede Einstellung den Wert der System-Vorlage („0.20mm Standard @BBL …“),
/// außer sie steht in der Liste `different_settings_to_system` (Eintrag 0 = Druck, dann je
/// Filament einer, zuletzt der Drucker). Fehlt die Liste wie in den Grundeinstellungen, legen wir
/// sie an: sonst sind die Stützen in Bambu Studio wieder aus.
fn stuetzen_an(json: &mut serde_json::Value, plaetze: usize) {
    if !stuetzen_in(json) {
        json["enable_support"] = serde_json::json!("1");
    }
    let liste = json.get("different_settings_to_system").and_then(serde_json::Value::as_array).filter(|l| !l.is_empty());
    let Some(liste) = liste else {
        let mut neu = vec![String::new(); plaetze + 2];
        neu[0] = "enable_support".into();
        json["different_settings_to_system"] = serde_json::json!(neu);
        return;
    };
    let alt = liste[0].as_str().unwrap_or("").to_string();
    if !alt.split(';').any(|s| s == "enable_support") {
        json["different_settings_to_system"][0] = serde_json::json!(if alt.is_empty() { "enable_support".to_string() } else { format!("{alt};enable_support") });
    }
}

/// Mehr Filament-Plätze: die Abweichungs-Liste hat je Filament einen Eintrag vor dem des Druckers
fn abweichungen_erweitern(json: &mut serde_json::Value, n: usize, ziel: usize) {
    let Some(liste) = json.get_mut("different_settings_to_system").and_then(serde_json::Value::as_array_mut) else { return };
    if liste.len() != n + 2 || ziel <= n {
        return;
    }
    let drucker = liste.pop().unwrap_or_else(|| serde_json::json!(""));
    liste.extend(std::iter::repeat_n(serde_json::json!(""), ziel - n));
    liste.push(drucker);
}

fn stuetzen_in(json: &serde_json::Value) -> bool {
    let v = &json["enable_support"];
    v.as_str() == Some("1") || v.as_i64() == Some(1) || v.as_bool() == Some(true)
}

/// Sind in diesen Druckeinstellungen (project_settings) Stützen eingeschaltet?
pub fn stuetzen_eingeschaltet(einstellungen: &str) -> bool {
    serde_json::from_str(einstellungen).is_ok_and(|j| stuetzen_in(&j))
}

pub struct Ergebnis {
    pub daten: Vec<u8>,
    pub hinweise: Vec<String>,
}

fn zahl(x: f32) -> String {
    let mut s = format!("{x:.6}");
    if s.contains('.') {
        while s.ends_with('0') {
            s.pop();
        }
        if s.ends_with('.') {
            s.pop();
        }
    }
    if s == "-0" || s.is_empty() {
        s = "0".into();
    }
    s
}

fn xml_text(t: &str) -> String {
    let mut s = String::with_capacity(t.len());
    for c in t.chars() {
        match c {
            '&' => s.push_str("&amp;"),
            '<' => s.push_str("&lt;"),
            '>' => s.push_str("&gt;"),
            '"' => s.push_str("&quot;"),
            '\'' => s.push_str("&apos;"),
            c if (c as u32) < 0x20 && c != '\t' && c != '\n' => {}
            c => s.push(c),
        }
    }
    s
}

/// UUIDs nach Bambu-Art: laufende Nummer vorn, fester Rest je Art.
fn uuid(nr: u32, art: &str) -> String {
    format!("{nr:08x}-{art}")
}
const UUID_OBJEKT: &str = "61cb-4c03-9d28-80fed5dfa1dc";
const UUID_TEIL: &str = "81cb-4c03-9d28-80fed5dfa1dc";
const UUID_KOMPONENTE: &str = "b206-40ff-9872-83e8017abed1";
const UUID_BAUTEIL: &str = "b1ec-4553-aec9-835e5b724bb4";

/// Höchstzahl Filamentplätze, auf die die Werkstatt Einstellungen selbst ergänzt (2 × AMS mit 4 Plätzen)
const MAX_PLAETZE: usize = 16;
/// Einstellungen, die je Filamentplatz einen Block Werte haben (siehe Datei)
const FILAMENT_SCHLUESSEL: &str = include_str!("../vorlagen/filament-schluessel.txt");

/// Namen der Einstellungen mit einem Block Werte je Filamentplatz.
pub fn filament_schluessel() -> impl Iterator<Item = &'static str> {
    FILAMENT_SCHLUESSEL.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#'))
}

/// Ergänzt die Druckeinstellungen auf `ziel` Filamentplätze. Neue Plätze übernehmen die
/// Einstellungen des letzten vorhandenen Platzes, die Spülmengen zu ihnen den höchsten
/// vorhandenen Wert (lieber zu viel als zu wenig spülen; Bambu Studio rechnet sie neu).
fn plaetze_erweitern(json: &mut serde_json::Value, ziel: usize) {
    use serde_json::{json, Value};
    let n = json.get("filament_colour").and_then(Value::as_array).map_or(0, Vec::len);
    if n == 0 || ziel <= n {
        return;
    }
    abweichungen_erweitern(json, n, ziel);
    let Some(obj) = json.as_object_mut() else { return };
    for name in filament_schluessel() {
        let Some(Value::Array(liste)) = obj.get_mut(name) else { continue };
        if liste.is_empty() || liste.len() % n != 0 {
            continue;
        }
        let block = liste.len() / n;
        let letzter: Vec<Value> = liste[liste.len() - block..].to_vec();
        for platz in n..ziel {
            if name == "filament_self_index" {
                liste.extend(std::iter::repeat_n(json!((platz + 1).to_string()), block));
            } else {
                liste.extend(letzter.iter().cloned());
            }
        }
    }
    // „name:4,4,4“ = Zahl der Werte je Filament für die filament_dev-Einstellungen
    if let Some(Value::Array(liste)) = obj.get_mut("filament_dev_value_count") {
        for eintrag in liste.iter_mut() {
            let Some((name, werte)) = eintrag.as_str().and_then(|t| t.split_once(':')) else { continue };
            let mut w: Vec<&str> = werte.split(',').collect();
            if w.len() != n {
                continue;
            }
            let letzter = w[n - 1];
            w.resize(ziel, letzter);
            *eintrag = json!(format!("{name}:{}", w.join(",")));
        }
    }
    // Spülmengen: je Düse eine n × n-Matrix (Zeile = von, Spalte = nach)
    if let Some(Value::Array(matrix)) = obj.get_mut("flush_volumes_matrix") {
        if !matrix.is_empty() && matrix.len() % (n * n) == 0 {
            let alt: Vec<String> = matrix.iter().map(|v| v.as_str().unwrap_or("0").to_string()).collect();
            let mut neu = Vec::with_capacity(alt.len() / (n * n) * ziel * ziel);
            for duese in alt.chunks(n * n) {
                let hoechster = duese.iter().filter_map(|v| v.parse::<f32>().ok()).fold(0.0f32, f32::max);
                for i in 0..ziel {
                    for j in 0..ziel {
                        let wert = if i == j {
                            "0".to_string()
                        } else if i < n && j < n {
                            duese[i * n + j].clone()
                        } else {
                            zahl(hoechster)
                        };
                        neu.push(json!(wert));
                    }
                }
            }
            *matrix = neu;
        }
    }
}

/// Einstellungen, die beim Umbelegen eines Platzes (Palette) nicht mitkopiert werden: die Farbe kommt
/// aus der Werkstatt, die Platznummer bleibt.
/// Die Düsen- und Volumenzuordnung je Platz bleibt auch (Bambu Studio legt sie beim Slicen fest).
const NICHT_KOPIEREN: [&str; 6] = [
    "filament_self_index",
    "filament_colour",
    "filament_multi_colour",
    "default_filament_colour",
    "filament_nozzle_map",
    "filament_volume_map",
];

/// „Bambu PLA Basic @BBL H2C“ → „Bambu PLA Basic“
fn basisname(n: &str) -> String {
    n.split(" @").next().unwrap_or(n).trim().to_string()
}

/// Palette: Platz `ziel` (von `n_nach` Plätzen) bekommt alle Filament-Einstellungen von Platz `quelle`
/// aus `vorlage` (`n_von` Plätze). Nur Einstellungen mit gleich großen Blöcken (gleicher Drucker).
fn platz_kopieren(json: &mut serde_json::Value, n_nach: usize, vorlage: &serde_json::Value, n_von: usize, quelle: usize, ziel: usize) -> bool {
    use serde_json::Value;
    let Some(obj) = json.as_object_mut() else { return false };
    let mut kopiert = false;
    for name in filament_schluessel() {
        if NICHT_KOPIEREN.contains(&name) {
            continue;
        }
        let (Some(Value::Array(von)), Some(Value::Array(nach))) = (vorlage.get(name), obj.get_mut(name)) else { continue };
        if von.is_empty() || nach.is_empty() || von.len() % n_von != 0 || nach.len() % n_nach != 0 {
            continue;
        }
        let (block, block_nach) = (von.len() / n_von, nach.len() / n_nach);
        if block != block_nach || (ziel + 1) * block > nach.len() {
            continue;
        }
        nach[ziel * block..(ziel + 1) * block].clone_from_slice(&von[quelle * block..(quelle + 1) * block]);
        kopiert = true;
    }
    kopiert
}

fn filamentnamen(json: &serde_json::Value) -> Vec<String> {
    json.get("filament_settings_id")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().map(|x| basisname(x.as_str().unwrap_or(""))).collect())
        .unwrap_or_default()
}

/// Filament aus der Bambu-Palette (mit Herstellernamen)?
fn aus_der_palette(name: &str) -> bool {
    name.starts_with("Bambu ") || name.starts_with("Generic ")
}

/// Für Drucker ohne eigenes Muster einer Sorte (z. B. PETG HF beim A1): ein Platz mit den Einstellungen
/// für PLA Basic dieses Druckers, verändert um den Unterschied zwischen der Sorte und PLA Basic in der
/// H2C-Grundeinstellung (Christians eigene Datei). Temperaturen, Lüfter, Platte und Art kommen so mit,
/// die druckereigenen Werte (Düsenarten, Geschwindigkeiten des Druckers) bleiben.
/// Ergebnis: Einstellungen mit genau einem Platz.
fn muster_ableiten(vorlage: &serde_json::Value, gesucht: &str) -> Option<serde_json::Value> {
    use serde_json::Value;
    let h2c: Value = serde_json::from_str(crate::GRUNDEINSTELLUNGEN).ok()?;
    let h_namen = filamentnamen(&h2c);
    let v_namen = filamentnamen(vorlage);
    let (hn, vn) = (h_namen.len(), v_namen.len());
    let sorte = h_namen.iter().position(|n| n == gesucht)?;
    let h_pla = h_namen.iter().position(|n| n == "Bambu PLA Basic")?;
    let v_pla = v_namen.iter().position(|n| n == "Bambu PLA Basic")?;
    if hn == 0 || vn == 0 {
        return None;
    }
    let block = |l: &Vec<Value>, n: usize, i: usize| -> Vec<Value> {
        let b = l.len() / n;
        l[i * b..(i + 1) * b].to_vec()
    };
    let als_zahl = |v: &Value| v.as_str().and_then(|t| t.trim().parse::<f64>().ok());
    let mut aus = serde_json::Map::new();
    for name in filament_schluessel() {
        let Some(Value::Array(vl)) = vorlage.get(name) else { continue };
        if vl.is_empty() || vl.len() % vn != 0 {
            continue;
        }
        let mut neu = block(vl, vn, v_pla);
        if name == "filament_settings_id" {
            let pla = neu.first().and_then(Value::as_str).unwrap_or("");
            let zusatz = pla.split_once(" @").map(|(_, z)| format!(" @{z}")).unwrap_or_default();
            aus.insert(name.to_string(), serde_json::json!([format!("{gesucht}{zusatz}")]));
            continue;
        }
        if let Some(Value::Array(hl)) = h2c.get(name) {
            if !hl.is_empty() && hl.len() % hn == 0 {
                let (hs, hp) = (block(hl, hn, sorte), block(hl, hn, h_pla));
                if hs != hp {
                    for (k, wert) in neu.iter_mut().enumerate() {
                        let j = k.min(hs.len() - 1);
                        let (s, p) = (&hs[j], &hp[j]);
                        if s == p {
                            continue;
                        }
                        *wert = match (als_zahl(s), als_zahl(p), als_zahl(wert)) {
                            // druckereigener Wert: um denselben Unterschied verschieben
                            (Some(zs), Some(zp), Some(zw)) if *wert != *p => {
                                let x = (zw + zs - zp).max(0.0);
                                Value::String(zahl(x as f32))
                            }
                            _ => s.clone(),
                        };
                    }
                }
            }
        }
        aus.insert(name.to_string(), Value::Array(neu));
    }
    Some(Value::Object(aus))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Belegung {
    /// Für dieses Filament gibt es beim Drucker gar keine passenden Druckeinstellungen
    OhneMuster,
    /// Bambu-Filament ohne eigene Einstellungen beim Drucker: druckt mit denen von PLA Basic bzw. PETG HF
    Ersatz(&'static str),
    /// Farbe aus einer fremden Datei: druckt mit den Einstellungen von PLA Basic
    AlsPlaBasic,
    /// Muster aus PLA Basic des Druckers und dem Unterschied in der H2C-Grundeinstellung
    Abgeleitet,
}

/// Palette: Plätze, deren Filament (Art) sich geändert hat, bekommen die Einstellungen eines Platzes
/// mit genau diesem Filament, zuerst aus den Einstellungen selbst, sonst aus der Vorlage des Druckers.
/// Gibt es keins, nimmt die Werkstatt PLA Basic (PETG-Arten: PETG HF). Farben ohne Herstellernamen
/// (aus fremden Dateien) drucken wie Bambu PLA Basic.
fn plaetze_umbelegen(json: &mut serde_json::Value, plaetze: usize, vorlage: &serde_json::Value, modell: &Modell) -> Vec<(usize, String, Belegung)> {
    let eigene = json.clone();
    let namen = filamentnamen(&eigene);
    if namen.len() != plaetze {
        return Vec::new();
    }
    let vorlage_namen = filamentnamen(vorlage);
    let abgeleitet = std::cell::Cell::new(false);
    let json_kopie = |json: &mut serde_json::Value, gesucht: &str, i: usize| -> bool {
        abgeleitet.set(false);
        namen[i] == gesucht
            || match namen.iter().position(|n| n == gesucht) {
                Some(j) => platz_kopieren(json, plaetze, &eigene, plaetze, j, i),
                None => match vorlage_namen.iter().position(|n| n == gesucht) {
                    Some(j) => platz_kopieren(json, plaetze, vorlage, vorlage_namen.len(), j, i),
                    None => muster_ableiten(vorlage, gesucht).is_some_and(|m| {
                        let ok = platz_kopieren(json, plaetze, &m, 1, 0, i);
                        abgeleitet.set(ok);
                        ok
                    }),
                },
            }
    };
    let mut meldungen = Vec::new();
    for (i, f) in modell.filamente.iter().enumerate().take(plaetze) {
        if namen[i] == f.name {
            continue;
        }
        if !aus_der_palette(&f.name) {
            let art = if json_kopie(json, "Bambu PLA Basic", i) { Belegung::AlsPlaBasic } else { Belegung::OhneMuster };
            meldungen.push((i + 1, f.name.clone(), art));
            continue;
        }
        if json_kopie(json, &f.name, i) {
            if abgeleitet.get() {
                meldungen.push((i + 1, f.name.clone(), Belegung::Abgeleitet));
            }
            continue;
        }
        // Ersatz nur innerhalb von PLA und PETG (ABS, TPU … bleiben, wie sie sind, mit Hinweis)
        let ersatz: &[&'static str] = if f.typ.starts_with("PETG") {
            &["Bambu PETG HF", "Bambu PLA Basic"]
        } else if f.typ.starts_with("PLA") && f.name.contains("Silk") {
            &["Generic PLA Silk", "Bambu PLA Basic"]
        } else if f.typ.starts_with("PLA") {
            &["Bambu PLA Basic"]
        } else {
            &[]
        };
        match ersatz.iter().copied().find(|e| json_kopie(json, e, i)) {
            Some(e) => meldungen.push((i + 1, f.name.clone(), Belegung::Ersatz(e))),
            None => meldungen.push((i + 1, f.name.clone(), Belegung::OhneMuster)),
        }
    }
    meldungen
}

/// Druckeinstellungen vorbereiten: die des Druckers (oder der Datei, wenn sie für denselben Drucker
/// ist), Plätze für alle Farben, je Farbe die Einstellungen ihres Filaments und die Farbwerte.
fn einstellungen_bauen(modell: &Modell, wahl: Einstellungen, drucker: &Drucker, hinweise: &mut Vec<String>) -> Result<(String, String), Fehler> {
    let benutzt = modell.teile.iter().flat_map(|t| t.filament.iter()).copied().max().unwrap_or(1) as usize;
    let lesen = |text: &str| -> Result<(serde_json::Value, usize), Fehler> {
        let json: serde_json::Value =
            serde_json::from_str(text).map_err(|e| Fehler::Format(format!("Druckeinstellungen nicht lesbar: {e}")))?;
        let plaetze = json.get("filament_colour").and_then(|v| v.as_array()).map_or(0, |a| a.len());
        Ok((json, plaetze))
    };

    // Einstellungen der Datei nur nehmen, wenn sie für denselben Drucker sind
    let mut aus_datei = None;
    if wahl.aus_datei() {
        match &modell.projekt_einstellungen {
            None => hinweise.push(format!("Die Datei hatte keine eigenen Druckeinstellungen, es gelten die für deinen {}.", drucker.name)),
            Some(text) => match lesen(text) {
                Ok((json, plaetze)) => {
                    let von = json.get("printer_model").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    if von == drucker.modell {
                        aus_datei = Some((json, plaetze));
                    } else {
                        let name = if von.is_empty() { "einen anderen Drucker".to_string() } else { von.trim_start_matches("Bambu Lab ").to_string() };
                        hinweise.push(format!(
                            "Die Datei war für {name} eingerichtet, deshalb gelten die Einstellungen für deinen {}.",
                            drucker.name
                        ));
                    }
                }
                Err(_) => hinweise.push(format!(
                    "Die Druckeinstellungen der Datei waren nicht lesbar, es gelten die für deinen {}.",
                    drucker.name
                )),
            },
        }
    }
    let (vorlage, _) = lesen(drucker.einstellungen)?;
    let (mut json, mut plaetze) = match aus_datei {
        Some(x) => x,
        None => lesen(drucker.einstellungen)?,
    };
    if plaetze == 0 {
        return Err(Fehler::Format("Druckeinstellungen ohne Filamentliste".into()));
    }
    if benutzt > plaetze.max(MAX_PLAETZE) {
        return Err(Fehler::NichtUnterstuetzt(format!(
            "Das Modell nutzt Farbe {benutzt}, mehr als {MAX_PLAETZE} Farben gehen nicht. \
             Bitte Farben zusammenlegen (rechts „Überall tauschen“)."
        )));
    }
    // Zu wenige Plätze: ergänzen (die richtigen Einstellungen je Filament kommen danach)
    let ziel = benutzt.max(modell.filamente.len().min(MAX_PLAETZE));
    if ziel > plaetze {
        plaetze_erweitern(&mut json, ziel);
        plaetze = ziel;
    }

    // Palette: andere Filament-Art auf einem Platz → dessen Einstellungen (Temperaturen usw.) mitnehmen
    let genutzt = |p: usize| modell.teile.iter().any(|t| t.filament.contains(&(p as u8)));
    let meldungen: Vec<_> = plaetze_umbelegen(&mut json, plaetze, &vorlage, modell).into_iter().filter(|(p, _, _)| genutzt(*p)).collect();
    let liste = |art: Belegung| -> Vec<String> {
        meldungen
            .iter()
            .filter(|(_, _, a)| *a == art)
            .map(|(p, n, _)| format!("{} (Farbe {p})", n.trim_start_matches("Bambu ")))
            .collect()
    };
    for ersatz in ["Bambu PLA Basic", "Bambu PETG HF", "Generic PLA Silk"] {
        let l = liste(Belegung::Ersatz(ersatz));
        if !l.is_empty() {
            hinweise.push(format!(
                "Für {} hat Spoolpop beim {} noch keine eigenen Druckeinstellungen und nimmt die für {}. In Bambu Studio bei Bedarf das genaue Filament wählen.",
                l.join(", "),
                drucker.name,
                ersatz.trim_start_matches("Bambu ").trim_start_matches("Generic "),
            ));
        }
    }
    let ohne = liste(Belegung::OhneMuster);
    if !ohne.is_empty() {
        hinweise.push(format!(
            "Für {} kennt Spoolpop beim {} noch keine Druckeinstellungen. In Bambu Studio dort das passende Filament wählen.",
            ohne.join(", "),
            drucker.name
        ));
    }
    let abgel = liste(Belegung::Abgeleitet);
    if !abgel.is_empty() {
        hinweise.push(format!(
            "Für {} beim {} hat Spoolpop die Druckeinstellungen aus PLA Basic und den Werten für den H2C abgeleitet (Temperaturen, Lüfter, Platte). In Bambu Studio kurz prüfen.",
            abgel.join(", "),
            drucker.name,
        ));
    }
    let fremd = liste(Belegung::AlsPlaBasic);
    if !fremd.is_empty() {
        hinweise.push(format!(
            "{} {} keine Bambu-Filamente und {} mit den Einstellungen für PLA Basic. In Bambu Studio bei Bedarf ein anderes Filament wählen.",
            fremd.join(", "),
            if fremd.len() == 1 { "ist" } else { "sind" },
            if fremd.len() == 1 { "druckt" } else { "drucken" },
        ));
    }

    let alte: Vec<String> = json["filament_colour"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap_or("").to_string())
        .collect();
    let mut neue = alte.clone();
    for (i, f) in modell.filamente.iter().enumerate().take(plaetze) {
        // Alpha (z. B. bei Translucent) behalten, wenn die Farbe gleich bleibt
        if hex_farbe(&alte[i]) != Some(f.farbe) {
            neue[i] = farbe_hex(f.farbe);
        }
    }
    json["filament_colour"] = serde_json::json!(neue);
    if let Some(multi) = json.get_mut("filament_multi_colour") {
        if multi.as_array().is_some_and(|a| a.len() == plaetze) {
            *multi = serde_json::json!(neue);
        }
    }
    if matches!(wahl, Einstellungen::MitStuetzen { .. }) {
        stuetzen_an(&mut json, plaetze);
    }
    let platte = duesen_aufteilen(&mut json, plaetze, crate::drucker::aufteilung());
    Ok((serde_json::to_string_pretty(&json).map_err(|e| Fehler::Format(e.to_string()))?, platte))
}

/// Drucker mit zwei Düsen: welche Farbe auf welche Düse kommt (`filament_map`, 1 = links,
/// 2 = rechts). Gibt die Zeilen für jede Platte in `model_settings.config` zurück.
fn duesen_aufteilen(json: &mut serde_json::Value, plaetze: usize, a: crate::drucker::Aufteilung) -> String {
    use serde_json::Value;
    let zwei = json.get("physical_extruder_map").and_then(Value::as_array).is_some_and(|x| x.len() == 2);
    if !zwei {
        return "    <metadata key=\"filament_map_mode\" value=\"Auto For Flush\"/>\n".into();
    }
    json["filament_map_mode"] = serde_json::json!(a.modus());
    let mut zeilen = format!("    <metadata key=\"filament_map_mode\" value=\"{}\"/>\n", a.modus());
    if a.duese(1).is_some() {
        let karte: Vec<String> = (1..=plaetze).map(|p| a.duese(p).unwrap_or(1).to_string()).collect();
        json["filament_map"] = serde_json::json!(karte);
        let _ = writeln!(zeilen, "    <metadata key=\"filament_maps\" value=\"{}\"/>", karte.join(" "));
    }
    zeilen
}

/// Schreibt das Modell als Bambu-Projekt.
pub fn bambu_projekt(modell: &Modell, wahl: Einstellungen) -> Result<Ergebnis, Fehler> {
    bambu_projekt_fuer(modell, wahl, crate::drucker::aktuell())
}

/// Eine Netzdatei im Projekt. Die Dreiecke entstehen erst beim Schreiben.
struct Netzdatei {
    name: String,
    /// (Nummer im Projekt, Platz in `Modell::teile`)
    teile: Vec<(u32, usize)>,
    mitte: [f32; 3],
    spiegeln: bool,
}

impl Netzdatei {
    /// Schreibt die Datei und meldet, wie viele fein bemalte Dreiecke vereinfacht wurden.
    fn schreiben(&self, modell: &Modell, aus: &mut impl std::io::Write) -> std::io::Result<usize> {
        let (mitte, spiegeln) = (self.mitte, self.spiegeln);
        let sx = if spiegeln { -1.0 } else { 1.0 };
        let mut vereinfacht = 0usize;
        write!(
            aus,
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<model unit=\"millimeter\" xml:lang=\"en-US\" xmlns=\"{NS_KERN}\" \
             xmlns:BambuStudio=\"{NS_BAMBU}\" xmlns:p=\"{NS_PROD}\" requiredextensions=\"p\">\n \
             <metadata name=\"BambuStudio:3mfVersion\">1</metadata>\n <resources>\n"
        )?;
        for &(tid, i) in &self.teile {
            let t = &modell.teile[i];
            write!(
                aus,
                "  <object id=\"{tid}\" p:UUID=\"{}\" type=\"model\">\n   <mesh>\n    <vertices>\n",
                uuid(tid, UUID_TEIL)
            )?;
            for p in &t.positionen {
                writeln!(
                    aus,
                    "     <vertex x=\"{}\" y=\"{}\" z=\"{}\"/>",
                    zahl(sx * (p[0] - mitte[0])),
                    zahl(p[1] - mitte[1]),
                    zahl(p[2] - mitte[2])
                )?;
            }
            aus.write_all(b"    </vertices>\n    <triangles>\n")?;
            for (d, ecken) in t.dreiecke.iter().enumerate() {
                let (b, c) = if spiegeln { (ecken[2], ecken[1]) } else { (ecken[1], ecken[2]) };
                write!(aus, "     <triangle v1=\"{}\" v2=\"{b}\" v3=\"{c}\"", ecken[0])?;
                // Ursprüngliche Bemalung bleibt erhalten (feine Unterteilungen), sonst einfache Kodierung
                let mut original = t.bemalung.get(d).and_then(|b| b.as_deref());
                if t.bemalung_gespiegelt && !spiegeln {
                    // Unterteilung passt nicht zur Eckenreihenfolge: nur einfarbige Dreiecke übernehmen
                    if original.and_then(bemalung::auswerten).is_some_and(|a| a.geteilt) {
                        original = None;
                        vereinfacht += 1;
                    }
                }
                let f = t.filament[d];
                match original {
                    Some(text) => {
                        write!(aus, " paint_color=\"{}\"", xml_text(text))?;
                    }
                    None if f != t.grund => {
                        write!(aus, " paint_color=\"{}\"", bemalung::kodieren_einfach(f))?;
                    }
                    None => {}
                }
                aus.write_all(b"/>\n")?;
            }
            aus.write_all(b"    </triangles>\n   </mesh>\n  </object>\n")?;
        }
        aus.write_all(b" </resources>\n <build/>\n</model>\n")?;
        Ok(vereinfacht)
    }
}

/// Schreibt das Modell als Bambu-Projekt für einen bestimmten Drucker.
pub fn bambu_projekt_fuer(modell: &Modell, wahl: Einstellungen, drucker: &Drucker) -> Result<Ergebnis, Fehler> {
    let mut hinweise = Vec::new();
    let (einstellungen, duesen_zeilen) = einstellungen_bauen(modell, wahl, drucker, &mut hinweise)?;

    // Teile nach Objekten gruppieren (Reihenfolge wie im Modell)
    let mut objekte: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
    for (i, t) in modell.teile.iter().enumerate() {
        objekte.entry(t.objekt_nr).or_default().push(i);
    }

    let mut netze: Vec<Netzdatei> = Vec::new();
    let mut haupt_objekte = String::new();
    let mut bauteile = String::new();
    let mut rels = String::new();
    let mut objekt_cfg = String::new();
    // Platte → model_instance-Einträge
    let mut platten_inhalt: BTreeMap<u32, String> = BTreeMap::new();
    let mut naechste_id: u32 = 1;
    let mut vereinfacht = 0usize;

    for (nr, (_, teil_idx)) in objekte.iter().enumerate() {
        let nr = nr as u32 + 1;
        let erstes = &modell.teile[teil_idx[0]];

        // Ursprung des Objekts = Mitte seines Begrenzungsquaders (wie Bambu Studio)
        let mut min = [f32::MAX; 3];
        let mut max = [f32::MIN; 3];
        for &i in teil_idx {
            for p in &modell.teile[i].positionen {
                for k in 0..3 {
                    min[k] = min[k].min(p[k]);
                    max[k] = max[k].max(p[k]);
                }
            }
        }
        let mitte = [(min[0] + max[0]) / 2.0, (min[1] + max[1]) / 2.0, (min[2] + max[2]) / 2.0];
        // Gespiegelte Objekte: Spiegelung zurück in die Transformation legen, damit die
        // Dreiecke wieder in der Reihenfolge stehen, zu der ihre Bemalung gehört
        let spiegeln = teil_idx.iter().all(|&i| modell.teile[i].bemalung_gespiegelt);
        let sx = if spiegeln { -1.0 } else { 1.0 };

        let mut komponenten = String::new();
        let mut teile_cfg = String::new();
        let mut flaechen = 0usize;
        let mut teile = Vec::new();
        for &i in teil_idx {
            let t = &modell.teile[i];
            let tid = naechste_id;
            naechste_id += 1;
            teile.push((tid, i));
            flaechen += t.dreiecke.len();

            let pfad = format!("/3D/Objects/object_{nr}.model");
            let _ = writeln!(
                komponenten,
                "    <component p:path=\"{pfad}\" objectid=\"{tid}\" p:UUID=\"{}\" transform=\"1 0 0 0 1 0 0 0 1 0 0 0\"/>",
                uuid(tid, UUID_KOMPONENTE)
            );
            let _ = write!(
                teile_cfg,
                "    <part id=\"{tid}\" subtype=\"normal_part\">\n\
                 \x20     <metadata key=\"name\" value=\"{}\"/>\n\
                 \x20     <metadata key=\"matrix\" value=\"1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1\"/>\n\
                 \x20     <metadata key=\"extruder\" value=\"{}\"/>\n\
                 \x20     <mesh_stat face_count=\"{}\" edges_fixed=\"0\" degenerate_facets=\"0\" facets_removed=\"0\" facets_reversed=\"0\" backwards_edges=\"0\"/>\n\
                 \x20   </part>\n",
                xml_text(&t.name),
                t.grund.max(1),
                t.dreiecke.len()
            );
        }

        let datei = format!("3D/Objects/object_{nr}.model");
        netze.push(Netzdatei { name: datei.clone(), teile, mitte, spiegeln });
        let _ = writeln!(rels, " <Relationship Target=\"/{datei}\" Id=\"rel-{nr}\" Type=\"{REL_3DMODELL}\"/>");

        let oid = naechste_id;
        naechste_id += 1;
        let _ = write!(
            haupt_objekte,
            "  <object id=\"{oid}\" p:UUID=\"{}\" type=\"model\">\n   <components>\n{komponenten}   </components>\n  </object>\n",
            uuid(oid, UUID_OBJEKT)
        );
        let _ = writeln!(
            bauteile,
            "  <item objectid=\"{oid}\" p:UUID=\"{}\" transform=\"{} 0 0 0 1 0 0 0 1 {} {} {}\" printable=\"1\"/>",
            uuid(oid, UUID_BAUTEIL),
            zahl(sx),
            zahl(mitte[0]),
            zahl(mitte[1]),
            zahl(mitte[2])
        );
        let _ = write!(
            objekt_cfg,
            "  <object id=\"{oid}\">\n    <metadata key=\"name\" value=\"{}\"/>\n    <metadata key=\"extruder\" value=\"{}\"/>\n    \
             <metadata face_count=\"{flaechen}\"/>\n{teile_cfg}  </object>\n",
            xml_text(&erstes.objekt),
            erstes.grund.max(1)
        );

        let platte = modell.platten.get(erstes.platte as usize);
        if !platte.is_some_and(|p| p.ausserhalb) {
            let _ = write!(
                platten_inhalt.entry(erstes.platte).or_default(),
                "    <model_instance>\n      <metadata key=\"object_id\" value=\"{oid}\"/>\n      \
                 <metadata key=\"instance_id\" value=\"0\"/>\n      <metadata key=\"identify_id\" value=\"{}\"/>\n    </model_instance>\n",
                1000 + nr
            );
        }
    }

    let vor_hilfsteilen = hinweise.len();
    if modell.hinweise.iter().any(|h| h.contains("Hilfsteile")) {
        hinweise.push("Hilfsteile wie Modifier und Stützsperren sind im gespeicherten Projekt nicht enthalten.".into());
    }

    let titel = modell.name.trim_end_matches(".3mf").trim_end_matches(".stl").trim_end_matches(".3MF").trim_end_matches(".STL");
    let haupt = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<model unit=\"millimeter\" xml:lang=\"en-US\" xmlns=\"{NS_KERN}\" \
         xmlns:BambuStudio=\"{NS_BAMBU}\" xmlns:p=\"{NS_PROD}\" requiredextensions=\"p\">\n \
         <metadata name=\"Application\">{ANWENDUNG}</metadata>\n <metadata name=\"BambuStudio:3mfVersion\">1</metadata>\n \
         <metadata name=\"Title\">{}</metadata>\n <metadata name=\"Designer\">Spoolpop</metadata>\n \
         <resources>\n{haupt_objekte} </resources>\n <build p:UUID=\"2c7c17d8-22b5-4d84-8835-1976022ea369\">\n{bauteile} </build>\n</model>\n",
        xml_text(titel)
    );

    // Platten: alle echten Platten der Quelle, auch leere, damit die Nummern bleiben
    let anzahl_platten = modell.platten.iter().filter(|p| !p.ausserhalb).count().max(1);
    let mut platten_cfg = String::new();
    for i in 0..anzahl_platten as u32 {
        let name = modell
            .platten
            .get(i as usize)
            .map(|p| p.name.clone())
            .filter(|n| *n != format!("Platte {}", i + 1))
            .unwrap_or_default();
        let _ = write!(
            platten_cfg,
            "  <plate>\n    <metadata key=\"plater_id\" value=\"{}\"/>\n    <metadata key=\"plater_name\" value=\"{}\"/>\n    \
             <metadata key=\"locked\" value=\"false\"/>\n{duesen_zeilen}{}  </plate>\n",
            i + 1,
            xml_text(&name),
            platten_inhalt.get(&i).map(String::as_str).unwrap_or("")
        );
    }
    let modell_settings = format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<config>\n{objekt_cfg}{platten_cfg}</config>\n");

    let wurzel_rels = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\n \
         <Relationship Target=\"/3D/3dmodel.model\" Id=\"rel-1\" Type=\"{REL_3DMODELL}\"/>\n</Relationships>\n"
    );
    let modell_rels = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\n{rels}</Relationships>\n"
    );

    let vorne = [
        ("[Content_Types].xml", INHALTSTYPEN.to_string()),
        ("_rels/.rels", wurzel_rels),
        ("3D/3dmodel.model", haupt),
        ("3D/_rels/3dmodel.model.rels", modell_rels),
    ];
    let hinten = [("Metadata/model_settings.config", modell_settings), ("Metadata/project_settings.config", einstellungen)];

    let mut puffer = std::io::Cursor::new(Vec::new());
    {
        let mut zip = zip::ZipWriter::new(&mut puffer);
        let optionen = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .large_file(false);
        let anfangen = |zip: &mut zip::ZipWriter<_>, name: &str| {
            zip.start_file(name, optionen).map_err(|e| Fehler::Format(format!("ZIP: {e}")))
        };
        for (name, inhalt) in &vorne {
            anfangen(&mut zip, name)?;
            zip.write_all(inhalt.as_bytes()).map_err(Fehler::Datei)?;
        }
        // Netze stückweise: als ganzer Text wären sie bei großen Modellen mehrere Hundert MB
        for n in &netze {
            anfangen(&mut zip, &n.name)?;
            let mut stueck = std::io::BufWriter::with_capacity(64 * 1024, &mut zip);
            vereinfacht += n.schreiben(modell, &mut stueck).map_err(Fehler::Datei)?;
            stueck.flush().map_err(Fehler::Datei)?;
        }
        for (name, inhalt) in &hinten {
            anfangen(&mut zip, name)?;
            zip.write_all(inhalt.as_bytes()).map_err(Fehler::Datei)?;
        }
        zip.finish().map_err(|e| Fehler::Format(format!("ZIP: {e}")))?;
    }
    if vereinfacht > 0 {
        hinweise.insert(vor_hilfsteilen, format!(
            "{vereinfacht} fein bemalte Dreiecke in gespiegelten Teilen wurden vereinfacht gespeichert (jeweils in der Hauptfarbe)."
        ));
    }
    Ok(Ergebnis { daten: puffer.into_inner(), hinweise })
}

/// Exportiert in eine Datei. Schreibt erst in eine Hilfsdatei und benennt dann um,
/// damit bei einem Fehler keine halbe Datei liegen bleibt.
pub fn speichern(modell: &Modell, wahl: Einstellungen, ziel: &std::path::Path) -> Result<Vec<String>, Fehler> {
    let e = bambu_projekt(modell, wahl)?;
    let hilf = ziel.with_extension("3mf.speichern");
    std::fs::write(&hilf, &e.daten).map_err(Fehler::Datei)?;
    std::fs::rename(&hilf, ziel).map_err(|err| {
        let _ = std::fs::remove_file(&hilf);
        Fehler::Datei(err)
    })?;
    Ok(e.hinweise)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zahlen_kompakt() {
        assert_eq!(zahl(1.5), "1.5");
        assert_eq!(zahl(-0.0), "0");
        assert_eq!(zahl(10.0), "10");
        assert_eq!(zahl(-0.0000001), "0");
        assert_eq!(zahl(0.1234567), "0.123457");
    }

    #[test]
    fn xml_wird_maskiert() {
        assert_eq!(xml_text("Ohr <links> & \"rechts\""), "Ohr &lt;links&gt; &amp; &quot;rechts&quot;");
    }

    #[test]
    fn stuetzen_ohne_abweichungsliste() {
        // Grundeinstellungen: keine Liste → anlegen, Druck vorne, je Filament einer, Drucker hinten
        let mut j = serde_json::json!({ "enable_support": "0" });
        stuetzen_an(&mut j, 4);
        assert_eq!(j["enable_support"], "1");
        assert_eq!(j["different_settings_to_system"], serde_json::json!(["enable_support", "", "", "", "", ""]));
        // Schon an, aber nicht in der Liste (z. B. von Hand gesetzt): trotzdem eintragen
        let mut j = serde_json::json!({ "enable_support": "1", "different_settings_to_system": ["seam_position", "", ""] });
        stuetzen_an(&mut j, 1);
        assert_eq!(j["different_settings_to_system"][0], "seam_position;enable_support");
    }

    #[test]
    fn abweichungsliste_waechst_mit() {
        let mut j = serde_json::json!({ "different_settings_to_system": ["wall_loops", "f1", "f2", "drucker"] });
        abweichungen_erweitern(&mut j, 2, 4);
        assert_eq!(j["different_settings_to_system"], serde_json::json!(["wall_loops", "f1", "f2", "", "", "drucker"]));
        // Passt die Länge nicht zu den Filamenten, lieber nichts anfassen
        let mut j = serde_json::json!({ "different_settings_to_system": ["wall_loops", "", ""] });
        abweichungen_erweitern(&mut j, 4, 6);
        assert_eq!(j["different_settings_to_system"].as_array().unwrap().len(), 3);
    }
}
