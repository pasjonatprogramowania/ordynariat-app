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
use crate::pipeline::{EngineError, Stt, Translator, Tts};
use crate::wav::{Mono, encode_pcm16_mono, parse_pcm16_mono};
use std::time::Duration;

/// Pauza między ponowieniami żądania (krótka, potok nie może czekać).
const RETRY_BACKOFF: Duration = Duration::from_millis(10);

/// Pauza między odpytywaniami statusu transkrypcji Soniox (nie zalewamy API
/// zapytaniami przy krótkich fragmentach mowy).
const POLL_INTERVAL: Duration = Duration::from_millis(500);

/// Górny limit odpytywań statusu Soniox (60 s przy `POLL_INTERVAL`).
const MAX_POLL_ATTEMPTS: usize = 120;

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
    Delete,
}

/// Żądanie HTTP ze wspólną polityką ponowień.
///
/// Nagłówek `Authorization` dokłada wywołujący (Bearer albo Basic).
/// Błędy nigdy nie zawierają klucza API.
fn request(
    config: &OnlineClientConfig,
    method: Method,
    url: &str,
    headers: &[(&str, &str)],
    body: &[u8],
) -> Result<Vec<u8>, EngineError> {
    if config.api_key.is_empty() {
        return Err(EngineError::Unavailable("brak klucza API".into()));
    }
    let agent = agent(config.timeout);
    let mut attempt = 0;
    loop {
        let sent = match method {
            Method::Get => {
                let mut builder = agent.get(url);
                for (name, value) in headers {
                    builder = builder.header(*name, *value);
                }
                builder.call()
            }
            Method::Delete => {
                let mut builder = agent.delete(url);
                for (name, value) in headers {
                    builder = builder.header(*name, *value);
                }
                builder.call()
            }
            Method::Post => {
                let mut builder = agent.post(url);
                for (name, value) in headers {
                    builder = builder.header(*name, *value);
                }
                builder.send(body)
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
            429 | 500..=599 if attempt < config.max_retries => {
                attempt += 1;
                std::thread::sleep(RETRY_BACKOFF);
            }
            429 | 500..=599 => {
                return Err(EngineError::Unavailable(format!("błąd HTTP {status}")));
            }
            _ => return Err(EngineError::Failed(format!("błąd HTTP {status}"))),
        }
    }
}

/// POST z `Authorization: Bearer`.
fn post_bearer(
    config: &OnlineClientConfig,
    url: &str,
    content_type: &str,
    body: &[u8],
) -> Result<Vec<u8>, EngineError> {
    let authorization = format!("Bearer {}", config.api_key.expose());
    request(
        config,
        Method::Post,
        url,
        &[
            ("Authorization", authorization.as_str()),
            ("Content-Type", content_type),
        ],
        body,
    )
}

/// GET z `Authorization: Bearer` (polling statusu).
fn get_bearer(config: &OnlineClientConfig, url: &str) -> Result<Vec<u8>, EngineError> {
    let authorization = format!("Bearer {}", config.api_key.expose());
    request(
        config,
        Method::Get,
        url,
        &[("Authorization", authorization.as_str())],
        &[],
    )
}

/// DELETE bez wpływu na wynik (sprzątanie po transkrypcji).
fn delete_best_effort(config: &OnlineClientConfig, url: &str) {
    let authorization = format!("Bearer {}", config.api_key.expose());
    let _ = request(
        config,
        Method::Delete,
        url,
        &[("Authorization", authorization.as_str())],
        &[],
    );
}

/// POST z `Authorization: Basic` (klucz Inworld jest już base64).
fn post_basic(config: &OnlineClientConfig, url: &str, body: &[u8]) -> Result<Vec<u8>, EngineError> {
    let authorization = format!("Basic {}", config.api_key.expose());
    request(
        config,
        Method::Post,
        url,
        &[
            ("Authorization", authorization.as_str()),
            ("Content-Type", "application/json"),
        ],
        body,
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

/// STT Soniox: asynchroniczny REST (plik → transkrypcja → polling → transkrypt).
pub struct SonioxStt {
    config: OnlineClientConfig,
}

impl SonioxStt {
    /// Klient STT Soniox.
    pub fn new(config: OnlineClientConfig) -> Self {
        Self {
            config: with_defaults(config, DEFAULT_SONIOX_BASE_URL, DEFAULT_SONIOX_MODEL),
        }
    }

    /// Wgrywa WAV przez `POST /v1/files` i zwraca identyfikator pliku.
    fn upload(&self, wav: &[u8]) -> Result<String, EngineError> {
        let body = multipart_file("file", "audio.wav", "audio/wav", wav);
        let content_type = format!("multipart/form-data; boundary={MULTIPART_BOUNDARY}");
        let url = endpoint(&self.config, "/v1/files");
        let bytes = post_bearer(&self.config, &url, &content_type, &body)?;
        let value = parse_json(&bytes, "Soniox")?;
        Ok(required_text(&value, "/id", "Soniox")?.to_owned())
    }

    /// Tworzy transkrypcję pliku i zwraca jej identyfikator.
    fn create_transcription(&self, file_id: &str, lang: &str) -> Result<String, EngineError> {
        let request = SonioxTranscriptionRequest {
            file_id,
            model: &self.config.model,
            language_hints: (!lang.is_empty()).then_some([lang]),
        };
        let body = serde_json::to_vec(&request)
            .map_err(|error| EngineError::Failed(format!("błąd kodowania żądania: {error}")))?;
        let url = endpoint(&self.config, "/v1/transcriptions");
        let bytes = post_bearer(&self.config, &url, "application/json", &body)?;
        let value = parse_json(&bytes, "Soniox")?;
        Ok(required_text(&value, "/id", "Soniox")?.to_owned())
    }

    /// Czeka, aż transkrypcja będzie `completed`; `error` to czytelny błąd.
    fn wait(&self, transcription_id: &str) -> Result<(), EngineError> {
        let url = endpoint(
            &self.config,
            &format!("/v1/transcriptions/{transcription_id}"),
        );
        for _ in 0..MAX_POLL_ATTEMPTS {
            let bytes = get_bearer(&self.config, &url)?;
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
                "queued" | "processing" => std::thread::sleep(POLL_INTERVAL),
                other => {
                    return Err(EngineError::Failed(format!(
                        "nieznany status transkrypcji Soniox: {other}"
                    )));
                }
            }
        }
        Err(EngineError::Timeout)
    }

    /// Pobiera pełny tekst ukończonej transkrypcji.
    fn transcript(&self, transcription_id: &str) -> Result<String, EngineError> {
        let url = endpoint(
            &self.config,
            &format!("/v1/transcriptions/{transcription_id}/transcript"),
        );
        let bytes = get_bearer(&self.config, &url)?;
        let value = parse_json(&bytes, "Soniox")?;
        Ok(required_text(&value, "/text", "Soniox")?.to_owned())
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
        let wav = encode_pcm16_mono(&Mono {
            sample_rate: SAMPLE_RATE,
            samples: pcm.to_vec(),
        });
        let file_id = self.upload(&wav)?;
        let transcription_id = match self.create_transcription(&file_id, lang) {
            Ok(id) => id,
            Err(error) => {
                delete_best_effort(
                    &self.config,
                    &endpoint(&self.config, &format!("/v1/files/{file_id}")),
                );
                return Err(error);
            }
        };
        let result = self
            .wait(&transcription_id)
            .and_then(|()| self.transcript(&transcription_id));
        delete_best_effort(
            &self.config,
            &endpoint(
                &self.config,
                &format!("/v1/transcriptions/{transcription_id}"),
            ),
        );
        delete_best_effort(
            &self.config,
            &endpoint(&self.config, &format!("/v1/files/{file_id}")),
        );
        result
    }
}

/// MT OpenRouter: czat z modelem `config.model`, wynik z `choices[0].message.content`.
pub struct OpenRouterTranslator {
    config: OnlineClientConfig,
}

impl OpenRouterTranslator {
    /// Klient tłumaczenia OpenRouter.
    pub fn new(config: OnlineClientConfig) -> Self {
        Self {
            config: with_defaults(
                config,
                DEFAULT_OPENROUTER_BASE_URL,
                DEFAULT_OPENROUTER_MODEL,
            ),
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

impl Translator for OpenRouterTranslator {
    fn translate(&mut self, text: &str, from: &str, to: &str) -> Result<String, EngineError> {
        let system = format!(
            "You translate a live Catholic Mass from {from} to {to} for listeners. \
             Use the standard liturgical wording of the Roman Missal in the target language. \
             Return only the translation, nothing else."
        );
        let request = ChatRequest {
            model: &self.config.model,
            messages: [
                ChatMessage {
                    role: "system",
                    content: &system,
                },
                ChatMessage {
                    role: "user",
                    content: text,
                },
            ],
        };
        let body = serde_json::to_vec(&request)
            .map_err(|error| EngineError::Failed(format!("błąd kodowania żądania: {error}")))?;
        let url = endpoint(&self.config, "/chat/completions");
        let bytes = post_bearer(&self.config, &url, "application/json", &body)?;
        let value = parse_json(&bytes, "OpenRouter")?;
        Ok(
            required_text(&value, "/choices/0/message/content", "OpenRouter")?
                .trim()
                .to_owned(),
        )
    }
}

/// MT Workers AI: oficjalne REST Cloudflare.
///
/// `infra/cloudflare/ai-proxy` (ADR-0080) nie wystawia `/translate` (tylko
/// `/chat`, `/transcribe`, `/ocr`), więc nadawca woła API Cloudflare wprost:
/// `POST /client/v4/accounts/{account_id}/ai/run/{model}`.
pub struct WorkersAiTranslator {
    config: OnlineClientConfig,
    account_id: String,
}

impl WorkersAiTranslator {
    /// Klient tłumaczenia Workers AI dla konta Cloudflare `account_id`.
    pub fn new(config: OnlineClientConfig, account_id: impl Into<String>) -> Self {
        Self {
            config: with_defaults(
                config,
                DEFAULT_WORKERS_AI_BASE_URL,
                DEFAULT_WORKERS_AI_MODEL,
            ),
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
        let bytes = post_bearer(&self.config, &url, "application/json", &body)?;
        let value = parse_json(&bytes, "Workers AI")?;
        Ok(required_text(&value, "/result/translated_text", "Workers AI")?.to_owned())
    }
}

/// TTS Inworld: `POST /tts/v1/voice`, odpowiedź JSON z `audioContent` (base64 WAV).
pub struct InworldTts {
    config: OnlineClientConfig,
    voice: String,
}

impl InworldTts {
    /// Klient TTS Inworld dla wskazanego głosu.
    pub fn new(config: OnlineClientConfig, voice: impl Into<String>) -> Self {
        Self {
            config: with_defaults(config, DEFAULT_INWORLD_BASE_URL, DEFAULT_INWORLD_MODEL),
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
        let bytes = post_basic(&self.config, &url, &body)?;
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
