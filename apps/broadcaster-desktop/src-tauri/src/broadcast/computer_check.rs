//! Próba komputera w kontrolerze (issue #971): kiedy wolno ją zacząć, kto ją przerywa
//! i do kogo należą silniki po jej końcu. Sam pomiar i ocena są w [`broadcaster::computer_check`].
//!
//! Transmisja ma zawsze pierwszeństwo: jej start przerywa próbę i czeka na jej koniec.

use super::{BroadcastController, BroadcastState, InstallGate, TEARDOWN_WAIT, lock, log_header};
use crate::{Settings, TranslationMode};
use broadcaster::computer_check::{
    self, INTERRUPTED, Measurement, Trial, Verdict, fingerprint, prepare_speech,
};
use broadcaster::local_adapters::Placement;
use broadcaster::pipeline::Tts;
use broadcaster::session_log;
use broadcaster::supertonic::Supertonic;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// Komunikat startu, gdy przerwana próba nie skończyła się na czas.
pub(super) const CHECK_STILL_RUNNING: &str =
    "Próba komputera jeszcze się zamyka. Spróbuj ponownie za chwilę.";
/// Komunikat instalacji aktualizacji w trakcie próby.
pub(super) const CHECK_BLOCKS_INSTALL: &str =
    "Trwa próba komputera. Przerwij ją albo poczekaj na wynik, a potem zainstaluj aktualizację.";

/// Etap próby widoczny w oknie.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckPhase {
    /// Start silników lokalnych.
    #[default]
    Engines,
    /// Przygotowanie mowy.
    Voice,
    /// Mowa idzie przez tor.
    Speech,
}

/// Stan próby. Blokada trzymana krótko; wyjątkiem jest zatrzymanie silników po próbie.
#[derive(Debug, Default)]
pub(super) struct CheckState {
    running: bool,
    cancel: Arc<AtomicBool>,
    /// Silniki zostają po próbie: działały przed nią albo użytkownik włączył je w jej trakcie.
    keep_engines: bool,
    phase: CheckPhase,
    elapsed: Duration,
    total: Duration,
    error: Option<String>,
}

/// Postęp próby dla okna.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CheckProgress {
    pub running: bool,
    pub phase: CheckPhase,
    pub elapsed_s: u64,
    pub total_s: u64,
    pub error: Option<String>,
}

/// Wynik ostatniej próby zapisany na tym komputerze.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SavedCheck {
    /// Czas komputera podany przez okno: `RRRR-MM-DD_GG-MM-SS`.
    pub checked_at: String,
    /// Modele i podział pracy, z którymi szła próba.
    pub fingerprint: String,
    pub verdict: Verdict,
    pub measurement: Measurement,
}

impl SavedCheck {
    /// Zapisany wynik; brak pliku albo uszkodzona treść znaczy, że próby nie było.
    pub fn load(path: &Path) -> Option<Self> {
        serde_json::from_slice(&std::fs::read(path).ok()?).ok()
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::write(path, serde_json::to_vec_pretty(self)?)
    }
}

/// Wynik próby dla okna.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CheckResultDto {
    pub title: &'static str,
    pub advice: &'static str,
    pub checked_at: String,
    /// Modele albo podział pracy zmieniły się od próby.
    pub stale: bool,
    pub max_latency_ms: u64,
    pub lost: u64,
}

impl CheckResultDto {
    /// Porównuje zapisany wynik z podziałem, z którym ruszyłaby transmisja.
    pub fn new(saved: &SavedCheck, placement: Placement) -> Self {
        Self {
            title: saved.verdict.title(),
            advice: saved.verdict.advice(),
            checked_at: saved.checked_at.clone(),
            stale: saved.fingerprint != fingerprint(placement),
            max_latency_ms: saved.measurement.max_latency_ms(),
            lost: saved.measurement.lost,
        }
    }
}

