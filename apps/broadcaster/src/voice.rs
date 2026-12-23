//! Tryb „głos na żywo” (ADR-0107): mikrofon → opcjonalne przetwarzanie → `Sink`.
//!
//! Bez STT, tłumaczenia i TTS. Porcje 100–250 ms idą ciągłym strumieniem, więc pauza
//! (mute) wysyła ciszę tej samej długości, a błąd wyjścia nie zatrzymuje potoku.

use crate::session::{AlreadyLive, BroadcastGuard, BroadcastSlot};
use crate::sink::{Sink, SinkError};

/// Domyślna częstotliwość próbek (16 kHz mono).
pub const SAMPLE_RATE: u32 = 16_000;
/// Domyślna długość porcji wysyłanej do `Sink` (200 ms).
pub const CHUNK_MS: u32 = 200;
/// Maksymalne wzmocnienie normalizacji (12 dB), żeby nie podbijać ciszy.
const MAX_NORMALIZE_GAIN: f32 = 4.0;
/// Ile paczek po ostatniej mowie bramka jeszcze przepuszcza (wygaszanie ogona).
const GATE_HOLD_CHUNKS: u32 = 1;

/// Błąd wejścia audio.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AudioError {
    /// Brak urządzenia wejściowego.
    Unavailable(String),
    /// Brak zgody na dostęp do mikrofonu.
    PermissionDenied,
    /// Błąd odczytu z urządzenia.
    Io(String),
}

impl std::fmt::Display for AudioError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unavailable(why) => write!(f, "brak wejścia audio: {why}"),
            Self::PermissionDenied => f.write_str("brak dostępu do mikrofonu"),
            Self::Io(why) => write!(f, "błąd wejścia audio: {why}"),
        }
    }
}

impl std::error::Error for AudioError {}

/// Wejście audio (mikrofon urządzenia, USB, jack).
// ponytail: przechwytywanie z urządzenia przez `cpal` (WASAPI/CoreAudio/ALSA) dojdzie z oknem Tauri (część E ADR-0105) — issue #597
pub trait AudioInput {
    /// Czyta kolejne próbki mono do `buf`; zwraca liczbę próbek (0 = koniec strumienia).
    fn read(&mut self, buf: &mut [f32]) -> Result<usize, AudioError>;
}

/// Parametry opcjonalnego przetwarzania sygnału (czysty Rust).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Processing {
    /// Częstotliwość filtra górnoprzepustowego w Hz; `0` wyłącza filtr.
    pub high_pass_hz: f32,
    /// Próg bramki szumu (RMS porcji w dBFS); ciszej = zera.
    pub gate_threshold_dbfs: f32,
    /// Docelowy szczyt normalizacji (0..1); `None` wyłącza normalizację.
    pub target_peak: Option<f32>,
}

impl Default for Processing {
    fn default() -> Self {
        Self {
            high_pass_hz: 80.0,
            gate_threshold_dbfs: -50.0,
            target_peak: None,
        }
    }
}

/// Ustawienia potoku głosu.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VoiceConfig {
    /// Częstotliwość próbek wejścia (Hz).
    pub sample_rate: u32,
    /// Długość porcji wysyłanej do `Sink` (ms).
    pub chunk_ms: u32,
    /// Przetwarzanie sygnału; `None` = pass-through.
    pub processing: Option<Processing>,
}

impl Default for VoiceConfig {
    fn default() -> Self {
        Self {
            sample_rate: SAMPLE_RATE,
            chunk_ms: CHUNK_MS,
            processing: None,
        }
    }
}

/// Poziom sygnału wejścia dla wskaźnika w UI.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Level {
    /// RMS w dBFS (`-∞` dla ciszy).
    pub rms_dbfs: f32,
    /// Szczyt w dBFS (`-∞` dla ciszy).
    pub peak_dbfs: f32,
}

impl Default for Level {
    fn default() -> Self {
        Self {
            rms_dbfs: f32::NEG_INFINITY,
            peak_dbfs: f32::NEG_INFINITY,
        }
    }
}

/// Liczniki do UI.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct VoiceStats {
    /// Próbki wysłane do wyjścia (w tym cisza przy pauzie).
    pub sent_samples: u64,
    /// Czas nadawania w milisekundach (z wysłanych próbek).
    pub broadcast_ms: u64,
    /// Błędy wyjścia; potok działa dalej.
    pub sink_errors: u64,
}

