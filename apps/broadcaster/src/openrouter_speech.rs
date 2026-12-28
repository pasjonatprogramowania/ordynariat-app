//! Tłumaczenie mowa na mowę przez OpenRouter Realtime (ADR-0129, #672).
//!
//! Klient prowadzi sesję WebSocket na własnym wątku: `push` tylko przekazuje próbki
//! kanałem, a `poll` zbiera gotowe zdarzenia, więc pipeline nigdy nie czeka na sieć.
//! Koniec wypowiedzi wyznacza lokalny VAD (maks. 9 s mowy, 300 ms ciszy), a do usługi
//! idzie tylko dźwięk segmentów mowy (PCM16 24 kHz po liniowym resamplingu z 16 kHz).
//! Resampler startuje od nowa po pauzie, a stan zachowuje tylko przy twardym cięciu
//! długiej wypowiedzi. Naraz trwa jedna odpowiedź; zdarzenia ze starymi numerami
//! zakończonych odpowiedzi są ignorowane. Kolejne segmenty czekają w kolejce, a starsze
//! niż 15 s są liczone jako utracone wejście. `response.create` nie jest ponawiane na
//! tej samej sesji: gdy w czasie `response_start_timeout` nie przyjdzie `response.created`,
//! sesja jest zamykana i od razu otwierana od nowa, a segment (jeśli nie był jeszcze
//! ponowiony i nie porzucony) idzie na nowej sesji tylko raz; kolejna taka strata
//! liczy segment jako utracony i wraca z rosnącym odstępem. Odnawianie sesji ma własny
//! licznik i odstęp (`retry_min` do `retry_max`), niezależny od prób połączenia po
//! zerwaniu; nieudane odnowienie nie pokazuje błędu, dopóki żyje stara sesja, a stare
//! segmenty dalej są na niej tłumaczone. Nowa sesja zastępuje starą dopiero, gdy nie
//! trwa wymiana; jeśli żywa sesja zginie w trakcie odnawiania, wynik odnawiania służy
//! jako ponowne połączenie. Segment kończy się dokładnie raz: jako przetłumaczony,
//! policzony jako utracony albo wycofany przez `discard_pending`. Odpowiedź bez audio,
//! nieudana, anulowana po bezczynności lub obcięta przez filtr treści jest liczona jako
//! utracona (także z częściowym audio); anulowanie po bezczynności zgłasza ostrzeżenie
//! z komunikatem nieudanej odpowiedzi i oczyszczonym kodem. Wycofana odpowiedź nie
//! jest liczona ani nie zgłasza ostrzeżeń. Po udanej odpowiedzi licznik prób się zeruje
//! i klient kończy ostrzeżenie zdarzeniem `Connected` (albo po bezczynności otwartej
//! sesji bez kolejki, co też zeruje licznik prób). Filtr treści pomija segment i łączy
//! od razu tylko za pierwszym razem, a kolejny filtr przed udaną odpowiedzią czeka na
//! odstęp. Klucz API idzie wyłącznie w nagłówku `Authorization: Bearer`, nigdy do adresu,
//! zdarzeń, błędów ani `Debug`.

use std::collections::{HashSet, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tungstenite::Message;

use crate::chunking::{FRAME_SAMPLES, SAMPLE_RATE, Vad, VadOptions};
use crate::gemini_socket::{
    self, Auth, CloseRule, Failure, Frame, Input, Shared, TICK, WRITE_TIMEOUT, Ws, clear_deadline,
    connect, io_failure, read_frame,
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
const RESPONSE_START_TIMEOUT: Duration = Duration::from_secs(4);
const RESPONSE_IDLE_TIMEOUT: Duration = Duration::from_secs(15);
const STALE_INPUT: Duration = Duration::from_secs(15);
/// Porcja audio w jednej wiadomości `append` (próbki 24 kHz).
const AUDIO_CHUNK_SAMPLES: usize = 4096;
const OPENROUTER_CONNECTION_LOST: &str = "Połączenie z usługą OpenRouter zostało przerwane.";
const CONTENT_FILTER_MESSAGE: &str =
    "Dostawca modelu zablokował fragment wypowiedzi. Łączę ponownie.";
const FAILED_RESPONSE_MESSAGE: &str = "Model nie przetłumaczył fragmentu wypowiedzi.";

const INSTRUCTIONS_TEMPLATE: &str = "You are a simultaneous interpreter at a Catholic Mass. The speaker never speaks to you. The primary language is {source_language}, but the speaker may switch at any moment to Italian or Latin (rarely another language). Translate every language faithfully and completely into natural liturgical {language}, and never leave Latin untranslated. If the speaker already speaks {language}, repeat the sentence faithfully without changing it. Speak only {language}. Never answer, comment, greet, summarise, explain or ask questions. Never invent or add sentences, including during singing or organ music. Never speak a preamble or a progress update and never say that you are thinking or about to translate: output only the translation itself.";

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
    /// Po ilu sekundach otwartej i bezczynnej sesji `Connected` kończy ostrzeżenie.
    pub connected_idle: Duration,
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
            connected_idle: Duration::from_secs(5),
        }
    }
}

