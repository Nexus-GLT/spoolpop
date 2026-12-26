//! Punkte und Dreiecke direkt aus dem Text einer 3MF-Modelldatei lesen.
//!
//! Der XML-Leser legt für jedes Dreieck einen Knoten an und braucht dafür ein Vielfaches des
//! Netzes. Auf dem iPhone reicht der Speicher dann nicht. Hier werden die Blöcke `<vertices>` und
//! `<triangles>` herausgelesen, der XML-Leser bekommt nur noch das Gerippe drumherum.
//!
//! Der schnelle Weg gilt nur für das, was alle üblichen Programme schreiben. Kommt in einem Block
//! irgendetwas anderes vor, bleibt er im Gerippe stehen und der XML-Leser entscheidet wie bisher.

use std::collections::HashMap;

/// Dreiecke eines Netzes, so wie sie in der Datei stehen
#[derive(Debug, Default, PartialEq)]
pub(crate) struct Dreiecke {
    pub ecken: Vec<[u32; 3]>,
    /// `pid` und `p1` je Dreieck. Leer, wenn keines eine Farbe nennt.
    pub farbe: Vec<(Option<u32>, Option<u32>)>,
    /// Bemalung je Dreieck. Leer, wenn keines bemalt ist.
    pub bemalung: Vec<Option<Box<str>>>,
    /// Länge aller Bemalungstexte zusammen
    pub zeichen: usize,
}

impl Dreiecke {
    pub fn dazu(&mut self, ecken: [u32; 3], farbe: (Option<u32>, Option<u32>), bemalung: Option<&str>) {
        let bisher = self.ecken.len();
        self.ecken.push(ecken);
        if farbe != (None, None) || !self.farbe.is_empty() {
            self.farbe.resize(bisher, (None, None));
            self.farbe.push(farbe);
        }
        let bemalung = bemalung.filter(|b| !b.is_empty());
        if bemalung.is_some() || !self.bemalung.is_empty() {
            self.zeichen += bemalung.map_or(0, str::len);
            self.bemalung.resize(bisher, None);
            self.bemalung.push(bemalung.map(Into::into));
        }
    }
}

#[derive(Default)]
pub(crate) struct Gerippe {
    /// Der Text ohne die gelesenen Blöcke. An ihrer Stelle steht ein leeres Element.
    pub text: String,
    /// Stelle des leeren Elements im Gerippe → Inhalt
    pub punkte: HashMap<usize, Vec<[f64; 3]>>,
    pub dreiecke: HashMap<usize, Dreiecke>,
}

/// Trennt Netze und Gerippe. `None`, wenn nichts herauszulesen war.
pub(crate) fn trennen(text: &str) -> Option<Gerippe> {
    // „<“ steht in XML nur vor einem Element, außer in Kommentaren, CDATA und Anweisungen
    if text.contains("<!") || text.get(5..).is_some_and(|t| t.contains("<?")) {
        return None;
    }
    let mut g = Gerippe::default();
    let mut rest = text;
    while let Some(ab) = rest.find("<vertices>").into_iter().chain(rest.find("<triangles>")).min() {
        g.text.push_str(&rest[..ab]);
        rest = &rest[ab..];
        let stelle = g.text.len();
        let punkte = rest.starts_with("<vertices>");
        let (auf, zu, leer) = if punkte { ("<vertices>", "</vertices>", "<vertices/>") } else { ("<triangles>", "</triangles>", "<triangles/>") };
        let inhalt = &rest[auf.len()..];
        let ende = if punkte {
            let mut liste = Vec::with_capacity(anzahl(inhalt, zu));
            let ende = lesen(inhalt, "vertex", zu, |a| Some(liste.push([a.zahl("x")?, a.zahl("y")?, a.zahl("z")?])));
            if ende.is_some() {
                g.punkte.insert(stelle, liste);
            }
            ende
        } else {
            let mut liste = Dreiecke { ecken: Vec::with_capacity(anzahl(inhalt, zu)), ..Dreiecke::default() };
            let ende = lesen(inhalt, "triangle", zu, |a| {
                let bemalung = a.wert("paint_color").or_else(|| a.wert("mmu_segmentation"));
                Some(liste.dazu([a.zahl("v1")?, a.zahl("v2")?, a.zahl("v3")?], (a.zahl("pid"), a.zahl("p1")), bemalung))
            });
            if ende.is_some() {
                g.dreiecke.insert(stelle, liste);
            }
            ende
        };
        match ende {
            Some(n) => {
                g.text.push_str(leer);
                rest = &inhalt[n..];
            }
            None => {
                g.text.push_str(auf);
                rest = inhalt;
            }
        }
    }
    if g.punkte.is_empty() && g.dreiecke.is_empty() {
        return None;
    }
    g.text.push_str(rest);
    Some(g)
}

const ATTRIBUTE_MAX: usize = 12;

/// Attribute eines Elements in der Reihenfolge der Datei
struct Attribute<'a> {
    liste: [(&'a str, &'a str); ATTRIBUTE_MAX],
    anzahl: usize,
}

impl<'a> Attribute<'a> {
    fn wert(&self, name: &str) -> Option<&'a str> {
        self.liste[..self.anzahl].iter().find(|(n, _)| *n == name).map(|(_, w)| *w)
    }

    fn zahl<T: std::str::FromStr>(&self, name: &str) -> Option<T> {
        self.wert(name)?.trim().parse().ok()
    }
}

