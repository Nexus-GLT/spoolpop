// Unter Windows kein zusätzliches Konsolenfenster
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use farb_kern::export::{self, Einstellungen};
use farb_kern::Modell;
use serde::{Deserialize, Serialize};
use tauri::ipc::Response;
use tauri::{Manager, State};

/// KI-Zusatz: nur im Bau mit `--features ki` (die normale Version verschickt nichts)
#[cfg(feature = "ki")]
mod ki;

/// Das geöffnete Modell bleibt im Rechenkern, damit Speichern ohne Umweg über die Oberfläche geht.
/// Teilen erzeugt jeweils einen neuen Stand; Rückgängig/Wiederholen in der Oberfläche
/// schaltet zwischen den Ständen um (die Bemalung je Stand führt die Oberfläche nach).
#[derive(Default)]
struct Zustand {
    geladen: Mutex<Option<Geladen>>,
}

struct Geladen {
    pfad: PathBuf,
    staende: Vec<(u32, Arc<Modell>)>,
    aktiv: u32,
    naechste: u32,
}

/// So viele Stände bleiben für Rückgängig im Speicher (die ältesten fallen weg)
const MAX_STAENDE: usize = 10;

impl Geladen {
    fn modell(&mut self) -> Result<&mut Arc<Modell>, String> {
        let aktiv = self.aktiv;
        self.staende.iter_mut().find(|(id, _)| *id == aktiv).map(|(_, m)| m).ok_or_else(|| "Interner Fehler (Stand fehlt)".to_string())
    }
}

impl Zustand {
    fn sperre(&self) -> Result<std::sync::MutexGuard<'_, Option<Geladen>>, String> {
        self.geladen.lock().map_err(|_| "Interner Fehler (Sperre)".to_string())
    }

    fn aktuell(&self) -> Result<(Arc<Modell>, PathBuf), String> {
        let mut g = self.sperre()?;
        let g = g.as_mut().ok_or_else(|| "Es ist kein Modell geöffnet.".to_string())?;
        Ok((g.modell()?.clone(), g.pfad.clone()))
    }

    /// Neuen Stand anlegen und aktiv setzen; gibt seine Nummer zurück
    fn neuer_stand(&self, m: Modell) -> Result<u32, String> {
        let mut g = self.sperre()?;
        let g = g.as_mut().ok_or_else(|| "Es ist kein Modell geöffnet.".to_string())?;
        let id = g.naechste;
        g.naechste += 1;
        g.staende.push((id, Arc::new(m)));
        g.aktiv = id;
        while g.staende.len() > MAX_STAENDE {
            g.staende.remove(0);
        }
        Ok(id)
    }
}

/// Antwort mit Zusatzinfo und Modell: „FWT1“, Länge, JSON (auf 4 Bytes aufgefüllt), dann FWM1
fn antwort_mit_modell(info: &impl Serialize, m: &Modell) -> Result<Vec<u8>, String> {
    let mut json = serde_json::to_vec(info).map_err(|e| e.to_string())?;
    while json.len() % 4 != 0 {
        json.push(b' ');
    }
    let modell = farb_kern::uebertragung::kodieren(m);
    let mut aus = Vec::with_capacity(8 + json.len() + modell.len());
    aus.extend_from_slice(b"FWT1");
    aus.extend_from_slice(&(json.len() as u32).to_le_bytes());
    aus.extend_from_slice(&json);
    aus.extend_from_slice(&modell);
    Ok(aus)
}

#[derive(Serialize)]
struct Gespeichert {
    pfad: String,
    hinweise: Vec<String>,
    /// Womit die Datei geöffnet wurde (nur bei „In Bambu Studio öffnen“)
    programm: Option<String>,
}

/// Rechnet abseits der Oberfläche. Stürzt eine Rechnung ab, kommt eine Meldung statt gar keiner
/// Antwort (sonst wartet die Oberfläche für immer).
async fn rechnen<T: Send + 'static>(los: impl FnOnce() -> Result<T, farb_kern::Fehler> + Send + 'static) -> Result<T, String> {
    match tauri::async_runtime::spawn_blocking(los).await {
        Ok(r) => r.map_err(|e| e.to_string()),
        Err(_) => Err("Das hat bei diesem Modell nicht geklappt. Es ist nichts verändert, du kannst einfach weitermachen.".into()),
    }
}

