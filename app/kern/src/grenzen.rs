//! Schutz vor präparierten Dateien.
//!
//! Modelldateien kommen oft aus dem Internet. Dieses Modul sorgt dafür, dass eine absichtlich
//! kaputte Datei eine Meldung bringt, statt das Programm abstürzen oder einfrieren zu lassen:
//! - Verweise auf andere Dateien gelten nur im Ordner des Modells und darunter.
//! - Größen und Anzahlen werden geprüft, bevor Speicher angefordert wird.
//!
//! Die Grenzen liegen weit über echten Modellen (größtes Prüfmodell: 3,1 Mio. Dreiecke).

use std::cell::Cell;
use std::io::Read;
use std::path::{Path, PathBuf};

use crate::{format_fehler, Fehler};

/// Größte Modelldatei (eine binäre STL mit 20 Mio. Dreiecken passt gerade hinein)
pub const DATEI_MAX: u64 = 1 << 30;
/// Größter Eintrag eines ZIP-Archivs (auch 3MF), entpackt
pub const EINTRAG_MAX: u64 = 1 << 30;
/// Alle gelesenen Einträge eines Archivs zusammen, entpackt; auch: alle Dateien neben dem Modell
pub const ENTPACKT_MAX: u64 = 4 << 30;
/// Einstellungsdateien in einem 3MF (echte haben unter 1 MB)
pub const EINSTELLUNGEN_MAX: u64 = 64 << 20;
pub const DREIECKE_MAX: u64 = 20_000_000;
pub const PUNKTE_MAX: u64 = 60_000_000;
pub const PLATTEN_MAX: usize = 1_000;
/// Bauteile, Komponenten, Knoten und Teilnetze zusammen
pub const KOMPONENTEN_MAX: u64 = 100_000;
/// Zeichen Bemalung zusammen (ein Zeichen kann ein Teildreieck sein)
pub const BEMALUNG_MAX: u64 = 60_000_000;
/// Bildpunkte aller Texturen zusammen
pub const BILDPUNKTE_MAX: u64 = 512 << 20;
/// Bytes aller Bilddateien zusammen, auch wenn viele Bilder denselben Bereich nutzen
pub const BILDDATEN_MAX: u64 = 1 << 30;
/// Zahlen aus glTF-Accessoren zusammen; wer einen mehrfach nutzt, zahlt jedes Mal
pub const ZAHLEN_MAX: u64 = 600_000_000;
/// Dateien, auf die ein Modell verweisen darf
const VERWEISE_MAX: u32 = 2_000;
/// Speicher, den die Bäume aller Modelldateien eines 3MF höchstens brauchen dürfen (reicht für
/// etwa 11 Mio. Dreiecke)
const XML_SPEICHER_MAX: u64 = 6 << 30;
/// Vergleiche des XML-Lesers zwischen Attributen und zwischen Namensräumen
const XML_ATTRIBUTE_MAX: u64 = 4_000_000_000;
const XML_NAMENSRAEUME_MAX: u64 = 2_000_000_000;
/// Einträge in einer JSON-Datei
const JSON_EINTRAEGE_MAX: usize = 5_000_000;
/// Größte Koordinate in mm. Weiter draußen ist f32 ohnehin gröber als jedes Modell.
const KOORDINATE_MAX: f32 = 1e12;

pub(crate) fn zu_gross(was: &str) -> Fehler {
    Fehler::NichtUnterstuetzt(format!("Spoolpop öffnet diese Datei nicht: {was}. Sie ist zu groß oder absichtlich beschädigt."))
}

/// Namen aus der Datei auf eine Länge bringen, die in Meldungen und Listen passt
pub(crate) fn kurz(text: &str) -> String {
    const LAENGE: usize = 200;
    match text.char_indices().nth(LAENGE) {
        Some((i, _)) => format!("{}…", &text[..i]),
        None => text.to_string(),
    }
}

pub(crate) fn koordinate_ok(p: [f32; 3]) -> bool {
    p.iter().all(|x| x.abs() <= KOORDINATE_MAX) // NaN ist nie kleiner
}

// ---------------------------------------------------------------- Dateien lesen

const VORSCHUSS_MAX: u64 = 256 << 20;

/// Liest höchstens `max` Bytes. `angegeben` ist die Größe laut Verzeichnis; ihr wird nicht vertraut.
pub(crate) fn begrenzt_lesen(quelle: impl Read, angegeben: u64, max: u64) -> Result<Vec<u8>, Fehler> {
    let fehler = || zu_gross("ausgepackt nimmt ihr Inhalt zu viel Speicher ein");
    if angegeben > max {
        return Err(fehler());
    }
    // Gleich passend holen: beim Wachsen in Sprüngen läge der Inhalt zwischendurch doppelt da.
    // Eine gelogene Angabe kostet höchstens diesen Vorschuss.
    let mut daten = Vec::with_capacity(angegeben.min(VORSCHUSS_MAX) as usize);
    quelle.take(max + 1).read_to_end(&mut daten).map_err(Fehler::Datei)?;
    if daten.len() as u64 > max {
        return Err(fehler());
    }
    Ok(daten)
}

