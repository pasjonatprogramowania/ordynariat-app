//! Okno i ustawienia aplikacji nadawcy (ADR-0109).
//!
//! Ustawienia są walidowane enumami i zapisywane w katalogu konfiguracji systemu;
//! potok transmisji jest w bibliotece `apps/broadcaster`.

use broadcaster::capture::{AudioDeviceKind, list_input_devices};
use broadcaster::cloudflared::Cloudflared;
use broadcaster::distribution::{Distribution as CoreDistribution, DistributionMode};
use broadcaster::mp3_sidecar::generate_session_token;
use broadcaster::server_sink::{MemorySecretStore, SecretStore, SecretString};
use broadcaster::session::BroadcastGuard;
use broadcaster::tunnel::TunnelServer;
use qrcode::QrCode;
use qrcode::render::svg;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::Manager;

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
        .invoke_handler(tauri::generate_handler![
            load_settings,
            save_settings,
            version,
            list_audio_devices,
            set_secret,
            has_secret,
            clear_secret,
            get_status,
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
}
