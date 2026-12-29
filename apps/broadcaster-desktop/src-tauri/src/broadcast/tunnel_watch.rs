//! Nadzór nad procesem tunelu (#960): martwy proces jest uruchamiany od nowa, a lokalny
//! serwer strumienia i reszta transmisji działają dalej.

use super::{TunnelProcess, TunnelStarter, lock};
use broadcaster::session_log;
use serde_json::json;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// Co ile sprawdzamy proces tunelu.
const CHECK: Duration = Duration::from_millis(200);

/// Zasady ponownego startu tunelu.
#[derive(Debug, Clone)]
pub struct TunnelRetry {
    /// Przerwa przed każdą kolejną próbą; liczba pozycji to limit prób.
    pub delays: Vec<Duration>,
    /// Po tak długim działaniu tunelu próby liczą się od nowa. Krótsze życie nie zeruje
    /// licznika, więc proces padający w kółko nie jest ponawiany bez końca.
    pub stable_after: Duration,
}

impl Default for TunnelRetry {
    fn default() -> Self {
        Self {
            delays: [1, 2, 4, 8, 16].map(Duration::from_secs).to_vec(),
            stable_after: Duration::from_secs(60),
        }
    }
}

/// Stan tunelu widziany przez okno.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) enum TunnelState {
    /// Działa; `address_changed` po co najmniej jednym ponownym starcie.
    Running { url: String, address_changed: bool },
    /// Trwa ponowny start: starego adresu nie pokazujemy.
    #[default]
    Restarting,
    /// Limit prób wyczerpany.
    Dead,
}

#[derive(Default)]
struct Shared {
    process: Option<Box<dyn TunnelProcess>>,
    state: TunnelState,
}

/// Wszystko, czego trzeba do ponownego startu tunelu.
pub(super) struct Restarter {
    pub starter: TunnelStarter,
    pub explicit: Option<PathBuf>,
    pub local_url: String,
    /// Ścieżka strumienia doklejana do publicznego adresu.
    pub path: String,
    pub retry: TunnelRetry,
}

/// Właściciel procesu tunelu i wątku, który go pilnuje; `drop` kończy oba.
pub(super) struct TunnelWatch {
    shared: Arc<Mutex<Shared>>,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl TunnelWatch {
    /// Przejmuje działający proces i zaczyna go pilnować.
    pub fn start(
        process: Box<dyn TunnelProcess>,
        restarter: Restarter,
    ) -> Result<Self, std::io::Error> {
        let url = format!("{}{}", process.public_url(), restarter.path);
        let shared = Arc::new(Mutex::new(Shared {
            process: Some(process),
            state: TunnelState::Running {
                url,
                address_changed: false,
            },
        }));
        let stop = Arc::new(AtomicBool::new(false));
        let thread = {
            let (shared, stop) = (Arc::clone(&shared), Arc::clone(&stop));
            thread::Builder::new()
                .name("tunnel-watch".to_string())
                .spawn(move || watch(&shared, &stop, &restarter))?
        };
        Ok(Self {
            shared,
            stop,
            thread: Some(thread),
        })
    }

    /// Bieżący stan tunelu.
    pub fn state(&self) -> TunnelState {
        lock(&self.shared).state.clone()
    }
}

impl Drop for TunnelWatch {
    fn drop(&mut self) {
        // Flaga przerywa też trwający start; join gwarantuje, że nie powstanie nowy proces.
        self.stop.store(true, Ordering::SeqCst);
        if let Some(thread) = self.thread.take() {
            thread.thread().unpark();
            let _ = thread.join();
        }
        let process = lock(&self.shared).process.take();
        drop(process);
    }
}

/// Czeka podany czas; `false`, gdy w tym czasie przyszło zatrzymanie.
fn pause(stop: &AtomicBool, duration: Duration) -> bool {
    let began = Instant::now();
    loop {
        if stop.load(Ordering::SeqCst) {
            return false;
        }
        let left = duration.saturating_sub(began.elapsed());
        if left.is_zero() {
            return true;
        }
        thread::park_timeout(left);
    }
}

/// Pętla wątku nadzoru. Adresu tunelu nie zapisujemy w dzienniku.
fn watch(shared: &Mutex<Shared>, stop: &AtomicBool, restarter: &Restarter) {
    let mut attempts = 0;
    let mut since = Instant::now();
    while pause(stop, CHECK) {
        let dead = {
            let mut shared = lock(shared);
            let running = shared
                .process
                .as_mut()
                .is_some_and(|process| process.is_running());
            if running {
                None
            } else {
                shared.state = TunnelState::Restarting;
                Some(shared.process.take())
            }
        };
        let Some(dead) = dead else {
            continue;
        };
        drop(dead);
        session_log::event("tunnel_died", json!({}));
        if since.elapsed() >= restarter.retry.stable_after {
            attempts = 0;
        }
        let process = loop {
            let Some(delay) = restarter.retry.delays.get(attempts) else {
                lock(shared).state = TunnelState::Dead;
                session_log::event("tunnel_gave_up", json!({ "attempts": attempts }));
                return;
            };
            attempts += 1;
            if !pause(stop, *delay) {
                return;
            }
            let started =
                (restarter.starter)(restarter.explicit.as_deref(), &restarter.local_url, stop);
            match started {
                Ok(process) => break process,
                Err(error) => {
                    session_log::event("tunnel_restart_failed", json!({ "error": error }));
                }
            }
        };
        // Proces oddany po zatrzymaniu jest od razu zamykany.
        if stop.load(Ordering::SeqCst) {
            return;
        }
        since = Instant::now();
        let url = format!("{}{}", process.public_url(), restarter.path);
        let mut shared = lock(shared);
        shared.process = Some(process);
        shared.state = TunnelState::Running {
            url,
            address_changed: true,
        };
        drop(shared);
        session_log::event("tunnel_restarted", json!({ "attempts": attempts }));
    }
}
