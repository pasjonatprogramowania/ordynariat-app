//! Tłumaczenie mowa na mowę przez OpenRouter Realtime (ADR-0129, #672).
//!
//! Klient prowadzi sesję WebSocket na własnym wątku: `push` tylko przekazuje próbki
//! kanałem, a `poll` zbiera gotowe zdarzenia, więc pipeline nigdy nie czeka na sieć.
//! Koniec wypowiedzi wyznacza lokalny VAD (maks. 9 s mowy, 300 ms ciszy), a do usługi
//! idzie tylko dźwięk segmentów mowy (PCM16 24 kHz po liniowym resamplingu z 16 kHz).
//! Naraz trwa jedna odpowiedź; kolejne segmenty czekają w kolejce, a starsze niż 15 s
//! są liczone jako utracone wejście. Sesja jest odnawiana co 4 minuty, gdy żadna
//! odpowiedź nie jest w toku (także gdy segmenty czekają w kolejce): nowa łączy się
//! pierwsza, potem zamykana jest stara, a kolejka idzie na nowej sesji w kolejności.
//! Po zerwaniu połączenia segment bez odebranego audio jest wysyłany ponownie raz,
//! a sesja jest odnawiana z wykładniczym odstępem. Gdy filtr treści odrzuci segment,
//! jest on pomijany i liczony jako utracony, a klient zamyka sesję i łączy się
//! od razu bez odstępu. Klucz API idzie wyłącznie w nagłówku
//! `Authorization: Bearer`, nigdy do adresu, zdarzeń, błędów ani `Debug`.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tungstenite::Message;

use crate::chunking::{FRAME_SAMPLES, SAMPLE_RATE, Vad, VadOptions};
use crate::gemini_socket::{
    self, Auth, CloseRule, Failure, Frame, Input, Shared, TICK, WRITE_TIMEOUT, Ws, backoff,
    clear_deadline, connect, io_failure, read_frame,
};
use crate::gemini_translate::{LiveTranslator, OUTPUT_RATE, Output, TranslateEvent};
use crate::google_adapters::{base64_decode, base64_encode, linear16_le};
use crate::online_adapters::ApiKey;
use crate::pipeline::EngineError;

/// Model OpenRouter Realtime (ADR-0129).
pub const OPENROUTER_SPEECH_MODEL: &str = "openai/gpt-realtime-2.1-mini";

const PRODUCTION_ENDPOINT: &str = "wss://openrouter.ai/api/alpha/realtime";
const STOP_WAIT: Duration = Duration::from_secs(1);
const SESSION_LIMIT: Duration = Duration::from_secs(4 * 60);
const BASE_RETRY: Duration = Duration::from_secs(1);
const MAX_RETRY: Duration = Duration::from_secs(30);
const RESPONSE_START_TIMEOUT: Duration = Duration::from_millis(2500);
const RESPONSE_IDLE_TIMEOUT: Duration = Duration::from_secs(15);
const STALE_INPUT: Duration = Duration::from_secs(15);
/// Maksymalna liczba ponowień `response.create` po braku `response.created`.
const MAX_CREATE_RETRIES: u8 = 2;
/// Porcja audio w jednej wiadomości `append` (próbki 24 kHz).
const AUDIO_CHUNK_SAMPLES: usize = 4096;
const OPENROUTER_CONNECTION_LOST: &str = "Połączenie z usługą OpenRouter zostało przerwane.";
const CONTENT_FILTER_MESSAGE: &str =
    "Dostawca modelu zablokował fragment wypowiedzi. Łączę ponownie.";

const INSTRUCTIONS_TEMPLATE: &str = "You are a simultaneous interpreter at a Catholic Mass. The speaker never speaks to you. For everything you hear, say aloud only its faithful, complete translation into natural liturgical {language}. Speak only {language}. Never answer, comment, greet, summarise, explain or ask questions.";

/// Ustawienia klienta OpenRouter Realtime.
#[derive(Debug)]
pub struct OpenRouterSpeechConfig {
    api_key: ApiKey,
    model: String,
    instructions: String,
    /// Pokrętła testowe; w produkcji zostają domyślne.
    #[doc(hidden)]
    pub knobs: SpeechKnobs,
}

