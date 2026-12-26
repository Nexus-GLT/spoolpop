//! Rechenkern als WebAssembly für die Browser-Fassung (iPad, iPhone).
//!
//! Versteht dieselben Befehle mit denselben Antworten wie das Windows-Programm
//! (`src-tauri/src/main.rs`), damit die Oberfläche gleich bleibt. Unterschied: Hier gibt es kein
//! Dateisystem. Dateien kommen als Bytes herein und gehen als Bytes hinaus; ablegen und
//! weitergeben macht `src/web/` im Browser.

use std::path::Path;
use std::sync::Arc;

use farb_kern::export::{self, Einstellungen};
use farb_kern::Modell;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[cfg(target_arch = "wasm32")]
mod anschluss;

/// So viele Stände bleiben höchstens für Rückgängig im Speicher
const MAX_STAENDE: usize = 10;
/// So viele bleiben auch bei großen Modellen
const MIN_STAENDE: usize = 3;
/// Dreiecke aller Stände zusammen. Safari beendet eine Seite, die zu viel Speicher braucht,
/// deshalb fallen bei großen Modellen ältere Stände früher weg.
const MAX_DREIECKE: usize = 4_000_000;

struct Geladen {
    name: String,
    staende: Vec<(u32, Arc<Modell>)>,
    aktiv: u32,
    naechste: u32,
}

#[derive(Default)]
pub struct Kern {
    geladen: Option<Geladen>,
    /// Dateien neben dem Modell (Farbtabelle und Bilder zu OBJ und glTF), bis zum nächsten Laden
    neben: Vec<(String, Vec<u8>)>,
}

#[derive(Debug)]
pub enum Antwort {
    Json(Vec<u8>),
    Bytes(Vec<u8>),
}

type Ergebnis = Result<Antwort, String>;

fn als_json(wert: &impl Serialize) -> Ergebnis {
    serde_json::to_vec(wert).map(Antwort::Json).map_err(|e| e.to_string())
}

/// Kennung, Länge, JSON (auf 4 Bytes aufgefüllt)
fn kopf(kennung: &[u8; 4], info: &impl Serialize) -> Result<Vec<u8>, String> {
    let mut text = serde_json::to_vec(info).map_err(|e| e.to_string())?;
    while text.len() % 4 != 0 {
        text.push(b' ');
    }
    let mut aus = Vec::with_capacity(8 + text.len());
    aus.extend_from_slice(kennung);
    aus.extend_from_slice(&(text.len() as u32).to_le_bytes());
    aus.extend_from_slice(&text);
    Ok(aus)
}

/// Einen Wert aus den Angaben der Oberfläche holen
fn wert<T: DeserializeOwned>(angaben: &Value, name: &str) -> Result<T, String> {
    T::deserialize(angaben.get(name).unwrap_or(&Value::Null)).map_err(|e| format!("Interner Fehler ({name}: {e})"))
}

/// Wer an seiner gespeicherten Datei weitermalt, speichert sie unter demselben Namen
/// (im Browser ist das eine Kopie in der Ablage, das Original liegt in der Dateien-App)
fn ausgabename(quelle: &str) -> String {
    let stamm = Path::new(quelle).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "Modell".into());
    let stamm = stamm.strip_suffix("-farbig").unwrap_or(&stamm);
    format!("{stamm}-farbig.3mf")
}

#[derive(Deserialize)]
struct BerichtAuftrag {
    texte: Vec<(String, String)>,
    bild: Option<String>,
    mit_modell: bool,
    einstellungen: String,
}

impl Kern {
    fn offen(&mut self) -> Result<&mut Geladen, String> {
        self.geladen.as_mut().ok_or_else(|| "Es ist kein Modell geöffnet.".to_string())
    }

    fn aktiv(&mut self) -> Result<&mut Arc<Modell>, String> {
        let g = self.offen()?;
        let aktiv = g.aktiv;
        g.staende.iter_mut().find(|(id, _)| *id == aktiv).map(|(_, m)| m).ok_or_else(|| "Interner Fehler (Stand fehlt)".to_string())
    }

