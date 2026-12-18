//! Schneiden am bemalten Würfel mit Zylinder aus Schritt 3: viele Ebenen (waagerecht,
//! senkrecht, schräg) quer durch das Modell. Alle Stücke müssen dicht sein, zusammen so
//! viel Volumen haben wie vorher (ohne Stifte), und mit Stiften dicht bleiben.

use std::path::Path;

use farb_kern::schneiden::{an_ebene_schneiden, Auftrag};
use farb_kern::teilen::STIFT_SPIEL;
use farb_kern::verfeinern;

#[test]
fn viele_ebenen_durch_wuerfel_und_zylinder() {
    let pfad = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/daten/wuerfel_zylinder_bemalt.3mf");
    let modell = farb_kern::laden(&pfad).expect("Testdatei");
    let netz = verfeinern::verfeinern(&modell.teile[0]);
    assert_eq!(netz.offene_kanten(), 0);
    let vorher = netz.volumen();
    let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
    for p in &netz.punkte {
        for k in 0..3 {
            lo[k] = lo[k].min(p[k]);
            hi[k] = hi[k].max(p[k]);
        }
    }
    let mitte: [f64; 3] = std::array::from_fn(|k| (lo[k] + hi[k]) / 2.0);
    let normalen: [[f64; 3]; 6] = [[0.0, 0.0, 1.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.3, 0.2, 1.0], [1.0, -0.7, 0.4], [-0.2, 1.0, 0.9]];
    let mut schnitte = 0;
    let mut stifte = 0;
    for n in normalen {
        let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
        let n1 = n.map(|x| x / l);
        // Ausdehnung des Modells entlang der Normale
        let ausdehnung: f64 = (0..3).map(|k| (hi[k] - lo[k]) * n1[k].abs()).sum::<f64>() / 2.0;
        for i in 1..12 {
            let d = -ausdehnung + 2.0 * ausdehnung * i as f64 / 12.0 + 0.37;
            let punkt: [f64; 3] = std::array::from_fn(|k| mitte[k] + n1[k] * d);
            let a = Auftrag { teil: 0, punkt, normale: n, stifte: false, spiel: STIFT_SPIEL, nur_hier: false };
            let Ok((neu, b)) = an_ebene_schneiden(&modell, &a) else { continue };
            schnitte += 1;
            let mut summe = 0.0;
            for t in &neu.teile {
                let nt = verfeinern::verfeinern(t);
                assert_eq!(nt.offene_kanten(), 0, "Ebene {n:?} bei {d:.1}: {} nicht dicht", t.name);
                assert!(nt.volumen() > 0.0);
                summe += nt.volumen();
            }
            assert!((summe - vorher).abs() < 1e-3 * vorher, "Ebene {n:?} bei {d:.1}: {summe} statt {vorher}");
            assert_eq!(b.stuecke.len(), neu.teile.len());

            let a = Auftrag { stifte: true, ..a };
            let (neu, b) = an_ebene_schneiden(&modell, &a).unwrap_or_else(|e| panic!("mit Stiften, Ebene {n:?} bei {d:.1}: {e}"));
            for t in &neu.teile {
                let nt = verfeinern::verfeinern(t);
                assert_eq!(nt.offene_kanten(), 0, "mit Stiften, Ebene {n:?} bei {d:.1}: {} nicht dicht", t.name);
                assert!(nt.volumen() > 0.0);
            }
            stifte += b.stifte;
        }
    }
    assert!(schnitte >= 50, "nur {schnitte} Schnitte");
    assert!(stifte >= 40, "nur {stifte} Stifte");
}
