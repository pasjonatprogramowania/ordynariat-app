//! Limit „najwyżej jedna transmisja” po stronie nadawcy (ADR-0105 pkt 2).
//!
//! Serwer egzekwuje limit niezależnie (Icecast odrzuca drugie źródło na punkcie
//! montowania); ten strażnik nie pozwala uruchomić dwóch potoków w jednej aplikacji.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

/// Błąd startu: transmisja już trwa.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AlreadyLive;

impl std::fmt::Display for AlreadyLive {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("transmisja już trwa")
    }
}

impl std::error::Error for AlreadyLive {}

/// Gniazdo jednej transmisji; klonowanie dzieli ten sam stan.
#[derive(Clone, Debug, Default)]
pub struct BroadcastSlot {
    live: Arc<AtomicBool>,
}

/// Trwająca transmisja; zwolnienie (drop) kończy ją i zwalnia gniazdo.
#[derive(Debug)]
pub struct BroadcastGuard {
    live: Arc<AtomicBool>,
}

impl BroadcastSlot {
    /// Nowe, wolne gniazdo.
    pub fn new() -> Self {
        Self::default()
    }

    /// Zajmuje gniazdo albo zwraca [`AlreadyLive`], gdy transmisja już trwa.
    pub fn try_start(&self) -> Result<BroadcastGuard, AlreadyLive> {
        self.live
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| BroadcastGuard {
                live: Arc::clone(&self.live),
            })
            .map_err(|_| AlreadyLive)
    }

    /// Czy transmisja trwa.
    pub fn is_live(&self) -> bool {
        self.live.load(Ordering::Acquire)
    }
}

impl Drop for BroadcastGuard {
    fn drop(&mut self) {
        self.live.store(false, Ordering::Release);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;

    #[test]
    fn second_broadcast_is_rejected_until_first_stops() {
        let slot = BroadcastSlot::new();
        let first = slot.try_start().expect("pierwsza transmisja");
        assert!(slot.is_live());
        assert_eq!(slot.try_start().unwrap_err(), AlreadyLive);
        drop(first);
        assert!(!slot.is_live());
        assert!(slot.try_start().is_ok());
    }

    #[test]
    fn only_one_of_many_concurrent_starts_wins() {
        let slot = BroadcastSlot::new();
        let handles: Vec<_> = (0..16)
            .map(|_| {
                let slot = slot.clone();
                thread::spawn(move || slot.try_start().ok().map(std::mem::forget).is_some())
            })
            .collect();
        let winners = handles
            .into_iter()
            .map(|h| h.join().expect("wątek"))
            .filter(|won| *won)
            .count();
        assert_eq!(winners, 1);
    }
}
