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
use crate::google_adapters::{base64_decode, to_output_rate};
use crate::http_retry::{backoff_delay, retry_after_exceeds_ceiling};
use crate::openrouter_adapters::{Models, provider};
use crate::pipeline::{CONTEXT_SENTENCES, EngineError, Stt, Translator, Tts};
use crate::sink::OUTPUT_SAMPLE_RATE;
use crate::wav::{Mono, encode_pcm16_mono, parse_pcm16_mono};
use std::hash::BuildHasher;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// Pauza między odpytywaniami statusu transkrypcji Soniox (nie zalewamy API
/// zapytaniami przy krótkich fragmentach mowy).
const POLL_INTERVAL: Duration = Duration::from_millis(500);

/// Górny limit całego wywołania Soniox: od uploadu do transkryptu, z ponowieniami.
/// Każde żądanie dostaje tylko czas, który został.
const MAX_TRANSCRIBE_TIME: Duration = Duration::from_secs(8);

/// Ile `Drop` adaptera daje wątkowi sprzątania na dokończenie pracy.
const CLEANUP_DROP_LIMIT: Duration = Duration::from_secs(2);

/// Limit pojedynczego żądania `DELETE` w tle.
const CLEANUP_REQUEST_TIMEOUT: Duration = Duration::from_millis(500);

/// Po zamknięciu adaptera znane usunięcia są ponawiane co tyle, aż do terminu `Drop`.
const CLEANUP_CLOSE_RETRY: Duration = Duration::from_millis(300);

/// Limit pojedynczej strony listowania w tle; dłuższa nie może przedłużyć `Drop`.
const CLEANUP_LIST_TIMEOUT: Duration = Duration::from_secs(1);

/// Najwięcej odniesień czekających na sprzątanie. Przy pełnej liście wypada to, które
/// przeszło najwięcej przebiegów (przy remisie najstarsze); nowe zawsze wchodzi.
const CLEANUP_ENTRY_LIMIT: usize = 500;

/// Największa liczba stron jednej listy przy zamiataniu osieroconych kopii.
const SWEEP_MAX_PAGES: usize = 10;

/// Rozmiar strony listy Soniox przy zamiataniu.
const SWEEP_PAGE_LIMIT: usize = 1000;

/// Opóźnienia kolejnych przebiegów sprzątania odniesienia: od razu, potem 5 s, 30 s
/// i 120 s (razem 155 s). Pozwalają złapać plik zapisany już po pierwszym terminie.
/// Po ostatnim przebiegu odniesienie jest porzucane.
const SWEEP_DELAYS: [Duration; 4] = [
    Duration::ZERO,
    Duration::from_secs(5),
    Duration::from_secs(30),
    Duration::from_secs(120),
];

