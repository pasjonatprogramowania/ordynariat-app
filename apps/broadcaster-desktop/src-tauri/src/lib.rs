//! Okno i ustawienia aplikacji nadawcy (ADR-0109).
//!
//! Ustawienia są walidowane enumami i zapisywane w katalogu konfiguracji systemu;
//! potok transmisji jest w bibliotece `apps/broadcaster`.

use crate::sidecar::{check_program, resolve_sidecar};
use broadcast::computer_check::{CheckLog, CheckProgress, CheckResultDto, SavedCheck};
use broadcast::{BroadcastController, BroadcastPreview, BroadcastStatus, PREVIEW_INTERVAL};
use broadcaster::capture::{CaptureError, InputDeviceInfo, list_input_devices, set_input_channel};
use broadcaster::local_adapters::{
    EngineModels, EnginePaths, GpuStatus, LocalEngines, Placement, find_integrated_gpu,
    free_ram_mib,
};
use broadcaster::models::{
    DownloadError, EngineSpec, LIGHT_TRANSLATOR, MODELS, ModelSpec, Progress, Sources,
    download_model, engine_spec, ensure_engine, installed_engine,
};
use broadcaster::sink::{IcecastAddress, SinkError};
use online_stages::OnlineStages;
use qrcode::QrCode;
use qrcode::render::svg;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager};

mod broadcast;
pub mod online_stages;
mod player;
mod resources;
mod sidecar;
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
    /// Urządzenie wejściowe: mikrofon, karta USB albo gniazdo jack. Rodzaju nie rozróżniamy,
    /// bo nazwa urządzenia go nie zdradza (#962); `usb` i `jack` są w starszych ustawieniach.
    #[serde(alias = "usb", alias = "jack")]
    Microphone,
    /// Odtwarzacz w oknie: plik z dysku albo link (ADR-0146).
    File,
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
    /// Kanał wejścia wybrany ręcznie (od 1); `None` = najgłośniejszy kanał.
    #[serde(default)]
    pub input_channel: Option<u16>,
    /// Etapy trybu online: provider STT, MT i TTS (bez kluczy API).
    #[serde(default)]
    pub online: OnlineStages,
    /// Adres aplikacji pielgrzyma (`https://…`) dla linku parowania (ADR-0114).
    #[serde(default)]
    pub app_url: Option<String>,
    /// Adres serwera nadawczego ingest (`https://…`) dla trybu Serwer (ADR-0115).
    #[serde(default)]
    pub server_url: Option<String>,
    /// Czy obok dziennika sesji zapisywać dźwięk z wejścia (ADR-0146).
    #[serde(default)]
    pub save_audio: bool,
    /// Czy tłumaczyć na zintegrowanej grafice AMD albo Intel (próba, ADR-0158).
    #[serde(default)]
    pub integrated_gpu: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            audio_source: AudioSource::Microphone,
            translation: TranslationMode::MachineOnline,
            distribution: Distribution::Server,
            selected_device_id: None,
            input_channel: None,
            online: OnlineStages::new_install(),
            app_url: None,
            server_url: None,
            save_audio: false,
            integrated_gpu: false,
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
    if settings.audio_source == AudioSource::File && settings.translation == TranslationMode::Voice
    {
        return Err(
            "Plik lub link działa tylko z tłumaczeniem maszynowym. Zmień źródło albo tłumaczenie."
                .to_string(),
        );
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

/// Wejściowe urządzenie audio dla listy w UI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AudioDeviceDto {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    /// Liczba kanałów; 0 = nieznana.
    pub channels: u16,
}

/// Przedział wykrytej mowy na osi czasu testu mikrofonu.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AudioTestSpanDto {
    pub start_s: f32,
    pub end_s: f32,
}

/// Stan 10-sekundowego testu mikrofonu dla UI (bez próbek audio).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AudioTestStatusDto {
    pub active: bool,
    pub phase: String,
    pub device_id: Option<String>,
    pub elapsed_s: f32,
    pub duration_s: f32,
    pub progress_ratio: f32,
    pub level_ratio: f32,
    pub rms_dbfs: Option<f32>,
    pub complete: bool,
    pub error: Option<String>,
    pub verdict: Option<String>,
    pub verdict_title: Option<String>,
    pub verdict_advice: Option<String>,
    pub verdict_note: Option<String>,
    pub used_filter: bool,
    pub has_raw_audio: bool,
    pub has_filtered_audio: bool,
    pub spans: Vec<AudioTestSpanDto>,
}

impl Default for AudioTestStatusDto {
    fn default() -> Self {
        Self {
            active: false,
            phase: "idle".to_string(),
            device_id: None,
            elapsed_s: 0.0,
            duration_s: AUDIO_TEST_DURATION_S,
            progress_ratio: 0.0,
            level_ratio: 0.0,
            rms_dbfs: None,
            complete: false,
            error: None,
            verdict: None,
            verdict_title: None,
            verdict_advice: None,
            verdict_note: None,
            used_filter: false,
            has_raw_audio: false,
            has_filtered_audio: false,
            spans: Vec::new(),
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
    /// Zdanie dla nadawcy: jaka karta i co policzy procesor.
    pub summary: String,
}

impl GpuStatusDto {
    fn new(status: &GpuStatus, placement: Placement) -> Self {
        let card = match &status.name {
            Some(name) => format!("Karta graficzna: {name}."),
            None => format!("Karta graficzna niedostępna: {}.", status.reason),
        };
        let on_cpu = placement.cpu_stages();
        let mut summary = card;
        if !on_cpu.is_empty() {
            summary += &format!(" Procesor policzy: {}.", on_cpu.join(", "));
        }
        if !placement.tts_on_gpu {
            summary += " Polski głos będzie inny niż na karcie.";
        }
        if placement.light_mt {
            summary += " Tłumaczy lżejszy model.";
        }
        Self { summary }
    }
}

/// Procent pobrania 0–100 (bez dzielenia przez zero).
pub fn progress_percent(downloaded: u64, total: u64) -> u8 {
    if total == 0 {
        return 0;
    }
    ((downloaded.min(total) * 100) / total).min(100) as u8
}

/// Modele, które należą do tego komputera (albo wszystkie do skopiowania na inny).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ModelSelection {
    gpu_available: bool,
    card_mt: bool,
    large_mt: bool,
    light_mt: bool,
    all: bool,
}

impl ModelSelection {
    /// Zestaw według karty graficznej.
    pub fn for_gpu(gpu: &GpuStatus) -> Self {
        let placement = Placement::for_gpu(gpu);
        Self {
            gpu_available: gpu.available,
            // Zajęta karta może się zwolnić przed mszą, więc jej tłumacz zostaje na liście.
            card_mt: gpu.available || placement.mt_on_gpu,
            large_mt: placement.large_mt,
            light_mt: !placement.mt_on_gpu,
            all: false,
        }
    }

    /// Zestaw przy działających silnikach o podziale `running`: ich pamięć karty liczy się jak wolna.
    pub fn for_running(gpu: &GpuStatus, running: Placement) -> Self {
        let gpu = GpuStatus {
            free_mib: gpu.free_mib.map(|free| free + running.card_mib()),
            ..gpu.clone()
        };
        Self::for_gpu(&gpu)
    }

