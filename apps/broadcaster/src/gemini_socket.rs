//! Transport WebSocket wspólny dla klientów Gemini Live (ADR-0123, ADR-0124).
//!
//! Gniazdo TCP w trybie nieblokującym z terminem łączenia, TLS i handshake WebSocket,
//! klasyfikacja zamknięcia na trwałe albo przejściowe, czytanie ramek, wiadomości
//! użytkownika i wykładniczy backoff. Klucz API idzie wyłącznie w nagłówku
//! `x-goog-api-key`: nigdy do adresu, zdarzeń, błędów ani `Debug`. Adres można
//! podmienić tylko pokrętłem testowym; poza testami obowiązuje `wss://`.

use std::io::{self, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use native_tls::HandshakeError as TlsHandshakeError;
use tungstenite::client::{IntoClientRequest, client_with_config};
use tungstenite::handshake::client::Request;
use tungstenite::http::{HeaderValue, Uri};
use tungstenite::protocol::{CloseFrame, Message, WebSocketConfig};
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Error as WsError, HandshakeError, WebSocket};

use crate::online_adapters::ApiKey;
use crate::pipeline::EngineError;

/// Adres produkcyjny WebSocket Gemini Live (ADR-0123).
pub(crate) const PRODUCTION_ENDPOINT: &str = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
/// Nagłówek z kluczem API; nigdy w adresie.
pub(crate) const KEY_HEADER: &str = "x-goog-api-key";
/// Co ile sprawdzamy flagę zatrzymania i gniazdo.
pub(crate) const TICK: Duration = Duration::from_millis(5);
const STEP: Duration = Duration::from_millis(2);
/// Jedna próba TCP; między próbami sprawdzamy flagę zatrzymania.
const CONNECT_SLICE: Duration = Duration::from_millis(50);
pub(crate) const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_MESSAGE_BYTES: usize = 1 << 20;
const AUTH_HINTS: [&str; 5] = [
    "api key",
    "api_key",
    "unauthent",
    "unauthoriz",
    "permission",
];
const QUOTA_HINTS: [&str; 4] = [
    "quota",
    "rate limit",
    "resource exhausted",
    "too many requests",
];

/// Komunikaty dla użytkownika (po polsku); żaden nie zawiera klucza ani adresu.
pub(crate) const KEY_REJECTED: &str =
    "Gemini odrzuciło klucz API. Sprawdź klucz w ustawieniach nadawcy.";
pub(crate) const KEY_MISSING: &str = "Brak klucza API Gemini. Wpisz klucz w ustawieniach nadawcy.";
pub(crate) const KEY_INVALID: &str =
    "Klucz API zawiera niedozwolone znaki. Sprawdź klucz w ustawieniach nadawcy.";
pub(crate) const REQUEST_REJECTED: &str = "Gemini odrzuciło żądanie połączenia.";
pub(crate) const ADDRESS_INVALID: &str = "Nieprawidłowy adres usługi Gemini.";
pub(crate) const ADDRESS_NOT_SECURE: &str = "Adres usługi Gemini musi używać wss://.";
pub(crate) const UNREACHABLE: &str = "Nie udało się połączyć z usługą Gemini.";
pub(crate) const TLS_FAILED: &str =
    "Nie udało się nawiązać bezpiecznego połączenia z usługą Gemini.";
pub(crate) const CONNECTION_LOST: &str = "Połączenie z usługą Gemini zostało przerwane.";
pub(crate) const SERVICE_CLOSED: &str = "Usługa Gemini zakończyła połączenie.";

/// Flaga zatrzymania i licznik prób TCP współdzielone ze wszystkimi strumieniami klienta.
#[derive(Default, Debug)]
pub(crate) struct Shared {
    stopping: AtomicBool,
    attempts: AtomicU64,
}

impl Shared {
    pub(crate) fn is_stopping(&self) -> bool {
        self.stopping.load(Ordering::SeqCst)
    }

    pub(crate) fn stop(&self) {
        self.stopping.store(true, Ordering::SeqCst);
    }

    /// Zapisuje próbę połączenia TCP tuż przed wywołaniem `connect`.
    pub(crate) fn record_attempt(&self) {
        self.attempts.fetch_add(1, Ordering::SeqCst);
    }

    pub(crate) fn attempts(&self) -> u64 {
        self.attempts.load(Ordering::SeqCst)
    }
}

/// Gniazdo TCP w trybie nieblokującym: czekanie sprawdza flagę zatrzymania i termin.
pub(crate) struct Stream {
    tcp: TcpStream,
    shared: Arc<Shared>,
    /// Termin fazy łączenia; `None` po `setupComplete` (wtedy obowiązują `TICK`/`write_timeout`).
    deadline: Option<Instant>,
    /// Limit czekania na zapis po `setupComplete`.
    write_timeout: Duration,
}

