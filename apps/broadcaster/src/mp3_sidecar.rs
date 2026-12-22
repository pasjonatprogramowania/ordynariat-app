//! Sidecar enkoder MP3 (ffmpeg albo lame) i token sesji tunelu (ADR-0109).
//!
//! Enkoder działa jako długowieczny proces na czas sesji: PCM mono `f32` trafia jako
//! `s16le` na stdin, a gotowy strumień MP3 wraca przez stdout czytany w osobnym wątku.
//! Zero `unsafe`, tylko `std`.

use crate::sink::SinkError;
use crate::tunnel::Mp3Encoder;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, TryRecvError, sync_channel};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// Domyślna przepływność strumienia MP3 w kb/s.
pub const DEFAULT_MP3_BITRATE_KBPS: u32 = 64;

/// Domyślna częstotliwość próbkowania wejścia PCM w Hz.
pub const DEFAULT_SAMPLE_RATE: u32 = 16_000;

/// Maksymalna długość komunikatu błędu stderr w [`SinkError::Io`].
const MAX_STDERR_CHARS: usize = 500;

/// Ile czekamy na pierwszą porcję MP3 sesji. Potem `encode` nie czeka: zabiera
/// to, co enkoder już oddał, a resztę dociągnie następne wywołanie (pacer wysyła
/// porcje w czasie rzeczywistym, więc czekanie opóźniałoby cały strumień).
const OUTPUT_TIMEOUT: Duration = Duration::from_secs(1);

/// Ile czekamy na zakończenie procesu przy [`SidecarMp3Encoder::stop`], nim go zabijemy.
const STOP_TIMEOUT: Duration = Duration::from_secs(1);

/// Ile porcji MP3 może czekać w kanale, zanim wątek czytający przestanie czytać.
const OUTPUT_QUEUE_CHUNKS: usize = 64;

/// Ile ostatnich bajtów stderr trzymamy do komunikatu błędu.
const STDERR_LIMIT: usize = 8 * 1024;

/// Program enkodera MP3 uruchamiany jako sidecar.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EncoderKind {
    /// `ffmpeg` czytający `s16le` z `pipe:0` i piszący MP3 na `pipe:1`.
    Ffmpeg,
    /// `lame` czytający surowy PCM ze stdin i piszący MP3 na stdout.
    Lame,
}

/// Konfiguracja procesu enkodera MP3.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mp3SidecarConfig {
    /// Ścieżka albo nazwa programu (`ffmpeg`, `lame`).
    pub binary: PathBuf,
    /// Rodzaj enkodera decydujący o argumentach.
    pub kind: EncoderKind,
    /// Częstotliwość próbkowania wejścia PCM w Hz.
    pub sample_rate: u32,
    /// Przepływność wyjścia MP3 w kb/s.
    pub bitrate_kbps: u32,
    /// Dodatkowe argumenty dopisane na końcu.
    pub extra_args: Vec<String>,
}

impl Mp3SidecarConfig {
    /// Konfiguracja z domyślnymi parametrami strumienia (16 kHz, 64 kb/s).
    pub fn new(binary: PathBuf, kind: EncoderKind) -> Self {
        Self {
            binary,
            kind,
            sample_rate: DEFAULT_SAMPLE_RATE,
            bitrate_kbps: DEFAULT_MP3_BITRATE_KBPS,
            extra_args: Vec::new(),
        }
    }
}