/// Licznik wypowiedzi w procesie: każde odniesienie jest unikalne.
static UTTERANCE_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Odniesienie wypowiedzi do `client_reference_id` Soniox (#701).
///
/// Losowy skrót z licznika wypowiedzi i ziarna `RandomState` (tylko std, bez
/// zależności). Nie zawiera tekstu, klucza ani danych osobowych; ta sama
/// wartość idzie przy każdej próbie uploadu i utworzenia transkrypcji jednej
/// wypowiedzi, więc zamiatanie rozpoznaje jej osierocone kopie.
fn utterance_reference() -> String {
    let counter = UTTERANCE_COUNTER.fetch_add(1, Ordering::Relaxed);
    let hash = std::collections::hash_map::RandomState::new().hash_one(counter);
    format!("ordynariat-{hash:016x}-{counter}")
}

/// Granica części `multipart/form-data` (stała, unikalna dla tego klienta).
const MULTIPART_BOUNDARY: &str = "----broadcaster-multipart-7f3a";

/// Domyślny adres API Soniox.
const DEFAULT_SONIOX_BASE_URL: &str = "https://api.soniox.com";
/// Aktualny model asynchronicznego STT Soniox (docs: /stt/models).
const DEFAULT_SONIOX_MODEL: &str = "stt-async-v6";

/// Domyślny adres API OpenRouter.
pub(crate) const DEFAULT_OPENROUTER_BASE_URL: &str = "https://openrouter.ai/api/v1";
/// Tłumaczenie: główny i zapasowy innej firmy (ADR-0164).
const OPENROUTER_MT_MODELS: [&str; 2] =
    ["openai/gpt-6.1-terra", "deepseek/deepseek-v4.1-flash-1214"];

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
pub(crate) fn with_defaults(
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
pub(crate) fn endpoint(config: &OnlineClientConfig, path: &str) -> String {
    format!("{}{path}", config.base_url.trim_end_matches('/'))
}

/// Agent HTTP z limitami czasu i statusami HTTP jako zwykłą odpowiedzią.
pub(crate) fn agent(timeout: Duration) -> ureq::Agent {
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
        .timeout_per_write(Some(timeout))
        .build()
        .into()
}

/// Błąd transportu HTTP na wspólny błąd silnika (limit czasu osobno).
pub(crate) fn map_transport_error(error: ureq::Error) -> EngineError {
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

/// Czy błąd transportu mógł zostawić żądanie po stronie serwera.
///
/// Nie mogły: brak hosta (DNS), odrzucone połączenie i limit czasu przy
/// rozwiązywaniu nazwy albo łączeniu. Reszta (w tym `Timeout::Global`) mogła.
fn maybe_reached(error: &ureq::Error) -> bool {
    match error {
        ureq::Error::HostNotFound | ureq::Error::ConnectionFailed => false,
        ureq::Error::Timeout(timeout) => {
            !matches!(timeout, ureq::Timeout::Resolve | ureq::Timeout::Connect)
        }
        ureq::Error::Io(io) if io.kind() == std::io::ErrorKind::ConnectionRefused => false,
        _ => true,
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

/// Termin żądania i informacja, czy któraś próba mogła zostawić zasób
/// po stronie providera bez czytelnej odpowiedzi.
struct AttemptState<'a> {
    deadline: Deadline,
    maybe_stored: &'a mut bool,
}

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
/// i pauzę ponowienia do czasu, który został. `maybe_stored` ustawia się na
/// `true`, gdy któraś próba mogła zakończyć się po stronie providera bez
/// czytelnej odpowiedzi (5xx, timeout, zerwane połączenie, nieczytelne ciało).
fn send_with_retries(
    agent: &ureq::Agent,
    max_retries: usize,
    method: Method,
    url: &str,
    headers: &[(&str, &str)],
    body: &[u8],
    state: AttemptState<'_>,
) -> Result<Vec<u8>, EngineError> {
    let AttemptState {
        deadline,
        maybe_stored,
    } = state;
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
            Err(error) => {
                // Tylko błąd po dotarciu do serwera mógł zostawić zasób u providera:
                // DNS, odrzucone połączenie i limit przy łączeniu niczego nie zapisały.
                if maybe_reached(&error) {
                    *maybe_stored = true;
                }
                return Err(map_transport_error(error));
            }
        };
        let status = response.status().as_u16();
        match status {
            200..=299 => {
                return response.into_body().read_to_vec().map_err(|error| {
                    *maybe_stored = true;
                    map_transport_error(error)
                });
            }
            401 | 403 => {
                return Err(EngineError::Unavailable(
                    "klucz API odrzucony: nieprawidłowy albo bez uprawnień do tej usługi".into(),
                ));
            }
            429 | 500..=599 if attempt < max_retries => {
                if status != 429 {
                    // 5xx: serwer mógł przyjąć i zapisać żądanie przed błędem.
                    *maybe_stored = true;
                }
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
                if status != 429 {
                    *maybe_stored = true;
                }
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
    state: AttemptState<'_>,
) -> Result<Vec<u8>, EngineError> {
    if config.api_key.is_empty() {
        return Err(EngineError::Unavailable("brak klucza API".into()));
    }
    send_with_retries(agent, config.max_retries, method, url, headers, body, state)
}

/// POST z `Authorization: Bearer`.
pub(crate) fn post_bearer(
    agent: &ureq::Agent,
    config: &OnlineClientConfig,
    url: &str,
    content_type: &str,
    body: &[u8],
    deadline: Deadline,
) -> Result<Vec<u8>, EngineError> {
    let mut maybe_stored = false;
    post_bearer_tracked(
        agent,
        config,
        url,
        content_type,
        body,
        deadline,
        &mut maybe_stored,
    )
}

/// POST z `Authorization: Bearer`, raportujący czy któraś próba mogła
/// zostawić zasób po stronie providera.
fn post_bearer_tracked(
    agent: &ureq::Agent,
    config: &OnlineClientConfig,
    url: &str,
    content_type: &str,
    body: &[u8],
    deadline: Deadline,
    maybe_stored: &mut bool,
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
        AttemptState {
            deadline,
            maybe_stored,
        },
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
    let mut maybe_stored = false;
    request(
        agent,
        config,
        Method::Get,
        url,
        &[("Authorization", authorization.as_str())],
        &[],
        AttemptState {
            deadline,
            maybe_stored: &mut maybe_stored,
        },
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
    let mut maybe_stored = false;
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
        AttemptState {
            deadline: None,
            maybe_stored: &mut maybe_stored,
        },
    )
}

/// Ciało `multipart/form-data` z polem `client_reference_id` i jednym plikiem
/// (ureq nie ma multipartu).
fn multipart_file(
    field: &str,
    filename: &str,
    content_type: &str,
    data: &[u8],
    reference: &str,
) -> Vec<u8> {
    let mut body = Vec::with_capacity(data.len() + 512);
    body.extend_from_slice(
        format!(
            "--{MULTIPART_BOUNDARY}\r\n\
             Content-Disposition: form-data; name=\"client_reference_id\"\r\n\r\n\
             {reference}\r\n"
        )
        .as_bytes(),
    );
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
pub(crate) fn parse_json(bytes: &[u8], engine: &str) -> Result<serde_json::Value, EngineError> {
    serde_json::from_slice(bytes)
        .map_err(|_| EngineError::Failed(format!("nieprawidłowa odpowiedź JSON silnika {engine}")))
}

/// Pole tekstowe wskazane ścieżką JSON (np. `/choices/0/message/content`).
pub(crate) fn required_text<'a>(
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
    client_reference_id: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    language_hints: Option<Vec<&'a str>>,
}

/// Podpowiedzi języków dla Soniox: język główny oraz włoski przy przełączeniu mówcy.
///
/// Soniox nie ma kodu BCP-47 dla łaciny (`la`), więc podajemy włoski jako
/// drugą podpowiedź; fonetycznie przepisana łacina jest tłumaczona na etapie MT.
fn soniox_language_hints(lang: &str) -> Option<Vec<&str>> {
    if lang.is_empty() {
        return None;
    }
    let mut hints = vec![lang];
    if !lang.eq_ignore_ascii_case("it") && !lang.to_ascii_lowercase().starts_with("it-") {
        hints.push("it");
    }
    Some(hints)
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

/// Odniesienie wypowiedzi czekające na sprzątanie.
///
/// Przebieg najpierw usuwa znane adresy, po jednym żądaniu na adres. Gdy upload albo
/// utworzenie transkrypcji mogły zostawić zasób bez identyfikatora, odniesienie bierze
/// udział we wspólnym listowaniu tego przebiegu.
struct Entry {
    /// `client_reference_id` wypowiedzi.
    reference: String,
    /// Adresy znanych zasobów, których jeszcze nie usunięto.
    known: Vec<String>,
    /// Czy listować pliki (upload mógł zostawić plik bez identyfikatora).
    list_files: bool,
    /// Czy listować transkrypcje (utworzenie mogło zostawić transkrypcję bez identyfikatora).
    list_transcriptions: bool,
    /// Numer przebiegu, czyli indeks w [`SWEEP_DELAYS`].
    pass: usize,
    /// Termin przebiegu. `None`: znane adresy są przerobione i odniesienie czeka
    /// na listowanie (tylko gdy ma listy) albo jest właśnie obsługiwane.
    due: Option<Instant>,
}

impl Entry {
    /// Czy odniesienie czeka na wspólne listowanie tego przebiegu.
    fn waiting_for_listing(&self) -> bool {
        self.due.is_none() && (self.list_files || self.list_transcriptions)
    }

    /// Czy odniesienie potrzebuje listy danego rodzaju.
    fn wants(&self, kind: SweepKind) -> bool {
        match kind {
            SweepKind::Transcriptions => self.list_transcriptions,
            SweepKind::Files => self.list_files,
        }
    }
}

/// Przechodzi do następnego przebiegu i ustawia jego termin od `now`.
///
/// `false`, gdy przebiegi się skończyły: odniesienie wygasa.
fn schedule_next(entry: &mut Entry, delays: &[Duration], now: Instant) -> bool {
    entry.pass += 1;
    match delays.get(entry.pass) {
        Some(delay) => {
            entry.due = Some(now + *delay);
            true
        }
        None => false,
    }
}

/// Stan kolejki sprzątania.
struct CleanupState {
    /// Odniesienia w kolejności dopisania.
    entries: Vec<Entry>,
    /// `Drop` zamknął adapter: nowych odniesień nie przyjmujemy.
    closed: bool,
    /// Koniec pracy po `Drop`.
    deadline: Option<Instant>,
}

/// Kolejka sprzątania: odniesienia i ich terminy. Wątek ją obsługuje, wypowiedzi tylko dopisują.
struct CleanupQueue {
    state: Mutex<CleanupState>,
    changed: Condvar,
    /// Opóźnienia przebiegów (produkcyjnie [`SWEEP_DELAYS`]).
    sweep_delays: Vec<Duration>,
}

impl CleanupQueue {
    fn new(sweep_delays: Vec<Duration>) -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(CleanupState {
                entries: Vec::new(),
                closed: false,
                deadline: None,
            }),
            changed: Condvar::new(),
            sweep_delays,
        })
    }

    /// Blokada odporna na zatrucie po panice wątku sprzątania.
    fn lock(&self) -> std::sync::MutexGuard<'_, CleanupState> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Dopisuje odniesienie. Przy pełnej liście wypada to, które przeszło najwięcej
    /// przebiegów (przy remisie najstarsze). Ślad w logu nie zawiera identyfikatorów.
    fn add(&self, entry: Entry) {
        let mut state = self.lock();
        if state.closed {
            return;
        }
        if state.entries.len() >= CLEANUP_ENTRY_LIMIT {
            let index = state
                .entries
                .iter()
                .enumerate()
                .max_by_key(|(index, entry)| (entry.pass, std::cmp::Reverse(*index)))
                .map_or(0, |(index, _)| index);
            let dropped = state.entries.remove(index);
            eprintln!(
                "sprzątanie Soniox: pełna lista odniesień, porzucono jedno po {} przebiegach",
                dropped.pass
            );
        }
        state.entries.push(entry);
        self.changed.notify_one();
    }

    /// Najstarsze odniesienie, którego termin minął. Zwraca jego adresy do usunięcia;
    /// wpis zostaje na liście bez terminu do chwili zapisania wyniku ([`Self::finish_batch`]).
    fn take_due(&self) -> Option<(String, Vec<String>)> {
        let mut state = self.lock();
        let now = Instant::now();
        let entry = state
            .entries
            .iter_mut()
            .find(|entry| entry.due.is_some_and(|due| due <= now))?;
        entry.due = None;
        Some((entry.reference.clone(), entry.known.clone()))
    }

    /// Wynik usunięć znanych adresów: usunięte znikają z listy. Bez list odniesienie znika,
    /// gdy nic nie zostało, albo czeka na kolejny przebieg. Z listami czeka na listowanie.
    /// Po zamknięciu adaptera przebiegi się nie zmieniają: zostaje tylko to, co ma co
    /// ponowić do terminu `Drop`.
    fn finish_batch(&self, reference: &str, gone: &[String]) {
        let mut guard = self.lock();
        let state = &mut *guard;
        let Some(index) = state
            .entries
            .iter()
            .position(|entry| entry.reference == reference)
        else {
            return;
        };
        let entry = &mut state.entries[index];
        entry.known.retain(|url| !gone.contains(url));
        if state.closed {
            if entry.known.is_empty() && !entry.waiting_for_listing() {
                state.entries.remove(index);
            }
            return;
        }
        if !(entry.list_files || entry.list_transcriptions)
            && (entry.known.is_empty() || !schedule_next(entry, &self.sweep_delays, Instant::now()))
        {
            state.entries.remove(index);
        }
    }

    /// Czy któreś odniesienie czeka na wspólne listowanie.
    fn has_waiting(&self) -> bool {
        self.lock().entries.iter().any(Entry::waiting_for_listing)
    }

    /// Listy potrzebne odniesieniom czekającym na listowanie; najpierw transkrypcje.
    fn wanted_kinds(&self) -> Vec<SweepKind> {
        let state = self.lock();
        [SweepKind::Transcriptions, SweepKind::Files]
            .into_iter()
            .filter(|kind| {
                state
                    .entries
                    .iter()
                    .any(|entry| entry.waiting_for_listing() && entry.wants(*kind))
            })
            .collect()
    }

    /// Czy pozycja listy należy do odniesienia czekającego na tę listę i nie jest już jego
    /// znanym adresem (adres znany próbujemy osobno, nie dwa razy w jednym przebiegu).
    fn wants_delete(&self, reference: &str, kind: SweepKind, url: &str) -> bool {
        self.lock().entries.iter().any(|entry| {
            entry.reference == reference
                && entry.waiting_for_listing()
                && entry.wants(kind)
                && !entry.known.iter().any(|known| known == url)
        })
    }

    /// Nieudane usunięcie pozycji z listowania zostaje znanym adresem na kolejny przebieg.
    fn keep(&self, reference: &str, url: String) {
        let mut state = self.lock();
        let Some(entry) = state
            .entries
            .iter_mut()
            .find(|entry| entry.reference == reference)
        else {
            return;
        };
        if !entry.known.contains(&url) {
            entry.known.push(url);
        }
    }

    /// Koniec wspólnego listowania: odniesienia, które w nim uczestniczyły, przechodzą
    /// do kolejnego przebiegu, a te bez przebiegów znikają. Po zamknięciu adaptera
    /// odniesienie ze znanym adresem zostaje, żeby termin `Drop` mógł go jeszcze ponowić.
    fn end_listing(&self) {
        let mut state = self.lock();
        let now = Instant::now();
        let closed = state.closed;
        state.entries.retain_mut(|entry| {
            if !entry.waiting_for_listing() {
                return true;
            }
            (closed && !entry.known.is_empty()) || schedule_next(entry, &self.sweep_delays, now)
        });
    }

    /// Czeka na pracę: termin przebiegu albo zmianę kolejki. `false`, gdy adapter został
    /// zamknięty i nie ma czego ponowić. Po zamknięciu znane usunięcia są ponawiane
    /// co [`CLEANUP_CLOSE_RETRY`], nie dłużej niż do terminu `Drop`.
    fn wait(&self) -> bool {
        let mut state = self.lock();
        loop {
            let now = Instant::now();
            let next = state.entries.iter().filter_map(|entry| entry.due).min();
            if next.is_some_and(|due| due <= now) {
                return true;
            }
            if state.closed {
                let deadline = state.deadline.unwrap_or(now);
                if deadline <= now || !state.entries.iter().any(|entry| !entry.known.is_empty()) {
                    return false;
                }
                state = self
                    .changed
                    .wait_timeout(state, CLEANUP_CLOSE_RETRY.min(deadline - now))
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .0;
                // Po pauzie znane adresy są due: jedna próba każdego, potem znowu pauza.
                let now = Instant::now();
                for entry in &mut state.entries {
                    if !entry.known.is_empty() {
                        entry.due = Some(now);
                    }
                }
                return true;
            }
            match next {
                Some(due) => {
                    state = self
                        .changed
                        .wait_timeout(state, due - now)
                        .unwrap_or_else(std::sync::PoisonError::into_inner)
                        .0;
                }
                None => {
                    state = self
                        .changed
                        .wait(state)
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                }
            }
        }
    }

    /// Zamknięcie po `Drop`: nowe odniesienia są ignorowane, praca kończy się najpóźniej po `limit`.
    fn close(&self, limit: Duration) {
        let mut state = self.lock();
        state.closed = true;
        state.deadline = Some(Instant::now() + limit);
        self.changed.notify_all();
    }

    /// Czy termin po `Drop` minął: nie wysyłamy już żadnych żądań.
    fn stopped(&self) -> bool {
        let state = self.lock();
        state.closed
            && state
                .deadline
                .is_some_and(|deadline| Instant::now() >= deadline)
    }

    /// Reszta czasu do terminu po `Drop`, przycięta do `limit`; `None` po terminie.
    fn time_left(&self, limit: Duration) -> Option<Duration> {
        let state = self.lock();
        match state.deadline {
            Some(deadline) => {
                let left = deadline.saturating_duration_since(Instant::now());
                (!left.is_zero()).then(|| left.min(limit))
            }
            None => Some(limit),
        }
    }
}

/// Połączenie z API Soniox używane przez wątek sprzątania.
struct Remote {
    agent: ureq::Agent,
    authorization: String,
    /// Adres bazowy bez końcowego `/`, jak w [`endpoint`].
    base: String,
}

/// Jedno żądanie `DELETE` w tle; `true`, gdy zasób już nie istnieje (2xx albo 404).
///
/// Jedna próba: ponowienie to kolejny przebieg, nie pętla.
fn delete_once(remote: &Remote, queue: &CleanupQueue, url: &str) -> bool {
    let Some(limit) = queue.time_left(CLEANUP_REQUEST_TIMEOUT) else {
        return false;
    };
    let request = remote
        .agent
        .delete(url)
        .header("Authorization", remote.authorization.as_str());
    match with_timeout(request, Some(limit)).call() {
        Ok(response) => matches!(response.status().as_u16(), 200..=299 | 404),
        Err(_) => false,
    }
}

/// Jedna strona listy Soniox z limitem czasu; `None`, gdy nie ma czytelnej odpowiedzi.
fn get_page(
    remote: &Remote,
    queue: &CleanupQueue,
    path: &str,
    cursor: Option<&str>,
) -> Option<Vec<u8>> {
    let limit = queue.time_left(CLEANUP_LIST_TIMEOUT)?;
    let url = format!("{}{path}", remote.base);
    let mut request = remote
        .agent
        .get(url.as_str())
        .header("Authorization", remote.authorization.as_str())
        .query("limit", SWEEP_PAGE_LIMIT.to_string());
    if let Some(cursor) = cursor {
        // `query` sam koduje wartość, więc kursor z `+`, `/` albo `=` dotrze nienaruszony.
        request = request.query("cursor", cursor);
    }
    let response = with_timeout(request, Some(limit)).call().ok()?;
    if !(200..300).contains(&response.status().as_u16()) {
        return None;
    }
    response.into_body().read_to_vec().ok()
}

/// Pozycje jednej strony listy Soniox: `(id, client_reference_id)`.
type ListedItems = Vec<(String, Option<String>)>;

/// Strona listy Soniox: pozycje i kursor następnej strony.
type ListedPage = (ListedItems, Option<String>);

/// Pozycje listy Soniox: `(id, client_reference_id)` i kursor następnej strony.
fn list_items(body: &[u8], field: &str) -> Option<ListedPage> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let items = value
        .get(field)?
        .as_array()?
        .iter()
        .filter_map(|item| {
            let id = item.get("id")?.as_str()?.to_owned();
            let reference = item
                .get("client_reference_id")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned);
            Some((id, reference))
        })
        .collect();
    let cursor = value
        .get("next_page_cursor")
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned);
    Some((items, cursor))
}