impl Stream {
    /// Czeka jeden krótki krok; błąd przy zatrzymaniu, po terminie albo po wyczerpaniu `idle`.
    fn wait(&self, started: Instant, idle: Duration) -> io::Result<()> {
        if self.shared.is_stopping() {
            return Err(io::Error::new(io::ErrorKind::Interrupted, "zatrzymano"));
        }
        let left = match self.deadline {
            Some(deadline) => deadline
                .checked_duration_since(Instant::now())
                .filter(|left| !left.is_zero())
                .ok_or_else(|| io::Error::new(io::ErrorKind::TimedOut, "limit czasu gniazda"))?,
            // Po `setupComplete` brak danych to `WouldBlock`, nie `TimedOut`:
            // security-framework na macOS kończy sesję TLS po `TimedOut`.
            None => idle
                .checked_sub(started.elapsed())
                .filter(|left| !left.is_zero())
                .ok_or_else(|| io::Error::new(io::ErrorKind::WouldBlock, "brak danych"))?,
        };
        thread::sleep(left.min(STEP));
        Ok(())
    }

    /// Ponawia operację na gnieździe, czekając między próbami.
    fn io(
        &mut self,
        idle: Duration,
        mut op: impl FnMut(&mut TcpStream) -> io::Result<usize>,
    ) -> io::Result<usize> {
        let started = Instant::now();
        loop {
            match op(&mut self.tcp) {
                Ok(count) => return Ok(count),
                Err(err) if err.kind() == io::ErrorKind::WouldBlock => self.wait(started, idle)?,
                Err(err) => return Err(err),
            }
        }
    }
}

impl Read for Stream {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.io(TICK, |tcp| tcp.read(buf))
    }
}

impl Write for Stream {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let idle = self.write_timeout;
        self.io(idle, |tcp| tcp.write(buf))
    }

    fn flush(&mut self) -> io::Result<()> {
        self.tcp.flush()
    }
}

/// Strumień sesji: zwykły albo TLS; `tungstenite` i handshake TLS widzą tylko `Read`/`Write`.
type Socket = MaybeTlsStream<Stream>;

/// Otwarte połączenie WebSocket Gemini Live.
pub(crate) type Ws = WebSocket<Socket>;

/// Co przyszło z gniazda poza danymi serwera.
pub(crate) enum Frame {
    /// JSON serwera (tekst albo ramka binarna).
    Data(Vec<u8>),
    /// Pong z opcjonalnym numerem Pinga.
    Pong(Option<u64>),
}

/// Porażka próby połączenia albo sesji.
pub(crate) enum Failure {
    /// Nie ma sensu ponawiać (zły klucz, zły adres).
    Permanent(EngineError),
    /// Przejściowa (sieć, 5xx, limit czasu); ponawiamy.
    Temporary(EngineError),
    /// Klient się zatrzymuje; nic nie raportujemy.
    Stopped,
}

/// Jak czytać zamknięcie 1007/1008: ADR-0123 (`gemini_live`) i ADR-0124 (tłumaczenie) różnią się.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CloseRule {
    /// Zachowanie ADR-0123: przed dowodem życia 1008 to odrzucony klucz.
    Legacy { proven: bool },
    /// Zachowanie ADR-0124: liczy się to, czy klucz już działał.
    Renewal { key_ok: bool },
}

/// Czyta jedną ramkę: `None` = brak danych w tym kroku albo ramka pomijalna.
pub(crate) fn read_frame(ws: &mut Ws, rule: CloseRule) -> Option<Result<Frame, Failure>> {
    match ws.read() {
        Ok(Message::Text(text)) => Some(Ok(Frame::Data(text.as_str().as_bytes().to_vec()))),
        Ok(Message::Binary(bytes)) => Some(Ok(Frame::Data(bytes.to_vec()))),
        Ok(Message::Pong(payload)) => Some(Ok(Frame::Pong(
            payload.as_ref().try_into().ok().map(u64::from_be_bytes),
        ))),
        Ok(Message::Close(frame)) => Some(Err(close_failure(frame, rule))),
        Ok(_) => None,
        Err(WsError::Io(err)) if is_timeout(&err) => None,
        Err(err) => Some(Err(io_failure(&err))),
    }
}