struct Processor {
    config: Processing,
    /// Współczynnik filtra; `None` = filtr wyłączony (przepuszcza próbki bez zmian).
    alpha: Option<f32>,
    prev_input: f32,
    prev_output: f32,
    /// Wzmocnienie z poprzedniej paczki (`None` = jeszcze nic nie wysłano).
    gain: Option<f32>,
    /// Pozostałe paczki podtrzymania bramki po ostatniej mowie.
    hold: u32,
    /// Liczba próbek rampy otwarcia bramki (~10 ms); zwolnienie trwa całą paczkę.
    attack_samples: usize,
}

impl Processor {
    fn new(config: Processing, sample_rate: u32) -> Self {
        let alpha = (config.high_pass_hz > 0.0 && sample_rate > 0).then(|| {
            let dt = 1.0 / sample_rate as f32;
            let rc = 1.0 / (2.0 * std::f32::consts::PI * config.high_pass_hz);
            rc / (rc + dt)
        });
        Self {
            config,
            alpha,
            prev_input: 0.0,
            prev_output: 0.0,
            gain: None,
            hold: 0,
            attack_samples: (sample_rate as usize / 100).max(1),
        }
    }

    fn filter(&mut self, input: f32) -> f32 {
        let Some(alpha) = self.alpha else {
            return input;
        };
        let output = alpha * (self.prev_output + input - self.prev_input);
        self.prev_input = input;
        self.prev_output = output;
        output
    }

    fn process_chunk(&mut self, chunk: &mut [f32]) {
        let voiced = dbfs(rms(chunk)) >= self.config.gate_threshold_dbfs;
        let target = if voiced {
            self.hold = GATE_HOLD_CHUNKS;
            match self.config.target_peak {
                Some(target) if peak(chunk) > 0.0 => (target / peak(chunk)).min(MAX_NORMALIZE_GAIN),
                _ => 1.0,
            }
        } else if self.hold > 0 {
            // Podtrzymanie: jeszcze jedna paczka z poprzednim wzmocnieniem, potem cisza.
            self.hold -= 1;
            self.gain.unwrap_or(0.0)
        } else {
            0.0
        };
        // Liniowe przejście wzmocnienia w obrębie paczki: brak skoków na granicach.
        let len = chunk.len() as f32;
        match self.gain {
            Some(prev) if prev < target => {
                // Atak: rampa ~10 ms, potem pełne wzmocnienie, żeby nie uciąć pierwszej sylaby.
                let attack = self.attack_samples.min(chunk.len());
                for (i, sample) in chunk.iter_mut().take(attack).enumerate() {
                    *sample *= prev + (target - prev) * (i as f32 + 1.0) / attack as f32;
                }
                for sample in &mut chunk[attack..] {
                    *sample *= target;
                }
            }
            Some(prev) if prev > target => {
                for (i, sample) in chunk.iter_mut().enumerate() {
                    *sample *= prev + (target - prev) * (i as f32 + 1.0) / len;
                }
            }
            _ => {
                for sample in chunk.iter_mut() {
                    *sample *= target;
                }
            }
        }
        self.gain = Some(target);
    }
}

fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f32 = samples.iter().map(|s| s * s).sum();
    (sum / samples.len() as f32).sqrt()
}

fn peak(samples: &[f32]) -> f32 {
    samples.iter().fold(0.0_f32, |max, s| max.max(s.abs()))
}

fn dbfs(amplitude: f32) -> f32 {
    if amplitude > 0.0 {
        20.0 * amplitude.log10()
    } else {
        f32::NEG_INFINITY
    }
}

fn measure_level(samples: &[f32]) -> Level {
    Level {
        rms_dbfs: dbfs(rms(samples)),
        peak_dbfs: dbfs(peak(samples)),
    }
}

/// Potok jednej transmisji głosu na żywo.
pub struct VoicePipeline<S: Sink> {
    _guard: Option<BroadcastGuard>,
    sink: S,
    sample_rate: u32,
    chunk_samples: usize,
    processing: Option<Processor>,
    muted: bool,
    pending: Vec<f32>,
    /// Ostatni błąd wyjścia; znika po udanej wysyłce (komunikat w GUI).
    last_error: Option<SinkError>,
    level: Level,
    stats: VoiceStats,
}

