//! Lokalne silniki nadawcy: natywne serwery STT / MT / TTS jako sidecar (ADR-0105, #612).
//!
//! Każdy silnik rozmawia z lokalnym serwerem po HTTP. `SidecarProcess` pilnuje, żeby
//! proces serwera nie został osierocony po zakończeniu transmisji.

use crate::pipeline::{EngineError, Stt, Translator, Tts};
use crate::wav;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::{Child, Command};
use std::time::Duration;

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

/// Proces serwera silnika; zabijany w `Drop`, więc nie zostaje osierocony.
#[derive(Debug, Default)]
pub struct SidecarProcess {
    child: Option<Child>,
}

impl SidecarProcess {
    /// Uruchamia serwer silnika z argumentami.
    pub fn spawn(binary: &Path, args: &[String]) -> Result<Self, EngineError> {
        let child = Command::new(binary).args(args).spawn().map_err(|error| {
            EngineError::Unavailable(format!("nie można uruchomić {}: {error}", binary.display()))
        })?;
        Ok(Self { child: Some(child) })
    }

    /// Czy proces nadal działa (zakończony proces jest zwalniany).
    pub fn is_running(&mut self) -> bool {
        match self.child.as_mut() {
            Some(child) => matches!(child.try_wait(), Ok(None)),
            None => false,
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

/// Adres i limit czasu lokalnego serwera silnika.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalEndpointConfig {
    /// Bazowy adres HTTP, np. `http://127.0.0.1:8000`.
    pub base_url: String,
    /// Limit czasu połączenia i odczytu.
    pub timeout: Duration,
}

fn agent(timeout: Duration) -> ureq::Agent {
    let config = ureq::Agent::config_builder()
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

#[derive(Deserialize)]
struct TranscribeResponse {
    text: String,
}

/// STT przez lokalny serwer CrispASR.
pub struct CrispAsrStt {
    config: LocalEndpointConfig,
    agent: ureq::Agent,
}

impl CrispAsrStt {
    /// Nowy adapter STT.
    pub fn new(config: LocalEndpointConfig) -> Self {
        let agent = agent(config.timeout);
        Self { config, agent }
    }
}

impl Stt for CrispAsrStt {
    fn transcribe(&mut self, pcm: &[f32], lang: &str) -> Result<String, EngineError> {
        let wav = wav::encode_pcm16_mono(&wav::Mono {
            sample_rate: 16_000,
            samples: pcm.to_vec(),
        });
        let url = format!("{}/transcribe?lang={lang}", self.config.base_url);
        let response = self
            .agent
            .post(&url)
            .header("Content-Type", "audio/wav")
            .send(wav)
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
}

impl LlamaServerTranslator {
    /// Nowy adapter MT dla wskazanego modelu.
    pub fn new(config: LocalEndpointConfig, model: impl Into<String>) -> Self {
        let agent = agent(config.timeout);
        Self {
            config,
            model: model.into(),
            agent,
        }
    }
}

impl Translator for LlamaServerTranslator {
    fn translate(&mut self, text: &str, from: &str, to: &str) -> Result<String, EngineError> {
        let request = ChatRequest {
            model: self.model.clone(),
            messages: vec![
                ChatMessage {
                    role: "system",
                    content: format!(
                        "Przetłumacz tekst z języka {from} na {to}. Podaj tylko tłumaczenie."
                    ),
                },
                ChatMessage {
                    role: "user",
                    content: text.to_string(),
                },
            ],
        };
        let body = serde_json::to_vec(&request)
            .map_err(|error| EngineError::Failed(format!("serializacja MT: {error}")))?;
        let url = format!("{}/v1/chat/completions", self.config.base_url);
        let response = self
            .agent
            .post(&url)
            .header("Content-Type", "application/json")
            .send(body)
            .map_err(map_error)?;
        check_status(response.status().as_u16())?;
        let body = read_text(response)?;
        let parsed: ChatResponse = serde_json::from_str(&body)
            .map_err(|error| EngineError::Failed(format!("nieprawidłowa odpowiedź MT: {error}")))?;
        parsed
            .choices
            .into_iter()
            .next()
            .map(|choice| choice.message.content)
            .ok_or_else(|| EngineError::Failed("odpowiedź MT bez wyborów".to_string()))
    }
}

#[derive(Serialize)]
struct TtsRequest<'a> {
    text: &'a str,
    lang: &'a str,
}

/// Synteza mowy przez lokalny `tts-server`.
pub struct TtsServerSynthesizer {
    config: LocalEndpointConfig,
    agent: ureq::Agent,
}

impl TtsServerSynthesizer {
    /// Nowy adapter TTS.
    pub fn new(config: LocalEndpointConfig) -> Self {
        let agent = agent(config.timeout);
        Self { config, agent }
    }
}

impl Tts for TtsServerSynthesizer {
    fn synthesize(&mut self, text: &str, lang: &str) -> Result<Vec<f32>, EngineError> {
        let body = serde_json::to_vec(&TtsRequest { text, lang })
            .map_err(|error| EngineError::Failed(format!("serializacja TTS: {error}")))?;
        let url = format!("{}/synthesize", self.config.base_url);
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
        Ok(mono.samples)
    }
}
