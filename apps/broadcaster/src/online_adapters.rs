//! Adaptery chmurowych silników STT / MT / TTS przez HTTP (#613, #666).
//!
//! Kontrakty odwzorowują rzeczywiste API providerów:
//! - Soniox STT: asynchroniczny REST (upload pliku → transkrypcja → polling →
//!   transkrypt → sprzątanie),
//! - OpenRouter MT: `POST /chat/completions`,
//! - Workers AI MT: oficjalne REST Cloudflare,
//! - Inworld TTS: `POST /tts/v1/voice` z `Authorization: Basic`.
//!
//! Wspólny klient ponawia żądania po 429 / 5xx, ale nigdy po błędzie klucza API.
//! Klucz nie trafia do komunikatów błędów ani do `Debug` / `Display`.

use crate::chunking::SAMPLE_RATE;
use crate::google_adapters::base64_decode;
use crate::http_retry::{backoff_delay, retry_after_exceeds_ceiling};
use crate::pipeline::{EngineError, Stt, Translator, Tts};
use crate::wav::{Mono, encode_pcm16_mono, parse_pcm16_mono};
use std::collections::VecDeque;
use std::sync::{Arc, Condvar, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// Pauza między odpytywaniami statusu transkrypcji Soniox (nie zalewamy API
/// zapytaniami przy krótkich fragmentach mowy).
const POLL_INTERVAL: Duration = Duration::from_millis(500);

/// Górny limit całego wywołania Soniox: od uploadu do transkryptu, z ponowieniami.
/// Każde żądanie dostaje tylko czas, który został.
const MAX_TRANSCRIBE_TIME: Duration = Duration::from_secs(8);

/// Ile zadań sprzątania czeka w kolejce; przepełnienie wyrzuca najstarsze.
const CLEANUP_QUEUE_CAPACITY: usize = 16;

/// Ile `Drop` adaptera daje wątkowi sprzątania na dokończenie pracy.
const CLEANUP_DROP_LIMIT: Duration = Duration::from_secs(2);

/// Limit pojedynczego żądania `DELETE` w tle.
const CLEANUP_REQUEST_TIMEOUT: Duration = Duration::from_millis(500);

/// Pauza przed ponowieniem `DELETE` odrzuconego, bo zadanie po stronie providera trwa.
const CLEANUP_RETRY_PAUSE: Duration = Duration::from_millis(300);

/// Liczba prób `DELETE` (pierwsza + ponowienia).
const CLEANUP_ATTEMPTS: usize = 4;

/// Granica części `multipart/form-data` (stała, unikalna dla tego klienta).
const MULTIPART_BOUNDARY: &str = "----broadcaster-multipart-7f3a";

/// Domyślny adres API Soniox.
const DEFAULT_SONIOX_BASE_URL: &str = "https://api.soniox.com";
/// Aktualny model asynchronicznego STT Soniox (docs: /stt/models).
const DEFAULT_SONIOX_MODEL: &str = "stt-async-v6";

/// Domyślny adres API OpenRouter.
const DEFAULT_OPENROUTER_BASE_URL: &str = "https://openrouter.ai/api/v1";
/// Szybki model wielojęzyczny do tłumaczenia (nadpisywalny w konfiguracji).
/// Smoke-test na prawdziwym API: ~0,8 s, poprawne formuły liturgiczne
/// (`google/gemma-3-4b-it` tłumaczył „Pan z wami” jako „Peace to you all”).
const DEFAULT_OPENROUTER_MODEL: &str = "google/gemini-2.5-flash-lite";

/// Domyślny adres API Cloudflare.
const DEFAULT_WORKERS_AI_BASE_URL: &str = "https://api.cloudflare.com";
/// Model tłumaczenia Workers AI.
const DEFAULT_WORKERS_AI_MODEL: &str = "@cf/meta/m2m100-1.2b";

/// Domyślny adres API Inworld.
const DEFAULT_INWORLD_BASE_URL: &str = "https://api.inworld.ai";
/// Model syntezy Inworld.
const DEFAULT_INWORLD_MODEL: &str = "inworld-tts-2";

/// Klucz API, który nigdy nie trafia do logów ani błędów.
///
/// `Debug` i `Display` zawsze zwracają `[REDACTED]`, a bufor jest zerowany
/// przy usunięciu obiektu.
#[derive(Clone, PartialEq, Eq)]
pub struct ApiKey(Vec<u8>);

impl ApiKey {
    /// Klucz API z tekstu.
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into().into_bytes())
    }

    /// Tekst klucza do nagłówka `Authorization`.
    pub fn expose(&self) -> &str {
        std::str::from_utf8(&self.0).unwrap_or_default()
    }

    /// Czy klucz jest pusty (brak konfiguracji).
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl std::fmt::Debug for ApiKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("[REDACTED]")
    }
}

impl std::fmt::Display for ApiKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("[REDACTED]")
    }
}

