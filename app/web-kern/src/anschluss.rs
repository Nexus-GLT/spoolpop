//! Schmaler Anschluss für JavaScript (`src/web/kernWorker.ts`), ohne zusätzliche Bibliothek.
//!
//! Ablauf: Platz holen (`platz`), Name, Angaben und Rohdaten hineinschreiben, `rufen`,
//! danach die Antwort über `antwort_ort` und `antwort_laenge` abholen.

use std::cell::{RefCell, UnsafeCell};

use crate::{Antwort, Kern};

thread_local! {
    // Kein RefCell: Stolpert der Kern mitten in einem Befehl, bliebe es für immer gesperrt und das
    // geöffnete Modell wäre verloren. Es rechnet immer nur ein Befehl.
    static KERN: UnsafeCell<Kern> = UnsafeCell::default();
    static ANTWORT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static ABSTURZ: RefCell<String> = const { RefCell::new(String::new()) };
}

/// Merkt sich, wo der Kern gestolpert ist (kommt in den Fehlerbericht)
#[no_mangle]
pub extern "C" fn starten() {
    std::panic::set_hook(Box::new(|info| {
        ABSTURZ.with(|a| *a.borrow_mut() = info.to_string());
    }));
}

/// Speicher für `laenge` Bytes; `rufen` gibt ihn wieder frei
#[no_mangle]
pub extern "C" fn platz(laenge: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; laenge].into_boxed_slice()) as *mut u8
}

/// Nimmt einen mit `platz` geholten Speicher zurück.
///
/// # Safety
/// `ort` und `laenge` stammen aus genau einem Aufruf von `platz`.
unsafe fn nehmen(ort: *mut u8, laenge: usize) -> Box<[u8]> {
    unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ort, laenge)) }
}

fn ablegen(daten: Vec<u8>) {
    ANTWORT.with(|a| *a.borrow_mut() = daten);
}

/// Führt einen Befehl aus. 0 = Antwort ist JSON, 1 = Bytes, 2 = Fehlertext.
///
/// # Safety
/// Alle drei Bereiche wurden mit `platz` geholt und gehören danach dem Kern. Kein zweiter Aufruf,
/// solange einer läuft (der Worker arbeitet Befehle nacheinander ab).
#[no_mangle]
pub unsafe extern "C" fn rufen(name: *mut u8, name_n: usize, angaben: *mut u8, angaben_n: usize, roh: *mut u8, roh_n: usize) -> u32 {
    let (name, angaben, roh) = unsafe { (nehmen(name, name_n), nehmen(angaben, angaben_n), nehmen(roh, roh_n)) };
    let ergebnis = serde_json::from_slice(&angaben)
        .map_err(|e| format!("Interner Fehler (Angaben: {e})"))
        .and_then(|a| KERN.with(|k| unsafe { &mut *k.get() }.rufen(&String::from_utf8_lossy(&name), &a, &roh)));
    let (art, daten) = match ergebnis {
        Ok(Antwort::Json(d)) => (0, d),
        Ok(Antwort::Bytes(d)) => (1, d),
        Err(t) => (2, t.into_bytes()),
    };
    ablegen(daten);
    art
}

#[no_mangle]
pub extern "C" fn antwort_ort() -> *const u8 {
    ANTWORT.with(|a| a.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn antwort_laenge() -> usize {
    ANTWORT.with(|a| a.borrow().len())
}

/// Antwort abgeholt: Speicher freigeben
#[no_mangle]
pub extern "C" fn antwort_weg() {
    ablegen(Vec::new());
}

/// Nach einem Absturz: legt den Absturztext als Antwort bereit
#[no_mangle]
pub extern "C" fn absturztext() {
    ablegen(ABSTURZ.with(|a| std::mem::take(&mut *a.borrow_mut())).into_bytes());
}
