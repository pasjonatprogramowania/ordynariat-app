//! Równoległy potok nadawcy: STT, MT, TTS i wyjście w osobnych wątkach (issue #669).
//!
//! Potok sekwencyjny [`crate::pipeline::Pipeline`] zostaje wzorcem zachowania. Tutaj
//! etapy pracują równocześnie, połączone kolejkami o stałej pojemności, które przy
//! przepełnieniu odrzucają najstarszy element. Wątek wyjścia tyka pacerem niezależnie
//! od silników, więc cisza keep-alive płynie także wtedy, gdy TTS jest zajęty (issue #661).
//!
//! Pauza działa na epokach: element niesie epokę, w której wszedł do obróbki, a etap
//! porzuca go, gdy epoka się zmieniła. Reset kontekstu wynika z samej zmiany epoki,
//! a nie z komunikatu w kolejce (komunikat mógłby wypaść przy przepełnieniu).
//!
//! TTS oddaje dźwięk fragmentami (ADR-0127). Elementem kolejki wyjścia jest całe zdanie
//! z własnym kanałem fragmentów, więc przepełnienie odrzuca zdania w całości, a fragmenty
//! dwóch zdań nie mogą się przeplatać.
//!
//! Ograniczenie: [`Sink`] nie ma anulowania, więc `stop()` czeka, aż zablokowane
//! wywołanie `send` wróci (np. [`crate::server_sink::ServerSink`] ponawia połączenie
//! przez nawet 30 s na próbę). Przed każdą kolejną porcją sprawdzany jest stop, więc
//! czeka co najwyżej jedno zablokowane wysłanie. Wątki silników dostają po stopie
//! sekundę; dłużej zablokowane wywołanie (HTTP z ponowieniami) zostaje odłączone,
//! a jego wynik jest odrzucany.

use crate::clock::{Clock, SystemClock};
use crate::pacer::Pacer;
use crate::pipeline::{
    CONTEXT_SENTENCES, EngineError, Engines, Languages, Mode, SpeechTranslator, Stats, Step, Stt,
    Translator, Tts, Utterance,
};
use crate::queue::DropOldestQueue;
use crate::session::{AlreadyLive, BroadcastGuard, BroadcastSlot};
use crate::session_log::{self, State};
use crate::sink::{OUTPUT_SAMPLE_RATE, Sink};
use crate::transcript_filter::is_meaningful_transcript;
use std::collections::VecDeque;
use std::ops::ControlFlow;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// Domyślny odstęp tyknięcia wątku wyjścia (pacer + sink).
const DEFAULT_TICK_INTERVAL: Duration = Duration::from_millis(25);
/// Ile czekamy na zakończenie wątków silników po stopie. Dłużej zablokowane
/// wywołanie (np. HTTP) zostaje odłączone, żeby stop nie czekał na jego limit.
const ENGINE_JOIN_TIMEOUT: Duration = Duration::from_secs(1);

/// Zapas dźwięku przed początkiem zdania (200 ms): drobna przerwa między fragmentami
/// TTS nie rozcina wtedy słowa ciszą.
const PREBUFFER_SAMPLES: usize = OUTPUT_SAMPLE_RATE as usize / 5;

/// Zdanie, którego koniec wypowiedzenia jest dawniejszy, wypada w całości przed każdym etapem
/// i przed odtworzeniem (ADR-0155): po zatorze słuchacz wraca od razu do bieżącej mowy. Limit
/// w czasie, a nie w liczbie zdań, przepuszcza krótkie zdania, które po awarii strumienia
/// wracają naraz.
const MAX_SPEECH_AGE: Duration = Duration::from_secs(20);

/// Stan kolejki współdzielonej między wątkami etapów.
struct QueueState<T> {
    queue: DropOldestQueue<T>,
    /// Producent zakończył pracę: konsument opróżnia resztę i kończy.
    closed: bool,
    /// Potok zatrzymywany: konsument kończy natychmiast.
    stopped: bool,
}

/// Kolejka o stałej pojemności z odrzucaniem najstarszego elementu, bezpieczna wątkami.
struct SharedQueue<T> {
    state: Mutex<QueueState<T>>,
    ready: Condvar,
}

/// Wynik czekania na element kolejki.
enum Pop<T> {
    Item(T),
    Timeout,
    Closed,
}

impl<T> SharedQueue<T> {
    fn shared(capacity: usize) -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(QueueState {
                queue: DropOldestQueue::new(capacity),
                closed: false,
                stopped: false,
            }),
            ready: Condvar::new(),
        })
    }

    /// Blokada odporna na zatrucie po panice wątku silnika.
    fn lock(&self) -> MutexGuard<'_, QueueState<T>> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Dodaje element; zwraca odrzucony najstarszy, jeśli kolejka była pełna.
    fn push(&self, item: T) -> Option<T> {
        let mut state = self.lock();
        if state.closed || state.stopped {
            return Some(item);
        }
        let evicted = state.queue.push(item);
        drop(state);
        self.ready.notify_one();
        evicted
    }

    /// Czeka na najstarszy element; `None` po zamknięciu pustej kolejki albo stopie.
    fn pop(&self) -> Option<T> {
        let mut state = self.lock();
        loop {
            if state.stopped {
                return None;
            }
            if let Some(item) = state.queue.pop() {
                return Some(item);
            }
            if state.closed {
                return None;
            }
            state = self
                .ready
                .wait(state)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
    }

    /// Jak [`Self::pop`], ale czeka najwyżej `timeout` (wątek wyjścia tyka pacerem).
    fn pop_timeout(&self, timeout: Duration) -> Pop<T> {
        let mut state = self.lock();
        if state.stopped {
            return Pop::Closed;
        }
        if let Some(item) = state.queue.pop() {
            return Pop::Item(item);
        }
        if state.closed {
            return Pop::Closed;
        }
        let (mut state, _) = self
            .ready
            .wait_timeout(state, timeout)
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if state.stopped {
            return Pop::Closed;
        }
        if let Some(item) = state.queue.pop() {
            return Pop::Item(item);
        }
        if state.closed {
            Pop::Closed
        } else {
            Pop::Timeout
        }
    }

    /// Czeka do `timeout` (albo do sygnału); używane, gdy kolejka jest zamknięta,
    /// a wątek wyjścia ma dalej tykać pacerem.
    fn wait_timeout(&self, timeout: Duration) {
        let state = self.lock();
        if state.stopped {
            return;
        }
        let _ = self
            .ready
            .wait_timeout(state, timeout)
            .unwrap_or_else(|poisoned| poisoned.into_inner());
    }

    /// Sygnalizuje konsumentowi, że nie będzie już nowych elementów.
    fn close(&self) {
        self.lock().closed = true;
        self.ready.notify_all();
    }

    /// Zatrzymuje konsumenta i budzi go; potok jest kończony.
    fn stop(&self) {
        self.lock().stopped = true;
        self.ready.notify_all();
    }

    /// Liczba oczekujących elementów.
    fn len(&self) -> usize {
        self.lock().queue.len()
    }
}

/// Liczniki współdzielone przez wątki etapów.
#[derive(Default)]
struct SharedStats {
    sent: AtomicU64,
    dropped: AtomicU64,
    failed: AtomicU64,
    sink_errors: AtomicU64,
    pacer_dropped: AtomicU64,
    pacer_lost: AtomicU64,
}

