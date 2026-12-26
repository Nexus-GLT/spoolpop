//! Rechenkern von Spoolpop (früher Tintiq, davor Farb-Werkstatt).
//!
//! Liest 3D-Modelle (Bambu-Projekte, Standard-3MF, STL) in ein einheitliches
//! Modell: Teile mit Dreiecksnetz und einem Filament je Dreieck. Die Oberfläche
//! bekommt das Modell über [`uebertragung::kodieren`] als kompakte Binärdaten.

pub mod aufraeumen;
pub mod auslegen;
pub mod bemalung;
pub mod dreimf;
pub mod drucker;
pub mod engstelle;
pub mod export;
pub mod farben;
mod flicken;
pub mod fehlerbericht;
pub mod form;
pub mod scan;
pub mod freischnitt;
pub mod grenzen;
pub mod heilen;
mod netztext;
pub mod schichtweise;
pub mod schneiden;
pub mod stl;
pub mod teilen;
pub mod uebertragung;
pub mod umzug;
pub mod verfeinern;
pub mod verschmelzen;

use std::borrow::Cow;
use std::fmt;
use std::path::Path;

/// Druckbereich des Bambu Lab H2C in mm (aus `printable_area` der H2C-Profile).
pub const H2C_BETT: [f32; 2] = [330.0, 320.0];

/// H2C-Grundeinstellungen (project_settings aus einem leeren Bambu-Studio-Projekt).
/// Liefert auch die Grundbelegung der 8 AMS-Plätze für Dateien ohne eigene Filamente.
pub const GRUNDEINSTELLUNGEN: &str = include_str!("../vorlagen/h2c-grundeinstellungen.json");

#[derive(Debug, Clone, PartialEq)]
pub struct Filament {
    pub farbe: [u8; 3],
    /// Anzeigename, z. B. „Bambu PLA Basic“ oder „Rot“
    pub name: String,
    /// Materialtyp, z. B. „PLA“
    pub typ: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Quelle {
    /// 3MF aus Bambu Studio / Orca (Filamente je Teil, Bemalung je Dreieck)
    BambuProjekt,
    /// 3MF nach dem offiziellen Standard (Farben über basematerials / colorgroup)
    Standard3mf,
    Stl,
    /// Scan oder anderes Modell mit Textur (GLB, glTF, OBJ)
    Scan,
}

impl Quelle {
    pub fn kennung(self) -> &'static str {
        match self {
            Quelle::BambuProjekt => "bambu",
            Quelle::Standard3mf => "3mf",
            Quelle::Stl => "stl",
            Quelle::Scan => "scan",
        }
    }
}

/// Ein Teil mit eigenem Dreiecksnetz, Koordinaten in mm (Druckplatten-Koordinaten).
#[derive(Debug, Clone, Default)]
pub struct Teil {
    pub name: String,
    pub objekt: String,
    /// Laufende Nummer des Objekts (mehrere Teile können zu einem Objekt gehören)
    pub objekt_nr: u32,
    /// Druckplatte, 0-basiert
    pub platte: u32,
    pub positionen: Vec<[f32; 3]>,
    pub dreiecke: Vec<[u32; 3]>,
    /// Filament je Dreieck, 1-basiert (1 = erstes Filament)
    pub filament: Vec<u8>,
    /// Filament des Teils (gilt für Dreiecke ohne eigene Bemalung)
    pub grund: u8,
    /// Ursprüngliche Bambu-Bemalung je Dreieck (leer, wenn die Quelle keine hat).
    /// Bleibt beim Export erhalten, damit feine Unterteilungen nicht verloren gehen.
    pub bemalung: Vec<Option<Box<str>>>,
    /// true, wenn sich `bemalung` auf die Ecken in der Reihenfolge 1, 3, 2 bezieht.
    /// Bei gespiegelten Teilen wird der Umlaufsinn fürs Anzeigen umgedreht, die feine
    /// Unterteilung in der Bemalung gehört aber zur ursprünglichen Reihenfolge.
    pub bemalung_gespiegelt: bool,
    /// Farbe je Dreieck aus der Textur eines Scans (leer, wenn die Quelle keine hat).
    /// Daraus verteilt die Werkstatt die Filamente; neue Teile (geteilt, geschnitten) haben keine.
    pub scanfarben: Vec<[u8; 3]>,
}

