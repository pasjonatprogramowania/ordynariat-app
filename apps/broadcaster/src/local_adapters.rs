//! Lokalne silniki nadawcy: natywne serwery STT / MT / TTS jako sidecar (ADR-0116).
//!
//! Każdy silnik rozmawia z lokalnym serwerem po HTTP: whisper.cpp `whisper-server`
//! (STT na karcie), llama.cpp `llama-server` (MT i STT na procesorze) i codec.cpp
//! `tts-server` (TTS).
//! `SidecarProcess` pilnuje, żeby proces serwera nie został osierocony po zakończeniu
//! transmisji, a `LocalEngines` uruchamia cały zestaw „wszystko albo nic”.

use crate::capture::Resampler;
use crate::fixed_texts::FixedTexts;
use crate::glossary::matching_terms;
use crate::google_adapters::base64_encode;
use crate::overlap::new_words;
use crate::pipeline::{CONTEXT_SENTENCES, EngineError, Stt, Translator, Tts};
use crate::session_log;
use crate::sink::OUTPUT_SAMPLE_RATE;
use crate::wav;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, TryLockError};
use std::time::{Duration, Instant};
use unicode_normalization::UnicodeNormalization;

/// Stan karty graficznej potrzebnej do wnioskowania lokalnych modeli.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GpuStatus {
    /// Czy GPU jest dostępne.
    pub available: bool,
    /// Nazwa karty, jeśli wykryta.
    pub name: Option<String>,
    /// Opis wykrycia lub powód braku.
    pub reason: String,
    /// Wolna pamięć karty w MiB; `None`, gdy sterownik jej nie podaje.
    pub free_mib: Option<u64>,
    /// Czy karta bierze pamięć z RAM-u komputera (Apple Silicon, grafika zintegrowana).
    pub shared_memory: bool,
    /// Numer urządzenia Vulkan, gdy to grafika zintegrowana AMD albo Intel (ADR-0158).
    pub integrated: Option<u32>,
}

impl GpuStatus {
    /// Czy na karcie jest `needed_mib` wolnej pamięci. Karta z własną pamięcią, która jej
    /// nie podaje, dostaje szansę; wspólna pamięć bez odczytu nie.
    fn has_room(&self, needed_mib: u64) -> bool {
        self.available
            && self
                .free_mib
                .map_or(!self.shared_memory, |free| free >= needed_mib)
    }
}

/// Pamięć karty na silnik podczas pracy, w MiB (pomiary w ADR-0134 i ADR-0145).
const STT_GPU_MIB: u64 = 1_000;
/// Głos z limitem [`MAX_VOICE_FRAMES`].
const TTS_GPU_MIB: u64 = 1_800;
const MT_GPU_MIB: u64 = 2_250;
/// Większy tłumacz z kontekstem [`LARGE_MT_CONTEXT`] (ADR-0142).
const LARGE_MT_GPU_MIB: u64 = 4_000;
/// RAM modeli liczonych na procesorze (MiB), z zapasem na bufory (pomiary w ADR-0157).
const STT_RAM_MIB: u64 = 700;
const TTS_RAM_MIB: u64 = 650;
const MT_RAM_MIB: u64 = 2_300;
/// Lżejszy tłumacz (Q4_K_M).
const LIGHT_MT_RAM_MIB: u64 = 1_550;
/// Mały tłumacz na grafice zintegrowanej: bierze RAM, w pomiarze 2,6 GB (ADR-0158).
const INTEGRATED_MT_RAM_MIB: u64 = 2_700;
/// Ile silnik ma na start przed mszą. Głos na karcie Maca w CI startuje 42–49 s, a raz ponad 60 s;
/// wznowienie w trakcie mszy ma krótszy limit z [`WaitPolicy`].
const START_TIMEOUT: Duration = Duration::from_secs(120);
/// RAM, który zostaje systemowi i innym programom.
const RAM_RESERVE_MIB: u64 = 500;
/// Ile wspólnej pamięci musi zostać po starcie, żeby tłumacz mógł zablokować swój model.
const LOCK_RESERVE_MIB: u64 = 1_500;

/// Zapas na inne programy i na pamięć, którą modele dobierają w trakcie pracy.
const GPU_RESERVE_MIB: u64 = 1_000;
/// Mniejszy zapas przy większym tłumaczu: na karcie 8 GB pełny by go wykluczył, a gdy
/// pamięci zabraknie, tłumaczy mały model na procesorze (ADR-0142).
const LARGE_MT_RESERVE_MIB: u64 = 400;
/// Najdłuższa wypowiedź głosu: 40 s (25 klatek na sekundę). Bez limitu silnik przy długim
/// zdaniu dobierał 0,5 GB karty i odbierał ją rozpoznawaniu mowy.
const MAX_VOICE_FRAMES: u32 = 1_000;
/// Najdłuższy kawałek tekstu, który `tts-server` czyta w całości; dłuższy sam dzieli.
const VOICE_SEGMENT_BYTES: usize = 160;
/// Polski głos dla `tts-server` (ADR-0150): numer, pod którym serwer go zna, i jego pliki.
const POLISH_VOICE: &str = "voice_0f4fe3e1042b9977";
const POLISH_VOICE_PROFILE: &[u8] = include_bytes!("../data/voice-pl.gguf");
const POLISH_VOICE_ABOUT: &[u8] = include_bytes!("../data/voice-pl.json");
/// Na karcie NVIDIA rozpoznawanie trwa poniżej sekundy; dłuższe czekanie to zawieszony silnik.
const CARD_STT_TIMEOUT: Duration = Duration::from_secs(10);

/// Ile czekać na rozpoznanie. Krócej tylko na Windows: na Macu pierwsze zdanie potrafi
/// trwać ponad 10 s, a procesor bywa wolny wszędzie.
fn stt_timeout(on_card: bool, configured: Duration) -> Duration {
    if on_card && cfg!(windows) {
        configured.min(CARD_STT_TIMEOUT)
    } else {
        configured
    }
}

/// Które silniki liczy karta graficzna; resztę liczy procesor (ADR-0134).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Placement {
    /// Rozpoznawanie mowy.
    pub stt_on_gpu: bool,
    /// Głos.
    pub tts_on_gpu: bool,
    /// Tłumaczenie.
    pub mt_on_gpu: bool,
    /// Czy na karcie tłumaczy większy model (ADR-0142).
    pub large_mt: bool,
    /// Czy tłumaczy lżejszy model: na procesorze i grafice zintegrowanej (ADR-0162).
    pub light_mt: bool,
    /// Czy karta i procesor dzielą jedną pamięć (Apple Silicon, grafika zintegrowana).
    pub shared_memory: bool,
    /// Numer urządzenia Vulkan, gdy tłumaczy grafika zintegrowana (ADR-0158).
    pub integrated: Option<u32>,
}

impl Placement {
    /// Obsadza kartę w kolejności: rozpoznawanie, głos, tłumaczenie.
    ///
    /// Tłumacz jest ostatni, bo na procesorze zwalnia najmniej. Gdy karta z własną pamięcią
    /// nie podaje, ile jej zostało, wszystko idzie na kartę. Przy wspólnej pamięci liczy
    /// procesor, gdy jej ilość jest nieznana albo podział z kartą się nie mieści: modele
    /// na procesor są mniejsze.
    /// Na grafikę zintegrowaną idzie tylko tłumacz, o ile zestaw mieści się w wolnym
    /// RAM-ie; inaczej jest jak bez karty (ADR-0158).
    pub fn for_gpu(gpu: &GpuStatus) -> Self {
        if gpu.integrated.is_some() {
            let plan = Self {
                stt_on_gpu: false,
                tts_on_gpu: false,
                mt_on_gpu: true,
                large_mt: false,
                light_mt: false,
                shared_memory: true,
                integrated: gpu.integrated,
            };
            let fits = gpu.free_mib.is_some() && plan.check_ram(gpu.free_mib).is_ok();
            return if fits {
                plan
            } else {
                plan.without_integrated()
            };
        }
        let mut free = match (gpu.available, gpu.free_mib) {
            (false, _) => 0,
            (true, None) if gpu.shared_memory => 0,
            (true, None) => u64::MAX,
            (true, Some(free)) => free,
        };
        // Wydanie whisper.cpp dla Linuksa nie liczy na karcie, więc mowę bierze tam procesor.
        let mut fits = |needed: u64| {
            let fits = free >= needed + GPU_RESERVE_MIB;
            if fits {
                free -= needed;
            }
            fits
        };
        let stt_on_gpu = cfg!(not(target_os = "linux")) && fits(STT_GPU_MIB);
        let tts_on_gpu = fits(TTS_GPU_MIB);
        let mt_on_gpu = fits(MT_GPU_MIB);
        // `free` jest już pomniejszone o mały model, więc większy dopłaca tylko różnicę.
        // Na Macu zostaje mały (ADR-0142).
        let large_mt = mt_on_gpu
            && !gpu.shared_memory
            && gpu.free_mib.is_some()
            && free >= LARGE_MT_GPU_MIB - MT_GPU_MIB + LARGE_MT_RESERVE_MIB;
        let plan = Self {
            stt_on_gpu,
            tts_on_gpu,
            mt_on_gpu,
            large_mt,
            light_mt: false,
            shared_memory: gpu.shared_memory,
            integrated: None,
        };
        if plan.shared_memory && plan.check_ram(gpu.free_mib).is_err() {
            return Self {
                stt_on_gpu: false,
                tts_on_gpu: false,
                mt_on_gpu: false,
                ..plan
            };
        }
        plan
    }

    /// Podział bez grafiki zintegrowanej: wszystko liczy procesor.
    fn without_integrated(self) -> Self {
        Self {
            mt_on_gpu: false,
            shared_memory: false,
            integrated: None,
            ..self
        }
    }

    /// Ile pamięci karty zajmują silniki tego podziału.
    pub fn card_mib(&self) -> u64 {
        let translator = if self.large_mt {
            LARGE_MT_GPU_MIB
        } else {
            MT_GPU_MIB
        };
        [
            (self.stt_on_gpu, STT_GPU_MIB),
            (self.tts_on_gpu, TTS_GPU_MIB),
            (self.mt_on_gpu, translator),
        ]
        .into_iter()
        .filter_map(|(on_gpu, needed)| on_gpu.then_some(needed))
        .sum()
    }

    /// Ten sam podział z lżejszym tłumaczem na procesorze i grafice zintegrowanej (ADR-0162).
    /// Pełny zastępuje go tylko wtedy, gdy lżejszego nie ma na dysku (`has_light`), a pełny
    /// mieści się w wolnym RAM-ie.
    pub fn with_light_mt(self, has_light: bool, free_mib: Option<u64>) -> Self {
        let full = Self {
            light_mt: false,
            ..self
        };
        Self {
            light_mt: (!self.mt_on_gpu || self.integrated.is_some())
                && (has_light || full.check_ram(free_mib).is_err()),
            ..self
        }
    }

    /// RAM, który zajmą modele (MiB); przy wspólnej pamięci razem z modelami na karcie.
    fn needed_ram_mib(&self) -> u64 {
        let mt_ram = if self.light_mt {
            LIGHT_MT_RAM_MIB
        } else {
            MT_RAM_MIB
        };
        let mt_card = if self.integrated.is_some() {
            INTEGRATED_MT_RAM_MIB
        } else {
            MT_GPU_MIB
        };
        [
            (self.stt_on_gpu, STT_GPU_MIB, STT_RAM_MIB),
            (self.tts_on_gpu, TTS_GPU_MIB, TTS_RAM_MIB),
            (self.mt_on_gpu, mt_card, mt_ram),
        ]
        .into_iter()
        .map(|(on_gpu, card, ram)| match (on_gpu, self.shared_memory) {
            (false, _) => ram,
            (true, true) => card,
            (true, false) => 0,
        })
        .sum()
    }

    /// Błąd z radą dla użytkownika, gdy modele nie zmieszczą się w wolnym RAM-ie.
    /// Nieznana ilość wolnej pamięci nie blokuje startu.
    pub fn check_ram(&self, free_mib: Option<u64>) -> Result<(), EngineError> {
        let needed = self.needed_ram_mib();
        let advice = if self.shared_memory || self.light_mt {
            " Jeśli to nie pomoże, wybierz tryb online."
        } else {
            ""
        };
        match free_mib {
            Some(free) if needed > 0 && free < needed + RAM_RESERVE_MIB => {
                Err(EngineError::Unavailable(format!(
                    "za mało wolnej pamięci RAM: potrzeba {:.1} GB, wolne {:.1} GB. Zamknij inne programy i spróbuj ponownie.{advice}",
                    (needed + RAM_RESERVE_MIB) as f64 / 1024.0,
                    free as f64 / 1024.0,
                )))
            }
            _ => Ok(()),
        }
    }

    /// Czy tłumacz na procesorze może zablokować swój model w pamięci.
    /// Przy wspólnej pamięci tylko wtedy, gdy po starcie zostanie [`LOCK_RESERVE_MIB`].
    fn may_lock_memory(&self, free_mib: Option<u64>) -> bool {
        !self.shared_memory
            || free_mib.is_some_and(|free| free >= self.needed_ram_mib() + LOCK_RESERVE_MIB)
    }

    /// Nazwy etapów, które liczy procesor.
    pub fn cpu_stages(&self) -> Vec<&'static str> {
        [
            (self.stt_on_gpu, "rozpoznawanie mowy"),
            (self.mt_on_gpu, "tłumaczenie"),
            (self.tts_on_gpu, "głos"),
        ]
        .into_iter()
        .filter_map(|(on_gpu, stage)| (!on_gpu).then_some(stage))
        .collect()
    }
}

/// Uruchamia narzędzie konsolowe bez migającego okna konsoli (Windows).
pub fn hide_console(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Polecenie programu silnika.
///
/// Katalog roboczy to katalog binarki: archiwa wydań kładą obok niej biblioteki
/// DLL/DYLIB, a na Linuksie szuka ich także `LD_LIBRARY_PATH`.
fn program_command(binary: &Path, args: &[String]) -> Command {
    let mut command = Command::new(binary);
    hide_console(command.args(args));
    // Inaczej Vulkan bierze pamięć widoczną dla procesora, a Windows trzyma jej część
    // w RAM-ie mimo wolnego miejsca na karcie: Hy-MT3 7B pisał 9,5 zamiast 58 tokenów/s.
    command.env("GGML_VK_DISABLE_HOST_VISIBLE_VIDMEM", "1");
    if let Some(dir) = binary.parent().filter(|dir| !dir.as_os_str().is_empty()) {
        command.current_dir(dir);
        #[cfg(target_os = "linux")]
        {
            let mut paths = vec![dir.to_path_buf()];
            paths.extend(std::env::split_paths(
                &std::env::var_os("LD_LIBRARY_PATH").unwrap_or_default(),
            ));
            if let Ok(joined) = std::env::join_paths(paths) {
                command.env("LD_LIBRARY_PATH", joined);
            }
        }
    }
    command
}

/// Błąd startu przerwanego przez użytkownika.
fn start_cancelled() -> EngineError {
    EngineError::Unavailable("start silników anulowany".to_string())
}

/// Proces serwera silnika; zabijany w `Drop`, więc nie zostaje osierocony.
#[derive(Debug, Default)]
pub struct SidecarProcess {
    child: Option<Child>,
    /// Plik modelu z argumentów uruchomienia.
    model: Option<String>,
}

/// Silnik lokalny widziany przez diagnostykę: co wczytał, gdzie liczy i który to proces.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoadedEngine {
    /// Rola: `stt`, `mt` albo `tts`.
    pub name: &'static str,
    /// Nazwa pliku modelu.
    pub model: Option<String>,
    pub on_gpu: bool,
    /// Czy karta silnika bierze pamięć z RAM-u (Mac, grafika zintegrowana).
    pub shared_memory: bool,
    /// `None`, gdy silnik nie działa albo właśnie się wznawia.
    pub pid: Option<u32>,
}