/// Für Daten, die schon im Speicher liegen
pub(crate) fn groesse_pruefen(daten: &[u8]) -> Result<&[u8], Fehler> {
    if daten.len() as u64 > DATEI_MAX {
        return Err(zu_gross(&format!("die Datei ist größer als {} MB", DATEI_MAX >> 20)));
    }
    Ok(daten)
}

fn datei_bis(pfad: &Path, max: u64) -> Result<Vec<u8>, Fehler> {
    // Erst nachsehen, dann öffnen: Geräte und Leitungen (Pipes) würden beim Öffnen warten
    let info = std::fs::metadata(pfad).map_err(Fehler::Datei)?;
    if !info.is_file() {
        return Err(format_fehler("das ist keine Datei"));
    }
    if info.len() > max {
        return Err(zu_gross(&format!("die Datei ist größer als {} MB", max >> 20)));
    }
    begrenzt_lesen(std::fs::File::open(pfad).map_err(Fehler::Datei)?, info.len(), max)
}

/// Liest die Modelldatei selbst
pub(crate) fn datei_lesen(pfad: &Path) -> Result<Vec<u8>, Fehler> {
    datei_bis(pfad, DATEI_MAX)
}

/// Was beim Nachladen und Entpacken noch übrig ist
pub(crate) struct Vorrat {
    bytes: Cell<u64>,
    zugriffe: Cell<u32>,
    ueberzogen: Cell<bool>,
}

impl Vorrat {
    pub(crate) fn neu() -> Self {
        Vorrat { bytes: Cell::new(ENTPACKT_MAX), zugriffe: Cell::new(VERWEISE_MAX), ueberzogen: Cell::new(false) }
    }

    /// Größter Inhalt, der noch gelesen werden darf
    pub(crate) fn rest(&self) -> u64 {
        self.bytes.get().min(EINTRAG_MAX)
    }

    pub(crate) fn verbrauchen(&self, bytes: usize) {
        self.bytes.set(self.bytes.get().saturating_sub(bytes as u64));
    }

    /// Holt eine Datei, auf die das Modell verweist. Ist der Vorrat leer, bricht `pruefen` das Laden ab.
    pub(crate) fn holen(&self, lesen: impl FnOnce(u64) -> Result<Vec<u8>, Fehler>) -> Option<Vec<u8>> {
        if self.ueberzogen.get() || self.zugriffe.get() == 0 {
            self.ueberzogen.set(true);
            return None;
        }
        self.zugriffe.set(self.zugriffe.get() - 1);
        match lesen(self.rest()) {
            Ok(d) => {
                self.verbrauchen(d.len());
                Some(d)
            }
            Err(Fehler::NichtUnterstuetzt(_)) => {
                self.ueberzogen.set(true);
                None
            }
            Err(_) => None,
        }
    }

    pub(crate) fn pruefen(&self) -> Result<(), Fehler> {
        if self.ueberzogen.get() {
            return Err(zu_gross("sie verweist auf zu viele oder zu große Dateien"));
        }
        Ok(())
    }
}

// ---------------------------------------------------------------- Verweise

/// Namen, hinter denen Windows Geräte statt Dateien sieht, auch mit Endung („NUL.png“)
fn geraetename(teil: &str) -> bool {
    let stamm = teil.split('.').next().unwrap_or("").trim_end().to_uppercase();
    if matches!(stamm.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CLOCK$" | "CONIN$" | "CONOUT$") {
        return true;
    }
    let Some(rest) = stamm.strip_prefix("COM").or_else(|| stamm.strip_prefix("LPT")) else { return false };
    let mut z = rest.chars();
    matches!((z.next(), z.next()), (Some('0'..='9' | '¹' | '²' | '³'), None))
}

/// Zerlegt einen Verweis in seine Ordner und den Dateinamen. `None`, wenn er aus dem Ordner des
/// Modells hinausführen könnte: absolute Pfade, Laufwerke, Netzwerkpfade, „..“, Geräte.
/// Greift auf keine Datei zu. Prozent-Zeichen müssen vorher entschlüsselt sein.
pub(crate) fn verweis_teile(name: &str) -> Option<Vec<&str>> {
    // „:“ steht für Laufwerke, Adressen (http:) und Nebeninhalte von Dateien
    if name.starts_with(['/', '\\']) || name.contains(':') || name.chars().any(char::is_control) {
        return None;
    }
    let teile: Vec<&str> = name.split(['/', '\\']).filter(|t| !t.is_empty() && *t != ".").collect();
    // Windows lässt Punkte und Leerzeichen am Ende weg, „.. “ wäre also „..“
    let gefaehrlich = |t: &&str| t.trim_end_matches(['.', ' ']).is_empty() || geraetename(t);
    if teile.is_empty() || teile.iter().any(gefaehrlich) {
        return None;
    }
    Some(teile)
}

