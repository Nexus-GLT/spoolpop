//! Hilfswerkzeug: liest ein Modell und zeigt eine Zusammenfassung.
//! Mit zweitem Argument wird geschrieben: `.fwm` = Übertragungsformat (z. B. für
//! Oberflächentests im Browser), `.3mf` = Bambu-Projekt wie „Speichern unter …“.
//! Drittes Argument `grund` nimmt die Grundeinstellungen statt der aus der Datei.
//! Mit `--bemalung aenderungen.json` wird vorher gemalte Bemalung übernommen
//! (JSON wie beim Befehl `bemalung_uebernehmen`, z. B. aus einem Oberflächentest).
//!
//! Mit `--auslegen` werden danach alle Teile der ersten Platte zum Drucken ausgelegt.
//! Mit `--teilen teil,dreieck[,w0,w1,w2][,tiefe]` wird die Farbfläche an diesem Dreieck
//! abgetrennt (Klickpunkt in Schwerpunktkoordinaten, sonst die Mitte), auch mehrfach.
//! Mit `--schneiden teil,px,py,pz,nx,ny,nz` wird das Teil an der Ebene durch den Punkt p
//! mit der Normale n durchgeschnitten (Koordinaten des Teils). Teilen und Schneiden
//! laufen in der angegebenen Reihenfolge.
//! `--ohne-stifte` lässt beim Teilen und Schneiden die Löcher und Stifte weg.
//! `--farbflaechen` listet die Farbflächen je Teil mit einem Punkt darin.
//! `--scanfarben anzahl[,flecken]` verteilt die Scanfarben auf so viele Filamente (ähnlichste Farben).
//! `--aufraeumen [boden_mm|vorschlag]` zeigt den Befund (Krümel, Löcher, Boden) und räumt dann
//! auf: Krümel weg, Löcher zu, Boden plan in dieser Höhe (`vorschlag` = wie die Werkstatt rät,
//! `0` = Boden bleibt). Läuft vor den Scanfarben.
//! Zum Untersuchen: `FW_DEBUG=1` zeigt die Lage der Löcher, `FW_FARBEN_CSV=datei.csv` schreibt
//! nach den Scanfarben je Dreieck Scanfarbe, Fläche, Lage, Ecken und Filamentfarbe,
//! `FW_ANGLEICHEN=1` gleicht dabei die Filamentfarben an den Scan an.
//!
//!     fw-umwandeln <modell.3mf|.stl> [ausgabe.fwm|ausgabe.3mf] [grund|datei] [--bemalung datei.json] [--teilen 0,12]

use std::path::Path;
use std::time::Instant;