impl SharedStats {
    fn bump(counter: &AtomicU64) {
        counter.fetch_add(1, Ordering::SeqCst);
    }

    fn store_pacer(&self, pacer: &Pacer, withdrawn: u64) {
        let dropped = pacer.dropped_samples();
        self.pacer_dropped.store(dropped, Ordering::SeqCst);
        self.pacer_lost
            .store(dropped.saturating_sub(withdrawn), Ordering::SeqCst);
    }

    fn snapshot(&self) -> Stats {
        Stats {
            sent: self.sent.load(Ordering::SeqCst),
            dropped: self.dropped.load(Ordering::SeqCst),
            failed: self.failed.load(Ordering::SeqCst),
            sink_errors: self.sink_errors.load(Ordering::SeqCst),
            pacer_dropped: self.pacer_dropped.load(Ordering::SeqCst),
            pacer_lost: self.pacer_lost.load(Ordering::SeqCst),
        }
    }
}

/// Migawka pauzy: epoka i czy pauza trwa, z jednego odczytu atomu.
#[derive(Clone, Copy, PartialEq, Eq)]
struct PauseView {
    epoch: u64,
    paused: bool,
}

/// Stan pauzy i epoka w jednej liczbie atomowej: bit 0 = pauza, reszta = epoka.
///
/// Jedna wartość sprawia, że odczyt epoki i wykrycie pauzy nie mogą zostać
/// rozdzielone przez wznowienie: epoka rośnie dokładnie przy wejściu w pauzę,
/// a wznowienie tylko zdejmuje bit. Elementy z poprzedniej epoki są wycofywane
/// bez wkładania komunikatów do kolejek (te mogą wypaść).
///
/// [`PauseControl::set`] podnosi epokę od razu, więc pauza włączona i wyłączona
/// między porcjami wyjścia też wycofuje mowę sprzed niej. Odczyty wykrywają
/// dodatkowo zmianę samej flagi (zgodność z `with_pause_flag`).
#[derive(Debug)]
pub struct PauseControl {
    flag: Arc<AtomicBool>,
    state: AtomicU64,
}

impl PauseControl {
    /// Nowa pauza wyłączona, epoka 0.
    pub fn new() -> Self {
        Self::from_flag(Arc::new(AtomicBool::new(false)))
    }

    /// Pauza dzieląca flagę z innym modułem (np. kontrolerem aplikacji).
    pub fn from_flag(flag: Arc<AtomicBool>) -> Self {
        // Flaga już ustawiona: startujemy w pauzie z podniesioną epoką.
        let state = if flag.load(Ordering::SeqCst) { 3 } else { 0 };
        Self {
            flag,
            state: AtomicU64::new(state),
        }
    }