/// Nazwa pliku modelu z argumentów; serwer głosu ma model w `--backbone`, a w `--model` kodek.
fn model_name(args: &[String]) -> Option<String> {
    let flag = args
        .iter()
        .position(|arg| ["-m", "--model", "--backbone"].contains(&arg.as_str()))?;
    let name = Path::new(args.get(flag + 1)?).file_name()?;
    Some(name.to_string_lossy().into_owned())
}

impl SidecarProcess {
    /// Uruchamia serwer silnika z argumentami.
    pub fn spawn(binary: &Path, args: &[String]) -> Result<Self, EngineError> {
        let command = program_command(binary, args);
        let child = crate::child_guard::spawn_guarded(command).map_err(|error| {
            EngineError::Unavailable(format!("nie można uruchomić {}: {error}", binary.display()))
        })?;
        Ok(Self {
            child: Some(child),
            model: model_name(args),
        })
    }

    /// Identyfikator procesu potomnego (do testów i diagnostyki).
    pub fn id(&self) -> Option<u32> {
        self.child.as_ref().map(Child::id)
    }

    /// Czy proces nadal działa (zakończony proces jest zwalniany).
    pub fn is_running(&mut self) -> bool {
        match self.child.as_mut() {
            Some(child) => matches!(child.try_wait(), Ok(None)),
            None => false,
        }
    }

    /// Czeka, aż serwer odpowie 2xx na `GET /health`, nie dłużej niż `policy.timeout`.
    /// Ustawienie `cancel` przerywa czekanie przy najbliższej próbie.
    pub fn wait_ready(
        &mut self,
        base_url: &str,
        policy: WaitPolicy,
        cancel: &AtomicBool,
    ) -> Result<(), EngineError> {
        let mut sleep = std::thread::sleep;
        let mut now = Instant::now;
        self.wait_ready_with(base_url, policy, cancel, &mut sleep, &mut now)
    }

    /// `wait_ready` z wstrzykiwanym zegarem i usypiaczem (testy bez czekania).
    pub fn wait_ready_with(
        &mut self,
        base_url: &str,
        policy: WaitPolicy,
        cancel: &AtomicBool,
        sleep: &mut dyn FnMut(Duration),
        now: &mut dyn FnMut() -> Instant,
    ) -> Result<(), EngineError> {
        let probe_timeout = policy.timeout.min(Duration::from_secs(2));
        let agent = agent(probe_timeout.max(Duration::from_millis(50)));
        let url = format!("{}/health", base_url.trim_end_matches('/'));
        let started = now();
        loop {
            if cancel.load(Ordering::SeqCst) {
                return Err(start_cancelled());
            }
            if !self.is_running() {
                return Err(EngineError::Unavailable(
                    "proces silnika zakończył się przed zgłoszeniem gotowości".to_string(),
                ));
            }
            let ready = match agent.get(&url).call() {
                Ok(response) => (200..300).contains(&response.status().as_u16()),
                Err(_) => false,
            };
            if ready {
                return Ok(());
            }
            if now().duration_since(started) >= policy.timeout {
                return Err(EngineError::Timeout);
            }
            sleep(policy.poll_interval);
        }
    }

    /// Zatrzymuje proces; wywołanie wielokrotne i po `Drop` nie robi nic złego.
    pub fn stop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Drop for SidecarProcess {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Limit czasu i odstęp między sprawdzeniami gotowości serwera.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WaitPolicy {
    /// Maksymalny czas czekania na `/health`.
    pub timeout: Duration,
    /// Odstęp między próbami.
    pub poll_interval: Duration,
}

impl Default for WaitPolicy {
    fn default() -> Self {
        Self {
            timeout: Duration::from_secs(60),
            poll_interval: Duration::from_millis(250),
        }
    }
}

/// Adres i limit czasu lokalnego serwera silnika.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalEndpointConfig {
    /// Bazowy adres HTTP, np. `http://127.0.0.1:8000`.
    pub base_url: String,
    /// Limit czasu połączenia i odczytu.
    pub timeout: Duration,
}

/// Wolny port na pętli zwrotnej (gniazdo zamykane przed startem serwera).
///
/// `shortcut: port może zająć inny proces między zamknięciem gniazda a startem
/// serwera; wtedy start kończy się błędem gotowości i wystarczy ponowić`.
pub fn free_local_port() -> Result<u16, EngineError> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| {
        EngineError::Unavailable(format!("nie można zarezerwować portu lokalnego: {error}"))
    })?;
    listener
        .local_addr()
        .map(|address| address.port())
        .map_err(|error| EngineError::Unavailable(format!("nie można odczytać portu: {error}")))
}

/// Polecenie jednego silnika: binarka i argumenty.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineCommand {
    /// Nazwa roli (`stt`, `mt`, `tts`).
    pub name: &'static str,
    /// Ścieżka binarki serwera.
    pub binary: PathBuf,
    /// Argumenty procesu.
    pub args: Vec<String>,
    /// Port, na którym serwer słucha (ten sam co w `args`).
    pub port: u16,
}

/// Ścieżki binarek trzech silników lokalnych.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnginePaths {
    /// `whisper-server`; `None`, gdy mowę rozpoznaje procesor.
    pub stt: Option<PathBuf>,
    /// `llama-server`: tłumaczenie, a na procesorze także rozpoznawanie mowy (ADR-0160).
    pub mt: PathBuf,
    /// `tts-server`; `None`, gdy głos liczy procesor w procesie nadawcy.
    pub tts: Option<PathBuf>,
}

/// Ścieżki modeli trzech silników lokalnych.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineModels {
    /// Filtr szumu, liczony w procesie nadawcy.
    pub denoiser: PathBuf,
    /// Model whisper.cpp na kartę; pusta ścieżka, gdy mowę rozpoznaje procesor.
    pub stt: PathBuf,
    /// Cohere Nano na procesor (ADR-0160).
    pub stt_cpu: PathBuf,
    /// Część Cohere Nano, która słucha dźwięku (`--mmproj`).
    pub stt_cpu_audio: PathBuf,
    /// Mały model tłumaczenia dla `llama-server`, także zapas na procesor; przy
    /// [`Placement::light_mt`] plik lżejszego modelu.
    pub mt: PathBuf,
    /// Większy model tłumaczenia na kartę (ADR-0142).
    pub mt_large: PathBuf,
    /// Backbone TTS dla `tts-server`.
    pub tts: PathBuf,
    /// Codec TTS dla `tts-server`.
    pub tts_codec: PathBuf,
    /// Katalog modeli z głosem na procesor ([`crate::supertonic`]).
    pub cpu_voice: PathBuf,
}

/// Limit czasu żądania do lokalnego silnika (dłuższy niż domyślne 3 s dla chmury).
pub const LOCAL_ENGINE_TIMEOUT_SECS: u64 = 30;

/// Uruchomione silniki lokalne: adresy HTTP i procesy potomne.
#[derive(Debug)]
pub struct LocalEngines {
    engines: Vec<EngineHandle>,
    stopping: Arc<AtomicBool>,
    voice_moved: Arc<AtomicBool>,
    denoiser: Option<PathBuf>,
    cpu_voice: Option<PathBuf>,
    placement: Option<Placement>,
    integrated_error: Option<String>,
}

impl LocalEngines {
    /// Uruchamia STT, MT i TTS; błąd któregokolwiek silnika zatrzymuje już uruchomione
    /// procesy i zwraca błąd. Tak samo działa ustawienie `cancel`. Po błędzie z grafiką
    /// zintegrowaną zestaw rusza jeszcze raz, na procesorze (ADR-0158).
    pub fn start(
        paths: &EnginePaths,
        models: &EngineModels,
        placement: Placement,
        gpu: fn() -> GpuStatus,
        cancel: &AtomicBool,
    ) -> Result<Self, EngineError> {
        start_or_leave_integrated(placement, cancel, |placement| {
            Self::start_with_free_ram(paths, models, placement, gpu, free_ram_mib(), cancel)
        })
        .map(|(engines, error)| engines.with_integrated_error(error))
    }

    /// Zapamiętuje, dlaczego grafika zintegrowana nie ruszyła: dziennik sesji powstaje
    /// dopiero po starcie silników.
    pub fn with_integrated_error(mut self, error: Option<String>) -> Self {
        self.integrated_error = error;
        self
    }

    /// Dlaczego zestaw liczy na procesorze mimo włączonej grafiki zintegrowanej.
    pub fn integrated_error(&self) -> Option<String> {
        self.integrated_error.clone()
    }

    /// Jak [`Self::start`], ale z podaną wolną pamięcią (maszyna CI z macOS ma jej za mało)
    /// i bez drugiej próby na procesorze.
    #[doc(hidden)]
    pub fn start_with_free_ram(
        paths: &EnginePaths,
        models: &EngineModels,
        placement: Placement,
        gpu: fn() -> GpuStatus,
        free_mib: Option<u64>,
        cancel: &AtomicBool,
    ) -> Result<Self, EngineError> {
        placement.check_ram(free_mib)?;
        let lock_memory = placement.may_lock_memory(free_mib);
        let use_voice_dir = if paths.tts.is_some() {
            match install_polish_voice(&voice_dir(&models.tts)) {
                Ok(()) => true,
                Err(error) => {
                    // Bez katalogu głosów mówi głos wbudowany w model, zamiast zatrzymać TTS.
                    session_log::event(
                        "polish_voice_install_failed",
                        serde_json::json!({ "kind": format!("{:?}", error.kind()) }),
                    );
                    false
                }
            }
        } else {
            false
        };
        let commands = engine_commands(paths, models, placement, use_voice_dir, lock_memory)?;
        let backups = backup_plans(paths, models, placement, &commands, gpu, lock_memory);
        let mut engines = Self::launch(
            commands,
            WaitPolicy {
                timeout: START_TIMEOUT,
                ..WaitPolicy::default()
            },
            cancel,
            &mut |process, config, policy| process.wait_ready(&config.base_url, policy, cancel),
        )?;
        engines.denoiser = Some(models.denoiser.clone());
        engines.cpu_voice = Some(models.cpu_voice.clone());
        engines.placement = Some(placement);
        for (name, plan) in backups {
            engines.set_restart(name, plan);
        }
        Ok(engines)
    }

    /// Uruchamia podane silniki po kolei; `wait` decyduje, kiedy silnik jest gotowy.
    ///
    /// Testy podstawiają `wait` bez HTTP, więc cykl życia procesów sprawdza się bez sieci.
    pub fn launch(
        commands: Vec<EngineCommand>,
        policy: WaitPolicy,
        cancel: &AtomicBool,
        wait: &mut dyn FnMut(
            &mut SidecarProcess,
            &LocalEndpointConfig,
            WaitPolicy,
        ) -> Result<(), EngineError>,
    ) -> Result<Self, EngineError> {
        let mut engines = Self {
            engines: Vec::new(),
            stopping: Arc::new(AtomicBool::new(false)),
            voice_moved: Arc::default(),
            denoiser: None,
            cpu_voice: None,
            placement: None,
            integrated_error: None,
        };
        for command in commands {
            if cancel.load(Ordering::SeqCst) {
                return Err(start_cancelled());
            }
            let config = LocalEndpointConfig {
                base_url: format!("http://127.0.0.1:{}", command.port),
                timeout: Duration::from_secs(LOCAL_ENGINE_TIMEOUT_SECS),
            };
            let mut process = SidecarProcess::spawn(&command.binary, &command.args)?;
            if let Err(error) = wait(&mut process, &config, policy) {
                return Err(EngineError::Unavailable(format!(
                    "silnik {}: {error}",
                    command.name
                )));
            }
            engines.engines.push(EngineHandle {
                name: command.name,
                config,
                state: Arc::new(Mutex::new(EngineState {
                    process,
                    failures: 0,
                    restart: None,
                })),
                stopping: Arc::clone(&engines.stopping),
            });
        }
        Ok(engines)
    }

    /// Adres serwera o danej roli (`stt`, `mt`, `tts`).
    pub fn endpoint(&self, name: &str) -> Option<&LocalEndpointConfig> {
        self.engine(name).map(|engine| &engine.config)
    }

    /// Uchwyt silnika o danej roli; adapter wznawia nim silnik po awarii.
    pub fn engine(&self, name: &str) -> Option<&EngineHandle> {
        self.engines.iter().find(|engine| engine.name == name)
    }

    /// Ustala, jak wznowić silnik `name` po awarii.
    pub fn set_restart(&mut self, name: &str, plan: RestartPlan) {
        if let Some(engine) = self.engine(name) {
            engine.lock().restart = Some(plan);
        }
    }

    /// Plik filtra szumu (ADR-0130); `None`, gdy zestaw powstał bez niego (testy).
    pub fn denoiser(&self) -> Option<&Path> {
        self.denoiser.as_deref()
    }

    /// Katalog głosu liczonego na procesorze; `None`, gdy zestaw powstał bez niego (testy).
    pub fn cpu_voice(&self) -> Option<&Path> {
        self.cpu_voice.as_deref()
    }

    /// Podział silników między kartę i procesor, także po awariach; `None`, gdy zestaw
    /// powstał bez niego (testy).
    pub fn placement(&self) -> Option<Placement> {
        let moved = |name: &str| self.engine(name).is_some_and(EngineHandle::moved_to_cpu);
        self.placement.map(|start| Placement {
            stt_on_gpu: start.stt_on_gpu && !moved("stt"),
            mt_on_gpu: start.mt_on_gpu && !moved("mt"),
            large_mt: start.large_mt && !moved("mt"),
            light_mt: start.light_mt,
            shared_memory: start.shared_memory,
            integrated: start.integrated.filter(|_| !moved("mt")),
            tts_on_gpu: start.tts_on_gpu && !self.voice_moved.load(Ordering::SeqCst),
        })
    }

    /// Silniki działające jako osobne procesy. Głos przeniesiony na procesor liczy program
    /// nadawcy, więc jego serwer z karty nie jest już wtedy na liście.
    pub fn loaded(&self) -> Vec<LoadedEngine> {
        let placement = self.placement();
        self.engines
            .iter()
            .filter(|engine| engine.name != "tts" || !self.voice_moved.load(Ordering::SeqCst))
            .map(|engine| {
                let (model, pid) = engine.loaded();
                LoadedEngine {
                    name: engine.name,
                    model,
                    on_gpu: placement.is_some_and(|now| match engine.name {
                        "stt" => now.stt_on_gpu,
                        "mt" => now.mt_on_gpu,
                        _ => now.tts_on_gpu,
                    }),
                    shared_memory: placement.is_some_and(|now| now.shared_memory),
                    pid,
                }
            })
            .collect()
    }

    /// Znacznik, że mówi głos zapasowy; ustawia go [`BackupVoice`].
    pub fn voice_moved(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.voice_moved)
    }

    /// Nazwy etapów, które po awarii przeszły z karty na procesor.
    pub fn moved_stages(&self) -> Vec<&'static str> {
        let (Some(start), Some(now)) = (self.placement, self.placement()) else {
            return Vec::new();
        };
        let before = start.cpu_stages();
        now.cpu_stages()
            .into_iter()
            .filter(|stage| !before.contains(stage))
            .collect()
    }

    /// Czy wszystkie uruchomione silniki nadal działają (np. sterownik GPU ich nie ubił).
    /// Silnik w trakcie wznawiania liczy się jako działający.
    pub fn all_running(&self) -> bool {
        self.dead_engine().is_none()
    }

    /// Nazwa pierwszego silnika, którego proces nie działa.
    pub fn dead_engine(&self) -> Option<&'static str> {
        let dead = |engine: &&EngineHandle| !engine.is_running();
        self.engines.iter().find(dead).map(|engine| engine.name)
    }

    /// Zatrzymuje wszystkie procesy silników; przerywa też trwające wznawianie.
    pub fn stop(&mut self) {
        self.stopping.store(true, Ordering::SeqCst);
        for engine in &self.engines {
            engine.lock().process.stop();
        }
        self.engines.clear();
    }
}

/// Po tylu złych odpowiedziach z rzędu działający silnik jest uruchamiany od nowa.
const ENGINE_FAILURES: u32 = 2;

/// Limit czasu na odczyt stanu karty: sterownik po awarii potrafi się zawiesić.
const GPU_STATUS_TIMEOUT: Duration = Duration::from_secs(5);