/// Liest ein Modell und gibt es als Binärdaten (Format „FWM1“) an die Oberfläche.
/// Läuft in einem eigenen Faden, damit das Fenster bei großen Dateien nicht hängt.
#[tauri::command]
async fn modell_laden(pfad: String, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let quelle = PathBuf::from(&pfad);
    let (modell, daten) = tauri::async_runtime::spawn_blocking(move || {
        farb_kern::laden(&quelle)
            .map(|m| {
                let daten = farb_kern::uebertragung::kodieren(&m);
                (m, daten)
            })
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("Interner Fehler beim Laden: {e}"))??;
    *zustand.sperre()? = Some(Geladen { pfad: PathBuf::from(pfad), staende: vec![(0, Arc::new(modell))], aktiv: 0, naechste: 1 });
    Ok(Response::new(daten))
}

#[derive(Serialize)]
struct DruckerInfo {
    id: &'static str,
    name: &'static str,
    bett: [f32; 2],
    hoehe: f32,
}

/// Wählt den Drucker (gilt für neu geladene Modelle und fürs Speichern).
#[tauri::command]
fn drucker_setzen(id: String, aufteilung: Option<String>) -> Result<DruckerInfo, String> {
    if !farb_kern::drucker::setzen(&id) {
        return Err(format!("Diesen Drucker kennt Spoolpop nicht: {id}"));
    }
    if let Some(a) = aufteilung.as_deref().and_then(farb_kern::drucker::Aufteilung::aus_text) {
        farb_kern::drucker::aufteilung_setzen(a);
    }
    let d = farb_kern::drucker::aktuell();
    Ok(DruckerInfo { id: d.id, name: d.name, bett: d.bett, hoehe: d.hoehe })
}

#[derive(Serialize)]
struct PlatteAngepasst {
    stand: u32,
    bericht: &'static str,
}

/// Stellt das geöffnete Modell auf die Platte des gewählten Druckers um (neuer Stand).
#[tauri::command]
async fn platte_anpassen(zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let d = farb_kern::drucker::aktuell();
    let neu = farb_kern::drucker::platte_anpassen(&modell, d.bett).ok_or_else(|| "Die Platte passt schon.".to_string())?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&PlatteAngepasst { stand, bericht: d.name }, &aktiv)?))
}

/// Übernimmt die gemalte Bemalung in den Rechenkern (die Oberfläche schickt sie vor dem Speichern).
#[tauri::command]
fn bemalung_uebernehmen(
    aenderungen: Vec<farb_kern::BemalungsAenderung>,
    zustand: State<'_, Zustand>,
) -> Result<usize, String> {
    let mut geladen = zustand.sperre()?;
    let g = geladen.as_mut().ok_or_else(|| "Es ist kein Modell geöffnet.".to_string())?;
    Arc::make_mut(g.modell()?).bemalung_aendern(&aenderungen).map_err(|e| e.to_string())
}

/// Übernimmt ein geformtes Teil aus der Oberfläche (Rohdaten „FWG1“, siehe farb_kern::form).
/// Die Oberfläche schickt es, bevor der Rechenkern selbst rechnet oder speichert.
#[tauri::command]
fn form_uebernehmen(request: tauri::ipc::Request<'_>, zustand: State<'_, Zustand>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(daten) = request.body() else {
        return Err("Interner Fehler (Formdaten fehlen)".into());
    };
    let form = farb_kern::form::lesen(daten).map_err(|e| e.to_string())?;
    let mut geladen = zustand.sperre()?;
    let g = geladen.as_mut().ok_or_else(|| "Es ist kein Modell geöffnet.".to_string())?;
    Arc::make_mut(g.modell()?).form_setzen(form).map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct TeilWeg {
    stand: u32,
    bericht: farb_kern::form::Geloescht,
}

/// Löscht ein Teil (neuer Stand, Strg+Z holt es zurück).
#[tauri::command]
async fn teil_loeschen(teil: usize, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = rechnen(move || farb_kern::form::teil_loeschen(&modell, teil)).await?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&TeilWeg { stand, bericht }, &aktiv)?))
}

#[derive(Serialize)]
struct Angeordnet {
    stand: u32,
    bericht: farb_kern::auslegen::Angeordnet,
}

/// Ordnet alle Objekte der Platte nebeneinander an (neuer Stand).
#[tauri::command]
async fn objekte_anordnen(platte: u32, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = rechnen(move || farb_kern::auslegen::objekte_anordnen(&modell, platte)).await?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&Angeordnet { stand, bericht }, &aktiv)?))
}

/// Löscht ganze Objekte (Auswahl im Werkzeug Objekt; neuer Stand).
#[tauri::command]
async fn objekte_loeschen(objekte: Vec<u32>, platte: u32, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = rechnen(move || farb_kern::form::objekte_loeschen(&modell, &objekte, platte)).await?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&TeilWeg { stand, bericht }, &aktiv)?))
}

#[derive(Serialize)]
struct KoerperDa {
    stand: u32,
    bericht: farb_kern::form::Hinzugefuegt,
}

/// Fügt eine Standardform hinzu (Werkzeug „Körper“, neuer Stand).
#[tauri::command]
async fn koerper_hinzufuegen(auftrag: farb_kern::form::KoerperAuftrag, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = rechnen(move || farb_kern::form::koerper_hinzufuegen(&modell, &auftrag)).await?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&KoerperDa { stand, bericht }, &aktiv)?))
}

#[derive(Serialize)]
struct ObjektVerschoben {
    stand: u32,
    bericht: farb_kern::form::Verschoben,
}

/// Verschiebt ein Objekt auf der Platte (Werkzeug „Ansicht“, neuer Stand).
#[tauri::command]
async fn objekt_verschieben(objekte: Vec<u32>, platte: u32, dx: f64, dy: f64, dz: Option<f64>, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = rechnen(move || farb_kern::form::objekt_verschieben(&modell, &objekte, platte, dx, dy, dz.unwrap_or(0.0))).await?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&ObjektVerschoben { stand, bericht }, &aktiv)?))
}

#[derive(Serialize)]
struct ObjektGedreht {
    stand: u32,
    bericht: farb_kern::form::Gedreht,
}

