//! Eigene Schnitte (Schritt 3c): ein Teil an einer Ebene durchschneiden.
//!
//! Ablauf:
//! 1. Bemalung in echte Dreiecke umrechnen ([`crate::verfeinern`]).
//! 2. Jedes Dreieck, das die Ebene kreuzt, an ihr aufteilen ([`zerlegen`]). Die neuen
//!    Punkte liegen genau auf der Ebene und gehören beiden Seiten.
//! 3. Die Schnittkanten zu Schleifen verbinden und die Schnittfläche eben schließen
//!    (Delaunay; Löcher, z. B. bei hohlen Teilen, bleiben frei). Jeder Körper des Teils
//!    bekommt seine eigene Schnittfläche, so stören sich überlappende Körper nicht.
//! 4. Wo Platz und Material reichen, kommen Löcher für Stifte in beide Seiten, bei
//!    großen Flächen zwei, damit sich die Stücke nicht gegeneinander verdrehen.
//! 5. Jede Seite in zusammenhängende Stücke zerlegen; jedes wird ein eigenes Teil.

use std::collections::{HashMap, HashSet};

use crate::teilen::{
    add, alle_gruppen, dot, dot2, einheit, fehler, im_vieleck, ja, kantenkarte, kreuz, laenge, lochwand, materialtiefe, mul, orient, standard_spiel,
    sub, sub2, teil_bauen, triangulieren_alle, umgedreht, ungerichtet, zylinder, STIFT_DURCHMESSER, STIFT_FASE, STIFT_SEGMENTE, STIFT_TIEFE, STIFT_WAND, V,
};
use crate::verfeinern::{self, Netz};
use crate::{Fehler, Modell, Teil};

/// Zwei Stifte je Schnittfläche erst ab diesem Abstand zwischen ihnen (mm)
const ZWEI_STIFTE_AB: f64 = 14.0;
/// Stücke, die weniger als das über die Ebene ragen, fallen weg (mm)
const MIN_STUECK: f64 = 0.02;

/// Was die Oberfläche zum Schneiden schickt. Die Ebene in Koordinaten des Teils.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
pub struct Auftrag {
    /// Nummer des Teils
    pub teil: usize,
    /// Ein Punkt der Ebene (mm)
    pub punkt: [f64; 3],
    /// Normale der Ebene; sie zeigt zur Seite „oben“
    pub normale: [f64; 3],
    /// Löcher und Stifte zum Zusammenstecken
    #[serde(default = "ja")]
    pub stifte: bool,
    /// Spiel des Stifts im Loch je Seite (mm)
    #[serde(default = "standard_spiel")]
    pub spiel: f64,
    /// Nur an der Schleife um `punkt` trennen (Engstellen-Schnitt); alles andere, was die
    /// Ebene trifft, bleibt ganz
    #[serde(default)]
    pub nur_hier: bool,
}

/// Ein Stück nach dem Schneiden
#[derive(Debug, Clone, serde::Serialize)]
pub struct Stueck {
    /// Nummer des Teils im neuen Modell
    pub teil: usize,
    /// 0 = unter der Ebene (gegen die Normale), 1 = darüber, 2 = Stift
    pub seite: u8,
    pub farbe: u8,
    /// mm³
    pub volumen: f64,
    pub stift: bool,
}

#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct Bericht {
    pub stuecke: Vec<Stueck>,
    /// Zahl der Schnittflächen
    pub flaechen: usize,
    pub stifte: usize,
    pub hinweise: Vec<String>,
}

// ------------------------------------------------------------------ Zerlegen

/// Ein Netz, an der Nullstelle eines Werts je Punkt aufgeteilt.
pub(crate) struct Zerlegt {
    pub punkte: Vec<V>,
    pub dreiecke: Vec<[u32; 3]>,
    pub farbe: Vec<u8>,
    /// je Dreieck: liegt auf der Seite mit positivem Wert
    pub oben: Vec<bool>,
    /// Schnittschleifen; die untere Seite liegt links (von außen gesehen)
    pub schleifen: Vec<Vec<u32>>,
    /// Farbe an jeder Schleifenkante (gerichtet wie in der Schleife)
    pub kantenfarbe: HashMap<(u32, u32), u8>,
    /// Neuer Punkt → Kante des ursprünglichen Netzes, auf der er liegt
    pub auf_kante: HashMap<u32, (u32, u32)>,
    /// Schnittkanten, die sich nicht zu Schleifen schließen (Netz dort offen)
    pub offen: usize,
}

/// Teilt jedes Dreieck, dessen Ecken verschiedene Vorzeichen in `wert` haben.
/// Kein Wert darf 0 sein (die Ebene vorher etwas verschieben).
pub(crate) fn zerlegen(netz: &Netz, wert: &[f64]) -> Result<Zerlegt, Fehler> {
    zerlegen_mit(netz, wert, None)
}

/// Wie [`zerlegen`]; `nullstelle(a, b, wa, wb)` liefert, wo zwischen a und b der Wert 0 ist
/// (Anteil 0…1), wenn er dort nicht linear verläuft. None = linear.
#[allow(clippy::type_complexity)]
pub(crate) fn zerlegen_mit(netz: &Netz, wert: &[f64], nullstelle: Option<&dyn Fn(V, V, f64, f64) -> f64>) -> Result<Zerlegt, Fehler> {
    let mut z = Zerlegt {
        punkte: netz.punkte.clone(),
        dreiecke: Vec::with_capacity(netz.dreiecke.len() + 64),
        farbe: Vec::with_capacity(netz.dreiecke.len() + 64),
        oben: Vec::with_capacity(netz.dreiecke.len() + 64),
        schleifen: Vec::new(),
        kantenfarbe: HashMap::new(),
        auf_kante: HashMap::new(),
        offen: 0,
    };
    let mut schnitt: HashMap<(u32, u32), u32> = HashMap::new();
    let mut naechster: HashMap<u32, u32> = HashMap::new();
    let mut verzweigt = false;
    for (t, &f) in netz.dreiecke.iter().zip(&netz.farbe) {
        let s = t.map(|i| wert[i as usize] > 0.0);
        if s[0] == s[1] && s[1] == s[2] {
            z.dreiecke.push(*t);
            z.farbe.push(f);
            z.oben.push(s[0]);
            continue;
        }
        // Die einzelne Ecke nach vorn
        let r = if s[1] == s[2] {
            0
        } else if s[0] == s[2] {
            1
        } else {
            2
        };
        let (i, j, k) = (t[r], t[(r + 1) % 3], t[(r + 2) % 3]);
        let mut punkt_auf = |a: u32, b: u32| -> u32 {
            let e = ungerichtet(a, b);
            *schnitt.entry(e).or_insert_with(|| {
                // immer von der kleineren Nummer aus rechnen, damit es überall gleich herauskommt
                let (pa, pb) = (z.punkte[e.0 as usize], z.punkte[e.1 as usize]);
                let (wa, wb) = (wert[e.0 as usize], wert[e.1 as usize]);
                let t = match nullstelle {
                    Some(f) => f(pa, pb, wa, wb),
                    None => wa / (wa - wb),
                };
                z.punkte.push(add(pa, mul(sub(pb, pa), t)));
                let neu = (z.punkte.len() - 1) as u32;
                z.auf_kante.insert(neu, e);
                neu
            })
        };
        let p = punkt_auf(i, j);
        let q = punkt_auf(i, k);
        let einzeln_oben = s[r];
        for (d, o) in [([i, p, q], einzeln_oben), ([p, j, k], !einzeln_oben), ([p, k, q], !einzeln_oben)] {
            z.dreiecke.push(d);
            z.farbe.push(f);
            z.oben.push(o);
        }
        // Randkante der unteren Seite (die untere Seite liegt links von ihr)
        let (von, nach) = if einzeln_oben { (q, p) } else { (p, q) };
        if naechster.insert(von, nach).is_some() {
            verzweigt = true;
        }
        z.kantenfarbe.insert((von, nach), f);
    }
    if verzweigt {
        return Err(fehler("Das Netz ist an der Schnittstelle verzweigt (mehr als zwei Flächen an einer Kante), dort lässt sich nicht sauber schneiden."));
    }
    let mut starts: Vec<u32> = naechster.keys().copied().collect();
    starts.sort_unstable();
    let mut besucht: HashSet<u32> = HashSet::new();
    for &s0 in &starts {
        if besucht.contains(&s0) {
            continue;
        }
        let mut schleife = vec![s0];
        besucht.insert(s0);
        let mut v = s0;
        let geschlossen = loop {
            match naechster.get(&v) {
                Some(&w) if w == s0 => break true,
                Some(&w) if besucht.insert(w) => {
                    schleife.push(w);
                    v = w;
                }
                _ => break false,
            }
        };
        if geschlossen && schleife.len() >= 3 {
            z.schleifen.push(schleife);
        } else {
            z.offen += 1;
        }
    }
    Ok(z)
}

// ------------------------------------------------------------------ Überkreuzte Schnittränder

