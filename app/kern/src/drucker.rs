//! Die Bambu-Drucker, die die Werkstatt kennt.
//!
//! Die Druckeinstellungen je Drucker stammen aus leeren Bambu-Studio-Projekten
//! (0,4-mm-Düse, „0.20mm Standard“), die Christian am 09.12.2026 je Drucker gespeichert hat
//! (`Metadata/project_settings.config`, nur kompakter geschrieben). Für den H2C gilt weiter
//! seine Grundeinstellung mit PETG HF und PLA Silk.

use std::sync::atomic::{AtomicU8, AtomicUsize, Ordering};

pub struct Drucker {
    /// Kurzname für Oberfläche und Speicher, z. B. „a1mini“
    pub id: &'static str,
    /// Anzeigename, z. B. „A1 mini“
    pub name: &'static str,
    /// `printer_model` in den Bambu-Einstellungen
    pub modell: &'static str,
    /// Druckbereich in mm (`printable_area`)
    pub bett: [f32; 2],
    /// Bauhöhe in mm (`printable_height`)
    pub hoehe: f32,
    /// project_settings aus dem leeren Projekt
    pub einstellungen: &'static str,
}

macro_rules! drucker {
    ($id:literal, $name:literal, $modell:literal, $b:expr, $t:expr, $h:expr) => {
        Drucker {
            id: $id,
            name: $name,
            modell: $modell,
            bett: [$b, $t],
            hoehe: $h,
            einstellungen: include_str!(concat!("../vorlagen/drucker/", $id, ".json")),
        }
    };
}

/// Alle Drucker, nach Reihe sortiert.
pub static DRUCKER: [Drucker; 15] = [
    drucker!("a1mini", "A1 mini", "Bambu Lab A1 mini", 180.0, 180.0, 180.0),
    drucker!("a1", "A1", "Bambu Lab A1", 256.0, 256.0, 256.0),
    drucker!("a2l", "A2L", "Bambu Lab A2L", 330.0, 320.0, 325.0),
    drucker!("p1p", "P1P", "Bambu Lab P1P", 256.0, 256.0, 250.0),
    drucker!("p1s", "P1S", "Bambu Lab P1S", 256.0, 256.0, 250.0),
    drucker!("p2s", "P2S", "Bambu Lab P2S", 256.0, 256.0, 256.0),
    drucker!("p3c", "P3C", "Bambu Lab P3C", 256.0, 256.0, 260.0),
    drucker!("x1", "X1", "Bambu Lab X1", 256.0, 256.0, 250.0),
    drucker!("x1c", "X1 Carbon", "Bambu Lab X1 Carbon", 256.0, 256.0, 250.0),
    drucker!("x1e", "X1E", "Bambu Lab X1E", 256.0, 256.0, 250.0),
    drucker!("h2s", "H2S", "Bambu Lab H2S", 340.0, 320.0, 340.0),
    drucker!("h2d", "H2D", "Bambu Lab H2D", 350.0, 320.0, 325.0),
    drucker!("h2dpro", "H2D Pro", "Bambu Lab H2D Pro", 350.0, 320.0, 325.0),
    Drucker {
        id: "h2c",
        name: "H2C",
        modell: "Bambu Lab H2C",
        bett: crate::H2C_BETT,
        hoehe: 325.0,
        einstellungen: crate::GRUNDEINSTELLUNGEN,
    },
    drucker!("h3c", "H3C", "Bambu Lab H3C", 330.0, 320.0, 325.0),
];

const H2C: usize = 13;
static AKTUELL: AtomicUsize = AtomicUsize::new(H2C);

pub fn finden(id: &str) -> Option<&'static Drucker> {
    DRUCKER.iter().find(|d| d.id == id)
}

/// Der gewählte Drucker (Vorgabe H2C). Gilt für neu geladene Modelle und fürs Speichern.
pub fn aktuell() -> &'static Drucker {
    &DRUCKER[AKTUELL.load(Ordering::Relaxed).min(DRUCKER.len() - 1)]
}

/// Welche Farbe bei Druckern mit zwei Düsen (H2D, H2D Pro, H2C) auf welche Düse kommt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Aufteilung {
    /// Farben 1–4 linke Düse, 5–8 rechte Düse (je ein AMS pro Düse)
    NachPlatz,
    /// Farben 1–4 rechte Düse, 5–8 linke Düse
    Getauscht,
    /// Bambu Studio gleicht mit den Filamenten in den AMS ab („Auto For Match“)
    Abgleich,
    /// Bambu Studio spart Spülabfall und legt dafür evtl. alles auf eine Düse („Auto For Flush“)
    Spuelen,
}

impl Aufteilung {
    pub fn aus_text(t: &str) -> Option<Self> {
        Some(match t {
            "platz" => Self::NachPlatz,
            "tausch" => Self::Getauscht,
            "abgleich" => Self::Abgleich,
            "spuelen" => Self::Spuelen,
            _ => return None,
        })
    }
    /// Wert für `filament_map_mode` in den Bambu-Einstellungen
    pub fn modus(self) -> &'static str {
        match self {
            Self::NachPlatz | Self::Getauscht => "Manual",
            Self::Abgleich => "Auto For Match",
            Self::Spuelen => "Auto For Flush",
        }
    }
    /// Düse für Farbe `platz` (ab 1): 1 = links, 2 = rechts. `None` = Bambu Studio entscheidet.
    pub fn duese(self, platz: usize) -> Option<u8> {
        let erste_vier = (platz.max(1) - 1) / 4 % 2 == 0;
        match self {
            Self::NachPlatz => Some(if erste_vier { 1 } else { 2 }),
            Self::Getauscht => Some(if erste_vier { 2 } else { 1 }),
            _ => None,
        }
    }
}

