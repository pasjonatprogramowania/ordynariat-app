//! Filtr szumu DPDFNet przed rozpoznawaniem mowy (ADR-0130).
//!
//! Model dostaje widmo 20 ms dźwięku co 10 ms i oddaje widmo samej mowy. Okno Vorbisa
//! po obu stronach sumuje się do jedności, więc bez zmian w widmie dźwięk wraca taki sam,
//! opóźniony o [`DELAY`] próbek.

use std::collections::VecDeque;
use std::f32::consts::{FRAC_PI_2, TAU};
use std::path::Path;
use std::sync::Arc;

use tract_onnx::prelude::*;
use tract_onnx::tract_core::internal::{TractErrorContext, ensure};

use crate::live::{PcmSource, Reopen};
use crate::preprocess::Preprocessor;

const WINDOW: usize = 320;
const HOP: usize = WINDOW / 2;
const BINS: usize = WINDOW / 2 + 1;
/// Opóźnienie okna w próbkach 16 kHz (20 ms). Sieć dokłada [`SpectralModel::lookahead`] ramek.
pub const DELAY: usize = WINDOW;
/// Udział oryginału w dźwięku do rozpoznawania (ADR-0138). Filtr razem z szumem zniekształca mowę,
/// a Whisper lepiej znosi trochę szumu niż zniekształconą mowę.
const ORIGINAL: f32 = 0.35;

/// Głośność mowy (RMS), do której podnosimy cichy mikrofon (ADR-0145).
const LEVEL: f32 = 0.05;
/// Największe wzmocnienie cichego mikrofonu.
const MAX_GAIN: f32 = 30.0;
/// Cichsze ramki to cisza: nie zmieniają zmierzonej głośności.
const SILENCE: f32 = 0.0012;
/// Ramka pomiaru głośności (64 ms).
const LEVEL_FRAME: usize = 1024;
/// Z ilu ostatnich ramek dźwięku (20 s) bierzemy głośność mowy. Krótsze okno po kilku
/// sekundach pauzy widziałoby sam szum i wzmacniało go na głośnym nagraniu.
const LEVEL_WINDOW: usize = 20 * 16_000 / LEVEL_FRAME;
/// Tyle pierwszych ramek (1 s) wyznacza głośność od razu.
const FIRST_FRAMES: usize = 16;
/// Ramka mowy jest co najmniej tyle razy głośniejsza od tła.
const ABOVE_FLOOR: f32 = 1.5;
/// Gdy najgłośniejsze ramki nie są tyle razy głośniejsze od tła, okno zawiera sam szum.
const STEADY: f32 = 2.0;
/// Od tylu ramek (2 s) wiadomo, czy dźwięk jest równomierny.
const STEADY_FRAMES: usize = 32;
/// Jaką część różnicy nadrabia jedna ramka: głośniej prawie od razu, ciszej w ok. 1 s.
const LOUDER: f32 = 0.25;
const QUIETER: f32 = LEVEL_FRAME as f32 / 16_000.0;

/// Wyrównanie głośności przed filtrem. Tylko wzmacnia; głośnego dźwięku nie zmienia.
struct Leveler {
    /// Głośność, do której dobrane jest wzmocnienie.
    level: f32,
    /// Głośność wszystkich ostatnich ramek, także ciszy i szumu.
    all: VecDeque<f32>,
    /// Głośność ostatnich ramek uznanych za mowę.
    recent: VecDeque<f32>,
    /// Wzmocnienie na początku i na końcu bieżącej ramki.
    from: f32,
    to: f32,
    energy: f32,
    /// Ile próbek bieżącej ramki już przeszło.
    filled: usize,
}

impl Default for Leveler {
    fn default() -> Self {
        Self {
            level: LEVEL,
            all: VecDeque::with_capacity(LEVEL_WINDOW),
            recent: VecDeque::with_capacity(LEVEL_WINDOW),
            from: 1.0,
            to: 1.0,
            energy: 0.0,
            filled: 0,
        }
    }
}

/// Dopisuje głośność do okna i oddaje całe okno posortowane rosnąco.
fn push_sorted(window: &mut VecDeque<f32>, loudness: f32) -> Vec<f32> {
    if window.len() == LEVEL_WINDOW {
        window.pop_front();
    }
    window.push_back(loudness);
    let mut sorted: Vec<f32> = window.iter().copied().collect();
    sorted.sort_unstable_by(f32::total_cmp);
    sorted
}

