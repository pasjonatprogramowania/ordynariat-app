//! Lokalne silniki nadawcy: natywne serwery STT / MT / TTS jako sidecar (ADR-0116).
//!
//! Każdy silnik rozmawia z lokalnym serwerem po HTTP: whisper.cpp `whisper-server`
//! (STT), llama.cpp `llama-server` (MT) i codec.cpp `tts-server` (TTS).
//! `SidecarProcess` pilnuje, żeby proces serwera nie został osierocony po zakończeniu
//! transmisji, a `LocalEngines` uruchamia cały zestaw „wszystko albo nic”.

use crate::capture::Resampler;
use crate::glossary::matching_terms;
use crate::pipeline::{CONTEXT_SENTENCES, EngineError, Stt, Translator, Tts};
use crate::sink::OUTPUT_SAMPLE_RATE;
use crate::wav;
use serde::{Deserialize, Serialize};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};
use unicode_normalization::UnicodeNormalization;

/// Stan karty graficznej potrzebnej do wnioskowania lokalnych modeli.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GpuStatus {
    /// Czy GPU jest dostępne.
    pub available: bool,
    /// Nazwa karty, jeśli wykryta.
    pub name: Option<String>,
    /// Opis wykrycia lub powód braku.
    pub reason: String,
}

/// Przerywa pracę z jasnym błędem, gdy GPU jest niedostępne.
pub fn require_gpu(status: &GpuStatus) -> Result<(), EngineError> {
    if !status.available {
        return Err(EngineError::Unavailable(format!(
            "brak GPU: {}",
            status.reason
        )));
    }
    Ok(())
}

/// Uruchamia narzędzie konsolowe bez migającego okna konsoli (Windows).
pub fn hide_console(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Błąd startu przerwanego przez użytkownika.
fn start_cancelled() -> EngineError {
    EngineError::Unavailable("start silników anulowany".to_string())
}

/// Proces serwera silnika; zabijany w `Drop`, więc nie zostaje osierocony.
#[derive(Debug, Default)]
pub struct SidecarProcess {
    child: Option<Child>,
}

impl SidecarProcess {
    /// Uruchamia serwer silnika z argumentami.
    ///
    /// Katalog roboczy to katalog binarki: archiwa wydań kładą obok niej biblioteki
    /// DLL/DYLIB, a na Linuksie szuka ich także `LD_LIBRARY_PATH`.
    pub fn spawn(binary: &Path, args: &[String]) -> Result<Self, EngineError> {
        let mut command = Command::new(binary);
        hide_console(command.args(args));
        if let Some(dir) = binary.parent().filter(|dir| !dir.as_os_str().is_empty()) {
            command.current_dir(dir);
            #[cfg(target_os = "linux")]
            {
                let mut paths = vec![dir.to_path_buf()];
                paths.extend(std::env::split_paths(
                    &std::env::var_os("LD_LIBRARY_PATH").unwrap_or_default(),
                ));
                if let Ok(joined) = std::env::join_paths(paths) {
                    command.env("LD_LIBRARY_PATH", joined);
                }
            }
        }
        let child = crate::child_guard::spawn_guarded(command).map_err(|error| {
            EngineError::Unavailable(format!("nie można uruchomić {}: {error}", binary.display()))
        })?;
        Ok(Self { child: Some(child) })
    }

    /// Identyfikator procesu potomnego (do testów i diagnostyki).
    pub fn id(&self) -> Option<u32> {
        self.child.as_ref().map(Child::id)
    }

    /// Czy proces nadal działa (zakończony proces jest zwalniany).
    pub fn is_running(&mut self) -> bool {
        match self.child.as_mut() {
            Some(child) => matches!(child.try_wait(), Ok(None)),
            None => false,
        }
    }

    /// Czeka, aż serwer odpowie 2xx na `GET /health`, nie dłużej niż `policy.timeout`.
    /// Ustawienie `cancel` przerywa czekanie przy najbliższej próbie.
    pub fn wait_ready(
        &mut self,
        base_url: &str,
        policy: WaitPolicy,
        cancel: &AtomicBool,
    ) -> Result<(), EngineError> {
        let mut sleep = std::thread::sleep;
        let mut now = Instant::now;
        self.wait_ready_with(base_url, policy, cancel, &mut sleep, &mut now)
    }

    /// `wait_ready` z wstrzykiwanym zegarem i usypiaczem (testy bez czekania).
    pub fn wait_ready_with(
        &mut self,
        base_url: &str,
        policy: WaitPolicy,
        cancel: &AtomicBool,
        sleep: &mut dyn FnMut(Duration),
        now: &mut dyn FnMut() -> Instant,
    ) -> Result<(), EngineError> {
        let probe_timeout = policy.timeout.min(Duration::from_secs(2));
        let agent = agent(probe_timeout.max(Duration::from_millis(50)));
        let url = format!("{}/health", base_url.trim_end_matches('/'));
        let started = now();
        loop {
            if cancel.load(Ordering::SeqCst) {
                return Err(start_cancelled());
            }
            if !self.is_running() {
                return Err(EngineError::Unavailable(
                    "proces silnika zakończył się przed zgłoszeniem gotowości".to_string(),
                ));
            }
            let ready = match agent.get(&url).call() {
                Ok(response) => (200..300).contains(&response.status().as_u16()),
                Err(_) => false,
            };
            if ready {
                return Ok(());
            }
            if now().duration_since(started) >= policy.timeout {
                return Err(EngineError::Timeout);
            }
            sleep(policy.poll_interval);
        }
    }

    /// Zatrzymuje proces; wywołanie wielokrotne i po `Drop` nie robi nic złego.
    pub fn stop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Drop for SidecarProcess {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Limit czasu i odstęp między sprawdzeniami gotowości serwera.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WaitPolicy {
    /// Maksymalny czas czekania na `/health`.
    pub timeout: Duration,
    /// Odstęp między próbami.
    pub poll_interval: Duration,
}

impl Default for WaitPolicy {
    fn default() -> Self {
        Self {
            timeout: Duration::from_secs(60),
            poll_interval: Duration::from_millis(250),
        }
    }
}

/// Adres i limit czasu lokalnego serwera silnika.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalEndpointConfig {
    /// Bazowy adres HTTP, np. `http://127.0.0.1:8000`.
    pub base_url: String,
    /// Limit czasu połączenia i odczytu.
    pub timeout: Duration,
}

/// Wolny port na pętli zwrotnej (gniazdo zamykane przed startem serwera).
///
/// `shortcut: port może zająć inny proces między zamknięciem gniazda a startem
/// serwera; wtedy start kończy się błędem gotowości i wystarczy ponowić`.
pub fn free_local_port() -> Result<u16, EngineError> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| {
        EngineError::Unavailable(format!("nie można zarezerwować portu lokalnego: {error}"))
    })?;
    listener
        .local_addr()
        .map(|address| address.port())
        .map_err(|error| EngineError::Unavailable(format!("nie można odczytać portu: {error}")))
}

