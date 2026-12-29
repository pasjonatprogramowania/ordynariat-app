//! Wbudowany serwer strumienia MP3 i fan-out dla trybu tunelu (ADR-0109 pkt 3).
//!
//! Serwer nasłuchuje tylko na `127.0.0.1`; adres publiczny wystawia `cloudflared`.
//! Token sesji jest częścią ścieżki (`/s/<token>/stream.mp3`) i nie trafia do logów.
//! Każdy słuchacz ma własny ograniczony kanał, a jego wątek klienta sam zapisuje
//! strumień, więc wolny klient nie blokuje pozostałych: przy przepełnieniu bufora
//! jest rozłączany (issue #668).
//!
//! Obok długiego strumienia serwer wydaje krótkie porcje HLS (`live.m3u8`, `<numer>.ts`),
//! bo tunel wstrzymuje początek długiej odpowiedzi o kilkanaście sekund (ADR-0144).

use crate::hls::HlsSegmenter;
use crate::sink::{Sink, SinkError};
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, SyncSender, TrySendError, sync_channel};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// Enkoder PCM → MP3 (sidecar; wybór enkodera to osobne issue — ADR-0109).
pub trait Mp3Encoder {
    /// Koduje porcję PCM mono do bajtów strumienia MP3.
    fn encode(&mut self, pcm: &[f32]) -> Result<Vec<u8>, SinkError>;
}

/// Ile porcji MP3 może czekać na jednego słuchacza, zanim zostanie rozłączony.
const CLIENT_BUFFER_CHUNKS: usize = 32;
/// Pełne ramki ciszy na początek strumienia. Bez nich przeglądarka dostaje ramkę
/// uciętą w połowie i zbiera ponad 8 s zapasu, zanim zagra (ADR-0135).
const SILENT_INTRO: &[u8] = include_bytes!("../../../infra/icecast/msza-intro.mp3");
/// Ile ostatnich bajtów dostaje nowy słuchacz: 5 s przy 64 kb/s (ADR-0135).
const START_BYTES: usize = 40_000;
/// Siedem pełnych ramek z [`SILENT_INTRO`]; reszta pliku to dopełnienie zerami.
const SILENT_FRAMES_BYTES: usize = 7 * 192;
/// Nazwa listy porcji HLS obok `stream.mp3`.
const PLAYLIST_NAME: &str = "live.m3u8";
/// Po takiej ciszy słuchacz HLS przestaje się liczyć (listę pobiera co ok. 2 s).
const HLS_LISTENER_TTL: Duration = Duration::from_secs(10);
/// Najdłuższy przyjmowany numer słuchacza HLS.
const HLS_ID_LIMIT: usize = 64;
/// Ile czeka na następne żądanie otwarte połączenie. Dłużej niż 90 s, po których
/// `cloudflared` sam zamyka nieużywane połączenia, żeby nie trafił w zamknięte.
const KEEP_ALIVE: Duration = Duration::from_secs(120);
/// Co ile czekające połączenie sprawdza flagę stopu.
const KEEP_ALIVE_STEP: Duration = Duration::from_millis(250);
/// Czas na całe żądanie HTTP (linia startowa i nagłówki razem).
const REQUEST_DEADLINE: Duration = Duration::from_secs(2);
/// Górny limit całego żądania HTTP: dłuższe jest odrzucane bez czytania dalej.
const REQUEST_LIMIT: usize = 16 * 1024;
/// Bufor odczytu żądań jednego połączenia.
const REQUEST_BUFFER: usize = 4096;
/// Pauza po błędzie accept, w krokach: stop jest widoczny od razu.
const ACCEPT_ERROR_PAUSE: Duration = Duration::from_millis(100);
/// Krok sprawdzania flagi stopu w pauzach.
const PAUSE_STEP: Duration = Duration::from_millis(10);
/// Po tylu błędach accept z rzędu awaria trafia do logu.
const ACCEPT_ERROR_LIMIT: u32 = 5;

const OK_HEADERS: &[u8] = b"HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\n\
Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\
Icy-MetaData: 0\r\nTransfer-Encoding: chunked\r\n\r\n";
const HEAD_HEADERS: &[u8] = b"HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\n\
Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\
Icy-MetaData: 0\r\n\r\n";
const NOT_FOUND: &[u8] = b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\
Access-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
const BUSY: &[u8] = b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\
Retry-After: 5\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";

/// Jeden zarejestrowany słuchacz: kanał porcji i gniazdo do awaryjnego zamknięcia.
#[derive(Debug)]
struct ClientHandle {
    sender: SyncSender<Vec<u8>>,
    stream: TcpStream,
}

/// Słuchacze i ostatnie bajty strumienia pod jedną blokadą: nowy słuchacz nie
/// gubi ani nie powtarza dźwięku nadanego w chwili dołączania.
#[derive(Debug, Default)]
struct Listeners {
    clients: Vec<ClientHandle>,
    recent: VecDeque<u8>,
    hls: HlsSegmenter,
    /// Słuchacze HLS: losowy numer ze strony i czas ostatniego pobrania listy.
    hls_seen: HashMap<String, Instant>,
}

impl Listeners {
    /// Liczba słuchaczy obu adresów; zapomina słuchaczy HLS, którzy zamilkli.
    fn count(&mut self, now: Instant) -> usize {
        self.hls_seen
            .retain(|_, seen| now.saturating_duration_since(*seen) < HLS_LISTENER_TTL);
        self.clients.len() + self.hls_seen.len()
    }

    /// Odnotowuje słuchacza HLS; `false`, gdy nowy nie mieści się w limicie.
    fn admit_hls(&mut self, id: &str, max_listeners: usize, now: Instant) -> bool {
        let full = self.count(now) >= max_listeners;
        if full && !self.hls_seen.contains_key(id) {
            return false;
        }
        self.hls_seen.insert(id.to_string(), now);
        true
    }

    /// Zapamiętuje porcję i odrzuca bajty starsze niż [`START_BYTES`].
    fn remember(&mut self, bytes: &[u8]) {
        self.recent.extend(bytes);
        let excess = self.recent.len().saturating_sub(START_BYTES);
        self.recent.drain(..excess);
    }

