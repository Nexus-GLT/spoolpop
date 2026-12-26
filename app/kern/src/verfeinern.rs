//! Macht aus der Bemalung echte Dreiecke.
//!
//! Bambu speichert feine Bemalung als Baum je Dreieck (siehe [`crate::bemalung`]).
//! Zum Teilen braucht es aber ein Netz, in dem jede Farbgrenze auf echten Kanten
//! liegt. Hier wird jeder Baum in seine Blätter zerlegt. Weil benachbarte Dreiecke
//! unabhängig unterteilt sind, liegen danach Punkte mitten auf fremden Kanten
//! („T-Stellen“). Die werden aufgelöst, indem das betroffene Dreieck an diesen
//! Punkten weiter zerlegt wird. Ergebnis: ein Netz ohne Ritzen, jedes Dreieck
//! hat genau eine Farbe.
//!
//! Gerechnet wird mit Schwerpunktkoordinaten als ganzen Zahlen (Vielfache von 2^-40),
//! damit gleiche Punkte auf beiden Seiten einer Kante exakt gleich erkannt werden.

use std::collections::HashMap;

use crate::bemalung::Bits;
use crate::teilen::{dot, einheit, kreuz, sub};
use crate::Teil;

/// Nenner der ganzzahligen Schwerpunktkoordinaten
pub const S: i64 = 1 << 40;
const MAX_TIEFE: u32 = 40;

/// Ein Blatt eines Bemalungsbaums: Ecken als Schwerpunktkoordinaten (Summe S) in
/// der Eckenreihenfolge des Baums, dazu der Zustand (0 = Filament des Teils).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Blatt {
    pub w: [[i64; 3]; 3],
    pub zustand: u8,
}

fn mitte(a: [i64; 3], b: [i64; 3]) -> [i64; 3] {
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
}

/// Ecken der Kinder in geometrischer Reihenfolge (wie `kinderEcken` in baum.ts)
fn kinder_ecken(s: usize, b: usize, e: [[i64; 3]; 3]) -> Vec<[[i64; 3]; 3]> {
    let r0 = e[b % 3];
    let r1 = e[(b + 1) % 3];
    let r2 = e[(b + 2) % 3];
    match s {
        1 => {
            let m = mitte(r1, r2);
            vec![[r0, r1, m], [m, r2, r0]]
        }
        2 => {
            let a = mitte(r0, r1);
            let c = mitte(r2, r0);
            vec![[r0, a, c], [a, r1, c], [r1, r2, c]]
        }
        _ => {
            let a = mitte(r0, r1);
            let m = mitte(r1, r2);
            let c = mitte(r2, r0);
            vec![[r0, a, c], [a, r1, m], [m, r2, c], [a, m, c]]
        }
    }
}

fn blaetter_lesen(bits: &mut Bits, e: [[i64; 3]; 3], tiefe: u32, aus: &mut Vec<Blatt>) -> Option<()> {
    if tiefe > MAX_TIEFE {
        return None;
    }
    let s = bits.zahl(2)?;
    if s == 0 {
        let mut z = bits.zahl(2)?;
        if z == 3 {
            z = 3 + bits.zahl(4)?;
        }
        aus.push(Blatt { w: e, zustand: z as u8 });
        return Some(());
    }
    let b = bits.zahl(2)?;
    let kinder = kinder_ecken(s, b, e);
    // Im Text kommt das letzte Kind zuerst
    let start = aus.len();
    let mut gruppen: Vec<(usize, usize)> = Vec::with_capacity(kinder.len());
    for k in kinder.iter().rev() {
        let von = aus.len();
        blaetter_lesen(bits, *k, tiefe + 1, aus)?;
        gruppen.push((von, aus.len()));
    }
    // Blätter wieder in geometrische Reihenfolge bringen (wie die Oberfläche zählt)
    let mut geordnet = Vec::with_capacity(aus.len() - start);
    for &(von, bis) in gruppen.iter().rev() {
        geordnet.extend_from_slice(&aus[von..bis]);
    }
    aus.truncate(start);
    aus.extend(geordnet);
    Some(())
}

