//! Wspólne `BroadcastSlot` potoku maszynowego i głosu (issue #599):
//! jedna transmisja naraz, niezależnie od trybu, i zwolnienie gniazda przy stop/drop.

use broadcaster::chunking::Vad;
use broadcaster::pipeline::{
    EngineError, Engines, Languages, Mode, Pipeline, Stt, Translator, Tts,
};
use broadcaster::session::{AlreadyLive, BroadcastSlot};
use broadcaster::sink::MemorySink;
use broadcaster::voice::{VoiceConfig, VoicePipeline};

struct FakeStt;
impl Stt for FakeStt {
    fn transcribe(&mut self, _: &[f32], _: &str) -> Result<String, EngineError> {
        Ok("Le Seigneur soit avec vous".into())
    }
}

struct FakeTranslator;
impl Translator for FakeTranslator {
    fn translate(&mut self, _: &str, _: &str, _: &str) -> Result<String, EngineError> {
        Ok("Pan z wami".into())
    }
}

struct FakeTts;
impl Tts for FakeTts {
    fn synthesize(&mut self, _: &str, _: &str) -> Result<Vec<f32>, EngineError> {
        Ok(vec![0.25; 1600])
    }
}

fn engines() -> Engines {
    Engines {
        mode: Mode::Local,
        stt: Box::new(FakeStt),
        translator: Box::new(FakeTranslator),
        tts: Box::new(FakeTts),
    }
}

fn languages() -> Languages {
    Languages {
        source: "fr".into(),
        target: "pl".into(),
    }
}

fn machine_start(slot: &BroadcastSlot) -> Result<Pipeline<MemorySink>, AlreadyLive> {
    Pipeline::start(
        slot,
        engines(),
        MemorySink::default(),
        languages(),
        Vad::default(),
        4,
    )
}

fn voice_start(slot: &BroadcastSlot) -> Result<VoicePipeline<MemorySink>, AlreadyLive> {
    VoicePipeline::start(slot, MemorySink::default(), VoiceConfig::default())
}

#[test]
fn pipeline_start_occupies_slot_and_rejects_second_machine_start() {
    let slot = BroadcastSlot::new();
    let first = machine_start(&slot).expect("pierwsza transmisja");
    assert!(slot.is_live());
    assert_eq!(machine_start(&slot).err(), Some(AlreadyLive));
    drop(first);
}

#[test]
fn active_machine_pipeline_blocks_voice_start() {
    let slot = BroadcastSlot::new();
    let pipeline = machine_start(&slot).expect("potok maszynowy");
    assert_eq!(voice_start(&slot).err(), Some(AlreadyLive));
    drop(pipeline);
}

#[test]
fn active_voice_pipeline_blocks_machine_start() {
    let slot = BroadcastSlot::new();
    let voice = voice_start(&slot).expect("potok głosu");
    assert_eq!(machine_start(&slot).err(), Some(AlreadyLive));
    drop(voice);
}

#[test]
fn stop_and_drop_release_slot_for_both_pipeline_kinds() {
    let slot = BroadcastSlot::new();

    let pipeline = machine_start(&slot).expect("pierwsza transmisja");
    assert_eq!(pipeline.stop(), Default::default());
    assert!(!slot.is_live());
    machine_start(&slot).expect("start po stop").stop();
    voice_start(&slot).expect("głos po stop").stop();

    let pipeline = machine_start(&slot).expect("transmisja do dropnięcia");
    assert!(slot.is_live());
    drop(pipeline);
    assert!(!slot.is_live());
    voice_start(&slot).expect("głos po drop").stop();
    machine_start(&slot).expect("maszyna po drop").stop();
    assert!(!slot.is_live());
}
