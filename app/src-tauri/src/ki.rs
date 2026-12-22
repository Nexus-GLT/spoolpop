//! KI-Zusatz (nur im Bau mit `--features ki`): Chat mit Claude über das offizielle Anthropic-SDK.
//!
//! Der Schlüssel bleibt hier im Rechenkern (Windows-Anmeldeinformationsverwaltung), die Oberfläche
//! sieht ihn nie. Die Oberfläche schickt den Gesprächsverlauf als JSON, dieser Teil setzt Modell
//! und Höchstlänge selbst, prüft den Kostendeckel, ruft Claude einmal auf und schreibt die Kosten
//! mit. Werkzeuge führt die Oberfläche aus (sie hält das Modell), danach kommt der nächste Schritt.
//!
//! Netz-Ziel (Datenschutz-Check 3): nur `https://api.anthropic.com` (Standard des SDK), damit der
//! Chat Claude erreicht. Ein Testserver lässt sich nur in Entwicklungs-Bauten einstellen.
//! Ins Protokoll kommen keine Chat-Texte, nur Modell, Dauer und Kosten.

use std::path::{Path, PathBuf};
use std::time::Instant;

use anthropic::types::messages::MessageCreateParams;
use anthropic::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::Manager;

/// Erlaubte Modelle (Anthropic-Preise in US-Dollar je Million Tokens, Stand 11/2026)
pub const MODELLE: [Preis; 2] = [
    Preis { modell: "claude-haiku-5-5", name: "Claude Haiku 5.5", ein: 0.10, aus: 0.50, cache_lesen: 0.01, cache_schreiben: 0.125 },
    Preis { modell: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", ein: 2.00, aus: 10.00, cache_lesen: 0.10, cache_schreiben: 2.50 },
];
/// Höchstens so viele Tokens je Antwort (ein Plan und ein paar Werkzeug-Aufrufe brauchen wenig)
const MAX_TOKENS: i64 = 4096;
/// Größte Anfrage, die die Oberfläche schicken darf (Bilder sind schon verkleinert)
const MAX_ANFRAGE: usize = 8 * 1024 * 1024;

#[derive(Clone, Copy, Debug)]
pub struct Preis {
    pub modell: &'static str,
    pub name: &'static str,
    pub ein: f64,
    pub aus: f64,
    pub cache_lesen: f64,
    pub cache_schreiben: f64,
}

/// Einstellungen in `ki.json` im Konfigurationsordner der App
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Einstellungen {
    pub modell: String,
    /// Monatsdeckel in US-Cent
    pub deckel_monat_ct: f64,
    /// Deckel je Auftrag (ein Satz im Chat mit allen Schritten) in US-Cent
    pub deckel_auftrag_ct: f64,
    /// „eigen“ = eigener Claude-Schlüssel, „relais“ = Spoolpop-Guthaben über das KI-Relais
    #[serde(default = "weg_eigen")]
    pub weg: String,
    /// Adresse des KI-Relais (nur https), z. B. https://ki-relais.<konto>.workers.dev
    #[serde(default)]
    pub relais_adresse: String,
}

fn weg_eigen() -> String {
    "eigen".into()
}

/// Prüft die Relais-Adresse: nur https, nur Rechnername (ohne Pfad, Anmeldedaten oder Leerzeichen)
pub fn relais_adresse_pruefen(a: &str) -> Result<String, String> {
    let a = a.trim().trim_end_matches('/');
    if a.is_empty() {
        return Ok(String::new());
    }
    let rest = a.strip_prefix("https://").ok_or("Die Relais-Adresse muss mit https:// beginnen.")?;
    let ok = !rest.is_empty()
        && rest.len() < 200
        && rest.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        && rest.contains('.');
    if ok { Ok(a.to_string()) } else { Err("Die Relais-Adresse sieht nicht richtig aus (nur https://name.domain, ohne Pfad).".into()) }
}

impl Default for Einstellungen {
    fn default() -> Self {
        Self { modell: MODELLE[0].modell.into(), deckel_monat_ct: 1000.0, deckel_auftrag_ct: 200.0, weg: weg_eigen(), relais_adresse: String::new() }
    }
}

/// Kosten des laufenden Monats in `ki-kosten.json`
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Kostenbuch {
    pub monat: String,
    pub ct: f64,
    pub schritte: u32,
}

#[derive(Serialize)]
pub struct Status {
    pub claude: bool,
    pub fal: bool,
    pub relais: bool,
    pub einstellungen: Einstellungen,
    pub monat_ct: f64,
    pub modelle: Vec<(String, String)>,
}

#[derive(Serialize, Debug)]
pub struct Antwort {
    pub nachricht: Value,
    pub kosten_ct: f64,
    pub monat_ct: f64,
}

pub fn preis(modell: &str) -> Option<Preis> {
    MODELLE.iter().copied().find(|p| p.modell == modell)
}

/// Kosten eines Schritts in US-Cent aus der Nutzung, die Claude meldet
pub fn kosten_ct(p: &Preis, nutzung: &Value) -> f64 {
    let n = |k: &str| nutzung.get(k).and_then(Value::as_f64).unwrap_or(0.0);
    let dollar = n("input_tokens") * p.ein + n("output_tokens") * p.aus + n("cache_read_input_tokens") * p.cache_lesen + n("cache_creation_input_tokens") * p.cache_schreiben;
    dollar / 1_000_000.0 * 100.0
}

/// Laufender Monat als „JJJJ-MM“ (UTC reicht für den Deckel)
pub fn monat_jetzt() -> String {
    let tage = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() / 86_400).unwrap_or(0) as i64;
    // Tage seit 1970 → Jahr und Monat (Howard Hinnant, „civil_from_days“)
    let z = tage + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}")
}