/// Stan karty albo `None`, gdy nie przyszedł w [`GPU_STATUS_TIMEOUT`].
fn gpu_status_in_time(gpu: fn() -> GpuStatus) -> Option<GpuStatus> {
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || sender.send(gpu()));
    receiver.recv_timeout(GPU_STATUS_TIMEOUT).ok()
}

/// Ile czekać, aż silnik po nieudanym żądaniu odpowie albo jego proces zniknie.
const FAILED_ENGINE_GRACE: Duration = Duration::from_secs(5);

/// Jak wznowić silnik, który padł w trakcie transmisji (ADR-0134).
#[derive(Debug, Clone)]
pub struct RestartPlan {
    /// Ponowna próba na karcie; po niej zostaje już tylko procesor.
    pub on_gpu: Option<GpuRestart>,
    /// Wersja silnika na procesor, na tym samym porcie.
    pub on_cpu: EngineCommand,
    /// Czy silnik pracuje już na procesorze.
    pub moved_to_cpu: bool,
}

/// Jednorazowa próba wznowienia na karcie.
#[derive(Debug, Clone)]
pub struct GpuRestart {
    /// Polecenie, którym silnik działał do awarii.
    pub command: EngineCommand,
    /// Wolna pamięć karty, której wymaga, razem z zapasem (MiB).
    pub needed_mib: u64,
    /// Bieżący stan karty.
    pub gpu: fn() -> GpuStatus,
}

#[derive(Debug)]
struct EngineState {
    process: SidecarProcess,
    /// Błędy z rzędu, po których proces nadal działa.
    failures: u32,
    restart: Option<RestartPlan>,
}

/// Uchwyt jednego silnika, wspólny dla zestawu i adaptera.
#[derive(Debug, Clone)]
pub struct EngineHandle {
    name: &'static str,
    config: LocalEndpointConfig,
    state: Arc<Mutex<EngineState>>,
    stopping: Arc<AtomicBool>,
}

impl EngineHandle {
    fn lock(&self) -> MutexGuard<'_, EngineState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Bez czekania: zajęty silnik właśnie się wznawia.
    fn is_running(&self) -> bool {
        match self.state.try_lock() {
            Ok(mut state) => state.process.is_running(),
            Err(TryLockError::Poisoned(state)) => state.into_inner().process.is_running(),
            Err(TryLockError::WouldBlock) => true,
        }
    }

    /// Model i proces; bez czekania, bo zajęty silnik właśnie się wznawia.
    fn loaded(&self) -> (Option<String>, Option<u32>) {
        let read = |state: &mut EngineState| {
            let process = &mut state.process;
            let pid = process.is_running().then(|| process.id()).flatten();
            (process.model.clone(), pid)
        };
        match self.state.try_lock() {
            Ok(mut state) => read(&mut state),
            Err(TryLockError::Poisoned(state)) => read(&mut state.into_inner()),
            Err(TryLockError::WouldBlock) => (None, None),
        }
    }

    fn moved_to_cpu(&self) -> bool {
        let moved = |state: &EngineState| {
            state
                .restart
                .as_ref()
                .is_some_and(|restart| restart.moved_to_cpu)
        };
        match self.state.try_lock() {
            Ok(state) => moved(&state),
            Err(_) => false,
        }
    }

    /// Po nieudanym połączeniu doprowadza silnik do działania. `true` = warto powtórzyć żądanie.
    ///
    /// Trwa tyle, co wczytanie modelu; zatrzymanie zestawu przerywa czekanie.
    pub fn revive(&self) -> bool {
        self.restart(false)
    }

    /// Zwalnia kartę: uruchamia wersję silnika na procesor. `false`, gdy silnik już tam
    /// pracuje albo nie wstał.
    pub fn leave_card(&self) -> bool {
        match self.lock().restart.as_mut() {
            Some(plan) if !plan.moved_to_cpu => plan.on_gpu = None,
            _ => return false,
        }
        self.restart(true)
    }

    /// Czy błąd działającego silnika wymaga uruchomienia go od nowa: zawieszenie od razu,
    /// zła odpowiedź po [`ENGINE_FAILURES`] razach z rzędu.
    fn is_broken(&self, error: &EngineError) -> bool {
        let mut state = self.lock();
        state.failures += 1;
        session_log::event(
            "engine_error",
            serde_json::json!({ "error": error.to_string(), "in_a_row": state.failures }),
        );
        matches!(error, EngineError::Timeout) || state.failures >= ENGINE_FAILURES
    }

    /// `force` = nie ufaj `/health`: silnik bez pamięci nadal zgłasza gotowość.
    fn restart(&self, force: bool) -> bool {
        let mut state = self.lock();
        let EngineState {
            process,
            failures,
            restart,
        } = &mut *state;
        *failures = 0;
        let Some(plan) = restart else {
            return false;
        };
        let wait = |process: &mut SidecarProcess, timeout: Duration| {
            let policy = WaitPolicy {
                timeout,
                ..WaitPolicy::default()
            };
            process
                .wait_ready(&self.config.base_url, policy, &self.stopping)
                .is_ok()
        };
        // Serwer mógł odmówić tylko raz, a zabity proces znika z opóźnieniem.
        if !force && wait(process, FAILED_ENGINE_GRACE) {
            return true;
        }
        process.stop();
        if self.stopping.load(Ordering::SeqCst) {
            return false;
        }
        let retry = plan.on_gpu.take().filter(|retry| {
            let Some(gpu) = gpu_status_in_time(retry.gpu) else {
                return false;
            };
            gpu.has_room(retry.needed_mib)
        });
        let attempts = retry
            .map(|retry| (retry.command, false))
            .into_iter()
            .chain([(plan.on_cpu.clone(), true)]);
        for (command, on_cpu) in attempts {
            if self.stopping.load(Ordering::SeqCst) {
                return false;
            }
            plan.moved_to_cpu = on_cpu;
            let Ok(started) = SidecarProcess::spawn(&command.binary, &command.args) else {
                continue;
            };
            *process = started;
            let ready = wait(process, WaitPolicy::default().timeout);
            session_log::event(
                "engine_restarted",
                serde_json::json!({
                    "engine": command.binary.file_stem().map(|name| name.to_string_lossy()),
                    "on_cpu": on_cpu,
                    "ready": ready,
                }),
            );
            if ready {
                return true;
            }
            process.stop();
        }
        false
    }
}

/// Wysyła żądanie; gdy silnik nie odpowiada, wznawia go i powtarza żądanie raz.
fn with_revival<T>(
    engine: Option<&EngineHandle>,
    mut request: impl FnMut() -> Result<T, EngineError>,
) -> Result<T, EngineError> {
    match (request(), engine) {
        (Err(EngineError::Unavailable(_)), Some(engine)) if engine.revive() => request(),
        (Err(error), Some(engine))
            if !matches!(error, EngineError::Unavailable(_))
                && engine.is_broken(&error)
                && engine.restart(true) =>
        {
            request()
        }
        (Ok(answer), Some(engine)) => {
            engine.lock().failures = 0;
            Ok(answer)
        }
        (result, _) => result,
    }
}

impl Drop for LocalEngines {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Ścieżka modelu względem katalogu binarki, który jest katalogiem roboczym serwera.
///
/// `whisper-server` i `tts-server` na Windows dostają argumenty w stronie kodowej ANSI,
/// a otwierają plik jak UTF-8, więc nie otworzą modelu z profilu `C:\\Users\\Paweł`.
/// Ścieżka względna omija nazwę użytkownika. Bez wspólnego początku (inny dysk) albo
/// gdy ścieżki nie są bezwzględne zostaje oryginał.
fn model_argument(model: &Path, binary: &Path) -> PathBuf {
    let Some(dir) = binary.parent().filter(|_| cfg!(windows)) else {
        return model.to_path_buf();
    };
    if !model.is_absolute() || !dir.is_absolute() {
        return model.to_path_buf();
    }
    let shared = model
        .components()
        .zip(dir.components())
        .take_while(|(a, b)| a == b)
        .count();
    if shared == 0 {
        return model.to_path_buf();
    }
    let up = dir.components().skip(shared).map(|_| "..");
    let mut relative: PathBuf = up.collect();
    relative.extend(model.components().skip(shared));
    relative
}

/// Katalog głosów dla `tts-server`, obok modeli.
fn voice_dir(tts_model: &Path) -> PathBuf {
    tts_model.with_file_name("voices")
}

/// Sprawdza bez wczytywania wielkich lub specjalnych plików, czy plik ma dokładnie oczekiwaną treść.
fn file_matches(path: &Path, expected: &[u8]) -> bool {
    std::fs::symlink_metadata(path)
        .is_ok_and(|meta| meta.is_file() && meta.len() == expected.len() as u64)
        && std::fs::read(path).ok().as_deref() == Some(expected)
}

/// Tworzy nowy unikalny plik tymczasowy (bez podążania za symlinkiem i bez kolizji nazw).
fn write_unique_temp(dir: &Path, extension: &str, content: &[u8]) -> std::io::Result<PathBuf> {
    use std::io::Write;
    static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);
    let pid = std::process::id();
    for _ in 0..16 {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let temp = dir.join(format!("{POLISH_VOICE}.{extension}.{pid}.{seq}.tmp"));
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
        {
            Ok(mut handle) => {
                if let Err(error) = handle.write_all(content).and_then(|()| handle.flush()) {
                    drop(handle);
                    let _ = std::fs::remove_file(&temp);
                    return Err(error);
                }
                return Ok(temp);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        "nie udało się utworzyć unikalnego pliku tymczasowego głosu",
    ))
}

/// Zapisuje parę plików polskiego głosu atomowo (najpierw oba pliki tymczasowe, potem zamiana);
/// pliki takie same jak w programie zostawia.
fn install_polish_voice(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let mut staged: Vec<(PathBuf, PathBuf)> = Vec::with_capacity(2);
    for (extension, content) in [("gguf", POLISH_VOICE_PROFILE), ("json", POLISH_VOICE_ABOUT)] {
        let file = dir.join(POLISH_VOICE).with_extension(extension);
        if !file_matches(&file, content) {
            match write_unique_temp(dir, extension, content) {
                Ok(temp) => staged.push((temp, file)),
                Err(error) => {
                    for (leftover, _) in staged {
                        let _ = std::fs::remove_file(leftover);
                    }
                    return Err(error);
                }
            }
        }
    }
    let mut remaining = staged.into_iter();
    while let Some((temp, file)) = remaining.next() {
        if let Err(error) = std::fs::rename(&temp, &file) {
            let _ = std::fs::remove_file(&temp);
            for (leftover, _) in remaining {
                let _ = std::fs::remove_file(leftover);
            }
            return Err(error);
        }
    }
    Ok(())
}

/// Ile czekać na listę kart: sterownik potrafi się zawiesić, a pierwszy odczyt trwa ok. 3 s.
const DEVICE_LIST_TIMEOUT: Duration = Duration::from_secs(10);

/// Początki nazw grafik zintegrowanych, bez „(TM)” i „(R)”. `llama-server` nie podaje
/// rodzaju karty, więc nazwa spoza listy znaczy brak takiej grafiki (ADR-0158).
const INTEGRATED_GPUS: &[&str] = &[
    "amd radeon graphics",
    "amd radeon 610m",
    "amd radeon 660m",
    "amd radeon 680m",
    "amd radeon 740m",
    "amd radeon 760m",
    "amd radeon 780m",
    "amd radeon 840m",
    "amd radeon 860m",
    "amd radeon 880m",
    "amd radeon 890m",
    "amd radeon 8040s",
    "amd radeon 8050s",
    "amd radeon 8060s",
    "amd radeon vega 3",
    "amd radeon vega 6",
    "amd radeon vega 7",
    "amd radeon vega 8",
    "amd radeon vega 9",
    "amd radeon vega 10",
    "amd radeon vega 11",
    "amd radeon rx vega 10",
    "amd radeon rx vega 11",
    "intel graphics",
    "intel hd graphics",
    "intel uhd graphics",
    "intel xe graphics",
    "intel iris graphics",
    "intel iris plus graphics",
    "intel iris pro graphics",
    "intel iris xe graphics",
    "intel arc graphics",
    "intel arc 130t",
    "intel arc 130v",
    "intel arc 140t",
    "intel arc 140v",
];

fn is_integrated_gpu(name: &str) -> bool {
    let name = name.to_lowercase().replace("(tm)", "").replace("(r)", "");
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let name = name.strip_prefix("mesa ").unwrap_or(&name);
    INTEGRATED_GPUS.iter().any(|known| {
        name.strip_prefix(known)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with(' '))
    })
}

/// Numer Vulkan i nazwa grafiki zintegrowanej z odpowiedzi `llama-server --list-devices`,
/// czyli z wierszy `  Vulkan1: nazwa (16226 MiB, 15415 MiB free)`. Karta NVIDIA na liście
/// znaczy, że zawiódł jej sterownik, a nie że jej nie ma.
fn parse_integrated_gpu(output: &str) -> Option<(u32, String)> {
    let cards: Vec<(u32, &str)> = output
        .lines()
        .filter_map(|line| {
            let (index, rest) = line.trim().strip_prefix("Vulkan")?.split_once(": ")?;
            let (name, _) = rest.strip_suffix(" MiB free)")?.rsplit_once(" (")?;
            Some((index.parse().ok()?, name))
        })
        .collect();
    if cards.iter().any(|(_, name)| name.contains("NVIDIA")) {
        return None;
    }
    let (index, name) = cards
        .into_iter()
        .find(|(_, name)| is_integrated_gpu(name))?;
    Some((index, name.to_string()))
}

/// Standardowe wyjście krótkiego programu; `None`, gdy nie skończył w `timeout`.
pub fn output_in_time(binary: &Path, args: &[String], timeout: Duration) -> Option<String> {
    use std::io::Read;
    use std::process::Stdio;
    let mut command = program_command(binary, args);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = crate::child_guard::spawn_guarded(command).ok()?;
    let mut stdout = child.stdout.take()?;
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut output = Vec::new();
        let read = stdout.read_to_end(&mut output);
        let _ = sender.send(read.map(|_| output));
    });
    let output = receiver.recv_timeout(timeout);
    let _ = child.kill();
    // Proces zawieszony w sterowniku może nie zniknąć od razu, więc nikt na niego nie czeka.
    std::thread::spawn(move || child.wait());
    Some(String::from_utf8_lossy(&output.ok()?.ok()?).into_owned())
}

/// Grafika zintegrowana, którą widzi ten `llama-server`; `None` także wtedy, gdy program
/// nie odpowiada albo odpowiada czymś nieznanym (ADR-0158).
pub fn find_integrated_gpu(llama_server: &Path) -> Option<GpuStatus> {
    let args = ["--list-devices".to_string()];
    let output = output_in_time(llama_server, &args, DEVICE_LIST_TIMEOUT)?;
    let (index, name) = parse_integrated_gpu(&output)?;
    Some(GpuStatus {
        name: Some(name),
        integrated: Some(index),
        ..integrated_memory()
    })
}

/// Pamięć grafiki zintegrowanej to wolny RAM: wartość od sterownika go nie uwzględnia.
fn integrated_memory() -> GpuStatus {
    GpuStatus {
        available: true,
        name: None,
        reason: "wykryto zintegrowaną grafikę".to_string(),
        free_mib: free_ram_mib(),
        shared_memory: true,
        integrated: None,
    }
}

/// Uruchamia silniki; gdy nie wstaną na grafice zintegrowanej, próbuje na procesorze
/// i oddaje też przyczynę.
fn start_or_leave_integrated<T>(
    placement: Placement,
    cancel: &AtomicBool,
    mut start: impl FnMut(Placement) -> Result<T, EngineError>,
) -> Result<(T, Option<String>), EngineError> {
    match start(placement) {
        Err(error) if placement.integrated.is_some() && !cancel.load(Ordering::SeqCst) => {
            start(placement.without_integrated()).map(|started| (started, Some(error.to_string())))
        }
        result => result.map(|started| (started, None)),
    }
}

