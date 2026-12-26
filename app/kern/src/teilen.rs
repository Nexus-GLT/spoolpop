//! Teilen nach Farbe: eine zusammenhängende Farbfläche wird als eigenes Teil abgetrennt.
//!
//! Ablauf:
//! 1. Bemalung in echte Dreiecke umrechnen ([`crate::verfeinern`]).
//! 2. Ab dem angeklickten Dreieck die Fläche gleicher Farbe suchen.
//! 3. Ihre Randschleifen bestimmen und jede mit einem Deckel schließen. Der Deckel
//!    ist eine „Seifenhaut“: die Schleife wird auf ihre Hauptebene gelegt, dort
//!    trianguliert (Delaunay mit Zusatzpunkten) und die Höhe glatt (harmonisch)
//!    zwischen den Randpunkten verteilt. Lässt sich die Schleife nicht flach legen
//!    (gezackter Rand an einer senkrechten Wand), wird sie stattdessen auf einen Kreis
//!    gelegt und die Lage der Punkte im Raum glatt verteilt.
//! 4. Ist ein Stück dann flacher als [`MIN_DICKE`] (aufgemalt statt erhaben), wird es
//!    stattdessen als Einlage mit fester Tiefe ins Modell gesenkt.
//!
//! Beide Seiten bekommen dieselben Deckelpunkte, die Stücke passen also genau aufeinander.

use std::collections::{HashMap, HashSet};

use spade::{AngleLimit, ConstrainedDelaunayTriangulation, Point2, RefinementParameters, Triangulation};

use crate::verfeinern::{self, blaetter, blatt_bei, Netz};
use crate::{Fehler, Modell, Teil};

/// Dünner als das (mittlere Dicke in mm) gilt ein Stück als nur aufgemalt
pub const MIN_DICKE: f64 = 0.3;
/// Tiefe einer Einlage, wenn die Oberfläche nichts anderes sagt (mm)
pub const EINLAGE_TIEFE: f64 = 1.0;
/// Stift zum Zusammenstecken: Durchmesser, Spiel im Loch (je Seite, Vorgabe), Lochtiefe je Stück (mm).
/// Probedruck H2C 05.12.: 0,15 mm war zu locker.
pub const STIFT_DURCHMESSER: f64 = 4.0;
pub const STIFT_SPIEL: f64 = 0.05;
pub(crate) const STIFT_TIEFE: f64 = 5.0;
/// Fase an den Stift-Enden (mm), damit er sich auch stramm einstecken lässt
pub(crate) const STIFT_FASE: f64 = 0.4;
/// So viel Material muss um das Loch und hinter seinem Boden bleiben (mm)
pub(crate) const STIFT_WAND: f64 = 1.2;
pub(crate) const STIFT_SEGMENTE: usize = 24;

fn standard_tiefe() -> f64 {
    EINLAGE_TIEFE
}

pub(crate) fn ja() -> bool {
    true
}

pub(crate) fn standard_spiel() -> f64 {
    STIFT_SPIEL
}

/// Was die Oberfläche zum Teilen schickt.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
pub struct Auftrag {
    /// Nummer des Teils
    pub teil: usize,
    /// Angeklicktes Dreieck
    pub dreieck: u32,
    /// Klickpunkt in Schwerpunktkoordinaten (Ecken in Baum-Reihenfolge)
    pub punkt: [f64; 3],
    /// Tiefe für flach aufgemalte Flächen (mm)
    #[serde(default = "standard_tiefe")]
    pub einlage_tiefe: f64,
    /// Löcher und Stifte zum Zusammenstecken, wo Platz ist
    #[serde(default = "ja")]
    pub stifte: bool,
    /// Spiel zwischen Stift und Loch je Seite (mm)
    #[serde(default = "standard_spiel")]
    pub spiel: f64,
}

/// Was die Oberfläche zum Abtrennen eines markierten Bereichs schickt (Werkzeug „Bereich“).
#[derive(Debug, Clone, serde::Deserialize)]
pub struct BereichAuftrag {
    /// Nummer des Teils
    pub teil: usize,
    /// Dreiecke des Bereichs (Nummern im Teil)
    pub dreiecke: Vec<u32>,
    /// Löcher und Stifte zum Zusammenstecken, wo Platz ist
    #[serde(default = "ja")]
    pub stifte: bool,
    /// Spiel zwischen Stift und Loch je Seite (mm)
    #[serde(default = "standard_spiel")]
    pub spiel: f64,
}

/// Ein neues Teil nach dem Teilen.
#[derive(Debug, Clone, serde::Serialize)]
pub struct Stueck {
    /// Nummer im neuen Modell
    pub teil: usize,
    /// true für das abgetrennte Stück, false für den Rest
    pub abgetrennt: bool,
    /// Grundfilament
    pub farbe: u8,
    /// mm³
    pub volumen: f64,
    /// Als Einlage abgesenkt
    pub einlage: bool,
    /// Ein Stift zum Zusammenstecken
    pub stift: bool,
}

#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct Bericht {
    /// Filament der abgetrennten Fläche
    pub farbe: u8,
    pub stuecke: Vec<Stueck>,
    /// Geschlossene Schnittränder
    pub deckel: usize,
    /// davon mit möglichen Falten (bitte ansehen)
    pub unsicher: usize,
    pub einlagen: usize,
    /// Stifte zum Zusammenstecken
    pub stifte: usize,
    pub hinweise: Vec<String>,
}

pub(crate) fn fehler(t: impl Into<String>) -> Fehler {
    Fehler::NichtUnterstuetzt(t.into())
}

// ------------------------------------------------------------------ Vektoren

pub(crate) type V = [f64; 3];