/// Gdzie próba zapisuje swój dziennik.
pub struct CheckLog {
    pub folder: PathBuf,
    /// Nazwa pliku i zarazem data próby.
    pub name: String,
    pub app_version: String,
}

/// Kończy próbę przy każdym wyjściu, także przy panice.
struct Finish<'a> {
    controller: &'a BroadcastController,
    error: Option<String>,
}

impl Drop for Finish<'_> {
    fn drop(&mut self) {
        self.controller.finish_computer_check(self.error.take());
    }
}

impl BroadcastController {
    /// Rezerwuje próbę. Odmawia w trakcie transmisji, pobierania modeli i instalacji.
    pub(crate) fn begin_computer_check(&self) -> Result<(), String> {
        // Ta sama bramka co start transmisji i pobieranie: decyzja bez odstępu.
        let gate = lock(&self.install_gate);
        if *gate == InstallGate::Installing {
            return Err("Nie można sprawdzić komputera podczas instalacji aktualizacji.".into());
        }
        let on_air = matches!(
            lock(&self.session).state,
            BroadcastState::Live | BroadcastState::Connecting
        );
        if on_air || *gate == InstallGate::Starting {
            return Err("Trwa transmisja. Sprawdź komputer po jej zakończeniu.".into());
        }
        if self.is_downloading_models() {
            return Err("Trwa pobieranie modeli. Sprawdź komputer po jego zakończeniu.".into());
        }
        // Zajęty `engine_start` to silniki, które użytkownik właśnie włącza.
        let keep_engines = self.local_engines_running()
            || matches!(
                self.engine_start.try_lock(),
                Err(std::sync::TryLockError::WouldBlock)
            );
        let mut state = lock(&self.computer_check);
        if state.running {
            return Err("Próba komputera już trwa.".into());
        }
        *state = CheckState {
            running: true,
            keep_engines,
            ..CheckState::default()
        };
        Ok(())
    }

    /// Prowadzi zarezerwowaną próbę do końca; `launch` uruchamia silniki lokalne.
    ///
    /// Działa synchronicznie, więc okno woła ją z osobnego wątku. `store` zapisuje wynik.
    pub(crate) fn run_computer_check(
        &self,
        settings: &Settings,
        log: CheckLog,
        launch: impl FnOnce() -> Result<(), String>,
        store: impl FnOnce(&SavedCheck) -> Result<(), String>,
    ) {
        let mut finish = Finish {
            controller: self,
            error: Some("Próba komputera przerwała się nieoczekiwanie.".to_string()),
        };
        let cancel = Arc::clone(&lock(&self.computer_check).cancel);
        let result = self
            .measure_computer(settings, log, &cancel, launch)
            .and_then(|saved| store(&saved));
        finish.error = result.err().map(|error| {
            if cancel.load(Ordering::SeqCst) {
                INTERRUPTED.to_string()
            } else {
                error
            }
        });
    }

    fn measure_computer(
        &self,
        settings: &Settings,
        log: CheckLog,
        cancel: &AtomicBool,
        launch: impl FnOnce() -> Result<(), String>,
    ) -> Result<SavedCheck, String> {
        // Zamykana w tle transmisja zamknęłaby dziennik próby i zajmuje jeszcze pamięć.
        self.wait_for_teardowns(cancel)?;
        if !self.local_engines_running() {
            launch()?;
        }
        let settings = Settings {
            translation: TranslationMode::MachineLocal,
            ..settings.clone()
        };
        let engines = self.engines_for_log();
        let placement = engines.0;
        let header = log_header(
            Some(&log.app_version),
            settings.distribution,
            &settings,
            engines,
        );
        // Kłopot z plikiem dziennika nie blokuje próby, tak jak nie blokuje mszy.
        let _ = session_log::start(Some(&log.folder), &log.name, header);
        session_log::event("computer_check_started", json!({}));
        let measured = self.measure_speech(&settings, cancel);
        match &measured {
            Ok((verdict, measurement)) => session_log::event(
                "computer_check",
                json!({ "verdict": verdict, "measurement": measurement }),
            ),
            Err(error) => session_log::event("computer_check_failed", json!({ "error": error })),
        }
        session_log::stop();
        let (verdict, measurement) = measured?;
        Ok(SavedCheck {
            checked_at: log.name,
            fingerprint: placement.map(fingerprint).unwrap_or_default(),
            verdict,
            measurement,
        })
    }

