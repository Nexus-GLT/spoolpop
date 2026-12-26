//! Formen: geformte Teile aus der Oberfläche übernehmen und Teile löschen.
//!
//! Das Formen-Werkzeug (Ziehen, Greifen, Glätten) rechnet in der Oberfläche, damit jeder
//! Tupfer sofort zu sehen ist. Bevor der Rechenkern selbst rechnet oder speichert, schickt
//! die Oberfläche jedes geänderte Teil komplett („FWG1“, siehe `formKodieren` in
//! src/formen.ts): Kennung, u32 Länge, JSON-Kopf (auf 4 Byte aufgefüllt), dann wie ein
//! Teil im Format FWM1 (siehe [`crate::uebertragung`]): Punkte, Dreiecke, Filament,
//! ggf. Scanfarben, Nummern und Texte der fein bemalten Dreiecke.

use serde::{Deserialize, Serialize};

use crate::{bemalung, format_fehler, Fehler, Modell, Teil};

/// Ein geformtes Teil, wie es die Oberfläche schickt
#[derive(Debug, Clone, PartialEq)]
pub struct Teilform {
    pub teil: usize,
    pub positionen: Vec<[f32; 3]>,
    pub dreiecke: Vec<[u32; 3]>,
    pub filament: Vec<u8>,
    pub scanfarben: Vec<[u8; 3]>,
    /// Bemalungstext je Dreieck (nur fein bemalte)
    pub bemalung: Vec<Option<Box<str>>>,
}

#[derive(Deserialize)]
struct Kopf {
    teil: usize,
    punkte: usize,
    dreiecke: usize,
    farbig: bool,
    geteilt: usize,
}

struct Leser<'a> {
    b: &'a [u8],
    pos: usize,
}

impl<'a> Leser<'a> {
    fn nimm(&mut self, n: usize) -> Result<&'a [u8], Fehler> {
        let ende = self.pos.checked_add(n).filter(|&e| e <= self.b.len()).ok_or_else(|| format_fehler("Formdaten sind unvollständig"))?;
        let s = &self.b[self.pos..ende];
        self.pos = ende;
        Ok(s)
    }

    fn u32(&mut self) -> Result<u32, Fehler> {
        Ok(u32::from_le_bytes(self.nimm(4)?.try_into().unwrap()))
    }

    fn auffuellen(&mut self) {
        self.pos = self.pos.div_ceil(4) * 4;
    }
}

/// Liest ein geformtes Teil („FWG1“)
pub fn lesen(b: &[u8]) -> Result<Teilform, Fehler> {
    if b.len() < 8 || &b[..4] != b"FWG1" {
        return Err(format_fehler("Formdaten: unbekanntes Format"));
    }
    let mut l = Leser { b, pos: 4 };
    let laenge = l.u32()? as usize;
    let kopf: Kopf = serde_json::from_slice(l.nimm(laenge)?).map_err(|e| format_fehler(format!("Formdaten: {e}")))?;
    l.auffuellen();
    // Grobe Obergrenze, damit kaputte Zahlen nicht riesige Puffer anlegen
    if kopf.punkte > b.len() / 12 || kopf.dreiecke > b.len() / 12 || kopf.geteilt > kopf.dreiecke {
        return Err(format_fehler("Formdaten: Größen passen nicht"));
    }
    let positionen = l
        .nimm(kopf.punkte * 12)?
        .chunks_exact(12)
        .map(|c| [0, 1, 2].map(|k| f32::from_le_bytes(c[k * 4..k * 4 + 4].try_into().unwrap())))
        .collect::<Vec<_>>();
    let dreiecke = l
        .nimm(kopf.dreiecke * 12)?
        .chunks_exact(12)
        .map(|c| [0, 1, 2].map(|k| u32::from_le_bytes(c[k * 4..k * 4 + 4].try_into().unwrap())))
        .collect::<Vec<_>>();
    let filament = l.nimm(kopf.dreiecke)?.to_vec();
    l.auffuellen();
    let scanfarben = if kopf.farbig {
        let s = l.nimm(kopf.dreiecke * 3)?.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect();
        l.auffuellen();
        s
    } else {
        Vec::new()
    };
    let mut bemalung: Vec<Option<Box<str>>> = vec![None; kopf.dreiecke];
    if kopf.geteilt > 0 {
        let nummern: Vec<u32> = l.nimm(kopf.geteilt * 4)?.chunks_exact(4).map(|c| u32::from_le_bytes(c.try_into().unwrap())).collect();
        let textlaenge = l.u32()? as usize;
        let texte = std::str::from_utf8(l.nimm(textlaenge)?).map_err(|_| format_fehler("Formdaten: Bemalung ist kein Text"))?;
        let texte: Vec<&str> = texte.split('\n').collect();
        if texte.len() != nummern.len() {
            return Err(format_fehler("Formdaten: Zahl der Bemalungen passt nicht"));
        }
        for (n, t) in nummern.into_iter().zip(texte) {
            let d = n as usize;
            if d >= bemalung.len() || bemalung::auswerten(t).is_none() {
                return Err(format_fehler("Formdaten: ungültige Bemalung"));
            }
            bemalung[d] = Some(t.into());
        }
    }
    Ok(Teilform { teil: kopf.teil, positionen, dreiecke, filament, scanfarben, bemalung })
}