/// Mehr Randpunkte füllt [`nachsichtig_fuellen`] nicht (die Rechenzeit wächst mit dem Quadrat)
const NACHSICHTIG_MAX: usize = 4000;

/// Füllt Schnittränder, die sich selbst oder einander überkreuzen. Eine saubere Zerlegung in
/// der Ebene gibt es dann nicht. Hier zählt nur, dass jede Randkante genau einmal benutzt wird
/// und das Stück damit dicht ist: Es werden Ohren abgeschnitten (möglichst solche, in denen
/// kein anderer Punkt liegt), an den Überkreuzungen bleiben winzige Falten. Löcher hängen über
/// eine doppelt benutzte Brücke am Außenrand. Alle Dreiecke laufen in Richtung ihrer Schleife.
fn nachsichtig_fuellen(raender: &[Vec<[f64; 2]>]) -> Option<(Vec<[f64; 2]>, Vec<[usize; 3]>)> {
    let p = raender.concat();
    if p.len() > NACHSICHTIG_MAX {
        return None;
    }
    let mut start = 0;
    let schleifen: Vec<Vec<usize>> = raender
        .iter()
        .map(|r| {
            start += r.len();
            (start - r.len()..start).collect()
        })
        .collect();
    let flaeche: Vec<f64> = raender.iter().map(|r| flaeche2(r)).collect();
    // Jedes Loch gehört zum kleinsten entgegengesetzt laufenden Rand, der es umschließt
    let zu: Vec<Option<usize>> = (0..raender.len())
        .map(|h| {
            (0..raender.len())
                .filter(|&o| flaeche[o] * flaeche[h] < 0.0 && flaeche[o].abs() > flaeche[h].abs() && im_vieleck(&raender[o], raender[h][0]))
                .min_by(|&x, &y| flaeche[x].abs().total_cmp(&flaeche[y].abs()))
        })
        .collect();
    let tiefe = |mut l: usize| {
        let mut k = 0;
        while let Some(o) = zu[l] {
            l = o;
            k += 1;
        }
        k
    };
    let mut dreiecke = Vec::with_capacity(p.len());
    for o in (0..raender.len()).filter(|&l| tiefe(l) % 2 == 0) {
        let mut rand = schleifen[o].clone();
        for h in (0..raender.len()).filter(|&h| zu[h] == Some(o)) {
            // Kürzeste Brücke vom Rand zum Loch, hin und zurück
            let (_, i, j) = (0..rand.len())
                .flat_map(|i| (0..schleifen[h].len()).map(move |j| (i, j)))
                .map(|(i, j)| {
                    let d = sub2(p[rand[i]], p[schleifen[h][j]]);
                    (dot2(d, d), i, j)
                })
                .min_by(|x, y| x.0.total_cmp(&y.0))?;
            let mut neu = rand[..=i].to_vec();
            neu.extend(schleifen[h][j..].iter().chain(&schleifen[h][..=j]));
            neu.extend_from_slice(&rand[i..]);
            rand = neu;
        }
        ohren_abschneiden(&p, rand, flaeche[o].signum(), &mut dreiecke);
    }
    (!dreiecke.is_empty()).then_some((p, dreiecke))
}

/// Zerlegt den Rand in Dreiecke. `sinn`: +1 gegen den Uhrzeigersinn, −1 im Uhrzeigersinn.
fn ohren_abschneiden(p: &[[f64; 2]], mut rand: Vec<usize>, sinn: f64, aus: &mut Vec<[usize; 3]>) {
    let mut kanten: HashSet<(usize, usize)> = (0..rand.len()).map(|i| (rand[i].min(rand[(i + 1) % rand.len()]), rand[i].max(rand[(i + 1) % rand.len()]))).collect();
    let mut i = 0;
    let mut vergeblich = 0;
    while rand.len() > 3 {
        let n = rand.len();
        i %= n;
        let t = [rand[(i + n - 1) % n], rand[i], rand[(i + 1) % n]];
        let kante = |t: &[usize; 3]| (t[0].min(t[2]), t[0].max(t[2]));
        let gross = |t: &[usize; 3]| orient(p[t[0]], p[t[1]], p[t[2]]) * sinn;
        // Die neue Kante darf es noch nicht geben, sonst hingen dort vier Flächen aneinander
        let frei = |t: &[usize; 3], kanten: &HashSet<(usize, usize)>| t[0] != t[2] && !kanten.contains(&kante(t));
        let ohr = gross(&t) > 0.0
            && frei(&t, &kanten)
            && !rand.iter().any(|&k| !t.contains(&k) && (0..3).all(|j| orient(p[t[j]], p[t[(j + 1) % 3]], p[k]) * sinn >= 0.0));
        let weg = if ohr {
            i
        } else {
            vergeblich += 1;
            i += 1;
            if vergeblich <= n {
                continue;
            }
            // Kein sauberes Ohr mehr: das am wenigsten umgeklappte, im Zweifel das kleinste
            let ecke = |k: usize| [rand[(k + n - 1) % n], rand[k], rand[(k + 1) % n]];
            let wert = |k: usize| {
                let g = gross(&ecke(k));
                (!frei(&ecke(k), &kanten), g < 0.0, g.abs())
            };
            (0..n).min_by(|&x, &y| wert(x).partial_cmp(&wert(y)).unwrap_or(std::cmp::Ordering::Equal)).unwrap_or(0)
        };
        let t = [rand[(weg + n - 1) % n], rand[weg], rand[(weg + 1) % n]];
        kanten.insert(kante(&t));
        aus.push(t);
        rand.remove(weg);
        vergeblich = 0;
    }
    if let [a, b, c] = rand[..] {
        aus.push([a, b, c]);
    }
}

// ------------------------------------------------------------------ Schleifen wählen

/// Vorzeichenbehaftete Fläche eines Vielecks (gegen den Uhrzeigersinn positiv).
/// Außenränder von Material sind beim Schneiden negativ, Hohlräume positiv.
pub(crate) fn flaeche2(q: &[[f64; 2]]) -> f64 {
    (0..q.len()).map(|i| q[i][0] * q[(i + 1) % q.len()][1] - q[(i + 1) % q.len()][0] * q[i][1]).sum::<f64>() / 2.0
}

/// Die Schleife um den Punkt `r` (kleinster Außenrand, der ihn enthält, sonst der nächste
/// in der Nähe) und alles, was in ihr liegt (Löcher, eingeschlossene Körper).
pub(crate) fn schleifen_waehlen(q: &[Vec<[f64; 2]>], r: [f64; 2]) -> Option<Vec<usize>> {
    let a: Vec<f64> = q.iter().map(|x| flaeche2(x)).collect();
    let aussen = (0..q.len())
        .filter(|&l| a[l] < 0.0 && im_vieleck(&q[l], r))
        .max_by(|&x, &y| a[x].total_cmp(&a[y]))
        .or_else(|| {
            (0..q.len())
                .filter(|&l| a[l] < 0.0)
                .map(|l| (l, randabstand(&[q[l].as_slice()], r)))
                .filter(|&(l, d)| d <= (0.5 * (-a[l] / std::f64::consts::PI).sqrt()).max(1.0))
                .min_by(|x, y| x.1.total_cmp(&y.1))
                .map(|x| x.0)
        })?;
    let mut wahl = vec![aussen];
    wahl.extend((0..q.len()).filter(|&l| l != aussen && im_vieleck(&q[aussen], q[l][0])));
    Some(wahl)
}

// ------------------------------------------------------------------ Stifte

/// Abstand von `p` zum nächsten Rand der Vielecke
fn randabstand(polys: &[&[[f64; 2]]], p: [f64; 2]) -> f64 {
    let mut d = f64::MAX;
    for q in polys {
        for i in 0..q.len() {
            let (a, b) = (q[i], q[(i + 1) % q.len()]);
            let ab = sub2(b, a);
            let t = (dot2(sub2(p, a), ab) / dot2(ab, ab).max(1e-18)).clamp(0.0, 1.0);
            let x = [a[0] + ab[0] * t - p[0], a[1] + ab[1] * t - p[1]];
            d = d.min(dot2(x, x));
        }
    }
    d.sqrt()
}

