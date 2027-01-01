//! Freier Schnitt (0.9.7): ein Teil entlang einer geknickten Fläche durchschneiden.
//!
//! Zwei Formen:
//! - **Linie aus Punkten**: Die Punkte bilden in der Ansicht eine Linie (offen und auch
//!   zackig, oder geschlossen wie eine Ausstechform). Geschnitten wird gerade in
//!   Blickrichtung durchs Modell; die Schnittfläche besteht aus ebenen Streifen, einem je
//!   Linienstück. Offene Enden laufen gerade weiter, bis sie aus dem Teil heraus sind.
//! - **Körper**: ein gewölbter Körper (Würfel, Zylinder, Kugel, Kegel). Was im Körper liegt,
//!   wird vom Rest getrennt; die Schnittfläche besteht aus seinen ebenen Seiten.
//!
//! Ablauf wie beim ebenen Schnitt ([`crate::schneiden`]), nur mit vielen ebenen Seiten:
//! 1. Wo eine Knickkante der Schnittfläche durch ein Dreieck sticht, bekommt das Dreieck dort
//!    einen Punkt. Sonst würden die Ecken des Schnitts abgeschrägt.
//! 2. Je Punkt der Abstand zur Schnittfläche (außen positiv); an der Nullstelle aufteilen.
//! 3. Die Schnittschleifen dort teilen, wo sie von einer Seite auf die nächste wechseln (dort
//!    entsteht ein Eckpunkt, den beide Seiten benutzen).
//! 4. Je Seite und Körper des Teils die Fläche innerhalb des Teils schließen: die
//!    Schleifenstücke dieser Seite, verbunden entlang ihrer Ränder und durch die Ecken des
//!    Körpers, die im Teil liegen.
//! 5. Stücke bilden wie beim ebenen Schnitt (ohne Stifte).

use std::collections::{HashMap, HashSet};

use serde::Deserialize;
use spade::{ConstrainedDelaunayTriangulation, Point2, Triangulation};

use crate::schneiden::{drinnen, stuecke_bauen, zerlegen_mit, Bericht};
use crate::teilen::{add, alle_gruppen, dot, einheit, fehler, kreuz, laenge, mul, orient, sub, triangulieren_alle, umgedreht, ungerichtet, V};
use crate::verfeinern::{self, Netz};
use crate::{Fehler, Modell};

/// Was die Oberfläche zum freien Schneiden schickt (je Teil eins)
#[derive(Debug, Clone, Deserialize)]
pub struct FreiAuftrag {
    /// Nummer des Teils
    pub teil: usize,
    pub form: Form,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "art", rename_all = "lowercase")]
pub enum Form {
    /// Linie aus Punkten (Teil-Koordinaten); geschnitten wird gerade in `richtung`
    Linie { richtung: [f64; 3], punkte: Vec<[f64; 3]>, geschlossen: bool },
    /// Ein Körper-Teil als Form; `versatz` rechnet seine Punkte in die Koordinaten des Teils um
    Koerper { koerper: usize, versatz: [f64; 3] },
}

/// Werte so nah an der Schnittfläche gelten als „knapp daneben“ (mm)
const NAH: f64 = 0.0005;
/// Zwei Wechsel hin und zurück innerhalb dieser Länge fallen weg (mm)
const FLACKERN: f64 = 0.001;

// ------------------------------------------------------------------ Schnittkörper

/// Eine ebene Seite der Schnittfläche
struct Seite {
    /// Normale nach außen (zur Seite mit positivem Wert)
    n: V,
    /// u × v = n
    u: V,
    v: V,
    o: V,
    /// Ecken des Randes im Uhrzeigersinn (von außen gesehen)
    rand: Vec<usize>,
    /// Kante von `rand[i]` nach `rand[i + 1]`; None = Rand, der nie im Teil liegt
    rand_kante: Vec<Option<usize>>,
}

/// Knickkante zwischen zwei Seiten
struct Kante {
    a: usize,
    b: usize,
    seiten: [usize; 2],
}

enum Art {
    /// Linie in der Ebene e1/e2 (e1 × e2 = Blickrichtung)
    Linie {
        e1: V,
        e2: V,
        q: Vec<[f64; 2]>,
        geschlossen: bool,
        richt: Vec<[f64; 2]>,
        len: Vec<f64>,
        /// Gehrungsrichtung an jedem Punkt (Grenze zwischen den Stücken davor und danach)
        gehrung: Vec<[f64; 2]>,
    },
    /// Gewölbter Körper: Wert = größter Abstand über alle Seitenebenen
    Konvex { d: Vec<f64> },
}

struct Schneider {
    seiten: Vec<Seite>,
    kanten: Vec<Kante>,
    ecken: Vec<V>,
    art: Art,
    /// Nur innerhalb dieses Quaders kann der Wert ≤ 0 sein (Körper); None = überall
    box_: Option<(V, V)>,
}

fn kreuz2(a: [f64; 2], b: [f64; 2]) -> f64 {
    a[0] * b[1] - a[1] * b[0]
}
fn sub2(a: [f64; 2], b: [f64; 2]) -> [f64; 2] {
    [a[0] - b[0], a[1] - b[1]]
}
fn dot2(a: [f64; 2], b: [f64; 2]) -> f64 {
    a[0] * b[0] + a[1] * b[1]
}
fn len2(a: [f64; 2]) -> f64 {
    dot2(a, a).sqrt()
}

/// Kreuzen sich die Strecken ab und cd (echt, nicht nur an den Enden)?
fn kreuzen(a: [f64; 2], b: [f64; 2], c: [f64; 2], d: [f64; 2]) -> bool {
    let d1 = kreuz2(sub2(b, a), sub2(c, a));
    let d2 = kreuz2(sub2(b, a), sub2(d, a));
    let d3 = kreuz2(sub2(d, c), sub2(a, c));
    let d4 = kreuz2(sub2(d, c), sub2(b, c));
    d1 * d2 < 0.0 && d3 * d4 < 0.0
}

impl Schneider {
    /// Linie aus Punkten; `lo`/`hi` = Quader um das Teil
    fn linie(richtung: [f64; 3], punkte: &[[f64; 3]], geschlossen: bool, lo: V, hi: V) -> Result<Schneider, Fehler> {
        if laenge(richtung) < 1e-9 || richtung.iter().chain(punkte.iter().flatten()).any(|x| !x.is_finite()) {
            return Err(fehler("Die Schnittlinie ist ungültig."));
        }
        let d = einheit(richtung);
        let hilfe = if d[0].abs() < 0.6 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
        let e1 = einheit(kreuz(hilfe, d));
        let e2 = kreuz(d, e1);
        let mut q: Vec<[f64; 2]> = Vec::new();
        for p in punkte {
            let x = [dot(*p, e1), dot(*p, e2)];
            if q.last().is_none_or(|l| len2(sub2(x, *l)) > 1e-4) {
                q.push(x);
            }
        }
        if geschlossen && q.len() > 2 && len2(sub2(q[0], q[q.len() - 1])) <= 1e-4 {
            q.pop();
        }
        if q.len() < 2 || (geschlossen && q.len() < 3) {
            return Err(fehler(if geschlossen { "Für eine Ausstechform braucht es mindestens drei Punkte." } else { "Für den Schnitt braucht es mindestens zwei Punkte." }));
        }
        if geschlossen {
            let a: f64 = (0..q.len()).map(|i| kreuz2(q[i], q[(i + 1) % q.len()])).sum();
            if a.abs() < 1e-6 {
                return Err(fehler("Die Ausstechform hat keine Fläche."));
            }
            if a < 0.0 {
                q.reverse();
            }
        }
        let n = q.len();
        let m = if geschlossen { n } else { n - 1 };
        let stueck = |k: usize| (q[k], q[(k + 1) % n]);
        // Nicht selbst kreuzen
        for i in 0..m {
            for j in i + 1..m {
                let benachbart = j == i + 1 || (geschlossen && i == 0 && j == m - 1);
                if benachbart {
                    continue;
                }
                let ((a, b), (c, e)) = (stueck(i), stueck(j));
                if kreuzen(a, b, c, e) {
                    return Err(fehler("Die Schnittlinie darf sich nicht selbst kreuzen."));
                }
            }
        }
        let richt: Vec<[f64; 2]> = (0..m)
            .map(|k| {
                let (a, b) = stueck(k);
                let r = sub2(b, a);
                let l = len2(r);
                [r[0] / l, r[1] / l]
            })
            .collect();
        let len: Vec<f64> = (0..m).map(|k| len2(sub2(stueck(k).1, stueck(k).0))).collect();
        let rechts = |r: [f64; 2]| [r[1], -r[0]];
        // Gehrung an Punkt j zwischen Stück j−1 und j (offen: nur innere Punkte)
        let mut gehrung = vec![[0.0, 0.0]; n];
        for j in 0..n {
            let (vor, nach) = if geschlossen {
                ((j + m - 1) % m, j)
            } else if j == 0 || j == n - 1 {
                continue;
            } else {
                (j - 1, j)
            };
            let (a, b) = (rechts(richt[vor]), rechts(richt[nach]));
            let w = [a[0] + b[0], a[1] + b[1]];
            if len2(w) < 0.05 {
                return Err(fehler("Eine Ecke der Schnittlinie ist zu spitz (fast umgekehrt). Zieh den Punkt etwas zur Seite."));
            }
            gehrung[j] = w;
        }
        // Wie weit es durchs Teil geht
        let ecken_box: Vec<V> = (0..8).map(|i| [if i & 1 > 0 { hi[0] } else { lo[0] }, if i & 2 > 0 { hi[1] } else { lo[1] }, if i & 4 > 0 { hi[2] } else { lo[2] }]).collect();
        let t0 = ecken_box.iter().map(|p| dot(*p, d)).fold(f64::MAX, f64::min) - 1.0;
        let t1 = ecken_box.iter().map(|p| dot(*p, d)).fold(f64::MIN, f64::max) + 1.0;
        let weit = laenge(sub(hi, lo)) + 10.0;
        let raum2 = |x: [f64; 2], t: f64| add(add(mul(e1, x[0]), mul(e2, x[1])), mul(d, t));
        // Ecken: je Punkt unten (t0) und oben (t1); offene Enden weit hinausgeschoben
        let mut ecken: Vec<V> = Vec::new();
        for j in 0..n {
            let mut x = q[j];
            if !geschlossen && j == 0 {
                x = [x[0] - richt[0][0] * weit, x[1] - richt[0][1] * weit];
            }
            if !geschlossen && j == n - 1 {
                x = [x[0] + richt[m - 1][0] * weit, x[1] + richt[m - 1][1] * weit];
            }
            ecken.push(raum2(x, t0));
            ecken.push(raum2(x, t1));
        }
        let unten = |j: usize| 2 * j;
        let oben = |j: usize| 2 * j + 1;
        let mut kanten: Vec<Kante> = Vec::new();
        let mut kante_an: Vec<Option<usize>> = vec![None; n];
        for j in 0..n {
            if len2(gehrung[j]) > 0.0 {
                let vor = (j + m - 1) % m;
                kante_an[j] = Some(kanten.len());
                kanten.push(Kante { a: unten(j), b: oben(j), seiten: [vor, j] });
            }
        }
        let seiten: Vec<Seite> = (0..m)
            .map(|k| {
                let k2 = (k + 1) % n;
                let r = richt[k];
                let nn = add(mul(e1, r[1]), mul(e2, -r[0]));
                let u = add(mul(e1, r[0]), mul(e2, r[1]));
                Seite {
                    n: nn,
                    u,
                    v: d,
                    o: ecken[unten(k)],
                    rand: vec![unten(k), oben(k), oben(k2), unten(k2)],
                    rand_kante: vec![kante_an[k], None, kante_an[k2], None],
                }
            })
            .collect();
        Ok(Schneider { seiten, kanten, ecken, art: Art::Linie { e1, e2, q, geschlossen, richt, len, gehrung }, box_: None })
    }

