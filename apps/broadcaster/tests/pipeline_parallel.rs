//! Testy równoległego potoku nadawcy (issue #669): etapy w osobnych wątkach,
//! zachowanie jak w potoku sekwencyjnym, zator kolejek, błędy silników, stop,
//! pauza wycofująca pracę i cisza keep-alive przy zajętym TTS (issue #661).
//!
//! Synchronizacja testów: bariery i kanały; żaden `sleep` nie czeka na zdarzenie.
//! Kanały zwalniają zablokowane silniki także wtedy, gdy asercja padnie (nadawca
//! jest wtedy zwalniany), więc test nie zawiesza się przy błędzie.

use broadcaster::chunking::{SAMPLE_RATE, Vad};
use broadcaster::clock::ManualClock;
use broadcaster::pacer::Pacer;
use broadcaster::parallel::{ParallelPipeline, PauseControl};
use broadcaster::pipeline::{
    EngineError, Engines, Languages, Mode, Pipeline, SpeechTranslation, SpeechTranslator, Step,
    Stt, Translator, Tts,
};
use broadcaster::sink::{MemorySink, OUTPUT_SAMPLE_RATE, Sink, SinkError};
use std::ops::ControlFlow;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

/// Górny limit oczekiwania na zdarzenie w teście (nigdy nie jest usypianiem).
const DEADLINE: Duration = Duration::from_secs(5);

fn segment(tag: f32) -> Vec<f32> {
    vec![tag; 160]
}

fn languages() -> Languages {
    Languages {
        source: "fr".into(),
        target: "pl".into(),
    }
}

fn engines(
    stt: impl Stt + Send + 'static,
    translator: impl Translator + Send + 'static,
    tts: impl Tts + Send + 'static,
) -> Engines {
    Engines {
        mode: Mode::Local,
        stt: Box::new(stt),
        translator: Box::new(translator),
        tts: Box::new(tts),
    }
}

/// STT: etykieta segmentu (pierwsza próbka) staje się tekstem wypowiedzi.
struct TagStt;
impl Stt for TagStt {
    fn transcribe(&mut self, pcm: &[f32], _: &str) -> Result<String, EngineError> {
        Ok(format!("{:.0}", pcm[0]))
    }
}

/// STT jak [`TagStt`], a każdy segment zgłasza do testu (serializuje wejście).
struct AckStt(mpsc::Sender<f32>);
impl Stt for AckStt {
    fn transcribe(&mut self, pcm: &[f32], _: &str) -> Result<String, EngineError> {
        let _ = self.0.send(pcm[0]);
        Ok(format!("{:.0}", pcm[0]))
    }
}

struct PassTranslator;
impl Translator for PassTranslator {
    fn translate(&mut self, text: &str, _: &str, _: &str) -> Result<String, EngineError> {
        Ok(text.to_owned())
    }
}

/// Tłumacz zgłaszający każde wywołanie (serializuje MT z testem).
struct AckTranslator(mpsc::Sender<()>);
impl Translator for AckTranslator {
    fn translate(&mut self, text: &str, _: &str, _: &str) -> Result<String, EngineError> {
        let _ = self.0.send(());
        Ok(text.to_owned())
    }
}

struct SmallTts;
impl Tts for SmallTts {
    fn synthesize(&mut self, text: &str, _: &str) -> Result<Vec<f32>, EngineError> {
        Ok(vec![0.1; text.len().max(1)])
    }
}

/// TTS zgłaszający każde wywołanie (serializuje TTS z testem).
struct AckTts(mpsc::Sender<()>);
impl Tts for AckTts {
    fn synthesize(&mut self, _text: &str, _: &str) -> Result<Vec<f32>, EngineError> {
        let _ = self.0.send(());
        Ok(vec![0.1; 8])
    }
}

/// TTS zwracający 5 s tonu: dość, żeby bufor pacera grał dłużej niż limit testu.
struct LongTts;
impl Tts for LongTts {
    fn synthesize(&mut self, _text: &str, _: &str) -> Result<Vec<f32>, EngineError> {
        Ok(vec![0.5; SAMPLE_RATE as usize * 5])
    }
}

fn plain_engines() -> Engines {
    engines(TagStt, PassTranslator, SmallTts)
}

fn pipeline(engines: Engines, capacity: usize) -> ParallelPipeline<MemorySink> {
    ParallelPipeline::new(engines, MemorySink::default(), languages(), capacity)
}

fn tone(seconds: f32, rms: f32) -> Vec<f32> {
    let n = (seconds * SAMPLE_RATE as f32) as usize;
    let amplitude = rms * std::f32::consts::SQRT_2;
    (0..n).map(|i| (i as f32 / 7.0).sin() * amplitude).collect()
}

/// Jedna wypowiedź: 1 s mowy + 0,7 s ciszy (VAD emituje jeden segment).
fn utterance() -> Vec<f32> {
    let mut v = tone(1.0, 0.08);
    v.extend(tone(0.7, 0.001));
    v
}

/// Czeka na warunek bez usypiania; po terminie podaje, czego nie doczekano.
fn wait_until(what: &str, mut condition: impl FnMut() -> bool) {
    let deadline = Instant::now() + DEADLINE;
    while !condition() {
        assert!(Instant::now() < deadline, "nie doczekano: {what}");
        std::thread::yield_now();
    }
}

/// Czeka na krok `Silent`, odrzucając inne kroki.
fn expect_silent<S: Sink + Send + 'static>(p: &ParallelPipeline<S>) {
    loop {
        match p.steps().recv_timeout(DEADLINE).expect("krok") {
            Step::Silent => return,
            Step::Sent(_) => panic!("nieoczekiwana wysyłka"),
            Step::Aborted(stage) => panic!("potok przerwany na etapie {stage}"),
            _ => {}
        }
    }
}

/// Czeka na krok `Sent`, odrzucając inne kroki.
fn expect_sent<S: Sink + Send + 'static>(p: &ParallelPipeline<S>) {
    loop {
        match p.steps().recv_timeout(DEADLINE).expect("krok") {
            Step::Sent(_) => return,
            Step::Skipped(error) => panic!("nieoczekiwany błąd silnika: {error}"),
            Step::Aborted(stage) => panic!("potok przerwany na etapie {stage}"),
            _ => {}
        }
    }
}

/// Czeka na krok `Paused`; wysyłka po pauzie to błąd.
fn expect_paused<S: Sink + Send + 'static>(p: &ParallelPipeline<S>) {
    loop {
        match p.steps().recv_timeout(DEADLINE).expect("krok pauzy") {
            Step::Paused => return,
            Step::Sent(_) => panic!("wysłano wypowiedź po pauzie"),
            Step::Aborted(stage) => panic!("potok przerwany na etapie {stage}"),
            _ => {}
        }
    }
}

#[test]
fn sentences_reach_the_sink_in_input_order() {
    // Pojemność większa niż liczba segmentów: bez przypadkowych pominięć.
    let mut p = pipeline(plain_engines(), 8);
    for tag in 1..=5 {
        p.push_segment(&segment(tag as f32));
    }
    let mut sent = Vec::new();
    while sent.len() < 5 {
        match p.steps().recv_timeout(DEADLINE).expect("krok w terminie") {
            Step::Sent(u) => sent.push(u),
            Step::Skipped(e) => panic!("nieoczekiwany błąd silnika: {e}"),
            Step::SinkFailed(e) => panic!("nieoczekiwany błąd wyjścia: {e}"),
            Step::Aborted(stage) => panic!("potok przerwany na etapie {stage}"),
            Step::Silent | Step::Paused | Step::Idle => {}
        }
    }
    let texts: Vec<&str> = sent.iter().map(|u| u.source_text.as_str()).collect();
    assert_eq!(texts, ["1", "2", "3", "4", "5"]);
    let seqs: Vec<u64> = sent.iter().map(|u| u.seq).collect();
    assert_eq!(seqs, [1, 2, 3, 4, 5]);
    p.stop();
}

/// STT drugie wywołanie czeka na bramkę, żeby dowieść, że żyje niezależnie od TTS.
struct GatedStt {
    calls: mpsc::Sender<usize>,
    gate: mpsc::Receiver<()>,
    count: usize,
}

impl Stt for GatedStt {
    fn transcribe(&mut self, pcm: &[f32], _: &str) -> Result<String, EngineError> {
        self.count += 1;
        if self.count == 2 {
            let _ = self.gate.recv();
        }
        let _ = self.calls.send(self.count);
        Ok(format!("{:.0}", pcm[0]))
    }
}

/// TTS pierwsze wywołanie blokuje się na kanale (reszta potoku ma biec dalej).
struct BlockingTts {
    entered: mpsc::Sender<()>,
    release: mpsc::Receiver<()>,
    calls: usize,
}

