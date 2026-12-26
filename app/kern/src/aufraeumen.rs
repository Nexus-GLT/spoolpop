//! Scan aufräumen (Schritt 4): lose Krümel entfernen, Löcher schließen, Boden plan schneiden.
//!
//! Scans haben fast immer kleine lose Stücke (Staub, Hintergrund), Löcher, wo die Kamera
//! nicht hinsah, und unten einen offenen, ausgefransten Rand, wo das Ding auf dem Tisch stand.
//!
//! 1. Krümel: zusammenhängende Stücke mit weniger als [`KRUEMEL_ANTEIL`] der Fläche des
//!    größten Stücks im Teil fallen weg. Geschlossene kleine Körper innerhalb des Umrisses der
//!    großen (z. B. eingesetzte Augen in einem Modell von MakerWorld oder Sketchfab) bleiben.
//! 2. Löcher: jeder Rand bekommt einen Deckel wie beim Teilen (Seifenhaut über der
//!    Hauptebene, sonst über einen Kreis gelegt), bei kleinen Löchern in runden Flächen einen
//!    Flicken, der die Krümmung ringsum weiterführt (flicken.rs).
//! 3. Boden: Steht der Scan auf einem mitgescannten Stück Tisch, wird dessen Ebene gesucht
//!    (viel nach oben zeigende Fläche ganz unten) und knapp darüber parallel geschnitten,
//!    sonst waagerecht über dem tiefsten Punkt. Alles darunter fällt weg, geschlossene
//!    Schnittränder bekommen eine ebene Fläche, Tischreste fallen weg. Danach wird das
//!    Modell so gedreht, dass der neue Boden flach auf der Platte liegt.
//!
//! Reihenfolge: erst der Boden, dann Krümel, dann Löcher (offene Schnittränder, wo der Scan
//! schon löchrig war, schließt dann auch „Löcher schließen“). Danach steht das Modell wieder
//! auf 0. Neue Dreiecke bekommen Filament und Scanfarbe vom nächsten alten Dreieck am Rand.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::farben::{schwerpunkt, Naechste};
use crate::flicken;
use crate::schneiden;
use crate::teilen::{self, add, dot, einheit, flaeche, gruppen, kantenkarte, kreuz, laenge, mul, sub, V};
use crate::verfeinern;
use crate::{Fehler, Modell, Teil};

/// Stücke unter diesem Anteil der Fläche des größten Stücks gelten als Krümel
pub const KRUEMEL_ANTEIL: f64 = 0.05;
/// Ein Rand, der so nah (mm) am tiefsten Punkt beginnt, ist der offene Boden
const BODEN_NAH: f64 = 1.0;
/// So viel (mm) über dem höchsten Punkt des offenen Bodens wird geschnitten
const BODEN_ZUGABE: f64 = 0.5;
/// Ein Tisch hat mindestens diesen Anteil der ganzen Oberfläche in einer Ebene ganz unten
const TISCH_ANTEIL: f64 = 0.08;
/// Stärker geneigt ist kein Tisch (Grad)
const TISCH_NEIGUNG_MAX: f64 = 15.0;
/// Stücke, die nach dem Bodenschnitt ganz in dieser Höhe (mm) über dem Schnitt liegen, sind
/// Tischreste und fallen weg, auch wenn sie groß sind
const RESTE_HOEHE: f64 = 5.0;

#[derive(Debug, Clone, Copy, Default, Deserialize)]
pub struct Auftrag {
    #[serde(default)]
    pub kruemel: bool,
    #[serde(default)]
    pub loecher: bool,
    /// Boden plan abschneiden, so viele mm über der Bodenebene (Tisch oder tiefster Punkt;
    /// `None` = nicht)
    #[serde(default)]
    pub boden: Option<f64>,
}

/// Ein Loch im Netz
#[derive(Debug, Clone, Serialize)]
pub struct Loch {
    pub teil: usize,
    /// Randpunkte der Reihe nach (Teil-Koordinaten)
    pub punkte: Vec<[f32; 3]>,
    /// Umfang (mm)
    pub umfang: f64,
    /// Der offene Boden
    pub unten: bool,
    /// Dreiecke am Rand (zum Markieren)
    pub dreiecke: Vec<u32>,
}