    /// Gewölbter Körper aus Dreiecken (Teil-Koordinaten)
    fn koerper(positionen: &[V], dreiecke: &[[u32; 3]]) -> Result<Schneider, Fehler> {
        let falsch = || fehler("Mit Körperform geht nur ein geschlossener, gewölbter Körper (Würfel, Zylinder, Kugel, Kegel).");
        // Gleiche Punkte zusammenlegen
        let mut nummer: HashMap<[i64; 3], usize> = HashMap::new();
        let mut punkte: Vec<V> = Vec::new();
        let mut neu_nr: Vec<usize> = Vec::with_capacity(positionen.len());
        for p in positionen {
            let k = p.map(|x| (x * 1e4).round() as i64);
            let i = *nummer.entry(k).or_insert_with(|| {
                punkte.push(*p);
                punkte.len() - 1
            });
            neu_nr.push(i);
        }
        let mut ds: Vec<[usize; 3]> = dreiecke
            .iter()
            .map(|t| t.map(|i| neu_nr[i as usize]))
            .filter(|t| t[0] != t[1] && t[1] != t[2] && t[0] != t[2])
            .filter(|t| laenge(kreuz(sub(punkte[t[1]], punkte[t[0]]), sub(punkte[t[2]], punkte[t[0]]))) > 1e-12)
            .collect();
        if ds.len() < 4 {
            return Err(falsch());
        }
        // Geschlossen: jede gerichtete Kante genau einmal, die Gegenkante auch
        let mut gerichtet: HashSet<(usize, usize)> = HashSet::new();
        for t in &ds {
            for j in 0..3 {
                if !gerichtet.insert((t[j], t[(j + 1) % 3])) {
                    return Err(falsch());
                }
            }
        }
        if gerichtet.iter().any(|&(a, b)| !gerichtet.contains(&(b, a))) {
            return Err(falsch());
        }
        // Nach außen gedreht?
        let vol: f64 = ds.iter().map(|t| dot(punkte[t[0]], kreuz(punkte[t[1]], punkte[t[2]]))).sum::<f64>() / 6.0;
        if vol.abs() < 1e-9 {
            return Err(falsch());
        }
        if vol < 0.0 {
            for t in ds.iter_mut() {
                t.swap(1, 2);
            }
        }
        let normale = |t: &[usize; 3]| einheit(kreuz(sub(punkte[t[1]], punkte[t[0]]), sub(punkte[t[2]], punkte[t[0]])));
        // Dreiecke in einer Ebene zu Seiten zusammenfassen
        let mut kante_dreieck: HashMap<(usize, usize), usize> = HashMap::new();
        for (i, t) in ds.iter().enumerate() {
            for j in 0..3 {
                kante_dreieck.insert((t[j], t[(j + 1) % 3]), i);
            }
        }
        let ns: Vec<V> = ds.iter().map(normale).collect();
        let mut gruppe = vec![usize::MAX; ds.len()];
        let mut zahl = 0;
        for s in 0..ds.len() {
            if gruppe[s] != usize::MAX {
                continue;
            }
            gruppe[s] = zahl;
            let mut stapel = vec![s];
            while let Some(t) = stapel.pop() {
                for j in 0..3 {
                    let (a, b) = (ds[t][j], ds[t][(j + 1) % 3]);
                    let w = kante_dreieck[&(b, a)];
                    if gruppe[w] == usize::MAX && dot(ns[w], ns[s]) > 1.0 - 1e-7 && ds[w].iter().all(|&p| dot(sub(punkte[p], punkte[ds[s][0]]), ns[s]).abs() < 1e-4) {
                        gruppe[w] = zahl;
                        stapel.push(w);
                    }
                }
            }
            zahl += 1;
        }
        if zahl > 4000 {
            return Err(fehler("Der Körper hat zu viele Seiten für einen Schnitt."));
        }
        // Ebene je Seite (flächengewichtet) und gewölbt?
        let mut ebenen: Vec<(V, f64)> = Vec::new();
        for g in 0..zahl {
            let mut n = [0.0; 3];
            let mut mitte = [0.0; 3];
            let mut fl = 0.0;
            for (i, t) in ds.iter().enumerate().filter(|x| gruppe[x.0] == g) {
                let c = kreuz(sub(punkte[t[1]], punkte[t[0]]), sub(punkte[t[2]], punkte[t[0]]));
                let a = laenge(c) / 2.0;
                n = add(n, c);
                let s = mul(add(add(punkte[t[0]], punkte[t[1]]), punkte[t[2]]), 1.0 / 3.0);
                mitte = add(mitte, mul(s, a));
                fl += a;
                let _ = i;
            }
            let n = einheit(n);
            let mitte = mul(mitte, 1.0 / fl);
            ebenen.push((n, dot(n, mitte)));
        }
        let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
        for p in &punkte {
            for k in 0..3 {
                lo[k] = lo[k].min(p[k]);
                hi[k] = hi[k].max(p[k]);
            }
        }
        let toleranz = 1e-3 + 1e-4 * laenge(sub(hi, lo));
        for p in &punkte {
            if ebenen.iter().any(|(n, d)| dot(*n, *p) - d > toleranz) {
                return Err(falsch());
            }
        }
        // Rand je Seite: Kanten, deren Gegenkante in einer anderen Seite liegt
        let mut naechste: Vec<HashMap<usize, usize>> = vec![HashMap::new(); zahl];
        for (i, t) in ds.iter().enumerate() {
            for j in 0..3 {
                let (a, b) = (t[j], t[(j + 1) % 3]);
                if gruppe[kante_dreieck[&(b, a)]] != gruppe[i] && naechste[gruppe[i]].insert(a, b).is_some() {
                    return Err(falsch());
                }
            }
        }
        let mut ecke_nr: HashMap<usize, usize> = HashMap::new();
        let mut ecken: Vec<V> = Vec::new();
        let mut ecke = |p: usize, ecken: &mut Vec<V>| -> usize {
            *ecke_nr.entry(p).or_insert_with(|| {
                ecken.push(punkte[p]);
                ecken.len() - 1
            })
        };
        let mut seiten: Vec<Seite> = Vec::new();
        let mut kanten: Vec<Kante> = Vec::new();
        let mut kante_nr: HashMap<(usize, usize), usize> = HashMap::new();
        for g in 0..zahl {
            let nx = &naechste[g];
            let Some(&start) = nx.keys().min() else {
                return Err(falsch());
            };
            // Umlauf wie die Dreiecke (gegen den Uhrzeigersinn von außen), dann umdrehen
            let mut umlauf = vec![start];
            let mut p = start;
            loop {
                let w = *nx.get(&p).ok_or_else(falsch)?;
                if w == start {
                    break;
                }
                if umlauf.len() > nx.len() {
                    return Err(falsch());
                }
                umlauf.push(w);
                p = w;
            }
            if umlauf.len() != nx.len() {
                return Err(falsch()); // mehr als ein Rand: nicht gewölbt
            }
            umlauf.reverse();
            let k = umlauf.len();
            let mut rand = Vec::with_capacity(k);
            let mut rand_kante = Vec::with_capacity(k);
            for i in 0..k {
                let (a, b) = (umlauf[i], umlauf[(i + 1) % k]);
                rand.push(ecke(a, &mut ecken));
                // Gegenseite: Seite des Dreiecks an der Kante a→b … in der Reihenfolge der Dreiecke b→a
                let andere = gruppe[kante_dreieck[&(a, b)]];
                let schluessel = ungerichtet(a as u32, b as u32);
                let schluessel = (schluessel.0 as usize, schluessel.1 as usize);
                let nr = *kante_nr.entry(schluessel).or_insert_with(|| {
                    kanten.push(Kante { a: 0, b: 0, seiten: [g, andere] });
                    kanten.len() - 1
                });
                rand_kante.push(Some(nr));
            }
            for i in 0..k {
                let (a, b) = (umlauf[i], umlauf[(i + 1) % k]);
                let nr = rand_kante[i].unwrap();
                if kanten[nr].seiten[0] == g {
                    kanten[nr].a = ecke(a, &mut ecken);
                    kanten[nr].b = ecke(b, &mut ecken);
                }
            }
            let (n, _) = ebenen[g];
            let hilfe = if n[0].abs() < 0.6 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
            let u = einheit(kreuz(hilfe, n));
            let v = kreuz(n, u);
            seiten.push(Seite { n, u, v, o: punkte[umlauf[0]], rand, rand_kante });
        }
        let rand = 0.5;
        let box_ = Some((lo.map(|x| x - rand), hi.map(|x| x + rand)));
        let d = ebenen.iter().map(|e| e.1).collect();
        Ok(Schneider { seiten, kanten, ecken, art: Art::Konvex { d }, box_ })
    }

    fn in_box(&self, p: V) -> bool {
        match self.box_ {
            None => true,
            Some((lo, hi)) => (0..3).all(|k| p[k] >= lo[k] && p[k] <= hi[k]),
        }
    }

    /// Linie: (Abstand mit Vorzeichen zur Geraden des nächsten Stücks, nächstes Stück).
    /// An Ecken entscheidet die Gehrung; so ist der Wert je Stück linear und stetig.
    fn linie_abstand(&self, p: V) -> (f64, usize) {
        let Art::Linie { e1, e2, q, geschlossen, richt, len, .. } = &self.art else {
            unreachable!()
        };
        let x = [dot(p, *e1), dot(p, *e2)];
        let m = richt.len();
        let n = q.len();
        let mut best = (f64::MAX, f64::MAX, 0usize, 0.0f64, false, 0usize);
        for k in 0..m {
            let r = richt[k];
            let w = sub2(x, q[k]);
            let tau = dot2(w, r);
            let lo = if !*geschlossen && k == 0 { f64::MIN } else { 0.0 };
            let hi = if !*geschlossen && k == m - 1 { f64::MAX } else { len[k] };
            let tc = tau.clamp(lo, hi);
            let nah = [q[k][0] + r[0] * tc, q[k][1] + r[1] * tc];
            let dist = len2(sub2(x, nah));
            let seite = kreuz2(r, w);
            if dist < best.0 - 1e-12 || (dist < best.0 + 1e-12 && seite.abs() < best.1) {
                let ecke = if tc != tau {
                    Some(if tc == lo { k } else { (k + 1) % n })
                } else {
                    None
                };
                best = (dist, seite.abs(), k, seite, ecke.is_some(), ecke.unwrap_or(0));
            }
        }
        let (dist, _, k, seite, an_ecke, j) = best;
        // An einer Ecke entscheidet die Gehrung, zu welchem Stück der Punkt gehört
        let k = if an_ecke {
            let Art::Linie { gehrung, .. } = &self.art else { unreachable!() };
            let w = gehrung[j];
            if len2(w) == 0.0 {
                k
            } else if kreuz2(w, sub2(x, q[j])) < 0.0 {
                (j + m - 1) % m
            } else {
                j % m
            }
        } else {
            k
        };
        // Abstand zur Geraden dieses Stücks (so bleiben Ecken auch verschoben scharf)
        let _ = (dist, seite);
        let w = sub2(x, q[k]);
        (-kreuz2(richt[k], w), k)
    }

    /// Abstand zur Schnittfläche, außen positiv
    fn wert(&self, p: V) -> f64 {
        match &self.art {
            Art::Linie { .. } => self.linie_abstand(p).0,
            Art::Konvex { d } => self.seiten.iter().zip(d).map(|(s, d)| dot(s.n, p) - d).fold(f64::MIN, f64::max),
        }
    }

