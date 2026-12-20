//! Sidecar enkoder MP3 (ffmpeg albo lame) i token sesji tunelu (ADR-0109).
//!
//! Enkoder działa jako osobny proces: PCM mono `f32` trafia jako `s16le` na stdin,
//! a gotowy strumień MP3 wraca przez stdout. Zero `unsafe`, tylko `std`.

use crate::sink::SinkError;
use crate::tunnel::Mp3Encoder;
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

/// Domyślna przepływność strumienia MP3 w kb/s.
pub const DEFAULT_MP3_BITRATE_KBPS: u32 = 64;

/// Domyślna częstotliwość próbkowania wejścia PCM w Hz.
pub const DEFAULT_SAMPLE_RATE: u32 = 16_000;

/// Maksymalna długość komunikatu błędu stderr w [`SinkError::Io`].
const MAX_STDERR_CHARS: usize = 500;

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
            "-i".into(),
            "pipe:0".into(),
            "-b:a".into(),
            format!("{bitrate}k"),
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

/// Token sesji tunelu: 32 znaki hex, URL-safe, nieprzewidywalny bez nowych zależności.
///
/// Łączy losowe klucze [`RandomState`], czas systemowy w nanosekundach i licznik atomowy.
pub fn generate_session_token() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let mut token = String::with_capacity(32);
    for round in 0u64..2 {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_nanos())
            .unwrap_or(0);
        let counter = COUNTER.fetch_add(1, Ordering::Relaxed);
        let mut hasher = RandomState::new().build_hasher();
        hasher.write_u128(nanos);
        hasher.write_u64(counter);
        hasher.write_u64(round);
        token.push_str(&format!("{:016x}", hasher.finish()));
    }
    token
}

/// Enkoder MP3 uruchamiający zewnętrzny program (ffmpeg albo lame).
#[derive(Debug, Clone)]
pub struct SidecarMp3Encoder {
    config: Mp3SidecarConfig,
}

impl SidecarMp3Encoder {
    /// Tworzy enkoder z podaną konfiguracją.
    pub fn new(config: Mp3SidecarConfig) -> Self {
        Self { config }
    }

    /// Konfiguracja enkodera.
    pub fn config(&self) -> &Mp3SidecarConfig {
        &self.config
    }
}

impl Mp3Encoder for SidecarMp3Encoder {
    fn encode(&mut self, pcm: &[f32]) -> Result<Vec<u8>, SinkError> {
        let mut child = Command::new(&self.config.binary)
            .args(build_args(&self.config))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| {
                SinkError::Io(format!(
                    "nie można uruchomić enkodera MP3 {}: {error}",
                    self.config.binary.display()
                ))
            })?;

        let input = pcm_f32_to_s16le(pcm);
        let stdin = child.stdin.take();
        let mut stdout = child.stdout.take();
        let stderr = child.stderr.take();

        // Wątek zapisujący zamyka stdin na końcu → EOF dla dziecka, brak zakleszczenia.
        let (mp3, stderr_text) = thread::scope(|scope| {
            let writer = stdin.map(|mut pipe| {
                scope.spawn(move || {
                    let _ = pipe.write_all(&input);
                })
            });
            let err_reader = stderr.map(|mut pipe| {
                scope.spawn(move || {
                    let mut text = String::new();
                    let _ = pipe.read_to_string(&mut text);
                    text
                })
            });
            let mut mp3 = Vec::new();
            if let Some(pipe) = stdout.as_mut() {
                let _ = pipe.read_to_end(&mut mp3);
            }
            if let Some(writer) = writer {
                let _ = writer.join();
            }
            let stderr_text = err_reader
                .map(|handle| handle.join().unwrap_or_default())
                .unwrap_or_default();
            (mp3, stderr_text)
        });

        let status = match child.wait() {
            Ok(status) => status,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(SinkError::Io(format!(
                    "nie można odczytać statusu enkodera MP3: {error}"
                )));
            }
        };
        if !status.success() {
            let detail: String = stderr_text.trim().chars().take(MAX_STDERR_CHARS).collect();
            return Err(SinkError::Io(format!(
                "enkoder MP3 {} zakończył się kodem {:?}: {detail}",
                self.config.binary.display(),
                status.code()
            )));
        }
        Ok(mp3)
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
                "-i",
                "pipe:0",
                "-b:a",
                "64k",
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
