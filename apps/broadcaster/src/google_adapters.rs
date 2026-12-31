//! Adaptery Google Cloud (STT/TTS) i Gemini API (STT/MT/TTS) (#606, ADR-0110).
//!
//! Klucze API są wysyłane wyłącznie w nagłówkach (`X-Goog-Api-Key`,
//! `x-goog-api-key`), nigdy w URL, logach ani `Debug`. Bez nowych zależności:
//! base64 (RFC 4648) i konwersja audio są w std.

use crate::capture::Resampler;
use crate::chunking::SAMPLE_RATE;
use crate::http_retry::{backoff_delay, retry_after_exceeds_ceiling};
use crate::online_adapters::{ApiKey, CONTEXT_CLOSE, CONTEXT_OPEN, clean_sentence, context_block};
use crate::pipeline::{EngineError, SpeechTranslation, SpeechTranslator, Stt, Translator, Tts};
use crate::sink::OUTPUT_SAMPLE_RATE;
use crate::wav::{Mono, encode_pcm16_mono, parse_pcm16_mono};
use std::io::BufRead;
use std::ops::ControlFlow;
use std::time::Duration;

/// Limit długości tekstu jednego żądania TTS Google Cloud (bajty UTF-8).
const TTS_CHUNK_BYTES: usize = 4000;

/// Domyślna częstotliwość odpowiedzi TTS Gemini (PCM 24 kHz).
const GEMINI_TTS_SAMPLE_RATE: u32 = 24_000;

/// Limit odpowiedzi strumieniowej TTS: ponad 2 minuty mowy w base64.
const GEMINI_STREAM_LIMIT: u64 = 10 * 1024 * 1024;

/// Domyślny adres Gemini API.
const GEMINI_BASE_URL: &str = "https://generativelanguage.googleapis.com";
/// Domyślne modele Gemini (ADR-0122): transkrypcja, MT i tłumaczenie mowy.
const GEMINI_STT_MODEL: &str = "gemini-transcribe-1";
const GEMINI_MT_MODEL: &str = "gemini-3.5-flash-lite";
const GEMINI_SPEECH_MODEL: &str = "gemini-3.5-flash-lite";
const GEMINI_TTS_MODEL: &str = "gemini-3.8-flash-lite-tts";
/// Domyślny głos Gemini (synteza i mowa na mowę).
pub const GEMINI_TTS_VOICE: &str = "Kore";

/// Domyślny adres Speech-to-Text Google Cloud (region UE).
const GOOGLE_CLOUD_SPEECH_URL: &str = "https://europe-west4-speech.googleapis.com";
/// Domyślny adres Text-to-Speech Google Cloud.
const GOOGLE_CLOUD_TTS_URL: &str = "https://texttospeech.googleapis.com";
/// Domyślny głos TTS Google Cloud.
const GOOGLE_CLOUD_TTS_VOICE: &str = "pl-PL-Wavenet-A";

/// Klucz API ze środowiska (brak = pusty klucz, silnik zgłosi brak klucza).
fn env_api_key(name: &str) -> ApiKey {
    ApiKey::new(std::env::var(name).unwrap_or_default())
}

/// Opcjonalny glosariusz liturgiczny ze środowiska.
fn env_glossary() -> Option<String> {
    std::env::var("GEMINI_GLOSSARY")
        .ok()
        .filter(|glossary| !glossary.trim().is_empty())
}

// ---------------------------------------------------------------------------
// base64 (RFC 4648, standard z paddingiem)
// ---------------------------------------------------------------------------

/// Alfabet base64 RFC 4648.
const BASE64_ALPHABET: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// Koduje bajty do base64 (RFC 4648, z paddingiem `=`).
pub fn base64_encode(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let triple = (u32::from(chunk[0]) << 16)
            | (u32::from(chunk.get(1).copied().unwrap_or(0)) << 8)
            | u32::from(chunk.get(2).copied().unwrap_or(0));
        out.push(char::from(BASE64_ALPHABET[(triple >> 18) as usize & 63]));
        out.push(char::from(BASE64_ALPHABET[(triple >> 12) as usize & 63]));
        out.push(if chunk.len() > 1 {
            char::from(BASE64_ALPHABET[(triple >> 6) as usize & 63])
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            char::from(BASE64_ALPHABET[triple as usize & 63])
        } else {
            '='
        });
    }
    out
}

/// Dekoduje base64, ignorując białe znaki; odrzuca nieprawidłowe znaki i długość.
pub fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(input.len() / 4 * 3);
    let mut buffer: u32 = 0;
    let mut bits: u32 = 0;
    let mut symbols = 0usize;
    let mut padding = 0usize;
    for byte in input.bytes() {
        if byte.is_ascii_whitespace() {
            continue;
        }
        if byte == b'=' {
            padding += 1;
            continue;
        }
        if padding > 0 {
            return Err("dane base64 po paddingu".into());
        }
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return Err(format!("nieprawidłowy znak base64: {}", char::from(byte))),
        };
        symbols += 1;
        buffer = (buffer << 6) | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
            buffer &= (1 << bits) - 1;
        }
    }
    if padding > 2 {
        return Err("za dużo paddingu base64".into());
    }
    if padding > 0 && !(symbols + padding).is_multiple_of(4) {
        return Err("błędna długość base64".into());
    }
    if padding == 0 && symbols % 4 == 1 {
        return Err("błędna długość base64".into());
    }
    if bits >= 6 {
        return Err("błędna długość base64".into());
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// Wspólne
// ---------------------------------------------------------------------------

/// Zmienna środowiskowa albo wartość domyślna.
fn env_or(name: &str, default: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| default.to_string())
}