/// Po `setupComplete` gniazdo nie ma już terminu łączenia.
pub(crate) fn clear_deadline(ws: &mut Ws) {
    match ws.get_mut() {
        MaybeTlsStream::Plain(stream) => stream.deadline = None,
        MaybeTlsStream::NativeTls(tls) => tls.get_mut().deadline = None,
        _ => {}
    }
}

/// Łączy TCP, TLS (gdy trzeba) i robi handshake WebSocket w terminie `deadline`.
pub(crate) fn connect(
    endpoint: &str,
    api_key: &ApiKey,
    deadline: Instant,
    shared: &Arc<Shared>,
    write_timeout: Duration,
) -> Result<Ws, Failure> {
    let invalid = || Failure::Permanent(EngineError::Failed(ADDRESS_INVALID.to_owned()));
    let uri = endpoint.parse::<Uri>().map_err(|_| invalid())?;
    let host = uri
        .host()
        .unwrap_or_default()
        .trim_matches(['[', ']'])
        .to_owned();
    if host.is_empty() {
        return Err(invalid());
    }
    let loopback = matches!(host.as_str(), "127.0.0.1" | "localhost" | "::1");
    let tls = match uri.scheme_str() {
        Some("wss") => true,
        Some("ws") if loopback => false,
        Some("ws") => {
            return Err(Failure::Permanent(EngineError::Failed(
                ADDRESS_NOT_SECURE.to_owned(),
            )));
        }
        _ => return Err(invalid()),
    };
    if api_key.is_empty() {
        return Err(permanent(KEY_MISSING));
    }
    let port = uri.port_u16().unwrap_or(if tls { 443 } else { 80 });
    let mut request = uri.into_client_request().map_err(|_| invalid())?;
    let value = HeaderValue::from_str(api_key.expose()).map_err(|_| permanent(KEY_INVALID))?;
    request.headers_mut().insert(KEY_HEADER, value);
    let tcp = open_tcp(&host, port, deadline, shared)?;
    tcp.set_nodelay(true)
        .and_then(|()| tcp.set_nonblocking(true))
        .map_err(|_| temporary(UNREACHABLE))?;
    let stream = Stream {
        tcp,
        shared: Arc::clone(shared),
        deadline: Some(deadline),
        write_timeout,
    };
    connect_ws(&host, tls, request, stream, deadline, shared)
}

/// Wiadomość kończąca strumień audio sesji.
pub(crate) fn stream_end_message() -> Message {
    Message::text(serde_json::json!({"realtimeInput": {"audioStreamEnd": true}}).to_string())
}

/// Ping z numerem porządkowym jako treścią.
pub(crate) fn ping_message(id: u64) -> Message {
    Message::Ping(id.to_be_bytes().to_vec().into())
}

/// Wykładniczy backoff (potrójny krok) od `base` do sufitu `cap`.
pub(crate) fn backoff(attempts: u32, base: Duration, cap: Duration) -> Duration {
    let exponent = attempts.saturating_sub(1).min(8);
    base.saturating_mul(3u32.saturating_pow(exponent)).min(cap)
}

fn speaks_about_quota(text: &str) -> bool {
    QUOTA_HINTS.iter().any(|hint| text.contains(hint))
}

fn speaks_about_model(text: &str) -> bool {
    ["model", "not implemented", "not supported", "unsupported"]
        .iter()
        .any(|hint| text.contains(hint))
}

/// Zamknięcie 1007/1008: `Legacy` (ADR-0123) i `Renewal` (ADR-0124) różnią się znaczeniem
/// dowodu życia. W tłumaczeniu po udanym kluczu 1008 bez słów o kluczu to zwykłe zerwanie,
/// a przed pierwszym sukcesem 1008 o modelu to odrzucone żądanie, nie zły klucz.
fn close_failure(frame: Option<CloseFrame>, rule: CloseRule) -> Failure {
    let Some(frame) = frame else {
        return temporary(SERVICE_CLOSED);
    };
    let code = u16::from(frame.code);
    let reason = frame.reason.as_str().to_lowercase();
    let quota = speaks_about_quota(&reason);
    let key_words = AUTH_HINTS.iter().any(|hint| reason.contains(*hint));
    match rule {
        CloseRule::Legacy { proven } => {
            let key_problem = code == 1008 || key_words;
            if matches!(code, 1007 | 1008) && !quota && !proven && key_problem {
                return permanent(KEY_REJECTED);
            }
            temporary(SERVICE_CLOSED)
        }
        CloseRule::Renewal { key_ok } => {
            if quota {
                return temporary(SERVICE_CLOSED);
            }
            if key_words {
                return permanent(KEY_REJECTED);
            }
            if matches!(code, 1007 | 1008) && !key_ok {
                if speaks_about_model(&reason) {
                    return permanent(REQUEST_REJECTED);
                }
                if code == 1008 {
                    return permanent(KEY_REJECTED);
                }
            }
            temporary(SERVICE_CLOSED)
        }
    }
}

