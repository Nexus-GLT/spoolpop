//! Scanfarben auf Filamente verteilen.
//!
//! Ein Scan hat tausende Farbtöne (Licht, Schatten, Rauschen). Die Werkstatt fasst sie auf
//! wenige Farben zusammen (k-Means). Licht und Schatten machen eine Farbe heller oder
//! dunkler, ändern aber kaum, wie viel Rot, Grün und Blau sie enthält. Deshalb zählt die
//! Helligkeit nur gedämpft, die Buntheit kommt aus diesen Anteilen (lineares RGB). So wird
//! die Schattenseite eines grünen Modells grün und nicht schwarz. Große Flächen zählen nur
//! gedämpft (Wurzel der Fläche), damit kleine, aber auffällige Stellen wie Augen eine eigene
//! Farbe bekommen. Danach gehen kleine Flecken an die Nachbarfarbe mit der längsten
//! gemeinsamen Grenze. Als Farbe zeigt die Werkstatt die hellere Hälfte jeder Gruppe, also
//! die Farbe im Licht.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::{Fehler, Filament, Modell, Teil};

/// Kein Dreieck mit Scanfarbe (Teil ohne Textur)
pub const OHNE: u8 = 255;

/// Ergebnis des Zusammenfassens
#[derive(Debug, Clone)]
pub struct Verteilung {
    /// Farben (sRGB), nach Fläche absteigend
    pub farben: Vec<[u8; 3]>,
    /// Flächenanteil je Farbe (Summe 1)
    pub anteile: Vec<f64>,
    /// Je Teil und Dreieck die Nummer der Farbe, [`OHNE`] für Teile ohne Scanfarben
    pub zuordnung: Vec<Vec<u8>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Auftrag {
    /// Zahl der Farben (1 bis 8)
    pub anzahl: usize,
    /// Flecken, die kleiner sind als dieser Anteil der Oberfläche, gehen an die Nachbarfarbe
    pub flecken: f64,
    /// Filament (1-basiert) je Farbe der Verteilung
    pub slots: Vec<u8>,
    /// Die Filamente bekommen die Farben des Scans
    pub angleichen: bool,
    /// Palette: diese Filamente vorher auf die Plätze 1, 2, … legen (passend zu den Scanfarben)
    #[serde(default)]
    pub filamente: Vec<Palettenfilament>,
}

/// Ein Filament aus der Palette (Art und Farbe), wie es vom Programm kommt
#[derive(Debug, Clone, Deserialize)]
pub struct Palettenfilament {
    /// 1-basiert
    pub platz: usize,
    /// „#RRGGBB“
    pub farbe: String,
    /// z. B. „Bambu PLA Basic“
    pub name: String,
    /// z. B. „PLA“
    pub typ: String,
}

/// Höchstzahl Filamentplätze, die die Palette belegen kann
const PLAETZE_MAX: usize = 16;

/// Palette: Filamentplätze mit Art und Farbe neu belegen (neuer Stand, Bemalung bleibt).
pub fn filamente_setzen(m: &Modell, liste: &[Palettenfilament]) -> Result<Modell, Fehler> {
    let mut neu = m.clone();
    for p in liste {
        if p.platz == 0 || p.platz > PLAETZE_MAX {
            return Err(Fehler::NichtUnterstuetzt(format!("Filamentplatz {} gibt es nicht.", p.platz)));
        }
        let farbe = crate::hex_farbe(&p.farbe).ok_or_else(|| Fehler::NichtUnterstuetzt(format!("„{}“ ist keine Farbe.", p.farbe)))?;
        while neu.filamente.len() < p.platz {
            neu.filamente.push(Filament { farbe: [200, 200, 200], name: "Filament".into(), typ: "PLA".into() });
        }
        neu.filamente[p.platz - 1] = Filament { farbe, name: p.name.clone(), typ: p.typ.clone() };
    }
    Ok(neu)
}

#[derive(Debug, Clone, Serialize)]
pub struct Bericht {
    pub farben: usize,
    pub dreiecke: usize,
}

// ---------------------------------------------------------------------------------------
// Farbräume

fn linear(s: u8) -> f64 {
    let s = s as f64 / 255.0;
    if s <= 0.04045 {
        s / 12.92
    } else {
        ((s + 0.055) / 1.055).powf(2.4)
    }
}

fn srgb(l: f64) -> u8 {
    let l = l.clamp(0.0, 1.0);
    let s = if l <= 0.003_130_8 { l * 12.92 } else { 1.055 * l.powf(1.0 / 2.4) - 0.055 };
    (s * 255.0).round().clamp(0.0, 255.0) as u8
}

const WEISS: [f64; 3] = [0.950_47, 1.0, 1.088_83];

fn lab(c: [u8; 3]) -> [f64; 3] {
    let [r, g, b] = c.map(linear);
    let xyz = [
        0.412_456_4 * r + 0.357_576_1 * g + 0.180_437_5 * b,
        0.212_672_9 * r + 0.715_152_2 * g + 0.072_175 * b,
        0.019_333_9 * r + 0.119_192 * g + 0.950_304_1 * b,
    ];
    let f = |t: f64| if t > 216.0 / 24389.0 { t.cbrt() } else { (24389.0 / 27.0 * t + 16.0) / 116.0 };
    let [fx, fy, fz] = [f(xyz[0] / WEISS[0]), f(xyz[1] / WEISS[1]), f(xyz[2] / WEISS[2])];
    [116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)]
}