/// Argumenty procesu enkodera: PCM mono `s16le` na stdin, MP3 na stdout.
pub fn build_args(config: &Mp3SidecarConfig) -> Vec<String> {
    let rate = config.sample_rate.to_string();
    let bitrate = config.bitrate_kbps.to_string();
    let mut args: Vec<String> = match config.kind {
        EncoderKind::Ffmpeg => vec![
            "-hide_banner".into(),
            "-loglevel".into(),
            "error".into(),
            "-f".into(),
            "s16le".into(),
            "-ar".into(),
            rate,
            "-ac".into(),
            "1".into(),
            // Bez analizy wejścia i buforowania: domyślnie ffmpeg czyta sekundy PCM,
            // zanim odda pierwszą ramkę MP3 (issue #668, pomiar z ffmpeg 8).
            "-probesize".into(),
            "32".into(),
            "-analyzeduration".into(),
            "0".into(),
            "-fflags".into(),
            "+nobuffer".into(),
            "-i".into(),
            "pipe:0".into(),
            "-b:a".into(),
            format!("{bitrate}k"),
            // Strumień bez nagłówka ID3/Xing (żadnych metadanych w środku) i z natychmiastowym
            // opróżnianiem pakietów, żeby MP3 płynął na bieżąco (issue #668).
            "-write_xing".into(),
            "0".into(),
            "-id3v2_version".into(),
            "0".into(),
            "-flush_packets".into(),
            "1".into(),
            "-f".into(),
            "mp3".into(),
            "pipe:1".into(),
        ],
        EncoderKind::Lame => {
            // lame podaje próbkowanie w kHz ("16", "44.1").
            let rate_khz = format!("{}", f64::from(config.sample_rate) / 1000.0);
            vec![
                "--silent".into(),
                "-r".into(),
                "-s".into(),
                rate_khz,
                "--bitwidth".into(),
                "16".into(),
                "-m".into(),
                "m".into(),
                "-b".into(),
                bitrate,
                "-".into(),
                "-".into(),
            ]
        }
    };
    args.extend(config.extra_args.iter().cloned());
    args
}

/// Zamienia PCM `f32` (zakres -1..=1) na `s16le`; wartości poza zakresem są przycinane.
pub fn pcm_f32_to_s16le(pcm: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(pcm.len() * 2);
    for &sample in pcm {
        let value = (sample.clamp(-1.0, 1.0) * 32767.0).round() as i16;
        out.extend_from_slice(&value.to_le_bytes());
    }
    out
}

/// Token sesji tunelu: 32 znaki hex (128 bitów) z CSPRNG systemu operacyjnego.
pub fn generate_session_token() -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).expect("systemowy generator losowy jest niedostępny");
    let mut token = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        token.push(HEX[(byte >> 4) as usize] as char);
        token.push(HEX[(byte & 0x0f) as usize] as char);
    }
    token
}

/// Błąd zakończonej sesji enkodera: czy proces zakończył się poprawnie i co poszło nie tak.
#[derive(Debug)]
struct SessionError {
    success: bool,
    detail: String,
}

/// Jeden długowieczny proces enkodera: stdin PCM, stdout MP3 czytany w wątku.
#[derive(Debug)]
struct EncoderSession {
    child: Child,
    stdin: Option<ChildStdin>,
    output: Option<Receiver<Vec<u8>>>,
    reader: Option<thread::JoinHandle<()>>,
    stderr: Arc<Mutex<Vec<u8>>>,
    stderr_reader: Option<thread::JoinHandle<()>>,
    /// Czy enkoder oddał już pierwszą porcję (od tej chwili `encode` nie czeka).
    warmed: bool,
}