/// Alle Blätter eines Bemalungstextes. `None` bei unlesbarem Text.
pub fn blaetter(text: &str) -> Option<Vec<Blatt>> {
    let text = text.trim();
    let ecken = [[S, 0, 0], [0, S, 0], [0, 0, S]];
    if text.is_empty() {
        return Some(vec![Blatt { w: ecken, zustand: 0 }]);
    }
    let mut bits = Bits::neu(text);
    let mut aus = Vec::new();
    blaetter_lesen(&mut bits, ecken, 0, &mut aus)?;
    Some(aus)
}

/// Dreiecksnetz mit einer Farbe je Dreieck.
#[derive(Debug, Clone, Default)]
pub struct Netz {
    pub punkte: Vec<[f64; 3]>,
    pub dreiecke: Vec<[u32; 3]>,
    /// Filament je Dreieck, 1-basiert
    pub farbe: Vec<u8>,
    /// Ursprung je Dreieck: (Dreieck im Teil, Blatt-Nummer in Baum-Reihenfolge)
    pub herkunft: Vec<(u32, u32)>,
}

impl Netz {
    /// Eingeschlossenes Volumen (mm³, positiv bei nach außen zeigenden Dreiecken)
    pub fn volumen(&self) -> f64 {
        volumen(&self.punkte, &self.dreiecke)
    }

    /// Zahl der Kanten, die nicht genau ein Gegenstück haben (0 = dicht)
    pub fn offene_kanten(&self) -> usize {
        offene_kanten(&self.dreiecke)
    }
}

