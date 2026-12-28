//! Test mikrofonu (10 s): przechwytywanie, wskaźnik poziomu, analiza mowy i zwalnianie urządzenia.
//!
//! Próbki żyją wyłącznie w pamięci i znikają po zamknięciu testu lub starcie transmisji;
//! nigdy nie trafiają na dysk, do sieci ani do dziennika.

use super::{BroadcastController, lock};
use crate::{AudioTestSpanDto, AudioTestStatusDto};
use broadcaster::capture::{
    CpalCapture, TARGET_SAMPLE_RATE, TEST_RECORDING_SAMPLES, TestRecorder, list_input_devices,
    rms_level,
};
use broadcaster::denoise::Denoiser;
use broadcaster::mic_test::{self, MicTestMode, SILENCE_STEP_S};
use broadcaster::wav::{Mono, encode_pcm16_mono};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Jak długo start transmisji czeka, aż test mikrofonu zwolni urządzenie.
pub(super) const AUDIO_TEST_RELEASE_WAIT: Duration = Duration::from_secs(3);

/// Wspólny stan testu mikrofonu: wątek testu aktualizuje go, UI tylko czyta.
#[derive(Debug)]
pub(super) struct AudioTestState {
    pub(super) status: AudioTestStatusDto,
    pub(super) stop: Arc<AtomicBool>,
    pub(super) running: bool,
    pub(super) raw_wav: Option<Vec<u8>>,
    pub(super) filtered_wav: Option<Vec<u8>>,
}

impl Default for AudioTestState {
    fn default() -> Self {
        Self {
            status: AudioTestStatusDto::default(),
            stop: Arc::new(AtomicBool::new(false)),
            running: false,
            raw_wav: None,
            filtered_wav: None,
        }
    }
}

impl AudioTestState {
    fn clear_recordings(&mut self) {
        self.raw_wav = None;
        self.filtered_wav = None;
        self.status.has_raw_audio = false;
        self.status.has_filtered_audio = false;
    }
}

impl BroadcastController {
    /// Bieżący stan testu mikrofonu (bez próbek audio).
    pub fn audio_test_status(&self) -> AudioTestStatusDto {
        lock(&self.audio_test).status.clone()
    }

    /// Zwraca ostatnie nagranie testowe (WAV PCM16 mono) trzymane wyłącznie w pamięci.
    pub fn audio_test_audio(&self, filtered: bool) -> Result<Vec<u8>, String> {
        let state = lock(&self.audio_test);
        let bytes = if filtered {
            state.filtered_wav.as_ref()
        } else {
            state.raw_wav.as_ref()
        };
        bytes
            .cloned()
            .ok_or_else(|| "Brak nagrania testowego do odsłuchu.".to_string())
    }

    /// Uruchamia 10-sekundowy test mikrofonu w trybie lokalnym (skrót dla testów).
    #[cfg(test)]
    pub fn start_audio_test(
        &self,
        device_id: Option<String>,
    ) -> Result<AudioTestStatusDto, String> {
        self.start_audio_test_with_mode(device_id, MicTestMode::Local, None)
    }

    /// Uruchamia 10-sekundowy test mikrofonu z analizą właściwą dla wybranego trybu.
    pub fn start_audio_test_with_mode(
        &self,
        device_id: Option<String>,
        mode: MicTestMode,
        denoiser_path: Option<PathBuf>,
    ) -> Result<AudioTestStatusDto, String> {
        if let Some(id) = &device_id {
            let devices = list_input_devices().unwrap_or_default();
            if !devices.iter().any(|device| &device.id == id) {
                let message = format!("Nie znaleziono urządzenia wejściowego: {id}");
                let mut state = lock(&self.audio_test);
                state.clear_recordings();
                state.status = AudioTestStatusDto {
                    device_id,
                    error: Some(message.clone()),
                    ..AudioTestStatusDto::default()
                };
                return Err(message);
            }
        }
        let stop = Arc::new(AtomicBool::new(false));
        {
            let mut state = lock(&self.audio_test);
            if state.running {
                return Err("Test mikrofonu już trwa.".to_string());
            }
            state.clear_recordings();
            state.running = true;
            state.stop = Arc::clone(&stop);
            state.status = AudioTestStatusDto {
                active: true,
                phase: "silence".to_string(),
                device_id: device_id.clone(),
                ..AudioTestStatusDto::default()
            };
        }
        let shared = Arc::clone(&self.audio_test);
        let (ready_tx, ready_rx) = std::sync::mpsc::channel();
        let spawned = std::thread::Builder::new()
            .name("audio-test".to_string())
            .spawn(move || run_audio_test(shared, stop, device_id, mode, denoiser_path, ready_tx));
        if let Err(error) = spawned {
            let mut state = lock(&self.audio_test);
            state.running = false;
            state.status.active = false;
            state.status.phase = "idle".to_string();
            state.status.error = Some(format!(
                "Nie udało się uruchomić wątku testu mikrofonu: {error}"
            ));
            return Err(state.status.error.clone().unwrap_or_default());
        }
        match ready_rx.recv_timeout(Duration::from_secs(5)) {
            Ok(Ok(())) => Ok(self.audio_test_status()),
            Ok(Err(message)) => Err(message),
            Err(_) => Err("Test mikrofonu nie wystartował na czas.".to_string()),
        }
    }

