//! Engstellen-Schnitt (Schritt 3c): Klick auf ein Stück (Ohr, Kopf, Blüte), das Programm
//! sucht die schmalste Stelle zwischen Klickpunkt und dem Rest und schneidet dort eben.
//!
//! Ablauf der Suche:
//! 1. Abstand über die Oberfläche (Dijkstra über die Kanten): erst vom Klick aus, um den
//!    fernsten Punkt zu finden, dann von dort aus. Die Höhenlinien dieses Abstands laufen
//!    quer über das Stück, egal wo man es anklickt.
//! 2. Für viele Abstände t vom Klick weg: Der Teil mit größerem Abstand, in dem der Klick
//!    liegt, ist das Stück, sein Rand eine Schleife. Ist sie einigermaßen eben und läuft der
//!    Abstand quer zu ihr (sie umrundet das Stück), gibt die Ebene durch sie einen Kandidaten.
//! 3. Für jeden Kandidaten der echte ebene Querschnitt (nur die Schleife an dieser Stelle).
//! 4. Wo der Querschnitt sprunghaft größer wird, sitzt das Stück am Rest. Davor liegt die
//!    Engstelle: die schmalste Stelle nach einer dicken (Kopf, Blüte) oder sonst der Ansatz.
//!    Flache Kuppen (kürzer als 0,6 × Durchmesser) zählen nicht als eigenes Stück.
//! 5. Die Ebene fein nachstellen (kleinste Querschnittsfläche, etwas kippen und schieben).
//!
//! Geschnitten wird mit [`crate::schneiden`]; mit `nur_hier` trennt der Schnitt nur an der
//! Schleife um den Punkt der Ebene, alles andere, was die Ebene trifft, bleibt ganz.

use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap, HashSet};

use crate::schneiden::{flaeche2, schleifen_waehlen};
use crate::teilen::{add, dot, einheit, fehler, gruppen, kantenkarte, kreuz, laenge, mul, sub, ungerichtet, V};
use crate::{Fehler, Modell};

/// Zahl der Abstände, an denen gesucht wird
const STUFEN: usize = 120;
/// Kandidat nur, wenn die Schleife so eben ist (mittlere Abweichung / Radius)
const MAX_UNEBEN: f64 = 0.3;
/// … und der Abstand so sehr quer zur Schleife läuft (1 = genau senkrecht)
const MIN_QUER: f64 = 0.6;
/// Sprung im Querschnitt: hier sitzt das Stück am Rest
const SPRUNG: f64 = 1.5;
/// Engstelle nur, wenn davor etwas so viel dicker war
const DICKER: f64 = 1.5;
/// Ein Stück muss mindestens so lang sein (× Durchmesser am Ansatz), sonst ist es nur eine Kuppe
const MIN_LAENGE: f64 = 0.6;

/// Klick für die Suche (Teil-Koordinaten)
#[derive(Debug, Clone, Copy, serde::Deserialize)]
pub struct Suche {
    pub teil: usize,
    /// Dreieck im Teil, auf das geklickt wurde
    pub dreieck: usize,
    pub punkt: [f64; 3],
}