/// Mapuje krótki kod języka na BCP-47 dla Google.
///
/// Pełny kod (z `-`) zostaje bez zmian; nieznany krótki kod też jest zwracany
/// bez zmian, a pusty daje `en-US`.
pub fn map_bcp47(lang: &str) -> String {
    let lang = lang.trim();
    if lang.is_empty() {
        return "en-US".into();
    }
    if lang.contains('-') {
        return lang.to_string();
    }
    match lang.to_ascii_lowercase().as_str() {
        "fr" => "fr-FR",
        "it" => "it-IT",
        "es" => "es-ES",
        "pt" => "pt-PT",
        "de" => "de-DE",
        "en" => "en-US",
        "pl" => "pl-PL",
        _ => lang,
    }
    .to_string()
}

/// Kody języków dla STT Gemini (BCP-47); pusta lista = automatyczne wykrywanie.
///
/// Warianty regionalne są takie, jakie wymienia usługa Gemini: hiszpański tylko
/// `es-419` i `es-US` (brak `es-ES`), więc `es` daje `es-419`; portugalski `pt-BR`.
/// Pełny kod (z `-`) zostaje bez zmian, a nieznany krótki kod daje pustą listę.
///
/// Według oficjalnej dokumentacji Gemini API (sprawdzone 2026-12-28) modele
/// Gemini 3.5 Transcribe / Transcribe Live nie obsługują kodu BCP-47 dla łaciny
/// (`la`), więc wysyłamy język główny oraz `"it-IT"` (bez duplikatów).
/// Fonetycznie przepisana łacina jest tłumaczona na etapie MT.
pub fn gemini_language_codes(lang: &str) -> Vec<String> {
    let lang = lang.trim();
    if lang.is_empty() {
        return Vec::new();
    }
    let primary = if lang.contains('-') {
        lang.to_string()
    } else {
        match lang.to_ascii_lowercase().as_str() {
            "fr" => "fr-FR",
            "it" => "it-IT",
            "es" => "es-419",
            "pt" => "pt-BR",
            "de" => "de-DE",
            "en" => "en-US",
            "pl" => "pl-PL",
            _ => return Vec::new(),
        }
        .to_string()
    };
    let mut codes = vec![primary.clone()];
    if !primary.eq_ignore_ascii_case("it-IT") {
        codes.push("it-IT".into());
    }
    codes
}