impl Drop for ApiKey {
    fn drop(&mut self) {
        self.0.fill(0);
        std::hint::black_box(&self.0);
    }
}

/// Konfiguracja klienta jednego chmurowego silnika.
pub struct OnlineClientConfig {
    /// Adres bazowy API, np. `https://api.soniox.com` (pusty = domyślny providera).
    pub base_url: String,
    /// Klucz API providera.
    pub api_key: ApiKey,
    /// Nazwa modelu wymagana przez providera (pusta = domyślny model).
    pub model: String,
    /// Limit czasu pojedynczego żądania.
    pub timeout: Duration,
    /// Ile razy powtórzyć żądanie po 429 / 5xx.
    pub max_retries: usize,
}

impl std::fmt::Debug for OnlineClientConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OnlineClientConfig")
            .field("base_url", &self.base_url)
            .field("api_key", &"[REDACTED]")
            .field("model", &self.model)
            .field("timeout", &self.timeout)
            .field("max_retries", &self.max_retries)
            .finish()
    }
}

/// Puste pola konfiguracji uzupełnia domyślnymi wartościami providera.
fn with_defaults(
    mut config: OnlineClientConfig,
    base_url: &str,
    model: &str,
) -> OnlineClientConfig {
    if config.base_url.is_empty() {
        config.base_url = base_url.to_owned();
    }
    if config.model.is_empty() {
        config.model = model.to_owned();
    }
    config
}

/// Pełny adres endpointu: `base_url` bez końcowego `/` + ścieżka.
fn endpoint(config: &OnlineClientConfig, path: &str) -> String {
    format!("{}{path}", config.base_url.trim_end_matches('/'))
}

/// Agent HTTP z limitami czasu i statusami HTTP jako zwykłą odpowiedzią.
fn agent(timeout: Duration) -> ureq::Agent {
    // ureq domyślnie wybiera Rustls, a crate ma tylko `native-tls-no-default`:
    // bez jawnego dostawcy każde `https://` kończy się panic (#666).
    // Certyfikaty z magazynu systemu (SChannel / Security.framework / OpenSSL).
    let tls = ureq::tls::TlsConfig::builder()
        .provider(ureq::tls::TlsProvider::NativeTls)
        .root_certs(ureq::tls::RootCerts::PlatformVerifier)
        .build();
    ureq::Agent::config_builder()
        .tls_config(tls)
        .http_status_as_error(false)
        .timeout_connect(Some(timeout))
        .timeout_recv_response(Some(timeout))
        .timeout_per_read(Some(timeout))
        .build()
        .into()
}

/// Błąd transportu HTTP na wspólny błąd silnika (limit czasu osobno).
fn map_transport_error(error: ureq::Error) -> EngineError {
    match error {
        ureq::Error::Timeout(_) => EngineError::Timeout,
        ureq::Error::Io(ref io)
            if matches!(
                io.kind(),
                std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
            ) =>
        {
            EngineError::Timeout
        }
        other => EngineError::Unavailable(format!("błąd sieci: {other}")),
    }
}

/// Metoda żądania HTTP.
#[derive(Clone, Copy)]
enum Method {
    Get,
    Post,
}

/// Termin końcowy wywołania (`None` = bez wspólnego limitu).
type Deadline = Option<Instant>;

/// Błąd przekroczenia [`MAX_TRANSCRIBE_TIME`].
fn soniox_timeout() -> EngineError {
    EngineError::Unavailable("transkrypcja Soniox nie zakończyła się w 8 s".into())
}

/// Ile czasu zostało do terminu; `None` bez terminu.
fn remaining(deadline: Deadline) -> Result<Option<Duration>, EngineError> {
    match deadline {
        None => Ok(None),
        Some(deadline) => {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(soniox_timeout());
            }
            Ok(Some(left))
        }
    }
}

/// Żądanie z limitem czasu: reszta wspólnego terminu albo limit agenta.
fn with_timeout<S>(
    builder: ureq::RequestBuilder<S>,
    timeout: Option<Duration>,
) -> ureq::RequestBuilder<S> {
    match timeout {
        Some(timeout) => builder.config().timeout_global(Some(timeout)).build(),
        None => builder,
    }
}