/// Eingeschlossenes Volumen eines geschlossenen Netzes
pub fn volumen(p: &[[f64; 3]], dreiecke: &[[u32; 3]]) -> f64 {
    dreiecke
        .iter()
        .map(|t| {
            let (a, b, c) = (p[t[0] as usize], p[t[1] as usize], p[t[2] as usize]);
            (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6.0
        })
        .sum()
}

/// Gerichtete Kanten ohne genau ein Gegenstück (0 = geschlossen und sauber verbunden).
/// Sortiert statt Tabelle: bei Millionen Dreiecken (Zwerg) viel schneller.
pub fn offene_kanten(dreiecke: &[[u32; 3]]) -> usize {
    // Schlüssel: kleinere Ecke, größere Ecke, Richtung (1 Bit)
    let mut k: Vec<u64> = Vec::with_capacity(dreiecke.len() * 3);
    for t in dreiecke {
        for j in 0..3 {
            let (a, b) = (t[j], t[(j + 1) % 3]);
            let (lo, hi, r) = if a <= b { (a, b, 0) } else { (b, a, 1) };
            k.push(((lo as u64) << 33) | ((hi as u64) << 1) | r);
        }
    }
    k.sort_unstable();
    let mut offen = 0;
    let mut i = 0;
    while i < k.len() {
        let schl = k[i] >> 1;
        let mut zahl = [0usize; 2];
        let mut j = i;
        while j < k.len() && k[j] >> 1 == schl {
            zahl[(k[j] & 1) as usize] += 1;
            j += 1;
        }
        if zahl != [1, 1] {
            offen += (zahl[0] > 0) as usize + (zahl[1] > 0) as usize;
        }
        i = j;
    }
    offen
}

/// Trennt Stellen, an denen sich mehr als zwei Flächen eine Kante teilen (zwei Körper, die sich
/// nur an einer Kante berühren, oder ein Deckel, dessen Kante auf einer Netzkante liegt). Dicht ist
/// so ein Netz, aber jede Suche nach dem Nachbarn greift dort ins Leere. Jedes weitere Paar bekommt
/// einen eigenen Punkt in der Kantenmitte; die Form bleibt genau gleich. Zusammen gehören die zwei
/// Flächen, zwischen denen Material liegt. Kanten mit ungleich vielen Hin- und Rückrichtungen
/// (Löcher, innere Wände) bleiben, wie sie sind.
///
/// `geteilt(alt)` wird für jedes neue Dreieck aufgerufen: es übernimmt Farbe usw. von `alt`.
pub(crate) fn entflechten(punkte: &mut Vec<[f64; 3]>, dreiecke: &mut Vec<[u32; 3]>, mut geteilt: impl FnMut(usize)) -> bool {
    let mut etwas = false;
    // Ein Dreieck wird je Durchgang nur einmal geteilt, deshalb mehrere Durchgänge
    for _ in 0..64 {
        let mut k: Vec<(u64, u32)> = Vec::with_capacity(dreiecke.len() * 3);
        for (i, t) in dreiecke.iter().enumerate() {
            for j in 0..3 {
                let (a, b) = (t[j], t[(j + 1) % 3]);
                k.push(((a.min(b) as u64) << 32 | a.max(b) as u64, i as u32));
            }
        }
        k.sort_unstable();
        let mut angefasst: std::collections::HashSet<u32> = std::collections::HashSet::new();
        let mut i = 0;
        while i < k.len() {
            let mut j = i + 1;
            while j < k.len() && k[j].0 == k[i].0 {
                j += 1;
            }
            let gruppe = &k[i..j];
            i = j;
            if gruppe.len() < 4 || gruppe.len() % 2 == 1 {
                continue;
            }
            let (a, b) = ((gruppe[0].0 >> 32) as u32, gruppe[0].0 as u32);
            let (pa, pb) = (punkte[a as usize], punkte[b as usize]);
            let achse = einheit(sub(pb, pa));
            let hilfe = if achse[0].abs() < 0.6 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
            let u = einheit(kreuz(achse, hilfe));
            let v = kreuz(achse, u);
            // Winkel des Dreiecks um die Kante, getrennt nach Richtung
            let (mut hin, mut rueck): (Vec<(f64, u32)>, Vec<(f64, u32)>) = (Vec::new(), Vec::new());
            for &(_, t) in gruppe {
                let d = dreiecke[t as usize];
                let l = (0..3).find(|&l| d[l] != a && d[l] != b).unwrap_or(0);
                let w = sub(punkte[d[l] as usize], pa);
                let winkel = dot(w, v).atan2(dot(w, u));
                if d[(l + 1) % 3] == a { hin.push((winkel, t)) } else { rueck.push((winkel, t)) }
            }
            if hin.len() != rueck.len() {
                continue;
            }
            hin.sort_by(|x, y| x.0.total_cmp(&y.0));
            for (nr, &(w, t)) in hin.iter().enumerate() {
                let ab = |x: f64| (w - x).rem_euclid(std::f64::consts::TAU);
                let naechstes = (0..rueck.len()).min_by(|&x, &y| ab(rueck[x].0).total_cmp(&ab(rueck[y].0))).unwrap();
                let (_, s) = rueck.swap_remove(naechstes);
                if nr == 0 {
                    continue; // ein Paar behält die Kante
                }
                if angefasst.contains(&t) || angefasst.contains(&s) || t == s {
                    continue; // nächster Durchgang
                }
                // Rücken an Rücken: Geteilt hingen beide gleich wieder an einer gemeinsamen Kante
                let gegenueber = |x: u32| dreiecke[x as usize].into_iter().find(|&e| e != a && e != b);
                if gegenueber(t) == gegenueber(s) {
                    continue;
                }
                angefasst.extend([t, s]);
                let m = punkte.len() as u32;
                punkte.push([0, 1, 2].map(|k| (pa[k] + pb[k]) / 2.0));
                for x in [t, s] {
                    let d = dreiecke[x as usize];
                    dreiecke[x as usize] = d.map(|e| if e == b { m } else { e });
                    dreiecke.push(d.map(|e| if e == a { m } else { e }));
                    geteilt(x as usize);
                }
            }
        }
        if angefasst.is_empty() {
            break;
        }
        etwas = true;
    }
    etwas
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Schluessel {
    Ecke(u32),
    /// Punkt auf der Kante (lo, hi): Anteil von hi in Vielfachen von 1/S
    Kante(u32, u32, i64),
    Innen(u32, i64, i64),
    /// Zusätzlicher Mittelpunkt (laufende Nummer)
    Neu(u32),
}

struct Aufbau<'a> {
    teil: &'a Teil,
    /// Punktnummer im Teil (derzeit unverändert)
    gleich: Vec<u32>,
    netz: Netz,
    nummer: HashMap<Schluessel, u32>,
    neue: u32,
}

impl Aufbau<'_> {
    fn pos(&self, i: u32) -> [f64; 3] {
        let p = self.teil.positionen[i as usize];
        [p[0] as f64, p[1] as f64, p[2] as f64]
    }

    fn punkt(&mut self, k: Schluessel, ecken: [u32; 3], w: [i64; 3]) -> u32 {
        if let Some(&n) = self.nummer.get(&k) {
            return n;
        }
        let p = match k {
            Schluessel::Ecke(i) => self.pos(i),
            Schluessel::Kante(lo, hi, t) => {
                let a = self.pos(lo);
                let b = self.pos(hi);
                let f = t as f64 / S as f64;
                [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
            }
            _ => {
                let q = [self.pos(ecken[0]), self.pos(ecken[1]), self.pos(ecken[2])];
                let f = [w[0] as f64 / S as f64, w[1] as f64 / S as f64, w[2] as f64 / S as f64];
                std::array::from_fn(|k| q[0][k] * f[0] + q[1][k] * f[1] + q[2][k] * f[2])
            }
        };
        let n = self.netz.punkte.len() as u32;
        self.netz.punkte.push(p);
        self.nummer.insert(k, n);
        n
    }

    fn neuer_punkt(&mut self, p: [f64; 3]) -> u32 {
        self.neue += 1;
        let n = self.netz.punkte.len() as u32;
        self.netz.punkte.push(p);
        self.nummer.insert(Schluessel::Neu(self.neue), n);
        n
    }
}

/// Schlüssel eines Punkts mit Schwerpunktkoordinaten `w` im Dreieck mit den Ecken `e`
fn schluessel(d: u32, e: [u32; 3], w: [i64; 3]) -> Schluessel {
    let nullen = w.iter().filter(|&&x| x == 0).count();
    if nullen >= 2 {
        let k = (0..3).find(|&k| w[k] != 0).unwrap_or(0);
        return Schluessel::Ecke(e[k]);
    }
    if nullen == 1 {
        let k = (0..3).find(|&k| w[k] == 0).unwrap();
        let (i, j) = ((k + 1) % 3, (k + 2) % 3);
        let (lo, hi, t) = if e[i] < e[j] { (e[i], e[j], w[j]) } else { (e[j], e[i], w[i]) };
        return Schluessel::Kante(lo, hi, t);
    }
    Schluessel::Innen(d, w[1], w[2])
}

fn ggt(mut a: i64, mut b: i64) -> i64 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a.abs()
}