/// Alternatywny język dla STT Google Cloud V1; brak, gdy główny to już włoski.
///
/// Google Cloud STT V1 nie ma kodu BCP-47 dla łaciny (`la`), więc podajemy
/// włoski jako alternatywę dla przełączeń mówcy podczas mszy.
fn google_alternative_language_codes(primary: &str) -> Option<[&'static str; 1]> {
    (!primary.eq_ignore_ascii_case("it-IT")).then_some(["it-IT"])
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

/// POST JSON z kluczem API wyłącznie w nagłówku i wspólną polityką ponowień.
///
/// Klucz nigdy nie trafia do URL ani komunikatów błędów.
fn post_json(
    agent: &ureq::Agent,
    base_url: &str,
    path: &str,
    api_key: &ApiKey,
    key_header: &str,
    max_retries: usize,
    body: &[u8],
) -> Result<Vec<u8>, EngineError> {
    open_json(
        agent,
        base_url,
        path,
        api_key,
        key_header,
        max_retries,
        body,
    )?
    .read_to_vec()
    .map_err(map_transport_error)
}

/// Jak [`post_json`], ale oddaje nieprzeczytane ciało odpowiedzi 2xx (strumień).
///
/// Ponowienia kończą się na statusie HTTP, czyli przed odczytem pierwszego bajtu.
pub(crate) fn open_json(
    agent: &ureq::Agent,
    base_url: &str,
    path: &str,
    api_key: &ApiKey,
    key_header: &str,
    max_retries: usize,
    body: &[u8],
) -> Result<ureq::Body, EngineError> {
    if api_key.is_empty() {
        return Err(EngineError::Unavailable("brak klucza API".into()));
    }
    let url = format!("{}{path}", base_url.trim_end_matches('/'));
    let mut attempt = 0;
    loop {
        let sent = agent
            .post(&url)
            .header(key_header, api_key.expose())
            .header("Content-Type", "application/json")
            .send(body);
        let response = match sent {
            Ok(response) => response,
            Err(error) => return Err(map_transport_error(error)),
        };
        let status = response.status().as_u16();
        match status {
            200..=299 => return Ok(response.into_body()),
            401 | 403 => return Err(EngineError::Unavailable("nieprawidłowy klucz API".into())),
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
                std::thread::sleep(backoff_delay(attempt, retry_after.as_deref()));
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

/// Treść żądania jako JSON.
fn encode_request(request: &serde_json::Value) -> Result<Vec<u8>, EngineError> {
    serde_json::to_vec(request)
        .map_err(|error| EngineError::Failed(format!("błąd kodowania żądania: {error}")))
}

/// PCM `f32` potoku na surowe LINEAR16 LE (`i16`).
pub(crate) fn linear16_le(pcm: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(pcm.len() * 2);
    for sample in pcm {
        let value = (sample.clamp(-1.0, 1.0) * 32767.0).round() as i16;
        out.extend_from_slice(&value.to_le_bytes());
    }
    out
}

/// Dekoduje odpowiedź TTS: WAV z nagłówkiem `RIFF` albo surowe `s16le`.
fn decode_pcm(bytes: &[u8], raw_sample_rate: u32) -> Result<Mono, EngineError> {
    if bytes.get(0..4) == Some(b"RIFF") {
        return parse_pcm16_mono(bytes)
            .map_err(|error| EngineError::Failed(format!("nieprawidłowa odpowiedź TTS: {error}")));
    }
    let samples = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| f32::from(i16::from_le_bytes(*pair)) / 32768.0)
        .collect();
    Ok(Mono {
        sample_rate: raw_sample_rate,
        samples,
    })
}

/// Sprowadza audio TTS do częstotliwości wyjścia, zerując próbki nie-skończone (NaN/Inf).
pub(crate) fn to_output_rate(audio: Mono) -> Result<Vec<f32>, EngineError> {
    let Mono {
        sample_rate,
        samples,
    } = audio;
    let cleaned: Vec<f32> = samples
        .into_iter()
        .map(|sample| if sample.is_finite() { sample } else { 0.0 })
        .collect();
    if sample_rate == OUTPUT_SAMPLE_RATE {
        return Ok(cleaned);
    }
    let mut resampler = Resampler::to_rate(sample_rate, 1, OUTPUT_SAMPLE_RATE)
        .map_err(|error| EngineError::Failed(format!("błąd resamplingu TTS: {error}")))?;
    let mut out = Vec::new();
    resampler.process_f32(&cleaned, &mut out);
    Ok(out)
}

// ---------------------------------------------------------------------------
// Google Cloud Speech-to-Text
// ---------------------------------------------------------------------------

/// Konfiguracja STT Google Cloud.
pub struct GoogleCloudSttConfig {
    /// Adres bazowy API (bez ścieżki).
    pub base_url: String,
    /// Klucz API ograniczony do Speech-to-Text i Text-to-Speech.
    pub api_key: ApiKey,
    /// Limit czasu pojedynczego żądania.
    pub timeout: Duration,
    /// Ile razy powtórzyć żądanie po 429 / 5xx.
    pub max_retries: usize,
    /// Automatyczna interpunkcja w transkrypcji.
    pub enable_punctuation: bool,
}

impl GoogleCloudSttConfig {
    /// Konfiguracja z jawnym kluczem API (adres produkcyjny, bez odczytu środowiska).
    pub fn with_key(api_key: ApiKey) -> Self {
        Self {
            base_url: GOOGLE_CLOUD_SPEECH_URL.to_string(),
            api_key,
            timeout: Duration::from_secs(10),
            max_retries: 2,
            enable_punctuation: true,
        }
    }

    /// Konfiguracja z `GOOGLE_CLOUD_API_KEY` i opcjonalnego `GOOGLE_CLOUD_SPEECH_URL`.
    pub fn from_env() -> Self {
        let mut config = Self::with_key(env_api_key("GOOGLE_CLOUD_API_KEY"));
        config.base_url = env_or("GOOGLE_CLOUD_SPEECH_URL", GOOGLE_CLOUD_SPEECH_URL);
        config
    }
}

impl std::fmt::Debug for GoogleCloudSttConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GoogleCloudSttConfig")
            .field("base_url", &self.base_url)
            .field("api_key", &"[REDACTED]")
            .field("timeout", &self.timeout)
            .field("max_retries", &self.max_retries)
            .field("enable_punctuation", &self.enable_punctuation)
            .finish()
    }
}

/// STT Google Cloud Speech-to-Text V1 (`speech:recognize`).
pub struct GoogleCloudStt {
    config: GoogleCloudSttConfig,
    agent: ureq::Agent,
}

impl GoogleCloudStt {
    /// Klient STT Google Cloud.
    pub fn new(config: GoogleCloudSttConfig) -> Self {
        let agent = agent(config.timeout);
        Self { config, agent }
    }
}

impl std::fmt::Debug for GoogleCloudStt {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GoogleCloudStt")
            .field("config", &self.config)
            .finish()
    }
}

impl Stt for GoogleCloudStt {
    fn transcribe(&mut self, pcm: &[f32], lang: &str) -> Result<String, EngineError> {
        let primary = map_bcp47(lang);
        let mut config = serde_json::json!({
            "encoding": "LINEAR16",
            "sampleRateHertz": SAMPLE_RATE,
            "languageCode": primary,
            "enableAutomaticPunctuation": self.config.enable_punctuation,
        });
        // Google Cloud STT V1 nie ma kodu BCP-47 dla łaciny (`la`), więc podajemy
        // włoski jako język alternatywny na wypadek przełączenia mówcy na łacinę.
        if let Some(alternatives) = google_alternative_language_codes(&primary) {
            config["alternativeLanguageCodes"] = serde_json::json!(alternatives);
        }
        let request = serde_json::json!({
            "config": config,
            "audio": { "content": base64_encode(&linear16_le(pcm)) },
        });
        let body = encode_request(&request)?;
        let bytes = post_json(
            &self.agent,
            &self.config.base_url,
            "/v1/speech:recognize",
            &self.config.api_key,
            "X-Goog-Api-Key",
            self.config.max_retries,
            &body,
        )?;
        let value = parse_json(&bytes, "Google Cloud STT")?;
        let transcripts: Vec<&str> = value
            .get("results")
            .and_then(serde_json::Value::as_array)
            .map(|results| {
                results
                    .iter()
                    .filter_map(|result| result.pointer("/alternatives/0/transcript"))
                    .filter_map(serde_json::Value::as_str)
                    .filter(|transcript| !transcript.trim().is_empty())
                    .collect()
            })
            .unwrap_or_default();
        Ok(transcripts.join(" "))
    }
}

// ---------------------------------------------------------------------------
// Google Cloud Text-to-Speech
// ---------------------------------------------------------------------------