impl Tts for BlockingTts {
    fn synthesize(&mut self, _text: &str, _lang: &str) -> Result<Vec<f32>, EngineError> {
        self.calls += 1;
        if self.calls == 1 {
            let _ = self.entered.send(());
            let _ = self.release.recv();
        }
        Ok(vec![0.1; 8])
    }
}

#[test]
fn stt_runs_ahead_while_tts_is_blocked() {
    let (calls_tx, calls_rx) = mpsc::channel();
    let (gate_tx, gate_rx) = mpsc::channel();
    let (tts_entered_tx, tts_entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let mut p = pipeline(
        engines(
            GatedStt {
                calls: calls_tx,
                gate: gate_rx,
                count: 0,
            },
            PassTranslator,
            BlockingTts {
                entered: tts_entered_tx,
                release: release_rx,
                calls: 0,
            },
        ),
        4,
    );
    p.push_segment(&segment(1.0));
    p.push_segment(&segment(2.0));
    tts_entered_rx
        .recv_timeout(DEADLINE)
        .expect("TTS zablokowany");
    assert_eq!(calls_rx.recv_timeout(DEADLINE).expect("STT 1"), 1);
    gate_tx.send(()).expect("otwarcie bramki STT");
    assert_eq!(
        calls_rx
            .recv_timeout(DEADLINE)
            .expect("STT 2 przy zablokowanym TTS"),
        2
    );
    release_tx.send(()).expect("zwolnienie TTS");
    p.stop();
}

/// STT pierwsze wywołanie blokuje się, żeby kolejka wejściowa zdążyła się przepełnić;
/// każde przetworzone wejście trafia do `seen`.
struct GatedFirstStt {
    started: mpsc::Sender<()>,
    release: mpsc::Receiver<()>,
    seen: mpsc::Sender<f32>,
    first: bool,
}

impl Stt for GatedFirstStt {
    fn transcribe(&mut self, pcm: &[f32], _: &str) -> Result<String, EngineError> {
        if !self.first {
            self.first = true;
            let _ = self.started.send(());
            let _ = self.release.recv();
        }
        let _ = self.seen.send(pcm[0]);
        Ok(format!("{:.0}", pcm[0]))
    }
}

#[test]
fn overload_drops_oldest_and_counts_it() {
    let (started_tx, started_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let (seen_tx, seen_rx) = mpsc::channel();
    let mut p = pipeline(
        engines(
            GatedFirstStt {
                started: started_tx,
                release: release_rx,
                seen: seen_tx,
                first: false,
            },
            PassTranslator,
            SmallTts,
        ),
        2,
    );
    p.push_segment(&segment(1.0));
    started_rx.recv_timeout(DEADLINE).expect("STT ruszył");
    for tag in [2.0, 3.0, 4.0] {
        p.push_segment(&segment(tag));
    }
    assert_eq!(p.stats().dropped, 1, "najstarszy segment wypadł");
    release_tx.send(()).expect("zwolnienie STT");

    let processed: Vec<f32> = (0..3)
        .map(|_| seen_rx.recv_timeout(DEADLINE).expect("segment STT"))
        .collect();
    assert_eq!(
        processed,
        [1.0, 3.0, 4.0],
        "kolejność zachowana, 2 pominięty"
    );
    p.stop();
}

#[test]
fn pause_drops_segments_queued_before_and_during_it() {
    let (started_tx, started_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let (seen_tx, seen_rx) = mpsc::channel();
    let mut p = pipeline(
        engines(
            GatedFirstStt {
                started: started_tx,
                release: release_rx,
                seen: seen_tx,
                first: false,
            },
            PassTranslator,
            SmallTts,
        ),
        4,
    );
    p.push_segment(&segment(1.0));
    started_rx.recv_timeout(DEADLINE).expect("STT ruszył");
    // STT zajęty pierwszą wypowiedzią: kolejka czeka. Pauza wycofuje segment
    // sprzed niej, a segment w nią wrzucony nie może nawet wejść do kolejki.
    p.push_segment(&segment(2.0));
    p.pause_flag().store(true, Ordering::SeqCst);
    p.push_segment(&segment(3.0));
    p.pause_flag().store(false, Ordering::SeqCst);
    p.push_segment(&segment(4.0));
    release_tx.send(()).expect("zwolnienie STT");

    assert_eq!(seen_rx.recv_timeout(DEADLINE).expect("STT 1"), 1.0);
    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("STT po pauzie"),
        4.0,
        "segment sprzed pauzy i segment z pauzy nie mogą być czytane"
    );
    p.stop();
}

struct FailFirstTranslator {
    calls: usize,
}

impl Translator for FailFirstTranslator {
    fn translate(&mut self, text: &str, _: &str, _: &str) -> Result<String, EngineError> {
        self.calls += 1;
        if self.calls == 1 {
            Err(EngineError::Timeout)
        } else {
            Ok(text.to_owned())
        }
    }
}

#[test]
fn engine_error_on_one_sentence_does_not_stop_the_next() {
    let mut p = pipeline(
        engines(TagStt, FailFirstTranslator { calls: 0 }, SmallTts),
        4,
    );
    p.push_segment(&segment(1.0));
    p.push_segment(&segment(2.0));
    let mut skipped = 0;
    let mut sent = Vec::new();
    while skipped == 0 || sent.is_empty() {
        match p.steps().recv_timeout(DEADLINE).expect("krok") {
            Step::Skipped(error) => {
                assert_eq!(error, EngineError::Timeout);
                skipped += 1;
            }
            Step::Sent(u) => sent.push(u.source_text),
            other => panic!("nieoczekiwany krok: {other:?}"),
        }
    }
    assert_eq!(sent, ["2"]);
    assert_eq!(p.stats().failed, 1);
    assert_eq!(p.stats().sent, 1);
    p.stop();
}

#[test]
fn stop_returns_while_engine_is_blocked_and_late_result_is_discarded() {
    let slot = broadcaster::session::BroadcastSlot::new();
    let (started_tx, started_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let (seen_tx, seen_rx) = mpsc::channel();
    let (frames_tx, frames_rx) = mpsc::channel();
    let mut p = ParallelPipeline::start(
        &slot,
        engines(
            GatedFirstStt {
                started: started_tx,
                release: release_rx,
                seen: seen_tx,
                first: false,
            },
            PassTranslator,
            SmallTts,
        ),
        ChannelSink(frames_tx),
        languages(),
        4,
    )
    .expect("start transmisji");
    p.push_segment(&segment(1.0));
    started_rx
        .recv_timeout(DEADLINE)
        .expect("silnik STT zablokowany");

    let (done_tx, done_rx) = mpsc::channel();
    let stopper = std::thread::spawn(move || {
        let stats = p.stop();
        let _ = done_tx.send(stats);
    });
    // Górna granica 2 s: stop nie może czekać na zablokowane wywołanie silnika.
    done_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("stop musi wrócić w 2 s mimo zablokowanego silnika");
    stopper.join().expect("wątek stop");
    assert!(!slot.is_live(), "gniazdo zwolnione");

    release_tx.send(()).expect("zwolnienie silnika");
    seen_rx
        .recv_timeout(DEADLINE)
        .expect("silnik wrócił po zwolnieniu");
    assert!(
        frames_rx.try_recv().is_err(),
        "wynik spóźnionego silnika nie trafia do wyjścia"
    );

    // Brak wycieku gniazda: nowy potok startuje na tym samym slocie.
    ParallelPipeline::start(
        &slot,
        plain_engines(),
        MemorySink::default(),
        languages(),
        4,
    )
    .expect("start po stop")
    .stop();
}

struct PanicStt {
    dropped: mpsc::Sender<()>,
}

impl Stt for PanicStt {
    fn transcribe(&mut self, _: &[f32], _: &str) -> Result<String, EngineError> {
        panic!("awaria silnika STT")
    }
}

impl Drop for PanicStt {
    fn drop(&mut self) {
        let _ = self.dropped.send(());
    }
}

#[test]
fn engine_panic_does_not_hang_stop() {
    let (dropped_tx, dropped_rx) = mpsc::channel();
    let mut p = pipeline(
        engines(
            PanicStt {
                dropped: dropped_tx,
            },
            PassTranslator,
            SmallTts,
        ),
        4,
    );
    p.push_segment(&segment(1.0));
    dropped_rx
        .recv_timeout(DEADLINE)
        .expect("wątek STT padł i zwolnił silnik");
    p.stop();
}

#[test]
fn engine_panic_ends_pipeline_with_named_stage_and_releases_slot() {
    let slot = broadcaster::session::BroadcastSlot::new();
    let (dropped_tx, dropped_rx) = mpsc::channel();
    let mut p = ParallelPipeline::start(
        &slot,
        engines(
            PanicStt {
                dropped: dropped_tx,
            },
            PassTranslator,
            SmallTts,
        ),
        MemorySink::default(),
        languages(),
        4,
    )
    .expect("start transmisji");
    p.push_segment(&segment(1.0));

    let stage = loop {
        match p.steps().recv_timeout(DEADLINE).expect("krok po panice") {
            Step::Aborted(stage) => break stage,
            Step::Sent(_) => panic!("po panice nie ma wysyłki"),
            _ => {}
        }
    };
    assert_eq!(stage, "STT", "krok nazywa etap bez danych wewnętrznych");
    dropped_rx
        .recv_timeout(DEADLINE)
        .expect("silnik zwolniony po panice");
    assert!(
        slot.is_live(),
        "gniazdo trzymane, dopóki wątki mogą dotykać wyjścia"
    );
    p.stop();
    assert!(!slot.is_live(), "gniazdo zwolnione po zatrzymaniu");
}

/// TTS: pierwsze wywołanie daje audio, drugie panikuje (wyjście ma już porcję).
struct PanicSecondTts {
    calls: usize,
}

impl Tts for PanicSecondTts {
    fn synthesize(&mut self, _text: &str, _lang: &str) -> Result<Vec<f32>, EngineError> {
        self.calls += 1;
        if self.calls == 2 {
            panic!("awaria silnika TTS");
        }
        Ok(vec![0.1; 8])
    }
}

#[test]
fn slot_stays_taken_until_the_blocked_sink_returns_after_a_panic() {
    let slot = broadcaster::session::BroadcastSlot::new();
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let sends = Arc::new(AtomicUsize::new(0));
    let mut p = ParallelPipeline::start(
        &slot,
        engines(TagStt, PassTranslator, PanicSecondTts { calls: 0 }),
        GatedSink {
            entered: entered_tx,
            release: release_rx,
            sends: Arc::clone(&sends),
        },
        languages(),
        4,
    )
    .expect("start transmisji");
    p.push_segment(&segment(1.0));
    entered_rx
        .recv_timeout(DEADLINE)
        .expect("wyjście zablokowane w wysyłce");
    p.push_segment(&segment(2.0));
    let stage = loop {
        if let Step::Aborted(stage) = p
            .steps()
            .recv_timeout(DEADLINE)
            .expect("krok po panice TTS")
        {
            break stage;
        }
    };
    assert_eq!(stage, "TTS");
    // Gniazdo zajęte, dopóki zablokowana wysyłka nie wróci; zwalniamy wyjście
    // zawsze, żeby nieudana asercja nie zawiesiła zamykania potoku.
    let taken = slot.try_start().is_err();
    release_tx.send(()).expect("zwolnienie wyjścia");
    p.stop();
    assert!(
        taken,
        "druga transmisja nie może wystartować obok zablokowanego wyjścia"
    );
    assert!(!slot.is_live(), "gniazdo zwolnione po zakończeniu wątków");
    assert!(
        slot.try_start().is_ok(),
        "nowa transmisja na tym samym slocie"
    );
}

/// Wyjście, które każdą porcję przekazuje do testu.
struct ChannelSink(mpsc::Sender<Vec<f32>>);

impl Sink for ChannelSink {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        let _ = self.0.send(pcm.to_vec());
        Ok(())
    }
}

#[test]
fn sink_keeps_sending_silence_while_tts_is_blocked() {
    let (frames_tx, frames_rx) = mpsc::channel();
    let (tts_entered_tx, tts_entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let mut p = ParallelPipeline::new(
        engines(
            TagStt,
            PassTranslator,
            BlockingTts {
                entered: tts_entered_tx,
                release: release_rx,
                calls: 0,
            },
        ),
        ChannelSink(frames_tx),
        languages(),
        4,
    )
    .with_pacer(Pacer::new(SAMPLE_RATE, 10))
    .with_tick_interval(Duration::from_millis(1));
    p.push_segment(&segment(1.0));
    tts_entered_rx
        .recv_timeout(DEADLINE)
        .expect("TTS zablokowany");

    // TTS nadal zablokowany, a pacer tyka niezależnie: cisza keep-alive płynie.
    let first = frames_rx.recv_timeout(DEADLINE).expect("pierwsza cisza");
    assert!(
        first.iter().all(|sample| *sample == 0.0),
        "to cisza keep-alive"
    );
    let second = frames_rx.recv_timeout(DEADLINE).expect("druga cisza");
    assert!(second.iter().all(|sample| *sample == 0.0));
    release_tx.send(()).expect("zwolnienie TTS");
    p.stop();
}

#[test]
fn output_thread_starts_before_first_segment_and_finish_input_early() {
    let (frames_tx, frames_rx) = mpsc::channel();
    let mut p = ParallelPipeline::new(plain_engines(), ChannelSink(frames_tx), languages(), 4)
        .with_pacer(Pacer::new(SAMPLE_RATE, 10))
        .with_tick_interval(Duration::from_millis(1));
    p.begin();
    let first = frames_rx
        .recv_timeout(DEADLINE)
        .expect("cisza przed pierwszym segmentem");
    assert!(
        first.iter().all(|sample| *sample == 0.0),
        "to cisza keep-alive"
    );

    p.finish_input();
    let second = frames_rx
        .recv_timeout(DEADLINE)
        .expect("cisza po zamknięciu wejścia bez segmentów");
    assert!(second.iter().all(|sample| *sample == 0.0));
    p.stop();
}

#[test]
fn sink_failure_is_reported_as_a_step() {
    let mut p = ParallelPipeline::new(
        plain_engines(),
        MemorySink {
            fail_next: true,
            ..MemorySink::default()
        },
        languages(),
        4,
    );
    p.push_segment(&segment(1.0));
    loop {
        match p.steps().recv_timeout(DEADLINE).expect("krok") {
            Step::SinkFailed(_) => break,
            Step::Sent(_) => panic!("nieoczekiwana wysyłka"),
            Step::Aborted(stage) => panic!("potok przerwany na etapie {stage}"),
            _ => {}
        }
    }
    wait_until("licznik błędu wyjścia", || p.stats().sink_errors == 1);
    p.stop();
}

/// Wyjście, które panikuje przy pierwszej wysyłce.
struct PanicSink;

impl Sink for PanicSink {
    fn send(&mut self, _pcm: &[f32]) -> Result<(), SinkError> {
        panic!("awaria wyjścia")
    }
}

#[test]
fn output_panic_ends_pipeline_with_named_stage() {
    let mut p = ParallelPipeline::new(plain_engines(), PanicSink, languages(), 4);
    p.push_segment(&segment(1.0));
    let stage = loop {
        match p
            .steps()
            .recv_timeout(DEADLINE)
            .expect("krok po panice wyjścia")
        {
            Step::Aborted(stage) => break stage,
            Step::Sent(_) => panic!("po panice nie ma wysyłki"),
            _ => {}
        }
    };
    assert_eq!(stage, "Sink", "krok nazywa etap wyjścia");
    // Silniki zatrzymane przez abort: stop nie czeka na nic, co nie może przyjść.
    p.stop();
}

/// MT pierwsze wywołanie czeka na zwolnienie; konteksty trafiają do testu.
struct GatedRecordingTranslator {
    entered: mpsc::Sender<()>,
    release: mpsc::Receiver<()>,
    contexts: mpsc::Sender<Vec<String>>,
    calls: usize,
}

impl Translator for GatedRecordingTranslator {
    fn translate(&mut self, text: &str, _: &str, _: &str) -> Result<String, EngineError> {
        Ok(text.to_owned())
    }

    fn translate_with_context(
        &mut self,
        text: &str,
        from: &str,
        to: &str,
        previous: &[String],
    ) -> Result<String, EngineError> {
        self.calls += 1;
        if self.calls == 1 {
            let _ = self.entered.send(());
            let _ = self.release.recv();
        }
        let _ = self.contexts.send(previous.to_vec());
        self.translate(text, from, to)
    }
}

#[test]
fn pause_withdraws_in_flight_work_and_resets_context_from_epoch() {
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let (contexts_tx, contexts_rx) = mpsc::channel();
    let mut p = pipeline(
        engines(
            TagStt,
            GatedRecordingTranslator {
                entered: entered_tx,
                release: release_rx,
                contexts: contexts_tx,
                calls: 0,
            },
            SmallTts,
        ),
        1,
    );
    p.push_segment(&segment(1.0));
    entered_rx
        .recv_timeout(DEADLINE)
        .expect("MT zablokowany na pierwszym zdaniu");

    p.pause_flag().store(true, Ordering::SeqCst);
    p.push_segment(&segment(2.0));
    expect_paused(&p);
    p.pause_flag().store(false, Ordering::SeqCst);
    // Więcej niż pojemność kolejki: reset kontekstu nie może zależeć od komunikatu,
    // który przy przepełnieniu wypada.
    for tag in [3.0, 4.0, 5.0] {
        p.push_segment(&segment(tag));
    }
    release_tx.send(()).expect("zwolnienie MT");

    // Pierwszy kontekst to zdanie sprzed pauzy; pierwszy po pauzie musi być pusty.
    let before = contexts_rx.recv_timeout(DEADLINE).expect("MT 1");
    assert_eq!(before, Vec::<String>::new());
    let after = contexts_rx.recv_timeout(DEADLINE).expect("MT po pauzie");
    assert_eq!(
        after,
        Vec::<String>::new(),
        "kontekst wyczyszczony przez zmianę epoki pauzy"
    );
    p.stop();
}

#[test]
fn pause_discards_speech_buffered_in_pacer_and_counts_it() {
    let (frames_tx, frames_rx) = mpsc::channel();
    let mut p = ParallelPipeline::new(
        engines(TagStt, PassTranslator, LongTts),
        ChannelSink(frames_tx),
        languages(),
        4,
    )
    .with_pacer(Pacer::new(SAMPLE_RATE, 10))
    .with_tick_interval(Duration::from_millis(1));
    p.push_segment(&segment(1.0));

    // Czekamy na pierwszą porcję z mową: bufor pacera jest już wypełniony.
    loop {
        let frame = frames_rx.recv_timeout(DEADLINE).expect("porcja mowy");
        if frame.iter().any(|sample| *sample != 0.0) {
            break;
        }
    }
    p.pause_flag().store(true, Ordering::SeqCst);

    // Po pauzie bufor musi zniknąć: dziesięć kolejnych porcji ciszy w 2 s.
    // Bez odrzucenia bufor grałby jeszcze ok. 5 s.
    let deadline = Instant::now() + Duration::from_secs(2);
    let mut silent_run = 0;
    while silent_run < 10 {
        assert!(
            Instant::now() < deadline,
            "bufor pacera nie został odrzucony po pauzie"
        );
        let frame = frames_rx.recv_timeout(DEADLINE).expect("porcja po pauzie");
        if frame.iter().all(|sample| *sample == 0.0) {
            silent_run += 1;
        } else {
            silent_run = 0;
        }
    }
    wait_until("licznik pominiętego audio pacera", || {
        p.stats().pacer_dropped > 0
    });
    assert_eq!(p.stats().pacer_lost, 0, "pauza to nie zgubiona mowa");
    p.stop();
}

/// Wyjście zapisujące porcje; pierwsze wysłanie blokuje do zwolnienia.
struct RecordingBlockingSink {
    frames: mpsc::Sender<Vec<f32>>,
    entered: mpsc::Sender<()>,
    release: mpsc::Receiver<()>,
    blocked: bool,
}

impl Sink for RecordingBlockingSink {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        if !self.blocked && pcm.iter().all(|sample| *sample == 0.0) {
            // Cisza keep-alive sprzed pierwszej mowy: silniki pod obciążeniem bywają wolniejsze
            // niż pierwsze tyknięcie pacera, a zablokować ma się wysyłka mowy.
            return Ok(());
        }
        let _ = self.frames.send(pcm.to_vec());
        if !self.blocked {
            self.blocked = true;
            let _ = self.entered.send(());
            let _ = self.release.recv();
        }
        Ok(())
    }
}

#[test]
fn pause_stops_speech_between_frames_of_one_pacer_batch() {
    let clock = Arc::new(ManualClock::new());
    let (frames_tx, frames_rx) = mpsc::channel();
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let mut p = ParallelPipeline::new(
        engines(TagStt, PassTranslator, LongTts),
        RecordingBlockingSink {
            frames: frames_tx,
            entered: entered_tx,
            release: release_rx,
            blocked: false,
        },
        languages(),
        4,
    )
    .with_clock(Box::new(Arc::clone(&clock)))
    .with_pacer(Pacer::new(SAMPLE_RATE, 10))
    .with_tick_interval(Duration::from_millis(1));
    p.push_segment(&segment(1.0));
    expect_sent(&p); // bufor pacera ma już 5 s mowy

    // Jedno tyknięcie po zastoju wypuszcza całą porcję naraz (do 20 ramek).
    clock.advance(Duration::from_millis(310));
    entered_rx
        .recv_timeout(DEADLINE)
        .expect("pierwsza porcja wysyłana");
    // Pierwsza porcja wyszła przed pauzą; reszta porcji to już mowa do wycofania.
    let _ = frames_rx.recv_timeout(DEADLINE).expect("pierwsza porcja");

    p.pause_flag().store(true, Ordering::SeqCst);
    release_tx.send(()).expect("zwolnienie wyjścia");
    clock.advance(Duration::from_millis(200));

    // Po pauzie wolno płynąć już tylko ciszy keep-alive.
    for index in 0..10 {
        let frame = frames_rx.recv_timeout(DEADLINE).expect("porcja po pauzie");
        assert!(
            frame.iter().all(|sample| *sample == 0.0),
            "mowa po pauzie w porcji {index}"
        );
    }
    p.stop();
}

/// Tłumacz pierwsze tłumaczenie zwraca puste, potem przepuszcza tekst.
struct EmptyOnceTranslator {
    seen: mpsc::Sender<Vec<String>>,
    calls: usize,
}

impl Translator for EmptyOnceTranslator {
    fn translate(&mut self, text: &str, _: &str, _: &str) -> Result<String, EngineError> {
        Ok(text.to_owned())
    }

    fn translate_with_context(
        &mut self,
        text: &str,
        from: &str,
        to: &str,
        previous: &[String],
    ) -> Result<String, EngineError> {
        let _ = self.seen.send(previous.to_vec());
        self.calls += 1;
        if self.calls == 1 {
            Ok(String::new())
        } else {
            self.translate(text, from, to)
        }
    }
}

#[test]
fn empty_translation_is_silent_and_leaves_context() {
    let (seen_tx, seen_rx) = mpsc::channel();
    let (tts_tx, tts_rx) = mpsc::channel();
    let mut p = pipeline(
        engines(
            TagStt,
            EmptyOnceTranslator {
                seen: seen_tx,
                calls: 0,
            },
            AckTts(tts_tx),
        ),
        4,
    );
    p.push_segment(&segment(1.0));
    expect_silent(&p);
    p.push_segment(&segment(2.0));
    expect_sent(&p);

    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("MT 1"),
        Vec::<String>::new()
    );
    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("MT 2"),
        Vec::<String>::new(),
        "puste tłumaczenie nie trafia do kontekstu"
    );
    tts_rx.recv_timeout(DEADLINE).expect("TTS 2");
    assert!(
        tts_rx.try_recv().is_err(),
        "puste tłumaczenie nie trafiło do TTS"
    );
    p.stop();
}