/// Rodzaj listy Soniox przy zamiataniu.
#[derive(Clone, Copy)]
enum SweepKind {
    Transcriptions,
    Files,
}

impl SweepKind {
    /// Ścieżka listy i pole JSON z pozycjami.
    fn path(self) -> (&'static str, &'static str) {
        match self {
            Self::Transcriptions => ("/v1/transcriptions", "transcriptions"),
            Self::Files => ("/v1/files", "files"),
        }
    }
}

/// Wynik jednej rundy wspólnego listowania.
enum Round {
    /// Wszystkie potrzebne strony przeczytane.
    Done,
    /// Minął termin po `Drop`: nic więcej nie robimy.
    Stopped,
}

/// Obsługa między żądaniami: najpierw wszystkie due znane usunięcia.
///
/// `Some` przerywa rundę: minął termin po `Drop`.
fn yield_to_known(queue: &CleanupQueue, remote: &Remote) -> Option<Round> {
    serve_due(queue, remote);
    queue.stopped().then_some(Round::Stopped)
}

/// Obsługuje wszystkie odniesienia, których termin minął: jedno żądanie na znany adres.
fn serve_due(queue: &CleanupQueue, remote: &Remote) {
    while !queue.stopped() {
        let Some((reference, urls)) = queue.take_due() else {
            return;
        };
        let gone: Vec<String> = urls
            .into_iter()
            .filter(|url| delete_once(remote, queue, url))
            .collect();
        queue.finish_batch(&reference, &gone);
    }
}