/// Polecenie jednego silnika: binarka i argumenty.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineCommand {
    /// Nazwa roli (`stt`, `mt`, `tts`).
    pub name: &'static str,
    /// Ścieżka binarki serwera.
    pub binary: PathBuf,
    /// Argumenty procesu.
    pub args: Vec<String>,
    /// Port, na którym serwer słucha (ten sam co w `args`).
    pub port: u16,
}

/// Ścieżki binarek trzech silników lokalnych.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnginePaths {
    /// `whisper-server`.
    pub stt: PathBuf,
    /// `llama-server`.
    pub mt: PathBuf,
    /// `tts-server`.
    pub tts: PathBuf,
}

/// Ścieżki modeli trzech silników lokalnych.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineModels {
    /// Filtr szumu, liczony w procesie nadawcy.
    pub denoiser: PathBuf,
    /// Model whisper.cpp.
    pub stt: PathBuf,
    /// Model tłumaczenia dla `llama-server`.
    pub mt: PathBuf,
    /// Backbone TTS dla `tts-server`.
    pub tts: PathBuf,
    /// Codec TTS dla `tts-server`.
    pub tts_codec: PathBuf,
}

/// Limit czasu żądania do lokalnego silnika (dłuższy niż domyślne 3 s dla chmury).
pub const LOCAL_ENGINE_TIMEOUT_SECS: u64 = 30;