/// Wysyła żądanie HTTP ze wspólną polityką ponowień na 429 / 5xx.
///
/// Nagłówek `Authorization` dokłada wywołujący (Bearer albo Basic).
/// Błędy nigdy nie zawierają klucza API. `deadline` ogranicza każde żądanie
/// i pauzę ponowienia do czasu, który został.
fn send_with_retries(
    agent: &ureq::Agent,
    max_retries: usize,
    method: Method,
    url: &str,
    headers: &[(&str, &str)],
    body: &[u8],
    deadline: Deadline,
) -> Result<Vec<u8>, EngineError> {
    let mut attempt = 0;
    loop {
        let timeout = remaining(deadline)?;
        let sent = match method {
            Method::Get => {
                let mut builder = agent.get(url);
                for (name, value) in headers {
                    builder = builder.header(*name, *value);
                }
                with_timeout(builder, timeout).call()
            }
            Method::Post => {
                let mut builder = agent.post(url);
                for (name, value) in headers {
                    builder = builder.header(*name, *value);
                }
                with_timeout(builder, timeout).send(body)
            }
        };
        let response = match sent {
            Ok(response) => response,
            Err(error) => return Err(map_transport_error(error)),
        };
        let status = response.status().as_u16();
        match status {
            200..=299 => {
                return response
                    .into_body()
                    .read_to_vec()
                    .map_err(map_transport_error);
            }
            401 | 403 => {
                return Err(EngineError::Unavailable(
                    "klucz API odrzucony: nieprawidłowy albo bez uprawnień do tej usługi".into(),
                ));
            }
            429 | 500..=599 if attempt < max_retries => {
                let retry_after = response
                    .headers()
                    .get("retry-after")
                    .and_then(|value| value.to_str().ok())
                    .map(str::to_owned);
                // Serwer prosi o pauzę ponad sufit: ponowienie i tak byłoby za
                // wcześnie, a potok na żywo nie może czekać.
                if retry_after_exceeds_ceiling(retry_after.as_deref()) {
                    return Err(EngineError::Unavailable(format!("błąd HTTP {status}")));
                }
                attempt += 1;
                let delay = backoff_delay(attempt, retry_after.as_deref());
                let delay = match remaining(deadline)? {
                    Some(left) => delay.min(left),
                    None => delay,
                };
                std::thread::sleep(delay);
            }
            429 | 500..=599 => {
                return Err(EngineError::Unavailable(format!("błąd HTTP {status}")));
            }
            _ => return Err(EngineError::Failed(format!("błąd HTTP {status}"))),
        }
    }
}

/// Żądanie HTTP z kluczem API wymaganym w konfiguracji.
fn request(
    agent: &ureq::Agent,
    config: &OnlineClientConfig,
    method: Method,
    url: &str,
    headers: &[(&str, &str)],
    body: &[u8],
    deadline: Deadline,
) -> Result<Vec<u8>, EngineError> {
    if config.api_key.is_empty() {
        return Err(EngineError::Unavailable("brak klucza API".into()));
    }
    send_with_retries(
        agent,
        config.max_retries,
        method,
        url,
        headers,
        body,
        deadline,
    )
}

/// POST z `Authorization: Bearer`.
fn post_bearer(
    agent: &ureq::Agent,
    config: &OnlineClientConfig,
    url: &str,
    content_type: &str,
    body: &[u8],
    deadline: Deadline,
) -> Result<Vec<u8>, EngineError> {
    let authorization = format!("Bearer {}", config.api_key.expose());
    request(
        agent,
        config,
        Method::Post,
        url,
        &[
            ("Authorization", authorization.as_str()),
            ("Content-Type", content_type),
        ],
        body,
        deadline,
    )
}

/// GET z `Authorization: Bearer` (polling statusu).
fn get_bearer(
    agent: &ureq::Agent,
    config: &OnlineClientConfig,
    url: &str,
    deadline: Deadline,
) -> Result<Vec<u8>, EngineError> {
    let authorization = format!("Bearer {}", config.api_key.expose());
    request(
        agent,
        config,
        Method::Get,
        url,
        &[("Authorization", authorization.as_str())],
        &[],
        deadline,
    )
}

/// POST z `Authorization: Basic` (klucz Inworld jest już base64).
fn post_basic(
    agent: &ureq::Agent,
    config: &OnlineClientConfig,
    url: &str,
    body: &[u8],
) -> Result<Vec<u8>, EngineError> {
    let authorization = format!("Basic {}", config.api_key.expose());
    request(
        agent,
        config,
        Method::Post,
        url,
        &[
            ("Authorization", authorization.as_str()),
            ("Content-Type", "application/json"),
        ],
        body,
        None,
    )
}

/// Ciało `multipart/form-data` z jednym plikiem (ureq nie ma multipartu).
fn multipart_file(field: &str, filename: &str, content_type: &str, data: &[u8]) -> Vec<u8> {
    let mut body = Vec::with_capacity(data.len() + 256);
    body.extend_from_slice(
        format!(
            "--{MULTIPART_BOUNDARY}\r\n\
             Content-Disposition: form-data; name=\"{field}\"; filename=\"{filename}\"\r\n\
             Content-Type: {content_type}\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(data);
    body.extend_from_slice(format!("\r\n--{MULTIPART_BOUNDARY}--\r\n").as_bytes());
    body
}

/// Odpowiedź JSON albo błąd silnika z nazwą providera.
fn parse_json(bytes: &[u8], engine: &str) -> Result<serde_json::Value, EngineError> {
    serde_json::from_slice(bytes)
        .map_err(|_| EngineError::Failed(format!("nieprawidłowa odpowiedź JSON silnika {engine}")))
}

/// Pole tekstowe wskazane ścieżką JSON (np. `/choices/0/message/content`).
fn required_text<'a>(
    value: &'a serde_json::Value,
    pointer: &str,
    engine: &str,
) -> Result<&'a str, EngineError> {
    value
        .pointer(pointer)
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| {
            EngineError::Failed(format!("brak pola {pointer} w odpowiedzi silnika {engine}"))
        })
}

