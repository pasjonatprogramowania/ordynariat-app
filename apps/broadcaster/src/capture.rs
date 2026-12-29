//! Przechwytywanie dźwięku z wejścia audio (issue #607).
//!
//! Warstwa sprzętowa (`cpal`) jest oddzielona od czystej logiki: resampling do
//! 16 kHz mono, bufor pierścieniowy, miernik poziomu i nagrywarka testowa nie
//! wymagają urządzeń i są testowane bez sprzętu.

use std::collections::VecDeque;
use std::error::Error;
use std::fmt;
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use crate::session_log;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

/// Docelowa częstotliwość próbkowania potoku (16 kHz mono).
pub const TARGET_SAMPLE_RATE: u32 = 16_000;

/// Liczba próbek 10-sekundowego nagrania testowego (16 kHz mono).
pub const TEST_RECORDING_SAMPLES: usize = 16_000 * 10;

/// Najdłuższa porcja (w ramkach) przetwarzana naraz w callbacku audio. Dłuższe dane idą
/// w kilku porcjach, więc bufor roboczy ma stały rozmiar i callback nie alokuje pamięci.
const CALLBACK_FRAMES: usize = 1024;
/// Najczęściej co ile zmiana kanału trafia do dziennika sesji.
const CHANNEL_LOG_INTERVAL: Duration = Duration::from_secs(10);

/// Kanał wejścia wybrany przez użytkownika (od 1); 0 = automatycznie.
///
/// Jeden na proces, jak dziennik sesji: callback audio czyta go bez blokad, więc wybór
/// działa od razu także w trakcie transmisji i w teście mikrofonu.
static INPUT_CHANNEL: AtomicU16 = AtomicU16::new(0);

/// Ustawia kanał wejścia (od 1); `None` = najgłośniejszy kanał.
pub fn set_input_channel(channel: Option<u16>) {
    INPUT_CHANNEL.store(channel.unwrap_or(0), Ordering::Relaxed);
}

/// Kanał wejścia wybrany przez użytkownika (od 1); `None` = najgłośniejszy kanał.
pub fn input_channel() -> Option<u16> {
    Some(INPUT_CHANNEL.load(Ordering::Relaxed)).filter(|channel| *channel > 0)
}

/// Informacja o wejściowym urządzeniu audio.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InputDeviceInfo {
    /// Identyfikator urządzenia (nazwa systemowa).
    pub id: String,
    /// Czytelna nazwa urządzenia.
    pub name: String,
    /// Czy to domyślne urządzenie wejściowe systemu.
    pub is_default: bool,
    /// Liczba kanałów; 0, gdy system jej nie podał.
    pub channels: u16,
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

/// Co ile sekund (jako dzielnik częstotliwości) porównujemy kanały: 1/100 s.
const PICK_HOPS_PER_SECOND: u32 = 100;
/// Wygaszanie energii na krok 10 ms: stała czasowa 100 ms, czyli okno ok. 200 ms.
const PICK_DECAY: f32 = 0.904_837_4;
/// Przewaga energii, od której zmieniamy kanał (4 razy = 6 dB).
const PICK_ADVANTAGE: f32 = 4.0;
/// Cisza (-70 dBFS): szum pustego kanału nie wygrywa z wyciszonym głosem.
const PICK_MIN_ENERGY: f32 = 1e-7;
/// Przejście między kanałami trwa 1/50 s (20 ms).
const PICK_FADES_PER_SECOND: u32 = 50;

/// Wybiera z ramki jeden kanał: wskazany przez użytkownika albo najgłośniejszy (#962).
///
/// Średnia kanałów gubiła głos: przeciwne fazy z wyjścia symetrycznego miksera znoszą się
/// do zera, a puste kanały ściszają resztę. Pamięć przydziela tylko [`ChannelPicker::new`].
#[derive(Debug, Clone)]
struct ChannelPicker {
    /// Suma i suma kwadratów próbek każdego kanału w bieżącym kroku.
    hop: Vec<(f32, f32)>,
    /// Wygładzona energia każdego kanału (bez składowej stałej).
    energy: Vec<f32>,
    hop_frames: u32,
    hop_filled: u32,
    /// Kanał wskazany przez użytkownika (od zera).
    manual: Option<usize>,
    active: usize,
    previous: usize,
    fade_frames: u32,
    fade_left: u32,
    started: bool,
}

