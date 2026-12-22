//! Okno i ustawienia aplikacji nadawcy (ADR-0109).
//!
//! Ustawienia są walidowane enumami i zapisywane w katalogu konfiguracji systemu;
//! potok transmisji jest w bibliotece `apps/broadcaster`.

use broadcaster::capture::{
    AudioDeviceKind, CpalCapture, TEST_RECORDING_SAMPLES, TestRecorder, list_input_devices,
    rms_level,
};
use broadcaster::cloudflared::Cloudflared;
use broadcaster::distribution::{Distribution as CoreDistribution, DistributionMode};
use broadcaster::local_adapters::{
    EngineModels, EnginePaths, GpuStatus, LocalEngines, hide_console,
};
use broadcaster::models::{
    DownloadError, EngineSpec, MODELS, Progress, Sources, download_model, engine_spec,
    ensure_engine,
};
use broadcaster::mp3_sidecar::generate_session_token;
use broadcaster::pipeline::{Stats, Step};
use broadcaster::server_sink::{
    DEFAULT_KEYRING_SERVICE, MemorySecretStore, OsSecretStore, SecretStore, SecretString,
};
use broadcaster::session::BroadcastGuard;
use broadcaster::sink::{IcecastAddress, SinkError};
use broadcaster::tunnel::TunnelServer;
use broadcaster::voice::{Level, VoiceStats};
use online_stages::OnlineStages;
use qrcode::QrCode;
use qrcode::render::svg;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

pub mod online_stages;
mod updater;

/// Klucz tokenu nadawcy w magazynie sekretów.
const BROADCASTER_TOKEN: &str = "broadcaster_token";

/// Klucze sekretów, które wolno zapisywać w magazynie.
///
/// Wartości nigdy nie trafiają do UI, `settings.json` ani logów.
pub const ALLOWED_SECRET_KEYS: &[&str] = &[
    "broadcaster_token",
    "soniox_api_key",
    "openrouter_api_key",
    "workers_ai_api_key",
    "inworld_api_key",
    "google_cloud_api_key",
    "gemini_api_key",
];

/// Czas testu mikrofonu w sekundach.
pub const AUDIO_TEST_DURATION_S: f32 = 10.0;

/// Czy klucz sekretu jest dozwolony.
pub fn is_allowed_secret_key(key: &str) -> bool {
    ALLOWED_SECRET_KEYS.contains(&key)
}

/// Wejście dźwięku wybierane w GUI.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AudioSource {
    Microphone,
    Usb,
    Jack,
}

/// Sposób tłumaczenia: głos tłumacza albo potok maszynowy (ADR-0107).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TranslationMode {
    Voice,
    MachineLocal,
    MachineOnline,
}

/// Tryb dystrybucji strumienia (ADR-0109).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Distribution {
    Server,
    Tunnel,
}

/// Ustawienia aplikacji zapisywane między uruchomieniami.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Settings {
    pub audio_source: AudioSource,
    pub translation: TranslationMode,
    pub distribution: Distribution,
    /// Identyfikator wybranego urządzenia wejściowego (nazwa systemowa).
    #[serde(default)]
    pub selected_device_id: Option<String>,
    /// Etapy trybu online: provider STT, MT i TTS (bez kluczy API).
    #[serde(default)]
    pub online: OnlineStages,
    /// Adres aplikacji pielgrzyma (`https://…`) dla linku parowania (ADR-0114).
    #[serde(default)]
    pub app_url: Option<String>,
    /// Adres serwera nadawczego ingest (`https://…`) dla trybu Serwer (ADR-0115).
    #[serde(default)]
    pub server_url: Option<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            audio_source: AudioSource::Microphone,
            translation: TranslationMode::MachineOnline,
            distribution: Distribution::Server,
            selected_device_id: None,
            online: OnlineStages::default(),
            app_url: None,
            server_url: None,
        }
    }
}

/// Plik ustawień; brak pliku albo uszkodzona treść daje wartości domyślne.
#[derive(Debug, Clone)]
pub struct SettingsStore {
    path: PathBuf,
}

impl SettingsStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn load(&self) -> Settings {
        fs::read_to_string(&self.path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, settings: &Settings) -> std::io::Result<()> {
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir)?;
        }
        let mut text = serde_json::to_string_pretty(settings).map_err(std::io::Error::other)?;
        text.push('\n');
        fs::write(&self.path, text)
    }
}

/// Sprawdza adres serwera nadawczego ingest (ADR-0115): `https://…`, wyjątkowo
/// `http://localhost`/`127.0.0.1` do testów. Zwraca przyciętą wartość bez końcowego `/`.
pub fn validate_server_url(value: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err("Podaj adres serwera nadawczego (https://…).".to_string());
    }
    IcecastAddress::parse(trimmed).map_err(|error| match error {
        SinkError::Io(message) => message,
        other => other.to_string(),
    })?;
    Ok(trimmed.trim_end_matches('/').to_string())
}

/// Sprawdza adres serwera przed zapisem ustawień. W trybie Tunel adres nie jest używany,
/// więc niedokończony wpis nie blokuje zapisu pozostałych pól; start trybu Serwer
/// i tak sprawdza go ponownie.
fn with_checked_server_url(mut settings: Settings) -> Result<Settings, String> {
    let server_url = settings
        .server_url
        .clone()
        .filter(|url| !url.trim().is_empty());
    if let Some(url) = server_url {
        match validate_server_url(&url) {
            Ok(url) => settings.server_url = Some(url),
            Err(error) if settings.distribution == Distribution::Server => return Err(error),
            Err(_) => {}
        }
    }
    Ok(settings)
}

/// Ustawienia przygotowane do zapisu: sprawdzony adres serwera i oczyszczone etapy online.
///
/// Pola nieużywane przez wybrany tryb tłumaczenia i usługi nie blokują zapisu
/// (patrz [`OnlineStages::prepare_for_save`]).
fn settings_for_save(settings: Settings) -> Result<Settings, String> {
    let mut settings = with_checked_server_url(settings)?;
    let online = settings.translation == TranslationMode::MachineOnline;
    settings.online = settings.online.prepare_for_save(online)?;
    Ok(settings)
}

/// Komunikat o adresie równym zapisanemu sekretowi (bez powtarzania wartości).
const ADDRESS_IS_SECRET: &str = "Adres nie może być kluczem API ani tokenem zapisanym w aplikacji.";

/// Ustawienia sprawdzone do zapisu: to samo co [`settings_for_save`] oraz brak sekretów
/// w pliku ustawień.
///
/// Adres (serwera albo aplikacji pielgrzyma) równy sekretowi odrzuca się w każdym trybie,
/// także gdy pole nie jest używane. Głosy i konto: używane blokują zapis, nieużywane są
/// czyszczone (patrz [`OnlineStages::without_stored_secrets`]). `is_secret` porównuje
/// wartość z magazynem sekretów.
fn checked_settings(
    settings: Settings,
    is_secret: impl Fn(&str) -> bool,
) -> Result<Settings, String> {
    // Przed walidacją formatu: błąd adresu mógłby powtórzyć wpisaną wartość.
    let addresses = [settings.server_url.as_deref(), settings.app_url.as_deref()];
    if addresses
        .into_iter()
        .flatten()
        .any(|address| is_secret(address.trim()))
    {
        return Err(ADDRESS_IS_SECRET.to_string());
    }
    let mut settings = settings_for_save(settings)?;
    let online = settings.translation == TranslationMode::MachineOnline;
    settings.online = settings.online.without_stored_secrets(online, is_secret)?;
    Ok(settings)
}

/// Czy start transmisji w tym trybie dystrybucji może ruszyć z tymi ustawieniami.
///
/// Jedno miejsce tych kontroli: [`BroadcastController::start`] (czyli `start_broadcast`)
/// i komenda `check_start` używają go tak samo. Nie zajmuje gniazda i nie zmienia stanu,
/// więc okno może go wywołać przed zatrzymaniem działającej transmisji.
fn start_problem(
    settings: &Settings,
    mode: Distribution,
    has_secret: impl Fn(&str) -> bool,
) -> Result<(), String> {
    if settings.translation == TranslationMode::MachineOnline {
        online_stages::validate(&settings.online, &has_secret)?;
    }
    if mode == Distribution::Server {
        if !has_secret(BROADCASTER_TOKEN) {
            return Err("Wpisz i zapisz token nadawcy przed startem trybu Serwer.".to_string());
        }
        match settings
            .server_url
            .as_deref()
            .filter(|url| !url.trim().is_empty())
        {
            Some(url) => {
                validate_server_url(url)?;
            }
            None => {
                return Err(
                    "Podaj adres serwera nadawczego (https://…) przed startem trybu Serwer."
                        .to_string(),
                );
            }
        }
    }
    Ok(())
}

/// Stan transmisji widoczny w UI.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BroadcastState {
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
    pub error: Option<String>,
}

/// Podgląd transmisji dla UI: ostatnia wypowiedź i liczniki od startu (bez sekretów).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BroadcastPreview {
    pub mode: TranslationMode,
    pub seq: u64,
    pub source_text: String,
    pub translated_text: String,
    pub latency_ms: u64,
    pub stt_ms: u64,
    pub mt_ms: u64,
    pub tts_ms: u64,
    pub sent: u64,
    pub dropped: u64,
    pub failed: u64,
    pub sink_errors: u64,
    pub queued: usize,
    pub rms_dbfs: Option<f32>,
    pub peak_dbfs: Option<f32>,
    pub level_ratio: f32,
}

impl BroadcastPreview {
    /// Pusty podgląd w danym trybie tłumaczenia.
    pub fn empty(mode: TranslationMode) -> Self {
        Self {
            mode,
            seq: 0,
            source_text: String::new(),
            translated_text: String::new(),
            latency_ms: 0,
            stt_ms: 0,
            mt_ms: 0,
            tts_ms: 0,
            sent: 0,
            dropped: 0,
            failed: 0,
            sink_errors: 0,
            queued: 0,
            rms_dbfs: None,
            peak_dbfs: None,
            level_ratio: 0.0,
        }
    }
}

/// dBFS na wskaźnik 0–1; cisza i wartości nieliczbowe dają 0.
pub fn level_to_ratio(dbfs: f32) -> f32 {
    if dbfs.is_nan() || dbfs == f32::NEG_INFINITY {
        return 0.0;
    }
    ((dbfs + 60.0) / 60.0).clamp(0.0, 1.0)
}

/// Podgląd po obsłudze jednej pozycji kolejki.
pub fn preview_from_step(
    mode: TranslationMode,
    step: &Step,
    stats: Stats,
    queued: usize,
    current: &BroadcastPreview,
) -> BroadcastPreview {
    let mut next = current.clone();
    next.mode = mode;
    next.sent = stats.sent;
    next.dropped = stats.dropped;
    next.failed = stats.failed;
    next.sink_errors = stats.sink_errors;
    next.queued = queued;
    if let Step::Sent(utterance) = step {
        next.seq = utterance.seq;
        next.source_text = utterance.source_text.clone();
        next.translated_text = utterance.translated_text.clone();
        next.latency_ms = utterance.latency.as_millis() as u64;
        next.stt_ms = utterance.stt_time.as_millis() as u64;
        next.mt_ms = utterance.mt_time.as_millis() as u64;
        next.tts_ms = utterance.tts_time.as_millis() as u64;
    }
    next
}

/// Podgląd poziomu wejścia w trybie głosu tłumacza.
pub fn preview_from_voice_level(
    level: Level,
    stats: VoiceStats,
    current: &BroadcastPreview,
) -> BroadcastPreview {
    let mut next = current.clone();
    next.mode = TranslationMode::Voice;
    next.rms_dbfs = level.rms_dbfs.is_finite().then_some(level.rms_dbfs);
    next.peak_dbfs = level.peak_dbfs.is_finite().then_some(level.peak_dbfs);
    next.level_ratio = level_to_ratio(level.rms_dbfs);
    next.sink_errors = stats.sink_errors;
    next
}

/// Wejściowe urządzenie audio dla listy w UI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AudioDeviceDto {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub is_default: bool,
}