#[derive(Debug, Clone)]
pub struct Platte {
    pub name: String,
    /// Lage der Platte im Projekt (Bambu legt mehrere Platten nebeneinander)
    pub versatz: [f32; 2],
    /// Sammelplatz für Objekte, die in Bambu Studio neben allen Platten liegen
    pub ausserhalb: bool,
}

impl Platte {
    pub fn neu(name: impl Into<String>, versatz: [f32; 2]) -> Self {
        Platte { name: name.into(), versatz, ausserhalb: false }
    }
}

#[derive(Debug, Clone)]
pub struct Modell {
    pub name: String,
    pub quelle: Quelle,
    pub filamente: Vec<Filament>,
    pub teile: Vec<Teil>,
    pub platten: Vec<Platte>,
    pub bett: [f32; 2],
    /// Hinweise für die Oberfläche (vereinfachte Anzeige, ausgeblendete Teile …)
    pub hinweise: Vec<String>,
    /// Druckeinstellungen der Quelldatei (project_settings.config), falls vorhanden
    pub projekt_einstellungen: Option<String>,
}

impl Modell {
    pub fn dreiecke(&self) -> usize {
        self.teile.iter().map(|t| t.dreiecke.len()).sum()
    }

    /// Kleinste und größte Koordinaten aller Teile
    pub fn grenzen(&self) -> ([f32; 3], [f32; 3]) {
        let mut min = [f32::MAX; 3];
        let mut max = [f32::MIN; 3];
        for p in self.teile.iter().flat_map(|t| t.positionen.iter()) {
            for k in 0..3 {
                min[k] = min[k].min(p[k]);
                max[k] = max[k].max(p[k]);
            }
        }
        (min, max)
    }

    /// Richtet beim Öffnen kleine Netzfehler (siehe [`heilen`]). Fein bemalte Teile bleiben, wie
    /// sie sind, damit keine Bemalung verloren geht.
    pub fn netz_heilen(&mut self) {
        let mut zahl = 0;
        for t in self.teile.iter_mut() {
            if let Some((neu, _)) = heilen::heilen(t, false) {
                *t = neu;
                zahl += 1;
            }
        }
        if zahl > 0 {
            self.hinweise.push("Im Netz des Modells waren kleine Fehler. Spoolpop hat sie beim Öffnen behoben, am Aussehen ändert sich nichts.".into());
        }
    }

    /// Modelle aus anderen Programmen mittig auf die Druckplatte stellen
    /// (Unterseite auf 0). Bambu-Projekte bleiben, wo sie sind.
    pub(crate) fn auf_platte_stellen(&mut self) {
        let (min, max) = self.grenzen();
        if min[0] > max[0] {
            return;
        }
        let schub = [
            self.bett[0] / 2.0 - (min[0] + max[0]) / 2.0,
            self.bett[1] / 2.0 - (min[1] + max[1]) / 2.0,
            -min[2],
        ];
        for p in self.teile.iter_mut().flat_map(|t| t.positionen.iter_mut()) {
            for k in 0..3 {
                p[k] += schub[k];
            }
        }
    }
}

/// Geänderte Bemalung eines Teils, wie sie die Oberfläche nach dem Malen schickt.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct BemalungsAenderung {
    /// Nummer des Teils (Reihenfolge wie beim Laden)
    pub teil: usize,
    /// Geänderte Dreiecke
    pub dreiecke: Vec<u32>,
    /// Filament mit der größten Fläche je geändertem Dreieck (1-basiert)
    pub filament: Vec<u8>,
    /// Bemalung im Bambu-Format bei fein unterteilten Dreiecken, sonst leer
    pub texte: Vec<String>,
}