    /// Pełna lista `MODELS` do skopiowania na inny komputer.
    pub fn all() -> Self {
        Self {
            gpu_available: true,
            card_mt: true,
            large_mt: true,
            light_mt: true,
            all: true,
        }
    }

    fn includes(self, spec: &ModelSpec) -> bool {
        if self.all {
            return true;
        }
        match spec.key {
            "asr" | "tts" | "tts-codec" => self.gpu_available,
            "mt" => self.card_mt,
            "mt-large" => self.large_mt,
            LIGHT_TRANSLATOR => self.light_mt,
            _ => true,
        }
    }
}

/// Modele tego komputera w kolejności `MODELS`; plik już pobrany zostaje na liście.
fn wanted_models(
    models_dir: &Path,
    selection: ModelSelection,
) -> impl Iterator<Item = &'static ModelSpec> + '_ {
    MODELS
        .iter()
        .filter(move |spec| selection.includes(spec) || model_file(models_dir, spec.key).is_ok())
}

/// Spis modeli w katalogu: rozmiar na dysku (także plików `.part`) i obecność pliku końcowego.
///
/// Plik końcowy powstaje dopiero po weryfikacji SHA-256, więc jego istnienie
/// oznacza pobrany model.
pub fn inspect_local_models(
    models_dir: &Path,
    downloading: bool,
    selection: ModelSelection,
) -> LocalModelsStatusDto {
    let models: Vec<LocalModelDto> = wanted_models(models_dir, selection)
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

/// Stan bez karty graficznej z powodem.
#[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
fn no_gpu(reason: &str) -> GpuStatus {
    GpuStatus {
        available: false,
        name: None,
        reason: reason.to_string(),
        free_mib: None,
        shared_memory: false,
        integrated: None,
    }
}

/// Karta z odpowiedzi `nvidia-smi` w postaci „nazwa, wolne MiB”; bierze pierwszą.
#[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
fn parse_nvidia_smi(output: &str) -> GpuStatus {
    let line = output.lines().next().unwrap_or_default();
    let (name, free) = line.rsplit_once(',').unwrap_or((line, ""));
    let name = name.trim();
    if name.is_empty() {
        return no_gpu("nvidia-smi nie zwrócił nazwy karty");
    }
    GpuStatus {
        available: true,
        name: Some(name.to_string()),
        reason: "wykryto kartę NVIDIA".to_string(),
        free_mib: free.trim().parse().ok(),
        shared_memory: false,
        integrated: None,
    }
}

/// Wykrywa kartę graficzną: Apple Silicon (Metal) albo NVIDIA przez `nvidia-smi`.
///
/// Brak narzędzia lub jego błąd to zwykły stan „brak GPU” z powodem, bez paniki.
pub fn detect_gpu_status() -> GpuStatus {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        GpuStatus {
            available: true,
            name: Some("Apple Silicon (Metal)".to_string()),
            reason: "wykryto Apple Silicon".to_string(),
            free_mib: broadcaster::local_adapters::free_shared_memory_mib(),
            shared_memory: true,
            integrated: None,
        }
    }
    #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
    match broadcaster::local_adapters::hide_console(&mut std::process::Command::new("nvidia-smi"))
        .args([
            "--query-gpu=name,memory.free",
            "--format=csv,noheader,nounits",
        ])
        .output()
    {
        Ok(output) if output.status.success() => {
            parse_nvidia_smi(&String::from_utf8_lossy(&output.stdout))
        }
        Ok(_) => no_gpu("nvidia-smi zgłosił błąd"),
        Err(_) => no_gpu("brak karty NVIDIA (nvidia-smi nie jest dostępny)"),
    }
}

/// Karta do podziału silników: Apple albo NVIDIA, a bez nich zintegrowana grafika, gdy
/// użytkownik ją włączył i silnik tłumacza jest już na dysku (ADR-0158).
fn card_for_engines(status: GpuStatus, settings: &Settings, engines_dir: &Path) -> GpuStatus {
    if status.available || !settings.integrated_gpu {
        return status;
    }
    engine_spec("mt")
        .and_then(|spec| installed_engine(spec, engines_dir))
        .and_then(|server| find_integrated_gpu(&server))
        .unwrap_or(status)
}

/// [`card_for_engines`] z zapisanymi ustawieniami tej aplikacji.
fn detect_card(app: &tauri::AppHandle) -> Result<GpuStatus, String> {
    let settings = SettingsStore::new(settings_path(app)?).load();
    let engines = engines_dir(app)?;
    Ok(card_for_engines(detect_gpu_status(), &settings, &engines))
}

/// Zapisuje wybrane urządzenie w ustawieniach; nieznane urządzenie to czytelny błąd.
/// Ręczny wybór kanału dotyczył poprzedniego urządzenia, więc nowe zaczyna od automatycznego.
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
    if settings.selected_device_id.as_deref() != Some(device_id) {
        settings.input_channel = None;
    }
    settings.selected_device_id = Some(device_id.to_string());
    Ok(())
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

fn sessions_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("sesje"))
        .map_err(|error| error.to_string())
}

/// Nazwa dziennika z czasu podanego przez okno: Rust bez dodatkowej biblioteki nie zna
/// strefy czasowej. Tylko cyfry, `-` i `_`, więc nie wyjdzie poza folder.
fn session_name(started_at: &str) -> Option<String> {
    let allowed = |c: char| c.is_ascii_digit() || c == '-' || c == '_';
    (started_at.len() == 19 && started_at.chars().all(allowed)).then(|| started_at.to_string())
}

/// Dziennik sesji i ostatnie fragmenty dla okna (ADR-0146).
#[derive(Debug, Clone, Serialize)]
struct SessionLogDto {
    folder: String,
    error: Option<String>,
    steps: Vec<broadcaster::session_log::Row>,
}

#[tauri::command]
fn get_session_log(
    app: tauri::AppHandle,
    controller: tauri::State<BroadcastController>,
) -> Result<SessionLogDto, String> {
    Ok(SessionLogDto {
        folder: sessions_dir(&app)?.display().to_string(),
        error: controller.log_error(),
        steps: broadcaster::session_log::rows(),
    })
}

/// Zużycie zasobów programu i wczytane modele (ADR-0163).
// `async`: odczyt karty uruchamia program, więc nie może zatrzymać okna.
#[tauri::command(async)]
fn get_resources(
    controller: tauri::State<BroadcastController>,
    meter: tauri::State<std::sync::Mutex<resources::Meter>>,
) -> Result<resources::ResourcesDto, String> {
    if controller.computer_check_progress().running {
        return Err(RESOURCES_PAUSED.to_string());
    }
    let mut meter = meter
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    Ok(meter.read(controller.loaded_models()))
}

/// Lista procesów i sprawdzanie karty zakłóciłyby pomiar.
const RESOURCES_PAUSED: &str = "Trwa próba komputera. Odczyt wróci po jej końcu.";