    /// Seite, zu der `p` gehört
    fn zone(&self, p: V) -> usize {
        match &self.art {
            Art::Linie { .. } => self.linie_abstand(p).1,
            Art::Konvex { d } => {
                let mut best = (f64::MIN, 0);
                for (i, (s, d)) in self.seiten.iter().zip(d).enumerate() {
                    let w = dot(s.n, p) - d;
                    if w > best.0 {
                        best = (w, i);
                    }
                }
                best.1
            }
        }
    }

    /// Wechsel der Seite entlang der Strecke a→b: (Anteil, von, nach)
    fn wechsel(&self, a: V, b: V, za: usize, zb: usize) -> Vec<(f64, usize, usize)> {
        let mut aus = Vec::new();
        if za == zb {
            return aus;
        }
        match &self.art {
            Art::Konvex { d } => {
                let f = |i: usize, p: V| dot(self.seiten[i].n, p) - d[i];
                let mut z = za;
                let mut t = 0.0;
                for _ in 0..self.seiten.len() {
                    if z == zb {
                        break;
                    }
                    let (fza, dz) = (f(z, a), f(z, b) - f(z, a));
                    let mut naechst: Option<(f64, f64, usize)> = None;
                    for k in 0..self.seiten.len() {
                        if k == z {
                            continue;
                        }
                        let (fka, dk) = (f(k, a), f(k, b) - f(k, a));
                        if dk <= dz {
                            continue;
                        }
                        let tk = ((fza - fka) / (dk - dz)).max(t);
                        if tk <= 1.0 && naechst.is_none_or(|x| tk < x.0 - 1e-12 || (tk < x.0 + 1e-12 && dk > x.1)) {
                            naechst = Some((tk, dk, k));
                        }
                    }
                    let Some((tk, _, k)) = naechst else { break };
                    aus.push((tk, z, k));
                    z = k;
                    t = tk;
                }
                if z != zb {
                    // Rechenrauschen (fast gleiche Ebenen): der letzte Wechsel liegt auf b
                    aus.push((1.0, z, zb));
                }
            }
            Art::Linie { e1, e2, q, geschlossen, gehrung, .. } => {
                let m = gehrung.len().min(q.len());
                let segs = if *geschlossen { q.len() } else { q.len() - 1 };
                let _ = m;
                let pa = [dot(a, *e1), dot(a, *e2)];
                let pb = [dot(b, *e1), dot(b, *e2)];
                // Weg der Stücke von za nach zb
                let schritte: Vec<(usize, usize, usize)> = if *geschlossen {
                    let vor = (zb + segs - za) % segs;
                    let zur = (za + segs - zb) % segs;
                    if vor <= zur {
                        (0..vor).map(|i| ((za + i) % segs, (za + i + 1) % segs, (za + i + 1) % segs)).collect()
                    } else {
                        (0..zur).map(|i| ((za + segs - i) % segs, (za + 2 * segs - i - 1) % segs, (za + segs - i) % segs)).collect()
                    }
                } else if za < zb {
                    (za..zb).map(|k| (k, k + 1, k + 1)).collect()
                } else {
                    (zb..za).rev().map(|k| (k + 1, k, k + 1)).collect()
                };
                let ab = sub2(pb, pa);
                let mut t_vor = 0.0;
                for (von, nach, j) in schritte {
                    let w = gehrung[j];
                    let nenner = kreuz2(ab, w);
                    let t = if nenner.abs() < 1e-15 { 0.5 } else { kreuz2(sub2(q[j], pa), w) / nenner };
                    let t = t.clamp(t_vor, 1.0);
                    aus.push((t, von, nach));
                    t_vor = t;
                }
            }
        }
        aus
    }

    /// Körper: wo zwischen a und b genau der Rand liegt (Anteil). Der Wert ist dort stückweise
    /// linear (größte von mehreren Ebenen), daher Stück für Stück suchen.
    fn nullstelle(&self, a: V, b: V, wa: f64, wb: f64) -> f64 {
        let linear = (wa / (wa - wb)).clamp(1e-9, 1.0 - 1e-9);
        let Art::Konvex { d } = &self.art else { return linear };
        let (za, zb) = (self.zone(a), self.zone(b));
        let mut stuecke: Vec<(f64, f64, usize)> = Vec::new();
        let mut t0 = 0.0;
        let mut z = za;
        for (t, _, nach) in self.wechsel(a, b, za, zb) {
            stuecke.push((t0, t, z));
            t0 = t;
            z = nach;
        }
        stuecke.push((t0, 1.0, z));
        for (ts, te, z) in stuecke {
            let (fa, fb) = (dot(self.seiten[z].n, a) - d[z], dot(self.seiten[z].n, b) - d[z]);
            if (fb - fa).abs() < 1e-15 {
                continue;
            }
            let t = -fa / (fb - fa);
            if t >= ts - 1e-12 && t <= te + 1e-12 {
                return t.clamp(1e-9, 1.0 - 1e-9);
            }
        }
        linear
    }

    /// Körper: Teil der Strecke a→b im Körper (Anteile), None = keiner
    fn innen_strecke(&self, a: V, b: V) -> Option<(f64, f64)> {
        let Art::Konvex { d } = &self.art else { return None };
        let (mut t0, mut t1) = (0.0f64, 1.0f64);
        for (s, d) in self.seiten.iter().zip(d) {
            let (fa, fb) = (dot(s.n, a) - d, dot(s.n, b) - d);
            if fa > 0.0 && fb > 0.0 {
                return None;
            }
            if fa <= 0.0 && fb <= 0.0 {
                continue;
            }
            let t = fa / (fa - fb);
            if fa > 0.0 {
                t0 = t0.max(t);
            } else {
                t1 = t1.min(t);
            }
            if t0 >= t1 {
                return None;
            }
        }
        Some((t0, t1))
    }

    fn eben(&self, s: usize, p: V) -> [f64; 2] {
        let x = sub(p, self.seiten[s].o);
        [dot(x, self.seiten[s].u), dot(x, self.seiten[s].v)]
    }
}

// ------------------------------------------------------------------ Einstechen

/// Wo die Knickkanten durch Dreiecke stechen, bekommen diese einen Punkt (Dreieck → drei).
fn einstechen(netz: &mut Netz, s: &Schneider) -> HashSet<u32> {
    let mut neu: HashSet<u32> = HashSet::new();
    if s.kanten.is_empty() {
        return neu;
    }
    // Kanten in ein Raster sortieren
    let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
    for k in &s.kanten {
        for p in [s.ecken[k.a], s.ecken[k.b]] {
            for j in 0..3 {
                lo[j] = lo[j].min(p[j]);
                hi[j] = hi[j].max(p[j]);
            }
        }
    }
    const N: usize = 24;
    let groesse: V = std::array::from_fn(|j| ((hi[j] - lo[j]) / N as f64).max(1e-6));
    let zelle = |p: V| -> [usize; 3] { std::array::from_fn(|j| (((p[j] - lo[j]) / groesse[j]).floor().max(0.0) as usize).min(N - 1)) };
    let mut raster: Vec<Vec<u32>> = vec![Vec::new(); N * N * N];
    for (i, k) in s.kanten.iter().enumerate() {
        let (a, b) = (s.ecken[k.a], s.ecken[k.b]);
        let (za, zb) = (zelle(a.map(|x| x)), zelle(b));
        let (z0, z1): ([usize; 3], [usize; 3]) = (std::array::from_fn(|j| za[j].min(zb[j])), std::array::from_fn(|j| za[j].max(zb[j])));
        for x in z0[0]..=z1[0] {
            for y in z0[1]..=z1[1] {
                for z in z0[2]..=z1[2] {
                    raster[(x * N + y) * N + z].push(i as u32);
                }
            }
        }
    }
    // Treffer je Dreieck
    let mut stiche: HashMap<usize, Vec<(V, usize)>> = HashMap::new();
    let mut gesehen = vec![usize::MAX; s.kanten.len()];
    let mut je_kante: Vec<Vec<V>> = vec![Vec::new(); s.kanten.len()];
    for (ti, t) in netz.dreiecke.iter().enumerate() {
        let (a, b, c) = (netz.punkte[t[0] as usize], netz.punkte[t[1] as usize], netz.punkte[t[2] as usize]);
        let tlo: V = std::array::from_fn(|j| a[j].min(b[j]).min(c[j]));
        let thi: V = std::array::from_fn(|j| a[j].max(b[j]).max(c[j]));
        if (0..3).any(|j| thi[j] < lo[j] || tlo[j] > hi[j]) {
            continue;
        }
        let (z0, z1) = (zelle(tlo), zelle(thi));
        for x in z0[0]..=z1[0] {
            for y in z0[1]..=z1[1] {
                for z in z0[2]..=z1[2] {
                    for &ki in &raster[(x * N + y) * N + z] {
                        let ki = ki as usize;
                        if gesehen[ki] == ti {
                            continue;
                        }
                        gesehen[ki] = ti;
                        let (o, e) = (s.ecken[s.kanten[ki].a], s.ecken[s.kanten[ki].b]);
                        let r = sub(e, o);
                        let (e1, e2) = (sub(b, a), sub(c, a));
                        let h = kreuz(r, e2);
                        let det = dot(e1, h);
                        if det.abs() < 1e-14 {
                            continue;
                        }
                        let inv = 1.0 / det;
                        let sv = sub(o, a);
                        let u = dot(sv, h) * inv;
                        if !(0.0..=1.0).contains(&u) {
                            continue;
                        }
                        let qv = kreuz(sv, e1);
                        let v = dot(r, qv) * inv;
                        if v < 0.0 || u + v > 1.0 {
                            continue;
                        }
                        let tt = dot(e2, qv) * inv;
                        if !(0.0..=1.0).contains(&tt) {
                            continue;
                        }
                        let p = add(o, mul(r, tt));
                        if je_kante[ki].iter().any(|x| laenge(sub(*x, p)) < 1e-7) {
                            continue;
                        }
                        je_kante[ki].push(p);
                        stiche.entry(ti).or_default().push((p, ki));
                    }
                }
            }
        }
    }
    // Dreiecke neu triangulieren: Einstichpunkte hinein, und je Seite des Körpers eine Linie
    // zwischen ihren beiden Einstichen (so läuft der Schnitt im Dreieck genau an den Seiten entlang)
    let mut liste: Vec<(usize, Vec<(V, usize)>)> = stiche.into_iter().collect();
    liste.sort_by_key(|x| x.0);
    for (ti, stiche) in liste {
        let t = netz.dreiecke[ti];
        let (a, b, c) = (netz.punkte[t[0] as usize], netz.punkte[t[1] as usize], netz.punkte[t[2] as usize]);
        let n = kreuz(sub(b, a), sub(c, a));
        let nn = dot(n, n);
        if nn < 1e-24 {
            continue;
        }
        let ux = einheit(sub(b, a));
        let uy = einheit(kreuz(n, ux));
        let flach = |p: V| -> [f64; 2] { [dot(sub(p, a), ux), dot(sub(p, a), uy)] };
        let mut cdt = ConstrainedDelaunayTriangulation::<Point2<f64>>::new();
        let mut griffe = Vec::new();
        for (i, p) in [a, b, c].iter().enumerate() {
            let f = flach(*p);
            let Ok(g) = cdt.insert(Point2::new(f[0], f[1])) else { continue };
            griffe.push((g, t[i]));
        }
        if cdt.num_vertices() != 3 {
            continue;
        }
        let mut innen: Vec<(spade::handles::FixedVertexHandle, usize, V)> = Vec::new();
        for (p, ki) in stiche {
            let l = [dot(kreuz(sub(c, b), sub(p, b)), n) / nn, dot(kreuz(sub(a, c), sub(p, c)), n) / nn, dot(kreuz(sub(b, a), sub(p, a)), n) / nn];
            let k = l[0].min(l[1]).min(l[2]);
            if k < -1e-6 {
                continue;
            }
            // Nicht genau auf eine Kante oder Ecke: ein Hauch zur Mitte hin
            let l = if k < 1e-5 {
                let w = 1e-5;
                [l[0] * (1.0 - 3.0 * w) + w, l[1] * (1.0 - 3.0 * w) + w, l[2] * (1.0 - 3.0 * w) + w]
            } else {
                l
            };
            let p = add(add(mul(a, l[0]), mul(b, l[1])), mul(c, l[2]));
            let f = flach(p);
            let vor = cdt.num_vertices();
            let Ok(g) = cdt.insert(Point2::new(f[0], f[1])) else { continue };
            if cdt.num_vertices() == vor {
                continue; // fällt mit einem anderen Punkt zusammen
            }
            innen.push((g, ki, p));
        }
        if innen.is_empty() {
            continue;
        }
        for i in 0..innen.len() {
            for j in i + 1..innen.len() {
                let (ki, kj) = (&s.kanten[innen[i].1], &s.kanten[innen[j].1]);
                let gemeinsam = ki.seiten.iter().any(|x| kj.seiten.contains(x));
                if gemeinsam && cdt.can_add_constraint(innen[i].0, innen[j].0) {
                    cdt.add_constraint(innen[i].0, innen[j].0);
                }
            }
        }
        let mut nummer: HashMap<usize, u32> = griffe.iter().map(|(g, i)| (g.index(), *i)).collect();
        for (g, _, p) in &innen {
            netz.punkte.push(*p);
            let m = (netz.punkte.len() - 1) as u32;
            neu.insert(m);
            nummer.insert(g.index(), m);
        }
        let (f, h) = (netz.farbe[ti], netz.herkunft[ti]);
        let mut erstes = true;
        for face in cdt.inner_faces() {
            let v = face.vertices();
            let pos = v.map(|x| x.position());
            let o = (pos[1].x - pos[0].x) * (pos[2].y - pos[0].y) - (pos[1].y - pos[0].y) * (pos[2].x - pos[0].x);
            let Some(d) = v.iter().map(|x| nummer.get(&x.fix().index()).copied()).collect::<Option<Vec<u32>>>() else { continue };
            let d = if o > 0.0 { [d[0], d[1], d[2]] } else { [d[0], d[2], d[1]] };
            if erstes {
                netz.dreiecke[ti] = d;
                erstes = false;
            } else {
                netz.dreiecke.push(d);
                netz.farbe.push(f);
                netz.herkunft.push(h);
            }
        }
    }
    neu
}

