//! Próba komputera na prawdziwym torze transmisji i sztucznych silnikach (issue #971).
//!
//! Dziennik sesji jest jeden na proces, więc przebiegi idą po kolei w jednym teście.

use broadcaster::computer_check::{INTERRUPTED, Measurement, Trial, Verdict, run};
use broadcaster::pipeline::{EngineError, Engines, Mode, Stt, Translator, Tts};
use broadcaster::session::BroadcastSlot;
use broadcaster::session_log;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

const SAMPLE_RATE: usize = 16_000;

/// Rozpoznawanie, które pracuje stały czas albo zawodzi.
struct FakeStt {
    work: Duration,
    broken: bool,
}

impl Stt for FakeStt {
    fn transcribe(&mut self, _pcm: &[f32], lang: &str) -> Result<String, EngineError> {
        assert_eq!(lang, "fr");
        thread::sleep(self.work);
        if self.broken {
            return Err(EngineError::Failed("brak odpowiedzi".into()));
        }
        Ok("Nous marchons vers la rivière".into())
    }
}

struct FakeTranslator;

impl Translator for FakeTranslator {
    fn translate(&mut self, _text: &str, _from: &str, _to: &str) -> Result<String, EngineError> {
        Ok("Idziemy w stronę rzeki".into())
    }
}

struct FakeTts;

impl Tts for FakeTts {
    fn synthesize(&mut self, _text: &str, _lang: &str) -> Result<Vec<f32>, EngineError> {
        Ok(vec![0.1; 24_000 / 2])
    }
}

/// `count` zdań po 3 s z przerwą 0,5 s: VAD trybu lokalnego tnie na każdej przerwie.
fn trial(count: usize, work: Duration, broken: bool) -> Trial {
    let mut speech = Vec::new();
    for _ in 0..count {
        speech.extend((0..3 * SAMPLE_RATE).map(|i| (i as f32 / 7.0).sin() * 0.11));
        speech.extend(vec![0.0; SAMPLE_RATE / 2]);
    }
    Trial {
        engines: Engines {
            mode: Mode::Local,
            stt: Box::new(FakeStt { work, broken }),
            translator: Box::new(FakeTranslator),
            tts: Box::new(FakeTts),
        },
        denoiser: None,
        target_lang: "pl".into(),
        speech,
    }
}

fn check(trial: Trial, cancel: &AtomicBool) -> Result<Measurement, String> {
    session_log::start(None, "2026-01-02_03-04-05", serde_json::json!({})).unwrap();
    let slot = BroadcastSlot::new();
    let result = run(&slot, trial, cancel, |_| {});
    session_log::stop();
    assert!(!slot.is_live(), "gniazdo zostało zajęte");
    result
}

#[test]
fn the_check_measures_every_sentence_on_the_broadcast_path() {
    let never = AtomicBool::new(false);

    let fast = check(trial(4, Duration::from_millis(100), false), &never).unwrap();
    assert_eq!(fast.latencies_ms.len(), 4, "{fast:?}");
    assert_eq!(fast.lost, 0);
    // Od końca mowy: samo zamknięcie zdania przez VAD trwa 300 ms, praca silnika 100 ms.
    assert!(
        fast.latencies_ms.iter().all(|ms| (400..3_000).contains(ms)),
        "{fast:?}"
    );
    assert!(fast.stt_ms >= 400 && fast.speech_ms >= 12_000, "{fast:?}");
    assert_eq!(fast.verdict(), Some(Verdict::KeepsUp));

    // 5 s pracy na 3,5 s mowy: każde zdanie czeka o ok. 1,5 s dłużej niż poprzednie.
    let slow = check(trial(5, Duration::from_secs(5), false), &never).unwrap();
    assert_eq!(slow.verdict(), Some(Verdict::TooSlow), "{slow:?}");

    let error = check(trial(3, Duration::ZERO, true), &never).unwrap_err();
    assert!(error.contains("brak odpowiedzi"), "{error}");

    let cancel = AtomicBool::new(false);
    let started = Instant::now();
    let interrupted = thread::scope(|scope| {
        scope.spawn(|| {
            thread::sleep(Duration::from_millis(500));
            cancel.store(true, Ordering::SeqCst);
        });
        check(trial(10, Duration::ZERO, false), &cancel)
    });
    assert_eq!(interrupted, Err(INTERRUPTED.to_string()));
    assert!(started.elapsed() < Duration::from_secs(5));
}