/// Gerade durch zwei Punkte in der (w1, w2)-Ebene: (Richtung, Abstand) eindeutig gekürzt
fn gerade(a: [i64; 3], b: [i64; 3]) -> Option<(i64, i64, i128)> {
    let (mut dx, mut dy) = (b[1] - a[1], b[2] - a[2]);
    let g = ggt(dx, dy);
    if g == 0 {
        return None;
    }
    dx /= g;
    dy /= g;
    if dx < 0 || (dx == 0 && dy < 0) {
        dx = -dx;
        dy = -dy;
    }
    let c = dy as i128 * a[1] as i128 - dx as i128 * a[2] as i128;
    Some((dx, dy, c))
}

/// Lage eines Punkts entlang einer Geraden
fn entlang(dx: i64, dy: i64, p: [i64; 3]) -> i128 {
    dx as i128 * p[1] as i128 + dy as i128 * p[2] as i128
}

/// Ein Vieleck aus drei Ecken und Zwischenpunkten auf den Seiten in Dreiecke zerlegen.
/// `seiten[k]` liegt auf der Seite von Ecke k nach Ecke k+1, in Laufrichtung.
fn zerlegen(a: &mut Aufbau, ecken: [u32; 3], seiten: [Vec<u32>; 3], aus: &mut Vec<[u32; 3]>) {
    let belegt: Vec<usize> = (0..3).filter(|&k| !seiten[k].is_empty()).collect();
    match belegt.len() {
        0 => aus.push(ecken),
        1 => {
            // Fächer von der gegenüberliegenden Ecke
            let k = belegt[0];
            let spitze = ecken[(k + 2) % 3];
            let mut kette = vec![ecken[k]];
            kette.extend(&seiten[k]);
            kette.push(ecken[(k + 1) % 3]);
            for w in kette.windows(2) {
                aus.push([w[0], w[1], spitze]);
            }
        }
        _ => {
            // Fächer vom Schwerpunkt
            let p: Vec<[f64; 3]> = ecken.iter().map(|&i| a.netz.punkte[i as usize]).collect();
            let m = std::array::from_fn(|k| (p[0][k] + p[1][k] + p[2][k]) / 3.0);
            let mitte = a.neuer_punkt(m);
            let mut ring = Vec::new();
            for k in 0..3 {
                ring.push(ecken[k]);
                ring.extend(&seiten[k]);
            }
            for i in 0..ring.len() {
                aus.push([ring[i], ring[(i + 1) % ring.len()], mitte]);
            }
        }
    }
}