fn aus_lab(l: [f64; 3]) -> [u8; 3] {
    let fy = (l[0] + 16.0) / 116.0;
    let fx = fy + l[1] / 500.0;
    let fz = fy - l[2] / 200.0;
    let g = |f: f64| if f.powi(3) > 216.0 / 24389.0 { f.powi(3) } else { (116.0 * f - 16.0) * 27.0 / 24389.0 };
    let [x, y, z] = [g(fx) * WEISS[0], g(fy) * WEISS[1], g(fz) * WEISS[2]];
    let r = 3.240_454_2 * x - 1.537_138_5 * y - 0.498_531_4 * z;
    let gr = -0.969_266 * x + 1.876_010_8 * y + 0.041_556 * z;
    let b = 0.055_643_4 * x - 0.204_025_9 * y + 1.057_225_2 * z;
    [srgb(r), srgb(gr), srgb(b)]
}

/// Helligkeit zählt beim Zusammenfassen nur so stark (L in Lab, 0 bis 100)
const HELL_GEWICHT: f64 = 0.4;
/// Maßstab der Buntheit (Anteile von Rot, Grün, Blau, 0 bis 1) im Vergleich zur Helligkeit
const BUNT_GEWICHT: f64 = 120.0;
/// Sehr dunkle Stellen haben kaum verlässliche Farbe (Rauschen der Kamera): dort zählt die
/// Buntheit weniger. Bei dieser Leuchtdichte (linear, 0 bis 1) nur noch halb.
const DUNKEL: f64 = 0.003;

/// Merkmal einer Farbe fürs Zusammenfassen: gedämpfte Helligkeit und Buntheit, die im
/// Schatten gleich bleibt
fn merkmal(c: [u8; 3]) -> [f64; 3] {
    let lin = c.map(linear);
    let summe = lin[0] + lin[1] + lin[2];
    let hell = HELL_GEWICHT * lab(c)[0];
    if summe <= 1e-9 {
        return [hell, 0.0, 0.0];
    }
    let anteil = lin.map(|x| x / summe);
    let y = 0.212_672_9 * lin[0] + 0.715_152_2 * lin[1] + 0.072_175 * lin[2];
    let k = BUNT_GEWICHT * y / (y + DUNKEL);
    [hell, k * (anteil[0] - anteil[1]) / std::f64::consts::SQRT_2, k * (anteil[0] + anteil[1] - 2.0 * anteil[2]) / 6f64.sqrt()]
}

fn abstand2(a: &[f64; 3], b: &[f64; 3]) -> f64 {
    (a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)
}

/// Farbabstand für die Wahl des Filaments (ΔE in Lab)
pub fn farbabstand(a: [u8; 3], b: [u8; 3]) -> f64 {
    abstand2(&lab(a), &lab(b)).sqrt()
}

fn flaeche(p: &[[f32; 3]], d: [u32; 3]) -> f64 {
    let [a, b, c] = d.map(|i| p[i as usize].map(f64::from));
    let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    let v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt() / 2.0
}

// ---------------------------------------------------------------------------------------
// Zusammenfassen

/// Höchstens so viele Farbgruppen (die Regler zeigen bis 8, die KI-Farbvorlage nimmt bis 12 und fasst dann zusammen)
pub const MAX_GRUPPEN: usize = 12;