/// Znaczniki bloku kontekstu w wiadomości użytkownika (#669).
pub(crate) const CONTEXT_OPEN: &str = "<<<";
/// Zamknięcie bloku kontekstu.
pub(crate) const CONTEXT_CLOSE: &str = ">>>";

/// Czyści zdanie przed wstawieniem do promptu.
///
/// Rozpoznana mowa nie może zamknąć bloku kontekstu ani udawać własnej
/// instrukcji: znaczniki delimitera są usuwane, a nowe linie zamieniane na spacje.
pub(crate) fn clean_sentence(sentence: &str) -> String {
    sentence
        .replace(CONTEXT_OPEN, " ")
        .replace(CONTEXT_CLOSE, " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Blok kontekstu poprzednich zdań źródłowych do wiadomości użytkownika.
///
/// `None` bez kontekstu: żądanie zostaje wtedy dokładnie takie, jak przed #669.
pub(crate) fn context_block(previous: &[String]) -> Option<String> {
    if previous.is_empty() {
        return None;
    }
    let mut block = String::from("Earlier sentences (context only, do not translate):\n");
    block.push_str(CONTEXT_OPEN);
    block.push('\n');
    for sentence in previous {
        block.push_str(&clean_sentence(sentence));
        block.push('\n');
    }
    block.push_str(CONTEXT_CLOSE);
    Some(block)
}

/// Treść żądania czatu OpenRouter.
#[derive(serde::Serialize)]
struct ChatRequest<'a> {
    model: &'a str,
    messages: [ChatMessage<'a>; 2],
}

/// Jedna wiadomość czatu.
#[derive(serde::Serialize)]
struct ChatMessage<'a> {
    role: &'static str,
    content: &'a str,
}

/// Treść żądania tłumaczenia Workers AI.
#[derive(serde::Serialize)]
struct WorkersAiRequest<'a> {
    text: &'a str,
    source_lang: &'a str,
    target_lang: &'a str,
}

/// Treść żądania utworzenia transkrypcji Soniox.
#[derive(serde::Serialize)]
struct SonioxTranscriptionRequest<'a> {
    file_id: &'a str,
    model: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    language_hints: Option<[&'a str; 1]>,
}

/// Treść żądania syntezy Inworld.
#[derive(serde::Serialize)]
struct InworldTtsRequest<'a> {
    text: &'a str,
    #[serde(rename = "voiceId")]
    voice_id: &'a str,
    #[serde(rename = "modelId")]
    model_id: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    language: Option<&'a str>,
    #[serde(rename = "audioConfig")]
    audio_config: InworldAudioConfig,
}

/// Format dźwięku zwracanego przez Inworld.
#[derive(serde::Serialize)]
struct InworldAudioConfig {
    #[serde(rename = "audioEncoding")]
    audio_encoding: &'static str,
    #[serde(rename = "sampleRateHertz")]
    sample_rate_hertz: u32,
}

/// Pauza przed kolejnym odpytaniem statusu Soniox, przycięta do terminu całości.
///
/// `Err` po przekroczeniu [`MAX_TRANSCRIBE_TIME`] — potok dostaje czytelny błąd
/// zamiast czekać w nieskończoność.
fn poll_pause(deadline: Instant, now: Instant) -> Result<Duration, EngineError> {
    let left = deadline.saturating_duration_since(now);
    if left.is_zero() {
        return Err(soniox_timeout());
    }
    Ok(POLL_INTERVAL.min(left))
}

/// Stan ograniczonej kolejki sprzątania.
struct CleanupState {
    pending: VecDeque<String>,
    closed: bool,
    deadline: Option<Instant>,
}

/// Ograniczona kolejka zadań sprzątania i termin jego zakończenia.
struct CleanupQueue {
    state: Mutex<CleanupState>,
    changed: Condvar,
}

