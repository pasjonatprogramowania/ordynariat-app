//! Menedżer tunelu Cloudflare (quick tunnel) dla trybu `tunnel` (ADR-0109 pkt 3).
//!
//! Proces `cloudflared` jest potomny i jest zatrzymywany razem z transmisją
//! (drop lub `stop`); adres tunelu nie jest logowany.

use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

/// Co ile start tunelu sprawdza flagę anulowania (zatrzymanie widoczne najwyżej
/// po dwóch sprawdzeniach).
const CANCEL_CHECK: Duration = Duration::from_millis(250);

/// Wyciąga publiczny adres quick tunnel z linii wyjścia `cloudflared`.
pub fn parse_tunnel_url(line: &str) -> Option<String> {
    let start = line.find("https://")?;
    let rest = &line[start + "https://".len()..];
    let host_len = rest
        .find(|c: char| !(c.is_ascii_alphanumeric() || c == '.' || c == '-'))
        .unwrap_or(rest.len());
    let host = &rest[..host_len];
    if host.ends_with(".trycloudflare.com") && host.len() > ".trycloudflare.com".len() {
        Some(format!("https://{host}"))
    } else {
        None
    }
}

/// Błąd uruchomienia tunelu.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CloudflaredError {
    /// Nie udało się uruchomić procesu.
    Spawn(String),
    /// Proces nie wypisał adresu w podanym czasie.
    Timeout,
    /// Start przerwany zatrzymaniem transmisji.
    Cancelled,
}

impl std::fmt::Display for CloudflaredError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Spawn(why) => write!(f, "nie udało się uruchomić cloudflared: {why}"),
            Self::Timeout => f.write_str("cloudflared nie podał adresu tunelu w czasie"),
            Self::Cancelled => f.write_str("start tunelu anulowany"),
        }
    }
}

impl std::error::Error for CloudflaredError {}

/// Działający proces `cloudflared` z publicznym adresem HTTPS.
#[derive(Debug)]
pub struct Cloudflared {
    child: Child,
    url: String,
}

impl Cloudflared {
    /// Uruchamia `cloudflared tunnel --url <local_url> --no-autoupdate` i czeka na adres.
    ///
    /// `cancel` przerywa czekanie (start sprawdza ją co [`CANCEL_CHECK`]) i zabija proces.
    pub fn start(
        binary: &Path,
        local_url: &str,
        timeout: Duration,
        cancel: &AtomicBool,
    ) -> Result<Self, CloudflaredError> {
        let mut command = Command::new(binary);
        command
            .args(["tunnel", "--url", local_url, "--no-autoupdate"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        let mut child = crate::child_guard::spawn_guarded(command)
            .map_err(|error| CloudflaredError::Spawn(error.to_string()))?;
        let Some(stderr) = child.stderr.take() else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(CloudflaredError::Spawn("brak strumienia stderr".into()));
        };
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let reader = BufReader::new(stderr);
            let mut lines = reader.lines();
            for line in lines.by_ref().map_while(Result::ok) {
                if let Some(url) = parse_tunnel_url(&line) {
                    let _ = tx.send(url);
                    break;
                }
            }
            // Drenuje resztę wyjścia, żeby cloudflared nie zablokował się na pełnym potoku.
            for _ in lines {}
        });
        match wait_for_url(&rx, timeout, cancel) {
            Ok(url) => Ok(Self { child, url }),
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                Err(error)
            }
        }
    }

    /// Publiczny adres HTTPS tunelu.
    pub fn url(&self) -> &str {
        &self.url
    }

    /// Czy proces tunelu nadal działa (zakończony proces jest zwalniany).
    pub fn is_running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    /// Zatrzymuje proces tunelu (to samo, co drop).
    pub fn stop(self) {}
}

/// Czeka na adres tunelu z wątku czytającego; przerywa po anulowaniu albo limicie czasu.
fn wait_for_url(
    rx: &mpsc::Receiver<String>,
    timeout: Duration,
    cancel: &AtomicBool,
) -> Result<String, CloudflaredError> {
    let deadline = Instant::now() + timeout;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err(CloudflaredError::Cancelled);
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(CloudflaredError::Timeout);
        }
        match rx.recv_timeout(left.min(CANCEL_CHECK)) {
            Ok(url) => return Ok(url),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return Err(CloudflaredError::Timeout),
        }
    }
}

impl Drop for Cloudflared {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_url_from_cloudflared_output() {
        let line = "2026-12-20T10:00:00Z INF |  https://random-words-123.trycloudflare.com   |";
        assert_eq!(
            parse_tunnel_url(line).as_deref(),
            Some("https://random-words-123.trycloudflare.com")
        );
    }

    #[test]
    fn ignores_other_urls_and_plain_hosts() {
        assert_eq!(parse_tunnel_url("https://example.com"), None);
        assert_eq!(
            parse_tunnel_url("https://api.trycloudflare.com.evil.com"),
            None
        );
        assert_eq!(parse_tunnel_url("brak adresu"), None);
    }

    #[test]
    fn wait_for_url_returns_the_address_from_the_reader() {
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let _ = tx.send("https://slow-words.trycloudflare.com".to_string());
        });
        let url =
            wait_for_url(&rx, Duration::from_secs(5), &AtomicBool::new(false)).expect("adres");
        assert_eq!(url, "https://slow-words.trycloudflare.com");
    }

    #[test]
    fn wait_for_url_gives_up_after_the_timeout() {
        let (_tx, rx) = mpsc::channel::<String>();
        let began = Instant::now();
        let result = wait_for_url(&rx, Duration::from_millis(50), &AtomicBool::new(false));
        assert_eq!(result, Err(CloudflaredError::Timeout));
        assert!(began.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn wait_for_url_observes_cancel_long_before_the_timeout() {
        let (_tx, rx) = mpsc::channel::<String>();
        let cancel = std::sync::Arc::new(AtomicBool::new(false));
        let setter = {
            let cancel = std::sync::Arc::clone(&cancel);
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(50));
                cancel.store(true, Ordering::SeqCst);
            })
        };
        let began = Instant::now();
        let result = wait_for_url(&rx, Duration::from_secs(30), &cancel);
        setter.join().expect("wątek anulowania");
        assert_eq!(result, Err(CloudflaredError::Cancelled));
        // Zapas na obciążoną maszynę CI: liczy się tylko, że nie czekamy 30 s limitu.
        assert!(
            began.elapsed() < Duration::from_secs(5),
            "anulowanie trwało {:?}",
            began.elapsed()
        );
    }

    /// Proces testowy żyjący kilka sekund (bez sieci poza pętlą zwrotną).
    fn spawn_sleeper() -> Child {
        if cfg!(windows) {
            Command::new("cmd")
                .args(["/C", "ping -n 30 127.0.0.1 >NUL"])
                .spawn()
                .expect("proces testowy")
        } else {
            Command::new("sh")
                .args(["-c", "sleep 30"])
                .spawn()
                .expect("proces testowy")
        }
    }

    #[test]
    fn is_running_follows_the_process_lifecycle() {
        let mut tunnel = Cloudflared {
            child: spawn_sleeper(),
            url: "https://test.trycloudflare.com".to_string(),
        };
        assert!(tunnel.is_running());
        tunnel.child.kill().expect("zabicie procesu testowego");
        let deadline = Instant::now() + Duration::from_secs(5);
        while tunnel.is_running() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        assert!(!tunnel.is_running());
    }
}