pub(crate) fn sub(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
pub(crate) fn add(a: V, b: V) -> V {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
pub(crate) fn mul(a: V, s: f64) -> V {
    [a[0] * s, a[1] * s, a[2] * s]
}
pub(crate) fn dot(a: V, b: V) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub(crate) fn kreuz(a: V, b: V) -> V {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
pub(crate) fn laenge(a: V) -> f64 {
    dot(a, a).sqrt()
}
pub(crate) fn einheit(a: V) -> V {
    let l = laenge(a);
    if l > 0.0 { mul(a, 1.0 / l) } else { [0.0, 0.0, 1.0] }
}

pub(crate) fn flaeche(p: &[V], t: [u32; 3]) -> f64 {
    laenge(kreuz(sub(p[t[1] as usize], p[t[0] as usize]), sub(p[t[2] as usize], p[t[0] as usize]))) / 2.0
}

pub(crate) fn normale(p: &[V], t: [u32; 3]) -> V {
    kreuz(sub(p[t[1] as usize], p[t[0] as usize]), sub(p[t[2] as usize], p[t[0] as usize]))
}

pub(crate) fn umgedreht(t: [u32; 3]) -> [u32; 3] {
    [t[0], t[2], t[1]]
}

// ------------------------------------------------------------------ Nachbarschaft

pub(crate) fn ungerichtet(a: u32, b: u32) -> (u32, u32) {
    if a < b { (a, b) } else { (b, a) }
}

/// Dreiecke je (ungerichteter) Kante
pub(crate) fn kantenkarte(dreiecke: &[[u32; 3]]) -> HashMap<(u32, u32), Vec<u32>> {
    let mut k: HashMap<(u32, u32), Vec<u32>> = HashMap::with_capacity(dreiecke.len() * 3 / 2);
    for (i, t) in dreiecke.iter().enumerate() {
        for j in 0..3 {
            k.entry(ungerichtet(t[j], t[(j + 1) % 3])).or_default().push(i as u32);
        }
    }
    k
}

/// Zusammenhängende Gruppen aller Dreiecke (über gemeinsame Kanten), genau wie
/// `gruppen(d, &kantenkarte(d), |_| true)`, aber sortiert statt mit Tabelle: bei Millionen
/// Dreiecken (Zwerg) viel schneller. Nummern in der Reihenfolge der Dreiecke.
pub(crate) fn alle_gruppen(dreiecke: &[[u32; 3]]) -> (Vec<u32>, u32) {
    let n = dreiecke.len();
    let mut k: Vec<(u64, u32)> = Vec::with_capacity(n * 3);
    for (i, t) in dreiecke.iter().enumerate() {
        for j in 0..3 {
            let (a, b) = ungerichtet(t[j], t[(j + 1) % 3]);
            k.push((((a as u64) << 32) | b as u64, i as u32));
        }
    }
    k.sort_unstable_by_key(|x| x.0);
    let mut eltern: Vec<u32> = (0..n as u32).collect();
    fn wurzel(e: &mut [u32], mut x: u32) -> u32 {
        while e[x as usize] != x {
            e[x as usize] = e[e[x as usize] as usize];
            x = e[x as usize];
        }
        x
    }
    let mut i = 0;
    while i < k.len() {
        let mut j = i + 1;
        while j < k.len() && k[j].0 == k[i].0 {
            let (a, b) = (wurzel(&mut eltern, k[i].1), wurzel(&mut eltern, k[j].1));
            if a != b {
                eltern[a.max(b) as usize] = a.min(b);
            }
            j += 1;
        }
        i = j;
    }
    let mut nummer = vec![u32::MAX; n];
    let mut gruppe = vec![0u32; n];
    let mut zahl = 0;
    for t in 0..n {
        let w = wurzel(&mut eltern, t as u32) as usize;
        if nummer[w] == u32::MAX {
            nummer[w] = zahl;
            zahl += 1;
        }
        gruppe[t] = nummer[w];
    }
    (gruppe, zahl)
}

/// Zusammenhängende Gruppen der Dreiecke, für die `mit` gilt (Nummer je Dreieck, u32::MAX = keins)
pub(crate) fn gruppen(dreiecke: &[[u32; 3]], kanten: &HashMap<(u32, u32), Vec<u32>>, mit: impl Fn(usize) -> bool) -> (Vec<u32>, u32) {
    let mut gruppe = vec![u32::MAX; dreiecke.len()];
    let mut zahl = 0;
    let mut stapel = Vec::new();
    for s in 0..dreiecke.len() {
        if gruppe[s] != u32::MAX || !mit(s) {
            continue;
        }
        gruppe[s] = zahl;
        stapel.push(s as u32);
        while let Some(t) = stapel.pop() {
            let d = dreiecke[t as usize];
            for j in 0..3 {
                for &u in &kanten[&ungerichtet(d[j], d[(j + 1) % 3])] {
                    if gruppe[u as usize] == u32::MAX && mit(u as usize) {
                        gruppe[u as usize] = zahl;
                        stapel.push(u);
                    }
                }
            }
        }
        zahl += 1;
    }
    (gruppe, zahl)
}

/// Zusammenhängende Flächen gleicher Farbe (Nummer je Dreieck)
fn farbgruppen(netz: &Netz, kanten: &HashMap<(u32, u32), Vec<u32>>) -> Vec<u32> {
    let mut gruppe = vec![u32::MAX; netz.dreiecke.len()];
    let mut zahl = 0;
    let mut stapel = Vec::new();
    for s in 0..netz.dreiecke.len() {
        if gruppe[s] != u32::MAX {
            continue;
        }
        gruppe[s] = zahl;
        stapel.push(s as u32);
        while let Some(t) = stapel.pop() {
            let d = netz.dreiecke[t as usize];
            let f = netz.farbe[t as usize];
            for j in 0..3 {
                for &u in &kanten[&ungerichtet(d[j], d[(j + 1) % 3])] {
                    if gruppe[u as usize] == u32::MAX && netz.farbe[u as usize] == f {
                        gruppe[u as usize] = zahl;
                        stapel.push(u);
                    }
                }
            }
        }
        zahl += 1;
    }
    gruppe
}

/// Randschleifen einer Fläche (Punktfolgen, die Fläche liegt links, von außen gesehen).
fn schleifen(dreiecke: &[[u32; 3]], drin: &[bool]) -> Result<Vec<Vec<u32>>, Fehler> {
    let mut gerichtet: HashMap<(u32, u32), u32> = HashMap::new();
    for (i, t) in dreiecke.iter().enumerate() {
        if drin[i] {
            for j in 0..3 {
                gerichtet.insert((t[j], t[(j + 1) % 3]), i as u32);
            }
        }
    }
    let ist_rand = |a: u32, b: u32| !gerichtet.contains_key(&(b, a));
    let mut rand: Vec<(u32, u32)> = gerichtet.keys().copied().filter(|&(a, b)| ist_rand(a, b)).collect();
    rand.sort_unstable();
    // Zuerst um den Rest herum: So liegt an jeder Schleife genau ein Reststück, auch wenn sich
    // Fläche und Rest an einem Punkt abwechseln (Schachbrett).
    if let Some(aus) = schleifen_am_rest(dreiecke, drin, &gerichtet, &rand) {
        return Ok(aus.into_iter().flat_map(an_engstellen_trennen).collect());
    }
    // Nächste Randkante ab v: um v herum durch die Fläche drehen
    let naechste = |a: u32, v: u32| -> Option<(u32, u32)> {
        let (mut a, mut t) = (a, *gerichtet.get(&(a, v))?);
        for _ in 0..10_000 {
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
    let mut besucht: HashSet<(u32, u32)> = HashSet::new();
    let mut aus = Vec::new();
    for &start in &rand {
        if besucht.contains(&start) {
            continue;
        }
        let mut schleife = Vec::new();
        let mut k = start;
        loop {
            if !besucht.insert(k) {
                return Err(fehler("Der Rand der Farbfläche ließ sich nicht verfolgen (das Netz ist an dieser Stelle verzweigt)."));
            }
            schleife.push(k.0);
            k = naechste(k.0, k.1).ok_or_else(|| fehler("Der Rand der Farbfläche ist unterbrochen."))?;
            if k == start {
                break;
            }
        }
        aus.push(schleife);
    }
    Ok(aus)
}

/// Randschleifen, verfolgt auf der Seite des Rests. `None`, wenn der Rest dort Löcher hat.
fn schleifen_am_rest(dreiecke: &[[u32; 3]], drin: &[bool], flaeche: &HashMap<(u32, u32), u32>, rand: &[(u32, u32)]) -> Option<Vec<Vec<u32>>> {
    let mut rest: HashMap<(u32, u32), u32> = HashMap::new();
    for (i, t) in dreiecke.iter().enumerate() {
        if !drin[i] {
            for j in 0..3 {
                if rest.insert((t[j], t[(j + 1) % 3]), i as u32).is_some() {
                    return None;
                }
            }
        }
    }
    let naechste = |a: u32, v: u32| -> Option<(u32, u32)> {
        let mut a = a;
        for _ in 0..10_000 {
            let d = dreiecke[*rest.get(&(v, a))? as usize];
            let j = (0..3).find(|&j| d[j] == v && d[(j + 1) % 3] == a)?;
            let x = d[(j + 2) % 3];
            if flaeche.contains_key(&(v, x)) {
                return Some((v, x));
            }
            a = x;
        }
        None
    };
    let mut besucht: HashSet<(u32, u32)> = HashSet::with_capacity(rand.len());
    let mut aus = Vec::new();
    for &start in rand {
        if besucht.contains(&start) {
            continue;
        }
        let mut schleife = Vec::new();
        let mut k = start;
        loop {
            if !besucht.insert(k) {
                return None;
            }
            schleife.push(k.0);
            k = naechste(k.0, k.1)?;
            if k == start {
                break;
            }
        }
        aus.push(schleife);
    }
    Some(aus)
}

/// Eine Schleife, die einen Punkt mehrmals trifft, in einfache Schleifen zerlegen: Jede bekommt
/// ihren eigenen Deckel, der sich dann flach legen lässt.
fn an_engstellen_trennen(schleife: Vec<u32>) -> Vec<Vec<u32>> {
    let mut aus = Vec::new();
    let mut weg: Vec<u32> = Vec::with_capacity(schleife.len());
    let mut stelle: HashMap<u32, usize> = HashMap::new();
    for v in schleife {
        if let Some(&i) = stelle.get(&v) {
            // von i bis hier ist eine eigene Schleife; v bleibt für den Rest stehen
            let innen: Vec<u32> = weg.drain(i + 1..).collect();
            for x in &innen {
                stelle.remove(x);
            }
            let mut s = vec![v];
            s.extend(innen);
            aus.push(s);
        } else {
            stelle.insert(v, weg.len());
            weg.push(v);
        }
    }
    aus.push(weg);
    aus.retain(|s| s.len() >= 3);
    aus
}

// ------------------------------------------------------------------ Deckel

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Deckel {
    /// über der Hauptebene
    Seifenhaut,
    /// über einen Kreis gelegt
    Kreis,
    /// über einen Kreis gelegt, hat aber Falten
    Unsicher,
}

/// Ebene einer Schleife: Mittelpunkt, Normale (Newell) und zwei Richtungen in der Ebene
fn ebene(p: &[V]) -> (V, V, V, V) {
    let n = p.len();
    let mut nn = [0.0; 3];
    let mut c = [0.0; 3];
    for i in 0..n {
        let (a, b) = (p[i], p[(i + 1) % n]);
        nn[0] += (a[1] - b[1]) * (a[2] + b[2]);
        nn[1] += (a[2] - b[2]) * (a[0] + b[0]);
        nn[2] += (a[0] - b[0]) * (a[1] + b[1]);
        c = add(c, a);
    }
    let c = mul(c, 1.0 / n as f64);
    let nn = einheit(nn);
    let hilfe = if nn[0].abs() < 0.6 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let u = einheit(kreuz(nn, hilfe));
    let v = kreuz(nn, u);
    (c, nn, u, v)
}

pub(crate) fn orient(a: [f64; 2], b: [f64; 2], c: [f64; 2]) -> f64 {
    robust::orient2d(robust::Coord { x: a[0], y: a[1] }, robust::Coord { x: b[0], y: b[1] }, robust::Coord { x: c[0], y: c[1] })
}

/// Schneiden sich die Strecken a–b und c–d (Berühren zählt mit)?
fn schneiden(a: [f64; 2], b: [f64; 2], c: [f64; 2], d: [f64; 2]) -> bool {
    let (o1, o2, o3, o4) = (orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b));
    if o1 * o2 > 0.0 || o3 * o4 > 0.0 {
        return false;
    }
    if o1 == 0.0 && o2 == 0.0 {
        // auf einer Geraden: überlappen die Bereiche?
        let k = if (a[0] - b[0]).abs() > (a[1] - b[1]).abs() { 0 } else { 1 };
        let (u1, o1) = (a[k].min(b[k]), a[k].max(b[k]));
        let (u2, o2) = (c[k].min(d[k]), c[k].max(d[k]));
        return u1 <= o2 && u2 <= o1;
    }
    true
}

/// Ist das Vieleck einfach (keine Kreuzungen, keine doppelten Punkte)?
fn einfach(q: &[[f64; 2]]) -> bool {
    let n = q.len();
    if n < 3 {
        return false;
    }
    let mut strecken: Vec<(f64, f64, usize)> = (0..n)
        .map(|i| {
            let (a, b) = (q[i], q[(i + 1) % n]);
            (a[0].min(b[0]), a[0].max(b[0]), i)
        })
        .collect();
    strecken.sort_by(|x, y| x.0.total_cmp(&y.0));
    for (s, &(_, max_x, i)) in strecken.iter().enumerate() {
        let (a, b) = (q[i], q[(i + 1) % n]);
        if a == b {
            return false;
        }
        for &(min_x2, _, j) in &strecken[s + 1..] {
            if min_x2 > max_x {
                break;
            }
            let benachbart = (i + 1) % n == j || (j + 1) % n == i;
            let (c, d) = (q[j], q[(j + 1) % n]);
            if benachbart {
                // Gemeinsamer Punkt: nur ein Zurücklaufen auf derselben Geraden ist schlecht
                let (gemeinsam, x, y) = if (i + 1) % n == j { (b, a, d) } else { (a, b, c) };
                if orient(x, gemeinsam, y) == 0.0 && dot2(sub2(x, gemeinsam), sub2(y, gemeinsam)) > 0.0 {
                    return false;
                }
                if n == 3 {
                    continue;
                }
                continue;
            }
            if schneiden(a, b, c, d) {
                return false;
            }
        }
    }
    true
}

pub(crate) fn sub2(a: [f64; 2], b: [f64; 2]) -> [f64; 2] {
    [a[0] - b[0], a[1] - b[1]]
}
pub(crate) fn dot2(a: [f64; 2], b: [f64; 2]) -> f64 {
    a[0] * b[0] + a[1] * b[1]
}

/// Löst die harmonische Gleichung für die freien Punkte (Gauß-Seidel mit Überrelaxation).
/// `nachbarn[i]` = (Nachbar, Gewicht); `fest[i]` = Wert steht fest.
fn glaetten(werte: &mut [f64], nachbarn: &[Vec<(usize, f64)>], fest: &[bool], massstab: f64) {
    let omega = 1.7;
    for _ in 0..4000 {
        let mut groesste = 0.0f64;
        for i in 0..werte.len() {
            if fest[i] || nachbarn[i].is_empty() {
                continue;
            }
            let (mut s, mut w) = (0.0, 0.0);
            for &(j, g) in &nachbarn[i] {
                s += g * werte[j];
                w += g;
            }
            let neu = werte[i] + omega * (s / w - werte[i]);
            groesste = groesste.max((neu - werte[i]).abs());
            werte[i] = neu;
        }
        if groesste < 1e-7 * massstab {
            break;
        }
    }
}

/// Trianguliert das einfache Vieleck `q` (Delaunay). Mit `kante` kommen Zusatzpunkte hinein,
/// bis die Dreiecke etwa diese Kantenlänge haben (und keine Winkel unter 20°).
/// Ergebnis: Punkte (die ersten `q.len()` sind die Randpunkte in ihrer Reihenfolge) und Dreiecke.
/// `None`, wenn das Vieleck doppelte Punkte hat oder sich nicht sauber schließen lässt.
fn triangulieren(q: &[[f64; 2]], kante: Option<f64>) -> Option<(Vec<[f64; 2]>, Vec<[usize; 3]>)> {
    triangulieren_mit(q, &[], kante)
}

/// Wie [`triangulieren`], mit weiteren geschlossenen Linien im Innern (z. B. ein Lochkreis).
/// Ihre Punkte folgen in der Ausgabe direkt auf die Randpunkte.
fn triangulieren_mit(q: &[[f64; 2]], linien: &[Vec<[f64; 2]>], kante: Option<f64>) -> Option<(Vec<[f64; 2]>, Vec<[usize; 3]>)> {
    triangulieren_alle(&[q.to_vec()], linien, kante)
}

/// Wie [`triangulieren_mit`] mit mehreren Randschleifen (Fläche mit Löchern oder mehrere
/// Flächen; was innen liegt, entscheidet gerade/ungerade). Die Randpunkte stehen in der
/// Ausgabe vorn, Schleife für Schleife.
pub(crate) fn triangulieren_alle(raender: &[Vec<[f64; 2]>], linien: &[Vec<[f64; 2]>], kante: Option<f64>) -> Option<(Vec<[f64; 2]>, Vec<[usize; 3]>)> {
    let mut cdt = ConstrainedDelaunayTriangulation::<Point2<f64>>::new();
    let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
    for x in raender.iter().flatten() {
        for k in 0..2 {
            lo[k] = lo[k].min(x[k]);
            hi[k] = hi[k].max(x[k]);
        }
    }
    // Vier Rahmenpunkte zuerst, damit die Randkanten nicht die Hülle bilden
    let rand = (hi[0] - lo[0]).max(hi[1] - lo[1]) * 0.5 + 1.0;
    for (x, y) in [(lo[0] - rand, lo[1] - rand), (hi[0] + rand, lo[1] - rand), (hi[0] + rand, hi[1] + rand), (lo[0] - rand, hi[1] + rand)] {
        cdt.insert(Point2::new(x, y)).ok()?;
    }
    let mut griffe = Vec::new();
    for q in raender {
        let start = griffe.len();
        for x in q {
            griffe.push(cdt.insert(Point2::new(x[0], x[1])).ok()?);
        }
        if cdt.num_vertices() != griffe.len() + 4 {
            return None; // doppelte Punkte
        }
        for i in 0..q.len() {
            let (a, b) = (griffe[start + i], griffe[start + (i + 1) % q.len()]);
            if !cdt.can_add_constraint(a, b) {
                return None;
            }
            cdt.add_constraint(a, b);
        }
    }
    let mut extra: Vec<[f64; 2]> = Vec::new();
    for linie in linien {
        let start = griffe.len();
        for x in linie {
            griffe.push(cdt.insert(Point2::new(x[0], x[1])).ok()?);
            extra.push(*x);
        }
        if cdt.num_vertices() != griffe.len() + 4 {
            return None;
        }
        for i in 0..linie.len() {
            let (a, b) = (griffe[start + i], griffe[start + (i + 1) % linie.len()]);
            if !cdt.can_add_constraint(a, b) {
                return None;
            }
            cdt.add_constraint(a, b);
        }
    }
    let mut param = RefinementParameters::<f64>::new().exclude_outer_faces(true).keep_constraint_edges();
    param = match kante {
        None => param.with_max_additional_vertices(0),
        Some(h) => param
            .with_max_allowed_area(h * h * 0.5)
            .with_angle_limit(AngleLimit::from_deg(20.0))
            .with_max_additional_vertices(20_000),
    };
    let ergebnis = cdt.refine(param);
    let aussen: HashSet<_> = ergebnis.excluded_faces.into_iter().collect();

    let mut nummer: HashMap<usize, usize> = HashMap::new(); // Griff → lokal
    let mut p2: Vec<[f64; 2]> = raender.concat();
    p2.extend(extra);
    for (i, g) in griffe.iter().enumerate() {
        nummer.insert(g.index(), i);
    }
    let mut dreiecke: Vec<[usize; 3]> = Vec::new();
    for f in cdt.fixed_inner_faces() {
        let face = cdt.face(f);
        if aussen.contains(&f) {
            // spade hält das Innere einer inneren Linie für ein Loch; das gehört aber dazu
            let e = face.positions();
            let m = [(e[0].x + e[1].x + e[2].x) / 3.0, (e[0].y + e[1].y + e[2].y) / 3.0];
            if !linien.iter().any(|l| im_vieleck(l, m)) {
                continue;
            }
        }
        let mut t = [0usize; 3];
        for (k, vh) in face.vertices().iter().enumerate() {
            let idx = vh.fix().index();
            if idx < 4 {
                return None; // Rahmenpunkt in der Fläche: Schleife falsch erkannt
            }
            t[k] = *nummer.entry(idx).or_insert_with(|| {
                let pos = vh.position();
                p2.push([pos.x, pos.y]);
                p2.len() - 1
            });
        }
        dreiecke.push(t);
    }
    if dreiecke.is_empty() {
        return None;
    }
    Some((p2, dreiecke))
}

/// Kotangens-Gewichte einer flachen Triangulierung (für die harmonische Glättung)
fn kotangens(p2: &[[f64; 2]], dreiecke: &[[usize; 3]]) -> Vec<Vec<(usize, f64)>> {
    let mut nachbarn: Vec<Vec<(usize, f64)>> = vec![Vec::new(); p2.len()];
    for t in dreiecke {
        for k in 0..3 {
            let (i, j, o) = (t[k], t[(k + 1) % 3], t[(k + 2) % 3]);
            let (a, b) = (sub2(p2[i], p2[o]), sub2(p2[j], p2[o]));
            let kr = (a[0] * b[1] - a[1] * b[0]).abs().max(1e-12);
            let w = (dot2(a, b) / kr * 0.5).max(1e-3);
            nachbarn[i].push((j, w));
            nachbarn[j].push((i, w));
        }
    }
    nachbarn
}

/// Dreiecke in globale Nummern, so gedreht, dass der Deckel gegen die Schleife läuft
/// (er schließt die Fläche links von ihr). `q` = Randpunkte in der Ebene.
fn ausrichten(q: &[[f64; 2]], p2: &[[f64; 2]], dreiecke: &[[usize; 3]], global: &[u32]) -> Vec<[u32; 3]> {
    let flaeche_schleife: f64 = (0..q.len()).map(|i| q[i][0] * q[(i + 1) % q.len()][1] - q[(i + 1) % q.len()][0] * q[i][1]).sum();
    dreiecke
        .iter()
        .map(|t| {
            let o = orient(p2[t[0]], p2[t[1]], p2[t[2]]);
            let g = [global[t[0]], global[t[1]], global[t[2]]];
            if (o > 0.0) == (flaeche_schleife > 0.0) { umgedreht(g) } else { g }
        })
        .collect()
}

fn umfang_von(p: &[V]) -> f64 {
    (0..p.len()).map(|i| laenge(sub(p[(i + 1) % p.len()], p[i]))).sum()
}

/// Platz für einen Stift in einem Deckel: Kreis im Deckel, darin die Füllung.
/// Ob der Stift wirklich hineinkommt, entscheidet sich erst, wenn die Stücke stehen.
#[derive(Debug, Clone)]
pub(crate) struct Loch {
    /// Punkte des Kreises im Deckel, der Reihe nach
    kreis: Vec<u32>,
    /// Dreiecke innerhalb des Kreises, gleiche Richtung wie der Deckel
    fuellung: Vec<[u32; 3]>,
    /// Mitte des Kreises auf dem Deckel
    mitte: V,
    /// Normale der Deckelebene (Richtung egal, die Seiten bestimmt der Deckel)
    achse: V,
}

/// Liegt `p` im Vieleck `q`? (gerade/ungerade Kreuzungen)
pub(crate) fn im_vieleck(q: &[[f64; 2]], p: [f64; 2]) -> bool {
    let mut innen = false;
    for i in 0..q.len() {
        let (a, b) = (q[i], q[(i + 1) % q.len()]);
        if (a[1] > p[1]) != (b[1] > p[1]) && p[0] < a[0] + (p[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0]) {
            innen = !innen;
        }
    }
    innen
}

/// Punkt im Vieleck mit dem größten Abstand zum Rand (grob über ein Raster) und dieser Abstand
fn tiefster_punkt(q: &[[f64; 2]]) -> ([f64; 2], f64) {
    let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
    for x in q {
        for k in 0..2 {
            lo[k] = lo[k].min(x[k]);
            hi[k] = hi[k].max(x[k]);
        }
    }
    let drin = |p: [f64; 2]| im_vieleck(q, p);
    let abstand = |p: [f64; 2]| {
        let mut d = f64::MAX;
        for i in 0..q.len() {
            let (a, b) = (q[i], q[(i + 1) % q.len()]);
            let ab = sub2(b, a);
            let t = (dot2(sub2(p, a), ab) / dot2(ab, ab).max(1e-18)).clamp(0.0, 1.0);
            let x = [a[0] + ab[0] * t - p[0], a[1] + ab[1] * t - p[1]];
            d = d.min(dot2(x, x));
        }
        d.sqrt()
    };
    let mut bester = ([0.0, 0.0], -1.0);
    let pruefen = |p: [f64; 2], bester: &mut ([f64; 2], f64)| {
        if drin(p) {
            let d = abstand(p);
            if d > bester.1 {
                *bester = (p, d);
            }
        }
    };
    const N: usize = 40;
    let schritt = [(hi[0] - lo[0]) / N as f64, (hi[1] - lo[1]) / N as f64];
    for i in 0..=N {
        for j in 0..=N {
            pruefen([lo[0] + i as f64 * schritt[0], lo[1] + j as f64 * schritt[1]], &mut bester);
        }
    }
    // zweimal feiner um den besten Punkt
    let mut s = schritt;
    for _ in 0..2 {
        let m = bester.0;
        for i in 0..=10 {
            for j in 0..=10 {
                pruefen([m[0] + (i as f64 - 5.0) * s[0] / 5.0, m[1] + (j as f64 - 5.0) * s[1] / 5.0], &mut bester);
            }
        }
        s = [s[0] / 5.0, s[1] / 5.0];
    }
    bester
}

/// Deckel als Seifenhaut über der Hauptebene. `None`, wenn die Schleife sich nicht flach legen lässt.
/// Mit `stift` (Radius des Lochs) wird, wenn Platz ist, ein Kreis für ein Stift-Loch eingeplant.
fn seifenhaut(punkte: &mut Vec<V>, schleife: &[u32], stift: Option<f64>, weite: Option<f64>) -> Option<(Vec<[u32; 3]>, Option<Loch>)> {
    let p: Vec<V> = schleife.iter().map(|&i| punkte[i as usize]).collect();
    let (c, n, u, v) = ebene(&p);
    let q: Vec<[f64; 2]> = p.iter().map(|x| [dot(sub(*x, c), u), dot(sub(*x, c), v)]).collect();
    if !einfach(&q) {
        return None;
    }
    let umfang = umfang_von(&p);
    let massstab = umfang.max(1e-3);
    let mut hoehe: Vec<f64> = p.iter().map(|x| dot(sub(*x, c), n)).collect();
    let flach = hoehe.iter().all(|h| h.abs() < 1e-4 * massstab + 1e-5);
    let kante = weite.or(if flach { None } else { Some((umfang / 40.0).max(0.3)) });

    // Stift-Loch: an der Stelle mit dem meisten Abstand zum Rand, wenn genug Wand bleibt
    let kreis2: Option<([f64; 2], f64, Vec<[f64; 2]>)> = stift.and_then(|r| {
        let (m, d) = tiefster_punkt(&q);
        (d >= r + STIFT_WAND).then(|| {
            let k = (0..STIFT_SEGMENTE).map(|i| {
                let w = std::f64::consts::TAU * i as f64 / STIFT_SEGMENTE as f64;
                [m[0] + r * w.cos(), m[1] + r * w.sin()]
            });
            (m, r, k.collect())
        })
    });
    let (p2, dreiecke, kreis2) = match kreis2 {
        Some((m, _, k)) => match triangulieren_mit(&q, std::slice::from_ref(&k), kante) {
            Some((p2, d)) => (p2, d, Some((m, k))),
            None => {
                let (p2, d) = triangulieren(&q, kante)?;
                (p2, d, None)
            }
        },
        None => {
            let (p2, d) = triangulieren(&q, kante)?;
            (p2, d, None)
        }
    };

    // Höhe glatt verteilen
    let mut fest = vec![true; q.len()];
    fest.resize(p2.len(), false);
    hoehe.resize(p2.len(), 0.0);
    if p2.len() > q.len() {
        glaetten(&mut hoehe, &kotangens(&p2, &dreiecke), &fest, massstab);
    }
    let mut global: Vec<u32> = schleife.to_vec();
    for i in q.len()..p2.len() {
        let x = p2[i];
        global.push(punkte.len() as u32);
        punkte.push(add(add(c, add(mul(u, x[0]), mul(v, x[1]))), mul(n, hoehe[i])));
    }
    let alle = ausrichten(&q, &p2, &dreiecke, &global);
    let Some((m, k)) = kreis2 else {
        return Some((alle, None));
    };
    // Dreiecke im Kreis(-vieleck) gehören zur Füllung
    let mut deckel = Vec::new();
    let mut fuellung = Vec::new();
    for (t, g) in dreiecke.iter().zip(alle) {
        let s = [(p2[t[0]][0] + p2[t[1]][0] + p2[t[2]][0]) / 3.0, (p2[t[0]][1] + p2[t[1]][1] + p2[t[2]][1]) / 3.0];
        if im_vieleck(&k, s) {
            fuellung.push(g);
        } else {
            deckel.push(g);
        }
    }
    let kreis: Vec<u32> = (q.len()..q.len() + STIFT_SEGMENTE).map(|i| global[i]).collect();
    let h = kreis.iter().map(|&i| dot(sub(punkte[i as usize], c), n)).sum::<f64>() / kreis.len() as f64;
    let mitte = add(add(c, add(mul(u, m[0]), mul(v, m[1]))), mul(n, h));
    Some((deckel, Some(Loch { kreis, fuellung, mitte, achse: n })))
}

/// Deckel für Schleifen, die sich nicht flach legen lassen (z. B. ein gezackter Rand an
/// einer senkrechten Wand): Die Schleife wird nach ihrer Länge auf einen Kreis gelegt,
/// der Kreis trianguliert und die Lage jedes Punkts glatt (harmonisch) zwischen den
/// Randpunkten verteilt. Gibt zusätzlich zurück, ob der Deckel ordentlich aussieht
/// (keine Falten, von der Hauptebene aus gesehen).
///
/// Mit `stift` (Radius des Lochs) kommt, wenn Platz ist, ein flacher Kreis auf die
/// Hauptebene an die Stelle mit dem meisten Abstand zum Rand; er ist beim Verteilen fest.
fn kreishaut(punkte: &mut Vec<V>, schleife: &[u32], stift: Option<f64>) -> (Vec<[u32; 3]>, bool, Option<Loch>) {
    let p: Vec<V> = schleife.iter().map(|&i| punkte[i as usize]).collect();
    let (c, n, u, v) = ebene(&p);
    let umfang = umfang_von(&p).max(1e-6);
    let anzahl = p.len();
    let mut q: Vec<[f64; 2]> = Vec::with_capacity(anzahl);
    let mut s = 0.0;
    let mut winkel_vorher = f64::MIN;
    for i in 0..anzahl {
        let mut w = std::f64::consts::TAU * s / umfang;
        // streng wachsend, auch bei winzigen Kanten
        w = w.max(winkel_vorher + 1e-9);
        winkel_vorher = w;
        q.push([w.cos(), w.sin()]);
        s += laenge(sub(p[(i + 1) % anzahl], p[i]));
    }

    // Stift-Kreis: im Raum ein Kreis auf der Hauptebene, im Parameterkreis ein kleiner Kreis
    // um die Mitte, so gedreht, dass er zur Lage der Schleife passt
    let mut kreis: Option<(Vec<[f64; 2]>, Vec<V>, V)> = None;
    if let Some(r) = stift {
        let eben: Vec<[f64; 2]> = p.iter().map(|x| [dot(sub(*x, c), u), dot(sub(*x, c), v)]).collect();
        let (m, d) = tiefster_punkt(&eben);
        if d >= r + STIFT_WAND {
            let drehsinn = if (0..anzahl).map(|i| eben[i][0] * eben[(i + 1) % anzahl][1] - eben[(i + 1) % anzahl][0] * eben[i][1]).sum::<f64>() >= 0.0 { 1.0 } else { -1.0 };
            let (mut sx, mut sy) = (0.0, 0.0);
            for i in 0..anzahl {
                let phi = q[i][1].atan2(q[i][0]);
                let beta = (eben[i][1] - m[1]).atan2(eben[i][0] - m[0]);
                let w = laenge(sub(p[(i + 1) % anzahl], p[i]));
                sx += w * (phi - drehsinn * beta).cos();
                sy += w * (phi - drehsinn * beta).sin();
            }
            let versatz = sy.atan2(sx);
            let rho = (r * std::f64::consts::TAU / umfang).clamp(0.02, 0.5);
            let h = p.iter().map(|x| dot(sub(*x, c), n)).sum::<f64>() / anzahl as f64;
            let mut k2 = Vec::with_capacity(STIFT_SEGMENTE);
            let mut k3 = Vec::with_capacity(STIFT_SEGMENTE);
            for k in 0..STIFT_SEGMENTE {
                let beta = std::f64::consts::TAU * k as f64 / STIFT_SEGMENTE as f64;
                let w = drehsinn * beta + versatz;
                k2.push([rho * w.cos(), rho * w.sin()]);
                k3.push(add(add(c, add(mul(u, m[0] + r * beta.cos()), mul(v, m[1] + r * beta.sin()))), mul(n, h)));
            }
            let mitte = add(add(c, add(mul(u, m[0]), mul(v, m[1]))), mul(n, h));
            kreis = Some((k2, k3, mitte));
        }
    }

    let h = (umfang / 40.0).max(0.3) * std::f64::consts::TAU / umfang;
    let linien: Vec<Vec<[f64; 2]>> = kreis.iter().map(|k| k.0.clone()).collect();
    let Some((p2, dreiecke)) = triangulieren_mit(&q, &linien, Some(h)).or_else(|| triangulieren_mit(&q, &linien, None)) else {
        if kreis.is_some() {
            return kreishaut(punkte, schleife, None);
        }
        // Sollte bei einem Kreis nicht vorkommen: Fächer um den Mittelpunkt
        let mitte = punkte.len() as u32;
        punkte.push(c);
        let t = (0..anzahl).map(|i| [schleife[(i + 1) % anzahl], schleife[i], mitte]).collect();
        return (t, false, None);
    };
    let fest_zahl = anzahl + linien.iter().map(|l| l.len()).sum::<usize>();
    let mut fest = vec![true; fest_zahl];
    fest.resize(p2.len(), false);
    let nachbarn = kotangens(&p2, &dreiecke);
    let mut lage = [vec![0.0; p2.len()], vec![0.0; p2.len()], vec![0.0; p2.len()]];
    for k in 0..3 {
        for i in 0..p2.len() {
            lage[k][i] = if i < anzahl {
                p[i][k]
            } else if i < fest_zahl {
                kreis.as_ref().map(|x| x.1[i - anzahl][k]).unwrap_or(c[k])
            } else {
                c[k]
            };
        }
        if p2.len() > fest_zahl {
            glaetten(&mut lage[k], &nachbarn, &fest, umfang);
        }
    }
    let alt = punkte.len();
    let mut global: Vec<u32> = schleife.to_vec();
    for i in anzahl..p2.len() {
        global.push(punkte.len() as u32);
        punkte.push([lage[0][i], lage[1][i], lage[2][i]]);
    }
    let aus = ausrichten(&q, &p2, &dreiecke, &global);

    // Falten suchen: innere Dreiecke (ohne Randpunkt) sollen alle von der Hauptebene weg zeigen
    let (mut gesamt, mut falsch) = (0.0, 0.0);
    for (t, g) in dreiecke.iter().zip(&aus) {
        if t.iter().any(|&i| i < anzahl) {
            continue;
        }
        let nn = kreuz(sub(punkte[g[1] as usize], punkte[g[0] as usize]), sub(punkte[g[2] as usize], punkte[g[0] as usize]));
        let f = laenge(nn);
        gesamt += f;
        if dot(nn, n) > 0.0 {
            falsch += f;
        }
    }
    let ok = falsch <= 0.001 * gesamt;
    let Some((k2, _, mitte)) = kreis else {
        return (aus, ok, None);
    };
    if !ok {
        // Mit Kreis gefaltet: ohne Kreis versuchen
        punkte.truncate(alt);
        return kreishaut(punkte, schleife, None);
    }
    let mut deckel = Vec::new();
    let mut fuellung = Vec::new();
    for (t, g) in dreiecke.iter().zip(aus) {
        let sp = [(p2[t[0]][0] + p2[t[1]][0] + p2[t[2]][0]) / 3.0, (p2[t[0]][1] + p2[t[1]][1] + p2[t[2]][1]) / 3.0];
        if im_vieleck(&k2, sp) {
            fuellung.push(g);
        } else {
            deckel.push(g);
        }
    }
    let kreis_punkte: Vec<u32> = global[anzahl..anzahl + STIFT_SEGMENTE].to_vec();
    (deckel, true, Some(Loch { kreis: kreis_punkte, fuellung, mitte, achse: n }))
}

pub(crate) fn deckel(punkte: &mut Vec<V>, schleife: &[u32], stift: Option<f64>) -> (Vec<[u32; 3]>, Deckel, Option<Loch>) {
    if let Some((t, loch)) = seifenhaut(punkte, schleife, stift, None) {
        return (t, Deckel::Seifenhaut, loch);
    }
    let (t, ok, loch) = kreishaut(punkte, schleife, stift);
    (t, if ok { Deckel::Kreis } else { Deckel::Unsicher }, loch)
}

/// Deckel als Seifenhaut mit der Kantenlänge `weite` (Ausgangsnetz für einen Flicken).
/// `None`, wenn sich die Schleife nicht flach legen lässt.
pub(crate) fn flickennetz(punkte: &mut Vec<V>, schleife: &[u32], weite: f64) -> Option<Vec<[u32; 3]>> {
    seifenhaut(punkte, schleife, None, Some(weite)).map(|(t, _)| t)
}

// ------------------------------------------------------------------ Stifte

/// Erster Treffer eines Strahls (Start `o`, Richtung `r`) mit den Dreiecken, `None` = keiner
pub(crate) fn strahl(punkte: &[V], dreiecke: &[[u32; 3]], o: V, r: V) -> Option<f64> {
    let mut best: Option<f64> = None;
    for t in dreiecke {
        let (a, b, c) = (punkte[t[0] as usize], punkte[t[1] as usize], punkte[t[2] as usize]);
        let (e1, e2) = (sub(b, a), sub(c, a));
        let p = kreuz(r, e2);
        let det = dot(e1, p);
        if det.abs() < 1e-12 {
            continue;
        }
        let inv = 1.0 / det;
        let s = sub(o, a);
        let u = dot(s, p) * inv;
        if !(-1e-9..=1.0 + 1e-9).contains(&u) {
            continue;
        }
        let q = kreuz(s, e1);
        let v = dot(r, q) * inv;
        if v < -1e-9 || u + v > 1.0 + 1e-9 {
            continue;
        }
        let d = dot(e2, q) * inv;
        if d > 1e-6 && best.is_none_or(|b| d < b) {
            best = Some(d);
        }
    }
    best
}

/// Wie tief geht das Material hinter dem Deckel in Richtung `richtung`? (kleinster Wert
/// über Mitte und einen Ring etwas außerhalb des Lochs)
pub(crate) fn materialtiefe(punkte: &[V], stueck: &[[u32; 3]], mitte: V, achse: V, richtung: V, radius: f64) -> f64 {
    let hilfe = if achse[0].abs() < 0.6 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let u = einheit(kreuz(achse, hilfe));
    let v = kreuz(achse, u);
    let mut tiefe = f64::MAX;
    let start = mul(richtung, 0.01); // knapp hinter dem Deckel anfangen
    for k in 0..=8 {
        let o = if k == 8 {
            mitte
        } else {
            let w = std::f64::consts::TAU * k as f64 / 8.0;
            add(mitte, add(mul(u, (radius + 0.6) * w.cos()), mul(v, (radius + 0.6) * w.sin())))
        };
        let d = strahl(punkte, stueck, add(o, start), richtung).unwrap_or(0.0);
        tiefe = tiefe.min(d);
    }
    tiefe
}

/// Wand und Boden eines Lochs, passend zur Richtung, in der `deckel` die Kreiskanten benutzt
pub(crate) fn lochwand(punkte: &mut Vec<V>, deckel: &[[u32; 3]], kreis: &[u32], richtung: V, tiefe: f64) -> Vec<[u32; 3]> {
    let kanten: HashSet<(u32, u32)> = deckel.iter().flat_map(|t| [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])]).collect();
    let m = kreis.len();
    let vorwaerts = kanten.contains(&(kreis[0], kreis[1]));
    let boden: Vec<u32> = kreis
        .iter()
        .map(|&i| {
            punkte.push(add(punkte[i as usize], mul(richtung, tiefe)));
            (punkte.len() - 1) as u32
        })
        .collect();
    let mitte = boden.iter().fold([0.0; 3], |s, &i| add(s, punkte[i as usize]));
    punkte.push(mul(mitte, 1.0 / m as f64));
    let bm = (punkte.len() - 1) as u32;
    let mut aus = Vec::with_capacity(3 * m);
    for k in 0..m {
        let j = (k + 1) % m;
        // Der Deckel läuft k→j (vorwärts): die Wand muss j→k laufen
        let (a, b, a2, b2) = if vorwaerts { (kreis[j], kreis[k], boden[j], boden[k]) } else { (kreis[k], kreis[j], boden[k], boden[j]) };
        aus.push([a, b, b2]);
        aus.push([a, b2, a2]);
        // Boden: Kante b2→a2 der Wand, Boden läuft a2→b2
        aus.push([a2, b2, bm]);
    }
    aus
}

/// Zylinder (Stift) um die Achse durch `mitte`, Länge `laenge` (mittig), Radius `r`,
/// an beiden Enden mit einer Fase `fase` (45°)
pub(crate) fn zylinder(mitte: V, achse: V, r: f64, laenge: f64, fase: f64) -> (Vec<V>, Vec<[u32; 3]>) {
    let hilfe = if achse[0].abs() < 0.6 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let u = einheit(kreuz(achse, hilfe));
    let v = kreuz(achse, u);
    let m = STIFT_SEGMENTE;
    let h = laenge / 2.0;
    let fase = fase.clamp(0.0, (r * 0.5).min(h * 0.5));
    // Ringe von unten nach oben: (Höhe, Radius)
    let ringe = [(-h, r - fase), (-h + fase, r), (h - fase, r), (h, r - fase)];
    let mut p = Vec::with_capacity(ringe.len() * m + 2);
    for (z, rr) in ringe {
        for k in 0..m {
            let w = std::f64::consts::TAU * k as f64 / m as f64;
            p.push(add(add(mitte, mul(achse, z)), add(mul(u, rr * w.cos()), mul(v, rr * w.sin()))));
        }
    }
    p.push(add(mitte, mul(achse, -h)));
    p.push(add(mitte, mul(achse, h)));
    let (unten, oben) = ((ringe.len() * m) as u32, (ringe.len() * m + 1) as u32);
    let mut d = Vec::new();
    for k in 0..m {
        let j = (k + 1) % m;
        // u × v = achse: Umlauf k→j ist von oben gesehen gegen den Uhrzeigersinn
        for i in 0..ringe.len() - 1 {
            let (a, b, a2, b2) = ((i * m + k) as u32, (i * m + j) as u32, ((i + 1) * m + k) as u32, ((i + 1) * m + j) as u32);
            d.push([a, b, b2]);
            d.push([a, b2, a2]);
        }
        let letzter = (ringe.len() - 1) * m;
        d.push([j as u32, k as u32, unten]);
        d.push([(letzter + k) as u32, (letzter + j) as u32, oben]);
    }
    (p, d)
}

// ------------------------------------------------------------------ Einlage

struct Einlage {
    /// Das Stück: Fläche, Wände, Boden
    stueck: Vec<[u32; 3]>,
    /// Was die Gegenseite dafür bekommt: Wände und Boden (die Tasche)
    gegen: Vec<[u32; 3]>,
}

/// Senkt eine Fläche um `tiefe` ins Modell. `schleifen` mit der Fläche links.
///
/// `None`, wenn ein Rand nicht nur an dieser Fläche liegt (das Modell hat dort ein Loch).
fn einlage(punkte: &mut Vec<V>, dreiecke: &[[u32; 3]], flaeche: &[u32], schleifen: &[Vec<u32>], tiefe: f64) -> Option<Einlage> {
    // Punktnormalen nur aus der Fläche (flächengewichtet), mit Gehrung an Knicken
    let mut summe: HashMap<u32, V> = HashMap::new();
    for &t in flaeche {
        let d = dreiecke[t as usize];
        let nn = normale(punkte, d);
        for &i in &d {
            let s = summe.entry(i).or_insert([0.0; 3]);
            *s = add(*s, nn);
        }
    }
    let richtung: HashMap<u32, V> = summe.iter().map(|(&i, &s)| (i, einheit(s))).collect();
    let mut kleinster: HashMap<u32, f64> = HashMap::new();
    for &t in flaeche {
        let d = dreiecke[t as usize];
        let nf = einheit(normale(punkte, d));
        for &i in &d {
            let c = dot(richtung[&i], nf);
            let k = kleinster.entry(i).or_insert(1.0);
            *k = k.min(c);
        }
    }
    let mut unten: HashMap<u32, u32> = HashMap::new();
    let mut ids: Vec<u32> = richtung.keys().copied().collect();
    ids.sort_unstable();
    for i in ids {
        let s = tiefe / kleinster[&i].max(0.5);
        let p = sub(punkte[i as usize], mul(richtung[&i], s));
        unten.insert(i, punkte.len() as u32);
        punkte.push(p);
    }
    let mut stueck = Vec::new();
    let mut gegen = Vec::new();
    for &t in flaeche {
        let d = dreiecke[t as usize];
        let b = [unten[&d[0]], unten[&d[1]], unten[&d[2]]];
        stueck.push(d);
        stueck.push(umgedreht(b));
        gegen.push(b);
    }
    for s in schleifen {
        for i in 0..s.len() {
            let (a, b) = (s[i], s[(i + 1) % s.len()]);
            let (a2, b2) = (*unten.get(&a)?, *unten.get(&b)?);
            stueck.push([b, a, a2]);
            stueck.push([b, a2, b2]);
            gegen.push([b, a2, a]);
            gegen.push([b, b2, a2]);
        }
    }
    Some(Einlage { stueck, gegen })
}

// ------------------------------------------------------------------ Teilen

/// Entfernt Paare gleicher Dreiecke mit entgegengesetzter Richtung (heben sich auf).
fn gegenpaare_entfernen(ds: &mut Vec<[u32; 3]>, fs: &mut Vec<u8>) {
    let schluessel = |t: [u32; 3]| -> ([u32; 3], bool) {
        // kleinste Ecke nach vorn; die Richtung steckt in der Reihenfolge der anderen beiden
        let r = if t[0] <= t[1] && t[0] <= t[2] { t } else if t[1] <= t[2] { [t[1], t[2], t[0]] } else { [t[2], t[0], t[1]] };
        if r[1] < r[2] { (r, true) } else { ([r[0], r[2], r[1]], false) }
    };
    let mut offen: HashMap<([u32; 3], bool), Vec<usize>> = HashMap::new();
    let mut weg = vec![false; ds.len()];
    for (i, &t) in ds.iter().enumerate() {
        let (k, richtung) = schluessel(t);
        if let Some(liste) = offen.get_mut(&(k, !richtung)) {
            if let Some(j) = liste.pop() {
                weg[i] = true;
                weg[j] = true;
                continue;
            }
        }
        offen.entry((k, richtung)).or_default().push(i);
    }
    if weg.iter().any(|&w| w) {
        let mut i = 0;
        ds.retain(|_| {
            i += 1;
            !weg[i - 1]
        });
        let mut i = 0;
        fs.retain(|_| {
            i += 1;
            !weg[i - 1]
        });
    }
}

/// Ist eine Fläche nur aufgemalt (wird Einlage) statt ein eigener Körper?
/// - flacher als [`MIN_DICKE`] im Mittel, oder
/// - ein Streifen mit nur einem Rand, dessen Schnittfläche größer wäre als die Fläche selbst
///   (z. B. ein Strich, der um eine Kante herumläuft; abgetrennt gäbe das einen schiefen Keil).
fn nur_aufgemalt(volumen: f64, flaeche: f64, deckel_flaeche: f64, raender: usize) -> bool {
    volumen < MIN_DICKE * flaeche || (raender == 1 && deckel_flaeche > flaeche)
}

fn flaeche_von(p: &[V], dreiecke: &[[u32; 3]], auswahl: impl Iterator<Item = u32>) -> f64 {
    auswahl.map(|t| flaeche(p, dreiecke[t as usize])).sum()
}

/// Ein neues Teil aus Dreiecken des Arbeitsnetzes.
pub(crate) fn teil_bauen(vorlage: &Teil, name: String, punkte: &[V], dreiecke: &[[u32; 3]], farben: &[u8]) -> Teil {
    // Neue Eckennummern (Liste statt Tabelle: bei Millionen Ecken viel schneller)
    let mut neu: Vec<u32> = vec![u32::MAX; punkte.len()];
    let mut positionen = Vec::new();
    let mut ds = Vec::with_capacity(dreiecke.len());
    for t in dreiecke {
        ds.push(t.map(|i| {
            if neu[i as usize] == u32::MAX {
                let p = punkte[i as usize];
                positionen.push([p[0] as f32, p[1] as f32, p[2] as f32]);
                neu[i as usize] = (positionen.len() - 1) as u32;
            }
            neu[i as usize]
        }));
    }
    // Grundfilament: die Farbe mit der größten Fläche
    let mut je_farbe: HashMap<u8, f64> = HashMap::new();
    for (t, &f) in dreiecke.iter().zip(farben) {
        *je_farbe.entry(f).or_default() += flaeche(punkte, *t);
    }
    let grund = je_farbe.iter().max_by(|a, b| a.1.total_cmp(b.1).then(b.0.cmp(a.0))).map(|x| *x.0).unwrap_or(vorlage.grund);
    let mut t = Teil {
        name,
        objekt: vorlage.objekt.clone(),
        objekt_nr: vorlage.objekt_nr,
        platte: vorlage.platte,
        positionen,
        bemalung: vec![None; ds.len()],
        dreiecke: ds,
        filament: farben.to_vec(),
        grund,
        bemalung_gespiegelt: false,
        scanfarben: Vec::new(),
    };
    // Scanfarben gehen mit, damit man sie auch nach dem Schneiden noch verteilen kann
    crate::farben::scanfarben_uebertragen(vorlage, &mut t);
    t
}

fn loch_im_weg() -> Fehler {
    fehler("Das Modell hat an dieser Farbfläche ein Loch. Schließ es zuerst mit „Reparieren“ → „Ausbessern“, dann klappt das Teilen.")
}

/// Trennt die Farbfläche am Klickpunkt als eigenes Teil ab. Liefert das neue Modell.
pub fn nach_farbe_teilen(m: &Modell, a: &Auftrag) -> Result<(Modell, Bericht), Fehler> {
    let teil = m.teile.get(a.teil).ok_or_else(|| fehler(format!("Teil {} gibt es nicht.", a.teil)))?;
    if a.dreieck as usize >= teil.dreiecke.len() {
        return Err(fehler("Das angeklickte Dreieck gibt es nicht."));
    }
    let netz: Netz = verfeinern::verfeinern(teil);
    let war_dicht = netz.offene_kanten() == 0;

    // Startdreieck: das Blatt am Klickpunkt
    let baum = teil
        .bemalung
        .get(a.dreieck as usize)
        .and_then(|b| b.as_deref())
        .filter(|t| t.len() > 1)
        .and_then(blaetter)
        .filter(|b| b.len() > 1);
    let blatt = baum.map(|b| blatt_bei(&b, a.punkt)).unwrap_or(0) as u32;
    let start = netz
        .herkunft
        .iter()
        .position(|&h| h == (a.dreieck, blatt))
        .ok_or_else(|| fehler("An der Stelle liegt keine Fläche."))?;
    let farbe = netz.farbe[start];

    // Fläche gleicher Farbe
    let kanten = kantenkarte(&netz.dreiecke);
    let flaeche_nr = farbgruppen(&netz, &kanten);
    let drin: Vec<bool> = flaeche_nr.iter().map(|&g| g == flaeche_nr[start]).collect();
    if drin.iter().all(|&x| x) {
        return Err(fehler("Hier hat alles dieselbe Farbe. Färbe zuerst das Stück, das ab soll, in einer anderen Farbe, dann klick es an. Ohne Farbe geht es mit „Schneiden“."));
    }
    abtrennen(m, a, teil, &netz, &kanten, &drin, farbe, war_dicht, false)
}

/// Trennt einen markierten Bereich (Dreiecke des Teils) als eigenes Stück ab. Die Farben
/// darin bleiben, die Schnittflächen werden geschlossen.
pub fn bereich_abtrennen(m: &Modell, b: &BereichAuftrag) -> Result<(Modell, Bericht), Fehler> {
    let teil = m.teile.get(b.teil).ok_or_else(|| fehler(format!("Teil {} gibt es nicht.", b.teil)))?;
    let menge: HashSet<u32> = b.dreiecke.iter().copied().filter(|&d| (d as usize) < teil.dreiecke.len()).collect();
    if menge.is_empty() {
        return Err(fehler("Es ist kein Bereich markiert."));
    }
    let netz: Netz = verfeinern::verfeinern(teil);
    let war_dicht = netz.offene_kanten() == 0;
    let drin: Vec<bool> = netz.herkunft.iter().map(|h| menge.contains(&h.0)).collect();
    if drin.iter().all(|&x| x) {
        return Err(fehler("Der Bereich ist das ganze Teil, da gibt es nichts abzutrennen."));
    }
    let auswahl: Vec<[u32; 3]> = (0..netz.dreiecke.len()).filter(|&t| drin[t]).map(|t| netz.dreiecke[t]).collect();
    let farben: Vec<u8> = (0..netz.dreiecke.len()).filter(|&t| drin[t]).map(|t| netz.farbe[t]).collect();
    let farbe = haupt_farbe(&netz.punkte, &auswahl, &farben);
    let kanten = kantenkarte(&netz.dreiecke);
    let a = Auftrag { teil: b.teil, dreieck: 0, punkt: [0.0; 3], einlage_tiefe: EINLAGE_TIEFE, stifte: b.stifte, spiel: b.spiel };
    abtrennen(m, &a, teil, &netz, &kanten, &drin, farbe, war_dicht, true)
}

/// Gemeinsamer Teil von Teilen (nach Farbe) und Bereich abtrennen. Mit `bereich` behält das
/// abgetrennte Stück seine Farben, und nichts wird als Einlage abgesenkt.
#[allow(clippy::too_many_arguments)]
fn abtrennen(
    m: &Modell,
    a: &Auftrag,
    teil: &Teil,
    netz: &Netz,
    kanten: &HashMap<(u32, u32), Vec<u32>>,
    drin: &[bool],
    farbe: u8,
    war_dicht: bool,
    bereich: bool,
) -> Result<(Modell, Bericht), Fehler> {
    let schleifen = schleifen(&netz.dreiecke, drin)?;
    if schleifen.is_empty() {
        return Err(fehler(if bereich {
            "Der Bereich hat keinen Rand, da gibt es nichts abzutrennen."
        } else {
            "Die Farbfläche hat keinen Rand, da gibt es nichts abzutrennen."
        }));
    }

    let mut punkte = netz.punkte.clone();
    let mut bericht = Bericht { farbe, ..Default::default() };
    let region: Vec<u32> = (0..netz.dreiecke.len() as u32).filter(|&t| drin[t as usize]).collect();

    // Rest in zusammenhängende Gruppen (ohne die Fläche)
    let (rest_nr, rest_zahl) = gruppen(&netz.dreiecke, kanten, |t| !drin[t]);
    // Welche Restgruppe liegt an welcher Schleife?
    let gruppe_an = |s: &[u32]| -> Option<u32> {
        let k = ungerichtet(s[0], s[1 % s.len()]);
        kanten.get(&k)?.iter().find(|&&t| !drin[t as usize]).map(|&t| rest_nr[t as usize])
    };
    let schleife_gruppe: Vec<Option<u32>> = schleifen.iter().map(|s| gruppe_an(s)).collect();
    let debug = std::env::var_os("FW_TEILEN_DEBUG").is_some();
    if debug {
        eprintln!("DEBUG {} Schleifen, {} Restgruppen", schleifen.len(), rest_zahl);
        for (i, s) in schleifen.iter().enumerate() {
            eprintln!("  Schleife {i}: {} Punkte, Gruppe {:?}", s.len(), schleife_gruppe[i]);
        }
    }

    // Deckel für alle Schleifen
    // (Mit Stiften bekommt jeder Deckel, wo Platz ist, einen Kreis; die Füllung darin
    // gehört vorerst zum Deckel und wird erst zum Loch, wenn beide Seiten tief genug sind.)
    let loch_radius = STIFT_DURCHMESSER / 2.0 + a.spiel.clamp(0.0, 0.5);
    let mut deckel_dreiecke: Vec<Vec<[u32; 3]>> = Vec::new();
    let mut loecher: Vec<Option<Loch>> = Vec::new();
    for s in &schleifen {
        let (mut t, art, loch) = deckel(&mut punkte, s, a.stifte.then_some(loch_radius));
        bericht.deckel += 1;
        if art == Deckel::Unsicher {
            bericht.unsicher += 1;
        }
        if debug {
            eprintln!("  Deckel {}: {art:?}, {} Dreiecke, Stift-Kreis {}", deckel_dreiecke.len(), t.len(), loch.is_some());
        }
        if let Some(l) = &loch {
            t.extend(&l.fuellung);
        }
        deckel_dreiecke.push(t);
        loecher.push(loch);
    }

    let tiefe = a.einlage_tiefe.clamp(0.2, 20.0);
    let flaeche_r = flaeche_von(&punkte, &netz.dreiecke, region.iter().copied());
    let mut stueck_a: Vec<[u32; 3]> = region.iter().map(|&t| netz.dreiecke[t as usize]).collect();
    for d in &deckel_dreiecke {
        stueck_a.extend(d);
    }
    let vol_a = verfeinern::volumen(&punkte, &stueck_a);
    let deckel_flaeche = |welche: &[usize], punkte: &[V]| -> f64 { welche.iter().map(|&i| deckel_dreiecke[i].iter().map(|&t| flaeche(punkte, t)).sum::<f64>()).sum() };
    let alle: Vec<usize> = (0..schleifen.len()).collect();
    let mut farben_a: Vec<u8>;

    // Rest-Stücke: (Dreiecke, Farben, Einlage?)
    let mut reste: Vec<(Vec<[u32; 3]>, Vec<u8>, bool)> = Vec::new();
    let mut a_einlage = false;
    // Beim Bereich: Farben der Dreiecke aus flachen Resten
    let mut mitgenommen: HashMap<[u32; 3], u8> = HashMap::new();

    if bereich && nur_aufgemalt(vol_a, flaeche_r, deckel_flaeche(&alle, &punkte), schleifen.len()) {
        return Err(fehler(
            "Der Bereich ist zu flach zum Abtrennen (fast kein Volumen). Färb ihn, heb ihn an, oder umrande ein Stück, das wirklich absteht.",
        ));
    }
    if !bereich && nur_aufgemalt(vol_a, flaeche_r, deckel_flaeche(&alle, &punkte), schleifen.len()) {
        // Flach aufgemalt: als Einlage absenken, der Rest bleibt ein Stück
        let e = einlage(&mut punkte, &netz.dreiecke, &region, &schleifen, tiefe).ok_or_else(loch_im_weg)?;
        stueck_a = e.stueck;
        a_einlage = true;
        bericht.einlagen += 1;
        bericht.deckel = 0;
        bericht.unsicher = 0;
        let mut ds: Vec<[u32; 3]> = Vec::new();
        let mut fs: Vec<u8> = Vec::new();
        for t in 0..netz.dreiecke.len() {
            if !drin[t] {
                ds.push(netz.dreiecke[t]);
                fs.push(netz.farbe[t]);
            }
        }
        let wandfarbe = haupt_farbe(&punkte, &ds, &fs);
        fs.extend(std::iter::repeat_n(wandfarbe, e.gegen.len()));
        ds.extend(e.gegen);
        reste.push((ds, fs, false));
    } else {
        let mut rest_gruppe: Vec<u32> = Vec::new();
        // Jede Restgruppe mit ihren Deckeln; flache Gruppen werden in A eingelassen
        for g in 0..rest_zahl {
            let flaeche_g: Vec<u32> = (0..netz.dreiecke.len() as u32).filter(|&t| rest_nr[t as usize] == g).collect();
            let mut ds: Vec<[u32; 3]> = flaeche_g.iter().map(|&t| netz.dreiecke[t as usize]).collect();
            let mut fs: Vec<u8> = flaeche_g.iter().map(|&t| netz.farbe[t as usize]).collect();
            let eigene: Vec<usize> = (0..schleifen.len()).filter(|&i| schleife_gruppe[i] == Some(g)).collect();
            if eigene.is_empty() {
                rest_gruppe.push(g);
                reste.push((ds, fs, false)); // berührt die Fläche nicht
                continue;
            }
            let mut mit_deckel = ds.clone();
            for &i in &eigene {
                mit_deckel.extend(deckel_dreiecke[i].iter().map(|&t| umgedreht(t)));
            }
            let vol = verfeinern::volumen(&punkte, &mit_deckel);
            let fl = flaeche_von(&punkte, &netz.dreiecke, flaeche_g.iter().copied());
            if debug {
                eprintln!("  Gruppe {g}: {} Dreiecke, Fläche {fl:.1}, Volumen {vol:.1}, Deckel {:.1}, Schleifen {:?}, dicht {}", ds.len(), deckel_flaeche(&eigene, &punkte), eigene, verfeinern::offene_kanten(&mit_deckel));
            }
            if bereich && rest_zahl > 1 && vol < MIN_DICKE * fl {
                // Ein flacher Rest ohne Inhalt (kleiner Fleck mitten im Bereich) geht mit ab
                for &i in &eigene {
                    let deckel: HashSet<[u32; 3]> = deckel_dreiecke[i].iter().copied().collect();
                    stueck_a.retain(|t| !deckel.contains(t));
                }
                mitgenommen.extend(ds.iter().copied().zip(fs));
                stueck_a.extend(ds);
                continue;
            }
            rest_gruppe.push(g);
            if !bereich && nur_aufgemalt(vol, fl, deckel_flaeche(&eigene, &punkte), eigene.len()) {
                // Flacher Fleck in der Fläche: als Einlage in A
                let gegen_schleifen: Vec<Vec<u32>> = eigene.iter().map(|&i| schleifen[i].iter().rev().copied().collect()).collect();
                let e = einlage(&mut punkte, &netz.dreiecke, &flaeche_g, &gegen_schleifen, tiefe).ok_or_else(loch_im_weg)?;
                for &i in &eigene {
                    let deckel: HashSet<[u32; 3]> = deckel_dreiecke[i].iter().copied().collect();
                    stueck_a.retain(|t| !deckel.contains(t));
                }
                stueck_a.extend(e.gegen);
                let farbe_g = haupt_farbe(&punkte, &ds, &fs);
                let zusatz = e.stueck.len() - ds.len();
                ds = e.stueck;
                fs.extend(std::iter::repeat_n(farbe_g, zusatz));
                bericht.einlagen += 1;
                reste.push((ds, fs, true));
            } else {
                let farbe_g = haupt_farbe(&punkte, &ds, &fs);
                let zusatz = mit_deckel.len() - ds.len();
                ds = mit_deckel;
                fs.extend(std::iter::repeat_n(farbe_g, zusatz));
                reste.push((ds, fs, false));
            }
        }
        // Gruppen ohne Berührung (eigene Körper des Teils) zum größten Rest legen
        if reste.len() > 1 {
            let mut unberuehrt = Vec::new();
            let mut beruehrt = Vec::new();
            for (g, r) in rest_gruppe.into_iter().zip(reste) {
                if schleife_gruppe.contains(&Some(g)) { beruehrt.push(r) } else { unberuehrt.push(r) }
            }
            let vol = |i: usize| verfeinern::volumen(&punkte, &beruehrt[i].0);
            if let Some(groesster) = (0..beruehrt.len()).max_by(|&i, &j| vol(i).total_cmp(&vol(j))) {
                for (ds, fs, _) in unberuehrt {
                    beruehrt[groesster].0.extend(ds);
                    beruehrt[groesster].1.extend(fs);
                }
            }
            reste = beruehrt;
        }
        if reste.is_empty() {
            return Err(fehler("Von dem Modell bliebe nichts Dickes übrig. Umrande ein kleineres Stück, das wirklich absteht."));
        }
    }
    farben_a = vec![farbe; stueck_a.len()];
    if bereich {
        // Die Fläche behält ihre Farben, nur die Deckel bekommen die Hauptfarbe
        for (i, &t) in region.iter().enumerate() {
            farben_a[i] = netz.farbe[t as usize];
        }
        for (t, f) in stueck_a.iter().zip(farben_a.iter_mut()).skip(region.len()) {
            *f = mitgenommen.get(t).copied().unwrap_or(*f);
        }
    }
    if farben_a.is_empty() {
        farben_a.push(farbe);
    }

    // Prüfen: dicht und mit Inhalt
    let mut stuecke_roh: Vec<(Vec<[u32; 3]>, Vec<u8>, bool, bool)> = vec![(stueck_a, farben_a, true, a_einlage)];
    for (ds, fs, e) in reste {
        stuecke_roh.push((ds, fs, false, e));
    }
    // Ein Deckel kann genau auf einem Zahn der Fläche liegen (Dreieck mit zwei Randkanten):
    // dann steht dasselbe Dreieck zweimal gegenläufig im Stück. Solche Paare fallen weg.
    for (ds, fs, _, _) in stuecke_roh.iter_mut() {
        gegenpaare_entfernen(ds, fs);
    }
    // Stifte: Loch in beide Seiten, Stift als eigenes Teil
    let mut stifte: Vec<(Vec<[u32; 3]>, u8)> = Vec::new();
    let mut ohne_stift = 0;
    if a.stifte && !stuecke_roh[0].3 {
        for i in 0..schleifen.len() {
            let deckel_a = &deckel_dreiecke[i];
            let menge_a: HashSet<[u32; 3]> = deckel_a.iter().copied().collect();
            let menge_r: HashSet<[u32; 3]> = deckel_a.iter().map(|&t| umgedreht(t)).collect();
            // Gegenseite: ein Stück (keine Einlage), das diesen Deckel umgedreht trägt
            let Some(r) = (1..stuecke_roh.len()).find(|&k| !stuecke_roh[k].3 && stuecke_roh[k].0.iter().any(|t| menge_r.contains(t))) else {
                continue;
            };
            if !stuecke_roh[0].0.iter().any(|t| menge_a.contains(t)) {
                continue;
            }
            let Some(loch) = &loecher[i] else {
                ohne_stift += 1;
                continue;
            };
            // Außen von A (Deckelnormale, wie A sie benutzt) entlang der Lochachse
            let n_a = loch.fuellung.iter().fold([0.0; 3], |s, &t| add(s, normale(&punkte, t)));
            let aussen = if dot(n_a, loch.achse) >= 0.0 { loch.achse } else { mul(loch.achse, -1.0) };
            let (rein_a, rein_r) = (mul(aussen, -1.0), aussen);
            let ohne_a: Vec<[u32; 3]> = stuecke_roh[0].0.iter().filter(|&t| !menge_a.contains(t)).copied().collect();
            let ohne_r: Vec<[u32; 3]> = stuecke_roh[r].0.iter().filter(|&t| !menge_r.contains(t)).copied().collect();
            let noetig = STIFT_TIEFE + STIFT_WAND;
            let tiefe_a = materialtiefe(&punkte, &ohne_a, loch.mitte, loch.achse, rein_a, loch_radius);
            let tiefe_r = materialtiefe(&punkte, &ohne_r, loch.mitte, loch.achse, rein_r, loch_radius);
            if debug {
                eprintln!("  Stift an Schleife {i}: Tiefe A {tiefe_a:.1}, Gegenseite {tiefe_r:.1} (nötig {noetig})");
            }
            if tiefe_a < noetig || tiefe_r < noetig {
                ohne_stift += 1;
                continue;
            }
            let fuellung_a: HashSet<[u32; 3]> = loch.fuellung.iter().copied().collect();
            let fuellung_r: HashSet<[u32; 3]> = loch.fuellung.iter().map(|&t| umgedreht(t)).collect();
            let rand_a: Vec<[u32; 3]> = deckel_a.iter().filter(|&t| !fuellung_a.contains(t)).copied().collect();
            let rand_r: Vec<[u32; 3]> = rand_a.iter().map(|&t| umgedreht(t)).collect();
            let wand_a = lochwand(&mut punkte, &rand_a, &loch.kreis, rein_a, STIFT_TIEFE);
            let wand_r = lochwand(&mut punkte, &rand_r, &loch.kreis, rein_r, STIFT_TIEFE);
            for (k, fuellung, wand) in [(0, &fuellung_a, wand_a), (r, &fuellung_r, wand_r)] {
                let (ds, fs, _, _) = &mut stuecke_roh[k];
                let farbe_k = haupt_farbe(&punkte, ds, fs);
                let weg: Vec<bool> = ds.iter().map(|t| fuellung.contains(t)).collect();
                let mut j = 0;
                ds.retain(|_| {
                    j += 1;
                    !weg[j - 1]
                });
                let mut j = 0;
                fs.retain(|_| {
                    j += 1;
                    !weg[j - 1]
                });
                fs.extend(std::iter::repeat_n(farbe_k, wand.len()));
                ds.extend(wand);
            }
            let (zp, zd) = zylinder(loch.mitte, aussen, STIFT_DURCHMESSER / 2.0, 2.0 * STIFT_TIEFE - 0.4, STIFT_FASE);
            let basis = punkte.len() as u32;
            punkte.extend(zp);
            let farbe_r = haupt_farbe(&punkte, &stuecke_roh[r].0, &stuecke_roh[r].1);
            stifte.push((zd.into_iter().map(|t| t.map(|x| x + basis)).collect(), farbe_r));
        }
    }
    bericht.stifte = stifte.len();
    // Deckelkanten, die auf einer Kante des Netzes liegen, bekommen eigene Punkte
    for (ds, fs, _, _) in stuecke_roh.iter_mut() {
        verfeinern::entflechten(&mut punkte, ds, |alt| fs.push(fs[alt]));
    }
    // Das größte Reststück behält Namen und Platz des Teils
    stuecke_roh[1..].sort_by(|x, y| verfeinern::volumen(&punkte, &y.0).total_cmp(&verfeinern::volumen(&punkte, &x.0)));
    for (ds, _, ab, _) in &stuecke_roh {
        let v = verfeinern::volumen(&punkte, ds);
        if war_dicht && verfeinern::offene_kanten(ds) != 0 {
            if std::env::var_os("FW_TEILEN_DEBUG").is_some() {
                let k = kantenkarte(ds);
                let mut zaehl: HashMap<(u32, u32), i32> = HashMap::new();
                for t in ds {
                    for j in 0..3 {
                        *zaehl.entry((t[j], t[(j + 1) % 3])).or_default() += 1;
                    }
                }
                let schlecht: Vec<_> = zaehl.iter().filter(|(&(a, b), &n)| n != 1 || zaehl.get(&(b, a)) != Some(&1)).take(12).collect();
                eprintln!("DEBUG Stück abgetrennt={ab}: {} Dreiecke, {} Kanten, offen {}", ds.len(), k.len(), verfeinern::offene_kanten(ds));
                for ((a, b), n) in schlecht {
                    eprintln!("  Kante {a}->{b} ×{n}, Gegenrichtung {:?}, Lage {:?} {:?}", zaehl.get(&(*b, *a)), punkte[*a as usize], punkte[*b as usize]);
                }
            }
            return Err(fehler("Beim Teilen ist ein Stück nicht dicht geworden. Bitte die Stelle melden, das sollte nicht passieren."));
        }
        if v <= 0.0 {
            return Err(fehler(if *ab {
                "Das abgetrennte Stück hätte kein Volumen. Vielleicht ist die Fläche nach innen gewölbt (Mulde)."
            } else {
                "Der Rest hätte kein Volumen."
            }));
        }
    }
    if !war_dicht {
        bericht.hinweise.push("Das Teil war schon vorher nicht ganz geschlossen (Löcher im Netz). Bambu Studio repariert das meist beim Slicen.".into());
    }
    if bericht.unsicher > 0 {
        bericht.hinweise.push("Ein Schnittrand ist sehr verwinkelt, die Schnittfläche dort könnte Falten haben. Bitte kurz ansehen.".into());
    }
    match ohne_stift {
        0 => {}
        1 => bericht.hinweise.push("An einer Schnittfläche passt kein Stift hinein (zu dünn oder zu verwinkelt), dort bitte kleben.".into()),
        n => bericht.hinweise.push(format!("An {n} Schnittflächen passt kein Stift hinein (zu dünn oder zu verwinkelt), dort bitte kleben.")),
    }

    // Neues Modell: Rest-Stücke an die Stelle des Teils, das abgetrennte dahinter
    let farbname = m
        .filamente
        .get(farbe as usize - 1)
        .map(|f| if f.name.is_empty() { format!("Farbe {farbe}") } else { f.name.clone() })
        .unwrap_or_else(|| format!("Farbe {farbe}"));
    // Reihenfolge im Modell: Reste (der größte an der Stelle des Teils), abgetrenntes Stück, Stifte
    let mut neu = m.clone();
    let mut neue_teile: Vec<Teil> = Vec::new();
    let mut infos: Vec<Stueck> = Vec::new();
    let mut dazu = |t: Teil, ds: &[[u32; 3]], abgetrennt: bool, einlage: bool, stift: bool| {
        infos.push(Stueck { teil: a.teil + neue_teile.len(), abgetrennt, farbe: t.grund, volumen: verfeinern::volumen(&punkte, ds), einlage, stift });
        neue_teile.push(t);
    };
    for (i, (ds, fs, _, e)) in stuecke_roh.iter().enumerate().skip(1) {
        let name = if i == 1 { teil.name.clone() } else { format!("{} ({})", teil.name, i) };
        dazu(teil_bauen(teil, name, &punkte, ds, fs), ds, false, *e, false);
    }
    let (ds, fs, _, e) = &stuecke_roh[0];
    let name = if bereich { format!("{} – Bereich", teil.name) } else { format!("{} – {}", teil.name, farbname) };
    let mut t = teil_bauen(teil, name, &punkte, ds, fs);
    t.grund = farbe;
    dazu(t, ds, true, *e, false);
    let zahl = stifte.len();
    for (k, (ds, f)) in stifte.iter().enumerate() {
        let name = if zahl == 1 { format!("{} – Stift", teil.name) } else { format!("{} – Stift {}", teil.name, k + 1) };
        dazu(teil_bauen(teil, name, &punkte, ds, &vec![*f; ds.len()]), ds, false, false, true);
    }
    neu.teile.splice(a.teil..a.teil + 1, neue_teile);
    // Im Bericht das abgetrennte Stück zuerst
    let pos = infos.iter().position(|s| s.abgetrennt).unwrap_or(0);
    let ab = infos.remove(pos);
    infos.insert(0, ab);
    bericht.stuecke = infos;
    Ok((neu, bericht))
}

/// Eine Farbfläche eines Teils (für Tests und das Hilfswerkzeug)
#[derive(Debug, Clone, serde::Serialize)]
pub struct Farbflaeche {
    pub farbe: u8,
    pub dreiecke: usize,
    /// mm²
    pub flaeche: f64,
    /// Ein Punkt darin: (Dreieck des Teils, Schwerpunktkoordinaten in Baum-Reihenfolge)
    pub dreieck: u32,
    pub punkt: [f64; 3],
}

/// Alle zusammenhängenden Farbflächen eines Teils
pub fn farbflaechen(teil: &Teil) -> Vec<Farbflaeche> {
    let netz = verfeinern::verfeinern(teil);
    let kanten = kantenkarte(&netz.dreiecke);
    let gruppe = farbgruppen(&netz, &kanten);
    let mut je: HashMap<u32, (usize, f64, usize)> = HashMap::new(); // Gruppe → (Dreiecke, Fläche, erstes)
    for (t, &g) in gruppe.iter().enumerate() {
        let e = je.entry(g).or_insert((0, 0.0, t));
        e.0 += 1;
        e.1 += flaeche(&netz.punkte, netz.dreiecke[t]);
    }
    let mut liste: Vec<(u32, (usize, f64, usize))> = je.into_iter().collect();
    liste.sort_by_key(|x| x.0);
    liste
        .into_iter()
        .map(|(_, (zahl, fl, erstes))| {
            let (d, blatt) = netz.herkunft[erstes];
            let baum = teil
                .bemalung
                .get(d as usize)
                .and_then(|b| b.as_deref())
                .filter(|t| t.len() > 1)
                .and_then(blaetter)
                .filter(|b| b.len() > 1);
            let punkt = match baum {
                Some(b) => {
                    let w = b[blatt as usize].w;
                    std::array::from_fn(|k| (w[0][k] + w[1][k] + w[2][k]) as f64 / 3.0 / verfeinern::S as f64)
                }
                None => [1.0 / 3.0; 3],
            };
            Farbflaeche { farbe: netz.farbe[erstes], dreiecke: zahl, flaeche: fl, dreieck: d, punkt }
        })
        .collect()
}

pub(crate) fn haupt_farbe(punkte: &[V], ds: &[[u32; 3]], fs: &[u8]) -> u8 {
    let mut je: HashMap<u8, f64> = HashMap::new();
    for (t, &f) in ds.iter().zip(fs) {
        *je.entry(f).or_default() += flaeche(punkte, *t);
    }
    je.into_iter().max_by(|a, b| a.1.total_cmp(&b.1).then(b.0.cmp(&a.0))).map(|x| x.0).unwrap_or(1)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::verfeinern::tests::{ist_dicht, quader};
    use crate::{Filament, Quelle};

    /// Quader aus einem Raster (n × n Quadrate je Seite), damit sich Flächen anmalen lassen
    pub(crate) fn rasterquader(groesse: f32, n: usize) -> Teil {
        let mut positionen: Vec<[f32; 3]> = Vec::new();
        let mut nummer: HashMap<[i64; 3], u32> = HashMap::new();
        let mut punkt = |p: [f32; 3]| -> u32 {
            let k = p.map(|x| (x * 1000.0).round() as i64);
            *nummer.entry(k).or_insert_with(|| {
                positionen.push(p);
                (positionen.len() - 1) as u32
            })
        };
        let mut dreiecke = Vec::new();
        let s = groesse / n as f32;
        // Seiten: (Ursprung, Richtung u, Richtung v), Normale = u × v nach außen
        let seiten: [([f32; 3], [f32; 3], [f32; 3]); 6] = [
            ([0.0, 0.0, 0.0], [0.0, 1.0, 0.0], [1.0, 0.0, 0.0]),       // unten (−z)
            ([0.0, 0.0, groesse], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),   // oben
            ([0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]),       // vorne (−y)
            ([0.0, groesse, 0.0], [0.0, 0.0, 1.0], [1.0, 0.0, 0.0]),   // hinten
            ([0.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, 1.0, 0.0]),       // links (−x)
            ([groesse, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]),   // rechts
        ];
        for (o, u, v) in seiten {
            for i in 0..n {
                for j in 0..n {
                    let q = |a: usize, b: usize| std::array::from_fn(|k| o[k] + u[k] * a as f32 * s + v[k] * b as f32 * s);
                    let (p0, p1, p2, p3) = (punkt(q(i, j)), punkt(q(i + 1, j)), punkt(q(i + 1, j + 1)), punkt(q(i, j + 1)));
                    dreiecke.push([p0, p1, p2]);
                    dreiecke.push([p0, p2, p3]);
                }
            }
        }
        let n = dreiecke.len();
        Teil { name: "Würfel".into(), objekt: "Würfel".into(), positionen, dreiecke, filament: vec![1; n], bemalung: vec![None; n], grund: 1, ..Default::default() }
    }

    pub(crate) fn modell(t: Teil) -> Modell {
        Modell {
            name: "Test".into(),
            quelle: Quelle::Stl,
            filamente: (0..8).map(|i| Filament { farbe: [i * 30, 0, 0], name: format!("F{}", i + 1), typ: "PLA".into() }).collect(),
            teile: vec![t],
            platten: vec![crate::Platte::neu("Platte 1", [0.0, 0.0])],
            bett: [330.0, 320.0],
            hinweise: vec![],
            projekt_einstellungen: None,
        }
    }

    fn schwerpunkt_z(t: &Teil, d: usize) -> f32 {
        t.dreiecke[d].iter().map(|&i| t.positionen[i as usize][2]).sum::<f32>() / 3.0
    }

    pub(crate) fn pruefen(m: &Modell) {
        for t in &m.teile {
            ist_dicht(t.positionen.len(), &t.dreiecke).unwrap_or_else(|e| panic!("{}: {e}", t.name));
            assert_eq!(t.filament.len(), t.dreiecke.len());
        }
    }

    #[test]
    fn deckel_oben_abtrennen() {
        // Obere Seite und die oberste Reihe der Seitenflächen färben: ein Deckel 40 × 40 × 10
        let mut t = rasterquader(40.0, 4);
        for d in 0..t.dreiecke.len() {
            if schwerpunkt_z(&t, d) > 30.0 {
                t.filament[d] = 3;
            }
        }
        let m = modell(t);
        let (neu, b) = nach_farbe_teilen(&m, &Auftrag { teil: 0, dreieck: 2 * 16 + 1, punkt: [0.3, 0.3, 0.4], einlage_tiefe: 1.0, stifte: false, spiel: STIFT_SPIEL }).unwrap();
        assert_eq!(b.farbe, 3);
        assert_eq!(neu.teile.len(), 2);
        pruefen(&neu);
        assert_eq!(b.deckel, 1);
        assert_eq!(b.unsicher, 0);
        let ab = &b.stuecke[0];
        assert!(ab.abgetrennt && !ab.einlage);
        assert!((ab.volumen - 16000.0).abs() < 1e-3, "{}", ab.volumen);
        assert!((b.stuecke[1].volumen - 48000.0).abs() < 1e-3);
        assert_eq!(neu.teile[ab.teil].grund, 3);
        assert_eq!(neu.teile[b.stuecke[1].teil].grund, 1);
    }

    #[test]
    fn band_trennt_den_rest_in_zwei_stuecke() {
        let mut t = rasterquader(40.0, 4);
        for d in 0..t.dreiecke.len() {
            let z = schwerpunkt_z(&t, d);
            let p = t.dreiecke[d].map(|i| t.positionen[i as usize][2]);
            let senkrecht = p.iter().any(|&x| x != p[0]);
            if senkrecht && z > 10.0 && z < 20.0 {
                t.filament[d] = 2;
            }
        }
        let d0 = (0..t.dreiecke.len()).find(|&d| t.filament[d] == 2).unwrap() as u32;
        let (neu, b) = nach_farbe_teilen(&modell(t), &Auftrag { teil: 0, dreieck: d0, punkt: [0.3, 0.3, 0.4], einlage_tiefe: 1.0, stifte: false, spiel: STIFT_SPIEL }).unwrap();
        pruefen(&neu);
        assert_eq!(neu.teile.len(), 3, "Band, unten, oben");
        assert_eq!(b.deckel, 2);
        assert_eq!(b.unsicher, 0);
        let summe: f64 = b.stuecke.iter().map(|s| s.volumen).sum();
        assert!((summe - 64000.0).abs() < 1e-2);
        assert!((b.stuecke[0].volumen - 16000.0).abs() < 1e-2);
    }

    fn mitte(t: &Teil, d: usize) -> [f32; 3] {
        std::array::from_fn(|k| t.dreiecke[d].iter().map(|&i| t.positionen[i as usize][k]).sum::<f32>() / 3.0)
    }

    #[test]
    fn strich_um_drei_seiten_wird_einlage() {
        // Ein Band in halber Höhe vorne, links und hinten (rechts offen): nur ein Rand,
        // abgetrennt gäbe das einen schiefen Keil durch den Würfel
        let mut t = rasterquader(40.0, 8);
        for d in 0..t.dreiecke.len() {
            let c = mitte(&t, d);
            let senkrecht = t.dreiecke[d].iter().any(|&i| t.positionen[i as usize][2] != t.positionen[t.dreiecke[d][0] as usize][2]);
            if senkrecht && c[2] > 20.0 && c[2] < 25.0 && c[0] < 39.9 {
                t.filament[d] = 2;
            }
        }
        let d0 = (0..t.dreiecke.len()).find(|&d| t.filament[d] == 2).unwrap() as u32;
        let (neu, b) = nach_farbe_teilen(&modell(t), &Auftrag { teil: 0, dreieck: d0, punkt: [0.3, 0.3, 0.4], einlage_tiefe: 1.0, stifte: false, spiel: STIFT_SPIEL }).unwrap();
        pruefen(&neu);
        assert_eq!(b.einlagen, 1, "{b:?}");
        assert!(b.stuecke[0].einlage);
        assert_eq!(neu.teile.len(), 2);
    }

    #[test]
    fn zahn_am_rand_bleibt_dicht() {
        // Deckel oben wie oben, dazu ein einzelnes Dreieck unter dem Band (zwei seiner Kanten
        // liegen am Rand). Der Deckel legt sich genau darauf, das darf kein Loch geben.
        let mut t = rasterquader(40.0, 8);
        for d in 0..t.dreiecke.len() {
            if mitte(&t, d)[2] > 30.0 {
                t.filament[d] = 3;
            }
        }
        let zahn = (0..t.dreiecke.len())
            .find(|&d| {
                let c = mitte(&t, d);
                c[1] < 0.01 && c[2] > 25.0 && c[2] < 30.0 && c[0] > 20.0 && t.filament[d] == 1
            })
            .unwrap();
        t.filament[zahn] = 3;
        let d0 = (0..t.dreiecke.len()).find(|&d| t.filament[d] == 3).unwrap() as u32;
        let m = modell(t);
        let (neu, b) = nach_farbe_teilen(&m, &Auftrag { teil: 0, dreieck: d0, punkt: [0.3, 0.3, 0.4], einlage_tiefe: 1.0, stifte: false, spiel: STIFT_SPIEL }).unwrap();
        pruefen(&neu);
        let summe: f64 = b.stuecke.iter().map(|s| s.volumen).sum();
        assert!((summe - 64000.0).abs() < 1e-2, "{summe}");
        // und andersherum: den Rest anklicken (der Zahn ist dann eine Bucht)
        let (neu, b) = nach_farbe_teilen(&m, &Auftrag { teil: 0, dreieck: 0, punkt: [0.3, 0.3, 0.4], einlage_tiefe: 1.0, stifte: false, spiel: STIFT_SPIEL }).unwrap();
        pruefen(&neu);
        let summe: f64 = b.stuecke.iter().map(|s| s.volumen).sum();
        assert!((summe - 64000.0).abs() < 1e-2, "{summe}");
    }

    #[test]
    fn flach_aufgemalt_wird_einlage() {
        // Ein Quadrat mitten auf der Vorderseite
        let mut t = rasterquader(40.0, 4);
        let vorne = 2 * 16 * 2; // erste Dreiecke der Vorderseite
        for d in vorne..vorne + 32 {
            let c: [f32; 3] = std::array::from_fn(|k| t.dreiecke[d].iter().map(|&i| t.positionen[i as usize][k]).sum::<f32>() / 3.0);
            if c[0] > 10.0 && c[0] < 30.0 && c[2] > 10.0 && c[2] < 30.0 {
                t.filament[d] = 5;
            }
        }
        let d0 = (0..t.dreiecke.len()).find(|&d| t.filament[d] == 5).unwrap() as u32;
        let (neu, b) = nach_farbe_teilen(&modell(t), &Auftrag { teil: 0, dreieck: d0, punkt: [0.3, 0.3, 0.4], einlage_tiefe: 1.5, stifte: false, spiel: STIFT_SPIEL }).unwrap();
        pruefen(&neu);
        assert_eq!(b.einlagen, 1);
        let ab = &b.stuecke[0];
        assert!(ab.einlage);
        assert!((ab.volumen - 400.0 * 1.5).abs() < 1e-3, "{}", ab.volumen);
        assert!((b.stuecke[1].volumen - (64000.0 - 600.0)).abs() < 1e-2);
    }

    #[test]
    fn grundfarbe_anklicken_senkt_flecken_ein() {
        // Zwei flache Flecken; geklickt wird die Grundfarbe
        let mut t = rasterquader(40.0, 4);
        let vorne = 64;
        t.filament[vorne + 10] = 4;
        t.filament[vorne + 11] = 4;
        let oben = 32;
        t.filament[oben + 5] = 6;
        t.filament[oben + 4] = 6;
        let (neu, b) = nach_farbe_teilen(&modell(t), &Auftrag { teil: 0, dreieck: 0, punkt: [0.3, 0.3, 0.4], einlage_tiefe: 1.0, stifte: false, spiel: STIFT_SPIEL }).unwrap();
        pruefen(&neu);
        assert_eq!(b.einlagen, 2);
        assert_eq!(neu.teile.len(), 3);
        let summe: f64 = b.stuecke.iter().map(|s| s.volumen).sum();
        assert!((summe - 64000.0).abs() < 1e-2);
    }

    #[test]
    fn fein_bemalter_ring_wird_abgetrennt() {
        // Quader mit Bemalungsbäumen: alle Seitendreiecke halb geteilt (oben/unten)
        use crate::verfeinern::tests::{schreiben, B};
        let mut t = quader([20.0, 20.0, 20.0]);
        for d in 4..12 {
            t.bemalung[d] = Some(schreiben(&B::Teil(3, 0, vec![B::Blatt(0), B::Blatt(2), B::Blatt(0), B::Blatt(2)])).into());
        }
        let m = modell(t);
        let (neu, b) = nach_farbe_teilen(&m, &Auftrag { teil: 0, dreieck: 4, punkt: [0.1, 0.6, 0.3], einlage_tiefe: 1.0, stifte: false, spiel: STIFT_SPIEL }).unwrap();
        pruefen(&neu);
        assert!(b.stuecke.len() >= 2);
        let summe: f64 = b.stuecke.iter().map(|s| s.volumen).sum();
        assert!((summe - 8000.0).abs() < 1e-2, "{summe}");
    }

    #[test]
    fn bereich_abtrennen_behaelt_die_farben() {
        // Bereich = Deckel 40 × 40 × 10 oben, darin zwei Farben; der Rest ist einfarbig
        let mut t = rasterquader(40.0, 4);
        let mut bereich = Vec::new();
        for d in 0..t.dreiecke.len() {
            if schwerpunkt_z(&t, d) > 30.0 {
                bereich.push(d as u32);
                t.filament[d] = if d % 2 == 0 { 2 } else { 4 };
            }
        }
        let m = modell(t);
        let (neu, b) = bereich_abtrennen(&m, &BereichAuftrag { teil: 0, dreiecke: bereich, stifte: false, spiel: STIFT_SPIEL }).unwrap();
        assert_eq!(neu.teile.len(), 2);
        pruefen(&neu);
        let ab = &b.stuecke[0];
        assert!(ab.abgetrennt && !ab.einlage);
        assert!((ab.volumen - 16000.0).abs() < 1e-3, "{}", ab.volumen);
        let teil_ab = &neu.teile[ab.teil];
        assert!(teil_ab.name.ends_with("Bereich"));
        assert!(teil_ab.filament.contains(&2) && teil_ab.filament.contains(&4), "Farben bleiben");
        // Flacher Bereich (ein Quadrat auf einer Seite) lässt sich nicht abtrennen
        let t = rasterquader(40.0, 4);
        let flach: Vec<u32> = (0..t.dreiecke.len() as u32).filter(|&d| schwerpunkt_z(&t, d as usize) > 39.9).take(8).collect();
        assert!(bereich_abtrennen(&modell(t), &BereichAuftrag { teil: 0, dreiecke: flach, stifte: false, spiel: STIFT_SPIEL }).is_err());
    }

    #[test]
    fn ganzes_teil_laesst_sich_nicht_teilen() {
        let t = rasterquader(10.0, 2);
        assert!(nach_farbe_teilen(&modell(t), &Auftrag { teil: 0, dreieck: 0, punkt: [0.3, 0.3, 0.4], einlage_tiefe: 1.0, stifte: false, spiel: STIFT_SPIEL }).is_err());
    }

    #[test]
    fn gewoelbte_schleife_bekommt_seifenhaut() {
        // Sattelförmige Schleife: Höhe z = 0,2 · sin(2φ), Radius 10
        let n = 64;
        let mut punkte: Vec<V> = (0..n)
            .map(|i| {
                let f = i as f64 / n as f64 * std::f64::consts::TAU;
                [10.0 * f.cos(), 10.0 * f.sin(), 2.0 * (2.0 * f).sin()]
            })
            .collect();
        let schleife: Vec<u32> = (0..n as u32).collect();
        let (t, loch) = seifenhaut(&mut punkte, &schleife, None, None).expect("Seifenhaut");
        assert!(loch.is_none());
        assert!(punkte.len() > n, "Zusatzpunkte");
        // Randkanten laufen gegen die Schleife
        let mut kanten: HashSet<(u32, u32)> = HashSet::new();
        for d in &t {
            for k in 0..3 {
                kanten.insert((d[k], d[(k + 1) % 3]));
            }
        }
        for i in 0..n as u32 {
            assert!(kanten.contains(&((i + 1) % n as u32, i)));
        }
        // Mitte der Haut liegt nahe der Ebene (Sattel mittelt sich aus)
        let mitte = punkte[n..].iter().min_by(|a, b| (a[0].hypot(a[1])).total_cmp(&b[0].hypot(b[1]))).unwrap();
        assert!(mitte[2].abs() < 0.3, "{mitte:?}");
    }

    fn vieleck_flaeche(r: f64) -> f64 {
        0.5 * STIFT_SEGMENTE as f64 * r * r * (std::f64::consts::TAU / STIFT_SEGMENTE as f64).sin()
    }

    #[test]
    fn stift_verbindet_deckel_und_rest() {
        let mut t = rasterquader(40.0, 4);
        for d in 0..t.dreiecke.len() {
            if schwerpunkt_z(&t, d) > 30.0 {
                t.filament[d] = 3;
            }
        }
        let (neu, b) = nach_farbe_teilen(&modell(t), &Auftrag { teil: 0, dreieck: 2 * 16 + 1, punkt: [0.3, 0.3, 0.4], einlage_tiefe: 1.0, stifte: true, spiel: STIFT_SPIEL }).unwrap();
        pruefen(&neu);
        assert_eq!(b.stifte, 1, "{b:?}");
        assert!(b.hinweise.is_empty(), "{:?}", b.hinweise);
        assert_eq!(neu.teile.len(), 3);
        let loch = vieleck_flaeche(STIFT_DURCHMESSER / 2.0 + STIFT_SPIEL) * STIFT_TIEFE;
        assert!(b.stuecke[0].abgetrennt);
        assert!((b.stuecke[0].volumen - (16000.0 - loch)).abs() < 1e-2, "{}", b.stuecke[0].volumen);
        assert!((b.stuecke[1].volumen - (48000.0 - loch)).abs() < 1e-2, "{}", b.stuecke[1].volumen);
        let stift = b.stuecke.iter().find(|s| s.stift).expect("Stift");
        let laenge = 2.0 * STIFT_TIEFE - 0.4;
        let (r, f) = (STIFT_DURCHMESSER / 2.0, STIFT_FASE);
        let (a1, a2) = (vieleck_flaeche(r), vieleck_flaeche(r - f));
        let stumpf = f / 3.0 * (a1 + a2 + (a1 * a2).sqrt());
        assert!((stift.volumen - (a1 * (laenge - 2.0 * f) + 2.0 * stumpf)).abs() < 1e-2, "{}", stift.volumen);
        // senkrecht in der Mitte der Schnittfläche (z = 30)
        let p = &neu.teile[stift.teil].positionen;
        let (lo, hi) = p.iter().fold(([f32::MAX; 3], [f32::MIN; 3]), |(lo, hi), q| (std::array::from_fn(|k| lo[k].min(q[k])), std::array::from_fn(|k| hi[k].max(q[k]))));
        assert!((lo[2] - (30.0 - laenge as f32 / 2.0)).abs() < 1e-3 && (hi[2] - (30.0 + laenge as f32 / 2.0)).abs() < 1e-3, "{lo:?} {hi:?}");
        assert!(((lo[0] + hi[0]) / 2.0 - 20.0).abs() < 1e-3 && ((lo[1] + hi[1]) / 2.0 - 20.0).abs() < 1e-3);
    }

    #[test]
    fn zwei_loecher_gegeneinander_passen_nicht() {
        // Band 10 mm hoch: von beiden Deckeln je 5 mm Loch wären zusammen genau die Dicke
        let mut t = rasterquader(40.0, 4);
        for d in 0..t.dreiecke.len() {
            let z = schwerpunkt_z(&t, d);
            let p = t.dreiecke[d].map(|i| t.positionen[i as usize][2]);
            if p.iter().any(|&x| x != p[0]) && z > 10.0 && z < 20.0 {
                t.filament[d] = 2;
            }
        }
        let d0 = (0..t.dreiecke.len()).find(|&d| t.filament[d] == 2).unwrap() as u32;
        let (neu, b) = nach_farbe_teilen(&modell(t), &Auftrag { teil: 0, dreieck: d0, punkt: [0.3, 0.3, 0.4], einlage_tiefe: 1.0, stifte: true, spiel: STIFT_SPIEL }).unwrap();
        pruefen(&neu);
        assert_eq!(b.stifte, 1, "{b:?}");
        assert_eq!(b.hinweise.len(), 1, "{:?}", b.hinweise);
        assert_eq!(neu.teile.len(), 4, "Band, zwei Reste, ein Stift");
    }
}