/// Konfiguracja TTS Google Cloud.
pub struct GoogleCloudTtsConfig {
    /// Adres bazowy API (bez ścieżki).
    pub base_url: String,
    /// Klucz API ograniczony do Speech-to-Text i Text-to-Speech.
    pub api_key: ApiKey,
    /// Nazwa głosu, np. `pl-PL-Wavenet-A`.
    pub voice_name: String,
    /// Częstotliwość próbkowania żądana od API.
    pub sample_rate_hz: u32,
    /// Limit czasu pojedynczego żądania.
    pub timeout: Duration,
    /// Ile razy powtórzyć żądanie po 429 / 5xx.
    pub max_retries: usize,
}

impl GoogleCloudTtsConfig {
    /// Konfiguracja z jawnym kluczem API (adres produkcyjny, bez odczytu środowiska).
    pub fn with_key(api_key: ApiKey) -> Self {
        Self {
            base_url: GOOGLE_CLOUD_TTS_URL.to_string(),
            api_key,
            voice_name: GOOGLE_CLOUD_TTS_VOICE.to_string(),
            sample_rate_hz: OUTPUT_SAMPLE_RATE,
            timeout: Duration::from_secs(10),
            max_retries: 2,
        }
    }

    /// Konfiguracja z `GOOGLE_CLOUD_API_KEY` i opcjonalnych zmiennych TTS.
    pub fn from_env() -> Self {
        let mut config = Self::with_key(env_api_key("GOOGLE_CLOUD_API_KEY"));
        config.base_url = env_or("GOOGLE_CLOUD_TTS_URL", GOOGLE_CLOUD_TTS_URL);
        let voice = env_or("GOOGLE_CLOUD_TTS_VOICE", &config.voice_name);
        config.voice_name = voice;
        config
    }
}

impl std::fmt::Debug for GoogleCloudTtsConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GoogleCloudTtsConfig")
            .field("base_url", &self.base_url)
            .field("api_key", &"[REDACTED]")
            .field("voice_name", &self.voice_name)
            .field("sample_rate_hz", &self.sample_rate_hz)
            .field("timeout", &self.timeout)
            .field("max_retries", &self.max_retries)
            .finish()
    }
}

/// Dzieli tekst dłuższy niż `max_bytes` na bezpieczne granice UTF-8.
///
/// Preferuje końce zdań (`.`, `!`, `?`, `\n`), potem spację, a na końcu
/// twardą granicę znaku.
pub fn split_text_chunks(text: &str, max_bytes: usize) -> Vec<&str> {
    if text.is_empty() || max_bytes == 0 {
        return Vec::new();
    }
    let mut chunks = Vec::new();
    let mut rest = text;
    while rest.len() > max_bytes {
        let mut end = max_bytes;
        while end > 0 && !rest.is_char_boundary(end) {
            end -= 1;
        }
        if end == 0 {
            // Pojedynczy znak dłuższy niż limit: weź go w całości.
            end = rest.chars().next().map_or(0, char::len_utf8);
        }
        let window = &rest[..end];
        let split_at = window
            .char_indices()
            .rev()
            .find(|(_, c)| matches!(c, '.' | '!' | '?' | '\n'))
            .map(|(index, c)| index + c.len_utf8())
            .or_else(|| window.rfind(' ').map(|index| index + 1))
            .unwrap_or(window.len());
        let (chunk, remaining) = rest.split_at(split_at);
        chunks.push(chunk);
        rest = remaining;
    }
    chunks.push(rest);
    chunks
}

/// TTS Google Cloud Text-to-Speech V1 (`text:synthesize`).
pub struct GoogleCloudTts {
    config: GoogleCloudTtsConfig,
    agent: ureq::Agent,
}

impl GoogleCloudTts {
    /// Klient TTS Google Cloud.
    pub fn new(config: GoogleCloudTtsConfig) -> Self {
        let agent = agent(config.timeout);
        Self { config, agent }
    }
}

impl std::fmt::Debug for GoogleCloudTts {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GoogleCloudTts")
            .field("config", &self.config)
            .finish()
    }
}

impl Tts for GoogleCloudTts {
    fn synthesize(&mut self, text: &str, lang: &str) -> Result<Vec<f32>, EngineError> {
        if text.trim().is_empty() {
            return Err(EngineError::Failed("pusty tekst do syntezy".into()));
        }
        let mut out = Vec::new();
        let language_code = map_bcp47(lang);
        for chunk in split_text_chunks(text, TTS_CHUNK_BYTES) {
            if chunk.trim().is_empty() {
                continue;
            }
            let request = serde_json::json!({
                "input": { "text": chunk },
                "voice": { "languageCode": language_code, "name": self.config.voice_name },
                "audioConfig": {
                    "audioEncoding": "LINEAR16",
                    "sampleRateHertz": self.config.sample_rate_hz,
                },
            });
            let body = encode_request(&request)?;
            let bytes = post_json(
                &self.agent,
                &self.config.base_url,
                "/v1/text:synthesize",
                &self.config.api_key,
                "X-Goog-Api-Key",
                self.config.max_retries,
                &body,
            )?;
            let value = parse_json(&bytes, "Google Cloud TTS")?;
            let encoded = value
                .get("audioContent")
                .and_then(serde_json::Value::as_str)
                .ok_or_else(|| {
                    EngineError::Failed(
                        "brak pola audioContent w odpowiedzi silnika Google Cloud TTS".into(),
                    )
                })?;
            let audio = base64_decode(encoded).map_err(|error| {
                EngineError::Failed(format!("nieprawidłowy base64 TTS: {error}"))
            })?;
            let mono = decode_pcm(&audio, self.config.sample_rate_hz)?;
            out.extend(to_output_rate(mono)?);
        }
        if out.is_empty() {
            return Err(EngineError::Failed("pusta odpowiedź TTS".into()));
        }
        Ok(out)
    }
}

