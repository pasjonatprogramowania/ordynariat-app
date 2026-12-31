//! Silnik transmisji na żywo (issue #661): źródło PCM → potok → wyjście.
//!
//! Wątek przechwytywania czyta źródło ([`PcmSource`]) i nigdy nie czeka na sieć:
//! - tryb głosu: porcje 200 ms idą do kolejki o stałej pojemności (przy
//!   przepełnieniu odpada najstarsza), a osobny wątek gra je [`VoicePipeline`];
//!   gdy wejście milczy, płynie cisza keep-alive tej samej długości;
//! - tryb maszynowy: ramki 1024 próbki → VAD → [`ParallelPipeline`], którego
//!   pacer wypuszcza ciszę keep-alive niezależnie od silników;
//! - tryb mowa na mowę: zobacz [`speech`].
//!
//! Migawka ([`LiveSnapshot`]) trzyma tylko ostatni tekst i tłumaczenie w pamięci;
//! nie są logowane ani pokazywane w `Debug`.

use crate::capture::CpalCapture;
use crate::chunking::{FRAME_SAMPLES, SAMPLE_RATE, Vad, VadOptions};
use crate::gemini_live::{StreamingStt, TranscriptEvent};
use crate::gemini_translate::LiveTranslator;
use crate::pacer::Pacer;
use crate::parallel::{ParallelPipeline, PauseControl};
use crate::pipeline::{Engines, Languages, Mode, Step};
use crate::session::{BroadcastGuard, BroadcastSlot};
use crate::session_log;
use crate::sink::{OUTPUT_SAMPLE_RATE, Sink, SinkError};
use crate::voice::{VoiceConfig, VoicePipeline};
use std::collections::VecDeque;
use std::fmt;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

mod speech;

/// Maksymalna porcja czytana ze źródła w jednym odczycie (200 ms przy 16 kHz).
const READ_SAMPLES: usize = 3200;
/// Odstęp odpytania źródła, gdy nic nie jest gotowe.
const POLL_INTERVAL: Duration = Duration::from_millis(5);
/// Długość porcji (w ms), w której licznik pominięć podaje zgubioną mowę.
const PORTION_MS: u64 = 100;
/// Pojemność kolejki wyjścia głosu (porcje 200 ms; ok. 10 s audio).
const VOICE_QUEUE_CHUNKS: usize = 48;
/// Po ilu kolejnych błędach silnika migawka pokazuje błąd.
const ENGINE_FAILURE_LIMIT: u32 = 3;
/// Pojemność kolejek równoległego potoku trybu maszynowego.
const MACHINE_QUEUE_CAPACITY: usize = 8;
/// Tyle od ostatniej zguby nadajnik uznajemy za nienadążający (ADR-0155).
const RECENT_DROP: Duration = Duration::from_secs(60);
/// Ile czekamy na otwarcie źródła audio, zanim uznamy, że mikrofon nie odpowiada.
pub const SOURCE_OPEN_TIMEOUT: Duration = Duration::from_secs(10);
/// Po jakim czasie bez próbek wejście uznajemy za milczące i ostrzegamy.
const INPUT_SILENCE_LIMIT: Duration = Duration::from_secs(2);
/// Ostrzeżenie o milczącym wejściu; znika z pierwszymi próbkami.
const INPUT_SILENCE_WARNING: &str = "Mikrofon nie przekazuje dźwięku. Sprawdź podłączenie.";
/// Ostrzeżenie, gdy transmisja czeka na powrót mikrofonu; znika z pierwszymi próbkami.
const DEVICE_WAIT_WARNING: &str = "Mikrofon odłączony. Podłącz go, transmisja czeka.";
/// Tak długo transmisja czeka na powrót mikrofonu, zanim skończy się błędem.
const DEVICE_WAIT_LIMIT: Duration = Duration::from_secs(10 * 60);
/// Przerwy przed kolejnymi próbami otwarcia utraconego mikrofonu; potem [`REOPEN_INTERVAL`].
const FIRST_REOPEN_DELAYS: [Duration; 3] = [
    Duration::from_millis(1500),
    Duration::from_secs(2),
    Duration::from_secs(4),
];
/// Dalsze przerwy między próbami.
const REOPEN_INTERVAL: Duration = Duration::from_secs(5);
/// Po jakim czasie trwającej wysyłki ostrzegamy o ponownym łączeniu.
const SEND_WARNING_AFTER: Duration = Duration::from_secs(3);
/// Ostrzeżenie o zerwanym połączeniu z serwerem nadawczym.
const SEND_WARNING: &str = "Brak połączenia z serwerem, próbuję połączyć ponownie.";
/// Ile audio zachowujemy na zapas przy utracie strumienia (ostatnie 20 s): utrata
/// zerwanego połączenia wychodzi na jaw po ok. 10 s (ping, brak odpowiedzi, ponowienie).
const KEPT_LIMIT_SAMPLES: usize = 20 * SAMPLE_RATE as usize;
/// Po tylu próbkach ciszy wysłanej w pauzie usługa zamknęła wypowiedź sprzed pauzy (3 s;
/// tekst końcowy przychodzi ok. 1,2 s po końcu mowy).
const PAUSE_ENDS_UTTERANCE_SAMPLES: usize = 3 * SAMPLE_RATE as usize;
/// Tekst, który przyszedł tak szybko po wznowieniu, uznajemy za mowę sprzed pauzy: w pomiarze
/// nowa mowa dawała pierwszy tekst po ok. 0,8 s od jej początku. To przybliżenie: przy pauzie
/// krótszej niż ok. 0,3 s słowo zaczęte tuż przed nią może jeszcze przejść.
const RESUME_TEXT_GUARD: Duration = Duration::from_millis(500);
/// Ostrzeżenie po przejściu na rozpoznawanie fragmentami.
const STREAMING_UNAVAILABLE_WARNING: &str =
    "Rozpoznawanie na żywo niedostępne. Działa rozpoznawanie fragmentami.";

/// Źródło próbek mono: 16 kHz do rozpoznawania i tłumaczenia mowy, a w trybie głosu
/// tłumacza [`OUTPUT_SAMPLE_RATE`], bo ten dźwięk idzie wprost do słuchacza.
///
/// `read` zwraca próbki już gotowe (pusta lista = na razie nic), a `error`
/// trwały błąd urządzenia. Źródło powstaje wewnątrz wątku przechwytywania, więc
/// nie musi być `Send` (strumień `cpal` jest przypisany do wątku, w którym
/// powstał).
pub trait PcmSource {
    /// Czyta najwyżej `max` gotowych próbek mono.
    fn read(&mut self, max: usize) -> Vec<f32>;
    /// Trwały błąd urządzenia (utrata urządzenia, zerwany strumień).
    fn error(&self) -> Option<String>;
    /// Czy po błędzie urządzenia można je otworzyć ponownie; bez tego błąd kończy transmisję.
    fn can_reopen(&self) -> bool {
        false
    }
    /// Otwiera ponownie to samo urządzenie, nigdy inne. Nie blokuje: pierwsze wywołanie zaczyna
    /// próbę, a następne pytają o jej wynik.
    fn reopen(&mut self) -> Reopen {
        Reopen::Failed
    }
    /// Oczyszcza próbki przed rozpoznawaniem mowy (ADR-0130); domyślnie nic nie zmienia.
    /// Zwraca sam głos, jeśli początek i koniec wypowiedzi ma wyznaczać co innego niż te próbki.
    fn clean(&mut self, _samples: &mut [f32]) -> Option<Vec<f32>> {
        None
    }
}

/// Stan próby ponownego otwarcia urządzenia ([`PcmSource::reopen`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reopen {
    /// Próba trwa.
    Pending,
    /// Urządzenie otwarte; [`PcmSource::error`] nie zgłasza już starego błędu.
    Opened,
    /// Próba nieudana; następne wywołanie zacznie nową.
    Failed,
}

impl PcmSource for CpalCapture {
    fn read(&mut self, max: usize) -> Vec<f32> {
        self.log_channel();
        self.log_overflow();
        self.buffer().drain_chunk(max)
    }

    fn error(&self) -> Option<String> {
        CpalCapture::error(self).map(|error| error.to_string())
    }

    fn can_reopen(&self) -> bool {
        true
    }

    fn reopen(&mut self) -> Reopen {
        CpalCapture::reopen(self)
    }
}

/// Tworzy klienta rozpoznawania strumieniowego. Klient łączy się od razu po utworzeniu,
/// więc powstaje dopiero po otwarciu mikrofonu: inaczej zawieszony mikrofon zostawiałby
/// płatną sesję bez nadawania.
pub type StreamingFactory = Box<dyn FnOnce() -> Box<dyn StreamingStt> + Send>;

