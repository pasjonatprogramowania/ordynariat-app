//! Etapy trybu online nadawcy: osobny provider STT, MT i TTS (#667, ADR-0110).
//!
//! Ustawienia nie zawierają kluczy API — te mieszkają w magazynie sekretów.
//! Moduł mówi, których kluczy brakuje, i buduje z nich silniki potoku.
//! Prawdziwa ścieżka audio należy do #661.

use broadcaster::google_adapters::{
    GeminiConfig, GeminiStt, GeminiTranslator, GeminiTts, GoogleCloudStt, GoogleCloudSttConfig,
    GoogleCloudTts, GoogleCloudTtsConfig, map_bcp47,
};
use broadcaster::online_adapters::{
    ApiKey, InworldTts, OnlineClientConfig, OpenRouterTranslator, SonioxStt, WorkersAiTranslator,
};
use broadcaster::pipeline::{Engines, Mode, Stt, Translator, Tts};
use serde::{Deserialize, Serialize};
use std::time::Duration;

/// Klucz sekretu Gemini API.
const GEMINI_KEY: &str = "gemini_api_key";
/// Klucz sekretu Google Cloud (STT/TTS).
const GOOGLE_CLOUD_KEY: &str = "google_cloud_api_key";
/// Klucz sekretu Soniox (STT).
const SONIOX_KEY: &str = "soniox_api_key";
/// Klucz sekretu OpenRouter (MT).
const OPENROUTER_KEY: &str = "openrouter_api_key";
/// Klucz sekretu Cloudflare Workers AI (MT).
const WORKERS_AI_KEY: &str = "workers_ai_api_key";
/// Klucz sekretu Inworld (TTS).
const INWORLD_KEY: &str = "inworld_api_key";

/// Języki obsługiwane przez transmisję (te same we wszystkich silnikach).
pub const SUPPORTED_LANGUAGES: &[&str] = &["fr", "it", "es", "pt", "de", "en", "pl"];

/// Adresy produkcyjne usług (używane, gdy [`Endpoints`] nie podaje innego).
const DEFAULT_GEMINI_URL: &str = "https://generativelanguage.googleapis.com";
const DEFAULT_GOOGLE_CLOUD_SPEECH_URL: &str = "https://europe-west4-speech.googleapis.com";
const DEFAULT_GOOGLE_CLOUD_TTS_URL: &str = "https://texttospeech.googleapis.com";
const DEFAULT_SONIOX_URL: &str = "https://api.soniox.com";
const DEFAULT_OPENROUTER_URL: &str = "https://openrouter.ai/api/v1";
const DEFAULT_WORKERS_AI_URL: &str = "https://api.cloudflare.com";
const DEFAULT_INWORLD_URL: &str = "https://api.inworld.ai";

/// Zestaw gotowych ustawień online: wszystko przez Gemini albo ręczny wybór etapów.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OnlinePreset {
    /// Jeden klucz Gemini dla STT, MT i TTS (wybór etapów jest wtedy ignorowany).
    #[default]
    Gemini,
    /// Każdy etap wybrany osobno.
    Custom,
}

/// Provider rozpoznawania mowy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SttProvider {
    #[default]
    Gemini,
    GoogleCloud,
    Soniox,
}

/// Provider tłumaczenia.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MtProvider {
    #[default]
    Gemini,
    OpenRouter,
    WorkersAi,
}

/// Provider syntezy mowy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TtsProvider {
    #[default]
    Gemini,
    GoogleCloud,
    Inworld,
}

/// Ustawienia trzech etapów trybu online.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnlineStages {
    /// Gotowy zestaw (Gemini) albo ręczny wybór etapów.
    #[serde(default)]
    pub preset: OnlinePreset,
    /// Provider rozpoznawania mowy (ignorowany przy presecie Gemini).
    #[serde(default)]
    pub stt: SttProvider,
    /// Provider tłumaczenia (ignorowany przy presecie Gemini).
    #[serde(default)]
    pub mt: MtProvider,
    /// Provider syntezy mowy (ignorowany przy presecie Gemini).
    #[serde(default)]
    pub tts: TtsProvider,
    /// Język źródłowy mszy.
    #[serde(default = "default_source_lang")]
    pub source_lang: String,
    /// Język docelowy transmisji.
    #[serde(default = "default_target_lang")]
    pub target_lang: String,
    /// Głos TTS; pusty = domyślny głos providera.
    #[serde(default)]
    pub voice: String,
    /// Identyfikator konta Cloudflare dla Workers AI.
    #[serde(default)]
    pub workers_ai_account_id: String,
}

/// Domyślny język źródłowy.
fn default_source_lang() -> String {
    "fr".to_string()
}

/// Domyślny język docelowy.
fn default_target_lang() -> String {
    "pl".to_string()
}

impl Default for OnlineStages {
    fn default() -> Self {
        Self {
            preset: OnlinePreset::Gemini,
            stt: SttProvider::Gemini,
            mt: MtProvider::Gemini,
            tts: TtsProvider::Gemini,
            source_lang: default_source_lang(),
            target_lang: default_target_lang(),
            voice: String::new(),
            workers_ai_account_id: String::new(),
        }
    }
}