impl Modell {
    /// Übernimmt gemalte Änderungen. Prüft alles vorher, damit nichts halb übernommen wird.
    pub fn bemalung_aendern(&mut self, aenderungen: &[BemalungsAenderung]) -> Result<usize, Fehler> {
        let falsch = |t: String| Fehler::Format(format!("Bemalung aus der Oberfläche: {t}"));
        for a in aenderungen {
            let teil = self.teile.get(a.teil).ok_or_else(|| falsch(format!("Teil {} fehlt", a.teil)))?;
            if a.filament.len() != a.dreiecke.len() || a.texte.len() != a.dreiecke.len() {
                return Err(falsch("Längen passen nicht zusammen".into()));
            }
            if let Some(d) = a.dreiecke.iter().find(|&&d| d as usize >= teil.dreiecke.len()) {
                return Err(falsch(format!("Dreieck {d} gibt es nicht")));
            }
            if a.filament.iter().any(|&f| f == 0 || f as usize > 3 + 15) {
                return Err(falsch("ungültige Filamentnummer".into()));
            }
            if a.texte.iter().any(|t| !t.is_empty() && bemalung::auswerten(t).is_none()) {
                return Err(falsch("unlesbarer Bemalungstext".into()));
            }
        }
        let mut zahl = 0;
        for a in aenderungen {
            let teil = &mut self.teile[a.teil];
            if teil.bemalung.len() != teil.dreiecke.len() {
                teil.bemalung.resize(teil.dreiecke.len(), None);
            }
            for ((&d, &f), text) in a.dreiecke.iter().zip(&a.filament).zip(&a.texte) {
                teil.filament[d as usize] = f;
                teil.bemalung[d as usize] = (!text.is_empty()).then(|| text.as_str().into());
                zahl += 1;
            }
        }
        Ok(zahl)
    }
}

/// Häufigstes Filament einer Liste (für das Grundfilament eines Teils).
pub(crate) fn haeufigstes(filament: &[u8]) -> u8 {
    let mut zaehler = [0usize; 256];
    for f in filament {
        zaehler[*f as usize] += 1;
    }
    (1..256).max_by_key(|i| (zaehler[*i], std::cmp::Reverse(*i))).unwrap_or(1) as u8
}

#[derive(Debug)]
pub enum Fehler {
    Datei(std::io::Error),
    Format(String),
    NichtUnterstuetzt(String),
}

impl fmt::Display for Fehler {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Fehler::Datei(e) => write!(f, "Datei konnte nicht gelesen werden: {e}"),
            Fehler::Format(t) => write!(f, "Die Datei ist beschädigt oder unbekannt: {t}"),
            Fehler::NichtUnterstuetzt(t) => write!(f, "{t}"),
        }
    }
}

impl std::error::Error for Fehler {}

pub(crate) fn format_fehler(t: impl Into<String>) -> Fehler {
    Fehler::Format(t.into())
}

/// Die Filamente aus den Einstellungen des gewählten Druckers (Startfarben für Dateien ohne eigene).
pub fn grundfilamente() -> Vec<Filament> {
    dreimf::filamente_aus_einstellungen(drucker::aktuell().einstellungen).unwrap_or_else(|| {
        vec![Filament { farbe: [255, 255, 255], name: "Filament".into(), typ: "PLA".into() }; 8]
    })
}

/// Schichthöhen [erste Schicht, weitere Schichten] in mm aus Druckeinstellungen (project_settings).
pub fn schichthoehen(einstellungen: &str) -> Option<[f32; 2]> {
    let json: serde_json::Value = serde_json::from_str(einstellungen).ok()?;
    let zahl = |k: &str| -> Option<f32> {
        let v = &json[k];
        v.as_str()
            .and_then(|s| s.trim().parse::<f32>().ok())
            .or_else(|| v.as_f64().map(|x| x as f32))
            .filter(|x| *x > 0.0 && *x < 5.0)
    };
    Some([zahl("initial_layer_print_height")?, zahl("layer_height")?])
}

/// Liest „#RRGGBB“ oder „#RRGGBBAA“ (Alpha wird ignoriert).
pub fn hex_farbe(text: &str) -> Option<[u8; 3]> {
    let t = text.trim().trim_start_matches('#');
    if t.len() != 6 && t.len() != 8 {
        return None;
    }
    let teil = |i: usize| u8::from_str_radix(t.get(i..i + 2)?, 16).ok();
    Some([teil(0)?, teil(2)?, teil(4)?])
}

pub fn farbe_hex(f: [u8; 3]) -> String {
    format!("#{:02X}{:02X}{:02X}", f[0], f[1], f[2])
}

