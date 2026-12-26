//! Kleine Netzfehler still beheben, bevor sie einem Werkzeug im Weg stehen.
//!
//! Viele Dateien aus dem Netz sehen richtig aus, sind es aber nicht: jedes Dreieck hat eigene,
//! hauchdünn versetzte Ecken, Dreiecke stehen doppelt darin oder zeigen nach innen, eine Kante
//! ist nur auf einer Seite geteilt. Das sieht man nicht, aber „Teilen“ oder „Ausbessern“ scheitern
//! daran. Hier wird nur gerichtet, was die Form nicht ändert. Echte Löcher, Krümel und Zacken
//! bleiben für „Ausbessern“ und die Reparatur-Vorschläge.
//!
//! Ein Schritt gilt nur, wenn danach weniger Kanten offen sind als vorher.

use std::collections::HashMap;

use crate::teilen::{add, alle_gruppen, dot, einheit, kreuz, laenge, mul, sub, ungerichtet, V};
use crate::verfeinern::{entflechten, offene_kanten, volumen};
use crate::Teil;

/// Was gerichtet wurde (Zahl der Stellen)
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize)]
pub struct Geheilt {
    /// Zusammengelegte Ecken
    pub ecken: usize,
    /// Doppelte Dreiecke
    pub doppelt: usize,
    /// Dreiecke, die nur an einer Kante hingen, und lose Flächen ohne Dicke
    pub fahnen: usize,
    /// Kanten, die nur auf einer Seite geteilt waren
    pub kanten: usize,
    /// Umgedrehte Dreiecke
    pub verdreht: usize,
    /// Kanten, an denen sich mehrere Körper berührten (bekommen je eigene Punkte)
    pub beruehrt: usize,
}

impl Geheilt {
    pub fn etwas(&self) -> bool {
        *self != Geheilt::default()
    }
}

struct Netz {
    p: Vec<V>,
    d: Vec<[u32; 3]>,
    /// Woher jedes Dreieck kommt, und ob es noch genau das alte ist (dann bleibt seine Bemalung)
    her: Vec<u32>,
    ganz: Vec<bool>,
}

impl Netz {
    fn behalten(&mut self, f: impl Fn(usize) -> bool) -> usize {
        let vorher = self.d.len();
        let b: Vec<bool> = (0..vorher).map(f).collect();
        let mut i = 0;
        self.d.retain(|_| { i += 1; b[i - 1] });
        i = 0;
        self.her.retain(|_| { i += 1; b[i - 1] });
        i = 0;
        self.ganz.retain(|_| { i += 1; b[i - 1] });
        vorher - self.d.len()
    }

    fn drehen(&mut self, i: usize) {
        self.d[i].swap(1, 2);
        self.ganz[i] = false;
    }

    /// Dreiecke je Kante, nach Kante sortiert: (Kante, Dreieck, vorwärts)
    fn kanten(&self) -> Vec<((u32, u32), u32, bool)> {
        let mut k = Vec::with_capacity(self.d.len() * 3);
        for (i, t) in self.d.iter().enumerate() {
            for j in 0..3 {
                let (a, b) = (t[j], t[(j + 1) % 3]);
                k.push((ungerichtet(a, b), i as u32, a < b));
            }
        }
        k.sort_unstable();
        k
    }

    /// Kanten, an denen nicht genau zwei Dreiecke liegen (egal in welcher Richtung)
    fn unpaarig(&self) -> Vec<(u32, u32)> {
        self.kanten().chunk_by(|a, b| a.0 == b.0).filter(|g| g.len() != 2).map(|g| g[0].0).collect()
    }
}

