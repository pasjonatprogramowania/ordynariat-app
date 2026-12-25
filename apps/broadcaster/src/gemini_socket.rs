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

/// Sposób uwierzytelnienia połączenia: Gemini i OpenRouter mają inne nagłówki i komunikaty.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Auth {
    Google,
    OpenRouter,
}

impl Auth {
    fn key_missing(self) -> &'static str {
        match self {
            Self::Google => KEY_MISSING,
            Self::OpenRouter => OPENROUTER_KEY_MISSING,
        }
    }

    fn key_invalid(self) -> &'static str {
        match self {
            Self::Google => KEY_INVALID,
            Self::OpenRouter => OPENROUTER_KEY_INVALID,
        }
    }

    fn key_rejected(self) -> &'static str {
        match self {
            Self::Google => KEY_REJECTED,
            Self::OpenRouter => OPENROUTER_KEY_REJECTED,
        }
    }

    fn request_rejected(self) -> &'static str {
        match self {
            Self::Google => REQUEST_REJECTED,
            Self::OpenRouter => OPENROUTER_REQUEST_REJECTED,
        }
    }

    fn address_invalid(self) -> &'static str {
        match self {
            Self::Google => ADDRESS_INVALID,
            Self::OpenRouter => OPENROUTER_ADDRESS_INVALID,
        }
    }

    fn address_not_secure(self) -> &'static str {
        match self {
            Self::Google => ADDRESS_NOT_SECURE,
            Self::OpenRouter => OPENROUTER_ADDRESS_NOT_SECURE,
        }
    }

    fn unreachable(self) -> &'static str {
        match self {
            Self::Google => UNREACHABLE,
            Self::OpenRouter => OPENROUTER_UNREACHABLE,
        }
    }

    fn tls_failed(self) -> &'static str {
        match self {
            Self::Google => TLS_FAILED,
            Self::OpenRouter => OPENROUTER_TLS_FAILED,
        }
    }

    fn header_name(self) -> &'static str {
        match self {
            Self::Google => KEY_HEADER,
            Self::OpenRouter => "authorization",
        }
    }

    fn header_value(self, key: &str) -> String {
        match self {
            Self::Google => key.to_owned(),
            Self::OpenRouter => format!("Bearer {key}"),
        }
    }
}
/// Wejście wątku roboczego. Jeden kanał trzyma kolejność: `Discard` dotyczy dokładnie dźwięku
/// oddanego przed nim, także gdy wątek stoi w zapisie do gniazda.
pub(crate) enum Input {
    Audio(Vec<f32>),
    Discard,
    /// Koniec fragmentu mowy; tłumacz mowa na mowę go nie wysyła.
    EndUtterance,
}

/// Co ile sprawdzamy flagę zatrzymania i gniazdo.
pub(crate) const TICK: Duration = Duration::from_millis(5);
const STEP: Duration = Duration::from_millis(2);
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
pub(crate) const OPENROUTER_KEY_REJECTED: &str =
    "OpenRouter odrzucił klucz API. Sprawdź klucz w ustawieniach nadawcy.";
pub(crate) const OPENROUTER_KEY_MISSING: &str =
    "Brak klucza API OpenRouter. Wpisz klucz w ustawieniach nadawcy.";
pub(crate) const OPENROUTER_KEY_INVALID: &str =
    "Klucz API OpenRouter zawiera niedozwolone znaki. Sprawdź klucz w ustawieniach nadawcy.";
pub(crate) const OPENROUTER_REQUEST_REJECTED: &str = "OpenRouter odrzucił żądanie połączenia.";
pub(crate) const OPENROUTER_ADDRESS_INVALID: &str = "Nieprawidłowy adres usługi OpenRouter.";
pub(crate) const OPENROUTER_ADDRESS_NOT_SECURE: &str =
    "Adres usługi OpenRouter musi używać wss://.";
pub(crate) const OPENROUTER_UNREACHABLE: &str = "Nie udało się połączyć z usługą OpenRouter.";
pub(crate) const OPENROUTER_TLS_FAILED: &str =
    "Nie udało się nawiązać bezpiecznego połączenia z usługą OpenRouter.";
pub(crate) const OPENROUTER_SERVICE_CLOSED: &str = "Usługa OpenRouter zakończyła połączenie.";
pub(crate) const OPENROUTER_BALANCE: &str =
    "Saldo albo limit klucza OpenRouter jest zbyt niski. Doładuj konto lub zwiększ limit klucza.";
