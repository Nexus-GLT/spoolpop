//! Schichtweise reparieren (0.9.7): ein Teil Schicht für Schicht von oben ansehen und die
//! Umrisse einzelner Schichten ändern (Punkte ziehen, wie eine andere Schicht, Mitte aus den
//! Nachbarn, spiegeln). Beim Übernehmen wird das Teil in der Höhe der geänderten Schichten
//! herausgeschnitten. An die Stelle jedes zusammenhängenden Bereichs kommt eine glatte, geschlossene
//! Hülle (0.9.12): unten der Umriss des Originals an der Unterkante, dann der neue Umriss jeder
//! Schicht in ihrer Mitte (dort schneidet der Slicer), oben wieder das Original. So entsteht keine
//! Treppe. Lassen sich die Umrisse nicht zuordnen (z. B. wird aus einem Umriss zwei), wird der
//! Bereich wie früher aus flachen Blöcken je Schicht gebaut.
//!
//! Hülle (oder Blöcke) und die Reste darüber und darunter sind jeder für sich geschlossen und berühren
//! sich nur auf den Bereichsgrenzen. Der Slicer schneidet in der Mitte jeder Schicht und sieht dort
//! nur einen Umriss; die aufeinanderliegenden Deckel stören ihn nicht.
//!
//! Die Umrisse eines Teils sind die echte Materialfläche (0.9.12): Ringe von Hüllen, die sich
//! durchdringen, werden vereinigt.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use crate::schneiden::{alle_schneiden, Auftrag};
use crate::teilen::{fehler, im_vieleck, triangulieren_alle, V};
use crate::{Fehler, Modell, Teil};

/// Ein geschlossener Umriss einer Schicht (von oben gesehen)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Umriss {
    /// Punkte (x, y) in mm; Außenrand gegen den Uhrzeigersinn, Loch im Uhrzeigersinn
    pub punkte: Vec<[f64; 2]>,
    /// Filament je Kante (von `punkte[i]` nach `punkte[i + 1]`), 1-basiert
    pub farben: Vec<u8>,
}

/// Eine neue Schicht: von `unten` bis `oben` (mm) mit diesen Umrissen
#[derive(Debug, Clone, Deserialize)]
pub struct NeueSchicht {
    pub unten: f64,
    pub oben: f64,
    pub umrisse: Vec<Umriss>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Ersetzen {
    pub teil: usize,
    pub schichten: Vec<NeueSchicht>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Bericht {
    /// Zahl der neu gebauten Schichten
    pub schichten: usize,
    pub hinweise: Vec<String>,
}

// ------------------------------------------------------------------ Umrisse lesen

/// Umrisse eines Teils in den Höhen `hoehen` (je Höhe eine Liste). Gerechnet wird mit den
/// Dreiecken, wie sie sind; die Farbe einer Kante ist das Filament ihres Dreiecks.
pub fn umrisse(m: &Modell, teil: usize, hoehen: &[f64]) -> Result<Vec<Vec<Umriss>>, Fehler> {
    let t = m.teile.get(teil).ok_or_else(|| fehler(format!("Teil {teil} gibt es nicht.")))?;
    let p = |i: u32| {
        let x = t.positionen[i as usize];
        [x[0] as f64, x[1] as f64, x[2] as f64]
    };
    // Gleiche Punkte erkennen (manche Dateien haben je Dreieck eigene Ecken)
    let schluessel = |a: V| [(a[0] * 1e4).round() as i64, (a[1] * 1e4).round() as i64, (a[2] * 1e4).round() as i64];
    let mut alle = Vec::with_capacity(hoehen.len());
    for &z in hoehen {
        // Strecken: Start- und Endschlüssel (Kante), Punkte, Farbe
        let mut strecken: Vec<([[i64; 3]; 2], [[i64; 3]; 2], [f64; 2], [f64; 2], u8)> = Vec::new();
        for (ti, d) in t.dreiecke.iter().enumerate() {
            let q = [p(d[0]), p(d[1]), p(d[2])];
            // genau auf der Höhe zählt als knapp darüber
            let w: [f64; 3] = q.map(|x| if x[2] - z == 0.0 { 1e-9 } else { x[2] - z });
            if (w[0] > 0.0) == (w[1] > 0.0) && (w[1] > 0.0) == (w[2] > 0.0) {
                continue;
            }
            let mut stellen: Vec<([[i64; 3]; 2], [f64; 2])> = Vec::with_capacity(2);
            for k in 0..3 {
                let (a, b) = (k, (k + 1) % 3);
                if (w[a] > 0.0) == (w[b] > 0.0) {
                    continue;
                }
                let s = w[a] / (w[a] - w[b]);
                let x = [q[a][0] + (q[b][0] - q[a][0]) * s, q[a][1] + (q[b][1] - q[a][1]) * s];
                let (ka, kb) = (schluessel(q[a]), schluessel(q[b]));
                stellen.push((if ka < kb { [ka, kb] } else { [kb, ka] }, x));
            }
            if stellen.len() != 2 {
                continue;
            }
            // Richtung: Material links (von oben gesehen)
            let n = kreuz3(sub3(q[1], q[0]), sub3(q[2], q[0]));
            let d = [stellen[1].1[0] - stellen[0].1[0], stellen[1].1[1] - stellen[0].1[1]];
            let f = t.filament.get(ti).copied().unwrap_or(t.grund);
            if d[0] * n[1] - d[1] * n[0] < 0.0 {
                strecken.push((stellen[0].0, stellen[1].0, stellen[0].1, stellen[1].1, f));
            } else {
                strecken.push((stellen[1].0, stellen[0].0, stellen[1].1, stellen[0].1, f));
            }
        }
        // Zu Schleifen verbinden
        let mut ab: HashMap<[[i64; 3]; 2], usize> = HashMap::with_capacity(strecken.len());
        for (i, s) in strecken.iter().enumerate() {
            ab.insert(s.0, i);
        }
        let mut benutzt = vec![false; strecken.len()];
        let mut liste = Vec::new();
        // Offene Ketten (Loch im Modell): Punkte, Farben, Endpunkt der letzten Strecke
        let mut offen: Vec<(Vec<[f64; 2]>, Vec<u8>, [f64; 2])> = Vec::new();
        for start in 0..strecken.len() {
            if benutzt[start] {
                continue;
            }
            let mut punkte = Vec::new();
            let mut farben = Vec::new();
            let mut i = start;
            let mut zu = false;
            loop {
                benutzt[i] = true;
                punkte.push(strecken[i].2);
                farben.push(strecken[i].4);
                match ab.get(&strecken[i].1) {
                    Some(&j) if j == start => {
                        zu = true;
                        break;
                    }
                    Some(&j) if !benutzt[j] => i = j,
                    _ => break,
                }
            }
            if zu {
                if punkte.len() >= 3 {
                    aufraeumen(&mut punkte, &mut farben);
                    if punkte.len() >= 3 && flaeche(&punkte).abs() > 1e-6 {
                        liste.push(Umriss { punkte, farben });
                    }
                }
            } else {
                offen.push((punkte, farben, strecken[i].3));
            }
        }
        // Löcher überbrücken: Ketten, deren Ende nah am Anfang einer anderen (oder ihrem eigenen) liegt,
        // verbinden. So hat auch eine Schicht durch ein kleines Loch einen Umriss.
        while let Some((mut pk, mut fk, mut ende)) = offen.pop() {
            loop {
                let selbst = abstand2(ende, pk[0]);
                let mut best: Option<(usize, f64)> = None;
                for (j, (q, _, _)) in offen.iter().enumerate() {
                    let d = abstand2(ende, q[0]);
                    if d <= LOCH_MAX && best.is_none_or(|b| d < b.1) {
                        best = Some((j, d));
                    }
                }
                if selbst <= LOCH_MAX && best.is_none_or(|b| selbst <= b.1) {
                    if selbst > 1e-6 {
                        let f = *fk.last().unwrap_or(&t.grund);
                        pk.push(ende);
                        fk.push(f);
                    }
                    if pk.len() >= 3 {
                        aufraeumen(&mut pk, &mut fk);
                        if pk.len() >= 3 && flaeche(&pk).abs() > 1e-6 {
                            liste.push(Umriss { punkte: pk, farben: fk });
                        }
                    }
                    break;
                }
                let Some((j, d)) = best else { break };
                let (q, fq, e) = offen.swap_remove(j);
                if d > 1e-6 {
                    let f = *fk.last().unwrap_or(&t.grund);
                    pk.push(ende);
                    fk.push(f);
                }
                pk.extend(q);
                fk.extend(fq);
                ende = e;
            }
        }
        alle.push(materialflaeche(liste));
    }
    Ok(alle)
}

// ------------------------------------------------------------------ Materialfläche (0.9.12)

/// Splitter unter dieser Fläche (mm²) fallen beim Vereinigen weg
const SPLITTER: f64 = 0.3;

/// Ringe einer Höhe zur echten Materialfläche machen. Ein Teil aus mehreren Hüllen, die sich
/// durchdringen (z. B. ein X aus zwei Balken), liefert sonst Ringe, die sich kreuzen und
/// überlappen. Material ist, wo die Windungszahl aller Ringe nicht 0 ist; davon bleibt der Rand.
/// Saubere Ringe (keine Kreuzung, jede Kante trennt Material von Luft) bleiben, wie sie sind.
fn materialflaeche(liste: Vec<Umriss>) -> Vec<Umriss> {
    if liste.is_empty() {
        return liste;
    }
    let kanten: Vec<([f64; 2], [f64; 2], u8)> = liste
        .iter()
        .flat_map(|r| (0..r.punkte.len()).map(move |i| (r.punkte[i], r.punkte[(i + 1) % r.punkte.len()], r.farben[i])))
        .collect();
    let gitter = Kantengitter::neu(&kanten);
    if sauber(&liste, &kanten, &gitter) {
        return liste;
    }
    // spade kann bei sehr schiefen Eingaben in Not geraten: dann lieber die Ringe wie bisher
    let ergebnis = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| vereinigen(&kanten, &gitter)));
    match ergebnis {
        Ok(Some(neu)) => neu,
        _ => liste,
    }
}

/// Kanten nach Höhe (y) in Streifen sortiert: für Windungszahl und nächste Kante
struct Kantengitter {
    lo: f64,
    schritt: f64,
    streifen: Vec<Vec<usize>>,
}

impl Kantengitter {
    fn neu(kanten: &[([f64; 2], [f64; 2], u8)]) -> Self {
        let (mut lo, mut hi) = (f64::MAX, f64::MIN);
        for k in kanten {
            lo = lo.min(k.0[1]).min(k.1[1]);
            hi = hi.max(k.0[1]).max(k.1[1]);
        }
        let n = ((kanten.len() as f64).sqrt().ceil() as usize).clamp(1, 512);
        let schritt = ((hi - lo) / n as f64).max(1e-9);
        let mut streifen = vec![Vec::new(); n];
        for (i, k) in kanten.iter().enumerate() {
            let (a, b) = (k.0[1].min(k.1[1]), k.0[1].max(k.1[1]));
            let (sa, sb) = (((a - lo) / schritt) as usize, ((b - lo) / schritt) as usize);
            for s in streifen.iter_mut().take(sb.min(n - 1) + 1).skip(sa.min(n - 1)) {
                s.push(i);
            }
        }
        Kantengitter { lo, schritt, streifen }
    }