    /// Początek dla nowego słuchacza; `None`, gdy nic jeszcze nie nadano
    /// (wtedy strumień i tak zaczyna się od pełnej ramki).
    fn start(&self) -> Option<Vec<u8>> {
        (!self.recent.is_empty())
            .then(|| SILENT_INTRO.iter().chain(&self.recent).copied().collect())
    }
}

/// Wbudowany serwer HTTP strumienia MP3 (jeden token, limit słuchaczy).
#[derive(Debug)]
pub struct TunnelServer {
    addr: SocketAddr,
    path: String,
    listeners: Arc<Mutex<Listeners>>,
    shutdown: Arc<AtomicBool>,
    accept_thread: Option<thread::JoinHandle<()>>,
    /// Trwała awaria przyjmowania: seria błędów accept albo nieudanych wątków
    /// klientów; kasowana dopiero, gdy żadna seria nie jest na limicie.
    /// W oknie zgłasza ją `BroadcastController::status()` (nie [`TunnelSink`]).
    accept_failing: Arc<AtomicBool>,
}

impl TunnelServer {
    /// Uruchamia serwer na wolnym porcie `127.0.0.1`; `max_listeners` ≥ 1.
    pub fn start(token: &str, max_listeners: usize) -> std::io::Result<Self> {
        assert!(!token.is_empty(), "token sesji nie może być pusty");
        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        listener.set_nonblocking(true)?;
        let addr = listener.local_addr()?;
        let path = format!("/s/{token}/stream.mp3");
        let listeners = Arc::new(Mutex::new(Listeners {
            hls: HlsSegmenter::with_silence(&SILENT_INTRO[..SILENT_FRAMES_BYTES]),
            ..Listeners::default()
        }));
        let shutdown = Arc::new(AtomicBool::new(false));
        let accept_failing = Arc::new(AtomicBool::new(false));
        let accept = {
            let listeners = Arc::clone(&listeners);
            let shutdown = Arc::clone(&shutdown);
            let accept_failing = Arc::clone(&accept_failing);
            let path = path.clone();
            let max_listeners = max_listeners.max(1);
            thread::spawn(move || {
                run_accept_loop(
                    || listener.accept().map(|(stream, _)| stream),
                    &shutdown,
                    &accept_failing,
                    |error| eprintln!("serwer tunelu nie przyjmuje połączeń: {error}"),
                    thread::sleep,
                    |stream| {
                        let listeners = Arc::clone(&listeners);
                        let shutdown = Arc::clone(&shutdown);
                        let path = path.clone();
                        thread::Builder::new()
                            .spawn(move || {
                                handle_client(stream, &path, &listeners, max_listeners, &shutdown)
                            })
                            .map(|_| ())
                    },
                );
            })
        };
        Ok(Self {
            addr,
            path,
            listeners,
            shutdown,
            accept_thread: Some(accept),
            accept_failing,
        })
    }

    /// Adres nasłuchu (zawsze `127.0.0.1`).
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    /// Ścieżka strumienia z tokenem sesji.
    pub fn path(&self) -> &str {
        &self.path
    }

    /// Liczba aktualnie podłączonych słuchaczy.
    pub fn listener_count(&self) -> usize {
        self.listeners
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .count(Instant::now())
    }

    /// Czy przyjmowanie połączeń trwale zawodzi (seria błędów accept albo wątków klientów).
    pub fn accept_failing(&self) -> bool {
        self.accept_failing.load(Ordering::Acquire)
    }

    /// Zatrzymuje pętlę accept i ustawia flagę trwałej awarii (tylko testy okna).
    ///
    /// Czeka na zakończenie wątku accept, żeby pętla nie skasowała flagi
    /// przy pierwszym `WouldBlock`.
    #[doc(hidden)]
    pub fn force_accept_failing_for_test(&self, failing: bool) {
        self.shutdown.store(true, Ordering::Release);
        if let Some(handle) = self.accept_thread.as_ref() {
            while !handle.is_finished() {
                thread::sleep(PAUSE_STEP);
            }
        }
        self.accept_failing.store(failing, Ordering::Release);
    }

    /// Wysyła bajty do wszystkich słuchaczy bez czekania na sieć.
    ///
    /// Klient z przepełnionym buforem jest rozłączany zamiast opóźniać resztę.
    pub fn broadcast(&self, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        let mut listeners = self
            .listeners
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        listeners.remember(bytes);
        listeners.hls.push(bytes);
        listeners
            .clients
            .retain(|client| match client.sender.try_send(bytes.to_vec()) {
                Ok(()) => true,
                Err(TrySendError::Full(_)) => {
                    let _ = client.stream.shutdown(Shutdown::Both);
                    false
                }
                Err(TrySendError::Disconnected(_)) => false,
            });
    }
}

