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

/// Tyka pacerem co 50 ms przez `total` — tak jak pętla potoku w aplikacji.
fn run_for(pacer: &mut Pacer, clock: &ManualClock, total: Duration) -> Vec<Vec<f32>> {
    let step = Duration::from_millis(50);
    let mut frames = Vec::new();
    let mut elapsed = Duration::ZERO;
    while elapsed < total {
        clock.advance(step);
        elapsed += step;
        frames.extend(pacer.tick(clock.now()));
    }
    frames
}

#[test]
fn idle_output_keeps_flowing_as_silence() {
    let clock = ManualClock::new();
    let mut pacer = Pacer::new(RATE, FRAME_MS);
    // Pierwsze tyknięcie tylko zakotwicza zegar.
    assert!(pacer.tick(clock.now()).is_empty());

    let frames = run_for(&mut pacer, &clock, Duration::from_secs(30));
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

    let first = run_for(&mut pacer, &clock, Duration::from_secs(3));
    assert_eq!(
        frames_samples(&first),
        RATE as usize * 3,
        "po 3 s zegara wypuszczono 3 s klipu, nie całe 6 s"
    );
    assert!(first.iter().flatten().all(|sample| *sample == 0.5));

    let rest = run_for(&mut pacer, &clock, Duration::from_secs(3));
    assert_eq!(frames_samples(&rest), RATE as usize * 3);
    assert_eq!(pacer.pending_samples(), 0);

    let silence = run_for(&mut pacer, &clock, Duration::from_secs(1));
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

    let clock = ManualClock::new();
    assert!(pacer.tick(clock.now()).is_empty());
    let frames = run_for(&mut pacer, &clock, Duration::from_secs(2));
    assert!(
        frames.iter().flatten().all(|sample| *sample == 0.2),
        "najstarsze próbki odpadły"
    );
}