/// Dreht oder kippt ein Objekt auf der Platte (Werkzeug „Ansicht“, neuer Stand).
#[tauri::command]
async fn objekt_drehen(objekte: Vec<u32>, platte: u32, matrix: [[f64; 3]; 3], zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = rechnen(move || farb_kern::form::objekt_drehen(&modell, &objekte, platte, matrix)).await?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&ObjektGedreht { stand, bericht }, &aktiv)?))
}

/// Ändert die Größe von Objekten (Faktor je Richtung, negativ = gespiegelt; neuer Stand).
#[tauri::command]
async fn objekt_skalieren(objekte: Vec<u32>, platte: u32, faktor: [f64; 3], zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = rechnen(move || farb_kern::form::objekt_skalieren(&modell, &objekte, platte, faktor)).await?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&ObjektGedreht { stand, bericht }, &aktiv)?))
}

#[derive(Serialize)]
struct ObjektKopiert {
    stand: u32,
    bericht: farb_kern::form::Kopiert,
}

/// Kopiert Objekte und stellt die Kopien daneben (neuer Stand).
#[tauri::command]
async fn objekt_kopieren(objekte: Vec<u32>, platte: u32, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = rechnen(move || farb_kern::form::objekt_kopieren(&modell, &objekte, platte)).await?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&ObjektKopiert { stand, bericht }, &aktiv)?))
}

#[derive(Serialize)]
struct ObjekteZusammengefasst {
    stand: u32,
    bericht: farb_kern::form::Zusammengefasst,
}

/// Fasst Objekte zu einem zusammen (neuer Stand).
#[tauri::command]
async fn objekte_zusammenfassen(objekte: Vec<u32>, platte: u32, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = rechnen(move || farb_kern::form::objekte_zusammenfassen(&modell, &objekte, platte)).await?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&ObjekteZusammengefasst { stand, bericht }, &aktiv)?))
}

#[derive(Serialize)]
struct ObjekteAuseinander {
    stand: u32,
    bericht: farb_kern::form::Auseinander,
}

/// Gegenstück zu Zusammenfassen: jedes Teil (bzw. lose Stück) wird ein eigenes Objekt (neuer Stand).
#[tauri::command]
async fn objekte_auseinandernehmen(objekte: Vec<u32>, platte: u32, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = rechnen(move || farb_kern::form::objekte_auseinandernehmen(&modell, &objekte, platte)).await?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&ObjekteAuseinander { stand, bericht }, &aktiv)?))
}

#[derive(Serialize)]
struct ObjekteVerschmolzen {
    stand: u32,
    bericht: farb_kern::verschmelzen::Verschmolzen,
}

/// Verschmilzt die Teile der gewählten Objekte zu einem Körper ohne innere Wände (neuer Stand).
#[tauri::command]
async fn objekte_verschmelzen(objekte: Vec<u32>, platte: u32, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = rechnen(move || farb_kern::verschmelzen::objekte_verschmelzen(&modell, &objekte, platte)).await?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&ObjekteVerschmolzen { stand, bericht }, &aktiv)?))
}

#[derive(Serialize)]
struct AufEigenePlatte {
    stand: u32,
    bericht: farb_kern::form::EigenePlatte,
}

/// Legt Objekte auf eine neue Platte (neuer Stand).
#[tauri::command]
async fn objekte_auf_neue_platte(objekte: Vec<u32>, platte: u32, teil: Option<usize>, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = match teil {
        Some(t) => farb_kern::form::teil_auf_neue_platte(&modell, t),
        None => farb_kern::form::objekte_auf_neue_platte(&modell, &objekte, platte),
    }
    .map_err(|e| e.to_string())?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&AufEigenePlatte { stand, bericht }, &aktiv)?))
}

#[derive(Serialize)]
struct Geteilt {
    /// Nummer des neuen Stands
    stand: u32,
    bericht: farb_kern::teilen::Bericht,
}

/// Trennt die angeklickte Farbfläche ab. Antwort: neuer Stand mit Bericht und Modell.
#[tauri::command]
async fn teilen(auftrag: farb_kern::teilen::Auftrag, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = tauri::async_runtime::spawn_blocking(move || farb_kern::teilen::nach_farbe_teilen(&modell, &auftrag).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("Interner Fehler beim Teilen: {e}"))??;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&Geteilt { stand, bericht }, &aktiv)?))
}

/// Trennt den markierten Bereich (Werkzeug „Bereich“) als eigenes Stück ab.
#[tauri::command]
async fn bereich_abtrennen(auftrag: farb_kern::teilen::BereichAuftrag, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = tauri::async_runtime::spawn_blocking(move || farb_kern::teilen::bereich_abtrennen(&modell, &auftrag).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("Interner Fehler beim Abtrennen: {e}"))??;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&Geteilt { stand, bericht }, &aktiv)?))
}

#[derive(Serialize)]
struct Geschnitten {
    stand: u32,
    bericht: farb_kern::schneiden::Bericht,
}

/// Schneidet Teile an einer Ebene (je Teil in seinen Koordinaten) durch.
#[tauri::command]
async fn schneiden(auftraege: Vec<farb_kern::schneiden::Auftrag>, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = tauri::async_runtime::spawn_blocking(move || farb_kern::schneiden::alle_schneiden(&modell, &auftraege).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("Interner Fehler beim Schneiden: {e}"))??;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&Geschnitten { stand, bericht }, &aktiv)?))
}