pub(crate) fn io_failure(err: &WsError) -> Failure {
    match err {
        WsError::Io(io) if is_timeout(io) => Failure::Temporary(EngineError::Timeout),
        _ => temporary(CONNECTION_LOST),
    }
}

fn is_timeout(err: &io::Error) -> bool {
    matches!(
        err.kind(),
        io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
    )
}

pub(crate) fn time_left(deadline: Instant) -> Result<Duration, Failure> {
    deadline
        .checked_duration_since(Instant::now())
        .filter(|left| !left.is_zero())
        .ok_or(Failure::Temporary(EngineError::Timeout))
}

fn permanent(message: &str) -> Failure {
    Failure::Permanent(EngineError::Unavailable(message.to_owned()))
}

pub(crate) fn temporary(message: &str) -> Failure {
    Failure::Temporary(EngineError::Unavailable(message.to_owned()))
}

fn open_tcp(
    host: &str,
    port: u16,
    deadline: Instant,
    shared: &Shared,
) -> Result<TcpStream, Failure> {
    // DNS nie da się przerwać: `to_socket_addrs` może trwać do odpowiedzi systemu.
    let addresses = (host, port)
        .to_socket_addrs()
        .map_err(|_| temporary(UNREACHABLE))?;
    let mut last = None;
    for address in addresses {
        if shared.is_stopping() {
            return Err(Failure::Stopped);
        }
        shared.record_attempt();
        loop {
            if shared.is_stopping() {
                return Err(Failure::Stopped);
            }
            let slice = time_left(deadline)?.min(CONNECT_SLICE);
            match TcpStream::connect_timeout(&address, slice) {
                Ok(stream) => return Ok(stream),
                Err(err) if is_timeout(&err) => {}
                Err(err) => {
                    last = Some(err);
                    break;
                }
            }
        }
    }
    Err(match last {
        Some(err) if is_timeout(&err) => Failure::Temporary(EngineError::Timeout),
        _ => temporary(UNREACHABLE),
    })
}

fn handshake_stopped(shared: &Shared, deadline: Instant, message: &str) -> Failure {
    if shared.is_stopping() {
        Failure::Stopped
    } else if time_left(deadline).is_err() {
        Failure::Temporary(EngineError::Timeout)
    } else {
        temporary(message)
    }
}

/// Łączy strumień (TLS, gdy trzeba) i robi handshake WebSocket; jedna próba, błąd klasyfikuje.
fn connect_ws(
    host: &str,
    tls: bool,
    request: Request,
    stream: Stream,
    deadline: Instant,
    shared: &Shared,
) -> Result<Ws, Failure> {
    let stream = if tls {
        let connector = native_tls::TlsConnector::new().map_err(|_| temporary(TLS_FAILED))?;
        match connector.connect(host, stream) {
            Ok(stream) => MaybeTlsStream::NativeTls(stream),
            Err(TlsHandshakeError::WouldBlock(_)) | Err(TlsHandshakeError::Failure(_)) => {
                return Err(handshake_stopped(shared, deadline, TLS_FAILED));
            }
        }
    } else {
        MaybeTlsStream::Plain(stream)
    };
    let config = WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE_BYTES))
        .max_frame_size(Some(MAX_MESSAGE_BYTES));
    match client_with_config(request, stream, Some(config)) {
        Ok((ws, _response)) => Ok(ws),
        Err(HandshakeError::Interrupted(_)) => {
            Err(handshake_stopped(shared, deadline, UNREACHABLE))
        }
        Err(HandshakeError::Failure(err)) => Err(if shared.is_stopping() {
            Failure::Stopped
        } else {
            handshake_failure(err)
        }),
    }
}

fn handshake_failure(err: WsError) -> Failure {
    match err {
        WsError::Http(response) => {
            let status = response.status().as_u16();
            let body = response
                .body()
                .as_deref()
                .map(|bytes| String::from_utf8_lossy(bytes).to_lowercase())
                .unwrap_or_default();
            match status {
                401 | 403 if !speaks_about_quota(&body) => permanent(KEY_REJECTED),
                400 => permanent(REQUEST_REJECTED),
                code => temporary(&format!("Usługa Gemini jest niedostępna (kod {code}).")),
            }
        }
        WsError::Io(err) if is_timeout(&err) => Failure::Temporary(EngineError::Timeout),
        _ => temporary(UNREACHABLE),
    }
}
