//! Tryb mowa na mowę (ADR-0124, #672) z atrapą tłumacza: dźwięk, teksty, pauza, awarie.

use broadcaster::gemini_translate::{LiveTranslator, OUTPUT_RATE, TranslateEvent};
use broadcaster::live::{LiveBroadcast, LiveMode, LiveSnapshot, PcmSource, Reopen};
use broadcaster::pipeline::EngineError;
use broadcaster::session::BroadcastSlot;
use broadcaster::sink::{Sink, SinkError};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

const DEADLINE: Duration = Duration::from_secs(10);
const POLL: Duration = Duration::from_millis(1);
/// Poziom mowy z mikrofonu i poziom dźwięku tłumaczenia: różne, żeby się nie pomyliły.
const MICROPHONE: f32 = 0.25;
const TRANSLATION: f32 = 0.5;

fn wait_until(what: &str, mut condition: impl FnMut() -> bool) {
    let deadline = Instant::now() + DEADLINE;
    while !condition() {
        assert!(Instant::now() < deadline, "nie doczekano: {what}");
        thread::park_timeout(POLL);
    }
}

/// Mikrofon w czasie rzeczywistym: stały poziom, porcje po 20 ms.
struct Microphone;

impl PcmSource for Microphone {
    fn read(&mut self, _max: usize) -> Vec<f32> {
        thread::sleep(Duration::from_millis(20));
        vec![MICROPHONE; 320]
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Mikrofon w czasie rzeczywistym: 1,5 s mowy, potem cisza.
struct OneSentence(usize, Instant);

impl PcmSource for OneSentence {
    fn read(&mut self, max: usize) -> Vec<f32> {
        let first = self.0;
        // Do wyznaczonej chwili, nie o stały czas: macOS w CI śpi dłużej, niż prosimy.
        let due = self.1 + Duration::from_micros((first as u64 + 320) * 1_000 / 16);
        thread::sleep(due.saturating_duration_since(Instant::now()));
        // Jak urządzenie: po przestoju oddaje całą zaległość. Krótki odczyt znaczy dla programu,
        // że bufor jest pusty, a ostatnia próbka sprzed chwili.
        let recorded = (self.1.elapsed().as_micros() * 16 / 1_000) as usize;
        self.0 = recorded.clamp(first + 320, first + max);
        (first..self.0)
            .map(|at| if at < 24_000 { MICROPHONE } else { 0.0 })
            .collect()
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Wspólny stan atrapy: co dostała i co ma oddać.
#[derive(Default)]
struct Fake {
    pushed: Mutex<Vec<f32>>,
    events: Mutex<Vec<TranslateEvent>>,
    discards: AtomicUsize,
    dropped_ms: AtomicU64,
    created: AtomicBool,
    stopped: AtomicBool,
}

impl Fake {
    fn deliver(&self, event: TranslateEvent) {
        self.events.lock().unwrap().push(event);
    }

    /// Oddaje dźwięk tłumaczenia o podanej długości i czeka, aż transmisja go odbierze.
    fn speak(&self, level: f32, length: Duration) {
        let samples = (length.as_secs_f64() * f64::from(OUTPUT_RATE)) as usize;
        self.deliver(TranslateEvent::Audio(vec![level; samples]));
        wait_until("odebranie dźwięku", || {
            self.events.lock().unwrap().is_empty()
        });
    }
}

struct FakeTranslator(Arc<Fake>);

impl LiveTranslator for FakeTranslator {
    fn push(&mut self, pcm16k: &[f32]) {
        self.0.pushed.lock().unwrap().extend_from_slice(pcm16k);
    }

    fn poll(&mut self) -> Vec<TranslateEvent> {
        std::mem::take(&mut *self.0.events.lock().unwrap())
    }

    fn discard_pending(&mut self) {
        self.0.discards.fetch_add(1, Ordering::SeqCst);
    }

    fn dropped_ms(&self) -> u64 {
        self.0.dropped_ms.load(Ordering::SeqCst)
    }

    fn stop(&mut self) {
        self.0.stopped.store(true, Ordering::SeqCst);
    }
}

struct ChannelSink(mpsc::Sender<Vec<f32>>);

impl Sink for ChannelSink {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        let _ = self.0.send(pcm.to_vec());
        Ok(())
    }
}

struct Kit {
    fake: Arc<Fake>,
    live: LiveBroadcast,
    heard: mpsc::Receiver<Vec<f32>>,
}

impl Kit {
    fn start() -> Self {
        let fake = Arc::new(Fake::default());
        let (sink, heard) = mpsc::channel();
        let live = start(Arc::clone(&fake), || Ok(Box::new(Microphone)), sink)
            .expect("start transmisji mowa na mowę");
        Self { fake, live, heard }
    }

    fn snapshot(&self) -> LiveSnapshot {
        self.live.snapshot()
    }

    /// Dźwięk, który doszedł do słuchaczy w podanym czasie.
    fn listen(&self, time: Duration) -> Vec<f32> {
        let end = Instant::now() + time;
        let mut samples = Vec::new();
        while let Some(left) = end.checked_duration_since(Instant::now()) {
            if let Ok(frame) = self.heard.recv_timeout(left) {
                samples.extend(frame);
            }
        }
        samples
    }

    /// Czeka, aż do słuchaczy dojdzie tłumaczenie, i zwraca liczbę jego próbek.
    fn wait_for_translation(&self) -> usize {
        let deadline = Instant::now() + DEADLINE;
        while Instant::now() < deadline {
            let count = loud(&self.listen(Duration::from_millis(300)));
            if count > 0 {
                return count + loud(&self.listen(Duration::from_millis(1200)));
            }
        }
        panic!("tłumaczenie nie doszło do słuchaczy");
    }
}

fn loud(samples: &[f32]) -> usize {
    samples.iter().filter(|sample| sample.abs() > 0.1).count()
}

fn start(
    fake: Arc<Fake>,
    source: impl FnOnce() -> Result<Box<dyn PcmSource>, String> + Send + 'static,
    sink: mpsc::Sender<Vec<f32>>,
) -> Result<LiveBroadcast, String> {
    LiveBroadcast::start(
        &BroadcastSlot::new(),
        source,
        LiveMode::Speech(Box::new(move || {
            fake.created.store(true, Ordering::SeqCst);
            Box::new(FakeTranslator(fake)) as Box<dyn LiveTranslator>
        })),
        ChannelSink(sink),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
}

#[test]
fn translated_speech_reaches_listeners_at_normal_speed_and_texts_the_window() {
    let kit = Kit::start();
    wait_until("dźwięk mikrofonu u tłumacza", || {
        kit.fake.pushed.lock().unwrap().contains(&MICROPHONE)
    });
    assert_eq!(
        loud(&kit.listen(Duration::from_millis(400))),
        0,
        "bez tłumaczenia płynie cisza, a nie mikrofon"
    );
    kit.fake.deliver(TranslateEvent::InputText("Dobry ".into()));
    kit.fake
        .deliver(TranslateEvent::InputText("wieczór".into()));
    kit.fake
        .deliver(TranslateEvent::OutputText("Good evening".into()));
    kit.fake.speak(TRANSLATION, Duration::from_secs(1));
    let samples = kit.wait_for_translation();
    // 1 s tłumaczenia w 24 kHz dochodzi bez zmian.
    assert_eq!(samples, 24_000);
    let snapshot = kit.snapshot();
    assert_eq!(snapshot.last_text.as_deref(), Some("Dobry wieczór"));
    assert_eq!(snapshot.last_translation.as_deref(), Some("Good evening"));
    kit.live.stop();
    assert!(kit.fake.stopped.load(Ordering::SeqCst), "sesja zamknięta");
}

/// Mutacje: brak wyciszenia w pauzie, mikrofon wysyłany w pauzie, bufor grany po wznowieniu.
#[test]
fn a_pause_silences_the_translation_and_the_microphone() {
    let kit = Kit::start();
    kit.fake.speak(TRANSLATION, Duration::from_secs(5));
    wait_until("początek tłumaczenia u słuchaczy", || {
        loud(&kit.listen(Duration::from_millis(100))) > 0
    });
    kit.live.set_paused(true);
    wait_until("wycofanie dźwięku u tłumacza", || {
        kit.fake.discards.load(Ordering::SeqCst) > 0
    });
    let _ = kit.listen(Duration::from_millis(200));
    kit.fake.pushed.lock().unwrap().clear();
    kit.fake.speak(TRANSLATION, Duration::from_millis(500));
    assert_eq!(loud(&kit.listen(Duration::from_millis(1200))), 0, "pauza");
    let pushed = kit.fake.pushed.lock().unwrap().clone();
    assert!(!pushed.is_empty(), "sesja dostaje ciszę");
    assert!(pushed.iter().all(|sample| *sample == 0.0), "bez mikrofonu");

    kit.live.set_paused(false);
    // Ogon tłumaczenia mowy sprzed pauzy nadchodzi zaraz po wznowieniu.
    kit.fake.speak(TRANSLATION, Duration::from_millis(200));
    assert_eq!(loud(&kit.listen(Duration::from_millis(400))), 0, "ogon");
    assert_eq!(kit.snapshot().dropped, 0, "pauza to nie strata");
    // Pauza trwała ponad sekundę: liczenie od jej początku przepuściłoby spóźniony koniec zdania.
    let _ = kit.listen(Duration::from_millis(500));
    kit.fake.speak(TRANSLATION, Duration::from_millis(200));
    assert_eq!(
        loud(&kit.listen(Duration::from_millis(300))),
        0,
        "spóźniony ogon"
    );
    wait_until("mikrofon wraca do tłumacza", || {
        kit.fake.pushed.lock().unwrap().contains(&MICROPHONE)
    });
    wait_until("nowe tłumaczenie po wznowieniu", || {
        kit.fake.speak(TRANSLATION, Duration::from_millis(100));
        loud(&kit.listen(Duration::from_millis(300))) > 0
    });
    kit.live.stop();
}

#[test]
fn an_outage_warns_and_a_refused_key_stays_as_an_error_while_silence_flows() {
    let kit = Kit::start();
    kit.fake
        .deliver(TranslateEvent::Unavailable(EngineError::Timeout));
    wait_until("ostrzeżenie o przerwie", || {
        kit.snapshot()
            .error
            .is_some_and(|text| text.contains("Słuchacze słyszą ciszę"))
    });
    kit.fake.deliver(TranslateEvent::Connected);
    wait_until("ostrzeżenie znika", || kit.snapshot().error.is_none());
    kit.fake
        .deliver(TranslateEvent::Rejected(EngineError::Failed(
            "Klucz odrzucony".into(),
        )));
    wait_until("błąd klucza", || {
        kit.snapshot().error.is_some_and(|text| {
            text.contains("Klucz odrzucony") && text.contains("uruchom transmisję ponownie")
        })
    });
    assert!(
        !kit.listen(Duration::from_millis(400)).is_empty(),
        "cisza płynie"
    );
    kit.live.stop();
}

#[test]
fn lost_sound_is_counted_in_tenths_of_a_second() {
    let kit = Kit::start();
    kit.fake.dropped_ms.store(250, Ordering::SeqCst);
    wait_until("strata u klienta", || kit.snapshot().dropped == 3);
    // Bufor odtwarzania mieści 10 s: z 12 s wypada około 2 s.
    kit.fake.speak(TRANSLATION, Duration::from_secs(12));
    wait_until("strata w buforze", || {
        (20..=24).contains(&kit.snapshot().dropped)
    });
    kit.live.stop();
}

#[test]
fn a_microphone_error_opens_no_paid_session() {
    let fake = Arc::new(Fake::default());
    let (sink, _heard) = mpsc::channel();
    let result = start(Arc::clone(&fake), || Err("brak mikrofonu".into()), sink);
    assert!(
        result
            .err()
            .is_some_and(|error| error.contains("brak mikrofonu"))
    );
    assert!(!fake.created.load(Ordering::SeqCst), "sesja nie powstała");
}

#[test]
fn speech_mode_runs_source_clean_before_push_and_logs_turns() {
    use broadcaster::session_log::{self, State};
    struct ScalingSource(f32);
    impl PcmSource for ScalingSource {
        fn read(&mut self, _max: usize) -> Vec<f32> {
            thread::sleep(Duration::from_millis(20));
            vec![0.01; 320]
        }
        fn error(&self) -> Option<String> {
            None
        }
        fn clean(&mut self, samples: &mut [f32]) -> Option<Vec<f32>> {
            for sample in samples {
                *sample *= self.0;
            }
            None
        }
    }

    session_log::start(None, "2026-12-28_15-30-00", serde_json::json!({})).unwrap();
    let fake = Arc::new(Fake::default());
    let (sink, _heard) = mpsc::channel();
    let live = start(
        Arc::clone(&fake),
        || Ok(Box::new(ScalingSource(4.0)) as Box<dyn PcmSource>),
        sink,
    )
    .expect("start");
    wait_until("wzmocnione próbki u tłumacza", || {
        fake.pushed.lock().unwrap().iter().any(|s| *s > 0.03)
    });
    // Wskaźnik poziomu widzi dźwięk sprzed `clean()` (~0,01).
    let rms = live.snapshot().input_rms;
    assert!(rms > 0.005 && rms < 0.02, "rms sprzed clean(): {rms}");

    // Transkrypcja po rozpoczęciu audio nie cofa stanu z `Playing` i zamyka się po LOG_TURN_IDLE.
    fake.deliver(TranslateEvent::InputText("Dominus vobiscum.".into()));
    fake.speak(TRANSLATION, Duration::from_millis(200));
    fake.deliver(TranslateEvent::OutputText("Pan z wami.".into()));
    wait_until("zamknięcie tury po ciszy", || {
        session_log::rows().iter().any(|row| {
            row.source == "Dominus vobiscum."
                && row.translated == "Pan z wami."
                && row.state == State::Sent
        })
    });
    // Tura z samym tekstem (bez audio) również zamyka się po ciszy jako `Silent`.
    fake.deliver(TranslateEvent::InputText("Kyrie.".into()));
    wait_until("zamknięcie tury bez audio", || {
        session_log::rows()
            .iter()
            .any(|row| row.source == "Kyrie." && row.state == State::Silent)
    });
    live.stop();
    session_log::stop();
}

#[test]
fn speech_mode_pacer_speeds_up_backlog_over_three_seconds_without_dropping() {
    let kit = Kit::start();
    // 5 s naraz przekracza próg 3 s przyspieszania w Pacer (ADR-0132), ale mieści się w limicie 10 s.
    kit.fake.speak(TRANSLATION, Duration::from_secs(5));
    let mut heard = 0usize;
    let started = Instant::now();
    while started.elapsed() < Duration::from_millis(4500) {
        heard += loud(&kit.listen(Duration::from_millis(100)));
    }
    assert_eq!(kit.snapshot().dropped, 0, "przyspieszenie bez utraty zdań");
    assert!(
        heard > 24_000 * 3,
        "zbyt mało dźwięku doszło do słuchaczy: {heard}"
    );
    kit.live.stop();
}

/// Okno pokazuje czas od końca zdania mówcy do pierwszego dźwięku odpowiedzi.
/// Mutacja: brak pomiaru zostawia 0, czyli „—” w oknie.
#[test]
fn the_window_shows_the_delay_from_the_end_of_a_sentence_to_its_translation() {
    let fake = Arc::new(Fake::default());
    let (sink, _heard) = mpsc::channel();
    let live = start(
        Arc::clone(&fake),
        || Ok(Box::new(OneSentence(0, Instant::now()))),
        sink,
    )
    .expect("start");
    // 1,5 s mowy i 1 s ciszy przeszły do tłumacza.
    wait_until("sekunda po końcu zdania", || {
        fake.pushed.lock().unwrap().len() >= 40_000
    });
    assert_eq!(live.snapshot().latency_ms, 0, "odpowiedzi jeszcze nie ma");
    fake.speak(TRANSLATION, Duration::from_millis(500));
    wait_until("opóźnienie w oknie", || live.snapshot().latency_ms > 0);
    let latency = live.snapshot().latency_ms;
    assert!((900..4000).contains(&latency), "opóźnienie {latency} ms");
    live.stop();
}

/// Mikrofon, który test odłącza flagą. Martwy strumień wraca dopiero po ponownym otwarciu.
struct LooseMicrophone {
    unplugged: Arc<AtomicBool>,
    refused: Arc<AtomicUsize>,
    dead: bool,
}

impl PcmSource for LooseMicrophone {
    fn read(&mut self, max: usize) -> Vec<f32> {
        self.dead |= self.unplugged.load(Ordering::SeqCst);
        if self.dead {
            return Vec::new();
        }
        Microphone.read(max)
    }

    fn error(&self) -> Option<String> {
        self.dead
            .then(|| "Urządzenie audio zostało odłączone.".into())
    }

    fn can_reopen(&self) -> bool {
        true
    }

    fn reopen(&mut self) -> Reopen {
        if self.unplugged.load(Ordering::SeqCst) {
            self.refused.fetch_add(1, Ordering::SeqCst);
            return Reopen::Failed;
        }
        self.dead = false;
        Reopen::Opened
    }
}

/// Utrata mikrofonu (#957): sesja dostaje ciszę i trwa, a po powrocie słyszy nową mowę.
#[test]
fn a_lost_microphone_keeps_the_session_and_comes_back() {
    let fake = Arc::new(Fake::default());
    let (sink, heard) = mpsc::channel();
    let unplugged = Arc::new(AtomicBool::new(false));
    let refused = Arc::new(AtomicUsize::new(0));
    let source = LooseMicrophone {
        unplugged: Arc::clone(&unplugged),
        refused: Arc::clone(&refused),
        dead: false,
    };
    let live = start(Arc::clone(&fake), move || Ok(Box::new(source)), sink).expect("start");
    let kit = Kit { fake, live, heard };
    wait_until("mowa u tłumacza", || {
        kit.fake.pushed.lock().unwrap().len() > 16_000
    });
    unplugged.store(true, Ordering::SeqCst);
    wait_until("ostrzeżenie", || {
        kit.snapshot().error.as_deref() == Some("Mikrofon odłączony. Podłącz go, transmisja czeka.")
    });
    kit.fake.pushed.lock().unwrap().clear();
    // Tłumaczenie zdania sprzed utraty dochodzi do słuchaczy także w czasie czekania.
    kit.fake.speak(TRANSLATION, Duration::from_millis(500));
    assert!(kit.wait_for_translation() > 0);
    wait_until("nieudana próba", || refused.load(Ordering::SeqCst) > 0);
    let pushed = kit.fake.pushed.lock().unwrap().clone();
    assert!(pushed.len() > 8_000, "sesja dostaje ciszę");
    assert!(pushed.iter().all(|sample| *sample == 0.0));
    unplugged.store(false, Ordering::SeqCst);
    wait_until("mikrofon wraca do tłumacza", || {
        kit.fake.pushed.lock().unwrap().contains(&MICROPHONE)
    });
    let snapshot = kit.snapshot();
    assert_eq!(snapshot.error, None);
    assert!(!snapshot.finished);
    assert_eq!(snapshot.dropped, 0, "czekanie to nie strata");
    assert!(!kit.fake.stopped.load(Ordering::SeqCst), "ta sama sesja");
    // Stop w czasie czekania.
    unplugged.store(true, Ordering::SeqCst);
    wait_until("ponowna utrata", || kit.snapshot().error.is_some());
    let began = Instant::now();
    kit.live.stop();
    assert!(began.elapsed() < Duration::from_millis(500));
}