/// Was am Scan aufzuräumen ist
#[derive(Debug, Clone, Default, Serialize)]
pub struct Befund {
    /// Zahl der losen Krümel
    pub kruemel: usize,
    /// Je Teil die Dreiecke, die zu Krümeln gehören
    pub kruemel_dreiecke: Vec<Vec<u32>>,
    pub loecher: Vec<Loch>,
    /// Ränder, die sich nicht verfolgen lassen (Netz dort verzweigt)
    pub wirr: usize,
    /// Tiefster und höchster Punkt ohne Krümel (mm)
    pub zmin: f64,
    pub zmax: f64,
    /// Umriss ohne Krümel (Teil-Koordinaten, mm)
    pub lo: [f64; 3],
    pub hi: [f64; 3],
    /// Unten offen (typisch für Scans) oder auf einem Stück Tisch
    pub boden_offen: bool,
    /// Der Scan steht auf einem mitgescannten Stück Tisch
    pub tisch: bool,
    /// Neigung der Bodenebene gegen die Platte (Grad)
    pub neigung: f64,
    /// Bodenebene: Punkt und Normale (nach oben). Geschnitten wird `boden_vorschlag` mm darüber.
    pub boden_punkt: [f64; 3],
    pub boden_normale: [f64; 3],
    /// Vorgeschlagene Schnitthöhe für den Boden (mm über der Bodenebene)
    pub boden_vorschlag: f64,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Bericht {
    pub kruemel: usize,
    pub loecher: usize,
    pub boden: bool,
    /// Teile, in denen kleine Netzfehler gerichtet wurden (verdrehte, doppelte, lose Dreiecke)
    pub geheilt: usize,
    /// Ein Stück Tisch wurde abgeschnitten
    pub tisch: bool,
    /// Um so viel (Grad) gedreht, damit der Boden flach liegt
    pub gedreht: f64,
    pub hinweise: Vec<String>,
}

// ------------------------------------------------------------------ Bausteine

fn punkte64(t: &Teil) -> Vec<V> {
    t.positionen.iter().map(|p| [p[0] as f64, p[1] as f64, p[2] as f64]).collect()
}

/// Je Dreieck: gehört es zu einem Krümel? Dazu die Zahl der Krümel.
fn kruemel_finden(punkte: &[V], dreiecke: &[[u32; 3]]) -> (Vec<bool>, usize) {
    if dreiecke.is_empty() {
        return (Vec::new(), 0);
    }
    let kanten = kantenkarte(dreiecke);
    let (gruppe, zahl) = gruppen(dreiecke, &kanten, |_| true);
    let zahl = zahl as usize;
    let mut fl = vec![0.0; zahl];
    let mut lo = vec![[f64::MAX; 3]; zahl];
    let mut hi = vec![[f64::MIN; 3]; zahl];
    for (i, &g) in gruppe.iter().enumerate() {
        let g = g as usize;
        fl[g] += flaeche(punkte, dreiecke[i]);
        for &p in &dreiecke[i] {
            for k in 0..3 {
                lo[g][k] = lo[g][k].min(punkte[p as usize][k]);
                hi[g][k] = hi[g][k].max(punkte[p as usize][k]);
            }
        }
    }
    // Geschlossen: jede Kante hat genau zwei Dreiecke
    let mut dicht = vec![true; zahl];
    for (_, ds) in kanten.iter() {
        if ds.len() != 2 {
            dicht[gruppe[ds[0] as usize] as usize] = false;
        }
    }
    let groesste = fl.iter().copied().fold(0.0, f64::max);
    let klein: Vec<bool> = fl.iter().map(|&f| f < KRUEMEL_ANTEIL * groesste).collect();
    // Umriss der großen Stücke
    let (mut glo, mut ghi) = ([f64::MAX; 3], [f64::MIN; 3]);
    for g in (0..zahl).filter(|&g| !klein[g]) {
        for k in 0..3 {
            glo[k] = glo[k].min(lo[g][k]);
            ghi[k] = ghi[k].max(hi[g][k]);
        }
    }
    let kruemel: Vec<bool> = (0..zahl).map(|g| klein[g] && !(dicht[g] && (0..3).all(|k| lo[g][k] >= glo[k] && hi[g][k] <= ghi[k]))).collect();
    (gruppe.iter().map(|&g| kruemel[g as usize]).collect(), kruemel.iter().filter(|&&k| k).count())
}

/// Ein Rand: Punkte der Reihe nach (das Netz liegt links, von außen gesehen) und je Kante das
/// Dreieck, zu dem sie gehört
struct Rand {
    punkte: Vec<u32>,
    dreiecke: Vec<u32>,
}

/// Alle Ränder der gewählten Dreiecke. Ränder, die sich nicht sauber verfolgen lassen
/// (verzweigtes Netz, falsch gedrehte Dreiecke), zählen nur mit.
fn raender(dreiecke: &[[u32; 3]], drin: &[bool]) -> (Vec<Rand>, usize) {
    let mut gerichtet: HashMap<(u32, u32), u32> = HashMap::new();
    let mut doppelt: HashSet<(u32, u32)> = HashSet::new();
    for (i, t) in dreiecke.iter().enumerate() {
        if !drin[i] {
            continue;
        }
        for j in 0..3 {
            let k = (t[j], t[(j + 1) % 3]);
            if gerichtet.insert(k, i as u32).is_some() {
                doppelt.insert(k);
            }
        }
    }
    let ist_rand = |a: u32, b: u32| !gerichtet.contains_key(&(b, a));
    // Nächste Randkante ab v: um v herum durch die Fläche drehen
    let naechste = |a: u32, v: u32| -> Option<(u32, u32)> {
        let (mut a, mut t) = (a, *gerichtet.get(&(a, v))?);
        for _ in 0..1000 {
            let d = dreiecke[t as usize];
            let j = (0..3).find(|&j| d[j] == a && d[(j + 1) % 3] == v)?;
            let x = d[(j + 2) % 3];
            if ist_rand(v, x) {
                return Some((v, x));
            }
            t = *gerichtet.get(&(x, v))?;
            a = x;
        }
        None
    };
    let mut start_kanten: Vec<(u32, u32)> = gerichtet.keys().copied().filter(|&(a, b)| ist_rand(a, b)).collect();
    start_kanten.sort_unstable();
    let mut besucht: HashSet<(u32, u32)> = HashSet::new();
    let mut aus = Vec::new();
    let mut wirr = 0;
    for &start in &start_kanten {
        if besucht.contains(&start) {
            continue;
        }
        let mut rand = Rand { punkte: Vec::new(), dreiecke: Vec::new() };
        let mut k = start;
        let ok = loop {
            if !besucht.insert(k) || doppelt.contains(&k) {
                break false;
            }
            rand.punkte.push(k.0);
            rand.dreiecke.push(gerichtet[&k]);
            match naechste(k.0, k.1) {
                Some(n) if n == start => break true,
                Some(n) => k = n,
                None => break false,
            }
        };
        if ok && rand.punkte.len() >= 3 {
            aus.push(rand);
        } else {
            wirr += 1;
        }
    }
    (aus, wirr)
}

fn umfang(punkte: &[V], s: &[u32]) -> f64 {
    (0..s.len()).map(|i| laenge(sub(punkte[s[(i + 1) % s.len()] as usize], punkte[s[i] as usize]))).sum()
}

/// Umriss aller Dreiecke außer Krümeln (über alle Teile)
fn umriss(m: &Modell) -> (V, V) {
    let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
    for t in &m.teile {
        let p = punkte64(t);
        let (kr, _) = kruemel_finden(&p, &t.dreiecke);
        for (d, k) in t.dreiecke.iter().zip(&kr) {
            if *k {
                continue;
            }
            for &i in d {
                for j in 0..3 {
                    lo[j] = lo[j].min(p[i as usize][j]);
                    hi[j] = hi[j].max(p[i as usize][j]);
                }
            }
        }
    }
    (lo, hi)
}

// ------------------------------------------------------------------ Bodenebene

/// Ein mitgescanntes Stück Tisch
struct Tisch {
    punkt: V,
    normale: V,
    /// So nah (mm) liegen 95 % der Tischfläche an der Ebene
    rauschen: f64,
}

/// Löst A x = b (3 × 3, Cramer)
fn loesen3(a: [[f64; 3]; 3], b: [f64; 3]) -> Option<[f64; 3]> {
    let det = |m: [[f64; 3]; 3]| m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    let d = det(a);
    if d.abs() < 1e-12 {
        return None;
    }
    let mut x = [0.0; 3];
    for (k, xk) in x.iter_mut().enumerate() {
        let mut m = a;
        for i in 0..3 {
            m[i][k] = b[i];
        }
        *xk = det(m) / d;
    }
    Some(x)
}

/// Sucht unter dem Scan ein mitgescanntes Stück Tisch: viel nach oben zeigende Fläche in
/// einer Ebene ganz unten.
fn tisch_finden(m: &Modell, lo: V, hi: V) -> Option<Tisch> {
    let hoehe = hi[2] - lo[2];
    if hoehe.is_nan() || hoehe <= 0.0 {
        return None;
    }
    let mut gesamt = 0.0;
    let mut kand: Vec<(V, f64)> = Vec::new();
    let mut alle: Vec<(V, f64)> = Vec::new();
    for t in &m.teile {
        let p = punkte64(t);
        for d in &t.dreiecke {
            let nn = teilen::normale(&p, *d);
            let l = laenge(nn);
            if l <= 0.0 {
                continue;
            }
            let s = mul(add(add(p[d[0] as usize], p[d[1] as usize]), p[d[2] as usize]), 1.0 / 3.0);
            gesamt += l / 2.0;
            alle.push((s, l / 2.0));
            if nn[2] / l > 0.9 && s[2] < lo[2] + 0.3 * hoehe {
                kand.push((s, l / 2.0));
            }
        }
    }
    // Höhe mit der meisten Fläche (Fenster 1,5 mm)
    const SCHRITT: f64 = 0.5;
    let zahl = (0.3 * hoehe / SCHRITT).ceil() as usize + 1;
    let mut fach = vec![0.0; zahl];
    for (s, f) in &kand {
        let i = ((s[2] - lo[2]) / SCHRITT).max(0.0) as usize;
        if i < zahl {
            fach[i] += f;
        }
    }
    let (bi, bf) = (0..zahl).map(|i| (i, fach[i.saturating_sub(1)..(i + 2).min(zahl)].iter().sum::<f64>())).max_by(|a, b| a.1.total_cmp(&b.1))?;
    if bf < TISCH_ANTEIL * gesamt {
        return None;
    }
    // Ebene z = a x + b y + c (flächengewichtet), zweimal mit engerer Auswahl nachrechnen
    let mut e = [0.0, 0.0, lo[2] + (bi as f64 + 0.5) * SCHRITT];
    let abstand = |e: [f64; 3], s: V| (s[2] - (e[0] * s[0] + e[1] * s[1] + e[2])) / (e[0] * e[0] + e[1] * e[1] + 1.0).sqrt();
    for grenze in [2.0, 1.0, 1.0] {
        let mut a = [[0.0; 3]; 3];
        let mut b = [0.0; 3];
        let mut n = 0;
        for (s, f) in &kand {
            if abstand(e, *s).abs() >= grenze {
                continue;
            }
            let x = [s[0], s[1], 1.0];
            for i in 0..3 {
                for j in 0..3 {
                    a[i][j] += f * x[i] * x[j];
                }
                b[i] += f * x[i] * s[2];
            }
            n += 1;
        }
        if n < 10 {
            return None;
        }
        e = loesen3(a, b)?;
    }
    let normale = einheit([-e[0], -e[1], 1.0]);
    if normale[2] < TISCH_NEIGUNG_MAX.to_radians().cos() {
        return None;
    }
    // Punkt: Schwerpunkt der Tischfläche auf der Ebene; Rauschen: 95 % der Fläche
    let mut innen: Vec<(f64, f64)> = Vec::new();
    let (mut sx, mut sy, mut sf) = (0.0, 0.0, 0.0);
    for (s, f) in &kand {
        let d = abstand(e, *s);
        if d.abs() < 2.0 {
            innen.push((d.abs(), *f));
            sx += s[0] * f;
            sy += s[1] * f;
            sf += f;
        }
    }
    innen.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut summe = 0.0;
    let rauschen = innen.iter().find(|(_, f)| {
        summe += f;
        summe >= 0.95 * sf
    })?;
    let (cx, cy) = (sx / sf, sy / sf);
    let punkt = [cx, cy, e[0] * cx + e[1] * cy + e[2]];
    // Wirklich unten? Unter dem Tisch liegt so gut wie nichts.
    let darunter: f64 = alle.iter().filter(|(s, _)| dot(sub(*s, punkt), normale) < -3.0).map(|x| x.1).sum();
    if darunter > 0.02 * gesamt {
        return None;
    }
    Some(Tisch { punkt, normale, rauschen: rauschen.0 })
}

/// Vorgeschlagene Schnitthöhe über dem Tisch (mm): knapp über dessen Rauschen
fn tisch_vorschlag(t: &Tisch) -> f64 {
    (t.rauschen + 0.6).clamp(0.8, 5.0)
}

/// Bodenebene: Tisch, sonst waagerecht durch den tiefsten Punkt
fn bodenebene(m: &Modell, lo: V, hi: V) -> (V, V, Option<Tisch>) {
    match tisch_finden(m, lo, hi) {
        Some(t) => (t.punkt, t.normale, Some(t)),
        None => ([(lo[0] + hi[0]) / 2.0, (lo[1] + hi[1]) / 2.0, lo[2]], [0.0, 0.0, 1.0], None),
    }
}

/// Schließt der Deckel (für die obere Seite) genau die Schleifen? Jede Schleifenkante einmal in der
/// richtigen Richtung, alle anderen Kanten paarweise.
fn deckel_passt(deckel: &[[u32; 3]], schleifen: &[&Vec<u32>]) -> bool {
    let mut zahl: HashMap<(u32, u32), i32> = HashMap::new();
    let mut dazu = |a: u32, b: u32| if a < b { *zahl.entry((a, b)).or_default() += 1 } else { *zahl.entry((b, a)).or_default() -= 1 };
    for d in deckel {
        for j in 0..3 {
            dazu(d[j], d[(j + 1) % 3]);
        }
    }
    for s in schleifen {
        for j in 0..s.len() {
            dazu(s[(j + 1) % s.len()], s[j]);
        }
    }
    zahl.values().all(|&z| z == 0)
}

/// Schneidet ein Teil an der Ebene und behält, was darüber liegt. Geschlossene Schnittränder
/// bekommen eine ebene Fläche; offene (der Scan war dort schon löchrig) bleiben offen, die
/// schließt danach „Löcher schließen“. Dazu die Zahl der offenen Schnittränder.
fn unten_abschneiden(t: &Teil, punkt: V, n: V) -> (Teil, usize) {
    let mut netz = verfeinern::verfeinern(t);
    // Keine Ecke genau auf der Ebene (wie beim Schneiden)
    const NAH: f64 = 0.0005;
    let mut wert: Vec<f64> = netz.punkte.iter().map(|p| dot(sub(*p, punkt), n)).collect();
    for (i, w) in wert.iter_mut().enumerate() {
        if w.abs() < NAH {
            let neu = if *w >= 0.0 { NAH } else { -NAH };
            netz.punkte[i] = add(netz.punkte[i], mul(n, neu - *w));
            *w = neu;
        }
    }
    // Herkunft je Dreieck nach dem Zerlegen (ein geteiltes Dreieck wird zu dreien)
    let mut herkunft: Vec<u32> = Vec::with_capacity(netz.dreiecke.len() + 64);
    for (k, d) in netz.dreiecke.iter().enumerate() {
        let s = d.map(|i| wert[i as usize] > 0.0);
        let zahl = if s[0] == s[1] && s[1] == s[2] { 1 } else { 3 };
        herkunft.extend(std::iter::repeat_n(netz.herkunft[k].0, zahl));
    }
    let (punkte, mut dreiecke, mut farben, mut her, schleifen, offen) = match schneiden::zerlegen(&netz, &wert) {
        Ok(z) if z.dreiecke.len() == herkunft.len() => {
            let mut ds = Vec::new();
            let mut fs = Vec::new();
            let mut hs = Vec::new();
            for i in 0..z.dreiecke.len() {
                if z.oben[i] {
                    ds.push(z.dreiecke[i]);
                    fs.push(z.farbe[i]);
                    hs.push(herkunft[i]);
                }
            }
            (z.punkte, ds, fs, hs, z.schleifen, z.offen)
        }
        // Netz an der Schnittstelle verzweigt: grob, nur ganze Dreiecke über der Ebene
        _ => {
            let mut ds = Vec::new();
            let mut fs = Vec::new();
            let mut hs = Vec::new();
            for (k, d) in netz.dreiecke.iter().enumerate() {
                if d.iter().all(|&i| wert[i as usize] > 0.0) {
                    ds.push(*d);
                    fs.push(netz.farbe[k]);
                    hs.push(netz.herkunft[k].0);
                }
            }
            (netz.punkte.clone(), ds, fs, hs, Vec::new(), 1)
        }
    };
    let mut punkte = punkte;
    let behalten = dreiecke.len();
    // Schnittflächen: am liebsten alle geschlossenen Schleifen zusammen eben (gerade/ungerade, so
    // bleiben Hohlräume offen). Stecken Körper ineinander, passt das nicht zu ihren Rändern; dann
    // jeder Körper für sich, zuletzt jede Schleife für sich.
    if !schleifen.is_empty() {
        let u = einheit(kreuz(n, if n[0].abs() < 0.6 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] }));
        let v = kreuz(n, u);
        let eben = |p: V| [dot(sub(p, punkt), u), dot(sub(p, punkt), v)];
        let versuch = |punkte: &mut Vec<V>, wahl: &[&Vec<u32>]| -> Option<Vec<[u32; 3]>> {
            let q: Vec<Vec<[f64; 2]>> = wahl.iter().map(|s| s.iter().map(|&i| eben(punkte[i as usize])).collect()).collect();
            let global: Vec<u32> = wahl.iter().flat_map(|s| s.iter().copied()).collect();
            let (p2, ds) = teilen::triangulieren_alle(&q, &[], None)?;
            if p2.len() != global.len() {
                return None;
            }
            // Die Fläche zeigt nach unten (aus dem Stück heraus)
            let deckel: Vec<[u32; 3]> = ds
                .iter()
                .map(|d| {
                    let g = d.map(|i| global[i]);
                    if dot(teilen::normale(punkte, g), n) > 0.0 { teilen::umgedreht(g) } else { g }
                })
                .collect();
            deckel_passt(&deckel, wahl).then_some(deckel)
        };
        let alle: Vec<&Vec<u32>> = schleifen.iter().collect();
        match versuch(&mut punkte, &alle) {
            Some(d) => dreiecke.extend(d),
            None => {
                let (gruppe, _) = teilen::alle_gruppen(&dreiecke);
                let mut schale = vec![u32::MAX; punkte.len()];
                for (d, g) in dreiecke.iter().zip(&gruppe) {
                    for &e in d {
                        schale[e as usize] = *g;
                    }
                }
                let mut je: std::collections::BTreeMap<u32, Vec<&Vec<u32>>> = Default::default();
                for s in &schleifen {
                    je.entry(schale[s[0] as usize]).or_default().push(s);
                }
                for wahl in je.values() {
                    if let Some(d) = versuch(&mut punkte, wahl) {
                        dreiecke.extend(d);
                        continue;
                    }
                    for s in wahl {
                        // Der Deckel passt so zur unteren Seite, hier bleibt die obere
                        dreiecke.extend(teilen::deckel(&mut punkte, s, None).0.into_iter().map(teilen::umgedreht));
                    }
                }
            }
        }
    }
    // Farben der Schnittfläche vom nächsten Dreieck darüber
    if dreiecke.len() > behalten && behalten > 0 {
        let p32: Vec<[f32; 3]> = punkte.iter().map(|p| [p[0] as f32, p[1] as f32, p[2] as f32]).collect();
        let suche = Naechste::neu(dreiecke[..behalten].iter().map(|&d| schwerpunkt(&p32, d)).collect());
        for i in behalten..dreiecke.len() {
            let k = suche.finden(schwerpunkt(&p32, dreiecke[i])).unwrap_or(0) as usize;
            farben.push(farben[k]);
            her.push(her[k]);
        }
    }
    let mut nummer: HashMap<u32, u32> = HashMap::new();
    let mut positionen: Vec<[f32; 3]> = Vec::new();
    let ds: Vec<[u32; 3]> = dreiecke
        .iter()
        .map(|d| {
            d.map(|i| {
                *nummer.entry(i).or_insert_with(|| {
                    let p = punkte[i as usize];
                    positionen.push([p[0] as f32, p[1] as f32, p[2] as f32]);
                    (positionen.len() - 1) as u32
                })
            })
        })
        .collect();
    let neu = Teil {
        positionen,
        bemalung: if t.bemalung.is_empty() { Vec::new() } else { vec![None; ds.len()] },
        scanfarben: if t.scanfarben.len() == t.dreiecke.len() { her.iter().map(|&h| t.scanfarben[h as usize]).collect() } else { Vec::new() },
        filament: farben,
        dreiecke: ds,
        bemalung_gespiegelt: false,
        ..t.clone()
    };
    (neu, offen)
}