/// Polecenia serwerów, każdy na własnym wolnym porcie.
fn engine_commands(
    paths: &EnginePaths,
    models: &EngineModels,
    placement: Placement,
    use_voice_dir: bool,
    lock_memory: bool,
) -> Result<Vec<EngineCommand>, EngineError> {
    let stt_port = free_local_port()?;
    let mt_port = free_local_port()?;
    let (mt_model, mt_context) = if placement.large_mt {
        (&models.mt_large, LARGE_MT_CONTEXT)
    } else {
        (&models.mt, SMALL_MT_CONTEXT)
    };
    let mut mt_args = llama_server_args(
        &model_argument(mt_model, &paths.mt),
        mt_port,
        placement.mt_on_gpu,
        mt_context,
        lock_memory,
    );
    if let Some(index) = placement.integrated {
        mt_args.extend(["--device".to_string(), format!("Vulkan{index}")]);
    }
    let stt = match &paths.stt {
        Some(whisper) => EngineCommand {
            name: "stt",
            binary: whisper.clone(),
            args: whisper_server_args(&model_argument(&models.stt, whisper), stt_port),
            port: stt_port,
        },
        None => cpu_stt_command(paths, models, stt_port),
    };
    let mut commands = vec![
        stt,
        EngineCommand {
            name: "mt",
            binary: paths.mt.clone(),
            args: mt_args,
            port: mt_port,
        },
    ];
    if let Some(tts) = &paths.tts {
        let port = free_local_port()?;
        let mut args = codec_tts_server_args(
            &model_argument(&models.tts, tts),
            &model_argument(&models.tts_codec, tts),
            port,
        );
        if use_voice_dir {
            let voices = model_argument(&voice_dir(&models.tts), tts);
            args.extend(["--voice-dir".to_string(), voices.display().to_string()]);
        }
        commands.push(EngineCommand {
            name: "tts",
            binary: tts.clone(),
            args,
            port,
        });
    }
    Ok(commands)
}

/// Wolny RAM w MiB; `None`, gdy system go nie podaje.
#[cfg(windows)]
pub fn free_ram_mib() -> Option<u64> {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut status = MEMORYSTATUSEX {
        dwLength: size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    // SAFETY: wskaźnik na poprawną strukturę z ustawionym rozmiarem, ważny przez całe wywołanie.
    let known = unsafe { GlobalMemoryStatusEx(&mut status) } != 0;
    known.then_some(status.ullAvailPhys >> 20)
}

/// Wolny RAM w MiB; `None`, gdy system go nie podaje.
#[cfg(target_os = "macos")]
pub fn free_ram_mib() -> Option<u64> {
    parse_vm_stat(&system_tool("/usr/bin/vm_stat", &[])?)
}

/// Pamięć dla modeli na karcie Apple w MiB; `None`, gdy system jej nie podaje.
#[cfg(target_os = "macos")]
pub fn free_shared_memory_mib() -> Option<u64> {
    let total = parse_memsize(&system_tool("/usr/sbin/sysctl", &["-n", "hw.memsize"])?)?;
    Some(shared_card_limit(total, free_ram_mib()?))
}

#[cfg(target_os = "macos")]
fn system_tool(program: &str, args: &[&str]) -> Option<String> {
    let output = Command::new(program).args(args).output().ok()?;
    let text = String::from_utf8(output.stdout).ok()?;
    output.status.success().then_some(text)
}

/// Wolny RAM w MiB; `None`, gdy system go nie podaje.
#[cfg(not(any(windows, target_os = "macos")))]
pub fn free_ram_mib() -> Option<u64> {
    let info = std::fs::read_to_string("/proc/meminfo").ok()?;
    let line = info
        .lines()
        .find_map(|line| line.strip_prefix("MemAvailable:"))?;
    let kib: u64 = line.split_whitespace().next()?.parse().ok()?;
    Some(kib >> 10)
}

/// Rozmiar całej pamięci w MiB z `sysctl -n hw.memsize`.
#[cfg(any(test, target_os = "macos"))]
fn parse_memsize(output: &str) -> Option<u64> {
    let bytes: u64 = output.trim().parse().ok()?;
    Some(bytes >> 20)
}

/// Pamięć w MiB, którą macOS może od razu oddać: strony wolne, do usunięcia i nieaktywne
/// albo kopie plików. Świeżo pobrane modele leżą w kopiach plików jako strony aktywne.
#[cfg(any(test, target_os = "macos"))]
fn parse_vm_stat(output: &str) -> Option<u64> {
    let (_, rest) = output.split_once("page size of ")?;
    let page_bytes: u64 = rest.split_whitespace().next()?.parse().ok()?;
    let pages = |label: &str| -> Option<u64> {
        let count = output.lines().find_map(|line| line.strip_prefix(label))?;
        count.trim().trim_end_matches('.').parse().ok()
    };
    let free = pages("Pages free:")?
        .checked_add(pages("Pages inactive:")?.max(pages("File-backed pages:").unwrap_or(0)))?
        .checked_add(pages("Pages purgeable:")?)?;
    Some(free.checked_mul(page_bytes)? >> 20)
}

/// Ile wspólnej pamięci mogą zająć modele: tyle, ile jest wolne, ale najwyżej 65% całości.
#[cfg(any(test, target_os = "macos"))]
fn shared_card_limit(total_mib: u64, free_mib: u64) -> u64 {
    free_mib.min(total_mib * 65 / 100)
}

/// Rozpoznawanie mowy na procesorze: Cohere Nano w `llama-server` (ADR-0160).
fn cpu_stt_command(paths: &EnginePaths, models: &EngineModels, port: u16) -> EngineCommand {
    let mut args = llama_server_args(
        &model_argument(&models.stt_cpu, &paths.mt),
        port,
        false,
        CPU_STT_CONTEXT,
        false,
    );
    args.extend([
        "--mmproj".to_string(),
        model_argument(&models.stt_cpu_audio, &paths.mt)
            .display()
            .to_string(),
        "--no-mmproj-offload".to_string(),
        "--threads".to_string(),
        cpu_threads().to_string(),
    ]);
    EngineCommand {
        name: "stt",
        binary: paths.mt.clone(),
        args,
        port,
    }
}

/// Jak wznowić rozpoznawanie i tłumaczenie po awarii. Głos ma zapas w adapterze ([`BackupVoice`]).
fn backup_plans(
    paths: &EnginePaths,
    models: &EngineModels,
    placement: Placement,
    commands: &[EngineCommand],
    gpu: fn() -> GpuStatus,
    lock_memory: bool,
) -> Vec<(&'static str, RestartPlan)> {
    commands
        .iter()
        .filter_map(|command| {
            let port = command.port;
            let (on_gpu, needed_mib, on_cpu) = match command.name {
                "stt" => (
                    placement.stt_on_gpu,
                    if placement.large_mt {
                        STT_GPU_MIB + LARGE_MT_RESERVE_MIB
                    } else {
                        STT_GPU_MIB + GPU_RESERVE_MIB
                    },
                    cpu_stt_command(paths, models, port),
                ),
                "mt" => (
                    placement.mt_on_gpu,
                    if placement.large_mt {
                        LARGE_MT_GPU_MIB + LARGE_MT_RESERVE_MIB
                    } else if placement.integrated.is_some() {
                        INTEGRATED_MT_RAM_MIB + RAM_RESERVE_MIB
                    } else {
                        MT_GPU_MIB + GPU_RESERVE_MIB
                    },
                    EngineCommand {
                        name: "mt",
                        binary: paths.mt.clone(),
                        args: llama_server_args(
                            &model_argument(&models.mt, &paths.mt),
                            port,
                            false,
                            SMALL_MT_CONTEXT,
                            lock_memory,
                        ),
                        port,
                    },
                ),
                _ => return None,
            };
            let plan = RestartPlan {
                on_gpu: on_gpu.then(|| GpuRestart {
                    command: command.clone(),
                    needed_mib,
                    // `gpu` nie zna grafiki zintegrowanej, a liczy się tylko wolny RAM.
                    gpu: if placement.integrated.is_some() {
                        integrated_memory
                    } else {
                        gpu
                    },
                }),
                on_cpu,
                moved_to_cpu: !on_gpu,
            };
            Some((command.name, plan))
        })
        .collect()
}

/// Kontekst Cohere Nano w tokenach: dźwięk wypowiedzi (najwyżej 9,5 s) i jej zapis.
const CPU_STT_CONTEXT: u32 = 4096;

/// Rdzenie fizyczne; `None`, gdy system ich nie podaje.
#[cfg(windows)]
pub fn physical_cores() -> Option<usize> {
    use windows_sys::Win32::System::SystemInformation::{
        GetLogicalProcessorInformation, RelationProcessorCore, SYSTEM_LOGICAL_PROCESSOR_INFORMATION,
    };
    let entry = size_of::<SYSTEM_LOGICAL_PROCESSOR_INFORMATION>();
    let mut bytes = 0;
    // SAFETY: pusty bufor o rozmiarze 0; funkcja tylko wpisuje potrzebny rozmiar.
    unsafe { GetLogicalProcessorInformation(std::ptr::null_mut(), &mut bytes) };
    let mut entries =
        vec![SYSTEM_LOGICAL_PROCESSOR_INFORMATION::default(); (bytes as usize).div_ceil(entry)];
    // SAFETY: bufor ma co najmniej `bytes` bajtów i jest ważny przez całe wywołanie.
    let known = unsafe { GetLogicalProcessorInformation(entries.as_mut_ptr(), &mut bytes) } != 0;
    let cores = entries
        .iter()
        .take(bytes as usize / entry)
        .filter(|entry| entry.Relationship == RelationProcessorCore)
        .count();
    (known && cores > 0).then_some(cores)
}

/// Rdzenie fizyczne, na układach Apple tylko szybkie; `None`, gdy system ich nie podaje.
#[cfg(target_os = "macos")]
pub fn physical_cores() -> Option<usize> {
    ["hw.perflevel0.physicalcpu", "hw.physicalcpu"]
        .into_iter()
        .find_map(|name| {
            system_tool("/usr/sbin/sysctl", &["-n", name])?
                .trim()
                .parse()
                .ok()
        })
        .filter(|cores| *cores > 0)
}

/// Rdzenie fizyczne; `None`, gdy system ich nie podaje.
#[cfg(not(any(windows, target_os = "macos")))]
pub fn physical_cores() -> Option<usize> {
    // Wątki jednego rdzenia mają tę samą listę sąsiadów.
    let cores: std::collections::HashSet<String> = std::fs::read_dir("/sys/devices/system/cpu")
        .ok()?
        .filter_map(|cpu| {
            let siblings = cpu.ok()?.path().join("topology/thread_siblings_list");
            std::fs::read_to_string(siblings).ok()
        })
        .collect();
    (!cores.is_empty()).then_some(cores.len())
}

/// Liczba wątków silnika: powyżej 8 zysk jest już znikomy. Bez odczytu systemu 4.
fn thread_limit(logical: Option<usize>, physical: Option<usize>) -> usize {
    let logical = logical.unwrap_or(4).min(8);
    physical.map_or(logical, |cores| logical.min(cores))
}

/// Wątki procesora dostępne dla programu.
fn logical_cores() -> Option<usize> {
    std::thread::available_parallelism().ok().map(usize::from)
}

/// Wątki silnika liczącego na procesorze: najwyżej jeden na rdzeń, bo trzy silniki
/// pracują jednocześnie (ADR-0157).
pub(crate) fn cpu_threads() -> usize {
    thread_limit(logical_cores(), physical_cores())
}

fn whisper_server_args(model: &Path, port: u16) -> Vec<String> {
    vec![
        // Serwer domyślnie bierze 4 wątki.
        "--threads".to_string(),
        thread_limit(logical_cores(), None).to_string(),
        "-m".to_string(),
        model.display().to_string(),
        "--host".to_string(),
        "127.0.0.1".to_string(),
        "--port".to_string(),
        port.to_string(),
    ]
}

/// Kontekst małego tłumacza w tokenach.
const SMALL_MT_CONTEXT: u32 = 4096;

/// Kontekst większego tłumacza: 4096 zajęłoby na karcie o 400 MB więcej (ADR-0142).
const LARGE_MT_CONTEXT: u32 = 1024;

/// `lock_memory` dotyczy tylko procesora.
fn llama_server_args(
    model: &Path,
    port: u16,
    on_gpu: bool,
    context: u32,
    lock_memory: bool,
) -> Vec<String> {
    let mut args = vec![
        "-m".to_string(),
        model.display().to_string(),
        "--host".to_string(),
        "127.0.0.1".to_string(),
        "--port".to_string(),
        port.to_string(),
        "--ctx-size".to_string(),
        context.to_string(),
        "--parallel".to_string(),
        "1".to_string(),
    ];
    let device: &[&str] = if on_gpu {
        &["-ngl", "99"]
    } else {
        &["-ngl", "0", "--device", "none"]
    };
    args.extend(device.iter().map(|arg| arg.to_string()));
    if !on_gpu && lock_memory {
        // `mlock` rezerwuje RAM na całą transmisję, więc system nie odłoży modelu na dysk.
        args.extend(["--load-mode", "mlock"].map(String::from));
    }
    args
}

fn codec_tts_server_args(backbone: &Path, codec: &Path, port: u16) -> Vec<String> {
    vec![
        "--backbone".to_string(),
        backbone.display().to_string(),
        "--model".to_string(),
        codec.display().to_string(),
        "--host".to_string(),
        "127.0.0.1".to_string(),
        "--port".to_string(),
        port.to_string(),
        "--gpu".to_string(),
        "--max-frames".to_string(),
        MAX_VOICE_FRAMES.to_string(),
        "--segment-bytes".to_string(),
        VOICE_SEGMENT_BYTES.to_string(),
    ]
}

fn agent(timeout: Duration) -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        // Silniki są na 127.0.0.1: proxy z środowiska przejęłoby audio i tekst mszy.
        .proxy(None)
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_connect(Some(timeout))
        .timeout_recv_response(Some(timeout))
        .timeout_per_read(Some(timeout))
        .build();
    config.into()
}

fn map_error(error: ureq::Error) -> EngineError {
    match error {
        ureq::Error::Timeout(_) => EngineError::Timeout,
        ureq::Error::Io(io) => {
            EngineError::Unavailable(format!("brak połączenia z silnikiem: {io}"))
        }
        ureq::Error::ConnectionFailed => {
            EngineError::Unavailable("brak połączenia z silnikiem".to_string())
        }
        ureq::Error::HostNotFound => {
            EngineError::Unavailable("nie znaleziono serwera silnika".to_string())
        }
        other => EngineError::Failed(other.to_string()),
    }
}

fn check_status(status: u16) -> Result<(), EngineError> {
    match status {
        200..=299 => Ok(()),
        503 => Err(EngineError::Unavailable(format!(
            "silnik niedostępny (HTTP {status})"
        ))),
        other => Err(EngineError::Failed(format!(
            "silnik odpowiedział HTTP {other}"
        ))),
    }
}

fn read_text(response: ureq::http::Response<ureq::Body>) -> Result<String, EngineError> {
    response.into_body().read_to_string().map_err(map_error)
}

fn read_bytes(response: ureq::http::Response<ureq::Body>) -> Result<Vec<u8>, EngineError> {
    response.into_body().read_to_vec().map_err(map_error)
}

static NEXT_BOUNDARY: AtomicU64 = AtomicU64::new(0);

fn multipart_boundary() -> String {
    format!(
        "----broadcaster-{}-{}",
        std::process::id(),
        NEXT_BOUNDARY.fetch_add(1, Ordering::Relaxed)
    )
}

fn push_field(body: &mut Vec<u8>, boundary: &str, name: &str, value: &str) {
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
        )
        .as_bytes(),
    );
}

fn push_file(
    body: &mut Vec<u8>,
    boundary: &str,
    name: &str,
    filename: &str,
    content_type: &str,
    data: &[u8],
) {
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"; filename=\"{filename}\"\r\nContent-Type: {content_type}\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(data);
    body.extend_from_slice(b"\r\n");
}

fn finish_multipart(body: &mut Vec<u8>, boundary: &str) {
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
}

