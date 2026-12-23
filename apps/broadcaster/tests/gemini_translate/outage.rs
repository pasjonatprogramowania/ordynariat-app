//! Przerwy w połączeniu: dźwięk po powrocie, liczenie odrzuconego audio, zegar przerwy.

use std::sync::Mutex;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use broadcaster::gemini_translate::{GeminiLiveTranslator, LiveTranslator, TranslateEvent};
use broadcaster::pipeline::EngineError;
use tungstenite::protocol::CloseFrame;

use crate::support::*;

#[test]
fn audio_pushed_after_outage_is_sent_and_answered_without_waiting_proven_after() {
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        if index == 0 {
            let _ = ws.send(setup_complete());
            let _ = ws.close(Some(CloseFrame {
                code: 1011.into(),
                reason: "przeciążenie".into(),
            }));
            let _ = next_json(&mut ws);
            return;
        }
        let _ = ws.send(setup_complete());
        while let Some(message) = next_json(&mut ws) {
            if input_samples(&message).is_some() {
                let _ = ws.send(audio_message(&[7, 8]));
            }
        }
    });
    let mut config = local_config(addr);
    // Dłuższy termin łączenia: wolny accept (CI) nie może wyglądać jak brak usługi.
    config.knobs.connect_timeout = Duration::from_secs(2);
    // Ponowienie po terminie: przerwa jest zgłaszana, zanim nowa sesja zacznie odpowiadać.
    config.knobs.retry_min = Duration::from_millis(2500);
    config.knobs.retry_max = Duration::from_millis(2500);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let started = Instant::now();
    let mut events = Vec::new();
    let mut saw_unavailable = false;
    while started.elapsed() < WAIT * 2 {
        translator.push(&ramp(0, 160));
        events.extend(translator.poll());
        saw_unavailable |= unavailable_count(&events) > 0;
        if saw_unavailable && !audios(&events).is_empty() {
            break;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    assert!(
        saw_unavailable,
        "brak Unavailable przed powrotem: {:?}",
        kinds(&events)
    );
    assert!(
        !audios(&events).is_empty(),
        "model odpowiedziałby na audio, ale go nie dostał: {:?}",
        kinds(&events)
    );
}

#[test]
fn audio_from_outage_is_replayed_only_for_three_seconds_and_the_rest_is_counted() {
    let (attempt_tx, attempt_rx) = mpsc::channel::<()>();
    let (gate_tx, gate_rx) = mpsc::channel::<()>();
    let gate = Mutex::new(gate_rx);
    let (heard_tx, heard_rx) = mpsc::channel::<Vec<i16>>();
    let addr = serve(move |index, stream| {
        if index == 1 {
            // Handshake dopiero po bramce: test dopcha bufor w znanym stanie.
            let _ = attempt_tx.send(());
            let _ = gate.lock().expect("bramka").recv();
            let Some(mut ws) = accept_ws(stream, None, discard()) else {
                return;
            };
            let _ = next_json(&mut ws);
            let _ = ws.send(setup_complete());
            while let Some(message) = next_json(&mut ws) {
                if let Some(samples) = input_samples(&message) {
                    let _ = heard_tx.send(samples);
                }
            }
            return;
        }
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let _ = ws.close(Some(CloseFrame {
                code: 1011.into(),
                reason: "przeciążenie".into(),
            }));
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    // Dłuższy termin łączenia: wolny accept (CI) nie może wyglądać jak brak usługi.
    config.knobs.connect_timeout = Duration::from_secs(2);
    config.knobs.retry_min = Duration::from_millis(200);
    config.knobs.retry_max = Duration::from_millis(200);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    // Pierwsza sesja zrywa się bez dowodu; po Unavailable bufor trzyma 30 s.
    assert!(collect_until(&mut translator, &mut events, |events| {
        unavailable_count(events) > 0
    }));
    attempt_rx.recv_timeout(WAIT).expect("próba ponowienia");
    translator.push(&ramp(0, 16_000 * 5));
    gate_tx.send(()).expect("otwarcie bramki");
    let mut received = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(8);
    while received.len() < 16_000 * 3 && Instant::now() < deadline {
        if let Ok(samples) = heard_rx.recv_timeout(Duration::from_millis(100)) {
            received.extend(samples);
        }
    }
    assert_eq!(received, expected(16_000 * 2, 16_000 * 3));
    assert!(
        until(|| translator.dropped_input_ms() >= 2000),
        "brak licznika odrzuconego audio: {} ms",
        translator.dropped_input_ms()
    );
}

#[test]
fn unavailable_is_reported_once_per_outage() {
    let (accepted_tx, accepted_rx) = mpsc::channel::<()>();
    let (closed_tx, _closed_rx) = mpsc::channel::<()>();
    let addr = serve(move |_, stream| {
        let _ = accepted_tx.send(());
        hang_until_closed(stream, closed_tx.clone());
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(100);
    config.knobs.retry_min = Duration::from_millis(300);
    config.knobs.retry_max = Duration::from_millis(300);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |events| {
        unavailable_count(events) > 0
    }));
    let quiet_until = Instant::now() + Duration::from_millis(350);
    while Instant::now() < quiet_until {
        events.extend(translator.poll());
        std::thread::sleep(Duration::from_millis(2));
    }
    assert_eq!(unavailable_count(&events), 1, "{:?}", kinds(&events));
    accepted_rx.recv_timeout(WAIT).expect("pierwsza próba");
}

#[test]
fn flapping_server_does_not_reset_the_outage_clock_and_backoff_grows() {
    let (times_tx, times_rx) = mpsc::channel::<Instant>();
    let addr = serve(move |_, stream| {
        let _ = times_tx.send(Instant::now());
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = ws.close(Some(CloseFrame {
            code: 1011.into(),
            reason: "przeciążenie".into(),
        }));
        let _ = next_json(&mut ws);
    });
    let mut config = local_config(addr);
    // connect_timeout dłuższy niż sufit backoffu: krótkie sesje nie mogą zerować zegara.
    config.knobs.connect_timeout = Duration::from_millis(3000);
    config.knobs.retry_min = Duration::from_millis(100);
    config.knobs.retry_max = Duration::from_millis(1000);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let started = Instant::now();
    let mut events = Vec::new();
    while started.elapsed() < Duration::from_secs(5) && unavailable_count(&events) == 0 {
        events.extend(translator.poll());
        std::thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(
        unavailable_count(&events),
        1,
        "flapping bez Unavailable: {:?}",
        kinds(&events)
    );
    let times: Vec<Instant> = times_rx.try_iter().collect();
    assert!(times.len() >= 3, "za mało prób: {}", times.len());
    let gaps: Vec<Duration> = times
        .windows(2)
        .map(|pair| pair[1].duration_since(pair[0]))
        .collect();
    let first_gap = gaps[0];
    let last_gap = *gaps.last().expect("odstępy między próbami");
    // Kolejność zdarzeń, nie zegar: stały narzut (np. wolny accept na CI) przesuwa oba
    // pomiary, więc porównujemy same odstępy, a nie ich wartość bezwzględną.
    assert!(
        last_gap > first_gap,
        "odstęp nie rośnie: {first_gap:?} potem {gaps:?}"
    );
}

#[test]
fn close_1008_about_model_before_key_worked_is_request_rejected_not_key() {
    let (seen_tx, seen_rx) = mpsc::channel::<Seen>();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, seen_tx.clone()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.close(Some(CloseFrame {
            code: 1008.into(),
            reason: "Operation is not implemented, or supported, or enabled.".into(),
        }));
        let _ = next_json(&mut ws);
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |events| {
        rejected_count(events) > 0
    }));
    let TranslateEvent::Rejected(EngineError::Unavailable(message)) = &events[0] else {
        panic!("oczekiwano Rejected z komunikatem: {:?}", events[0]);
    };
    assert_eq!(
        message, "Gemini odrzuciło żądanie połączenia.",
        "1008 o modelu nie może mówić o kluczu"
    );
    seen_rx.recv_timeout(WAIT).expect("pierwsze połączenie");
    assert!(
        matches!(
            seen_rx.recv_timeout(Duration::from_millis(250)),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout)
        ),
        "trwały błąd nie jest ponawiany"
    );
}

#[test]
fn close_1008_with_key_reason_after_key_worked_stays_terminal() {
    let (seen_tx, seen_rx) = mpsc::channel();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, seen_tx.clone()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = ws.send(output_text_message("działa"));
        let _ = ws.close(Some(CloseFrame {
            code: 1008.into(),
            reason: "API key not valid. Please pass a valid API key.".into(),
        }));
        let _ = next_json(&mut ws);
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |events| {
        rejected_count(events) > 0
    }));
    let rejected = events
        .iter()
        .find(|event| matches!(event, TranslateEvent::Rejected(_)))
        .unwrap_or_else(|| panic!("oczekiwano Rejected: {events:?}"));
    let TranslateEvent::Rejected(EngineError::Unavailable(message)) = rejected else {
        panic!("oczekiwano Rejected: {rejected:?}");
    };
    assert!(message.contains("klucz"), "komunikat: {message}");
    seen_rx.recv_timeout(WAIT).expect("pierwsze połączenie");
    assert!(
        matches!(
            seen_rx.recv_timeout(Duration::from_millis(250)),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout)
        ),
        "wyraźny błąd klucza nie jest ponawiany"
    );
}