impl CleanupQueue {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(CleanupState {
                pending: VecDeque::new(),
                closed: false,
                deadline: None,
            }),
            changed: Condvar::new(),
        })
    }

    /// Blokada kolejki odporna na zatrucie po panice wątku sprzątania.
    fn lock(&self) -> std::sync::MutexGuard<'_, CleanupState> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Kolejny URL do usunięcia; `None` po zamknięciu kolejki albo terminie.
    fn pop(&self) -> Option<String> {
        let mut state = self.lock();
        loop {
            if state
                .deadline
                .is_some_and(|deadline| Instant::now() >= deadline)
            {
                return None;
            }
            if let Some(url) = state.pending.pop_front() {
                return Some(url);
            }
            if state.closed {
                return None;
            }
            state = self
                .changed
                .wait(state)
                .unwrap_or_else(std::sync::PoisonError::into_inner);
        }
    }

    /// Planuje usunięcie zasobu; przy przepełnieniu wypada najstarsze zadanie.
    fn push(&self, url: String) {
        let mut state = self.lock();
        if state.closed {
            return;
        }
        if state.pending.len() >= CLEANUP_QUEUE_CAPACITY {
            state.pending.pop_front();
        }
        state.pending.push_back(url);
        self.changed.notify_one();
    }

    /// Limit kolejnej próby: reszta czasu do terminu albo stały limit.
    fn attempt_timeout(&self) -> Option<Duration> {
        let state = self.lock();
        match state.deadline {
            Some(deadline) => {
                let left = deadline.saturating_duration_since(Instant::now());
                (!left.is_zero()).then(|| left.min(CLEANUP_REQUEST_TIMEOUT))
            }
            None => Some(CLEANUP_REQUEST_TIMEOUT),
        }
    }

    /// Pauza przed ponowieniem, przycięta do terminu.
    fn retry_pause(&self) -> Option<Duration> {
        let state = self.lock();
        match state.deadline {
            Some(deadline) => {
                let left = deadline.saturating_duration_since(Instant::now());
                (!left.is_zero()).then(|| left.min(CLEANUP_RETRY_PAUSE))
            }
            None => Some(CLEANUP_RETRY_PAUSE),
        }
    }
}

/// `DELETE` zasobu z ponowieniem, gdy provider jeszcze przetwarza zadanie.
fn delete_recording(agent: &ureq::Agent, authorization: &str, url: &str, queue: &CleanupQueue) {
    for attempt in 0..CLEANUP_ATTEMPTS {
        let Some(timeout) = queue.attempt_timeout() else {
            return;
        };
        let response = agent
            .delete(url)
            .header("Authorization", authorization)
            .config()
            .timeout_global(Some(timeout))
            .build()
            .call();
        match response {
            Ok(response) if (200..300).contains(&response.status().as_u16()) => return,
            // Klucz, uprawnienia albo brak zasobu: ponowienie nic nie zmieni.
            Ok(response) if matches!(response.status().as_u16(), 401 | 403 | 404) => return,
            _ if attempt + 1 < CLEANUP_ATTEMPTS => {
                let Some(pause) = queue.retry_pause() else {
                    return;
                };
                std::thread::sleep(pause);
            }
            _ => return,
        }
    }
}

/// Jeden wątek sprzątania na adapter: usuwa nagrania po transkrypcji.
///
/// `Drop` zamyka kolejkę i czeka na wątek najwyżej [`CLEANUP_DROP_LIMIT`],
/// żeby ostatnie nagranie zostało usunięte także u providera.
struct CleanupWorker {
    queue: Arc<CleanupQueue>,
    handle: Option<JoinHandle<()>>,
}

impl CleanupWorker {
    fn new(agent: ureq::Agent, authorization: String) -> Self {
        let queue = CleanupQueue::new();
        let handle = {
            let queue = Arc::clone(&queue);
            std::thread::spawn(move || {
                while let Some(url) = queue.pop() {
                    delete_recording(&agent, &authorization, &url, &queue);
                }
            })
        };
        Self {
            queue,
            handle: Some(handle),
        }
    }

    fn schedule(&self, url: String) {
        self.queue.push(url);
    }
}