// ---------------------------------------------------------------------------
// Gemini API
// ---------------------------------------------------------------------------

/// Konfiguracja adapterów Gemini API.
pub struct GeminiConfig {
    /// Adres bazowy API (bez ścieżki).
    pub base_url: String,
    /// Klucz API Gemini.
    pub api_key: ApiKey,
    /// Nazwa modelu.
    pub model: String,
    /// Nazwa głosu TTS (pusta dla STT / MT).
    pub voice_name: String,
    /// Opcjonalny glosariusz terminów liturgicznych (MT).
    pub glossary: Option<String>,
    /// Limit czasu pojedynczego żądania.
    pub timeout: Duration,
    /// Ile razy powtórzyć żądanie po 429 / 5xx.
    pub max_retries: usize,
}

impl GeminiConfig {
    /// Wspólna konfiguracja z jawnym kluczem API, bez odczytu środowiska.
    fn with_key(api_key: ApiKey, model: &str) -> Self {
        Self {
            base_url: GEMINI_BASE_URL.to_string(),
            api_key,
            model: model.to_string(),
            voice_name: String::new(),
            glossary: None,
            timeout: Duration::from_secs(10),
            max_retries: 2,
        }
    }

    /// Konfiguracja STT z jawnym kluczem API.
    pub fn stt(api_key: ApiKey) -> Self {
        Self::with_key(api_key, GEMINI_STT_MODEL)
    }

    /// Konfiguracja MT z jawnym kluczem API.
    pub fn mt(api_key: ApiKey) -> Self {
        Self::with_key(api_key, GEMINI_MT_MODEL)
    }

    /// Konfiguracja tłumaczenia mowy (STT + MT w jednym kroku) z jawnym kluczem API.
    pub fn speech(api_key: ApiKey) -> Self {
        Self::with_key(api_key, GEMINI_SPEECH_MODEL)
    }

    /// Konfiguracja TTS z jawnym kluczem API i domyślnym głosem.
    pub fn tts(api_key: ApiKey) -> Self {
        Self {
            voice_name: GEMINI_TTS_VOICE.to_string(),
            ..Self::with_key(api_key, GEMINI_TTS_MODEL)
        }
    }

    /// Wspólny odczyt środowiska: adres API i podmiana modelu.
    fn with_env(mut config: Self, model_env: &str) -> Self {
        config.base_url = env_or("GEMINI_API_URL", GEMINI_BASE_URL);
        let model = env_or(model_env, &config.model);
        config.model = model;
        config
    }

    /// Konfiguracja STT z `GEMINI_API_KEY`, `GEMINI_API_URL` i `GEMINI_STT_MODEL`.
    pub fn stt_from_env() -> Self {
        Self::with_env(Self::stt(env_api_key("GEMINI_API_KEY")), "GEMINI_STT_MODEL")
    }

    /// Konfiguracja MT z `GEMINI_MT_MODEL` i opcjonalnym `GEMINI_GLOSSARY`.
    pub fn mt_from_env() -> Self {
        Self {
            glossary: env_glossary(),
            ..Self::with_env(Self::mt(env_api_key("GEMINI_API_KEY")), "GEMINI_MT_MODEL")
        }
    }

    /// Konfiguracja tłumaczenia mowy (STT + MT w jednym kroku) z `GEMINI_SPEECH_MODEL`
    /// i opcjonalnym `GEMINI_GLOSSARY`.
    pub fn speech_from_env() -> Self {
        Self {
            glossary: env_glossary(),
            ..Self::with_env(
                Self::speech(env_api_key("GEMINI_API_KEY")),
                "GEMINI_SPEECH_MODEL",
            )
        }
    }

    /// Konfiguracja TTS z `GEMINI_TTS_MODEL` i `GEMINI_TTS_VOICE`.
    pub fn tts_from_env() -> Self {
        let mut config =
            Self::with_env(Self::tts(env_api_key("GEMINI_API_KEY")), "GEMINI_TTS_MODEL");
        let voice = env_or("GEMINI_TTS_VOICE", &config.voice_name);
        config.voice_name = voice;
        config
    }
}

impl std::fmt::Debug for GeminiConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GeminiConfig")
            .field("base_url", &self.base_url)
            .field("api_key", &"[REDACTED]")
            .field("model", &self.model)
            .field("voice_name", &self.voice_name)
            .field("glossary", &self.glossary)
            .field("timeout", &self.timeout)
            .field("max_retries", &self.max_retries)
            .finish()
    }
}

/// `POST /v1beta/models/{model}:generateContent`.
fn gemini_generate(
    agent: &ureq::Agent,
    config: &GeminiConfig,
    request: &serde_json::Value,
) -> Result<serde_json::Value, EngineError> {
    let body = encode_request(request)?;
    let path = format!("/v1beta/models/{}:generateContent", config.model);
    let bytes = post_json(
        agent,
        &config.base_url,
        &path,
        &config.api_key,
        "x-goog-api-key",
        config.max_retries,
        &body,
    )?;
    parse_json(&bytes, "Gemini")
}

/// Pierwszy fragment tekstu odpowiedzi Gemini, jeśli jest (pomija części „myśli").
fn gemini_text_opt(value: &serde_json::Value) -> Option<String> {
    value
        .pointer("/candidates/0/content/parts")
        .and_then(serde_json::Value::as_array)?
        .iter()
        .filter(|part| part.get("thought").and_then(serde_json::Value::as_bool) != Some(true))
        .find_map(|part| part.get("text").and_then(serde_json::Value::as_str))
        .map(str::to_owned)
}