/// Uruchomione silniki lokalne: adresy HTTP i procesy potomne.
#[derive(Debug)]
pub struct LocalEngines {
    endpoints: Vec<(&'static str, LocalEndpointConfig)>,
    processes: Vec<SidecarProcess>,
    denoiser: Option<PathBuf>,
}

impl LocalEngines {
    /// Uruchamia STT, MT i TTS; brak GPU lub błąd któregokolwiek silnika zatrzymuje
    /// już uruchomione procesy i zwraca błąd. Tak samo działa ustawienie `cancel`.
    pub fn start(
        paths: &EnginePaths,
        models: &EngineModels,
        gpu: &GpuStatus,
        cancel: &AtomicBool,
    ) -> Result<Self, EngineError> {
        require_gpu(gpu)?;
        let commands = engine_commands(paths, models)?;
        let mut engines = Self::launch(
            commands,
            WaitPolicy::default(),
            cancel,
            &mut |process, config, policy| process.wait_ready(&config.base_url, policy, cancel),
        )?;
        engines.denoiser = Some(models.denoiser.clone());
        Ok(engines)
    }

    /// Uruchamia podane silniki po kolei; `wait` decyduje, kiedy silnik jest gotowy.
    ///
    /// Testy podstawiają `wait` bez HTTP, więc cykl życia procesów sprawdza się bez sieci.
    pub fn launch(
        commands: Vec<EngineCommand>,
        policy: WaitPolicy,
        cancel: &AtomicBool,
        wait: &mut dyn FnMut(
            &mut SidecarProcess,
            &LocalEndpointConfig,
            WaitPolicy,
        ) -> Result<(), EngineError>,
    ) -> Result<Self, EngineError> {
        let mut engines = Self {
            endpoints: Vec::new(),
            processes: Vec::new(),
            denoiser: None,
        };
        for command in commands {
            if cancel.load(Ordering::SeqCst) {
                return Err(start_cancelled());
            }
            let config = LocalEndpointConfig {
                base_url: format!("http://127.0.0.1:{}", command.port),
                timeout: Duration::from_secs(LOCAL_ENGINE_TIMEOUT_SECS),
            };
            let mut process = SidecarProcess::spawn(&command.binary, &command.args)?;
            if let Err(error) = wait(&mut process, &config, policy) {
                return Err(EngineError::Unavailable(format!(
                    "silnik {}: {error}",
                    command.name
                )));
            }
            engines.endpoints.push((command.name, config));
            engines.processes.push(process);
        }
        Ok(engines)
    }

    /// Adres serwera o danej roli (`stt`, `mt`, `tts`).
    pub fn endpoint(&self, name: &str) -> Option<&LocalEndpointConfig> {
        self.endpoints
            .iter()
            .find(|(engine, _)| *engine == name)
            .map(|(_, config)| config)
    }

    /// Plik filtra szumu (ADR-0130); `None`, gdy zestaw powstał bez niego (testy).
    pub fn denoiser(&self) -> Option<&Path> {
        self.denoiser.as_deref()
    }

    /// Czy wszystkie uruchomione silniki nadal działają (np. sterownik GPU ich nie ubił).
    pub fn all_running(&mut self) -> bool {
        self.processes.iter_mut().all(SidecarProcess::is_running)
    }