/// Freier Schnitt (0.9.7): entlang einer Linie aus Punkten (gerade in Blickrichtung durchs
/// Modell, auch zackig oder als Ausstechform) oder mit einem Körper als Form.
/// `entfernen` = Nummer des Körpers, der danach wegfällt.
#[tauri::command]
async fn frei_schneiden(auftraege: Vec<farb_kern::freischnitt::FreiAuftrag>, entfernen: Option<usize>, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = tauri::async_runtime::spawn_blocking(move || farb_kern::freischnitt::frei_schneiden(&modell, &auftraege, entfernen).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("Interner Fehler beim Schneiden: {e}"))??;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&Geschnitten { stand, bericht }, &aktiv)?))
}

/// Schichtweise reparieren: Umrisse eines Teils in den genannten Höhen (von oben gesehen).
#[tauri::command]
async fn schicht_umrisse(teil: usize, hoehen: Vec<f64>, zustand: State<'_, Zustand>) -> Result<Vec<Vec<farb_kern::schichtweise::Umriss>>, String> {
    let (modell, _) = zustand.aktuell()?;
    tauri::async_runtime::spawn_blocking(move || farb_kern::schichtweise::umrisse(&modell, teil, &hoehen).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("Interner Fehler beim Lesen der Schicht: {e}"))?
}

#[derive(Serialize)]
struct SchichtenErsetzt {
    stand: u32,
    bericht: farb_kern::schichtweise::Bericht,
}

/// Schichtweise reparieren: geänderte Schichten eines Teils neu bauen.
#[tauri::command]
async fn schichten_ersetzen(auftrag: farb_kern::schichtweise::Ersetzen, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = tauri::async_runtime::spawn_blocking(move || farb_kern::schichtweise::schichten_ersetzen(&modell, &auftrag).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("Interner Fehler beim Neubauen der Schichten: {e}"))??;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&SchichtenErsetzt { stand, bericht }, &aktiv)?))
}

/// Engstellen-Schnitt: sucht die schmalste Stelle zwischen Klickpunkt und Rest des Teils.
#[tauri::command]
async fn engstelle_suchen(suche: farb_kern::engstelle::Suche, zustand: State<'_, Zustand>) -> Result<farb_kern::engstelle::Fund, String> {
    let (modell, _) = zustand.aktuell()?;
    tauri::async_runtime::spawn_blocking(move || farb_kern::engstelle::engstelle_suchen(&modell, &suche).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("Interner Fehler bei der Suche: {e}"))?
}

/// Schnittlinien an einer Ebene, für die Vorschau vor dem Schneiden.
#[tauri::command]
async fn querschnitt(teil: usize, punkt: [f64; 3], normale: [f64; 3], nur_hier: bool, zustand: State<'_, Zustand>) -> Result<farb_kern::engstelle::Querschnitt, String> {
    let (modell, _) = zustand.aktuell()?;
    tauri::async_runtime::spawn_blocking(move || farb_kern::engstelle::querschnitt_zeigen(&modell, teil, punkt, normale, nur_hier).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("Interner Fehler bei der Vorschau: {e}"))?
}

#[derive(Serialize)]
struct Ausgelegt {
    stand: u32,
    bericht: farb_kern::auslegen::Bericht,
}

/// Legt alle Teile einer Platte zum Drucken aus (je Teil ein Objekt, flach hingelegt).
#[tauri::command]
async fn auslegen(platte: u32, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = tauri::async_runtime::spawn_blocking(move || farb_kern::auslegen::zum_drucken_auslegen(&modell, platte).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("Interner Fehler beim Auslegen: {e}"))??;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&Ausgelegt { stand, bericht }, &aktiv)?))
}

#[derive(Serialize)]
struct ScanVorschau {
    farben: Vec<String>,
    anteile: Vec<f64>,
    /// Vorgeschlagenes Filament (1-basiert) je Farbe
    slots: Vec<u8>,
}

/// Scanfarben zusammenfassen (Vorschau): „FWF1“, Länge, JSON (auf 4 Bytes aufgefüllt),
/// dann je Teil die Nummer der Farbe je Dreieck (u8, 255 = keine), aufgefüllt auf 4 Bytes.
#[tauri::command]
async fn scanfarben_vorschau(anzahl: usize, flecken: f64, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let daten = tauri::async_runtime::spawn_blocking(move || {
        let v = farb_kern::farben::zusammenfassen(&modell, anzahl, flecken);
        let info = ScanVorschau {
            farben: v.farben.iter().map(|&f| farb_kern::farbe_hex(f)).collect(),
            anteile: v.anteile.clone(),
            slots: farb_kern::farben::slots_vorschlagen(&v.farben, &modell.filamente),
        };
        let mut json = serde_json::to_vec(&info).map_err(|e| e.to_string())?;
        while json.len() % 4 != 0 {
            json.push(b' ');
        }
        let mut aus = Vec::with_capacity(8 + json.len() + v.zuordnung.iter().map(|z| z.len() + 4).sum::<usize>());
        aus.extend_from_slice(b"FWF1");
        aus.extend_from_slice(&(json.len() as u32).to_le_bytes());
        aus.extend_from_slice(&json);
        for z in &v.zuordnung {
            aus.extend_from_slice(z);
            while aus.len() % 4 != 0 {
                aus.push(0);
            }
        }
        Ok::<_, String>(aus)
    })
    .await
    .map_err(|e| format!("Interner Fehler bei den Scanfarben: {e}"))??;
    Ok(Response::new(daten))
}

