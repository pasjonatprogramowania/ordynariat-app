//! Tryb „mowa na mowę” (ADR-0124, #672): mikrofon → sesja tłumaczenia → wyjście.
//!
//! Wątek przechwytywania oddaje próbki klientowi i wkłada jego dźwięk do [`Pacer`],
//! a wątek wyjścia wypuszcza z niego porcje w tempie zegara. Gdy model milczy albo
//! usługa nie działa, płynie cisza, więc słuchacze się nie rozłączają. Zaległość
//! ponad limit [`Pacer`] (10 s) wypada od najstarszej.

use super::{
    DeviceInput, Input, InputWatch, LiveState, POLL_INTERVAL, PcmSource, RecordingClock,
    ThreadDone, TranslatorFactory, after_speech, input_time,
};
use crate::chunking::{FRAME_SAMPLES, SAMPLE_RATE, Vad};
use crate::gemini_translate::{OUTPUT_RATE, TranslateEvent};
use crate::pacer::Pacer;
use crate::parallel::{PauseControl, buffered};
use crate::session_log::{self, State};
use crate::sink::{OUTPUT_SAMPLE_RATE, Sink};
use std::sync::atomic::Ordering;
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// Tłumaczenie idzie do słuchacza bez przeliczania.
const _: () = assert!(OUTPUT_RATE == OUTPUT_SAMPLE_RATE);

/// Długość porcji wyjścia; w takich porcjach okno liczy też pominięty dźwięk.
const FRAME_MS: u32 = 100;
/// Tyle od początku pauzy nadchodzi tłumaczenie mowy sprzed niej.
const PAUSE_TAIL: Duration = Duration::from_secs(2);
/// Cisza po wznowieniu, na spóźnione końce zdań. Nowej mowy nie utnie: model odzywa się
/// ok. 1,7 s od jej początku.
const RESUME_TAIL: Duration = Duration::from_millis(1500);
/// Najdłuższy podgląd tekstu w oknie (znaki, zostaje koniec).
const PREVIEW_CHARS: usize = 300;
/// Po tylu ms ciszy po ostatnim audio zamykamy bieżący wpis tury w dzienniku sesji.
const LOG_TURN_IDLE: Duration = Duration::from_millis(600);
/// Klucz jest pobierany przy starcie, więc poprawiony działa dopiero w następnej transmisji.
const REJECTED_HINT: &str =
    "Słuchacze słyszą ciszę. Po poprawieniu klucza zatrzymaj i uruchom transmisję ponownie.";
const UNAVAILABLE_WARNING: &str =
    "Tłumaczenie na żywo niedostępne. Słuchacze słyszą ciszę, próbuję połączyć ponownie.";

/// Bufor dźwięku tłumaczenia wspólny dla obu wątków.
pub(super) type Speaker = Arc<Mutex<Pacer>>;

pub(super) fn new_speaker() -> Speaker {
    Arc::new(Mutex::new(Pacer::new(OUTPUT_SAMPLE_RATE, FRAME_MS)))
}

fn lock(speaker: &Speaker) -> MutexGuard<'_, Pacer> {
    speaker
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Dokleja fragment tekstu do podglądu i zostawia jego koniec.
fn append_preview(preview: &mut String, fragment: &str) {
    preview.push_str(fragment);
    let excess = preview.chars().count().saturating_sub(PREVIEW_CHARS);
    if excess > 0 {
        *preview = preview.chars().skip(excess).collect();
    }
}

/// Tura mowy w dzienniku sesji: tekst gromadzony w pamięci (z limitem `PREVIEW_CHARS`)
/// i zapisywany do pliku dopiero przy przejściu stanu, żeby nie cofać `Playing` i nie
/// zaśmiecać JSONL pojedynczymi tokenami.
struct LogTurn {
    id: u64,
    source: String,
    translated: String,
    playing: bool,
    last_at: Instant,
}

impl LogTurn {
    fn open() -> Self {
        Self {
            id: session_log::caught(Duration::ZERO, 0.0),
            source: String::new(),
            translated: String::new(),
            playing: false,
            last_at: Instant::now(),
        }
    }

    fn close(self, state: State) {
        let source = self.source;
        let translated = self.translated;
        session_log::step(self.id, state, |row| {
            if !source.is_empty() {
                row.source = source;
            }
            if !translated.is_empty() {
                row.translated = translated;
            }
        });
    }
}

/// Koniec ostatniego zdania mówcy, na które model jeszcze nie odpowiedział.
#[derive(Default)]
struct SentenceEnd {
    vad: Vad,
    pending: Vec<f32>,
    heard: Option<Instant>,
}