/// Orte für Stifte in einer Schnittfläche (`eigene` = Außenrand und Löcher; `fremde` =
/// Schnittränder anderer Körper, die dort nicht stören dürfen). Liefert ein weit
/// auseinanderliegendes Paar, falls Platz ist, und die Stelle mit dem meisten Platz.
fn stiftorte(eigene: &[&[[f64; 2]]], fremde: &[&[[f64; 2]]], r: f64) -> (Option<[[f64; 2]; 2]>, Option<[f64; 2]>) {
    let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
    for x in eigene[0] {
        for k in 0..2 {
            lo[k] = lo[k].min(x[k]);
            hi[k] = hi[k].max(x[k]);
        }
    }
    let alle: Vec<&[[f64; 2]]> = eigene.iter().chain(fremde).copied().collect();
    let platz = |p: [f64; 2]| -> Option<f64> {
        let drin = eigene.iter().filter(|q| im_vieleck(q, p)).count() % 2 == 1;
        if !drin || fremde.iter().any(|q| im_vieleck(q, p)) {
            return None;
        }
        Some(randabstand(&alle, p))
    };
    const N: usize = 60;
    let schritt = [(hi[0] - lo[0]) / N as f64, (hi[1] - lo[1]) / N as f64];
    let mut raster: Vec<([f64; 2], f64)> = Vec::new();
    for i in 0..=N {
        for j in 0..=N {
            let p = [lo[0] + i as f64 * schritt[0], lo[1] + j as f64 * schritt[1]];
            if let Some(d) = platz(p) {
                raster.push((p, d));
            }
        }
    }
    let Some(mut bester) = raster.iter().copied().max_by(|a, b| a.1.total_cmp(&b.1)) else {
        return (None, None);
    };
    // zweimal feiner um den besten Punkt
    let mut s = schritt;
    for _ in 0..2 {
        let m = bester.0;
        for i in 0..=10 {
            for j in 0..=10 {
                let p = [m[0] + (i as f64 - 5.0) * s[0] / 5.0, m[1] + (j as f64 - 5.0) * s[1] / 5.0];
                if let Some(d) = platz(p) {
                    if d > bester.1 {
                        bester = (p, d);
                    }
                }
            }
        }
        s = [s[0] / 5.0, s[1] / 5.0];
    }
    if bester.1 < r + STIFT_WAND {
        return (None, None);
    }
    let abstand = |a: [f64; 2], b: [f64; 2]| dot2(sub2(a, b), sub2(a, b)).sqrt();
    let weit: Vec<[f64; 2]> = raster.iter().filter(|x| x.1 >= r + STIFT_WAND + 2.0).map(|x| x.0).collect();
    let am_weitesten = |von: [f64; 2]| weit.iter().copied().max_by(|a, b| abstand(*a, von).total_cmp(&abstand(*b, von)));
    let paar = am_weitesten(bester.0).and_then(|pa| am_weitesten(pa).map(|pb| [pa, pb])).filter(|[pa, pb]| abstand(*pa, *pb) >= ZWEI_STIFTE_AB);
    // Nicht ganz an den Rand: beide ein Stück zur Mitte hin, solange dort Platz ist
    let paar = paar.map(|[pa, pb]| {
        let d = abstand(pa, pb);
        let f = (ZWEI_STIFTE_AB.max(0.6 * d) / d).min(1.0);
        let m = [(pa[0] + pb[0]) / 2.0, (pa[1] + pb[1]) / 2.0];
        let hin = |p: [f64; 2]| [m[0] + (p[0] - m[0]) * f, m[1] + (p[1] - m[1]) * f];
        let (qa, qb) = (hin(pa), hin(pb));
        let frei = |p: [f64; 2]| platz(p).is_some_and(|x| x >= r + STIFT_WAND + 2.0);
        if frei(qa) && frei(qb) { [qa, qb] } else { [pa, pb] }
    });
    (paar, Some(bester.0))
}

// ------------------------------------------------------------------ Schneiden

/// Ist `p` im geschlossenen Netz? (Strahl zählt Durchgänge)
pub(crate) fn drinnen(punkte: &[V], dreiecke: &[[u32; 3]], p: V) -> bool {
    let r = einheit([0.5377, 0.6142, 0.5768]); // schief, damit der Strahl keine Kante genau trifft
    let mut zahl = 0;
    for t in dreiecke {
        let (a, b, c) = (punkte[t[0] as usize], punkte[t[1] as usize], punkte[t[2] as usize]);
        let (e1, e2) = (sub(b, a), sub(c, a));
        let h = kreuz(r, e2);
        let det = dot(e1, h);
        if det.abs() < 1e-12 {
            continue;
        }
        let inv = 1.0 / det;
        let s = sub(p, a);
        let u = dot(s, h) * inv;
        if !(0.0..=1.0).contains(&u) {
            continue;
        }
        let q = kreuz(s, e1);
        let v = dot(r, q) * inv;
        if v < 0.0 || u + v > 1.0 {
            continue;
        }
        if dot(e2, q) * inv > 1e-9 {
            zahl += 1;
        }
    }
    zahl % 2 == 1
}

/// Wie [`drinnen`], aber für viele Punkte in einem Durchgang über die Dreiecke (bei Millionen
/// Dreiecken viel schneller als ein Durchgang je Punkt). true, wenn einer der Punkte drin liegt.
pub(crate) fn einer_drinnen(punkte: &[V], dreiecke: &[[u32; 3]], ps: &[V]) -> bool {
    let r = einheit([0.5377, 0.6142, 0.5768]);
    let mut zahl = vec![0u32; ps.len()];
    for t in dreiecke {
        let (a, b, c) = (punkte[t[0] as usize], punkte[t[1] as usize], punkte[t[2] as usize]);
        let (e1, e2) = (sub(b, a), sub(c, a));
        let h = kreuz(r, e2);
        let det = dot(e1, h);
        if det.abs() < 1e-12 {
            continue;
        }
        let inv = 1.0 / det;
        for (k, &p) in ps.iter().enumerate() {
            let s = sub(p, a);
            let u = dot(s, h) * inv;
            if !(0.0..=1.0).contains(&u) {
                continue;
            }
            let q = kreuz(s, e1);
            let v = dot(r, q) * inv;
            if v < 0.0 || u + v > 1.0 {
                continue;
            }
            if dot(e2, q) * inv > 1e-9 {
                zahl[k] += 1;
            }
        }
    }
    zahl.iter().any(|z| z % 2 == 1)
}

/// Bis zu 24 Ecken eines Stücks, gleichmäßig über seine Eckennummern verteilt (für [`einer_drinnen`]).
/// `merker` hat so viele Einträge wie `punkte` und ist vorher und nachher ganz false.
fn proben(punkte: &[V], dreiecke: &[[u32; 3]], merker: &mut [bool]) -> Vec<V> {
    let mut ecken: Vec<u32> = Vec::new();
    for t in dreiecke {
        for &i in t {
            if !merker[i as usize] {
                merker[i as usize] = true;
                ecken.push(i);
            }
        }
    }
    for &i in &ecken {
        merker[i as usize] = false;
    }
    ecken.sort_unstable();
    let schritt = (ecken.len() / 24).max(1);
    ecken.iter().step_by(schritt).map(|&i| punkte[i as usize]).collect()
}

/// Ein zusammenhängendes Stück einer Seite
struct Brocken {
    dreiecke: Vec<[u32; 3]>,
    farben: Vec<u8>,
    /// enthält Schnittfläche
    beruehrt: bool,
    volumen: f64,
    /// wie weit es über die Ebene hinausragt (mm)
    ausdehnung: f64,
    lo: V,
    hi: V,
    /// Ecken zum Prüfen, ob es in einem anderen Stück liegt
    proben: Vec<V>,
}

/// Schnittfläche eines Körpers: Außenrand und seine Löcher
struct Flaeche {
    schale: u32,
    schleifen: Vec<usize>,
    farbe: u8,
    stifte: Vec<[f64; 2]>,
}

fn grundname(name: &str) -> &str {
    if let (Some(i), true) = (name.rfind(" ("), name.ends_with(')')) {
        let zahl = &name[i + 2..name.len() - 1];
        if !zahl.is_empty() && zahl.chars().all(|c| c.is_ascii_digit()) {
            return &name[..i];
        }
    }
    name
}

/// Schneidet das Teil an der Ebene durch. Liefert das neue Modell.
///
/// Klappt der Schnitt genau dort nicht sauber (die Ebene streift z. B. eine Spitze oder
/// Kante gerade so), wird er um Bruchteile eines Millimeters verschoben noch einmal
/// versucht. Für den Druck macht das keinen Unterschied. Überschneidet sich die Oberfläche
/// dort überall selbst (verrauschte oder ineinandergesteckte Netze), schließt ein letzter
/// Versuch die Schnittfläche nachsichtig, siehe [`nachsichtig_fuellen`].
pub fn an_ebene_schneiden(m: &Modell, a: &Auftrag) -> Result<(Modell, Bericht), Fehler> {
    let erster = an_ebene_genau(m, a, false);
    let nochmal = match &erster {
        Err(Fehler::NichtUnterstuetzt(t)) => ["nicht dicht", "kein Volumen", "ließ sich nicht schließen", "verzweigt"].iter().any(|w| t.contains(w)),
        _ => false,
    };
    if !nochmal || laenge(a.normale) < 1e-9 {
        return erster;
    }
    let n = einheit(a.normale);
    let debug = std::env::var_os("FW_DEBUG").is_some();
    if debug {
        eprintln!("Schnitt Teil {} bei {:?} n {:?}: {}", a.teil, a.punkt, a.normale, erster.as_ref().err().map(|e| e.to_string()).unwrap_or_default());
    }
    for d in [0.05, -0.05, 0.12, -0.12, 0.25, -0.25] {
        match an_ebene_genau(m, &Auftrag { punkt: add(a.punkt, mul(n, d)), ..*a }, false) {
            Ok(x) => {
                if debug {
                    eprintln!("  klappt um {d} mm verschoben");
                }
                return Ok(x);
            }
            Err(e) if debug => eprintln!("  um {d} mm: {e}"),
            Err(_) => {}
        }
    }
    [0.0, 0.05, -0.05, 0.12, -0.12, 0.25, -0.25].iter().find_map(|&d| an_ebene_genau(m, &Auftrag { punkt: add(a.punkt, mul(n, d)), ..*a }, true).ok()).map_or(erster, Ok)
}

