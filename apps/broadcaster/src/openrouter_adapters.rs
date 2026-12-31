//! Tor trzech modeli przez OpenRouter: rozpoznanie i głos (ADR-0139, ADR-0164).
//!
//! Tłumaczenie robi [`crate::online_adapters::OpenRouterTranslator`]. Każdy krok ma model
//! zapasowy innej firmy ([`Models`]). Klucz idzie tylko w nagłówku `Authorization`.

use crate::chunking::SAMPLE_RATE;
use crate::google_adapters::{PcmStream, base64_encode, open_json};
use crate::online_adapters::{
    ApiKey, DEFAULT_OPENROUTER_BASE_URL, OnlineClientConfig, agent, endpoint, map_transport_error,
    parse_json, post_bearer, required_text, with_defaults,
};
use crate::pipeline::{EngineError, Stt, Tts};
use crate::session_log;
use crate::wav::{Mono, encode_pcm16_mono};
use serde_json::json;
use std::io::Read;
use std::ops::ControlFlow;

/// Rozpoznanie: główny i zapasowy.
const STT_MODELS: [&str; 2] = ["cohere/transcribe-2", "microsoft/mai-transcribe-2.5"];
/// Głos: główny i zapasowy.
const TTS_MODELS: [&str; 2] = [
    "microsoft/mai-voice-2.1-flash",
    "google/gemini-3.8-flash-lite-tts",
];

/// Po tylu błędach z rzędu zapas zostaje modelem głównym.
const FAILURES: u32 = 2;

/// Największy dźwięk jednego zdania (ponad 3 minuty PCM 24 kHz).
const SPEECH_LIMIT: u64 = 10 * 1024 * 1024;

/// Tylko dostawcy, którzy nie przechowują danych i nie uczą na nich modeli; z nich najszybszy.
pub(crate) fn provider() -> serde_json::Value {
    json!({ "zdr": true, "data_collection": "deny", "sort": "latency" })
}

/// Model główny i zapasowy jednego kroku.
///
/// Zdanie, na którym główny zawiódł, od razu dostaje zapas. Po dwóch takich zdaniach z rzędu
/// modele zamieniają się miejscami. Gdy zawiodą oba (np. brak internetu), kolejność zostaje.
#[derive(Debug)]
pub(crate) struct Models {
    step: &'static str,
    /// Drugi jest pusty, gdy nadawca wskazał własny model.
    order: [String; 2],
    failures: u32,
}

impl Models {
    /// `chosen` to model z konfiguracji; pusty wybiera domyślną parę z zapasem.
    pub(crate) fn new(step: &'static str, chosen: &str, defaults: [&str; 2]) -> Self {
        let order = if chosen.is_empty() {
            defaults.map(str::to_string)
        } else {
            [chosen.to_string(), String::new()]
        };
        Self {
            step,
            order,
            failures: 0,
        }
    }

    /// Pyta model główny, a po błędzie zapasowy. Brak klucza albo zły klucz psuje oba.
    pub(crate) fn ask<T>(
        &mut self,
        mut request: impl FnMut(&str) -> Result<T, EngineError>,
    ) -> Result<T, EngineError> {
        let error = match request(&self.order[0]) {
            Ok(answer) => {
                self.failures = 0;
                return Ok(answer);
            }
            Err(error) => error,
        };
        self.log_failure(&self.order[0], &error);
        // Zapas dostaje zdanie po każdym błędzie. Także po 403: OpenRouter odpowiada tak, gdy
        // model odmawia treści. Zły klucz odrzucą oba modele.
        if self.order[1].is_empty() {
            return Err(error);
        }
        // Gdy zawiodą oba, mówimy o błędzie głównego.
        match request(&self.order[1]) {
            Ok(answer) => {
                self.count_failure();
                Ok(answer)
            }
            Err(second) => {
                self.log_failure(&self.order[1], &second);
                Err(error)
            }
        }
    }

    /// Model `used` zawiódł już po [`Self::ask`], w środku odpowiedzi; `before` to model
    /// główny i liczba jego błędów z rzędu sprzed pytania.
    fn broke(&mut self, used: &str, before: (&str, u32), error: &EngineError) {
        self.log_failure(used, error);
        if used == self.order[0] && !self.order[1].is_empty() {
            // Zapas, który dopiero co został głównym, liczy błędy od zera.
            self.failures = if used == before.0 { before.1 } else { 0 };
            self.count_failure();
        }
    }

    fn log_failure(&self, model: &str, error: &EngineError) {
        session_log::event(
            "online_model_failed",
            json!({ "step": self.step, "model": model, "error": error.to_string() }),
        );
    }