#[derive(Deserialize)]
struct TranscribeResponse {
    text: String,
    #[serde(default)]
    segments: Vec<TranscribeSegment>,
    /// Szansa każdego języka, także przy podanym języku; brak przy `no_language_probabilities`.
    #[serde(default)]
    language_probabilities: HashMap<String, f32>,
}

impl TranscribeResponse {
    fn into_text(self) -> String {
        // Pole `text` ma znak nowego wiersza po każdym kawałku, także w środku słowa.
        if self.segments.is_empty() {
            return self.text;
        }
        self.segments.into_iter().map(|part| part.text).collect()
    }
}

#[derive(Deserialize)]
struct TranscribeSegment {
    text: String,
}

/// Języki, które mogą paść na mszy (ADR-0145). Inny wynik to pomyłka Whispera.
const SPOKEN_LANGUAGES: [&str; 8] = ["fr", "it", "la", "es", "pt", "de", "en", "pl"];

/// O ile razy pewniejszy musi być inny język, żeby wygrał z językiem mszy.
const MAIN_LANGUAGE_WEIGHT: f32 = 2.0;

/// Język fragmentu na podstawie szans podanych przez Whispera.
fn spoken_language<'a>(chances: &HashMap<String, f32>, main: &'a str) -> &'a str {
    let chance = |code: &str| chances.get(code).copied().unwrap_or(0.0);
    let mut best = (main, chance(main) * MAIN_LANGUAGE_WEIGHT);
    for code in SPOKEN_LANGUAGES {
        if chance(code) > best.1 {
            best = (code, chance(code));
        }
    }
    best.0
}

/// O ile pewniejszy musi być zapis po włosku, żeby wygrał z językiem mszy (ADR-0160).
const SECOND_LANGUAGE_LEAD: f32 = 0.03;
/// Drugi język mszy, o który program pyta Cohere Nano.
const SECOND_LANGUAGE: &str = "it";
/// Średni `logprob`, od którego zapis w języku mszy nie wymaga drugiego pytania.
const SURE: f32 = -0.10;
/// Średni `logprob`, poniżej którego zdania są zwykle zmyślone, np. w śpiewie.
const TOO_UNSURE: f32 = -0.35;
/// Najdłuższy zapis jednej wypowiedzi.
const MAX_SPEECH_TOKENS: u32 = 160;

#[derive(Deserialize)]
struct SpeechResponse {
    choices: Vec<SpeechChoice>,
}

#[derive(Deserialize)]
struct SpeechChoice {
    message: SpeechMessage,
    #[serde(default)]
    logprobs: Option<SpeechLogprobs>,
}

#[derive(Deserialize)]
struct SpeechMessage {
    #[serde(default)]
    content: Option<String>,
}

#[derive(Deserialize)]
struct SpeechLogprobs {
    #[serde(default)]
    content: Option<Vec<SpeechToken>>,
}

#[derive(Deserialize)]
struct SpeechToken {
    logprob: f32,
}

/// Zapis z Cohere Nano i średni `logprob` jego słów; `None`, gdy serwer go nie podał.
#[derive(Default)]
struct CpuAnswer {
    text: String,
    certainty: Option<f32>,
}

impl CpuAnswer {
    fn is_less_certain_than(&self, limit: f32) -> bool {
        self.certainty.is_some_and(|certainty| certainty < limit)
    }
}

impl From<SpeechResponse> for CpuAnswer {
    fn from(response: SpeechResponse) -> Self {
        let Some(choice) = response.choices.into_iter().next() else {
            return Self::default();
        };
        let words = choice
            .logprobs
            .and_then(|all| all.content)
            .unwrap_or_default();
        let sum: f32 = words.iter().map(|word| word.logprob).sum();
        Self {
            text: choice
                .message
                .content
                .unwrap_or_default()
                .trim()
                .to_string(),
            certainty: (!words.is_empty()).then_some(sum / words.len() as f32),
        }
    }
}

fn bad_stt_answer(error: serde_json::Error) -> EngineError {
    EngineError::Failed(format!("nieprawidłowa odpowiedź STT: {error}"))
}

/// Rozpoznawanie mowy: na karcie Whisper w `whisper-server` (`POST /inference`, multipart),
/// na procesorze Cohere Nano w `llama-server` (ADR-0160).
pub struct WhisperServerStt {
    config: LocalEndpointConfig,
    agent: ureq::Agent,
    engine: Option<EngineHandle>,
    previous: Option<HeardFragment>,
}

/// Ostatni rozpoznany fragment: dźwięk, który pomaga usłyszeć początek następnego (ADR-0136).
struct HeardFragment {
    pcm: Vec<f32>,
    text: String,
    lang: String,
    received: Instant,
}

/// Najdłuższa przerwa między fragmentami, przy której rozpoznajemy je razem.
const MAX_CONTEXT_GAP: Duration = Duration::from_secs(2);
/// Najdłuższy wspólny dźwięk: Whisper słucha oknami po 30 s.
const MAX_CONTEXT_SAMPLES: usize = 25 * 16_000;

/// Czy fragment o `samples` próbkach zaczął się tuż po poprzednim, skoro przyszedł `elapsed` po nim.
fn follows_closely(elapsed: Duration, samples: usize) -> bool {
    elapsed.saturating_sub(Duration::from_secs_f32(samples as f32 / 16_000.0)) <= MAX_CONTEXT_GAP
}

impl WhisperServerStt {
    /// Nowy adapter STT.
    pub fn new(config: LocalEndpointConfig) -> Self {
        let agent = agent(config.timeout);
        Self {
            config,
            agent,
            engine: None,
            previous: None,
        }
    }

    /// Adapter silnika, który po awarii jest wznawiany (ADR-0134).
    pub fn reviving(engine: EngineHandle) -> Self {
        let mut stt = Self::new(engine.config.clone());
        stt.engine = Some(engine);
        stt
    }

    fn post(&self, path: &str, content_type: &str, body: &[u8]) -> Result<String, EngineError> {
        let on_card = |engine: &EngineHandle| !engine.moved_to_cpu();
        let on_card = self.engine.as_ref().is_some_and(on_card);
        let timeout = Some(stt_timeout(on_card, self.config.timeout));
        let response = self
            .agent
            .post(format!("{}{path}", self.config.base_url))
            .config()
            .timeout_recv_response(timeout)
            .timeout_per_read(timeout)
            .build()
            .header("Content-Type", content_type)
            .send(body)
            .map_err(map_error)?;
        check_status(response.status().as_u16())?;
        read_text(response)
    }
}

impl WhisperServerStt {
    /// Język, który padł we fragmencie; `main` to język mszy (ADR-0145).
    fn detect<'a>(&self, pcm: &[f32], main: &'a str) -> Result<&'a str, EngineError> {
        let answer = self.ask(pcm, &[("language", "auto"), ("detect_language", "true")])?;
        let lang = spoken_language(&answer.language_probabilities, main);
        session_log::language(lang);
        Ok(lang)
    }

    fn recognize(&self, pcm: &[f32], lang: &str) -> Result<String, EngineError> {
        // Bez szans języków serwer nie liczy dźwięku drugi raz.
        let answer = self.ask(
            pcm,
            &[("language", lang), ("no_language_probabilities", "true")],
        )?;
        Ok(answer.into_text())
    }

    /// Tekst fragmentu na procesorze (ADR-0160): najpierw w języku mszy, a gdy model nie jest
    /// pewny, drugi raz po włosku. Zdanie, którego nadal nie jest pewny, przepada.
    fn recognize_on_cpu(&self, pcm: &[f32], main: &str) -> Result<String, EngineError> {
        let mut lang = main;
        let mut best = self.ask_cpu(pcm, main, self.engine.as_ref())?;
        if main != SECOND_LANGUAGE
            && best.is_less_certain_than(SURE)
            // Nieudane drugie pytanie nie może zabrać zapisu, który już jest, ani czekać na
            // wznowienie silnika: wznowi go następne zdanie.
            && let Ok(other) = self.ask_cpu(pcm, SECOND_LANGUAGE, None)
            && !other.text.is_empty()
            && other.certainty > best.certainty.map(|sure| sure + SECOND_LANGUAGE_LEAD)
        {
            (lang, best) = (SECOND_LANGUAGE, other);
        }
        session_log::language(lang);
        if best.is_less_certain_than(TOO_UNSURE) {
            session_log::event(
                "unsure_speech_dropped",
                serde_json::json!({ "text": best.text, "certainty": best.certainty }),
            );
            return Ok(String::new());
        }
        Ok(best.text)
    }

    /// `engine` to silnik do wznowienia po awarii; `None` = jedna próba.
    fn ask_cpu(
        &self,
        pcm: &[f32],
        lang: &str,
        engine: Option<&EngineHandle>,
    ) -> Result<CpuAnswer, EngineError> {
        let wav = wav::encode_pcm16_mono(&wav::Mono {
            sample_rate: 16_000,
            samples: pcm.to_vec(),
        });
        let body = serde_json::json!({
            "messages": [
                { "role": "system", "content": format!("<|clean|><|{lang}|>") },
                { "role": "user", "content": [{
                    "type": "input_audio",
                    "input_audio": { "data": base64_encode(&wav), "format": "wav" },
                }] },
            ],
            "temperature": 0.0,
            "max_tokens": MAX_SPEECH_TOKENS,
            "logprobs": true,
        })
        .to_string();
        let answer = with_revival(engine, || {
            self.post("/v1/chat/completions", "application/json", body.as_bytes())
        })?;
        let answer: SpeechResponse = serde_json::from_str(&answer).map_err(bad_stt_answer)?;
        Ok(answer.into())
    }

    /// Język i tekst fragmentu na karcie: osobne wykrycie języka, potem rozpoznanie,
    /// gdy się da, razem z poprzednim fragmentem.
    fn detect_and_recognize<'a>(
        &self,
        previous: Option<HeardFragment>,
        pcm: &[f32],
        main: &'a str,
        received: Instant,
    ) -> Result<(&'a str, String), EngineError> {
        let lang = self.detect(pcm, main)?;
        let joined = match previous {
            Some(previous) => {
                self.recognize_after(&previous, pcm, lang, received - previous.received)?
            }
            None => None,
        };
        let text = match joined {
            Some(text) => text,
            None => self.recognize(pcm, lang)?,
        };
        Ok((lang, text))
    }

    fn ask(&self, pcm: &[f32], fields: &[(&str, &str)]) -> Result<TranscribeResponse, EngineError> {
        let wav = wav::encode_pcm16_mono(&wav::Mono {
            sample_rate: 16_000,
            samples: pcm.to_vec(),
        });
        let boundary = multipart_boundary();
        let mut body = Vec::new();
        push_file(&mut body, &boundary, "file", "audio.wav", "audio/wav", &wav);
        for (name, value) in fields {
            push_field(&mut body, &boundary, name, value);
        }
        push_field(&mut body, &boundary, "response_format", "verbose_json");
        finish_multipart(&mut body, &boundary);
        let content_type = format!("multipart/form-data; boundary={boundary}");
        let body = with_revival(self.engine.as_ref(), || {
            self.post("/inference", &content_type, &body)
        })?;
        serde_json::from_str(&body).map_err(bad_stt_answer)
    }

    fn on_cpu(&self) -> bool {
        // Z czekaniem na blokadę: pomyłka wysłałaby dźwięk do serwera, którego już nie ma.
        self.engine.as_ref().is_some_and(|engine| {
            let state = engine.lock();
            state.restart.as_ref().is_some_and(|plan| plan.moved_to_cpu)
        })
    }

    /// Czy fragment wolno rozpoznać razem z poprzednim. Na procesorze nie: liczy tam inny model.
    ///
    /// Inny język też nie: Whisper zapisuje wtedy nowe słowa w języku poprzednich.
    fn can_join(
        &self,
        previous: &HeardFragment,
        pcm: &[f32],
        lang: &str,
        elapsed: Duration,
    ) -> bool {
        !pcm.is_empty()
            && previous.lang == lang
            && previous.pcm.len() + pcm.len() <= MAX_CONTEXT_SAMPLES
            && previous.text.chars().any(char::is_alphanumeric)
            && follows_closely(elapsed, pcm.len())
            && !self.on_cpu()
    }

    /// Nowe słowa z rozpoznania razem z poprzednim fragmentem; `None`, gdy trzeba rozpoznać
    /// sam nowy fragment.
    fn recognize_after(
        &self,
        previous: &HeardFragment,
        pcm: &[f32],
        lang: &str,
        elapsed: Duration,
    ) -> Result<Option<String>, EngineError> {
        if !self.can_join(previous, pcm, lang, elapsed) {
            return Ok(None);
        }
        let both = [previous.pcm.as_slice(), pcm].concat();
        match self.recognize(&both, lang) {
            // Silnik mógł przejść na procesor w trakcie tego żądania.
            Ok(combined) if !self.on_cpu() => Ok(new_words(&previous.text, &combined)),
            // Druga próba po przekroczonym czasie podwoiłaby opóźnienie.
            Err(EngineError::Timeout) => Err(EngineError::Timeout),
            _ => Ok(None),
        }
    }
}

impl Stt for WhisperServerStt {
    fn transcribe(&mut self, pcm: &[f32], lang: &str) -> Result<String, EngineError> {
        let received = Instant::now();
        // Po błędzie następny fragment zaczyna od nowa.
        let previous = self.previous.take();
        if self.on_cpu() {
            return self.recognize_on_cpu(pcm, lang);
        }
        let (lang, text) = match self.detect_and_recognize(previous, pcm, lang, received) {
            // Karta zawiodła w trakcie: na procesorze słucha inny serwer, z innym adresem.
            Err(_) if self.on_cpu() => return self.recognize_on_cpu(pcm, lang),
            result => result?,
        };
        self.previous = Some(HeardFragment {
            pcm: pcm.to_vec(),
            text: text.clone(),
            lang: lang.to_string(),
            received,
        });
        Ok(text)
    }
}

#[derive(Serialize)]
struct ChatRequest {
    model: String,
    messages: Vec<ChatMessage>,
    temperature: f32,
    max_tokens: u32,
}

/// Angielska nazwa języka dla promptu Hy-MT2 (model nie rozumie samych kodów).
fn language_name(code: &str) -> &str {
    match code {
        "pl" => "Polish",
        "en" => "English",
        "de" => "German",
        "fr" => "French",
        "es" => "Spanish",
        "it" => "Italian",
        "la" => "Latin",
        "pt" => "Portuguese",
        "nl" => "Dutch",
        "cs" => "Czech",
        "uk" => "Ukrainian",
        "ru" => "Russian",
        other => other,
    }
}

#[derive(Serialize)]
struct ChatMessage {
    role: &'static str,
    content: String,
}

#[derive(Deserialize)]
struct ChatResponse {
    choices: Vec<ChatChoice>,
}

#[derive(Deserialize)]
struct ChatChoice {
    message: ChatResponseMessage,
}

#[derive(Deserialize)]
struct ChatResponseMessage {
    content: String,
}

/// Tłumaczenie przez lokalny serwer llama.cpp (`llama-server`).
pub struct LlamaServerTranslator {
    config: LocalEndpointConfig,
    model: String,
    agent: ureq::Agent,
    engine: Option<EngineHandle>,
    /// Ostatnie wypowiedzi z tłumaczeniem, od najstarszej.
    spoken: Vec<Spoken>,
    /// Stałe części mszy, których model nie tłumaczy (ADR-0137).
    fixed: FixedTexts,
    slow: SlowAnswers,
}

/// Przetłumaczona wypowiedź, którą następna może dokańczać (ADR-0133).
struct Spoken {
    source: String,
    translation: String,
    at: Instant,
}

/// Odpowiedź tłumacza dłuższa niż tyle opóźnia mszę: na karcie trwa zwykle ok. 0,4 s, a mały
/// model na procesorze ok. 1,3 s.
const SLOW_ANSWER: Duration = Duration::from_millis(2_500);

/// Po tylu wolnych odpowiedziach z rzędu tłumacz zwalnia kartę.
const SLOW_ANSWERS: u32 = 3;

/// Licznik wolnych odpowiedzi z rzędu. Gdy inny program zajmie pamięć karty, Windows nie
/// zgłasza błędu, tylko przenosi model do RAM-u: 4,2 s zamiast 0,4 s na zdanie (ADR-0142).
#[derive(Default)]
struct SlowAnswers(u32);