/// Jedna runda wspólnego listowania: strony tylko tych list, których chcą odniesienia
/// czekające na listowanie.
///
/// Przed każdym żądaniem obsługiwane są znane usunięcia, więc nowe nie czekają na koniec
/// listowania. Odniesienie zgłoszone w trakcie rundy czeka na następną rundę: runda nie
/// zaczyna się od nowa.
fn list_round(queue: &CleanupQueue, remote: &Remote) -> Round {
    for kind in queue.wanted_kinds() {
        let (path, field) = kind.path();
        let mut cursor: Option<String> = None;
        for _ in 0..SWEEP_MAX_PAGES {
            if let Some(round) = yield_to_known(queue, remote) {
                return round;
            }
            let Some(body) = get_page(remote, queue, path, cursor.as_deref()) else {
                break;
            };
            let Some((items, next)) = list_items(&body, field) else {
                break;
            };
            for (id, reference) in items {
                let Some(reference) = reference else {
                    continue;
                };
                if let Some(round) = yield_to_known(queue, remote) {
                    return round;
                }
                let url = format!("{}{path}/{id}", remote.base);
                if queue.wants_delete(&reference, kind, &url) && !delete_once(remote, queue, &url) {
                    queue.keep(&reference, url);
                }
            }
            match next {
                Some(next) => cursor = Some(next),
                None => break,
            }
        }
    }
    yield_to_known(queue, remote).unwrap_or(Round::Done)
}