    /// Współdzielona flaga pauzy (zgodność z dotychczasowym API).
    pub fn flag(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.flag)
    }

    /// Czy pauza trwa; wykrycie zmiany flagi podnosi epokę.
    pub fn is_paused(&self) -> bool {
        self.observe().paused
    }

    /// Bieżąca epoka; wykrycie pauzy podnosi ją.
    pub fn epoch(&self) -> u64 {
        self.observe().epoch
    }

    /// Włącza albo wyłącza pauzę; włączenie podnosi epokę natychmiast.
    pub fn set(&self, paused: bool) {
        self.flag.store(paused, Ordering::SeqCst);
        loop {
            let state = self.state.load(Ordering::SeqCst);
            let next = if paused {
                if state & 1 == 1 {
                    return;
                }
                state + 3
            } else {
                if state & 1 == 0 {
                    return;
                }
                state - 1
            };
            if self
                .state
                .compare_exchange(state, next, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
            {
                return;
            }
        }
    }

    /// Bieżąca migawka; wykrycie pauzy podnosi epokę.
    fn observe(&self) -> PauseView {
        loop {
            let paused_now = self.flag.load(Ordering::SeqCst);
            let state = self.state.load(Ordering::SeqCst);
            let paused = state & 1 == 1;
            if paused == paused_now {
                return PauseView {
                    epoch: state >> 1,
                    paused,
                };
            }
            // Wejście w pauzę: parzysta epoka + 3 = kolejna epoka z bitem pauzy.
            // Wznowienie: nieparzysta - 1 = ta sama epoka bez bitu.
            let next = if paused_now { state + 3 } else { state - 1 };
            if self
                .state
                .compare_exchange(state, next, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
            {
                return PauseView {
                    epoch: next >> 1,
                    paused: paused_now,
                };
            }
        }
    }

    /// Epoka bez podnoszenia (stan wyjścia przy starcie wątku).
    fn current(&self) -> u64 {
        self.state.load(Ordering::SeqCst) >> 1
    }
}

impl Default for PauseControl {
    fn default() -> Self {
        Self::new()
    }
}

/// Zatrzymanie wszystkich kolejek: budzi wątki czekające na element.
type StopQueues = Arc<dyn Fn() + Send + Sync>;

/// Gniazdo transmisji potoku; zwalniane dopiero po zakończeniu wszystkich wątków.
type SharedGuard = Arc<Mutex<Option<BroadcastGuard>>>;

/// Wspólny stan przekazany wątkom: stop, pauza, zegar, liczniki i wyjście kroków.
#[derive(Clone)]
struct Shared {
    stopped: Arc<AtomicBool>,
    clock: Arc<dyn Clock>,
    stats: Arc<SharedStats>,
    steps: Sender<Step>,
    pause: Arc<PauseControl>,
    stop_queues: StopQueues,
}

impl Shared {
    /// Zatrzymuje potok: wątki przestają brać nowe elementy i kończą kolejki.
    fn halt(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        (self.stop_queues)();
    }

    /// Fragment skończył się przed wyjściem: krok dla okna i ślad w dzienniku.
    fn finish(&self, id: u64, step: Step) {
        let (state, note) = match &step {
            Step::Silent => (State::Silent, String::new()),
            Step::Paused => (State::Paused, String::new()),
            Step::Skipped(error) => (State::Failed, error.to_string()),
            Step::SinkFailed(error) => (State::Failed, error.to_string()),
            Step::Idle | Step::Sent(_) => (State::Sent, String::new()),
            Step::Aborted(stage) => (State::Failed, (*stage).to_string()),
        };
        session_log::step(id, state, |row| row.note = note);
        let _ = self.steps.send(step);
    }

    /// Fragment wypadł z kolejki, bo następny krok nie nadążał.
    fn dropped(&self, id: Option<u64>, stage: &str) {
        if let Some(id) = id {
            SharedStats::bump(&self.stats.dropped);
            session_log::step(id, State::Dropped, |row| stage.clone_into(&mut row.note));
        }
    }

    /// Pomija zdanie, które zabrzmiałoby (najwcześniej za `ahead`) po [`MAX_SPEECH_AGE`]
    /// od końca mowy; `true` = pominięte i policzone jako zgubione.
    fn too_old(&self, id: u64, heard: Duration, ahead: Duration, stage: &str) -> bool {
        let old = (self.clock.now() + ahead).saturating_sub(heard) >= MAX_SPEECH_AGE;
        if old {
            self.dropped(Some(id), &format!("za stare ({stage})"));
        }
        old
    }

    /// Kończy potok jawnym błędem etapu.
    ///
    /// Gniazdo transmisji zostaje zajęte do zamknięcia potoku: stare wyjście może
    /// być jeszcze zablokowane w `send`, więc druga transmisja nie może ruszyć obok.
    fn abort(&self, stage: &'static str) {
        // Po stopie wynik spóźnionego silnika jest odrzucany, także jego panika.
        if !self.stopped.load(Ordering::SeqCst) {
            let _ = self.steps.send(Step::Aborted(stage));
        }
        self.halt();
    }
}

/// Segment mowy z epoką pauzy z chwili wejścia do kolejki wejściowej.
struct Segment {
    /// Numer w dzienniku sesji.
    id: u64,
    pcm: Vec<f32>,
    /// Koniec mowy w czasie zegara potoku; zdanie niesie go aż do wyjścia.
    heard: Duration,
    epoch: u64,
}

/// Wynik STT podany dalej do MT.
struct SttOutput {
    /// Numer w dzienniku sesji.
    id: u64,
    text: String,
    stt_time: Duration,
    heard: Duration,
    /// Epoka pauzy, w której element wszedł do obróbki.
    epoch: u64,
}

/// Wynik MT podany dalej do TTS.
struct MtOutput {
    /// Numer w dzienniku sesji.
    id: u64,
    source_text: String,
    translated_text: String,
    stt_time: Duration,
    mt_time: Duration,
    heard: Duration,
    epoch: u64,
}

/// Zdarzenie zdania w drodze z TTS do wyjścia; zamknięty kanał bez `End` = przerwane.
enum ClipEvent {
    Audio(Vec<f32>),
    End(Result<(), EngineError>),
}

/// Zdanie podane do wątku wyjścia, gdy tylko powstał pierwszy fragment dźwięku.
struct SinkInput {
    /// Numer w dzienniku sesji.
    id: u64,
    source_text: String,
    translated_text: String,
    clip: Receiver<ClipEvent>,
    stt_time: Duration,
    mt_time: Duration,
    tts_time: Duration,
    heard: Duration,
    epoch: u64,
}

/// Zdanie właśnie nadawane przez wątek wyjścia.
struct Playing {
    item: SinkInput,
    /// Dźwięk odebrany z TTS, jeszcze nieoddany pacerowi.
    pending: Vec<f32>,
    /// Próbki oddane do wyjścia.
    samples: usize,
    /// Czas od końca mowy do pierwszego dźwięku na wyjściu.
    latency: Option<Duration>,
    /// Wynik syntezy; `None`, dopóki trwa.
    end: Option<Result<(), EngineError>>,
}

impl Playing {
    fn new(item: SinkInput) -> Self {
        Self {
            item,
            pending: Vec::new(),
            samples: 0,
            latency: None,
            end: None,
        }
    }

    /// Zapisuje oddanie `samples` próbek, które zabrzmią o `plays_at`; pierwsze oddanie
    /// wyznacza opóźnienie zdania. `true` = to było pierwsze oddanie.
    fn mark_sent(&mut self, samples: usize, plays_at: Duration) -> bool {
        self.samples += samples;
        let first = self.latency.is_none();
        if first {
            self.latency = Some(plays_at.saturating_sub(self.item.heard));
        }
        first
    }

    /// Oddaje pacerowi zebrany dźwięk: początek po zapasie i zawsze tylko tyle, ile jest
    /// miejsca, żeby nowy dźwięk nie wypchnął z bufora niezagranej mowy.
    fn feed(&mut self, pacer: &mut Pacer, waiting: &mut Waiting, now: Duration) {
        let started = self.latency.is_some();
        if !started && self.end.is_none() && self.pending.len() < PREBUFFER_SAMPLES {
            return;
        }
        let count = self.pending.len().min(pacer.free_samples());
        if count == 0 && !self.pending.is_empty() {
            return;
        }
        let from = pacer.fed_samples();
        let plays_at = now + buffered(pacer);
        pacer.feed(&self.pending[..count]);
        self.pending.drain(..count);
        if self.mark_sent(count, plays_at) {
            waiting.begin(self.item.id, from);
        }
    }
}

/// Ile dźwięku czeka w buforze pacera przed następnym.
pub(crate) fn buffered(pacer: &Pacer) -> Duration {
    Duration::from_secs_f64(pacer.pending_samples() as f64 / f64::from(OUTPUT_SAMPLE_RATE))
}

/// Zdanie, którego dźwięk jest w buforze pacera. Miejsca liczy [`Pacer::fed_samples`].
struct Buffered {
    /// Numer w dzienniku sesji.
    id: u64,
    from: u64,
    /// Koniec zdania; `None`, dopóki trwa jego synteza.
    until: Option<u64>,
    heard: bool,
}

/// Zdania w buforze pacera, od najstarszego. Dziennik dostaje „słychać” i „nadane” dopiero
/// wtedy, gdy ich dźwięk naprawdę wyszedł z bufora.
#[derive(Default)]
struct Waiting(VecDeque<Buffered>);

impl Waiting {
    fn begin(&mut self, id: u64, from: u64) {
        self.0.push_back(Buffered {
            id,
            from,
            until: None,
            heard: false,
        });
    }

    fn end(&mut self, id: u64, until: u64) {
        if let Some(sentence) = self.0.iter_mut().find(|sentence| sentence.id == id) {
            sentence.until = Some(until);
        }
    }

    /// Zdanie zakończone inaczej (błąd, pauza) ma już swój ostatni krok w dzienniku, nawet
    /// gdy jego początek jeszcze wychodzi z bufora.
    fn forget(&mut self, id: u64) {
        self.0.retain(|sentence| sentence.id != id);
    }

    /// Zapisuje kroki zdań, gdy z bufora wyszło już `left` próbek.
    fn advance(&mut self, left: u64) {
        for sentence in &mut self.0 {
            if !sentence.heard && left > sentence.from {
                sentence.heard = true;
                session_log::step(sentence.id, State::Playing, |_| {});
            }
        }
        while let Some(sentence) = self.0.front()
            && sentence.until.is_some_and(|until| left >= until)
        {
            session_log::step(sentence.id, State::Sent, |_| {});
            self.0.pop_front();
        }
    }

    /// Pauza wyrzuciła bufor: tych zdań nikt nie usłyszy do końca.
    fn withdraw(&mut self) {
        for sentence in self.0.drain(..) {
            session_log::step(sentence.id, State::Paused, |_| {});
        }
    }
}

/// Uchwyty wątków i kolejki jednego uruchomionego potoku.
struct Workers {
    input: Arc<SharedQueue<Segment>>,
    mt: Arc<SharedQueue<SttOutput>>,
    tts: Arc<SharedQueue<MtOutput>>,
    sink: Arc<SharedQueue<SinkInput>>,
    shared: Shared,
    /// Wątki STT, MT i TTS; zablokowany po stopie zostaje odłączony.
    engine_handles: Vec<JoinHandle<()>>,
    /// Wątek wyjścia; kończymy go zawsze, żeby zamknąć enkoder i sink.
    sink_handle: JoinHandle<()>,
}

/// Równoległy potok nadawcy: STT → MT → TTS → wyjście w osobnych wątkach.
///
/// API wejścia i wyjścia jest jak w [`crate::pipeline::Pipeline`], ale etapy pracują
/// równocześnie: kolejne zdanie może być transkrybowane, gdy poprzednie jest
/// tłumaczone albo syntezowane. Kolejność zdań na wyjściu jest kolejnością wejścia.
pub struct ParallelPipeline<S: Sink> {
    /// Zajęte gniazdo transmisji; `None` dla potoku utworzonego przez [`Self::new`].
    guard: SharedGuard,
    engines: Option<Engines>,
    speech_translator: Option<Box<dyn SpeechTranslator + Send>>,
    sink: Option<S>,
    languages: Option<Languages>,
    capacity: usize,
    clock: Arc<dyn Clock>,
    pacer: Option<Pacer>,
    pause_control: Arc<PauseControl>,
    tick_interval: Duration,
    stats: Arc<SharedStats>,
    steps_tx: Option<Sender<Step>>,
    steps_rx: Receiver<Step>,
    workers: Option<Workers>,
}

impl<S: Sink + Send + 'static> ParallelPipeline<S> {
    /// Nowy potok; `queue_capacity` = ile wypowiedzi czeka na każdym etapie.
    ///
    /// Wątki startują przy [`Self::begin`] albo pierwszym [`Self::push_segment`],
    /// więc konfigurację (`with_*`) można podać po utworzeniu.
    pub fn new(engines: Engines, sink: S, languages: Languages, queue_capacity: usize) -> Self {
        let (steps_tx, steps_rx) = mpsc::channel();
        Self {
            guard: Arc::new(Mutex::new(None)),
            engines: Some(engines),
            speech_translator: None,
            sink: Some(sink),
            languages: Some(languages),
            capacity: queue_capacity.max(1),
            clock: Arc::new(SystemClock::new()),
            pacer: None,
            pause_control: Arc::new(PauseControl::new()),
            tick_interval: DEFAULT_TICK_INTERVAL,
            stats: Arc::new(SharedStats::default()),
            steps_tx: Some(steps_tx),
            steps_rx,
            workers: None,
        }
    }

    /// Zajmuje `slot` (druga transmisja → [`AlreadyLive`]) i tworzy potok równoległy.
    pub fn start(
        slot: &BroadcastSlot,
        engines: Engines,
        sink: S,
        languages: Languages,
        queue_capacity: usize,
    ) -> Result<Self, AlreadyLive> {
        let guard = slot.try_start()?;
        let pipeline = Self::new(engines, sink, languages, queue_capacity);
        *pipeline
            .guard
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(guard);
        Ok(pipeline)
    }

    /// Podmienia zegar pomiaru czasu (testy deterministyczne).
    pub fn with_clock(mut self, clock: Box<dyn Clock>) -> Self {
        self.clock = Arc::from(clock);
        self
    }

    /// Współdzielona flaga pauzy tłumaczenia („Wycisz tłumaczenie (pieśń/cisza)”).
    pub fn pause_flag(&self) -> Arc<AtomicBool> {
        self.pause_control.flag()
    }

    /// Włącza tłumaczenie mowy w jednym kroku (zamiast STT + MT). Domyślnie brak.
    ///
    /// `Engines` celowo zostaje bez zmian: jego literały w testach i innych
    /// crate'ach muszą dalej się kompilować.
    pub fn with_speech_translator(
        mut self,
        speech_translator: Box<dyn SpeechTranslator + Send>,
    ) -> Self {
        self.speech_translator = Some(speech_translator);
        self
    }

    /// Podłącza zewnętrzną flagę pauzy (np. z kontrolera aplikacji desktop).
    pub fn with_pause_flag(mut self, flag: Arc<AtomicBool>) -> Self {
        self.pause_control = Arc::new(PauseControl::from_flag(flag));
        self
    }

    /// Podłącza współdzieloną pauzę z natychmiastowym podnoszeniem epoki
    /// ([`PauseControl::set`]) zamiast wykrywania flagi przy odczycie.
    pub fn with_pause_control(mut self, control: Arc<PauseControl>) -> Self {
        self.pause_control = control;
        self
    }

    /// Włącza pacing wyjścia i ciszę keep-alive (tryb maszynowy). Domyślnie brak.
    pub fn with_pacer(mut self, pacer: Pacer) -> Self {
        self.pacer = Some(pacer);
        self
    }

    /// Odstęp tyknięcia wątku wyjścia (domyślnie 25 ms; testy mogą skrócić).
    pub fn with_tick_interval(mut self, interval: Duration) -> Self {
        self.tick_interval = interval.max(Duration::from_millis(1));
        self
    }

    /// Uruchamia wątki potoku bez pierwszego segmentu.
    ///
    /// Dzięki temu cisza keep-alive płynie jeszcze przed pierwszą wypowiedzią,
    /// a [`Self::finish_input`] działa, zanim cokolwiek przyjdzie. [`Self::push_segment`]
    /// uruchamia potok sam, gdy [`Self::begin`] nie było wywołane.
    pub fn begin(&mut self) {
        self.ensure_started();
    }

    /// Przyjmuje kolejny segment mowy (16 kHz mono, już pocięty przez VAD).
    ///
    /// Epoka jest stemplowana tutaj, pod tym samym atomem, który widzi pauza,
    /// i tutaj segment jest odrzucany, gdy pauza trwa: kolejka nie odda po
    /// wznowieniu mowy sprzed pauzy ani wrzuconej w jej trakcie.
    pub fn push_segment(&mut self, pcm: &[f32]) {
        self.push_segment_aged(pcm, Duration::ZERO);
    }

    /// Jak [`Self::push_segment`], gdy mowa skończyła się `age` temu.
    pub fn push_segment_aged(&mut self, pcm: &[f32], age: Duration) {
        self.ensure_started();
        let Some(workers) = &self.workers else {
            return;
        };
        let pause = workers.shared.pause.observe();
        if pause.paused {
            let _ = workers.shared.steps.send(Step::Paused);
            return;
        }
        let evicted = workers.input.push(Segment {
            id: caught(pcm),
            pcm: pcm.to_vec(),
            heard: workers.shared.clock.now().saturating_sub(age),
            epoch: pause.epoch,
        });
        workers
            .shared
            .dropped(evicted.map(|segment| segment.id), "rozpoznawanie");
    }

    /// Wkłada tekst ukończonej wypowiedzi rozpoznawania strumieniowego do etapu
    /// tłumaczenia: ta sama droga co wynik STT (filtr transkryptu, reguła epoki
    /// pauzy, kontekst, kroki i liczniki). `epoch` to epoka pierwszego Interim
    /// wypowiedzi (bez Interim: epoka finału), więc tekst sprzed pauzy odpada.
    ///
    /// Czas STT jest zerowy: tekst przyszedł już rozpoznany.
    pub fn push_transcript(&mut self, text: &str, epoch: u64) {
        self.push_transcript_aged(text, epoch, Duration::ZERO);
    }

    /// Jak [`Self::push_transcript`], gdy mowa skończyła się `age` temu.
    pub fn push_transcript_aged(&mut self, text: &str, epoch: u64, age: Duration) {
        self.ensure_started();
        let Some(workers) = &self.workers else {
            return;
        };
        let heard = workers.shared.clock.now().saturating_sub(age);
        forward_transcript(
            &workers.mt,
            &workers.shared,
            caught(&[]),
            text,
            Duration::ZERO,
            heard,
            epoch,
        );
    }

    /// Koniec wejścia: kolejki opróżniają się; wątek wyjścia z pacerem tyka dalej
    /// ciszę keep-alive aż do [`Self::stop`].
    pub fn finish_input(&mut self) {
        self.ensure_started();
        if let Some(workers) = &self.workers {
            workers.input.close();
        }
    }

    /// Liczba segmentów czekających w kolejce wejściowej.
    pub fn queued(&self) -> usize {
        self.workers
            .as_ref()
            .map_or(0, |workers| workers.input.len())
    }

    /// Liczniki do UI.
    pub fn stats(&self) -> Stats {
        self.stats.snapshot()
    }

    /// Odbiornik kroków potoku (kolejność zdania zachowana dla wysłanych).
    pub fn steps(&self) -> &Receiver<Step> {
        &self.steps_rx
    }

    /// Kończy transmisję, zwalnia `BroadcastSlot` i zwraca liczniki statystyk.
    pub fn stop(mut self) -> Stats {
        self.shutdown()
    }

    /// Uruchamia wątki przy pierwszym wejściu (konfiguracja `with_*` już podana).
    fn ensure_started(&mut self) {
        if self.workers.is_some() {
            return;
        }
        let (Some(engines), Some(sink), Some(languages), Some(steps)) = (
            self.engines.take(),
            self.sink.take(),
            self.languages.take(),
            self.steps_tx.take(),
        ) else {
            return;
        };
        let Engines {
            mode,
            stt,
            translator,
            tts,
        } = engines;
        let stopped = Arc::new(AtomicBool::new(false));
        let pause = Arc::clone(&self.pause_control);
        let input = SharedQueue::shared(self.capacity);
        let mt = SharedQueue::shared(self.capacity);
        let tts_queue = SharedQueue::shared(self.capacity);
        let sink_queue = SharedQueue::shared(self.capacity);
        let stop_queues: StopQueues = {
            let input = Arc::clone(&input);
            let mt = Arc::clone(&mt);
            let tts = Arc::clone(&tts_queue);
            let sink = Arc::clone(&sink_queue);
            Arc::new(move || {
                input.stop();
                mt.stop();
                tts.stop();
                sink.stop();
            })
        };
        let shared = Shared {
            stopped: Arc::clone(&stopped),
            clock: Arc::clone(&self.clock),
            stats: Arc::clone(&self.stats),
            steps,
            pause,
            stop_queues,
        };
        let mut engine_handles = Vec::with_capacity(3);

        engine_handles.push({
            let shared = shared.clone();
            let input = Arc::clone(&input);
            let mt = Arc::clone(&mt);
            let tts_queue = Arc::clone(&tts_queue);
            let languages = languages.clone();
            let speech_translator = self.speech_translator.take();
            thread::spawn(move || {
                stt_worker(
                    stt,
                    speech_translator,
                    input,
                    mt,
                    tts_queue,
                    languages,
                    shared,
                )
            })
        });
        engine_handles.push({
            let shared = shared.clone();
            let mt = Arc::clone(&mt);
            let tts_queue = Arc::clone(&tts_queue);
            let languages = languages.clone();
            thread::spawn(move || mt_worker(translator, mt, tts_queue, languages, shared))
        });
        engine_handles.push({
            let shared = shared.clone();
            let tts_queue = Arc::clone(&tts_queue);
            let sink_queue = Arc::clone(&sink_queue);
            let target = languages.target.clone();
            thread::spawn(move || tts_worker(tts, tts_queue, sink_queue, target, shared))
        });
        let sink_handle = {
            let shared = shared.clone();
            let sink_queue = Arc::clone(&sink_queue);
            let pacer = self.pacer.take();
            let tick_interval = self.tick_interval;
            thread::spawn(move || sink_worker(sink, sink_queue, pacer, mode, tick_interval, shared))
        };

        self.workers = Some(Workers {
            input,
            mt,
            tts: tts_queue,
            sink: sink_queue,
            shared,
            engine_handles,
            sink_handle,
        });
    }
}

