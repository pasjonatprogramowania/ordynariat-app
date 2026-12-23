//! Strumieniowe rozpoznawanie mowy przez Gemini Live (ADR-0123, #671).
//!
//! Klient działa na własnym wątku roboczym: `push` tylko przekazuje próbki kanałem, a `poll`
//! zbiera gotowe zdarzenia, więc pipeline nigdy nie czeka na sieć. Połączenie jest synchroniczne
//! (`tungstenite` z `native-tls`), bez runtime async. Klucz API idzie wyłącznie w nagłówku
//! `x-goog-api-key`: nie trafia do adresu, zdarzeń, błędów ani do `Debug`. Filtr transkryptów
//! (`transcript_filter`) stosuje pipeline w kolejnym etapie.

use std::collections::VecDeque;
use std::io::{self, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use native_tls::HandshakeError as TlsHandshakeError;
use serde_json::{Value, json};
use tungstenite::client::{IntoClientRequest, client_with_config};
use tungstenite::handshake::client::Request;
use tungstenite::http::{HeaderValue, Uri};
use tungstenite::protocol::{CloseFrame, Message, WebSocketConfig};
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Error as WsError, HandshakeError, WebSocket};

use crate::chunking::SAMPLE_RATE;
use crate::google_adapters::{base64_encode, linear16_le, map_bcp47};
use crate::http_retry::backoff_delay;
use crate::online_adapters::ApiKey;
use crate::pipeline::EngineError;

/// Adres produkcyjny WebSocket Gemini Live (ADR-0123).
const PRODUCTION_ENDPOINT: &str = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const MODEL: &str = "models/gemini-transcribe-live-1";
const KEY_HEADER: &str = "x-goog-api-key";
const AUDIO_MIME: &str = "audio/pcm;rate=16000";
const PORTION: usize = SAMPLE_RATE as usize / 10;
const TICK: Duration = Duration::from_millis(5);
const STEP: Duration = Duration::from_millis(2);
const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_MESSAGE_BYTES: usize = 1 << 20;
const STOP_WAIT: Duration = Duration::from_secs(1);
const PING_EVERY: Duration = Duration::from_secs(2);
const PONG_TIMEOUT: Duration = Duration::from_secs(5);
const PROVEN_AFTER: Duration = Duration::from_secs(10);
const DRAIN_QUIET: Duration = Duration::from_millis(500);
const MAX_DRAINING: usize = 2;
const MAX_SENDS_PER_PASS: usize = 10;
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
const KEY_REJECTED: &str = "Gemini odrzuciło klucz API. Sprawdź klucz w ustawieniach nadawcy.";
const KEY_MISSING: &str = "Brak klucza API Gemini. Wpisz klucz w ustawieniach nadawcy.";
const KEY_INVALID: &str =
    "Klucz API zawiera niedozwolone znaki. Sprawdź klucz w ustawieniach nadawcy.";
const REQUEST_REJECTED: &str = "Gemini odrzuciło żądanie połączenia.";
const ADDRESS_INVALID: &str = "Nieprawidłowy adres usługi Gemini.";
const ADDRESS_NOT_SECURE: &str = "Adres usługi Gemini musi używać wss://.";
const UNREACHABLE: &str = "Nie udało się połączyć z usługą Gemini.";
const TLS_FAILED: &str = "Nie udało się nawiązać bezpiecznego połączenia z usługą Gemini.";
const CONNECTION_LOST: &str = "Połączenie z usługą Gemini zostało przerwane.";
const SERVICE_CLOSED: &str = "Usługa Gemini zakończyła połączenie.";

/// Zdarzenie klienta rozpoznawania strumieniowego.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TranscriptEvent {
    /// Tekst cząstkowy bieżącej wypowiedzi.
    Interim(String),
    /// Tekst końcowy wypowiedzi.
    Final(String),
    /// Usługa znowu odpowiada po wcześniejszym `Unavailable`.
    Connected,
    /// Usługa niedostępna; po tym zdarzeniu nadawca może przejść na inny silnik.
    Unavailable(EngineError),
}

/// Kontrakt strumieniowego rozpoznawania: nic tu nie blokuje.
pub trait StreamingStt: Send {
    /// Przyjmuje kolejną porcję dźwięku 16 kHz mono (dowolna długość).
    fn push(&mut self, pcm: &[f32]);
    /// Zwraca zdarzenia, które zdążyły nadejść.
    fn poll(&mut self) -> Vec<TranscriptEvent>;
    /// Kończy klienta.
    fn stop(&mut self);
}

