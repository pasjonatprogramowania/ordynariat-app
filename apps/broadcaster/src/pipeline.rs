//! Potok nadawcy: VAD → kolejka → STT → tłumaczenie → TTS → wyjście (ADR-0105 pkt 1).
//!
//! Każdy etap to wymienny interfejs z implementacją lokalną (serwery natywne jako
//! sidecar) i chmurową. Zmiana trybu działa od następnej wypowiedzi, bez restartu potoku.

use crate::chunking::{FRAME_SAMPLES, Vad};
use crate::clock::{Clock, SystemClock};
use crate::pacer::Pacer;
use crate::preprocess::Preprocessor;
use crate::queue::DropOldestQueue;
use crate::session::{AlreadyLive, BroadcastGuard, BroadcastSlot};
use crate::sink::{Sink, SinkError};
use crate::transcript_filter::is_meaningful_transcript;
use std::ops::ControlFlow;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

/// Błąd silnika STT / MT / TTS.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EngineError {
    /// Silnik niedostępny (brak modelu, brak sieci, brak klucza).
    Unavailable(String),
    /// Przekroczony limit czasu.
    Timeout,
    /// Inny błąd silnika.
    Failed(String),
}

impl std::fmt::Display for EngineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unavailable(why) => write!(f, "silnik niedostępny: {why}"),
            Self::Timeout => f.write_str("przekroczony czas"),
            Self::Failed(why) => write!(f, "błąd silnika: {why}"),
        }
    }
}

impl std::error::Error for EngineError {}

/// Transkrypcja wypowiedzi (16 kHz mono).
pub trait Stt {
    /// Tekst wypowiedzi w języku źródłowym; pusty = brak mowy.
    fn transcribe(&mut self, pcm: &[f32], lang: &str) -> Result<String, EngineError>;
}

/// Ile poprzednich zdań źródłowych tłumacz dostaje jako kontekst.
pub const CONTEXT_SENTENCES: usize = 2;

/// Tłumaczenie tekstu.
pub trait Translator {
    /// Tłumaczenie `text` z `from` na `to`.
    fn translate(&mut self, text: &str, from: &str, to: &str) -> Result<String, EngineError>;

    /// Tłumaczenie z kontekstem poprzednich zdań źródłowych (spójna terminologia).
    ///
    /// Domyślnie kontekst jest ignorowany; tłumacze oparci na promptach nadpisują.
    fn translate_with_context(
        &mut self,
        text: &str,
        from: &str,
        to: &str,
        _previous: &[String],
    ) -> Result<String, EngineError> {
        self.translate(text, from, to)
    }
}

/// Synteza mowy.
pub trait Tts {
    /// Próbki mono tłumaczenia.
    fn synthesize(&mut self, text: &str, lang: &str) -> Result<Vec<f32>, EngineError>;

    /// Synteza oddawana fragmentami (ADR-0127); domyślnie jeden fragment z całym zdaniem.
    ///
    /// `ControlFlow::Break` z `emit` kończy syntezę wcześniej: silnik zwraca wtedy
    /// `Ok(())`. Po błędzie oddane już fragmenty zostają u odbiorcy, więc silnik nie
    /// może zaczynać zdania od nowa.
    fn synthesize_streaming(
        &mut self,
        text: &str,
        lang: &str,
        emit: &mut dyn FnMut(Vec<f32>) -> ControlFlow<()>,
    ) -> Result<(), EngineError> {
        let _ = emit(self.synthesize(text, lang)?);
        Ok(())
    }
}

/// Wynik tłumaczenia mowy w jednym kroku (audio → oba teksty).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpeechTranslation {
    /// Transkrypcja wypowiedzi w języku źródłowym.
    pub source_text: String,
    /// Tłumaczenie na język docelowy.
    pub translated_text: String,
}

