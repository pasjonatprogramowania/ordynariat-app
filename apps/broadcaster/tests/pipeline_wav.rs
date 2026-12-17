//! Test potoku na krótkim nagraniu wzorcowym z repo (`fixtures/tones-16k.wav`: tony
//! sinusoidalne i cisza, bez mowy) z atrapami STT / MT / TTS — bez sieci i modeli.
//! Sprawdza kolejność i ciągłość wyjścia oraz opóźnienie samego potoku.

use broadcaster::chunking::{SAMPLE_RATE, Vad};
use broadcaster::pipeline::{
    EngineError, Engines, Languages, Mode, Pipeline, Step, Stt, Translator, Tts,
};
use broadcaster::sink::MemorySink;
use broadcaster::wav::parse_pcm16_mono;
use std::time::Duration;

struct LengthStt;
impl Stt for LengthStt {
    fn transcribe(&mut self, pcm: &[f32], _: &str) -> Result<String, EngineError> {
        Ok(format!("{} ms", pcm.len() * 1000 / SAMPLE_RATE as usize))
    }
}

struct EchoTranslator;
impl Translator for EchoTranslator {
    fn translate(&mut self, text: &str, _: &str, to: &str) -> Result<String, EngineError> {
        Ok(format!("[{to}] {text}"))
    }
}

/// TTS: 100 ms dźwięku na wypowiedź, wartość = numer wypowiedzi (sprawdza kolejność).
struct CountingTts(u32);
impl Tts for CountingTts {
    fn synthesize(&mut self, _: &str, _: &str) -> Result<Vec<f32>, EngineError> {
        self.0 += 1;
        Ok(vec![self.0 as f32; SAMPLE_RATE as usize / 10])
    }
}

#[test]
fn reference_recording_produces_ordered_continuous_output() {
    let bytes = include_bytes!("fixtures/tones-16k.wav");
    let audio = parse_pcm16_mono(bytes).expect("fikstura WAV");
    assert_eq!(audio.sample_rate, SAMPLE_RATE);

    let engines = Engines {
        mode: Mode::Local,
        stt: Box::new(LengthStt),
        translator: Box::new(EchoTranslator),
        tts: Box::new(CountingTts(0)),
    };
    let languages = Languages {
        source: "fr".into(),
        target: "pl".into(),
    };
    let mut pipeline = Pipeline::new(engines, MemorySink::default(), languages, Vad::default(), 4);

    // Wejście jak z karty dźwiękowej: bufory po 20 ms.
    for chunk in audio.samples.chunks(320) {
        pipeline.push_audio(chunk);
    }
    pipeline.finish_input();

    let steps = pipeline.drain();
    let sent: Vec<_> = steps
        .into_iter()
        .map(|step| match step {
            Step::Sent(u) => u,
            other => panic!("nieoczekiwany krok: {other:?}"),
        })
        .collect();

    // Dwa tony (1,2 s i 1,0 s) to wypowiedzi; trzask 0,25 s jest odrzucony przez VAD.
    assert_eq!(sent.len(), 2, "{sent:?}");
    assert_eq!(sent.iter().map(|u| u.seq).collect::<Vec<_>>(), vec![1, 2]);
    assert!(sent[0].translated_text.starts_with("[pl] "));
    for u in &sent {
        assert!(
            u.latency < Duration::from_millis(200),
            "opóźnienie potoku {:?}",
            u.latency
        );
    }

    // Ciągłość: wyjście to dokładnie kolejne wypowiedzi, bez przerw i przestawień.
    let chunks = &pipeline.sink().chunks;
    assert_eq!(chunks.len(), 2);
    for (i, chunk) in chunks.iter().enumerate() {
        assert_eq!(chunk.len(), SAMPLE_RATE as usize / 10);
        assert!(chunk.iter().all(|s| *s == (i + 1) as f32));
    }
    assert_eq!(pipeline.stats().dropped, 0);
}