pub(crate) const OPENROUTER_REALTIME_BLOCKED: &str = "OpenRouter odmówił dostępu do Realtime API. Sprawdź dostęp klucza i region w ustawieniach OpenRouter.";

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
    /// OpenRouter: własne komunikaty i brak mieszania z Gemini.
    OpenRouter { key_ok: bool },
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
    auth: Auth,
    deadline: Instant,
    shared: &Arc<Shared>,
    write_timeout: Duration,
) -> Result<Ws, Failure> {
    let invalid = || Failure::Permanent(EngineError::Failed(auth.address_invalid().to_owned()));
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
                auth.address_not_secure().to_owned(),
            )));
        }
        _ => return Err(invalid()),
    };
    if api_key.is_empty() {
        return Err(permanent(auth.key_missing()));
    }
    let port = uri.port_u16().unwrap_or(if tls { 443 } else { 80 });
    let mut request = uri.into_client_request().map_err(|_| invalid())?;
    let header_value = auth.header_value(api_key.expose());
    let value = HeaderValue::from_str(&header_value).map_err(|_| permanent(auth.key_invalid()))?;
    request.headers_mut().insert(auth.header_name(), value);
    let tcp = open_tcp(&host, port, deadline, shared, auth)?;
    tcp.set_nodelay(true)
        .and_then(|()| tcp.set_nonblocking(true))
        .map_err(|_| temporary(auth.unreachable()))?;
    let stream = Stream {
        tcp,
        shared: Arc::clone(shared),
        deadline: Some(deadline),
        write_timeout,
    };
    connect_ws(&host, tls, request, stream, deadline, shared, auth)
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
            // Słowa o kluczu są trwałe tylko przy 1007/1008: 1011 „permission check
            // backend unavailable" po działającym kluczu to zwykłe zerwanie.
            if matches!(code, 1007 | 1008) {
                if key_words {
                    return permanent(KEY_REJECTED);
                }
                if !key_ok {
                    if speaks_about_model(&reason) {
                        return permanent(REQUEST_REJECTED);
                    }
                    if code == 1008 {
                        return permanent(KEY_REJECTED);
                    }
                }
            }
            temporary(SERVICE_CLOSED)
        }
        CloseRule::OpenRouter { key_ok } => {
            if quota {
                return temporary(OPENROUTER_SERVICE_CLOSED);
            }
            if matches!(code, 1007 | 1008) {
                if key_words {
                    return permanent(OPENROUTER_KEY_REJECTED);
                }
                if !key_ok {
                    if speaks_about_model(&reason) {
                        return permanent(OPENROUTER_REQUEST_REJECTED);
                    }
                    if code == 1008 {
                        return permanent(OPENROUTER_KEY_REJECTED);
                    }
                }
            }
            temporary(OPENROUTER_SERVICE_CLOSED)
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

/// Dolna granica czasu na jeden adres: wolne LTE albo łącze satelitarne potrzebuje sekund,
/// a nie milisekund, na zestawienie połączenia.
const MIN_ADDRESS_TIME: Duration = Duration::from_millis(1500);

/// Czas na jeden adres: pozostały czas podzielony po równo między adresy, które zostały,
/// ale nie mniej niż `MIN_ADDRESS_TIME`, żeby martwy pierwszy adres nie zjadł całego terminu
/// pozostałych, i nigdy więcej niż pozostało.
fn per_address(left: Duration, addresses_left: usize) -> Duration {
    let share = left / u32::try_from(addresses_left.max(1)).unwrap_or(u32::MAX);
    share.max(MIN_ADDRESS_TIME).min(left)
}

fn open_tcp(
    host: &str,
    port: u16,
    deadline: Instant,
    shared: &Shared,
    auth: Auth,
) -> Result<TcpStream, Failure> {
    // DNS nie da się przerwać: `to_socket_addrs` może trwać do odpowiedzi systemu.
    let addresses: Vec<_> = (host, port)
        .to_socket_addrs()
        .map_err(|_| temporary(auth.unreachable()))?
        .collect();
    if addresses.is_empty() {
        return Err(temporary(auth.unreachable()));
    }
    // Odmowa zostaje w `last` nawet po późniejszym przekroczeniu czasu: to czytelniejszy błąd.
    let mut last: Option<io::Error> = None;
    for (index, address) in addresses.iter().enumerate() {
        // Wątek łączący jest odłączony; `stop()` nie czeka, ale między adresami kończymy.
        if shared.is_stopping() {
            return Err(Failure::Stopped);
        }
        shared.record_attempt();
        let slice = per_address(time_left(deadline)?, addresses.len() - index);
        match TcpStream::connect_timeout(address, slice) {
            Ok(stream) => return Ok(stream),
            Err(err) if is_timeout(&err) => {
                last.get_or_insert(err);
            }
            Err(err) => last = Some(err),
        }
    }
    Err(connect_failure(last, auth))
}

/// Ostatni błąd adresów: przekroczenie czasu zostaje czasem, odmowa portu zostaje błędem sieci.
fn connect_failure(last: Option<io::Error>, auth: Auth) -> Failure {
    match last {
        Some(err) if is_timeout(&err) => Failure::Temporary(EngineError::Timeout),
        _ => temporary(auth.unreachable()),
    }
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
    auth: Auth,
) -> Result<Ws, Failure> {
    let stream = if tls {
        let connector =
            native_tls::TlsConnector::new().map_err(|_| temporary(auth.tls_failed()))?;
        match connector.connect(host, stream) {
            Ok(stream) => MaybeTlsStream::NativeTls(stream),
            Err(TlsHandshakeError::WouldBlock(_)) | Err(TlsHandshakeError::Failure(_)) => {
                return Err(handshake_stopped(shared, deadline, auth.tls_failed()));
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
            Err(handshake_stopped(shared, deadline, auth.unreachable()))
        }
        Err(HandshakeError::Failure(err)) => Err(if shared.is_stopping() {
            Failure::Stopped
        } else {
            handshake_failure(err, auth)
        }),
    }
}

fn handshake_failure(err: WsError, auth: Auth) -> Failure {
    match err {
        WsError::Http(response) => {
            let status = response.status().as_u16();
            let body = response
                .body()
                .as_deref()
                .map(|bytes| String::from_utf8_lossy(bytes).to_lowercase())
                .unwrap_or_default();
            match auth {
                Auth::Google => match status {
                    401 | 403 if !speaks_about_quota(&body) => permanent(KEY_REJECTED),
                    400 => permanent(REQUEST_REJECTED),
                    code => temporary(&format!("Usługa Gemini jest niedostępna (kod {code}).")),
                },
                Auth::OpenRouter => match status {
                    401 => permanent(auth.key_rejected()),
                    // OpenRouter rezerwuje środki na rozmowę; brak zapasu też zgłasza jako 403.
                    403 if body.contains("budget") => temporary(OPENROUTER_BALANCE),
                    403 if body.contains("realtime") || body.contains("region") => {
                        permanent(OPENROUTER_REALTIME_BLOCKED)
                    }
                    403 => permanent(auth.key_rejected()),
                    402 => temporary(OPENROUTER_BALANCE),
                    400 => permanent(auth.request_rejected()),
                    code => temporary(&format!("Usługa OpenRouter jest niedostępna (kod {code}).")),
                },
            }
        }
        WsError::Io(err) if is_timeout(&err) => Failure::Temporary(EngineError::Timeout),
        _ => temporary(auth.unreachable()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Czas na jeden adres: pozostały czas podzielony między adresy, które zostały, ale nie
    /// mniej niż dolna granica (wolne LTE czy satelita też musi zdążyć) i nigdy więcej niż
    /// pozostało.
    #[test]
    fn per_address_dzieli_pozostaly_czas_miedzy_adresy() {
        assert_eq!(
            per_address(Duration::from_secs(4), 1),
            Duration::from_secs(4)
        );
        assert_eq!(
            per_address(Duration::from_secs(40), 8),
            Duration::from_secs(5)
        );
        // 8 adresów z 12 s: po 1,5 s, nie po 625 ms.
        assert_eq!(
            per_address(Duration::from_secs(12), 8),
            Duration::from_millis(1500)
        );
        assert_eq!(
            per_address(Duration::from_secs(12), 3),
            Duration::from_secs(4)
        );
        // Podział poniżej dolnej granicy podnosi plaster do 1,5 s.
        assert_eq!(
            per_address(Duration::from_secs(4), 3),
            Duration::from_millis(1500)
        );
        // Mało czasu: plaster nie może być dłuższy niż pozostały czas.
        assert_eq!(
            per_address(Duration::from_millis(500), 8),
            Duration::from_millis(500)
        );
        assert_eq!(
            per_address(Duration::from_millis(3), 2),
            Duration::from_millis(3)
        );
        assert_eq!(
            per_address(Duration::from_secs(4), 0),
            Duration::from_secs(4)
        );
    }

    /// Flaga zatrzymania jest sprawdzana przed każdym adresem.
    #[test]
    fn stop_flag_before_connecting_gives_stopped() {
        let shared = Shared::default();
        shared.stop();
        let outcome = open_tcp(
            "127.0.0.1",
            9,
            Instant::now() + Duration::from_secs(1),
            &shared,
            Auth::Google,
        );
        assert!(
            matches!(outcome, Err(Failure::Stopped)),
            "flaga zatrzymania nie jest sprawdzana"
        );
    }

    /// Odmowa portu to błąd sieci, nie przekroczenie czasu.
    #[test]
    fn refused_port_is_not_a_timeout() {
        let refused = connect_failure(
            Some(io::Error::from(io::ErrorKind::ConnectionRefused)),
            Auth::Google,
        );
        match refused {
            Failure::Temporary(EngineError::Unavailable(message)) => {
                assert_eq!(message, UNREACHABLE)
            }
            Failure::Temporary(EngineError::Timeout) => {
                panic!("odmowa portu zgłoszona jako Timeout")
            }
            _ => panic!("oczekiwano błędu sieci przy odmowie portu"),
        }
        let timed_out =
            connect_failure(Some(io::Error::from(io::ErrorKind::TimedOut)), Auth::Google);
        assert!(matches!(
            timed_out,
            Failure::Temporary(EngineError::Timeout)
        ));
        let none = connect_failure(None, Auth::Google);
        assert!(matches!(
            none,
            Failure::Temporary(EngineError::Unavailable(_))
        ));
    }
}
