//! Wyjście potoku — wymienny kanał dystrybucji (ADR-0105 pkt 2).
//!
//! Dziś: Icecast przez HTTP `PUT` z tokenem nadawcy z API jako hasłem, po TLS do
//! hosta ingest (ADR-0115). Zmiana na LL-HLS albo WebRTC SFU = nowa implementacja
//! [`Sink`], bez zmian w potoku.

use native_tls::{Certificate, TlsConnector, TlsStream};
use std::fmt;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, TcpStream, ToSocketAddrs};
use std::time::Duration;

/// Częstotliwość dźwięku dla słuchacza: tyle dają modele głosu (ADR-0131). Wejście do
/// rozpoznawania mowy ma osobną, [`crate::chunking::SAMPLE_RATE`].
pub const OUTPUT_SAMPLE_RATE: u32 = 24_000;

/// Błąd wyjścia.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SinkError {
    /// Serwer odrzucił źródło (np. 401/403 zły token, 403 punkt montowania zajęty).
    Rejected(u16),
    /// Błąd sieci albo protokołu.
    Io(String),
}

impl SinkError {
    /// Czytelny komunikat dla GUI (bez tokenu i bez danych z nagłówków).
    pub fn user_message(&self) -> String {
        match self {
            Self::Rejected(401) => {
                "Nieprawidłowy lub wygasły token nadawcy. Wygeneruj nowy token.".to_string()
            }
            Self::Rejected(403) => {
                "Serwer odrzucił transmisję: punkt transmisji jest zajęty albo token nadawcy jest nieprawidłowy."
                    .to_string()
            }
            Self::Rejected(code) => format!("Serwer odrzucił transmisję (HTTP {code})."),
            Self::Io(why) => format!("Błąd połączenia z serwerem nadawczym: {why}"),
        }
    }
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
#[derive(Clone, PartialEq, Eq)]
pub struct IcecastTarget {
    /// Adres serwera: `https://host` (TLS, port 443) albo `host:port`/`http://…` tylko lokalnie.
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

impl fmt::Debug for IcecastTarget {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("IcecastTarget")
            .field("addr", &self.addr)
            .field("path", &self.path)
            .field("token", &"[REDACTED]")
            .field("content_type", &self.content_type)
            .field("mode", &self.mode)
            .finish()
    }
}

/// Adres serwera źródła: schemat (TLS), host i port.
///
/// `https://` znaczy TLS z domyślnym portem 443. `http://` (i adres bez schematu,
/// np. `127.0.0.1:8000`) jest dozwolony tylko dla hosta lokalnego — testy i dev.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IcecastAddress {
    /// Połączenie szyfrowane TLS (`https://`).
    pub tls: bool,
    /// Nazwa hosta albo adres IP (IPv6 bez nawiasów).
    pub host: String,
    /// Port (443 dla `https://`, 80 dla `http://`, gdy nie podano).
    pub port: u16,
}

impl IcecastAddress {
    /// Parsuje adres serwera; odrzuca `http://` do hosta nielokalnego.
    pub fn parse(input: &str) -> Result<Self, SinkError> {
        let input = input.trim();
        if input.is_empty() {
            return Err(SinkError::Io("pusty adres serwera nadawczego".into()));
        }
        let (scheme, rest) = match input.split_once("://") {
            Some((scheme, rest)) => (Some(scheme.to_ascii_lowercase()), rest),
            None => (None, input),
        };
        let authority = rest.split(['/', '?', '#']).next().unwrap_or(rest);
        if authority.contains('@') {
            return Err(SinkError::Io(
                "adres serwera nie może zawierać danych logowania".into(),
            ));
        }
        let (host, port) = split_host_port(authority)?;
        let host = host.to_ascii_lowercase();
        if host.is_empty() {
            return Err(SinkError::Io("brak hosta w adresie serwera".into()));
        }
        // Host trafia do nagłówka `Host`: tylko nazwa DNS albo adres IP.
        let is_name = host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.'));
        if !is_name && host.parse::<IpAddr>().is_err() {
            return Err(SinkError::Io(
                "adres serwera nadawczego ma mieć postać https://nazwa.domeny".into(),
            ));
        }
        let tls = match scheme.as_deref() {
            Some("https") => true,
            Some("http") | None => false,
            Some(other) => {
                return Err(SinkError::Io(format!(
                    "nieznany schemat adresu serwera: {other}://"
                )));
            }
        };
        let address = Self {
            tls,
            host,
            port: port.unwrap_or(if tls { 443 } else { 80 }),
        };
        if !address.tls && !address.is_local() {
            return Err(SinkError::Io(
                "adres serwera nadawczego musi zaczynać się od https:// (http:// tylko dla localhost)"
                    .into(),
            ));
        }
        Ok(address)
    }

    /// Czy host jest lokalny (pętla zwrotna) — jedyne dozwolone miejsce dla `http://`.
    pub fn is_local(&self) -> bool {
        self.host == "localhost" || self.host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
    }

