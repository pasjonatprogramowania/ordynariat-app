//! Menedżer tunelu Cloudflare (quick tunnel) dla trybu `tunnel` (ADR-0109 pkt 3).
//!
//! Proces `cloudflared` jest potomny i jest zatrzymywany razem z transmisją
//! (drop lub `stop`); adres tunelu nie jest logowany.

use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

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
}

impl std::fmt::Display for CloudflaredError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Spawn(why) => write!(f, "nie udało się uruchomić cloudflared: {why}"),
            Self::Timeout => f.write_str("cloudflared nie podał adresu tunelu w czasie"),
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
    pub fn start(
        binary: &Path,
        local_url: &str,
        timeout: Duration,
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
        match rx.recv_timeout(timeout) {
            Ok(url) => Ok(Self { child, url }),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                Err(CloudflaredError::Timeout)
            }
        }
    }

    /// Publiczny adres HTTPS tunelu.
    pub fn url(&self) -> &str {
        &self.url
    }

    /// Zatrzymuje proces tunelu (to samo, co drop).
    pub fn stop(self) {}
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
}
