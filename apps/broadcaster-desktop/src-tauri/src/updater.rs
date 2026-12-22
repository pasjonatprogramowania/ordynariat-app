//! Auto-aktualizacja aplikacji nadawcy (ADR-0118).
//!
//! Sprawdzanie i instalacja idą przez `tauri-plugin-updater`, ale wyłącznie z Rust:
//! webview nie dostaje uprawnień do poleceń pluginu. Decyzje (stan, blokady) są
//! czystymi funkcjami, żeby testować je bez Tauri i bez sieci.

use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, Url};
use tauri_plugin_updater::{Updater, UpdaterExt};

use crate::BroadcastController;

/// Stały manifest aktualizacji w GitHub Releases (ADR-0118).
pub const UPDATE_ENDPOINT: &str = "https://github.com/pasjonatprogramowania/ordynariat-app/releases/download/broadcaster-desktop-updates/latest.json";

/// Klucz publiczny wbudowany przy kompilacji; brak lub pusta wartość = updater wyłączony.
pub fn configured_pubkey() -> Option<&'static str> {
    option_env!("TAURI_UPDATER_PUBKEY")
}

/// Limit czasu samego sprawdzenia wersji; pobieranie paczki nie ma sztywnego limitu.
const CHECK_TIMEOUT: Duration = Duration::from_secs(15);

/// Limit czasu nawiązania połączenia (sprawdzenie i pobieranie).
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// Limit bezczynności pobierania: brak danych przez ten czas przerywa transfer.
const READ_TIMEOUT: Duration = Duration::from_secs(30);

/// Odstęp między komunikatami postępu: około 4 na sekundę.
const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);

/// Krótki komunikat o błędzie sieci (nie blokuje transmisji).
const NETWORK_ERROR: &str =
    "Nie udało się sprawdzić aktualizacji. Sprawdź połączenie z internetem i spróbuj ponownie.";

/// Komunikat, gdy w tej kompilacji nie ma klucza publicznego.
const DISABLED_ERROR: &str = "Aktualizacje są niedostępne w tej wersji aplikacji.";

/// Komunikat, gdy pobranie się nie udało (sieć albo serwer).
const DOWNLOAD_ERROR: &str = "Nie udało się pobrać aktualizacji. Spróbuj ponownie.";

/// Komunikat, gdy instalacja się nie udała.
const INSTALL_ERROR: &str = "Nie udało się zainstalować aktualizacji. Spróbuj ponownie.";

/// Komunikat, gdy podpis albo wersja w podpisie nie przeszły weryfikacji.
const VERIFICATION_ERROR: &str =
    "Aktualizacja nie przeszła weryfikacji podpisu i nie została zainstalowana.";

/// Komunikat dla instalacji, której manifest nie obsługuje (deb, MSI, rpm).
pub const MANUAL_UPDATE: &str =
    "Ta instalacja aktualizuje się ręcznie. Pobierz nową wersję ze strony wydań.";

/// Stan aktualizacji zwracany do UI.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UpdateState {
    Disabled,
    None,
    Available,
    /// Instalacja bez paczki w manifeście (deb, MSI, rpm): aktualizacja ręczna.
    Manual,
}

/// Wynik sprawdzenia aktualizacji dla UI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct UpdateCheckDto {
    pub state: UpdateState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
}

/// Postęp pobierania aktualizacji dla okna (bajty).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct UpdateProgressDto {
    pub downloaded: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<u64>,
}

/// Kandydat do aktualizacji z manifestu.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdateCandidate {
    pub version: String,
    pub notes: Option<String>,
}

/// Czy updater jest włączony: klucz publiczny musi istnieć i nie być pusty.
pub fn updater_enabled(pubkey: Option<&str>) -> bool {
    pubkey.is_some_and(|key| !key.trim().is_empty())
}