/// Wspólne listowanie dla odniesień czekających na listy. Na końcu każde z nich przechodzi
/// do kolejnego przebiegu albo wygasa.
fn list_pass(queue: &CleanupQueue, remote: &Remote) {
    if matches!(list_round(queue, remote), Round::Done) {
        queue.end_listing();
    }
}

/// Pętla wątku sprzątania: najpierw terminy znanych usunięć, potem wspólne listowanie,
/// a dopiero potem czekanie.
fn cleanup_worker(queue: &CleanupQueue, remote: &Remote) {
    loop {
        if queue.stopped() {
            return;
        }
        serve_due(queue, remote);
        if queue.has_waiting() {
            list_pass(queue, remote);
        } else if !queue.wait() {
            return;
        }
    }
}

/// Wątek sprzątania adaptera: usuwa znane zasoby i zamiata osierocone kopie.
///
/// `Drop` zamyka kolejkę i czeka na wątek najwyżej [`CLEANUP_DROP_LIMIT`]: znane usunięcia
/// idą pierwsze, a listowanie dostaje tylko resztę czasu.
struct CleanupWorker {
    queue: Arc<CleanupQueue>,
    handle: Option<JoinHandle<()>>,
}

impl CleanupWorker {
    fn new(
        agent: ureq::Agent,
        authorization: String,
        base_url: &str,
        sweep_delays: Vec<Duration>,
    ) -> Self {
        let queue = CleanupQueue::new(sweep_delays);
        let remote = Remote {
            agent,
            authorization,
            base: base_url.trim_end_matches('/').to_owned(),
        };
        let handle = {
            let queue = Arc::clone(&queue);
            std::thread::spawn(move || cleanup_worker(&queue, &remote))
        };
        Self {
            queue,
            handle: Some(handle),
        }
    }

    /// Dopisuje odniesienie wypowiedzi do sprzątania.
    fn add(&self, entry: Entry) {
        self.queue.add(entry);
    }
}

impl Drop for CleanupWorker {
    fn drop(&mut self) {
        self.queue.close(CLEANUP_DROP_LIMIT);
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
        Self::build(config, SWEEP_DELAYS.to_vec())
    }

    /// Klient STT Soniox z własnymi przebiegami sprzątania (tylko testy).
    #[doc(hidden)]
    pub fn with_sweep_delays(config: OnlineClientConfig, sweep_delays: &[Duration]) -> Self {
        Self::build(config, sweep_delays.to_vec())
    }

    fn build(config: OnlineClientConfig, sweep_delays: Vec<Duration>) -> Self {
        let agent = agent(config.timeout);
        let config = with_defaults(config, DEFAULT_SONIOX_BASE_URL, DEFAULT_SONIOX_MODEL);
        let authorization = format!("Bearer {}", config.api_key.expose());
        let cleanup =
            CleanupWorker::new(agent.clone(), authorization, &config.base_url, sweep_delays);
        Self {
            config,
            agent,
            cleanup,
        }
    }

    /// Wgrywa WAV przez `POST /v1/files` i zwraca identyfikator pliku.
    ///
    /// `list_files` ustawia się, gdy którakolwiek próba mogła zapisać plik bez czytelnej
    /// odpowiedzi, albo gdy odpowiedź nie ma identyfikatora (do listowania).
    fn upload(
        &self,
        wav: &[u8],
        deadline: Instant,
        utterance: &mut Utterance,
    ) -> Result<String, EngineError> {
        let body = multipart_file("file", "audio.wav", "audio/wav", wav, &utterance.reference);
        let content_type = format!("multipart/form-data; boundary={MULTIPART_BOUNDARY}");
        let url = endpoint(&self.config, "/v1/files");
        let bytes = post_bearer_tracked(
            &self.agent,
            &self.config,
            &url,
            &content_type,
            &body,
            Some(deadline),
            &mut utterance.list_files,
        )?;
        match parse_json(&bytes, "Soniox")
            .and_then(|value| required_text(&value, "/id", "Soniox").map(str::to_owned))
        {
            Ok(id) => Ok(id),
            Err(error) => {
                // 2xx bez czytelnego id: plik mógł zostać zapisany.
                utterance.list_files = true;
                Err(error)
            }
        }
    }

