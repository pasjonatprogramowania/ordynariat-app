//! Analiza 10-sekundowego testu mikrofonu na tym samym torze co transmisja (issue #917).
//!
//! Używa [`DenoisedSource`], [`Vad`] i progów wybranego trybu, bez powielania algorytmu.
//! Wszystkie próbki zostają wyłącznie w pamięci.

use crate::chunking::{FRAME_SAMPLES, Vad, VadOptions};
use crate::denoise::{DenoisedSource, Denoiser};
use crate::live::PcmSource;
use crate::openrouter_speech;

/// Długość początkowego kroku ciszy w sekundach.
pub const SILENCE_STEP_S: f32 = 3.0;
/// Całkowita długość nagrania testowego w sekundach.
pub const TOTAL_DURATION_S: f32 = 10.0;
/// Próg przesterowania próbki PCM w zakresie [-1, 1].
pub const CLIPPING_THRESHOLD: f32 = 0.98;
/// Minimalna liczba przesterowanych próbek, żeby zgłosić „Za głośno”.
pub const CLIPPING_MIN_SAMPLES: usize = 8;
/// Minimalny poziom RMS w kroku mowy dla trybu bez rozpoznawania mowy (`Voice`).
const VOICE_MIN_SPEECH_RMS: f32 = 0.002;
/// Granica kroku ciszy dla początku potwierdzonego fragmentu mowy (z zapasem jednej ramki).
const SILENCE_STEP_LIMIT_S: f32 = 2.9;

/// Tryb transmisji, którego obróbkę i progi odtwarza test mikrofonu.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MicTestMode {
    Local,
    Online,
    OpenRouterSpeech,
    Voice,
}

impl MicTestMode {
    /// Kod trybu z ustawień lub UI; nieznana wartość wraca do `Local`.
    pub fn from_code(code: &str) -> Self {
        match code {
            "online" | "machine_online" => Self::Online,
            "openrouter_speech" => Self::OpenRouterSpeech,
            "voice" => Self::Voice,
            _ => Self::Local,
        }
    }

    fn vad_options(self) -> Option<VadOptions> {
        match self {
            Self::Local => Some(VadOptions::local()),
            Self::Online => Some(VadOptions::default()),
            Self::OpenRouterSpeech => Some(openrouter_speech::vad_options()),
            Self::Voice => None,
        }
    }
}

/// Wynik testu mikrofonu pokazywany organizatorowi.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MicTestVerdict {
    Ok,
    NoSpeech,
    NoiseAsSpeech,
    TooLoud,
}

impl MicTestVerdict {
    pub fn code(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::NoSpeech => "no_speech",
            Self::NoiseAsSpeech => "noise_as_speech",
            Self::TooLoud => "too_loud",
        }
    }

    pub fn title(self) -> &'static str {
        match self {
            Self::Ok => "Słychać dobrze",
            Self::NoSpeech => "Nie słychać mowy",
            Self::NoiseAsSpeech => "Tło brane za mowę",
            Self::TooLoud => "Za głośno",
        }
    }

    pub fn advice(self) -> &'static str {
        match self {
            Self::Ok => "Możesz zaczynać",
            Self::NoSpeech => "Przysuń mikrofon albo wybierz inne wejście",
            Self::NoiseAsSpeech => "Odsuń mikrofon od źródła hałasu albo użyj dźwięku z miksera",
            Self::TooLoud => "Zmniejsz czułość wejścia w systemie",
        }
    }
}

/// Potwierdzony przedział mowy na osi czasu testu (sekundy od początku nagrania).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SpeechSpan {
    pub start_s: f32,
    pub end_s: f32,
}

/// Wynik analizy nagrania testowego (bez zapisu na dysk).
#[derive(Debug, Clone, PartialEq)]
pub struct MicTestReport {
    pub verdict: MicTestVerdict,
    pub title: String,
    pub advice: String,
    pub note: Option<String>,
    pub used_filter: bool,
    pub spans: Vec<SpeechSpan>,
    pub segments: Vec<Vec<f32>>,
    pub filtered_samples: Option<Vec<f32>>,
}

struct EmptySource;

impl PcmSource for EmptySource {
    fn read(&mut self, _max: usize) -> Vec<f32> {
        Vec::new()
    }

    fn error(&self) -> Option<String> {
        None
    }
}

fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|sample| sample * sample).sum::<f32>() / samples.len() as f32).sqrt()
}

fn frames_to_span(start_frame: usize, end_frame_inclusive: usize, sample_rate: u32) -> SpeechSpan {
    let rate = sample_rate.max(1) as f32;
    SpeechSpan {
        start_s: (start_frame * FRAME_SAMPLES) as f32 / rate,
        end_s: ((end_frame_inclusive + 1) * FRAME_SAMPLES) as f32 / rate,
    }
}

/// Przepuszcza nagranie `raw` przez tor wybranego trybu i ocenia gotowość mikrofonu.
pub fn analyze(
    raw: &[f32],
    sample_rate: u32,
    mode: MicTestMode,
    denoiser: Option<Denoiser>,
) -> MicTestReport {
    let clipped = raw
        .iter()
        .filter(|sample| sample.abs() >= CLIPPING_THRESHOLD)
        .count()
        >= CLIPPING_MIN_SAMPLES;

    let mut source = if mode == MicTestMode::Local {
        denoiser.map(|filter| DenoisedSource::new(Box::new(EmptySource), filter))
    } else {
        None
    };
    let used_filter = source.is_some();
    let mut note = None;
    if mode == MicTestMode::Local && !used_filter {
        note = Some("Model filtra szumu nie jest pobrany — test wykonano bez filtra.".to_string());
    } else if mode == MicTestMode::Voice {
        note = Some(
            "Tryb głosu żywego tłumacza nie rozpoznaje mowy — sprawdzono tylko poziom i odsłuch."
                .to_string(),
        );
    }

    let mut filtered_samples = used_filter.then(|| Vec::with_capacity(raw.len()));
    let mut vad = mode.vad_options().map(Vad::new);
    let mut spans: Vec<SpeechSpan> = Vec::new();
    let mut segments: Vec<Vec<f32>> = Vec::new();
    let mut open_start: Option<usize> = None;
    let mut open_last_speech: Option<usize> = None;

    for (frame_index, chunk) in raw.as_chunks::<FRAME_SAMPLES>().0.iter().enumerate() {
        let mut frame = chunk.to_vec();
        let voice = source
            .as_mut()
            .and_then(|denoised| denoised.clean(&mut frame));
        if let Some(out) = filtered_samples.as_mut() {
            out.extend_from_slice(&frame);
        }
        let Some(vad) = vad.as_mut() else {
            continue;
        };
        let was_active = vad.is_active();
        let emitted = match voice.as_deref() {
            Some(clean_voice) => vad.push_frame_with_voice(&frame, clean_voice),
            None => vad.push_frame(&frame),
        };
        let now_active = vad.is_active();
        if !was_active && now_active {
            open_start = Some(frame_index);
            open_last_speech = Some(frame_index);
        } else if !emitted.is_empty() && now_active {
            // `force_cut`: oddany segment kończy się przed przeniesionymi ramkami (`open_samples`).
            let carried_frames = vad.open_samples() / FRAME_SAMPLES;
            let split_frame = (frame_index + 1).saturating_sub(carried_frames);
            if let Some(start) = open_start.take()
                && split_frame > start
            {
                spans.push(frames_to_span(start, split_frame - 1, sample_rate));
            }
            let trailing_silence = vad.silence_samples() / FRAME_SAMPLES;
            open_start = Some(split_frame);
            open_last_speech = Some(
                frame_index
                    .saturating_sub(trailing_silence)
                    .max(split_frame),
            );
        } else if now_active && vad.silence_samples() == 0 {
            open_last_speech = Some(frame_index);
        }
        if !emitted.is_empty() {
            segments.extend(emitted);
            if !now_active
                && let (Some(start), Some(end)) = (open_start.take(), open_last_speech.take())
            {
                spans.push(frames_to_span(start, end, sample_rate));
            }
        } else if was_active && !now_active {
            // Segment był za krótki (np. kliknięcie) i nie został wyemitowany.
            open_start = None;
            open_last_speech = None;
        }
    }

    if let Some(vad) = vad.as_mut() {
        let flushed = vad.flush();
        if !flushed.is_empty() {
            segments.extend(flushed);
            if let (Some(start), Some(end)) = (open_start.take(), open_last_speech.take()) {
                spans.push(frames_to_span(start, end, sample_rate));
            }
        }
    }

    let verdict = if clipped {
        MicTestVerdict::TooLoud
    } else if mode == MicTestMode::Voice {
        let speech_offset = (SILENCE_STEP_S * sample_rate as f32) as usize;
        let speech_slice = raw.get(speech_offset..).unwrap_or(&[]);
        if rms(speech_slice) >= VOICE_MIN_SPEECH_RMS {
            MicTestVerdict::Ok
        } else {
            MicTestVerdict::NoSpeech
        }
    } else if spans.iter().any(|span| span.start_s < SILENCE_STEP_LIMIT_S) {
        MicTestVerdict::NoiseAsSpeech
    } else if spans.iter().any(|span| span.end_s > SILENCE_STEP_S) {
        MicTestVerdict::Ok
    } else {
        MicTestVerdict::NoSpeech
    };

    MicTestReport {
        verdict,
        title: verdict.title().to_string(),
        advice: verdict.advice().to_string(),
        note,
        used_filter,
        spans,
        segments,
        filtered_samples,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chunking::SAMPLE_RATE;

    fn sine_with_rms(level: f32, seconds: f32) -> Vec<f32> {
        let count = (seconds * SAMPLE_RATE as f32) as usize;
        let amp = level * std::f32::consts::SQRT_2;
        (0..count)
            .map(|i| {
                (i as f32 * 2.0 * std::f32::consts::PI * 220.0 / SAMPLE_RATE as f32).sin() * amp
            })
            .collect()
    }

    fn recording_with_speech_window(
        speech_start_s: f32,
        speech_end_s: f32,
        level: f32,
    ) -> Vec<f32> {
        let total = (TOTAL_DURATION_S * SAMPLE_RATE as f32) as usize;
        let mut out = vec![0.0; total];
        let start = (speech_start_s * SAMPLE_RATE as f32) as usize;
        let end = (speech_end_s * SAMPLE_RATE as f32) as usize;
        let tone = sine_with_rms(level, speech_end_s - speech_start_s);
        for (i, sample) in tone.into_iter().enumerate() {
            if let Some(slot) = out.get_mut(start + i)
                && start + i < end
            {
                *slot = sample;
            }
        }
        out
    }

    #[test]
    fn quiet_speech_rms_0004_passes_in_local_mode() {
        let raw = recording_with_speech_window(3.5, 7.5, 0.004);
        let report = analyze(
            &raw,
            SAMPLE_RATE,
            MicTestMode::Local,
            Some(Denoiser::pass_through()),
        );
        assert_eq!(report.verdict, MicTestVerdict::Ok);
        assert_eq!(report.title, "Słychać dobrze");
        assert!(report.used_filter);
        assert!(report.filtered_samples.is_some());
        assert!(!report.spans.is_empty());
        assert!(
            report
                .spans
                .iter()
                .all(|span| span.start_s >= SILENCE_STEP_LIMIT_S)
        );
    }

    #[test]
    fn silence_in_both_steps_reports_no_speech() {
        let raw = vec![0.0; (TOTAL_DURATION_S * SAMPLE_RATE as f32) as usize];
        let report = analyze(
            &raw,
            SAMPLE_RATE,
            MicTestMode::Local,
            Some(Denoiser::pass_through()),
        );
        assert_eq!(report.verdict, MicTestVerdict::NoSpeech);
        assert_eq!(report.title, "Nie słychać mowy");
        assert!(report.spans.is_empty());
    }

    #[test]
    fn speech_in_silence_step_reports_noise_as_speech() {
        let raw = recording_with_speech_window(0.5, 2.5, 0.05);
        let report = analyze(
            &raw,
            SAMPLE_RATE,
            MicTestMode::Local,
            Some(Denoiser::pass_through()),
        );
        assert_eq!(report.verdict, MicTestVerdict::NoiseAsSpeech);
        assert_eq!(report.title, "Tło brane za mowę");
    }

    #[test]
    fn clipped_recording_reports_too_loud() {
        let mut raw = recording_with_speech_window(3.5, 6.5, 0.05);
        for sample in &mut raw[60_000..60_032] {
            *sample = 0.99;
        }
        let report = analyze(
            &raw,
            SAMPLE_RATE,
            MicTestMode::Local,
            Some(Denoiser::pass_through()),
        );
        assert_eq!(report.verdict, MicTestVerdict::TooLoud);
        assert_eq!(report.title, "Za głośno");
    }

    #[test]
    fn parity_with_live_pipeline_local_and_online() {
        let mut raw = recording_with_speech_window(3.5, 5.5, 0.05);
        let second = sine_with_rms(0.06, 2.0);
        let offset = (6.5 * SAMPLE_RATE as f32) as usize;
        raw[offset..offset + second.len()].copy_from_slice(&second);

        // Local parity: DenoisedSource + VadOptions::local().
        let mut ref_source = DenoisedSource::new(Box::new(EmptySource), Denoiser::pass_through());
        let mut ref_vad = Vad::new(VadOptions::local());
        let mut expected_local = Vec::new();
        for chunk in raw.as_chunks::<FRAME_SAMPLES>().0 {
            let mut frame = chunk.to_vec();
            let voice = ref_source.clean(&mut frame).unwrap();
            expected_local.extend(ref_vad.push_frame_with_voice(&frame, &voice));
        }
        expected_local.extend(ref_vad.flush());
        let local_report = analyze(
            &raw,
            SAMPLE_RATE,
            MicTestMode::Local,
            Some(Denoiser::pass_through()),
        );
        assert_eq!(local_report.segments, expected_local);
        assert!(!expected_local.is_empty());

        // Online parity: VadOptions::default().
        let mut online_vad = Vad::new(VadOptions::default());
        let mut expected_online = Vec::new();
        for chunk in raw.as_chunks::<FRAME_SAMPLES>().0 {
            expected_online.extend(online_vad.push_frame(chunk));
        }
        expected_online.extend(online_vad.flush());
        let online_report = analyze(&raw, SAMPLE_RATE, MicTestMode::Online, None);
        assert_eq!(online_report.segments, expected_online);
        assert!(!expected_online.is_empty());

        // OpenRouter Speech parity.
        let mut or_vad = Vad::new(openrouter_speech::vad_options());
        let mut expected_or = Vec::new();
        for chunk in raw.as_chunks::<FRAME_SAMPLES>().0 {
            expected_or.extend(or_vad.push_frame(chunk));
        }
        expected_or.extend(or_vad.flush());
        let or_report = analyze(&raw, SAMPLE_RATE, MicTestMode::OpenRouterSpeech, None);
        assert_eq!(or_report.segments, expected_or);
    }

    #[test]
    fn missing_denoiser_in_local_mode_finishes_with_note() {
        let raw = recording_with_speech_window(3.5, 6.5, 0.05);
        let report = analyze(&raw, SAMPLE_RATE, MicTestMode::Local, None);
        assert_eq!(report.verdict, MicTestVerdict::Ok);
        assert!(!report.used_filter);
        assert!(report.filtered_samples.is_none());
        assert!(report.note.is_some());
    }

    #[test]
    fn force_cut_spans_do_not_overlap_or_skip_frames() {
        // Ciągła mowa 3,2..9,8 s (6,6 s) wymusza `force_cut` w trybie Online (limit 5 s).
        let raw = recording_with_speech_window(3.2, 9.8, 0.05);
        let report = analyze(&raw, SAMPLE_RATE, MicTestMode::Online, None);
        assert!(report.segments.len() >= 2, "oczekiwano podziału force_cut");
        assert_eq!(report.spans.len(), report.segments.len());
        for pair in report.spans.windows(2) {
            assert!(
                pair[0].end_s <= pair[1].start_s + f32::EPSILON,
                "przedziały nachodzą na siebie: {:?} vs {:?}",
                pair[0],
                pair[1]
            );
            assert!(
                (pair[1].start_s - pair[0].end_s).abs() < 0.001,
                "przerwa między podzielonymi przedziałami: {:?} vs {:?}",
                pair[0],
                pair[1]
            );
        }
    }

    #[test]
    fn voice_mode_checks_level_only_with_note() {
        let raw = recording_with_speech_window(3.5, 6.5, 0.01);
        let report = analyze(&raw, SAMPLE_RATE, MicTestMode::Voice, None);
        assert_eq!(report.verdict, MicTestVerdict::Ok);
        assert!(!report.used_filter);
        assert!(report.note.is_some());
        assert!(report.spans.is_empty());
    }
}