/// Ein Schnittversuch genau an der Ebene. `nachsichtig`: Schnittränder, die sich überkreuzen,
/// trotzdem schließen (ohne Stifte)
fn an_ebene_genau(m: &Modell, a: &Auftrag, nachsichtig: bool) -> Result<(Modell, Bericht), Fehler> {
    let teil = m.teile.get(a.teil).ok_or_else(|| fehler(format!("Teil {} gibt es nicht.", a.teil)))?;
    if laenge(a.normale) < 1e-9 || a.normale.iter().chain(&a.punkt).any(|x| !x.is_finite()) {
        return Err(fehler("Die Schnittebene ist ungültig."));
    }
    let n = einheit(a.normale);
    let mut netz: Netz = verfeinern::verfeinern(teil);
    let war_dicht = netz.offene_kanten() == 0;

    // Keine Ecke genau auf der Ebene: notfalls um ein paar Tausendstel mm verschieben. Ecken,
    // die dann immer noch fast auf ihr liegen (schräge Ebene durch ein dichtes Raster), rücken
    // selbst um weniger als einen Tausendstel mm zur Seite.
    const NAH: f64 = 0.0005;
    let roh: Vec<f64> = netz.punkte.iter().map(|p| dot(sub(*p, a.punkt), n)).collect();
    let versatz = [0i32, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5]
        .into_iter()
        .map(|k| k as f64 * 0.002)
        .min_by_key(|d| roh.iter().filter(|w| (*w - d).abs() < NAH).count())
        .unwrap_or(0.0);
    let mut wert: Vec<f64> = roh.iter().map(|w| w - versatz).collect();
    for (i, w) in wert.iter_mut().enumerate() {
        if w.abs() < NAH {
            let neu = if *w >= 0.0 { NAH } else { -NAH };
            netz.punkte[i] = add(netz.punkte[i], mul(n, neu - *w));
            *w = neu;
        }
    }
    let c = add(a.punkt, mul(n, versatz));
    if wert.iter().all(|&w| w > 0.0) || wert.iter().all(|&w| w < 0.0) {
        return Err(fehler("Die Schnittebene trifft das Teil nicht."));
    }
    let z = zerlegen(&netz, &wert)?;
    if z.schleifen.is_empty() {
        return Err(fehler(if z.offen > 0 {
            "Das Teil ist an der Schnittstelle nicht geschlossen, so lässt sich keine Schnittfläche bilden."
        } else {
            "Die Schnittebene trifft das Teil nicht."
        }));
    }
    let Zerlegt { mut punkte, dreiecke, farbe, mut oben, mut schleifen, kantenfarbe, auf_kante, offen } = z;

    // In die Ebene legen (u × v = n)
    let hilfe = if n[0].abs() < 0.6 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let u = einheit(kreuz(n, hilfe));
    let v = kreuz(n, u);
    let eben = |p: V| [dot(sub(p, c), u), dot(sub(p, c), v)];
    let raum = |q: [f64; 2]| add(c, add(mul(u, q[0]), mul(v, q[1])));
    let mut q: Vec<Vec<[f64; 2]>> = schleifen.iter().map(|s| s.iter().map(|&i| eben(punkte[i as usize])).collect()).collect();

    // Engstellen-Schnitt: nur an der Schleife um den Punkt trennen. Über die anderen
    // Schnittkanten hinweg bleibt alles verbunden (die Dreiecke sind dort nur geteilt).
    let mut ganz_geblieben: Vec<Vec<usize>> = Vec::new();
    if a.nur_hier {
        let wahl = schleifen_waehlen(&q, eben(a.punkt)).ok_or_else(|| fehler("An dieser Stelle trifft die Ebene das Teil nicht."))?;
        let mut sperre: HashSet<(u32, u32)> = HashSet::new();
        for &l in &wahl {
            let s = &schleifen[l];
            for i in 0..s.len() {
                sperre.insert(ungerichtet(s[i], s[(i + 1) % s.len()]));
            }
        }
        let karte = kantenkarte(&dreiecke);
        let mut gruppe = vec![u32::MAX; dreiecke.len()];
        let mut zahl = 0u32;
        let mut stapel: Vec<u32> = Vec::new();
        for s0 in 0..dreiecke.len() {
            if gruppe[s0] != u32::MAX {
                continue;
            }
            gruppe[s0] = zahl;
            stapel.push(s0 as u32);
            while let Some(t) = stapel.pop() {
                let d = dreiecke[t as usize];
                for j in 0..3 {
                    let e = ungerichtet(d[j], d[(j + 1) % 3]);
                    if sperre.contains(&e) {
                        continue;
                    }
                    for &w in &karte[&e] {
                        if gruppe[w as usize] == u32::MAX {
                            gruppe[w as usize] = zahl;
                            stapel.push(w);
                        }
                    }
                }
            }
            zahl += 1;
        }
        // 1 = liegt unter der Schleife, 2 = darüber, 3 = beides (hängt außen herum zusammen)
        let mut lage = vec![0u8; zahl as usize];
        for e in &sperre {
            for &t in &karte[e] {
                lage[gruppe[t as usize] as usize] |= if oben[t as usize] { 2 } else { 1 };
            }
        }
        if lage.contains(&3) {
            return Err(fehler("Hier lässt sich nichts abtrennen: Das Stück hängt auch an anderer Stelle noch am Rest (zum Beispiel wie ein Henkel)."));
        }
        for (t, o) in oben.iter_mut().enumerate() {
            *o = lage[gruppe[t] as usize] == 2;
        }
        ganz_geblieben = (0..zahl).filter(|&g| lage[g as usize] == 0).map(|g| (0..dreiecke.len()).filter(|&t| gruppe[t] == g).collect()).collect();
        let (alt_s, alt_q) = (std::mem::take(&mut schleifen), std::mem::take(&mut q));
        schleifen = wahl.iter().map(|&l| alt_s[l].clone()).collect();
        q = wahl.iter().map(|&l| alt_q[l].clone()).collect();
    }

    // Körper (zusammenhängende Schalen) des ursprünglichen Netzes, je Schleife
    let (schale_von, _) = alle_gruppen(&netz.dreiecke);
    let mut punkt_schale = vec![0u32; netz.punkte.len()];
    for (t, &s) in netz.dreiecke.iter().zip(&schale_von) {
        for &i in t {
            punkt_schale[i as usize] = s;
        }
    }
    let schale: Vec<u32> = schleifen.iter().map(|s| punkt_schale[auf_kante[&s[0]].0 as usize]).collect();

    // Flächen je Körper: Schachtelungstiefe gerade = Außenrand, ungerade = Loch
    let tiefe: Vec<usize> = (0..schleifen.len()).map(|l| (0..schleifen.len()).filter(|&k| k != l && schale[k] == schale[l] && im_vieleck(&q[k], q[l][0])).count()).collect();
    let mut flaechen: Vec<Flaeche> = Vec::new();
    for o in 0..schleifen.len() {
        if tiefe[o] % 2 == 1 {
            continue;
        }
        let mut teil_schleifen = vec![o];
        teil_schleifen.extend((0..schleifen.len()).filter(|&h| schale[h] == schale[o] && tiefe[h] == tiefe[o] + 1 && im_vieleck(&q[o], q[h][0])));
        // Farbe der Schnittfläche: die am Schnittrand häufigste (nach Länge)
        let mut je: HashMap<u8, f64> = HashMap::new();
        for &l in &teil_schleifen {
            let s = &schleifen[l];
            for i in 0..s.len() {
                let k = (s[i], s[(i + 1) % s.len()]);
                *je.entry(kantenfarbe[&k]).or_default() += laenge(sub(punkte[k.1 as usize], punkte[k.0 as usize]));
            }
        }
        let f = je.into_iter().max_by(|x, y| x.1.total_cmp(&y.1).then(y.0.cmp(&x.0))).map(|x| x.0).unwrap_or(teil.grund);
        flaechen.push(Flaeche { schale: schale[o], schleifen: teil_schleifen, farbe: f, stifte: Vec::new() });
    }

    // Stifte: Platz in der Fläche und genug Material auf beiden Seiten
    let loch_radius = STIFT_DURCHMESSER / 2.0 + a.spiel.clamp(0.0, 0.5);
    let unten_netz: Vec<[u32; 3]> = dreiecke.iter().zip(&oben).filter(|x| !*x.1).map(|x| *x.0).collect();
    let oben_netz: Vec<[u32; 3]> = dreiecke.iter().zip(&oben).filter(|x| *x.1).map(|x| *x.0).collect();
    let noetig = STIFT_TIEFE + STIFT_WAND;
    let tief_genug = |p: [f64; 2]| {
        let m3 = raum(p);
        materialtiefe(&punkte, &unten_netz, m3, n, mul(n, -1.0), loch_radius) >= noetig && materialtiefe(&punkte, &oben_netz, m3, n, n, loch_radius) >= noetig
    };
    let mut ohne_stift = 0;
    if a.stifte && !nachsichtig {
        for fl in flaechen.iter_mut() {
            // Hohlraum-Schale (nach innen gekehrt): kein Material in der Fläche
            if flaeche2(&q[fl.schleifen[0]]) > 0.0 {
                continue;
            }
            let eigene: Vec<&[[f64; 2]]> = fl.schleifen.iter().map(|&l| q[l].as_slice()).collect();
            let fremde: Vec<&[[f64; 2]]> = (0..schleifen.len()).filter(|&l| schale[l] != fl.schale).map(|l| q[l].as_slice()).collect();
            let (paar, einzel) = stiftorte(&eigene, &fremde, loch_radius);
            fl.stifte = match (paar, einzel) {
                (Some([x, y]), _) if tief_genug(x) && tief_genug(y) => vec![x, y],
                (_, Some(e)) if tief_genug(e) => vec![e],
                _ => Vec::new(),
            };
            if fl.stifte.is_empty() {
                ohne_stift += 1;
            }
        }
    }

    // Schnittflächen schließen, je Körper eine Triangulierung (mit den Lochkreisen)
    let mut deckel: Vec<([u32; 3], u8)> = Vec::new(); // so, wie die untere Seite sie braucht
    struct Stift {
        kreis: Vec<u32>,
        mitte: V,
        farbe: u8,
    }
    let mut stifte: Vec<Stift> = Vec::new();
    let mut schalen: Vec<u32> = schale.clone();
    schalen.sort_unstable();
    schalen.dedup();
    for &s in &schalen {
        let ls: Vec<usize> = (0..schleifen.len()).filter(|&l| schale[l] == s).collect();
        let fls: Vec<usize> = (0..flaechen.len()).filter(|&f| flaechen[f].schale == s).collect();
        let raender: Vec<Vec<[f64; 2]>> = ls.iter().map(|&l| q[l].clone()).collect();
        let orte: Vec<(usize, [f64; 2])> = fls.iter().flat_map(|&f| flaechen[f].stifte.iter().map(move |&p| (f, p))).collect();
        let kreise: Vec<Vec<[f64; 2]>> = orte
            .iter()
            .map(|(_, m)| {
                (0..STIFT_SEGMENTE)
                    .map(|k| {
                        let w = std::f64::consts::TAU * k as f64 / STIFT_SEGMENTE as f64;
                        [m[0] + loch_radius * w.cos(), m[1] + loch_radius * w.sin()]
                    })
                    .collect()
            })
            .collect();
        let versuch = if nachsichtig { nachsichtig_fuellen(&raender) } else { triangulieren_alle(&raender, &kreise, None) };
        let (p2, ds2) = match versuch {
            Some(x) => x,
            None if !kreise.is_empty() => {
                // ohne Stifte noch einmal
                for &f in &fls {
                    ohne_stift += usize::from(!flaechen[f].stifte.is_empty());
                    flaechen[f].stifte.clear();
                }
                triangulieren_alle(&raender, &[], None).ok_or_else(|| fehler("Die Schnittfläche ließ sich nicht schließen."))?
            }
            None => return Err(fehler("Die Schnittfläche ließ sich nicht schließen (der Schnittrand überkreuzt sich).")),
        };
        let kreise = if flaechen.iter().any(|f| f.schale == s && !f.stifte.is_empty()) { kreise } else { Vec::new() };
        let mut global: Vec<u32> = ls.iter().flat_map(|&l| schleifen[l].iter().copied()).collect();
        for p in &p2[global.len()..] {
            punkte.push(raum(*p));
            global.push((punkte.len() - 1) as u32);
        }
        let mut kreis_start = raender.iter().map(|r| r.len()).sum::<usize>();
        for (k, kreis) in kreise.iter().enumerate() {
            let (f, m) = orte[k];
            stifte.push(Stift { kreis: global[kreis_start..kreis_start + kreis.len()].to_vec(), mitte: raum(m), farbe: flaechen[f].farbe });
            kreis_start += kreis.len();
        }
        // Richtung: gegen die Schleifen (die untere Seite liegt links von ihnen)
        let aussen = fls.first().map(|&f| flaechen[f].schleifen[0]).unwrap_or(ls[0]);
        let umlauf = flaeche2(&q[aussen]) > 0.0;
        for t in &ds2 {
            let g = [global[t[0]], global[t[1]], global[t[2]]];
            // Nachsichtig gefüllt laufen alle Dreiecke wie ihre Schleife, auch die kleinen umgeklappten
            let g = if nachsichtig || (orient(p2[t[0]], p2[t[1]], p2[t[2]]) > 0.0) == umlauf { umgedreht(g) } else { g };
            let sp = [(p2[t[0]][0] + p2[t[1]][0] + p2[t[2]][0]) / 3.0, (p2[t[0]][1] + p2[t[1]][1] + p2[t[2]][1]) / 3.0];
            if kreise.iter().any(|kr| im_vieleck(kr, sp)) {
                continue; // wird das Loch
            }
            let fl = fls
                .iter()
                .find(|&&f| flaechen[f].schleifen.iter().filter(|&&l| im_vieleck(&q[l], sp)).count() % 2 == 1)
                .or(fls.first())
                .map(|&f| flaechen[f].farbe)
                .unwrap_or(teil.grund);
            deckel.push((g, fl));
        }
    }

    // Was beim Engstellen-Schnitt ganz geblieben ist (andere Körper), kommt zu der Seite,
    // in der es steckt (z. B. ein Auge im abgetrennten Kopf)
    if !ganz_geblieben.is_empty() {
        let mut stueck: Vec<[u32; 3]> = dreiecke.iter().zip(&oben).filter(|x| *x.1).map(|x| *x.0).collect();
        stueck.extend(deckel.iter().map(|x| umgedreht(x.0)));
        for g in &ganz_geblieben {
            let mut ecken: Vec<u32> = g.iter().flat_map(|&t| dreiecke[t]).collect();
            ecken.sort_unstable();
            ecken.dedup();
            let probe: Vec<u32> = ecken.iter().step_by((ecken.len() / 24).max(1)).copied().collect();
            let drin = probe.iter().filter(|&&i| drinnen(&punkte, &stueck, punkte[i as usize])).count();
            if 2 * drin > probe.len() {
                for &t in g {
                    oben[t] = true;
                }
            }
        }
    }

    // Beide Seiten zusammenstellen: Netz, Schnittfläche, Lochwände
    let mut seiten: [(Vec<[u32; 3]>, Vec<u8>, Vec<bool>); 2] = Default::default();
    for ((t, &f), &o) in dreiecke.iter().zip(&farbe).zip(&oben) {
        let s = &mut seiten[usize::from(o)];
        s.0.push(*t);
        s.1.push(f);
        s.2.push(false);
    }
    for &(t, f) in &deckel {
        for (k, d) in [(0, t), (1, umgedreht(t))] {
            seiten[k].0.push(d);
            seiten[k].1.push(f);
            seiten[k].2.push(true);
        }
    }
    let mut stift_teile: Vec<(Vec<[u32; 3]>, u8)> = Vec::new();
    // Die Schnittfläche (ohne die Kreise) zeigt der Lochwand ihre Richtung
    let rand_unten: Vec<[u32; 3]> = deckel.iter().map(|x| x.0).collect();
    let rand_oben: Vec<[u32; 3]> = rand_unten.iter().map(|&t| umgedreht(t)).collect();
    for st in &stifte {
        let wand_unten = lochwand(&mut punkte, &rand_unten, &st.kreis, mul(n, -1.0), STIFT_TIEFE);
        let wand_oben = lochwand(&mut punkte, &rand_oben, &st.kreis, n, STIFT_TIEFE);
        for (k, wand) in [(0, wand_unten), (1, wand_oben)] {
            seiten[k].1.extend(std::iter::repeat_n(st.farbe, wand.len()));
            seiten[k].2.extend(std::iter::repeat_n(true, wand.len()));
            seiten[k].0.extend(wand);
        }
        let (zp, zd) = zylinder(st.mitte, n, STIFT_DURCHMESSER / 2.0, 2.0 * STIFT_TIEFE - 0.4, STIFT_FASE);
        let basis = punkte.len() as u32;
        punkte.extend(zp);
        stift_teile.push((zd.into_iter().map(|t| t.map(|x| x + basis)).collect(), st.farbe));
    }

    let mut bericht = Bericht { flaechen: flaechen.iter().filter(|f| flaeche2(&q[f.schleifen[0]]) < 0.0).count(), stifte: stift_teile.len(), ..Default::default() };
    if !war_dicht || offen > 0 {
        bericht.hinweise.push("Das Teil war schon vorher nicht ganz geschlossen (Löcher im Netz). Bambu Studio repariert das meist beim Slicen.".into());
    }
    if nachsichtig {
        bericht.hinweise.push("Die Oberfläche überschneidet sich am Schnitt selbst. Die Schnittfläche ist geschlossen, hat aber kleine Falten und keine Stifte, dort bitte kleben.".into());
    }
    match ohne_stift {
        0 => {}
        1 => bericht.hinweise.push("An einer Schnittfläche passt kein Stift hinein (zu dünn oder zu schmal), dort bitte kleben.".into()),
        k => bericht.hinweise.push(format!("An {k} Schnittflächen passt kein Stift hinein (zu dünn oder zu schmal), dort bitte kleben.")),
    }

    stuecke_bauen(m, a.teil, &punkte, &seiten, &stift_teile, |x| dot(sub(x, c), n).abs(), war_dicht, false, nachsichtig, bericht)
}