impl SlowAnswers {
    fn add(&mut self, took: Duration) {
        self.0 = if took > SLOW_ANSWER { self.0 + 1 } else { 0 };
    }

    /// `true`, gdy trzeba zwolnić kartę; wtedy licznik zaczyna od nowa.
    fn leave_card(&mut self) -> bool {
        let leave = self.0 >= SLOW_ANSWERS;
        if leave {
            self.0 = 0;
        }
        leave
    }
}

/// Po dłuższej przerwie nowa wypowiedź nie dokańcza poprzedniej.
const CONTINUE_WITHIN: Duration = Duration::from_secs(15);

impl LlamaServerTranslator {
    /// Nowy adapter MT dla wskazanego modelu.
    pub fn new(config: LocalEndpointConfig, model: impl Into<String>) -> Self {
        let agent = agent(config.timeout);
        Self {
            config,
            model: model.into(),
            agent,
            engine: None,
            spoken: Vec::new(),
            fixed: FixedTexts::default(),
            slow: SlowAnswers::default(),
        }
    }

    /// Adapter silnika, który po awarii jest wznawiany (ADR-0134).
    pub fn reviving(engine: EngineHandle, model: impl Into<String>) -> Self {
        let mut translator = Self::new(engine.config.clone(), model);
        translator.engine = Some(engine);
        translator
    }

    /// Pyta model. Po serii wolnych odpowiedzi najpierw przenosi go na procesor: ostatnie
    /// zdanie słuchacz już dostał. Po awarii `ask` powtarza się w całości, bo zapasowy model
    /// może mieć inny szablon rozmowy.
    fn generate(
        &mut self,
        ask: impl Fn(&Self) -> Result<String, EngineError>,
    ) -> Result<String, EngineError> {
        if let Some(engine) = &self.engine
            && self.slow.leave_card()
        {
            engine.leave_card();
        }
        let asked = Instant::now();
        let answer = with_revival(self.engine.as_ref(), || ask(self));
        self.slow.add(asked.elapsed());
        answer
    }

    fn send(&self, path: &str, request: &impl Serialize) -> Result<String, EngineError> {
        let body = serde_json::to_vec(request)
            .map_err(|error| EngineError::Failed(format!("serializacja MT: {error}")))?;
        let response = self
            .agent
            .post(format!("{}{path}", self.config.base_url))
            .header("Content-Type", "application/json")
            .send(body)
            .map_err(map_error)?;
        check_status(response.status().as_u16())?;
        read_text(response)
    }

    /// Dopisuje dalszy ciąg do tego, co słuchacz już usłyszał (ADR-0133).
    ///
    /// Początek odpowiedzi modelu trzeba podać w surowym zapytaniu: przez
    /// `/v1/chat/completions` ten sam model gubił słowa.
    fn finish_sentence(
        &mut self,
        text: &str,
        begun: &[Spoken],
        from: &str,
        to: &str,
    ) -> Result<String, EngineError> {
        let mut source = String::new();
        let mut translation = String::new();
        for part in begun {
            source += part.source.trim_end_matches([' ', '.', '…']);
            source.push(' ');
            translation += part.translation.trim_end_matches([' ', '.', '…', ',']);
            translation.push(' ');
        }
        source += text;
        // Każdy model ma swój szablon rozmowy; serwer zna szablon wczytanego (ADR-0142).
        let question = TemplateRequest {
            messages: vec![ChatMessage {
                role: "user",
                content: translation_prompt(&source, from, to),
            }],
        };
        let body = self.generate(|model| {
            let body = model.send("/apply-template", &question)?;
            let template: TemplateResponse = serde_json::from_str(&body).map_err(|error| {
                EngineError::Failed(format!("nieprawidłowy szablon MT: {error}"))
            })?;
            let request = CompletionRequest {
                prompt: template.prompt + translation.trim_end(),
                temperature: 0.0,
                n_predict: 256,
            };
            model.send("/completion", &request)
        })?;
        let parsed: CompletionResponse = serde_json::from_str(&body)
            .map_err(|error| EngineError::Failed(format!("nieprawidłowa odpowiedź MT: {error}")))?;
        // Bez odstępu model dokończył słowo, które słuchacz już usłyszał („nas” + „zego”).
        if parsed.content.starts_with(char::is_alphanumeric) {
            return Ok(String::new());
        }
        let rest = parsed.content.trim_start_matches(|sign: char| {
            sign.is_whitespace()
                || matches!(sign, ',' | '.' | '…' | '?' | '!' | ';' | ':' | '–' | '-')
        });
        Ok(rest.trim_end().to_string())
    }
}

/// Ile ostatnich wypowiedzi należy do zdania, które `text` dokańcza.
///
/// `previous` to zdania, które pamięta potok: po pauzie transmisji jest puste, a wtedy
/// także nasza pamięć nie obowiązuje.
fn begun_parts(text: &str, previous: &[String], spoken: &[Spoken], now: Instant) -> usize {
    let ended = |source: &str| {
        source
            .trim_end_matches([' ', '»', '"', '”'])
            .ends_with(['.', '?', '!', '…'])
    };
    let mut parts = 0;
    for (said, before) in spoken.iter().rev().zip(previous.iter().rev()) {
        let continues = if parts == 0 {
            // Whisper stawia kropkę także w środku zdania; mała litera zdradza dalszy ciąg.
            now.saturating_duration_since(said.at) <= CONTINUE_WITHIN
                && (!ended(&said.source) || text.starts_with(char::is_lowercase))
        } else {
            !ended(&said.source)
        };
        if said.source != *before || !continues {
            break;
        }
        parts += 1;
    }
    parts
}

#[derive(Serialize)]
struct CompletionRequest {
    prompt: String,
    temperature: f32,
    n_predict: u32,
}

#[derive(Serialize)]
struct TemplateRequest {
    messages: Vec<ChatMessage>,
}

#[derive(Deserialize)]
struct TemplateResponse {
    prompt: String,
}

#[derive(Deserialize)]
struct CompletionResponse {
    content: String,
}

/// Polecenie z karty Hy-MT2, ze słowniczkiem, gdy w tekście padły jego zwroty.
fn translation_prompt(text: &str, from: &str, to: &str) -> String {
    let terms = matching_terms(text, from, to);
    if terms.is_empty() {
        format!(
            "Translate the following text into {}. Note that you should only output \
             the translated result without any additional explanation:\n\n{text}",
            language_name(to)
        )
    } else {
        glossary_prompt(text, &terms)
    }
}

/// Polecenie ze słowniczkiem w układzie z karty Hy-MT2 („użyj poniższych tłumaczeń…”).
///
/// Po chińsku, bo po angielsku model 1,8B pomija słowniczek (ADR-0130). Słowniczek jest
/// tylko francusko-polski, stąd stała nazwa języka (波兰语 = polski).
fn glossary_prompt(text: &str, terms: &[(&str, &str)]) -> String {
    let list: String = terms
        .iter()
        .map(|(source, target)| format!("{source} 翻译成 {target}\n"))
        .collect();
    format!(
        "参考下面的翻译：\n{list}\n将以下文本翻译为波兰语，注意只需要输出翻译后的结果，不要额外解释：\n\n{text}"
    )
}

/// Zdania poprzednie nie trafiają do polecenia jako tło: Hy-MT2 1,8B zamiast bieżącej
/// wypowiedzi tłumaczył kontekst i słuchacz słyszał to samo zdanie drugi raz (ADR-0130).
/// Służą tylko do dokańczania przerwanego zdania (ADR-0133).
impl Translator for LlamaServerTranslator {
    fn translate(&mut self, text: &str, from: &str, to: &str) -> Result<String, EngineError> {
        let request = ChatRequest {
            model: self.model.clone(),
            // Szablon z karty modelu Hy-MT2 (bez promptu systemowego).
            messages: vec![ChatMessage {
                role: "user",
                content: translation_prompt(text, from, to),
            }],
            temperature: 0.0,
            max_tokens: 256,
        };
        let body = self.generate(|model| model.send("/v1/chat/completions", &request))?;
        let parsed: ChatResponse = serde_json::from_str(&body)
            .map_err(|error| EngineError::Failed(format!("nieprawidłowa odpowiedź MT: {error}")))?;
        parsed
            .choices
            .into_iter()
            .next()
            .map(|choice| choice.message.content)
            .ok_or_else(|| EngineError::Failed("odpowiedź MT bez wyborów".to_string()))
    }

    fn translate_with_context(
        &mut self,
        text: &str,
        from: &str,
        to: &str,
        previous: &[String],
    ) -> Result<String, EngineError> {
        // Po błędzie pamięć zostaje pusta: nie doklejamy zdania ponad zgubionym kawałkiem.
        let mut spoken = std::mem::take(&mut self.spoken);
        // Po stałej części mszy pamięć też zostaje pusta: model nie dopisuje do niej zdania.
        if previous.is_empty() {
            self.fixed.reset();
        }
        if let Some(fixed) = self.fixed.translate(text, to, Instant::now()) {
            return Ok(fixed);
        }
        let parts = begun_parts(text, previous, &spoken, Instant::now());
        let begun = &spoken[spoken.len() - parts..];
        let mut translation = String::new();
        if !begun.is_empty() {
            translation = match self.finish_sentence(text, begun, from, to) {
                // Druga próba po przekroczonym czasie podwoiłaby opóźnienie.
                Err(EngineError::Timeout) => return Err(EngineError::Timeout),
                result => result.unwrap_or_default(),
            };
        }
        if !translation.contains(char::is_alphanumeric) {
            translation = self.translate(text, from, to)?;
        }
        if spoken.len() == CONTEXT_SENTENCES {
            spoken.remove(0);
        }
        spoken.push(Spoken {
            source: text.to_string(),
            translation: translation.clone(),
            at: Instant::now(),
        });
        self.spoken = spoken;
        Ok(translation)
    }
}

#[derive(Serialize)]
struct SpeechRequest<'a> {
    model: &'static str,
    input: String,
    response_format: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    voice: Option<&'a str>,
}

/// Po tylu błędach z rzędu głos zapasowy mówi już do końca transmisji.
const VOICE_FAILURES: u32 = 2;

/// Wczytuje głos zapasowy.
type LoadVoice = Box<dyn FnMut() -> Result<Box<dyn Tts + Send>, String> + Send>;

/// Głos z karty z zapasem na procesorze: zdanie, którego karta nie wypowie, mówi zapas (ADR-0134).
pub struct BackupVoice {
    main: Box<dyn Tts + Send>,
    load: LoadVoice,
    backup: Option<Box<dyn Tts + Send>>,
    failures: u32,
    moved: Arc<AtomicBool>,
}

impl BackupVoice {
    /// `load` wczytuje głos zapasowy dopiero, gdy jest potrzebny; `moved` mówi oknu, że
    /// karta już nie mówi.
    pub fn new(main: Box<dyn Tts + Send>, load: LoadVoice, moved: Arc<AtomicBool>) -> Self {
        Self {
            main,
            load,
            backup: None,
            failures: 0,
            moved,
        }
    }
}

impl Tts for BackupVoice {
    fn synthesize(&mut self, text: &str, lang: &str) -> Result<Vec<f32>, EngineError> {
        if self.failures < VOICE_FAILURES {
            match self.main.synthesize(text, lang) {
                Ok(audio) => {
                    self.failures = 0;
                    return Ok(audio);
                }
                Err(_) => self.failures += 1,
            }
        }
        if self.backup.is_none() {
            match (self.load)() {
                Ok(voice) => self.backup = Some(voice),
                Err(error) => {
                    // Bez zapasu karta dostaje kolejną szansę przy następnym zdaniu.
                    self.failures = 0;
                    return Err(EngineError::Unavailable(error));
                }
            }
        }
        if self.failures >= VOICE_FAILURES {
            self.moved.store(true, Ordering::SeqCst);
        }
        match &mut self.backup {
            Some(backup) => backup.synthesize(text, lang),
            None => Err(EngineError::Unavailable(
                "brak głosu zapasowego".to_string(),
            )),
        }
    }
}

/// Tekst dla Chatterboxa: prefiks języka, małe litery i NFKD, jak w karcie modelu.
/// Tokenizer nie zna złożonych liter (`ś`, `ü`, `é`), tylko literę i znak łączący.
///
/// Długi tekst `tts-server` dzieli sam, a znacznik zostaje tylko w pierwszym kawałku.
/// Dlatego dzielimy go tutaj: pusta linia to dla serwera zawsze granica kawałka.
fn speech_input(text: &str, lang: &str) -> String {
    let normalized: String = text.to_lowercase().nfkd().collect();
    // Puste linie wstawiamy tylko my, razem ze znacznikiem.
    let normalized = normalized.split_whitespace().collect::<Vec<_>>().join(" ");
    let tag = format!("[{lang}]");
    let room = VOICE_SEGMENT_BYTES.saturating_sub(tag.len());
    let mut rest = normalized.as_str();
    let mut input = String::new();
    while rest.len() > room {
        let Some(cut) = piece_end(rest, room) else {
            break;
        };
        input = input + &tag + rest[..cut].trim_end() + "\n\n";
        rest = rest[cut..].trim_start();
    }
    input + &tag + rest
}

/// Spacja, na której kończy się kawałek o długości najwyżej `room` bajtów: najlepiej po
/// końcu zdania, potem po przecinku, na końcu dowolna. Z równych wygrywa najdalsza.
fn piece_end(text: &str, room: usize) -> Option<usize> {
    text.match_indices(char::is_whitespace)
        .map(|(at, _)| at)
        .take_while(|at| *at <= room)
        .max_by_key(|at| {
            let head = &text[..*at];
            let last_word = head.rsplit(char::is_whitespace).next().unwrap_or(head);
            // Kropka po jednej lub dwóch literach to skrót („św.”, „o.”), nie koniec zdania.
            let sentence = head.ends_with(['.', '!', '?'])
                && last_word.chars().filter(|c| c.is_alphabetic()).count() > 2;
            let rank = match sentence {
                true => 2,
                false => u8::from(head.ends_with([',', ';', ':', '—', '–'])),
            };
            (rank, *at)
        })
}

/// Synteza mowy przez `tts-server` z codec.cpp (OpenAI-compatible).
pub struct CodecTtsServer {
    config: LocalEndpointConfig,
    /// Serwer zna polski głos (ADR-0150); `false` po pierwszej odmowie.
    polish_voice: bool,
    agent: ureq::Agent,
}

impl CodecTtsServer {
    /// Nowy adapter TTS: po polsku mówi polski głos, inaczej głos wbudowany w model.
    pub fn new(config: LocalEndpointConfig) -> Self {
        let agent = agent(config.timeout);
        Self {
            config,
            polish_voice: true,
            agent,
        }
    }

    fn request(
        &self,
        text: &str,
        lang: &str,
        voice: Option<&str>,
    ) -> Result<ureq::http::Response<ureq::Body>, EngineError> {
        let request = SpeechRequest {
            model: "tts",
            input: speech_input(text, lang),
            response_format: "wav",
            voice,
        };
        let body = serde_json::to_vec(&request)
            .map_err(|error| EngineError::Failed(format!("serializacja TTS: {error}")))?;
        let url = format!("{}/v1/audio/speech", self.config.base_url);
        self.agent
            .post(&url)
            .header("Content-Type", "application/json")
            .send(body)
            .map_err(map_error)
    }
}

/// Czy odpowiedź HTTP 400 z `tts-server` mówi wprost o nieznanym głosie.
fn is_unknown_voice_error(body: &[u8]) -> bool {
    let Ok(json) = serde_json::from_slice::<serde_json::Value>(body) else {
        return false;
    };
    json["error"]["param"].as_str() == Some("voice")
        || json["error"]["message"]
            .as_str()
            .is_some_and(|message| message.to_ascii_lowercase().contains("unknown voice"))
}