    /// Zatrzymuje wszystkie procesy silników.
    pub fn stop(&mut self) {
        for process in &mut self.processes {
            process.stop();
        }
        self.processes.clear();
        self.endpoints.clear();
    }
}

impl Drop for LocalEngines {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Ścieżka modelu względem katalogu binarki, który jest katalogiem roboczym serwera.
///
/// `whisper-server` i `tts-server` na Windows dostają argumenty w stronie kodowej ANSI,
/// a otwierają plik jak UTF-8, więc nie otworzą modelu z profilu `C:\\Users\\Paweł`.
/// Ścieżka względna omija nazwę użytkownika. Bez wspólnego początku (inny dysk) albo
/// gdy ścieżki nie są bezwzględne zostaje oryginał.
fn model_argument(model: &Path, binary: &Path) -> PathBuf {
    let Some(dir) = binary.parent().filter(|_| cfg!(windows)) else {
        return model.to_path_buf();
    };
    if !model.is_absolute() || !dir.is_absolute() {
        return model.to_path_buf();
    }
    let shared = model
        .components()
        .zip(dir.components())
        .take_while(|(a, b)| a == b)
        .count();
    if shared == 0 {
        return model.to_path_buf();
    }
    let up = dir.components().skip(shared).map(|_| "..");
    let mut relative: PathBuf = up.collect();
    relative.extend(model.components().skip(shared));
    relative
}

/// Polecenia trzech serwerów, każdy na własnym wolnym porcie.
fn engine_commands(
    paths: &EnginePaths,
    models: &EngineModels,
) -> Result<Vec<EngineCommand>, EngineError> {
    let stt_port = free_local_port()?;
    let mt_port = free_local_port()?;
    let tts_port = free_local_port()?;
    Ok(vec![
        EngineCommand {
            name: "stt",
            binary: paths.stt.clone(),
            args: whisper_server_args(&model_argument(&models.stt, &paths.stt), stt_port),
            port: stt_port,
        },
        EngineCommand {
            name: "mt",
            binary: paths.mt.clone(),
            args: llama_server_args(&model_argument(&models.mt, &paths.mt), mt_port),
            port: mt_port,
        },
        EngineCommand {
            name: "tts",
            binary: paths.tts.clone(),
            args: codec_tts_server_args(
                &model_argument(&models.tts, &paths.tts),
                &model_argument(&models.tts_codec, &paths.tts),
                tts_port,
            ),
            port: tts_port,
        },
    ])
}

fn whisper_server_args(model: &Path, port: u16) -> Vec<String> {
    // Serwer domyślnie bierze 4 wątki; powyżej 8 zysk jest już znikomy.
    let threads = std::thread::available_parallelism().map_or(4, |cores| cores.get().min(8));
    vec![
        "--threads".to_string(),
        threads.to_string(),
        "-m".to_string(),
        model.display().to_string(),
        "--host".to_string(),
        "127.0.0.1".to_string(),
        "--port".to_string(),
        port.to_string(),
    ]
}

fn llama_server_args(model: &Path, port: u16) -> Vec<String> {
    vec![
        "-m".to_string(),
        model.display().to_string(),
        "--host".to_string(),
        "127.0.0.1".to_string(),
        "--port".to_string(),
        port.to_string(),
        "-ngl".to_string(),
        "99".to_string(),
        "--ctx-size".to_string(),
        "4096".to_string(),
        "--parallel".to_string(),
        "1".to_string(),
    ]
}

fn codec_tts_server_args(backbone: &Path, codec: &Path, port: u16) -> Vec<String> {
    vec![
        "--backbone".to_string(),
        backbone.display().to_string(),
        "--model".to_string(),
        codec.display().to_string(),
        "--host".to_string(),
        "127.0.0.1".to_string(),
        "--port".to_string(),
        port.to_string(),
        "--gpu".to_string(),
    ]
}

fn agent(timeout: Duration) -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        // Silniki są na 127.0.0.1: proxy z środowiska przejęłoby audio i tekst mszy.
        .proxy(None)
        .http_status_as_error(false)
        .timeout_connect(Some(timeout))
        .timeout_recv_response(Some(timeout))
        .timeout_per_read(Some(timeout))
        .build();
    config.into()
}

fn map_error(error: ureq::Error) -> EngineError {
    match error {
        ureq::Error::Timeout(_) => EngineError::Timeout,
        ureq::Error::Io(io) => {
            EngineError::Unavailable(format!("brak połączenia z silnikiem: {io}"))
        }
        ureq::Error::ConnectionFailed => {
            EngineError::Unavailable("brak połączenia z silnikiem".to_string())
        }
        ureq::Error::HostNotFound => {
            EngineError::Unavailable("nie znaleziono serwera silnika".to_string())
        }
        other => EngineError::Failed(other.to_string()),
    }
}

fn check_status(status: u16) -> Result<(), EngineError> {
    match status {
        200..=299 => Ok(()),
        503 => Err(EngineError::Unavailable(format!(
            "silnik niedostępny (HTTP {status})"
        ))),
        other => Err(EngineError::Failed(format!(
            "silnik odpowiedział HTTP {other}"
        ))),
    }
}

fn read_text(response: ureq::http::Response<ureq::Body>) -> Result<String, EngineError> {
    response
        .into_body()
        .read_to_string()
        .map_err(|error| EngineError::Failed(format!("odczyt odpowiedzi silnika: {error}")))
}

fn read_bytes(response: ureq::http::Response<ureq::Body>) -> Result<Vec<u8>, EngineError> {
    response
        .into_body()
        .read_to_vec()
        .map_err(|error| EngineError::Failed(format!("odczyt odpowiedzi silnika: {error}")))
}

static NEXT_BOUNDARY: AtomicU64 = AtomicU64::new(0);

fn multipart_boundary() -> String {
    format!(
        "----broadcaster-{}-{}",
        std::process::id(),
        NEXT_BOUNDARY.fetch_add(1, Ordering::Relaxed)
    )
}

fn push_field(body: &mut Vec<u8>, boundary: &str, name: &str, value: &str) {
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
        )
        .as_bytes(),
    );
}

