//! Głos Supertonic 3 liczony na procesorze (ADR-0134).
//!
//! Zastępuje Chatterbox na komputerze bez karty graficznej albo z za małą kartą.
//! Cztery sieci ONNX działają w procesie nadawcy: długość mowy, kodowanie tekstu,
//! odszumianie w kilku krokach i zamiana na dźwięk.

use std::f32::consts::TAU;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::Value;
use tract_onnx::prelude::*;
use tract_onnx::tract_core::dims;
use tract_onnx::tract_core::internal::{TractErrorContext, ensure};
use tract_onnx::tract_core::tract_linalg::multithread::{Executor, multithread_tract_scope};
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use crate::google_adapters::to_output_rate;
use crate::pipeline::{EngineError, Tts};
use crate::wav::Mono;

/// Pliki głosu względem katalogu modeli.
const DURATION: &str = "onnx/duration_predictor.onnx";
const TEXT: &str = "onnx/text_encoder.onnx";
const ESTIMATOR: &str = "onnx/vector_estimator.onnx";
const VOCODER: &str = "onnx/vocoder.onnx";
const CHARACTERS: &str = "onnx/unicode_indexer.json";
const VOICE: &str = "voice_styles/M1.json";

const SAMPLE_RATE: u32 = 44_100;
/// Próbki dźwięku na jedną ramkę modelu.
const FRAME: usize = 512 * 6;
const CHANNELS: usize = 144;
/// Biblioteka nie liczy tych sieci przy zmiennej długości tekstu, więc jest stała.
const TEXT_LENGTH: usize = 200;
/// Najdłuższy kawałek tekstu; reszta miejsca to znaczniki języka i rozłożone litery („ó" to dwa znaki).
const MAX_CHUNK: usize = 180;
/// Kroki rysowania dźwięku przy pełnej jakości.
const FULL_STEPS: usize = 8;
/// Najmniej kroków, przy których głos brzmi dobrze: 4 właściciel ocenił jako słabe, 3 jako złe.
const FEWEST_STEPS: usize = 5;
/// Od tylu rdzeni fizycznych komputer nadąża z pełną jakością; kosztuje ona 0,4–0,8 s (ADR-0162).
const CORES_FOR_FULL_QUALITY: usize = 6;
/// Krótsza przerwa od poprzedniego zdania znaczy, że to zdanie już czekało na głos.
const QUEUED_WITHIN: Duration = Duration::from_millis(100);
const SPEED: f32 = 1.05;

type Model = Arc<TypedRunnableModel>;

/// Sieć z nazwami wejść w kolejności, w jakiej je przyjmuje.
struct Network {
    model: Model,
    inputs: Vec<String>,
}

impl Network {
    fn load(path: &Path) -> TractResult<Self> {
        // Zapisane w pliku kształty pośrednie mają zmienny rozmiar paczki i kłócą się z naszym.
        let mut model = tract_onnx::onnx()
            .with_ignore_value_info(true)
            .model_for_path(path)?;
        let frames = model.symbols.sym("frames");
        let mut inputs = Vec::new();
        for (index, outlet) in model.input_outlets()?.to_vec().iter().enumerate() {
            let name = model.node(outlet.node).name.clone();
            let fact: InferenceFact = match name.as_str() {
                "text_ids" => i64::fact([1, TEXT_LENGTH]).into(),
                "text_mask" => f32::fact([1, 1, TEXT_LENGTH]).into(),
                "text_emb" => f32::fact([1, 256, TEXT_LENGTH]).into(),
                "style_ttl" => f32::fact([1, 50, 256]).into(),
                "style_dp" => f32::fact([1, 8, 16]).into(),
                "noisy_latent" | "latent" => f32::fact(dims!(1, CHANNELS, frames.clone())).into(),
                "latent_mask" => f32::fact(dims!(1, 1, frames.clone())).into(),
                "current_step" | "total_step" => f32::fact([1]).into(),
                other => tract_onnx::tract_core::internal::bail!(
                    "nieznane wejście modelu głosu: {other}"
                ),
            };
            model.set_input_fact(index, fact)?;
            inputs.push(name);
        }
        // Zapisany kształt wyjścia też ma zmienny rozmiar paczki.
        model.set_output_fact(0, Default::default())?;
        Ok(Self {
            model: model.into_optimized()?.into_runnable()?,
            inputs,
        })
    }