/// Dreht das ganze Modell um `punkt`, sodass `n` nach oben zeigt. Liefert den Winkel (Grad).
fn aufrichten(m: &mut Modell, punkt: V, n: V) -> f64 {
    let n = einheit(n);
    let winkel = n[2].clamp(-1.0, 1.0).acos();
    if winkel.to_degrees() < 0.05 {
        return 0.0;
    }
    let achse = einheit(kreuz(n, [0.0, 0.0, 1.0]));
    let (s, c) = winkel.sin_cos();
    let drehen = |p: V| -> V {
        // Rodrigues
        let x = sub(p, punkt);
        let r = add(add(mul(x, c), mul(kreuz(achse, x), s)), mul(achse, dot(achse, x) * (1.0 - c)));
        add(r, punkt)
    };
    for q in m.teile.iter_mut().flat_map(|t| t.positionen.iter_mut()) {
        let r = drehen([q[0] as f64, q[1] as f64, q[2] as f64]);
        *q = [r[0] as f32, r[1] as f32, r[2] as f32];
    }
    winkel.to_degrees()
}

// ------------------------------------------------------------------ Befund

/// Untersucht das Modell: Krümel, Löcher, offener Boden. Ändert nichts.
pub fn untersuchen(m: &Modell) -> Befund {
    let mut b = Befund::default();
    let (lo, hi) = umriss(m);
    let (zmin, zmax) = (lo[2], hi[2]);
    if zmin > zmax {
        return b;
    }
    b.zmin = zmin;
    b.zmax = zmax;
    b.lo = lo;
    b.hi = hi;
    let (bp, bn, tisch) = bodenebene(m, lo, hi);
    b.boden_punkt = bp;
    b.boden_normale = bn;
    b.tisch = tisch.is_some();
    b.neigung = bn[2].clamp(-1.0, 1.0).acos().to_degrees();
    let tisch_hoehe = tisch.as_ref().map(tisch_vorschlag);
    let mut boden: Option<(usize, f64)> = None; // (Loch, höchster Punkt)
    for (nr, t) in m.teile.iter().enumerate() {
        let p = punkte64(t);
        let (kr, zahl) = kruemel_finden(&p, &t.dreiecke);
        b.kruemel += zahl;
        b.kruemel_dreiecke.push((0..kr.len() as u32).filter(|&i| kr[i as usize]).collect());
        let drin: Vec<bool> = kr.iter().map(|k| !k).collect();
        let (rs, wirr) = raender(&t.dreiecke, &drin);
        b.wirr += wirr;
        for r in rs {
            let lo = r.punkte.iter().map(|&i| p[i as usize][2]).fold(f64::MAX, f64::min);
            let hi = r.punkte.iter().map(|&i| p[i as usize][2]).fold(f64::MIN, f64::max);
            let u = umfang(&p, &r.punkte);
            // Mit Tisch: Ränder, die ganz in der Schnitthöhe liegen (Rand des Tischs), fallen beim Boden weg
            let unten = tisch_hoehe.is_some_and(|h| r.punkte.iter().all(|&i| dot(sub(p[i as usize], bp), bn) <= h + 0.5));
            if tisch.is_none() && lo <= zmin + BODEN_NAH && boden.is_none_or(|(l, _)| u > b.loecher[l].umfang) {
                boden = Some((b.loecher.len(), hi));
            }
            let mut dreiecke = r.dreiecke.clone();
            dreiecke.sort_unstable();
            dreiecke.dedup();
            b.loecher.push(Loch { teil: nr, punkte: r.punkte.iter().map(|&i| t.positionen[i as usize]).collect(), umfang: u, unten, dreiecke });
        }
    }
    let hoehe = zmax - zmin;
    if let Some(h) = tisch_hoehe {
        b.boden_offen = true;
        b.boden_vorschlag = h;
        return b;
    }
    match boden {
        Some((l, hi)) => {
            b.loecher[l].unten = true;
            b.boden_offen = true;
            b.boden_vorschlag = (hi - zmin + BODEN_ZUGABE).clamp(0.5_f64.min(hoehe * 0.5), (hoehe * 0.5).max(0.1));
        }
        None => b.boden_vorschlag = 1.0_f64.min(hoehe * 0.5),
    }
    b
}