fn lesen<T: for<'de> Deserialize<'de> + Default>(pfad: &Path) -> T {
    std::fs::read(pfad).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn schreiben<T: Serialize>(pfad: &Path, wert: &T) -> Result<(), String> {
    if let Some(o) = pfad.parent() {
        std::fs::create_dir_all(o).map_err(|e| format!("Ordner für die KI-Einstellungen: {e}"))?;
    }
    let json = serde_json::to_vec_pretty(wert).map_err(|e| e.to_string())?;
    std::fs::write(pfad, json).map_err(|e| format!("KI-Einstellungen speichern: {e}"))
}

/// Ordner für `ki.json` und `ki-kosten.json`
fn ordner(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(|e| format!("Konfigurationsordner nicht gefunden: {e}"))
}

pub fn einstellungen_lesen(ordner: &Path) -> Einstellungen {
    let mut e: Einstellungen = lesen(&ordner.join("ki.json"));
    if preis(&e.modell).is_none() {
        e.modell = MODELLE[0].modell.into();
    }
    e.deckel_monat_ct = e.deckel_monat_ct.clamp(0.0, 100_000.0);
    e.deckel_auftrag_ct = e.deckel_auftrag_ct.clamp(0.0, 10_000.0);
    e
}

pub fn kostenbuch_lesen(ordner: &Path) -> Kostenbuch {
    let k: Kostenbuch = lesen(&ordner.join("ki-kosten.json"));
    if k.monat == monat_jetzt() {
        k
    } else {
        Kostenbuch { monat: monat_jetzt(), ..Default::default() }
    }
}

// ------------------------------------------------------------ Schlüssel

/// Dienste, für die ein Schlüssel gespeichert werden darf
const DIENSTE: [&str; 3] = ["claude", "fal", "relais"];

fn dienst_pruefen(dienst: &str) -> Result<(), String> {
    if DIENSTE.contains(&dienst) {
        Ok(())
    } else {
        Err(format!("Unbekannter Dienst „{dienst}“"))
    }
}

#[cfg(windows)]
mod tresor {
    //! Windows-Anmeldeinformationsverwaltung: der Schlüssel landet nicht in einer Datei, also auch
    //! nicht in einer Sicherung oder einem Fehlerbericht.
    fn eintrag(dienst: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new("Spoolpop KI", dienst).map_err(|e| format!("Tresor: {e}"))
    }
    pub fn lesen(_ordner: &std::path::Path, dienst: &str) -> Option<String> {
        eintrag(dienst).ok()?.get_password().ok()
    }
    pub fn setzen(_ordner: &std::path::Path, dienst: &str, wert: &str) -> Result<(), String> {
        let e = eintrag(dienst)?;
        if wert.is_empty() {
            match e.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(f) => Err(format!("Tresor: {f}")),
            }
        } else {
            e.set_password(wert).map_err(|f| format!("Tresor: {f}"))
        }
    }
}