/// Tworzy klienta tłumaczenia mowa na mowę; po otwarciu mikrofonu, jak [`StreamingFactory`].
pub type TranslatorFactory = Box<dyn FnOnce() -> Box<dyn LiveTranslator> + Send>;

/// Tryb transmisji na żywo.
pub enum LiveMode {
    /// Żywy głos tłumacza: mikrofon wprost do wyjścia.
    Voice(VoiceConfig),
    /// Tłumaczenie maszynowe: silniki i języki jak w [`crate::pipeline::Pipeline`].
    Machine {
        /// Silniki STT / MT / TTS.
        engines: Engines,
        /// Języki transmisji.
        languages: Languages,
        /// Strumieniowe rozpoznawanie mowy; `None` = tylko segmenty z VAD.
        streaming: Option<StreamingFactory>,
    },
    /// Tłumaczenie mowa na mowę jednym modelem (ADR-0124).
    Speech(TranslatorFactory),
}

/// Migawka stanu transmisji dla okna aplikacji.
///
/// Teksty są tylko w pamięci, najwyżej ostatni; `Debug` ich nie ujawnia.
#[derive(Clone, Default)]
pub struct LiveSnapshot {
    /// Poziom wejścia (RMS próbek 0..1).
    pub input_rms: f32,
    /// Ostatni rozpoznany tekst (tylko tryb maszynowy).
    pub last_text: Option<String>,
    /// Ostatnie tłumaczenie (tylko tryb maszynowy).
    pub last_translation: Option<String>,
    /// Od końca ostatniej wypowiedzi do pierwszego dźwięku jej tłumaczenia, w milisekundach.
    pub latency_ms: u64,
    /// Pominięte porcje / segmenty audio od początku transmisji.
    pub dropped: u64,
    /// Czy coś pominięto w ostatniej minucie.
    pub dropped_recently: bool,
    /// Błąd transmisji (urządzenie, wyjście, wielokrotna awaria silnika).
    pub error: Option<String>,
    /// Czy transmisja się zakończyła.
    pub finished: bool,
}

impl fmt::Debug for LiveSnapshot {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("LiveSnapshot")
            .field("input_rms", &self.input_rms)
            // Teksty nie trafiają do Debug: tylko informacja, że są.
            .field("last_text", &self.last_text.as_ref().map(|_| "[REDACTED]"))
            .field(
                "last_translation",
                &self.last_translation.as_ref().map(|_| "[REDACTED]"),
            )
            .field("latency_ms", &self.latency_ms)
            .field("dropped", &self.dropped)
            .field("dropped_recently", &self.dropped_recently)
            .field("error", &self.error)
            .field("finished", &self.finished)
            .finish()
    }
}

/// Ostatnie teksty wypowiedzi (tylko w pamięci).
struct Texts {
    source: Option<String>,
    translated: Option<String>,
}

/// Wspólny stan transmisji: stop, migawka i licznik wątków.
struct LiveState {
    stop: AtomicBool,
    /// Flaga anulowania dla wyjścia (przerywa backoff [`crate::server_sink::ServerSink`]).
    cancel: Arc<AtomicBool>,
    remaining_threads: AtomicUsize,
    finished: AtomicBool,
    input_rms_bits: AtomicU32,
    dropped: AtomicU64,
    last_drop: Mutex<Option<Instant>>,
    latency_ms: AtomicU64,
    /// Opóźnienia kolejnych zdań trybu maszynowego; próba komputera ocenia ich przebieg (#971).
    latencies_ms: Mutex<Vec<u64>>,
    engine_failures: AtomicU32,
    errors: Mutex<Errors>,
    texts: Mutex<Texts>,
    /// Jak długo czekamy na powrót mikrofonu (krócej w testach).
    device_wait_limit: Duration,
}

/// Błędy i ostrzeżenia transmisji, każde źródło osobno.
///
/// Źródła nie kasują się nawzajem: udana wysyłka zdejmuje tylko błąd wyjścia,
/// ukończona wypowiedź także błąd silnika, a błąd urządzenia i nieodwracalny zostają.
#[derive(Default)]
struct Errors {
    /// Wyjście (sink); znika po pierwszej udanej wysyłce.
    output: Option<String>,
    /// Silnik; osobny od wyjścia, znika po ukończonej wypowiedzi.
    engine: Option<String>,
    /// Urządzenie wejściowe; znika tylko po jego powrocie ([`DeviceInput`]).
    device: Option<String>,
    /// Nieodwracalny błąd wątku potoku; trwały.
    fatal: Option<String>,
    /// Wejście milczy; znika z pierwszymi próbkami.
    input: Option<String>,
    /// Rozpoznawanie strumieniowe padło; znika po `Connected`.
    streaming: Option<String>,
    /// Wysłanie do wyjścia trwa od tego czasu (ostrzeżenie po [`SEND_WARNING_AFTER`]).
    send_started: Option<Instant>,
}

impl LiveState {
    fn new(cancel: Arc<AtomicBool>, device_wait_limit: Duration) -> Self {
        Self {
            device_wait_limit,
            stop: AtomicBool::new(false),
            cancel,
            remaining_threads: AtomicUsize::new(0),
            finished: AtomicBool::new(false),
            input_rms_bits: AtomicU32::new(0),
            dropped: AtomicU64::new(0),
            last_drop: Mutex::new(None),
            latency_ms: AtomicU64::new(0),
            latencies_ms: Mutex::new(Vec::new()),
            engine_failures: AtomicU32::new(0),
            errors: Mutex::new(Errors::default()),
            texts: Mutex::new(Texts {
                source: None,
                translated: None,
            }),
        }
    }

    /// Sygnał stopu dla wszystkich wątków: anuluje oczekujące połączenia.
    fn request_stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
        self.cancel.store(true, Ordering::SeqCst);
    }

    fn expect_threads(&self, count: usize) {
        self.remaining_threads.store(count, Ordering::SeqCst);
    }

    fn thread_done(&self) {
        if self.remaining_threads.fetch_sub(1, Ordering::SeqCst) == 1 {
            self.finished.store(true, Ordering::SeqCst);
        }
    }

    fn set_level(&self, samples: &[f32]) {
        self.input_rms_bits
            .store(rms(samples).to_bits(), Ordering::Relaxed);
    }

    fn input_rms(&self) -> f32 {
        f32::from_bits(self.input_rms_bits.load(Ordering::Relaxed))
    }

    fn add_dropped(&self, count: u64) {
        self.dropped.fetch_add(count, Ordering::Relaxed);
        *self.last_drop() = Some(Instant::now());
    }

    fn set_dropped(&self, count: u64) {
        if count > self.dropped.fetch_max(count, Ordering::Relaxed) {
            *self.last_drop() = Some(Instant::now());
        }
    }

    fn last_drop(&self) -> MutexGuard<'_, Option<Instant>> {
        self.last_drop
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn dropped_recently(&self, now: Instant) -> bool {
        self.last_drop()
            .is_some_and(|at| now.saturating_duration_since(at) < RECENT_DROP)
    }

    fn set_latency(&self, latency: Duration) {
        let millis = u64::try_from(latency.as_millis()).unwrap_or(u64::MAX);
        self.latency_ms.store(millis, Ordering::Relaxed);
    }

    fn latencies_ms(&self) -> MutexGuard<'_, Vec<u64>> {
        self.latencies_ms
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn set_texts(&self, source: String, translated: String) {
        let mut texts = self
            .texts
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        texts.source = Some(source);
        texts.translated = Some(translated);
    }

    fn errors(&self) -> MutexGuard<'_, Errors> {
        self.errors
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn set_output_error(&self, error: impl Into<String>) {
        self.errors().output = Some(error.into());
    }

    fn clear_output_error(&self) {
        self.errors().output = None;
    }

    fn set_engine_error(&self, error: impl Into<String>) {
        self.errors().engine = Some(error.into());
    }

    fn clear_engine_error(&self) {
        self.errors().engine = None;
    }

    /// Błąd urządzenia zostaje do jego powrotu, nawet gdy wyjście znów wysyła.
    fn set_device_error(&self, error: impl Into<String>) {
        self.errors().device = Some(error.into());
    }

    fn clear_device_error(&self) {
        self.errors().device = None;
    }

    fn set_fatal_error(&self, error: impl Into<String>) {
        self.errors().fatal = Some(error.into());
    }

    fn set_input_warning(&self, warning: impl Into<String>) {
        self.errors().input = Some(warning.into());
    }

    fn clear_input_warning(&self) {
        self.errors().input = None;
    }

    fn set_streaming_warning(&self, warning: impl Into<String>) {
        self.errors().streaming = Some(warning.into());
    }

    fn clear_streaming_warning(&self) {
        self.errors().streaming = None;
    }

    fn begin_send(&self) {
        self.errors().send_started = Some(Instant::now());
    }

    fn end_send(&self) {
        self.errors().send_started = None;
    }

    /// Najpoważniejszy komunikat dla migawki; trwająca wysyłka po
    /// [`SEND_WARNING_AFTER`] to ostrzeżenie o ponownym łączeniu.
    fn error(&self) -> Option<String> {
        let errors = self.errors();
        if let Some(error) = &errors.fatal {
            return Some(error.clone());
        }
        if let Some(error) = &errors.device {
            return Some(error.clone());
        }
        if let Some(error) = &errors.output {
            return Some(error.clone());
        }
        if let Some(started) = errors.send_started
            && started.elapsed() >= SEND_WARNING_AFTER
        {
            return Some(SEND_WARNING.to_string());
        }
        // Milczący mikrofon przed błędami usług: bez dźwięku nic innego nie pomoże.
        if let Some(warning) = &errors.input {
            return Some(warning.clone());
        }
        if let Some(error) = &errors.engine {
            return Some(error.clone());
        }
        errors.streaming.clone()
    }
}

fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f32 = samples.iter().map(|sample| sample * sample).sum();
    (sum / samples.len() as f32).sqrt()
}

/// Porcja gotowa do zagrania, z epoką pauzy z chwili włożenia do kolejki.
struct QueuedChunk {
    epoch: u64,
    pcm: Vec<f32>,
}

struct QueueState {
    items: VecDeque<QueuedChunk>,
    capacity: usize,
    closed: bool,
}

/// Ograniczona kolejka porcji głosu; przy przepełnieniu odpada najstarsza.
struct ChunkQueue {
    state: Mutex<QueueState>,
    ready: Condvar,
}

impl ChunkQueue {
    fn new(capacity: usize) -> Self {
        Self {
            state: Mutex::new(QueueState {
                items: VecDeque::new(),
                capacity: capacity.max(1),
                closed: false,
            }),
            ready: Condvar::new(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, QueueState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Dokłada porcję; `true` = odrzucono najstarszą z powodu przepełnienia.
    fn push(&self, chunk: QueuedChunk) -> bool {
        let mut state = self.lock();
        if state.closed {
            return false;
        }
        let dropped = state.items.len() >= state.capacity && state.items.pop_front().is_some();
        state.items.push_back(chunk);
        drop(state);
        self.ready.notify_one();
        dropped
    }

    /// Czeka na porcję; `None` po zamknięciu kolejki albo po terminie.
    fn pop_timeout(&self, timeout: Duration) -> Option<QueuedChunk> {
        let mut state = self.lock();
        if state.closed {
            return None;
        }
        if state.items.is_empty() {
            let (next, _) = self
                .ready
                .wait_timeout(state, timeout)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            state = next;
        }
        if state.closed {
            return None;
        }
        state.items.pop_front()
    }

    fn close(&self) {
        self.lock().closed = true;
        self.ready.notify_all();
    }

    fn is_closed(&self) -> bool {
        self.lock().closed
    }
}

/// Zamyka kolejkę przy zejściu z wątku, także przy panice źródła.
struct QueueCloser(Arc<ChunkQueue>);

impl Drop for QueueCloser {
    fn drop(&mut self) {
        self.0.close();
    }
}

/// Licznik wątków transmisji: zejście do zera (także przy panice) ją kończy.
struct ThreadDone {
    state: Arc<LiveState>,
}

impl Drop for ThreadDone {
    fn drop(&mut self) {
        self.state.thread_done();
    }
}

/// Strażnik trwającej wysyłki: zdejmuje znacznik także przy panice wyjścia.
struct SendWatch(Arc<LiveState>);

impl Drop for SendWatch {
    fn drop(&mut self) {
        self.0.end_send();
    }
}

/// Wyjście obserwowane przez transmisję: wynik każdej wysyłki trafia do migawki.
///
/// Udana wysyłka (także cisza keep-alive) zdejmuje błąd wyjścia, a wysyłka
/// trwająca dłużej niż [`SEND_WARNING_AFTER`] daje ostrzeżenie o ponownym
/// łączeniu, jeszcze zanim [`Sink::send`] wróci.
struct WatchedSink<S> {
    inner: S,
    state: Arc<LiveState>,
}

impl<S: Sink> Sink for WatchedSink<S> {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        self.state.begin_send();
        let result = {
            let _watch = SendWatch(Arc::clone(&self.state));
            self.inner.send(pcm)
        };
        match &result {
            Ok(()) => self.state.clear_output_error(),
            Err(error) => self.state.set_output_error(error.user_message()),
        }
        result
    }
}

/// Długość porcji głosu w próbkach (jak w [`VoicePipeline`]: 100–250 ms).
fn chunk_samples(config: &VoiceConfig) -> usize {
    let sample_rate = config.sample_rate.max(1);
    let chunk_ms = config.chunk_ms.clamp(100, 250);
    ((u64::from(sample_rate) * u64::from(chunk_ms)) / 1000).max(1) as usize
}

/// Silnik jednej transmisji na żywo.
///
/// Zajmuje [`BroadcastSlot`] na cały czas życia. `request_stop` wraca od razu
/// i sygnalizuje wszystkie wątki; `stop` czeka na ich zakończenie (nie dla wątku
/// interfejsu). `Drop` tylko sygnalizuje stop.
pub struct LiveBroadcast {
    state: Arc<LiveState>,
    pause: Arc<PauseControl>,
    handles: Mutex<Vec<JoinHandle<()>>>,
    guard: Option<BroadcastGuard>,
}

impl LiveBroadcast {
    /// Uruchamia transmisję: zajmuje `slot`, otwiera źródło w wątku
    /// przechwytywania (błąd otwarcia wraca stąd) i startuje wątki wyjścia.
    ///
    /// `pause` to współdzielona flaga pauzy, a `cancel` flaga stopu podłączana
    /// też do wyjścia (np. [`crate::server_sink::ServerSink::with_cancel`]).
    pub fn start(
        slot: &BroadcastSlot,
        source: impl FnOnce() -> Result<Box<dyn PcmSource>, String> + Send + 'static,
        mode: LiveMode,
        sink: impl Sink + Send + 'static,
        pause: Arc<AtomicBool>,
        cancel: Arc<AtomicBool>,
    ) -> Result<Self, String> {
        Self::start_with_timeout(slot, source, mode, sink, pause, cancel, SOURCE_OPEN_TIMEOUT)
    }

    /// Jak [`Self::start`], ale z podanym limitem otwarcia źródła (krótszy w testach).
    pub fn start_with_timeout(
        slot: &BroadcastSlot,
        source: impl FnOnce() -> Result<Box<dyn PcmSource>, String> + Send + 'static,
        mode: LiveMode,
        sink: impl Sink + Send + 'static,
        pause: Arc<AtomicBool>,
        cancel: Arc<AtomicBool>,
        open_timeout: Duration,
    ) -> Result<Self, String> {
        let state = LiveState::new(cancel, DEVICE_WAIT_LIMIT);
        Self::start_with_state(slot, source, mode, sink, pause, state, open_timeout)
    }

    /// Jak [`Self::start_with_timeout`], z gotowym stanem (testy skracają w nim limit czekania
    /// na mikrofon).
    fn start_with_state(
        slot: &BroadcastSlot,
        source: impl FnOnce() -> Result<Box<dyn PcmSource>, String> + Send + 'static,
        mode: LiveMode,
        sink: impl Sink + Send + 'static,
        pause: Arc<AtomicBool>,
        state: LiveState,
        open_timeout: Duration,
    ) -> Result<Self, String> {
        let guard = slot.try_start().map_err(|error| error.to_string())?;
        let state = Arc::new(state);
        let pause = Arc::new(PauseControl::from_flag(pause));
        // Wyjście obserwowane: migawka widzi wynik każdej wysyłki, także keep-alive.
        let sink = WatchedSink {
            inner: sink,
            state: Arc::clone(&state),
        };
        let (ready_tx, ready_rx) = mpsc::channel();
        let mut handles = Vec::new();
        match mode {
            LiveMode::Voice(config) => {
                state.expect_threads(2);
                let samples = chunk_samples(&config);
                let queue = Arc::new(ChunkQueue::new(VOICE_QUEUE_CHUNKS));
                handles.push(spawn_voice_capture(
                    source,
                    ready_tx,
                    Arc::clone(&state),
                    Arc::clone(&pause),
                    Arc::clone(&queue),
                    samples,
                ));
                wait_ready(&ready_rx, &mut handles, &state, open_timeout)?;
                handles.push(spawn_voice_output(
                    Arc::clone(&state),
                    Arc::clone(&pause),
                    queue,
                    sink,
                    config,
                ));
            }
            LiveMode::Machine {
                engines,
                languages,
                streaming,
            } => {
                state.expect_threads(1);
                handles.push(spawn_machine_capture(
                    source,
                    ready_tx,
                    Arc::clone(&state),
                    Arc::clone(&pause),
                    engines,
                    languages,
                    streaming,
                    sink,
                ));
                wait_ready(&ready_rx, &mut handles, &state, open_timeout)?;
            }
            LiveMode::Speech(create) => {
                state.expect_threads(2);
                let speaker = speech::new_speaker();
                handles.push(speech::spawn_capture(
                    source,
                    ready_tx,
                    Arc::clone(&state),
                    Arc::clone(&pause),
                    create,
                    Arc::clone(&speaker),
                ));
                wait_ready(&ready_rx, &mut handles, &state, open_timeout)?;
                handles.push(speech::spawn_output(
                    Arc::clone(&state),
                    Arc::clone(&pause),
                    speaker,
                    sink,
                ));
            }
        }
        Ok(Self {
            state,
            pause,
            handles: Mutex::new(handles),
            guard: Some(guard),
        })
    }

    /// Migawka stanu dla okna aplikacji (bez blokowania wątku audio na długo).
    pub fn snapshot(&self) -> LiveSnapshot {
        let texts = self
            .state
            .texts
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        LiveSnapshot {
            input_rms: self.state.input_rms(),
            last_text: texts.source.clone(),
            last_translation: texts.translated.clone(),
            latency_ms: self.state.latency_ms.load(Ordering::Relaxed),
            dropped: self.state.dropped.load(Ordering::Relaxed),
            dropped_recently: self.state.dropped_recently(Instant::now()),
            error: self.state.error(),
            finished: self.state.finished.load(Ordering::Relaxed),
        }
    }

    /// Opóźnienia wszystkich zdań od startu (ADR-0155), w kolejności nadania; tylko tryb maszynowy.
    pub fn latencies_ms(&self) -> Vec<u64> {
        self.state.latencies_ms().clone()
    }

    /// Włącza albo wyłącza pauzę; włączenie podnosi epokę od razu.
    pub fn set_paused(&self, paused: bool) {
        self.pause.set(paused);
    }

    /// Sygnalizuje stop wszystkim wątkom i wraca natychmiast.
    pub fn request_stop(&self) {
        self.state.request_stop();
    }

    /// Zatrzymuje transmisję i czeka na wątki; zwalnia [`BroadcastSlot`].
    pub fn stop(mut self) {
        self.state.request_stop();
        self.join_threads();
    }

    fn join_threads(&mut self) {
        let handles: Vec<JoinHandle<()>> = {
            let mut handles = self
                .handles
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            handles.drain(..).collect()
        };
        for handle in handles {
            let _ = handle.join();
        }
        self.guard.take();
    }
}

impl Drop for LiveBroadcast {
    fn drop(&mut self) {
        // Drop nie może czekać w nieskończoność: sygnalizuje stop, a wątki,
        // które już skończyły, zbiera bez blokowania.
        self.state.request_stop();
        let handles: Vec<JoinHandle<()>> = {
            let mut handles = self
                .handles
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            handles.drain(..).collect()
        };
        for handle in handles {
            if handle.is_finished() {
                let _ = handle.join();
            }
        }
    }
}

/// Czeka, aż źródło się otworzy; błąd otwarcia albo limit czasu kończy start.
fn wait_ready(
    ready: &Receiver<Result<(), String>>,
    handles: &mut Vec<JoinHandle<()>>,
    state: &LiveState,
    timeout: Duration,
) -> Result<(), String> {
    match ready.recv_timeout(timeout) {
        Ok(Ok(())) => Ok(()),
        Ok(Err(error)) => {
            for handle in handles.drain(..) {
                let _ = handle.join();
            }
            Err(format!("nie można otworzyć wejścia audio: {error}"))
        }
        Err(RecvTimeoutError::Timeout) => {
            // Nie czekamy na otwarcie: źródło, które odpowie później, zamknie się
            // od razu (wątek widzi stop i nie czyta ani próbki).
            state.request_stop();
            handles.clear();
            Err("Mikrofon nie odpowiada. Wybierz inne wejście audio.".into())
        }
        Err(RecvTimeoutError::Disconnected) => {
            for handle in handles.drain(..) {
                let _ = handle.join();
            }
            Err("wątek przechwytywania zakończył się bez wyniku".into())
        }
    }
}

/// Wynik jednego odczytu wejścia ([`DeviceInput::read`]).
enum Input {
    /// Próbki z urządzenia; pusta lista = na razie nic.
    Samples(Vec<f32>),
    /// Urządzenia nie ma: cisza w tempie zegara. Dzięki niej potok zamyka zdanie sprzed utraty,
    /// a słuchacze i usługi online się nie rozłączają.
    Away(Vec<f32>),
    /// Pierwsze próbki po powrocie urządzenia. Stan wejścia trzeba wyczyścić, żeby nie skleić
    /// ich z dźwiękiem sprzed utraty.
    Returned(Vec<f32>),
    /// Koniec transmisji: urządzenie nie wróciło na czas albo nie da się go otworzyć ponownie.
    Ended,
}

/// Co robimy z utraconym urządzeniem.
#[derive(Clone, Copy)]
enum Recovery {
    /// Następna próba otwarcia o tej godzinie.
    RetryAt(Instant),
    /// Próba trwa.
    Opening,
    /// Otwarte o tej godzinie; czekamy na pierwsze próbki.
    Listening(Instant),
}

/// Utracone urządzenie.
struct Lost {
    since: Instant,
    /// Błąd, który je zabrał; wraca do okna, gdy skończy się limit czekania.
    error: String,
    failed_attempts: usize,
    recovery: Recovery,
    /// Dokąd oddaliśmy ciszę.
    silent_until: Instant,
}

impl Lost {
    fn retry_later(&mut self, now: Instant) {
        self.failed_attempts += 1;
        self.recovery = Recovery::RetryAt(now + reopen_delay(self.failed_attempts));
    }

    /// Cisza należna do `now`, w porcjach od 20 ms do [`READ_SAMPLES`] próbek.
    fn silence(&mut self, now: Instant, rate: u32) -> Vec<f32> {
        let due = now.saturating_duration_since(self.silent_until);
        let count = ((due.as_secs_f64() * f64::from(rate)) as usize).min(READ_SAMPLES);
        if count < rate as usize / 50 {
            return Vec::new();
        }
        self.silent_until += Duration::from_secs_f64(count as f64 / f64::from(rate));
        vec![0.0; count]
    }
}

/// Przerwa przed następną próbą po `failed` nieudanych.
fn reopen_delay(failed: usize) -> Duration {
    FIRST_REOPEN_DELAYS
        .get(failed)
        .copied()
        .unwrap_or(REOPEN_INTERVAL)
}

/// Wejście, które po utracie urządzenia czeka na jego powrót (#957).
struct DeviceInput {
    source: Box<dyn PcmSource>,
    /// Częstotliwość próbek źródła.
    rate: u32,
    lost: Option<Lost>,
}

impl DeviceInput {
    fn new(source: Box<dyn PcmSource>, rate: u32) -> Self {
        Self {
            source,
            rate,
            lost: None,
        }
    }

    /// Czyta gotowe próbki, a bez urządzenia oddaje ciszę i próbuje je otworzyć. Nie blokuje.
    fn read(&mut self, state: &LiveState, now: Instant) -> Input {
        let Some(lost) = self.lost.as_mut() else {
            let samples = self.source.read(READ_SAMPLES);
            let Some(error) = self.source.error() else {
                return Input::Samples(samples);
            };
            session_log::event("microphone_lost", serde_json::json!({ "error": error }));
            if !self.source.can_reopen() {
                return Self::end(state, error);
            }
            state.set_device_error(DEVICE_WAIT_WARNING);
            self.lost = Some(Lost {
                since: now,
                error,
                failed_attempts: 0,
                recovery: Recovery::RetryAt(now + reopen_delay(0)),
                silent_until: now,
            });
            return Input::Away(Vec::new());
        };
        let waited = now.saturating_duration_since(lost.since);
        if waited >= state.device_wait_limit {
            return Self::end(state, std::mem::take(&mut lost.error));
        }
        match lost.recovery {
            Recovery::RetryAt(at) if now < at => {}
            Recovery::RetryAt(_) | Recovery::Opening => match self.source.reopen() {
                Reopen::Pending => lost.recovery = Recovery::Opening,
                Reopen::Opened => lost.recovery = Recovery::Listening(now),
                Reopen::Failed => lost.retry_later(now),
            },
            Recovery::Listening(opened) => {
                let samples = self.source.read(READ_SAMPLES);
                let silent = now.saturating_duration_since(opened) >= SOURCE_OPEN_TIMEOUT;
                if self.source.error().is_some() || (samples.is_empty() && silent) {
                    lost.retry_later(now);
                } else if !samples.is_empty() {
                    session_log::event(
                        "microphone_back",
                        serde_json::json!({
                            "after_ms": waited.as_millis() as u64,
                            "failed_attempts": lost.failed_attempts,
                        }),
                    );
                    self.lost = None;
                    state.clear_device_error();
                    return Input::Returned(samples);
                }
            }
        }
        Input::Away(lost.silence(now, self.rate))
    }

    /// Utrata urządzenia zatrzymuje też ponawianie w wyjściu (wspólna flaga).
    fn end(state: &LiveState, error: String) -> Input {
        state.set_device_error(error);
        state.request_stop();
        Input::Ended
    }

    /// Oczyszcza próbki z urządzenia ([`PcmSource::clean`]). Ciszy z czasu czekania nie wolno
    /// tu podawać: wyrównanie głośności wzięłoby ją za tło, a potem szum kościoła za mowę.
    fn clean(&mut self, samples: &mut [f32]) -> Option<Vec<f32>> {
        self.source.clean(samples)
    }
}

/// Odstęp wpisów o poziomie wejścia: 5 s dźwięku 16 kHz.
const LEVEL_LOG_SAMPLES: usize = 5 * 16_000;

/// Miernik wejścia: poziom próbek i ostrzeżenie, gdy mikrofon milczy.
struct InputWatch {
    last_input: Instant,
    silent: bool,
    /// Energia, najgłośniejsza próbka i liczba próbek od ostatniego wpisu w dzienniku.
    energy: f64,
    peak: f32,
    samples: usize,
}

impl InputWatch {
    fn new() -> Self {
        Self {
            last_input: Instant::now(),
            silent: false,
            energy: 0.0,
            peak: 0.0,
            samples: 0,
        }
    }

    /// Co [`LEVEL_LOG_SAMPLES`] zapisuje poziom wejścia: cichy mikrofon widać wtedy w dzienniku.
    fn log_level(&mut self, samples: &[f32]) {
        session_log::audio(samples);
        for sample in samples {
            self.energy += f64::from(sample * sample);
            self.peak = self.peak.max(sample.abs());
        }
        self.samples += samples.len();
        if self.samples >= LEVEL_LOG_SAMPLES {
            let rms = (self.energy / self.samples as f64).sqrt();
            session_log::event(
                "input",
                serde_json::json!({ "rms": rms, "peak": self.peak }),
            );
            (self.energy, self.peak, self.samples) = (0.0, 0.0, 0);
        }
    }

    fn observe(&mut self, samples: &[f32], state: &LiveState) {
        if !samples.is_empty() {
            state.set_level(samples);
            self.log_level(samples);
            self.last_input = Instant::now();
            if self.silent {
                self.silent = false;
                state.clear_input_warning();
            }
        } else if !self.silent && self.last_input.elapsed() >= INPUT_SILENCE_LIMIT {
            // Mikrofon milczy: poziom zerujemy, żeby miernik nie kłamał.
            self.silent = true;
            state.set_level(&[]);
            state.set_input_warning(INPUT_SILENCE_WARNING);
        }
    }
}

/// Czas trwania próbek wejścia rozpoznawania (16 kHz).
fn input_time(samples: usize) -> Duration {
    Duration::from_secs_f64(samples as f64 / f64::from(SAMPLE_RATE))
}

/// Chwila nagrania ostatniej odczytanej próbki. Gdy pętla stanęła, próbki czekają w buforze
/// źródła, więc chwila odczytu jest późniejsza niż chwila nagrania.
struct RecordingClock {
    recorded: Instant,
}

impl RecordingClock {
    fn new(now: Instant) -> Self {
        Self { recorded: now }
    }

    /// Notuje odczyt `samples` próbek zakończony o `now`.
    fn read(&mut self, samples: usize, now: Instant) {
        self.recorded = if samples < READ_SAMPLES {
            // Niepełny odczyt opróżnił bufor: ostatnia próbka jest sprzed chwili.
            now
        } else {
            (self.recorded + input_time(samples)).min(now)
        };
    }

    /// Chwila nagrania próbki, po której odczytano jeszcze `after` próbek.
    fn before(&self, after: usize) -> Instant {
        let after = input_time(after);
        self.recorded.checked_sub(after).unwrap_or(self.recorded)
    }
}

/// Ile próbek podanych do VAD leży za końcem mowy oddanego właśnie fragmentu. `silence` to cisza
/// na jego końcu: VAD zamyka fragment dopiero po niej, a po twardym cięciu mowa trwa dalej.
fn after_speech(vad: &Vad, silence: usize) -> usize {
    match vad.open_samples() {
        0 => silence,
        open => open,
    }
}

/// Fragment czekający na finał strumienia.
struct Kept {
    /// Numer wypowiedzi zakończonej w strumieniu.
    id: u64,
    pcm: Vec<f32>,
    /// Koniec mowy.
    heard: Instant,
}

/// Koniec mowy finału: [`TranscriptEvent::Covered`] tuż za nim wskazuje wypowiedź. Bez niego
/// usługa zakończyła ją sama, zanim zrobił to VAD, więc mowa skończyła się przed chwilą.
fn final_heard(next: Option<&TranscriptEvent>, kept: &VecDeque<Kept>, now: Instant) -> Instant {
    let Some(TranscriptEvent::Covered(last)) = next else {
        return now;
    };
    kept.iter()
        .rev()
        .find(|segment| segment.id <= *last)
        .or(kept.front())
        .map_or(now, |segment| segment.heard)
}

#[allow(clippy::too_many_arguments)]
fn spawn_voice_capture(
    source: impl FnOnce() -> Result<Box<dyn PcmSource>, String> + Send + 'static,
    ready: Sender<Result<(), String>>,
    state: Arc<LiveState>,
    pause: Arc<PauseControl>,
    queue: Arc<ChunkQueue>,
    chunk_samples: usize,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let _done = ThreadDone {
            state: Arc::clone(&state),
        };
        let _closer = QueueCloser(Arc::clone(&queue));
        let mut input = match source() {
            Ok(source) => {
                let _ = ready.send(Ok(()));
                DeviceInput::new(source, OUTPUT_SAMPLE_RATE)
            }
            Err(error) => {
                let _ = ready.send(Err(error));
                return;
            }
        };
        let keepalive =
            Duration::from_millis((chunk_samples as u64 * 1000) / u64::from(OUTPUT_SAMPLE_RATE));
        let mut pending: Vec<f32> = Vec::with_capacity(chunk_samples);
        let mut last_emit = Instant::now();
        let mut watch = InputWatch::new();
        while !state.stop.load(Ordering::SeqCst) {
            let samples = match input.read(&state, Instant::now()) {
                Input::Samples(samples) | Input::Away(samples) => samples,
                Input::Returned(samples) => {
                    pending.clear();
                    samples
                }
                Input::Ended => break,
            };
            watch.observe(&samples, &state);
            pending.extend_from_slice(&samples);
            let epoch = pause.epoch();
            let paused = pause.is_paused();
            while pending.len() >= chunk_samples {
                let chunk: Vec<f32> = pending.drain(..chunk_samples).collect();
                enqueue_voice(&state, &queue, chunk, epoch, paused);
                last_emit = Instant::now();
            }
            // Cisza keep-alive tylko wtedy, gdy źródło naprawdę milczy: mikrofon
            // potrzebuje tyle samo czasu na porcję, więc spóźnionej porcji nie
            // wolno dopełniać ciszą w środku słowa. Resztkę po prawdziwej ciszy
            // dopełniamy raz.
            if watch.last_input.elapsed() >= keepalive && last_emit.elapsed() >= keepalive {
                let chunk = if pending.is_empty() {
                    vec![0.0; chunk_samples]
                } else {
                    let mut chunk = std::mem::take(&mut pending);
                    chunk.resize(chunk_samples, 0.0);
                    chunk
                };
                enqueue_voice(&state, &queue, chunk, epoch, false);
                last_emit = Instant::now();
            }
            if samples.is_empty() {
                thread::sleep(POLL_INTERVAL);
            }
        }
    })
}