/// Zerlegt ein Teil in ein Netz mit einer Farbe je Dreieck (Bemalung als echte Dreiecke).
/// Ungeteilte Dreiecke bleiben ganz, solange keine fremden Punkte auf ihren Kanten liegen.
pub fn verfeinern(teil: &Teil) -> Netz {
    // Punktnummern so übernehmen, wie sie sind: Verschweißen gleicher Koordinaten würde
    // Netze verderben, die sich absichtlich nur in einem Punkt berühren (STL schweißt schon beim Lesen).
    let gleich: Vec<u32> = (0..teil.positionen.len() as u32).collect();
    let mut a = Aufbau { teil, gleich, netz: Netz::default(), nummer: HashMap::new(), neue: 0 };

    // 1. Blätter je Dreieck (ungeteilte: ein Blatt mit den Ecken in Netz-Reihenfolge)
    struct Wurzel {
        ecken: [u32; 3],
        blaetter: Vec<Blatt>,
        /// Baum bezieht sich auf die Ecken 1, 3, 2
        gespiegelt: bool,
        farbe: u8,
    }
    let mut wurzeln: Vec<Option<Wurzel>> = Vec::with_capacity(teil.dreiecke.len());
    for (d, tri) in teil.dreiecke.iter().enumerate() {
        let g = [a.gleich[tri[0] as usize], a.gleich[tri[1] as usize], a.gleich[tri[2] as usize]];
        if g[0] == g[1] || g[1] == g[2] || g[0] == g[2] {
            wurzeln.push(None);
            continue;
        }
        let farbe = teil.filament.get(d).copied().unwrap_or(teil.grund);
        let baum = teil
            .bemalung
            .get(d)
            .and_then(|b| b.as_deref())
            .filter(|t| t.len() > 1)
            .and_then(blaetter)
            .filter(|b| b.len() > 1);
        let w = match baum {
            Some(blaetter) => {
                let ecken = if teil.bemalung_gespiegelt { [g[0], g[2], g[1]] } else { g };
                Wurzel { ecken, blaetter, gespiegelt: teil.bemalung_gespiegelt, farbe }
            }
            None => Wurzel { ecken: g, blaetter: vec![Blatt { w: [[S, 0, 0], [0, S, 0], [0, 0, S]], zustand: farbe }], gespiegelt: false, farbe },
        };
        wurzeln.push(Some(w));
    }
    let filament_von = |w: &Wurzel, b: &Blatt| -> u8 {
        if w.blaetter.len() == 1 {
            w.farbe
        } else if b.zustand == 0 {
            teil.grund
        } else {
            b.zustand
        }
    };

    // 2. Alle Punkte auf Netzkanten sammeln (für die T-Stellen)
    let mut auf_kante: HashMap<(u32, u32), Vec<i64>> = HashMap::new();
    for (d, w) in wurzeln.iter().enumerate() {
        let Some(w) = w else { continue };
        for b in &w.blaetter {
            for c in b.w {
                if let Schluessel::Kante(lo, hi, t) = schluessel(d as u32, w.ecken, c) {
                    auf_kante.entry((lo, hi)).or_default().push(t);
                }
            }
        }
    }
    for v in auf_kante.values_mut() {
        v.sort_unstable();
        v.dedup();
    }

    // 3. Je Dreieck: Blätter mit allen Zwischenpunkten zerlegen
    let mut aus: Vec<[u32; 3]> = Vec::new();
    for (d, w) in wurzeln.iter().enumerate() {
        let Some(w) = w else { continue };
        let d32 = d as u32;
        // Punkte auf inneren Geraden dieses Dreiecks
        let mut innen: HashMap<(i64, i64, i128), Vec<(i128, [i64; 3])>> = HashMap::new();
        if w.blaetter.len() > 1 {
            for b in &w.blaetter {
                for k in 0..3 {
                    let (p, q) = (b.w[k], b.w[(k + 1) % 3]);
                    if (0..3).any(|j| p[j] == 0 && q[j] == 0) {
                        continue; // liegt auf einer Netzkante
                    }
                    if let Some((dx, dy, c)) = gerade(p, q) {
                        let g = innen.entry((dx, dy, c)).or_default();
                        g.push((entlang(dx, dy, p), p));
                        g.push((entlang(dx, dy, q), q));
                    }
                }
            }
            for v in innen.values_mut() {
                v.sort_unstable_by_key(|x| x.0);
                v.dedup_by_key(|x| x.0);
            }
        }
        for (nr, b) in w.blaetter.iter().enumerate() {
            let ecken: [u32; 3] = std::array::from_fn(|k| {
                let s = schluessel(d32, w.ecken, b.w[k]);
                a.punkt(s, w.ecken, b.w[k])
            });
            let seiten: [Vec<u32>; 3] = std::array::from_fn(|k| {
                let (p, q) = (b.w[k], b.w[(k + 1) % 3]);
                if let Some(j) = (0..3).find(|&j| p[j] == 0 && q[j] == 0) {
                    // Auf der Netzkante gegenüber Ecke j
                    let (i1, i2) = ((j + 1) % 3, (j + 2) % 3);
                    let (e1, e2) = (w.ecken[i1], w.ecken[i2]);
                    let (lo, hi) = if e1 < e2 { (e1, e2) } else { (e2, e1) };
                    let t_von = |x: [i64; 3]| if e1 < e2 { x[i2] } else { x[i1] };
                    let (tp, tq) = (t_von(p), t_von(q));
                    let Some(liste) = auf_kante.get(&(lo, hi)) else { return Vec::new() };
                    let (u, o) = (tp.min(tq), tp.max(tq));
                    let mut zw: Vec<i64> = liste.iter().copied().filter(|&t| t > u && t < o).collect();
                    if tp > tq {
                        zw.reverse();
                    }
                    zw.into_iter()
                        .map(|t| {
                            let s = Schluessel::Kante(lo, hi, t);
                            a.punkt(s, w.ecken, [0; 3])
                        })
                        .collect()
                } else if let Some((dx, dy, c)) = gerade(p, q) {
                    let (lp, lq) = (entlang(dx, dy, p), entlang(dx, dy, q));
                    let (u, o) = (lp.min(lq), lp.max(lq));
                    let Some(liste) = innen.get(&(dx, dy, c)) else { return Vec::new() };
                    let mut zw: Vec<[i64; 3]> = liste.iter().filter(|x| x.0 > u && x.0 < o).map(|x| x.1).collect();
                    if lp > lq {
                        zw.reverse();
                    }
                    zw.into_iter().map(|x| a.punkt(schluessel(d32, w.ecken, x), w.ecken, x)).collect()
                } else {
                    Vec::new()
                }
            });
            aus.clear();
            zerlegen(&mut a, ecken, seiten, &mut aus);
            let f = filament_von(w, b);
            for t in &aus {
                // Ausgefallene Dreiecke (zwei gleiche Ecken) weglassen
                if t[0] == t[1] || t[1] == t[2] || t[0] == t[2] {
                    continue;
                }
                a.netz.dreiecke.push(if w.gespiegelt { [t[0], t[2], t[1]] } else { *t });
                a.netz.farbe.push(f);
                a.netz.herkunft.push((d32, nr as u32));
            }
        }
    }
    let mut netz = a.netz;
    let (farbe, herkunft) = (&mut netz.farbe, &mut netz.herkunft);
    entflechten(&mut netz.punkte, &mut netz.dreiecke, |alt| {
        farbe.push(farbe[alt]);
        herkunft.push(herkunft[alt]);
    });
    netz
}