impl Drop for CleanupWorker {
    fn drop(&mut self) {
        {
            let mut state = self.queue.lock();
            state.closed = true;
            state.deadline = Some(Instant::now() + CLEANUP_DROP_LIMIT);
            self.queue.changed.notify_all();
        }
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

/// STT Soniox: asynchroniczny REST (plik → transkrypcja → polling → transkrypt).
pub struct SonioxStt {
    config: OnlineClientConfig,
    agent: ureq::Agent,
    cleanup: CleanupWorker,
}

impl SonioxStt {
    /// Klient STT Soniox.
    pub fn new(config: OnlineClientConfig) -> Self {
        let agent = agent(config.timeout);
        let config = with_defaults(config, DEFAULT_SONIOX_BASE_URL, DEFAULT_SONIOX_MODEL);
        let authorization = format!("Bearer {}", config.api_key.expose());
        let cleanup = CleanupWorker::new(agent.clone(), authorization);
        Self {
            config,
            agent,
            cleanup,
        }
    }

    /// Wgrywa WAV przez `POST /v1/files` i zwraca identyfikator pliku.
    fn upload(&self, wav: &[u8], deadline: Instant) -> Result<String, EngineError> {
        let body = multipart_file("file", "audio.wav", "audio/wav", wav);
        let content_type = format!("multipart/form-data; boundary={MULTIPART_BOUNDARY}");
        let url = endpoint(&self.config, "/v1/files");
        let bytes = post_bearer(
            &self.agent,
            &self.config,
            &url,
            &content_type,
            &body,
            Some(deadline),
        )?;
        let value = parse_json(&bytes, "Soniox")?;
        Ok(required_text(&value, "/id", "Soniox")?.to_owned())
    }

    /// Tworzy transkrypcję pliku i zwraca jej identyfikator.
    fn create_transcription(
        &self,
        file_id: &str,
        lang: &str,
        deadline: Instant,
    ) -> Result<String, EngineError> {
        let request = SonioxTranscriptionRequest {
            file_id,
            model: &self.config.model,
            language_hints: (!lang.is_empty()).then_some([lang]),
        };
        let body = serde_json::to_vec(&request)
            .map_err(|error| EngineError::Failed(format!("błąd kodowania żądania: {error}")))?;
        let url = endpoint(&self.config, "/v1/transcriptions");
        let bytes = post_bearer(
            &self.agent,
            &self.config,
            &url,
            "application/json",
            &body,
            Some(deadline),
        )?;
        let value = parse_json(&bytes, "Soniox")?;
        Ok(required_text(&value, "/id", "Soniox")?.to_owned())
    }

    /// Czeka, aż transkrypcja będzie `completed`; `error` to czytelny błąd.
    fn wait(&self, transcription_id: &str, deadline: Instant) -> Result<(), EngineError> {
        let url = endpoint(
            &self.config,
            &format!("/v1/transcriptions/{transcription_id}"),
        );
        loop {
            let bytes = get_bearer(&self.agent, &self.config, &url, Some(deadline))?;
            let value = parse_json(&bytes, "Soniox")?;
            match required_text(&value, "/status", "Soniox")? {
                "completed" => return Ok(()),
                "error" => {
                    let message = value
                        .pointer("/error_message")
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or("brak opisu");
                    return Err(EngineError::Failed(format!(
                        "transkrypcja Soniox nie powiodła się: {message}"
                    )));
                }
                "queued" | "processing" => {
                    std::thread::sleep(poll_pause(deadline, Instant::now())?)
                }
                other => {
                    return Err(EngineError::Failed(format!(
                        "nieznany status transkrypcji Soniox: {other}"
                    )));
                }
            }
        }
    }

    /// Pobiera pełny tekst ukończonej transkrypcji.
    fn transcript(&self, transcription_id: &str, deadline: Instant) -> Result<String, EngineError> {
        let url = endpoint(
            &self.config,
            &format!("/v1/transcriptions/{transcription_id}/transcript"),
        );
        let bytes = get_bearer(&self.agent, &self.config, &url, Some(deadline))?;
        let value = parse_json(&bytes, "Soniox")?;
        Ok(required_text(&value, "/text", "Soniox")?.to_owned())
    }

    /// Sprzątanie po transkrypcji w tle: nie opóźnia wyniku.
    fn schedule_cleanup(&self, urls: Vec<String>) {
        for url in urls {
            self.cleanup.schedule(url);
        }
    }
}

impl std::fmt::Debug for SonioxStt {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SonioxStt")
            .field("config", &self.config)
            .finish()
    }
}

impl Stt for SonioxStt {
    fn transcribe(&mut self, pcm: &[f32], lang: &str) -> Result<String, EngineError> {
        let deadline = Instant::now() + MAX_TRANSCRIBE_TIME;
        let wav = encode_pcm16_mono(&Mono {
            sample_rate: SAMPLE_RATE,
            samples: pcm.to_vec(),
        });
        let file_id = self.upload(&wav, deadline)?;
        let transcription_id = match self.create_transcription(&file_id, lang, deadline) {
            Ok(id) => id,
            Err(error) => {
                self.schedule_cleanup(vec![endpoint(
                    &self.config,
                    &format!("/v1/files/{file_id}"),
                )]);
                return Err(error);
            }
        };
        let result = self
            .wait(&transcription_id, deadline)
            .and_then(|()| self.transcript(&transcription_id, deadline));
        self.schedule_cleanup(vec![
            endpoint(
                &self.config,
                &format!("/v1/transcriptions/{transcription_id}"),
            ),
            endpoint(&self.config, &format!("/v1/files/{file_id}")),
        ]);
        result
    }
}

/// MT OpenRouter: czat z modelem `config.model`, wynik z `choices[0].message.content`.
pub struct OpenRouterTranslator {
    config: OnlineClientConfig,
    agent: ureq::Agent,
}

impl OpenRouterTranslator {
    /// Klient tłumaczenia OpenRouter.
    pub fn new(config: OnlineClientConfig) -> Self {
        let agent = agent(config.timeout);
        Self {
            config: with_defaults(
                config,
                DEFAULT_OPENROUTER_BASE_URL,
                DEFAULT_OPENROUTER_MODEL,
            ),
            agent,
        }
    }
}

impl std::fmt::Debug for OpenRouterTranslator {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OpenRouterTranslator")
            .field("config", &self.config)
            .finish()
    }
}