/// Körper: Kanten, die mit beiden Enden draußen liegen, aber durch den Körper gehen, bekommen
/// in der Mitte ihres Stücks im Körper einen Punkt (sonst ginge der Durchstich verloren).
fn sehnen_teilen(netz: &mut Netz, s: &Schneider) {
    let Some((lo, hi)) = s.box_ else { return };
    let mut neu: HashMap<(u32, u32), u32> = HashMap::new();
    let zahl = netz.dreiecke.len();
    let mut kandidaten: Vec<usize> = Vec::new();
    for ti in 0..zahl {
        let t = netz.dreiecke[ti];
        let p = t.map(|i| netz.punkte[i as usize]);
        if (0..3).any(|k| p[0][k].max(p[1][k]).max(p[2][k]) < lo[k] || p[0][k].min(p[1][k]).min(p[2][k]) > hi[k]) {
            continue;
        }
        let mut dabei = false;
        for k in 0..3 {
            let schl = ungerichtet(t[k], t[(k + 1) % 3]);
            if neu.contains_key(&schl) {
                dabei = true;
                continue;
            }
            let (pa, pb) = (netz.punkte[schl.0 as usize], netz.punkte[schl.1 as usize]);
            if s.wert(pa) <= 0.0 || s.wert(pb) <= 0.0 {
                continue;
            }
            let Some((t0, t1)) = s.innen_strecke(pa, pb) else { continue };
            if (t1 - t0) * laenge(sub(pb, pa)) < 1e-4 {
                continue;
            }
            netz.punkte.push(add(pa, mul(sub(pb, pa), (t0 + t1) / 2.0)));
            neu.insert(schl, (netz.punkte.len() - 1) as u32);
            dabei = true;
        }
        if dabei {
            kandidaten.push(ti);
        }
    }
    // Dreiecke an den neuen Punkten teilen (mehrere Kanten eines Dreiecks nacheinander)
    let mut arbeit = kandidaten;
    while let Some(ti) = arbeit.pop() {
        let t = netz.dreiecke[ti];
        let Some(k) = (0..3).find(|&k| neu.contains_key(&ungerichtet(t[k], t[(k + 1) % 3]))) else { continue };
        let x = neu[&ungerichtet(t[k], t[(k + 1) % 3])];
        let (a, b, c) = (t[k], t[(k + 1) % 3], t[(k + 2) % 3]);
        let (f, h) = (netz.farbe[ti], netz.herkunft[ti]);
        netz.dreiecke[ti] = [a, x, c];
        netz.dreiecke.push([x, b, c]);
        netz.farbe.push(f);
        netz.herkunft.push(h);
        arbeit.push(ti);
        arbeit.push(netz.dreiecke.len() - 1);
    }
}

/// Das Netz an einer Ebene (Normale `nm`, nm·x = c0) aufteilen, aber nur Kanten, deren
/// Schnittpunkt `bereich` erfüllt, und nur Dreiecke, die den Quader lo/hi berühren. Je Kante
/// höchstens ein neuer Punkt (beide Nachbardreiecke benutzen ihn, es bleibt dicht).
fn ebene_teilen(netz: &mut Netz, nm: V, c0: f64, lo: V, hi: V, bereich: impl Fn(V) -> bool) {
    let mut neu: HashMap<(u32, u32), u32> = HashMap::new();
    let zahl = netz.dreiecke.len();
    let mut kandidaten: Vec<usize> = Vec::new();
    for ti in 0..zahl {
        let t = netz.dreiecke[ti];
        let p = t.map(|i| netz.punkte[i as usize]);
        if (0..3).any(|k| p[0][k].max(p[1][k]).max(p[2][k]) < lo[k] || p[0][k].min(p[1][k]).min(p[2][k]) > hi[k]) {
            continue;
        }
        let h = p.map(|x| dot(x, nm) - c0);
        let mut dabei = false;
        for k in 0..3 {
            let (ha, hb) = (h[k], h[(k + 1) % 3]);
            if !(ha * hb < 0.0 && ha.abs() > 1e-9 && hb.abs() > 1e-9) {
                continue;
            }
            dabei = true;
            let schl = ungerichtet(t[k], t[(k + 1) % 3]);
            if neu.contains_key(&schl) {
                continue;
            }
            let (pa, pb) = (netz.punkte[schl.0 as usize], netz.punkte[schl.1 as usize]);
            let (wa, wb) = (dot(pa, nm) - c0, dot(pb, nm) - c0);
            let c = add(pa, mul(sub(pb, pa), wa / (wa - wb)));
            if !bereich(c) {
                continue;
            }
            netz.punkte.push(c);
            neu.insert(schl, (netz.punkte.len() - 1) as u32);
        }
        if dabei {
            kandidaten.push(ti);
        }
    }
    if neu.is_empty() {
        return;
    }
    for ti in kandidaten {
        let t = netz.dreiecke[ti];
        let geteilt: Vec<(usize, u32)> = (0..3).filter_map(|k| neu.get(&ungerichtet(t[k], t[(k + 1) % 3])).map(|&x| (k, x))).collect();
        let teile: Vec<[u32; 3]> = match geteilt.as_slice() {
            [] => continue,
            [(k, x)] => {
                let (a, b, c) = (t[*k], t[(k + 1) % 3], t[(k + 2) % 3]);
                vec![[a, *x, c], [*x, b, c]]
            }
            [(k1, x1), (k2, x2)] => {
                // die Ecke zwischen den beiden geteilten Kanten liegt allein
                let (ka, xa, kb, xb) = if (k1 + 1) % 3 == *k2 { (*k1, *x1, *k2, *x2) } else { (*k2, *x2, *k1, *x1) };
                let (a, b, c) = (t[ka], t[(ka + 1) % 3], t[(kb + 1) % 3]);
                vec![[xa, b, xb], [a, xa, xb], [a, xb, c]]
            }
            _ => continue,
        };
        let (f, hk) = (netz.farbe[ti], netz.herkunft[ti]);
        netz.dreiecke[ti] = teile[0];
        for d in &teile[1..] {
            netz.dreiecke.push(*d);
            netz.farbe.push(f);
            netz.herkunft.push(hk);
        }
    }
}

/// Längste Kante der Dreiecke, die den Quader lo/hi berühren
fn laengste_kante(netz: &Netz, lo: V, hi: V) -> f64 {
    let mut l: f64 = 0.0;
    for t in &netz.dreiecke {
        let p = t.map(|i| netz.punkte[i as usize]);
        if (0..3).any(|k| p[0][k].max(p[1][k]).max(p[2][k]) < lo[k] || p[0][k].min(p[1][k]).min(p[2][k]) > hi[k]) {
            continue;
        }
        for k in 0..3 {
            l = l.max(laenge(sub(p[(k + 1) % 3], p[k])));
        }
    }
    l
}

/// Das Netz an den Grenzen zwischen den Seiten aufteilen (Linie: Gehrungsebenen an den Ecken;
/// Körper: Winkelhalbierende an jeder Kante), jeweils in der Nähe der Kante. Dann ist der Wert
/// in jedem Dreieck linear: Ecken werden genau getroffen, und auch schmale Spitzen gehen nicht
/// verloren.
fn grenzen_teilen(netz: &mut Netz, s: &Schneider) {
    match &s.art {
        Art::Linie { e1, e2, q, len, gehrung, .. } => {
            let m = len.len();
            let alles = ([f64::MIN; 3], [f64::MAX; 3]);
            let lmax = laengste_kante(netz, alles.0, alles.1);
            for (j, w) in gehrung.iter().enumerate() {
                if len2(*w) == 0.0 {
                    continue;
                }
                let w = [w[0] / len2(*w), w[1] / len2(*w)];
                let senk = [-w[1], w[0]];
                let nm = add(mul(*e1, senk[0]), mul(*e2, senk[1]));
                let c0 = dot2(q[j], senk);
                let r = len[(j + m - 1) % m].max(len[j % m]) + 2.0 * lmax + 1.0;
                let (qj, e1, e2) = (q[j], *e1, *e2);
                ebene_teilen(netz, nm, c0, alles.0, alles.1, |c| dot2(sub2([dot(c, e1), dot(c, e2)], qj), w).abs() <= r);
            }
        }
        Art::Konvex { d } => {
            for k in &s.kanten {
                let (i, j) = (k.seiten[0], k.seiten[1]);
                let nm = sub(s.seiten[i].n, s.seiten[j].n);
                let ln = laenge(nm);
                if ln < 1e-9 {
                    continue;
                }
                let nm = mul(nm, 1.0 / ln);
                let c0 = (d[i] - d[j]) / ln;
                let (a, b) = (s.ecken[k.a], s.ecken[k.b]);
                let kl = laenge(sub(b, a));
                let (mut lo, mut hi) = ([0.0; 3], [0.0; 3]);
                for x in 0..3 {
                    lo[x] = a[x].min(b[x]) - kl;
                    hi[x] = a[x].max(b[x]) + kl;
                }
                let lmax = laengste_kante(netz, lo, hi);
                let r = kl + 2.0 * lmax;
                for x in 0..3 {
                    lo[x] = a[x].min(b[x]) - r;
                    hi[x] = a[x].max(b[x]) + r;
                }
                let ab = sub(b, a);
                ebene_teilen(netz, nm, c0, lo, hi, |c| {
                    let t = (dot(sub(c, a), ab) / (kl * kl).max(1e-18)).clamp(0.0, 1.0);
                    laenge(sub(c, add(a, mul(ab, t)))) <= r
                });
            }
        }
    }
}