#[cfg(not(windows))]
mod tresor {
    //! Nur für Entwicklung und Prüfstand unter Linux: Datei mit Rechten nur für den Nutzer.
    use std::path::Path;
    fn datei(ordner: &Path) -> std::path::PathBuf {
        ordner.join("ki-schluessel.json")
    }
    pub fn lesen(ordner: &Path, dienst: &str) -> Option<String> {
        let m: std::collections::BTreeMap<String, String> = super::lesen(&datei(ordner));
        m.get(dienst).cloned()
    }
    pub fn setzen(ordner: &Path, dienst: &str, wert: &str) -> Result<(), String> {
        let mut m: std::collections::BTreeMap<String, String> = super::lesen(&datei(ordner));
        if wert.is_empty() {
            m.remove(dienst);
        } else {
            m.insert(dienst.into(), wert.into());
        }
        super::schreiben(&datei(ordner), &m)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(datei(ordner), std::fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }
}

/// Grobe Prüfung, damit ein Tippfehler gleich auffällt (der Dienst prüft dann richtig)
pub fn schluessel_pruefen(dienst: &str, wert: &str) -> Result<(), String> {
    if wert.is_empty() {
        return Ok(());
    }
    if wert.len() > 400 || wert.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Der Schlüssel enthält Leerzeichen oder ist zu lang. Bitte noch einmal ganz kopieren.".into());
    }
    if dienst == "relais" && !wert.starts_with("kr_") {
        return Err("Ein Spoolpop-Guthaben-Schlüssel beginnt mit „kr_“.".into());
    }
    if dienst == "claude" && !wert.starts_with("sk-ant-") {
        return Err("Ein Claude-Schlüssel beginnt mit „sk-ant-“. Du findest ihn in der Claude Console unter API Keys.".into());
    }
    Ok(())
}

// ------------------------------------------------------------ Ein Schritt mit Claude

/// Baut die Anfrage aus dem Verlauf der Oberfläche. Modell und Höchstlänge setzt dieser Teil,
/// gefährliche oder teure Zusätze (Server-Werkzeuge, schnelle Stufe) fallen weg.
pub fn anfrage_bauen(mut anfrage: Value, e: &Einstellungen) -> Result<MessageCreateParams, String> {
    let o = anfrage.as_object_mut().ok_or("Die Anfrage ist kein JSON-Objekt")?;
    for weg in ["stream", "speed", "service_tier", "container", "mcp_servers", "metadata", "inference_geo", "user_profile_id", "workspace_id"] {
        o.remove(weg);
    }
    // Nur eigene Werkzeuge (mit input_schema), keine Server-Werkzeuge wie Websuche
    if let Some(Value::Array(t)) = o.get_mut("tools") {
        t.retain(|w| w.get("input_schema").is_some() && w.get("type").is_none_or(|x| x == "custom"));
    }
    o.insert("model".into(), Value::String(e.modell.clone()));
    o.insert("max_tokens".into(), Value::from(MAX_TOKENS));
    serde_json::from_value::<MessageCreateParams>(anfrage).map_err(|f| format!("Anfrage passt nicht: {f}"))
}

/// Ruft Claude einmal auf. Prüft vorher die Deckel und schreibt danach die Kosten ins Buch.
pub async fn schritt(client: &Client, ordner: &Path, anfrage: Value, auftrag_bisher_ct: f64) -> Result<Antwort, String> {
    let e = einstellungen_lesen(ordner);
    let mut buch = kostenbuch_lesen(ordner);
    if buch.ct >= e.deckel_monat_ct {
        return Err(format!(
            "Der Monatsdeckel von {} $ ist erreicht. Du kannst ihn in den KI-Einstellungen hochsetzen.",
            format!("{:.2}", e.deckel_monat_ct / 100.0).replace('.', ",")
        ));
    }
    if auftrag_bisher_ct >= e.deckel_auftrag_ct {
        return Err(format!("Dieser Auftrag hat schon {:.0} ct gekostet (Deckel {:.0} ct). Ich höre hier auf.", auftrag_bisher_ct, e.deckel_auftrag_ct));
    }
    let p = preis(&e.modell).unwrap_or(MODELLE[0]);
    let params = anfrage_bauen(anfrage, &e)?;
    let start = Instant::now();
    let nachricht = client.messages().create(params).await.map_err(fehlertext)?;
    let nachricht = serde_json::to_value(&nachricht).map_err(|f| f.to_string())?;
    let kosten = kosten_ct(&p, nachricht.get("usage").unwrap_or(&Value::Null));
    buch.ct += kosten;
    buch.schritte += 1;
    schreiben(&ordner.join("ki-kosten.json"), &buch)?;
    // Ins Protokoll nur Zahlen, nie Text
    eprintln!("[Spoolpop] KI-Schritt {}: {:.0} ms, {:.3} ct", p.name, start.elapsed().as_millis(), kosten);
    Ok(Antwort { nachricht, kosten_ct: kosten, monat_ct: buch.ct })
}