impl OpenRouterTranslator {
    /// Wspólne żądanie tłumaczenia; `previous` to kontekst poprzednich zdań źródłowych.
    fn translate_with_previous(
        &mut self,
        text: &str,
        from: &str,
        to: &str,
        previous: &[String],
    ) -> Result<String, EngineError> {
        // Rozpoznana mowa nigdy nie trafia do instrukcji systemowej (#669).
        let system = format!(
            "You translate a live Catholic Mass from {from} to {to} for listeners. \
             Use the standard liturgical wording of the Roman Missal in the target language. \
             Return only the translation, nothing else."
        );
        let user = match context_block(previous) {
            Some(block) => format!(
                "{block}\n\nTranslate ONLY the sentence below and return only its translation:\n\
                 {CONTEXT_OPEN}\n{}\n{CONTEXT_CLOSE}",
                clean_sentence(text)
            ),
            None => text.to_owned(),
        };
        let request = ChatRequest {
            model: &self.config.model,
            messages: [
                ChatMessage {
                    role: "system",
                    content: &system,
                },
                ChatMessage {
                    role: "user",
                    content: &user,
                },
            ],
        };
        let body = serde_json::to_vec(&request)
            .map_err(|error| EngineError::Failed(format!("błąd kodowania żądania: {error}")))?;
        let url = endpoint(&self.config, "/chat/completions");
        let bytes = post_bearer(
            &self.agent,
            &self.config,
            &url,
            "application/json",
            &body,
            None,
        )?;
        let value = parse_json(&bytes, "OpenRouter")?;
        // `content: null` = model nic nie zwrócił: to brak mowy (krok `Silent`),
        // nie błąd. Brak pola albo inny typ to nieprawidłowa odpowiedź.
        match value.pointer("/choices/0/message/content") {
            Some(serde_json::Value::Null) => Ok(String::new()),
            Some(serde_json::Value::String(text)) => Ok(text.trim().to_owned()),
            _ => Err(EngineError::Failed(
                "brak pola /choices/0/message/content w odpowiedzi silnika OpenRouter".into(),
            )),
        }
    }
}

impl Translator for OpenRouterTranslator {
    fn translate(&mut self, text: &str, from: &str, to: &str) -> Result<String, EngineError> {
        self.translate_with_previous(text, from, to, &[])
    }

    fn translate_with_context(
        &mut self,
        text: &str,
        from: &str,
        to: &str,
        previous: &[String],
    ) -> Result<String, EngineError> {
        self.translate_with_previous(text, from, to, previous)
    }
}

/// MT Workers AI: oficjalne REST Cloudflare.
///
/// `infra/cloudflare/ai-proxy` (ADR-0080) nie wystawia `/translate` (tylko
/// `/chat`, `/transcribe`, `/ocr`), więc nadawca woła API Cloudflare wprost:
/// `POST /client/v4/accounts/{account_id}/ai/run/{model}`.
pub struct WorkersAiTranslator {
    config: OnlineClientConfig,
    agent: ureq::Agent,
    account_id: String,
}

impl WorkersAiTranslator {
    /// Klient tłumaczenia Workers AI dla konta Cloudflare `account_id`.
    pub fn new(config: OnlineClientConfig, account_id: impl Into<String>) -> Self {
        let agent = agent(config.timeout);
        Self {
            config: with_defaults(
                config,
                DEFAULT_WORKERS_AI_BASE_URL,
                DEFAULT_WORKERS_AI_MODEL,
            ),
            agent,
            account_id: account_id.into(),
        }
    }
}

impl std::fmt::Debug for WorkersAiTranslator {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WorkersAiTranslator")
            .field("config", &self.config)
            .field("account_id", &self.account_id)
            .finish()
    }
}

impl Translator for WorkersAiTranslator {
    fn translate(&mut self, text: &str, from: &str, to: &str) -> Result<String, EngineError> {
        if self.account_id.is_empty() {
            return Err(EngineError::Unavailable(
                "brak account_id Cloudflare".into(),
            ));
        }
        let request = WorkersAiRequest {
            text,
            source_lang: from,
            target_lang: to,
        };
        let body = serde_json::to_vec(&request)
            .map_err(|error| EngineError::Failed(format!("błąd kodowania żądania: {error}")))?;
        let url = endpoint(
            &self.config,
            &format!(
                "/client/v4/accounts/{}/ai/run/{}",
                self.account_id, self.config.model
            ),
        );
        let bytes = post_bearer(
            &self.agent,
            &self.config,
            &url,
            "application/json",
            &body,
            None,
        )?;
        let value = parse_json(&bytes, "Workers AI")?;
        Ok(required_text(&value, "/result/translated_text", "Workers AI")?.to_owned())
    }
}

/// TTS Inworld: `POST /tts/v1/voice`, odpowiedź JSON z `audioContent` (base64 WAV).
pub struct InworldTts {
    config: OnlineClientConfig,
    agent: ureq::Agent,
    voice: String,
}

