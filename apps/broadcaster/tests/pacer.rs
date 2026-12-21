//! Testy pacera i generatora ciszy keep-alive w trybie maszynowym (issue #668).
//!
//! Zegar jest wstrzykiwany ([`ManualClock`]), więc testy nie używają `sleep`.

use broadcaster::chunking::Vad;
use broadcaster::clock::{Clock, ManualClock};
use broadcaster::pacer::Pacer;
use broadcaster::pipeline::{
    EngineError, Engines, Languages, Mode, Pipeline, Stt, Translator, Tts,
};
use broadcaster::sink::MemorySink;
use std::sync::Arc;
use std::time::Duration;

const RATE: u32 = 16_000;
const FRAME_MS: u32 = 100;

fn frames_samples(frames: &[Vec<f32>]) -> usize {
    frames.iter().map(Vec::len).sum()
}

#[test]
fn idle_output_keeps_flowing_as_silence() {
    let clock = ManualClock::new();
    let mut pacer = Pacer::new(RATE, FRAME_MS);
    // Pierwsze tyknięcie tylko zakotwicza zegar.
    assert!(pacer.tick(clock.now()).is_empty());

    clock.advance(Duration::from_secs(30));
    let frames = pacer.tick(clock.now());
    assert_eq!(frames.len(), 300, "30 s ciszy = 300 porcji po 100 ms");
    assert_eq!(
        pacer.silence_frames(),
        300,
        "licznik porcji ciszy, nie próbek"
    );
    for frame in &frames {
        assert_eq!(frame.len(), pacer.frame_samples());
        assert!(frame.iter().all(|sample| *sample == 0.0), "to cisza");
    }
}

#[test]
fn tts_clip_is_released_over_real_time_not_at_once() {
    let clock = ManualClock::new();
    let mut pacer = Pacer::new(RATE, FRAME_MS);
    pacer.feed(&vec![0.5; RATE as usize * 6]);
    assert!(pacer.tick(clock.now()).is_empty(), "nic przed czasem");

    clock.advance(Duration::from_secs(3));
    let first = pacer.tick(clock.now());
    assert_eq!(
        frames_samples(&first),
        RATE as usize * 3,
        "po 3 s zegara wypuszczono 3 s klipu, nie całe 6 s"
    );
    assert!(first.iter().flatten().all(|sample| *sample == 0.5));

    clock.advance(Duration::from_secs(3));
    let rest = pacer.tick(clock.now());
    assert_eq!(frames_samples(&rest), RATE as usize * 3);
    assert_eq!(pacer.pending_samples(), 0);

    clock.advance(Duration::from_secs(1));
    let silence = pacer.tick(clock.now());
    assert!(!silence.is_empty());
    assert!(silence.iter().flatten().all(|sample| *sample == 0.0));
}

#[test]
fn tts_queue_is_bounded_and_keeps_newest_audio() {
    let mut pacer = Pacer::new(RATE, FRAME_MS).with_max_queue(RATE as usize * 2);
    pacer.feed(&vec![0.1; RATE as usize]);
    pacer.feed(&vec![0.2; RATE as usize * 2]);
    assert_eq!(pacer.pending_samples(), RATE as usize * 2);
    assert_eq!(pacer.dropped_samples(), RATE as u64);

    let frames = pacer.tick(Duration::from_secs(2));
    assert!(
        frames.iter().flatten().all(|sample| *sample == 0.2),
        "najstarsze próbki odpadły"
    );
}

// --- integracja z potokiem ---

struct AnyStt;
impl Stt for AnyStt {
    fn transcribe(&mut self, _pcm: &[f32], _lang: &str) -> Result<String, EngineError> {
        Ok("mowa".into())
    }
}

struct AnyTranslator;
impl Translator for AnyTranslator {
    fn translate(&mut self, text: &str, _from: &str, _to: &str) -> Result<String, EngineError> {
        Ok(text.to_owned())
    }
}

/// TTS zwraca dokładnie 1 s tonu.
struct OneSecondTts;
impl Tts for OneSecondTts {
    fn synthesize(&mut self, _text: &str, _lang: &str) -> Result<Vec<f32>, EngineError> {
        Ok(vec![0.25; RATE as usize])
    }
}

fn engines() -> Engines {
    Engines {
        mode: Mode::Local,
        stt: Box::new(AnyStt),
        translator: Box::new(AnyTranslator),
        tts: Box::new(OneSecondTts),
    }
}

fn pipeline(clock: &Arc<ManualClock>) -> Pipeline<MemorySink> {
    Pipeline::new(
        engines(),
        MemorySink::default(),
        Languages {
            source: "fr".into(),
            target: "pl".into(),
        },
        Vad::default(),
        4,
    )
    .with_clock(Box::new(clock.clone()))
    .with_pacer(Pacer::new(RATE, FRAME_MS))
}

fn tone(seconds: f32, rms: f32) -> Vec<f32> {
    let n = (seconds * RATE as f32) as usize;
    let amplitude = rms * std::f32::consts::SQRT_2;
    (0..n).map(|i| (i as f32 / 7.0).sin() * amplitude).collect()
}

/// Jedna wypowiedź: 1 s mowy + 0,7 s ciszy.
fn utterance() -> Vec<f32> {
    let mut v = tone(1.0, 0.08);
    v.extend(tone(0.7, 0.001));
    v
}

#[test]
fn pipeline_tick_sends_keep_alive_silence() {
    let clock = Arc::new(ManualClock::new());
    let mut p = pipeline(&clock);
    assert_eq!(p.tick(), 0, "pierwsze tyknięcie tylko zakotwicza pacer");

    clock.advance(Duration::from_secs(30));
    assert_eq!(p.tick(), 300);
    assert_eq!(p.sink().chunks.len(), 300);
    assert!(
        p.sink()
            .chunks
            .iter()
            .all(|chunk| chunk.len() == 1600 && chunk.iter().all(|s| *s == 0.0))
    );
}

#[test]
fn pipeline_paces_tts_output_with_the_clock() {
    let clock = Arc::new(ManualClock::new());
    let mut p = pipeline(&clock);
    p.push_audio(&utterance());
    let step = p.process_next();
    assert!(
        matches!(step, broadcaster::pipeline::Step::Sent(_)),
        "{step:?}"
    );
    assert!(
        p.sink().chunks.is_empty(),
        "TTS nie leci do wyjścia od razu w całości"
    );

    clock.advance(Duration::from_secs(1));
    p.tick();
    let sent: usize = p.sink().chunks.iter().map(Vec::len).sum();
    assert_eq!(sent, RATE as usize, "po 1 s zegara cały 1 s klipu");
    assert!(
        p.sink()
            .chunks
            .iter()
            .flatten()
            .all(|sample| *sample == 0.25)
    );

    clock.advance(Duration::from_secs(1));
    p.tick();
    assert!(
        p.sink().chunks[10..]
            .iter()
            .flatten()
            .all(|sample| *sample == 0.0),
        "po klipie leci cisza keep-alive"
    );
}