    fn bei(&self, y: f64) -> &[usize] {
        let s = ((y - self.lo) / self.schritt).floor();
        if s < 0.0 || s as usize >= self.streifen.len() {
            // knapp über dem obersten Rand: der letzte Streifen enthält die Kanten dort
            if s as usize == self.streifen.len() && (y - self.lo) <= self.schritt * self.streifen.len() as f64 + 1e-9 {
                return &self.streifen[self.streifen.len() - 1];
            }
            return &[];
        }
        &self.streifen[s as usize]
    }

    /// Windungszahl aller Ringe im Punkt p
    fn windung(&self, kanten: &[([f64; 2], [f64; 2], u8)], p: [f64; 2]) -> i32 {
        let mut w = 0;
        for &i in self.bei(p[1]) {
            let (a, b, _) = kanten[i];
            let links = (b[0] - a[0]) * (p[1] - a[1]) - (p[0] - a[0]) * (b[1] - a[1]);
            if a[1] <= p[1] {
                if b[1] > p[1] && links > 0.0 {
                    w += 1;
                }
            } else if b[1] <= p[1] && links < 0.0 {
                w -= 1;
            }
        }
        w
    }

    /// Die Kante, die dem Punkt am nächsten liegt (für die Farbe)
    fn naechste(&self, kanten: &[([f64; 2], [f64; 2], u8)], p: [f64; 2]) -> Option<usize> {
        let mut best: Option<(usize, f64)> = None;
        for &i in self.bei(p[1]) {
            let d = strecken_abstand(p, kanten[i].0, kanten[i].1);
            if best.is_none_or(|b| d < b.1) {
                best = Some((i, d));
            }
        }
        best.map(|b| b.0)
    }
}

