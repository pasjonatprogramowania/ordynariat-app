//! Cięcie dźwięku na wypowiedzi (VAD) przed STT.
//!
//! Przepisany 1:1 algorytm z `packages/shared/src/liveTranslation.ts` (stan z `2743d87`,
//! ADR-0070): próg RMS z adaptacyjnym poziomem szumu, pre-roll, ogon ciszy i twardy
//! limit długości segmentu. Te same przypadki testowe co `liveTranslation.spec.ts`.

use std::collections::VecDeque;

/// Częstotliwość próbkowania wejścia potoku (mono).
pub const SAMPLE_RATE: u32 = 16_000;
/// Rozmiar ramki: 1024 próbki = 64 ms.
pub const FRAME_SAMPLES: usize = 1024;

/// Parametry detekcji mowy.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct VadOptions {
    /// Próg RMS dla mowy; podnoszony przez adaptacyjny poziom szumu.
    pub speech_threshold: f32,
    /// Mnożnik lokalnego poziomu szumu, poniżej którego ramka jest ciszą.
    pub noise_multiplier: f32,
    /// Cisza kończąca segment (ms).
    pub silence_hold_ms: u32,
    /// Najkrótszy segment, który warto transkrybować (ms).
    pub min_speech_ms: u32,
    /// Twardy limit długości segmentu (ms) — chroni opóźnienie kolejki.
    pub max_segment_ms: u32,
    /// Bufor sprzed detekcji mowy, żeby nie uciąć pierwszej sylaby (ms).
    pub pre_roll_ms: u32,
    /// Ile ciszy zostawić na końcu segmentu (ms).
    pub tail_silence_ms: u32,
}

impl Default for VadOptions {
    fn default() -> Self {
        Self {
            speech_threshold: 0.012,
            noise_multiplier: 2.5,
            silence_hold_ms: 600,
            min_speech_ms: 500,
            max_segment_ms: 8000,
            pre_roll_ms: 300,
            tail_silence_ms: 160,
        }
    }
}

fn ms_to_samples(ms: u32) -> usize {
    (f64::from(ms) / 1000.0 * f64::from(SAMPLE_RATE)).round() as usize
}

fn frames_for(samples: usize) -> usize {
    samples.div_ceil(FRAME_SAMPLES).max(1)
}

fn frame_rms(frame: &[f32]) -> f32 {
    if frame.is_empty() {
        return 0.0;
    }
    let sum: f64 = frame.iter().map(|s| f64::from(*s) * f64::from(*s)).sum();
    (sum / frame.len() as f64).sqrt() as f32
}

/// Stan detektora mowy dla jednego strumienia wejściowego.
#[derive(Debug)]
pub struct Vad {
    options: VadOptions,
    noise_floor: f32,
    active: bool,
    pre_roll: VecDeque<Vec<f32>>,
    parts: Vec<Vec<f32>>,
    samples: usize,
    speech_samples: usize,
    silence_samples: usize,
}

impl Default for Vad {
    fn default() -> Self {
        Self::new(VadOptions::default())
    }
}

impl Vad {
    /// Nowy detektor z podanymi parametrami.
    pub fn new(options: VadOptions) -> Self {
        Self {
            options,
            noise_floor: 0.003,
            active: false,
            pre_roll: VecDeque::new(),
            parts: Vec::new(),
            samples: 0,
            speech_samples: 0,
            silence_samples: 0,
        }
    }

    /// Liczba ramek w pre-rollu (diagnostyka i testy).
    pub fn pre_roll_frames(&self) -> usize {
        self.pre_roll.len()
    }

    /// Próbki ciszy w trwającym segmencie (diagnostyka i testy).
    pub fn silence_samples(&self) -> usize {
        self.silence_samples
    }

    fn reset_segment(&mut self) {
        self.active = false;
        self.parts.clear();
        self.samples = 0;
        self.speech_samples = 0;
        self.silence_samples = 0;
        self.pre_roll.clear();
    }

    /// Zwraca gotowy segment (bez ogona ciszy) i czyści stan aktywnego segmentu.
    fn emit_segment(&mut self) -> Option<Vec<f32>> {
        let trim = self
            .silence_samples
            .saturating_sub(ms_to_samples(self.options.tail_silence_ms));
        let total = self.samples.saturating_sub(trim);
        let segment =
            (self.speech_samples >= ms_to_samples(self.options.min_speech_ms)).then(|| {
                let mut out = Vec::with_capacity(total);
                for part in &self.parts {
                    if out.len() >= total {
                        break;
                    }
                    let take = part.len().min(total - out.len());
                    out.extend_from_slice(&part[..take]);
                }
                out
            });

        // Ogon ciszy zostaje jako pre-roll następnego segmentu.
        let keep = frames_for(ms_to_samples(self.options.pre_roll_ms));
        let tail: VecDeque<Vec<f32>> = self.parts[self.parts.len().saturating_sub(keep)..]
            .iter()
            .cloned()
            .collect();
        self.reset_segment();
        self.pre_roll = tail;
        segment
    }

