//! Tests mit kleinen, im Test gebauten 3MF-Dateien: lesen, als Bambu-Projekt
//! speichern und wieder einlesen.
//! Zusätzlich: Liegt in FW_TESTDATEIEN ein Ordner mit echten Dateien
//! (z. B. die Schritt-0-Dateien A, B, C), werden sie ebenfalls geprüft.

use std::io::Write;

use farb_kern::export::{self, Einstellungen};
use farb_kern::{dreimf, Modell, Quelle};

fn zip(dateien: &[(&str, &str)]) -> Vec<u8> {
    let mut puffer = std::io::Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut puffer);
        let opt = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (name, inhalt) in dateien {
            z.start_file(*name, opt).unwrap();
            z.write_all(inhalt.as_bytes()).unwrap();
        }
        z.finish().unwrap();
    }
    puffer.into_inner()
}

const RELS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>"#;

/// Tetraeder mit optionalen Zusatz-Attributen je Dreieck
fn tetraeder(id: u32, extra: [&str; 4]) -> String {
    format!(
        r#"<object id="{id}" type="model"><mesh><vertices>
<vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/><vertex x="0" y="0" z="10"/>
</vertices><triangles>
<triangle v1="0" v2="2" v3="1" {}/><triangle v1="0" v2="1" v3="3" {}/><triangle v1="1" v2="2" v3="3" {}/><triangle v1="0" v2="3" v3="2" {}/>
</triangles></mesh></object>"#,
        extra[0], extra[1], extra[2], extra[3]
    )
}

