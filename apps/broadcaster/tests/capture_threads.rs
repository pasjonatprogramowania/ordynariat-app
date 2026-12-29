//! Pytania o mikrofony z krótkich wątków. Osobny plik, bo liczy się pierwszy wątek w procesie.

use broadcaster::capture::list_input_devices;

/// Mutacja: bez stałego wątku trzymającego usługi audio Windows następne wątki mogą zakończyć
/// proces błędem dostępu do pamięci.
#[test]
fn devices_can_be_listed_from_threads_that_end() {
    for _ in 0..20 {
        // Wynik zależy od maszyny (CI nie ma mikrofonu); liczy się, że proces żyje.
        let threads: Vec<_> = (0..4)
            .map(|_| std::thread::spawn(|| drop(list_input_devices())))
            .collect();
        for thread in threads {
            thread.join().expect("wątek");
        }
    }
}
