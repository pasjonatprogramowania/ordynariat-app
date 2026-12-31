//! Transmisja na żywo aplikacji nadawcy (issue #661, etap 3).
//!
//! [`BroadcastController`] łączy ustawienia z biblioteką `broadcaster`: wejście dźwięku
//! (mikrofon, USB, jack), silniki tłumaczenia, wyjście (serwer albo tunel Cloudflare)
//! i podgląd. Wolne kroki startu (urządzenie, silniki, tunel) idą poza blokadą stanu,
//! więc zatrzymanie w trakcie startu nie czeka na nie.

use crate::online_stages::{self, Endpoints, OnlinePreset};
use crate::player::Player;
use crate::resources::{EngineUsage, LoadedModels};
use crate::sidecar::{check_program, pick_input_device, resolve_sidecar};
use crate::{
    ALLOWED_SECRET_KEYS, AudioSource, BROADCASTER_TOKEN, Distribution, ENGINE_START_CANCELLED,
    PairingDto, SecretStoreInfo, Settings, TranslationMode, detect_gpu_status,
    is_allowed_secret_key, pairing_payload, render_qr_svg, start_problem, updater,
    validate_server_url,
};
use broadcaster::capture::{CpalCapture, InputDeviceInfo, TARGET_SAMPLE_RATE, list_input_devices};
use broadcaster::cloudflared::Cloudflared;
use broadcaster::denoise::{DenoisedSource, Denoiser, LeveledSource};
use broadcaster::live::{LiveBroadcast, LiveMode, PcmSource, SOURCE_OPEN_TIMEOUT};
use broadcaster::local_adapters::{
    BackupVoice, CodecTtsServer, LlamaServerTranslator, LocalEngines, Placement, WhisperServerStt,
    physical_cores,
};
use broadcaster::models::{MODELS, Sources, download_model};
use broadcaster::mp3_sidecar::{
    EncoderKind, Mp3SidecarConfig, SidecarMp3Encoder, generate_session_token,
};
use broadcaster::pipeline::{Engines, Languages, Mode, Tts};
use broadcaster::server_sink::{
    DEFAULT_KEYRING_SERVICE, MemorySecretStore, OsSecretStore, SecretStore, SecretString,
    ServerSink, ServerSinkConfig,
};
use broadcaster::session::BroadcastSlot;
use broadcaster::session_log;
use broadcaster::sink::{OUTPUT_SAMPLE_RATE, Sink, SinkError, StreamMode};
use broadcaster::supertonic::Supertonic;
use broadcaster::tunnel::{Mp3Encoder, TunnelServer};
use broadcaster::voice::VoiceConfig;
use serde::Serialize;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

#[cfg(test)]
pub(crate) mod tests;

mod audio_test;
pub(crate) mod computer_check;
mod tunnel_watch;
pub use tunnel_watch::TunnelRetry;
use tunnel_watch::{Restarter, TunnelState, TunnelWatch};

use audio_test::AudioTestState;
use computer_check::{CHECK_BLOCKS_INSTALL, CHECK_STILL_RUNNING, CheckState};

/// Ścieżka strumienia MP3 na serwerze nadawczym (ADR-0115).
const SERVER_MOUNT_PATH: &str = "/live/msza.mp3";
/// Limit czasu jednej operacji sieciowej do serwera nadawczego.
const SERVER_TIMEOUT: Duration = Duration::from_secs(10);
/// Ile razy ponowić połączenie z serwerem po zerwaniu w jednej wysyłce.
const SERVER_MAX_RECONNECTS: usize = 8;
/// Najwięcej słuchaczy jednego tunelu.
const TUNNEL_MAX_LISTENERS: usize = 200;
/// Czas, w którym cloudflared ma podać publiczny adres.
const TUNNEL_TIMEOUT: Duration = Duration::from_secs(15);
/// Bufor wejścia na żywo: zapas na przerwy w oddawaniu próbek przez system.
const LIVE_BUFFER_SECONDS: usize = 30;
/// Jak długo start czeka na zamknięcie poprzedniej transmisji.
///
/// Wyraźnie dłużej niż jedna zablokowana operacja sieciowa ([`SERVER_TIMEOUT`]):
/// Stop → Start ma się udać także wtedy, gdy serwer wisi, a join wątku audio
/// czeka na przekroczenie limitu wysyłki.
const TEARDOWN_WAIT: Duration = Duration::from_secs(20);
/// Jak długo zamknięcie aplikacji czeka na zamknięcie transmisji.
const SHUTDOWN_WAIT: Duration = Duration::from_secs(5);
/// Komunikat startu, który zatrzymanie przerwało.
const START_CANCELLED: &str = "Start transmisji został przerwany.";
/// Komunikat, gdy transmisja już trwa.
const ALREADY_LIVE: &str = "Transmisja już trwa.";
/// Komunikat, gdy poprzednia transmisja nie zamknęła się na czas.
const TEARDOWN_TIMEOUT: &str =
    "Poprzednia transmisja jeszcze się zamyka. Spróbuj ponownie za chwilę.";
/// Komunikat startu trybu lokalnego bez działających silników.
const LOCAL_ENGINES_NOT_RUNNING: &str =
    "Silniki lokalne nie działają. Uruchom silniki lokalne przed startem trybu lokalnego.";
/// Komunikat startu w trakcie instalacji aktualizacji.
const UPDATE_INSTALLING_START: &str = "Nie można rozpocząć transmisji podczas instalacji aktualizacji. Poczekaj na zakończenie instalacji.";
/// Komunikat pobierania modeli w trakcie instalacji aktualizacji.
const UPDATE_INSTALLING_MODELS: &str = "Nie można pobierać modeli podczas instalacji aktualizacji. Poczekaj na zakończenie instalacji.";
/// Komunikat uruchomienia silników w trakcie instalacji aktualizacji.
const UPDATE_INSTALLING_ENGINES: &str = "Nie można uruchomić silników lokalnych podczas instalacji aktualizacji. Poczekaj na zakończenie instalacji.";
/// Co tyle wysyła się podgląd do okna, jeśli się zmienił.
pub const PREVIEW_INTERVAL: Duration = Duration::from_millis(250);
/// Ostrzeżenie, gdy proces tunelu przestał działać w trakcie transmisji.
const TUNNEL_DEAD: &str = "Tunel przestał działać, słuchacze nie słyszą transmisji. Zatrzymaj i uruchom transmisję ponownie.";
/// Ostrzeżenie w czasie ponownego startu tunelu.
const TUNNEL_RESTARTING: &str =
    "Tunel przestał działać. Uruchamiam go ponownie, słuchacze na razie nie słyszą.";
/// Ostrzeżenie po ponownym starcie tunelu: quick tunnel dostaje nowy adres (#960).
const TUNNEL_ADDRESS_CHANGED: &str = "Adres się zmienił. Pokaż słuchaczom nowy kod.";
/// Ostrzeżenie, gdy serwer tunelu nie przyjmuje nowych słuchaczy.
const TUNNEL_ACCEPT_FAILING: &str =
    "Nowi słuchacze nie mogą dołączyć. Zatrzymaj i uruchom transmisję ponownie.";
/// Próg opóźnienia lokalnego tłumaczenia (ms), od którego polecamy tryb online (#864).
const LOCAL_LAG_WARNING_MS: u64 = 15_000;
/// Komunikat polecający tryb online, gdy lokalne tłumaczenie nie nadąża za mszą.
const LOCAL_LAG_RECOMMEND_ONLINE: &str =
    "Tłumaczenie lokalne nie nadąża za mszą. Przełącz w ustawieniach na tryb online.";

/// Ostrzeżenie, gdy tłumaczenie lokalne ma duże opóźnienie lub niedawno zgubiło mowę.
fn local_lag_warning(latency_ms: u64, dropped_recently: bool) -> Option<String> {
    (dropped_recently || latency_ms >= LOCAL_LAG_WARNING_MS)
        .then(|| LOCAL_LAG_RECOMMEND_ONLINE.to_string())
}

/// Nowy adres i zaległość są ważne naraz: słuchacze potrzebują kodu, a msza trybu online.
fn address_or_lag_warning(address_changed: bool, lag: Option<String>) -> Option<String> {
    let address = address_changed.then(|| TUNNEL_ADDRESS_CHANGED.to_string());
    match (address, lag) {
        (Some(address), Some(lag)) => Some(format!("{address} {lag}")),
        (address, lag) => address.or(lag),
    }
}

/// Stan transmisji widoczny w UI.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum BroadcastState {
    #[default]
    Stopped,
    Connecting,
    Live,
    Error(String),
}

/// Stan transmisji wysyłany do UI (bez sekretów).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BroadcastStatus {
    pub state: String,
    pub mode: Distribution,
    pub tunnel_url: Option<String>,
    pub listeners: usize,
    /// Powód błędu, gdy stan to `error`.
    pub error: Option<String>,
    /// Ostrzeżenie przy działającej transmisji (np. chwilowy błąd wysyłki).
    pub warning: Option<String>,
}

