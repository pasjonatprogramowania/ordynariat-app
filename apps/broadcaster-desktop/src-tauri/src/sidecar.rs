//! Programy pomocnicze (ffmpeg, cloudflared) i wybór wejścia audio dla startu.
//!
//! Funkcje są czyste: bez sprzętu, bez sieci i bez uruchamiania programów.

use crate::AudioSource;
use broadcaster::capture::InputDeviceInfo;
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

/// Nazwa urządzenia bez numeru, który Windows dopisuje po przełożeniu kabla do innego gniazda:
/// `Mikrofon (2- USB Audio Device)` → `Mikrofon (USB Audio Device)`.
fn name_without_port_number(name: &str) -> String {
    let start = name.find('(').map_or(0, |bracket| bracket + 1);
    let (prefix, rest) = name.split_at(start);
    let unnumbered = rest.trim_start_matches(|c: char| c.is_ascii_digit());
    match unnumbered.strip_prefix("- ") {
        Some(base) if unnumbered.len() < rest.len() => format!("{prefix}{base}"),
        _ => name.to_string(),
    }
}

/// Wybiera wejście dla startu: zapisane urządzenie, a bez niego domyślne wejście systemu
/// (`None`, gdy lista go nie podaje).
///
/// Zapisane urządzenie, którego nie ma na liście, szukamy jeszcze raz bez numeru gniazda.
/// Ta sama reguła jest w oknie: `audioChoice` w `ui/broadcast-status.js`.
pub fn pick_input_device(
    selected: Option<&str>,
    source: AudioSource,
    devices: &[InputDeviceInfo],
) -> Result<Option<String>, String> {
    // Odtwarzacz w oknie nie ma urządzenia; wywołujący go tu nie pyta.
    if source == AudioSource::File {
        return Ok(None);
    }
    let Some(id) = selected.map(str::trim).filter(|id| !id.is_empty()) else {
        let default = devices.iter().find(|device| device.is_default);
        return Ok(default.map(|device| device.id.clone()));
    };
    // Pusta lista znaczy, że system nie podał wejść: wtedy zostaje zapisany wybór.
    if devices.is_empty() || devices.iter().any(|device| device.id == id) {
        return Ok(Some(id.to_string()));
    }
    let name = name_without_port_number(id);
    let mut same = devices
        .iter()
        .filter(|device| name_without_port_number(&device.id) == name);
    match (same.next(), same.next()) {
        (Some(device), None) => Ok(Some(device.id.clone())),
        (Some(_), Some(_)) => Err(format!(
            "Jest kilka urządzeń o nazwie {name}. Wybierz jedno z listy urządzeń."
        )),
        (None, _) => Err(format!(
            "Nie znaleziono urządzenia wejściowego: {id}. Wybierz inne wejście audio."
        )),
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

    fn device(id: &str, is_default: bool) -> InputDeviceInfo {
        InputDeviceInfo {
            id: id.to_string(),
            name: id.to_string(),
            is_default,
            channels: 2,
        }
    }

    fn pick(selected: Option<&str>, devices: &[InputDeviceInfo]) -> Result<Option<String>, String> {
        pick_input_device(selected, AudioSource::Microphone, devices)
    }

    /// Nazwy z #962: żadna nie zdradza rodzaju wejścia, a każda musi dać się użyć.
    const REAL_NAMES: [&str; 9] = [
        "Wejście liniowe (Realtek(R) Audio)",
        "Mikrofon (Realtek(R) Audio)",
        "Mikrofon zewnętrzny",
        "External Microphone",
        "Scarlett Solo",
        "AG03MK2",
        "X18/XR18",
        "H4essential",
        "Mikrofon (HD Webcam C270)",
    ];

    #[test]
    fn no_device_name_blocks_the_start() {
        for name in REAL_NAMES {
            // Ustawienia sprzed zmiany: „jack” i „usb” bez wybranego urządzenia.
            for old in ["\"jack\"", "\"usb\"", "\"microphone\""] {
                let source: AudioSource = serde_json::from_str(old).expect("dawne źródło");
                let devices = [device("Inne wejście", false), device(name, true)];
                assert_eq!(
                    pick_input_device(None, source, &devices),
                    Ok(Some(name.to_string()))
                );
                assert_eq!(
                    pick_input_device(Some(name), source, &devices),
                    Ok(Some(name.to_string()))
                );
            }
        }
    }

    #[test]
    fn without_a_choice_the_system_default_is_used() {
        assert_eq!(pick(None, &[device("a", false)]), Ok(None));
        assert_eq!(pick(None, &[]), Ok(None));
        assert_eq!(
            pick(Some("  "), &[device("a", true)]),
            Ok(Some("a".to_string()))
        );
    }

    #[test]
    fn unknown_saved_device_is_refused_plainly() {
        let error = pick(Some("brak"), &[device("a", true)]).unwrap_err();
        assert!(
            error.contains("Nie znaleziono urządzenia wejściowego: brak"),
            "{error}"
        );
        assert_eq!(pick(Some("brak"), &[]), Ok(Some("brak".to_string())));
    }

    #[test]
    fn saved_device_is_found_after_moving_to_another_usb_port() {
        let plain = "Mikrofon (USB Audio Device)";
        let second = "Mikrofon (2- USB Audio Device)";
        let third = "Mikrofon (13- USB Audio Device)";
        let laptop = device("Mikrofon (Realtek(R) Audio)", true);
        for (saved, present) in [(plain, second), (second, plain), (second, third)] {
            assert_eq!(
                pick(Some(saved), &[laptop.clone(), device(present, false)]),
                Ok(Some(present.to_string()))
            );
        }
        // Dokładna nazwa wygrywa, a z kilku podobnych program nie zgaduje.
        let both = [device(second, false), device(third, false)];
        assert_eq!(pick(Some(third), &both), Ok(Some(third.to_string())));
        let error = pick(Some(plain), &both).unwrap_err();
        assert!(error.contains("Wybierz jedno z listy"), "{error}");
    }

    #[test]
    fn digits_that_are_part_of_the_name_stay() {
        for name in [
            "X18/XR18",
            "Mikrofon (4K Cam)",
            "Wejście (2-kanałowe)",
            "(- a)",
        ] {
            assert_eq!(name_without_port_number(name), name);
        }
    }
}