/// Otwiera folder dzienników w menedżerze plików systemu.
#[tauri::command]
fn open_session_folder(app: tauri::AppHandle) -> Result<(), String> {
    let folder = sessions_dir(&app)?;
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let program = if cfg!(windows) {
        "explorer"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    std::process::Command::new(program)
        .arg(&folder)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Nie udało się otworzyć folderu: {error}"))
}

/// Dźwięk z odtwarzacza: surowe próbki `f32` w treści żądania.
#[tauri::command]
fn push_player_audio(
    controller: tauri::State<BroadcastController>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => {
            controller.player().push(bytes);
            Ok(())
        }
        tauri::ipc::InvokeBody::Json(_) => Err("Oczekiwano surowego dźwięku.".to_string()),
    }
}

/// Pobiera dźwięk spod linku i oddaje go odtwarzaczowi w oknie.
#[tauri::command]
async fn fetch_link(url: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        player::fetch_link(&sidecar::resolve_sidecar("yt-dlp", None), &url)
            .map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|error| error.to_string())?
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
    // Po Stop zamknięcie transmisji idzie w tle i nie blokuje zapisu ani zmiany urządzenia.
    if controller.is_broadcasting() {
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
    store.save(&settings).map_err(|error| error.to_string())?;
    // Działa od razu, także w trakcie transmisji.
    set_input_channel(settings.input_channel);
    Ok(())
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

/// Zamienia wynik odczytu urządzeń na listę dla okna.
///
/// Błąd odczytu zostaje błędem: pusta lista zamiast niego kasowałaby w oknie dobrą listę.
fn audio_devices_dto(
    devices: Result<Vec<InputDeviceInfo>, CaptureError>,
) -> Result<Vec<AudioDeviceDto>, String> {
    let devices =
        devices.map_err(|error| format!("Nie udało się odczytać listy urządzeń audio: {error}"))?;
    Ok(devices
        .into_iter()
        .map(|device| AudioDeviceDto {
            id: device.id,
            name: device.name,
            is_default: device.is_default,
            channels: device.channels,
        })
        .collect())
}

#[tauri::command]
fn list_audio_devices() -> Result<Vec<AudioDeviceDto>, String> {
    audio_devices_dto(list_input_devices())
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

/// Startuje transmisję. Wolne kroki (urządzenie, silniki, tunel) idą w wątku roboczym;
/// ta komenda wraca dopiero po starcie, a okno dowiaduje się o `Connecting` z `get_status`.
///
/// `cloudflared_bin` to ścieżka podana przez okno; `null` znaczy szukanie programu.
#[tauri::command]
async fn start_broadcast(
    app: tauri::AppHandle,
    mode: Distribution,
    cloudflared_bin: Option<String>,
    started_at: Option<String>,
) -> Result<BroadcastStatus, String> {
    let settings = SettingsStore::new(settings_path(&app)?).load();
    set_input_channel(settings.input_channel);
    let log_name = started_at.as_deref().and_then(session_name);
    let explicit = cloudflared_bin
        .map(|path| path.trim().to_string())
        .filter(|path| !path.is_empty())
        .map(PathBuf::from);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let controller = handle.state::<BroadcastController>();
        if let (Ok(folder), Some(name)) = (sessions_dir(&handle), log_name) {
            controller.plan_session_log(folder, name, version(handle.clone()));
        }
        if let Ok(dir) = models_dir(&handle) {
            controller.set_models_dir(dir);
        }
        controller.start(mode, explicit.as_deref(), &settings)
    })
    .await
    .map_err(|error| error.to_string())?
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

/// Zmienia tryb dystrybucji; w trakcie transmisji buduje nowe wyjście w wątku roboczym.
#[tauri::command]
async fn switch_distribution(
    app: tauri::AppHandle,
    mode: Distribution,
) -> Result<BroadcastStatus, String> {
    let settings = SettingsStore::new(settings_path(&app)?).load();
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let controller = handle.state::<BroadcastController>();
        controller.switch_distribution(mode, &settings)
    })
    .await
    .map_err(|error| error.to_string())?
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
    if controller.is_broadcasting() {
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
    set_input_channel(settings.input_channel);
    Ok(settings)
}

fn mic_test_mode_from_settings(settings: &Settings) -> broadcaster::mic_test::MicTestMode {
    use broadcaster::mic_test::MicTestMode;
    use online_stages::OnlinePreset;
    match settings.translation {
        TranslationMode::MachineLocal => MicTestMode::Local,
        TranslationMode::Voice => MicTestMode::Voice,
        TranslationMode::MachineOnline => match settings.online.preset {
            OnlinePreset::OpenRouterSpeech => MicTestMode::OpenRouterSpeech,
            OnlinePreset::SpeechToSpeech => MicTestMode::Voice,
            // Ten sam filtr szumu i cięcie co w trybie lokalnym (ADR-0164).
            OnlinePreset::OpenRouter => MicTestMode::Local,
            OnlinePreset::Gemini | OnlinePreset::Custom => MicTestMode::Online,
        },
    }
}

#[tauri::command]
fn start_audio_test(
    app: tauri::AppHandle,
    controller: tauri::State<BroadcastController>,
    device_id: Option<String>,
    mode: Option<String>,
) -> Result<AudioTestStatusDto, String> {
    let settings = SettingsStore::new(settings_path(&app)?).load();
    set_input_channel(settings.input_channel);
    let test_mode = match mode.as_deref() {
        Some(code) => broadcaster::mic_test::MicTestMode::from_code(code),
        None => mic_test_mode_from_settings(&settings),
    };
    let denoiser_path = if test_mode == broadcaster::mic_test::MicTestMode::Local {
        models_dir(&app)
            .ok()
            .and_then(|dir| model_file(&dir, "denoiser").ok())
    } else {
        None
    };
    controller.start_audio_test_with_mode(device_id, test_mode, denoiser_path)
}

#[tauri::command]
fn get_audio_test_audio(
    controller: tauri::State<BroadcastController>,
    filtered: bool,
) -> Result<Vec<u8>, String> {
    controller.audio_test_audio(filtered)
}

#[tauri::command]
fn get_audio_test_status(controller: tauri::State<BroadcastController>) -> AudioTestStatusDto {
    controller.audio_test_status()
}

#[tauri::command]
fn stop_audio_test(controller: tauri::State<BroadcastController>) -> AudioTestStatusDto {
    controller.stop_audio_test()
}

// `async`: sprawdzenie karty uruchamia program, więc nie może zatrzymać okna.
#[tauri::command(async)]
fn list_local_models(
    app: tauri::AppHandle,
    controller: tauri::State<BroadcastController>,
) -> Result<LocalModelsStatusDto, String> {
    Ok(inspect_local_models(
        &models_dir(&app)?,
        controller.is_downloading_models(),
        current_model_selection(&controller, false),
    ))
}

/// Jakie modele należą do tego komputera; działające silniki same zajmują RAM i kartę, więc wtedy
/// liczy się podział, z którym ruszyły.
fn current_model_selection(controller: &BroadcastController, all: bool) -> ModelSelection {
    if all {
        return ModelSelection::all();
    }
    let gpu = detect_gpu_status();
    match controller.local_placement() {
        Some(running) => ModelSelection::for_running(&gpu, running),
        None => ModelSelection::for_gpu(&gpu),
    }
}