fn strecken_abstand(p: [f64; 2], a: [f64; 2], b: [f64; 2]) -> f64 {
    let d = [b[0] - a[0], b[1] - a[1]];
    let l2 = d[0] * d[0] + d[1] * d[1];
    let t = if l2 > 0.0 { (((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2).clamp(0.0, 1.0) } else { 0.0 };
    abstand2(p, [a[0] + d[0] * t, a[1] + d[1] * t])
}

/// Kreuzt sich nichts, und hat links jeder Kante Material und rechts keines?
fn sauber(liste: &[Umriss], kanten: &[([f64; 2], [f64; 2], u8)], gitter: &Kantengitter) -> bool {
    // Je Ring an seiner längsten Kante knapp links und rechts nachsehen
    for r in liste {
        let n = r.punkte.len();
        let i = (0..n).max_by(|&i, &j| abstand2(r.punkte[i], r.punkte[(i + 1) % n]).total_cmp(&abstand2(r.punkte[j], r.punkte[(j + 1) % n]))).unwrap_or(0);
        let (a, b) = (r.punkte[i], r.punkte[(i + 1) % n]);
        let l = abstand2(a, b);
        if l < 1e-9 {
            return false;
        }
        let e = (l * 1e-3).min(1e-4);
        let m = [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0];
        let nl = [-(b[1] - a[1]) / l * e, (b[0] - a[0]) / l * e];
        if gitter.windung(kanten, [m[0] + nl[0], m[1] + nl[1]]) != 1 || gitter.windung(kanten, [m[0] - nl[0], m[1] - nl[1]]) != 0 {
            return false;
        }
    }
    // Kreuzungen: Kanten nach unterer y sortiert, nur Nachbarn in y vergleichen
    let mut ordnung: Vec<usize> = (0..kanten.len()).collect();
    let ylo = |k: &([f64; 2], [f64; 2], u8)| k.0[1].min(k.1[1]);
    let yhi = |k: &([f64; 2], [f64; 2], u8)| k.0[1].max(k.1[1]);
    ordnung.sort_by(|&a, &b| ylo(&kanten[a]).total_cmp(&ylo(&kanten[b])));
    for (s, &i) in ordnung.iter().enumerate() {
        let ki = kanten[i];
        let (xa, xb) = (ki.0[0].min(ki.1[0]), ki.0[0].max(ki.1[0]));
        for &j in &ordnung[s + 1..] {
            let kj = kanten[j];
            if ylo(&kj) > yhi(&ki) {
                break;
            }
            if kj.0[0].max(kj.1[0]) < xa || kj.0[0].min(kj.1[0]) > xb {
                continue;
            }
            if kreuzen(ki.0, ki.1, kj.0, kj.1) {
                return false;
            }
        }
    }
    true
}

/// Echte Kreuzung zweier Strecken (Berühren an Endpunkten zählt nicht)
fn kreuzen(a: [f64; 2], b: [f64; 2], c: [f64; 2], d: [f64; 2]) -> bool {
    let o = |p: [f64; 2], q: [f64; 2], r: [f64; 2]| robust::orient2d(robust::Coord { x: p[0], y: p[1] }, robust::Coord { x: q[0], y: q[1] }, robust::Coord { x: r[0], y: r[1] });
    let (d1, d2, d3, d4) = (o(a, b, c), o(a, b, d), o(c, d, a), o(c, d, b));
    d1 * d2 < 0.0 && d3 * d4 < 0.0
}

/// Alle Kanten in eine Triangulierung (an Schnittpunkten geteilt), Dreiecke mit Windungszahl ≠ 0
/// behalten, ihren Rand zu Ringen verketten
fn vereinigen(kanten: &[([f64; 2], [f64; 2], u8)], gitter: &Kantengitter) -> Option<Vec<Umriss>> {
    use spade::{ConstrainedDelaunayTriangulation, Point2, Triangulation};
    let mut cdt = ConstrainedDelaunayTriangulation::<Point2<f64>>::new();
    for &(a, b, _) in kanten {
        let ha = cdt.insert(Point2::new(a[0], a[1])).ok()?;
        let hb = cdt.insert(Point2::new(b[0], b[1])).ok()?;
        if ha != hb {
            cdt.add_constraint_and_split(ha, hb, |p| p);
        }
    }
    let mut drin: std::collections::HashSet<spade::handles::FixedFaceHandle<spade::handles::InnerTag>> = std::collections::HashSet::new();
    for f in cdt.inner_faces() {
        let e = f.positions();
        let m = [(e[0].x + e[1].x + e[2].x) / 3.0, (e[0].y + e[1].y + e[2].y) / 3.0];
        if gitter.windung(kanten, m) != 0 {
            drin.insert(f.fix());
        }
    }
    // Randkanten: Material links
    let mut rand: Vec<(usize, usize)> = Vec::new();
    for f in cdt.inner_faces() {
        if !drin.contains(&f.fix()) {
            continue;
        }
        for e in f.adjacent_edges() {
            let draussen = e.rev().face().as_inner().is_none_or(|g| !drin.contains(&g.fix()));
            if draussen {
                rand.push((e.from().fix().index(), e.to().fix().index()));
            }
        }
    }
    let pos = |i: usize| {
        let p = cdt.vertex(spade::handles::FixedVertexHandle::from_index(i)).position();
        [p.x, p.y]
    };
    let mut ab: HashMap<usize, Vec<usize>> = HashMap::new();
    for (k, &(a, _)) in rand.iter().enumerate() {
        ab.entry(a).or_default().push(k);
    }
    let mut benutzt = vec![false; rand.len()];
    let mut aus = Vec::new();
    for start in 0..rand.len() {
        if benutzt[start] {
            continue;
        }
        let mut punkte: Vec<[f64; 2]> = Vec::new();
        let mut farben: Vec<u8> = Vec::new();
        let mut k = start;
        loop {
            benutzt[k] = true;
            let (a, b) = rand[k];
            let (pa, pb) = (pos(a), pos(b));
            punkte.push(pa);
            let mitte = [(pa[0] + pb[0]) / 2.0, (pa[1] + pb[1]) / 2.0];
            farben.push(gitter.naechste(kanten, mitte).map(|i| kanten[i].2).unwrap_or(1));
            if b == rand[start].0 {
                break;
            }
            // Am Knoten die erste Kante im Uhrzeigersinn von der Rückrichtung aus: so bleibt jeder Ring einfach
            let zurueck = (pa[1] - pb[1]).atan2(pa[0] - pb[0]);
            let weiter = ab.get(&b).and_then(|l| {
                l.iter()
                    .copied()
                    .filter(|&j| !benutzt[j])
                    .min_by(|&x, &y| {
                        let w = |j: usize| {
                            let q = pos(rand[j].1);
                            let mut d = zurueck - (q[1] - pb[1]).atan2(q[0] - pb[0]);
                            while d <= 0.0 {
                                d += std::f64::consts::TAU;
                            }
                            d
                        };
                        w(x).total_cmp(&w(y))
                    })
            });
            match weiter {
                Some(j) => k = j,
                None => break,
            }
        }
        if punkte.len() >= 3 {
            aufraeumen(&mut punkte, &mut farben);
            if punkte.len() >= 3 && flaeche(&punkte).abs() >= SPLITTER {
                aus.push(Umriss { punkte, farben });
            }
        }
    }
    Some(aus)
}

/// So groß darf ein Loch im Modell sein, damit die Schicht trotzdem einen Umriss hat (mm)
const LOCH_MAX: f64 = 5.0;

fn abstand2(a: [f64; 2], b: [f64; 2]) -> f64 {
    ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt()
}

fn sub3(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn kreuz3(a: V, b: V) -> V {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// Doppelte Punkte und Punkte genau auf der Linie ihrer Nachbarn weglassen
fn aufraeumen(punkte: &mut Vec<[f64; 2]>, farben: &mut Vec<u8>) {
    let mut geaendert = true;
    while geaendert && punkte.len() >= 3 {
        geaendert = false;
        let n = punkte.len();
        let mut behalten = vec![true; n];
        for i in 0..n {
            let (a, b, c) = (punkte[(i + n - 1) % n], punkte[i], punkte[(i + 1) % n]);
            let lab = ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt();
            let kreuz = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
            let lbc = ((c[0] - b[0]).powi(2) + (c[1] - b[1]).powi(2)).sqrt();
            let gleiche_farbe = farben[(i + n - 1) % n] == farben[i];
            if lab < 1e-5 || (gleiche_farbe && kreuz.abs() < 1e-9 * (lab * lbc).max(1e-12) && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) > 0.0) {
                behalten[i] = false;
                geaendert = true;
                break; // einer je Runde, damit die Nachbarn stimmen
            }
        }
        if geaendert {
            let i = behalten.iter().position(|b| !b).unwrap();
            // Die Kante vor dem Punkt läuft jetzt bis zum nächsten; ihre Farbe bleibt
            punkte.remove(i);
            farben.remove(i);
        }
    }
}

/// Fläche mit Vorzeichen (gegen den Uhrzeigersinn positiv)
fn flaeche(p: &[[f64; 2]]) -> f64 {
    let n = p.len();
    (0..n).map(|i| p[i][0] * p[(i + 1) % n][1] - p[(i + 1) % n][0] * p[i][1]).sum::<f64>() / 2.0
}

// ------------------------------------------------------------------ Schichten ersetzen

/// Ersetzt die genannten Schichten eines Teils durch flache Blöcke mit den neuen Umrissen.
pub fn schichten_ersetzen(m: &Modell, a: &Ersetzen) -> Result<(Modell, Bericht), Fehler> {
    let teil = m.teile.get(a.teil).ok_or_else(|| fehler(format!("Teil {} gibt es nicht.", a.teil)))?;
    if a.schichten.is_empty() {
        return Err(fehler("Es ist keine Schicht geändert."));
    }
    let mut schichten = a.schichten.clone();
    schichten.sort_by(|x, y| x.unten.total_cmp(&y.unten));
    for s in &schichten {
        if !(s.oben > s.unten) || !s.unten.is_finite() || !s.oben.is_finite() {
            return Err(fehler("Eine Schicht hat keine gültige Höhe."));
        }
    }
    // Zusammenhängende Bereiche (von, bis)
    let mut bereiche: Vec<(f64, f64)> = Vec::new();
    for s in &schichten {
        match bereiche.last_mut() {
            Some(b) if (s.unten - b.1).abs() < 1e-6 => b.1 = s.oben,
            Some(b) if s.unten < b.1 - 1e-6 => return Err(fehler("Zwei geänderte Schichten überlappen sich.")),
            _ => bereiche.push((s.unten, s.oben)),
        }
    }
    // Neue Blöcke zuerst bauen: ein Fehler im Umriss soll nichts zerschneiden. Sie prüfen jede
    // Schicht und sind der Rückfall, wenn sich ein Bereich nicht als glatte Hülle bauen lässt.
    let mut bloecke: Vec<Option<(Vec<V>, Vec<[u32; 3]>, Vec<u8>)>> = Vec::new();
    for (i, s) in schichten.iter().enumerate() {
        if s.umrisse.is_empty() {
            bloecke.push(None); // Schicht leer: dort bleibt nichts
            continue;
        }
        let b = block(s).map_err(|e| fehler(format!("Schicht {} (bei {:.2} mm): {e}", i + 1, s.unten)))?;
        bloecke.push(Some(b));
    }
    let gebaut = bloecke.iter().filter(|b| b.is_some()).count();

    // Das Teil an den Bereichsgrenzen zerschneiden, die Mitte fällt weg
    let mut hinweise: Vec<String> = Vec::new();
    let mut stuecke: Vec<Teil> = vec![teil.clone()];
    for &(von, bis) in &bereiche {
        let mut neu = Vec::new();
        for st in stuecke {
            let (lo, hi) = hoehe(&st);
            if hi <= von + 1e-6 || lo >= bis - 1e-6 {
                neu.push(st);
                continue;
            }
            // oberhalb von `bis` behalten
            let mut unten_rest = vec![st];
            if hi > bis + 1e-6 {
                let (unter, ueber) = halbieren(m, unten_rest.pop().unwrap(), bis, &mut hinweise)?;
                neu.extend(ueber);
                unten_rest = unter;
            }
            // unterhalb von `von` behalten
            for u in unten_rest {
                let (lo, _) = hoehe(&u);
                if lo < von - 1e-6 {
                    let (unter, _) = halbieren(m, u, von, &mut hinweise)?;
                    neu.extend(unter);
                }
            }
        }
        stuecke = neu;
    }

    // Je Bereich glatte Hüllen: vom Schnittrand des Rests darunter über die Mitte jeder neuen
    // Schicht bis zum Schnittrand des Rests darüber (0.9.12). Statt einer Treppe aus Blöcken. Wo die
    // Hülle am Schnittrand beginnt oder endet, wird sie mit dem Rest verschweißt: gleiche Punkte,
    // beide Deckel weg, ein geschlossenes Netz ohne Naht.
    let (lo, hi) = hoehe(teil);
    let mut koerper: Vec<(Vec<V>, Vec<[u32; 3]>, Vec<u8>)> = Vec::new();
    let mut weg: std::collections::HashSet<(usize, usize)> = std::collections::HashSet::new(); // Deckeldreiecke der Reste
    let mut schweissen: HashMap<[u32; 3], (usize, u32)> = HashMap::new(); // Punkt → (Stück, Punkt darin)
    let (mut stufen, mut treppen) = (0usize, 0usize);
    for &(von, bis) in &bereiche {
        let nrs: Vec<usize> = (0..schichten.len()).filter(|&i| schichten[i].unten >= von - 1e-6 && schichten[i].oben <= bis + 1e-6).collect();
        let rand_unten = if von > lo + 1e-6 { schnittrand(&stuecke, von, false) } else { None };
        let rand_oben = if bis < hi - 1e-6 { schnittrand(&stuecke, bis, true) } else { None };
        match bereich_bauen(m, a.teil, &schichten, &nrs, (von, bis), (lo, hi), (rand_unten.as_ref(), rand_oben.as_ref())) {
            Ok((k, s, (unten_fest, oben_fest))) => {
                koerper.extend(k);
                stufen += s;
                for (rand, fest) in [(&rand_unten, unten_fest), (&rand_oben, oben_fest)] {
                    if let (Some(r), true) = (rand, fest) {
                        weg.extend(r.deckel.iter().copied());
                        schweissen.extend(r.punkte.iter().copied());
                    }
                }
            }
            Err(_) => {
                treppen += 1;
                koerper.extend(nrs.iter().filter_map(|&i| bloecke[i].clone()));
            }
        }
    }
    let stellen = |n: usize| if n == 1 { "An 1 Stelle".to_string() } else { format!("An {n} Stellen") };
    if stufen > 0 {
        hinweise.push(format!("{} ändert sich die Form sprunghaft, dort bleibt {} kleine Stufe.", stellen(stufen), if stufen == 1 { "eine" } else { "je eine" }));
    }
    if treppen > 0 {
        hinweise.push(format!("{} ließ sich die Form nicht glatt bauen, dort bleiben flache Schichten wie Treppenstufen.", stellen(treppen)));
    }

    // Alles in ein Teil
    let mut positionen: Vec<[f32; 3]> = Vec::new();
    let mut dreiecke: Vec<[u32; 3]> = Vec::new();
    let mut filament: Vec<u8> = Vec::new();
    let mut basen: Vec<u32> = Vec::new();
    for (si, st) in stuecke.iter().enumerate() {
        let basis = positionen.len() as u32;
        basen.push(basis);
        positionen.extend_from_slice(&st.positionen);
        for (ti, d) in st.dreiecke.iter().enumerate() {
            if !weg.contains(&(si, ti)) {
                dreiecke.push(d.map(|i| i + basis));
                filament.push(st.filament.get(ti).copied().unwrap_or(st.grund));
            }
        }
    }
    for (pk, dk, fk) in &koerper {
        // Punkte auf einem verschweißten Schnittrand sind die Punkte des Rests
        let nummern: Vec<u32> = pk
            .iter()
            .map(|p| {
                let q = [p[0] as f32, p[1] as f32, p[2] as f32];
                match schweissen.get(&q.map(f32::to_bits)) {
                    Some(&(si, i)) => basen[si] + i,
                    None => {
                        positionen.push(q);
                        positionen.len() as u32 - 1
                    }
                }
            })
            .collect();
        dreiecke.extend(dk.iter().map(|d| d.map(|i| nummern[i as usize])));
        filament.extend_from_slice(fk);
    }
    if dreiecke.is_empty() {
        return Err(fehler("Danach bliebe vom Teil nichts übrig."));
    }
    let neu_teil = Teil {
        name: teil.name.clone(),
        objekt: teil.objekt.clone(),
        objekt_nr: teil.objekt_nr,
        platte: teil.platte,
        positionen,
        bemalung: vec![None; dreiecke.len()],
        dreiecke,
        filament,
        grund: teil.grund,
        bemalung_gespiegelt: false,
        scanfarben: Vec::new(),
    };
    let mut neu = m.clone();
    neu.teile[a.teil] = neu_teil;
    hinweise.dedup();
    Ok((neu, Bericht { schichten: gebaut, hinweise }))
}

/// Kleinste und größte Höhe eines Teils
fn hoehe(t: &Teil) -> (f64, f64) {
    t.positionen.iter().fold((f64::MAX, f64::MIN), |(lo, hi), p| (lo.min(p[2] as f64), hi.max(p[2] as f64)))
}

/// Ein Teil waagerecht in Höhe `z` teilen: (Stücke darunter, Stücke darüber)
fn halbieren(m: &Modell, t: Teil, z: f64, hinweise: &mut Vec<String>) -> Result<(Vec<Teil>, Vec<Teil>), Fehler> {
    let (lo, hi) = hoehe(&t);
    if z <= lo + 1e-6 {
        return Ok((Vec::new(), vec![t]));
    }
    if z >= hi - 1e-6 {
        return Ok((vec![t], Vec::new()));
    }
    let einzeln = Modell {
        name: m.name.clone(),
        quelle: m.quelle,
        filamente: m.filamente.clone(),
        teile: vec![t],
        platten: m.platten.clone(),
        bett: m.bett,
        hinweise: Vec::new(),
        projekt_einstellungen: None,
    };
    let auftrag = Auftrag { teil: 0, punkt: [0.0, 0.0, z], normale: [0.0, 0.0, 1.0], stifte: false, spiel: 0.0, nur_hier: false };
    let (neu, b) = alle_schneiden(&einzeln, &[auftrag]).map_err(|e| fehler(format!("Beim Schneiden in {z:.2} mm Höhe: {e}")))?;
    for h in b.hinweise {
        if !hinweise.contains(&h) {
            hinweise.push(h);
        }
    }
    let mut unter = Vec::new();
    let mut ueber = Vec::new();
    for (i, t) in neu.teile.into_iter().enumerate() {
        match b.stuecke.iter().find(|s| s.teil == i).map(|s| s.seite) {
            Some(1) => ueber.push(t),
            _ => unter.push(t),
        }
    }
    Ok((unter, ueber))
}

/// Umrisse säubern und richtig herum drehen (außen gegen den Uhrzeigersinn, Löcher andersherum)
fn richten(umrisse: &[(Vec<[f64; 2]>, Vec<u8>)]) -> Result<Vec<(Vec<[f64; 2]>, Vec<u8>)>, String> {
    let mut ringe: Vec<(Vec<[f64; 2]>, Vec<u8>)> = Vec::new();
    for (punkte, farben) in umrisse {
        if punkte.len() < 3 || farben.len() != punkte.len() || punkte.iter().flatten().any(|x| !x.is_finite()) {
            return Err("ein Umriss ist unvollständig.".into());
        }
        let (mut p, mut f) = (punkte.clone(), farben.clone());
        aufraeumen(&mut p, &mut f);
        if p.len() >= 3 && flaeche(&p).abs() > 1e-6 {
            ringe.push((p, f));
        }
    }
    if ringe.is_empty() {
        return Err("der Umriss hat keine Fläche.".into());
    }
    let tiefen: Vec<usize> = (0..ringe.len()).map(|i| (0..ringe.len()).filter(|&j| j != i && im_vieleck(&ringe[j].0, ringe[i].0[0])).count()).collect();
    for (r, &tiefe) in ringe.iter_mut().zip(&tiefen) {
        let soll_links = tiefe % 2 == 0;
        if (flaeche(&r.0) > 0.0) != soll_links {
            r.0.reverse();
            // Kante i lief von p[i] nach p[i+1]; nach dem Umdrehen gehört ihre Farbe zur Kante davor
            let n = r.1.len();
            let alt = r.1.clone();
            for i in 0..n {
                r.1[i] = alt[(2 * n - 2 - i) % n];
            }
        }
    }
    Ok(ringe)
}

/// Deckel aus Ringen: Dreiecke über die Punkte der Ringe (in ihrer Reihenfolge ab `basis`),
/// nach oben (gegen den Uhrzeigersinn von oben) oder nach unten; dazu die Farbe der Deckel
fn deckel_flaeche(ringe: &[(Vec<[f64; 2]>, Vec<u8>)], basis: u32, nach_oben: bool) -> Result<(Vec<[u32; 3]>, u8), String> {
    let raender: Vec<Vec<[f64; 2]>> = ringe.iter().map(|r| r.0.clone()).collect();
    let (p2, ds) = triangulieren_alle(&raender, &[], None).ok_or("ein Umriss kreuzt sich selbst oder einen anderen (Punkte etwas auseinanderziehen).")?;
    let zahl: usize = raender.iter().map(|r| r.len()).sum();
    if p2.len() != zahl {
        return Err("ein Umriss kreuzt sich selbst oder einen anderen.".into());
    }
    // Farbe der Deckel: die längste Farbe am Rand
    let mut je_farbe: HashMap<u8, f64> = HashMap::new();
    for (p, f) in ringe {
        for i in 0..p.len() {
            *je_farbe.entry(f[i]).or_default() += abstand2(p[i], p[(i + 1) % p.len()]);
        }
    }
    let farbe = je_farbe.iter().max_by(|a, b| a.1.total_cmp(b.1).then(b.0.cmp(a.0))).map(|x| *x.0).unwrap_or(1);
    let mut dreiecke = Vec::with_capacity(ds.len());
    for d in &ds {
        let (a, b, c) = (p2[d[0]], p2[d[1]], p2[d[2]]);
        let ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0.0;
        let (i, j, k) = (d[0] as u32 + basis, d[1] as u32 + basis, d[2] as u32 + basis);
        dreiecke.push(if ccw == nach_oben { [i, j, k] } else { [i, k, j] });
    }
    Ok((dreiecke, farbe))
}

/// Flacher Block einer Schicht: Deckel oben und unten, Wände an jeder Kante
fn block(s: &NeueSchicht) -> Result<(Vec<V>, Vec<[u32; 3]>, Vec<u8>), String> {
    let roh: Vec<(Vec<[f64; 2]>, Vec<u8>)> = s.umrisse.iter().map(|u| (u.punkte.clone(), u.farben.clone())).collect();
    let ringe = richten(&roh)?;
    let zahl: usize = ringe.iter().map(|r| r.0.len()).sum();
    let oben = zahl as u32;
    let (unten_d, deckel_farbe) = deckel_flaeche(&ringe, 0, false)?;
    let (oben_d, _) = deckel_flaeche(&ringe, oben, true)?;

    let mut punkte: Vec<V> = Vec::with_capacity(zahl * 2);
    for z in [s.unten, s.oben] {
        for (p, _) in &ringe {
            punkte.extend(p.iter().map(|q| [q[0], q[1], z]));
        }
    }
    let mut dreiecke: Vec<[u32; 3]> = Vec::new();
    let mut farben: Vec<u8> = Vec::new();
    for (o, u) in oben_d.iter().zip(&unten_d) {
        dreiecke.push(*o);
        dreiecke.push(*u);
        farben.push(deckel_farbe);
        farben.push(deckel_farbe);
    }
    let mut start = 0u32;
    for (p, f) in &ringe {
        let n = p.len() as u32;
        for i in 0..n {
            let (a, b) = (start + i, start + (i + 1) % n);
            // Material links: die Wand zeigt nach rechts außen
            dreiecke.push([a, b, b + oben]);
            dreiecke.push([a, b + oben, a + oben]);
            farben.push(f[i as usize]);
            farben.push(f[i as usize]);
        }
        start += n;
    }
    Ok((punkte, dreiecke, farben))
}

/// Schnittrand der Reste an einer Bereichsgrenze: die großen Ringe ihrer Deckel (Material links,
/// von oben gesehen), die Deckeldreiecke und je Randpunkt sein Platz im Rest
struct Schnittrand {
    z: f64,
    ringe: Ringe,
    /// (Stück, Dreieck) der Deckel, die beim Verschweißen wegfallen
    deckel: Vec<(usize, usize)>,
    /// Punkt (Bits von x, y, z) → (Stück, Punkt)
    punkte: Vec<([u32; 3], (usize, u32))>,
}

/// Den Schnittrand der Reste lesen, die an der Ebene `ebene` enden (`oben` = Reste darüber, ihr Deckel
/// zeigt nach unten). Der Schnitt kann um Bruchteile eines Millimeters verschoben sein. None, wenn
/// es keinen eindeutigen Rand gibt.
fn schnittrand(stuecke: &[Teil], ebene: f64, oben: bool) -> Option<Schnittrand> {
    let mut z_rand: Option<f32> = None;
    let mut ringe: Ringe = Vec::new();
    let mut deckel = Vec::new();
    let mut punkte = Vec::new();
    for (si, st) in stuecke.iter().enumerate() {
        let (lo, hi) = hoehe(st);
        let zp = if oben { lo } else { hi };
        if (zp - ebene).abs() > 0.26 || hi - lo < 1e-3 {
            continue;
        }
        let zf = zp as f32;
        if z_rand.is_some_and(|z| z != zf) {
            return None;
        }
        let pos = |i: u32| st.positionen[i as usize];
        // Deckel: waagerecht in dieser Höhe, nach außen (unten bzw. oben) gerichtet
        let ist_deckel: Vec<bool> = st
            .dreiecke
            .iter()
            .map(|d| {
                let (a, b, c) = (pos(d[0]), pos(d[1]), pos(d[2]));
                if a[2] != zf || b[2] != zf || c[2] != zf {
                    return false;
                }
                let nz = (b[0] - a[0]) as f64 * (c[1] - a[1]) as f64 - (b[1] - a[1]) as f64 * (c[0] - a[0]) as f64;
                if oben { nz < 0.0 } else { nz > 0.0 }
            })
            .collect();
        // Zusammenhängende Deckelstücke
        let mut wurzel: Vec<usize> = (0..st.dreiecke.len()).collect();
        fn finden(w: &mut [usize], mut x: usize) -> usize {
            while w[x] != x {
                w[x] = w[w[x]];
                x = w[x];
            }
            x
        }
        let mut kante_zu: HashMap<(u32, u32), usize> = HashMap::new();
        let mut farbe_an: HashMap<(u32, u32), u8> = HashMap::new();
        for (ti, d) in st.dreiecke.iter().enumerate() {
            for k in 0..3 {
                let (a, b) = (d[k], d[(k + 1) % 3]);
                if ist_deckel[ti] {
                    if let Some(&tj) = kante_zu.get(&(b, a)) {
                        let (x, y) = (finden(&mut wurzel, ti), finden(&mut wurzel, tj));
                        wurzel[x] = y;
                    }
                    kante_zu.insert((a, b), ti);
                } else {
                    farbe_an.insert((a.min(b), a.max(b)), st.filament.get(ti).copied().unwrap_or(st.grund));
                }
            }
        }
        // Randkanten der Deckel (in Deckelrichtung) je Stück verketten
        let mut gruppen: HashMap<usize, Vec<(u32, u32)>> = HashMap::new();
        for (&(a, b), &ti) in &kante_zu {
            if !kante_zu.contains_key(&(b, a)) {
                gruppen.entry(finden(&mut wurzel, ti)).or_default().push((a, b));
            }
        }
        for (g, kanten) in gruppen {
            let ab: HashMap<u32, u32> = kanten.iter().copied().collect();
            if ab.len() != kanten.len() {
                return None; // Punkt mit zwei Randkanten: nicht eindeutig
            }
            let mut frei: std::collections::HashSet<u32> = ab.keys().copied().collect();
            let mut gruppe_ringe: Ringe = Vec::new();
            let mut gruppe_punkte = Vec::new();
            while let Some(&start) = frei.iter().next() {
                let mut kette = vec![start];
                frei.remove(&start);
                let mut x = ab[&start];
                while x != start {
                    if !frei.remove(&x) {
                        return None;
                    }
                    kette.push(x);
                    x = *ab.get(&x)?;
                }
                if oben {
                    kette.reverse(); // Deckel zeigt nach unten: von oben gesehen andersherum
                }
                let p: Vec<[f64; 2]> = kette.iter().map(|&i| [pos(i)[0] as f64, pos(i)[1] as f64]).collect();
                let f: Vec<u8> = (0..kette.len()).map(|k| {
                    let (a, b) = (kette[k], kette[(k + 1) % kette.len()]);
                    farbe_an.get(&(a.min(b), a.max(b))).copied().unwrap_or(st.grund)
                }).collect();
                gruppe_punkte.extend(kette.iter().map(|&i| (pos(i).map(f32::to_bits), (si, i))));
                gruppe_ringe.push((p, f));
            }
            // Kleine Stücke (Stachelspitze) behalten ihren Deckel und gehören nicht zur Hülle
            let groesste = gruppe_ringe.iter().map(|r| flaeche(&r.0)).fold(0.0, f64::max);
            if groesste < KLEIN_RING {
                continue;
            }
            deckel.extend((0..st.dreiecke.len()).filter(|&ti| ist_deckel[ti] && finden(&mut wurzel, ti) == g).map(|ti| (si, ti)));
            punkte.extend(gruppe_punkte);
            ringe.extend(gruppe_ringe);
        }
        z_rand = Some(zf);
    }
    let z = z_rand? as f64;
    if ringe.is_empty() {
        return None;
    }
    // Jeder Punkt nur einmal (sonst ist das Verschweißen nicht eindeutig)
    let mut gesehen = std::collections::HashSet::new();
    if !punkte.iter().all(|(k, _)| gesehen.insert(*k)) {
        return None;
    }
    Some(Schnittrand { z, ringe, deckel, punkte })
}

/// Ringe unter dieser Fläche (mm², Außenränder), z. B. eine Stachelspitze, werden für sich als flache
/// Blöcke gebaut: Sie sollen die glatte Hülle des Rests nicht verhindern
const KLEIN_RING: f64 = 2.0;

type Ringe = Vec<(Vec<[f64; 2]>, Vec<u8>)>;

/// Einen zusammenhängenden Bereich bauen: Körper und Zahl der Stellen, an denen eine Stufe bleibt.
///
/// Ebenen: Original an der Unterkante, Mitte jeder Schicht, Original an der Oberkante. Kleine Ringe
/// (unter `KLEIN_RING`) der Schichten werden je Schicht als Block gebaut. Die übrigen Ringe gehen als
/// glatte Hülle durch, solange sie sich von Ebene zu Ebene zuordnen lassen. Wo nicht (die Form
/// springt, z. B. am Ansatz eines Pilzhuts), wird geteilt: Die untere Teilstrecke endet mit ihren
/// letzten Ringen senkrecht bis zur Schichtgrenze, die obere beginnt dort mit ihren ersten.
#[allow(clippy::type_complexity)]
fn bereich_bauen(
    m: &Modell,
    teil: usize,
    schichten: &[NeueSchicht],
    nrs: &[usize],
    (von, bis): (f64, f64),
    (lo, hi): (f64, f64),
    (rand_unten, rand_oben): (Option<&Schnittrand>, Option<&Schnittrand>),
) -> Result<(Vec<(Vec<V>, Vec<[u32; 3]>, Vec<u8>)>, usize, (bool, bool)), String> {
    let roh = |u: &[Umriss]| u.iter().map(|r| (r.punkte.clone(), r.farben.clone())).collect::<Vec<_>>();
    let gerichtet = |r: Ringe| -> Result<Ringe, String> { if r.is_empty() { Ok(r) } else { richten(&r) } };
    // (Höhe, Ringe, Schicht, Schnittrand zum Verschweißen); ohne Rest darunter oder darüber fehlt die
    // Ebene des Originals. Lässt sich der Schnittrand des Rests nicht lesen, gilt der Umriss knapp
    // innen (dann bleiben die Deckel).
    let mut ebenen: Vec<(f64, Ringe, Option<usize>, bool)> = Vec::new();
    if von > lo + 1e-6 {
        match rand_unten {
            Some(r) => ebenen.push((r.z, r.ringe.clone(), None, true)),
            None => {
                let u = umrisse(m, teil, &[von + 1e-4]).map_err(|e| e.to_string())?;
                ebenen.push((von, gerichtet(roh(&u[0]))?, None, false));
            }
        }
    }
    for &i in nrs {
        let s = &schichten[i];
        ebenen.push(((s.unten + s.oben) / 2.0, gerichtet(roh(&s.umrisse))?, Some(i), false));
    }
    if bis < hi - 1e-6 {
        match rand_oben {
            Some(r) => ebenen.push((r.z, r.ringe.clone(), None, true)),
            None => {
                let u = umrisse(m, teil, &[bis - 1e-4]).map_err(|e| e.to_string())?;
                ebenen.push((bis, gerichtet(roh(&u[0]))?, None, false));
            }
        }
    }
    let mut koerper = Vec::new();
    // Kleine Außenringe heraus: in den Schichten als eigene Blöcke, im Original gehören sie zum Rest
    for (_, ringe, schicht, fest) in ebenen.iter_mut() {
        if *fest {
            continue; // Schnittrand: enthält nur die großen Ringe
        }
        let (klein, gross): (Ringe, Ringe) = std::mem::take(ringe).into_iter().partition(|r| {
            let f = flaeche(&r.0);
            f > 0.0 && f < KLEIN_RING
        });
        *ringe = gross;
        if let Some(i) = *schicht {
            for r in klein {
                let s = &schichten[i];
                let b = NeueSchicht { unten: s.unten, oben: s.oben, umrisse: vec![Umriss { punkte: r.0, farben: r.1 }] };
                koerper.push(block(&b)?);
            }
        }
    }
    // Teilstrecken: Ebenen, deren Ringe sich der Reihe nach zuordnen lassen
    let passt = |a: &Ringe, b: &Ringe| a.len() == b.len() && (a.is_empty() || zuordnen(a, b).is_some());
    let mut strecken: Vec<(usize, usize)> = Vec::new();
    let mut anfang = 0;
    for e in 0..ebenen.len() - 1 {
        if !passt(&ebenen[e].1, &ebenen[e + 1].1) {
            strecken.push((anfang, e));
            anfang = e + 1;
        }
    }
    strecken.push((anfang, ebenen.len() - 1));
    // Eine Stufe zählt nur, wenn erst die Reparatur sie macht: Springt schon das Original an dieser
    // Stelle (z. B. die Unterseite eines Pilzhuts), ist das die Form und kein Fehler
    let mut stufen = 0;
    let mut geschweisst = (false, false);
    if strecken.len() > 1 {
        // Das Original auf den Bereichsgrenzen knapp innen lesen (wie oben)
        let hoehen: Vec<f64> = ebenen.iter().enumerate().map(|(i, e)| if e.2.is_some() { e.0 } else if i == 0 { e.0 + 1e-4 } else { e.0 - 1e-4 }).collect();
        let original: Vec<Option<Ringe>> = umrisse(m, teil, &hoehen)
            .map_err(|e| e.to_string())?
            .into_iter()
            .map(|u| gerichtet(roh(&u)).ok().map(|r| r.into_iter().filter(|r| !(flaeche(&r.0) > 0.0 && flaeche(&r.0) < KLEIN_RING)).collect()))
            .collect();
        for w in strecken.windows(2) {
            let e = w[0].1;
            match (&original[e], &original[e + 1]) {
                (Some(a), Some(b)) if !passt(a, b) => {}
                _ => stufen += 1,
            }
        }
    }
    for (a, b) in strecken {
        if ebenen[a].1.is_empty() || (a..=b).all(|e| ebenen[e].2.is_none()) {
            continue; // leer, oder nur das Original auf der Bereichsgrenze (ohne Dicke)
        }
        let mut huelle_ebenen: Vec<(f64, Ringe)> = Vec::new();
        // Beginnt die Strecke mit einer Schicht, steht sie senkrecht auf deren Unterkante
        if let Some(i) = ebenen[a].2 {
            huelle_ebenen.push((schichten[i].unten, ebenen[a].1.clone()));
        }
        huelle_ebenen.extend((a..=b).map(|e| (ebenen[e].0, ebenen[e].1.clone())));
        if let Some(i) = ebenen[b].2 {
            huelle_ebenen.push((schichten[i].oben, ebenen[b].1.clone()));
        }
        let fest = (ebenen[a].3, ebenen[b].3);
        koerper.push(huelle(&huelle_ebenen, fest)?);
        if fest.0 {
            geschweisst.0 = true;
        }
        if fest.1 {
            geschweisst.1 = true;
        }
    }
    Ok((koerper, stufen, geschweisst))
}

/// Glatte geschlossene Hülle durch Ebenen (Höhe, Ringe), von unten nach oben: aufeinanderfolgende
/// Ringe mit Dreiecksstreifen verbunden, Deckel unten in der ersten und oben in der letzten Ebene.
/// Jede Ebene muss gleich viele Ringe haben, die sich einander zuordnen lassen.
///
/// `fest` (unten, oben): Die erste bzw. letzte Ebene ist der Schnittrand eines Rests. Ihre Ringe
/// bleiben Punkt für Punkt, wie sie sind (sie werden mit dem Rest verschweißt), und dort kommt kein Deckel hin.
fn huelle(ebenen: &[(f64, Vec<(Vec<[f64; 2]>, Vec<u8>)>)], fest: (bool, bool)) -> Result<(Vec<V>, Vec<[u32; 3]>, Vec<u8>), String> {
    let mut gerichtet: Vec<Vec<(Vec<[f64; 2]>, Vec<u8>)>> = Vec::with_capacity(ebenen.len());
    let letzte = ebenen.len() - 1;
    for (e, (_, r)) in ebenen.iter().enumerate() {
        let bleibt = (e == 0 && fest.0) || (e == letzte && fest.1);
        gerichtet.push(if bleibt { r.clone() } else { richten(r)? });
    }
    let zahl = gerichtet[0].len();
    if gerichtet.iter().any(|r| r.len() != zahl) {
        return Err("die Zahl der Umrisse ändert sich im Bereich".into());
    }
    // Ringe der Reihe nach zuordnen: Ring k jeder Ebene gehört zu Ring k der nächsten
    for e in 1..gerichtet.len() {
        let ordnung = zuordnen(&gerichtet[e - 1], &gerichtet[e]).ok_or("die Umrisse lassen sich einander nicht zuordnen")?;
        let alt = std::mem::take(&mut gerichtet[e]);
        let mut alt: Vec<Option<_>> = alt.into_iter().map(Some).collect();
        gerichtet[e] = ordnung.iter().map(|&j| alt[j].take().unwrap()).collect();
    }
    let mut punkte: Vec<V> = Vec::new();
    let mut basis: Vec<Vec<u32>> = Vec::new(); // je Ebene, je Ring: erster Punkt
    for (e, ringe) in gerichtet.iter().enumerate() {
        let mut b = Vec::new();
        for (p, _) in ringe {
            b.push(punkte.len() as u32);
            punkte.extend(p.iter().map(|q| [q[0], q[1], ebenen[e].0]));
        }
        basis.push(b);
    }
    let mut dreiecke: Vec<[u32; 3]> = Vec::new();
    let mut farben: Vec<u8> = Vec::new();
    if !fest.0 {
        let (unten_d, unten_f) = deckel_flaeche(&gerichtet[0], basis[0][0], false)?;
        farben.extend(std::iter::repeat_n(unten_f, unten_d.len()));
        dreiecke.extend(unten_d);
    }
    if !fest.1 {
        let (oben_d, oben_f) = deckel_flaeche(&gerichtet[letzte], basis[letzte][0], true)?;
        farben.extend(std::iter::repeat_n(oben_f, oben_d.len()));
        dreiecke.extend(oben_d);
    }
    for e in 0..letzte {
        for k in 0..zahl {
            let (u, o) = (&gerichtet[e][k], &gerichtet[e + 1][k]);
            streifen(u, o, basis[e][k], basis[e + 1][k], &mut dreiecke, &mut farben);
        }
    }
    Ok((punkte, dreiecke, farben))
}

/// Zwei Ringe (gleiche Drehrichtung) mit einem Dreiecksstreifen verbinden: Start am nächsten
/// Punktpaar, dann jeweils auf dem Ring weiter, der die kürzere Diagonale ergibt
fn streifen(u: &(Vec<[f64; 2]>, Vec<u8>), o: &(Vec<[f64; 2]>, Vec<u8>), bu: u32, bo: u32, dreiecke: &mut Vec<[u32; 3]>, farben: &mut Vec<u8>) {
    let (n, m) = (u.0.len(), o.0.len());
    let mut start = (0, 0, f64::MAX);
    for (i, p) in u.0.iter().enumerate() {
        for (j, q) in o.0.iter().enumerate() {
            let d = abstand2(*p, *q);
            if d < start.2 {
                start = (i, j, d);
            }
        }
    }
    let (i0, j0, _) = start;
    let (mut a, mut b) = (0, 0);
    while a < n || b < m {
        let (i, j) = ((i0 + a) % n, (j0 + b) % m);
        let (i1, j1) = ((i + 1) % n, (j + 1) % m);
        let unten_weiter = if a == n {
            false
        } else if b == m {
            true
        } else {
            abstand2(u.0[i1], o.0[j]) <= abstand2(u.0[i], o.0[j1])
        };
        let (ui, ui1, oj, oj1) = (bu + i as u32, bu + i1 as u32, bo + j as u32, bo + j1 as u32);
        if unten_weiter {
            // Material links: die Wand zeigt nach rechts außen (wie im Block)
            dreiecke.push([ui, ui1, oj]);
            farben.push(u.1[i]);
            a += 1;
        } else {
            dreiecke.push([ui, oj1, oj]);
            farben.push(o.1[j]);
            b += 1;
        }
    }
}

/// Ringe zweier Ebenen einander zuordnen (über Schwerpunkt und Fläche): Ring i unten → Ring
/// `ordnung[i]` oben. None, wenn das nicht eindeutig geht.
fn zuordnen(unten: &[(Vec<[f64; 2]>, Vec<u8>)], oben: &[(Vec<[f64; 2]>, Vec<u8>)]) -> Option<Vec<usize>> {
    let kenn = |p: &[[f64; 2]]| {
        let a = flaeche(p);
        let n = p.len();
        let (mut cx, mut cy) = (0.0, 0.0);
        for i in 0..n {
            let (q, r) = (p[i], p[(i + 1) % n]);
            let k = q[0] * r[1] - r[0] * q[1];
            cx += (q[0] + r[0]) * k;
            cy += (q[1] + r[1]) * k;
        }
        (a, [cx / (6.0 * a), cy / (6.0 * a)])
    };
    let ku: Vec<_> = unten.iter().map(|r| kenn(&r.0)).collect();
    let ko: Vec<_> = oben.iter().map(|r| kenn(&r.0)).collect();
    let mut paare: Vec<(f64, usize, usize)> = Vec::new();
    let mut weite: HashMap<(usize, usize), f64> = HashMap::new();
    for (i, (au, cu)) in ku.iter().enumerate() {
        for (j, (ao, co)) in ko.iter().enumerate() {
            if (*au > 0.0) != (*ao > 0.0) {
                continue; // Außenrand nur zu Außenrand, Loch zu Loch
            }
            let weg = abstand2(*cu, *co) / au.abs().max(ao.abs()).sqrt();
            paare.push((weg + (au.abs() / ao.abs()).ln().abs(), i, j));
            weite.insert((i, j), weg);
        }
    }
    paare.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut ordnung = vec![usize::MAX; unten.len()];
    let mut vergeben = vec![false; oben.len()];
    for (kosten, i, j) in paare {
        if ordnung[i] != usize::MAX || vergeben[j] {
            continue;
        }
        // Ein Ring darf schrumpfen oder wachsen (das ist ja die Reparatur); bei mehreren Ringen darf er
        // aber nicht weiter wandern, als er groß ist, sonst ist das nicht derselbe Umriss
        let _ = kosten;
        if unten.len() > 1 && weite[&(i, j)] > 1.0 {
            return None;
        }
        ordnung[i] = j;
        vergeben[j] = true;
    }
    ordnung.iter().all(|&j| j != usize::MAX).then_some(ordnung)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::teilen::tests::modell;
    use crate::verfeinern::{self, tests::quader};

    fn teil_volumen(t: &Teil) -> f64 {
        let p: Vec<V> = t.positionen.iter().map(|x| [x[0] as f64, x[1] as f64, x[2] as f64]).collect();
        verfeinern::volumen(&p, &t.dreiecke)
    }

    #[test]
    fn umriss_eines_quaders() {
        let m = modell(quader([10.0, 20.0, 30.0]));
        let u = umrisse(&m, 0, &[5.1, 40.0]).unwrap();
        assert_eq!(u[0].len(), 1);
        assert_eq!(u[1].len(), 0);
        let r = &u[0][0];
        assert_eq!(r.punkte.len(), 4, "{:?}", r.punkte);
        assert!((flaeche(&r.punkte) - 200.0).abs() < 1e-6, "gegen den Uhrzeigersinn, 10 × 20");
    }

    #[test]
    fn schichten_kleiner_machen() {
        let m = modell(quader([10.0, 10.0, 10.0]));
        // Schichten 4,0–4,2 und 4,2–4,4 werden ein kleines Quadrat 2 × 2 (Farbe 2)
        let klein = Umriss { punkte: vec![[4.0, 4.0], [6.0, 4.0], [6.0, 6.0], [4.0, 6.0]], farben: vec![2; 4] };
        let a = Ersetzen {
            teil: 0,
            schichten: vec![
                NeueSchicht { unten: 4.0, oben: 4.2, umrisse: vec![klein.clone()] },
                NeueSchicht { unten: 4.2, oben: 4.4, umrisse: vec![klein] },
            ],
        };
        let (neu, b) = schichten_ersetzen(&m, &a).unwrap();
        assert_eq!(b.schichten, 2);
        assert!(b.hinweise.is_empty(), "{:?}", b.hinweise);
        assert_eq!(neu.teile.len(), 1);
        let v = teil_volumen(&neu.teile[0]);
        // Glatte Hülle: von 10 × 10 bei 4,0 schräg auf 2 × 2 in der Mitte der ersten Schicht (4,1),
        // gerade bis 4,3, schräg zurück auf 10 × 10 bei 4,4. Die Schrägen sind Pyramidenstümpfe.
        let stumpf = 0.1 / 3.0 * (100.0 + 4.0 + 20.0);
        let soll = 1000.0 - 100.0 * 0.4 + 2.0 * stumpf + 4.0 * 0.2;
        assert!((v - soll).abs() < 0.01, "{v} statt {soll}");
        assert_eq!(verfeinern::offene_kanten(&neu.teile[0].dreiecke), 0, "jedes Stück für sich geschlossen");
        assert!(neu.teile[0].filament.contains(&2));
        // Umriss in der Mitte der geänderten Schicht ist jetzt klein
        let u = umrisse(&neu, 0, &[4.1]).unwrap();
        let summe: f64 = u[0].iter().map(|r| flaeche(&r.punkte)).sum();
        assert!((summe - 4.0).abs() < 1e-3, "{summe}");
    }

    #[test]
    fn loch_und_falsch_herum() {
        let m = modell(quader([10.0, 10.0, 10.0]));
        // Außen im Uhrzeigersinn und Loch gegen ihn: wird umgedreht
        let aussen = Umriss { punkte: vec![[0.0, 0.0], [0.0, 10.0], [10.0, 10.0], [10.0, 0.0]], farben: vec![1, 2, 3, 4] };
        let loch = Umriss { punkte: vec![[3.0, 3.0], [7.0, 3.0], [7.0, 7.0], [3.0, 7.0]], farben: vec![1; 4] };
        let a = Ersetzen { teil: 0, schichten: vec![NeueSchicht { unten: 9.8, oben: 10.0, umrisse: vec![aussen, loch] }] };
        let (neu, b) = schichten_ersetzen(&m, &a).unwrap();
        // Unter der Schicht hat das Original keinen Loch-Ring: die Schicht wird für sich gebaut (eine Stufe)
        assert_eq!(b.hinweise, vec!["An 1 Stelle ändert sich die Form sprunghaft, dort bleibt eine kleine Stufe.".to_string()]);
        let v = teil_volumen(&neu.teile[0]);
        let soll = 1000.0 - 16.0 * 0.2;
        assert!((v - soll).abs() < 0.01, "{v} statt {soll}");
        assert_eq!(verfeinern::offene_kanten(&neu.teile[0].dreiecke), 0);
    }

    #[test]
    fn kleines_loch_wird_ueberbrueckt() {
        // Schmaler Quader, eine Seite (3 mm breit) fehlt: die Schicht hat trotzdem einen Umriss
        let mut t = quader([10.0, 3.0, 10.0]);
        let pos = t.positionen.clone();
        t.dreiecke.retain(|d| !d.iter().all(|&i| (pos[i as usize][0] - 10.0).abs() < 1e-6));
        t.filament.truncate(t.dreiecke.len());
        let m = modell(t);
        let u = umrisse(&m, 0, &[5.0]).unwrap();
        assert_eq!(u[0].len(), 1, "{:?}", u[0]);
        assert!((flaeche(&u[0][0].punkte).abs() - 30.0).abs() < 1e-6);
        // Zu großes Loch (ganze Seite eines breiten Quaders fehlt): kein Umriss
        let mut t = quader([10.0, 10.0, 10.0]);
        let pos = t.positionen.clone();
        t.dreiecke.retain(|d| !d.iter().all(|&i| (pos[i as usize][0] - 10.0).abs() < 1e-6));
        t.filament.truncate(t.dreiecke.len());
        let u = umrisse(&modell(t), 0, &[5.0]).unwrap();
        assert!(u[0].is_empty());
    }

    #[test]
    fn ganz_unten_und_kaputter_umriss() {
        let m = modell(quader([10.0, 10.0, 10.0]));
        // Unterste Schicht breiter (über den Rand hinaus)
        let breit = Umriss { punkte: vec![[-1.0, -1.0], [11.0, -1.0], [11.0, 11.0], [-1.0, 11.0]], farben: vec![1; 4] };
        let a = Ersetzen { teil: 0, schichten: vec![NeueSchicht { unten: 0.0, oben: 0.2, umrisse: vec![breit] }] };
        let (neu, _) = schichten_ersetzen(&m, &a).unwrap();
        let v = teil_volumen(&neu.teile[0]);
        // Ganz unten gibt es keinen Rest: die erste Schicht steht senkrecht auf der Platte (12 × 12 bis 0,1)
        // und geht dann schräg auf das Original (10 × 10 bei 0,2)
        let soll = 1000.0 - 20.0 + 144.0 * 0.1 + 0.1 / 3.0 * (144.0 + 100.0 + 120.0);
        assert!((v - soll).abs() < 0.01, "{v} statt {soll}");
        // Achterschleife: kreuzt sich selbst
        let acht = Umriss { punkte: vec![[0.0, 0.0], [10.0, 8.0], [10.0, 0.0], [0.0, 10.0]], farben: vec![1; 4] };
        let a = Ersetzen { teil: 0, schichten: vec![NeueSchicht { unten: 5.0, oben: 5.2, umrisse: vec![acht] }] };
        let e = schichten_ersetzen(&m, &a).unwrap_err().to_string();
        assert!(e.contains("kreuzt"), "{e}");
    }

    /// Zylinder um (0, 0), Radius `r(z, winkel)`, `n` Punkte je Ring, Ringe alle `dz` von 0 bis `hoch`
    fn zylinder(n: usize, hoch: f64, dz: f64, r: impl Fn(f64, f64) -> f64) -> Teil {
        let stufen = (hoch / dz).round() as usize;
        let mut positionen: Vec<[f32; 3]> = Vec::new();
        for k in 0..=stufen {
            let z = k as f64 * dz;
            for j in 0..n {
                let w = j as f64 / n as f64 * std::f64::consts::TAU;
                positionen.push([(w.cos() * r(z, w)) as f32, (w.sin() * r(z, w)) as f32, z as f32]);
            }
        }
        let (unten, oben) = (positionen.len() as u32, positionen.len() as u32 + 1);
        positionen.push([0.0, 0.0, 0.0]);
        positionen.push([0.0, 0.0, hoch as f32]);
        let p = |k: usize, j: usize| (k * n + j % n) as u32;
        let mut dreiecke = Vec::new();
        for k in 0..stufen {
            for j in 0..n {
                dreiecke.push([p(k, j), p(k, j + 1), p(k + 1, j + 1)]);
                dreiecke.push([p(k, j), p(k + 1, j + 1), p(k + 1, j)]);
            }
        }
        for j in 0..n {
            dreiecke.push([unten, p(0, j + 1), p(0, j)]);
            dreiecke.push([oben, p(stufen, j), p(stufen, j + 1)]);
        }
        let z = dreiecke.len();
        Teil { name: "Zylinder".into(), objekt: "Zylinder".into(), positionen, filament: vec![1; z], bemalung: vec![None; z], dreiecke, grund: 1, ..Default::default() }
    }

    fn kreis(n: usize, r: f64, farbe: u8) -> Umriss {
        let punkte = (0..n)
            .map(|j| {
                let w = j as f64 / n as f64 * std::f64::consts::TAU;
                [w.cos() * r, w.sin() * r]
            })
            .collect();
        Umriss { punkte, farben: vec![farbe; n] }
    }

    #[test]
    fn beule_wird_glatte_huelle() {
        // Zylinder r = 10, 20 hoch, zwischen 8 und 12 mm eine Beule bei 90°
        let beule = |z: f64, w: f64| {
            let d = (w - std::f64::consts::FRAC_PI_2).abs();
            if (8.0..=12.0).contains(&z) && d < 0.3 { 10.0 + 2.0 * (d / 0.3 * std::f64::consts::FRAC_PI_2).cos() * ((z - 10.0) / 2.0 * std::f64::consts::FRAC_PI_2).cos() } else { 10.0 }
        };
        let m = modell(zylinder(64, 20.0, 0.5, beule));
        // Grenzen nicht genau auf einem Punktring des Netzes (dort schiebt der Schnitt um 0,002 mm)
        let (von, bis) = (8.1, 12.1);
        // 20 Schichten zu 0,2 mm, jede ein glatter Kreis (mit anderer Punktzahl als das Original)
        let schichten: Vec<NeueSchicht> = (0..20).map(|i| NeueSchicht { unten: von + i as f64 * 0.2, oben: von + (i + 1) as f64 * 0.2, umrisse: vec![kreis(48, 10.0, 2)] }).collect();
        let (neu, b) = schichten_ersetzen(&m, &Ersetzen { teil: 0, schichten }).unwrap();
        assert!(b.hinweise.is_empty(), "{:?}", b.hinweise);
        assert_eq!(b.schichten, 20);
        let t = &neu.teile[0];
        // Im Bereich keine waagerechten Dreiecke (keine Treppe); Deckel nur auf den Grenzen
        let waagerecht_innen = t
            .dreiecke
            .iter()
            .filter(|d| {
                let z = d.map(|i| t.positionen[i as usize][2] as f64);
                (z[0] - z[1]).abs() < 1e-6 && (z[1] - z[2]).abs() < 1e-6 && z[0] > von + 1e-3 && z[0] < bis - 1e-3
            })
            .count();
        assert_eq!(waagerecht_innen, 0);
        assert_eq!(verfeinern::offene_kanten(&t.dreiecke), 0, "Hülle und Reste geschlossen");
        // Volumen: 64-Eck außen, 48-Eck im Bereich (die Beule ist weg)
        let eck = |n: f64| 0.5 * n * 100.0 * (std::f64::consts::TAU / n).sin();
        let soll = eck(64.0) * 16.0 + eck(48.0) * 4.0;
        let v = teil_volumen(t);
        assert!((v - soll).abs() < 0.005 * soll, "{v} statt etwa {soll}");
        // In der Mitte einer Schicht liegt genau der neue Umriss
        let u = umrisse(&neu, 0, &[10.2]).unwrap();
        assert_eq!(u[0].len(), 1);
        assert!((flaeche(&u[0][0].punkte) - eck(48.0)).abs() < 0.05, "{}", flaeche(&u[0][0].punkte));
        assert!(t.filament.contains(&2));
    }

    #[test]
    fn rueckfall_bei_anderer_ringzahl() {
        // Eine Schicht in der Mitte eines Quaders wird zu zwei getrennten Quadraten: dafür gibt es keine
        // glatte Hülle (unten und oben nur ein Umriss), also wie bisher flache Blöcke
        let m = modell(quader([10.0, 10.0, 10.0]));
        let links = Umriss { punkte: vec![[1.0, 1.0], [4.0, 1.0], [4.0, 9.0], [1.0, 9.0]], farben: vec![1; 4] };
        let rechts = Umriss { punkte: vec![[6.0, 1.0], [9.0, 1.0], [9.0, 9.0], [6.0, 9.0]], farben: vec![1; 4] };
        let a = Ersetzen { teil: 0, schichten: vec![NeueSchicht { unten: 5.0, oben: 5.2, umrisse: vec![links, rechts] }] };
        let (neu, b) = schichten_ersetzen(&m, &a).unwrap();
        assert_eq!(b.hinweise, vec!["An 2 Stellen ändert sich die Form sprunghaft, dort bleibt je eine kleine Stufe.".to_string()]);
        let v = teil_volumen(&neu.teile[0]);
        let soll = 1000.0 - 100.0 * 0.2 + 48.0 * 0.2;
        assert!((v - soll).abs() < 0.01, "{v} statt {soll}");
        assert_eq!(verfeinern::offene_kanten(&neu.teile[0].dreiecke), 0);
    }

    /// Waagerechte Dreiecke strikt zwischen zwei Höhen: (Höhe, Schwerpunkt x, y)
    fn waagerechte(t: &Teil, von: f64, bis: f64) -> Vec<(f64, f64, f64)> {
        t.dreiecke
            .iter()
            .filter_map(|d| {
                let p = d.map(|i| t.positionen[i as usize].map(|x| x as f64));
                let gleich = (p[0][2] - p[1][2]).abs() < 1e-6 && (p[1][2] - p[2][2]).abs() < 1e-6;
                (gleich && p[0][2] > von + 1e-3 && p[0][2] < bis - 1e-3).then(|| (p[0][2], (p[0][0] + p[1][0] + p[2][0]) / 3.0, (p[0][1] + p[1][1] + p[2][1]) / 3.0))
            })
            .collect()
    }

    #[test]
    fn kleiner_zusatzring_bleibt_fuer_sich() {
        // Wie beim Pilz-Stachel: In den oberen zwei Schichten kommt ein winziger Ring (1 mm²) dazu.
        // Der Zylinder wird trotzdem eine glatte Hülle; nur der kleine Ring wird aus Blöcken gebaut.
        let m = modell(zylinder(64, 20.0, 0.5, |_, _| 10.0));
        let (von, bis) = (8.1, 12.1);
        let stachel = Umriss { punkte: vec![[14.5, -0.5], [15.5, -0.5], [15.5, 0.5], [14.5, 0.5]], farben: vec![3; 4] };
        let schichten: Vec<NeueSchicht> = (0..20)
            .map(|i| {
                let mut umrisse = vec![kreis(48, 10.0, 2)];
                if i >= 18 {
                    umrisse.push(stachel.clone());
                }
                NeueSchicht { unten: von + i as f64 * 0.2, oben: von + (i + 1) as f64 * 0.2, umrisse }
            })
            .collect();
        let (neu, b) = schichten_ersetzen(&m, &Ersetzen { teil: 0, schichten }).unwrap();
        assert!(b.hinweise.is_empty(), "{:?}", b.hinweise);
        let t = &neu.teile[0];
        let w = waagerechte(t, von, bis);
        assert!(!w.is_empty());
        assert!(w.iter().all(|&(_, x, y)| (14.4..15.6).contains(&x) && y.abs() < 0.6), "waagerecht nur am Zusatzring: {w:?}");
        assert_eq!(verfeinern::offene_kanten(&t.dreiecke), 0);
        assert!(t.filament.contains(&3));
    }

    /// Drehkörper aus einem Umriss (r, z) um die z-Achse; Punkte mit r = 0 liegen auf der Achse
    fn drehkoerper(profil: &[[f64; 2]], n: usize) -> Teil {
        let mut positionen: Vec<[f32; 3]> = Vec::new();
        let mut index: Vec<Vec<u32>> = Vec::new();
        for &[r, z] in profil {
            if r == 0.0 {
                index.push(vec![positionen.len() as u32; n]);
                positionen.push([0.0, 0.0, z as f32]);
            } else {
                index.push((0..n).map(|j| (positionen.len() + j) as u32).collect());
                for j in 0..n {
                    let w = j as f64 / n as f64 * std::f64::consts::TAU;
                    positionen.push([(w.cos() * r) as f32, (w.sin() * r) as f32, z as f32]);
                }
            }
        }
        let mut dreiecke: Vec<[u32; 3]> = Vec::new();
        for k in 0..profil.len() {
            let (a, b) = (&index[k], &index[(k + 1) % profil.len()]);
            for j in 0..n {
                let j1 = (j + 1) % n;
                for d in [[a[j], a[j1], b[j1]], [a[j], b[j1], b[j]]] {
                    if d[0] != d[1] && d[1] != d[2] && d[0] != d[2] {
                        dreiecke.push(d);
                    }
                }
            }
        }
        let mut t = Teil { name: "Pilz".into(), objekt: "Pilz".into(), positionen, filament: vec![1; dreiecke.len()], bemalung: vec![None; dreiecke.len()], dreiecke, grund: 1, ..Default::default() };
        if teil_volumen(&t) < 0.0 {
            for d in &mut t.dreiecke {
                d.swap(1, 2);
            }
        }
        t
    }

    #[test]
    fn pilzhut_wird_an_der_trennstelle_geteilt() {
        // Stiel r = 3 bis z = 8; Hut r = 10 von 8 bis 12 mit einem Rand (r 7–10), der bis z = 6 herunterhängt.
        // Zwischen 6 und 8: Stiel, Hutrand außen, Luft dazwischen (3 Ringe); darüber 1 Ring.
        let profil = [[0.0, 0.0], [3.0, 0.0], [3.0, 8.0], [7.0, 8.0], [7.0, 6.0], [10.0, 6.0], [10.0, 12.0], [0.0, 12.0]];
        let m = modell(drehkoerper(&profil, 48));
        assert_eq!(verfeinern::offene_kanten(&m.teile[0].dreiecke), 0);
        // Bereich 7,0–10,0 über den Hutansatz; neue Umrisse = die alten (nur der Aufbau wird geprüft)
        let (von, bis) = (7.0, 10.0);
        let schichten: Vec<NeueSchicht> = (0..15)
            .map(|i| {
                let (u, o) = (von + i as f64 * 0.2, von + (i + 1) as f64 * 0.2);
                NeueSchicht { unten: u, oben: o, umrisse: umrisse(&m, 0, &[(u + o) / 2.0]).unwrap().remove(0) }
            })
            .collect();
        assert_eq!(schichten[0].umrisse.len(), 3);
        assert_eq!(schichten[14].umrisse.len(), 1);
        let (neu, b) = schichten_ersetzen(&m, &Ersetzen { teil: 0, schichten }).unwrap();
        // Die Stufe am Hutansatz hat schon das Original: das ist die Form, keine Meldung
        assert!(b.hinweise.is_empty(), "{:?}", b.hinweise);
        let t = &neu.teile[0];
        let w = waagerechte(t, von, bis);
        assert!(!w.is_empty());
        assert!(w.iter().all(|&(z, _, _)| (z - 8.0).abs() < 1e-4), "waagerecht nur an der Trennstelle 8,0: {w:?}");
        assert_eq!(verfeinern::offene_kanten(&t.dreiecke), 0);
        // Volumen fast wie vorher (die Form ist ja dieselbe)
        let (v0, v1) = (teil_volumen(&m.teile[0]), teil_volumen(t));
        assert!((v1 - v0).abs() < 0.01 * v0, "{v1} statt etwa {v0}");
    }

    #[test]
    fn kugel_hat_nach_dem_ersetzen_keine_naht() {
        // Kugel r = 10 (Mitte z = 10, 60 Stufen im Umriss, 64 Punkte je Ring); Bereich 7,1–12,1 mm wird
        // durch die eigenen Umrisse ersetzt. Hülle und Reste sollen ein einziges geschlossenes Netz sein.
        let profil: Vec<[f64; 2]> = (0..=60).map(|k| {
            let w = k as f64 / 60.0 * std::f64::consts::PI;
            [if k == 0 || k == 60 { 0.0 } else { 10.0 * w.sin() }, 10.0 - 10.0 * w.cos()]
        }).collect();
        let m = modell(drehkoerper(&profil, 64));
        let (von, bis) = (7.1, 12.1);
        let schichten: Vec<NeueSchicht> = (0..25)
            .map(|i| {
                let (u, o) = (von + i as f64 * 0.2, von + (i + 1) as f64 * 0.2);
                NeueSchicht { unten: u, oben: o, umrisse: umrisse(&m, 0, &[(u + o) / 2.0]).unwrap().remove(0) }
            })
            .collect();
        let (neu, b) = schichten_ersetzen(&m, &Ersetzen { teil: 0, schichten }).unwrap();
        assert!(b.hinweise.is_empty(), "{:?}", b.hinweise);
        let t = &neu.teile[0];
        // Jede Kante genau zweimal, in beiden Richtungen je einmal
        let mut kanten: HashMap<(u32, u32), i32> = HashMap::new();
        for d in &t.dreiecke {
            for k in 0..3 {
                let (a, b) = (d[k], d[(k + 1) % 3]);
                *kanten.entry((a.min(b), a.max(b))).or_default() += if a < b { 1 } else { 10 };
            }
        }
        let falsch = kanten.values().filter(|&&n| n != 11).count();
        assert_eq!(falsch, 0, "{falsch} Kanten nicht genau einmal hin und einmal zurück");
        // Keine waagerechten Dreiecke an den Bereichsgrenzen (keine Deckel im Innern)
        let p = |i: u32| t.positionen[i as usize].map(|x| x as f64);
        let deckel = t.dreiecke.iter().filter(|d| {
            let z = d.map(|i| p(i)[2]);
            (z[0] - z[1]).abs() < 1e-6 && (z[1] - z[2]).abs() < 1e-6 && z[0] > 0.5 && z[0] < 19.5
        }).count();
        assert_eq!(deckel, 0);
        // Knick zwischen Nachbardreiecken: an der Naht nicht größer als sonst auf der Kugel
        let normale = |d: &[u32; 3]| {
            let (a, b, c) = (p(d[0]), p(d[1]), p(d[2]));
            let n = kreuz3(sub3(b, a), sub3(c, a));
            let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
            [n[0] / l, n[1] / l, n[2] / l]
        };
        let mut an_kante: HashMap<(u32, u32), Vec<usize>> = HashMap::new();
        for (ti, d) in t.dreiecke.iter().enumerate() {
            for k in 0..3 {
                let (a, b) = (d[k], d[(k + 1) % 3]);
                an_kante.entry((a.min(b), a.max(b))).or_default().push(ti);
            }
        }
        let (mut naht, mut sonst) = (0.0f64, 0.0f64);
        for (&(a, b), ts) in &an_kante {
            let (n1, n2) = (normale(&t.dreiecke[ts[0]]), normale(&t.dreiecke[ts[1]]));
            let w = (n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]).clamp(-1.0, 1.0).acos().to_degrees();
            let an_grenze = [von, bis].iter().any(|g| (p(a)[2] - g).abs() < 0.3 && (p(b)[2] - g).abs() < 0.3 && (p(a)[2] - p(b)[2]).abs() < 1e-6);
            if an_grenze { naht = naht.max(w) } else { sonst = sonst.max(w) }
        }
        assert!(naht > 0.0, "Naht gefunden");
        assert!(naht <= sonst, "Knick an der Naht {naht:.2}° gegen {sonst:.2}° sonst");
        let (v0, v1) = (teil_volumen(&m.teile[0]), teil_volumen(t));
        assert!((v1 - v0).abs() < 0.005 * v0, "{v1} statt etwa {v0}");
    }

    /// Ein Teil aus mehreren Quadern (je `groesse`, Mitte `mitte`, um z gedreht), die sich durchdringen
    fn balken(liste: &[([f32; 3], [f32; 2], f32)]) -> Teil {
        let mut t = Teil { name: "Balken".into(), objekt: "Balken".into(), grund: 1, ..Default::default() };
        for &(groesse, mitte, winkel) in liste {
            let q = quader(groesse);
            let basis = t.positionen.len() as u32;
            let (s, c) = winkel.to_radians().sin_cos();
            for p in &q.positionen {
                let (x, y) = (p[0] - groesse[0] / 2.0, p[1] - groesse[1] / 2.0);
                t.positionen.push([mitte[0] + x * c - y * s, mitte[1] + x * s + y * c, p[2]]);
            }
            t.dreiecke.extend(q.dreiecke.iter().map(|d| d.map(|i| i + basis)));
        }
        t.filament = vec![1; t.dreiecke.len()];
        t.bemalung = vec![None; t.dreiecke.len()];
        t
    }

    fn kreuzt_selbst(r: &Umriss) -> bool {
        let n = r.punkte.len();
        (0..n).any(|i| (i + 2..n).any(|j| (j + 1) % n != i && kreuzen(r.punkte[i], r.punkte[(i + 1) % n], r.punkte[j], r.punkte[(j + 1) % n])))
    }

    #[test]
    fn x_aus_zwei_balken_wird_ein_ring() {
        // Zwei Balken 40 × 6, um ±45° gedreht, durchdringen sich in der Mitte
        let m = modell(balken(&[([40.0, 6.0, 10.0], [0.0, 0.0], 45.0), ([40.0, 6.0, 10.0], [0.0, 0.0], -45.0)]));
        let u = umrisse(&m, 0, &[0.5, 5.0, 9.5]).unwrap();
        for schicht in &u {
            assert_eq!(schicht.len(), 1, "{schicht:?}");
            let r = &schicht[0];
            assert!(!kreuzt_selbst(r));
            // Fläche: zwei Balken minus das doppelt gezählte Quadrat 6 × 6 in der Mitte
            let a = flaeche(&r.punkte);
            assert!((a - (2.0 * 240.0 - 36.0)).abs() < 1e-3, "{a}");
            assert_eq!(r.punkte.len(), 12, "Kreuzform mit 12 Ecken");
        }
    }

    #[test]
    fn rahmen_aus_vier_balken_behaelt_sein_loch() {
        // Vier Balken, die sich an den Ecken überlappen: außen 30 × 30, innen ein Loch 20 × 20
        let m = modell(balken(&[
            ([30.0, 5.0, 4.0], [0.0, -12.5], 0.0),
            ([30.0, 5.0, 4.0], [0.0, 12.5], 0.0),
            ([5.0, 30.0, 4.0], [-12.5, 0.0], 0.0),
            ([5.0, 30.0, 4.0], [12.5, 0.0], 0.0),
        ]));
        let u = umrisse(&m, 0, &[2.0]).unwrap();
        assert_eq!(u[0].len(), 2, "{:?}", u[0]);
        let mut flaechen: Vec<f64> = u[0].iter().map(|r| flaeche(&r.punkte)).collect();
        flaechen.sort_by(f64::total_cmp);
        assert!((flaechen[0] + 400.0).abs() < 1e-3, "Loch im Uhrzeigersinn: {flaechen:?}");
        assert!((flaechen[1] - 900.0).abs() < 1e-3, "{flaechen:?}");
        assert!(u[0].iter().all(|r| !kreuzt_selbst(r)));
        // Ein sauberer Ring mit Loch (Rahmen aus einem Stück) bleibt, wie er ist
        let aussen = Umriss { punkte: vec![[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 10.0]], farben: vec![1, 2, 3, 4] };
        let loch = Umriss { punkte: vec![[3.0, 3.0], [3.0, 7.0], [7.0, 7.0], [7.0, 3.0]], farben: vec![5; 4] };
        let aus = materialflaeche(vec![aussen.clone(), loch.clone()]);
        assert_eq!(aus.len(), 2);
        assert_eq!(aus[0].punkte, aussen.punkte);
        assert_eq!(aus[1].farben, loch.farben);
    }
}