/// Jede Seite in zusammenhängende Stücke zerlegen und das Teil durch sie ersetzen (das größte
/// behält den Namen, dahinter die Stifte). `abstand(p)`: wie weit p von der Schnittfläche weg
/// ist (mm); was weniger als [`MIN_STUECK`] hinausragt, fällt weg. `frei`: Freier Schnitt
/// (andere Hinweise bei Fehlern). `nachsichtig`: umgestülpte Splitter (Volumen unter 0) bleiben
/// beim größten Stück ihrer Seite, statt den Schnitt scheitern zu lassen.
#[allow(clippy::too_many_arguments)]
pub(crate) fn stuecke_bauen(
    m: &Modell,
    teil_nr: usize,
    punkte: &[V],
    seiten: &[(Vec<[u32; 3]>, Vec<u8>, Vec<bool>); 2],
    stift_teile: &[(Vec<[u32; 3]>, u8)],
    abstand: impl Fn(V) -> f64,
    war_dicht: bool,
    frei: bool,
    nachsichtig: bool,
    mut bericht: Bericht,
) -> Result<(Modell, Bericht), Fehler> {
    let teil = &m.teile[teil_nr];
    let nochmal = if frei { "Verschieb die Punkte ein wenig und versuch es noch einmal." } else { "Schieb den Schnitt ein Stück höher oder tiefer und versuch es noch einmal." };
    // Jede Seite in zusammenhängende Stücke
    // Die Uhr läuft nur beim Messen: im Browser (WebAssembly) gibt es Instant nicht
    let uhr = std::env::var_os("FW_ZEIT").map(|_| std::time::Instant::now());
    let mut stuecke: Vec<(u8, Brocken)> = Vec::new();
    let mut merker = vec![false; punkte.len()];
    for (k, (ds, fs, ist_deckel)) in seiten.iter().enumerate() {
        let (gr, zahl) = alle_gruppen(ds);
        if let Some(uhr) = &uhr {
            eprintln!("  ZEIT Seite {k} gruppen {:?} ({zahl})", uhr.elapsed());
        }
        let mut brocken: Vec<Brocken> = (0..zahl)
            .map(|_| Brocken { dreiecke: Vec::new(), farben: Vec::new(), beruehrt: false, volumen: 0.0, ausdehnung: 0.0, lo: [f64::MAX; 3], hi: [f64::MIN; 3], proben: Vec::new() })
            .collect();
        for (i, &g) in gr.iter().enumerate() {
            let b = &mut brocken[g as usize];
            b.dreiecke.push(ds[i]);
            b.farben.push(fs[i]);
            b.beruehrt |= ist_deckel[i];
            for &p in &ds[i] {
                let x = punkte[p as usize];
                b.ausdehnung = b.ausdehnung.max(abstand(x));
                for j in 0..3 {
                    b.lo[j] = b.lo[j].min(x[j]);
                    b.hi[j] = b.hi[j].max(x[j]);
                }
            }
        }
        for b in brocken.iter_mut() {
            b.volumen = verfeinern::volumen(punkte, &b.dreiecke);
        }
        brocken.retain(|b| b.ausdehnung >= MIN_STUECK);
        for b in brocken.iter_mut() {
            b.proben = proben(punkte, &b.dreiecke, &mut merker);
        }
        brocken.sort_by(|x, y| y.volumen.total_cmp(&x.volumen));
        // Was in einem größeren Stück steckt oder es überlappt (Hohlraum, eingesetzter Körper), gehört dazu
        let mut fertig: Vec<Brocken> = Vec::new();
        for b in brocken {
            let ueberlappt = |g: &Brocken| (0..3).all(|j| b.lo[j] <= g.hi[j] && g.lo[j] <= b.hi[j]);
            let probe = |g: &Brocken, von: &Brocken| einer_drinnen(punkte, &g.dreiecke, &von.proben);
            let ziel = fertig.iter().position(|g| ueberlappt(g) && (probe(g, &b) || probe(&b, g))).or_else(|| (!b.beruehrt && !fertig.is_empty()).then_some(0));
            match ziel {
                Some(i) => {
                    let g = &mut fertig[i];
                    g.dreiecke.extend(b.dreiecke);
                    g.farben.extend(b.farben);
                    g.beruehrt |= b.beruehrt;
                    g.volumen += b.volumen;
                    for j in 0..3 {
                        g.lo[j] = g.lo[j].min(b.lo[j]);
                        g.hi[j] = g.hi[j].max(b.hi[j]);
                    }
                    g.proben = proben(punkte, &g.dreiecke, &mut merker);
                }
                None => fertig.push(b),
            }
        }
        if nachsichtig {
            if let Some((g, rest)) = fertig.split_first_mut() {
                for b in rest.iter_mut().filter(|b| b.volumen <= 0.0) {
                    g.dreiecke.append(&mut b.dreiecke);
                    g.farben.append(&mut b.farben);
                    g.volumen += b.volumen;
                }
            }
            fertig.retain(|b| !b.dreiecke.is_empty());
        }
        stuecke.extend(fertig.into_iter().map(|b| (k as u8, b)));
        if let Some(uhr) = &uhr {
            eprintln!("  ZEIT Seite {k} fertig {:?}", uhr.elapsed());
        }
    }
    if !stuecke.iter().any(|x| x.0 == 0) || !stuecke.iter().any(|x| x.0 == 1) {
        return Err(fehler(if frei { "Der Schnitt streift das Teil nur, dabei entstünde nur ein hauchdünnes Stück." } else { "Die Schnittebene streift das Teil nur, dabei entstünde nur ein hauchdünnes Stück." }));
    }
    for (_, b) in &stuecke {
        if war_dicht && verfeinern::offene_kanten(&b.dreiecke) != 0 {
            return Err(fehler(format!("Genau hier wird ein Stück nicht dicht. {nochmal}")));
        }
        if b.volumen <= 0.0 {
            return Err(fehler(format!("Genau hier hätte ein Stück kein Volumen. {nochmal}")));
        }
    }

    if let Some(uhr) = &uhr {
        eprintln!("  ZEIT dicht {:?}", uhr.elapsed());
    }
    // Neues Modell: Stücke an die Stelle des Teils (das größte behält den Namen), dahinter die Stifte
    stuecke.sort_by(|x, y| y.1.volumen.total_cmp(&x.1.volumen));
    let basis = grundname(&teil.name).to_string();
    let mut vergeben: HashSet<String> = m.teile.iter().map(|t| t.name.clone()).collect();
    let frei = |vergeben: &mut HashSet<String>| -> String {
        let mut k = 2;
        loop {
            let name = format!("{basis} ({k})");
            if vergeben.insert(name.clone()) {
                return name;
            }
            k += 1;
        }
    };
    let mut neue_teile: Vec<Teil> = Vec::new();
    for (i, (seite, b)) in stuecke.iter().enumerate() {
        let name = if i == 0 { teil.name.clone() } else { frei(&mut vergeben) };
        let t = teil_bauen(teil, name, punkte, &b.dreiecke, &b.farben);
        bericht.stuecke.push(Stueck { teil: teil_nr + neue_teile.len(), seite: *seite, farbe: t.grund, volumen: b.volumen, stift: false });
        neue_teile.push(t);
    }
    let zahl = stift_teile.len();
    for (k, (ds, f)) in stift_teile.iter().enumerate() {
        let name = if zahl == 1 { format!("{basis} – Stift") } else { format!("{basis} – Stift {}", k + 1) };
        let t = teil_bauen(teil, name, punkte, ds, &vec![*f; ds.len()]);
        bericht.stuecke.push(Stueck { teil: teil_nr + neue_teile.len(), seite: 2, farbe: *f, volumen: verfeinern::volumen(punkte, ds), stift: true });
        neue_teile.push(t);
    }
    if let Some(uhr) = &uhr {
        eprintln!("  ZEIT teile gebaut {:?}", uhr.elapsed());
    }
    let mut neu = m.clone();
    neu.teile.splice(teil_nr..teil_nr + 1, neue_teile);
    if let Some(uhr) = &uhr {
        eprintln!("  ZEIT kopiert {:?}", uhr.elapsed());
    }
    Ok((neu, bericht))
}

