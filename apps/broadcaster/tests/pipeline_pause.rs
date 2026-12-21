//! Pauza tłumaczenia (issue #670, część C): przy ustawionej fladze fragment nie
//! trafia do STT/MT/TTS, a po zdjęciu flagi potok wraca bez restartu.

use broadcaster::chunking::{SAMPLE_RATE, Vad};
use broadcaster::pipeline::{
    EngineError, Engines, Languages, Mode, Pipeline, Step, Stt, Translator, Tts,
};
use broadcaster::sink::MemorySink;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

#[derive(Clone, Default)]
struct CountingStt(Arc<AtomicUsize>);

impl Stt for CountingStt {
    fn transcribe(&mut self, _: &[f32], _: &str) -> Result<String, EngineError> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Ok("Pan z wami".into())
    }
}

struct OkTranslator;
impl Translator for OkTranslator {
    fn translate(&mut self, _: &str, _: &str, _: &str) -> Result<String, EngineError> {
        Ok("The Lord be with you".into())
    }
}

struct OkTts;
impl Tts for OkTts {
    fn synthesize(&mut self, _: &str, _: &str) -> Result<Vec<f32>, EngineError> {
        Ok(vec![0.1; 160])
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

fn pipeline_with_counter() -> (Pipeline<MemorySink>, Arc<AtomicUsize>) {
    let calls = Arc::new(AtomicUsize::new(0));
    let pipeline = Pipeline::new(
        Engines {
            mode: Mode::Local,
            stt: Box::new(CountingStt(Arc::clone(&calls))),
            translator: Box::new(OkTranslator),
            tts: Box::new(OkTts),
        },
        MemorySink::default(),
        Languages {
            source: "pl".into(),
            target: "en".into(),
        },
        Vad::default(),
        4,
    );
    (pipeline, calls)
}

#[test]
fn paused_utterance_is_not_sent_to_stt_and_resumes_after_unpause() {
    let (mut pipeline, calls) = pipeline_with_counter();
    pipeline.push_audio(&utterance());
    assert_eq!(pipeline.queued(), 1);

    pipeline.pause_flag().store(true, Ordering::SeqCst);
    assert_eq!(pipeline.process_next(), Step::Paused);
    assert_eq!(calls.load(Ordering::SeqCst), 0, "STT wywołane przy pauzie");

    pipeline.pause_flag().store(false, Ordering::SeqCst);
    pipeline.push_audio(&utterance());
    assert!(matches!(pipeline.process_next(), Step::Sent(_)));
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[test]
fn external_pause_flag_is_shared_with_pipeline() {
    // Kontroler aplikacji desktop trzyma flagę i przekazuje ją potokowi.
    let flag = Arc::new(AtomicBool::new(false));
    let (pipeline, calls) = pipeline_with_counter();
    let mut pipeline = pipeline.with_pause_flag(Arc::clone(&flag));
    flag.store(true, Ordering::SeqCst);
    pipeline.push_audio(&utterance());
    assert_eq!(pipeline.process_next(), Step::Paused);
    assert_eq!(calls.load(Ordering::SeqCst), 0);
}

#[test]
fn pause_does_not_close_output() {
    // Pauza odrzuca fragmenty audio, ale wyjście zostaje otwarte: po wznowieniu
    // kolejna wypowiedź trafia do słuchaczy.
    let (mut pipeline, _calls) = pipeline_with_counter();
    pipeline.pause_flag().store(true, Ordering::SeqCst);
    pipeline.push_audio(&utterance());
    assert_eq!(pipeline.process_next(), Step::Paused);
    assert!(pipeline.sink().chunks.is_empty());

    pipeline.pause_flag().store(false, Ordering::SeqCst);
    pipeline.push_audio(&utterance());
    assert!(matches!(pipeline.process_next(), Step::Sent(_)));
    assert_eq!(pipeline.sink().chunks.len(), 1);
}