    fn count_failure(&mut self) {
        self.failures += 1;
        if self.failures >= FAILURES {
            self.order.swap(0, 1);
            self.failures = 0;
            session_log::event(
                "online_model_switched",
                json!({ "step": self.step, "model": self.order[0] }),
            );
        }
    }
}

/// Czy większość liter jest spoza alfabetu łacińskiego.
///
/// Cohere zapisuje tak czasem łacińską modlitwę (po arabsku) i pojedyncze szmery (po japońsku).
fn foreign_script(text: &str) -> bool {
    let (latin, other): (Vec<char>, Vec<char>) = text
        .chars()
        .filter(|c| c.is_alphabetic())
        .partition(|c| matches!(*c as u32, 0..=0x24F | 0x1E00..=0x1EFF));
    other.len() > latin.len()
}

/// Rozpoznawanie: `POST /audio/transcriptions`.
///
/// Języka nie podajemy: z podpowiedzią `fr` model psuje włoski („Et continua à raduner”),
/// a bez niej francuski rozpoznaje tak samo dobrze (ADR-0164).
#[derive(Debug)]
pub struct OpenRouterStt {
    config: OnlineClientConfig,
    agent: ureq::Agent,
    models: Models,
}

impl OpenRouterStt {
    /// Klient rozpoznawania; pusty `config.model` = domyślny z zapasem.
    pub fn new(config: OnlineClientConfig) -> Self {
        Self {
            agent: agent(config.timeout),
            models: Models::new("stt", &config.model, STT_MODELS),
            config: with_defaults(config, DEFAULT_OPENROUTER_BASE_URL, ""),
        }
    }

    fn recognize(&mut self, wav: &str, lang: Option<&str>) -> Result<String, EngineError> {
        let Self {
            config,
            agent,
            models,
        } = self;
        let url = endpoint(config, "/audio/transcriptions");
        models.ask(|model| {
            let mut request = json!({
                "model": model,
                "input_audio": { "data": wav, "format": "wav" },
                "temperature": 0,
                "provider": provider(),
            });
            if let Some(lang) = lang {
                request["language"] = lang.into();
            }
            let body = request.to_string();
            let bytes = post_bearer(
                agent,
                config,
                &url,
                "application/json",
                body.as_bytes(),
                None,
            )?;
            let answer = parse_json(&bytes, "OpenRouter")?;
            Ok(required_text(&answer, "/text", "OpenRouter")?
                .trim()
                .to_owned())
        })
    }
}

impl Stt for OpenRouterStt {
    fn transcribe(&mut self, pcm: &[f32], _lang: &str) -> Result<String, EngineError> {
        let wav = base64_encode(&encode_pcm16_mono(&Mono {
            sample_rate: SAMPLE_RATE,
            samples: pcm.to_vec(),
        }));
        let text = self.recognize(&wav, None)?;
        if !foreign_script(&text) {
            return Ok(text);
        }
        // Włoski zapis łaciny jest na tyle bliski, że tabela modlitw i tłumacz ją rozpoznają.
        let again = self.recognize(&wav, Some("it"))?;
        Ok(if foreign_script(&again) {
            String::new()
        } else {
            again
        })
    }
}

/// Głos MAI-Voice dla języka: ten sam lektor co po polsku (wybór właściciela, 2026-12-25).
fn mai_voice(lang: &str) -> &'static str {
    match lang {
        "fr" => "fr-FR-Grant:MAI-Voice-2.1-Flash",
        "it" => "it-IT-Grant:MAI-Voice-2.1-Flash",
        "es" => "es-ES-Marta:MAI-Voice-2.1-Flash",
        "pt" => "pt-PT-Grant:MAI-Voice-2.1-Flash",
        "de" => "de-DE-Grant:MAI-Voice-2.1-Flash",
        "en" => "en-US-Grant:MAI-Voice-2.1-Flash",
        _ => "pl-PL-Grant:MAI-Voice-2.1-Flash",
    }
}

/// Synteza: `POST /audio/speech`, odpowiedź to strumień surowego PCM 24 kHz.
#[derive(Debug)]
pub struct OpenRouterTts {
    config: OnlineClientConfig,
    /// Cała wartość nagłówka `Authorization`.
    bearer: ApiKey,
    agent: ureq::Agent,
    models: Models,
}

impl OpenRouterTts {
    /// Klient syntezy; pusty `config.model` = domyślny z zapasem.
    pub fn new(config: OnlineClientConfig) -> Self {
        let bearer = match config.api_key.expose() {
            "" => String::new(),
            key => format!("Bearer {key}"),
        };
        Self {
            agent: agent(config.timeout),
            bearer: ApiKey::new(bearer),
            models: Models::new("tts", &config.model, TTS_MODELS),
            config: with_defaults(config, DEFAULT_OPENROUTER_BASE_URL, ""),
        }
    }
}

