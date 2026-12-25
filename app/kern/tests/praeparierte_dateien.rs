//! Absichtlich kaputte Dateien: jede muss schnell eine verständliche Meldung bringen,
//! statt das Programm abstürzen oder hängen zu lassen.

use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use farb_kern::{Fehler, Modell};
use zip::write::SimpleFileOptions;

const HOECHSTENS: Duration = Duration::from_secs(10);

/// Eigener Ordner je Test, wird am Ende gelöscht
struct Ordner(PathBuf);

impl Ordner {
    fn neu(name: &str) -> Self {
        let o = std::env::temp_dir().join(format!("spoolpop-praep-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&o);
        std::fs::create_dir_all(&o).unwrap();
        Ordner(o)
    }

    fn datei(&self, name: &str, inhalt: impl AsRef<[u8]>) -> PathBuf {
        let p = self.0.join(name);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, inhalt).unwrap();
        p
    }
}

impl Drop for Ordner {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn laden(pfad: &Path) -> Result<Modell, Fehler> {
    let start = Instant::now();
    let r = farb_kern::laden(pfad);
    assert!(start.elapsed() < HOECHSTENS, "{} dauerte {:?}", pfad.display(), start.elapsed());
    r
}

fn meldung(name: &str, inhalt: impl AsRef<[u8]>) -> String {
    let o = Ordner::neu(&name.replace('.', "-"));
    let e = laden(&o.datei(name, inhalt)).expect_err(name).to_string();
    assert!(e.len() < 500, "Meldung zu lang: {} Zeichen", e.len());
    e
}

// ---------------------------------------------------------------- Bausteine

fn glb(json: &str, bin: &[u8]) -> Vec<u8> {
    let auf4 = |mut v: Vec<u8>, mit: u8| {
        while v.len() % 4 != 0 {
            v.push(mit);
        }
        v
    };
    let (json, bin) = (auf4(json.as_bytes().to_vec(), b' '), auf4(bin.to_vec(), 0));
    let mut b = b"glTF".to_vec();
    b.extend(2u32.to_le_bytes());
    b.extend(((12 + 8 + json.len() + 8 + bin.len()) as u32).to_le_bytes());
    for (art, inhalt) in [(0x4E4F_534Au32, &json), (0x004E_4942, &bin)] {
        b.extend((inhalt.len() as u32).to_le_bytes());
        b.extend(art.to_le_bytes());
        b.extend(inhalt);
    }
    b
}

/// GLB mit einem Dreieck; `accessor` und `rest` ersetzen Teile des Inhaltsverzeichnisses
fn dreieck_glb(accessor: &str, rest: &str) -> Vec<u8> {
    let bin: Vec<u8> = [0f32, 0., 0., 1., 0., 0., 0., 1., 0.].iter().flat_map(|x| x.to_le_bytes()).collect();
    glb(
        &format!(
            r#"{{"asset":{{"version":"2.0"}},"buffers":[{{"byteLength":36}}],"bufferViews":[{{"buffer":0,"byteLength":36}}],"accessors":[{accessor}],"meshes":[{{"primitives":[{{"attributes":{{"POSITION":0}}}}]}}],{rest}}}"#
        ),
        &bin,
    )
}

const ACCESSOR: &str = r#"{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3"}"#;

fn archiv(dateien: &[(&str, &[u8])]) -> Vec<u8> {
    let mut puffer = Cursor::new(Vec::new());
    let mut z = zip::ZipWriter::new(&mut puffer);
    for (name, inhalt) in dateien {
        z.start_file(*name, SimpleFileOptions::default()).unwrap();
        z.write_all(inhalt).unwrap();
    }
    z.finish().unwrap();
    puffer.into_inner()
}

const TETRAEDER: &str = r#"<object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/><vertex x="0" y="0" z="10"/></vertices><triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="1" v2="2" v3="3"/><triangle v1="0" v2="3" v3="2"/></triangles></mesh></object>"#;

fn dreimf(objekte: &str, build: u32, extra: &[(&str, &[u8])]) -> Vec<u8> {
    let haupt = format!(r#"<model unit="millimeter"><resources>{objekte}</resources><build><item objectid="{build}"/></build></model>"#);
    let mut alle: Vec<(&str, &[u8])> = vec![("3D/3dmodel.model", haupt.as_bytes())];
    alle.extend_from_slice(extra);
    archiv(&alle)
}

// ---------------------------------------------------------------- glTF

#[test]
fn glb_liest_denselben_block_immer_wieder() {
    // Viele Teilnetze mit je einem Dreieck, die alle denselben großen Block Zahlen mitlesen
    let anzahl = 1_000_000;
    let mut bin: Vec<u8> = [0f32, 0., 0., 1., 0., 0., 0., 1., 0.].iter().flat_map(|x| x.to_le_bytes()).collect();
    bin.resize(36 + anzahl * 4, 0);
    let teil = r#"{"attributes":{"POSITION":0,"COLOR_0":1}}"#;
    let json = format!(
        r#"{{"buffers":[{{"byteLength":{0}}}],"bufferViews":[{{"buffer":0,"byteLength":{0}}}],"accessors":[{ACCESSOR},{{"bufferView":0,"byteOffset":36,"componentType":5121,"count":{anzahl},"type":"VEC4"}}],"meshes":[{{"primitives":[{1}]}}],"nodes":[{{"mesh":0}}]}}"#,
        bin.len(),
        vec![teil; 50_000].join(",")
    );
    assert!(meldung("block.glb", glb(&json, &bin)).contains("zu viele Punkte"));
}

#[test]
fn glb_mit_unzaehligen_bildern_aus_demselben_block() {
    // Ein JPEG-Anfang ohne Bild dahinter: jeder Leseversuch läuft durch den ganzen Block
    let mut bin: Vec<u8> = [0f32, 0., 0., 1., 0., 0., 0., 1., 0.].iter().flat_map(|x| x.to_le_bytes()).collect();
    bin.extend([0xFF, 0xD8, 0xFF]);
    bin.resize(20_000_000, 0);
    let n = 20_000;
    let reihe = |f: &dyn Fn(usize) -> String| (0..n).map(f).collect::<Vec<_>>().join(",");
    let json = format!(
        r#"{{"buffers":[{{"byteLength":{0}}}],"bufferViews":[{{"buffer":0,"byteLength":36}},{{"buffer":0,"byteOffset":36,"byteLength":{1}}}],"accessors":[{ACCESSOR}],"images":[{2}],"textures":[{3}],"materials":[{4}],"meshes":[{{"primitives":[{{"attributes":{{"POSITION":0}},"material":0}}]}}],"nodes":[{{"mesh":0}}]}}"#,
        bin.len(),
        bin.len() - 36,
        reihe(&|_| r#"{"bufferView":1}"#.into()),
        reihe(&|i| format!(r#"{{"source":{i}}}"#)),
        reihe(&|i| format!(r#"{{"pbrMetallicRoughness":{{"baseColorTexture":{{"index":{i}}}}}}}"#)),
    );
    let o = Ordner::neu("bilder");
    assert_eq!(laden(&o.datei("a.glb", glb(&json, &bin))).unwrap().dreiecke(), 1);
}

#[test]
fn glb_mit_erfundener_punktzahl() {
    for zahl in ["2000000000", "18446744073709551615", "6148914691236517206"] {
        let mit_daten = format!(r#"{{"bufferView":0,"componentType":5126,"count":{zahl},"type":"VEC3"}}"#);
        let ohne_daten = format!(r#"{{"componentType":5126,"count":{zahl},"type":"VEC3"}}"#);
        for a in [mit_daten, ohne_daten] {
            let e = meldung("punktzahl.glb", dreieck_glb(&a, r#""nodes":[{"mesh":0}]"#));
            assert!(e.contains("zu viele Punkte"), "{e}");
        }
    }
    let e = meldung("laenger.glb", dreieck_glb(r#"{"bufferView":0,"componentType":5126,"count":4,"type":"VEC3"}"#, r#""nodes":[{"mesh":0}]"#));
    assert!(e.contains("länger als seine Daten"), "{e}");
}

#[test]
fn glb_mit_ueberlaufenden_lagen() {
    let max = u64::MAX;
    let a = format!(r#"{{"bufferView":0,"byteOffset":{max},"componentType":5126,"count":3,"type":"VEC3"}}"#);
    meldung("versatz.glb", dreieck_glb(&a, r#""nodes":[{"mesh":0}]"#));
    let json = format!(
        r#"{{"buffers":[{{}}],"bufferViews":[{{"buffer":0,"byteOffset":{max},"byteLength":{max}}}],"accessors":[{ACCESSOR}],"meshes":[{{"primitives":[{{"attributes":{{"POSITION":0}}}}]}}],"nodes":[{{"mesh":0}}]}}"#
    );
    meldung("ansicht.glb", glb(&json, &[0; 36]));
}

#[test]
fn glb_im_kreis() {
    for knoten in [
        r#""scenes":[{"nodes":[0]}],"nodes":[{"children":[0,0],"mesh":0}]"#,
        r#""scenes":[{"nodes":[0]}],"nodes":[{"children":[1,1]},{"children":[2,2]},{"children":[0,0],"mesh":0}]"#,
        r#""nodes":[{"children":[1,1]},{"children":[0,0],"mesh":0}]"#,
    ] {
        let e = meldung("kreis.glb", dreieck_glb(ACCESSOR, knoten));
        assert!(e.contains("im Kreis"), "{e}");
    }
}

#[test]
fn glb_mit_verschachtelten_kopien() {
    // 40 Ebenen, jede zeigt zweimal auf die nächste: 2^40 Kopien ohne Kreis
    let mut knoten: Vec<String> = (1..=40).map(|i| format!(r#"{{"children":[{i},{i}]}}"#)).collect();
    knoten.push(r#"{"mesh":0}"#.into());
    let e = meldung("kopien.glb", dreieck_glb(ACCESSOR, &format!(r#""scenes":[{{"nodes":[0]}}],"nodes":[{}]"#, knoten.join(","))));
    assert!(e.contains("Einzelteilen"), "{e}");
}

#[test]
fn glb_knoten_darf_mehrfach_vorkommen() {
    let o = Ordner::neu("mehrfach");
    let p = o.datei("a.glb", dreieck_glb(ACCESSOR, r#""scenes":[{"nodes":[0]}],"nodes":[{"children":[1,2]},{"children":[3]},{"children":[3],"translation":[5,0,0]},{"mesh":0}]"#));
    assert_eq!(laden(&p).unwrap().dreiecke(), 2);
}

#[test]
fn glb_mit_ungueltigen_koordinaten() {
    // Unendliche und unbrauchbare Punkte ließen früher das Zusammenlegen der Nähte hängen
    let mut werte = vec![0f32, 0., 0., 1., 0., 0., 0., 1., 0.];
    for i in 0..60_000 {
        werte.extend([f32::NAN, i as f32, 0., 1e30, i as f32 * 1e20, 0., f32::INFINITY, i as f32, 1.]);
    }
    let bin: Vec<u8> = werte.iter().flat_map(|x| x.to_le_bytes()).collect();
    let json = format!(
        r#"{{"buffers":[{{}}],"bufferViews":[{{"buffer":0,"byteLength":{}}}],"accessors":[{{"bufferView":0,"componentType":5126,"count":{},"type":"VEC3"}}],"meshes":[{{"primitives":[{{"attributes":{{"POSITION":0}}}}]}}],"nodes":[{{"mesh":0}}]}}"#,
        bin.len(),
        werte.len() / 3
    );
    let o = Ordner::neu("nan");
    let m = laden(&o.datei("nan.glb", glb(&json, &bin))).unwrap();
    assert_eq!(m.dreiecke(), 1);
    assert!(m.teile[0].positionen.iter().flatten().all(|x| x.is_finite()));
}

#[test]
fn glb_mit_zu_kurzen_farben() {
    // Früher griff das Lesen der Eckenfarben daneben
    let zusatz = r#"{"bufferView":0,"componentType":5126,"count":1,"type":"VEC3"}"#;
    let json = format!(
        r#"{{"buffers":[{{}}],"bufferViews":[{{"buffer":0,"byteLength":36}}],"accessors":[{ACCESSOR},{zusatz}],"meshes":[{{"primitives":[{{"attributes":{{"POSITION":0,"COLOR_0":1}}}}]}}],"nodes":[{{"mesh":0}}]}}"#
    );
    let bin: Vec<u8> = [0f32, 0., 0., 1., 0., 0., 0., 1., 0.].iter().flat_map(|x| x.to_le_bytes()).collect();
    let o = Ordner::neu("kurze-farben");
    assert_eq!(laden(&o.datei("a.glb", glb(&json, &bin))).unwrap().dreiecke(), 1);
}

// ---------------------------------------------------------------- 3MF

fn platten_config(id: &str) -> String {
    format!(r#"<config><plate><metadata key="plater_id" value="{id}"/></plate></config>"#)
}

#[test]
fn dreimf_mit_riesiger_plattennummer() {
    for id in ["4294967295", "1001"] {
        let c = platten_config(id);
        let e = meldung("platte.3mf", dreimf(TETRAEDER, 1, &[("Metadata/model_settings.config", c.as_bytes())]));
        assert!(e.contains("Druckplatten"), "{e}");
    }
    let o = Ordner::neu("platte-gut");
    let c = platten_config("1000");
    let p = o.datei("a.3mf", dreimf(TETRAEDER, 1, &[("Metadata/model_settings.config", c.as_bytes())]));
    assert_eq!(laden(&p).unwrap().platten.len(), 1000);
}

#[test]
fn dreimf_mit_verschachtelten_kopien() {
    let mut objekte = TETRAEDER.to_string();
    for ebene in 2..=14 {
        let kopien = format!(r#"<component objectid="{}"/>"#, ebene - 1).repeat(10);
        objekte += &format!(r#"<object id="{ebene}" type="model"><components>{kopien}</components></object>"#);
    }
    let e = meldung("kopien.3mf", dreimf(&objekte, 14, &[]));
    assert!(e.contains("Einzelteilen"), "{e}");
    // Ein Objekt, das sich selbst enthält
    let e = meldung("selbst.3mf", dreimf(r#"<object id="1"><components><component objectid="1"/></components></object>"#, 1, &[]));
    assert!(e.contains("verschachtelt"), "{e}");
}

#[test]
fn dreimf_mit_milliarden_dreiecken_aus_kopien() {
    // 1.000 Dreiecke in 90.000 Kopien: wenig Komponenten, zusammen 90 Millionen Dreiecke
    let netz = format!(
        r#"<object id="1"><mesh><vertices>{}</vertices><triangles>{}</triangles></mesh></object>"#,
        r#"<vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/>"#,
        r#"<triangle v1="0" v2="1" v3="2"/>"#.repeat(1000)
    );
    let kopien = |ziel: u32, n: usize| format!(r#"<component objectid="{ziel}"/>"#).repeat(n);
    let objekte = format!(
        r#"{netz}<object id="2"><components>{}</components></object><object id="3"><components>{}</components></object>"#,
        kopien(1, 300),
        kopien(2, 300)
    );
    let e = meldung("dreiecke.3mf", dreimf(&objekte, 3, &[]));
    assert!(e.contains("20 Millionen Dreiecke"), "{e}");
}

#[test]
fn dreimf_mit_dtd_oder_tiefer_verschachtelung() {
    let bombe = r#"<!DOCTYPE m [<!ENTITY a "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa">]><model><resources>&a;&a;</resources></model>"#;
    meldung("dtd.3mf", archiv(&[("3D/3dmodel.model", bombe.as_bytes())]));
    let tief = format!("<model>{}", "<a>".repeat(200_000));
    meldung("tief.3mf", archiv(&[("3D/3dmodel.model", tief.as_bytes())]));
}

#[test]
fn dreimf_mit_unzaehligen_eintraegen() {
    // 41 Mio. leere Elemente: 160 MB Text, die im Speicher über 6 GB brauchen würden
    let viele = format!("<model>{}</model>", "<a/>".repeat(41_000_000));
    let e = meldung("viele.3mf", archiv(&[("3D/3dmodel.model", viele.as_bytes())]));
    assert!(e.contains("zu viele Einträge"), "{e}");
}

#[test]
fn dreimf_mit_vielen_grossen_teildateien() {
    // Jede Datei bleibt unter der Grenze, zusammen liegen sie darüber
    let gross = format!("<model><resources><object id=\"1\"><mesh/></object></resources>{}</model>", format!("<a/>{}", "=".repeat(20)).repeat(2_600_000));
    let namen: Vec<String> = (0..2).map(|i| format!("3D/t{i}.model")).collect();
    let extra: Vec<(&str, &[u8])> = namen.iter().map(|n| (n.as_str(), gross.as_bytes())).collect();
    let teile: String = namen.iter().map(|n| format!(r#"<component path="/{n}" objectid="1"/>"#)).collect();
    let m = meldung("dateien.3mf", dreimf(&format!(r#"<object id="2"><components>{teile}</components></object>"#), 2, &extra));
    assert!(m.contains("zu viele Einträge"), "{m}");
}

#[test]
fn dreimf_mit_ungueltigen_koordinaten() {
    for wert in ["NaN", "inf", "1e300"] {
        let e = meldung("lage.3mf", dreimf(&TETRAEDER.replacen("x=\"10\"", &format!("x=\"{wert}\""), 1), 1, &[]));
        assert!(e.contains("ungültige Lage"), "{e}");
    }
}

#[test]
fn dreimf_mit_riesigen_einstellungen() {
    let gross = vec![b' '; 65 << 20];
    let e = meldung("config.3mf", dreimf(TETRAEDER, 1, &[("Metadata/project_settings.config", &gross)]));
    assert!(e.contains("zu viel Speicher"), "{e}");
}

// ---------------------------------------------------------------- ZIP

/// Setzt die Größe eines Eintrags im Verzeichnis (lokal und zentral) auf einen erfundenen Wert
fn groesse_faelschen(zip: &mut [u8], echt: u32, falsch: u32) {
    let mut ersetzt = 0;
    for i in 0..zip.len() - 4 {
        if zip[i..i + 4] == echt.to_le_bytes() {
            zip[i..i + 4].copy_from_slice(&falsch.to_le_bytes());
            ersetzt += 1;
        }
    }
    assert!(ersetzt >= 1);
}

#[test]
fn zip_bombe() {
    // 20 MB Leerzeilen, gepackt rund 20 KB. Der Eintrag gibt 3 GB an.
    let echt = 20 << 20;
    let daten = archiv(&[("bombe.obj", &vec![b'\n'; echt])]);
    let mut gross = daten.clone();
    groesse_faelschen(&mut gross, echt as u32, 3_000_000_000);
    let e = meldung("bombe.zip", &gross);
    assert!(e.contains("zu viel Speicher"), "{e}");
    // Umgekehrt gelogen: gibt nur 100 Bytes an. Dass auch dann bei der Grenze Schluss ist,
    // prüft grenzen::tests::lesen_hoert_an_der_grenze_auf mit einer endlosen Quelle.
    let mut klein = daten;
    groesse_faelschen(&mut klein, echt as u32, 100);
    meldung("gelogen.zip", &klein);
}

#[test]
fn zip_liest_nur_was_das_modell_braucht() {
    let o = Ordner::neu("zip-rest");
    let obj = "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n";
    let mut daten = archiv(&[("a.obj", obj.as_bytes()), ("film.bin", &[7u8; 5000])]);
    // Der unbenutzte Eintrag behauptet, 3 GB groß zu sein
    groesse_faelschen(&mut daten, 5000, 3_000_000_000);
    assert_eq!(laden(&o.datei("a.zip", daten)).unwrap().dreiecke(), 1);
}

// ---------------------------------------------------------------- Dateigröße und Zahlen

#[test]
fn datei_ueber_einem_gigabyte() {
    let o = Ordner::neu("gross");
    for name in ["a.stl", "a.obj", "a.glb", "a.gltf", "a.3mf", "a.zip"] {
        let p = o.0.join(name);
        std::fs::File::create(&p).unwrap().set_len((1 << 30) + 1).unwrap();
        let e = laden(&p).unwrap_err().to_string();
        assert!(e.contains("1024 MB"), "{e}");
    }
    // Ein Ordner mit Modell-Endung
    std::fs::create_dir(o.0.join("ordner.stl")).unwrap();
    assert!(laden(&o.0.join("ordner.stl")).is_err());
}

#[test]
fn stl_und_obj_mit_erfundenen_zahlen() {
    let mut stl = vec![0u8; 84 + 50];
    stl[80..84].copy_from_slice(&u32::MAX.to_le_bytes());
    let e = meldung("zahl.stl", stl);
    assert!(e.contains("kürzer als angegeben"), "{e}");
    for index in ["-9223372036854775808", "9223372036854775807", "0", "4"] {
        meldung("index.obj", format!("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 {index}\n"));
    }
}

#[test]
fn gltf_mit_zu_grossem_verzeichnis() {
    let json = format!(r#"{{"nodes":[{}0]}}"#, "0,".repeat(5_000_001));
    let e = meldung("viele.gltf", json);
    assert!(e.contains("Inhaltsverzeichnis"), "{e}");
}

// ---------------------------------------------------------------- Verweise auf andere Dateien

fn rotes_png() -> Vec<u8> {
    let mut b = Cursor::new(Vec::new());
    image::RgbImage::from_pixel(4, 4, image::Rgb([255, 0, 0])).write_to(&mut b, image::ImageFormat::Png).unwrap();
    b.into_inner()
}

const OBJ: &str = "mtllib MTL\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nusemtl m\nf 1/1 2/2 3/3\n";

fn farbig(m: &Modell) -> bool {
    m.teile.iter().any(|t| !t.scanfarben.is_empty())
}

#[test]
fn obj_mit_verweis_nach_draussen() {
    let o = Ordner::neu("draussen");
    let geheim = o.datei("geheim/bild.png", rotes_png());
    o.datei("geheim/geheim.mtl", "newmtl m\nKd 1 0 0\n");
    let voll = geheim.to_string_lossy().into_owned();
    // Materialdatei außerhalb
    for ziel in ["../geheim/geheim.mtl".to_string(), "..\\geheim\\geheim.mtl".into(), "%2e%2e/geheim/geheim.mtl".into(), "sub/../../geheim/geheim.mtl".into(), voll.replace("bild.png", "geheim.mtl")] {
        let m = laden(&o.datei("modell/a.obj", OBJ.replace("MTL", &ziel))).unwrap();
        assert!(!farbig(&m), "{ziel} wurde gelesen");
        assert!(m.hinweise.iter().any(|h| h.contains("außerhalb seines Ordners")), "{ziel}: {:?}", m.hinweise);
    }
    // Textur außerhalb, auch als Netzwerkpfad
    let p = o.datei("modell/a.obj", OBJ.replace("MTL", "a.mtl"));
    for ziel in ["../geheim/bild.png", &voll, "\\\\192.0.2.1\\teil\\bild.png", "//192.0.2.1/teil/bild.png", "%5C%5C192.0.2.1%5Cteil%5Cbild.png", "C:\\Users\\Mia\\bild.png", "file:///C:/bild.png"] {
        o.datei("modell/a.mtl", format!("newmtl m\nmap_Kd {ziel}\n"));
        let m = laden(&p).unwrap();
        assert!(m.teile[0].scanfarben.first() != Some(&[255, 0, 0]), "{ziel} wurde gelesen");
        assert!(m.hinweise.iter().any(|h| h.contains("außerhalb seines Ordners")), "{ziel}: {:?}", m.hinweise);
    }
}

#[test]
fn verweise_im_modellordner_gehen_weiter() {
    let o = Ordner::neu("drinnen");
    o.datei("texturen/mein bild.png", rotes_png());
    o.datei("bild.png", rotes_png());
    let p = o.datei("a.obj", OBJ.replace("MTL", "./a.mtl"));
    // Volle Pfade aus anderen Programmen: die Textur neben dem Modell zählt
    for ziel in ["bild.png", "texturen/mein bild.png", "texturen\\mein%20bild.png", "C:\\Users\\Mia\\bild.png", "/home/mia/bild.png"] {
        o.datei("a.mtl", format!("newmtl m\nmap_Kd {ziel}\n"));
        let m = laden(&p).unwrap();
        assert_eq!(m.teile[0].scanfarben, vec![[255, 0, 0]], "{ziel}");
        assert!(!m.hinweise.iter().any(|h| h.contains("verweist") || h.contains("fehlt")), "{:?}", m.hinweise);
    }
}

#[test]
fn gltf_mit_puffer_ausserhalb() {
    let o = Ordner::neu("puffer");
    let bin: Vec<u8> = [0f32, 0., 0., 1., 0., 0., 0., 1., 0.].iter().flat_map(|x| x.to_le_bytes()).collect();
    o.datei("daten.bin", &bin);
    o.datei("modell/daten.bin", &bin);
    let json = |uri: &str| {
        format!(
            r#"{{"buffers":[{{"uri":"{uri}","byteLength":36}}],"bufferViews":[{{"buffer":0,"byteLength":36}}],"accessors":[{ACCESSOR}],"meshes":[{{"primitives":[{{"attributes":{{"POSITION":0}}}}]}}],"nodes":[{{"mesh":0}}]}}"#
        )
    };
    assert_eq!(laden(&o.datei("modell/gut.gltf", json("daten.bin"))).unwrap().dreiecke(), 1);
    for uri in ["../daten.bin", "%2E%2E%2Fdaten.bin", "//192.0.2.1/teil/daten.bin", "%5C%5C192.0.2.1%5Cteil%5Cdaten.bin", "file:///daten.bin"] {
        let e = laden(&o.datei("modell/schlecht.gltf", json(uri))).unwrap_err().to_string();
        assert!(e.contains("außerhalb seines Ordners"), "{uri}: {e}");
    }
}

#[cfg(unix)]
#[test]
fn verknuepfungen_fuehren_nicht_hinaus() {
    let o = Ordner::neu("symlink");
    o.datei("geheim/bild.png", rotes_png());
    let p = o.datei("modell/a.obj", OBJ.replace("MTL", "a.mtl"));
    std::os::unix::fs::symlink(o.0.join("geheim/bild.png"), o.0.join("modell/bild.png")).unwrap();
    std::os::unix::fs::symlink(o.0.join("geheim"), o.0.join("modell/ordner")).unwrap();
    for ziel in ["bild.png", "ordner/bild.png"] {
        o.datei("modell/a.mtl", format!("newmtl m\nmap_Kd {ziel}\n"));
        assert!(laden(&p).unwrap().teile[0].scanfarben.first() != Some(&[255, 0, 0]), "{ziel}");
    }
}

#[test]
fn viele_verweise_und_lange_namen() {
    let o = Ordner::neu("viele");
    let zeilen: String = (0..100_000).map(|i| format!("mtllib fehlt{i}.mtl\n")).collect();
    let e = laden(&o.datei("a.obj", format!("{zeilen}v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"))).unwrap_err().to_string();
    assert!(e.contains("zu viele"), "{e}");
    let m = laden(&o.datei("b.obj", format!("mtllib {}\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n", "x".repeat(1_000_000)))).unwrap();
    assert!(m.hinweise.iter().all(|h| h.len() < 1000));
}

#[test]
fn textur_mit_riesigen_massen() {
    // PNG-Kopf, der 60.000 × 60.000 Punkte ankündigt
    let mut png = rotes_png();
    png[16..20].copy_from_slice(&60_000u32.to_be_bytes());
    png[20..24].copy_from_slice(&60_000u32.to_be_bytes());
    let o = Ordner::neu("textur");
    o.datei("a.mtl", "newmtl m\nmap_Kd bild.png\n");
    o.datei("bild.png", png);
    let m = laden(&o.datei("a.obj", OBJ.replace("MTL", "a.mtl"))).unwrap();
    assert!(m.hinweise.iter().any(|h| h.contains("ließ sich nicht lesen")), "{:?}", m.hinweise);
}
