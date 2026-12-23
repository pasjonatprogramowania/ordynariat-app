//! Kontrakt klienta: wiadomość setup, porcje wejścia, cisza, kolejność wyjścia i trwałe odrzucenia.

use std::sync::mpsc::{self, RecvTimeoutError};
use std::time::Duration;

use broadcaster::gemini_translate::{GeminiLiveTranslator, LiveTranslator, TranslateEvent};
use broadcaster::pipeline::EngineError;
use serde_json::{Value, json};
use tungstenite::Message;
use tungstenite::protocol::CloseFrame;
use tungstenite::protocol::frame::coding::CloseCode;

use crate::support::*;

#[test]
fn setup_message_and_key_header_are_exact() {
    let (seen_tx, seen_rx) = mpsc::channel();
    let (setup_tx, setup_rx) = mpsc::channel();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, seen_tx.clone()) else {
            return;
        };
        if let Some(first) = next_json(&mut ws) {
            let _ = setup_tx.send(first);
        }
        let _ = ws.send(setup_complete());
        let _ = next_json(&mut ws);
    });
    let _translator = GeminiLiveTranslator::with_config(local_config(addr));
    let seen: Seen = seen_rx
        .recv_timeout(WAIT)
        .expect("klient połączył się z serwerem");
    assert_eq!(seen.uri, PATH, "klucz nie może być w adresie");
    assert_eq!(seen.key_header.as_deref(), Some(KEY));
    let setup: Value = setup_rx
        .recv_timeout(WAIT)
        .expect("pierwsza wiadomość to setup");
    assert_eq!(
        setup,
        json!({"setup": {
            "model": "models/gemini-4-live-translate",
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "translationConfig": {"targetLanguageCode": "en", "echoTargetLanguage": false},
                "speechConfig": {
                    "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Kore"}}
                }
            },
            "inputAudioTranscription": {},
            "outputAudioTranscription": {}
        }})
    );
}

/// Język docelowy idzie tylko do `translationConfig`; `speechConfig` niesie wyłącznie głos.
#[test]
fn polish_target_language_goes_to_translation_config_only() {
    let (setup_tx, setup_rx) = mpsc::channel();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if let Some(first) = next_json(&mut ws) {
            let _ = setup_tx.send(first);
        }
        let _ = ws.send(setup_complete());
        let _ = next_json(&mut ws);
    });
    let _translator = GeminiLiveTranslator::with_config(config_for(addr, "pl"));
    let setup: Value = setup_rx
        .recv_timeout(WAIT)
        .expect("pierwsza wiadomość to setup");
    let generation = &setup["setup"]["generationConfig"];
    assert_eq!(
        generation["translationConfig"]["targetLanguageCode"], "pl",
        "kod docelowy to pl"
    );
    assert_eq!(
        generation["translationConfig"]["echoTargetLanguage"], false,
        "bez echa języka docelowego"
    );
    assert!(
        generation["speechConfig"].get("languageCode").is_none(),
        "speechConfig nie ma languageCode: {}",
        generation["speechConfig"]
    );
}

#[test]
fn audio_leaves_in_exact_100_ms_portions_without_loss_or_repeats() {
    let (portions_tx, portions_rx) = mpsc::channel::<Vec<i16>>();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        while let Some(message) = next_json(&mut ws) {
            if let Some(samples) = input_samples(&message) {
                let _ = portions_tx.send(samples);
            }
        }
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    // Pięć pushów o nieregularnych rozmiarach: 5500 próbek = 3 porcje i 700 w reszcie.
    let mut offset = 0;
    for size in [1, 999, 2000, 1500, 1000] {
        translator.push(&ramp(offset, size));
        offset += size;
    }
    for index in 0..3 {
        let portion = portions_rx.recv_timeout(WAIT).expect("porcja audio");
        assert_eq!(portion, expected(index * 1600, 1600));
    }
    assert!(
        matches!(
            portions_rx.recv_timeout(Duration::from_millis(150)),
            Err(RecvTimeoutError::Timeout)
        ),
        "reszta 700 próbek czeka na kolejny push"
    );
    translator.push(&ramp(5500, 900));
    let portion = portions_rx.recv_timeout(WAIT).expect("czwarta porcja");
    assert_eq!(portion, expected(4800, 1600));
}

