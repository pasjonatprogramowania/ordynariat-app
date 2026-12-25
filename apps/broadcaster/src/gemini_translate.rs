//! Tłumaczenie mowa na mowę przez Gemini Live Translate (ADR-0124, #672).
//!
//! Klient prowadzi sesje WebSocket na własnym wątku: `push` tylko przekazuje próbki
//! kanałem, a `poll` zbiera gotowe zdarzenia, więc pipeline nigdy nie czeka na sieć.
//! Wejście to PCM16 16 kHz w porcjach 100 ms (cisza też), wyjście to PCM 24 kHz.
//! Sesja jest odnawiana po 9 minutach albo po `goAway`: nowa łączy się pierwsza,
//! stara dostaje `audioStreamEnd`, a jej pozostałe audio wychodzi przed audio nowej
//! (drenaż trwa najwyżej 5 s). Klucz API idzie wyłącznie w nagłówku `x-goog-api-key`.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tungstenite::Error as WsError;
use tungstenite::Message;

use crate::chunking::SAMPLE_RATE;
use crate::gemini_socket::{
    self, Auth, CloseRule, Failure, Frame, Input, Shared, TICK, WRITE_TIMEOUT, Ws, backoff,
    clear_deadline, connect, io_failure, ping_message, read_frame, stream_end_message,
};
use crate::google_adapters::{base64_decode, base64_encode, linear16_le};
use crate::online_adapters::ApiKey;
use crate::pipeline::EngineError;

const MODEL: &str = "models/gemini-4-live-translate";
const INPUT_MIME: &str = "audio/pcm;rate=16000";
/// Częstotliwość dźwięku z [`TranslateEvent::Audio`].
pub const OUTPUT_RATE: u32 = 24_000;
/// Porcja wejścia: 100 ms przy 16 kHz.
const PORTION: usize = SAMPLE_RATE as usize / 10;
const STOP_WAIT: Duration = Duration::from_secs(1);
const PROVEN_AFTER: Duration = Duration::from_secs(10);
/// Ping i Pong jak w `gemini_live` (ADR-0123): ten sam rytm i ten sam limit.
const PING_EVERY: Duration = Duration::from_secs(2);
const PONG_TIMEOUT: Duration = Duration::from_secs(5);
/// Cisza po końcu tury starej sesji (i po każdym jej audio), zanim drenaż się kończy.
const DRAIN_QUIET: Duration = Duration::from_millis(500);
/// Po powrocie usługi wysyłamy najwyżej tyle najnowszego audio; reszta wypada i jest liczona.
const REPLAY_LIMIT: Duration = Duration::from_secs(3);
const BASE_RETRY: Duration = Duration::from_secs(1);
const MAX_RETRY: Duration = Duration::from_secs(30);
/// Ile sesji może dokończyć drenaż naraz.
const MAX_DRAINING: usize = 1;
const MAX_SENDS_PER_PASS: usize = 10;

const VOICE_MISSING: &str =
    "Brak głosu tłumaczenia. Wybierz głos, żeby model nie naśladował głosu mówcy.";

/// Zdarzenie tłumaczenia mowa na mowę.
#[derive(Debug, Clone, PartialEq)]
pub enum TranslateEvent {
    /// Dźwięk odpowiedzi, PCM 24 kHz mono.
    Audio(Vec<f32>),
    /// Tekst rozpoznany na wejściu (tylko podgląd).
    InputText(String),
    /// Tekst tłumaczenia (tylko podgląd).
    OutputText(String),
    /// Usługa znowu odpowiada po wcześniejszym `Unavailable`.
    Connected,
    /// Usługa niedostępna; klient ponawia z rosnącym odstępem.
    Unavailable(EngineError),
    /// Część audio ma zły format; najwyżej jedno zdarzenie na sesję, do następnego dobrego audio.
    FormatError(EngineError),
    /// Klucz odrzucony; bez ponowień, koniec pracy.
    Rejected(EngineError),
}

/// Kontrakt tłumaczenia strumieniowego: nic tu nie blokuje.
pub trait LiveTranslator: Send {
    /// Przyjmuje kolejną porcję dźwięku 16 kHz mono (dowolna długość).
    fn push(&mut self, pcm16k: &[f32]);
    /// Zwraca zdarzenia, które zdążyły nadejść.
    fn poll(&mut self) -> Vec<TranslateEvent>;
    /// Zapomina dźwięk oddany przed tą chwilą (pauza): nie wraca po ponownym połączeniu.
    /// To, co model już tłumaczy, może jeszcze nadejść.
    fn discard_pending(&mut self);
    /// Ile dźwięku (w ms) przepadło bez woli nadawcy.
    fn dropped_ms(&self) -> u64;
    /// Kończy klienta.
    fn stop(&mut self);
}