// ------------------------------------------------------------------ Schneiden

/// Eckpunkt einer Schleife: wechselt von Seite `von` auf Seite `nach`
#[derive(Clone, Copy)]
struct Eck {
    von: usize,
    nach: usize,
}

/// Ein Teil frei schneiden
fn teil_schneiden(m: &Modell, teil_nr: usize, s: &Schneider) -> Result<(Modell, Bericht), Fehler> {
    let teil = m.teile.get(teil_nr).ok_or_else(|| fehler(format!("Teil {teil_nr} gibt es nicht.")))?;
    // Die Uhr läuft nur beim Messen: im Browser (WebAssembly) gibt es Instant nicht
    let uhr = std::env::var_os("FW_ZEIT").map(|_| std::time::Instant::now());
    let mut netz: Netz = verfeinern::verfeinern(teil);
    let war_dicht = netz.offene_kanten() == 0;
    if let Some(uhr) = &uhr {
        eprintln!("ZEIT verfeinern {:?}", uhr.elapsed());
    }
    if let Some((lo, hi)) = s.box_ {
        let trifft = netz.punkte.iter().any(|p| (0..3).all(|k| p[k] >= lo[k] && p[k] <= hi[k]));
        if !trifft {
            return Err(fehler("Der Körper trifft das Teil nicht."));
        }
    }
    let gestochen: HashSet<u32> = match s.art {
        Art::Linie { .. } => {
            grenzen_teilen(&mut netz, s);
            HashSet::new()
        }
        Art::Konvex { .. } => {
            sehnen_teilen(&mut netz, s);
            einstechen(&mut netz, s)
        }
    };

    if let Some(uhr) = &uhr {
        eprintln!("ZEIT teilen {:?}", uhr.elapsed());
    }
    // Werte: nur wo es zählt genau rechnen (Körper: in seinem Quader)
    let mut wert = vec![1e9; netz.punkte.len()];
    match s.box_ {
        None => {
            for (i, p) in netz.punkte.iter().enumerate() {
                wert[i] = s.wert(*p);
            }
        }
        Some(_) => {
            let mut noetig = vec![false; netz.punkte.len()];
            for t in &netz.dreiecke {
                if t.iter().any(|&i| s.in_box(netz.punkte[i as usize])) {
                    for &i in t {
                        noetig[i as usize] = true;
                    }
                }
            }
            for (i, p) in netz.punkte.iter().enumerate() {
                if noetig[i] {
                    wert[i] = s.wert(*p);
                }
            }
        }
    }
    // Keine Ecke genau auf der Schnittfläche: notfalls die Fläche um ein paar Tausendstel mm
    // verschieben (sonst schneidet eine Kante zwischen zwei Seiten quer durch)
    // (Einstichpunkte liegen genau auf den Kanten des Körpers: sie zählen als knapp innen.)
    // Körper: er ist schon ein Hauch verschoben; ein Versatz würde seine Ecken vom Einstich wegrücken
    let versuche: &[i32] = if gestochen.is_empty() { &[0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5] } else { &[0] };
    let versatz = versuche
        .iter()
        .copied()
        .map(|k| k as f64 * 0.002)
        .min_by_key(|d| wert.iter().enumerate().filter(|(i, w)| (**w - d).abs() < NAH && !gestochen.contains(&(*i as u32))).count())
        .unwrap_or(0.0);
    if std::env::var_os("FW_DEBUG").is_some() {
        let nahe: Vec<(usize, f64)> = wert.iter().enumerate().filter(|(i, w)| w.abs() < NAH && !gestochen.contains(&(*i as u32))).map(|(i, w)| (i, *w)).take(10).collect();
        eprintln!("Versatz {versatz}, {} gestochen, nahe bei 0: {nahe:?}", gestochen.len());
        for (i, _) in &nahe {
            eprintln!("   {:?}", netz.punkte[*i]);
        }
    }
    for (i, w) in wert.iter_mut().enumerate() {
        *w -= versatz;
        if gestochen.contains(&(i as u32)) && versatz == 0.0 {
            *w = -NAH;
        } else if w.abs() < NAH {
            *w = if *w < 0.0 { -NAH } else { NAH };
        }
    }
    if wert.iter().all(|&w| w > 0.0) || wert.iter().all(|&w| w < 0.0) {
        return Err(fehler(match s.art {
            Art::Linie { .. } => "Die Schnittlinie trifft das Teil nicht.",
            Art::Konvex { .. } => "Der Körper trifft das Teil nicht.",
        }));
    }
    if let Some(uhr) = &uhr {
        eprintln!("ZEIT werte {:?}", uhr.elapsed());
    }
    let genau = |a: V, b: V, wa: f64, wb: f64| s.nullstelle(a, b, wa, wb);
    let z = zerlegen_mit(&netz, &wert, if matches!(s.art, Art::Konvex { .. }) { Some(&genau) } else { None })?;
    if z.schleifen.is_empty() {
        return Err(fehler(if z.offen > 0 {
            "Das Teil ist an der Schnittstelle nicht geschlossen, so lässt sich keine Schnittfläche bilden."
        } else {
            "Der Schnitt trifft die Oberfläche des Teils nicht (liegt er ganz im Teil?)."
        }));
    }
    if let Some(uhr) = &uhr {
        eprintln!("ZEIT zerlegen {:?}", uhr.elapsed());
    }
    let n0 = netz.punkte.len() as u32;
    let crate::schneiden::Zerlegt { mut punkte, mut dreiecke, mut farbe, mut oben, schleifen, mut kantenfarbe, auf_kante, offen } = z;

    // Körper (Schalen) des Netzes
    let (schale_von, _) = alle_gruppen(&netz.dreiecke);
    let mut punkt_schale = vec![0u32; netz.punkte.len()];
    for (t, &sch) in netz.dreiecke.iter().zip(&schale_von) {
        for &i in t {
            punkt_schale[i as usize] = sch;
        }
    }

    // Schleifen an den Seitenwechseln teilen
    let mut teilungen: HashMap<(u32, u32), Vec<(f64, u32)>> = HashMap::new();
    let mut ecks: HashMap<u32, Eck> = HashMap::new();
    let mut neue_schleifen: Vec<(Vec<u32>, u32)> = Vec::new();
    for l in &schleifen {
        let schale = l.iter().find_map(|v| auf_kante.get(v)).map(|e| punkt_schale[e.0 as usize]).unwrap_or(0);
        let zonen: Vec<usize> = l.iter().map(|&v| s.zone(punkte[v as usize])).collect();
        let mut neu: Vec<u32> = Vec::with_capacity(l.len() + 8);
        let mut eck_an: Vec<Option<Eck>> = Vec::with_capacity(l.len() + 8);
        let k = l.len();
        for i in 0..k {
            let (va, vb) = (l[i], l[(i + 1) % k]);
            neu.push(va);
            eck_an.push(None);
            if zonen[i] == zonen[(i + 1) % k] {
                continue;
            }
            let (pa, pb) = (punkte[va as usize], punkte[vb as usize]);
            for (t, von, nach) in s.wechsel(pa, pb, zonen[i], zonen[(i + 1) % k]) {
                let laenge_ab = laenge(sub(pb, pa));
                if t * laenge_ab < 1e-7 {
                    // auf va
                    let x = eck_an.last_mut().unwrap();
                    *x = Some(match x {
                        Some(e) => Eck { von: e.von, nach },
                        None => Eck { von, nach },
                    });
                    continue;
                }
                if (1.0 - t) * laenge_ab < 1e-7 {
                    // auf vb: als eigener Eintrag merken, wird beim nächsten Punkt gesetzt
                    neu.push(u32::MAX);
                    eck_an.push(Some(Eck { von, nach }));
                    continue;
                }
                punkte.push(add(pa, mul(sub(pb, pa), t)));
                let mp = (punkte.len() - 1) as u32;
                let schl = ungerichtet(va, vb);
                let t_klein = if schl.0 == va { t } else { 1.0 - t };
                teilungen.entry(schl).or_default().push((t_klein, mp));
                if let Some(&f) = kantenfarbe.get(&(va, vb)) {
                    kantenfarbe.insert((va, mp), f);
                    kantenfarbe.insert((mp, vb), f);
                }
                neu.push(mp);
                eck_an.push(Some(Eck { von, nach }));
            }
        }
        // „auf vb“-Einträge auf den folgenden Punkt legen
        let mut sauber: Vec<u32> = Vec::with_capacity(neu.len());
        let mut sauber_eck: Vec<Option<Eck>> = Vec::with_capacity(neu.len());
        let mut wartend: Option<Eck> = None;
        for (v, e) in neu.iter().zip(&eck_an) {
            if *v == u32::MAX {
                wartend = Some(match wartend {
                    Some(w) => Eck { von: w.von, nach: e.unwrap().nach },
                    None => e.unwrap(),
                });
                continue;
            }
            let e = match (wartend.take(), e) {
                (Some(w), Some(x)) => Some(Eck { von: w.von, nach: x.nach }),
                (Some(w), None) => Some(w),
                (None, x) => *x,
            };
            sauber.push(*v);
            sauber_eck.push(e);
        }
        if let Some(w) = wartend {
            sauber_eck[0] = Some(match sauber_eck[0] {
                Some(x) => Eck { von: w.von, nach: x.nach },
                None => w,
            });
        }
        // Ecken, die nichts wechseln, fallen weg
        for e in sauber_eck.iter_mut() {
            if e.is_some_and(|x| x.von == x.nach) {
                *e = None;
            }
        }
        // Flackern: hin und gleich wieder zurück
        loop {
            let idx: Vec<usize> = (0..sauber.len()).filter(|&i| sauber_eck[i].is_some()).collect();
            let mut weg = false;
            if idx.len() >= 2 {
                for w in 0..idx.len() {
                    let (i, j) = (idx[w], idx[(w + 1) % idx.len()]);
                    let (a, b) = (sauber_eck[i].unwrap(), sauber_eck[j].unwrap());
                    if a.nach != b.von || b.nach != a.von {
                        continue;
                    }
                    let mut lang = 0.0;
                    let mut x = i;
                    while x != j {
                        let y = (x + 1) % sauber.len();
                        lang += laenge(sub(punkte[sauber[y] as usize], punkte[sauber[x] as usize]));
                        x = y;
                    }
                    if lang < FLACKERN {
                        sauber_eck[i] = None;
                        sauber_eck[j] = None;
                        weg = true;
                        break;
                    }
                }
            }
            if !weg {
                break;
            }
        }
        for (v, e) in sauber.iter().zip(&sauber_eck) {
            if let Some(e) = e {
                ecks.insert(*v, *e);
            }
        }
        neue_schleifen.push((sauber, schale));
    }

    // Dreiecke an den neuen Eckpunkten teilen (beide Seiten der Schleifenkante)
    if !teilungen.is_empty() {
        let mut arbeit: Vec<usize> = (0..dreiecke.len()).filter(|&i| dreiecke[i].iter().filter(|&&v| v >= n0).count() >= 2).collect();
        while let Some(ti) = arbeit.pop() {
            let t = dreiecke[ti];
            let mut getan = false;
            for j in 0..3 {
                let (a, b, c) = (t[j], t[(j + 1) % 3], t[(j + 2) % 3]);
                let Some(liste) = teilungen.get(&ungerichtet(a, b)) else { continue };
                let mut pkt: Vec<(f64, u32)> = liste.iter().map(|&(tk, mp)| (if a < b { tk } else { 1.0 - tk }, mp)).collect();
                pkt.sort_by(|x, y| x.0.total_cmp(&y.0));
                let mut kette = vec![a];
                kette.extend(pkt.iter().map(|x| x.1));
                kette.push(b);
                let (f, o) = (farbe[ti], oben[ti]);
                dreiecke[ti] = [kette[0], kette[1], c];
                for w in 1..kette.len() - 1 {
                    dreiecke.push([kette[w], kette[w + 1], c]);
                    farbe.push(f);
                    oben.push(o);
                    arbeit.push(dreiecke.len() - 1);
                }
                arbeit.push(ti);
                getan = true;
                break;
            }
            if getan {
                // Die geteilte Kante ist in diesem Dreieck erledigt; die Teilung bleibt für das Nachbardreieck
                continue;
            }
        }
        // Prüfen, dass jede Teilung zweimal benutzt wurde, geschieht über die Dichtheit am Ende
    }

    // Bögen je Seite
    struct Bogen {
        punkte: Vec<u32>,
        seite: usize,
        schale: u32,
        start: Option<u32>,
        ende: Option<u32>,
    }
    let mut boegen: Vec<Bogen> = Vec::new();
    let mut eckzahl_kante: Vec<HashMap<u32, usize>> = vec![HashMap::new(); s.kanten.len()]; // je Kante: Schale → Zahl der Eckpunkte
    for (l, schale) in &neue_schleifen {
        let k = l.len();
        let idx: Vec<usize> = (0..k).filter(|&i| ecks.contains_key(&l[i])).collect();
        if idx.is_empty() {
            // ganze Schleife auf einer Seite: Seite nach Mehrheit
            let mut zahl: HashMap<usize, usize> = HashMap::new();
            for i in 0..k {
                let mitte = mul(add(punkte[l[i] as usize], punkte[l[(i + 1) % k] as usize]), 0.5);
                *zahl.entry(s.zone(mitte)).or_default() += 1;
            }
            let seite = zahl.into_iter().max_by_key(|x| (x.1, usize::MAX - x.0)).map(|x| x.0).unwrap_or(0);
            boegen.push(Bogen { punkte: l.clone(), seite, schale: *schale, start: None, ende: None });
            continue;
        }
        for w in 0..idx.len() {
            let (i, j) = (idx[w], idx[(w + 1) % idx.len()]);
            let mut p = vec![l[i]];
            let mut x = i;
            loop {
                x = (x + 1) % k;
                p.push(l[x]);
                if x == j {
                    break;
                }
            }
            let (a, b) = (ecks[&l[i]], ecks[&l[j]]);
            if a.nach != b.von {
                return Err(fehler("Die Schnittfläche ließ sich nicht schließen (Seitenwechsel passen nicht). Verschieb die Punkte ein wenig und versuch es noch einmal."));
            }
            boegen.push(Bogen { punkte: p, seite: a.nach, schale: *schale, start: Some(l[i]), ende: Some(l[j]) });
        }
    }

    // Lage jedes Eckpunkts auf dem Rand der beiden Seiten: (Randkante, Abstand vom Anfang, Kante)
    let lage_auf = |seite: usize, andere: usize, p: V| -> Option<(usize, f64, usize)> {
        let sd = &s.seiten[seite];
        let mut best: Option<(f64, usize, f64, usize)> = None;
        let nachbar = sd.rand_kante.iter().any(|k| k.is_some_and(|k| s.kanten[k].seiten.contains(&andere)));
        for (e, k) in sd.rand_kante.iter().enumerate() {
            let Some(k) = *k else { continue };
            // Wechsel zu einer Seite, die nur an einer Ecke angrenzt: nächste Kante
            if nachbar && !s.kanten[k].seiten.contains(&andere) {
                continue;
            }
            let a = s.ecken[sd.rand[e]];
            let b = s.ecken[sd.rand[(e + 1) % sd.rand.len()]];
            let ab = sub(b, a);
            let l = laenge(ab);
            let t = (dot(sub(p, a), ab) / (l * l).max(1e-18)).clamp(0.0, 1.0);
            let abst = laenge(sub(add(a, mul(ab, t)), p));
            if best.is_none_or(|x| abst < x.0) {
                best = Some((abst, e, t * l, k));
            }
        }
        best.map(|x| (x.1, x.2, x.3))
    };
    // Ereignisse je (Seite, Schale): (Randkante, Abstand, Eckpunkt, endet hier ein Bogen?)
    let mut ereignisse: HashMap<(usize, u32), Vec<(usize, f64, u32, bool)>> = HashMap::new();
    for b in &boegen {
        for (eck, endet) in [(b.start, false), (b.ende, true)] {
            let Some(v) = eck else { continue };
            let e = ecks[&v];
            let andere = if endet { e.nach } else { e.von };
            let (re, abst, k) = lage_auf(b.seite, andere, punkte[v as usize])
                .ok_or_else(|| fehler("Die Schnittfläche ließ sich nicht schließen (Ecke ohne Kante). Verschieb die Punkte ein wenig und versuch es noch einmal."))?;
            ereignisse.entry((b.seite, b.schale)).or_default().push((re, abst, v, endet));
            if endet {
                *eckzahl_kante[k].entry(b.schale).or_default() += 1;
            }
        }
    }
    for liste in ereignisse.values_mut() {
        liste.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));
    }
    let debug = std::env::var_os("FW_DEBUG").is_some();
    if debug {
        if let Art::Linie { e1, e2, q, .. } = &s.art {
            eprintln!("Linie 2D: {:?}", q);
            let mut ek: Vec<_> = ecks.iter().collect();
            ek.sort_by_key(|x| *x.0);
            for (v, e) in ek {
                let p = punkte[*v as usize];
                eprintln!("  Eck {v}: ({:.4}, {:.4}) z {:.2} {}→{}", dot(p, *e1), dot(p, *e2), p[2], e.von, e.nach);
            }
        }
        for (i, b) in boegen.iter().enumerate() {
            let p0 = punkte[b.punkte[0] as usize];
            let p1 = punkte[*b.punkte.last().unwrap() as usize];
            eprintln!("Bogen {i}: Seite {} Schale {} {} Punkte {:?} -> {:?} start {:?} ende {:?}", b.seite, b.schale, b.punkte.len(), p0, p1, b.start, b.ende);
        }
        let mut ks: Vec<_> = ereignisse.iter().collect();
        ks.sort_by_key(|x| *x.0);
        for (k, l) in ks {
            eprintln!("Ereignisse {k:?}: {:?}", l.iter().map(|x| (x.0, (x.1 * 1000.0).round() / 1000.0, x.2, x.3)).collect::<Vec<_>>());
        }
    }

    // Ecken des Körpers: im Teil? (je Schale; Linie: alle draußen)
    let schalen: Vec<u32> = {
        let mut x: Vec<u32> = boegen.iter().map(|b| b.schale).collect();
        x.sort_unstable();
        x.dedup();
        x
    };
    let mut drin: HashMap<u32, Vec<bool>> = HashMap::new();
    for &sch in &schalen {
        let zustand = match s.art {
            Art::Linie { .. } => vec![false; s.ecken.len()],
            Art::Konvex { .. } => {
                let eigene: Vec<[u32; 3]> = netz.dreiecke.iter().zip(&schale_von).filter(|x| *x.1 == sch).map(|x| *x.0).collect();
                let mut z: Vec<Option<bool>> = vec![None; s.ecken.len()];
                let mut nachbarn: Vec<Vec<(usize, usize)>> = vec![Vec::new(); s.ecken.len()];
                for (ki, k) in s.kanten.iter().enumerate() {
                    nachbarn[k.a].push((k.b, ki));
                    nachbarn[k.b].push((k.a, ki));
                }
                for start in 0..s.ecken.len() {
                    if z[start].is_some() {
                        continue;
                    }
                    z[start] = Some(drinnen(&netz.punkte, &eigene, s.ecken[start]));
                    let mut stapel = vec![start];
                    while let Some(e) = stapel.pop() {
                        for &(w, ki) in &nachbarn[e] {
                            let wechsel = eckzahl_kante[ki].get(&sch).copied().unwrap_or(0) % 2 == 1;
                            let soll = z[e].unwrap() != wechsel;
                            match z[w] {
                                None => {
                                    z[w] = Some(soll);
                                    stapel.push(w);
                                }
                                Some(x) if x != soll => {
                                    return Err(fehler("Die Schnittfläche ließ sich nicht schließen (Ecken des Körpers widersprüchlich). Verschieb den Körper ein wenig und versuch es noch einmal."));
                                }
                                _ => {}
                            }
                        }
                    }
                }
                z.into_iter().map(|x| x.unwrap_or(false)).collect()
            }
        };
        drin.insert(sch, zustand);
    }

    // Je Seite und Schale die Fläche schließen
    let mut ecke_punkt: HashMap<usize, u32> = HashMap::new();
    let mut deckel: Vec<([u32; 3], u8)> = Vec::new();
    let mut flaechen = 0;
    let mut gruppen_liste: Vec<(usize, u32)> = boegen.iter().map(|b| (b.seite, b.schale)).collect();
    // Seiten ganz im Teil (Körper): ohne Bögen
    if let Art::Konvex { .. } = s.art {
        for &sch in &schalen {
            let z = &drin[&sch];
            for (si, sd) in s.seiten.iter().enumerate() {
                if !ereignisse.contains_key(&(si, sch)) && sd.rand.iter().all(|&e| z[e]) {
                    gruppen_liste.push((si, sch));
                }
            }
        }
    }
    gruppen_liste.sort_unstable();
    gruppen_liste.dedup();
    let haeufigste = |je: HashMap<u8, f64>| je.into_iter().max_by(|x, y| x.1.total_cmp(&y.1).then(y.0.cmp(&x.0))).map(|x| x.0);
    let mut alle_farben: HashMap<u8, f64> = HashMap::new();
    for ((a, b), f) in &kantenfarbe {
        *alle_farben.entry(*f).or_default() += laenge(sub(punkte[*b as usize], punkte[*a as usize]));
    }
    let grundfarbe = haeufigste(alle_farben).unwrap_or(teil.grund);
    for (si, sch) in gruppen_liste {
        let sd = &s.seiten[si];
        let nr = sd.rand.len();
        let leer = Vec::new();
        let ev = ereignisse.get(&(si, sch)).unwrap_or(&leer);
        let z = &drin[&sch];
        let mut vielecke: Vec<Vec<u32>> = Vec::new();
        let mut je_farbe: HashMap<u8, f64> = HashMap::new();
        let meine: Vec<usize> = (0..boegen.len()).filter(|&i| boegen[i].seite == si && boegen[i].schale == sch).collect();
        for &i in &meine {
            let p = &boegen[i].punkte;
            for w in 0..p.len() - usize::from(boegen[i].start.is_some()) {
                let (a, b) = (p[w], p[(w + 1) % p.len()]);
                if let Some(&f) = kantenfarbe.get(&(a, b)) {
                    *je_farbe.entry(f).or_default() += laenge(sub(punkte[b as usize], punkte[a as usize]));
                }
            }
        }
        // geschlossene Schleifen auf dieser Seite
        for &i in &meine {
            if boegen[i].start.is_none() {
                vielecke.push(boegen[i].punkte.clone());
            }
        }
        // Bögen über den Rand verbinden
        let mut benutzt: HashSet<usize> = HashSet::new();
        let start_von: HashMap<u32, usize> = meine.iter().filter_map(|&i| boegen[i].start.map(|v| (v, i))).collect();
        for &i0 in &meine {
            if boegen[i0].start.is_none() || benutzt.contains(&i0) {
                continue;
            }
            let mut vieleck: Vec<u32> = Vec::new();
            let mut i = i0;
            loop {
                if !benutzt.insert(i) {
                    return Err(fehler("Die Schnittfläche ließ sich nicht schließen (Rand doppelt). Verschieb die Punkte ein wenig und versuch es noch einmal."));
                }
                vieleck.extend(&boegen[i].punkte);
                let ende = boegen[i].ende.unwrap();
                let pos = ev.iter().position(|x| x.2 == ende && x.3).ok_or_else(|| fehler("Die Schnittfläche ließ sich nicht schließen."))?;
                let naechst = ev[(pos + 1) % ev.len()];
                if naechst.3 {
                    return Err(fehler("Die Schnittfläche ließ sich nicht schließen (Rand läuft falsch). Verschieb die Punkte ein wenig und versuch es noch einmal."));
                }
                // Ecken dazwischen (Rand im Uhrzeigersinn)
                let (e_von, e_bis) = (ev[pos].0, naechst.0);
                let mut e = e_von;
                let ueber = e_bis != e_von || naechst.1 < ev[pos].1;
                if ueber {
                    loop {
                        e = (e + 1) % nr;
                        let ecke = sd.rand[e];
                        if !z[ecke] {
                            return Err(fehler("Die Schnittfläche ließ sich nicht schließen (Rand außerhalb des Teils). Verschieb die Punkte ein wenig und versuch es noch einmal."));
                        }
                        let v = *ecke_punkt.entry(ecke).or_insert_with(|| {
                            punkte.push(s.ecken[ecke]);
                            (punkte.len() - 1) as u32
                        });
                        vieleck.push(v);
                        if e == e_bis {
                            break;
                        }
                    }
                }
                i = start_von[&naechst.2];
                if i == i0 {
                    break;
                }
            }
            vielecke.push(vieleck);
        }
        // Seite ganz im Teil
        if ev.is_empty() && matches!(s.art, Art::Konvex { .. }) && sd.rand.iter().all(|&e| z[e]) {
            let v: Vec<u32> = sd
                .rand
                .iter()
                .map(|&ecke| {
                    *ecke_punkt.entry(ecke).or_insert_with(|| {
                        punkte.push(s.ecken[ecke]);
                        (punkte.len() - 1) as u32
                    })
                })
                .collect();
            vielecke.push(v);
        }
        if vielecke.is_empty() {
            continue;
        }
        let f = haeufigste(je_farbe).unwrap_or(grundfarbe);
        let anker: HashSet<u32> = ecks.keys().copied().chain(ecke_punkt.values().copied()).collect();
        let dreiecke_deckel = deckel_schliessen(&vielecke, |v| s.eben(si, punkte[v as usize]), |v| anker.contains(&v)).ok_or_else(|| {
            if debug {
                let q: Vec<Vec<[f64; 2]>> = vielecke.iter().map(|vl| vl.iter().map(|&v| s.eben(si, punkte[v as usize])).collect()).collect();
                eprintln!("CDT scheitert Seite {si}: {q:?}");
            }
            fehler("Die Schnittfläche ließ sich nicht schließen (Rand überkreuzt sich). Verschieb die Punkte ein wenig und versuch es noch einmal.")
        })?;
        if debug {
            let fl: f64 = dreiecke_deckel.iter().map(|t| laenge(kreuz(sub(punkte[t[1] as usize], punkte[t[0] as usize]), sub(punkte[t[2] as usize], punkte[t[0] as usize]))) / 2.0).sum();
            let n_ok: f64 = dreiecke_deckel.iter().map(|t| dot(kreuz(sub(punkte[t[1] as usize], punkte[t[0] as usize]), sub(punkte[t[2] as usize], punkte[t[0] as usize])), sd.n) / 2.0).sum();
            eprintln!("Seite {si} Schale {sch}: {} Vielecke, {} Dreiecke, Fläche {fl:.3}, in Normalenrichtung {n_ok:.3}, Ereignisse {}", vielecke.len(), dreiecke_deckel.len(), ev.len());
            if fl - n_ok > 0.01 {
                let dd = if let Art::Konvex { d } = &s.art { d[si] } else { 0.0 };
                for vl in &vielecke {
                    eprintln!("   Abstände: {:?}", vl.iter().map(|&v| ((dot(sd.n, punkte[v as usize]) - dd) * 1000.0).round() / 1000.0).collect::<Vec<_>>());
                    eprintln!("   Zonen: {:?} Ecks {:?}", vl.iter().map(|&v| s.zone(punkte[v as usize])).collect::<Vec<_>>(), vl.iter().map(|v| ecks.get(v).map(|e| (e.von, e.nach))).collect::<Vec<_>>());
                }
            }
        }
        deckel.extend(dreiecke_deckel.into_iter().map(|t| (t, f)));
        flaechen += 1;
    }

    // Beide Seiten zusammenstellen
    let mut seiten: [(Vec<[u32; 3]>, Vec<u8>, Vec<bool>); 2] = Default::default();
    for ((t, &f), &o) in dreiecke.iter().zip(&farbe).zip(&oben) {
        let x = &mut seiten[usize::from(o)];
        x.0.push(*t);
        x.1.push(f);
        x.2.push(false);
    }
    for &(t, f) in &deckel {
        for (k, d) in [(0, t), (1, umgedreht(t))] {
            seiten[k].0.push(d);
            seiten[k].1.push(f);
            seiten[k].2.push(true);
        }
    }
    let mut bericht = Bericht { flaechen, ..Default::default() };
    if !war_dicht || offen > 0 {
        bericht.hinweise.push("Das Teil war schon vorher nicht ganz geschlossen (Löcher im Netz). Bambu Studio repariert das meist beim Slicen.".into());
    }
    if let Some(uhr) = &uhr {
        eprintln!("ZEIT deckel {:?}", uhr.elapsed());
    }
    let r = stuecke_bauen(m, teil_nr, &punkte, &seiten, &[], |x| (s.wert(x) - versatz).abs(), war_dicht, true, false, bericht);
    if let Some(uhr) = &uhr {
        eprintln!("ZEIT stuecke {:?}", uhr.elapsed());
    }
    r
}