/// Ebener Querschnitt an einer Stelle
#[derive(Debug, Clone, serde::Serialize)]
pub struct Querschnitt {
    /// Mitte des Querschnitts, liegt in der Ebene (dient beim Schneiden zur Wahl der Schleife)
    pub punkt: [f64; 3],
    /// Normale; zeigt zum abgetrennten Stück
    pub normale: [f64; 3],
    /// Schnittlinien (Außenrand und Löcher)
    pub linien: Vec<Vec<[f64; 3]>>,
    /// mm²
    pub flaeche: f64,
    /// Durchmesser eines Kreises gleicher Fläche (mm)
    pub durchmesser: f64,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct Fund {
    pub schnitt: Querschnitt,
    /// Sinnvoller Bereich zum Verschieben (± mm)
    pub spanne: f64,
}

// ------------------------------------------------------------------ Querschnitt

/// Alle geschlossenen Schnittschleifen eines Netzes mit einer Ebene. Die Seite gegen die
/// Normale liegt links (von außen gesehen), wie bei [`crate::schneiden`].
fn ebenen_schleifen(punkte: &[V], dreiecke: &[[u32; 3]], c: V, n: V) -> Vec<Vec<V>> {
    let w: Vec<f64> = punkte.iter().map(|p| dot(sub(*p, c), n)).collect();
    let mut naechster: HashMap<(u32, u32), (u32, u32)> = HashMap::new();
    for t in dreiecke {
        if t[0] == t[1] || t[1] == t[2] || t[0] == t[2] {
            continue;
        }
        let s = t.map(|i| w[i as usize] > 0.0);
        if s[0] == s[1] && s[1] == s[2] {
            continue;
        }
        let r = if s[1] == s[2] {
            0
        } else if s[0] == s[2] {
            1
        } else {
            2
        };
        let (i, j, k) = (t[r], t[(r + 1) % 3], t[(r + 2) % 3]);
        let (p, q) = (ungerichtet(i, j), ungerichtet(i, k));
        let (von, nach) = if s[r] { (q, p) } else { (p, q) };
        naechster.insert(von, nach);
    }
    let punkt = |e: (u32, u32)| {
        let (pa, pb) = (punkte[e.0 as usize], punkte[e.1 as usize]);
        let (wa, wb) = (w[e.0 as usize], w[e.1 as usize]);
        add(pa, mul(sub(pb, pa), wa / (wa - wb)))
    };
    let mut starts: Vec<(u32, u32)> = naechster.keys().copied().collect();
    starts.sort_unstable();
    let mut besucht: HashSet<(u32, u32)> = HashSet::new();
    let mut schleifen = Vec::new();
    for s0 in starts {
        if besucht.contains(&s0) {
            continue;
        }
        besucht.insert(s0);
        let mut schleife = vec![punkt(s0)];
        let mut e = s0;
        let geschlossen = loop {
            match naechster.get(&e) {
                Some(&f) if f == s0 => break true,
                Some(&f) if besucht.insert(f) => {
                    schleife.push(punkt(f));
                    e = f;
                }
                _ => break false,
            }
        };
        if geschlossen && schleife.len() >= 3 {
            schleifen.push(schleife);
        }
    }
    schleifen
}

/// Zwei Richtungen in der Ebene mit u × v = n (wie beim Schneiden)
fn basis(n: V) -> (V, V) {
    let hilfe = if n[0].abs() < 0.6 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let u = einheit(kreuz(n, hilfe));
    (u, kreuz(n, u))
}

/// Der ebene Querschnitt an der Stelle `c` (nur die Schleife um `c`, mit ihren Löchern)
pub(crate) fn querschnitt(punkte: &[V], dreiecke: &[[u32; 3]], c: V, n: V) -> Option<Querschnitt> {
    let n = einheit(n);
    let schleifen = ebenen_schleifen(punkte, dreiecke, c, n);
    let (u, v) = basis(n);
    let q: Vec<Vec<[f64; 2]>> = schleifen.iter().map(|s| s.iter().map(|p| [dot(sub(*p, c), u), dot(sub(*p, c), v)]).collect()).collect();
    let wahl = schleifen_waehlen(&q, [0.0, 0.0])?;
    let aussen = &q[wahl[0]];
    let mut a = -flaeche2(aussen);
    for &l in &wahl[1..] {
        let f = flaeche2(&q[l]);
        if f > 0.0 {
            a -= f;
        }
    }
    // Flächenschwerpunkt des Außenrands
    let (mut sx, mut sy, mut sa) = (0.0, 0.0, 0.0);
    for i in 0..aussen.len() {
        let (p, r) = (aussen[i], aussen[(i + 1) % aussen.len()]);
        let k = p[0] * r[1] - r[0] * p[1];
        sx += (p[0] + r[0]) * k;
        sy += (p[1] + r[1]) * k;
        sa += k;
    }
    let mitte = if sa.abs() > 1e-12 { [sx / (3.0 * sa), sy / (3.0 * sa)] } else { aussen[0] };
    let a = a.max(0.0);
    Some(Querschnitt {
        punkt: add(c, add(mul(u, mitte[0]), mul(v, mitte[1]))),
        normale: n,
        linien: wahl.iter().map(|&l| schleifen[l].clone()).collect(),
        flaeche: a,
        durchmesser: 2.0 * (a / std::f64::consts::PI).sqrt(),
    })
}

/// Querschnitt eines Teils an einer Ebene (Vorschau vor dem Schneiden). Mit `nur_hier` nur
/// die Schleife um `punkt` (Engstellen-Schnitt), sonst alle Schnittlinien.
pub fn querschnitt_zeigen(m: &Modell, teil: usize, punkt: [f64; 3], normale: [f64; 3], nur_hier: bool) -> Result<Querschnitt, Fehler> {
    let t = m.teile.get(teil).ok_or_else(|| fehler(format!("Teil {teil} gibt es nicht.")))?;
    if laenge(normale) < 1e-9 || normale.iter().chain(&punkt).any(|x| !x.is_finite()) {
        return Err(fehler("Die Schnittebene ist ungültig."));
    }
    let punkte: Vec<V> = t.positionen.iter().map(|p| p.map(f64::from)).collect();
    let n = einheit(normale);
    let mut q = if nur_hier {
        querschnitt(&punkte, &t.dreiecke, punkt, n).ok_or_else(|| fehler("An dieser Stelle trifft die Ebene das Teil nicht."))?
    } else {
        let linien = ebenen_schleifen(&punkte, &t.dreiecke, punkt, n);
        let (u, v) = basis(n);
        let a: f64 = linien
            .iter()
            .map(|s| -flaeche2(&s.iter().map(|p| [dot(sub(*p, punkt), u), dot(sub(*p, punkt), v)]).collect::<Vec<_>>()))
            .sum::<f64>()
            .max(0.0);
        Querschnitt { punkt, normale: n, linien, flaeche: a, durchmesser: 2.0 * (a / std::f64::consts::PI).sqrt() }
    };
    // Der Punkt bleibt der übergebene, damit Vorschau und Schnitt dieselbe Schleife meinen
    q.punkt = punkt;
    Ok(q)
}

// ------------------------------------------------------------------ Hilfen

/// Eigenwert und -vektor zum kleinsten Eigenwert einer symmetrischen 3×3-Matrix (Jacobi)
fn kleinster_eigenvektor(mut a: [[f64; 3]; 3]) -> (f64, V) {
    let mut v = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    for _ in 0..60 {
        let (mut p, mut q, mut gross) = (0, 1, a[0][1].abs());
        if a[0][2].abs() > gross {
            (p, q, gross) = (0, 2, a[0][2].abs());
        }
        if a[1][2].abs() > gross {
            (p, q, gross) = (1, 2, a[1][2].abs());
        }
        let spur = a[0][0].abs() + a[1][1].abs() + a[2][2].abs();
        if gross <= 1e-15 * spur.max(1e-300) {
            break;
        }
        let theta = (a[q][q] - a[p][p]) / (2.0 * a[p][q]);
        let t = theta.signum() / (theta.abs() + (theta * theta + 1.0).sqrt());
        let c = 1.0 / (t * t + 1.0).sqrt();
        let s = t * c;
        for k in 0..3 {
            let (x, y) = (a[k][p], a[k][q]);
            a[k][p] = c * x - s * y;
            a[k][q] = s * x + c * y;
        }
        for k in 0..3 {
            let (x, y) = (a[p][k], a[q][k]);
            a[p][k] = c * x - s * y;
            a[q][k] = s * x + c * y;
        }
        for row in v.iter_mut() {
            let (x, y) = (row[p], row[q]);
            row[p] = c * x - s * y;
            row[q] = s * x + c * y;
        }
    }
    let i = (0..3).min_by(|&x, &y| a[x][x].total_cmp(&a[y][y])).unwrap_or(0);
    (a[i][i], einheit([v[0][i], v[1][i], v[2][i]]))
}

/// Eintrag für Dijkstra (kleinster Abstand zuerst)
#[derive(PartialEq)]
struct Offen(f64, u32);
impl Eq for Offen {}
impl Ord for Offen {
    fn cmp(&self, o: &Self) -> Ordering {
        o.0.total_cmp(&self.0).then(o.1.cmp(&self.1))
    }
}
impl PartialOrd for Offen {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}

fn wurzel(eltern: &mut [u32], mut x: u32) -> u32 {
    while eltern[x as usize] != x {
        let g = eltern[eltern[x as usize] as usize];
        eltern[x as usize] = g;
        x = g;
    }
    x
}

/// Dreht `n` um die Achse `a` (Einheitsvektor) um `w` (Bogenmaß)
fn drehen(n: V, a: V, w: f64) -> V {
    let (s, c) = w.sin_cos();
    add(add(mul(n, c), mul(kreuz(a, n), s)), mul(a, dot(a, n) * (1.0 - c)))
}

// ------------------------------------------------------------------ Suche

/// Ein Kandidat aus einer Abstandsstufe
#[derive(Debug, Clone)]
struct Kandidat {
    stufe: usize,
    t: f64,
    schnitt: Querschnitt,
}

/// Sucht die Engstelle zwischen dem Klickpunkt und dem Rest des Teils.
pub fn engstelle_suchen(m: &Modell, s: &Suche) -> Result<Fund, Fehler> {
    let teil = m.teile.get(s.teil).ok_or_else(|| fehler(format!("Teil {} gibt es nicht.", s.teil)))?;
    let ds = &teil.dreiecke;
    if s.dreieck >= ds.len() || s.punkt.iter().any(|x| !x.is_finite()) {
        return Err(fehler("Der Klick liegt auf keinem Dreieck des Teils."));
    }
    let punkte: Vec<V> = teil.positionen.iter().map(|p| p.map(f64::from)).collect();
    let karte = kantenkarte(ds);
    let (gruppe, _) = gruppen(ds, &karte, |_| true);
    let schale = gruppe[s.dreieck];
    let entartet = |t: [u32; 3]| t[0] == t[1] || t[1] == t[2] || t[0] == t[2];
    let st: Vec<u32> = (0..ds.len() as u32).filter(|&t| gruppe[t as usize] == schale && !entartet(ds[t as usize])).collect();
    if st.is_empty() {
        return Err(fehler("Der Klick liegt auf keinem Dreieck des Teils."));
    }

    // 1. Abstand über die Oberfläche: erst vom Klick aus, um den fernsten Punkt zu finden (dort
    //    ist sicher „der Rest“), dann von dort aus. So laufen die Schleifen quer zum Stück,
    //    egal wo man es anklickt.
    let mut kanten: Vec<(u32, u32)> = karte.iter().filter(|(k, ts)| k.0 != k.1 && gruppe[ts[0] as usize] == schale).map(|(k, _)| *k).collect();
    kanten.sort_unstable();
    let mut start = vec![0u32; punkte.len() + 1];
    for &(a, b) in &kanten {
        start[a as usize + 1] += 1;
        start[b as usize + 1] += 1;
    }
    for i in 0..punkte.len() {
        start[i + 1] += start[i];
    }
    let mut fuell = start.clone();
    let mut nachbar = vec![0u32; kanten.len() * 2];
    for &(a, b) in &kanten {
        nachbar[fuell[a as usize] as usize] = b;
        fuell[a as usize] += 1;
        nachbar[fuell[b as usize] as usize] = a;
        fuell[b as usize] += 1;
    }
    let abstaende = |quellen: &[(u32, f64)]| -> Vec<f64> {
        let mut g = vec![f64::INFINITY; punkte.len()];
        let mut haufen = BinaryHeap::new();
        for &(i, d) in quellen {
            if d < g[i as usize] {
                g[i as usize] = d;
                haufen.push(Offen(d, i));
            }
        }
        while let Some(Offen(d, i)) = haufen.pop() {
            if d > g[i as usize] {
                continue;
            }
            for &j in &nachbar[start[i as usize] as usize..start[i as usize + 1] as usize] {
                let e = d + laenge(sub(punkte[j as usize], punkte[i as usize]));
                if e < g[j as usize] {
                    g[j as usize] = e;
                    haufen.push(Offen(e, j));
                }
            }
        }
        g
    };
    let vom_klick = abstaende(&ds[s.dreieck].map(|i| (i, laenge(sub(punkte[i as usize], s.punkt)))));
    let fern = st
        .iter()
        .flat_map(|&t| ds[t as usize])
        .filter(|&i| vom_klick[i as usize].is_finite())
        .max_by(|&a, &b| vom_klick[a as usize].total_cmp(&vom_klick[b as usize]))
        .unwrap_or(ds[s.dreieck][0]);
    let g = abstaende(&[(fern, 0.0)]);
    let g_klick = ds[s.dreieck].iter().map(|&i| g[i as usize]).fold(f64::INFINITY, f64::min);
    if !(g_klick > 0.0 && g_klick.is_finite()) {
        return Err(fehler("Das Teil ist zu klein für einen Engstellen-Schnitt."));
    }

    // Nachbardreiecke und Richtung des Abstands je Dreieck
    let mut nachbarn = vec![[u32::MAX; 3]; ds.len()];
    let mut richtung = vec![[0.0; 3]; ds.len()];
    for &t in &st {
        let d = ds[t as usize];
        for j in 0..3 {
            if let Some(&u) = karte[&ungerichtet(d[j], d[(j + 1) % 3])].iter().find(|&&u| u != t) {
                nachbarn[t as usize][j] = u;
            }
        }
        let (p0, p1, p2) = (punkte[d[0] as usize], punkte[d[1] as usize], punkte[d[2] as usize]);
        let (g0, g1, g2) = (g[d[0] as usize], g[d[1] as usize], g[d[2] as usize]);
        let nn = kreuz(sub(p1, p0), sub(p2, p0));
        let n2 = dot(nn, nn);
        if n2 > 1e-24 && g0.is_finite() && g1.is_finite() && g2.is_finite() {
            let gr = add(mul(kreuz(nn, sub(p0, p2)), g1 - g0), mul(kreuz(nn, sub(p1, p0)), g2 - g0));
            richtung[t as usize] = einheit(mul(gr, 1.0 / n2));
        }
    }

    // 2. + 3. Kandidaten, vom Klick weg: Rand des Stücks (Teil mit Abstand > t, in dem der Klick liegt)
    let schritt = g_klick / (STUFEN as f64 + 1.0);
    let mut eltern: Vec<u32> = (0..ds.len() as u32).collect();
    let mut im_stueck = vec![usize::MAX; punkte.len()];
    let mut kandidaten: Vec<Kandidat> = Vec::new();
    let debug = std::env::var_os("FW_ENGSTELLE").is_some();
    for k in 0..STUFEN {
        let t = g_klick - schritt * (k as f64 + 1.0);
        let drueber = |x: u32| ds[x as usize].iter().all(|&i| g[i as usize] > t);
        if !drueber(s.dreieck as u32) {
            continue;
        }
        for &x in &st {
            eltern[x as usize] = x;
        }
        for &x in &st {
            if !drueber(x) {
                continue;
            }
            for &y in &nachbarn[x as usize] {
                if y != u32::MAX && drueber(y) {
                    let (a, b) = (wurzel(&mut eltern, x), wurzel(&mut eltern, y));
                    if a != b {
                        eltern[a.max(b) as usize] = a.min(b);
                    }
                }
            }
        }
        let stueck = wurzel(&mut eltern, s.dreieck as u32);
        for &x in &st {
            if drueber(x) && wurzel(&mut eltern, x) == stueck {
                for &i in &ds[x as usize] {
                    im_stueck[i as usize] = k;
                }
            }
        }
        // Rand des Stücks: Strecken auf der Höhe t
        let (mut l, mut schwer, mut quad, mut grad) = (0.0, [0.0; 3], [[0.0; 3]; 3], [0.0; 3]);
        let mut strecken: Vec<(f64, V)> = Vec::new();
        for &x in &st {
            let d = ds[x as usize];
            let oben = d.map(|i| g[i as usize] > t);
            if oben[0] == oben[1] && oben[1] == oben[2] {
                continue;
            }
            if !(0..3).any(|j| oben[j] && im_stueck[d[j] as usize] == k) {
                continue;
            }
            let mut ende = Vec::with_capacity(2);
            for j in 0..3 {
                let (a, b) = (d[j] as usize, d[(j + 1) % 3] as usize);
                if oben[j] != oben[(j + 1) % 3] {
                    ende.push(add(punkte[a], mul(sub(punkte[b], punkte[a]), (t - g[a]) / (g[b] - g[a]))));
                }
            }
            if ende.len() != 2 {
                continue;
            }
            let w = laenge(sub(ende[1], ende[0]));
            if w <= 0.0 {
                continue;
            }
            strecken.push((w, richtung[x as usize]));
            l += w;
            for e in &ende {
                for i in 0..3 {
                    schwer[i] += e[i] * w / 2.0;
                    for j in 0..3 {
                        quad[i][j] += e[i] * e[j] * w / 2.0;
                    }
                }
            }
            grad = add(grad, mul(richtung[x as usize], w));
        }
        if strecken.len() < 6 || l <= 0.0 {
            continue;
        }
        let c = mul(schwer, 1.0 / l);
        let mut kov = [[0.0; 3]; 3];
        for i in 0..3 {
            for j in 0..3 {
                kov[i][j] = quad[i][j] - l * c[i] * c[j];
            }
        }
        let (lambda, mut n) = kleinster_eigenvektor(kov);
        if dot(n, grad) < 0.0 {
            n = mul(n, -1.0); // zum Stück hin
        }
        // Wie sehr läuft der Abstand quer zur Schleife (umrundet sie das Stück)?
        let quer = strecken.iter().map(|(w, r)| w * dot(*r, n)).sum::<f64>() / l;
        let radius = l / std::f64::consts::TAU;
        let uneben = (lambda.max(0.0) / l).sqrt() / radius.max(1e-9);
        let gut = quer >= MIN_QUER && uneben <= MAX_UNEBEN;
        let schnitt = if gut { querschnitt(&punkte, ds, c, n) } else { None };
        if debug {
            eprintln!(
                "stufe {k:3} t {t:7.2} l {l:7.2} quer {quer:5.2} uneben {uneben:5.2} c {:?} n {:?} → {}",
                c.map(|x| (x * 10.0).round() / 10.0),
                n.map(|x| (x * 100.0).round() / 100.0),
                schnitt.as_ref().map(|q| format!("A {:.1} Ø {:.2}", q.flaeche, q.durchmesser)).unwrap_or("-".into())
            );
        }
        if let Some(q) = schnitt.filter(|q| q.flaeche > 0.0) {
            kandidaten.push(Kandidat { stufe: k, t: schritt * (k as f64 + 1.0), schnitt: q });
        }
    }
    let wahl = engstelle_waehlen(&kandidaten, schritt).ok_or_else(|| {
        fehler("Hier habe ich keine Engstelle gefunden. Klick auf das Stück, das ab soll, zum Beispiel aufs Ohr oder oben auf den Kopf.")
    })?;
    let gewaehlt = &kandidaten[wahl];
    if debug {
        eprintln!("gewählt: stufe {} A {:.1}", gewaehlt.stufe, gewaehlt.schnitt.flaeche);
    }

    // 5. Fein nachstellen
    let mut beste = nachstellen(&punkte, ds, &gewaehlt.schnitt);
    if dot(sub(s.punkt, beste.punkt), beste.normale) < 0.0 {
        beste.normale = mul(beste.normale, -1.0);
    }
    let r = beste.durchmesser / 2.0;
    Ok(Fund { spanne: (4.0 * r).clamp(5.0, 40.0), schnitt: beste })
}

/// Wählt aus den Kandidaten (vom Klick weg geordnet) die Engstelle
fn engstelle_waehlen(k: &[Kandidat], stufe: f64) -> Option<usize> {
    let r = |i: usize| k[i].schnitt.durchmesser / 2.0;
    let a_ = |i: usize| k[i].schnitt.flaeche;
    for e in 0..k.len().saturating_sub(1) {
        // Wo wird der Querschnitt sprunghaft größer? Dort sitzt das Stück am Rest.
        let luecke = k[e + 1].stufe > k[e].stufe + 1;
        let sprung = if luecke {
            a_(e + 1) >= SPRUNG * a_(e)
        } else {
            // sonst wächst er höchstens so schnell, wie man auf der Oberfläche vorankommt
            r(e + 1) - r(e) > (k[e + 1].t - k[e].t) + 0.5 * stufe
        };
        // Nur ein eigenes Stück zählt, keine flache Kuppe
        if !sprung || k[e].t < MIN_LAENGE * k[e].schnitt.durchmesser {
            continue;
        }
        // Abschnitt ohne Lücke bis zum Sprung
        let mut a = e;
        while a > 0 && k[a - 1].stufe + 1 == k[a].stufe {
            a -= 1;
        }
        let i_min = (a..=e).min_by(|&x, &y| a_(x).total_cmp(&a_(y)))?;
        let a_min = a_(i_min);
        // War davor etwas deutlich dicker (Kopf, Blüte, Ohrmitte)? Dann direkt danach schneiden.
        let dick = (0..i_min).max_by(|&x, &y| a_(x).total_cmp(&a_(y)));
        return match dick {
            Some(d) if a_(d) >= DICKER * a_min => (d.max(a)..=i_min).find(|&i| a_(i) <= 1.1 * a_min),
            // kein Hals: am Ansatz schneiden
            _ => Some(e),
        };
    }
    None
}

/// Stellt die Ebene fein nach: etwas kippen und schieben, bis der Querschnitt am kleinsten ist
fn nachstellen(punkte: &[V], ds: &[[u32; 3]], start: &Querschnitt) -> Querschnitt {
    let r0 = (start.durchmesser / 2.0).max(0.5);
    let n0 = start.normale;
    let (u, v) = basis(n0);
    let max_kipp = 45f64.to_radians();
    let max_schub = 0.5 * r0;
    let mut beste = start.clone();
    let mut zustand = (0.0f64, 0.0f64, 0.0f64); // kippen um u, kippen um v, schieben
    let mut schritt = (8f64.to_radians(), 8f64.to_radians(), 0.25 * r0);
    let ebene = |z: (f64, f64, f64), mitte: V| -> (V, V) {
        let n = einheit(drehen(drehen(n0, u, z.0), v, z.1));
        (add(mitte, mul(n, z.2)), n)
    };
    let mitte0 = start.punkt;
    for _ in 0..8 {
        let mut besser = false;
        for d in 0..3 {
            for vz in [1.0, -1.0] {
                let mut z = zustand;
                match d {
                    0 => z.0 += vz * schritt.0,
                    1 => z.1 += vz * schritt.1,
                    _ => z.2 += vz * schritt.2,
                }
                if z.0.abs() > max_kipp || z.1.abs() > max_kipp || z.2.abs() > max_schub {
                    continue;
                }
                // Mitte mitführen: Schnittpunkt der Achse durch die bisherige Mitte
                let (c, n) = ebene(z, mitte0);
                let mitte = add(beste.punkt, mul(n, dot(sub(c, beste.punkt), n)));
                if let Some(q) = querschnitt(punkte, ds, mitte, n) {
                    if q.flaeche > 0.0 && q.flaeche < beste.flaeche * 0.995 && q.flaeche > 0.3 * start.flaeche {
                        beste = q;
                        zustand = z;
                        besser = true;
                    }
                }
            }
        }
        if !besser {
            schritt = (schritt.0 / 2.0, schritt.1 / 2.0, schritt.2 / 2.0);
        }
    }
    beste
}

#[cfg(test)]
pub(crate) mod formen {
    //! Testformen aus Abstandsfeldern (Marching Tetrahedra): geschlossen und verschweißt.
    use super::*;
    use crate::Teil;