/// Podgląd transmisji dla UI: poziom wejścia, ostatnie teksty i liczniki (bez sekretów).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BroadcastPreview {
    pub mode: TranslationMode,
    pub source_text: String,
    pub translated_text: String,
    pub latency_ms: u64,
    /// Porcje wysłane do wyjścia od startu.
    pub sent: u64,
    /// Nieudane wysyłki do wyjścia od startu.
    pub failed: u64,
    /// Pominięte porcje audio.
    pub dropped: u64,
    pub rms_dbfs: Option<f32>,
    pub level_ratio: f32,
}

/// dBFS na wskaźnik 0–1; cisza i wartości nieliczbowe dają 0.
pub fn level_to_ratio(dbfs: f32) -> f32 {
    if dbfs.is_nan() || dbfs == f32::NEG_INFINITY {
        return 0.0;
    }
    ((dbfs + 60.0) / 60.0).clamp(0.0, 1.0)
}

/// Źródło PCM dla wybranego urządzenia (`None` = domyślne wejście systemu).
///
/// Drugi argument to częstotliwość próbek. Wywoływane w wątku przechwytywania, bo strumień
/// `cpal` nie jest `Send`.
pub type SourceFactory =
    Arc<dyn Fn(Option<String>, u32) -> Result<Box<dyn PcmSource>, String> + Send + Sync>;

/// Lista wejść audio; test podaje pustą, żeby nie dotykać sprzętu.
pub type DeviceLister = Arc<dyn Fn() -> Vec<InputDeviceInfo> + Send + Sync>;

/// Nowy enkoder MP3 dla jednego wyjścia (własny proces ffmpeg).
pub type EncoderFactory = Arc<dyn Fn() -> Result<Box<dyn Mp3Encoder + Send>, String> + Send + Sync>;

/// Silniki maszynowe gotowe do transmisji (test może podstawić własne).
pub type EnginesOverride = Arc<dyn Fn() -> Result<Engines, String> + Send + Sync>;

/// Proces tunelu: jego publiczny adres prowadzi do lokalnego serwera strumienia.
pub trait TunnelProcess: Send {
    /// Publiczny adres (bez ścieżki strumienia).
    fn public_url(&self) -> &str;
    /// Czy proces tunelu nadal działa.
    fn is_running(&mut self) -> bool;
}

impl TunnelProcess for Cloudflared {
    fn public_url(&self) -> &str {
        self.url()
    }

    fn is_running(&mut self) -> bool {
        Cloudflared::is_running(self)
    }
}

/// Start tunelu do `local_url`; `explicit` to ścieżka podana przez okno albo `None`,
/// a flaga anulowania przerywa start zatrzymanej transmisji.
pub type TunnelStarter = Arc<
    dyn Fn(Option<&Path>, &str, &AtomicBool) -> Result<Box<dyn TunnelProcess>, String>
        + Send
        + Sync,
>;

/// Wczytuje filtr szumu z katalogu modeli, w razie braku pobiera go. Ustawiona flaga
/// zabrania pobierania.
pub type FilterLoader = Arc<dyn Fn(&Path, &AtomicBool) -> Result<Denoiser, String> + Send + Sync>;

/// Tyle start czeka na pobranie filtra szumu (11,6 MB); potem msza rusza bez niego.
const FILTER_DOWNLOAD_WAIT: Duration = Duration::from_secs(20);

/// Filtr z dysku, a za pierwszym razem z sieci. Przerwane pobieranie dokończy następny start.
fn load_filter(models_dir: &Path, cancel: &AtomicBool) -> Result<Denoiser, String> {
    let spec = MODELS
        .iter()
        .find(|spec| spec.key == "denoiser")
        .ok_or("brak filtra szumu w manifeście")?;
    let started = Instant::now();
    let stop = AtomicBool::new(cancel.load(Ordering::SeqCst));
    let path = download_model(spec, models_dir, &Sources::from_env(), &stop, &mut |_| {
        if cancel.load(Ordering::SeqCst) || started.elapsed() > FILTER_DOWNLOAD_WAIT {
            stop.store(true, Ordering::SeqCst);
        }
    })
    .map_err(|error| error.to_string())?;
    Denoiser::load(&path)
}

/// Zależności transmisji: w aplikacji produkcyjne, w testach fałszywe (bez sprzętu i sieci).
#[derive(Clone)]
pub struct Backends {
    pub devices: DeviceLister,
    pub source: SourceFactory,
    /// Filtr szumu zestawu OpenRouter (ADR-0164); testy podają własny.
    pub filter: FilterLoader,
    pub encoder: EncoderFactory,
    pub tunnel: TunnelStarter,
    /// Ponowny start tunelu po śmierci procesu (#960); testy podają krótkie przerwy.
    pub tunnel_retry: TunnelRetry,
    /// Gdy ustawione, zastępuje budowę silników (test podaje gotowe silniki).
    pub engines: Option<EnginesOverride>,
    /// Adresy usług online; testy wskazują serwer lokalny.
    pub endpoints: Endpoints,
    /// Limit czasu otwarcia wejścia audio; testy podają krótki, żeby nie czekać.
    pub source_open_timeout: Duration,
}

impl Default for Backends {
    fn default() -> Self {
        Self {
            devices: Arc::new(|| list_input_devices().unwrap_or_default()),
            source: Arc::new(|device, rate| {
                CpalCapture::start(device.as_deref(), rate, rate as usize * LIVE_BUFFER_SECONDS)
                    .map(|capture| Box::new(capture) as Box<dyn PcmSource>)
                    .map_err(|error| error.to_string())
            }),
            filter: Arc::new(load_filter),
            encoder: Arc::new(|| {
                let program = resolve_sidecar("ffmpeg", None);
                check_program(&program, "ffmpeg", "przygotowuje dźwięk do transmisji")?;
                Ok(Box::new(SidecarMp3Encoder::new(Mp3SidecarConfig::new(
                    program,
                    EncoderKind::Ffmpeg,
                ))) as Box<dyn Mp3Encoder + Send>)
            }),
            tunnel: Arc::new(|explicit, local_url, cancel| {
                let program = resolve_sidecar("cloudflared", explicit);
                check_program(&program, "cloudflared", "tworzy publiczny adres tunelu")?;
                Cloudflared::start(&program, local_url, TUNNEL_TIMEOUT, cancel)
                    .map(|process| Box::new(process) as Box<dyn TunnelProcess>)
                    .map_err(|error| error.to_string())
            }),
            tunnel_retry: TunnelRetry::default(),
            engines: None,
            endpoints: Endpoints::default(),
            source_open_timeout: SOURCE_OPEN_TIMEOUT,
        }
    }
}

/// Enkoder opakowany w `Box`, żeby pasował do `ServerSink<E>` i `TunnelOutput`.
struct BoxedEncoder(Box<dyn Mp3Encoder + Send>);

impl Mp3Encoder for BoxedEncoder {
    fn encode(&mut self, pcm: &[f32]) -> Result<Vec<u8>, SinkError> {
        self.0.encode(pcm)
    }
}

/// Wyjście tunelu: enkoder MP3 i serwer, którego adres i liczbę słuchaczy widzi okno.
struct TunnelOutput {
    server: Arc<TunnelServer>,
    encoder: BoxedEncoder,
}

impl Sink for TunnelOutput {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        let mp3 = self.encoder.encode(pcm)?;
        self.server.broadcast(&mp3);
        Ok(())
    }
}

/// Miejsce na wyjście transmisji: nowe wyjście wchodzi przy następnej wysyłce, a liczniki
/// zliczają wysyłki od startu.
#[derive(Default)]
struct OutputCell {
    pending: Mutex<Option<Box<dyn Sink + Send>>>,
    sent: AtomicU64,
    failed: AtomicU64,
}

impl OutputCell {
    /// Ustawia wyjście, które zastąpi bieżące przy następnej wysyłce.
    fn install(&self, sink: Box<dyn Sink + Send>) {
        let replaced = lock(&self.pending).replace(sink);
        if let Some(old) = replaced {
            drop_in_background(old);
        }
    }
}

/// Wyjście wstawione do transmisji na stałe; podmienia sink z [`OutputCell`].
struct OutputSwitch {
    cell: Arc<OutputCell>,
    current: Option<Box<dyn Sink + Send>>,
}

impl Sink for OutputSwitch {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        let next = lock(&self.cell.pending).take();
        if let Some(next) = next
            && let Some(old) = self.current.replace(next)
        {
            drop_in_background(old);
        }
        let result = match self.current.as_mut() {
            Some(sink) => sink.send(pcm),
            None => Err(SinkError::Io(
                "Wyjście transmisji nie jest gotowe.".to_string(),
            )),
        };
        let counter = if result.is_ok() {
            &self.cell.sent
        } else {
            &self.cell.failed
        };
        counter.fetch_add(1, Ordering::Relaxed);
        result
    }
}

