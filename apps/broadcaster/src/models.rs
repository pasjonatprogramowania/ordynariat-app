//! Modele nadawcy: pobieranie z naszego lustra z zapasem Hugging Face (ADR-0106).
//!
//! Pliki Q8_0 (STT, tłumaczenie, TTS) pobieramy najpierw z lustra
//! (`BROADCASTER_MODEL_MIRROR_URL`, np. R2 albo `/models` serwera), a przy błędzie lub
//! timeout z Hugging Face. Pobieranie idzie do `<plik>.part`, wznawia się przez `Range`,
//! a nazwę docelową dostaje dopiero po weryfikacji SHA-256.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use sha2::{Digest, Sha256};

/// Opis jednego pliku modelu (rozmiar i SHA-256 z metadanych LFS Hugging Face).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelSpec {
    /// Rola pliku w potoku (asr, mt, tts, tts-codec).
    pub key: &'static str,
    /// Repozytorium Hugging Face.
    pub repo: &'static str,
    /// Rewizja przypięta do commita (nie `main`).
    pub revision: &'static str,
    /// Nazwa pliku w repozytorium i w katalogu modeli.
    pub file: &'static str,
    /// Rozmiar pliku w bajtach.
    pub size: u64,
    /// SHA-256 pliku (małe litery, hex).
    pub sha256: &'static str,
}

/// Filtr szumu DPDFNet (ADR-0130).
const DENOISER: ModelSpec = ModelSpec {
    key: "denoiser",
    repo: "Ceva-IP/DPDFNet",
    revision: "dd6818d00f50c836fed43a6243ebe49116de5964",
    file: "onnx/dpdfnet4.onnx",
    size: 11_633_337,
    sha256: "42a386d3601922f474c4309927e1f471cce422e9bd8e3fd3967bb943bac36c01",
};

/// Whisper large-v3-turbo dla silnika liczącego na karcie graficznej (ADR-0130).
#[cfg(any(test, not(target_os = "linux")))]
const WHISPER_TURBO: ModelSpec = ModelSpec {
    key: "asr",
    repo: "ggerganov/whisper.cpp",
    revision: "5359861c739e955e79d9a303bcbc70fb988958b1",
    file: "ggml-large-v3-turbo-q5_0.bin",
    size: 574_041_195,
    sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
};

/// Whisper small dla silnika liczącego na procesorze (ADR-0134).
const WHISPER_SMALL: ModelSpec = ModelSpec {
    key: "asr-cpu",
    repo: "ggerganov/whisper.cpp",
    revision: "5359861c739e955e79d9a303bcbc70fb988958b1",
    file: "ggml-small.bin",
    size: 487_601_967,
    sha256: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
};

/// Klucz lżejszego tłumacza w [`MODELS`]; pobiera się tylko tam, gdzie może się przydać (ADR-0157).
pub const LIGHT_TRANSLATOR: &str = "mt-light";

/// Komplet modeli trybu lokalnego (ADR-0105, ADR-0116), na kartę i na procesor (ADR-0134).
pub const MODELS: &[ModelSpec] = &[
    DENOISER,
    // Wydanie whisper.cpp dla Linuksa liczy tylko na procesorze.
    #[cfg(not(target_os = "linux"))]
    WHISPER_TURBO,
    WHISPER_SMALL,
    ModelSpec {
        key: "mt",
        repo: "tencent/Hy-MT2-1.8B-GGUF",
        revision: "6c541cd9ceb0f6ae60efb2c29fb597a498203db1",
        file: "Hy-MT2-1.8B-Q8_0.gguf",
        size: 1_908_528_192,
        sha256: "5c3fe0b1408a5ceb0143184ef247b11b579c525f4b02b060e6c851bb76fef1a4",
    },
    ModelSpec {
        key: "tts",
        repo: "BricksDisplay/Chatterbox-Multilingual-TTS-GGUF",
        revision: "fe6b7d973a511d869b2a11ccd1d06d3d2483f0b3",
        file: "chatterbox-mtl-q8_0.gguf",
        size: 537_750_272,
        sha256: "ee9dc99058b8404acb66d6a7e77fef9ffaa2ff49f75e5881ebfdd8a76afa1ea0",
    },
    ModelSpec {
        key: "tts-codec",
        repo: "BricksDisplay/Chatterbox-Multilingual-TTS-GGUF",
        revision: "fe6b7d973a511d869b2a11ccd1d06d3d2483f0b3",
        file: "codec-q8_0.gguf",
        size: 318_985_600,
        sha256: "b69fb014fd02275f65df6b06106efa1799880709dcc24f190e98b9ea60ee706a",
    },
    ModelSpec {
        key: "cpu-voice-duration",
        repo: "Supertone/supertonic-3",
        revision: "724fb5abbf5502583fb520898d45929e62f02c0b",
        file: "onnx/duration_predictor.onnx",
        size: 3_700_147,
        sha256: "c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db",
    },
    ModelSpec {
        key: "cpu-voice-text",
        repo: "Supertone/supertonic-3",
        revision: "724fb5abbf5502583fb520898d45929e62f02c0b",
        file: "onnx/text_encoder.onnx",
        size: 36_416_150,
        sha256: "c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff",
    },
    ModelSpec {
        key: "cpu-voice-estimator",
        repo: "Supertone/supertonic-3",
        revision: "724fb5abbf5502583fb520898d45929e62f02c0b",
        file: "onnx/vector_estimator.onnx",
        size: 256_534_781,
        sha256: "883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c",
    },
    ModelSpec {
        key: "cpu-voice-vocoder",
        repo: "Supertone/supertonic-3",
        revision: "724fb5abbf5502583fb520898d45929e62f02c0b",
        file: "onnx/vocoder.onnx",
        size: 101_424_195,
        sha256: "085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba",
    },
    ModelSpec {
        key: "cpu-voice-characters",
        repo: "Supertone/supertonic-3",
        revision: "724fb5abbf5502583fb520898d45929e62f02c0b",
        file: "onnx/unicode_indexer.json",
        size: 277_676,
        sha256: "9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f",
    },
    ModelSpec {
        key: "cpu-voice-style",
        repo: "Supertone/supertonic-3",
        revision: "724fb5abbf5502583fb520898d45929e62f02c0b",
        file: "voice_styles/M1.json",
        size: 291_748,
        sha256: "e35604687f5d23694b8e91593a93eec0e4eca6c0b02bb8ed69139ab2ea6b0a5b",
    },
    // Lżejszy tłumacz na komputer, któremu brakuje RAM-u; inne go nie pobierają (ADR-0157).
    ModelSpec {
        key: LIGHT_TRANSLATOR,
        repo: "tencent/Hy-MT2-1.8B-GGUF",
        revision: "6c541cd9ceb0f6ae60efb2c29fb597a498203db1",
        file: "Hy-MT2-1.8B-Q4_K_M.gguf",
        size: 1_133_080_448,
        sha256: "dc5f44fcf1fa496ee7ad725982c0c8c553a4de00259b53af84c4b89fb0c06699",
    },
    // Większy tłumacz na kartę (ADR-0142). Na końcu: bez niego aplikacja też działa, więc
    // przerwane pobieranie nie może zabrać plików głosu.
    ModelSpec {
        key: "mt-large",
        repo: "tencent/Hy-MT3-7B-GGUF",
        revision: "4447cb3fa166b0a9b7219fe942a7fa979ac46423",
        file: "Hy-MT3-7B-IQ2.gguf",
        size: 3_868_365_664,
        sha256: "78a1aea29301d7aab917ce9fe29ed22f37713ea4c2a61bd0459d307930977e50",
    },
];