impl EncoderSession {
    fn spawn(config: &Mp3SidecarConfig) -> Result<Self, SinkError> {
        let mut command = Command::new(&config.binary);
        command
            .args(build_args(config))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = crate::child_guard::spawn_guarded(command).map_err(|error| {
            SinkError::Io(format!(
                "nie można uruchomić enkodera MP3 {}: {error}",
                config.binary.display()
            ))
        })?;
        let stdin = child.stdin.take();
        let stdout = child.stdout.take();
        let stderr_pipe = child.stderr.take();

        let (sender, receiver) = sync_channel(OUTPUT_QUEUE_CHUNKS);
        let reader = stdout.map(|mut pipe| {
            thread::spawn(move || {
                let mut buf = [0u8; 4096];
                loop {
                    match pipe.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            if sender.send(buf[..n].to_vec()).is_err() {
                                break;
                            }
                        }
                    }
                }
            })
        });

        let stderr = Arc::new(Mutex::new(Vec::new()));
        let stderr_reader = stderr_pipe.map(|mut pipe| {
            let shared = Arc::clone(&stderr);
            thread::spawn(move || {
                let mut buf = [0u8; 1024];
                loop {
                    match pipe.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            let mut text = shared.lock().unwrap_or_else(|error| error.into_inner());
                            text.extend_from_slice(&buf[..n]);
                            if text.len() > STDERR_LIMIT {
                                let excess = text.len() - STDERR_LIMIT;
                                text.drain(..excess);
                            }
                        }
                    }
                }
            })
        });

        Ok(Self {
            child,
            stdin,
            output: Some(receiver),
            reader,
            stderr,
            stderr_reader,
            warmed: false,
        })
    }

    /// Ostatnie bajty stderr (przycięte do [`MAX_STDERR_CHARS`]).
    fn stderr_text(&self) -> String {
        let text = self
            .stderr
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        String::from_utf8_lossy(&text)
            .trim()
            .chars()
            .take(MAX_STDERR_CHARS)
            .collect()
    }

    /// Zapisuje PCM i zwraca porcje MP3 dostępne do tej chwili.
    fn write_and_read(&mut self, input: &[u8]) -> Result<Vec<u8>, SessionError> {
        let Some(stdin) = self.stdin.as_mut() else {
            return Err(SessionError {
                success: false,
                detail: "stdin enkodera jest zamknięty".into(),
            });
        };
        if let Err(error) = stdin.write_all(input) {
            return Err(SessionError {
                success: false,
                detail: format!("zapis PCM nie powiódł się: {error}; {}", self.stderr_text()),
            });
        }
        let output = self
            .output
            .as_ref()
            .expect("kanał wyjścia istnieje przez całą sesję");
        let mut mp3 = Vec::new();
        let first = if self.warmed {
            output.try_recv().map_err(|error| match error {
                TryRecvError::Empty => RecvTimeoutError::Timeout,
                TryRecvError::Disconnected => RecvTimeoutError::Disconnected,
            })
        } else {
            output.recv_timeout(OUTPUT_TIMEOUT)
        };
        match first {
            Ok(chunk) => {
                self.warmed = true;
                mp3.extend(chunk);
                while let Ok(chunk) = output.try_recv() {
                    mp3.extend(chunk);
                }
                Ok(mp3)
            }
            // Enkoder jeszcze nic nie oddał (buforuje) — następne `encode` dociągnie resztę.
            Err(RecvTimeoutError::Timeout) => Ok(mp3),
            Err(RecvTimeoutError::Disconnected) => {
                let status = self.child.try_wait().ok().flatten();
                let detail = match &status {
                    Some(status) => format!(
                        "enkoder zakończył się kodem {:?}: {}",
                        status.code(),
                        self.stderr_text()
                    ),
                    None => format!("enkoder zamknął wyjście: {}", self.stderr_text()),
                };
                Err(SessionError {
                    success: status.map(|status| status.success()).unwrap_or(false),
                    detail,
                })
            }
        }
    }

    /// Zamyka stdin, czeka na wyjście (z timeoutem), potem zabija i zbiera proces.
    fn finish(&mut self) {
        self.stdin.take();
        let deadline = Instant::now() + STOP_TIMEOUT;
        loop {
            match self.child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
                _ => {
                    let _ = self.child.kill();
                    let _ = self.child.wait();
                    break;
                }
            }
        }
        // Zwolnienie odbiornika odblokowuje wątek czytający, gdyby kanał był pełny.
        self.output.take();
        if let Some(handle) = self.reader.take() {
            let _ = handle.join();
        }
        if let Some(handle) = self.stderr_reader.take() {
            let _ = handle.join();
        }
    }
}

/// Enkoder MP3 uruchamiający zewnętrzny program (ffmpeg albo lame).
///
/// Proces żyje przez całą sesję enkodera (jeden na transmisję), a [`Drop`] go kończy.
#[derive(Debug)]
pub struct SidecarMp3Encoder {
    config: Mp3SidecarConfig,
    session: Option<EncoderSession>,
}