fn bambu_datei() -> Vec<u8> {
    let haupt = r#"<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p">
 <metadata name="Application">BambuStudio-02.09.01.70</metadata>
 <resources>
  <object id="2" type="model"><components>
   <component p:path="/3D/Objects/object_1.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>
   <component p:path="/3D/Objects/object_1.model" objectid="3" transform="1 0 0 0 1 0 0 0 1 0 0 20"/>
   <component p:path="/3D/Objects/object_1.model" objectid="4" transform="1 0 0 0 1 0 0 0 1 0 0 40"/>
  </components></object>
  <object id="6" type="model"><components>
   <component p:path="/3D/Objects/object_2.model" objectid="5" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/>
  </components></object>
  <object id="8" type="model"><components>
   <component p:path="/3D/Objects/object_2.model" objectid="5" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>
  </components></object>
 </resources>
 <build>
  <item objectid="2" transform="1 0 0 0 1 0 0 0 1 100 100 0" printable="1"/>
  <item objectid="6" transform="1 0 0 0 1 0 0 0 1 500 100 0" printable="1"/>
  <item objectid="8" transform="1 0 0 0 1 0 0 0 1 50 -900 0" printable="1"/>
 </build>
</model>"#;
    let teile1 = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>{}{}{}</resources><build/></model>"#,
        tetraeder(1, ["", r#"paint_color="8""#, r#"paint_color="5C""#, r#"paint_color="48883""#]),
        tetraeder(3, ["", "", "", ""]),
        tetraeder(4, ["", "", "", ""]),
    );
    let teile2 = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>{}</resources><build/></model>"#,
        tetraeder(5, ["", r#"paint_color="4""#, "", r#"paint_color="48883""#]),
    );
    let einstellungen = r#"<?xml version="1.0" encoding="UTF-8"?>
<config>
  <object id="2">
    <metadata key="name" value="Turm"/>
    <metadata key="extruder" value="3"/>
    <part id="1" subtype="normal_part"><metadata key="name" value="Sockel"/><metadata key="extruder" value="1"/></part>
    <part id="3" subtype="normal_part"><metadata key="name" value="Mitte"/></part>
    <part id="4" subtype="modifier_part"><metadata key="name" value="Modifier"/></part>
  </object>
  <object id="6"><metadata key="name" value="Spiegel"/><metadata key="extruder" value="2"/></object>
  <object id="8"><metadata key="name" value="Abseits"/></object>
  <plate>
    <metadata key="plater_id" value="1"/>
    <metadata key="plater_name" value=""/>
    <model_instance><metadata key="object_id" value="2"/><metadata key="instance_id" value="0"/></model_instance>
  </plate>
  <plate>
    <metadata key="plater_id" value="2"/>
    <metadata key="plater_name" value="Zweite"/>
    <model_instance><metadata key="object_id" value="6"/><metadata key="instance_id" value="0"/></model_instance>
  </plate>
</config>"#;
    let projekt = r##"{"filament_colour":["#FFFFFF","#C12E1F","#0A2989","#F4EE2A","#00AE42","#000000","#FF6A13","#5E43B7"],
"filament_type":["PLA","PLA","PLA","PLA","PLA","PLA","PLA","PLA"],
"filament_settings_id":["Bambu PLA Basic @BBL H2C","Bambu PLA Basic @BBL H2C","x","x","x","x","x","x"],
"printable_area":["0x0","330x0","330x320","0x320"],"printer_model":"Bambu Lab H2C"}"##;
    zip(&[
        ("_rels/.rels", RELS),
        ("3D/3dmodel.model", haupt),
        ("3D/Objects/object_1.model", &teile1),
        ("3D/Objects/object_2.model", &teile2),
        ("Metadata/model_settings.config", einstellungen),
        ("Metadata/project_settings.config", projekt),
    ])
}

#[test]
fn bambu_projekt_mit_teilen_bemalung_und_platten() {
    let m = dreimf::lesen(&bambu_datei(), "turm.3mf").unwrap();
    assert_eq!(m.quelle, Quelle::BambuProjekt);
    assert_eq!(m.filamente.len(), 8);
    assert_eq!(m.filamente[1].name, "Bambu PLA Basic");
    assert_eq!(m.bett, [330.0, 320.0]);

    // Sockel, Mitte, Spiegel, Abseits – der Modifier ist ausgeblendet
    let namen: Vec<&str> = m.teile.iter().map(|t| t.name.as_str()).collect();
    assert_eq!(namen, ["Sockel", "Mitte", "Spiegel", "Abseits"]);
    assert!(m.hinweise.iter().any(|h| h.contains("Hilfsteile")));

    // Sockel: Teil-Filament 1, bemalt mit 2, 8 und (geteilt, meist) 2
    assert_eq!(m.teile[0].filament, vec![1, 2, 8, 2]);
    // Die feine Unterteilung geht für die Anzeige an die Oberfläche (je eins auch in
    // „Spiegel“ und „Abseits“, die dasselbe Netz nutzen)
    assert_eq!(m.teile[0].bemalung.iter().filter(|b| b.as_deref().is_some_and(|t| t.len() > 2)).count(), 1);
    // Mitte: kein eigenes Filament → das des Objekts (3)
    assert_eq!(m.teile[1].filament, vec![3; 4]);
    assert_eq!(m.teile[1].positionen[0], [100.0, 100.0, 20.0]);

    // gespiegeltes Teil: Umlaufsinn umgedreht, damit die Außenseite außen bleibt
    assert_eq!(m.teile[2].dreiecke[0], [0, 1, 2]);
    assert_eq!(m.teile[2].positionen[1], [490.0, 100.0, 0.0]);
    // … deshalb gehört seine Bemalung zur umgedrehten Reihenfolge
    assert!(m.teile[2].bemalung_gespiegelt);
    assert!(!m.teile[0].bemalung_gespiegelt && !m.teile[3].bemalung_gespiegelt);

    // Platten: 1, 2 („Zweite“, 396 mm daneben) und eine für das Objekt abseits
    assert_eq!(m.platten.len(), 3);
    assert_eq!(m.platten[1].name, "Zweite");
    assert_eq!(m.platten[1].versatz, [396.0, 0.0]);
    assert_eq!(m.platten[2].name, "Außerhalb der Platten");
    assert_eq!([m.teile[0].platte, m.teile[2].platte, m.teile[3].platte], [0, 1, 2]);
}

#[test]
fn standard_3mf_farben_in_der_reihenfolge_der_datei() {
    let haupt = format!(
        r##"<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">
 <resources>
  <basematerials id="1"><base name="Weiß" displaycolor="#FFFFFFFF"/><base name="Rot" displaycolor="#C12E1FFF"/><base name="Blau" displaycolor="#0A2989FF"/></basematerials>
  <m:colorgroup id="2"><m:color color="#00AE42FF"/><m:color color="#C12E1FFF"/></m:colorgroup>
  {}
  {}
 </resources>
 <build><item objectid="3"/><item objectid="4"/></build>
</model>"##,
        // blau kommt im Netz zuerst vor, steht in der Datei aber an dritter Stelle
        tetraeder(3, [r#"pid="1" p1="2""#, r#"pid="1" p1="0""#, r#"pid="1" p1="1""#, ""])
            .replace(r#"<object id="3" type="model">"#, r#"<object id="3" type="model" pid="1" pindex="0">"#),
        tetraeder(4, [r#"pid="2" p1="0""#, r#"pid="2" p1="1""#, "", r#"pid="2" p1="0""#]),
    );
    let daten = zip(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &haupt)]);
    let m = dreimf::lesen(&daten, "c.3mf").unwrap();
    assert_eq!(m.quelle, Quelle::Standard3mf);
    let farben: Vec<String> = m.filamente.iter().map(|f| farb_kern::farbe_hex(f.farbe)).collect();
    // Dateireihenfolge, gleiche Farben zusammengelegt, „ohne Farbe“ am Ende
    assert_eq!(farben, ["#FFFFFF", "#C12E1F", "#0A2989", "#00AE42", "#C8C8C8"]);
    assert_eq!(m.filamente[4].name, "ohne Farbe");
    // Objekt 3: blau, weiß, rot, (ohne eigene Angabe → Objektfarbe weiß)
    assert_eq!(m.teile[0].filament, vec![3, 1, 2, 1]);
    // Objekt 4: grün, rot (gleiche Farbe wie das Rot aus basematerials), ohne Farbe, grün
    assert_eq!(m.teile[1].filament, vec![4, 2, 5, 4]);
}

#[test]
fn standard_3mf_ohne_farben_bekommt_grundbelegung() {
    let haupt = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>{}</resources><build><item objectid="1"/></build></model>"#,
        tetraeder(1, ["", "", "", ""])
    );
    let m = dreimf::lesen(&zip(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &haupt)]), "x.3mf").unwrap();
    assert_eq!(m.filamente.len(), farb_kern::grundfilamente().len());
    assert_eq!(m.teile[0].filament, vec![1; 4]);
}

#[test]
fn kaputte_dateien_melden_sich() {
    assert!(dreimf::lesen(b"kein zip", "x.3mf").is_err());
    let leer = zip(&[("_rels/.rels", RELS)]);
    assert!(dreimf::lesen(&leer, "x.3mf").is_err());
}

#[test]
fn echte_testdateien_falls_vorhanden() {
    let Ok(ordner) = std::env::var("FW_TESTDATEIEN") else { return };
    let mut gelesen = 0;
    for eintrag in std::fs::read_dir(ordner).unwrap() {
        let pfad = eintrag.unwrap().path();
        let endung = pfad.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
        if endung != "3mf" && endung != "stl" {
            continue;
        }
        let m = farb_kern::laden(&pfad).unwrap_or_else(|e| panic!("{}: {e}", pfad.display()));
        assert!(m.dreiecke() > 0);
        for t in &m.teile {
            assert_eq!(t.filament.len(), t.dreiecke.len());
            assert!(t.filament.iter().all(|f| *f >= 1 && (*f as usize) <= m.filamente.len()));
            assert!(t.dreiecke.iter().flatten().all(|i| (*i as usize) < t.positionen.len()));
        }
        // Bemalung als echte Dreiecke: dichte Teile bleiben dicht, Volumen bleibt
        for t in &m.teile {
            let n = farb_kern::verfeinern::verfeinern(t);
            let vorher = farb_kern::verfeinern::offene_kanten(&t.dreiecke);
            if vorher == 0 {
                assert_eq!(n.offene_kanten(), 0, "{} / {}", pfad.display(), t.name);
                let p: Vec<[f64; 3]> = t.positionen.iter().map(|p| [p[0] as f64, p[1] as f64, p[2] as f64]).collect();
                let v = farb_kern::verfeinern::volumen(&p, &t.dreiecke);
                assert!((n.volumen() - v).abs() <= v.abs() * 1e-6 + 1e-6, "{}: Volumen {} statt {v}", t.name, n.volumen());
            }
            println!("{} / {}: {} → {} Dreiecke, offen vorher {vorher}, nachher {}", pfad.display(), t.name, t.dreiecke.len(), n.dreiecke.len(), n.offene_kanten());
        }
        // als Bambu-Projekt speichern und wieder einlesen
        if m.filamente.len() <= 8 {
            let e = export::bambu_projekt(&m, Einstellungen::AusDatei)
                .unwrap_or_else(|e| panic!("{}: {e}", pfad.display()));
            let n = dreimf::lesen(&e.daten, "rundlauf.3mf").unwrap();
            gleich_nach_rundlauf(&m, &n);
            println!("{}: {} Teile, {} Dreiecke gespeichert ({} kB)", pfad.display(), n.teile.len(), n.dreiecke(), e.daten.len() / 1024);
        }
        gelesen += 1;
    }
    assert!(gelesen > 0, "FW_TESTDATEIEN enthält keine 3MF/STL");
}

// ---------------------------------------------------------------- Speichern

/// Prüft, dass ein gespeichertes Modell beim Wiedereinlesen gleich aussieht.
fn gleich_nach_rundlauf(m: &Modell, n: &Modell) {
    assert_eq!(n.quelle, Quelle::BambuProjekt);
    assert_eq!(n.teile.len(), m.teile.len(), "Zahl der Teile");
    for (k, f) in m.filamente.iter().enumerate() {
        assert_eq!(n.filamente[k].farbe, f.farbe, "Farbe von Filament {}", k + 1);
    }
    for (a, b) in m.teile.iter().zip(&n.teile) {
        assert_eq!(a.name, b.name);
        assert_eq!(a.objekt, b.objekt);
        assert_eq!(a.dreiecke, b.dreiecke, "{}: Dreiecke", a.name);
        assert_eq!(a.filament, b.filament, "{}: Filamente", a.name);
        if !a.bemalung.is_empty() {
            assert_eq!(a.bemalung, b.bemalung, "{}: Bemalung", a.name);
        }
        assert_eq!(a.bemalung_gespiegelt, b.bemalung_gespiegelt, "{}: Spiegelung", a.name);
        assert_eq!(m.platten[a.platte as usize].name, n.platten[b.platte as usize].name, "{}: Platte", a.name);
        for (p, q) in a.positionen.iter().zip(&b.positionen) {
            for k in 0..3 {
                assert!((p[k] - q[k]).abs() < 1e-3, "{}: Punkt {p:?} wurde {q:?}", a.name);
            }
        }
    }
}

fn rundlauf(m: &Modell, wahl: Einstellungen) -> (Modell, Vec<String>) {
    let e = export::bambu_projekt(m, wahl).unwrap();
    let n = dreimf::lesen(&e.daten, "rundlauf.3mf").unwrap();
    gleich_nach_rundlauf(m, &n);
    (n, e.hinweise)
}

#[test]
fn bambu_projekt_bleibt_beim_speichern_gleich() {
    let m = dreimf::lesen(&bambu_datei(), "turm.3mf").unwrap();
    let (n, hinweise) = rundlauf(&m, Einstellungen::AusDatei);
    assert_eq!(n.platten.len(), 3);
    assert_eq!(n.platten[1].name, "Zweite");
    assert_eq!(n.platten[2].versatz, m.platten[2].versatz);
    // fein bemalte Dreiecke behalten ihre Unterteilung, auch im gespiegelten Teil
    assert_eq!(n.teile[2].bemalung[3].as_deref(), Some("48883"));
    assert!(hinweise.iter().any(|h| h.contains("Hilfsteile")));
    assert!(!hinweise.iter().any(|h| h.contains("vereinfacht")));
}

#[test]
fn gemischt_gespiegeltes_objekt_wird_vereinfacht() {
    let mut m = dreimf::lesen(&bambu_datei(), "turm.3mf").unwrap();
    // „Abseits“ zum Teil des gespiegelten Objekts machen: Spiegelung passt nicht mehr für alle
    m.teile[3].objekt_nr = m.teile[2].objekt_nr;
    m.teile[3].platte = m.teile[2].platte;
    let e = export::bambu_projekt(&m, Einstellungen::AusDatei).unwrap();
    assert!(e.hinweise.iter().any(|h| h.starts_with("1 fein bemalte Dreiecke in gespiegelten")));
    let n = dreimf::lesen(&e.daten, "x.3mf").unwrap();
    let spiegel = n.teile.iter().find(|t| t.name == "Spiegel").unwrap();
    assert_eq!(spiegel.filament, m.teile[2].filament);
    assert_eq!(spiegel.bemalung[1].as_deref(), Some("4"));
    // geteiltes Dreieck: Hauptfarbe 2 ist auch die Farbe des Teils → keine eigene Bemalung mehr
    assert_eq!(spiegel.bemalung[3], None);
}

#[test]
fn standard_3mf_wird_zum_bambu_projekt() {
    let haupt = format!(
        r##"<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
 <resources>
  <basematerials id="1"><base name="Weiß" displaycolor="#FFFFFF"/><base name="Rot" displaycolor="#C12E1F"/><base name="Blau" displaycolor="#0A2989"/></basematerials>
  {}
 </resources>
 <build><item objectid="3" transform="1 0 0 0 1 0 0 0 1 5 5 5"/></build>
</model>"##,
        tetraeder(3, [r#"pid="1" p1="2""#, r#"pid="1" p1="0""#, r#"pid="1" p1="1""#, r#"pid="1" p1="0""#]),
    );
    let m = dreimf::lesen(&zip(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &haupt)]), "c.3mf").unwrap();
    assert_eq!(m.teile[0].filament, vec![3, 1, 2, 1]);
    let (n, hinweise) = rundlauf(&m, Einstellungen::Grund);
    // Grundeinstellungen mit den Farben aus der Datei auf den ersten Plätzen
    assert!(n.filamente.len() >= 3);
    assert_eq!(farb_kern::farbe_hex(n.filamente[2].farbe), "#0A2989");
    assert_eq!(n.teile[0].grund, 1);
    // Farben ohne Bambu-Filament drucken wie PLA Basic (Hinweis), Platz 1 war in den Grundeinstellungen PETG HF
    assert!(hinweise.iter().any(|h| h.contains("Einstellungen für PLA Basic")), "{hinweise:?}");
    let j: serde_json::Value = serde_json::from_str(n.projekt_einstellungen.as_ref().unwrap()).unwrap();
    assert!(j["filament_settings_id"][0].as_str().unwrap().starts_with("Bambu PLA Basic"), "{}", j["filament_settings_id"]);
    assert_eq!(j["filament_type"][0], "PLA");
}

#[test]
fn stl_wird_zum_bambu_projekt() {
    let t = "solid t\nfacet normal 0 0 1\n outer loop\n vertex 0 0 0\n vertex 10 0 0\n vertex 0 10 0\n endloop\nendfacet\n\
             facet normal 0 0 1\n outer loop\n vertex 10 0 0\n vertex 10 10 0\n vertex 0 10 0\n endloop\nendfacet\nendsolid t\n";
    let m = farb_kern::stl::lesen(t.as_bytes(), "flach.stl").unwrap();
    let (n, _) = rundlauf(&m, Einstellungen::AusDatei);
    assert_eq!(n.teile[0].name, "flach");
    // mittig auf der Platte
    assert_eq!(n.teile[0].positionen[0], [160.0, 155.0, 0.0]);
}

#[test]
fn einstellungen_fuer_anderen_drucker_werden_ersetzt() {
    let mut m = dreimf::lesen(&bambu_datei(), "turm.3mf").unwrap();
    let eigene = m.projekt_einstellungen.clone().unwrap();
    m.projekt_einstellungen = Some(eigene.replace("Bambu Lab H2C", "Bambu Lab X1 Carbon"));
    let e = export::bambu_projekt(&m, Einstellungen::AusDatei).unwrap();
    assert!(e.hinweise.iter().any(|h| h.contains("für X1 Carbon eingerichtet")), "{:?}", e.hinweise);
    // Grundeinstellungen haben viele Schlüssel, die kleine Testdatei nur wenige
    let n = dreimf::lesen(&e.daten, "x.3mf").unwrap();
    assert!(n.projekt_einstellungen.unwrap().len() > 10_000);

    m.projekt_einstellungen = Some(eigene);
    let e = export::bambu_projekt(&m, Einstellungen::AusDatei).unwrap();
    assert!(!e.hinweise.iter().any(|h| h.contains("eingerichtet")));
}

#[test]
fn fehlende_filamentplaetze_werden_ergaenzt() {
    // Projekt mit 8 Filamenten, gespeichert mit Grundeinstellungen, die weniger Plätze haben
    let grund: serde_json::Value = serde_json::from_str(farb_kern::GRUNDEINSTELLUNGEN).unwrap();
    let n = grund["filament_colour"].as_array().unwrap().len();
    let m = dreimf::lesen(&bambu_datei(), "turm.3mf").unwrap();
    assert_eq!(m.filamente.len(), 8);
    let e = export::bambu_projekt(&m, Einstellungen::Grund).unwrap();
    let wieder = dreimf::lesen(&e.daten, "x.3mf").unwrap();
    gleich_nach_rundlauf(&m, &wieder);
    if n >= 8 {
        return;
    }
    let j: serde_json::Value = serde_json::from_str(wieder.projekt_einstellungen.as_ref().unwrap()).unwrap();
    for name in farb_kern::export::filament_schluessel() {
        if let Some(liste) = j[name].as_array() {
            assert_eq!(liste.len() % 8, 0, "{name} hat {} Werte", liste.len());
            let vorher = grund[name].as_array().unwrap().len();
            assert_eq!(liste.len(), vorher / n * 8, "{name}");
        }
    }
    let index: Vec<&str> = j["filament_self_index"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    assert_eq!(index.last(), Some(&"8"));
    let duesen = grund["flush_volumes_matrix"].as_array().unwrap().len() / (n * n);
    let matrix = j["flush_volumes_matrix"].as_array().unwrap();
    assert_eq!(matrix.len(), duesen * 64);
    assert_eq!(matrix[7 * 8 + 7], "0");
    assert_ne!(matrix[7 * 8 + 6], "0");
    if let Some(zaehler) = j["filament_dev_value_count"].as_array() {
        for z in zaehler {
            assert_eq!(z.as_str().unwrap().split(',').count(), 8, "{z}");
        }
    }
}

#[test]
fn zu_viele_farben_werden_abgelehnt() {
    let mut m = dreimf::lesen(&bambu_datei(), "turm.3mf").unwrap();
    m.teile[0].filament[0] = 17;
    m.teile[0].bemalung.clear();
    let e = export::bambu_projekt(&m, Einstellungen::Grund).err().unwrap();
    assert!(e.to_string().contains("Farbe 17"), "{e}");
}

#[test]
fn neun_farben_gehen_mit_ergaenzten_plaetzen() {
    let mut m = dreimf::lesen(&bambu_datei(), "turm.3mf").unwrap();
    m.teile[0].filament[0] = 9;
    m.teile[0].bemalung.clear();
    let e = export::bambu_projekt(&m, Einstellungen::Grund).unwrap();
    let n = dreimf::lesen(&e.daten, "x.3mf").unwrap();
    assert!(n.filamente.len() >= 9, "{}", n.filamente.len());
    assert_eq!(n.teile[0].filament[0], 9);
}

#[test]
fn speichern_schreibt_datei_ohne_reste() {
    let m = dreimf::lesen(&bambu_datei(), "turm.3mf").unwrap();
    let ordner = std::env::temp_dir().join(format!("fw-test-{}", std::process::id()));
    std::fs::create_dir_all(&ordner).unwrap();
    let ziel = ordner.join("turm-farbig.3mf");
    export::speichern(&m, Einstellungen::AusDatei, &ziel).unwrap();
    let namen: Vec<_> = std::fs::read_dir(&ordner).unwrap().map(|e| e.unwrap().file_name()).collect();
    assert_eq!(namen, [std::ffi::OsString::from("turm-farbig.3mf")]);
    assert!(farb_kern::laden(&ziel).is_ok());
    std::fs::remove_dir_all(&ordner).unwrap();
}

#[test]
fn palette_belegt_platz_mit_den_einstellungen_des_filaments() {
    let haupt = format!(
        r##"<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
 <resources>
  <basematerials id="1"><base name="Weiß" displaycolor="#FFFFFF"/><base name="Rot" displaycolor="#C12E1F"/></basematerials>
  {}
 </resources>
 <build><item objectid="3" transform="1 0 0 0 1 0 0 0 1 5 5 5"/></build>
</model>"##,
        tetraeder(3, [r#"pid="1" p1="0""#, r#"pid="1" p1="0""#, r#"pid="1" p1="1""#, r#"pid="1" p1="0""#]),
    );
    let m = dreimf::lesen(&zip(&[("_rels/.rels", RELS), ("3D/3dmodel.model", &haupt)]), "c.3mf").unwrap();
    // Platz 1 ist in den Grundeinstellungen PETG HF; die Palette legt PLA Matte darauf, Platz 2 PETG HF
    let liste = [
        farb_kern::farben::Palettenfilament { platz: 1, farbe: "#DE4343".into(), name: "Bambu PLA Matte".into(), typ: "PLA".into() },
        farb_kern::farben::Palettenfilament { platz: 2, farbe: "#002E96".into(), name: "Bambu PETG HF".into(), typ: "PETG".into() },
    ];
    let m = farb_kern::farben::filamente_setzen(&m, &liste).unwrap();
    let e = export::bambu_projekt(&m, Einstellungen::Grund).unwrap();
    let n = dreimf::lesen(&e.daten, "p.3mf").unwrap();
    assert_eq!(n.filamente[0].name, "Bambu PLA Matte");
    assert_eq!(n.filamente[0].typ, "PLA");
    assert_eq!(n.filamente[0].farbe, [0xDE, 0x43, 0x43]);
    assert_eq!(n.filamente[1].name, "Bambu PETG HF");
    assert_eq!(n.filamente[1].typ, "PETG");
    assert!(!e.hinweise.iter().any(|h| h.contains("kennt Spoolpop noch keine")), "{:?}", e.hinweise);
    // Ein Filament ohne Muster in den Einstellungen gibt einen Hinweis
    let fremd = [farb_kern::farben::Palettenfilament { platz: 1, farbe: "#FFFFFF".into(), name: "Bambu ABS".into(), typ: "ABS".into() }];
    let m = farb_kern::farben::filamente_setzen(&m, &fremd).unwrap();
    let e = export::bambu_projekt(&m, Einstellungen::Grund).unwrap();
    assert!(e.hinweise.iter().any(|h| h.contains("ABS (Farbe 1)")), "{:?}", e.hinweise);
}

#[test]
fn speichern_fuer_einen_anderen_drucker() {
    let t = "solid t\nfacet normal 0 0 1\n outer loop\n vertex 0 0 0\n vertex 10 0 0\n vertex 0 10 0\n endloop\nendfacet\nendsolid t\n";
    let m = farb_kern::stl::lesen(t.as_bytes(), "flach.stl").unwrap();
    let a1 = farb_kern::drucker::finden("a1").unwrap();
    // Farbe 1 PLA Matte (Muster beim A1 vorhanden), Farbe 2 PETG HF (beim A1 noch keins)
    let liste = [
        farb_kern::farben::Palettenfilament { platz: 1, farbe: "#DE4343".into(), name: "Bambu PLA Matte".into(), typ: "PLA".into() },
        farb_kern::farben::Palettenfilament { platz: 2, farbe: "#002E96".into(), name: "Bambu PETG HF".into(), typ: "PETG".into() },
    ];
    let mut m = farb_kern::farben::filamente_setzen(&m, &liste).unwrap();
    m.teile[0].filament = vec![1, 2];
    let e = export::bambu_projekt_fuer(&m, Einstellungen::AusDatei, a1).unwrap();
    let n = dreimf::lesen(&e.daten, "a1.3mf").unwrap();
    let j: serde_json::Value = serde_json::from_str(n.projekt_einstellungen.as_ref().unwrap()).unwrap();
    assert_eq!(j["printer_model"], "Bambu Lab A1");
    assert_eq!(j["filament_settings_id"][0], "Bambu PLA Matte @BBL A1");
    assert_eq!(n.filamente[0].farbe, [0xDE, 0x43, 0x43]);
    assert!(e.hinweise.iter().any(|h| h.contains("PETG HF (Farbe 2)") && h.contains("beim A1") && h.contains("abgeleitet")), "{:?}", e.hinweise);
    // PETG HF beim A1: aus PLA Basic des A1 und dem Unterschied beim H2C abgeleitet
    assert_eq!(j["filament_settings_id"][1], "Bambu PETG HF @BBL A1");
    assert_eq!(j["filament_type"][1], "PETG");
    let pla: f64 = j["nozzle_temperature"][0].as_str().unwrap().parse().unwrap();
    let petg: f64 = j["nozzle_temperature"][1].as_str().unwrap().parse().unwrap();
    assert!(petg >= pla + 15.0, "PETG {petg} °C, PLA Matte {pla} °C");
    let platte: f64 = j["textured_plate_temp"][1].as_str().unwrap().parse().unwrap();
    assert!(platte >= 65.0, "{platte}");
    // Alle Filament-Einstellungen haben einen Block je Platz
    let plaetze = j["filament_colour"].as_array().unwrap().len();
    for name in farb_kern::export::filament_schluessel() {
        if let Some(l) = j[name].as_array() {
            assert_eq!(l.len() % plaetze, 0, "{name}");
        }
    }
}

#[test]
fn zwei_duesen_farben_nach_platz_aufteilen() {
    use farb_kern::drucker::Aufteilung;
    assert_eq!((1..=8).map(|p| Aufteilung::NachPlatz.duese(p).unwrap()).collect::<Vec<_>>(), [1, 1, 1, 1, 2, 2, 2, 2]);
    assert_eq!(Aufteilung::Getauscht.duese(5), Some(1));
    assert_eq!(Aufteilung::Abgleich.duese(1), None);
    assert_eq!(Aufteilung::Abgleich.modus(), "Auto For Match");
    // Vorgabe: nach Platz, H2C mit zwei Düsen
    let t = "solid t\nfacet normal 0 0 1\n outer loop\n vertex 0 0 0\n vertex 10 0 0\n vertex 0 10 0\n endloop\nendfacet\nendsolid t\n";
    let m = farb_kern::stl::lesen(t.as_bytes(), "flach.stl").unwrap();
    let h2c = farb_kern::drucker::finden("h2c").unwrap();
    let e = export::bambu_projekt_fuer(&m, Einstellungen::Grund, h2c).unwrap();
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(&e.daten)).unwrap();
    let mut text = String::new();
    std::io::Read::read_to_string(&mut z.by_name("Metadata/model_settings.config").unwrap(), &mut text).unwrap();
    if farb_kern::drucker::aufteilung() == Aufteilung::NachPlatz {
        assert!(text.contains(r#"key="filament_map_mode" value="Manual""#), "{text}");
        assert!(text.contains(r#"key="filament_maps" value="1 1 1 1 2 2""#), "{text}");
    }
    // Drucker mit einer Düse: wie bisher
    let a1 = farb_kern::drucker::finden("a1").unwrap();
    let e = export::bambu_projekt_fuer(&m, Einstellungen::Grund, a1).unwrap();
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(&e.daten)).unwrap();
    let mut text = String::new();
    std::io::Read::read_to_string(&mut z.by_name("Metadata/model_settings.config").unwrap(), &mut text).unwrap();
    assert!(text.contains(r#"value="Auto For Flush""#) && !text.contains("filament_maps"), "{text}");
}

#[test]
fn stuetzen_einschalten() {
    use farb_kern::export::stuetzen_eingeschaltet;
    assert_eq!(Einstellungen::aus_text("datei+stuetzen"), Einstellungen::MitStuetzen { aus_datei: true });
    assert_eq!(Einstellungen::aus_text("grund+stuetzen"), Einstellungen::MitStuetzen { aus_datei: false });
    assert_eq!(Einstellungen::aus_text("datei"), Einstellungen::AusDatei);

    let h2c = farb_kern::drucker::finden("h2c").unwrap();
    let mut m = dreimf::lesen(&bambu_datei(), "turm.3mf").unwrap();
    // Wie Bambu Studio es schreibt: mit einer Liste der Abweichungen von der Vorlage
    let mut j: serde_json::Value = serde_json::from_str(farb_kern::GRUNDEINSTELLUNGEN).unwrap();
    j["wall_loops"] = serde_json::json!("5");
    j["different_settings_to_system"] = serde_json::json!(["wall_loops", "", ""]);
    m.projekt_einstellungen = Some(j.to_string());

    let lesen = |wahl: &str| -> serde_json::Value {
        let e = export::bambu_projekt_fuer(&m, Einstellungen::aus_text(wahl), h2c).unwrap();
        let w = dreimf::lesen(&e.daten, "x.3mf").unwrap();
        let text = w.projekt_einstellungen.unwrap();
        assert_eq!(stuetzen_eingeschaltet(&text), wahl.ends_with("+stuetzen"), "{wahl}");
        serde_json::from_str(&text).unwrap()
    };
    for wahl in ["datei", "grund"] {
        lesen(wahl);
    }
    // Grundeinstellungen haben keine Abweichungs-Liste: ohne sie nimmt Bambu Studio beim Öffnen
    // den Wert der System-Vorlage, die Stützen wären wieder aus (Christians Test 18.12.)
    let j = lesen("grund+stuetzen");
    let liste = j["different_settings_to_system"].as_array().expect("Liste fehlt");
    assert_eq!(liste[0], "enable_support");
    assert_eq!(liste.len(), j["filament_colour"].as_array().unwrap().len() + 2);
    let j = lesen("datei+stuetzen");
    assert_eq!(j["wall_loops"], "5");
    assert_eq!(j["different_settings_to_system"][0], "wall_loops;enable_support");
}
