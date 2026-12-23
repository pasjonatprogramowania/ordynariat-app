//! Przełączanie sesji: stara dokańcza audio przed nową.

use std::sync::Mutex;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use broadcaster::gemini_translate::{GeminiLiveTranslator, LiveTranslator, TranslateEvent};
use serde_json::json;
use tungstenite::Message;

use crate::support::*;

/// Jak przełączyć sesję: po limicie czasu albo na `goAway` od serwera.
#[derive(Clone, Copy)]
enum Switch {
    ByLimit,
    ByGoAway,
}

/// Przełączenie sesji: stara sesja po `audioStreamEnd` oddaje swoje audio, a audio nowej
/// czeka, więc kolejność wyjścia to A, B; nowe wejście idzie już do nowej sesji.
fn renewal_delivers_old_audio_first(switch: Switch) {
    let (new_tx, new_rx) = mpsc::channel::<Vec<i16>>();
    let (stream_end_tx, stream_end_rx) = mpsc::channel::<()>();
    let (b_sent_tx, b_sent_rx) = mpsc::channel::<()>();
    let b_sent = Mutex::new(b_sent_rx);
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let mut went_away = false;
            while let Some(message) = next_json(&mut ws) {
                if input_samples(&message).is_some() {
                    if matches!(switch, Switch::ByGoAway) && !went_away {
                        went_away = true;
                        let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "1s"}})));
                    }
                } else if is_stream_end(&message) {
                    let _ = stream_end_tx.send(());
                    // Audio nowej sesji jest już wysłane, zanim stara doda swoje.
                    let _ = b_sent.lock().expect("bramka nowej sesji").recv();
                    // Odbierz Ping po `audioStreamEnd`, zanim zamkniemy gniazdo:
                    // na Windows zamknięcie z nieprzeczytanymi danymi wysyła RST i gubi audio.
                    if let Ok(Message::Ping(payload)) = ws.read() {
                        let _ = ws.send(Message::Pong(payload));
                    }
                    let _ = ws.send(audio_message(&[1111]));
                    return;
                }
            }
        } else {
            let _ = ws.send(audio_message(&[2222]));
            let _ = b_sent_tx.send(());
            while let Some(message) = next_json(&mut ws) {
                if let Some(samples) = input_samples(&message) {
                    let _ = new_tx.send(samples);
                }
            }
        }
    });
    let mut config = local_config(addr);
    if matches!(switch, Switch::ByLimit) {
        // Krótki limit i dłuższe czekanie: wolna maszyna nie może przegapić przełączenia.
        config.knobs.session_limit = Duration::from_millis(500);
    }
    let mut translator = GeminiLiveTranslator::with_config(config);
    translator.push(&ramp(0, 1600));
    stream_end_rx
        .recv_timeout(WAIT * 2)
        .expect("stara sesja dostała audioStreamEnd");
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| audios(events).len()
            == 2),
        "brak obu porcji audio: {events:?}"
    );
    assert_eq!(
        audios(&events),
        vec![expected_output(&[1111]), expected_output(&[2222])],
        "audio starej sesji idzie przed audio nowej"
    );
    // Po przełączeniu kolejne porcje idą już do nowej sesji.
    translator.push(&ramp(1600, 1600));
    let mut new = Vec::new();
    while new.len() < 1600 {
        new.extend(new_rx.recv_timeout(WAIT).expect("nowa sesja dostaje audio"));
    }
    assert_eq!(new, expected(1600, 1600));
}

#[test]
fn renewal_by_limit_delivers_old_audio_first() {
    renewal_delivers_old_audio_first(Switch::ByLimit);
}

#[test]
fn renewal_by_go_away_delivers_old_audio_first() {
    renewal_delivers_old_audio_first(Switch::ByGoAway);
}