    pub fn kugel(p: V, m: V, r: f64) -> f64 {
        laenge(sub(p, m)) - r
    }
    pub fn kapsel(p: V, a: V, b: V, r: f64) -> f64 {
        let ab = sub(b, a);
        let t = (dot(sub(p, a), ab) / dot(ab, ab)).clamp(0.0, 1.0);
        laenge(sub(p, add(a, mul(ab, t)))) - r
    }
    pub fn ellipsoid(p: V, m: V, r: V) -> f64 {
        let q = sub(p, m);
        let k0 = laenge([q[0] / r[0], q[1] / r[1], q[2] / r[2]]);
        let k1 = laenge([q[0] / (r[0] * r[0]), q[1] / (r[1] * r[1]), q[2] / (r[2] * r[2])]);
        if k1 < 1e-12 { -r[0].min(r[1]).min(r[2]) } else { k0 * (k0 - 1.0) / k1 }
    }
    pub fn kasten(p: V, m: V, halb: V, rund: f64) -> f64 {
        let q = sub(p, m);
        let d = [q[0].abs() - halb[0] + rund, q[1].abs() - halb[1] + rund, q[2].abs() - halb[2] + rund];
        laenge([d[0].max(0.0), d[1].max(0.0), d[2].max(0.0)]) + d[0].max(d[1]).max(d[2]).min(0.0) - rund
    }
    /// Zylinder mit senkrechter Achse von z0 bis z1
    pub fn zylinder(p: V, m: [f64; 2], r: f64, z0: f64, z1: f64) -> f64 {
        let d = [((p[0] - m[0]).powi(2) + (p[1] - m[1]).powi(2)).sqrt() - r, (p[2] - (z0 + z1) / 2.0).abs() - (z1 - z0) / 2.0];
        d[0].max(d[1]).min(0.0) + laenge([d[0].max(0.0), d[1].max(0.0), 0.0])
    }
    /// Kegel mit runden Enden (Radius r1 bei a, r2 bei b)
    pub fn rundkegel(p: V, a: V, b: V, r1: f64, r2: f64) -> f64 {
        let ba = sub(b, a);
        let l2 = dot(ba, ba);
        let rr = r1 - r2;
        let a2 = l2 - rr * rr;
        let il2 = 1.0 / l2;
        let pa = sub(p, a);
        let y = dot(pa, ba);
        let z = y - l2;
        let x = sub(mul(pa, l2), mul(ba, y));
        let x2 = dot(x, x);
        let y2 = y * y * l2;
        let z2 = z * z * l2;
        let k = rr.signum() * rr * rr * x2;
        if z.signum() * a2 * z2 > k {
            return (x2 + z2).sqrt() * il2 - r2;
        }
        if y.signum() * a2 * y2 < k {
            return (x2 + y2).sqrt() * il2 - r1;
        }
        ((x2 * a2 * il2).sqrt() + y * rr) * il2 - r1
    }
    /// Weiche Vereinigung
    pub fn smin(a: f64, b: f64, k: f64) -> f64 {
        let h = (k - (a - b).abs()).max(0.0) / k;
        a.min(b) - h * h * k / 4.0
    }

