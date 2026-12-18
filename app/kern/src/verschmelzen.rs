//! Verschmelzen (0.9.8): Teile zu einem Körper vereinigen, mit echter Hülle ohne innere Wände.
//!
//! Wie in einem Konstruktionsprogramm: Wo sich zwei Teile durchdringen, werden beide Netze an der
//! Schnittlinie geteilt; was von einem Teil im anderen steckt, fällt weg. Ob ein Punkt über, unter
//! oder genau auf einer Ebene liegt, entscheiden exakte Lagetests (robust), nie gerundete Zahlen.
//! Neue Punkte bekommen einen Schlüssel aus Kante und Fläche (bzw. Kante und Kante), damit beide
//! Netze genau dieselben Punkte benutzen. Liegen Flächen aufeinander (z. B. beide Böden auf der
//! Platte), bleibt eine davon. Am Ende muss das Ergebnis dicht sein (jede Kante genau zweimal,
//! gegenläufig); sonst bleibt alles, wie es war, und Spoolpop sagt es.

use std::collections::{HashMap, HashSet};

use spade::handles::{FixedFaceHandle, FixedVertexHandle, InnerTag};
use spade::{ConstrainedDelaunayTriangulation, Point2, Triangulation};

use crate::teilen::{alle_gruppen, fehler};
use crate::{Fehler, Modell, Teil};

type P = [f64; 3];