/// Ustawienia klienta.
#[derive(Debug)]
pub struct GeminiTranslateConfig {
    api_key: ApiKey,
    language_code: String,
    voice: String,
    /// Pokrętła testowe; w produkcji zostają domyślne.
    #[doc(hidden)]
    pub knobs: TranslateKnobs,
}

/// Pokrętła tylko dla testów: adres, limity czasu i rozmiary buforów.
#[doc(hidden)]
#[derive(Debug)]
pub struct TranslateKnobs {
    pub endpoint: String,
    pub session_limit: Duration,
    pub connect_timeout: Duration,
    pub retry_min: Duration,
    pub retry_max: Duration,
    pub buffer_limit: Duration,
    pub output_limit: Duration,
    pub keep_alive_after: Duration,
    pub drain_limit: Duration,
    pub proven_after: Duration,
    pub ping_every: Duration,
    pub pong_timeout: Duration,
    pub drain_quiet: Duration,
    pub replay_limit: Duration,
    pub write_timeout: Duration,
}

impl Default for TranslateKnobs {
    fn default() -> Self {
        Self {
            endpoint: gemini_socket::PRODUCTION_ENDPOINT.to_owned(),
            session_limit: Duration::from_secs(9 * 60),
            connect_timeout: Duration::from_secs(5),
            retry_min: BASE_RETRY,
            retry_max: MAX_RETRY,
            buffer_limit: Duration::from_secs(30),
            output_limit: Duration::from_secs(10),
            keep_alive_after: Duration::from_secs(5),
            drain_limit: Duration::from_secs(5),
            proven_after: PROVEN_AFTER,
            ping_every: PING_EVERY,
            pong_timeout: PONG_TIMEOUT,
            drain_quiet: DRAIN_QUIET,
            replay_limit: REPLAY_LIMIT,
            write_timeout: WRITE_TIMEOUT,
        }
    }
}

impl GeminiTranslateConfig {
    /// Konfiguracja dla języka docelowego (kody aplikacji, np. `en`) i głosu modelu.
    pub fn new(api_key: String, target_language: &str, voice: &str) -> Result<Self, EngineError> {
        let language_code = language_code(target_language)?;
        let voice = voice.trim();
        if voice.is_empty() {
            return Err(EngineError::Failed(VOICE_MISSING.to_owned()));
        }
        Ok(Self {
            api_key: ApiKey::new(api_key),
            language_code,
            voice: voice.to_owned(),
            knobs: TranslateKnobs::default(),
        })
    }
}

/// Kod języka docelowego (`targetLanguageCode`) z jawnej tabeli; nieznany kod to czytelny błąd.
/// Kody wymienia dokumentacja Gemini Live Translate; są inne niż w `google_adapters`.
pub(crate) fn language_code(lang: &str) -> Result<String, EngineError> {
    let lang = lang.trim();
    let code = match lang.to_ascii_lowercase().as_str() {
        "en" | "en-us" => "en",
        "de" | "de-de" => "de",
        "uk" | "uk-ua" => "uk",
        "it" | "it-it" => "it",
        "es" | "es-419" | "es-es" | "es-us" => "es",
        "fr" | "fr-fr" => "fr",
        "pl" | "pl-pl" => "pl",
        "pt" | "pt-br" => "pt-BR",
        "pt-pt" => "pt-PT",
        _ => {
            return Err(EngineError::Failed(format!(
                "Nieobsługiwany język tłumaczenia: {lang}. Dostępne: en, de, uk, it, es, fr, pl, pt-BR, pt-PT."
            )));
        }
    };
    Ok(code.to_owned())
}

/// Klient tłumaczenia: wątek roboczy prowadzi sesje, a `push`/`poll` nie blokują.
#[derive(Debug)]
pub struct GeminiLiveTranslator {
    audio: Option<Sender<Input>>,
    output: Arc<Mutex<Output>>,
    dropped_input: Arc<AtomicU64>,
    shared: Arc<Shared>,
    worker: Option<(JoinHandle<()>, Receiver<()>)>,
}

