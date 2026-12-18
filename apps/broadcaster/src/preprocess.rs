//! Wstępne przetwarzanie audio przed VAD/STT (ADR-0108, issue #598).
//!
//! Wymienny etap: ta sama implementacja służy w nadawcy i w benchmarku.
//! Tylko czysty Rust, bez zależności natywnych. Warianty RNNoise/DeepFilterNet
//! są zewnętrzne (macierz benchmarku), nie w tym module.

/// Przetwarza ramkę PCM mono f32 (16 kHz) in-place.
pub trait Preprocessor: Send {
    /// Przetwarza próbki (modyfikuje w miejscu).
    fn process(&mut self, samples: &mut [f32]);
    /// Resetuje stan wewnętrzny (np. między sesjami).
    fn reset(&mut self) {}
}

/// Brak przetwarzania.
#[derive(Debug, Default, Clone, Copy)]
pub struct Noop;

impl Preprocessor for Noop {
    fn process(&mut self, _samples: &mut [f32]) {}
}

/// Filtr górnoprzepustowy 1. rzędu (usuwa składową stałą / niski pomruk).
#[derive(Debug, Clone)]
pub struct HighPassFilter {
    coeff: f32,
    prev_x: f32,
    prev_y: f32,
}

impl HighPassFilter {
    /// `cutoff_hz` przy danym `sample_rate` (np. 80 Hz przy 16000 Hz).
    pub fn new(cutoff_hz: f32, sample_rate: f32) -> Self {
        let rc = 1.0 / (2.0 * std::f32::consts::PI * cutoff_hz);
        let dt = 1.0 / sample_rate;
        Self {
            coeff: rc / (rc + dt),
            prev_x: 0.0,
            prev_y: 0.0,
        }
    }
}

impl Preprocessor for HighPassFilter {
    fn process(&mut self, samples: &mut [f32]) {
        for x in samples.iter_mut() {
            let y = self.coeff * (self.prev_y + *x - self.prev_x);
            self.prev_x = *x;
            self.prev_y = y;
            *x = y;
        }
    }

    fn reset(&mut self) {
        self.prev_x = 0.0;
        self.prev_y = 0.0;
    }
}

fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f32 = samples.iter().map(|s| s * s).sum();
    (sum / samples.len() as f32).sqrt()
}

/// Bramka szumu: wycisza ramki o RMS poniżej progu.
#[derive(Debug, Clone, Copy)]
pub struct NoiseGate {
    /// Próg RMS (0.0..1.0 dla PCM f32).
    pub threshold: f32,
    /// Tłumienie gdy bramka zamknięta (0.0 = cisza).
    pub attenuation: f32,
}

impl NoiseGate {
    /// Bramka z progiem i pełnym wyciszeniem poniżej progu.
    pub fn new(threshold: f32) -> Self {
        Self {
            threshold,
            attenuation: 0.0,
        }
    }
}

impl Preprocessor for NoiseGate {
    fn process(&mut self, samples: &mut [f32]) {
        if rms(samples) < self.threshold {
            for s in samples.iter_mut() {
                *s *= self.attenuation;
            }
        }
    }
}

/// Normalizacja głośności (AGC) do docelowego RMS z wolno wygładzanym wzmocnieniem.
///
/// Wzmocnienie zmienia się ze stałą czasową rzędu sekund, a nie skokowo per ramka:
/// inaczej VAD przed STT widzi wzmocniony szum jako mowę.
#[derive(Debug, Clone)]
pub struct RmsNormalizer {
    /// Docelowy RMS.
    pub target_rms: f32,
    /// Maksymalne wzmocnienie (ochrona przed wzmacnianiem ciszy).
    pub max_gain: f32,
    /// Minimalny RMS, poniżej którego nie wzmacniamy (szum/cisza).
    pub noise_floor: f32,
    /// Stała czasowa wygładzania wzmocnienia (s).
    pub time_constant_s: f32,
    /// Częstotliwość próbkowania wejścia (Hz).
    pub sample_rate: f32,
    /// Próg mowy VAD: wejście poniżej niego nie może zostać podniesione ponad próg.
    pub speech_threshold: f32,
    gain: f32,
}