impl<S: Sink> ParallelPipeline<S> {
    /// Zatrzymuje wątki i zwraca końcowe liczniki (idempotentne dla `Drop`).
    fn shutdown(&mut self) -> Stats {
        if let Some(workers) = self.workers.take() {
            workers.shared.stopped.store(true, Ordering::SeqCst);
            workers.input.stop();
            workers.mt.stop();
            workers.tts.stop();
            workers.sink.stop();
            // Silniki dostają chwilę na zakończenie. Wywołanie zablokowane
            // (np. żądanie HTTP) zostaje odłączone zamiast trzymać stop():
            // wątek sprawdza stop po powrocie i odrzuca wynik.
            let deadline = Instant::now() + ENGINE_JOIN_TIMEOUT;
            for handle in workers.engine_handles {
                while !handle.is_finished() && Instant::now() < deadline {
                    thread::sleep(Duration::from_millis(2));
                }
                if handle.is_finished() {
                    let _ = handle.join();
                }
            }
            // Wyjście kończymy zawsze: po stopie nic już nie wysyła,
            // a zakończenie wątku zamyka enkoder i sink.
            let _ = workers.sink_handle.join();
        }
        let guard = self
            .guard
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
        drop(guard);
        self.stats.snapshot()
    }
}

impl<S: Sink> Drop for ParallelPipeline<S> {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// Uruchamia etap silnika; panika kończy cały potok jawnym błędem etapu.
fn run_stage<T>(stage: &'static str, shared: &Shared, work: impl FnOnce() -> T) -> Option<T> {
    match catch_unwind(AssertUnwindSafe(work)) {
        Ok(value) => Some(value),
        Err(_) => {
            shared.abort(stage);
            None
        }
    }
}

/// Numer nowego fragmentu mowy 16 kHz w dzienniku.
fn caught(pcm: &[f32]) -> u64 {
    let energy: f32 = pcm.iter().map(|sample| sample * sample).sum();
    session_log::caught(
        Duration::from_secs_f32(pcm.len() as f32 / 16_000.0),
        (energy / pcm.len().max(1) as f32).sqrt(),
    )
}

/// Dopisuje zdanie do kontekstu tłumaczenia, trzymając najwyżej [`CONTEXT_SENTENCES`].
fn push_context(context: &mut Vec<String>, sentence: String) {
    if context.len() == CONTEXT_SENTENCES {
        context.remove(0);
    }
    context.push(sentence);
}

/// Wspólna droga tekstu wypowiedzi do etapu tłumaczenia: filtr transkryptu,
/// reguła epoki pauzy, kolejka MT i liczniki. Korzystają z niej STT i strumień.
#[allow(clippy::too_many_arguments)]
fn forward_transcript(
    mt: &SharedQueue<SttOutput>,
    shared: &Shared,
    id: u64,
    text: &str,
    stt_time: Duration,
    heard: Duration,
    epoch: u64,
) {
    let text = text.trim().to_owned();
    session_log::step(id, State::Heard, |row| {
        row.source.clone_from(&text);
        row.stt_ms = session_log::ms(stt_time);
    });
    // Śpiew, organy i cisza: transkrypt bez treści nie idzie do MT/TTS.
    if text.is_empty() || !is_meaningful_transcript(&text) {
        shared.finish(id, Step::Silent);
        return;
    }
    let pause_now = shared.pause.observe();
    if pause_now.paused || epoch != pause_now.epoch {
        shared.finish(id, Step::Paused);
        return;
    }
    let evicted = mt.push(SttOutput {
        id,
        text,
        stt_time,
        heard,
        epoch,
    });
    shared.dropped(evicted.map(|item| item.id), "tłumaczenie");
}

/// Wątek STT: segment → tekst (albo krok wyjściowy), potem kolejka MT.
///
/// Gdy jest tłumacz mowy, jedno wywołanie daje tekst źródłowy i docelowy:
/// segment idzie prosto do kolejki TTS, a STT i MT są pomijane.
#[allow(clippy::too_many_arguments)]
fn stt_worker(
    mut stt: Box<dyn Stt + Send>,
    mut speech: Option<Box<dyn SpeechTranslator + Send>>,
    input: Arc<SharedQueue<Segment>>,
    mt: Arc<SharedQueue<SttOutput>>,
    tts: Arc<SharedQueue<MtOutput>>,
    languages: Languages,
    shared: Shared,
) {
    let mut context: Vec<String> = Vec::new();
    let mut context_epoch = shared.pause.current();
    while let Some(segment) = input.pop() {
        if shared.stopped.load(Ordering::SeqCst) {
            break;
        }
        // Segment niesie epokę z chwili wejścia do kolejki; zmiana epoki (pauza)
        // wycofuje go, nawet jeśli pauza zdążyła już minąć.
        let pause = shared.pause.observe();
        if pause.paused || segment.epoch != pause.epoch {
            shared.finish(segment.id, Step::Paused);
            continue;
        }
        if pause.epoch != context_epoch {
            context.clear();
            context_epoch = pause.epoch;
        }
        if shared.too_old(segment.id, segment.heard, Duration::ZERO, "rozpoznawanie") {
            continue;
        }
        session_log::work_on(segment.id);
        if let Some(speech) = speech.as_mut() {
            let speech_start = shared.clock.now();
            let Some(result) = run_stage("STT", &shared, || {
                speech.translate_speech(
                    &segment.pcm,
                    &languages.source,
                    &languages.target,
                    &context,
                )
            }) else {
                break;
            };
            // Stop w trakcie wywołania: wynik odrzucony, nic nie idzie dalej.
            if shared.stopped.load(Ordering::SeqCst) {
                break;
            }
            let speech_end = shared.clock.now();
            let translation = match result {
                Ok(translation) => translation,
                Err(error) => {
                    SharedStats::bump(&shared.stats.failed);
                    shared.finish(segment.id, Step::Skipped(error));
                    continue;
                }
            };
            let source_text = translation.source_text.trim().to_owned();
            let translated_text = translation.translated_text.trim().to_owned();
            // Filtr transkryptu działa na tekście źródłowym, jak przy STT.
            if source_text.is_empty() || !is_meaningful_transcript(&source_text) {
                shared.finish(segment.id, Step::Silent);
                continue;
            }
            // Puste tłumaczenie to brak mowy: bez TTS i bez kontekstu.
            if translated_text.is_empty() {
                shared.finish(segment.id, Step::Silent);
                continue;
            }
            let pause_now = shared.pause.observe();
            if pause_now.paused || pause.epoch != pause_now.epoch {
                shared.finish(segment.id, Step::Paused);
                continue;
            }
            session_log::step(segment.id, State::Translated, |row| {
                row.source.clone_from(&source_text);
                row.translated.clone_from(&translated_text);
                row.stt_ms = session_log::ms(speech_end - speech_start);
            });
            push_context(&mut context, source_text.clone());
            let evicted = tts.push(MtOutput {
                id: segment.id,
                source_text,
                translated_text,
                // Cały czas jednego wywołania liczymy jako STT; MT nie było.
                stt_time: speech_end - speech_start,
                mt_time: Duration::ZERO,
                heard: segment.heard,
                epoch: pause.epoch,
            });
            shared.dropped(evicted.map(|item| item.id), "głos");
            continue;
        }
        let stt_start = shared.clock.now();
        let Some(result) = run_stage("STT", &shared, || {
            stt.transcribe(&segment.pcm, &languages.source)
        }) else {
            break;
        };
        if shared.stopped.load(Ordering::SeqCst) {
            break;
        }
        let stt_end = shared.clock.now();
        let text = match result {
            Ok(text) => text,
            Err(error) => {
                SharedStats::bump(&shared.stats.failed);
                shared.finish(segment.id, Step::Skipped(error));
                continue;
            }
        };
        forward_transcript(
            &mt,
            &shared,
            segment.id,
            &text,
            stt_end - stt_start,
            segment.heard,
            pause.epoch,
        );
    }
    mt.close();
}

/// Wątek MT: tekst źródłowy → tłumaczenie z kontekstem ostatnich zdań.
fn mt_worker(
    mut translator: Box<dyn Translator + Send>,
    mt: Arc<SharedQueue<SttOutput>>,
    tts: Arc<SharedQueue<MtOutput>>,
    languages: Languages,
    shared: Shared,
) {
    let mut context: Vec<String> = Vec::new();
    let mut context_epoch = shared.pause.current();
    while let Some(item) = mt.pop() {
        if shared.stopped.load(Ordering::SeqCst) {
            break;
        }
        let pause = shared.pause.observe();
        if pause.paused || item.epoch != pause.epoch {
            shared.finish(item.id, Step::Paused);
            continue;
        }
        // Reset kontekstu wynika ze zmiany epoki, nie z komunikatu w kolejce.
        if pause.epoch != context_epoch {
            context.clear();
            context_epoch = pause.epoch;
        }
        if shared.too_old(item.id, item.heard, Duration::ZERO, "tłumaczenie") {
            continue;
        }
        session_log::work_on(item.id);
        let mt_start = shared.clock.now();
        let Some(result) = run_stage("MT", &shared, || {
            translator.translate_with_context(
                &item.text,
                &languages.source,
                &languages.target,
                &context,
            )
        }) else {
            break;
        };
        if shared.stopped.load(Ordering::SeqCst) {
            break;
        }
        let mt_end = shared.clock.now();
        let translated_text = match result {
            Ok(translated) => translated.trim().to_owned(),
            Err(error) => {
                SharedStats::bump(&shared.stats.failed);
                shared.finish(item.id, Step::Skipped(error));
                continue;
            }
        };
        // Puste tłumaczenie to brak mowy: bez TTS i bez kontekstu.
        if translated_text.is_empty() {
            shared.finish(item.id, Step::Silent);
            continue;
        }
        let pause_now = shared.pause.observe();
        if pause_now.paused || item.epoch != pause_now.epoch {
            shared.finish(item.id, Step::Paused);
            continue;
        }
        session_log::step(item.id, State::Translated, |row| {
            row.translated.clone_from(&translated_text);
            row.mt_ms = session_log::ms(mt_end - mt_start);
        });
        push_context(&mut context, item.text.clone());
        let evicted = tts.push(MtOutput {
            id: item.id,
            source_text: item.text,
            translated_text,
            stt_time: item.stt_time,
            mt_time: mt_end - mt_start,
            heard: item.heard,
            epoch: item.epoch,
        });
        shared.dropped(evicted.map(|item| item.id), "głos");
    }
    tts.close();
}

/// Wątek TTS: tłumaczenie → fragmenty mowy; zdanie trafia do kolejki wyjścia z pierwszym.
fn tts_worker(
    mut tts: Box<dyn Tts + Send>,
    tts_queue: Arc<SharedQueue<MtOutput>>,
    sink_queue: Arc<SharedQueue<SinkInput>>,
    target: String,
    shared: Shared,
) {
    while let Some(item) = tts_queue.pop() {
        if shared.stopped.load(Ordering::SeqCst) {
            break;
        }
        let pause = shared.pause.observe();
        if pause.paused || item.epoch != pause.epoch {
            shared.finish(item.id, Step::Paused);
            continue;
        }
        // Puste tłumaczenie z dowolnej ścieżki: bez syntezy.
        if item.translated_text.trim().is_empty() {
            shared.finish(item.id, Step::Silent);
            continue;
        }
        if shared.too_old(item.id, item.heard, Duration::ZERO, "głos") {
            continue;
        }
        session_log::work_on(item.id);
        let tts_start = shared.clock.now();
        let withdrawn = || {
            let now = shared.pause.observe();
            now.paused || item.epoch != now.epoch
        };
        // Kanał zdania powstaje z pierwszym fragmentem; od tej chwili o wyniku
        // zdania informuje wątek wyjścia, żeby każde miało dokładnie jeden krok.
        let mut clip: Option<Sender<ClipEvent>> = None;
        let mut emit = |pcm: Vec<f32>| {
            if shared.stopped.load(Ordering::SeqCst) || withdrawn() {
                return ControlFlow::Break(());
            }
            if let Some(clip) = &clip {
                // Wyjście porzuciło zdanie: reszta syntezy jest zbędna.
                return match clip.send(ClipEvent::Audio(pcm)) {
                    Ok(()) => ControlFlow::Continue(()),
                    Err(_) => ControlFlow::Break(()),
                };
            }
            let (sender, receiver) = mpsc::channel();
            let _ = sender.send(ClipEvent::Audio(pcm));
            clip = Some(sender);
            let ready = shared.clock.now();
            session_log::step(item.id, State::Voiced, |row| {
                row.tts_ms = session_log::ms(ready - tts_start);
            });
            let evicted = sink_queue.push(SinkInput {
                id: item.id,
                source_text: item.source_text.clone(),
                translated_text: item.translated_text.clone(),
                clip: receiver,
                stt_time: item.stt_time,
                mt_time: item.mt_time,
                tts_time: ready - tts_start,
                heard: item.heard,
                epoch: item.epoch,
            });
            shared.dropped(evicted.map(|item| item.id), "odtwarzanie");
            ControlFlow::Continue(())
        };
        let Some(result) = run_stage("TTS", &shared, || {
            tts.synthesize_streaming(&item.translated_text, &target, &mut emit)
        }) else {
            break;
        };
        if shared.stopped.load(Ordering::SeqCst) {
            break;
        }
        match (clip, result) {
            // Zdanie wycofane pauzą zostaje bez `End`: wyjście zgłosi `Paused`.
            (Some(clip), result) => {
                if !withdrawn() {
                    let _ = clip.send(ClipEvent::End(result));
                }
            }
            (None, Err(error)) => {
                SharedStats::bump(&shared.stats.failed);
                shared.finish(item.id, Step::Skipped(error));
            }
            (None, Ok(())) => {
                let step = if withdrawn() {
                    Step::Paused
                } else {
                    Step::Silent
                };
                shared.finish(item.id, step);
            }
        }
    }
    sink_queue.close();
}

/// Wysyła porcje, sprawdzając stop przed każdą, a pauzę przed każdą porcją mowy.
///
/// Cisza keep-alive płynie także w pauzie (strumień nie może zamilknąć), więc
/// pauza zatrzymuje tylko porcje z próbkami mowy. `false` = przerwano przez
/// pauzę albo stop: reszta porcji nie wyszła, a wywołujący wraca do początku pętli.
fn send_frames<S: Sink>(
    sink: &mut S,
    frames: Vec<Vec<f32>>,
    stats: &SharedStats,
    steps: &Sender<Step>,
    stopped: &AtomicBool,
    pause: &PauseControl,
    epoch: u64,
) -> bool {
    for frame in frames {
        if stopped.load(Ordering::SeqCst) {
            return false;
        }
        let now = pause.observe();
        let speech = frame.iter().any(|sample| *sample != 0.0);
        if speech && (now.paused || now.epoch != epoch) {
            return false;
        }
        if let Err(error) = sink.send(&frame) {
            SharedStats::bump(&stats.sink_errors);
            // Po stopie błąd zablokowanej wysyłki już nie trafia do migawki.
            if !stopped.load(Ordering::SeqCst) {
                let _ = steps.send(Step::SinkFailed(error));
            }
        }
    }
    true
}

/// Wątek wyjścia: pacer + sink, tykający niezależnie od silników.
///
/// Cała pętla jest pod `catch_unwind`: panika wyjścia albo pacera kończy potok
/// jawnym krokiem `Aborted("Sink")` i zatrzymuje silniki, tak jak ich panika.
fn sink_worker<S: Sink>(
    mut sink: S,
    queue: Arc<SharedQueue<SinkInput>>,
    mut pacer: Option<Pacer>,
    mode: Mode,
    tick_interval: Duration,
    shared: Shared,
) {
    /// Buduje krok wysłanej wypowiedzi z licznikiem `seq`.
    fn sent_step(stats: &SharedStats, mode: Mode, sentence: Playing) -> Step {
        let seq = stats.sent.fetch_add(1, Ordering::SeqCst) + 1;
        let item = sentence.item;
        Step::Sent(Utterance {
            seq,
            mode,
            source_text: item.source_text,
            translated_text: item.translated_text,
            samples: sentence.samples,
            stt_time: item.stt_time,
            mt_time: item.mt_time,
            tts_time: item.tts_time,
            latency: sentence.latency.unwrap_or_default(),
        })
    }

    let work = || {
        let mut pacer_epoch = shared.pause.current();
        // Próbki wycofane pauzą: pominięte celowo, więc nie są zgubioną mową.
        let mut withdrawn = 0u64;
        let mut playing: Option<Playing> = None;
        let mut waiting = Waiting::default();
        loop {
            if shared.stopped.load(Ordering::SeqCst) {
                break;
            }
            // Pauza: mowa już w buforze pacera nie może zabrzmieć po pauzie.
            let pause = shared.pause.observe();
            if pause.epoch != pacer_epoch {
                // Zdanie w trakcie nadawania dostanie swój krok niżej.
                if let Some(sentence) = &playing {
                    waiting.forget(sentence.item.id);
                }
                waiting.withdraw();
                if let Some(pacer) = pacer.as_mut() {
                    withdrawn += pacer.discard() as u64;
                    shared.stats.store_pacer(pacer, withdrawn);
                }
                pacer_epoch = pause.epoch;
            }
            if let Some(sentence) = &playing
                && (pause.paused || sentence.item.epoch != pause.epoch)
            {
                shared.finish(sentence.item.id, Step::Paused);
                playing = None;
            }
            let Some(sentence) = playing.as_mut() else {
                match queue.pop_timeout(tick_interval) {
                    Pop::Item(item) => {
                        let ahead = pacer.as_ref().map_or(Duration::ZERO, buffered);
                        // Mowę sprzed pauzy zgłosi początek pętli: to nie jest zguba.
                        let current = !pause.paused && item.epoch == pause.epoch;
                        if !current || !shared.too_old(item.id, item.heard, ahead, "odtwarzanie") {
                            playing = Some(Playing::new(item));
                        }
                    }
                    Pop::Timeout => {
                        if let Some(pacer) = pacer.as_mut() {
                            let frames = pacer.tick(shared.clock.now());
                            let all_out = send_frames(
                                &mut sink,
                                frames,
                                &shared.stats,
                                &shared.steps,
                                &shared.stopped,
                                &shared.pause,
                                pacer_epoch,
                            );
                            if all_out {
                                waiting.advance(pacer.left_samples());
                            }
                            shared.stats.store_pacer(pacer, withdrawn);
                        }
                    }
                    Pop::Closed => {
                        match pacer.as_mut() {
                            // Kolejka zamknięta, ale wyjście ma zostać otwarte: dalej tykamy
                            // ciszę keep-alive i dopełniamy bufor TTS, aż do stop().
                            Some(pacer) => {
                                let frames = pacer.tick(shared.clock.now());
                                let all_out = send_frames(
                                    &mut sink,
                                    frames,
                                    &shared.stats,
                                    &shared.steps,
                                    &shared.stopped,
                                    &shared.pause,
                                    pacer_epoch,
                                );
                                if all_out {
                                    waiting.advance(pacer.left_samples());
                                }
                                queue.wait_timeout(tick_interval);
                            }
                            None => break,
                        }
                    }
                }
                continue;
            };
            // Najwyżej jedno tyknięcie czekania: cisza keep-alive płynie też między
            // fragmentami, a po końcu syntezy reszta czeka tylko na miejsce w pacerze.
            let event = if sentence.end.is_some() {
                queue.wait_timeout(tick_interval);
                Err(RecvTimeoutError::Timeout)
            } else {
                sentence.item.clip.recv_timeout(tick_interval)
            };
            match event {
                Ok(ClipEvent::Audio(pcm)) => sentence.pending.extend(pcm),
                Ok(ClipEvent::End(result)) => sentence.end = Some(result),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => {
                    // TTS przerwał zdanie: pauza albo stop (stop nie jest pauzą).
                    if !shared.stopped.load(Ordering::SeqCst) {
                        waiting.forget(sentence.item.id);
                        shared.finish(sentence.item.id, Step::Paused);
                    }
                    playing = None;
                    continue;
                }
            }
            if let Some(pacer) = pacer.as_mut() {
                // Najpierw zaległe porcje zegara (cisza za czas pracy silników),
                // dopiero potem nowy dźwięk.
                let frames = pacer.tick(shared.clock.now());
                if !send_frames(
                    &mut sink,
                    frames,
                    &shared.stats,
                    &shared.steps,
                    &shared.stopped,
                    &shared.pause,
                    pacer_epoch,
                ) {
                    // Pauza: początek pętli wycofa zdanie i bufor pacera.
                    continue;
                }
                if shared.stopped.load(Ordering::SeqCst) {
                    break;
                }
                waiting.advance(pacer.left_samples());
                sentence.feed(pacer, &mut waiting, shared.clock.now());
                shared.stats.store_pacer(pacer, withdrawn);
            } else if !sentence.pending.is_empty() {
                if shared.stopped.load(Ordering::SeqCst) {
                    break;
                }
                // Ostatnia kontrola tuż przed wysłaniem mowy.
                let pause_now = shared.pause.observe();
                if pause_now.paused || sentence.item.epoch != pause_now.epoch {
                    continue;
                }
                let chunk = std::mem::take(&mut sentence.pending);
                // Czas sprzed wysłania: odbiorca może ruszyć dalej, zanim `send` wróci (#873).
                let sent_at = shared.clock.now();
                if let Err(error) = sink.send(&chunk) {
                    SharedStats::bump(&shared.stats.sink_errors);
                    shared.finish(sentence.item.id, Step::SinkFailed(error));
                    playing = None;
                    continue;
                }
                if sentence.mark_sent(chunk.len(), sent_at) {
                    session_log::step(sentence.item.id, State::Playing, |_| {});
                }
            }
            if !sentence.pending.is_empty() {
                continue;
            }
            match sentence.end.take() {
                None => {}
                Some(Ok(())) => {
                    if let Some(sentence) = playing.take() {
                        let id = sentence.item.id;
                        let step = sent_step(&shared.stats, mode, sentence);
                        if let Some(pacer) = &pacer {
                            waiting.end(id, pacer.fed_samples());
                            let _ = shared.steps.send(step);
                        } else {
                            shared.finish(id, step);
                        }
                    }
                }
                // Nadany początek zdania zostaje; reszta przepadła, bez powtórki.
                Some(Err(error)) => {
                    SharedStats::bump(&shared.stats.failed);
                    waiting.forget(sentence.item.id);
                    shared.finish(sentence.item.id, Step::Skipped(error));
                    playing = None;
                }
            }
        }
    };
    let _ = run_stage("Sink", &shared, work);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sink::SinkError;
    use std::sync::atomic::AtomicUsize;

    /// Wyjście, które blokuje pierwsze wysłanie i liczy wszystkie.
    struct BlockingSink {
        entered: Sender<()>,
        release: Receiver<()>,
        sends: Arc<AtomicUsize>,
    }

    impl Sink for BlockingSink {
        fn send(&mut self, _pcm: &[f32]) -> Result<(), SinkError> {
            let sent = self.sends.fetch_add(1, Ordering::SeqCst);
            if sent == 0 {
                let _ = self.entered.send(());
                let _ = self.release.recv();
            }
            Ok(())
        }
    }

    #[test]
    fn stop_before_every_frame_limits_blocked_sends_to_one() {
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let sends = Arc::new(AtomicUsize::new(0));
        let stopped = Arc::new(AtomicBool::new(false));
        let stats = Arc::new(SharedStats::default());
        let sink = BlockingSink {
            entered: entered_tx,
            release: release_rx,
            sends: Arc::clone(&sends),
        };
        let frames = vec![vec![0.0]; 5];
        let worker_stopped = Arc::clone(&stopped);
        let worker_stats = Arc::clone(&stats);
        let pause = PauseControl::new();
        let (steps_tx, _steps_rx) = mpsc::channel();
        let worker = thread::spawn(move || {
            let mut sink = sink;
            send_frames(
                &mut sink,
                frames,
                &worker_stats,
                &steps_tx,
                &worker_stopped,
                &pause,
                0,
            );
        });
        entered_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("pierwsze wysłanie zablokowane");
        stopped.store(true, Ordering::SeqCst);
        release_tx.send(()).expect("zwolnienie wysyłki");
        worker.join().expect("wątek wysyłki");
        assert_eq!(
            sends.load(Ordering::SeqCst),
            1,
            "po stopie nie wolno zaczynać kolejnej porcji"
        );
    }

    #[test]
    fn pause_control_set_raises_epoch_at_once() {
        let control = PauseControl::new();
        assert_eq!(control.epoch(), 0);
        assert!(!control.is_paused());

        control.set(true);
        assert_eq!(control.epoch(), 1, "włączenie pauzy podnosi epokę od razu");
        control.set(false);
        assert_eq!(control.epoch(), 1, "wznowienie nie obniża epoki");

        control.set(true);
        assert_eq!(control.epoch(), 2, "kolejna pauza to kolejna epoka");
        control.set(false);
        assert_eq!(control.epoch(), 2);
    }

    #[test]
    fn pause_control_detects_a_flag_set_directly() {
        // Zgodność z `with_pause_flag`: zmiana samej flagi też podnosi epokę.
        let flag = Arc::new(AtomicBool::new(false));
        let control = PauseControl::from_flag(Arc::clone(&flag));
        flag.store(true, Ordering::SeqCst);
        assert_eq!(control.epoch(), 1);
        flag.store(false, Ordering::SeqCst);
        assert_eq!(control.epoch(), 1);
    }
}