impl GeminiLiveTranslator {
    /// Klient produkcyjny z kluczem API, językiem docelowym i głosem modelu.
    pub fn new(api_key: String, target_language: &str, voice: &str) -> Result<Self, EngineError> {
        Ok(Self::with_config(GeminiTranslateConfig::new(
            api_key,
            target_language,
            voice,
        )?))
    }

    /// Klient z jawną konfiguracją.
    pub fn with_config(config: GeminiTranslateConfig) -> Self {
        let (audio_tx, audio_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let dropped_input = Arc::new(AtomicU64::new(0));
        let shared = Arc::new(Shared::default());
        let output = Arc::new(Mutex::new(Output::new(config.knobs.output_limit)));
        let config = Arc::new(config);
        let worker = Worker::new(
            Arc::clone(&config),
            Arc::clone(&shared),
            Arc::clone(&output),
            Arc::clone(&dropped_input),
        );
        let handle = thread::spawn(move || {
            worker.run(audio_rx);
            let _ = done_tx.send(());
        });
        Self {
            audio: Some(audio_tx),
            output,
            dropped_input,
            shared,
            worker: Some((handle, done_rx)),
        }
    }

    /// Ile wejścia (w ms) odrzucono: najstarsze próbki ponad bufor oraz dźwięk z przerwy.
    pub fn dropped_input_ms(&self) -> u64 {
        self.dropped_input.load(Ordering::Relaxed) * 1000 / u64::from(SAMPLE_RATE)
    }

    /// Ile wyjścia (w ms) odrzucono, bo kolejka przekroczyła limit.
    pub fn dropped_output_ms(&self) -> u64 {
        self.output
            .lock()
            .map(|output| output.dropped_ms())
            .unwrap_or(0)
    }

    /// Ile prób połączenia TCP wystartowało (test: wie, że łączenie już trwa).
    #[doc(hidden)]
    pub fn connect_attempts(&self) -> u64 {
        self.shared.attempts()
    }
}

impl LiveTranslator for GeminiLiveTranslator {
    fn push(&mut self, pcm: &[f32]) {
        if pcm.is_empty() {
            return;
        }
        if let Some(audio) = &self.audio {
            let _ = audio.send(Input::Audio(pcm.to_vec()));
        }
    }

    fn poll(&mut self) -> Vec<TranslateEvent> {
        self.output
            .lock()
            .map(|mut output| output.drain())
            .unwrap_or_default()
    }

    fn discard_pending(&mut self) {
        if let Some(audio) = &self.audio {
            let _ = audio.send(Input::Discard);
        }
    }