/// Wyjście podłączone do aktualnej transmisji.
struct Output {
    /// Przerywa wysyłkę i ponowne łączenie tego wyjścia (zamiana albo stop).
    retire: Arc<AtomicBool>,
    tunnel: Option<TunnelParts>,
}

/// Serwer strumienia i proces tunelu, które należą do wyjścia w trybie Tunel.
struct TunnelParts {
    server: Arc<TunnelServer>,
    /// Trzyma proces cloudflared przy życiu i uruchamia go ponownie; zamknięcie go zabija.
    watch: TunnelWatch,
}

/// Wynik wolnych kroków startu: otwarte wejście, wyjście i miejsce na wyjście.
struct Opened {
    live: LiveBroadcast,
    output: Output,
    cell: Arc<OutputCell>,
}

/// Stan jednej transmisji. Trzymany krótko: nigdy nie czeka na sieć, urządzenie ani silnik.
struct Session {
    state: BroadcastState,
    /// Tryb dystrybucji; zapamiętany także bez transmisji.
    mode: Distribution,
    /// Tryb tłumaczenia bieżącej albo ostatniej transmisji.
    translation: TranslationMode,
    /// Flaga anulowania bieżącego startu i transmisji; stop ją ustawia.
    cancel: Option<Arc<AtomicBool>>,
    live: Option<LiveBroadcast>,
    output: Option<Output>,
    cell: Option<Arc<OutputCell>>,
    /// Flagi wyjść budowanych teraz przez zmianę trybu; Stop je ustawia.
    pending_retires: Vec<Arc<AtomicBool>>,
}

impl Session {
    fn new() -> Self {
        Self {
            state: BroadcastState::Stopped,
            mode: Distribution::Server,
            translation: TranslationMode::MachineOnline,
            cancel: None,
            live: None,
            output: None,
            cell: None,
            pending_retires: Vec::new(),
        }
    }
}

/// Liczba zajętych operacji: starty i zamknięcia w tle. Start czeka, aż zostanie
/// najwyżej tyle, ile sam zajmuje.
#[derive(Default)]
struct Teardowns {
    count: Mutex<usize>,
    done: Condvar,
}

impl Teardowns {
    /// Czeka do `timeout`, aż zostanie najwyżej `allowed` zajętych operacji. Przerywa,
    /// gdy `abort` zwróci `true`. `false` = nie doczekano (limit albo przerwanie).
    fn wait_for(&self, allowed: usize, timeout: Duration, abort: impl Fn() -> bool) -> bool {
        let deadline = Instant::now() + timeout;
        let mut count = lock(&self.count);
        loop {
            if *count <= allowed {
                return true;
            }
            if abort() {
                return false;
            }
            let now = Instant::now();
            if now >= deadline {
                return false;
            }
            count = self
                .done
                .wait_timeout(count, (deadline - now).min(Duration::from_millis(50)))
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .0;
        }
    }

    /// Czy któraś operacja jeszcze trwa.
    fn busy(&self) -> bool {
        *lock(&self.count) > 0
    }
}

/// Zlicza jedną operację; zwolnienie (także gdy wątku nie udało się uruchomić) ją kończy.
struct TeardownToken(Arc<Teardowns>);

impl TeardownToken {
    fn new(teardowns: Arc<Teardowns>) -> Self {
        *lock(&teardowns.count) += 1;
        Self(teardowns)
    }
}

impl Drop for TeardownToken {
    fn drop(&mut self) {
        let mut count = lock(&self.0.count);
        *count = count.saturating_sub(1);
        self.0.done.notify_all();
    }
}

/// Stan pobierania modeli lokalnych.
#[derive(Debug, Default)]
pub(crate) struct ModelDownloadState {
    pub(crate) cancel: Arc<AtomicBool>,
    pub(crate) running: bool,
}

/// Bramka między instalacją aktualizacji a startem transmisji i pobieraniem modeli.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum InstallGate {
    /// Nic nie trwa.
    Idle,
    /// Trwa uruchamianie transmisji (`start`).
    Starting,
    /// Trwa instalacja aktualizacji (`begin_install`).
    Installing,
}

/// Zwalnia bramkę przy każdym wyjściu (także błędzie): jedno miejsce resetu.
pub(crate) struct GateGuard<'a> {
    controller: &'a BroadcastController,
    state: InstallGate,
}

impl Drop for GateGuard<'_> {
    fn drop(&mut self) {
        let mut gate = lock(&self.controller.install_gate);
        if *gate == self.state {
            *gate = InstallGate::Idle;
        }
    }
}

/// Jedna transmisja i stan wszystkich jej zasobów.
///
/// Sekrety są w [`SecretStore`] (pęk kluczy albo pamięć): nigdy nie trafiają do
/// `settings.json`, logów ani odpowiedzi dla UI.
pub struct BroadcastController {
    pub(crate) slot: BroadcastSlot,
    secrets: Box<dyn SecretStore>,
    keyring_available: bool,
    backends: Backends,
    session: Mutex<Session>,
    teardowns: Arc<Teardowns>,
    audio_test: Arc<Mutex<AudioTestState>>,
    computer_check: Mutex<CheckState>,
    pub(crate) model_download: Arc<Mutex<ModelDownloadState>>,
    local_engines: Mutex<Option<LocalEngines>>,
    /// Katalog modeli na dysku; start podaje go przed transmisją.
    models_dir: Mutex<Option<PathBuf>>,
    /// Pobieranie i start silników: jedna próba naraz (wspólny katalog na dysku).
    pub(crate) engine_start: Mutex<()>,
    /// Flaga anulowania bieżących startów silników; każde zatrzymanie ustawia ją i zakłada nową.
    engine_cancel: Mutex<Arc<AtomicBool>>,
    /// Flaga pauzy tłumaczenia, współdzielona z transmisją i zapamiętana na następny start.
    translation_paused: Arc<AtomicBool>,
    /// Bramka instalacji aktualizacji: wyklucza start transmisji i pobieranie modeli.
    install_gate: Mutex<InstallGate>,
    /// Dźwięk ze źródła „Plik lub link”.
    player: Player,
    /// Folder, nazwa i wersja programu dla dziennika następnej transmisji.
    log_plan: Mutex<Option<(PathBuf, String, String)>>,
    log_error: Mutex<Option<String>>,
}

/// Pierwsza linia dziennika: czym i jak nadajemy, bez adresów (ADR-0146).
fn log_header(
    version: Option<&str>,
    mode: Distribution,
    settings: &Settings,
    engines: (Option<Placement>, Option<String>),
) -> Value {
    let (placement, integrated_error) = engines;
    let mut shown = json!(settings);
    if let Some(shown) = shown.as_object_mut() {
        shown.remove("app_url");
        shown.remove("server_url");
        if let Some(online) = shown.get_mut("online").and_then(Value::as_object_mut) {
            online.remove("workers_ai_account_id");
        }
    }
    json!({
        "app": version,
        "system": std::env::consts::OS,
        "distribution": mode,
        "settings": shown,
        // Od nich zależą tłumacz i jakość głosu na procesorze (ADR-0162).
        "processor": placement.map(|placement| json!({
            "cores": physical_cores(),
            "light_translation": placement.light_mt,
        })),
        "models_on_card": placement.map(|placement| json!({
            "speech": placement.stt_on_gpu,
            "translation": placement.mt_on_gpu,
            "large_translation": placement.large_mt,
            "voice": placement.tts_on_gpu,
            // Ile karty zostało po wczytaniu modeli: brak zapasu kończy się awarią silnika.
            "free_mib": detect_gpu_status().free_mib,
        })),
        "integrated_gpu_error": integrated_error,
    })
}

impl Default for BroadcastController {
    fn default() -> Self {
        Self::with_backends(
            Box::new(MemorySecretStore::default()),
            false,
            Backends::default(),
        )
    }
}

impl BroadcastController {
    pub fn new() -> Self {
        Self::default()
    }

    /// Kontroler z podanym magazynem sekretów i zależnościami (testy wstrzykują fałszywe).
    pub(crate) fn with_backends(
        secrets: Box<dyn SecretStore>,
        keyring_available: bool,
        backends: Backends,
    ) -> Self {
        Self {
            slot: BroadcastSlot::new(),
            secrets,
            keyring_available,
            backends,
            session: Mutex::new(Session::new()),
            teardowns: Arc::new(Teardowns::default()),
            audio_test: Arc::new(Mutex::new(AudioTestState::default())),
            computer_check: Mutex::new(CheckState::default()),
            model_download: Arc::new(Mutex::new(ModelDownloadState::default())),
            local_engines: Mutex::new(None),
            models_dir: Mutex::new(None),
            engine_start: Mutex::new(()),
            engine_cancel: Mutex::new(Arc::new(AtomicBool::new(false))),
            translation_paused: Arc::new(AtomicBool::new(false)),
            install_gate: Mutex::new(InstallGate::Idle),
            player: Player::default(),
            log_plan: Mutex::new(None),
            log_error: Mutex::new(None),
        }
    }