/// Pętla przyjmowania połączeń; `accept`, `report` i `sleep` są wstrzykiwane w testach.
///
/// Błąd accept nie kończy pracy serwera: po krótkiej pauzie (reagującej na flagę
/// stopu) pętla próbuje dalej, a seria błędów jest zgłaszana przez `report`.
/// `accept_failing` niesie trwałą awarię do okna: ustawia ją seria
/// [`ACCEPT_ERROR_LIMIT`] błędów accept albo nieudanych spawnów wątków klientów,
/// a kasuje dopiero stan, w którym żadna seria nie jest na limicie. `WouldBlock`
/// zeruje tylko serię accept: gniazdo odpowiada, ale nieudany spawn (na Linuksie/
/// macOS sam ma rodzaj `WouldBlock`) i błąd `on_client` o dowolnym rodzaju liczą
/// się do serii spawnów, którą kończy wyłącznie udany spawn.
fn run_accept_loop<A, R, S, C>(
    mut accept: A,
    shutdown: &AtomicBool,
    accept_failing: &AtomicBool,
    mut report: R,
    mut sleep: S,
    mut on_client: C,
) where
    A: FnMut() -> std::io::Result<TcpStream>,
    R: FnMut(&std::io::Error),
    S: FnMut(Duration),
    C: FnMut(TcpStream) -> std::io::Result<()>,
{
    // Dwie osobne serie: błędy accept i nieudane spawny wątków klientów.
    let mut accept_errors = 0u32;
    let mut spawn_errors = 0u32;
    while !shutdown.load(Ordering::Acquire) {
        match accept() {
            Ok(stream) => {
                accept_errors = 0;
                match on_client(stream) {
                    Ok(()) => {
                        spawn_errors = 0;
                        accept_failing.store(false, Ordering::Release);
                    }
                    Err(error) => {
                        spawn_errors = spawn_errors.saturating_add(1);
                        accept_failing.store(spawn_errors >= ACCEPT_ERROR_LIMIT, Ordering::Release);
                        if spawn_errors == ACCEPT_ERROR_LIMIT {
                            report(&error);
                        }
                        pause_after_error(shutdown, &mut sleep);
                    }
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                // Pętla odpytuje nieblokujący nasłuch: WouldBlock zeruje tylko
                // serię accept. Serii spawnów nie rusza, bo nieudany spawn też
                // bywa WouldBlock, a trwa ona do udanego spawnu.
                accept_errors = 0;
                accept_failing.store(spawn_errors >= ACCEPT_ERROR_LIMIT, Ordering::Release);
                sleep(PAUSE_STEP);
            }
            Err(error) => {
                accept_errors = accept_errors.saturating_add(1);
                accept_failing.store(
                    accept_errors >= ACCEPT_ERROR_LIMIT || spawn_errors >= ACCEPT_ERROR_LIMIT,
                    Ordering::Release,
                );
                if accept_errors == ACCEPT_ERROR_LIMIT {
                    report(&error);
                }
                pause_after_error(shutdown, &mut sleep);
            }
        }
    }
}

/// Pauza po błędzie accept w krótkich krokach; flaga stopu przerywa ją od razu.
fn pause_after_error(shutdown: &AtomicBool, sleep: &mut impl FnMut(Duration)) {
    let mut left = ACCEPT_ERROR_PAUSE;
    while !left.is_zero() && !shutdown.load(Ordering::Acquire) {
        let step = left.min(PAUSE_STEP);
        sleep(step);
        left -= step;
    }
}

impl Drop for TunnelServer {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::Release);
        if let Some(handle) = self.accept_thread.take() {
            let _ = handle.join();
        }
        let mut listeners = self
            .listeners
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        for client in &listeners.clients {
            let _ = client.stream.shutdown(Shutdown::Both);
        }
        listeners.clients.clear();
    }
}

fn handle_client(
    mut stream: TcpStream,
    expected_path: &str,
    listeners: &Mutex<Listeners>,
    max_listeners: usize,
    shutdown: &AtomicBool,
) {
    // Gniazdo przyjęte przez nasłuch nieblokujący dziedziczy ten tryb (Windows):
    // pierwszy odczyt wróciłby od razu i połączenie zostałoby zamknięte.
    if stream.set_nonblocking(false).is_err() {
        return;
    }
    let base = expected_path.trim_end_matches("stream.mp3");
    let mut buffer = RequestBuffer::new();
    let request = loop {
        let Some(request) =
            read_request_line_buffered(&mut stream, &mut buffer, Instant::now() + REQUEST_DEADLINE)
        else {
            return;
        };
        let Some(response) = hls_response(&request, base, listeners, max_listeners) else {
            break request;
        };
        // Krótkie odpowiedzi idą jednym połączeniem: nowe na każdą porcję zajmowałoby
        // po zamknięciu port na ok. 2 minuty i przy wielu słuchaczach portów by zabrakło.
        let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
        if stream.write_all(&response).is_err()
            || shutdown.load(Ordering::SeqCst)
            || (!buffer.has_bytes() && !wait_for_request(&stream, shutdown))
        {
            return;
        }
    };
    let mut parts = request.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    if target != expected_path || !matches!(method, "GET" | "HEAD") {
        let _ = stream.write_all(NOT_FOUND);
        return;
    }
    if method == "HEAD" {
        // Nagłówki jak dla strumienia, bez ciała i bez zajmowania miejsca słuchacza.
        let _ = stream.write_all(HEAD_HEADERS);
        return;
    }
    let mut list = listeners.lock().unwrap_or_else(|error| error.into_inner());
    // Drop ustawia flagę przed wzięciem tej blokady, więc klient, który jeszcze
    // nie zdążył się zarejestrować, wychodzi tutaj i nie zostawia osieroconego
    // wpisu (jego wątek trzymałby wtedy własny nadawca kanału).
    if shutdown.load(Ordering::Acquire) {
        return;
    }
    if list.count(Instant::now()) >= max_listeners {
        let _ = stream.write_all(BUSY);
        return;
    }
    if stream
        .write_all(OK_HEADERS)
        .and_then(|()| stream.flush())
        .is_err()
    {
        return;
    }
    let _ = stream.set_read_timeout(None);
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    let Ok(control) = stream.try_clone() else {
        return;
    };
    let (sender, receiver) = sync_channel(CLIENT_BUFFER_CHUNKS);
    if let Some(start) = list.start() {
        // Kolejka jest pusta, więc wysyłka się mieści i nie czeka.
        let _ = sender.try_send(start);
    }
    // Rejestracja przed pętlą zapisującą: każda porcja nadana po niej czeka
    // w kolejce tego słuchacza. Blokada listy jest zwalniana przed zapisem,
    // żeby wolny klient nie wstrzymywał broadcastu ani innych klientów.
    list.clients.push(ClientHandle {
        sender,
        stream: control,
    });
    drop(list);
    write_stream(&mut stream, receiver);
}

