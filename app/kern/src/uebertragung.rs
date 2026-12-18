//! Binärformat für die Übergabe an die Oberfläche („FWM1“).
//!
//! Aufbau (alles Little Endian):
//! - 4 Byte Kennung `FWM1`
//! - u32 Länge des Kopfes, danach der Kopf als JSON (UTF-8), aufgefüllt auf 4 Byte
//! - je Teil: Punkte (3 × f32), Dreiecke (3 × u32), Filament je Dreieck (u8), aufgefüllt auf 4 Byte,
//!   bei Scans (`farbig` im Kopf) die Scanfarbe je Dreieck (3 × u8), aufgefüllt auf 4 Byte,
//!   danach für fein unterteilte Dreiecke (Zahl `geteilt` im Kopf): deren Nummern (u32),
//!   u32 Textlänge und die Bemalungstexte im Bambu-Format, getrennt durch `\n`, aufgefüllt auf 4 Byte
//!
//! So kann die Oberfläche die Zahlen ohne Umkopieren als Float32Array/Uint32Array lesen.

use serde::Serialize;

use crate::{bemalung, farbe_hex, schichthoehen, Modell, Teil, GRUNDEINSTELLUNGEN};

#[derive(Serialize)]
struct Kopf<'a> {
    version: u32,
    name: &'a str,
    quelle: &'static str,
    bett: [f32; 2],
    /// Schichthöhen [erste, weitere] der Datei (nur Bambu-Projekte) und der Grundeinstellungen
    schichten_datei: Option<[f32; 2]>,
    schichten_grund: [f32; 2],
    /// Die Datei bringt eingeschaltete Stützen mit
    stuetzen_datei: bool,
    filamente: Vec<FilamentKopf<'a>>,
    platten: Vec<PlatteKopf<'a>>,
    teile: Vec<TeilKopf<'a>>,
    hinweise: &'a [String],
}

#[derive(Serialize)]
struct FilamentKopf<'a> {
    farbe: String,
    name: &'a str,
    typ: &'a str,
}

#[derive(Serialize)]
struct PlatteKopf<'a> {
    name: &'a str,
    versatz: [f32; 2],
    ausserhalb: bool,
}

#[derive(Serialize)]
struct TeilKopf<'a> {
    name: &'a str,
    objekt: &'a str,
    objekt_nr: u32,
    platte: u32,
    punkte: usize,
    dreiecke: usize,
    /// Filament des Teils (für unbemalte Dreiecke)
    grund: u8,
    /// Bemalung bezieht sich auf die Ecken in der Reihenfolge 1, 3, 2
    gespiegelt: bool,
    /// Zahl der fein unterteilten Dreiecke
    geteilt: usize,
    /// Scanfarben je Dreieck folgen
    farbig: bool,
}

/// Dreiecke mit fein unterteilter Bemalung (Nummer, Text)
fn geteilte(t: &Teil) -> Vec<(u32, &str)> {
    t.bemalung
        .iter()
        .enumerate()
        .filter_map(|(i, b)| {
            let text = b.as_deref()?;
            bemalung::auswerten(text).filter(|a| a.geteilt).map(|_| (i as u32, text))
        })
        .collect()
}

fn auffuellen(b: &mut Vec<u8>) {
    while b.len() % 4 != 0 {
        b.push(0);
    }
}