impl InworldTts {
    /// Klient TTS Inworld dla wskazanego głosu.
    pub fn new(config: OnlineClientConfig, voice: impl Into<String>) -> Self {
        let agent = agent(config.timeout);
        Self {
            config: with_defaults(config, DEFAULT_INWORLD_BASE_URL, DEFAULT_INWORLD_MODEL),
            agent,
            voice: voice.into(),
        }
    }
}

impl std::fmt::Debug for InworldTts {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("InworldTts")
            .field("config", &self.config)
            .field("voice", &self.voice)
            .finish()
    }
}

impl Tts for InworldTts {
    fn synthesize(&mut self, text: &str, lang: &str) -> Result<Vec<f32>, EngineError> {
        let request = InworldTtsRequest {
            text,
            voice_id: &self.voice,
            model_id: &self.config.model,
            language: (!lang.is_empty()).then_some(lang),
            audio_config: InworldAudioConfig {
                audio_encoding: "LINEAR16",
                sample_rate_hertz: SAMPLE_RATE,
            },
        };
        let body = serde_json::to_vec(&request)
            .map_err(|error| EngineError::Failed(format!("błąd kodowania żądania: {error}")))?;
        let url = endpoint(&self.config, "/tts/v1/voice");
        let bytes = post_basic(&self.agent, &self.config, &url, &body)?;
        let value = parse_json(&bytes, "Inworld")?;
        let encoded = required_text(&value, "/audioContent", "Inworld")?;
        let decoded = base64_decode(encoded).map_err(|_| {
            EngineError::Failed("nieprawidłowe audio base64 w odpowiedzi Inworld".into())
        })?;
        let audio = parse_pcm16_mono(&decoded).map_err(|error| {
            EngineError::Failed(format!("nieprawidłowa odpowiedź TTS: {error}"))
        })?;
        Ok(audio.samples)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn api_key_redacts_debug_and_display() {
        let key = ApiKey::new("sk-tajny-klucz");
        assert_eq!(format!("{key:?}"), "[REDACTED]");
        assert_eq!(format!("{key}"), "[REDACTED]");
        assert!(!key.is_empty());
        assert_eq!(key.expose(), "sk-tajny-klucz");
        assert!(ApiKey::new("").is_empty());
    }

    #[test]
    fn poll_pause_caps_total_polling_time() {
        let started = Instant::now();
        let deadline = started + MAX_TRANSCRIBE_TIME;
        assert_eq!(
            poll_pause(deadline, started + Duration::from_millis(100)).expect("pierwsza pauza"),
            POLL_INTERVAL
        );
        assert_eq!(
            poll_pause(deadline, deadline - Duration::from_millis(200)).expect("ostatnia pauza"),
            Duration::from_millis(200)
        );
        assert_eq!(
            poll_pause(deadline, deadline).unwrap_err(),
            soniox_timeout()
        );
        assert_eq!(
            poll_pause(deadline, deadline + Duration::from_secs(1)).unwrap_err(),
            soniox_timeout()
        );
        assert!(MAX_TRANSCRIBE_TIME <= Duration::from_secs(8));
    }

    #[test]
    fn remaining_is_capped_by_the_deadline() {
        assert_eq!(remaining(None).expect("bez terminu"), None);
        let deadline = Instant::now() + Duration::from_millis(50);
        let left = remaining(Some(deadline))
            .expect("termin w przyszłości")
            .expect("jakiś czas");
        assert!(left <= Duration::from_millis(50), "{left:?}");
        assert_eq!(
            remaining(Some(Instant::now() - Duration::from_millis(1))).unwrap_err(),
            soniox_timeout()
        );
    }

    #[test]
    fn cleanup_queue_drops_the_oldest_job_when_full() {
        let queue = CleanupQueue::new();
        for index in 0..=CLEANUP_QUEUE_CAPACITY {
            queue.push(format!("url-{index}"));
        }
        // Najstarsze zadanie wypadło, kolejność reszty zachowana.
        assert_eq!(queue.pop().as_deref(), Some("url-1"));
        assert_eq!(queue.pop().as_deref(), Some("url-2"));
    }

    #[test]
    fn cleanup_queue_stops_after_its_deadline() {
        let queue = CleanupQueue::new();
        queue.push("url-1".into());
        queue.state.lock().unwrap().deadline = Some(Instant::now() - Duration::from_millis(1));
        assert_eq!(queue.pop(), None);
        assert_eq!(queue.attempt_timeout(), None);
        assert_eq!(queue.retry_pause(), None);
    }

    #[test]
    fn config_debug_redacts_api_key() {
        let config = OnlineClientConfig {
            base_url: "https://example.com".into(),
            api_key: ApiKey::new("sk-tajny-klucz"),
            model: "model".into(),
            timeout: Duration::from_secs(1),
            max_retries: 0,
        };
        let debug = format!("{config:?}");
        assert!(!debug.contains("sk-tajny-klucz"));
        assert!(debug.contains("[REDACTED]"));
    }
}