    /// Netz der Fläche f = 0 (innen f < 0) im Kasten lo..hi mit Rasterweite h
    pub fn aus_feld(name: &str, f: impl Fn(V) -> f64, lo: V, hi: V, h: f64) -> Teil {
        // Raster leicht versetzt, damit keine Rasterpunkte genau auf runden Flächen liegen
        let lo = [lo[0] + 0.0137 * h, lo[1] + 0.0291 * h, lo[2] + 0.0173 * h];
        let n = [0, 1, 2].map(|i| ((hi[i] - lo[i]) / h).ceil() as usize + 1);
        let id = |i: usize, j: usize, k: usize| (i + n[0] * (j + n[1] * k)) as u32;
        let ort = |x: u32| {
            let x = x as usize;
            let (i, j, k) = (x % n[0], (x / n[0]) % n[1], x / (n[0] * n[1]));
            [lo[0] + i as f64 * h, lo[1] + j as f64 * h, lo[2] + k as f64 * h]
        };
        let mut w = vec![0.0; n[0] * n[1] * n[2]];
        for (x, wx) in w.iter_mut().enumerate() {
            let v = f(ort(x as u32));
            *wx = if v.abs() < 1e-4 * h { 1e-4 * h } else { v };
        }
        let mut positionen: Vec<[f32; 3]> = Vec::new();
        let mut punkte: Vec<V> = Vec::new();
        let mut auf: HashMap<(u32, u32), u32> = HashMap::new();
        let mut dreiecke: Vec<[u32; 3]> = Vec::new();
        const TETS: [[usize; 4]; 6] = [[0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6], [0, 5, 1, 6]];
        for k in 0..n[2] - 1 {
            for j in 0..n[1] - 1 {
                for i in 0..n[0] - 1 {
                    let ecke = [
                        id(i, j, k),
                        id(i + 1, j, k),
                        id(i + 1, j + 1, k),
                        id(i, j + 1, k),
                        id(i, j, k + 1),
                        id(i + 1, j, k + 1),
                        id(i + 1, j + 1, k + 1),
                        id(i, j + 1, k + 1),
                    ];
                    for tet in TETS {
                        let v = tet.map(|x| ecke[x]);
                        let innen: Vec<u32> = v.iter().copied().filter(|&x| w[x as usize] < 0.0).collect();
                        let aussen: Vec<u32> = v.iter().copied().filter(|&x| w[x as usize] >= 0.0).collect();
                        if innen.is_empty() || aussen.is_empty() {
                            continue;
                        }
                        let mut kp = |a: u32, b: u32| -> u32 {
                            *auf.entry(ungerichtet(a, b)).or_insert_with(|| {
                                let (e0, e1) = ungerichtet(a, b);
                                let (w0, w1) = (w[e0 as usize], w[e1 as usize]);
                                let (p0, p1) = (ort(e0), ort(e1));
                                let p = add(p0, mul(sub(p1, p0), w0 / (w0 - w1)));
                                punkte.push(p);
                                positionen.push(p.map(|x| x as f32));
                                (punkte.len() - 1) as u32
                            })
                        };
                        let neu: Vec<[u32; 3]> = match innen.len() {
                            1 => vec![[kp(innen[0], aussen[0]), kp(innen[0], aussen[1]), kp(innen[0], aussen[2])]],
                            3 => vec![[kp(aussen[0], innen[0]), kp(aussen[0], innen[1]), kp(aussen[0], innen[2])]],
                            _ => {
                                let (a, b, c, d) = (kp(innen[0], aussen[0]), kp(innen[0], aussen[1]), kp(innen[1], aussen[1]), kp(innen[1], aussen[0]));
                                vec![[a, b, c], [a, c, d]]
                            }
                        };
                        let mi = innen.iter().fold([0.0; 3], |s, &x| add(s, ort(x)));
                        let ma = aussen.iter().fold([0.0; 3], |s, &x| add(s, ort(x)));
                        let raus = sub(mul(ma, 1.0 / aussen.len() as f64), mul(mi, 1.0 / innen.len() as f64));
                        for t in neu {
                            if t[0] == t[1] || t[1] == t[2] || t[0] == t[2] {
                                continue;
                            }
                            let nn = kreuz(sub(punkte[t[1] as usize], punkte[t[0] as usize]), sub(punkte[t[2] as usize], punkte[t[0] as usize]));
                            dreiecke.push(if dot(nn, raus) < 0.0 { [t[0], t[2], t[1]] } else { t });
                        }
                    }
                }
            }
        }
        let zahl = dreiecke.len();
        Teil {
            name: name.into(),
            objekt: name.into(),
            positionen,
            dreiecke,
            filament: vec![1; zahl],
            grund: 1,
            bemalung: vec![None; zahl],
            ..Default::default()
        }
    }

