//! Bemalung je Dreieck im Bambu-/Prusa-Format (`paint_color`, `mmu_segmentation`).
//!
//! Jedes Dreieck trägt einen Hex-Text. Er wird von hinten nach vorn gelesen,
//! jede Hex-Ziffer liefert 4 Bits, das niedrigste zuerst. Ein Knoten beginnt mit
//! 2 Bits „Zahl der geteilten Seiten“. Bei 0 ist das Dreieck ein Blatt und es
//! folgen 2 Bits Zustand (3 heißt: weitere 4 Bits, Zustand = 3 + Wert).
//! Sonst folgen 2 Bits „besondere Ecke“ und dann die Kinder (geteilte Seiten + 1),
//! und zwar das letzte Kind zuerst. Zustand 0 = Filament des Teils, Zustand n = Filament n.
//!
//! Geometrie der Teilung (Ecken ab der besonderen Ecke gezählt: r0, r1, r2):
//! - 1 Seite: Mitte m von r1–r2, Kinder (r0 r1 m) und (m r2 r0), je 1/2 der Fläche
//! - 2 Seiten: Mitten a von r0–r1 und c von r2–r0, Kinder (r0 a c), (a r1 c), (r1 r2 c): 1/4, 1/4, 1/2
//! - 3 Seiten: Mitten a, b, c von r0–r1, r1–r2, r2–r0, Kinder (r0 a c), (a r1 b), (b r2 c), (a b c)
//!
//! Der Rechenkern braucht nur den Zustand mit der größten Fläche (für Übersicht und
//! „Teil je Farbe“). Anzeigen und Malen mit der genauen Teilung macht die Oberfläche.

const MAX_ZUSTAND: usize = 3 + 15;

/// Ergebnis für ein Dreieck.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Auswertung {
    /// Zustand mit dem größten Flächenanteil (0 = Filament des Teils)
    pub zustand: u8,
    /// true, wenn das Dreieck in kleinere Dreiecke unterteilt ist
    pub geteilt: bool,
}

pub(crate) struct Bits<'a> {
    ziffern: &'a [u8],
    /// Index der nächsten Hex-Ziffer, von hinten gezählt
    naechste: usize,
    wert: u8,
    rest: u8,
}

impl<'a> Bits<'a> {
    pub(crate) fn neu(text: &'a str) -> Self {
        Bits { ziffern: text.as_bytes(), naechste: 0, wert: 0, rest: 0 }
    }

    fn bit(&mut self) -> Option<bool> {
        if self.rest == 0 {
            if self.naechste >= self.ziffern.len() {
                return None;
            }
            let z = self.ziffern[self.ziffern.len() - 1 - self.naechste];
            self.naechste += 1;
            self.wert = (z as char).to_digit(16)? as u8;
            self.rest = 4;
        }
        let b = self.wert & 1 == 1;
        self.wert >>= 1;
        self.rest -= 1;
        Some(b)
    }

    pub(crate) fn zahl(&mut self, bits: u32) -> Option<usize> {
        let mut n = 0usize;
        for i in 0..bits {
            if self.bit()? {
                n |= 1 << i;
            }
        }
        Some(n)
    }
}

fn knoten(bits: &mut Bits, anteil: f32, flaechen: &mut [f32; MAX_ZUSTAND + 1], tiefe: u32) -> Option<bool> {
    if tiefe > 40 {
        return None;
    }
    let geteilte_seiten = bits.zahl(2)?;
    if geteilte_seiten > 0 {
        let _besondere_ecke = bits.zahl(2)?;
        // Flächenanteile der Kinder in der Lesereihenfolge (letztes Kind zuerst)
        let gewichte: &[f32] = match geteilte_seiten {
            1 => &[0.5, 0.5],
            2 => &[0.5, 0.25, 0.25],
            _ => &[0.25; 4],
        };
        for g in gewichte {
            knoten(bits, anteil * g, flaechen, tiefe + 1)?;
        }
        Some(true)
    } else {
        let mut zustand = bits.zahl(2)?;
        if zustand == 3 {
            zustand = 3 + bits.zahl(4)?;
        }
        flaechen[zustand] += anteil;
        Some(false)
    }
}

/// Wertet den Bemalungs-Text eines Dreiecks aus. `None` bei unlesbarem Text.
pub fn auswerten(text: &str) -> Option<Auswertung> {
    let text = text.trim();
    if text.is_empty() {
        return Some(Auswertung { zustand: 0, geteilt: false });
    }
    let mut flaechen = [0f32; MAX_ZUSTAND + 1];
    let mut bits = Bits::neu(text);
    let geteilt = knoten(&mut bits, 1.0, &mut flaechen, 0)?;
    let mut bester = 0;
    for (i, f) in flaechen.iter().enumerate() {
        if *f > flaechen[bester] + 1e-6 {
            bester = i;
        }
    }
    Some(Auswertung { zustand: bester as u8, geteilt })
}

/// Erzeugt den Text für ein ungeteiltes Dreieck mit Zustand `zustand` (für Tests und später den Export).
pub fn kodieren_einfach(zustand: u8) -> String {
    match zustand {
        0 => String::new(),
        1 | 2 => format!("{:X}", (zustand as u32) << 2),
        _ => format!("{:X}C", zustand as u32 - 3),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn einfache_zustaende_wie_in_bambu_studio() {
        // Werte aus Schritt 0, von Bambu Studio 2.09 richtig gelesen
        for (text, zustand) in [("4", 1), ("8", 2), ("0C", 3), ("1C", 4), ("2C", 5), ("3C", 6), ("4C", 7), ("5C", 8)] {
            let a = auswerten(text).unwrap();
            assert_eq!(a.zustand, zustand, "{text}");
            assert!(!a.geteilt);
            assert_eq!(kodieren_einfach(zustand), text);
        }
        assert_eq!(auswerten("").unwrap().zustand, 0);
    }

    #[test]
    fn geteiltes_dreieck_nimmt_den_groessten_anteil() {
        // Vier Kinder (3 geteilte Seiten, Bits 11), besondere Seite 0 (Bits 00):
        // erste Ziffer (von hinten) = 0b0011 = 3.
        // Kinder: drei mit Zustand 2 (Ziffer 8), eins mit Zustand 1 (Ziffer 4).
        // Von hinten gelesen: "3", "8", "8", "8", "4" → Text "48883"
        let a = auswerten("48883").unwrap();
        assert!(a.geteilt);
        assert_eq!(a.zustand, 2);
    }

    #[test]
    fn zwei_geteilte_seiten_haben_ungleiche_flaechen() {
        // 2 geteilte Seiten (Bits 10), besondere Ecke 0: Ziffer 0b0010 = 2.
        // Gelesen zuerst das große Kind (1/2) mit Zustand 2, dann die kleinen mit 1 und 3.
        // Von hinten: "2", "8", "4", "C" "0" → Text "0C482"
        let a = auswerten("0C482").unwrap();
        assert!(a.geteilt);
        assert_eq!(a.zustand, 2);
    }

    #[test]
    fn kaputte_texte_werden_erkannt() {
        assert!(auswerten("3").is_none()); // Teilung angekündigt, Kinder fehlen
        assert!(auswerten("Z").is_none());
    }
}