/// Ustawienia klienta.
#[derive(Debug)]
pub struct GeminiLiveConfig {
    api_key: ApiKey,
    language: String,
    /// Pokrętła testowe; w produkcji zostają domyślne.
    #[doc(hidden)]
    pub knobs: TestKnobs,
}

/// Pokrętła tylko dla testów: adres, limity czasu i rozmiary buforów.
#[doc(hidden)]
#[derive(Debug)]
pub struct TestKnobs {
    pub endpoint: String,
    pub session_limit: Duration,
    pub connect_timeout: Duration,
    pub retry_after: Duration,
    pub buffer_limit: Duration,
    pub keep_alive_after: Duration,
    pub drain_limit: Duration,
    pub ping_every: Duration,
    pub pong_timeout: Duration,
    pub proven_after: Duration,
}

impl Default for TestKnobs {
    fn default() -> Self {
        Self {
            endpoint: PRODUCTION_ENDPOINT.to_owned(),
            session_limit: Duration::from_secs(9 * 60),
            connect_timeout: Duration::from_secs(5),
            retry_after: Duration::from_secs(30),
            buffer_limit: Duration::from_secs(30),
            keep_alive_after: Duration::from_secs(5),
            drain_limit: Duration::from_secs(5),
            ping_every: PING_EVERY,
            pong_timeout: PONG_TIMEOUT,
            proven_after: PROVEN_AFTER,
        }
    }
}

impl GeminiLiveConfig {
    /// Konfiguracja produkcyjna dla języka `lang` (np. `pl` → `pl-PL`).
    pub fn new(api_key: String, lang: &str) -> Self {
        Self {
            api_key: ApiKey::new(api_key),
            language: map_bcp47(lang),
            knobs: TestKnobs::default(),
        }
    }
}

/// Klient Gemini Live: wątek roboczy prowadzi sesje, a `push`/`poll` nie blokują.
#[derive(Debug)]
pub struct GeminiLiveStt {
    audio: Option<Sender<Vec<f32>>>,
    events: Receiver<TranscriptEvent>,
    dropped: Arc<AtomicU64>,
    shared: Arc<Shared>,
    worker: Option<(JoinHandle<()>, Receiver<()>)>,
}

impl GeminiLiveStt {
    /// Klient produkcyjny z kluczem API i językiem (np. `pl`).
    pub fn new(api_key: String, lang: &str) -> Self {
        Self::with_config(GeminiLiveConfig::new(api_key, lang))
    }

    /// Klient z jawną konfiguracją.
    pub fn with_config(config: GeminiLiveConfig) -> Self {
        let (audio_tx, audio_rx) = mpsc::channel();
        let (events_tx, events_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let dropped = Arc::new(AtomicU64::new(0));
        let shared = Arc::new(Shared::default());
        let worker = Worker::new(
            Arc::new(config),
            Arc::clone(&shared),
            events_tx,
            Arc::clone(&dropped),
        );
        let handle = thread::spawn(move || {
            worker.run(audio_rx);
            let _ = done_tx.send(());
        });
        Self {
            audio: Some(audio_tx),
            events: events_rx,
            dropped,
            shared,
            worker: Some((handle, done_rx)),
        }
    }

    /// Ile audio (w ms) odrzucono: najstarsze próbki ponad bufor oraz dźwięk z przerwy po powiadomieniu.
    pub fn dropped_ms(&self) -> u64 {
        self.dropped.load(Ordering::Relaxed) * 1000 / u64::from(SAMPLE_RATE)
    }
}

impl StreamingStt for GeminiLiveStt {
    fn push(&mut self, pcm: &[f32]) {
        if pcm.is_empty() {
            return;
        }
        if let Some(audio) = &self.audio {
            let _ = audio.send(pcm.to_vec());
        }
    }

    fn poll(&mut self) -> Vec<TranscriptEvent> {
        self.events.try_iter().collect()
    }

    fn stop(&mut self) {
        self.shared.stop();
        self.audio = None;
        if let Some((worker, done)) = self.worker.take() {
            match done.recv_timeout(STOP_WAIT) {
                Ok(()) | Err(RecvTimeoutError::Disconnected) => {
                    let _ = worker.join();
                }
                // Wątek zostanie odłączony; kończy się sam, bo co krok widzi flagę zatrzymania.
                Err(RecvTimeoutError::Timeout) => {}
            }
        }
    }
}

impl Drop for GeminiLiveStt {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Flaga zatrzymania współdzielona ze wszystkimi strumieniami klienta.
#[derive(Default, Debug)]
struct Shared {
    stopping: AtomicBool,
}

impl Shared {
    fn is_stopping(&self) -> bool {
        self.stopping.load(Ordering::SeqCst)
    }