    /// Binäre STL (für Handtests im Programm)
    pub fn stl(t: &Teil) -> Vec<u8> {
        let mut d = vec![0u8; 80];
        d.extend((t.dreiecke.len() as u32).to_le_bytes());
        for tri in &t.dreiecke {
            d.extend([0u8; 12]);
            for &i in tri {
                for x in t.positionen[i as usize] {
                    d.extend(x.to_le_bytes());
                }
            }
            d.extend([0u8; 2]);
        }
        d
    }

    /// Figur: Rumpf, Hals, Kopf mit zwei Hasenohren, zwei Arme
    pub fn figur(h: f64) -> Teil {
        let f = |p: V| {
            let rumpf = kasten(p, [0.0, 0.0, 19.0], [11.0, 7.0, 17.0], 3.0);
            let hals = kapsel(p, [0.0, 0.0, 34.0], [0.0, 0.0, 46.0], 4.0);
            let kopf = kugel(p, [0.0, 0.0, 54.0], 9.0);
            let ohren = ellipsoid(p, [4.5, 0.0, 67.0], [2.4, 1.6, 7.5]).min(ellipsoid(p, [-4.5, 0.0, 67.0], [2.4, 1.6, 7.5]));
            let arme = kapsel(p, [9.0, 0.0, 30.0], [21.0, 0.0, 16.0], 3.0).min(kapsel(p, [-9.0, 0.0, 30.0], [-21.0, 0.0, 16.0], 3.0));
            smin(smin(smin(smin(rumpf, hals, 2.0), kopf, 2.0), ohren, 1.0), arme, 1.5)
        };
        aus_feld("Figur", f, [-27.0, -12.0, 0.5], [27.0, 12.0, 77.0], h)
    }