/// Fasst die Scanfarben auf höchstens `anzahl` Farben zusammen.
/// `flecken`: Flecken unter diesem Anteil der Oberfläche gehen an die Nachbarfarbe (0 = aus).
pub fn zusammenfassen(m: &Modell, anzahl: usize, flecken: f64) -> Verteilung {
    let anzahl = anzahl.clamp(1, MAX_GRUPPEN);
    let flaechen: Vec<Vec<f64>> = m
        .teile
        .iter()
        .map(|t| if t.scanfarben.is_empty() { Vec::new() } else { t.dreiecke.iter().map(|&d| flaeche(&t.positionen, d)).collect() })
        .collect();

    // Farben in Fächer sortieren (5 Bit je Kanal), Merkmal und Fläche je Fach mitteln
    let mut faecher: HashMap<u16, ([f64; 3], f64)> = HashMap::new();
    for (t, fl) in m.teile.iter().zip(&flaechen) {
        for (c, &a) in t.scanfarben.iter().zip(fl) {
            let schluessel = ((c[0] as u16 >> 3) << 10) | ((c[1] as u16 >> 3) << 5) | (c[2] as u16 >> 3);
            let l = merkmal(*c);
            let e = faecher.entry(schluessel).or_insert(([0.0; 3], 0.0));
            for k in 0..3 {
                e.0[k] += l[k] * a;
            }
            e.1 += a;
        }
    }
    let mut punkte: Vec<([f64; 3], f64)> =
        faecher.into_values().filter(|(_, a)| *a > 0.0).map(|(l, a)| (l.map(|x| x / a), a)).collect();
    // feste Reihenfolge, damit das Ergebnis bei gleichen Daten gleich bleibt
    punkte.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0[0].total_cmp(&b.0[0])).then(a.0[1].total_cmp(&b.0[1])).then(a.0[2].total_cmp(&b.0[2])));
    let gewicht: Vec<f64> = punkte.iter().map(|p| p.1.sqrt()).collect();

    let zentren = if punkte.is_empty() { Vec::new() } else { kmeans(&punkte, &gewicht, anzahl) };

    // Jedes Dreieck zur nächsten Farbe
    let mut zuordnung: Vec<Vec<u8>> = m
        .teile
        .iter()
        .map(|t| {
            if t.scanfarben.is_empty() || zentren.is_empty() {
                return vec![OHNE; t.dreiecke.len()];
            }
            t.scanfarben
                .iter()
                .map(|c| {
                    let l = merkmal(*c);
                    (0..zentren.len()).min_by(|&a, &b| abstand2(&l, &zentren[a]).total_cmp(&abstand2(&l, &zentren[b]))).unwrap_or(0) as u8
                })
                .collect()
        })
        .collect();

    let gesamt: f64 = flaechen.iter().flatten().sum();
    if flecken > 0.0 && gesamt > 0.0 {
        for (i, t) in m.teile.iter().enumerate() {
            if !t.scanfarben.is_empty() {
                flecken_entfernen(&t.positionen, &t.dreiecke, &flaechen[i], &mut zuordnung[i], flecken * gesamt);
            }
        }
    }

    // Farbe je Gruppe: Mittel der helleren Hälfte (ohne die hellsten 5 %, Glanzlichter),
    // also so, wie die Farbe im Licht aussieht. Leere weglassen, nach Fläche ordnen.
    let mut mitglieder: Vec<Vec<([f64; 3], f64)>> = vec![Vec::new(); zentren.len()];
    for (i, t) in m.teile.iter().enumerate() {
        for ((&z, c), &a) in zuordnung[i].iter().zip(&t.scanfarben).zip(&flaechen[i]) {
            if z != OHNE {
                mitglieder[z as usize].push((lab(*c), a));
            }
        }
    }
    let summe: Vec<([f64; 3], f64)> = mitglieder.iter_mut().map(|g| im_licht(g)).collect();
    let mut reihenfolge: Vec<usize> = (0..zentren.len()).filter(|&k| summe[k].1 > 0.0).collect();
    reihenfolge.sort_by(|&a, &b| summe[b].1.total_cmp(&summe[a].1));
    let mut neu = vec![OHNE; zentren.len()];
    for (n, &k) in reihenfolge.iter().enumerate() {
        neu[k] = n as u8;
    }
    for z in zuordnung.iter_mut().flatten() {
        if *z != OHNE {
            *z = neu[*z as usize];
        }
    }
    let flaeche_farbig: f64 = reihenfolge.iter().map(|&k| summe[k].1).sum();
    Verteilung {
        farben: reihenfolge.iter().map(|&k| aus_lab(summe[k].0)).collect(),
        anteile: reihenfolge.iter().map(|&k| summe[k].1 / flaeche_farbig).collect(),
        zuordnung,
    }
}

/// Farbe einer Gruppe im Licht und ihre ganze Fläche: Mittel (Lab, nach Fläche) der
/// Dreiecke zwischen der Hälfte und 95 % der Fläche, nach Helligkeit geordnet
fn im_licht(g: &mut [([f64; 3], f64)]) -> ([f64; 3], f64) {
    let gesamt: f64 = g.iter().map(|x| x.1).sum();
    if gesamt <= 0.0 {
        return ([0.0; 3], 0.0);
    }
    g.sort_by(|a, b| a.0[0].total_cmp(&b.0[0]));
    let (mut s, mut a, mut bis) = ([0.0; 3], 0.0, 0.0);
    for (l, f) in g.iter() {
        let mitte = bis + f / 2.0;
        bis += f;
        if mitte >= 0.5 * gesamt && mitte <= 0.95 * gesamt {
            for k in 0..3 {
                s[k] += l[k] * f;
            }
            a += f;
        }
    }
    if a <= 0.0 {
        // sehr wenige Dreiecke: einfach alle
        for (l, f) in g.iter() {
            for k in 0..3 {
                s[k] += l[k] * f;
            }
            a += f;
        }
    }
    (s.map(|x| x / a), gesamt)
}

/// Gewichtetes k-Means mit fester Startwahl (schwerster Punkt, dann jeweils der fernste)
fn kmeans(punkte: &[([f64; 3], f64)], gewicht: &[f64], k: usize) -> Vec<[f64; 3]> {
    let mut zentren = vec![punkte[0].0];
    let mut naechster: Vec<f64> = punkte.iter().map(|p| abstand2(&p.0, &zentren[0])).collect();
    while zentren.len() < k {
        // fernster Punkt, gewichtet mit seiner (gedämpften) Fläche
        let (beste, wert) = naechster
            .iter()
            .zip(gewicht)
            .enumerate()
            .map(|(i, (d, g))| (i, d * g))
            .max_by(|a, b| a.1.total_cmp(&b.1))
            .unwrap_or((0, 0.0));
        if wert <= 0.0 {
            break; // weniger verschiedene Farben als gewünscht
        }
        zentren.push(punkte[beste].0);
        for (i, p) in punkte.iter().enumerate() {
            naechster[i] = naechster[i].min(abstand2(&p.0, &punkte[beste].0));
        }
    }
    let mut wahl = vec![0usize; punkte.len()];
    for _ in 0..40 {
        let mut geaendert = false;
        for (i, p) in punkte.iter().enumerate() {
            let z = (0..zentren.len()).min_by(|&a, &b| abstand2(&p.0, &zentren[a]).total_cmp(&abstand2(&p.0, &zentren[b]))).unwrap_or(0);
            if z != wahl[i] {
                wahl[i] = z;
                geaendert = true;
            }
        }
        let mut summe = vec![([0.0; 3], 0.0); zentren.len()];
        for (i, p) in punkte.iter().enumerate() {
            let s = &mut summe[wahl[i]];
            for k in 0..3 {
                s.0[k] += p.0[k] * gewicht[i];
            }
            s.1 += gewicht[i];
        }
        for (z, s) in zentren.iter_mut().zip(&summe) {
            if s.1 > 0.0 {
                *z = s.0.map(|x| x / s.1);
            }
        }
        if !geaendert {
            break;
        }
    }
    zentren
}