/// Voller Pfad zu einem Verweis. Verknüpfungen (Symlinks, Junctions) unterhalb des Modellordners
/// gelten nicht, sie könnten hinausführen.
fn verweis_pfad(ordner: &Path, name: &str) -> Option<PathBuf> {
    let mut pfad = ordner.to_path_buf();
    for t in verweis_teile(name)? {
        pfad.push(t);
        if std::fs::symlink_metadata(&pfad).ok()?.file_type().is_symlink() {
            return None;
        }
    }
    Some(pfad)
}

/// Liest eine Datei neben dem Modell
pub(crate) fn verweis_lesen(ordner: &Path, name: &str, vorrat: &Vorrat) -> Option<Vec<u8>> {
    vorrat.holen(|max| {
        let pfad = verweis_pfad(ordner, name).ok_or_else(|| format_fehler("Verweis ungültig"))?;
        datei_bis(&pfad, max)
    })
}

// ---------------------------------------------------------------- Anzahlen

/// Zählt mit, was ein Modell zusammen ergibt. Kopien zählen jedes Mal: ein paar hundert Bytes
/// können über verschachtelte Kopien Milliarden Dreiecke beschreiben.
#[derive(Default)]
pub(crate) struct Zaehler {
    dreiecke: Cell<u64>,
    punkte: Cell<u64>,
    komponenten: Cell<u64>,
    bemalung: Cell<u64>,
    zahlen: Cell<u64>,
    xml_speicher: Cell<u64>,
    xml_attribute: Cell<u64>,
    xml_namensraeume: Cell<u64>,
}

impl Zaehler {
    fn dazu(feld: &Cell<u64>, n: u64, max: u64, was: &str) -> Result<(), Fehler> {
        let summe = feld.get().saturating_add(n);
        feld.set(summe);
        if summe > max {
            return Err(zu_gross(was));
        }
        Ok(())
    }

    pub(crate) fn dreiecke(&self, n: usize) -> Result<(), Fehler> {
        Self::dazu(&self.dreiecke, n as u64, DREIECKE_MAX, "sie hat mehr als 20 Millionen Dreiecke")
    }

    pub(crate) fn punkte(&self, n: usize) -> Result<(), Fehler> {
        Self::dazu(&self.punkte, n as u64, PUNKTE_MAX, "sie hat mehr als 60 Millionen Punkte")
    }

    pub(crate) fn komponenten(&self, n: usize) -> Result<(), Fehler> {
        Self::dazu(&self.komponenten, n as u64, KOMPONENTEN_MAX, "sie besteht aus mehr als 100.000 Einzelteilen")
    }

    pub(crate) fn bemalung(&self, n: usize) -> Result<(), Fehler> {
        Self::dazu(&self.bemalung, n as u64, BEMALUNG_MAX, "ihre Bemalung ist zu fein unterteilt")
    }

    pub(crate) fn zahlen(&self, n: usize) -> Result<(), Fehler> {
        Self::dazu(&self.zahlen, n as u64, ZAHLEN_MAX, "sie hat zu viele Punkte")
    }
}

// ---------------------------------------------------------------- XML und JSON

/// Schätzt vor dem Lesen, was eine XML-Datei an Speicher und Zeit kostet.
/// `<a/>` belegt 4 Bytes in der Datei, aber rund 160 im Speicher.
/// Mehrere Dateien mit demselben Zähler teilen sich die Grenze.
pub(crate) fn xml_pruefen(text: &str, zaehler: &Zaehler) -> Result<(), Fehler> {
    const KNOTEN: u64 = 160; // Element und der Text dahinter
    const ATTRIBUT: u64 = 60;
    let (mut knoten, mut attribute, mut quadrate, mut im_knoten) = (0u64, 0u64, 0u64, 0u64);
    for b in text.bytes() {
        match b {
            // „<“ darf in Attributen nicht vorkommen, trennt also sicher die Elemente
            b'<' => {
                knoten += 1;
                quadrate = quadrate.saturating_add(im_knoten * im_knoten);
                im_knoten = 0;
            }
            b'=' => {
                attribute += 1;
                im_knoten += 1;
            }
            _ => {}
        }
    }
    quadrate = quadrate.saturating_add(im_knoten * im_knoten);
    Zaehler::dazu(&zaehler.xml_speicher, knoten * KNOTEN + attribute * ATTRIBUT, XML_SPEICHER_MAX, "sie hat zu viele Einträge")?;
    // Der XML-Leser vergleicht die Attribute eines Elements paarweise und sucht Namensräume der Reihe nach
    let namensraeume = text.matches("xmlns").count() as u64;
    let unsinnig = "ihr Aufbau ist unsinnig verschachtelt";
    Zaehler::dazu(&zaehler.xml_attribute, quadrate, XML_ATTRIBUTE_MAX, unsinnig)?;
    Zaehler::dazu(&zaehler.xml_namensraeume, namensraeume * knoten, XML_NAMENSRAEUME_MAX, unsinnig)
}