/// Tekst transkrypcji Gemini: wszystkie części sklejone spacją, przycięte.
///
/// Każda część ma `text`, a gdy go brakuje, `audioTranscription.text`.
/// Brak części albo tekstu = brak rozpoznanej mowy (pusty napis, nie błąd).
fn gemini_transcript(value: &serde_json::Value) -> String {
    let joined = value
        .pointer("/candidates/0/content/parts")
        .and_then(serde_json::Value::as_array)
        .map(|parts| {
            parts
                .iter()
                .filter_map(|part| {
                    part.get("text")
                        .and_then(serde_json::Value::as_str)
                        .or_else(|| {
                            part.pointer("/audioTranscription/text")
                                .and_then(serde_json::Value::as_str)
                        })
                })
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default();
    joined.trim().to_string()
}

/// `thinkingConfig` z minimalnym myśleniem; seria `gemini-2.*` nie zna tego pola.
fn thinking_config(model: &str) -> Option<serde_json::Value> {
    (!model.starts_with("gemini-2.")).then(|| serde_json::json!({ "thinkingLevel": "minimal" }))
}

/// Pierwszy fragment tekstu odpowiedzi Gemini; brak tekstu to błąd.
fn gemini_text(value: &serde_json::Value) -> Result<String, EngineError> {
    gemini_text_opt(value)
        .ok_or_else(|| EngineError::Failed("brak tekstu w odpowiedzi silnika Gemini".into()))
}

/// STT Gemini: WAV PCM16 16 kHz mono w `inlineData`; język w `generationConfig`.
///
/// Żądanie nie ma części tekstowej: model transkrybuje samo audio (ADR-0122).
pub struct GeminiStt {
    config: GeminiConfig,
    agent: ureq::Agent,
}

impl GeminiStt {
    /// Klient STT Gemini.
    pub fn new(config: GeminiConfig) -> Self {
        let agent = agent(config.timeout);
        Self { config, agent }
    }
}

impl std::fmt::Debug for GeminiStt {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GeminiStt")
            .field("config", &self.config)
            .finish()
    }
}

impl Stt for GeminiStt {
    fn transcribe(&mut self, pcm: &[f32], lang: &str) -> Result<String, EngineError> {
        let wav = encode_pcm16_mono(&Mono {
            sample_rate: SAMPLE_RATE,
            samples: pcm.to_vec(),
        });
        let request = serde_json::json!({
            "contents": [{ "parts": [
                { "inlineData": { "mimeType": "audio/wav", "data": base64_encode(&wav) } },
            ]}],
            "generationConfig": {
                "audioTranscriptionConfig": {
                    "languageCodes": gemini_language_codes(lang),
                },
            },
        });
        Ok(gemini_transcript(&gemini_generate(
            &self.agent,
            &self.config,
            &request,
        )?))
    }
}

/// MT Gemini: tłumaczenie `from` → `to` z opcjonalnym glosariuszem.
pub struct GeminiTranslator {
    config: GeminiConfig,
    agent: ureq::Agent,
}

impl GeminiTranslator {
    /// Klient tłumaczenia Gemini.
    pub fn new(config: GeminiConfig) -> Self {
        let agent = agent(config.timeout);
        Self { config, agent }
    }
}

impl std::fmt::Debug for GeminiTranslator {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GeminiTranslator")
            .field("config", &self.config)
            .finish()
    }
}

impl GeminiTranslator {
    /// Wspólne tłumaczenie; `previous` to kontekst poprzednich zdań źródłowych.
    fn translate_prompt(
        &mut self,
        text: &str,
        from: &str,
        to: &str,
        previous: &[String],
    ) -> Result<String, EngineError> {
        let mut prompt = format!(
            "Translate a live Catholic Mass into {to}. The primary language is {from}, \
             but the speaker may switch at any moment to Italian or Latin \
             (including phonetically transcribed Latin), or occasionally another language. \
             Translate every language into natural liturgical {to} and never leave Latin untranslated. \
             If the sentence is already in {to}, return it unchanged. \
             Never add commentary or invent sentences. Return only the translation, nothing else."
        );
        if let Some(glossary) = self
            .config
            .glossary
            .as_deref()
            .filter(|glossary| !glossary.trim().is_empty())
        {
            prompt.push_str(&format!("\nGlossary of liturgical terms:\n{glossary}"));
        }
        if let Some(terms) = crate::glossary::format_prompt_terms(text, from, to) {
            prompt.push_str(&format!("\nLiturgical wording to use:\n{terms}"));
        }
        match context_block(previous) {
            Some(block) => {
                prompt.push('\n');
                prompt.push_str(&block);
                prompt.push_str(
                    "\n\nTranslate ONLY the sentence below and return only its translation:\n",
                );
                prompt.push_str(CONTEXT_OPEN);
                prompt.push('\n');
                prompt.push_str(&clean_sentence(text));
                prompt.push('\n');
                prompt.push_str(CONTEXT_CLOSE);
            }
            None => prompt.push_str(&format!("\n\n{text}")),
        }
        let mut request = serde_json::json!({
            "contents": [{ "parts": [{ "text": prompt }] }],
        });
        if let Some(thinking) = thinking_config(&self.config.model) {
            request["generationConfig"] = serde_json::json!({ "thinkingConfig": thinking });
        }
        // Brak tekstu w odpowiedzi MT = puste tłumaczenie (potok pokaże `Silent`).
        Ok(
            gemini_text_opt(&gemini_generate(&self.agent, &self.config, &request)?)
                .unwrap_or_default(),
        )
    }
}

impl Translator for GeminiTranslator {
    fn translate(&mut self, text: &str, from: &str, to: &str) -> Result<String, EngineError> {
        self.translate_prompt(text, from, to, &[])
    }