    /// Blume: Sockel, langer dünner Stiel, flache Blüte
    pub fn blume(h: f64) -> Teil {
        let f = |p: V| {
            let sockel = zylinder(p, [0.0, 0.0], 14.0, 1.0, 6.0);
            let stiel = kapsel(p, [0.0, 0.0, 4.0], [0.0, 0.0, 40.0], 1.8);
            let bluete = smin(ellipsoid(p, [0.0, 0.0, 43.0], [11.0, 11.0, 3.5]), kugel(p, [0.0, 0.0, 45.5], 3.5), 1.0);
            smin(smin(sockel, stiel, 1.5), bluete, 1.5)
        };
        aus_feld("Blume", f, [-16.0, -16.0, 0.0], [16.0, 16.0, 51.0], h)
    }

    /// Kopf mit spitzem Ohr (Kegel, kein Hals)
    pub fn kegelohr(h: f64) -> Teil {
        let f = |p: V| {
            let kopf = kugel(p, [0.0, 0.0, 15.0], 13.0);
            let ohr = rundkegel(p, [5.0, 0.0, 24.0], [12.0, 0.0, 38.0], 5.0, 0.8);
            smin(kopf, ohr, 1.0)
        };
        aus_feld("Kopf", f, [-15.0, -15.0, 1.0], [16.0, 15.0, 41.0], h)
    }
}

#[cfg(test)]
mod tests {
    use super::formen::*;
    use super::*;
    use crate::schneiden::{an_ebene_schneiden, Auftrag};
    use crate::teilen::tests::{modell, pruefen};
    use crate::teilen::STIFT_SPIEL;
    use crate::verfeinern;