impl ChannelPicker {
    fn new(rate: u32, channels: u16) -> Self {
        let channels = usize::from(channels);
        Self {
            hop: vec![(0.0, 0.0); channels],
            energy: vec![0.0; channels],
            hop_frames: (rate / PICK_HOPS_PER_SECOND).max(1),
            hop_filled: 0,
            manual: None,
            active: 0,
            previous: 0,
            fade_frames: (rate / PICK_FADES_PER_SECOND).max(1),
            fade_left: 0,
            started: false,
        }
    }

    /// Ustawia wybór użytkownika (kanał od 1). Kanał, którego urządzenie nie ma, znaczy
    /// wybór automatyczny: ustawienie mogło zostać po innym urządzeniu.
    fn set_manual(&mut self, channel: Option<u16>) {
        self.manual = channel
            .and_then(|channel| usize::from(channel).checked_sub(1))
            .filter(|channel| *channel < self.energy.len());
        if let (false, Some(channel)) = (self.started, self.manual) {
            self.active = channel;
        }
    }

    /// Próbka mono z jednej ramki.
    fn next<T: ToF32>(&mut self, frame: &[T]) -> f32 {
        self.started = true;
        if frame.len() == 1 {
            return frame[0].as_f32();
        }
        for (sample, (sum, squares)) in frame.iter().zip(&mut self.hop) {
            let sample = sample.as_f32();
            *sum += sample;
            *squares += sample * sample;
        }
        let current = frame[self.active].as_f32();
        let mono = if self.fade_left > 0 {
            let old = frame[self.previous].as_f32();
            let share = self.fade_left as f32 / self.fade_frames as f32;
            self.fade_left -= 1;
            current + (old - current) * share
        } else {
            current
        };
        self.hop_filled += 1;
        if self.hop_filled == self.hop_frames {
            self.finish_hop();
        }
        mono
    }

    /// Kończy krok 10 ms: odświeża energie i w razie potrzeby zaczyna przejście.
    fn finish_hop(&mut self) {
        let frames = self.hop_frames as f32;
        for ((sum, squares), energy) in self.hop.iter_mut().zip(&mut self.energy) {
            // Bez składowej stałej: przesunięcie zera w taniej karcie nie jest dźwiękiem.
            let mean = *sum / frames;
            let power = (*squares / frames - mean * mean).max(0.0);
            *energy = *energy * PICK_DECAY + power * (1.0 - PICK_DECAY);
            (*sum, *squares) = (0.0, 0.0);
        }
        self.hop_filled = 0;
        // Trwające przejście najpierw się kończy: przerwane dałoby trzask.
        if self.fade_left > 0 {
            return;
        }
        let target = self.manual.unwrap_or_else(|| self.loudest());
        if target != self.active {
            self.previous = self.active;
            self.active = target;
            self.fade_left = self.fade_frames;
        }
    }

    /// Najgłośniejszy kanał, o ile wyraźnie przewyższa bieżący; inaczej bieżący.
    fn loudest(&self) -> usize {
        let mut best = self.active;
        for (channel, energy) in self.energy.iter().enumerate() {
            if *energy > self.energy[best] {
                best = channel;
            }
        }
        let energy = self.energy[best];
        if energy >= PICK_MIN_ENERGY && energy >= self.energy[self.active] * PICK_ADVANTAGE {
            best
        } else {
            self.active
        }
    }
}

