//! Punkt wejścia aplikacji nadawcy. Okno Tauri 2 (ADR-0105) dojdzie w części E;
//! na razie tylko informacja o wersji — rdzeń jest w bibliotece i ma testy.

fn main() {
    println!(
        "{} {} — nadawca transmisji tłumaczenia mszy (ADR-0105). Interfejs w przygotowaniu.",
        env!("CARGO_PKG_NAME"),
        env!("CARGO_PKG_VERSION")
    );
}