// ------------------------------------------------------------------ Aufräumen

/// Stücke, die nach dem Bodenschnitt ganz knapp über der Schnittebene liegen (Tischreste),
/// außer dem größten. Je Dreieck true = weg; dazu die Zahl der Stücke.
fn tischreste(punkte: &[V], dreiecke: &[[u32; 3]], punkt: V, n: V) -> (Vec<bool>, usize) {
    if dreiecke.is_empty() {
        return (Vec::new(), 0);
    }
    let kanten = kantenkarte(dreiecke);
    let (gruppe, zahl) = gruppen(dreiecke, &kanten, |_| true);
    let mut fl = vec![0.0; zahl as usize];
    let mut hoch = vec![f64::MIN; zahl as usize];
    for (i, &g) in gruppe.iter().enumerate() {
        fl[g as usize] += flaeche(punkte, dreiecke[i]);
        for &p in &dreiecke[i] {
            hoch[g as usize] = hoch[g as usize].max(dot(sub(punkte[p as usize], punkt), n));
        }
    }
    let groesste = (0..zahl as usize).max_by(|&x, &y| fl[x].total_cmp(&fl[y])).unwrap_or(0);
    let weg: Vec<bool> = (0..zahl as usize).map(|g| g != groesste && hoch[g] <= RESTE_HOEHE).collect();
    (gruppe.iter().map(|&g| weg[g as usize]).collect(), weg.iter().filter(|&&w| w).count())
}

