//! Die Browser-Fassung muss dieselben Befehle können wie das Windows-Programm.

use serde_json::{json, Value};
use spoolpop_web_kern::{Antwort, Kern};

const PILZ: &[u8] = include_bytes!("../../src-tauri/beispiel/Pilz.stl");
const PROGRAMM: &str = include_str!("../../src-tauri/src/main.rs");

/// Macht der Browser selbst (Dateien, Sicherung, Weitergeben), siehe src/web/kern.ts
const IM_BROWSER: [&str; 11] = [
    "startdatei", "neuer_ort", "speichern", "in_bambu_oeffnen", "im_ordner_zeigen", "beispiel_ablegen",
    "sicherung_schreiben", "sicherung_finden", "sicherung_loeschen", "fehlerbericht_schreiben", "quelle_setzen",
];

fn bytes(a: Antwort) -> Vec<u8> {
    match a {
        Antwort::Bytes(b) => b,
        Antwort::Json(j) => panic!("Bytes erwartet, kam {}", String::from_utf8_lossy(&j)),
    }
}

fn info(b: &[u8]) -> Value {
    let n = u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize;
    serde_json::from_slice(&b[8..8 + n]).unwrap()
}

fn mit_pilz() -> Kern {
    let mut k = Kern::default();
    bytes(k.rufen("modell_laden", &json!({ "pfad": "Pilz.stl" }), PILZ).unwrap());
    k
}

#[test]
fn alle_befehle_des_programms_sind_da() {
    let liste = PROGRAMM.split("tauri::generate_handler![").nth(1).unwrap().split("$($extra)").next().unwrap();
    let befehle: Vec<&str> = liste.split(',').map(str::trim).filter(|b| !b.is_empty()).collect();
    assert!(befehle.len() > 40, "{befehle:?}");
    let mut k = mit_pilz();
    for b in befehle.iter().filter(|b| !IM_BROWSER.contains(b)) {
        if let Err(e) = k.rufen(b, &json!({ "objekte": [], "platte": 0 }), &[]) {
            assert!(!e.contains("Unbekannter Befehl"), "{e}");
        }
    }
    assert!(k.rufen("gibt_es_nicht", &json!({}), &[]).is_err());
    assert!(k.rufen("objekt_gibt_es_nicht", &json!({ "objekte": [], "platte": 0 }), &[]).is_err());
}

#[test]
fn drehen_zuruecknehmen_und_packen() {
    let mut k = mit_pilz();
    let stand = |k: &mut Kern| {
        let kippen = json!({ "objekte": [0], "platte": 0, "matrix": [[1.0, 0.0, 0.0], [0.0, 0.0, -1.0], [0.0, 1.0, 0.0]] });
        info(&bytes(k.rufen("objekt_drehen", &kippen, &[]).unwrap()))
    };
    let i = stand(&mut k);
    assert_eq!(i["stand"], 1);
    assert!(i["bericht"]["masse"][2].as_f64().unwrap() > 1.0);
    k.rufen("stand_aktivieren", &json!({ "stand": 0 }), &[]).unwrap();
    assert_eq!(stand(&mut k)["stand"], 2);
    assert!(k.rufen("stand_aktivieren", &json!({ "stand": 9 }), &[]).is_err());

    let packung = bytes(k.rufen("projekt_packen", &json!({ "einstellungen": "datei" }), &[]).unwrap());
    let i = info(&packung);
    assert_eq!(i["name"], "Pilz-farbig.3mf");
    let n = u32::from_le_bytes(packung[4..8].try_into().unwrap()) as usize;
    // Die gepackte Datei lässt sich wieder öffnen und ist gleich groß
    let m = farb_kern::laden_daten("Pilz-farbig.3mf", &packung[8 + n..], &[]).unwrap();
    assert_eq!(m.dreiecke(), farb_kern::laden_daten("Pilz.stl", PILZ, &[]).unwrap().dreiecke());
}

#[test]
fn alte_staende_fallen_weg() {
    let mut k = mit_pilz();
    for _ in 0..12 {
        k.rufen("objekt_verschieben", &json!({ "objekte": [0], "platte": 0, "dx": 1.0, "dy": 0.0, "dz": null }), &[]).unwrap();
    }
    assert!(k.rufen("stand_aktivieren", &json!({ "stand": 2 }), &[]).is_err());
    assert!(k.rufen("stand_aktivieren", &json!({ "stand": 3 }), &[]).is_ok());
}

#[test]
fn ohne_modell_kommt_eine_meldung() {
    let mut k = Kern::default();
    assert_eq!(k.rufen("scan_befund", &json!({}), &[]).unwrap_err(), "Es ist kein Modell geöffnet.");
    assert!(k.rufen("modell_laden", &json!({ "pfad": "x.stl" }), b"kaputt").is_err());
}