/// Stan 10-sekundowego testu mikrofonu dla UI (bez próbek audio).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AudioTestStatusDto {
    pub active: bool,
    pub device_id: Option<String>,
    pub elapsed_s: f32,
    pub duration_s: f32,
    pub progress_ratio: f32,
    pub level_ratio: f32,
    pub rms_dbfs: Option<f32>,
    pub complete: bool,
    pub error: Option<String>,
}

impl Default for AudioTestStatusDto {
    fn default() -> Self {
        Self {
            active: false,
            device_id: None,
            elapsed_s: 0.0,
            duration_s: AUDIO_TEST_DURATION_S,
            progress_ratio: 0.0,
            level_ratio: 0.0,
            rms_dbfs: None,
            complete: false,
            error: None,
        }
    }
}

/// Opis magazynu sekretów dla UI (bez wartości sekretów).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SecretStoreInfo {
    pub backend: String,
    pub keyring_available: bool,
    pub allowed_keys: Vec<String>,
}

/// Jeden model lokalny na dysku.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LocalModelDto {
    pub key: String,
    pub file: String,
    pub expected_bytes: u64,
    pub disk_bytes: u64,
    pub downloaded: bool,
}

/// Stan wszystkich modeli lokalnych.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LocalModelsStatusDto {
    pub models_dir: String,
    pub models: Vec<LocalModelDto>,
    pub total_expected_bytes: u64,
    pub total_disk_bytes: u64,
    pub downloading: bool,
}

/// Postęp pobierania jednego modelu (event `broadcast://model-progress`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ModelProgressDto {
    pub key: String,
    pub source: String,
    pub downloaded: u64,
    pub total: u64,
    pub percent: u8,
    pub done: bool,
    pub error: Option<String>,
}

/// Stan karty graficznej dla UI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GpuStatusDto {
    pub available: bool,
    pub name: Option<String>,
    pub reason: String,
}

impl From<GpuStatus> for GpuStatusDto {
    fn from(status: GpuStatus) -> Self {
        Self {
            available: status.available,
            name: status.name,
            reason: status.reason,
        }
    }
}

/// Procent pobrania 0–100 (bez dzielenia przez zero).
pub fn progress_percent(downloaded: u64, total: u64) -> u8 {
    if total == 0 {
        return 0;
    }
    ((downloaded.min(total) * 100) / total).min(100) as u8
}

/// Spis modeli w katalogu: rozmiar na dysku (także plików `.part`) i obecność pliku końcowego.
///
/// Plik końcowy powstaje dopiero po weryfikacji SHA-256, więc jego istnienie
/// oznacza pobrany model.
pub fn inspect_local_models(models_dir: &Path, downloading: bool) -> LocalModelsStatusDto {
    let models: Vec<LocalModelDto> = MODELS
        .iter()
        .map(|spec| {
            let target = models_dir.join(spec.file);
            let part = models_dir.join(format!("{}.part", spec.file));
            let disk_bytes = fs::metadata(&target)
                .or_else(|_| fs::metadata(&part))
                .map(|meta| meta.len())
                .unwrap_or(0);
            LocalModelDto {
                key: spec.key.to_string(),
                file: spec.file.to_string(),
                expected_bytes: spec.size,
                disk_bytes,
                downloaded: target.is_file(),
            }
        })
        .collect();
    LocalModelsStatusDto {
        models_dir: models_dir.display().to_string(),
        total_expected_bytes: models.iter().map(|model| model.expected_bytes).sum(),
        total_disk_bytes: models.iter().map(|model| model.disk_bytes).sum(),
        models,
        downloading,
    }
}

/// Wykrywa kartę graficzną: Apple Silicon (Metal) albo NVIDIA przez `nvidia-smi`.
///
/// Brak narzędzia lub jego błąd to zwykły stan „brak GPU” z powodem, bez paniki.
pub fn detect_gpu_status() -> GpuStatus {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        return GpuStatus {
            available: true,
            name: Some("Apple Silicon (Metal)".to_string()),
            reason: "wykryto Apple Silicon".to_string(),
        };
    }
    #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
    match hide_console(&mut Command::new("nvidia-smi"))
        .args(["--query-gpu=name", "--format=csv,noheader"])
        .output()
    {
        Ok(output) if output.status.success() => {
            let name = String::from_utf8_lossy(&output.stdout)
                .lines()
                .next()
                .unwrap_or_default()
                .trim()
                .to_string();
            if name.is_empty() {
                GpuStatus {
                    available: false,
                    name: None,
                    reason: "nvidia-smi nie zwrócił nazwy karty".to_string(),
                }
            } else {
                GpuStatus {
                    available: true,
                    name: Some(name),
                    reason: "wykryto kartę NVIDIA".to_string(),
                }
            }
        }
        Ok(_) => GpuStatus {
            available: false,
            name: None,
            reason: "nvidia-smi zgłosił błąd".to_string(),
        },
        Err(_) => GpuStatus {
            available: false,
            name: None,
            reason: "brak karty NVIDIA (nvidia-smi nie jest dostępny)".to_string(),
        },
    }
}

/// Zapisuje wybrane urządzenie w ustawieniach; nieznane urządzenie to czytelny błąd.
pub fn apply_selected_device(
    settings: &mut Settings,
    available: &[String],
    device_id: &str,
) -> Result<(), String> {
    if !available.iter().any(|id| id == device_id) {
        return Err(format!(
            "Nie znaleziono urządzenia wejściowego: {device_id}. Odśwież listę urządzeń."
        ));
    }
    settings.selected_device_id = Some(device_id.to_string());
    Ok(())
}

fn to_core_mode(mode: Distribution) -> DistributionMode {
    match mode {
        Distribution::Server => DistributionMode::Server,
        Distribution::Tunnel => DistributionMode::Tunnel,
    }
}

fn from_core_mode(mode: DistributionMode) -> Distribution {
    match mode {
        DistributionMode::Server => Distribution::Server,
        DistributionMode::Tunnel => Distribution::Tunnel,
    }
}

fn state_label(state: &BroadcastState) -> (&'static str, Option<String>) {
    match state {
        BroadcastState::Stopped => ("stopped", None),
        BroadcastState::Connecting => ("connecting", None),
        BroadcastState::Live => ("live", None),
        BroadcastState::Error(message) => ("error", Some(message.clone())),
    }
}

/// Link parowania odbiornika i jego kod QR (ADR-0114); `None`, gdy nie ma czego zakodować.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PairingDto {
    pub url: Option<String>,
    pub qr_svg: Option<String>,
}

/// Kodowanie procentowe wartości parametru zapytania (RFC 3986, znaki niezarezerwowane bez zmian).
pub fn percent_encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

/// Treść kodu QR parowania (ADR-0114): link `/msza?adres=…` w trybie Tunel
/// (bez adresu aplikacji - sam adres strumienia) albo `/msza?zrodlo=serwer` w trybie Serwer.
pub fn pairing_payload(
    mode: Distribution,
    tunnel_url: Option<&str>,
    app_url: Option<&str>,
) -> Option<String> {
    let app = app_url
        .map(|url| url.trim().trim_end_matches('/'))
        .filter(|url| url.starts_with("https://") && url.len() > "https://".len());
    match mode {
        Distribution::Tunnel => {
            let stream = tunnel_url?;
            Some(match app {
                Some(app) => format!("{app}/msza?adres={}", percent_encode(stream)),
                None => stream.to_string(),
            })
        }
        Distribution::Server => app.map(|app| format!("{app}/msza?zrodlo=serwer")),
    }
}

/// Kod QR jako SVG (wysoki kontrast do skanowania telefonem).
pub fn render_qr_svg(url: &str) -> Result<String, String> {
    let code = QrCode::new(url.as_bytes()).map_err(|error| error.to_string())?;
    Ok(code
        .render::<svg::Color>()
        .min_dimensions(180, 180)
        .dark_color(svg::Color("#171A1B"))
        .light_color(svg::Color("#FFFFFF"))
        .build())
}

/// Wspólny stan testu mikrofonu: wątek testu aktualizuje go, UI tylko czyta.
#[derive(Debug)]
struct AudioTestState {
    status: AudioTestStatusDto,
    stop: Arc<AtomicBool>,
    running: bool,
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

/// Stan pobierania modeli lokalnych.
#[derive(Debug, Default)]
struct ModelDownloadState {
    cancel: Arc<AtomicBool>,
    running: bool,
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

/// Komunikat startu transmisji w trakcie instalacji aktualizacji.
const UPDATE_INSTALLING_START: &str = "Nie można rozpocząć transmisji podczas instalacji aktualizacji. Poczekaj na zakończenie instalacji.";

/// Komunikat pobierania modeli w trakcie instalacji aktualizacji.
const UPDATE_INSTALLING_MODELS: &str = "Nie można pobierać modeli podczas instalacji aktualizacji. Poczekaj na zakończenie instalacji.";

/// Komunikat startu silników lokalnych w trakcie instalacji aktualizacji.
const UPDATE_INSTALLING_ENGINES: &str = "Nie można uruchomić silników lokalnych podczas instalacji aktualizacji. Poczekaj na zakończenie instalacji.";

/// Zwalnia bramkę przy każdym wyjściu (także błędzie): jedno miejsce resetu.
pub(crate) struct GateGuard<'a> {
    controller: &'a BroadcastController,
    state: InstallGate,
}

impl Drop for GateGuard<'_> {
    fn drop(&mut self) {
        let mut gate = self
            .controller
            .install_gate
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if *gate == self.state {
            *gate = InstallGate::Idle;
        }
    }
}

/// Jedna transmisja: gniazdo, serwer tunelu, proces cloudflared i stan.
///
/// Sekrety są trzymane w [`SecretStore`] (systemowy pęk kluczy albo pamięć):
/// nigdy nie trafiają do `settings.json`, logów ani odpowiedzi dla UI.
pub struct BroadcastController {
    distribution: CoreDistribution,
    guard: Mutex<Option<BroadcastGuard>>,
    tunnel_server: Mutex<Option<TunnelServer>>,
    cloudflared: Mutex<Option<Cloudflared>>,
    tunnel_url: Mutex<Option<String>>,
    state: Mutex<BroadcastState>,
    preview: Mutex<BroadcastPreview>,
    preview_tx: Mutex<Option<std::sync::mpsc::SyncSender<BroadcastPreview>>>,
    secrets: Box<dyn SecretStore>,
    keyring_available: bool,
    audio_test: Arc<Mutex<AudioTestState>>,
    model_download: Arc<Mutex<ModelDownloadState>>,
    local_engines: Mutex<Option<LocalEngines>>,
    /// Pobieranie i start silników: jedna próba naraz (wspólny katalog na dysku).
    engine_start: Mutex<()>,
    /// Flaga anulowania bieżących startów; każde zatrzymanie ustawia ją i zakłada nową.
    engine_cancel: Mutex<Arc<AtomicBool>>,
    /// Flaga pauzy tłumaczenia („Wycisz tłumaczenie (pieśń/cisza)”), współdzielona z potokiem.
    translation_paused: Arc<AtomicBool>,
    /// Bramka instalacji aktualizacji: wyklucza start transmisji i pobieranie modeli.
    install_gate: Mutex<InstallGate>,
}

impl Default for BroadcastController {
    fn default() -> Self {
        Self {
            distribution: CoreDistribution::new(DistributionMode::Server),
            guard: Mutex::new(None),
            tunnel_server: Mutex::new(None),
            cloudflared: Mutex::new(None),
            tunnel_url: Mutex::new(None),
            state: Mutex::new(BroadcastState::Stopped),
            preview: Mutex::new(BroadcastPreview::empty(TranslationMode::MachineOnline)),
            preview_tx: Mutex::new(None),
            secrets: Box::new(MemorySecretStore::default()),
            keyring_available: false,
            audio_test: Arc::new(Mutex::new(AudioTestState::default())),
            model_download: Arc::new(Mutex::new(ModelDownloadState::default())),
            local_engines: Mutex::new(None),
            engine_start: Mutex::new(()),
            engine_cancel: Mutex::new(Arc::new(AtomicBool::new(false))),
            translation_paused: Arc::new(AtomicBool::new(false)),
            install_gate: Mutex::new(InstallGate::Idle),
        }
    }
}