fn push_file(
    body: &mut Vec<u8>,
    boundary: &str,
    name: &str,
    filename: &str,
    content_type: &str,
    data: &[u8],
) {
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"; filename=\"{filename}\"\r\nContent-Type: {content_type}\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(data);
    body.extend_from_slice(b"\r\n");
}

fn finish_multipart(body: &mut Vec<u8>, boundary: &str) {
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
}

#[derive(Deserialize)]
struct TranscribeResponse {
    text: String,
}

/// STT przez whisper.cpp `whisper-server` (`POST /inference`, multipart).
pub struct WhisperServerStt {
    config: LocalEndpointConfig,
    agent: ureq::Agent,
}

impl WhisperServerStt {
    /// Nowy adapter STT.
    pub fn new(config: LocalEndpointConfig) -> Self {
        let agent = agent(config.timeout);
        Self { config, agent }
    }
}

impl Stt for WhisperServerStt {
    fn transcribe(&mut self, pcm: &[f32], lang: &str) -> Result<String, EngineError> {
        let wav = wav::encode_pcm16_mono(&wav::Mono {
            sample_rate: 16_000,
            samples: pcm.to_vec(),
        });
        let boundary = multipart_boundary();
        let mut body = Vec::new();
        push_file(&mut body, &boundary, "file", "audio.wav", "audio/wav", &wav);
        push_field(&mut body, &boundary, "language", lang);
        push_field(&mut body, &boundary, "response_format", "json");
        finish_multipart(&mut body, &boundary);
        let content_type = format!("multipart/form-data; boundary={boundary}");
        let url = format!("{}/inference", self.config.base_url);
        let response = self
            .agent
            .post(&url)
            .header("Content-Type", &content_type)
            .send(body)
            .map_err(map_error)?;
        check_status(response.status().as_u16())?;
        let body = read_text(response)?;
        let parsed: TranscribeResponse = serde_json::from_str(&body).map_err(|error| {
            EngineError::Failed(format!("nieprawidłowa odpowiedź STT: {error}"))
        })?;
        Ok(parsed.text)
    }
}

#[derive(Serialize)]
struct ChatRequest {
    model: String,
    messages: Vec<ChatMessage>,
    temperature: f32,
}

/// Angielska nazwa języka dla promptu Hy-MT2 (model nie rozumie samych kodów).
fn language_name(code: &str) -> &str {
    match code {
        "pl" => "Polish",
        "en" => "English",
        "de" => "German",
        "fr" => "French",
        "es" => "Spanish",
        "it" => "Italian",
        "pt" => "Portuguese",
        "nl" => "Dutch",
        "cs" => "Czech",
        "uk" => "Ukrainian",
        "ru" => "Russian",
        other => other,
    }
}

#[derive(Serialize)]
struct ChatMessage {
    role: &'static str,
    content: String,
}

#[derive(Deserialize)]
struct ChatResponse {
    choices: Vec<ChatChoice>,
}

#[derive(Deserialize)]
struct ChatChoice {
    message: ChatResponseMessage,
}

#[derive(Deserialize)]
struct ChatResponseMessage {
    content: String,
}

/// Tłumaczenie przez lokalny serwer llama.cpp (`llama-server`).
pub struct LlamaServerTranslator {
    config: LocalEndpointConfig,
    model: String,
    agent: ureq::Agent,
    /// Ostatnie wypowiedzi z tłumaczeniem, od najstarszej.
    spoken: Vec<Spoken>,
}

/// Przetłumaczona wypowiedź, którą następna może dokańczać (ADR-0133).
struct Spoken {
    source: String,
    translation: String,
    at: Instant,
}

/// Po dłuższej przerwie nowa wypowiedź nie dokańcza poprzedniej.
const CONTINUE_WITHIN: Duration = Duration::from_secs(15);

impl LlamaServerTranslator {
    /// Nowy adapter MT dla wskazanego modelu.
    pub fn new(config: LocalEndpointConfig, model: impl Into<String>) -> Self {
        let agent = agent(config.timeout);
        Self {
            config,
            model: model.into(),
            agent,
            spoken: Vec::new(),
        }
    }

