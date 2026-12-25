//! Test mikrofonu (10 s): przechwytywanie, wskaźnik poziomu i zwalnianie urządzenia.
//!
//! Próbki nie są zapisywane; wynik startu sprzętu wraca do komendy przez kanał `ready`.

use super::{BroadcastController, lock};
use crate::AudioTestStatusDto;
use broadcaster::capture::{
    CpalCapture, TARGET_SAMPLE_RATE, TEST_RECORDING_SAMPLES, TestRecorder, list_input_devices,
    rms_level,
};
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
}

impl Default for AudioTestState {
    fn default() -> Self {
        Self {
            status: AudioTestStatusDto::default(),
            stop: Arc::new(AtomicBool::new(false)),
            running: false,
        }
    }
}

impl BroadcastController {
    /// Bieżący stan testu mikrofonu (bez próbek audio).
    pub fn audio_test_status(&self) -> AudioTestStatusDto {
        lock(&self.audio_test).status.clone()
    }

    /// Uruchamia 10-sekundowy test mikrofonu; próbki nie są zapisywane.
    pub fn start_audio_test(
        &self,
        device_id: Option<String>,
    ) -> Result<AudioTestStatusDto, String> {
        if let Some(id) = &device_id {
            let devices = list_input_devices().unwrap_or_default();
            if !devices.iter().any(|device| &device.id == id) {
                let message = format!("Nie znaleziono urządzenia wejściowego: {id}");
                let mut state = lock(&self.audio_test);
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
            state.running = true;
            state.stop = Arc::clone(&stop);
            state.status = AudioTestStatusDto {
                active: true,
                device_id: device_id.clone(),
                ..AudioTestStatusDto::default()
            };
        }
        let shared = Arc::clone(&self.audio_test);
        let (ready_tx, ready_rx) = std::sync::mpsc::channel();
        let spawned = std::thread::Builder::new()
            .name("audio-test".to_string())
            .spawn(move || run_audio_test(shared, stop, device_id, ready_tx));
        if let Err(error) = spawned {
            let mut state = lock(&self.audio_test);
            state.running = false;
            state.status.active = false;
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

    /// Zatrzymuje test mikrofonu; wątek zwalnia strumień w tle.
    pub fn stop_audio_test(&self) -> AudioTestStatusDto {
        let mut state = lock(&self.audio_test);
        state.stop.store(true, Ordering::Relaxed);
        state.status.active = false;
        state.status.clone()
    }

    /// Czeka, aż test mikrofonu zwolni urządzenie (najwyżej [`AUDIO_TEST_RELEASE_WAIT`]).
    pub(super) fn release_audio_test(&self) {
        self.stop_audio_test();
        let deadline = Instant::now() + AUDIO_TEST_RELEASE_WAIT;
        while lock(&self.audio_test).running && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

/// Wątek testu mikrofonu: startuje przechwytywanie, mierzy 10 s i zwalnia strumień.
///
/// Wynik startu sprzętu idzie kanałem `ready` do komendy `start_audio_test`.
fn run_audio_test(
    shared: Arc<Mutex<AudioTestState>>,
    stop: Arc<AtomicBool>,
    device_id: Option<String>,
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
        {
            let mut state = lock(&shared);
            state.status.elapsed_s = elapsed.as_secs_f32();
            state.status.progress_ratio = recorder.progress_ratio();
            state.status.level_ratio = level;
            state.status.rms_dbfs = (level > 0.0).then(|| 20.0 * level.log10());
            state.status.complete = complete;
            state.status.active = !complete && !disconnected;
            if let Some(error) = capture_error {
                state.status.error = Some(error);
            } else if disconnected {
                state.status.error = Some("Urządzenie audio zostało odłączone.".to_string());
            }
            if disconnected {
                state.running = false;
            }
        }
        if complete || disconnected {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    // Strumień zatrzymywany i zwalniany zawsze, także po anulowaniu.
    capture.stop();
    drop(capture);
    let mut state = lock(&shared);
    state.running = false;
    state.status.active = false;
    if state.status.complete {
        state.status.progress_ratio = 1.0;
    }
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
        controller.stop();
        worker.join().expect("wątek testu");
        crate::broadcast::tests::wait_until("zamknięcie transmisji", || !controller.is_live());
    }
}