/// Tłumacz mowy pierwsze tłumaczenie zwraca puste, potem zwykłe.
struct EmptyOnceSpeechTranslator {
    seen: mpsc::Sender<Vec<String>>,
    calls: usize,
}

impl SpeechTranslator for EmptyOnceSpeechTranslator {
    fn translate_speech(
        &mut self,
        _pcm: &[f32],
        _from: &str,
        _to: &str,
        previous: &[String],
    ) -> Result<SpeechTranslation, EngineError> {
        let _ = self.seen.send(previous.to_vec());
        self.calls += 1;
        Ok(SpeechTranslation {
            source_text: self.calls.to_string(),
            translated_text: if self.calls == 1 {
                String::new()
            } else {
                format!("t{}", self.calls)
            },
        })
    }
}

#[test]
fn empty_speech_translation_is_silent_and_leaves_context() {
    let (seen_tx, seen_rx) = mpsc::channel();
    let (tts_tx, tts_rx) = mpsc::channel();
    let mut p = pipeline(engines(TagStt, PassTranslator, AckTts(tts_tx)), 4)
        .with_speech_translator(Box::new(EmptyOnceSpeechTranslator {
            seen: seen_tx,
            calls: 0,
        }));
    p.push_segment(&segment(1.0));
    expect_silent(&p);
    p.push_segment(&segment(2.0));
    expect_sent(&p);

    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("1"),
        Vec::<String>::new()
    );
    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("2"),
        Vec::<String>::new(),
        "puste tłumaczenie mowy nie trafia do kontekstu"
    );
    tts_rx.recv_timeout(DEADLINE).expect("TTS 2");
    assert!(
        tts_rx.try_recv().is_err(),
        "puste tłumaczenie mowy nie trafiło do TTS"
    );
    p.stop();
}

