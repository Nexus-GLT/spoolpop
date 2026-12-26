//! Härtetest für den Rechenkern: erzeugt schwierige und kaputte Modelle und jagt sie durch alle
//! Befehle, die auch die Oberfläche benutzt. Nur zum Prüfen, kommt nicht ins Programm.
//!
//!     cargo run --release --example haertetest -- <von> <bis> [ordner]
//!
//! Jede Nummer ist ein Modell (immer dasselbe). Je Schritt eine Zeile:
//!     ANFANG nr schritt        … damit man bei einem Abbruch von außen sieht, wo es hing
//!     nr <TAB> form <TAB> fehler <TAB> schritt <TAB> ergebnis <TAB> ms <TAB> text
//! ergebnis: ok, nein (verständliche Absage), FALSCH (Ergebnis kaputt), ABSTURZ.
//! Mit `ordner` werden die Modelle nur dort abgelegt (STL und Daten für die Oberfläche), nicht geprüft.
//! `werkzeuge/haertetest/kern.sh` startet mehrere davon nebeneinander und zählt aus.

use std::collections::HashMap;
use std::io::Write;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::time::Instant;

use farb_kern::*;

type P = [f64; 3];
type Netz = (Vec<P>, Vec<[u32; 3]>);

/// Kleiner Zufallsgenerator (xorshift), damit jede Nummer immer dasselbe Modell gibt
struct Zufall(u64);
impl Zufall {
    fn neu(n: u64) -> Self {
        let mut z = Zufall(n.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0xD1B5_4A32_D192_ED03);
        for _ in 0..8 {
            z.zahl();
        }
        z
    }
    fn zahl(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn bis(&mut self, n: usize) -> usize {
        (self.zahl() % n.max(1) as u64) as usize
    }
    /// gleichverteilt in a..b
    fn von(&mut self, a: f64, b: f64) -> f64 {
        a + (b - a) * ((self.zahl() >> 11) as f64 / (1u64 << 53) as f64)
    }
    fn richtung(&mut self) -> P {
        loop {
            let v = [self.von(-1., 1.), self.von(-1., 1.), self.von(-1., 1.)];
            let l = laenge(v);
            if l > 0.1 && l < 1.0 {
                return v.map(|x| x / l);
            }
        }
    }
}

fn sub(a: P, b: P) -> P {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: P, b: P) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn kreuz(a: P, b: P) -> P {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn laenge(a: P) -> f64 {
    dot(a, a).sqrt()
}

// ------------------------------------------------------------------ Formen

/// Dichtes Netz aus einem Feld (negativ = innen), je Würfel sechs Tetraeder
fn aus_feld(f: impl Fn(P) -> f64, lo: P, hi: P, h: f64) -> Netz {
    let n = [0, 1, 2].map(|k| ((hi[k] - lo[k]) / h).ceil() as usize + 1);
    let nr = |i: [usize; 3]| i[0] + n[0] * (i[1] + n[1] * i[2]);
    let ort = |i: usize| [i % n[0], i / n[0] % n[1], i / n[0] / n[1]];
    let p = |i: usize| {
        let o = ort(i);
        [0, 1, 2].map(|k| lo[k] + o[k] as f64 * h)
    };
    let werte: Vec<f64> = (0..n[0] * n[1] * n[2])
        .map(|i| {
            let o = ort(i);
            let rand = (0..3).any(|k| o[k] == 0 || o[k] + 1 == n[k]);
            let w = f(p(i));
            let w = if rand { w.max(h * 0.5) } else { w };
            if w.abs() < h * 0.02 { h * 0.02 } else { w }
        })
        .collect();
    let mut punkte = Vec::new();
    let mut index: HashMap<(usize, usize), u32> = HashMap::new();
    let mut dreiecke = Vec::new();
    let mut punkt = |a: usize, b: usize, punkte: &mut Vec<P>| {
        let k = (a.min(b), a.max(b));
        *index.entry(k).or_insert_with(|| {
            let t = werte[k.0] / (werte[k.0] - werte[k.1]);
            let (x, y) = (p(k.0), p(k.1));
            punkte.push([0, 1, 2].map(|j| x[j] + (y[j] - x[j]) * t));
            punkte.len() as u32 - 1
        })
    };
    const TET: [[usize; 4]; 6] = [[0, 1, 3, 7], [0, 3, 2, 7], [0, 2, 6, 7], [0, 6, 4, 7], [0, 4, 5, 7], [0, 5, 1, 7]];
    for z in 0..n[2] - 1 {
        for y in 0..n[1] - 1 {
            for x in 0..n[0] - 1 {
                let e: [usize; 8] = std::array::from_fn(|k| nr([x + (k & 1), y + (k >> 1 & 1), z + (k >> 2)]));
                for t in TET {
                    let v = t.map(|k| e[k]);
                    let innen: Vec<usize> = v.iter().copied().filter(|&i| werte[i] < 0.0).collect();
                    let aussen: Vec<usize> = v.iter().copied().filter(|&i| werte[i] >= 0.0).collect();
                    let mut flaeche = |ecken: Vec<u32>, punkte: &Vec<P>| {
                        let q = [0, 1, 2].map(|k| punkte[ecken[k] as usize]);
                        let r = kreuz(sub(q[1], q[0]), sub(q[2], q[0]));
                        let (a, b) = (p(innen[0]), p(aussen[0]));
                        let ecken: Vec<u32> = if dot(r, sub(b, a)) < 0.0 { ecken.into_iter().rev().collect() } else { ecken };
                        for k in 1..ecken.len() - 1 {
                            dreiecke.push([ecken[0], ecken[k], ecken[k + 1]]);
                        }
                    };
                    match innen.len() {
                        1 => {
                            let q = aussen.iter().map(|&b| punkt(innen[0], b, &mut punkte)).collect();
                            flaeche(q, &punkte);
                        }
                        3 => {
                            let q = innen.iter().map(|&b| punkt(aussen[0], b, &mut punkte)).collect();
                            flaeche(q, &punkte);
                        }
                        2 => {
                            let q = [(0, 0), (0, 1), (1, 1), (1, 0)].map(|(i, a)| punkt(innen[i], aussen[a], &mut punkte)).to_vec();
                            flaeche(q, &punkte);
                        }
                        _ => {}
                    }
                }
            }
        }
    }
    (punkte, dreiecke)
}

/// Säule über einem Vieleck (gegen den Uhrzeigersinn, sternförmig um die Mitte), `lagen` hoch unterteilt
fn saeule(rand: &[[f64; 2]], h: f64, lagen: usize) -> Netz {
    let n = rand.len();
    let mut p: Vec<P> = Vec::new();
    for l in 0..=lagen {
        p.extend(rand.iter().map(|r| [r[0], r[1], h * l as f64 / lagen as f64]));
    }
    let (u, o) = (p.len() as u32, p.len() as u32 + 1);
    p.push([0., 0., 0.]);
    p.push([0., 0., h]);
    let mut d = Vec::new();
    for i in 0..n {
        let j = (i + 1) % n;
        for l in 0..lagen {
            let (a, b) = ((l * n + i) as u32, (l * n + j) as u32);
            let (c, e) = (a + n as u32, b + n as u32);
            d.push([a, b, e]);
            d.push([a, e, c]);
        }
        d.push([u, j as u32, i as u32]);
        d.push([o, (lagen * n + i) as u32, (lagen * n + j) as u32]);
    }
    (p, d)
}

fn kasten(g: P, n: usize) -> Netz {
    // Raster je Seite, gemeinsame Punkte
    let mut index: HashMap<[usize; 3], u32> = HashMap::new();
    let mut p = Vec::new();
    let mut d = Vec::new();
    for achse in 0..3 {
        let (u, v) = ((achse + 1) % 3, (achse + 2) % 3);
        for seite in [0, n] {
            for a in 0..n {
                for b in 0..n {
                    let e = [(a, b), (a + 1, b), (a + 1, b + 1), (a, b + 1)].map(|(a, b)| {
                        let mut k = [0; 3];
                        k[achse] = seite;
                        k[u] = a;
                        k[v] = b;
                        *index.entry(k).or_insert_with(|| {
                            p.push([0, 1, 2].map(|i| g[i] * k[i] as f64 / n as f64));
                            p.len() as u32 - 1
                        })
                    });
                    let (x, y) = ([e[0], e[1], e[2]], [e[0], e[2], e[3]]);
                    if seite == 0 {
                        d.push([x[0], x[2], x[1]]);
                        d.push([y[0], y[2], y[1]]);
                    } else {
                        d.push(x);
                        d.push(y);
                    }
                }
            }
        }
    }
    (p, d)
}

/// Schlauch entlang einer geschlossenen Kurve
fn schlauch(kurve: impl Fn(f64) -> P, n: usize, r: f64, m: usize) -> Netz {
    let mut p = Vec::new();
    let mut d = Vec::new();
    let mut oben = [0., 0., 1.];
    for i in 0..n {
        let t = i as f64 / n as f64;
        let c = kurve(t);
        let tang = sub(kurve(t + 1e-4), kurve(t - 1e-4));
        let l = laenge(tang);
        let tang = tang.map(|x| x / l);
        // feste Bezugsrichtung, damit sich der Schlauch am Ende schließt
        if i == 0 && tang[2].abs() > 0.9 {
            oben = [1., 0., 0.];
        }
        let s = kreuz(tang, oben);
        let l = laenge(s).max(1e-9);
        let s = s.map(|x| x / l);
        let q = kreuz(s, tang);
        for j in 0..m {
            let w = j as f64 / m as f64 * std::f64::consts::TAU;
            p.push([0, 1, 2].map(|k| c[k] + r * (w.cos() * s[k] + w.sin() * q[k])));
        }
    }
    for i in 0..n {
        for j in 0..m {
            let f = |i: usize, j: usize| ((i % n) * m + j % m) as u32;
            d.push([f(i, j), f(i + 1, j + 1), f(i + 1, j)]);
            d.push([f(i, j), f(i, j + 1), f(i + 1, j + 1)]);
        }
    }
    (p, d)
}

fn dazu(a: &mut Netz, b: Netz, um: P) {
    let n = a.0.len() as u32;
    a.0.extend(b.0.iter().map(|q| [0, 1, 2].map(|k| q[k] + um[k])));
    a.1.extend(b.1.iter().map(|d| d.map(|i| i + n)));
}

fn wenden(a: &mut Netz) {
    for d in a.1.iter_mut() {
        d.swap(1, 2);
    }
}

fn ausrichten(mut n: Netz) -> Netz {
    let v = verfeinern::volumen(&n.0, &n.1);
    if v < 0.0 {
        wenden(&mut n);
    }
    n
}

const FORMEN: [&str; 24] = [
    "wuerfel", "wuerfel-fein", "kugel", "zylinder", "kegelspitz", "stern", "kamm", "figur", "hohlvase", "ring", "feder", "knoten",
    "gitter", "platte-duenn", "nadel", "zwei-koerper", "ueberlappend", "hohlraum", "winzig", "riesig", "huegel", "kleeblatt", "treppe", "zahnrad",
];

fn smin(a: f64, b: f64, k: f64) -> f64 {
    let h = (k - (a - b).abs()).max(0.0) / k;
    a.min(b) - h * h * k * 0.25
}

fn form(art: &str, z: &mut Zufall) -> Netz {
    use std::f64::consts::TAU;
    let kreis = |n: usize, r: f64| -> Vec<[f64; 2]> { (0..n).map(|i| [r * (i as f64 / n as f64 * TAU).cos(), r * (i as f64 / n as f64 * TAU).sin()]).collect() };
    let kugel = |r: f64, h: f64| aus_feld(move |p| laenge(p) - r, [-r - h; 3], [r + 2.0 * h; 3], h);
    let n = match art {
        "wuerfel" => kasten([z.von(5., 60.), z.von(5., 60.), z.von(5., 60.)], 1),
        "wuerfel-fein" => kasten([z.von(5., 60.), z.von(5., 60.), z.von(5., 60.)], 6 + z.bis(14)),
        "kugel" => kugel(z.von(8., 30.), 2.0),
        "zylinder" => saeule(&kreis(12 + z.bis(90), z.von(3., 30.)), z.von(3., 60.), 1 + z.bis(12)),
        "kegelspitz" => {
            let r = kreis(8 + z.bis(60), z.von(5., 20.));
            let mut p: Vec<P> = r.iter().map(|q| [q[0], q[1], 0.]).collect();
            let m = p.len() as u32;
            p.push([0., 0., 0.]);
            p.push([0., 0., z.von(10., 60.)]);
            let d = (0..m).flat_map(|i| [[m, (i + 1) % m, i], [m + 1, i, (i + 1) % m]]).collect();
            (p, d)
        }
        "stern" => {
            let zacken = 5 + z.bis(6);
            let innen = z.von(0.3, 0.7);
            let r: Vec<[f64; 2]> = kreis(zacken * 2, 25.).iter().enumerate().map(|(i, q)| if i % 2 == 0 { *q } else { [q[0] * innen, q[1] * innen] }).collect();
            saeule(&r, z.von(2., 15.), 1 + z.bis(6))
        }
        "kamm" => {
            let zaehne = 6 + z.bis(8);
            aus_feld(
                move |p| {
                    let ruecken = (p[1].abs() - 3.).max((p[2] - 4.).abs() - 3.).max(-p[0]).max(p[0] - zaehne as f64 * 5.);
                    let x = (p[0] % 5.0 - 2.5).abs() - 1.2;
                    let zahn = x.max(p[1].abs() - 2.).max((p[2] - 15.).abs() - 12.).max(-p[0]).max(p[0] - zaehne as f64 * 5.);
                    ruecken.min(zahn)
                },
                [-2., -5., -1.],
                [zaehne as f64 * 5. + 2., 5., 30.],
                0.9,
            )
        }
        "figur" => {
            let (a, b) = (z.von(8., 12.), z.von(5., 8.));
            let h = z.von(1.0, 1.8);
            aus_feld(
                move |p| {
                    let k = |m: P, r: f64| laenge(sub(p, m)) - r;
                    let mut d = smin(k([0., 0., 12.], a), k([0., 0., 28.], b), 4.);
                    for s in [-1., 1.] {
                        d = smin(d, k([s * 12., 0., 16.], 3.5), 5.);
                        d = smin(d, k([s * 5., 0., 2.], 4.), 2.);
                        d = d.min(k([s * 3., -b, 30.], 1.5));
                    }
                    d.max(0.5 - p[2])
                },
                [-20., -16., -1.],
                [20., 16., 40.],
                h,
            )
        }
        "hohlvase" => aus_feld(
            |p| {
                let r = (p[0] * p[0] + p[1] * p[1]).sqrt();
                let aussen = 12. + 4. * (p[2] / 8.).sin();
                (r - aussen).max(-(r - aussen + 1.8).max(2. - p[2])).max(p[2] - 35.).max(0.2 - p[2])
            },
            [-20., -20., -1.],
            [20., 20., 37.],
            1.1,
        ),
        "ring" => schlauch(|t| [20. * (t * TAU).cos(), 20. * (t * TAU).sin(), 0.], 40 + z.bis(60), z.von(2., 8.), 10 + z.bis(20)),
        "feder" => {
            let w = 3 + z.bis(4);
            schlauch(move |t| [(20. + 6. * (t * TAU * w as f64).cos()) * (t * TAU).cos(), (20. + 6. * (t * TAU * w as f64).cos()) * (t * TAU).sin(), 6. * (t * TAU * w as f64).sin()], 200, 1.6, 10)
        }
        "knoten" => schlauch(|t| { let t = t * TAU; [8. * (t.sin() + 2. * (2. * t).sin()), 8. * (t.cos() - 2. * (2. * t).cos()), -8. * (3. * t).sin()] }, 180, z.von(1.5, 3.5), 12),
        "gitter" => aus_feld(
            |p| {
                let q = p.map(|x| x / 3.0);
                let g = (q[0].sin() * q[1].cos() + q[1].sin() * q[2].cos() + q[2].sin() * q[0].cos()).abs() - 0.5;
                (g * 2.0).max(p.iter().fold(0.0f64, |a, x| a.max(x.abs())) - 13.)
            },
            [-15.; 3],
            [15.; 3],
            1.0,
        ),
        "platte-duenn" => kasten([z.von(30., 120.), z.von(30., 120.), z.von(0.1, 0.8)], 1 + z.bis(20)),
        "nadel" => saeule(&kreis(6 + z.bis(10), z.von(0.2, 0.8)), z.von(40., 120.), 1 + z.bis(30)),
        "zwei-koerper" => {
            let mut a = kasten([20., 20., 20.], 3);
            dazu(&mut a, kugel(9., 1.8), [z.von(32., 50.), 10., 9.]);
            a
        }
        "ueberlappend" => {
            let mut a = kasten([20., 20., 20.], 3);
            dazu(&mut a, kasten([20., 20., 20.], 2), [z.von(3., 17.), z.von(3., 17.), z.von(0., 17.)]);
            dazu(&mut a, kugel(8., 1.9), [10., 10., 20.]);
            a
        }
        "hohlraum" => {
            let mut a = kasten([30., 30., 30.], 4);
            let mut k = kugel(9., 1.9);
            k = ausrichten(k);
            wenden(&mut k);
            dazu(&mut a, k, [15., 15., 15.]);
            a
        }
        "winzig" => kasten([z.von(0.05, 0.6), z.von(0.05, 0.6), z.von(0.05, 0.6)], 1 + z.bis(6)),
        "riesig" => kasten([z.von(500., 5000.), z.von(500., 5000.), z.von(300., 5000.)], 1 + z.bis(10)),
        "huegel" => {
            let a = z.von(0.1, 0.4);
            aus_feld(move |p| (p[2] - 6. - 4. * (p[0] * a).sin() * (p[1] * a).cos()).max(p[0].abs() - 25.).max(p[1].abs() - 25.).max(0.3 - p[2]), [-27., -27., -1.], [27., 27., 13.], 1.5)
        }
        "kleeblatt" => {
            let r: Vec<[f64; 2]> = (0..90).map(|i| { let w = i as f64 / 90. * TAU; let r = 14. + 8. * (3. * w).cos(); [r * w.cos(), r * w.sin()] }).collect();
            saeule(&r, 8., 3)
        }
        "treppe" => {
            // viele Flächen genau auf glatten Höhen: Schnitte treffen Ecken und Ebenen
            let mut a = kasten([10., 40., 5.], 1);
            for i in 1..6 {
                dazu(&mut a, kasten([10., 40., 5. * (i + 1) as f64], 1), [10. * i as f64, 0., 0.]);
            }
            a
        }
        "zahnrad" => {
            let z_ = 10 + z.bis(14);
            let r: Vec<[f64; 2]> = kreis(z_ * 4, 1.).iter().enumerate().map(|(i, q)| { let r = if i % 4 < 2 { 24. } else { 20. }; [q[0] * r, q[1] * r] }).collect();
            saeule(&r, 6., 1)
        }
        _ => unreachable!(),
    };
    n
}

// ------------------------------------------------------------------ Fehler einbauen

const FEHLER: [&str; 20] = [
    "heil", "heil", "heil", "loecher", "boden-offen", "verdreht", "alles-verdreht", "doppelt", "flosse", "splitter", "zacken", "delle", "rauschen",
    "kruemel", "lose-ecken", "innenwand", "spiegel-hoehlung", "nullflaeche", "t-stoss", "weit-weg",
];

fn kaputt(art: &str, n: &mut Netz, z: &mut Zufall) {
    let (lo, hi) = grenzen(&n.0);
    let gross = laenge(sub(hi, lo));
    let mitte = [0, 1, 2].map(|k| (lo[k] + hi[k]) / 2.);
    match art {
        "loecher" => {
            for _ in 0..1 + z.bis(5) {
                let c = n.0[n.1[z.bis(n.1.len())][0] as usize];
                let r = gross * z.von(0.01, 0.15);
                let vorher = n.1.clone();
                n.1.retain(|d| laenge(sub(n.0[d[0] as usize], c)) > r);
                if n.1.len() < 4 {
                    n.1 = vorher;
                    let i = z.bis(n.1.len());
                    n.1.remove(i);
                }
            }
        }
        "boden-offen" => {
            let vorher = n.1.clone();
            let h = lo[2] + (hi[2] - lo[2]) * 0.02;
            n.1.retain(|d| d.iter().any(|&i| n.0[i as usize][2] > h));
            if n.1.len() < 4 {
                n.1 = vorher;
            }
        }
        "verdreht" => {
            for _ in 0..1 + n.1.len() / 20 {
                let i = z.bis(n.1.len());
                n.1[i].swap(0, 1);
            }
        }
        "alles-verdreht" => wenden(n),
        "doppelt" => {
            for _ in 0..1 + n.1.len() / 10 {
                let d = n.1[z.bis(n.1.len())];
                n.1.push(d);
            }
        }
        "flosse" => {
            for _ in 0..1 + z.bis(4) {
                let d = n.1[z.bis(n.1.len())];
                let q = n.0[d[0] as usize];
                let r = z.richtung();
                n.0.push([0, 1, 2].map(|k| q[k] + r[k] * gross * 0.1));
                n.1.push([d[0], d[1], n.0.len() as u32 - 1]);
            }
        }
        "splitter" => {
            // Punkte auf Kanten schieben: extrem spitze Dreiecke, sonst dicht
            for _ in 0..3 + z.bis(20) {
                let i = z.bis(n.1.len());
                let d = n.1[i];
                let (a, b) = (n.0[d[0] as usize], n.0[d[1] as usize]);
                let c = n.0[d[2] as usize];
                let (t, s) = (z.von(0.1, 0.9), z.von(0., 1e-4));
                n.0.push([0, 1, 2].map(|k| (a[k] + (b[k] - a[k]) * t) * (1. - s) + c[k] * s));
                let m = n.0.len() as u32 - 1;
                n.1[i] = [d[0], d[1], m];
                n.1.push([d[1], d[2], m]);
                n.1.push([d[2], d[0], m]);
            }
        }
        "zacken" => {
            for _ in 0..1 + z.bis(6) {
                let i = z.bis(n.0.len());
                let r = z.richtung();
                let l = gross * z.von(0.05, 0.4);
                n.0[i] = [0, 1, 2].map(|k| n.0[i][k] + r[k] * l);
            }
        }
        "delle" => {
            let c = n.0[z.bis(n.0.len())];
            let r = gross * z.von(0.05, 0.25);
            let hin = sub(mitte, c);
            let l = laenge(hin).max(1e-9);
            for q in n.0.iter_mut() {
                let a = laenge(sub(*q, c)) / r;
                if a < 1. {
                    let t = (1. - a * a).powi(2) * r * 0.6;
                    *q = [0, 1, 2].map(|k| q[k] + hin[k] / l * t);
                }
            }
        }
        "rauschen" => {
            let s = gross * z.von(0.0005, 0.01);
            for q in n.0.iter_mut() {
                *q = q.map(|x| x + z.von(-s, s));
            }
        }
        "kruemel" => {
            for _ in 0..1 + z.bis(30) {
                let g = gross * z.von(0.002, 0.02);
                let um = [0, 1, 2].map(|k| z.von(lo[k] - gross * 0.1, hi[k] + gross * 0.1));
                dazu(n, kasten([g; 3], 1), um);
            }
        }
        "lose-ecken" => {
            // jedes Dreieck mit eigenen, minimal versetzten Ecken (typisch für schlechte Exporte)
            let s = gross * 1e-5;
            let mut p = Vec::new();
            let mut d = Vec::new();
            for t in &n.1 {
                let b = p.len() as u32;
                for &i in t {
                    p.push(n.0[i as usize].map(|x| x + z.von(-s, s)));
                }
                d.push([b, b + 1, b + 2]);
            }
            *n = (p, d);
        }
        "innenwand" => {
            // Wand mitten durch: Kanten mit drei Dreiecken
            let b = n.0.len() as u32;
            let x = mitte[0];
            n.0.extend([[x, lo[1], lo[2]], [x, hi[1], lo[2]], [x, hi[1], hi[2]], [x, lo[1], hi[2]]]);
            n.1.extend([[b, b + 1, b + 2], [b, b + 2, b + 3]]);
        }
        "spiegel-hoehlung" => {
            // derselbe Körper nach innen verkleinert: hauchdünne Wand
            let f = 1. - z.von(0.002, 0.05);
            let mut k: Netz = (n.0.iter().map(|q| [0, 1, 2].map(|j| mitte[j] + (q[j] - mitte[j]) * f)).collect(), n.1.clone());
            wenden(&mut k);
            dazu(n, k, [0.; 3]);
        }
        "nullflaeche" => {
            for _ in 0..5 + z.bis(20) {
                let d = n.1[z.bis(n.1.len())];
                let (a, b) = (n.0[d[0] as usize], n.0[d[1] as usize]);
                n.0.push([0, 1, 2].map(|k| (a[k] + b[k]) / 2.));
                n.1.push([d[0], n.0.len() as u32 - 1, d[1]]);
            }
        }
        "t-stoss" => {
            // Kante nur auf einer Seite geteilt: sieht dicht aus, ist es nicht
            for _ in 0..1 + z.bis(8) {
                let i = z.bis(n.1.len());
                let d = n.1[i];
                let (a, b) = (n.0[d[0] as usize], n.0[d[1] as usize]);
                n.0.push([0, 1, 2].map(|k| (a[k] + b[k]) / 2.));
                let m = n.0.len() as u32 - 1;
                n.1[i] = [d[0], m, d[2]];
                n.1.push([m, d[1], d[2]]);
            }
        }
        "weit-weg" => {
            let um = [z.von(-1., 1.), z.von(-1., 1.), z.von(-1., 1.)].map(|x| x * 20_000.);
            for q in n.0.iter_mut() {
                *q = [0, 1, 2].map(|k| q[k] + um[k]);
            }
        }
        _ => {}
    }
}

fn grenzen(p: &[P]) -> (P, P) {
    p.iter().fold(([f64::MAX; 3], [f64::MIN; 3]), |(a, b), q| ([0, 1, 2].map(|k| a[k].min(q[k])), [0, 1, 2].map(|k| b[k].max(q[k]))))
}

fn als_stl(n: &Netz) -> Vec<u8> {
    let mut b = vec![0u8; 80];
    b.extend((n.1.len() as u32).to_le_bytes());
    for d in &n.1 {
        b.extend([0u8; 12]);
        for &i in d {
            for x in n.0[i as usize] {
                b.extend((x as f32).to_le_bytes());
            }
        }
        b.extend([0u8; 2]);
    }
    b
}

// ------------------------------------------------------------------ Prüfen

fn volumen(t: &Teil) -> f64 {
    let p: Vec<P> = t.positionen.iter().map(|q| q.map(f64::from)).collect();
    verfeinern::volumen(&p, &t.dreiecke)
}

fn offen(t: &Teil) -> usize {
    verfeinern::offene_kanten(&t.dreiecke)
}

/// Grundregeln, die jedes Modell nach jedem Schritt erfüllen muss
fn stimmig(m: &Modell) -> Result<(), String> {
    if m.teile.is_empty() {
        return Err("kein Teil mehr".into());
    }
    for (i, t) in m.teile.iter().enumerate() {
        let (np, nd) = (t.positionen.len(), t.dreiecke.len());
        if nd == 0 {
            return Err(format!("Teil {i} ist leer"));
        }
        if t.positionen.iter().flatten().any(|x| !x.is_finite()) {
            return Err(format!("Teil {i}: Punkt ist keine Zahl"));
        }
        if t.dreiecke.iter().flatten().any(|&k| k as usize >= np) {
            return Err(format!("Teil {i}: Dreieck zeigt ins Leere"));
        }
        if t.filament.len() != nd || (!t.bemalung.is_empty() && t.bemalung.len() != nd) || (!t.scanfarben.is_empty() && t.scanfarben.len() != nd) {
            return Err(format!("Teil {i}: Listen passen nicht zusammen"));
        }
        if t.filament.contains(&0) {
            return Err(format!("Teil {i}: Filament 0"));
        }
        if t.platte as usize >= m.platten.len() {
            return Err(format!("Teil {i}: Platte {} gibt es nicht", t.platte));
        }
    }
    Ok(())
}

struct Lauf {
    nr: u64,
    form: &'static str,
    fehler: &'static str,
}

enum Aus {
    Ok(String),
    Nein(String),
    Falsch(String),
}

impl Lauf {
    fn schritt(&self, name: &str, f: impl FnOnce() -> Aus) {
        println!("ANFANG\t{}\t{name}", self.nr);
        let _ = std::io::stdout().flush();
        let start = Instant::now();
        let r = catch_unwind(AssertUnwindSafe(f));
        let ms = start.elapsed().as_millis();
        let (e, text) = match r {
            Ok(Aus::Ok(t)) => ("ok", t),
            Ok(Aus::Nein(t)) => ("nein", t),
            Ok(Aus::Falsch(t)) => ("FALSCH", t),
            Err(p) => ("ABSTURZ", p.downcast_ref::<String>().cloned().or_else(|| p.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default()),
        };
        println!("{}\t{}\t{}\t{name}\t{e}\t{ms}\t{}", self.nr, self.form, self.fehler, text.replace(['\n', '\t'], " "));
    }
}

/// Nach Schneiden/Teilen: dicht bleiben und Volumen behalten (wenn das Modell vorher heil war)
fn stuecke_pruefen(vorher: &Modell, neu: &Modell, heil: bool, ohne_stifte: bool) -> Aus {
    if let Err(e) = stimmig(neu) {
        return Aus::Falsch(e);
    }
    let text = format!("{} -> {} Teile", vorher.teile.len(), neu.teile.len());
    if !heil {
        return Aus::Ok(text);
    }
    for (i, t) in neu.teile.iter().enumerate() {
        let o = offen(t);
        if o > 0 {
            return Aus::Falsch(format!("Teil {i} hat {o} offene Kanten, vorher dicht"));
        }
        if volumen(t) <= 0.0 {
            return Aus::Falsch(format!("Teil {i} hat Volumen {:.4}", volumen(t)));
        }
    }
    let (a, b): (f64, f64) = (vorher.teile.iter().map(volumen).sum(), neu.teile.iter().map(volumen).sum());
    let grenze = if ohne_stifte { 0.002 } else { 0.05 };
    if (a - b).abs() > a.abs() * grenze + 0.01 && ohne_stifte {
        return Aus::Falsch(format!("Volumen {a:.3} -> {b:.3} mm3"));
    }
    Aus::Ok(text)
}

fn zufallsbemalung(z: &mut Zufall) -> Option<Box<str>> {
    let n = 1 + z.bis(9);
    let t: String = (0..n).map(|_| char::from_digit(z.bis(16) as u32, 16).unwrap().to_ascii_uppercase()).collect();
    let fertig = bemalung::auswerten(&t).is_some();
    // nur Filamente, die es gibt
    (fertig && verfeinern::blaetter(&t).is_some()).then(|| t.into())
}

fn ein_modell(nr: u64, ordner: Option<&Path>, tmp: &Path) {
    let art = FORMEN[(nr as usize) % FORMEN.len()];
    let fehler = FEHLER[(nr as usize / FORMEN.len()) % FEHLER.len()];
    let z = &mut Zufall::neu(nr);
    let mut netz = ausrichten(form(art, z));
    // Zufällig drehen: sonst liegen alle Flächen achsparallel
    if z.bis(3) == 0 {
        let a = z.richtung();
        let w = z.von(0., 6.28);
        let (s, c) = w.sin_cos();
        for q in netz.0.iter_mut() {
            let (k, d) = (kreuz(a, *q), dot(a, *q));
            *q = [0, 1, 2].map(|i| q[i] * c + k[i] * s + a[i] * d * (1. - c));
        }
    }
    kaputt(fehler, &mut netz, z);
    let l = Lauf { nr, form: art, fehler };
    let datei = ordner.unwrap_or(tmp).join(format!("{nr:05}-{art}-{fehler}.stl"));
    std::fs::write(&datei, als_stl(&netz)).unwrap();

    let mut geladen = None;
    l.schritt("laden", || match laden(&datei) {
        Ok(m) => {
            let r = stimmig(&m).map_or_else(Aus::Falsch, |_| Aus::Ok(format!("{} Dreiecke", m.dreiecke())));
            geladen = Some(m);
            r
        }
        Err(e) => Aus::Nein(e.to_string()),
    });
    let Some(mut m) = geladen else { return };
    // „heil“ gilt nur, wenn auch der Leser ein dichtes Netz daraus macht und sich nichts durchdringt
    let durchdringt = matches!(art, "ueberlappend" | "treppe" | "knoten") || matches!(fehler, "zacken" | "delle" | "rauschen" | "spiegel-hoehlung" | "kruemel" | "splitter");
    let dicht = m.teile.iter().all(|t| offen(t) == 0 && volumen(t) > 0.0);
    let heil = dicht && !durchdringt && !matches!(fehler, "alles-verdreht" | "nullflaeche" | "doppelt" | "innenwand");

    // Bemalen: Halbräume und Tupfer, dazu fein geteilte Dreiecke
    {
        let t = &mut m.teile[0];
        let p: Vec<P> = t.positionen.iter().map(|q| q.map(f64::from)).collect();
        let (lo, hi) = grenzen(&p);
        for f in 2..=4u8 {
            let (c, r) = (p[z.bis(p.len())], laenge(sub(hi, lo)) * z.von(0.05, 0.3));
            for (d, fil) in t.dreiecke.iter().zip(t.filament.iter_mut()) {
                if laenge(sub(p[d[0] as usize], c)) < r {
                    *fil = f;
                }
            }
        }
        t.bemalung = (0..t.dreiecke.len()).map(|_| if z.bis(12) == 0 { zufallsbemalung(z) } else { None }).collect();
        for (b, f) in t.bemalung.iter().zip(t.filament.iter_mut()) {
            if let Some(a) = b.as_deref().and_then(bemalung::auswerten) {
                let _ = (a, f);
            }
        }
    }
    let m = m;
    let nd = m.teile[0].dreiecke.len();
    let p: Vec<P> = m.teile[0].positionen.iter().map(|q| q.map(f64::from)).collect();
    let (lo, hi) = grenzen(&p);
    let mitte = [0, 1, 2].map(|k| (lo[k] + hi[k]) / 2.);
    let groesse = laenge(sub(hi, lo));
    let nein = |e: Fehler| Aus::Nein(e.to_string());

    // Für den Härtetest der Oberfläche (oberflaeche.ts): genau die Daten, die sie vom Kern bekommt
    if let Some(o) = ordner {
        std::fs::write(o.join(format!("{nr:05}-{art}-{fehler}.daten")), uebertragung::kodieren(&m)).unwrap();
        return;
    }

    l.schritt("anzeigen", || Aus::Ok(format!("{} Bytes", uebertragung::kodieren(&m).len())));

    l.schritt("speichern", || {
        let ziel = tmp.join(format!("{nr}.3mf"));
        if let Err(e) = export::speichern(&m, export::Einstellungen::aus_text("grund"), &ziel) {
            return nein(e);
        }
        let r = match laden(&ziel) {
            Err(e) => Aus::Falsch(format!("gespeicherte Datei nicht lesbar: {e}")),
            Ok(n) => {
                let (a, b) = (m.teile.iter().map(volumen).sum::<f64>(), n.teile.iter().map(volumen).sum::<f64>());
                if n.dreiecke() != m.dreiecke() {
                    Aus::Falsch(format!("{} -> {} Dreiecke nach Speichern", m.dreiecke(), n.dreiecke()))
                } else if (a - b).abs() > a.abs() * 1e-3 + 1e-3 {
                    Aus::Falsch(format!("Volumen {a} -> {b} nach Speichern"))
                } else if n.teile[0].filament != m.teile[0].filament && !m.teile[0].bemalung.iter().any(Option::is_some) {
                    Aus::Falsch("Farben anders nach Speichern".into())
                } else {
                    Aus::Ok(String::new())
                }
            }
        };
        let _ = std::fs::remove_file(ziel);
        r
    });

    // Aufräumen wie „Ausbessern“
    let mut befund = None;
    l.schritt("untersuchen", || {
        let b = aufraeumen::untersuchen(&m);
        let t = format!("{} Kruemel, {} Loecher, {} wirr", b.kruemel, b.loecher.len(), b.wirr);
        let falsch = heil && (b.wirr > 0 || !b.loecher.is_empty());
        befund = Some(b);
        if falsch { Aus::Falsch(format!("heiles Modell, aber: {t}")) } else { Aus::Ok(t) }
    });
    for (name, boden) in [("ausbessern", false), ("ausbessern-boden", true)] {
        let b = befund.as_ref().map(|b| b.boden_vorschlag);
        l.schritt(name, || match aufraeumen::aufraeumen(&m, &aufraeumen::Auftrag { kruemel: true, loecher: true, boden: if boden { b } else { None } }) {
            Err(e) => nein(e),
            Ok((n, _)) => {
                if let Err(e) = stimmig(&n) {
                    return Aus::Falsch(e);
                }
                let o: usize = n.teile.iter().map(offen).sum();
                let v: usize = m.teile.iter().map(offen).sum();
                if o > 0 {
                    return Aus::Falsch(format!("nach Ausbessern noch {o} offene Kanten (vorher {v})"));
                }
                Aus::Ok(format!("{v} -> 0 offene Kanten"))
            }
        });
    }

    // Schneiden: schräg, waagerecht genau durch einen Punkt, genau in einer Fläche
    let ebenen = [("schraeg", mitte, z.richtung()), ("durch-ecke", p[z.bis(p.len())], [0., 0., 1.]), ("mitte", mitte, [0., 0., 1.]), ("rand", [mitte[0], mitte[1], lo[2]], [0., 0., 1.]), ("durch-ecke-x", p[z.bis(p.len())], [1., 0., 0.])];
    for (name, punkt, normale) in ebenen {
        for stifte in [false, true] {
            l.schritt(&format!("schneiden-{name}{}", if stifte { "-stift" } else { "" }), || {
                match schneiden::alle_schneiden(&m, &[schneiden::Auftrag { teil: 0, punkt, normale, stifte, spiel: 0.05, nur_hier: false }]) {
                    Err(e) => nein(e),
                    Ok((n, _)) => stuecke_pruefen(&m, &n, heil, !stifte),
                }
            });
        }
    }
    // Dünnste Stelle
    for k in 0..2 {
        let d = z.bis(nd);
        let e = m.teile[0].dreiecke[d].map(|i| p[i as usize]);
        let punkt = [0, 1, 2].map(|k| (e[0][k] + e[1][k] + e[2][k]) / 3.);
        let mut fund = None;
        l.schritt(&format!("engstelle-{k}"), || match engstelle::engstelle_suchen(&m, &engstelle::Suche { teil: 0, dreieck: d, punkt }) {
            Err(e) => nein(e),
            Ok(f) => {
                let t = format!("{:.2} mm", f.schnitt.durchmesser);
                fund = Some(f);
                Aus::Ok(t)
            }
        });
        if let Some(f) = fund {
            l.schritt(&format!("engstelle-schneiden-{k}"), || match schneiden::alle_schneiden(&m, &[schneiden::Auftrag { teil: 0, punkt: f.schnitt.punkt, normale: f.schnitt.normale, stifte: k == 0, spiel: 0.05, nur_hier: true }]) {
                Err(e) => Aus::Nein(format!("gefunden, aber nicht schneidbar: {e}")),
                Ok((n, _)) => stuecke_pruefen(&m, &n, heil, k != 0),
            });
        }
    }
    // Frei schneiden: Zickzacklinie von vorn und Ausstechform von oben
    {
        let n = 3 + z.bis(4);
        let linie: Vec<P> = (0..=n).map(|i| [lo[0] - 1. + (hi[0] - lo[0] + 2.) * i as f64 / n as f64, mitte[1], mitte[2] + (hi[2] - lo[2]) * z.von(-0.3, 0.3)]).collect();
        let r = groesse * z.von(0.05, 0.2);
        let c = p[z.bis(p.len())];
        let ecken = 3 + z.bis(5);
        let form: Vec<P> = (0..ecken).map(|i| { let w = i as f64 / ecken as f64 * std::f64::consts::TAU; [c[0] + r * w.cos(), c[1] + r * w.sin(), hi[2] + 1.] }).collect();
        for (name, f) in [
            ("frei-linie", freischnitt::Form::Linie { richtung: [0., 1., 0.], punkte: linie, geschlossen: false }),
            ("frei-ausstechen", freischnitt::Form::Linie { richtung: [0., 0., -1.], punkte: form, geschlossen: true }),
        ] {
            l.schritt(name, || match freischnitt::frei_schneiden(&m, &[freischnitt::FreiAuftrag { teil: 0, form: f }], None) {
                Err(e) => nein(e),
                Ok((n, _)) => stuecke_pruefen(&m, &n, heil, true),
            });
        }
    }
    // Teilen nach Farbe
    for k in 0..4 {
        let d = (0..200).map(|_| z.bis(nd)).find(|&d| m.teile[0].filament[d] != 1).unwrap_or(0);
        let stifte = k % 2 == 1;
        l.schritt(&format!("teilen-farbe-{k}{}", if stifte { "-stift" } else { "" }), || {
            match teilen::nach_farbe_teilen(&m, &teilen::Auftrag { teil: 0, dreieck: d as u32, punkt: [1. / 3.; 3], einlage_tiefe: 1.0, stifte, spiel: 0.05 }) {
                Err(e) => nein(e),
                Ok((n, _)) => stuecke_pruefen(&m, &n, heil, !stifte),
            }
        });
    }
    // Umrandete Stelle abtrennen: zusammenhängender Fleck
    {
        let c = p[m.teile[0].dreiecke[z.bis(nd)][0] as usize];
        let r = groesse * z.von(0.05, 0.4);
        let fleck: Vec<u32> = (0..nd as u32).filter(|&i| laenge(sub(p[m.teile[0].dreiecke[i as usize][0] as usize], c)) < r).collect();
        l.schritt("abtrennen", || match teilen::bereich_abtrennen(&m, &teilen::BereichAuftrag { teil: 0, dreiecke: fleck, stifte: false, spiel: 0.05 }) {
            Err(e) => nein(e),
            Ok((n, _)) => stuecke_pruefen(&m, &n, heil, true),
        });
    }
    // Schichtweise: drei Schichten aus ihren eigenen Umrissen neu bauen
    l.schritt("schichten", || {
        let h = [0, 1, 2, 3].map(|i| mitte[2] + 0.2 * i as f64 + 0.013);
        let mitten: Vec<f64> = h.windows(2).map(|w| (w[0] + w[1]) / 2.).collect();
        if h[3] > hi[2] {
            return Aus::Nein("Modell zu flach für drei Schichten".into());
        }
        let u = match schichtweise::umrisse(&m, 0, &mitten) {
            Err(e) => return nein(e),
            Ok(u) => u,
        };
        let schichten = u.into_iter().enumerate().map(|(i, umrisse)| schichtweise::NeueSchicht { unten: h[i], oben: h[i + 1], umrisse }).collect();
        match schichtweise::schichten_ersetzen(&m, &schichtweise::Ersetzen { teil: 0, schichten }) {
            Err(e) => nein(e),
            Ok((n, _)) => {
                if let Err(e) = stimmig(&n) {
                    return Aus::Falsch(e);
                }
                let (a, b) = (volumen(&m.teile[0]), volumen(&n.teile[0]));
                if heil && offen(&n.teile[0]) > 0 {
                    Aus::Falsch(format!("{} offene Kanten", offen(&n.teile[0])))
                } else if heil && (a - b).abs() > a.abs() * 0.05 + 0.5 {
                    Aus::Falsch(format!("Volumen {a:.2} -> {b:.2}"))
                } else {
                    Aus::Ok(String::new())
                }
            }
        }
    });
    // Körper ansetzen und verschmelzen, auch bündig (Flächen liegen genau aufeinander)
    for (name, um) in [("verschmelzen", p[z.bis(p.len())]), ("verschmelzen-buendig", [lo[0], lo[1], hi[2]])] {
        let g = (groesse * z.von(0.1, 0.4)).max(0.05);
        let k = kasten([g; 3], 1);
        let versatz = if name == "verschmelzen" { [-g / 2.; 3] } else { [0.; 3] };
        let pos: Vec<[f32; 3]> = k.0.iter().map(|q| [0, 1, 2].map(|i| (q[i] + um[i] + versatz[i]) as f32)).collect();
        let auftrag = form::KoerperAuftrag { name: "Würfel".into(), positionen: pos, dreiecke: k.1.clone(), filament: 5, an_teil: Some(0), platte: 0 };
        l.schritt(name, || {
            let (mit, _) = match form::koerper_hinzufuegen(&m, &auftrag) {
                Err(e) => return nein(e),
                Ok(x) => x,
            };
            match verschmelzen::objekte_verschmelzen(&mit, &[mit.teile[0].objekt_nr], 0) {
                Err(e) => nein(e),
                Ok((n, _)) => {
                    if let Err(e) = stimmig(&n) {
                        return Aus::Falsch(e);
                    }
                    let summe: f64 = mit.teile.iter().map(volumen).sum();
                    let gross = mit.teile.iter().map(volumen).fold(0., f64::max);
                    let v: f64 = n.teile.iter().map(volumen).sum();
                    let o: usize = n.teile.iter().map(offen).sum();
                    if heil && o > 0 {
                        Aus::Falsch(format!("{o} offene Kanten"))
                    } else if heil && (v > summe * 1.002 + 0.01 || v < gross * 0.998 - 0.01) {
                        Aus::Falsch(format!("Volumen {v:.3}, erwartet {gross:.3} bis {summe:.3}"))
                    } else {
                        Aus::Ok(format!("{} Teile", n.teile.len()))
                    }
                }
            }
        });
        l.schritt(&format!("{name}-ausschneiden"), || {
            let (mit, h) = match form::koerper_hinzufuegen(&m, &auftrag) {
                Err(e) => return nein(e),
                Ok(x) => x,
            };
            let f = freischnitt::FreiAuftrag { teil: 0, form: freischnitt::Form::Koerper { koerper: h.teil, versatz: [0.; 3] } };
            match freischnitt::frei_schneiden(&mit, &[f], Some(h.teil)) {
                Err(e) => nein(e),
                Ok((n, _)) => stuecke_pruefen(&m, &n, heil, true),
            }
        });
    }
    // Objekt-Befehle
    let o = [m.teile[0].objekt_nr];
    let ergebnis = |r: Result<Modell, Fehler>| match r {
        Err(e) => Aus::Nein(e.to_string()),
        Ok(n) => stimmig(&n).map_or_else(Aus::Falsch, |_| Aus::Ok(String::new())),
    };
    l.schritt("objekt-skalieren", || ergebnis(form::objekt_skalieren(&m, &o, 0, [1.7, 1.7, 1.7]).map(|x| x.0)));
    l.schritt("objekt-spiegeln", || match form::objekt_skalieren(&m, &o, 0, [-1., 1., 1.]) {
        Err(e) => nein(e),
        Ok((n, _)) => {
            let (a, b) = (volumen(&m.teile[0]), volumen(&n.teile[0]));
            if dicht && (a - b).abs() > a.abs() * 1e-3 + 1e-3 { Aus::Falsch(format!("gespiegelt: Volumen {a:.3} -> {b:.3}")) } else { ergebnis(Ok(n)) }
        }
    });
    l.schritt("objekt-kopieren", || ergebnis(form::objekt_kopieren(&m, &o, 0).and_then(|(n, _)| auslegen::objekte_anordnen(&n, 0)).map(|x| x.0)));
    l.schritt("auseinander", || ergebnis(form::objekte_auseinandernehmen(&m, &o, 0).map(|x| x.0)));
    l.schritt("neue-platte", || ergebnis(form::objekt_kopieren(&m, &o, 0).and_then(|(n, _)| form::objekte_auf_neue_platte(&n, &o, 0)).map(|x| x.0)));
    l.schritt("auslegen", || ergebnis(auslegen::zum_drucken_auslegen(&m, 0).map(|x| x.0)));
    // Scanfarben
    {
        let mut s = m.clone();
        s.teile[0].scanfarben = (0..nd).map(|i| { let q = p[s.teile[0].dreiecke[i][0] as usize]; [0, 1, 2].map(|k| (((q[k] - lo[k]) / (hi[k] - lo[k]).max(1e-9)) * 200. + z.von(0., 55.)) as u8) }).collect();
        for anzahl in [1, 5, 8] {
            l.schritt(&format!("scanfarben-{anzahl}"), || {
                let v = farben::zusammenfassen(&s, anzahl, 0.002);
                let slots = farben::slots_vorschlagen(&v.farben, &s.filamente);
                ergebnis(farben::anwenden(&s, &farben::Auftrag { anzahl, flecken: 0.002, slots, angleichen: false, filamente: vec![] }).map(|x| x.0))
            });
        }
    }
    if ordner.is_none() {
        let _ = std::fs::remove_file(datei);
    }
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (von, bis): (u64, u64) = (a[1].parse().unwrap(), a[2].parse().unwrap());
    let ordner = a.get(3).map(PathBuf::from);
    let tmp = std::env::temp_dir().join("haertetest");
    std::fs::create_dir_all(&tmp).unwrap();
    std::panic::set_hook(Box::new(|i| eprintln!("ABSTURZ {}", i.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default())));
    for nr in von..bis {
        ein_modell(nr, ordner.as_deref(), &tmp);
    }
}
