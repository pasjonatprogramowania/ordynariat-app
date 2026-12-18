//! Wyjście potoku — wymienny kanał dystrybucji (ADR-0105 pkt 2).
//!
//! Dziś: Icecast przez HTTP `PUT` z tokenem nadawcy z API jako hasłem. Zmiana na LL-HLS
//! albo WebRTC SFU = nowa implementacja [`Sink`], bez zmian w potoku.

use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::time::Duration;

/// Błąd wyjścia.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SinkError {
    /// Serwer odrzucił źródło (np. 401/403 zły token, 403 punkt montowania zajęty).
    Rejected(u16),
    /// Błąd sieci albo protokołu.
    Io(String),
}

impl std::fmt::Display for SinkError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Rejected(code) => write!(f, "serwer odrzucił transmisję (HTTP {code})"),
            Self::Io(why) => write!(f, "błąd sieci: {why}"),
        }
    }
}

impl std::error::Error for SinkError {}

impl From<std::io::Error> for SinkError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error.to_string())
    }
}

/// Odbiorca gotowego audio tłumaczenia (mono PCM).
pub trait Sink {
    /// Wysyła jedną wypowiedź.
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError>;
}

/// Wyjście w pamięci — podgląd i testy.
#[derive(Debug, Default)]
pub struct MemorySink {
    /// Wysłane wypowiedzi w kolejności.
    pub chunks: Vec<Vec<f32>>,
    /// Następne `send` zwróci błąd (symulacja zerwanej sieci).
    pub fail_next: bool,
}

impl Sink for MemorySink {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        if std::mem::take(&mut self.fail_next) {
            return Err(SinkError::Io("symulowany błąd".into()));
        }
        self.chunks.push(pcm.to_vec());
        Ok(())
    }
}

/// Tryb strumienia ogłaszany w nagłówku Icecasta `Ice-Genre` (ADR-0107).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StreamMode {
    /// Żywy tłumacz (mikrofon bez STT/MT/TTS).
    Voice,
    /// Tłumaczenie maszynowe (lokalne albo online).
    Machine,
}

impl StreamMode {
    /// Wartość nagłówka i pole `mode` w statusie dla słuchaczy.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Voice => "voice",
            Self::Machine => "machine",
        }
    }
}

/// Parametry połączenia ze źródłem Icecasta.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IcecastTarget {
    /// `host:port` serwera (za Caddy albo bezpośrednio).
    pub addr: String,
    /// Ścieżka punktu montowania, np. `/live/msza.mp3`.
    pub path: String,
    /// Token nadawcy z `POST /api/ordynariat/live-mass/broadcaster-token`.
    pub token: String,
    /// Typ treści, np. `audio/mpeg`.
    pub content_type: String,
    /// Tryb transmisji widoczny dla słuchaczy w statusie.
    pub mode: StreamMode,
}

/// Połączenie źródła z Icecastem (HTTP `PUT`, Icecast ≥ 2.4).
///
/// Przyjmuje już zakodowane bajty strumienia.
// ponytail: kodowanie PCM → MP3 64 kb/s (enkoder do wyboru: lame albo ffmpeg jako sidecar) — część E — issue #583
#[derive(Debug)]
pub struct IcecastClient {
    stream: TcpStream,
}

const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// Base64 (RFC 4648) dla nagłówka `Authorization: Basic`.
pub fn base64(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(char::from(BASE64[((n >> (18 - 6 * i)) & 63) as usize]));
            } else {
                out.push('=');
            }
        }
    }
    out
}

impl IcecastClient {
    /// Łączy się i uwierzytelnia źródło; zwraca [`SinkError::Rejected`] przy odmowie.
    pub fn connect(target: &IcecastTarget, timeout: Duration) -> Result<Self, SinkError> {
        let mut stream = TcpStream::connect(&target.addr)?;
        stream.set_read_timeout(Some(timeout))?;
        stream.set_write_timeout(Some(timeout))?;
        let auth = base64(format!("source:{}", target.token).as_bytes());
        let genre = target.mode.as_str();
        write!(
            stream,
            "PUT {path} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Basic {auth}\r\n\
             Content-Type: {ct}\r\nIce-Public: 0\r\nIce-Name: Msza na zywo\r\n\
             Ice-Genre: {genre}\r\nExpect: 100-continue\r\n\r\n",
            path = target.path,
            host = target.addr,
            ct = target.content_type,
        )?;
        stream.flush()?;
        let code = read_status(&mut stream)?;
        match code {
            100 | 200 => Ok(Self { stream }),
            other => Err(SinkError::Rejected(other)),
        }
    }

    /// Wysyła kolejne bajty strumienia.
    pub fn write_chunk(&mut self, bytes: &[u8]) -> Result<(), SinkError> {
        self.stream.write_all(bytes)?;
        Ok(())
    }
}

/// Czyta linię statusu i nagłówki odpowiedzi; zwraca kod HTTP.
fn read_status(stream: &mut TcpStream) -> Result<u16, SinkError> {
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let code = line
        .split_whitespace()
        .nth(1)
        .and_then(|c| c.parse::<u16>().ok())
        .ok_or_else(|| SinkError::Io(format!("niepoprawna odpowiedź: {}", line.trim())))?;
    loop {
        let mut header = String::new();
        if reader.read_line(&mut header)? == 0 || header.trim().is_empty() {
            break;
        }
    }
    Ok(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_rfc4648_vectors() {
        let cases = [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
            ("fooba", "Zm9vYmE="),
            ("foobar", "Zm9vYmFy"),
        ];
        for (input, expected) in cases {
            assert_eq!(base64(input.as_bytes()), expected, "{input}");
        }
    }

    #[test]
    fn memory_sink_keeps_order_and_simulates_failure() {
        let mut sink = MemorySink {
            fail_next: true,
            ..MemorySink::default()
        };
        assert!(sink.send(&[1.0]).is_err());
        sink.send(&[2.0]).unwrap();
        sink.send(&[3.0]).unwrap();
        assert_eq!(sink.chunks, vec![vec![2.0], vec![3.0]]);
    }
}