/// MT pierwsze wywołanie blokuje się (reszta etapów biegnie dalej).
struct GatedTranslator {
    entered: mpsc::Sender<()>,
    release: mpsc::Receiver<()>,
    calls: usize,
}

impl Translator for GatedTranslator {
    fn translate(&mut self, text: &str, _: &str, _: &str) -> Result<String, EngineError> {
        Ok(text.to_owned())
    }

    fn translate_with_context(
        &mut self,
        text: &str,
        from: &str,
        to: &str,
        _previous: &[String],
    ) -> Result<String, EngineError> {
        self.calls += 1;
        if self.calls == 1 {
            let _ = self.entered.send(());
            let _ = self.release.recv();
        }
        self.translate(text, from, to)
    }
}

/// TTS pierwsze wywołanie blokuje się (reszta etapów biegnie dalej).
struct GatedTts {
    entered: mpsc::Sender<()>,
    release: mpsc::Receiver<()>,
    calls: usize,
}

impl Tts for GatedTts {
    fn synthesize(&mut self, _text: &str, _lang: &str) -> Result<Vec<f32>, EngineError> {
        self.calls += 1;
        if self.calls == 1 {
            let _ = self.entered.send(());
            let _ = self.release.recv();
        }
        Ok(vec![0.1; 8])
    }
}