// `async`: sprawdzenie karty uruchamia program, więc nie może zatrzymać okna.
#[tauri::command(async)]
fn check_gpu_status(
    app: tauri::AppHandle,
    controller: tauri::State<BroadcastController>,
) -> Result<GpuStatusDto, String> {
    let status = detect_card(&app)?;
    let models = models_dir(&app)?;
    // Działające silniki same zajmują kartę, więc wolna pamięć nic już o nich nie mówi.
    let placement = controller.local_placement().unwrap_or_else(|| {
        let (placement, free_ram) = (Placement::for_gpu(&status), free_ram_mib());
        if ["mt", LIGHT_TRANSLATOR]
            .iter()
            .any(|key| model_file(&models, key).is_ok())
        {
            with_downloaded_models(placement, &models, free_ram)
        } else {
            // Przed pobraniem modeli okno mówi o tych, które program pobierze.
            placement.with_light_mt(true, free_ram)
        }
    });
    Ok(GpuStatusDto::new(&status, placement))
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

/// Program silnika; brakujący pobiera i pokazuje postęp w oknie.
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
    engine_spec(key).ok_or_else(|| format!("Brak silnika {key} dla tej platformy."))
}

/// Skąd bierze się program silnika.
enum EngineSource {
    /// Pobierany przy pierwszym użyciu.
    Download(&'static EngineSpec),
    /// Dołączony do aplikacji.
    Bundled(PathBuf),
}

impl EngineSource {
    /// Program rozpoznawania mowy na macOS jest w paczce aplikacji (ADR-0140),
    /// bo whisper.cpp go nie wydaje; pozostałe silniki są pobierane.
    fn find(key: &str) -> Result<Self, String> {
        if cfg!(target_os = "macos") && key.starts_with("stt") {
            let program = resolve_sidecar("whisper-server", None);
            check_program(&program, "whisper-server", "rozpoznaje mowę")?;
            return Ok(Self::Bundled(program));
        }
        platform_engine(key).map(Self::Download)
    }

    fn binary(
        self,
        engines_dir: &Path,
        cancel: &AtomicBool,
        handle: &tauri::AppHandle,
    ) -> Result<PathBuf, String> {
        match self {
            Self::Download(spec) => engine_binary(spec, engines_dir, cancel, handle),
            Self::Bundled(program) => Ok(program),
        }
    }
}

/// Podział bez etapów karty, których plików nie ma na dysku (ADR-0142): liczy je procesor.
/// Tłumacza na procesor wybiera z tego, co jest na dysku i mieści się w wolnym RAM-ie.
fn with_downloaded_models(
    placement: Placement,
    models_dir: &Path,
    free_ram: Option<u64>,
) -> Placement {
    let has = |key: &str| model_file(models_dir, key).is_ok();
    let has_light = has(LIGHT_TRANSLATOR);
    // Bez obu plików zostaje karta, a start powie, czego brakuje.
    let mt_on_gpu =
        placement.mt_on_gpu && (placement.integrated.is_some() || has("mt") || !has_light);
    Placement {
        stt_on_gpu: placement.stt_on_gpu && has("asr"),
        tts_on_gpu: placement.tts_on_gpu && has("tts") && has("tts-codec"),
        mt_on_gpu,
        large_mt: mt_on_gpu && placement.large_mt && has("mt-large"),
        ..placement
    }
    .with_light_mt(has_light, free_ram)
}

/// Plik małego tłumacza dla podziału: pełny albo lżejszy (ADR-0162).
fn small_translator_file(models_dir: &Path, placement: Placement) -> Result<PathBuf, String> {
    if !placement.light_mt {
        return model_file(models_dir, "mt");
    }
    model_file(models_dir, LIGHT_TRANSLATOR).map_err(|_| {
        "Brak tłumacza na dysku. Zamknij inne programy albo pobierz modele lokalne jeszcze raz."
            .to_string()
    })
}

fn resolve_engine_paths(
    engines_dir: &Path,
    models_dir: &Path,
    placement: Placement,
    cancel: &AtomicBool,
    handle: &tauri::AppHandle,
) -> Result<(EnginePaths, EngineModels), String> {
    // Najpierw to, czego nie da się pobrać: brak silnika na tę platformę, potem brak modeli.
    let (stt, mt, tts) = (
        placement
            .stt_on_gpu
            .then(|| EngineSource::find("stt"))
            .transpose()?,
        EngineSource::find("mt")?,
        placement
            .tts_on_gpu
            .then(|| EngineSource::find("tts"))
            .transpose()?,
    );
    // Modele na procesor są potrzebne zawsze: przejmują pracę, gdy karta zawiedzie.
    for spec in MODELS
        .iter()
        .filter(|spec| spec.key.starts_with("cpu-voice"))
    {
        model_file(models_dir, spec.key)?;
    }
    let gpu_voice_file = |key: &str| match tts {
        Some(_) => model_file(models_dir, key),
        None => Ok(PathBuf::new()),
    };
    let models = EngineModels {
        denoiser: model_file(models_dir, "denoiser")?,
        stt: if placement.stt_on_gpu {
            model_file(models_dir, "asr")?
        } else {
            PathBuf::new()
        },
        stt_cpu: model_file(models_dir, "asr-cpu")?,
        stt_cpu_audio: model_file(models_dir, "asr-cpu-audio")?,
        mt: small_translator_file(models_dir, placement)?,
        mt_large: if placement.large_mt {
            model_file(models_dir, "mt-large")?
        } else {
            PathBuf::new()
        },
        tts: gpu_voice_file("tts")?,
        tts_codec: gpu_voice_file("tts-codec")?,
        cpu_voice: models_dir.to_path_buf(),
    };
    let paths = EnginePaths {
        stt: stt
            .map(|stt| stt.binary(engines_dir, cancel, handle))
            .transpose()?,
        mt: mt.binary(engines_dir, cancel, handle)?,
        tts: tts
            .map(|tts| tts.binary(engines_dir, cancel, handle))
            .transpose()?,
    };
    Ok((paths, models))
}

/// Uruchamia silniki trybu lokalnego na prośbę użytkownika: zostają też po próbie komputera.
#[tauri::command]
async fn start_local_engines(
    app: tauri::AppHandle,
    controller: tauri::State<'_, BroadcastController>,
) -> Result<(), String> {
    controller.claim_local_engines();
    launch_local_engines(app.clone(), controller).await
}

/// Uruchamia silniki trybu lokalnego na karcie i procesorze (ADR-0134); pobiera brakujące
/// binarki w tle, więc okno nie czeka na rozpakowanie archiwów.
async fn launch_local_engines(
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
        if controller.local_engines_ready() {
            return Ok(());
        }
        // Czekaj, aż poprzednia transmisja i stare silniki zwolnią pamięć karty przed pomiarem.
        controller.wait_for_teardowns(&cancel)?;
        controller.ensure_engines_allowed()?;
        if controller.local_engines_ready() {
            return Ok(());
        }
        let free_ram = free_ram_mib();
        let placement = Placement::for_gpu(&detect_card(&handle)?);
        let placement = with_downloaded_models(placement, &models, free_ram);
        // Przed szukaniem pliku: gdy nie mieści się nawet lżejszy zestaw, plik nie pomoże.
        placement
            .check_ram(free_ram)
            .map_err(|error| error.to_string())?;
        let (paths, models) = resolve_engine_paths(&engines, &models, placement, &cancel, &handle)?;
        let local = LocalEngines::start(&paths, &models, placement, detect_gpu_status, &cancel)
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
    controller.leave_local_mode();
}

fn computer_check_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("computer-check.json"))
        .map_err(|error| error.to_string())
}

