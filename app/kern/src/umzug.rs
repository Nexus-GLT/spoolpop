//! Umzug des Arbeitsordners (0.9.13): aus Dokumente\Tintiq wird Dokumente\Spoolpop.

use std::fs;
use std::io;
use std::path::Path;

/// Was aus dem alten Ordner geworden ist
#[derive(Debug, PartialEq, Eq)]
pub enum Umzug {
    /// Nichts zu tun: den neuen Ordner gibt es schon, oder es gab nie einen alten
    Unnoetig,
    Umbenannt,
    /// Umbenennen ging nicht (z. B. eine Datei daraus ist noch offen): kopiert, der alte Ordner steht noch
    Kopiert,
}

/// Benennt `alt` in `neu` um; klappt das nicht, wird kopiert und `alt` bleibt stehen.
pub fn umziehen(alt: &Path, neu: &Path) -> io::Result<Umzug> {
    if neu.exists() || !alt.is_dir() {
        return Ok(Umzug::Unnoetig);
    }
    if fs::rename(alt, neu).is_ok() {
        return Ok(Umzug::Umbenannt);
    }
    kopieren_und_einsetzen(alt, neu)?;
    Ok(Umzug::Kopiert)
}

/// Erst in einen Nebenordner kopieren, dann umbenennen: bricht es mittendrin ab, gibt es `neu` noch
/// nicht, und beim nächsten Start klappt es vielleicht.
fn kopieren_und_einsetzen(alt: &Path, neu: &Path) -> io::Result<()> {
    let mut name = neu.file_name().unwrap_or_default().to_os_string();
    name.push("-umzug");
    let halb = neu.with_file_name(name);
    if halb.exists() {
        fs::remove_dir_all(&halb)?;
    }
    let r = ordner_kopieren(alt, &halb).and_then(|()| fs::rename(&halb, neu));
    if r.is_err() {
        let _ = fs::remove_dir_all(&halb);
    }
    r
}

fn ordner_kopieren(von: &Path, nach: &Path) -> io::Result<()> {
    fs::create_dir_all(nach)?;
    for e in fs::read_dir(von)? {
        let e = e?;
        let ziel = nach.join(e.file_name());
        if e.file_type()?.is_dir() {
            ordner_kopieren(&e.path(), &ziel)?;
        } else {
            fs::copy(e.path(), &ziel)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn dokumente(name: &str) -> PathBuf {
        let o = std::env::temp_dir().join(format!("spoolpop-umzug-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&o);
        fs::create_dir_all(o.join("Tintiq/Sicherung")).unwrap();
        fs::write(o.join("Tintiq/Sicherung/Pilz.3mf"), b"pilz").unwrap();
        fs::write(o.join("Tintiq/Hase.3mf"), b"hase").unwrap();
        o
    }

    #[test]
    fn alter_ordner_wird_umbenannt() {
        let o = dokumente("um");
        assert_eq!(umziehen(&o.join("Tintiq"), &o.join("Spoolpop")).unwrap(), Umzug::Umbenannt);
        assert!(!o.join("Tintiq").exists());
        assert_eq!(fs::read(o.join("Spoolpop/Sicherung/Pilz.3mf")).unwrap(), b"pilz");
        // beim nächsten Start ist nichts mehr zu tun
        assert_eq!(umziehen(&o.join("Tintiq"), &o.join("Spoolpop")).unwrap(), Umzug::Unnoetig);
        fs::remove_dir_all(o).unwrap();
    }

    #[test]
    fn vorhandener_neuer_ordner_bleibt_unberuehrt() {
        let o = dokumente("da");
        fs::create_dir_all(o.join("Spoolpop")).unwrap();
        assert_eq!(umziehen(&o.join("Tintiq"), &o.join("Spoolpop")).unwrap(), Umzug::Unnoetig);
        assert!(o.join("Tintiq/Hase.3mf").is_file());
        assert!(!o.join("Spoolpop/Hase.3mf").exists());
        fs::remove_dir_all(o).unwrap();
    }

    #[test]
    fn kopie_laesst_den_alten_ordner_stehen() {
        let o = dokumente("kopie");
        kopieren_und_einsetzen(&o.join("Tintiq"), &o.join("Spoolpop")).unwrap();
        for d in ["Sicherung/Pilz.3mf", "Hase.3mf"] {
            assert!(o.join("Tintiq").join(d).is_file() && o.join("Spoolpop").join(d).is_file(), "{d}");
        }
        assert!(!o.join("Spoolpop-umzug").exists());
        fs::remove_dir_all(o).unwrap();
    }
}