    fn run(&self, values: &[(&str, &Tensor)]) -> TractResult<Tensor> {
        let inputs = self
            .inputs
            .iter()
            .map(|name| {
                values
                    .iter()
                    .find(|(key, _)| key == name)
                    .map(|(_, value)| (*value).clone().into())
                    .with_context(|| format!("brak wejścia {name}"))
            })
            .collect::<TractResult<TVec<TValue>>>()?;
        Ok(self.model.run(inputs)?.swap_remove(0).into_tensor())
    }
}

/// Synteza mowy Supertonic.
pub struct Supertonic {
    duration: Network,
    text: Network,
    estimator: Network,
    vocoder: Network,
    characters: Vec<i64>,
    style_text: Tensor,
    style_duration: Tensor,
    threads: Executor,
    full_quality: bool,
    /// Koniec poprzedniego zdania.
    finished: Option<Instant>,
}

impl Supertonic {
    /// Wczytuje sieci i głos z katalogu modeli.
    pub fn load(models: &Path) -> Result<Self, String> {
        Self::try_load(models).map_err(|error| format!("głos Supertonic: {error:#}"))
    }

    fn try_load(models: &Path) -> TractResult<Self> {
        let json = |file: &str| -> TractResult<Value> {
            Ok(serde_json::from_slice(&std::fs::read(models.join(file))?)?)
        };
        let voice = json(VOICE)?;
        let style = |key: &str, shape: &[usize]| {
            let mut numbers = Vec::new();
            flatten(&voice[key]["data"], &mut numbers);
            Tensor::from_shape(shape, &numbers)
        };
        // Powyżej 8 wątków zysk jest znikomy, tak jak w `whisper_server_args`.
        let threads = crate::local_adapters::cpu_threads();
        Ok(Self {
            duration: Network::load(&models.join(DURATION))?,
            text: Network::load(&models.join(TEXT))?,
            estimator: Network::load(&models.join(ESTIMATOR))?,
            vocoder: Network::load(&models.join(VOCODER))?,
            characters: serde_json::from_value(json(CHARACTERS)?)?,
            style_text: style("style_ttl", &[1, 50, 256])?,
            style_duration: style("style_dp", &[1, 8, 16])?,
            threads: Executor::multithread_with_name(threads, "voice"),
            full_quality: full_quality(crate::local_adapters::physical_cores()),
            finished: None,
        })
    }

    fn speak(&self, text: &str, lang: &str, steps: usize) -> TractResult<Vec<f32>> {
        let mut ids = character_ids(&format!("<{lang}>{text}</{lang}>"), &self.characters);
        ensure!(ids.len() <= TEXT_LENGTH, "za długi tekst dla modelu głosu");
        let mut mask = vec![1.0_f32; ids.len()];
        ids.resize(TEXT_LENGTH, 0);
        mask.resize(TEXT_LENGTH, 0.0);
        let ids = Tensor::from_shape(&[1, TEXT_LENGTH], &ids)?;
        let mask = Tensor::from_shape(&[1, 1, TEXT_LENGTH], &mask)?;

        let seconds = self.duration.run(&[
            ("text_ids", &ids),
            ("style_dp", &self.style_duration),
            ("text_mask", &mask),
        ])?;
        let seconds = *seconds
            .to_plain_array_view::<f32>()?
            .iter()
            .next()
            .context("model głosu nie podał długości")?
            / SPEED;
        ensure!(
            seconds.is_finite() && (0.0..60.0).contains(&seconds),
            "zła długość mowy: {seconds} s"
        );
        let samples = (seconds * SAMPLE_RATE as f32) as usize;
        let frames = samples.div_ceil(FRAME).max(1);

        let encoded = self.text.run(&[
            ("text_ids", &ids),
            ("style_ttl", &self.style_text),
            ("text_mask", &mask),
        ])?;
        let mut latent = Tensor::from_shape(&[1, CHANNELS, frames], &noise(CHANNELS * frames))?;
        let latent_mask = Tensor::from_shape(&[1, 1, frames], &vec![1.0_f32; frames])?;
        let total = Tensor::from_shape(&[1], &[steps as f32])?;
        for step in 0..steps {
            let current = Tensor::from_shape(&[1], &[step as f32])?;
            latent = self.estimator.run(&[
                ("noisy_latent", &latent),
                ("text_emb", &encoded),
                ("style_ttl", &self.style_text),
                ("text_mask", &mask),
                ("latent_mask", &latent_mask),
                ("current_step", &current),
                ("total_step", &total),
            ])?;
        }
        let audio = self.vocoder.run(&[("latent", &latent)])?;
        let audio = audio.to_plain_array_view::<f32>()?;
        Ok(audio.iter().take(samples).copied().collect())
    }
}