    fn stop(&self) {
        self.stopping.store(true, Ordering::SeqCst);
    }
}

/// Gniazdo TCP w trybie nieblokującym: czekanie sprawdza flagę zatrzymania i termin.
struct Stream {
    tcp: TcpStream,
    shared: Arc<Shared>,
    /// Termin fazy łączenia; `None` po `setupComplete` (wtedy obowiązują `TICK`/`WRITE_TIMEOUT`).
    deadline: Option<Instant>,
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
        self.io(WRITE_TIMEOUT, |tcp| tcp.write(buf))
    }

    fn flush(&mut self) -> io::Result<()> {
        self.tcp.flush()
    }
}

/// Strumień sesji: zwykły albo TLS; `tungstenite` i handshake TLS widzą tylko `Read`/`Write`.
type Socket = MaybeTlsStream<Stream>;

type Ws = WebSocket<Socket>;

/// Wysłana porcja audio czekająca na potwierdzenie Pongiem: numer wymaganego Pinga i próbki.
type InFlight = (u64, Vec<f32>);

/// Otwarta sesja: socket, czas startu, numer w kolejności sesji i porcje bez Ponga.
struct Session {
    ws: Ws,
    started: Instant,
    seq: u64,
    in_flight: VecDeque<InFlight>,
}

/// Sesja po przełączeniu: dokańcza transkrypcję do `deadline` albo `DRAIN_QUIET` po finale.
struct Drain {
    session: Session,
    deadline: Instant,
    quiet: Instant,
}

fn confirm(in_flight: &mut VecDeque<InFlight>, id: Option<u64>, pings_sent: u64) {
    let id = id.unwrap_or(pings_sent);
    while in_flight.front().is_some_and(|entry| entry.0 <= id) {
        in_flight.pop_front();
    }
}

impl Session {
    fn send_audio(&mut self, samples: &[f32]) -> Result<(), WsError> {
        let data = base64_encode(&linear16_le(samples));
        let message = json!({"realtimeInput": {"audio": {"data": data, "mimeType": AUDIO_MIME}}});
        self.ws.send(Message::text(message.to_string()))
    }

    fn ping(&mut self, id: u64) -> Result<(), WsError> {
        self.ws
            .send(Message::Ping(id.to_be_bytes().to_vec().into()))
    }
}

/// Porażka próby połączenia albo sesji.
enum Failure {
    /// Nie ma sensu ponawiać (zły klucz, zły adres).
    Permanent(EngineError),
    /// Przejściowa (sieć, 5xx, limit czasu); ponawiamy.
    Temporary(EngineError),
    /// Klient się zatrzymuje; nic nie raportujemy.
    Stopped,
}

/// Stan przerwy w połączeniu; `since` trwa, dopóki sesja nie udowodni, że działa.
struct Outage {
    since: Instant,
    notified: bool,
    last_error: EngineError,
}

/// Co wyciągnięto z jednej wiadomości serwera.
enum Incoming {
    Interim(String),
    Final(String),
    GoAway,
    Pong(Option<u64>),
    GenerationComplete,
    SetupComplete,
}

/// Pętla robocza: jedyny właściciel sesji, kolejki audio i stanu połączenia.
struct Worker {
    config: Arc<GeminiLiveConfig>,
    shared: Arc<Shared>,
    events: Sender<TranscriptEvent>,
    dropped: Arc<AtomicU64>,
    buffer_samples: usize,
    queue: VecDeque<f32>,
    pings_sent: u64,
    last_ping: Instant,
    last_pong: Instant,
    live: Option<Session>,
    /// Sesje po przełączeniu: dokańczają transkrypcję i wysyłają już tylko finały.
    draining: Vec<Drain>,
    /// Zdarzenia nowej sesji czekające na finały starszych, z numerem swojej sesji.
    held: VecDeque<(u64, TranscriptEvent)>,
    /// Numer następnej sesji; rośnie z każdym połączeniem.
    next_seq: u64,
    /// Czy bieżąca sesja dowiodła już, że działa (transkrypt albo `proven_after`).
    proven: bool,
    /// Czy klucz API został już przyjęty (którąkolwiek sesję udowodniono); trwa do końca pracy.
    key_ok: bool,
    /// Trwały błąd połączenia zastępczego, zgłaszany po zakończeniu żywej sesji.
    pending: Option<EngineError>,
    connector: Option<Receiver<Result<Session, Failure>>>,
    switching: bool,
    switch_requested: bool,
    next_attempt: Option<Instant>,
    attempts: u32,
    outage: Option<Outage>,
    last_audio: Instant,
    terminal: bool,
}

impl Worker {
    fn new(
        config: Arc<GeminiLiveConfig>,
        shared: Arc<Shared>,
        events: Sender<TranscriptEvent>,
        dropped: Arc<AtomicU64>,
    ) -> Self {
        let now = Instant::now();
        let buffer = config.knobs.buffer_limit.as_micros() * u128::from(SAMPLE_RATE) / 1_000_000;
        Self {
            buffer_samples: buffer as usize,
            config,
            shared,
            events,
            dropped,
            queue: VecDeque::new(),
            pings_sent: 0,
            last_ping: now,
            last_pong: now,
            live: None,
            draining: Vec::new(),
            held: VecDeque::new(),
            next_seq: 0,
            proven: false,
            key_ok: false,
            pending: None,
            connector: None,
            switching: false,
            switch_requested: false,
            next_attempt: Some(now),
            attempts: 0,
            // Zegar przerwy biegnie od startu: sesja musi udowodnić, że działa, żeby go wyzerować.
            outage: Some(Outage {
                since: now,
                notified: false,
                last_error: EngineError::Timeout,
            }),
            last_audio: now,
            terminal: false,
        }
    }