    /// Kontroler z systemowym magazynem sekretów, jeśli pęk kluczy odpowiada.
    ///
    /// Używany wyłącznie przy starcie aplikacji (w `run()`); testy zostają przy magazynie
    /// w pamięci, żeby nie dotykać prawdziwego pęku kluczy.
    pub fn with_os_keyring() -> Self {
        let store = OsSecretStore::new(DEFAULT_KEYRING_SERVICE);
        // Odczyt nieistniejącego wpisu nie zapisuje niczego w systemie.
        if store.get("__ordynariat_probe__").is_ok() {
            Self::with_backends(Box::new(store), true, Backends::default())
        } else {
            Self::new()
        }
    }

    /// Opis magazynu sekretów dla UI (bez wartości sekretów).
    pub fn secret_store_info(&self) -> SecretStoreInfo {
        SecretStoreInfo {
            backend: if self.keyring_available {
                "system_keyring".to_string()
            } else {
                "memory".to_string()
            },
            keyring_available: self.keyring_available,
            allowed_keys: ALLOWED_SECRET_KEYS
                .iter()
                .map(|key| (*key).to_string())
                .collect(),
        }
    }

    /// Czy transmisja trwa, startuje albo jej zamknięcie jeszcze nie skończyło się.
    pub fn is_live(&self) -> bool {
        self.slot.is_live() || self.teardowns.busy()
    }

    /// Czy transmisja trwa albo się uruchamia (bez zamykania w tle po Stop).
    ///
    /// Tego pytają komendy ustawień: po Stop można od razu zmienić urządzenie
    /// albo zapisać ustawienia, choć zamknięcie poprzedniej transmisji trwa.
    pub fn is_broadcasting(&self) -> bool {
        matches!(
            lock(&self.session).state,
            BroadcastState::Live | BroadcastState::Connecting
        )
    }

    /// Bieżący stan transmisji dla UI (bez tokenów).
    pub fn status(&self) -> BroadcastStatus {
        let (
            state,
            error,
            mode,
            translation,
            tunnel_url,
            listeners,
            output_error,
            latency_ms,
            tunnel_state,
            dropped_recently,
            accept_failing,
        ) = {
            let mut session = lock(&self.session);
            self.reap_finished(&mut session);
            let (state, error) = match &session.state {
                BroadcastState::Stopped => ("stopped", None),
                BroadcastState::Connecting => ("connecting", None),
                BroadcastState::Live => ("live", None),
                BroadcastState::Error(message) => ("error", Some(message.clone())),
            };
            let snapshot = session.live.as_ref().map(LiveBroadcast::snapshot);
            let (output_error, latency_ms, dropped_recently) = match snapshot {
                Some(snapshot) => (
                    snapshot.error,
                    snapshot.latency_ms,
                    snapshot.dropped_recently,
                ),
                None => (None, 0, false),
            };
            let tunnel = session
                .output
                .as_ref()
                .and_then(|output| output.tunnel.as_ref());
            let accept_failing = tunnel.is_some_and(|tunnel| tunnel.server.accept_failing());
            let tunnel_state = tunnel.map(|tunnel| tunnel.watch.state());
            (
                state,
                error,
                session.mode,
                session.translation,
                match &tunnel_state {
                    Some(TunnelState::Running { url, .. }) => Some(url.clone()),
                    _ => None,
                },
                tunnel.map_or(0, |tunnel| tunnel.server.listener_count()),
                output_error,
                latency_ms,
                tunnel_state,
                dropped_recently,
                accept_failing,
            )
        };
        // Silniki sprawdzamy poza blokadą stanu: wolna kontrola nie opóźnia Stop.
        // Kolejność wg wagi: martwy albo wznawiany tunel, błąd migawki, nieświeża awaria accept (bez
        // nowego nasłuchu mogła już nie opisywać bieżącego stanu), martwy silnik lokalny,
        // zaległość lokalnego tłumaczenia (przed `moved_stages`, żeby nie zasłonić
        // rekomendacji trybu online) i na końcu informacja o przeniesieniu na procesor.
        let warning = if state == "live" {
            let tunnel_down = match tunnel_state {
                Some(TunnelState::Dead) => Some(TUNNEL_DEAD),
                Some(TunnelState::Restarting) => Some(TUNNEL_RESTARTING),
                _ => None,
            };
            let address_changed = matches!(
                tunnel_state,
                Some(TunnelState::Running {
                    address_changed: true,
                    ..
                })
            );
            tunnel_down
                .map(str::to_string)
                .or(output_error)
                .or_else(|| accept_failing.then(|| TUNNEL_ACCEPT_FAILING.to_string()))
                .or_else(|| {
                    (translation == TranslationMode::MachineLocal)
                        .then(|| {
                            self.local_dead_engine_warning()
                                .or_else(|| {
                                    address_or_lag_warning(
                                        address_changed,
                                        local_lag_warning(latency_ms, dropped_recently),
                                    )
                                })
                                .or_else(|| self.local_moved_stages_warning())
                        })
                        .flatten()
                })
                .or_else(|| address_changed.then(|| TUNNEL_ADDRESS_CHANGED.to_string()))
        } else {
            None
        };
        BroadcastStatus {
            state: state.to_string(),
            mode,
            tunnel_url,
            listeners,
            error,
            warning,
        }
    }

    /// Link i kod QR parowania odbiornika dla trybu wybranego w oknie (ADR-0114).
    /// Adres tunelu istnieje tylko w trakcie transmisji w trybie Tunel.
    pub fn pairing(&self, mode: Distribution, app_url: Option<&str>) -> PairingDto {
        let tunnel_url = lock(&self.session)
            .output
            .as_ref()
            .and_then(|output| output.tunnel.as_ref())
            .and_then(|tunnel| match tunnel.watch.state() {
                TunnelState::Running { url, .. } => Some(url),
                _ => None,
            });
        let url = pairing_payload(mode, tunnel_url.as_deref(), app_url);
        let qr_svg = url.as_deref().and_then(|url| render_qr_svg(url).ok());
        PairingDto { url, qr_svg }
    }

    /// Zapisuje sekret; wartość nie jest nigdzie zwracana.
    pub fn set_secret(&self, key: &str, value: &str) -> Result<(), String> {
        if !is_allowed_secret_key(key) {
            return Err(format!("Nieznany klucz sekretu: {key}."));
        }
        self.secrets
            .set(key, &SecretString::new(value))
            .map_err(|error| error.to_string())
    }

    /// Czy sekret istnieje i nie jest pusty (nieznany klucz → `false`).
    pub fn has_secret(&self, key: &str) -> bool {
        if !is_allowed_secret_key(key) {
            return false;
        }
        matches!(
            self.secrets.get(key),
            Ok(Some(secret)) if !secret.is_empty()
        )
    }

    /// Czy wartość jest jednym z zapisanych, niepustych sekretów (bez jej ujawniania).
    pub fn matches_secret(&self, value: &str) -> bool {
        if value.is_empty() {
            return false;
        }
        ALLOWED_SECRET_KEYS.iter().any(|key| {
            matches!(
                self.secrets.get(key),
                Ok(Some(secret)) if !secret.is_empty() && secret.expose() == value
            )
        })
    }

    /// Usuwa sekret; brak klucza nie jest błędem.
    pub fn clear_secret(&self, key: &str) -> Result<(), String> {
        if !is_allowed_secret_key(key) {
            return Err(format!("Nieznany klucz sekretu: {key}."));
        }
        self.secrets.delete(key).map_err(|error| error.to_string())
    }

    /// Wartość sekretu do zbudowania silnika albo nagłówka (nigdy nie trafia do UI).
    fn secret_value(&self, key: &str) -> Option<String> {
        self.secrets
            .get(key)
            .ok()
            .flatten()
            .filter(|secret| !secret.is_empty())
            .map(|secret| secret.expose().to_string())
    }

    /// Rozpoczyna śledzenie pobierania modeli; `Err`, gdy już trwa albo trwa instalacja aktualizacji.
    pub fn begin_model_download(&self) -> Result<Arc<AtomicBool>, String> {
        // Ta sama bramka co instalacja: decyzja bez odstępu między sprawdzeniem a ustawieniem.
        let gate = lock(&self.install_gate);
        if *gate == InstallGate::Installing {
            return Err(UPDATE_INSTALLING_MODELS.to_string());
        }
        let mut state = lock(&self.model_download);
        if state.running {
            return Err("Pobieranie modeli już trwa.".to_string());
        }
        // Pobieranie zajmuje dysk i procesor, więc zepsułoby pomiar.
        self.cancel_computer_check();
        state.running = true;
        state.cancel = Arc::new(AtomicBool::new(false));
        Ok(Arc::clone(&state.cancel))
    }

    /// Czy pobieranie modeli trwa.
    pub fn is_downloading_models(&self) -> bool {
        lock(&self.model_download).running
    }