/// Wyjście blokujące pierwsze wysłanie i liczące wszystkie.
struct GatedSink {
    entered: mpsc::Sender<()>,
    release: mpsc::Receiver<()>,
    sends: Arc<AtomicUsize>,
}

impl Sink for GatedSink {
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
fn overload_in_mt_queue_drops_oldest_and_counts() {
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let (stt_tx, stt_rx) = mpsc::channel();
    let mut p = pipeline(
        engines(
            AckStt(stt_tx),
            GatedTranslator {
                entered: entered_tx,
                release: release_rx,
                calls: 0,
            },
            SmallTts,
        ),
        2,
    );
    p.push_segment(&segment(1.0));
    entered_rx.recv_timeout(DEADLINE).expect("MT zablokowany");
    for tag in [2.0, 3.0, 4.0] {
        p.push_segment(&segment(tag));
        stt_rx.recv_timeout(DEADLINE).expect("STT przetworzył");
    }
    wait_until("odrzucenie w kolejce MT", || p.stats().dropped == 1);
    release_tx.send(()).expect("zwolnienie MT");
    p.stop();
}

#[test]
fn overload_in_tts_queue_drops_oldest_and_counts() {
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let (stt_tx, stt_rx) = mpsc::channel();
    let (mt_tx, mt_rx) = mpsc::channel();
    let mut p = pipeline(
        engines(
            AckStt(stt_tx),
            AckTranslator(mt_tx),
            GatedTts {
                entered: entered_tx,
                release: release_rx,
                calls: 0,
            },
        ),
        2,
    );
    p.push_segment(&segment(1.0));
    entered_rx.recv_timeout(DEADLINE).expect("TTS zablokowany");
    for tag in [2.0, 3.0, 4.0] {
        p.push_segment(&segment(tag));
        stt_rx.recv_timeout(DEADLINE).expect("STT przetworzył");
        mt_rx.recv_timeout(DEADLINE).expect("MT przetworzył");
    }
    wait_until("odrzucenie w kolejce TTS", || p.stats().dropped == 1);
    release_tx.send(()).expect("zwolnienie TTS");
    p.stop();
}

#[test]
fn overload_in_sink_queue_drops_oldest_and_counts() {
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let (stt_tx, stt_rx) = mpsc::channel();
    let (tts_tx, tts_rx) = mpsc::channel();
    let sends = Arc::new(AtomicUsize::new(0));
    let mut p = ParallelPipeline::new(
        engines(AckStt(stt_tx), PassTranslator, AckTts(tts_tx)),
        GatedSink {
            entered: entered_tx,
            release: release_rx,
            sends: Arc::clone(&sends),
        },
        languages(),
        2,
    );
    p.push_segment(&segment(1.0));
    entered_rx
        .recv_timeout(DEADLINE)
        .expect("wyjście zablokowane");
    for tag in [2.0, 3.0, 4.0] {
        p.push_segment(&segment(tag));
        stt_rx.recv_timeout(DEADLINE).expect("STT przetworzył");
        tts_rx.recv_timeout(DEADLINE).expect("TTS przetworzył");
    }
    wait_until("odrzucenie w kolejce wyjścia", || p.stats().dropped == 1);
    release_tx.send(()).expect("zwolnienie wyjścia");
    p.stop();
}

#[derive(Clone)]
struct RecordingTranslator {
    seen: mpsc::Sender<Vec<String>>,
}

impl Translator for RecordingTranslator {
    fn translate(&mut self, text: &str, _: &str, _: &str) -> Result<String, EngineError> {
        Ok(text.to_owned())
    }

    fn translate_with_context(
        &mut self,
        text: &str,
        from: &str,
        to: &str,
        previous: &[String],
    ) -> Result<String, EngineError> {
        let _ = self.seen.send(previous.to_vec());
        self.translate(text, from, to)
    }
}

#[test]
fn translator_context_keeps_at_most_two_source_sentences() {
    let (seen_tx, seen_rx) = mpsc::channel();
    let mut p = pipeline(
        engines(TagStt, RecordingTranslator { seen: seen_tx }, SmallTts),
        8,
    );
    for tag in 1..=5 {
        p.push_segment(&segment(tag as f32));
    }
    let mut contexts = Vec::new();
    for _ in 0..5 {
        contexts.push(seen_rx.recv_timeout(DEADLINE).expect("tłumaczenie"));
    }
    assert_eq!(contexts[0], Vec::<String>::new());
    assert_eq!(contexts[1], vec!["1".to_string()]);
    assert_eq!(contexts[2], vec!["1".to_string(), "2".to_string()]);
    assert_eq!(contexts[3], vec!["2".to_string(), "3".to_string()]);
    assert_eq!(contexts[4], vec!["3".to_string(), "4".to_string()]);
    p.stop();
}

#[test]
fn pause_clears_translation_context() {
    let (seen_tx, seen_rx) = mpsc::channel();
    let mut p = pipeline(
        engines(TagStt, RecordingTranslator { seen: seen_tx }, SmallTts),
        4,
    );
    p.push_segment(&segment(1.0));
    p.push_segment(&segment(2.0));
    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("MT 1"),
        Vec::<String>::new()
    );
    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("MT 2"),
        vec!["1".to_string()]
    );
    // Kroki wysyłki zdań 1 i 2 mogą dojść po ustawieniu pauzy; odbieramy je wcześniej.
    expect_sent(&p);
    expect_sent(&p);

    p.pause_flag().store(true, Ordering::SeqCst);
    p.push_segment(&segment(3.0));
    expect_paused(&p);

    p.pause_flag().store(false, Ordering::SeqCst);
    p.push_segment(&segment(4.0));
    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("MT po pauzie"),
        Vec::<String>::new(),
        "kontekst wyczyszczony przez pauzę"
    );
    p.stop();
}

/// STT numeruje wypowiedzi kolejno: "1", "2", ...
struct CountingStt(usize);

impl Stt for CountingStt {
    fn transcribe(&mut self, _: &[f32], _: &str) -> Result<String, EngineError> {
        self.0 += 1;
        Ok(self.0.to_string())
    }
}

/// Tłumaczenie mowy numeruje wypowiedzi i zapisuje kontekst, który dostało.
struct RecordingSpeechTranslator {
    seen: mpsc::Sender<Vec<String>>,
    calls: usize,
}

impl SpeechTranslator for RecordingSpeechTranslator {
    fn translate_speech(
        &mut self,
        _pcm: &[f32],
        _from: &str,
        _to: &str,
        previous: &[String],
    ) -> Result<SpeechTranslation, EngineError> {
        self.calls += 1;
        let _ = self.seen.send(previous.to_vec());
        Ok(SpeechTranslation {
            source_text: self.calls.to_string(),
            translated_text: format!("t{}", self.calls),
        })
    }
}

#[test]
fn speech_translator_replaces_stt_and_mt_and_keeps_context() {
    let (seen_tx, seen_rx) = mpsc::channel();
    let mut p =
        pipeline(plain_engines(), 4).with_speech_translator(Box::new(RecordingSpeechTranslator {
            seen: seen_tx,
            calls: 0,
        }));
    for tag in 1..=3 {
        p.push_segment(&segment(tag as f32));
    }
    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("1"),
        Vec::<String>::new()
    );
    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("2"),
        vec!["1".to_string()]
    );
    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("3"),
        vec!["1".to_string(), "2".to_string()]
    );
    // Kroki wysyłki zdań 1-3 mogą dojść po ustawieniu pauzy; odbieramy je wcześniej.
    expect_sent(&p);
    expect_sent(&p);
    expect_sent(&p);

    p.pause_flag().store(true, Ordering::SeqCst);
    p.push_segment(&segment(4.0));
    expect_paused(&p);
    p.pause_flag().store(false, Ordering::SeqCst);
    p.push_segment(&segment(5.0));
    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("po pauzie"),
        Vec::<String>::new(),
        "kontekst wyczyszczony przez pauzę"
    );
    p.stop();
}