/// Flecken (zusammenhängende Dreiecke einer Farbe) unter `grenze` mm² gehen an die
/// Nachbarfarbe mit der längsten gemeinsamen Kante. Kleinste zuerst, mehrere Runden.
fn flecken_entfernen(p: &[[f32; 3]], dreiecke: &[[u32; 3]], flaechen: &[f64], wahl: &mut [u8], grenze: f64) {
    let n = dreiecke.len();
    // Nachbarn über gemeinsame Kanten (mit Kantenlänge)
    let mut kanten: HashMap<(u32, u32), u32> = HashMap::with_capacity(n * 3 / 2);
    let mut nachbarn: Vec<Vec<(u32, f64)>> = vec![Vec::new(); n];
    for (t, d) in dreiecke.iter().enumerate() {
        for k in 0..3 {
            let (a, b) = (d[k], d[(k + 1) % 3]);
            let schluessel = (a.min(b), a.max(b));
            if let Some(&u) = kanten.get(&schluessel) {
                let pa = p[a as usize];
                let pb = p[b as usize];
                let laenge = ((pa[0] - pb[0]).powi(2) + (pa[1] - pb[1]).powi(2) + (pa[2] - pb[2]).powi(2)).sqrt() as f64;
                nachbarn[t].push((u, laenge));
                nachbarn[u as usize].push((t as u32, laenge));
            } else {
                kanten.insert(schluessel, t as u32);
            }
        }
    }
    drop(kanten);
    let mut gruppe = vec![u32::MAX; n];
    for _runde in 0..6 {
        // Flecken suchen
        gruppe.iter_mut().for_each(|g| *g = u32::MAX);
        let mut flecken: Vec<(f64, Vec<u32>)> = Vec::new();
        for s in 0..n {
            if gruppe[s] != u32::MAX || wahl[s] == OHNE {
                continue;
            }
            let nr = flecken.len() as u32;
            let mut stapel = vec![s as u32];
            gruppe[s] = nr;
            let mut mitglieder = Vec::new();
            let mut a = 0.0;
            while let Some(t) = stapel.pop() {
                mitglieder.push(t);
                a += flaechen[t as usize];
                for &(u, _) in &nachbarn[t as usize] {
                    if gruppe[u as usize] == u32::MAX && wahl[u as usize] == wahl[s] {
                        gruppe[u as usize] = nr;
                        stapel.push(u);
                    }
                }
            }
            flecken.push((a, mitglieder));
        }
        let mut klein: Vec<usize> = (0..flecken.len()).filter(|&f| flecken[f].0 < grenze).collect();
        if klein.is_empty() {
            break;
        }
        klein.sort_by(|&a, &b| flecken[a].0.total_cmp(&flecken[b].0));
        let mut geaendert = false;
        let mut erledigt = vec![false; flecken.len()];
        for f in klein {
            // Nachbarn eines schon umgefärbten Flecks haben sich verschoben: nächste Runde
            if erledigt[f] {
                continue;
            }
            let eigene = wahl[flecken[f].1[0] as usize];
            let mut grenzen: HashMap<u8, f64> = HashMap::new();
            for &t in &flecken[f].1 {
                for &(u, l) in &nachbarn[t as usize] {
                    let w = wahl[u as usize];
                    if w != eigene && w != OHNE {
                        *grenzen.entry(w).or_default() += l;
                        erledigt[gruppe[u as usize] as usize] = true;
                    }
                }
            }
            let Some((&ziel, _)) = grenzen.iter().max_by(|a, b| a.1.total_cmp(b.1).then(b.0.cmp(a.0))) else { continue };
            for &t in &flecken[f].1 {
                wahl[t as usize] = ziel;
            }
            geaendert = true;
        }
        if !geaendert {
            break;
        }
    }
}

// ---------------------------------------------------------------------------------------
// Filamente wählen und übernehmen

/// Bis zu diesem Abstand ([`scan_abstand`]) passt ein vorhandenes Filament zu einer Scanfarbe
const PASST: f64 = 32.0;
/// Ab dieser Buntheit ([`buntheit`]) ist eine Farbe bunt, darunter bis [`UNBUNT`] unklar
const BUNT: f64 = 12.0;
/// Bis zu dieser Buntheit ist eine Farbe unbunt (Weiß, Grau, Schwarz)
const UNBUNT: f64 = 6.0;

/// Buntheit (C in Lab) im Verhältnis zur Helligkeit: Ein dunkles Grün im Schatten hat wenig
/// C, ist aber deutlich grün. Höchstens anderthalbfach, damit Rauschen in Schwarz nicht zählt.
fn buntheit(l: [f64; 3]) -> f64 {
    l[1].hypot(l[2]) * (66.0 / (l[0] + 16.0).max(1.0)).min(1.5)
}