pub fn kodieren(m: &Modell) -> Vec<u8> {
    let geteilt: Vec<Vec<(u32, &str)>> = m.teile.iter().map(geteilte).collect();
    let kopf = Kopf {
        version: 3,
        name: &m.name,
        quelle: m.quelle.kennung(),
        bett: m.bett,
        schichten_datei: m.projekt_einstellungen.as_deref().and_then(schichthoehen),
        schichten_grund: schichthoehen(GRUNDEINSTELLUNGEN).unwrap_or([0.2, 0.2]),
        stuetzen_datei: m.projekt_einstellungen.as_deref().is_some_and(crate::export::stuetzen_eingeschaltet),
        filamente: m
            .filamente
            .iter()
            .map(|f| FilamentKopf { farbe: farbe_hex(f.farbe), name: &f.name, typ: &f.typ })
            .collect(),
        platten: m
            .platten
            .iter()
            .map(|p| PlatteKopf { name: &p.name, versatz: p.versatz, ausserhalb: p.ausserhalb })
            .collect(),
        teile: m
            .teile
            .iter()
            .zip(&geteilt)
            .map(|(t, g)| TeilKopf {
                name: &t.name,
                objekt: &t.objekt,
                objekt_nr: t.objekt_nr,
                platte: t.platte,
                punkte: t.positionen.len(),
                dreiecke: t.dreiecke.len(),
                grund: t.grund,
                gespiegelt: t.bemalung_gespiegelt,
                geteilt: g.len(),
                farbig: t.scanfarben.len() == t.dreiecke.len() && !t.scanfarben.is_empty(),
            })
            .collect(),
        hinweise: &m.hinweise,
    };
    let json = serde_json::to_vec(&kopf).expect("Kopf ist immer als JSON darstellbar");
    let groesse: usize = m.teile.iter().map(|t| t.positionen.len() * 12 + t.dreiecke.len() * 13 + 4).sum();
    let mut b = Vec::with_capacity(12 + json.len() + groesse);
    b.extend_from_slice(b"FWM1");
    b.extend_from_slice(&(json.len() as u32).to_le_bytes());
    b.extend_from_slice(&json);
    auffuellen(&mut b);
    for (t, g) in m.teile.iter().zip(&geteilt) {
        for p in &t.positionen {
            for v in p {
                b.extend_from_slice(&v.to_le_bytes());
            }
        }
        for d in &t.dreiecke {
            for i in d {
                b.extend_from_slice(&i.to_le_bytes());
            }
        }
        b.extend_from_slice(&t.filament);
        auffuellen(&mut b);
        if t.scanfarben.len() == t.dreiecke.len() && !t.scanfarben.is_empty() {
            b.extend(t.scanfarben.iter().flatten());
            auffuellen(&mut b);
        }
        if !g.is_empty() {
            for (i, _) in g {
                b.extend_from_slice(&i.to_le_bytes());
            }
            let texte = g.iter().map(|(_, t)| *t).collect::<Vec<_>>().join("\n");
            b.extend_from_slice(&(texte.len() as u32).to_le_bytes());
            b.extend_from_slice(texte.as_bytes());
            auffuellen(&mut b);
        }
    }
    b
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{grundfilamente, Platte, Quelle, Teil};

    #[test]
    fn aufbau_stimmt() {
        let m = Modell {
            name: "t".into(),
            quelle: Quelle::Stl,
            filamente: grundfilamente(),
            teile: vec![Teil {
                name: "a".into(),
                objekt: "a".into(),
                positionen: vec![[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]],
                dreiecke: vec![[0, 1, 2]],
                filament: vec![3],
                ..Default::default()
            }],
            platten: vec![Platte::neu("Platte 1", [0., 0.])],
            bett: [330., 320.],
            hinweise: vec![],
            projekt_einstellungen: None,
        };
        let mut m = m;
        let mut zweites = m.teile[0].clone();
        zweites.dreiecke = vec![[0, 1, 2], [0, 2, 1]];
        zweites.filament = vec![1, 2];
        zweites.grund = 1;
        zweites.bemalung = vec![Some("8".into()), Some("48883".into())];
        m.teile.push(zweites);
        let b = kodieren(&m);
        assert_eq!(&b[..4], b"FWM1");
        let laenge = u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize;
        let kopf: serde_json::Value = serde_json::from_slice(&b[8..8 + laenge]).unwrap();
        assert_eq!(kopf["teile"][0]["dreiecke"], 1);
        assert_eq!(kopf["filamente"][1]["farbe"], farbe_hex(grundfilamente()[1].farbe));
        assert_eq!(kopf["platten"][0]["ausserhalb"], false);
        assert_eq!(kopf["teile"][1]["geteilt"], 1);
        assert!(kopf["schichten_datei"].is_null());
        assert_eq!(kopf["schichten_grund"][1].as_f64().unwrap() as f32, 0.2);
        assert_eq!(kopf["teile"][1]["grund"], 1);
        let start = (8 + laenge).div_ceil(4) * 4;
        assert_eq!(b[start + 48], 3);
        // zweites Teil: 3 Punkte, 2 Dreiecke, 2 Filamente + 2 Füllbytes, dann Nummer 1 und Text
        let zweites = start + 52;
        let texte = zweites + 36 + 24 + 4;
        assert_eq!(u32::from_le_bytes(b[texte..texte + 4].try_into().unwrap()), 1);
        assert_eq!(u32::from_le_bytes(b[texte + 4..texte + 8].try_into().unwrap()), 5);
        assert_eq!(&b[texte + 8..texte + 13], b"48883");
        assert_eq!(b.len(), texte + 16);
    }

    #[test]
    fn scanfarben_folgen_dem_filament() {
        let mut m = crate::scan::tests_modell();
        m.teile[0].scanfarben = vec![[1, 2, 3], [4, 5, 6]];
        let b = kodieren(&m);
        let laenge = u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize;
        let kopf: serde_json::Value = serde_json::from_slice(&b[8..8 + laenge]).unwrap();
        assert_eq!(kopf["teile"][0]["farbig"], true);
        let start = (8 + laenge).div_ceil(4) * 4;
        // 4 Punkte, 2 Dreiecke, 2 Filamente + 2 Füllbytes, dann 6 Farbbytes + 2 Füllbytes
        let farben = start + 48 + 24 + 4;
        assert_eq!(&b[farben..farben + 6], &[1, 2, 3, 4, 5, 6]);
        assert_eq!(b.len(), farben + 8);
    }
}