    /// Prosi wątek pobierania o zatrzymanie (po bieżącej porcji danych).
    ///
    /// Przerywa też pobieranie binarek silników: w oknie to ten sam przycisk „Anuluj”.
    pub fn cancel_model_download(&self) {
        self.cancel_engine_start();
        lock(&self.model_download)
            .cancel
            .store(true, Ordering::SeqCst);
    }

    /// Podgląd transmisji: poziom wejścia, ostatnie teksty i liczniki od startu.
    pub fn preview(&self) -> BroadcastPreview {
        let mut session = lock(&self.session);
        // Transmisja, która skończyła się sama, przechodzi w błąd także bez odpytywania o stan.
        self.reap_finished(&mut session);
        let snapshot = session
            .live
            .as_ref()
            .map(LiveBroadcast::snapshot)
            .unwrap_or_default();
        let (sent, failed) = session.cell.as_ref().map_or((0, 0), |cell| {
            (
                cell.sent.load(Ordering::Relaxed),
                cell.failed.load(Ordering::Relaxed),
            )
        });
        let rms_dbfs = (snapshot.input_rms > 0.0).then(|| 20.0 * snapshot.input_rms.log10());
        BroadcastPreview {
            mode: session.translation,
            source_text: snapshot.last_text.unwrap_or_default(),
            translated_text: snapshot.last_translation.unwrap_or_default(),
            latency_ms: snapshot.latency_ms,
            sent,
            failed,
            dropped: snapshot.dropped,
            rms_dbfs,
            level_ratio: rms_dbfs.map_or(0.0, level_to_ratio),
        }
    }

    /// Wstrzymuje albo wznawia tłumaczenie („Wycisz tłumaczenie (pieśń/cisza)”).
    ///
    /// Działająca transmisja (także w trakcie startu) zmienia pauzę od razu. Poza nimi
    /// wstrzymanie jest ignorowane — spóźniony klik nie wyciszy następnej transmisji.
    /// Wznowienie działa zawsze.
    pub fn set_translation_paused(&self, paused: bool) {
        let session = lock(&self.session);
        if paused
            && !matches!(
                session.state,
                BroadcastState::Live | BroadcastState::Connecting
            )
        {
            return;
        }
        if let Some(live) = session.live.as_ref() {
            live.set_paused(paused);
        }
        self.translation_paused.store(paused, Ordering::SeqCst);
    }

    /// Czy tłumaczenie jest wstrzymane.
    pub fn translation_paused(&self) -> bool {
        self.translation_paused.load(Ordering::Relaxed)
    }

