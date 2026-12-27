//! Dziennik sesji (ADR-0146). Dziennik jest jeden na proces, więc testy biorą blokadę.

use broadcaster::clock::ManualClock;
use broadcaster::pacer::Pacer;
use broadcaster::parallel::{ParallelPipeline, PauseControl};
use broadcaster::pipeline::{
    EngineError, Engines, Languages, Mode, Step, Stt, Translator, Tts, Utterance,
};
use broadcaster::session_log::{self, State};
use broadcaster::sink::{MemorySink, OUTPUT_SAMPLE_RATE, Sink, SinkError};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

fn alone() -> MutexGuard<'static, ()> {
    ONE_AT_A_TIME.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Własny folder testu, usuwany na końcu.
struct Folder(PathBuf);
impl Folder {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let name = format!(
            "nadawca-dziennik-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        );
        let path = std::env::temp_dir().join(name);
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Pierwsza próbka segmentu wybiera wynik rozpoznania.
struct Ears;
impl Stt for Ears {
    fn transcribe(&mut self, pcm: &[f32], _: &str) -> Result<String, EngineError> {
        session_log::language("it");
        match pcm[0] {
            1.0 => Ok("Il Signore sia con voi.".into()),
            2.0 => Ok("(musica)".into()),
            _ => Err(EngineError::Failed("silnik zniknął".into())),
        }
    }
}

struct Words;
impl Translator for Words {
    fn translate(&mut self, _: &str, _: &str, _: &str) -> Result<String, EngineError> {
        Ok("Pan z wami.".into())
    }
}

struct Voice;
impl Tts for Voice {
    fn synthesize(&mut self, _: &str, _: &str) -> Result<Vec<f32>, EngineError> {
        Ok(vec![0.1; 2400])
    }
}

/// Puszcza segmenty przez potok i czeka na wynik każdego.
fn run(tags: &[f32]) {
    let mut pipeline = ParallelPipeline::new(
        Engines {
            mode: Mode::Local,
            stt: Box::new(Ears),
            translator: Box::new(Words),
            tts: Box::new(Voice),
        },
        MemorySink::default(),
        Languages {
            source: "fr".into(),
            target: "pl".into(),
        },
        8,
    );
    for tag in tags {
        pipeline.push_segment(&vec![*tag; 16_000]);
        let step = pipeline
            .steps()
            .recv_timeout(Duration::from_secs(5))
            .unwrap();
        assert!(!matches!(step, Step::Aborted(_)));
    }
    pipeline.stop();
}

fn lines(path: &Path) -> Vec<Value> {
    std::fs::read_to_string(path)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

#[test]
fn every_fragment_leaves_its_whole_story() {
    let _alone = alone();
    let dir = Folder::new();
    session_log::start(
        Some(dir.0.as_path()),
        "2026-12-26_19-05-00",
        json!({"app": "1"}),
    )
    .unwrap();
    let path = session_log::path().unwrap();
    run(&[1.0, 2.0, 3.0]);
    let rows = session_log::rows();
    session_log::stop();

    assert_eq!(rows.len(), 3);
    let sent = &rows[0];
    assert_eq!(sent.state, State::Sent);
    assert_eq!(sent.source, "Il Signore sia con voi.");
    assert_eq!(sent.translated, "Pan z wami.");
    assert_eq!(sent.language, "it");
    assert_eq!(sent.speech_ms, 1000);
    assert!(sent.delay_ms.is_some());
    // Odrzucony fragment pokazuje, co program usłyszał.
    assert_eq!(
        (rows[1].state, rows[1].source.as_str()),
        (State::Silent, "(musica)")
    );
    assert_eq!(rows[2].state, State::Failed);
    assert!(rows[2].note.contains("silnik zniknął"));

    let lines = lines(&path);
    assert_eq!(lines[0]["event"], "start");
    assert_eq!(lines[0]["app"], "1");
    assert_eq!(lines.last().unwrap()["event"], "stop");
    let states: Vec<&str> = lines
        .iter()
        .filter(|line| line["id"] == sent.id && line["event"] == "step")
        .map(|line| line["state"].as_str().unwrap())
        .collect();
    assert_eq!(states, ["heard", "translated", "voiced", "playing", "sent"]);
}

#[test]
fn only_the_last_ten_sessions_stay_and_foreign_files_are_left_alone() {
    let _alone = alone();
    let dir = Folder::new();
    std::fs::write(dir.0.as_path().join("notatki.txt"), "moje").unwrap();
    std::fs::write(dir.0.as_path().join("s00.wav"), "x").unwrap();
    for number in 0..13 {
        session_log::start(Some(dir.0.as_path()), &format!("s{number:02}"), json!({})).unwrap();
    }
    session_log::stop();
    let mut names: Vec<String> = std::fs::read_dir(dir.0.as_path())
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    assert_eq!(names.len(), 11, "{names:?}");
    assert_eq!(names[0], "notatki.txt");
    assert_eq!(names[1], "s03.jsonl");
}

#[test]
fn an_old_session_that_cannot_be_deleted_does_not_block_the_new_one() {
    let _alone = alone();
    let dir = Folder::new();
    for day in 10..20 {
        std::fs::write(dir.0.join(format!("2026-01-{day}.jsonl")), "").unwrap();
    }
    // Folder zamiast pliku nie da się usunąć tak samo jak plik otwarty w innym programie.
    std::fs::create_dir(dir.0.join("2026-01-10.wav")).unwrap();
    session_log::start(Some(&dir.0), "2026-02-01", json!({})).unwrap();
    session_log::stop();
    assert!(dir.0.join("2026-02-01.jsonl").is_file());
    assert!(
        dir.0.join("2026-01-10.jsonl").is_file(),
        "nagranie nadal ma swój dziennik"
    );
}

#[test]
fn recorded_audio_is_a_readable_wav() {
    let _alone = alone();
    let dir = Folder::new();
    session_log::start(Some(dir.0.as_path()), "s", json!({})).unwrap();
    session_log::audio(&[0.9]);
    session_log::record_audio(16_000).unwrap();
    session_log::audio(&[0.5, -0.5, 2.0]);
    session_log::stop();
    let wav = std::fs::read(dir.0.as_path().join("s.wav")).unwrap();
    let mono = broadcaster::wav::parse_pcm16_mono(&wav).unwrap();
    assert_eq!(mono.sample_rate, 16_000);
    assert_eq!(mono.samples.len(), 3);
    assert!((mono.samples[0] - 0.5).abs() < 0.001);
    assert!(mono.samples[2] > 0.99);
}

#[test]
fn a_folder_that_cannot_be_used_does_not_stop_the_broadcast() {
    let _alone = alone();
    let dir = Folder::new();
    let file = dir.0.as_path().join("plik");
    std::fs::write(&file, "").unwrap();
    assert!(session_log::start(Some(&file), "s", json!({})).is_err());
    run(&[1.0]);
    assert_eq!(session_log::rows()[0].state, State::Sent);
    session_log::stop();
    assert!(session_log::rows().is_empty());
}

/// Wyjście, które oddaje porcje testowi i na żądanie włącza pauzę w trakcie wysyłania.
struct Frames {
    out: Sender<Vec<f32>>,
    pause: Arc<PauseControl>,
    pause_on_send: Arc<AtomicBool>,
}
impl Sink for Frames {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        if self.pause_on_send.load(Ordering::SeqCst) {
            self.pause.set(true);
        }
        let _ = self.out.send(pcm.to_vec());
        Ok(())
    }
}

/// Dwa zdania po 100 ms w buforze wyjścia; zegar stoi, więc żadnego jeszcze nie słychać.
struct TwoWaiting {
    pipeline: ParallelPipeline<Frames>,
    clock: Arc<ManualClock>,
    pause: Arc<PauseControl>,
    pause_on_send: Arc<AtomicBool>,
    frames: Receiver<Vec<f32>>,
    sent: Vec<Utterance>,
}

impl TwoWaiting {
    fn new() -> Self {
        let (tx, frames) = mpsc::channel();
        let clock = Arc::new(ManualClock::new());
        let pause = Arc::new(PauseControl::new());
        let pause_on_send = Arc::new(AtomicBool::new(false));
        let sink = Frames {
            out: tx,
            pause: Arc::clone(&pause),
            pause_on_send: Arc::clone(&pause_on_send),
        };
        let mut pacer = Pacer::new(OUTPUT_SAMPLE_RATE, 10);
        pacer.tick(Duration::ZERO);
        let engines = Engines {
            mode: Mode::Local,
            stt: Box::new(Ears),
            translator: Box::new(Words),
            tts: Box::new(Voice),
        };
        let languages = Languages {
            source: "fr".into(),
            target: "pl".into(),
        };
        let mut pipeline = ParallelPipeline::new(engines, sink, languages, 8)
            .with_clock(Box::new(Arc::clone(&clock)))
            .with_pause_control(Arc::clone(&pause))
            .with_tick_interval(Duration::from_millis(1))
            .with_pacer(pacer);
        let mut sent = Vec::new();
        for _ in 0..2 {
            pipeline.push_segment(&[1.0; 16_000]);
            match pipeline.steps().recv_timeout(Duration::from_secs(5)) {
                Ok(Step::Sent(utterance)) => sent.push(utterance),
                other => panic!("oczekiwano zdania, jest {other:?}"),
            }
        }
        Self {
            pipeline,
            clock,
            pause,
            pause_on_send,
            frames,
            sent,
        }
    }

    /// Odtwarza jedną porcję (10 ms).
    fn play_frame(&self) {
        self.clock.advance(Duration::from_millis(10));
        self.frames.recv_timeout(Duration::from_secs(5)).unwrap();
    }
}

/// Czeka, aż oba zdania będą na podanych krokach.
fn wait_for_states(expected: [State; 2]) {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let states: Vec<_> = session_log::rows().iter().map(|row| row.state).collect();
        if states == expected {
            return;
        }
        assert!(
            Instant::now() < deadline,
            "jest {states:?}, ma być {expected:?}"
        );
        std::thread::sleep(Duration::from_millis(1));
    }
}

#[test]
fn a_sentence_waits_until_its_sound_really_leaves_the_buffer() {
    let _alone = alone();
    session_log::start(None, "2026-12-27_13-25-42", json!({})).unwrap();
    let t = TwoWaiting::new();

    let rows = session_log::rows();
    assert!(
        rows.iter().all(|row| row.state == State::Voiced),
        "nic jeszcze nie zabrzmiało: {rows:?}"
    );
    assert!(rows.iter().all(|row| row.delay_ms.is_none()));
    assert_eq!(t.sent[0].latency, Duration::ZERO);
    assert_eq!(
        t.sent[1].latency,
        Duration::from_millis(100),
        "drugie zdanie czeka, aż skończy się pierwsze"
    );

    t.play_frame();
    wait_for_states([State::Playing, State::Voiced]);
    for _ in 0..10 {
        t.play_frame();
    }
    wait_for_states([State::Sent, State::Playing]);
    for _ in 0..9 {
        t.play_frame();
    }
    wait_for_states([State::Sent, State::Sent]);
    assert!(session_log::rows().iter().all(|row| row.delay_ms.is_some()));
    t.pipeline.stop();
    session_log::stop();
}

#[test]
fn a_pause_withdraws_sentences_that_still_wait_in_the_buffer() {
    let _alone = alone();
    session_log::start(None, "2026-12-27_13-25-43", json!({})).unwrap();
    let t = TwoWaiting::new();
    for _ in 0..11 {
        t.play_frame();
    }
    wait_for_states([State::Sent, State::Playing]);
    t.pause.set(true);
    wait_for_states([State::Sent, State::Paused]);
    t.pipeline.stop();
    session_log::stop();
}

#[test]
fn a_sentence_cut_by_a_pause_is_not_marked_as_sent() {
    let _alone = alone();
    session_log::start(None, "2026-12-27_13-25-44", json!({})).unwrap();
    let t = TwoWaiting::new();
    for _ in 0..8 {
        t.play_frame();
    }
    wait_for_states([State::Playing, State::Voiced]);
    // Dwie ostatnie porcje zdania naraz: pauza przychodzi po pierwszej, druga nie wychodzi.
    t.pause_on_send.store(true, Ordering::SeqCst);
    t.clock.advance(Duration::from_millis(20));
    wait_for_states([State::Paused, State::Paused]);
    let rows = session_log::rows();
    assert!(
        rows[1].delay_ms.is_none(),
        "drugiego zdania nikt nie słyszał"
    );
    t.pipeline.stop();
    session_log::stop();
}