    /// Tworzy transkrypcję pliku i zwraca jej identyfikator.
    ///
    /// `list_transcriptions` ustawia się jak w [`Self::upload`].
    fn create_transcription(
        &self,
        file_id: &str,
        lang: &str,
        deadline: Instant,
        utterance: &mut Utterance,
    ) -> Result<String, EngineError> {
        let body = {
            let request = SonioxTranscriptionRequest {
                file_id,
                model: &self.config.model,
                client_reference_id: &utterance.reference,
                language_hints: soniox_language_hints(lang),
            };
            serde_json::to_vec(&request)
                .map_err(|error| EngineError::Failed(format!("błąd kodowania żądania: {error}")))?
        };
        let url = endpoint(&self.config, "/v1/transcriptions");
        let bytes = post_bearer_tracked(
            &self.agent,
            &self.config,
            &url,
            "application/json",
            &body,
            Some(deadline),
            &mut utterance.list_transcriptions,
        )?;
        match parse_json(&bytes, "Soniox")
            .and_then(|value| required_text(&value, "/id", "Soniox").map(str::to_owned))
        {
            Ok(id) => Ok(id),
            Err(error) => {
                utterance.list_transcriptions = true;
                Err(error)
            }
        }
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

    /// Cała wypowiedź: upload, transkrypcja, oczekiwanie i transkrypt.
    ///
    /// Zasoby zapisuje w `utterance`, żeby po błędzie sprzątanie znało identyfikatory
    /// do zwykłego usunięcia.
    fn run_utterance(
        &self,
        wav: &[u8],
        lang: &str,
        deadline: Instant,
        utterance: &mut Utterance,
    ) -> Result<String, EngineError> {
        let file_id = self.upload(wav, deadline, utterance)?;
        utterance.file_id = Some(file_id.clone());
        let transcription_id = self.create_transcription(&file_id, lang, deadline, utterance)?;
        utterance.transcription_id = Some(transcription_id.clone());
        self.wait(&transcription_id, deadline)?;
        self.transcript(&transcription_id, deadline)
    }

    /// Sprzątanie po wypowiedzi: jedno odniesienie ze znanymi zasobami i listami,
    /// których może wymagać. Bez zasobów i bez list nie ma czego sprzątać.
    fn finish_utterance(&self, utterance: &Utterance) {
        let mut known = Vec::new();
        if let Some(id) = &utterance.transcription_id {
            known.push(endpoint(&self.config, &format!("/v1/transcriptions/{id}")));
        }
        if let Some(id) = &utterance.file_id {
            known.push(endpoint(&self.config, &format!("/v1/files/{id}")));
        }
        if known.is_empty() && !utterance.list_files && !utterance.list_transcriptions {
            return;
        }
        self.cleanup.add(Entry {
            reference: utterance.reference.clone(),
            known,
            list_files: utterance.list_files,
            list_transcriptions: utterance.list_transcriptions,
            pass: 0,
            due: Some(Instant::now()),
        });
    }
}

/// Zasoby jednej wypowiedzi i odniesienie, po którym sprzątanie je rozpoznaje.
struct Utterance {
    reference: String,
    file_id: Option<String>,
    transcription_id: Option<String>,
    /// Czy upload mógł zostawić plik bez identyfikatora (listowanie plików).
    list_files: bool,
    /// Czy utworzenie transkrypcji mogło zostawić ją bez identyfikatora (listowanie transkrypcji).
    list_transcriptions: bool,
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
        let mut utterance = Utterance {
            reference: utterance_reference(),
            file_id: None,
            transcription_id: None,
            list_files: false,
            list_transcriptions: false,
        };
        let result = self.run_utterance(&wav, lang, deadline, &mut utterance);
        self.finish_utterance(&utterance);
        result
    }
}

/// Angielska nazwa języka do instrukcji dla modelu; nieznany kod zostaje bez zmian.
fn language_name(code: &str) -> &str {
    match code {
        "fr" => "French",
        "it" => "Italian",
        "es" => "Spanish",
        "pt" => "Portuguese",
        "de" => "German",
        "en" => "English",
        "pl" => "Polish",
        other => other,
    }
}

/// MT OpenRouter: czat z modelem `config.model` (pusty = domyślny z zapasem), wynik z `choices[0].message.content`.
pub struct OpenRouterTranslator {
    config: OnlineClientConfig,
    agent: ureq::Agent,
    models: Models,
    /// Ostatnie zdania z przekładem.
    spoken: Vec<(String, String)>,
}

impl OpenRouterTranslator {
    /// Klient tłumaczenia OpenRouter.
    pub fn new(config: OnlineClientConfig) -> Self {
        let agent = agent(config.timeout);
        Self {
            models: Models::new("mt", &config.model, OPENROUTER_MT_MODELS),
            config: with_defaults(config, DEFAULT_OPENROUTER_BASE_URL, ""),
            agent,
            spoken: Vec::new(),
        }
    }
}

/// Czy model dopowiedział z pamięci dalszy ciąg modlitwy.
///
/// Próg z pomiaru (ADR-0164): przekracza go recytacja, a żadne z 1188 poprawnych tłumaczeń.
fn recited(source: &str, translation: &str) -> bool {
    let length = |text: &str| text.trim().chars().count();
    length(translation) > length(source) * 3 / 2 + 40
}

