//! Filtr antyaliasingowy resamplera (issue #670, część A): tłumienie składowych
//! powyżej pasma docelowego, przepuszczanie pasma mowy i ciągłość między blokami.

use broadcaster::capture::{Resampler, TARGET_SAMPLE_RATE};
use broadcaster::sink::OUTPUT_SAMPLE_RATE;
use std::f32::consts::PI;

fn sine(rate: u32, freq: f32, amplitude: f32, seconds: f32) -> Vec<f32> {
    let n = (rate as f32 * seconds) as usize;
    (0..n)
        .map(|i| amplitude * (2.0 * PI * freq * i as f32 / rate as f32).sin())
        .collect()
}

fn rms(samples: &[f32]) -> f32 {
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
}

fn resample(input: &[f32], src_rate: u32, block: usize) -> Vec<f32> {
    let mut resampler = Resampler::new(src_rate, 1).expect("resampler");
    let mut out = Vec::new();
    for chunk in input.chunks(block) {
        resampler.process_f32(chunk, &mut out);
    }
    out
}

#[test]
fn twelve_khz_at_48k_is_attenuated_by_at_least_20_db() {
    // 12 kHz przy 48 kHz po decymacji do 16 kHz aliasuje do 4 kHz; filtr
    // dolnoprzepustowy przed decymą musi stłumić tę składową o ≥ 20 dB.
    let input = sine(48_000, 12_000.0, 0.5, 1.0);
    let output = resample(&input, 48_000, 480);
    assert_eq!(output.len(), TARGET_SAMPLE_RATE as usize);
    let reduction_db = 20.0 * (rms(&output) / rms(&input)).log10();
    assert!(
        reduction_db <= -20.0,
        "tłumienie 12 kHz wyniosło {reduction_db:.1} dB (wymagane ≥ 20 dB)"
    );
}

#[test]
fn one_khz_passes_with_at_most_1_db_loss() {
    // Pasmo mowy (1 kHz) przechodzi bez istotnego tłumienia.
    let input = sine(48_000, 1_000.0, 0.5, 1.0);
    let output = resample(&input, 48_000, 480);
    let loss_db = 20.0 * (rms(&output) / rms(&input)).log10();
    assert!(
        loss_db >= -1.0,
        "tłumienie 1 kHz wyniosło {loss_db:.2} dB (dozwolone ≤ 1 dB)"
    );
}

#[test]
fn block_boundaries_do_not_change_output() {
    // Stan filtra i interpolacji jest zachowany między blokami: podział wejścia
    // na wiele bloków daje ten sam wynik co jeden blok (bez trzasków na granicach).
    let input = sine(48_000, 3_000.0, 0.4, 0.5);
    let whole = resample(&input, 48_000, input.len());
    let split = resample(&input, 48_000, 333);
    assert_eq!(whole.len(), split.len());
    let max_diff = whole
        .iter()
        .zip(&split)
        .map(|(a, b)| (a - b).abs())
        .fold(0.0f32, f32::max);
    assert!(max_diff < 1e-6, "różnica między blokami {max_diff}");
}

#[test]
fn upsampling_source_is_not_filtered() {
    // Filtr działa tylko przy decymacji (źródło > 16 kHz); 8 kHz → 16 kHz
    // interpoluje bez filtra dolnoprzepustowego.
    let input = sine(8_000, 1_000.0, 0.5, 1.0);
    let output = resample(&input, 8_000, 160);
    assert!(!output.is_empty());
    let loss_db = 20.0 * (rms(&output) / rms(&input)).log10();
    assert!(
        loss_db >= -1.0,
        "tłumienie 1 kHz przy 8 kHz: {loss_db:.2} dB"
    );
}

#[test]
fn listener_rate_keeps_nine_khz_and_the_duration() {
    // ADR-0131: głos tłumacza idzie do słuchacza w 24 kHz, więc „s” i „sz” zostają.
    let to_listener = |input: &[f32], rate: u32| {
        let mut resampler = Resampler::to_rate(rate, 1, OUTPUT_SAMPLE_RATE).expect("resampler");
        let mut out = Vec::new();
        resampler.process_f32(input, &mut out);
        out
    };
    let input = sine(48_000, 9_000.0, 0.5, 1.0);
    let output = to_listener(&input, 48_000);
    assert_eq!(output.len(), 24_000);
    let loss_db = 20.0 * (rms(&output) / rms(&input)).log10();
    assert!(loss_db >= -2.0, "strata 9 kHz: {loss_db:.1} dB");
    let raised = to_listener(&sine(16_000, 1_000.0, 0.5, 1.0), 16_000);
    assert!(
        (23_998..=24_000).contains(&raised.len()),
        "{}",
        raised.len()
    );
    assert!(Resampler::to_rate(48_000, 1, 0).is_err());
}
