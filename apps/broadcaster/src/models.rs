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

/// Komplet modeli trybu lokalnego (ADR-0105) w Q8_0.
pub const MODELS: [ModelSpec; 4] = [
    ModelSpec {
        key: "asr",
        repo: "cstr/nemotron-3.5-asr-streaming-0.6b-GGUF",
        revision: "7b663a85f616d612dc52e07fe804c1557fd7bcf5",
        file: "nemotron-3.5-asr-streaming-0.6b-q8_0.gguf",
        size: 686_164_384,
        sha256: "96e4e60b9ecea9ef97d9eb5677af7fd77b1d43b2784c6a6ea98e1858bda4f05e",
    },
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
];

/// Domyślna baza Hugging Face.
pub const DEFAULT_HF_URL: &str = "https://huggingface.co";

/// Limity czasu jednego żądania (bez limitu całego pobierania — plik ma do 1,9 GB).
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
    fs::create_dir_all(dest_dir).map_err(local)?;
    let part = dest_dir.join(format!("{}.part", spec.file));

    let mut errors = Vec::new();
    let mut checksum = None;
    for (name, url) in sources.targets(spec) {
        match fetch_into(spec, name, &url, &part, sources, cancel, on_progress) {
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

fn fetch_into(
    spec: &ModelSpec,
    source: &'static str,
    url: &str,
    part: &Path,
    sources: &Sources,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(&Progress),
) -> Result<(), FetchError> {
    if cancel.load(Ordering::SeqCst) {
        return Err(FetchError::Cancelled);
    }
    let config = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_connect(Some(sources.timeouts.connect))
        .timeout_recv_response(Some(sources.timeouts.response))
        .timeout_per_read(Some(sources.timeouts.read))
        .build();
    let agent: ureq::Agent = config.into();

    let mut offset = fs::metadata(part).map(|m| m.len()).unwrap_or(0);
    if offset > spec.size {
        fs::remove_file(part).map_err(|e| FetchError::Local(e.to_string()))?;
        offset = 0;
    }
    if offset == spec.size {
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
            } else if length != Some(spec.size) {
                return Err(FetchError::Source(format!(
                    "HTTP 200 z rozmiarem {length:?} zamiast {}",
                    spec.size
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
                Some((start, total)) if start == offset && total == spec.size => true,
                other => {
                    return Err(FetchError::Source(format!(
                        "HTTP 206 z zakresem {other:?}, oczekiwano {offset}-/{}",
                        spec.size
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
            key: spec.key,
            source,
            downloaded,
            total: spec.size,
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
        let dir = std::env::temp_dir().join(format!(
            "broadcaster-models-{}-{}",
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

    fn fast() -> Timeouts {
        Timeouts {
            connect: Duration::from_millis(200),
            response: Duration::from_millis(200),
            read: Duration::from_millis(200),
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
                    format!(
                        "https://models.example.org/cstr/nemotron-3.5-asr-streaming-0.6b-GGUF@{}/nemotron-3.5-asr-streaming-0.6b-q8_0.gguf",
                        spec.revision
                    )
                ),
                (
                    "hf",
                    format!(
                        "https://huggingface.co/cstr/nemotron-3.5-asr-streaming-0.6b-GGUF/resolve/{}/nemotron-3.5-asr-streaming-0.6b-q8_0.gguf",
                        spec.revision
                    )
                ),
            ]
        );
        let without_mirror = Sources {
            mirror: None,
            ..sources
        };
        assert_eq!(without_mirror.targets(spec).len(), 1);
        assert_eq!(without_mirror.targets(spec)[0].0, "hf");
    }
}