/// Bez `generationComplete` drenaż trwa do `drain_limit`, a zdarzenia nowej sesji czekają:
/// znacznik starej sesji wysłany po chwili wychodzi przed tekstem nowej.
#[test]
fn drain_ends_at_the_deadline_when_the_old_session_sends_no_final() {
    let (stream_end_tx, stream_end_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let _ = ws.send(output_text_message("A"));
            let _ = ws.send(go_away_message());
            while let Some(message) = next_json(&mut ws) {
                if is_stream_end(&message) {
                    let _ = stream_end_tx.send(());
                    std::thread::sleep(Duration::from_millis(150));
                    let _ = ws.send(output_text_message("A2"));
                }
            }
        } else {
            let _ = ws.send(output_text_message("B"));
            while next_json(&mut ws).is_some() {}
        }
    });
    let mut config = local_config(addr);
    config.knobs.drain_limit = Duration::from_secs(1);
    let mut translator = GeminiLiveTranslator::with_config(config);
    stream_end_rx
        .recv_timeout(WAIT)
        .expect("stara sesja dostała audioStreamEnd");
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| events.iter().any(
            |event| matches!(event, TranslateEvent::OutputText(text) if text == "B")
        )),
        "tekst nowej sesji nie wyszedł po drenażu: {events:?}"
    );
    let a2 = events
        .iter()
        .position(|event| matches!(event, TranslateEvent::OutputText(text) if text == "A2"))
        .unwrap_or_else(|| panic!("zgubiony znacznik drenażu: {events:?}"));
    let b = events
        .iter()
        .position(|event| matches!(event, TranslateEvent::OutputText(text) if text == "B"))
        .expect("tekst nowej sesji");
    assert!(
        a2 < b,
        "drenaż skończył się przed terminem, B przed znacznikiem: {events:?}"
    );
}

/// `generationComplete` zaczyna ciszę drenażu, a każde kolejne audio ją przedłuża.
#[test]
fn audio_after_generation_complete_extends_the_drain_quiet_window() {
    let (signal_tx, signal_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let _ = ws.send(output_text_message("A"));
            let _ = ws.send(go_away_message());
            while let Some(message) = next_json(&mut ws) {
                if is_stream_end(&message) {
                    let _ = ws.send(generation_complete_message());
                    let _ = signal_tx.send(());
                    for sample in 1..=4 {
                        std::thread::sleep(Duration::from_millis(100));
                        let _ = ws.send(audio_message(&[sample]));
                    }
                }
            }
        } else {
            let _ = ws.send(output_text_message("B"));
            while next_json(&mut ws).is_some() {}
        }
    });
    let mut config = local_config(addr);
    // 300 ms ciszy wobec 100 ms przerw między porcjami: obciążony wątek serwera
    // nie zgasi okna ciszy, zanim dojdzie następna porcja, a bez przedłużania
    // okno kończy się przed czwartą porcją.
    config.knobs.drain_quiet = Duration::from_millis(300);
    config.knobs.drain_limit = Duration::from_secs(10);
    let mut translator = GeminiLiveTranslator::with_config(config);
    signal_rx.recv_timeout(WAIT).expect("generationComplete");
    let started = Instant::now();
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| events.iter().any(
            |event| matches!(event, TranslateEvent::OutputText(text) if text == "B")
        )),
        "brak tekstu nowej sesji: {events:?}"
    );
    let elapsed = started.elapsed();
    assert_eq!(
        audios(&events),
        (1..=4)
            .map(|sample| expected_output(&[sample]))
            .collect::<Vec<_>>(),
        "audio po generationComplete nie może zginąć: {events:?}"
    );
    assert!(
        elapsed >= Duration::from_millis(450),
        "cisza drenażu nie została przedłużona: {elapsed:?}"
    );
    assert!(
        elapsed < Duration::from_secs(3),
        "drenaż nie skończył się po ciszy: {elapsed:?}"
    );
}