    fn measure_speech(
        &self,
        settings: &Settings,
        cancel: &AtomicBool,
    ) -> Result<(Verdict, Measurement), String> {
        lock(&self.computer_check).phase = CheckPhase::Voice;
        // Wczytanie głosu trwa kilka sekund: przerwana próba go nie zaczyna.
        if cancel.load(Ordering::SeqCst) {
            return Err(INTERRUPTED.to_string());
        }
        // Drugi egzemplarz głosu znika przed pomiarem, żeby nie zajmował pamięci.
        let speech = prepare_speech(self.check_voice()?.as_mut(), cancel)?;
        let trial = Trial {
            engines: self.machine_engines(settings)?,
            denoiser: self.denoiser(settings, cancel)?,
            target_lang: settings.online.target_lang.clone(),
            speech,
        };
        {
            let mut state = lock(&self.computer_check);
            state.phase = CheckPhase::Speech;
            state.total = trial.speech_time();
        }
        let measurement = computer_check::run(&self.slot, trial, cancel, |elapsed| {
            lock(&self.computer_check).elapsed = elapsed;
        })?;
        let verdict = measurement
            .verdict()
            .ok_or("Próba nie rozpoznała dość mowy, żeby ocenić komputer. Spróbuj ponownie.")?;
        Ok((verdict, measurement))
    }

    /// Głos, który czyta tekst próby: zawsze ten na procesor, bo zna francuski.
    fn check_voice(&self) -> Result<Box<dyn Tts + Send>, String> {
        if let Some(make) = &self.backends.engines {
            return Ok(make()?.tts);
        }
        let dir = lock(&self.local_engines)
            .as_ref()
            .and_then(|engines| engines.cpu_voice().map(Path::to_path_buf))
            .ok_or("Brak głosu na procesor.")?;
        Ok(Box::new(Supertonic::load(&dir)?))
    }

    /// Kończy próbę i przywraca silniki do stanu sprzed niej.
    pub(crate) fn finish_computer_check(&self, error: Option<String>) {
        let mut state = lock(&self.computer_check);
        if !state.keep_engines {
            // Pod blokadą próby: [`Self::claim_local_engines`] przychodzi albo przed tą decyzją,
            // albo po zatrzymaniu, więc nigdy nie zastanie silników w połowie zamykania.
            if let Some(mut engines) = lock(&self.local_engines).take() {
                engines.stop();
            }
        }
        state.error = error;
        state.running = false;
    }

    /// Użytkownik sam włącza silniki: trwająca próba ma je po sobie zostawić.
    pub(crate) fn claim_local_engines(&self) {
        lock(&self.computer_check).keep_engines = true;
    }

    /// Przerywa próbę; wraca od razu. Bez próby nic nie robi.
    pub(crate) fn cancel_computer_check(&self) {
        let own_engine_start = {
            let state = lock(&self.computer_check);
            state.cancel.store(true, Ordering::SeqCst);
            state.running && state.phase == CheckPhase::Engines && !state.keep_engines
        };
        if own_engine_start {
            self.cancel_engine_start();
        }
    }

