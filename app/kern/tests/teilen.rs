//! Teilen am bemalten Würfel mit Zylinder aus Schritt 3 (selbst gebaut und in der
//! Farb-Werkstatt bemalt): Pinselstriche, ein Ring um den Zylinder, ein Strich um drei
//! Würfelseiten, Punkte. Jede Farbfläche wird einmal abgetrennt; alle Stücke müssen
//! dicht sein und zusammen so viel Volumen haben wie vorher (ohne Stifte), und mit
//! Stiften müssen alle Stücke dicht bleiben.

use std::path::Path;

use farb_kern::teilen::{farbflaechen, nach_farbe_teilen, Auftrag, EINLAGE_TIEFE, STIFT_SPIEL};
use farb_kern::verfeinern;

#[test]
fn jede_farbflaeche_laesst_sich_abtrennen() {
    let pfad = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/daten/wuerfel_zylinder_bemalt.3mf");
    let modell = farb_kern::laden(&pfad).expect("Testdatei");
    let teil = &modell.teile[0];
    let netz = verfeinern::verfeinern(teil);
    assert_eq!(netz.offene_kanten(), 0);
    let vorher = netz.volumen();

    let flaechen = farbflaechen(teil);
    assert!(flaechen.len() >= 8, "{} Farbflächen", flaechen.len());
    let mut einlagen = 0;
    let mut stifte = 0;
    for f in &flaechen {
        if f.flaeche < 0.5 {
            continue; // Krümel (Mini-Insel), dafür gibt es das Prüfwerkzeug
        }
        let a = Auftrag { teil: 0, dreieck: f.dreieck, punkt: f.punkt, einlage_tiefe: EINLAGE_TIEFE, stifte: false, spiel: STIFT_SPIEL };
        let (neu, b) = nach_farbe_teilen(&modell, &a).unwrap_or_else(|e| panic!("Farbe {} ({} mm²): {e}", f.farbe, f.flaeche));
        assert_eq!(b.farbe, f.farbe);
        assert!(neu.teile.len() >= modell.teile.len() + 1);
        let mut summe = 0.0;
        for t in &neu.teile[..neu.teile.len() - (modell.teile.len() - 1)] {
            let n = verfeinern::verfeinern(t);
            assert_eq!(n.offene_kanten(), 0, "Farbe {} ({} mm²): {} nicht dicht", f.farbe, f.flaeche, t.name);
            assert!(n.volumen() > 0.0);
            summe += n.volumen();
        }
        // Einlagen: Stück und Tasche heben sich auf, das Volumen bleibt gleich
        assert!((summe - vorher).abs() < 1e-3 * vorher, "Farbe {} ({} mm²): {summe} statt {vorher}", f.farbe, f.flaeche);
        einlagen += b.einlagen;

        // Mit Stiften: alle Stücke (auch die Stifte) bleiben dicht
        let a = Auftrag { stifte: true, ..a };
        let (neu, b) = nach_farbe_teilen(&modell, &a).unwrap_or_else(|e| panic!("mit Stiften, Farbe {} ({} mm²): {e}", f.farbe, f.flaeche));
        for t in &neu.teile {
            let n = verfeinern::verfeinern(t);
            assert_eq!(n.offene_kanten(), 0, "mit Stiften, Farbe {}: {} nicht dicht", f.farbe, t.name);
            assert!(n.volumen() > 0.0);
        }
        stifte += b.stifte;
    }
    assert!(einlagen >= 3, "Pinselstriche und Punkte werden Einlagen");
    assert!(stifte >= 1, "mindestens ein Stift (Ring um den Zylinder)");
}