/// Domyślna baza Hugging Face.
pub const DEFAULT_HF_URL: &str = "https://huggingface.co";

/// Format archiwum silnika z wydania GitHub.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArchiveFormat {
    /// Archiwum ZIP (Windows `tar.exe`/bsdtar je rozpakowuje).
    Zip,
    /// Archiwum TAR.GZ.
    TarGz,
}

/// Binarka lokalnego silnika: wersja, licencja, archiwum i SHA-256.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineSpec {
    /// Rola silnika (`stt`, `mt`, `tts`).
    pub key: &'static str,
    /// Tag wydania.
    pub version: &'static str,
    /// Licencja binarki.
    pub license: &'static str,
    /// Adres archiwum.
    pub url: &'static str,
    /// Nazwa archiwum na dysku.
    pub archive: &'static str,
    /// Rozmiar archiwum w bajtach.
    pub size: u64,
    /// SHA-256 archiwum (małe litery, hex).
    pub sha256: &'static str,
    /// Nazwa pliku wykonywalnego serwera.
    pub binary: &'static str,
    /// Format archiwum.
    pub format: ArchiveFormat,
}

/// Silniki dla Windows x64: whisper.cpp CUDA i na procesor (STT), llama.cpp Vulkan (MT), codec.cpp Vulkan (TTS).
#[cfg(all(target_os = "windows", target_arch = "x86_64"))]
pub const ENGINES: &[EngineSpec] = &[
    EngineSpec {
        key: "stt",
        // Osobna nazwa katalogu: wcześniejsza instalacja `stt-b5907` liczy na procesorze.
        version: "b5907-cuda12.4",
        license: "MIT",
        url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cuda-12.4.0-x64.zip",
        archive: "whisper-bin-win-cuda-12.4.0-x64.zip",
        size: 735_571_214,
        sha256: "34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039",
        binary: "whisper-server",
        format: ArchiveFormat::Zip,
    },
    EngineSpec {
        key: "stt-cpu",
        version: "b5907",
        license: "MIT",
        url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
        archive: "whisper-bin-x64.zip",
        size: 9_168_428,
        sha256: "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b",
        binary: "whisper-server",
        format: ArchiveFormat::Zip,
    },
    EngineSpec {
        key: "mt",
        version: "b13581",
        license: "MIT",
        url: "https://github.com/ggml-org/llama.cpp/releases/download/b13581/llama-b13581-bin-win-vulkan-x64.zip",
        archive: "llama-b13581-bin-win-vulkan-x64.zip",
        size: 31_125_850,
        sha256: "da43d4ff72e94c50e95e4f3289d83373345602b4fa243a5792e20483c4ce5109",
        binary: "llama-server",
        format: ArchiveFormat::Zip,
    },
    EngineSpec {
        key: "tts",
        version: "v0.1.0",
        license: "MIT",
        url: "https://github.com/mybigday/codec.cpp/releases/download/v0.1.0/codec-v0.1.0-bin-windows-x64-vulkan.zip",
        archive: "codec-v0.1.0-bin-windows-x64-vulkan.zip",
        size: 33_921_080,
        sha256: "d8a193bf1866dc5d887c18b3b22d0a12d0efd15cef1d4452bd1e59a7f8d3d36c",
        binary: "tts-server",
        format: ArchiveFormat::Zip,
    },
];

/// Silniki dla Linux x64: whisper.cpp (STT), llama.cpp Vulkan (MT), codec.cpp Vulkan (TTS).
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
pub const ENGINES: &[EngineSpec] = &[
    EngineSpec {
        key: "stt-cpu",
        version: "b5907",
        license: "MIT",
        url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-ubuntu-x64.tar.gz",
        archive: "whisper-bin-ubuntu-x64.tar.gz",
        size: 10_413_708,
        sha256: "a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd",
        binary: "whisper-server",
        format: ArchiveFormat::TarGz,
    },
    EngineSpec {
        key: "mt",
        version: "b13581",
        license: "MIT",
        url: "https://github.com/ggml-org/llama.cpp/releases/download/b13581/llama-b13581-bin-ubuntu-vulkan-x64.tar.gz",
        archive: "llama-b13581-bin-ubuntu-vulkan-x64.tar.gz",
        size: 29_472_988,
        sha256: "37d9c4d747df73b1dd932f2fd4b675f5ee0aabc316b2f08e759b66ef04e03ddd",
        binary: "llama-server",
        format: ArchiveFormat::TarGz,
    },
    EngineSpec {
        key: "tts",
        version: "v0.1.0",
        license: "MIT",
        url: "https://github.com/mybigday/codec.cpp/releases/download/v0.1.0/codec-v0.1.0-bin-linux-x64-vulkan.tar.gz",
        archive: "codec-v0.1.0-bin-linux-x64-vulkan.tar.gz",
        size: 36_951_673,
        sha256: "39f14df2aea28eae9ea7f1d1c1abfe06fd7a89225a6c47be51a895ba7f9ddafc",
        binary: "tts-server",
        format: ArchiveFormat::TarGz,
    },
];

/// Silniki dla macOS arm64: llama.cpp (Metal) i codec.cpp (Metal).
///
/// whisper.cpp nie wydaje programu `whisper-server` dla macOS, więc jest on budowany
/// ze źródeł i dołączany do aplikacji (ADR-0140).
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub const ENGINES: &[EngineSpec] = &[
    EngineSpec {
        key: "mt",
        version: "b13581",
        license: "MIT",
        url: "https://github.com/ggml-org/llama.cpp/releases/download/b13581/llama-b13581-bin-macos-arm64.tar.gz",
        archive: "llama-b13581-bin-macos-arm64.tar.gz",
        size: 17_884_709,
        sha256: "e7d2987f02ab75cd3d26a7fcdb5a342dc0598171625d631b4da5dd0fd1847fe7",
        binary: "llama-server",
        format: ArchiveFormat::TarGz,
    },
    EngineSpec {
        key: "tts",
        version: "v0.1.0",
        license: "MIT",
        url: "https://github.com/mybigday/codec.cpp/releases/download/v0.1.0/codec-v0.1.0-bin-macos-arm64-metal.tar.gz",
        archive: "codec-v0.1.0-bin-macos-arm64-metal.tar.gz",
        size: 7_293_917,
        sha256: "dbd5e4b577026f9a774d8558a8a02668212fdcf2169f36c2293222e851724df6",
        binary: "tts-server",
        format: ArchiveFormat::TarGz,
    },
];

/// Inne platformy nie mają jeszcze przypiętych binarek silników.
#[cfg(not(any(
    all(target_os = "windows", target_arch = "x86_64"),
    all(target_os = "linux", target_arch = "x86_64"),
    all(target_os = "macos", target_arch = "aarch64")
)))]
pub const ENGINES: &[EngineSpec] = &[];