/// Richtet kleine Netzfehler. `None`, wenn nichts zu tun war oder nichts geholfen hat.
/// Mit `bemalt_auch` = false bleiben Teile mit feiner Bemalung unberührt.
pub fn heilen(t: &Teil, bemalt_auch: bool) -> Option<(Teil, Geheilt)> {
    if t.dreiecke.is_empty() || (!bemalt_auch && t.bemalung.iter().any(|b| b.as_ref().is_some_and(|b| b.len() > 1))) {
        return None;
    }
    let p: Vec<V> = t.positionen.iter().map(|q| q.map(f64::from)).collect();
    let offen = offene_kanten(&t.dreiecke);
    if offen == 0 && volumen(&p, &t.dreiecke) > 0.0 {
        return None;
    }
    let zahl = t.dreiecke.len();
    let mut n = Netz { p, d: t.dreiecke.clone(), her: (0..zahl as u32).collect(), ganz: vec![true; zahl] };
    let mut g = Geheilt::default();
    if offen > 0 {
        ecken_zusammenlegen(&mut n, &mut g);
        doppelte_weg(&mut n, &mut g);
        fahnen_weg(&mut n, &mut g);
        kanten_teilen(&mut n, &mut g);
        richtung_angleichen(&mut n, &mut g);
        let Netz { p, d, her, ganz } = &mut n;
        entflechten(p, d, |alt| {
            her.push(her[alt]);
            ganz[alt] = false;
            ganz.push(false);
            g.beruehrt += 1;
        });
        gegenpaare_weg(&mut n, &mut g);
    }
    nach_aussen(&mut n, &mut g);
    if !g.etwas() || n.d.is_empty() {
        return None;
    }
    // Unbenutzte Ecken weglassen, Farben mitnehmen
    let mut nummer = vec![u32::MAX; n.p.len()];
    let mut positionen = Vec::new();
    for e in n.d.iter_mut().flatten() {
        let alt = *e as usize;
        if nummer[alt] == u32::MAX {
            nummer[alt] = positionen.len() as u32;
            positionen.push(t.positionen.get(alt).copied().unwrap_or_else(|| n.p[alt].map(|x| x as f32)));
        }
        *e = nummer[alt];
    }
    let teil = Teil {
        positionen,
        filament: n.her.iter().map(|&h| t.filament.get(h as usize).copied().unwrap_or(t.grund)).collect(),
        bemalung: if t.bemalung.len() == zahl { n.her.iter().zip(&n.ganz).map(|(&h, &g)| t.bemalung[h as usize].clone().filter(|b| g || b.len() <= 1)).collect() } else { Vec::new() },
        scanfarben: if t.scanfarben.len() == zahl { n.her.iter().map(|&h| t.scanfarben[h as usize]).collect() } else { Vec::new() },
        dreiecke: n.d,
        ..t.clone()
    };
    Some((teil, g))
}

/// So nah beieinander gelten zwei Ecken als eine (mm)
fn naehe(p: &[V]) -> f64 {
    let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
    for q in p {
        for k in 0..3 {
            lo[k] = lo[k].min(q[k]);
            hi[k] = hi[k].max(q[k]);
        }
    }
    (laenge(sub(hi, lo)) * 5e-5).clamp(1e-6, 0.02)
}

fn fach(p: V, h: f64) -> [i64; 3] {
    p.map(|x| (x / h).floor() as i64)
}

/// Legt Ecken an offenen Kanten zusammen, die praktisch am selben Platz liegen.
fn ecken_zusammenlegen(n: &mut Netz, g: &mut Geheilt) {
    let eps = naehe(&n.p);
    let mut rand: Vec<u32> = n.unpaarig().into_iter().flat_map(|(a, b)| [a, b]).collect();
    rand.sort_unstable();
    rand.dedup();
    let mut ziel: Vec<u32> = (0..n.p.len() as u32).collect();
    let mut raster: HashMap<[i64; 3], Vec<u32>> = HashMap::with_capacity(rand.len());
    let mut zahl = 0;
    for &i in &rand {
        let f = fach(n.p[i as usize], eps);
        let mut naechste: Option<(f64, u32)> = None;
        for x in -1..=1 {
            for y in -1..=1 {
                for z in -1..=1 {
                    for &j in raster.get(&[f[0] + x, f[1] + y, f[2] + z]).into_iter().flatten() {
                        let a = laenge(sub(n.p[i as usize], n.p[j as usize]));
                        if a <= eps && naechste.is_none_or(|(b, _)| a < b) {
                            naechste = Some((a, j));
                        }
                    }
                }
            }
        }
        match naechste {
            Some((_, j)) => {
                ziel[i as usize] = j;
                zahl += 1;
            }
            None => raster.entry(f).or_default().push(i),
        }
    }
    if zahl == 0 {
        return;
    }
    let d: Vec<[u32; 3]> = n.d.iter().map(|t| t.map(|i| ziel[i as usize])).collect();
    let heil: Vec<[u32; 3]> = d.iter().copied().filter(|t| t[0] != t[1] && t[1] != t[2] && t[0] != t[2]).collect();
    if !heil.is_empty() && offene_kanten(&heil) < offene_kanten(&n.d) {
        n.d = d;
        let alt = n.d.clone();
        n.behalten(|i| alt[i][0] != alt[i][1] && alt[i][1] != alt[i][2] && alt[i][0] != alt[i][2]);
        g.ecken += zahl;
    }
}