/// Czy głos ma pełną jakość; nieznana liczba rdzeni to słaby komputer.
fn full_quality(cores: Option<usize>) -> bool {
    cores.is_some_and(|cores| cores >= CORES_FOR_FULL_QUALITY)
}

/// Kroki zdania. Gdy czekało w kolejce, pełna jakość powiększyłaby zaległość.
fn steps_for(full_quality: bool, idle: Option<Duration>) -> usize {
    let queued = idle.is_some_and(|idle| idle < QUEUED_WITHIN);
    if full_quality && !queued {
        FULL_STEPS
    } else {
        FEWEST_STEPS
    }
}

impl Tts for Supertonic {
    fn synthesize(&mut self, text: &str, lang: &str) -> Result<Vec<f32>, EngineError> {
        let steps = steps_for(self.full_quality, self.finished.map(|at| at.elapsed()));
        let mut speech = Vec::new();
        for chunk in chunks(&clean(text)) {
            let audio =
                multithread_tract_scope(self.threads.clone(), || self.speak(chunk, lang, steps))
                    .map_err(|error| EngineError::Failed(format!("głos Supertonic: {error:#}")))?;
            speech.extend(audio);
        }
        self.finished = Some(Instant::now());
        to_output_rate(Mono {
            sample_rate: SAMPLE_RATE,
            samples: speech,
        })
    }
}

/// Zbiera liczby z zagnieżdżonych tablic JSON.
fn flatten(value: &Value, numbers: &mut Vec<f32>) {
    match value {
        Value::Array(items) => items.iter().for_each(|item| flatten(item, numbers)),
        other => numbers.extend(other.as_f64().map(|number| number as f32)),
    }
}

/// Tekst w postaci, na której uczono model: rozłożone litery, proste znaki i kropka na końcu.
fn clean(text: &str) -> String {
    let plain: String = text
        .nfkd()
        .map(|sign| match sign {
            '–' | '‑' | '—' => '-',
            '„' | '”' | '“' | '«' | '»' => '"',
            '‘' | '’' | '´' | '`' => '\'',
            '_' | '[' | ']' | '|' | '/' | '#' | '<' | '>' => ' ',
            other => other,
        })
        .collect();
    let mut plain = plain.split_whitespace().collect::<Vec<_>>().join(" ");
    // Po rozłożeniu „ą” słowo kończy się znakiem łączącym, a nie literą.
    if plain.ends_with(|last: char| last.is_alphanumeric() || is_combining_mark(last)) {
        plain.push('.');
    }
    plain
}