    /// Przerywa próbę i czeka na jej koniec; `false`, gdy się nie doczekano albo `abort`.
    pub(super) fn release_computer_check(&self, abort: &AtomicBool) -> bool {
        self.cancel_computer_check();
        let deadline = Instant::now() + TEARDOWN_WAIT;
        while self.computer_check_running() {
            if abort.load(Ordering::SeqCst) || Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        true
    }

    pub(crate) fn computer_check_running(&self) -> bool {
        lock(&self.computer_check).running
    }

    /// Postęp próby dla okna.
    pub(crate) fn computer_check_progress(&self) -> CheckProgress {
        let state = lock(&self.computer_check);
        CheckProgress {
            running: state.running,
            phase: state.phase,
            elapsed_s: state.elapsed.as_secs(),
            total_s: state.total.as_secs(),
            error: state.error.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Distribution;
    use crate::broadcast::Backends;
    use crate::broadcast::tests::{
        Fixture, controller, controller_with, install_engine, test_engine, tunnel_voice_settings,
        wait_until,
    };
    use broadcaster::pipeline::EngineError;

    /// Głos dający 5 s dźwięku na zdanie, więc mowa próby trwa jak prawdziwa: minutę.
    struct LongVoice;

    impl Tts for LongVoice {
        fn synthesize(&mut self, _text: &str, _lang: &str) -> Result<Vec<f32>, EngineError> {
            Ok((0..5 * 24_000)
                .map(|i| (i as f32 / 10.0).sin() * 0.1)
                .collect())
        }
    }

    fn controller_for_a_long_check() -> BroadcastController {
        let base = Fixture::default().backends();
        let engines = base.engines.clone().expect("silniki testowe");
        controller_with(Backends {
            engines: Some(Arc::new(move || {
                let mut engines = engines()?;
                engines.tts = Box::new(LongVoice);
                Ok(engines)
            })),
            ..base
        })
    }

    fn log() -> CheckLog {
        CheckLog {
            folder: std::env::temp_dir()
                .join(format!("nadawca-proba-komputera-{}", std::process::id())),
            name: "2026-01-02_03-04-05".into(),
            app_version: "9.9.9".into(),
        }
    }

    /// Prowadzi próbę w tle, aż `action` ją przerwie; oddaje czas od `action` do końca.
    fn interrupt(
        controller: &BroadcastController,
        port: u16,
        action: impl FnOnce(&BroadcastController),
    ) -> Duration {
        controller.begin_computer_check().expect("rezerwacja próby");
        std::thread::scope(|scope| {
            scope.spawn(|| {
                controller.run_computer_check(
                    &Settings::default(),
                    log(),
                    || {
                        install_engine(controller, test_engine(port, 60));
                        Ok(())
                    },
                    |_| panic!("przerwana próba nie ma wyniku"),
                );
            });
            wait_until("mowa w torze", || {
                controller.slot.is_live()
                    && controller.computer_check_progress().phase == CheckPhase::Speech
            });
            let started = Instant::now();
            action(controller);
            wait_until("koniec próby", || !controller.computer_check_running());
            started.elapsed()
        })
    }

    #[test]
    fn a_check_is_refused_during_a_broadcast_and_a_download() {
        let controller = controller();
        controller
            .start(Distribution::Tunnel, None, &tunnel_voice_settings())
            .expect("start");
        let error = controller.begin_computer_check().unwrap_err();
        assert!(error.contains("Trwa transmisja"), "{error}");
        controller.stop();
        wait_until("zamknięcie transmisji", || !controller.is_live());

        controller.begin_model_download().expect("pobieranie");
        let error = controller.begin_computer_check().unwrap_err();
        assert!(error.contains("pobieranie modeli"), "{error}");
        lock(&controller.model_download).running = false;

        controller.begin_computer_check().expect("nic nie trwa");
        assert!(controller.begin_computer_check().is_err(), "druga próba");
    }

    #[test]
    fn starting_a_broadcast_interrupts_the_check_and_goes_live() {
        let controller = controller_for_a_long_check();
        interrupt(&controller, 41_071, |controller| {
            let status = controller
                .start(Distribution::Tunnel, None, &tunnel_voice_settings())
                .expect("start w trakcie próby");
            assert_eq!(status.state, "live");
            assert!(!controller.computer_check_running());
        });
        assert_eq!(
            controller.computer_check_progress().error.as_deref(),
            Some(INTERRUPTED)
        );
        // Głos tłumacza nie potrzebuje silników, które włączyła tylko próba.
        assert!(!controller.local_engines_running());
        controller.stop();
        wait_until("zamknięcie transmisji", || !controller.is_live());
    }

    #[test]
    fn stop_interrupts_the_check_and_its_own_engines_go_away() {
        let controller = controller_for_a_long_check();
        let took = interrupt(&controller, 41_072, |controller| {
            controller.stop();
        });
        assert!(took < Duration::from_secs(5), "{took:?}");
        assert!(!controller.local_engines_running());
        assert!(!controller.slot.is_live());
    }

    #[test]
    fn engines_that_ran_before_the_check_or_were_claimed_stay() {
        let before = controller_for_a_long_check();
        install_engine(&before, test_engine(41_073, 60));
        interrupt(&before, 41_074, BroadcastController::cancel_computer_check);
        assert!(before.local_engines_running(), "działały przed próbą");

        let claimed = controller_for_a_long_check();
        interrupt(&claimed, 41_075, |controller| {
            controller.claim_local_engines();
            controller.cancel_computer_check();
        });
        assert!(claimed.local_engines_running(), "włączone w trakcie próby");
    }

    #[test]
    fn a_download_interrupts_the_check_and_an_update_waits_for_it() {
        let controller = controller_for_a_long_check();
        interrupt(&controller, 41_076, |controller| {
            let error = controller.begin_install().err().expect("odmowa instalacji");
            assert_eq!(error, CHECK_BLOCKS_INSTALL);
            controller.begin_model_download().expect("pobieranie");
        });
    }

    #[test]
    fn a_failed_engine_start_ends_the_check_with_its_reason() {
        let controller = controller();
        controller.begin_computer_check().expect("rezerwacja próby");
        controller.run_computer_check(
            &Settings::default(),
            log(),
            || Err("Brak modelu mt.".to_string()),
            |_| panic!("bez silników nie ma wyniku"),
        );
        let progress = controller.computer_check_progress();
        assert!(!progress.running);
        assert_eq!(progress.error.as_deref(), Some("Brak modelu mt."));
    }

    #[test]
    fn a_saved_result_goes_stale_when_the_split_of_work_changes() {
        let placement = Placement {
            stt_on_gpu: false,
            tts_on_gpu: false,
            mt_on_gpu: false,
            large_mt: false,
            light_mt: false,
            shared_memory: false,
            integrated: None,
        };
        let saved = SavedCheck {
            checked_at: "2026-01-02_03-04-05".into(),
            fingerprint: fingerprint(placement),
            verdict: Verdict::Borderline,
            measurement: Measurement {
                latencies_ms: vec![7_000, 9_000, 8_500],
                ..Measurement::default()
            },
        };
        let dir = std::env::temp_dir().join(format!("nadawca-wynik-{}", std::process::id()));
        let path = dir.join("computer-check.json");
        assert_eq!(SavedCheck::load(&path), None);
        saved.save(&path).expect("zapis");
        assert_eq!(SavedCheck::load(&path), Some(saved.clone()));
        std::fs::write(&path, "{").expect("uszkodzenie");
        assert_eq!(SavedCheck::load(&path), None);
        let _ = std::fs::remove_dir_all(&dir);

        let shown = CheckResultDto::new(&saved, placement);
        assert_eq!((shown.title, shown.stale), ("Na granicy", false));
        assert_eq!(shown.max_latency_ms, 9_000);
        let lighter = Placement {
            light_mt: true,
            ..placement
        };
        assert!(CheckResultDto::new(&saved, lighter).stale);
    }
}
