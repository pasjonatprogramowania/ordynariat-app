//! Okno i ustawienia aplikacji nadawcy (ADR-0109).
//!
//! Ustawienia są walidowane enumami i zapisywane w katalogu konfiguracji systemu;
//! potok transmisji jest w bibliotece `apps/broadcaster`.

use broadcaster::capture::{AudioDeviceKind, list_input_devices};
use broadcaster::cloudflared::Cloudflared;
use broadcaster::distribution::{Distribution as CoreDistribution, DistributionMode};
use broadcaster::mp3_sidecar::generate_session_token;
use broadcaster::pipeline::{Stats, Step};
use broadcaster::server_sink::{MemorySecretStore, SecretStore, SecretString};
use broadcaster::session::BroadcastGuard;
use broadcaster::tunnel::TunnelServer;
use broadcaster::voice::{Level, VoiceStats};
use qrcode::QrCode;
use qrcode::render::svg;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Emitter, Manager};

/// Klucz tokenu nadawcy w magazynie sekretów.
const BROADCASTER_TOKEN: &str = "broadcaster_token";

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
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            audio_source: AudioSource::Microphone,
            translation: TranslationMode::MachineOnline,
            distribution: Distribution::Server,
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
    pub tunnel_qr_svg: Option<String>,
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

/// Kod QR adresu tunelu jako SVG.
pub fn render_qr_svg(url: &str) -> Result<String, String> {
    let code = QrCode::new(url.as_bytes()).map_err(|error| error.to_string())?;
    Ok(code
        .render::<svg::Color>()
        .min_dimensions(180, 180)
        .dark_color(svg::Color("#171A1B"))
        .light_color(svg::Color("#FFFFFF"))
        .build())
}

/// Jedna transmisja: gniazdo, serwer tunelu, proces cloudflared i stan.
///
/// Tokeny są trzymane wyłącznie w [`MemorySecretStore`] w pamięci procesu:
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
    secrets: MemorySecretStore,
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
            secrets: MemorySecretStore::default(),
        }
    }
}

impl BroadcastController {
    pub fn new() -> Self {
        Self::default()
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
        let tunnel_qr_svg = tunnel_url
            .as_deref()
            .and_then(|url| render_qr_svg(url).ok());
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
            tunnel_qr_svg,
            listeners,
            error,
        }
    }

    /// Zapisuje sekret w pamięci; wartość nie jest nigdzie zwracana.
    pub fn set_secret(&self, key: &str, value: &str) -> Result<(), String> {
        self.secrets
            .set(key, &SecretString::new(value))
            .map_err(|error| error.to_string())
    }

    /// Czy sekret istnieje i nie jest pusty.
    pub fn has_secret(&self, key: &str) -> bool {
        matches!(
            self.secrets.get(key),
            Ok(Some(secret)) if !secret.is_empty()
        )
    }

    /// Usuwa sekret; brak klucza nie jest błędem.
    pub fn clear_secret(&self, key: &str) -> Result<(), String> {
        self.secrets.delete(key).map_err(|error| error.to_string())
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
    /// W trybie Serwer wymagany jest zapisany token nadawcy; w trybie Tunelu
    /// powstaje serwer strumienia i (opcjonalnie) proces `cloudflared`.
    pub fn start(
        &self,
        mode: Distribution,
        cloudflared_bin: Option<&Path>,
    ) -> Result<BroadcastStatus, String> {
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
                if !self.has_secret(BROADCASTER_TOKEN) {
                    drop(guard);
                    let message =
                        "Wpisz i zapisz token nadawcy przed startem trybu Serwer.".to_string();
                    *self.state.lock().unwrap_or_else(|error| error.into_inner()) =
                        BroadcastState::Error(message.clone());
                    return Err(message);
                }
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

    /// Zatrzymuje proces tunelu, serwer, czyści adres i zwalnia gniazdo.
    pub fn stop(&self) -> BroadcastStatus {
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
        self.reset_preview();
        self.status()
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
        let _ = self.stop();
    }
}

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join("settings.json"))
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

#[tauri::command]
fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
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
fn get_preview(controller: tauri::State<BroadcastController>) -> BroadcastPreview {
    controller.preview()
}

#[tauri::command]
fn start_broadcast(
    controller: tauri::State<BroadcastController>,
    mode: Distribution,
    cloudflared_bin: Option<String>,
) -> Result<BroadcastStatus, String> {
    controller.start(mode, cloudflared_bin.as_deref().map(Path::new))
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(BroadcastController::new())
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
            version,
            list_audio_devices,
            set_secret,
            has_secret,
            clear_secret,
            get_status,
            get_preview,
            start_broadcast,
            stop_broadcast,
            switch_distribution
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                let _ = window.state::<BroadcastController>().stop();
            }
        })
        .run(tauri::generate_context!())
        .expect("nie można uruchomić aplikacji");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_store(name: &str) -> SettingsStore {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("test-tmp-{}-{}", std::process::id(), name));
        let _ = fs::remove_dir_all(&dir);
        SettingsStore::new(dir.join("settings.json"))
    }

    fn cleanup(store: &SettingsStore) {
        if let Some(dir) = store.path.parent() {
            let _ = fs::remove_dir_all(dir);
        }
    }

    #[test]
    fn saves_and_loads_settings() {
        let store = temp_store("roundtrip");
        let settings = Settings {
            audio_source: AudioSource::Usb,
            translation: TranslationMode::Voice,
            distribution: Distribution::Tunnel,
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
        let controller = BroadcastController::new();
        controller
            .set_secret(BROADCASTER_TOKEN, "token-testowy")
            .unwrap();
        let first = controller.start(Distribution::Server, None).expect("start");
        assert_eq!(first.state, "live");
        assert_eq!(
            controller.start(Distribution::Server, None).unwrap_err(),
            "Transmisja już trwa."
        );
        controller.stop();
    }

    #[test]
    fn switch_distribution_blocked_while_live_and_works_after_stop() {
        let controller = BroadcastController::new();
        controller
            .set_secret(BROADCASTER_TOKEN, "token-testowy")
            .unwrap();
        controller.start(Distribution::Server, None).expect("start");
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
        let controller = BroadcastController::new();
        let started = controller.start(Distribution::Tunnel, None).expect("start");
        assert_eq!(started.state, "live");
        assert!(started.tunnel_url.is_some());
        assert!(started.tunnel_qr_svg.is_some());

        let stopped = controller.stop();
        assert_eq!(stopped.state, "stopped");
        assert_eq!(stopped.tunnel_url, None);
        assert_eq!(stopped.tunnel_qr_svg, None);
        assert_eq!(stopped.listeners, 0);

        let again = controller
            .start(Distribution::Tunnel, None)
            .expect("restart");
        assert_eq!(again.state, "live");
        controller.stop();
    }

    #[test]
    fn server_mode_requires_saved_token_and_never_exposes_it() {
        let controller = BroadcastController::new();
        let error = controller.start(Distribution::Server, None).unwrap_err();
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
        let live = controller.start(Distribution::Server, None).expect("start");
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
        let controller = BroadcastController::new();
        controller
            .set_secret(BROADCASTER_TOKEN, "token-testowy")
            .unwrap();
        controller.start(Distribution::Server, None).expect("start");
        let recorded = controller.record_step(
            &Step::Sent(sample_utterance()),
            Stats {
                sent: 4,
                dropped: 2,
                failed: 1,
                sink_errors: 3,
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
}