/// Mapuje wynik sprawdzenia na odpowiedź dla UI (bez sieci).
///
/// Wersja z manifestu nigdy nie jest niższa: plugin domyślnie oferuje tylko
/// wydania nowsze od bieżącego, więc cofanie wersji nie występuje.
pub fn map_update_state(enabled: bool, update: Option<UpdateCandidate>) -> UpdateCheckDto {
    if !enabled {
        return UpdateCheckDto {
            state: UpdateState::Disabled,
            version: None,
            notes: None,
        };
    }
    match update {
        Some(candidate) => UpdateCheckDto {
            state: UpdateState::Available,
            version: Some(candidate.version),
            notes: candidate.notes,
        },
        None => UpdateCheckDto {
            state: UpdateState::None,
            version: None,
            notes: None,
        },
    }
}

/// Stan UI dla błędu sprawdzenia, który nie jest błędem sieci.
///
/// Brak wpisu paczki dla tego rodzaju instalatora (deb, MSI, rpm) oznacza instalację
/// ręczną, a brak opublikowanego manifestu to po prostu brak aktualizacji.
pub fn check_error_dto(error: &tauri_plugin_updater::Error) -> Option<UpdateCheckDto> {
    match error {
        tauri_plugin_updater::Error::TargetsNotFound(_) => Some(UpdateCheckDto {
            state: UpdateState::Manual,
            version: None,
            notes: None,
        }),
        tauri_plugin_updater::Error::ReleaseNotFound => Some(map_update_state(true, None)),
        _ => None,
    }
}

/// Komunikat błędu sprawdzenia: instalacja ręczna i brak manifestu nie są błędem sieci.
fn check_error_message(error: &tauri_plugin_updater::Error) -> String {
    match check_error_dto(error) {
        Some(dto) if dto.state == UpdateState::Manual => MANUAL_UPDATE.to_string(),
        Some(_) => "Brak nowszej wersji do zainstalowania.".to_string(),
        None => NETWORK_ERROR.to_string(),
    }
}

/// Powód blokady instalacji albo `None`, gdy można instalować.
pub fn install_block_reason(is_live: bool, downloading_models: bool) -> Option<&'static str> {
    if is_live {
        return Some(
            "Nie można zainstalować aktualizacji podczas transmisji. Zatrzymaj transmisję i spróbuj ponownie.",
        );
    }
    if downloading_models {
        return Some(
            "Nie można zainstalować aktualizacji podczas pobierania modeli. Poczekaj na zakończenie pobierania.",
        );
    }
    None
}

/// Czy błąd updatera oznacza odrzucony podpis albo wersję w podpisie (a nie sieć).
fn is_verification_error(error: &tauri_plugin_updater::Error) -> bool {
    matches!(
        error,
        tauri_plugin_updater::Error::Minisign(_)
            | tauri_plugin_updater::Error::Base64(_)
            | tauri_plugin_updater::Error::SignatureUtf8(_)
            | tauri_plugin_updater::Error::MissingSignedVersion
            | tauri_plugin_updater::Error::SignedVersionMismatch { .. }
    )
}

/// Komunikat błędu pobierania/instalacji: odrzucony podpis ma własny, wyraźny opis.
fn update_error_message(
    error: &tauri_plugin_updater::Error,
    fallback: &'static str,
) -> &'static str {
    if is_verification_error(error) {
        VERIFICATION_ERROR
    } else {
        fallback
    }
}

/// Buduje updater z kluczem i stałym adresem manifestu (nadpisuje konfigurację pluginu).
fn build_updater(
    app: &tauri::AppHandle,
    pubkey: &str,
    timeout: Option<Duration>,
) -> Result<Updater, String> {
    let endpoint = Url::parse(UPDATE_ENDPOINT).map_err(|_| NETWORK_ERROR.to_string())?;
    let mut builder = app
        .updater_builder()
        .pubkey(pubkey)
        .endpoints(vec![endpoint])
        .map_err(|_| NETWORK_ERROR.to_string())?
        // Pobieranie paczki może trwać dowolnie długo, ale nie może wisieć:
        // limit nawiązania połączenia i bezczynności zamiast limitu całości.
        .configure_client(|client| {
            client
                .connect_timeout(CONNECT_TIMEOUT)
                .read_timeout(READ_TIMEOUT)
        });
    if let Some(timeout) = timeout {
        builder = builder.timeout(timeout);
    }
    builder.build().map_err(|_| NETWORK_ERROR.to_string())
}