/// Wie `xml_pruefen` für JSON: `0,` belegt 2 Bytes in der Datei, aber 32 im Speicher.
pub(crate) fn json_pruefen(daten: &[u8]) -> Result<(), Fehler> {
    if daten.iter().filter(|b| matches!(b, b',' | b'[' | b'{')).count() > JSON_EINTRAEGE_MAX {
        return Err(zu_gross("ihr Inhaltsverzeichnis hat zu viele Einträge"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verweise_nur_im_modellordner() {
        for gut in ["fell.jpg", "textures/fell.jpg", "textures\\fell.jpg", "./a//b.png", "Mein Bild (1).png", "a..b.png", "comic.png", "com10.png", "Größe.png"] {
            assert!(verweis_teile(gut).is_some(), "{gut}");
        }
        for schlecht in [
            "", ".", "..", "/etc/passwd", "\\Windows\\x.png", "C:\\x.png", "C:x.png", "c:/x.png", "//server/teil/x.png", "\\\\server\\teil\\x.png",
            "\\\\?\\C:\\x.png", "\\\\.\\pipe\\x", "/\\server/x", "../x.png", "a/../../x.png", "a\\..\\x.png", ".. /x.png", "a/.../x.png",
            "http://server/x.png", "file:///x.png", "bild.png:geheim", "NUL", "con.png", "a/aux.mtl", "COM1", "lpt9.txt", "com¹.png", "x\0.png", "CON /x",
        ] {
            assert!(verweis_teile(schlecht).is_none(), "{schlecht:?}");
        }
    }

    #[test]
    fn lesen_hoert_an_der_grenze_auf() {
        assert_eq!(begrenzt_lesen(&[1u8; 10][..], 10, 10).unwrap().len(), 10);
        assert!(begrenzt_lesen(&[1u8; 11][..], 11, 10).is_err());
        // Angabe im Verzeichnis gelogen, Inhalt endlos
        assert!(begrenzt_lesen(std::io::repeat(0), 5, 1 << 20).is_err());
    }

    #[test]
    fn vorrat_gilt_fuer_alle_zusammen() {
        let v = Vorrat::neu();
        for _ in 0..VERWEISE_MAX {
            assert!(v.holen(|_| Ok(vec![0])).is_some());
        }
        assert!(v.pruefen().is_ok());
        assert!(v.holen(|_| Ok(vec![0])).is_none());
        assert!(v.pruefen().is_err());

        let v = Vorrat::neu();
        v.verbrauchen(ENTPACKT_MAX as usize - 3);
        assert_eq!(v.rest(), 3);
        assert!(v.holen(|max| begrenzt_lesen(&[0u8; 4][..], 4, max)).is_none());
        assert!(v.pruefen().is_err());
    }

    #[test]
    fn xml_und_json_werden_geschaetzt() {
        assert!(xml_pruefen("<a b=\"1\"/>", &Zaehler::default()).is_ok());
        assert!(xml_pruefen(&"<a/>".repeat(41_000_000), &Zaehler::default()).is_err());
        let attribute: String = (0..70_000).map(|i| format!(" a{i}=\"\"")).collect();
        assert!(xml_pruefen(&format!("<a{attribute}/>"), &Zaehler::default()).is_err());
        let raeume: String = (0..50_000).map(|i| format!("<a xmlns:n{i}=\"{i}\"/>")).collect();
        assert!(xml_pruefen(&raeume, &Zaehler::default()).is_err());
        assert!(json_pruefen(b"[0,1]").is_ok());
        assert!(json_pruefen(&b"0,".repeat(5_000_001)).is_err());
    }

    #[test]
    fn koordinaten() {
        assert!(koordinate_ok([0.0, -3000.0, 5e9]));
        for schlecht in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY, 1e30] {
            assert!(!koordinate_ok([0.0, schlecht, 0.0]));
        }
    }

    #[test]
    fn lange_namen_werden_gekuerzt() {
        assert_eq!(kurz("Größe"), "Größe");
        assert_eq!(kurz(&"ö".repeat(1000)).chars().count(), 201);
    }
}
