//! Zum Drucken auslegen: Jedes Teil einer Platte wird ein eigenes Objekt, auf seine
//! größte ebene Fläche gelegt (bei abgetrennten Stücken meist die Schnittfläche) und
//! mit Abstand nebeneinander auf die Platte gestellt.
//!
//! Die Bemalung bleibt gültig: Drehen und Verschieben ändern die Reihenfolge der Ecken nicht.

use std::collections::HashMap;

use crate::{Fehler, Modell, Teil};

/// Abstand zwischen den Teilen und zum Plattenrand (mm)
const ABSTAND: f64 = 5.0;
const RAND: f64 = 10.0;

#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct Bericht {
    /// Ausgelegte Teile
    pub teile: usize,
    /// davon gedreht (auf eine andere Fläche gelegt)
    pub gedreht: usize,
    /// passt alles auf die Platte?
    pub passt: bool,
    pub hinweise: Vec<String>,
}

type V = [f64; 3];

fn sub(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: V, b: V) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn kreuz(a: V, b: V) -> V {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn laenge(a: V) -> f64 {
    dot(a, a).sqrt()
}

fn punkt(t: &Teil, i: u32) -> V {
    let p = t.positionen[i as usize];
    [p[0] as f64, p[1] as f64, p[2] as f64]
}

/// Außennormale der größten ebenen Fläche, auf der das Teil sicher liegen kann
/// (die Ebene berührt das Teil nur von außen). `None`, wenn es keine nennenswerte gibt.
pub fn liegeflaeche(t: &Teil) -> Option<V> {
    // Dreiecke nach Ebene sammeln (Normale auf etwa 0,3°, Abstand auf 0,05 mm gerundet)
    let mut ebenen: HashMap<[i64; 4], (f64, V, f64)> = HashMap::new(); // → (Fläche, Σ Fläche·Normale, Σ Fläche·Abstand)
    let mut gesamt = 0.0;
    for d in &t.dreiecke {
        let (a, b, c) = (punkt(t, d[0]), punkt(t, d[1]), punkt(t, d[2]));
        let n = kreuz(sub(b, a), sub(c, a));
        let l = laenge(n);
        if l < 1e-12 {
            continue;
        }
        let f = l / 2.0;
        gesamt += f;
        let n = [n[0] / l, n[1] / l, n[2] / l];
        let abstand = dot(n, a);
        let k = [(n[0] * 200.0).round() as i64, (n[1] * 200.0).round() as i64, (n[2] * 200.0).round() as i64, (abstand * 20.0).round() as i64];
        let e = ebenen.entry(k).or_insert((0.0, [0.0; 3], 0.0));
        e.0 += f;
        for j in 0..3 {
            e.1[j] += f * n[j];
        }
        e.2 += f * abstand;
    }
    let mut liste: Vec<(f64, V, f64)> = ebenen
        .into_values()
        .map(|(f, n, a)| {
            let l = laenge(n).max(1e-12);
            (f, [n[0] / l, n[1] / l, n[2] / l], a / f)
        })
        .filter(|e| e.0 >= (0.02 * gesamt).max(1.0))
        .collect();
    liste.sort_by(|x, y| y.0.total_cmp(&x.0));
    let traegt = |n: V, abstand: f64| t.positionen.iter().all(|p| dot(n, [p[0] as f64, p[1] as f64, p[2] as f64]) <= abstand + 0.05);
    let tragend: Vec<(f64, V)> = liste.iter().take(24).filter(|e| traegt(e.1, e.2)).map(|e| (e.0, e.1)).collect();
    let beste = tragend.first()?.0;
    // Unter den fast gleich großen die nehmen, die schon nach unten zeigt (Lage bleibt)
    tragend.iter().filter(|e| e.0 >= 0.8 * beste).min_by(|x, y| x.1[2].total_cmp(&y.1[2])).map(|e| e.1)
}

/// Drehung, die `n` nach unten (0, 0, −1) dreht (Zeilen der Matrix)
fn nach_unten(n: V) -> [V; 3] {
    let ziel = [0.0, 0.0, -1.0];
    let c = dot(n, ziel);
    if c > 1.0 - 1e-9 {
        return [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    }
    if c < -1.0 + 1e-9 {
        // zeigt nach oben: halbe Drehung um x
        return [[1.0, 0.0, 0.0], [0.0, -1.0, 0.0], [0.0, 0.0, -1.0]];
    }
    let achse = kreuz(n, ziel);
    let s = laenge(achse);
    let k = [achse[0] / s, achse[1] / s, achse[2] / s];
    let t = 1.0 - c;
    [
        [t * k[0] * k[0] + c, t * k[0] * k[1] - s * k[2], t * k[0] * k[2] + s * k[1]],
        [t * k[0] * k[1] + s * k[2], t * k[1] * k[1] + c, t * k[1] * k[2] - s * k[0]],
        [t * k[0] * k[2] - s * k[1], t * k[1] * k[2] + s * k[0], t * k[2] * k[2] + c],
    ]
}

/// Legt alle Teile der Platte `platte` zum Drucken aus. Liefert das neue Modell.
pub fn zum_drucken_auslegen(m: &Modell, platte: u32) -> Result<(Modell, Bericht), Fehler> {
    let auswahl: Vec<usize> = (0..m.teile.len()).filter(|&i| m.teile[i].platte == platte && !m.teile[i].dreiecke.is_empty()).collect();
    if auswahl.is_empty() {
        return Err(Fehler::NichtUnterstuetzt("Auf dieser Platte liegt nichts.".into()));
    }
    let mut neu = m.clone();
    let mut bericht = Bericht { teile: auswahl.len(), passt: true, ..Default::default() };

    // 1. Jedes Teil hinlegen und auf z = 0 stellen; Grundriss merken
    let mut grundriss: Vec<(usize, [f64; 2], [f64; 2])> = Vec::new(); // Teil, min xy, max xy
    for &i in &auswahl {
        let t = &mut neu.teile[i];
        if let Some(n) = liegeflaeche(t) {
            if n[2] > -1.0 + 1e-6 {
                bericht.gedreht += 1;
            }
            let r = nach_unten(n);
            for p in t.positionen.iter_mut() {
                let q = [p[0] as f64, p[1] as f64, p[2] as f64];
                *p = [dot(r[0], q) as f32, dot(r[1], q) as f32, dot(r[2], q) as f32];
            }
        }
        let mut lo = [f64::MAX; 3];
        let mut hi = [f64::MIN; 3];
        for p in &t.positionen {
            for k in 0..3 {
                lo[k] = lo[k].min(p[k] as f64);
                hi[k] = hi[k].max(p[k] as f64);
            }
        }
        for p in t.positionen.iter_mut() {
            p[2] -= lo[2] as f32;
        }
        grundriss.push((i, [lo[0], lo[1]], [hi[0], hi[1]]));
    }

    // 2. Reihenweise nebeneinander stellen, größte zuerst
    grundriss.sort_by(|a, b| (b.2[1] - b.1[1]).total_cmp(&(a.2[1] - a.1[1])).then((b.2[0] - b.1[0]).total_cmp(&(a.2[0] - a.1[0]))));
    let versatz = m.platten.get(platte as usize).map(|p| p.versatz).unwrap_or([0.0, 0.0]);
    let (breite, tiefe) = (m.bett[0] as f64, m.bett[1] as f64);
    let (mut x, mut y, mut reihe) = (RAND, RAND, 0.0f64);
    for (i, lo, hi) in &grundriss {
        let (b, t) = (hi[0] - lo[0], hi[1] - lo[1]);
        if x > RAND && x + b > breite - RAND {
            x = RAND;
            y += reihe + ABSTAND;
            reihe = 0.0;
        }
        if x + b > breite - RAND + 1e-6 || y + t > tiefe - RAND + 1e-6 {
            bericht.passt = false;
        }
        let schub = [versatz[0] as f64 + x - lo[0], versatz[1] as f64 + y - lo[1]];
        for p in neu.teile[*i].positionen.iter_mut() {
            p[0] += schub[0] as f32;
            p[1] += schub[1] as f32;
        }
        x += b + ABSTAND;
        reihe = reihe.max(t);
    }

    // 3. Jedes Teil ein eigenes Objekt (Name des Teils)
    let mut naechste = m.teile.iter().map(|t| t.objekt_nr).max().unwrap_or(0) + 1;
    let mut je_objekt: HashMap<u32, usize> = HashMap::new();
    for &i in &auswahl {
        *je_objekt.entry(m.teile[i].objekt_nr).or_default() += 1;
    }
    for &i in &auswahl {
        let t = &mut neu.teile[i];
        if je_objekt[&m.teile[i].objekt_nr] > 1 {
            t.objekt = t.name.clone();
            t.objekt_nr = naechste;
            naechste += 1;
        }
    }
    if !bericht.passt {
        bericht.hinweise.push(
            "Nicht alles passt auf eine Platte. Die übrigen Teile stehen am Rand; in Bambu Studio lassen sie sich auf eine zweite Platte legen.".into(),
        );
    }
    Ok((neu, bericht))
}

#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct Angeordnet {
    /// Zahl der Objekte
    pub objekte: usize,
    /// passt alles auf die Platte?
    pub passt: bool,
}

/// Ordnet alle Objekte der Platte ordentlich nebeneinander an, ohne sie zu drehen oder zu
/// trennen: reihenweise, größte zuerst, mit 5 mm Abstand, der ganze Block mittig auf der Platte.
pub fn objekte_anordnen(m: &Modell, platte: u32) -> Result<(Modell, Angeordnet), Fehler> {
    if m.platten.get(platte as usize).is_some_and(|p| p.ausserhalb) {
        return Err(Fehler::NichtUnterstuetzt("Neben der Platte wird nicht angeordnet.".into()));
    }
    // Grundriss je Objekt
    let mut umrisse: Vec<(u32, [f64; 2], [f64; 2])> = Vec::new();
    for t in m.teile.iter().filter(|t| t.platte == platte && !t.positionen.is_empty()) {
        let i = match umrisse.iter().position(|u| u.0 == t.objekt_nr) {
            Some(i) => i,
            None => {
                umrisse.push((t.objekt_nr, [f64::MAX; 2], [f64::MIN; 2]));
                umrisse.len() - 1
            }
        };
        for p in &t.positionen {
            for k in 0..2 {
                umrisse[i].1[k] = umrisse[i].1[k].min(p[k] as f64);
                umrisse[i].2[k] = umrisse[i].2[k].max(p[k] as f64);
            }
        }
    }
    if umrisse.is_empty() {
        return Err(Fehler::NichtUnterstuetzt("Auf dieser Platte liegt nichts.".into()));
    }
    umrisse.sort_by(|a, b| (b.2[1] - b.1[1]).total_cmp(&(a.2[1] - a.1[1])).then((b.2[0] - b.1[0]).total_cmp(&(a.2[0] - a.1[0]))));
    let (breite, tiefe) = (m.bett[0] as f64, m.bett[1] as f64);
    // Reihen füllen (ab 0/0), danach den ganzen Block auf die Plattenmitte schieben
    let mut ziel: Vec<(u32, [f64; 2])> = Vec::new(); // Objekt, Verschiebung
    let (mut x, mut y, mut reihe) = (0.0f64, 0.0f64, 0.0f64);
    let mut block = [0.0f64; 2];
    let nutzbar = breite - 2.0 * ABSTAND;
    for (nr, lo, hi) in &umrisse {
        let (b, t) = (hi[0] - lo[0], hi[1] - lo[1]);
        if x > 0.0 && x + b > nutzbar {
            x = 0.0;
            y += reihe + ABSTAND;
            reihe = 0.0;
        }
        ziel.push((*nr, [x - lo[0], y - lo[1]]));
        block[0] = block[0].max(x + b);
        block[1] = block[1].max(y + t);
        x += b + ABSTAND;
        reihe = reihe.max(t);
    }
    let versatz = m.platten.get(platte as usize).map(|p| p.versatz).unwrap_or([0.0, 0.0]);
    let mitte = [versatz[0] as f64 + (breite - block[0]) / 2.0, versatz[1] as f64 + (tiefe - block[1]) / 2.0];
    let mut neu = m.clone();
    for t in neu.teile.iter_mut().filter(|t| t.platte == platte) {
        if let Some((_, v)) = ziel.iter().find(|z| z.0 == t.objekt_nr) {
            for p in t.positionen.iter_mut() {
                p[0] = (p[0] as f64 + v[0] + mitte[0]) as f32;
                p[1] = (p[1] as f64 + v[1] + mitte[1]) as f32;
            }
        }
    }
    let passt = block[0] <= breite + 1e-6 && block[1] <= tiefe + 1e-6;
    Ok((neu, Angeordnet { objekte: umrisse.len(), passt }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::verfeinern::tests::quader;
    use crate::{Filament, Platte, Quelle};

    fn modell(teile: Vec<Teil>) -> Modell {
        Modell {
            name: "Test".into(),
            quelle: Quelle::Stl,
            filamente: vec![Filament { farbe: [0, 0, 0], name: "F1".into(), typ: "PLA".into() }],
            teile,
            platten: vec![Platte::neu("Platte 1", [0.0, 0.0])],
            bett: [330.0, 320.0],
            hinweise: vec![],
            projekt_einstellungen: None,
        }
    }

    #[test]
    fn stehender_quader_wird_hingelegt() {
        // 10 × 10 × 60 hochkant: größte Fläche ist eine Seite (10 × 60)
        let mut t = quader([10.0, 10.0, 60.0]);
        t.objekt_nr = 1;
        let mut t2 = quader([20.0, 20.0, 5.0]);
        t2.objekt_nr = 1;
        for p in t2.positionen.iter_mut() {
            p[2] += 60.0;
        }
        let (neu, b) = zum_drucken_auslegen(&modell(vec![t, t2]), 0).unwrap();
        assert_eq!(b.teile, 2);
        assert!(b.passt);
        assert_eq!(b.gedreht, 1, "nur der hohe Quader wird umgelegt");
        let hoehe = |t: &Teil| t.positionen.iter().map(|p| p[2]).fold(f32::MIN, f32::max);
        let tief = |t: &Teil| t.positionen.iter().map(|p| p[2]).fold(f32::MAX, f32::min);
        assert!((hoehe(&neu.teile[0]) - 10.0).abs() < 1e-3, "liegt: {}", hoehe(&neu.teile[0]));
        assert!(tief(&neu.teile[0]).abs() < 1e-4);
        assert!((hoehe(&neu.teile[1]) - 5.0).abs() < 1e-3);
        assert_ne!(neu.teile[0].objekt_nr, neu.teile[1].objekt_nr);
        // Volumen bleibt (keine Spiegelung)
        let vol = |t: &Teil| {
            let p: Vec<[f64; 3]> = t.positionen.iter().map(|p| [p[0] as f64, p[1] as f64, p[2] as f64]).collect();
            crate::verfeinern::volumen(&p, &t.dreiecke)
        };
        assert!((vol(&neu.teile[0]) - 6000.0).abs() < 0.5);
        // Grundrisse überlappen nicht
        let box2 = |t: &Teil| {
            let xs = t.positionen.iter().map(|p| p[0]);
            let ys = t.positionen.iter().map(|p| p[1]);
            (xs.clone().fold(f32::MAX, f32::min), xs.fold(f32::MIN, f32::max), ys.clone().fold(f32::MAX, f32::min), ys.fold(f32::MIN, f32::max))
        };
        let (a, c) = (box2(&neu.teile[0]), box2(&neu.teile[1]));
        assert!(a.1 < c.0 || c.1 < a.0 || a.3 < c.2 || c.3 < a.2);
    }

    #[test]
    fn objekte_ordentlich_anordnen() {
        // zwei Objekte übereinander an derselben Stelle, eines aus zwei Teilen
        let mut a = quader([10.0, 10.0, 60.0]);
        a.objekt_nr = 1;
        let mut a2 = quader([10.0, 10.0, 5.0]);
        a2.objekt_nr = 1;
        for p in a2.positionen.iter_mut() {
            p[2] += 60.0;
        }
        let mut b = quader([40.0, 20.0, 5.0]);
        b.objekt_nr = 2;
        let (neu, g) = objekte_anordnen(&modell(vec![a, a2, b]), 0).unwrap();
        assert_eq!(g.objekte, 2);
        assert!(g.passt);
        let grenzen = |t: &Teil, k: usize| {
            let v = t.positionen.iter().map(|p| p[k]);
            (v.clone().fold(f32::MAX, f32::min), v.fold(f32::MIN, f32::max))
        };
        // nichts gedreht: Höhen bleiben, die Teile eines Objekts bleiben übereinander
        assert!((grenzen(&neu.teile[0], 2).1 - 60.0).abs() < 1e-4);
        assert_eq!(grenzen(&neu.teile[0], 0), grenzen(&neu.teile[1], 0));
        // nebeneinander, ohne Überlappen
        let (ax, bx) = (grenzen(&neu.teile[0], 0), grenzen(&neu.teile[2], 0));
        let (ay, by) = (grenzen(&neu.teile[0], 1), grenzen(&neu.teile[2], 1));
        assert!(ax.1 < bx.0 || bx.1 < ax.0 || ay.1 < by.0 || by.1 < ay.0);
        // Block mittig: zusammen 40 + 5 + 10 = 55 mm breit auf 330 mm
        let links = ax.0.min(bx.0);
        assert!((links - (330.0 - 55.0) / 2.0).abs() < 1e-3, "{links}");
    }

    #[test]
    fn nach_unten_dreht_richtig() {
        for n in [[1.0, 0.0, 0.0], [0.0, -1.0, 0.0], [0.0, 0.0, 1.0], [0.0, 0.0, -1.0], [0.6, 0.0, 0.8]] {
            let r = nach_unten(n);
            let q = [dot(r[0], n), dot(r[1], n), dot(r[2], n)];
            assert!((q[2] + 1.0).abs() < 1e-9 && q[0].abs() < 1e-9 && q[1].abs() < 1e-9, "{n:?} → {q:?}");
        }
    }
}
