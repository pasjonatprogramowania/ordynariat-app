//! Etapy trybu online nadawcy: osobny provider STT, MT i TTS (#667, ADR-0110).
//!
//! Ustawienia nie zawierają kluczy API — te mieszkają w magazynie sekretów.
//! Moduł mówi, których kluczy brakuje, i buduje z nich silniki potoku.
//! Ścieżkę audio prowadzi `broadcast.rs`.

use broadcaster::fixed_texts::FixedTextsTranslator;
use broadcaster::gemini_live::{GeminiLiveConfig, GeminiLiveStt, StreamingStt};
use broadcaster::gemini_translate::{GeminiLiveTranslator, GeminiTranslateConfig, LiveTranslator};
use broadcaster::google_adapters::{
    GEMINI_TTS_VOICE, GeminiConfig, GeminiStt, GeminiTranslator, GeminiTts, GoogleCloudStt,
    GoogleCloudSttConfig, GoogleCloudTts, GoogleCloudTtsConfig, map_bcp47,
};
use broadcaster::live::{StreamingFactory, TranslatorFactory};
use broadcaster::online_adapters::{
    ApiKey, InworldTts, OnlineClientConfig, OpenRouterTranslator, SonioxStt, WorkersAiTranslator,
};
use broadcaster::openrouter_adapters::{OpenRouterStt, OpenRouterTts};
use broadcaster::openrouter_speech::{OpenRouterSpeechConfig, OpenRouterSpeechTranslator};
use broadcaster::pipeline::{Engines, Mode, Stt, Translator, Tts};
use serde::{Deserialize, Serialize};
use std::time::Duration;

/// Klucz sekretu Gemini API.
const GEMINI_KEY: &str = "gemini_api_key";
/// Klucz sekretu Google Cloud (STT/TTS).
const GOOGLE_CLOUD_KEY: &str = "google_cloud_api_key";
/// Klucz sekretu Soniox (STT).
const SONIOX_KEY: &str = "soniox_api_key";
/// Klucz sekretu OpenRouter (cały tor albo samo MT).
const OPENROUTER_KEY: &str = "openrouter_api_key";
/// Klucz sekretu Cloudflare Workers AI (MT).
const WORKERS_AI_KEY: &str = "workers_ai_api_key";
/// Klucz sekretu Inworld (TTS).
const INWORLD_KEY: &str = "inworld_api_key";

/// Języki obsługiwane przez transmisję (te same we wszystkich silnikach).
pub const SUPPORTED_LANGUAGES: &[&str] = &["fr", "it", "es", "pt", "de", "en", "pl"];

/// Gotowe głosy Gemini TTS; pusty wybór = domyślny głos modelu.
pub const GEMINI_VOICES: &[&str] = &[
    "Zephyr",
    "Puck",
    "Charon",
    "Kore",
    "Fenrir",
    "Leda",
    "Orus",
    "Aoede",
    "Callirrhoe",
    "Autonoe",
    "Enceladus",
    "Iapetus",
    "Umbriel",
    "Algieba",
    "Despina",
    "Erinome",
    "Algenib",
    "Rasalgethi",
    "Laomedeia",
    "Achernar",
    "Alnilam",
    "Schedar",
    "Gacrux",
    "Pulcherrima",
    "Achird",
    "Zubenelgenubi",
    "Vindemiatrix",
    "Sadachbia",
    "Sadaltager",
    "Sulafat",
];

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
    /// Trzy modele przez OpenRouter, jak w trybie lokalnym (ADR-0139, ADR-0164); domyślne
    /// dla nowych instalacji.
    #[serde(rename = "openrouter")]
    OpenRouter,
    /// Mowa na mowę przez OpenRouter (ADR-0129); tylko z wyboru nadawcy.
    #[serde(rename = "openrouter_speech")]
    OpenRouterSpeech,
    /// Jeden klucz Gemini dla STT, MT i TTS (wybór etapów jest wtedy ignorowany).
    #[default]
    Gemini,
    /// Każdy etap wybrany osobno.
    Custom,
    /// Mowa na mowę jednym modelem Gemini (ADR-0124); drożej, więc tylko z wyboru nadawcy.
    SpeechToSpeech,
}

/// Provider rozpoznawania mowy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SttProvider {
    #[default]
    Gemini,
    GoogleCloud,
    Soniox,
    /// Tylko w zestawie [`OnlinePreset::OpenRouter`]: okno nie pokazuje go we własnym wyborze.
    OpenRouter,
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
    /// Tylko w zestawie [`OnlinePreset::OpenRouter`]; głos wybrał właściciel (ADR-0139).
    OpenRouter,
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
    /// Głosy TTS per provider; pusty = domyślny głos providera.
    #[serde(default)]
    pub voices: OnlineVoices,
    /// Identyfikator konta Cloudflare dla Workers AI.
    #[serde(default)]
    pub workers_ai_account_id: String,
}

/// Głosy syntezy mowy: każdy provider dostaje tylko swój.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnlineVoices {
    /// Głos Gemini (jedna z [`GEMINI_VOICES`]).
    #[serde(default)]
    pub gemini: String,
    /// Głos Google Cloud (np. `pl-PL-Wavenet-A`).
    #[serde(default)]
    pub google_cloud: String,
    /// Głos Inworld.
    #[serde(default)]
    pub inworld: String,
}

impl OnlineVoices {
    /// Głos wskazanego providera syntezy; OpenRouter ma stały.
    fn for_tts(&self, provider: TtsProvider) -> &str {
        match provider {
            TtsProvider::OpenRouter => "",
            TtsProvider::Gemini => &self.gemini,
            TtsProvider::GoogleCloud => &self.google_cloud,
            TtsProvider::Inworld => &self.inworld,
        }
    }

    /// Miejsca na głosy, które wpisuje nadawca.
    fn each_mut(&mut self) -> [(TtsProvider, &mut String); 3] {
        [
            (TtsProvider::Gemini, &mut self.gemini),
            (TtsProvider::GoogleCloud, &mut self.google_cloud),
            (TtsProvider::Inworld, &mut self.inworld),
        ]
    }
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
            // Zapisane i stare ustawienia zostają przy Gemini (ADR-0129).
            preset: OnlinePreset::Gemini,
            stt: SttProvider::Gemini,
            mt: MtProvider::Gemini,
            tts: TtsProvider::Gemini,
            source_lang: default_source_lang(),
            target_lang: default_target_lang(),
            voices: OnlineVoices::default(),
            workers_ai_account_id: String::new(),
        }
    }
}