    /// Przetwarza jedną ramkę. Zwraca zero lub więcej ukończonych segmentów mowy.
    pub fn push_frame(&mut self, frame: &[f32]) -> Vec<Vec<f32>> {
        if frame.is_empty() {
            return Vec::new();
        }
        let threshold = self
            .options
            .speech_threshold
            .max(self.noise_floor * self.options.noise_multiplier);
        let rms = frame_rms(frame);

        if !self.active {
            if rms < threshold {
                self.noise_floor = self.noise_floor * 0.92 + rms * 0.08;
                self.pre_roll.push_back(frame.to_vec());
                let max_pre_roll = frames_for(ms_to_samples(self.options.pre_roll_ms));
                while self.pre_roll.len() > max_pre_roll {
                    self.pre_roll.pop_front();
                }
                return Vec::new();
            }
            self.active = true;
            self.parts = self.pre_roll.drain(..).collect();
            self.parts.push(frame.to_vec());
            self.samples = self.parts.iter().map(Vec::len).sum();
            self.speech_samples = frame.len();
            self.silence_samples = 0;
            return Vec::new();
        }

        if self.samples + frame.len() > ms_to_samples(self.options.max_segment_ms) {
            let segment = self.emit_segment();
            // Mowa trwa dalej: bieżąca ramka otwiera nowy segment bez starego pre-rolla,
            // a jej poziom decyduje, czy liczy się jako mowa, czy jako cisza.
            let loud = rms >= threshold;
            self.active = true;
            self.parts = vec![frame.to_vec()];
            self.samples = frame.len();
            self.speech_samples = if loud { frame.len() } else { 0 };
            self.silence_samples = if loud { 0 } else { frame.len() };
            self.pre_roll.clear();
            return segment.into_iter().collect();
        }

        self.parts.push(frame.to_vec());
        self.samples += frame.len();
        if rms >= threshold {
            self.silence_samples = 0;
            self.speech_samples += frame.len();
        } else {
            self.silence_samples += frame.len();
        }

        if self.silence_samples >= ms_to_samples(self.options.silence_hold_ms) {
            return self.emit_segment().into_iter().collect();
        }
        Vec::new()
    }

    /// Kończy sesję: zwraca trwający segment, jeśli ma sensowną długość.
    pub fn flush(&mut self) -> Vec<Vec<f32>> {
        if !self.active {
            self.reset_segment();
            return Vec::new();
        }
        self.emit_segment().into_iter().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Fala o zadanym RMS (amplituda = RMS * sqrt(2)).
    fn frame(rms: f32) -> Vec<f32> {
        let amplitude = rms * std::f32::consts::SQRT_2;
        (0..FRAME_SAMPLES)
            .map(|i| (i as f32 / 7.0).sin() * amplitude)
            .collect()
    }

    fn push_seconds(vad: &mut Vad, rms: f32, seconds: f32) -> Vec<Vec<f32>> {
        let frames = (seconds * SAMPLE_RATE as f32 / FRAME_SAMPLES as f32).round() as usize;
        let f = frame(rms);
        (0..frames).flat_map(|_| vad.push_frame(&f)).collect()
    }

    fn secs(segment: &[f32]) -> f32 {
        segment.len() as f32 / SAMPLE_RATE as f32
    }

    #[test]
    fn silence_yields_no_segment() {
        let mut vad = Vad::default();
        assert!(push_seconds(&mut vad, 0.001, 5.0).is_empty());
        assert!(vad.flush().is_empty());
    }

    #[test]
    fn speech_segment_after_600ms_silence_with_pre_roll() {
        let mut vad = Vad::default();
        push_seconds(&mut vad, 0.001, 0.5);
        let during = push_seconds(&mut vad, 0.08, 1.2);
        assert!(during.is_empty());
        let after = push_seconds(&mut vad, 0.001, 0.7);
        assert_eq!(after.len(), 1);
        let s = secs(&after[0]);
        assert!((1.1..2.5).contains(&s), "{s}");
    }

    #[test]
    fn rejects_click_shorter_than_500ms() {
        let mut vad = Vad::default();
        let during = push_seconds(&mut vad, 0.08, 0.25);
        let after = push_seconds(&mut vad, 0.001, 1.0);
        assert!(during.is_empty() && after.is_empty());
    }

    #[test]
    fn splits_long_speech_into_segments_up_to_8s() {
        let mut vad = Vad::default();
        let segments = push_seconds(&mut vad, 0.08, 10.0);
        assert!(!segments.is_empty());
        for segment in &segments {
            assert!(secs(segment) <= 8.1);
        }
    }

    #[test]
    fn flush_returns_ongoing_speech_on_stop() {
        let mut vad = Vad::default();
        push_seconds(&mut vad, 0.08, 1.5);
        let segments = vad.flush();
        assert_eq!(segments.len(), 1);
        assert!(secs(&segments[0]) > 1.0);
    }

    #[test]
    fn single_click_is_not_emitted_even_with_pre_roll_and_tail() {
        let mut vad = Vad::default();
        push_seconds(&mut vad, 0.001, 0.5);
        assert!(vad.push_frame(&frame(0.08)).is_empty());
        assert!(push_seconds(&mut vad, 0.001, 0.7).is_empty());
    }

    #[test]
    fn forced_split_drops_old_pre_roll_and_counts_opening_silence() {
        let mut vad = Vad::new(VadOptions {
            max_segment_ms: 2000,
            min_speech_ms: 100,
            ..VadOptions::default()
        });
        assert!(push_seconds(&mut vad, 0.08, 2.0).is_empty());
        let split = vad.push_frame(&frame(0.001));
        assert_eq!(split.len(), 1);
        assert_eq!(vad.pre_roll_frames(), 0);
        assert_eq!(vad.silence_samples(), FRAME_SAMPLES);
    }

    #[test]
    fn segments_never_overlap_and_keep_order() {
        let mut vad = Vad::default();
        let mut all = Vec::new();
        for _ in 0..3 {
            all.extend(push_seconds(&mut vad, 0.001, 0.7));
            all.extend(push_seconds(&mut vad, 0.08, 1.0));
        }
        all.extend(push_seconds(&mut vad, 0.001, 0.7));
        assert_eq!(all.len(), 3);
        for segment in &all {
            assert!((0.9..2.0).contains(&secs(segment)));
        }
    }

    #[test]
    fn empty_frame_is_ignored() {
        let mut vad = Vad::default();
        assert!(vad.push_frame(&[]).is_empty());
    }
}