#[test]
fn silence_keeps_the_session_alive_when_nothing_is_pushed() {
    let (heard_tx, heard_rx) = mpsc::channel::<Result<Vec<i16>, String>>();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        loop {
            match ws.read() {
                Ok(Message::Text(text)) => {
                    let value: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                    let report = input_samples(&value)
                        .ok_or_else(|| format!("nieoczekiwana wiadomość: {value}"));
                    let _ = heard_tx.send(report);
                }
                Ok(Message::Close(_)) | Err(_) => break,
                Ok(_) => {}
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.keep_alive_after = Duration::from_millis(50);
    let _translator = GeminiLiveTranslator::with_config(config);
    for _ in 0..2 {
        let silence = heard_rx
            .recv_timeout(WAIT)
            .expect("porcja ciszy")
            .expect("tylko audio, bez innych ramek");
        assert_eq!(silence, vec![0; 1600]);
    }
}

#[test]
fn server_audio_and_transcripts_are_delivered_in_order() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = ws.send(audio_message(&[100, -100]));
        let _ = ws.send(input_text_message("Cześć"));
        let _ = ws.send(output_text_message("Hello"));
        let _ = ws.send(audio_message(&[32767, -32768]));
        let _ = next_json(&mut ws);
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |events| {
        audios(events).len() == 2
    }));
    assert_eq!(
        events,
        vec![
            TranslateEvent::Audio(expected_output(&[100, -100])),
            TranslateEvent::InputText("Cześć".into()),
            TranslateEvent::OutputText("Hello".into()),
            TranslateEvent::Audio(expected_output(&[32767, -32768])),
        ]
    );
}

/// Wspólny przebieg odrzuconego klucza: `Rejected` raz i żadnego ponowienia.
fn rejected_status(status: u16) {
    let (seen_tx, seen_rx) = mpsc::channel();
    let addr = serve(move |_, stream| {
        let _ = accept_ws(stream, Some(status), seen_tx.clone());
    });
    let mut config = local_config(addr);
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(100);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |events| {
        rejected_count(events) > 0
    }));
    assert_eq!(rejected_count(&events), 1);
    let TranslateEvent::Rejected(EngineError::Unavailable(message)) = &events[0] else {
        panic!("oczekiwano Rejected z komunikatem, jest: {:?}", events[0]);
    };
    assert!(message.contains("klucz"), "komunikat o kluczu: {message}");
    seen_rx.recv_timeout(WAIT).expect("pierwsze połączenie");
    assert!(
        matches!(
            seen_rx.recv_timeout(Duration::from_millis(300)),
            Err(RecvTimeoutError::Timeout)
        ),
        "odrzucony klucz nie jest ponawiany"
    );
}

#[test]
fn rejected_key_401_gives_one_rejected_event_and_no_retries() {
    rejected_status(401);
}

#[test]
fn rejected_key_403_gives_one_rejected_event_and_no_retries() {
    rejected_status(403);
}

#[test]
fn close_1008_before_setup_is_rejected() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.close(Some(CloseFrame {
            code: 1008.into(),
            reason: "Method doesn't allow unregistered callers".into(),
        }));
        let _ = next_json(&mut ws);
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |events| {
        rejected_count(events) > 0
    }));
    assert!(
        matches!(
            &events[0],
            TranslateEvent::Rejected(EngineError::Unavailable(message)) if message.contains("klucz")
        ),
        "1008 przed setup, zanim klucz zadziałał, to odrzucony klucz: {:?}",
        events[0]
    );
}