impl<S: Sink> VoicePipeline<S> {
    /// Zajmuje `slot` (druga transmisja → [`AlreadyLive`]) i tworzy potok głosu.
    pub fn start(slot: &BroadcastSlot, sink: S, config: VoiceConfig) -> Result<Self, AlreadyLive> {
        let guard = slot.try_start()?;
        let mut pipeline = Self::new(sink, config);
        pipeline._guard = Some(guard);
        Ok(pipeline)
    }

    /// Potok głosu bez zajmowania gniazda transmisji.
    ///
    /// Gniazdo trzyma właściciel (np. [`crate::live::LiveBroadcast`]), który
    /// tworzy potok wewnątrz własnej transmisji.
    pub fn new(sink: S, config: VoiceConfig) -> Self {
        let sample_rate = config.sample_rate.max(1);
        // ADR-0107: porcje 100–250 ms.
        let chunk_ms = config.chunk_ms.clamp(100, 250);
        let chunk_samples = ((u64::from(sample_rate) * u64::from(chunk_ms)) / 1000).max(1) as usize;
        Self {
            _guard: None,
            sink,
            sample_rate,
            chunk_samples,
            processing: config.processing.map(|p| Processor::new(p, sample_rate)),
            muted: false,
            pending: Vec::with_capacity(chunk_samples),
            last_error: None,
            level: Level::default(),
            stats: VoiceStats::default(),
        }
    }

    /// Kończy transmisję i zwalnia `BroadcastSlot`.
    pub fn stop(self) {}

    /// Pauza mikrofonu: do `Sink` idzie cisza tej samej długości, strumień trwa.
    pub fn mute(&mut self) {
        self.muted = true;
    }

    /// Wznowienie mikrofonu po pauzie.
    pub fn unmute(&mut self) {
        self.muted = false;
    }

    /// Czy mikrofon jest wyciszony.
    pub fn muted(&self) -> bool {
        self.muted
    }

    /// Poziom ostatniej ramki wejścia.
    pub fn level(&self) -> Level {
        self.level
    }

    /// Liczniki do UI.
    pub fn stats(&self) -> VoiceStats {
        self.stats
    }

    /// Ostatni błąd wyjścia (do czytelnego komunikatu w GUI); `None` po sukcesie.
    pub fn last_error(&self) -> Option<&SinkError> {
        self.last_error.as_ref()
    }

    /// Wyjście potoku (np. do sprawdzenia w testach).
    pub fn sink(&self) -> &S {
        &self.sink
    }

    /// Przyjmuje dowolnie długi fragment PCM mono i wysyła pełne porcje do `Sink`.
    pub fn push(&mut self, pcm: &[f32]) {
        if !pcm.is_empty() {
            self.level = measure_level(pcm);
        }
        for &sample in pcm {
            let filtered = match &mut self.processing {
                Some(processor) => processor.filter(sample),
                None => sample,
            };
            // Mute działa per próbka, żeby granica paczki nie przeciekała mowy.
            self.pending.push(if self.muted { 0.0 } else { filtered });
            if self.pending.len() >= self.chunk_samples {
                self.emit_chunk();
            }
        }
    }