impl BroadcastController {
    pub fn new() -> Self {
        Self::default()
    }

    /// Kontroler z systemowym magazynem sekretów, jeśli pęk kluczy odpowiada.
    ///
    /// Używany wyłącznie przy starcie aplikacji (w `run()`); testy jednostkowe
    /// zostają przy magazynie w pamięci, żeby nie dotykać prawdziwego pęku kluczy.
    pub fn with_os_keyring() -> Self {
        let mut controller = Self::default();
        let store = OsSecretStore::new(DEFAULT_KEYRING_SERVICE);
        // Odczyt nieistniejącego wpisu nie zapisuje niczego w systemie.
        if store.get("__ordynariat_probe__").is_ok() {
            controller.secrets = Box::new(store);
            controller.keyring_available = true;
        }
        controller
    }

    /// Czy systemowy pęk kluczy jest dostępny (sekrety przetrwają restart).
    pub fn keyring_available(&self) -> bool {
        self.keyring_available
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

    /// Czy transmisja trwa.
    pub fn is_live(&self) -> bool {
        self.distribution.is_live()
    }

    /// Bieżący stan transmisji dla UI (bez tokenów).
    pub fn status(&self) -> BroadcastStatus {
        let state = self
            .state
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        let (label, error) = state_label(&state);
        let tunnel_url = self
            .tunnel_url
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        let listeners = self
            .tunnel_server
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .as_ref()
            .map(TunnelServer::listener_count)
            .unwrap_or(0);
        BroadcastStatus {
            state: label.to_string(),
            mode: from_core_mode(self.distribution.mode()),
            tunnel_url,
            listeners,
            error,
        }
    }

    /// Link i kod QR parowania odbiornika dla trybu wybranego w oknie (ADR-0114).
    /// Adres tunelu istnieje tylko w trakcie transmisji w trybie Tunel.
    pub fn pairing(&self, mode: Distribution, app_url: Option<&str>) -> PairingDto {
        let tunnel_url = self
            .tunnel_url
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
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

    /// Bieżący stan testu mikrofonu (bez próbek audio).
    pub fn audio_test_status(&self) -> AudioTestStatusDto {
        self.audio_test
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .status
            .clone()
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
                let mut state = self
                    .audio_test
                    .lock()
                    .unwrap_or_else(|error| error.into_inner());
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
            let mut state = self
                .audio_test
                .lock()
                .unwrap_or_else(|error| error.into_inner());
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
            let mut state = self
                .audio_test
                .lock()
                .unwrap_or_else(|error| error.into_inner());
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
        let mut state = self
            .audio_test
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        state.stop.store(true, Ordering::Relaxed);
        state.status.active = false;
        state.status.clone()
    }

    /// Rozpoczyna śledzenie pobierania modeli; `Err`, gdy już trwa albo trwa instalacja aktualizacji.
    pub fn begin_model_download(&self) -> Result<Arc<AtomicBool>, String> {
        // Ta sama bramka co instalacja: decyzja bez odstępu między sprawdzeniem a ustawieniem.
        let gate = self
            .install_gate
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if *gate == InstallGate::Installing {
            return Err(UPDATE_INSTALLING_MODELS.to_string());
        }
        let mut state = self
            .model_download
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if state.running {
            return Err("Pobieranie modeli już trwa.".to_string());
        }
        state.running = true;
        state.cancel = Arc::new(AtomicBool::new(false));
        Ok(Arc::clone(&state.cancel))
    }

    /// Czy pobieranie modeli trwa.
    pub fn is_downloading_models(&self) -> bool {
        self.model_download
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .running
    }

    /// Prosi wątek pobierania o zatrzymanie (po bieżącej porcji danych).
    ///
    /// Przerywa też pobieranie binarek silników: w oknie to ten sam przycisk „Anuluj”.
    pub fn cancel_model_download(&self) {
        self.cancel_engine_start();
        self.model_download
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .cancel
            .store(true, Ordering::SeqCst);
    }

    /// Ostatni podgląd transmisji (ostatnia wypowiedź + liczniki).
    pub fn preview(&self) -> BroadcastPreview {
        self.preview
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }

    /// Ustawia tryb tłumaczenia widoczny w podglądzie; w trakcie transmisji
    /// tryb pochodzi z potoku, więc zmiana jest ignorowana.
    pub fn set_translation_mode(&self, mode: TranslationMode) {
        if self.is_live() {
            return;
        }
        self.preview
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .mode = mode;
    }

    /// Wstrzymuje albo wznawia tłumaczenie („Wycisz tłumaczenie (pieśń/cisza)”).
    ///
    /// Flaga jest współdzielona z potokiem, jeśli istnieje ([`Self::translation_pause_flag`]);
    /// wyjście do słuchaczy pozostaje otwarte. Zatrzymanie transmisji zdejmuje pauzę.
    pub fn set_translation_paused(&self, paused: bool) {
        self.translation_paused.store(paused, Ordering::Relaxed);
    }

    /// Czy tłumaczenie jest wstrzymane.
    pub fn translation_paused(&self) -> bool {
        self.translation_paused.load(Ordering::Relaxed)
    }

    /// Współdzielona flaga pauzy do przekazania potokowi (`Pipeline::pause_flag`).
    pub fn translation_pause_flag(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.translation_paused)
    }

    /// Podłącza kanał podglądu; wysyłka nigdy nie blokuje wątku audio.
    pub fn attach_preview_sender(&self, tx: std::sync::mpsc::SyncSender<BroadcastPreview>) {
        *self
            .preview_tx
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = Some(tx);
    }

    fn reset_preview(&self) {
        let mut preview = self
            .preview
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let mode = preview.mode;
        *preview = BroadcastPreview::empty(mode);
    }

    fn emit_preview(&self, preview: &BroadcastPreview) {
        let sender = self
            .preview_tx
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        if let Some(tx) = sender {
            // Pełny kanał odrzuca podgląd: wątek audio nigdy nie czeka na GUI.
            let _ = tx.try_send(preview.clone());
        }
    }

    /// Zapisuje wynik obsługi kolejki i wysyła podgląd bez blokowania.
    pub fn record_step(&self, step: &Step, stats: Stats, queued: usize) -> BroadcastPreview {
        let next = {
            let mut preview = self
                .preview
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            let current = preview.clone();
            let next = preview_from_step(current.mode, step, stats, queued, &current);
            *preview = next.clone();
            next
        };
        self.emit_preview(&next);
        next
    }

    /// Zapisuje poziom wejścia w trybie głosu tłumacza.
    pub fn record_voice_level(&self, level: Level, stats: VoiceStats) -> BroadcastPreview {
        let next = {
            let mut preview = self
                .preview
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            let current = preview.clone();
            let next = preview_from_voice_level(level, stats, &current);
            *preview = next.clone();
            next
        };
        self.emit_preview(&next);
        next
    }

    /// Uruchamia transmisję w wybranym trybie.
    ///
    /// W trybie Tunelu powstaje serwer strumienia i (opcjonalnie) proces `cloudflared`.
    /// Ustawienia sprawdza [`start_problem`] przed zajęciem gniazda i startem tunelu;
    /// błąd zwalnia gniazdo na następny start.
    pub fn start(
        &self,
        mode: Distribution,
        cloudflared_bin: Option<&Path>,
        settings: &Settings,
    ) -> Result<BroadcastStatus, String> {
        {
            let mut gate = self
                .install_gate
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            match *gate {
                InstallGate::Installing => return Err(UPDATE_INSTALLING_START.to_string()),
                InstallGate::Starting => return Err("Transmisja już się uruchamia.".to_string()),
                InstallGate::Idle => *gate = InstallGate::Starting,
            }
        }
        // Każde wyjście (także błąd) zwalnia bramkę startu.
        let _starting = GateGuard {
            controller: self,
            state: InstallGate::Starting,
        };
        // Trwająca transmisja: „już trwa” przed sprawdzeniem ustawień, bez zmiany stanu.
        if self.is_live() {
            return Err("Transmisja już trwa.".to_string());
        }
        // Kompletne ustawienia zanim ruszy tunel albo proces (ta sama kontrola co `check_start`).
        if let Err(message) = start_problem(settings, mode, |key| self.has_secret(key)) {
            *self.state.lock().unwrap_or_else(|error| error.into_inner()) =
                BroadcastState::Error(message.clone());
            return Err(message);
        }
        let core_mode = to_core_mode(mode);
        if self.distribution.mode() != core_mode {
            self.distribution
                .switch(core_mode)
                .map_err(|_| "Transmisja już trwa.".to_string())?;
        }
        let guard = self
            .distribution
            .start()
            .map_err(|_| "Transmisja już trwa.".to_string())?;
        *self.state.lock().unwrap_or_else(|error| error.into_inner()) = BroadcastState::Connecting;
        self.reset_preview();
        match mode {
            Distribution::Server => {
                *self.guard.lock().unwrap_or_else(|error| error.into_inner()) = Some(guard);
                *self.state.lock().unwrap_or_else(|error| error.into_inner()) =
                    BroadcastState::Live;
                Ok(self.status())
            }
            Distribution::Tunnel => {
                let token = generate_session_token();
                let server = match TunnelServer::start(&token, 200) {
                    Ok(server) => server,
                    Err(error) => {
                        drop(guard);
                        let message = format!("Nie udało się uruchomić serwera tunelu: {error}");
                        *self.state.lock().unwrap_or_else(|error| error.into_inner()) =
                            BroadcastState::Error(message.clone());
                        return Err(message);
                    }
                };
                let (url, cloudflared) = match cloudflared_bin {
                    Some(binary) => {
                        let local_url = format!("http://{}", server.addr());
                        match Cloudflared::start(binary, &local_url, Duration::from_secs(15)) {
                            Ok(cloudflared) => (
                                format!("{}{}", cloudflared.url(), server.path()),
                                Some(cloudflared),
                            ),
                            Err(error) => {
                                drop(server);
                                drop(guard);
                                let message =
                                    format!("Nie udało się uruchomić tunelu Cloudflare: {error}");
                                *self.state.lock().unwrap_or_else(|error| error.into_inner()) =
                                    BroadcastState::Error(message.clone());
                                return Err(message);
                            }
                        }
                    }
                    None => (format!("http://{}{}", server.addr(), server.path()), None),
                };
                *self.guard.lock().unwrap_or_else(|error| error.into_inner()) = Some(guard);
                *self
                    .tunnel_server
                    .lock()
                    .unwrap_or_else(|error| error.into_inner()) = Some(server);
                *self
                    .cloudflared
                    .lock()
                    .unwrap_or_else(|error| error.into_inner()) = cloudflared;
                *self
                    .tunnel_url
                    .lock()
                    .unwrap_or_else(|error| error.into_inner()) = Some(url);
                *self.state.lock().unwrap_or_else(|error| error.into_inner()) =
                    BroadcastState::Live;
                Ok(self.status())
            }
        }
    }

    /// Zatrzymuje proces tunelu, serwer, silniki lokalne, czyści adres i zwalnia gniazdo.
    pub fn stop(&self) -> BroadcastStatus {
        self.stop_local_engines();
        drop(
            self.cloudflared
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .take(),
        );
        drop(
            self.tunnel_server
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .take(),
        );
        *self
            .tunnel_url
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = None;
        drop(
            self.guard
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .take(),
        );
        *self.state.lock().unwrap_or_else(|error| error.into_inner()) = BroadcastState::Stopped;
        self.set_translation_paused(false);
        self.reset_preview();
        self.status()
    }

    /// Flaga anulowania dla rozpoczynanego startu silników (patrz
    /// [`Self::install_local_engines`]). Trzeba ją pobrać przed pierwszym wolnym krokiem.
    pub fn engine_start_cancel(&self) -> Arc<AtomicBool> {
        Arc::clone(
            &self
                .engine_cancel
                .lock()
                .unwrap_or_else(|error| error.into_inner()),
        )
    }

    /// Przerywa trwające starty silników (pobieranie binarek, ładowanie modeli).
    fn cancel_engine_start(&self) {
        let mut cancel = self
            .engine_cancel
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        cancel.store(true, Ordering::SeqCst);
        *cancel = Arc::new(AtomicBool::new(false));
    }

    /// Zatrzymuje wszystko przed wyjściem z aplikacji.
    ///
    /// Procesy silników w trakcie startu należą do wątku roboczego, a wyjście z aplikacji
    /// nie uruchamia `Drop`. Czekamy więc (do 5 s), aż anulowany start je zatrzyma.
    pub fn shutdown(&self) {
        let _ = self.stop();
        let deadline = Instant::now() + Duration::from_secs(5);
        while matches!(
            self.engine_start.try_lock(),
            Err(std::sync::TryLockError::WouldBlock)
        ) && Instant::now() < deadline
        {
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// Odmawia uruchamiania silników lokalnych, gdy trwa instalacja aktualizacji.
    fn ensure_engines_allowed(&self) -> Result<(), String> {
        let gate = self
            .install_gate
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if *gate == InstallGate::Installing {
            return Err(UPDATE_INSTALLING_ENGINES.to_string());
        }
        Ok(())
    }

    /// Zajmuje bramkę instalacji aktualizacji; zwrócony guard zwalnia ją także po błędzie.
    ///
    /// Odrzuca instalację podczas transmisji, uruchamiania transmisji, pobierania modeli
    /// i drugiej instalacji. Decyzja zapada pod tymi samymi blokadami, których używają
    /// [`Self::start`] i [`Self::begin_model_download`] (kolejność: bramka → modele → transmisja).
    pub(crate) fn begin_install(&self) -> Result<GateGuard<'_>, String> {
        let mut gate = self
            .install_gate
            .lock()
            .unwrap_or_else(|error| error.into_inner());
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
        // Stała kolejność blokad: bramka → modele → transmisja (każda zwalniana przed następną).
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
    pub fn install_local_engines(
        &self,
        engines: LocalEngines,
        cancel: &AtomicBool,
    ) -> Result<(), String> {
        let mut slot = self
            .local_engines
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if cancel.load(Ordering::SeqCst) {
            return Err(ENGINE_START_CANCELLED.to_string());
        }
        if slot.is_some() {
            return Err("Silniki lokalne już działają.".to_string());
        }
        *slot = Some(engines);
        Ok(())
    }

    /// Czy silniki lokalne działają. Zestaw z martwym procesem (np. po braku pamięci GPU)
    /// jest zatrzymywany w całości, żeby następny start uruchomił go od nowa.
    pub fn local_engines_running(&self) -> bool {
        let mut slot = self
            .local_engines
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let running = slot.as_mut().is_some_and(LocalEngines::all_running);
        if !running {
            *slot = None;
        }
        running
    }

    /// Zatrzymuje silniki lokalne; brak silników nie jest błędem.
    pub fn stop_local_engines(&self) {
        let mut slot = self
            .local_engines
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        self.cancel_engine_start();
        if let Some(mut engines) = slot.take() {
            engines.stop();
        }
    }

    /// Zmienia tryb dystrybucji; w trakcie transmisji odrzuca zmianę.
    pub fn switch_distribution(&self, mode: Distribution) -> Result<BroadcastStatus, String> {
        self.distribution
            .switch(to_core_mode(mode))
            .map_err(|_| "Zatrzymaj transmisję, aby zmienić tryb dystrybucji.".to_string())?;
        Ok(self.status())
    }
}

impl Drop for BroadcastController {
    fn drop(&mut self) {
        self.cancel_model_download();
        let _ = self.stop();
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
    let mut capture = match CpalCapture::start(device_id.as_deref(), TEST_RECORDING_SAMPLES) {
        Ok(capture) => {
            let _ = ready.send(Ok(()));
            capture
        }
        Err(error) => {
            let message = format!("Nie udało się uruchomić testu mikrofonu: {error}");
            {
                let mut state = shared.lock().unwrap_or_else(|error| error.into_inner());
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
    let started = std::time::Instant::now();
    let duration = Duration::from_secs_f32(AUDIO_TEST_DURATION_S);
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
            let mut state = shared.lock().unwrap_or_else(|error| error.into_inner());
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
    let mut state = shared.lock().unwrap_or_else(|error| error.into_inner());
    state.running = false;
    state.status.active = false;
    if state.status.complete {
        state.status.progress_ratio = 1.0;
    }
}

/// Emituje postęp pobierania modeli do GUI.
fn emit_model_progress(handle: &tauri::AppHandle, progress: ModelProgressDto) {
    let _ = handle.emit("broadcast://model-progress", &progress);
}

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join("settings.json"))
        .map_err(|error| error.to_string())
}

fn models_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("models"))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn load_settings(app: tauri::AppHandle) -> Result<Settings, String> {
    Ok(SettingsStore::new(settings_path(&app)?).load())
}

#[tauri::command]
fn save_settings(
    app: tauri::AppHandle,
    controller: tauri::State<BroadcastController>,
    settings: Settings,
) -> Result<(), String> {
    let store = SettingsStore::new(settings_path(&app)?);
    // Tylko to, co groźne: niedokończony formularz online (bez kluczy) zapisze się,
    // a pola nieużywane przez wybrane usługi są czyszczone zamiast blokować zapis.
    let settings = checked_settings(settings, |value| controller.matches_secret(value))?;
    if controller.is_live() {
        let current = store.load();
        if settings.audio_source != current.audio_source
            || settings.distribution != current.distribution
        {
            return Err(
                "Zatrzymaj transmisję, aby zmienić źródło dźwięku lub tryb dystrybucji."
                    .to_string(),
            );
        }
    }
    store.save(&settings).map_err(|error| error.to_string())
}

/// Sprawdza ustawienia bez zapisu; te same sprawdzenia treści co `save_settings`.
///
/// Zmian zabronionych w trakcie transmisji pilnuje `save_settings` po jej
/// zatrzymaniu, więc tu ich nie oceniamy: okno woła tę komendę PRZED stopem.
#[tauri::command]
fn validate_settings(
    controller: tauri::State<BroadcastController>,
    settings: Settings,
) -> Result<(), String> {
    checked_settings(settings, |value| controller.matches_secret(value)).map(|_| ())
}

#[tauri::command]
fn version(app: tauri::AppHandle) -> String {
    // Ta sama wersja, którą porównuje updater (package_info, nie CARGO_PKG_VERSION).
    app.package_info().version.to_string()
}

/// Sprawdza dostępność nowszej wersji aplikacji (ADR-0118).
#[tauri::command]
async fn check_for_update(app: tauri::AppHandle) -> Result<updater::UpdateCheckDto, String> {
    updater::check(&app).await
}

/// Instaluje potwierdzoną w UI aktualizację; odmawia podczas transmisji i pobierania modeli.
#[tauri::command]
async fn install_update(
    app: tauri::AppHandle,
    controller: tauri::State<'_, BroadcastController>,
) -> Result<(), String> {
    updater::install(&app, controller.inner()).await
}

#[tauri::command]
fn list_audio_devices() -> Vec<AudioDeviceDto> {
    list_input_devices()
        .unwrap_or_default()
        .into_iter()
        .map(|device| AudioDeviceDto {
            id: device.id,
            name: device.name,
            kind: match device.kind {
                AudioDeviceKind::Microphone => "microphone",
                AudioDeviceKind::Usb => "usb",
                AudioDeviceKind::Jack => "jack",
            }
            .to_string(),
            is_default: device.is_default,
        })
        .collect()
}

#[tauri::command]
fn set_secret(
    controller: tauri::State<BroadcastController>,
    key: String,
    value: String,
) -> Result<(), String> {
    controller.set_secret(&key, &value)
}

#[tauri::command]
fn has_secret(controller: tauri::State<BroadcastController>, key: String) -> bool {
    controller.has_secret(&key)
}

#[tauri::command]
fn clear_secret(controller: tauri::State<BroadcastController>, key: String) -> Result<(), String> {
    controller.clear_secret(&key)
}

#[tauri::command]
fn get_status(controller: tauri::State<BroadcastController>) -> BroadcastStatus {
    controller.status()
}

#[tauri::command]
fn get_pairing(
    controller: tauri::State<BroadcastController>,
    mode: Distribution,
    app_url: Option<String>,
) -> PairingDto {
    controller.pairing(mode, app_url.as_deref())
}

#[tauri::command]
fn get_preview(controller: tauri::State<BroadcastController>) -> BroadcastPreview {
    controller.preview()
}

#[tauri::command]
fn start_broadcast(
    app: tauri::AppHandle,
    controller: tauri::State<BroadcastController>,
    mode: Distribution,
    cloudflared_bin: Option<String>,
) -> Result<BroadcastStatus, String> {
    let settings = SettingsStore::new(settings_path(&app)?).load();
    controller.start(mode, cloudflared_bin.as_deref().map(Path::new), &settings)
}

/// Sprawdza start w danym trybie bez zmiany stanu transmisji. Okno woła ją przed
/// zatrzymaniem działającej transmisji, a `start_broadcast` używa tej samej kontroli.
#[tauri::command]
fn check_start(
    controller: tauri::State<BroadcastController>,
    settings: Settings,
    mode: Distribution,
) -> Result<(), String> {
    start_problem(&settings, mode, |key| controller.has_secret(key))
}

#[tauri::command]
fn stop_broadcast(controller: tauri::State<BroadcastController>) -> BroadcastStatus {
    controller.stop()
}

#[tauri::command]
fn switch_distribution(
    controller: tauri::State<BroadcastController>,
    mode: Distribution,
) -> Result<BroadcastStatus, String> {
    controller.switch_distribution(mode)
}

#[tauri::command]
fn set_translation_paused(controller: tauri::State<BroadcastController>, paused: bool) -> bool {
    controller.set_translation_paused(paused);
    controller.translation_paused()
}

#[tauri::command]
fn get_secret_store_info(controller: tauri::State<BroadcastController>) -> SecretStoreInfo {
    controller.secret_store_info()
}

#[tauri::command]
fn switch_audio_device(
    app: tauri::AppHandle,
    controller: tauri::State<BroadcastController>,
    device_id: String,
) -> Result<Settings, String> {
    if controller.is_live() {
        return Err("Zatrzymaj transmisję, aby zmienić urządzenie wejściowe.".to_string());
    }
    let store = SettingsStore::new(settings_path(&app)?);
    let mut settings = store.load();
    let available: Vec<String> = list_input_devices()
        .unwrap_or_default()
        .into_iter()
        .map(|device| device.id)
        .collect();
    apply_selected_device(&mut settings, &available, &device_id)?;
    store.save(&settings).map_err(|error| error.to_string())?;
    Ok(settings)
}

#[tauri::command]
fn start_audio_test(
    controller: tauri::State<BroadcastController>,
    device_id: Option<String>,
) -> Result<AudioTestStatusDto, String> {
    controller.start_audio_test(device_id)
}

#[tauri::command]
fn get_audio_test_status(controller: tauri::State<BroadcastController>) -> AudioTestStatusDto {
    controller.audio_test_status()
}

#[tauri::command]
fn stop_audio_test(controller: tauri::State<BroadcastController>) -> AudioTestStatusDto {
    controller.stop_audio_test()
}

#[tauri::command]
fn list_local_models(
    app: tauri::AppHandle,
    controller: tauri::State<BroadcastController>,
) -> Result<LocalModelsStatusDto, String> {
    Ok(inspect_local_models(
        &models_dir(&app)?,
        controller.is_downloading_models(),
    ))
}

#[tauri::command]
fn check_gpu_status() -> GpuStatusDto {
    detect_gpu_status().into()
}

/// Komunikat startu porzuconego po wyjściu z trybu lokalnego.
const ENGINE_START_CANCELLED: &str = "Start silników lokalnych anulowany.";

fn engines_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("engines"))
        .map_err(|error| error.to_string())
}

fn model_file(models_dir: &Path, key: &str) -> Result<PathBuf, String> {
    let spec = MODELS
        .iter()
        .find(|spec| spec.key == key)
        .ok_or_else(|| format!("Brak modelu {key} w manifeście."))?;
    let path = models_dir.join(spec.file);
    if !path.is_file() {
        return Err(format!(
            "Brak modelu {}. Pobierz modele lokalne przed startem silników.",
            spec.file
        ));
    }
    Ok(path)
}

/// Czytelny komunikat przy braku GPU (blokuje start trybu lokalnego).
fn gpu_gate(status: &GpuStatus) -> Result<(), String> {
    broadcaster::local_adapters::require_gpu(status).map_err(|error| {
        format!(
            "{error}. Tryb lokalny wymaga karty graficznej (NVIDIA z CUDA/Vulkan albo Apple Silicon)."
        )
    })
}

fn engine_binary(
    spec: &'static EngineSpec,
    engines_dir: &Path,
    cancel: &AtomicBool,
    handle: &tauri::AppHandle,
) -> Result<PathBuf, String> {
    let mut downloading = false;
    let mut on_progress = |progress: &Progress| {
        downloading = true;
        emit_model_progress(
            handle,
            ModelProgressDto {
                key: progress.key.to_string(),
                source: progress.source.to_string(),
                downloaded: progress.downloaded,
                total: progress.total,
                percent: progress_percent(progress.downloaded, progress.total),
                done: false,
                error: None,
            },
        );
    };
    let result =
        ensure_engine(spec, engines_dir, cancel, &mut on_progress).map_err(|error| match error {
            DownloadError::Cancelled => ENGINE_START_CANCELLED.to_string(),
            error => format!("Silnik {}: {error}", spec.key),
        });
    if downloading {
        // Zamyka pasek postępu i odblokowuje przyciski pobierania.
        emit_model_progress(
            handle,
            ModelProgressDto {
                key: spec.key.to_string(),
                source: String::new(),
                downloaded: if result.is_ok() { spec.size } else { 0 },
                total: spec.size,
                percent: if result.is_ok() { 100 } else { 0 },
                done: true,
                error: result.as_ref().err().cloned(),
            },
        );
    }
    result
}

/// Silnik dla tej platformy albo czytelny powód jego braku.
fn platform_engine(key: &str) -> Result<&'static EngineSpec, String> {
    engine_spec(key).ok_or_else(|| {
        format!("Brak silnika {key} dla tej platformy. STT na macOS wymaga własnej kompilacji.")
    })
}

fn resolve_engine_paths(
    engines_dir: &Path,
    models_dir: &Path,
    cancel: &AtomicBool,
    handle: &tauri::AppHandle,
) -> Result<(EnginePaths, EngineModels), String> {
    // Najpierw to, czego nie da się pobrać: brak silnika na tę platformę, potem brak modeli.
    let (stt, mt, tts) = (
        platform_engine("stt")?,
        platform_engine("mt")?,
        platform_engine("tts")?,
    );
    let models = EngineModels {
        stt: model_file(models_dir, "asr")?,
        mt: model_file(models_dir, "mt")?,
        tts: model_file(models_dir, "tts")?,
        tts_codec: model_file(models_dir, "tts-codec")?,
    };
    let paths = EnginePaths {
        stt: engine_binary(stt, engines_dir, cancel, handle)?,
        mt: engine_binary(mt, engines_dir, cancel, handle)?,
        tts: engine_binary(tts, engines_dir, cancel, handle)?,
    };
    Ok((paths, models))
}

/// Uruchamia silniki trybu lokalnego po sprawdzeniu GPU; pobiera brakujące
/// binarki w tle, więc okno nie czeka na rozpakowanie archiwów.
#[tauri::command]
async fn start_local_engines(
    app: tauri::AppHandle,
    controller: tauri::State<'_, BroadcastController>,
) -> Result<(), String> {
    // Przed wykrywaniem GPU: zatrzymanie w tym czasie też musi anulować ten start.
    let cancel = controller.engine_start_cancel();
    let models = models_dir(&app)?;
    let engines = engines_dir(&app)?;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let controller = handle.state::<BroadcastController>();
        let _one_start = controller
            .engine_start
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let cancelled = |error: String| {
            if cancel.load(Ordering::SeqCst) {
                ENGINE_START_CANCELLED.to_string()
            } else {
                error
            }
        };
        if cancel.load(Ordering::SeqCst) {
            return Err(ENGINE_START_CANCELLED.to_string());
        }
        controller.ensure_engines_allowed()?;
        if controller.local_engines_running() {
            return Ok(());
        }
        let gpu = detect_gpu_status();
        gpu_gate(&gpu)?;
        let (paths, models) = resolve_engine_paths(&engines, &models, &cancel, &handle)?;
        let local = LocalEngines::start(&paths, &models, &gpu, &cancel)
            .map_err(|error| cancelled(error.to_string()))?;
        // Instalacja mogła ruszyć w trakcie startu; `local` zatrzymuje procesy przy porzuceniu.
        controller.ensure_engines_allowed()?;
        controller.install_local_engines(local, &cancel)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn stop_local_engines(controller: tauri::State<BroadcastController>) {
    controller.stop_local_engines();
}

#[tauri::command]
fn cancel_model_download(controller: tauri::State<BroadcastController>) {
    controller.cancel_model_download();
}

#[tauri::command]
fn download_local_models(
    app: tauri::AppHandle,
    controller: tauri::State<BroadcastController>,
    mirror_url: Option<String>,
) -> Result<(), String> {
    let dir = models_dir(&app)?;
    let cancel = controller.begin_model_download()?;
    let shared = Arc::clone(&controller.model_download);
    let thread_shared = Arc::clone(&shared);
    let handle = app.clone();
    let spawned = std::thread::Builder::new()
        .name("model-download".to_string())
        .spawn(move || {
            let mut sources = Sources::from_env();
            if let Some(mirror) = mirror_url
                .map(|url| url.trim().trim_end_matches('/').to_string())
                .filter(|url| !url.is_empty())
            {
                sources.mirror = Some(mirror);
            }
            for spec in MODELS.iter() {
                if cancel.load(Ordering::SeqCst) {
                    break;
                }
                let mut on_progress = |progress: &Progress| {
                    emit_model_progress(
                        &handle,
                        ModelProgressDto {
                            key: progress.key.to_string(),
                            source: progress.source.to_string(),
                            downloaded: progress.downloaded,
                            total: progress.total,
                            percent: progress_percent(progress.downloaded, progress.total),
                            done: false,
                            error: None,
                        },
                    );
                };
                let outcome = download_model(spec, &dir, &sources, &cancel, &mut on_progress);
                let error = match outcome {
                    Ok(_) => None,
                    Err(DownloadError::Cancelled) => Some("Pobieranie anulowane.".to_string()),
                    Err(error) => Some(error.to_string()),
                };
                emit_model_progress(
                    &handle,
                    ModelProgressDto {
                        key: spec.key.to_string(),
                        source: String::new(),
                        downloaded: if error.is_none() { spec.size } else { 0 },
                        total: spec.size,
                        percent: if error.is_none() { 100 } else { 0 },
                        done: true,
                        error: error.clone(),
                    },
                );
                if error.is_some() {
                    break;
                }
            }
            let mut state = thread_shared
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            state.running = false;
        });
    if let Err(error) = spawned {
        let mut state = shared.lock().unwrap_or_else(|error| error.into_inner());
        state.running = false;
        return Err(format!(
            "Nie udało się uruchomić pobierania modeli: {error}"
        ));
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(BroadcastController::with_os_keyring())
        .setup(|app| {
            let (tx, rx) = std::sync::mpsc::sync_channel::<BroadcastPreview>(16);
            app.state::<BroadcastController>().attach_preview_sender(tx);
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                while let Ok(snapshot) = rx.recv() {
                    // Błąd emit (np. zamknięte okno) nie zatrzymuje potoku.
                    let _ = handle.emit("broadcast://preview", &snapshot);
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_settings,
            save_settings,
            validate_settings,
            check_start,
            version,
            check_for_update,
            install_update,
            list_audio_devices,
            set_secret,
            has_secret,
            clear_secret,
            get_status,
            get_pairing,
            get_preview,
            start_broadcast,
            stop_broadcast,
            switch_distribution,
            set_translation_paused,
            get_secret_store_info,
            switch_audio_device,
            start_audio_test,
            get_audio_test_status,
            stop_audio_test,
            list_local_models,
            check_gpu_status,
            start_local_engines,
            stop_local_engines,
            download_local_models,
            cancel_model_download
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                window.state::<BroadcastController>().shutdown();
            }
        })
        .run(tauri::generate_context!())
        .expect("nie można uruchomić aplikacji");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("test-tmp-{}-{}", std::process::id(), name));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn temp_store(name: &str) -> SettingsStore {
        SettingsStore::new(temp_dir(name).join("settings.json"))
    }

    fn cleanup(store: &SettingsStore) {
        if let Some(dir) = store.path.parent() {
            let _ = fs::remove_dir_all(dir);
        }
    }

    /// Kontroler z kluczem Gemini w magazynie: domyślne ustawienia online przechodzą walidację.
    fn online_controller() -> BroadcastController {
        let controller = BroadcastController::new();
        controller
            .set_secret("gemini_api_key", "klucz-testowy")
            .unwrap();
        controller
    }

    /// Ustawienia z adresem serwera nadawczego, jak po zapisie w oknie.
    fn settings_with_server() -> Settings {
        Settings {
            server_url: Some("https://ingest.example.org".to_string()),
            ..Settings::default()
        }
    }

    /// Start z domyślnymi ustawieniami (tryb online, preset Gemini) i adresem serwera.
    fn start(
        controller: &BroadcastController,
        mode: Distribution,
    ) -> Result<BroadcastStatus, String> {
        controller.start(mode, None, &settings_with_server())
    }

    /// Kontroler z zapisanymi sekretami o podanych nazwach kluczy.
    fn controller_with_keys(keys: &[&str]) -> BroadcastController {
        let controller = BroadcastController::new();
        for key in keys {
            controller
                .set_secret(key, &format!("wartość-{key}"))
                .unwrap();
        }
        controller
    }

    #[test]
    fn saves_and_loads_settings() {
        let store = temp_store("roundtrip");
        let settings = Settings {
            audio_source: AudioSource::Usb,
            translation: TranslationMode::Voice,
            distribution: Distribution::Tunnel,
            ..Settings::default()
        };
        store
            .save(&settings)
            .unwrap_or_else(|error| panic!("{:?}: {error}", store.path));
        assert_eq!(store.load(), settings);
        cleanup(&store);
    }

    #[test]
    fn defaults_when_file_is_missing_or_corrupt() {
        let store = temp_store("corrupt");
        assert_eq!(store.load(), Settings::default());
        fs::create_dir_all(store.path.parent().unwrap()).unwrap();
        fs::write(&store.path, "not json").unwrap();
        assert_eq!(store.load(), Settings::default());
        cleanup(&store);
    }

    #[test]
    fn concurrent_start_is_rejected_with_already_live() {
        let controller = online_controller();
        controller
            .set_secret(BROADCASTER_TOKEN, "token-testowy")
            .unwrap();
        let first = start(&controller, Distribution::Server).expect("start");
        assert_eq!(first.state, "live");
        assert_eq!(
            start(&controller, Distribution::Server).unwrap_err(),
            "Transmisja już trwa."
        );
        controller.stop();
    }

    #[test]
    fn start_while_live_reports_already_live_before_online_validation() {
        let controller = online_controller();
        controller
            .set_secret(BROADCASTER_TOKEN, "token-testowy")
            .unwrap();
        start(&controller, Distribution::Server).expect("start");
        // Niepoprawne języki online: błąd „już trwa” musi wygrać z walidacją.
        let invalid = Settings {
            online: OnlineStages {
                source_lang: "xx".to_string(),
                ..OnlineStages::default()
            },
            ..Settings::default()
        };
        let error = controller
            .start(Distribution::Server, None, &invalid)
            .unwrap_err();
        assert_eq!(error, "Transmisja już trwa.");
        assert_eq!(controller.status().state, "live");
        controller.stop();
    }

    #[test]
    fn switch_distribution_blocked_while_live_and_works_after_stop() {
        let controller = online_controller();
        controller
            .set_secret(BROADCASTER_TOKEN, "token-testowy")
            .unwrap();
        start(&controller, Distribution::Server).expect("start");
        assert_eq!(
            controller
                .switch_distribution(Distribution::Tunnel)
                .unwrap_err(),
            "Zatrzymaj transmisję, aby zmienić tryb dystrybucji."
        );
        controller.stop();
        let status = controller
            .switch_distribution(Distribution::Tunnel)
            .expect("zmiana po stopie");
        assert_eq!(status.mode, Distribution::Tunnel);
        assert_eq!(status.state, "stopped");
    }

    #[test]
    fn stop_clears_tunnel_state_and_releases_slot() {
        let controller = online_controller();
        let started = start(&controller, Distribution::Tunnel).expect("start");
        assert_eq!(started.state, "live");
        assert!(started.tunnel_url.is_some());

        let stopped = controller.stop();
        assert_eq!(stopped.state, "stopped");
        assert_eq!(stopped.tunnel_url, None);
        assert_eq!(stopped.listeners, 0);

        let again = start(&controller, Distribution::Tunnel).expect("restart");
        assert_eq!(again.state, "live");
        controller.stop();
    }

    #[test]
    fn server_mode_requires_saved_token_and_never_exposes_it() {
        let controller = online_controller();
        let error = start(&controller, Distribution::Server).unwrap_err();
        assert_eq!(
            error,
            "Wpisz i zapisz token nadawcy przed startem trybu Serwer."
        );
        let failed = controller.status();
        assert_eq!(failed.state, "error");
        assert_eq!(failed.error.as_deref(), Some(error.as_str()));
        assert!(!controller.is_live());
        assert!(!controller.has_secret(BROADCASTER_TOKEN));

        controller
            .set_secret(BROADCASTER_TOKEN, "tajny-token")
            .unwrap();
        assert!(controller.has_secret(BROADCASTER_TOKEN));
        let live = start(&controller, Distribution::Server).expect("start");
        assert_eq!(live.state, "live");
        let json = serde_json::to_string(&live).unwrap();
        assert!(!json.contains("tajny-token"));

        controller.clear_secret(BROADCASTER_TOKEN).unwrap();
        assert!(!controller.has_secret(BROADCASTER_TOKEN));
        controller.stop();
    }

    #[test]
    fn render_qr_svg_produces_valid_svg() {
        let svg = render_qr_svg("https://example.com/s/abc/stream.mp3").expect("QR");
        assert!(svg.contains("<svg"));
        assert!(svg.contains("</svg>"));
        assert!(svg.contains("#171A1B"));
    }

    const STREAM: &str = "https://abc.trycloudflare.com/s/t0k/stream.mp3";

    #[test]
    fn pairing_tunnel_with_app_url_is_deep_link_with_encoded_stream() {
        assert_eq!(
            pairing_payload(
                Distribution::Tunnel,
                Some(STREAM),
                Some(" https://app.example.org/ ")
            )
            .as_deref(),
            Some(
                "https://app.example.org/msza?adres=https%3A%2F%2Fabc.trycloudflare.com%2Fs%2Ft0k%2Fstream.mp3"
            )
        );
    }

    #[test]
    fn pairing_tunnel_without_valid_app_url_is_raw_stream() {
        for app_url in [
            None,
            Some(""),
            Some("http://app.example.org"),
            Some("https://"),
        ] {
            assert_eq!(
                pairing_payload(Distribution::Tunnel, Some(STREAM), app_url).as_deref(),
                Some(STREAM),
                "{app_url:?}"
            );
        }
        assert_eq!(
            pairing_payload(Distribution::Tunnel, None, Some("https://app.example.org")),
            None
        );
    }

    #[test]
    fn pairing_server_needs_app_url() {
        assert_eq!(
            pairing_payload(Distribution::Server, None, Some("https://app.example.org")).as_deref(),
            Some("https://app.example.org/msza?zrodlo=serwer")
        );
        assert_eq!(pairing_payload(Distribution::Server, None, None), None);
        assert_eq!(
            pairing_payload(Distribution::Server, None, Some("javascript:alert(1)")),
            None
        );
    }

    #[test]
    fn percent_encode_escapes_reserved_and_non_ascii() {
        assert_eq!(percent_encode("a-b_c.d~e"), "a-b_c.d~e");
        assert_eq!(percent_encode("?a=1&b=ż /"), "%3Fa%3D1%26b%3D%C5%BC%20%2F");
    }

    #[test]
    fn controller_pairing_follows_tunnel_lifecycle() {
        let controller = online_controller();
        assert_eq!(
            controller.pairing(Distribution::Tunnel, Some("https://app.example.org")),
            PairingDto {
                url: None,
                qr_svg: None
            }
        );

        let started = start(&controller, Distribution::Tunnel).expect("start");
        let tunnel = started.tunnel_url.expect("adres tunelu");
        let live = controller.pairing(Distribution::Tunnel, Some("https://app.example.org"));
        assert_eq!(
            live.url,
            Some(format!(
                "https://app.example.org/msza?adres={}",
                percent_encode(&tunnel)
            ))
        );
        assert!(live.qr_svg.expect("QR").contains("<svg"));

        controller.stop();
        assert_eq!(
            controller
                .pairing(Distribution::Tunnel, Some("https://app.example.org"))
                .url,
            None
        );
    }

    #[test]
    fn controller_pairing_in_server_mode_works_without_live_broadcast() {
        let controller = BroadcastController::new();
        controller
            .switch_distribution(Distribution::Tunnel)
            .expect("tryb kontrolera nie wpływa na kod");
        let pairing = controller.pairing(Distribution::Server, Some("https://app.example.org"));
        assert_eq!(
            pairing.url.as_deref(),
            Some("https://app.example.org/msza?zrodlo=serwer")
        );
        assert!(pairing.qr_svg.is_some());
        assert_eq!(controller.pairing(Distribution::Server, None).qr_svg, None);
    }

    #[test]
    fn settings_keep_app_url_and_load_legacy_file_without_it() {
        let store = temp_store("app-url");
        let settings = Settings {
            app_url: Some("https://app.example.org".to_string()),
            server_url: Some("https://ingest.example.org".to_string()),
            ..Settings::default()
        };
        store.save(&settings).unwrap();
        assert_eq!(store.load(), settings);

        fs::write(
            &store.path,
            r#"{"audio_source":"usb","translation":"voice","distribution":"tunnel"}"#,
        )
        .unwrap();
        let legacy = store.load();
        assert_eq!(legacy.audio_source, AudioSource::Usb);
        assert_eq!(legacy.app_url, None);
        assert_eq!(legacy.server_url, None);
        cleanup(&store);
    }

    #[test]
    fn unfinished_server_url_blocks_saving_only_in_server_mode() {
        let settings = |distribution| Settings {
            distribution,
            server_url: Some("ingest.example.org".to_string()),
            ..Settings::default()
        };
        assert!(with_checked_server_url(settings(Distribution::Server)).is_err());
        let saved = with_checked_server_url(settings(Distribution::Tunnel)).unwrap();
        assert_eq!(saved.server_url.as_deref(), Some("ingest.example.org"));
    }

    #[test]
    fn settings_for_save_drops_unused_invalid_values() {
        let online = Settings {
            translation: TranslationMode::MachineOnline,
            online: OnlineStages {
                preset: online_stages::OnlinePreset::Gemini,
                voices: online_stages::OnlineVoices {
                    gemini: "Kore".to_string(),
                    inworld: "sk-live-0123456789".to_string(),
                    ..online_stages::OnlineVoices::default()
                },
                ..OnlineStages::default()
            },
            ..Settings::default()
        };
        let saved = settings_for_save(online).expect("zapis");
        assert_eq!(saved.online.voices.gemini, "Kore");
        assert_eq!(saved.online.voices.inworld, "");

        // Tryb głosu tłumacza nie używa języków online: zły kod wraca do domyślnego.
        let voice = Settings {
            translation: TranslationMode::Voice,
            online: OnlineStages {
                source_lang: "xx".to_string(),
                ..OnlineStages::default()
            },
            ..Settings::default()
        };
        let saved = settings_for_save(voice).expect("zapis");
        assert_eq!(saved.online.source_lang, "fr");
    }

    #[test]
    fn voice_equal_to_a_stored_secret_is_refused_without_quoting_it() {
        let controller = BroadcastController::new();
        let secret = "inworld-tajny-klucz-667";
        controller.set_secret("inworld_api_key", secret).unwrap();
        let settings = Settings {
            translation: TranslationMode::MachineOnline,
            online: OnlineStages {
                preset: online_stages::OnlinePreset::Custom,
                tts: online_stages::TtsProvider::Inworld,
                voices: online_stages::OnlineVoices {
                    inworld: format!(" {secret} "),
                    ..online_stages::OnlineVoices::default()
                },
                ..OnlineStages::default()
            },
            ..Settings::default()
        };
        let error = checked_settings(settings.clone(), |value| controller.matches_secret(value))
            .expect_err("głos równy zapisanemu sekretowi");
        assert!(!error.contains(secret), "sekret w komunikacie: {error}");
        assert!(
            checked_settings(settings, |_| false).is_ok(),
            "bez trafienia w sekret ustawienia są poprawne"
        );
    }

    /// Wartość zapisanego sekretu, której nie wolno znaleźć w pliku ustawień.
    const STORED_SECRET: &str = "sekret-zapisany-667";

    #[test]
    fn secret_in_an_unused_voice_is_cleared_and_never_written_to_the_file() {
        let controller = BroadcastController::new();
        controller
            .set_secret("inworld_api_key", STORED_SECRET)
            .unwrap();
        let store = temp_store("secret-voice");
        // Preset Gemini używa głosu Gemini, a tryb głosu tłumacza nie używa żadnego.
        for translation in [TranslationMode::MachineOnline, TranslationMode::Voice] {
            let settings = Settings {
                translation,
                online: OnlineStages {
                    voices: online_stages::OnlineVoices {
                        inworld: STORED_SECRET.to_string(),
                        ..Default::default()
                    },
                    ..OnlineStages::default()
                },
                ..Settings::default()
            };
            let saved = checked_settings(settings, |value| controller.matches_secret(value))
                .expect("nieużywany głos nie blokuje zapisu");
            assert_eq!(saved.online.voices.inworld, "", "{translation:?}");
            store.save(&saved).unwrap();
            let text = fs::read_to_string(&store.path).unwrap();
            assert!(
                !text.contains(STORED_SECRET),
                "{translation:?}: sekret w settings.json"
            );
        }
        cleanup(&store);
    }

    #[test]
    fn secret_in_an_address_is_refused_in_every_mode() {
        let controller = BroadcastController::new();
        controller
            .set_secret(BROADCASTER_TOKEN, STORED_SECRET)
            .unwrap();
        for translation in [
            TranslationMode::MachineOnline,
            TranslationMode::MachineLocal,
            TranslationMode::Voice,
        ] {
            for distribution in [Distribution::Server, Distribution::Tunnel] {
                // Token nadawcy w polu serwera; w trybie Tunel pole nie jest używane.
                let in_server = Settings {
                    translation,
                    distribution,
                    server_url: Some(format!(" {STORED_SECRET} ")),
                    ..Settings::default()
                };
                let in_app = Settings {
                    translation,
                    distribution,
                    app_url: Some(STORED_SECRET.to_string()),
                    ..Settings::default()
                };
                for settings in [in_server, in_app] {
                    let error =
                        checked_settings(settings, |value| controller.matches_secret(value))
                            .expect_err("adres równy sekretowi");
                    assert!(
                        !error.contains(STORED_SECRET),
                        "{translation:?} {distribution:?}: {error}"
                    );
                }
            }
        }
    }

    #[test]
    fn ordinary_addresses_and_voices_are_saved_unchanged() {
        let controller = BroadcastController::new();
        controller
            .set_secret(BROADCASTER_TOKEN, STORED_SECRET)
            .unwrap();
        let settings = Settings {
            translation: TranslationMode::MachineOnline,
            distribution: Distribution::Server,
            server_url: Some("https://ingest.example.org".to_string()),
            app_url: Some("https://app.example.org".to_string()),
            online: OnlineStages {
                preset: online_stages::OnlinePreset::Custom,
                tts: online_stages::TtsProvider::Inworld,
                voices: online_stages::OnlineVoices {
                    gemini: "Kore".to_string(),
                    google_cloud: "pl-PL-Wavenet-A".to_string(),
                    inworld: "Ana".to_string(),
                },
                ..OnlineStages::default()
            },
            ..Settings::default()
        };
        let saved = checked_settings(settings.clone(), |value| controller.matches_secret(value))
            .expect("zwykłe wartości");
        assert_eq!(saved, settings);
    }

    #[test]
    fn secret_in_the_account_id_is_refused_when_used_and_cleared_when_not() {
        // Klucz o formacie identyfikatora konta (32 znaki hex) zapisany jako sekret.
        let key = "0123456789abcdef0123456789abcdef";
        let controller = BroadcastController::new();
        controller.set_secret("workers_ai_api_key", key).unwrap();
        let used = Settings {
            online: OnlineStages {
                preset: online_stages::OnlinePreset::Custom,
                mt: online_stages::MtProvider::WorkersAi,
                workers_ai_account_id: key.to_string(),
                ..OnlineStages::default()
            },
            ..Settings::default()
        };
        let error = checked_settings(used, |value| controller.matches_secret(value))
            .expect_err("konto w użyciu równe sekretowi");
        assert!(!error.contains(key), "{error}");

        let unused = Settings {
            online: OnlineStages {
                workers_ai_account_id: key.to_string(),
                ..OnlineStages::default()
            },
            ..Settings::default()
        };
        let saved = checked_settings(unused, |value| controller.matches_secret(value))
            .expect("nieużywane konto nie blokuje zapisu");
        assert_eq!(saved.online.workers_ai_account_id, "");
    }

    #[test]
    fn server_url_validation_requires_https_except_localhost() {
        assert_eq!(
            validate_server_url(" https://ingest.example.org/ ").unwrap(),
            "https://ingest.example.org"
        );
        assert!(validate_server_url("http://localhost:8000").is_ok());
        assert!(validate_server_url("http://127.0.0.1:8000").is_ok());
        assert!(validate_server_url("http://example.org").is_err());
        assert!(validate_server_url("ftp://example.org").is_err());
        assert!(validate_server_url("").is_err());
    }

    fn sample_utterance() -> broadcaster::pipeline::Utterance {
        broadcaster::pipeline::Utterance {
            seq: 7,
            mode: broadcaster::pipeline::Mode::Online,
            source_text: "Dzień dobry".to_string(),
            translated_text: "Good morning".to_string(),
            samples: 480,
            stt_time: Duration::from_millis(120),
            mt_time: Duration::from_millis(80),
            tts_time: Duration::from_millis(60),
            latency: Duration::from_millis(300),
        }
    }

    #[test]
    fn preview_from_sent_step_updates_text_times_and_counters() {
        let current = BroadcastPreview::empty(TranslationMode::MachineOnline);
        let stats = Stats {
            sent: 3,
            dropped: 1,
            failed: 2,
            sink_errors: 4,
            ..Stats::default()
        };
        let preview = preview_from_step(
            TranslationMode::MachineOnline,
            &Step::Sent(sample_utterance()),
            stats,
            5,
            &current,
        );
        assert_eq!(preview.mode, TranslationMode::MachineOnline);
        assert_eq!(preview.seq, 7);
        assert_eq!(preview.source_text, "Dzień dobry");
        assert_eq!(preview.translated_text, "Good morning");
        assert_eq!(preview.latency_ms, 300);
        assert_eq!(preview.stt_ms, 120);
        assert_eq!(preview.mt_ms, 80);
        assert_eq!(preview.tts_ms, 60);
        assert_eq!(preview.sent, 3);
        assert_eq!(preview.dropped, 1);
        assert_eq!(preview.failed, 2);
        assert_eq!(preview.sink_errors, 4);
        assert_eq!(preview.queued, 5);
    }

    #[test]
    fn preview_from_skipped_and_idle_keeps_last_utterance() {
        let mode = TranslationMode::MachineLocal;
        let last = preview_from_step(
            mode,
            &Step::Sent(sample_utterance()),
            Stats {
                sent: 1,
                ..Stats::default()
            },
            0,
            &BroadcastPreview::empty(mode),
        );
        let skipped = preview_from_step(
            mode,
            &Step::Skipped(broadcaster::pipeline::EngineError::Timeout),
            Stats {
                sent: 1,
                failed: 1,
                ..Stats::default()
            },
            2,
            &last,
        );
        assert_eq!(skipped.source_text, last.source_text);
        assert_eq!(skipped.translated_text, last.translated_text);
        assert_eq!(skipped.latency_ms, last.latency_ms);
        assert_eq!(skipped.failed, 1);
        assert_eq!(skipped.queued, 2);

        let idle = preview_from_step(
            mode,
            &Step::Idle,
            Stats {
                sent: 1,
                failed: 1,
                dropped: 3,
                ..Stats::default()
            },
            0,
            &skipped,
        );
        assert_eq!(idle.source_text, last.source_text);
        assert_eq!(idle.seq, last.seq);
        assert_eq!(idle.dropped, 3);
    }

    #[test]
    fn full_preview_channel_does_not_block_record_step() {
        let controller = BroadcastController::new();
        let (tx, rx) = std::sync::mpsc::sync_channel::<BroadcastPreview>(1);
        controller.attach_preview_sender(tx);

        let first = controller.record_step(&Step::Idle, Stats::default(), 0);
        // Kanał pojemności 1 jest pełny i nikt go nie czyta; drugi zapis nie może czekać.
        let second = controller.record_step(
            &Step::Idle,
            Stats {
                dropped: 9,
                ..Stats::default()
            },
            3,
        );

        assert_eq!(second.dropped, 9);
        assert_eq!(controller.preview().dropped, 9);
        assert_eq!(rx.try_recv(), Ok(first));
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn preview_from_voice_level_normalizes_meter() {
        let current = BroadcastPreview {
            sent: 5,
            dropped: 3,
            failed: 1,
            ..BroadcastPreview::empty(TranslationMode::Voice)
        };
        let stats = VoiceStats {
            sent_samples: 10,
            broadcast_ms: 20,
            sink_errors: 2,
        };

        let silence = preview_from_voice_level(
            Level {
                rms_dbfs: f32::NEG_INFINITY,
                peak_dbfs: f32::NEG_INFINITY,
            },
            stats,
            &current,
        );
        assert_eq!(silence.mode, TranslationMode::Voice);
        assert_eq!(silence.rms_dbfs, None);
        assert_eq!(silence.peak_dbfs, None);
        assert_eq!(silence.level_ratio, 0.0);
        assert_eq!(silence.sink_errors, 2);
        assert_eq!(silence.sent, 5);
        assert_eq!(silence.dropped, 3);
        assert_eq!(silence.failed, 1);

        let six = preview_from_voice_level(
            Level {
                rms_dbfs: -6.0,
                peak_dbfs: -3.0,
            },
            stats,
            &current,
        );
        assert_eq!(six.rms_dbfs, Some(-6.0));
        assert!((six.level_ratio - 0.9).abs() < 1e-6);

        let loud = preview_from_voice_level(
            Level {
                rms_dbfs: 3.0,
                peak_dbfs: 4.0,
            },
            stats,
            &current,
        );
        assert_eq!(loud.level_ratio, 1.0);

        let nan = preview_from_voice_level(
            Level {
                rms_dbfs: f32::NAN,
                peak_dbfs: f32::NAN,
            },
            stats,
            &current,
        );
        assert_eq!(nan.rms_dbfs, None);
        assert_eq!(nan.level_ratio, 0.0);
    }

    #[test]
    fn stop_resets_preview_counters_and_text() {
        let controller = online_controller();
        controller
            .set_secret(BROADCASTER_TOKEN, "token-testowy")
            .unwrap();
        start(&controller, Distribution::Server).expect("start");
        let recorded = controller.record_step(
            &Step::Sent(sample_utterance()),
            Stats {
                sent: 4,
                dropped: 2,
                failed: 1,
                sink_errors: 3,
                ..Stats::default()
            },
            1,
        );
        assert_eq!(recorded.sent, 4);
        assert_eq!(recorded.source_text, "Dzień dobry");

        controller.stop();
        assert_eq!(
            controller.preview(),
            BroadcastPreview::empty(TranslationMode::MachineOnline)
        );
    }

    #[test]
    fn old_settings_json_without_new_fields_uses_defaults() {
        let old = r#"{"audio_source":"usb","translation":"voice","distribution":"tunnel"}"#;
        let settings: Settings = serde_json::from_str(old).expect("stary JSON ustawień");
        assert_eq!(settings.audio_source, AudioSource::Usb);
        assert_eq!(settings.translation, TranslationMode::Voice);
        assert_eq!(settings.distribution, Distribution::Tunnel);
        assert_eq!(settings.selected_device_id, None);
        assert_eq!(settings.online, OnlineStages::default());
    }

    #[test]
    fn old_settings_json_with_online_provider_keeps_other_fields() {
        let old = r#"{"audio_source":"usb","translation":"voice","distribution":"tunnel",
            "online_provider":"google_cloud","app_url":"https://app.example.org"}"#;
        let settings: Settings = serde_json::from_str(old).expect("stary JSON ustawień");
        assert_eq!(settings.audio_source, AudioSource::Usb);
        assert_eq!(settings.translation, TranslationMode::Voice);
        assert_eq!(settings.distribution, Distribution::Tunnel);
        assert_eq!(settings.app_url.as_deref(), Some("https://app.example.org"));
        assert_eq!(settings.online, OnlineStages::default());
    }

    #[test]
    fn online_start_without_keys_fails_and_the_next_start_works() {
        let controller = BroadcastController::new();
        let settings = Settings::default();
        let error = controller
            .start(Distribution::Tunnel, None, &settings)
            .unwrap_err();
        assert!(error.contains("klucz Gemini"), "{error}");
        assert_eq!(controller.status().state, "error");
        assert!(!controller.is_live(), "gniazdo zajęte po błędzie");

        controller
            .set_secret("gemini_api_key", "klucz-testowy")
            .unwrap();
        let started = controller
            .start(Distribution::Tunnel, None, &settings)
            .expect("start po uzupełnieniu klucza");
        assert_eq!(started.state, "live");
        controller.stop();
    }

    #[test]
    fn preflight_and_start_give_the_same_answer() {
        let inworld_without_voice = Settings {
            translation: TranslationMode::MachineOnline,
            online: OnlineStages {
                preset: online_stages::OnlinePreset::Custom,
                tts: online_stages::TtsProvider::Inworld,
                ..OnlineStages::default()
            },
            ..settings_with_server()
        };
        let server_without_address = Settings {
            server_url: None,
            ..settings_with_server()
        };
        // Przypadek, ustawienia, tryb, klucze w magazynie i fragment błędu (`None` = start może ruszyć).
        type Case = (
            &'static str,
            Settings,
            Distribution,
            &'static [&'static str],
            Option<&'static str>,
        );
        let cases: [Case; 6] = [
            (
                "brak klucza Gemini",
                settings_with_server(),
                Distribution::Tunnel,
                &[],
                Some("klucz Gemini"),
            ),
            (
                "pusty głos Inworld",
                inworld_without_voice,
                Distribution::Tunnel,
                &["gemini_api_key", "inworld_api_key"],
                Some("Inworld: wpisz nazwę głosu."),
            ),
            (
                "brak adresu serwera",
                server_without_address,
                Distribution::Server,
                &["gemini_api_key", "broadcaster_token"],
                Some("Podaj adres serwera nadawczego"),
            ),
            (
                "brak tokenu nadawcy",
                settings_with_server(),
                Distribution::Server,
                &["gemini_api_key"],
                Some("Wpisz i zapisz token nadawcy"),
            ),
            (
                "wszystko na miejscu w trybie Serwer",
                settings_with_server(),
                Distribution::Server,
                &["gemini_api_key", "broadcaster_token"],
                None,
            ),
            (
                "wszystko na miejscu w trybie Tunel",
                settings_with_server(),
                Distribution::Tunnel,
                &["gemini_api_key"],
                None,
            ),
        ];
        for (name, settings, mode, keys, expected) in cases {
            let controller = controller_with_keys(keys);
            let preflight = start_problem(&settings, mode, |key| controller.has_secret(key));
            let started = controller.start(mode, None, &settings);
            assert_eq!(
                started.as_ref().err(),
                preflight.as_ref().err(),
                "{name}: start i sprawdzenie różnią się"
            );
            match expected {
                Some(fragment) => {
                    let error = preflight.expect_err(name);
                    assert!(error.contains(fragment), "{name}: {error}");
                    assert_eq!(controller.status().state, "error", "{name}");
                }
                None => {
                    preflight.expect(name);
                    assert_eq!(started.expect(name).state, "live", "{name}");
                    controller.stop();
                }
            }
        }
    }

    #[test]
    fn preflight_while_live_judges_the_settings_only() {
        let controller = controller_with_keys(&["gemini_api_key", "broadcaster_token"]);
        start(&controller, Distribution::Server).expect("start");
        // Przed zatrzymaniem transmisji okno pyta o zmianę trybu: sama transmisja nie jest oceniana.
        let settings = settings_with_server();
        assert!(
            start_problem(&settings, Distribution::Tunnel, |key| controller
                .has_secret(key))
            .is_ok()
        );
        assert_eq!(controller.status().state, "live");
        controller.stop();
    }

    #[test]
    fn online_secret_values_never_reach_settings_debug_or_errors() {
        let secret = "tajny-klucz-gemini-667";
        let controller = BroadcastController::new();
        controller.set_secret("gemini_api_key", secret).unwrap();

        let settings = Settings::default();
        assert!(!format!("{settings:?}").contains(secret), "Debug ustawień");
        assert!(
            !serde_json::to_string(&settings).unwrap().contains(secret),
            "settings.json"
        );

        let stages = OnlineStages {
            preset: online_stages::OnlinePreset::Custom,
            mt: online_stages::MtProvider::OpenRouter,
            ..OnlineStages::default()
        };
        let error = online_stages::validate(&stages, |key| controller.has_secret(key))
            .expect_err("brak klucza OpenRouter");
        assert!(error.contains("OpenRouter"), "{error}");
        assert!(
            !error.contains(secret),
            "klucz w komunikacie błędu: {error}"
        );
    }

    #[test]
    fn secret_keys_are_validated_stored_and_never_leak() {
        assert!(ALLOWED_SECRET_KEYS.contains(&"soniox_api_key"));
        assert!(is_allowed_secret_key("openrouter_api_key"));
        assert!(!is_allowed_secret_key("nieznany_klucz"));

        let controller = BroadcastController::new();
        for key in ALLOWED_SECRET_KEYS {
            assert!(!controller.has_secret(key));
            controller
                .set_secret(key, &format!("wartość-{key}"))
                .expect("zapis dozwolonego klucza");
            assert!(controller.has_secret(key));
        }
        assert!(controller.set_secret("nieznany_klucz", "x").is_err());
        assert!(!controller.has_secret("nieznany_klucz"));
        assert!(controller.clear_secret("nieznany_klucz").is_err());

        let secret = SecretString::new("tajna-wartosc");
        assert_eq!(format!("{secret:?}"), "[REDACTED]");
        assert!(!format!("{secret:?}").contains("tajna-wartosc"));
        let memory = MemorySecretStore::default();
        memory
            .set("soniox_api_key", &SecretString::new("tajna-wartosc"))
            .unwrap();
        assert!(!format!("{memory:?}").contains("tajna-wartosc"));

        let status_json = serde_json::to_string(&controller.status()).unwrap();
        assert!(!status_json.contains("wartość-soniox_api_key"));
        let settings_json = serde_json::to_string(&Settings::default()).unwrap();
        for key in ALLOWED_SECRET_KEYS {
            assert!(!settings_json.contains(key));
        }

        for key in ALLOWED_SECRET_KEYS {
            controller.clear_secret(key).expect("usunięcie klucza");
            assert!(!controller.has_secret(key));
        }
    }

    #[test]
    fn inspect_local_models_reports_disk_usage() {
        let dir = temp_dir("models");
        let empty = inspect_local_models(&dir, false);
        assert_eq!(empty.models.len(), MODELS.len());
        assert_eq!(empty.total_disk_bytes, 0);
        assert_eq!(
            empty.total_expected_bytes,
            MODELS.iter().map(|spec| spec.size).sum::<u64>()
        );
        assert!(empty.models.iter().all(|model| !model.downloaded));
        assert!(!empty.downloading);

        fs::create_dir_all(&dir).unwrap();
        let first = &MODELS[0];
        fs::write(dir.join(first.file), vec![0u8; 10]).unwrap();
        let second = &MODELS[1];
        fs::write(dir.join(format!("{}.part", second.file)), vec![0u8; 5]).unwrap();

        let filled = inspect_local_models(&dir, true);
        let first_dto = filled
            .models
            .iter()
            .find(|model| model.key == first.key)
            .unwrap();
        assert!(first_dto.downloaded);
        assert_eq!(first_dto.disk_bytes, 10);
        let second_dto = filled
            .models
            .iter()
            .find(|model| model.key == second.key)
            .unwrap();
        assert!(!second_dto.downloaded);
        assert_eq!(second_dto.disk_bytes, 5);
        assert_eq!(filled.total_disk_bytes, 15);
        assert!(filled.downloading);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unknown_audio_device_is_a_clear_error_without_panic() {
        let mut settings = Settings::default();
        let available = vec!["mic-1".to_string()];
        let error = apply_selected_device(&mut settings, &available, "brak-takiego").unwrap_err();
        assert!(error.contains("Nie znaleziono urządzenia wejściowego"));
        assert!(error.contains("brak-takiego"));
        assert_eq!(settings.selected_device_id, None);
        apply_selected_device(&mut settings, &available, "mic-1").expect("znane urządzenie");
        assert_eq!(settings.selected_device_id.as_deref(), Some("mic-1"));

        let controller = BroadcastController::new();
        let error = controller
            .start_audio_test(Some("brak-takiego".to_string()))
            .unwrap_err();
        assert!(error.contains("brak-takiego"));
        let status = controller.audio_test_status();
        assert!(!status.active);
        assert!(status.error.is_some());
    }

    #[test]
    fn leaving_local_mode_during_start_discards_engines() {
        use broadcaster::local_adapters::WaitPolicy;
        let controller = BroadcastController::default();
        let empty = || {
            LocalEngines::launch(
                Vec::new(),
                WaitPolicy::default(),
                &AtomicBool::new(false),
                &mut |_, _, _| Ok(()),
            )
            .unwrap()
        };
        let cancel = controller.engine_start_cancel();
        // Użytkownik wraca do trybu online, zanim silniki się podniosły.
        controller.stop_local_engines();
        let error = controller
            .install_local_engines(empty(), &cancel)
            .unwrap_err();
        assert_eq!(error, ENGINE_START_CANCELLED);
        assert!(!controller.local_engines_running());
        let cancel = controller.engine_start_cancel();
        controller.install_local_engines(empty(), &cancel).unwrap();
        assert!(controller.local_engines_running());
    }

    #[test]
    fn dead_engine_is_not_reported_as_running() {
        use broadcaster::local_adapters::{EngineCommand, WaitPolicy};
        let controller = BroadcastController::default();
        let (binary, args) = if cfg!(windows) {
            ("cmd", vec!["/C", "exit", "0"])
        } else {
            ("/bin/sh", vec!["-c", "exit 0"])
        };
        let engines = LocalEngines::launch(
            vec![EngineCommand {
                name: "mt",
                binary: binary.into(),
                args: args.into_iter().map(String::from).collect(),
                port: 41_008,
            }],
            WaitPolicy::default(),
            &AtomicBool::new(false),
            &mut |process, _, _| {
                while process.is_running() {
                    std::thread::sleep(Duration::from_millis(5));
                }
                Ok(())
            },
        )
        .unwrap();
        let cancel = controller.engine_start_cancel();
        controller.install_local_engines(engines, &cancel).unwrap();
        assert!(!controller.local_engines_running());
    }

    #[test]
    fn shutdown_waits_until_the_starting_thread_cleans_up() {
        let controller = Arc::new(BroadcastController::default());
        let cleaned = Arc::new(AtomicBool::new(false));
        let (ready_tx, ready_rx) = std::sync::mpsc::channel();
        let worker = {
            let (controller, cleaned) = (Arc::clone(&controller), Arc::clone(&cleaned));
            std::thread::spawn(move || {
                let cancel = controller.engine_start_cancel();
                let _one_start = controller.engine_start.lock().unwrap();
                ready_tx.send(()).unwrap();
                while !cancel.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(5));
                }
                // Tyle trwa zatrzymanie procesów po anulowaniu.
                std::thread::sleep(Duration::from_millis(200));
                cleaned.store(true, Ordering::SeqCst);
            })
        };
        ready_rx.recv().unwrap();
        controller.shutdown();
        assert!(
            cleaned.load(Ordering::SeqCst),
            "procesy zostałyby sierotami"
        );
        worker.join().unwrap();
    }