#[test]
fn sequential_pipeline_passes_context_and_clears_it_on_pause() {
    let (seen_tx, seen_rx) = mpsc::channel();
    let mut p = Pipeline::new(
        engines(
            CountingStt(0),
            RecordingTranslator { seen: seen_tx },
            SmallTts,
        ),
        MemorySink::default(),
        languages(),
        Vad::default(),
        4,
    );
    p.push_audio(&utterance());
    assert!(matches!(p.process_next(), Step::Sent(_)));
    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("MT 1"),
        Vec::<String>::new()
    );

    p.push_audio(&utterance());
    assert!(matches!(p.process_next(), Step::Sent(_)));
    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("MT 2"),
        vec!["1".to_string()]
    );

    p.pause_flag().store(true, Ordering::SeqCst);
    p.push_audio(&utterance());
    assert_eq!(p.process_next(), Step::Paused);

    p.pause_flag().store(false, Ordering::SeqCst);
    p.push_audio(&utterance());
    assert!(matches!(p.process_next(), Step::Sent(_)));
    assert_eq!(
        seen_rx.recv_timeout(DEADLINE).expect("MT po pauzie"),
        Vec::<String>::new(),
        "kontekst wyczyszczony przez pauzę"
    );
}

/// TTS: amplituda zależy od numeru wypowiedzi (1 → 0.5, pozostałe → 0.25).
struct TaggedTts;

impl Tts for TaggedTts {
    fn synthesize(&mut self, text: &str, _lang: &str) -> Result<Vec<f32>, EngineError> {
        let amplitude = if text == "1" { 0.5 } else { 0.25 };
        Ok(vec![amplitude; SAMPLE_RATE as usize * 2])
    }
}

#[test]
fn pause_switched_on_and_off_while_sink_blocked_discards_old_speech() {
    let pause = Arc::new(PauseControl::new());
    let (frames_tx, frames_rx) = mpsc::channel();
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let mut p = ParallelPipeline::new(
        engines(TagStt, PassTranslator, TaggedTts),
        RecordingBlockingSink {
            frames: frames_tx,
            entered: entered_tx,
            release: release_rx,
            blocked: false,
        },
        languages(),
        4,
    )
    .with_pause_control(Arc::clone(&pause))
    .with_pacer(Pacer::new(SAMPLE_RATE, 10))
    .with_tick_interval(Duration::from_millis(1));
    p.push_segment(&segment(1.0));
    // Pierwsza porcja starej mowy wyszła przed blokadą; następna wisi w wysyłce.
    let first = frames_rx.recv_timeout(DEADLINE).expect("pierwsza porcja");
    assert!(first.iter().any(|sample| *sample != 0.0), "to mowa");
    entered_rx
        .recv_timeout(DEADLINE)
        .expect("wyjście zablokowane w wysyłce");

    // Pauza włączona i wyłączona, zanim zablokowana wysyłka wróci.
    pause.set(true);
    pause.set(false);
    release_tx.send(()).expect("zwolnienie wyjścia");

    // Po odblokowaniu bufor pacera ze starą mową musi zostać odrzucony.
    let frame = loop {
        let frame = frames_rx.recv_timeout(DEADLINE).expect("porcja po pauzie");
        if frame.iter().all(|sample| *sample == 0.0) {
            break frame;
        }
        assert!(
            frame.iter().all(|sample| (*sample - 0.5).abs() > 1e-6),
            "stara mowa zagrana po pauzie"
        );
    };
    assert!(
        frame.iter().all(|sample| *sample == 0.0),
        "cisza keep-alive"
    );

    // Nowa mowa po wznowieniu musi dotrzeć.
    p.push_segment(&segment(2.0));
    let deadline = Instant::now() + DEADLINE;
    loop {
        assert!(Instant::now() < deadline, "nowa mowa nie dotarła");
        let frame = frames_rx.recv_timeout(DEADLINE).expect("porcja");
        if frame.iter().any(|sample| (*sample - 0.25).abs() < 1e-6) {
            break;
        }
        assert!(
            frame.iter().all(|sample| (*sample - 0.5).abs() > 1e-6),
            "stara mowa nie może wrócić"
        );
    }
    p.stop();
}

// ---------------------------------------------------------------------------
// Strumieniowe TTS (issue #851, ADR-0127)
// ---------------------------------------------------------------------------

/// Polecenie testu dla [`ScriptedTts`].
enum Cue {
    Chunk(Vec<f32>),
    Fail,
    Done,
}

/// Zdarzenie zgłaszane testowi przez [`ScriptedTts`].
#[derive(Debug, PartialEq)]
enum TtsEvent {
    Entered,
    Interrupted,
}

/// TTS sterowany przez test: oddaje fragmenty dokładnie wtedy, gdy test je poda.
struct ScriptedTts {
    cues: mpsc::Receiver<Cue>,
    events: mpsc::Sender<TtsEvent>,
}

impl Tts for ScriptedTts {
    fn synthesize(&mut self, _: &str, _: &str) -> Result<Vec<f32>, EngineError> {
        panic!("potok równoległy ma używać strumienia")
    }

    fn synthesize_streaming(
        &mut self,
        _: &str,
        _: &str,
        emit: &mut dyn FnMut(Vec<f32>) -> ControlFlow<()>,
    ) -> Result<(), EngineError> {
        let _ = self.events.send(TtsEvent::Entered);
        loop {
            match self.cues.recv() {
                Ok(Cue::Chunk(pcm)) => {
                    if emit(pcm).is_break() {
                        let _ = self.events.send(TtsEvent::Interrupted);
                        return Ok(());
                    }
                }
                Ok(Cue::Fail) => return Err(EngineError::Timeout),
                Ok(Cue::Done) | Err(_) => return Ok(()),
            }
        }
    }
}

/// Potok ze sterowanym TTS i końcówki kanałów testu.
struct Streaming {
    pipeline: ParallelPipeline<ChannelSink>,
    cues: mpsc::Sender<Cue>,
    events: mpsc::Receiver<TtsEvent>,
    frames: mpsc::Receiver<Vec<f32>>,
    clock: Arc<ManualClock>,
    pause: Arc<PauseControl>,
}

impl Streaming {
    fn new(pacer: Option<Pacer>) -> Self {
        let (cues, cues_rx) = mpsc::channel();
        let (events_tx, events) = mpsc::channel();
        let (frames_tx, frames) = mpsc::channel();
        let clock = Arc::new(ManualClock::new());
        let pause = Arc::new(PauseControl::new());
        let tts = ScriptedTts {
            cues: cues_rx,
            events: events_tx,
        };
        let mut pipeline = ParallelPipeline::new(
            engines(TagStt, PassTranslator, tts),
            ChannelSink(frames_tx),
            languages(),
            4,
        )
        .with_clock(Box::new(Arc::clone(&clock)))
        .with_pause_control(Arc::clone(&pause))
        .with_tick_interval(Duration::from_millis(1));
        if let Some(mut pacer) = pacer {
            // Zegar zakotwiczony: od teraz każde 10 ms to dokładnie jedna porcja.
            pacer.tick(Duration::ZERO);
            pipeline = pipeline.with_pacer(pacer);
        }
        Self {
            pipeline,
            cues,
            events,
            frames,
            clock,
            pause,
        }
    }

    /// Wysyła segment i czeka, aż TTS zacznie jego syntezę.
    fn begin_sentence(&mut self, tag: f32) {
        self.pipeline.push_segment(&segment(tag));
        assert_eq!(self.event(), TtsEvent::Entered);
    }

    fn event(&self) -> TtsEvent {
        self.events.recv_timeout(DEADLINE).expect("zdarzenie TTS")
    }

    fn cue(&self, cue: Cue) {
        self.cues.send(cue).expect("polecenie TTS");
    }

    fn frame(&self) -> Vec<f32> {
        self.frames.recv_timeout(DEADLINE).expect("porcja wyjścia")
    }

    fn step(&self) -> Step {
        self.pipeline
            .steps()
            .recv_timeout(DEADLINE)
            .expect("krok potoku")
    }

    /// Przesuwa zegar o jedną porcję pacera (10 ms) i zwraca tę porcję.
    fn next_frame(&self) -> Vec<f32> {
        self.clock.advance(Duration::from_millis(10));
        self.frame()
    }