    fn post(&self, path: &str, request: &impl Serialize) -> Result<String, EngineError> {
        let body = serde_json::to_vec(request)
            .map_err(|error| EngineError::Failed(format!("serializacja MT: {error}")))?;
        let response = self
            .agent
            .post(format!("{}{path}", self.config.base_url))
            .header("Content-Type", "application/json")
            .send(body)
            .map_err(map_error)?;
        check_status(response.status().as_u16())?;
        read_text(response)
    }

    /// Dopisuje dalszy ciąg do tego, co słuchacz już usłyszał (ADR-0133).
    ///
    /// Początek odpowiedzi modelu trzeba podać w surowym zapytaniu: przez
    /// `/v1/chat/completions` ten sam model gubił słowa.
    fn finish_sentence(
        &self,
        text: &str,
        begun: &[Spoken],
        from: &str,
        to: &str,
    ) -> Result<String, EngineError> {
        let mut source = String::new();
        let mut translation = String::new();
        for part in begun {
            source += part.source.trim_end_matches([' ', '.', '…']);
            source.push(' ');
            translation += part.translation.trim_end_matches([' ', '.', '…', ',']);
            translation.push(' ');
        }
        source += text;
        let request = CompletionRequest {
            prompt: format!(
                "<｜hy_begin▁of▁sentence｜><｜hy_User｜>{}<｜hy_Assistant｜>{}",
                translation_prompt(&source, from, to),
                translation.trim_end()
            ),
            temperature: 0.0,
            n_predict: 256,
        };
        let body = self.post("/completion", &request)?;
        let parsed: CompletionResponse = serde_json::from_str(&body)
            .map_err(|error| EngineError::Failed(format!("nieprawidłowa odpowiedź MT: {error}")))?;
        // Bez odstępu model dokończył słowo, które słuchacz już usłyszał („nas” + „zego”).
        if parsed.content.starts_with(char::is_alphanumeric) {
            return Ok(String::new());
        }
        let rest = parsed.content.trim_start_matches(|sign: char| {
            sign.is_whitespace()
                || matches!(sign, ',' | '.' | '…' | '?' | '!' | ';' | ':' | '–' | '-')
        });
        Ok(rest.trim_end().to_string())
    }
}

/// Ile ostatnich wypowiedzi należy do zdania, które `text` dokańcza.
///
/// `previous` to zdania, które pamięta potok: po pauzie transmisji jest puste, a wtedy
/// także nasza pamięć nie obowiązuje.
fn begun_parts(text: &str, previous: &[String], spoken: &[Spoken], now: Instant) -> usize {
    let ended = |source: &str| {
        source
            .trim_end_matches([' ', '»', '"', '”'])
            .ends_with(['.', '?', '!', '…'])
    };
    let mut parts = 0;
    for (said, before) in spoken.iter().rev().zip(previous.iter().rev()) {
        let continues = if parts == 0 {
            // Whisper stawia kropkę także w środku zdania; mała litera zdradza dalszy ciąg.
            now.saturating_duration_since(said.at) <= CONTINUE_WITHIN
                && (!ended(&said.source) || text.starts_with(char::is_lowercase))
        } else {
            !ended(&said.source)
        };
        if said.source != *before || !continues {
            break;
        }
        parts += 1;
    }
    parts
}

#[derive(Serialize)]
struct CompletionRequest {
    prompt: String,
    temperature: f32,
    n_predict: u32,
}

#[derive(Deserialize)]
struct CompletionResponse {
    content: String,
}

/// Polecenie z karty Hy-MT2, ze słowniczkiem, gdy w tekście padły jego zwroty.
fn translation_prompt(text: &str, from: &str, to: &str) -> String {
    let terms = matching_terms(text, from, to);
    if terms.is_empty() {
        format!(
            "Translate the following text into {}. Note that you should only output \
             the translated result without any additional explanation:\n\n{text}",
            language_name(to)
        )
    } else {
        glossary_prompt(text, &terms)
    }
}

/// Polecenie ze słowniczkiem w układzie z karty Hy-MT2 („użyj poniższych tłumaczeń…”).
///
/// Po chińsku, bo po angielsku model 1,8B pomija słowniczek (ADR-0130). Słowniczek jest
/// tylko francusko-polski, stąd stała nazwa języka (波兰语 = polski).
fn glossary_prompt(text: &str, terms: &[(&str, &str)]) -> String {
    let list: String = terms
        .iter()
        .map(|(source, target)| format!("{source} 翻译成 {target}\n"))
        .collect();
    format!(
        "参考下面的翻译：\n{list}\n将以下文本翻译为波兰语，注意只需要输出翻译后的结果，不要额外解释：\n\n{text}"
    )
}