/// Zaczyna próbę komputera (issue #971) i wraca od razu; postęp podaje `get_computer_check`.
///
/// `started_at` to czas komputera z okna: nazwa dziennika i data wyniku.
#[tauri::command]
fn start_computer_check(
    app: tauri::AppHandle,
    controller: tauri::State<BroadcastController>,
    started_at: String,
) -> Result<(), String> {
    let settings = SettingsStore::new(settings_path(&app)?).load();
    let path = computer_check_path(&app)?;
    let log = CheckLog {
        // Osobno: powtarzane próby nie mogą wypchnąć dzienników mszy (zostaje ich 10).
        folder: sessions_dir(&app)?.join("proby"),
        name: session_name(&started_at).ok_or("Nieprawidłowy czas próby.")?,
        app_version: version(app.clone()),
    };
    controller.begin_computer_check()?;
    let handle = app.clone();
    let spawned = std::thread::Builder::new()
        .name("computer-check".to_string())
        .spawn(move || {
            let launch = || {
                let controller = handle.state::<BroadcastController>();
                tauri::async_runtime::block_on(launch_local_engines(handle.clone(), controller))
            };
            handle.state::<BroadcastController>().run_computer_check(
                &settings,
                log,
                launch,
                |saved| {
                    saved
                        .save(&path)
                        .map_err(|error| format!("Nie udało się zapisać wyniku próby: {error}"))
                },
            );
        });
    if let Err(error) = spawned {
        let message = format!("Nie udało się uruchomić próby komputera: {error}");
        controller.finish_computer_check(Some(message.clone()));
        return Err(message);
    }
    Ok(())
}

#[tauri::command]
fn cancel_computer_check(controller: tauri::State<BroadcastController>) {
    controller.cancel_computer_check();
}

/// Postęp trwającej próby albo wynik ostatniej.
#[derive(Debug, Clone, Serialize)]
struct ComputerCheckDto {
    progress: CheckProgress,
    result: Option<CheckResultDto>,
}