#[derive(Serialize)]
struct Gefaerbt {
    stand: u32,
    bericht: farb_kern::farben::Bericht,
}

/// Färbt den Scan nach den zusammengefassten Farben (neuer Stand).
#[tauri::command]
async fn scanfarben_anwenden(auftrag: farb_kern::farben::Auftrag, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = tauri::async_runtime::spawn_blocking(move || farb_kern::farben::anwenden(&modell, &auftrag).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("Interner Fehler bei den Scanfarben: {e}"))??;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&Gefaerbt { stand, bericht }, &aktiv)?))
}

#[derive(Serialize)]
struct NurStand {
    stand: u32,
}

/// Palette: Filamentplätze mit Art und Farbe neu belegen (neuer Stand).
#[tauri::command]
async fn filamente_setzen(liste: Vec<farb_kern::farben::Palettenfilament>, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let neu = farb_kern::farben::filamente_setzen(&modell, &liste).map_err(|e| e.to_string())?;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&NurStand { stand }, &aktiv)?))
}

/// Was am Scan aufzuräumen ist: Krümel, Löcher, offener Boden (ändert nichts).
#[tauri::command]
async fn scan_befund(zustand: State<'_, Zustand>) -> Result<farb_kern::aufraeumen::Befund, String> {
    let (modell, _) = zustand.aktuell()?;
    tauri::async_runtime::spawn_blocking(move || farb_kern::aufraeumen::untersuchen(&modell))
        .await
        .map_err(|e| format!("Interner Fehler beim Untersuchen: {e}"))
}

#[derive(Serialize)]
struct Aufgeraeumt {
    stand: u32,
    bericht: farb_kern::aufraeumen::Bericht,
}

/// Räumt den Scan auf: Krümel weg, Löcher zu, Boden plan (neuer Stand).
#[tauri::command]
async fn scan_aufraeumen(auftrag: farb_kern::aufraeumen::Auftrag, zustand: State<'_, Zustand>) -> Result<Response, String> {
    let (modell, _) = zustand.aktuell()?;
    let (neu, bericht) = tauri::async_runtime::spawn_blocking(move || farb_kern::aufraeumen::aufraeumen(&modell, &auftrag).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("Interner Fehler beim Aufräumen: {e}"))??;
    let stand = zustand.neuer_stand(neu)?;
    let (aktiv, _) = zustand.aktuell()?;
    Ok(Response::new(antwort_mit_modell(&Aufgeraeumt { stand, bericht }, &aktiv)?))
}

/// Rückgängig/Wiederholen über einen Teilen- oder Schneiden-Schritt: anderen Stand aktiv setzen
#[tauri::command]
fn stand_aktivieren(stand: u32, zustand: State<'_, Zustand>) -> Result<(), String> {
    let mut geladen = zustand.sperre()?;
    let g = geladen.as_mut().ok_or_else(|| "Es ist kein Modell geöffnet.".to_string())?;
    if !g.staende.iter().any(|(id, _)| *id == stand) {
        return Err("Dieser Schritt liegt zu weit zurück, er ist nicht mehr gespeichert.".into());
    }
    g.aktiv = stand;
    Ok(())
}

/// Stände, die keine Zurück-Liste mehr braucht (z. B. nach einer Vorführung), freigeben,
/// damit sie nicht die Plätze der echten Schritte belegen. Der aktive Stand bleibt immer.
#[tauri::command]
fn staende_behalten(behalten: Vec<u32>, zustand: State<'_, Zustand>) -> Result<(), String> {
    let mut geladen = zustand.sperre()?;
    let g = geladen.as_mut().ok_or_else(|| "Es ist kein Modell geöffnet.".to_string())?;
    let aktiv = g.aktiv;
    g.staende.retain(|(id, _)| *id == aktiv || behalten.contains(id));
    Ok(())
}

/// Datei, mit der das Programm gestartet wurde („Öffnen mit“ oder Doppelklick).
#[tauri::command]
fn startdatei() -> Option<String> {
    std::env::args_os()
        .skip(1)
        .map(|a| a.to_string_lossy().into_owned())
        .find(|a| !a.starts_with('-') && PathBuf::from(a).is_file())
}

fn ausgabename(quelle: &Path) -> String {
    let stamm = quelle.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "Modell".into());
    format!("{stamm}-farbig.3mf")
}

/// Vorschlag für „Speichern unter …“: neben der Originaldatei, mit „-farbig“ im Namen.
#[tauri::command]
fn speichern_vorschlag(zustand: State<'_, Zustand>) -> Result<String, String> {
    let (_, quelle) = zustand.aktuell()?;
    Ok(quelle.with_file_name(ausgabename(&quelle)).to_string_lossy().into_owned())
}

fn gleiche_datei(a: &Path, b: &Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

async fn im_hintergrund_speichern(modell: Arc<Modell>, wahl: Einstellungen, ziel: PathBuf) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || export::speichern(&modell, wahl, &ziel).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("Interner Fehler beim Speichern: {e}"))?
}