    /// Przewija ciszę aż do pierwszej porcji mowy.
    fn first_speech(&self) -> Vec<f32> {
        let deadline = Instant::now() + DEADLINE;
        loop {
            assert!(Instant::now() < deadline, "mowa nie dotarła");
            let frame = self.next_frame();
            if frame.iter().any(|sample| *sample != 0.0) {
                return frame;
            }
        }
    }
}

#[test]
fn first_chunk_is_sent_before_synthesis_ends_and_counts_as_one_sentence() {
    let mut t = Streaming::new(None);
    t.begin_sentence(1.0);
    t.clock.advance(Duration::from_millis(700));
    t.cue(Cue::Chunk(vec![0.1; 3]));
    // Synteza trwa (brak `Done`), a pierwszy fragment jest już na wyjściu.
    assert_eq!(t.frame(), [0.1; 3]);
    t.clock.advance(Duration::from_millis(2500));
    t.cue(Cue::Chunk(vec![0.2; 5]));
    assert_eq!(t.frame(), [0.2; 5]);
    assert_eq!(t.pipeline.stats().sent, 0, "zdanie jeszcze trwa");
    t.cue(Cue::Done);
    let Step::Sent(sent) = t.step() else {
        panic!("oczekiwano wysłanego zdania")
    };
    assert_eq!((sent.seq, sent.samples), (1, 8));
    assert_eq!(sent.source_text, "1");
    assert_eq!(sent.latency, Duration::from_millis(700));
    assert_eq!(sent.tts_time, Duration::from_millis(700));
    assert!(
        t.pipeline.steps().try_recv().is_err(),
        "jeden krok na zdanie"
    );
    assert_eq!(t.pipeline.stop().sent, 1);
}

#[test]
fn pause_during_synthesis_discards_the_rest_of_the_sentence() {
    let mut t = Streaming::new(None);
    t.begin_sentence(1.0);
    t.cue(Cue::Chunk(vec![0.1; 3]));
    assert_eq!(t.frame(), [0.1; 3]);

    // Pauza zdjęta przed kolejnym fragmentem też wycofuje resztę zdania.
    t.pause.set(true);
    assert_eq!(
        t.step(),
        Step::Paused,
        "zdanie wycofane bez czekania na TTS"
    );
    t.pause.set(false);
    t.cue(Cue::Chunk(vec![0.2; 3]));
    assert_eq!(t.event(), TtsEvent::Interrupted);

    t.begin_sentence(2.0);
    t.cue(Cue::Chunk(vec![0.3; 3]));
    t.cue(Cue::Done);
    assert_eq!(t.frame(), [0.3; 3], "stara mowa nie wraca");
    assert!(matches!(t.step(), Step::Sent(sent) if sent.source_text == "2"));
    let stats = t.pipeline.stop();
    assert_eq!((stats.sent, stats.failed, stats.dropped), (1, 0, 0));
}

#[test]
fn stop_during_synthesis_discards_the_rest_of_the_sentence() {
    let mut t = Streaming::new(None);
    t.begin_sentence(1.0);
    t.cue(Cue::Chunk(vec![0.1; 3]));
    assert_eq!(t.frame(), [0.1; 3]);
    let stats = t.pipeline.stop();
    assert_eq!(stats.sent, 0);
    t.cues.send(Cue::Chunk(vec![0.2; 3])).expect("fragment");
    assert_eq!(
        t.events.recv_timeout(DEADLINE).expect("zdarzenie"),
        TtsEvent::Interrupted
    );
    assert!(t.frames.recv().is_err(), "po stopie nic nie wychodzi");
}

#[test]
fn error_midway_keeps_played_audio_and_continues_with_the_next_sentence() {
    let mut t = Streaming::new(None);
    t.begin_sentence(1.0);
    t.cue(Cue::Chunk(vec![0.1; 3]));
    t.cue(Cue::Fail);
    assert_eq!(t.step(), Step::Skipped(EngineError::Timeout));
    t.begin_sentence(2.0);
    t.cue(Cue::Chunk(vec![0.2; 3]));
    t.cue(Cue::Done);
    assert!(matches!(t.step(), Step::Sent(sent) if sent.seq == 1 && sent.source_text == "2"));
    let stats = t.pipeline.stop();
    assert_eq!((stats.sent, stats.failed), (1, 1));
    let frames: Vec<_> = t.frames.iter().collect();
    assert_eq!(frames, [[0.1; 3], [0.2; 3]], "bez powtórki");
}

#[test]
fn small_chunks_are_buffered_and_silence_flows_while_waiting() {
    let mut t = Streaming::new(Some(Pacer::new(OUTPUT_SAMPLE_RATE, 10)));
    t.begin_sentence(1.0);
    // 100 ms to za mało na start: drobna przerwa w sieci rozcięłaby słowo.
    t.cue(Cue::Chunk(vec![0.1; 2400]));
    for _ in 0..20 {
        assert_eq!(t.next_frame(), [0.0; 240], "cisza keep-alive");
    }
    t.cue(Cue::Chunk(vec![0.1; 2400]));
    assert_eq!(t.first_speech(), [0.1; 240]);
    for _ in 1..20 {
        assert_eq!(t.next_frame(), [0.1; 240], "mowa bez dziur");
    }
    // Synteza stoi: cisza płynie dalej, a następny fragment nadal należy do zdania.
    for _ in 0..5 {
        assert_eq!(t.next_frame(), [0.0; 240], "cisza keep-alive");
    }
    t.cue(Cue::Chunk(vec![0.2; 240]));
    assert_eq!(t.first_speech(), [0.2; 240]);
    t.cue(Cue::Done);
    assert!(matches!(t.step(), Step::Sent(sent) if sent.samples == 5040));
    t.pipeline.stop();
}

#[test]
fn sentences_that_waited_too_long_are_dropped_whole() {
    let mut t = Streaming::new(Some(Pacer::new(SAMPLE_RATE, 10).with_max_queue(4000)));
    let sentence = |t: &mut Streaming, tag: f32| {
        t.begin_sentence(tag);
        t.cue(Cue::Chunk(vec![tag; 8000]));
        t.cue(Cue::Done);
    };
    // Pierwsze zdanie już gra; potem zegar stoi, więc następne czekają.
    sentence(&mut t, 1.0);
    let mut heard = t.first_speech();
    sentence(&mut t, 2.0);
    sentence(&mut t, 3.0);
    // Czwarte jest już w syntezie, gdy mija limit wieku poprzednich, a samo jest świeże.
    t.clock.advance(Duration::from_secs(15));
    t.begin_sentence(4.0);
    t.clock.advance(Duration::from_secs(6));
    t.cue(Cue::Chunk(vec![4.0; 8000]));
    t.cue(Cue::Done);
    let deadline = Instant::now() + DEADLINE;
    while !heard.contains(&4.0) {
        assert!(Instant::now() < deadline, "świeże zdanie nie dotarło");
        heard.extend(t.next_frame());
    }
    heard.retain(|sample| *sample != 0.0);
    heard.dedup();
    assert_eq!(heard, [1.0, 4.0]);
    assert_eq!(t.pipeline.stop().dropped, 2);
}

#[test]
fn a_burst_of_ready_sentences_is_played_whole() {
    let mut t = Streaming::new(Some(Pacer::new(SAMPLE_RATE, 10).with_max_queue(4000)));
    // Zegar stoi, więc zdania 2-4 czekają za pierwszym jak po powrocie z awarii.
    for tag in 1..=4 {
        t.begin_sentence(tag as f32);
        t.cue(Cue::Chunk(vec![tag as f32; 8000]));
        t.cue(Cue::Done);
    }
    let mut heard = t.first_speech();
    while heard.len() < 4 * 8000 {
        heard.extend(t.next_frame());
    }
    heard.dedup();
    assert_eq!(heard, [1.0, 2.0, 3.0, 4.0]);
    assert_eq!(t.pipeline.stop().dropped, 0);
}

#[test]
fn next_sentence_waits_for_space_instead_of_cutting_the_previous_one() {
    let mut t = Streaming::new(Some(Pacer::new(SAMPLE_RATE, 10).with_max_queue(4000)));
    let speech: Vec<f32> = (1..=16_000).map(|n| n as f32).collect();
    // Dwa zdania po 8000 próbek przy buforze na 4000: drugie zaczyna się przy pełnym buforze.
    for (tag, sentence) in [1.0, 2.0].into_iter().zip(speech.chunks(8000)) {
        t.begin_sentence(tag);
        t.cue(Cue::Chunk(sentence.to_vec()));
        t.cue(Cue::Done);
    }
    // Wejście w trzecie zdanie dowodzi, że oba poprzednie są już oddane.
    t.begin_sentence(3.0);
    let mut heard = t.first_speech();
    while heard.len() < speech.len() {
        heard.extend(t.next_frame());
    }
    assert!(heard == speech, "oba zdania w całości i w kolejności");
    assert_eq!(t.pipeline.stop().pacer_dropped, 0);
}

