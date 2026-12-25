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

use crate::live::PcmSource;
use crate::preprocess::Preprocessor;

const WINDOW: usize = 320;
const HOP: usize = WINDOW / 2;
const BINS: usize = WINDOW / 2 + 1;
/// Stałe opóźnienie filtra w próbkach 16 kHz (20 ms).
pub const DELAY: usize = WINDOW;

/// Widmo jednej ramki: na przemian część rzeczywista i urojona.
type Spectrum = [f32; BINS * 2];

/// Zamienia widmo ramki na widmo mowy.
trait SpectralModel: Send {
    fn run(&mut self, spectrum: &mut Spectrum) -> Result<(), String>;
    fn reset(&mut self);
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
            failure_logged: false,
        }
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
        if let Err(error) = self.model.run(&mut speech) {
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
}

impl Preprocessor for Denoiser {
    fn process(&mut self, samples: &mut [f32]) {
        self.input.extend(samples.iter());
        while self.input.len() >= WINDOW {
            self.process_window();
        }
        for sample in samples {
            // Zapas DELAY pokrywa najdłuższe czekanie na pełne okno.
            *sample = self.output.pop_front().unwrap_or_default();
        }
    }

    fn reset(&mut self) {
        self.model.reset();
        self.input.clear();
        self.overlap.fill(0.0);
        self.output = VecDeque::from(vec![0.0; DELAY]);
    }
}

/// Źródło dźwięku z filtrem szumu. Wskaźnik poziomu widzi dźwięk sprzed filtra.
pub struct DenoisedSource {
    inner: Box<dyn PcmSource>,
    filter: Denoiser,
}

impl DenoisedSource {
    /// Dokłada filtr do źródła.
    pub fn new(inner: Box<dyn PcmSource>, filter: Denoiser) -> Self {
        Self { inner, filter }
    }
}

impl PcmSource for DenoisedSource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        self.inner.read(max)
    }

    fn error(&self) -> Option<String> {
        self.inner.error()
    }

    fn clean(&mut self, samples: &mut [f32]) {
        self.filter.process(samples);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Model, który nic nie zmienia, wycisza wszystko albo zwraca błąd.
    enum Fake {
        Pass,
        Mute,
        Fail,
    }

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
            }
        }

        fn reset(&mut self) {}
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
}