#[test]
fn close_1008_without_key_words_after_delivery_is_a_normal_reconnect() {
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let addr = serve(move |index, stream| {
        let _ = conn_tx.send(index);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let _ = ws.send(output_text_message("działa"));
            let _ = ws.close(Some(CloseFrame {
                code: 1008.into(),
                reason: "Connection closed due to inactivity".into(),
            }));
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |events| {
        !events.is_empty()
    }));
    conn_rx.recv_timeout(WAIT).expect("pierwsze połączenie");
    conn_rx
        .recv_timeout(WAIT)
        .expect("po 1008 z tekstem klient łączy się znowu");
    assert_eq!(rejected_count(&events), 0, "{:?}", kinds(&events));
}

#[test]
fn silent_session_proves_itself_after_proven_after() {
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let addr = serve(move |index, stream| {
        let _ = conn_tx.send(index);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            std::thread::sleep(Duration::from_millis(300));
            let _ = ws.close(Some(CloseFrame {
                code: 1008.into(),
                reason: "Connection closed due to inactivity".into(),
            }));
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.proven_after = Duration::from_millis(100);
    let mut translator = GeminiLiveTranslator::with_config(config);
    conn_rx.recv_timeout(WAIT).expect("pierwsza sesja");
    let mut events = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < deadline {
        events.extend(translator.poll());
        if events
            .iter()
            .any(|event| matches!(event, TranslateEvent::Rejected(_)))
        {
            break;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(rejected_count(&events), 0, "{:?}", kinds(&events));
    conn_rx
        .recv_timeout(WAIT)
        .expect("milcząca sesja po proven_after wraca po 1008");
}

/// Po przerwie `Connected` przychodzi dopiero z dowodem życia nowej sesji: serwer, który
/// przyjmuje setup i zaraz znika, nie daje w kółko par `Unavailable`/`Connected`.
#[test]
fn flapping_server_gives_one_unavailable_and_no_connected_without_proof() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        // Przyjmuje setup i zaraz znika, bez żadnej wiadomości modelu.
        let _ = ws.close(Some(CloseFrame {
            code: 1011.into(),
            reason: "przeciążenie".into(),
        }));
        let _ = next_json(&mut ws);
    });
    let mut config = local_config(addr);
    // Przerwa jest zgłaszana po `connect_timeout`; to ten sam zegar, więc tyle wystarczy.
    config.knobs.connect_timeout = Duration::from_secs(1);
    config.knobs.retry_min = Duration::from_millis(100);
    config.knobs.retry_max = Duration::from_millis(100);
    config.knobs.proven_after = Duration::from_secs(30);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| {
            unavailable_count(events) > 0
        }),
        "brak Unavailable: {:?}",
        kinds(&events)
    );
    // Jeszcze kilka zerwań po pierwszym Unavailable: bez dowodu nie ma Connected.
    let quiet_until = Instant::now() + Duration::from_millis(600);
    while Instant::now() < quiet_until {
        events.extend(translator.poll());
        std::thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(unavailable_count(&events), 1, "{:?}", kinds(&events));
    assert_eq!(
        events
            .iter()
            .filter(|event| **event == TranslateEvent::Connected)
            .count(),
        0,
        "Connected bez dowodu życia sesji: {:?}",
        kinds(&events)
    );
}