    fn run(mut self, audio: Receiver<Vec<f32>>) {
        while !self.terminal && !self.shared.is_stopping() {
            match audio.recv_timeout(TICK) {
                Ok(pcm) => {
                    self.accept_audio(pcm);
                    while let Ok(more) = audio.try_recv() {
                        self.accept_audio(more);
                    }
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break,
            }
            self.read_live();
            self.read_draining();
            self.poll_connector();
            self.run_timers();
            self.send_ready(Instant::now());
        }
    }

    fn accept_audio(&mut self, pcm: Vec<f32>) {
        self.last_audio = Instant::now();
        if self.outage.as_ref().is_some_and(|outage| outage.notified) {
            self.count_dropped(pcm.len());
            return;
        }
        self.queue.extend(pcm);
        self.trim_queue();
    }

    fn trim_queue(&mut self) {
        if self.queue.len() > self.buffer_samples {
            let excess = self.queue.len() - self.buffer_samples;
            self.queue.drain(..excess);
            self.count_dropped(excess);
        }
    }

    fn count_dropped(&self, samples: usize) {
        self.dropped.fetch_add(samples as u64, Ordering::Relaxed);
    }

    fn emit(&self, event: TranscriptEvent) {
        let _ = self.events.send(event);
    }

    fn read_live(&mut self) {
        let Some(mut session) = self.live.take() else {
            return;
        };
        let mut incoming = Vec::new();
        let end = read_frames(&mut session.ws, &mut incoming, self.key_ok);
        for message in incoming {
            match message {
                Incoming::Interim(text) => {
                    self.mark_proven();
                    self.push_transcript(session.seq, TranscriptEvent::Interim(text));
                }
                Incoming::Final(text) => {
                    self.mark_proven();
                    self.push_transcript(session.seq, TranscriptEvent::Final(text));
                }
                Incoming::GoAway => self.request_switch(),
                Incoming::Pong(id) => {
                    confirm(&mut session.in_flight, id, self.pings_sent);
                    self.last_pong = Instant::now();
                }
                Incoming::GenerationComplete | Incoming::SetupComplete => {}
            }
        }
        match end {
            Some(failure) => {
                let unconfirmed = std::mem::take(&mut session.in_flight);
                let lived = session.started.elapsed();
                drop(session);
                self.drop_live(failure, unconfirmed, lived);
            }
            None => self.live = Some(session),
        }
    }

    fn request_switch(&mut self) {
        self.switch_requested = true;
        self.next_attempt = None;
        if !self.proven {
            self.attempts = self.attempts.saturating_add(1);
            self.next_attempt = Some(Instant::now() + backoff(self.attempts));
        }
    }

    /// Czyta sesje po przełączeniu: finały czekają na starsze sesje, Pong potwierdza porcje.
    fn read_draining(&mut self) {
        let now = Instant::now();
        let (mut finished, mut rest) = (Vec::new(), Vec::new());
        for mut drain in std::mem::take(&mut self.draining) {
            let mut incoming = Vec::new();
            let mut done = read_frames(&mut drain.session.ws, &mut incoming, true).is_some();
            for message in incoming {
                match message {
                    Incoming::Final(text) => {
                        drain.quiet = (now + DRAIN_QUIET).min(drain.deadline);
                        self.hold(drain.session.seq, TranscriptEvent::Final(text));
                    }
                    Incoming::GenerationComplete => done = true,
                    Incoming::Pong(id) => {
                        confirm(&mut drain.session.in_flight, id, self.pings_sent)
                    }
                    _ => {}
                }
            }
            done = done || now >= drain.deadline || now >= drain.quiet;
            if done {
                finished.push(drain);
            } else {
                rest.push(drain);
            }
        }
        self.draining = rest;
        for drain in finished {
            self.finish_drain(drain);
        }
        self.release_held();
    }

    /// Kończy drenaż: niepotwierdzone porcje liczy jako odrzucone (serwer mógł je przetworzyć).
    fn finish_drain(&mut self, drain: Drain) {
        self.count_in_flight(drain.session.in_flight);
    }

    fn push_transcript(&mut self, seq: u64, event: TranscriptEvent) {
        if self.draining.is_empty() && self.held.is_empty() {
            self.emit(event);
        } else {
            self.hold(seq, event);
            self.release_held();
        }
    }

    fn hold(&mut self, seq: u64, event: TranscriptEvent) {
        let at = self
            .held
            .iter()
            .position(|(held, _)| *held > seq)
            .unwrap_or(self.held.len());
        self.held.insert(at, (seq, event));
    }

    /// Wypuszcza zdarzenia, których wszystkie starsze sesje już się skończyły.
    fn release_held(&mut self) {
        while let Some((seq, _)) = self.held.front() {
            if self.draining.iter().any(|drain| drain.session.seq < *seq) {
                return;
            }
            if let Some((_, event)) = self.held.pop_front() {
                self.emit(event);
            }
        }
    }

    /// Sesja udowodniła, że działa (transkrypt albo `proven_after`): zeruje backoff i przerwę.
    fn mark_proven(&mut self) {
        if !self.switch_requested {
            self.attempts = 0;
        }
        self.proven = true;
        self.key_ok = true;
        if self.outage.take().is_some_and(|outage| outage.notified) {
            self.emit(TranscriptEvent::Connected);
        }
    }

    fn drop_live(&mut self, failure: Failure, unconfirmed: VecDeque<InFlight>, lived: Duration) {
        if let Some(error) = self.pending.take() {
            // Żywa sesja właśnie się skończyła: zgłaszamy odrzucone połączenie zastępcze.
            self.count_in_flight(unconfirmed);
            self.finish(error);
            return;
        }
        match failure {
            Failure::Permanent(error) => {
                self.count_in_flight(unconfirmed);
                self.finish(error);
            }
            Failure::Temporary(error) => {
                self.switching = false;
                self.switch_requested = false;
                self.proven = false;
                self.requeue_unconfirmed(unconfirmed);
                self.attempts = self.attempts.saturating_add(1);
                // Krótkie zerwanie nie przesuwa zegara przerwy: seria szybkich zerwań to jedna przerwa.
                self.schedule(error, lived >= self.config.knobs.connect_timeout);
            }
            Failure::Stopped => {}
        }
    }

    fn count_in_flight(&mut self, in_flight: VecDeque<InFlight>) {
        for (_, samples) in in_flight {
            self.count_dropped(samples.len());
        }
    }

    fn requeue_unconfirmed(&mut self, unconfirmed: VecDeque<InFlight>) {
        let mut replay: Vec<f32> = unconfirmed
            .into_iter()
            .flat_map(|(_, samples)| samples)
            .collect();
        replay.extend(self.queue.drain(..));
        self.queue = replay.into();
        self.trim_queue();
    }

    /// Termin ponowienia: `restart` zeruje zegar przerwy, bo utrata liczy czas od nowa (ADR-0123).
    fn schedule(&mut self, error: EngineError, restart: bool) {
        let now = Instant::now();
        let outage = self.outage.get_or_insert(Outage {
            since: now,
            notified: false,
            last_error: error.clone(),
        });
        if restart {
            outage.since = now;
        }
        outage.last_error = error;
        let delay = if self.outage.as_ref().is_some_and(|outage| outage.notified) {
            self.config.knobs.retry_after
        } else {
            backoff(self.attempts)
        };
        self.next_attempt = Some(now + delay);
    }

    fn terminate(&mut self, error: EngineError) {
        if self.live.is_some() {
            // Żywa sesja dokończy transkrypcję; błąd zgłosimy, gdy się skończy.
            self.pending = Some(error);
            return;
        }
        self.finish(error);
    }

    fn finish(&mut self, error: EngineError) {
        for (_, event) in std::mem::take(&mut self.held) {
            self.emit(event);
        }
        let queued = std::mem::take(&mut self.queue);
        self.count_dropped(queued.len());
        for drain in std::mem::take(&mut self.draining) {
            self.count_in_flight(drain.session.in_flight);
        }
        self.emit(TranscriptEvent::Unavailable(error));
        self.terminal = true;
        self.shared.stop();
    }

    fn poll_connector(&mut self) {
        let Some(receiver) = self.connector.as_ref() else {
            return;
        };
        let outcome = match receiver.try_recv() {
            Ok(outcome) => outcome,
            Err(TryRecvError::Empty) => return,
            Err(TryRecvError::Disconnected) => Err(temporary(CONNECTION_LOST)),
        };
        self.connector = None;
        match outcome {
            Ok(session) => self.session_ready(session),
            Err(Failure::Permanent(error)) => self.terminate(error),
            Err(Failure::Temporary(error)) => self.attempt_failed(error),
            Err(Failure::Stopped) => {}
        }
    }

    /// Nowa sesja gotowa: przy przełączeniu stara dostaje `audioStreamEnd` i Ping, kończy finały.
    fn session_ready(&mut self, mut session: Session) {
        self.next_attempt = None;
        session.seq = self.next_seq;
        self.next_seq += 1;
        let previous = self.live.replace(session);
        self.proven = false;
        if self.switching {
            if let Some(mut old) = previous {
                let _ = old.ws.send(stream_end_message());
                self.pings_sent += 1;
                let _ = old.ping(self.pings_sent);
                let now = Instant::now();
                let deadline = now + self.config.knobs.drain_limit;
                self.draining.push(Drain {
                    session: old,
                    deadline,
                    quiet: deadline,
                });
                while self.draining.len() > MAX_DRAINING {
                    let oldest = self.draining.remove(0);
                    self.finish_drain(oldest);
                }
            }
        } else {
            drop(previous);
        }
        self.switching = false;
        self.switch_requested = false;
        self.last_ping = Instant::now();
        self.last_pong = self.last_ping;
    }

    fn attempt_failed(&mut self, error: EngineError) {
        self.attempts = self.attempts.saturating_add(1);
        if self.switching {
            self.switching = false;
            self.next_attempt = Some(Instant::now() + backoff(self.attempts));
            return;
        }
        self.schedule(error, false);
    }

    fn run_timers(&mut self) {
        let now = Instant::now();
        self.notify_outage_if_due(now);
        if !self.proven
            && self.live.as_ref().is_some_and(|live| {
                now.duration_since(live.started) >= self.config.knobs.proven_after
            })
        {
            self.mark_proven();
        }
        if self.terminal || self.pending.is_some() || self.connector.is_some() || !self.is_due(now)
        {
            return;
        }
        if self.live.is_none() {
            self.start_connector(false);
            return;
        }
        let limit_reached = self.live.as_ref().is_some_and(|live| {
            now.duration_since(live.started) >= self.config.knobs.session_limit
        });
        if self.switch_requested || limit_reached {
            self.start_connector(true);
        }
    }

    fn is_due(&self, now: Instant) -> bool {
        self.next_attempt.is_none_or(|at| now >= at)
    }

    /// Po `connect_timeout` bez dowodu życia zgłasza `Unavailable` raz i czyści kolejkę.
    fn notify_outage_if_due(&mut self, now: Instant) {
        if self.live.is_some() {
            return;
        }
        let Some(outage) = self.outage.as_mut() else {
            return;
        };
        if outage.notified || now.duration_since(outage.since) < self.config.knobs.connect_timeout {
            return;
        }
        outage.notified = true;
        let error = outage.last_error.clone();
        let discarded = self.queue.len();
        self.queue.clear();
        self.count_dropped(discarded);
        self.emit(TranscriptEvent::Unavailable(error));
    }

    fn start_connector(&mut self, switching: bool) {
        let (outcome_tx, outcome_rx) = mpsc::channel();
        let config = Arc::clone(&self.config);
        let shared = Arc::clone(&self.shared);
        thread::spawn(move || {
            let outcome = connect_session(&config, &shared);
            let _ = outcome_tx.send(outcome);
        });
        self.connector = Some(outcome_rx);
        self.switching = switching;
    }

    fn send_ready(&mut self, now: Instant) {
        let Some(mut session) = self.live.take() else {
            return;
        };
        let mut failure = None;
        let mut sent = 0;
        while failure.is_none() && sent < MAX_SENDS_PER_PASS {
            let Some(portion) = self.next_portion(now) else {
                break;
            };
            match session.send_audio(&portion) {
                Ok(()) => {
                    session.in_flight.push_back((self.pings_sent + 1, portion));
                    sent += 1;
                }
                Err(err) => {
                    for sample in portion.into_iter().rev() {
                        self.queue.push_front(sample);
                    }
                    failure = Some(io_failure(&err));
                }
            }
        }
        if failure.is_none() {
            failure = self.connection_health(now, &mut session);
        }
        match failure {
            None => self.live = Some(session),
            Some(failure) => {
                let unconfirmed = std::mem::take(&mut session.in_flight);
                let lived = session.started.elapsed();
                drop(session);
                self.drop_live(failure, unconfirmed, lived);
            }
        }
    }

    fn next_portion(&mut self, now: Instant) -> Option<Vec<f32>> {
        if self.queue.len() >= PORTION {
            return Some(self.queue.drain(..PORTION).collect());
        }
        if !self.keep_alive_due(now) {
            return None;
        }
        let mut portion: Vec<f32> = self.queue.drain(..).collect();
        portion.resize(PORTION, 0.0);
        // Cisza liczy się jak wysłany dźwięk: następna dopiero po `keep_alive_after`.
        self.last_audio = now;
        Some(portion)
    }

    fn connection_health(&mut self, now: Instant, session: &mut Session) -> Option<Failure> {
        if now.duration_since(self.last_pong) >= self.config.knobs.pong_timeout {
            return Some(Failure::Temporary(EngineError::Timeout));
        }
        if now.duration_since(self.last_ping) < self.config.knobs.ping_every {
            return None;
        }
        self.pings_sent += 1;
        self.last_ping = now;
        session
            .ping(self.pings_sent)
            .err()
            .map(|err| io_failure(&err))
    }

    fn keep_alive_due(&self, now: Instant) -> bool {
        now.duration_since(self.last_audio) >= self.config.knobs.keep_alive_after
    }
}

fn read_frames(ws: &mut Ws, out: &mut Vec<Incoming>, proven: bool) -> Option<Failure> {
    match ws.read() {
        Ok(Message::Text(text)) => parse_server_message(text.as_str().as_bytes(), out),
        Ok(Message::Binary(bytes)) => parse_server_message(&bytes, out),
        Ok(Message::Pong(payload)) => out.push(Incoming::Pong(
            payload.as_ref().try_into().ok().map(u64::from_be_bytes),
        )),
        Ok(Message::Close(frame)) => return Some(close_failure(frame, proven)),
        Ok(_) => {}
        Err(WsError::Io(err)) if is_timeout(&err) => {}
        Err(err) => return Some(io_failure(&err)),
    }
    None
}

fn parse_server_message(bytes: &[u8], out: &mut Vec<Incoming>) {
    let Ok(value) = serde_json::from_slice::<Value>(bytes) else {
        return;
    };
    if value.get("goAway").is_some() {
        out.push(Incoming::GoAway);
    }
    if let Some(text) = transcript(&value, "/serverContent/interimInputTranscription/text") {
        out.push(Incoming::Interim(text));
    }
    if let Some(text) = transcript(&value, "/serverContent/inputTranscription/text") {
        out.push(Incoming::Final(text));
    }
    // Na końcu: finał z tej samej wiadomości ma trafić przed zamknięciem drenażu.
    if value
        .pointer("/serverContent/generationComplete")
        .and_then(Value::as_bool)
        == Some(true)
    {
        out.push(Incoming::GenerationComplete);
    }
    if value.get("setupComplete").is_some() {
        out.push(Incoming::SetupComplete);
    }
}

fn transcript(value: &Value, pointer: &str) -> Option<String> {
    value
        .pointer(pointer)
        .and_then(Value::as_str)
        .filter(|text| !text.trim().is_empty())
        .map(str::to_owned)
}

fn setup_message(language: &str) -> Value {
    json!({"setup": {
        "model": MODEL,
        "generationConfig": {"responseModalities": ["TEXT"]},
        "inputAudioTranscription": {"languageCodes": [language]}
    }})
}

fn stream_end_message() -> Message {
    Message::text(json!({"realtimeInput": {"audioStreamEnd": true}}).to_string())
}

fn backoff(attempts: u32) -> Duration {
    backoff_delay(attempts as usize, None)
}

fn speaks_about_quota(text: &str) -> bool {
    QUOTA_HINTS.iter().any(|hint| text.contains(hint))
}

/// 1008 (i 1007 z powodem o kluczu) to trwały błąd klucza tylko, gdy sesja nie dowiodła życia.
fn close_failure(frame: Option<CloseFrame>, proven: bool) -> Failure {
    let Some(frame) = frame else {
        return temporary(SERVICE_CLOSED);
    };
    let code = u16::from(frame.code);
    let reason = frame.reason.as_str().to_lowercase();
    let key_problem = code == 1008 || AUTH_HINTS.iter().any(|hint| reason.contains(*hint));
    if matches!(code, 1007 | 1008) && !speaks_about_quota(&reason) && !proven && key_problem {
        return permanent(KEY_REJECTED);
    }
    temporary(SERVICE_CLOSED)
}

fn io_failure(err: &WsError) -> Failure {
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

fn time_left(deadline: Instant) -> Result<Duration, Failure> {
    deadline
        .checked_duration_since(Instant::now())
        .filter(|left| !left.is_zero())
        .ok_or(Failure::Temporary(EngineError::Timeout))
}

fn permanent(message: &str) -> Failure {
    Failure::Permanent(EngineError::Unavailable(message.to_owned()))
}

fn temporary(message: &str) -> Failure {
    Failure::Temporary(EngineError::Unavailable(message.to_owned()))
}

fn open_tcp(
    host: &str,
    port: u16,
    deadline: Instant,
    shared: &Shared,
) -> Result<TcpStream, Failure> {
    let addresses = (host, port)
        .to_socket_addrs()
        .map_err(|_| temporary(UNREACHABLE))?;
    let mut last = None;
    for address in addresses {
        if shared.is_stopping() {
            return Err(Failure::Stopped);
        }
        match TcpStream::connect_timeout(&address, time_left(deadline)?) {
            Ok(stream) => return Ok(stream),
            Err(err) => last = Some(err),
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

fn send_setup_and_wait(
    ws: &mut Ws,
    setup: &Value,
    deadline: Instant,
    shared: &Shared,
) -> Result<(), Failure> {
    ws.send(Message::text(setup.to_string()))
        .map_err(|err| io_failure(&err))?;
    loop {
        if shared.is_stopping() {
            return Err(Failure::Stopped);
        }
        time_left(deadline)?;
        let mut incoming = Vec::new();
        if let Some(failure) = read_frames(ws, &mut incoming, false) {
            return Err(failure);
        }
        if incoming
            .iter()
            .any(|message| matches!(message, Incoming::SetupComplete))
        {
            return Ok(());
        }
    }
}

/// Pełne nawiązanie sesji w terminie `connect_timeout`: adres, TCP, TLS, handshake, `setup`.
fn connect_session(config: &GeminiLiveConfig, shared: &Arc<Shared>) -> Result<Session, Failure> {
    let invalid = || Failure::Permanent(EngineError::Failed(ADDRESS_INVALID.to_owned()));
    let deadline = Instant::now() + config.knobs.connect_timeout;
    let uri = config
        .knobs
        .endpoint
        .parse::<Uri>()
        .map_err(|_| invalid())?;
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
    if config.api_key.is_empty() {
        return Err(permanent(KEY_MISSING));
    }
    let port = uri.port_u16().unwrap_or(if tls { 443 } else { 80 });
    let mut request = uri.into_client_request().map_err(|_| invalid())?;
    let value =
        HeaderValue::from_str(config.api_key.expose()).map_err(|_| permanent(KEY_INVALID))?;
    request.headers_mut().insert(KEY_HEADER, value);
    let tcp = open_tcp(&host, port, deadline, shared)?;
    tcp.set_nodelay(true)
        .and_then(|()| tcp.set_nonblocking(true))
        .map_err(|_| temporary(UNREACHABLE))?;
    let stream = Stream {
        tcp,
        shared: Arc::clone(shared),
        deadline: Some(deadline),
    };
    let mut ws = connect_ws(&host, tls, request, stream, deadline, shared)?;
    send_setup_and_wait(&mut ws, &setup_message(&config.language), deadline, shared)?;
    // Po `setupComplete` sesja ma krótkie odczyty i limit zapisu zamiast terminu łączenia.
    match ws.get_mut() {
        MaybeTlsStream::Plain(stream) => stream.deadline = None,
        MaybeTlsStream::NativeTls(tls) => tls.get_mut().deadline = None,
        _ => {}
    }
    Ok(Session {
        ws,
        started: Instant::now(),
        seq: 0,
        in_flight: VecDeque::new(),
    })
}