/// Lädt eine Modelldatei anhand ihrer Endung.
pub fn laden(pfad: &Path) -> Result<Modell, Fehler> {
    // Letztes Netz: stolpert ein Leser über eine kaputte Datei, gibt es eine Meldung
    std::panic::catch_unwind(|| {
        let mut m = nach_endung_laden(pfad)?;
        m.netz_heilen();
        Ok(m)
    })
    .unwrap_or_else(|_| Err(format_fehler("der Inhalt ergibt keinen Sinn")))
}

fn nach_endung_laden(pfad: &Path) -> Result<Modell, Fehler> {
    let endung = pfad
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    let name = pfad
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Modell".into());
    let ordner = pfad.parent().map(Path::to_path_buf).unwrap_or_default();
    nach_endung_lesen(&endung, &name, || grenzen::datei_lesen(pfad).map(Cow::Owned), |n, vorrat| grenzen::verweis_lesen(&ordner, n, vorrat))
}

/// Lädt ein Modell aus dem Speicher, für die Browser-Fassung ohne Dateisystem. `neben` sind weitere
/// Dateien, auf die das Modell verweisen darf (Farbtabelle und Bilder zu OBJ und glTF).
pub fn laden_daten(name: &str, daten: &[u8], neben: &[(String, Vec<u8>)]) -> Result<Modell, Fehler> {
    let endung = Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
    // Beim Auswählen im Browser gehen Ordner verloren, deshalb zählt nur der Dateiname
    let holen = |n: &str, vorrat: &grenzen::Vorrat| {
        let gesucht = *grenzen::verweis_teile(n)?.last()?;
        let (_, inhalt) = neben.iter().find(|(m, _)| m.eq_ignore_ascii_case(gesucht))?;
        vorrat.holen(|max| grenzen::begrenzt_lesen(inhalt.as_slice(), inhalt.len() as u64, max))
    };
    // Kein zweites Mal kopieren, auf dem iPhone zählt jedes MB
    let mut m = nach_endung_lesen(&endung, name, || grenzen::groesse_pruefen(daten).map(Cow::Borrowed), holen)?;
    m.netz_heilen();
    Ok(m)
}