/// Silnik o danej roli dla bieżącej platformy.
pub fn engine_spec(key: &str) -> Option<&'static EngineSpec> {
    ENGINES.iter().find(|spec| spec.key == key)
}

/// Limity czasu jednego żądania (bez limitu całego pobierania — plik ma do 3,9 GB).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Timeouts {
    /// Połączenie z serwerem.
    pub connect: Duration,
    /// Czekanie na nagłówek odpowiedzi.
    pub response: Duration,
    /// Przerwa między porcjami ciała odpowiedzi.
    pub read: Duration,
}

impl Default for Timeouts {
    fn default() -> Self {
        Self {
            connect: Duration::from_secs(5),
            response: Duration::from_secs(5),
            read: Duration::from_secs(5),
        }
    }
}

/// Źródła pobierania: lustro (opcjonalne) i baza Hugging Face.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sources {
    /// Baza lustra, np. `https://models.example.org` albo `https://serwer.example.org/models`.
    pub mirror: Option<String>,
    /// Baza Hugging Face (w testach lokalny serwer).
    pub hf: String,
    /// Limity czasu żądań.
    pub timeouts: Timeouts,
}

impl Sources {
    /// Czyta `BROADCASTER_MODEL_MIRROR_URL` i `BROADCASTER_MODEL_HF_URL` ze środowiska.
    pub fn from_env() -> Self {
        let url = |name: &str| {
            std::env::var(name)
                .ok()
                .map(|value| value.trim().trim_end_matches('/').to_string())
                .filter(|value| !value.is_empty())
        };
        Self {
            mirror: url("BROADCASTER_MODEL_MIRROR_URL"),
            hf: url("BROADCASTER_MODEL_HF_URL").unwrap_or_else(|| DEFAULT_HF_URL.to_string()),
            timeouts: Timeouts::default(),
        }
    }

    /// Kolejność źródeł dla pliku: `("mirror", url)`, potem `("hf", url)`.
    pub fn targets(&self, spec: &ModelSpec) -> Vec<(&'static str, String)> {
        let mut targets = Vec::with_capacity(2);
        if let Some(mirror) = &self.mirror {
            targets.push((
                "mirror",
                format!("{}/{}", mirror.trim_end_matches('/'), mirror_path(spec)),
            ));
        }
        targets.push((
            "hf",
            format!("{}/{}", self.hf.trim_end_matches('/'), hf_path(spec)),
        ));
        targets
    }
}

/// Klucz pliku w lustrze: `<repo>/<plik>`, a dla rewizji innej niż `main` `<repo>@<rewizja>/<plik>`.
pub fn mirror_path(spec: &ModelSpec) -> String {
    let dir = if spec.revision == "main" {
        spec.repo.to_string()
    } else {
        format!("{}@{}", spec.repo, spec.revision)
    };
    format!("{dir}/{}", spec.file)
}

/// Ścieżka pliku w Hugging Face: `<repo>/resolve/<rewizja>/<plik>`.
pub fn hf_path(spec: &ModelSpec) -> String {
    format!("{}/resolve/{}/{}", spec.repo, spec.revision, spec.file)
}

/// Postęp pobierania dla UI (bajty / całość i źródło; ETA liczy UI).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Progress {
    /// Rola pliku (`ModelSpec::key`).
    pub key: &'static str,
    /// Źródło: `mirror` albo `hf`.
    pub source: &'static str,
    /// Pobrane bajty (łącznie z wznawianymi).
    pub downloaded: u64,
    /// Rozmiar pliku z manifestu.
    pub total: u64,
}

/// Błąd pobierania modelu.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DownloadError {
    /// Przerwane przez użytkownika; `.part` zostaje do wznowienia.
    Cancelled,
    /// SHA-256 pobranego pliku niezgodny z manifestem; `.part` usunięty.
    Checksum {
        /// Oczekiwany skrót.
        expected: String,
        /// Wyliczony skrót.
        actual: String,
    },
    /// Żadne źródło nie odpowiedziało poprawnie (komunikat zawiera błędy źródeł).
    Unreachable(String),
    /// Błąd zapisu na dysku.
    Local(String),
}

impl std::fmt::Display for DownloadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Cancelled => write!(f, "pobieranie przerwane"),
            Self::Checksum { expected, actual } => {
                write!(
                    f,
                    "zły SHA-256 pliku modelu (oczekiwano {expected}, jest {actual})"
                )
            }
            Self::Unreachable(why) => write!(f, "brak połączenia z żadnym źródłem modelu: {why}"),
            Self::Local(why) => write!(f, "błąd zapisu modelu: {why}"),
        }
    }
}

impl std::error::Error for DownloadError {}

/// Pobiera plik modelu do `dest_dir/<plik>`, zwracając ścieżkę pliku docelowego.
///
/// Pomija pobieranie, gdy plik docelowy już istnieje (powstaje tylko po weryfikacji).
pub fn download_model(
    spec: &ModelSpec,
    dest_dir: &Path,
    sources: &Sources,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(&Progress),
) -> Result<PathBuf, DownloadError> {
    let target = dest_dir.join(spec.file);
    if target.exists() {
        return Ok(target);
    }
    // `spec.file` może zawierać podkatalog z repozytorium (`onnx/…`).
    fs::create_dir_all(target.parent().unwrap_or(dest_dir)).map_err(local)?;
    let part = dest_dir.join(format!("{}.part", spec.file));

    let mut errors = Vec::new();
    let mut checksum = None;
    for (name, url) in sources.targets(spec) {
        match fetch_into(
            FetchRequest {
                size: spec.size,
                key: spec.key,
                source: name,
                url: &url,
                part: &part,
                timeouts: &sources.timeouts,
            },
            cancel,
            on_progress,
        ) {
            Ok(()) => match sha256_file(&part, cancel) {
                Ok(Some(actual)) if actual == spec.sha256 => {
                    fs::rename(&part, &target).map_err(local)?;
                    return Ok(target);
                }
                Ok(Some(actual)) => {
                    // Złe bajty z tego źródła: usuń plik i próbuj następnego.
                    let _ = fs::remove_file(&part);
                    checksum = Some((spec.sha256.to_string(), actual));
                }
                Ok(None) => return Err(DownloadError::Cancelled),
                Err(why) => return Err(DownloadError::Local(why.to_string())),
            },
            Err(FetchError::Cancelled) => return Err(DownloadError::Cancelled),
            Err(FetchError::Local(why)) => return Err(DownloadError::Local(why)),
            Err(FetchError::Source(why)) => errors.push(format!("{name}: {why}")),
        }
    }
    if let Some((expected, actual)) = checksum {
        return Err(DownloadError::Checksum { expected, actual });
    }
    Err(DownloadError::Unreachable(errors.join("; ")))
}