    #[test]
    fn gpu_gate_blocks_local_mode_without_gpu() {
        let missing = GpuStatus {
            available: false,
            name: None,
            reason: "brak karty NVIDIA".to_string(),
        };
        let error = gpu_gate(&missing).unwrap_err();
        assert!(error.contains("brak GPU: brak karty NVIDIA"), "{error}");
        assert!(error.contains("karty graficznej"), "{error}");
        let present = GpuStatus {
            available: true,
            name: Some("RTX 4060".to_string()),
            reason: "wykryto kartę NVIDIA".to_string(),
        };
        assert_eq!(gpu_gate(&present), Ok(()));
    }

    #[test]
    fn gpu_detection_returns_a_status_without_panic() {
        let status = detect_gpu_status();
        assert!(!status.reason.is_empty());
        if status.available {
            assert!(status.name.as_deref().is_some_and(|name| !name.is_empty()));
        }
        let dto: GpuStatusDto = status.into();
        assert!(!dto.reason.is_empty());
        assert_eq!(dto.available, dto.name.is_some());
    }

    #[test]
    fn translation_pause_flag_is_shared_and_reset_on_stop() {
        let controller = BroadcastController::new();
        assert!(!controller.translation_paused());
        let flag = controller.translation_pause_flag();
        controller.set_translation_paused(true);
        assert!(flag.load(Ordering::Relaxed));
        assert!(controller.translation_paused());
        controller.stop();
        assert!(!controller.translation_paused());
    }