/// Dzieli tekst na kawałki do [`MAX_CHUNK`] znaków: po zdaniu, przecinku albo spacji.
fn chunks(text: &str) -> Vec<&str> {
    let mut rest = text.trim();
    let mut parts = Vec::new();
    while let Some((limit, _)) = rest.char_indices().nth(MAX_CHUNK) {
        let head = &rest[..limit];
        let cut = [". ", ", ", " "]
            .iter()
            .find_map(|mark| head.rfind(mark).map(|at| at + mark.len()))
            .unwrap_or(limit);
        parts.push(rest[..cut].trim());
        rest = rest[cut..].trim();
    }
    if !rest.is_empty() {
        parts.push(rest);
    }
    parts
}

/// Numery znaków według tabeli modelu; znaki spoza tabeli wypadają.
fn character_ids(text: &str, table: &[i64]) -> Vec<i64> {
    text.chars()
        .filter_map(|sign| table.get(sign as usize).copied())
        .filter(|id| *id >= 0)
        .collect()
}

/// Szum o rozkładzie normalnym; stałe ziarno, więc to samo zdanie brzmi zawsze tak samo.
fn noise(length: usize) -> Vec<f32> {
    let mut state = 0x9E37_79B9_7F4A_7C15_u64;
    let mut uniform = || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        // (0, 1], żeby logarytm był skończony.
        ((state >> 40) + 1) as f32 / (1_u32 << 24) as f32
    };
    (0..length)
        .map(|_| (-2.0 * uniform().ln()).sqrt() * (TAU * uniform()).cos())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_is_cleaned_the_way_the_model_was_trained() {
        assert_eq!(
            clean("  „Bóg”  jest – miłością "),
            "\"Bo\u{301}g\" jest - miłos\u{301}cia\u{328}."
        );
        assert_eq!(clean("Amen!"), "Amen!");
        assert_eq!(clean("<pl> [cisza]"), "pl cisza.");
        assert_eq!(clean("   "), "");
    }

    #[test]
    fn long_text_is_split_without_losing_words() {
        let text = "Słowo Boże, które słyszymy. ".repeat(20);
        let parts = chunks(&text);
        assert!(parts.len() > 1);
        assert!(parts.iter().all(|part| part.chars().count() <= MAX_CHUNK));
        assert!(parts[0].ends_with('.'), "{}", parts[0]);
        assert_eq!(parts.join(" "), text.trim());
        let solid = "ą".repeat(400);
        assert_eq!(chunks(&solid).concat(), solid);
        assert!(chunks("  ").is_empty());
    }

    #[test]
    fn voice_quality_follows_the_number_of_cores() {
        for weak in [None, Some(0), Some(1), Some(2), Some(4), Some(5)] {
            assert!(!full_quality(weak), "{weak:?}");
        }
        for strong in [Some(6), Some(8), Some(64)] {
            assert!(full_quality(strong), "{strong:?}");
        }
    }

    #[test]
    fn a_queued_sentence_is_read_faster() {
        let ms = |idle| Some(Duration::from_millis(idle));
        assert_eq!(steps_for(true, None), 8, "pierwsze zdanie");
        assert_eq!(steps_for(true, ms(2_000)), 8, "głos czekał na zdanie");
        assert_eq!(steps_for(true, ms(5)), 5, "zdanie czekało na głos");
        for idle in [None, ms(5), ms(2_000)] {
            assert_eq!(steps_for(false, idle), 5, "słaby komputer, {idle:?}");
        }
    }

    #[test]
    fn unknown_characters_are_skipped() {
        let mut table = vec![-1; 128];
        table['a' as usize] = 5;
        assert_eq!(character_ids("aba☆a", &table), [5, 5, 5]);
    }

    #[test]
    fn noise_is_normal_finite_and_repeatable() {
        let values = noise(100_000);
        assert_eq!(values, noise(100_000));
        assert!(values.iter().all(|value| value.is_finite()));
        let mean = values.iter().sum::<f32>() / values.len() as f32;
        let power = values.iter().map(|value| value * value).sum::<f32>() / values.len() as f32;
        assert!(
            mean.abs() < 0.02 && (power - 1.0).abs() < 0.03,
            "{mean} {power}"
        );
    }
}