/// Mehrere Teile auf einmal schneiden (z. B. alle unter einer Schnittlinie), je Teil eine
/// Ebene in seinen Koordinaten. Teile, die sich nicht schneiden lassen (Ebene streift sie
/// nur), bleiben, wie sie sind; nur wenn gar keins geschnitten wird, gibt es einen Fehler.
pub fn alle_schneiden(m: &Modell, auftraege: &[Auftrag]) -> Result<(Modell, Bericht), Fehler> {
    let mut liste = auftraege.to_vec();
    // hinten anfangen, dann bleiben die Nummern der vorderen Teile gültig
    liste.sort_by(|a, b| b.teil.cmp(&a.teil));
    liste.dedup_by_key(|a| a.teil);
    let mut modell = m.clone();
    let mut bericht = Bericht::default();
    let mut fehler_liste: Vec<(String, Fehler)> = Vec::new();
    let mut zahl = 0;
    for a in &liste {
        let name = modell.teile.get(a.teil).map(|t| t.name.clone()).unwrap_or_default();
        match an_ebene_schneiden(&modell, a) {
            Ok((neu, b)) => {
                let dazu = neu.teile.len() - modell.teile.len();
                for s in bericht.stuecke.iter_mut() {
                    if s.teil > a.teil {
                        s.teil += dazu;
                    }
                }
                bericht.stuecke.extend(b.stuecke);
                bericht.flaechen += b.flaechen;
                bericht.stifte += b.stifte;
                for h in b.hinweise {
                    if !bericht.hinweise.contains(&h) {
                        bericht.hinweise.push(h);
                    }
                }
                modell = neu;
                zahl += 1;
            }
            Err(e) => fehler_liste.push((name, e)),
        }
    }
    if zahl == 0 {
        return Err(fehler_liste.into_iter().next().map(|x| x.1).unwrap_or_else(|| fehler("Es ist kein Teil zum Schneiden gewählt.")));
    }
    for (name, e) in fehler_liste {
        bericht.hinweise.push(format!("„{name}“ blieb ganz: {e}"));
    }
    bericht.stuecke.sort_by_key(|s| s.teil);
    Ok((modell, bericht))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::teilen::tests::{modell, pruefen, rasterquader};
    use crate::teilen::STIFT_SPIEL;
    use crate::verfeinern::tests::quader;

    fn auftrag(punkt: [f64; 3], normale: [f64; 3], stifte: bool) -> Auftrag {
        Auftrag { teil: 0, punkt, normale, stifte, spiel: STIFT_SPIEL, nur_hier: false }
    }

    fn volumen(t: &Teil) -> f64 {
        let p: Vec<V> = t.positionen.iter().map(|x| x.map(|y| y as f64)).collect();
        verfeinern::volumen(&p, &t.dreiecke)
    }

    /// Zweiten Körper (verschoben, wahlweise umgedreht = Hohlraum) ins Teil legen
    fn dazu(t: &mut Teil, k: &Teil, versatz: [f32; 3], umdrehen: bool) {
        let basis = t.positionen.len() as u32;
        t.positionen.extend(k.positionen.iter().map(|p| [p[0] + versatz[0], p[1] + versatz[1], p[2] + versatz[2]]));
        for d in &k.dreiecke {
            let d = d.map(|i| i + basis);
            t.dreiecke.push(if umdrehen { [d[0], d[2], d[1]] } else { d });
            t.filament.push(1);
            t.bemalung.push(None);
        }
    }

    /// Jede Randkante gehört zu genau einem Dreieck, jede innere Kante zu zweien (gegenläufig)
    fn deckel_pruefen(raender: &[Vec<[f64; 2]>]) {
        let (_, ds) = nachsichtig_fuellen(raender).unwrap();
        let mut kanten: HashMap<(usize, usize), i32> = HashMap::new();
        for t in &ds {
            for j in 0..3 {
                *kanten.entry((t[j], t[(j + 1) % 3])).or_default() += 1;
            }
        }
        let mut start = 0;
        for r in raender {
            for i in 0..r.len() {
                let k = (start + i, start + (i + 1) % r.len());
                assert_eq!(kanten.remove(&k), Some(1), "Randkante {k:?}");
            }
            start += r.len();
        }
        for (&(a, b), &n) in &kanten {
            assert_eq!((n, kanten.get(&(b, a)).copied()), (1, Some(1)), "innere Kante {a}-{b}");
        }
    }

    #[test]
    fn ueberkreuzte_raender_werden_dicht_geschlossen() {
        // Schleife, die sich zweimal kreuzt, und eine mit Loch, das über den Rand hinausragt
        let acht = vec![[0.0, 0.0], [4.0, 0.0], [4.0, 3.0], [1.0, -1.0], [6.0, -1.0], [6.0, 5.0], [0.0, 5.0]];
        assert!(triangulieren_alle(std::slice::from_ref(&acht), &[], None).is_none());
        deckel_pruefen(&[acht]);
        let aussen = vec![[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 10.0]];
        let loch = vec![[5.0, 5.0], [5.0, 8.0], [12.0, 8.0], [12.0, 5.0]];
        assert!(triangulieren_alle(&[aussen.clone(), loch.clone()], &[], None).is_none());
        deckel_pruefen(&[aussen, loch]);
    }

    #[test]
    fn verdrehte_saeule_laesst_sich_trotzdem_schneiden() {
        // Säule, deren Grundriss sich selbst überkreuzt: überall überschneidet sich die Wand
        let g = [[0.0f32, 0.0], [20.0, 0.0], [20.0, 15.0], [5.0, -5.0], [30.0, -5.0], [30.0, 25.0], [0.0, 25.0]];
        let n = g.len() as u32;
        let mut t = quader([1.0, 1.0, 1.0]);
        t.positionen = [0.0f32, 20.0].iter().flat_map(|&z| g.iter().map(move |q| [q[0], q[1], z])).collect();
        t.dreiecke = (0..n).flat_map(|i| [[i, (i + 1) % n, n + (i + 1) % n], [i, n + (i + 1) % n, n + i]]).collect();
        t.dreiecke.extend((1..n - 1).flat_map(|i| [[0, i + 1, i], [n, n + i, n + i + 1]]));
        t.filament = vec![1; t.dreiecke.len()];
        t.bemalung = Vec::new();
        let ganz = volumen(&t);
        let (neu, b) = an_ebene_schneiden(&modell(t), &auftrag([0.0, 0.0, 8.0], [0.0, 0.0, 1.0], true)).unwrap();
        assert_eq!(neu.teile.len(), 2);
        assert!(b.hinweise.iter().any(|h| h.contains("überschneidet sich")), "{:?}", b.hinweise);
        for x in &neu.teile {
            assert_eq!(verfeinern::offene_kanten(&x.dreiecke), 0);
        }
        let summe: f64 = neu.teile.iter().map(volumen).sum();
        assert!((summe - ganz).abs() < 0.01 * ganz, "{summe} statt {ganz}");
    }

    #[test]
    fn wuerfel_waagerecht_halbieren() {
        let m = modell(rasterquader(40.0, 4));
        let (neu, b) = an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 20.0], [0.0, 0.0, 1.0], false)).unwrap();
        pruefen(&neu);
        assert_eq!(neu.teile.len(), 2);
        assert_eq!(b.flaechen, 1);
        assert_eq!(b.stifte, 0);
        let mut seiten: Vec<u8> = b.stuecke.iter().map(|s| s.seite).collect();
        seiten.sort_unstable();
        assert_eq!(seiten, vec![0, 1]);
        // z = 20 ist eine Rasterlinie: die Ebene rückt um 0,002 mm (1600 mm² × 0,002)
        for t in &neu.teile {
            assert!((volumen(t) - 32000.0).abs() < 3.3, "{}", volumen(t));
        }
        assert_eq!(neu.teile[0].name, "Würfel");
        assert_eq!(neu.teile[1].name, "Würfel (2)");
    }

    #[test]
    fn schnitt_genau_auf_ecken_und_schraeg() {
        // z = 10 ist eine Rasterlinie: die Ebene rückt ein paar Tausendstel weiter
        let m = modell(rasterquader(40.0, 4));
        let (neu, b) = an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 10.0], [0.0, 0.0, 1.0], false)).unwrap();
        pruefen(&neu);
        let mut v: Vec<f64> = neu.teile.iter().map(volumen).collect();
        v.sort_by(f64::total_cmp);
        assert!((v[0] - 16000.0).abs() < 5.0 && (v[1] - 48000.0).abs() < 5.0, "{v:?}");
        assert_eq!(b.stuecke.len(), 2);
        // schräg durch die Mitte: zwei gleiche Keile
        let (neu, _) = an_ebene_schneiden(&m, &auftrag([20.0, 20.0, 20.0], [1.0, 0.3, 1.0], false)).unwrap();
        pruefen(&neu);
        assert_eq!(neu.teile.len(), 2);
        for t in &neu.teile {
            assert!((volumen(t) - 32000.0).abs() < 25.0, "{}", volumen(t));
        }
    }

    #[test]
    fn ebene_daneben_oder_streifend() {
        let m = modell(rasterquader(40.0, 4));
        assert!(an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 50.0], [0.0, 0.0, 1.0], true)).is_err());
        // genau auf der Oberseite: nur ein hauchdünnes Stück
        assert!(an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 40.0], [0.0, 0.0, 1.0], true)).is_err());
        assert!(an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 20.0], [0.0, 0.0, 0.0], true)).is_err());
    }

    #[test]
    fn zwei_stifte_in_grosser_flaeche() {
        let m = modell(rasterquader(40.0, 4));
        let (neu, b) = an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 20.0], [0.0, 0.0, 1.0], true)).unwrap();
        pruefen(&neu);
        assert_eq!(b.stifte, 2, "{:?}", b.hinweise);
        assert_eq!(neu.teile.len(), 4);
        let r = STIFT_DURCHMESSER / 2.0 + STIFT_SPIEL;
        let loch = std::f64::consts::PI * r * r * STIFT_TIEFE * 2.0;
        for s in &b.stuecke {
            let t = &neu.teile[s.teil];
            if s.stift {
                assert!(t.name.contains("Stift"));
                assert!(s.volumen > 100.0 && s.volumen < 130.0, "{}", s.volumen);
            } else {
                // 24-Eck statt Kreis: etwas weniger als die Kreisfläche
                assert!((volumen(t) - (32000.0 - loch)).abs() < 6.0, "{}", volumen(t));
            }
        }
        assert!(b.hinweise.is_empty(), "{:?}", b.hinweise);
    }

    #[test]
    fn ein_stift_in_schmaler_flaeche_und_keiner_wenn_zu_duenn() {
        // 20 × 20: Platz nur für einen Stift
        let m = modell(rasterquader(20.0, 2));
        let (neu, b) = an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 10.0], [0.0, 0.0, 1.0], true)).unwrap();
        pruefen(&neu);
        assert_eq!(b.stifte, 1);
        // 4 mm über dem Boden: unten zu wenig Material
        let (neu, b) = an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 4.0], [0.0, 0.0, 1.0], true)).unwrap();
        pruefen(&neu);
        assert_eq!(b.stifte, 0);
        assert_eq!(b.hinweise.len(), 1, "{:?}", b.hinweise);
    }

    #[test]
    fn hohles_teil_bekommt_ringflaeche() {
        // Würfel 40 mit Hohlraum 20 in der Mitte
        let mut t = rasterquader(40.0, 4);
        dazu(&mut t, &quader([20.0, 20.0, 20.0]), [10.0, 10.0, 10.0], true);
        let m = modell(t);
        let (neu, b) = an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 20.0], [0.0, 0.0, 1.0], true)).unwrap();
        pruefen(&neu);
        assert_eq!(b.flaechen, 1);
        let ohne: Vec<&Stueck> = b.stuecke.iter().filter(|s| !s.stift).collect();
        assert_eq!(ohne.len(), 2);
        // Wand 10 mm breit: Stifte passen hinein (je 28000 minus Löcher)
        assert!(b.stifte >= 1, "{:?}", b.hinweise);
        for s in ohne {
            assert!(s.volumen < 28000.0 && s.volumen > 27500.0, "{}", s.volumen);
        }
        // unterhalb des Hohlraums: der Hohlraum gehört zum oberen Stück
        let (neu, b) = an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 5.0], [0.0, 0.0, 1.0], false)).unwrap();
        pruefen(&neu);
        assert_eq!(neu.teile.len(), 2);
        let mut v: Vec<f64> = b.stuecke.iter().map(|s| s.volumen).collect();
        v.sort_by(f64::total_cmp);
        assert!((v[0] - 8000.0).abs() < 1.0 && (v[1] - 48000.0).abs() < 1.0, "{v:?}");
    }

    #[test]
    fn mehrere_koerper() {
        // zwei getrennte Würfel: vier Stücke
        let mut t = quader([10.0, 10.0, 10.0]);
        dazu(&mut t, &quader([10.0, 10.0, 10.0]), [20.0, 0.0, 0.0], false);
        let m = modell(t);
        let (neu, _) = an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 5.0], [0.0, 0.0, 1.0], false)).unwrap();
        pruefen(&neu);
        assert_eq!(neu.teile.len(), 4);
        // zwei überlappende Würfel: je Seite ein Stück, beide Schnittflächen bleiben
        let mut t = quader([10.0, 10.0, 10.0]);
        dazu(&mut t, &quader([10.0, 10.0, 10.0]), [5.0, 0.0, 0.0], false);
        let m = modell(t);
        let (neu, b) = an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 5.0], [0.0, 0.0, 1.0], true)).unwrap();
        pruefen(&neu);
        assert_eq!(neu.teile.len(), 2, "{:?}", b.stuecke);
        // kleiner Würfel im großen (eingesetzter Körper): gehört zum großen
        let mut t = rasterquader(40.0, 4);
        dazu(&mut t, &quader([10.0, 10.0, 10.0]), [15.0, 15.0, 15.0], false);
        let m = modell(t);
        let (neu, b) = an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 20.0], [0.0, 0.0, 1.0], true)).unwrap();
        pruefen(&neu);
        assert_eq!(b.stuecke.iter().filter(|s| !s.stift).count(), 2, "{:?}", b.stuecke);
    }

    #[test]
    fn farben_bleiben() {
        let mut t = rasterquader(40.0, 4);
        for d in 0..t.dreiecke.len() {
            let z = t.dreiecke[d].iter().map(|&i| t.positionen[i as usize][2]).sum::<f32>() / 3.0;
            if z > 30.0 {
                t.filament[d] = 3;
            }
        }
        let m = modell(t);
        let (neu, b) = an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 25.0], [0.0, 0.0, 1.0], true)).unwrap();
        pruefen(&neu);
        let oben = b.stuecke.iter().find(|s| s.seite == 1).unwrap();
        let t = &neu.teile[oben.teil];
        assert!(t.filament.contains(&3) && t.filament.contains(&1));
        // Schnittfläche und Stift in der Farbe am Schnittrand
        assert!(b.stuecke.iter().filter(|s| s.stift).all(|s| s.farbe == 1));
    }

    #[test]
    fn mehrere_teile_unter_einer_linie() {
        // zwei getrennte Würfel als zwei Teile; die Ebene trifft beide, ein dritter Auftrag nichts
        let mut m = modell(quader([10.0, 10.0, 10.0]));
        let mut zweiter = quader([10.0, 10.0, 10.0]);
        for p in zweiter.positionen.iter_mut() {
            p[0] += 20.0;
        }
        zweiter.name = "Zweiter".into();
        m.teile.push(zweiter);
        let mut dritter = quader([5.0, 5.0, 5.0]);
        for p in dritter.positionen.iter_mut() {
            p[0] += 40.0;
        }
        m.teile.push(dritter);
        let e = |teil| Auftrag { teil, ..auftrag([0.0, 0.0, 7.0], [0.0, 0.0, 1.0], false) };
        let (neu, b) = alle_schneiden(&m, &[e(0), e(1), e(2)]).unwrap();
        pruefen(&neu);
        assert_eq!(neu.teile.len(), 5);
        assert_eq!(b.stuecke.len(), 4);
        assert_eq!(b.flaechen, 2);
        assert_eq!(b.hinweise.len(), 1, "{:?}", b.hinweise);
        for s in &b.stuecke {
            let soll = if s.seite == 0 { 700.0 } else { 300.0 };
            assert!((volumen(&neu.teile[s.teil]) - soll).abs() < 0.01);
        }
        assert_eq!(neu.teile[2].name, "Zweiter");
        assert!(alle_schneiden(&m, &[e(2)]).is_err());
    }

    #[test]
    fn namen_weiterzaehlen() {
        assert_eq!(grundname("Würfel (3)"), "Würfel");
        assert_eq!(grundname("Würfel (a)"), "Würfel (a)");
        assert_eq!(grundname("Würfel"), "Würfel");
        let m = modell(rasterquader(40.0, 4));
        let (neu, _) = an_ebene_schneiden(&m, &auftrag([0.0, 0.0, 20.0], [0.0, 0.0, 1.0], false)).unwrap();
        let a2 = Auftrag { teil: 1, ..auftrag([0.0, 0.0, 30.0], [0.0, 0.0, 1.0], false) };
        let (neu2, _) = an_ebene_schneiden(&neu, &a2).unwrap();
        let namen: Vec<&str> = neu2.teile.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(namen.len(), 3);
        assert!(namen.contains(&"Würfel (3)"), "{namen:?}");
    }
}
