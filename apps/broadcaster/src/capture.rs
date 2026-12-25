//! Przechwytywanie dźwięku z wejścia audio (issue #607).
//!
//! Warstwa sprzętowa (`cpal`) jest oddzielona od czystej logiki: resampling do
//! 16 kHz mono, bufor pierścieniowy, miernik poziomu i nagrywarka testowa nie
//! wymagają urządzeń i są testowane bez sprzętu.

use std::collections::VecDeque;
use std::error::Error;
use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

/// Docelowa częstotliwość próbkowania potoku (16 kHz mono).
pub const TARGET_SAMPLE_RATE: u32 = 16_000;

/// Liczba próbek 10-sekundowego nagrania testowego (16 kHz mono).
pub const TEST_RECORDING_SAMPLES: usize = 16_000 * 10;

/// Rodzaj wejścia audio rozpoznany po nazwie urządzenia.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AudioDeviceKind {
    /// Mikrofon wbudowany lub zwykłe wejście.
    Microphone,
    /// Wejście USB.
    Usb,
    /// Wejście liniowe / jack 3.5 mm.
    Jack,
}

/// Rozpoznaje rodzaj wejścia po nazwie urządzenia (bez rozróżniania wielkości liter).
pub fn classify_device_kind(name: &str) -> AudioDeviceKind {
    let lower = name.to_lowercase();
    if lower.contains("usb") {
        AudioDeviceKind::Usb
    } else if ["line", "jack", "aux", "3.5"]
        .iter()
        .any(|hint| lower.contains(hint))
    {
        AudioDeviceKind::Jack
    } else {
        AudioDeviceKind::Microphone
    }
}

/// Informacja o wejściowym urządzeniu audio.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InputDeviceInfo {
    /// Identyfikator urządzenia (nazwa systemowa).
    pub id: String,
    /// Czytelna nazwa urządzenia.
    pub name: String,
    /// Rodzaj wejścia rozpoznany po nazwie.
    pub kind: AudioDeviceKind,
    /// Czy to domyślne urządzenie wejściowe systemu.
    pub is_default: bool,
}

/// Błąd przechwytywania dźwięku.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CaptureError {
    /// Nie znaleziono urządzenia o podanym identyfikatorze.
    DeviceNotFound(String),
    /// Urządzenie zostało odłączone w trakcie pracy.
    Disconnected(String),
    /// Nie udało się uruchomić strumienia audio.
    StreamFailed(String),
}

impl fmt::Display for CaptureError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::DeviceNotFound(id) => write!(f, "Nie znaleziono urządzenia wejściowego: {id}"),
            Self::Disconnected(reason) => {
                write!(f, "Urządzenie audio zostało odłączone: {reason}")
            }
            Self::StreamFailed(reason) => {
                write!(f, "Nie udało się uruchomić strumienia audio: {reason}")
            }
        }
    }
}

impl Error for CaptureError {}