/// Cała odpowiedź na żądanie listy albo porcji HLS; `None`, gdy żądanie dotyczy czego innego.
fn hls_response(
    request: &str,
    base: &str,
    listeners: &Mutex<Listeners>,
    max_listeners: usize,
) -> Option<Vec<u8>> {
    let target = request.strip_prefix("GET ")?.split_whitespace().next()?;
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let name = path.strip_prefix(base)?;
    let is_playlist = name == PLAYLIST_NAME;
    if !is_playlist && !name.ends_with(".ts") {
        return None;
    }
    let mut list = listeners.lock().unwrap_or_else(|error| error.into_inner());
    if is_playlist {
        // Bez numeru (np. odtwarzacz spoza strony) wszyscy liczą się jako jeden słuchacz.
        let id = query.strip_prefix("s=").unwrap_or("");
        if id.len() > HLS_ID_LIMIT {
            return Some(short_response("404 Not Found", "text/plain", &[]));
        }
        if !list.admit_hls(id, max_listeners, Instant::now()) {
            return Some(short_response("503 Service Unavailable", "text/plain", &[]));
        }
        let body = list.hls.playlist().unwrap_or_default();
        drop(list);
        return Some(short_response(
            "200 OK",
            "application/vnd.apple.mpegurl",
            body.as_bytes(),
        ));
    }
    let segment = name
        .strip_suffix(".ts")
        .and_then(|number| number.parse().ok())
        .and_then(|number| list.hls.segment(number));
    drop(list);
    Some(match segment {
        Some(segment) => short_response("200 OK", "video/mp2t", &segment),
        None => short_response("404 Not Found", "text/plain", &[]),
    })
}

/// Zamknięta odpowiedź z długością: tunel oddaje ją od razu, a połączenie zostaje otwarte.
fn short_response(status: &str, content_type: &str, body: &[u8]) -> Vec<u8> {
    let mut response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
        body.len()
    )
    .into_bytes();
    response.extend_from_slice(body);
    response
}

/// Czeka na następne żądanie w otwartym połączeniu; `false` = koniec połączenia.
fn wait_for_request(stream: &TcpStream, shutdown: &AtomicBool) -> bool {
    if stream.set_read_timeout(Some(KEEP_ALIVE_STEP)).is_err() {
        return false;
    }
    let deadline = Instant::now() + KEEP_ALIVE;
    while Instant::now() < deadline && !shutdown.load(Ordering::Acquire) {
        match stream.peek(&mut [0u8; 1]) {
            Ok(count) => return count > 0,
            Err(error)
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::WouldBlock
                        | std::io::ErrorKind::TimedOut
                        | std::io::ErrorKind::Interrupted
                ) => {}
            Err(_) => return false,
        }
    }
    false
}

/// Pętla zapisująca porcje jednego słuchacza; kończy się po zamknięciu kanału.
///
/// Pisze ją wątek klienta, więc obsługa nie tworzy drugiego wątku na słuchacza.
fn write_stream(stream: &mut TcpStream, payloads: Receiver<Vec<u8>>) {
    while let Ok(payload) = payloads.recv() {
        if write_chunk(stream, &payload).is_err() {
            break;
        }
    }
    // Odbiornik znika przed porcją kończącą: po błędzie zapisu nadawca w liście
    // jest już rozłączony, więc następny broadcast usunie martwego klienta.
    drop(payloads);
    let _ = stream.write_all(b"0\r\n\r\n");
    let _ = stream.flush();
    let _ = stream.shutdown(Shutdown::Both);
}

fn write_chunk(stream: &mut TcpStream, payload: &[u8]) -> std::io::Result<()> {
    write!(stream, "{:x}\r\n", payload.len())?;
    stream.write_all(payload)?;
    stream.write_all(b"\r\n")?;
    stream.flush()
}

/// Źródło bajtów żądania; w testach podstawiany, żeby policzyć odczyty.
trait RequestSource {
    fn set_timeout(&mut self, timeout: Option<Duration>) -> std::io::Result<()>;
    fn read_bytes(&mut self, buf: &mut [u8]) -> std::io::Result<usize>;
}

impl RequestSource for TcpStream {
    fn set_timeout(&mut self, timeout: Option<Duration>) -> std::io::Result<()> {
        TcpStream::set_read_timeout(self, timeout)
    }

    fn read_bytes(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        Read::read(self, buf)
    }
}

/// Bufor jednego połączenia; bajty po końcu żądania zostają na następne.
struct RequestBuffer {
    bytes: [u8; REQUEST_BUFFER],
    start: usize,
    end: usize,
}

impl RequestBuffer {
    fn new() -> Self {
        Self {
            bytes: [0u8; REQUEST_BUFFER],
            start: 0,
            end: 0,
        }
    }

    fn has_bytes(&self) -> bool {
        self.start < self.end
    }
}

/// Czyta linię startową i nagłówki żądania w jednym terminie `deadline`.
///
/// Termin obejmuje całe żądanie: klient wysyłający bajt po bajcie nie
/// przedłuża sobie czekania (limit gniazda działa na pojedynczy odczyt).
/// [`REQUEST_LIMIT`] obejmuje całe żądanie: po jego przekroczeniu `None`.
#[cfg(test)]
fn read_request_line_within(stream: &mut TcpStream, deadline: Instant) -> Option<String> {
    let mut buffer = RequestBuffer::new();
    read_request_line_buffered(stream, &mut buffer, deadline)
}

#[cfg(test)]
fn read_request_line_from<S: RequestSource>(source: &mut S, deadline: Instant) -> Option<String> {
    let mut buffer = RequestBuffer::new();
    read_request_line_buffered(source, &mut buffer, deadline)
}

fn read_request_line_buffered<S: RequestSource>(
    source: &mut S,
    buffer: &mut RequestBuffer,
    deadline: Instant,
) -> Option<String> {
    let mut budget = REQUEST_LIMIT;
    let line = read_line_buffered(source, buffer, deadline, &mut budget)?;
    if line.is_empty() {
        return None;
    }
    loop {
        let header = read_line_buffered(source, buffer, deadline, &mut budget)?;
        if header.iter().all(u8::is_ascii_whitespace) {
            break;
        }
    }
    Some(String::from_utf8_lossy(&line).trim_end().to_string())
}