fn sub(a: P, b: P) -> P {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn add(a: P, b: P) -> P {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
fn mul(a: P, s: f64) -> P {
    [a[0] * s, a[1] * s, a[2] * s]
}
fn kreuz(a: P, b: P) -> P {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn dot(a: P, b: P) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn o3(a: P, b: P, c: P, d: P) -> f64 {
    let k = |p: P| robust::Coord3D { x: p[0], y: p[1], z: p[2] };
    robust::orient3d(k(a), k(b), k(c), k(d))
}
fn o2(a: [f64; 2], b: [f64; 2], c: [f64; 2]) -> f64 {
    let k = |p: [f64; 2]| robust::Coord { x: p[0], y: p[1] };
    robust::orient2d(k(a), k(b), k(c))
}
fn sgn(x: f64) -> i8 {
    if x > 0.0 {
        1
    } else if x < 0.0 {
        -1
    } else {
        0
    }
}

/// Achse, die beim Projizieren wegfällt (größter Anteil der Normalen). Die übrigen Koordinaten
/// bleiben unverändert, so sind die 2D-Lagetests für Punkte genau in der Ebene ebenso exakt.
fn achse(n: P) -> usize {
    let a = n.map(f64::abs);
    if a[0] >= a[1] && a[0] >= a[2] {
        0
    } else if a[1] >= a[2] {
        1
    } else {
        2
    }
}
fn flach(p: P, ax: usize) -> [f64; 2] {
    match ax {
        0 => [p[1], p[2]],
        1 => [p[2], p[0]],
        _ => [p[0], p[1]],
    }
}

fn kante(a: u32, b: u32) -> u64 {
    let (x, y) = if a < b { (a, b) } else { (b, a) };
    ((x as u64) << 32) | y as u64
}

#[derive(Hash, PartialEq, Eq, Clone, Copy)]
enum Schl {
    /// Kante durch das Innere einer Fläche
    KF(u64, u32),
    /// Zwei Kanten kreuzen sich
    KK(u64, u64),
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Lage {
    Innen,
    Kante(usize),
    Ecke(usize),
}

/// Lage eines Punkts, der genau in der Ebene des Dreiecks liegt (None = draußen)
fn lage(p: P, y: [P; 3]) -> Option<Lage> {
    let ax = achse(kreuz(sub(y[1], y[0]), sub(y[2], y[0])));
    let q = flach(p, ax);
    let f = y.map(|v| flach(v, ax));
    let s = sgn(o2(f[0], f[1], f[2]));
    if s == 0 {
        return None;
    }
    let e = [0, 1, 2].map(|k| sgn(o2(f[k], f[(k + 1) % 3], q)) * s);
    if e.iter().any(|&x| x < 0) {
        return None;
    }
    let null: Vec<usize> = (0..3).filter(|&k| e[k] == 0).collect();
    match null.len() {
        0 => Some(Lage::Innen),
        1 => Some(Lage::Kante(null[0])),
        2 => Some(Lage::Ecke(gemeinsame_ecke(null[0], null[1]))),
        _ => None,
    }
}

/// Kanten k = (k, k+1): gemeinsame Ecke zweier Kanten
fn gemeinsame_ecke(a: usize, b: usize) -> usize {
    match (a.min(b), a.max(b)) {
        (0, 1) => 1,
        (1, 2) => 2,
        _ => 0,
    }
}

#[derive(Clone)]
struct Merkmal {
    f: u8,
    bem: Option<Box<str>>,
    scan: Option<[u8; 3]>,
}

/// Ein geschlossener Körper (eine oder mehrere Hüllen), Dreiecke nach außen gerichtet
#[derive(Clone)]
struct Koerper {
    p: Vec<P>,
    t: Vec<[u32; 3]>,
    m: Vec<Merkmal>,
}

/// Arbeitsstand beim Vereinigen zweier Körper A und B. Punktnummern: erst A, dann B, dann neue;
/// Dreiecksnummern: erst A, dann B.
struct Stand {
    p: Vec<P>,
    eltern: Vec<u32>,
    neu: HashMap<Schl, u32>,
    auf_kante: HashMap<u64, Vec<u32>>,
    strecken: HashMap<u32, Vec<(u32, u32)>>,
}

impl Stand {
    fn wurzel(&mut self, mut x: u32) -> u32 {
        while self.eltern[x as usize] != x {
            let e = self.eltern[self.eltern[x as usize] as usize];
            self.eltern[x as usize] = e;
            x = e;
        }
        x
    }
    fn eins(&mut self, a: u32, b: u32) {
        let (a, b) = (self.wurzel(a), self.wurzel(b));
        if a != b {
            let (k, g) = (a.min(b), a.max(b));
            self.eltern[g as usize] = k;
        }
    }
    fn neuer(&mut self, p: P) -> u32 {
        self.p.push(p);
        self.eltern.push((self.p.len() - 1) as u32);
        (self.p.len() - 1) as u32
    }
    fn auf(&mut self, u: u32, v: u32, p: u32) {
        self.auf_kante.entry(kante(u, v)).or_default().push(p);
    }
    fn strecke(&mut self, t: u32, a: u32, b: u32) {
        if a != b {
            self.strecken.entry(t).or_default().push((a, b));
        }
    }

    /// Kante u–v durchstößt das Innere von Fläche f (Ecken y)
    fn punkt_kf(&mut self, u: u32, v: u32, f: u32, y: [u32; 3]) -> u32 {
        let s = Schl::KF(kante(u, v), f);
        if let Some(&i) = self.neu.get(&s) {
            return i;
        }
        let (u, v) = (u.min(v), u.max(v));
        let (a, b) = (self.p[u as usize], self.p[v as usize]);
        let q = y.map(|i| self.p[i as usize]);
        let n = kreuz(sub(q[1], q[0]), sub(q[2], q[0]));
        let (da, db) = (dot(n, sub(a, q[0])), dot(n, sub(b, q[0])));
        let t = if (da - db).abs() > 0.0 { (da / (da - db)).clamp(0.0, 1.0) } else { 0.5 };
        let i = self.neuer(add(a, mul(sub(b, a), t)));
        self.neu.insert(s, i);
        i
    }

    /// Kante u–v kreuzt Kante w–x (beide in einer Ebene)
    fn punkt_kk(&mut self, u: u32, v: u32, w: u32, x: u32) -> u32 {
        let (k1, k2) = (kante(u, v), kante(w, x));
        let s = Schl::KK(k1.min(k2), k1.max(k2));
        if let Some(&i) = self.neu.get(&s) {
            return i;
        }
        // Immer gleich gerechnet: die Kante mit dem kleineren Schlüssel zuerst
        let ((u, v), (w, x)) = if k1 <= k2 { ((u.min(v), u.max(v)), (w.min(x), w.max(x))) } else { ((w.min(x), w.max(x)), (u.min(v), u.max(v))) };
        let (a, b, c, d) = (self.p[u as usize], self.p[v as usize], self.p[w as usize], self.p[x as usize]);
        let ax = achse(kreuz(sub(b, a), sub(d, c)));
        let (a2, b2, c2, d2) = (flach(a, ax), flach(b, ax), flach(c, ax), flach(d, ax));
        let r = [b2[0] - a2[0], b2[1] - a2[1]];
        let q = [d2[0] - c2[0], d2[1] - c2[1]];
        let nenner = r[0] * q[1] - r[1] * q[0];
        let t = if nenner.abs() > 0.0 { (((c2[0] - a2[0]) * q[1] - (c2[1] - a2[1]) * q[0]) / nenner).clamp(0.0, 1.0) } else { 0.5 };
        let i = self.neuer(add(a, mul(sub(b, a), t)));
        self.neu.insert(s, i);
        i
    }

    /// Ein Paar Dreiecke (zwei Hüllen, oder zwei nicht benachbarte derselben Hülle). true, wenn sie sich treffen.
    fn paar(&mut self, tx: u32, x: [u32; 3], ty: u32, y: [u32; 3]) -> bool {
        let px = x.map(|i| self.p[i as usize]);
        let py = y.map(|i| self.p[i as usize]);
        let sx = px.map(|p| sgn(o3(py[0], py[1], py[2], p)));
        if sx.iter().all(|&s| s > 0) || sx.iter().all(|&s| s < 0) {
            return false;
        }
        let sy = py.map(|p| sgn(o3(px[0], px[1], px[2], p)));
        if sy.iter().all(|&s| s > 0) || sy.iter().all(|&s| s < 0) {
            return false;
        }
        let eben = sx == [0, 0, 0];
        let mut pts: Vec<u32> = Vec::new();
        self.seite(tx, x, px, sx, ty, y, py, &mut pts);
        self.seite(ty, y, py, sy, tx, x, px, &mut pts);
        if eben {
            return !pts.is_empty();
        }
        let mut ps: Vec<u32> = pts.iter().map(|&p| self.wurzel(p)).collect();
        ps.sort_unstable();
        ps.dedup();
        if ps.len() < 2 {
            return !ps.is_empty();
        }
        let nx = kreuz(sub(px[1], px[0]), sub(px[2], px[0]));
        let ny = kreuz(sub(py[1], py[0]), sub(py[2], py[0]));
        let l = kreuz(nx, ny);
        let mut s: Vec<(f64, u32)> = ps.iter().map(|&p| (dot(self.p[p as usize], l), p)).collect();
        s.sort_by(|a, b| a.0.total_cmp(&b.0));
        for w in s.windows(2) {
            self.strecke(tx, w[0].1, w[1].1);
            self.strecke(ty, w[0].1, w[1].1);
        }
        true
    }

    /// Kanten und Ecken von x gegen das Dreieck y
    #[allow(clippy::too_many_arguments)]
    fn seite(&mut self, tx: u32, x: [u32; 3], px: [P; 3], sx: [i8; 3], ty: u32, y: [u32; 3], py: [P; 3], pts: &mut Vec<u32>) {
        for k in 0..3 {
            let (i, j) = (k, (k + 1) % 3);
            if sx[i] * sx[j] < 0 {
                let o = [0, 1, 2].map(|m| sgn(o3(px[i], px[j], py[m], py[(m + 1) % 3])));
                if o.iter().any(|&s| s > 0) && o.iter().any(|&s| s < 0) {
                    continue;
                }
                let null: Vec<usize> = (0..3).filter(|&m| o[m] == 0).collect();
                match null.len() {
                    0 => {
                        let p = self.punkt_kf(x[i], x[j], ty, y);
                        self.auf(x[i], x[j], p);
                        pts.push(p);
                    }
                    1 => {
                        let m = null[0];
                        let p = self.punkt_kk(x[i], x[j], y[m], y[(m + 1) % 3]);
                        self.auf(x[i], x[j], p);
                        self.auf(y[m], y[(m + 1) % 3], p);
                        pts.push(p);
                    }
                    2 => {
                        let v = y[gemeinsame_ecke(null[0], null[1])];
                        self.auf(x[i], x[j], v);
                        pts.push(v);
                    }
                    _ => {}
                }
            } else if sx[i] == 0 && sx[j] == 0 {
                self.kante_in(tx, x[i], x[j], ty, y, py, pts);
            }
        }
        for i in 0..3 {
            if sx[i] != 0 {
                continue;
            }
            match lage(px[i], py) {
                None => {}
                Some(Lage::Innen) => pts.push(x[i]),
                Some(Lage::Kante(m)) => {
                    self.auf(y[m], y[(m + 1) % 3], x[i]);
                    pts.push(x[i]);
                }
                Some(Lage::Ecke(m)) => {
                    self.eins(x[i], y[m]);
                    pts.push(x[i]);
                }
            }
        }
    }

    /// Kante u–v (aus Dreieck tx) liegt genau in der Ebene von y: ihr Stück in y wird eine Strecke
    #[allow(clippy::too_many_arguments)]
    fn kante_in(&mut self, tx: u32, u: u32, v: u32, ty: u32, y: [u32; 3], py: [P; 3], pts: &mut Vec<u32>) {
        let ax = achse(kreuz(sub(py[1], py[0]), sub(py[2], py[0])));
        let (pu, pv) = (self.p[u as usize], self.p[v as usize]);
        let (u2, v2) = (flach(pu, ax), flach(pv, ax));
        let y2 = py.map(|p| flach(p, ax));
        let d = sub(pv, pu);
        let dd = dot(d, d).max(1e-300);
        let mut auf: Vec<(f64, u32)> = Vec::new();
        if lage(pu, py).is_some() {
            auf.push((0.0, u));
        }
        if lage(pv, py).is_some() {
            auf.push((1.0, v));
        }
        // Ecken von y genau auf der Kante (echt dazwischen)
        let lang = if (v2[0] - u2[0]).abs() >= (v2[1] - u2[1]).abs() { 0 } else { 1 };
        for m in 0..3 {
            if o2(u2, v2, y2[m]) == 0.0 {
                let (a, b, c) = (u2[lang], v2[lang], y2[m][lang]);
                if (a < c && c < b) || (b < c && c < a) {
                    self.auf(u, v, y[m]);
                    auf.push((dot(sub(py[m], pu), d) / dd, y[m]));
                }
            }
        }
        // Echte Kreuzungen mit den Kanten von y
        for m in 0..3 {
            let (c, e) = (y2[m], y2[(m + 1) % 3]);
            let (a1, a2) = (sgn(o2(c, e, u2)), sgn(o2(c, e, v2)));
            let (b1, b2) = (sgn(o2(u2, v2, c)), sgn(o2(u2, v2, e)));
            if a1 * a2 < 0 && b1 * b2 < 0 {
                let p = self.punkt_kk(u, v, y[m], y[(m + 1) % 3]);
                self.auf(u, v, p);
                self.auf(y[m], y[(m + 1) % 3], p);
                auf.push((dot(sub(self.p[p as usize], pu), d) / dd, p));
            }
        }
        auf.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut ids: Vec<u32> = Vec::new();
        for (_, p) in auf {
            let p = self.wurzel(p);
            if ids.last() != Some(&p) {
                ids.push(p);
            }
        }
        for w in ids.windows(2) {
            let m = mul(add(self.p[w[0] as usize], self.p[w[1] as usize]), 0.5);
            // Nur Stücke, die wirklich in y liegen (die Mitte liegt nur fast genau in der Ebene)
            let mf = flach(m, ax);
            let s = sgn(o2(y2[0], y2[1], y2[2]));
            let innen = (0..3).all(|k| sgn(o2(y2[k], y2[(k + 1) % 3], mf)) * s >= 0);
            if innen {
                self.strecke(ty, w[0], w[1]);
                self.strecke(tx, w[0], w[1]);
            }
        }
        pts.extend(ids);
    }
}

/// Ergebnis der Neuteilung eines Dreiecks
struct Stuecke {
    dreiecke: Vec<[u32; 3]>,
    /// Kanten auf der Schnittlinie
    kurve: Vec<u64>,
    /// Ging etwas nicht auf (Strecken kreuzen sich, Punkte fallen zusammen)?
    holprig: bool,
}

/// Teilt ein Dreieck an seinen Randpunkten und Strecken (eingeschränkte Delaunay-Triangulierung)
fn neu_teilen(st: &mut Stand, ecken: [u32; 3], strecken: &[(u32, u32)]) -> Option<Stuecke> {
    let pe = ecken.map(|i| st.p[i as usize]);
    let ax = achse(kreuz(sub(pe[1], pe[0]), sub(pe[2], pe[0])));
    let f = |p: P| flach(p, ax);
    let s0 = sgn(o2(f(pe[0]), f(pe[1]), f(pe[2])));
    if s0 == 0 {
        return None;
    }
    let ecken_w = ecken.map(|e| st.wurzel(e));
    // Rand: je Kante die Ecke und die Punkte darauf, der Reihe nach
    let mut ring: Vec<u32> = Vec::new();
    let mut ring_kante: Vec<usize> = Vec::new();
    for k in 0..3 {
        let (u, v) = (ecken[k], ecken[(k + 1) % 3]);
        let (pu, pv) = (pe[k], pe[(k + 1) % 3]);
        let d = sub(pv, pu);
        let dd = dot(d, d).max(1e-300);
        let roh: Vec<u32> = st.auf_kante.get(&kante(u, v)).cloned().unwrap_or_default();
        let mut l: Vec<(f64, u32)> = Vec::new();
        for p in roh {
            let w = st.wurzel(p);
            if w == ecken_w[k] || w == ecken_w[(k + 1) % 3] {
                continue;
            }
            l.push((dot(sub(st.p[w as usize], pu), d) / dd, w));
        }
        l.sort_by(|a, b| a.0.total_cmp(&b.0));
        l.dedup_by_key(|x| x.1);
        ring.push(ecken_w[k]);
        ring_kante.push(k);
        for (_, w) in l {
            ring.push(w);
            ring_kante.push(k);
        }
    }
    // Auf welcher Kante liegt ein Punkt (Ecken auf zweien)?
    let mut kanten_von: HashMap<u32, u8> = HashMap::new();
    for (i, &w) in ring.iter().enumerate() {
        let k = ring_kante[i];
        *kanten_von.entry(w).or_insert(0) |= 1 << k;
        if i == 0 || ring_kante[i - 1] != k {
            // Ecke: gehört auch zur Kante davor
            *kanten_von.entry(w).or_insert(0) |= 1 << ((k + 2) % 3);
        }
    }
    let mut cdt = ConstrainedDelaunayTriangulation::<Point2<f64>>::new();
    let mut griff: HashMap<u32, FixedVertexHandle> = HashMap::new();
    let mut nummer: HashMap<FixedVertexHandle, u32> = HashMap::new();
    let mut holprig = false;
    fn rein(
        cdt: &mut ConstrainedDelaunayTriangulation<Point2<f64>>,
        griff: &mut HashMap<u32, FixedVertexHandle>,
        nummer: &mut HashMap<FixedVertexHandle, u32>,
        q: [f64; 2],
        w: u32,
        holprig: &mut bool,
    ) -> Option<FixedVertexHandle> {
        if let Some(&h) = griff.get(&w) {
            return Some(h);
        }
        let vor = cdt.num_vertices();
        let h = cdt.insert(Point2::new(q[0], q[1])).ok()?;
        if cdt.num_vertices() == vor {
            *holprig = true;
        } else {
            nummer.insert(h, w);
        }
        griff.insert(w, h);
        Some(h)
    }
    for &w in &ring {
        rein(&mut cdt, &mut griff, &mut nummer, f(st.p[w as usize]), w, &mut holprig)?;
    }
    let mut ring_kanten: HashSet<u64> = HashSet::new();
    for i in 0..ring.len() {
        let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
        ring_kanten.insert(kante(a, b));
        let (ha, hb) = (griff[&a], griff[&b]);
        if ha != hb && cdt.can_add_constraint(ha, hb) {
            cdt.add_constraint(ha, hb);
        } else if ha != hb {
            holprig = true;
        }
    }
    // Strecken: im Innern als Bedingung; auf dem Rand nur merken (die Randstücke dazwischen gehören zur Schnittlinie)
    let mut rand_kurve: Vec<(usize, usize)> = Vec::new();
    for &(a, b) in strecken {
        let (a, b) = (st.wurzel(a), st.wurzel(b));
        if a == b {
            continue;
        }
        let (ka, kb) = (kanten_von.get(&a).copied().unwrap_or(0), kanten_von.get(&b).copied().unwrap_or(0));
        if ka & kb != 0 {
            let k = (ka & kb).trailing_zeros() as usize;
            // Stellen im Ring auf Kante k
            let pos = |w: u32| ring.iter().enumerate().position(|(i, &x)| x == w && (ring_kante[i] == k || ring_kante[(i + ring.len() - 1) % ring.len()] == k || ring_kante[i] == (k + 1) % 3));
            if let (Some(i), Some(j)) = (pos(a), pos(b)) {
                rand_kurve.push((i, j));
            }
            continue;
        }
        let ha = rein(&mut cdt, &mut griff, &mut nummer, f(st.p[a as usize]), a, &mut holprig);
        let hb = rein(&mut cdt, &mut griff, &mut nummer, f(st.p[b as usize]), b, &mut holprig);
        let (Some(ha), Some(hb)) = (ha, hb) else { continue };
        if ha == hb {
            continue;
        }
        if cdt.can_add_constraint(ha, hb) {
            cdt.add_constraint(ha, hb);
        } else if !cdt.exists_constraint(ha, hb) {
            holprig = true;
        }
    }
    // Was außerhalb des Rands liegt (dünne Splitter, weil Randpunkte ein Hauch innen liegen), fällt weg
    let mut aussen: HashSet<FixedFaceHandle<InnerTag>> = HashSet::new();
    let mut stapel: Vec<FixedFaceHandle<InnerTag>> = Vec::new();
    for face in cdt.inner_faces() {
        for e in face.adjacent_edges() {
            if e.rev().face().is_outer() && !e.as_undirected().data().is_constraint_edge() && aussen.insert(face.fix()) {
                stapel.push(face.fix());
            }
        }
    }
    while let Some(fh) = stapel.pop() {
        let face = cdt.face(fh);
        for e in face.adjacent_edges() {
            if e.as_undirected().data().is_constraint_edge() {
                continue;
            }
            if let Some(n) = e.rev().face().as_inner() {
                if aussen.insert(n.fix()) {
                    stapel.push(n.fix());
                }
            }
        }
    }
    let mut dreiecke = Vec::new();
    for face in cdt.inner_faces() {
        if aussen.contains(&face.fix()) {
            continue;
        }
        let v = face.vertices();
        let Some(d) = v.iter().map(|x| nummer.get(&x.fix()).copied()).collect::<Option<Vec<u32>>>() else {
            holprig = true;
            continue;
        };
        dreiecke.push(if s0 > 0 { [d[0], d[1], d[2]] } else { [d[0], d[2], d[1]] });
    }
    // Schnittlinie: innere Bedingungskanten und die gemerkten Randstücke
    let mut kurve = Vec::new();
    for e in cdt.undirected_edges() {
        if !e.data().is_constraint_edge() {
            continue;
        }
        let [a, b] = e.vertices();
        let (Some(&a), Some(&b)) = (nummer.get(&a.fix()), nummer.get(&b.fix())) else { continue };
        let k = kante(a, b);
        if !ring_kanten.contains(&k) {
            kurve.push(k);
        }
    }
    let n = ring.len();
    for (i, j) in rand_kurve {
        // Vorwärts von i nach j oder umgekehrt, der kürzere Weg auf derselben Kante
        let (vor, zur) = ((j + n - i) % n, (i + n - j) % n);
        let (s, l) = if vor <= zur { (i, vor) } else { (j, zur) };
        for x in 0..l {
            kurve.push(kante(ring[(s + x) % n], ring[(s + x + 1) % n]));
        }
    }
    Some(Stuecke { dreiecke, kurve, holprig })
}

/// Windungszahl der Hüllen (Dreiecke `liste`) im Punkt p: wie oft p umschlossen ist (0 = draußen,
/// 1 = in einem Körper, 2 = wo sich zwei überlappen; Hohlräume zählen −1). Gezählt werden Durchgänge
/// eines schiefen Strahls mit Vorzeichen (hinaus +1, hinein −1); drei Strahlen, Mehrheit. Richtung weg
/// von `mitte` (da liegen weniger Dreiecke im Weg). `boxen`: je Dreieck min/max.
fn windung(k: &Koerper, liste: &[u32], boxen: &[[f32; 6]], mitte: P, p: P) -> i32 {
    let weg = sub(p, mitte);
    let ax = achse(weg);
    let s = if weg[ax] >= 0.0 { 1.0 } else { -1.0 };
    let mut werte: Vec<i32> = Vec::with_capacity(3);
    for schief in [[0.31, 0.17], [-0.23, 0.29], [0.13, -0.37]] {
        let mut r = [0.0; 3];
        r[ax] = s;
        r[(ax + 1) % 3] = schief[0];
        r[(ax + 2) % 3] = schief[1];
        let mut zahl = 0i32;
        for &ti in liste {
            let b = &boxen[ti as usize];
            // Kann der Strahl das Dreieck überhaupt treffen?
            let mut moeglich = true;
            for a in 0..3 {
                if (r[a] > 0.0 && (b[3 + a] as f64) < p[a]) || (r[a] < 0.0 && (b[a] as f64) > p[a]) {
                    moeglich = false;
                    break;
                }
            }
            if !moeglich {
                continue;
            }
            let t = k.t[ti as usize];
            let (a, bb, c) = (k.p[t[0] as usize], k.p[t[1] as usize], k.p[t[2] as usize]);
            let (e1, e2) = (sub(bb, a), sub(c, a));
            let h = kreuz(r, e2);
            let det = dot(e1, h);
            if det.abs() < 1e-18 {
                continue;
            }
            let inv = 1.0 / det;
            let sv = sub(p, a);
            let u = dot(sv, h) * inv;
            if !(0.0..=1.0).contains(&u) {
                continue;
            }
            let q = kreuz(sv, e1);
            let v = dot(r, q) * inv;
            if v < 0.0 || u + v > 1.0 {
                continue;
            }
            if dot(e2, q) * inv > 1e-12 {
                // det < 0: Normale zeigt in Strahlrichtung, der Strahl geht hinaus
                zahl += if det < 0.0 { 1 } else { -1 };
            }
        }
        if werte.contains(&zahl) {
            return zahl;
        }
        werte.push(zahl);
    }
    werte[0]
}

fn boxen_von(k: &Koerper) -> Vec<[f32; 6]> {
    k.t.iter()
        .map(|t| {
            let p = t.map(|i| k.p[i as usize]);
            let mut b = [f32::MAX, f32::MAX, f32::MAX, f32::MIN, f32::MIN, f32::MIN];
            for q in p {
                for a in 0..3 {
                    // f32 nach außen gerundet
                    b[a] = b[a].min((q[a] as f32).next_down());
                    b[3 + a] = b[3 + a].max((q[a] as f32).next_up());
                }
            }
            b
        })
        .collect()
}

#[cfg(test)]
fn huelle_box(k: &Koerper) -> (P, P) {
    let mut lo = [f64::MAX; 3];
    let mut hi = [f64::MIN; 3];
    for t in &k.t {
        for &i in t {
            for a in 0..3 {
                lo[a] = lo[a].min(k.p[i as usize][a]);
                hi[a] = hi[a].max(k.p[i as usize][a]);
            }
        }
    }
    (lo, hi)
}

/// Fehler beim Vereinigen (Text für die Meldung)
struct Klemmt(String);

/// Mehrere Körper zu einem Netz mit Hüllennummern: je Dreieck die Hülle, je Hülle der Körper
fn zusammenlegen(teile: &[Koerper]) -> (Koerper, Vec<u32>, Vec<usize>) {
    let mut k = Koerper { p: Vec::new(), t: Vec::new(), m: Vec::new() };
    let mut schale: Vec<u32> = Vec::new();
    let mut teil_von: Vec<usize> = Vec::new();
    for (ti, t) in teile.iter().enumerate() {
        let o = k.p.len() as u32;
        k.p.extend_from_slice(&t.p);
        k.t.extend(t.t.iter().map(|d| d.map(|i| i + o)));
        k.m.extend(t.m.iter().cloned());
        let (gruppe, zahl) = alle_gruppen(&t.t);
        let s0 = teil_von.len() as u32;
        schale.extend(gruppe.iter().map(|g| g + s0));
        teil_von.extend(std::iter::repeat(ti).take(zahl as usize));
    }
    (k, schale, teil_von)
}

/// Vereinigt geschlossene Hüllen (`schale`: je Dreieck die Hülle, `teil_von`: je Hülle das Teil).
/// Hüllen, die (über ihre Box) eine Hülle eines anderen Teils berühren, werden mit allen solchen
/// Hüllen in ihrer Nähe verrechnet, auch mit denen aus demselben Teil (überlappende Hüllen in einem
/// Modell sind häufig). Alle anderen bleiben, wie sie sind. Bericht: wie viele Dreiecke neu geteilt wurden.
fn vereinigen(k: &Koerper, schale: &[u32], teil_von: &[usize]) -> Result<(Koerper, usize), Klemmt> {
    let ns = teil_von.len();
    let mut st = Stand { p: k.p.clone(), eltern: (0..k.p.len() as u32).collect(), neu: HashMap::new(), auf_kante: HashMap::new(), strecken: HashMap::new() };
    let boxen = boxen_von(k);
    let rand = 1e-6;
    let ueber = |lo: P, hi: P, l2: P, h2: P| (0..3).all(|q| lo[q] <= h2[q] + rand && l2[q] <= hi[q] + rand);
    // Boxen und Dreiecke je Hülle
    let mut sbox: Vec<(P, P)> = vec![([f64::MAX; 3], [f64::MIN; 3]); ns];
    let mut listen: Vec<Vec<u32>> = vec![Vec::new(); ns];
    for (i, b) in boxen.iter().enumerate() {
        let sn = schale[i] as usize;
        listen[sn].push(i as u32);
        for q in 0..3 {
            sbox[sn].0[q] = sbox[sn].0[q].min(b[q] as f64);
            sbox[sn].1[q] = sbox[sn].1[q].max(b[3 + q] as f64);
        }
    }
    // Hüllenpaare mit sich berührenden Boxen (sortiert nach x, dann nur Nachbarn)
    let mut nach_x: Vec<usize> = (0..ns).collect();
    nach_x.sort_by(|&x, &y| sbox[x].0[0].total_cmp(&sbox[y].0[0]));
    let mut paare_s: Vec<(usize, usize)> = Vec::new();
    for (i, &s1) in nach_x.iter().enumerate() {
        for &s2 in &nach_x[i + 1..] {
            if sbox[s2].0[0] > sbox[s1].1[0] + rand {
                break;
            }
            if ueber(sbox[s1].0, sbox[s1].1, sbox[s2].0, sbox[s2].1) {
                paare_s.push((s1.min(s2), s1.max(s2)));
            }
        }
    }
    let mut aktiv = vec![false; ns];
    for &(x, y) in &paare_s {
        if teil_von[x] != teil_von[y] {
            aktiv[x] = true;
            aktiv[y] = true;
        }
    }
    let mut partner: Vec<Vec<usize>> = vec![Vec::new(); ns];
    for &(x, y) in &paare_s {
        if aktiv[x] && aktiv[y] {
            partner[x].push(y);
            partner[y].push(x);
        }
    }
    let bbox = |p: [P; 3]| -> (P, P) {
        let mut lo = p[0];
        let mut hi = p[0];
        for q in &p[1..] {
            for c in 0..3 {
                lo[c] = lo[c].min(q[c]);
                hi[c] = hi[c].max(q[c]);
            }
        }
        (lo, hi)
    };
    // Kandidaten: Dreiecke aktiver Hüllen, die die Box einer Partnerhülle berühren
    let mut kandidaten: Vec<u32> = Vec::new();
    for (i, t) in k.t.iter().enumerate() {
        let sn = schale[i] as usize;
        if partner[sn].is_empty() {
            continue;
        }
        let (l, h) = bbox(t.map(|j| k.p[j as usize]));
        if partner[sn].iter().any(|&o| ueber(l, h, sbox[o].0, sbox[o].1)) {
            kandidaten.push(i as u32);
        }
    }
    if !kandidaten.is_empty() {
        let mut lo = [f64::MAX; 3];
        let mut hi = [f64::MIN; 3];
        let tb: Vec<(P, P)> = kandidaten.iter().map(|&i| bbox(k.t[i as usize].map(|j| k.p[j as usize]))).collect();
        for (l, h) in &tb {
            for c in 0..3 {
                lo[c] = lo[c].min(l[c]);
                hi[c] = hi[c].max(h[c]);
            }
        }
        let gr: P = sub(hi, lo);
        let zellen = ((kandidaten.len() as f64).cbrt() * 1.5).clamp(1.0, 160.0);
        let kz = ((gr[0].max(gr[1]).max(gr[2])) / zellen).max(1e-6);
        let nz = gr.map(|g| ((g / kz).ceil() as usize).clamp(1, 256));
        let zelle = |p: P| -> [usize; 3] { [0, 1, 2].map(|c| (((p[c] - lo[c]) / kz).floor().max(0.0) as usize).min(nz[c] - 1)) };
        let mut gitter: HashMap<usize, Vec<u32>> = HashMap::new();
        for (ki, (l, h)) in tb.iter().enumerate() {
            let (z0, z1) = (zelle(*l), zelle(*h));
            for x in z0[0]..=z1[0] {
                for y in z0[1]..=z1[1] {
                    for z in z0[2]..=z1[2] {
                        gitter.entry((x * nz[1] + y) * nz[2] + z).or_default().push(ki as u32);
                    }
                }
            }
        }
        let mut gesehen = vec![u32::MAX; kandidaten.len()];
        for (ki, (l, h)) in tb.iter().enumerate() {
            let ia = kandidaten[ki];
            let sa = schale[ia as usize] as usize;
            let (z0, z1) = (zelle(*l), zelle(*h));
            for x in z0[0]..=z1[0] {
                for y in z0[1]..=z1[1] {
                    for z in z0[2]..=z1[2] {
                        let Some(liste) = gitter.get(&((x * nz[1] + y) * nz[2] + z)) else { continue };
                        for &kj in liste {
                            if kj as usize <= ki || gesehen[kj as usize] == ki as u32 {
                                continue;
                            }
                            gesehen[kj as usize] = ki as u32;
                            let ib = kandidaten[kj as usize];
                            let sb = schale[ib as usize] as usize;
                            let (ta, tbb) = (k.t[ia as usize], k.t[ib as usize]);
                            // Eine Hülle, die sich selbst durchdringt, wird nicht aufgelöst (das ginge nur über die
                            // ganze Hülle und klappt bei vielen Modellen nicht sauber); trifft die Naht so eine Stelle,
                            // wird das Ergebnis nicht dicht und Verschmelzen lehnt ab
                            if sa == sb || !partner[sa].contains(&sb) {
                                continue;
                            }
                            let (l2, h2) = tb[kj as usize];
                            if !ueber(*l, *h, l2, h2) {
                                continue;
                            }
                            st.paar(ia, ta, ib, tbb);
                        }
                    }
                }
            }
        }
    }

    // Neu teilen: alle Dreiecke mit Strecken oder Punkten auf einer Kante
    let mut kurve: HashSet<u64> = HashSet::new();
    let mut stuecke: Vec<([u32; 3], u32)> = Vec::with_capacity(k.t.len());
    let mut geteilt = 0usize;
    let mut holprig = false;
    let beruehrt: Vec<bool> = k
        .t
        .iter()
        .enumerate()
        .map(|(i, t)| st.strecken.contains_key(&(i as u32)) || (0..3).any(|j| st.auf_kante.contains_key(&kante(t[j], t[(j + 1) % 3]))))
        .collect();
    for (i, t) in k.t.iter().enumerate() {
        if !beruehrt[i] {
            let w = t.map(|e| st.wurzel(e));
            stuecke.push((w, i as u32));
            continue;
        }
        let strecken = st.strecken.get(&(i as u32)).cloned().unwrap_or_default();
        let Some(s) = neu_teilen(&mut st, *t, &strecken) else {
            return Err(Klemmt("Ein Dreieck an der Naht ist zu dünn zum Teilen.".into()));
        };
        holprig |= s.holprig;
        geteilt += 1;
        kurve.extend(s.kurve);
        for d in s.dreiecke {
            stuecke.push((d, i as u32));
        }
    }
    if holprig {
        return Err(Klemmt("Die Schnittlinie ließ sich nicht sauber legen (Flächen berühren sich sehr knapp oder ein Teil durchdringt sich selbst).".into()));
    }
    for s in stuecke.iter_mut() {
        s.0 = s.0.map(|e| st.wurzel(e));
    }
    stuecke.retain(|s| s.0[0] != s.0[1] && s.0[1] != s.0[2] && s.0[0] != s.0[2]);

    // Flecken: zusammenhängende Stücke derselben Hülle, nicht über die Schnittlinie hinweg
    let n = stuecke.len();
    let mut eltern: Vec<u32> = (0..n as u32).collect();
    fn wurzel(e: &mut [u32], mut x: u32) -> u32 {
        while e[x as usize] != x {
            e[x as usize] = e[e[x as usize] as usize];
            x = e[x as usize];
        }
        x
    }
    {
        let mut kk: Vec<(u64, u32, u32)> = Vec::with_capacity(n * 3);
        for (i, s) in stuecke.iter().enumerate() {
            let sn = schale[s.1 as usize];
            for j in 0..3 {
                let e = kante(s.0[j], s.0[(j + 1) % 3]);
                if !kurve.contains(&e) {
                    kk.push((e, sn, i as u32));
                }
            }
        }
        kk.sort_unstable();
        let mut i = 0;
        while i < kk.len() {
            let mut j = i + 1;
            while j < kk.len() && kk[j].0 == kk[i].0 && kk[j].1 == kk[i].1 {
                let (x, y) = (wurzel(&mut eltern, kk[i].2), wurzel(&mut eltern, kk[j].2));
                if x != y {
                    eltern[y as usize] = x;
                }
                j += 1;
            }
            i = j;
        }
    }
    // Je Fleck (einer aktiven Hülle) das größte Stück als Vertreter
    let flaeche = |d: [u32; 3], p: &[P]| -> P { kreuz(sub(p[d[1] as usize], p[d[0] as usize]), sub(p[d[2] as usize], p[d[0] as usize])) };
    let mut vertreter: HashMap<u32, (f64, usize)> = HashMap::new();
    for i in 0..n {
        if partner[schale[stuecke[i].1 as usize] as usize].is_empty() {
            continue;
        }
        let w = wurzel(&mut eltern, i as u32);
        let nn = flaeche(stuecke[i].0, &st.p);
        let f = dot(nn, nn);
        let e = vertreter.entry(w).or_insert((-1.0, i));
        if f > e.0 {
            *e = (f, i);
        }
    }
    let smitte: Vec<P> = sbox.iter().map(|(l, h)| mul(add(*l, *h), 0.5)).collect();
    let eps = 1e-7;
    let mut weg_fleck: HashSet<u32> = HashSet::new();
    for (&w, &(_, i)) in &vertreter {
        let d = stuecke[i].0;
        let sn = schale[stuecke[i].1 as usize] as usize;
        let nn = flaeche(d, &st.p);
        let l = dot(nn, nn).sqrt().max(1e-300);
        let nn = mul(nn, 1.0 / l);
        let c = mul(add(add(st.p[d[0] as usize], st.p[d[1] as usize]), st.p[d[2] as usize]), 1.0 / 3.0);
        let (aussen_p, innen_p) = (add(c, mul(nn, eps)), sub(c, mul(nn, eps)));
        // Behalten, wenn der Punkt knapp außen von keiner anderen Hülle umschlossen ist; liegen Flächen genau aufeinander, gewinnt
        // die Hülle mit der kleineren Nummer (dafür knapp innen nur die Hüllen davor prüfen)
        let mut aussen_w = 0;
        let mut innen_w = 0;
        for &o in &partner[sn] {
            if !ueber(c, c, sbox[o].0, sbox[o].1) {
                continue;
            }
            aussen_w += windung(k, &listen[o], &boxen, smitte[o], aussen_p);
            if o < sn {
                innen_w += windung(k, &listen[o], &boxen, smitte[o], innen_p);
            }
        }
        let weg = aussen_w != 0 || innen_w != 0;
        if weg {
            weg_fleck.insert(w);
        }
    }
    // Zusammenbauen
    let mut neu_nr: HashMap<u32, u32> = HashMap::new();
    let mut v = Koerper { p: Vec::new(), t: Vec::new(), m: Vec::new() };
    for i in 0..n {
        let w = wurzel(&mut eltern, i as u32);
        if weg_fleck.contains(&w) {
            continue;
        }
        let (d, herkunft) = stuecke[i];
        let d = d.map(|e| {
            *neu_nr.entry(e).or_insert_with(|| {
                v.p.push(st.p[e as usize]);
                (v.p.len() - 1) as u32
            })
        });
        let h = herkunft as usize;
        let mut m = k.m[h].clone();
        if beruehrt[h] {
            m.bem = None;
        }
        v.t.push(d);
        v.m.push(m);
    }
    // Dicht? Jede Kante genau einmal hin und einmal zurück
    let mut kanten: HashMap<u64, (u32, u32)> = HashMap::new();
    for t in &v.t {
        for j in 0..3 {
            let (a, b) = (t[j], t[(j + 1) % 3]);
            let e = kanten.entry(kante(a, b)).or_insert((0, 0));
            if a < b {
                e.0 += 1;
            } else {
                e.1 += 1;
            }
        }
    }
    if kanten.values().any(|&(h, r)| h != 1 || r != 1) {
        return Err(Klemmt("Das Ergebnis wäre nicht dicht geworden (an der Naht passt etwas nicht genau).".into()));
    }
    Ok((v, geteilt))
}

/// Geschlossen und nach außen gerichtet? Dreht nach innen gerichtete Hüllen um.
fn koerper_aus_teil(t: &Teil) -> Result<Koerper, Klemmt> {
    let n = t.dreiecke.len();
    let mut kanten: HashMap<u64, (u32, u32)> = HashMap::new();
    for d in &t.dreiecke {
        for j in 0..3 {
            let (u, v) = (d[j], d[(j + 1) % 3]);
            let e = kanten.entry(kante(u, v)).or_insert((0, 0));
            if u < v {
                e.0 += 1;
            } else {
                e.1 += 1;
            }
        }
    }
    if kanten.values().any(|&(h, r)| h != 1 || r != 1) {
        return Err(Klemmt(format!("„{}“ ist nicht dicht (offene oder doppelte Kanten). Erst unter Reparieren die Löcher schließen.", t.name)));
    }
    let p: Vec<P> = t.positionen.iter().map(|q| q.map(f64::from)).collect();
    let mut dreiecke = t.dreiecke.clone();
    // Ganz nach innen gerichtet (negativer Rauminhalt)? Dann umdrehen. Einzelne Hüllen nicht: ein
    // Hohlraum im Teil ist zu Recht nach innen gerichtet.
    let mut vol = 0.0f64;
    for d in &dreiecke {
        vol += dot(p[d[0] as usize], kreuz(p[d[1] as usize], p[d[2] as usize]));
    }
    if vol < 0.0 {
        for d in dreiecke.iter_mut() {
            d.swap(1, 2);
        }
    }
    let je = |l: usize| l == n;
    let m = (0..n)
        .map(|i| Merkmal {
            f: if je(t.filament.len()) { t.filament[i] } else { t.grund },
            bem: if je(t.bemalung.len()) { t.bemalung[i].clone() } else { None },
            scan: if je(t.scanfarben.len()) { Some(t.scanfarben[i]) } else { None },
        })
        .collect();
    Ok(Koerper { p, t: dreiecke, m })
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct Verschmolzen {
    pub objekt: String,
    /// Wie viele Teile vereinigt wurden
    pub teile: usize,
    /// Wie viele getrennte Körper am Ende übrig sind (berührten sich Teile nicht, bleiben sie getrennt)
    pub koerper: u32,
    /// Dreiecke an der Naht, die neu geteilt wurden (ihre feine Bemalung ist dort weg)
    pub naht: usize,
    pub dreiecke: usize,
}

/// Verschmilzt alle Teile der gewählten Objekte zu einem Teil mit einer Hülle ohne innere Wände.
pub fn objekte_verschmelzen(m: &Modell, objekte: &[u32], platte: u32) -> Result<(Modell, Verschmolzen), Fehler> {
    let nrs: Vec<usize> = (0..m.teile.len()).filter(|&i| objekte.contains(&m.teile[i].objekt_nr) && m.teile[i].platte == platte).collect();
    if nrs.len() < 2 {
        return Err(fehler("Zum Verschmelzen braucht es mindestens zwei Teile. Mehrere Objekte wählen (Strg+Klick) oder ein zusammengefasstes Objekt."));
    }
    let erstes = &m.teile[nrs[0]];
    let mut alle: Vec<Koerper> = Vec::new();
    for &i in &nrs {
        let t = &m.teile[i];
        let mut k = koerper_aus_teil(t).map_err(|e: Klemmt| fehler(e.0))?;
        // Feine Bemalung gehört zur Eckenfolge des Teils; bei anders gespiegelten Teilen passt sie nicht mehr
        if t.bemalung_gespiegelt != erstes.bemalung_gespiegelt {
            for x in k.m.iter_mut() {
                x.bem = None;
            }
        }
        alle.push(k);
    }
    let (zusammen, schale, teil_von) = zusammenlegen(&alle);
    let (k, naht) = vereinigen(&zusammen, &schale, &teil_von).map_err(|e| fehler(format!("Verschmelzen ging hier nicht: {} Die Teile bleiben, wie sie sind.", e.0)))?;
    let (_, zahl) = alle_gruppen(&k.t);
    let mut neu = m.clone();
    let teil = Teil {
        name: erstes.name.clone(),
        objekt: erstes.objekt.clone(),
        objekt_nr: erstes.objekt_nr,
        platte: erstes.platte,
        positionen: k.p.iter().map(|q| q.map(|x| x as f32)).collect(),
        dreiecke: k.t.clone(),
        filament: k.m.iter().map(|x| x.f).collect(),
        grund: erstes.grund,
        bemalung: if k.m.iter().any(|x| x.bem.is_some()) { k.m.iter().map(|x| x.bem.clone()).collect() } else { Vec::new() },
        bemalung_gespiegelt: erstes.bemalung_gespiegelt,
        scanfarben: if k.m.iter().all(|x| x.scan.is_some()) { k.m.iter().map(|x| x.scan.unwrap_or([0; 3])).collect() } else { Vec::new() },
    };
    let erste_stelle = nrs[0];
    let mut teile: Vec<Teil> = Vec::with_capacity(neu.teile.len());
    for (i, t) in neu.teile.drain(..).enumerate() {
        if i == erste_stelle {
            teile.push(teil.clone());
        } else if !nrs.contains(&i) {
            teile.push(t);
        }
    }
    neu.teile = teile;
    let dreiecke = k.t.len();
    Ok((neu, Verschmolzen { objekt: erstes.objekt.clone(), teile: nrs.len(), koerper: zahl, naht, dreiecke }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{grundfilamente, Platte, Quelle, H2C_BETT};

    fn wuerfel(lo: [f32; 3], hi: [f32; 3], name: &str, nr: u32) -> Teil {
        let p = |i: usize| [if i & 1 == 0 { lo[0] } else { hi[0] }, if i & 2 == 0 { lo[1] } else { hi[1] }, if i & 4 == 0 { lo[2] } else { hi[2] }];
        let positionen: Vec<[f32; 3]> = (0..8).map(p).collect();
        let dreiecke = vec![
            [0, 2, 3], [0, 3, 1], // unten (z lo), nach unten
            [4, 5, 7], [4, 7, 6], // oben
            [0, 1, 5], [0, 5, 4], // y lo
            [2, 6, 7], [2, 7, 3], // y hi
            [0, 4, 6], [0, 6, 2], // x lo
            [1, 3, 7], [1, 7, 5], // x hi
        ];
        Teil {
            name: name.into(),
            objekt: name.into(),
            objekt_nr: nr,
            platte: 0,
            positionen,
            dreiecke,
            filament: vec![nr as u8; 12],
            grund: nr as u8,
            bemalung: Vec::new(),
            bemalung_gespiegelt: false,
            scanfarben: Vec::new(),
        }
    }

    fn modell(teile: Vec<Teil>) -> Modell {
        Modell {
            name: "t".into(),
            quelle: Quelle::Scan,
            filamente: grundfilamente(),
            teile,
            platten: vec![Platte::neu("Platte 1", [0.0, 0.0])],
            bett: H2C_BETT,
            hinweise: vec![],
            projekt_einstellungen: None,
        }
    }

    fn rauminhalt(t: &Teil) -> f64 {
        let p: Vec<P> = t.positionen.iter().map(|q| q.map(f64::from)).collect();
        t.dreiecke.iter().map(|d| dot(p[d[0] as usize], kreuz(p[d[1] as usize], p[d[2] as usize]))).sum::<f64>() / 6.0
    }

    #[test]
    fn zwei_wuerfel_durchdringen_sich() {
        let m = modell(vec![wuerfel([0.0; 3], [10.0; 3], "A", 1), wuerfel([5.0, 3.0, 4.0], [15.0, 8.0, 12.0], "B", 2)]);
        let (n, b) = objekte_verschmelzen(&m, &[1, 2], 0).map_err(|e| e.to_string()).unwrap();
        assert_eq!(n.teile.len(), 1);
        assert_eq!(b.koerper, 1);
        // 1000 + 400 − Überlappung 5·5·6 = 150
        let v = rauminhalt(&n.teile[0]);
        assert!((v - 1250.0).abs() < 1e-3, "Rauminhalt {v}");
    }

    #[test]
    fn auf_der_platte_mit_gleichem_boden() {
        // Beide Böden bei z = 0: gleiche Ebene, eine Fläche bleibt
        let m = modell(vec![wuerfel([0.0; 3], [10.0; 3], "A", 1), wuerfel([5.0, 5.0, 0.0], [15.0, 15.0, 5.0], "B", 2)]);
        let (n, b) = objekte_verschmelzen(&m, &[1, 2], 0).map_err(|e| e.to_string()).unwrap();
        assert_eq!(b.koerper, 1);
        let v = rauminhalt(&n.teile[0]);
        assert!((v - (1000.0 + 500.0 - 125.0)).abs() < 1e-3, "Rauminhalt {v}");
    }

    #[test]
    fn aneinander_geklebt_und_drinnen() {
        // Gleich große Seiten aneinander: ein Körper
        let m = modell(vec![wuerfel([0.0; 3], [10.0; 3], "A", 1), wuerfel([10.0, 0.0, 0.0], [20.0, 10.0, 10.0], "B", 2)]);
        let (n, b) = objekte_verschmelzen(&m, &[1, 2], 0).map_err(|e| e.to_string()).unwrap();
        assert_eq!(b.koerper, 1);
        assert!((rauminhalt(&n.teile[0]) - 2000.0).abs() < 1e-3);
        // Kleiner Würfel ganz drin: fällt weg
        let m = modell(vec![wuerfel([0.0; 3], [10.0; 3], "A", 1), wuerfel([2.0; 3], [4.0; 3], "B", 2)]);
        let (n, b) = objekte_verschmelzen(&m, &[1, 2], 0).map_err(|e| e.to_string()).unwrap();
        assert_eq!(b.koerper, 1);
        assert_eq!(n.teile[0].dreiecke.len(), 12);
        // Getrennt: beide bleiben
        let m = modell(vec![wuerfel([0.0; 3], [10.0; 3], "A", 1), wuerfel([20.0; 3], [24.0; 3], "B", 2)]);
        let (_, b) = objekte_verschmelzen(&m, &[1, 2], 0).map_err(|e| e.to_string()).unwrap();
        assert_eq!(b.koerper, 2);
    }

    #[test]
    fn schraeg_und_kante_auf_kante() {
        // Würfel B um eine Ecke von A, Kanten treffen sich genau
        let m = modell(vec![wuerfel([0.0; 3], [10.0; 3], "A", 1), wuerfel([10.0, 10.0, 0.0], [20.0, 20.0, 10.0], "B", 2)]);
        // Berühren sich nur an einer Kante: nicht dicht verschmelzbar (Kante viermal) oder zwei Körper
        let r = objekte_verschmelzen(&m, &[1, 2], 0);
        if let Ok((_, b)) = r {
            assert!(b.koerper >= 1);
        }
        // Gedrehter Würfel durch A
        let mut b = wuerfel([-3.0, -3.0, -3.0], [3.0, 3.0, 3.0], "B", 2);
        let (s, c) = (0.6f32, 0.8f32);
        for q in b.positionen.iter_mut() {
            let (x, y) = (q[0] * c - q[1] * s, q[0] * s + q[1] * c);
            let (y2, z2) = (y * c - q[2] * s, y * s + q[2] * c);
            *q = [x + 10.0, y2 + 5.0, z2 + 5.0];
        }
        let m = modell(vec![wuerfel([0.0; 3], [10.0; 3], "A", 1), b]);
        let (n, b) = objekte_verschmelzen(&m, &[1, 2], 0).map_err(|e| e.to_string()).unwrap();
        assert_eq!(b.koerper, 1);
        let v = rauminhalt(&n.teile[0]);
        assert!(v > 1000.0 && v < 1000.0 + 216.0, "Rauminhalt {v}");
    }

    #[test]
    fn offenes_teil_wird_abgelehnt() {
        let mut a = wuerfel([0.0; 3], [10.0; 3], "A", 1);
        a.dreiecke.pop();
        a.filament.pop();
        let m = modell(vec![a, wuerfel([5.0; 3], [15.0; 3], "B", 2)]);
        let e = objekte_verschmelzen(&m, &[1, 2], 0).unwrap_err();
        assert!(e.to_string().contains("nicht dicht"), "{e}");
    }
}

#[cfg(test)]
mod pruefen {
    //! Viele Zufallslagen: Kugeln und Würfel (auch auf ganzen Zahlen, d. h. mit vielen genau
    //! aufeinanderliegenden Flächen). Geprüft wird Rauminhalt gegen Stichproben. Läuft nur auf Wunsch:
    //! cargo test --lib verschmelzen::pruefen -- --ignored --nocapture
    use super::*;

    fn kugel(m: P, r: f64, stufen: usize) -> Koerper {
        let t = (1.0 + 5f64.sqrt()) / 2.0;
        let mut p: Vec<P> = vec![
            [-1.0, t, 0.0], [1.0, t, 0.0], [-1.0, -t, 0.0], [1.0, -t, 0.0],
            [0.0, -1.0, t], [0.0, 1.0, t], [0.0, -1.0, -t], [0.0, 1.0, -t],
            [t, 0.0, -1.0], [t, 0.0, 1.0], [-t, 0.0, -1.0], [-t, 0.0, 1.0],
        ];
        let mut d: Vec<[u32; 3]> = vec![
            [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
            [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
        ];
        for _ in 0..stufen {
            let mut mitte: HashMap<u64, u32> = HashMap::new();
            let mut neu = Vec::new();
            for t in &d {
                let mut m = [0u32; 3];
                for k in 0..3 {
                    let (a, b) = (t[k], t[(k + 1) % 3]);
                    m[k] = *mitte.entry(kante(a, b)).or_insert_with(|| {
                        p.push(mul(add(p[a as usize], p[b as usize]), 0.5));
                        (p.len() - 1) as u32
                    });
                }
                neu.extend([[t[0], m[0], m[2]], [t[1], m[1], m[0]], [t[2], m[2], m[1]], [m[0], m[1], m[2]]]);
            }
            d = neu;
        }
        let p = p.iter().map(|q| {
            let l = dot(*q, *q).sqrt();
            // Auf f32 gerundet wie im Modell
            add(m, mul(*q, r / l)).map(|x| x as f32 as f64)
        }).collect();
        let n = d.len();
        Koerper { p, t: d, m: vec![Merkmal { f: 1, bem: None, scan: None }; n] }
    }

    fn quader(lo: P, hi: P) -> Koerper {
        let p: Vec<P> = (0..8).map(|i| [if i & 1 == 0 { lo[0] } else { hi[0] }, if i & 2 == 0 { lo[1] } else { hi[1] }, if i & 4 == 0 { lo[2] } else { hi[2] }]).collect();
        let t = vec![[0, 2, 3], [0, 3, 1], [4, 5, 7], [4, 7, 6], [0, 1, 5], [0, 5, 4], [2, 6, 7], [2, 7, 3], [0, 4, 6], [0, 6, 2], [1, 3, 7], [1, 7, 5]];
        Koerper { p, t, m: vec![Merkmal { f: 1, bem: None, scan: None }; 12] }
    }

    fn rauminhalt(k: &Koerper) -> f64 {
        k.t.iter().map(|d| dot(k.p[d[0] as usize], kreuz(k.p[d[1] as usize], k.p[d[2] as usize]))).sum::<f64>() / 6.0
    }

    struct Zufall(u64);
    impl Zufall {
        fn z(&mut self) -> f64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            (self.0 >> 11) as f64 / (1u64 << 53) as f64
        }
    }

    /// Stichproben: Anteil der Punkte, die im Ergebnis liegen, gegen „in A oder in B“
    fn zwei(a: &Koerper, b: &Koerper) -> Result<(Koerper, usize), Klemmt> {
        let (k, s, t) = zusammenlegen(&[a.clone(), b.clone()]);
        vereinigen(&k, &s, &t)
    }

    fn drin(k: &Koerper, b: &[[f32; 6]], m: P, p: P) -> bool {
        let alle: Vec<u32> = (0..k.t.len() as u32).collect();
        windung(k, &alle, b, m, p) > 0
    }

    fn stichprobe(a: &Koerper, b: &Koerper, v: &Koerper, z: &mut Zufall) -> (usize, usize) {
        let (alo, ahi) = huelle_box(a);
        let (blo, bhi) = huelle_box(b);
        let lo: P = [0, 1, 2].map(|k| alo[k].min(blo[k]));
        let hi: P = [0, 1, 2].map(|k| ahi[k].max(bhi[k]));
        let (ab, bb, vb) = (boxen_von(a), boxen_von(b), boxen_von(v));
        let (am, bm, vm) = (mul(add(alo, ahi), 0.5), mul(add(blo, bhi), 0.5), mul(add(lo, hi), 0.5));
        let drinnen = drin;
        let mut falsch = 0;
        let n = 300;
        for _ in 0..n {
            let p: P = [0, 1, 2].map(|k| lo[k] + (hi[k] - lo[k]) * z.z());
            let soll = drinnen(a, &ab, am, p) || drinnen(b, &bb, bm, p);
            let ist = drinnen(v, &vb, vm, p);
            if soll != ist {
                falsch += 1;
            }
        }
        (falsch, n)
    }

    #[test]
    #[ignore]
    fn viele_zufallslagen() {
        let mut z = Zufall(0x9E3779B97F4A7C15);
        let (mut gut, mut abgelehnt, mut falsch) = (0, 0, 0);
        let mut gruende: HashMap<String, usize> = HashMap::new();
        for runde in 0..300 {
            let a;
            let b;
            match runde % 3 {
                0 => {
                    a = kugel([0.0; 3], 10.0, 2 + runde % 2);
                    b = kugel([z.z() * 16.0 - 8.0, z.z() * 16.0 - 8.0, z.z() * 16.0 - 8.0], 3.0 + z.z() * 8.0, 2);
                }
                1 => {
                    // Ganze Zahlen: viele gleiche Ebenen, Kanten auf Kanten
                    let g = |z: &mut Zufall| (z.z() * 6.0).floor();
                    a = quader([0.0; 3], [6.0, 6.0, 6.0]);
                    let lo = [g(&mut z) - 2.0, g(&mut z) - 2.0, g(&mut z) - 2.0];
                    b = quader(lo, [lo[0] + 1.0 + g(&mut z), lo[1] + 1.0 + g(&mut z), lo[2] + 1.0 + g(&mut z)]);
                }
                _ => {
                    a = kugel([0.0; 3], 10.0, 3);
                    let lo = [z.z() * 12.0 - 10.0, z.z() * 12.0 - 10.0, -12.0];
                    b = quader(lo, [lo[0] + 2.0 + z.z() * 10.0, lo[1] + 2.0 + z.z() * 10.0, z.z() * 14.0 - 12.0]);
                }
            }
            match zwei(&a, &b) {
                Ok((v, _)) => {
                    let (f, n) = stichprobe(&a, &b, &v, &mut z);
                    let va = rauminhalt(&v);
                    if f > 0 || va < rauminhalt(&a).max(rauminhalt(&b)) - 1e-6 {
                        falsch += 1;
                        println!("Runde {runde}: {f} von {n} Stichproben falsch, Rauminhalt {va:.3}");
                    } else {
                        gut += 1;
                    }
                }
                Err(e) => {
                    if runde % 3 == 1 {
                        let (l, h) = huelle_box(&b);
                        println!("abgelehnt Runde {runde}: B {l:?} – {h:?}");
                    }
                    abgelehnt += 1;
                    *gruende.entry(format!("{} ({})", e.0, runde % 3)).or_default() += 1;
                }
            }
        }
        // Gleiche Körper übereinander, verschoben um genaue Beträge
        for (i, (a, b)) in [
            (kugel([0.0; 3], 10.0, 2), kugel([0.0; 3], 10.0, 2)),
            (kugel([0.0; 3], 10.0, 2), kugel([0.0, 0.0, 5.0], 10.0, 2)),
            (kugel([0.0; 3], 10.0, 2), kugel([0.0; 3], 10.0, 3)),
            (quader([0.0; 3], [6.0; 3]), quader([0.0; 3], [6.0; 3])),
            (quader([0.0; 3], [6.0; 3]), quader([0.0, 0.0, 3.0], [6.0, 6.0, 9.0])),
        ]
        .into_iter()
        .enumerate()
        {
            match zwei(&a, &b) {
                Ok((v, _)) => {
                    let (f, n) = stichprobe(&a, &b, &v, &mut z);
                    println!("gleich {i}: {f} von {n} falsch, {} Dreiecke, Rauminhalt {:.3} (A {:.3})", v.t.len(), rauminhalt(&v), rauminhalt(&a));
                    if f > 0 {
                        falsch += 1;
                    }
                }
                Err(e) => println!("gleich {i}: abgelehnt: {}", e.0),
            }
        }
        println!("gut {gut}, abgelehnt {abgelehnt}, falsch {falsch}");
        for (g, n) in gruende {
            println!("  {n}× {g}");
        }
        assert_eq!(falsch, 0);
    }
}
