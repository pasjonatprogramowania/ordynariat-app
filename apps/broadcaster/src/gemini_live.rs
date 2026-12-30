//! Strumieniowe rozpoznawanie mowy przez Gemini Live (ADR-0123, #671).
//!
//! Klient działa na własnym wątku roboczym: `push` tylko przekazuje próbki kanałem, a `poll`
//! zbiera gotowe zdarzenia, więc pipeline nigdy nie czeka na sieć. Połączenie jest synchroniczne
//! (`tungstenite` z `native-tls`), bez runtime async. Klucz API idzie wyłącznie w nagłówku
//! `x-goog-api-key`: nie trafia do adresu, zdarzeń, błędów ani do `Debug`. Filtr transkryptów
//! (`transcript_filter`) stosuje pipeline w kolejnym etapie.

use std::collections::VecDeque;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tungstenite::Error as WsError;
use tungstenite::protocol::Message;

use crate::chunking::SAMPLE_RATE;
use crate::gemini_socket::{
    self, Auth, CONNECTION_LOST, CloseRule, Failure, Frame, Input, PRODUCTION_ENDPOINT, Shared,
    TICK, WRITE_TIMEOUT, Ws, clear_deadline, connect, io_failure, ping_message, read_frame,
    stream_end_message, temporary, time_left,
};
use crate::google_adapters::{base64_encode, linear16_le};
use crate::http_retry::MAX_BACKOFF;
use crate::online_adapters::ApiKey;
use crate::pipeline::EngineError;

const MODEL: &str = "models/gemini-transcribe-live-1";
const AUDIO_MIME: &str = "audio/pcm;rate=16000";
const PORTION: usize = SAMPLE_RATE as usize / 10;
const STOP_WAIT: Duration = Duration::from_secs(1);
const PING_EVERY: Duration = Duration::from_secs(2);
const PONG_TIMEOUT: Duration = Duration::from_secs(5);
const PROVEN_AFTER: Duration = Duration::from_secs(10);
const DRAIN_QUIET: Duration = Duration::from_millis(500);
/// Zwykły czas odpowiedzi na koniec wypowiedzi, z zapasem: w próbie na żywo (#671, 198 końców)
/// finał przychodził po 0,41 s (mediana), najpóźniej po 0,57 s, a 16 końców nie dostało własnego.
const REPLY_TIME: Duration = Duration::from_secs(2);
const MAX_DRAINING: usize = 2;
const MAX_SENDS_PER_PASS: usize = 10;
/// Pauza pierwszego ponowienia; rośnie trzykrotnie do [`MAX_BACKOFF`] (ADR-0123).
const BACKOFF_BASE: Duration = Duration::from_millis(250);

/// Zdarzenie klienta rozpoznawania strumieniowego.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TranscriptEvent {
    /// Tekst cząstkowy bieżącej wypowiedzi.
    Interim(String),
    /// Tekst końcowy wypowiedzi.
    Final(String),
    /// Poprzedzający finał pokrywa wypowiedzi zakończone pierwszymi `n` wywołaniami
    /// [`StreamingStt::end_utterance`].
    Covered(u64),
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
    /// Zapomina zbuforowany dźwięk i wysłany bez potwierdzenia: po ponownym
    /// połączeniu nie wraca to, co już powiedziały segmenty.
    fn discard_pending(&mut self);
    /// Koniec fragmentu mowy: usługa ma od razu oddać tekst końcowy dotychczasowego dźwięku,
    /// zamiast czekać na dłuższą ciszę. Kolejne porcje zaczynają nową wypowiedź.
    fn end_utterance(&mut self);
    /// Mowa (w ms), która wypadła z pełnego bufora i nie zabrzmi żadną drogą. Bez dźwięku
    /// wycofanego pauzą i tego, który przejęły segmenty.
    fn lost_ms(&self) -> u64 {
        0
    }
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
    pub reply_time: Duration,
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
            reply_time: REPLY_TIME,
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
            language: lang.trim().to_owned(),
            knobs: TestKnobs::default(),
        }
    }
}

