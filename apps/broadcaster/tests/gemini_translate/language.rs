//! Język docelowy i głos: czytelne błędy konfiguracji.

use std::sync::mpsc;

use broadcaster::gemini_translate::GeminiLiveTranslator;
use broadcaster::pipeline::EngineError;

use crate::support::*;

#[test]
fn empty_voice_is_refused_with_a_polish_message() {
    let error = GeminiLiveTranslator::new(KEY.to_owned(), "en", "  ")
        .expect_err("pusty głos jest odrzucany");
    let EngineError::Failed(message) = error else {
        panic!("oczekiwano czytelnego błędu, jest: {error:?}");
    };
    assert!(message.contains("głos"), "komunikat o głosie: {message}");
}

#[test]
fn unknown_language_is_refused_with_a_polish_message() {
    let error = GeminiLiveTranslator::new(KEY.to_owned(), "xx", "Kore")
        .expect_err("nieznany język jest odrzucany");
    let EngineError::Failed(message) = error else {
        panic!("oczekiwano czytelnego błędu, jest: {error:?}");
    };
    assert!(
        message.contains("język") || message.contains("języka"),
        "komunikat o języku: {message}"
    );
}

/// Kody z tabeli (a nie dowolny ciąg z `-`) trafiają do `setup` jako `targetLanguageCode`.
#[test]
fn explicit_language_table_maps_only_known_codes() {
    let (lang_tx, lang_rx) = mpsc::channel::<String>();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let Some(setup) = next_json(&mut ws) else {
            return;
        };
        let code = setup
            .pointer("/setup/generationConfig/translationConfig/targetLanguageCode")
            .and_then(|value| value.as_str())
            .unwrap_or_default()
            .to_owned();
        let _ = lang_tx.send(code);
        let _ = ws.send(setup_complete());
        while next_json(&mut ws).is_some() {}
    });
    let cases = [
        ("en", "en"),
        ("de", "de"),
        ("uk", "uk"),
        ("it", "it"),
        ("es", "es"),
        ("fr", "fr"),
        ("pt", "pt-BR"),
        ("pl", "pl"),
        ("EN", "en"),
        ("es-419", "es"),
        ("pt-BR", "pt-BR"),
        ("pt-PT", "pt-PT"),
        ("es-US", "es"),
        ("es-ES", "es"),
    ];
    for (input, expected) in cases {
        let _translator = GeminiLiveTranslator::with_config(config_for(addr, input));
        let code = lang_rx
            .recv_timeout(WAIT)
            .unwrap_or_else(|_| panic!("brak setup dla języka {input}"));
        assert_eq!(code, expected, "język {input}");
    }
}

#[test]
fn unknown_or_malformed_language_codes_are_refused() {
    for input in ["xx", "xx-YY", "-", "english-", "en-", "english", ""] {
        let error = GeminiLiveTranslator::new(KEY.to_owned(), input, "Kore")
            .err()
            .unwrap_or_else(|| panic!("język {input:?} nie może być przyjęty"));
        let EngineError::Failed(message) = error else {
            panic!("oczekiwano czytelnego błędu dla {input:?}, jest: {error:?}");
        };
        assert!(
            message.contains("język") || message.contains("języka"),
            "komunikat o języku dla {input:?}: {message}"
        );
    }
}