/// Czyta jedną linię, zanim minie `deadline`; `None` = błąd, termin albo limit.
///
/// Limit czasu jest ustawiany przed odczytem do bufora na resztę terminu, więc
/// kolejne bajty nie przedłużają czekania. `budget` to reszta limitu całego
/// żądania: każdy odczytany bajt go zmniejsza, zero kończy czytanie.
fn read_line_buffered<S: RequestSource>(
    source: &mut S,
    buffer: &mut RequestBuffer,
    deadline: Instant,
    budget: &mut usize,
) -> Option<Vec<u8>> {
    let mut line = Vec::new();
    loop {
        if buffer.start == buffer.end {
            if *budget == 0 {
                return None;
            }
            let remaining = deadline.checked_duration_since(Instant::now())?;
            if remaining.is_zero() {
                return None;
            }
            buffer.start = 0;
            buffer.end = 0;
            source.set_timeout(Some(remaining)).ok()?;
            match source.read_bytes(&mut buffer.bytes) {
                Ok(0) => return Some(line),
                Ok(count) => buffer.end = count,
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => return None,
            }
        }
        while buffer.start < buffer.end {
            if *budget == 0 {
                return None;
            }
            let remaining = deadline.checked_duration_since(Instant::now())?;
            if remaining.is_zero() {
                return None;
            }
            let byte = buffer.bytes[buffer.start];
            buffer.start += 1;
            *budget -= 1;
            if byte == b'\n' {
                return Some(line);
            }
            line.push(byte);
        }
    }
}

/// Wyjście potoku do wbudowanego serwera: koduje PCM i rozsyła do słuchaczy.
pub struct TunnelSink<E: Mp3Encoder> {
    server: TunnelServer,
    encoder: E,
}

impl<E: Mp3Encoder> TunnelSink<E> {
    /// Łączy serwer z enkoderem MP3.
    pub fn new(server: TunnelServer, encoder: E) -> Self {
        Self { server, encoder }
    }

    /// Dostęp do serwera (adres, ścieżka, liczba słuchaczy).
    pub fn server(&self) -> &TunnelServer {
        &self.server
    }
}

impl<E: Mp3Encoder> Sink for TunnelSink<E> {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        let mp3 = self.encoder.encode(pcm)?;
        self.server.broadcast(&mp3);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    #[test]
    fn silent_hls_listener_frees_its_place_after_the_limit() {
        let mut list = Listeners::default();
        let start = Instant::now();
        let just_before = start + HLS_LISTENER_TTL - Duration::from_millis(1);
        assert!(list.admit_hls("a", 1, start));
        assert!(!list.admit_hls("b", 1, just_before), "miejsce zajęte");
        // Pobranie listy przedłuża miejsce.
        assert!(list.admit_hls("a", 1, just_before));
        assert!(!list.admit_hls("b", 1, start + HLS_LISTENER_TTL));
        assert!(list.admit_hls("b", 1, just_before + HLS_LISTENER_TTL));
        assert_eq!(list.count(just_before + HLS_LISTENER_TTL), 1);
    }

    #[test]
    fn accept_loop_survives_errors_and_reports_a_streak() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port lokalny");
        let addr = listener.local_addr().expect("adres");
        // Klient czeka w kolejce nasłuchu: jedna próba accept zakończy się sukcesem.
        let _client = TcpStream::connect(addr).expect("połączenie");

        let shutdown = Arc::new(AtomicBool::new(false));
        let failing = AtomicBool::new(false);
        let calls = Arc::new(AtomicUsize::new(0));
        let handled = Arc::new(AtomicUsize::new(0));
        let reports = Arc::new(Mutex::new(Vec::new()));
        let sleeps = Arc::new(Mutex::new(Vec::new()));

        let errors_before_success = ACCEPT_ERROR_LIMIT as usize + 1;
        run_accept_loop(
            {
                let calls = Arc::clone(&calls);
                let shutdown = Arc::clone(&shutdown);
                move || {
                    let nth = calls.fetch_add(1, Ordering::SeqCst);
                    if nth < errors_before_success {
                        return Err(std::io::Error::other("awaria"));
                    }
                    if nth == errors_before_success {
                        return listener.accept().map(|(stream, _)| stream);
                    }
                    if nth < errors_before_success + 1 + ACCEPT_ERROR_LIMIT as usize {
                        return Err(std::io::Error::other("awaria"));
                    }
                    shutdown.store(true, Ordering::SeqCst);
                    Err(std::io::Error::other("koniec"))
                }
            },
            &shutdown,
            &failing,
            |error| reports.lock().unwrap().push(error.to_string()),
            |duration| sleeps.lock().unwrap().push(duration),
            |_stream| {
                handled.fetch_add(1, Ordering::SeqCst);
                Ok(())
            },
        );