impl RmsNormalizer {
    /// Normalizator do `target_rms` (np. 0.1) z limitem wzmocnienia.
    pub fn new(target_rms: f32) -> Self {
        Self {
            target_rms,
            max_gain: 8.0,
            // >= próg mowy VAD / max_gain (0.012 / 8 = 0.0015), z zapasem
            noise_floor: 0.003,
            time_constant_s: 2.0,
            sample_rate: 16_000.0,
            speech_threshold: crate::chunking::VadOptions::default().speech_threshold,
            gain: 1.0,
        }
    }

    /// Ustawia próg mowy (z `VadOptions` potoku, przed którym stoi normalizator).
    pub fn with_speech_threshold(mut self, speech_threshold: f32) -> Self {
        self.speech_threshold = speech_threshold;
        self
    }
}

impl Preprocessor for RmsNormalizer {
    fn process(&mut self, samples: &mut [f32]) {
        let level = rms(samples);
        if level <= self.noise_floor {
            return;
        }
        let mut desired = (self.target_rms / level).min(self.max_gain);
        if level < self.speech_threshold {
            // wejście poniżej progu mowy nie może zostać podniesione ponad próg
            desired = desired.min(0.9 * self.speech_threshold / level);
        }
        // wolne wygładzanie: po jednej ramce wzmocnienie zmienia się minimalnie
        let alpha =
            1.0 - (-(samples.len() as f32) / (self.time_constant_s * self.sample_rate)).exp();
        self.gain += alpha * (desired - self.gain);
        if level < self.speech_threshold {
            // nawet po głośniejszym dźwięku szum nie może chwilowo przekroczyć progu
            self.gain = self.gain.min(desired);
        }
        for s in samples.iter_mut() {
            *s = (*s * self.gain).clamp(-1.0, 1.0);
        }
    }

    fn reset(&mut self) {
        self.gain = 1.0;
    }
}

/// Łańcuch preprocesorów uruchamianych po kolei.
pub struct Chain {
    stages: Vec<Box<dyn Preprocessor + Send>>,
}

impl Chain {
    /// Pusty łańcuch.
    pub fn new(stages: Vec<Box<dyn Preprocessor + Send>>) -> Self {
        Self { stages }
    }
}

impl Preprocessor for Chain {
    fn process(&mut self, samples: &mut [f32]) {
        for stage in &mut self.stages {
            stage.process(samples);
        }
    }

    fn reset(&mut self) {
        for stage in &mut self.stages {
            stage.reset();
        }
    }
}

