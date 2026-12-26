//! Programy pomocnicze (ffmpeg, cloudflared) i wybór wejścia audio dla startu.
//!
//! Funkcje są czyste: bez sprzętu, bez sieci i bez uruchamiania programów.

use crate::AudioSource;
use broadcaster::capture::{AudioDeviceKind, InputDeviceInfo};
use std::path::{Path, PathBuf};

/// Katalogi systemowe sprawdzane po katalogu aplikacji (na macOS: Homebrew).
#[cfg(target_os = "macos")]
const SYSTEM_SIDECAR_DIRS: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin"];
/// Poza macOS nie ma dodatkowych katalogów: zostaje katalog aplikacji i PATH.
#[cfg(not(target_os = "macos"))]
const SYSTEM_SIDECAR_DIRS: &[&str] = &[];

/// Ścieżka programu pomocniczego `name`: jawna, potem obok aplikacji, w katalogach
/// systemowych, a na końcu sama nazwa do wyszukania w PATH.
pub fn resolve_sidecar(name: &str, explicit: Option<&Path>) -> PathBuf {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf));
    let system_dirs: Vec<PathBuf> = SYSTEM_SIDECAR_DIRS.iter().map(PathBuf::from).collect();
    resolve_sidecar_in(name, explicit, exe_dir.as_deref(), &system_dirs)
}

/// Jak [`resolve_sidecar`], ale katalog aplikacji i katalogi systemowe podaje wywołujący.
pub fn resolve_sidecar_in(
    name: &str,
    explicit: Option<&Path>,
    exe_dir: Option<&Path>,
    system_dirs: &[PathBuf],
) -> PathBuf {
    if let Some(path) = explicit {
        return path.to_path_buf();
    }
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    let candidates = exe_dir
        .into_iter()
        .chain(system_dirs.iter().map(PathBuf::as_path));
    for dir in candidates {
        let candidate = dir.join(&file);
        if candidate.is_file() {
            return candidate;
        }
    }
    PathBuf::from(file)
}

/// Sprawdza, czy program istnieje. Ścieżka z katalogiem musi być plikiem; sama nazwa
/// musi dać się znaleźć w PATH. Błąd jest czytelny dla osoby nietechnicznej.
pub fn check_program(program: &Path, name: &str, purpose: &str) -> Result<(), String> {
    let found = if program.components().count() > 1 {
        program.is_file()
    } else {
        std::env::var_os("PATH").is_some_and(|paths| {
            std::env::split_paths(&paths).any(|dir| dir.join(program).is_file())
        })
    };
    if found {
        Ok(())
    } else {
        Err(format!(
            "Brakuje programu {name}, który {purpose}. Zainstaluj {name} albo zainstaluj aplikację ponownie."
        ))
    }
}