fn nach_endung_lesen<'d>(
    endung: &str,
    name: &str,
    datei: impl Fn() -> Result<Cow<'d, [u8]>, Fehler>,
    verweis: impl Fn(&str, &grenzen::Vorrat) -> Option<Vec<u8>>,
) -> Result<Modell, Fehler> {
    match endung {
        "3mf" => dreimf::lesen(&datei()?, name),
        "stl" => stl::lesen(&datei()?, name),
        "obj" | "glb" | "gltf" => {
            let vorrat = grenzen::Vorrat::neu();
            let holen = |n: &str| verweis(n, &vorrat);
            let daten = datei()?;
            let modell = match endung {
                "obj" => scan::obj_lesen(&daten, name, &holen),
                "glb" => scan::glb_lesen(&daten, name, &holen),
                _ => scan::gltf_lesen(&daten, None, name, &holen),
            };
            vorrat.pruefen()?;
            modell
        }
        "zip" => scan::zip_lesen(&datei()?, name),
        "usdz" => Err(Fehler::NichtUnterstuetzt(
            "USDZ kann Spoolpop nicht öffnen. Bitte den Scan als GLB oder OBJ exportieren.".into(),
        )),
        _ => Err(Fehler::NichtUnterstuetzt(
            "Dieses Dateiformat kennt Spoolpop nicht. Es gehen 3MF, STL, GLB, OBJ und ZIP (mit OBJ und Textur).".into(),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn farben_lesen_und_schreiben() {
        assert_eq!(hex_farbe("#C12E1F"), Some([0xC1, 0x2E, 0x1F]));
        assert_eq!(hex_farbe("#00AE42FF"), Some([0x00, 0xAE, 0x42]));
        assert_eq!(hex_farbe("blau"), None);
        assert_eq!(farbe_hex([0x0A, 0x29, 0x89]), "#0A2989");
    }

    #[test]
    fn grundeinstellungen_haben_filamente() {
        // Momentaufnahme der AMS-Belegung beim Anlegen, deshalb nur grob prüfen
        let f = grundfilamente();
        assert!((1..=8).contains(&f.len()), "{} Filamente", f.len());
        assert!(f.iter().all(|f| !f.typ.is_empty()));
    }

    #[test]
    fn schichthoehen_lesen() {
        assert_eq!(schichthoehen(GRUNDEINSTELLUNGEN), Some([0.2, 0.2]));
        assert_eq!(schichthoehen(r#"{"layer_height":"0.12","initial_layer_print_height":"0.2"}"#), Some([0.2, 0.12]));
        assert_eq!(schichthoehen(r#"{"layer_height":"0"}"#), None);
        assert_eq!(schichthoehen("kaputt"), None);
    }

    #[test]
    fn haeufigstes_filament() {
        assert_eq!(haeufigstes(&[3, 1, 3, 2]), 3);
        assert_eq!(haeufigstes(&[2, 1]), 1); // Gleichstand: kleinere Nummer
        assert_eq!(haeufigstes(&[]), 1);
    }

    fn zwei_dreiecke() -> Modell {
        Modell {
            name: "t".into(),
            quelle: Quelle::Stl,
            filamente: grundfilamente(),
            teile: vec![Teil {
                name: "a".into(),
                positionen: vec![[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [1., 1., 0.]],
                dreiecke: vec![[0, 1, 2], [1, 3, 2]],
                filament: vec![1, 1],
                grund: 1,
                ..Default::default()
            }],
            platten: vec![Platte::neu("Platte 1", [0., 0.])],
            bett: H2C_BETT,
            hinweise: vec![],
            projekt_einstellungen: None,
        }
    }

    #[test]
    fn gemalte_bemalung_wird_uebernommen() {
        let mut m = zwei_dreiecke();
        let a = BemalungsAenderung { teil: 0, dreiecke: vec![1], filament: vec![2], texte: vec!["48883".into()] };
        assert_eq!(m.bemalung_aendern(&[a]).unwrap(), 1);
        assert_eq!(m.teile[0].filament, vec![1, 2]);
        assert_eq!(m.teile[0].bemalung, vec![None, Some("48883".into())]);
        // zurück auf einfarbig
        let a = BemalungsAenderung { teil: 0, dreiecke: vec![1], filament: vec![3], texte: vec![String::new()] };
        m.bemalung_aendern(&[a]).unwrap();
        assert_eq!(m.teile[0].bemalung, vec![None, None]);
        assert_eq!(m.teile[0].filament, vec![1, 3]);
    }

    #[test]
    fn falsche_bemalung_aendert_nichts() {
        let mut m = zwei_dreiecke();
        let gut = BemalungsAenderung { teil: 0, dreiecke: vec![0], filament: vec![2], texte: vec![String::new()] };
        for schlecht in [
            BemalungsAenderung { teil: 1, ..gut.clone() },
            BemalungsAenderung { dreiecke: vec![2], ..gut.clone() },
            BemalungsAenderung { filament: vec![0], ..gut.clone() },
            BemalungsAenderung { texte: vec!["3".into()], ..gut.clone() },
            BemalungsAenderung { texte: vec![], ..gut.clone() },
        ] {
            assert!(m.bemalung_aendern(&[gut.clone(), schlecht]).is_err());
            assert_eq!(m.teile[0].filament, vec![1, 1]);
        }
    }

    #[test]
    fn aus_dem_speicher_wie_aus_der_datei() {
        let daten: Vec<u8> = b"mtllib a.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nusemtl r\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n".to_vec();
        let mtl = b"newmtl r\nKd 1 0 0\n".to_vec();
        let ordner = std::env::temp_dir().join(format!("spoolpop-speicher-{}", std::process::id()));
        std::fs::create_dir_all(&ordner).unwrap();
        std::fs::write(ordner.join("a.obj"), &daten).unwrap();
        std::fs::write(ordner.join("a.mtl"), &mtl).unwrap();
        let datei = laden(&ordner.join("a.obj")).unwrap();
        let speicher = laden_daten("a.obj", &daten, &[("A.MTL".into(), mtl)]).unwrap();
        assert_eq!(uebertragung::kodieren(&datei), uebertragung::kodieren(&speicher));
        assert_eq!(speicher.teile[0].scanfarben.len(), 4);
        std::fs::remove_dir_all(&ordner).unwrap();
        assert!(laden_daten("a.txt", b"x", &[]).is_err());
    }

    #[test]
    fn usdz_meldet_sich_freundlich() {
        let e = laden(Path::new("katze.usdz")).unwrap_err();
        assert!(e.to_string().contains("GLB"));
    }
}
