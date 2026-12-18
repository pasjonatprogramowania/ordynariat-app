//! Testy deterministyczne z wstrzykiwanym zegarem (issue #596, część A):
//! dokładne czasy etapów potoku i kolejka z backpressure przy 10 min mowy — bez `sleep`.

use broadcaster::chunking::{FRAME_SAMPLES, SAMPLE_RATE, Vad};
use broadcaster::clock::{Clock, ManualClock};
use broadcaster::pipeline::{
    EngineError, Engines, Languages, Mode, Pipeline, Step, Stt, Translator, Tts,
};
use broadcaster::sink::MemorySink;
use std::sync::Arc;
use std::time::Duration;

struct TimedStt(Arc<ManualClock>, Duration);
impl Stt for TimedStt {
    fn transcribe(&mut self, _: &[f32], _: &str) -> Result<String, EngineError> {
        self.0.advance(self.1);
        Ok("Le Seigneur soit avec vous".into())
    }
}

struct TimedTranslator(Arc<ManualClock>, Duration);
impl Translator for TimedTranslator {
    fn translate(&mut self, _: &str, _: &str, _: &str) -> Result<String, EngineError> {
        self.0.advance(self.1);
        Ok("Pan z wami".into())
    }
}

struct TimedTts(Arc<ManualClock>, Duration);
impl Tts for TimedTts {
    fn synthesize(&mut self, _: &str, _: &str) -> Result<Vec<f32>, EngineError> {
        self.0.advance(self.1);
        Ok(vec![0.25; 1600])
    }
}

fn timed_engines(clock: &Arc<ManualClock>, stt: u64, mt: u64, tts: u64) -> Engines {
    Engines {
        mode: Mode::Local,
        stt: Box::new(TimedStt(clock.clone(), Duration::from_millis(stt))),
        translator: Box::new(TimedTranslator(clock.clone(), Duration::from_millis(mt))),
        tts: Box::new(TimedTts(clock.clone(), Duration::from_millis(tts))),
    }
}

fn languages() -> Languages {
    Languages {
        source: "fr".into(),
        target: "pl".into(),
    }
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

#[test]
fn stage_times_come_from_injected_clock() {
    let clock = Arc::new(ManualClock::new());
    clock.set(Duration::from_secs(10));
    let mut p = Pipeline::new(
        timed_engines(&clock, 120, 340, 560),
        MemorySink::default(),
        languages(),
        Vad::default(),
        4,
    )
    .with_clock(Box::new(clock.clone()));
    p.push_audio(&utterance());
    let Step::Sent(u) = p.process_next() else {
        panic!("oczekiwano wysłanej wypowiedzi")
    };
    assert_eq!(u.stt_time, Duration::from_millis(120));
    assert_eq!(u.mt_time, Duration::from_millis(340));
    assert_eq!(u.tts_time, Duration::from_millis(560));
    assert_eq!(u.latency, Duration::from_millis(1020));
    assert_eq!(clock.now(), Duration::from_millis(11_020));
}

#[test]
fn ten_minutes_of_speech_with_slow_engine_drops_oldest_and_bounds_queue() {
    const CAPACITY: usize = 8;
    const ARRIVAL_MS: u64 = 2_000;
    const SERVICE_MS: u64 = 6_000;
    const HORIZON_MS: u64 = 600_000;
    let clock = Arc::new(ManualClock::new());
    let mut p = Pipeline::new(
        // STT 2 s + MT 2 s + TTS 2 s = 6 s na wypowiedź (3× wolniej niż mowa 2 s).
        timed_engines(&clock, 2_000, 2_000, 2_000),
        MemorySink::default(),
        languages(),
        Vad::default(),
        CAPACITY,
    )
    .with_clock(Box::new(clock.clone()));

    let mut next_arrival = ARRIVAL_MS;
    let mut arrivals = 0u64;
    let mut processed = 0u64;
    let mut now = Duration::ZERO;
    loop {
        while next_arrival <= now.as_millis() as u64 && next_arrival <= HORIZON_MS {
            for frame in utterance().chunks(FRAME_SAMPLES) {
                p.push_audio(frame);
                assert!(p.queued() <= CAPACITY);
            }
            arrivals += 1;
            next_arrival += ARRIVAL_MS;
        }
        if p.queued() > 0 && now.as_millis() as u64 + SERVICE_MS <= HORIZON_MS {
            assert!(matches!(p.process_next(), Step::Sent(_)));
            processed += 1;
            now = clock.now();
            continue;
        }
        if next_arrival <= HORIZON_MS && next_arrival <= now.as_millis() as u64 + SERVICE_MS {
            now = Duration::from_millis(next_arrival);
            clock.set(now);
            continue;
        }
        if now.as_millis() as u64 >= HORIZON_MS && next_arrival > HORIZON_MS {
            break;
        }
        let target = next_arrival.min(HORIZON_MS);
        if target <= now.as_millis() as u64 {
            break;
        }
        now = Duration::from_millis(target);
        clock.set(now);
    }

    assert_eq!(arrivals, 300, "10 min mowy po 2 s na wypowiedź");
    // Usługa 6 s: starty co 6 s od 2 s do 590 s → 99 przetworzonych w oknie 600 s.
    assert_eq!(processed, 99);
    assert_eq!(p.queued(), CAPACITY);
    assert_eq!(p.stats().dropped, 300 - 99 - CAPACITY as u64);
    assert_eq!(p.stats().sent, 99);
    // Po zakończeniu mowy kolejka opróżnia się w całości, bez dodatkowych pominięć.
    let rest = p.drain();
    assert_eq!(rest.len(), CAPACITY);
    assert_eq!(p.stats().sent + p.stats().dropped, 300);
    assert_eq!(p.queued(), 0);
}