/// Speichert als Bambu-Projekt. Die Originaldatei wird nie überschrieben.
#[tauri::command]
async fn speichern(ziel: String, einstellungen: String, zustand: State<'_, Zustand>) -> Result<Gespeichert, String> {
    let (modell, quelle) = zustand.aktuell()?;
    let mut ziel = PathBuf::from(ziel);
    if !ziel.extension().is_some_and(|e| e.eq_ignore_ascii_case("3mf")) {
        ziel.as_mut_os_string().push(".3mf");
    }
    if gleiche_datei(&ziel, &quelle) {
        return Err("Die Originaldatei wird nicht überschrieben. Bitte einen anderen Namen wählen.".into());
    }
    let hinweise = im_hintergrund_speichern(modell, Einstellungen::aus_text(&einstellungen), ziel.clone()).await?;
    Ok(Gespeichert { pfad: ziel.to_string_lossy().into_owned(), hinweise, programm: None })
}

/// Bambu Studio suchen (Standard-Installationsorte unter Windows).
fn bambu_studio() -> Option<PathBuf> {
    let mut orte = Vec::new();
    for var in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
        if let Some(p) = std::env::var_os(var) {
            orte.push(PathBuf::from(p).join("Bambu Studio").join("bambu-studio.exe"));
        }
    }
    if let Some(p) = std::env::var_os("LOCALAPPDATA") {
        orte.push(PathBuf::from(p).join("Programs").join("Bambu Studio").join("bambu-studio.exe"));
    }
    orte.into_iter().find(|p| p.is_file())
}

/// Öffnet eine Datei mit dem Programm, das Windows für .3mf eingetragen hat.
fn mit_standardprogramm(pfad: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    let programm = "explorer";
    #[cfg(target_os = "macos")]
    let programm = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let programm = "xdg-open";
    std::process::Command::new(programm).arg(pfad).spawn().map(|_| ())
}

/// Ordner des Programms unter Dokumente (bis 0.9.4 hieß er „Farb-Werkstatt“, bis 0.9.12 „Tintiq“)
fn arbeitsordner(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().document_dir().map_err(|e| format!("Dokumente-Ordner nicht gefunden: {e}"))?.join("Spoolpop"))
}

/// Beim Start: aus Dokumente\Tintiq wird Dokumente\Spoolpop. Geht es nicht, startet das Programm trotzdem.
fn arbeitsordner_umziehen(app: &tauri::AppHandle) {
    let Ok(neu) = arbeitsordner(app) else { return };
    if let Err(e) = farb_kern::umzug::umziehen(&neu.with_file_name("Tintiq"), &neu) {
        eprintln!("Der Ordner Dokumente\\Tintiq ließ sich nicht übernehmen: {e}");
    }
}

/// Wo eine Datei aus dem früheren Ordner Dokumente\Tintiq jetzt liegt (None: dort gibt es sie nicht).
/// Für „Zuletzt geöffnet“, das sich die vollen Pfade merkt.
#[tauri::command]
fn neuer_ort(pfad: String, app: tauri::AppHandle) -> Option<String> {
    let neu = arbeitsordner(&app).ok()?;
    let ziel = neu.join(Path::new(&pfad).strip_prefix(neu.with_file_name("Tintiq")).ok()?);
    ziel.is_file().then(|| ziel.to_string_lossy().into_owned())
}

/// Speichert unter Dokumente\Spoolpop und öffnet die Datei in Bambu Studio.
#[tauri::command]
async fn in_bambu_oeffnen(
    einstellungen: String,
    app: tauri::AppHandle,
    zustand: State<'_, Zustand>,
) -> Result<Gespeichert, String> {
    let (modell, quelle) = zustand.aktuell()?;
    let ordner = arbeitsordner(&app)?;
    std::fs::create_dir_all(&ordner).map_err(|e| format!("Ordner {} nicht anlegbar: {e}", ordner.display()))?;
    let ziel = ordner.join(ausgabename(&quelle));
    if gleiche_datei(&ziel, &quelle) {
        return Err("Die Datei liegt schon im Ausgabeordner. Bitte „Speichern unter …“ mit neuem Namen nutzen.".into());
    }
    let hinweise = im_hintergrund_speichern(modell, Einstellungen::aus_text(&einstellungen), ziel.clone()).await?;

    let programm = match bambu_studio() {
        Some(exe) => std::process::Command::new(exe).arg(&ziel).spawn().map(|_| "Bambu Studio"),
        None => mit_standardprogramm(&ziel).map(|_| "Standardprogramm für 3MF"),
    }
    .map_err(|e| format!("Gespeichert unter {}, aber Bambu Studio ließ sich nicht starten: {e}", ziel.display()))?;
    Ok(Gespeichert { pfad: ziel.to_string_lossy().into_owned(), hinweise, programm: Some(programm.into()) })
}

/// Beispielmodell (Pilz mit eingebauten Fehlern zum Ausprobieren), im Programm enthalten
const BEISPIEL: &[u8] = include_bytes!("../beispiel/Pilz.stl");

