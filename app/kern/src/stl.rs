//! STL lesen (binär und Text). Gleiche Punkte werden zusammengelegt, damit
//! das Netz zusammenhängt (wichtig fürs spätere Malen und Füllen).

use std::collections::HashMap;

use crate::{format_fehler, grenzen, grundfilamente, Fehler, Modell, Platte, Quelle, Teil};

#[derive(Default)]
struct Sammler {
    positionen: Vec<[f32; 3]>,
    dreiecke: Vec<[u32; 3]>,
    index: HashMap<[u32; 3], u32>,
    zaehler: grenzen::Zaehler,
}

impl Sammler {
    fn punkt(&mut self, p: [f32; 3]) -> u32 {
        // -0.0 und 0.0 gleich behandeln
        let schluessel = p.map(|v| if v == 0.0 { 0 } else { v.to_bits() });
        *self.index.entry(schluessel).or_insert_with(|| {
            self.positionen.push(p);
            (self.positionen.len() - 1) as u32
        })
    }

    fn dreieck(&mut self, a: [f32; 3], b: [f32; 3], c: [f32; 3]) {
        if ![a, b, c].into_iter().all(grenzen::koordinate_ok) {
            return;
        }
        let d = [self.punkt(a), self.punkt(b), self.punkt(c)];
        if d[0] != d[1] && d[1] != d[2] && d[0] != d[2] {
            self.dreiecke.push(d);
        }
    }
}

fn binaer(daten: &[u8], sammler: &mut Sammler) -> Result<(), Fehler> {
    let anzahl = u32::from_le_bytes(daten[80..84].try_into().unwrap()) as usize;
    if 84 + anzahl * 50 > daten.len() {
        return Err(format_fehler("STL ist kürzer als angegeben"));
    }
    sammler.zaehler.dreiecke(anzahl)?;
    let f = |o: usize| f32::from_le_bytes(daten[o..o + 4].try_into().unwrap());
    let p = |o: usize| [f(o), f(o + 4), f(o + 8)];
    for i in 0..anzahl {
        let o = 84 + i * 50 + 12; // Normale überspringen
        sammler.dreieck(p(o), p(o + 12), p(o + 24));
    }
    Ok(())
}

fn text(daten: &[u8], sammler: &mut Sammler) -> Result<(), Fehler> {
    let text = String::from_utf8_lossy(daten);
    let mut ecken: Vec<[f32; 3]> = Vec::with_capacity(3);
    for zeile in text.lines() {
        let mut w = zeile.split_whitespace();
        match w.next() {
            Some("vertex") => {
                let k: Vec<f32> = w.filter_map(|x| x.parse().ok()).take(4).collect();
                if k.len() != 3 {
                    return Err(format_fehler("STL-Punkt ohne drei Koordinaten"));
                }
                ecken.push([k[0], k[1], k[2]]);
            }
            Some("endloop") => {
                if ecken.len() == 3 {
                    sammler.zaehler.dreiecke(1)?;
                    sammler.dreieck(ecken[0], ecken[1], ecken[2]);
                }
                ecken.clear();
            }
            _ => {}
        }
    }
    Ok(())
}

pub fn lesen(daten: &[u8], name: &str) -> Result<Modell, Fehler> {
    let mut sammler = Sammler::default();
    let passt_binaer = daten.len() >= 84 && {
        let n = u32::from_le_bytes(daten[80..84].try_into().unwrap()) as usize;
        84 + n * 50 == daten.len()
    };
    let beginnt_mit_solid = daten.iter().skip_while(|b| b.is_ascii_whitespace()).take(5).eq(b"solid".iter());
    if passt_binaer || (!beginnt_mit_solid && daten.len() >= 84) {
        binaer(daten, &mut sammler)?;
    } else {
        text(daten, &mut sammler)?;
    }
    if sammler.dreiecke.is_empty() {
        return Err(format_fehler("die STL-Datei enthält keine Dreiecke"));
    }
    let objekt = name.trim_end_matches(".stl").trim_end_matches(".STL").to_string();
    let anzahl = sammler.dreiecke.len();
    Ok(Modell {
        name: name.to_string(),
        quelle: Quelle::Stl,
        filamente: grundfilamente(),
        teile: vec![Teil {
            name: objekt.clone(),
            objekt,
            objekt_nr: 0,
            platte: 0,
            positionen: sammler.positionen,
            dreiecke: sammler.dreiecke,
            filament: vec![1; anzahl],
            grund: 1,
            bemalung: Vec::new(),
            bemalung_gespiegelt: false,
            scanfarben: Vec::new(),
        }],
        platten: vec![Platte::neu("Platte 1", [0.0, 0.0])],
        bett: crate::drucker::aktuell().bett,
        hinweise: Vec::new(),
        projekt_einstellungen: None,
    })
    .map(|mut m| {
        m.auf_platte_stellen();
        m
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wuerfel_binaer() -> Vec<u8> {
        // Würfel 10 mm: 12 Dreiecke
        let p = |x: f32, y: f32, z: f32| [x * 10.0, y * 10.0, z * 10.0];
        let ecken = [
            p(0., 0., 0.), p(1., 0., 0.), p(1., 1., 0.), p(0., 1., 0.),
            p(0., 0., 1.), p(1., 0., 1.), p(1., 1., 1.), p(0., 1., 1.),
        ];
        let d: [[usize; 3]; 12] = [
            [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
            [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
        ];
        let mut b = vec![0u8; 80];
        b.extend_from_slice(&(d.len() as u32).to_le_bytes());
        for t in d {
            b.extend_from_slice(&[0u8; 12]);
            for i in t {
                for v in ecken[i] {
                    b.extend_from_slice(&v.to_le_bytes());
                }
            }
            b.extend_from_slice(&[0u8; 2]);
        }
        b
    }

    #[test]
    fn binaer_wird_zusammengelegt() {
        let m = lesen(&wuerfel_binaer(), "wuerfel.stl").unwrap();
        assert_eq!(m.teile[0].dreiecke.len(), 12);
        assert_eq!(m.teile[0].positionen.len(), 8);
        assert_eq!(m.teile[0].objekt, "wuerfel");
    }

    #[test]
    fn binaer_mit_solid_im_kopf() {
        // manche Programme schreiben „solid“ auch in binäre Dateien
        let mut b = wuerfel_binaer();
        b[..5].copy_from_slice(b"solid");
        assert_eq!(lesen(&b, "x.stl").unwrap().dreiecke(), 12);
    }

    #[test]
    fn text_stl() {
        let t = "solid t\nfacet normal 0 0 1\n outer loop\n  vertex 0 0 0\n  vertex 1 0 0\n  vertex 0 1 0\n endloop\nendfacet\n\
                 facet normal 0 0 1\n outer loop\n  vertex 1 0 0\n  vertex 1 1 0\n  vertex 0 1 0\n endloop\nendfacet\nendsolid t\n";
        let m = lesen(t.as_bytes(), "t.stl").unwrap();
        assert_eq!(m.dreiecke(), 2);
        assert_eq!(m.teile[0].positionen.len(), 4);
    }

    #[test]
    fn leere_datei_meldet_fehler() {
        assert!(lesen(b"solid leer\nendsolid leer\n", "leer.stl").is_err());
    }
}