impl Tts for CodecTtsServer {
    fn synthesize(&mut self, text: &str, lang: &str) -> Result<Vec<f32>, EngineError> {
        let voice = (self.polish_voice && lang == "pl").then_some(POLISH_VOICE);
        let mut response = self.request(text, lang, voice)?;
        let mut unknown_voice = false;
        if voice.is_some() && response.status().as_u16() == 400 {
            // `tts-server` zwraca HTTP 400 (param `voice`), gdy nie zna profilu:
            // zdanie zawsze ponawiamy głosem wbudowanym, a wyłączamy polski głos
            // na resztę sesji tylko wtedy, gdy serwer zgłosił brak głosu.
            unknown_voice = read_bytes(response).is_ok_and(|bytes| is_unknown_voice_error(&bytes));
            response = self.request(text, lang, None)?;
        }
        check_status(response.status().as_u16())?;
        let bytes = read_bytes(response)?;
        let mono = wav::parse_pcm16_mono(&bytes)
            .map_err(|error| EngineError::Failed(format!("nieprawidłowy WAV z TTS: {error}")))?;
        let samples = to_output_rate(mono)?;
        if unknown_voice {
            self.polish_voice = false;
            session_log::event("polish_voice_missing", serde_json::json!({}));
        }
        Ok(samples)
    }
}