/// Legt das Beispiel unter Dokumente\Spoolpop\Beispiel ab (frisch, auch wenn es dort
/// schon liegt) und gibt den Pfad zurück; die Oberfläche öffnet es dann wie jede Datei.
#[tauri::command]
fn beispiel_ablegen(app: tauri::AppHandle) -> Result<String, String> {
    let ordner = arbeitsordner(&app)?.join("Beispiel");
    std::fs::create_dir_all(&ordner).map_err(|e| format!("Ordner {} nicht anlegbar: {e}", ordner.display()))?;
    let ziel = ordner.join("Pilz.stl");
    std::fs::write(&ziel, BEISPIEL).map_err(|e| format!("Beispiel nicht speicherbar ({}): {e}", ziel.display()))?;
    Ok(ziel.to_string_lossy().into_owned())
}

// ------------------------------------------------------------ Auto-Sicherung

/// Was zur Sicherung gehört (liegt als sicherung.json neben der Datei)
#[derive(Serialize, Deserialize)]
struct Sicherung {
    /// die gesicherte Datei (Bambu-Projekt)
    datei: String,
    /// die Datei, die geöffnet war
    quelle: String,
    /// Sekunden seit 1970
    zeit: u64,
}

fn sicherungsordner(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(arbeitsordner(app)?.join("Sicherung"))
}

/// Sichert den aktuellen Stand nach Dokumente\Spoolpop\Sicherung (alle paar Minuten, solange etwas
/// ungespeichert ist). Erst in eine neue Datei, dann umbenennen: ein Absturz mittendrin lässt die alte Sicherung heil.
#[tauri::command]
async fn sicherung_schreiben(einstellungen: String, app: tauri::AppHandle, zustand: State<'_, Zustand>) -> Result<(), String> {
    let (modell, quelle) = zustand.aktuell()?;
    let ordner = sicherungsordner(&app)?;
    std::fs::create_dir_all(&ordner).map_err(|e| format!("Ordner {} nicht anlegbar: {e}", ordner.display()))?;
    let stamm = quelle.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "Modell".into());
    let ziel = ordner.join(format!("{stamm}.3mf"));
    let neu = ordner.join("sicherung-neu.3mf");
    im_hintergrund_speichern(modell, Einstellungen::aus_text(&einstellungen), neu.clone()).await?;
    // Eine ältere Sicherung eines anderen Modells weg, dann die neue an ihren Platz
    if let Some(alt) = sicherung_lesen(&ordner) {
        let alt = PathBuf::from(alt.datei);
        if alt != ziel && alt.parent() == Some(ordner.as_path()) {
            let _ = std::fs::remove_file(alt);
        }
    }
    std::fs::rename(&neu, &ziel).map_err(|e| format!("Sicherung nicht speicherbar: {e}"))?;
    let zeit = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let info = Sicherung { datei: ziel.to_string_lossy().into_owned(), quelle: quelle.to_string_lossy().into_owned(), zeit };
    std::fs::write(ordner.join("sicherung.json"), serde_json::to_vec_pretty(&info).map_err(|e| e.to_string())?).map_err(|e| format!("Sicherung nicht speicherbar: {e}"))
}

fn sicherung_lesen(ordner: &Path) -> Option<Sicherung> {
    let mut s: Sicherung = serde_json::from_slice(&std::fs::read(ordner.join("sicherung.json")).ok()?).ok()?;
    // Der Ordner kann umgezogen sein (Tintiq → Spoolpop): Die Sicherung liegt immer neben ihrer Beschreibung
    let hier = ordner.join(Path::new(&s.datei).file_name()?);
    if hier.is_file() {
        s.datei = hier.to_string_lossy().into_owned();
    }
    PathBuf::from(&s.datei).is_file().then_some(s)
}

/// Gibt es eine Sicherung (das Programm wurde nicht ordentlich beendet)?
#[tauri::command]
fn sicherung_finden(app: tauri::AppHandle) -> Option<Sicherung> {
    sicherung_lesen(&sicherungsordner(&app).ok()?)
}

/// Sicherung weg (nach dem Speichern, beim ordentlichen Schließen, wenn man sie nicht will)
#[tauri::command]
fn sicherung_loeschen(app: tauri::AppHandle) {
    let Ok(ordner) = sicherungsordner(&app) else { return };
    if let Some(s) = sicherung_lesen(&ordner) {
        let datei = PathBuf::from(s.datei);
        if datei.parent() == Some(ordner.as_path()) {
            let _ = std::fs::remove_file(datei);
        }
    }
    let _ = std::fs::remove_file(ordner.join("sicherung.json"));
}

/// Nach dem Öffnen einer Sicherung: Speichern schlägt wieder den Ort der ursprünglichen Datei vor
#[tauri::command]
fn quelle_setzen(pfad: String, zustand: State<'_, Zustand>) -> Result<(), String> {
    let pfad = PathBuf::from(pfad);
    if !pfad.parent().is_some_and(|o| o.is_dir()) {
        return Ok(());
    }
    let mut g = zustand.sperre()?;
    if let Some(g) = g.as_mut() {
        g.pfad = pfad;
    }
    Ok(())
}

// ------------------------------------------------------------ Fehlerbericht

/// Abstürze im Rechenkern (Ort und Text), für den Fehlerbericht
static ABSTUERZE: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Merkt sich Abstürze. Den Ordner des Programmierers im Text braucht niemand, nur Datei und Zeile.
fn abstuerze_merken() {
    let bisher = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let ort = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
        let text = info.payload().downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| info.payload().downcast_ref::<String>().cloned()).unwrap_or_default();
        if let Ok(mut a) = ABSTUERZE.lock() {
            if a.len() < 50 {
                a.push(format!("{ort}  {text}"));
            }
        }
        bisher(info);
    }));
}