    /// Wartość nagłówka `Host` (port tylko gdy niestandardowy).
    pub fn host_header(&self) -> String {
        let host = if self.host.contains(':') {
            format!("[{}]", self.host)
        } else {
            self.host.clone()
        };
        let default = if self.tls { 443 } else { 80 };
        if self.port == default {
            host
        } else {
            format!("{host}:{}", self.port)
        }
    }
}

/// Dzieli `host[:port]`; IPv6 z portem tylko w nawiasach (`[::1]:8000`).
fn split_host_port(authority: &str) -> Result<(String, Option<u16>), SinkError> {
    if let Some(rest) = authority.strip_prefix('[') {
        let (host, tail) = rest
            .split_once(']')
            .ok_or_else(|| SinkError::Io("brak ] w adresie IPv6".into()))?;
        return match tail {
            "" => Ok((host.to_string(), None)),
            _ => {
                let port = tail
                    .strip_prefix(':')
                    .ok_or_else(|| SinkError::Io("niepoprawny adres IPv6".into()))?;
                Ok((host.to_string(), Some(parse_port(port)?)))
            }
        };
    }
    if authority.matches(':').count() > 1 {
        // IPv6 bez portu (port wymaga nawiasów).
        return Ok((authority.to_string(), None));
    }
    match authority.rsplit_once(':') {
        Some((host, port)) if !host.is_empty() => Ok((host.to_string(), Some(parse_port(port)?))),
        _ => Ok((authority.to_string(), None)),
    }
}

fn parse_port(value: &str) -> Result<u16, SinkError> {
    match value.parse::<u16>() {
        Ok(port) if port > 0 => Ok(port),
        _ => Err(SinkError::Io(format!("niepoprawny port: {value}"))),
    }
}

/// Maksymalna długość treści źródła deklarowana w `Content-Length`.
///
/// Icecast 2.4.4 nie dekoduje `Transfer-Encoding: chunked` dla źródła i ignoruje
/// `Content-Length`, a Caddy nie potrafi wysłać do upstreamu żądania HTTP/1.0.
/// Deklarujemy więc maksimum i kończymy strumień zamknięciem połączenia (ADR-0115).
pub const STREAM_CONTENT_LENGTH: u64 = i64::MAX as u64;

/// Połączenie źródła: TCP albo TLS.
///
/// `Send` jest potrzebne, żeby `ServerSink` mógł pracować w wątku wyjścia
/// transmisji na żywo (ADR-0120, issue #661).
trait Stream: Read + Write + Send {}

impl Stream for TcpStream {}
impl Stream for TlsStream<TcpStream> {}

/// Połączenie źródła z Icecastem (HTTP `PUT`, Icecast ≥ 2.4).
///
/// Przyjmuje już zakodowane bajty strumienia.
// ponytail: kodowanie PCM → MP3 64 kb/s (enkoder do wyboru: lame albo ffmpeg jako sidecar) — część E — issue #583
pub struct IcecastClient {
    stream: Box<dyn Stream>,
}

impl fmt::Debug for IcecastClient {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("IcecastClient { stream: <połączenie> }")
    }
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

/// Łączy TCP z limitem czasu, próbując po kolei adresów hosta (np. `::1`, `127.0.0.1`).
fn connect_tcp(address: &IcecastAddress, timeout: Duration) -> Result<TcpStream, SinkError> {
    let mut last = SinkError::Io("host serwera nadawczego nie ma adresu IP".into());
    for socket in (address.host.as_str(), address.port).to_socket_addrs()? {
        match TcpStream::connect_timeout(&socket, timeout) {
            Ok(stream) => return Ok(stream),
            Err(error) => last = error.into(),
        }
    }
    Err(last)
}

impl IcecastClient {
    /// Łączy się i uwierzytelnia źródło; zwraca [`SinkError::Rejected`] przy odmowie.
    pub fn connect(target: &IcecastTarget, timeout: Duration) -> Result<Self, SinkError> {
        Self::connect_with_root_certificate(target, timeout, None)
    }