/// Dreiecke, die mehrfach mit denselben Ecken dastehen: eines bleibt.
fn doppelte_weg(n: &mut Netz, g: &mut Geheilt) {
    let schluessel = |t: [u32; 3]| { let mut s = t; s.sort_unstable(); s };
    let mut liste: Vec<([u32; 3], u32)> = n.d.iter().enumerate().map(|(i, &t)| (schluessel(t), i as u32)).collect();
    liste.sort_unstable();
    let mut weg = vec![false; n.d.len()];
    for w in liste.chunk_by(|a, b| a.0 == b.0).filter(|w| w.len() > 1) {
        for x in &w[1..] {
            weg[x.1 as usize] = true;
        }
    }
    let ohne: Vec<[u32; 3]> = n.d.iter().zip(&weg).filter(|x| !x.1).map(|x| *x.0).collect();
    if offene_kanten(&ohne) < offene_kanten(&n.d) {
        g.doppelt += n.behalten(|i| !weg[i]);
    }
}

/// Zwei Dreiecke mit denselben Ecken, Rücken an Rücken: eine Falte ohne Dicke. Beide weg, die Kanten
/// gehen danach genau auf. Bliebe das Paar, würde es sich beim Verfeinern übers ganze Netz vermehren.
fn gegenpaare_weg(n: &mut Netz, g: &mut Geheilt) {
    let mut liste: Vec<([u32; 3], bool, u32)> = n.d.iter().enumerate().map(|(i, &t)| {
        let mut s = t;
        s.sort_unstable();
        let rechts = [[s[0], s[1], s[2]], [s[1], s[2], s[0]], [s[2], s[0], s[1]]].contains(&t);
        (s, rechts, i as u32)
    }).collect();
    liste.sort_unstable();
    let mut weg = vec![false; n.d.len()];
    for w in liste.chunk_by(|a, b| a.0 == b.0).filter(|w| w.len() > 1) {
        let links = w.partition_point(|x| !x.1);
        for i in 0..links.min(w.len() - links) {
            weg[w[i].2 as usize] = true;
            weg[w[links + i].2 as usize] = true;
        }
    }
    // Ein Blatt, das nur aus solchen Paaren besteht, ist das ganze Teil: dann nichts tun
    if weg.contains(&true) && weg.contains(&false) {
        g.doppelt += n.behalten(|i| !weg[i]);
    }
}