/// Zdania poprzednie nie trafiają do polecenia jako tło: Hy-MT2 1,8B zamiast bieżącej
/// wypowiedzi tłumaczył kontekst i słuchacz słyszał to samo zdanie drugi raz (ADR-0130).
/// Służą tylko do dokańczania przerwanego zdania (ADR-0133).
impl Translator for LlamaServerTranslator {
    fn translate(&mut self, text: &str, from: &str, to: &str) -> Result<String, EngineError> {
        let request = ChatRequest {
            model: self.model.clone(),
            // Szablon z karty modelu Hy-MT2 (bez promptu systemowego).
            messages: vec![ChatMessage {
                role: "user",
                content: translation_prompt(text, from, to),
            }],
            temperature: 0.0,
        };
        let body = self.post("/v1/chat/completions", &request)?;
        let parsed: ChatResponse = serde_json::from_str(&body)
            .map_err(|error| EngineError::Failed(format!("nieprawidłowa odpowiedź MT: {error}")))?;
        parsed
            .choices
            .into_iter()
            .next()
            .map(|choice| choice.message.content)
            .ok_or_else(|| EngineError::Failed("odpowiedź MT bez wyborów".to_string()))
    }

    fn translate_with_context(
        &mut self,
        text: &str,
        from: &str,
        to: &str,
        previous: &[String],
    ) -> Result<String, EngineError> {
        // Po błędzie pamięć zostaje pusta: nie doklejamy zdania ponad zgubionym kawałkiem.
        let mut spoken = std::mem::take(&mut self.spoken);
        let parts = begun_parts(text, previous, &spoken, Instant::now());
        let begun = &spoken[spoken.len() - parts..];
        let mut translation = String::new();
        if !begun.is_empty() {
            translation = match self.finish_sentence(text, begun, from, to) {
                // Druga próba po przekroczonym czasie podwoiłaby opóźnienie.
                Err(EngineError::Timeout) => return Err(EngineError::Timeout),
                result => result.unwrap_or_default(),
            };
        }
        if !translation.contains(char::is_alphanumeric) {
            translation = self.translate(text, from, to)?;
        }
        if spoken.len() == CONTEXT_SENTENCES {
            spoken.remove(0);
        }
        spoken.push(Spoken {
            source: text.to_string(),
            translation: translation.clone(),
            at: Instant::now(),
        });
        self.spoken = spoken;
        Ok(translation)
    }
}

#[derive(Serialize)]
struct SpeechRequest<'a> {
    model: &'static str,
    input: String,
    response_format: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    voice: Option<&'a str>,
}

/// Tekst dla Chatterboxa: prefiks języka, małe litery i NFKD, jak w karcie modelu.
/// Tokenizer nie zna złożonych liter (`ś`, `ü`, `é`), tylko literę i znak łączący.
fn speech_input(text: &str, lang: &str) -> String {
    let normalized: String = text.to_lowercase().nfkd().collect();
    format!("[{lang}]{normalized}")
}

/// Synteza mowy przez `tts-server` z codec.cpp (OpenAI-compatible).
pub struct CodecTtsServer {
    config: LocalEndpointConfig,
    voice: Option<String>,
    agent: ureq::Agent,
}

impl CodecTtsServer {
    /// Nowy adapter TTS z domyślnym głosem modelu.
    pub fn new(config: LocalEndpointConfig) -> Self {
        let agent = agent(config.timeout);
        Self {
            config,
            voice: None,
            agent,
        }
    }

    /// Adapter TTS z nazwanym głosem serwera (`GET /v1/audio/voices`).
    pub fn with_voice(config: LocalEndpointConfig, voice: impl Into<String>) -> Self {
        let mut adapter = Self::new(config);
        adapter.voice = Some(voice.into());
        adapter
    }
}

impl Tts for CodecTtsServer {
    fn synthesize(&mut self, text: &str, lang: &str) -> Result<Vec<f32>, EngineError> {
        let request = SpeechRequest {
            model: "tts",
            input: speech_input(text, lang),
            response_format: "wav",
            voice: self.voice.as_deref(),
        };
        let body = serde_json::to_vec(&request)
            .map_err(|error| EngineError::Failed(format!("serializacja TTS: {error}")))?;
        let url = format!("{}/v1/audio/speech", self.config.base_url);
        let response = self
            .agent
            .post(&url)
            .header("Content-Type", "application/json")
            .send(body)
            .map_err(map_error)?;
        check_status(response.status().as_u16())?;
        let bytes = read_bytes(response)?;
        let mono = wav::parse_pcm16_mono(&bytes)
            .map_err(|error| EngineError::Failed(format!("nieprawidłowy WAV z TTS: {error}")))?;
        to_output_rate(mono)
    }
}