#[derive(Deserialize)]
struct BerichtAuftrag {
    /// Dateiname ohne Endung, mit Datum und Uhrzeit
    name: String,
    /// Name und Inhalt der Textdateien
    texte: Vec<(String, String)>,
    /// Bild der Ansicht als „data:image/png;base64,…“
    bild: Option<String>,
    mit_modell: bool,
    einstellungen: String,
}

/// Packt einen Fehlerbericht nach Dokumente\Spoolpop\Fehlerberichte. Es wird nichts verschickt.
#[tauri::command]
async fn fehlerbericht_schreiben(auftrag: BerichtAuftrag, app: tauri::AppHandle, zustand: State<'_, Zustand>) -> Result<String, String> {
    let offen = if auftrag.mit_modell { zustand.aktuell().ok() } else { None };
    let ordner = arbeitsordner(&app)?.join("Fehlerberichte");
    tauri::async_runtime::spawn_blocking(move || {
        use farb_kern::fehlerbericht::{bild_lesen, freier_name, schreiben, Bericht};
        std::fs::create_dir_all(&ordner).map_err(|e| format!("Ordner {} nicht anlegbar: {e}", ordner.display()))?;
        let mut dateien: Vec<(String, Vec<u8>)> = auftrag.texte.into_iter().map(|(n, t)| (n, t.into_bytes())).collect();
        if let Some(b) = auftrag.bild.as_deref().and_then(bild_lesen) {
            dateien.push(("ansicht.png".into(), b));
        }
        let abstuerze = ABSTUERZE.lock().map(|a| a.join("\r\n")).unwrap_or_default();
        if !abstuerze.is_empty() {
            dateien.push(("rechenkern.txt".into(), abstuerze.into_bytes()));
        }
        let ziel = freier_name(&ordner, &auftrag.name);
        let bericht = Bericht {
            dateien,
            modell: offen.as_ref().map(|(m, _)| (&**m, Einstellungen::aus_text(&auftrag.einstellungen))),
            original: offen.as_ref().map(|(_, p)| p.as_path()),
        };
        schreiben(&bericht, &ziel).map_err(|e| format!("Der Fehlerbericht ließ sich nicht speichern: {e}"))?;
        Ok(ziel.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| format!("Interner Fehler beim Fehlerbericht: {e}"))?
}

/// Zeigt eine Datei im Explorer (markiert).
#[tauri::command]
fn im_ordner_zeigen(pfad: String) -> Result<(), String> {
    let pfad = PathBuf::from(pfad);
    #[cfg(windows)]
    let r = {
        use std::os::windows::process::CommandExt;
        // Explorer erwartet die Anführungszeichen nur um den Pfad, nicht um „/select,“
        std::process::Command::new("explorer").raw_arg(format!("/select,\"{}\"", pfad.display())).spawn().map(|_| ())
    };
    #[cfg(not(windows))]
    let r = mit_standardprogramm(pfad.parent().unwrap_or(Path::new(".")));
    r.map_err(|e| format!("Explorer ließ sich nicht öffnen: {e}"))
}

/// Alle Befehle für die Oberfläche; `$extra` hängt die KI-Befehle an, wenn es sie gibt
macro_rules! befehle {
    ($($extra:path),*) => {
        tauri::generate_handler![
            modell_laden,
            drucker_setzen,
            platte_anpassen,
            bemalung_uebernehmen,
            form_uebernehmen,
            teil_loeschen,
            koerper_hinzufuegen,
            objekt_verschieben,
            objekt_drehen,
            objekt_skalieren,
            objekt_kopieren,
            objekte_zusammenfassen,
            objekte_auseinandernehmen,
            objekte_verschmelzen,
            objekte_auf_neue_platte,
            objekte_loeschen,
            objekte_anordnen,
            teilen,
            bereich_abtrennen,
            schneiden,
            frei_schneiden,
            schicht_umrisse,
            schichten_ersetzen,
            engstelle_suchen,
            querschnitt,
            auslegen,
            scanfarben_vorschau,
            scanfarben_anwenden,
            filamente_setzen,
            scan_befund,
            scan_aufraeumen,
            stand_aktivieren,
            staende_behalten,
            startdatei,
            neuer_ort,
            speichern_vorschlag,
            speichern,
            in_bambu_oeffnen,
            im_ordner_zeigen,
            beispiel_ablegen,
            sicherung_schreiben,
            sicherung_finden,
            sicherung_loeschen,
            quelle_setzen,
            fehlerbericht_schreiben,
            $($extra),*
        ]
    };
}

#[cfg(not(feature = "ki"))]
fn handler() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    befehle!()
}

#[cfg(feature = "ki")]
fn handler() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    befehle!(ki::ki_status, ki::ki_schluessel_setzen, ki::ki_einstellen, ki::ki_claude, ki::ki_ansichten_speichern)
}

fn main() {
    abstuerze_merken();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Zustand::default())
        .setup(|app| {
            arbeitsordner_umziehen(app.handle());
            Ok(())
        })
        .invoke_handler(handler())
        .run(tauri::generate_context!())
        .expect("Spoolpop konnte nicht starten");
}