    fn dropped_ms(&self) -> u64 {
        self.dropped_input_ms() + self.dropped_output_ms()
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

impl Drop for GeminiLiveTranslator {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Kolejka wyjścia ograniczona czasem audio: wypada tylko najstarsze audio,
/// zdarzenia stanu (np. `FormatError`) zostają.
#[derive(Debug)]
pub(crate) struct Output {
    queue: VecDeque<TranslateEvent>,
    queued_samples: usize,
    dropped_samples: u64,
    limit_samples: usize,
}

impl Output {
    pub(crate) fn new(limit: Duration) -> Self {
        let samples = limit.as_micros() * u128::from(OUTPUT_RATE) / 1_000_000;
        Self {
            queue: VecDeque::new(),
            queued_samples: 0,
            dropped_samples: 0,
            limit_samples: samples as usize,
        }
    }

    pub(crate) fn push(&mut self, event: TranslateEvent) {
        if let TranslateEvent::Audio(samples) = &event {
            while self.queued_samples + samples.len() > self.limit_samples {
                let Some(index) = self
                    .queue
                    .iter()
                    .position(|queued| matches!(queued, TranslateEvent::Audio(_)))
                else {
                    break;
                };
                if let Some(TranslateEvent::Audio(dropped)) = self.queue.remove(index) {
                    self.queued_samples -= dropped.len();
                    self.dropped_samples += dropped.len() as u64;
                }
            }
            self.queued_samples += samples.len();
        }
        self.queue.push_back(event);
    }

    pub(crate) fn drain(&mut self) -> Vec<TranslateEvent> {
        self.queued_samples = 0;
        self.queue.drain(..).collect()
    }

    pub(crate) fn dropped_ms(&self) -> u64 {
        self.dropped_samples * 1000 / u64::from(OUTPUT_RATE)
    }
}

/// Wysłana porcja czekająca na potwierdzenie Pongiem: numer wymaganego Pinga i liczba
/// rzeczywistych próbek (cisza keep-alive nie jest mową, więc się nie liczy).
type InFlight = (u64, usize);

/// Otwarta sesja tłumaczenia: socket, czas startu, numer w kolejności sesji i porcje bez Ponga.
struct TranslateSession {
    ws: Ws,
    started: Instant,
    seq: u64,
    in_flight: VecDeque<InFlight>,
    format_error_sent: bool,
}

/// Sesja po przełączeniu: dokańcza audio do `deadline` albo `drain_quiet` po końcu tury.
struct Drain {
    session: TranslateSession,
    deadline: Instant,
    quiet: Option<Instant>,
}

fn confirm(in_flight: &mut VecDeque<InFlight>, id: Option<u64>, pings_sent: u64) {
    let id = id.unwrap_or(pings_sent);
    while in_flight.front().is_some_and(|entry| entry.0 <= id) {
        in_flight.pop_front();
    }
}

/// Stan przerwy w połączeniu; `since` trwa, dopóki sesja nie udowodni, że działa.
struct Outage {
    since: Instant,
    notified: bool,
    last_error: EngineError,
}

/// Co wyciągnięto z jednej wiadomości serwera.
enum Incoming {
    Audio(Vec<f32>),
    InputText(String),
    OutputText(String),
    BadAudio(String),
    GoAway,
    Pong(Option<u64>),
    GenerationComplete,
    TurnComplete,
    SetupComplete,
}

/// Pętla robocza: jedyny właściciel sesji, kolejki wejścia i stanu połączenia.
struct Worker {
    config: Arc<GeminiTranslateConfig>,
    shared: Arc<Shared>,
    output: Arc<Mutex<Output>>,
    dropped_input: Arc<AtomicU64>,
    buffer_samples: usize,
    queue: VecDeque<f32>,
    pings_sent: u64,
    last_ping: Instant,
    last_pong: Instant,
    live: Option<TranslateSession>,
    draining: Vec<Drain>,
    /// Zdarzenia nowej sesji czekające na dokończenie starszych, z numerem swojej sesji.
    held: VecDeque<(u64, TranslateEvent)>,
    next_seq: u64,
    /// Czy bieżąca sesja dowiodła już, że działa (dźwięk, tekst albo `proven_after`).
    proven: bool,
    /// Czy klucz API został już przyjęty (którąkolwiek sesję udowodniono); trwa do końca pracy.
    key_ok: bool,
    /// Trwały błąd połączenia zastępczego, zgłaszany po zakończeniu żywej sesji.
    pending: Option<EngineError>,
    connector: Option<Receiver<Result<TranslateSession, Failure>>>,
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
        config: Arc<GeminiTranslateConfig>,
        shared: Arc<Shared>,
        output: Arc<Mutex<Output>>,
        dropped_input: Arc<AtomicU64>,
    ) -> Self {
        let now = Instant::now();
        let buffer = config.knobs.buffer_limit.as_micros() * u128::from(SAMPLE_RATE) / 1_000_000;
        Self {
            buffer_samples: buffer as usize,
            config,
            shared,
            output,
            dropped_input,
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

    fn run(mut self, audio: Receiver<Input>) {
        while !self.terminal && !self.shared.is_stopping() {
            match audio.recv_timeout(TICK) {
                Ok(input) => {
                    self.accept(input);
                    while let Ok(more) = audio.try_recv() {
                        self.accept(more);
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

    fn accept(&mut self, input: Input) {
        match input {
            Input::Audio(pcm) => self.accept_audio(pcm),
            Input::Discard => self.discard(),
            Input::EndUtterance => {}
        }
    }

    /// Pauza: kolejka, niepotwierdzone porcje i kończone sesje sprzed niej znikają. Nie liczą
    /// się jako strata, bo wycofał je nadawca.
    fn discard(&mut self) {
        self.queue.clear();
        if let Some(session) = self.live.as_mut() {
            session.in_flight.clear();
        }
        self.draining.clear();
        self.held
            .retain(|(_, event)| !matches!(event, TranslateEvent::Audio(_)));
        self.release_held();
    }

    fn accept_audio(&mut self, pcm: Vec<f32>) {
        self.last_audio = Instant::now();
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

    /// Po powrocie usługi nie odtwarzamy starej mowy dłużej niż `replay_limit`.
    fn trim_replay(&mut self) {
        let limit =
            self.config.knobs.replay_limit.as_micros() * u128::from(SAMPLE_RATE) / 1_000_000;
        let limit = limit as usize;
        if self.queue.len() > limit {
            let excess = self.queue.len() - limit;
            self.queue.drain(..excess);
            self.count_dropped(excess);
        }
    }

    fn count_dropped(&self, samples: usize) {
        self.dropped_input
            .fetch_add(samples as u64, Ordering::Relaxed);
    }

    fn deliver(&self, event: TranslateEvent) {
        if let Ok(mut output) = self.output.lock() {
            output.push(event);
        }
    }

    fn read_live(&mut self) {
        let Some(mut session) = self.live.take() else {
            return;
        };
        // Sesja, która żyła `proven_after`, liczy się jako dowiedziona nawet wtedy, gdy
        // zamknięcie przyszło w tej samej turze pętli, przed sprawdzeniem czasu w `run_timers`.
        if !self.proven && session.started.elapsed() >= self.config.knobs.proven_after {
            self.mark_proven();
        }
        let mut incoming = Vec::new();
        let end = read_frames(
            &mut session.ws,
            &mut incoming,
            CloseRule::Renewal {
                key_ok: self.key_ok,
            },
        );
        for message in incoming {
            match message {
                Incoming::Audio(samples) => {
                    session.format_error_sent = false;
                    self.mark_proven();
                    self.push_event(session.seq, TranslateEvent::Audio(samples));
                }
                Incoming::InputText(text) => {
                    self.mark_proven();
                    self.push_event(session.seq, TranslateEvent::InputText(text));
                }
                Incoming::OutputText(text) => {
                    self.mark_proven();
                    self.push_event(session.seq, TranslateEvent::OutputText(text));
                }
                Incoming::BadAudio(message) => {
                    if !session.format_error_sent {
                        session.format_error_sent = true;
                        self.push_event(
                            session.seq,
                            TranslateEvent::FormatError(EngineError::Failed(message)),
                        );
                    }
                }
                Incoming::GoAway => self.request_switch(),
                Incoming::Pong(id) => {
                    confirm(&mut session.in_flight, id, self.pings_sent);
                    self.last_pong = Instant::now();
                    // Pong to odpowiedź serwera: sesja żyje.
                    self.mark_proven();
                }
                Incoming::GenerationComplete | Incoming::TurnComplete | Incoming::SetupComplete => {
                }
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
            self.next_attempt = Some(Instant::now() + self.retry(self.attempts));
        }
    }

    /// Czyta sesję po przełączeniu: jej audio i tekst wychodzą od razu, przed zdarzeniami nowej.
    fn read_draining(&mut self) {
        let (mut finished, mut rest) = (Vec::new(), Vec::new());
        for mut drain in std::mem::take(&mut self.draining) {
            let mut incoming = Vec::new();
            let rule = CloseRule::Renewal {
                key_ok: self.key_ok,
            };
            let mut done = read_frames(&mut drain.session.ws, &mut incoming, rule).is_some();
            for message in incoming {
                match message {
                    Incoming::Audio(samples) => {
                        drain.session.format_error_sent = false;
                        if drain.quiet.is_some() {
                            drain.quiet = Some(
                                (Instant::now() + self.config.knobs.drain_quiet)
                                    .min(drain.deadline),
                            );
                        }
                        self.deliver(TranslateEvent::Audio(samples));
                    }
                    Incoming::InputText(text) => self.deliver(TranslateEvent::InputText(text)),
                    Incoming::OutputText(text) => self.deliver(TranslateEvent::OutputText(text)),
                    Incoming::BadAudio(message) => {
                        if !drain.session.format_error_sent {
                            drain.session.format_error_sent = true;
                            self.deliver(TranslateEvent::FormatError(EngineError::Failed(message)));
                        }
                    }
                    Incoming::GenerationComplete | Incoming::TurnComplete => {
                        drain.quiet = Some(
                            (Instant::now() + self.config.knobs.drain_quiet).min(drain.deadline),
                        );
                    }
                    Incoming::Pong(id) => {
                        confirm(&mut drain.session.in_flight, id, self.pings_sent);
                    }
                    _ => {}
                }
            }
            let now = Instant::now();
            done = done || now >= drain.deadline || drain.quiet.is_some_and(|quiet| now >= quiet);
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

    /// Kończy drenaż: niepotwierdzone porcje liczy jako utracone (serwer mógł je przetworzyć).
    fn finish_drain(&mut self, drain: Drain) {
        self.count_in_flight(drain.session.in_flight);
    }

    fn count_in_flight(&mut self, in_flight: VecDeque<InFlight>) {
        for (_, samples) in in_flight {
            self.count_dropped(samples);
        }
    }

    fn push_event(&mut self, seq: u64, event: TranslateEvent) {
        if self.draining.is_empty() && self.held.is_empty() {
            self.deliver(event);
        } else {
            self.hold(seq, event);
            self.release_held();
        }
    }

    fn hold(&mut self, seq: u64, event: TranslateEvent) {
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
                self.deliver(event);
            }
        }
    }

    /// Sesja udowodniła, że działa (dźwięk, tekst albo `proven_after`): zeruje backoff i przerwę.
    fn mark_proven(&mut self) {
        if !self.switch_requested {
            self.attempts = 0;
        }
        self.proven = true;
        self.key_ok = true;
        if self.outage.take().is_some_and(|outage| outage.notified) {
            self.deliver(TranslateEvent::Connected);
        }
    }

    fn drop_live(&mut self, failure: Failure, unconfirmed: VecDeque<InFlight>, lived: Duration) {
        if let Some(error) = self.pending.take() {
            // Żywa sesja właśnie się skończyła: zgłaszamy odrzucone połączenie zastępcze.
            self.count_in_flight(unconfirmed);
            self.reject(error);
            return;
        }
        match failure {
            Failure::Permanent(error) => {
                self.count_in_flight(unconfirmed);
                self.reject(error);
            }
            Failure::Temporary(error) => {
                self.count_in_flight(unconfirmed);
                self.switching = false;
                self.switch_requested = false;
                // `proven` daje tu także Pong, więc milcząca usługa go nie ma.
                let healthy = self.proven && lived >= self.config.knobs.connect_timeout;
                self.proven = false;
                self.attempts = self.attempts.saturating_add(1);
                // Krótkie zerwanie i milcząca usługa nie przesuwają zegara: ich seria to jedna przerwa.
                self.schedule(error, healthy);
            }
            Failure::Stopped => {}
        }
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
        self.next_attempt = Some(now + self.retry(self.attempts));
    }

    /// Rosnący odstęp ponowienia: od `retry_min` potrójnie do `retry_max`.
    fn retry(&self, attempts: u32) -> Duration {
        backoff(
            attempts,
            self.config.knobs.retry_min,
            self.config.knobs.retry_max,
        )
    }

    fn terminate(&mut self, error: EngineError) {
        if self.live.is_some() {
            // Żywa sesja dokończy tłumaczenie; błąd zgłosimy, gdy się skończy.
            self.pending = Some(error);
            return;
        }
        self.reject(error);
    }

    fn reject(&mut self, error: EngineError) {
        for (_, event) in std::mem::take(&mut self.held) {
            self.deliver(event);
        }
        let queued = std::mem::take(&mut self.queue);
        self.count_dropped(queued.len());
        for drain in std::mem::take(&mut self.draining) {
            self.count_in_flight(drain.session.in_flight);
        }
        self.deliver(TranslateEvent::Rejected(error));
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
            Err(TryRecvError::Disconnected) => {
                Err(gemini_socket::temporary(gemini_socket::CONNECTION_LOST))
            }
        };
        self.connector = None;
        match outcome {
            Ok(session) => self.session_ready(session),
            Err(Failure::Permanent(error)) => self.terminate(error),
            Err(Failure::Temporary(error)) => self.attempt_failed(error),
            Err(Failure::Stopped) => {}
        }
    }

    /// Nowa sesja gotowa: przy przełączeniu stara dostaje `audioStreamEnd` i dokańcza audio.
    fn session_ready(&mut self, mut session: TranslateSession) {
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
                let deadline = Instant::now() + self.config.knobs.drain_limit;
                self.draining.push(Drain {
                    session: old,
                    deadline,
                    quiet: None,
                });
                while self.draining.len() > MAX_DRAINING {
                    let oldest = self.draining.remove(0);
                    self.finish_drain(oldest);
                }
                // Po wyparciu najstarszego drenażu zdarzenia nowej sesji mogą już wyjść;
                // bez tego wyprzedziłoby je audio czytane dalej z drenażu.
                self.release_held();
            }
        } else {
            drop(previous);
        }
        self.switching = false;
        self.switch_requested = false;
        let now = Instant::now();
        self.last_audio = now;
        self.last_ping = now;
        self.last_pong = now;
        self.trim_replay();
    }

    fn attempt_failed(&mut self, error: EngineError) {
        self.attempts = self.attempts.saturating_add(1);
        if self.switching {
            self.switching = false;
            self.next_attempt = Some(Instant::now() + self.retry(self.attempts));
            return;
        }
        self.schedule(error, false);
    }

    fn run_timers(&mut self) {
        let now = Instant::now();
        self.notify_outage_if_due(now);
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
        self.deliver(TranslateEvent::Unavailable(error));
    }

    fn start_connector(&mut self, switching: bool) {
        let (outcome_tx, outcome_rx) = mpsc::channel();
        let config = Arc::clone(&self.config);
        let shared = Arc::clone(&self.shared);
        let key_ok = self.key_ok;
        thread::spawn(move || {
            let outcome = connect_session(&config, &shared, key_ok);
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
            let Some((portion, real)) = self.next_portion(now) else {
                break;
            };
            match session.send_audio(&portion) {
                Ok(()) => {
                    if real > 0 {
                        session.in_flight.push_back((self.pings_sent + 1, real));
                    }
                    sent += 1;
                }
                Err(err) => {
                    // Wracają tylko rzeczywiste próbki: dopełnienie ciszą nie jest mową
                    // i nie może później zostać policzone jako utracone wejście.
                    for sample in portion[..real].iter().rev() {
                        self.queue.push_front(*sample);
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

    /// Ping co `ping_every`; brak Ponga przez `pong_timeout` to zerwanie (jak w `gemini_live`).
    fn connection_health(
        &mut self,
        now: Instant,
        session: &mut TranslateSession,
    ) -> Option<Failure> {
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

    /// Następna porcja do wysłania i ile w niej rzeczywistych próbek (resztę dopełnia cisza).
    fn next_portion(&mut self, now: Instant) -> Option<(Vec<f32>, usize)> {
        if self.queue.len() >= PORTION {
            return Some((self.queue.drain(..PORTION).collect(), PORTION));
        }
        if !self.keep_alive_due(now) {
            return None;
        }
        let real = self.queue.len();
        let mut portion: Vec<f32> = self.queue.drain(..).collect();
        portion.resize(PORTION, 0.0);
        // Cisza liczy się jak wysłany dźwięk: następna dopiero po `keep_alive_after`.
        self.last_audio = now;
        Some((portion, real))
    }

    fn keep_alive_due(&self, now: Instant) -> bool {
        now.duration_since(self.last_audio) >= self.config.knobs.keep_alive_after
    }
}

impl TranslateSession {
    fn send_audio(&mut self, samples: &[f32]) -> Result<(), WsError> {
        let data = base64_encode(&linear16_le(samples));
        let message = json!({"realtimeInput": {"audio": {"data": data, "mimeType": INPUT_MIME}}});
        self.ws.send(Message::text(message.to_string()))
    }

    fn ping(&mut self, id: u64) -> Result<(), WsError> {
        self.ws.send(ping_message(id))
    }
}

/// Czyta jedną ramkę i parsuje dane serwera.
fn read_frames(ws: &mut Ws, out: &mut Vec<Incoming>, rule: CloseRule) -> Option<Failure> {
    match read_frame(ws, rule)? {
        Ok(Frame::Data(bytes)) => parse_server_message(&bytes, out),
        Ok(Frame::Pong(id)) => out.push(Incoming::Pong(id)),
        Err(failure) => return Some(failure),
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
    if let Some(parts) = value
        .pointer("/serverContent/modelTurn/parts")
        .and_then(Value::as_array)
    {
        for part in parts {
            let Some(inline) = part.get("inlineData") else {
                continue;
            };
            match decode_audio(inline) {
                Ok(samples) => out.push(Incoming::Audio(samples)),
                Err(message) => out.push(Incoming::BadAudio(message)),
            }
        }
    }
    if let Some(text) = text_field(&value, "/serverContent/inputTranscription/text") {
        out.push(Incoming::InputText(text));
    }
    if let Some(text) = text_field(&value, "/serverContent/outputTranscription/text") {
        out.push(Incoming::OutputText(text));
    }
    if value
        .pointer("/serverContent/generationComplete")
        .and_then(Value::as_bool)
        == Some(true)
    {
        out.push(Incoming::GenerationComplete);
    }
    if value
        .pointer("/serverContent/turnComplete")
        .and_then(Value::as_bool)
        == Some(true)
    {
        out.push(Incoming::TurnComplete);
    }
    if value.get("setupComplete").is_some() {
        out.push(Incoming::SetupComplete);
    }
}

/// PCM16 LE 24 kHz z `inlineData`; inna częstotliwość albo nieparzysta długość to błąd.
fn decode_audio(inline: &Value) -> Result<Vec<f32>, String> {
    let mime = inline
        .get("mimeType")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if !is_output_mime(mime) {
        return Err(format!(
            "Nieoczekiwany format dźwięku z usługi tłumaczenia: {mime}."
        ));
    }
    let data = inline
        .get("data")
        .and_then(Value::as_str)
        .ok_or_else(|| "Brak danych dźwięku z usługi tłumaczenia.".to_owned())?;
    let bytes = base64_decode(data)
        .map_err(|_| "Nieprawidłowe dane dźwięku z usługi tłumaczenia.".to_owned())?;
    let (pairs, rest) = bytes.as_chunks::<2>();
    if !rest.is_empty() {
        return Err("Nieparzysta liczba bajtów dźwięku z usługi tłumaczenia.".to_owned());
    }
    Ok(pairs
        .iter()
        .map(|pair| f32::from(i16::from_le_bytes(*pair)) / 32768.0)
        .collect())
}

/// `audio/pcm;rate=24000`: typ i parametry bez względu na wielkość liter i kolejność,
/// spacje wokół `;` i `=` dozwolone; brak `rate` albo inna częstotliwość to błąd.
fn is_output_mime(mime: &str) -> bool {
    let mut parts = mime.split(';');
    if !parts
        .next()
        .unwrap_or_default()
        .trim()
        .eq_ignore_ascii_case("audio/pcm")
    {
        return false;
    }
    let mut rate_ok = false;
    for param in parts {
        let Some((key, value)) = param.split_once('=') else {
            continue;
        };
        if key.trim().eq_ignore_ascii_case("rate") {
            if value.trim() != OUTPUT_RATE.to_string() {
                return false;
            }
            rate_ok = true;
        }
    }
    rate_ok
}

fn text_field(value: &Value, pointer: &str) -> Option<String> {
    value
        .pointer(pointer)
        .and_then(Value::as_str)
        .filter(|text| !text.trim().is_empty())
        .map(str::to_owned)
}

fn setup_message(config: &GeminiTranslateConfig) -> Value {
    json!({"setup": {
        "model": MODEL,
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "translationConfig": {
                "targetLanguageCode": config.language_code,
                "echoTargetLanguage": false
            },
            "speechConfig": {
                "voiceConfig": {
                    "prebuiltVoiceConfig": {"voiceName": config.voice}
                }
            }
        },
        "inputAudioTranscription": {},
        "outputAudioTranscription": {}
    }})
}

fn send_setup_and_wait(
    ws: &mut Ws,
    setup: &Value,
    deadline: Instant,
    shared: &Shared,
    key_ok: bool,
) -> Result<(), Failure> {
    ws.send(Message::text(setup.to_string()))
        .map_err(|err| io_failure(&err))?;
    loop {
        if shared.is_stopping() {
            return Err(Failure::Stopped);
        }
        gemini_socket::time_left(deadline)?;
        let mut incoming = Vec::new();
        match read_frame(ws, CloseRule::Renewal { key_ok }) {
            Some(Ok(Frame::Data(bytes))) => parse_server_message(&bytes, &mut incoming),
            Some(Ok(Frame::Pong(_))) => {}
            Some(Err(failure)) => return Err(failure),
            None => {}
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
fn connect_session(
    config: &GeminiTranslateConfig,
    shared: &Arc<Shared>,
    key_ok: bool,
) -> Result<TranslateSession, Failure> {
    let deadline = Instant::now() + config.knobs.connect_timeout;
    let mut ws = connect(
        &config.knobs.endpoint,
        &config.api_key,
        Auth::Google,
        deadline,
        shared,
        config.knobs.write_timeout,
    )?;
    send_setup_and_wait(&mut ws, &setup_message(config), deadline, shared, key_ok)?;
    clear_deadline(&mut ws);
    Ok(TranslateSession {
        ws,
        started: Instant::now(),
        seq: 0,
        in_flight: VecDeque::new(),
        format_error_sent: false,
    })
}