/// 1008 po przełączeniu, bez słów o kluczu, jest przejściowe, bo klucz już działał.
#[test]
fn close_1008_after_switch_without_key_words_is_temporary() {
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let addr = serve(move |index, stream| {
        let _ = conn_tx.send(index);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        match index {
            0 => {
                let _ = ws.send(output_text_message("A"));
                let _ = ws.send(go_away_message());
            }
            1 => {
                let _ = ws.close(Some(CloseFrame {
                    code: 1008.into(),
                    reason: "Connection closed due to inactivity".into(),
                }));
            }
            _ => {
                let _ = ws.send(output_text_message("B"));
            }
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(100);
    config.knobs.drain_limit = Duration::from_millis(150);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| events.iter().any(
            |event| matches!(event, TranslateEvent::OutputText(text) if text == "B")
        )),
        "brak powrotu po 1008: {:?}",
        kinds(&events)
    );
    assert_eq!(rejected_count(&events), 0, "{:?}", kinds(&events));
    assert!(conn_rx.try_iter().count() >= 3, "brak trzeciej sesji");
}

#[test]
fn flapping_server_with_production_limits_reports_unavailable() {
    let (count_tx, count_rx) = mpsc::channel::<()>();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = ws.close(Some(CloseFrame {
            code: 1011.into(),
            reason: "przeciążenie".into(),
        }));
        let _ = next_json(&mut ws);
        let _ = count_tx.send(());
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    let started = Instant::now();
    let mut events = Vec::new();
    while started.elapsed() < Duration::from_secs(8) && events.is_empty() {
        events.extend(translator.poll());
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(
        unavailable_count(&events) >= 1,
        "brak Unavailable w 8 s; połączeń: {}",
        count_rx.try_iter().count()
    );
}

/// 1011 „permission check backend unavailable" po działającym kluczu to zwykłe zerwanie:
/// słowa o kluczu są trwałe tylko przy 1007/1008, więc klient wraca.
#[test]
fn close_1011_with_permission_words_after_key_worked_is_temporary() {
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let _ = ws.send(output_text_message("działa"));
            let _ = ws.close(Some(CloseFrame {
                code: 1011.into(),
                reason: "Internal error: permission check backend unavailable".into(),
            }));
        } else {
            let _ = ws.send(output_text_message("B"));
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(100);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| events.iter().any(
            |event| matches!(event, TranslateEvent::OutputText(text) if text == "B")
        )),
        "1011 po działającym kluczu nie może kończyć pracy: {:?}",
        kinds(&events)
    );
    assert_eq!(rejected_count(&events), 0, "{:?}", kinds(&events));
}