#[test]
fn input_buffer_keeps_the_newest_audio_within_the_limit_and_counts_the_rest() {
    let (first_tx, first_rx) = mpsc::channel::<()>();
    let (attempt_tx, attempt_rx) = mpsc::channel::<()>();
    let (second_tx, second_rx) = mpsc::channel::<Vec<i16>>();
    let (gate_tx, gate_rx) = mpsc::channel::<()>();
    let gate = std::sync::Mutex::new(gate_rx);
    let addr = serve(move |index, stream| {
        if index == 0 {
            let Some(mut ws) = accept_ws(stream, None, discard()) else {
                return;
            };
            let _ = next_json(&mut ws);
            let _ = ws.send(setup_complete());
            let mut portions = 0;
            while portions < 2 {
                let Some(message) = next_json(&mut ws) else {
                    return;
                };
                if input_samples(&message).is_some() {
                    portions += 1;
                }
            }
            let _ = first_tx.send(());
            return;
        }
        // Próba ponowienia: sygnał, że klient zauważył zerwanie; handshake dopiero po bramce,
        // żeby test dopchnął bufor w znanym stanie (bez wyścigu z wykryciem zerwania).
        let _ = attempt_tx.send(());
        let _ = gate.lock().expect("bramka").recv();
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        while let Some(message) = next_json(&mut ws) {
            if let Some(samples) = input_samples(&message) {
                let _ = second_tx.send(samples);
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.buffer_limit = Duration::from_secs(1);
    config.knobs.connect_timeout = Duration::from_secs(5);
    let mut translator = GeminiLiveTranslator::with_config(config);
    translator.push(&ramp(0, 3200));
    first_rx
        .recv_timeout(WAIT)
        .expect("pierwsza sesja odebrała dwie porcje");
    attempt_rx
        .recv_timeout(WAIT)
        .expect("klient ponawia połączenie po zerwaniu");
    // 3 s audio w czasie zerwania: bufor 1 s zostawia najnowsze próbki, reszta jest policzona.
    translator.push(&ramp(3200, 48_000));
    gate_tx.send(()).expect("otwarcie bramki");
    let mut received = Vec::new();
    while received.len() < 16_000 {
        received.extend(
            second_rx
                .recv_timeout(WAIT)
                .expect("druga sesja dostaje bufor"),
        );
    }
    assert_eq!(received, expected(35_200, 16_000));
    // 2 s przepełnienia bufora plus 200 ms (dwie porcje) wysłane do sesji, która zerwała się
    // bez potwierdzenia: to audio też jest policzone jako utracone.
    assert_eq!(translator.dropped_input_ms(), 2_200);
}

#[test]
fn output_queue_keeps_the_newest_audio_within_the_limit_and_counts_the_rest() {
    let chunk = 12_000;
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        // 2 s audio w czterech porcjach po 0,5 s; każda porcja ma inną wartość.
        for round in 1..=4 {
            let samples: Vec<i16> = std::iter::repeat_n(round * 1000, chunk).collect();
            let _ = ws.send(audio_message(&samples));
        }
        let _ = next_json(&mut ws);
    });
    let mut config = local_config(addr);
    config.knobs.output_limit = Duration::from_secs(1);
    let mut translator = GeminiLiveTranslator::with_config(config);
    assert!(
        until(|| translator.dropped_output_ms() >= 1000),
        "wolny czytelnik: brak odrzuconego audio"
    );
    assert_eq!(
        translator.dropped_output_ms(),
        1000,
        "wolny czytelnik: 1 s audio odrzucone"
    );
    let events = translator.poll();
    let delivered: Vec<i16> = audios(&events)
        .concat()
        .iter()
        .map(|sample| (sample * 32768.0).round() as i16)
        .collect();
    let expected: Vec<i16> = [3000i16, 4000]
        .into_iter()
        .flat_map(|value| std::iter::repeat_n(value, chunk))
        .collect();
    assert_eq!(delivered, expected, "zostaje najnowsze audio");
}

#[test]
fn key_stays_out_of_events_errors_and_debug_output() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = ws.close(Some(CloseFrame {
            code: CloseCode::Policy,
            reason: "API key not valid. Please pass a valid API key.".into(),
        }));
        let _ = next_json(&mut ws);
    });
    let config = local_config(addr);
    let config_debug = format!("{config:?}");
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |events| {
        rejected_count(events) > 0
    }));
    assert!(!config_debug.contains(KEY), "klucz w Debug konfiguracji");
    assert!(
        !format!("{translator:?}").contains(KEY),
        "klucz w Debug tłumacza"
    );
    assert!(!format!("{events:?}").contains(KEY), "klucz w zdarzeniach");
}

#[test]
fn several_inline_data_parts_in_one_message_are_all_delivered_in_order() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = ws.send(audio_parts_message(&[&[10, 20], &[30, -30], &[40, 50, 60]]));
        let _ = next_json(&mut ws);
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |events| {
        audios(events).len() == 3
    }));
    assert_eq!(
        audios(&events),
        vec![
            expected_output(&[10, 20]),
            expected_output(&[30, -30]),
            expected_output(&[40, 50, 60]),
        ]
    );
}