/// Verständliche Meldungen statt technischer Fehler
fn fehlertext(f: impl std::fmt::Display) -> String {
    let t = f.to_string();
    let k = t.to_lowercase();
    if k.contains("401") || k.contains("authentication") {
        "Claude kennt diesen Schlüssel nicht. Prüf ihn in den KI-Einstellungen.".into()
    } else if k.contains("429") || k.contains("rate") {
        "Claude ist gerade ausgelastet. Versuch es in einer Minute noch einmal.".into()
    } else if k.contains("402") || k.contains("credit") || k.contains("balance") {
        "Das Guthaben ist aufgebraucht (Claude Console oder Spoolpop-Guthaben).".into()
    } else if k.contains("connect") || k.contains("dns") || k.contains("timed out") || k.contains("timeout") {
        "Claude ist nicht erreichbar. Ist der Rechner online?".into()
    } else {
        format!("Claude hat einen Fehler gemeldet: {}", t.chars().take(300).collect::<String>())
    }
}

fn client_fuer(ordner: &Path) -> Result<Client, String> {
    let e = einstellungen_lesen(ordner);
    let mut b = if e.weg == "relais" {
        // Netz-Ziel: das eigene KI-Relais (Cloudflare Worker), es spricht dieselbe Sprache wie die Claude-API
        // und rechnet über das Spoolpop-Guthaben ab. Der Anthropic-Schlüssel liegt dort, nicht hier.
        let schluessel = tresor::lesen(ordner, "relais").ok_or("Es ist noch kein Guthaben-Schlüssel eingetragen.")?;
        let adresse = relais_adresse_pruefen(&e.relais_adresse)?;
        if adresse.is_empty() {
            return Err("Es ist noch keine Relais-Adresse eingetragen.".into());
        }
        Client::builder().api_key(schluessel).base_url(adresse).max_retries(2)
    } else {
        // Netz-Ziel: api.anthropic.com (Standard des SDK), mit dem eigenen Schlüssel des Nutzers
        let schluessel = tresor::lesen(ordner, "claude").ok_or("Es ist noch kein Claude-Schlüssel eingetragen.")?;
        Client::builder().api_key(schluessel).max_retries(2)
    };
    // Nachgebauter Server für den Prüfstand, nur in Entwicklungs-Bauten (der Installer kann das nicht)
    if cfg!(debug_assertions) {
        if let Ok(url) = std::env::var("SPOOLPOP_KI_TESTSERVER") {
            b = b.base_url(url);
        }
    }
    b.build().map_err(|e| format!("Claude-Verbindung: {e}"))
}

// ------------------------------------------------------------ Befehle für die Oberfläche

#[tauri::command]
pub fn ki_status(app: tauri::AppHandle) -> Result<Status, String> {
    let o = ordner(&app)?;
    Ok(Status {
        claude: tresor::lesen(&o, "claude").is_some(),
        fal: tresor::lesen(&o, "fal").is_some(),
        relais: tresor::lesen(&o, "relais").is_some(),
        einstellungen: einstellungen_lesen(&o),
        monat_ct: kostenbuch_lesen(&o).ct,
        modelle: MODELLE.iter().map(|p| (p.modell.to_string(), p.name.to_string())).collect(),
    })
}

#[tauri::command]
pub fn ki_schluessel_setzen(app: tauri::AppHandle, dienst: String, schluessel: String) -> Result<(), String> {
    dienst_pruefen(&dienst)?;
    let wert = schluessel.trim();
    schluessel_pruefen(&dienst, wert)?;
    tresor::setzen(&ordner(&app)?, &dienst, wert)
}

#[tauri::command]
pub fn ki_einstellen(app: tauri::AppHandle, einstellungen: Einstellungen) -> Result<Einstellungen, String> {
    let o = ordner(&app)?;
    let mut einstellungen = einstellungen;
    if preis(&einstellungen.modell).is_none() {
        return Err("Unbekanntes Modell".into());
    }
    if einstellungen.weg != "eigen" && einstellungen.weg != "relais" {
        return Err("Unbekannter Weg".into());
    }
    einstellungen.relais_adresse = relais_adresse_pruefen(&einstellungen.relais_adresse)?;
    schreiben(&o.join("ki.json"), &einstellungen)?;
    Ok(einstellungen_lesen(&o))
}