    fn translate_with_context(
        &mut self,
        text: &str,
        from: &str,
        to: &str,
        previous: &[String],
    ) -> Result<String, EngineError> {
        self.translate_prompt(text, from, to, previous)
    }
}

/// Tłumaczenie mowy Gemini w jednym kroku: audio → tekst źródłowy i docelowy.
///
/// Jedno wywołanie `generateContent` zastępuje osobne STT i MT. Odpowiedź jest
/// wymuszona jako JSON (`responseMimeType` + `responseSchema`) i walidowana przez serde.
pub struct GeminiSpeechTranslator {
    config: GeminiConfig,
    agent: ureq::Agent,
}

/// Odpowiedź modelu w trybie jednokrokowym; brak mowy = puste albo `null` pola.
#[derive(serde::Deserialize)]
struct SpeechTranslationJson {
    source_text: Option<String>,
    translated_text: Option<String>,
}

impl GeminiSpeechTranslator {
    /// Klient tłumaczenia mowy Gemini.
    pub fn new(config: GeminiConfig) -> Self {
        let agent = agent(config.timeout);
        Self { config, agent }
    }

    /// Klient z konfiguracją z `GEMINI_API_KEY` i `GEMINI_SPEECH_MODEL`.
    pub fn from_env() -> Self {
        Self::new(GeminiConfig::speech_from_env())
    }
}

impl std::fmt::Debug for GeminiSpeechTranslator {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GeminiSpeechTranslator")
            .field("config", &self.config)
            .finish()
    }
}

impl SpeechTranslator for GeminiSpeechTranslator {
    fn translate_speech(
        &mut self,
        pcm: &[f32],
        from: &str,
        to: &str,
        previous: &[String],
    ) -> Result<SpeechTranslation, EngineError> {
        let wav = encode_pcm16_mono(&Mono {
            sample_rate: SAMPLE_RATE,
            samples: pcm.to_vec(),
        });
        let mut prompt = format!(
            "Transcribe the audio of a live Catholic Mass and translate it into natural liturgical {to}. \
             The primary language is {from}, but the speaker may switch at any moment to Italian or Latin, \
             or occasionally another language. Translate every language and never leave Latin untranslated. \
             If the speaker already speaks {to}, keep the sentence unchanged in translated_text. \
             Never invent or add sentences, including during singing or organ music. \
             Return JSON with source_text and translated_text. \
             If there is no speech in the audio, return both fields as empty strings."
        );
        if let Some(glossary) = self
            .config
            .glossary
            .as_deref()
            .filter(|glossary| !glossary.trim().is_empty())
        {
            prompt.push_str(&format!("\nGlossary of liturgical terms:\n{glossary}"));
        }
        if let Some(block) = context_block(previous) {
            prompt.push('\n');
            prompt.push_str(&block);
            prompt.push_str("\n\nTranslate ONLY the speech in the audio that follows.");
        }
        let mut request = serde_json::json!({
            "contents": [{ "parts": [
                { "text": prompt },
                { "inlineData": { "mimeType": "audio/wav", "data": base64_encode(&wav) } },
            ]}],
            "generationConfig": {
                "responseMimeType": "application/json",
                "responseSchema": {
                    "type": "OBJECT",
                    "properties": {
                        "source_text": { "type": "STRING" },
                        "translated_text": { "type": "STRING" },
                    },
                    "required": ["source_text", "translated_text"],
                },
            },
        });
        if let Some(thinking) = thinking_config(&self.config.model) {
            request["generationConfig"]["thinkingConfig"] = thinking;
        }
        let text = gemini_text(&gemini_generate(&self.agent, &self.config, &request)?)?;
        let parsed: SpeechTranslationJson = serde_json::from_str(&text).map_err(|_| {
            // Bez opisu serde: potrafi zacytować treść wypowiedzi.
            EngineError::Failed("nieprawidłowa odpowiedź JSON tłumaczenia mowy Gemini".into())
        })?;
        // Brak mowy: model zwraca `null` (albo puste pola) - to nie jest błąd.
        Ok(SpeechTranslation {
            source_text: parsed.source_text.unwrap_or_default(),
            translated_text: parsed.translated_text.unwrap_or_default(),
        })
    }
}

/// Dane następnego zdarzenia SSE; `None` = koniec strumienia.
///
/// Rozmiar zdarzenia ogranicza limit całej odpowiedzi.
fn next_sse_data(reader: &mut impl BufRead) -> Result<Option<Vec<u8>>, EngineError> {
    let mut data = Vec::new();
    let mut line = Vec::new();
    loop {
        line.clear();
        let read = reader
            .read_until(b'\n', &mut line)
            .map_err(|error| map_transport_error(error.into()))?;
        let text = line.trim_ascii_end();
        if let Some(value) = text.strip_prefix(b"data:") {
            data.extend_from_slice(value);
        }
        // Pusty wiersz zamyka zdarzenie; komentarze i inne pola pomijamy.
        if (read == 0 || text.is_empty()) && !data.is_empty() {
            return Ok(Some(data));
        }
        if read == 0 {
            return Ok(None);
        }
    }
}

/// Składa fragmenty surowego `s16le` w ciągły dźwięk potoku.
///
/// Stan (połówka próbki, resampler) przechodzi między fragmentami, więc na ich
/// granicach nie ma trzasków ani zgubionych próbek.
#[derive(Default)]
pub(crate) struct PcmStream {
    started: bool,
    /// Pierwszy bajt próbki rozciętej między fragmentami.
    carry: Option<u8>,
    /// `None` po starcie = źródło ma już częstotliwość potoku.
    resampler: Option<Resampler>,
}