/// Schließt die Vielecke einer Seite (Rand im Uhrzeigersinn um das Material). Winzige
/// Rückwärtszacken und Doppelpunkte (Rechenrauschen an Ecken, unter 1 µm) kommen nicht in die
/// Triangulierung, sondern werden mit einem Fächer angeschlossen, damit alles dicht bleibt.
/// Liefert die Dreiecke so gedreht, wie die Seite mit negativem Wert sie braucht.
fn deckel_schliessen(vielecke: &[Vec<u32>], eben: impl Fn(u32) -> [f64; 2], anker: impl Fn(u32) -> bool) -> Option<Vec<[u32; 3]>> {
    const EPS: f64 = 1e-3;
    let mut aus: Vec<[u32; 3]> = Vec::new();
    let mut behalten: Vec<Vec<u32>> = Vec::new();
    let faecher = |kette: &[u32], aus: &mut Vec<[u32; 3]>| {
        for i in 1..kette.len() - 1 {
            aus.push([kette[0], kette[i + 1], kette[i]]);
        }
    };
    for vl in vielecke {
        let n = vl.len();
        let q: Vec<[f64; 2]> = vl.iter().map(|&v| eben(v)).collect();
        let mut drin = vec![true; n];
        let mut vor: Vec<usize> = (0..n).map(|i| (i + n - 1) % n).collect();
        let mut nach: Vec<usize> = (0..n).map(|i| (i + 1) % n).collect();
        let mut zahl = n;
        loop {
            let mut geaendert = false;
            for i in 0..n {
                if !drin[i] || zahl <= 3 || anker(vl[i]) {
                    continue;
                }
                let (p, x, r) = (q[vor[i]], q[i], q[nach[i]]);
                let (px, xr) = (sub2(x, p), sub2(r, x));
                let nah = len2(px) < EPS || len2(xr) < EPS;
                let pr = sub2(r, p);
                let abst = if len2(pr) < 1e-12 { len2(px) } else { kreuz2(pr, px).abs() / len2(pr) };
                let spitze = dot2(px, xr) < 0.0 && abst < EPS;
                if nah || spitze {
                    drin[i] = false;
                    nach[vor[i]] = nach[i];
                    vor[nach[i]] = vor[i];
                    zahl -= 1;
                    geaendert = true;
                }
            }
            if !geaendert {
                break;
            }
        }
        if std::env::var_os("FW_DEBUG").is_some() && zahl < n {
            eprintln!("  Vieleck {n} Punkte, {} weggelassen", n - zahl);
        }
        if zahl < 3 || (0..n).filter(|&i| drin[i]).count() < 3 {
            faecher(vl, &mut aus);
            continue;
        }
        // Ketten weggelassener Punkte zwischen zwei behaltenen: Fächer
        let start = (0..n).find(|&i| drin[i]).unwrap();
        let mut i = start;
        let mut rest: Vec<u32> = Vec::new();
        loop {
            rest.push(vl[i]);
            let j = nach[i];
            if j != (i + 1) % n {
                let mut kette = vec![vl[i]];
                let mut k = (i + 1) % n;
                while k != j {
                    kette.push(vl[k]);
                    k = (k + 1) % n;
                }
                kette.push(vl[j]);
                faecher(&kette, &mut aus);
            }
            i = j;
            if i == start {
                break;
            }
        }
        behalten.push(rest);
    }
    if !behalten.is_empty() {
        let q: Vec<Vec<[f64; 2]>> = behalten.iter().map(|vl| vl.iter().map(|&v| eben(v)).collect()).collect();
        let (p2, ds2) = triangulieren_alle(&q, &[], None)?;
        let global: Vec<u32> = behalten.concat();
        if p2.len() != global.len() {
            return None;
        }
        for t in &ds2 {
            let g = [global[t[0]], global[t[1]], global[t[2]]];
            aus.push(if orient(p2[t[0]], p2[t[1]], p2[t[2]]) > 0.0 { g } else { umgedreht(g) });
        }
    }
    Some(aus)
}