    /// Jak [`Self::connect`], ale z własnym certyfikatem root TLS (PEM) dodanym
    /// do systemowego magazynu zaufania — używane w testach z certyfikatem self-signed.
    pub fn connect_with_root_certificate(
        target: &IcecastTarget,
        timeout: Duration,
        root_certificate: Option<&[u8]>,
    ) -> Result<Self, SinkError> {
        let address = IcecastAddress::parse(&target.addr)?;
        let tcp = connect_tcp(&address, timeout)?;
        tcp.set_nodelay(true)?;
        tcp.set_read_timeout(Some(timeout))?;
        tcp.set_write_timeout(Some(timeout))?;
        let mut stream: Box<dyn Stream> = if address.tls {
            let mut builder = TlsConnector::builder();
            if let Some(pem) = root_certificate {
                let certificate = Certificate::from_pem(pem).map_err(tls_error)?;
                builder.add_root_certificate(certificate);
            }
            let connector = builder.build().map_err(tls_error)?;
            let tls = connector
                .connect(&address.host, tcp)
                .map_err(|error| SinkError::Io(format!("TLS: {error}")))?;
            Box::new(tls)
        } else {
            Box::new(tcp)
        };
        let auth = base64(format!("source:{}", target.token).as_bytes());
        let genre = target.mode.as_str();
        write!(
            stream,
            "PUT {path} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Basic {auth}\r\n\
             Content-Type: {ct}\r\nContent-Length: {len}\r\nIce-Public: 0\r\n\
             Ice-Name: Msza na zywo\r\nIce-Genre: {genre}\r\n\r\n",
            path = target.path,
            host = address.host_header(),
            ct = target.content_type,
            len = STREAM_CONTENT_LENGTH,
        )?;
        stream.flush()?;
        let code = read_status(&mut stream)?;
        match code {
            100 | 200 => Ok(Self { stream }),
            other => Err(SinkError::Rejected(other)),
        }
    }

    /// Wysyła kolejne bajty strumienia (bez ramowania — patrz [`STREAM_CONTENT_LENGTH`]).
    pub fn write_chunk(&mut self, bytes: &[u8]) -> Result<(), SinkError> {
        self.stream.write_all(bytes)?;
        // TLS buforuje zapisy — bez flush dźwięk zalegałby w buforze.
        self.stream.flush()?;
        Ok(())
    }
}

fn tls_error(error: native_tls::Error) -> SinkError {
    SinkError::Io(format!("TLS: {error}"))
}

/// Czyta linię statusu i nagłówki odpowiedzi; zwraca kod HTTP.
fn read_status(stream: &mut impl Read) -> Result<u16, SinkError> {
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

    #[test]
    fn address_parses_https_and_default_ports() {
        let address = IcecastAddress::parse("https://ingest.example.org").unwrap();
        assert!(address.tls);
        assert_eq!(address.host, "ingest.example.org");
        assert_eq!(address.port, 443);
        assert_eq!(address.host_header(), "ingest.example.org");
        assert!(!address.is_local());

        let address = IcecastAddress::parse("https://ingest.example.org:8443/live").unwrap();
        assert_eq!(address.port, 8443);
        assert_eq!(address.host_header(), "ingest.example.org:8443");

        let address = IcecastAddress::parse("127.0.0.1:8000").unwrap();
        assert!(!address.tls);
        assert_eq!(address.port, 8000);
        assert_eq!(address.host_header(), "127.0.0.1:8000");
        assert!(address.is_local());

        let address = IcecastAddress::parse("http://localhost").unwrap();
        assert_eq!(address.port, 80);
        assert_eq!(address.host_header(), "localhost");

        let address = IcecastAddress::parse("https://[::1]:9443").unwrap();
        assert_eq!(address.host, "::1");
        assert_eq!(address.port, 9443);
        assert_eq!(address.host_header(), "[::1]:9443");
    }

    #[test]
    fn address_rejects_plain_http_to_remote_host() {
        let error = IcecastAddress::parse("http://example.org:8000").unwrap_err();
        assert!(error.to_string().contains("https"), "{error}");
        assert!(matches!(error, SinkError::Io(_)));
    }

    #[test]
    fn address_rejects_bad_input() {
        for value in [
            "",
            "https://",
            "ftp://example.org",
            "https://user:pass@example.org",
            "https://:443",
            "https://ingest example.org",
            "https://a\r\nX-Evil: 1",
        ] {
            assert!(IcecastAddress::parse(value).is_err(), "{value:?}");
        }
        assert!(IcecastAddress::parse("127.0.0.1:0").is_err());
        assert!(IcecastAddress::parse("127.0.0.1:port").is_err());
    }

    #[test]
    fn target_debug_redacts_the_token() {
        let target = IcecastTarget {
            addr: "https://ingest.example.org".into(),
            path: "/live/msza.mp3".into(),
            token: "super-tajny-token".into(),
            content_type: "audio/mpeg".into(),
            mode: StreamMode::Machine,
        };
        let rendered = format!("{target:?}");
        assert!(!rendered.contains("super-tajny-token"), "{rendered}");
        assert!(rendered.contains("[REDACTED]"));
        assert!(rendered.contains("ingest.example.org"));
    }

    #[test]
    fn user_message_is_readable_and_never_contains_a_token() {
        assert!(SinkError::Rejected(401).user_message().contains("token"));
        assert!(SinkError::Rejected(403).user_message().contains("zajęty"));
        assert!(SinkError::Rejected(500).user_message().contains("500"));
        assert!(
            SinkError::Io("timeout".into())
                .user_message()
                .contains("timeout")
        );
    }
}