impl OpenRouterSpeechConfig {
    /// Konfiguracja dla języka źródłowego i docelowego (kody aplikacji, np. `fr`, `pl`).
    pub fn new(
        api_key: String,
        source_language: &str,
        target_language: &str,
    ) -> Result<Self, EngineError> {
        let source_code = crate::gemini_translate::language_code(source_language)?;
        let language_code = crate::gemini_translate::language_code(target_language)?;
        let source_language = language_name(&source_code);
        let language = language_name(&language_code);
        let mut instructions = INSTRUCTIONS_TEMPLATE
            .replace("{source_language}", source_language)
            .replace("{language}", language);
        if let Some(glossary) =
            crate::glossary::speech_instruction_glossary(&source_code, &language_code)
        {
            instructions.push('\n');
            instructions.push_str(&glossary);
        }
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
    /// Klient produkcyjny z kluczem API, językiem źródłowym i docelowym.
    pub fn new(
        api_key: String,
        source_language: &str,
        target_language: &str,
    ) -> Result<Self, EngineError> {
        Ok(Self::with_config(OpenRouterSpeechConfig::new(
            api_key,
            source_language,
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
    last_activity: Instant,
    discarded: bool,
    error_code: Option<String>,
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
            last_activity: now,
            discarded: false,
            error_code: None,
        }
    }
}

/// Stan przerwy w połączeniu; ponowne ostrzeżenie wychodzi tylko przy innej treści.
struct Outage {
    error: EngineError,
    since: Instant,
}

/// Podsumowanie `response.done` z usługi.
struct ResponseEnd {
    id: Option<String>,
    status: Option<String>,
    reason: Option<String>,
    error_code: Option<String>,
    kind: Option<String>,
}

/// Zdarzenie z serwera, które wpływa na stan klienta.
enum Incoming {
    Created(Option<String>),
    Audio(Option<String>, Vec<f32>),
    Transcript(Option<String>, String),
    Done(ResponseEnd),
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
    resampler_continuation: bool,
    queue: VecDeque<QueuedSegment>,
    exchange: Option<Exchange>,
    finished: HashSet<String>,
    /// Element odpowiedzi, który jest wtrąceniem modelu, a nie tłumaczeniem.
    commentary_item: Option<String>,
    live: Option<Session>,
    connector: Option<Receiver<Result<Session, Failure>>>,
    connector_renewal: bool,
    renewal_attempts: u32,
    renewal_next: Option<Instant>,
    pending_renewal: Option<Session>,
    next_attempt: Option<Instant>,
    attempts: u32,
    filtered_since_completed: bool,
    outage: Option<Outage>,
    key_ok: bool,
    terminal: bool,
}

/// Parametry detektora mowy dla trybu OpenRouter Speech (wspólne z testem mikrofonu).
pub fn vad_options() -> VadOptions {
    VadOptions {
        max_segment_ms: 9000,
        silence_hold_ms: 300,
        ..VadOptions::default()
    }
}

impl Worker {
    fn new(
        config: Arc<OpenRouterSpeechConfig>,
        shared: Arc<Shared>,
        output: Arc<Mutex<Output>>,
        dropped_input: Arc<AtomicU64>,
    ) -> Self {
        let vad = Vad::new(vad_options());
        Self {
            config,
            shared,
            output,
            dropped_input,
            vad,
            frame_buf: Vec::new(),
            resampler: Resampler::new(),
            resampler_continuation: false,
            queue: VecDeque::new(),
            exchange: None,
            finished: HashSet::new(),
            commentary_item: None,
            live: None,
            connector: None,
            connector_renewal: false,
            renewal_attempts: 0,
            renewal_next: None,
            pending_renewal: None,
            next_attempt: Some(Instant::now()),
            attempts: 0,
            filtered_since_completed: false,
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
            Input::EndUtterance => {}
        }
    }

    fn accept_audio(&mut self, pcm: Vec<f32>) {
        self.frame_buf.extend(pcm);
        let now = Instant::now();
        while self.frame_buf.len() >= FRAME_SAMPLES {
            let frame: Vec<f32> = self.frame_buf.drain(..FRAME_SAMPLES).collect();
            let segments = self.vad.push_frame(&frame);
            if segments.is_empty() {
                continue;
            }
            // Twarde cięcie czyści pre-roll; zwykły koniec wypowiedzi zostawia w nim ogon.
            let forced_cut = self.vad.pre_roll_frames() == 0;
            for segment in segments {
                if !self.resampler_continuation {
                    self.resampler.reset();
                }
                let audio = self.resampler.process(&segment);
                self.resampler_continuation = forced_cut;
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
        self.resampler_continuation = false;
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
        let shifts = attempts.saturating_sub(1).min(31);
        let factor = 1u32 << shifts;
        self.config
            .knobs
            .retry_min
            .saturating_mul(factor)
            .min(self.config.knobs.retry_max)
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

    fn event_matches_exchange(&self, id: Option<&str>) -> bool {
        let Some(exchange) = self.exchange.as_ref() else {
            return false;
        };
        let Some(id) = id else {
            return true;
        };
        if self.finished.contains(id) {
            return false;
        }
        exchange
            .response_id
            .as_deref()
            .is_none_or(|current| current == id)
    }

    /// Model potrafi powiedzieć od siebie np. „daj mi chwilę”. Usługa zapowiada taki element
    /// fazą `commentary` przed jego dźwiękiem, więc pomijamy go w całości.
    fn is_commentary(&mut self, value: &Value) -> bool {
        if value.pointer("/item/phase").and_then(Value::as_str) == Some("commentary") {
            self.commentary_item = value
                .pointer("/item/id")
                .and_then(Value::as_str)
                .map(str::to_owned);
            return true;
        }
        let item = value.get("item_id").and_then(Value::as_str);
        item.is_some() && item == self.commentary_item.as_deref()
    }

    fn handle_incoming(&mut self, bytes: &[u8]) {
        let Ok(value) = serde_json::from_slice::<Value>(bytes) else {
            return;
        };
        let now = Instant::now();
        if self.is_commentary(&value) {
            if let Some(exchange) = self.exchange.as_mut() {
                exchange.last_activity = now;
            }
            return;
        }
        let Some(event) = parse_event(&value) else {
            return;
        };
        match event {
            Incoming::Created(id) => {
                if id.as_deref().is_some_and(|id| self.finished.contains(id)) {
                    return;
                }
                let Some(exchange) = self.exchange.as_mut() else {
                    return;
                };
                if exchange.created {
                    return;
                }
                exchange.created = true;
                exchange.response_id = id;
                exchange.last_activity = now;
            }
            Incoming::Audio(id, samples) => {
                if !self.event_matches_exchange(id.as_deref()) {
                    return;
                }
                let Some(exchange) = self.exchange.as_mut() else {
                    return;
                };
                exchange.last_activity = now;
                if !samples.is_empty() {
                    exchange.audio_started = true;
                    self.deliver(TranslateEvent::Audio(samples));
                }
            }
            Incoming::Transcript(id, text) => {
                if !self.event_matches_exchange(id.as_deref()) {
                    return;
                }
                let Some(exchange) = self.exchange.as_mut() else {
                    return;
                };
                exchange.last_activity = now;
                self.deliver(TranslateEvent::OutputText(text));
            }
            Incoming::Done(done) => self.handle_done(done, now),
            Incoming::Error(code) => {
                if code.as_deref() == Some("content_filter") {
                    if let Some(exchange) = self.exchange.take() {
                        if let Some(id) = exchange.response_id {
                            self.finished.insert(id);
                        }
                        if !exchange.discarded {
                            self.count_dropped(exchange.samples16k);
                        }
                    }
                    self.reset_after_content_filter(now);
                } else if let Some(exchange) = self.exchange.as_mut() {
                    exchange.last_activity = now;
                    if let Some(code) = sanitize_code(code.as_deref()) {
                        exchange.error_code = Some(code);
                    }
                }
            }
        }
    }

    fn handle_done(&mut self, done: ResponseEnd, now: Instant) {
        let ResponseEnd {
            id,
            status,
            reason,
            error_code,
            kind,
        } = done;
        let Some(exchange) = self.exchange.as_ref() else {
            return;
        };
        if !exchange.created {
            return;
        }
        if id.as_deref().is_some_and(|id| self.finished.contains(id)) {
            return;
        }
        if let (Some(current), Some(done_id)) = (exchange.response_id.as_deref(), id.as_deref())
            && current != done_id
        {
            return;
        }
        let current_id = exchange.response_id.clone();
        let Some(exchange) = self.exchange.take() else {
            return;
        };
        if let Some(id) = current_id {
            self.finished.insert(id);
        }
        if let Some(id) = id {
            self.finished.insert(id);
        }
        match status.as_deref() {
            None | Some("completed") => {
                if !exchange.discarded && !exchange.audio_started {
                    self.count_dropped(exchange.samples16k);
                    return;
                }
                self.attempts = 0;
                self.filtered_since_completed = false;
                if self.outage.take().is_some() {
                    self.deliver(TranslateEvent::Connected);
                }
            }
            Some("cancelled") if exchange.discarded => {}
            _ => {
                if exchange.discarded {
                    return;
                }
                let filter = [reason.as_deref(), error_code.as_deref(), kind.as_deref()]
                    .into_iter()
                    .flatten()
                    .any(|value| value == "content_filter");
                self.count_dropped(exchange.samples16k);
                if filter {
                    self.reset_after_content_filter(now);
                } else {
                    let code = sanitize_code(error_code.as_deref())
                        .or_else(|| sanitize_code(reason.as_deref()));
                    self.notify_outage(EngineError::Unavailable(failure_message(code.as_deref())));
                }
            }
        }
    }

    fn reset_after_content_filter(&mut self, now: Instant) {
        // Nie czekamy, aż usługa sama zamknie rozmowę: po filtrze i tak ją kończy.
        drop(self.live.take());
        self.connector_renewal = false;
        self.attempts = self.attempts.saturating_add(1);
        let delay = if self.filtered_since_completed {
            self.retry_delay(self.attempts)
        } else {
            Duration::ZERO
        };
        self.filtered_since_completed = true;
        self.next_attempt = Some(now + delay);
        self.notify_outage(EngineError::Unavailable(CONTENT_FILTER_MESSAGE.to_owned()));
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
        let was_renewal = self.connector_renewal && self.live.is_some();
        self.connector_renewal = false;
        match outcome {
            Ok(session) => self.session_ready(session),
            Err(Failure::Permanent(error)) => {
                if was_renewal {
                    self.renewal_failed();
                } else {
                    self.reject(error);
                }
            }
            Err(Failure::Temporary(error)) => {
                if was_renewal {
                    self.renewal_failed();
                } else {
                    self.connect_failed(error);
                }
            }
            Err(Failure::Stopped) => {}
        }
    }

    fn renewal_failed(&mut self) {
        self.renewal_attempts = self.renewal_attempts.saturating_add(1);
        let delay = self.retry_delay(self.renewal_attempts);
        self.renewal_next = Some(Instant::now() + delay);
    }

    fn session_ready(&mut self, session: Session) {
        self.connector_renewal = false;
        self.next_attempt = None;
        self.key_ok = true;
        self.renewal_attempts = 0;
        self.renewal_next = None;
        if self.live.is_some() && self.exchange.is_some() {
            self.pending_renewal = Some(session);
            return;
        }
        if let Some(old) = self.live.replace(session) {
            drop(old);
        }
        if let Some(pending) = self.pending_renewal.take() {
            drop(pending);
        }
    }

    fn apply_pending_renewal(&mut self) {
        if self.exchange.is_some() && self.live.is_some() {
            return;
        }
        let Some(session) = self.pending_renewal.take() else {
            return;
        };
        if let Some(old) = self.live.replace(session) {
            drop(old);
        }
        self.next_attempt = None;
    }

    fn start_connector(&mut self, renewal: bool) {
        let (outcome_tx, outcome_rx) = mpsc::channel();
        let config = Arc::clone(&self.config);
        let shared = Arc::clone(&self.shared);
        let key_ok = self.key_ok;
        thread::spawn(move || {
            let outcome = connect_session(&config, &shared, key_ok);
            let _ = outcome_tx.send(outcome);
        });
        self.connector = Some(outcome_rx);
        self.connector_renewal = renewal;
    }

    fn notify_outage(&mut self, error: EngineError) {
        let should_notify = self
            .outage
            .as_ref()
            .is_none_or(|outage| outage.error != error);
        if should_notify {
            self.deliver(TranslateEvent::Unavailable(error.clone()));
        }
        // Każda kolejna awaria liczy spokój od nowa, więc `Connected` nie miga między nimi.
        self.outage = Some(Outage {
            error,
            since: Instant::now(),
        });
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
        let now = Instant::now();
        let mut code = None;
        if let Some(exchange) = self.exchange.take() {
            code = exchange.error_code;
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
        self.notify_outage(append_code(localize_error(error), code.as_deref()));
    }

    fn connect_failed(&mut self, error: EngineError) {
        self.attempts = self.attempts.saturating_add(1);
        self.next_attempt = Some(Instant::now() + self.retry_delay(self.attempts));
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
        self.check_idle_connected(now);
        self.apply_pending_renewal();
        if self.terminal || self.connector.is_some() {
            return;
        }
        if self.live.is_none() {
            if self.next_attempt.is_none_or(|at| now >= at) {
                self.start_connector(false);
            }
            return;
        }
        let renewal_due = self.live.as_ref().is_some_and(|session| {
            now.duration_since(session.started) >= self.config.knobs.session_limit
        }) && self.exchange.is_none()
            && self.renewal_next.is_none_or(|at| now >= at);
        if renewal_due {
            self.start_connector(true);
        }
    }

    fn check_idle_connected(&mut self, now: Instant) {
        let idle = self.config.knobs.connected_idle;
        let ready = self
            .live
            .as_ref()
            .is_some_and(|session| now.duration_since(session.started) >= idle)
            && self
                .outage
                .as_ref()
                .is_some_and(|outage| now.duration_since(outage.since) >= idle);
        if ready && self.exchange.is_none() && self.queue.is_empty() {
            self.outage = None;
            self.attempts = 0;
            self.deliver(TranslateEvent::Connected);
        }
    }

    fn check_exchange(&mut self, now: Instant) {
        let action = match self.exchange.as_ref() {
            None => ExchangeAction::None,
            Some(exchange) if !exchange.created => {
                let timed_out = now.duration_since(exchange.last_activity)
                    >= self.config.knobs.response_start_timeout;
                if exchange.discarded {
                    if timed_out {
                        ExchangeAction::ResetDiscarded
                    } else {
                        ExchangeAction::None
                    }
                } else if timed_out {
                    let fresh = now.duration_since(exchange.born) < self.config.knobs.stale_input;
                    if !exchange.resent && !exchange.audio_started && fresh {
                        ExchangeAction::ResendCreate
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
            ExchangeAction::ResetDiscarded => {
                self.exchange = None;
                self.reset_session(now);
            }
            ExchangeAction::ResendCreate => {
                if let Some(exchange) = self.exchange.take() {
                    self.queue.push_front(QueuedSegment {
                        audio: exchange.audio,
                        born: exchange.born,
                        samples16k: exchange.samples16k,
                        resent: true,
                    });
                    self.reset_session(now);
                    self.notify_outage(EngineError::Unavailable(failure_message(
                        exchange.error_code.as_deref(),
                    )));
                }
            }
            ExchangeAction::DropSegment => {
                if let Some(exchange) = self.exchange.take() {
                    if !exchange.discarded {
                        self.count_dropped(exchange.samples16k);
                    }
                    drop(self.live.take());
                    self.connector_renewal = false;
                    self.attempts = self.attempts.saturating_add(1);
                    self.next_attempt = Some(now + self.retry_delay(self.attempts));
                    if !exchange.discarded {
                        self.notify_outage(EngineError::Unavailable(failure_message(
                            exchange.error_code.as_deref(),
                        )));
                    }
                }
            }
            ExchangeAction::Cancel => {
                self.send_on_live(cancel_message(), true);
            }
        }
    }

    fn reset_session(&mut self, now: Instant) {
        drop(self.live.take());
        self.connector_renewal = false;
        self.next_attempt = Some(now);
    }

    fn send_on_live(&mut self, message: String, cancel: bool) {
        let Some(mut session) = self.live.take() else {
            return;
        };
        match session.ws.send(Message::text(message)) {
            Ok(()) => {
                self.live = Some(session);
                if cancel && let Some(exchange) = self.exchange.take() {
                    // Po wysłaniu `response.cancel` idziemy dalej; spóźnione `response.done`
                    // starej odpowiedzi jest ignorowane.
                    if let Some(id) = exchange.response_id {
                        self.finished.insert(id);
                    }
                    if !exchange.discarded {
                        self.count_dropped(exchange.samples16k);
                        self.notify_outage(EngineError::Unavailable(failure_message(
                            exchange.error_code.as_deref(),
                        )));
                    }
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
        if self.terminal || self.exchange.is_some() || self.live.is_none() {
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
    ResendCreate,
    DropSegment,
    ResetDiscarded,
    Cancel,
}

fn localize_error(error: EngineError) -> EngineError {
    match error {
        EngineError::Unavailable(message) if message == gemini_socket::CONNECTION_LOST => {
            EngineError::Unavailable(OPENROUTER_CONNECTION_LOST.to_owned())
        }
        other => other,
    }
}

fn sanitize_code(code: Option<&str>) -> Option<String> {
    code.filter(|code| {
        !code.is_empty()
            && code.len() <= 40
            && code
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
    })
    .map(str::to_owned)
}

fn failure_message(code: Option<&str>) -> String {
    match sanitize_code(code) {
        Some(code) => format!("{FAILED_RESPONSE_MESSAGE} ({code})"),
        None => FAILED_RESPONSE_MESSAGE.to_owned(),
    }
}

fn append_code(error: EngineError, code: Option<&str>) -> EngineError {
    match (error, sanitize_code(code)) {
        (EngineError::Unavailable(message), Some(code)) => {
            EngineError::Unavailable(format!("{message} ({code})"))
        }
        (other, _) => other,
    }
}

fn parse_event(value: &Value) -> Option<Incoming> {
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
            let response_id = value
                .get("response_id")
                .and_then(Value::as_str)
                .map(str::to_owned);
            Some(Incoming::Audio(response_id, decode_pcm16_base64(delta)))
        }
        "response.output_audio_transcript.done" => {
            let text = value
                .get("transcript")
                .and_then(Value::as_str)
                .filter(|text| !text.trim().is_empty())?;
            let response_id = value
                .get("response_id")
                .and_then(Value::as_str)
                .map(str::to_owned);
            Some(Incoming::Transcript(response_id, text.to_owned()))
        }
        "response.done" => {
            let response = value.get("response");
            let details = response.and_then(|response| response.get("status_details"));
            Some(Incoming::Done(ResponseEnd {
                id: response
                    .and_then(|response| response.get("id"))
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                status: response
                    .and_then(|response| response.get("status"))
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                reason: details
                    .and_then(|details| details.get("reason"))
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                error_code: details
                    .and_then(|details| details.pointer("/error/code"))
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                kind: details
                    .and_then(|details| details.get("type"))
                    .and_then(Value::as_str)
                    .map(str::to_owned),
            }))
        }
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
    key_ok: bool,
) -> Result<(), Failure> {
    ws.send(Message::text(update.to_string()))
        .map_err(|err| io_failure(&err))?;
    loop {
        if shared.is_stopping() {
            return Err(Failure::Stopped);
        }
        gemini_socket::time_left(deadline)?;
        match read_frame(ws, CloseRule::OpenRouter { key_ok }) {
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
    key_ok: bool,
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
    send_update_and_wait(
        &mut ws,
        &session_update_message(config),
        deadline,
        shared,
        key_ok,
    )?;
    clear_deadline(&mut ws);
    Ok(Session {
        ws,
        started: Instant::now(),
    })
}