fn main() {
    let mut args: Vec<String> = std::env::args().collect();
    let bemalung = args.iter().position(|a| a == "--bemalung").map(|i| {
        let pfad = args.get(i + 1).cloned().unwrap_or_default();
        args.drain(i..(i + 2).min(args.len()));
        pfad
    });
    let farbflaechen = args.iter().any(|a| a == "--farbflaechen");
    args.retain(|a| a != "--farbflaechen");
    let mut teilen: Vec<(bool, String)> = Vec::new();
    while let Some(i) = args.iter().position(|a| a == "--teilen" || a == "--schneiden") {
        teilen.push((args[i] == "--schneiden", args.get(i + 1).cloned().unwrap_or_default()));
        args.drain(i..(i + 2).min(args.len()));
    }
    let scanfarben = args.iter().position(|a| a == "--scanfarben").map(|i| {
        let wert = args.get(i + 1).cloned().unwrap_or_default();
        args.drain(i..(i + 2).min(args.len()));
        wert
    });
    let aufraeumen = args.iter().position(|a| a == "--aufraeumen").map(|i| {
        let wert = args.get(i + 1).filter(|w| !w.starts_with("--") && (w.parse::<f64>().is_ok() || *w == "vorschlag")).cloned();
        args.drain(i..(i + if wert.is_some() { 2 } else { 1 }).min(args.len()));
        wert.unwrap_or_else(|| "vorschlag".into())
    });
    let auslegen = args.iter().any(|a| a == "--auslegen");
    args.retain(|a| a != "--auslegen");
    let stifte = !args.iter().any(|a| a == "--ohne-stifte");
    args.retain(|a| a != "--ohne-stifte");
    if args.len() < 2 {
        eprintln!("Aufruf: fw-umwandeln <modell.3mf|.stl> [ausgabe.fwm|ausgabe.3mf] [grund|datei]");
        std::process::exit(2);
    }
    let start = Instant::now();
    let mut modell = match farb_kern::laden(Path::new(&args[1])) {
        Ok(m) => m,
        Err(e) => {
            eprintln!("Fehler: {e}");
            std::process::exit(1);
        }
    };
    let dauer = start.elapsed();
    if let Some(pfad) = bemalung {
        let text = std::fs::read_to_string(&pfad).unwrap_or_else(|e| {
            eprintln!("Fehler: {pfad}: {e}");
            std::process::exit(1)
        });
        let aenderungen: Vec<farb_kern::BemalungsAenderung> = serde_json::from_str(&text).unwrap_or_else(|e| {
            eprintln!("Fehler: {pfad}: {e}");
            std::process::exit(1)
        });
        match modell.bemalung_aendern(&aenderungen) {
            Ok(n) => println!("  Bemalung übernommen: {n} Dreiecke"),
            Err(e) => {
                eprintln!("Fehler: {e}");
                std::process::exit(1);
            }
        }
    }
    if let Some(wert) = aufraeumen {
        let start = Instant::now();
        let b = farb_kern::aufraeumen::untersuchen(&modell);
        println!(
            "  Befund in {:.0?}: {} Krümel, {} Löcher ({} wirr), Höhe {:.1}–{:.1} mm, Boden {}, Vorschlag {:.1} mm",
            start.elapsed(),
            b.kruemel,
            b.loecher.len(),
            b.wirr,
            b.zmin,
            b.zmax,
            if b.boden_offen { "offen" } else { "zu" },
            b.boden_vorschlag
        );
        for l in &b.loecher {
            println!("    Loch in Teil {}: {} Punkte, Umfang {:.1} mm{}", l.teil, l.punkte.len(), l.umfang, if l.unten { ", unten" } else { "" });
            if std::env::var_os("FW_DEBUG").is_some() {
                let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
                for p in &l.punkte {
                    for k in 0..3 {
                        lo[k] = lo[k].min(p[k]);
                        hi[k] = hi[k].max(p[k]);
                    }
                }
                println!("      von {:.1?} bis {:.1?}", lo, hi);
            }
        }
        let boden = if wert == "vorschlag" { Some(b.boden_vorschlag) } else { wert.parse::<f64>().ok().filter(|h| *h > 0.0) };
        let a = farb_kern::aufraeumen::Auftrag { kruemel: true, loecher: true, boden };
        let start = Instant::now();
        match farb_kern::aufraeumen::aufraeumen(&modell, &a) {
            Ok((neu, b)) => {
                modell = neu;
                println!("  Aufgeräumt in {:.0?}: {}", start.elapsed(), serde_json::to_string(&b).unwrap());
            }
            Err(e) => {
                eprintln!("Fehler beim Aufräumen: {e}");
                std::process::exit(1);
            }
        }
    }
    if let Some(wert) = scanfarben {
        let z: Vec<f64> = wert.split(',').filter_map(|x| x.trim().parse().ok()).collect();
        let anzahl = z.first().copied().unwrap_or(4.0) as usize;
        let flecken = z.get(1).copied().unwrap_or(0.002);
        let start = Instant::now();
        let v = farb_kern::farben::zusammenfassen(&modell, anzahl, flecken);
        let slots = farb_kern::farben::slots_vorschlagen(&v.farben, &modell.filamente);
        for (i, f) in v.farben.iter().enumerate() {
            println!("  Farbe {} {:5.1} % → Filament {}", farb_kern::farbe_hex(*f), v.anteile[i] * 100.0, slots[i]);
        }
        let a = farb_kern::farben::Auftrag { anzahl, flecken, slots, angleichen: std::env::var_os("FW_ANGLEICHEN").is_some(), filamente: vec![] };
        match farb_kern::farben::anwenden(&modell, &a) {
            Ok((neu, b)) => {
                modell = neu;
                println!("  Scanfarben verteilt in {:.0?}: {}", start.elapsed(), serde_json::to_string(&b).unwrap());
                if let Some(pfad) = std::env::var_os("FW_FARBEN_CSV") {
                    // Zum Untersuchen: je Dreieck Farbe, Fläche, Schwerpunkt und Normale
                    let mut s = String::from("r,g,b,flaeche,x,y,z,nx,ny,nz,ax,ay,az,bx,by,bz,cx,cy,cz,fr,fg,fb\n");
                    for t in &modell.teile {
                        for ((d, c), f) in t.dreiecke.iter().zip(&t.scanfarben).zip(&t.filament) {
                            let fc = modell.filamente.get(*f as usize - 1).map(|x| x.farbe).unwrap_or([255, 0, 255]);
                            let [a, b, e] = d.map(|i| t.positionen[i as usize].map(f64::from));
                            let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
                            let w = [e[0] - a[0], e[1] - a[1], e[2] - a[2]];
                            let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
                            let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
                            let m = [0, 1, 2].map(|k| (a[k] + b[k] + e[k]) / 3.0);
                            let n = n.map(|x| x / l.max(1e-12));
                            s += &format!("{},{},{},{:.4},{:.2},{:.2},{:.2},{:.3},{:.3},{:.3}", c[0], c[1], c[2], l / 2.0, m[0], m[1], m[2], n[0], n[1], n[2]);
                            for q in [a, b, e] {
                                s += &format!(",{:.2},{:.2},{:.2}", q[0], q[1], q[2]);
                            }
                            s += &format!(",{},{},{}\n", fc[0], fc[1], fc[2]);
                        }
                    }
                    std::fs::write(pfad, s).expect("CSV schreiben");
                }
            }
            Err(e) => {
                eprintln!("Fehler bei den Scanfarben: {e}");
                std::process::exit(1);
            }
        }
    }
    if farbflaechen {
        for (i, t) in modell.teile.iter().enumerate() {
            for f in farb_kern::teilen::farbflaechen(t) {
                let p = f.punkt.map(|x| (x * 10000.0).round() / 10000.0);
                println!("  Teil {i}: Farbe {} – {} Dreiecke, {:.1} mm² → --teilen {i},{},{},{},{}", f.farbe, f.dreiecke, f.flaeche, f.dreieck, p[0], p[1], p[2]);
            }
        }
    }
    for (schnitt, auftrag) in &teilen {
        let z: Vec<f64> = auftrag.split(',').filter_map(|x| x.trim().parse().ok()).collect();
        if *schnitt {
            if z.len() != 7 {
                eprintln!("Fehler: --schneiden braucht teil,px,py,pz,nx,ny,nz");
                std::process::exit(2);
            }
            let a = farb_kern::schneiden::Auftrag { teil: z[0] as usize, punkt: [z[1], z[2], z[3]], normale: [z[4], z[5], z[6]], stifte, spiel: farb_kern::teilen::STIFT_SPIEL, nur_hier: false };
            let start = Instant::now();
            match farb_kern::schneiden::an_ebene_schneiden(&modell, &a) {
                Ok((neu, b)) => {
                    modell = neu;
                    println!("  geschnitten in {:.0?}: {}", start.elapsed(), serde_json::to_string(&b).unwrap());
                }
                Err(e) => {
                    eprintln!("Fehler beim Schneiden: {e}");
                    std::process::exit(1);
                }
            }
            continue;
        }
        if z.len() < 2 {
            eprintln!("Fehler: --teilen braucht teil,dreieck");
            std::process::exit(2);
        }
        let (punkt, tiefe) = if z.len() >= 5 { ([z[2], z[3], z[4]], z.get(5)) } else { ([1.0 / 3.0; 3], z.get(2)) };
        let a = farb_kern::teilen::Auftrag {
            teil: z[0] as usize,
            dreieck: z[1] as u32,
            punkt,
            einlage_tiefe: tiefe.copied().unwrap_or(farb_kern::teilen::EINLAGE_TIEFE),
            stifte,
            spiel: farb_kern::teilen::STIFT_SPIEL,
        };
        let start = Instant::now();
        match farb_kern::teilen::nach_farbe_teilen(&modell, &a) {
            Ok((neu, b)) => {
                modell = neu;
                println!("  geteilt in {:.0?}: {}", start.elapsed(), serde_json::to_string(&b).unwrap());
            }
            Err(e) => {
                eprintln!("Fehler beim Teilen: {e}");
                std::process::exit(1);
            }
        }
    }
    if auslegen {
        match farb_kern::auslegen::zum_drucken_auslegen(&modell, 0) {
            Ok((neu, b)) => {
                modell = neu;
                println!("  ausgelegt: {}", serde_json::to_string(&b).unwrap());
            }
            Err(e) => {
                eprintln!("Fehler beim Auslegen: {e}");
                std::process::exit(1);
            }
        }
    }
    println!("{} ({:?}), {} Teile, {} Dreiecke, {} Platten, gelesen in {:.0?}",
        modell.name, modell.quelle, modell.teile.len(), modell.dreiecke(), modell.platten.len(), dauer);
    for (i, f) in modell.filamente.iter().enumerate() {
        let n: usize = modell.teile.iter().map(|t| t.filament.iter().filter(|x| **x as usize == i + 1).count()).sum();
        println!("  Filament {}: {} {} {} – {} Dreiecke", i + 1, farb_kern::farbe_hex(f.farbe), f.typ, f.name, n);
    }
    for h in &modell.hinweise {
        println!("  Hinweis: {h}");
    }
    let Some(ziel) = args.get(2) else { return };
    if ziel.to_lowercase().ends_with(".3mf") {
        let wahl = farb_kern::export::Einstellungen::aus_text(args.get(3).map(String::as_str).unwrap_or("datei"));
        let start = Instant::now();
        match farb_kern::export::speichern(&modell, wahl, Path::new(ziel)) {
            Ok(hinweise) => {
                println!("  gespeichert als {ziel} in {:.0?}", start.elapsed());
                for h in hinweise {
                    println!("  Hinweis: {h}");
                }
            }
            Err(e) => {
                eprintln!("Fehler: {e}");
                std::process::exit(1);
            }
        }
    } else {
        let daten = farb_kern::uebertragung::kodieren(&modell);
        std::fs::write(ziel, &daten).expect("Ausgabe konnte nicht geschrieben werden");
        println!("  {} Bytes nach {ziel}", daten.len());
    }
}
