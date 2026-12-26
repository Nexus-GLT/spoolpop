//! Fehlerbericht: alles, was man zum Nachstellen eines Fehlers braucht, in einer ZIP-Datei.
//!
//! Die Datei bleibt auf dem Rechner. Verschickt wird nichts, das entscheidet der Mensch selbst.

use std::io::Write;
use std::path::{Path, PathBuf};

use crate::export::{self, Einstellungen};
use crate::{Fehler, Modell};

/// Größere Originaldateien kommen nicht mit (der Bericht soll verschickbar bleiben)
pub const ORIGINAL_MAX: u64 = 25 * 1024 * 1024;

/// Was in den Bericht gehört
#[derive(Default)]
pub struct Bericht<'a> {
    /// Name in der ZIP-Datei und Inhalt
    pub dateien: Vec<(String, Vec<u8>)>,
    /// Der Stand im Programm (als Bambu-Projekt) und die Datei, aus der er kam
    pub modell: Option<(&'a Modell, Einstellungen)>,
    pub original: Option<&'a Path>,
}

/// Nur harmlose Zeichen im Dateinamen (kein Pfad aus der ZIP-Datei heraus)
fn sauber(name: &str) -> String {
    let s: String = name.chars().map(|c| if c.is_alphanumeric() || "-_. ()".contains(c) { c } else { '_' }).collect();
    let s = s.trim_start_matches('.').to_string();
    if s.is_empty() { "datei".into() } else { s }
}

/// Freier Name: „x.zip“, sonst „x-2.zip“, „x-3.zip“ …
pub fn freier_name(ordner: &Path, stamm: &str) -> PathBuf {
    let stamm = sauber(stamm);
    let erster = ordner.join(format!("{stamm}.zip"));
    if !erster.exists() {
        return erster;
    }
    (2..).map(|n| ordner.join(format!("{stamm}-{n}.zip"))).find(|p| !p.exists()).unwrap_or(erster)
}

/// Packt Dateien in ein ZIP
pub fn packen<Z: Write + std::io::Seek>(alle: &[(String, Vec<u8>)], ziel: Z) -> Result<Z, Fehler> {
    let zip_fehler = |e: zip::result::ZipError| Fehler::Format(format!("ZIP: {e}"));
    let mut zip = zip::ZipWriter::new(ziel);
    for (name, inhalt) in alle {
        // Bilder und 3MF sind schon gepackt
        let gepackt = [".png", ".3mf", ".zip"].iter().any(|e| name.to_lowercase().ends_with(e));
        let art = if gepackt { zip::CompressionMethod::Stored } else { zip::CompressionMethod::Deflated };
        zip.start_file(name.as_str(), zip::write::SimpleFileOptions::default().compression_method(art)).map_err(zip_fehler)?;
        zip.write_all(inhalt).map_err(Fehler::Datei)?;
    }
    zip.finish().map_err(zip_fehler)
}

/// Schreibt den Bericht. Was nicht klappt (z. B. ein Modell, das sich nicht speichern lässt),
/// steht in „hinweise.txt“ im Bericht, denn gerade das kann der Fehler sein.
pub fn schreiben(b: &Bericht<'_>, ziel: &Path) -> Result<Vec<String>, Fehler> {
    let mut hinweise: Vec<String> = Vec::new();
    let mut alle: Vec<(String, Vec<u8>)> = b.dateien.iter().map(|(n, i)| (sauber(n), i.clone())).collect();
    if let Some((m, wahl)) = b.modell {
        // Auch ein Absturz beim Speichern darf den Bericht nicht verhindern
        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| export::bambu_projekt(m, wahl))) {
            Ok(Ok(e)) => {
                hinweise.extend(e.hinweise);
                alle.push(("modell.3mf".into(), e.daten));
            }
            Ok(Err(e)) => hinweise.push(format!("Das Modell ließ sich nicht speichern: {e}")),
            Err(_) => hinweise.push("Beim Speichern des Modells ist das Programm gestolpert.".into()),
        }
    }
    if let Some(p) = b.original {
        match std::fs::metadata(p) {
            Ok(i) if i.len() > ORIGINAL_MAX => {
                let satz = format!("Die Originaldatei ist zu groß ({} MB) und fehlt hier.", i.len() / (1024 * 1024));
                if let Some((_, inhalt)) = alle.iter_mut().find(|(n, _)| n == "bericht.txt") {
                    inhalt.extend_from_slice(format!("\r\n{satz}\r\n").as_bytes());
                }
                hinweise.push(satz);
            }
            Ok(_) => match std::fs::read(p) {
                Ok(d) => {
                    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                    alle.push((format!("original-{}", sauber(&name)), d));
                }
                Err(e) => hinweise.push(format!("Die Originaldatei ließ sich nicht lesen: {e}")),
            },
            Err(e) => hinweise.push(format!("Die Originaldatei ließ sich nicht lesen: {e}")),
        }
    }
    if !hinweise.is_empty() {
        alle.push(("hinweise.txt".into(), hinweise.join("\r\n").into_bytes()));
    }

    let hilf = ziel.with_extension("zip.schreiben");
    let geschrieben = (|| {
        let datei = std::io::BufWriter::new(std::fs::File::create(&hilf).map_err(Fehler::Datei)?);
        packen(&alle, datei)?.flush().map_err(Fehler::Datei)?;
        std::fs::rename(&hilf, ziel).map_err(Fehler::Datei)
    })();
    if let Err(e) = geschrieben {
        let _ = std::fs::remove_file(&hilf);
        return Err(e);
    }
    Ok(hinweise)
}