fn teil_box(m: &Modell, nr: usize) -> Option<(V, V)> {
    let t = m.teile.get(nr)?;
    let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
    for p in &t.positionen {
        for k in 0..3 {
            lo[k] = lo[k].min(p[k] as f64);
            hi[k] = hi[k].max(p[k] as f64);
        }
    }
    (lo[0] <= hi[0]).then_some((lo, hi))
}

/// Mehrere Teile frei schneiden (z. B. alle unter der Linie). Teile, die der Schnitt nicht
/// trifft, bleiben still, wie sie sind; nur wenn gar keins geschnitten wird, gibt es einen
/// Fehler. `entfernen`: dieses Teil danach löschen (der Körper, der als Form diente).
pub fn frei_schneiden(m: &Modell, auftraege: &[FreiAuftrag], entfernen: Option<usize>) -> Result<(Modell, Bericht), Fehler> {
    let mut liste = auftraege.to_vec();
    liste.retain(|a| Some(a.teil) != entfernen);
    // hinten anfangen, dann bleiben die Nummern der vorderen Teile gültig
    liste.sort_by(|a, b| b.teil.cmp(&a.teil));
    liste.dedup_by_key(|a| a.teil);
    if liste.is_empty() {
        return Err(fehler("Es ist kein Teil zum Schneiden gewählt."));
    }
    let mut modell = m.clone();
    let mut entfernen = entfernen;
    let mut schnitte: Vec<(usize, usize)> = Vec::new();
    let mut bericht = Bericht::default();
    let mut fehler_liste: Vec<(String, Fehler)> = Vec::new();
    let mut zahl = 0;
    for a in &liste {
        let name = modell.teile.get(a.teil).map(|t| t.name.clone()).unwrap_or_default();
        let schneider = match &a.form {
            Form::Linie { richtung, punkte, geschlossen } => {
                let (lo, hi) = teil_box(&modell, a.teil).ok_or_else(|| fehler("Dieses Teil gibt es nicht."))?;
                Schneider::linie(*richtung, punkte, *geschlossen, lo, hi)?
            }
            Form::Koerper { koerper, versatz } => {
                // Nummer des Körpers im schon zerschnittenen Modell
                let nr = *koerper + schnitte.iter().filter(|(t, _)| *t < *koerper).map(|(_, d)| d).sum::<usize>();
                let k = modell.teile.get(nr).ok_or_else(|| fehler("Den Körper gibt es nicht mehr."))?;
                let pos: Vec<V> = k.positionen.iter().map(|p| [p[0] as f64 + versatz[0], p[1] as f64 + versatz[1], p[2] as f64 + versatz[2]]).collect();
                // Ein Hauch gedreht und verschoben (tausendstel mm), damit keine Kante des Körpers
                // genau in einer Fläche des Modells liegt (z. B. Kugel mittig auf einer Seite)
                let mitte = mul(pos.iter().fold([0.0; 3], |a, p| add(a, *p)), 1.0 / pos.len().max(1) as f64);
                let achse = einheit([0.31, 0.62, 0.72]);
                let (sw, cw) = (0.0004f64.sin(), 0.0004f64.cos());
                let pos: Vec<V> = pos
                    .iter()
                    .map(|p| {
                        let r = sub(*p, mitte);
                        let gedreht = add(add(mul(r, cw), mul(kreuz(achse, r), sw)), mul(achse, dot(achse, r) * (1.0 - cw)));
                        add(add(gedreht, mitte), [0.0021, -0.0013, 0.0017])
                    })
                    .collect();
                Schneider::koerper(&pos, &k.dreiecke)?
            }
        };
        match teil_schneiden(&modell, a.teil, &schneider) {
            Ok((neu, b)) => {
                let dazu = neu.teile.len() - modell.teile.len();
                for st in bericht.stuecke.iter_mut() {
                    if st.teil > a.teil {
                        st.teil += dazu;
                    }
                }
                if let Some(e) = entfernen.as_mut() {
                    if *e > a.teil {
                        *e += dazu;
                    }
                }
                schnitte.push((a.teil, dazu));
                bericht.stuecke.extend(b.stuecke);
                bericht.flaechen += b.flaechen;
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
        let t = e.to_string();
        if !t.contains("trifft") {
            bericht.hinweise.push(format!("„{name}“ blieb ganz: {t}"));
        }
    }
    if let Some(e) = entfernen {
        if e < modell.teile.len() {
            modell.teile.remove(e);
            bericht.stuecke.retain(|s| s.teil != e);
            for s in bericht.stuecke.iter_mut() {
                if s.teil > e {
                    s.teil -= 1;
                }
            }
        }
    }
    bericht.stuecke.sort_by_key(|s| s.teil);
    Ok((modell, bericht))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::teilen::tests::{modell, pruefen, rasterquader};
    use crate::verfeinern::tests::quader;
    use crate::Teil;

    fn volumen(t: &Teil) -> f64 {
        let p: Vec<V> = t.positionen.iter().map(|x| x.map(|y| y as f64)).collect();
        verfeinern::volumen(&p, &t.dreiecke)
    }

    fn linie(punkte: Vec<[f64; 3]>, geschlossen: bool) -> FreiAuftrag {
        FreiAuftrag { teil: 0, form: Form::Linie { richtung: [0.0, 0.0, -1.0], punkte, geschlossen } }
    }

    fn seiten_volumen(neu: &Modell, b: &Bericht) -> [f64; 2] {
        let mut v = [0.0; 2];
        for s in &b.stuecke {
            v[s.seite as usize] += volumen(&neu.teile[s.teil]);
        }
        v
    }

    #[test]
    fn zacke_von_oben() {
        let m = modell(rasterquader(40.0, 4));
        let a = linie(vec![[-10.0, 10.0, 50.0], [20.0, 30.0, 50.0], [50.0, 10.0, 50.0]], false);
        let (neu, b) = frei_schneiden(&m, &[a], None).unwrap();
        pruefen(&neu);
        assert_eq!(neu.teile.len(), 2, "{:?}", b);
        let v = seiten_volumen(&neu, &b);
        // links der Linie (oben in y) liegt innen
        let soll_innen = (1600.0 - 933.333) * 40.0;
        let (i, a) = if (v[0] - soll_innen).abs() < (v[1] - soll_innen).abs() { (v[0], v[1]) } else { (v[1], v[0]) };
        assert!((i - soll_innen).abs() < 8.0, "{v:?}");
        assert!((a - (64000.0 - soll_innen)).abs() < 8.0, "{v:?}");
        // Spitze scharf: ein Punkt der Schnittfläche liegt genau an der Ecke (20, 30)
        let spitz = neu.teile.iter().flat_map(|t| t.positionen.iter()).any(|p| (p[0] - 20.0).abs() < 1e-3 && (p[1] - 30.0).abs() < 1e-3);
        assert!(spitz);
    }

    #[test]
    fn viele_zacken_schraeg() {
        let m = modell(rasterquader(40.0, 4));
        let mut punkte = Vec::new();
        for i in 0..9 {
            punkte.push([-5.0 + i as f64 * 6.25, if i % 2 == 0 { 15.0 } else { 25.0 }, 60.0]);
        }
        let a = FreiAuftrag { teil: 0, form: Form::Linie { richtung: [0.1, -0.15, -1.0], punkte, geschlossen: false } };
        let (neu, b) = frei_schneiden(&m, &[a], None).unwrap();
        pruefen(&neu);
        let v = seiten_volumen(&neu, &b);
        assert!((v[0] + v[1] - 64000.0).abs() < 1.0, "{v:?}");
        assert!(v[0] > 1000.0 && v[1] > 1000.0, "{v:?}");
    }

    #[test]
    fn ausstechform_quadrat() {
        let m = modell(rasterquader(40.0, 4));
        let a = linie(vec![[10.0, 10.0, 50.0], [30.0, 10.0, 50.0], [30.0, 30.0, 50.0], [10.0, 30.0, 50.0]], true);
        let (neu, b) = frei_schneiden(&m, &[a], None).unwrap();
        pruefen(&neu);
        assert_eq!(neu.teile.len(), 2);
        let v = seiten_volumen(&neu, &b);
        assert!((v[0] - 16000.0).abs() < 8.0, "{v:?}");
        assert!((v[1] - 48000.0).abs() < 8.0, "{v:?}");
        // im Uhrzeigersinn gesetzt: gleiches Ergebnis
        let a = linie(vec![[10.0, 30.0, 50.0], [30.0, 30.0, 50.0], [30.0, 10.0, 50.0], [10.0, 10.0, 50.0]], true);
        let (neu, b) = frei_schneiden(&m, &[a], None).unwrap();
        pruefen(&neu);
        let v = seiten_volumen(&neu, &b);
        assert!((v[0] - 16000.0).abs() < 8.0, "{v:?}");
    }

    #[test]
    fn stern_ausstechen() {
        let m = modell(rasterquader(40.0, 8));
        let mut punkte = Vec::new();
        for i in 0..10 {
            let w = std::f64::consts::TAU * i as f64 / 10.0 + 0.1;
            let r = if i % 2 == 0 { 15.0 } else { 7.0 };
            punkte.push([20.0 + r * w.cos(), 20.0 + r * w.sin(), 50.0]);
        }
        let flaeche: f64 = (0..10).map(|i| kreuz2([punkte[i][0], punkte[i][1]], [punkte[(i + 1) % 10][0], punkte[(i + 1) % 10][1]])).sum::<f64>() / 2.0;
        let a = FreiAuftrag { teil: 0, form: Form::Linie { richtung: [0.0, 0.0, 1.0], punkte, geschlossen: true } };
        let (neu, b) = frei_schneiden(&m, &[a], None).unwrap();
        pruefen(&neu);
        let v = seiten_volumen(&neu, &b);
        assert!((v[0] - flaeche * 40.0).abs() < 1.0, "{v:?} {}", flaeche * 40.0);
    }

    #[test]
    fn wuerfel_als_form() {
        let mut m = modell(rasterquader(40.0, 4));
        let mut k = quader([20.0, 20.0, 20.0]);
        for p in k.positionen.iter_mut() {
            for x in p.iter_mut() {
                *x += 30.0;
            }
        }
        k.name = "Würfel".into();
        m.teile.push(k);
        let a = FreiAuftrag { teil: 0, form: Form::Koerper { koerper: 1, versatz: [0.0; 3] } };
        let (neu, b) = frei_schneiden(&m, &[a], Some(1)).unwrap();
        pruefen(&neu);
        assert_eq!(neu.teile.len(), 2, "{:?}", b.stuecke);
        let v = seiten_volumen(&neu, &b);
        assert!((v[0] - 1000.0).abs() < 0.5, "{v:?}");
        assert!((v[1] - 63000.0).abs() < 0.5, "{v:?}");
    }

    #[test]
    fn kugel_als_form() {
        let mut m = modell(rasterquader(40.0, 4));
        // UV-Kugel r = 10 um (40, 20, 20): halb drin
        let (r, c) = (10.0f32, [40.0f32, 20.0, 20.0]);
        let (nu, nv) = (16usize, 10usize);
        let mut pos = vec![[c[0], c[1], c[2] - r]];
        for j in 1..nv {
            let th = std::f32::consts::PI * j as f32 / nv as f32;
            for i in 0..nu {
                let ph = std::f32::consts::TAU * i as f32 / nu as f32;
                pos.push([c[0] + r * th.sin() * ph.cos(), c[1] + r * th.sin() * ph.sin(), c[2] - r * th.cos()]);
            }
        }
        pos.push([c[0], c[1], c[2] + r]);
        let top = (pos.len() - 1) as u32;
        let ring = |j: usize, i: usize| (1 + (j - 1) * nu + i % nu) as u32;
        let mut ds = Vec::new();
        for i in 0..nu {
            ds.push([0, ring(1, i + 1), ring(1, i)]);
            ds.push([top, ring(nv - 1, i), ring(nv - 1, i + 1)]);
        }
        for j in 1..nv - 1 {
            for i in 0..nu {
                ds.push([ring(j, i), ring(j, i + 1), ring(j + 1, i + 1)]);
                ds.push([ring(j, i), ring(j + 1, i + 1), ring(j + 1, i)]);
            }
        }
        let mut k = quader([1.0, 1.0, 1.0]);
        k.name = "Kugel".into();
        k.filament = vec![1; ds.len()];
        k.bemalung = vec![None; ds.len()];
        k.positionen = pos;
        k.dreiecke = ds;
        let kv = volumen(&k);
        m.teile.push(k);
        let a = FreiAuftrag { teil: 0, form: Form::Koerper { koerper: 1, versatz: [0.0; 3] } };
        let (neu, b) = frei_schneiden(&m, &[a], Some(1)).unwrap();
        pruefen(&neu);
        let v = seiten_volumen(&neu, &b);
        assert!((v[0] - kv.abs() / 2.0).abs() < 1.0, "{v:?} {kv}");
        assert!((v[0] + v[1] - 64000.0).abs() < 0.5, "{v:?}");
    }

    #[test]
    fn daneben_und_kaputt() {
        let m = modell(rasterquader(40.0, 4));
        assert!(frei_schneiden(&m, &[linie(vec![[50.0, 0.0, 50.0], [50.0, 40.0, 50.0], [60.0, 40.0, 50.0]], false)], None).is_err());
        // kreuzt sich selbst
        let e = frei_schneiden(&m, &[linie(vec![[0.0, 0.0, 50.0], [40.0, 40.0, 50.0], [40.0, 0.0, 50.0], [0.0, 40.0, 50.0]], false)], None).unwrap_err();
        assert!(e.to_string().contains("kreuzen"), "{e}");
    }
}
