//! Źródło „Plik lub link” (ADR-0146): dźwięk z odtwarzacza w oknie zamiast mikrofonu.

use broadcaster::child_guard::spawn_guarded;
use broadcaster::live::PcmSource;
use std::collections::VecDeque;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// Najwięcej dźwięku czekającego na potok (ok. 30 s); starszy wypada jak w mikrofonie.
const BUFFER_SAMPLES: usize = 30 * 24_000;
/// Najdłuższe pobieranie; półtorej godziny mszy schodzi zwykle w kilkanaście sekund.
const FETCH_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// Dźwięk z odtwarzacza: okno dokłada próbki, transmisja je zabiera.
#[derive(Clone, Default)]
pub struct Player {
    samples: Arc<Mutex<VecDeque<f32>>>,
}

impl Player {
    fn lock(&self) -> MutexGuard<'_, VecDeque<f32>> {
        self.samples
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Dokłada próbki `f32` (little-endian, mono) w częstotliwości transmisji.
    pub fn push(&self, bytes: &[u8]) {
        let mut samples = self.lock();
        samples.extend(
            bytes
                .as_chunks()
                .0
                .iter()
                .map(|sample| f32::from_le_bytes(*sample))
                .map(|sample| if sample.is_finite() { sample } else { 0.0 }),
        );
        let extra = samples.len().saturating_sub(BUFFER_SAMPLES);
        samples.drain(..extra);
    }

    /// Wejście nowej transmisji; dźwięk sprzed jej startu przepada.
    pub fn source(&self) -> Box<dyn PcmSource> {
        self.lock().clear();
        Box::new(self.clone())
    }
}

impl PcmSource for Player {
    fn read(&mut self, max: usize) -> Vec<f32> {
        let mut samples = self.lock();
        let count = max.min(samples.len());
        samples.drain(..count).collect()
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Folder na pobrany plik; znika razem z wartością.
struct Download(PathBuf);

impl Drop for Download {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Na Windows `yt-dlp.exe` pracuje w procesie potomnym: samo `kill` zostawiłoby pobieranie.
fn stop_with_children(child: &mut Child) {
    #[cfg(windows)]
    {
        let mut command = Command::new("taskkill");
        command.args(["/PID", &child.id().to_string(), "/T", "/F"]);
        let _ = broadcaster::local_adapters::hide_console(&mut command).output();
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Pobiera sam dźwięk spod linku programem `yt-dlp` i oddaje zawartość pliku.
pub fn fetch_link(program: &Path, url: &str) -> Result<Vec<u8>, String> {
    let url = url.trim();
    if !url.starts_with("https://") {
        return Err("Wklej cały adres filmu, zaczynający się od https://.".to_string());
    }
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let number = NEXT.fetch_add(1, Ordering::Relaxed);
    let name = format!("nadawca-link-{}-{number}", std::process::id());
    let folder = Download(std::env::temp_dir().join(name));
    let _ = std::fs::remove_dir_all(&folder.0);
    std::fs::create_dir_all(&folder.0).map_err(|error| error.to_string())?;
    let mut command = Command::new(program);
    command
        .args([
            "--ignore-config",
            "--no-playlist",
            "--no-progress",
            "--quiet",
            "--no-warnings",
        ])
        // Transmisja na żywo nagrywałaby się do jej końca, a cały plik trafia do pamięci.
        .args(["--match-filters", "!is_live", "--max-filesize", "500M"])
        .args(["-f", "bestaudio[ext=m4a]/bestaudio/best", "-o"])
        .arg(folder.0.join("dzwiek.%(ext)s"))
        // Adres po `--` nie może zostać odczytany jako opcja programu.
        .args(["--", url])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    let mut child = spawn_guarded(command).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            "Do linków potrzebny jest program yt-dlp. Zainstaluj go albo wybierz plik z dysku."
                .to_string()
        } else {
            format!("Nie udało się uruchomić yt-dlp: {error}")
        }
    })?;
    let started = Instant::now();
    let status = loop {
        match child.try_wait().map_err(|error| error.to_string())? {
            Some(status) => break status,
            None if started.elapsed() > FETCH_TIMEOUT => {
                stop_with_children(&mut child);
                return Err("Pobieranie trwało za długo i zostało przerwane.".to_string());
            }
            None => std::thread::sleep(Duration::from_millis(100)),
        }
    };
    let file = std::fs::read_dir(&folder.0)
        .ok()
        .and_then(|mut files| files.next()?.ok())
        .map(|file| file.path());
    match file {
        Some(file) if status.success() => std::fs::read(file).map_err(|error| error.to_string()),
        None if status.success() => Err(
            "Link prowadzi do transmisji na żywo albo do zbyt dużego pliku (ponad 500 MB)."
                .to_string(),
        ),
        _ => {
            let mut reason = Vec::new();
            if let Some(mut errors) = child.stderr.take() {
                let _ = errors.read_to_end(&mut reason);
            }
            let reason = String::from_utf8_lossy(&reason);
            let reason = reason.trim().lines().last().unwrap_or("nieznany błąd");
            Err(format!("Nie udało się pobrać dźwięku spod linku: {reason}"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bytes(samples: &[f32]) -> Vec<u8> {
        samples
            .iter()
            .flat_map(|sample| sample.to_le_bytes())
            .collect()
    }

    #[test]
    fn the_broadcast_gets_what_the_player_plays_after_the_start() {
        let player = Player::default();
        player.push(&bytes(&[0.9; 10]));
        let mut source = player.source();
        player.push(&bytes(&[0.1, f32::NAN, 0.3]));
        assert_eq!(source.read(2), [0.1, 0.0]);
        assert_eq!(source.read(100), [0.3]);
        assert!(source.read(100).is_empty());
    }

    #[test]
    fn a_stopped_broadcast_does_not_fill_the_memory() {
        let player = Player::default();
        player.push(&bytes(&vec![0.1; BUFFER_SAMPLES]));
        player.push(&bytes(&[0.7]));
        let samples = player.lock();
        assert_eq!(samples.len(), BUFFER_SAMPLES);
        assert_eq!(samples.back(), Some(&0.7));
    }

    #[test]
    fn a_link_must_be_https_and_a_missing_program_is_explained() {
        let missing = Path::new("brak-takiego-programu-yt-dlp");
        for link in ["", "--exec=calc", "file:///c:/x", "http://example.com/a"] {
            assert!(fetch_link(missing, link).unwrap_err().contains("https://"));
        }
        let error = fetch_link(missing, "https://example.com/a").unwrap_err();
        assert!(error.contains("yt-dlp"), "{error}");
    }
}