/// Zahl der Elemente bis `zu`. So wächst die Liste nicht in Sprüngen, die doppelt Speicher brauchen.
fn anzahl(inhalt: &str, zu: &str) -> usize {
    inhalt.find(zu).map_or(0, |n| inhalt.as_bytes()[..n].iter().filter(|b| **b == b'<').count())
}

/// Liest lauter `<name a="…"/>` bis `zu` und liefert die Länge einschließlich `zu`.
fn lesen(text: &str, name: &str, zu: &str, mut dazu: impl FnMut(&Attribute) -> Option<()>) -> Option<usize> {
    let b = text.as_bytes();
    let leer = |i: &mut usize| {
        let von = *i;
        while matches!(b.get(*i), Some(b' ' | b'\n' | b'\r' | b'\t')) {
            *i += 1;
        }
        *i > von
    };
    let mut i = 0;
    loop {
        leer(&mut i);
        if b[i..].starts_with(zu.as_bytes()) {
            return Some(i + zu.len());
        }
        if b.get(i) != Some(&b'<') || !b[i + 1..].starts_with(name.as_bytes()) {
            return None;
        }
        i += 1 + name.len();
        let mut a = Attribute { liste: [("", ""); ATTRIBUTE_MAX], anzahl: 0 };
        loop {
            let abstand = leer(&mut i);
            if b[i..].starts_with(b"/>") {
                i += 2;
                break;
            }
            let von = i;
            while b.get(i).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_') {
                i += 1;
            }
            let feld = &text[von..i];
            let anfang_ok = b.get(von).is_some_and(|c| c.is_ascii_alphabetic());
            if !abstand || !anfang_ok || a.anzahl == ATTRIBUTE_MAX || a.wert(feld).is_some() || b.get(i) != Some(&b'=') {
                return None;
            }
            let strich = *b.get(i + 1).filter(|c| matches!(c, b'"' | b'\''))?;
            i += 2;
            let von = i;
            // Nur schlichte Zeichen: keine Umschreibungen wie &amp;, keine Umbrüche
            while b.get(i).is_some_and(|c| *c != strich && matches!(c, b' '..=b'~') && !matches!(c, b'&' | b'<')) {
                i += 1;
            }
            if b.get(i) != Some(&strich) {
                return None;
            }
            a.liste[a.anzahl] = (feld, &text[von..i]);
            a.anzahl += 1;
            i += 1;
        }
        dazu(&a)?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GUT: &str = "<model><mesh>\n<vertices>\n <vertex x=\"1\" y='-2.5' z=\"1e-3\" />\n</vertices><triangles><triangle v1=\"0\" v2=\"0\" v3=\"0\" pid=\"3\" p1=\"1\" paint_color=\"4C\"/></triangles></mesh></model>";

    #[test]
    fn uebliches_netz() {
        let g = trennen(GUT).unwrap();
        assert_eq!(g.text, "<model><mesh>\n<vertices/><triangles/></mesh></model>");
        assert_eq!(g.punkte[&g.text.find("<vertices/>").unwrap()], [[1.0, -2.5, 0.001]]);
        let d = &g.dreiecke[&g.text.find("<triangles/>").unwrap()];
        assert_eq!(*d, Dreiecke { ecken: vec![[0; 3]], farbe: vec![(Some(3), Some(1))], bemalung: vec![Some("4C".into())], zeichen: 2 });
    }

    #[test]
    fn farbe_und_bemalung_erst_wenn_noetig() {
        let mut d = Dreiecke::default();
        d.dazu([0; 3], (None, None), Some(""));
        assert!(d.farbe.is_empty() && d.bemalung.is_empty());
        d.dazu([1; 3], (None, Some(2)), None);
        d.dazu([2; 3], (None, None), Some("8"));
        assert_eq!(d.farbe, [(None, None), (None, Some(2)), (None, None)]);
        assert_eq!(d.bemalung, [None, None, Some("8".into())]);
    }

    #[test]
    fn ungewoehnliches_bleibt_beim_xml_leser() {
        for (alt, neu) in [
            ("x=\"1\"", "x=\"&#49;\""),
            ("x=\"1\"", "x=\"1\" x=\"1\""),
            ("x=\"1\"", "x=\"eins\""),
            ("x=\"1\"", "p:x=\"1\""),
            ("x=\"1\" y", "x=\"1\"y"),
            ("x=\"1\"", ""),
            (" />", "></vertex>"),
            (" />", " / >"),
            ("\n</vertices>", "Text</vertices>"),
            ("</vertices>", "</vertices >"),
            ("<vertex x", "<vertexx x"),
        ] {
            let t = GUT.replacen(alt, neu, 1);
            assert_ne!(t, GUT);
            assert!(trennen(&t).is_none_or(|g| g.punkte.is_empty()), "{t}");
        }
        assert!(trennen(&format!("<!-- x -->{GUT}")).is_none());
        assert!(trennen(&format!("{GUT}<?x <vertices></vertices>?>")).is_none());
        // Mittendrin abgeschnitten
        for n in 0..GUT.len() {
            let _ = trennen(&GUT[..n]);
        }
    }
}