/// Sprowadza dźwięk TTS do częstotliwości wyjścia (codec.cpp zwraca już 24 kHz).
fn to_output_rate(mono: wav::Mono) -> Result<Vec<f32>, EngineError> {
    if mono.sample_rate == OUTPUT_SAMPLE_RATE {
        return Ok(mono.samples);
    }
    let mut resampler = Resampler::to_rate(mono.sample_rate, 1, OUTPUT_SAMPLE_RATE)
        .map_err(|error| EngineError::Failed(format!("resampling TTS: {error}")))?;
    let mut out = Vec::new();
    resampler.process_f32(&mono.samples, &mut out);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Bez tego sterownik trzyma część modelu z karty w RAM-ie i tłumacz jest 6 razy wolniejszy.
    #[test]
    fn engines_keep_their_models_in_the_memory_of_the_card() {
        let (shell, args) = if cfg!(windows) {
            (
                "cmd",
                ["/C", "if %GGML_VK_DISABLE_HOST_VISIBLE_VIDMEM%==1 exit 7"],
            )
        } else {
            (
                "sh",
                [
                    "-c",
                    "[ \"$GGML_VK_DISABLE_HOST_VISIBLE_VIDMEM\" = 1 ] && exit 7",
                ],
            )
        };
        let mut process = SidecarProcess::spawn(Path::new(shell), &args.map(String::from)).unwrap();
        let status = process.child.as_mut().unwrap().wait().unwrap();
        assert_eq!(status.code(), Some(7));
    }

    /// Diagnostyka pokazuje model z polecenia, którym silnik naprawdę ruszył.
    #[test]
    fn loaded_engines_name_their_model_place_and_process() {
        let (binary, script) = if cfg!(windows) {
            ("cmd", ["/C", "ping -n 30 127.0.0.1 >NUL"])
        } else {
            ("sh", ["-c", "sleep 30"])
        };
        let mut args = script.map(String::from).to_vec();
        args.extend(["-m".to_string(), "modele/tlumacz.gguf".to_string()]);
        let mut engines = LocalEngines::launch(
            vec![EngineCommand {
                name: "mt",
                binary: binary.into(),
                args,
                port: 1,
            }],
            WaitPolicy::default(),
            &AtomicBool::new(false),
            &mut |_, _, _| Ok(()),
        )
        .unwrap();
        engines.placement = Some(Placement {
            stt_on_gpu: false,
            tts_on_gpu: false,
            mt_on_gpu: true,
            large_mt: false,
            light_mt: false,
            shared_memory: false,
            integrated: None,
        });
        let loaded = engines.loaded();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].model.as_deref(), Some("tlumacz.gguf"));
        assert!(loaded[0].on_gpu && loaded[0].pid.is_some());
        let voice = codec_tts_server_args(Path::new("a/glos.gguf"), Path::new("a/kodek.gguf"), 1);
        assert_eq!(model_name(&voice).as_deref(), Some("glos.gguf"));
        engines.stop();
        assert!(engines.loaded().is_empty());
    }

    /// Bez limitu serwer rezerwuje KV na 4 × 68 tys. tokenów (ok. 6 GB VRAM) i TTS
    /// nie mieści się obok na karcie 8 GB: MT trwało 19 s zamiast 0,3 s.
    #[test]
    fn llama_server_context_is_bounded_to_one_utterance() {
        let args = llama_server_args(Path::new("mt.gguf"), 8080, true, SMALL_MT_CONTEXT, true);
        let value = |flag: &str| {
            let index = args.iter().position(|arg| arg == flag).expect(flag);
            args[index + 1].as_str()
        };
        assert_eq!(value("--ctx-size"), "4096");
        assert_eq!(value("--parallel"), "1");
    }

    #[test]
    fn cpu_engines_stay_off_the_card_and_need_no_voice_server() {
        let file = |name: &str| PathBuf::from(name);
        let models = EngineModels {
            denoiser: file("dpdfnet4.onnx"),
            stt: file("turbo.bin"),
            stt_cpu: file("nano.gguf"),
            stt_cpu_audio: file("nano-audio.gguf"),
            mt: file("mt-small.gguf"),
            mt_large: file("mt.gguf"),
            tts: file("tts.gguf"),
            tts_codec: file("codec.gguf"),
            cpu_voice: file("models"),
        };
        let commands = |tts: Option<PathBuf>, on_gpu: bool| {
            let paths = EnginePaths {
                stt: on_gpu.then(|| file("whisper-server")),
                mt: file("llama-server"),
                tts,
            };
            let placement = Placement {
                stt_on_gpu: on_gpu,
                tts_on_gpu: on_gpu,
                mt_on_gpu: on_gpu,
                large_mt: on_gpu,
                light_mt: false,
                shared_memory: false,
                integrated: None,
            };
            engine_commands(&paths, &models, placement, true, true).unwrap()
        };
        let cpu = commands(None, false);
        assert_eq!(
            cpu.iter().map(|c| c.name).collect::<Vec<_>>(),
            ["stt", "mt"]
        );
        // Na procesorze mowę rozpoznaje Cohere Nano w `llama-server` (ADR-0160).
        assert_eq!(cpu[0].binary, file("llama-server"));
        let speech = cpu[0].args.join(" ");
        assert!(speech.contains("-m nano.gguf"), "{speech}");
        assert!(speech.contains("-ngl 0 --device none"), "{speech}");
        assert!(
            speech.contains("--mmproj nano-audio.gguf --no-mmproj-offload"),
            "{speech}"
        );
        assert!(cpu[1].args.join(" ").contains("-ngl 0 --device none"));
        let gpu = commands(Some(file("tts-server")), true);
        assert_eq!(
            gpu.iter().map(|c| c.name).collect::<Vec<_>>(),
            ["stt", "mt", "tts"]
        );
        assert_eq!(gpu[0].binary, file("whisper-server"));
        assert!(gpu[0].args.join(" ").contains("-m turbo.bin"));
        let translator = gpu[1].args.join(" ");
        assert!(translator.contains("-m mt.gguf") && translator.contains("-ngl 99"));
        // Większy model mieści się na karcie tylko z krótszym kontekstem (ADR-0142).
        assert!(translator.contains("--ctx-size 1024"), "{translator}");
        assert!(cpu[1].args.join(" ").contains("-m mt-small.gguf"));
        assert!(cpu[1].args.join(" ").contains("--ctx-size 4096"));
        assert!(gpu[2].args.contains(&"--gpu".to_string()));
        let limit = ["--max-frames".to_string(), "1000".to_string()];
        assert!(
            gpu[2].args.windows(2).any(|args| args == limit),
            "limit pamięci głosu"
        );
        // Ten sam limit co przy wstawianiu znacznika języka (`speech_input`).
        let segment = ["--segment-bytes".to_string(), "160".to_string()];
        assert!(gpu[2].args.windows(2).any(|args| args == segment));
        let voices = ["--voice-dir".to_string(), "voices".to_string()];
        assert!(gpu[2].args.windows(2).any(|args| args == voices));
        let paths_with_tts = EnginePaths {
            stt: Some(file("whisper-server")),
            mt: file("llama-server"),
            tts: Some(file("tts-server")),
        };
        let gpu_placement = Placement {
            stt_on_gpu: true,
            tts_on_gpu: true,
            mt_on_gpu: true,
            large_mt: false,
            light_mt: false,
            shared_memory: false,
            integrated: None,
        };
        let without_voices = engine_commands(&paths_with_tts, &models, gpu_placement, false, true)
            .unwrap()
            .pop()
            .unwrap();
        assert!(!without_voices.args.iter().any(|arg| arg == "--voice-dir"));
    }

    #[test]
    fn the_polish_voice_lies_next_to_the_models_and_is_written_once() {
        // Katalog w target/: środowisko testowe może blokować zapis w %TEMP%.
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("test-tmp-voice-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let models = root.join("models");
        std::fs::create_dir_all(&models).unwrap();
        let dir = voice_dir(&models.join("tts.gguf"));
        assert_eq!(dir, models.join("voices"));
        install_polish_voice(&dir).unwrap();
        let profile = dir.join(format!("{POLISH_VOICE}.gguf"));
        let about_path = dir.join(format!("{POLISH_VOICE}.json"));
        assert!(std::fs::read(&profile).unwrap().starts_with(b"GGUF"));
        let about = std::fs::read_to_string(&about_path).unwrap();
        let about: serde_json::Value = serde_json::from_str(&about).unwrap();
        assert_eq!(about["id"], POLISH_VOICE);

        // Pliki urwane przy poprzednim starcie wracają do całości, bez plików `.tmp`.
        std::fs::write(&profile, b"GG").unwrap();
        std::fs::write(&about_path, b"{").unwrap();
        install_polish_voice(&dir).unwrap();
        assert_eq!(std::fs::read(&profile).unwrap(), POLISH_VOICE_PROFILE);
        assert_eq!(std::fs::read(&about_path).unwrap(), POLISH_VOICE_ABOUT);
        let leftover_tmp = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .any(|entry| entry.path().extension().is_some_and(|ext| ext == "tmp"));
        assert!(!leftover_tmp, "nie powinny zostać pliki .tmp");

        // Błąd utworzenia katalogu (np. zwykły plik w jego miejscu) wraca jako `Err`.
        let blocked = root.join("not-a-dir");
        std::fs::write(&blocked, b"x").unwrap();
        assert!(install_polish_voice(&blocked).is_err());
        std::fs::remove_dir_all(&root).unwrap();
    }

    /// `tts-server` dzieli długi tekst na kawałki po 160 bajtów, a `[pl]` zostaje tylko
    /// w pierwszym: dalsza część zdania brzmiała obco. Każdy kawałek ma własny znacznik.
    #[test]
    fn every_piece_of_a_long_sentence_carries_the_language() {
        let pieces = |text: &str| {
            let input = speech_input(text, "pl");
            let pieces: Vec<String> = input
                .split("\n\n")
                .map(|piece| {
                    assert!(piece.len() <= 160, "serwer przetnie dalej: {piece}");
                    piece.strip_prefix("[pl]").expect(piece).to_string()
                })
                .collect();
            let whole: String = text.to_lowercase().nfkd().collect();
            assert_eq!(pieces.join(" "), whole, "żadne słowo nie ginie");
            pieces
        };

        // Koniec zdania wygrywa z późniejszym przecinkiem.
        let two = pieces(
            "Nawet jeśli nie wszyscy jego synowie będą jego dziedzicami. Znasz Ismaela, \
             który zostanie wypędzony z plemienia, oraz Ezawa, który sprzeda swoje prawo.",
        );
        assert_eq!(two.len(), 2);
        assert!(two[0].ends_with("dziedzicami."), "{}", two[0]);

        // Jedno długie zdanie: cięcie po przecinku, a kropka w „św.” nie kończy zdania.
        let clause = pieces(
            "Błogosławiony jesteś, Panie, za tych, którzy opiekują się chorymi i służą im \
             za wstawiennictwem św. Jana Pawła oraz wszystkich świętych i błogosławionych",
        );
        assert!(clause[0].ends_with("za tych,"), "{}", clause[0]);

        // Bez znaków przestankowych: cięcie na spacji.
        assert!(pieces("bardzo długie zdanie bez przecinków ".repeat(9).trim_end()).len() > 1);

        // Pusta linia z tłumaczenia też byłaby dla serwera granicą kawałka bez znacznika.
        assert_eq!(
            speech_input("Amen.\n\nAlleluja.", "pl"),
            "[pl]amen. alleluja."
        );
    }

    #[test]
    fn placement_follows_an_engine_that_moved_to_the_processor() {
        let command = |port: u16| EngineCommand {
            name: "stt",
            binary: if cfg!(windows) { "cmd" } else { "true" }.into(),
            args: if cfg!(windows) {
                vec!["/C".into(), "exit".into()]
            } else {
                Vec::new()
            },
            port,
        };
        let mut engines = LocalEngines::launch(
            vec![command(1)],
            WaitPolicy::default(),
            &AtomicBool::new(false),
            &mut |_, _, _| Ok(()),
        )
        .unwrap();
        engines.placement = Some(Placement {
            stt_on_gpu: true,
            tts_on_gpu: true,
            mt_on_gpu: false,
            large_mt: false,
            light_mt: false,
            shared_memory: false,
            integrated: None,
        });
        let plan = |moved_to_cpu| RestartPlan {
            on_gpu: None,
            on_cpu: command(1),
            moved_to_cpu,
        };
        engines.set_restart("stt", plan(false));
        assert!(engines.moved_stages().is_empty());
        engines.set_restart("stt", plan(true));
        assert_eq!(engines.moved_stages(), ["rozpoznawanie mowy"]);
        assert!(!engines.placement().unwrap().stt_on_gpu);

        // Na procesorze liczy inny model, więc nie dostaje poprzedniego fragmentu.
        let stt = WhisperServerStt::reviving(engines.engine("stt").unwrap().clone());
        let previous = HeardFragment {
            pcm: vec![0.1; 160],
            text: "Bonjour".to_string(),
            lang: "fr".to_string(),
            received: Instant::now(),
        };
        assert!(!stt.can_join(&previous, &[0.1; 80], "fr", Duration::ZERO));
        engines.set_restart("stt", plan(false));
        assert!(stt.can_join(&previous, &[0.1; 80], "fr", Duration::ZERO));
    }

    #[test]
    fn the_system_reports_free_ram() {
        assert!(free_ram_mib().is_some_and(|free| free > 0));
    }

    /// Skrócona odpowiedź `vm_stat` z Maca z układem Apple (strony po 16 KiB).
    const VM_STAT: &str = "\
Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               64000.
Pages active:                            150000.
Pages inactive:                          128000.
Pages speculative:                         2000.
Pages wired down:                         90000.
Pages purgeable:                           6400.
\"Translation faults\":                 123456789.
";

    #[test]
    fn mac_memory_is_read_from_system_tools() {
        assert_eq!(parse_memsize("8589934592\n"), Some(8_192));
        // (64 000 + 128 000 + 6 400) stron × 16 KiB.
        assert_eq!(parse_vm_stat(VM_STAT), Some(3_100));
        let intel = VM_STAT.replace("16384", "4096");
        assert_eq!(parse_vm_stat(&intel), Some(775), "strony po 4 KiB");
        // Modele zaraz po pobraniu: 200 000 stron kopii plików zamiast 128 000 nieaktywnych.
        let cached = format!("{VM_STAT}File-backed pages:                        200000.\n");
        assert_eq!(parse_vm_stat(&cached), Some(4_225));
    }

    #[test]
    fn unreadable_mac_memory_is_unknown_and_never_unlimited() {
        for text in ["", "hw.memsize", "-1", "8 GB"] {
            assert_eq!(parse_memsize(text), None, "{text}");
        }
        for broken in [
            String::new(),
            VM_STAT.replace("page size of", "rozmiar"),
            VM_STAT.replace("Pages free:", "Pages:"),
            VM_STAT.replace("128000.", "?"),
            VM_STAT.replace("64000.", &format!("{}.", u64::MAX)),
        ] {
            assert_eq!(parse_vm_stat(&broken), None, "{broken}");
        }
    }

    #[test]
    fn mac_models_get_the_free_memory_up_to_two_thirds_of_the_computer() {
        assert_eq!(shared_card_limit(16_384, 10_000), 10_000);
        assert_eq!(shared_card_limit(8_192, 7_000), 5_324, "65% z 8 GB");
    }

    /// Odpowiedź `llama-server` b13581 z komputera z pomiaru w #972.
    const TWO_CARDS: &str = "Available devices:\r\n  \
        Vulkan0: NVIDIA GeForce RTX 3070 Ti Laptop GPU (8017 MiB, 7249 MiB free)\r\n  \
        Vulkan1: AMD Radeon(TM) Graphics (16226 MiB, 15415 MiB free)\r\n";

    fn listed(name: &str) -> Option<(u32, String)> {
        parse_integrated_gpu(&format!(
            "Available devices:\n  Vulkan0: {name} (16226 MiB, 15415 MiB free)\n"
        ))
    }

    fn integrated_card(free_mib: Option<u64>) -> GpuStatus {
        GpuStatus {
            available: true,
            name: Some("AMD Radeon(TM) Graphics".to_string()),
            reason: "test".to_string(),
            free_mib,
            shared_memory: true,
            integrated: Some(1),
        }
    }

    fn no_card() -> GpuStatus {
        GpuStatus {
            available: false,
            name: None,
            reason: String::new(),
            free_mib: None,
            shared_memory: false,
            integrated: None,
        }
    }

    #[test]
    fn only_a_known_integrated_card_is_taken_from_the_list() {
        for name in [
            "AMD Radeon(TM) Graphics",
            "AMD Radeon(TM) 780M Graphics",
            "AMD Radeon Graphics (RADV REMBRANDT)",
            "AMD Radeon(TM) Vega 8 Graphics",
            "Intel(R) UHD Graphics 630",
            "Intel(R) Iris(R) Xe Graphics",
            "Mesa Intel(R) UHD Graphics 620 (KBL GT2)",
            "Intel(R) Arc(TM) 140V GPU (16GB)",
        ] {
            assert_eq!(listed(name), Some((0, name.to_string())));
        }
        for name in [
            "AMD Radeon RX 6800 XT",
            "AMD Radeon RX 7600M XT",
            "Radeon RX Vega 56",
            "Intel(R) Arc(TM) A770 Graphics",
            "Intel(R) Iris(R) Xe MAX Graphics",
            "llvmpipe (LLVM 17.0.6, 256 bits)",
            "Nieznana karta",
        ] {
            assert_eq!(listed(name), None, "{name}");
        }
        let second = TWO_CARDS.replace(
            "NVIDIA GeForce RTX 3070 Ti Laptop GPU",
            "AMD Radeon RX 6800",
        );
        let amd = Some((1, "AMD Radeon(TM) Graphics".to_string()));
        assert_eq!(parse_integrated_gpu(&second), amd);
    }

    #[test]
    fn a_strange_list_or_an_nvidia_card_means_no_integrated_card() {
        for output in [
            "",
            "Available devices:\n  (none)\n",
            "error: unknown argument: --list-devices",
            "  VulkanX: AMD Radeon(TM) Graphics (16226 MiB, 15415 MiB free)",
            "  Vulkan1: AMD Radeon(TM) Graphics",
            "  CUDA0: AMD Radeon(TM) Graphics (16226 MiB, 15415 MiB free)",
        ] {
            assert_eq!(parse_integrated_gpu(output), None, "{output}");
        }
        assert_eq!(parse_integrated_gpu(TWO_CARDS), None, "nvidia-smi z błędem");
    }

    #[test]
    fn a_hanging_or_missing_program_does_not_stop_the_detection() {
        let (program, args): (&str, &[&str]) = if cfg!(windows) {
            ("ping", &["-n", "30", "127.0.0.1"])
        } else {
            ("sleep", &["30"])
        };
        let args: Vec<String> = args.iter().map(|arg| arg.to_string()).collect();
        let started = Instant::now();
        let output = output_in_time(Path::new(program), &args, Duration::from_millis(200));
        assert_eq!(output, None);
        assert!(started.elapsed() < Duration::from_secs(10));
        assert_eq!(
            find_integrated_gpu(Path::new("nie-ma-takiego-programu")),
            None
        );
    }

    /// ADR-0158: na grafikę idzie tylko tłumacz, a po awarii wraca na procesor.
    #[test]
    fn an_integrated_card_gets_only_the_translator() {
        let placement = Placement::for_gpu(&integrated_card(Some(8_000)));
        assert_eq!(placement.cpu_stages(), ["rozpoznawanie mowy", "głos"]);
        assert!(!placement.large_mt);
        let paths = EnginePaths {
            stt: None,
            mt: "mt".into(),
            tts: None,
        };
        let models = EngineModels {
            denoiser: "filter".into(),
            stt: "a".into(),
            stt_cpu: "a".into(),
            stt_cpu_audio: "a-audio".into(),
            mt: "small".into(),
            mt_large: "large".into(),
            tts: "c".into(),
            tts_codec: "d".into(),
            cpu_voice: "e".into(),
        };
        let commands = engine_commands(&paths, &models, placement, false, true).unwrap();
        let args = |index: usize| commands[index].args.join(" ");
        assert!(args(0).contains("--mmproj a-audio"), "{}", args(0));
        assert!(args(1).contains("-m small"), "{}", args(1));
        assert!(args(1).ends_with("-ngl 99 --device Vulkan1"), "{}", args(1));

        let backups = backup_plans(&paths, &models, placement, &commands, no_card, true);
        let stt = &backups[0].1;
        assert!(stt.on_gpu.is_none() && stt.moved_to_cpu);
        let mt = &backups[1].1;
        let retry = mt.on_gpu.as_ref().expect("jedna próba na grafice");
        assert_eq!(retry.needed_mib, 3_200, "tłumacz i zapas w RAM-ie");
        let memory = (retry.gpu)();
        assert!(
            memory.available,
            "wykrywanie NVIDIA nic nie wie o tej grafice"
        );
        assert!(memory.shared_memory);
        assert!(!mt.moved_to_cpu);
        assert!(mt.on_cpu.args.join(" ").contains("-ngl 0 --device none"));
    }

    #[test]
    fn an_integrated_card_takes_its_memory_from_free_ram() {
        let plan = |free| Placement::for_gpu(&integrated_card(free));
        // Tłumacz 2700, rozpoznawanie 700, głos 650 i zapas 500.
        assert!(plan(Some(4_550)).mt_on_gpu);
        assert_eq!(plan(Some(4_550)).check_ram(Some(4_550)), Ok(()));
        let today = Placement::for_gpu(&no_card());
        assert_eq!(plan(Some(4_549)), today, "za mało: jak bez karty");
        assert_eq!(plan(None), today, "nieznana ilość");
    }

    #[test]
    fn engines_that_fail_on_the_integrated_card_start_on_the_processor() {
        let failed = || EngineError::Unavailable("sterownik".to_string());
        let run = |placement, cancelled| {
            let cancel = AtomicBool::new(cancelled);
            let mut tried = Vec::new();
            let result = start_or_leave_integrated(placement, &cancel, |placement| {
                tried.push(placement);
                if placement.mt_on_gpu {
                    Err(failed())
                } else {
                    Ok(())
                }
            });
            (result, tried)
        };
        let today = Placement::for_gpu(&no_card());
        let integrated = Placement::for_gpu(&integrated_card(Some(8_000)));
        assert_eq!(
            run(integrated, false),
            (
                Ok(((), Some(failed().to_string()))),
                vec![integrated, today]
            )
        );
        assert_eq!(run(integrated, true), (Err(failed()), vec![integrated]));
        let nvidia = Placement {
            mt_on_gpu: true,
            ..today
        };
        assert_eq!(run(nvidia, false), (Err(failed()), vec![nvidia]));
    }

    /// Zablokowany model na Macu z 8 GB potrafi zatrzymać cały komputer.
    #[test]
    fn shared_memory_is_locked_only_with_room_to_spare() {
        let on_cpu = Placement {
            stt_on_gpu: false,
            tts_on_gpu: false,
            mt_on_gpu: false,
            large_mt: false,
            light_mt: false,
            shared_memory: true,
            integrated: None,
        };
        // Modele na procesorze zajmują 3650 MiB.
        assert!(on_cpu.may_lock_memory(Some(5_150)));
        assert!(!on_cpu.may_lock_memory(Some(5_149)));
        assert!(!on_cpu.may_lock_memory(None), "nieznana pamięć");
        let on_card = Placement {
            stt_on_gpu: true,
            tts_on_gpu: true,
            mt_on_gpu: true,
            ..on_cpu
        };
        assert!(!on_card.may_lock_memory(Some(6_000)), "zapas po awarii");
        let own_memory = Placement {
            shared_memory: false,
            ..on_cpu
        };
        assert!(own_memory.may_lock_memory(Some(100)), "Windows jak dotąd");
        let args = |lock| llama_server_args(Path::new("mt"), 1, false, 1, lock).join(" ");
        assert!(args(true).ends_with("--device none --load-mode mlock"));
        assert!(args(false).ends_with("--device none"));
    }

    #[cfg(windows)]
    #[test]
    fn model_path_skips_the_user_profile_name() {
        let app = Path::new(r"C:\Users\Paweł\AppData\Roaming\nadawca");
        assert_eq!(
            model_argument(
                &app.join(r"models\ggml-large-v3-turbo-q5_0.bin"),
                &app.join(r"engines\stt-b5907\Release\whisper-server.exe"),
            ),
            Path::new(r"..\..\..\models\ggml-large-v3-turbo-q5_0.bin")
        );
        assert_eq!(
            model_argument(
                &voice_dir(&app.join(r"models\chatterbox-mtl-q8_0.gguf")),
                &app.join(r"engines\tts\tts-server.exe"),
            ),
            Path::new(r"..\..\models\voices")
        );
        let other_drive = Path::new(r"D:\models\mt.gguf");
        assert_eq!(
            model_argument(other_drive, &app.join("llama-server.exe")),
            other_drive
        );
    }

    #[test]
    fn only_a_recent_unfinished_sentence_is_continued() {
        let now = Instant::now() + Duration::from_secs(60);
        let parts = |sources: [&str; 2], text: &str, age: u64| {
            let spoken = sources.map(|source| Spoken {
                source: source.to_string(),
                translation: String::new(),
                at: now - Duration::from_secs(age),
            });
            begun_parts(text, &sources.map(String::from), &spoken, now)
        };
        assert_eq!(parts(["Un début", "puis la suite"], "et la fin.", 3), 2);
        assert_eq!(parts(["Une phrase.", "Un début"], "Marie", 3), 1);
        assert_eq!(parts(["Un début", "la fin."], "Une autre.", 3), 0);
        assert_eq!(parts(["Un début", "la suite."], "et la fin.", 3), 2);
        assert_eq!(parts(["Un début", "la suite"], "et la fin.", 16), 0);
    }

    #[test]
    fn whisper_server_uses_more_than_its_default_four_threads_when_available() {
        let threads = |args: Vec<String>| -> usize {
            let index = args
                .iter()
                .position(|arg| arg == "--threads")
                .expect("--threads");
            args[index + 1].parse().unwrap()
        };
        let cores = std::thread::available_parallelism().map_or(4, usize::from);
        let card = whisper_server_args(Path::new("stt.bin"), 8080);
        assert_eq!(threads(card), cores.min(8), "karta: bez zmian");
        let physical = physical_cores().expect("system podaje rdzenie");
        assert!((1..=cores).contains(&physical), "{physical} z {cores}");
        assert_eq!(cpu_threads(), physical.min(8));
    }

    /// Drugi wątek tego samego rdzenia nie przyspiesza, a zabiera czas innym silnikom (ADR-0157).
    #[test]
    fn engines_on_the_processor_take_at_most_one_thread_per_core() {
        assert_eq!(thread_limit(Some(8), Some(4)), 4);
        assert_eq!(thread_limit(Some(4), Some(2)), 2);
        assert_eq!(thread_limit(Some(32), Some(16)), 8, "górna granica");
        assert_eq!(thread_limit(Some(2), Some(8)), 2, "program ma mniej rdzeni");
        assert_eq!(thread_limit(Some(8), None), 8, "rdzenie nieznane");
        assert_eq!(thread_limit(None, None), 4);
    }

    #[test]
    fn only_a_windows_card_must_answer_quickly() {
        let limit = |on_card, secs| stt_timeout(on_card, Duration::from_secs(secs)).as_secs();
        assert_eq!(limit(true, 30), if cfg!(windows) { 10 } else { 30 });
        assert_eq!(limit(true, 2), 2, "krótszy limit wywołującego zostaje");
        assert_eq!(limit(false, 30), 30, "procesor");
    }

    #[test]
    fn every_engine_listens_on_the_port_the_adapter_calls() {
        let paths = EnginePaths {
            stt: Some("stt".into()),
            mt: "mt".into(),
            tts: Some("tts".into()),
        };
        let models = EngineModels {
            denoiser: PathBuf::from("dpdfnet4.onnx"),
            stt: "a".into(),
            stt_cpu: "a-cpu".into(),
            stt_cpu_audio: "a-cpu-audio".into(),
            mt: "b".into(),
            mt_large: "b-large".into(),
            tts: "c".into(),
            tts_codec: "d".into(),
            cpu_voice: "e".into(),
        };
        let placement = Placement {
            stt_on_gpu: true,
            tts_on_gpu: true,
            mt_on_gpu: true,
            large_mt: true,
            light_mt: false,
            shared_memory: false,
            integrated: None,
        };
        let commands = engine_commands(&paths, &models, placement, true, true).unwrap();
        assert_eq!(commands.len(), 3);
        let no_gpu = || GpuStatus {
            available: false,
            name: None,
            reason: String::new(),
            free_mib: None,
            shared_memory: false,
            integrated: None,
        };
        let backups = backup_plans(&paths, &models, placement, &commands, no_gpu, true);
        let mt = &backups.iter().find(|(name, _)| *name == "mt").unwrap().1;
        assert!(
            mt.on_cpu.args.contains(&"b".to_string()),
            "zapas to mały model"
        );
        // Karta 8 GB ma ok. 7300 MiB wolnego: obok głosu i słuchu zostaje 4500, a obok głosu
        // i tłumacza 1500. Każdy z nich musi móc wrócić na swoje miejsce.
        for (name, room) in [("mt", 4_500), ("stt", 1_500)] {
            let plan = &backups.iter().find(|(found, _)| *found == name).unwrap().1;
            let needed = plan.on_gpu.as_ref().unwrap().needed_mib;
            assert!(needed <= room, "{name} nie wróci na kartę: {needed}");
        }
        let on_cpu = backups.into_iter().map(|(_, plan)| plan.on_cpu);
        for command in commands.into_iter().chain(on_cpu) {
            let flag = command.args.iter().position(|arg| arg == "--port").unwrap();
            assert_eq!(
                command.args[flag + 1],
                command.port.to_string(),
                "{}",
                command.name
            );
        }
    }

    #[test]
    fn only_slow_answers_in_a_row_move_the_translator() {
        let (slow, fast) = (Duration::from_millis(4_200), Duration::from_millis(600));
        let mut answers = SlowAnswers::default();
        let mut after = |times: &[Duration]| {
            times.iter().for_each(|took| answers.add(*took));
            answers.leave_card()
        };
        assert!(!after(&[slow, slow, fast, slow, slow]));
        assert!(after(&[slow]), "trzecia z rzędu");
        assert!(!after(&[slow]), "liczy od nowa");
    }

    #[test]
    fn a_fragment_follows_closely_only_when_its_speech_began_within_two_seconds() {
        let three_seconds = 3 * 16_000;
        assert!(follows_closely(Duration::from_millis(3_300), three_seconds));
        assert!(follows_closely(Duration::from_millis(4_900), three_seconds));
        assert!(!follows_closely(
            Duration::from_millis(5_100),
            three_seconds
        ));
        // Zaległy fragment z kolejki przychodzi szybciej, niż trwa.
        assert!(follows_closely(Duration::from_millis(200), three_seconds));
    }
}