    /// Neuen Stand anlegen; Antwort wie im Programm: Stand, Bericht und Modell
    fn neuer_stand(&mut self, m: Modell, bericht: impl Serialize) -> Ergebnis {
        let g = self.offen()?;
        let stand = g.naechste;
        let mut aus = kopf(b"FWT1", &json!({ "stand": stand, "bericht": serde_json::to_value(bericht).map_err(|e| e.to_string())? }))?;
        aus.extend_from_slice(&farb_kern::uebertragung::kodieren(&m));
        g.naechste += 1;
        g.staende.push((stand, Arc::new(m)));
        g.aktiv = stand;
        let zu_viel = |s: &[(u32, Arc<Modell>)]| {
            s.len() > MAX_STAENDE || (s.len() > MIN_STAENDE && s.iter().map(|(_, m)| m.dreiecke()).sum::<usize>() > MAX_DREIECKE)
        };
        while zu_viel(&g.staende) {
            g.staende.remove(0);
        }
        Ok(Antwort::Bytes(aus))
    }

    /// Führt einen Befehl aus. `a` sind die Angaben, `roh` Binärdaten (Datei oder geformtes Teil).
    pub fn rufen(&mut self, befehl: &str, a: &Value, roh: &[u8]) -> Ergebnis {
        use farb_kern::{aufraeumen, auslegen, drucker, engstelle, farben, fehlerbericht, form, freischnitt, schichtweise, schneiden, teilen, verschmelzen};

        /// Rechnet auf dem aktiven Stand und legt das Ergebnis als neuen Stand an
        macro_rules! neu {
            (|$m:ident| $rechnung:expr) => {{
                let modell = self.aktiv()?.clone();
                let $m: &Modell = &modell;
                let (neu, bericht) = $rechnung.map_err(|e| e.to_string())?;
                self.neuer_stand(neu, bericht)
            }};
        }

        match befehl {
            // ---- Laden und Speichern
            "datei_daneben" => {
                self.neben.push((wert(a, "name")?, roh.to_vec()));
                als_json(&())
            }
            "modell_laden" => {
                let neben = std::mem::take(&mut self.neben);
                let name: String = wert(a, "pfad")?;
                // Erst Platz schaffen: Das alte und das neue Modell zusammen sind auf dem Handy zu viel
                self.geladen = None;
                let m = farb_kern::laden_daten(&name, roh, &neben).map_err(|e| e.to_string())?;
                let daten = farb_kern::uebertragung::kodieren(&m);
                self.geladen = Some(Geladen { name, staende: vec![(0, Arc::new(m))], aktiv: 0, naechste: 1 });
                Ok(Antwort::Bytes(daten))
            }
            "speichern_vorschlag" => {
                let name = ausgabename(&self.offen()?.name);
                als_json(&name)
            }
            // Antwort: „FWS1“ mit Namen und Hinweisen, dahinter die 3MF-Datei
            "projekt_packen" => {
                let wahl: String = wert(a, "einstellungen")?;
                let name = ausgabename(&self.offen()?.name);
                let e = export::bambu_projekt(self.aktiv()?, Einstellungen::aus_text(&wahl)).map_err(|e| e.to_string())?;
                // Kopf vorne einschieben statt beides in einen dritten Puffer zu kopieren
                let mut aus = e.daten;
                aus.splice(0..0, kopf(b"FWS1", &json!({ "name": name, "hinweise": e.hinweise }))?);
                Ok(Antwort::Bytes(aus))
            }
            "quelle_setzen" => {
                self.offen()?.name = wert(a, "pfad")?;
                als_json(&())
            }
            "fehlerbericht_packen" => {
                let b: BerichtAuftrag = wert(a, "auftrag")?;
                let mut alle: Vec<(String, Vec<u8>)> = b.texte.into_iter().map(|(n, t)| (n, t.into_bytes())).collect();
                if let Some(bild) = b.bild.as_deref().and_then(fehlerbericht::bild_lesen) {
                    alle.push(("ansicht.png".into(), bild));
                }
                if b.mit_modell && self.geladen.is_some() {
                    match export::bambu_projekt(self.aktiv()?, Einstellungen::aus_text(&b.einstellungen)) {
                        Ok(e) => alle.push(("modell.3mf".into(), e.daten)),
                        Err(e) => alle.push(("hinweise.txt".into(), format!("Das Modell ließ sich nicht speichern: {e}").into_bytes())),
                    }
                }
                let zip = fehlerbericht::packen(&alle, std::io::Cursor::new(Vec::new())).map_err(|e| e.to_string())?;
                Ok(Antwort::Bytes(zip.into_inner()))
            }

            // ---- Stand und Bemalung
            "stand_aktivieren" => {
                let stand: u32 = wert(a, "stand")?;
                let g = self.offen()?;
                if !g.staende.iter().any(|(id, _)| *id == stand) {
                    return Err("Dieser Schritt liegt zu weit zurück, er ist nicht mehr gespeichert.".into());
                }
                g.aktiv = stand;
                als_json(&())
            }
            "staende_behalten" => {
                let behalten: Vec<u32> = wert(a, "behalten")?;
                let g = self.offen()?;
                let aktiv = g.aktiv;
                g.staende.retain(|(id, _)| *id == aktiv || behalten.contains(id));
                als_json(&())
            }
            "bemalung_uebernehmen" => {
                let aenderungen: Vec<farb_kern::BemalungsAenderung> = wert(a, "aenderungen")?;
                als_json(&Arc::make_mut(self.aktiv()?).bemalung_aendern(&aenderungen).map_err(|e| e.to_string())?)
            }
            "form_uebernehmen" => {
                let neue = form::lesen(roh).map_err(|e| e.to_string())?;
                Arc::make_mut(self.aktiv()?).form_setzen(neue).map_err(|e| e.to_string())?;
                als_json(&())
            }

            // ---- Drucker und Farben
            "drucker_setzen" => {
                let id: String = wert(a, "id")?;
                if !drucker::setzen(&id) {
                    return Err(format!("Diesen Drucker kennt Spoolpop nicht: {id}"));
                }
                if let Some(auf) = wert::<Option<String>>(a, "aufteilung")?.as_deref().and_then(drucker::Aufteilung::aus_text) {
                    drucker::aufteilung_setzen(auf);
                }
                let d = drucker::aktuell();
                als_json(&json!({ "id": d.id, "name": d.name, "bett": d.bett, "hoehe": d.hoehe }))
            }
            "platte_anpassen" => {
                let d = drucker::aktuell();
                let neu = drucker::platte_anpassen(self.aktiv()?, d.bett).ok_or_else(|| "Die Platte passt schon.".to_string())?;
                self.neuer_stand(neu, d.name)
            }
            "filamente_setzen" => {
                let liste: Vec<farben::Palettenfilament> = wert(a, "liste")?;
                let neu = farben::filamente_setzen(self.aktiv()?, &liste).map_err(|e| e.to_string())?;
                self.neuer_stand(neu, ())
            }
            "scanfarben_vorschau" => {
                let modell = self.aktiv()?.clone();
                let v = farben::zusammenfassen(&modell, wert(a, "anzahl")?, wert(a, "flecken")?);
                let mut aus = kopf(
                    b"FWF1",
                    &json!({
                        "farben": v.farben.iter().map(|&f| farb_kern::farbe_hex(f)).collect::<Vec<_>>(),
                        "anteile": v.anteile,
                        "slots": farben::slots_vorschlagen(&v.farben, &modell.filamente),
                    }),
                )?;
                for z in &v.zuordnung {
                    aus.extend_from_slice(z);
                    while aus.len() % 4 != 0 {
                        aus.push(0);
                    }
                }
                Ok(Antwort::Bytes(aus))
            }
            "scanfarben_anwenden" => {
                let auftrag: farben::Auftrag = wert(a, "auftrag")?;
                neu!(|m| farben::anwenden(m, &auftrag))
            }
            "scan_befund" => {
                let befund = aufraeumen::untersuchen(self.aktiv()?);
                als_json(&befund)
            }
            "scan_aufraeumen" => {
                let auftrag: aufraeumen::Auftrag = wert(a, "auftrag")?;
                neu!(|m| aufraeumen::aufraeumen(m, &auftrag))
            }

            // ---- Teilen und Schneiden
            "teilen" => {
                let auftrag: teilen::Auftrag = wert(a, "auftrag")?;
                neu!(|m| teilen::nach_farbe_teilen(m, &auftrag))
            }
            "bereich_abtrennen" => {
                let auftrag: teilen::BereichAuftrag = wert(a, "auftrag")?;
                neu!(|m| teilen::bereich_abtrennen(m, &auftrag))
            }
            "schneiden" => {
                let auftraege: Vec<schneiden::Auftrag> = wert(a, "auftraege")?;
                neu!(|m| schneiden::alle_schneiden(m, &auftraege))
            }
            "frei_schneiden" => {
                let auftraege: Vec<freischnitt::FreiAuftrag> = wert(a, "auftraege")?;
                let entfernen: Option<usize> = wert(a, "entfernen")?;
                neu!(|m| freischnitt::frei_schneiden(m, &auftraege, entfernen))
            }
            "engstelle_suchen" => {
                let suche: engstelle::Suche = wert(a, "suche")?;
                als_json(&engstelle::engstelle_suchen(self.aktiv()?, &suche).map_err(|e| e.to_string())?)
            }
            "querschnitt" => {
                let (teil, punkt, normale, nur_hier) = (wert(a, "teil")?, wert(a, "punkt")?, wert(a, "normale")?, wert(a, "nurHier")?);
                als_json(&engstelle::querschnitt_zeigen(self.aktiv()?, teil, punkt, normale, nur_hier).map_err(|e| e.to_string())?)
            }
            "schicht_umrisse" => {
                let (teil, hoehen): (usize, Vec<f64>) = (wert(a, "teil")?, wert(a, "hoehen")?);
                als_json(&schichtweise::umrisse(self.aktiv()?, teil, &hoehen).map_err(|e| e.to_string())?)
            }
            "schichten_ersetzen" => {
                let auftrag: schichtweise::Ersetzen = wert(a, "auftrag")?;
                neu!(|m| schichtweise::schichten_ersetzen(m, &auftrag))
            }

            // ---- Objekte
            "auslegen" => {
                let platte: u32 = wert(a, "platte")?;
                neu!(|m| auslegen::zum_drucken_auslegen(m, platte))
            }
            "objekte_anordnen" => {
                let platte: u32 = wert(a, "platte")?;
                neu!(|m| auslegen::objekte_anordnen(m, platte))
            }
            "teil_loeschen" => {
                let teil: usize = wert(a, "teil")?;
                neu!(|m| form::teil_loeschen(m, teil))
            }
            "koerper_hinzufuegen" => {
                let auftrag: form::KoerperAuftrag = wert(a, "auftrag")?;
                neu!(|m| form::koerper_hinzufuegen(m, &auftrag))
            }
            _ if befehl.starts_with("objekt") => {
                let objekte: Vec<u32> = wert(a, "objekte")?;
                let platte: u32 = wert(a, "platte")?;
                match befehl {
                    "objekte_loeschen" => neu!(|m| form::objekte_loeschen(m, &objekte, platte)),
                    "objekt_verschieben" => {
                        let (dx, dy, dz) = (wert(a, "dx")?, wert(a, "dy")?, wert::<Option<f64>>(a, "dz")?.unwrap_or(0.0));
                        neu!(|m| form::objekt_verschieben(m, &objekte, platte, dx, dy, dz))
                    }
                    "objekt_drehen" => {
                        let matrix: [[f64; 3]; 3] = wert(a, "matrix")?;
                        neu!(|m| form::objekt_drehen(m, &objekte, platte, matrix))
                    }
                    "objekt_skalieren" => {
                        let faktor: [f64; 3] = wert(a, "faktor")?;
                        neu!(|m| form::objekt_skalieren(m, &objekte, platte, faktor))
                    }
                    "objekt_kopieren" => neu!(|m| form::objekt_kopieren(m, &objekte, platte)),
                    "objekte_zusammenfassen" => neu!(|m| form::objekte_zusammenfassen(m, &objekte, platte)),
                    "objekte_auseinandernehmen" => neu!(|m| form::objekte_auseinandernehmen(m, &objekte, platte)),
                    "objekte_verschmelzen" => neu!(|m| verschmelzen::objekte_verschmelzen(m, &objekte, platte)),
                    "objekte_auf_neue_platte" => {
                        let teil: Option<usize> = wert(a, "teil")?;
                        neu!(|m| match teil {
                            Some(t) => form::teil_auf_neue_platte(m, t),
                            None => form::objekte_auf_neue_platte(m, &objekte, platte),
                        })
                    }
                    _ => Err(format!("Unbekannter Befehl: {befehl}")),
                }
            }
            _ => Err(format!("Unbekannter Befehl: {befehl}")),
        }
    }
}