/// Pobiera i rozpakowuje silnik do `engines_dir/<rola>-<wersja>`, zwracając ścieżkę
/// serwera. Gotowy katalog (z binarką) pomija pobieranie; SHA-256 jest weryfikowany
/// przed rozpakowaniem, więc uszkodzone archiwum nigdy nie daje uruchamialnego pliku.
pub fn ensure_engine(
    spec: &EngineSpec,
    engines_dir: &Path,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(&Progress),
) -> Result<PathBuf, DownloadError> {
    let dir = engines_dir.join(format!("{}-{}", spec.key, spec.version));
    if let Some(binary) = installed_engine(spec, engines_dir) {
        return Ok(binary);
    }
    // Pobieranie i rozpakowanie idą do katalogu `.partial`; docelowy powstaje dopiero
    // z kompletu plików, więc przerwana próba nie udaje gotowego silnika.
    let staging = engines_dir.join(format!("{}-{}.partial", spec.key, spec.version));
    fs::create_dir_all(&staging).map_err(local)?;
    let archive = staging.join(spec.archive);
    if !archive.exists() {
        let part = staging.join(format!("{}.part", spec.archive));
        fetch_into(
            FetchRequest {
                size: spec.size,
                key: spec.key,
                source: "github",
                url: spec.url,
                part: &part,
                timeouts: &Timeouts::default(),
            },
            cancel,
            on_progress,
        )
        .map_err(|error| match error {
            FetchError::Cancelled => DownloadError::Cancelled,
            FetchError::Local(why) => DownloadError::Local(why),
            FetchError::Source(why) => DownloadError::Unreachable(why),
        })?;
        match sha256_file(&part, cancel) {
            Ok(Some(actual)) if actual == spec.sha256 => {
                fs::rename(&part, &archive).map_err(local)?;
            }
            Ok(Some(actual)) => {
                let _ = fs::remove_file(&part);
                return Err(DownloadError::Checksum {
                    expected: spec.sha256.to_string(),
                    actual,
                });
            }
            Ok(None) => return Err(DownloadError::Cancelled),
            Err(error) => return Err(DownloadError::Local(error.to_string())),
        }
    }
    if let Err(error) = extract_archive(spec.archive, &staging, spec.format) {
        // Uszkodzone archiwum nie może blokować kolejnych prób.
        let _ = fs::remove_file(&archive);
        return Err(error);
    }
    if find_file(&staging, spec.binary).is_none() {
        let _ = fs::remove_file(&archive);
        return Err(DownloadError::Local(format!(
            "w archiwum {} nie ma binarki {}",
            spec.archive, spec.binary
        )));
    }
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(local)?;
    }
    rename_dir(&staging, &dir).map_err(local)?;
    let _ = fs::remove_file(dir.join(spec.archive));
    find_file(&dir, spec.binary)
        .ok_or_else(|| DownloadError::Local(format!("brak binarki {}", spec.binary)))
}

/// Zmienia nazwę katalogu, czekając do 10 s na zwolnienie plików.
///
/// Windows odmawia, dopóki ktoś ma otwarty plik w środku, a antywirus skanuje świeżo
/// rozpakowane binarki zwykle przez ułamek sekundy.
fn rename_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    const ATTEMPTS: u32 = 100;
    const ACCESS_DENIED: i32 = 5;
    const SHARING_VIOLATION: i32 = 32;
    let mut attempt = 1;
    loop {
        match fs::rename(from, to) {
            Err(error)
                if cfg!(windows)
                    && matches!(
                        error.raw_os_error(),
                        Some(ACCESS_DENIED | SHARING_VIOLATION)
                    )
                    && attempt < ATTEMPTS =>
            {
                attempt += 1;
                std::thread::sleep(Duration::from_millis(100));
            }
            result => return result,
        }
    }
}

/// Systemowy `tar`. Na Windows zawsze ten z System32 (bsdtar, umie ZIP): w PATH bywa
/// wcześniej GNU tar z Git Bash, który nie czyta ZIP, a `C:` bierze za nazwę hosta.
fn system_tar() -> std::process::Command {
    #[cfg(windows)]
    {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
        std::process::Command::new(Path::new(&root).join("System32").join("tar.exe"))
    }
    #[cfg(not(windows))]
    std::process::Command::new("tar")
}

/// Rozpakowuje w `dir` leżące tam archiwum systemowym `tar` (bsdtar na Windows obsługuje ZIP).
/// Bez ścieżek w argumentach: katalog użytkownika może mieć polskie litery.
fn extract_archive(archive: &str, dir: &Path, _format: ArchiveFormat) -> Result<(), DownloadError> {
    #[cfg(not(windows))]
    if _format == ArchiveFormat::Zip {
        return Err(DownloadError::Local(
            "archiwum ZIP silnika jest obsługiwane tylko na Windows".to_string(),
        ));
    }
    let mut tar = system_tar();
    let status = crate::local_adapters::hide_console(&mut tar)
        .arg("-xf")
        .arg(archive)
        .current_dir(dir)
        .status()
        .map_err(|error| DownloadError::Local(format!("nie można uruchomić tar: {error}")))?;
    if !status.success() {
        return Err(DownloadError::Local(format!(
            "rozpakowanie {archive} nie powiodło się"
        )));
    }
    Ok(())
}

/// Program silnika, gdy jest już na dysku; niczego nie pobiera.
pub fn installed_engine(spec: &EngineSpec, engines_dir: &Path) -> Option<PathBuf> {
    let dir = engines_dir.join(format!("{}-{}", spec.key, spec.version));
    find_file(&dir, spec.binary)
}

/// Szuka pliku o nazwie `name` (lub `name.exe`) rekurencyjnie w katalogu.
fn find_file(directory: &Path, name: &str) -> Option<PathBuf> {
    let exe = format!("{name}.exe");
    for entry in fs::read_dir(directory).ok()? {
        let path = entry.ok()?.path();
        if path.is_dir() {
            if let Some(found) = find_file(&path, name) {
                return Some(found);
            }
        } else {
            let file_name = path.file_name()?.to_string_lossy();
            if file_name == name || file_name == exe {
                return Some(path);
            }
        }
    }
    None
}

/// Porcja odczytu i zapisu przy pobieraniu.
const CHUNK: usize = 64 * 1024;

/// Parsuje `Content-Range: bytes <start>-<end>/<total>` na `(start, total)`.
fn parse_content_range(value: &str) -> Option<(u64, u64)> {
    let rest = value.strip_prefix("bytes ")?;
    let (range, total) = rest.split_once('/')?;
    let (start, _end) = range.split_once('-')?;
    Some((start.parse().ok()?, total.parse().ok()?))
}

enum FetchError {
    Cancelled,
    Source(String),
    Local(String),
}

fn local(error: std::io::Error) -> DownloadError {
    DownloadError::Local(error.to_string())
}

/// Parametry jednego pobierania pliku (modelu albo archiwum silnika).
struct FetchRequest<'a> {
    size: u64,
    key: &'static str,
    source: &'static str,
    url: &'a str,
    part: &'a Path,
    timeouts: &'a Timeouts,
}