/// Was nach dem Füllen noch offen ist (Ränder, die sich an Kanten verzweigen): Die überzähligen
/// Kantenrichtungen bilden immer geschlossene Züge. Jeder wird in einfache Schleifen zerlegt und mit
/// einem Fächer geschlossen. Je Schleife: die Deckel und ein Dreieck am Rand (für die Farbe).
fn rest_schliessen(punkte: &mut Vec<V>, dreiecke: &[[u32; 3]], drin: impl Fn(usize) -> bool) -> Vec<(Vec<[u32; 3]>, u32)> {
    let mut zahl: std::collections::BTreeMap<(u32, u32), (i32, u32)> = Default::default();
    for (i, d) in dreiecke.iter().enumerate().filter(|(i, _)| drin(*i)) {
        for j in 0..3 {
            let (a, b) = (d[j], d[(j + 1) % 3]);
            let e = zahl.entry((a.min(b), a.max(b))).or_insert((0, i as u32));
            e.0 += if a < b { 1 } else { -1 };
        }
    }
    // Ab jeder Ecke die Kanten, die der Deckel braucht (gegen die Richtung im Netz)
    let mut weiter: std::collections::BTreeMap<u32, Vec<(u32, u32)>> = Default::default();
    for (&(a, b), &(n, d)) in &zahl {
        let (von, nach) = if n > 0 { (b, a) } else { (a, b) };
        for _ in 0..n.unsigned_abs() {
            weiter.entry(von).or_default().push((nach, d));
        }
    }
    let mut aus = Vec::new();
    let starts: Vec<u32> = weiter.keys().copied().collect();
    for start in starts {
        while weiter.get(&start).is_some_and(|w| !w.is_empty()) {
            let mut weg: Vec<(u32, u32)> = Vec::new();
            let mut stelle: HashMap<u32, usize> = HashMap::new();
            let mut v = start;
            while let Some((nach, d)) = weiter.get_mut(&v).and_then(|w| w.pop()) {
                stelle.insert(v, weg.len());
                weg.push((v, d));
                v = nach;
                let Some(&ab) = stelle.get(&v) else { continue };
                let schleife = weg.split_off(ab);
                for (p, _) in &schleife {
                    stelle.remove(p);
                }
                let am_rand = schleife[0].1;
                let n = schleife.len();
                let deckel = if n == 3 {
                    vec![[schleife[0].0, schleife[1].0, schleife[2].0]]
                } else {
                    let summe = schleife.iter().fold([0.0; 3], |s, (p, _)| add(s, punkte[*p as usize]));
                    let m = punkte.len() as u32;
                    punkte.push(mul(summe, 1.0 / n as f64));
                    (0..n).map(|i| [schleife[i].0, schleife[(i + 1) % n].0, m]).collect()
                };
                aus.push((deckel, am_rand));
            }
        }
    }
    aus
}

