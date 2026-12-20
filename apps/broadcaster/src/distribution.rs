//! Przełączanie trybów dystrybucji transmisji (ADR-0109 pkt 3).
//!
//! Tryb można zmienić tylko przy zatrzymanej transmisji: stop → zmiana sinka → start.
//! Hot-swap w trakcie nadawania jest odrzucany.

use crate::session::{AlreadyLive, BroadcastGuard, BroadcastSlot};
use std::sync::Mutex;

/// Sposób dystrybucji strumienia.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DistributionMode {
    /// Icecast na serwerze (ADR-0105).
    Server,
    /// Wbudowany serwer HTTP + tunel Cloudflare (ADR-0109).
    Tunnel,
}

impl DistributionMode {
    /// Wartość zapisywana w ustawieniach i pokazywana w UI.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Server => "server",
            Self::Tunnel => "tunnel",
        }
    }
}

/// Próba zmiany trybu w trakcie transmisji.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LiveBroadcast;

impl std::fmt::Display for LiveBroadcast {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("nie można zmienić dystrybucji w trakcie transmisji")
    }
}

impl std::error::Error for LiveBroadcast {}

/// Wybrany tryb dystrybucji i gniazdo jednej transmisji.
#[derive(Debug)]
pub struct Distribution {
    slot: BroadcastSlot,
    mode: Mutex<DistributionMode>,
}

impl Distribution {
    /// Nowy stan z wybranym trybem i wolnym gniazdem.
    pub fn new(mode: DistributionMode) -> Self {
        Self {
            slot: BroadcastSlot::new(),
            mode: Mutex::new(mode),
        }
    }

    /// Bieżący tryb dystrybucji.
    pub fn mode(&self) -> DistributionMode {
        *self.mode.lock().unwrap_or_else(|error| error.into_inner())
    }

    /// Czy transmisja trwa.
    pub fn is_live(&self) -> bool {
        self.slot.is_live()
    }

    /// Zajmuje gniazdo transmisji (druga równoczesna dostaje [`AlreadyLive`]).
    pub fn start(&self) -> Result<BroadcastGuard, AlreadyLive> {
        self.slot.try_start()
    }

    /// Zmienia tryb; w trakcie transmisji zwraca [`LiveBroadcast`] i nie zmienia trybu.
    pub fn switch(&self, mode: DistributionMode) -> Result<(), LiveBroadcast> {
        let mut current = self.mode.lock().unwrap_or_else(|error| error.into_inner());
        if self.slot.is_live() {
            return Err(LiveBroadcast);
        }
        *current = mode;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn switch_when_stopped_changes_mode() {
        let distribution = Distribution::new(DistributionMode::Server);
        assert_eq!(distribution.mode(), DistributionMode::Server);
        distribution.switch(DistributionMode::Tunnel).unwrap();
        assert_eq!(distribution.mode(), DistributionMode::Tunnel);
        assert_eq!(distribution.mode().as_str(), "tunnel");
    }

    #[test]
    fn switch_while_live_is_rejected_and_keeps_mode() {
        let distribution = Distribution::new(DistributionMode::Server);
        let _guard = distribution.start().expect("start");
        assert!(distribution.is_live());
        assert_eq!(
            distribution.switch(DistributionMode::Tunnel),
            Err(LiveBroadcast)
        );
        assert_eq!(distribution.mode(), DistributionMode::Server);
    }

    #[test]
    fn after_stop_switch_and_start_again() {
        let distribution = Distribution::new(DistributionMode::Server);
        let guard = distribution.start().expect("pierwszy start");
        drop(guard);
        assert!(!distribution.is_live());
        distribution.switch(DistributionMode::Tunnel).unwrap();
        let guard = distribution.start().expect("start po zmianie");
        assert_eq!(
            distribution.switch(DistributionMode::Server),
            Err(LiveBroadcast)
        );
        drop(guard);
        distribution.switch(DistributionMode::Server).unwrap();
        assert_eq!(distribution.mode(), DistributionMode::Server);
    }

    #[test]
    fn second_start_is_rejected_until_stop() {
        let distribution = Distribution::new(DistributionMode::Tunnel);
        let guard = distribution.start().expect("start");
        assert!(distribution.start().is_err());
        drop(guard);
        assert!(distribution.start().is_ok());
    }
}