/// Dreiecke, die an einer sonst vollen Kante hängen und selbst freie Kanten haben, und lose
/// flache Blätter neben oder in einem dichten Körper.
fn fahnen_weg(n: &mut Netz, g: &mut Geheilt) {
    for _ in 0..200 {
        let k = n.kanten();
        let (mut frei, mut voll) = (vec![false; n.d.len()], vec![false; n.d.len()]);
        for w in k.chunk_by(|a, b| a.0 == b.0) {
            for x in w {
                frei[x.1 as usize] |= w.len() == 1;
                voll[x.1 as usize] |= w.len() > 2;
            }
        }
        let weg = n.behalten(|i| !(frei[i] && voll[i]));
        g.fahnen += weg;
        if weg == 0 {
            break;
        }
    }
    let (gruppe, zahl) = alle_gruppen(&n.d);
    if zahl < 2 {
        return;
    }
    let mut frei = vec![false; zahl as usize];
    for w in n.kanten().chunk_by(|a, b| a.0 == b.0).filter(|w| w.len() == 1) {
        frei[gruppe[w[0].1 as usize] as usize] = true;
    }
    if frei.iter().all(|&f| f) {
        return; // kein dichter Körper dabei: nichts ist nebensächlich
    }
    let eps = naehe(&n.p);
    let mut ebene: Vec<Option<(V, V)>> = vec![None; zahl as usize];
    let mut flach = frei;
    for (i, t) in n.d.iter().enumerate() {
        let gr = gruppe[i] as usize;
        if !flach[gr] {
            continue;
        }
        let q = t.map(|e| n.p[e as usize]);
        let nn = kreuz(sub(q[1], q[0]), sub(q[2], q[0]));
        if ebene[gr].is_none() && laenge(nn) > eps * eps {
            ebene[gr] = Some((q[0], einheit(nn)));
        }
    }
    for (i, t) in n.d.iter().enumerate() {
        let gr = gruppe[i] as usize;
        if let Some((o, nn)) = ebene[gr] {
            flach[gr] &= t.iter().all(|&e| dot(sub(n.p[e as usize], o), nn).abs() < eps * 4.0);
        }
    }
    g.fahnen += n.behalten(|i| !flach[gruppe[i] as usize]);
}

/// Liegt eine Ecke des Randes mitten auf einer offenen Kante, wird das Dreieck dort geteilt.
fn kanten_teilen(n: &mut Netz, g: &mut Geheilt) {
    let eps = naehe(&n.p);
    for _ in 0..12 {
        let offen: Vec<(u32, u32)> = n.kanten().chunk_by(|a, b| a.0 == b.0).filter(|w| w.len() == 1).map(|w| w[0].0).collect();
        // Bei sehr löchrigen Netzen (Scans) lohnt die Suche nicht
        if offen.is_empty() || offen.len() > 20_000 {
            return;
        }
        let mut ecken: Vec<u32> = offen.iter().flat_map(|&(a, b)| [a, b]).collect();
        ecken.sort_unstable();
        ecken.dedup();
        // Ecken nach x sortiert, je Kante nur der Ausschnitt dazwischen
        ecken.sort_by(|&a, &b| n.p[a as usize][0].total_cmp(&n.p[b as usize][0]));
        let xs: Vec<f64> = ecken.iter().map(|&e| n.p[e as usize][0]).collect();
        let mut teiler: HashMap<(u32, u32), u32> = HashMap::new();
        for &(a, b) in &offen {
            let (pa, pb) = (n.p[a as usize], n.p[b as usize]);
            let ab = sub(pb, pa);
            let l = laenge(ab);
            if l < 4.0 * eps {
                continue;
            }
            let von = xs.partition_point(|&x| x < pa[0].min(pb[0]) - eps);
            let mut bester: Option<(f64, u32)> = None;
            for i in von..xs.len() {
                if xs[i] > pa[0].max(pb[0]) + eps {
                    break;
                }
                let e = ecken[i];
                if e == a || e == b {
                    continue;
                }
                let s = sub(n.p[e as usize], pa);
                let u = dot(s, ab) / (l * l);
                if u * l <= eps || (1.0 - u) * l <= eps || laenge(sub(s, mul(ab, u))) > eps {
                    continue;
                }
                let mitte = (u - 0.5).abs();
                if bester.is_none_or(|(m, _)| mitte < m) {
                    bester = Some((mitte, e));
                }
            }
            if let Some((_, e)) = bester {
                teiler.insert((a, b), e);
            }
        }
        let mut zahl = 0;
        for i in 0..n.d.len() {
            let t = n.d[i];
            let Some((j, e)) = (0..3).find_map(|j| teiler.get(&ungerichtet(t[j], t[(j + 1) % 3])).map(|&e| (j, e))) else { continue };
            if t.contains(&e) {
                continue;
            }
            let (a, b, c) = (t[j], t[(j + 1) % 3], t[(j + 2) % 3]);
            n.d[i] = [a, e, c];
            n.ganz[i] = false;
            n.d.push([e, b, c]);
            n.her.push(n.her[i]);
            n.ganz.push(false);
            zahl += 1;
        }
        g.kanten += zahl;
        if zahl == 0 {
            return;
        }
    }
}