/// Abstand zwischen Scanfarbe und Filament für den Vorschlag. Ein Scan ist je nach Licht
/// heller oder dunkler und meist blasser als das Filament: Helligkeit und Buntheit zählen
/// deshalb wenig, der Farbton etwas mehr als in ΔE (Rot ist kein Orange). Bunt und unbunt
/// passen nie zusammen (ein blasses Grün ist kein Grau).
pub fn scan_abstand(scan: [u8; 3], filament: [u8; 3]) -> f64 {
    let (a, b) = (lab(scan), lab(filament));
    let (ba, bb) = (buntheit(a), buntheit(b));
    if (ba >= BUNT && bb < UNBUNT) || (bb >= BUNT && ba < UNBUNT) {
        return f64::INFINITY;
    }
    // Viel blasser als das Filament (Creme ist kein Gelb) oder viel kräftiger
    if ba.max(bb) >= 2.0 * BUNT && ba.min(bb) < 0.35 * ba.max(bb) {
        return f64::INFINITY;
    }
    let (ca, cb) = (a[1].hypot(a[2]), b[1].hypot(b[2]));
    let dl = a[0] - b[0];
    let dc = ca - cb;
    let dh2 = ((a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2) - dc * dc).max(0.0);
    ((0.5 * dl).powi(2) + (0.4 * dc).powi(2) + 1.44 * dh2).sqrt()
}

/// Vorschlag: je Farbe das Filament mit der ähnlichsten Farbe, jedes höchstens einmal.
/// Ist keins ähnlich genug, kommt die Farbe auf einen freien Platz (bis 8), der dann ihre
/// Farbe bekommt; erst wenn keiner frei ist, auf das ähnlichste Filament.
pub fn slots_vorschlagen(farben: &[[u8; 3]], filamente: &[Filament]) -> Vec<u8> {
    let plaetze = filamente.len().max(8);
    let mut paare: Vec<(f64, usize, usize)> = Vec::new();
    for (i, &f) in farben.iter().enumerate() {
        for (s, fil) in filamente.iter().enumerate() {
            let d = scan_abstand(f, fil.farbe);
            if d <= PASST {
                paare.push((d, i, s));
            }
        }
    }
    paare.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut slot = vec![0u8; farben.len()];
    let mut belegt = vec![false; plaetze];
    for (_, i, s) in paare {
        if slot[i] == 0 && !belegt[s] {
            slot[i] = s as u8 + 1;
            belegt[s] = true;
        }
    }
    // Was übrig ist: auf einen Platz ohne Filament, sonst auf das ähnlichste
    for (i, &f) in farben.iter().enumerate() {
        if slot[i] != 0 {
            continue;
        }
        let frei = (filamente.len()..plaetze).find(|&s| !belegt[s]);
        slot[i] = match frei {
            Some(s) => {
                belegt[s] = true;
                s as u8 + 1
            }
            None => {
                // erst nach dem Scan-Abstand, wo der nicht passt nach dem gewöhnlichen
                let wert = |s: usize| {
                    let d = scan_abstand(f, filamente[s].farbe);
                    if d.is_finite() { d } else { 1000.0 + farbabstand(f, filamente[s].farbe) }
                };
                let s = (0..filamente.len()).min_by(|&a, &b| wert(a).total_cmp(&wert(b)));
                s.unwrap_or(0) as u8 + 1
            }
        };
    }
    slot
}

/// Färbt das Modell nach der Verteilung: Dreiecke mit Scanfarbe bekommen das Filament ihrer Farbe.
pub fn anwenden(m: &Modell, a: &Auftrag) -> Result<(Modell, Bericht), Fehler> {
    let v = zusammenfassen(m, a.anzahl, a.flecken);
    if v.farben.is_empty() {
        return Err(Fehler::NichtUnterstuetzt("Das Modell hat keine Scanfarben.".into()));
    }
    let belegt;
    let m = if a.filamente.is_empty() {
        m
    } else {
        belegt = filamente_setzen(m, &a.filamente)?;
        &belegt
    };
    if a.slots.len() < v.farben.len() || a.slots.iter().any(|&s| s == 0 || s > 16) {
        return Err(Fehler::NichtUnterstuetzt("Interner Fehler: Filamente für die Farben fehlen.".into()));
    }
    let mut neu = m.clone();
    // Fehlende Plätze auffüllen (die Grundeinstellungen haben nicht immer alle 8)
    let hoechster = a.slots[..v.farben.len()].iter().copied().max().unwrap_or(1) as usize;
    while neu.filamente.len() < hoechster {
        let farbe = v.farben[a.slots.iter().position(|&s| s as usize == neu.filamente.len() + 1).unwrap_or(0)];
        neu.filamente.push(Filament { farbe, name: "Scanfarbe".into(), typ: "PLA".into() });
    }
    if a.angleichen {
        for (i, &f) in v.farben.iter().enumerate() {
            let fil = &mut neu.filamente[a.slots[i] as usize - 1];
            if fil.farbe != f {
                fil.farbe = f;
                fil.name = "Scanfarbe".into();
            }
        }
    }
    let mut dreiecke = 0;
    for (t, z) in neu.teile.iter_mut().zip(&v.zuordnung) {
        if t.scanfarben.is_empty() {
            continue;
        }
        for (d, &k) in z.iter().enumerate() {
            if k != OHNE {
                t.filament[d] = a.slots[k as usize];
                if let Some(b) = t.bemalung.get_mut(d) {
                    *b = None;
                }
                dreiecke += 1;
            }
        }
        t.grund = crate::haeufigstes(&t.filament);
    }
    Ok((neu, Bericht { farben: v.farben.len(), dreiecke }))
}

