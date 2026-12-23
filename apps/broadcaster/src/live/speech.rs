//! Tryb „mowa na mowę” (ADR-0124, #672): mikrofon → sesja tłumaczenia → wyjście.
//!
//! Wątek przechwytywania oddaje próbki klientowi i wkłada jego dźwięk do [`Pacer`],
//! a wątek wyjścia wypuszcza z niego porcje w tempie zegara. Gdy model milczy albo
//! usługa nie działa, płynie cisza, więc słuchacze się nie rozłączają. Zaległość
//! ponad limit [`Pacer`] (10 s) wypada od najstarszej.

use super::{
    InputWatch, LiveState, POLL_INTERVAL, PcmSource, READ_SAMPLES, ThreadDone, TranslatorFactory,
};
use crate::capture::Resampler;
use crate::gemini_translate::{OUTPUT_RATE, TranslateEvent};
use crate::pacer::Pacer;
use crate::parallel::PauseControl;
use crate::sink::Sink;
use crate::voice::SAMPLE_RATE;
use std::sync::atomic::Ordering;
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// Długość porcji wyjścia; w takich porcjach okno liczy też pominięty dźwięk.
const FRAME_MS: u32 = 100;
/// Tyle od początku pauzy nadchodzi tłumaczenie mowy sprzed niej.
const PAUSE_TAIL: Duration = Duration::from_secs(2);
/// Cisza po wznowieniu, na spóźnione końce zdań. Nowej mowy nie utnie: model odzywa się
/// ok. 1,7 s od jej początku.
const RESUME_TAIL: Duration = Duration::from_millis(1500);
/// Najdłuższy podgląd tekstu w oknie (znaki, zostaje koniec).
const PREVIEW_CHARS: usize = 300;
/// Klucz jest pobierany przy starcie, więc poprawiony działa dopiero w następnej transmisji.
const REJECTED_HINT: &str =
    "Słuchacze słyszą ciszę. Po poprawieniu klucza zatrzymaj i uruchom transmisję ponownie.";
const UNAVAILABLE_WARNING: &str =
    "Tłumaczenie na żywo niedostępne. Słuchacze słyszą ciszę, próbuję połączyć ponownie.";

/// Bufor dźwięku tłumaczenia wspólny dla obu wątków.
pub(super) type Speaker = Arc<Mutex<Pacer>>;

pub(super) fn new_speaker() -> Speaker {
    Arc::new(Mutex::new(Pacer::new(SAMPLE_RATE, FRAME_MS)))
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
        let opened = source().and_then(|source| {
            let resampler = Resampler::new(OUTPUT_RATE, 1).map_err(|error| error.to_string())?;
            Ok((source, resampler))
        });
        let (mut source, mut resampler) = match opened {
            Ok(opened) => {
                let _ = ready.send(Ok(()));
                opened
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
        while !state.stop.load(Ordering::SeqCst) {
            let samples = source.read(READ_SAMPLES);
            if let Some(error) = source.error() {
                state.set_device_error(error);
                state.request_stop();
                break;
            }
            watch.observe(&samples, &state);
            let epoch = pause.epoch();
            let paused = pause.is_paused();
            if epoch != last_epoch {
                last_epoch = epoch;
                translator.discard_pending();
                withdrawn += lock(&speaker).discard() as u64;
                muted_until = Some(Instant::now() + PAUSE_TAIL);
            }
            if paused {
                muted_until = muted_until.max(Some(Instant::now() + RESUME_TAIL));
                translator.push(&vec![0.0; samples.len()]);
            } else {
                translator.push(&samples);
            }
            let muted = paused || muted_until.is_some_and(|until| Instant::now() < until);
            for event in translator.poll() {
                match event {
                    TranslateEvent::Audio(pcm) => {
                        state.clear_engine_error();
                        if !muted {
                            let mut resampled = Vec::new();
                            resampler.process_f32(&pcm, &mut resampled);
                            lock(&speaker).feed(&resampled);
                        }
                    }
                    TranslateEvent::InputText(text) => append_preview(&mut heard, &text),
                    TranslateEvent::OutputText(text) => append_preview(&mut spoken, &text),
                    TranslateEvent::Connected => state.clear_streaming_warning(),
                    TranslateEvent::Unavailable(error) => {
                        state
                            .set_streaming_warning(format!("{UNAVAILABLE_WARNING} Powód: {error}"));
                    }
                    TranslateEvent::FormatError(error) => state.set_engine_error(error.to_string()),
                    // Klient już nie ponawia, a transmisja trwa: ciszę kończy decyzja nadawcy.
                    TranslateEvent::Rejected(error) => {
                        state.set_fatal_error(format!("{error} {REJECTED_HINT}"));
                    }
                }
            }
            if !heard.is_empty() || !spoken.is_empty() {
                state.set_texts(heard.clone(), spoken.clone());
            }
            let lost_samples = lock(&speaker).dropped_samples().saturating_sub(withdrawn);
            let lost_ms = translator.dropped_ms() + lost_samples * 1000 / u64::from(SAMPLE_RATE);
            state.set_dropped(lost_ms.div_ceil(u64::from(FRAME_MS)));
            if samples.is_empty() {
                thread::sleep(POLL_INTERVAL);
            }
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
