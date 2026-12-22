//! Silnik transmisji na żywo (issue #661): źródło PCM → potok → wyjście.
//!
//! Wątek przechwytywania czyta źródło (16 kHz mono) i nigdy nie czeka na sieć:
//! - tryb głosu: porcje 200 ms idą do kolejki o stałej pojemności (przy
//!   przepełnieniu odpada najstarsza), a osobny wątek gra je [`VoicePipeline`];
//!   gdy wejście milczy, płynie cisza keep-alive tej samej długości;
//! - tryb maszynowy: ramki 1024 próbki → VAD → [`ParallelPipeline`], którego
//!   pacer wypuszcza ciszę keep-alive niezależnie od silników.
//!
//! Migawka ([`LiveSnapshot`]) trzyma tylko ostatni tekst i tłumaczenie w pamięci;
//! nie są logowane ani pokazywane w `Debug`.

use crate::capture::CpalCapture;
use crate::chunking::{FRAME_SAMPLES, Vad};
use crate::pacer::Pacer;
use crate::parallel::{ParallelPipeline, PauseControl};
use crate::pipeline::{Engines, Languages, Step};
use crate::session::{BroadcastGuard, BroadcastSlot};
use crate::sink::Sink;
use crate::voice::{SAMPLE_RATE, VoiceConfig, VoicePipeline};
use std::collections::VecDeque;
use std::fmt;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// Maksymalna porcja czytana ze źródła w jednym odczycie (200 ms).
const READ_SAMPLES: usize = 3200;
/// Odstęp odpytania źródła, gdy nic nie jest gotowe.
const POLL_INTERVAL: Duration = Duration::from_millis(5);
/// Pojemność kolejki wyjścia głosu (porcje 200 ms; ok. 10 s audio).
const VOICE_QUEUE_CHUNKS: usize = 48;
/// Po ilu kolejnych błędach silnika migawka pokazuje błąd.
const ENGINE_FAILURE_LIMIT: u32 = 3;
/// Pojemność kolejek równoległego potoku trybu maszynowego.
const MACHINE_QUEUE_CAPACITY: usize = 8;
/// Ile czekamy na otwarcie źródła audio, zanim uznamy, że mikrofon nie odpowiada.
const SOURCE_OPEN_TIMEOUT: Duration = Duration::from_secs(10);

/// Źródło próbek 16 kHz mono.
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
}

impl PcmSource for CpalCapture {
    fn read(&mut self, max: usize) -> Vec<f32> {
        self.buffer().drain_chunk(max)
    }

    fn error(&self) -> Option<String> {
        CpalCapture::error(self).map(|error| error.to_string())
    }
}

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
    },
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
    /// Opóźnienie ostatniej wypowiedzi w milisekundach.
    pub latency_ms: u64,
    /// Pominięte porcje / segmenty audio.
    pub dropped: u64,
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
    latency_ms: AtomicU64,
    engine_failures: AtomicU32,
    error: Mutex<Option<String>>,
    texts: Mutex<Texts>,
}