// ------------------------------------------------------------------ Übertragen

/// Findet zu einem Punkt den nächsten aus einer festen Menge (Raster aus Würfeln).
pub(crate) struct Naechste {
    punkte: Vec<[f64; 3]>,
    zelle: f64,
    raster: HashMap<[i32; 3], Vec<u32>>,
    lo: [i32; 3],
    hi: [i32; 3],
}

impl Naechste {
    pub(crate) fn neu(punkte: Vec<[f64; 3]>) -> Self {
        let (mut a, mut b) = ([f64::MAX; 3], [f64::MIN; 3]);
        for p in &punkte {
            for k in 0..3 {
                a[k] = a[k].min(p[k]);
                b[k] = b[k].max(p[k]);
            }
        }
        // Punkte liegen auf einer Fläche: Zellgröße nach der Fläche der zwei größten Seiten
        let mut s: Vec<f64> = (0..3).map(|k| (b[k] - a[k]).max(0.0)).collect();
        s.sort_by(|x, y| y.total_cmp(x));
        let zelle = ((s[0] * s[1].max(s[0] * 0.01) / punkte.len().max(1) as f64).sqrt() * 1.5).max(1e-3);
        let mut n = Naechste { punkte, zelle, raster: HashMap::new(), lo: [i32::MAX; 3], hi: [i32::MIN; 3] };
        for i in 0..n.punkte.len() {
            let z = n.zelle_von(n.punkte[i]);
            for k in 0..3 {
                n.lo[k] = n.lo[k].min(z[k]);
                n.hi[k] = n.hi[k].max(z[k]);
            }
            n.raster.entry(z).or_default().push(i as u32);
        }
        n
    }

    fn zelle_von(&self, p: [f64; 3]) -> [i32; 3] {
        p.map(|x| (x / self.zelle).floor().clamp(-1e9, 1e9) as i32)
    }

    pub(crate) fn finden(&self, p: [f64; 3]) -> Option<u32> {
        if self.punkte.is_empty() {
            return None;
        }
        let z = self.zelle_von(p);
        let reichweite = (0..3).map(|k| (z[k] - self.lo[k]).abs().max((self.hi[k] - z[k]).abs())).max().unwrap_or(0);
        let mut bester: Option<(f64, u32)> = None;
        for r in 0..=reichweite {
            for x in z[0] - r..=z[0] + r {
                for y in z[1] - r..=z[1] + r {
                    for w in z[2] - r..=z[2] + r {
                        // nur die Hülle des Würfels mit Abstand r
                        if (x - z[0]).abs() != r && (y - z[1]).abs() != r && (w - z[2]).abs() != r {
                            continue;
                        }
                        let Some(liste) = self.raster.get(&[x, y, w]) else { continue };
                        for &i in liste {
                            let q = self.punkte[i as usize];
                            let d = (q[0] - p[0]).powi(2) + (q[1] - p[1]).powi(2) + (q[2] - p[2]).powi(2);
                            if bester.is_none_or(|b| d < b.0) {
                                bester = Some((d, i));
                            }
                        }
                    }
                }
            }
            // Alles weiter draußen ist mindestens r Zellen weg
            if let Some((d, _)) = bester {
                if d.sqrt() <= r as f64 * self.zelle {
                    break;
                }
            }
        }
        bester.map(|b| b.1)
    }
}

/// Schwerpunkt eines Dreiecks
pub(crate) fn schwerpunkt(p: &[[f32; 3]], d: [u32; 3]) -> [f64; 3] {
    let [a, b, c] = d.map(|i| p[i as usize]);
    [0, 1, 2].map(|k| (a[k] as f64 + b[k] as f64 + c[k] as f64) / 3.0)
}