impl std::fmt::Debug for OpenRouterTranslator {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OpenRouterTranslator")
            .field("config", &self.config)
            .field("models", &self.models)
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
        let language = language_name(to);
        let bible = if to == "pl" {
            "Biblia Tysiaclecia"
        } else {
            "the Bible translation used at Mass"
        };
        // Rozpoznana mowa nigdy nie trafia do instrukcji systemowej (#669).
        let mut system = format!(
            "You are the live interpreter of a Catholic Mass, translating into {language} for pilgrims who hear your words read aloud.\n\
             The input is raw speech recognition of a priest or lector, cut at pauses. It is usually {source}, sometimes Italian, Latin \
             or another language, may start or end in the middle of a sentence and may contain misheard words.\n\
             Rules:\n\
             - Return only the {language} translation of the new fragment: no notes, no quotation marks, no alternatives.\n\
             - The listener has already heard the earlier {language} text. Continue it grammatically when the new fragment continues \
             the same sentence. Never repeat or correct it.\n\
             - Translate every idea of the fragment and nothing beyond it. A fragment is often only part of a verse or prayer: give only \
             the words for that part, never the words that come next, even when you know them by heart. The next fragment will bring them.\n\
             - When a word makes no sense, translate the similar-sounding word that fits the Mass or the Bible.\n\
             - When the fragment is a known prayer, response or Bible verse, use the wording of the Roman Missal in {language} or \
             {bible}, but only where it says the same as the fragment. Never leave Latin untranslated.\n\
             - Address God and the congregation as the {language} liturgy does.\n\
             - Text already in {language} is returned unchanged.",
            source = language_name(from),
        );
        // Tylko statyczne pary z `glossary-fr-pl.tsv` — nigdy tekst z mikrofonu.
        if let Some(terms) = crate::glossary::format_prompt_terms(text, from, to) {
            system.push_str(&format!("\nLiturgical wording to use:\n{terms}"));
        }
        // Przy poprzednich zdaniach dajemy też ich przekład: model dopisuje dalszy ciąg do słów,
        // które słuchacz już usłyszał (ADR-0133).
        let earlier: Vec<String> = previous
            .iter()
            .map(|sentence| {
                let said = self
                    .spoken
                    .iter()
                    .rev()
                    .find(|(source, _)| source == sentence);
                match said {
                    Some((source, translation)) => format!("{source} => {translation}"),
                    None => sentence.clone(),
                }
            })
            .collect();
        let user = match context_block(&earlier) {
            Some(block) => format!(
                "{block}\n\nTranslate ONLY the sentence below and return only its translation:\n\
                 {CONTEXT_OPEN}\n{}\n{CONTEXT_CLOSE}",
                clean_sentence(text)
            ),
            None => text.to_owned(),
        };
        let Self {
            config,
            agent,
            models,
            ..
        } = self;
        let url = endpoint(config, "/chat/completions");
        let translation = models.ask(|model| {
            let request = serde_json::json!({
                "model": model,
                "messages": [
                    { "role": "system", "content": system },
                    { "role": "user", "content": user },
                ],
                "temperature": 0,
                "max_tokens": 400,
                "reasoning": { "enabled": false },
                "provider": provider(),
            });
            let bytes = post_bearer(
                agent,
                config,
                &url,
                "application/json",
                request.to_string().as_bytes(),
                None,
            )?;
            let value = parse_json(&bytes, "OpenRouter")?;
            // Odpowiedź urwana albo pusta to nie tłumaczenie: zdanie zginęłoby po cichu.
            // Filtr treści potrafi tak uciąć modlitwę (ADR-0129).
            let reason = value
                .pointer("/choices/0/finish_reason")
                .and_then(serde_json::Value::as_str);
            if let Some(reason @ ("content_filter" | "error" | "length")) = reason {
                return Err(EngineError::Failed(format!("tłumaczenie urwane: {reason}")));
            }
            match value.pointer("/choices/0/message/content") {
                Some(serde_json::Value::Null) => {
                    Err(EngineError::Failed("puste tłumaczenie".into()))
                }
                Some(serde_json::Value::String(answer)) if answer.trim().is_empty() => {
                    Err(EngineError::Failed("puste tłumaczenie".into()))
                }
                Some(serde_json::Value::String(answer)) if recited(text, answer) => Err(
                    EngineError::Failed("tłumaczenie dużo dłuższe od zdania".into()),
                ),
                Some(serde_json::Value::String(answer)) => Ok(answer.trim().to_owned()),
                _ => Err(EngineError::Failed(
                    "brak pola /choices/0/message/content w odpowiedzi silnika OpenRouter".into(),
                )),
            }
        })?;
        self.spoken.push((text.to_owned(), translation.clone()));
        if self.spoken.len() > CONTEXT_SENTENCES {
            self.spoken.remove(0);
        }
        Ok(translation)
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
/// Nadawca woła API Cloudflare wprost, bez pośrednictwa naszego serwera:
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
                sample_rate_hertz: OUTPUT_SAMPLE_RATE,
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
        to_output_rate(audio)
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

    /// Odniesienie w kolejce sprzątania; listy wyłączone, znany jeden adres.
    fn waiting_entry(reference: &str, pass: usize, due: Option<Instant>) -> Entry {
        Entry {
            reference: reference.to_owned(),
            known: vec![format!("url-{reference}")],
            list_files: false,
            list_transcriptions: false,
            pass,
            due,
        }
    }

    #[test]
    fn sweep_delays_are_zero_5_30_and_120_seconds() {
        assert_eq!(
            SWEEP_DELAYS,
            [
                Duration::ZERO,
                Duration::from_secs(5),
                Duration::from_secs(30),
                Duration::from_secs(120),
            ]
        );
    }

    #[test]
    fn schedule_next_waits_at_least_the_delay_of_every_index() {
        // Przebieg 0 jest natychmiastowy: świeże odniesienie ma termin od razu.
        let before = Instant::now();
        let fresh = waiting_entry("ref", 0, Some(Instant::now()));
        assert!(fresh.due.expect("termin") >= before + SWEEP_DELAYS[0]);
        for (index, delay) in SWEEP_DELAYS.iter().enumerate().skip(1) {
            let mut entry = waiting_entry("ref", index - 1, None);
            let before = Instant::now();
            assert!(schedule_next(&mut entry, &SWEEP_DELAYS, before));
            assert_eq!(entry.pass, index);
            let due = entry.due.expect("termin następnego przebiegu");
            assert!(
                due >= before + *delay,
                "przebieg {index}: termin {due:?} przed opóźnieniem"
            );
        }
    }

