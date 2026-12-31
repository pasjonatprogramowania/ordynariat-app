//! Rdzeń aplikacji nadawcy transmisji tłumaczenia mszy (ADR-0105, issue #583).
//!
//! Bez sieci i modeli w testach: silniki STT / MT / TTS i wyjście są interfejsami,
//! a testy używają atrap.

pub mod capture;
pub mod child_guard;
pub mod chunking;
pub mod clock;
pub mod cloudflared;
pub mod computer_check;
pub mod denoise;
pub mod fixed_texts;
pub mod gemini_live;
pub mod gemini_socket;
pub mod gemini_translate;
pub mod glossary;
pub mod google_adapters;
pub(crate) mod hls;
pub mod http_retry;
pub mod live;
pub mod local_adapters;
pub mod mic_test;
pub mod models;
pub mod mp3_sidecar;
pub mod online_adapters;
pub mod openrouter_adapters;
pub mod openrouter_speech;
pub mod overlap;
pub mod pacer;
pub mod parallel;
pub mod pipeline;
pub mod preprocess;
pub mod queue;
pub mod server_sink;
pub mod session;
pub mod session_log;
pub mod sink;
pub mod supertonic;
pub mod transcript_filter;
pub mod tunnel;
pub mod voice;
pub mod wav;