        // Pętla nie kończy się po pierwszym błędzie: po serii prób przyjmuje klienta.
        assert_eq!(handled.load(Ordering::SeqCst), 1, "klient nie przyjęty");
        assert_eq!(
            calls.load(Ordering::SeqCst),
            2 * ACCEPT_ERROR_LIMIT as usize + 3,
            "pętla nie zatrzymała się na fladze"
        );
        // Awaria zgłaszana raz na serię; sukces zaczyna serię od nowa.
        let reports = reports.lock().unwrap();
        assert_eq!(reports.len(), 2, "{reports:?}");
        assert!(reports.iter().all(|report| report.contains("awaria")));
        // Pauza po każdym błędzie poza ostatnim (stop ustawiony przed pauzą).
        let sleeps = sleeps.lock().unwrap();
        assert_eq!(
            sleeps.iter().copied().sum::<Duration>(),
            ACCEPT_ERROR_PAUSE * (errors_before_success + ACCEPT_ERROR_LIMIT as usize) as u32
        );
        assert!(sleeps.iter().all(|step| *step <= PAUSE_STEP), "{sleeps:?}");
    }

    #[test]
    fn accept_flag_follows_the_error_series_and_recovers() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port lokalny");
        let addr = listener.local_addr().expect("adres");
        // Klient czeka w kolejce nasłuchu: skryptowany accept może odnieść sukces.
        let _client = TcpStream::connect(addr).expect("połączenie");

        let shutdown = Arc::new(AtomicBool::new(false));
        let failing = Arc::new(AtomicBool::new(false));
        let calls = Arc::new(AtomicUsize::new(0));
        let reports = Arc::new(AtomicUsize::new(0));
        let observed = Arc::new(Mutex::new(Vec::new()));

        run_accept_loop(
            {
                let calls = Arc::clone(&calls);
                let shutdown = Arc::clone(&shutdown);
                let failing = Arc::clone(&failing);
                let observed = Arc::clone(&observed);
                move || {
                    let nth = calls.fetch_add(1, Ordering::SeqCst);
                    observed
                        .lock()
                        .unwrap()
                        .push(failing.load(Ordering::SeqCst));
                    match nth {
                        // Cztery błędy to jeszcze nie awaria, piąty ustawia flagę.
                        0..=4 => Err(std::io::Error::other("awaria")),
                        // Szósty błąd nie zgłasza serii drugi raz.
                        5 => Err(std::io::Error::other("awaria")),
                        // WouldBlock znaczy, że gniazdo działa: seria i flaga od nowa.
                        6 => Err(std::io::Error::from(std::io::ErrorKind::WouldBlock)),
                        7..=11 => Err(std::io::Error::other("awaria")),
                        // Sukces też kasuje flagę.
                        12 => listener.accept().map(|(stream, _)| stream),
                        _ => {
                            shutdown.store(true, Ordering::SeqCst);
                            Err(std::io::Error::other("koniec"))
                        }
                    }
                }
            },
            &shutdown,
            &failing,
            |_error| {
                reports.fetch_add(1, Ordering::SeqCst);
            },
            |_duration| {},
            |_stream| Ok(()),
        );

        assert_eq!(reports.load(Ordering::SeqCst), 2, "zgłoszenie raz na serię");
        assert!(!failing.load(Ordering::SeqCst), "sukces kasuje flagę");
        assert_eq!(
            *observed.lock().unwrap(),
            vec![
                false, false, false, false, false, true, true, false, false, false, false, false,
                true, false,
            ],
            "flaga ma iść za serią błędów, a WouldBlock i sukces ją kasować"
        );
    }

    #[test]
    fn client_thread_spawn_failure_counts_as_an_accept_error() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port lokalny");
        let addr = listener.local_addr().expect("adres");
        // Klienci czekają w kolejce nasłuchu: accept odnosi sukces, a zawodzi dopiero wątek.
        let _clients: Vec<TcpStream> = (0..ACCEPT_ERROR_LIMIT)
            .map(|_| TcpStream::connect(addr).expect("połączenie"))
            .collect();

        let shutdown = Arc::new(AtomicBool::new(false));
        let calls = AtomicUsize::new(0);
        let failing = AtomicBool::new(false);
        let reports = AtomicUsize::new(0);

        run_accept_loop(
            || {
                if calls.fetch_add(1, Ordering::SeqCst) >= ACCEPT_ERROR_LIMIT as usize {
                    shutdown.store(true, Ordering::SeqCst);
                    return Err(std::io::Error::other("koniec"));
                }
                listener.accept().map(|(stream, _)| stream)
            },
            &shutdown,
            &failing,
            |_error| {
                reports.fetch_add(1, Ordering::SeqCst);
            },
            |_duration| {},
            |_stream| Err(std::io::Error::other("brak wątku")),
        );

        assert!(failing.load(Ordering::SeqCst), "seria ustawia flagę awarii");
        assert_eq!(reports.load(Ordering::SeqCst), 1, "zgłoszenie raz na serię");
    }

    #[test]
    fn would_block_does_not_reset_a_lasting_spawn_failure() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port lokalny");
        let addr = listener.local_addr().expect("adres");
        // Klienci czekają w kolejce nasłuchu: accept odnosi sukces, a zawodzi dopiero wątek.
        let _clients: Vec<TcpStream> = (0..ACCEPT_ERROR_LIMIT)
            .map(|_| TcpStream::connect(addr).expect("połączenie"))
            .collect();

        let shutdown = Arc::new(AtomicBool::new(false));
        let failing = Arc::new(AtomicBool::new(false));
        let calls = Arc::new(AtomicUsize::new(0));
        let reports = Arc::new(AtomicUsize::new(0));
        let last_would_block = 2 * ACCEPT_ERROR_LIMIT as usize - 1;

        run_accept_loop(
            {
                let calls = Arc::clone(&calls);
                let shutdown = Arc::clone(&shutdown);
                move || {
                    let nth = calls.fetch_add(1, Ordering::SeqCst);
                    if nth % 2 == 1 {
                        if nth == last_would_block {
                            shutdown.store(true, Ordering::SeqCst);
                        }
                        return Err(std::io::Error::from(std::io::ErrorKind::WouldBlock));
                    }
                    listener.accept().map(|(stream, _)| stream)
                }
            },
            &shutdown,
            &failing,
            |_error| {
                reports.fetch_add(1, Ordering::SeqCst);
            },
            |_duration| {},
            |_stream| Err(std::io::Error::other("brak wątku")),
        );

        assert!(
            failing.load(Ordering::SeqCst),
            "WouldBlock skasował trwałą awarię wątków klientów"
        );
        assert_eq!(reports.load(Ordering::SeqCst), 1, "zgłoszenie raz na serię");
    }

    #[test]
    fn a_spawn_error_of_kind_would_block_counts_as_a_spawn_failure() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port lokalny");
        let addr = listener.local_addr().expect("adres");
        let _clients: Vec<TcpStream> = (0..ACCEPT_ERROR_LIMIT)
            .map(|_| TcpStream::connect(addr).expect("połączenie"))
            .collect();

        let shutdown = Arc::new(AtomicBool::new(false));
        let failing = Arc::new(AtomicBool::new(false));
        let calls = Arc::new(AtomicUsize::new(0));
        let reports = Arc::new(AtomicUsize::new(0));
        let last_call = ACCEPT_ERROR_LIMIT as usize;

        run_accept_loop(
            {
                let calls = Arc::clone(&calls);
                let shutdown = Arc::clone(&shutdown);
                move || {
                    if calls.fetch_add(1, Ordering::SeqCst) == last_call {
                        shutdown.store(true, Ordering::SeqCst);
                        return Err(std::io::Error::from(std::io::ErrorKind::WouldBlock));
                    }
                    listener.accept().map(|(stream, _)| stream)
                }
            },
            &shutdown,
            &failing,
            |_error| {
                reports.fetch_add(1, Ordering::SeqCst);
            },
            |_duration| {},
            // Na Linuksie/macOS nieudany spawn sam ma rodzaj WouldBlock.
            |_stream| Err(std::io::Error::from(std::io::ErrorKind::WouldBlock)),
        );

        assert!(
            failing.load(Ordering::SeqCst),
            "błąd spawnu z rodzajem WouldBlock nie jest zwykłym WouldBlock"
        );
        assert_eq!(reports.load(Ordering::SeqCst), 1, "zgłoszenie raz na serię");
    }

    #[test]
    fn a_successful_spawn_clears_the_spawn_failure_series() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port lokalny");
        let addr = listener.local_addr().expect("adres");
        let _clients: Vec<TcpStream> = (0..=ACCEPT_ERROR_LIMIT)
            .map(|_| TcpStream::connect(addr).expect("połączenie"))
            .collect();

        let shutdown = Arc::new(AtomicBool::new(false));
        let failing = Arc::new(AtomicBool::new(false));
        let calls = Arc::new(AtomicUsize::new(0));
        let reports = Arc::new(AtomicUsize::new(0));
        let spawns = Arc::new(AtomicUsize::new(0));
        let successes = ACCEPT_ERROR_LIMIT as usize;

        run_accept_loop(
            {
                let calls = Arc::clone(&calls);
                let shutdown = Arc::clone(&shutdown);
                move || {
                    if calls.fetch_add(1, Ordering::SeqCst) == successes + 1 {
                        shutdown.store(true, Ordering::SeqCst);
                        return Err(std::io::Error::other("koniec"));
                    }
                    listener.accept().map(|(stream, _)| stream)
                }
            },
            &shutdown,
            &failing,
            |_error| {
                reports.fetch_add(1, Ordering::SeqCst);
            },
            |_duration| {},
            |_stream| {
                if spawns.fetch_add(1, Ordering::SeqCst) >= successes {
                    return Ok(());
                }
                Err(std::io::Error::other("brak wątku"))
            },
        );

        assert!(
            !failing.load(Ordering::SeqCst),
            "udany spawn ma skasować serię"
        );
        assert_eq!(reports.load(Ordering::SeqCst), 1, "zgłoszenie raz na serię");
    }

    #[test]
    fn client_thread_writes_the_stream_itself() {
        use std::io::{BufRead, BufReader};

        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port lokalny");
        let addr = listener.local_addr().expect("adres");
        let mut client = TcpStream::connect(addr).expect("połączenie");
        client
            .set_read_timeout(Some(Duration::from_secs(5)))
            .expect("limit odczytu");
        let (server, _) = listener.accept().expect("przyjęcie");
        client
            .write_all(b"GET /s/t/stream.mp3 HTTP/1.1\r\nHost: test\r\n\r\n")
            .expect("żądanie");

        let clients = Arc::new(Mutex::new(Listeners::default()));
        let finished = Arc::new(AtomicBool::new(false));
        let shutdown = AtomicBool::new(false);
        let worker = {
            let clients = Arc::clone(&clients);
            let finished = Arc::clone(&finished);
            thread::spawn(move || {
                handle_client(server, "/s/t/stream.mp3", &clients, 1, &shutdown);
                finished.store(true, Ordering::SeqCst);
            })
        };

        // Nagłówki 200 i rejestracja słuchacza.
        let mut reader = BufReader::new(client);
        let mut headers = Vec::new();
        loop {
            let mut line = Vec::new();
            reader.read_until(b'\n', &mut line).expect("nagłówki");
            if line.is_empty() || line == b"\r\n" {
                break;
            }
            headers.extend_from_slice(&line);
        }
        assert!(String::from_utf8_lossy(&headers).starts_with("HTTP/1.1 200 OK"));
        while clients.lock().unwrap().clients.is_empty() {
            thread::yield_now();
        }

        // Porcja trafia do gniazda, choć handle_client jeszcze nie wrócił.
        clients.lock().unwrap().clients[0]
            .sender
            .send(b"abc".to_vec())
            .expect("wysyłka");
        let mut chunk = [0u8; 8];
        reader.read_exact(&mut chunk).expect("porcja");
        assert_eq!(&chunk, b"3\r\nabc\r\n");
        assert!(
            !finished.load(Ordering::SeqCst),
            "wątek klienta ma sam pisać strumień, a nie kończyć po rejestracji"
        );

        // Zamknięcie kanału kończy pętlę zapisującą i wysyła porcję kończącą.
        clients.lock().unwrap().clients.clear();
        worker.join().expect("wątek klienta");
        let mut end = [0u8; 5];
        reader.read_exact(&mut end).expect("koniec strumienia");
        assert_eq!(&end, b"0\r\n\r\n");
    }

    #[test]
    fn a_client_accepted_after_shutdown_gets_eof_and_is_not_registered() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port lokalny");
        let addr = listener.local_addr().expect("adres");
        let mut client = TcpStream::connect(addr).expect("połączenie");
        client
            .set_read_timeout(Some(Duration::from_secs(5)))
            .expect("limit odczytu");
        let (server, _) = listener.accept().expect("przyjęcie");
        client
            .write_all(b"GET /s/t/stream.mp3 HTTP/1.1\r\nHost: test\r\n\r\n")
            .expect("żądanie");

        let clients = Arc::new(Mutex::new(Listeners::default()));
        let shutdown = AtomicBool::new(true);
        handle_client(server, "/s/t/stream.mp3", &clients, 1, &shutdown);

        assert!(
            clients.lock().unwrap().clients.is_empty(),
            "klient po stopie nie może się zarejestrować"
        );
        let mut buffer = [0u8; 8];
        assert_eq!(
            client.read(&mut buffer).expect("odczyt"),
            0,
            "klient ma dostać EOF, a nie nagłówki strumienia"
        );
    }

    #[test]
    fn a_client_stopped_mid_request_sees_the_end_of_the_stream() {
        let server = TunnelServer::start("t", 1).expect("serwer");
        let path = server.path().to_string();
        let mut client = TcpStream::connect(server.addr()).expect("połączenie");
        client
            .set_read_timeout(Some(Duration::from_millis(200)))
            .expect("limit odczytu");
        client
            .write_all(format!("GET {path} HTTP/1.1\r\n").as_bytes())
            .expect("początek żądania");
        // Czekanie tylko na przyjęcie połączenia przez pętlę accept (odpytuje co
        // PAUSE_STEP), nie na wynik: to nie jest asercja czasu.
        thread::sleep(Duration::from_millis(200));
        drop(server);
        let _ = client.write_all(b"Host: test\r\n\r\n");

        // Koniec strumienia (EOF albo zerwane połączenie) w bezpiecznym limicie.
        const SAFETY_LIMIT: Duration = Duration::from_secs(10);
        let started = Instant::now();
        let mut buffer = [0u8; 64];
        loop {
            match client.read(&mut buffer) {
                Ok(0) => break,
                Ok(_) => {}
                Err(error)
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    assert!(
                        started.elapsed() < SAFETY_LIMIT,
                        "klient czeka na koniec strumienia bez limitu"
                    );
                }
                Err(_) => break,
            }
        }
    }

    #[test]
    fn slow_request_cannot_extend_the_deadline() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port lokalny");
        let addr = listener.local_addr().expect("adres");
        let mut client = TcpStream::connect(addr).expect("połączenie");
        let (mut server, _) = listener.accept().expect("przyjęcie");

        let deadline = Duration::from_millis(150);
        let reader =
            thread::spawn(move || read_request_line_within(&mut server, Instant::now() + deadline));

        // Bajt co 20 ms i nigdy terminator: czytający może skończyć tylko na terminie.
        // Każdy pojedynczy odczyt mieści się w limicie, całość nie. Bez górnej
        // granicy zegara: obciążona maszyna wydłuża same operacje, a nie termin.
        const SAFETY_LIMIT: Duration = Duration::from_secs(10);
        let started = Instant::now();
        while !reader.is_finished() {
            assert!(
                started.elapsed() < SAFETY_LIMIT,
                "czytający nie skończył w limicie"
            );
            if client
                .write_all(b"G")
                .and_then(|()| client.flush())
                .is_err()
            {
                break;
            }
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(reader.join().expect("wątek czytający"), None);
    }

    /// Źródło w pamięci liczące wywołania `read`.
    struct CountingSource {
        data: Vec<u8>,
        position: usize,
        reads: Arc<AtomicUsize>,
    }

    impl RequestSource for CountingSource {
        fn set_timeout(&mut self, _timeout: Option<Duration>) -> std::io::Result<()> {
            Ok(())
        }

        fn read_bytes(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            self.reads.fetch_add(1, Ordering::SeqCst);
            let left = &self.data[self.position..];
            let count = left.len().min(buf.len());
            buf[..count].copy_from_slice(&left[..count]);
            self.position += count;
            Ok(count)
        }
    }

    #[test]
    fn one_request_write_is_read_in_a_few_syscalls() {
        let reads = Arc::new(AtomicUsize::new(0));
        let request = b"GET /s/t/stream.mp3 HTTP/1.1\r\nHost: test\r\nUser-Agent: x\r\n\r\n";
        let mut source = CountingSource {
            data: request.to_vec(),
            position: 0,
            reads: Arc::clone(&reads),
        };
        let parsed = read_request_line_from(&mut source, Instant::now() + Duration::from_secs(1));
        assert_eq!(parsed.as_deref(), Some("GET /s/t/stream.mp3 HTTP/1.1"));
        assert!(reads.load(Ordering::SeqCst) <= 3, "zbyt wiele odczytów");
    }

    #[test]
    fn two_pipelined_requests_are_both_parsed_without_losing_bytes() {
        let reads = Arc::new(AtomicUsize::new(0));
        let request = b"GET /s/t/live.m3u8 HTTP/1.1\r\nHost: test\r\n\r\n\
                        GET /s/t/1.ts HTTP/1.1\r\nHost: test\r\n\r\n";
        let mut source = CountingSource {
            data: request.to_vec(),
            position: 0,
            reads: Arc::clone(&reads),
        };
        let mut buffer = RequestBuffer::new();
        let deadline = Instant::now() + Duration::from_secs(1);
        assert_eq!(
            read_request_line_buffered(&mut source, &mut buffer, deadline).as_deref(),
            Some("GET /s/t/live.m3u8 HTTP/1.1")
        );
        assert_eq!(
            read_request_line_buffered(&mut source, &mut buffer, deadline).as_deref(),
            Some("GET /s/t/1.ts HTTP/1.1")
        );
        assert_eq!(
            reads.load(Ordering::SeqCst),
            1,
            "drugi wiersz ma być z bufora"
        );
    }

    #[test]
    fn oversized_request_is_rejected_at_the_size_limit() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port lokalny");
        let addr = listener.local_addr().expect("adres");
        let mut client = TcpStream::connect(addr).expect("połączenie");
        let (mut server, _) = listener.accept().expect("przyjęcie");

        // Termin odległy: `None` może dać tylko limit rozmiaru żądania.
        let reader = thread::spawn(move || {
            read_request_line_within(&mut server, Instant::now() + Duration::from_secs(30))
        });
        client
            .write_all(&vec![b'G'; REQUEST_LIMIT])
            .expect("zapis żądania");
        client.flush().expect("koniec zapisu");

        // Bez terminatora: czytający kończy na limicie, nie na zegarze.
        const SAFETY_LIMIT: Duration = Duration::from_secs(10);
        let started = Instant::now();
        while !reader.is_finished() {
            assert!(
                started.elapsed() < SAFETY_LIMIT,
                "czytający nie skończył w limicie"
            );
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(reader.join().expect("wątek czytający"), None);
    }
}