/// Adresy bazowe usług; `None` = adres produkcyjny.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Endpoints {
    /// Gemini API (STT/MT/TTS).
    pub gemini: Option<String>,
    /// Google Cloud Speech-to-Text.
    pub google_cloud_speech: Option<String>,
    /// Google Cloud Text-to-Speech.
    pub google_cloud_tts: Option<String>,
    /// Soniox (STT).
    pub soniox: Option<String>,
    /// OpenRouter (MT).
    pub openrouter: Option<String>,
    /// Cloudflare Workers AI (MT).
    pub workers_ai: Option<String>,
    /// Inworld (TTS).
    pub inworld: Option<String>,
}

impl Endpoints {
    fn gemini_url(&self) -> String {
        endpoint(self.gemini.as_deref(), DEFAULT_GEMINI_URL)
    }

    fn google_cloud_speech_url(&self) -> String {
        endpoint(
            self.google_cloud_speech.as_deref(),
            DEFAULT_GOOGLE_CLOUD_SPEECH_URL,
        )
    }

    fn google_cloud_tts_url(&self) -> String {
        endpoint(
            self.google_cloud_tts.as_deref(),
            DEFAULT_GOOGLE_CLOUD_TTS_URL,
        )
    }

    fn soniox_url(&self) -> String {
        endpoint(self.soniox.as_deref(), DEFAULT_SONIOX_URL)
    }

    fn openrouter_url(&self) -> String {
        endpoint(self.openrouter.as_deref(), DEFAULT_OPENROUTER_URL)
    }

    fn workers_ai_url(&self) -> String {
        endpoint(self.workers_ai.as_deref(), DEFAULT_WORKERS_AI_URL)
    }

    fn inworld_url(&self) -> String {
        endpoint(self.inworld.as_deref(), DEFAULT_INWORLD_URL)
    }
}

/// Adres skonfigurowany (niepusty) albo produkcyjny.
fn endpoint(configured: Option<&str>, default: &str) -> String {
    configured
        .map(str::trim)
        .filter(|url| !url.is_empty())
        .unwrap_or(default)
        .to_string()
}

impl OnlineStages {
    /// Etap STT po uwzględnieniu presetu.
    fn effective_stt(&self) -> SttProvider {
        match self.preset {
            OnlinePreset::Gemini => SttProvider::Gemini,
            OnlinePreset::Custom => self.stt,
        }
    }

    /// Etap MT po uwzględnieniu presetu.
    fn effective_mt(&self) -> MtProvider {
        match self.preset {
            OnlinePreset::Gemini => MtProvider::Gemini,
            OnlinePreset::Custom => self.mt,
        }
    }

    /// Etap TTS po uwzględnieniu presetu.
    fn effective_tts(&self) -> TtsProvider {
        match self.preset {
            OnlinePreset::Gemini => TtsProvider::Gemini,
            OnlinePreset::Custom => self.tts,
        }
    }

    /// Problemy z językami: lista dozwolonych i różność źródła od celu.
    ///
    /// Komunikaty nie powtarzają wpisanej wartości — pole może dostać wklejony klucz API.
    fn language_problems(&self) -> Vec<String> {
        let mut problems = Vec::new();
        let source = self.source_lang.trim();
        let target = self.target_lang.trim();
        let allowed = SUPPORTED_LANGUAGES.join(", ");
        if !SUPPORTED_LANGUAGES.contains(&source) {
            problems.push(format!(
                "język źródłowy nieobsługiwany (dozwolone: {allowed})."
            ));
        }
        if !SUPPORTED_LANGUAGES.contains(&target) {
            problems.push(format!(
                "język docelowy nieobsługiwany (dozwolone: {allowed})."
            ));
        }
        if !source.is_empty() && source == target {
            problems.push("język docelowy musi różnić się od źródłowego.".to_string());
        }
        problems
    }

    /// Walidacja przed zapisem: tylko to, co groźne; niedokończony formularz zapisze się.
    pub fn validate_for_save(&self) -> Result<(), String> {
        let mut problems = self.language_problems();
        let account = self.workers_ai_account_id.trim();
        if !account.is_empty() && !is_account_id(account) {
            problems.push(account_problem());
        }
        if let Some(problem) = voice_format_problem(&self.voice) {
            problems.push(problem);
        }
        if problems.is_empty() {
            Ok(())
        } else {
            Err(problems.join(" "))
        }
    }
}

/// Klucz sekretu i nazwa usługi dla etapu STT.
fn stt_choice(provider: SttProvider) -> (&'static str, &'static str) {
    match provider {
        SttProvider::Gemini => (GEMINI_KEY, "Gemini"),
        SttProvider::GoogleCloud => (GOOGLE_CLOUD_KEY, "Google Cloud"),
        SttProvider::Soniox => (SONIOX_KEY, "Soniox"),
    }
}