fn fetch_into(
    request: FetchRequest<'_>,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(&Progress),
) -> Result<(), FetchError> {
    let FetchRequest {
        size,
        key,
        source,
        url,
        part,
        timeouts,
    } = request;
    if cancel.load(Ordering::SeqCst) {
        return Err(FetchError::Cancelled);
    }
    // ureq domyślnie wybiera Rustls, a crate ma tylko `native-tls-no-default`:
    // bez jawnego dostawcy każde https:// (HF, lustro, GitHub) kończyło się panic.
    let tls = ureq::tls::TlsConfig::builder()
        .provider(ureq::tls::TlsProvider::NativeTls)
        .root_certs(ureq::tls::RootCerts::PlatformVerifier)
        .build();
    let config = ureq::Agent::config_builder()
        .tls_config(tls)
        .http_status_as_error(false)
        .timeout_connect(Some(timeouts.connect))
        .timeout_recv_response(Some(timeouts.response))
        .timeout_per_read(Some(timeouts.read))
        .build();
    let agent: ureq::Agent = config.into();

    let mut offset = fs::metadata(part).map(|m| m.len()).unwrap_or(0);
    if offset > size {
        fs::remove_file(part).map_err(|e| FetchError::Local(e.to_string()))?;
        offset = 0;
    }
    if offset == size {
        // Kompletny plik częściowy: żądanie `Range: bytes=<size>-` dostałoby 416.
        // O kompletności rozstrzyga weryfikacja SHA-256 w `download_model`.
        return Ok(());
    }
    let mut request = agent.get(url);
    if offset > 0 {
        request = request.header("Range", format!("bytes={offset}-"));
    }
    let mut response = request
        .call()
        .map_err(|e| FetchError::Source(e.to_string()))?;
    let status = response.status().as_u16();
    // Nagłówki sprawdzamy PRZED otwarciem pliku: odrzucona odpowiedź nie może
    // obciąć istniejącego `.part`.
    let append = match status {
        200 => {
            let length = response
                .headers()
                .get("Content-Length")
                .and_then(|value| value.to_str().ok())
                .and_then(|v| v.parse::<u64>().ok());
            if response.headers().get("Content-Length").is_none() {
                if offset > 0 {
                    // Bez Content-Length nie wiemy, czy ciało to cały plik:
                    // obcięcie `.part` straciłoby wcześniej pobrane bajty.
                    return Err(FetchError::Source(
                        "HTTP 200 bez Content-Length przy istniejącym pliku częściowym".to_string(),
                    ));
                }
            } else if length != Some(size) {
                return Err(FetchError::Source(format!(
                    "HTTP 200 z rozmiarem {length:?} zamiast {size}"
                )));
            }
            false
        }
        206 if offset > 0 => {
            let range = response
                .headers()
                .get("Content-Range")
                .and_then(|value| value.to_str().ok())
                .and_then(parse_content_range);
            match range {
                Some((start, total)) if start == offset && total == size => true,
                other => {
                    return Err(FetchError::Source(format!(
                        "HTTP 206 z zakresem {other:?}, oczekiwano {offset}-/{size}"
                    )));
                }
            }
        }
        // 416 przy istniejącym pliku częściowym: źródło nie ma już nic więcej,
        // o kompletności rozstrzyga weryfikacja SHA-256.
        416 if offset > 0 => return Ok(()),
        _ => return Err(FetchError::Source(format!("HTTP {status}"))),
    };
    let local_str = |e: std::io::Error| FetchError::Local(e.to_string());
    let mut file = if append {
        fs::OpenOptions::new().append(true).open(part)
    } else {
        fs::File::create(part)
    }
    .map_err(local_str)?;

    let mut downloaded = if append { offset } else { 0 };
    let mut reader = response.body_mut().as_reader();
    let mut buf = vec![0u8; CHUNK];
    loop {
        let read = reader
            .read(&mut buf)
            .map_err(|e| FetchError::Source(e.to_string()))?;
        if read == 0 {
            break;
        }
        if cancel.load(Ordering::SeqCst) {
            return Err(FetchError::Cancelled);
        }
        file.write_all(&buf[..read]).map_err(local_str)?;
        downloaded += read as u64;
        on_progress(&Progress {
            key,
            source,
            downloaded,
            total: size,
        });
    }
    drop(file);
    Ok(())
}