/// Benachbarte Dreiecke sollen gleich herum laufen: je Stück gibt die größere Fläche die Richtung vor.
fn richtung_angleichen(n: &mut Netz, g: &mut Geheilt) {
    // Nachbarn über Kanten mit genau zwei Dreiecken; `anders` = sie laufen gegeneinander
    let mut nachbarn: Vec<[(u32, bool); 3]> = vec![[(u32::MAX, false); 3]; n.d.len()];
    let mut dazu = |x: u32, y: u32, anders: bool| {
        if let Some(platz) = nachbarn[x as usize].iter_mut().find(|q| q.0 == u32::MAX) {
            *platz = (y, anders);
        }
    };
    let mut streit = false;
    for w in n.kanten().chunk_by(|a, b| a.0 == b.0).filter(|w| w.len() == 2) {
        let anders = w[0].2 == w[1].2;
        streit |= anders;
        dazu(w[0].1, w[1].1, anders);
        dazu(w[1].1, w[0].1, anders);
    }
    if !streit {
        return;
    }
    let vorher = offene_kanten(&n.d);
    let flaeche = |t: [u32; 3]| { let q = t.map(|e| n.p[e as usize]); laenge(kreuz(sub(q[1], q[0]), sub(q[2], q[0]))) };
    let mut seite: Vec<u8> = vec![2; n.d.len()];
    let mut wenden: Vec<usize> = Vec::new();
    for s in 0..n.d.len() {
        if seite[s] != 2 {
            continue;
        }
        seite[s] = 0;
        let mut liste = vec![s];
        let mut summe = [0.0; 2];
        let mut i = 0;
        while i < liste.len() {
            let x = liste[i];
            i += 1;
            summe[seite[x] as usize] += flaeche(n.d[x]);
            for &(y, anders) in &nachbarn[x] {
                if y != u32::MAX && seite[y as usize] == 2 {
                    seite[y as usize] = seite[x] ^ anders as u8;
                    liste.push(y as usize);
                }
            }
        }
        let falsch = if summe[0] >= summe[1] { 1 } else { 0 };
        wenden.extend(liste.into_iter().filter(|&x| seite[x] == falsch));
    }
    let mut d = n.d.clone();
    for &i in &wenden {
        d[i].swap(1, 2);
    }
    if offene_kanten(&d) < vorher {
        for &i in &wenden {
            n.drehen(i);
        }
        g.verdreht += wenden.len();
    }
}