impl SentenceEnd {
    /// Szuka końca zdania w próbkach zakończonych ostatnią odczytaną.
    fn listen(&mut self, voice: &[f32], recording: &RecordingClock) {
        self.pending.extend_from_slice(voice);
        while self.pending.len() >= FRAME_SAMPLES {
            let frame: Vec<f32> = self.pending.drain(..FRAME_SAMPLES).collect();
            let silence = self.vad.silence_samples() + frame.len();
            if !self.vad.push_frame(&frame).is_empty() {
                let after = after_speech(&self.vad, silence) + self.pending.len();
                self.heard = Some(recording.before(after));
            }
        }
    }

    /// Koniec zdania, na które model właśnie zaczął odpowiadać. `None`, gdy mówca jest już
    /// w następnym zdaniu na tyle długo, że odpowiedź może dotyczyć jego.
    fn answered(&mut self) -> Option<Instant> {
        let heard = self.heard.take();
        heard.filter(|_| input_time(self.vad.open_samples()) < RESUME_TAIL)
    }

    fn reset(&mut self) {
        self.vad.reset_segment();
        self.pending.clear();
        self.heard = None;
    }
}

/// Wątek przechwytywania: mikrofon do klienta, zdarzenia klienta do bufora i migawki.
pub(super) fn spawn_capture(
    source: impl FnOnce() -> Result<Box<dyn PcmSource>, String> + Send + 'static,
    ready: Sender<Result<(), String>>,
    state: Arc<LiveState>,
    pause: Arc<PauseControl>,
    create: TranslatorFactory,
    speaker: Speaker,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let _done = ThreadDone {
            state: Arc::clone(&state),
        };
        let mut input = match source() {
            Ok(source) => {
                let _ = ready.send(Ok(()));
                DeviceInput::new(source, SAMPLE_RATE)
            }
            Err(error) => {
                let _ = ready.send(Err(error));
                return;
            }
        };
        // Start już się poddał (limit otwarcia): bez płatnej sesji i bez czytania.
        if state.stop.load(Ordering::SeqCst) {
            return;
        }
        let mut translator = create();
        let mut watch = InputWatch::new();
        let mut last_epoch = pause.epoch();
        let mut muted_until: Option<Instant> = None;
        // Dźwięk wycofany pauzą to decyzja nadawcy, a nie strata.
        let mut withdrawn = 0u64;
        let (mut heard, mut spoken) = (String::new(), String::new());
        let mut log_turn: Option<LogTurn> = None;
        let mut recording = RecordingClock::new(Instant::now());
        let mut sentence_end = SentenceEnd::default();
        while !state.stop.load(Ordering::SeqCst) {
            let (mut samples, away) = match input.read(&state, Instant::now()) {
                Input::Samples(samples) => (samples, false),
                Input::Away(samples) => (samples, true),
                Input::Returned(samples) => {
                    sentence_end.reset();
                    recording = RecordingClock::new(Instant::now());
                    (samples, false)
                }
                Input::Ended => break,
            };
            recording.read(samples.len(), Instant::now());
            watch.observe(&samples, &state);
            let voice = if away {
                None
            } else {
                input.clean(&mut samples)
            };
            let epoch = pause.epoch();
            let paused = pause.is_paused();
            if epoch != last_epoch {
                last_epoch = epoch;
                translator.discard_pending();
                sentence_end.reset();
                withdrawn += lock(&speaker).discard() as u64;
                muted_until = Some(Instant::now() + PAUSE_TAIL);
                if let Some(turn) = log_turn.take() {
                    turn.close(State::Paused);
                }
            }
            if paused {
                muted_until = muted_until.max(Some(Instant::now() + RESUME_TAIL));
                translator.push(&vec![0.0; samples.len()]);
            } else {
                translator.push(&samples);
                // Bez urządzenia cisza tylko zamyka zdanie, jak w trybie maszynowym.
                if !away || sentence_end.vad.open_samples() > 0 {
                    sentence_end.listen(voice.as_deref().unwrap_or(&samples), &recording);
                }
            }
            let muted = paused || muted_until.is_some_and(|until| Instant::now() < until);
            for event in translator.poll() {
                match event {
                    TranslateEvent::Audio(pcm) => {
                        state.clear_engine_error();
                        if !muted {
                            let ahead = {
                                let mut speaker = lock(&speaker);
                                let ahead = buffered(&speaker);
                                speaker.feed(&pcm);
                                ahead
                            };
                            let turn = log_turn.get_or_insert_with(LogTurn::open);
                            turn.last_at = Instant::now();
                            if !turn.playing {
                                turn.playing = true;
                                if let Some(heard) = sentence_end.answered() {
                                    state.set_latency(heard.elapsed() + ahead);
                                }
                                let src = turn.source.clone();
                                let dst = turn.translated.clone();
                                session_log::step(turn.id, State::Playing, |row| {
                                    if !src.is_empty() {
                                        row.source = src;
                                    }
                                    if !dst.is_empty() {
                                        row.translated = dst;
                                    }
                                });
                            }
                        }
                    }
                    TranslateEvent::InputText(text) => {
                        append_preview(&mut heard, &text);
                        if !muted {
                            let turn = log_turn.get_or_insert_with(LogTurn::open);
                            append_preview(&mut turn.source, &text);
                            turn.last_at = Instant::now();
                        }
                    }
                    TranslateEvent::OutputText(text) => {
                        append_preview(&mut spoken, &text);
                        if !muted {
                            let turn = log_turn.get_or_insert_with(LogTurn::open);
                            append_preview(&mut turn.translated, &text);
                            turn.last_at = Instant::now();
                        }
                    }
                    TranslateEvent::Connected => state.clear_streaming_warning(),
                    TranslateEvent::Unavailable(error) => {
                        session_log::event(
                            "speech_unavailable",
                            serde_json::json!({ "error": error.to_string() }),
                        );
                        state
                            .set_streaming_warning(format!("{UNAVAILABLE_WARNING} Powód: {error}"));
                    }
                    TranslateEvent::FormatError(error) => {
                        session_log::event(
                            "speech_format_error",
                            serde_json::json!({ "error": error.to_string() }),
                        );
                        state.set_engine_error(error.to_string());
                    }
                    // Klient już nie ponawia, a transmisja trwa: ciszę kończy decyzja nadawcy.
                    TranslateEvent::Rejected(error) => {
                        session_log::event(
                            "speech_rejected",
                            serde_json::json!({ "error": error.to_string() }),
                        );
                        state.set_fatal_error(format!("{error} {REJECTED_HINT}"));
                    }
                }
            }
            if log_turn
                .as_ref()
                .is_some_and(|turn| turn.last_at.elapsed() >= LOG_TURN_IDLE)
                && let Some(turn) = log_turn.take()
            {
                let final_state = if turn.playing {
                    State::Sent
                } else {
                    State::Silent
                };
                turn.close(final_state);
            }
            if !heard.is_empty() || !spoken.is_empty() {
                state.set_texts(heard.clone(), spoken.clone());
            }
            let lost_samples = lock(&speaker).dropped_samples().saturating_sub(withdrawn);
            let lost_ms =
                translator.dropped_ms() + lost_samples * 1000 / u64::from(OUTPUT_SAMPLE_RATE);
            state.set_dropped(lost_ms.div_ceil(u64::from(FRAME_MS)));
            if samples.is_empty() {
                thread::sleep(POLL_INTERVAL);
            }
        }
        if let Some(turn) = log_turn.take() {
            let final_state = if turn.playing {
                State::Sent
            } else {
                State::Silent
            };
            turn.close(final_state);
        }
        translator.stop();
    })
}