// `async`: sprawdzenie karty uruchamia program, więc nie może zatrzymać okna.
#[tauri::command(async)]
fn get_computer_check(
    app: tauri::AppHandle,
    controller: tauri::State<BroadcastController>,
) -> Result<ComputerCheckDto, String> {
    let progress = controller.computer_check_progress();
    // W trakcie próby okno pyta często: sprawdzanie karty zakłóciłoby pomiar.
    let saved = if progress.running {
        None
    } else {
        SavedCheck::load(&computer_check_path(&app)?)
    };
    let result = match saved {
        Some(saved) => {
            let models = models_dir(&app)?;
            // Bez działających silników: podział, z którym by ruszyły.
            let placement = match controller.local_placement() {
                Some(running) => running,
                None => {
                    let placement = Placement::for_gpu(&detect_card(&app)?);
                    with_downloaded_models(placement, &models, free_ram_mib())
                }
            };
            Some(CheckResultDto::new(&saved, placement))
        }
        None => None,
    };
    Ok(ComputerCheckDto { progress, result })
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
    all: bool,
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
            let selection = current_model_selection(&handle.state::<BroadcastController>(), all);
            let mut models: Vec<&'static ModelSpec> = wanted_models(&dir, selection).collect();
            // Najpierw modele procesora, potem karty; w każdej grupie kolejność `MODELS`.
            models.sort_by_key(|spec| matches!(spec.key, "asr" | "tts" | "tts-codec" | "mt-large"));
            for spec in models {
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

/// Co [`PREVIEW_INTERVAL`] wysyła do okna podgląd, jeśli się zmienił. Przy okazji czyta stan,
/// więc transmisja, która skończyła się sama, przechodzi w błąd nawet bez odpytywania okna.
fn publish_previews(handle: tauri::AppHandle) {
    let mut last: Option<BroadcastPreview> = None;
    loop {
        std::thread::sleep(PREVIEW_INTERVAL);
        let controller = handle.state::<BroadcastController>();
        let _ = controller.status();
        let preview = controller.preview();
        if last.as_ref() != Some(&preview) {
            // Błąd emit (np. zamknięte okno) nie zatrzymuje podglądu.
            let _ = handle.emit("broadcast://preview", &preview);
            last = Some(preview);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(BroadcastController::with_os_keyring())
        .manage(std::sync::Mutex::new(resources::Meter::default()))
        .setup(|app| {
            let handle = app.handle().clone();
            std::thread::Builder::new()
                .name("broadcast-preview".to_string())
                .spawn(move || publish_previews(handle))?;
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
            get_audio_test_audio,
            stop_audio_test,
            list_local_models,
            check_gpu_status,
            start_local_engines,
            stop_local_engines,
            start_computer_check,
            cancel_computer_check,
            get_computer_check,
            download_local_models,
            cancel_model_download,
            get_session_log,
            get_resources,
            open_session_folder,
            push_player_audio,
            fetch_link
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                window.state::<BroadcastController>().shutdown();
            }
        })
        .build(tauri::generate_context!())
        .expect("nie można uruchomić aplikacji")
        .run(|app, event| {
            // macOS: „Zakończ” z menu (Cmd+Q) nie zamyka okna, tylko od razu kończy program.
            if let tauri::RunEvent::Exit = event {
                app.state::<BroadcastController>().shutdown();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use broadcaster::server_sink::{MemorySecretStore, SecretStore, SecretString};
    use std::time::Duration;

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
    /// Zależności są fałszywe, więc test nie otwiera mikrofonu ani nie wysyła do sieci.
    fn online_controller() -> BroadcastController {
        let controller = crate::broadcast::tests::controller();
        controller
            .set_secret("gemini_api_key", "klucz-testowy")
            .unwrap();
        controller
    }

    /// Ustawienia z adresem serwera nadawczego na pętli zwrotnej (bez sieci, port zamknięty).
    fn settings_with_server() -> Settings {
        Settings {
            server_url: Some("http://127.0.0.1:9".to_string()),
            online: OnlineStages {
                preset: online_stages::OnlinePreset::Gemini,
                ..OnlineStages::default()
            },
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

    /// Kontroler z zapisanymi sekretami o podanych nazwach kluczy (zależności fałszywe).
    fn controller_with_keys(keys: &[&str]) -> BroadcastController {
        let controller = crate::broadcast::tests::controller();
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
            audio_source: AudioSource::File,
            input_channel: Some(2),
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
        let controller = crate::broadcast::tests::controller();
        controller
            .switch_distribution(Distribution::Tunnel, &Settings::default())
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
        assert_eq!(legacy.audio_source, AudioSource::Microphone);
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
        let controller = crate::broadcast::tests::controller();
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
        let controller = crate::broadcast::tests::controller();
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
        let controller = crate::broadcast::tests::controller();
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
        let controller = crate::broadcast::tests::controller();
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
        let controller = crate::broadcast::tests::controller();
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

    #[test]
    fn old_settings_json_without_new_fields_uses_defaults() {
        let old = r#"{"audio_source":"usb","translation":"voice","distribution":"tunnel"}"#;
        let settings: Settings = serde_json::from_str(old).expect("stary JSON ustawień");
        assert_eq!(settings.audio_source, AudioSource::Microphone);
        assert_eq!(settings.translation, TranslationMode::Voice);
        assert_eq!(settings.distribution, Distribution::Tunnel);
        assert_eq!(settings.selected_device_id, None);
        assert_eq!(settings.input_channel, None);
        assert_eq!(settings.online, OnlineStages::default());
        // Oba dawne rodzaje wejścia znaczą to samo: urządzenie wejściowe.
        let jack = old.replace("usb", "jack");
        let settings: Settings = serde_json::from_str(&jack).expect("stary JSON ustawień");
        assert_eq!(settings.audio_source, AudioSource::Microphone);
    }

    #[test]
    fn old_settings_json_with_online_provider_keeps_other_fields() {
        let old = r#"{"audio_source":"usb","translation":"voice","distribution":"tunnel",
            "online_provider":"google_cloud","app_url":"https://app.example.org"}"#;
        let settings: Settings = serde_json::from_str(old).expect("stary JSON ustawień");
        assert_eq!(settings.audio_source, AudioSource::Microphone);
        assert_eq!(settings.translation, TranslationMode::Voice);
        assert_eq!(settings.distribution, Distribution::Tunnel);
        assert_eq!(settings.app_url.as_deref(), Some("https://app.example.org"));
        assert_eq!(settings.online, OnlineStages::default());
    }

    #[test]
    fn online_start_without_keys_fails_and_the_next_start_works() {
        let controller = crate::broadcast::tests::controller();
        let settings = settings_with_server();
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
        let controller = crate::broadcast::tests::controller();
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

        let controller = crate::broadcast::tests::controller();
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

    fn gpu(available: bool, free_mib: Option<u64>) -> GpuStatus {
        GpuStatus {
            available,
            name: available.then(|| "NVIDIA GeForce RTX 4060".to_string()),
            reason: "test".to_string(),
            free_mib,
            shared_memory: false,
            integrated: None,
        }
    }

    fn model_keys(dir: &Path, selection: ModelSelection) -> Vec<&'static str> {
        inspect_local_models(dir, false, selection)
            .models
            .iter()
            .map(|model| {
                MODELS
                    .iter()
                    .find(|spec| spec.key == model.key)
                    .unwrap()
                    .key
            })
            .collect()
    }

    #[test]
    fn models_only_for_a_weak_computer_omit_card_models() {
        let dir = temp_dir("models-no-card");
        let keys = model_keys(&dir, ModelSelection::for_gpu(&gpu(false, None)));
        for key in ["mt", "mt-large", "asr", "tts", "tts-codec"] {
            assert!(
                !keys.contains(&key),
                "{key} nie powinien być na liście: {keys:?}"
            );
        }
        for key in [
            "denoiser",
            "asr-cpu",
            "asr-cpu-audio",
            LIGHT_TRANSLATOR,
            "cpu-voice-duration",
        ] {
            assert!(keys.contains(&key), "brak modelu procesora {key}: {keys:?}");
        }
    }

    #[test]
    fn a_large_card_lists_every_model_except_the_light_translator() {
        let dir = temp_dir("models-large-card");
        let keys = model_keys(&dir, ModelSelection::for_gpu(&gpu(true, Some(8192))));
        let expected: Vec<&str> = MODELS
            .iter()
            .map(|spec| spec.key)
            .filter(|key| *key != LIGHT_TRANSLATOR)
            .collect();
        assert_eq!(keys, expected);
    }

    /// Zajęta karta może się zwolnić przed mszą, a jeśli nie, tłumaczy procesor.
    #[test]
    fn a_busy_card_lists_both_small_translators() {
        let dir = temp_dir("models-busy-card");
        let keys = model_keys(&dir, ModelSelection::for_gpu(&gpu(true, Some(2_000))));
        assert!(
            keys.contains(&"mt") && keys.contains(&LIGHT_TRANSLATOR),
            "{keys:?}"
        );
    }

    #[test]
    fn a_medium_card_has_voice_models_but_not_the_large_translator() {
        let dir = temp_dir("models-medium-card");
        let keys = model_keys(&dir, ModelSelection::for_gpu(&gpu(true, Some(6144))));
        assert!(!keys.contains(&"mt-large"), "{keys:?}");
        assert!(keys.contains(&"tts"), "{keys:?}");
        assert!(keys.contains(&"tts-codec"), "{keys:?}");
        if MODELS.iter().any(|spec| spec.key == "asr") {
            assert!(keys.contains(&"asr"), "{keys:?}");
        }
    }

    #[test]
    fn a_card_connected_later_adds_models_and_present_files_stay_listed() {
        let dir = temp_dir("models-card-later");
        let no_card = ModelSelection::for_gpu(&gpu(false, None));
        let before = model_keys(&dir, no_card);
        assert!(!before.contains(&"tts"), "{before:?}");
        let after = model_keys(&dir, ModelSelection::for_gpu(&gpu(true, Some(8192))));
        for key in ["asr", "tts", "tts-codec", "mt-large"] {
            if MODELS.iter().any(|spec| spec.key == key) {
                assert!(after.contains(&key), "karta dodaje {key}: {after:?}");
            }
        }
        let tts = MODELS.iter().find(|spec| spec.key == "tts").unwrap();
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(tts.file), b"x").unwrap();
        let with_file = model_keys(&dir, no_card);
        assert!(
            with_file.contains(&"tts"),
            "pobrany plik zostaje: {with_file:?}"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    /// Mutacja: bez doliczenia pamięci własnych silników duży tłumacz znika z listy pobierania.
    #[test]
    fn running_engines_do_not_hide_the_large_translator() {
        let dir = temp_dir("models-running");
        let empty_card = gpu(true, Some(8_192));
        let on_cpu = Placement::for_gpu(&gpu(false, None));
        let small_on_card = Placement {
            large_mt: false,
            ..Placement::for_gpu(&empty_card)
        };
        // Zostało na karcie: mały tłumacz zajmuje 2250 MiB; z rozpoznaniem i głosem 5050 MiB.
        let only_translator = Placement {
            mt_on_gpu: true,
            ..on_cpu
        };
        for (free, running) in [
            (8_192, on_cpu),
            (8_192 - 2_250, only_translator),
            (8_192 - small_on_card.card_mib(), small_on_card),
        ] {
            let selection = ModelSelection::for_running(&gpu(true, Some(free)), running);
            assert!(
                model_keys(&dir, selection).contains(&"mt-large"),
                "{running:?}"
            );
        }
        let small_card =
            ModelSelection::for_running(&gpu(true, Some(6_144 - 2_250)), only_translator);
        assert!(!model_keys(&dir, small_card).contains(&"mt-large"));
    }

    #[test]
    fn downloading_all_lists_every_model() {
        let dir = temp_dir("models-all");
        let keys = model_keys(&dir, ModelSelection::all());
        let expected: Vec<&str> = MODELS.iter().map(|spec| spec.key).collect();
        assert_eq!(keys, expected);
    }

    #[test]
    fn inspect_local_models_reports_disk_usage() {
        let dir = temp_dir("models");
        let empty = inspect_local_models(&dir, false, ModelSelection::all());
        assert_eq!(empty.models.len(), MODELS.len());
        assert_eq!(empty.total_disk_bytes, 0);
        assert_eq!(
            empty.total_expected_bytes,
            MODELS.iter().map(|spec| spec.size).sum::<u64>()
        );
        assert!(empty.models.iter().all(|model| !model.downloaded));
        assert!(!empty.downloading);

        let first = &MODELS[0];
        // Filtr szumu leży w podkatalogu, jak w swoim repozytorium.
        fs::create_dir_all(dir.join(first.file).parent().unwrap()).unwrap();
        fs::write(dir.join(first.file), vec![0u8; 10]).unwrap();
        let second = &MODELS[1];
        fs::write(dir.join(format!("{}.part", second.file)), vec![0u8; 5]).unwrap();

        let filled = inspect_local_models(&dir, true, ModelSelection::all());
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
        settings.input_channel = Some(2);
        apply_selected_device(&mut settings, &available, "mic-1").expect("to samo urządzenie");
        assert_eq!(settings.input_channel, Some(2));
        let other = vec!["usb-1".to_string()];
        apply_selected_device(&mut settings, &other, "usb-1").expect("inne urządzenie");
        assert_eq!(settings.input_channel, None);

        let controller = crate::broadcast::tests::controller();
        let error = controller
            .start_audio_test(Some("brak-takiego".to_string()))
            .unwrap_err();
        assert!(error.contains("brak-takiego"));
        let status = controller.audio_test_status();
        assert!(!status.active);
        assert!(status.error.is_some());
    }

    /// Odczyt listy urządzeń: błąd sprzętu nie może udawać pustej listy (okno skasowałoby dobrą).
    #[test]
    fn audio_device_read_error_is_not_an_empty_list() {
        let error = CaptureError::StreamFailed("brak gospodarza audio".to_string());
        let message = audio_devices_dto(Err(error)).unwrap_err();
        assert!(message.contains("Nie udało się odczytać listy urządzeń audio"));

        assert_eq!(audio_devices_dto(Ok(Vec::new())).unwrap(), Vec::new());
        let devices = vec![InputDeviceInfo {
            id: "usb-1".to_string(),
            name: "Karta USB".to_string(),
            is_default: true,
            channels: 18,
        }];
        assert_eq!(
            audio_devices_dto(Ok(devices)).unwrap(),
            vec![AudioDeviceDto {
                id: "usb-1".to_string(),
                name: "Karta USB".to_string(),
                is_default: true,
                channels: 18,
            }]
        );
    }

    #[test]
    fn leaving_local_mode_during_start_discards_engines() {
        use broadcaster::local_adapters::WaitPolicy;
        let controller = crate::broadcast::tests::controller();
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
        let controller = crate::broadcast::tests::controller();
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
        let controller = Arc::new(crate::broadcast::tests::controller());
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

    #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
    #[test]
    fn free_card_memory_is_read_from_nvidia_smi() {
        let gpu = parse_nvidia_smi("NVIDIA GeForce RTX 4060, 7249\r\nInna, 100\r\n");
        assert_eq!(gpu.name.as_deref(), Some("NVIDIA GeForce RTX 4060"));
        assert_eq!(gpu.free_mib, Some(7249));
        assert!(!gpu.shared_memory);
        let unknown = parse_nvidia_smi("NVIDIA GeForce RTX 4060, [N/A]");
        assert!(unknown.available);
        assert_eq!(unknown.free_mib, None);
        assert!(!parse_nvidia_smi("").available);
    }

    /// Po aktualizacji aplikacji bez sieci na dysku jest tylko mały tłumacz: msza musi ruszyć.
    #[test]
    fn a_missing_larger_translator_does_not_stop_the_start() {
        let dir = temp_dir("mt-large");
        let placement = Placement {
            // Dla Linuksa nie ma modelu mowy na kartę.
            stt_on_gpu: cfg!(not(target_os = "linux")),
            tts_on_gpu: true,
            mt_on_gpu: true,
            large_mt: true,
            light_mt: false,
            shared_memory: false,
            integrated: None,
        };
        let small = Placement {
            large_mt: false,
            ..placement
        };
        fs::create_dir_all(&dir).unwrap();
        for spec in MODELS {
            if ["asr", "tts", "tts-codec"].contains(&spec.key) {
                fs::write(dir.join(spec.file), b"x").unwrap();
            }
        }
        assert_eq!(with_downloaded_models(placement, &dir, None), small);
        let large = MODELS.iter().find(|spec| spec.key == "mt-large").unwrap();
        fs::write(dir.join(large.file), b"x").unwrap();
        assert_eq!(with_downloaded_models(placement, &dir, None), placement);
        assert_eq!(with_downloaded_models(small, &dir, None), small);
    }

    /// Karta podłączona po pobraniu modeli: etapy bez plików liczy procesor zamiast błędu startu.
    #[test]
    fn stages_without_card_models_run_on_the_processor() {
        let dir = temp_dir("card-without-models");
        fs::create_dir_all(&dir).unwrap();
        let add = |key: &str| {
            // Na Linuksie listy nie ma pozycji `asr`: mowę rozpoznaje tam procesor.
            for spec in MODELS.iter().filter(|spec| spec.key == key) {
                fs::write(dir.join(spec.file), b"x").unwrap();
            }
        };
        let full = Placement::for_gpu(&gpu(true, Some(8_192)));
        let on_card = |placement: Placement| {
            let placement = with_downloaded_models(placement, &dir, None);
            (placement.stt_on_gpu, placement.tts_on_gpu)
        };
        assert_eq!(on_card(full), (false, false));
        add("asr");
        add("tts");
        assert_eq!(on_card(full), (full.stt_on_gpu, false), "głos bez kodeka");
        add("tts-codec");
        assert_eq!(on_card(full), (full.stt_on_gpu, true));
        let _ = fs::remove_dir_all(&dir);
    }

    /// Bez karty tłumaczy lżejszy model (ADR-0162); inny plik zastępuje go, gdy jego nie ma.
    #[test]
    fn the_translator_follows_the_card_and_the_files_on_disk() {
        let dir = temp_dir("mt-light");
        fs::create_dir_all(&dir).unwrap();
        let add = |key: &str| {
            let spec = MODELS.iter().find(|spec| spec.key == key).unwrap();
            fs::write(dir.join(spec.file), b"x").unwrap();
        };
        let none = Placement::for_gpu(&gpu(false, None));
        let card = Placement::for_gpu(&gpu(true, Some(8_192)));
        let planned = |placement, free| with_downloaded_models(placement, &dir, free);

        let light = planned(none, Some(3_584));
        let missing = small_translator_file(&dir, light).unwrap_err();
        assert!(missing.contains("pobierz modele"), "{missing}");
        assert!(
            planned(card, None).mt_on_gpu,
            "bez plików powie o tym start"
        );

        add("mt");
        let full = planned(none, Some(16_000));
        assert!(!full.light_mt, "po aktualizacji bez sieci tłumaczy pełny");
        assert!(planned(none, Some(3_584)).light_mt, "pełny się nie mieści");
        let file = |placement| small_translator_file(&dir, placement).unwrap();
        assert_eq!(file(full), dir.join("Hy-MT2-1.8B-Q8_0.gguf"));

        add(LIGHT_TRANSLATOR);
        let light = planned(none, Some(16_000));
        assert!(light.light_mt);
        assert_eq!(file(light), dir.join("Hy-MT2-1.8B-Q4_K_M.gguf"));
        assert!(planned(card, None).mt_on_gpu);
        assert!(no_card_summary(light).contains("lżejszy model"));
        assert!(!no_card_summary(full).contains("lżejszy model"));

        // Karta podłączona po pobraniu modeli na procesor.
        fs::remove_file(dir.join("Hy-MT2-1.8B-Q8_0.gguf")).unwrap();
        let integrated = Placement::for_gpu(&GpuStatus {
            integrated: Some(1),
            shared_memory: true,
            ..gpu(true, Some(16_000))
        });
        let laptop = planned(integrated, Some(16_000));
        assert_eq!(
            laptop.integrated,
            Some(1),
            "opcja działa bez pełnego tłumacza"
        );
        assert!(laptop.mt_on_gpu && laptop.light_mt);
        let later = planned(card, None);
        assert!(!later.mt_on_gpu && !later.large_mt && later.light_mt);
        let _ = fs::remove_dir_all(&dir);
    }

    fn no_card_summary(placement: Placement) -> String {
        let status = GpuStatus {
            available: false,
            name: None,
            reason: "test".to_string(),
            free_mib: None,
            shared_memory: false,
            integrated: None,
        };
        GpuStatusDto::new(&status, placement).summary
    }

    #[test]
    fn window_says_what_the_processor_will_do() {
        let placement = |on_gpu: bool| Placement {
            stt_on_gpu: true,
            tts_on_gpu: on_gpu,
            mt_on_gpu: on_gpu,
            large_mt: on_gpu,
            light_mt: false,
            shared_memory: false,
            integrated: None,
        };
        let card = GpuStatus {
            available: true,
            name: Some("RTX 4060".to_string()),
            reason: "wykryto kartę NVIDIA".to_string(),
            free_mib: Some(7000),
            shared_memory: false,
            integrated: None,
        };
        assert_eq!(
            GpuStatusDto::new(&card, placement(true)).summary,
            "Karta graficzna: RTX 4060."
        );
        assert_eq!(
            GpuStatusDto::new(&card, placement(false)).summary,
            "Karta graficzna: RTX 4060. Procesor policzy: tłumaczenie, głos. \
             Polski głos będzie inny niż na karcie."
        );
    }

    /// ADR-0158: bez zgody użytkownika, bez silnika na dysku albo z niedziałającym silnikiem
    /// program zachowuje się jak bez karty. Pole nie trafia do starszych plików ustawień.
    #[test]
    fn the_integrated_card_is_off_until_the_user_and_the_engine_allow_it() {
        let old = serde_json::json!({
            "audio_source": "microphone",
            "translation": "machine_local",
            "distribution": "server",
        });
        let old: Settings = serde_json::from_value(old).unwrap();
        assert!(!old.integrated_gpu && !Settings::default().integrated_gpu);

        let dir = temp_dir("integrated-gpu");
        let none = GpuStatus {
            available: false,
            name: None,
            reason: "brak karty".to_string(),
            free_mib: None,
            shared_memory: false,
            integrated: None,
        };
        let allowed = Settings {
            integrated_gpu: true,
            ..Settings::default()
        };
        let card = |status: &GpuStatus, settings| card_for_engines(status.clone(), settings, &dir);
        assert_eq!(card(&none, &allowed), none, "silnika nie ma na dysku");
        if let Some(spec) = engine_spec("mt") {
            let folder = dir.join(format!("{}-{}", spec.key, spec.version));
            fs::create_dir_all(&folder).unwrap();
            fs::write(folder.join(spec.binary), b"x").unwrap();
            assert_eq!(card(&none, &allowed), none, "silnik nie działa");
        }
        let nvidia = GpuStatus {
            available: true,
            name: Some("RTX 4060".to_string()),
            ..none.clone()
        };
        assert_eq!(card(&nvidia, &allowed), nvidia, "NVIDIA bez zmian");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn gpu_detection_returns_a_status_without_panic() {
        let status = detect_gpu_status();
        assert!(!status.reason.is_empty());
        assert_eq!(status.available, status.name.is_some());
        let apple = cfg!(all(target_os = "macos", target_arch = "aarch64"));
        assert_eq!(status.shared_memory, apple);
        assert!(
            !apple || status.free_mib.is_some(),
            "Mac podaje wolną pamięć"
        );
    }

    #[test]
    fn translation_pause_flag_is_shared_and_reset_on_stop() {
        let controller = crate::broadcast::tests::controller();
        let settings = crate::broadcast::tests::tunnel_voice_settings();
        controller
            .start(Distribution::Tunnel, None, &settings)
            .expect("start");
        crate::broadcast::tests::wait_until("transmisja trwa", || {
            controller.status().state == "live"
        });
        assert!(!controller.translation_paused());
        let flag = controller.translation_pause_flag();
        controller.set_translation_paused(true);
        assert!(flag.load(Ordering::Relaxed));
        assert!(controller.translation_paused());
        controller.stop();
        assert!(!controller.translation_paused());
        crate::broadcast::tests::wait_until("zamknięcie transmisji", || !controller.is_live());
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
        let controller = crate::broadcast::tests::controller();
        let attempt = || -> Result<(), String> {
            let _install = controller.begin_install()?;
            Err("błąd instalacji".to_string())
        };
        assert!(attempt().is_err());
        assert!(controller.begin_install().is_ok());
    }

    #[test]
    fn instalacja_odmawiana_podczas_transmisji() {
        let controller = crate::broadcast::tests::controller();
        let transmission = controller.slot.try_start().expect("start transmisji");
        let error = controller
            .begin_install()
            .err()
            .expect("blokada transmisji");
        assert!(error.contains("transmisji"), "{error}");
        drop(transmission);
        assert!(controller.begin_install().is_ok());
    }
}