/// Zeigt das größte Stück nach innen, wird alles umgedreht (Hohlräume bleiben so Hohlräume).
fn nach_aussen(n: &mut Netz, g: &mut Geheilt) {
    if n.d.is_empty() {
        return;
    }
    let (gruppe, zahl) = alle_gruppen(&n.d);
    // Rauminhalt gegen die Mitte statt gegen den Nullpunkt, damit er auch bei Löchern etwas aussagt
    let mitte = mul(n.p.iter().fold([0.0; 3], |a, &b| add(a, b)), 1.0 / n.p.len() as f64);
    let (mut inhalt, mut fl) = (vec![0.0; zahl as usize], vec![0.0; zahl as usize]);
    for (i, t) in n.d.iter().enumerate() {
        let q = t.map(|e| sub(n.p[e as usize], mitte));
        inhalt[gruppe[i] as usize] += dot(q[0], kreuz(q[1], q[2])) / 6.0;
        fl[gruppe[i] as usize] += laenge(kreuz(sub(q[1], q[0]), sub(q[2], q[0]))) / 2.0;
    }
    // Länge des offenen Randes: Eine Fläche mit viel Rand (Tisch unter dem Scan) hat kein Innen
    let mut rand = vec![0.0; zahl as usize];
    for w in n.kanten().chunk_by(|a, b| a.0 == b.0).filter(|w| w.len() == 1) {
        let (a, b) = w[0].0;
        rand[gruppe[w[0].1 as usize] as usize] += laenge(sub(n.p[a as usize], n.p[b as usize]));
    }
    let gross = (0..zahl as usize).max_by(|&a, &b| fl[a].total_cmp(&fl[b])).unwrap_or(0);
    // Klar negativ: eine Kugel hätte F^1,5 / 10,6. Offene, fast ebene Flächen haben keine Richtung.
    if rand[gross] * rand[gross] < fl[gross] && inhalt[gross] < -1e-3 * fl[gross].powf(1.5) {
        for i in 0..n.d.len() {
            n.drehen(i);
        }
        g.verdreht += n.d.len();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::verfeinern::tests::quader;

    fn dicht(t: &Teil) -> bool {
        let p: Vec<V> = t.positionen.iter().map(|q| q.map(f64::from)).collect();
        offene_kanten(&t.dreiecke) == 0 && (volumen(&p, &t.dreiecke) - 6000.0).abs() < 1.0
    }

    fn pruefen(t: &Teil) -> Geheilt {
        let (neu, g) = heilen(t, true).expect("etwas zu tun");
        assert!(dicht(&neu), "{g:?}");
        assert_eq!(neu.filament.len(), neu.dreiecke.len());
        g
    }

    #[test]
    fn falte_ohne_dicke_verschwindet() {
        // Quader, auf dessen Kante a-b ein Dreieck Rücken an Rücken steckt: an a-b hängen vier Flächen
        let mut t = quader([10., 20., 30.]);
        let [a, b, _] = t.dreiecke[0];
        let c = t.positionen.len() as u32;
        t.positionen.push([30., 30., 30.]);
        t.dreiecke.extend([[a, b, c], [b, a, c]]);
        t.filament.extend([1, 1]);
        if !t.bemalung.is_empty() { t.bemalung.extend([None, None]); }
        pruefen(&t);
    }

    #[test]
    fn heiles_bleibt_unberuehrt() {
        assert!(heilen(&quader([10., 20., 30.]), true).is_none());
    }

    #[test]
    fn lose_ecken() {
        let q = quader([10., 20., 30.]);
        let mut t = Teil { positionen: vec![], dreiecke: vec![], ..q.clone() };
        for (i, d) in q.dreiecke.iter().enumerate() {
            let b = t.positionen.len() as u32;
            t.positionen.extend(d.map(|e| q.positionen[e as usize].map(|x| x + (i % 3) as f32 * 1e-4)));
            t.dreiecke.push([b, b + 1, b + 2]);
        }
        assert!(pruefen(&t).ecken > 0);
    }

    #[test]
    fn verdreht_doppelt_und_fahne() {
        let mut t = quader([10., 20., 30.]);
        t.dreiecke[3].swap(0, 1);
        t.dreiecke[7].swap(0, 1);
        t.dreiecke.push(t.dreiecke[5]);
        t.positionen.push([20., 20., 20.]);
        let e = t.positionen.len() as u32 - 1;
        let d = t.dreiecke[0];
        t.dreiecke.push([d[0], d[1], e]);
        t.filament = vec![1; t.dreiecke.len()];
        t.bemalung = vec![];
        let g = pruefen(&t);
        assert_eq!((g.verdreht, g.doppelt, g.fahnen), (2, 1, 1));
    }

    #[test]
    fn alles_innen_nach_aussen() {
        let mut t = quader([10., 20., 30.]);
        for d in t.dreiecke.iter_mut() {
            d.swap(0, 1);
        }
        pruefen(&t);
    }

    #[test]
    fn kante_nur_auf_einer_seite_geteilt() {
        let mut t = quader([10., 20., 30.]);
        let d = t.dreiecke[0];
        let (a, b) = (t.positionen[d[0] as usize], t.positionen[d[1] as usize]);
        t.positionen.push([0, 1, 2].map(|k| (a[k] + b[k]) / 2.));
        let m = t.positionen.len() as u32 - 1;
        t.dreiecke[0] = [d[0], m, d[2]];
        t.dreiecke.push([m, d[1], d[2]]);
        t.filament.push(1);
        t.bemalung = vec![];
        assert_eq!(pruefen(&t).kanten, 1);
    }

    #[test]
    fn echtes_loch_bleibt() {
        let mut t = quader([10., 20., 30.]);
        t.dreiecke.pop();
        t.filament.pop();
        t.bemalung = vec![];
        assert!(heilen(&t, true).is_none());
    }
}