impl PcmStream {
    pub(crate) fn push(&mut self, mime_type: &str, bytes: &[u8]) -> Result<Vec<f32>, EngineError> {
        if !self.started {
            // Strumień to PCM bez nagłówka (ADR-0127): nagłówek WAV zagrałby jako trzask.
            if bytes.starts_with(b"RIFF") {
                return Err(EngineError::Failed(
                    "nieoczekiwany WAV w strumieniu TTS Gemini".into(),
                ));
            }
            let rate = mime_type
                .split(';')
                .find_map(|field| field.trim().strip_prefix("rate=")?.parse().ok())
                .unwrap_or(GEMINI_TTS_SAMPLE_RATE);
            if rate != OUTPUT_SAMPLE_RATE {
                self.resampler = Some(Resampler::to_rate(rate, 1, OUTPUT_SAMPLE_RATE).map_err(
                    |error| EngineError::Failed(format!("błąd resamplingu TTS: {error}")),
                )?);
            }
            self.started = true;
        }
        let bytes: Vec<u8> = self
            .carry
            .take()
            .into_iter()
            .chain(bytes.iter().copied())
            .collect();
        let (pairs, rest) = bytes.as_chunks::<2>();
        self.carry = rest.first().copied();
        let samples: Vec<f32> = pairs
            .iter()
            .map(|pair| f32::from(i16::from_le_bytes(*pair)) / 32768.0)
            .collect();
        let Some(resampler) = &mut self.resampler else {
            return Ok(samples);
        };
        let mut out = Vec::new();
        resampler.process_f32(&samples, &mut out);
        Ok(out)
    }
}

/// TTS Gemini: strumień SSE z surowym PCM 24 kHz (ADR-0127), bez przeliczania (ADR-0131).
pub struct GeminiTts {
    config: GeminiConfig,
    agent: ureq::Agent,
}

impl GeminiTts {
    /// Klient TTS Gemini.
    pub fn new(config: GeminiConfig) -> Self {
        let agent = agent(config.timeout);
        Self { config, agent }
    }
}

impl std::fmt::Debug for GeminiTts {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GeminiTts")
            .field("config", &self.config)
            .finish()
    }
}

impl Tts for GeminiTts {
    fn synthesize(&mut self, text: &str, lang: &str) -> Result<Vec<f32>, EngineError> {
        let mut out = Vec::new();
        self.synthesize_streaming(text, lang, &mut |pcm| {
            out.extend(pcm);
            ControlFlow::Continue(())
        })?;
        Ok(out)
    }

    fn synthesize_streaming(
        &mut self,
        text: &str,
        _lang: &str,
        emit: &mut dyn FnMut(Vec<f32>) -> ControlFlow<()>,
    ) -> Result<(), EngineError> {
        if text.trim().is_empty() {
            return Err(EngineError::Failed("pusty tekst do syntezy".into()));
        }
        // Model czyta `text` dosłownie: bez polecenia i bez nazwy języka. Nawiasy
        // kątowe byłyby znacznikami wokalnymi (<laugh>), więc zamieniamy je na spacje.
        let spoken = text.replace(['<', '>'], " ");
        let request = serde_json::json!({
            "contents": [{ "parts": [{ "text": spoken }] }],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {
                    "voiceConfig": { "voice": self.config.voice_name },
                },
            },
        });
        let body = open_json(
            &self.agent,
            &self.config.base_url,
            &format!(
                "/v1beta/models/{}:streamGenerateContent?alt=sse",
                self.config.model
            ),
            &self.config.api_key,
            "x-goog-api-key",
            self.config.max_retries,
            &encode_request(&request)?,
        )?;
        let mut reader =
            std::io::BufReader::new(body.into_with_config().limit(GEMINI_STREAM_LIMIT).reader());
        let mut pcm = PcmStream::default();
        let mut emitted = false;
        while let Some(data) = next_sse_data(&mut reader)? {
            let event = parse_json(&data, "Gemini")?;
            if let Some(error) = event.get("error") {
                // Bez treści komunikatu: może cytować żądanie.
                let code = error.get("code").and_then(serde_json::Value::as_i64);
                return Err(EngineError::Unavailable(format!(
                    "błąd w strumieniu TTS Gemini (kod {})",
                    code.unwrap_or_default()
                )));
            }
            let parts = event
                .pointer("/candidates/0/content/parts")
                .and_then(serde_json::Value::as_array);
            // Zdarzenie bez audio (np. końcowe) nie ma tu nic do oddania.
            for audio in parts
                .into_iter()
                .flatten()
                .filter_map(|part| part.get("inlineData"))
            {
                let field = |name| audio.get(name).and_then(serde_json::Value::as_str);
                let bytes = base64_decode(field("data").unwrap_or_default()).map_err(|error| {
                    EngineError::Failed(format!("nieprawidłowy base64 TTS: {error}"))
                })?;
                let samples = pcm.push(field("mimeType").unwrap_or_default(), &bytes)?;
                if samples.is_empty() {
                    continue;
                }
                emitted = true;
                if emit(samples).is_break() {
                    return Ok(());
                }
            }
            // Inny powód końca niż `STOP` (limit, filtr treści) oznacza ucięte zdanie.
            if let Some(reason) = event
                .pointer("/candidates/0/finishReason")
                .and_then(serde_json::Value::as_str)
                .filter(|reason| *reason != "STOP")
            {
                return Err(EngineError::Failed(format!(
                    "TTS Gemini uciął zdanie ({reason})"
                )));
            }
        }
        if !emitted {
            return Err(EngineError::Failed("pusta odpowiedź TTS Gemini".into()));
        }
        Ok(())
    }
}