    fn suchen(t: &crate::Teil, klick: V) -> Result<Fund, Fehler> {
        // nächstes Dreieck zum Klickpunkt (Schwerpunkt)
        let p: Vec<V> = t.positionen.iter().map(|x| x.map(f64::from)).collect();
        let d = (0..t.dreiecke.len())
            .min_by(|&a, &b| {
                let m = |i: usize| mul(add(add(p[t.dreiecke[i][0] as usize], p[t.dreiecke[i][1] as usize]), p[t.dreiecke[i][2] as usize]), 1.0 / 3.0);
                laenge(sub(m(a), klick)).total_cmp(&laenge(sub(m(b), klick)))
            })
            .unwrap();
        let m = modell(t.clone());
        engstelle_suchen(&m, &Suche { teil: 0, dreieck: d, punkt: klick })
    }

    fn volumen(t: &crate::Teil) -> f64 {
        let p: Vec<V> = t.positionen.iter().map(|x| x.map(f64::from)).collect();
        verfeinern::volumen(&p, &t.dreiecke)
    }

    #[test]
    fn eigenvektor() {
        let (l, v) = kleinster_eigenvektor([[4.0, 1.0, 0.0], [1.0, 3.0, 0.0], [0.0, 0.0, 0.5]]);
        assert!((l - 0.5).abs() < 1e-9 && v[2].abs() > 0.999, "{l} {v:?}");
        let (l, v) = kleinster_eigenvektor([[2.0, 1.0, 1.0], [1.0, 2.0, 1.0], [1.0, 1.0, 2.0]]);
        assert!((l - 1.0).abs() < 1e-9 && dot(v, [1.0, 1.0, 1.0]).abs() < 1e-6, "{l} {v:?}");
    }

    #[test]
    fn formen_sind_dicht() {
        for t in [figur(1.0), blume(0.8), kegelohr(1.0)] {
            assert_eq!(verfeinern::offene_kanten(&t.dreiecke), 0, "{}", t.name);
            assert!(volumen(&t) > 0.0, "{}", t.name);
        }
    }

    #[test]
    fn kopf_ab_am_hals() {
        let t = figur(1.0);
        // Klick vorn ins Gesicht
        let f = suchen(&t, [0.0, -9.0, 54.0]).unwrap();
        let q = &f.schnitt;
        eprintln!("Kopf: {:?} {:?} A {:.1}", q.punkt, q.normale, q.flaeche);
        assert!(q.punkt[2] > 37.0 && q.punkt[2] < 46.5, "{:?}", q.punkt);
        assert!(q.normale[2] > 0.9, "{:?}", q.normale);
        assert!(q.flaeche > 30.0 && q.flaeche < 80.0, "{}", q.flaeche);
        // Klick oben zwischen die Ohren
        let f = suchen(&t, [0.0, 0.0, 63.0]).unwrap();
        assert!(f.schnitt.punkt[2] > 37.0 && f.schnitt.punkt[2] < 46.5, "{:?}", f.schnitt.punkt);
    }

    #[test]
    fn ohr_ab() {
        let t = figur(0.8);
        let f = suchen(&t, [4.5, 0.0, 74.4]).unwrap();
        let q = &f.schnitt;
        eprintln!("Ohr: {:?} {:?} A {:.1}", q.punkt, q.normale, q.flaeche);
        assert!(q.punkt[2] > 58.0 && q.punkt[2] < 66.0, "{:?}", q.punkt);
        assert!(q.flaeche < 20.0, "{}", q.flaeche);
        assert!(q.normale[2] > 0.7, "{:?}", q.normale);
    }

    #[test]
    fn bluete_ab_am_stiel() {
        let t = blume(0.6);
        let f = suchen(&t, [0.0, 0.0, 49.0]).unwrap();
        let q = &f.schnitt;
        eprintln!("Blüte: {:?} {:?} A {:.1}", q.punkt, q.normale, q.flaeche);
        assert!(q.punkt[2] > 28.0 && q.punkt[2] < 40.5, "{:?}", q.punkt);
        assert!(q.flaeche < 16.0, "{}", q.flaeche);
    }

    #[test]
    fn kegelohr_am_ansatz() {
        let t = kegelohr(0.8);
        let f = suchen(&t, [12.3, 0.0, 38.6]).unwrap();
        let q = &f.schnitt;
        eprintln!("Kegelohr: {:?} {:?} A {:.1}", q.punkt, q.normale, q.flaeche);
        // Ansatz am Kopf: zwischen z ≈ 24 und 31
        assert!(q.punkt[2] > 23.0 && q.punkt[2] < 32.0, "{:?}", q.punkt);
    }