/// Krümel entfernen und Löcher schließen in einem Teil. `None`, wenn nichts zu tun war.
/// `schnitt`: Ebene des Bodenschnitts (Punkt, Normale); Tischreste darüber fallen immer weg.
fn teil_aufraeumen(t: &Teil, a: &Auftrag, schnitt: Option<(V, V)>, bericht: &mut Bericht, unsicher: &mut usize, wirr: &mut usize) -> Option<Teil> {
    let mut punkte = punkte64(t);
    let (kr, zahl) = kruemel_finden(&punkte, &t.dreiecke);
    let (reste, reste_zahl) = match schnitt {
        Some((p, n)) => tischreste(&punkte, &t.dreiecke, p, n),
        None => (vec![false; t.dreiecke.len()], 0),
    };
    let behalten: Vec<bool> = (0..t.dreiecke.len()).map(|i| !reste[i] && !(a.kruemel && kr[i])).collect();
    // Tischreste gehören zum Tisch, nicht zu den Krümeln (der Befund nennt sie nicht).
    // Beide sind ganze Stücke: Krümel zählen, die kein Tischrest sind.
    let zahl = match (a.kruemel, reste_zahl) {
        (false, _) => 0,
        (true, 0) => zahl,
        (true, _) => gruppen(&t.dreiecke, &kantenkarte(&t.dreiecke), |i| kr[i] && !reste[i]).1 as usize,
    };
    let mut dreiecke: Vec<[u32; 3]> = Vec::with_capacity(t.dreiecke.len());
    // Herkunft je Dreieck im neuen Netz; neu = noch nicht im alten Teil
    let mut herkunft: Vec<u32> = Vec::with_capacity(t.dreiecke.len());
    let mut neu: Vec<bool> = Vec::with_capacity(t.dreiecke.len());
    for (i, d) in t.dreiecke.iter().enumerate() {
        if behalten[i] {
            dreiecke.push(*d);
            herkunft.push(i as u32);
            neu.push(false);
        }
    }
    let mut geaendert = reste_zahl > 0;
    if zahl > 0 {
        bericht.kruemel += zahl;
        geaendert = true;
    }
    if a.loecher {
        // Krümel, die bleiben sollen, bekommen keine Deckel
        let mut drin: Vec<bool> = herkunft.iter().map(|&h| !kr[h as usize]).collect();
        let (rs, _) = raender(&dreiecke, &drin);
        let netz_vorher = dreiecke.len();
        for r in &rs {
            // Flicken, der die Krümmung ringsum weiterführt; wo das nicht geht, ein einfacher Deckel
            let (deckel, art) = match flicken::flicken(&mut punkte, &dreiecke, &r.punkte) {
                Some(d) => (d, teilen::Deckel::Seifenhaut),
                None => {
                    let (d, art, _) = teilen::deckel(&mut punkte, &r.punkte, None);
                    (d, art)
                }
            };
            if art == teilen::Deckel::Unsicher {
                *unsicher += 1;
            }
            // Farbe vom nächsten Dreieck am Rand
            let p32: Vec<[f32; 3]> = punkte.iter().map(|p| [p[0] as f32, p[1] as f32, p[2] as f32]).collect();
            let suche = Naechste::neu(r.dreiecke.iter().map(|&d| schwerpunkt(&p32, dreiecke[d as usize])).collect());
            for d in deckel {
                let k = suche.finden(schwerpunkt(&p32, d)).unwrap_or(0);
                herkunft.push(herkunft[r.dreiecke[k as usize] as usize]);
                neu.push(true);
                dreiecke.push(d);
            }
            bericht.loecher += 1;
            geaendert = true;
        }
        for (deckel, am_rand) in rest_schliessen(&mut punkte, &dreiecke, |i| i >= netz_vorher || drin[i]) {
            // Ein einzelnes Dreieck oder Viereck sitzt immer richtig, größere Fächer soll man ansehen
            *unsicher += (deckel.len() > 4) as usize;
            for d in deckel {
                herkunft.push(herkunft[am_rand as usize]);
                neu.push(true);
                dreiecke.push(d);
            }
            bericht.loecher += 1;
            geaendert = true;
        }
        // Ein Deckel genau auf einem vorhandenen Dreieck (Rückseite an Rückseite) hat kein Inneres
        let mut paare: HashMap<[u32; 3], [Vec<usize>; 2]> = HashMap::new();
        for (i, d) in dreiecke.iter().enumerate() {
            let k = (0..3).min_by_key(|&k| d[k]).unwrap_or(0);
            let (a, b, c) = (d[k], d[(k + 1) % 3], d[(k + 2) % 3]);
            paare.entry([a, b.min(c), b.max(c)]).or_default()[(b > c) as usize].push(i);
        }
        let mut weg = vec![false; dreiecke.len()];
        for [vorn, hinten] in paare.values() {
            for (&x, &y) in vorn.iter().zip(hinten) {
                if x >= netz_vorher || y >= netz_vorher {
                    weg[x] = true;
                    weg[y] = true;
                }
            }
        }
        if weg.contains(&true) {
            fn uebrig<T>(v: &mut Vec<T>, weg: &[bool]) {
                let mut i = 0;
                v.retain(|_| {
                    i += 1;
                    !weg[i - 1]
                });
            }
            let mut drin_neu: Vec<bool> = (0..dreiecke.len()).map(|i| i >= netz_vorher || drin[i]).collect();
            uebrig(&mut drin_neu, &weg);
            uebrig(&mut dreiecke, &weg);
            uebrig(&mut herkunft, &weg);
            uebrig(&mut neu, &weg);
            drin = drin_neu;
        } else {
            drin.resize(dreiecke.len(), true);
        }
        // Liegt eine Deckelkante auf einer Netzkante, bekommt sie eigene Punkte
        let mut geteilt = Vec::new();
        verfeinern::entflechten(&mut punkte, &mut dreiecke, |alt| geteilt.push(alt));
        for alt in geteilt {
            herkunft.push(herkunft[alt]);
            neu[alt] = true;
            neu.push(true);
            geaendert = true;
        }
        let drin: Vec<[u32; 3]> = dreiecke.iter().enumerate().filter(|(i, _)| drin.get(*i) != Some(&false)).map(|x| *x.1).collect();
        *wirr += (verfeinern::offene_kanten(&drin) > 0) as usize;
    }
    if !geaendert {
        return None;
    }
    // Punkte neu nummerieren (Krümel weg)
    let mut nummer: HashMap<u32, u32> = HashMap::new();
    let mut positionen: Vec<[f32; 3]> = Vec::new();
    let dreiecke: Vec<[u32; 3]> = dreiecke
        .iter()
        .map(|d| {
            d.map(|i| {
                *nummer.entry(i).or_insert_with(|| {
                    let p = punkte[i as usize];
                    positionen.push([p[0] as f32, p[1] as f32, p[2] as f32]);
                    (positionen.len() - 1) as u32
                })
            })
        })
        .collect();
    Some(Teil {
        positionen,
        filament: herkunft.iter().map(|&h| t.filament.get(h as usize).copied().unwrap_or(t.grund)).collect(),
        bemalung: if t.bemalung.is_empty() {
            Vec::new()
        } else {
            herkunft.iter().zip(&neu).map(|(&h, &n)| if n { None } else { t.bemalung.get(h as usize).cloned().flatten() }).collect()
        },
        scanfarben: if t.scanfarben.len() == t.dreiecke.len() { herkunft.iter().map(|&h| t.scanfarben[h as usize]).collect() } else { Vec::new() },
        dreiecke,
        ..t.clone()
    })
}

