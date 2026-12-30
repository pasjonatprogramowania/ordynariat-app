//! Wybór kanału z wejścia wielokanałowego (#962): sygnały syntetyczne, bez urządzenia.

use broadcaster::capture::Resampler;
use std::f32::consts::PI;

const RATE: u32 = 48_000;
const AMPLITUDE: f32 = 0.3;

/// Ton 1 kHz: próbka numer `n`.
fn tone(n: usize) -> f32 {
    AMPLITUDE * (2.0 * PI * 1_000.0 * n as f32 / RATE as f32).sin()
}

/// Ramki przeplatane: `sample(ramka, kanał)`.
fn interleave(frames: usize, channels: usize, sample: impl Fn(usize, usize) -> f32) -> Vec<f32> {
    (0..frames)
        .flat_map(|n| (0..channels).map(move |channel| (n, channel)))
        .map(|(n, channel)| sample(n, channel))
        .collect()
}

/// Przepuszcza sygnał porcjami po 480 ramek, jak callback karty dźwiękowej.
fn run(resampler: &mut Resampler, channels: usize, interleaved: &[f32]) -> Vec<f32> {
    let mut out = Vec::new();
    for chunk in interleaved.chunks(480 * channels) {
        resampler.process_f32(chunk, &mut out);
    }
    out
}

fn mix(channels: usize, interleaved: &[f32]) -> Vec<f32> {
    let mut resampler = Resampler::new(RATE, channels as u16).expect("resampler");
    run(&mut resampler, channels, interleaved)
}

/// Głos w jednym kanale: wzorzec poziomu.
fn single() -> Vec<f32> {
    mix(1, &interleave(RATE as usize, 1, |n, _| tone(n)))
}

fn rms(samples: &[f32]) -> f32 {
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
}

/// Poziom względem wzorca w dB.
fn level_db(samples: &[f32], reference: &[f32]) -> f32 {
    20.0 * (rms(samples) / rms(reference)).log10()
}

fn max_step(samples: &[f32]) -> f32 {
    samples
        .windows(2)
        .map(|pair| (pair[1] - pair[0]).abs())
        .fold(0.0, f32::max)
}

#[test]
fn balanced_mixer_output_keeps_its_level() {
    let out = mix(
        2,
        &interleave(RATE as usize, 2, |n, channel| {
            if channel == 0 { tone(n) } else { -tone(n) }
        }),
    );
    let level = level_db(&out, &single());
    assert!(level >= -1.0, "poziom {level} dB");
}

#[test]
fn voice_in_any_of_18_channels_keeps_its_level() {
    for voice in [0, 7, 17] {
        let out = mix(
            18,
            &interleave(RATE as usize, 18, |n, channel| {
                if channel == voice { tone(n) } else { 0.0 }
            }),
        );
        let level = level_db(&out, &single());
        assert!(level >= -1.0, "kanał {voice}: poziom {level} dB");
    }
}

#[test]
fn the_same_voice_in_both_channels_is_unchanged() {
    let out = mix(2, &interleave(RATE as usize, 2, |n, _| tone(n)));
    assert_eq!(out, single());
}

#[test]
fn voice_moving_between_channels_is_heard_without_a_click() {
    // Zmiana w miejscu, gdzie ton przechodzi przez zero: źródło samo nie ma skoku.
    let half = RATE as usize;
    let out = mix(
        2,
        &interleave(2 * half, 2, |n, channel| {
            if (n < half) == (channel == 0) {
                tone(n)
            } else {
                0.0
            }
        }),
    );
    let reference = single();
    let (first, second) = out.split_at(out.len() / 2);
    for (name, part) in [("pierwszy", first), ("drugi", &second[second.len() / 4..])] {
        let level = level_db(part, &reference);
        assert!(level >= -1.0, "{name} fragment: poziom {level} dB");
    }
    let (step, source) = (max_step(&out), max_step(&reference));
    assert!(step <= source * 1.01, "skok {step}, w źródle {source}");
}

#[test]
fn chosen_channel_wins_over_a_louder_one_and_changes_live_without_a_click() {
    // Organy w kanale 1, cichszy głos w kanale 2.
    let signal = interleave(2 * RATE as usize, 2, |n, channel| {
        if channel == 0 { tone(n) } else { 0.1 * tone(n) }
    });
    let mut resampler = Resampler::new(RATE, 2).expect("resampler");
    resampler.set_channel(Some(2));
    let (before, after) = signal.split_at(signal.len() / 2);
    let voice = run(&mut resampler, 2, before);
    assert_eq!(resampler.active_channel(), 2);
    resampler.set_channel(Some(1));
    let organ = run(&mut resampler, 2, after);
    assert_eq!(resampler.active_channel(), 1);

    let reference = single();
    assert!((level_db(&voice, &reference) + 20.0).abs() < 0.5);
    assert!(level_db(&organ, &reference) >= -1.0);
    let whole = [voice, organ].concat();
    assert!(max_step(&whole) <= max_step(&reference) * 1.01);
}

#[test]
fn channel_the_device_does_not_have_means_automatic() {
    let mut resampler = Resampler::new(RATE, 2).expect("resampler");
    resampler.set_channel(Some(9));
    let signal = interleave(RATE as usize, 2, |n, channel| channel as f32 * tone(n));
    let out = run(&mut resampler, 2, &signal);
    assert!(level_db(&out, &single()) >= -1.0);
}

#[test]
fn hiss_and_zero_offset_do_not_take_over_from_the_voice() {
    // Kanał 1: głos z przerwą 1 s. Kanał 2: przesunięcie zera i szum poniżej progu ciszy.
    let second = RATE as usize;
    let signal = interleave(3 * second, 2, |n, channel| match channel {
        0 if n / second == 1 => 0.0,
        0 => tone(n),
        _ => 0.05 + if n % 2 == 0 { 1e-4 } else { -1e-4 },
    });
    let mut resampler = Resampler::new(RATE, 2).expect("resampler");
    for chunk in signal.chunks(960) {
        resampler.process_f32(chunk, &mut Vec::new());
        assert_eq!(resampler.active_channel(), 1);
    }
}

#[test]
fn small_difference_between_channels_does_not_switch() {
    // 5 dB różnicy to mniej niż wymagane 6 dB.
    let gain = 10.0_f32.powf(5.0 / 20.0);
    let signal = interleave(RATE as usize, 2, |n, channel| {
        if channel == 0 {
            tone(n)
        } else {
            gain * tone(n)
        }
    });
    let mut resampler = Resampler::new(RATE, 2).expect("resampler");
    run(&mut resampler, 2, &signal);
    assert_eq!(resampler.active_channel(), 1);
}

#[test]
fn i32_samples_give_the_same_sound_as_f32() {
    let signal = interleave(
        RATE as usize,
        2,
        |n, channel| {
            if channel == 0 { 0.0 } else { tone(n) }
        },
    );
    let as_i32: Vec<i32> = signal
        .iter()
        .map(|sample| (f64::from(*sample) * 2_147_483_648.0) as i32)
        .collect();
    let mut resampler = Resampler::new(RATE, 2).expect("resampler");
    let mut out = Vec::new();
    for chunk in as_i32.chunks(960) {
        resampler.process_i32(chunk, &mut out);
    }
    let expected = mix(2, &signal);
    assert_eq!(out.len(), expected.len());
    let difference = out
        .iter()
        .zip(&expected)
        .map(|(a, b)| (a - b).abs())
        .fold(0.0, f32::max);
    assert!(difference < 1e-6, "różnica {difference}");
}