    #[test]
    fn instalacja_blokuje_start_pobieranie_modeli_i_druga_instalacje() {
        let controller = online_controller();
        let install = controller.begin_install().expect("bramka wolna");

        let start_error = start(&controller, Distribution::Tunnel).unwrap_err();
        assert!(start_error.contains("instalacji"), "{start_error}");
        let download_error = controller.begin_model_download().unwrap_err();
        assert!(download_error.contains("instalacji"), "{download_error}");
        let engines_error = controller.ensure_engines_allowed().unwrap_err();
        assert!(engines_error.contains("instalacji"), "{engines_error}");
        let second_error = controller.begin_install().err().expect("druga instalacja");
        assert!(second_error.contains("Instalacja"), "{second_error}");

        drop(install);
        assert!(controller.ensure_engines_allowed().is_ok());
        assert!(controller.begin_model_download().is_ok());
        assert!(start(&controller, Distribution::Tunnel).is_ok());
        controller.stop();
    }

    #[test]
    fn bramka_instalacji_zwalniana_po_bledzie() {
        let controller = BroadcastController::new();
        let attempt = || -> Result<(), String> {
            let _install = controller.begin_install()?;
            Err("błąd instalacji".to_string())
        };
        assert!(attempt().is_err());
        assert!(controller.begin_install().is_ok());
    }

    #[test]
    fn instalacja_odmawiana_podczas_transmisji() {
        let controller = BroadcastController::new();
        let transmission = controller.distribution.start().expect("start transmisji");
        let error = controller
            .begin_install()
            .err()
            .expect("blokada transmisji");
        assert!(error.contains("transmisji"), "{error}");
        drop(transmission);
        assert!(controller.begin_install().is_ok());
    }
}
