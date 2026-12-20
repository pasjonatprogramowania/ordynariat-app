//! Okno i ustawienia aplikacji nadawcy (ADR-0109).
//!
//! Ustawienia są walidowane enumami i zapisywane w katalogu konfiguracji systemu;
//! potok transmisji jest w bibliotece `apps/broadcaster`.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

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
fn save_settings(app: tauri::AppHandle, settings: Settings) -> Result<(), String> {
    SettingsStore::new(settings_path(&app)?)
        .save(&settings)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            load_settings,
            save_settings,
            version
        ])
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
}