impl LiveState {
    fn new(cancel: Arc<AtomicBool>) -> Self {
        Self {
            stop: AtomicBool::new(false),
            cancel,
            remaining_threads: AtomicUsize::new(0),
            finished: AtomicBool::new(false),
            input_rms_bits: AtomicU32::new(0),
            dropped: AtomicU64::new(0),
            latency_ms: AtomicU64::new(0),
            engine_failures: AtomicU32::new(0),
            error: Mutex::new(None),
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
    }

    fn set_dropped(&self, count: u64) {
        self.dropped.fetch_max(count, Ordering::Relaxed);
    }

    fn set_latency(&self, latency: Duration) {
        let millis = u64::try_from(latency.as_millis()).unwrap_or(u64::MAX);
        self.latency_ms.store(millis, Ordering::Relaxed);
    }

    fn set_texts(&self, source: String, translated: String) {
        let mut texts = self
            .texts
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        texts.source = Some(source);
        texts.translated = Some(translated);
    }

    fn set_error(&self, error: impl Into<String>) {
        *self
            .error
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(error.into());
    }

    fn clear_error(&self) {
        *self
            .error
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
    }

    fn error(&self) -> Option<String> {
        self.error
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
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

    /// Jak [`Self::start`], ale z podanym limitem otwarcia źródła (testy).
    fn start_with_timeout(
        slot: &BroadcastSlot,
        source: impl FnOnce() -> Result<Box<dyn PcmSource>, String> + Send + 'static,
        mode: LiveMode,
        sink: impl Sink + Send + 'static,
        pause: Arc<AtomicBool>,
        cancel: Arc<AtomicBool>,
        open_timeout: Duration,
    ) -> Result<Self, String> {
        let guard = slot.try_start().map_err(|error| error.to_string())?;
        let state = Arc::new(LiveState::new(Arc::clone(&cancel)));
        let pause = Arc::new(PauseControl::from_flag(pause));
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
            LiveMode::Machine { engines, languages } => {
                state.expect_threads(1);
                handles.push(spawn_machine_capture(
                    source,
                    ready_tx,
                    Arc::clone(&state),
                    Arc::clone(&pause),
                    engines,
                    languages,
                    sink,
                ));
                wait_ready(&ready_rx, &mut handles, &state, open_timeout)?;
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
            error: self.state.error(),
            finished: self.state.finished.load(Ordering::Relaxed),
        }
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
        let mut source = match source() {
            Ok(source) => {
                let _ = ready.send(Ok(()));
                source
            }
            Err(error) => {
                let _ = ready.send(Err(error));
                return;
            }
        };
        let keepalive =
            Duration::from_millis((chunk_samples as u64 * 1000) / u64::from(SAMPLE_RATE));
        let mut pending: Vec<f32> = Vec::with_capacity(chunk_samples);
        let mut last_emit = Instant::now();
        let mut last_input = Instant::now();
        while !state.stop.load(Ordering::SeqCst) {
            let samples = source.read(READ_SAMPLES);
            if let Some(error) = source.error() {
                state.set_error(error);
                state.request_stop();
                break;
            }
            if !samples.is_empty() {
                state.set_level(&samples);
                pending.extend_from_slice(&samples);
                last_input = Instant::now();
            }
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
            if last_input.elapsed() >= keepalive && last_emit.elapsed() >= keepalive {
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
        let mut last_sent = 0u64;
        let mut last_errors = 0u64;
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
            let stats = voice.stats();
            if stats.sink_errors > last_errors
                && let Some(error) = voice.last_error()
            {
                state.set_error(error.user_message());
            }
            if stats.sent_samples > last_sent {
                state.clear_error();
            }
            last_errors = stats.sink_errors;
            last_sent = stats.sent_samples;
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
    sink: impl Sink + Send + 'static,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let _done = ThreadDone {
            state: Arc::clone(&state),
        };
        let mut source = match source() {
            Ok(source) => {
                let _ = ready.send(Ok(()));
                source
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
        let mut pipeline = ParallelPipeline::new(engines, sink, languages, MACHINE_QUEUE_CAPACITY)
            .with_pacer(Pacer::new(SAMPLE_RATE, 100))
            .with_pause_control(Arc::clone(&pause));
        pipeline.begin();
        let mut vad = Vad::default();
        let mut pending: Vec<f32> = Vec::new();
        while !state.stop.load(Ordering::SeqCst) {
            let samples = source.read(READ_SAMPLES);
            if let Some(error) = source.error() {
                state.set_error(error);
                break;
            }
            if !samples.is_empty() {
                state.set_level(&samples);
                pending.extend_from_slice(&samples);
            }
            let full = pending.len() / FRAME_SAMPLES * FRAME_SAMPLES;
            if full > 0 {
                let frames: Vec<f32> = pending.drain(..full).collect();
                for frame in frames.chunks(FRAME_SAMPLES) {
                    for segment in vad.push_frame(frame) {
                        pipeline.push_segment(&segment);
                    }
                }
            }
            drain_steps(&pipeline, &state);
            if samples.is_empty() {
                thread::sleep(POLL_INTERVAL);
            }
        }
        // Stop: bez opróżniania VAD i kolejki; potok zamyka wątki szybko.
        pipeline.stop();
    })
}

/// Zbiera kroki potoku do migawki: teksty, opóźnienie, błędy i pominięcia.
fn drain_steps<S: Sink + Send + 'static>(pipeline: &ParallelPipeline<S>, state: &LiveState) {
    while let Ok(step) = pipeline.steps().try_recv() {
        match step {
            Step::Sent(utterance) => {
                state.set_texts(utterance.source_text, utterance.translated_text);
                state.set_latency(utterance.latency);
                state.engine_failures.store(0, Ordering::Relaxed);
                state.clear_error();
            }
            Step::Skipped(error) => {
                let failures = state.engine_failures.fetch_add(1, Ordering::Relaxed) + 1;
                if failures >= ENGINE_FAILURE_LIMIT {
                    state.set_error(format!("silnik wielokrotnie zawiódł: {error}"));
                }
            }
            Step::SinkFailed(error) => state.set_error(error.user_message()),
            Step::Aborted(stage) => state.set_error(format!("potok przerwany na etapie {stage}")),
            _ => {}
        }
    }
    state.set_dropped(pipeline.stats().dropped);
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
}