/// Sprawdza dostępność nowszej wersji; bez klucza nic nie łączy się z siecią.
pub async fn check(app: &tauri::AppHandle) -> Result<UpdateCheckDto, String> {
    let Some(pubkey) = configured_pubkey() else {
        return Ok(map_update_state(false, None));
    };
    if !updater_enabled(Some(pubkey)) {
        return Ok(map_update_state(false, None));
    }
    let updater = build_updater(app, pubkey, Some(CHECK_TIMEOUT))?;
    let update = match updater.check().await {
        Ok(update) => update,
        Err(error) => {
            return match check_error_dto(&error) {
                Some(dto) => Ok(dto),
                None => Err(NETWORK_ERROR.to_string()),
            };
        }
    };
    Ok(map_update_state(
        true,
        update.map(|update| UpdateCandidate {
            version: update.version,
            notes: update.body,
        }),
    ))
}

/// Wysyła postęp pobierania aktualizacji do GUI (ten sam wzorzec co podgląd transmisji).
fn emit_update_progress(handle: &tauri::AppHandle, progress: UpdateProgressDto) {
    let _ = handle.emit("broadcast://update-progress", &progress);
}

/// Pobiera i instaluje aktualizację po potwierdzeniu w UI.
///
/// Bramka instalacji jest sprawdzana i zajmowana atomowo (odmawia podczas transmisji,
/// startu transmisji, pobierania modeli i drugiej instalacji) i zwalniana po błędzie.
pub async fn install(
    app: &tauri::AppHandle,
    controller: &BroadcastController,
) -> Result<(), String> {
    let _install = controller.begin_install()?;
    let Some(pubkey) = configured_pubkey() else {
        return Err(DISABLED_ERROR.to_string());
    };
    if !updater_enabled(Some(pubkey)) {
        return Err(DISABLED_ERROR.to_string());
    }

    // To samo sprawdzenie co w tle, z tym samym limitem czasu.
    let updater = build_updater(app, pubkey, Some(CHECK_TIMEOUT))?;
    let update = match updater.check().await {
        Ok(update) => update.ok_or_else(|| "Brak nowszej wersji do zainstalowania.".to_string())?,
        Err(error) => return Err(check_error_message(&error)),
    };

    let mut downloaded = 0u64;
    let mut last_progress: Option<Instant> = None;
    let bytes = update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                let now = Instant::now();
                if last_progress.is_none_or(|last| now.duration_since(last) >= PROGRESS_INTERVAL) {
                    last_progress = Some(now);
                    emit_update_progress(app, UpdateProgressDto { downloaded, total });
                }
            },
            || {},
        )
        .await
        .map_err(|error| update_error_message(&error, DOWNLOAD_ERROR).to_string())?;

    // Instalator zamyka aplikację; silniki lokalne (whisper-server, llama-server, tts-server,
    // ffmpeg, cloudflared) mogą działać bez transmisji po wyborze trybu lokalnego.
    controller.shutdown();

    if let Err(error) = update.install(bytes) {
        // NSIS ukrywa okno przed uruchomieniem instalatora; po błędzie wraca ono do użytkownika.
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.set_focus();
        }
        return Err(update_error_message(&error, INSTALL_ERROR).to_string());
    }
    // Windowsowa instalacja kończy proces sama; na pozostałych systemach wznawiamy aplikację.
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn konfiguracja_tauri_wymaga_podpisanej_wersji() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json");
        let updater = conf
            .get("plugins")
            .and_then(|plugins| plugins.get("updater"))
            .expect("sekcja plugins.updater w tauri.conf.json");
        let config: tauri_plugin_updater::Config =
            serde_json::from_value(updater.clone()).expect("konfiguracja updatera");
        assert!(config.require_signed_version);
    }

    #[test]
    fn odrzucony_podpis_ma_wlasny_komunikat() {
        let mismatch = tauri_plugin_updater::Error::SignedVersionMismatch {
            signed: "1.0.0".to_string(),
            announced: "1.1.0".to_string(),
        };
        let missing = tauri_plugin_updater::Error::MissingSignedVersion;
        let network = tauri_plugin_updater::Error::Network("timeout".to_string());
        assert_eq!(
            update_error_message(&mismatch, DOWNLOAD_ERROR),
            VERIFICATION_ERROR
        );
        assert_eq!(
            update_error_message(&missing, DOWNLOAD_ERROR),
            VERIFICATION_ERROR
        );
        assert_eq!(
            update_error_message(&network, DOWNLOAD_ERROR),
            DOWNLOAD_ERROR
        );
        assert_ne!(VERIFICATION_ERROR, NETWORK_ERROR);
    }

    #[test]
    fn disabled_without_key() {
        assert!(!updater_enabled(None));
        assert!(!updater_enabled(Some("")));
        assert!(!updater_enabled(Some("   ")));
        assert!(updater_enabled(Some("RWklucz-testowy")));
    }

    #[test]
    fn maps_states_without_network() {
        let disabled = map_update_state(
            false,
            Some(UpdateCandidate {
                version: "1.2.3".to_string(),
                notes: Some("Opis".to_string()),
            }),
        );
        assert_eq!(disabled.state, UpdateState::Disabled);
        assert_eq!(disabled.version, None);
        assert_eq!(disabled.notes, None);

        let none = map_update_state(true, None);
        assert_eq!(none.state, UpdateState::None);
        assert_eq!(none.version, None);

        let available = map_update_state(
            true,
            Some(UpdateCandidate {
                version: "1.2.3".to_string(),
                notes: Some("Poprawki".to_string()),
            }),
        );
        assert_eq!(available.state, UpdateState::Available);
        assert_eq!(available.version.as_deref(), Some("1.2.3"));
        assert_eq!(available.notes.as_deref(), Some("Poprawki"));
        let json = serde_json::to_value(&available).expect("json");
        assert_eq!(json["state"], "available");
        assert_eq!(json["version"], "1.2.3");
        assert_eq!(serde_json::to_value(&none).expect("json")["state"], "none");
        assert_eq!(
            serde_json::to_value(&disabled).expect("json")["state"],
            "disabled"
        );
    }

    #[test]
    fn brak_paczki_dla_instalatora_to_instalacja_reczna() {
        let manual = check_error_dto(&tauri_plugin_updater::Error::TargetsNotFound(vec![
            "windows-x86_64-nsis".to_string(),
        ]))
        .expect("stan ręczny");
        assert_eq!(manual.state, UpdateState::Manual);
        assert_eq!(
            serde_json::to_value(&manual).expect("json")["state"],
            "manual"
        );

        let none =
            check_error_dto(&tauri_plugin_updater::Error::ReleaseNotFound).expect("brak manifestu");
        assert_eq!(none.state, UpdateState::None);

        let network = tauri_plugin_updater::Error::Network("timeout".to_string());
        assert!(check_error_dto(&network).is_none());
        assert_eq!(check_error_message(&network), NETWORK_ERROR);
    }

    #[test]
    fn refuses_while_live() {
        let reason = install_block_reason(true, false).expect("powód blokady");
        assert!(reason.contains("transmisji"));
    }

    #[test]
    fn refuses_during_model_download() {
        let reason = install_block_reason(false, true).expect("powód blokady");
        assert!(reason.contains("modeli"));
    }

    #[test]
    fn allows_install_when_idle() {
        assert_eq!(install_block_reason(false, false), None);
    }
}