/// Wkłada porcję do kolejki; w pauzie zamiast mowy idzie cisza.
fn enqueue_voice(
    state: &LiveState,
    queue: &ChunkQueue,
    mut pcm: Vec<f32>,
    epoch: u64,
    paused: bool,
) {
    if paused {
        pcm.fill(0.0);
    }
    if queue.push(QueuedChunk { epoch, pcm }) {
        state.add_dropped(1);
    }
}

fn spawn_voice_output(
    state: Arc<LiveState>,
    pause: Arc<PauseControl>,
    queue: Arc<ChunkQueue>,
    sink: impl Sink + Send + 'static,
    config: VoiceConfig,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let _done = ThreadDone {
            state: Arc::clone(&state),
        };
        let silence = vec![0.0; chunk_samples(&config)];
        let mut voice = VoicePipeline::new(sink, config);
        while !state.stop.load(Ordering::SeqCst) {
            let Some(item) = queue.pop_timeout(Duration::from_millis(100)) else {
                if queue.is_closed() {
                    break;
                }
                continue;
            };
            // Pauza albo porcja sprzed niej: mowa nie może zabrzmieć po wznowieniu.
            let stale = item.epoch != pause.epoch();
            if pause.is_paused() || stale {
                voice.push(&silence);
            } else {
                voice.push(&item.pcm);
            }
        }
    })
}