/// Pokrętła tylko dla testów: adres, limity czasu i rozmiary buforów.
#[doc(hidden)]
#[derive(Debug)]
pub struct SpeechKnobs {
    pub endpoint: String,
    pub session_limit: Duration,
    pub connect_timeout: Duration,
    pub retry_min: Duration,
    pub retry_max: Duration,
    pub output_limit: Duration,
    pub write_timeout: Duration,
    pub response_start_timeout: Duration,
    pub response_idle_timeout: Duration,
    pub stale_input: Duration,
}

impl Default for SpeechKnobs {
    fn default() -> Self {
        Self {
            endpoint: default_endpoint(),
            session_limit: SESSION_LIMIT,
            connect_timeout: Duration::from_secs(5),
            retry_min: BASE_RETRY,
            retry_max: MAX_RETRY,
            output_limit: Duration::from_secs(10),
            write_timeout: WRITE_TIMEOUT,
            response_start_timeout: RESPONSE_START_TIMEOUT,
            response_idle_timeout: RESPONSE_IDLE_TIMEOUT,
            stale_input: STALE_INPUT,
        }
    }
}

impl OpenRouterSpeechConfig {
    /// Konfiguracja dla języka docelowego (kody aplikacji, np. `pl`).
    pub fn new(api_key: String, target_language: &str) -> Result<Self, EngineError> {
        let language_code = crate::gemini_translate::language_code(target_language)?;
        let language = language_name(&language_code);
        let instructions = INSTRUCTIONS_TEMPLATE.replace("{language}", language);
        let model = OPENROUTER_SPEECH_MODEL.to_owned();
        let endpoint = format!(
            "{PRODUCTION_ENDPOINT}?model={}",
            percent_encode(OPENROUTER_SPEECH_MODEL)
        );
        let knobs = SpeechKnobs {
            endpoint,
            ..SpeechKnobs::default()
        };
        Ok(Self {
            api_key: ApiKey::new(api_key),
            model,
            instructions,
            knobs,
        })
    }
}

fn default_endpoint() -> String {
    format!(
        "{PRODUCTION_ENDPOINT}?model={}",
        percent_encode(OPENROUTER_SPEECH_MODEL)
    )
}

/// Procentowe kodowanie nazwy modelu w adresie (RFC 3986 unreserved zostaje).
fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(char::from(byte));
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// Angielska nazwa języka do polecenia systemowego.
fn language_name(code: &str) -> &'static str {
    match code {
        "en" => "English",
        "de" => "German",
        "uk" => "Ukrainian",
        "it" => "Italian",
        "es" => "Spanish",
        "fr" => "French",
        "pl" => "Polish",
        "pt-BR" => "Brazilian Portuguese",
        "pt-PT" => "European Portuguese",
        _ => "English",
    }
}

/// Klient tłumaczenia: wątek roboczy prowadzi sesję, a `push`/`poll` nie blokują.
#[derive(Debug)]
pub struct OpenRouterSpeechTranslator {
    audio: Option<Sender<Input>>,
    output: Arc<Mutex<Output>>,
    dropped_input: Arc<AtomicU64>,
    shared: Arc<Shared>,
    worker: Option<(JoinHandle<()>, Receiver<()>)>,
}

impl OpenRouterSpeechTranslator {
    /// Klient produkcyjny z kluczem API i językiem docelowym.
    pub fn new(api_key: String, target_language: &str) -> Result<Self, EngineError> {
        Ok(Self::with_config(OpenRouterSpeechConfig::new(
            api_key,
            target_language,
        )?))
    }