    #[test]
    fn kopf_abschneiden_nur_am_hals() {
        let t = figur(1.0);
        let f = suchen(&t, [0.0, -9.0, 54.0]).unwrap();
        let m = modell(t);
        let a = Auftrag { teil: 0, punkt: f.schnitt.punkt, normale: f.schnitt.normale, stifte: true, spiel: STIFT_SPIEL, nur_hier: true };
        let (neu, b) = an_ebene_schneiden(&m, &a).unwrap();
        pruefen(&neu);
        assert_eq!(b.flaechen, 1);
        assert_eq!(b.stifte, 1);
        let v0 = volumen(&m.teile[0]);
        let summe: f64 = neu.teile.iter().filter(|t| !t.name.contains("Stift")).map(volumen).sum();
        assert!((summe - v0).abs() < 0.01 * v0, "{summe} {v0}");
    }

    /// Teil `k` (wahlweise umgedreht) mit ins Teil `t` legen
    fn dazu(t: &mut crate::Teil, k: &crate::Teil) {
        let basis = t.positionen.len() as u32;
        t.positionen.extend(&k.positionen);
        for d in &k.dreiecke {
            t.dreiecke.push(d.map(|i| i + basis));
            t.filament.push(2);
            t.bemalung.push(None);
        }
    }

    #[test]
    fn nur_eine_von_zwei_saeulen() {
        let f = |p: V| {
            let sockel = kasten(p, [0.0, 0.0, 3.0], [20.0, 8.0, 3.0], 1.0);
            let a = zylinder(p, [-10.0, 0.0], 5.0, 2.0, 30.0);
            let b = zylinder(p, [10.0, 0.0], 5.0, 2.0, 30.0);
            smin(sockel, a.min(b), 1.0)
        };
        let t = aus_feld("Säulen", f, [-22.0, -10.0, -1.0], [22.0, 10.0, 32.0], 1.0);
        let m = modell(t);
        let v0 = volumen(&m.teile[0]);
        let a = Auftrag { teil: 0, punkt: [-10.0, 0.0, 20.3], normale: [0.0, 0.0, 1.0], stifte: false, spiel: STIFT_SPIEL, nur_hier: true };
        let (neu, b) = an_ebene_schneiden(&m, &a).unwrap();
        pruefen(&neu);
        assert_eq!(b.flaechen, 1);
        let stuecke: Vec<&crate::Teil> = neu.teile.iter().filter(|t| !t.name.contains("Stift")).collect();
        assert_eq!(stuecke.len(), 2);
        // Säule B ist ganz geblieben: das große Stück reicht bis oben
        let hoch = |t: &crate::Teil| t.positionen.iter().filter(|p| p[0] > 0.0).map(|p| p[2]).fold(f32::MIN, f32::max);
        assert!(hoch(stuecke[0]) > 29.0);
        let summe: f64 = stuecke.iter().map(|t| volumen(t)).sum();
        assert!((summe - v0).abs() < 0.005 * v0, "{summe} {v0}");
        // Zum Vergleich ohne „nur hier“: beide Säulen werden geschnitten
        let (neu, b) = an_ebene_schneiden(&m, &Auftrag { nur_hier: false, ..a }).unwrap();
        assert_eq!(b.flaechen, 2);
        assert_eq!(neu.teile.iter().filter(|t| !t.name.contains("Stift")).count(), 3);
    }

    #[test]
    fn henkel_laesst_sich_nicht_an_einer_stelle_abtrennen() {
        let f = |p: V| {
            let q = (p[0] * p[0] + p[1] * p[1]).sqrt() - 10.0;
            (q * q + (p[2] - 5.0) * (p[2] - 5.0)).sqrt() - 3.0
        };
        let t = aus_feld("Ring", f, [-14.0, -14.0, 1.0], [14.0, 14.0, 9.0], 0.8);
        let m = modell(t);
        let a = Auftrag { teil: 0, punkt: [10.0, 0.0, 5.0], normale: [0.0, 1.0, 0.0], stifte: false, spiel: STIFT_SPIEL, nur_hier: true };
        let e = an_ebene_schneiden(&m, &a).unwrap_err();
        assert!(format!("{e}").contains("hängt auch an anderer Stelle"), "{e}");
    }

    #[test]
    fn auge_geht_mit_dem_kopf() {
        let mut t = figur(1.0);
        let auge = aus_feld("Auge", |p| kugel(p, [0.0, -5.0, 55.0], 2.5), [-4.0, -9.0, 51.0], [4.0, -1.0, 59.0], 0.7);
        dazu(&mut t, &auge);
        let f = suchen(&t, [0.0, -9.0, 50.0]).unwrap();
        let m = modell(t);
        let a = Auftrag { teil: 0, punkt: f.schnitt.punkt, normale: f.schnitt.normale, stifte: true, spiel: STIFT_SPIEL, nur_hier: true };
        let (neu, _) = an_ebene_schneiden(&m, &a).unwrap();
        pruefen(&neu);
        let stuecke: Vec<&crate::Teil> = neu.teile.iter().filter(|t| !t.name.contains("Stift")).collect();
        assert_eq!(stuecke.len(), 2);
        let kopf = stuecke.iter().find(|t| t.positionen.iter().any(|p| p[2] > 70.0)).unwrap();
        assert!(kopf.filament.contains(&2), "das Auge muss beim Kopf sein");
    }

    /// Testformen als STL schreiben: FW_FORMEN=ordner cargo test formen_als_stl -- --ignored
    #[test]
    #[ignore]
    fn formen_als_stl() {
        let ordner = std::path::PathBuf::from(std::env::var("FW_FORMEN").expect("FW_FORMEN fehlt"));
        for (name, t) in [("figur", figur(0.6)), ("blume", blume(0.5)), ("kegelohr", kegelohr(0.6))] {
            std::fs::write(ordner.join(format!("{name}.stl")), stl(&t)).unwrap();
        }
    }

    #[test]
    fn grosses_netz_geht_schnell() {
        let t = figur(0.4);
        let zahl = t.dreiecke.len();
        let start = std::time::Instant::now();
        let f = suchen(&t, [4.5, 0.0, 74.4]).unwrap();
        let dauer = start.elapsed();
        eprintln!("{zahl} Dreiecke: {dauer:?}, Ohr bei z = {:.1}", f.schnitt.punkt[2]);
        assert!(f.schnitt.punkt[2] > 58.0 && f.schnitt.punkt[2] < 66.0);
    }
}