/// Gibt einem neuen Teil (geschnitten, geteilt, aufgeräumt) die Scanfarben der Vorlage:
/// je Dreieck die Farbe des nächsten Dreiecks der Vorlage. Beide liegen an derselben Stelle.
pub(crate) fn scanfarben_uebertragen(vorlage: &Teil, ziel: &mut Teil) {
    if vorlage.scanfarben.len() != vorlage.dreiecke.len() || vorlage.dreiecke.is_empty() {
        ziel.scanfarben.clear();
        return;
    }
    let suche = Naechste::neu(vorlage.dreiecke.iter().map(|&d| schwerpunkt(&vorlage.positionen, d)).collect());
    ziel.scanfarben = ziel
        .dreiecke
        .iter()
        .map(|&d| suche.finden(schwerpunkt(&ziel.positionen, d)).map(|i| vorlage.scanfarben[i as usize]).unwrap_or([128, 128, 128]))
        .collect();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{grundfilamente, Platte, Quelle, Teil, H2C_BETT};

    #[test]
    fn lab_hin_und_zurueck() {
        for c in [[255, 0, 0], [0, 128, 255], [12, 200, 40], [255, 255, 255], [0, 0, 0], [140, 90, 60]] {
            let zurueck = aus_lab(lab(c));
            assert!(c.iter().zip(&zurueck).all(|(a, b)| (*a as i32 - *b as i32).abs() <= 1), "{c:?} → {zurueck:?}");
        }
        assert!(farbabstand([255, 0, 0], [250, 5, 5]) < 3.0);
        assert!(farbabstand([255, 0, 0], [0, 0, 255]) > 100.0);
    }

    /// Gitter n×n aus Quadraten (je zwei Dreiecke), Farbe je Quadrat aus `farbe(x, y)`
    fn gitter(n: usize, farbe: impl Fn(usize, usize) -> [u8; 3]) -> Modell {
        let mut positionen = Vec::new();
        for y in 0..=n {
            for x in 0..=n {
                positionen.push([x as f32, y as f32, 0.0]);
            }
        }
        let mut dreiecke = Vec::new();
        let mut scanfarben = Vec::new();
        for y in 0..n {
            for x in 0..n {
                let i = (y * (n + 1) + x) as u32;
                let j = i + n as u32 + 1;
                dreiecke.push([i, i + 1, j + 1]);
                dreiecke.push([i, j + 1, j]);
                scanfarben.push(farbe(x, y));
                scanfarben.push(farbe(x, y));
            }
        }
        let anzahl = dreiecke.len();
        Modell {
            name: "gitter".into(),
            quelle: Quelle::Scan,
            filamente: grundfilamente(),
            teile: vec![Teil { name: "g".into(), positionen, dreiecke, filament: vec![1; anzahl], grund: 1, scanfarben, ..Default::default() }],
            platten: vec![Platte::neu("Platte 1", [0., 0.])],
            bett: H2C_BETT,
            hinweise: vec![],
            projekt_einstellungen: None,
        }
    }

    /// Orange mit Rauschen, eine weiße Hälfte und zwei kleine schwarze „Augen“
    fn katze(x: usize, y: usize) -> [u8; 3] {
        let rauschen = ((x * 7 + y * 13) % 11) as i32 - 5;
        let r = |c: i32| (c + rauschen * 3).clamp(0, 255) as u8;
        if (10..13).contains(&x) && (30..33).contains(&y) || (25..28).contains(&x) && (30..33).contains(&y) {
            [r(20), r(20), r(25)]
        } else if y < 15 {
            [r(240), r(238), r(230)]
        } else {
            [r(235), r(130), r(40)]
        }
    }

    #[test]
    fn drei_farben_mit_augen() {
        let m = gitter(40, katze);
        let v = zusammenfassen(&m, 3, 0.0);
        assert_eq!(v.farben.len(), 3, "{:?}", v.farben);
        // nach Fläche: orange, weiß, schwarz
        assert!(farbabstand(v.farben[0], [235, 130, 40]) < 10.0, "{:?}", v.farben);
        assert!(farbabstand(v.farben[1], [240, 238, 230]) < 10.0, "{:?}", v.farben);
        assert!(farbabstand(v.farben[2], [20, 20, 25]) < 10.0, "{:?}", v.farben);
        assert!((v.anteile[2] - 18.0 / 1600.0).abs() < 1e-9, "{:?}", v.anteile);
        assert!((v.anteile.iter().sum::<f64>() - 1.0).abs() < 1e-9);
    }

    /// sRGB-Farbe im Schatten: linear mit `licht` malgenommen
    fn schatten(c: [u8; 3], licht: f64) -> [u8; 3] {
        c.map(|x| srgb(linear(x) * licht))
    }

    #[test]
    fn schatten_bleibt_bei_seiner_farbe() {
        // Grün mit Rauschen, rechte Hälfte im Schatten (15 % Licht), weißer Bauch, schwarze Augen.
        // (Weiß im Schatten ist von Grau nicht zu unterscheiden, das prüft der Test nicht.)
        let gruen = [70, 150, 90];
        let m = gitter(40, |x, y| {
            let rauschen = ((x * 7 + y * 13) % 11) as i32 - 5;
            let c = if (10..13).contains(&x) && (30..33).contains(&y) {
                [18, 18, 20]
            } else if y < 12 {
                [235, 232, 225]
            } else {
                gruen
            };
            let c = c.map(|k| (k as i32 + rauschen * 2).clamp(0, 255) as u8);
            if x >= 20 && y >= 12 { schatten(c, 0.15) } else { c }
        });
        let v = zusammenfassen(&m, 3, 0.0);
        assert_eq!(v.farben.len(), 3, "{:?}", v.farben);
        // Grün ist die größte Farbe (beide Hälften), die Farbe ist die im Licht
        assert!(farbabstand(v.farben[0], gruen) < 12.0, "{:?} {:?}", v.farben, v.anteile);
        assert!(v.anteile[0] > 0.6, "{:?}", v.anteile);
        assert!(v.farben.iter().any(|&f| farbabstand(f, [235, 232, 225]) < 12.0), "{:?}", v.farben);
        // Die Augen bekommen Schwarz und bleiben klein
        let schwarz = v.farben.iter().position(|&f| lab(f)[0] < 25.0).expect("Schwarz fehlt");
        assert!(v.anteile[schwarz] < 0.1, "{:?}", v.anteile);
        let gruen_nr = 0u8;
        let rechts_gruen = (0..40 * 40).filter(|&q| q % 40 >= 20 && q / 40 >= 12).all(|q| v.zuordnung[0][2 * q] == gruen_nr);
        assert!(rechts_gruen, "Schattenseite ist nicht grün");
    }

    #[test]
    fn scanfarbe_passt_zum_filament() {
        // blasses Scan-Grün passt zum grünen Filament, aber nie zu Grau
        assert!(scan_abstand([62, 131, 107], [0, 174, 66]) <= PASST);
        assert!(scan_abstand([67, 102, 94], [155, 158, 160]).is_infinite());
        // Grün im Schatten ist kein Schwarz, aber schwarze Augen mit etwas Rauschen schon
        assert!(scan_abstand([41, 60, 54], [0, 0, 0]).is_infinite());
        assert!(scan_abstand([29, 23, 23], [0, 0, 0]) <= PASST);
        assert!(scan_abstand([23, 22, 26], [0, 0, 0]) <= PASST);
        // Rot ist kein Orange, Creme ist Weiß, aber kein Gelb
        assert!(scan_abstand([255, 0, 0], [255, 120, 0]) > PASST);
        assert!(scan_abstand([216, 202, 184], [255, 255, 255]) <= PASST);
        assert!(scan_abstand([201, 180, 152], [255, 208, 11]) > PASST);
        // Schuhe im warmen Licht passen zu Orange
        assert!(scan_abstand([154, 120, 72], [249, 140, 54]) <= PASST);
        let filamente = vec![
            Filament { farbe: [155, 158, 160], name: "Grau".into(), typ: "PLA".into() },
            Filament { farbe: [0, 174, 66], name: "Grün".into(), typ: "PLA".into() },
        ];
        assert_eq!(slots_vorschlagen(&[[62, 131, 107], [67, 102, 94]], &filamente), vec![2, 3]);
    }

    #[test]
    fn flecken_gehen_an_den_nachbarn() {
        // ein einzelnes weißes Quadrat im Orange
        let m = gitter(20, |x, y| if (x, y) == (5, 5) { [250, 250, 250] } else if x < 10 { [235, 130, 40] } else { [40, 60, 200] });
        let ohne = zusammenfassen(&m, 3, 0.0);
        assert_eq!(ohne.farben.len(), 3);
        let mit = zusammenfassen(&m, 3, 0.01);
        assert_eq!(mit.farben.len(), 2, "{:?}", mit.farben);
        // das Quadrat ist jetzt orange
        let orange = mit.zuordnung[0][0];
        assert_eq!(mit.zuordnung[0][2 * (5 * 20 + 5)], orange);
        assert!(farbabstand(mit.farben[orange as usize], [235, 130, 40]) < 5.0);
    }

    #[test]
    fn weniger_farben_als_gewuenscht() {
        let m = gitter(4, |x, _| if x < 2 { [255, 0, 0] } else { [0, 0, 255] });
        let v = zusammenfassen(&m, 6, 0.0);
        assert_eq!(v.farben.len(), 2);
    }

    #[test]
    fn filamente_nach_farbe_und_anwenden() {
        let m = gitter(40, katze);
        let filamente = vec![
            Filament { farbe: [255, 255, 255], name: "Weiß".into(), typ: "PLA".into() },
            Filament { farbe: [0, 0, 0], name: "Schwarz".into(), typ: "PLA".into() },
            Filament { farbe: [255, 120, 0], name: "Orange".into(), typ: "PLA".into() },
        ];
        let v = zusammenfassen(&m, 3, 0.0);
        let slots = slots_vorschlagen(&v.farben, &filamente);
        assert_eq!(slots, vec![3, 1, 2]);
        // Rot passt zu keinem Filament: freier Platz 4
        assert_eq!(slots_vorschlagen(&[[255, 0, 0], [250, 250, 250], [5, 5, 5], [255, 130, 0]], &filamente), vec![4, 1, 2, 3]);
        // alle 8 Plätze belegt: Rot aufs ähnlichste (Orange), auch wenn das schon vergeben ist
        let acht: Vec<Filament> = filamente.iter().cloned().cycle().take(8).collect();
        assert_eq!(slots_vorschlagen(&[[255, 130, 0], [255, 0, 0]], &acht), vec![3, 3]);

        let mut m = m;
        m.filamente = filamente;
        let (neu, b) = anwenden(&m, &Auftrag { anzahl: 3, flecken: 0.0, slots: vec![3, 1, 5], angleichen: false, filamente: vec![] }).unwrap();
        assert_eq!(b.farben, 3);
        assert_eq!(neu.filamente.len(), 5, "Plätze bis 5 aufgefüllt");
        assert!(farbabstand(neu.filamente[4].farbe, [20, 20, 25]) < 10.0);
        assert_eq!(neu.teile[0].grund, 3);
        let schwarz = neu.teile[0].filament.iter().filter(|&&f| f == 5).count();
        assert_eq!(schwarz, 36);
        // angleichen: Filament 3 wird zum Orange des Scans
        let (neu, _) = anwenden(&m, &Auftrag { anzahl: 3, flecken: 0.0, slots: vec![3, 1, 2], angleichen: true, filamente: vec![] }).unwrap();
        assert!(farbabstand(neu.filamente[2].farbe, [235, 130, 40]) < 10.0);
        assert!(neu.filamente[2].name.starts_with("Scanfarbe"));
    }
}