/// Sprowadza dźwięk TTS do częstotliwości wyjścia (codec.cpp zwraca już 24 kHz).
fn to_output_rate(mono: wav::Mono) -> Result<Vec<f32>, EngineError> {
    if mono.sample_rate == OUTPUT_SAMPLE_RATE {
        return Ok(mono.samples);
    }
    let mut resampler = Resampler::to_rate(mono.sample_rate, 1, OUTPUT_SAMPLE_RATE)
        .map_err(|error| EngineError::Failed(format!("resampling TTS: {error}")))?;
    let mut out = Vec::new();
    resampler.process_f32(&mono.samples, &mut out);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Bez limitu serwer rezerwuje KV na 4 × 68 tys. tokenów (ok. 6 GB VRAM) i TTS
    /// nie mieści się obok na karcie 8 GB: MT trwało 19 s zamiast 0,3 s.
    #[test]
    fn llama_server_context_is_bounded_to_one_utterance() {
        let args = llama_server_args(Path::new("mt.gguf"), 8080);
        let value = |flag: &str| {
            let index = args.iter().position(|arg| arg == flag).expect(flag);
            args[index + 1].as_str()
        };
        assert_eq!(value("--ctx-size"), "4096");
        assert_eq!(value("--parallel"), "1");
    }

    #[cfg(windows)]
    #[test]
    fn model_path_skips_the_user_profile_name() {
        let app = Path::new(r"C:\Users\Paweł\AppData\Roaming\nadawca");
        assert_eq!(
            model_argument(
                &app.join(r"models\ggml-small.bin"),
                &app.join(r"engines\stt-b5907\Release\whisper-server.exe"),
            ),
            Path::new(r"..\..\..\models\ggml-small.bin")
        );
        let other_drive = Path::new(r"D:\models\mt.gguf");
        assert_eq!(
            model_argument(other_drive, &app.join("llama-server.exe")),
            other_drive
        );
    }

    #[test]
    fn only_a_recent_unfinished_sentence_is_continued() {
        let now = Instant::now() + Duration::from_secs(60);
        let parts = |sources: [&str; 2], text: &str, age: u64| {
            let spoken = sources.map(|source| Spoken {
                source: source.to_string(),
                translation: String::new(),
                at: now - Duration::from_secs(age),
            });
            begun_parts(text, &sources.map(String::from), &spoken, now)
        };
        assert_eq!(parts(["Un début", "puis la suite"], "et la fin.", 3), 2);
        assert_eq!(parts(["Une phrase.", "Un début"], "Marie", 3), 1);
        assert_eq!(parts(["Un début", "la fin."], "Une autre.", 3), 0);
        assert_eq!(parts(["Un début", "la suite."], "et la fin.", 3), 2);
        assert_eq!(parts(["Un début", "la suite"], "et la fin.", 16), 0);
    }

    #[test]
    fn whisper_server_uses_more_than_its_default_four_threads_when_available() {
        let args = whisper_server_args(Path::new("stt.bin"), 8080);
        let index = args
            .iter()
            .position(|arg| arg == "--threads")
            .expect("--threads");
        let threads: usize = args[index + 1].parse().unwrap();
        let cores = std::thread::available_parallelism().map_or(4, usize::from);
        assert!((1..=8).contains(&threads), "{threads}");
        assert!(threads <= cores, "{threads} > {cores}");
    }

    #[test]
    fn every_engine_listens_on_the_port_the_adapter_calls() {
        let paths = EnginePaths {
            stt: "stt".into(),
            mt: "mt".into(),
            tts: "tts".into(),
        };
        let models = EngineModels {
            denoiser: PathBuf::from("dpdfnet4.onnx"),
            stt: "a".into(),
            mt: "b".into(),
            tts: "c".into(),
            tts_codec: "d".into(),
        };
        for command in engine_commands(&paths, &models).unwrap() {
            let flag = command.args.iter().position(|arg| arg == "--port").unwrap();
            assert_eq!(
                command.args[flag + 1],
                command.port.to_string(),
                "{}",
                command.name
            );
        }
    }
}