/// Klient Gemini Live: wątek roboczy prowadzi sesje, a `push`/`poll` nie blokują.
#[derive(Debug)]
pub struct GeminiLiveStt {
    audio: Option<Sender<Input>>,
    events: Receiver<TranscriptEvent>,
    dropped: Arc<AtomicU64>,
    overflowed: Arc<AtomicU64>,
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
        let overflowed = Arc::new(AtomicU64::new(0));
        let shared = Arc::new(Shared::default());
        let worker = Worker::new(
            Arc::new(config),
            Arc::clone(&shared),
            events_tx,
            Arc::clone(&dropped),
            Arc::clone(&overflowed),
        );
        let handle = thread::spawn(move || {
            worker.run(audio_rx);
            let _ = done_tx.send(());
        });
        Self {
            audio: Some(audio_tx),
            events: events_rx,
            dropped,
            overflowed,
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
            let _ = audio.send(Input::Audio(pcm.to_vec()));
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

    fn discard_pending(&mut self) {
        if let Some(audio) = &self.audio {
            let _ = audio.send(Input::Discard);
        }
    }

    fn end_utterance(&mut self) {
        if let Some(audio) = &self.audio {
            let _ = audio.send(Input::EndUtterance);
        }
    }

    fn lost_ms(&self) -> u64 {
        self.overflowed.load(Ordering::Relaxed) * 1000 / u64::from(SAMPLE_RATE)
    }
}

impl Drop for GeminiLiveStt {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Wysłana porcja audio czekająca na potwierdzenie Pongiem.
struct InFlight {
    /// Numer wymaganego Pinga.
    ping: u64,
    samples: Vec<f32>,
    /// Numer wypowiedzi zakończonej zaraz po tej porcji: powtórka porcji powtarza też koniec.
    end: Option<u64>,
}

/// Otwarta sesja: socket, czas startu, numer w kolejności sesji i porcje bez Ponga.
struct Session {
    ws: Ws,
    started: Instant,
    seq: u64,
    in_flight: VecDeque<InFlight>,
    /// Czy serwer odezwał się po otwarciu sesji (choćby Pongiem).
    heard: bool,
    /// Czy po ostatnim `audioStreamEnd` poszedł jakiś dźwięk.
    unended: bool,
    replies: Replies,
}

/// Odpowiedzi, które usługa jest winna za wysłane końce wypowiedzi. Serwer ich nie numeruje, a na
/// część końców nie odpowiada wcale, więc kolejność obowiązuje tylko przez `reply_time`.
#[derive(Default)]
struct Replies {
    /// Numer wypowiedzi (0 = jeszcze niezakończona w pipeline) i chwila wysłania końca.
    owed: VecDeque<(u64, Instant)>,
    /// Czy był finał, po którym nie przyszło jeszcze `generationComplete`.
    answering: bool,
}

impl Replies {
    /// Rozlicza finał, także pusty: zdejmuje końce starsze niż `reply_time` i najstarszy z
    /// młodszych. Zwraca numer ostatniej rozliczonej wypowiedzi.
    ///
    /// Końce wygasają dopiero tutaj, bo odpowiedź dowodzi, że usługa działa. W czasie awarii
    /// zostają, więc ich segmenty przejmie rozpoznawanie fragmentami.
    fn answer(&mut self, now: Instant, reply_time: Duration) -> Option<u64> {
        self.answering = true;
        let expired = self
            .owed
            .iter()
            .take_while(|(_, sent)| now.duration_since(*sent) >= reply_time)
            .count();
        let settled = (expired + 1).min(self.owed.len());
        self.owed
            .drain(..settled)
            .map(|(id, _)| id)
            .max()
            .filter(|id| *id > 0)
    }

