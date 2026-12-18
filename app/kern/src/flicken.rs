//! Flicken für ein Loch in einer runden Fläche: so fein wie die Dreiecke ringsum und so gewölbt,
//! dass die Krümmung von außen weiterläuft. Ein einfacher Deckel (Seifenhaut) schließt das Loch
//! auch, am Rand knickt die Fläche dann aber ab, und das sieht man als Schattenfleck.
//!
//! Gerechnet wird wie eine dünne, gebogene Platte: Die Krümmung (Laplace mit Kotangens-Gewichten)
//! soll an den neuen Punkten und am Lochrand möglichst klein und gleichmäßig sein. Die Dreiecke
//! außen am Rand zählen mit, daher kennt der Flicken die Richtung der Fläche.

use std::collections::{HashMap, HashSet};

use crate::teilen::{self, dot, einheit, flaeche, kreuz, laenge, sub, V};

/// Ein Flicken wölbt sich höchstens um diesen Anteil vom Radius des Lochs aus dem Deckel heraus
const WOELBUNG_MAX: f64 = 0.5;
/// Liegt ringsum alles so nah (Anteil am Radius) in der Ebene des Lochs, reicht der ebene Deckel
const EBEN: f64 = 1e-3;
/// So viele Durchgänge: die Gewichte hängen von der Form ab, die sich dabei noch ändert
const DURCHGAENGE: usize = 4;

/// Normale mit Länge 1
fn normale(p: &[V], t: [u32; 3]) -> V {
    einheit(teilen::normale(p, t))
}

/// Flicken für den Lochrand `rand` (Punkte in der Reihenfolge der Dreiecke daneben). Hängt neue Punkte
/// an `punkte` an und gibt die Dreiecke zurück. `None` (und `punkte` unverändert), wenn ein einfacher
/// Deckel besser passt: ebene Umgebung, verwinkelter Rand, offener Boden.
pub(crate) fn flicken(punkte: &mut Vec<V>, dreiecke: &[[u32; 3]], rand: &[u32]) -> Option<Vec<[u32; 3]>> {
    let m = rand.len();
    let am_rand: HashSet<u32> = rand.iter().copied().collect();
    if am_rand.len() != m {
        return None;
    }
    // Dreiecke ringsum und ihre Kantenlänge
    let umgebung: Vec<[u32; 3]> = dreiecke.iter().copied().filter(|t| t.iter().any(|i| am_rand.contains(i))).collect();
    let mut kanten: Vec<f64> = umgebung.iter().flat_map(|t| (0..3).map(|k| laenge(sub(punkte[t[k] as usize], punkte[t[(k + 1) % 3] as usize])))).collect();
    if kanten.is_empty() {
        return None;
    }
    kanten.sort_by(f64::total_cmp);
    let umfang: f64 = (0..m).map(|i| laenge(sub(punkte[rand[(i + 1) % m] as usize], punkte[rand[i] as usize]))).sum();
    let radius = umfang / std::f64::consts::TAU;
    let weite = kanten[kanten.len() / 2].clamp(umfang / 120.0, umfang / 8.0);

    // Ist ringsum alles eben, ist der ebene Deckel schon genau richtig
    let mitte = teilen::mul(rand.iter().fold([0.0; 3], |s, &i| teilen::add(s, punkte[i as usize])), 1.0 / m as f64);
    let mut n = [0.0; 3];
    for t in &umgebung {
        n = teilen::add(n, teilen::mul(normale(punkte, *t), flaeche(punkte, *t)));
    }
    let n = einheit(n);
    if umgebung.iter().flatten().all(|&i| dot(sub(punkte[i as usize], mitte), n).abs() < EBEN * radius) {
        return None;
    }
    // Steht die Fläche am Rand steil (Röhre, offener Boden eines Bechers), lässt sich nichts weiterführen
    if umgebung.iter().any(|t| flaeche(punkte, *t) > 1e-9 && dot(normale(punkte, *t), n) < 0.5) {
        return None;
    }

    let alt = punkte.len();
    let deckel = teilen::flickennetz(punkte, rand, weite)?;
    if punkte.len() > alt && woelben(punkte, alt, &deckel, &umgebung, rand) && brauchbar(punkte, alt, &deckel, rand, n, radius) {
        return Some(deckel);
    }
    punkte.truncate(alt);
    None
}