    fn emit_chunk(&mut self) {
        let mut chunk =
            std::mem::replace(&mut self.pending, Vec::with_capacity(self.chunk_samples));
        if let Some(processor) = &mut self.processing {
            processor.process_chunk(&mut chunk);
        }
        match self.sink.send(&chunk) {
            Ok(()) => {
                self.stats.sent_samples += chunk.len() as u64;
                self.stats.broadcast_ms =
                    self.stats.sent_samples * 1000 / u64::from(self.sample_rate);
                self.last_error = None;
            }
            Err(error) => {
                self.stats.sink_errors += 1;
                self.last_error = Some(error);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sink::{MemorySink, SinkError};

    fn sine(freq_hz: f32, amplitude: f32, samples: usize) -> Vec<f32> {
        (0..samples)
            .map(|i| amplitude * (std::f32::consts::TAU * freq_hz * i as f32 / 16_000.0).sin())
            .collect()
    }

    fn flatten(chunks: &[Vec<f32>]) -> Vec<f32> {
        chunks.iter().flatten().copied().collect()
    }

    #[test]
    fn pass_through_sends_identical_samples_in_chunks() {
        let slot = BroadcastSlot::new();
        let mut voice =
            VoicePipeline::start(&slot, MemorySink::default(), VoiceConfig::default()).unwrap();
        let input: Vec<f32> = (0..6400).map(|i| (i % 101) as f32 / 100.0 - 0.5).collect();
        voice.push(&input[..3000]);
        assert!(voice.sink().chunks.is_empty(), "niepełna porcja czeka");
        voice.push(&input[3000..]);
        assert_eq!(voice.sink().chunks.len(), 2);
        assert!(voice.sink().chunks.iter().all(|c| c.len() == 3200));
        assert_eq!(flatten(&voice.sink().chunks), input);
        assert_eq!(
            voice.stats(),
            VoiceStats {
                sent_samples: 6400,
                broadcast_ms: 400,
                sink_errors: 0,
            }
        );
    }

    #[test]
    fn mute_sends_silence_of_same_length_and_unmute_resumes() {
        let slot = BroadcastSlot::new();
        let mut voice =
            VoicePipeline::start(&slot, MemorySink::default(), VoiceConfig::default()).unwrap();
        let input = sine(1000.0, 0.4, 3200);
        voice.push(&input);
        voice.mute();
        assert!(voice.muted());
        voice.push(&input);
        voice.unmute();
        assert!(!voice.muted());
        voice.push(&input);
        let chunks = &voice.sink().chunks;
        assert_eq!(chunks.len(), 3);
        assert_eq!(chunks[0], input);
        assert_eq!(chunks[1], vec![0.0; 3200]);
        assert_eq!(chunks[2], input);
        assert_eq!(voice.stats().sent_samples, 9600);
    }

    #[test]
    fn mute_applies_per_sample_across_chunk_boundaries() {
        let slot = BroadcastSlot::new();
        let mut voice =
            VoicePipeline::start(&slot, MemorySink::default(), VoiceConfig::default()).unwrap();
        let input: Vec<f32> = (0..3200).map(|i| (i % 101) as f32 / 100.0 - 0.5).collect();
        voice.push(&input[..1000]);
        voice.mute();
        voice.push(&input[1000..2000]);
        voice.unmute();
        voice.push(&input[2000..]);
        let out = flatten(&voice.sink().chunks);
        assert_eq!(out.len(), 3200);
        assert_eq!(&out[..1000], &input[..1000]);
        assert!(out[1000..2000].iter().all(|&s| s == 0.0), "mute per próbka");
        assert_eq!(&out[2000..], &input[2000..]);
    }

    #[test]
    fn level_reports_known_sine_rms_and_peak() {
        let slot = BroadcastSlot::new();
        let mut voice =
            VoicePipeline::start(&slot, MemorySink::default(), VoiceConfig::default()).unwrap();
        voice.push(&sine(1000.0, 0.5, 3200));
        let level = voice.level();
        assert!((level.peak_dbfs - (-6.0206)).abs() < 0.05, "{level:?}");
        assert!((level.rms_dbfs - (-9.0309)).abs() < 0.05, "{level:?}");
    }

    #[test]
    fn silence_reports_negative_infinity() {
        let slot = BroadcastSlot::new();
        let mut voice =
            VoicePipeline::start(&slot, MemorySink::default(), VoiceConfig::default()).unwrap();
        voice.push(&vec![0.0; 3200]);
        let level = voice.level();
        assert!(level.rms_dbfs.is_infinite() && level.rms_dbfs.is_sign_negative());
        assert!(level.peak_dbfs.is_infinite() && level.peak_dbfs.is_sign_negative());
    }

    #[test]
    fn second_broadcast_is_rejected_and_slot_is_released_on_stop_or_drop() {
        let slot = BroadcastSlot::new();
        let first =
            VoicePipeline::start(&slot, MemorySink::default(), VoiceConfig::default()).unwrap();
        assert!(slot.is_live());
        assert_eq!(
            VoicePipeline::start(&slot, MemorySink::default(), VoiceConfig::default()).err(),
            Some(AlreadyLive)
        );
        first.stop();
        assert!(!slot.is_live());

        let second =
            VoicePipeline::start(&slot, MemorySink::default(), VoiceConfig::default()).unwrap();
        assert!(slot.is_live());
        drop(second);
        assert!(!slot.is_live());
        assert!(VoicePipeline::start(&slot, MemorySink::default(), VoiceConfig::default()).is_ok());
    }

    struct FailOnceSink {
        chunks: Vec<Vec<f32>>,
        fail_next: bool,
    }

    impl Sink for FailOnceSink {
        fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
            if std::mem::take(&mut self.fail_next) {
                return Err(SinkError::Io("symulowany błąd".into()));
            }
            self.chunks.push(pcm.to_vec());
            Ok(())
        }
    }

    #[test]
    fn sink_error_is_counted_and_pipeline_keeps_running() {
        let slot = BroadcastSlot::new();
        let sink = FailOnceSink {
            chunks: Vec::new(),
            fail_next: true,
        };
        let mut voice = VoicePipeline::start(&slot, sink, VoiceConfig::default()).unwrap();
        voice.push(&sine(1000.0, 0.3, 3200));
        assert_eq!(voice.stats().sink_errors, 1);
        assert_eq!(voice.stats().sent_samples, 0);
        assert!(voice.sink().chunks.is_empty());
        voice.push(&sine(1000.0, 0.3, 3200));
        assert_eq!(voice.stats().sink_errors, 1);
        assert_eq!(voice.stats().sent_samples, 3200);
        assert_eq!(voice.stats().broadcast_ms, 200);
        assert_eq!(voice.sink().chunks.len(), 1);
    }

    #[test]
    fn high_pass_filter_removes_dc_and_passes_voice_band() {
        let processing = Processing {
            high_pass_hz: 80.0,
            gate_threshold_dbfs: -120.0,
            target_peak: None,
        };
        let config = VoiceConfig {
            processing: Some(processing),
            ..VoiceConfig::default()
        };
        let slot = BroadcastSlot::new();
        let mut dc = VoicePipeline::start(&slot, MemorySink::default(), config).unwrap();
        dc.push(&vec![1.0; 3200]);
        let out = &dc.sink().chunks[0];
        assert!(out[0] > 0.5, "filtr przepuszcza chwilowo zbocze");
        assert!(out[3199].abs() < 0.001, "DC wygaszone: {}", out[3199]);
        dc.stop();

        let mut tone = VoicePipeline::start(&slot, MemorySink::default(), config).unwrap();
        tone.push(&sine(1000.0, 0.5, 3200));
        let out = &tone.sink().chunks[0];
        assert!(peak(out) > 0.45, "ton 1 kHz przechodzi: {}", peak(out));
    }

    #[test]
    fn chunk_ms_is_clamped_to_adr_range() {
        let slot = BroadcastSlot::new();
        let too_short = VoiceConfig {
            chunk_ms: 10,
            ..VoiceConfig::default()
        };
        let mut fast = VoicePipeline::start(&slot, MemorySink::default(), too_short).unwrap();
        fast.push(&vec![0.1; 1600]);
        assert_eq!(fast.sink().chunks[0].len(), 1600, "min. 100 ms");
        fast.stop();

        let too_long = VoiceConfig {
            chunk_ms: 1000,
            ..VoiceConfig::default()
        };
        let mut slow = VoicePipeline::start(&slot, MemorySink::default(), too_long).unwrap();
        slow.push(&vec![0.1; 3999]);
        assert!(slow.sink().chunks.is_empty(), "max. 250 ms");
        slow.push(&[0.1]);
        assert_eq!(slow.sink().chunks[0].len(), 4000);
    }

    #[test]
    fn disabled_high_pass_is_bit_exact_pass_through() {
        let processing = Processing {
            high_pass_hz: 0.0,
            gate_threshold_dbfs: -120.0,
            target_peak: None,
        };
        let config = VoiceConfig {
            processing: Some(processing),
            ..VoiceConfig::default()
        };
        let slot = BroadcastSlot::new();
        let mut voice = VoicePipeline::start(&slot, MemorySink::default(), config).unwrap();
        // Różne rzędy wielkości: przy alpha = 1.0 zaokrąglenie f32 gubi małą próbkę.
        let input: Vec<f32> = (0..3200)
            .map(|i| if i % 2 == 0 { 1.0e8 } else { 1.0 })
            .collect();
        voice.push(&input);
        assert_eq!(flatten(&voice.sink().chunks), input);
    }

    #[test]
    fn gain_changes_are_ramped_across_chunk_boundaries() {
        let processing = Processing {
            high_pass_hz: 0.0,
            gate_threshold_dbfs: -30.0,
            target_peak: Some(0.5),
        };
        let config = VoiceConfig {
            processing: Some(processing),
            ..VoiceConfig::default()
        };
        let slot = BroadcastSlot::new();
        let mut voice = VoicePipeline::start(&slot, MemorySink::default(), config).unwrap();
        let inputs = [1.0_f32, 0.001, 0.001, 0.5];
        for amplitude in inputs {
            voice.push(&vec![amplitude; 3200]);
        }
        let out = flatten(&voice.sink().chunks);
        for (boundary, (prev_in, next_in)) in [
            (3200, (1.0, 0.001)),
            (6400, (0.001, 0.001)),
            (9600, (0.001, 0.5)),
        ] {
            let prev_gain = out[boundary - 1] / prev_in;
            let next_gain = out[boundary] / next_in;
            let jump = (next_gain - prev_gain).abs();
            assert!(jump < 0.01, "skok wzmocnienia {jump} na granicy {boundary}");
        }
    }

    #[test]
    fn gate_hold_keeps_quiet_tail_after_speech() {
        let processing = Processing {
            high_pass_hz: 0.0,
            gate_threshold_dbfs: -30.0,
            target_peak: None,
        };
        let config = VoiceConfig {
            processing: Some(processing),
            ..VoiceConfig::default()
        };
        let slot = BroadcastSlot::new();
        let mut voice = VoicePipeline::start(&slot, MemorySink::default(), config).unwrap();
        let quiet = sine(1000.0, 0.001, 3200);
        voice.push(&sine(1000.0, 0.5, 3200));
        voice.push(&quiet);
        voice.push(&quiet);
        voice.push(&quiet);
        assert_eq!(
            voice.sink().chunks[1],
            quiet,
            "paczka podtrzymania zachowuje pełne wzmocnienie"
        );
        assert!(
            peak(&voice.sink().chunks[2]) > 0.0,
            "ogon słowa nie jest zerowany"
        );
        assert!(
            peak(&voice.sink().chunks[2]) < peak(&quiet),
            "kolejna paczka wygasa"
        );
        assert_eq!(voice.sink().chunks[3], vec![0.0; 3200]);
    }

    #[test]
    fn gate_attack_reaches_full_gain_within_ten_ms() {
        let processing = Processing {
            high_pass_hz: 0.0,
            gate_threshold_dbfs: -30.0,
            target_peak: None,
        };
        let config = VoiceConfig {
            processing: Some(processing),
            ..VoiceConfig::default()
        };
        let slot = BroadcastSlot::new();
        let mut voice = VoicePipeline::start(&slot, MemorySink::default(), config).unwrap();
        voice.push(&sine(1000.0, 0.001, 3200));
        let speech = sine(1000.0, 0.5, 3200);
        voice.push(&speech);
        let attack = 160; // 10 ms przy 16 kHz
        let out = &voice.sink().chunks[1];
        for i in attack..speech.len() {
            assert_eq!(out[i], speech[i], "po ataku pełne wzmocnienie (i={i})");
        }
    }

    #[test]
    fn noise_gate_zeroes_quiet_chunk_and_keeps_loud_one() {
        let processing = Processing {
            high_pass_hz: 0.0,
            gate_threshold_dbfs: -30.0,
            target_peak: None,
        };
        let config = VoiceConfig {
            processing: Some(processing),
            ..VoiceConfig::default()
        };
        let slot = BroadcastSlot::new();
        let mut voice = VoicePipeline::start(&slot, MemorySink::default(), config).unwrap();
        voice.push(&sine(1000.0, 0.001, 3200));
        voice.push(&sine(1000.0, 0.5, 3200));
        assert_eq!(voice.sink().chunks[0], vec![0.0; 3200]);
        assert!(peak(&voice.sink().chunks[1]) > 0.49);
    }

    #[test]
    fn normalization_brings_peak_to_target() {
        let processing = Processing {
            high_pass_hz: 0.0,
            gate_threshold_dbfs: -120.0,
            target_peak: Some(0.9),
        };
        let config = VoiceConfig {
            processing: Some(processing),
            ..VoiceConfig::default()
        };
        let slot = BroadcastSlot::new();
        let mut voice = VoicePipeline::start(&slot, MemorySink::default(), config).unwrap();
        voice.push(&sine(1000.0, 0.25, 3200));
        let out_peak = peak(&voice.sink().chunks[0]);
        assert!((out_peak - 0.9).abs() < 0.001, "{out_peak}");
    }
}