/// Tłumaczenie mowy w jednym kroku: audio → tekst docelowy, bez osobnego STT i MT.
pub trait SpeechTranslator {
    /// Przetwarza wypowiedź (16 kHz mono); `previous` to kontekst poprzednich zdań źródłowych.
    fn translate_speech(
        &mut self,
        pcm: &[f32],
        from: &str,
        to: &str,
        previous: &[String],
    ) -> Result<SpeechTranslation, EngineError>;
}

/// Tryb pracy nadawcy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// Modele na komputerze nadawcy.
    Local,
    /// Providerzy w chmurze.
    Online,
}

/// Komplet silników jednego trybu.
pub struct Engines {
    /// Tryb, z którego pochodzą silniki.
    pub mode: Mode,
    /// Transkrypcja.
    pub stt: Box<dyn Stt + Send>,
    /// Tłumaczenie.
    pub translator: Box<dyn Translator + Send>,
    /// Synteza mowy.
    pub tts: Box<dyn Tts + Send>,
}

/// Języki transmisji.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Languages {
    /// Język źródłowy mszy, np. `fr`.
    pub source: String,
    /// Język docelowy, domyślnie `pl`.
    pub target: String,
}

/// Wynik jednej wypowiedzi (podgląd na żywo w UI).
#[derive(Debug, Clone, PartialEq)]
pub struct Utterance {
    /// Numer kolejny wypowiedzi wysłanej do słuchaczy.
    pub seq: u64,
    /// Tryb, którym przetworzono wypowiedź.
    pub mode: Mode,
    /// Transkrypcja.
    pub source_text: String,
    /// Tłumaczenie.
    pub translated_text: String,
    /// Liczba próbek wysłanych do wyjścia.
    pub samples: usize,
    /// Czas STT (od zdjęcia z kolejki do końca transkrypcji).
    pub stt_time: Duration,
    /// Czas tłumaczenia (MT).
    pub mt_time: Duration,
    /// Czas syntezy mowy (TTS); w potoku równoległym do pierwszego fragmentu.
    pub tts_time: Duration,
    /// Czas od zdjęcia z kolejki do wysłania pierwszego dźwięku; w potoku równoległym od końca
    /// mowy (ADR-0155).
    pub latency: Duration,
}

/// Wynik obsługi jednej wypowiedzi z kolejki.
#[derive(Debug, PartialEq)]
pub enum Step {
    /// Kolejka pusta.
    Idle,
    /// STT nie rozpoznało mowy (albo transkrypt odrzucił filtr) — nic nie wysłano.
    Silent,
    /// Tłumaczenie wstrzymane (pieśń/cisza): fragment audio odrzucony bez STT/MT/TTS.
    Paused,
    /// Wypowiedź przetłumaczona i wysłana.
    Sent(Utterance),
    /// Silnik zawiódł; wypowiedź pominięta, potok działa dalej.
    Skipped(EngineError),
    /// Wyjście (sieć) zawiodło; wypowiedź utracona, potok działa dalej.
    SinkFailed(SinkError),
    /// Silnik etapu uległ panice; potok zakończony i nie wznowi pracy.
    Aborted(&'static str),
}

/// Liczniki do UI.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Stats {
    /// Wysłane wypowiedzi.
    pub sent: u64,
    /// Pominięte przez zator: kolejka była pełna albo zdanie za stare.
    pub dropped: u64,
    /// Pominięte przez błąd silnika.
    pub failed: u64,
    /// Utracone przez błąd wyjścia.
    pub sink_errors: u64,
    /// Próbki mowy pominięte przez pacer (limit bufora albo pauza).
    pub pacer_dropped: u64,
    /// Z tego bez pauzy: mowa, na którą zabrakło miejsca w buforze pacera.
    pub pacer_lost: u64,
}