    #[test]
    fn the_entry_with_most_passes_leaves_from_the_middle_of_a_full_list() {
        let queue = CleanupQueue::new(SWEEP_DELAYS.to_vec());
        let middle = CLEANUP_ENTRY_LIMIT / 2;
        for index in 0..CLEANUP_ENTRY_LIMIT {
            let entry = if index == middle {
                waiting_entry("used", 2, None)
            } else {
                waiting_entry(&format!("fresh-{index}"), 0, None)
            };
            queue.add(entry);
        }
        queue.add(waiting_entry("newest", 0, None));
        let state = queue.lock();
        assert_eq!(state.entries.len(), CLEANUP_ENTRY_LIMIT);
        assert!(state.entries.iter().all(|entry| entry.reference != "used"));
        assert!(
            state
                .entries
                .iter()
                .any(|entry| entry.reference == "fresh-0"),
            "usuwany jest wpis z najwięcej przebiegami, nie pierwszy z listy"
        );
        assert!(
            state
                .entries
                .iter()
                .any(|entry| entry.reference == "newest")
        );
    }

    #[test]
    fn on_a_tie_in_passes_the_oldest_entry_leaves() {
        let queue = CleanupQueue::new(SWEEP_DELAYS.to_vec());
        for index in 0..CLEANUP_ENTRY_LIMIT {
            let entry = match index {
                100 => waiting_entry("older", 2, None),
                300 => waiting_entry("newer", 2, None),
                _ => waiting_entry(&format!("fresh-{index}"), 0, None),
            };
            queue.add(entry);
        }
        queue.add(waiting_entry("newest", 0, None));
        let state = queue.lock();
        assert_eq!(state.entries.len(), CLEANUP_ENTRY_LIMIT);
        assert!(state.entries.iter().all(|entry| entry.reference != "older"));
        assert!(state.entries.iter().any(|entry| entry.reference == "newer"));
        assert!(
            state
                .entries
                .iter()
                .any(|entry| entry.reference == "newest")
        );
    }

    #[test]
    fn time_left_is_cut_by_the_shutdown_deadline() {
        let queue = CleanupQueue::new(SWEEP_DELAYS.to_vec());
        assert_eq!(
            queue.time_left(CLEANUP_LIST_TIMEOUT),
            Some(CLEANUP_LIST_TIMEOUT),
            "przed Drop obowiązuje tylko limit żądania"
        );
        queue.close(Duration::from_millis(300));
        for limit in [CLEANUP_LIST_TIMEOUT, CLEANUP_REQUEST_TIMEOUT] {
            let left = queue.time_left(limit).expect("termin w przyszłości");
            assert!(
                left <= Duration::from_millis(300),
                "{left:?} przy limicie {limit:?}"
            );
        }
    }

    #[test]
    fn a_known_delete_is_taken_before_an_entry_waiting_120_seconds() {
        let queue = CleanupQueue::new(SWEEP_DELAYS.to_vec());
        let now = Instant::now();
        queue.add(waiting_entry(
            "waiting",
            3,
            Some(now + Duration::from_secs(120)),
        ));
        queue.add(waiting_entry("fresh", 0, Some(now)));
        let started = Instant::now();
        assert!(queue.wait(), "nowe usunięcie jest due");
        assert!(started.elapsed() < Duration::from_secs(1));
        let (reference, urls) = queue.take_due().expect("nowe usunięcie");
        assert_eq!(reference, "fresh");
        assert_eq!(urls, ["url-fresh"]);
    }

    /// Wpis z przebiegiem za 120 s i znanym adresem, którego nie da się usunąć (port 1 jest
    /// zamknięty): po `Drop` adres jest ponawiany, a `Drop` kończy się w granicach limitu.
    #[test]
    fn drop_retries_a_known_delete_within_the_limit_with_an_entry_waiting_120_seconds() {
        let worker = CleanupWorker::new(
            agent(Duration::from_secs(1)),
            "Bearer test".to_owned(),
            "http://127.0.0.1:1",
            SWEEP_DELAYS.to_vec(),
        );
        worker.add(waiting_entry(
            "waiting",
            3,
            Some(Instant::now() + Duration::from_secs(120)),
        ));
        let started = Instant::now();
        drop(worker);
        let elapsed = started.elapsed();
        assert!(
            elapsed >= CLEANUP_DROP_LIMIT,
            "wpis z odmową usunięcia nie był ponawiany do terminu: {elapsed:?}"
        );
        assert!(
            elapsed < CLEANUP_DROP_LIMIT + Duration::from_millis(500),
            "Drop trwał {elapsed:?}"
        );
    }

    #[test]
    fn only_errors_that_could_reach_the_server_count_as_stored() {
        assert!(!maybe_reached(&ureq::Error::HostNotFound));
        assert!(!maybe_reached(&ureq::Error::ConnectionFailed));
        assert!(!maybe_reached(&ureq::Error::Io(std::io::Error::from(
            std::io::ErrorKind::ConnectionRefused
        ))));
        assert!(!maybe_reached(&ureq::Error::Timeout(
            ureq::Timeout::Resolve
        )));
        assert!(!maybe_reached(&ureq::Error::Timeout(
            ureq::Timeout::Connect
        )));
        assert!(maybe_reached(&ureq::Error::Timeout(ureq::Timeout::Global)));
        assert!(maybe_reached(&ureq::Error::Timeout(
            ureq::Timeout::RecvResponse
        )));
    }

    #[test]
    fn utterance_references_are_unique_prefixed_and_short() {
        let first = utterance_reference();
        let second = utterance_reference();
        assert!(first.starts_with("ordynariat-"), "{first}");
        assert_ne!(first, second);
        assert!(first.len() <= 256, "{first}");
    }

    #[test]
    fn cleanup_stops_after_its_deadline() {
        let queue = CleanupQueue::new(SWEEP_DELAYS.to_vec());
        queue.add(waiting_entry("due", 0, Some(Instant::now())));
        queue.close(Duration::ZERO);
        assert!(queue.stopped());
        assert_eq!(queue.time_left(CLEANUP_REQUEST_TIMEOUT), None);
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