impl Leveler {
    fn process(&mut self, samples: &mut [f32]) {
        for sample in samples {
            self.energy += *sample * *sample;
            let gain = self.from + (self.to - self.from) * self.filled as f32 / LEVEL_FRAME as f32;
            if gain > 1.0 {
                // Po ciszy pierwsze głośne słowo dostaje jeszcze stare wzmocnienie.
                *sample = (*sample * gain).tanh();
            }
            self.filled += 1;
            if self.filled == LEVEL_FRAME {
                self.end_frame();
            }
        }
    }

    fn end_frame(&mut self) {
        let loudness = (self.energy / LEVEL_FRAME as f32).sqrt();
        // Równomierny szum w długiej przerwie nie jest mową: wzmocniony podniósłby próg
        // detekcji mowy i zgubił dalsze słowa (#956).
        let sorted = push_sorted(&mut self.all, loudness);
        let floor = sorted[sorted.len() / 10];
        let top = sorted[sorted.len() * 19 / 20];
        let steady = sorted.len() >= STEADY_FRAMES && top < floor * STEADY;
        if loudness > SILENCE && loudness > floor * ABOVE_FLOOR && !steady {
            let sorted = push_sorted(&mut self.recent, loudness);
            // Trzy czwarte ramek jest cichszych: pojedynczy huk nie zmienia tej głośności.
            let speech = sorted[sorted.len() * 3 / 4];
            self.level = if self.recent.len() < FIRST_FRAMES {
                // Pierwsze słowa mszy nie mogą czekać.
                speech
            } else if loudness > self.level {
                self.level + (loudness - self.level) * LOUDER
            } else {
                self.level + (speech - self.level) * QUIETER
            };
        }
        self.from = self.to;
        self.to = (LEVEL / self.level).clamp(1.0, MAX_GAIN);
        self.energy = 0.0;
        self.filled = 0;
    }
}

/// Widmo jednej ramki: na przemian część rzeczywista i urojona.
type Spectrum = [f32; BINS * 2];

/// Zamienia widmo ramki na widmo mowy.
trait SpectralModel: Send {
    fn run(&mut self, spectrum: &mut Spectrum) -> Result<(), String>;
    fn reset(&mut self);
    /// O ile ramek wynik jest spóźniony względem wejścia.
    fn lookahead(&self) -> usize {
        0
    }
}

/// Sieć DPDFNet z pamięcią między ramkami.
struct Dpdfnet {
    model: Arc<TypedRunnableModel>,
    initial: Tensor,
    state: Tensor,
}

impl Dpdfnet {
    fn load(path: &Path) -> TractResult<Self> {
        let onnx = tract_onnx::onnx();
        let proto = onnx.proto_model_for_path(path)?;
        let meta = |key: &str| {
            proto
                .metadata_props
                .iter()
                .find(|entry| entry.key == key)
                .map(|entry| entry.value.as_str())
                .with_context(|| format!("model filtra bez pola {key}"))
        };
        let numbers = |key: &str| -> TractResult<Vec<f32>> {
            meta(key)?
                .split(',')
                .map(|value| Ok(value.trim().parse()?))
                .collect()
        };
        let mut initial = numbers("erb_norm_init")?;
        initial.extend(numbers("spec_norm_init")?);
        let size: usize = meta("state_size")?.parse()?;
        ensure!(initial.len() <= size, "zły rozmiar stanu modelu filtra");
        initial.resize(size, 0.0);

        let model = onnx
            .model_for_path(path)?
            .with_input_fact(0, f32::fact([1, 1, BINS, 2]).into())?
            .with_input_fact(1, f32::fact([size]).into())?
            .into_optimized()?
            .into_runnable()?;
        let initial = Tensor::from_shape(&[size], &initial)?;
        Ok(Self {
            model,
            state: initial.clone(),
            initial,
        })
    }
}