impl Modell {
    /// Übernimmt ein geformtes Teil (Form, Filament, Bemalung, Scanfarben). Prüft alles
    /// vorher, damit nichts halb übernommen wird.
    pub fn form_setzen(&mut self, f: Teilform) -> Result<(), Fehler> {
        let falsch = |t: &str| format_fehler(format!("Form aus der Oberfläche: {t}"));
        if f.teil >= self.teile.len() {
            return Err(falsch("Teil fehlt"));
        }
        if f.dreiecke.is_empty() || f.filament.len() != f.dreiecke.len() || f.bemalung.len() != f.dreiecke.len() {
            return Err(falsch("Längen passen nicht zusammen"));
        }
        if !f.scanfarben.is_empty() && f.scanfarben.len() != f.dreiecke.len() {
            return Err(falsch("Scanfarben passen nicht"));
        }
        let n = f.positionen.len() as u32;
        if f.dreiecke.iter().flatten().any(|&i| i >= n) {
            return Err(falsch("Punkt gibt es nicht"));
        }
        if f.positionen.iter().flatten().any(|x| !x.is_finite() || x.abs() > 1e6) {
            return Err(falsch("ungültige Koordinaten"));
        }
        if f.filament.iter().any(|&x| x == 0 || x as usize > 3 + 15) {
            return Err(falsch("ungültige Filamentnummer"));
        }
        let t = &mut self.teile[f.teil];
        t.positionen = f.positionen;
        t.dreiecke = f.dreiecke;
        t.filament = f.filament;
        t.bemalung = f.bemalung;
        t.scanfarben = f.scanfarben;
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Geloescht {
    /// Name des gelöschten Teils
    pub name: String,
    /// Das Objekt ist ganz weg (es war sein letztes Teil)
    pub objekt_weg: bool,
}

/// Löscht ein Teil (z. B. ein abgeschnittenes Stück, das weg soll). Das letzte Teil bleibt.
pub fn teil_loeschen(m: &Modell, nr: usize) -> Result<(Modell, Geloescht), Fehler> {
    let t = m.teile.get(nr).ok_or_else(|| format_fehler("Dieses Teil gibt es nicht."))?;
    if m.teile.len() == 1 {
        return Err(Fehler::NichtUnterstuetzt("Das ist das letzte Teil, es bleibt stehen.".into()));
    }
    let objekt_weg = !m.teile.iter().enumerate().any(|(i, x)| i != nr && x.objekt_nr == t.objekt_nr);
    let bericht = Geloescht { name: t.name.clone(), objekt_weg };
    let mut neu = m.clone();
    neu.teile.remove(nr);
    Ok((neu, bericht))
}

/// Löscht Objekte (alle ihre Teile auf der Platte). Mindestens ein Teil bleibt im Modell.
pub fn objekte_loeschen(m: &Modell, objekte: &[u32], platte: u32) -> Result<(Modell, Geloescht), Fehler> {
    let gehoert = |t: &Teil| objekte.contains(&t.objekt_nr) && t.platte == platte;
    let erstes = m.teile.iter().find(|t| gehoert(t)).ok_or_else(|| format_fehler("Dieses Objekt gibt es auf der Platte nicht."))?;
    if m.teile.iter().all(|t| gehoert(t)) {
        return Err(Fehler::NichtUnterstuetzt("Das ist alles, was im Modell ist. Ein Stück bleibt immer stehen.".into()));
    }
    let name = objekte_name(objekte, erstes.objekt.clone());
    let mut neu = m.clone();
    neu.teile.retain(|t| !gehoert(t));
    Ok((neu, Geloescht { name, objekt_weg: true }))
}

/// Eine Standardform (Werkzeug „Körper“), fertig gerechnet in der Oberfläche
#[derive(Debug, Clone, Deserialize)]
pub struct KoerperAuftrag {
    /// „Würfel“, „Zylinder“, „Kugel“, „Kegel“
    pub name: String,
    /// Punkte in Druckplatten-Koordinaten (mm)
    pub positionen: Vec<[f32; 3]>,
    pub dreiecke: Vec<[u32; 3]>,
    /// 1-basiert
    pub filament: u8,
    /// Teil, an das der Körper angesetzt wird (gehört dann zu dessen Objekt und wird mit ihm
    /// gedruckt). None: eigenes Objekt auf `platte`.
    pub an_teil: Option<usize>,
    pub platte: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct Hinzugefuegt {
    /// Name des neuen Teils
    pub name: String,
    /// Objekt, zu dem es gehört
    pub objekt: String,
    pub neues_objekt: bool,
    /// Nummer des neuen Teils
    pub teil: usize,
}

/// Fügt eine Standardform als neues Teil hinzu (an ein Objekt angesetzt oder als eigenes Objekt).
pub fn koerper_hinzufuegen(m: &Modell, a: &KoerperAuftrag) -> Result<(Modell, Hinzugefuegt), Fehler> {
    if a.dreiecke.is_empty() || a.positionen.len() < 4 {
        return Err(format_fehler("Der Körper hat keine Dreiecke."));
    }
    if a.positionen.iter().flatten().any(|v| !v.is_finite()) {
        return Err(format_fehler("Der Körper hat ungültige Punkte."));
    }
    let n = a.positionen.len() as u32;
    if a.dreiecke.iter().flatten().any(|&i| i >= n) {
        return Err(format_fehler("Der Körper verweist auf Punkte, die es nicht gibt."));
    }
    let plaetze = m.filamente.len().max(8);
    if a.filament == 0 || a.filament as usize > plaetze {
        return Err(format_fehler(format!("Filament {} gibt es nicht.", a.filament)));
    }
    let (objekt, objekt_nr, platte, neues_objekt) = match a.an_teil {
        Some(nr) => {
            let t = m.teile.get(nr).ok_or_else(|| format_fehler("Dieses Teil gibt es nicht."))?;
            (t.objekt.clone(), t.objekt_nr, t.platte, false)
        }
        None => {
            let nr = m.teile.iter().map(|t| t.objekt_nr + 1).max().unwrap_or(0);
            let name = frei(a.name.trim(), |x| m.teile.iter().any(|t| t.objekt == x));
            (name, nr, a.platte.min(m.platten.len().saturating_sub(1) as u32), true)
        }
    };
    // Teilname im Objekt eindeutig
    let name = frei(a.name.trim(), |x| m.teile.iter().any(|t| t.objekt_nr == objekt_nr && t.name == x));
    let d = a.dreiecke.len();
    let teil = Teil {
        name: name.clone(),
        objekt: objekt.clone(),
        objekt_nr,
        platte,
        positionen: a.positionen.clone(),
        dreiecke: a.dreiecke.clone(),
        filament: vec![a.filament; d],
        grund: a.filament,
        bemalung: vec![None; d],
        bemalung_gespiegelt: false,
        scanfarben: Vec::new(),
    };
    let mut neu = m.clone();
    neu.teile.push(teil);
    let nr = neu.teile.len() - 1;
    Ok((neu, Hinzugefuegt { name, objekt, neues_objekt, teil: nr }))
}

/// „Würfel“, „Würfel 2“, „Würfel 3“ … der erste freie Name
fn frei(name: &str, belegt: impl Fn(&str) -> bool) -> String {
    let name = if name.is_empty() { "Körper" } else { name };
    if !belegt(name) {
        return name.to_string();
    }
    (2..).map(|i| format!("{name} {i}")).find(|x| !belegt(x)).unwrap()
}

#[derive(Debug, Clone, Serialize)]
pub struct Verschoben {
    /// Name des Objekts
    pub objekt: String,
    /// Zahl seiner Teile
    pub teile: usize,
    /// Tatsächlich hoch (+) oder runter (−) geschoben, in mm (nach dem Anhalten an der Platte)
    pub dz: f64,
    /// Abstand der Unterseite zur Platte danach (mm)
    pub ueber_platte: f64,
}

/// Verschiebt Objekte (alle ihre Teile auf ihrer Platte) um dx, dy mm waagerecht und dz mm
/// hoch oder runter. Nach unten geht es höchstens bis auf die Platte (nichts darunter).
pub fn objekt_verschieben(m: &Modell, objekte: &[u32], platte: u32, dx: f64, dy: f64, dz: f64) -> Result<(Modell, Verschoben), Fehler> {
    if !dx.is_finite() || !dy.is_finite() || !dz.is_finite() || dx.abs() > 10_000.0 || dy.abs() > 10_000.0 || dz.abs() > 10_000.0 {
        return Err(format_fehler("Ungültige Verschiebung."));
    }
    let gewaehlt = |t: &Teil| objekte.contains(&t.objekt_nr) && t.platte == platte;
    let unten = m.teile.iter().filter(|t| gewaehlt(t)).flat_map(|t| t.positionen.iter()).map(|p| p[2] as f64).fold(f64::INFINITY, f64::min);
    // Nicht unter die Platte (liegt es schon tiefer, geht es nicht noch weiter hinunter)
    let dz = if unten.is_finite() && dz < 0.0 && unten + dz < 0.0 { (-unten).min(0.0) } else { dz };
    let mut neu = m.clone();
    let mut objekt = None;
    let mut teile = 0;
    for t in neu.teile.iter_mut().filter(|t| gewaehlt(t)) {
        for p in t.positionen.iter_mut() {
            p[0] = (p[0] as f64 + dx) as f32;
            p[1] = (p[1] as f64 + dy) as f32;
            p[2] = (p[2] as f64 + dz) as f32;
        }
        objekt.get_or_insert_with(|| t.objekt.clone());
        teile += 1;
    }
    let objekt = objekt.ok_or_else(|| format_fehler("Dieses Objekt gibt es auf der Platte nicht."))?;
    Ok((neu, Verschoben { objekt: objekte_name(objekte, objekt), teile, dz, ueber_platte: unten + dz }))
}

#[derive(Debug, Clone, Serialize)]
pub struct Gedreht {
    /// Name des Objekts
    pub objekt: String,
    /// Zahl seiner Teile
    pub teile: usize,
    /// Maße nach dem Drehen (x, y, z in mm)
    pub masse: [f64; 3],
}

/// Dreht ein Objekt (alle seine Teile auf seiner Platte) mit der Drehmatrix `d` (Zeilen) um die
/// Mitte seines Umrisses. Danach steht es wieder an derselben Stelle: Mitte in x/y wie vorher,
/// Unterseite auf derselben Höhe wie vorher (liegt es auf der Platte, bleibt es dort).
pub fn objekt_drehen(m: &Modell, objekte: &[u32], platte: u32, d: [[f64; 3]; 3]) -> Result<(Modell, Gedreht), Fehler> {
    // Nur echte Drehungen: Zeilen senkrecht aufeinander, Länge 1, nicht gespiegelt
    let ok = d.iter().flatten().all(|v| v.is_finite())
        && (0..3).all(|i| (0..3).all(|j| {
            let s: f64 = (0..3).map(|k| d[i][k] * d[j][k]).sum();
            (s - if i == j { 1.0 } else { 0.0 }).abs() < 1e-4
        }))
        && d[0][0] * (d[1][1] * d[2][2] - d[1][2] * d[2][1]) - d[0][1] * (d[1][0] * d[2][2] - d[1][2] * d[2][0])
            + d[0][2] * (d[1][0] * d[2][1] - d[1][1] * d[2][0])
            > 0.0;
    if !ok {
        return Err(format_fehler("Ungültige Drehung."));
    }
    abbilden(m, objekte, platte, d)
}

/// „Pilz“ bei einem Objekt, „3 Objekte“ bei mehreren
#[derive(Debug, Clone, Serialize)]
pub struct Zusammengefasst {
    /// Name des Objekts, in dem jetzt alles steckt
    pub objekt: String,
    /// Seine Nummer (die des ersten gewählten Objekts)
    pub objekt_nr: u32,
    /// Wie viele Objekte zusammengefasst wurden
    pub objekte: usize,
    /// Zahl seiner Teile danach
    pub teile: usize,
    pub hinweise: Vec<String>,
}

/// Fasst Objekte einer Platte zu einem zusammen: alle ihre Teile gehören danach zum ersten
/// gewählten Objekt (Name und Nummer von dort). Die Form bleibt, wie sie ist; jedes Teil
/// behält seine Farbe. Gleiche Teilnamen bekommen eine Nummer dazu.
pub fn objekte_zusammenfassen(m: &Modell, objekte: &[u32], platte: u32) -> Result<(Modell, Zusammengefasst), Fehler> {
    let mut nrs: Vec<u32> = Vec::new();
    for &o in objekte {
        if !nrs.contains(&o) && m.teile.iter().any(|t| t.objekt_nr == o && t.platte == platte) {
            nrs.push(o);
        }
    }
    if nrs.len() < 2 {
        return Err(Fehler::NichtUnterstuetzt("Zum Zusammenfassen mindestens zwei Objekte wählen (Strg+Klick).".into()));
    }
    let ziel = nrs[0];
    let name = m.teile.iter().find(|t| t.objekt_nr == ziel && t.platte == platte).map(|t| t.objekt.clone()).unwrap_or_default();
    let mut neu = m.clone();
    // Teilnamen im Zielobjekt
    let mut namen: Vec<String> = neu.teile.iter().filter(|t| t.objekt_nr == ziel && t.platte == platte).map(|t| t.name.clone()).collect();
    for t in neu.teile.iter_mut().filter(|t| t.platte == platte && t.objekt_nr != ziel && nrs.contains(&t.objekt_nr)) {
        let eigen = frei(t.name.trim(), |x| namen.iter().any(|n| n == x));
        namen.push(eigen.clone());
        t.name = eigen;
        t.objekt = name.clone();
        t.objekt_nr = ziel;
    }
    let teile: Vec<&Teil> = neu.teile.iter().filter(|t| t.objekt_nr == ziel && t.platte == platte).collect();
    let mut hinweise = Vec::new();
    let gespiegelt = teile.iter().filter(|t| t.bemalung_gespiegelt).count();
    if gespiegelt > 0 && gespiegelt < teile.len() && teile.iter().any(|t| t.bemalung.iter().any(|b| b.is_some())) {
        hinweise.push("Gespiegelte und nicht gespiegelte Teile stecken jetzt in einem Objekt. Feine Bemalung der gespiegelten Teile kann in Bambu Studio gröber aussehen.".into());
    }
    let n = teile.len();
    Ok((neu, Zusammengefasst { objekt: name, objekt_nr: ziel, objekte: nrs.len(), teile: n, hinweise }))
}

/// Bericht zu „Auseinandernehmen“
#[derive(Debug, Clone, Serialize)]
pub struct Auseinander {
    /// Nummern aller Objekte danach (das erste behält seine Nummer)
    pub objekte: Vec<u32>,
    /// Wie viele davon in der Luft hängen (nicht auf der Platte stehen)
    pub schweben: usize,
    /// Wie viele lose Stücke aus einem Teil getrennt wurden (nicht nur ganze Teile)
    pub aus_stuecken: usize,
}

/// Mehr lose Stücke werden nicht zu einzelnen Objekten
const STUECKE_MAX: usize = 300;

/// Getrennte Stücke eines Teils: zusammenhängende Schalen; Schalen, die in einer anderen liegen
/// (Hohlraum), bleiben bei ihr. Jedes Ergebnis: Liste von Dreiecksnummern.
fn lose_stuecke(t: &Teil) -> Vec<Vec<usize>> {
    let (gruppen, zahl) = crate::teilen::alle_gruppen(&t.dreiecke);
    if zahl < 2 {
        return vec![(0..t.dreiecke.len()).collect()];
    }
    let mut schalen: Vec<Vec<usize>> = vec![Vec::new(); zahl as usize];
    for (i, &g) in gruppen.iter().enumerate() {
        schalen[g as usize].push(i);
    }
    let punkte: Vec<crate::teilen::V> = t.positionen.iter().map(|p| [p[0] as f64, p[1] as f64, p[2] as f64]).collect();
    let netz = |s: &Vec<usize>| -> Vec<[u32; 3]> { s.iter().map(|&i| t.dreiecke[i]).collect() };
    let kasten = |s: &Vec<usize>| {
        let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
        for &i in s {
            for &e in &t.dreiecke[i] {
                for k in 0..3 {
                    lo[k] = lo[k].min(punkte[e as usize][k]);
                    hi[k] = hi[k].max(punkte[e as usize][k]);
                }
            }
        }
        (lo, hi)
    };
    // Größte zuerst: eine Schale kann nur in einer größeren liegen
    let mut mit_kasten: Vec<_> = schalen.into_iter().map(|s| (kasten(&s), s)).collect();
    let groesse = |(lo, hi): &([f64; 3], [f64; 3])| (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]);
    mit_kasten.sort_by(|a, b| groesse(&b.0).total_cmp(&groesse(&a.0)));
    let (kaesten, schalen): (Vec<_>, Vec<_>) = mit_kasten.into_iter().unzip();
    let umschliesst = |i: usize, j: usize| (0..3).all(|k| kaesten[i].0[k] <= kaesten[j].0[k] && kaesten[i].1[k] >= kaesten[j].1[k]);
    let mut gehoert: Vec<usize> = (0..schalen.len()).collect();
    for j in 1..schalen.len() {
        let probe = punkte[t.dreiecke[schalen[j][0]][0] as usize];
        if let Some(i) = (0..j).find(|&i| gehoert[i] == i && umschliesst(i, j) && crate::schneiden::drinnen(&punkte, &netz(&schalen[i]), probe)) {
            gehoert[j] = i;
        }
    }
    let mut aus: Vec<Vec<usize>> = Vec::new();
    let mut platz = vec![usize::MAX; schalen.len()];
    for j in 0..schalen.len() {
        let w = gehoert[j];
        if platz[w] == usize::MAX {
            platz[w] = aus.len();
            aus.push(Vec::new());
        }
        aus[platz[w]].extend_from_slice(&schalen[j]);
    }
    for s in aus.iter_mut() {
        s.sort_unstable();
    }
    aus
}

/// Nur die Dreiecke `auswahl` eines Teils (Bemalung, Farben und Scanfarben bleiben je Dreieck).
fn teil_ausschnitt(t: &Teil, auswahl: &[usize], name: String) -> Teil {
    let mut neu_nr = vec![u32::MAX; t.positionen.len()];
    let mut positionen = Vec::new();
    let mut dreiecke = Vec::with_capacity(auswahl.len());
    for &i in auswahl {
        let d = t.dreiecke[i];
        let mut e = [0u32; 3];
        for k in 0..3 {
            let v = d[k] as usize;
            if neu_nr[v] == u32::MAX {
                neu_nr[v] = positionen.len() as u32;
                positionen.push(t.positionen[v]);
            }
            e[k] = neu_nr[v];
        }
        dreiecke.push(e);
    }
    let je = |n: usize| n == t.dreiecke.len();
    Teil {
        name,
        positionen,
        dreiecke,
        filament: if je(t.filament.len()) { auswahl.iter().map(|&i| t.filament[i]).collect() } else { t.filament.clone() },
        bemalung: if je(t.bemalung.len()) { auswahl.iter().map(|&i| t.bemalung[i].clone()).collect() } else { Vec::new() },
        scanfarben: if je(t.scanfarben.len()) { auswahl.iter().map(|&i| t.scanfarben[i]).collect() } else { Vec::new() },
        ..t.clone()
    }
}

/// Gegenstück zu [`objekte_zusammenfassen`]: jedes Teil der gewählten Objekte wird ein eigenes
/// Objekt. Hat ein Objekt nur ein Teil, aber lose Stücke darin (z. B. nach dem Schneiden), wird
/// jedes Stück ein eigenes Objekt. Alles bleibt, wo es ist.
pub fn objekte_auseinandernehmen(m: &Modell, objekte: &[u32], platte: u32) -> Result<(Modell, Auseinander), Fehler> {
    let mut neu = m.clone();
    let mut naechste = m.teile.iter().map(|t| t.objekt_nr).max().unwrap_or(0) + 1;
    let mut alle: Vec<u32> = Vec::new();
    let mut aus_stuecken = 0usize;
    let mut erledigt: Vec<u32> = Vec::new();
    for &o in objekte {
        if erledigt.contains(&o) {
            continue;
        }
        erledigt.push(o);
        let nrs: Vec<usize> = (0..neu.teile.len()).filter(|&i| neu.teile[i].objekt_nr == o && neu.teile[i].platte == platte).collect();
        if nrs.is_empty() {
            continue;
        }
        // Mehrere Teile: jedes Teil wird ein Objekt (Gegenstück zu Zusammenfassen). Nur ein Teil:
        // seine losen Stücke werden Objekte.
        let mut teile: Vec<Teil> = Vec::new();
        for &i in &nrs {
            let t = &neu.teile[i];
            let stuecke = if nrs.len() > 1 { Vec::new() } else { lose_stuecke(t) };
            if stuecke.len() < 2 {
                teile.push(t.clone());
                continue;
            }
            if stuecke.len() > STUECKE_MAX {
                return Err(Fehler::NichtUnterstuetzt(format!(
                    "Das Modell besteht aus {} losen Stücken, so viele einzelne Objekte wären nicht mehr zu bedienen. Räum es zuerst mit „Reparieren“ → „Ausbessern“ auf.",
                    stuecke.len()
                )));
            }
            aus_stuecken += stuecke.len();
            let mut namen: Vec<String> = Vec::new();
            for s in &stuecke {
                let name = frei(t.name.trim(), |x| namen.iter().any(|n| n == x));
                namen.push(name.clone());
                teile.push(teil_ausschnitt(t, s, name));
            }
        }
        if teile.len() < 2 {
            alle.push(o);
            continue;
        }
        let rest: Vec<Teil> = neu.teile.iter().enumerate().filter(|(i, _)| !nrs.contains(i)).map(|(_, t)| t.clone()).collect();
        let einfuegen = nrs[0].min(rest.len());
        let mut nachher = rest[..einfuegen].to_vec();
        for (k, mut t) in teile.into_iter().enumerate() {
            let nr = if k == 0 { o } else { naechste += 1; naechste - 1 };
            t.objekt = t.name.clone();
            t.objekt_nr = nr;
            alle.push(nr);
            nachher.push(t);
        }
        nachher.extend_from_slice(&rest[einfuegen..]);
        neu.teile = nachher;
    }
    if alle.len() <= objekte.iter().collect::<std::collections::BTreeSet<_>>().len() {
        return Err(Fehler::NichtUnterstuetzt(
            "Hier gibt es nichts auseinanderzunehmen: das Objekt besteht nur aus einem Stück. Zum Zerteilen „Trennen“ nehmen."
                .into(),
        ));
    }
    let schweben = alle
        .iter()
        .filter(|&&nr| {
            let unten = neu.teile.iter().filter(|t| t.objekt_nr == nr && t.platte == platte).flat_map(|t| t.positionen.iter()).map(|p| p[2]).fold(f32::MAX, f32::min);
            unten > 0.05
        })
        .count();
    Ok((neu, Auseinander { objekte: alle, schweben, aus_stuecken }))
}

/// Bericht zu „Auf eigene Platte“
#[derive(Debug, Clone, Serialize)]
pub struct EigenePlatte {
    /// Nummer der neuen Platte (ab 0)
    pub platte: u32,
    /// Zahl der Platten danach (ohne Sammelplatz)
    pub platten: usize,
}

/// Legt Objekte auf eine neue Platte (mittig), z. B. ein abgetrenntes Stück, das in einer Farbe
/// für sich gedruckt wird. Die Platten werden wie in Bambu Studio neu angeordnet.
pub fn objekte_auf_neue_platte(m: &Modell, objekte: &[u32], platte: u32) -> Result<(Modell, EigenePlatte), Fehler> {
    if !m.teile.iter().any(|t| t.platte == platte && objekte.contains(&t.objekt_nr)) {
        return Err(Fehler::NichtUnterstuetzt("Erst ein Objekt wählen, das auf eine eigene Platte soll.".into()));
    }
    let regulaer = m.platten.iter().filter(|p| !p.ausserhalb).count().max(1);
    let versatz = crate::dreimf::plattenversatz(regulaer + 1, m.bett);
    let mut neu = m.clone();
    if neu.platten.is_empty() {
        neu.platten.push(crate::Platte::neu("Platte 1", [0.0, 0.0]));
    }
    // Bestehende Platten an ihren (evtl. neuen) Platz, ihre Teile mit
    let mut schub = vec![[0f32; 2]; neu.platten.len() + 1];
    let mut k = 0;
    for (i, p) in neu.platten.iter_mut().enumerate() {
        if p.ausserhalb {
            continue;
        }
        let v = versatz[k];
        k += 1;
        schub[i] = [v[0] - p.versatz[0], v[1] - p.versatz[1]];
        p.versatz = v;
    }
    let ziel = neu.platten.len() as u32;
    let v_neu = versatz[regulaer.min(versatz.len() - 1)];
    neu.platten.push(crate::Platte::neu(format!("Platte {}", regulaer + 1), v_neu));
    for t in neu.teile.iter_mut() {
        let s = schub.get(t.platte as usize).copied().unwrap_or([0.0; 2]);
        for p in t.positionen.iter_mut() {
            p[0] += s[0];
            p[1] += s[1];
        }
    }
    // Gewählte Objekte mittig auf die neue Platte
    let (mut lo, mut hi) = ([f32::MAX; 2], [f32::MIN; 2]);
    for t in neu.teile.iter().filter(|t| t.platte == platte && objekte.contains(&t.objekt_nr)) {
        for p in &t.positionen {
            for a in 0..2 {
                lo[a] = lo[a].min(p[a]);
                hi[a] = hi[a].max(p[a]);
            }
        }
    }
    let mitte = [v_neu[0] + m.bett[0] / 2.0, v_neu[1] + m.bett[1] / 2.0];
    let d = [mitte[0] - (lo[0] + hi[0]) / 2.0, mitte[1] - (lo[1] + hi[1]) / 2.0];
    for t in neu.teile.iter_mut().filter(|t| t.platte == platte && objekte.contains(&t.objekt_nr)) {
        t.platte = ziel;
        for p in t.positionen.iter_mut() {
            p[0] += d[0];
            p[1] += d[1];
        }
    }
    Ok((neu, EigenePlatte { platte: ziel, platten: regulaer + 1 }))
}

/// Ein einzelnes Teil (z. B. ein abgetrenntes Stück) als eigenes Objekt auf eine neue Platte.
pub fn teil_auf_neue_platte(m: &Modell, teil: usize) -> Result<(Modell, EigenePlatte), Fehler> {
    let t = m.teile.get(teil).ok_or_else(|| format_fehler("Dieses Stück gibt es nicht mehr."))?;
    let platte = t.platte;
    let mut m2 = m.clone();
    if m.teile.iter().filter(|x| x.objekt_nr == t.objekt_nr && x.platte == platte).count() > 1 {
        let nr = m.teile.iter().map(|x| x.objekt_nr).max().unwrap_or(0) + 1;
        let x = &mut m2.teile[teil];
        x.objekt_nr = nr;
        x.objekt = x.name.clone();
    }
    let nr = m2.teile[teil].objekt_nr;
    objekte_auf_neue_platte(&m2, &[nr], platte)
}

fn objekte_name(objekte: &[u32], erster: String) -> String {
    let mut n = objekte.to_vec();
    n.sort_unstable();
    n.dedup();
    if n.len() > 1 {
        format!("{} Objekte", n.len())
    } else {
        erster
    }
}

/// Bildet ein Objekt mit der Matrix `d` (Zeilen) um die Mitte seines Umrisses ab und stellt es
/// wieder an dieselbe Stelle (Mitte in x/y, Unterseite auf derselben Höhe). Spiegelt `d`
/// (Determinante < 0), dreht sich der Umlaufsinn um, damit außen außen bleibt.
fn abbilden(m: &Modell, objekte: &[u32], platte: u32, d: [[f64; 3]; 3]) -> Result<(Modell, Gedreht), Fehler> {
    let det = d[0][0] * (d[1][1] * d[2][2] - d[1][2] * d[2][1]) - d[0][1] * (d[1][0] * d[2][2] - d[1][2] * d[2][0])
        + d[0][2] * (d[1][0] * d[2][1] - d[1][1] * d[2][0]);
    let gespiegelt = det < 0.0;
    let gehoert = |t: &Teil| objekte.contains(&t.objekt_nr) && t.platte == platte;
    let umriss = |teile: &mut dyn Iterator<Item = &Teil>| {
        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        for p in teile.flat_map(|t| t.positionen.iter()) {
            for k in 0..3 {
                lo[k] = lo[k].min(p[k] as f64);
                hi[k] = hi[k].max(p[k] as f64);
            }
        }
        (lo, hi)
    };
    let (lo, hi) = umriss(&mut m.teile.iter().filter(|t| gehoert(t)));
    if !lo[0].is_finite() {
        return Err(format_fehler("Dieses Objekt gibt es auf der Platte nicht."));
    }
    let mitte = [(lo[0] + hi[0]) / 2.0, (lo[1] + hi[1]) / 2.0, (lo[2] + hi[2]) / 2.0];
    let mut neu = m.clone();
    let mut objekt = None;
    let mut teile = 0;
    // erst drehen (in f64 um die Mitte), dann zurechtrücken
    let mut gedreht: Vec<Vec<[f64; 3]>> = Vec::new();
    for t in neu.teile.iter().filter(|t| gehoert(t)) {
        gedreht.push(
            t.positionen
                .iter()
                .map(|p| {
                    let v = [p[0] as f64 - mitte[0], p[1] as f64 - mitte[1], p[2] as f64 - mitte[2]];
                    [0, 1, 2].map(|i| d[i][0] * v[0] + d[i][1] * v[1] + d[i][2] * v[2])
                })
                .collect(),
        );
    }
    let mut nlo = [f64::INFINITY; 3];
    let mut nhi = [f64::NEG_INFINITY; 3];
    for p in gedreht.iter().flatten() {
        for k in 0..3 {
            nlo[k] = nlo[k].min(p[k]);
            nhi[k] = nhi[k].max(p[k]);
        }
    }
    let schieben = [mitte[0] - (nlo[0] + nhi[0]) / 2.0, mitte[1] - (nlo[1] + nhi[1]) / 2.0, lo[2] - nlo[2]];
    for (t, punkte) in neu.teile.iter_mut().filter(|t| gehoert(t)).zip(gedreht) {
        for (p, q) in t.positionen.iter_mut().zip(punkte) {
            *p = [0, 1, 2].map(|k| (q[k] + schieben[k]) as f32);
        }
        if gespiegelt {
            // Umlaufsinn drehen; die feine Bambu-Bemalung gehört zur alten Eckenfolge
            for d in t.dreiecke.iter_mut() {
                d.swap(1, 2);
            }
            t.bemalung_gespiegelt = !t.bemalung_gespiegelt;
        }
        objekt.get_or_insert_with(|| t.objekt.clone());
        teile += 1;
    }
    let masse = [0, 1, 2].map(|k| ((nhi[k] - nlo[k]) * 10.0).round() / 10.0);
    Ok((neu, Gedreht { objekt: objekte_name(objekte, objekt.unwrap_or_default()), teile, masse }))
}

/// Ändert die Größe eines Objekts: Faktor je Richtung (x, y, z), 1 = gleich, negativ = gespiegelt.
/// Es bleibt an derselben Stelle stehen (Mitte in x/y, Unterseite auf derselben Höhe).
/// Mehrere Objekte wachsen gemeinsam um die Mitte ihres gemeinsamen Umrisses.
pub fn objekt_skalieren(m: &Modell, objekte: &[u32], platte: u32, faktor: [f64; 3]) -> Result<(Modell, Gedreht), Fehler> {
    if !faktor.iter().all(|f| f.is_finite() && f.abs() >= 0.01 && f.abs() <= 100.0) {
        return Err(Fehler::NichtUnterstuetzt("Die Größe geht nur von 1 % bis 10 000 %.".into()));
    }
    abbilden(m, objekte, platte, [[faktor[0], 0.0, 0.0], [0.0, faktor[1], 0.0], [0.0, 0.0, faktor[2]]])
}

#[derive(Debug, Clone, Serialize)]
pub struct Kopiert {
    /// Name der Kopie („3 Objekte“ bei mehreren)
    pub objekt: String,
    /// Nummern der Kopien (neue Objekte, in der Reihenfolge der Originale)
    pub objekte: Vec<u32>,
    /// Zahl ihrer Teile
    pub teile: usize,
    /// true, wenn neben dem Original auf der Platte kein Platz mehr war (die Kopie ragt hinaus)
    pub kein_platz: bool,
}

/// Kopiert Objekte mit allen Teilen und Farben als neue Objekte und stellt die Kopien mit
/// 5 mm Abstand neben die Originale (gemeinsamer Umriss): rechts, sonst links, hinten oder vorne,
/// wo sie auf die Platte passen.
pub fn objekt_kopieren(m: &Modell, objekte: &[u32], platte: u32) -> Result<(Modell, Kopiert), Fehler> {
    let gehoert = |t: &Teil| objekte.contains(&t.objekt_nr) && t.platte == platte;
    let mut lo = [f64::INFINITY; 2];
    let mut hi = [f64::NEG_INFINITY; 2];
    for p in m.teile.iter().filter(|t| gehoert(t)).flat_map(|t| t.positionen.iter()) {
        for k in 0..2 {
            lo[k] = lo[k].min(p[k] as f64);
            hi[k] = hi[k].max(p[k] as f64);
        }
    }
    if !lo[0].is_finite() {
        return Err(format_fehler("Dieses Objekt gibt es auf der Platte nicht."));
    }
    let (bx, by) = (m.bett[0] as f64, m.bett[1] as f64);
    let (ox, oy) = m
        .platten
        .get(platte as usize)
        .map(|p| (p.versatz[0] as f64, p.versatz[1] as f64))
        .unwrap_or((0.0, 0.0));
    let (b, h) = (hi[0] - lo[0], hi[1] - lo[1]);
    let abstand = 5.0;
    let versuche = [(b + abstand, 0.0), (-(b + abstand), 0.0), (0.0, h + abstand), (0.0, -(h + abstand))];
    let passt = |dx: f64, dy: f64| lo[0] + dx >= ox && hi[0] + dx <= ox + bx && lo[1] + dy >= oy && hi[1] + dy <= oy + by;
    let ausserhalb = m.platten.get(platte as usize).is_some_and(|p| p.ausserhalb);
    let gefunden = if ausserhalb { None } else { versuche.iter().copied().find(|&(dx, dy)| passt(dx, dy)) };
    let (dx, dy) = gefunden.unwrap_or(versuche[0]);
    let mut naechste = m.teile.iter().map(|t| t.objekt_nr).max().unwrap_or(0) + 1;
    let mut neu = m.clone();
    let mut teile = 0;
    let mut neue: Vec<u32> = Vec::new();
    let mut erster = String::new();
    // Je Original ein neues Objekt; die Reihenfolge der Originale bleibt
    let mut originale: Vec<u32> = Vec::new();
    for t in m.teile.iter().filter(|t| gehoert(t)) {
        if !originale.contains(&t.objekt_nr) {
            originale.push(t.objekt_nr);
        }
    }
    for o in originale {
        let original = m.teile.iter().find(|t| t.objekt_nr == o && t.platte == platte).map(|t| t.objekt.clone()).unwrap_or_default();
        // „Pilz“ → „Pilz (Kopie)“, „Pilz (Kopie)“ → „Pilz (Kopie 2)“ …
        let stamm = original.split(" (Kopie").next().unwrap_or(&original).to_string();
        let vergeben = |n: &str| neu.teile.iter().any(|t| t.objekt == n);
        let mut name = format!("{stamm} (Kopie)");
        let mut i = 2;
        while vergeben(&name) {
            name = format!("{stamm} (Kopie {i})");
            i += 1;
        }
        if erster.is_empty() {
            erster = name.clone();
        }
        let nr = naechste;
        naechste += 1;
        let kopien: Vec<Teil> = m
            .teile
            .iter()
            .filter(|t| t.objekt_nr == o && t.platte == platte)
            .map(|t| {
                let mut k = t.clone();
                k.objekt = name.clone();
                k.objekt_nr = nr;
                for p in k.positionen.iter_mut() {
                    p[0] = (p[0] as f64 + dx) as f32;
                    p[1] = (p[1] as f64 + dy) as f32;
                }
                k
            })
            .collect();
        teile += kopien.len();
        neu.teile.extend(kopien);
        neue.push(nr);
    }
    let objekt = if neue.len() > 1 { format!("{} Objekte", neue.len()) } else { erster };
    Ok((neu, Kopiert { objekt, objekte: neue, teile, kein_platz: !ausserhalb && gefunden.is_none() }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{grundfilamente, Platte, Quelle, H2C_BETT};

    /// Wie `formKodieren` in src/formen.ts
    fn kodieren(f: &Teilform, geteilt: &[(u32, &str)]) -> Vec<u8> {
        let farbig = !f.scanfarben.is_empty();
        let kopf = format!(
            r#"{{"teil":{},"punkte":{},"dreiecke":{},"farbig":{},"geteilt":{}}}"#,
            f.teil,
            f.positionen.len(),
            f.dreiecke.len(),
            farbig,
            geteilt.len()
        );
        let mut b = b"FWG1".to_vec();
        let mut k = kopf.into_bytes();
        while k.len() % 4 != 0 {
            k.push(b' ');
        }
        b.extend_from_slice(&(k.len() as u32).to_le_bytes());
        b.extend_from_slice(&k);
        let auf = |b: &mut Vec<u8>| {
            while b.len() % 4 != 0 {
                b.push(0);
            }
        };
        for p in &f.positionen {
            for v in p {
                b.extend_from_slice(&v.to_le_bytes());
            }
        }
        for d in &f.dreiecke {
            for i in d {
                b.extend_from_slice(&i.to_le_bytes());
            }
        }
        b.extend_from_slice(&f.filament);
        auf(&mut b);
        if farbig {
            b.extend(f.scanfarben.iter().flatten());
            auf(&mut b);
        }
        if !geteilt.is_empty() {
            for (n, _) in geteilt {
                b.extend_from_slice(&n.to_le_bytes());
            }
            let t = geteilt.iter().map(|(_, t)| *t).collect::<Vec<_>>().join("\n");
            b.extend_from_slice(&(t.len() as u32).to_le_bytes());
            b.extend_from_slice(t.as_bytes());
            auf(&mut b);
        }
        b
    }

    fn modell() -> Modell {
        let teil = |name: &str, objekt_nr: u32| Teil {
            name: name.into(),
            objekt: "o".into(),
            objekt_nr,
            positionen: vec![[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]],
            dreiecke: vec![[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]],
            filament: vec![1; 4],
            grund: 1,
            ..Default::default()
        };
        Modell {
            name: "t".into(),
            quelle: Quelle::Scan,
            filamente: grundfilamente(),
            teile: vec![teil("a", 0), teil("b", 0), teil("c", 1)],
            platten: vec![Platte::neu("Platte 1", [0., 0.])],
            bett: H2C_BETT,
            hinweise: vec![],
            projekt_einstellungen: None,
        }
    }

    fn geformt() -> Teilform {
        Teilform {
            teil: 1,
            positionen: vec![[0., 0., 0.], [2., 0., 0.], [0., 2., 0.], [0., 0., 2.], [1., 1., 0.]],
            dreiecke: vec![[0, 2, 4], [0, 4, 1], [0, 1, 3], [0, 3, 2], [1, 4, 3], [4, 2, 3]],
            filament: vec![1, 2, 1, 1, 3, 2],
            scanfarben: vec![[9, 8, 7]; 6],
            bemalung: vec![None, Some("48883".into()), None, None, None, None],
        }
    }

    #[test]
    fn geformtes_teil_lesen_und_uebernehmen() {
        let f = geformt();
        let b = kodieren(&f, &[(1, "48883")]);
        let gelesen = lesen(&b).unwrap();
        assert_eq!(gelesen, f);
        let mut m = modell();
        m.form_setzen(gelesen).unwrap();
        assert_eq!(m.teile[1].positionen.len(), 5);
        assert_eq!(m.teile[1].dreiecke.len(), 6);
        assert_eq!(m.teile[1].bemalung[1].as_deref(), Some("48883"));
        assert_eq!(m.teile[1].scanfarben[5], [9, 8, 7]);
        assert_eq!(m.teile[1].name, "b");
        // die anderen Teile bleiben
        assert_eq!(m.teile[0].dreiecke.len(), 4);
    }

    #[test]
    fn ohne_scanfarben_und_bemalung() {
        let mut f = geformt();
        f.scanfarben.clear();
        f.bemalung = vec![None; 6];
        let gelesen = lesen(&kodieren(&f, &[])).unwrap();
        assert_eq!(gelesen, f);
    }

    #[test]
    fn kaputte_formdaten_aendern_nichts() {
        let f = geformt();
        let b = kodieren(&f, &[(1, "48883")]);
        assert!(lesen(&b[..b.len() - 8]).is_err());
        assert!(lesen(b"FWG2xxxx").is_err());
        let mut m = modell();
        for schlecht in [
            Teilform { teil: 7, ..f.clone() },
            Teilform { dreiecke: vec![[0, 1, 9]; 6], ..f.clone() },
            Teilform { filament: vec![0; 6], ..f.clone() },
            Teilform { filament: vec![1; 5], ..f.clone() },
            Teilform { positionen: vec![[f32::NAN, 0., 0.]; 5], ..f.clone() },
            Teilform { scanfarben: vec![[1, 2, 3]; 2], ..f.clone() },
        ] {
            assert!(m.form_setzen(schlecht).is_err());
            assert_eq!(m.teile[1].dreiecke.len(), 4);
        }
        // ungültiger Bemalungstext
        assert!(lesen(&kodieren(&f, &[(1, "3")])).is_err());
    }

    #[test]
    fn koerper_ansetzen_und_eigenes_objekt() {
        let m = modell();
        let w = |an_teil: Option<usize>| KoerperAuftrag {
            name: "Würfel".into(),
            positionen: vec![[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]],
            dreiecke: vec![[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]],
            filament: 3,
            an_teil,
            platte: 0,
        };
        let (n, b) = koerper_hinzufuegen(&m, &w(Some(2))).unwrap();
        assert_eq!(n.teile.len(), 4);
        assert!(!b.neues_objekt);
        assert_eq!(n.teile[3].objekt_nr, 1);
        assert_eq!(n.teile[3].filament, vec![3; 4]);
        assert_eq!(n.teile[3].grund, 3);
        let (n2, b2) = koerper_hinzufuegen(&n, &w(Some(2))).unwrap();
        assert_eq!(b2.name, "Würfel 2", "zweiter Würfel im selben Objekt");
        let (n3, b3) = koerper_hinzufuegen(&n2, &w(None)).unwrap();
        assert!(b3.neues_objekt);
        assert_eq!(n3.teile[5].objekt_nr, 2);
        assert_eq!(b3.objekt, "Würfel");
        let (_, b4) = koerper_hinzufuegen(&n3, &w(None)).unwrap();
        assert_eq!(b4.objekt, "Würfel 2", "zweites Würfel-Objekt");
        let mut falsch = w(None);
        falsch.dreiecke[0] = [0, 1, 9];
        assert!(koerper_hinzufuegen(&m, &falsch).is_err());
        let mut falsch = w(None);
        falsch.filament = 0;
        assert!(koerper_hinzufuegen(&m, &falsch).is_err());
        assert!(koerper_hinzufuegen(&m, &w(Some(7))).is_err());
    }

    #[test]
    fn teil_loeschen_und_objekt() {
        let m = modell();
        let (n, b) = teil_loeschen(&m, 0).unwrap();
        assert_eq!(n.teile.len(), 2);
        assert_eq!(b.name, "a");
        assert!(!b.objekt_weg, "Objekt 0 hat noch Teil b");
        let (n2, b2) = teil_loeschen(&n, 1).unwrap();
        assert!(b2.objekt_weg);
        assert_eq!(n2.teile.len(), 1);
        assert!(teil_loeschen(&n2, 0).is_err(), "das letzte Teil bleibt");
        assert!(teil_loeschen(&m, 5).is_err());
        assert_eq!(m.teile.len(), 3, "Original bleibt unverändert");
    }

    #[test]
    fn objekt_waagerecht_verschieben() {
        let m = modell();
        let vorher = m.teile[0].positionen.clone();
        let (neu, v) = objekt_verschieben(&m, &[m.teile[0].objekt_nr], m.teile[0].platte, 12.5, -3.0, 0.0).unwrap();
        assert_eq!(v.teile, m.teile.iter().filter(|t| t.objekt_nr == m.teile[0].objekt_nr).count());
        for (a, b) in vorher.iter().zip(&neu.teile[0].positionen) {
            assert!((b[0] - a[0] - 12.5).abs() < 1e-4 && (b[1] - a[1] + 3.0).abs() < 1e-4 && b[2] == a[2]);
        }
        assert!(objekt_verschieben(&m, &[999], 0, 1.0, 1.0, 0.0).is_err());
        assert!(objekt_verschieben(&m, &[m.teile[0].objekt_nr], 0, f64::NAN, 1.0, 0.0).is_err());
        assert!(objekt_verschieben(&m, &[m.teile[0].objekt_nr], 0, 0.0, 0.0, f64::INFINITY).is_err());
    }

    #[test]
    fn objekte_zu_einem_zusammenfassen() {
        let mut m = modell();
        m.teile[2].name = "a".into();
        let vorher = m.teile[2].positionen.clone();
        let (neu, z) = objekte_zusammenfassen(&m, &[0, 1], 0).unwrap();
        assert_eq!((z.objekt_nr, z.objekte, z.teile), (0, 2, 3));
        assert!(neu.teile.iter().all(|t| t.objekt_nr == 0 && t.objekt == "o"));
        assert_eq!(neu.teile[2].name, "a 2", "gleicher Name bekommt eine Nummer");
        assert_eq!(neu.teile[2].positionen, vorher, "Form bleibt");
        // Umgekehrte Wahl: Name und Nummer vom zuerst gewählten
        let (neu2, z2) = objekte_zusammenfassen(&m, &[1, 0], 0).unwrap();
        assert_eq!(z2.objekt_nr, 1);
        assert!(neu2.teile.iter().all(|t| t.objekt_nr == 1));
        assert!(objekte_zusammenfassen(&m, &[0], 0).is_err());
        assert!(objekte_zusammenfassen(&m, &[0, 0], 0).is_err());
        assert!(objekte_zusammenfassen(&m, &[0, 7], 0).is_err());
    }

    #[test]
    fn objekte_auseinandernehmen_teile_und_stuecke() {
        let m = modell();
        let (z, _) = objekte_zusammenfassen(&m, &[0, 1], 0).unwrap();
        let (neu, a) = objekte_auseinandernehmen(&z, &[0], 0).unwrap();
        assert_eq!(a.objekte.len(), 3);
        assert_eq!(a.aus_stuecken, 0);
        let mut nrs: Vec<u32> = neu.teile.iter().map(|t| t.objekt_nr).collect();
        nrs.sort_unstable();
        nrs.dedup();
        assert_eq!(nrs.len(), 3, "jedes Teil ein Objekt");
        assert!(neu.teile.iter().all(|t| t.objekt == t.name));
        assert_eq!(neu.teile[0].positionen, m.teile[0].positionen, "alles bleibt, wo es ist");
        // Ein Teil aus zwei losen Würfeln + einem Hohlraum im ersten: zwei Objekte
        let w = |o: f32, g: f32, innen: bool| {
            let mut q = crate::verfeinern::tests::quader([g, g, g]);
            for p in q.positionen.iter_mut() {
                p[0] += o;
                p[1] += o;
                p[2] += o;
            }
            if innen {
                for d in q.dreiecke.iter_mut() {
                    d.swap(1, 2);
                }
            }
            q
        };
        let (a1, a2, a3) = (w(0.0, 10.0, false), w(3.0, 4.0, true), w(20.0, 5.0, false));
        let mut t = a1.clone();
        for x in [&a2, &a3] {
            let o = t.positionen.len() as u32;
            t.positionen.extend_from_slice(&x.positionen);
            t.dreiecke.extend(x.dreiecke.iter().map(|d| [d[0] + o, d[1] + o, d[2] + o]));
        }
        t.filament = vec![1; t.dreiecke.len()];
        t.name = "w".into();
        t.objekt_nr = 0;
        let mut m2 = modell();
        m2.teile = vec![t];
        let (neu, a) = objekte_auseinandernehmen(&m2, &[0], 0).unwrap();
        assert_eq!(a.objekte.len(), 2, "Hohlraum bleibt beim großen Würfel");
        assert_eq!(a.aus_stuecken, 2);
        assert_eq!(neu.teile[0].dreiecke.len(), a1.dreiecke.len() + a2.dreiecke.len());
        assert_eq!(a.schweben, 1, "der zweite Würfel liegt 20 mm hoch");
        // Ein einzelnes Stück: nichts zu tun
        assert!(objekte_auseinandernehmen(&modell(), &[1], 0).is_err());
    }

    #[test]
    fn objekt_auf_eigene_platte() {
        let m = modell();
        let (neu, e) = objekte_auf_neue_platte(&m, &[1], 0).unwrap();
        assert_eq!((e.platte, e.platten), (1, 2));
        assert_eq!(neu.platten.len(), 2);
        let t = neu.teile.iter().find(|t| t.objekt_nr == 1).unwrap();
        assert_eq!(t.platte, 1);
        let x: Vec<f32> = t.positionen.iter().map(|p| p[0]).collect();
        let mitte = (x.iter().cloned().fold(f32::MAX, f32::min) + x.iter().cloned().fold(f32::MIN, f32::max)) / 2.0;
        assert!((mitte - (neu.platten[1].versatz[0] + m.bett[0] / 2.0)).abs() < 1e-3, "mittig auf der neuen Platte");
        assert!(neu.teile.iter().filter(|t| t.objekt_nr == 0).all(|t| t.platte == 0));
        assert!(objekte_auf_neue_platte(&m, &[9], 0).is_err());
        // Ein Teil aus einem Objekt mit zwei Teilen: wird eigenes Objekt, der Rest bleibt
        let (neu, e) = teil_auf_neue_platte(&m, 1).unwrap();
        assert_eq!(e.platte, 1);
        assert_eq!(neu.teile[1].platte, 1);
        assert_eq!(neu.teile[0].platte, 0);
        assert_ne!(neu.teile[1].objekt_nr, neu.teile[0].objekt_nr);
    }

    #[test]
    fn objekt_hoch_und_runter() {
        let m = modell();
        let nr = m.teile[0].objekt_nr;
        let pl = m.teile[0].platte;
        let unten = |m: &Modell| m.teile.iter().filter(|t| t.objekt_nr == nr).flat_map(|t| t.positionen.iter()).map(|p| p[2]).fold(f32::INFINITY, f32::min) as f64;
        let u0 = unten(&m);
        let (hoch, v) = objekt_verschieben(&m, &[nr], pl, 0.0, 0.0, 15.0).unwrap();
        assert!((unten(&hoch) - u0 - 15.0).abs() < 1e-4);
        assert!((v.dz - 15.0).abs() < 1e-9 && (v.ueber_platte - u0 - 15.0).abs() < 1e-4);
        // Weiter runter als bis zur Platte geht nicht
        let (runter, v) = objekt_verschieben(&hoch, &[nr], pl, 0.0, 0.0, -100.0).unwrap();
        assert!(unten(&runter).abs() < 1e-4, "liegt wieder auf der Platte: {}", unten(&runter));
        assert!((v.dz + u0 + 15.0).abs() < 1e-4 && v.ueber_platte.abs() < 1e-4);
    }

    #[test]
    fn objekt_drehen_und_kippen() {
        let mut m = modell();
        // Objekt 1 (Teil c) als Quader 10 × 20 × 30 mm auf der Platte bei x 50..60, y 70..90
        m.teile[2].positionen = vec![[50., 70., 0.], [60., 70., 0.], [50., 90., 0.], [50., 70., 30.]];
        // 90° nach vorne kippen (um die x-Achse): oben geht nach −y
        let d = [[1., 0., 0.], [0., 0., -1.], [0., 1., 0.]];
        let (n, g) = objekt_drehen(&m, &[1], 0, d).unwrap();
        assert_eq!(g.teile, 1);
        assert_eq!(g.masse, [10.0, 30.0, 20.0]);
        let p = &n.teile[2].positionen;
        let min = |k: usize| p.iter().map(|q| q[k]).fold(f32::INFINITY, f32::min);
        let max = |k: usize| p.iter().map(|q| q[k]).fold(f32::NEG_INFINITY, f32::max);
        assert!(min(2).abs() < 1e-4, "liegt wieder auf der Platte");
        assert!(((min(0) + max(0)) / 2.0 - 55.0).abs() < 1e-4 && ((min(1) + max(1)) / 2.0 - 80.0).abs() < 1e-4, "Mitte bleibt");
        // die Spitze (oben) zeigt jetzt nach vorne (kleinstes y)
        assert!((p[3][1] - min(1)).abs() < 1e-4);
        // die anderen Objekte bleiben, wie sie sind
        assert_eq!(n.teile[0].positionen, m.teile[0].positionen);
        // um z drehen ändert die Höhe nicht
        let z90 = [[0., -1., 0.], [1., 0., 0.], [0., 0., 1.]];
        let (n2, g2) = objekt_drehen(&m, &[1], 0, z90).unwrap();
        assert_eq!(g2.masse, [20.0, 10.0, 30.0]);
        assert!(n2.teile[2].positionen.iter().all(|q| q[2] >= -1e-4));
        // Spiegeln, Strecken und Unsinn sind keine Drehungen
        assert!(objekt_drehen(&m, &[1], 0, [[-1., 0., 0.], [0., 1., 0.], [0., 0., 1.]]).is_err());
        assert!(objekt_drehen(&m, &[1], 0, [[2., 0., 0.], [0., 1., 0.], [0., 0., 1.]]).is_err());
        assert!(objekt_drehen(&m, &[1], 0, [[f64::NAN, 0., 0.], [0., 1., 0.], [0., 0., 1.]]).is_err());
        assert!(objekt_drehen(&m, &[9], 0, z90).is_err());
    }

    #[test]
    fn objekt_skalieren_spiegeln_und_kopieren() {
        let mut m = modell();
        // Objekt 1 (Teil c) als Quader 10 × 20 × 30 mm bei x 50..60, y 70..90
        m.teile[2].positionen = vec![[50., 70., 0.], [60., 70., 0.], [50., 90., 0.], [50., 70., 30.]];
        let grenzen = |t: &Teil| {
            let min = |k: usize| t.positionen.iter().map(|q| q[k]).fold(f32::INFINITY, f32::min);
            let max = |k: usize| t.positionen.iter().map(|q| q[k]).fold(f32::NEG_INFINITY, f32::max);
            ([min(0), min(1), min(2)], [max(0), max(1), max(2)])
        };
        // doppelt so breit, halb so hoch: Mitte und Unterseite bleiben
        let (n, g) = objekt_skalieren(&m, &[1], 0, [2.0, 1.0, 0.5]).unwrap();
        assert_eq!(g.masse, [20.0, 20.0, 15.0]);
        let (lo, hi) = grenzen(&n.teile[2]);
        assert!((lo[0] - 45.0).abs() < 1e-4 && (hi[0] - 65.0).abs() < 1e-4, "Mitte in x bleibt");
        assert!(lo[2].abs() < 1e-4, "steht auf der Platte");
        assert_eq!(n.teile[2].dreiecke, m.teile[2].dreiecke, "ohne Spiegeln bleibt der Umlaufsinn");
        // Spiegeln (links/rechts): Umlaufsinn dreht sich, Bemalung merkt es sich
        let (n, _) = objekt_skalieren(&m, &[1], 0, [-1.0, 1.0, 1.0]).unwrap();
        let d0 = m.teile[2].dreiecke[0];
        assert_eq!(n.teile[2].dreiecke[0], [d0[0], d0[2], d0[1]]);
        assert_ne!(n.teile[2].bemalung_gespiegelt, m.teile[2].bemalung_gespiegelt);
        let (lo, hi) = grenzen(&n.teile[2]);
        assert!((lo[0] - 50.0).abs() < 1e-4 && (hi[0] - 60.0).abs() < 1e-4, "bleibt an seinem Platz");
        // Unsinn
        assert!(objekt_skalieren(&m, &[1], 0, [0.0, 1.0, 1.0]).is_err());
        assert!(objekt_skalieren(&m, &[1], 0, [f64::NAN, 1.0, 1.0]).is_err());
        assert!(objekt_skalieren(&m, &[9], 0, [2.0, 2.0, 2.0]).is_err());
        // Mehrere Objekte wachsen gemeinsam: der Abstand zwischen ihnen wächst mit
        let (n, g) = objekt_skalieren(&m, &[0, 1], 0, [2.0, 2.0, 2.0]).unwrap();
        assert_eq!(g.objekt, "2 Objekte");
        let alt_a = grenzen(&m.teile[0]).0[0];
        let alt_c = grenzen(&m.teile[2]).0[0];
        let neu_a = grenzen(&n.teile[0]).0[0];
        let neu_c = grenzen(&n.teile[2]).0[0];
        assert!(((neu_c - neu_a) - 2.0 * (alt_c - alt_a)).abs() < 1e-3);
        // Kopieren: neues Objekt mit allen Teilen, rechts daneben mit 5 mm Abstand
        let (n, k) = objekt_kopieren(&m, &[1], 0).unwrap();
        assert_eq!(n.teile.len(), m.teile.len() + 1);
        assert_eq!(k.teile, 1);
        let kopie = n.teile.last().unwrap();
        assert_eq!(kopie.objekt_nr, k.objekte[0]);
        assert!(m.teile.iter().all(|t| t.objekt_nr != kopie.objekt_nr), "neue Nummer");
        assert_eq!(kopie.objekt, format!("{} (Kopie)", m.teile[2].objekt));
        assert_eq!(kopie.filament, m.teile[2].filament, "Farben kommen mit");
        let (lo, _) = grenzen(kopie);
        assert!((lo[0] - 65.0).abs() < 1e-4 && (lo[1] - 70.0).abs() < 1e-4);
        assert!(!k.kein_platz);
        // noch einmal kopieren gibt „(Kopie 2)“
        let (n2, _) = objekt_kopieren(&n, &[1], 0).unwrap();
        assert_eq!(n2.teile.last().unwrap().objekt, format!("{} (Kopie 2)", m.teile[2].objekt));
        assert!(objekt_kopieren(&m, &[9], 0).is_err());        // Löschen: mehrere Objekte auf einmal, aber nie alles
        let (n, g) = objekte_loeschen(&m, &[1], 0).unwrap();
        assert_eq!(n.teile.len(), 2);
        assert_eq!(g.name, "o");
        assert!(objekte_loeschen(&m, &[0, 1], 0).is_err());
        assert!(objekte_loeschen(&m, &[9], 0).is_err());
    }
}
