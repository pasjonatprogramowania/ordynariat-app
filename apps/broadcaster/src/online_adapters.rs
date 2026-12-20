//! Adaptery chmurowych silników STT / MT / TTS przez HTTP (#613).
//!
//! Każdy adapter wysyła jedno żądanie POST z nagłówkiem `Authorization: Bearer`
//! i mapuje odpowiedź na wspólny interfejs potoku. Wspólny klient ponawia
//! żądania po 429 / 5xx, ale nigdy po błędzie klucza API. Klucz nie trafia
//! do komunikatów błędów ani do `Debug` / `Display`.

use crate::chunking::SAMPLE_RATE;
use crate::pipeline::{EngineError, Stt, Translator, Tts};
use crate::wav::{Mono, encode_pcm16_mono, parse_pcm16_mono};
use std::time::Duration;

/// Pauza między ponowieniami żądania (krótka, potok nie może czekać).
const RETRY_BACKOFF: Duration = Duration::from_millis(10);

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
    /// Adres bazowy API, np. `https://api.soniox.com`.
    pub base_url: String,
    /// Klucz API providera.
    pub api_key: ApiKey,
    /// Nazwa modelu (MT) wymagana przez providera.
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

/// Pełny adres endpointu: `base_url` bez końcowego `/` + ścieżka.
fn endpoint(config: &OnlineClientConfig, path: &str) -> String {
    format!("{}{path}", config.base_url.trim_end_matches('/'))
}

/// Agent HTTP z limitami czasu i statusami HTTP jako zwykłą odpowiedzią.
fn agent(timeout: Duration) -> ureq::Agent {
    ureq::Agent::config_builder()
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

/// POST z `Authorization: Bearer` i wspólną polityką ponowień.
///
/// Błędy nigdy nie zawierają klucza API.
fn post(
    config: &OnlineClientConfig,
    url: &str,
    content_type: &str,
    body: &[u8],
) -> Result<Vec<u8>, EngineError> {
    if config.api_key.is_empty() {
        return Err(EngineError::Unavailable("brak klucza API".into()));
    }
    let agent = agent(config.timeout);
    let authorization = format!("Bearer {}", config.api_key.expose());
    let mut attempt = 0;
    loop {
        let sent = agent
            .post(url)
            .header("Authorization", authorization.clone())
            .header("Content-Type", content_type)
            .send(body);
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
            401 | 403 => return Err(EngineError::Unavailable("nieprawidłowy klucz API".into())),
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
    messages: [ChatMessage<'a>; 1],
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

/// Treść żądania syntezy Inworld.
#[derive(serde::Serialize)]
struct TtsRequest<'a> {
    text: &'a str,
    lang: &'a str,
    voice: &'a str,
}

/// STT Soniox: WAV PCM16 mono jako `POST /v1/transcribe?lang=…`.
pub struct SonioxStt {
    config: OnlineClientConfig,
}

impl SonioxStt {
    /// Klient STT Soniox.
    pub fn new(config: OnlineClientConfig) -> Self {
        Self { config }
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
        let url = endpoint(&self.config, &format!("/v1/transcribe?lang={lang}"));
        let bytes = post(&self.config, &url, "audio/wav", &wav)?;
        let value = parse_json(&bytes, "Soniox")?;
        Ok(required_text(&value, "/text", "Soniox")?.to_owned())
    }
}

/// MT OpenRouter: czat z modelem `config.model`, wynik z `choices[0].message.content`.
pub struct OpenRouterTranslator {
    config: OnlineClientConfig,
}

impl OpenRouterTranslator {
    /// Klient tłumaczenia OpenRouter.
    pub fn new(config: OnlineClientConfig) -> Self {
        Self { config }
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
        let content =
            format!("Translate from {from} to {to}. Return only the translation.\n\n{text}");
        let request = ChatRequest {
            model: &self.config.model,
            messages: [ChatMessage {
                role: "user",
                content: &content,
            }],
        };
        let body = serde_json::to_vec(&request)
            .map_err(|error| EngineError::Failed(format!("błąd kodowania żądania: {error}")))?;
        let url = endpoint(&self.config, "/chat/completions");
        let bytes = post(&self.config, &url, "application/json", &body)?;
        let value = parse_json(&bytes, "OpenRouter")?;
        Ok(required_text(&value, "/choices/0/message/content", "OpenRouter")?.to_owned())
    }
}

/// MT Workers AI: `POST /translate` z tekstem i językami.
pub struct WorkersAiTranslator {
    config: OnlineClientConfig,
}

impl WorkersAiTranslator {
    /// Klient tłumaczenia Workers AI.
    pub fn new(config: OnlineClientConfig) -> Self {
        Self { config }
    }
}

impl std::fmt::Debug for WorkersAiTranslator {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WorkersAiTranslator")
            .field("config", &self.config)
            .finish()
    }
}

impl Translator for WorkersAiTranslator {
    fn translate(&mut self, text: &str, from: &str, to: &str) -> Result<String, EngineError> {
        let request = WorkersAiRequest {
            text,
            source_lang: from,
            target_lang: to,
        };
        let body = serde_json::to_vec(&request)
            .map_err(|error| EngineError::Failed(format!("błąd kodowania żądania: {error}")))?;
        let url = endpoint(&self.config, "/translate");
        let bytes = post(&self.config, &url, "application/json", &body)?;
        let value = parse_json(&bytes, "Workers AI")?;
        Ok(required_text(&value, "/translated_text", "Workers AI")?.to_owned())
    }
}

/// TTS Inworld: `POST /tts`, odpowiedź to WAV PCM16 mono.
pub struct InworldTts {
    config: OnlineClientConfig,
    voice: String,
}

impl InworldTts {
    /// Klient TTS Inworld dla wskazanego głosu.
    pub fn new(config: OnlineClientConfig, voice: impl Into<String>) -> Self {
        Self {
            config,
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
        let request = TtsRequest {
            text,
            lang,
            voice: &self.voice,
        };
        let body = serde_json::to_vec(&request)
            .map_err(|error| EngineError::Failed(format!("błąd kodowania żądania: {error}")))?;
        let url = endpoint(&self.config, "/tts");
        let bytes = post(&self.config, &url, "application/json", &body)?;
        let audio = parse_pcm16_mono(&bytes).map_err(|error| {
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