impl Tts for OpenRouterTts {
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
        lang: &str,
        emit: &mut dyn FnMut(Vec<f32>) -> ControlFlow<()>,
    ) -> Result<(), EngineError> {
        let Self {
            config,
            bearer,
            agent,
            models,
        } = self;
        // Zapas wchodzi tylko przed pierwszym dźwiękiem: potem powtórzyłby początek zdania.
        let (main, failures) = (models.order[0].clone(), models.failures);
        let (used, mut samples, mut pcm, mut reader) = models.ask(|model| {
            let voice = if model.starts_with("google/") {
                crate::google_adapters::GEMINI_TTS_VOICE
            } else {
                mai_voice(lang)
            };
            let request = json!({
                "model": model,
                "input": text,
                "voice": voice,
                "response_format": "pcm",
                "provider": provider(),
            });
            let body = open_json(
                agent,
                &config.base_url,
                "/audio/speech",
                bearer,
                "Authorization",
                config.max_retries,
                request.to_string().as_bytes(),
            )?;
            let mut reader = body.into_with_config().limit(SPEECH_LIMIT).reader();
            let first = read_part(&mut reader)?;
            if first.is_empty() {
                return Err(EngineError::Failed("pusta odpowiedź głosu".into()));
            }
            let mut pcm = PcmStream::default();
            let samples = pcm.push("", &first)?;
            Ok((model.to_owned(), samples, pcm, reader))
        })?;
        loop {
            if !samples.is_empty() && emit(samples).is_break() {
                return Ok(());
            }
            let part = read_part(&mut reader)
                .inspect_err(|error| models.broke(&used, (&main, failures), error))?;
            if part.is_empty() {
                return Ok(());
            }
            samples = pcm.push("", &part)?;
        }
    }
}

/// Następny kawałek strumienia; pusty = koniec.
fn read_part(reader: &mut impl Read) -> Result<Vec<u8>, EngineError> {
    let mut part = vec![0; 16 * 1024];
    let read = reader
        .read(&mut part)
        .map_err(|error| map_transport_error(ureq::Error::Io(error)))?;
    part.truncate(read);
    Ok(part)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn failing() -> EngineError {
        EngineError::Unavailable("błąd HTTP 503".into())
    }

    #[test]
    fn backup_takes_over_after_two_failures_and_can_give_the_place_back() {
        let mut models = Models::new("stt", "", ["a", "b"]);
        let ask = |models: &mut Models, broken: &str| {
            let mut asked = Vec::new();
            let answer = models.ask(|model| {
                asked.push(model.to_string());
                if broken.contains(model) {
                    Err(failing())
                } else {
                    Ok(())
                }
            });
            (asked.join(""), answer.is_ok())
        };
        assert_eq!(ask(&mut models, "a"), ("ab".into(), true));
        assert_eq!(ask(&mut models, ""), ("a".into(), true), "jeden błąd");
        // Brak internetu nie zmienia kolejności.
        for _ in 0..5 {
            assert_eq!(ask(&mut models, "ab"), ("ab".into(), false));
        }
        ask(&mut models, "a");
        ask(&mut models, "a");
        assert_eq!(ask(&mut models, "a"), ("b".into(), true), "zapas na stałe");
        ask(&mut models, "b");
        ask(&mut models, "b");
        assert_eq!(ask(&mut models, ""), ("a".into(), true));
    }

    #[test]
    fn backup_broken_once_after_the_switch_stays_first() {
        let mut models = Models::new("tts", "", ["a", "b"]);
        for _ in 0..FAILURES {
            models
                .ask(|model| if model == "a" { Err(failing()) } else { Ok(()) })
                .unwrap();
        }
        models.broke("b", ("a", 1), &failing());
        assert_eq!(models.order[0], "b", "jeden błąd zapasu nie cofa zamiany");
        models.broke("b", ("b", 1), &failing());
        assert_eq!(models.order[0], "a", "dwa błędy z rzędu zamieniają");
    }

    #[test]
    fn own_model_has_no_backup() {
        let mut asked = 0;
        let result: Result<(), _> = Models::new("mt", "własny", ["a", "b"]).ask(|model| {
            assert_eq!(model, "własny");
            asked += 1;
            Err(failing())
        });
        assert_eq!((result, asked), (Err(failing()), 1));
    }

    #[test]
    fn only_a_foreign_alphabet_counts_as_misheard() {
        assert!(foreign_script("إن نص إندوكاس إنت"));
        assert!(foreign_script("父のイワールド。"));
        for text in ["", "…", "Przyjdź, żółć", "Où êtes-vous ? α", "Église"] {
            assert!(!foreign_script(text), "{text}");
        }
    }
}