#[test]
fn stall_does_not_burst_backlog_and_counts_late_frames() {
    // Przestój (np. wolny silnik online) nie może po powrocie wypuścić zaległych
    // sekund naraz — to byłby burst, który #668 usuwa, i przepełnienie kanałów słuchaczy.
    let clock = ManualClock::new();
    let mut pacer = Pacer::new(RATE, FRAME_MS);
    assert!(pacer.tick(clock.now()).is_empty());
    pacer.feed(&vec![0.5; RATE as usize * 6]);

    clock.advance(Duration::from_secs(5));
    let burst = pacer.tick(clock.now());
    assert_eq!(
        burst.len(),
        20,
        "po 5 s przestoju najwyżej 2 s (20 porcji) naraz"
    );
    assert_eq!(
        pacer.late_frames(),
        30,
        "pominięte porcje zegara są liczone"
    );

    let next = run_for(&mut pacer, &clock, Duration::from_secs(1));
    assert_eq!(next.len(), 10, "po przestoju dalej tempo 1x");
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

/// Tyka potokiem co 50 ms przez `total`; zwraca liczbę wysłanych porcji.
fn tick_for(p: &mut Pipeline<MemorySink>, clock: &ManualClock, total: Duration) -> usize {
    let step = Duration::from_millis(50);
    let mut sent = 0;
    let mut elapsed = Duration::ZERO;
    while elapsed < total {
        clock.advance(step);
        elapsed += step;
        sent += p.tick();
    }
    sent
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

    assert_eq!(tick_for(&mut p, &clock, Duration::from_secs(30)), 300);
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

    tick_for(&mut p, &clock, Duration::from_secs(1));
    let sent: usize = p.sink().chunks.iter().map(Vec::len).sum();
    assert_eq!(sent, RATE as usize, "po 1 s zegara cały 1 s klipu");
    assert!(
        p.sink()
            .chunks
            .iter()
            .flatten()
            .all(|sample| *sample == 0.25)
    );

    tick_for(&mut p, &clock, Duration::from_secs(1));
    assert!(
        p.sink().chunks[10..]
            .iter()
            .flatten()
            .all(|sample| *sample == 0.0),
        "po klipie leci cisza keep-alive"
    );
}

#[test]
fn pipeline_fills_engine_time_with_silence_before_new_clip() {
    let clock = Arc::new(ManualClock::new());
    let mut p = pipeline(&clock);
    assert_eq!(p.tick(), 0);
    p.push_audio(&utterance());
    // Pętla nie tykała przez 300 ms (praca silników) — ten czas to cisza, nie TTS.
    clock.advance(Duration::from_millis(300));
    let step = p.process_next();
    assert!(
        matches!(step, broadcaster::pipeline::Step::Sent(_)),
        "{step:?}"
    );
    assert!(!p.sink().chunks.is_empty(), "zaległe porcje wysłane");
    assert!(
        p.sink()
            .chunks
            .iter()
            .flatten()
            .all(|sample| *sample == 0.0),
        "zaległy czas wypełnia cisza, klip TTS czeka na swoje tempo"
    );
    assert_eq!(p.tick(), 0, "klip nie leci przed czasem");
}

/// Ton o okresie 100 próbek (240 Hz przy 24 kHz), czyli wysokość zwykłego głosu.
fn voice(samples: usize) -> Vec<f32> {
    (0..samples)
        .map(|i| 0.4 * (std::f32::consts::TAU * i as f32 / 100.0).sin())
        .collect()
}

#[test]
fn a_short_backlog_plays_untouched() {
    let clock = ManualClock::new();
    let mut pacer = Pacer::new(24_000, FRAME_MS);
    pacer.tick(clock.now());
    let speech = voice(3 * 24_000);
    pacer.feed(&speech);
    let heard = run_for(&mut pacer, &clock, Duration::from_secs(3)).concat();
    assert_eq!(heard, speech);
}

#[test]
fn a_long_backlog_is_spoken_faster_at_the_same_pitch_and_without_clicks() {
    let clock = ManualClock::new();
    let mut pacer = Pacer::new(24_000, FRAME_MS);
    pacer.tick(clock.now());
    pacer.feed(&voice(9 * 24_000));
    let heard = run_for(&mut pacer, &clock, Duration::from_secs(9)).concat();
    let spoken = heard.iter().rposition(|s| *s != 0.0).unwrap() + 1;
    let seconds = spoken as f32 / 24_000.0;
    assert!((7.5..8.2).contains(&seconds), "9 s mowy trwało {seconds} s");
    assert_eq!(pacer.dropped_samples(), 0);
    let speech = &heard[..spoken - 100];
    let periods = speech
        .windows(2)
        .filter(|w| w[0] < 0.0 && w[1] >= 0.0)
        .count();
    let pitch = periods as f32 / (speech.len() as f32 / 24_000.0);
    assert!((pitch - 240.0).abs() < 3.0, "wysokość {pitch} Hz");
    let jump = speech
        .windows(2)
        .map(|w| (w[1] - w[0]).abs())
        .fold(0.0, f32::max);
    assert!(jump < 0.04, "trzask: skok {jump}");
}

#[test]
fn speech_longer_than_the_original_does_not_pile_up_or_get_lost() {
    // Tłumaczenie o 15% dłuższe od oryginału przez 5 minut: bez nadrabiania zaległość
    // sięgnęłaby 45 s, a limit wyrzuciłby większość tej mowy.
    let clock = ManualClock::new();
    let mut pacer = Pacer::new(24_000, FRAME_MS);
    pacer.tick(clock.now());
    let sentence = voice(24_000 * 4 * 115 / 100);
    let mut most = 0;
    for _ in 0..75 {
        pacer.feed(&sentence);
        most = most.max(pacer.pending_samples());
        run_for(&mut pacer, &clock, Duration::from_secs(4));
    }
    assert_eq!(pacer.dropped_samples(), 0, "nic nie ginie");
    let most = most as f32 / 24_000.0;
    assert!(most < 9.5, "największa zaległość {most} s");
}

#[test]
fn speech_arriving_in_small_chunks_does_not_pile_up_or_get_lost() {
    // Mowa na mowę: zaległość przekracza próg o milisekundy, a potem dalej rośnie.
    let clock = ManualClock::new();
    let mut pacer = Pacer::new(24_000, FRAME_MS);
    pacer.tick(clock.now());
    let chunk = voice(2_400 * 115 / 100);
    let mut most = 0;
    for _ in 0..1_800 {
        pacer.feed(&chunk);
        most = most.max(pacer.pending_samples());
        run_for(&mut pacer, &clock, Duration::from_millis(100));
    }
    assert_eq!(pacer.dropped_samples(), 0, "nic nie ginie");
    let most = most as f32 / 24_000.0;
    assert!(most < 6.5, "największa zaległość {most} s");
}

#[test]
fn a_long_sentence_after_a_small_backlog_speeds_up_at_once() {
    let clock = ManualClock::new();
    let mut pacer = Pacer::new(24_000, FRAME_MS);
    pacer.tick(clock.now());
    pacer.feed(&voice(24_000 * 305 / 100));
    run_for(&mut pacer, &clock, Duration::from_millis(100));
    pacer.feed(&voice(6 * 24_000));
    let before = pacer.pending_samples();
    run_for(&mut pacer, &clock, Duration::from_secs(1));
    let played = (before - pacer.pending_samples()) as f32 / 24_000.0;
    assert!(played > 1.2, "w sekundę poszło {played} s mowy");
}