/// Wątek wyjścia: porcje z bufora w tempie zegara, a bez nich cisza.
pub(super) fn spawn_output(
    state: Arc<LiveState>,
    pause: Arc<PauseControl>,
    speaker: Speaker,
    mut sink: impl Sink + Send + 'static,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let _done = ThreadDone {
            state: Arc::clone(&state),
        };
        let started = Instant::now();
        while !state.stop.load(Ordering::SeqCst) {
            let epoch = pause.epoch();
            let frames = lock(&speaker).tick(started.elapsed());
            if frames.is_empty() {
                thread::sleep(POLL_INTERVAL);
                continue;
            }
            for mut frame in frames {
                if state.stop.load(Ordering::SeqCst) {
                    return;
                }
                // Porcja zdjęta przed pauzą nie może zabrzmieć w jej trakcie ani po niej.
                if pause.is_paused() || pause.epoch() != epoch {
                    frame.fill(0.0);
                }
                // Wynik wysyłki zapisuje obserwowane wyjście.
                let _ = sink.send(&frame);
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_preview_keeps_only_its_end() {
        let mut preview = "ą".repeat(PREVIEW_CHARS);
        append_preview(&mut preview, " koniec");
        assert_eq!(preview.chars().count(), PREVIEW_CHARS);
        assert!(preview.ends_with("ą koniec"));
    }
}