/// `turnComplete` bez dalszego audio kończy drenaż po `drain_quiet`, nie po `drain_limit`:
/// znacznik wysłany w oknie ciszy wychodzi przed tekstem nowej sesji.
#[test]
fn turn_complete_mid_drain_starts_a_short_quiet_window() {
    let (signal_tx, signal_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let _ = ws.send(output_text_message("A"));
            let _ = ws.send(go_away_message());
            while let Some(message) = next_json(&mut ws) {
                if is_stream_end(&message) {
                    let _ = ws.send(turn_complete_message());
                    let _ = signal_tx.send(());
                    std::thread::sleep(Duration::from_millis(100));
                    let _ = ws.send(output_text_message("A2"));
                }
            }
        } else {
            let _ = ws.send(output_text_message("B"));
            while next_json(&mut ws).is_some() {}
        }
    });
    let mut config = local_config(addr);
    config.knobs.drain_quiet = Duration::from_millis(300);
    config.knobs.drain_limit = Duration::from_secs(10);
    let mut translator = GeminiLiveTranslator::with_config(config);
    signal_rx.recv_timeout(WAIT).expect("turnComplete");
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| events.iter().any(
            |event| matches!(event, TranslateEvent::OutputText(text) if text == "B")
        )),
        "brak tekstu nowej sesji: {events:?}"
    );
    let a2 = events
        .iter()
        .position(|event| matches!(event, TranslateEvent::OutputText(text) if text == "A2"))
        .unwrap_or_else(|| panic!("zgubiony znacznik drenażu: {events:?}"));
    let b = events
        .iter()
        .position(|event| matches!(event, TranslateEvent::OutputText(text) if text == "B"))
        .expect("tekst nowej sesji");
    assert!(
        a2 < b,
        "turnComplete nie skrócił drenażu do okna ciszy: {events:?}"
    );
}

/// Nieudane połączenie zastępcze (błąd przejściowy) nie może zgubić żywej sesji.
#[test]
fn failed_renewal_keeps_the_live_session() {
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let addr = serve(move |index, stream| {
        let _ = conn_tx.send(index);
        if index == 1 {
            // Pierwsza próba zastępcza pada przed handshake: połączenie zamknięte.
            drop(stream);
            return;
        }
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let _ = ws.send(output_text_message("A1"));
            let _ = ws.send(go_away_message());
        }
        let mut a2_sent = false;
        while let Some(message) = next_json(&mut ws) {
            if index == 0 && !a2_sent && is_stream_end(&message) {
                a2_sent = true;
                std::thread::sleep(Duration::from_millis(400));
                let _ = ws.send(output_text_message("A2"));
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.retry_min = Duration::from_millis(100);
    config.knobs.retry_max = Duration::from_millis(200);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| events.iter().any(
            |event| matches!(event, TranslateEvent::OutputText(text) if text == "A2")
        )),
        "żywa sesja została zgubiona po nieudanym przełączeniu: {events:?}"
    );
    assert_eq!(rejected_count(&events), 0, "{:?}", kinds(&events));
    assert!(conn_rx.try_iter().count() >= 2, "brak próby zastępczej");
}

/// Połączenie zastępcze odrzucone na trwałe (400) nie kończy żywej sesji przed jej końcem.
#[test]
fn refused_replacement_keeps_the_live_session_until_it_ends() {
    let addr = serve(move |index, stream| {
        if index > 0 {
            let _ = accept_ws(stream, Some(400), discard());
            return;
        }
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = ws.send(output_text_message("A1"));
        let _ = ws.send(go_away_message());
        std::thread::sleep(Duration::from_millis(500));
        let _ = ws.send(output_text_message("A2"));
        while next_json(&mut ws).is_some() {}
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| events.iter().any(
            |event| matches!(event, TranslateEvent::OutputText(text) if text == "A2")
        )),
        "żywa sesja nie dokończyła pracy po odrzuconej zastępczej: {events:?}"
    );
    assert_eq!(rejected_count(&events), 0, "{:?}", kinds(&events));
}

/// Zdarzenie nowej sesji czekające na drenaż starej musi wyjść przed `Rejected`.
#[test]
fn held_audio_is_delivered_before_rejected() {
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let _ = ws.send(output_text_message("A"));
            let _ = ws.send(go_away_message());
            while next_json(&mut ws).is_some() {}
        } else if index == 1 {
            let _ = ws.send(output_text_message("B"));
            let _ = ws.close(Some(tungstenite::protocol::CloseFrame {
                code: 1008.into(),
                reason: "API key not valid. Please pass a valid API key.".into(),
            }));
            let _ = next_json(&mut ws);
        }
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| {
            rejected_count(events) > 0
        }),
        "brak Rejected: {events:?}"
    );
    let output = events
        .iter()
        .position(|event| matches!(event, TranslateEvent::OutputText(text) if text == "B"))
        .unwrap_or_else(|| panic!("zgubione zdarzenie nowej sesji: {events:?}"));
    let rejected = events
        .iter()
        .position(|event| matches!(event, TranslateEvent::Rejected(_)))
        .unwrap_or_else(|| panic!("brak Rejected: {events:?}"));
    assert!(
        output < rejected,
        "zdarzenie nowej sesji musi wyjść przed Rejected: {events:?}"
    );
}