    /// Rozlicza `generationComplete`; bez wcześniejszego finału to odpowiedź bez tekstu.
    fn complete(&mut self, now: Instant, reply_time: Duration) -> Option<u64> {
        let covered = if self.answering {
            None
        } else {
            self.answer(now, reply_time)
        };
        self.answering = false;
        covered
    }

    /// Czy na żaden koniec nie warto już czekać.
    fn overdue(&self, now: Instant, reply_time: Duration) -> bool {
        self.owed
            .back()
            .is_none_or(|(_, sent)| now.duration_since(*sent) >= reply_time)
    }
}

/// Sesja po przełączeniu: kończy się `DRAIN_QUIET` po odpowiedzi na ostatni koniec, ale nie przed
/// `earliest` i nie po `deadline`.
struct Drain {
    session: Session,
    /// Finał wypowiedzi, którą usługa zakończyła sama, wygląda jak odpowiedź na ogon: przez
    /// zwykły czas odpowiedzi sesja czeka jeszcze na właściwą.
    earliest: Instant,
    deadline: Instant,
    quiet: Instant,
}

fn confirm(in_flight: &mut VecDeque<InFlight>, id: Option<u64>, pings_sent: u64) {
    let id = id.unwrap_or(pings_sent);
    while in_flight.front().is_some_and(|entry| entry.ping <= id) {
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
        self.ws.send(ping_message(id))
    }

    /// Kończy wypowiedź numer `id` i zapisuje, że usługa jest winna odpowiedź. Bez dźwięku od
    /// poprzedniego końca nie ma czego kończyć.
    fn end_utterance(&mut self, id: u64, now: Instant) -> Result<(), WsError> {
        if !self.unended {
            return Ok(());
        }
        self.unended = false;
        if let Some(last) = self.in_flight.back_mut() {
            last.end = Some(id);
        }
        self.replies.owed.push_back((id, now));
        self.ws.send(stream_end_message())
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
    overflowed: Arc<AtomicU64>,
    buffer_samples: usize,
    queue: VecDeque<f32>,
    /// Pozycja początku kolejki w całym dźwięku; pozycje końców nie zmieniają się więc przy
    /// wysyłaniu, przycinaniu i powtarzaniu.
    queue_start: u64,
    /// Końce wypowiedzi w kolejce: pozycja i numer.
    ends: VecDeque<(u64, u64)>,
    /// Numer ostatniej zakończonej wypowiedzi.
    ended: u64,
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
        overflowed: Arc<AtomicU64>,
    ) -> Self {
        let now = Instant::now();
        let buffer = config.knobs.buffer_limit.as_micros() * u128::from(SAMPLE_RATE) / 1_000_000;
        Self {
            buffer_samples: buffer as usize,
            config,
            shared,
            events,
            dropped,
            overflowed,
            queue: VecDeque::new(),
            queue_start: 0,
            ends: VecDeque::new(),
            ended: 0,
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
            Input::EndUtterance => {
                // Numer rośnie zawsze, bo pipeline liczy wywołania tak samo.
                self.ended += 1;
                // W przerwie po powiadomieniu mowę przejmują segmenty: nie ma czego kończyć.
                if self.outage.as_ref().is_none_or(|outage| !outage.notified) {
                    let position = self.queue_start + self.queue.len() as u64;
                    self.ends.push_back((position, self.ended));
                }
            }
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
            self.queue_start += excess as u64;
            self.count_dropped(excess);
            self.overflowed.fetch_add(excess as u64, Ordering::Relaxed);
        }
    }

    fn count_dropped(&self, samples: usize) {
        self.dropped.fetch_add(samples as u64, Ordering::Relaxed);
    }

    /// Wykonuje żądanie zapomnienia dźwięku: czyści kolejkę i niepotwierdzone porcje
    /// żywej sesji, licząc je jako odrzucone, żeby reconnect ich nie powtórzył. Po odnowieniu
    /// sesji znikają też czekające teksty i sesje kończone: wszystkie pochodzą z tej samej mowy.
    fn discard(&mut self) {
        let queued = std::mem::take(&mut self.queue);
        self.ends.clear();
        self.count_dropped(queued.len());
        let unconfirmed = self
            .live
            .as_mut()
            .map(|session| std::mem::take(&mut session.in_flight))
            .unwrap_or_default();
        self.count_in_flight(unconfirmed);
        self.held.clear();
        for drain in std::mem::take(&mut self.draining) {
            self.finish_drain(drain);
        }
    }

    fn emit(&self, event: TranscriptEvent) {
        let _ = self.events.send(event);
    }

    fn read_live(&mut self) {
        let Some(mut session) = self.live.take() else {
            return;
        };
        let mut incoming = Vec::new();
        let end = read_frames(
            &mut session.ws,
            &mut incoming,
            CloseRule::Legacy {
                proven: self.key_ok,
            },
        );
        session.heard |= incoming
            .iter()
            .any(|message| !matches!(message, Incoming::SetupComplete));
        let now = Instant::now();
        let reply_time = self.config.knobs.reply_time;
        for message in incoming {
            match message {
                Incoming::Interim(text) => {
                    self.mark_proven();
                    self.push_transcript(session.seq, TranscriptEvent::Interim(text));
                }
                Incoming::Final(text) => {
                    self.mark_proven();
                    if !text.trim().is_empty() {
                        self.push_transcript(session.seq, TranscriptEvent::Final(text));
                    }
                    if let Some(id) = session.replies.answer(now, reply_time) {
                        self.push_transcript(session.seq, TranscriptEvent::Covered(id));
                    }
                }
                Incoming::GoAway => self.request_switch(),
                Incoming::Pong(id) => {
                    confirm(&mut session.in_flight, id, self.pings_sent);
                    self.last_pong = Instant::now();
                }
                Incoming::GenerationComplete => {
                    if let Some(id) = session.replies.complete(now, reply_time) {
                        self.push_transcript(session.seq, TranscriptEvent::Covered(id));
                    }
                }
                Incoming::SetupComplete => {}
            }
        }
        match end {
            Some(failure) => {
                let unconfirmed = std::mem::take(&mut session.in_flight);
                let healthy = session.heard && self.lived_long(&session);
                drop(session);
                self.drop_live(failure, unconfirmed, healthy);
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
        let reply_time = self.config.knobs.reply_time;
        let (mut finished, mut rest) = (Vec::new(), Vec::new());
        for mut drain in std::mem::take(&mut self.draining) {
            let mut incoming = Vec::new();
            let closed = read_frames(
                &mut drain.session.ws,
                &mut incoming,
                CloseRule::Legacy { proven: true },
            )
            .is_some();
            for message in incoming {
                let covered = match message {
                    Incoming::Final(text) => {
                        if !text.trim().is_empty() {
                            self.hold(drain.session.seq, TranscriptEvent::Final(text));
                        }
                        drain.session.replies.answer(now, reply_time)
                    }
                    Incoming::GenerationComplete => drain.session.replies.complete(now, reply_time),
                    Incoming::Pong(id) => {
                        confirm(&mut drain.session.in_flight, id, self.pings_sent);
                        continue;
                    }
                    _ => continue,
                };
                if let Some(id) = covered {
                    self.hold(drain.session.seq, TranscriptEvent::Covered(id));
                }
                if drain.session.replies.owed.is_empty() {
                    drain.quiet = (now + DRAIN_QUIET).max(drain.earliest).min(drain.deadline);
                }
            }
            if closed || now >= drain.deadline || now >= drain.quiet {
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

    fn lived_long(&self, session: &Session) -> bool {
        session.started.elapsed() >= self.config.knobs.connect_timeout
    }

    /// `healthy`: sesja żyła dłużej niż limit łączenia i serwer się w niej odezwał.
    fn drop_live(&mut self, failure: Failure, unconfirmed: VecDeque<InFlight>, healthy: bool) {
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
                // Krótkie zerwanie i milcząca usługa nie przesuwają zegara: ich seria to jedna przerwa.
                self.schedule(error, healthy);
            }
            Failure::Stopped => {}
        }
    }

    fn count_in_flight(&mut self, in_flight: VecDeque<InFlight>) {
        for portion in in_flight {
            self.count_dropped(portion.samples.len());
        }
    }

    fn requeue_unconfirmed(&mut self, unconfirmed: VecDeque<InFlight>) {
        // Od najnowszej porcji: każda wraca przed kolejkę razem ze swoim końcem wypowiedzi.
        for portion in unconfirmed.into_iter().rev() {
            if let Some(id) = portion.end {
                self.ends.push_front((self.queue_start, id));
            }
            self.unsend(portion.samples);
        }
        self.trim_queue();
    }

    /// Cofa porcję na początek kolejki.
    fn unsend(&mut self, samples: Vec<f32>) {
        self.queue_start -= samples.len() as u64;
        for sample in samples.into_iter().rev() {
            self.queue.push_front(sample);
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
                let now = Instant::now();
                let reply_time = self.config.knobs.reply_time;
                // Koniec, przed którym cały dźwięk poszedł do starej sesji, należy do niej;
                // 0 = ogon wypowiedzi, której pipeline jeszcze nie zakończył.
                let mut tail = 0;
                while let Some(id) = self.take_due_end() {
                    tail = id;
                }
                // Bez świeżych zaległości stara sesja zawsze dostaje koniec: na niego czeka drenaż.
                old.unended |= old.replies.overdue(now, reply_time);
                let _ = old.end_utterance(tail, now);
                self.pings_sent += 1;
                let _ = old.ping(self.pings_sent);
                let deadline = now + self.config.knobs.drain_limit;
                self.draining.push(Drain {
                    session: old,
                    earliest: now + reply_time,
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
        self.ends.clear();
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
            if let Some(id) = self.take_due_end() {
                failure = session
                    .end_utterance(id, now)
                    .err()
                    .map(|err| io_failure(&err));
                continue;
            }
            let Some(portion) = self.next_portion(now) else {
                break;
            };
            match session.send_audio(&portion) {
                Ok(()) => {
                    session.unended = true;
                    session.in_flight.push_back(InFlight {
                        ping: self.pings_sent + 1,
                        samples: portion,
                        end: None,
                    });
                    sent += 1;
                }
                Err(err) => {
                    self.unsend(portion);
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
                let healthy = session.heard && self.lived_long(&session);
                drop(session);
                self.drop_live(failure, unconfirmed, healthy);
            }
        }
    }

    /// Zdejmuje koniec wypowiedzi, przed którym w kolejce nie ma już dźwięku.
    fn take_due_end(&mut self) -> Option<u64> {
        let (position, id) = *self.ends.front()?;
        if position > self.queue_start {
            return None;
        }
        self.ends.pop_front();
        Some(id)
    }

    fn next_portion(&mut self, now: Instant) -> Option<Vec<f32>> {
        // Reszta przed końcem fragmentu idzie od razu, choć jest krótsza niż porcja.
        let size = self.ends.front().map_or(PORTION, |(position, _)| {
            PORTION.min((position - self.queue_start) as usize)
        });
        if self.queue.len() >= size {
            self.queue_start += size as u64;
            return Some(self.queue.drain(..size).collect());
        }
        if !self.keep_alive_due(now) {
            return None;
        }
        let mut portion: Vec<f32> = self.queue.drain(..).collect();
        portion.resize(PORTION, 0.0);
        self.queue_start += PORTION as u64;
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
    if let Some(text) = transcript(&value, "/serverContent/interimInputTranscription/text")
        && !text.trim().is_empty()
    {
        out.push(Incoming::Interim(text));
    }
    // Pusty finał też jest odpowiedzią na koniec wypowiedzi.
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
        .map(str::to_owned)
}

fn setup_message(language: &str) -> Value {
    let codes = crate::google_adapters::gemini_language_codes(language);
    json!({"setup": {
        "model": MODEL,
        "generationConfig": {"responseModalities": ["TEXT"]},
        "inputAudioTranscription": {"languageCodes": codes}
    }})
}

fn backoff(attempts: u32) -> Duration {
    gemini_socket::backoff(attempts, BACKOFF_BASE, MAX_BACKOFF)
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
        if let Some(failure) = read_frames(ws, &mut incoming, CloseRule::Legacy { proven: false }) {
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
    let deadline = Instant::now() + config.knobs.connect_timeout;
    let mut ws = connect(
        &config.knobs.endpoint,
        &config.api_key,
        Auth::Google,
        deadline,
        shared,
        WRITE_TIMEOUT,
    )?;
    send_setup_and_wait(&mut ws, &setup_message(&config.language), deadline, shared)?;
    // Po `setupComplete` sesja ma krótkie odczyty i limit zapisu zamiast terminu łączenia.
    clear_deadline(&mut ws);
    Ok(Session {
        ws,
        started: Instant::now(),
        seq: 0,
        in_flight: VecDeque::new(),
        heard: false,
        unended: false,
        replies: Replies::default(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Zwykłe opóźnienie finału po końcu wypowiedzi, w ms.
    const REPLY: u64 = 410;

    /// Odtwarza końce (`Err(numer)`) i odpowiedzi (`Ok(())`) w podanych chwilach (ms); zwraca
    /// numery pokryte kolejnymi odpowiedziami i to, czy coś jeszcze czeka.
    fn replay(script: &[(u64, Result<(), u64>)]) -> (Vec<Option<u64>>, bool) {
        let start = Instant::now();
        let mut replies = Replies::default();
        let mut covered = Vec::new();
        for (ms, step) in script {
            let now = start + Duration::from_millis(*ms);
            match step {
                Err(id) => replies.owed.push_back((*id, now)),
                Ok(()) => covered.push(replies.answer(now, REPLY_TIME)),
            }
        }
        (covered, !replies.owed.is_empty())
    }

    /// Mutacja: rozliczanie samą kolejnością daje 1, 2 i zostawia zaległość do końca sesji.
    #[test]
    fn an_unanswered_end_does_not_shift_later_answers() {
        let script = [
            (0, Err(1)),
            (4000, Err(2)),
            (4000 + REPLY, Ok(())),
            (8000, Err(3)),
            (8000 + REPLY, Ok(())),
        ];
        assert_eq!(replay(&script), (vec![Some(2), Some(3)], false));
    }

    /// Dwa bliskie końce i jeden finał: zaległość znika przy następnej odpowiedzi.
    #[test]
    fn close_ends_with_one_answer_catch_up_on_the_next_one() {
        let script = [
            (0, Err(1)),
            (126, Err(2)),
            (126 + REPLY, Ok(())),
            (4000, Err(3)),
            (4000 + REPLY, Ok(())),
        ];
        assert_eq!(replay(&script), (vec![Some(1), Some(3)], false));
    }

    /// Co usługa robi z jedną wypowiedzią.
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Reaction {
        Text,
        NoText,
        Nothing,
    }

    /// Wszystkie układy pięciu wypowiedzi (ADR-0161): każda ma odpowiedź z tekstem, bez tekstu
    /// albo żadną, a następna kończy się przed tą odpowiedzią, zaraz po niej albo długo później.
    #[test]
    fn no_order_of_ends_and_answers_mixes_up_utterances() {
        use Reaction::{NoText, Nothing, Text};
        const COUNT: u32 = 5;
        const GAPS: [u64; 3] = [100, 600, 4000];
        for case in 0..9_usize.pow(COUNT) {
            let choices = (0..COUNT).map(|index| case / 9_usize.pow(index) % 9);
            let script: Vec<(Reaction, u64)> = choices
                .map(|choice| ([Text, NoText, Nothing][choice % 3], GAPS[choice / 3]))
                .collect();
            check_answers(&script);
        }
    }

    fn check_answers(script: &[(Reaction, u64)]) {
        /// Zdarzenia tej samej chwili idą w kolejności wariantów.
        #[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
        enum Event {
            End(u64),
            Final(u64),
            Complete(u64),
        }
        let mut events = Vec::new();
        let mut time = 0;
        for (id, (reaction, gap)) in (1..).zip(script) {
            events.push((time, Event::End(id)));
            if *reaction == Reaction::Text {
                events.push((time + REPLY, Event::Final(id)));
            }
            if *reaction != Reaction::Nothing {
                events.push((time + REPLY + 1, Event::Complete(id)));
            }
            time += gap;
        }
        events.sort();

        let answers_all = script
            .iter()
            .all(|(reaction, _)| *reaction != Reaction::Nothing);
        let start = Instant::now();
        let mut replies = Replies::default();
        let mut covered = Vec::new();
        for (ms, event) in events {
            let now = start + Duration::from_millis(ms);
            let settled = match event {
                Event::End(id) => {
                    replies.owed.push_back((id, now));
                    None
                }
                Event::Final(_) => replies.answer(now, REPLY_TIME),
                Event::Complete(_) => replies.complete(now, REPLY_TIME),
            };
            if let (Event::Final(id) | Event::Complete(id), Some(settled), true) =
                (event, settled, answers_all)
            {
                assert_eq!(settled, id, "odpowiedź na inną wypowiedź: {script:?}");
            }
            covered.extend(settled);
            if settled.is_some() {
                // Po odpowiedzi nie zostaje nic starszego niż czas na odpowiedź.
                let expired = |(_, sent): &(u64, Instant)| now.duration_since(*sent) >= REPLY_TIME;
                assert!(!replies.owed.iter().any(expired), "{script:?}");
            }
        }
        assert!(covered.is_sorted_by(|a, b| a < b), "{script:?} {covered:?}");
        if answers_all {
            assert_eq!(covered.len(), script.len(), "{script:?}");
            assert!(replies.owed.is_empty(), "{script:?}");
        }
    }

    /// Kolejne finały tej samej wypowiedzi nie pokrywają niczego nowego.
    #[test]
    fn several_finals_for_one_utterance_cover_it_once() {
        let script = [
            (0, Err(1)),
            (REPLY, Ok(())),
            (REPLY + 100, Ok(())),
            (4000, Err(2)),
            (4000 + REPLY, Ok(())),
        ];
        assert_eq!(replay(&script), (vec![Some(1), None, Some(2)], false));
    }

    /// Usługa zakończyła wypowiedź sama tuż przed końcem i na ten koniec już nie odpowiada.
    #[test]
    fn a_self_finished_utterance_before_its_end_does_not_shift_later_answers() {
        let script = [
            (0, Ok(())),
            (150, Err(1)),
            (4000, Err(2)),
            (4000 + REPLY, Ok(())),
        ];
        assert_eq!(replay(&script), (vec![None, Some(2)], false));
    }

    /// `generationComplete` po finale należy do niego, a bez finału jest odpowiedzią bez tekstu.
    #[test]
    fn generation_complete_answers_only_without_a_final() {
        let start = Instant::now();
        let mut replies = Replies::default();
        replies.owed.extend([(1, start), (2, start)]);
        assert_eq!(replies.answer(start, REPLY_TIME), Some(1));
        assert_eq!(replies.complete(start, REPLY_TIME), None);
        assert_eq!(replies.complete(start, REPLY_TIME), Some(2));
    }

    /// Ogon bez numeru (0) nie zasłania numeru wygasłej wypowiedzi.
    #[test]
    fn an_answered_tail_reports_the_expired_utterance_before_it() {
        let script = [(0, Err(5)), (4000, Err(0)), (4000 + REPLY, Ok(()))];
        assert_eq!(replay(&script), (vec![Some(5)], false));
    }
}