impl SpectralModel for Dpdfnet {
    fn run(&mut self, spectrum: &mut Spectrum) -> Result<(), String> {
        // Po błędzie stan jest pusty; wywołujący robi wtedy `reset`.
        let state = std::mem::take(&mut self.state);
        let step = || -> TractResult<()> {
            let input = Tensor::from_shape(&[1, 1, BINS, 2], spectrum.as_slice())?;
            let outputs = self.model.run(tvec!(input.into(), state.into()))?;
            let speech = outputs[0].to_plain_array_view::<f32>()?;
            let speech = speech.as_slice().context("nieciągły wynik modelu filtra")?;
            ensure!(
                speech.len() == spectrum.len(),
                "zły rozmiar wyniku modelu filtra"
            );
            spectrum.copy_from_slice(speech);
            self.state = outputs[1].clone().into_tensor();
            Ok(())
        };
        step().map_err(|error| error.to_string())
    }

    fn reset(&mut self) {
        self.state = self.initial.clone();
    }

    /// Zmierzone na `dpdfnet4.onnx`: największa zgodność wyniku z wejściem wypada po 4 ramkach.
    fn lookahead(&self) -> usize {
        4
    }
}

/// Filtr szumu dla strumienia 16 kHz mono; liczba próbek na wejściu i wyjściu jest równa.
pub struct Denoiser {
    model: Box<dyn SpectralModel>,
    window: [f32; WINDOW],
    cos: [f32; WINDOW],
    sin: [f32; WINDOW],
    input: VecDeque<f32>,
    overlap: [f32; WINDOW],
    output: VecDeque<f32>,
    /// Udział oryginału dla każdej próbki `output`; zero tam, gdzie model zawiódł.
    shares: VecDeque<f32>,
    /// Błąd modelu trafia do logu raz, a nie co 10 ms.
    failure_logged: bool,
}

impl Denoiser {
    /// Wczytuje model `dpdfnet4.onnx` (ok. 0,4 s).
    pub fn load(path: &Path) -> Result<Self, String> {
        let model = Dpdfnet::load(path)
            .map_err(|error| format!("Nie można wczytać filtra szumu: {error}"))?;
        Ok(Self::with_model(Box::new(model)))
    }

    /// Przepuszczający filtr bez sieci ONNX (testy wyrównania głośności i detekcji mowy).
    #[doc(hidden)]
    pub fn pass_through() -> Self {
        struct Identity;
        impl SpectralModel for Identity {
            fn run(&mut self, _spectrum: &mut Spectrum) -> Result<(), String> {
                Ok(())
            }
            fn reset(&mut self) {}
        }
        Self::with_model(Box::new(Identity))
    }

    fn with_model(model: Box<dyn SpectralModel>) -> Self {
        let angle = |index: usize| TAU * index as f32 / WINDOW as f32;
        Self {
            model,
            window: std::array::from_fn(|index| {
                let slope = (FRAC_PI_2 * (index as f32 + 0.5) / HOP as f32).sin();
                (FRAC_PI_2 * slope * slope).sin()
            }),
            cos: std::array::from_fn(|index| angle(index).cos()),
            sin: std::array::from_fn(|index| angle(index).sin()),
            input: VecDeque::new(),
            overlap: [0.0; WINDOW],
            output: VecDeque::from(vec![0.0; DELAY]),
            shares: VecDeque::from(vec![ORIGINAL; DELAY]),
            failure_logged: false,
        }
    }

    /// O ile próbek wynik jest spóźniony względem wejścia.
    fn delay(&self) -> usize {
        DELAY + self.model.lookahead() * HOP
    }

    fn process_window(&mut self) {
        let frame: [f32; WINDOW] =
            std::array::from_fn(|index| self.input[index] * self.window[index]);
        let mut spectrum: Spectrum = [0.0; BINS * 2];
        // Zwykłe DFT zamiast FFT: 5% czasu filtra, bez kolejnej zależności.
        for (bin, value) in spectrum.as_chunks_mut::<2>().0.iter_mut().enumerate() {
            for (index, sample) in frame.iter().enumerate() {
                let phase = bin * index % WINDOW;
                value[0] += sample * self.cos[phase];
                value[1] -= sample * self.sin[phase];
            }
        }
        // Po błędzie modelu mowa idzie dalej bez filtra, zamiast zniknąć.
        let mut speech = spectrum;
        let result = self.model.run(&mut speech);
        // Mowa bez filtra wychodzi też bez opóźnienia sieci: domieszka dałaby echo.
        let share = if result.is_ok() { ORIGINAL } else { 0.0 };
        self.shares.extend([share; HOP]);
        if let Err(error) = result {
            if !self.failure_logged {
                eprintln!("filtr szumu nie działa, mowa idzie bez filtra: {error}");
                self.failure_logged = true;
            }
            speech = spectrum;
            self.model.reset();
        }
        for index in 0..WINDOW {
            let sign = if index % 2 == 0 { 1.0 } else { -1.0 };
            let mut sample = speech[0] + sign * speech[(BINS - 1) * 2];
            for bin in 1..BINS - 1 {
                let phase = bin * index % WINDOW;
                sample += 2.0
                    * (speech[bin * 2] * self.cos[phase] - speech[bin * 2 + 1] * self.sin[phase]);
            }
            self.overlap[index] += sample / WINDOW as f32 * self.window[index];
        }
        self.output.extend(&self.overlap[..HOP]);
        self.overlap.copy_within(HOP.., 0);
        self.overlap[HOP..].fill(0.0);
        self.input.drain(..HOP);
    }