/// Po działającym kluczu 1008 przed `setupComplete` przy ponownym połączeniu jest
/// przejściowe: klient wraca, nie odrzuca.
#[test]
fn close_1008_before_setup_after_key_worked_reconnects() {
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        match index {
            0 => {
                let _ = ws.send(setup_complete());
                let _ = ws.send(output_text_message("A"));
                let _ = ws.close(Some(CloseFrame {
                    code: 1011.into(),
                    reason: "przeciążenie".into(),
                }));
            }
            1 => {
                // Zaraz po setupie, przed `setupComplete`: klucz już działał.
                let _ = ws.close(Some(CloseFrame {
                    code: 1008.into(),
                    reason: "Connection closed due to inactivity".into(),
                }));
            }
            _ => {
                let _ = ws.send(setup_complete());
                let _ = ws.send(output_text_message("B"));
            }
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(100);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| events.iter().any(
            |event| matches!(event, TranslateEvent::OutputText(text) if text == "B")
        )),
        "1008 przed setupem po działającym kluczu ma być przejściowe: {:?}",
        kinds(&events)
    );
    assert_eq!(rejected_count(&events), 0, "{:?}", kinds(&events));
}

/// 1008 z powodem limitu to przerwa, nie odrzucony klucz: klient ponawia.
#[test]
fn close_1008_with_quota_reason_is_temporary() {
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        if index == 0 {
            let _ = ws.close(Some(CloseFrame {
                code: 1008.into(),
                reason: "Resource exhausted. Please try again later.".into(),
            }));
        } else {
            let _ = ws.send(setup_complete());
            let _ = ws.send(output_text_message("B"));
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(100);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| events.iter().any(
            |event| matches!(event, TranslateEvent::OutputText(text) if text == "B")
        )),
        "limit nie może kończyć pracy: {:?}",
        kinds(&events)
    );
    assert_eq!(rejected_count(&events), 0, "{:?}", kinds(&events));
}

/// Pauza w czasie przerwy: po powrocie wychodzi tylko mowa po niej, a wycofana nie jest stratą.
/// Mutacja: flaga obok kanału kasuje też dźwięk oddany po wycofaniu.
#[test]
fn discard_forgets_exactly_the_audio_pushed_before_it() {
    let (attempt_tx, attempt_rx) = mpsc::channel::<()>();
    let (gate_tx, gate_rx) = mpsc::channel::<()>();
    let gate = Mutex::new(gate_rx);
    let (heard_tx, heard_rx) = mpsc::channel::<Vec<i16>>();
    let addr = serve(move |_, stream| {
        let _ = attempt_tx.send(());
        let _ = gate.lock().expect("bramka").recv();
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        while let Some(message) = next_json(&mut ws) {
            if let Some(samples) = input_samples(&message) {
                let _ = heard_tx.send(samples);
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_secs(5);
    let mut translator = GeminiLiveTranslator::with_config(config);
    attempt_rx.recv_timeout(WAIT).expect("próba połączenia");
    translator.push(&ramp(0, 8_000));
    translator.discard_pending();
    translator.push(&ramp(8_000, 8_000));
    gate_tx.send(()).expect("otwarcie bramki");
    let mut received = Vec::new();
    let deadline = Instant::now() + WAIT;
    while received.len() < 8_000 && Instant::now() < deadline {
        if let Ok(samples) = heard_rx.recv_timeout(Duration::from_millis(100)) {
            received.extend(samples);
        }
    }
    assert_eq!(received, expected(8_000, 8_000));
    assert_eq!(translator.dropped_ms(), 0);
}