/// Stanowy resampler liniowy do mono f32, domyślnie 16 kHz. Z wejścia wielokanałowego
/// bierze jeden kanał (patrz [`ChannelPicker`]).
///
/// Przy decymacji (źródło > cel) przed interpolacją działa kaskada dwóch
/// biquadów Butterwortha 4. rzędu z odcięciem 0,45 × cel, żeby nie aliasować
/// składowych powyżej pasma docelowego.
///
/// Faza ułamkowa i poprzednia próbka są zachowywane między wywołaniami, więc
/// kolejne fragmenty sygnału sklejają się bez skoków i trzasków.
#[derive(Debug, Clone)]
pub struct Resampler {
    picker: ChannelPicker,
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
            picker: ChannelPicker::new(src_rate, channels),
            ratio: f64::from(src_rate) / f64::from(target_rate),
            phase: 0.0,
            prev: 0.0,
            started: false,
            anti_alias,
        })
    }

    /// Wskazuje kanał (od 1) zamiast najgłośniejszego; `None` = automatycznie. Działa w trakcie
    /// pracy: przejście na inny kanał jest płynne.
    pub fn set_channel(&mut self, channel: Option<u16>) {
        self.picker.set_manual(channel);
    }

    /// Kanał, z którego idzie dźwięk (od 1).
    pub fn active_channel(&self) -> u16 {
        u16::try_from(self.picker.active + 1).unwrap_or(u16::MAX)
    }

    /// Ile próbek najwyżej powstanie z `frames` ramek.
    fn max_output(&self, frames: usize) -> usize {
        (frames as f64 / self.ratio).ceil() as usize + 1
    }

    /// Przetwarza próbki f32 przeplatane kanałami, dopisując wynik do `out`.
    pub fn process_f32(&mut self, interleaved: &[f32], out: &mut Vec<f32>) {
        self.process(interleaved, out);
    }

    /// Przetwarza próbki i16 przeplatane kanałami, dopisując wynik do `out`.
    pub fn process_i16(&mut self, interleaved: &[i16], out: &mut Vec<f32>) {
        self.process(interleaved, out);
    }

    /// Przetwarza próbki u16 przeplatane kanałami, dopisując wynik do `out`.
    pub fn process_u16(&mut self, interleaved: &[u16], out: &mut Vec<f32>) {
        self.process(interleaved, out);
    }

    /// Przetwarza próbki i32 (część kart na Linuksie), dopisując wynik do `out`.
    pub fn process_i32(&mut self, interleaved: &[i32], out: &mut Vec<f32>) {
        self.process(interleaved, out);
    }

    fn process<T: ToF32>(&mut self, interleaved: &[T], out: &mut Vec<f32>) {
        for frame in interleaved.chunks_exact(self.picker.energy.len()) {
            let mono = self.picker.next(frame);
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
            is_default: default_name.as_deref() == Some(name.as_str()),
            channels: device
                .default_input_config()
                .map_or(0, |config| config.channels()),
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

impl ToF32 for i32 {
    fn as_f32(&self) -> f32 {
        *self as f32 / 2_147_483_648.0
    }
}

/// Droga próbek z callbacku audio do bufora: wybór kanału, resampling, zapis.
///
/// Po utworzeniu nie przydziela pamięci.
struct CallbackWriter {
    resampler: Resampler,
    channels: usize,
    mono: Vec<f32>,
    buffer: PcmRingBuffer,
    /// Kanał, z którego idzie dźwięk (od 1), do odczytu poza callbackiem.
    active_channel: Arc<AtomicU16>,
}

impl CallbackWriter {
    fn new(
        resampler: Resampler,
        channels: u16,
        buffer: PcmRingBuffer,
        active_channel: Arc<AtomicU16>,
    ) -> Self {
        Self {
            mono: Vec::with_capacity(resampler.max_output(CALLBACK_FRAMES)),
            resampler,
            channels: usize::from(channels),
            buffer,
            active_channel,
        }
    }

    /// Przyjmuje próbki z karty; `channel` to wybór użytkownika.
    fn write<T: ToF32>(&mut self, data: &[T], channel: Option<u16>) {
        self.resampler.set_channel(channel);
        for part in data.chunks(CALLBACK_FRAMES * self.channels) {
            self.mono.clear();
            self.resampler.process(part, &mut self.mono);
            self.buffer.push_slice(&self.mono);
        }
        self.active_channel
            .store(self.resampler.active_channel(), Ordering::Relaxed);
    }
}

/// Buduje i uruchamia strumień wejściowy dla danego formatu próbek.
fn build_stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    mut writer: CallbackWriter,
    disconnected: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<CaptureError>>>,
) -> Result<cpal::Stream, CaptureError>
where
    T: cpal::SizedSample + ToF32 + 'static,
{
    let data_flag = Arc::clone(&disconnected);
    let error_flag = Arc::clone(&disconnected);
    let error_slot = Arc::clone(&last_error);
    let stream = device
        .build_input_stream(
            config,
            move |data: &[T], _info: &cpal::InputCallbackInfo| {
                if data_flag.load(Ordering::Relaxed) {
                    return;
                }
                writer.write(data, input_channel());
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
/// Zwraca identyfikator aktywnego urządzenia, liczbę kanałów i uruchomiony strumień.
fn open_stream(
    device_id: Option<&str>,
    rate: u32,
    buffer: PcmRingBuffer,
    active_channel: Arc<AtomicU16>,
    disconnected: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<CaptureError>>>,
) -> Result<(String, u16, cpal::Stream), CaptureError> {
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
    let writer = CallbackWriter::new(resampler, config.channels, buffer, active_channel);
    let stream = match sample_format {
        cpal::SampleFormat::F32 => {
            build_stream::<f32>(&device, &config, writer, disconnected, last_error)?
        }
        cpal::SampleFormat::I16 => {
            build_stream::<i16>(&device, &config, writer, disconnected, last_error)?
        }
        cpal::SampleFormat::U16 => {
            build_stream::<u16>(&device, &config, writer, disconnected, last_error)?
        }
        cpal::SampleFormat::I32 => {
            build_stream::<i32>(&device, &config, writer, disconnected, last_error)?
        }
        other => {
            return Err(CaptureError::StreamFailed(format!(
                "Nieobsługiwany format próbek: {other:?}"
            )));
        }
    };
    Ok((active_id, config.channels, stream))
}

/// Przechwytywanie dźwięku z urządzenia wejściowego przez cpal.
pub struct CpalCapture {
    device_id: String,
    rate: u32,
    channels: u16,
    /// Kanał, z którego idzie dźwięk (od 1); 0 przed pierwszymi próbkami.
    active_channel: Arc<AtomicU16>,
    /// Kanał ostatnio zapisany w dzienniku sesji i czas tego wpisu.
    logged_channel: Option<(u16, Instant)>,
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
        let active_channel = Arc::new(AtomicU16::new(0));
        let (active_id, channels, stream) = open_stream(
            device_id,
            rate,
            buffer.clone(),
            Arc::clone(&active_channel),
            Arc::clone(&disconnected),
            Arc::clone(&last_error),
        )?;
        Ok(Self {
            device_id: active_id,
            rate,
            channels,
            active_channel,
            logged_channel: None,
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

    /// Zapisuje w dzienniku sesji liczbę kanałów i kanał, z którego idzie dźwięk: na początku
    /// i po zmianie, najwyżej raz na [`CHANNEL_LOG_INTERVAL`]. Nie wołać z callbacku audio.
    pub fn log_channel(&mut self) {
        let active = self.active_channel.load(Ordering::Relaxed);
        let known = self
            .logged_channel
            .is_some_and(|(channel, at)| channel == active || at.elapsed() < CHANNEL_LOG_INTERVAL);
        if active == 0 || known {
            return;
        }
        self.logged_channel = Some((active, Instant::now()));
        session_log::event(
            "input_channel",
            serde_json::json!({
                "channels": self.channels,
                "channel": active,
                "chosen": input_channel(),
            }),
        );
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
            Arc::clone(&self.active_channel),
            Arc::clone(&self.disconnected),
            Arc::clone(&self.last_error),
        ) {
            Ok((active_id, channels, stream)) => {
                self.device_id = active_id;
                self.channels = channels;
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
    fn callback_writer_keeps_its_buffer_for_any_block_size() {
        let ring = PcmRingBuffer::new(48_000);
        let active = Arc::new(AtomicU16::new(0));
        // 8 -> 24 kHz: wynik jest dłuższy od wejścia, najtrudniejszy przypadek dla bufora.
        let resampler = Resampler::to_rate(8_000, 2, 24_000).expect("resampler");
        let mut writer = CallbackWriter::new(resampler, 2, ring.clone(), Arc::clone(&active));
        let (pointer, capacity) = (writer.mono.as_ptr(), writer.mono.capacity());
        for frames in [1, 480, CALLBACK_FRAMES, 10 * CALLBACK_FRAMES + 7] {
            let data: Vec<f32> = (0..frames)
                .flat_map(|n| [0.0, if n % 2 == 0 { 0.3 } else { -0.3 }])
                .collect();
            writer.write(&data, None);
        }
        assert_eq!(writer.mono.as_ptr(), pointer, "callback przydzielił pamięć");
        assert_eq!(writer.mono.capacity(), capacity);
        assert!(ring.len() > 3 * 10 * CALLBACK_FRAMES);
        assert_eq!(active.load(Ordering::Relaxed), 2);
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
            channels: 1,
            active_channel: Arc::new(AtomicU16::new(0)),
            logged_channel: None,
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