/// Potok jednej transmisji.
pub struct Pipeline<S: Sink> {
    /// Zajęte gniazdo transmisji; `None` dla potoku utworzonego przez [`Pipeline::new`].
    _guard: Option<BroadcastGuard>,
    vad: Vad,
    queue: DropOldestQueue<Vec<f32>>,
    engines: Engines,
    sink: S,
    languages: Languages,
    pending: Vec<f32>,
    stats: Stats,
    clock: Box<dyn Clock>,
    preprocessor: Option<Box<dyn Preprocessor + Send>>,
    paused: Arc<AtomicBool>,
    pacer: Option<Pacer>,
    /// Ostatnie zdania źródłowe przetłumaczone z sukcesem (kontekst MT).
    context: Vec<String>,
}

impl<S: Sink> Pipeline<S> {
    /// Nowy potok; `queue_capacity` = ile wypowiedzi może czekać na przetworzenie.
    pub fn new(
        engines: Engines,
        sink: S,
        languages: Languages,
        vad: Vad,
        queue_capacity: usize,
    ) -> Self {
        Self {
            _guard: None,
            vad,
            queue: DropOldestQueue::new(queue_capacity),
            engines,
            sink,
            languages,
            pending: Vec::with_capacity(FRAME_SAMPLES),
            stats: Stats::default(),
            clock: Box::new(SystemClock::new()),
            preprocessor: None,
            paused: Arc::new(AtomicBool::new(false)),
            pacer: None,
            context: Vec::new(),
        }
    }

    /// Zajmuje `slot` (druga transmisja → [`AlreadyLive`]) i tworzy potok maszynowy.
    pub fn start(
        slot: &BroadcastSlot,
        engines: Engines,
        sink: S,
        languages: Languages,
        vad: Vad,
        queue_capacity: usize,
    ) -> Result<Self, AlreadyLive> {
        let guard = slot.try_start()?;
        let mut pipeline = Self::new(engines, sink, languages, vad, queue_capacity);
        pipeline._guard = Some(guard);
        Ok(pipeline)
    }

    /// Podmienia zegar pomiaru czasu (testy deterministyczne).
    pub fn with_clock(mut self, clock: Box<dyn Clock>) -> Self {
        self.clock = clock;
        self
    }

    /// Włącza wstępne przetwarzanie audio (przed VAD). Domyślnie brak.
    pub fn with_preprocessor(mut self, preprocessor: Box<dyn Preprocessor + Send>) -> Self {
        self.preprocessor = Some(preprocessor);
        self
    }