impl SidecarMp3Encoder {
    /// Tworzy enkoder z podaną konfiguracją (proces startuje przy pierwszym `encode`).
    pub fn new(config: Mp3SidecarConfig) -> Self {
        Self {
            config,
            session: None,
        }
    }

    /// Konfiguracja enkodera.
    pub fn config(&self) -> &Mp3SidecarConfig {
        &self.config
    }

    /// Kończy proces enkodera: zamyka stdin, czeka z timeoutem, w razie potrzeby zabija.
    pub fn stop(&mut self) {
        if let Some(mut session) = self.session.take() {
            session.finish();
        }
    }
}

impl Drop for SidecarMp3Encoder {
    fn drop(&mut self) {
        self.stop();
    }
}

impl Mp3Encoder for SidecarMp3Encoder {
    fn encode(&mut self, pcm: &[f32]) -> Result<Vec<u8>, SinkError> {
        if self.session.is_none() {
            self.session = Some(EncoderSession::spawn(&self.config)?);
        }
        let input = pcm_f32_to_s16le(pcm);
        let result = match self.session.as_mut() {
            Some(session) => session.write_and_read(&input),
            None => Ok(Vec::new()),
        };
        match result {
            Ok(mp3) => Ok(mp3),
            Err(error) => {
                self.stop();
                if error.success {
                    Ok(Vec::new())
                } else {
                    Err(SinkError::Io(format!(
                        "enkoder MP3 {}: {}",
                        self.config.binary.display(),
                        error.detail
                    )))
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn strings(items: &[&str]) -> Vec<String> {
        items.iter().map(|item| (*item).to_string()).collect()
    }

    #[test]
    fn build_args_ffmpeg_and_lame() {
        let mut ffmpeg = Mp3SidecarConfig::new(PathBuf::from("ffmpeg"), EncoderKind::Ffmpeg);
        ffmpeg.extra_args = vec!["-threads".into(), "1".into()];
        assert_eq!(
            build_args(&ffmpeg),
            strings(&[
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "s16le",
                "-ar",
                "16000",
                "-ac",
                "1",
                "-probesize",
                "32",
                "-analyzeduration",
                "0",
                "-fflags",
                "+nobuffer",
                "-i",
                "pipe:0",
                "-b:a",
                "64k",
                "-write_xing",
                "0",
                "-id3v2_version",
                "0",
                "-flush_packets",
                "1",
                "-f",
                "mp3",
                "pipe:1",
                "-threads",
                "1",
            ])
        );

        let mut lame = Mp3SidecarConfig::new(PathBuf::from("lame"), EncoderKind::Lame);
        lame.sample_rate = 44_100;
        assert_eq!(
            build_args(&lame),
            strings(&[
                "--silent",
                "-r",
                "-s",
                "44.1",
                "--bitwidth",
                "16",
                "-m",
                "m",
                "-b",
                "64",
                "-",
                "-",
            ])
        );
        lame.sample_rate = 16_000;
        assert_eq!(build_args(&lame)[3], "16");
    }

    #[test]
    fn pcm_f32_to_s16le_clamps_and_encodes() {
        let bytes = pcm_f32_to_s16le(&[0.0, 1.0, -1.0, 2.0, -2.0, 0.5]);
        assert_eq!(bytes.len(), 12);
        let values: Vec<i16> = bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| i16::from_le_bytes(*pair))
            .collect();
        assert_eq!(values, vec![0, 32767, -32767, 32767, -32767, 16384]);
    }

    #[test]
    fn generate_session_token_is_unique_and_url_safe() {
        let tokens: Vec<String> = (0..1000).map(|_| generate_session_token()).collect();
        for token in &tokens {
            assert_eq!(token.len(), 32, "{token}");
            assert!(
                token
                    .chars()
                    .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()),
                "{token}"
            );
        }
        let unique: std::collections::HashSet<&String> = tokens.iter().collect();
        assert_eq!(unique.len(), tokens.len());
    }
}