/// Räumt das Modell auf (neues Modell).
pub fn aufraeumen(m: &Modell, a: &Auftrag) -> Result<(Modell, Bericht), Fehler> {
    let mut bericht = Bericht::default();
    let (lo, hi) = umriss(m);
    let mut modell = m.clone();
    let (mut unsicher, mut wirr) = (0, 0);
    // Doppelte, verdrehte und lose Dreiecke zuerst richten: sonst sind Ränder nicht zu verfolgen
    if a.loecher {
        for t in modell.teile.iter_mut() {
            if let Some((neu, _)) = crate::heilen::heilen(t, true) {
                *t = neu;
                bericht.geheilt += 1;
            }
        }
    }
    // Krümel wie im Befund zählen: manche fallen schon mit dem Boden weg
    let kruemel_vorher: usize = if a.kruemel { m.teile.iter().map(|t| kruemel_finden(&punkte64(t), &t.dreiecke).1).sum() } else { 0 };

    // 1. Boden
    let mut schnitt: Option<(V, V)> = None;
    let mut offen = 0;
    if let Some(h) = a.boden.filter(|h| *h > 0.0 && lo[2].is_finite()) {
        let (bp, n, tisch) = bodenebene(m, lo, hi);
        let punkt = add(bp, mul(n, h));
        for nr in (0..modell.teile.len()).rev() {
            let t = &modell.teile[nr];
            let w: Vec<f64> = t.positionen.iter().map(|p| dot(sub([p[0] as f64, p[1] as f64, p[2] as f64], punkt), n)).collect();
            let (wmin, wmax) = w.iter().fold((f64::MAX, f64::MIN), |x, &v| (x.0.min(v), x.1.max(v)));
            if wmin >= 0.0 {
                continue;
            }
            if wmax <= 0.0 {
                modell.teile.remove(nr);
                continue;
            }
            let (neu, o) = unten_abschneiden(t, punkt, n);
            offen += o;
            if neu.dreiecke.is_empty() {
                modell.teile.remove(nr);
            } else {
                modell.teile[nr] = neu;
            }
        }
        bericht.boden = true;
        bericht.tisch = tisch.is_some();
        schnitt = Some((punkt, n));
    }

    // 2. Krümel und Tischreste, 3. Löcher
    for t in modell.teile.iter_mut() {
        if let Some(neu) = teil_aufraeumen(t, a, schnitt, &mut bericht, &mut unsicher, &mut wirr) {
            *t = neu;
        }
    }
    modell.teile.retain(|t| !t.dreiecke.is_empty());
    bericht.kruemel = bericht.kruemel.max(kruemel_vorher);
    if modell.teile.is_empty() {
        return Err(teilen::fehler(if bericht.boden {
            "Nach dem Aufräumen bliebe nichts übrig. Bitte den Boden niedriger schneiden."
        } else {
            "Dem Modell fehlt zu viel: Es besteht nur noch aus einzelnen Flächen, daraus lässt sich kein Körper bauen. Hol dir die Datei am besten neu."
        }));
    }
    if offen > 0 && !a.loecher {
        bericht.hinweise.push("Der Boden ist an einer Stelle offen geblieben, weil der Scan dort schon ein Loch hatte. „Löcher schließen“ macht ihn zu.".into());
    }

    // Boden flach auf die Platte
    if let Some((punkt, n)) = schnitt {
        bericht.gedreht = aufrichten(&mut modell, punkt, n);
    }

    // Wieder auf die Platte stellen (nur die Höhe)
    let tief = modell.teile.iter().flat_map(|t| t.positionen.iter()).map(|p| p[2]).fold(f32::MAX, f32::min);
    if tief.is_finite() && tief != 0.0 {
        for p in modell.teile.iter_mut().flat_map(|t| t.positionen.iter_mut()) {
            p[2] -= tief;
        }
    }
    if unsicher > 0 {
        bericht.hinweise.push(format!(
            "{} {} hat einen verwinkelten Rand, der Deckel darüber ist vielleicht nicht schön. Schau dir die Stelle an.",
            unsicher,
            if unsicher == 1 { "Loch" } else { "Löcher" }
        ));
    }
    if wirr > 0 {
        bericht.hinweise.push(format!(
            "{} {} nicht ganz zu, weil das Netz dort verzweigt ist. Bambu Studio repariert das meist beim Slicen.",
            wirr,
            if wirr == 1 { "Teil ging" } else { "Teile gingen" }
        ));
    }
    if bericht.kruemel == 0 && bericht.loecher == 0 && bericht.geheilt == 0 && !bericht.boden {
        return Err(teilen::fehler("Es gab nichts aufzuräumen."));
    }
    Ok((modell, bericht))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::verfeinern;
    use crate::Quelle;

    /// Kugel (Radius r, Mitte c) aus einer unterteilten Ikosaeder-Fläche
    fn kugel(c: V, r: f64, stufen: u32) -> (Vec<V>, Vec<[u32; 3]>) {
        let t = (1.0 + 5f64.sqrt()) / 2.0;
        let mut p: Vec<V> = vec![
            [-1.0, t, 0.0], [1.0, t, 0.0], [-1.0, -t, 0.0], [1.0, -t, 0.0], [0.0, -1.0, t], [0.0, 1.0, t],
            [0.0, -1.0, -t], [0.0, 1.0, -t], [t, 0.0, -1.0], [t, 0.0, 1.0], [-t, 0.0, -1.0], [-t, 0.0, 1.0],
        ];
        for x in p.iter_mut() {
            *x = teilen::einheit(*x);
        }
        let mut f: Vec<[u32; 3]> = vec![
            [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
            [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
        ];
        for _ in 0..stufen {
            let mut mitte: HashMap<(u32, u32), u32> = HashMap::new();
            let mut neu = Vec::new();
            for d in &f {
                let mut m = |a: u32, b: u32| -> u32 {
                    *mitte.entry((a.min(b), a.max(b))).or_insert_with(|| {
                        p.push(teilen::einheit(teilen::add(p[a as usize], p[b as usize])));
                        (p.len() - 1) as u32
                    })
                };
                let (ab, bc, ca) = (m(d[0], d[1]), m(d[1], d[2]), m(d[2], d[0]));
                neu.extend([[d[0], ab, ca], [d[1], bc, ab], [d[2], ca, bc], [ab, bc, ca]]);
            }
            f = neu;
        }
        (p.into_iter().map(|x| teilen::add(c, teilen::mul(x, r))).collect(), f)
    }

    /// Rohscan: Kugel, unten schräg offen, ein Loch an der Seite, zwei Krümel
    fn rohscan() -> Modell {
        let (mut p, d) = kugel([50.0, 50.0, 20.0], 20.0, 4);
        let seite = [70.0, 50.0, 20.0];
        let d: Vec<[u32; 3]> = d
            .into_iter()
            .filter(|t| {
                let s = [0, 1, 2].map(|k| t.iter().map(|&i| p[i as usize][k]).sum::<f64>() / 3.0);
                let unten = s[2] < 3.0 + 0.1 * (s[0] - 50.0);
                let loch = laenge(sub(s, seite)) < 3.0;
                !unten && !loch
            })
            .collect();
        let mut d = d;
        for (c, r) in [([90.0, 50.0, 5.0], 1.0), ([20.0, 30.0, 30.0], 1.5)] {
            let (kp, kd) = kugel(c, r, 1);
            let basis = p.len() as u32;
            p.extend(kp);
            d.extend(kd.into_iter().map(|t| t.map(|i| i + basis)));
        }
        let n = d.len();
        let teil = Teil {
            name: "Rohscan".into(),
            objekt: "Rohscan".into(),
            positionen: p.iter().map(|x| [x[0] as f32, x[1] as f32, x[2] as f32]).collect(),
            filament: vec![1; n],
            grund: 1,
            scanfarben: (0..n).map(|i| if p[d[i][0] as usize][0] > 50.0 { [200, 30, 30] } else { [30, 30, 200] }).collect(),
            dreiecke: d,
            ..Default::default()
        };
        Modell {
            name: "Rohscan".into(),
            quelle: Quelle::Scan,
            filamente: crate::grundfilamente(),
            teile: vec![teil],
            platten: vec![crate::Platte::neu("Platte 1", [0.0, 0.0])],
            bett: crate::H2C_BETT,
            hinweise: Vec::new(),
            projekt_einstellungen: None,
        }
    }

    #[test]
    fn eingesetzte_augen_sind_keine_kruemel() {
        let mut m = rohscan();
        // geschlossene kleine Kugel im Umriss (Auge), offenes Stück im Umriss (Krümel)
        let t = &mut m.teile[0];
        let (kp, kd) = kugel([50.0, 32.0, 25.0], 1.5, 1);
        let basis = t.positionen.len() as u32;
        t.positionen.extend(kp.iter().map(|x| [x[0] as f32, x[1] as f32, x[2] as f32]));
        t.dreiecke.extend(kd.iter().map(|d| d.map(|i| i + basis)));
        let (kp, kd) = kugel([45.0, 45.0, 30.0], 1.5, 1);
        let basis = t.positionen.len() as u32;
        t.positionen.extend(kp.iter().map(|x| [x[0] as f32, x[1] as f32, x[2] as f32]));
        t.dreiecke.extend(kd.iter().take(40).map(|d| d.map(|i| i + basis)));
        let n = t.dreiecke.len();
        t.filament.resize(n, 1);
        t.scanfarben.resize(n, [0, 0, 0]);
        let b = untersuchen(&m);
        assert_eq!(b.kruemel, 3, "zwei außen, ein offenes Stück innen; das Auge bleibt");
    }

    /// Kugel auf einem leicht schrägen Stück Tisch (wie ein Scan, der den Tisch mitnimmt)
    fn auf_dem_tisch() -> Modell {
        let mut m = rohscan();
        let (mut p, mut d) = kugel([50.0, 50.0, 22.5], 20.0, 4);
        let tisch_z = |x: f64| 3.0 + 0.01 * (x - 50.0);
        let n = 40;
        let basis = p.len() as u32;
        for j in 0..=n {
            for i in 0..=n {
                let (x, y) = (10.0 + 80.0 * i as f64 / n as f64, 10.0 + 80.0 * j as f64 / n as f64);
                p.push([x, y, tisch_z(x) + 0.05 * ((i * 7 + j * 13) % 5) as f64 / 5.0]);
            }
        }
        for j in 0..n as u32 {
            for i in 0..n as u32 {
                let a = basis + j * (n as u32 + 1) + i;
                let b = a + n as u32 + 1;
                d.push([a, a + 1, b]);
                d.push([a + 1, b + 1, b]);
            }
        }
        let k = d.len();
        let t = &mut m.teile[0];
        t.positionen = p.iter().map(|x| [x[0] as f32, x[1] as f32, x[2] as f32]).collect();
        t.dreiecke = d;
        t.filament = vec![1; k];
        t.scanfarben = (0..k).map(|i| if i < 5120 { [40, 160, 60] } else { [200, 160, 100] }).collect();
        m
    }

    #[test]
    fn tisch_wird_erkannt_abgeschnitten_und_gerade_gestellt() {
        let m = auf_dem_tisch();
        let b = untersuchen(&m);
        assert!(b.tisch);
        assert!((b.neigung - 0.573).abs() < 0.1, "Neigung {}", b.neigung);
        assert!(b.boden_offen);
        assert!(b.boden_vorschlag >= 0.8 && b.boden_vorschlag < 1.5, "Vorschlag {}", b.boden_vorschlag);
        assert!(b.loecher.iter().any(|l| l.unten), "Rand des Tischs gehört zum Boden");
        let (neu, r) = aufraeumen(&m, &Auftrag { kruemel: true, loecher: true, boden: Some(b.boden_vorschlag) }).expect("aufräumen");
        assert!(r.boden && r.tisch);
        assert!((r.gedreht - 0.573).abs() < 0.1, "gedreht {}", r.gedreht);
        assert_eq!(neu.teile.len(), 1);
        let t = &neu.teile[0];
        let netz = verfeinern::verfeinern(t);
        assert_eq!(netz.offene_kanten(), 0, "dicht");
        assert!(netz.volumen() > 0.0);
        // Boden eben und waagerecht, grün (kein Tisch)
        let p = punkte64(t);
        let unten: Vec<usize> = (0..t.dreiecke.len()).filter(|&i| t.dreiecke[i].iter().all(|&k| p[k as usize][2] < 1e-3)).collect();
        let f: f64 = unten.iter().map(|&i| flaeche(&p, t.dreiecke[i])).sum();
        assert!(f > 80.0, "Bodenfläche {f}");
        assert!(unten.iter().all(|&i| t.scanfarben[i] == [40, 160, 60]));
        assert!(t.scanfarben.iter().all(|c| *c == [40, 160, 60]), "vom Tisch ist nichts übrig");
    }

    #[test]
    fn befund_findet_kruemel_loecher_und_boden() {
        let m = rohscan();
        let b = untersuchen(&m);
        assert_eq!(b.kruemel, 2);
        assert_eq!(b.loecher.len(), 2, "Seite und Boden");
        assert!(b.boden_offen);
        assert_eq!(b.loecher.iter().filter(|l| l.unten).count(), 1);
        // Boden schräg offen: von etwa 1 bis 5 mm über dem tiefsten Punkt
        assert!(b.boden_vorschlag > 2.0 && b.boden_vorschlag < 9.0, "Vorschlag {}", b.boden_vorschlag);
        assert_eq!(b.wirr, 0);
    }

    #[test]
    fn aufraeumen_macht_dicht_und_flach() {
        let m = rohscan();
        let befund = untersuchen(&m);
        let a = Auftrag { kruemel: true, loecher: true, boden: Some(befund.boden_vorschlag) };
        let (neu, b) = aufraeumen(&m, &a).expect("aufräumen");
        // Der Boden kommt zuerst: der tiefe Krümel und der offene Rand fallen schon dabei weg
        assert!((1..=2).contains(&b.kruemel), "Krümel {}", b.kruemel);
        assert_eq!(b.loecher, 1, "nur noch das Loch an der Seite");
        assert!(b.boden);
        assert!(!b.tisch);
        assert_eq!(neu.teile.len(), 1);
        let t = &neu.teile[0];
        assert_eq!(t.scanfarben.len(), t.dreiecke.len());
        assert_eq!(t.filament.len(), t.dreiecke.len());
        let netz = verfeinern::verfeinern(t);
        assert_eq!(netz.offene_kanten(), 0, "dicht");
        assert!(netz.volumen() > 0.0);
        // steht auf 0 und hat einen ebenen Boden
        let lo = t.positionen.iter().map(|p| p[2]).fold(f32::MAX, f32::min);
        assert!(lo.abs() < 1e-4);
        let unten: f64 = t
            .dreiecke
            .iter()
            .filter(|d| d.iter().all(|&i| t.positionen[i as usize][2] < 1e-3))
            .map(|d| flaeche(&punkte64(t), *d))
            .sum();
        assert!(unten > 50.0, "Bodenfläche {unten}");
        // Scanfarben bleiben auf der richtigen Seite
        let rechts = t.dreiecke.iter().zip(&t.scanfarben).filter(|(d, _)| t.positionen[d[0] as usize][0] > 55.0);
        assert!(rechts.clone().count() > 50);
        assert!(rechts.clone().filter(|(_, f)| **f == [200, 30, 30]).count() * 10 >= rechts.count() * 9);
        // Nichts mehr zu tun
        let b2 = untersuchen(&neu);
        assert_eq!(b2.kruemel, 0);
        assert!(b2.loecher.is_empty());
    }

    #[test]
    fn nur_loecher_schliessen() {
        let m = rohscan();
        let (neu, b) = aufraeumen(&m, &Auftrag { kruemel: false, loecher: true, boden: None }).expect("aufräumen");
        assert_eq!(b.loecher, 2);
        assert_eq!(b.kruemel, 0);
        let b2 = untersuchen(&neu);
        assert_eq!(b2.kruemel, 2, "Krümel bleiben");
        assert!(b2.loecher.is_empty());
        let t = &neu.teile[0];
        assert_eq!(t.scanfarben.len(), t.dreiecke.len());
    }

    #[test]
    fn boden_ohne_loecher_schliessen_geht_wenn_der_rand_darunter_liegt() {
        let m = rohscan();
        let (neu, b) = aufraeumen(&m, &Auftrag { kruemel: true, loecher: false, boden: Some(7.0) }).expect("Boden");
        assert!(b.boden);
        // Das Seitenloch (bei z = 20) bleibt offen, aber der Boden ist zu
        let b2 = untersuchen(&neu);
        assert_eq!(b2.loecher.len(), 1);
        assert!(!b2.boden_offen);
    }
}