/// Po działającym kluczu 1008 przed `setupComplete` przy odnowieniu jest przejściowe:
/// klient wraca, nie odrzuca.
#[test]
fn close_1008_before_setup_during_renewal_after_key_worked_is_temporary() {
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        match index {
            0 => {
                let _ = ws.send(setup_complete());
                let _ = ws.send(output_text_message("A"));
                let _ = ws.send(go_away_message());
            }
            1 => {
                // Zaraz po setupie, przed `setupComplete`: klucz już działał.
                let _ = ws.close(Some(tungstenite::protocol::CloseFrame {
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
    config.knobs.drain_limit = Duration::from_millis(100);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| events.iter().any(
            |event| matches!(event, TranslateEvent::OutputText(text) if text == "B")
        )),
        "1008 przed setupem przy odnowieniu ma być przejściowe: {:?}",
        kinds(&events)
    );
    assert_eq!(rejected_count(&events), 0, "{:?}", kinds(&events));
}

/// Drugie przełączenie w trakcie drenażu: zdarzenia pierwszej sesji czekające na drenaż
/// (tekst i wcześniejsze porcje) wychodzą przed audio czytanym dalej z jej drenażu,
/// w kolejności nadawania.
#[test]
fn second_switch_during_drain_releases_held_events_before_newer_drain_audio() {
    const PORTIONS: i16 = 150;
    let addr = serve(move |index, stream| {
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
                let _ = ws.send(output_text_message("B"));
                let _ = ws.send(go_away_message());
                // Strumień trwa przez przełączenie: w gnieździe drenażu czeka zaległość.
                for number in 1..=PORTIONS {
                    let _ = ws.send(audio_message(&[number]));
                    std::thread::sleep(Duration::from_millis(2));
                }
            }
            _ => {}
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.drain_limit = Duration::from_secs(2);
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(100);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    // B i kilka porcji wystarczy: sprawdzamy kolejność, nie kompletność.
    assert!(
        collect_until(&mut translator, &mut events, |events| {
            events
                .iter()
                .any(|event| matches!(event, TranslateEvent::OutputText(text) if text == "B"))
                && audios(events).len() >= 5
        }),
        "brak zdarzeń obu sesji: {events:?}"
    );
    let order: Vec<i32> = events
        .iter()
        .filter_map(|event| match event {
            TranslateEvent::OutputText(text) if text == "B" => Some(0),
            TranslateEvent::Audio(samples) => Some((samples[0] * 32_768.0).round() as i32),
            _ => None,
        })
        .collect();
    assert!(
        order.windows(2).all(|pair| pair[0] < pair[1]),
        "audio drenażu wyprzedziło czekające zdarzenie: {order:?}"
    );
}

/// Koniec drenażu liczy niepotwierdzone porcje starej sesji; przy wyparciu drenażu
/// (drugie przełączenie) też, bez czekania na jego termin.
fn unconfirmed_portions_are_counted(displace: bool) {
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        match index {
            0 => {
                let mut portions = 0;
                while let Some(message) = next_json(&mut ws) {
                    if input_samples(&message).is_some() {
                        portions += 1;
                        if portions == 2 {
                            let _ = ws.send(go_away_message());
                            break;
                        }
                    }
                }
                // Nie czytamy dalej: porcje zostają bez Pongów.
                std::thread::sleep(Duration::from_secs(3));
            }
            1 if displace => {
                let _ = ws.send(go_away_message());
                while next_json(&mut ws).is_some() {}
            }
            _ => while next_json(&mut ws).is_some() {},
        }
    });
    let mut config = local_config(addr);
    config.knobs.drain_limit = if displace {
        Duration::from_secs(10)
    } else {
        Duration::from_millis(300)
    };
    config.knobs.ping_every = Duration::from_secs(60);
    // Drugie przełączenie ma zacząć się od razu, bez backoffu pierwszej próby.
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(100);
    let mut translator = GeminiLiveTranslator::with_config(config);
    translator.push(&ramp(0, 3200));
    assert!(
        until(|| translator.dropped_input_ms() == 200),
        "niepotwierdzone porcje niepoliczone: {} ms",
        translator.dropped_input_ms()
    );
    // Dokładnie raz: podwójne policzenie dałoby 400 ms.
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(
        translator.dropped_input_ms(),
        200,
        "porcje policzone podwójnie"
    );
}

#[test]
fn unconfirmed_portions_are_counted_when_a_drain_ends() {
    unconfirmed_portions_are_counted(false);
}

#[test]
fn unconfirmed_portions_are_counted_when_a_drain_is_displaced() {
    unconfirmed_portions_are_counted(true);
}

/// Błąd formatu w drenażu zgłaszany raz na sesję, do następnego dobrego audio.
#[test]
fn format_error_during_a_drain_is_reported_once() {
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let _ = ws.send(output_text_message("A"));
            let _ = ws.send(go_away_message());
            while let Some(message) = next_json(&mut ws) {
                if is_stream_end(&message) {
                    let _ = ws.send(audio_message_at(INPUT_RATE as u32, &[1, 2]));
                    let _ = ws.send(audio_message_at(48_000, &[1, 2]));
                }
            }
        } else {
            while next_json(&mut ws).is_some() {}
        }
    });
    let mut config = local_config(addr);
    config.knobs.drain_limit = Duration::from_secs(1);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |events| {
        format_error_count(events) > 0
    }));
    let quiet_until = Instant::now() + Duration::from_millis(300);
    while Instant::now() < quiet_until {
        events.extend(translator.poll());
        std::thread::sleep(Duration::from_millis(2));
    }
    assert_eq!(format_error_count(&events), 1, "{events:?}");
}