    /// Współdzielona flaga pauzy (ta sama, którą czyta transmisja); używana w testach.
    #[cfg(test)]
    pub fn translation_pause_flag(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.translation_paused)
    }

    /// Uruchamia transmisję w wybranym trybie dystrybucji.
    ///
    /// Działa synchronicznie, więc okno woła ją z osobnego wątku. Najpierw sprawdzenie
    /// ustawień ([`start_problem`]), potem czekanie na poprzednie zamknięcie i test
    /// mikrofonu, potem wolne kroki poza blokadą. Każdy błąd cofa to, co już ruszyło.
    pub fn start(
        &self,
        mode: Distribution,
        cloudflared_bin: Option<&Path>,
        settings: &Settings,
    ) -> Result<BroadcastStatus, String> {
        let (_gate, cancel, _starting) = self.begin_start(mode, settings)?;
        self.open_session_log(mode, settings);
        let opened = match self.open_broadcast(mode, cloudflared_bin, settings, &cancel) {
            Ok(opened) => opened,
            Err(message) => {
                session_log::event("start_failed", json!({ "error": message }));
                session_log::stop();
                return Err(self.fail_start(&cancel, message));
            }
        };
        let mut session = lock(&self.session);
        let ours = session
            .cancel
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, &cancel));
        if !ours {
            // Zatrzymanie przyszło w trakcie otwierania: zamykamy w tle, a start kończy się błędem.
            // Ustawiona flaga przy naszym starcie znaczy, że potok zatrzymał się sam
            // (np. odłączone urządzenie): instalujemy transmisję, a status pokaże błąd.
            drop(session);
            let Opened { live, output, cell } = opened;
            output.retire.store(true, Ordering::SeqCst);
            live.request_stop();
            self.spawn_teardown(move || {
                live.stop();
                session_log::stop();
                drop(output);
                drop(cell);
            });
            return Err(START_CANCELLED.to_string());
        }
        session.state = BroadcastState::Live;
        session.live = Some(opened.live);
        session.output = Some(opened.output);
        session.cell = Some(opened.cell);
        drop(session);
        Ok(self.status())
    }

    /// Skąd zestaw OpenRouter bierze filtr szumu i dokąd go pobiera.
    pub fn set_models_dir(&self, dir: PathBuf) {
        *lock(&self.models_dir) = Some(dir);
    }

    /// Gdzie następna transmisja ma zapisać dziennik; `name` zaczyna się od daty.
    pub fn plan_session_log(&self, folder: PathBuf, name: String, app_version: String) {
        *lock(&self.log_plan) = Some((folder, name, app_version));
    }

    /// Zaczyna dziennik (ADR-0146). Poprzednia transmisja jest już zamknięta, więc nie
    /// skończy go za nas. Kłopot z plikiem nie blokuje mszy: zostaje sam podgląd kroków.
    fn open_session_log(&self, mode: Distribution, settings: &Settings) {
        let plan = lock(&self.log_plan).take();
        let version = plan.as_ref().map(|(_, _, version)| version.as_str());
        let header = log_header(version, mode, settings, self.engines_for_log());
        let (folder, name) = plan.as_ref().map_or((None, ""), |(folder, name, _)| {
            (Some(folder.as_path()), name)
        });
        let opened = session_log::start(folder, name, header);
        *lock(&self.log_error) = opened.err().map(|error| error.to_string());
    }

    /// Podział działających silników i przyczyna, gdy grafika zintegrowana nie ruszyła.
    fn engines_for_log(&self) -> (Option<Placement>, Option<String>) {
        lock(&self.local_engines)
            .as_ref()
            .map_or((None, None), |engines| {
                (engines.placement(), engines.integrated_error())
            })
    }

    /// Dlaczego dziennik ostatniej transmisji nie zapisuje się na dysk.
    pub fn log_error(&self) -> Option<String> {
        lock(&self.log_error).clone()
    }

    /// Dźwięk z odtwarzacza w oknie.
    pub fn player(&self) -> &Player {
        &self.player
    }

    /// Sprawdza start, zajmuje bramkę i stan „łączenie”, czeka na poprzednie zamknięcie
    /// i test mikrofonu. Zwrócone guard i token trzymają start do jego końca.
    fn begin_start(
        &self,
        mode: Distribution,
        settings: &Settings,
    ) -> Result<(GateGuard<'_>, Arc<AtomicBool>, TeardownToken), String> {
        let cancel = Arc::new(AtomicBool::new(false));
        let (guard, token) = {
            let mut gate = lock(&self.install_gate);
            if *gate == InstallGate::Installing {
                return Err(UPDATE_INSTALLING_START.to_string());
            }
            let mut session = lock(&self.session);
            if matches!(
                session.state,
                BroadcastState::Live | BroadcastState::Connecting
            ) {
                return Err(ALREADY_LIVE.to_string());
            }
            session.mode = mode;
            session.translation = settings.translation;
            if let Err(message) = start_problem(settings, mode, |key| self.has_secret(key)) {
                session.state = BroadcastState::Error(message.clone());
                return Err(message);
            }
            session.state = BroadcastState::Connecting;
            session.cancel = Some(Arc::clone(&cancel));
            *gate = InstallGate::Starting;
            (
                GateGuard {
                    controller: self,
                    state: InstallGate::Starting,
                },
                TeardownToken::new(Arc::clone(&self.teardowns)),
            )
        };
        // Poprzednie zamknięcie (i ten start, który liczy się jako jedna operacja) muszą
        // ustąpić, zanim urządzenie zostanie otwarte.
        let cleared = self
            .teardowns
            .wait_for(1, TEARDOWN_WAIT, || cancel.load(Ordering::SeqCst));
        if !cleared {
            return Err(self.fail_start(&cancel, TEARDOWN_TIMEOUT.to_string()));
        }
        self.release_audio_test();
        if settings.translation == TranslationMode::MachineLocal {
            self.claim_local_engines();
        }
        if !self.release_computer_check(&cancel) {
            return Err(self.fail_start(&cancel, CHECK_STILL_RUNNING.to_string()));
        }
        checkpoint(&cancel)?;
        Ok((guard, cancel, token))
    }

    /// Wolne kroki startu, poza blokadą stanu: urządzenie, silniki, wyjście i otwarcie wejścia.
    fn open_broadcast(
        &self,
        mode: Distribution,
        cloudflared_bin: Option<&Path>,
        settings: &Settings,
        cancel: &Arc<AtomicBool>,
    ) -> Result<Opened, String> {
        let factory = if settings.audio_source == AudioSource::File {
            let player = self.player.clone();
            Arc::new(move |_, _| Ok(player.source())) as SourceFactory
        } else {
            Arc::clone(&self.backends.source)
        };
        let device = if settings.audio_source == AudioSource::File {
            None
        } else {
            let devices = (self.backends.devices)();
            pick_input_device(
                settings.selected_device_id.as_deref(),
                settings.audio_source,
                &devices,
            )?
        };
        checkpoint(cancel)?;
        let (live_mode, stream_mode) = self.live_mode(settings)?;
        let denoiser = self.denoiser(settings, cancel)?;
        // Głos tłumacza idzie wprost do słuchacza, reszta do rozpoznawania mowy (ADR-0131).
        let rate = match live_mode {
            LiveMode::Voice(_) => OUTPUT_SAMPLE_RATE,
            LiveMode::Machine { .. } | LiveMode::Speech(_) => TARGET_SAMPLE_RATE,
        };
        checkpoint(cancel)?;
        let (sink, output) = self.build_output(
            mode,
            cloudflared_bin,
            settings,
            stream_mode,
            // Zatrzymanie transmisji wyłącza też wyjście i start tunelu.
            Arc::clone(cancel),
        )?;
        checkpoint(cancel)?;
        if settings.save_audio
            && let Err(error) = session_log::record_audio(rate)
        {
            session_log::event("audio_not_saved", json!({ "error": error.to_string() }));
        }
        let cell = Arc::new(OutputCell::default());
        cell.install(sink);
        let is_online = settings.translation == TranslationMode::MachineOnline;
        let live = LiveBroadcast::start_with_timeout(
            &self.slot,
            move || {
                let source = factory(device, rate)?;
                Ok(match denoiser {
                    Some(filter) => Box::new(DenoisedSource::new(source, filter)),
                    None if is_online => Box::new(LeveledSource::new(source)),
                    None => source,
                })
            },
            live_mode,
            OutputSwitch {
                cell: Arc::clone(&cell),
                current: None,
            },
            Arc::clone(&self.translation_paused),
            Arc::clone(cancel),
            self.backends.source_open_timeout,
        )?;
        Ok(Opened { live, output, cell })
    }

    /// Błąd startu zostaje w stanie `error`, o ile start nie został przerwany przez zatrzymanie.
    fn fail_start(&self, cancel: &Arc<AtomicBool>, message: String) -> String {
        let mut session = lock(&self.session);
        let ours = session
            .cancel
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, cancel));
        // Stop czyści `session.cancel`, więc `!ours` wystarcza. Ustawiona flaga przy naszym
        // starcie znaczy, że potok zatrzymał się sam (np. mikrofon nie odpowiedział) i taki
        // błąd pokazujemy, zamiast udawać anulowanie.
        if !ours {
            return START_CANCELLED.to_string();
        }
        session.cancel = None;
        session.state = BroadcastState::Error(message.clone());
        self.translation_paused.store(false, Ordering::SeqCst);
        message
    }

    /// Zatrzymuje transmisję albo przerywa jej start. Wraca od razu; zamykanie idzie w tle.
    pub fn stop(&self) -> BroadcastStatus {
        // Trwający start silników ma zostać przerwany razem z transmisją.
        self.cancel_engine_start();
        self.cancel_computer_check();
        {
            let mut session = lock(&self.session);
            self.close_in_background(&mut session);
            session.state = BroadcastState::Stopped;
        }
        self.translation_paused.store(false, Ordering::SeqCst);
        self.status()
    }

    /// Flaga anulowania dla rozpoczynanego startu silników (patrz
    /// [`Self::install_local_engines`]). Trzeba ją pobrać przed pierwszym wolnym krokiem.
    pub(crate) fn engine_start_cancel(&self) -> Arc<AtomicBool> {
        Arc::clone(&lock(&self.engine_cancel))
    }

    /// Przerywa trwające starty silników (pobieranie binarek, ładowanie modeli).
    fn cancel_engine_start(&self) {
        let mut cancel = lock(&self.engine_cancel);
        cancel.store(true, Ordering::SeqCst);
        *cancel = Arc::new(AtomicBool::new(false));
    }

    /// Czeka na koniec zamykania poprzedniej transmisji przed pomiarem pamięci i startem
    /// silników lokalnych (issue #928). „Stop” przerywa czekanie przez `cancel`.
    pub(crate) fn wait_for_teardowns(&self, cancel: &AtomicBool) -> Result<(), String> {
        self.wait_for_teardowns_within(cancel, TEARDOWN_WAIT)
    }

    fn wait_for_teardowns_within(
        &self,
        cancel: &AtomicBool,
        timeout: Duration,
    ) -> Result<(), String> {
        let cleared = self
            .teardowns
            .wait_for(0, timeout, || cancel.load(Ordering::SeqCst));
        if cancel.load(Ordering::SeqCst) {
            return Err(ENGINE_START_CANCELLED.to_string());
        }
        if !cleared {
            return Err(TEARDOWN_TIMEOUT.to_string());
        }
        Ok(())
    }

    /// Zatrzymuje wszystko przed wyjściem z aplikacji: transmisję (do 5 s) i start silników.
    ///
    /// Procesy silników w trakcie startu należą do wątku roboczego, a wyjście z aplikacji
    /// nie uruchamia `Drop`. Czekamy więc, aż anulowany start je zatrzyma.
    pub fn shutdown(&self) {
        let deadline = Instant::now() + SHUTDOWN_WAIT;
        let _ = self.stop();
        self.cancel_engine_start();
        let remaining = deadline.saturating_duration_since(Instant::now());
        let _ = self.teardowns.wait_for(0, remaining, || false);
        while matches!(
            self.engine_start.try_lock(),
            Err(std::sync::TryLockError::WouldBlock)
        ) && Instant::now() < deadline
        {
            std::thread::sleep(Duration::from_millis(20));
        }
        // macOS nie ma child_guarda: silniki trzeba zatrzymać jawnie przed wyjściem.
        self.stop_local_engines();
    }

    /// Odmawia uruchamiania silników lokalnych, gdy trwa instalacja aktualizacji.
    pub(crate) fn ensure_engines_allowed(&self) -> Result<(), String> {
        let gate = lock(&self.install_gate);
        if *gate == InstallGate::Installing {
            return Err(UPDATE_INSTALLING_ENGINES.to_string());
        }
        Ok(())
    }

    /// Zajmuje bramkę instalacji aktualizacji; zwrócony guard zwalnia ją także po błędzie.
    ///
    /// Odrzuca instalację podczas transmisji, uruchamiania transmisji, pobierania modeli
    /// i drugiej instalacji. Kolejność blokad: bramka → modele → transmisja.
    pub(crate) fn begin_install(&self) -> Result<GateGuard<'_>, String> {
        let mut gate = lock(&self.install_gate);
        match *gate {
            InstallGate::Installing => {
                return Err("Instalacja aktualizacji już trwa.".to_string());
            }
            InstallGate::Starting => {
                return Err(
                    "Nie można zainstalować aktualizacji podczas uruchamiania transmisji."
                        .to_string(),
                );
            }
            InstallGate::Idle => {}
        }
        if self.computer_check_running() {
            return Err(CHECK_BLOCKS_INSTALL.to_string());
        }
        let downloading_models = self.is_downloading_models();
        let is_live = self.is_live();
        if let Some(reason) = updater::install_block_reason(is_live, downloading_models) {
            return Err(reason.to_string());
        }
        *gate = InstallGate::Installing;
        Ok(GateGuard {
            controller: self,
            state: InstallGate::Installing,
        })
    }

    /// Przechowuje uchwyt uruchomionych silników lokalnych (jeden zestaw naraz).
    ///
    /// Start trwa długo (pobieranie, ładowanie modeli). Jeśli w tym czasie użytkownik
    /// wyszedł z trybu lokalnego, `cancel` jest ustawione i silniki są zatrzymywane.
    pub(crate) fn install_local_engines(
        &self,
        engines: LocalEngines,
        cancel: &AtomicBool,
    ) -> Result<(), String> {
        let mut slot = lock(&self.local_engines);
        if cancel.load(Ordering::SeqCst) {
            return Err(ENGINE_START_CANCELLED.to_string());
        }
        if slot.is_some() {
            return Err("Silniki lokalne już działają.".to_string());
        }
        *slot = Some(engines);
        Ok(())
    }

    /// Czy silniki lokalne działają. Zestaw z martwym procesem jest zatrzymywany w całości,
    /// żeby następny start uruchomił go od nowa.
    pub(crate) fn local_engines_running(&self) -> bool {
        let mut slot = lock(&self.local_engines);
        let running = slot.as_mut().is_some_and(|engines| engines.all_running());
        if !running {
            *slot = None;
        }
        running
    }

    /// Co jest wczytane: silniki jako procesy oraz modele, które w trakcie transmisji liczy
    /// sam program (filtr szumu i głos na procesorze).
    pub(crate) fn loaded_models(&self) -> LoadedModels {
        let live = self.local_broadcast_active();
        // Silniki wchodzą na listę dopiero wszystkie razem, po wczytaniu ostatniego.
        let loading = matches!(
            self.engine_start.try_lock(),
            Err(std::sync::TryLockError::WouldBlock)
        );
        let slot = lock(&self.local_engines);
        let Some(engines) = slot.as_ref() else {
            return LoadedModels {
                loading,
                ..LoadedModels::default()
            };
        };
        let in_app = |name, model: Option<String>| EngineUsage {
            name,
            model,
            on_gpu: false,
            usage: None,
            in_app: true,
        };
        let mut own = Vec::new();
        if live {
            if engines.placement().is_some_and(|now| !now.tts_on_gpu) {
                own.push(in_app("tts", Some("Supertonic".to_string())));
            }
            let file = engines.denoiser().and_then(Path::file_name);
            own.extend(file.map(|file| in_app("denoiser", Some(file.to_string_lossy().into()))));
        }
        LoadedModels {
            engines: engines.loaded(),
            in_app: own,
            loading: false,
        }
    }

    /// Podział działających silników między kartę i procesor; `None`, gdy nie działają.
    pub(crate) fn local_placement(&self) -> Option<Placement> {
        lock(&self.local_engines)
            .as_ref()
            .and_then(LocalEngines::placement)
    }

    /// Wyjście z trybu lokalnego w oknie. Trwająca transmisja korzystająca z silników
    /// lokalnych musi je zatrzymać dopiero po swoim końcu.
    pub(crate) fn leave_local_mode(&self) {
        self.cancel_computer_check();
        if !self.local_broadcast_active() {
            self.stop_local_engines();
        }
    }

    /// Czy trwa transmisja korzystająca z silników lokalnych.
    fn local_broadcast_active(&self) -> bool {
        let session = lock(&self.session);
        matches!(
            session.state,
            BroadcastState::Live | BroadcastState::Connecting
        ) && session.translation == TranslationMode::MachineLocal
    }

    /// Czy start silników jest zbędny. W trakcie transmisji zestaw zostaje nawet z martwym
    /// procesem: adaptery same go wznawiają, a nowy zestaw miałby inne porty.
    pub(crate) fn local_engines_ready(&self) -> bool {
        self.local_broadcast_active() || self.local_engines_running()
    }

    /// Zatrzymuje silniki lokalne; brak silników nie jest błędem.
    pub(crate) fn stop_local_engines(&self) {
        let mut slot = lock(&self.local_engines);
        self.cancel_engine_start();
        if let Some(mut engines) = slot.take() {
            engines.stop();
        }
    }

    /// Informacja o silniku lokalnym, który przestał działać i wznowi się sam.
    fn local_dead_engine_warning(&self) -> Option<String> {
        let slot = lock(&self.local_engines);
        let engines = slot.as_ref()?;
        let restarts = |role: &str| {
            format!("Silnik {role} przestał działać. Uruchomi się sam przy następnej wypowiedzi.")
        };
        match engines.dead_engine() {
            Some("stt") => Some(restarts("rozpoznawania mowy")),
            Some("mt") => Some(restarts("tłumaczenia")),
            // Martwy głos z karty zgłasza `moved_stages`, gdy zapas już mówi.
            _ => None,
        }
    }

    /// Informacja o etapach przeniesionych na procesor po awarii na karcie (ADR-0134).
    fn local_moved_stages_warning(&self) -> Option<String> {
        let slot = lock(&self.local_engines);
        let engines = slot.as_ref()?;
        let moved = engines.moved_stages();
        (!moved.is_empty()).then(|| {
            format!(
                "Po awarii na karcie procesor liczy teraz: {}. Opóźnienie może być większe.",
                moved.join(", ")
            )
        })
    }

    /// Informacja o silniku lokalnym, który padł albo po awarii pracuje na procesorze.
    ///
    /// Rozpoznawanie i tłumaczenie wznawia ich adapter przy następnej wypowiedzi, a głos
    /// ma zapas na procesorze (ADR-0134), więc transmisji nie trzeba zatrzymywać.
    #[cfg(test)]
    fn local_engine_warning(&self) -> Option<String> {
        self.local_dead_engine_warning()
            .or_else(|| self.local_moved_stages_warning())
    }

    /// Zmienia tryb dystrybucji. Bez transmisji tylko zapamiętuje tryb; w trakcie transmisji
    /// podmienia wyjście (i tunel), a silniki lokalne zostają uruchomione.
    ///
    /// Przed zbudowaniem nowego wyjścia sprawdza ustawienia ([`start_problem`]) i przy
    /// błędzie zostawia działające wyjście bez zmian. Ten sam tryb w trakcie transmisji
    /// nic nie zmienia.
    pub fn switch_distribution(
        &self,
        mode: Distribution,
        settings: &Settings,
    ) -> Result<BroadcastStatus, String> {
        let retire = Arc::new(AtomicBool::new(false));
        let (cell, translation, _switch) = {
            let mut session = lock(&self.session);
            if session.state == BroadcastState::Connecting {
                return Err(
                    "Transmisja się uruchamia. Zmień tryb, gdy zacznie nadawać.".to_string()
                );
            }
            if session.state == BroadcastState::Live && session.mode == mode {
                drop(session);
                return Ok(self.status());
            }
            let cell = match (session.state == BroadcastState::Live, session.cell.clone()) {
                (true, Some(cell)) => cell,
                _ => {
                    session.mode = mode;
                    drop(session);
                    return Ok(self.status());
                }
            };
            start_problem(settings, mode, |key| self.has_secret(key))?;
            // Nowe wyjście powstaje poza blokadą: Stop musi je anulować (pending_retires)
            // i doczekać się końca (token w liczniku zamknięć).
            session.pending_retires.push(Arc::clone(&retire));
            (
                cell,
                session.translation,
                TeardownToken::new(Arc::clone(&self.teardowns)),
            )
        };
        let stream_mode = if translation == TranslationMode::Voice {
            StreamMode::Voice
        } else {
            StreamMode::Machine
        };
        let built = self.build_output(mode, None, settings, stream_mode, Arc::clone(&retire));
        let mut session = lock(&self.session);
        session
            .pending_retires
            .retain(|pending| !Arc::ptr_eq(pending, &retire));
        let (sink, output) = built?;
        let same_broadcast = session.state == BroadcastState::Live
            && session
                .cell
                .as_ref()
                .is_some_and(|current| Arc::ptr_eq(current, &cell));
        if !same_broadcast {
            drop(session);
            retire.store(true, Ordering::SeqCst);
            self.spawn_teardown(move || {
                drop(sink);
                drop(output);
            });
            return Err("Transmisja zakończyła się, zanim zmieniono tryb.".to_string());
        }
        if let Some(old) = session.output.replace(output) {
            old.retire.store(true, Ordering::SeqCst);
            self.spawn_teardown(move || drop(old));
        }
        session.mode = mode;
        cell.install(sink);
        drop(session);
        Ok(self.status())
    }

    /// Ustawia tryb wejścia transmisji: głos tłumacza albo silniki maszynowe z językami.
    fn live_mode(&self, settings: &Settings) -> Result<(LiveMode, StreamMode), String> {
        if settings.translation == TranslationMode::Voice {
            return Ok((LiveMode::Voice(VoiceConfig::default()), StreamMode::Voice));
        }
        let online = settings.translation == TranslationMode::MachineOnline;
        let services = online && self.backends.engines.is_none();
        if services
            && let Some(create) = online_stages::build_speech_translator(
                &settings.online,
                |key| self.secret_value(key),
                &self.backends.endpoints,
            )?
        {
            return Ok((LiveMode::Speech(create), StreamMode::Machine));
        }
        let engines = self.machine_engines(settings)?;
        let streaming = if services {
            online_stages::build_streaming_stt(
                &settings.online,
                |key| self.secret_value(key),
                &self.backends.endpoints,
            )
        } else {
            None
        };
        let languages = Languages {
            source: settings.online.source_lang.clone(),
            target: settings.online.target_lang.clone(),
        };
        Ok((
            LiveMode::Machine {
                engines,
                languages,
                streaming,
            },
            StreamMode::Machine,
        ))
    }

    /// Silniki maszynowe: online z kluczami z magazynu, lokalne z działających silników.
    fn machine_engines(&self, settings: &Settings) -> Result<Engines, String> {
        let local = settings.translation == TranslationMode::MachineLocal;
        if local && !self.local_engines_running() {
            return Err(LOCAL_ENGINES_NOT_RUNNING.to_string());
        }
        if let Some(make) = &self.backends.engines {
            return make();
        }
        if local {
            self.local_adapters()
        } else {
            online_stages::build_engines(
                &settings.online,
                |key| self.secret_value(key),
                &self.backends.endpoints,
            )
        }
    }

    /// Filtr szumu trybu lokalnego (ADR-0130) i zestawu OpenRouter (ADR-0164); inne tryby
    /// dostają dźwięk bez zmian. Zestaw OpenRouter rusza też bez filtra.
    fn denoiser(
        &self,
        settings: &Settings,
        cancel: &AtomicBool,
    ) -> Result<Option<Denoiser>, String> {
        if settings.translation == TranslationMode::MachineOnline
            && settings.online.preset == OnlinePreset::OpenRouter
        {
            let dir = lock(&self.models_dir).clone();
            let loaded = dir
                .ok_or_else(|| "nieznany katalog modeli".to_string())
                .and_then(|dir| {
                    // Trwające pobieranie modeli pisze do tego samego pliku: wtedy tylko dysk.
                    if self.begin_model_download().is_err() {
                        return (self.backends.filter)(&dir, &AtomicBool::new(true));
                    }
                    let filter = (self.backends.filter)(&dir, cancel);
                    lock(&self.model_download).running = false;
                    filter
                });
            return Ok(loaded
                .inspect_err(|error| {
                    session_log::event("noise_filter_missing", json!({ "error": error }));
                })
                .ok());
        }
        if settings.translation != TranslationMode::MachineLocal {
            return Ok(None);
        }
        let path = lock(&self.local_engines)
            .as_ref()
            .and_then(|engines| engines.denoiser().map(Path::to_path_buf));
        path.map(|path| Denoiser::load(&path)).transpose()
    }

    /// Adaptery działających silników lokalnych: serwery HTTP i głos liczony na procesorze.
    fn local_adapters(&self) -> Result<Engines, String> {
        let slot = lock(&self.local_engines);
        let engines = slot
            .as_ref()
            .ok_or_else(|| LOCAL_ENGINES_NOT_RUNNING.to_string())?;
        let engine = |name: &str| {
            engines
                .engine(name)
                .cloned()
                .ok_or_else(|| LOCAL_ENGINES_NOT_RUNNING.to_string())
        };
        let translator_model = MODELS
            .iter()
            .find(|model| model.key == "mt")
            .map_or("mt", |model| model.file);
        let voice_dir = engines.cpu_voice().map(Path::to_path_buf);
        let load_voice = move || -> Result<Box<dyn Tts + Send>, String> {
            let dir = voice_dir.as_ref().ok_or("Brak głosu na procesor.")?;
            Ok(Box::new(Supertonic::load(dir)?))
        };
        let tts: Box<dyn Tts + Send> = match engines.endpoint("tts") {
            Some(config) => Box::new(BackupVoice::new(
                Box::new(CodecTtsServer::new(config.clone())),
                Box::new(load_voice),
                engines.voice_moved(),
            )),
            None => load_voice()?,
        };
        Ok(Engines {
            mode: Mode::Local,
            stt: Box::new(WhisperServerStt::reviving(engine("stt")?)),
            translator: Box::new(LlamaServerTranslator::reviving(
                engine("mt")?,
                translator_model,
            )),
            tts,
        })
    }

    /// Wyjście transmisji: serwer nadawczy (ServerSink) albo tunel z lokalnym serwerem strumienia.
    fn build_output(
        &self,
        mode: Distribution,
        cloudflared_bin: Option<&Path>,
        settings: &Settings,
        stream_mode: StreamMode,
        retire: Arc<AtomicBool>,
    ) -> Result<(Box<dyn Sink + Send>, Output), String> {
        match mode {
            Distribution::Server => {
                let addr = validate_server_url(settings.server_url.as_deref().unwrap_or(""))?;
                let token =
                    SecretString::new(self.secret_value(BROADCASTER_TOKEN).unwrap_or_default());
                let config = ServerSinkConfig {
                    addr,
                    path: SERVER_MOUNT_PATH.to_string(),
                    content_type: "audio/mpeg".to_string(),
                    mode: stream_mode,
                    timeout: SERVER_TIMEOUT,
                    max_reconnects: SERVER_MAX_RECONNECTS,
                };
                let encoder = (self.backends.encoder)()?;
                let sink = ServerSink::new(config, token, BoxedEncoder(encoder))
                    .with_cancel(Arc::clone(&retire));
                Ok((
                    Box::new(sink),
                    Output {
                        retire,
                        tunnel: None,
                    },
                ))
            }
            Distribution::Tunnel => {
                let server = Arc::new(
                    TunnelServer::start(&generate_session_token(), TUNNEL_MAX_LISTENERS).map_err(
                        |error| format!("Nie udało się uruchomić serwera strumienia: {error}"),
                    )?,
                );
                let local_url = format!("http://{}", server.addr());
                let process = (self.backends.tunnel)(cloudflared_bin, &local_url, &retire)?;
                let encoder = (self.backends.encoder)()?;
                let watch = TunnelWatch::start(
                    process,
                    Restarter {
                        starter: Arc::clone(&self.backends.tunnel),
                        explicit: cloudflared_bin.map(Path::to_path_buf),
                        local_url,
                        path: server.path().to_string(),
                        retry: self.backends.tunnel_retry.clone(),
                    },
                )
                .map_err(|error| format!("Nie udało się uruchomić nadzoru tunelu: {error}"))?;
                let sink = TunnelOutput {
                    server: Arc::clone(&server),
                    encoder: BoxedEncoder(encoder),
                };
                Ok((
                    Box::new(sink),
                    Output {
                        retire,
                        tunnel: Some(TunnelParts { server, watch }),
                    },
                ))
            }
        }
    }

    /// Odłącza bieżącą transmisję od sesji i zamyka ją w tle; wraca od razu.
    fn close_in_background(&self, session: &mut Session) {
        if let Some(cancel) = session.cancel.take() {
            cancel.store(true, Ordering::SeqCst);
        }
        // Zmiana trybu buduje wyjście poza blokadą: Stop musi przerwać też ten start.
        for pending in session.pending_retires.drain(..) {
            pending.store(true, Ordering::SeqCst);
        }
        let live = session.live.take();
        let output = session.output.take();
        let cell = session.cell.take();
        if live.is_none() && output.is_none() {
            return;
        }
        if let Some(output) = &output {
            output.retire.store(true, Ordering::SeqCst);
        }
        if let Some(live) = &live {
            live.request_stop();
        }
        // ui/main.js obiecuje, że Stop zwalnia też silniki lokalne. Zdejmujemy je
        // z gniazda od razu (żeby nowy start nie dostał starych), a zatrzymujemy w tle.
        let engines = lock(&self.local_engines).take();
        self.spawn_teardown(move || {
            // Najpierw procesy i tunel: join wątku audio może czekać na zablokowaną
            // wysyłkę do SERVER_TIMEOUT, a Stop ma zwolnić silniki i tunel od razu.
            if let Some(mut engines) = engines {
                engines.stop();
            }
            drop(output);
            drop(cell);
            if let Some(live) = live {
                live.stop();
            }
            session_log::stop();
        });
    }

    /// Transmisja, która skończyła się sama (np. odłączone urządzenie), przechodzi w błąd
    /// i zwalnia zasoby w tle, bez czekania na zatrzymanie od okna.
    fn reap_finished(&self, session: &mut Session) {
        let Some(live) = session.live.as_ref() else {
            return;
        };
        let snapshot = live.snapshot();
        if !snapshot.finished {
            return;
        }
        let message = snapshot
            .error
            .unwrap_or_else(|| "Transmisja zakończyła się nieoczekiwanie.".to_string());
        session_log::event("broadcast_ended", json!({ "error": message }));
        session.state = BroadcastState::Error(message);
        // Okno zdejmuje pauzę przy każdym końcu transmisji. Zostawiona tutaj dałaby po
        // ponowieniu „Na żywo” z ciszą i bez śladu w oknie.
        self.translation_paused.store(false, Ordering::SeqCst);
        self.close_in_background(session);
    }

    /// Zamknięcie (joiny, procesy, serwery) w tle. Licznik operacji pozwala następnemu
    /// startowi poczekać na nie.
    fn spawn_teardown(&self, work: impl FnOnce() + Send + 'static) {
        let token = TeardownToken::new(Arc::clone(&self.teardowns));
        // Gdy wątku nie da się uruchomić, `work` i token są zwalniane od razu: obiekty
        // zamykają się przez `Drop`, a licznik wraca do zera.
        let _ = std::thread::Builder::new()
            .name("broadcast-teardown".to_string())
            .spawn(move || {
                let _token = token;
                work();
            });
    }
}

impl Drop for BroadcastController {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

/// Przerywa start, gdy zatrzymanie już go anulowało.
fn checkpoint(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::SeqCst) {
        Err(START_CANCELLED.to_string())
    } else {
        Ok(())
    }
}

/// Blokada z odzyskiem po zatruciu: panika w jednym wątku nie wyłącza już stanu.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Oddaje obiekt (np. stary proces) do zwolnienia w osobnym wątku, żeby nie blokować.
fn drop_in_background<T: Send + 'static>(value: T) {
    let _ = std::thread::Builder::new()
        .name("broadcast-drop".to_string())
        .spawn(move || drop(value));
}