    /// Zatrzymuje test mikrofonu i usuwa nagrania z pamięci; wątek zwalnia strumień w tle.
    pub fn stop_audio_test(&self) -> AudioTestStatusDto {
        let mut state = lock(&self.audio_test);
        state.stop.store(true, Ordering::Relaxed);
        state.status.active = false;
        state.status.phase = "idle".to_string();
        state.clear_recordings();
        state.status.clone()
    }

    /// Czeka, aż test mikrofonu zwolni urządzenie (najwyżej [`AUDIO_TEST_RELEASE_WAIT`]),
    /// i usuwa nagrania testowe z pamięci.
    pub(super) fn release_audio_test(&self) {
        self.stop_audio_test();
        let deadline = Instant::now() + AUDIO_TEST_RELEASE_WAIT;
        while lock(&self.audio_test).running && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        lock(&self.audio_test).clear_recordings();
    }
}

/// Wątek testu mikrofonu: nagrywa 10 s (3 s ciszy + 7 s mowy), zwalnia mikrofon i analizuje.
///
/// Wynik startu sprzętu idzie kanałem `ready` do komendy `start_audio_test`.
fn run_audio_test(
    shared: Arc<Mutex<AudioTestState>>,
    stop: Arc<AtomicBool>,
    device_id: Option<String>,
    mode: MicTestMode,
    denoiser_path: Option<PathBuf>,
    ready: std::sync::mpsc::Sender<Result<(), String>>,
) {
    let mut capture = match CpalCapture::start(
        device_id.as_deref(),
        TARGET_SAMPLE_RATE,
        TEST_RECORDING_SAMPLES,
    ) {
        Ok(capture) => {
            let _ = ready.send(Ok(()));
            capture
        }
        Err(error) => {
            let message = format!("Nie udało się uruchomić testu mikrofonu: {error}");
            {
                let mut state = lock(&shared);
                state.running = false;
                state.status.active = false;
                state.status.phase = "idle".to_string();
                state.status.error = Some(message.clone());
            }
            let _ = ready.send(Err(message));
            return;
        }
    };
    let buffer = capture.buffer();
    let mut recorder = TestRecorder::default();
    let started = Instant::now();
    let duration = Duration::from_secs_f32(crate::AUDIO_TEST_DURATION_S);
    let mut finished_capture = false;
    let mut disconnected_device = false;
    loop {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let disconnected = capture.is_disconnected();
        let capture_error = capture.error().map(|error| error.to_string());
        let chunk = buffer.drain_chunk(1_600);
        recorder.push(&chunk);
        let level = rms_level(&chunk);
        let elapsed = started.elapsed().min(duration);
        let complete = recorder.is_complete() || elapsed >= duration;
        let phase = if complete {
            "analyzing"
        } else if elapsed.as_secs_f32() < SILENCE_STEP_S {
            "silence"
        } else {
            "speech"
        };
        {
            let mut state = lock(&shared);
            state.status.elapsed_s = elapsed.as_secs_f32();
            state.status.progress_ratio = recorder.progress_ratio();
            state.status.level_ratio = level;
            state.status.rms_dbfs = (level > 0.0).then(|| 20.0 * level.log10());
            state.status.phase = phase.to_string();
            state.status.active = !disconnected;
            if let Some(error) = capture_error {
                state.status.error = Some(error);
            } else if disconnected {
                state.status.error = Some("Urządzenie audio zostało odłączone.".to_string());
            }
            if disconnected {
                state.running = false;
                disconnected_device = true;
            }
        }
        if disconnected {
            break;
        }
        if complete {
            finished_capture = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    // Strumień zatrzymywany i zwalniany zawsze przed analizą i po anulowaniu.
    capture.stop();
    drop(capture);

    if !finished_capture || disconnected_device || stop.load(Ordering::Relaxed) {
        let mut state = lock(&shared);
        state.running = false;
        state.status.active = false;
        if !disconnected_device {
            state.status.phase = "idle".to_string();
            state.clear_recordings();
        }
        return;
    }

    let raw = recorder.samples();
    let denoiser = if mode == MicTestMode::Local {
        denoiser_path
            .as_deref()
            .and_then(|path| Denoiser::load(path).ok())
    } else {
        None
    };
    let report = mic_test::analyze(raw, TARGET_SAMPLE_RATE, mode, denoiser);
    if stop.load(Ordering::Relaxed) {
        let mut state = lock(&shared);
        state.running = false;
        state.status.active = false;
        state.status.phase = "idle".to_string();
        state.clear_recordings();
        return;
    }

    let raw_wav = encode_pcm16_mono(&Mono {
        sample_rate: TARGET_SAMPLE_RATE,
        samples: raw.to_vec(),
    });
    let filtered_wav = report.filtered_samples.map(|samples| {
        encode_pcm16_mono(&Mono {
            sample_rate: TARGET_SAMPLE_RATE,
            samples,
        })
    });

    let mut state = lock(&shared);
    if stop.load(Ordering::Relaxed) {
        state.running = false;
        state.status.active = false;
        state.status.phase = "idle".to_string();
        state.clear_recordings();
        return;
    }
    state.status.has_raw_audio = true;
    state.status.has_filtered_audio = filtered_wav.is_some();
    state.raw_wav = Some(raw_wav);
    state.filtered_wav = filtered_wav;
    state.status.used_filter = report.used_filter;
    state.status.verdict = Some(report.verdict.code().to_string());
    state.status.verdict_title = Some(report.title);
    state.status.verdict_advice = Some(report.advice);
    state.status.verdict_note = report.note;
    state.status.spans = report
        .spans
        .into_iter()
        .map(|span| AudioTestSpanDto {
            start_s: span.start_s,
            end_s: span.end_s,
        })
        .collect();
    state.status.complete = true;
    state.status.active = false;
    state.status.phase = "done".to_string();
    state.status.progress_ratio = 1.0;
    state.running = false;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Distribution;
    use crate::broadcast::tests::{controller, tunnel_voice_settings};
    use std::sync::atomic::AtomicBool;

    #[test]
    fn start_waits_until_a_running_audio_test_releases_the_device() {
        let controller = controller();
        let stop = Arc::new(AtomicBool::new(false));
        let released = Arc::new(AtomicBool::new(false));
        {
            let mut state = lock(&controller.audio_test);
            state.running = true;
            state.stop = Arc::clone(&stop);
            state.raw_wav = Some(vec![1, 2, 3]);
            state.filtered_wav = Some(vec![4, 5, 6]);
            state.status.has_raw_audio = true;
            state.status.has_filtered_audio = true;
        }
        let shared = Arc::clone(&controller.audio_test);
        let worker = {
            let released = Arc::clone(&released);
            std::thread::spawn(move || {
                while !stop.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(1));
                }
                released.store(true, Ordering::SeqCst);
                lock(&shared).running = false;
            })
        };

        controller
            .start(Distribution::Tunnel, None, &tunnel_voice_settings())
            .expect("start po zwolnieniu urządzenia");
        assert!(
            released.load(Ordering::SeqCst),
            "start nie czekał na test mikrofonu"
        );
        assert!(controller.audio_test_audio(false).is_err());
        assert!(controller.audio_test_audio(true).is_err());
        controller.stop();
        worker.join().expect("wątek testu");
        crate::broadcast::tests::wait_until("zamknięcie transmisji", || !controller.is_live());
    }

    #[test]
    fn stop_audio_test_clears_recordings_from_memory() {
        let controller = controller();
        {
            let mut state = lock(&controller.audio_test);
            state.raw_wav = Some(vec![1, 2, 3, 4]);
            state.filtered_wav = Some(vec![5, 6, 7, 8]);
            state.status.has_raw_audio = true;
            state.status.has_filtered_audio = true;
            state.status.complete = true;
            state.status.phase = "done".to_string();
        }
        let status = controller.stop_audio_test();
        assert_eq!(status.phase, "idle");
        assert!(!status.has_raw_audio);
        assert!(!status.has_filtered_audio);
        assert!(controller.audio_test_audio(false).is_err());
        assert!(controller.audio_test_audio(true).is_err());
    }
}