/// Wybiera wejście dla startu: zapisane urządzenie, a bez niego domyślne urządzenie
/// wybranego rodzaju. Dla mikrofonu brak takiego urządzenia znaczy domyślne wejście systemu.
pub fn pick_input_device(
    selected: Option<&str>,
    source: AudioSource,
    devices: &[InputDeviceInfo],
) -> Result<Option<String>, String> {
    if let Some(id) = selected.map(str::trim).filter(|id| !id.is_empty()) {
        // Pusta lista znaczy, że system nie podał wejść: wtedy zostaje zapisany wybór.
        if devices.is_empty() || devices.iter().any(|device| device.id == id) {
            return Ok(Some(id.to_string()));
        }
        return Err(format!(
            "Nie znaleziono urządzenia wejściowego: {id}. Wybierz inne wejście audio."
        ));
    }
    let kind = match source {
        // Odtwarzacz w oknie nie ma urządzenia; wywołujący go tu nie pyta.
        AudioSource::File => return Ok(None),
        AudioSource::Microphone => AudioDeviceKind::Microphone,
        AudioSource::Usb => AudioDeviceKind::Usb,
        AudioSource::Jack => AudioDeviceKind::Jack,
    };
    let of_kind: Vec<&InputDeviceInfo> = devices
        .iter()
        .filter(|device| device.kind == kind)
        .collect();
    match of_kind.iter().find(|device| device.is_default).or(of_kind.first()) {
        Some(device) => Ok(Some(device.id.clone())),
        None => match source {
            AudioSource::Microphone | AudioSource::File => Ok(None),
            AudioSource::Usb => Err(
                "Nie znaleziono wejścia USB. Podłącz mikrofon USB albo wybierz inne wejście audio."
                    .to_string(),
            ),
            AudioSource::Jack => Err(
                "Nie znaleziono wejścia typu jack. Podłącz wejście jack albo wybierz inne wejście audio."
                    .to_string(),
            ),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Pusty katalog tymczasowy dla jednego testu.
    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("ordynariat-sidecar-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Nazwa pliku programu z rozszerzeniem właściwym dla systemu.
    fn file_name(name: &str) -> String {
        format!("{name}{}", std::env::consts::EXE_SUFFIX)
    }

    fn touch(dir: &Path, name: &str) -> PathBuf {
        let path = dir.join(file_name(name));
        std::fs::write(&path, b"").unwrap();
        path
    }

    #[test]
    fn explicit_path_is_used_as_given() {
        let explicit = PathBuf::from("/opt/wlasny/ffmpeg");
        let resolved = resolve_sidecar_in("ffmpeg", Some(&explicit), None, &[]);
        assert_eq!(resolved, explicit);
    }

    #[test]
    fn program_next_to_the_app_wins_over_system_directories() {
        let app_dir = temp_dir("exe-first");
        let system_dir = temp_dir("system-second");
        let beside_app = touch(&app_dir, "cloudflared");
        touch(&system_dir, "cloudflared");
        let resolved = resolve_sidecar_in(
            "cloudflared",
            None,
            Some(&app_dir),
            std::slice::from_ref(&system_dir),
        );
        assert_eq!(resolved, beside_app);
    }

    #[test]
    fn system_directory_is_checked_when_the_app_folder_has_no_program() {
        let app_dir = temp_dir("exe-empty");
        let system_dir = temp_dir("system-has-it");
        let in_system = touch(&system_dir, "ffmpeg");
        let resolved = resolve_sidecar_in(
            "ffmpeg",
            None,
            Some(&app_dir),
            std::slice::from_ref(&system_dir),
        );
        assert_eq!(resolved, in_system);
    }

    #[test]
    fn without_any_file_the_bare_name_is_left_for_the_path_search() {
        let app_dir = temp_dir("exe-none");
        let resolved = resolve_sidecar_in("ffmpeg", None, Some(&app_dir), &[]);
        assert_eq!(resolved, PathBuf::from(file_name("ffmpeg")));
    }

    #[test]
    fn missing_program_gives_a_plain_message_with_the_fix() {
        let missing = temp_dir("missing").join(file_name("ffmpeg"));
        let error =
            check_program(&missing, "ffmpeg", "przygotowuje dźwięk do transmisji").unwrap_err();
        assert!(error.contains("ffmpeg"), "{error}");
        assert!(error.contains("przygotowuje dźwięk"), "{error}");
        assert!(error.contains("Zainstaluj"), "{error}");
    }

    #[test]
    fn existing_program_passes_the_check() {
        let dir = temp_dir("present");
        let path = touch(&dir, "cloudflared");
        assert_eq!(check_program(&path, "cloudflared", "tworzy tunel"), Ok(()));
    }

    #[test]
    fn bare_name_missing_from_path_is_reported() {
        let error = check_program(
            Path::new("programu-ktorego-nie-ma-661"),
            "ffmpeg",
            "przygotowuje dźwięk do transmisji",
        )
        .unwrap_err();
        assert!(error.contains("ffmpeg"), "{error}");
    }

    fn device(id: &str, kind: AudioDeviceKind, is_default: bool) -> InputDeviceInfo {
        InputDeviceInfo {
            id: id.to_string(),
            name: id.to_string(),
            kind,
            is_default,
        }
    }

    fn devices() -> Vec<InputDeviceInfo> {
        vec![
            device("mic-1", AudioDeviceKind::Microphone, true),
            device("usb-1", AudioDeviceKind::Usb, false),
            device("usb-2", AudioDeviceKind::Usb, true),
        ]
    }

    #[test]
    fn saved_device_is_used_and_an_unknown_one_is_refused_plainly() {
        assert_eq!(
            pick_input_device(Some("usb-1"), AudioSource::Usb, &devices()),
            Ok(Some("usb-1".to_string()))
        );
        let error =
            pick_input_device(Some("brak"), AudioSource::Microphone, &devices()).unwrap_err();
        assert!(
            error.contains("Nie znaleziono urządzenia wejściowego: brak"),
            "{error}"
        );
    }

    #[test]
    fn without_a_saved_device_the_default_of_the_chosen_kind_is_used() {
        assert_eq!(
            pick_input_device(None, AudioSource::Microphone, &devices()),
            Ok(Some("mic-1".to_string()))
        );
        assert_eq!(
            pick_input_device(None, AudioSource::Usb, &devices()),
            Ok(Some("usb-2".to_string()))
        );
    }

    #[test]
    fn missing_jack_input_is_an_error_and_microphone_falls_back_to_system_default() {
        let error = pick_input_device(None, AudioSource::Jack, &devices()).unwrap_err();
        assert!(error.contains("jack"), "{error}");
        assert_eq!(
            pick_input_device(None, AudioSource::Microphone, &[]),
            Ok(None)
        );
    }
}