static AUFTEILUNG: AtomicU8 = AtomicU8::new(0);
const AUFTEILUNGEN: [Aufteilung; 4] = [Aufteilung::NachPlatz, Aufteilung::Getauscht, Aufteilung::Abgleich, Aufteilung::Spuelen];

/// Düsen-Aufteilung für Drucker mit zwei Düsen (Vorgabe: nach Platz)
pub fn aufteilung() -> Aufteilung {
    AUFTEILUNGEN[(AUFTEILUNG.load(Ordering::Relaxed) as usize).min(3)]
}

pub fn aufteilung_setzen(a: Aufteilung) {
    let i = AUFTEILUNGEN.iter().position(|x| *x == a).unwrap_or(0);
    AUFTEILUNG.store(i as u8, Ordering::Relaxed);
}

/// Wählt den Drucker. Gibt `false` zurück, wenn die Werkstatt ihn nicht kennt.
pub fn setzen(id: &str) -> bool {
    match DRUCKER.iter().position(|d| d.id == id) {
        Some(i) => {
            AKTUELL.store(i, Ordering::Relaxed);
            true
        }
        None => false,
    }
}

/// Filament-Arten, für die die Einstellungen des Druckers ein Muster haben (z. B. „Bambu PLA Basic“).
pub fn filamentarten(d: &Drucker) -> Vec<String> {
    let mut arten: Vec<String> = crate::dreimf::filamente_aus_einstellungen(d.einstellungen)
        .unwrap_or_default()
        .into_iter()
        .map(|f| f.name)
        .collect();
    arten.dedup();
    arten.sort();
    arten.dedup();
    arten
}

/// Anderer Drucker mit anderer Plattengröße: jede Platte bekommt die neue Größe und Lage (wie in
/// Bambu Studio), die Teile bleiben in der Mitte ihrer Platte. `None`, wenn sich nichts ändert.
pub fn platte_anpassen(m: &crate::Modell, bett: [f32; 2]) -> Option<crate::Modell> {
    if m.bett == bett {
        return None;
    }
    let alt = m.bett;
    let regulaer = m.platten.iter().filter(|p| !p.ausserhalb).count();
    let versatz = crate::dreimf::plattenversatz(regulaer.max(1), bett);
    let mut n = m.clone();
    let mut schub = vec![[0f32; 2]; m.platten.len()];
    let mut k = 0;
    for (i, p) in m.platten.iter().enumerate() {
        let v = if p.ausserhalb {
            // Sammelplatz neben den Platten: bleibt, wo er ist
            [p.versatz[0] + (alt[0] - bett[0]) / 2.0, p.versatz[1] + (alt[1] - bett[1]) / 2.0]
        } else {
            let v = versatz.get(k).copied().unwrap_or(p.versatz);
            k += 1;
            schub[i] = [v[0] + bett[0] / 2.0 - p.versatz[0] - alt[0] / 2.0, v[1] + bett[1] / 2.0 - p.versatz[1] - alt[1] / 2.0];
            v
        };
        n.platten[i].versatz = v;
    }
    for t in n.teile.iter_mut() {
        let s = schub.get(t.platte as usize).copied().unwrap_or([0.0; 2]);
        for p in t.positionen.iter_mut() {
            p[0] += s[0];
            p[1] += s[1];
        }
    }
    n.bett = bett;
    Some(n)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn platte_anpassen_haelt_die_mitte() {
        let t = "solid t\nfacet normal 0 0 1\n outer loop\n vertex 0 0 0\n vertex 10 0 0\n vertex 0 10 0\n endloop\nendfacet\nendsolid t\n";
        let m = crate::stl::lesen(t.as_bytes(), "t.stl").unwrap();
        assert!(platte_anpassen(&m, m.bett).is_none());
        let n = platte_anpassen(&m, [180.0, 180.0]).unwrap();
        assert_eq!(n.bett, [180.0, 180.0]);
        let mitte = |m: &crate::Modell| {
            let (a, b) = m.grenzen();
            [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0]
        };
        assert_eq!(mitte(&n), [90.0, 90.0]);
        assert_eq!(mitte(&m), [165.0, 160.0]);
    }

    fn zahl(v: &serde_json::Value) -> f32 {
        v.as_str().and_then(|s| s.parse().ok()).unwrap_or(0.0)
    }

    #[test]
    fn tabelle_passt_zu_den_vorlagen() {
        for d in &DRUCKER {
            let json: serde_json::Value = serde_json::from_str(d.einstellungen).unwrap();
            assert_eq!(json["printer_model"], d.modell, "{}", d.id);
            let mut max = [0f32; 2];
            for p in json["printable_area"].as_array().unwrap() {
                let (x, y) = p.as_str().unwrap().split_once('x').unwrap();
                max[0] = max[0].max(x.parse().unwrap());
                max[1] = max[1].max(y.parse().unwrap());
            }
            assert_eq!(max, d.bett, "{}", d.id);
            assert_eq!(zahl(&json["printable_height"]), d.hoehe, "{}", d.id);
            assert!(json["filament_colour"].as_array().is_some_and(|a| !a.is_empty()), "{}", d.id);
            assert!(filamentarten(d).contains(&"Bambu PLA Basic".to_string()), "{}", d.id);
        }
        assert_eq!(DRUCKER[H2C].id, "h2c");
        assert_eq!(aktuell().id, "h2c");
    }

    #[test]
    fn h2c_kennt_petg_und_silk() {
        let arten = filamentarten(finden("h2c").unwrap());
        assert!(arten.contains(&"Bambu PETG HF".to_string()));
        assert!(arten.contains(&"Generic PLA Silk".to_string()));
    }
}