    /// Filtruje próbki w miejscu i podaje dla każdej udział oryginału do domieszania.
    fn filter(&mut self, samples: &mut [f32]) -> Vec<f32> {
        self.input.extend(samples.iter());
        while self.input.len() >= WINDOW {
            self.process_window();
        }
        // Zapas DELAY pokrywa najdłuższe czekanie na pełne okno.
        samples
            .iter_mut()
            .map(|sample| {
                *sample = self.output.pop_front().unwrap_or_default();
                self.shares.pop_front().unwrap_or_default()
            })
            .collect()
    }
}

impl Preprocessor for Denoiser {
    fn process(&mut self, samples: &mut [f32]) {
        self.filter(samples);
    }

    fn reset(&mut self) {
        self.model.reset();
        self.input.clear();
        self.overlap.fill(0.0);
        self.output = VecDeque::from(vec![0.0; DELAY]);
        self.shares = VecDeque::from(vec![ORIGINAL; DELAY]);
    }
}

/// Źródło dźwięku z filtrem szumu. Wskaźnik poziomu widzi dźwięk sprzed filtra.
pub struct DenoisedSource {
    inner: Box<dyn PcmSource>,
    filter: Denoiser,
    /// Oryginał czekający, aż filtr odda mowę z tej samej chwili.
    original: VecDeque<f32>,
    leveler: Leveler,
}

impl DenoisedSource {
    /// Dokłada filtr do źródła.
    pub fn new(inner: Box<dyn PcmSource>, filter: Denoiser) -> Self {
        let original = VecDeque::from(vec![0.0; filter.delay()]);
        Self {
            inner,
            filter,
            original,
            leveler: Leveler::default(),
        }
    }
}

impl PcmSource for DenoisedSource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        self.inner.read(max)
    }

    fn error(&self) -> Option<String> {
        self.inner.error()
    }

    fn can_reopen(&self) -> bool {
        self.inner.can_reopen()
    }

    fn reopen(&mut self) -> Reopen {
        let result = self.inner.reopen();
        if result == Reopen::Opened {
            // Ogon dźwięku sprzed utraty czeka jeszcze w filtrze.
            self.filter.reset();
            self.original = VecDeque::from(vec![0.0; self.filter.delay()]);
        }
        result
    }

    fn clean(&mut self, samples: &mut [f32]) -> Option<Vec<f32>> {
        self.leveler.process(samples);
        self.original.extend(samples.iter());
        let shares = self.filter.filter(samples);
        let voice = samples.to_vec();
        for (sample, share) in samples.iter_mut().zip(shares) {
            let original = self.original.pop_front().unwrap_or_default();
            *sample += share * (original - *sample);
        }
        Some(voice)
    }
}

/// Źródło dźwięku z samym wyrównaniem głośności (bez filtra szumu), dla trybu online (#899).
///
/// Wskaźnik poziomu i zapis surowego audio widzą dźwięk sprzed wzmocnienia (`watch.observe`),
/// a `clean()` podnosi cichy mikrofon do docelowego RMS (`0,05`) bez ruszania głośnej mowy i ciszy.
pub struct LeveledSource {
    inner: Box<dyn PcmSource>,
    leveler: Leveler,
}

impl LeveledSource {
    /// Dokłada wyrównanie głośności do źródła.
    pub fn new(inner: Box<dyn PcmSource>) -> Self {
        Self {
            inner,
            leveler: Leveler::default(),
        }
    }
}