#[tauri::command]
pub async fn ki_claude(app: tauri::AppHandle, anfrage: Value, auftrag_ct: f64) -> Result<Antwort, String> {
    if anfrage.to_string().len() > MAX_ANFRAGE {
        return Err("Die Anfrage ist zu groß (zu viele oder zu große Bilder).".into());
    }
    let o = ordner(&app)?;
    let client = client_fuer(&o)?;
    schritt(&client, &o, anfrage, auftrag_ct.max(0.0)).await
}

/// Speichert Ansichten (PNG aus der Oberfläche) nach Dokumente\Spoolpop\Ansichten, für MakerLab
/// und später die Stil-Übertragung. Verschickt nichts.
#[tauri::command]
pub fn ki_ansichten_speichern(app: tauri::AppHandle, name: String, bilder: Vec<(String, String)>) -> Result<String, String> {
    use base64::Engine;
    let ziel = super::arbeitsordner(&app)?.join("Ansichten");
    std::fs::create_dir_all(&ziel).map_err(|e| format!("Ordner Ansichten: {e}"))?;
    let name = sauberer_name(&name);
    let mut erster = None;
    for (richtung, url) in bilder.iter().take(8) {
        let daten = url.strip_prefix("data:image/png;base64,").ok_or("Bild ist kein PNG")?;
        let bytes = base64::engine::general_purpose::STANDARD.decode(daten).map_err(|e| format!("Bild: {e}"))?;
        let pfad = ziel.join(format!("{name}-{}.png", sauberer_name(richtung)));
        std::fs::write(&pfad, bytes).map_err(|e| format!("Bild speichern: {e}"))?;
        erster.get_or_insert(pfad);
    }
    Ok(erster.ok_or("Keine Bilder")?.display().to_string())
}