/// Bild aus der Oberfläche („data:image/png;base64,…“) in Bytes. `None`, wenn es keins ist.
pub fn bild_lesen(url: &str) -> Option<Vec<u8>> {
    let text = url.split_once("base64,")?.1;
    let mut aus = Vec::with_capacity(text.len() / 4 * 3);
    let (mut topf, mut bits) = (0u32, 0);
    for c in text.bytes() {
        let w = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => break,
            _ => return None,
        };
        topf = (topf << 6 | w as u32) & 0xff_ffff;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            aus.push((topf >> bits) as u8);
        }
    }
    (!aus.is_empty()).then_some(aus)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn ordner(name: &str) -> PathBuf {
        let o = std::env::temp_dir().join(format!("spoolpop-bericht-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&o);
        std::fs::create_dir_all(&o).unwrap();
        o
    }

    #[test]
    fn bericht_hat_alles_drin() {
        let o = ordner("alles");
        let original = o.join("Würfel: alt.stl".replace(':', ""));
        let dreieck = "solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid a\n";
        std::fs::write(&original, dreieck).unwrap();
        let m = crate::laden(&original).unwrap();
        let ziel = freier_name(&o, "Fehlerbericht-2026-12-15-1605");
        let b = Bericht {
            dateien: vec![("bericht.txt".into(), "Hallo Ärger".into()), ("../bild.png".into(), vec![1, 2, 3])],
            modell: Some((&m, Einstellungen::aus_text("grund"))),
            original: Some(&original),
        };
        schreiben(&b, &ziel).unwrap();
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&ziel).unwrap()).unwrap();
        let namen: Vec<String> = zip.file_names().map(|n| n.unwrap().into_owned()).collect();
        for n in ["bericht.txt", "_bild.png", "modell.3mf", "original-Würfel alt.stl"] {
            assert!(namen.iter().any(|x| x == n), "{n} fehlt in {namen:?}");
        }
        assert!(namen.iter().all(|n| !n.contains('/') && !n.contains('\\')));
        let mut text = String::new();
        zip.by_name("bericht.txt").unwrap().read_to_string(&mut text).unwrap();
        assert_eq!(text, "Hallo Ärger");
        // Der nächste Bericht in derselben Minute überschreibt nichts
        assert!(freier_name(&o, "Fehlerbericht-2026-12-15-1605").ends_with("Fehlerbericht-2026-12-15-1605-2.zip"));
        std::fs::remove_dir_all(&o).unwrap();
    }

    #[test]
    fn fehlendes_original_verhindert_den_bericht_nicht() {
        let o = ordner("ohne");
        let ziel = o.join("b.zip");
        let weg = o.join("gibtsnicht.stl");
        let h = schreiben(&Bericht { dateien: vec![("bericht.txt".into(), vec![65])], modell: None, original: Some(&weg) }, &ziel).unwrap();
        assert_eq!(h.len(), 1);
        let zip = zip::ZipArchive::new(std::fs::File::open(&ziel).unwrap()).unwrap();
        assert!(zip.file_names().any(|n| n.unwrap() == "hinweise.txt"));
        std::fs::remove_dir_all(&o).unwrap();
    }

    #[test]
    fn grosses_original_bleibt_weg_und_steht_im_bericht() {
        let o = ordner("gross");
        let original = o.join("zwerg.stl");
        std::fs::File::create(&original).unwrap().set_len(ORIGINAL_MAX + 1).unwrap();
        let ziel = o.join("b.zip");
        schreiben(&Bericht { dateien: vec![("bericht.txt".into(), "Anfang".into())], modell: None, original: Some(&original) }, &ziel).unwrap();
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&ziel).unwrap()).unwrap();
        assert!(!zip.file_names().any(|n| n.unwrap().starts_with("original-")));
        let mut text = String::new();
        zip.by_name("bericht.txt").unwrap().read_to_string(&mut text).unwrap();
        assert!(text.starts_with("Anfang") && text.contains("25 MB") && text.contains("fehlt hier"), "{text}");
        std::fs::remove_dir_all(&o).unwrap();
    }

    #[test]
    fn bild_aus_text() {
        assert_eq!(bild_lesen("data:image/png;base64,iVBORw=="), Some(vec![0x89, b'P', b'N', b'G']));
        assert_eq!(bild_lesen("data:image/png;base64,AAEC"), Some(vec![0, 1, 2]));
        assert_eq!(bild_lesen("data:,"), None);
        assert_eq!(bild_lesen("data:image/png;base64,<>"), None);
    }
}