#[allow(clippy::too_many_arguments)]
fn spawn_machine_capture(
    source: impl FnOnce() -> Result<Box<dyn PcmSource>, String> + Send + 'static,
    ready: Sender<Result<(), String>>,
    state: Arc<LiveState>,
    pause: Arc<PauseControl>,
    engines: Engines,
    languages: Languages,
    streaming: Option<StreamingFactory>,
    sink: impl Sink + Send + 'static,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let _done = ThreadDone {
            state: Arc::clone(&state),
        };
        let mut input = match source() {
            Ok(source) => {
                let _ = ready.send(Ok(()));
                DeviceInput::new(source, SAMPLE_RATE)
            }
            Err(error) => {
                let _ = ready.send(Err(error));
                return;
            }
        };
        // Start już się poddał (limit otwarcia): źródło zamyka się bez czytania.
        if state.stop.load(Ordering::SeqCst) {
            return;
        }
        // Rozpoznawanie całych wypowiedzi lubi całe zdania także online (ADR-0130, ADR-0163).
        let vad_options = match (engines.mode, &streaming) {
            (Mode::Online, Some(_)) => VadOptions::default(),
            _ => VadOptions::local(),
        };
        let mut pipeline = ParallelPipeline::new(engines, sink, languages, MACHINE_QUEUE_CAPACITY)
            .with_pacer(Pacer::new(OUTPUT_SAMPLE_RATE, 100))
            .with_pause_control(Arc::clone(&pause));
        pipeline.begin();
        let mut streaming = streaming.map(|create| create());
        // Po `Unavailable` strumień nie dostaje dźwięku, dopóki `Connected` nie wróci.
        let mut fallback = false;
        // Dźwięk czekający na decyzję VAD, po której stronie cięcia leży (niepusty tylko blisko
        // limitu długości segmentu).
        let mut held: Vec<f32> = Vec::new();
        // Ile wypowiedzi zakończono w strumieniu; numer ostatniej.
        let mut ended = 0u64;
        // Segmenty bez finału, z numerem wypowiedzi: zapas na przejście na fragmenty.
        let mut kept: VecDeque<Kept> = VecDeque::new();
        let mut kept_samples = 0usize;
        // Segmenty wypchnięte z zapasu przepadają dopiero, gdy strumień ich nie rozpozna.
        let mut evicted = 0u64;
        let mut lost = 0u64;
        // Epoka pierwszej cząstkowej wypowiedzi; bez niej epoka finału.
        let mut utterance_epoch: Option<u64> = None;
        let mut last_epoch = pause.epoch();
        let mut quiet_in_pause = 0usize;
        let mut was_paused = false;
        let mut stale_text_until: Option<Instant> = None;
        let mut vad = Vad::new(vad_options);
        let mut pending: Vec<f32> = Vec::new();
        // Głos do wykrywania mowy, próbka w próbkę z `pending`.
        let mut pending_voice: Vec<f32> = Vec::new();
        let mut watch = InputWatch::new();
        let mut recording = RecordingClock::new(Instant::now());
        while !state.stop.load(Ordering::SeqCst) {
            let (mut samples, away) = match input.read(&state, Instant::now()) {
                Input::Samples(samples) => (samples, false),
                Input::Away(samples) => (samples, true),
                Input::Returned(samples) => {
                    // Zdania zamknięte przed utratą zostają w potoku i w zapasie.
                    pending.clear();
                    pending_voice.clear();
                    held.clear();
                    vad.reset_segment();
                    recording = RecordingClock::new(Instant::now());
                    (samples, false)
                }
                Input::Ended => break,
            };
            recording.read(samples.len(), Instant::now());
            watch.observe(&samples, &state);
            let voice = if away {
                None
            } else {
                input.clean(&mut samples)
            };
            let epoch = pause.epoch();
            let paused = pause.is_paused();
            if epoch != last_epoch {
                // Pauza wycofuje wszystko sprzed niej: zapas, otwarty segment i dźwięk
                // czekający w kliencie, żeby nie wróciły po wznowieniu.
                last_epoch = epoch;
                quiet_in_pause = 0;
                // Pauza krótsza niż jeden obrót pętli też jest pauzą.
                was_paused = true;
                kept.clear();
                kept_samples = 0;
                evicted = 0;
                pending.clear();
                pending_voice.clear();
                held.clear();
                vad.reset_segment();
                if let Some(client) = streaming.as_mut() {
                    client.discard_pending();
                }
            }
            if paused {
                quiet_in_pause += samples.len();
                if quiet_in_pause >= PAUSE_ENDS_UTTERANCE_SAMPLES {
                    // Wypowiedź sprzed pauzy jest zamknięta: jej epoka nie może wycofać
                    // pierwszego zdania po wznowieniu.
                    utterance_epoch = None;
                }
            } else if !away || vad.open_samples() > 0 {
                // Bez urządzenia cisza zamyka otwarty segment i na tym koniec: dalsza
                // obniżyłaby poziom szumu w VAD i po powrocie szum uchodziłby za mowę.
                pending.extend_from_slice(&samples);
                pending_voice.extend_from_slice(voice.as_deref().unwrap_or(&samples));
            }
            if was_paused && !paused && quiet_in_pause < PAUSE_ENDS_UTTERANCE_SAMPLES {
                stale_text_until = Some(Instant::now() + RESUME_TEXT_GUARD);
            }
            was_paused = paused;
            if let Some(client) = streaming.as_mut()
                && !fallback
            {
                // Każda próbka idzie do strumienia; w pauzie cisza tej samej długości.
                if paused {
                    client.push(&vec![0.0; samples.len()]);
                } else {
                    held.extend_from_slice(&samples);
                }
            }
            let full = pending.len() / FRAME_SAMPLES * FRAME_SAMPLES;
            if full > 0 {
                let frames: Vec<f32> = pending.drain(..full).collect();
                let voice: Vec<f32> = pending_voice.drain(..full).collect();
                let mut unread = full + pending.len();
                for (frame, voice) in frames
                    .chunks(FRAME_SAMPLES)
                    .zip(voice.chunks(FRAME_SAMPLES))
                {
                    unread -= frame.len();
                    let silence = vad.silence_samples() + frame.len();
                    for segment in vad.push_frame_with_voice(frame, voice) {
                        let heard = recording.before(after_speech(&vad, silence) + unread);
                        if streaming.is_some() && !fallback {
                            ended += 1;
                            kept_samples += segment.len();
                            kept.push_back(Kept {
                                id: ended,
                                pcm: segment,
                                heard,
                            });
                            // Usługa sama kończy wypowiedź dopiero po dłuższej ciszy: w ciągłej
                            // mowie finał przychodził nawet po 200 s (pomiar #671).
                            // Koniec wypada na granicy segmentu; dalszy dźwięk idzie po nim.
                            if let Some(client) = streaming.as_mut() {
                                let after = vad.open_samples() + unread;
                                let boundary = held.len().saturating_sub(after);
                                client.push(&held[..boundary]);
                                held.drain(..boundary);
                                client.end_utterance();
                            }
                            while kept_samples > KEPT_LIMIT_SAMPLES {
                                if let Some(old) = kept.pop_front() {
                                    kept_samples -= old.pcm.len();
                                    evicted += 1;
                                }
                            }
                        } else {
                            pipeline.push_segment_aged(&segment, heard.elapsed());
                        }
                    }
                }
            }
            if let Some(client) = streaming.as_mut() {
                let undecided = vad.undecided_samples(pending.len());
                let ready = held.len().saturating_sub(undecided);
                client.push(&held[..ready]);
                held.drain(..ready);
                // W pauzie do usługi płynie cisza, więc tekst z tej chwili to mowa sprzed pauzy.
                let stale = paused || stale_text_until.is_some_and(|until| Instant::now() < until);
                let epoch = if stale { epoch.wrapping_sub(1) } else { epoch };
                let mut events = client.poll().into_iter().peekable();
                while let Some(event) = events.next() {
                    match event {
                        TranscriptEvent::Interim(_) => {
                            utterance_epoch.get_or_insert(epoch);
                        }
                        TranscriptEvent::Final(text) => {
                            let epoch = utterance_epoch.take().unwrap_or(epoch);
                            let heard = final_heard(events.peek(), &kept, recording.before(0));
                            pipeline.push_transcript_aged(&text, epoch, heard.elapsed());
                        }
                        TranscriptEvent::Covered(last) => {
                            // Segmenty z finałem nie wracają w zapasie; późniejsze zostają.
                            while kept.front().is_some_and(|segment| segment.id <= last) {
                                if let Some(segment) = kept.pop_front() {
                                    kept_samples -= segment.pcm.len();
                                }
                            }
                            let uncovered = ended.saturating_sub(last);
                            evicted = evicted.min(uncovered.saturating_sub(kept.len() as u64));
                        }
                        TranscriptEvent::Connected => {
                            let was_fallback = std::mem::take(&mut fallback);
                            utterance_epoch = None;
                            kept.clear();
                            kept_samples = 0;
                            evicted = 0;
                            state.clear_streaming_warning();
                            if was_fallback {
                                // Otwarty segment kończy ścieżka segmentów: jego dźwięk
                                // nie pójdzie drugi raz do strumienia.
                                let heard = recording.before(vad.silence_samples() + pending.len());
                                for segment in vad.flush() {
                                    pipeline.push_segment_aged(&segment, heard.elapsed());
                                }
                            }
                        }
                        TranscriptEvent::Unavailable(error) => {
                            fallback = true;
                            utterance_epoch = None;
                            // Osobne pole: udany fragment zdejmuje błąd silnika, a powód
                            // utraty strumienia ma zostać do powrotu połączenia.
                            state.set_streaming_warning(format!(
                                "{STREAMING_UNAVAILABLE_WARNING} Powód: {error}"
                            ));
                            lost += std::mem::take(&mut evicted);
                            // Klient nie powtórzy po połączeniu tego, co powiedziały segmenty.
                            client.discard_pending();
                            held.clear();
                            for segment in kept.drain(..) {
                                pipeline.push_segment_aged(&segment.pcm, segment.heard.elapsed());
                            }
                            kept_samples = 0;
                        }
                    }
                }
            }
            let client_lost_ms = streaming.as_ref().map_or(0, |client| client.lost_ms());
            if drain_steps(&pipeline, &state, lost, client_lost_ms) {
                // Panika silnika albo wyjścia: potok nie wznowi pracy, transmisja się kończy.
                state.request_stop();
                break;
            }
            if samples.is_empty() {
                thread::sleep(POLL_INTERVAL);
            }
        }
        // Stop: bez opróżniania VAD i kolejki; potok zamyka wątki szybko.
        // Najpierw płatna sesja: zablokowane wyjście może trzymać potok dłużej.
        if let Some(mut client) = streaming.take() {
            client.stop();
        }
        pipeline.stop();
    })
}