/// Blatt eines Baums, in dem der Punkt `punkt` (Schwerpunktkoordinaten in Baum-Reihenfolge) liegt
pub fn blatt_bei(blaetter: &[Blatt], punkt: [f64; 3]) -> usize {
    let mut beste = 0;
    let mut wert = f64::NEG_INFINITY;
    for (i, b) in blaetter.iter().enumerate() {
        // Punkt in Schwerpunktkoordinaten des Blatts (über die Ebene w1, w2)
        let q: Vec<[f64; 2]> = b.w.iter().map(|c| [c[1] as f64 / S as f64, c[2] as f64 / S as f64]).collect();
        let det = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1]);
        if det == 0.0 {
            continue;
        }
        let (px, py) = (punkt[1], punkt[2]);
        let l1 = ((px - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (py - q[0][1])) / det;
        let l2 = ((q[1][0] - q[0][0]) * (py - q[0][1]) - (px - q[0][0]) * (q[1][1] - q[0][1])) / det;
        let m = (1.0 - l1 - l2).min(l1).min(l2);
        if m > wert {
            wert = m;
            beste = i;
        }
    }
    beste
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Test-Baum zum Schreiben
    pub enum B {
        Blatt(u8),
        Teil(u8, u8, Vec<B>),
    }

    fn bits(b: &B, aus: &mut Vec<u8>) {
        let zahl = |aus: &mut Vec<u8>, n: u32, w: u32| (0..n).for_each(|i| aus.push(((w >> i) & 1) as u8));
        match b {
            B::Blatt(z) => {
                zahl(aus, 2, 0);
                if *z < 3 {
                    zahl(aus, 2, *z as u32);
                } else {
                    zahl(aus, 2, 3);
                    zahl(aus, 4, *z as u32 - 3);
                }
            }
            B::Teil(s, e, kinder) => {
                zahl(aus, 2, *s as u32);
                zahl(aus, 2, *e as u32);
                for k in kinder.iter().rev() {
                    bits(k, aus);
                }
            }
        }
    }

    /// Schreibt einen Baum im Bambu-Format (Kinder in geometrischer Reihenfolge angeben)
    pub fn schreiben(b: &B) -> String {
        let mut v = Vec::new();
        bits(b, &mut v);
        let mut t: Vec<char> = v
            .chunks(4)
            .map(|c| {
                let n = c.iter().enumerate().fold(0u32, |s, (i, &x)| s | ((x as u32) << i));
                std::char::from_digit(n, 16).unwrap().to_ascii_uppercase()
            })
            .collect();
        t.reverse();
        t.into_iter().collect()
    }

    pub fn quader(groesse: [f32; 3]) -> Teil {
        let [x, y, z] = groesse;
        let positionen = vec![
            [0.0, 0.0, 0.0],
            [x, 0.0, 0.0],
            [x, y, 0.0],
            [0.0, y, 0.0],
            [0.0, 0.0, z],
            [x, 0.0, z],
            [x, y, z],
            [0.0, y, z],
        ];
        let dreiecke = vec![
            [0, 2, 1],
            [0, 3, 2],
            [4, 5, 6],
            [4, 6, 7],
            [0, 1, 5],
            [0, 5, 4],
            [1, 2, 6],
            [1, 6, 5],
            [2, 3, 7],
            [2, 7, 6],
            [3, 0, 4],
            [3, 4, 7],
        ];
        Teil {
            name: "Quader".into(),
            objekt: "Quader".into(),
            filament: vec![1; dreiecke.len()],
            bemalung: vec![None; dreiecke.len()],
            positionen,
            dreiecke,
            grund: 1,
            ..Default::default()
        }
    }

    /// Jede gerichtete Kante kommt genau einmal vor und ihre Gegenkante auch
    pub fn ist_dicht(punkte_zahl: usize, dreiecke: &[[u32; 3]]) -> Result<(), String> {
        let mut kanten: HashMap<(u32, u32), u32> = HashMap::new();
        for t in dreiecke {
            for k in 0..3 {
                assert!((t[k] as usize) < punkte_zahl);
                *kanten.entry((t[k], t[(k + 1) % 3])).or_default() += 1;
            }
        }
        for (&(a, b), &n) in &kanten {
            if n != 1 {
                return Err(format!("Kante {a}-{b} {n}-mal"));
            }
            if kanten.get(&(b, a)) != Some(&1) {
                return Err(format!("Kante {a}-{b} ohne Gegenstück"));
            }
        }
        Ok(())
    }

    #[test]
    fn baum_schreiben_und_lesen() {
        let t = schreiben(&B::Teil(3, 0, vec![B::Blatt(1), B::Blatt(2), B::Blatt(2), B::Blatt(2)]));
        assert_eq!(t, "48883");
        let bl = blaetter(&t).unwrap();
        assert_eq!(bl.iter().map(|b| b.zustand).collect::<Vec<_>>(), vec![1, 2, 2, 2]);
        // Geometrie: erstes Kind ist die Ecke r0 mit den Mitten a und c
        assert_eq!(bl[0].w, [[S, 0, 0], [S / 2, S / 2, 0], [S / 2, 0, S / 2]]);
        let t2 = schreiben(&B::Teil(2, 0, vec![B::Blatt(3), B::Blatt(1), B::Blatt(2)]));
        assert_eq!(t2, "0C482");
    }

    /// Zufälliger Baum (einfacher Zufall ohne Abhängigkeiten)
    pub fn zufallsbaum(z: &mut u64, tiefe: u32) -> B {
        let mut r = || {
            *z ^= *z << 13;
            *z ^= *z >> 7;
            *z ^= *z << 17;
            *z
        };
        if tiefe == 0 || r() % 3 == 0 {
            return B::Blatt((r() % 4) as u8);
        }
        let s = (r() % 3 + 1) as u8;
        let e = (r() % 3) as u8;
        let kinder = (0..=s).map(|_| zufallsbaum(z, tiefe - 1)).collect();
        B::Teil(s, e, kinder)
    }

    #[test]
    fn bemalter_quader_bleibt_dicht() {
        let mut z = 0x9e3779b97f4a7c15u64;
        for runde in 0..40 {
            let mut t = quader([40.0, 30.0, 20.0]);
            t.bemalung_gespiegelt = runde % 2 == 1;
            for d in 0..t.dreiecke.len() {
                if (d + runde) % 3 != 0 {
                    t.bemalung[d] = Some(schreiben(&zufallsbaum(&mut z, 6)).into());
                }
            }
            let n = verfeinern(&t);
            ist_dicht(n.punkte.len(), &n.dreiecke).unwrap_or_else(|e| panic!("Runde {runde}: {e}"));
            let v = volumen(&n.punkte, &n.dreiecke);
            assert!((v - 24000.0).abs() < 1e-6, "Volumen {v}");
            assert_eq!(n.dreiecke.len(), n.farbe.len());
        }
    }

    #[test]
    fn farben_kommen_aus_den_blaettern() {
        let mut t = quader([10.0, 10.0, 10.0]);
        t.grund = 2;
        t.filament = vec![2; 12];
        t.bemalung[2] = Some(schreiben(&B::Teil(1, 0, vec![B::Blatt(0), B::Blatt(5)])).into());
        let n = verfeinern(&t);
        let flaeche = |f: u8| -> f64 {
            n.dreiecke
                .iter()
                .zip(&n.farbe)
                .filter(|(_, &x)| x == f)
                .map(|(d, _)| {
                    let (a, b, c) = (n.punkte[d[0] as usize], n.punkte[d[1] as usize], n.punkte[d[2] as usize]);
                    let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
                    let v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
                    let k = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
                    (k[0] * k[0] + k[1] * k[1] + k[2] * k[2]).sqrt() / 2.0
                })
                .sum()
        };
        assert!((flaeche(5) - 25.0).abs() < 1e-9);
        assert!((flaeche(2) - 575.0).abs() < 1e-9);
    }
}