/// Liegt der Flicken ohne Falten und nicht tiefer als der Rand, wenn der schon ganz unten ist?
fn brauchbar(punkte: &[V], alt: usize, deckel: &[[u32; 3]], rand: &[u32], n: V, radius: f64) -> bool {
    if deckel.iter().any(|t| dot(normale(punkte, *t), n) < 0.3) {
        return false;
    }
    let hoehe = |p: V| dot(p, n);
    let (lo, hi) = rand.iter().map(|&i| hoehe(punkte[i as usize])).fold((f64::MAX, f64::MIN), |x, h| (x.0.min(h), x.1.max(h)));
    if punkte[alt..].iter().any(|&p| !hoehe(p).is_finite() || hoehe(p) < lo - WOELBUNG_MAX * radius || hoehe(p) > hi + WOELBUNG_MAX * radius) {
        return false;
    }
    let tief = punkte[..alt].iter().map(|p| p[2]).fold(f64::MAX, f64::min);
    punkte[alt..].iter().all(|p| p[2] >= tief - 1e-6)
}

/// Neue Punkte (ab `alt`) so legen, dass die Krümmung ringsum weiterläuft
fn woelben(punkte: &mut [V], alt: usize, deckel: &[[u32; 3]], umgebung: &[[u32; 3]], rand: &[u32]) -> bool {
    let frei = punkte.len() - alt;
    // Gleichungen: Krümmung an jedem neuen Punkt und an jedem Randpunkt
    let zeilen: Vec<u32> = rand.iter().copied().chain(alt as u32..punkte.len() as u32).collect();
    let zeile: HashMap<u32, usize> = zeilen.iter().enumerate().map(|(r, &v)| (v, r)).collect();
    for _ in 0..DURCHGAENGE {
        let mut w: Vec<HashMap<u32, f64>> = vec![HashMap::new(); zeilen.len()];
        let mut feld = vec![0.0f64; zeilen.len()];
        for t in deckel.iter().chain(umgebung) {
            let p = t.map(|i| punkte[i as usize]);
            let f = flaeche(punkte, *t);
            for k in 0..3 {
                let (i, j, o) = (t[k], t[(k + 1) % 3], p[(k + 2) % 3]);
                let (a, b) = (sub(p[k], o), sub(p[(k + 1) % 3], o));
                // Kotangens des Winkels gegenüber der Kante; sehr spitze Dreiecke nicht überhandnehmen lassen
                let c = (0.5 * dot(a, b) / laenge(kreuz(a, b)).max(1e-12)).clamp(-5.0, 20.0);
                for (x, y) in [(i, j), (j, i)] {
                    if let Some(&r) = zeile.get(&x) {
                        *w[r].entry(y).or_insert(0.0) += c;
                    }
                }
                if let Some(&r) = zeile.get(&i) {
                    feld[r] += f / 3.0;
                }
            }
        }
        // Zeile r: Σ w (x_j − x_i) / √Fläche, getrennt in freie Punkte und feste
        let mut matrix: Vec<Vec<(usize, f64)>> = Vec::with_capacity(zeilen.len());
        let mut fest: Vec<V> = Vec::with_capacity(zeilen.len());
        for (r, &v) in zeilen.iter().enumerate() {
            let s = 1.0 / feld[r].max(1e-12).sqrt();
            let mut a: Vec<(usize, f64)> = Vec::new();
            let mut b = [0.0; 3];
            let mut mein = 0.0;
            // feste Reihenfolge, damit immer dasselbe herauskommt
            let mut nachbarn: Vec<(u32, f64)> = w[r].iter().map(|(&j, &c)| (j, c)).collect();
            nachbarn.sort_unstable_by_key(|x| x.0);
            for (j, c) in nachbarn {
                mein -= c;
                if j as usize >= alt {
                    a.push((j as usize - alt, c * s));
                } else {
                    b = teilen::add(b, teilen::mul(punkte[j as usize], c * s));
                }
            }
            if v as usize >= alt {
                a.push((v as usize - alt, mein * s));
            } else {
                b = teilen::add(b, teilen::mul(punkte[v as usize], mein * s));
            }
            matrix.push(a);
            fest.push(b);
        }
        for k in 0..3 {
            let mut x: Vec<f64> = punkte[alt..].iter().map(|p| p[k]).collect();
            let b: Vec<f64> = fest.iter().map(|f| -f[k]).collect();
            kleinste_quadrate(&matrix, &b, &mut x);
            if x.iter().any(|v| !v.is_finite()) {
                return false;
            }
            for i in 0..frei {
                punkte[alt + i][k] = x[i];
            }
        }
    }
    true
}