impl PcmSource for LeveledSource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        self.inner.read(max)
    }

    fn error(&self) -> Option<String> {
        self.inner.error()
    }

    fn can_reopen(&self) -> bool {
        self.inner.can_reopen()
    }

    fn reopen(&mut self) -> Reopen {
        self.inner.reopen()
    }

    fn clean(&mut self, samples: &mut [f32]) -> Option<Vec<f32>> {
        self.leveler.process(samples);
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chunking::{FRAME_SAMPLES, Vad, VadOptions};
    use crate::openrouter_speech::vad_options;

    fn levelled(input: &[f32], block: usize) -> Vec<f32> {
        let mut leveler = Leveler::default();
        let mut output = input.to_vec();
        output
            .chunks_mut(block)
            .for_each(|chunk| leveler.process(chunk));
        output
    }

    fn rms(samples: &[f32]) -> f32 {
        (samples.iter().map(|sample| sample * sample).sum::<f32>() / samples.len() as f32).sqrt()
    }

    /// Ton z cichą ostatnią ćwiartką każdej sekundy: mowa ma przerwy, a ciągły ton to szum.
    fn tone_with_pauses(length: usize) -> Vec<f32> {
        let mut sound = tone(length);
        for second in sound.chunks_mut(16_000) {
            second
                .iter_mut()
                .skip(12_000)
                .for_each(|sample| *sample *= 0.1);
        }
        sound
    }

    /// Równomierny szum o podanej głośności; powtarzalny generator zamiast nowej zależności.
    fn hiss(level: f32, seconds: usize) -> Vec<f32> {
        let mut state = 1_u32;
        (0..seconds * 16_000)
            .map(|_| {
                state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let uniform = (state >> 8) as f32 / (1 << 23) as f32 - 1.0;
                uniform * 3.0_f32.sqrt() * level
            })
            .collect()
    }

    /// Mowa: sylaby różnej głośności po 0,2 s, po każdych 3 s pauza 0,6 s, w tle szum.
    fn syllables(level: f32, noise: f32, seconds: usize) -> Vec<f32> {
        const SYLLABLE: usize = 3200;
        const LOUDNESS: [f32; 5] = [1.0, 0.5, 1.4, 0.7, 1.2];
        let voice = tone(seconds * 16_000);
        let gain = level / rms(&voice);
        voice
            .iter()
            .zip(hiss(noise, seconds))
            .enumerate()
            .map(|(index, (sample, noise))| {
                let syllable = index / SYLLABLE;
                let loudness = if syllable % 18 < 15 {
                    LOUDNESS[syllable % LOUDNESS.len()]
                } else {
                    0.0
                };
                sample * gain * loudness + noise
            })
            .collect()
    }

    /// Ile próbek mowy po `start` oddaje detekcja mowy.
    fn detected_after(sound: &[f32], start: usize, options: VadOptions) -> usize {
        let mut vad = Vad::new(options);
        let (before, after) = sound.split_at(start / FRAME_SAMPLES * FRAME_SAMPLES);
        for frame in before.chunks(FRAME_SAMPLES) {
            vad.push_frame(frame);
        }
        let mut segments = Vec::new();
        for frame in after.chunks(FRAME_SAMPLES) {
            segments.extend(vad.push_frame(frame));
        }
        segments.extend(vad.flush());
        segments.iter().map(Vec::len).sum()
    }

    /// Mowa, przerwa z samym szumem i ta sama mowa: (wykryta po przerwie, wykryta bez wzmocnienia).
    fn detected_after_a_pause(level: f32, pause: usize, options: VadOptions) -> (usize, usize) {
        const NOISE: f32 = 0.002;
        let speech = syllables(level, NOISE, 30);
        let mut input = speech.clone();
        input.extend(hiss(NOISE, pause));
        let start = input.len();
        input.extend(speech);
        let expected = detected_after(&input, start, options);
        assert!(expected > 20 * 16_000, "{expected}");
        (
            detected_after(&levelled(&input, 512), start, options),
            expected,
        )
    }

    #[test]
    fn speech_after_a_long_noisy_pause_is_still_detected() {
        for options in [VadOptions::default(), vad_options()] {
            for pause in [20, 30, 60] {
                let (detected, expected) = detected_after_a_pause(0.05, pause, options);
                assert!(
                    detected.abs_diff(expected) * 50 <= expected,
                    "{pause} s: {detected} zamiast {expected}"
                );
            }
        }
    }

    #[test]
    fn quiet_speech_close_to_the_noise_is_not_lost() {
        for options in [VadOptions::default(), vad_options()] {
            for (level, noise) in [(0.01, 0.003), (0.006, 0.002), (0.01, 0.004)] {
                let mut input = hiss(noise, 5);
                let start = input.len();
                input.extend(syllables(level, noise, 60));
                let detected = detected_after(&levelled(&input, 512), start, options);
                assert!(
                    detected > 15 * 16_000,
                    "{level}/{noise}: {} s z 60 s",
                    detected / 16_000
                );
            }
        }
    }

    #[test]
    fn a_short_pause_changes_nothing() {
        for options in [VadOptions::default(), vad_options()] {
            let (detected, expected) = detected_after_a_pause(0.08, 8, options);
            assert_eq!(detected, expected);
        }
    }

    #[test]
    fn quiet_speech_is_raised_before_and_after_a_long_noisy_pause() {
        let loud_part = |sound: &[f32]| rms(&sound[..48_000]);
        for (level, noise) in [(0.01, 0.0015), (0.005, 0.0006), (0.003, 0.0004)] {
            let speech = syllables(level, noise, 36);
            let mut input = speech.clone();
            input.extend(hiss(noise, 60));
            let second = input.len();
            input.extend(speech);
            let raised = levelled(&input, 512);
            // Początek dziewiątej frazy, po 28,8 s mowy.
            for start in [460_800, second, second + 460_800] {
                let loudness = loud_part(&raised[start..]);
                assert!(
                    (0.6 * LEVEL..1.4 * LEVEL).contains(&loudness),
                    "{level}, {start}: {loudness}"
                );
            }
        }
    }

    #[test]
    fn a_quiet_microphone_is_raised_and_a_loud_one_is_left_alone() {
        let loud: Vec<f32> = tone_with_pauses(40 * 16_000);
        assert!(rms(&loud) > LEVEL);
        assert_eq!(levelled(&loud, 512), loud);

        let gain = 0.004 / rms(&loud);
        let quiet: Vec<f32> = loud.iter().map(|sample| sample * gain).collect();
        let raised = levelled(&quiet, 512);
        for second in [1, 39] {
            let loudness = rms(&raised[second * 16_000..(second + 1) * 16_000]);
            assert!((0.8 * LEVEL..1.2 * LEVEL).contains(&loudness), "{loudness}");
        }
    }

    #[test]
    fn a_pause_in_a_loud_recording_does_not_raise_its_noise() {
        let speech = tone(20 * 16_000);
        let noise = tone(10 * 16_000).into_iter().map(|sample| sample * 0.02);
        assert!(rms(&noise.clone().collect::<Vec<_>>()) > SILENCE);
        let input: Vec<f32> = speech
            .iter()
            .copied()
            .chain(noise)
            .chain(speech.clone())
            .collect();
        assert_eq!(levelled(&input, 512), input);
    }

    #[test]
    fn a_quiet_microphone_is_heard_again_soon_after_a_loud_sound() {
        let scaled = |level: f32, seconds: f32| -> Vec<f32> {
            let tone = tone_with_pauses((seconds * 16_000.0) as usize);
            let gain = level / rms(&tone);
            tone.iter().map(|sample| sample * gain).collect()
        };
        // (głośny dźwięk, ile trwa, po ilu sekundach mowa ma być znów wyraźna)
        // Po długim głośnym dźwięku mowa czeka, aż okno pozna nowe, cichsze tło (#956).
        for (loud, seconds, wait) in [(0.1, 0.3, 5), (0.3, 1.0, 7), (0.05, 120.0, 32)] {
            let mut input = scaled(0.004, 20.0);
            input.extend(scaled(loud, seconds));
            let after = input.len() + wait * 16_000;
            input.extend(scaled(0.004, 34.0));
            let loudness = rms(&levelled(&input, 512)[after..after + 16_000]);
            assert!(loudness > 0.7 * LEVEL, "{loud}, {seconds} s: {loudness}");
        }
    }

    #[test]
    fn silence_is_not_raised_and_block_size_does_not_matter() {
        let hiss: Vec<f32> = tone(30 * 16_000)
            .iter()
            .map(|sample| sample * 0.001)
            .collect();
        assert!(rms(&hiss) < SILENCE);
        assert_eq!(levelled(&hiss, 512), hiss);

        let quiet: Vec<f32> = tone(5 * 16_000)
            .iter()
            .map(|sample| sample * 0.02)
            .collect();
        assert_eq!(levelled(&quiet, 100), levelled(&quiet, 4096));
    }

    /// Model, który nic nie zmienia, wycisza wszystko, zwraca błąd, ścisza o połowę albo
    /// oddaje dźwięk sprzed [`LATE`] ramek.
    enum Fake {
        Pass,
        Mute,
        Fail,
        /// Zawodzi tylko w ramce o tym numerze.
        Stumble(usize),
        Half,
        Late(VecDeque<Spectrum>),
    }

    const LATE: usize = 4;

    impl SpectralModel for Fake {
        fn run(&mut self, spectrum: &mut Spectrum) -> Result<(), String> {
            match self {
                Self::Pass => Ok(()),
                Self::Mute => {
                    spectrum.fill(0.0);
                    Ok(())
                }
                Self::Fail => {
                    spectrum.fill(f32::NAN);
                    Err("błąd".to_string())
                }
                Self::Stumble(left) => {
                    *left = left.wrapping_sub(1);
                    if *left == usize::MAX {
                        Err("błąd".to_string())
                    } else {
                        Ok(())
                    }
                }
                Self::Half => {
                    spectrum.iter_mut().for_each(|value| *value *= 0.5);
                    Ok(())
                }
                Self::Late(earlier) => {
                    earlier.push_back(*spectrum);
                    *spectrum = if earlier.len() > LATE {
                        earlier.pop_front().unwrap()
                    } else {
                        [0.0; BINS * 2]
                    };
                    Ok(())
                }
            }
        }

        fn reset(&mut self) {}

        fn lookahead(&self) -> usize {
            match self {
                Self::Late(_) | Self::Fail | Self::Stumble(_) => LATE,
                _ => 0,
            }
        }
    }

    fn tone(length: usize) -> Vec<f32> {
        (0..length)
            .map(|index| 0.4 * (index as f32 * 0.17).sin() + 0.1 * (index as f32 * 1.3).cos())
            .collect()
    }

    fn filtered(model: Fake, input: &[f32], chunk: usize) -> Vec<f32> {
        let mut filter = Denoiser::with_model(Box::new(model));
        let mut output = input.to_vec();
        for part in output.chunks_mut(chunk) {
            filter.process(part);
        }
        output
    }

    struct Silent;

    impl PcmSource for Silent {
        fn read(&mut self, _max: usize) -> Vec<f32> {
            Vec::new()
        }

        fn error(&self) -> Option<String> {
            None
        }
    }

    /// Dźwięk do rozpoznawania i sam głos.
    fn cleaned(model: Fake, input: &[f32]) -> (Vec<f32>, Vec<f32>) {
        let filter = Denoiser::with_model(Box::new(model));
        let mut source = DenoisedSource::new(Box::new(Silent), filter);
        let mut output = input.to_vec();
        let voice = output
            .chunks_mut(300)
            .flat_map(|part| source.clean(part).unwrap())
            .collect();
        (output, voice)
    }

    fn assert_copy(input: &[f32], output: &[f32], delay: usize, gain: f32) {
        for index in WINDOW..input.len() - delay {
            let difference = (output[index + delay] - gain * input[index]).abs();
            assert!(difference < 1e-4, "próbka {index}: {difference}");
        }
    }

    #[test]
    fn recognition_gets_a_share_of_the_original_and_detection_only_the_voice() {
        let input = tone(5000);
        let (output, voice) = cleaned(Fake::Half, &input);
        assert_copy(&input, &voice, DELAY, 0.5);
        assert_copy(&input, &output, DELAY, 0.5 + 0.5 * ORIGINAL);
    }

    /// Mutacja: bez czyszczenia filtra ogon sprzed utraty mikrofonu brzmi po jego powrocie.
    #[test]
    fn a_reopened_microphone_starts_without_the_old_sound() {
        struct Returned;
        impl PcmSource for Returned {
            fn read(&mut self, _max: usize) -> Vec<f32> {
                Vec::new()
            }
            fn error(&self) -> Option<String> {
                None
            }
            fn reopen(&mut self) -> Reopen {
                Reopen::Opened
            }
        }
        let filter = Denoiser::with_model(Box::new(Fake::Half));
        let mut source = DenoisedSource::new(Box::new(Returned), filter);
        source.clean(&mut tone(5000));
        assert_eq!(source.reopen(), Reopen::Opened);
        let mut silence = vec![0.0; 2000];
        source.clean(&mut silence);
        assert!(silence.iter().all(|sample| *sample == 0.0));
    }

    #[test]
    fn the_original_waits_for_the_network() {
        // Dwa głosy przesunięte o 40 ms dałyby echo zamiast tego samego dźwięku.
        let input = tone(6000);
        let (output, _) = cleaned(Fake::Late(VecDeque::new()), &input);
        assert_copy(&input, &output, DELAY + LATE * HOP, 1.0);
    }

    #[test]
    fn without_the_filter_the_original_is_not_added_twice() {
        let input = tone(5000);
        let (output, voice) = cleaned(Fake::Fail, &input);
        assert_eq!(output, voice);
        assert_copy(&input, &output, DELAY, 1.0);
    }

    #[test]
    fn one_failed_frame_loses_only_its_own_share() {
        let input = tone(6000);
        let (output, voice) = cleaned(Fake::Stumble(20), &input);
        let unmixed: Vec<usize> = (1500..input.len())
            .filter(|&index| output[index] == voice[index])
            .collect();
        let start = DELAY + 20 * HOP;
        assert_eq!(unmixed, (start..start + HOP).collect::<Vec<_>>());
    }

    fn assert_delayed_copy(input: &[f32], output: &[f32]) {
        // Pierwsza połowa pierwszego okna nie ma z czym się zsumować.
        for index in HOP..input.len() - DELAY {
            let difference = (output[index + DELAY] - input[index]).abs();
            assert!(difference < 1e-4, "próbka {index}: {difference}");
        }
    }

    #[test]
    fn unchanged_spectrum_returns_the_same_sound_after_a_fixed_delay() {
        let input = tone(5000);
        for chunk in [1, 7, 160, 333, 1024, 5000] {
            assert_delayed_copy(&input, &filtered(Fake::Pass, &input, chunk));
        }
    }

    #[test]
    fn muted_spectrum_gives_silence() {
        assert!(
            filtered(Fake::Mute, &tone(3000), 256)
                .iter()
                .all(|sample| *sample == 0.0)
        );
    }

    #[test]
    fn failing_model_lets_the_speech_through() {
        let input = tone(3000);
        assert_delayed_copy(&input, &filtered(Fake::Fail, &input, 256));
    }

    #[test]
    fn reset_forgets_earlier_sound() {
        let mut filter = Denoiser::with_model(Box::new(Fake::Pass));
        filter.process(&mut tone(1000));
        filter.reset();
        let mut quiet = vec![0.0; 1000];
        filter.process(&mut quiet);
        assert!(quiet.iter().all(|sample| *sample == 0.0));
    }

    #[test]
    fn missing_model_file_is_a_readable_error() {
        let error = Denoiser::load(Path::new("nie-ma-takiego-pliku.onnx"))
            .err()
            .unwrap();
        assert!(
            error.starts_with("Nie można wczytać filtra szumu"),
            "{error}"
        );
    }

    #[test]
    fn leveled_source_raises_quiet_speech_and_keeps_loud_and_silence_unchanged() {
        let loud = tone_with_pauses(40 * 16_000);
        let mut loud_src = LeveledSource::new(Box::new(Silent));
        let mut loud_buf = loud.clone();
        assert!(loud_src.clean(&mut loud_buf).is_none());
        assert_eq!(loud_buf, loud);

        let quiet_gain = 0.004 / rms(&loud);
        let mut quiet_buf: Vec<f32> = loud.iter().map(|sample| sample * quiet_gain).collect();
        let mut quiet_src = LeveledSource::new(Box::new(Silent));
        for chunk in quiet_buf.chunks_mut(512) {
            assert!(quiet_src.clean(chunk).is_none());
        }
        let end_rms = rms(&quiet_buf[39 * 16_000..40 * 16_000]);
        assert!((0.8 * LEVEL..1.2 * LEVEL).contains(&end_rms), "{end_rms}");

        let hiss: Vec<f32> = loud.iter().map(|sample| sample * 0.001).collect();
        assert!(rms(&hiss) < SILENCE);
        let mut hiss_buf = hiss.clone();
        let mut hiss_src = LeveledSource::new(Box::new(Silent));
        assert!(hiss_src.clean(&mut hiss_buf).is_none());
        assert_eq!(hiss_buf, hiss);
    }
}