/// Klucz sekretu i nazwa usługi dla etapu MT.
fn mt_choice(provider: MtProvider) -> (&'static str, &'static str) {
    match provider {
        MtProvider::Gemini => (GEMINI_KEY, "Gemini"),
        MtProvider::OpenRouter => (OPENROUTER_KEY, "OpenRouter"),
        MtProvider::WorkersAi => (WORKERS_AI_KEY, "Workers AI"),
    }
}

/// Klucz sekretu i nazwa usługi dla etapu TTS.
fn tts_choice(provider: TtsProvider) -> (&'static str, &'static str) {
    match provider {
        TtsProvider::Gemini => (GEMINI_KEY, "Gemini"),
        TtsProvider::GoogleCloud => (GOOGLE_CLOUD_KEY, "Google Cloud"),
        TtsProvider::Inworld => (INWORLD_KEY, "Inworld"),
    }
}

/// Wymagania trzech etapów: (klucz sekretu, usługa, nazwa etapu).
fn requirements(stages: &OnlineStages) -> [(&'static str, &'static str, &'static str); 3] {
    let (stt_key, stt_service) = stt_choice(stages.effective_stt());
    let (mt_key, mt_service) = mt_choice(stages.effective_mt());
    let (tts_key, tts_service) = tts_choice(stages.effective_tts());
    [
        (stt_key, stt_service, "rozpoznawanie mowy"),
        (mt_key, mt_service, "tłumaczenie"),
        (tts_key, tts_service, "synteza mowy"),
    ]
}

/// Klucze sekretów wymagane przez wybrane etapy (bez powtórzeń, kolejność etapów).
pub fn required_secret_keys(stages: &OnlineStages) -> Vec<&'static str> {
    let mut keys = Vec::new();
    for (key, _, _) in requirements(stages) {
        if !keys.contains(&key) {
            keys.push(key);
        }
    }
    keys
}

/// Maksymalna długość nazwy głosu TTS.
const VOICE_MAX_CHARS: usize = 80;

/// Czy identyfikator konta Cloudflare ma dokładnie 32 znaki hex (0-9, a-f).
fn is_account_id(value: &str) -> bool {
    value.len() == 32
        && value
            .chars()
            .all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c))
}

/// Czytelny problem z identyfikatorem konta Workers AI.
///
/// Komunikat nie powtarza wpisanej wartości: pole może dostać wklejony klucz API.
fn account_problem() -> String {
    "Workers AI: identyfikator konta to 32 znaki 0-9 i a-f (nie klucz API).".to_string()
}

/// Problem z formatem nazwy głosu (bez powtarzania wartości).
///
/// Pusty głos jest dozwolony; provider może go wymagać dopiero przy starcie.
fn voice_format_problem(voice: &str) -> Option<String> {
    let voice = voice.trim();
    if voice.is_empty() {
        return None;
    }
    let allowed = voice
        .chars()
        .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | ' '));
    if allowed && voice.chars().count() <= VOICE_MAX_CHARS {
        return None;
    }
    Some(format!(
        "Głos: dozwolone są litery, cyfry, myślnik, podkreślenie i spacja (maksymalnie {VOICE_MAX_CHARS} znaków)."
    ))
}

/// Sprawdza ustawienia przed startem: brakujące klucze, języki, konto Workers AI
/// i głos wymagany przez wybraną syntezę mowy.
pub fn validate(stages: &OnlineStages, has_secret: impl Fn(&str) -> bool) -> Result<(), String> {
    let mut problems = Vec::new();
    // Brakujące klucze grupujemy po usłudze, żeby jeden klucz nie powtarzał się dla etapów.
    let mut missing: Vec<(&'static str, Vec<&'static str>)> = Vec::new();
    for (key, service, stage) in requirements(stages) {
        if has_secret(key) {
            continue;
        }
        match missing.iter_mut().find(|(name, _)| *name == service) {
            Some((_, stages_list)) => {
                if !stages_list.contains(&stage) {
                    stages_list.push(stage);
                }
            }
            None => missing.push((service, vec![stage])),
        }
    }
    if !missing.is_empty() {
        let listed: Vec<String> = missing
            .iter()
            .map(|(service, stages_list)| format!("klucz {service} ({})", stages_list.join(", ")))
            .collect();
        problems.push(format!("Brakuje: {}.", listed.join("; ")));
    }
    problems.extend(stages.language_problems());
    if stages.effective_mt() == MtProvider::WorkersAi {
        let account = stages.workers_ai_account_id.trim();
        if account.is_empty() {
            problems
                .push("Workers AI: brak identyfikatora konta (32 znaki 0-9 i a-f).".to_string());
        } else if !is_account_id(account) {
            problems.push(account_problem());
        }
    }
    let voice = stages.voice.trim();
    match stages.effective_tts() {
        TtsProvider::Inworld if voice.is_empty() => {
            problems.push("Inworld: wpisz nazwę głosu.".to_string());
        }
        TtsProvider::GoogleCloud => {
            // Domyślny głos Cloud TTS jest polski; inny język docelowy wymaga własnego głosu.
            let target = stages.target_lang.trim();
            if voice.is_empty() {
                if target != "pl" {
                    problems.push(
                        "Google Cloud: wpisz nazwę głosu dla wybranego języka docelowego."
                            .to_string(),
                    );
                }
            } else if SUPPORTED_LANGUAGES.contains(&target)
                && !voice.starts_with(&map_bcp47(target))
            {
                problems.push(format!(
                    "Google Cloud: głos nie pasuje do języka docelowego ({}).",
                    map_bcp47(target)
                ));
            }
        }
        _ => {}
    }
    if problems.is_empty() {
        Ok(())
    } else {
        Err(problems.join(" "))
    }
}