impl OnlineStages {
    /// Domyślne etapy nowej instalacji: trzy modele przez OpenRouter (ADR-0139).
    pub fn new_install() -> Self {
        Self {
            preset: OnlinePreset::OpenRouter,
            ..Self::default()
        }
    }
}

/// Adresy bazowe usług; `None` = adres produkcyjny.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Endpoints {
    /// Gemini API (STT/MT/TTS).
    pub gemini: Option<String>,
    /// Gemini Live (WebSocket); tylko testy podają własny adres.
    pub gemini_live: Option<String>,
    /// Google Cloud Speech-to-Text.
    pub google_cloud_speech: Option<String>,
    /// Google Cloud Text-to-Speech.
    pub google_cloud_tts: Option<String>,
    /// Soniox (STT).
    pub soniox: Option<String>,
    /// OpenRouter (STT/MT/TTS).
    pub openrouter: Option<String>,
    /// OpenRouter Realtime (mowa na mowę); tylko testy podają własny adres.
    pub openrouter_speech: Option<String>,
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
            OnlinePreset::Gemini
            | OnlinePreset::SpeechToSpeech
            | OnlinePreset::OpenRouterSpeech => SttProvider::Gemini,
            OnlinePreset::OpenRouter => SttProvider::OpenRouter,
            OnlinePreset::Custom => self.stt,
        }
    }

    /// Etap MT po uwzględnieniu presetu.
    fn effective_mt(&self) -> MtProvider {
        match self.preset {
            OnlinePreset::Gemini
            | OnlinePreset::SpeechToSpeech
            | OnlinePreset::OpenRouterSpeech => MtProvider::Gemini,
            OnlinePreset::OpenRouter => MtProvider::OpenRouter,
            OnlinePreset::Custom => self.mt,
        }
    }

    /// Etap TTS po uwzględnieniu presetu.
    fn effective_tts(&self) -> TtsProvider {
        match self.preset {
            OnlinePreset::Gemini
            | OnlinePreset::SpeechToSpeech
            | OnlinePreset::OpenRouterSpeech => TtsProvider::Gemini,
            OnlinePreset::OpenRouter => TtsProvider::OpenRouter,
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

    /// Przygotowuje ustawienia do zapisu: użyte pola waliduje, nieużywane czyści.
    ///
    /// Pole nieużywane przez efektywny wybór i tryb (np. głos Google Cloud przy
    /// syntezie Gemini) nie blokuje zapisu: wartość, która nie przechodzi walidacji,
    /// jest usuwana (może to być wklejony klucz API), a reszta się zapisuje.
    /// Języki poza trybem online: obsługiwany kod zostaje, inny wraca do domyślnego.
    pub fn prepare_for_save(&self, online: bool) -> Result<OnlineStages, String> {
        let mut settings = self.clone();
        let mut problems = Vec::new();
        if online {
            problems.extend(settings.language_problems());
            settings.source_lang = settings.source_lang.trim().to_string();
            settings.target_lang = settings.target_lang.trim().to_string();
        } else {
            settings.source_lang = keep_or_default(&settings.source_lang, default_source_lang());
            settings.target_lang = keep_or_default(&settings.target_lang, default_target_lang());
        }

        let account = settings.workers_ai_account_id.trim().to_string();
        if online && settings.effective_mt() == MtProvider::WorkersAi {
            if !account.is_empty() && !is_account_id(&account) {
                problems.push(account_problem());
            }
            settings.workers_ai_account_id = account;
        } else if is_account_id(&account) {
            settings.workers_ai_account_id = account;
        } else {
            settings.workers_ai_account_id.clear();
        }

        let voice_tts =
            (settings.preset != OnlinePreset::OpenRouterSpeech).then(|| settings.effective_tts());
        for (provider, saved) in settings.voices.each_mut() {
            let voice = saved.trim().to_string();
            let problem = voice_problem(provider, &voice);
            if online && Some(provider) == voice_tts {
                if let Some(problem) = problem {
                    problems.push(problem);
                }
                *saved = voice;
            } else if problem.is_some() {
                saved.clear();
            } else {
                *saved = voice;
            }
        }

        if problems.is_empty() {
            Ok(settings)
        } else {
            Err(problems.join(" "))
        }
    }

    /// Głosy i konto równe zapisanemu sekretowi: pole w użyciu blokuje zapis, nieużywane
    /// jest czyszczone po cichu, bo plik ustawień nie może zawierać klucza. `online` mówi,
    /// czy tryb używa etapów online. Komunikat nie powtarza wartości.
    pub fn without_stored_secrets(
        &self,
        online: bool,
        is_secret: impl Fn(&str) -> bool,
    ) -> Result<OnlineStages, String> {
        let mut settings = self.clone();
        let voice_tts =
            (settings.preset != OnlinePreset::OpenRouterSpeech).then(|| settings.effective_tts());
        for (provider, saved) in settings.voices.each_mut() {
            let voice = saved.trim();
            if voice.is_empty() || !is_secret(voice) {
                continue;
            }
            if online && Some(provider) == voice_tts {
                return Err(VOICE_IS_SECRET.to_string());
            }
            saved.clear();
        }
        let account = settings.workers_ai_account_id.trim();
        if !account.is_empty() && is_secret(account) {
            if online && settings.effective_mt() == MtProvider::WorkersAi {
                return Err(ACCOUNT_IS_SECRET.to_string());
            }
            settings.workers_ai_account_id.clear();
        }
        Ok(settings)
    }
}

/// Obsługiwany kod języka zostaje, inny wraca do domyślnego (tryby bez tłumaczenia online).
fn keep_or_default(value: &str, default: String) -> String {
    let value = value.trim();
    if SUPPORTED_LANGUAGES.contains(&value) {
        value.to_string()
    } else {
        default
    }
}

/// Klucz sekretu i nazwa usługi dla etapu STT.
fn stt_choice(provider: SttProvider) -> (&'static str, &'static str) {
    match provider {
        SttProvider::Gemini => (GEMINI_KEY, "Gemini"),
        SttProvider::GoogleCloud => (GOOGLE_CLOUD_KEY, "Google Cloud"),
        SttProvider::Soniox => (SONIOX_KEY, "Soniox"),
        SttProvider::OpenRouter => (OPENROUTER_KEY, "OpenRouter"),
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
        TtsProvider::OpenRouter => (OPENROUTER_KEY, "OpenRouter"),
    }
}

/// Wymagania trzech etapów: (klucz sekretu, usługa, nazwa etapu).
fn requirements(stages: &OnlineStages) -> [(&'static str, &'static str, &'static str); 3] {
    if stages.preset == OnlinePreset::OpenRouterSpeech {
        return [
            (OPENROUTER_KEY, "OpenRouter", "rozpoznawanie mowy"),
            (OPENROUTER_KEY, "OpenRouter", "tłumaczenie"),
            (OPENROUTER_KEY, "OpenRouter", "synteza mowy"),
        ];
    }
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

/// Maksymalna długość nazwy głosu Inworld.
///
/// Własne identyfikatory klonów głosu mają postać
/// `your_workspace_id__my_voice_clone_demo_20260218_223134z` (55 znaków).
const INWORLD_VOICE_MAX_CHARS: usize = 128;

/// Najdłuższy ciąg liter i cyfr bez separatora.
fn longest_alnum_run(value: &str) -> usize {
    let mut best = 0;
    let mut run = 0;
    for c in value.chars() {
        if c.is_alphanumeric() {
            run += 1;
            best = best.max(run);
        } else {
            run = 0;
        }
    }
    best
}

/// Prefiksy znanych kluczy API (małe litery) rozpoznawane w polu głosu.
const KEY_PREFIXES: &[&str] = &["aiza", "sk-", "sk_", "ghp_", "gsk_", "bearer"];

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

/// Komunikat o głosie równym zapisanemu sekretowi (bez powtarzania wartości).
const VOICE_IS_SECRET: &str = "Głos nie może być kluczem API zapisanym w aplikacji.";

/// Komunikat o koncie Workers AI równym zapisanemu sekretowi (bez powtarzania wartości).
const ACCOUNT_IS_SECRET: &str =
    "Identyfikator konta nie może być kluczem API zapisanym w aplikacji.";

/// Problem z głosem providera syntezy (bez powtarzania wartości).
fn voice_problem(provider: TtsProvider, voice: &str) -> Option<String> {
    match provider {
        TtsProvider::Gemini => gemini_voice_problem(voice),
        TtsProvider::GoogleCloud => google_cloud_voice_problem(voice),
        TtsProvider::Inworld => inworld_voice_problem(voice),
        TtsProvider::OpenRouter => None,
    }
}

/// Gemini przyjmuje tylko gotowe nazwy głosów z [`GEMINI_VOICES`]; pusty = domyślny.
fn gemini_voice_problem(voice: &str) -> Option<String> {
    let voice = voice.trim();
    if voice.is_empty() || GEMINI_VOICES.contains(&voice) {
        return None;
    }
    Some("Gemini: wybierz głos z listy gotowych głosów.".to_string())
}

/// Czy nazwa głosu Google Cloud zaczyna się od BCP-47 (`ll-CC-…`) i ma dozwolone znaki.
fn is_google_cloud_voice(voice: &str) -> bool {
    let mut parts = voice.split('-');
    let language = parts.next().unwrap_or_default();
    let region = parts.next().unwrap_or_default();
    let name = parts.next().unwrap_or_default();
    language.len() == 2
        && language.chars().all(|c| c.is_ascii_lowercase())
        && region.len() == 2
        && region.chars().all(|c| c.is_ascii_uppercase())
        && !name.is_empty()
        && voice
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

/// Google Cloud wymaga nazwy głosu z prefiksem języka; pusty = domyślny polski głos.
fn google_cloud_voice_problem(voice: &str) -> Option<String> {
    let voice = voice.trim();
    if voice.is_empty() || is_google_cloud_voice(voice) {
        return None;
    }
    Some("Google Cloud: nazwa głosu zaczyna się od kodu języka, np. pl-PL-Wavenet-A.".to_string())
}

/// Inworld: najwyżej 128 znaków; wklejony klucz API nie jest nazwą głosu.
fn inworld_voice_problem(voice: &str) -> Option<String> {
    let voice = voice.trim();
    if voice.is_empty() {
        return None;
    }
    let lower = voice.to_ascii_lowercase();
    if KEY_PREFIXES.iter().any(|prefix| lower.starts_with(prefix)) || longest_alnum_run(voice) > 24
    {
        return Some("Inworld: to wygląda na klucz API, a nie nazwę głosu.".to_string());
    }
    if voice.chars().count() > INWORLD_VOICE_MAX_CHARS {
        return Some(format!(
            "Inworld: nazwa głosu ma najwyżej {INWORLD_VOICE_MAX_CHARS} znaków."
        ));
    }
    None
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
    if stages.preset != OnlinePreset::OpenRouterSpeech {
        let tts = stages.effective_tts();
        let voice = stages.voices.for_tts(tts).trim();
        if let Some(problem) = voice_problem(tts, voice) {
            problems.push(problem);
        }
        match tts {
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

/// Rozpoznawanie w trakcie mówienia (ADR-0123): tylko zestaw Gemini.
///
/// Przy „Własnym wyborze usług” zostaje rozpoznawanie całych wypowiedzi, także z Gemini.
/// Klient powstaje i łączy się dopiero po otwarciu mikrofonu; klucz sprawdza wcześniej [`build_engines`].
pub fn build_streaming_stt(
    stages: &OnlineStages,
    secret: impl Fn(&str) -> Option<String>,
    endpoints: &Endpoints,
) -> Option<StreamingFactory> {
    if stages.preset != OnlinePreset::Gemini {
        return None;
    }
    let mut config = GeminiLiveConfig::new(secret(GEMINI_KEY)?, &stages.source_lang);
    if let Some(endpoint) = &endpoints.gemini_live {
        config.knobs.endpoint = endpoint.clone();
    }
    Some(Box::new(move || {
        Box::new(GeminiLiveStt::with_config(config)) as Box<dyn StreamingStt>
    }))
}

/// Tłumaczenie mowa na mowę (ADR-0124, ADR-0129); `None` = inny zestaw usług.
///
/// Puste pole głosu daje głos domyślny aplikacji, bo model bez wskazanego głosu naśladuje mówcę.
pub fn build_speech_translator(
    stages: &OnlineStages,
    secret: impl Fn(&str) -> Option<String>,
    endpoints: &Endpoints,
) -> Result<Option<TranslatorFactory>, String> {
    if !matches!(
        stages.preset,
        OnlinePreset::SpeechToSpeech | OnlinePreset::OpenRouterSpeech
    ) {
        return Ok(None);
    }
    validate(stages, |key| {
        secret(key).is_some_and(|value| !value.trim().is_empty())
    })?;
    if stages.preset == OnlinePreset::OpenRouterSpeech {
        let key = secret(OPENROUTER_KEY).unwrap_or_default();
        let mut config = OpenRouterSpeechConfig::new(key, &stages.source_lang, &stages.target_lang)
            .map_err(|error| error.to_string())?;
        if let Some(endpoint) = &endpoints.openrouter_speech {
            config.knobs.endpoint = endpoint.clone();
        }
        return Ok(Some(Box::new(move || {
            Box::new(OpenRouterSpeechTranslator::with_config(config)) as Box<dyn LiveTranslator>
        })));
    }
    let voice = match stages.voices.gemini.trim() {
        "" => GEMINI_TTS_VOICE,
        voice => voice,
    };
    let key = secret(GEMINI_KEY).unwrap_or_default();
    let mut config = GeminiTranslateConfig::new(key, &stages.target_lang, voice)
        .map_err(|error| error.to_string())?;
    if let Some(endpoint) = &endpoints.gemini_live {
        config.knobs.endpoint = endpoint.clone();
    }
    Ok(Some(Box::new(move || {
        Box::new(GeminiLiveTranslator::with_config(config)) as Box<dyn LiveTranslator>
    })))
}

/// Klient OpenRouter. Błąd od razu oddaje zdanie modelowi zapasowemu, więc nie ponawiamy,
/// a limit czasu jest krótki: najwolniejsza odpowiedź w pomiarze trwała 2,5 s (ADR-0164).
fn openrouter_config(base_url: String, api_key: ApiKey) -> OnlineClientConfig {
    OnlineClientConfig {
        timeout: Duration::from_secs(4),
        max_retries: 0,
        ..online_config(base_url, api_key)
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
        SttProvider::OpenRouter => Box::new(OpenRouterStt::new(openrouter_config(
            endpoints.openrouter_url(),
            key(OPENROUTER_KEY),
        ))),
    };

    let translator: Box<dyn Translator + Send> = match stages.effective_mt() {
        MtProvider::Gemini => {
            let mut config = GeminiConfig::mt(key(GEMINI_KEY));
            config.base_url = endpoints.gemini_url();
            Box::new(FixedTextsTranslator::new(GeminiTranslator::new(config)))
        }
        MtProvider::OpenRouter => Box::new(FixedTextsTranslator::new(OpenRouterTranslator::new(
            openrouter_config(endpoints.openrouter_url(), key(OPENROUTER_KEY)),
        ))),
        MtProvider::WorkersAi => Box::new(FixedTextsTranslator::new(WorkersAiTranslator::new(
            online_config(endpoints.workers_ai_url(), key(WORKERS_AI_KEY)),
            stages.workers_ai_account_id.trim(),
        ))),
    };

    let tts_provider = stages.effective_tts();
    let voice = stages.voices.for_tts(tts_provider).trim();
    let tts: Box<dyn Tts + Send> = match tts_provider {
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
        TtsProvider::OpenRouter => Box::new(OpenRouterTts::new(openrouter_config(
            endpoints.openrouter_url(),
            key(OPENROUTER_KEY),
        ))),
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
        assert_eq!(stages.voices, OnlineVoices::default());
        assert_eq!(stages.workers_ai_account_id, "");

        let json = serde_json::to_value(OnlineStages::default()).expect("JSON");
        assert_eq!(json["preset"], "gemini");
        assert_eq!(json["stt"], "gemini");
        assert_eq!(json["source_lang"], "fr");
        assert_eq!(json["target_lang"], "pl");
        assert_eq!(
            json["voices"],
            serde_json::json!({ "gemini": "", "google_cloud": "", "inworld": "" })
        );

        let voices: OnlineStages =
            serde_json::from_str(r#"{"voices":{"inworld":"Ana"}}"#).expect("głosy");
        assert_eq!(voices.voices.inworld, "Ana");
        assert_eq!(voices.voices.gemini, "");
        assert_eq!(voices.voices.google_cloud, "");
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
            voices: OnlineVoices {
                inworld: "Ana".to_string(),
                ..OnlineVoices::default()
            },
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
        assert!(unfinished.prepare_for_save(true).is_ok());
        assert!(validate(&unfinished, |_| false).is_err());

        let bad_account = OnlineStages {
            workers_ai_account_id: "zły identyfikator!".to_string(),
            ..unfinished
        };
        let error = bad_account
            .prepare_for_save(true)
            .expect_err("znaki spoza listy");
        assert!(error.contains("32 znaki"), "{error}");

        let bad_language = OnlineStages {
            source_lang: "xx".to_string(),
            ..OnlineStages::default()
        };
        assert!(bad_language.prepare_for_save(true).is_err());
    }

    #[test]
    fn languages_outside_online_mode_do_not_block_saving() {
        // Tryb głosu tłumacza / modele lokalne nie używają języków online.
        let unsupported = OnlineStages {
            source_lang: "xx".to_string(),
            target_lang: "tajny-klucz".to_string(),
            ..OnlineStages::default()
        };
        let saved = unsupported
            .prepare_for_save(false)
            .expect("poza trybem online zapis nie blokuje");
        assert_eq!(saved.source_lang, default_source_lang());
        assert_eq!(saved.target_lang, default_target_lang());

        let same = OnlineStages {
            source_lang: "pl".to_string(),
            target_lang: "pl".to_string(),
            ..OnlineStages::default()
        };
        let saved = same
            .prepare_for_save(false)
            .expect("ten sam język to nie błąd");
        assert_eq!(saved.source_lang, "pl");
        assert_eq!(saved.target_lang, "pl");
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
            stages
                .prepare_for_save(true)
                .expect_err("klucz zamiast konta"),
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
            voices: OnlineVoices {
                google_cloud: "pl-PL-Wavenet-A".to_string(),
                ..OnlineVoices::default()
            },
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
            stages.prepare_for_save(true).is_ok(),
            "zapis bez głosu jest dozwolony"
        );

        let with_voice = OnlineStages {
            voices: OnlineVoices {
                inworld: "Ana".to_string(),
                ..OnlineVoices::default()
            },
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
            voices: OnlineVoices {
                google_cloud: "pl-PL-Wavenet-A".to_string(),
                ..OnlineVoices::default()
            },
            ..french.clone()
        };
        let error = validate(&wrong_voice, |_| true).expect_err("głos nie pasuje do języka");
        assert!(error.contains("nie pasuje"), "{error}");
        assert!(!error.contains("pl-PL-Wavenet-A"), "{error}");

        let right_voice = OnlineStages {
            voices: OnlineVoices {
                google_cloud: "fr-FR-Wavenet-A".to_string(),
                ..OnlineVoices::default()
            },
            ..french
        };
        assert!(validate(&right_voice, |_| true).is_ok());
    }

    /// Ustawienia z jednym głosem efektywnej syntezy mowy.
    fn with_voice(provider: TtsProvider, voice: &str) -> OnlineStages {
        let stages = OnlineStages {
            preset: OnlinePreset::Custom,
            tts: provider,
            ..OnlineStages::default()
        };
        let mut voices = OnlineVoices::default();
        for (each, saved) in voices.each_mut() {
            if each == provider {
                *saved = voice.to_string();
            }
        }
        OnlineStages { voices, ..stages }
    }

    #[test]
    fn voice_formats_are_checked_per_provider_without_quoting_them() {
        // Gemini: tylko gotowe nazwy z listy.
        assert!(
            with_voice(TtsProvider::Gemini, "Kore")
                .prepare_for_save(true)
                .is_ok()
        );
        assert!(
            with_voice(TtsProvider::Gemini, "")
                .prepare_for_save(true)
                .is_ok()
        );
        let bad = "wklejony-klucz-123";
        let error = with_voice(TtsProvider::Gemini, bad)
            .prepare_for_save(true)
            .expect_err("głos spoza listy Gemini");
        assert!(error.contains("Gemini"), "{error}");
        assert!(!error.contains(bad), "{error}");

        // Google Cloud: prefiks BCP-47.
        for good in ["", "pl-PL-Wavenet-A", "fr-FR-Chirp3-HD-Achernar"] {
            assert!(
                with_voice(TtsProvider::GoogleCloud, good)
                    .prepare_for_save(true)
                    .is_ok(),
                "{good}"
            );
        }
        for bad in ["abc", "pl-pl-Wavenet-A", "pl-PL-Wavenet A", "AIzaSyKlucz"] {
            let error = with_voice(TtsProvider::GoogleCloud, bad)
                .prepare_for_save(true)
                .expect_err("zła nazwa głosu Google Cloud");
            assert!(error.contains("Google Cloud"), "{bad}: {error}");
            assert!(!error.contains(bad), "{bad}: {error}");
        }
        assert!(
            with_voice(TtsProvider::GoogleCloud, "pl-PL-")
                .prepare_for_save(true)
                .is_err()
        );

        // Inworld: limit długości i rozpoznanie wklejonego klucza.
        for good in [
            "",
            "Ana",
            "Dennis",
            "voice_1 2",
            // Własny identyfikator klonu głosu (55 znaków).
            "your_workspace_id__my_voice_clone_demo_20260218_223134z",
        ] {
            assert!(
                with_voice(TtsProvider::Inworld, good)
                    .prepare_for_save(true)
                    .is_ok(),
                "{good}"
            );
        }
        let long = "a_".repeat(65);
        let run = "a".repeat(25);
        for bad in [
            long.as_str(),
            run.as_str(),
            "AIzaSy0123456789",
            "sk-live-0123456789",
            "sk_test_0123456789",
            "ghp_0123456789",
            "gsk_0123456789",
            "Bearer 0123456789",
        ] {
            let error = with_voice(TtsProvider::Inworld, bad)
                .prepare_for_save(true)
                .expect_err("klucz zamiast głosu");
            assert!(error.contains("Inworld"), "{bad}: {error}");
            assert!(!error.contains(bad), "głos w komunikacie: {error}");
        }
    }

    #[test]
    fn unused_voice_or_account_does_not_block_saving() {
        // Preset Gemini: efektywna synteza to Gemini, więc obce głosy są nieużywane.
        let stages = OnlineStages {
            preset: OnlinePreset::Gemini,
            voices: OnlineVoices {
                gemini: "Kore".to_string(),
                google_cloud: "AIzaSy-wklejony-klucz".to_string(),
                inworld: "ghp_0123456789".to_string(),
            },
            workers_ai_account_id: "sk-live-0123456789".to_string(),
            ..OnlineStages::default()
        };
        let saved = stages
            .prepare_for_save(true)
            .expect("nieużywane pola nie blokują zapisu");
        assert_eq!(saved.voices.gemini, "Kore");
        assert_eq!(saved.voices.google_cloud, "");
        assert_eq!(saved.voices.inworld, "");
        assert_eq!(saved.workers_ai_account_id, "");

        // Ten sam nieużywany głos, ale synteza Google Cloud: teraz blokuje zapis.
        let used = OnlineStages {
            preset: OnlinePreset::Custom,
            tts: TtsProvider::GoogleCloud,
            ..stages
        };
        assert!(used.prepare_for_save(true).is_err());
    }

    #[test]
    fn speech_to_speech_needs_only_the_gemini_key_and_is_never_the_default() {
        assert_eq!(OnlineStages::default().preset, OnlinePreset::Gemini);
        let old: OnlineStages = serde_json::from_str("{}").expect("stare ustawienia");
        assert_eq!(old.preset, OnlinePreset::Gemini);

        // Wybory etapów z „Własnego wyboru usług” zostają zapisane, ale nie są używane.
        let stages: OnlineStages = serde_json::from_str(
            r#"{"preset":"speech_to_speech","stt":"soniox","mt":"workers_ai","tts":"inworld"}"#,
        )
        .expect("ustawienia");
        assert_eq!(required_secret_keys(&stages), vec![GEMINI_KEY]);
        validate(&stages, |key| key == GEMINI_KEY).expect("sam klucz Gemini");

        let key = |name: &str| (name == GEMINI_KEY).then(|| "klucz".to_string());
        let build = |stages: &OnlineStages, secret: &dyn Fn(&str) -> Option<String>| {
            build_speech_translator(stages, secret, &Endpoints::default())
                .map(|factory| factory.is_some())
        };
        assert_eq!(build(&stages, &key), Ok(true));
        assert_eq!(build(&OnlineStages::default(), &key), Ok(false));
        let error = build(&stages, &|_| None).expect_err("brak klucza");
        assert!(error.contains("Gemini"), "{error}");
    }

    #[test]
    fn openrouter_presets_need_only_the_openrouter_key_and_three_models_are_the_default() {
        assert_eq!(
            OnlineStages::default().preset,
            OnlinePreset::Gemini,
            "zapisane i stare ustawienia zostają przy Gemini"
        );
        assert_eq!(OnlineStages::new_install().preset, OnlinePreset::OpenRouter);
        assert_eq!(
            crate::Settings::default().online.preset,
            OnlinePreset::OpenRouter,
            "nowa instalacja wybiera trzy modele przez OpenRouter"
        );
        let old: OnlineStages = serde_json::from_str("{}").expect("stare ustawienia");
        assert_eq!(old.preset, OnlinePreset::Gemini);
        let saved: OnlineStages =
            serde_json::from_str(r#"{"preset":"gemini"}"#).expect("zapisane ustawienia");
        assert_eq!(saved.preset, OnlinePreset::Gemini);

        let stages: OnlineStages = serde_json::from_str(
            r#"{"preset":"openrouter_speech","stt":"soniox","mt":"workers_ai","tts":"inworld"}"#,
        )
        .expect("ustawienia");
        assert_eq!(required_secret_keys(&stages), vec![OPENROUTER_KEY]);
        validate(&stages, |key| key == OPENROUTER_KEY).expect("sam klucz OpenRouter");
        let error = validate(&stages, |_| false).expect_err("brak klucza OpenRouter");
        assert!(error.contains("klucz OpenRouter"), "{error}");

        // Głosy i konto Workers AI nie dotyczą tej ścieżki (model ma własny głos).
        let with_noise = OnlineStages {
            voices: OnlineVoices {
                gemini: "zły głos".to_string(),
                ..OnlineVoices::default()
            },
            ..stages.clone()
        };
        assert!(validate(&with_noise, |key| key == OPENROUTER_KEY).is_ok());
        assert!(with_noise.prepare_for_save(true).is_ok());

        let key = |name: &str| (name == OPENROUTER_KEY).then(|| "klucz".to_string());
        let build = |stages: &OnlineStages, secret: &dyn Fn(&str) -> Option<String>| {
            build_speech_translator(stages, secret, &Endpoints::default())
                .map(|factory| factory.is_some())
        };
        assert_eq!(build(&stages, &key), Ok(true));
        assert_eq!(build(&OnlineStages::default(), &key), Ok(false));
        let error = build(&stages, &|_| None).expect_err("brak klucza OpenRouter");
        assert!(error.contains("OpenRouter"), "{error}");
    }

    #[test]
    fn openrouter_preset_builds_three_stages_from_one_key() {
        let stages: OnlineStages = serde_json::from_str(
            r#"{"preset":"openrouter","stt":"soniox","mt":"workers_ai","tts":"inworld"}"#,
        )
        .expect("ustawienia");
        assert_eq!(required_secret_keys(&stages), vec![OPENROUTER_KEY]);
        let error = validate(&stages, |_| false).expect_err("brak klucza");
        assert!(error.contains("klucz OpenRouter"), "{error}");
        assert!(stages.prepare_for_save(true).is_ok());

        let wav = |text: &str| format!(r#"{{"text":"{text}"}}"#);
        let server = MockServer::start(vec![
            wav("Bonjour à tous."),
            r#"{"choices":[{"message":{"content":"Dzień dobry wszystkim."}}]}"#.to_string(),
            "\u{1}\u{1}".to_string(),
        ]);
        let endpoints = Endpoints {
            openrouter: Some(server.url()),
            ..Endpoints::default()
        };
        let secret = |key: &str| (key == OPENROUTER_KEY).then(|| SECRET.to_string());
        assert!(matches!(
            build_speech_translator(&stages, secret, &endpoints),
            Ok(None)
        ));
        assert!(build_streaming_stt(&stages, secret, &endpoints).is_none());
        let mut engines = build_engines(&stages, secret, &endpoints).expect("silniki");
        let french = engines.stt.transcribe(&[0.1; 1600], "fr").expect("STT");
        let polish = engines
            .translator
            .translate(&french, "fr", "pl")
            .expect("MT");
        assert_eq!(polish, "Dzień dobry wszystkim.");
        // Modlitwa ma tekst z tabeli, więc nie wychodzi do tłumacza (ADR-0137).
        let prayer = engines
            .translator
            .translate(
                "Agneau de Dieu, qui enlèves les péchés du monde, prends pitié de nous.",
                "fr",
                "pl",
            )
            .expect("tabela");
        assert!(prayer.contains("Baranku Boży"), "{prayer}");
        assert_eq!(engines.tts.synthesize(&polish, "pl").expect("TTS").len(), 1);
        let paths: Vec<String> = server
            .requests()
            .iter()
            .map(|(head, _)| {
                head.split_whitespace()
                    .nth(1)
                    .unwrap_or_default()
                    .to_string()
            })
            .collect();
        assert_eq!(
            paths,
            [
                "/audio/transcriptions",
                "/chat/completions",
                "/audio/speech"
            ]
        );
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
                        voices: OnlineVoices {
                            inworld: if tts == TtsProvider::Inworld {
                                "Ana".to_string()
                            } else {
                                String::new()
                            },
                            ..OnlineVoices::default()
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

    /// Strumień SSE Gemini TTS z krótkim surowym PCM 24 kHz.
    fn gemini_audio() -> String {
        let event = serde_json::json!({
            "candidates": [{ "content": { "parts": [{ "inlineData": {
                "mimeType": "audio/l16;rate=24000",
                "data": base64_encode(&[1; 960]),
            }}]}}],
        });
        format!("data: {event}\n\n")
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

    // -----------------------------------------------------------------------
    // Okablowanie providerów: każdy etap wysyła WŁASNY klucz, model, język i głos
    // -----------------------------------------------------------------------

    /// Ustawienia z ręcznym wyborem etapów.
    fn custom_stages(stt: SttProvider, mt: MtProvider, tts: TtsProvider) -> OnlineStages {
        OnlineStages {
            preset: OnlinePreset::Custom,
            stt,
            mt,
            tts,
            ..OnlineStages::default()
        }
    }

    /// Nagłówki i ciało jedynego żądania (błąd, gdy żądań jest więcej).
    fn only_request(server: &MockServer) -> (String, String) {
        let requests = server.requests();
        assert_eq!(requests.len(), 1, "oczekiwano jednego żądania");
        let (headers, body) = &requests[0];
        (headers.clone(), String::from_utf8_lossy(body).into_owned())
    }

    /// Pierwsza linia żądania (metoda i ścieżka).
    fn request_line(headers: &str) -> &str {
        headers.lines().next().unwrap_or_default()
    }

    /// Wartość nagłówka HTTP bez względu na wielkość liter nazwy.
    fn header_value(headers: &str, name: &str) -> Option<String> {
        headers.lines().find_map(|line| {
            let (key, value) = line.split_once(':')?;
            key.eq_ignore_ascii_case(name)
                .then(|| value.trim().to_string())
        })
    }

    fn assert_header(headers: &str, name: &str, expected: &str) {
        assert_eq!(
            header_value(headers, name).as_deref(),
            Some(expected),
            "nagłówek {name} w: {headers}"
        );
    }

    /// Dodatkowy fragment nazwy serwera HTTP w ścieżce i ciele żądania.
    fn assert_mentions(where_: &str, haystack: &str, needle: &str) {
        assert!(
            haystack.contains(needle),
            "{where_}: brak {needle:?} w {haystack}"
        );
    }

    #[test]
    fn stt_providers_send_their_own_key_model_and_language() {
        let secrets = MemorySecrets::all();
        let source = "fr";

        // Gemini: model STT w ścieżce, klucz Gemini w nagłówku, język w poleceniu.
        let server = MockServer::start(vec![gemini_text("Bonjour")]);
        let endpoints = Endpoints {
            gemini: Some(server.url()),
            ..Endpoints::default()
        };
        let stages = custom_stages(SttProvider::Gemini, MtProvider::Gemini, TtsProvider::Gemini);
        let mut engines =
            build_engines(&stages, |key| secrets.get(key), &endpoints).expect("silniki");
        engines.stt.transcribe(&[0.1; 160], source).expect("STT");
        let (headers, body) = only_request(&server);
        assert_mentions(
            "Gemini STT",
            request_line(&headers),
            "/v1beta/models/gemini-transcribe-1:generateContent",
        );
        assert_header(&headers, "x-goog-api-key", SECRET);
        assert_mentions("Gemini STT", &body, r#""languageCodes":["fr-FR","it-IT"]"#);

        // Google Cloud: ścieżka recognize, klucz Google Cloud, język BCP-47.
        let server = MockServer::start(vec![
            r#"{"results":[{"alternatives":[{"transcript":"Bonjour"}]}]}"#.to_string(),
        ]);
        let endpoints = Endpoints {
            google_cloud_speech: Some(server.url()),
            ..Endpoints::default()
        };
        let stages = custom_stages(
            SttProvider::GoogleCloud,
            MtProvider::Gemini,
            TtsProvider::Gemini,
        );
        let mut engines =
            build_engines(&stages, |key| secrets.get(key), &endpoints).expect("silniki");
        engines.stt.transcribe(&[0.1; 160], source).expect("STT");
        let (headers, body) = only_request(&server);
        assert_mentions(
            "Google Cloud STT",
            request_line(&headers),
            "/v1/speech:recognize",
        );
        assert_header(&headers, "x-goog-api-key", "google-cloud-klucz");
        assert_mentions("Google Cloud STT", &body, "fr-FR");

        // Soniox: model i język w ciele utworzenia transkrypcji, klucz Soniox.
        let server = MockServer::start(vec![
            r#"{"id":"file-1"}"#.to_string(),
            r#"{"id":"transcription-1"}"#.to_string(),
            r#"{"status":"completed"}"#.to_string(),
            r#"{"text":"Bonjour"}"#.to_string(),
            // Sprzątanie w tle: usunięcie transkrypcji i pliku.
            "{}".to_string(),
            "{}".to_string(),
        ]);
        let endpoints = Endpoints {
            soniox: Some(server.url()),
            ..Endpoints::default()
        };
        let stages = custom_stages(SttProvider::Soniox, MtProvider::Gemini, TtsProvider::Gemini);
        let mut engines =
            build_engines(&stages, |key| secrets.get(key), &endpoints).expect("silniki");
        assert_eq!(
            engines.stt.transcribe(&[0.1; 160], source).expect("STT"),
            "Bonjour"
        );
        let requests = server.requests();
        let (headers, body) = &requests[1];
        let body = String::from_utf8_lossy(body);
        assert_mentions("Soniox STT", request_line(headers), "/v1/transcriptions");
        assert_header(headers, "authorization", "Bearer soniox-klucz");
        assert_mentions("Soniox STT", &body, r#""model":"stt-async-v6""#);
        assert_mentions("Soniox STT", &body, r#""language_hints":["fr","it"]"#);
    }

    #[test]
    fn mt_providers_send_their_own_key_model_and_language() {
        let secrets = MemorySecrets::all();
        let (source, target) = ("fr", "pl");

        // Gemini: model MT w ścieżce, klucz Gemini, języki w poleceniu.
        let server = MockServer::start(vec![gemini_text("Dzień dobry")]);
        let endpoints = Endpoints {
            gemini: Some(server.url()),
            ..Endpoints::default()
        };
        let stages = custom_stages(SttProvider::Gemini, MtProvider::Gemini, TtsProvider::Gemini);
        let mut engines =
            build_engines(&stages, |key| secrets.get(key), &endpoints).expect("silniki");
        engines
            .translator
            .translate("Bonjour", source, target)
            .expect("MT");
        let (headers, body) = only_request(&server);
        assert_mentions(
            "Gemini MT",
            request_line(&headers),
            "/v1beta/models/gemini-3.5-flash-lite:generateContent",
        );
        assert_header(&headers, "x-goog-api-key", SECRET);
        assert_mentions("Gemini MT", &body, "fr");
        assert_mentions("Gemini MT", &body, "pl");
        assert_mentions("Gemini MT", &body, "Italian");
        assert_mentions("Gemini MT", &body, "Latin");
        assert_mentions("Gemini MT", &body, r#""thinkingLevel":"minimal""#);

        // OpenRouter: ścieżka czatu, klucz OpenRouter, model i języki w ciele.
        let server = MockServer::start(vec![
            r#"{"choices":[{"message":{"content":"Dzień dobry"}}]}"#.to_string(),
        ]);
        let endpoints = Endpoints {
            openrouter: Some(server.url()),
            ..Endpoints::default()
        };
        let stages = custom_stages(
            SttProvider::Gemini,
            MtProvider::OpenRouter,
            TtsProvider::Gemini,
        );
        let mut engines =
            build_engines(&stages, |key| secrets.get(key), &endpoints).expect("silniki");
        engines
            .translator
            .translate("Bonjour", source, target)
            .expect("MT");
        let (headers, body) = only_request(&server);
        assert_mentions("OpenRouter MT", request_line(&headers), "/chat/completions");
        assert_header(&headers, "authorization", "Bearer openrouter-klucz");
        assert_mentions("OpenRouter MT", &body, r#""model":"openai/gpt-6.1-terra""#);
        assert_mentions(
            "OpenRouter MT",
            &body,
            "It is usually French, sometimes Italian, Latin",
        );
        assert_mentions("OpenRouter MT", &body, "translating into Polish");

        // Workers AI: konto i model w ścieżce, klucz Workers AI, języki w ciele.
        let server = MockServer::start(vec![
            r#"{"result":{"translated_text":"Dzień dobry"}}"#.to_string(),
        ]);
        let endpoints = Endpoints {
            workers_ai: Some(server.url()),
            ..Endpoints::default()
        };
        let stages = OnlineStages {
            workers_ai_account_id: ACCOUNT_ID.to_string(),
            ..custom_stages(
                SttProvider::Gemini,
                MtProvider::WorkersAi,
                TtsProvider::Gemini,
            )
        };
        let mut engines =
            build_engines(&stages, |key| secrets.get(key), &endpoints).expect("silniki");
        engines
            .translator
            .translate("Bonjour", source, target)
            .expect("MT");
        let (headers, body) = only_request(&server);
        assert_mentions(
            "Workers AI MT",
            request_line(&headers),
            &format!("/client/v4/accounts/{ACCOUNT_ID}/ai/run/@cf/meta/m2m100-1.2b"),
        );
        assert_header(&headers, "authorization", "Bearer workers-ai-klucz");
        assert_mentions("Workers AI MT", &body, r#""source_lang":"fr""#);
        assert_mentions("Workers AI MT", &body, r#""target_lang":"pl""#);
    }

    #[test]
    fn tts_providers_send_their_own_key_language_and_voice() {
        let secrets = MemorySecrets::all();
        // Celowo inny głos niż domyślny: pominięcie wyboru musi zmienić żądanie.
        let gemini_voice = "Sulafat";
        let google_voice = "fr-FR-Wavenet-B";
        let inworld_voice = "Ana";
        let target = "fr";

        // Gemini: model TTS w ścieżce, klucz Gemini, tekst i głos w ciele.
        let server = MockServer::start(vec![gemini_audio()]);
        let endpoints = Endpoints {
            gemini: Some(server.url()),
            ..Endpoints::default()
        };
        let stages = OnlineStages {
            source_lang: "it".to_string(),
            target_lang: target.to_string(),
            voices: OnlineVoices {
                gemini: gemini_voice.to_string(),
                ..OnlineVoices::default()
            },
            ..custom_stages(SttProvider::Gemini, MtProvider::Gemini, TtsProvider::Gemini)
        };
        let mut engines =
            build_engines(&stages, |key| secrets.get(key), &endpoints).expect("silniki");
        engines.tts.synthesize("Dzień dobry", target).expect("TTS");
        let (headers, body) = only_request(&server);
        assert_mentions(
            "Gemini TTS",
            request_line(&headers),
            "/v1beta/models/gemini-3.8-flash-lite-tts:streamGenerateContent?alt=sse",
        );
        assert_header(&headers, "x-goog-api-key", SECRET);
        assert_mentions("Gemini TTS", &body, "Dzień dobry");
        assert!(!body.contains("Read"), "polecenie w tekście TTS: {body}");
        assert_mentions("Gemini TTS", &body, &format!(r#""voice":"{gemini_voice}""#));

        // Google Cloud: ścieżka syntezy, klucz Google Cloud, język BCP-47 i głos.
        let server = MockServer::start(vec![format!(
            r#"{{"audioContent":"{}"}}"#,
            base64_encode(&encode_pcm16_mono(&Mono {
                sample_rate: SAMPLE_RATE,
                samples: vec![0.1; 320],
            }))
        )]);
        let endpoints = Endpoints {
            google_cloud_tts: Some(server.url()),
            ..Endpoints::default()
        };
        let stages = OnlineStages {
            source_lang: "it".to_string(),
            target_lang: target.to_string(),
            voices: OnlineVoices {
                google_cloud: google_voice.to_string(),
                ..OnlineVoices::default()
            },
            ..custom_stages(
                SttProvider::Gemini,
                MtProvider::Gemini,
                TtsProvider::GoogleCloud,
            )
        };
        let mut engines =
            build_engines(&stages, |key| secrets.get(key), &endpoints).expect("silniki");
        engines.tts.synthesize("Dzień dobry", target).expect("TTS");
        let (headers, body) = only_request(&server);
        assert_mentions(
            "Google Cloud TTS",
            request_line(&headers),
            "/v1/text:synthesize",
        );
        assert_header(&headers, "x-goog-api-key", "google-cloud-klucz");
        assert_mentions("Google Cloud TTS", &body, "fr-FR");
        assert_mentions(
            "Google Cloud TTS",
            &body,
            &format!(r#""name":"{google_voice}""#),
        );

        // Inworld: ścieżka głosu, klucz Inworld (Basic), język i głos w ciele.
        let server = MockServer::start(vec![format!(
            r#"{{"audioContent":"{}"}}"#,
            base64_encode(&encode_pcm16_mono(&Mono {
                sample_rate: SAMPLE_RATE,
                samples: vec![0.1; 320],
            }))
        )]);
        let endpoints = Endpoints {
            inworld: Some(server.url()),
            ..Endpoints::default()
        };
        let stages = OnlineStages {
            source_lang: "it".to_string(),
            target_lang: target.to_string(),
            voices: OnlineVoices {
                inworld: inworld_voice.to_string(),
                ..OnlineVoices::default()
            },
            ..custom_stages(
                SttProvider::Gemini,
                MtProvider::Gemini,
                TtsProvider::Inworld,
            )
        };
        let mut engines =
            build_engines(&stages, |key| secrets.get(key), &endpoints).expect("silniki");
        engines.tts.synthesize("Dzień dobry", target).expect("TTS");
        let (headers, body) = only_request(&server);
        assert_mentions("Inworld TTS", request_line(&headers), "/tts/v1/voice");
        assert_header(&headers, "authorization", "Basic inworld-klucz");
        assert_mentions("Inworld TTS", &body, r#""language":"fr""#);
        assert_mentions(
            "Inworld TTS",
            &body,
            &format!(r#""voiceId":"{inworld_voice}""#),
        );
    }

    #[test]
    fn online_three_stage_engines_serve_fixed_mass_texts_without_http_call() {
        let secrets = MemorySecrets::all();
        // Pusty serwer: każde wywołanie HTTP zakończyłoby się błędem.
        let server = MockServer::start(vec![]);
        let endpoints = Endpoints {
            openrouter: Some(server.url()),
            ..Endpoints::default()
        };
        let stages = custom_stages(
            SttProvider::Gemini,
            MtProvider::OpenRouter,
            TtsProvider::Gemini,
        );
        let mut engines =
            build_engines(&stages, |key| secrets.get(key), &endpoints).expect("silniki");
        assert_eq!(
            engines
                .translator
                .translate("Le Seigneur soit avec vous.", "fr", "pl")
                .expect("stała część FR"),
            "Pan z wami."
        );
        assert_eq!(
            engines
                .translator
                .translate("Dominus vobiscum.", "la", "pl")
                .expect("stała część LA"),
            "Pan z wami."
        );
        assert!(server.requests().is_empty(), "nie powinno być żądania HTTP");
    }
}