fn sha256_file(path: &Path, cancel: &AtomicBool) -> Result<Option<String>, std::io::Error> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; CHUNK];
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Ok(None);
        }
        let read = file.read(&mut buf)?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }
    let digest = hasher.finalize();
    Ok(Some(digest.iter().map(|b| format!("{b:02x}")).collect()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
    use std::fs;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    use std::thread;

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    fn data(len: usize) -> Vec<u8> {
        (0..len).map(|i| (i % 251) as u8).collect()
    }

    #[derive(Clone)]
    enum Behavior {
        Serve(Vec<u8>),
        ServeFull(Vec<u8>),
        ServeChunked(Vec<u8>),
        Status(u16),
        Hang,
    }

    /// Lokalny serwer HTTP w teście: nagrywa nagłówki Range i obsługuje 200/206.
    struct TestServer {
        base: String,
        hits: Arc<AtomicUsize>,
        ranges: Arc<Mutex<Vec<Option<String>>>>,
    }

    impl TestServer {
        fn start(behavior: Behavior) -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = listener.local_addr().unwrap();
            let hits = Arc::new(AtomicUsize::new(0));
            let ranges = Arc::new(Mutex::new(Vec::new()));
            let hits_thread = Arc::clone(&hits);
            let ranges_thread = Arc::clone(&ranges);
            thread::spawn(move || {
                for stream in listener.incoming().flatten() {
                    let behavior = behavior.clone();
                    let hits = Arc::clone(&hits_thread);
                    let ranges = Arc::clone(&ranges_thread);
                    thread::spawn(move || {
                        let mut stream = stream;
                        let mut buf = Vec::new();
                        let mut byte = [0u8; 1];
                        while stream.read(&mut byte).unwrap_or(0) == 1 {
                            buf.push(byte[0]);
                            if buf.ends_with(b"\r\n\r\n") {
                                break;
                            }
                        }
                        let request = String::from_utf8_lossy(&buf).to_string();
                        let range = request.lines().find_map(|line| {
                            let (name, value) = line.split_once(':')?;
                            name.eq_ignore_ascii_case("range")
                                .then(|| value.trim().to_string())
                        });
                        hits.fetch_add(1, Ordering::SeqCst);
                        ranges.lock().unwrap().push(range.clone());
                        match behavior {
                            Behavior::Hang => thread::sleep(Duration::from_secs(30)),
                            Behavior::Status(code) => {
                                let response = format!(
                                    "HTTP/1.1 {code} Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                                );
                                let _ = stream.write_all(response.as_bytes());
                            }
                            Behavior::Serve(body) => {
                                let offset = range
                                    .as_deref()
                                    .and_then(|r| r.strip_prefix("bytes="))
                                    .and_then(|r| r.strip_suffix('-'))
                                    .and_then(|r| r.parse::<usize>().ok())
                                    .unwrap_or(0);
                                let slice = &body[offset.min(body.len())..];
                                let head = if offset > 0 {
                                    format!(
                                        "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {}-{}/{}\r\n",
                                        offset,
                                        body.len().saturating_sub(1),
                                        body.len()
                                    )
                                } else {
                                    "HTTP/1.1 200 OK\r\n".to_string()
                                };
                                let response = format!(
                                    "{head}Content-Length: {}\r\nConnection: close\r\n\r\n",
                                    slice.len()
                                );
                                let _ = stream.write_all(response.as_bytes());
                                let _ = stream.write_all(slice);
                            }
                            Behavior::ServeFull(body) => {
                                let response = format!(
                                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                    body.len()
                                );
                                let _ = stream.write_all(response.as_bytes());
                                let _ = stream.write_all(&body);
                            }
                            Behavior::ServeChunked(body) => {
                                // 200 bez Content-Length (chunked / do zamknięcia połączenia).
                                let response =
                                    "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n".to_string();
                                let _ = stream.write_all(response.as_bytes());
                                let _ = stream.write_all(&body);
                            }
                        }
                        let _ = stream.flush();
                    });
                }
            });
            Self {
                base: format!("http://{addr}"),
                hits,
                ranges,
            }
        }

        fn hits(&self) -> usize {
            self.hits.load(Ordering::SeqCst)
        }

        fn ranges(&self) -> Vec<Option<String>> {
            self.ranges.lock().unwrap().clone()
        }
    }

    static NEXT_DIR: AtomicUsize = AtomicUsize::new(0);

    fn temp_dir() -> PathBuf {
        // Katalog w target/: środowisko testowe może blokować zapis w %TEMP%.
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!(
                "test-tmp-models-{}-{}",
                std::process::id(),
                NEXT_DIR.fetch_add(1, Ordering::SeqCst)
            ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn spec_with(file: &str, body: &[u8], sha: String) -> &'static ModelSpec {
        Box::leak(Box::new(ModelSpec {
            key: "test",
            repo: "example/model",
            revision: "rev1",
            file: Box::leak(file.to_string().into_boxed_str()),
            size: body.len() as u64,
            sha256: Box::leak(sha.into_boxed_str()),
        }))
    }

    fn spec_for(file: &str, body: &[u8]) -> &'static ModelSpec {
        spec_with(file, body, hex(&Sha256::digest(body)))
    }

    /// Krótkie limity testów. 200 ms nie starczało na obciążonym komputerze: żywe źródło
    /// wyglądało na martwe i klient przechodził do następnego.
    fn fast() -> Timeouts {
        Timeouts {
            connect: Duration::from_secs(2),
            response: Duration::from_secs(2),
            read: Duration::from_secs(2),
        }
    }

    fn noop(_: &Progress) {}

    #[test]
    fn mirror_ok_downloads_verifies_and_renames() {
        let body = data(200_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::Serve(body.clone()));
        let hf = TestServer::start(Behavior::Serve(vec![0u8; 10]));
        let dir = temp_dir();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: hf.base.clone(),
            timeouts: fast(),
        };
        let cancel = AtomicBool::new(false);
        let mut progress = Vec::new();

        let path = download_model(spec, &dir, &sources, &cancel, &mut |p| {
            progress.push(p.clone());
        })
        .unwrap();

        assert_eq!(path, dir.join("model.gguf"));
        assert_eq!(fs::read(&path).unwrap(), body);
        assert!(!dir.join("model.gguf.part").exists());
        assert_eq!(mirror.hits(), 1);
        assert_eq!(hf.hits(), 0);
        let last = progress.last().unwrap();
        assert_eq!(last.key, "test");
        assert_eq!(last.source, "mirror");
        assert_eq!(last.downloaded, body.len() as u64);
        assert_eq!(last.total, body.len() as u64);
    }

    #[test]
    fn mirror_http_error_falls_back_to_hf() {
        let body = data(50_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::Status(500));
        let hf = TestServer::start(Behavior::Serve(body.clone()));
        let dir = temp_dir();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: hf.base.clone(),
            timeouts: fast(),
        };
        let mut sources_seen = Vec::new();
        let path = download_model(spec, &dir, &sources, &AtomicBool::new(false), &mut |p| {
            sources_seen.push(p.source);
        })
        .unwrap();

        assert_eq!(path, dir.join("model.gguf"));
        assert_eq!(fs::read(&path).unwrap(), body);
        assert_eq!(mirror.hits(), 1);
        assert_eq!(hf.hits(), 1);
        assert!(sources_seen.iter().all(|s| *s == "hf"));
    }

    #[test]
    fn file_in_a_repository_folder_lands_in_the_same_folder() {
        let body = data(5_000);
        let spec = spec_for("onnx/model.onnx", &body);
        let hf = TestServer::start(Behavior::Serve(body.clone()));
        let dir = temp_dir();
        let sources = Sources {
            mirror: None,
            hf: hf.base.clone(),
            timeouts: fast(),
        };
        let path =
            download_model(spec, &dir, &sources, &AtomicBool::new(false), &mut noop).unwrap();
        assert_eq!(path, dir.join("onnx").join("model.onnx"));
        assert_eq!(fs::read(&path).unwrap(), body);
    }

    #[test]
    fn mirror_timeout_falls_back_to_hf() {
        let body = data(50_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::Hang);
        let hf = TestServer::start(Behavior::Serve(body.clone()));
        let dir = temp_dir();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: hf.base.clone(),
            timeouts: fast(),
        };

        let path =
            download_model(spec, &dir, &sources, &AtomicBool::new(false), &mut noop).unwrap();

        assert_eq!(fs::read(&path).unwrap(), body);
        assert_eq!(hf.hits(), 1);
    }

    #[test]
    fn resumes_from_part_with_range_header() {
        let body = data(100_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::Serve(body.clone()));
        let dir = temp_dir();
        fs::write(dir.join("model.gguf.part"), &body[..1000]).unwrap();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: mirror.base.clone(),
            timeouts: fast(),
        };
        let mut max_downloaded = 0;

        let path = download_model(spec, &dir, &sources, &AtomicBool::new(false), &mut |p| {
            max_downloaded = max_downloaded.max(p.downloaded);
        })
        .unwrap();

        assert_eq!(fs::read(&path).unwrap(), body);
        assert_eq!(mirror.ranges(), vec![Some("bytes=1000-".to_string())]);
        assert_eq!(mirror.hits(), 1);
        assert_eq!(max_downloaded, body.len() as u64);
        assert!(!dir.join("model.gguf.part").exists());
    }

    #[test]
    fn complete_part_is_verified_without_http() {
        let body = data(50_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::Status(416));
        let hf = TestServer::start(Behavior::Status(416));
        let dir = temp_dir();
        fs::write(dir.join("model.gguf.part"), &body).unwrap();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: hf.base.clone(),
            timeouts: fast(),
        };

        let path =
            download_model(spec, &dir, &sources, &AtomicBool::new(false), &mut noop).unwrap();

        assert_eq!(fs::read(&path).unwrap(), body);
        assert!(!dir.join("model.gguf.part").exists());
        assert_eq!(mirror.hits(), 0, "kompletny .part nie wysyła żądania Range");
        assert_eq!(hf.hits(), 0);
    }

    #[test]
    fn mirror_bad_checksum_falls_back_to_hf() {
        let body = data(50_000);
        let mut wrong = body.clone();
        wrong[0] ^= 0xff;
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::Serve(wrong));
        let hf = TestServer::start(Behavior::Serve(body.clone()));
        let dir = temp_dir();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: hf.base.clone(),
            timeouts: fast(),
        };

        let path =
            download_model(spec, &dir, &sources, &AtomicBool::new(false), &mut noop).unwrap();

        assert_eq!(fs::read(&path).unwrap(), body);
        assert_eq!(mirror.hits(), 1);
        assert_eq!(hf.hits(), 1);
        assert!(!dir.join("model.gguf.part").exists());
    }

    #[test]
    fn mirror_short_200_keeps_part_for_hf_resume() {
        let body = data(100_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::ServeFull(b"<html>not a model</html>".to_vec()));
        let hf = TestServer::start(Behavior::Serve(body.clone()));
        let dir = temp_dir();
        fs::write(dir.join("model.gguf.part"), &body[..1000]).unwrap();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: hf.base.clone(),
            timeouts: fast(),
        };

        let path =
            download_model(spec, &dir, &sources, &AtomicBool::new(false), &mut noop).unwrap();

        assert_eq!(fs::read(&path).unwrap(), body);
        assert_eq!(mirror.hits(), 1);
        assert_eq!(
            hf.ranges(),
            vec![Some("bytes=1000-".to_string())],
            "krótka odpowiedź lustra nie może obciąć .part"
        );
    }

    #[test]
    fn chunked_200_with_part_is_rejected_and_hf_resumes() {
        let body = data(100_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::ServeChunked(body.clone()));
        let hf = TestServer::start(Behavior::Serve(body.clone()));
        let dir = temp_dir();
        fs::write(dir.join("model.gguf.part"), &body[..1000]).unwrap();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: hf.base.clone(),
            timeouts: fast(),
        };

        let path =
            download_model(spec, &dir, &sources, &AtomicBool::new(false), &mut noop).unwrap();

        assert_eq!(fs::read(&path).unwrap(), body);
        assert_eq!(mirror.hits(), 1);
        assert_eq!(
            hf.ranges(),
            vec![Some("bytes=1000-".to_string())],
            "200 bez Content-Length nie może obciąć .part przed weryfikacją"
        );
    }

    #[test]
    fn server_ignoring_range_restarts_without_appending() {
        let body = data(80_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::ServeFull(body.clone()));
        let dir = temp_dir();
        fs::write(dir.join("model.gguf.part"), &body[..1000]).unwrap();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: mirror.base.clone(),
            timeouts: fast(),
        };

        let path =
            download_model(spec, &dir, &sources, &AtomicBool::new(false), &mut noop).unwrap();

        assert_eq!(fs::read(&path).unwrap(), body, "200 odtwarza plik od zera");
        assert_eq!(mirror.ranges(), vec![Some("bytes=1000-".to_string())]);
    }

    #[test]
    fn oversized_part_is_removed_and_downloaded_again() {
        let body = data(60_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::Serve(body.clone()));
        let dir = temp_dir();
        let mut oversized = body.clone();
        oversized.extend_from_slice(&[7u8; 1000]);
        fs::write(dir.join("model.gguf.part"), oversized).unwrap();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: mirror.base.clone(),
            timeouts: fast(),
        };

        let path =
            download_model(spec, &dir, &sources, &AtomicBool::new(false), &mut noop).unwrap();

        assert_eq!(fs::read(&path).unwrap(), body);
        assert_eq!(
            mirror.ranges(),
            vec![None],
            "za duży .part nie wysyła Range"
        );
        assert!(!dir.join("model.gguf.part").exists());
    }

    #[test]
    fn cancel_before_request_makes_no_hits() {
        let body = data(50_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::Serve(body.clone()));
        let dir = temp_dir();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: mirror.base.clone(),
            timeouts: fast(),
        };

        let error =
            download_model(spec, &dir, &sources, &AtomicBool::new(true), &mut noop).unwrap_err();

        assert_eq!(error, DownloadError::Cancelled);
        assert_eq!(
            mirror.hits(),
            0,
            "anulowanie przed żądaniem nie łączy się z siecią"
        );
        assert!(!dir.join("model.gguf").exists());
    }

    #[test]
    fn cancel_during_checksum_leaves_no_target() {
        let body = data(1_000_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::Serve(body.clone()));
        let dir = temp_dir();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: mirror.base.clone(),
            timeouts: fast(),
        };
        let cancel = AtomicBool::new(false);

        // Anulowanie w ostatniej porcji ciała: pobieranie kończy się, a SHA-256 ma się przerwać.
        let error = download_model(spec, &dir, &sources, &cancel, &mut |p| {
            if p.downloaded == p.total {
                cancel.store(true, Ordering::SeqCst);
            }
        })
        .unwrap_err();

        assert_eq!(error, DownloadError::Cancelled);
        assert!(!dir.join("model.gguf").exists());
        assert!(dir.join("model.gguf.part").exists());
    }

    #[test]
    fn wrong_checksum_rejects_and_removes_part() {
        let body = data(50_000);
        let other = data(51_000);
        let spec = spec_with("model.gguf", &body, hex(&Sha256::digest(&other)));
        let mirror = TestServer::start(Behavior::Serve(body.clone()));
        let dir = temp_dir();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: mirror.base.clone(),
            timeouts: fast(),
        };

        let error =
            download_model(spec, &dir, &sources, &AtomicBool::new(false), &mut noop).unwrap_err();

        match error {
            DownloadError::Checksum { expected, actual } => {
                assert_eq!(expected, spec.sha256);
                assert_eq!(actual, hex(&Sha256::digest(&body)));
            }
            other => panic!("oczekiwano Checksum, było {other:?}"),
        }
        assert!(!dir.join("model.gguf").exists());
        assert!(!dir.join("model.gguf.part").exists());
    }

    #[test]
    fn cancel_mid_download_leaves_no_target_and_keeps_part() {
        let body = data(1_000_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::Serve(body.clone()));
        let dir = temp_dir();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: mirror.base.clone(),
            timeouts: fast(),
        };
        let cancel = AtomicBool::new(false);

        let error = download_model(spec, &dir, &sources, &cancel, &mut |_| {
            cancel.store(true, Ordering::SeqCst);
        })
        .unwrap_err();

        assert_eq!(error, DownloadError::Cancelled);
        assert!(!dir.join("model.gguf").exists());
        let part = dir.join("model.gguf.part");
        assert!(part.exists(), "plik częściowy ma zostać do wznowienia");
        assert!(fs::metadata(&part).unwrap().len() < body.len() as u64);
        assert_eq!(mirror.hits(), 1, "anulowanie nie przechodzi na zapas");
    }

    #[test]
    fn existing_final_file_skips_download() {
        let body = data(20_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::Serve(body.clone()));
        let dir = temp_dir();
        fs::write(dir.join("model.gguf"), &body).unwrap();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: mirror.base.clone(),
            timeouts: fast(),
        };

        let path =
            download_model(spec, &dir, &sources, &AtomicBool::new(false), &mut noop).unwrap();

        assert_eq!(path, dir.join("model.gguf"));
        assert_eq!(mirror.hits(), 0);
    }

    #[test]
    fn all_sources_failing_reports_unreachable() {
        let body = data(20_000);
        let spec = spec_for("model.gguf", &body);
        let mirror = TestServer::start(Behavior::Status(500));
        let hf = TestServer::start(Behavior::Status(503));
        let dir = temp_dir();
        let sources = Sources {
            mirror: Some(mirror.base.clone()),
            hf: hf.base.clone(),
            timeouts: fast(),
        };

        let error =
            download_model(spec, &dir, &sources, &AtomicBool::new(false), &mut noop).unwrap_err();

        match error {
            DownloadError::Unreachable(why) => {
                assert!(why.contains("mirror"), "{why}");
                assert!(why.contains("hf"), "{why}");
            }
            other => panic!("oczekiwano Unreachable, było {other:?}"),
        }
        assert!(!dir.join("model.gguf").exists());
    }

    #[test]
    fn targets_use_mirror_key_and_pinned_hf_revision() {
        let spec = &MODELS[0];
        let sources = Sources {
            mirror: Some("https://models.example.org/".to_string()),
            hf: DEFAULT_HF_URL.to_string(),
            timeouts: fast(),
        };
        let targets = sources.targets(spec);
        assert_eq!(
            targets,
            vec![
                (
                    "mirror",
                    format!("https://models.example.org/{}", mirror_path(spec))
                ),
                ("hf", format!("https://huggingface.co/{}", hf_path(spec))),
            ]
        );
        let without_mirror = Sources {
            mirror: None,
            ..sources
        };
        assert_eq!(without_mirror.targets(spec).len(), 1);
        assert_eq!(without_mirror.targets(spec)[0].0, "hf");
    }

    #[test]
    fn the_optional_translator_is_downloaded_last() {
        assert_eq!(MODELS.last().unwrap().key, "mt-large");
    }

    #[test]
    fn mirror_manifest_lists_exactly_the_models_of_the_app() {
        let manifest = fs::read_to_string(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../infra/models/manifest.txt"),
        )
        .unwrap();
        let mut listed: Vec<&str> = manifest
            .lines()
            .filter(|line| !line.is_empty() && !line.starts_with('#'))
            .collect();
        // Lustro ma oba modele Whispera, bo wybór zależy od systemu nadawcy.
        let mut expected: Vec<String> = MODELS
            .iter()
            .chain(&[WHISPER_SMALL, WHISPER_TURBO])
            .map(|spec| format!("{} {} {}", spec.repo, spec.file, spec.revision))
            .collect();
        expected.sort();
        expected.dedup();
        let mut expected: Vec<&str> = expected.iter().map(String::as_str).collect();
        listed.sort_unstable();
        expected.sort_unstable();
        assert_eq!(listed, expected);
    }

    #[cfg(windows)]
    #[test]
    fn engine_install_waits_for_a_scanner_holding_a_fresh_file() {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
        const SHARE_READ_WRITE: u32 = 3;
        // Otwarty plik daje kod 5 (brak dostępu), a otwarty katalog kod 32 (naruszenie udostępniania).
        for held_path in ["server.exe", ""] {
            let root = temp_dir();
            let (from, to) = (root.join("engine.partial"), root.join("engine"));
            fs::create_dir_all(&from).unwrap();
            fs::write(from.join("server.exe"), b"x").unwrap();
            let held = fs::OpenOptions::new()
                .read(true)
                .share_mode(SHARE_READ_WRITE)
                .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
                .open(from.join(held_path))
                .unwrap();
            assert!(fs::rename(&from, &to).is_err(), "warunek testu");
            let scanner = std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(300));
                drop(held);
            });
            rename_dir(&from, &to).unwrap();
            scanner.join().unwrap();
            assert!(to.join("server.exe").is_file());
            let _ = fs::remove_dir_all(root);
        }
    }

    #[test]
    fn failed_extraction_never_yields_runnable_engine() {
        // Archiwum urwane po binarce: tar wypakuje ją, ale zgłosi błąd.
        let root = temp_dir();
        let payload = root.join("payload");
        fs::create_dir_all(&payload).unwrap();
        fs::write(payload.join("whisper-server"), vec![1u8; 512]).unwrap();
        fs::write(payload.join("zz-lib"), vec![2u8; 64 * 1024]).unwrap();
        let archive = root.join("engine.tar");
        let status = system_tar()
            .arg("-cf")
            .arg(&archive)
            .arg("-C")
            .arg(&payload)
            .args(["whisper-server", "zz-lib"])
            .status()
            .unwrap();
        assert!(status.success());
        let mut bytes = fs::read(&archive).unwrap();
        bytes.truncate(8 * 1024);
        let engines = root.join("engines");
        let spec = EngineSpec {
            key: "stt",
            version: "test",
            license: "MIT",
            url: "http://127.0.0.1:1/engine.tar",
            archive: "engine.tar",
            size: bytes.len() as u64,
            sha256: "0",
            binary: "whisper-server",
            format: ArchiveFormat::TarGz,
        };
        // Zweryfikowane archiwum już leży na dysku, więc sieć nie jest potrzebna.
        for name in ["stt-test", "stt-test.partial"] {
            fs::create_dir_all(engines.join(name)).unwrap();
            fs::write(engines.join(name).join("engine.tar"), &bytes).unwrap();
        }
        let first = ensure_engine(&spec, &engines, &AtomicBool::new(false), &mut noop);
        assert!(first.is_err(), "{first:?}");
        let second = ensure_engine(&spec, &engines, &AtomicBool::new(false), &mut noop);
        assert!(
            second.is_err(),
            "niepełny silnik uznany za gotowy: {second:?}"
        );
    }

    #[test]
    fn engine_archive_downloads_verifies_and_extracts_once() {
        let root = temp_dir();
        let payload = root.join("payload");
        let bin_dir = payload.join("bin");
        fs::create_dir_all(&bin_dir).unwrap();
        let binary = if cfg!(windows) {
            "whisper-server.exe"
        } else {
            "whisper-server"
        };
        fs::write(bin_dir.join(binary), b"engine-binary").unwrap();
        let archive = root.join("engine.tar.gz");
        let status = std::process::Command::new("tar")
            .arg("-czf")
            .arg(&archive)
            .arg("-C")
            .arg(&payload)
            .arg("bin")
            .status()
            .unwrap();
        assert!(status.success());

        let body = fs::read(&archive).unwrap();
        let server = TestServer::start(Behavior::Serve(body.clone()));
        let url: &'static str =
            Box::leak(format!("{}/engine.tar.gz", server.base).into_boxed_str());
        let sha: &'static str = Box::leak(hex(&Sha256::digest(&body)).into_boxed_str());
        let binary_name: &'static str = Box::leak(binary.to_string().into_boxed_str());
        let spec = EngineSpec {
            key: "stt",
            version: "test",
            license: "MIT",
            url,
            archive: "engine.tar.gz",
            size: body.len() as u64,
            sha256: sha,
            binary: binary_name,
            format: ArchiveFormat::TarGz,
        };
        let engines = root.join("engines");

        let path = ensure_engine(&spec, &engines, &AtomicBool::new(false), &mut noop).unwrap();

        assert_eq!(fs::read(&path).unwrap(), b"engine-binary");
        assert_eq!(server.hits(), 1);
        let again = ensure_engine(&spec, &engines, &AtomicBool::new(false), &mut noop).unwrap();
        assert_eq!(again, path);
        assert_eq!(
            server.hits(),
            1,
            "gotowy silnik nie jest pobierany ponownie"
        );
        let _ = fs::remove_dir_all(&root);
    }
}