/// Gotowy wariant „bramka + HPF” (odpowiada `gate-hpf` w macierzy benchmarku).
pub fn gate_hpf(sample_rate: f32) -> Chain {
    Chain::new(vec![
        Box::new(HighPassFilter::new(80.0, sample_rate)),
        Box::new(NoiseGate::new(0.005)),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(freq: f32, sample_rate: f32, n: usize, amp: f32) -> Vec<f32> {
        (0..n)
            .map(|i| (2.0 * std::f32::consts::PI * freq * i as f32 / sample_rate).sin() * amp)
            .collect()
    }

    fn dc(value: f32, n: usize) -> Vec<f32> {
        vec![value; n]
    }

    #[test]
    fn noop_keeps_samples() {
        let mut samples = vec![0.1, -0.2, 0.3];
        let before = samples.clone();
        Noop.process(&mut samples);
        assert_eq!(samples, before);
    }

    #[test]
    fn high_pass_removes_dc_offset() {
        let mut samples = dc(0.5, 1600); // 100 ms stałej składowej
        let mut hp = HighPassFilter::new(80.0, 16_000.0);
        hp.process(&mut samples);
        // po ustaleniu stan ustalony powinien zbiec blisko zera
        let tail_rms = rms(&samples[1200..]);
        assert!(tail_rms < 0.01, "DC nie usunięte, rms={tail_rms}");
    }

    #[test]
    fn high_pass_keeps_voice_band() {
        let mut samples = sine(300.0, 16_000.0, 1600, 0.2);
        let before = rms(&samples[800..]);
        let mut hp = HighPassFilter::new(80.0, 16_000.0);
        hp.process(&mut samples);
        let after = rms(&samples[800..]);
        // 300 Hz powinno przejść prawie bez strat
        assert!(
            after > before * 0.85,
            "za duże tłumienie: before={before} after={after}"
        );
    }

    #[test]
    fn noise_gate_silences_quiet_frame() {
        let mut quiet = sine(200.0, 16_000.0, 320, 0.001);
        NoiseGate::new(0.01).process(&mut quiet);
        assert!(rms(&quiet) < 1e-6);
    }

    #[test]
    fn noise_gate_keeps_loud_frame() {
        let mut loud = sine(200.0, 16_000.0, 320, 0.1);
        let before = loud.clone();
        NoiseGate::new(0.01).process(&mut loud);
        assert_eq!(loud, before);
    }

    #[test]
    fn normalizer_scales_to_target_rms() {
        // wzmocnienie jest wolno wygładzane -> zbiega po kilku sekundach
        let mut n = RmsNormalizer::new(0.1);
        let mut last = Vec::new();
        for _ in 0..500 {
            let mut frame = sine(200.0, 16_000.0, 320, 0.02);
            n.process(&mut frame);
            last = frame;
        }
        let level = rms(&last);
        assert!((level - 0.1).abs() < 0.01, "rms={level}");
    }

    #[test]
    fn normalizer_smooths_gain_instead_of_jumping() {
        // jedna 20 ms ramka nie podnosi wzmocnienia do maksimum (stała czasowa ~2 s)
        let mut n = RmsNormalizer::new(0.1);
        let mut frame = sine(200.0, 16_000.0, 320, 0.006);
        n.process(&mut frame);
        assert!(
            rms(&frame) < 0.02,
            "zbyt szybkie wzmocnienie: {}",
            rms(&frame)
        );
    }

    #[test]
    fn normalizer_does_not_boost_silence() {
        let mut silence = vec![0.0001; 320];
        let before = silence.clone();
        RmsNormalizer::new(0.1).process(&mut silence);
        assert_eq!(silence, before);
    }

    #[test]
    fn normalizer_never_lifts_noise_above_speech_threshold() {
        // Szum poniżej progu mowy nie może wyjść ponad próg, nawet po 4 s wzmacniania.
        let threshold = crate::chunking::VadOptions::default().speech_threshold;
        for level in [0.004_f32, 0.006, 0.008] {
            let mut n = RmsNormalizer::new(0.1).with_speech_threshold(threshold);
            let mut max_out = 0.0_f32;
            for _ in 0..200 {
                // 200 × 320 próbek = 4 s; RMS ramki dokładnie `level`
                let mut frame: Vec<f32> = (0..320)
                    .map(|i| if i % 2 == 0 { level } else { -level })
                    .collect();
                n.process(&mut frame);
                max_out = max_out.max(rms(&frame));
            }
            assert!(max_out < threshold, "level={level} max={max_out}");
        }
    }

    #[test]
    fn normalizer_clamps_output() {
        let mut samples = vec![0.5_f32; 320];
        RmsNormalizer::new(0.1).process(&mut samples); // gain < 1
        assert!(samples.iter().all(|s| s.abs() <= 1.0));
    }

    #[test]
    fn chain_runs_stages_in_order() {
        // HPF usunie DC, potem bramka przepuści (sygnał po HPF to praktycznie cisza? nie: DC -> 0 po czasie)
        let mut samples = dc(0.5, 1600);
        let mut chain = gate_hpf(16_000.0);
        chain.process(&mut samples);
        // po HPF DC znika, bramka widzi niskie RMS -> wycisza resztki
        let tail = rms(&samples[1200..]);
        assert!(tail < 0.01, "tail rms={tail}");
    }

    #[test]
    fn reset_clears_hpf_state() {
        let mut hp = HighPassFilter::new(80.0, 16_000.0);
        let mut a = sine(200.0, 16_000.0, 320, 0.2);
        hp.process(&mut a);
        hp.reset();
        let mut b = sine(200.0, 16_000.0, 320, 0.2);
        let mut fresh = HighPassFilter::new(80.0, 16_000.0);
        hp.process(&mut b);
        let mut c = sine(200.0, 16_000.0, 320, 0.2);
        fresh.process(&mut c);
        assert_eq!(b, c);
    }
}