    /// Współdzielona flaga pauzy tłumaczenia („Wycisz tłumaczenie (pieśń/cisza)”).
    ///
    /// Gdy ustawiona, fragmenty audio są odrzucane bez STT/MT/TTS, a wyjście
    /// pozostaje otwarte; zdjęcie flagi wznawia przetwarzanie od następnej wypowiedzi.
    pub fn pause_flag(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.paused)
    }

    /// Podłącza zewnętrzną flagę pauzy (np. z kontrolera aplikacji desktop).
    pub fn with_pause_flag(mut self, flag: Arc<AtomicBool>) -> Self {
        self.paused = flag;
        self
    }

    /// Włącza pacing wyjścia i ciszę keep-alive (tryb maszynowy). Domyślnie brak.
    pub fn with_pacer(mut self, pacer: Pacer) -> Self {
        self.pacer = Some(pacer);
        self
    }

    /// Wypuszcza porcje wyjścia należne do bieżącego czasu zegara: bufor TTS
    /// w tempie 1× real-time, a gdy go brak — ciszę keep-alive.
    ///
    /// Zwraca liczbę wysłanych porcji; bez pacera nic nie robi.
    pub fn tick(&mut self) -> usize {
        let frames = match self.pacer.as_mut() {
            Some(pacer) => pacer.tick(self.clock.now()),
            None => return 0,
        };
        let count = frames.len();
        for frame in frames {
            if self.sink.send(&frame).is_err() {
                self.stats.sink_errors += 1;
            }
        }
        count
    }

    /// Przyjmuje dowolnie długi fragment wejścia (16 kHz mono) i tnie go na ramki VAD.
    pub fn push_audio(&mut self, samples: &[f32]) {
        self.pending.extend_from_slice(samples);
        let full = self.pending.len() / FRAME_SAMPLES * FRAME_SAMPLES;
        let mut frames: Vec<f32> = self.pending.drain(..full).collect();
        for frame in frames.chunks_mut(FRAME_SAMPLES) {
            if let Some(p) = &mut self.preprocessor {
                p.process(frame);
            }
            for segment in self.vad.push_frame(frame) {
                self.enqueue(segment);
            }
        }
    }

    /// Koniec wejścia (stop): resztka ramki i trwający segment trafiają do kolejki.
    pub fn finish_input(&mut self) {
        if !self.pending.is_empty() {
            let mut rest = std::mem::take(&mut self.pending);
            if let Some(p) = &mut self.preprocessor {
                p.process(&mut rest);
            }
            for segment in self.vad.push_frame(&rest) {
                self.enqueue(segment);
            }
        }
        for segment in self.vad.flush() {
            self.enqueue(segment);
        }
    }

    fn enqueue(&mut self, segment: Vec<f32>) {
        if self.queue.push(segment).is_some() {
            self.stats.dropped += 1;
        }
    }

    /// Zmiana trybu (lokalny ↔ online) od następnej wypowiedzi.
    pub fn switch_engines(&mut self, engines: Engines) {
        self.engines = engines;
    }

    /// Aktualny tryb.
    pub fn mode(&self) -> Mode {
        self.engines.mode
    }

    /// Liczba wypowiedzi czekających w kolejce.
    pub fn queued(&self) -> usize {
        self.queue.len()
    }

    /// Liczniki do UI.
    pub fn stats(&self) -> Stats {
        self.stats
    }

    /// Kończy transmisję, zwalnia `BroadcastSlot` i zwraca liczniki statystyk.
    pub fn stop(self) -> Stats {
        self.stats
    }

    /// Wyjście potoku (np. do sprawdzenia w testach).
    pub fn sink(&self) -> &S {
        &self.sink
    }

    /// Przetwarza najstarszą wypowiedź z kolejki.
    pub fn process_next(&mut self) -> Step {
        let Some(segment) = self.queue.pop() else {
            return Step::Idle;
        };
        if self.paused.load(Ordering::Relaxed) {
            // Kontekst nie może przeciekać przez pauzę (pieśń/cisza).
            self.context.clear();
            return Step::Paused;
        }
        let started = self.clock.now();
        let Languages { source, target } = &self.languages;
        let stt_start = self.clock.now();
        let transcribe = self.engines.stt.transcribe(&segment, source);
        let stt_end = self.clock.now();
        let text = match transcribe {
            Ok(text) => text.trim().to_owned(),
            Err(error) => {
                self.stats.failed += 1;
                return Step::Skipped(error);
            }
        };
        if text.is_empty() {
            return Step::Silent;
        }
        // Śpiew, organy i cisza: transkrypt bez treści nie idzie do MT/TTS.
        if !is_meaningful_transcript(&text) {
            return Step::Silent;
        }
        let mt_start = self.clock.now();
        let translate =
            self.engines
                .translator
                .translate_with_context(&text, source, target, &self.context);
        let mt_end = self.clock.now();
        let translated_text = match translate {
            // Silniki zwracają pusty tekst, gdy nie ma czego tłumaczyć.
            Ok(translated) if translated.trim().is_empty() => return Step::Silent,
            Ok(translated) => {
                if self.context.len() == CONTEXT_SENTENCES {
                    self.context.remove(0);
                }
                self.context.push(text.clone());
                translated
            }
            Err(error) => {
                self.stats.failed += 1;
                return Step::Skipped(error);
            }
        };
        let tts_start = self.clock.now();
        let synthesize = self.engines.tts.synthesize(&translated_text, target);
        let tts_end = self.clock.now();
        let audio = match synthesize {
            Ok(audio) => audio,
            Err(error) => {
                self.stats.failed += 1;
                return Step::Skipped(error);
            }
        };
        if self.pacer.is_some() {
            // Najpierw zaległe porcje zegara (cisza za czas pracy silników),
            // dopiero potem nowy klip — inaczej przestój zjadłby początek TTS burstem.
            self.tick();
            if let Some(pacer) = self.pacer.as_mut() {
                pacer.feed(&audio);
            }
        } else if let Err(error) = self.sink.send(&audio) {
            self.stats.sink_errors += 1;
            return Step::SinkFailed(error);
        }
        self.stats.sent += 1;
        Step::Sent(Utterance {
            seq: self.stats.sent,
            mode: self.engines.mode,
            source_text: text,
            translated_text,
            samples: audio.len(),
            stt_time: stt_end - stt_start,
            mt_time: mt_end - mt_start,
            tts_time: tts_end - tts_start,
            latency: self.clock.now() - started,
        })
    }

    /// Przetwarza całą kolejkę; zwraca kroki w kolejności.
    pub fn drain(&mut self) -> Vec<Step> {
        std::iter::from_fn(|| match self.process_next() {
            Step::Idle => None,
            step => Some(step),
        })
        .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chunking::{SAMPLE_RATE, VadOptions};
    use crate::sink::MemorySink;

    struct FakeStt(&'static str);
    impl Stt for FakeStt {
        fn transcribe(&mut self, pcm: &[f32], lang: &str) -> Result<String, EngineError> {
            Ok(format!("{}:{lang}:{}", self.0, pcm.len()))
        }
    }

    struct FakeTranslator(&'static str);
    impl Translator for FakeTranslator {
        fn translate(&mut self, text: &str, from: &str, to: &str) -> Result<String, EngineError> {
            Ok(format!("{}[{from}->{to}] {text}", self.0))
        }
    }

    /// TTS: 10 próbek na znak tekstu.
    struct FakeTts;
    impl Tts for FakeTts {
        fn synthesize(&mut self, text: &str, _lang: &str) -> Result<Vec<f32>, EngineError> {
            Ok(vec![0.25; text.chars().count() * 10])
        }
    }

    struct SilentStt;
    impl Stt for SilentStt {
        fn transcribe(&mut self, _: &[f32], _: &str) -> Result<String, EngineError> {
            Ok("  ".into())
        }
    }

    struct FailingTranslator;
    impl Translator for FailingTranslator {
        fn translate(&mut self, _: &str, _: &str, _: &str) -> Result<String, EngineError> {
            Err(EngineError::Timeout)
        }
    }

    fn engines(mode: Mode) -> Engines {
        let tag = match mode {
            Mode::Local => "local",
            Mode::Online => "cloud",
        };
        Engines {
            mode,
            stt: Box::new(FakeStt(tag)),
            translator: Box::new(FakeTranslator(tag)),
            tts: Box::new(FakeTts),
        }
    }

    fn languages() -> Languages {
        Languages {
            source: "fr".into(),
            target: "pl".into(),
        }
    }

    fn pipeline(engines: Engines, capacity: usize) -> Pipeline<MemorySink> {
        Pipeline::new(
            engines,
            MemorySink::default(),
            languages(),
            Vad::default(),
            capacity,
        )
    }

    fn tone(seconds: f32, rms: f32) -> Vec<f32> {
        let n = (seconds * SAMPLE_RATE as f32) as usize;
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
    fn utterance_goes_through_stt_mt_tts_to_sink() {
        let mut p = pipeline(engines(Mode::Local), 4);
        p.push_audio(&tone(0.5, 0.001));
        p.push_audio(&utterance());
        assert_eq!(p.queued(), 1);
        let Step::Sent(u) = p.process_next() else {
            panic!("oczekiwano wysłanej wypowiedzi")
        };
        assert_eq!(u.seq, 1);
        assert_eq!(u.mode, Mode::Local);
        assert!(u.source_text.starts_with("local:fr:"));
        assert!(u.translated_text.starts_with("local[fr->pl] local:fr:"));
        assert_eq!(p.sink().chunks.len(), 1);
        assert_eq!(p.sink().chunks[0].len(), u.samples);
        assert_eq!(p.process_next(), Step::Idle);
    }

    #[test]
    fn switching_mode_applies_from_next_utterance() {
        let mut p = pipeline(engines(Mode::Local), 4);
        p.push_audio(&utterance());
        p.push_audio(&utterance());
        assert_eq!(p.queued(), 2);
        let first = p.process_next();
        p.switch_engines(engines(Mode::Online));
        assert_eq!(p.mode(), Mode::Online);
        let second = p.process_next();
        let modes: Vec<Mode> = [first, second]
            .into_iter()
            .map(|s| match s {
                Step::Sent(u) => u.mode,
                other => panic!("{other:?}"),
            })
            .collect();
        assert_eq!(modes, vec![Mode::Local, Mode::Online]);
    }

    #[test]
    fn backlog_drops_oldest_and_counts() {
        let mut p = pipeline(engines(Mode::Local), 2);
        for _ in 0..5 {
            p.push_audio(&utterance());
        }
        assert_eq!(p.queued(), 2);
        assert_eq!(p.stats().dropped, 3);
        assert_eq!(p.drain().len(), 2);
        assert_eq!(p.stats().sent, 2);
    }

    #[test]
    fn engine_error_skips_utterance_and_keeps_running() {
        let mut p = pipeline(
            Engines {
                translator: Box::new(FailingTranslator),
                ..engines(Mode::Online)
            },
            4,
        );
        p.push_audio(&utterance());
        p.push_audio(&utterance());
        assert_eq!(p.process_next(), Step::Skipped(EngineError::Timeout));
        p.switch_engines(engines(Mode::Online));
        assert!(matches!(p.process_next(), Step::Sent(_)));
        assert_eq!(
            p.stats(),
            Stats {
                sent: 1,
                failed: 1,
                ..Stats::default()
            }
        );
    }

    #[test]
    fn empty_transcript_sends_nothing() {
        let mut p = pipeline(
            Engines {
                stt: Box::new(SilentStt),
                ..engines(Mode::Local)
            },
            4,
        );
        p.push_audio(&utterance());
        assert_eq!(p.process_next(), Step::Silent);
        assert!(p.sink().chunks.is_empty());
    }

    struct EmptyTranslator;
    impl Translator for EmptyTranslator {
        fn translate(&mut self, _: &str, _: &str, _: &str) -> Result<String, EngineError> {
            Ok(" ".into())
        }
    }

    #[test]
    fn empty_translation_is_silent_and_skips_tts() {
        let mut p = pipeline(
            Engines {
                translator: Box::new(EmptyTranslator),
                ..engines(Mode::Local)
            },
            4,
        );
        p.push_audio(&utterance());
        assert_eq!(p.process_next(), Step::Silent);
        assert!(p.sink().chunks.is_empty());
        assert!(
            p.context.is_empty(),
            "puste tłumaczenie nie jest kontekstem"
        );
    }

    struct MusicStt;
    impl Stt for MusicStt {
        fn transcribe(&mut self, _: &[f32], _: &str) -> Result<String, EngineError> {
            Ok("[Music] ♪".into())
        }
    }

    #[test]
    fn music_marker_transcript_skips_mt_and_tts() {
        let mut p = pipeline(
            Engines {
                stt: Box::new(MusicStt),
                ..engines(Mode::Local)
            },
            4,
        );
        p.push_audio(&utterance());
        // Bez filtra transkrypt trafiłby do MT i TTS i wyszedł jako Step::Sent.
        assert_eq!(p.process_next(), Step::Silent);
        assert!(p.sink().chunks.is_empty());
    }

    #[test]
    fn sink_error_is_reported_and_pipeline_continues() {
        let mut p = pipeline(engines(Mode::Local), 4);
        p.sink.fail_next = true;
        p.push_audio(&utterance());
        p.push_audio(&utterance());
        assert!(matches!(p.process_next(), Step::SinkFailed(_)));
        assert!(matches!(p.process_next(), Step::Sent(_)));
        assert_eq!(p.stats().sink_errors, 1);
    }

    #[test]
    fn audio_split_across_odd_buffer_sizes_gives_same_segments() {
        let input: Vec<f32> = [tone(0.5, 0.001), utterance(), utterance()].concat();
        let mut whole = pipeline(engines(Mode::Local), 8);
        whole.push_audio(&input);
        let mut pieces = pipeline(engines(Mode::Local), 8);
        for chunk in input.chunks(777) {
            pieces.push_audio(chunk);
        }
        assert_eq!(whole.queued(), 2);
        assert_eq!(pieces.queued(), whole.queued());
    }

    #[test]
    fn finish_input_flushes_ongoing_speech() {
        let mut p = Pipeline::new(
            engines(Mode::Local),
            MemorySink::default(),
            languages(),
            Vad::new(VadOptions::default()),
            4,
        );
        p.push_audio(&tone(1.5, 0.08));
        assert_eq!(p.queued(), 0);
        p.finish_input();
        assert_eq!(p.queued(), 1);
    }

    struct ZeroPreprocessor;
    impl crate::preprocess::Preprocessor for ZeroPreprocessor {
        fn process(&mut self, samples: &mut [f32]) {
            for s in samples.iter_mut() {
                *s = 0.0;
            }
        }
    }

    #[test]
    fn normalizer_does_not_turn_noise_into_speech() {
        // Szum o RMS 0.004/0.006/0.008 (poniżej progu mowy 0.012) nie może zostać
        // wzmocniony do poziomu mowy przez normalizator przed VAD.
        let vad = VadOptions::default();
        for level in [0.004_f32, 0.006, 0.008] {
            let mut p = Pipeline::new(
                engines(Mode::Local),
                MemorySink::default(),
                languages(),
                Vad::new(vad),
                4,
            )
            .with_preprocessor(Box::new(
                crate::preprocess::RmsNormalizer::new(0.1)
                    .with_speech_threshold(vad.speech_threshold),
            ));
            for chunk in tone(4.0, level).chunks(320) {
                p.push_audio(chunk);
            }
            // cisza po szumie: gdyby szum był „mową”, VAD domknąłby segment
            p.push_audio(&tone(0.8, 0.0));
            assert_eq!(p.queued(), 0, "poziom szumu {level}");
        }
    }

    #[test]
    fn normalizer_keeps_speech() {
        // Mowa (RMS 0.05, powyżej progu) nadal przechodzi przez normalizator.
        let mut p = pipeline(engines(Mode::Local), 4)
            .with_preprocessor(Box::new(crate::preprocess::RmsNormalizer::new(0.1)));
        let mut audio = tone(1.0, 0.05);
        audio.extend(tone(0.7, 0.001));
        p.push_audio(&audio);
        assert_eq!(p.queued(), 1);
    }

    #[test]
    fn preprocessor_runs_before_vad_and_is_optional() {
        // Domyślnie brak preprocesora: mowa przechodzi.
        let mut plain = pipeline(engines(Mode::Local), 4);
        plain.push_audio(&utterance());
        assert_eq!(plain.queued(), 1);

        // Z preprocesorem wyciszającym: VAD nie widzi mowy.
        let mut filtered =
            pipeline(engines(Mode::Local), 4).with_preprocessor(Box::new(ZeroPreprocessor));
        filtered.push_audio(&utterance());
        assert_eq!(filtered.queued(), 0);
    }
}