/// Sekcja biquada (direct form II transposed) filtra dolnoprzepustowego.
///
/// Stan (`z1`, `z2`) jest częścią struktury, więc filtr działa strumieniowo:
/// kolejne bloki sygnału sklejają się bez trzasków na granicach.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl Biquad {
    /// Dolnoprzepustowy Butterworth (wzory RBJ) o częstotliwości odcięcia i dobroci `q`.
    fn low_pass(rate: u32, cutoff_hz: f32, q: f32) -> Self {
        let w0 = 2.0 * std::f32::consts::PI * cutoff_hz / rate as f32;
        let cos = w0.cos();
        let alpha = w0.sin() / (2.0 * q);
        let a0 = 1.0 + alpha;
        Self {
            b0: (1.0 - cos) / 2.0 / a0,
            b1: (1.0 - cos) / a0,
            b2: (1.0 - cos) / 2.0 / a0,
            a1: -2.0 * cos / a0,
            a2: (1.0 - alpha) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    fn process(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

/// Dobroci sekcji Butterwortha 4. rzędu (kaskada dwóch biquadów).
const BUTTERWORTH_4_Q: [f32; 2] = [0.541_196_1, 1.306_563];

/// Stanowy resampler liniowy do mono f32, domyślnie 16 kHz.
///
/// Przy decymacji (źródło > cel) przed interpolacją działa kaskada dwóch
/// biquadów Butterwortha 4. rzędu z odcięciem 0,45 × cel, żeby nie aliasować
/// składowych powyżej pasma docelowego.
///
/// Faza ułamkowa i poprzednia próbka są zachowywane między wywołaniami, więc
/// kolejne fragmenty sygnału sklejają się bez skoków i trzasków.
#[derive(Debug, Clone)]
pub struct Resampler {
    channels: u16,
    ratio: f64,
    phase: f64,
    prev: f32,
    started: bool,
    anti_alias: Option<[Biquad; 2]>,
}

impl Resampler {
    /// Tworzy resampler do 16 kHz ze źródłową częstotliwością i liczbą kanałów.
    pub fn new(src_rate: u32, channels: u16) -> Result<Self, CaptureError> {
        Self::to_rate(src_rate, channels, TARGET_SAMPLE_RATE)
    }

    /// Tworzy resampler do podanej częstotliwości (dźwięk dla słuchacza, ADR-0131).
    pub fn to_rate(src_rate: u32, channels: u16, target_rate: u32) -> Result<Self, CaptureError> {
        if src_rate == 0 || target_rate == 0 {
            return Err(CaptureError::StreamFailed(
                "Częstotliwość próbkowania nie może być zerowa".to_string(),
            ));
        }
        if channels == 0 {
            return Err(CaptureError::StreamFailed(
                "Liczba kanałów nie może być zerowa".to_string(),
            ));
        }
        // Filtr antyaliasingowy tylko przy decymacji; przy interpolacji nie ma czego usuwać.
        let anti_alias = (src_rate > target_rate).then(|| {
            let cutoff_hz = 0.45 * target_rate as f32;
            BUTTERWORTH_4_Q.map(|q| Biquad::low_pass(src_rate, cutoff_hz, q))
        });
        Ok(Self {
            channels,
            ratio: f64::from(src_rate) / f64::from(target_rate),
            phase: 0.0,
            prev: 0.0,
            started: false,
            anti_alias,
        })
    }

    /// Przetwarza próbki f32 przeplatane kanałami, dopisując wynik do `out`.
    pub fn process_f32(&mut self, interleaved: &[f32], out: &mut Vec<f32>) {
        for frame in interleaved.chunks_exact(usize::from(self.channels)) {
            let mono = frame.iter().sum::<f32>() / f32::from(self.channels);
            self.push_mono(mono, out);
        }
    }

    /// Przetwarza próbki i16 przeplatane kanałami, dopisując wynik do `out`.
    pub fn process_i16(&mut self, interleaved: &[i16], out: &mut Vec<f32>) {
        for frame in interleaved.chunks_exact(usize::from(self.channels)) {
            let mono = frame
                .iter()
                .map(|sample| f32::from(*sample) / 32768.0)
                .sum::<f32>()
                / f32::from(self.channels);
            self.push_mono(mono, out);
        }
    }

    /// Przetwarza próbki u16 przeplatane kanałami, dopisując wynik do `out`.
    pub fn process_u16(&mut self, interleaved: &[u16], out: &mut Vec<f32>) {
        for frame in interleaved.chunks_exact(usize::from(self.channels)) {
            let mono = frame
                .iter()
                .map(|sample| (f32::from(*sample) - 32768.0) / 32768.0)
                .sum::<f32>()
                / f32::from(self.channels);
            self.push_mono(mono, out);
        }
    }

    /// Dopisuje jedną próbkę mono, interpolując między poprzednią a bieżącą.
    fn push_mono(&mut self, sample: f32, out: &mut Vec<f32>) {
        // Filtr antyaliasingowy działa na strumieniu źródłowym, przed decymacją.
        let sample = match &mut self.anti_alias {
            Some(sections) => sections
                .iter_mut()
                .fold(sample, |value, section| section.process(value)),
            None => sample,
        };
        if !self.started {
            self.started = true;
            self.prev = sample;
            out.push(sample);
            self.phase = self.ratio;
            return;
        }
        while self.phase < 1.0 {
            out.push(self.prev + (sample - self.prev) * self.phase as f32);
            self.phase += self.ratio;
        }
        self.phase -= 1.0;
        self.prev = sample;
    }
}

/// Bufor pierścieniowy PCM współdzielony między wątkiem audio a odbiorcą.
#[derive(Clone)]
pub struct PcmRingBuffer {
    inner: Arc<Mutex<VecDeque<f32>>>,
    capacity: usize,
}

impl PcmRingBuffer {
    /// Tworzy bufor o stałej pojemności (minimum 1).
    pub fn new(capacity: usize) -> Self {
        let capacity = capacity.max(1);
        Self {
            inner: Arc::new(Mutex::new(VecDeque::with_capacity(capacity))),
            capacity,
        }
    }

    /// Blokuje bufor; zatruty mutex nadal zwraca dane.
    fn lock(&self) -> MutexGuard<'_, VecDeque<f32>> {
        self.inner.lock().unwrap_or_else(|error| error.into_inner())
    }

    /// Dopisuje próbki, odrzucając najstarsze przy przepełnieniu.
    ///
    /// Zwraca liczbę odrzuconych próbek.
    pub fn push_slice(&self, samples: &[f32]) -> usize {
        let mut buffer = self.lock();
        let mut dropped = 0;
        for &sample in samples {
            if buffer.len() >= self.capacity {
                buffer.pop_front();
                dropped += 1;
            }
            buffer.push_back(sample);
        }
        dropped
    }

    /// Pobiera najwyżej `max_samples` najstarszych próbek.
    pub fn drain_chunk(&self, max_samples: usize) -> Vec<f32> {
        let mut buffer = self.lock();
        let count = max_samples.min(buffer.len());
        buffer.drain(..count).collect()
    }

    /// Liczba próbek w buforze.
    pub fn len(&self) -> usize {
        self.lock().len()
    }

    /// Czy bufor jest pusty.
    pub fn is_empty(&self) -> bool {
        self.lock().is_empty()
    }

    /// Czyści bufor.
    pub fn clear(&self) {
        self.lock().clear();
    }
}

/// Poziom RMS sygnału w zakresie 0.0..=1.0 (0.0 dla pustej ramki).
pub fn rms_level(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f32 = samples.iter().map(|sample| sample * sample).sum();
    (sum / samples.len() as f32).sqrt().clamp(0.0, 1.0)
}

/// Nagrywarka testowa zbierająca ograniczoną liczbę próbek.
#[derive(Debug, Clone)]
pub struct TestRecorder {
    samples: Vec<f32>,
    max_samples: usize,
}

impl TestRecorder {
    /// Tworzy nagrywarkę o zadanym limicie próbek.
    pub fn new(max_samples: usize) -> Self {
        Self {
            samples: Vec::with_capacity(max_samples),
            max_samples,
        }
    }

    /// Dopisuje próbki; po osiągnięciu limitu dalsze są ignorowane.
    pub fn push(&mut self, samples: &[f32]) {
        let remaining = self.max_samples.saturating_sub(self.samples.len());
        self.samples
            .extend_from_slice(&samples[..samples.len().min(remaining)]);
    }

    /// Postęp nagrania w zakresie 0.0..=1.0.
    pub fn progress_ratio(&self) -> f32 {
        if self.max_samples == 0 {
            return 1.0;
        }
        (self.samples.len() as f32 / self.max_samples as f32).clamp(0.0, 1.0)
    }

    /// Czy zebrano pełny limit próbek.
    pub fn is_complete(&self) -> bool {
        self.samples.len() >= self.max_samples
    }

    /// Zebrane próbki.
    pub fn samples(&self) -> &[f32] {
        &self.samples
    }

    /// Czyści nagranie.
    pub fn reset(&mut self) {
        self.samples.clear();
    }
}

impl Default for TestRecorder {
    fn default() -> Self {
        Self::new(TEST_RECORDING_SAMPLES)
    }
}

/// Listuje wejściowe urządzenia audio dostępne w systemie.
pub fn list_input_devices() -> Result<Vec<InputDeviceInfo>, CaptureError> {
    let host = cpal::default_host();
    let default_name = host
        .default_input_device()
        .and_then(|device| device.name().ok());
    let devices = host
        .input_devices()
        .map_err(|error| CaptureError::StreamFailed(error.to_string()))?;
    let mut result = Vec::new();
    for device in devices {
        let Ok(name) = device.name() else {
            continue;
        };
        result.push(InputDeviceInfo {
            kind: classify_device_kind(&name),
            is_default: default_name.as_deref() == Some(name.as_str()),
            id: name.clone(),
            name,
        });
    }
    Ok(result)
}

/// Konwersja próbki cpal do f32.
trait ToF32 {
    /// Zamienia próbkę na f32 w zakresie -1.0..=1.0.
    fn as_f32(&self) -> f32;
}

impl ToF32 for f32 {
    fn as_f32(&self) -> f32 {
        *self
    }
}

impl ToF32 for i16 {
    fn as_f32(&self) -> f32 {
        f32::from(*self) / 32768.0
    }
}

impl ToF32 for u16 {
    fn as_f32(&self) -> f32 {
        (f32::from(*self) - 32768.0) / 32768.0
    }
}

/// Buduje i uruchamia strumień wejściowy dla danego formatu próbek.
fn build_stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    mut resampler: Resampler,
    buffer: PcmRingBuffer,
    disconnected: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<CaptureError>>>,
) -> Result<cpal::Stream, CaptureError>
where
    T: cpal::SizedSample + ToF32 + 'static,
{
    let data_flag = Arc::clone(&disconnected);
    let error_flag = Arc::clone(&disconnected);
    let error_slot = Arc::clone(&last_error);
    let mut raw = Vec::new();
    let mut mono = Vec::new();
    let stream = device
        .build_input_stream(
            config,
            move |data: &[T], _info: &cpal::InputCallbackInfo| {
                if data_flag.load(Ordering::Relaxed) {
                    return;
                }
                raw.clear();
                raw.extend(data.iter().map(|sample| sample.as_f32()));
                mono.clear();
                resampler.process_f32(&raw, &mut mono);
                buffer.push_slice(&mono);
            },
            move |error| {
                error_flag.store(true, Ordering::Relaxed);
                let mut slot = error_slot
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                *slot = Some(CaptureError::Disconnected(error.to_string()));
            },
            None,
        )
        .map_err(|error| CaptureError::StreamFailed(error.to_string()))?;
    stream
        .play()
        .map_err(|error| CaptureError::StreamFailed(error.to_string()))?;
    Ok(stream)
}

/// Otwiera strumień wejściowy dla wskazanego lub domyślnego urządzenia.
///
/// Zwraca identyfikator aktywnego urządzenia i uruchomiony strumień.
fn open_stream(
    device_id: Option<&str>,
    rate: u32,
    buffer: PcmRingBuffer,
    disconnected: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<CaptureError>>>,
) -> Result<(String, cpal::Stream), CaptureError> {
    let host = cpal::default_host();
    let (device, active_id) = match device_id {
        Some(id) => {
            let device = host
                .input_devices()
                .map_err(|error| CaptureError::StreamFailed(error.to_string()))?
                .find(|device| device.name().map(|name| name == id).unwrap_or(false))
                .ok_or_else(|| CaptureError::DeviceNotFound(id.to_string()))?;
            (device, id.to_string())
        }
        None => {
            let device = host.default_input_device().ok_or_else(|| {
                CaptureError::DeviceNotFound("domyślne urządzenie wejściowe".to_string())
            })?;
            let id = device
                .name()
                .map_err(|error| CaptureError::StreamFailed(error.to_string()))?;
            (device, id)
        }
    };
    let supported = device
        .default_input_config()
        .map_err(|error| CaptureError::StreamFailed(error.to_string()))?;
    let sample_format = supported.sample_format();
    let config = supported.config();
    let resampler = Resampler::to_rate(config.sample_rate.0, config.channels, rate)?;
    let stream = match sample_format {
        cpal::SampleFormat::F32 => build_stream::<f32>(
            &device,
            &config,
            resampler,
            buffer,
            disconnected,
            last_error,
        )?,
        cpal::SampleFormat::I16 => build_stream::<i16>(
            &device,
            &config,
            resampler,
            buffer,
            disconnected,
            last_error,
        )?,
        cpal::SampleFormat::U16 => build_stream::<u16>(
            &device,
            &config,
            resampler,
            buffer,
            disconnected,
            last_error,
        )?,
        other => {
            return Err(CaptureError::StreamFailed(format!(
                "Nieobsługiwany format próbek: {other:?}"
            )));
        }
    };
    Ok((active_id, stream))
}

/// Przechwytywanie dźwięku z urządzenia wejściowego przez cpal.
pub struct CpalCapture {
    device_id: String,
    rate: u32,
    buffer: PcmRingBuffer,
    stream: Option<cpal::Stream>,
    disconnected: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<CaptureError>>>,
}

impl CpalCapture {
    /// Uruchamia przechwytywanie z wskazanego urządzenia (albo domyślnego); próbki
    /// wychodzą z częstotliwością `rate`.
    pub fn start(
        device_id: Option<&str>,
        rate: u32,
        buffer_capacity: usize,
    ) -> Result<Self, CaptureError> {
        let buffer = PcmRingBuffer::new(buffer_capacity);
        let disconnected = Arc::new(AtomicBool::new(false));
        let last_error = Arc::new(Mutex::new(None));
        let (active_id, stream) = open_stream(
            device_id,
            rate,
            buffer.clone(),
            Arc::clone(&disconnected),
            Arc::clone(&last_error),
        )?;
        Ok(Self {
            device_id: active_id,
            rate,
            buffer,
            stream: Some(stream),
            disconnected,
            last_error,
        })
    }

    /// Współdzielony bufor PCM (ten sam uchwyt co w strumieniu).
    pub fn buffer(&self) -> PcmRingBuffer {
        self.buffer.clone()
    }

    /// Identyfikator aktywnego urządzenia.
    pub fn active_device(&self) -> &str {
        &self.device_id
    }

    /// Ostatni błąd strumienia, jeśli wystąpił.
    pub fn error(&self) -> Option<CaptureError> {
        self.last_error
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    /// Czy urządzenie zostało odłączone.
    pub fn is_disconnected(&self) -> bool {
        self.disconnected.load(Ordering::Relaxed)
    }

    /// Przełącza na inne urządzenie wejściowe.
    ///
    /// Stary strumień jest zatrzymywany przed otwarciem nowego; bufor PCM
    /// pozostaje ten sam. Przy błędzie strumień zostaje zatrzymany, a błąd
    /// jest zapisany w `error()`.
    pub fn switch_device(&mut self, device_id: &str) -> Result<(), CaptureError> {
        self.stop();
        *self
            .last_error
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
        self.disconnected.store(false, Ordering::Relaxed);
        match open_stream(
            Some(device_id),
            self.rate,
            self.buffer.clone(),
            Arc::clone(&self.disconnected),
            Arc::clone(&self.last_error),
        ) {
            Ok((active_id, stream)) => {
                self.device_id = active_id;
                self.stream = Some(stream);
                Ok(())
            }
            Err(error) => {
                *self
                    .last_error
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(error.clone());
                Err(error)
            }
        }
    }

    /// Zatrzymuje przechwytywanie.
    pub fn stop(&mut self) {
        self.stream = None;
    }
}

impl Drop for CpalCapture {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::PI;
    use std::sync::atomic::AtomicBool;
    use std::sync::{Arc, Mutex};

    /// Największa różnica między sąsiednimi próbkami (miara nieciągłości).
    fn max_adjacent_delta(samples: &[f32]) -> f32 {
        samples
            .windows(2)
            .map(|pair| (pair[1] - pair[0]).abs())
            .fold(0.0, f32::max)
    }

    /// RMS sygnału (bez ograniczania zakresu, do porównań amplitudy).
    fn raw_rms(samples: &[f32]) -> f32 {
        (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
    }

    #[test]
    fn classify_device_kind_mic_usb_and_jack() {
        assert_eq!(
            classify_device_kind("Mikrofon (Realtek)"),
            AudioDeviceKind::Microphone
        );
        assert_eq!(
            classify_device_kind("USB Audio Device"),
            AudioDeviceKind::Usb
        );
        assert_eq!(
            classify_device_kind("Line In (3.5 mm jack)"),
            AudioDeviceKind::Jack
        );
        assert_eq!(classify_device_kind("AUX input"), AudioDeviceKind::Jack);
        assert_eq!(classify_device_kind("Mikrofon USB"), AudioDeviceKind::Usb);
    }

    #[test]
    fn resampler_48khz_stereo_sine_is_continuous() {
        let source_rate = 48_000;
        let frames = source_rate;
        let mut interleaved = Vec::with_capacity(frames as usize * 2);
        for frame in 0..frames {
            let value = 0.5 * (2.0 * PI * 440.0 * frame as f32 / source_rate as f32).sin();
            interleaved.push(value);
            interleaved.push(value);
        }

        let mut resampler = Resampler::new(source_rate, 2).expect("resampler stereo");
        let mut out = Vec::new();
        let chunk_frames = 513;
        let mut offset = 0;
        while offset < frames as usize {
            let end = (offset + chunk_frames).min(frames as usize);
            resampler.process_f32(&interleaved[offset * 2..end * 2], &mut out);
            offset = end;
        }

        assert_eq!(out.len(), 16_000);
        assert!(out.iter().all(|sample| sample.is_finite()));
        let amplitude = out.iter().fold(0.0f32, |max, sample| max.max(sample.abs()));
        assert!((amplitude - 0.5).abs() < 0.02, "amplituda {amplitude}");
        let rms = raw_rms(&out);
        assert!((rms - 0.5 / 2.0_f32.sqrt()).abs() < 0.02, "RMS {rms}");
        let delta = max_adjacent_delta(&out);
        assert!(delta < 0.12, "skok między próbkami {delta}");
    }

    #[test]
    fn resampler_44100_mono_i16_and_u16() {
        let source_rate = 44_100;
        let samples: Vec<f32> = (0..source_rate)
            .map(|n| 0.4 * (2.0 * PI * 220.0 * n as f32 / source_rate as f32).sin())
            .collect();
        let as_i16: Vec<i16> = samples.iter().map(|s| (s * 32767.0) as i16).collect();
        let as_u16: Vec<u16> = as_i16.iter().map(|s| (*s as i32 + 32768) as u16).collect();

        let mut i16_resampler = Resampler::new(source_rate, 1).expect("resampler i16");
        let mut u16_resampler = Resampler::new(source_rate, 1).expect("resampler u16");
        let mut i16_out = Vec::new();
        let mut u16_out = Vec::new();
        let chunk = 777;
        for start in (0..as_i16.len()).step_by(chunk) {
            let end = (start + chunk).min(as_i16.len());
            i16_resampler.process_i16(&as_i16[start..end], &mut i16_out);
            u16_resampler.process_u16(&as_u16[start..end], &mut u16_out);
        }

        assert!(
            (i16_out.len() as i64 - 16_000).abs() <= 1,
            "długość {}",
            i16_out.len()
        );
        assert_eq!(i16_out.len(), u16_out.len());
        let max_diff = i16_out
            .iter()
            .zip(&u16_out)
            .map(|(a, b)| (a - b).abs())
            .fold(0.0, f32::max);
        assert!(max_diff < 1e-5, "różnica i16/u16 {max_diff}");
        let delta = max_adjacent_delta(&i16_out);
        assert!(delta < 0.08, "skok między próbkami {delta}");
    }

    #[test]
    fn resampler_rejects_zero_rate_or_channels() {
        assert!(matches!(
            Resampler::new(0, 1),
            Err(CaptureError::StreamFailed(_))
        ));
        assert!(matches!(
            Resampler::new(48_000, 0),
            Err(CaptureError::StreamFailed(_))
        ));
        assert!(Resampler::new(48_000, 2).is_ok());
    }

    #[test]
    fn ring_buffer_drops_oldest_when_full() {
        let ring = PcmRingBuffer::new(4);
        assert_eq!(ring.push_slice(&[1.0, 2.0]), 0);
        assert_eq!(ring.push_slice(&[3.0, 4.0, 5.0]), 1);
        assert_eq!(ring.len(), 4);
        assert_eq!(ring.drain_chunk(10), vec![2.0, 3.0, 4.0, 5.0]);
        assert!(ring.is_empty());

        ring.push_slice(&[7.0]);
        assert_eq!(ring.len(), 1);
        ring.clear();
        assert_eq!(ring.len(), 0);

        // Pojemność minimum 1.
        let tiny = PcmRingBuffer::new(0);
        assert_eq!(tiny.push_slice(&[1.0, 2.0]), 1);
        assert_eq!(tiny.drain_chunk(5), vec![2.0]);
    }

    #[test]
    fn rms_level_bounds_and_empty() {
        assert_eq!(rms_level(&[]), 0.0);
        assert!((rms_level(&[0.5, -0.5, 0.5, -0.5]) - 0.5).abs() < 1e-6);
        assert_eq!(rms_level(&[1.0, 1.0]), 1.0);
        // Wartości powyżej zakresu są ograniczane.
        assert_eq!(rms_level(&[2.0, 2.0]), 1.0);
    }

    #[test]
    fn test_recorder_caps_at_max_samples_and_tracks_progress() {
        let mut recorder = TestRecorder::new(4);
        assert_eq!(recorder.progress_ratio(), 0.0);
        assert!(!recorder.is_complete());

        recorder.push(&[1.0, 2.0, 3.0]);
        assert_eq!(recorder.samples(), &[1.0, 2.0, 3.0]);
        assert!((recorder.progress_ratio() - 0.75).abs() < 1e-6);

        recorder.push(&[4.0, 5.0, 6.0]);
        assert_eq!(recorder.samples(), &[1.0, 2.0, 3.0, 4.0]);
        assert!(recorder.is_complete());
        assert_eq!(recorder.progress_ratio(), 1.0);

        recorder.reset();
        assert!(recorder.samples().is_empty());
        assert_eq!(recorder.progress_ratio(), 0.0);

        // Domyślnie 10 sekund przy 16 kHz.
        let mut default_recorder = TestRecorder::default();
        default_recorder.push(&vec![0.0; TEST_RECORDING_SAMPLES]);
        assert!(default_recorder.is_complete());
    }

    #[test]
    fn disconnect_state_flag_reports_error_without_panic() {
        let capture = CpalCapture {
            device_id: "test".to_string(),
            rate: TARGET_SAMPLE_RATE,
            buffer: PcmRingBuffer::new(8),
            stream: None,
            disconnected: Arc::new(AtomicBool::new(true)),
            last_error: Arc::new(Mutex::new(Some(CaptureError::Disconnected(
                "urządzenie odłączone".to_string(),
            )))),
        };
        assert!(capture.is_disconnected());
        assert_eq!(
            capture.error(),
            Some(CaptureError::Disconnected(
                "urządzenie odłączone".to_string()
            ))
        );

        // Zatruty mutex nie może wywołać paniki przy odczycie.
        let slot = Arc::clone(&capture.last_error);
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
            let _guard = slot.lock().expect("blokada");
            panic!("celowe zatrucie w teście");
        }));
        assert!(capture.error().is_some());
    }
}