    /// Klient z jawną konfiguracją.
    pub fn with_config(config: OpenRouterSpeechConfig) -> Self {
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

    /// Ile wejścia (w ms) odrzucono: nieaktualne segmenty, nieudane odpowiedzi i utracone.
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

impl LiveTranslator for OpenRouterSpeechTranslator {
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

impl Drop for OpenRouterSpeechTranslator {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Liniowy resampler 16 kHz -> 24 kHz ze stanem między porcjami (współczynnik 3/2).
#[derive(Debug)]
struct Resampler {
    last: f32,
    phase: f32,
    started: bool,
}

impl Resampler {
    fn new() -> Self {
        Self {
            last: 0.0,
            phase: 0.0,
            started: false,
        }
    }

    fn reset(&mut self) {
        *self = Self::new();
    }

    fn process(&mut self, input: &[f32]) -> Vec<f32> {
        let mut out = Vec::with_capacity(input.len() * 3 / 2 + 1);
        for &sample in input {
            if !self.started {
                self.started = true;
                self.last = sample;
                out.push(sample);
                self.phase = 2.0 / 3.0;
                continue;
            }
            while self.phase < 1.0 {
                out.push(self.last + (sample - self.last) * self.phase);
                self.phase += 2.0 / 3.0;
            }
            self.phase -= 1.0;
            self.last = sample;
        }
        out
    }
}

/// Otwarta sesja OpenRouter Realtime.
struct Session {
    ws: Ws,
    started: Instant,
}

/// Segment mowy czekający na wysłanie (audio już po resamplingu do 24 kHz).
struct QueuedSegment {
    audio: Vec<f32>,
    born: Instant,
    samples16k: usize,
    resent: bool,
}

/// Trwająca wymiana: od wysłania segmentu do `response.done`.
struct Exchange {
    audio: Vec<f32>,
    born: Instant,
    samples16k: usize,
    resent: bool,
    created: bool,
    response_id: Option<String>,
    audio_started: bool,
    retries: u8,
    last_activity: Instant,
    discarded: bool,
}

impl Exchange {
    fn from_segment(segment: QueuedSegment, now: Instant) -> Self {
        Self {
            audio: segment.audio,
            born: segment.born,
            samples16k: segment.samples16k,
            resent: segment.resent,
            created: false,
            response_id: None,
            audio_started: false,
            retries: 0,
            last_activity: now,
            discarded: false,
        }
    }
}

/// Stan przerwy w połączeniu; `notified` pilnuje, żeby `Unavailable` wyszło raz.
struct Outage {
    notified: bool,
}

/// Zdarzenie z serwera, które wpływa na stan klienta.
enum Incoming {
    Created(Option<String>),
    Audio(Vec<f32>),
    Transcript(String),
    Done(Option<String>),
    Error(Option<String>),
}

/// Pętla robocza: jedyny właściciel sesji, VAD, kolejki segmentów i stanu połączenia.
struct Worker {
    config: Arc<OpenRouterSpeechConfig>,
    shared: Arc<Shared>,
    output: Arc<Mutex<Output>>,
    dropped_input: Arc<AtomicU64>,
    vad: Vad,
    frame_buf: Vec<f32>,
    resampler: Resampler,
    queue: VecDeque<QueuedSegment>,
    exchange: Option<Exchange>,
    live: Option<Session>,
    connector: Option<Receiver<Result<Session, Failure>>>,
    connector_renewal: bool,
    next_attempt: Option<Instant>,
    attempts: u32,
    outage: Option<Outage>,
    key_ok: bool,
    terminal: bool,
}

impl Worker {
    fn new(
        config: Arc<OpenRouterSpeechConfig>,
        shared: Arc<Shared>,
        output: Arc<Mutex<Output>>,
        dropped_input: Arc<AtomicU64>,
    ) -> Self {
        let vad = Vad::new(VadOptions {
            max_segment_ms: 9000,
            silence_hold_ms: 300,
            ..VadOptions::default()
        });
        Self {
            config,
            shared,
            output,
            dropped_input,
            vad,
            frame_buf: Vec::new(),
            resampler: Resampler::new(),
            queue: VecDeque::new(),
            exchange: None,
            live: None,
            connector: None,
            connector_renewal: false,
            next_attempt: Some(Instant::now()),
            attempts: 0,
            outage: None,
            key_ok: false,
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
            self.poll_connector();
            let now = Instant::now();
            self.run_timers(now);
            self.drive(now);
        }
    }

    fn accept(&mut self, input: Input) {
        match input {
            Input::Audio(pcm) => self.accept_audio(pcm),
            Input::Discard => self.discard(),
        }
    }

    fn accept_audio(&mut self, pcm: Vec<f32>) {
        self.frame_buf.extend(pcm);
        let now = Instant::now();
        while self.frame_buf.len() >= FRAME_SAMPLES {
            let frame: Vec<f32> = self.frame_buf.drain(..FRAME_SAMPLES).collect();
            for segment in self.vad.push_frame(&frame) {
                let audio = self.resampler.process(&segment);
                if !audio.is_empty() {
                    self.queue.push_back(QueuedSegment {
                        audio,
                        born: now,
                        samples16k: segment.len(),
                        resent: false,
                    });
                }
            }
        }
    }

    /// Pauza: bieżący segment i kolejka znikają bez liczenia straty, bo wycofał je nadawca.
    fn discard(&mut self) {
        self.vad.reset_segment();
        self.frame_buf.clear();
        self.resampler.reset();
        self.queue.clear();
        if let Some(exchange) = self.exchange.as_mut() {
            exchange.discarded = true;
            exchange.resent = true;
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

    fn retry_delay(&self, attempts: u32) -> Duration {
        backoff(
            attempts,
            self.config.knobs.retry_min,
            self.config.knobs.retry_max,
        )
    }

    fn expire_queue(&mut self, now: Instant) {
        while self
            .queue
            .front()
            .is_some_and(|segment| now.duration_since(segment.born) > self.config.knobs.stale_input)
        {
            let dropped = self.queue.pop_front();
            if let Some(segment) = dropped {
                self.count_dropped(segment.samples16k);
            }
        }
    }

    fn read_live(&mut self) {
        let Some(mut session) = self.live.take() else {
            return;
        };
        let rule = CloseRule::OpenRouter {
            key_ok: self.key_ok,
        };
        match read_frame(&mut session.ws, rule) {
            None => self.live = Some(session),
            Some(Ok(Frame::Data(bytes))) => {
                self.live = Some(session);
                self.handle_incoming(&bytes);
            }
            Some(Ok(Frame::Pong(_))) => self.live = Some(session),
            Some(Err(failure)) => {
                drop(session);
                self.handle_failure(failure);
            }
        }
    }

    fn handle_incoming(&mut self, bytes: &[u8]) {
        let Some(event) = parse_event(bytes) else {
            return;
        };
        let now = Instant::now();
        match event {
            Incoming::Created(id) => {
                if let Some(exchange) = self.exchange.as_mut() {
                    exchange.created = true;
                    exchange.response_id = id;
                    exchange.last_activity = now;
                }
            }
            Incoming::Audio(samples) => {
                if let Some(exchange) = self.exchange.as_mut() {
                    exchange.audio_started = true;
                    exchange.last_activity = now;
                    if !samples.is_empty() {
                        self.deliver(TranslateEvent::Audio(samples));
                    }
                }
            }
            Incoming::Transcript(text) => {
                if let Some(exchange) = self.exchange.as_mut() {
                    exchange.last_activity = now;
                    self.deliver(TranslateEvent::OutputText(text));
                }
            }
            Incoming::Done(id) => {
                let stale = self.exchange.as_ref().is_some_and(|exchange| {
                    if !exchange.created {
                        // Spóźnione `response.done` po anulowaniu nie może ruszyć nowej wymiany.
                        return true;
                    }
                    match (&exchange.response_id, &id) {
                        (Some(current), Some(done)) => current != done,
                        _ => false,
                    }
                });
                if !stale && self.exchange.is_some() {
                    self.exchange = None;
                }
            }
            Incoming::Error(code) => {
                if code.as_deref() == Some("content_filter") {
                    if let Some(exchange) = self.exchange.take()
                        && !exchange.discarded
                    {
                        self.count_dropped(exchange.samples16k);
                    }
                    // Nie czekamy, aż usługa sama zamknie rozmowę: po filtrze i tak ją kończy.
                    drop(self.live.take());
                    self.attempts = 0;
                    self.next_attempt = Some(now);
                    self.notify_outage(EngineError::Unavailable(CONTENT_FILTER_MESSAGE.to_owned()));
                } else if let Some(exchange) = self.exchange.as_mut() {
                    exchange.last_activity = now;
                }
            }
        }
    }

    fn poll_connector(&mut self) {
        let Some(receiver) = self.connector.as_ref() else {
            return;
        };
        let outcome = match receiver.try_recv() {
            Ok(outcome) => outcome,
            Err(TryRecvError::Empty) => return,
            Err(TryRecvError::Disconnected) => {
                Err(gemini_socket::temporary(OPENROUTER_CONNECTION_LOST))
            }
        };
        self.connector = None;
        match outcome {
            Ok(session) => self.session_ready(session),
            Err(Failure::Permanent(error)) => self.reject(error),
            Err(Failure::Temporary(error)) => self.connect_failed(error),
            Err(Failure::Stopped) => {}
        }
    }

    fn session_ready(&mut self, session: Session) {
        self.connector_renewal = false;
        self.next_attempt = None;
        self.attempts = 0;
        self.key_ok = true;
        // Nowa sesja jest już otwarta: dopiero teraz zamykamy starą.
        let old = self.live.replace(session);
        drop(old);
        if self.outage.take().is_some_and(|outage| outage.notified) {
            self.deliver(TranslateEvent::Connected);
        }
    }

    fn start_connector(&mut self, renewal: bool) {
        let (outcome_tx, outcome_rx) = mpsc::channel();
        let config = Arc::clone(&self.config);
        let shared = Arc::clone(&self.shared);
        thread::spawn(move || {
            let outcome = connect_session(&config, &shared);
            let _ = outcome_tx.send(outcome);
        });
        self.connector = Some(outcome_rx);
        self.connector_renewal = renewal;
    }

    fn notify_outage(&mut self, error: EngineError) {
        let should_notify = match self.outage.as_mut() {
            Some(outage) => {
                if outage.notified {
                    false
                } else {
                    outage.notified = true;
                    true
                }
            }
            None => {
                self.outage = Some(Outage { notified: true });
                true
            }
        };
        if should_notify {
            self.deliver(TranslateEvent::Unavailable(error));
        }
    }

    fn handle_failure(&mut self, failure: Failure) {
        match failure {
            Failure::Stopped => {}
            Failure::Permanent(error) => self.reject(error),
            Failure::Temporary(error) => self.live_lost(error),
        }
    }

    /// Nieoczekiwane zerwanie żywej sesji: ewentualny segment bez audio wraca raz do kolejki.
    fn live_lost(&mut self, error: EngineError) {
        self.key_ok = false;
        let now = Instant::now();
        if let Some(exchange) = self.exchange.take() {
            let fresh = now.duration_since(exchange.born) < self.config.knobs.stale_input;
            if !exchange.audio_started && !exchange.resent && fresh && !exchange.discarded {
                self.queue.push_front(QueuedSegment {
                    audio: exchange.audio,
                    born: exchange.born,
                    samples16k: exchange.samples16k,
                    resent: true,
                });
            } else if !exchange.discarded {
                self.count_dropped(exchange.samples16k);
            }
        }
        self.attempts = self.attempts.saturating_add(1);
        self.next_attempt = Some(now + self.retry_delay(self.attempts));
        self.connector_renewal = false;
        self.notify_outage(localize_error(error));
    }

    fn connect_failed(&mut self, error: EngineError) {
        let was_renewal = self.connector_renewal;
        self.connector_renewal = false;
        self.attempts = self.attempts.saturating_add(1);
        self.next_attempt = Some(Instant::now() + self.retry_delay(self.attempts));
        if was_renewal && self.live.is_some() {
            // Stara sesja nadal żyje: ponawiamy odnowienie bez zgłaszania przerwy.
            return;
        }
        self.notify_outage(localize_error(error));
    }

    fn reject(&mut self, error: EngineError) {
        self.live = None;
        if let Some(exchange) = self.exchange.take()
            && !exchange.discarded
        {
            self.count_dropped(exchange.samples16k);
        }
        while let Some(segment) = self.queue.pop_front() {
            self.count_dropped(segment.samples16k);
        }
        self.deliver(TranslateEvent::Rejected(error));
        self.terminal = true;
        self.shared.stop();
    }

    fn run_timers(&mut self, now: Instant) {
        self.expire_queue(now);
        self.check_exchange(now);
        if self.terminal || self.connector.is_some() {
            return;
        }
        if self.live.is_none() {
            if self.next_attempt.is_none_or(|at| now >= at) {
                self.start_connector(false);
            }
            return;
        }
        let due = self.next_attempt.is_none_or(|at| now >= at);
        let renewal_due = self.live.as_ref().is_some_and(|session| {
            now.duration_since(session.started) >= self.config.knobs.session_limit
        });
        if renewal_due && self.exchange.is_none() && due {
            self.start_connector(true);
        }
    }

    fn check_exchange(&mut self, now: Instant) {
        let action = match self.exchange.as_ref() {
            None => ExchangeAction::None,
            Some(exchange) if !exchange.created => {
                if now.duration_since(exchange.last_activity)
                    >= self.config.knobs.response_start_timeout
                {
                    if exchange.retries < MAX_CREATE_RETRIES {
                        ExchangeAction::RetryCreate
                    } else {
                        ExchangeAction::DropSegment
                    }
                } else {
                    ExchangeAction::None
                }
            }
            Some(exchange) => {
                if now.duration_since(exchange.last_activity)
                    >= self.config.knobs.response_idle_timeout
                {
                    ExchangeAction::Cancel
                } else {
                    ExchangeAction::None
                }
            }
        };
        match action {
            ExchangeAction::None => {}
            ExchangeAction::DropSegment => {
                if let Some(exchange) = self.exchange.take()
                    && !exchange.discarded
                {
                    self.count_dropped(exchange.samples16k);
                }
            }
            ExchangeAction::RetryCreate => {
                self.send_on_live(
                    response_create_message(),
                    Some(Mutation::RetriedCreate),
                    now,
                );
            }
            ExchangeAction::Cancel => {
                self.send_on_live(cancel_message(), Some(Mutation::Canceled), now);
            }
        }
    }

    fn send_on_live(&mut self, message: String, mutation: Option<Mutation>, now: Instant) {
        let Some(mut session) = self.live.take() else {
            return;
        };
        match session.ws.send(Message::text(message)) {
            Ok(()) => {
                self.live = Some(session);
                match mutation {
                    Some(Mutation::RetriedCreate) => {
                        if let Some(exchange) = self.exchange.as_mut() {
                            exchange.retries = exchange.retries.saturating_add(1);
                            exchange.last_activity = now;
                        }
                    }
                    Some(Mutation::Canceled) => {
                        // Po wysłaniu `response.cancel` idziemy dalej; spóźnione `response.done`
                        // starej odpowiedzi jest ignorowane.
                        self.exchange = None;
                    }
                    None => {}
                }
            }
            Err(err) => {
                drop(session);
                self.handle_failure(io_failure(&err));
            }
        }
    }

    /// Wysyła następny segment, gdy sesja jest gotowa i nic nie jest w toku.
    fn drive(&mut self, now: Instant) {
        if self.terminal || self.connector.is_some() || self.exchange.is_some() {
            return;
        }
        self.expire_queue(now);
        let Some(segment) = self.queue.pop_front() else {
            return;
        };
        let Some(mut session) = self.live.take() else {
            self.queue.push_front(segment);
            return;
        };
        let mut failure = None;
        for chunk in segment.audio.chunks(AUDIO_CHUNK_SAMPLES) {
            if let Err(err) = session.ws.send(Message::text(append_message(chunk))) {
                failure = Some(io_failure(&err));
                break;
            }
        }
        if failure.is_none()
            && let Err(err) = session.ws.send(Message::text(commit_message()))
        {
            failure = Some(io_failure(&err));
        }
        if failure.is_none()
            && let Err(err) = session.ws.send(Message::text(response_create_message()))
        {
            failure = Some(io_failure(&err));
        }
        self.live = Some(session);
        self.exchange = Some(Exchange::from_segment(segment, Instant::now()));
        if let Some(failure) = failure {
            if let Some(session) = self.live.take() {
                drop(session);
            }
            self.handle_failure(failure);
        }
    }
}

enum ExchangeAction {
    None,
    RetryCreate,
    DropSegment,
    Cancel,
}

#[derive(Clone, Copy)]
enum Mutation {
    RetriedCreate,
    Canceled,
}

fn localize_error(error: EngineError) -> EngineError {
    match error {
        EngineError::Unavailable(message) if message == gemini_socket::CONNECTION_LOST => {
            EngineError::Unavailable(OPENROUTER_CONNECTION_LOST.to_owned())
        }
        other => other,
    }
}

fn parse_event(bytes: &[u8]) -> Option<Incoming> {
    let value = serde_json::from_slice::<Value>(bytes).ok()?;
    let kind = value.get("type").and_then(Value::as_str)?;
    match kind {
        "response.created" => Some(Incoming::Created(
            value
                .pointer("/response/id")
                .and_then(Value::as_str)
                .map(str::to_owned),
        )),
        "response.output_audio.delta" => {
            let delta = value.get("delta").and_then(Value::as_str)?;
            Some(Incoming::Audio(decode_pcm16_base64(delta)))
        }
        "response.output_audio_transcript.done" => {
            let text = value
                .get("transcript")
                .and_then(Value::as_str)
                .filter(|text| !text.trim().is_empty())?;
            Some(Incoming::Transcript(text.to_owned()))
        }
        "response.done" => Some(Incoming::Done(
            value
                .pointer("/response/id")
                .and_then(Value::as_str)
                .map(str::to_owned),
        )),
        "error" => Some(Incoming::Error(
            value
                .pointer("/error/code")
                .or_else(|| value.get("code"))
                .and_then(Value::as_str)
                .map(str::to_owned),
        )),
        _ => None,
    }
}

/// PCM16 LE mono 24 kHz z base64; uszkodzone dane dają pustą próbkę.
fn decode_pcm16_base64(data: &str) -> Vec<f32> {
    let Ok(bytes) = base64_decode(data) else {
        return Vec::new();
    };
    let (pairs, rest) = bytes.as_chunks::<2>();
    if !rest.is_empty() {
        return Vec::new();
    }
    pairs
        .iter()
        .map(|pair| f32::from(i16::from_le_bytes(*pair)) / 32768.0)
        .collect()
}

fn is_session_updated(bytes: &[u8]) -> bool {
    let Ok(value) = serde_json::from_slice::<Value>(bytes) else {
        return false;
    };
    value.get("type").and_then(Value::as_str) == Some("session.updated")
}

fn session_update_message(config: &OpenRouterSpeechConfig) -> Value {
    json!({
        "type": "session.update",
        "session": {
            "type": "realtime",
            "instructions": config.instructions,
            "output_modalities": ["audio"],
            "audio": {
                "input": {
                    "format": {"type": "audio/pcm", "rate": OUTPUT_RATE},
                    "turn_detection": null
                },
                "output": {"format": {"type": "audio/pcm", "rate": OUTPUT_RATE}}
            }
        }
    })
}

fn append_message(samples: &[f32]) -> String {
    let audio = base64_encode(&linear16_le(samples));
    json!({"type": "input_audio_buffer.append", "audio": audio}).to_string()
}

fn commit_message() -> String {
    json!({"type": "input_audio_buffer.commit"}).to_string()
}

fn response_create_message() -> String {
    json!({"type": "response.create"}).to_string()
}

fn cancel_message() -> String {
    json!({"type": "response.cancel"}).to_string()
}

fn send_update_and_wait(
    ws: &mut Ws,
    update: &Value,
    deadline: Instant,
    shared: &Shared,
) -> Result<(), Failure> {
    ws.send(Message::text(update.to_string()))
        .map_err(|err| io_failure(&err))?;
    loop {
        if shared.is_stopping() {
            return Err(Failure::Stopped);
        }
        gemini_socket::time_left(deadline)?;
        match read_frame(ws, CloseRule::OpenRouter { key_ok: false }) {
            Some(Ok(Frame::Data(bytes))) => {
                if is_session_updated(&bytes) {
                    return Ok(());
                }
            }
            Some(Ok(Frame::Pong(_))) => {}
            Some(Err(failure)) => return Err(failure),
            None => {}
        }
    }
}

/// Pełne nawiązanie sesji w terminie `connect_timeout`: TCP, TLS, WebSocket, `session.update`.
fn connect_session(
    config: &OpenRouterSpeechConfig,
    shared: &Arc<Shared>,
) -> Result<Session, Failure> {
    let deadline = Instant::now() + config.knobs.connect_timeout;
    let endpoint = if config.knobs.endpoint.contains('?') {
        config.knobs.endpoint.clone()
    } else {
        format!(
            "{}?model={}",
            config.knobs.endpoint,
            percent_encode(&config.model)
        )
    };
    let mut ws = connect(
        &endpoint,
        &config.api_key,
        Auth::OpenRouter,
        deadline,
        shared,
        config.knobs.write_timeout,
    )?;
    send_update_and_wait(&mut ws, &session_update_message(config), deadline, shared)?;
    clear_deadline(&mut ws);
    Ok(Session {
        ws,
        started: Instant::now(),
    })
}