#[test]
fn long_streamed_sentence_does_not_lose_its_middle_in_the_pacer() {
    let mut t = Streaming::new(Some(Pacer::new(SAMPLE_RATE, 10).with_max_queue(4000)));
    t.begin_sentence(1.0);
    let speech: Vec<f32> = (1..=16_000).map(|n| n as f32).collect();
    for chunk in speech.chunks(1000) {
        t.cue(Cue::Chunk(chunk.to_vec()));
    }
    t.cue(Cue::Done);
    // Wejście w następne zdanie dowodzi, że wszystkie fragmenty są już oddane.
    t.begin_sentence(2.0);
    let mut heard = t.first_speech();
    while heard.len() < speech.len() {
        heard.extend(t.next_frame());
    }
    assert!(heard == speech, "całe zdanie w kolejności");
    assert!(matches!(t.step(), Step::Sent(sent) if sent.samples == 16_000));
    assert_eq!(t.pipeline.stop().pacer_dropped, 0);
}

/// TTS: dwa fragmenty na zdanie (wartość = numer zdania), koniec zgłaszany testowi.
struct TwoChunkTts(mpsc::Sender<()>);

impl Tts for TwoChunkTts {
    fn synthesize(&mut self, _: &str, _: &str) -> Result<Vec<f32>, EngineError> {
        panic!("potok równoległy ma używać strumienia")
    }

    fn synthesize_streaming(
        &mut self,
        text: &str,
        _: &str,
        emit: &mut dyn FnMut(Vec<f32>) -> ControlFlow<()>,
    ) -> Result<(), EngineError> {
        let tag: f32 = text.parse().expect("numer zdania");
        let _ = emit(vec![tag; 2]);
        let _ = emit(vec![tag; 3]);
        let _ = self.0.send(());
        Ok(())
    }
}

#[test]
fn overload_drops_whole_streamed_sentences_without_mixing_them() {
    let (frames_tx, frames_rx) = mpsc::channel();
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel();
    let mut p = ParallelPipeline::new(
        engines(TagStt, PassTranslator, TwoChunkTts(done_tx)),
        RecordingBlockingSink {
            frames: frames_tx,
            entered: entered_tx,
            release: release_rx,
            blocked: false,
        },
        languages(),
        1,
    );
    p.push_segment(&segment(1.0));
    entered_rx.recv_timeout(DEADLINE).expect("wyjście stoi");
    done_rx.recv_timeout(DEADLINE).expect("synteza 1");
    for tag in [2.0, 3.0] {
        p.push_segment(&segment(tag));
        done_rx.recv_timeout(DEADLINE).expect("synteza");
    }
    assert_eq!(p.stats().dropped, 1, "wypadło jedno całe zdanie");
    release_tx.send(()).expect("zwolnienie wyjścia");
    for expected in ["1", "3"] {
        let step = p.steps().recv_timeout(DEADLINE).expect("krok");
        assert!(matches!(step, Step::Sent(sent) if sent.source_text == expected));
    }
    p.stop();
    let frames: Vec<_> = frames_rx.iter().collect();
    assert_eq!(
        frames,
        [vec![1.0; 2], vec![1.0; 3], vec![3.0; 2], vec![3.0; 3]]
    );
}

/// STT, które na każde polecenie testu pracuje przez podany czas zegara.
struct TimedStt {
    clock: Arc<ManualClock>,
    work: mpsc::Receiver<Duration>,
    calls: Arc<AtomicUsize>,
}

impl Stt for TimedStt {
    fn transcribe(&mut self, pcm: &[f32], _: &str) -> Result<String, EngineError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        if let Ok(time) = self.work.recv() {
            self.clock.advance(time);
        }
        Ok(format!("{:.0}", pcm[0]))
    }
}

/// Potok z [`TimedStt`]: zegar, polecenia pracy STT i licznik jego wywołań.
fn timed_pipeline() -> (
    ParallelPipeline<MemorySink>,
    Arc<ManualClock>,
    mpsc::Sender<Duration>,
    Arc<AtomicUsize>,
) {
    let clock = Arc::new(ManualClock::new());
    let calls = Arc::new(AtomicUsize::new(0));
    let (work, work_rx) = mpsc::channel();
    let stt = TimedStt {
        clock: Arc::clone(&clock),
        work: work_rx,
        calls: Arc::clone(&calls),
    };
    let p = pipeline(engines(stt, PassTranslator, SmallTts), 8)
        .with_clock(Box::new(Arc::clone(&clock)));
    (p, clock, work, calls)
}

fn next_sent<S: Sink + Send + 'static>(p: &ParallelPipeline<S>) -> (String, Duration) {
    match p.steps().recv_timeout(DEADLINE).expect("krok potoku") {
        Step::Sent(sent) => (sent.source_text, sent.latency),
        other => panic!("oczekiwano wysłanego zdania, jest {other:?}"),
    }
}

/// Mutacja: czas liczony od zdjęcia z kolejki daje 1 s dla każdego zdania.
#[test]
fn latency_of_a_burst_includes_waiting_in_the_queue() {
    let (mut p, _clock, work, _calls) = timed_pipeline();
    for tag in 1..=5 {
        p.push_segment(&segment(tag as f32));
    }
    for n in 1..=5 {
        work.send(Duration::from_secs(1)).expect("praca STT");
        assert_eq!(next_sent(&p), (n.to_string(), Duration::from_secs(n)));
    }
    assert_eq!(p.stop().dropped, 0);
}

/// Zdanie co 5 s, a pierwsze rozpoznanie trwa 45 s: słuchacz wraca od razu do bieżącej mowy.
/// Mutacja: brak limitu przed rozpoznaniem odtwarza też zdania 3-6.
#[test]
fn after_a_stall_only_the_oldest_sentences_are_lost() {
    let (mut p, clock, work, calls) = timed_pipeline();
    p.push_segment(&segment(1.0));
    wait_until("pierwsze rozpoznanie", || calls.load(Ordering::SeqCst) == 1);
    for tag in 2..=10 {
        clock.advance(Duration::from_secs(5));
        p.push_segment(&segment(tag as f32));
    }
    for _ in 0..10 {
        work.send(Duration::ZERO).expect("praca STT");
    }
    // Zdanie 6 ma równo 20 s, więc też wypada.
    for (tag, age) in [("7", 15), ("8", 10), ("9", 5), ("10", 0)] {
        assert_eq!(next_sent(&p), (tag.to_owned(), Duration::from_secs(age)));
    }
    assert_eq!(calls.load(Ordering::SeqCst), 5, "stare zdania bez STT");
    let stats = p.stop();
    assert_eq!(
        (stats.sent, stats.dropped),
        (4, 6),
        "każda zguba w liczniku"
    );
}

/// Mutacja: brak limitu przed syntezą daje syntezę zdania, którego nikt nie usłyszy.
#[test]
fn a_sentence_too_old_for_synthesis_is_counted_and_not_spoken() {
    let mut t = Streaming::new(None);
    t.begin_sentence(1.0);
    t.pipeline.push_segment(&segment(2.0));
    t.cue(Cue::Chunk(vec![0.1; 3]));
    assert_eq!(t.frame(), [0.1; 3]);
    t.clock.advance(Duration::from_secs(21));
    t.cue(Cue::Done);
    assert!(matches!(t.step(), Step::Sent(sent) if sent.source_text == "1"));
    wait_until("zguba w liczniku", || t.pipeline.stats().dropped == 1);
    t.begin_sentence(3.0);
    t.cue(Cue::Chunk(vec![0.3; 3]));
    t.cue(Cue::Done);
    assert!(matches!(t.step(), Step::Sent(sent) if sent.source_text == "3"));
    assert_eq!(t.pipeline.stop().dropped, 1);
}

/// Mowa sprzed pauzy to decyzja nadawcy, więc nawet stara nie liczy się jako zguba.
#[test]
fn old_speech_from_before_a_pause_is_withdrawn_not_lost() {
    let mut t = Streaming::new(None);
    t.begin_sentence(1.0);
    t.pipeline.push_segment(&segment(2.0));
    t.pause.set(true);
    t.clock.advance(Duration::from_secs(30));
    t.pause.set(false);
    t.cue(Cue::Done);
    assert_eq!(t.step(), Step::Paused);
    assert_eq!(t.step(), Step::Paused);
    t.begin_sentence(3.0);
    t.cue(Cue::Chunk(vec![0.3; 3]));
    t.cue(Cue::Done);
    assert!(matches!(t.step(), Step::Sent(sent) if sent.source_text == "3"));
    assert_eq!(t.pipeline.stop().dropped, 0);
}