/// Zbiera kroki potoku do migawki: teksty, opóźnienie, błędy i pominięcia.
///
/// `true` = potok przerwany paniką wątku: transmisja musi się zakończyć.
fn drain_steps<S: Sink + Send + 'static>(
    pipeline: &ParallelPipeline<S>,
    state: &LiveState,
    lost: u64,
    client_lost_ms: u64,
) -> bool {
    let mut aborted = false;
    while let Ok(step) = pipeline.steps().try_recv() {
        if apply_step(step, state) {
            aborted = true;
        }
    }
    let stats = pipeline.stats();
    let lost_ms = client_lost_ms + stats.pacer_lost * 1000 / u64::from(OUTPUT_SAMPLE_RATE);
    state.set_dropped(stats.dropped + lost + lost_ms.div_ceil(PORTION_MS));
    aborted
}

/// Stosuje jeden krok potoku do migawki; `true` = potok przerwany paniką.
///
/// `Step::Sent` nie zdejmuje błędu wyjścia: przychodzi zaraz po odbiorze audio
/// przez pacer, zanim porcje dotrą do wyjścia. Błąd zdejmuje tylko udana
/// wysyłka ([`WatchedSink::send`]).
fn apply_step(step: Step, state: &LiveState) -> bool {
    match step {
        Step::Sent(utterance) => {
            state.set_texts(utterance.source_text, utterance.translated_text);
            state.set_latency(utterance.latency);
            state
                .latencies_ms()
                .push(session_log::ms(utterance.latency));
            state.engine_failures.store(0, Ordering::Relaxed);
            // Ukończona wypowiedź przeszła STT, tłumaczenie i TTS: zdejmuje błąd silnika.
            state.clear_engine_error();
        }
        Step::Skipped(error) => {
            let failures = state.engine_failures.fetch_add(1, Ordering::Relaxed) + 1;
            if failures >= ENGINE_FAILURE_LIMIT {
                state.set_engine_error(format!("silnik wielokrotnie zawiódł: {error}"));
            }
        }
        // Błąd wyjścia ustawia obserwowane wyjście przy każdej nieudanej wysyłce.
        Step::SinkFailed(_) => {}
        Step::Aborted(stage) => {
            state.set_fatal_error(format!("potok przerwany na etapie {stage}"));
            return true;
        }
        _ => {}
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sink::MemorySink;

    /// Źródło otwierane z opóźnieniem; zgłasza odczyty i zamknięcie.
    struct LateSource {
        reads: Arc<AtomicUsize>,
        closed: Sender<()>,
    }

    impl PcmSource for LateSource {
        fn read(&mut self, _max: usize) -> Vec<f32> {
            self.reads.fetch_add(1, Ordering::SeqCst);
            vec![0.5; 160]
        }

        fn error(&self) -> Option<String> {
            None
        }
    }

    impl Drop for LateSource {
        fn drop(&mut self) {
            let _ = self.closed.send(());
        }
    }

    #[test]
    fn source_opening_after_the_limit_is_closed_without_reads() {
        let slot = BroadcastSlot::new();
        let (release_tx, release_rx) = mpsc::channel();
        let (closed_tx, closed_rx) = mpsc::channel();
        let reads = Arc::new(AtomicUsize::new(0));
        let reads_in = Arc::clone(&reads);
        let result = LiveBroadcast::start_with_timeout(
            &slot,
            move || {
                let _ = release_rx.recv();
                Ok(Box::new(LateSource {
                    reads: reads_in,
                    closed: closed_tx,
                }) as Box<dyn PcmSource>)
            },
            LiveMode::Voice(VoiceConfig::default()),
            MemorySink::default(),
            Arc::new(AtomicBool::new(false)),
            Arc::new(AtomicBool::new(false)),
            Duration::from_millis(100),
        );
        let error = result.as_ref().err().cloned();
        drop(result);
        release_tx.send(()).expect("otwarcie źródła");
        assert_eq!(
            error.as_deref(),
            Some("Mikrofon nie odpowiada. Wybierz inne wejście audio.")
        );
        closed_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("spóźnione źródło zamknięte");
        assert_eq!(
            reads.load(Ordering::SeqCst),
            0,
            "spóźnione źródło nie jest czytane"
        );
    }

    #[test]
    fn a_drop_counts_as_recent_for_a_minute() {
        let state = LiveState::new(Arc::new(AtomicBool::new(false)), DEVICE_WAIT_LIMIT);
        let now = Instant::now();
        state.set_dropped(0);
        assert!(!state.dropped_recently(now));
        state.set_dropped(2);
        assert!(state.dropped_recently(now + Duration::from_secs(59)));
        let later = Instant::now() + Duration::from_secs(60);
        state.set_dropped(2);
        assert!(
            !state.dropped_recently(later),
            "ten sam licznik to nie nowa zguba"
        );
        assert_eq!(state.dropped.load(Ordering::Relaxed), 2, "licznik zostaje");
    }

    /// Mutacja: chwila odczytu zamiast nagrania ukrywa 10 s czekania w buforze mikrofonu.
    #[test]
    fn samples_waiting_in_the_microphone_buffer_keep_their_recording_time() {
        let start = Instant::now();
        let mut recording = RecordingClock::new(start);
        let now = start + Duration::from_secs(10);
        recording.read(READ_SAMPLES, now);
        assert_eq!(recording.before(0), start + Duration::from_millis(200));
        recording.read(READ_SAMPLES, now);
        assert_eq!(recording.before(1600), start + Duration::from_millis(300));
        // Bufor opróżniony: znów na bieżąco.
        recording.read(160, now);
        assert_eq!(recording.before(0), now);
        recording.read(READ_SAMPLES, now);
        assert_eq!(recording.before(0), now, "nigdy z przyszłości");
    }

    #[test]
    fn a_final_takes_the_end_of_the_utterance_it_covers() {
        let start = Instant::now();
        let at = |seconds| start + Duration::from_secs(seconds);
        let kept: VecDeque<Kept> = (1..=3)
            .map(|id| Kept {
                id,
                pcm: Vec::new(),
                heard: at(id),
            })
            .collect();
        let covered = TranscriptEvent::Covered(2);
        assert_eq!(final_heard(Some(&covered), &kept, at(9)), at(2));
        assert_eq!(final_heard(None, &kept, at(9)), at(9));
        assert_eq!(final_heard(Some(&covered), &VecDeque::new(), at(9)), at(9));
    }

    #[test]
    fn device_error_survives_a_successful_send() {
        let state = LiveState::new(Arc::new(AtomicBool::new(false)), DEVICE_WAIT_LIMIT);
        state.set_device_error("Urządzenie audio zostało odłączone.");
        state.set_output_error("chwilowy błąd wyjścia");
        state.clear_output_error();
        assert_eq!(
            state.error().as_deref(),
            Some("Urządzenie audio zostało odłączone."),
            "błąd urządzenia nie może zniknąć po udanej wysyłce"
        );
    }

    #[test]
    fn successful_send_clears_only_the_output_error() {
        let state = LiveState::new(Arc::new(AtomicBool::new(false)), DEVICE_WAIT_LIMIT);
        state.set_output_error("chwilowy błąd wyjścia");
        state.set_engine_error("silnik wielokrotnie zawiódł");
        state.clear_output_error();
        assert_eq!(
            state.error().as_deref(),
            Some("silnik wielokrotnie zawiódł"),
            "udana wysyłka nie może zdjąć błędu silnika"
        );
    }

    #[test]
    fn sent_step_keeps_output_error_until_a_send_succeeds() {
        let state = LiveState::new(Arc::new(AtomicBool::new(false)), DEVICE_WAIT_LIMIT);
        state.set_output_error("Serwer odrzucił klucz API (401).");
        let utterance = crate::pipeline::Utterance {
            seq: 1,
            mode: crate::pipeline::Mode::Online,
            source_text: "Ave".into(),
            translated_text: "Zdrowaś".into(),
            samples: 160,
            stt_time: Duration::ZERO,
            mt_time: Duration::ZERO,
            tts_time: Duration::ZERO,
            latency: Duration::ZERO,
        };
        assert!(!apply_step(Step::Sent(utterance), &state));
        assert_eq!(
            state.error().as_deref(),
            Some("Serwer odrzucił klucz API (401)."),
            "krok Sent nie zdejmuje błędu wyjścia bez udanej wysyłki"
        );
    }

    #[test]
    fn snapshot_debug_never_shows_texts() {
        let snapshot = LiveSnapshot {
            last_text: Some("Ave Maria".into()),
            last_translation: Some("Zdrowaś Mario".into()),
            error: Some("błąd".into()),
            ..LiveSnapshot::default()
        };
        let rendered = format!("{snapshot:?}");
        assert!(!rendered.contains("Ave Maria"), "{rendered}");
        assert!(!rendered.contains("Zdrowaś Mario"), "{rendered}");
        assert!(rendered.contains("[REDACTED]"), "{rendered}");
    }

    #[test]
    fn chunk_queue_drops_oldest_at_capacity() {
        let queue = ChunkQueue::new(2);
        assert!(!queue.push(QueuedChunk {
            epoch: 0,
            pcm: vec![1.0],
        }));
        assert!(!queue.push(QueuedChunk {
            epoch: 0,
            pcm: vec![2.0],
        }));
        assert!(
            queue.push(QueuedChunk {
                epoch: 0,
                pcm: vec![3.0],
            }),
            "przepełnienie odrzuca najstarszą"
        );
        assert_eq!(queue.pop_timeout(Duration::ZERO).unwrap().pcm, vec![2.0]);
        assert_eq!(queue.pop_timeout(Duration::ZERO).unwrap().pcm, vec![3.0]);
        assert!(queue.pop_timeout(Duration::ZERO).is_none());

        queue.close();
        assert!(
            !queue.push(QueuedChunk {
                epoch: 0,
                pcm: vec![4.0],
            }),
            "zamknięta kolejka nie przyjmuje"
        );
    }
    /// Mikrofon, którego nie da się otworzyć ponownie, dopóki test nie pozwoli.
    #[derive(Default)]
    struct Unplugged {
        attempts: Arc<AtomicUsize>,
        opens_at: Option<usize>,
        /// Czy po otwarciu płyną próbki.
        mute: bool,
        opened: bool,
    }

    impl PcmSource for Unplugged {
        fn read(&mut self, _max: usize) -> Vec<f32> {
            if self.opened && !self.mute {
                vec![0.5; 160]
            } else {
                Vec::new()
            }
        }

        fn error(&self) -> Option<String> {
            (!self.opened).then(|| "Urządzenie audio zostało odłączone.".to_string())
        }

        fn can_reopen(&self) -> bool {
            true
        }

        fn reopen(&mut self) -> Reopen {
            let attempt = self.attempts.fetch_add(1, Ordering::SeqCst) + 1;
            self.opened = self.opens_at == Some(attempt);
            if self.opened {
                Reopen::Opened
            } else {
                Reopen::Failed
            }
        }
    }

    fn live_state(limit: Duration) -> LiveState {
        LiveState::new(Arc::new(AtomicBool::new(false)), limit)
    }

    /// Powrót kasuje otwarty segment, więc krótkie zdanie sprzed utraty musi zamknąć się wcześniej.
    #[test]
    fn a_short_sentence_closes_before_the_first_reopen() {
        let hold = u64::from(VadOptions::local().short_silence_hold_ms);
        assert!(FIRST_REOPEN_DELAYS[0] > Duration::from_millis(hold + 200));
    }

    /// Próby po 1,5, 2 i 4 s, potem co 5 s; po limicie dzisiejszy komunikat.
    #[test]
    fn a_lost_microphone_is_tried_until_the_limit() {
        let source = Unplugged::default();
        let attempts = Arc::clone(&source.attempts);
        let mut input = DeviceInput::new(Box::new(source), SAMPLE_RATE);
        let state = live_state(DEVICE_WAIT_LIMIT);
        let start = Instant::now();
        let mut tried = Vec::new();
        let mut silence = 0;
        for tenth in 0..6000u64 {
            let before = attempts.load(Ordering::SeqCst);
            match input.read(&state, start + Duration::from_millis(tenth * 100)) {
                Input::Away(samples) => silence += samples.len(),
                _ => panic!("transmisja ma czekać"),
            }
            if attempts.load(Ordering::SeqCst) > before {
                tried.push(tenth / 10);
            }
            assert_eq!(state.error().as_deref(), Some(DEVICE_WAIT_WARNING));
        }
        assert_eq!(tried[..6], [1, 3, 7, 12, 17, 22]);
        // Cisza w tempie zegara: ani zaległości, ani braków.
        let expected = 5999 * SAMPLE_RATE as usize / 10;
        assert!(expected.abs_diff(silence) <= SAMPLE_RATE as usize / 10);
        assert!(!state.stop.load(Ordering::SeqCst));
        let limit = start + DEVICE_WAIT_LIMIT;
        assert!(matches!(input.read(&state, limit), Input::Ended));
        assert!(state.stop.load(Ordering::SeqCst));
        assert_eq!(
            state.error().as_deref(),
            Some("Urządzenie audio zostało odłączone.")
        );
    }

    /// Otwarte urządzenie bez dźwięku to jeszcze nie powrót: ostrzeżenie zostaje, a po limicie
    /// otwarcia program próbuje znowu.
    #[test]
    fn the_warning_stays_until_the_first_samples() {
        let source = Unplugged {
            opens_at: Some(1),
            mute: true,
            ..Unplugged::default()
        };
        let attempts = Arc::clone(&source.attempts);
        let mut input = DeviceInput::new(Box::new(source), SAMPLE_RATE);
        let state = live_state(DEVICE_WAIT_LIMIT);
        let start = Instant::now();
        for second in 0..16 {
            let now = start + Duration::from_secs(second);
            assert!(matches!(input.read(&state, now), Input::Away(_)));
            assert_eq!(state.error().as_deref(), Some(DEVICE_WAIT_WARNING));
        }
        assert_eq!(attempts.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn a_broadcast_without_its_microphone_ends_after_the_limit() {
        let live = LiveBroadcast::start_with_state(
            &BroadcastSlot::new(),
            || Ok(Box::new(Unplugged::default()) as Box<dyn PcmSource>),
            LiveMode::Voice(VoiceConfig::default()),
            MemorySink::default(),
            Arc::new(AtomicBool::new(false)),
            live_state(Duration::from_millis(300)),
            SOURCE_OPEN_TIMEOUT,
        )
        .expect("start");
        let deadline = Instant::now() + Duration::from_secs(5);
        while !live.snapshot().finished {
            assert!(Instant::now() < deadline, "transmisja nie skończyła się");
            thread::park_timeout(Duration::from_millis(1));
        }
        assert_eq!(
            live.snapshot().error.as_deref(),
            Some("Urządzenie audio zostało odłączone.")
        );
        live.stop();
    }
}