/// Pauza tuż po odnowieniu sesji: dźwięk nowej sesji czekający na koniec starej i spóźniony
/// dźwięk starej znikają, bo powstały z mowy sprzed pauzy.
/// Mutacje: `discard` bez czyszczenia `held` albo bez kończenia `draining`.
#[test]
fn discard_withdraws_audio_that_waits_for_a_session_switch() {
    let (ready_tx, ready_rx) = mpsc::channel::<()>();
    let (heard_tx, heard_rx) = mpsc::channel::<()>();
    let (resume_tx, resume_rx) = mpsc::channel::<()>();
    let resume = Mutex::new(resume_rx);
    let (old_tx, old_rx) = mpsc::channel::<()>();
    let old = Mutex::new(old_rx);
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            while let Some(message) = next_json(&mut ws) {
                if input_samples(&message).is_some() {
                    let _ = ws.send(go_away_message());
                }
                if is_stream_end(&message) {
                    break;
                }
            }
            let _ = old.lock().unwrap().recv();
            let _ = ws.send(audio_message(&[1; 4]));
            while next_json(&mut ws).is_some() {}
            return;
        }
        let _ = ws.send(audio_message(&[2; 4]));
        // Pong wraca dopiero, gdy klient odebrał dźwięk wysłany przed Pingiem.
        let _ = ws.send(Message::Ping(b"odebrane".to_vec().into()));
        while !matches!(ws.read(), Ok(Message::Pong(data)) if data.as_ref() == b"odebrane") {}
        let _ = ready_tx.send(());
        while let Some(message) = next_json(&mut ws) {
            if input_samples(&message).is_some() {
                break;
            }
        }
        let _ = heard_tx.send(());
        let _ = resume.lock().unwrap().recv();
        let _ = ws.send(audio_message(&[3; 4]));
        while next_json(&mut ws).is_some() {}
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    translator.push(&ramp(0, 1600));
    ready_rx.recv_timeout(WAIT).expect("dźwięk nowej sesji");
    let mut events = translator.poll();
    assert!(audios(&events).is_empty(), "dźwięk czeka na starą sesję");
    translator.discard_pending();
    // Dźwięk po wycofaniu na serwerze oznacza, że klient wykonał już wycofanie.
    translator.push(&ramp(1600, 1600));
    heard_rx.recv_timeout(WAIT).expect("dźwięk po wycofaniu");
    old_tx.send(()).expect("dźwięk starej sesji");
    resume_tx.send(()).expect("dźwięk po pauzie");
    let new = expected_output(&[3; 4]);
    assert!(collect_until(&mut translator, &mut events, |events| {
        audios(events).contains(&new)
    }));
    assert_eq!(audios(&events), [new]);
}