/// |A x − b|² so klein wie möglich (konjugierte Gradienten, Spalten gleich gewichtet)
fn kleinste_quadrate(a: &[Vec<(usize, f64)>], b: &[f64], x: &mut [f64]) {
    let n = x.len();
    let mut d = vec![0.0f64; n];
    for z in a {
        for &(j, c) in z {
            d[j] += c * c;
        }
    }
    let d: Vec<f64> = d.iter().map(|v| if *v > 0.0 { 1.0 / v.sqrt() } else { 1.0 }).collect();
    let mal = |v: &[f64]| -> Vec<f64> { a.iter().map(|z| z.iter().map(|&(j, c)| c * d[j] * v[j]).sum()).collect() };
    let zurueck = |r: &[f64]| -> Vec<f64> {
        let mut s = vec![0.0; n];
        for (z, y) in a.iter().zip(r) {
            for &(j, c) in z {
                s[j] += c * d[j] * y;
            }
        }
        s
    };
    let mut y: Vec<f64> = x.iter().zip(&d).map(|(v, d)| v / d).collect();
    let mut r: Vec<f64> = mal(&y).iter().zip(b).map(|(m, b)| b - m).collect();
    let mut s = zurueck(&r);
    let mut p = s.clone();
    let mut gamma: f64 = s.iter().map(|v| v * v).sum();
    let ziel = gamma * 1e-20;
    for _ in 0..(20 * n).clamp(200, 20_000) {
        if gamma <= ziel || gamma < 1e-300 {
            break;
        }
        let q = mal(&p);
        let qq: f64 = q.iter().map(|v| v * v).sum();
        if qq <= 0.0 {
            break;
        }
        let al = gamma / qq;
        for i in 0..n {
            y[i] += al * p[i];
        }
        for (r, q) in r.iter_mut().zip(&q) {
            *r -= al * q;
        }
        s = zurueck(&r);
        let neu: f64 = s.iter().map(|v| v * v).sum();
        let be = neu / gamma;
        gamma = neu;
        for i in 0..n {
            p[i] = s[i] + be * p[i];
        }
    }
    for i in 0..n {
        x[i] = y[i] * d[i];
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::teilen::{add, mul};

    /// Rundkörper aus Ringen (Radius je Höhe), wie der Stiel vom Pilz; `loch` lässt Dreiecke weg
    fn stiel(r: impl Fn(f64) -> f64, loch: V, weit: f64) -> (Vec<V>, Vec<[u32; 3]>) {
        let (n, hoehen) = (96u32, 24u32);
        let mut p = Vec::new();
        for j in 0..=hoehen {
            let z = j as f64 * 0.9;
            for i in 0..n {
                let w = std::f64::consts::TAU * i as f64 / n as f64;
                p.push([r(z) * w.cos(), r(z) * w.sin(), z]);
            }
        }
        let mut d = Vec::new();
        for j in 0..hoehen {
            for i in 0..n {
                let (a, b) = (j * n + i, j * n + (i + 1) % n);
                d.push([a, b, b + n]);
                d.push([a, b + n, a + n]);
            }
        }
        d.retain(|t| laenge(sub(mul(t.iter().fold([0.0; 3], |s, &i| add(s, p[i as usize])), 1.0 / 3.0), loch)) > weit);
        (p, d)
    }

    /// Lochrand in der Reihenfolge der Dreiecke daneben
    fn lochrand(p: &[V], d: &[[u32; 3]], loch: V) -> Vec<u32> {
        let alle: HashSet<(u32, u32)> = d.iter().flat_map(|t| (0..3).map(|k| (t[k], t[(k + 1) % 3]))).collect();
        let weiter: HashMap<u32, u32> = alle.iter().copied().filter(|&(a, b)| !alle.contains(&(b, a)) && laenge(sub(p[a as usize], loch)) < 8.0).collect();
        let start = *weiter.keys().min().unwrap();
        let mut aus = vec![start];
        while weiter[aus.last().unwrap()] != start {
            aus.push(weiter[aus.last().unwrap()]);
        }
        aus
    }

    /// Größter Winkel (Grad) zwischen der angezeigten Normale (Mittel über alle Dreiecke am Punkt, nach
    /// ihrem Winkel dort, wie in der Anzeige) und der echten, an den Punkten des Flickens samt Naht, und größter Abstand
    fn fehler(p: &[V], d: &[[u32; 3]], flicken: &[[u32; 3]], echt: impl Fn(V) -> (f64, V)) -> (f64, f64) {
        let mut n: HashMap<u32, V> = flicken.iter().flatten().map(|&i| (i, [0.0; 3])).collect();
        for t in d.iter().chain(flicken) {
            for k in 0..3 {
                if let Some(s) = n.get_mut(&t[k]) {
                    let o = p[t[k] as usize];
                    let (a, b) = (einheit(sub(p[t[(k + 1) % 3] as usize], o)), einheit(sub(p[t[(k + 2) % 3] as usize], o)));
                    *s = add(*s, mul(normale(p, *t), dot(a, b).clamp(-1.0, 1.0).acos()));
                }
            }
        }
        n.iter().fold((0.0, 0.0), |(w, a), (&i, &s)| {
            let (ab, m) = echt(p[i as usize]);
            (f64::max(w, dot(einheit(s), m).clamp(-1.0, 1.0).acos().to_degrees()), f64::max(a, ab.abs()))
        })
    }

    fn radial(p: V, r: f64, steigung: f64) -> (f64, V) {
        let l = p[0].hypot(p[1]);
        (l - r, einheit([p[0] / l, p[1] / l, -steigung]))
    }

    #[test]
    fn loch_im_stiel_schliesst_ohne_schattenfleck() {
        for weit in [1.1, 2.5, 4.0] {
            let r = |z: f64| 7.2 + 0.01 * (z - 11.0).powi(2);
            let w = (-125.0f64).to_radians();
            let loch = [7.2 * w.cos(), 7.2 * w.sin(), 11.0];
            let (mut p, d) = stiel(r, loch, weit);
            let rand = lochrand(&p, &d, loch);
            let echt = |q: V| radial(q, r(q[2]), 0.02 * (q[2] - 11.0));
            let mut q = p.clone();
            let (alt, _, _) = teilen::deckel(&mut q, &rand, None);
            let (w0, a0) = fehler(&q, &d, &alt, echt);
            let neu = flicken(&mut p, &d, &rand).expect("Flicken");
            let (w1, a1) = fehler(&p, &d, &neu, echt);
            println!("Loch {weit} mm: {} → {} Dreiecke, Normale {w0:.2}° → {w1:.2}°, Abstand {a0:.3} → {a1:.3} mm", alt.len(), neu.len());
            assert!(w1 < 1.5, "Normale {w1}°");
            assert!(a1 < 0.02 * weit, "Abstand {a1} mm");
        }
    }
}