/// Nur Buchstaben, Ziffern, Minus und Unterstrich im Dateinamen (Eingabe von außen)
pub fn sauberer_name(name: &str) -> String {
    let s: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .take(60)
        .collect();
    if s.trim_matches('_').is_empty() {
        "modell".into()
    } else {
        s
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use anthropic::transport::mock::MockHttpClient;
    use serde_json::json;

    fn tmp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("spoolpop-ki-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    fn antwort(eingabe: i64, ausgabe: i64) -> String {
        json!({
            "id": "msg_test", "type": "message", "role": "assistant", "model": "claude-haiku-5-5",
            "content": [{"type": "text", "text": "Hallo"}],
            "stop_reason": "end_turn", "stop_sequence": null,
            "usage": {"input_tokens": eingabe, "output_tokens": ausgabe}
        })
        .to_string()
    }

    fn client(mock: &MockHttpClient) -> Client {
        Client::builder().api_key("sk-ant-test").max_retries(0).http_client(mock.clone()).build().unwrap()
    }

    #[test]
    fn kosten_haiku_und_sonnet() {
        let u = json!({"input_tokens": 1_000_000, "output_tokens": 100_000});
        assert!((kosten_ct(&MODELLE[0], &u) - 15.0).abs() < 1e-9); // 0,10 $ + 0,05 $
        assert!((kosten_ct(&MODELLE[1], &u) - 300.0).abs() < 1e-9); // 2 $ + 1 $
        let c = json!({"input_tokens": 0, "output_tokens": 0, "cache_read_input_tokens": 1_000_000});
        assert!((kosten_ct(&MODELLE[1], &c) - 10.0).abs() < 1e-9);
    }

    #[test]
    fn monat_hat_form() {
        let m = monat_jetzt();
        assert_eq!(m.len(), 7);
        assert!(m.starts_with("20"));
    }

    #[test]
    fn anfrage_setzt_modell_und_wirft_zusaetze_raus() {
        let e = Einstellungen::default();
        let a = json!({
            "model": "claude-fable-5-2", "max_tokens": 128000, "speed": "fast",
            "messages": [{"role": "user", "content": "Hallo"}],
            "tools": [
                {"name": "bild_machen", "description": "x", "input_schema": {"type": "object", "properties": {}}},
                {"type": "web_search_20260318", "name": "web_search"}
            ]
        });
        let p = serde_json::to_value(anfrage_bauen(a, &e).unwrap()).unwrap();
        assert_eq!(p["model"], "claude-haiku-5-5");
        assert_eq!(p["max_tokens"], MAX_TOKENS);
        assert!(p.get("speed").is_none());
        assert_eq!(p["tools"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn schluessel_grob_pruefen() {
        assert!(schluessel_pruefen("claude", "sk-ant-api03-abc").is_ok());
        assert!(schluessel_pruefen("claude", "abc").is_err());
        assert!(schluessel_pruefen("claude", "sk-ant- x").is_err());
        assert!(schluessel_pruefen("relais", "kr_abc123").is_ok());
        assert!(schluessel_pruefen("relais", "sk-ant-abc").is_err());
    }

    #[test]
    fn relais_adresse() {
        assert_eq!(relais_adresse_pruefen("https://ki-relais.beispiel.workers.dev/").unwrap(), "https://ki-relais.beispiel.workers.dev");
        assert_eq!(relais_adresse_pruefen("").unwrap(), "");
        assert!(relais_adresse_pruefen("http://ki-relais.beispiel.dev").is_err());
        assert!(relais_adresse_pruefen("https://a.dev/v1/messages").is_err());
        assert!(relais_adresse_pruefen("https://nutzer:pw@a.dev").is_err());
        assert!(relais_adresse_pruefen("https://localhost").is_err());
        assert!(schluessel_pruefen("fal", "").is_ok());
        assert!(dienst_pruefen("openai").is_err());
    }

    #[test]
    fn name_ohne_pfad() {
        assert_eq!(sauberer_name("../../Windows/x"), "______Windows_x");
        assert_eq!(sauberer_name("Batman Zwerg"), "Batman_Zwerg");
        assert_eq!(sauberer_name("///"), "modell");
    }

    #[test]
    fn schluessel_datei_unter_linux() {
        let o = tmp("tresor");
        tresor::setzen(&o, "claude", "sk-ant-x").unwrap();
        assert_eq!(tresor::lesen(&o, "claude").as_deref(), Some("sk-ant-x"));
        tresor::setzen(&o, "claude", "").unwrap();
        assert!(tresor::lesen(&o, "claude").is_none());
    }

    #[tokio::test]
    async fn schritt_bucht_kosten_und_schickt_haiku() {
        let o = tmp("schritt");
        let mock = MockHttpClient::new();
        mock.push_json(200, antwort(10_000, 1_000));
        let a = json!({"model": "x", "max_tokens": 1, "messages": [{"role": "user", "content": "Hallo"}]});
        let r = schritt(&client(&mock), &o, a, 0.0).await.unwrap();
        assert_eq!(r.nachricht["content"][0]["text"], "Hallo");
        // 10 000 × 0,10 $ + 1 000 × 0,50 $ je Million = 0,0015 $ = 0,15 ct
        assert!((r.kosten_ct - 0.15).abs() < 1e-9);
        assert!((kostenbuch_lesen(&o).ct - 0.15).abs() < 1e-9);
        let gesendet: Value = serde_json::from_slice(&mock.requests()[0].body).unwrap();
        // Das SDK schickt den Schlüssel als „Authorization: Bearer“, das KI-Relais nimmt beides
        let h = &mock.requests()[0].headers; assert!(h.get("x-api-key").is_some() || h.get("authorization").is_some());
        assert_eq!(gesendet["model"], "claude-haiku-5-5");
        assert_eq!(gesendet["max_tokens"], MAX_TOKENS);
    }

    #[tokio::test]
    async fn deckel_halten_auf() {
        let o = tmp("deckel");
        schreiben(&o.join("ki-kosten.json"), &Kostenbuch { monat: monat_jetzt(), ct: 1000.0, schritte: 3 }).unwrap();
        let mock = MockHttpClient::new();
        let a = json!({"messages": [{"role": "user", "content": "Hallo"}]});
        let f = schritt(&client(&mock), &o, a.clone(), 0.0).await.unwrap_err();
        assert!(f.contains("Monatsdeckel"), "{f}");
        assert!(mock.requests().is_empty(), "nichts geschickt");
        schreiben(&o.join("ki-kosten.json"), &Kostenbuch::default()).unwrap();
        let f = schritt(&client(&mock), &o, a, 250.0).await.unwrap_err();
        assert!(f.contains("Deckel"), "{f}");
        assert!(mock.requests().is_empty());
    }

    #[tokio::test]
    async fn falscher_schluessel_verstaendlich() {
        let o = tmp("fehler");
        let mock = MockHttpClient::new();
        mock.push_json(401, r#"{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}"#);
        let a = json!({"messages": [{"role": "user", "content": "Hallo"}]});
        let f = schritt(&client(&mock), &o, a, 0.0).await.unwrap_err();
        assert!(f.contains("Schlüssel"), "{f}");
        assert_eq!(kostenbuch_lesen(&o).schritte, 0);
    }
}