/// Konfiguracja klienta chmurowego silnika z domyślnymi limitami.
fn online_config(base_url: String, api_key: ApiKey) -> OnlineClientConfig {
    OnlineClientConfig {
        base_url,
        api_key,
        model: String::new(),
        timeout: Duration::from_secs(10),
        max_retries: 2,
    }
}

/// Buduje silniki trybu online z sekretów i adresów usług.
pub fn build_engines(
    stages: &OnlineStages,
    secret: impl Fn(&str) -> Option<String>,
    endpoints: &Endpoints,
) -> Result<Engines, String> {
    validate(stages, |key| {
        secret(key).is_some_and(|value| !value.trim().is_empty())
    })?;
    let key = |name: &str| ApiKey::new(secret(name).unwrap_or_default());

    let stt: Box<dyn Stt + Send> = match stages.effective_stt() {
        SttProvider::Gemini => {
            let mut config = GeminiConfig::stt(key(GEMINI_KEY));
            config.base_url = endpoints.gemini_url();
            Box::new(GeminiStt::new(config))
        }
        SttProvider::GoogleCloud => {
            let mut config = GoogleCloudSttConfig::with_key(key(GOOGLE_CLOUD_KEY));
            config.base_url = endpoints.google_cloud_speech_url();
            Box::new(GoogleCloudStt::new(config))
        }
        SttProvider::Soniox => Box::new(SonioxStt::new(online_config(
            endpoints.soniox_url(),
            key(SONIOX_KEY),
        ))),
    };

    let translator: Box<dyn Translator + Send> = match stages.effective_mt() {
        MtProvider::Gemini => {
            let mut config = GeminiConfig::mt(key(GEMINI_KEY));
            config.base_url = endpoints.gemini_url();
            Box::new(GeminiTranslator::new(config))
        }
        MtProvider::OpenRouter => Box::new(OpenRouterTranslator::new(online_config(
            endpoints.openrouter_url(),
            key(OPENROUTER_KEY),
        ))),
        MtProvider::WorkersAi => Box::new(WorkersAiTranslator::new(
            online_config(endpoints.workers_ai_url(), key(WORKERS_AI_KEY)),
            stages.workers_ai_account_id.trim(),
        )),
    };

    let voice = stages.voice.trim();
    let tts: Box<dyn Tts + Send> = match stages.effective_tts() {
        TtsProvider::Gemini => {
            let mut config = GeminiConfig::tts(key(GEMINI_KEY));
            config.base_url = endpoints.gemini_url();
            if !voice.is_empty() {
                config.voice_name = voice.to_string();
            }
            Box::new(GeminiTts::new(config))
        }
        TtsProvider::GoogleCloud => {
            let mut config = GoogleCloudTtsConfig::with_key(key(GOOGLE_CLOUD_KEY));
            config.base_url = endpoints.google_cloud_tts_url();
            if !voice.is_empty() {
                config.voice_name = voice.to_string();
            }
            Box::new(GoogleCloudTts::new(config))
        }
        TtsProvider::Inworld => Box::new(InworldTts::new(
            online_config(endpoints.inworld_url(), key(INWORLD_KEY)),
            voice,
        )),
    };

    Ok(Engines {
        mode: Mode::Online,
        stt,
        translator,
        tts,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use broadcaster::chunking::SAMPLE_RATE;
    use broadcaster::google_adapters::base64_encode;
    use broadcaster::wav::{Mono, encode_pcm16_mono};
    use std::collections::BTreeMap;
    use std::io::{ErrorKind, Read, Write};
    use std::net::{SocketAddr, TcpListener, TcpStream};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::thread::{self, JoinHandle};
    use std::time::Duration;

    const SECRET: &str = "gemini-tajny-klucz-667";
    /// Poprawny identyfikator konta Cloudflare: 32 znaki hex.
    const ACCOUNT_ID: &str = "0123456789abcdef0123456789abcdef";

    /// Magazyn sekretów w pamięci (bez systemowego pęku kluczy).
    struct MemorySecrets(BTreeMap<&'static str, &'static str>);

    impl MemorySecrets {
        fn all() -> Self {
            Self(BTreeMap::from([
                (GEMINI_KEY, SECRET),
                (GOOGLE_CLOUD_KEY, "google-cloud-klucz"),
                (SONIOX_KEY, "soniox-klucz"),
                (OPENROUTER_KEY, "openrouter-klucz"),
                (WORKERS_AI_KEY, "workers-ai-klucz"),
                (INWORLD_KEY, "inworld-klucz"),
            ]))
        }

        fn get(&self, key: &str) -> Option<String> {
            self.0.get(key).map(|value| (*value).to_string())
        }
    }

    #[test]
    fn serde_uses_snake_case_and_fills_missing_fields() {
        let stages: OnlineStages =
            serde_json::from_str(r#"{"preset":"custom","stt":"google_cloud"}"#)
                .expect("częściowy JSON ustawień online");
        assert_eq!(stages.preset, OnlinePreset::Custom);
        assert_eq!(stages.stt, SttProvider::GoogleCloud);
        assert_eq!(stages.mt, MtProvider::Gemini);
        assert_eq!(stages.tts, TtsProvider::Gemini);
        assert_eq!(stages.source_lang, "fr");
        assert_eq!(stages.target_lang, "pl");
        assert_eq!(stages.voice, "");
        assert_eq!(stages.workers_ai_account_id, "");

        let json = serde_json::to_value(OnlineStages::default()).expect("JSON");
        assert_eq!(json["preset"], "gemini");
        assert_eq!(json["stt"], "gemini");
        assert_eq!(json["source_lang"], "fr");
        assert_eq!(json["target_lang"], "pl");
    }

    #[test]
    fn preset_gemini_uses_gemini_for_all_stages() {
        let stages = OnlineStages {
            stt: SttProvider::Soniox,
            mt: MtProvider::OpenRouter,
            tts: TtsProvider::Inworld,
            ..OnlineStages::default()
        };
        assert_eq!(required_secret_keys(&stages), vec![GEMINI_KEY]);
        assert!(
            validate(&stages, |key| key == GEMINI_KEY).is_ok(),
            "preset Gemini potrzebuje tylko klucza Gemini"
        );
        let error = validate(&stages, |_| false).expect_err("brak klucza Gemini");
        assert!(error.contains("klucz Gemini"), "{error}");
        for text in ["Soniox", "OpenRouter", "Inworld"] {
            assert!(!error.contains(text), "{text} w błędzie presetu: {error}");
        }
    }

    #[test]
    fn required_keys_are_unique_and_allowed() {
        let stt = [
            SttProvider::Gemini,
            SttProvider::GoogleCloud,
            SttProvider::Soniox,
        ];
        let mt = [
            MtProvider::Gemini,
            MtProvider::OpenRouter,
            MtProvider::WorkersAi,
        ];
        let tts = [
            TtsProvider::Gemini,
            TtsProvider::GoogleCloud,
            TtsProvider::Inworld,
        ];
        for stt in stt {
            for mt in mt {
                for tts in tts {
                    let stages = OnlineStages {
                        preset: OnlinePreset::Custom,
                        stt,
                        mt,
                        tts,
                        ..OnlineStages::default()
                    };
                    let keys = required_secret_keys(&stages);
                    assert!(!keys.is_empty(), "{stt:?} {mt:?} {tts:?}");
                    let mut unique = keys.clone();
                    unique.sort_unstable();
                    unique.dedup();
                    assert_eq!(unique.len(), keys.len(), "powtórzone klucze: {keys:?}");
                    for key in keys {
                        assert!(
                            crate::ALLOWED_SECRET_KEYS.contains(&key),
                            "klucz spoza listy: {key}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn missing_keys_are_listed_per_stage_and_service() {
        let stages = OnlineStages {
            preset: OnlinePreset::Custom,
            stt: SttProvider::Soniox,
            mt: MtProvider::WorkersAi,
            tts: TtsProvider::Inworld,
            voice: "Ana".to_string(),
            workers_ai_account_id: ACCOUNT_ID.to_string(),
            ..OnlineStages::default()
        };
        let error = validate(&stages, |_| false).expect_err("wszystkie klucze brakują");
        assert!(error.starts_with("Brakuje:"), "{error}");
        assert!(
            error.contains("klucz Soniox (rozpoznawanie mowy)"),
            "{error}"
        );
        assert!(error.contains("klucz Workers AI (tłumaczenie)"), "{error}");
        assert!(error.contains("klucz Inworld (synteza mowy)"), "{error}");
    }

    #[test]
    fn one_key_shared_by_two_stages_is_named_once_with_both_stages() {
        let stages = OnlineStages {
            preset: OnlinePreset::Custom,
            stt: SttProvider::Gemini,
            mt: MtProvider::Gemini,
            tts: TtsProvider::GoogleCloud,
            ..OnlineStages::default()
        };
        let error = validate(&stages, |_| false).expect_err("brak kluczy");
        assert!(
            error.contains("klucz Gemini (rozpoznawanie mowy, tłumaczenie)"),
            "{error}"
        );
        assert!(
            error.contains("klucz Google Cloud (synteza mowy)"),
            "{error}"
        );
        assert_eq!(error.matches("klucz Gemini").count(), 1, "{error}");
    }

    #[test]
    fn validate_checks_languages_and_workers_account_id() {
        let unsupported_source = OnlineStages {
            source_lang: "xx".to_string(),
            ..OnlineStages::default()
        };
        let error = validate(&unsupported_source, |_| true).expect_err("język spoza listy");
        assert!(error.contains("język źródłowy"), "{error}");

        let unsupported_target = OnlineStages {
            target_lang: "klingon".to_string(),
            ..OnlineStages::default()
        };
        let error = validate(&unsupported_target, |_| true).expect_err("język docelowy");
        assert!(error.contains("język docelowy"), "{error}");

        let same = OnlineStages {
            source_lang: "pl".to_string(),
            target_lang: "pl".to_string(),
            ..OnlineStages::default()
        };
        let error = validate(&same, |_| true).expect_err("ten sam język");
        assert!(error.contains("różnić się"), "{error}");

        let workers = OnlineStages {
            preset: OnlinePreset::Custom,
            mt: MtProvider::WorkersAi,
            ..OnlineStages::default()
        };
        let error = validate(&workers, |_| true).expect_err("brak konta");
        assert!(error.contains("brak identyfikatora konta"), "{error}");

        let bad_account = OnlineStages {
            workers_ai_account_id: "konto-z-myslnikiem".to_string(),
            ..workers.clone()
        };
        let error = validate(&bad_account, |_| true).expect_err("zły identyfikator");
        assert!(error.contains("32 znaki"), "{error}");

        let good_account = OnlineStages {
            workers_ai_account_id: ACCOUNT_ID.to_string(),
            ..workers
        };
        assert!(validate(&good_account, |_| true).is_ok());
    }

    #[test]
    fn unfinished_form_stays_savable() {
        // Workers AI bez wpisanego konta i bez kluczy: formularz w trakcie wypełniania.
        let unfinished = OnlineStages {
            preset: OnlinePreset::Custom,
            mt: MtProvider::WorkersAi,
            ..OnlineStages::default()
        };
        assert!(unfinished.validate_for_save().is_ok());
        assert!(validate(&unfinished, |_| false).is_err());

        let bad_account = OnlineStages {
            workers_ai_account_id: "zły identyfikator!".to_string(),
            ..unfinished
        };
        let error = bad_account
            .validate_for_save()
            .expect_err("znaki spoza listy");
        assert!(error.contains("32 znaki"), "{error}");

        let bad_language = OnlineStages {
            source_lang: "xx".to_string(),
            ..OnlineStages::default()
        };
        assert!(bad_language.validate_for_save().is_err());
    }

    #[test]
    fn account_id_is_exactly_32_hex_characters() {
        assert!(is_account_id(ACCOUNT_ID));
        assert!(!is_account_id("konto123"));
        assert!(!is_account_id(&ACCOUNT_ID[..31]));
        assert!(!is_account_id(&format!("{ACCOUNT_ID}0")));
        assert!(!is_account_id("0123456789abcdeg0123456789abcdef"));
        assert!(!is_account_id(""));
    }

    #[test]
    fn account_problem_names_the_format_without_the_value() {
        assert_eq!(
            account_problem(),
            "Workers AI: identyfikator konta to 32 znaki 0-9 i a-f (nie klucz API)."
        );
    }

    #[test]
    fn api_key_pasted_as_account_is_refused_on_save_and_absent_from_the_message() {
        let key = "sk-live-0123456789abcdef0123456789abcdef";
        let stages = OnlineStages {
            preset: OnlinePreset::Custom,
            mt: MtProvider::WorkersAi,
            workers_ai_account_id: key.to_string(),
            ..OnlineStages::default()
        };
        for error in [
            stages.validate_for_save().expect_err("klucz zamiast konta"),
            validate(&stages, |_| true).expect_err("klucz zamiast konta"),
        ] {
            assert!(error.contains("32 znaki"), "{error}");
            assert!(!error.contains(key), "klucz w komunikacie: {error}");
        }
    }

    #[test]
    fn language_problems_do_not_quote_the_entered_value() {
        let stages = OnlineStages {
            source_lang: "tajny-klucz".to_string(),
            ..OnlineStages::default()
        };
        let error = validate(&stages, |_| true).expect_err("język spoza listy");
        assert!(error.contains("język źródłowy"), "{error}");
        assert!(!error.contains("tajny-klucz"), "{error}");

        let google = OnlineStages {
            preset: OnlinePreset::Custom,
            tts: TtsProvider::GoogleCloud,
            target_lang: "tajny-klucz".to_string(),
            voice: "pl-PL-Wavenet-A".to_string(),
            ..OnlineStages::default()
        };
        let error = validate(&google, |_| true).expect_err("język docelowy spoza listy");
        assert!(!error.contains("tajny-klucz"), "{error}");
    }

    #[test]
    fn inworld_requires_a_voice_to_start_but_not_to_save() {
        let stages = OnlineStages {
            preset: OnlinePreset::Custom,
            tts: TtsProvider::Inworld,
            ..OnlineStages::default()
        };
        let error = validate(&stages, |_| true).expect_err("brak głosu Inworld");
        assert!(error.contains("Inworld: wpisz nazwę głosu."), "{error}");
        assert!(
            stages.validate_for_save().is_ok(),
            "zapis bez głosu jest dozwolony"
        );

        let with_voice = OnlineStages {
            voice: "Ana".to_string(),
            ..stages
        };
        assert!(validate(&with_voice, |_| true).is_ok());
    }

    #[test]
    fn google_cloud_voice_defaults_to_polish_and_must_match_the_target_language() {
        let polish = OnlineStages {
            preset: OnlinePreset::Custom,
            tts: TtsProvider::GoogleCloud,
            target_lang: "pl".to_string(),
            ..OnlineStages::default()
        };
        assert!(
            validate(&polish, |_| true).is_ok(),
            "domyślny głos jest polski"
        );

        let french = OnlineStages {
            source_lang: "it".to_string(),
            target_lang: "fr".to_string(),
            ..polish
        };
        let error = validate(&french, |_| true).expect_err("brak głosu dla francuskiego");
        assert!(
            error.contains("Google Cloud: wpisz nazwę głosu dla wybranego języka docelowego."),
            "{error}"
        );

        let wrong_voice = OnlineStages {
            voice: "pl-PL-Wavenet-A".to_string(),
            ..french.clone()
        };
        let error = validate(&wrong_voice, |_| true).expect_err("głos nie pasuje do języka");
        assert!(error.contains("nie pasuje"), "{error}");
        assert!(!error.contains("pl-PL-Wavenet-A"), "{error}");

        let right_voice = OnlineStages {
            voice: "fr-FR-Wavenet-A".to_string(),
            ..french
        };
        assert!(validate(&right_voice, |_| true).is_ok());
    }

    #[test]
    fn voice_field_refuses_invalid_values_on_save_without_quoting_them() {
        let too_long = "a".repeat(81);
        for bad in ["zły głos!", "głos/1", too_long.as_str()] {
            let stages = OnlineStages {
                voice: bad.to_string(),
                ..OnlineStages::default()
            };
            let error = stages.validate_for_save().expect_err("zły głos");
            assert!(!error.contains(bad), "głos w komunikacie: {error}");
            assert!(error.contains("Głos"), "{error}");
        }
        for good in ["", "pl-PL-Wavenet-A", "Ana", "Kore", "voice_1 2"] {
            let stages = OnlineStages {
                voice: good.to_string(),
                ..OnlineStages::default()
            };
            assert!(stages.validate_for_save().is_ok(), "{good}");
        }
    }

    #[test]
    fn every_provider_combination_builds() {
        let secrets = MemorySecrets::all();
        let stt = [
            SttProvider::Gemini,
            SttProvider::GoogleCloud,
            SttProvider::Soniox,
        ];
        let mt = [
            MtProvider::Gemini,
            MtProvider::OpenRouter,
            MtProvider::WorkersAi,
        ];
        let tts = [
            TtsProvider::Gemini,
            TtsProvider::GoogleCloud,
            TtsProvider::Inworld,
        ];
        for stt in stt {
            for mt in mt {
                for tts in tts {
                    let stages = OnlineStages {
                        preset: OnlinePreset::Custom,
                        stt,
                        mt,
                        tts,
                        // Inworld nie ma domyślnego głosu; Google Cloud domyślnie mówi po polsku.
                        voice: if tts == TtsProvider::Inworld {
                            "Ana".to_string()
                        } else {
                            String::new()
                        },
                        workers_ai_account_id: ACCOUNT_ID.to_string(),
                        ..OnlineStages::default()
                    };
                    let engines =
                        build_engines(&stages, |key| secrets.get(key), &Endpoints::default())
                            .unwrap_or_else(|error| panic!("{stt:?} {mt:?} {tts:?}: {error}"));
                    assert_eq!(engines.mode, Mode::Online);
                }
            }
        }
    }

    #[test]
    fn build_engines_without_secret_fails_with_the_validation_message() {
        let error = build_engines(&OnlineStages::default(), |_| None, &Endpoints::default())
            .err()
            .expect("brak klucza");
        assert!(error.contains("klucz Gemini"), "{error}");
    }

    // -----------------------------------------------------------------------
    // Atrapa serwera HTTP (wzór z apps/broadcaster/tests/google_adapters.rs)
    // -----------------------------------------------------------------------

    type RecordedRequests = Arc<Mutex<Vec<(String, Vec<u8>)>>>;

    /// Lokalny serwer HTTP: stała odpowiedź na każde połączenie + zapis żądań.
    struct MockServer {
        addr: SocketAddr,
        requests: RecordedRequests,
        stop: Arc<AtomicBool>,
        handle: Option<JoinHandle<()>>,
    }

    impl MockServer {
        fn start(responses: Vec<String>) -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
            listener.set_nonblocking(true).expect("tryb nieblokujący");
            let addr = listener.local_addr().expect("adres");
            let requests: RecordedRequests = Arc::new(Mutex::new(Vec::new()));
            let stop = Arc::new(AtomicBool::new(false));
            let handle = thread::spawn({
                let requests = Arc::clone(&requests);
                let stop = Arc::clone(&stop);
                move || {
                    let mut index = 0;
                    while !stop.load(Ordering::SeqCst) {
                        match listener.accept() {
                            Ok((mut stream, _)) => {
                                // Windows Winsock: gniazdo z nasłuchu dziedziczy
                                // tryb nieblokujący, a odczyt ma być blokujący.
                                stream.set_nonblocking(false).expect("tryb blokujący");
                                let request = read_request(&mut stream);
                                requests.lock().unwrap().push(request);
                                if let Some(body) = responses.get(index) {
                                    index += 1;
                                    write_response(&mut stream, body);
                                } else {
                                    while !stop.load(Ordering::SeqCst) {
                                        thread::sleep(Duration::from_millis(5));
                                    }
                                }
                            }
                            Err(error) if error.kind() == ErrorKind::WouldBlock => {
                                thread::sleep(Duration::from_millis(1));
                            }
                            Err(_) => break,
                        }
                    }
                }
            });
            Self {
                addr,
                requests,
                stop,
                handle: Some(handle),
            }
        }

        fn url(&self) -> String {
            format!("http://{}", self.addr)
        }

        fn requests(&self) -> Vec<(String, Vec<u8>)> {
            self.requests.lock().unwrap().clone()
        }
    }

    impl Drop for MockServer {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
            if let Some(handle) = self.handle.take() {
                let _ = handle.join();
            }
        }
    }

    /// Czyta nagłówki żądania i ciało wskazane przez `Content-Length`.
    fn read_request(stream: &mut TcpStream) -> (String, Vec<u8>) {
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .expect("limit czasu");
        let mut headers = Vec::new();
        let mut byte = [0u8; 1];
        while !headers.ends_with(b"\r\n\r\n") {
            let n = stream.read(&mut byte).expect("nagłówki żądania");
            assert!(n > 0, "połączenie zamknięte przed nagłówkami");
            headers.push(byte[0]);
        }
        let text = String::from_utf8_lossy(&headers).into_owned();
        let length: usize = text
            .lines()
            .find_map(|line| {
                let (name, value) = line.split_once(':')?;
                name.eq_ignore_ascii_case("content-length")
                    .then(|| value.trim().parse().ok())?
            })
            .unwrap_or(0);
        let mut body = vec![0u8; length];
        if length > 0 {
            stream.read_exact(&mut body).expect("ciało żądania");
        }
        (text, body)
    }

    fn write_response(stream: &mut TcpStream, body: &str) {
        let head = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        stream
            .write_all(head.as_bytes())
            .expect("nagłówki odpowiedzi");
        stream.write_all(body.as_bytes()).expect("ciało odpowiedzi");
        stream.flush().expect("flush odpowiedzi");
    }

    /// Odpowiedź Gemini z tekstem `text`.
    fn gemini_text(text: &str) -> String {
        serde_json::json!({
            "candidates": [{ "content": { "parts": [{ "text": text }] } }],
        })
        .to_string()
    }

    /// Odpowiedź Gemini TTS z krótkim WAV 16 kHz.
    fn gemini_audio() -> String {
        let wav = encode_pcm16_mono(&Mono {
            sample_rate: SAMPLE_RATE,
            samples: vec![0.1; 320],
        });
        serde_json::json!({
            "candidates": [{ "content": { "parts": [{ "inlineData": {
                "data": base64_encode(&wav),
            }}]}}],
        })
        .to_string()
    }

    #[test]
    fn built_engines_send_stt_mt_tts_to_the_mock_with_the_key_header() {
        let server = MockServer::start(vec![
            gemini_text("Bonjour"),
            gemini_text("Dzień dobry"),
            gemini_audio(),
        ]);
        let secrets = MemorySecrets::all();
        let endpoints = Endpoints {
            gemini: Some(server.url()),
            ..Endpoints::default()
        };
        let stages = OnlineStages::default();
        let mut engines =
            build_engines(&stages, |key| secrets.get(key), &endpoints).expect("silniki");

        let source = stages.source_lang.clone();
        let target = stages.target_lang.clone();
        assert_eq!(
            engines.stt.transcribe(&[0.1; 160], &source).expect("STT"),
            "Bonjour"
        );
        assert_eq!(
            engines
                .translator
                .translate("Bonjour", &source, &target)
                .expect("MT"),
            "Dzień dobry"
        );
        let audio = engines.tts.synthesize("Dzień dobry", &target).expect("TTS");
        assert!(!audio.is_empty());

        let requests = server.requests();
        assert_eq!(requests.len(), 3, "STT, MT i TTS po jednym żądaniu");
        for (headers, _) in &requests {
            let lower = headers.to_ascii_lowercase();
            assert!(
                lower.contains(&format!("x-goog-api-key: {SECRET}")),
                "brak nagłówka klucza API: {headers}"
            );
            let request_line = headers.lines().next().unwrap_or_default();
            assert!(
                !request_line.contains(SECRET),
                "klucz w ścieżce URL: {request_line}"
            );
        }
    }
}
